#!/usr/bin/env node
// app/mcp/server.mjs
// MCP-Server "finanzen" ueber stdio (zeilengetrenntes JSON-RPC 2.0), nur
// Node-Bordmittel. stdout traegt ausschliesslich Protokoll, Logs gehen nach
// stderr und nach <Datenort>/logs/ (metadaten-log.mjs; nur Methode/Tool/Dauer/
// Fehlerklasse, nie Inhalte).
//
//   node app/mcp/server.mjs data/master --mandant=MND-001 (--benutzer=<name>|--betrieb) [--recht=lesen|schreiben]
//
// Gedacht fuer den Start per SSH-Forced-Command; SSH_ORIGINAL_COMMAND wird
// bewusst nicht ausgewertet. App-Raum und Repo-Root ergeben sich aus der Lage
// dieses Skripts, der Datenroot muss unter <app>/data/ liegen oder, mit
// FINANZEN_DATEN, am externen Datenort (tools/lib/datenort.mjs).
import { lstat, realpath, stat } from "node:fs/promises";
import path from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { dataRootFromArg } from "../tools/data-root.mjs";
import { DatenortFehler, datenortWurzel, logisch, mandantenOrdner, pruefeDatenort, zugangOrdner } from "../tools/lib/datenort.mjs";
import { metadatenLog } from "./metadaten-log.mjs";
import { pruefeSuchbasis } from "./pfade.mjs";
import { verarbeiteZeile } from "./protokoll.mjs";
import { releaseKennung } from "./version.mjs";

import { istMandantenKennung } from "../zugang/kennung.mjs";
import { erstelleZugangsAblage } from "../zugang/zugang-ablage.mjs";
import { erstelleSicherheitsprotokoll } from "../zugang/sicherheit.mjs";
import { pruefe } from "../zugang/zugang.mjs";

const app = fileURLToPath(new URL("../", import.meta.url)).replace(/\/$/, "");
const repo = path.dirname(app);

const log = metadatenLog(app);

function abbruch(text) {
  log(text);
  process.exit(2);
}

async function kontext(argv) {
  const optionen = new Map();
  const roots = [];
  for (const arg of argv) {
    if (!arg.startsWith("--")) { roots.push(arg); continue; }
    const gleich = arg.indexOf("=");
    const name = gleich === -1 ? arg : arg.slice(0, gleich);
    if (!["--recht", "--mandant", "--benutzer", "--betrieb"].includes(name) || optionen.has(name)
      || (name === "--betrieb" ? gleich !== -1 : gleich === -1)) abbruch("Ungueltige oder doppelte Option");
    optionen.set(name, gleich === -1 ? true : arg.slice(gleich + 1));
  }
  if (roots.length !== 1) abbruch("Genau einen Datenbestand angeben: data/master oder data/demo");
  const recht = optionen.get("--recht") ?? "lesen";
  if (!["lesen", "schreiben"].includes(recht)) abbruch("--recht muss lesen oder schreiben sein");
  const [rootArg] = roots;
  const demo = rootArg === "data/demo" || path.resolve(rootArg) === path.join(app, "data", "demo");
  const mandant = optionen.get("--mandant") ?? null;
  const benutzer = optionen.get("--benutzer") ?? null;
  const betrieb = optionen.has("--betrieb");
  if (demo ? mandant !== null || benutzer !== null || betrieb : !istMandantenKennung(mandant)) {
    abbruch(demo ? "data/demo braucht keine Mandantenoptionen" : "--mandant=MND-xxx ist fuer data/master Pflicht");
  }
  if (!demo && ((benutzer === null) === !betrieb || (benutzer !== null && !/^[A-Za-z0-9._@-]{1,100}$/.test(benutzer)))) {
    abbruch("Genau eine Identitaet angeben: --benutzer=<name> oder --betrieb");
  }
  const weg = betrieb ? "betrieb" : "mcp-ssh";
  delete process.env.FINANZEN_MANDANT;
  delete process.env.FINANZEN_BENUTZER;
  delete process.env.FINANZEN_ZUGANGSWEG;
  if (mandant) {
    process.env.FINANZEN_MANDANT = mandant;
    if (benutzer) process.env.FINANZEN_BENUTZER = benutzer;
    process.env.FINANZEN_ZUGANGSWEG = weg;
  }
  let ort;
  try {
    ort = pruefeDatenort(app);
  } catch (error) {
    if (error instanceof DatenortFehler) abbruch(error.message);
    throw error;
  }
  const datenroot = demo ? path.join(app, "data", "demo") : path.join(mandantenOrdner(app, mandant), "master");
  const ctx = { app, repo, datenroot, datenrootRel: logisch(app, datenroot), recht, mandant, release: releaseKennung(app) };

  if (!demo) {
    const pruefeSitzung = zugriffspruefung(ctx, { benutzer, betrieb, weg });
    if (benutzer !== null && !await pruefeSitzung(false)) abbruch("Kein Zugriff auf diesen Mandanten");
    ctx.pruefeZugriff = async (schreibend) => {
      const zugriff = await pruefeSitzung(schreibend);
      if (zugriff) await zugriff.melde("mandant-geoeffnet", "ok");
      return zugriff;
    };
  }
  try {
    if (path.resolve(fileURLToPath(dataRootFromArg(rootArg))) !== datenroot) abbruch("Datenbestand passt nicht zur Sitzung");
  } catch (error) {
    if (error instanceof DatenortFehler) abbruch(error.message);
    throw error;
  }
  if (benutzer === null && !(await stat(datenroot).catch(() => null))?.isDirectory()) abbruch("Datenroot existiert nicht");
  ctx.suchbasis = await pruefeSuchbasis(datenroot);
  log(ort);
  return ctx;
}

function zugriffspruefung({ datenroot, mandant, recht }, { benutzer, betrieb, weg }) {
  const zugang = zugangOrdner(app);
  const ablage = erstelleZugangsAblage(zugang);
  const protokoll = erstelleSicherheitsprotokoll(path.join(zugang, "sicherheit.jsonl"), { log });
  const identitaet = { weg, benutzer };
  const hatZugang = lstat(zugang).then(() => true, () => false);
  const melde = async (ereignis, ergebnis, grund) => {
    if (!betrieb || await hatZugang) await protokoll.melde({ ...identitaet, ereignis, mandant, ergebnis, grund });
  };
  return async (schreibend) => {
    const { daten } = await ablage.lies();
    const registry = daten?.mandanten.mandanten.find((m) => m.id === mandant);
    // Ein ausdruecklicher Betriebszugang bleibt zur Reparatur nutzbar.
    const zugangsdaten = betrieb && !registry
      ? { zugang: { benutzer: [] }, mandanten: { mandanten: [{ id: mandant, name: mandant }] } }
      : daten;
    const erlaubnis = zugangsdaten && pruefe({ identitaet, mandant, recht: schreibend ? "schreiben" : "lesen" }, zugangsdaten);
    if (!erlaubnis?.ok || (schreibend && recht !== "schreiben")) {
      await melde("abgewiesen", "abgewiesen", erlaubnis?.detail ?? (!zugangsdaten ? "zugang-unlesbar" : "nur-lesen"));
      return null;
    }

    const basis = await realpath(datenortWurzel(app)).catch(() => null);
    const ordner = mandantenOrdner(app, mandant);
    const echt = basis && path.join(basis, "mandanten", mandant);
    const master = await realpath(datenroot).catch(() => null);
    let ortOk = Boolean(echt && await realpath(ordner).catch(() => null) === echt
      && master?.startsWith(echt + path.sep) && (await stat(master).catch(() => null))?.isDirectory());
    if (ortOk) {
      for (const name of ["inbox", "import-profile", "Belege", "papierkorb"]) {
        const eintrag = await lstat(path.join(ordner, name)).catch((fehler) => {
          if (fehler.code === "ENOENT") return null;
          return false;
        });
        if (eintrag === false || (eintrag && !eintrag.isDirectory())) { ortOk = false; break; }
      }
    }
    if (!ortOk) {
      await melde("abgewiesen", "abgewiesen", "unbekannter-mandant");
      return null;
    }
    return { recht: recht === "schreiben" ? erlaubnis.kontext.recht : "lesen", mandantenname: registry?.name ?? mandant, melde };
  };
}

async function main() {
  const ctx = await kontext(process.argv.slice(2));
  log(`gestartet, recht=${ctx.recht}, release=${ctx.release}`);
  const offen = new Set();
  const zeilen = createInterface({ input: process.stdin, crlfDelay: Infinity });
  zeilen.on("line", (zeile) => {
    const auftrag = verarbeiteZeile(ctx, zeile, log)
      .then((antwort) => { if (antwort) process.stdout.write(`${antwort}\n`); })
      .catch((error) => log(`unerwartet: ${error.name}`))
      .finally(() => offen.delete(auftrag));
    offen.add(auftrag);
  });
  zeilen.on("close", async () => {
    await Promise.allSettled([...offen]);
    log("beendet");
  });
}

main();
