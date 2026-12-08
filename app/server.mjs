// app/server.mjs
// Zentraler Eingang fuer App-Shell, Demo und Bestandsdienste je Mandant.
// Die Adresse bestimmt den Mandanten, der Proxy liefert die Identitaet.
// Ohne Proxy ist der Start nur im ausdruecklichen lokalen Modus moeglich.
import http from "node:http";
import { behandleAdmin } from "./admin-api.mjs";
import { lstat, readFile, readdir, realpath, stat } from "node:fs/promises";
import { isIP } from "node:net";
import { dirname, join, posix, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { erstelleBestandsDienst, heifConvert } from "./bestand-dienst.mjs";
import { abgelehnt, erlaubteOrigins, inhaltsEtag, innerhalb, MIME, nichtGefunden, sendeDatei, sendeJson, SHELL, statikErlaubt, istBestandsstatik, statischeMethodeErlaubt, statischeSegmente } from "./server-hilfen.mjs";
import { datenortWurzel, logoBibliothekOrdner, mandantenOrdner, physisch, pruefeDatenort, zugangOrdner } from "./tools/lib/datenort.mjs";
import { MAX_UPLOAD_BYTES } from "./upload-regeln.mjs";

import { bestandOrte } from "./tools/lib/bestand-orte.mjs";
import { ermittleIdentitaet, normalisiereIp, zerlegeAdresse } from "./zugang/eingang.mjs";
import { erlaubteMandanten, istAdmin, pruefe } from "./zugang/zugang.mjs";
import { erstelleZugangsAblage } from "./zugang/zugang-ablage.mjs";

import { erstelleSicherheitsprotokoll } from "./zugang/sicherheit.mjs";
import { istMandantenKennung } from "./zugang/kennung.mjs";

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

// Erlaubte Host-Kopfzeilen (Schutz gegen DNS-Rebinding): lokal nur Loopback
// mit Port, mit --origin nur der Host der Origin — mit und ohne Default-Port.
export function erlaubteHosts({ origins, port }) {
  if (!origins) return [`127.0.0.1:${port}`, `localhost:${port}`, `[::1]:${port}`];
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

export function parseArgs(argv) {
  const opt = { host: "127.0.0.1", port: 8000, proxyIp: null, lokal: false, origins: null };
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
    } else if (arg === "--lokal") opt.lokal = true;
    else throw new Error(`Unbekannte Option ${arg}`);
  }
  if (!opt.proxyIp && !opt.lokal) throw new Error("Ohne --proxy-ip nur mit --lokal starten.");
  if (opt.proxyIp && opt.lokal) throw new Error("--lokal und --proxy-ip schliessen einander aus.");
  if (opt.lokal && opt.host !== "127.0.0.1" && opt.host !== "::1") {
    throw new Error("--lokal darf nur auf einer Loopback-Adresse lauschen.");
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

function keinZugang(res, status) {
  res.writeHead(status, { "Content-Type": "text/html; charset=utf-8" });
  res.end('<!doctype html><html lang="de"><meta charset="utf-8"><title>Kein Zugang</title><h1>Kein Zugang</h1></html>');
}

function mandantNichtGefunden(res, rest) {
  if (rest === "/") return keinZugang(res, 404);
  return abgelehnt(res, 404, "nicht-gefunden");
}

export function createAppServer({ appDir, env = process.env, proxyIp = null, lokal = false, origins = null, maxBytes = MAX_UPLOAD_BYTES, heicKonverter = heifConvert, log = console.log, jetzt = () => new Date() }) {
  if (lokal && proxyIp) throw new Error("--lokal und --proxy-ip schliessen einander aus.");
  let appWurzel = null;
  let module = null;
  const port = () => server.address()?.port;
  const gemeinsam = { origins, port, maxBytes, heicKonverter, log };
  const zugang = zugangOrdner(appDir, env);
  const protokoll = erstelleSicherheitsprotokoll(join(zugang, "sicherheit.jsonl"), { jetzt, log });
  const ablage = erstelleZugangsAblage(zugang, protokoll);
  let letzterLesefehler = -Infinity;
  const dienste = new Map();
  const demo = erstelleBestandsDienst({
    ...gemeinsam, art: "demo", mandant: null,
    datenDir: physisch(appDir, "data/demo", env),
    belegeDir: physisch(appDir, "data/demo-belege", env),
  });

  async function mandantenDienst(mandant) {
    const ordner = mandantenOrdner(appDir, mandant, env);
    const datenDir = join(ordner, "master");
    const orte = bestandOrte(appDir, datenDir, env);
    const wurzel = await realpath(datenortWurzel(appDir, env)).catch(() => null);
    if (!wurzel) return null;
    const echt = join(wurzel, "mandanten", mandant);
    if (await realpath(ordner).catch(() => null) !== echt) return null;
    const master = await realpath(datenDir).catch(() => null);
    if (!master || !innerhalb(echt, master) || !(await stat(master).catch(() => null))?.isDirectory()) return null;

    // Die Wurzeln selbst duerfen keine Verweise in andere Ablagen sein.
    for (const [pfad, name] of [[orte.inbox, "inbox"], [orte.profile, "import-profile"], [orte.belege, "Belege"]]) {
      const eintrag = await lstat(pfad).catch((fehler) => {
        if (fehler.code === "ENOENT") return null;
        throw fehler;
      });
      if (eintrag && (!eintrag.isDirectory() || await realpath(pfad) !== join(echt, name))) return null;
    }
    if (!dienste.has(mandant)) {
      dienste.set(mandant, erstelleBestandsDienst({
        ...gemeinsam, art: "mandant", mandant, datenDir, logoOrt: logoBibliothekOrdner(appDir, env),
        inboxDir: orte.inbox, profileDir: orte.profile, belegeDir: orte.belege,
        meldeUpload: (identitaet) => protokoll.melde({ ...identitaet, ereignis: "schreiben", mandant, ergebnis: "ok", grund: "upload" }),
      }));
    }
    return dienste.get(mandant);
  }

  async function behandle(req, res) {
    for (const [k, v] of Object.entries(BASIS_KOPFZEILEN)) res.setHeader(k, v);
    const host = String(req.headers.host ?? "").toLowerCase();
    const identitaet = ermittleIdentitaet(req, { proxyIp, lokal });
    if (!identitaet || !erlaubteHosts({ origins, port: port() }).includes(host)) {
      res.writeHead(403, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Zugriff verweigert\n");
      return;
    }
    const fragezeichen = req.url.indexOf("?");
    const rohPfad = fragezeichen < 0 ? req.url : req.url.slice(0, fragezeichen);
    const query = fragezeichen < 0 ? "" : req.url.slice(fragezeichen);
    const adresse = zerlegeAdresse(rohPfad);
    if (adresse.bereich === "ungueltig") {
      const html = req.headers.accept?.split(",").some((typ) => typ.split(";", 1)[0].trim() === "text/html");
      return html ? keinZugang(res, 404) : nichtGefunden(res);
    }
    const gelesen = await ablage.lies();
    let daten = gelesen.daten;
    if (gelesen.fehler) {
      const zeit = jetzt().getTime();
      if (zeit - letzterLesefehler >= 60_000) {
        letzterLesefehler = zeit;
        await protokoll.melde({ ereignis: "zugang-unlesbar", weg: identitaet.weg, ergebnis: "abgewiesen" });
      }
      if (!lokal) {
        if (adresse.bereich === "wurzel") return keinZugang(res, 403);
        return mandantNichtGefunden(res, adresse.rest);
      }
      // Ohne lesbare Zugangsdateien hat nur der ausdruecklich lokale Modus
      // Zugriff. Seine Liste stammt dann aus den vorhandenen Mandantenordnern.
      const ordner = await readdir(join(datenortWurzel(appDir, env), "mandanten"), { withFileTypes: true }).catch(() => []);
      daten = {
        zugang: { format: 1, benutzer: [] },
        mandanten: { format: 1, mandanten: ordner.filter((e) => e.isDirectory() && istMandantenKennung(e.name)).map((e) => ({ id: e.name, name: e.name })) },
      };
    }
    if (adresse.bereich === "wurzel") {
      const erster = erlaubteMandanten(identitaet, daten)[0];
      const ziel = erster ? `/m/${erster.id}/` : istAdmin(identitaet, daten) ? "/admin/" : null;
      if (!ziel) return keinZugang(res, 403);
      res.writeHead(302, { Location: ziel });
      return res.end();
    }

    let dienst = demo;
    let kontext;
    if (adresse.bereich === "mandant") {
      const mandant = adresse.mandant;
      const recht = req.method === "PUT" || req.method === "POST" ? "schreiben" : "lesen";
      const erlaubnis = pruefe({ identitaet, mandant, recht }, daten);
      dienst = erlaubnis.ok ? await mandantenDienst(mandant) : null;
      if (!dienst) {
        await protokoll.melde({
          ...identitaet, ereignis: "abgewiesen", mandant, ergebnis: "abgewiesen",
          grund: erlaubnis.ok ? "unbekannter-mandant" : erlaubnis.detail,
        });
        return mandantNichtGefunden(res, adresse.rest);
      }
      kontext = erlaubnis.kontext;
      await protokoll.melde({ ...identitaet, ereignis: "mandant-geoeffnet", mandant, ergebnis: "ok" });
    }
    if (adresse.rest === "/api/ich" && req.method === "GET") {
      const benutzer = daten.zugang.benutzer.find((b) => b.name === identitaet.benutzer);
      return sendeJson(res, 200, {
        benutzer: identitaet.benutzer,
        anzeigename: benutzer?.anzeigename ?? (lokal ? "Lokal" : null),
        admin: istAdmin(identitaet, daten),
        mandanten: erlaubteMandanten(identitaet, daten),
      }, { "Cache-Control": "no-store" });
    }
    if (adresse.bereich === "mandant" && adresse.rest === "/api/protokoll" && req.method === "GET") {
      const tage = Number(new URLSearchParams(query).get("tage") ?? 30);
      if (!Number.isInteger(tage) || tage < 1 || tage > 365) return abgelehnt(res, 400, "tage-ungueltig");
      await ablage.holeProtokollNach();
      const zeilen = await protokoll.lies({ seitTagen: tage, mandant: kontext.mandant });
      return sendeJson(res, 200, {
        zeilen: istAdmin(identitaet, daten) ? zeilen : zeilen.filter((z) => z.benutzer === identitaet.benutzer),
      });
    }
    if (adresse.bereich === "admin") {
      if (!istAdmin(identitaet, daten)) {
        await protokoll.melde({ ...identitaet, ereignis: "abgewiesen", ergebnis: "abgewiesen", grund: "kein-admin" });
        return mandantNichtGefunden(res, adresse.rest);
      }
      if (adresse.rest === "/api" || adresse.rest.startsWith("/api/")) {
        return behandleAdmin(req, res, adresse.rest + query, { identitaet, ablage, protokoll, origins, port });
      }
    }

    if (adresse.rest === "/" && !rohPfad.endsWith("/")) {
      res.writeHead(302, { Location: rohPfad + "/" + query });
      return res.end();
    }
    appWurzel ??= await realpath(appDir);
    // Einmal je Serverstart: ein Deploy startet den Dienst neu.
    module ??= await browserModule(appWurzel);
    const rest = adresse.rest + query;
    const segmente = statischeSegmente(rest);
    const optionen = { kontext, module, appWurzel };
    if (rest.startsWith("/api/") || adresse.rest === "/api" || (segmente && istBestandsstatik(segmente))) {
      return dienst.behandle(req, res, rest, optionen);
    }
    return liefereAppStatik(req, res, optionen, segmente);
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
    opt = parseArgs(process.argv.slice(2));
    ort = pruefeDatenort(appDir);
  } catch (fehler) {
    console.error(fehler.message);
    console.error("Aufruf: node app/server.mjs [--host <adresse>] [--port <zahl>] (--proxy-ip <ip> | --lokal) [--origin <url>[,<url>]]");
    process.exit(2);
  }
  const server = createAppServer({ appDir, proxyIp: opt.proxyIp, lokal: opt.lokal, origins: opt.origins });
  server.on("error", (fehler) => {
    if (fehler.code === "EADDRINUSE") console.error(`Port ${opt.port} auf ${opt.host} ist bereits belegt — anderen Port mit --port waehlen.`);
    else if (fehler.code === "EACCES") console.error(`Keine Berechtigung fuer ${opt.host}:${opt.port}.`);
    else console.error(`Server-Start fehlgeschlagen: ${fehler.message}`);
    process.exit(1);
  });
  server.listen(opt.port, opt.host, () => {
    const { port } = server.address();
    console.log(`App-Server fuer ${appDir}, ${ort}`);
    console.log(opt.proxyIp ? `Betriebsmodus: nur Anfragen von ${opt.proxyIp} mit Remote-User` : "Lokaler Modus (ohne Proxy-Pruefung)");
    console.log(`Erlaubte Origins: ${erlaubteOrigins({ origins: opt.origins, port }).join(", ")}`);
    console.log(`Erlaubte Hosts: ${erlaubteHosts({ origins: opt.origins, port }).join(", ")}`);
    console.log(`Offen: http://${opt.host.includes(":") ? `[${opt.host}]` : opt.host}:${port}`);
  });
  for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => server.close(() => process.exit(0)));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
