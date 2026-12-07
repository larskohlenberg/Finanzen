import { realpathSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { DatenortFehler, MandantFehler, datenortWurzel, physisch } from "./lib/datenort.mjs";

// Das Argument ist ein Dateisystempfad, keine URL: Prozentzeichen u. ae. bleiben
// woertlich (pathToFileURL), "data/..." ist relativ zum App-Raum, alles andere
// relativ zum Arbeitsverzeichnis. data/master, data/inbox usw. gehoeren einem
// Mandanten: der kommt aus FINANZEN_MANDANT, der Ort aus dem Datenort
// (lib/datenort.mjs, mit FINANZEN_DATEN extern). data/demo braucht keinen.
export function dataRootFromArg(arg, fallbackRoot, appRoot = new URL("../", import.meta.url)) {
  if (!arg) return fallbackRoot;
  const value = String(arg);
  const app = path.resolve(fileURLToPath(appRoot));
  // Ein Pfad in den Checkout (app/data/master, absolut) meint denselben
  // logischen Ort wie data/master. Ein Dateipfad in einen Mandantenordner
  // (<app>/data/mandanten/MND-xxx/master) ist schon der Ort auf der Platte;
  // die logische Schreibweise data/mandanten/... weist physisch ab.
  const absolut = path.resolve(value.startsWith("data/") ? app : process.cwd(), value);
  const imCheckout = absolut.startsWith(`${path.join(app, "data")}${path.sep}`);
  const imMandantenordner = !value.startsWith("data/") && absolut.startsWith(`${path.join(app, "data", "mandanten")}${path.sep}`);
  const ziel = imCheckout && !imMandantenordner ? logischerOrt(app, absolut, value) : absolut;
  pruefeBestandsmandant(datenortWurzel(app), ziel);
  return pathToFileURL(`${ziel}${path.sep}`);
}

function realerPfad(pfad) {
  try {
    return realpathSync.native(pfad);
  } catch (fehler) {
    if (fehler.code !== "ENOENT" && fehler.code !== "ENOTDIR") throw fehler;
    // Ein Werkzeug kann einen noch fehlenden Bestand anlegen. Den
    // vorhandenen Elternpfad trotzdem aufloesen.
    const elternpfad = path.dirname(pfad);
    return elternpfad === pfad ? pfad : path.join(realerPfad(elternpfad), path.basename(pfad));
  }
}

function pruefeBestandsmandant(wurzel, ziel) {
  const mandant = process.env.FINANZEN_MANDANT;
  // Sowohl der benannte Mandantenordner als auch das aufgeloeste Ziel muessen
  // zur gesetzten Mandantenkennung passen.
  for (const [basis, pfad] of [[wurzel, ziel], [realerPfad(wurzel), realerPfad(ziel)]]) {
    const [bereich, kennung] = path.relative(basis, pfad).split(path.sep);
    if (bereich === "mandanten" && kennung && kennung !== mandant) {
      throw new MandantFehler(`Mandantenpfad erfordert FINANZEN_MANDANT=${kennung}.`);
    }
  }
}

function logischerOrt(app, absolut, value) {
  const mandant = process.env.FINANZEN_MANDANT;
  try {
    return physisch(app, path.relative(app, absolut));
  } catch (fehler) {
    if (fehler instanceof MandantFehler && (mandant === undefined || mandant === "")) {
      throw new MandantFehler(`Mandant fehlt: FINANZEN_MANDANT=MND-001 setzen (Datenbestand ${value}).`);
    }
    throw fehler;
  }
}

// Fuer CLIs: der Datenbestand ist Pflicht (AGENTS.md, Regel 4). Kein stiller
// Default auf data/master — ein vergessenes Argument darf nie den Echtbestand
// treffen.
export function pflichtDatenroot(arg, appRoot = new URL("../", import.meta.url)) {
  if (!arg) {
    throw new Error("Datenbestand fehlt: ausdruecklich angeben, z. B. data/master (Echtdaten) oder data/demo (Beispieldaten).");
  }
  return dataRootFromArg(arg, undefined, appRoot);
}

// Fuer CLI-Einstiege: Datenort- und Mandantenfehler sind Aufruffehler
// (Exitcode 2, nur die Meldung, wie beim MCP-Server); alles andere meldet
// ausgabe(error) mit Exitcode 1.
export function cliFehler(error, ausgabe = (e) => e.message) {
  if (error instanceof DatenortFehler) {
    console.error(error.message);
    process.exitCode = 2;
    return;
  }
  console.error(ausgabe(error));
  process.exitCode = 1;
}
