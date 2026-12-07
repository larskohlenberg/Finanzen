// app/tools/lib/logo-bibliothek.mjs
// Zentrale Logo-Bibliothek aller Mandanten (ADR 0043): <Datenort>/logos/
// mit logos.json (Eintraege wie bisher: logo_id, name, domain,
// gegenpartei_pattern, datei "logos/<domain>.png", quelle, abgerufen_am) und
// <domain>.png daneben. Ohne FINANZEN_DATEN liegt sie unter app/data/logos/.
//
// Lesen braucht kein Schreibrecht (Webdienst). Geschrieben wird nur unter der
// Schreibsperre der Bibliothek (.schreibsperre im Ordner) und atomar je Datei;
// Generationen braucht sie nicht. Was ein Mandant davon sieht, rechnen
// wirksameLogos und genutzteLogos (app/logos.mjs).
import { createHash } from "node:crypto";
import { mkdir, readFile, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { logoBibliothekOrdner } from "./datenort.mjs";
import { ersetzeDatei } from "./datei.mjs";
import { mitSperre } from "./schreibsperre.mjs";
import { validateLogoBibliothek } from "../validate-core.mjs";

export const BIBLIOTHEK_DATEI = "logos.json";
const APP = fileURLToPath(new URL("../../", import.meta.url));

export function bibliothekOrdner(env = process.env) {
  return logoBibliothekOrdner(APP, env);
}

// Die Eintraege; fehlt die Bibliothek, ist die Liste leer.
export async function leseBibliothek(ordner) {
  let text;
  try {
    text = await readFile(path.join(ordner, BIBLIOTHEK_DATEI), "utf8");
  } catch (fehler) {
    if (fehler.code === "ENOENT" || fehler.code === "ENOTDIR") return [];
    throw fehler;
  }
  let liste;
  try {
    liste = JSON.parse(text);
  } catch (fehler) {
    throw new Error(`Logo-Bibliothek ${BIBLIOTHEK_DATEI}: ${fehler.message}`);
  }
  if (!Array.isArray(liste)) throw new Error(`Logo-Bibliothek ${BIBLIOTHEK_DATEI}: muss eine Liste sein`);
  return liste;
}

// Kurze Kennung des Stands von logos.json (Inode, Groesse, mtime), null ohne
// Bibliothek. Geschrieben wird per rename, ein neuer Stand hat also einen
// neuen Inode.
export async function bibliothekKennung(ordner) {
  const info = await stat(path.join(ordner, BIBLIOTHEK_DATEI), { bigint: true }).catch((fehler) => {
    if (fehler.code === "ENOENT" || fehler.code === "ENOTDIR") return null;
    throw fehler;
  });
  if (!info) return null;
  return createHash("sha256").update(`${info.ino}:${info.size}:${info.mtimeNs}`).digest("hex").slice(0, 12);
}

export const bildPfad = (ordner, domain) => path.join(ordner, `${domain}.png`);

// Liest, aendert und schreibt die Bibliothek unter ihrer Sperre. aendere(liste)
// liefert { logos, bilder: [{ domain, png }] } oder null (nichts zu tun).
// Die neue Liste wird vorher geprueft; mit Fehlern wird nichts geschrieben.
// Ergebnis: { geschrieben, logos, fehler }.
export async function aendereBibliothek(ordner, aendere, { wer = "logos" } = {}) {
  await mkdir(ordner, { recursive: true });
  return mitSperre(ordner, async () => {
    const vorher = await leseBibliothek(ordner);
    const neu = await aendere(vorher);
    if (!neu) return { geschrieben: false, logos: vorher, fehler: [] };
    const { errors } = validateLogoBibliothek(neu.logos);
    if (errors.length) return { geschrieben: false, logos: vorher, fehler: errors.slice(0, 20) };
    for (const { domain, png } of neu.bilder ?? []) await ersetzeDatei(bildPfad(ordner, domain), png);
    await ersetzeDatei(path.join(ordner, BIBLIOTHEK_DATEI), `${JSON.stringify(neu.logos, null, 2)}\n`);
    return { geschrieben: true, logos: neu.logos, fehler: [] };
  }, { wer });
}
