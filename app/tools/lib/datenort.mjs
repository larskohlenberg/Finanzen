// app/tools/lib/datenort.mjs
// FINANZEN_DATEN nennt die absolute Datenwurzel, sonst ist es <app>/data.
// Dort liegen zugang/, logs/, logos/ (zentrale Logo-Bibliothek aller
// Mandanten, ADR 0043) und mandanten/<Kennung>/. Jeder Mandant hat
// master/ (mit generationen/ und aktuell), inbox/, import-profile/,
// papierkorb/ und Belege/. Logische Pfade wie data/master, data/inbox und
// Belege/ bleiben gleich. Die Mandantenkennung kommt separat hinzu.
// data/demo und data/demo-belege bleiben im Checkout.
import { lstatSync, realpathSync } from "node:fs";
import path from "node:path";
import { istMandantenKennung } from "../../zugang/kennung.mjs";

const VERSIONIERT = new Set(["demo", "demo-belege"]);
const MANDANTEN_DATEN = new Set(["master", "inbox", "import-profile", "papierkorb"]);
const RESERVIERT = new Set(["mandanten", "zugang"]);
// logs/ und logos/ gehoeren keinem Mandanten; sie stehen nie in
// physischeWurzeln("data"), Suche und Dateiwerkzeuge erreichen sie also nicht.
const GEMEINSAM = new Set(["logs", "logos"]);
const BEKANNTE_DATENORTE = new Set([...VERSIONIERT, ...MANDANTEN_DATEN, ...RESERVIERT, ...GEMEINSAM]);

export class DatenortFehler extends Error {}
export class MandantFehler extends DatenortFehler {}

// Der externe Datenort oder null (Daten im Checkout).
export function externerDatenort(env = process.env) {
  const wert = env.FINANZEN_DATEN;
  if (wert === undefined || wert === "") return null;
  if (!path.isAbsolute(wert)) throw new DatenortFehler(`FINANZEN_DATEN muss ein absoluter Pfad sein, nicht "${wert}"`);
  return path.resolve(wert);
}

export function datenortWurzel(app, env = process.env) {
  return externerDatenort(env) ?? path.resolve(app, "data");
}

function pruefeMandant(mandant) {
  if (!istMandantenKennung(mandant)) throw new MandantFehler(`Ungueltige Mandantenkennung "${String(mandant)}"`);
}

function mandantenOrdnerIn(wurzel, mandant) {
  pruefeMandant(mandant);
  return path.join(wurzel, "mandanten", mandant);
}

export function mandantenOrdner(app, mandant, env = process.env) {
  return mandantenOrdnerIn(datenortWurzel(app, env), mandant);
}

export function zugangOrdner(app, env = process.env) {
  return path.join(datenortWurzel(app, env), "zugang");
}

// Zentrale Logo-Bibliothek (ADR 0043): <Wurzel>/logos mit logos.json und
// <domain>.png, fuer alle Mandanten gemeinsam.
export function logoBibliothekOrdner(app, env = process.env) {
  return path.join(datenortWurzel(app, env), "logos");
}

function mandantFehlt(mandant) {
  return mandant === undefined || mandant === null || mandant === "";
}

// Logischen Pfad (relativ zum App-Raum) auf den Ort auf der Platte abbilden.
// physisch(app, "data") kann alle Mandanten umfassen und darf nie als
// Pruefwurzel dienen.
export function physisch(app, relativ, env = process.env, mandant = env.FINANZEN_MANDANT) {
  const absolut = path.resolve(app, relativ);
  const extern = externerDatenort(env);
  const wurzel = extern ?? path.resolve(app, "data");
  const [bereich, ...teile] = path.relative(app, absolut).split(path.sep);
  const bereichKlein = bereich.toLowerCase();
  if ((bereichKlein === "data" && bereich !== "data") || (bereichKlein === "belege" && bereich !== "Belege")) {
    throw new DatenortFehler(`Schreibweise von "${bereich}" nicht erlaubt: ${relativ}`);
  }
  const [teil] = teile;
  if (bereich === "data" && teil !== undefined) {
    if (!BEKANNTE_DATENORTE.has(teil)) {
      if (BEKANNTE_DATENORTE.has(teil.toLowerCase())) {
        throw new DatenortFehler(`Schreibweise von "${teil}" nicht erlaubt: ${relativ}`);
      }
      throw new DatenortFehler(`Kein bekannter Datenort: ${relativ}`);
    }
    if (RESERVIERT.has(teil)) throw new DatenortFehler(`Kein logischer Pfad: ${relativ}`);
    if (GEMEINSAM.has(teil)) return path.join(wurzel, ...teile);
  }
  if (bereich === "Belege" || (bereich === "data" && MANDANTEN_DATEN.has(teil))) {
    if (mandantFehlt(mandant)) {
      throw new MandantFehler(`Mandant fehlt fuer ${relativ}: FINANZEN_MANDANT setzen (z. B. FINANZEN_MANDANT=MND-001).`);
    }
    const unterpfad = bereich === "Belege" ? [bereich, ...teile] : teile;
    return path.join(mandantenOrdnerIn(wurzel, mandant), ...unterpfad);
  }
  if (bereich !== "data" && extern && relativInnerhalb(extern, absolut) !== null) {
    throw new DatenortFehler(`Direkter Pfad in den externen Datenort nicht erlaubt: ${relativ}`);
  }
  return absolut;
}

function relativInnerhalb(wurzel, pfad) {
  const relativ = path.relative(wurzel, pfad);
  if (relativ === ".." || relativ.startsWith(`..${path.sep}`) || path.isAbsolute(relativ)) return null;
  return relativ;
}

// Umkehrung: Ort auf der Platte -> logischer Pfad relativ zum App-Raum ("/").
export function logisch(app, absolut, env = process.env) {
  const extern = externerDatenort(env);
  const voll = path.resolve(absolut);
  const relativ = relativInnerhalb(extern ?? path.resolve(app, "data"), voll);
  if (relativ !== null) {
    const teile = relativ.split(path.sep).filter(Boolean);
    const [bereich, mandant, teil, ...rest] = teile;
    if (bereich === "mandanten" && istMandantenKennung(mandant)) {
      if (teil === "Belege") return [teil, ...rest].join("/");
      if (MANDANTEN_DATEN.has(teil)) return ["data", teil, ...rest].join("/");
    }
    if (extern) return ["data", ...teile].join("/");
  }
  return path.relative(app, voll).split(path.sep).join("/");
}

// Die Suche unter "data" umfasst nur die Orte des Mandanten und die Demo-Orte.
// physischeWurzeln(app, ".") kann alle Mandanten umfassen und darf nie als
// Pruefwurzel dienen.
export function physischeWurzeln(app, relativ, env = process.env, mandant = env.FINANZEN_MANDANT) {
  const fehlt = mandantFehlt(mandant);
  if (!fehlt) pruefeMandant(mandant);
  const absolut = path.resolve(app, relativ);
  try {
    if (absolut === path.resolve(app, "data")) {
      const demo = [...VERSIONIERT].map((teil) => path.join(absolut, teil));
      if (fehlt) return demo;
      const ordner = mandantenOrdner(app, mandant, env);
      const daten = Array.from(MANDANTEN_DATEN, (teil) => path.join(ordner, teil));
      return [...daten, ...demo];
    }
    return [physisch(app, relativ, env, mandant)];
  } catch (fehler) {
    if (fehler instanceof DatenortFehler) return [];
    throw fehler;
  }
}

function eintrag(pfad) {
  try {
    return lstatSync(pfad, { throwIfNoEntry: false });
  } catch (fehler) {
    if (fehler.code === "ENOTDIR") return undefined;
    throw fehler;
  }
}

function zeigtInDatenort(pfad, extern) {
  try {
    return Boolean(relativInnerhalb(realpathSync(extern), realpathSync(pfad)));
  } catch {
    return false;
  }
}

// Altes Layout und doppelte Bestaende beim Start erkennen.
export function pruefeDatenort(app, env = process.env) {
  const extern = externerDatenort(env);
  const checkout = path.resolve(app, "data");
  const wurzel = extern ?? checkout;
  if (extern) {
    let info;
    try {
      info = lstatSync(extern);
    } catch {
      throw new DatenortFehler(`FINANZEN_DATEN ${extern} existiert nicht`);
    }
    if (!info.isDirectory()) throw new DatenortFehler(`FINANZEN_DATEN ${extern} ist kein Ordner`);
  }
  if (eintrag(path.join(wurzel, "master")) && !eintrag(path.join(wurzel, "mandanten"))) {
    throw new DatenortFehler(`Altes Layout in ${wurzel}: master/ liegt ohne mandanten/. Erst node app/tools/mandanten-umzug.mjs ausfuehren (docs/betrieb.md).`);
  }
  if (!extern || (eintrag(checkout) && realpathSync(extern) === realpathSync(checkout))) return `Daten im Checkout (${checkout})`;

  for (const teil of ["master", "mandanten"]) {
    const alt = path.join(checkout, teil);
    const info = eintrag(alt);
    if (!info) continue;
    if (!info.isSymbolicLink() || !zeigtInDatenort(alt, extern)) {
      throw new DatenortFehler(`Doppelter Bestand: ${alt} liegt neben FINANZEN_DATEN ${extern}. Alten Bestand wegraeumen oder durch einen Symlink auf einen Pfad unter ${extern} ersetzen.`);
    }
  }
  return `Datenort ${extern}`;
}
