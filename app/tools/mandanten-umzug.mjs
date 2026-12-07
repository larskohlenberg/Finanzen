#!/usr/bin/env node
// Verschiebt das alte Layout per rename, damit Generationen und Hardlinks
// erhalten bleiben. Bei einem Fehler gehen bereits verschobene Ordner zurueck.
import { lstat, mkdir, readlink, realpath, rename, rm, rmdir, stat } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { cliFehler } from "./data-root.mjs";
import { DatenortFehler, datenortWurzel, externerDatenort, mandantenOrdner, zugangOrdner } from "./lib/datenort.mjs";
import { existiert, MANDANTEN_ABLAGEN, neueZugangsdaten, optionen, schreibeNeueZugangsdaten, validiereMandant } from "./lib/mandanten-betrieb.mjs";
import { nimmSperre } from "./lib/schreibsperre.mjs";
import { naechsteKennung } from "../zugang/kennung.mjs";
import { erstelleSicherheitsprotokoll } from "../zugang/sicherheit.mjs";

const app = fileURLToPath(new URL("../", import.meta.url));

async function umzugspfade(wurzel, ziel) {
  const quelleMaster = join(wurzel, "master");
  if (!(await stat(quelleMaster).catch(() => null))?.isDirectory() || await existiert(dirname(ziel)) || await existiert(zugangOrdner(app))) {
    throw new DatenortFehler("Altes Layout ohne mandanten/ und zugang/ erforderlich");
  }
  const pfade = [];
  if ((await lstat(quelleMaster)).isSymbolicLink()) {
    const verweis = await readlink(quelleMaster);
    const basis = resolve(wurzel, dirname(verweis));
    if (isAbsolute(verweis) || !basis.startsWith(wurzel + sep) || dirname(basis) !== wurzel || basename(verweis) !== "aktuell"
      || dirname(await realpath(basis)) !== await realpath(wurzel)) {
      throw new DatenortFehler("master muss relativ auf eine Generationsbasis neben master zeigen");
    }
    pfade.push([basis, join(ziel, basename(basis))]);
  }
  for (const name of MANDANTEN_ABLAGEN) {
    const ordner = name === "Belege" && !externerDatenort() ? join(app, "Belege") : join(wurzel, name);
    if (await existiert(ordner)) pfade.push([ordner, join(ziel, name)]);
  }
  return pfade;
}

async function main(argv) {
  const opt = optionen(argv, ["admin", "mitglieder", "name", "schreiben"]);
  const wurzel = datenortWurzel(app);
  const id = naechsteKennung([]);
  const ziel = mandantenOrdner(app, id);
  const zugang = zugangOrdner(app);
  const daten = neueZugangsdaten({
    id, name: opt.name ?? "Haushalt", angelegt: new Date().toISOString().slice(0, 10),
  }, opt.admin, opt.mitglieder?.split(",").map((n) => n.trim()) ?? []);
  const plan = await umzugspfade(wurzel, ziel);
  console.log(`${opt.schreiben ? "Umzug" : "Vorschau"}: ${id}`);
  for (const [von, nach] of plan) console.log(`  ${von} -> ${nach}`);
  if (!opt.schreiben) return;
  const sperre = await nimmSperre(wurzel);
  try {
    const pfade = await umzugspfade(wurzel, ziel);
    const verschoben = [];
    await mkdir(dirname(ziel));
    try {
      await mkdir(ziel);
      for (const [von, nach] of pfade) {
        await rename(von, nach);
        verschoben.push([von, nach]);
      }
      for (const name of MANDANTEN_ABLAGEN) await mkdir(join(ziel, name), { recursive: true });
      process.env.FINANZEN_MANDANT = id;
      await validiereMandant(join(ziel, "master"));
      await schreibeNeueZugangsdaten(zugang, daten);
    } catch (fehler) {
      for (const [von, nach] of verschoben.reverse()) await rename(nach, von);
      await rm(ziel, { recursive: true, force: true });
      await rmdir(dirname(ziel));
      await rm(zugang, { recursive: true, force: true });
      throw fehler;
    }
    await erstelleSicherheitsprotokoll(join(zugang, "sicherheit.jsonl")).melde({
      ereignis: "umzug", mandant: id, weg: "betrieb", ergebnis: "ok",
    });
    console.log("Umgezogen und validiert.");
  } finally {
    await sperre.freigeben();
  }
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch(cliFehler);
}
