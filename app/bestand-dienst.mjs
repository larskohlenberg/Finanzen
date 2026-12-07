import { execFile } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { createReadStream } from "node:fs";
import { lstat, mkdir, mkdtemp, open, readdir, readFile, realpath, rm, stat } from "node:fs/promises";
import { extname, join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { EXPORT_ARTEN, exportDateiname, exportEintraege, pruefeZipGrenzen, zipTeile } from "./export.mjs";
import { AnfrageFehler, LESE_ANSICHTEN, leseAnsicht } from "./lese-api.mjs";
import { abgelehnt, erlaubteOrigins, etagPasst, nichtGefunden, sendeDatei, sendeJson, statikErlaubt, istBestandsstatik, statischeMethodeErlaubt, statischeSegmente } from "./server-hilfen.mjs";
import { istKontext } from "./zugang/zugang.mjs";
import { erstelleSnapshotQuelle } from "./stand.mjs";
import { legeDateiAn } from "./tools/lib/datei.mjs";
import { lesestandId, mitLesestand } from "./tools/lib/lesestand.mjs";
import { loadMasterData, validateMasterData } from "./tools/validator.mjs";
import { endungErlaubt, istHeic } from "./upload-regeln.mjs";

const MAX_NAME_LAENGE = 200;
const API_INBOX = "/api/inbox";
const API_BELEGE = "/api/belege";
const API_EXPORT = "/api/export";
const API_STAND = "/api/v1/stand";
const API_GRUNDDATEN = "/api/v1/grunddaten";
const API_V1 = "/api/v1/";
const OCR_KOPF = "# Kein Textlayer";

// Rohes Pfadsegment aus der URL -> sicherer Dateiname fuer die Inbox.
// Abgelehnt statt "repariert": Pfadtrenner, Steuerzeichen, fuehrende Punkte
// (versteckte Dateien, ".", ".."), kaputte Kodierung, ueberlange Namen.
export function bereinigeDateiname(roh) {
  const ungueltig = { ok: false, status: 400, grund: "dateiname-ungueltig" };
  let name;
  try {
    name = decodeURIComponent(String(roh));
  } catch {
    return ungueltig;
  }
  name = name.normalize("NFC").trim();
  // eslint-disable-next-line no-control-regex
  if (!name || /[\u0000-\u001f\u007f/\\]/.test(name) || name.startsWith(".")) return ungueltig;
  if (name.length > MAX_NAME_LAENGE) return ungueltig;
  if (!endungErlaubt(name)) return { ok: false, status: 415, grund: "endung-nicht-erlaubt" };
  return { ok: true, name };
}

// Versuch 1 = Originalname, ab 2 mit Suffix vor der Endung: auszug-2.csv.
export function kandidatenName(name, versuch) {
  if (versuch <= 1) return name;
  const punkt = name.lastIndexOf(".");
  return `${name.slice(0, punkt)}-${versuch}${name.slice(punkt)}`;
}

// HEIC/HEIF-Upload -> Name der abgelegten JPEG-Datei.
export function jpegNameFuer(name) {
  const punkt = name.lastIndexOf(".");
  return `${punkt > 0 ? name.slice(0, punkt) : name}.jpg`;
}

// Standard-Konverter: heif-convert (Debian: libheif-examples) bestimmt das
// Ausgabeformat ueber die Endung von aus. Fehlt das Programm, kommt ENOENT.
// Nebenbilder (Tiefe, Hilfsbilder, Sequenzen) schreibt es nur auf Wunsch;
// der Aufrufer laesst ohnehin in ein eigenes Temp-Verzeichnis schreiben.
export const HEIC_TIMEOUT_MS = 60000;
export function heifConvert(ein, aus) {
  return new Promise((resolve, reject) => {
    execFile("heif-convert", ["--quiet", "-q", "90", ein, aus], { timeout: HEIC_TIMEOUT_MS, killSignal: "SIGKILL", maxBuffer: 1024 * 1024 }, (fehler) => (fehler ? reject(fehler) : resolve()));
  });
}

// Hauptbild aus dem Konverter-Verzeichnis: die verlangte Ausgabe, sonst das
// erste JPEG (mehrbildrige Dateien nummerieren ihre Ausgaben).
export async function hauptbildIn(ordner, wunschName) {
  const namen = (await readdir(ordner)).filter((n) => /\.jpe?g$/i.test(n)).sort();
  const name = namen.includes(wunschName) ? wunschName : namen[0];
  return name ? join(ordner, name) : null;
}

async function listeInbox(inboxDir) {
  let eintraege;
  try {
    eintraege = await readdir(inboxDir, { withFileTypes: true });
  } catch (fehler) {
    if (fehler.code === "ENOENT") return [];
    throw fehler;
  }
  const dateien = await Promise.all(
    eintraege
      .filter((e) => e.isFile() && !e.name.startsWith("."))
      .map(async (e) => {
        const info = await stat(join(inboxDir, e.name));
        return { name: e.name.normalize("NFC"), groesse: info.size, geaendert: info.mtime.toISOString() };
      }),
  );
  return dateien.sort((a, b) => (a.geaendert < b.geaendert ? 1 : a.geaendert > b.geaendert ? -1 : a.name.localeCompare(b.name)));
}

// Wartende Inbox-Dateien mit SHA-256 des Inhalts (Importbericht: schon
// uebernommen, aber noch nicht archiviert?).
async function inboxMitSumme(inboxDir) {
  const dateien = await listeInbox(inboxDir);
  // Inzwischen verschobene Dateien (Inbox-Lauf) fallen weg statt zu scheitern.
  const mitSumme = await Promise.all(dateien.map(async ({ name }) => {
    const inhalt = await readFile(join(inboxDir, name)).catch(() => null);
    return inhalt && { datei: name, sha256: createHash("sha256").update(inhalt).digest("hex") };
  }));
  return mitSumme.filter(Boolean);
}

// Textzwilling ohne Textebene erkennen: nur die ersten Bytes lesen.
async function beginntMitOcrKopf(pfad) {
  const datei = await open(pfad, "r");
  try {
    const puffer = Buffer.alloc(OCR_KOPF.length);
    const { bytesRead } = await datei.read(puffer, 0, puffer.length, 0);
    return puffer.subarray(0, bytesRead).toString("utf8") === OCR_KOPF;
  } finally {
    await datei.close();
  }
}

// Alle Dateien unter wurzel rekursiv, Pfade mit praefix ("Belege/..."), nach
// Pfad sortiert. Dotfiles/Dot-Ordner fehlen; Symlinks werden weder gelistet
// noch verfolgt (Dirent.isFile/isDirectory sind fuer Links false). Fehlt die
// Wurzel, ist die Liste leer.
export async function listeBelege(wurzel, praefix = "Belege") {
  const ergebnis = [];
  async function lauf(ordner, rel) {
    let eintraege;
    try {
      eintraege = await readdir(ordner, { withFileTypes: true });
    } catch (fehler) {
      if (fehler.code === "ENOENT" && rel === praefix) return;
      throw fehler;
    }
    const unterordner = [];
    await Promise.all(eintraege.map(async (e) => {
      if (e.name.startsWith(".")) return;
      const voll = join(ordner, e.name);
      const pfad = `${rel}/${e.name}`;
      if (e.isDirectory()) {
        unterordner.push([voll, pfad]);
        return;
      }
      if (!e.isFile()) return;
      const info = await lstat(voll);
      const typ = extname(e.name).slice(1).toLowerCase();
      const eintrag = { pfad, groesse: info.size, geaendert: info.mtime.toISOString(), typ };
      if (typ === "txt" && (await beginntMitOcrKopf(voll))) eintrag.ocrAusstehend = true;
      ergebnis.push(eintrag);
    }));
    for (const [voll, pfad] of unterordner) await lauf(voll, pfad);
  }
  await lauf(wurzel, praefix);
  return ergebnis.sort((a, b) => (a.pfad < b.pfad ? -1 : a.pfad > b.pfad ? 1 : 0));
}

async function sha256Datei(pfad) {
  const hash = createHash("sha256");
  for await (const teil of createReadStream(pfad)) hash.update(teil);
  return hash.digest("hex");
}

class ZuGross extends Error {}

class Umwandlung extends Error {
  constructor(status, grund, ursache) {
    super(`${grund}: ${ursache?.message ?? ""}`);
    this.status = status;
    this.grund = grund;
  }
}

// FileHandle.write darf weniger Bytes schreiben als verlangt (z. B. bei
// knappem Speicher): so lange nachschreiben, bis der ganze Puffer drin ist.
export async function schreibeVoll(datei, puffer) {
  let offset = 0;
  while (offset < puffer.length) {
    const { bytesWritten } = await datei.write(puffer, offset, puffer.length - offset);
    if (!(bytesWritten > 0)) throw new Error("Schreiben ohne Fortschritt");
    offset += bytesWritten;
  }
}

// Legt inhalt unter ziel ab, ohne je zu ueberschreiben (legeDateiAn: neue
// Datei, fsync, link, Ordner-fsync): false, wenn ziel schon existiert, auch
// wenn es gerade erst ein anderer Prozess angelegt hat.
export async function legeAbOhneUeberschreiben(inhalt, ziel) {
  try {
    await legeDateiAn(ziel, inhalt, { modus: 0o640 });
    return true;
  } catch (fehler) {
    if (fehler.code === "EEXIST") return false;
    throw fehler;
  }
}

export function erstelleBestandsDienst({ art, mandant, datenDir, inboxDir, profileDir, belegeDir, logoOrt = null, origins, port, maxBytes, heicKonverter, log, meldeUpload }) {
  const demo = art === "demo";
  const quelle = demo ? "demo" : "live";
  // Die Demo nutzt die zentrale Logo-Bibliothek nicht (ADR 0043).
  const snapshotQuelle = erstelleSnapshotQuelle(datenDir, { logoOrt: demo ? null : logoOrt, log });
  let belegeWurzel = null;
  let inboxWurzel = null;
  // Uploads nacheinander abschliessen: Namenswahl ohne Wettlauf untereinander.
  let kette = Promise.resolve();
  const exklusiv = (fn) => {
    const lauf = kette.then(fn);
    kette = lauf.catch(() => {});
    return lauf;
  };

  function protokolliere(name, groesse, ergebnis) {
    log(`${new Date().toISOString()} upload name=${JSON.stringify(String(name))} groesse=${groesse} ergebnis=${ergebnis}`);
  }

  async function nimmUpload(req, res, rohName, identitaet) {
    const origin = req.headers.origin;
    if (req.headers["x-finanzen-upload"] !== "1" || req.headers["x-finanzen-schreiben"] !== "1") {
      protokolliere(rohName, 0, "abgelehnt:kopfzeile-fehlt");
      return abgelehnt(res, 403, "kopfzeile-fehlt");
    }
    if (!origin || !erlaubteOrigins({ origins, port: port() }).includes(origin)) {
      protokolliere(rohName, 0, "abgelehnt:origin-abgelehnt");
      return abgelehnt(res, 403, "origin-abgelehnt");
    }
    const geprueft = rohName.includes("/") ? { ok: false, status: 400, grund: "dateiname-ungueltig" } : bereinigeDateiname(rohName);
    if (!geprueft.ok) {
      protokolliere(rohName, 0, `abgelehnt:${geprueft.grund}`);
      return abgelehnt(res, geprueft.status, geprueft.grund);
    }
    const name = geprueft.name;
    const angekuendigt = Number(req.headers["content-length"]);
    if (Number.isFinite(angekuendigt) && angekuendigt > maxBytes) {
      protokolliere(name, angekuendigt, "abgelehnt:zu-gross");
      return abgelehnt(res, 413, "zu-gross", { Connection: "close" });
    }

    await mkdir(inboxDir, { recursive: true });
    // Dotfile: inbox.mjs ignoriert alles mit fuehrendem Punkt, ebenso GET /api/inbox.
    const temp = join(inboxDir, `.upload-${randomBytes(8).toString("hex")}.part`);
    // HEIC/HEIF: Umwandlung in ein eigenes, frisch angelegtes Dot-Verzeichnis
    // (mkdtemp: eindeutig auch bei parallelen Uploads), das am Ende samt aller
    // Nebendateien des Konverters entfernt wird.
    const heic = istHeic(name);
    let heicOrdner = null;
    const zielName = heic ? jpegNameFuer(name) : name;
    let ablage = temp;
    let groesse = 0;
    // Antwort erst nach dem Aufraeumen der Temp-Datei senden.
    let antworte = null;
    try {
      const hash = createHash("sha256");
      const datei = await open(temp, "wx", 0o640);
      try {
        for await (const teil of req) {
          groesse += teil.length;
          if (groesse > maxBytes) throw new ZuGross();
          hash.update(teil);
          await schreibeVoll(datei, teil);
        }
        await datei.sync();
      } finally {
        await datei.close();
      }
      let inhaltHash = hash.digest("hex");

      if (heic) {
        heicOrdner = await mkdtemp(join(inboxDir, ".heic-"));
        try {
          await heicKonverter(temp, join(heicOrdner, "bild.jpg"));
        } catch (fehler) {
          throw fehler.code === "ENOENT"
            ? new Umwandlung(415, "heic-konverter-fehlt", fehler)
            : new Umwandlung(422, "heic-unlesbar", fehler);
        }
        const jpeg = await hauptbildIn(heicOrdner, "bild.jpg");
        const info = jpeg ? await lstat(jpeg) : null;
        if (!info?.isFile() || info.size === 0) throw new Umwandlung(422, "heic-unlesbar", new Error("keine JPEG-Ausgabe"));
        if (info.size > maxBytes) throw new Umwandlung(413, "zu-gross", new Error(`JPEG ${info.size} Bytes`));
        ablage = jpeg;
        groesse = info.size;
        inhaltHash = await sha256Datei(jpeg);
      }

      // Abgelegt wird eine neue Datei mit 0640, unabhaengig von der umask (auch des HEIC-Konverters).
      const inhalt = await readFile(ablage);
      const ergebnis = await exklusiv(async () => {
        for (let versuch = 1; versuch < 1000; versuch += 1) {
          const kandidat = kandidatenName(zielName, versuch);
          const ziel = join(inboxDir, kandidat);
          if (await legeAbOhneUeberschreiben(inhalt, ziel)) {
            return { code: 201, status: "hochgeladen", name: kandidat };
          }
          const vorhanden = await lstat(ziel).catch(() => null);
          if (vorhanden?.isFile() && vorhanden.size === groesse && (await sha256Datei(ziel)) === inhaltHash) {
            return { code: 200, status: "vorhanden", name: kandidat };
          }
        }
        throw new Error("kein freier Dateiname");
      });
      protokolliere(ergebnis.name, groesse, heic ? `${ergebnis.status}:umgewandelt-aus=${JSON.stringify(name)}` : ergebnis.status);
      const antwort = { status: ergebnis.status, name: ergebnis.name, ...(heic ? { umgewandelt_aus: name } : {}) };
      if (ergebnis.code === 201) await meldeUpload?.(identitaet);
      antworte = () => sendeJson(res, ergebnis.code, antwort);
    } catch (fehler) {
      if (fehler instanceof Umwandlung) {
        protokolliere(name, groesse, `abgelehnt:${fehler.grund} (${fehler.message})`);
        antworte = () => abgelehnt(res, fehler.status, fehler.grund);
      } else if (fehler instanceof ZuGross) {
        protokolliere(name, groesse, "abgelehnt:zu-gross");
        antworte = () => abgelehnt(res, 413, "zu-gross", { Connection: "close" });
      } else if (req.destroyed || req.aborted || fehler.code === "ECONNRESET" || fehler.code === "ERR_STREAM_PREMATURE_CLOSE") {
        protokolliere(name, groesse, "abgebrochen");
        res.destroy();
      } else {
        protokolliere(name, groesse, `fehler:${fehler.message}`);
        antworte = () => abgelehnt(res, 500, "serverfehler");
      }
    } finally {
      await rm(temp, { force: true });
      if (heicOrdner) await rm(heicOrdner, { recursive: true, force: true });
    }
    antworte?.();
  }

  async function liefereExport(req, res, exportArt, appWurzel) {
    if (req.method !== "GET") return abgelehnt(res, 405, "methode", { Allow: "GET" });
    if (!EXPORT_ARTEN.includes(exportArt)) return abgelehnt(res, 404, "nicht-gefunden");
    // Eine Generation. Ohne Schreibrecht (Webdienst) gibt es keine Lease, nur
    // eine Lesefrist; ein langsamer Download darf sie nicht ueberdauern. Darum
    // werden die Daten aus der Generation vorab gelesen, nur die Belege
    // (ausserhalb der Generationen) laufen gestreamt.
    return mitLesestand(datenDir, (leser) => sendeExport(res, exportArt, leser, appWurzel));
  }

  // Code-Stand fuer das Sicherungsmanifest (app/version.json, schreibt das Deploy).
  async function codeStand(appWurzel) {
    try {
      const { commit, kurz } = JSON.parse(await readFile(join(appWurzel, "version.json"), "utf8"));
      return { commit, kurz };
    } catch {
      return null;
    }
  }

  async function sendeExport(res, exportArt, leser, appWurzel) {
    const sicherung = {};
    if (exportArt === "komplett") {
      // Pruefergebnis aus derselben Generation, die exportiert wird.
      let pruefung;
      try {
        const ergebnis = validateMasterData(await loadMasterData(leser.url));
        pruefung = { gueltig: ergebnis.valid, fehler_anzahl: ergebnis.errors.length };
      } catch (fehler) {
        pruefung = { gueltig: false, fehler_anzahl: 1, meldung: `Bestand nicht lesbar: ${fehler.message}` };
      }
      Object.assign(sicherung, {
        stand: leser.id,
        code: await codeStand(appWurzel),
        pruefung,
        inboxDir,
        profileDir,
      });
    }
    const eintraege = await exportEintraege(exportArt, { datenDir: leser.ordner, belegeDir, ...sicherung });
    let groesse;
    try {
      groesse = pruefeZipGrenzen(eintraege);
    } catch (fehler) {
      log(`${new Date().toISOString()} export art=${exportArt} ergebnis=abgelehnt:${fehler.message}`);
      return abgelehnt(res, 413, "zu-gross");
    }
    for (const e of eintraege) {
      if (!e.name.startsWith("Daten/")) continue;
      const inhalt = await e.lies();
      e.lies = async () => inhalt;
    }
    const name = exportDateiname(exportArt);
    res.writeHead(200, {
      "Content-Type": "application/zip",
      "Content-Length": groesse,
      "Content-Disposition": `attachment; filename="${name}"`,
    });
    try {
      // Belege und Inbox werden live gelesen: Entsteht waehrend der Sicherung
      // eine neue Generation (Import, Ablage), passen sie nicht mehr sicher zum
      // Bestand. Dann bricht die ZIP vor dem Endesatz ab.
      const vorAbschluss = exportArt === "komplett" ? async () => {
        const jetzt = await lesestandId(datenDir);
        if (jetzt !== leser.id) throw new Error(`Bestand hat sich waehrend der Sicherung geaendert (${leser.id} -> ${jetzt})`);
      } : undefined;
      await pipeline(Readable.from(zipTeile(eintraege, { vorAbschluss })), res);
      log(`${new Date().toISOString()} export art=${exportArt} quelle=${quelle} dateien=${eintraege.length} groesse=${groesse}`);
    } catch (fehler) {
      log(`${new Date().toISOString()} export art=${exportArt} ergebnis=abgebrochen:${fehler.message}`);
      res.destroy();
    }
  }

  function bestandUnlesbar(res, art, fehler) {
    log(`${new Date().toISOString()} ${art} quelle=${quelle} ergebnis=fehler:${fehler.message}`);
    return sendeJson(res, 500, { status: "abgelehnt", grund: "bestand-unlesbar", meldung: fehler.message });
  }

  async function liefereStand(req, res) {
    if (req.method !== "GET") return abgelehnt(res, 405, "methode", { Allow: "GET" });
    let stand;
    try {
      stand = await snapshotQuelle.stand();
    } catch (fehler) {
      return bestandUnlesbar(res, "stand", fehler);
    }
    return sendeJson(res, 200, { stand });
  }

  async function liefereGrunddaten(req, res) {
    if (req.method !== "GET") return abgelehnt(res, 405, "methode", { Allow: "GET" });
    let grunddaten;
    try {
      const stand = await snapshotQuelle.stand();
      if (etagPasst(req.headers["if-none-match"], stand)) {
        res.writeHead(304, { ETag: `"${stand}"` });
        res.end();
        return;
      }
      grunddaten = await snapshotQuelle.grunddaten();
    } catch (fehler) {
      return bestandUnlesbar(res, "grunddaten", fehler);
    }
    res.writeHead(200, {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Length": Buffer.byteLength(grunddaten.body),
      ETag: `"${grunddaten.stand}"`,
    });
    res.end(grunddaten.body);
  }

  async function liefereAnsicht(req, res, name, query) {
    if (req.method !== "GET") return abgelehnt(res, 405, "methode", { Allow: "GET" });
    let bestand;
    try {
      bestand = await snapshotQuelle.bestand();
    } catch (fehler) {
      return bestandUnlesbar(res, name, fehler);
    }
    try {
      const wartend = name === "importe" && !demo ? await inboxMitSumme(inboxDir) : [];
      return sendeJson(res, 200, leseAnsicht(name, bestand, new URLSearchParams(query), { quelle, wartend }));
    } catch (fehler) {
      if (fehler instanceof AnfrageFehler) return abgelehnt(res, 400, `parameter: ${fehler.message}`);
      throw fehler;
    }
  }

  async function liefereStatik(req, res, rest) {
    if (!statischeMethodeErlaubt(req, res)) return;
    const segmente = statischeSegmente(rest);
    if (!segmente || !istBestandsstatik(segmente) || !statikErlaubt(segmente)) return nichtGefunden(res);

    // Logos nur fuer Domains, die die Grunddaten dieses Bestands nennen; jede
    // andere Datei ist 404 wie eine fehlende.
    if (segmente[0] === "data" && segmente[1] === (demo ? "demo" : "master")) return liefereLogo(req, res, segmente);
    if (!demo && segmente[0] === "data" && segmente[1] === "inbox") {
      inboxWurzel ??= await realpath(inboxDir).catch(() => null);
      return sendeDatei(req, res, inboxWurzel, segmente.slice(2), segmente);
    }
    if (segmente[0] !== "Belege" && !(demo && segmente[1] === "demo-belege")) return nichtGefunden(res);
    belegeWurzel ??= await realpath(belegeDir).catch(() => null);
    return sendeDatei(req, res, belegeWurzel, segmente.slice(segmente[0] === "Belege" ? 1 : 2), segmente);
  }

  // Bildquelle je Domain (stand.mjs): "zentral" aus der Bibliothek (nur
  // Domains mit zentralem Eintrag), "bestand" fuer Vollform-Eintraege des
  // Bestands aus dessen logos/ in der aktuellen Generation (Demo und alter
  // Bestand bis zum Umzug), mit Lease bis zum Ende der Antwort.
  async function liefereLogo(req, res, segmente) {
    const datei = segmente[3];
    if (segmente[2] !== "logos" || !datei?.endsWith(".png")) return nichtGefunden(res);
    let bild;
    try {
      bild = await snapshotQuelle.logoQuelle(datei.slice(0, -".png".length));
    } catch (fehler) {
      log(`${new Date().toISOString()} logo quelle=${quelle} ergebnis=fehler:${fehler.message}`);
      return nichtGefunden(res);
    }
    if (bild === "zentral" && logoOrt) return sendeDatei(req, res, await realpath(logoOrt).catch(() => null), [datei], segmente);
    if (bild === "bestand") return mitLesestand(datenDir, async (leser) => sendeDatei(req, res, await realpath(leser.ordner), ["logos", datei], segmente));
    return nichtGefunden(res);
  }

  async function behandle(req, res, rest, { kontext, appWurzel }) {
    if (!demo && (!istKontext(kontext) || kontext.mandant !== mandant)) {
      throw new Error("Bestandsdienst ohne passenden Mandantenkontext");
    }
    const [rohPfad, query = ""] = rest.split("?");

    if (rohPfad === API_INBOX) {
      if (req.method !== "GET") return abgelehnt(res, 405, "methode", { Allow: "GET" });
      return sendeJson(res, 200, { dateien: demo ? [] : await listeInbox(inboxDir) });
    }
    if (rohPfad === API_BELEGE) {
      if (req.method !== "GET") return abgelehnt(res, 405, "methode", { Allow: "GET" });
      return sendeJson(res, 200, { dateien: await listeBelege(belegeDir) });
    }
    if (rohPfad === API_STAND) return liefereStand(req, res);
    if (rohPfad === API_GRUNDDATEN) return liefereGrunddaten(req, res);
    if (rohPfad.startsWith(API_V1) && LESE_ANSICHTEN.includes(rohPfad.slice(API_V1.length))) {
      return liefereAnsicht(req, res, rohPfad.slice(API_V1.length), query);
    }
    if (rohPfad.startsWith(`${API_EXPORT}/`)) return liefereExport(req, res, rohPfad.slice(API_EXPORT.length + 1), appWurzel);
    if (rohPfad.startsWith(`${API_INBOX}/`)) {
      if (req.method !== "PUT") return abgelehnt(res, 405, "methode", { Allow: "PUT" });
      if (!demo && kontext.recht !== "schreiben") return abgelehnt(res, 404, "nicht-gefunden");
      const rohName = rohPfad.slice(API_INBOX.length + 1);
      if (demo) {
        protokolliere(rohName, 0, "abgelehnt:demo-modus");
        return abgelehnt(res, 409, "demo-modus");
      }
      return nimmUpload(req, res, rohName, kontext.identitaet);
    }
    if (rohPfad === "/api" || rohPfad.startsWith("/api/")) return abgelehnt(res, 404, "nicht-gefunden");
    return liefereStatik(req, res, rest);
  }

  return { behandle, snapshotQuelle };
}
