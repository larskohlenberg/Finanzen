// app/server.mjs
//
// App-Server: liefert die Browser-App statisch aus (ohne Cache, damit ES-Module
// nach einer Code-Aenderung nie stale geladen werden) und nimmt Rohdateien fuer die Inbox
// entgegen. Er schreibt ausschliesslich in das Inbox-Verzeichnis — die
// Verarbeitung bleibt dem Import-Durchlauf (inbox.mjs + Agent) vorbehalten.
//
//   node app/server.mjs [--host 127.0.0.1] [--port 8000] [--proxy-ip <ip>]
//                       [--origin <url>[,<url>]] [--inbox <pfad>] [--belege <pfad>]
//
// Statisch kommt nur, was der Browser braucht (statikErlaubt): App-Shell, der
// Modulgraph ab index.html (browserModule), Logos (nur PNG), Dokumente unter /Belege/ aus dem Belege-Verzeichnis (ohne
// ausfuehrbare Typen) und wartende Uploads unter /data/inbox/ aus dem Inbox-
// Verzeichnis (nur dessen oberste Ebene, nur Upload-Endungen). Server- und
// MCP-Quellen, Doku, Agentenprotokoll, Papierkorb und Inbox-Unterordner
// (processed/, error/ ...) bleiben 404.
// GET /api/belege listet (nur lesend) alle Dateien unter Belege/ fuer die
// Dokumente-Ansicht.
// Demo-Modus (?quelle=demo an /api/belege, /api/export, /api/inbox): Dokumente
// kommen aus data/demo-belege/ (statisch unter /data/demo-belege/), die Inbox
// ist leer und nimmt nichts an. Echte Dokumente und die echte Inbox bleiben
// dem echten Bestand vorbehalten.
// GET /api/export/{dokumente|daten|komplett}[?quelle=demo] liefert ein Backup
// als ZIP (app/export.mjs), gebaut beim Herunterladen, ohne Datei auf der Platte.
// GET /api/v1/stand[?quelle=demo] nennt die Kennung des aktuellen Datenstands,
// GET /api/v1/grunddaten[?quelle=demo] die Grunddaten (Bestand ohne Buchungen
// und Transfers) samt Validator-Befund (app/stand.mjs), mit ETag = Stand:
// If-None-Match mit dem aktuellen Stand gibt 304. Die Bestandsdateien selbst
// liefert der Server nicht statisch aus; Buchungen nur ueber die Lese-APIs.
// GET /api/v1/<ansicht>[?quelle=demo&...] liefert, was eine Ansicht zeigt,
// gerechnet aus dem Stand (app/lese-api.mjs, z. B. transaktionen, regelwirkung).
//
// Jede Anfrage braucht eine erlaubte Host-Kopfzeile (Schutz gegen DNS-
// Rebinding): lokal Loopback mit Port, mit --origin der Host der Origin.
// Mit --proxy-ip laeuft er im Betriebsmodus hinter einem Reverse-Proxy: jede
// Anfrage, die nicht von dieser IP kommt oder keine Remote-User-Kopfzeile
// traegt, bekommt 403. Konkrete IPs/Domains kommen nur per Argument.
//
// Nur node:-Module. Reine Funktionen sind exportiert und getestet
// (tests/app-server*.test.mjs); der CLI-Einstieg laeuft nur bei Direktaufruf.
import http from "node:http";
import { readFile, realpath, stat } from "node:fs/promises";
import { isIP } from "node:net";
import { dirname, join, posix, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { erstelleBestandsDienst, heifConvert } from "./bestand-dienst.mjs";
import { abgelehnt, erlaubteOrigins, inhaltsEtag, innerhalb, MIME, nichtGefunden, sendeDatei, SHELL, statikErlaubt, statischeBestandsquelle, statischeMethodeErlaubt, statischeSegmente } from "./server-hilfen.mjs";
import { physisch, pruefeDatenort } from "./tools/lib/datenort.mjs";
import { ERLAUBTE_ENDUNGEN, MAX_UPLOAD_BYTES } from "./upload-regeln.mjs";

export { bereinigeDateiname, hauptbildIn, HEIC_TIMEOUT_MS, heifConvert, jpegNameFuer, kandidatenName, legeAbOhneUeberschreiben, listeBelege, schreibeVoll } from "./bestand-dienst.mjs";
export { erlaubteOrigins, etagPasst, statikErlaubt } from "./server-hilfen.mjs";

const BASIS_KOPFZEILEN = {
  "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0",
  Pragma: "no-cache",
  Expires: "0",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  // Die App kommt ohne Inline-Skripte, Inline-Styles und fremde Quellen aus.
  "Content-Security-Policy": "default-src 'self'; img-src 'self' data:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
};

export function normalisiereIp(adresse) {
  const text = String(adresse ?? "");
  return text.toLowerCase().startsWith("::ffff:") && isIP(text.slice(7)) === 4 ? text.slice(7) : text;
}

export function pruefeZugang({ proxyIp, remoteAddress, remoteUser }) {
  if (!proxyIp) return true;
  if (normalisiereIp(remoteAddress) !== proxyIp) return false;
  return typeof remoteUser === "string" && remoteUser.trim().length > 0;
}

// Erlaubte Host-Kopfzeilen (Schutz gegen DNS-Rebinding): lokal nur Loopback
// mit Port, mit --origin nur der Host der Origin — mit und ohne Default-Port.
export function erlaubteHosts({ origins, port }) {
  if (!origins) return [`127.0.0.1:${port}`, `localhost:${port}`];
  return origins.flatMap((origin) => {
    const url = new URL(origin);
    if (url.port) return [url.host];
    return [url.host, `${url.hostname}:${url.protocol === "https:" ? 443 : 80}`];
  });
}

function originAusUrl(wert) {
  try {
    const url = new URL(wert);
    if ((url.protocol === "http:" || url.protocol === "https:") && url.origin !== "null") return url.origin;
  } catch { /* unten gemeldet */ }
  throw new Error(`--origin: ungueltige URL "${wert}"`);
}

// Inbox, Belege und Echtbestand liegen im Checkout oder, mit FINANZEN_DATEN,
// am externen Datenort (tools/lib/datenort.mjs).
export function parseArgs(argv, { appDir, env = process.env }) {
  const ort = (relativ) => physisch(appDir, relativ, env);
  const opt = { host: "127.0.0.1", port: 8000, proxyIp: null, origins: null, inbox: ort("data/inbox"), belege: ort("Belege"), daten: ort("data/master") };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const gleich = arg.indexOf("=");
    const schalter = gleich > 0 ? arg.slice(0, gleich) : arg;
    const wert = () => {
      if (gleich > 0) return arg.slice(gleich + 1);
      const naechster = argv[i + 1];
      if (naechster === undefined || naechster.startsWith("--")) throw new Error(`${schalter}: Wert fehlt`);
      i += 1;
      return naechster;
    };
    if (schalter === "--host") opt.host = wert();
    else if (schalter === "--port") {
      const roh = wert();
      const port = Number(roh);
      if (!/^\d+$/.test(roh) || port > 65535) throw new Error(`--port: ungueltig "${roh}"`);
      opt.port = port;
    } else if (schalter === "--proxy-ip") {
      const ip = normalisiereIp(wert());
      if (!isIP(ip)) throw new Error(`--proxy-ip: keine IP-Adresse "${ip}"`);
      opt.proxyIp = ip;
    } else if (schalter === "--origin") {
      opt.origins = wert().split(",").map((o) => o.trim()).filter(Boolean).map(originAusUrl);
      if (opt.origins.length === 0) throw new Error("--origin: leer");
    } else if (schalter === "--inbox") opt.inbox = resolve(wert());
    else if (schalter === "--belege") opt.belege = resolve(wert());
    else throw new Error(`Unbekannte Option ${arg}`);
  }
  return opt;
}

// Relative Importe eines Moduls: statisch (import/export ... from), als
// Seiteneffekt (import "./x") und dynamisch (import("./x")).
const IMPORT_MUSTER = /\b(?:import|export)\s[^"'`;]*?\bfrom\s*["']([^"']+)["']|\bimport\s*\(\s*["']([^"']+)["']\s*\)|\bimport\s*["']([^"']+)["']/g;
const SKRIPT_MUSTER = /<script\b[^>]*\bsrc\s*=\s*["']([^"']+)["']/gi;

// Modulgraph der Browser-App ab den Skripten der index.html, als Pfade relativ
// zu appDir ("views/belege.mjs"). Nur Dateien innerhalb von appDir.
export async function browserModule(appDir) {
  const module = new Set();
  const offen = [];
  const merke = (von, spezifikator) => {
    if (!spezifikator.startsWith("./") && !spezifikator.startsWith("../")) return;
    const pfad = posix.normalize(posix.join(posix.dirname(von), spezifikator.split(/[?#]/)[0]));
    if (pfad.startsWith("../") || module.has(pfad)) return;
    module.add(pfad);
    offen.push(pfad);
  };
  const index = await readFile(join(appDir, "index.html"), "utf8");
  for (const treffer of index.matchAll(SKRIPT_MUSTER)) merke("index.html", treffer[1]);
  while (offen.length) {
    const pfad = offen.pop();
    let quelle;
    try {
      quelle = await readFile(join(appDir, ...pfad.split("/")), "utf8");
    } catch {
      module.delete(pfad);
      continue;
    }
    for (const treffer of quelle.matchAll(IMPORT_MUSTER)) merke(pfad, treffer[1] ?? treffer[2] ?? treffer[3]);
  }
  return module;
}

function quelleAus(rest) {
  return new URLSearchParams(rest.split("?")[1] ?? "").get("quelle") === "demo" ? "demo" : "live";
}

// --- Caching der Code-Assets (Review D.2) -----------------------------------
// Finanzdaten, APIs, Belege, index.html, version.json und sitzung.json bleiben
// no-store (BASIS_KOPFZEILEN). Nur die Code-Assets der App (Modulgraph,
// styles.css) bekommen einen Inhalts-ETag: ohne Versionsparameter "no-cache"
// (jedes Mal kurz nachfragen, 304 ohne Inhalt). index.html haengt an ihre
// Einstiegsdateien ?v=<Inhaltshash>; passt der Parameter zum aktuellen Inhalt
// der Datei, darf sie "immutable" sein. Der Hash statt der Release-Kennung
// haelt auch ueber einen Deploy-Ruecksprung: anderer Inhalt, anderer Name.
// Importe der Einstiegsdateien laufen ueber die Revalidierung.
const NIE_CACHEN = new Set(["index.html", "version.json", "sitzung.json"]);
const EINSTIEG = /\b(href|src)="\.\/([^"?#]+\.(?:css|js|mjs))"/g;

// Inhaltshash einer Datei der App (ohne Anfuehrungszeichen) oder null.
async function versionVon(appWurzel, relativ) {
  try {
    const echt = await realpath(join(appWurzel, ...relativ.split("/")));
    if (!innerhalb(appWurzel, echt)) return null;
    return (await inhaltsEtag(echt, await stat(echt))).slice(1, -1);
  } catch {
    return null;
  }
}

// index.html: Einstiegsdateien der Allowlist (./x.css, ./x.js, ./x.mjs)
// bekommen ?v=<Inhaltshash>.
export async function indexMitVersion(html, versionVonDatei) {
  const versionen = new Map();
  for (const [, , datei] of html.matchAll(EINSTIEG)) {
    if (!versionen.has(datei)) versionen.set(datei, await versionVonDatei(datei));
  }
  return html.replace(EINSTIEG, (ganz, attr, datei) => (versionen.get(datei) ? `${attr}="./${datei}?v=${versionen.get(datei)}"` : ganz));
}

async function sendeIndex(req, res, appWurzel, module) {
  let html;
  try {
    html = await readFile(join(appWurzel, "index.html"), "utf8");
  } catch {
    return nichtGefunden(res);
  }
  const erlaubt = (datei) => (module.has(datei) || (SHELL.has(datei) && datei.endsWith(".css")) ? versionVon(appWurzel, datei) : null);
  const inhalt = Buffer.from(await indexMitVersion(html, erlaubt), "utf8");
  res.writeHead(200, { "Content-Type": MIME[".html"], "Content-Length": inhalt.length });
  res.end(req.method === "HEAD" ? undefined : inhalt);
}

async function liefereAppStatik(req, res, { appWurzel, module }, segmente) {
  if (!statischeMethodeErlaubt(req, res)) return;
  if (!segmente || !statikErlaubt(segmente, { module })) return nichtGefunden(res);
  const relativ = segmente.join("/");
  if (relativ === "index.html") return sendeIndex(req, res, appWurzel, module);
  if (NIE_CACHEN.has(relativ)) return sendeDatei(req, res, appWurzel, segmente, segmente);
  const version = new URLSearchParams(req.url.split("#")[0].split("?")[1] ?? "").get("v");
  return sendeDatei(req, res, appWurzel, segmente, segmente, { cache: "no-cache", version });
}

export function createAppServer({ appDir, inboxDir, belegeDir = physisch(appDir, "Belege"), profileDir = physisch(appDir, "data/import-profile"), demoBelegeDir = join(appDir, "data", "demo-belege"), datenDirs = { live: physisch(appDir, "data/master"), demo: join(appDir, "data", "demo") }, proxyIp = null, origins = null, maxBytes = MAX_UPLOAD_BYTES, heicKonverter = heifConvert, log = console.log }) {
  let appWurzel = null;
  let module = null;
  const port = () => server.address()?.port;
  const gemeinsam = { mandant: null, origins, port, maxBytes, heicKonverter, log };
  const dienste = {
    live: erstelleBestandsDienst({ ...gemeinsam, art: "mandant", datenDir: datenDirs.live, inboxDir, profileDir, belegeDir }),
    demo: erstelleBestandsDienst({
      ...gemeinsam,
      art: "demo",
      datenDir: datenDirs.demo,
      inboxDir: join(datenDirs.demo, "inbox"),
      profileDir: join(datenDirs.demo, "import-profile"),
      belegeDir: demoBelegeDir,
    }),
  };

  async function behandle(req, res) {
    for (const [k, v] of Object.entries(BASIS_KOPFZEILEN)) res.setHeader(k, v);
    const host = String(req.headers.host ?? "").toLowerCase();
    const hostOk = erlaubteHosts({ origins, port: port() }).includes(host);
    if (!hostOk || !pruefeZugang({ proxyIp, remoteAddress: req.socket.remoteAddress, remoteUser: req.headers["remote-user"] })) {
      res.writeHead(403, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Zugriff verweigert\n");
      return;
    }
    appWurzel ??= await realpath(appDir);
    // Einmal je Serverstart: ein Deploy startet den Dienst neu.
    module ??= await browserModule(appWurzel);
    const rest = req.url;
    const rohPfad = rest.split("?")[0];
    const kontext = { schreiben: true, module, appWurzel };
    if (rohPfad === "/api" || rohPfad.startsWith("/api/")) {
      return dienste[quelleAus(rest)].behandle(req, res, rest, kontext);
    }
    const segmente = statischeSegmente(rest);
    const quelle = segmente && statischeBestandsquelle(segmente);
    if (quelle) return dienste[quelle].behandle(req, res, rest, kontext);
    return liefereAppStatik(req, res, kontext, segmente);
  }

  const server = http.createServer((req, res) => {
    behandle(req, res).catch((fehler) => {
      log(`${new Date().toISOString()} fehler ${fehler.message}`);
      if (!res.headersSent) abgelehnt(res, 500, "serverfehler");
      else res.destroy();
    });
  });
  return server;
}

// --- CLI -------------------------------------------------------------------

function main() {
  const appDir = dirname(fileURLToPath(import.meta.url));
  let opt;
  let ort;
  try {
    ort = pruefeDatenort(appDir);
    opt = parseArgs(process.argv.slice(2), { appDir });
  } catch (fehler) {
    console.error(fehler.message);
    console.error("Aufruf: node app/server.mjs [--host <adresse>] [--port <zahl>] [--proxy-ip <ip>] [--origin <url>[,<url>]] [--inbox <pfad>] [--belege <pfad>]");
    process.exit(2);
  }
  const server = createAppServer({ appDir, inboxDir: opt.inbox, belegeDir: opt.belege, datenDirs: { live: opt.daten, demo: join(appDir, "data", "demo") }, proxyIp: opt.proxyIp, origins: opt.origins });
  server.on("error", (fehler) => {
    if (fehler.code === "EADDRINUSE") console.error(`Port ${opt.port} auf ${opt.host} ist bereits belegt — anderen Port mit --port waehlen.`);
    else if (fehler.code === "EACCES") console.error(`Keine Berechtigung fuer ${opt.host}:${opt.port}.`);
    else console.error(`Server-Start fehlgeschlagen: ${fehler.message}`);
    process.exit(1);
  });
  server.listen(opt.port, opt.host, () => {
    const { port } = server.address();
    console.log(`App-Server fuer ${appDir}, ${ort}`);
    console.log(`Inbox: ${opt.inbox} (Endungen: ${ERLAUBTE_ENDUNGEN.join(", ")})`);
    console.log(opt.proxyIp ? `Betriebsmodus: nur Anfragen von ${opt.proxyIp} mit Remote-User` : "Lokaler Modus (ohne Proxy-Pruefung)");
    console.log(`Erlaubte Origins: ${erlaubteOrigins({ origins: opt.origins, port }).join(", ")}`);
    console.log(`Erlaubte Hosts: ${erlaubteHosts({ origins: opt.origins, port }).join(", ")}`);
    console.log(`Offen: http://${opt.host.includes(":") ? `[${opt.host}]` : opt.host}:${port}`);
  });
  for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => server.close(() => process.exit(0)));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
