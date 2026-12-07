import { createReadStream } from "node:fs";
import { readFile, realpath, stat } from "node:fs/promises";
import { createHash } from "node:crypto";
import { extname, join, sep } from "node:path";
import { pipeline } from "node:stream/promises";
import { endungErlaubt } from "./upload-regeln.mjs";

export const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".jsonl": "application/x-ndjson; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".heic": "image/heic",
  ".heif": "image/heif",
  ".ico": "image/x-icon",
  ".pdf": "application/pdf",
  ".txt": "text/plain; charset=utf-8",
  ".md": "text/markdown; charset=utf-8",
  ".csv": "text/csv; charset=utf-8",
  ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ".xls": "application/vnd.ms-excel",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".otf": "font/otf",
};

// Rasterbilder (Belegfotos) im eigenen Tab: der Browser baut dafuer ein
// Bild-Dokument mit eigenen Inline-Styles (Zentrieren, Zoomen), die die
// App-CSP blockiert. Rasterbilder fuehren keinen Code aus; fuer sie gilt
// eine engere CSP ohne Skripte, nur mit Inline-Styles. SVG bleibt bei der
// App-CSP, weil es Skripte enthalten kann.
const RASTERBILD_CSP = "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'";
const RASTERBILDER = new Set([".png", ".jpg", ".jpeg", ".heic", ".heif"]);

export function erlaubteOrigins({ origins, port }) {
  return origins ?? [`http://127.0.0.1:${port}`, `http://localhost:${port}`];
}

// Was der Browser aus app/ bekommt; alles andere ist 404.
// - App-Shell: SHELL plus die Module aus browserModule (Modulgraph ab index.html)
// - data/<bestand>/: nur die Logos in data/<bestand>/logos/, dort nur PNG, wie
//   es tools/logos.mjs ablegt. Die Bestandsdateien kommen ueber die Grunddaten.
// - Belege/ und data/demo-belege/: Dokumente, aber nichts, was der Browser
//   ausfuehren koennte
// - data/inbox/: nur wartende Uploads (oberste Ebene, Upload-Endungen), fuer
//   die Links der Hochladen-Seite
// vendor/: unveraenderte Fremdbibliotheken (ADR 0039); ihre Module laufen ueber
// den Modulgraphen, ihre Stile stehen hier.
export const SHELL = new Set(["index.html", "styles.css", "vendor/vanilla-calendar-pro/index.css", "version.json", "sitzung.json"]);
const BESTAENDE = new Set(["master", "demo"]);
const AUSFUEHRBAR = new Set([".html", ".htm", ".xhtml", ".xht", ".shtml", ".svg", ".svgz", ".xml", ".xsl", ".xslt", ".js", ".mjs", ".cjs", ".wasm"]);

export function statikErlaubt(segmente, { module = new Set() } = {}) {
  const endung = extname(segmente.at(-1) ?? "").toLowerCase();
  if (segmente[0] === "Belege") return segmente.length > 1 && !AUSFUEHRBAR.has(endung);
  if (segmente[0] === "data") {
    const [, bestand, datei, ...rest] = segmente;
    if (bestand === "inbox") return rest.length === 0 && endungErlaubt(datei ?? "");
    if (bestand === "demo-belege") return datei !== undefined && !AUSFUEHRBAR.has(endung);
    if (!BESTAENDE.has(bestand)) return false;
    return datei === "logos" && rest.length === 1 && endung === ".png";
  }
  const pfad = segmente.join("/");
  return SHELL.has(pfad) || module.has(pfad);
}

// Der Dateipfad legt den Bestand fest, auch wenn ?quelle anders lautet.
export function statischeBestandsquelle(segmente) {
  if (segmente[0] === "Belege") return "live";
  if (segmente[0] !== "data") return null;
  if (segmente[1] === "demo" || segmente[1] === "demo-belege") return "demo";
  if (segmente[1] === "master" || segmente[1] === "inbox") return "live";
  return null;
}

export function statischeSegmente(rest) {
  const rohPfad = rest.split("?")[0].split("#")[0];
  let pfad;
  try {
    pfad = decodeURIComponent(rohPfad);
  } catch {
    return null;
  }
  if (!pfad.startsWith("/") || /[\u0000\\]/.test(pfad)) return null;
  if (pfad === "/") pfad = "/index.html";
  // Kein Listing, keine versteckten Dateien, kein "..".
  const segmente = pfad.slice(1).split("/");
  return segmente.some((s) => s === "" || s.startsWith(".")) ? null : segmente;
}

export function statischeMethodeErlaubt(req, res) {
  if (req.method === "GET" || req.method === "HEAD") return true;
  res.writeHead(405, { Allow: "GET, HEAD", "Content-Type": "text/plain; charset=utf-8" });
  res.end("Methode nicht erlaubt\n");
  return false;
}

function etagListePasst(kopf, etag) {
  return etagPasst(kopf, etag.slice(1, -1));
}

// If-None-Match gegen den aktuellen Stand: Liste, schwache Tags und * erlaubt.
export function etagPasst(kopf, stand) {
  if (typeof kopf !== "string" || !kopf.trim()) return false;
  return kopf.split(",").map((tag) => tag.trim().replace(/^W\//, "")).some((tag) => tag === "*" || tag === `"${stand}"`);
}

// --- HTTP ------------------------------------------------------------------

export function sendeJson(res, status, objekt, extra = {}) {
  const body = JSON.stringify(objekt);
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Content-Length": Buffer.byteLength(body), ...extra });
  res.end(body);
}

export function abgelehnt(res, status, grund, extra) {
  sendeJson(res, status, { status: "abgelehnt", grund }, extra);
}

export function nichtGefunden(res) {
  res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
  res.end("Nicht gefunden\n");
}

export function innerhalb(wurzel, pfad) {
  return pfad === wurzel || pfad.startsWith(wurzel + sep);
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
const IMMUTABLE = "private, max-age=31536000, immutable";
const etagCache = new Map();
export async function inhaltsEtag(echt, info) {
  const schluessel = `${info.size}:${info.mtimeMs}`;
  const bekannt = etagCache.get(echt);
  if (bekannt?.schluessel === schluessel) return bekannt.etag;
  const etag = `"${createHash("sha256").update(await readFile(echt)).digest("hex").slice(0, 16)}"`;
  etagCache.set(echt, { schluessel, etag });
  return etag;
}

// Eine Datei unterhalb von wurzel ausliefern; segmente ist der ganze URL-Pfad.
// cache (nur Code-Assets): Cache-Control statt no-store, dazu ein Inhalts-ETag;
// passt version zum Inhalt, immutable.
export async function sendeDatei(req, res, wurzel, teile, segmente, { cache, version } = {}) {
  if (!wurzel) return nichtGefunden(res);
  const ziel = join(wurzel, ...teile);
  if (!innerhalb(wurzel, ziel)) return nichtGefunden(res);
  let echt;
  let info;
  try {
    echt = await realpath(ziel);
    info = await stat(echt);
  } catch {
    return nichtGefunden(res);
  }
  // Symlinks, die aus ihrer Wurzel hinauszeigen, werden nicht ausgeliefert.
  if (!innerhalb(wurzel, echt) || !info.isFile()) return nichtGefunden(res);

  const endung = extname(echt).toLowerCase();
  // Auch nicht ueber einen Symlink mit harmlosem Namen (a.pdf -> a.html).
  if (AUSFUEHRBAR.has(endung) && (segmente[0] === "Belege" || segmente[0] === "data")) return nichtGefunden(res);
  if (cache) {
    const etag = await inhaltsEtag(echt, info);
    res.setHeader("Cache-Control", version && `"${version}"` === etag ? IMMUTABLE : cache);
    res.setHeader("ETag", etag);
    res.removeHeader("Pragma");
    res.removeHeader("Expires");
    if (etagListePasst(req.headers["if-none-match"], etag)) {
      res.writeHead(304);
      res.end();
      return;
    }
  }
  res.writeHead(200, {
    "Content-Type": MIME[endung] ?? "application/octet-stream",
    "Content-Length": info.size,
    ...(RASTERBILDER.has(endung) ? { "Content-Security-Policy": RASTERBILD_CSP } : {}),
  });
  if (req.method === "HEAD") {
    res.end();
    return;
  }
  await pipeline(createReadStream(echt), res).catch(() => res.destroy());
}

