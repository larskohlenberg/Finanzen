// @ts-check
// app/zugang/zugang.mjs
// Das reine Rechtemodell: wer darf welchen Mandanten sehen oder aendern.
// Keine Ein-/Ausgabe, alles geht ueber die uebergebenen Daten (zugang.json,
// mandanten.json). Nur pruefe() gibt einen Mandantenkontext heraus; er ist
// eingefroren und in einer modul-privaten Menge verzeichnet, istKontext()
// erkennt nur solche. Von aussen sieht jede Ablehnung gleich aus
// ("nicht-gefunden"); der Grund steht nur im detail fuer das Protokoll.
import { istMandantenKennung } from "./kennung.mjs";

/** @typedef {"lesen"|"schreiben"} Recht */
/** @typedef {{ weg: "web"|"mcp-ssh"|"lokal"|"betrieb", benutzer: string|null }} Identitaet */
/** @typedef {{ name: string, anzeigename: string, admin: boolean, rechte: Record<string, Recht> }} Benutzer */
/** @typedef {{ id: string, name: string, angelegt: string }} Mandant */
/** @typedef {{ zugang: { format: number, benutzer: Benutzer[] }, mandanten: { format: number, mandanten: Mandant[] } }} Daten */
/** @typedef {Readonly<{ mandant: string, recht: Recht, identitaet: Readonly<Identitaet> }>} Kontext */
/** @typedef {"unbekannter-benutzer"|"unbekannter-mandant"|"kein-recht"|"nur-lesen"} Ablehnung */

export class ZugangFehler extends Error {}

// Echte Kontexte stehen in dieser privaten Menge; eine Kopie ({ ...kontext }) ist keiner.
const ECHTE_KONTEXTE = new WeakSet();
const RECHTE = ["lesen", "schreiben"];
const NAME_MUSTER = /^[A-Za-z0-9._@-]{1,100}$/;

// Anzeigename von Benutzern und Mandanten: 1 bis 60 Zeichen, nicht nur Leerraum.
/** @param {unknown} t */
const istAnzeigename = (t) => typeof t === "string" && t.trim() !== "" && t.length <= 60;

/** @param {unknown} r */
const istRecht = (r) => r === "lesen" || r === "schreiben";
/** @param {Identitaet} identitaet */
const istBetrieb = (identitaet) => identitaet?.weg === "lokal" || identitaet?.weg === "betrieb";
/** @param {Identitaet} identitaet */
const istBenutzerWeg = (identitaet) => identitaet?.weg === "web" || identitaet?.weg === "mcp-ssh";

/** @param {Identitaet} identitaet @param {Daten} daten */
function findeBenutzer(identitaet, daten) {
  if (!istBenutzerWeg(identitaet) || typeof identitaet.benutzer !== "string") return null;
  return daten.zugang.benutzer.find((b) => b.name === identitaet.benutzer) ?? null;
}

// Fehlertexte; leere Liste = in Ordnung. Faengt auch von Hand bearbeitete Dateien ab.
/** @param {Daten} daten @returns {string[]} */
export function pruefeZugangsdaten(daten) {
  /** @type {string[]} */
  const fehler = [];
  const zugang = daten?.zugang;
  const mand = daten?.mandanten;
  if (!zugang || zugang.format !== 1) fehler.push("zugang.json: Format muss 1 sein");
  if (!mand || mand.format !== 1) fehler.push("mandanten.json: Format muss 1 sein");
  const ids = new Set();
  if (!Array.isArray(mand?.mandanten)) fehler.push("mandanten.json: mandanten muss eine Liste sein");
  else {
    for (const m of mand.mandanten) {
      if (!istAnzeigename(m?.name)) fehler.push(`mandanten.json: Name von ${m?.id} muss 1 bis 60 Zeichen haben`);
      if (!istMandantenKennung(m?.id)) fehler.push(`mandanten.json: ungueltige Kennung "${m?.id}"`);
      else if (ids.has(m.id)) fehler.push(`mandanten.json: doppelte Kennung ${m.id}`);
      else ids.add(m.id);
    }
  }
  if (!Array.isArray(zugang?.benutzer)) {
    fehler.push("zugang.json: benutzer muss eine Liste sein", "zugang.json: es gibt keinen Admin");
    return fehler;
  }
  const namen = new Set();
  for (const b of zugang.benutzer) {
    if (typeof b?.name !== "string" || !NAME_MUSTER.test(b.name)) fehler.push(`zugang.json: ungueltiger Benutzername "${b?.name}"`);
    else if (namen.has(b.name)) fehler.push(`zugang.json: doppelter Benutzername ${b.name}`);
    else namen.add(b.name);
    if (!istAnzeigename(b?.anzeigename)) fehler.push(`zugang.json: Anzeigename von ${b?.name} muss 1 bis 60 Zeichen haben`);
    if (typeof b?.admin !== "boolean") fehler.push(`zugang.json: admin von ${b?.name} muss wahr oder falsch sein`);
    if (typeof b?.rechte !== "object" || b.rechte === null || Array.isArray(b.rechte)) {
      fehler.push(`zugang.json: rechte von ${b?.name} muss ein Objekt sein`);
      continue;
    }
    for (const [id, recht] of Object.entries(b.rechte)) {
      if (!istMandantenKennung(id)) fehler.push(`zugang.json: ${b.name} hat Recht auf ungueltige Kennung "${id}"`);
      else if (!ids.has(id)) fehler.push(`zugang.json: ${b.name} hat Recht auf unbekannten Mandanten ${id}`);
      if (!istRecht(recht)) fehler.push(`zugang.json: ${b.name} hat unbekannte Rechtestufe "${recht}" auf ${id}`);
    }
  }
  if (!zugang.benutzer.some((b) => b?.admin === true)) fehler.push("zugang.json: es gibt keinen Admin");
  return fehler;
}

// Die eine Pruefstelle. Gibt nur hier einen Kontext heraus.
/**
 * @param {{ identitaet: Identitaet, mandant: string, recht: Recht }} anfrage
 * @param {Daten} daten
 * @returns {{ ok: true, kontext: Kontext } | { ok: false, grund: "nicht-gefunden", detail: Ablehnung }}
 */
export function pruefe({ identitaet, mandant, recht }, daten) {
  if (!RECHTE.includes(recht)) throw new ZugangFehler(`Unbekannte Rechtestufe "${recht}"`);
  /** @param {Ablehnung} detail */
  const nein = (detail) => /** @type {const} */ ({ ok: false, grund: "nicht-gefunden", detail });
  const betrieb = istBetrieb(identitaet);
  const benutzer = betrieb ? null : findeBenutzer(identitaet, daten);
  if (!betrieb && !benutzer) return nein("unbekannter-benutzer");
  if (!istMandantenKennung(mandant) || !daten.mandanten.mandanten.some((m) => m.id === mandant)) return nein("unbekannter-mandant");
  /** @type {Recht|undefined} */
  const tatsaechlich = benutzer ? benutzer.rechte?.[mandant] : "schreiben";
  if (!istRecht(tatsaechlich)) return nein("kein-recht");
  if (recht === "schreiben" && tatsaechlich === "lesen") return nein("nur-lesen");
  const kontext = Object.freeze({
    mandant,
    recht: tatsaechlich,
    identitaet: Object.freeze({ weg: identitaet.weg, benutzer: identitaet.benutzer ?? null }),
  });
  ECHTE_KONTEXTE.add(kontext);
  return { ok: true, kontext };
}

/** @param {unknown} x */
export function istKontext(x) {
  return typeof x === "object" && x !== null && ECHTE_KONTEXTE.has(x);
}

// Mandanten, die die Identitaet sehen darf, mit ihrem tatsaechlichen Recht.
/** @param {Identitaet} identitaet @param {Daten} daten @returns {{ id: string, name: string, recht: Recht }[]} */
export function erlaubteMandanten(identitaet, daten) {
  const betrieb = istBetrieb(identitaet);
  const benutzer = betrieb ? null : findeBenutzer(identitaet, daten);
  if (!betrieb && !benutzer) return [];
  /** @type {{ id: string, name: string, recht: Recht }[]} */
  const liste = [];
  for (const m of daten.mandanten.mandanten) {
    const recht = benutzer ? benutzer.rechte?.[m.id] : "schreiben";
    if (istRecht(recht)) liste.push({ id: m.id, name: m.name, recht });
  }
  return liste.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/** @param {Identitaet} identitaet @param {Daten} daten */
export function istAdmin(identitaet, daten) {
  if (identitaet?.weg === "lokal") return true;
  return findeBenutzer(identitaet, daten)?.admin === true;
}

// Neues Objekt zurueck; bei Fehlern ZugangFehler mit dem ersten Fehlertext.
/** @param {Daten} neu @returns {Daten} */
function pruefeUndGib(neu) {
  const fehler = pruefeZugangsdaten(neu);
  if (fehler.length) throw new ZugangFehler(fehler[0]);
  return neu;
}

/** @param {Daten} daten @param {Benutzer} eintrag @returns {Daten} */
export function setzeBenutzer(daten, { name, anzeigename, admin, rechte }) {
  const neu = structuredClone(daten);
  const eintrag = { name, anzeigename, admin, rechte: { ...rechte } };
  const i = neu.zugang.benutzer.findIndex((b) => b.name === name);
  if (i >= 0) neu.zugang.benutzer[i] = eintrag;
  else neu.zugang.benutzer.push(eintrag);
  return pruefeUndGib(neu);
}

/** @param {Daten} daten @param {string} name @returns {Daten} */
export function entferneBenutzer(daten, name) {
  const neu = structuredClone(daten);
  const vorher = neu.zugang.benutzer.length;
  neu.zugang.benutzer = neu.zugang.benutzer.filter((b) => b.name !== name);
  if (neu.zugang.benutzer.length === vorher) throw new ZugangFehler(`Unbekannter Benutzer ${name}`);
  return pruefeUndGib(neu);
}

/** @param {Daten} daten @param {string} id @param {string} name @returns {Daten} */
export function benenneMandant(daten, id, name) {
  if (!istAnzeigename(name)) throw new ZugangFehler("Der Name des Mandanten muss 1 bis 60 Zeichen haben");
  const neu = structuredClone(daten);
  const m = neu.mandanten.mandanten.find((x) => x.id === id);
  if (!m) throw new ZugangFehler(`Unbekannter Mandant ${id}`);
  m.name = name;
  return pruefeUndGib(neu);
}
