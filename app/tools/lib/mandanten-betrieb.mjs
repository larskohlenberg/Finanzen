// Gemeinsame Schritte der Mandanten-Werkzeuge. Zugriffsdaten entstehen erst
// nach erfolgreicher Pruefung des neuen Datenorts.
import { lstat, unlink } from "node:fs/promises";
import { join } from "node:path";
import { pruefeZugangsdaten } from "../../zugang/zugang.mjs";
import { loadMasterData, validateMasterData } from "../validator.mjs";
import { legeDateiAn } from "./datei.mjs";
import { DatenortFehler } from "./datenort.mjs";
import { mitLesestand } from "./lesestand.mjs";

export const MANDANTEN_ABLAGEN = ["master", "inbox", "import-profile", "papierkorb", "Belege"];

export function optionen(argv, namen) {
  const auswahl = {};
  for (const arg of argv) {
    const [schalter, ...wertTeile] = arg.split("=");
    const name = schalter.slice(2);
    if (!schalter.startsWith("--") || !namen.includes(name) || Object.hasOwn(auswahl, name)) {
      throw new DatenortFehler("Ungueltige oder doppelte Option");
    }
    const wert = wertTeile.join("=");
    if (name === "schreiben" ? wertTeile.length : !wert.trim()) throw new DatenortFehler(`Ungueltige Option --${name}`);
    auswahl[name] = name === "schreiben" ? true : wert;
  }
  return auswahl;
}

export async function existiert(pfad) {
  return lstat(pfad).then(() => true, (fehler) => {
    if (fehler.code !== "ENOENT") throw fehler;
    return false;
  });
}

export function neueZugangsdaten(mandant, admin, mitglieder = []) {
  if (!admin) throw new DatenortFehler("--admin ist fuer die Ersteinrichtung Pflicht");
  const benutzer = [admin, ...mitglieder].map((name, i) => ({
    name, anzeigename: name, admin: i === 0, rechte: { [mandant.id]: "schreiben" },
  }));
  const daten = { zugang: { format: 1, benutzer }, mandanten: { format: 1, mandanten: [mandant] } };
  validiereZugang(daten);
  return daten;
}

export function validiereZugang(daten) {
  const fehler = pruefeZugangsdaten(daten);
  if (fehler.length) throw new DatenortFehler(fehler[0]);
}

export async function schreibeNeueZugangsdaten(zugang, daten) {
  const register = join(zugang, "mandanten.json");
  await legeDateiAn(register, JSON.stringify(daten.mandanten, null, 2) + "\n");
  try {
    await legeDateiAn(join(zugang, "zugang.json"), JSON.stringify(daten.zugang, null, 2) + "\n");
  } catch (fehler) {
    await unlink(register);
    throw fehler;
  }
}

export async function validiereMandant(master) {
  const ergebnis = await mitLesestand(master, async ({ url }) => validateMasterData(await loadMasterData(url)));
  if (!ergebnis.valid) throw new Error(`Validator meldet Fehler: ${ergebnis.errors.join("\n")}`);
}
