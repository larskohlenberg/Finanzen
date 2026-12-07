#!/usr/bin/env node
// Legt einen Mandanten mit leerem Bestand und getrennten Ablagen an.
import { mkdir, readdir, rm } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { cliFehler } from "./data-root.mjs";
import { planNeuerBestand } from "./neuer-bestand.mjs";
import { legeDateiAn } from "./lib/datei.mjs";
import { DatenortFehler, datenortWurzel, mandantenOrdner, pruefeDatenort, zugangOrdner } from "./lib/datenort.mjs";
import { existiert, MANDANTEN_ABLAGEN, neueZugangsdaten, optionen, schreibeNeueZugangsdaten, validiereMandant, validiereZugang } from "./lib/mandanten-betrieb.mjs";
import { nimmSperre } from "./lib/schreibsperre.mjs";
import { istMandantenKennung, naechsteKennung } from "../zugang/kennung.mjs";
import { erstelleZugangsAblage } from "../zugang/zugang-ablage.mjs";
import { erstelleSicherheitsprotokoll } from "../zugang/sicherheit.mjs";

const app = fileURLToPath(new URL("../", import.meta.url));

async function vorbereiten(opt, zugang, ablage) {
  const gelesen = await ablage.lies();
  const vorhanden = await Promise.all(["zugang.json", "mandanten.json"].map((n) => existiert(join(zugang, n))));
  if (gelesen.fehler && vorhanden.some(Boolean)) throw new DatenortFehler(gelesen.fehler);
  const physische = await readdir(join(datenortWurzel(app), "mandanten")).catch((e) => {
    if (e.code === "ENOENT") return [];
    throw e;
  });
  const register = gelesen.daten?.mandanten.mandanten ?? [];
  const id = naechsteKennung([...register.map((m) => m.id), ...physische.filter(istMandantenKennung)]);
  const mandant = { id, name: opt.name, angelegt: new Date().toISOString().slice(0, 10) };
  const daten = gelesen.daten
    ? { ...gelesen.daten, mandanten: { format: 1, mandanten: [...register, mandant] } }
    : neueZugangsdaten(mandant, opt.admin);
  validiereZugang(daten);
  return { id, daten, stand: gelesen.stand };
}

async function main(argv) {
  const opt = optionen(argv, ["name", "admin", "schreiben"]);
  if (!opt.name) throw new DatenortFehler("Aufruf: neuer-mandant.mjs --name=<Anzeigename> [--admin=<benutzer>] [--schreiben]");
  pruefeDatenort(app);
  const wurzel = datenortWurzel(app);
  const zugang = zugangOrdner(app);
  const ablage = erstelleZugangsAblage(zugang);
  const { dateien } = planNeuerBestand([]);
  const plan = await vorbereiten(opt, zugang, ablage);
  const ziel = mandantenOrdner(app, plan.id);
  console.log(`${opt.schreiben ? "Anlegen" : "Vorschau"}: ${plan.id} unter ${ziel}`);
  for (const ordner of MANDANTEN_ABLAGEN) console.log(`  ${ordner}/`);
  for (const datei of Object.keys(dateien)) console.log(`  master/${datei}`);
  if (!opt.schreiben) return;
  await mkdir(wurzel, { recursive: true });
  const sperre = await nimmSperre(wurzel);
  try {
    const aktuell = await vorbereiten(opt, zugang, ablage);
    if (aktuell.id !== plan.id || aktuell.stand !== plan.stand) throw new DatenortFehler("Datenort geaendert. Vorschau erneut ausfuehren.");
    await mkdir(dirname(ziel), { recursive: true });
    await mkdir(ziel);
    try {
      for (const ordner of MANDANTEN_ABLAGEN) await mkdir(join(ziel, ordner));
      for (const [datei, inhalt] of Object.entries(dateien)) await legeDateiAn(join(ziel, "master", datei), inhalt);
      await validiereMandant(join(ziel, "master"));
      if (plan.stand) await ablage.aendere(() => plan.daten, { stand: plan.stand });
      else await schreibeNeueZugangsdaten(zugang, plan.daten);
    } catch (fehler) {
      await rm(ziel, { force: true, recursive: true });
      throw fehler;
    }
    await erstelleSicherheitsprotokoll(join(zugang, "sicherheit.jsonl")).melde({
      ereignis: "mandant-angelegt", mandant: plan.id, weg: "betrieb", ergebnis: "ok",
    });
    console.log("Danach auf dem Server: sudo finanzen-aktualisieren (Schreibrecht fuer die neue Inbox).");
  } finally {
    await sperre.freigeben();
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch(cliFehler);
}
