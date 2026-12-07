// app/tools/logos.mjs
// Logos pflegen (ADR 0030, 0043). Die Logos liegen zentral fuer alle
// Mandanten in <Datenort>/logos/ (logos.json plus <domain>.png,
// lib/logo-bibliothek.mjs); logos.json im Bestand nennt nur die Abweichungen
// des Mandanten (Zusatzmuster, Ausblendungen). Die Demo nutzt die zentrale
// Bibliothek nicht.
//
//   node app/tools/logos.mjs <datenroot> [--top 20]
//       Bericht gegen die wirksame Liste des Bestands: genutzte Logos, fehlende
//       Dateien, haeufigste Gegenparteien, Regelzahlungen, Vorsorgevertraege
//       und Konten ohne Logo, Zahl der zentralen Eintraege.
//   node app/tools/logos.mjs <datenroot> --plan <datei.json> [--schreiben]
//   node app/tools/logos.mjs <datenroot> --domain <d> --name <n> --muster <m> [--datei <bild>] [--schreiben]
//       Zentrale Eintraege: Logo je Domain beim Logodienst abrufen, auf
//       hoechstens 128 px verkleinern und in die zentrale Bibliothek eintragen.
//       Plan: [{ "name", "domain", "muster" }] oder { "eintraege": [...],
//       "zuordnungen": [...] }. Gleiche Domain = Eintrag aktualisieren. Kennt
//       der Dienst die Domain nicht oder liefert das falsche Logo, bringt der
//       Eintrag das Bild selbst mit: "bild" (PNG oder JPEG, Base64) und
//       "quelle" (https-URL, woher es stammt). Alternativ nennt "datei" (bzw.
//       --datei) eine lokale Bilddatei, relativ zum Arbeitsordner, z. B. ein
//       Logo aus einem Briefkopf; "quelle" ist dann optional. Nur fuer Admins
//       oder den Betrieb (bibliotheksRecht).
//   node app/tools/logos.mjs <datenroot> --domain <d> --muster <m> --zuordnen [--schreiben]
//   node app/tools/logos.mjs <datenroot> --domain <d> --ausblenden [--schreiben]
//   node app/tools/logos.mjs <datenroot> --domain <d> --entfernen [--schreiben]
//       Zuordnungen im Bestand (logos.json): Zusatzmuster fuer eine zentrale
//       Domain, Ausblendung, oder beides fuer die Domain wieder entfernen.
//       Plan: "zuordnungen": [{ "domain", "muster" } | { "domain", "ausblenden": true }
//       | { "domain", "entfernen": true }].
//   Ohne --schreiben nur Vorschau (der Abruf laeuft, geschrieben wird nichts).
//
// Welche Domain zu einer Gegenpartei gehoert, entscheidet der Agent (ADR 0003,
// 0010); das Tool ruft ab, prueft und traegt ein. Logos verraten, bei wem man
// Kunde ist: sie liegen nur am Datenort, und der Browser eines Mandanten sieht
// nur die Eintraege, die seine Daten treffen (stand.mjs).
import { readFile } from "node:fs/promises";
import { basename, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { cliFehler, dataRootFromArg } from "./data-root.mjs";
import { beginneLauf } from "./lib/fingerabdruck.mjs";
import { bestandZumEntwurf } from "./lib/schreiblauf.mjs";
import { loadMasterData, validateMasterData } from "./validator.mjs";
import { normalizeLoose } from "./lib/text.mjs";
import { dekodierePng, istPng, kodierePng, verkleinere } from "./lib/png.mjs";
import { dekodiereJpeg, istJpeg } from "./lib/jpeg.mjs";
import { genutzteLogos, logoForm, logoVerzeichnis, wirksameLogos } from "../logos.mjs";
import { localTodayIso } from "../liquiditaet.mjs";
import { neueFehler } from "./lib/validator-befund.mjs";
import { ersetzeDatei, haengeAn } from "./lib/datei.mjs";
import { aendereBibliothek, bibliothekOrdner, bildPfad, leseBibliothek } from "./lib/logo-bibliothek.mjs";
import { zugangOrdner } from "./lib/datenort.mjs";
import { erstelleZugangsAblage } from "../zugang/zugang-ablage.mjs";
import { istAdmin } from "../zugang/zugang.mjs";

const APP = fileURLToPath(new URL("../", import.meta.url));


// Logodienst: Googles Favicon-Dienst. Frei, ohne Schluessel, liefert meist PNG in
// der verlangten Groesse, bei manchen Domains aber das JPEG der Website, und 404,
// wenn er fuer die Domain nichts hat (ADR 0030). Abgelegt wird immer PNG, so
// gross wie geliefert bis 128 px: die App zeigt Logos bis 48 px, auf
// hochaufloesenden Bildschirmen also mit bis zu 96 Bildpunkten.
export const DIENST_GROESSE = 128;
export const ZIEL_GROESSE = 128;
const MIN_QUELLE = 32;
const MAX_BYTES = 1024 * 1024;
const MAX_DATEI_BYTES = 10 * 1024 * 1024;
const TIMEOUT_MS = 15000;

export const dienstUrl = (domain) => `https://www.google.com/s2/favicons?domain=${encodeURIComponent(domain)}&sz=${DIENST_GROESSE}`;
export const logoDatei = (domain) => `logos/${domain}.png`;

const DOMAIN = /^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{1,62}$/;

// "https://www.Beispiel.de/pfad" -> "beispiel.de"; null, wenn keine Domain.
export function normalisiereDomain(roh) {
  const text = String(roh ?? "").trim();
  if (!text) return null;
  let host;
  try {
    host = new URL(text.includes("://") ? text : `https://${text}`).hostname;
  } catch {
    return null;
  }
  host = host.toLowerCase().replace(/^www\./, "").replace(/\.$/, "");
  return DOMAIN.test(host) ? host : null;
}

export function naechsteId(logos) {
  const max = logos.reduce((m, l) => Math.max(m, Number(/^LOGO-(\d+)$/.exec(l.logo_id)?.[1] ?? 0)), 0);
  return `LOGO-${String(max + 1).padStart(3, "0")}`;
}

// Eintraege pruefen und gegen den Bestand planen. Liefert je Eintrag die
// Aktion (neu|aktualisieren) und den kuenftigen Logo-Datensatz ohne Abrufdaten.
export function planeLogos({ logos = [], eintraege = [] }) {
  const fehler = [];
  const plan = [];
  const gesehen = new Set();
  let arbeit = [...logos];
  eintraege.forEach((e, i) => {
    const ort = `eintraege[${i}]`;
    const domain = normalisiereDomain(e?.domain);
    const name = String(e?.name ?? "").trim();
    const muster = String(e?.muster ?? "").trim();
    const bild = e?.bild === undefined ? null : String(e.bild).trim();
    const bilddatei = e?.datei == null ? null : String(e.datei).trim();
    const quelle = e?.quelle === undefined ? null : String(e.quelle).trim();
    if (!domain) fehler.push(`${ort}.domain: keine gueltige Domain "${e?.domain ?? ""}"`);
    if (!name) fehler.push(`${ort}.name: fehlt`);
    if (!muster || muster.split("|").some((teil) => !normalizeLoose(teil))) fehler.push(`${ort}.muster: leer oder mit leerem Teil`);
    if (bild !== null && !bild) fehler.push(`${ort}.bild: leer`);
    if (bilddatei === "") fehler.push(`${ort}.datei: leer`);
    if (bild !== null && bilddatei !== null) fehler.push(`${ort}.datei: nur bild oder datei, nicht beides`);
    if ((bild !== null || quelle !== null) && !/^https:\/\/\S+$/.test(quelle ?? "")) fehler.push(`${ort}.quelle: https-URL noetig, wenn das Bild mitkommt`);
    if (quelle !== null && bild === null && bilddatei === null) fehler.push(`${ort}.bild: fehlt zur quelle (oder datei angeben)`);
    if (domain && gesehen.has(domain)) fehler.push(`${ort}.domain: ${domain} doppelt im Plan`);
    if (fehler.some((f) => f.startsWith(`${ort}.`))) return;
    gesehen.add(domain);
    const vorhanden = arbeit.find((l) => l.domain === domain);
    const logo_id = vorhanden?.logo_id ?? naechsteId(arbeit);
    const eintrag = { logo_id, name, gegenpartei_pattern: muster, domain, datei: logoDatei(domain) };
    if (!vorhanden) arbeit = [...arbeit, eintrag];
    const extra = bild ? { bild: { base64: bild, quelle } } : bilddatei ? { bilddatei: { pfad: bilddatei, ...(quelle ? { quelle } : {}) } } : {};
    plan.push({ aktion: vorhanden ? "aktualisieren" : "neu", eintrag, ...extra });
  });
  return { plan, fehler };
}

// Logo beim Dienst holen und zur Ablage aufbereiten. holen ist fetch-artig
// (fuer Tests austauschbar). Ergebnis: { ok, png, breite, hoehe, quelle, hinweis }
// oder { ok: false, fehler }.
export async function holeLogo(domain, { holen = fetch } = {}) {
  const quelle = dienstUrl(domain);
  let antwort;
  try {
    antwort = await holen(quelle, { redirect: "follow", signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch (error) {
    return { ok: false, quelle, fehler: `Abruf fehlgeschlagen: ${error.message}` };
  }
  if (antwort.status === 404) return { ok: false, quelle, fehler: "Dienst kennt fuer diese Domain kein Logo (404)" };
  if (!antwort.ok) return { ok: false, quelle, fehler: `Dienst antwortet mit HTTP ${antwort.status}` };
  return bereiteAuf(Buffer.from(await antwort.arrayBuffer()), quelle, "Dienst liefert");
}

// Mitgebrachtes Bild (Base64) wie einen Abruf aufbereiten; quelle sagt, woher es stammt.
export function eigenesLogo({ base64, quelle }) {
  return bereiteAuf(Buffer.from(base64, "base64"), quelle, "Bild hat");
}

// Logo aus einer lokalen Bilddatei uebernehmen, z. B. aus einem Briefkopf oder
// Pressebereich, wenn der Dienst nur ein winziges Bild hat. Gleiche Pruefung
// wie beim Abruf: nur PNG oder Baseline-JPEG (kein SVG), verkleinert auf
// hoechstens 128 px. Ohne eigene quelle nennt sie die Herkunft "datei:<name>".
export async function leseLogoDatei(pfad, { lesen = readFile, quelle = `datei:${basename(String(pfad))}` } = {}) {
  let bytes;
  try {
    bytes = await lesen(pfad);
  } catch (error) {
    return { ok: false, quelle, fehler: error.code === "ENOENT" ? `Datei nicht gefunden: ${pfad}` : `Datei nicht lesbar: ${error.message}` };
  }
  return bereiteAuf(Buffer.from(bytes), quelle, "Datei hat", MAX_DATEI_BYTES);
}

function bereiteAuf(bytes, quelle, wer, maxBytes = MAX_BYTES) {
  if (bytes.length > maxBytes) return { ok: false, quelle, fehler: `Bild zu gross (${bytes.length} Bytes)` };
  const format = istPng(bytes) ? "PNG" : istJpeg(bytes) ? "JPEG" : null;
  if (!format) return { ok: false, quelle, fehler: "Bild ist weder PNG noch JPEG" };
  let bild;
  try {
    bild = format === "PNG" ? dekodierePng(bytes) : dekodiereJpeg(bytes);
  } catch (error) {
    return { ok: false, quelle, fehler: `${format} nicht lesbar: ${error.message}` };
  }
  const klein = verkleinere(bild, ZIEL_GROESSE);
  const hinweis = Math.max(bild.breite, bild.hoehe) < MIN_QUELLE ? `${wer} nur ${bild.breite}x${bild.hoehe} px, wirkt evtl. unscharf` : undefined;
  return { ok: true, quelle, png: kodierePng(klein), breite: klein.breite, hoehe: klein.hoehe, quell_breite: bild.breite, quell_hoehe: bild.hoehe, ...(hinweis ? { hinweis } : {}) };
}

// Bericht: was hat ein Logo, was nicht. logos ist die wirksame Liste des
// Bestands; gezaehlt und gemeldet werden nur die Eintraege, die seine Daten
// treffen (genutzteLogos), nie die ganze Bibliothek. vorhandeneDateien: Set
// der datei-Pfade, deren Bild vorliegt.
export function logoBericht({ logos = [], transaktionen = [], regelzahlungen = [], vorsorge = [], konten = [] }, { top = 20, vorhandeneDateien = null } = {}) {
  const genutzt = genutzteLogos(logos, { transaktionen, regelzahlungen, vorsorge, konten });
  const verzeichnis = logoVerzeichnis({ logos: genutzt, transaktionen, regelzahlungen });
  const gruppen = new Map();
  let mitGegenpartei = 0;
  let mitLogo = 0;
  for (const tx of transaktionen) {
    const key = normalizeLoose(tx.gegenpartei);
    if (!key) continue;
    mitGegenpartei += 1;
    if (verzeichnis.fuerGegenpartei(tx.gegenpartei)) {
      mitLogo += 1;
      continue;
    }
    if (!gruppen.has(key)) gruppen.set(key, { gegenpartei: tx.gegenpartei, buchungen: 0, zuletzt: "" });
    const g = gruppen.get(key);
    g.buchungen += 1;
    if (tx.buchungsdatum > g.zuletzt) g.zuletzt = tx.buchungsdatum;
  }
  const ohneLogo = [...gruppen.values()].sort((a, b) => b.buchungen - a.buchungen || a.gegenpartei.localeCompare(b.gegenpartei));
  const domains = new Set();
  const einmalig = genutzt.filter((l) => !domains.has(l.domain ?? l) && domains.add(l.domain ?? l));
  return {
    logos: einmalig.length,
    ...(vorhandeneDateien ? { dateien_fehlen: einmalig.filter((l) => !vorhandeneDateien.has(l.datei)).map((l) => l.datei) } : {}),
    buchungen_mit_gegenpartei: mitGegenpartei,
    buchungen_mit_logo: mitLogo,
    gegenparteien_ohne_logo: ohneLogo.length,
    haeufigste_ohne_logo: ohneLogo.slice(0, top),
    regelzahlungen_ohne_logo: regelzahlungen
      .filter((rz) => rz.status === "bestaetigt" && !verzeichnis.fuerRegelzahlung(rz))
      .map((rz) => `${rz.regelzahlung_id} ${rz.bezeichnung}`),
    vorsorge_ohne_logo: vorsorge.filter((vs) => !verzeichnis.fuerVorsorge(vs)).map((vs) => `${vs.vorsorge_id} ${vs.name}`),
    konten_ohne_logo: konten.filter((k) => k.kontotyp !== "bar" && !verzeichnis.fuerKonto(k)).map((k) => `${k.konto_id} ${k.name}`),
  };
}

// Abrufergebnisse in die Liste uebernehmen (zentrale Bibliothek, unter ihrer
// Sperre neu gelesen): gleiche Domain = Eintrag aktualisieren, sonst neue Id.
export function uebernehme(logos, ergebnisse, heute) {
  let neu = [...logos];
  for (const { eintrag, abruf } of ergebnisse) {
    if (!abruf.ok) continue;
    const index = neu.findIndex((l) => l.domain === eintrag.domain);
    const logo_id = index >= 0 ? neu[index].logo_id : naechsteId(neu);
    const datensatz = { ...eintrag, logo_id, quelle: abruf.quelle, abgerufen_am: heute };
    if (index >= 0) neu[index] = datensatz;
    else neu = [...neu, datensatz];
  }
  return neu;
}

// --- Zuordnungen im Bestand ------------------------------------------------

// Zuordnungen pruefen: { domain, muster } (Zusatzmuster), { domain,
// ausblenden: true } oder { domain, entfernen: true }. Je Domain eine Zuordnung.
export function planeZuordnungen(zuordnungen = []) {
  const fehler = [];
  const plan = [];
  const gesehen = new Set();
  zuordnungen.forEach((z, i) => {
    const ort = `zuordnungen[${i}]`;
    const domain = normalisiereDomain(z?.domain);
    const arten = ["muster", "ausblenden", "entfernen"].filter((feld) => z?.[feld] !== undefined);
    if (!domain) fehler.push(`${ort}.domain: keine gueltige Domain "${z?.domain ?? ""}"`);
    if (arten.length !== 1) {
      fehler.push(`${ort}: genau eins von muster, ausblenden: true oder entfernen: true angeben`);
      return;
    }
    const [art] = arten;
    if (art === "muster") {
      const muster = String(z.muster ?? "").trim();
      if (!muster || muster.split("|").some((teil) => !normalizeLoose(teil))) fehler.push(`${ort}.muster: leer oder mit leerem Teil`);
      else if (domain) plan.push({ aktion: "zusatzmuster", domain, muster });
    } else if (z[art] !== true) {
      fehler.push(`${ort}.${art}: nur true erlaubt`);
    } else if (domain) {
      plan.push({ aktion: art === "ausblenden" ? "ausblendung" : "entfernen", domain });
    }
    if (domain && gesehen.has(domain)) fehler.push(`${ort}.domain: ${domain} doppelt im Plan`);
    if (domain) gesehen.add(domain);
  });
  return { plan: fehler.length ? [] : plan, fehler };
}

// Zuordnungen auf logos.json des Bestands anwenden. Ein Zusatzmuster ersetzt
// das bisherige derselben Domain, eine Ausblendung ebenso; entfernen nimmt
// beide weg. Vollform-Eintraege bleiben unberuehrt. Liefert die neue Liste und
// was sich geaendert hat.
export function wendeZuordnungenAn(eigene = [], plan = []) {
  let liste = [...eigene];
  const aenderungen = [];
  for (const { aktion, domain, muster } of plan) {
    const passt = (e, form) => logoForm(e) === form && e.domain === domain;
    let geaendert;
    if (aktion === "entfernen") {
      const rest = liste.filter((e) => !passt(e, "zusatzmuster") && !passt(e, "ausblendung"));
      geaendert = rest.length !== liste.length;
      liste = rest;
    } else if (aktion === "zusatzmuster") {
      geaendert = !liste.some((e) => passt(e, "zusatzmuster") && e.gegenpartei_pattern === muster);
      if (geaendert) liste = [...liste.filter((e) => !passt(e, "zusatzmuster")), { domain, gegenpartei_pattern: muster }];
    } else {
      geaendert = !liste.some((e) => passt(e, "ausblendung") && e.ausblenden === true);
      if (geaendert) liste = [...liste.filter((e) => !passt(e, "ausblendung")), { domain, ausblenden: true }];
    }
    aenderungen.push({ aktion, domain, ...(muster ? { muster } : {}), ergebnis: geaendert ? "geaendert" : "unveraendert" });
  }
  return { logos: liste, aenderungen };
}

// --- Rechte ----------------------------------------------------------------

export const ZUORDNUNG_NUR_SICHTBAR = "Zuordnung nur auf Logos moeglich, die in deinem Mandanten schon angezeigt werden oder die ein Admin freigibt";

// Ohne Bibliotheksrecht darf eine Zuordnung (Zusatzmuster, Ausblendung) nur
// Domains treffen, die der Mandant schon zu sehen bekommt: die Eintraege der
// wirksamen Liste, die seine Daten treffen (wie die Grunddaten, stand.mjs).
// Fuer jede andere Domain dieselbe Meldung, ob es sie zentral gibt oder nicht;
// sonst wuerde die Zuordnung verraten, welche Logos andere Mandanten nutzen.
// Entfernen betrifft nur den eigenen Bestand und bleibt immer erlaubt.
export function zuordnungsFehlerOhneRecht(plan, zentral, daten) {
  const sichtbar = new Set(genutzteLogos(wirksameLogos(zentral, daten.logos), daten).map((l) => l.domain));
  return plan.filter((z) => z.aktion !== "entfernen" && !sichtbar.has(z.domain)).map((z) => `${z.domain}: ${ZUORDNUNG_NUR_SICHTBAR}`);
}

// Zentrale Eintraege schreibt nur der Betrieb (CLI auf dem Server bzw. MCP mit
// --betrieb) oder ein Admin aus zugang.json; die Identitaet kommt wie beim
// Sicherheitsprotokoll aus FINANZEN_ZUGANGSWEG und FINANZEN_BENUTZER (vom
// MCP-Server gesetzt). Ohne beides laeuft die CLI als Betrieb.
export async function bibliotheksRecht(env = process.env, app = APP) {
  const weg = env.FINANZEN_ZUGANGSWEG || "betrieb";
  const benutzer = env.FINANZEN_BENUTZER || null;
  if (weg === "betrieb" && !benutzer) return { ok: true };
  const gelesen = await erstelleZugangsAblage(zugangOrdner(app, env)).lies();
  if ("fehler" in gelesen) return { ok: false, grund: `Zugangsdaten nicht lesbar (${gelesen.fehler})` };
  if (istAdmin({ weg, benutzer }, gelesen.daten)) return { ok: true };
  return { ok: false, grund: `${benutzer ?? "Diese Sitzung"} ist kein Admin` };
}

// --- CLI -------------------------------------------------------------------

function parseArgs(argv) {
  const opt = { root: null, plan: null, domain: null, name: null, muster: null, datei: null, top: 20, schreiben: false, zuordnen: false, ausblenden: false, entfernen: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const wert = () => {
      const v = argv[i + 1];
      if (v === undefined) throw new Error(`${arg}: Wert fehlt`);
      i += 1;
      return v;
    };
    if (arg === "--schreiben") opt.schreiben = true;
    else if (arg === "--plan") opt.plan = wert();
    else if (arg === "--domain") opt.domain = wert();
    else if (arg === "--name") opt.name = wert();
    else if (arg === "--muster") opt.muster = wert();
    else if (arg === "--datei") opt.datei = wert();
    else if (arg === "--top") opt.top = Number(wert());
    else if (arg === "--zuordnen") opt.zuordnen = true;
    else if (arg === "--ausblenden") opt.ausblenden = true;
    else if (arg === "--entfernen") opt.entfernen = true;
    else if (arg.startsWith("--fingerabdruck=")) continue; // lib/fingerabdruck.mjs
    else if (arg.startsWith("--")) throw new Error(`Unbekannte Option ${arg}`);
    else if (!opt.root) opt.root = arg;
    else throw new Error(`Unerwartetes Argument ${arg}`);
  }
  if (!opt.root) throw new Error("Datenbestand fehlt (z. B. data/master)");
  if (!Number.isInteger(opt.top) || opt.top < 1) throw new Error("--top: ganze Zahl ab 1");
  if (opt.datei && opt.plan) throw new Error("--datei nur mit --domain/--name/--muster, im Plan je Eintrag als datei");
  const zuordnung = [opt.zuordnen, opt.ausblenden, opt.entfernen].filter(Boolean).length;
  if (zuordnung > 1) throw new Error("--zuordnen, --ausblenden und --entfernen schliessen einander aus");
  if (zuordnung && (opt.plan || opt.name || opt.datei)) throw new Error("Zuordnung nur mit --domain (und --muster bei --zuordnen)");
  return opt;
}

// Plan aus Datei oder Optionen: { eintraege, zuordnungen } (je null, wenn leer).
function planAus(opt, roh) {
  if (roh !== undefined) {
    if (Array.isArray(roh)) return { eintraege: roh, zuordnungen: null };
    if (!roh || typeof roh !== "object") throw new Error("Plan muss eine Liste [{ name, domain, muster, ... }] oder { eintraege, zuordnungen } sein");
    for (const [feld, wert] of Object.entries(roh)) {
      if (!["eintraege", "zuordnungen"].includes(feld)) throw new Error(`Plan: unbekanntes Feld ${feld}`);
      if (!Array.isArray(wert)) throw new Error(`Plan: ${feld} muss eine Liste sein`);
    }
    return { eintraege: roh.eintraege?.length ? roh.eintraege : null, zuordnungen: roh.zuordnungen?.length ? roh.zuordnungen : null };
  }
  if (opt.zuordnen) return { eintraege: null, zuordnungen: [{ domain: opt.domain, muster: opt.muster }] };
  if (opt.ausblenden) return { eintraege: null, zuordnungen: [{ domain: opt.domain, ausblenden: true }] };
  if (opt.entfernen) return { eintraege: null, zuordnungen: [{ domain: opt.domain, entfernen: true }] };
  if (opt.domain || opt.name || opt.muster || opt.datei) {
    return { eintraege: [{ domain: opt.domain, name: opt.name, muster: opt.muster, ...(opt.datei ? { datei: opt.datei } : {}) }], zuordnungen: null };
  }
  return { eintraege: null, zuordnungen: null };
}

async function vorhanden(pfad) {
  try {
    await readFile(pfad);
    return true;
  } catch {
    return false;
  }
}

// Die Demo sieht jeder Angemeldete; sie nutzt die zentrale Bibliothek nicht
// (ADR 0043) und behaelt ihr eigenes logos.json.
export function istDemoBestand(rootPfad, app = APP) {
  return resolve(bestandZumEntwurf(rootPfad)) === resolve(app, "data", "demo");
}

function abbruch(text) {
  console.error(text);
  process.exitCode = 2;
}

async function main() {
  let opt;
  try {
    opt = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    console.error("Aufruf: node app/tools/logos.mjs <datenroot> [--top N] [--plan <datei.json> | --domain <d> --name <n> --muster <m> [--datei <bild>] | --domain <d> (--muster <m> --zuordnen | --ausblenden | --entfernen)] [--schreiben]");
    process.exitCode = 2;
    return;
  }
  const root = dataRootFromArg(opt.root, null, new URL("../", import.meta.url));
  const rootPfad = fileURLToPath(root);
  const { eintraege, zuordnungen } = planAus(opt, opt.plan ? JSON.parse(await readFile(opt.plan, "utf8")) : undefined);
  const demo = istDemoBestand(rootPfad);
  if (demo && (eintraege || zuordnungen)) return abbruch("Die Demo nutzt keine zentrale Logo-Bibliothek; Logos und Zuordnungen nur fuer einen Mandantenbestand.");
  // Bibliotheksrecht (Admin oder Betrieb) entscheidet auch, was der Bericht
  // ueber die zentrale Bibliothek verraet: ohne es nichts ueber Eintraege, die
  // dieser Mandant nicht nutzt (keine Gesamtzahl, kein Domain-Orakel).
  const recht = demo ? { ok: false } : await bibliotheksRecht();
  if (eintraege && !recht.ok) return abbruch(`Abgewiesen: zentrale Logo-Eintraege schreibt nur ein Admin oder der Betrieb (${recht.grund}). Zuordnungen im eigenen Bestand gehen mit zuordnungen.`);
  // Schreibsperre und ggf. Fingerabdruck-Pruefung fuer den ganzen Lauf
  // (Lesen bis Schreiben); die Vorschau nennt den Fingerabdruck.
  await beginneLauf(rootPfad, opt.schreiben, undefined, { aussenWirkung: true });
  const data = await loadMasterData(root);
  const bibliothek = demo ? null : bibliothekOrdner();
  const zentral = bibliothek ? await leseBibliothek(bibliothek) : [];

  if (!eintraege && !zuordnungen) {
    const wirksam = wirksameLogos(zentral, data.logos);
    const dateien = new Set();
    // Bilder wie beim Server: Vollform des Bestands aus dessen logos/, sonst zentral.
    const eigene = new Set(data.logos.filter((l) => logoForm(l) === "vollform").map((l) => l.domain));
    for (const l of genutzteLogos(wirksam, data)) {
      if (await vorhanden(bibliothek && !eigene.has(l.domain) ? bildPfad(bibliothek, l.domain) : new URL(l.datei, root))) dateien.add(l.datei);
    }
    const warnungen = validateMasterData(data, recht.ok ? { logoBibliothek: zentral } : {}).warnungen.filter((w) => w.sammlung === "logos").map((w) => w.meldung);
    console.log(JSON.stringify({
      ...(!bibliothek ? { zentrale_bibliothek: "keine (Demo)" } : recht.ok ? { zentrale_eintraege: zentral.length } : {}),
      abweichungen: {
        zusatzmuster: data.logos.filter((l) => logoForm(l) === "zusatzmuster").length,
        ausblendungen: data.logos.filter((l) => logoForm(l) === "ausblendung").length,
        ...(bibliothek ? { vollform_alt: data.logos.filter((l) => logoForm(l) === "vollform").length } : {}),
      },
      ...logoBericht({ ...data, logos: wirksam }, { top: opt.top, vorhandeneDateien: dateien }),
      ...(warnungen.length ? { warnungen } : {}),
    }, null, 2));
    console.log("\nBericht — nichts geschrieben. Zentrale Logos mit --plan <datei.json> bzw. --domain/--name/--muster, Zuordnungen mit --zuordnen/--ausblenden/--entfernen.");
    return;
  }

  const geplant = eintraege ? planeLogos({ logos: zentral, eintraege }) : { plan: [], fehler: [] };
  const zugeordnet = zuordnungen ? planeZuordnungen(zuordnungen) : { plan: [], fehler: [] };
  const planFehler = [...geplant.fehler, ...zugeordnet.fehler];
  if (!planFehler.length && !recht.ok) planFehler.push(...zuordnungsFehlerOhneRecht(zugeordnet.plan, zentral, data));
  if (planFehler.length) {
    console.error("Plan ungueltig, nichts abgerufen:");
    for (const f of planFehler) console.error(`- ${f}`);
    process.exitCode = 2;
    return;
  }

  const ergebnisse = [];
  for (const schritt of geplant.plan) {
    let abruf;
    if (schritt.bild) abruf = eigenesLogo(schritt.bild);
    else if (schritt.bilddatei) abruf = await leseLogoDatei(resolve(schritt.bilddatei.pfad), schritt.bilddatei.quelle ? { quelle: schritt.bilddatei.quelle } : {});
    else abruf = await holeLogo(schritt.eintrag.domain);
    ergebnisse.push({ ...schritt, abruf });
  }
  const fehlgeschlagen = ergebnisse.filter((e) => !e.abruf.ok);
  const zentraleDomains = new Set([...zentral.map((l) => l.domain), ...ergebnisse.filter((e) => e.abruf.ok).map((e) => e.eintrag.domain)]);
  const { logos: eigeneNeu, aenderungen } = wendeZuordnungenAn(data.logos, zugeordnet.plan);
  const hinweise = !recht.ok ? [] : zugeordnet.plan.filter((z) => z.aktion !== "entfernen" && !zentraleDomains.has(z.domain))
    .map((z) => `${z.domain} steht nicht in der zentralen Logo-Bibliothek; die Zuordnung wirkt erst, wenn sie dort eingetragen ist`);

  console.log(JSON.stringify({
    modus: opt.schreiben ? "geschrieben" : "vorschau",
    ...(ergebnisse.length ? {
      ergebnisse: ergebnisse.map(({ aktion, eintrag, abruf }) => ({
        aktion,
        logo_id: eintrag.logo_id,
        name: eintrag.name,
        domain: eintrag.domain,
        muster: eintrag.gegenpartei_pattern,
        ...(abruf.ok
          ? { ergebnis: "ok", quelle: abruf.quelle, datei: eintrag.datei, pixel: `${abruf.breite}x${abruf.hoehe}`, bytes: abruf.png.length, ...(abruf.hinweis ? { hinweis: abruf.hinweis } : {}) }
          : { ergebnis: "fehlgeschlagen", fehler: abruf.fehler }),
      })),
    } : {}),
    ...(aenderungen.length ? { zuordnungen: aenderungen } : {}),
    ...(hinweise.length ? { hinweise } : {}),
  }, null, 2));
  if (fehlgeschlagen.length) process.exitCode = 1;

  if (!opt.schreiben) {
    console.log("\nVorschau — nichts geschrieben. Mit --schreiben eintragen.");
    return;
  }
  const geschrieben = await schreibeLogos({ root, bibliothek, data, ergebnisse, eigene: eigeneNeu, aenderungen, heute: localTodayIso(), jetzt: new Date() });
  for (const f of geschrieben.fehler) console.error(`- ${f}`);
  if (!geschrieben.ok) {
    console.error("Validierung fehlgeschlagen.");
    process.exitCode = 1;
  } else {
    console.log(`\nGeschrieben: ${geschrieben.anzahl} Logo(s) zentral (Bibliothek: ${geschrieben.zentral} Eintraege), ${geschrieben.zuordnungen} Zuordnung(en) im Bestand. Validator: gueltig.`);
  }
}

// Zentrale Eintraege samt PNG in die Bibliothek (unter ihrer Sperre, vorher
// geprueft), Zuordnungen nach logos.json des Bestands, ein Eintrag im
// agent_log.jsonl, danach validieren. Scheitert die Vorabpruefung, wird
// nichts geschrieben.
export async function schreibeLogos({ root, bibliothek, data, ergebnisse = [], eigene = data.logos, aenderungen = [], heute, jetzt }) {
  const ok = ergebnisse.filter((e) => e.abruf.ok);
  const zuordnungen = aenderungen.filter((a) => a.ergebnis === "geaendert");
  if (ok.length === 0 && zuordnungen.length === 0) return { ok: true, anzahl: 0, zuordnungen: 0, zentral: null, fehler: [] };
  if (zuordnungen.length) {
    const vorab = validateMasterData({ ...data, logos: eigene }).errors.filter((f) => f.startsWith("logos"));
    if (vorab.length) return { ok: false, anzahl: 0, zuordnungen: 0, zentral: null, fehler: vorab.slice(0, 20) };
  }
  let zentral = null;
  let geschriebeneIds = [];
  if (ok.length) {
    const r = await aendereBibliothek(bibliothek, (aktuell) => ({
      logos: uebernehme(aktuell, ok, heute),
      bilder: ok.map((e) => ({ domain: e.eintrag.domain, png: e.abruf.png })),
    }));
    if (!r.geschrieben) return { ok: false, anzahl: 0, zuordnungen: 0, zentral: null, fehler: r.fehler };
    zentral = r.logos.length;
    geschriebeneIds = ok.map((e) => r.logos.find((l) => l.domain === e.eintrag.domain)?.logo_id);
  }
  if (zuordnungen.length) await ersetzeDatei(new URL("logos.json", root), `${JSON.stringify(eigene, null, 2)}\n`);
  await haengeAn(new URL("agent_log.jsonl", root), `${JSON.stringify({
    zeitpunkt: jetzt.toISOString(),
    anlass: "logos",
    notiz: [ok.length ? `${ok.length} Logo(s) zentral eingetragen` : "", zuordnungen.length ? `${zuordnungen.length} Zuordnung(en) im Bestand` : ""].filter(Boolean).join(", "),
    quellen: ok.map((e) => e.abruf.quelle),
    betroffene_ids: geschriebeneIds,
    neu: ok.filter((e) => e.aktion === "neu").map((e) => e.eintrag.domain),
    domains: ok.map((e) => e.eintrag.domain),
    aus_datei: ok.filter((e) => e.bilddatei).map((e) => e.eintrag.domain),
    fehlgeschlagen: ergebnisse.filter((e) => !e.abruf.ok).map((e) => e.eintrag.domain),
    ...(zuordnungen.length ? { zuordnungen: zuordnungen.map(({ aktion, domain, muster }) => ({ aktion, domain, ...(muster ? { muster } : {}) })) } : {}),
  })}\n`);

  // Nur neue Fehler zaehlen (wie mitRollback); alte stehen schon im Bestand.
  const neu = neueFehler(validateMasterData(data).befunde, validateMasterData(await loadMasterData(root)).befunde);
  return { ok: neu.length === 0, anzahl: ok.length, zuordnungen: zuordnungen.length, zentral, fehler: neu.slice(0, 20) };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((error) => cliFehler(error));
}
