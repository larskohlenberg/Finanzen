// app/tools/demo-erzeugen.mjs
//
// Erzeugt den Demobestand (app/data/demo) aus einem festen Drehbuch: ein
// erfundener Vier-Personen-Haushalt mit Eigentumswohnung, zwei Gehaeltern,
// ueblichen Versicherungen, Vorsorge, Abos, Sparplaenen, Urlauben und
// gelegentlichen Anschaffungen, Januar 2022 bis Juni 2026. Alle Namen, Betraege
// und Kennungen sind erfunden. Deterministisch: ein fester Zufallssamen, daher
// erzeugt jeder Lauf dieselben Dateien (ein Test prueft das).
//
// Die Werkzeuge rechnen wie im echten Bestand mit: Kategorien kommen aus den
// Kategorisierungsregeln (categorizer), die Zuordnung zu Regelzahlungen aus dem
// regelzahlung-matcher. Kontostaende (Zeitwerte) folgen aus den Buchungen; die
// einzige gewollte Abweichung ist die fehlende Kreditkarten-Gutschrift im Juni
// 2026 (README im Demobestand).
//
// Aufruf: node app/tools/demo-erzeugen.mjs data/demo [--schreiben]
import { fileURLToPath } from "node:url";
import { ersetzeDatei } from "./lib/datei.mjs";
import { pflichtDatenroot } from "./data-root.mjs";
import { categorize } from "./categorizer.mjs";
import { matchRegelzahlungen } from "./regelzahlung-matcher.mjs";
import { centsToDecimal, normalizeLoose, toCents } from "./lib/text.mjs";
import { addInterval, letzterBankarbeitstag, termine, zinsJePeriodeCents } from "../rhythmus.mjs";

const START = "2022-01-01";
const ENDE = "2026-06-27"; // letzte Buchung; Stichtag der Demo ist der 30.06.2026
const AUSZUG = "2026-06-22"; // letzter Kontoauszug (Anker)
const FEHLENDE_GUTSCHRIFT_CENTS = 899; // Kreditkarte: im Auszug, nicht im Import

// ------------------------------------------------------------------ Hilfen

function zufall(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const iso = (y, m, d) => new Date(Date.UTC(y, m - 1, d)).toISOString().slice(0, 10);
const wochentag = (datum) => new Date(`${datum}T00:00:00Z`).getUTCDay();
const tageImMonat = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();
const plusTage = (datum, n) => addInterval(datum, "tag", n);
const eur = (wert) => Math.round(wert * 100);
const dez = (cents) => centsToDecimal(cents);

// Naechster Bankarbeitstag ab datum (Wochenende -> Montag).
function bankTag(datum) {
  let d = datum;
  while (wochentag(d) === 0 || wochentag(d) === 6) d = plusTage(d, 1);
  return d;
}
// Vorheriger Bankarbeitstag (fuer Termine am Monatsende).
function bankTagVorher(datum) {
  let d = datum;
  while (wochentag(d) === 0 || wochentag(d) === 6) d = plusTage(d, -1);
  return d;
}
// Tag im Monat, geklemmt, auf den naechsten Bankarbeitstag geschoben.
const amTag = (y, m, d) => bankTag(iso(y, m, Math.min(d, tageImMonat(y, m))));

function monate(von, bis) {
  const liste = [];
  for (let d = `${von.slice(0, 7)}-01`; d.slice(0, 7) <= bis.slice(0, 7); d = addInterval(d, "monat", 1)) {
    liste.push({ y: Number(d.slice(0, 4)), m: Number(d.slice(5, 7)), monat: d.slice(0, 7) });
  }
  return liste;
}

// Wert aus einer Stufenreihe [[ab, wert], ...] (aufsteigend) zum Schluessel.
function stufe(reihe, schluessel) {
  let wert = null;
  for (const [ab, w] of reihe) if (schluessel >= ab) wert = w;
  return wert;
}

// ------------------------------------------------------------------ Stammdaten

const PERSONEN = [
  { person_id: "PER-001", name: "Lena Schneider", status: "aktiv" },
  { person_id: "PER-002", name: "Martin Schneider", status: "aktiv" },
  { person_id: "PER-003", name: "Emma Schneider", status: "aktiv" },
  { person_id: "PER-004", name: "Noah Schneider", status: "aktiv" },
];

const BEIDE = ["PER-001", "PER-002"];
const KONTEN = [
  { konto_id: "KTO-001", name: "Gemeinschaftsgiro", kontotyp: "giro", kontoreferenz: "DE** **42", inhaber_person_ids: BEIDE, liquiditaetsrelevant: true, status: "aktiv" },
  { konto_id: "KTO-002", name: "Tagesgeld Ruecklage", kontotyp: "tagesgeld", kontoreferenz: "TG-8842", inhaber_person_ids: BEIDE, liquiditaetsrelevant: true, status: "aktiv" },
  { konto_id: "KTO-003", name: "Kreditkarte Familie", kontotyp: "kreditkarte", kontoreferenz: "Visa **1930", inhaber_person_ids: BEIDE, liquiditaetsrelevant: true, status: "aktiv" },
  { konto_id: "KTO-004", name: "ETF-Depot", kontotyp: "depot", kontoreferenz: "Depot **7711", inhaber_person_ids: BEIDE, liquiditaetsrelevant: true, status: "aktiv" },
  { konto_id: "KTO-005", name: "Kinder-Sparkonto", kontotyp: "spar", kontoreferenz: "SP-2204", inhaber_person_ids: ["PER-003", "PER-004"], liquiditaetsrelevant: true, status: "aktiv" },
  { konto_id: "KTO-006", name: "Haushaltskasse", kontotyp: "bar", kontoreferenz: "Bar", inhaber_person_ids: BEIDE, liquiditaetsrelevant: false, status: "aktiv" },
  { konto_id: "KTO-007", name: "Girokonto Lena", kontotyp: "giro", kontoreferenz: "DE** **17", inhaber_person_ids: ["PER-001"], liquiditaetsrelevant: true, status: "aktiv" },
  { konto_id: "KTO-008", name: "Girokonto Martin", kontotyp: "giro", kontoreferenz: "DE** **58", inhaber_person_ids: ["PER-002"], liquiditaetsrelevant: true, status: "aktiv" },
  { konto_id: "KTO-009", name: "Festgeld 12 Monate", kontotyp: "festgeld", kontoreferenz: "FG-3310", inhaber_person_ids: BEIDE, liquiditaetsrelevant: true, status: "geschlossen", aktiv_bis: "2024-06-03" },
];
const KONTO_NAME = Object.fromEntries(KONTEN.map((k) => [k.konto_id, k.name]));

const KATEGORIEN = [
  { kategorie_id: "KAT-001", name: "Gehalt", typ: "einnahme", lebenshaltung_relevant: false, status: "aktiv" },
  { kategorie_id: "KAT-002", name: "Kindergeld", typ: "einnahme", lebenshaltung_relevant: false, status: "aktiv" },
  { kategorie_id: "KAT-014", name: "Zinsen & Ertraege", typ: "einnahme", lebenshaltung_relevant: false, status: "aktiv" },
  { kategorie_id: "KAT-015", name: "Steuererstattung", typ: "einnahme", lebenshaltung_relevant: false, status: "aktiv", gutschriften_sondereffekt: true },
  { kategorie_id: "KAT-019", name: "Sonstige Einnahmen", typ: "einnahme", lebenshaltung_relevant: false, status: "aktiv" },
  { kategorie_id: "KAT-003", name: "Wohnen & Energie", typ: "ausgabe", lebenshaltung_relevant: true, status: "aktiv" },
  { kategorie_id: "KAT-004", name: "Lebensmittel", typ: "ausgabe", lebenshaltung_relevant: true, status: "aktiv" },
  { kategorie_id: "KAT-020", name: "Haushalt & Koerperpflege", typ: "ausgabe", lebenshaltung_relevant: true, status: "aktiv" },
  { kategorie_id: "KAT-005", name: "Mobilitaet", typ: "ausgabe", lebenshaltung_relevant: true, status: "aktiv" },
  { kategorie_id: "KAT-006", name: "Kinder & Bildung", typ: "ausgabe", lebenshaltung_relevant: true, status: "aktiv" },
  { kategorie_id: "KAT-007", name: "Versicherungen", typ: "ausgabe", lebenshaltung_relevant: true, status: "aktiv" },
  { kategorie_id: "KAT-016", name: "Telefon, Internet & Medien", typ: "ausgabe", lebenshaltung_relevant: true, status: "aktiv" },
  { kategorie_id: "KAT-008", name: "Freizeit & Hobby", typ: "ausgabe", lebenshaltung_relevant: true, status: "aktiv" },
  { kategorie_id: "KAT-022", name: "Urlaub", typ: "ausgabe", lebenshaltung_relevant: true, status: "aktiv" },
  { kategorie_id: "KAT-021", name: "Restaurant & Lieferdienst", typ: "ausgabe", lebenshaltung_relevant: true, status: "aktiv" },
  { kategorie_id: "KAT-017", name: "Kleidung", typ: "ausgabe", lebenshaltung_relevant: true, status: "aktiv" },
  { kategorie_id: "KAT-010", name: "Gesundheit", typ: "ausgabe", lebenshaltung_relevant: true, status: "aktiv" },
  { kategorie_id: "KAT-023", name: "Geschenke & Spenden", typ: "ausgabe", lebenshaltung_relevant: true, status: "aktiv" },
  { kategorie_id: "KAT-018", name: "Bargeld", typ: "ausgabe", lebenshaltung_relevant: true, status: "aktiv", ohne_einzelposten: true },
  { kategorie_id: "KAT-013", name: "Kreditrate", typ: "ausgabe", lebenshaltung_relevant: true, status: "aktiv" },
  { kategorie_id: "KAT-011", name: "Sonstiges", typ: "ausgabe", lebenshaltung_relevant: true, status: "aktiv" },
  { kategorie_id: "KAT-024", name: "Modernisierung Wohnung", typ: "ausgabe", lebenshaltung_relevant: false, status: "aktiv", investition: true },
  { kategorie_id: "KAT-009", name: "Sparen & Umbuchung", typ: "neutral", lebenshaltung_relevant: false, status: "aktiv" },
  { kategorie_id: "KAT-012", name: "Noch zu klaeren", typ: "neutral", lebenshaltung_relevant: false, status: "aktiv" },
];

// Regeln mit Belegstufe; erstellt_am liegt beim ersten Import der Gegenpartei.
const REGELN = [
  { regel_id: "REG-001", gegenpartei_pattern: "MusterladenB|MusterladenC|MusterladenA|Baeckerei Sonnenkorn", kategorie_id: "KAT-004", belegstufe: "E3", erstellt_am: "2022-02-02", kommentar: "Supermaerkte und Stammbaeckerei als Lebensmittel" },
  { regel_id: "REG-002", gegenpartei_pattern: "Muster GmbH|Nordstadt Pflege", vorzeichen: "einnahme", kategorie_id: "KAT-001", belegstufe: "E1", erstellt_am: "2022-02-02", kommentar: "Gehaltseingaenge laut Gehaltsabrechnung" },
  { regel_id: "REG-003", gegenpartei_pattern: "Familienkasse", kategorie_id: "KAT-002", belegstufe: "E3", erstellt_am: "2022-02-02", kommentar: "Kindergeld" },
  { regel_id: "REG-004", gegenpartei_pattern: "Stadtwerke Leinetal|Hausverwaltung Lindenhof|Stadtkasse Hannover", kategorie_id: "KAT-003", belegstufe: "E1", erstellt_am: "2022-02-02", kommentar: "Strom, Hausgeld und Grundsteuer der Wohnung" },
  { regel_id: "REG-005", gegenpartei_pattern: "Kita Sonnengruppe|Grundschule Nord|Sportverein Linden", kategorie_id: "KAT-006", belegstufe: "E1", erstellt_am: "2022-02-02", kommentar: "Kita, Schule und Verein der Kinder" },
  { regel_id: "REG-006", gegenpartei_pattern: "Hannoversche Bank|Kreditbank Mobil", kategorie_id: "KAT-013", belegstufe: "E1", erstellt_am: "2022-02-02", kommentar: "Raten laut Darlehensvertraegen" },
  { regel_id: "REG-007", gegenpartei_pattern: "Verkehrsverbund Leine|Tankstelle Nordring|Tankhof am Kanal|Autohaus Becker|Pruefstelle Nord|Autoclub Nord|Hauptzollamt|Fernbahn Reisen", kategorie_id: "KAT-005", belegstufe: "E3", erstellt_am: "2022-02-02", kommentar: "Tickets, Tanken, Werkstatt, Kfz-Steuer und Bahn" },
  { regel_id: "REG-008", gegenpartei_pattern: "MusterversicherungA|MusterversicherungB|MusterversicherungC|MusterversicherungD|MusterversicherungE|MusterversicherungF|MusterversicherungG", vorzeichen: "ausgabe", kategorie_id: "KAT-007", belegstufe: "E1", erstellt_am: "2022-02-02", kommentar: "Beitraege laut Policen" },
  { regel_id: "REG-009", gegenpartei_pattern: "Netzwerk Telekom|Funkfreunde Mobil|Beitragsservice Rundfunk|Filmstrom|Klangwelle|Leine-Kurier", kategorie_id: "KAT-016", belegstufe: "E3", erstellt_am: "2022-02-02", kommentar: "Internet, Mobilfunk, Rundfunk, Streaming und Zeitung" },
  { regel_id: "REG-010", gegenpartei_pattern: "Drogerie Sonnenschein|Baumarkt Werkbank|Friseur Schnittpunkt", kategorie_id: "KAT-020", belegstufe: "E3", erstellt_am: "2022-02-02", kommentar: "Drogerie, Baumarkt und Friseur" },
  { regel_id: "REG-011", gegenpartei_pattern: "Apotheke am Markt|Zahnarztpraxis Mitte|Optik Klarblick|Physiopraxis Bewegung", vorzeichen: "ausgabe", kategorie_id: "KAT-010", belegstufe: "E3", erstellt_am: "2022-02-02", kommentar: "Apotheke, Zahnarzt, Optiker, Physiotherapie" },
  { regel_id: "REG-012", gegenpartei_pattern: "Pizzeria Da Lino|Asia Imbiss Bambus|Cafe Kleeblatt|Lieferdienst Schnellteller", kategorie_id: "KAT-021", belegstufe: "E3", erstellt_am: "2022-02-02", kommentar: "Restaurants, Imbiss und Lieferdienst" },
  { regel_id: "REG-013", gegenpartei_pattern: "Modehaus Brenner|Zwergenland Kindermode|Schuhhaus Wiese", kategorie_id: "KAT-017", belegstufe: "E3", erstellt_am: "2022-02-02", kommentar: "Kleidung und Schuhe" },
  { regel_id: "REG-014", gegenpartei_pattern: "Bargeldauszahlung", kategorie_id: "KAT-018", belegstufe: "E3", erstellt_am: "2022-02-02", kommentar: "Abhebungen am Geldautomaten" },
  { regel_id: "REG-015", gegenpartei_pattern: "Direktbank Plus|Festgeldbank Nord|Sparbank Linden", vorzeichen: "einnahme", kategorie_id: "KAT-014", belegstufe: "E1", erstellt_am: "2022-02-02", kommentar: "Zinsgutschriften laut Kontoauszug" },
  { regel_id: "REG-016", gegenpartei_pattern: "Finanzamt", vorzeichen: "einnahme", kategorie_id: "KAT-015", belegstufe: "E1", erstellt_am: "2022-08-20", kommentar: "Erstattung laut Steuerbescheid" },
  { regel_id: "REG-017", gegenpartei_pattern: "Fitnesswerk Linden|Tierpark Leinetal|Kino Lichtspiele|Schwimmbad Wellenreich|Buchhandlung Seitenweise|Fotofachhandel Linse", kategorie_id: "KAT-008", belegstufe: "E3", erstellt_am: "2022-02-02", kommentar: "Freizeit, Hobby und Ausfluege" },
  { regel_id: "REG-018", gegenpartei_pattern: "Musikschule am Park", kategorie_id: "KAT-006", fuer_person_id: "PER-003", belegstufe: "E1", erstellt_am: "2024-10-02", kommentar: "Gitarrenunterricht Emma laut Vertrag" },
  { regel_id: "REG-019", gegenpartei_pattern: "Kinderhilfe Nord|Spielwaren Hoffmann", kategorie_id: "KAT-023", belegstufe: "E3", erstellt_am: "2022-02-02", kommentar: "Spenden und Geschenke" },
  { regel_id: "REG-020", gegenpartei_pattern: "Girobank Nord|Lohnsteuerhilfe Nord", kategorie_id: "KAT-011", belegstufe: "E1", erstellt_am: "2022-02-02", kommentar: "Kontofuehrung und Lohnsteuerhilfeverein" },
  { regel_id: "REG-021", gegenpartei_pattern: "Grosseltern Brandt", vorzeichen: "einnahme", konto_id: "KTO-005", kategorie_id: "KAT-019", belegstufe: "E4", erstellt_am: "2022-07-20", kommentar: "Geldgeschenke der Grosseltern auf das Kinderkonto" },
].map((r) => ({ ...r, status: "aktiv" }));

// ------------------------------------------------------------------ Drehbuch: Betraege ueber die Zeit
// Stufenreihen [ab, Euro]; "ab" als Monat (JJJJ-MM) oder Jahr (JJJJ).

const GEHALT_LENA = [["2022-01", 2950], ["2023-01", 3050], ["2024-04", 3120], ["2025-04", 3200], ["2026-04", 3290]];
const WEIHNACHTSGELD_LENA = [["2022", 1820], ["2023", 1880], ["2024", 1925], ["2025", 1975]];
const GEHALT_MARTIN = [["2022-01", 2050], ["2023-03", 2110], ["2024-03", 2250], ["2025-04", 2320], ["2026-05", 2385]];
const SONDERZAHLUNG_MARTIN = [["2022", 1380], ["2023", 1420], ["2024", 1510], ["2025", 1560]];
const KINDERGELD = [["2022-01", 438], ["2023-01", 500], ["2025-01", 510], ["2026-01", 518]];
const BEITRAG_LENA = [["2022-01", 2500], ["2023-01", 2650], ["2024-04", 2750], ["2025-04", 2800], ["2026-04", 2850]];
const BEITRAG_MARTIN = [["2022-01", 1600], ["2023-03", 1680], ["2024-03", 1850], ["2025-04", 1900], ["2026-05", 1950]];
const HAUSGELD = [["2022-01", 320], ["2023-01", 340], ["2024-01", 360], ["2026-01", 385]];
const STROM = [["2022-01", 72], ["2023-02", 118], ["2024-03", 105], ["2025-03", 98]];
const INTERNET = [["2022-01", 39.99], ["2024-07", 44.99]];
const TICKETS = [["2022-01", 62.4], ["2022-06", 18], ["2022-09", 62.4], ["2023-05", 98], ["2025-01", 116], ["2026-01", 126]];
const KITA = [["2022-01", 176], ["2023-08", 92], ["2024-08", 96]];
const SCHULE = [["2023-08", 84], ["2024-08", 88], ["2025-08", 178]];
const ETF_RATE = [["2022-01", 100], ["2023-07", 150], ["2025-01", 200], ["2026-01", 250]];
const TAGESGELD_RATE = [["2022-01", 200], ["2023-01", 250], ["2025-01", 300]];
const ZAHNZUSATZ = [["2022-01", 38.6], ["2024-01", 41.2], ["2026-01", 44.8]];
const KONTOFUEHRUNG = [["2022-01", 4.95], ["2024-01", 6.9]];
const GRUNDSTEUER = [["2022-01", 84.3], ["2025-01", 96.1]];
const FILMSTROM = [["2022-01", 11.99], ["2024-06", 13.99], ["2025-10", 15.99]];
const KLANGWELLE = [["2022-01", 14.99], ["2023-08", 17.99], ["2025-02", 19.99]];
const ZEITUNG = [["2022-01", 14.9], ["2025-01", 16.9]];
const HANDY_LENA = [["2022-01", 17.99], ["2024-02", 19.99]];
const HANDY_MARTIN = [["2022-01", 12.99], ["2024-09", 14.99]];
const FITNESS = [["2022-01", 24.9], ["2024-01", 29.9], ["2026-01", 32.9]];
const RV_MARTIN = [["2022-01", 143], ["2023-12", 150]];
const BU_LENA = [["2022-01", 62.0], ["2023-01", 63.86], ["2026-01", 67.78]];
const KFZ_VERSICHERUNG = [["2022", 512.4], ["2023", 548.9], ["2024", 689.2], ["2025", 742.6], ["2026", 768.3]];
const KFZ_STEUER = [["2022", 192], ["2024", 146]];
const HAFTPFLICHT = [["2022", 79.9], ["2024", 84.5]];
const RECHTSSCHUTZ = [["2022", 312.4], ["2025", 336.8]];
const HAUSRAT = [["2022", 84], ["2024", 91.2], ["2026", 96]];
const SPORTVEREIN = [["2022", 168], ["2024", 192]];
const LEBENSMITTEL_FAKTOR = [["2022-01", 0.86], ["2022-07", 0.9], ["2023-01", 0.96], ["2024-01", 0.99], ["2025-01", 1.02], ["2026-01", 1.04]];
const TAGESGELD_ZINS = [["2022-01", 0], ["2022-10", 0.5], ["2023-03", 1.5], ["2023-07", 2.75], ["2024-01", 3.0], ["2024-09", 2.5], ["2025-03", 2.0], ["2025-09", 1.75], ["2026-03", 1.5]];
const TANKEN_FAKTOR = [["2022-01", 1.18], ["2023-01", 1.06], ["2024-01", 1.0], ["2025-01", 0.97]];

const proMonat = (reihe, datum) => stufe(reihe, datum.slice(0, 7));
const proJahr = (reihe, datum) => stufe(reihe, datum.slice(0, 4));

// Monatsrendite des ETF-Depots in Prozent (frei erfunden, grob am Weltmarkt).
const DEPOT_RENDITE = {
  2022: [-4.8, -2.9, 2.6, -3.9, -1.5, -6.2, 7.9, -3.4, -6.9, 4.6, 4.8, -6.1],
  2023: [4.8, 1.1, 0.3, 1.2, 2.6, 3.4, 2.1, -1.4, -2.3, -3.1, 6.2, 3.9],
  2024: [2.7, 4.1, 3.4, -1.9, 2.3, 3.6, 0.4, 0.7, 1.6, 1.9, 6.6, -1.1],
  2025: [3.4, -0.6, -6.9, -2.8, 5.9, 1.1, 3.0, 0.4, 2.6, 2.2, -0.3, 0.9],
  2026: [1.4, 0.8, -2.1, 3.3, 1.2, 0.6],
};

// Autokredit: Rate so, dass er zum Laufzeitende nahezu getilgt ist.
const DAR001 = { anfangsbetrag: "245000.00", anfangsdatum: "2021-09-01", zinssatz: "2.15" };
const DAR001_RATE = 118000;
const DAR002 = { anfangsbetrag: "16000.00", anfangsdatum: "2024-03-15", zinssatz: "4.20", laufzeit_bis: "2029-02-15" };
const DAR002_RATE = 30000;

function tilgungsplan(darlehen, rateCents, bisDatum) {
  let rest = toCents(darlehen.anfangsbetrag);
  const staende = [];
  for (const datum of termine(darlehen.anfangsdatum, "monat", 1, { nach: darlehen.anfangsdatum, bis: bisDatum })) {
    const zins = zinsJePeriodeCents(rest, darlehen.zinssatz, "monat", 1);
    rest = Math.max(0, rest + zins - rateCents);
    staende.push({ datum, rest });
  }
  return staende;
}
const restAm = (plan, datum, anfang) => plan.filter((p) => p.datum <= datum).at(-1)?.rest ?? anfang;

// ------------------------------------------------------------------ Buchungen erzeugen

export function erzeugeDemo({ seed = 20260630 } = {}) {
  const rnd = zufall(seed);
  const zw = (min, max, raster = 0.1) => Math.round((min + (max - min) * rnd()) / raster) * raster;
  const wahl = (liste) => liste[Math.floor(rnd() * liste.length)];
  const chance = (p) => rnd() < p;
  const tagIm = (y, m, ab, spanne) => amTag(y, m, ab + Math.floor(rnd() * spanne));

  const roh = []; // Buchungen ohne Id
  const plan = []; // kontostandsabhaengige Schritte { datum, art }

  function buche(konto, datum, cents, gegenpartei, zweck, kategorie, extra = {}) {
    if (datum < START || datum > ENDE || cents === 0) return;
    roh.push({ konto_id: konto, buchungsdatum: datum, cents, gegenpartei, verwendungszweck: zweck, kategorie_id: kategorie, ...extra });
  }
  function umbuchung(datum, von, nach, cents, zweck, { gegenVon, gegenNach } = {}) {
    if (datum < START || datum > ENDE || cents <= 0) return;
    const paar = roh.length;
    roh.push({ konto_id: von, buchungsdatum: datum, cents: -cents, gegenpartei: gegenVon ?? KONTO_NAME[nach], verwendungszweck: zweck, kategorie_id: "KAT-009", paar, seite: "abgang" });
    roh.push({ konto_id: nach, buchungsdatum: datum, cents, gegenpartei: gegenNach ?? KONTO_NAME[von], verwendungszweck: zweck, kategorie_id: "KAT-009", paar, seite: "zugang" });
  }

  for (const { y, m, monat } of monate(START, ENDE)) {
    const erster = `${monat}-01`;
    const ultimo = bankTagVorher(iso(y, m, tageImMonat(y, m)));
    const lebensmittel = proMonat(LEBENSMITTEL_FAKTOR, erster);
    const tanken = proMonat(TANKEN_FAKTOR, erster);

    // --- Lena (KTO-007)
    buche("KTO-007", ultimo, eur(proMonat(GEHALT_LENA, erster)), "Muster GmbH", `Gehalt ${monat} Lena Schneider`, "KAT-001");
    if (m === 11 && y <= 2025) buche("KTO-007", ultimo, eur(proJahr(WEIHNACHTSGELD_LENA, erster)), "Muster GmbH", `Weihnachtsgeld ${y} Lena Schneider`, "KAT-001");
    umbuchung(amTag(y, m, 1), "KTO-007", "KTO-001", eur(proMonat(BEITRAG_LENA, erster)), "Haushaltsbeitrag", { gegenVon: "Gemeinschaftsgiro", gegenNach: "Lena Schneider" });
    buche("KTO-007", amTag(y, m, 1), -eur(162), "MusterversicherungA", "Riester-Rente RV-4471-0815", "KAT-007", { mandatsreferenz: "MA-RV44710815" });
    buche("KTO-007", amTag(y, m, 1), -eur(proMonat(BU_LENA, erster)), "MusterversicherungE", "Berufsunfaehigkeit BU-5520-118", "KAT-007", { mandatsreferenz: "ME-BU5520118" });
    buche("KTO-007", amTag(y, m, 15), -eur(19.5), "MusterversicherungF", "Risikolebensversicherung RL-90031", "KAT-007", { mandatsreferenz: "MF-RL90031" });
    buche("KTO-007", amTag(y, m, 12), -eur(proMonat(HANDY_LENA, erster)), "Funkfreunde Mobil", "Mobilfunk Rechnung Kundennr 0171", "KAT-016", { mandatsreferenz: "FF-0171-LS" });
    buche("KTO-007", amTag(y, m, 8), -eur(proMonat(ZEITUNG, erster)), "Leine-Kurier Digital", "Digitalabo", "KAT-016", { mandatsreferenz: "LK-DIGI-2281" });
    if (m % 2 === 0) buche("KTO-007", tagIm(y, m, 9, 12), -eur(zw(48, 66, 1)), "Friseur Schnittpunkt", "Kartenzahlung", "KAT-020");
    for (let i = 0; i < 2; i++) buche("KTO-007", tagIm(y, m, 4 + i * 12, 6), -eur(zw(5.8, 14.5)), "Cafe Kleeblatt", "Kartenzahlung", "KAT-021");
    if (chance(0.5)) buche("KTO-007", tagIm(y, m, 10, 15), -eur(zw(29, 109, 1) - 0.05), "Modehaus Brenner", "Kartenzahlung", "KAT-017");
    if (chance(0.35)) buche("KTO-007", tagIm(y, m, 5, 20), -eur(zw(12, 38)), "Buchhandlung Seitenweise", "Kartenzahlung", "KAT-008");
    if (chance(0.4)) buche("KTO-007", tagIm(y, m, 3, 22), -eur(zw(8, 32)), "Drogerie Sonnenschein", "Kartenzahlung", "KAT-020");

    // --- Martin (KTO-008)
    buche("KTO-008", ultimo, eur(proMonat(GEHALT_MARTIN, erster)), "Nordstadt Pflege gGmbH", `Bezuege ${monat} Martin Schneider`, "KAT-001");
    if (m === 11 && y <= 2025) buche("KTO-008", ultimo, eur(proJahr(SONDERZAHLUNG_MARTIN, erster)), "Nordstadt Pflege gGmbH", `Jahressonderzahlung ${y} Martin Schneider`, "KAT-001");
    if (monat === "2023-06") buche("KTO-008", ultimo, eur(1240), "Nordstadt Pflege gGmbH", "Inflationsausgleichspraemie Einmalzahlung", "KAT-001");
    if (monat >= "2023-07" && monat <= "2024-02") buche("KTO-008", ultimo, eur(220), "Nordstadt Pflege gGmbH", `Inflationsausgleichspraemie ${monat}`, "KAT-001");
    umbuchung(amTag(y, m, 1), "KTO-008", "KTO-001", eur(proMonat(BEITRAG_MARTIN, erster)), "Haushaltsbeitrag", { gegenVon: "Gemeinschaftsgiro", gegenNach: "Martin Schneider" });
    buche("KTO-008", amTag(y, m, 1), -eur(proMonat(RV_MARTIN, erster)), "MusterversicherungC", "Rentenversicherung 00912345-01", "KAT-007", { mandatsreferenz: "MC-0091234501" });
    buche("KTO-008", amTag(y, m, 1), -eur(28), "MusterversicherungF", "Risikolebensversicherung RL-90032", "KAT-007", { mandatsreferenz: "MF-RL90032" });
    buche("KTO-008", amTag(y, m, 15), -eur(proMonat(HANDY_MARTIN, erster)), "Funkfreunde Mobil", "Mobilfunk Rechnung Kundennr 0160", "KAT-016", { mandatsreferenz: "FF-0160-MS" });
    buche("KTO-008", amTag(y, m, 3), -eur(proMonat(FITNESS, erster)), "Fitnesswerk Linden", "Mitgliedsbeitrag", "KAT-008", { mandatsreferenz: "FW-11873" });
    if (m % 3 === 1) buche("KTO-008", tagIm(y, m, 12, 10), -eur(zw(19, 26, 1)), "Friseur Schnittpunkt", "Kartenzahlung", "KAT-020");
    if (chance(0.7)) buche("KTO-008", tagIm(y, m, 6, 18), -eur(zw(14, 89)), "Baumarkt Werkbank", "Kartenzahlung", "KAT-020");
    if (chance(0.3)) buche("KTO-008", tagIm(y, m, 8, 15), -eur(zw(39, 119, 1) - 0.01), "Modehaus Brenner", "Kartenzahlung", "KAT-017");
    if (chance(0.3)) buche("KTO-008", tagIm(y, m, 4, 20), -eur(zw(24, 149)), "Fotofachhandel Linse", "Zubehoer", "KAT-008");
    for (let i = 0; i < 3; i++) buche("KTO-008", tagIm(y, m, 3 + i * 8, 5), -eur(zw(4.2, 9.8)), "Asia Imbiss Bambus", "Mittagstisch", "KAT-021");

    // --- Gemeinschaftsgiro (KTO-001): feste Zahlungen
    buche("KTO-001", amTag(y, m, 5), eur(proMonat(KINDERGELD, erster)), "Familienkasse Niedersachsen", "Kindergeld Emma und Noah KG-115FK4471", "KAT-002");
    if (monat === "2022-07") buche("KTO-001", amTag(y, m, 20), eur(200), "Familienkasse Niedersachsen", "Kinderbonus 2022", "KAT-002");
    buche("KTO-001", amTag(y, m, 3), -DAR001_RATE, "Hannoversche Bank", "Annuitaet Wohnungsdarlehen 4471-220", "KAT-013", { immobilie_id: "IMM-001", mandatsreferenz: "HB-DAR-4471220" });
    buche("KTO-001", amTag(y, m, 4), -eur(proMonat(HAUSGELD, erster)), "Hausverwaltung Lindenhof", `Hausgeld ${monat} WE 12`, "KAT-003", { immobilie_id: "IMM-001" });
    buche("KTO-001", amTag(y, m, 15), -eur(proMonat(STROM, erster)), "Stadtwerke Leinetal", "Abschlag Strom Vertrag 3310-88", "KAT-003", { mandatsreferenz: "SW-3310-88" });
    buche("KTO-001", amTag(y, m, 20), -eur(proMonat(INTERNET, erster)), "Netzwerk Telekom", "Glasfaser Kundennr 66120", "KAT-016", { mandatsreferenz: "NT-66120" });
    const ticket = monat >= "2023-05" ? "Deutschlandticket 2 Personen" : monat >= "2022-06" && monat <= "2022-08" ? "9-Euro-Ticket 2 Personen" : "Monatskarte Lena";
    buche("KTO-001", amTag(y, m, 10), -eur(proMonat(TICKETS, erster)), "Verkehrsverbund Leine", ticket, "KAT-005", { mandatsreferenz: "VL-ABO-2210" });
    if (monat <= "2025-07") buche("KTO-001", amTag(y, m, 9), -eur(proMonat(KITA, erster)), "Kita Sonnengruppe", monat <= "2023-07" ? "Verpflegung Emma und Noah" : "Verpflegung Noah", "KAT-006", { mandatsreferenz: "KS-2019-077" });
    if (monat >= "2023-08") buche("KTO-001", amTag(y, m, 9), -eur(proMonat(SCHULE, erster)), "Grundschule Nord Foerderverein", monat >= "2025-08" ? "Mittagessen und Hort Emma und Noah" : "Mittagessen und Hort Emma", "KAT-006", { mandatsreferenz: "GN-HORT-311" });
    if (monat >= "2024-09") buche("KTO-001", amTag(y, m, 5), -eur(monat >= "2025-09" ? 66 : 62), "Musikschule am Park", "Gitarrenunterricht Emma", "KAT-006", { fuer_person_id: "PER-003", mandatsreferenz: "MP-4410" });
    buche("KTO-001", amTag(y, m, 1), -eur(proMonat(ZAHNZUSATZ, erster)), "MusterversicherungG", "Zahnzusatz Familie ZZ-7781", "KAT-007", { mandatsreferenz: "MG-ZZ7781" });
    buche("KTO-001", amTag(y, m, 20), -eur(monat >= "2024-01" ? 20 : 15), "Kinderhilfe Nord e.V.", "Foerderbeitrag", "KAT-023", { mandatsreferenz: "KH-2209" });
    buche("KTO-001", ultimo, -eur(proMonat(KONTOFUEHRUNG, erster)), "Girobank Nord", "Kontofuehrungsentgelt", "KAT-011");
    if (monat >= "2024-04") buche("KTO-001", amTag(y, m, 15), -DAR002_RATE, "Kreditbank Mobil", "Rate Autokredit 7720-14", "KAT-013", { mandatsreferenz: "KM-772014" });
    umbuchung(amTag(y, m, 15), "KTO-001", "KTO-004", eur(proMonat(ETF_RATE, erster)), "ETF-Sparplan MSCI World");
    umbuchung(amTag(y, m, 2), "KTO-001", "KTO-002", eur(proMonat(TAGESGELD_RATE, erster)), "Dauerauftrag Ruecklage");
    umbuchung(amTag(y, m, 2), "KTO-001", "KTO-005", eur(50), "Sparen Emma und Noah");
    if ([2, 5, 8, 11].includes(m)) {
      buche("KTO-001", amTag(y, m, 15), -eur(55.08), "Beitragsservice Rundfunk", "Rundfunkbeitrag Quartal", "KAT-016", { mandatsreferenz: "BS-448812" });
      buche("KTO-001", amTag(y, m, 15), -eur(proMonat(GRUNDSTEUER, erster)), "Stadtkasse Hannover", "Grundsteuer B Kassenzeichen 1203-4471", "KAT-003", { immobilie_id: "IMM-001" });
    }

    // --- Jahreszahlungen
    if (m === 1) buche("KTO-001", amTag(y, m, 10), -eur(proJahr(KFZ_VERSICHERUNG, erster)), "MusterversicherungB", `Kfz-Versicherung ${y} H-LS ${y >= 2024 ? "412" : "387"}`, "KAT-007", { mandatsreferenz: "MB-KFZ-412" });
    if (m === 1) buche("KTO-001", amTag(y, m, 18), -eur(y >= 2025 ? 98 : 94), "Autoclub Nord", `Mitgliedschaft ${y}`, "KAT-005", { mandatsreferenz: "AC-55310" });
    if ((m === 5 && y <= 2023) || (m === 3 && y >= 2024)) buche("KTO-001", amTag(y, m, 21), -eur(proJahr(KFZ_STEUER, erster)), "Hauptzollamt Hannover", `Kfz-Steuer H-LS ${y >= 2024 ? "412" : "387"}`, "KAT-005", { mandatsreferenz: "HZA-KFZ-STEUER" });
    if (m === 2) buche("KTO-001", amTag(y, m, 15), -eur(proJahr(SPORTVEREIN, erster)), "Sportverein Linden", `Jahresbeitrag ${y} Emma und Noah`, "KAT-006", { mandatsreferenz: "SVL-0412" });
    if (m === 3) buche("KTO-001", amTag(y, m, 1), -eur(proJahr(RECHTSSCHUTZ, erster)), "MusterversicherungD", "Rechtsschutz Familie RS-30019", "KAT-007", { mandatsreferenz: "MD-RS30019" });
    if (m === 3) buche("KTO-001", amTag(y, m, 20), -eur(y >= 2025 ? 125 : 110), "Lohnsteuerhilfe Nord e.V.", `Mitgliedsbeitrag ${y}`, "KAT-011");
    if (m === 4) buche("KTO-001", amTag(y, m, 1), -eur(proJahr(HAUSRAT, erster)), "MusterversicherungD", "Hausrat HR-30020", "KAT-007", { mandatsreferenz: "MD-HR30020" });
    if (m === 9) buche("KTO-001", amTag(y, m, 1), -eur(148.8), "MusterversicherungD", "Kinderunfall KU-30021", "KAT-007", { mandatsreferenz: "MD-KU30021" });
    if (m === 10) buche("KTO-001", amTag(y, m, 1), -eur(proJahr(HAFTPFLICHT, erster)), "MusterversicherungD", "Privathaftpflicht PH-30018", "KAT-007", { mandatsreferenz: "MD-PH30018" });

    // --- Jahresabrechnungen und Erstattungen
    const strom = { 2022: -146.2, 2023: -312.8, 2024: 188.4, 2025: 96.3, 2026: -54.1 }[y];
    if (m === 2) buche("KTO-001", amTag(y, m, 24), eur(strom), "Stadtwerke Leinetal", `Jahresabrechnung Strom ${y - 1}`, "KAT-003");
    const hausgeld = { 2022: 122.5, 2023: -284.6, 2024: -96.1, 2025: 64.3 }[y];
    if (m === 6 && hausgeld) buche("KTO-001", amTag(y, m, 12), eur(hausgeld), "Hausverwaltung Lindenhof", `Hausgeldabrechnung ${y - 1} WE 12`, "KAT-003", { immobilie_id: "IMM-001" });
    const steuer = { "2022-08": 1236, "2023-07": 1584, "2024-09": 1128, "2025-08": 1862 }[monat];
    if (steuer) buche("KTO-001", amTag(y, m, 18), eur(steuer), "Finanzamt Hannover-Nord", `Einkommensteuer ${y - 1} Erstattung`, "KAT-015");

    // --- Alltag (Gemeinschaftsgiro, Girocard)
    let samstag = iso(y, m, 1);
    while (wochentag(samstag) !== 6) samstag = plusTage(samstag, 1);
    for (let s = samstag; s.slice(0, 7) === monat; s = plusTage(s, 7)) {
      const advent = m === 12 && s.slice(8) >= "15" ? 1.35 : 1;
      buche("KTO-001", s, -eur(zw(92, 158) * lebensmittel * advent), wahl(["MusterladenA", "MusterladenB Hannover List", "MusterladenC Nord"]), "Kartenzahlung Wocheneinkauf", "KAT-004");
      buche("KTO-001", s, -eur(zw(7.2, 15.8) * lebensmittel), "Baeckerei Sonnenkorn", "Kartenzahlung", "KAT-004");
      for (let k = 0; k < 2; k++) {
        const d = plusTage(s, -2 - k * 2);
        if (d.slice(0, 7) === monat) buche("KTO-001", d, -eur(zw(9.5, 42) * lebensmittel), wahl(["MusterladenA", "MusterladenC Nord"]), "Kartenzahlung", "KAT-004");
      }
    }
    for (let k = 0; k < 2; k++) buche("KTO-001", tagIm(y, m, 6 + k * 13, 4), -eur(zw(18, 54)), "Drogerie Sonnenschein", "Kartenzahlung", "KAT-020");
    buche("KTO-001", tagIm(y, m, 2, 3), -eur(wahl([100, 150, 150, 200])), "Bargeldauszahlung Automat", "Auszahlung Geldautomat", "KAT-018");
    buche("KTO-001", tagIm(y, m, 16, 4), -eur(wahl([100, 100, 150])), "Bargeldauszahlung Automat", "Auszahlung Geldautomat", "KAT-018");
    const tankzahl = m === 7 || m === 8 ? 2 : 3;
    for (let k = 0; k < tankzahl; k++) buche("KTO-001", tagIm(y, m, 3 + k * 9, 5), -eur(zw(48, 82) * tanken), wahl(["Tankstelle Nordring", "Tankhof am Kanal"]), "Kartenzahlung Kraftstoff", "KAT-005");
    if (chance(0.55)) buche("KTO-001", tagIm(y, m, 5, 20), -eur(zw(5.5, 34)), "Apotheke am Markt", "Kartenzahlung", "KAT-010");
    if (m === 3 || m === 9) buche("KTO-001", tagIm(y, m, 14, 8), -eur(zw(38, 96)), "Zahnarztpraxis Mitte", "Rechnung Prophylaxe", "KAT-010");
    for (let k = 0; k < 2; k++) buche("KTO-001", tagIm(y, m, 7 + k * 12, 5), -eur(zw(32, 79)), wahl(["Pizzeria Da Lino", "Pizzeria Da Lino", "Lieferdienst Schnellteller"]), "Kartenzahlung", "KAT-021");
    const kleider = m === 3 || m === 9 ? 2 : chance(0.45) ? 1 : 0;
    for (let k = 0; k < kleider; k++) buche("KTO-001", tagIm(y, m, 8, 16), -eur(zw(35, 145) - 0.05), wahl(["Zwergenland Kindermode", "Zwergenland Kindermode", "Schuhhaus Wiese"]), "Kartenzahlung", "KAT-017");
    if (chance(0.7)) buche("KTO-001", tagIm(y, m, 10, 15), -eur(zw(16, 68)), wahl(["Tierpark Leinetal", "Kino Lichtspiele", "Schwimmbad Wellenreich"]), "Kartenzahlung Eintritt", "KAT-008");

    // --- Kreditkarte (KTO-003)
    buche("KTO-003", amTag(y, m, 4), -eur(proMonat(FILMSTROM, erster)), "Filmstrom Plus", "Abo Familie", "KAT-016");
    buche("KTO-003", amTag(y, m, 18), -eur(proMonat(KLANGWELLE, erster)), "Klangwelle Musik", "Familienabo", "KAT-016");
    const versand = m === 11 || m === 12 ? 5 : 2 + Math.floor(rnd() * 2);
    for (let k = 0; k < versand; k++) {
      const geschenk = (m === 12 && k < 4) || (m === 11 && k < 2);
      buche("KTO-003", tagIm(y, m, 2, 25), -eur(geschenk ? zw(24, 139) : zw(12, 84)), "Versandhaus Nordlicht", geschenk ? "Bestellung Geschenke" : "Bestellung", geschenk ? "KAT-023" : "KAT-020");
    }
    if ([3, 5, 10].includes(m) || (m === 12 && y % 2 === 0)) buche("KTO-003", tagIm(y, m, 6, 10), -eur(zw(89, 236)), "Fernbahn Reisen", "Fahrkarten Besuch Grosseltern", "KAT-005");

    // --- Kinder-Sparkonto (KTO-005): Geldgeschenke der Grosseltern
    if (m === 7) buche("KTO-005", amTag(y, m, 14), eur(50), "Grosseltern Brandt", "Geburtstag Emma", "KAT-019");
    if (m === 9) buche("KTO-005", amTag(y, m, 21), eur(50), "Grosseltern Brandt", "Geburtstag Noah", "KAT-019");
    if (m === 12) buche("KTO-005", amTag(y, m, 18), eur(200), "Grosseltern Brandt", "Weihnachten Emma und Noah", "KAT-019");
    if (m === 12) plan.push({ datum: bankTagVorher(iso(y, 12, 30)), art: "kinderzins" });

    // --- kontostandsabhaengig: Kartenabrechnung, Tagesgeldzins, Ueberschuss
    plan.push({ datum: iso(y, m, 22), art: "kartenabrechnung", zahltag: bankTagVorher(iso(y, m, 28)) });
    plan.push({ datum: ultimo, art: "monatsende" });
    if (m % 3 === 0) plan.push({ datum: ultimo, art: "quartal" });
  }

  // --- Geburtstage und Feste
  for (const y of [2022, 2023, 2024, 2025]) {
    buche("KTO-001", bankTag(iso(y, 7, 9)), -eur(zw(64, 128)), "Spielwaren Hoffmann", "Geburtstag Emma", "KAT-023", { fuer_person_id: "PER-003" });
    buche("KTO-001", bankTag(iso(y, 9, 16)), -eur(zw(58, 119)), "Spielwaren Hoffmann", "Geburtstag Noah", "KAT-023", { fuer_person_id: "PER-004" });
    buche("KTO-001", bankTag(iso(y, 12, 12)), -eur(zw(96, 184)), "Spielwaren Hoffmann", "Weihnachtsgeschenke", "KAT-023");
    buche("KTO-001", bankTag(iso(y, 12, 15)), -eur(100), "Kinderhilfe Nord e.V.", "Weihnachtsspende", "KAT-023");
    buche("KTO-003", iso(y, 12, 9), -eur(zw(28, 46)), "Weihnachtsmarkt Altstadt", "Kartenzahlung", "KAT-021", { agent: true });
  }
  for (const y of [2023, 2025]) buche("KTO-001", bankTag(iso(y, 2, 14)), -eur(zw(184, 236)), "Optik Klarblick", "Brille Lena Eigenanteil", "KAT-010");
  buche("KTO-001", "2024-06-11", -eur(312), "Optik Klarblick", "Brille Martin", "KAT-010");
  buche("KTO-001", "2025-03-27", -eur(186.4), "Physiopraxis Bewegung", "Zuzahlung 2 Rezepte", "KAT-010");

  // --- Urlaube: Anzahlung, Rest, Ausgaben vor Ort (Kreditkarte), Entnahme aus der Ruecklage
  const URLAUBE = [
    { jahr: 2022, ort: "Ferienwohnung Moewe", anz: 400, rest: 1150, von: "2022-07-23", tage: 12, land: "Ostsee" },
    { jahr: 2023, ort: "Gasthof Alpenblick", anz: 600, rest: 1680, von: "2023-07-29", tage: 14, land: "Tirol" },
    { jahr: 2024, ort: "Ferienhaus Strandlust", anz: 700, rest: 1840, von: "2024-07-20", tage: 14, land: "Daenemark" },
    { jahr: 2025, ort: "Residence Lago Blu", anz: 750, rest: 2150, von: "2025-08-02", tage: 14, land: "Gardasee" },
    { jahr: 2026, ort: "Ferienhof Heidekamp", anz: 650, rest: 1720, von: "2026-07-25", tage: 12, land: "Lueneburger Heide" },
  ];
  for (const u of URLAUBE) {
    buche("KTO-001", bankTag(`${u.jahr}-02-0${3 + (u.jahr % 4)}`), -eur(u.anz), u.ort, `Anzahlung Buchung ${u.jahr}`, "KAT-022", { agent: true });
    const rest = bankTag(plusTage(u.von, -35));
    buche("KTO-001", rest, -eur(u.rest), u.ort, `Restzahlung Buchung ${u.jahr}`, "KAT-022", { agent: true });
    umbuchung(bankTag(plusTage(rest, -3)), "KTO-002", "KTO-001", eur(Math.ceil((u.rest + 600) / 500) * 500), `Urlaub ${u.jahr}`);
    for (let t = 0; t < u.tage; t += 2) {
      buche("KTO-003", plusTage(u.von, t), -eur(zw(38, 112)), `Restaurant ${u.land}`, "Kartenzahlung Urlaub", "KAT-022", { agent: true });
      if (t % 4 === 0) buche("KTO-003", plusTage(u.von, t + 1), -eur(zw(45, 128)), `Supermarkt ${u.land}`, "Kartenzahlung Urlaub", "KAT-022", { agent: true });
      if (t % 6 === 2) buche("KTO-003", plusTage(u.von, t), -eur(zw(24, 86)), `Ausflug ${u.land}`, "Eintritt Urlaub", "KAT-022", { agent: true });
    }
    buche("KTO-001", u.von, -eur(zw(62, 88)), "Tankstelle Nordring", "Kartenzahlung Kraftstoff Anreise", "KAT-005");
  }
  for (const [datum, betrag, ort] of [["2022-10-17", 486, "Harzhotel Tannenblick"], ["2023-10-23", 538, "Ferienpark Nordsee"], ["2024-10-14", 612, "Ferienpark Nordsee"], ["2025-10-20", 574, "Harzhotel Tannenblick"]]) {
    buche("KTO-003", datum, -eur(betrag), ort, "Kurzurlaub Herbstferien", "KAT-022", { agent: true });
  }

  // --- Groessere Anschaffungen
  const ANSCHAFFUNGEN = [
    ["2022-03-18", "KTO-001", 749, "Elektromarkt Funke", "Waschmaschine", "KAT-020"],
    ["2022-11-25", "KTO-003", 899, "Elektromarkt Funke", "Laptop", "KAT-011"],
    ["2023-04-14", "KTO-001", 389, "Fahrradladen Speiche", "Kinderfahrrad Emma", "KAT-006"],
    ["2023-09-22", "KTO-001", 1890, "Moebelhaus Eiche", "Sofa Wohnzimmer", "KAT-020"],
    ["2024-05-17", "KTO-001", 1150, "Moebelhaus Eiche", "Kinderzimmer Noah", "KAT-020"],
    ["2025-02-07", "KTO-001", 620, "Elektromarkt Funke", "Geschirrspueler", "KAT-020"],
    ["2025-06-13", "KTO-001", 2390, "Fahrradladen Speiche", "E-Bike Lena", "KAT-008"],
    ["2026-03-20", "KTO-003", 799, "Elektromarkt Funke", "Fernseher", "KAT-011"],
  ];
  for (const [datum, konto, betrag, gp, zweck, kat] of ANSCHAFFUNGEN) buche(konto, datum, -eur(betrag), gp, zweck, kat, { agent: true });
  buche("KTO-001", "2025-10-09", -eur(1148), "Zahnarztpraxis Mitte", "Zahnersatz Lena", "KAT-010");
  buche("KTO-001", "2025-11-14", eur(806), "MusterversicherungG", "Erstattung Zahnersatz ZZ-7781", "KAT-010");
  for (const [datum, betrag, zweck] of [["2022-04-26", 318, "Inspektion"], ["2023-05-11", 466, "Inspektion"], ["2023-10-12", 520, "Winterreifen mit Montage"], ["2024-09-24", 289, "Inspektion"], ["2025-04-15", 478, "Sommerreifen mit Montage"], ["2025-09-30", 412, "Inspektion"]]) {
    buche("KTO-001", datum, -eur(betrag), "Autohaus Becker", zweck, "KAT-005");
  }
  buche("KTO-001", "2023-05-16", -eur(138.5), "Pruefstelle Nord", "Hauptuntersuchung", "KAT-005");
  // Autokauf Maerz 2024: Anzahlung aus der Ruecklage, Rest ueber den Autokredit
  umbuchung("2024-03-11", "KTO-002", "KTO-001", eur(6500), "Anzahlung Auto");
  buche("KTO-001", "2024-03-14", -eur(6500), "Autohaus Becker", "Anzahlung Kombi abzgl. Inzahlungnahme Altwagen", "KAT-005");
  buche("KTO-001", "2024-03-19", -eur(89.9), "Autohaus Becker", "Zulassung und Kennzeichen", "KAT-005");
  // Einbaukueche 2024 (Modernisierung der Wohnung, aus der Ruecklage)
  umbuchung("2024-08-05", "KTO-002", "KTO-001", eur(2000), "Anzahlung Kueche");
  buche("KTO-001", "2024-08-07", -eur(2000), "Kuechenstudio Leinebogen", "Anzahlung Einbaukueche", "KAT-024", { immobilie_id: "IMM-001", agent: true });
  umbuchung("2024-10-21", "KTO-002", "KTO-001", eur(6000), "Restzahlung Kueche");
  buche("KTO-001", "2024-10-23", -eur(5840), "Kuechenstudio Leinebogen", "Schlussrechnung Einbaukueche", "KAT-024", { immobilie_id: "IMM-001", agent: true });
  umbuchung("2023-09-20", "KTO-002", "KTO-001", eur(2000), "Entnahme Sofa");
  umbuchung("2025-06-11", "KTO-002", "KTO-001", eur(2500), "Entnahme E-Bike");
  // Festgeld (KTO-009): ein Jahr, danach zurueck in die Ruecklage
  umbuchung("2023-06-01", "KTO-002", "KTO-009", eur(10000), "Anlage Festgeld 12 Monate");
  buche("KTO-009", "2024-06-03", eur(325), "Festgeldbank Nord", "Zinsen Festgeld 3,25 Prozent", "KAT-014");
  umbuchung("2024-06-03", "KTO-009", "KTO-002", eur(10325), "Rueckzahlung Festgeld");

  // --- Juni 2026: offene und vorgeschlagene Buchungen fuer den Pruefweg
  buche("KTO-001", "2026-06-20", -eur(12.8), "Baeckerei Krume", "Fruehstueck Wochenende", null, { offen: true });
  buche("KTO-003", "2026-06-24", -eur(34.9), "Sammelzahlung Onlinemarkt", "Bestellung 88211", null, { offen: true });
  buche("KTO-001", "2026-06-19", -eur(46.8), "Gartencenter Gruenhof", "Kartenzahlung Balkonpflanzen", "KAT-020", { vorgeschlagen: true });
  buche("KTO-001", "2026-06-25", -eur(23.4), "Schreibwaren Mueller", "Kartenzahlung Schulbedarf", "KAT-006", { vorgeschlagen: true });

  // --- kontostandsabhaengige Schritte Tag fuer Tag
  const ERST = { "KTO-001": eur(3200), "KTO-002": eur(12000), "KTO-003": eur(-420), "KTO-005": eur(1850), "KTO-007": eur(2900), "KTO-008": eur(2200), "KTO-009": 0 };
  const stand = { ...ERST };
  const jeTag = new Map();
  for (const b of roh) jeTag.set(b.buchungsdatum, [...(jeTag.get(b.buchungsdatum) ?? []), b]);
  const planJeTag = new Map();
  for (const p of plan) planJeTag.set(p.datum, [...(planJeTag.get(p.datum) ?? []), p]);
  const abrechnung = new Map();
  const minimum = {};
  const verbuche = (ab) => { for (const b of roh.slice(ab)) stand[b.konto_id] = (stand[b.konto_id] ?? 0) + b.cents; };
  for (let tag = START; tag <= ENDE; tag = plusTage(tag, 1)) {
    for (const b of jeTag.get(tag) ?? []) stand[b.konto_id] = (stand[b.konto_id] ?? 0) + b.cents;
    let ab = roh.length;
    for (const p of planJeTag.get(tag) ?? []) {
      if (p.art === "kartenabrechnung") abrechnung.set(p.zahltag, -stand["KTO-003"]);
      if (p.art === "kinderzins") {
        const satz = tag < "2023-01-01" ? 0.001 : tag < "2025-01-01" ? 0.01 : 0.0075;
        buche("KTO-005", tag, Math.round(stand["KTO-005"] * satz), "Sparbank Linden", `Zinsen ${tag.slice(0, 4)}`, "KAT-014");
      }
      if (p.art === "monatsende") {
        const zins = Math.round((stand["KTO-002"] * proMonat(TAGESGELD_ZINS, tag)) / 100 / 12);
        if (zins > 0) buche("KTO-002", tag, zins, "Direktbank Plus", `Zinsgutschrift ${tag.slice(5, 7)}/${tag.slice(0, 4)}`, "KAT-014");
      }
    }
    if (abrechnung.has(tag)) {
      umbuchung(tag, "KTO-001", "KTO-003", abrechnung.get(tag), `Kartenabrechnung ${tag.slice(0, 7)}`);
      abrechnung.delete(tag);
    }
    verbuche(ab);
    ab = roh.length;
    for (const p of planJeTag.get(tag) ?? []) {
      if (p.art === "monatsende" && stand["KTO-001"] > eur(6500)) {
        umbuchung(tag, "KTO-001", "KTO-002", Math.floor((stand["KTO-001"] - eur(4500)) / eur(500)) * eur(500), "Sparen Ueberschuss");
      }
      if (p.art === "quartal") {
        for (const [konto, wer] of [["KTO-007", "Lena"], ["KTO-008", "Martin"]]) {
          if (stand[konto] > eur(6000)) umbuchung(tag, konto, "KTO-002", Math.floor((stand[konto] - eur(4000)) / eur(500)) * eur(500), `Sparen ${wer}`, { gegenNach: `${wer} Schneider` });
        }
      }
    }
    verbuche(ab);
    for (const [konto, wert] of Object.entries(stand)) {
      if (konto !== "KTO-003" && (minimum[konto] === undefined || wert < minimum[konto].wert)) minimum[konto] = { wert, tag };
    }
  }

  return fertigstellen(roh, { ERST, minimum });
}

// ------------------------------------------------------------------ Bestand zusammensetzen

function fertigstellen(roh, { ERST, minimum }) {
  const sortiert = roh.map((b, i) => ({ ...b, i }));
  sortiert.sort((a, b) => a.buchungsdatum.localeCompare(b.buchungsdatum) || a.konto_id.localeCompare(b.konto_id) || a.i - b.i);
  const idVon = (n) => `TXN-00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
  const transaktionen = [];
  const paare = new Map();
  const zaehler = new Map();
  for (const [n, b] of sortiert.entries()) {
    const slug = normalizeLoose(b.gegenpartei).replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
    const datei = `data/demo/inbox/demo-${b.konto_id.toLowerCase()}-${b.buchungsdatum.slice(0, 7)}.csv`;
    zaehler.set(datei, (zaehler.get(datei) ?? 0) + 1);
    const tx = {
      transaktion_id: idVon(n + 1),
      dedupe_hash: `demo-${b.buchungsdatum}-${b.konto_id.toLowerCase()}-${slug}-${zaehler.get(datei)}`,
      rohquelle: datei,
      konto_id: b.konto_id,
      buchungsdatum: b.buchungsdatum,
      betrag: dez(b.cents),
      gegenpartei: b.gegenpartei,
      verwendungszweck: b.verwendungszweck,
      kategorisierung_status: "bestaetigt",
      ist_transfer: b.paar !== undefined,
    };
    if (b.mandatsreferenz) tx.mandatsreferenz = b.mandatsreferenz;
    const auto = b.buchungsdatum >= "2025-01-01";
    if (b.offen) {
      tx.kategorisierung_status = "offen";
    } else if (b.paar !== undefined) {
      Object.assign(tx, { kategorie_id: "KAT-009", kategorie_herkunft: "manuell", bestaetigt_durch: "mensch" });
    } else {
      const r = categorize(tx, REGELN);
      if (r.conflict) throw new Error(`Regelkonflikt: ${tx.gegenpartei}`);
      if (r.kategorie_id && r.kategorie_id !== b.kategorie_id) throw new Error(`${r.matched_regeln} ergibt ${r.kategorie_id} statt ${b.kategorie_id}: ${tx.gegenpartei}`);
      if (r.kategorie_id && (b.agent || b.vorgeschlagen)) throw new Error(`Agentenbuchung mit Regel: ${tx.gegenpartei}`);
      if (r.kategorie_id) {
        Object.assign(tx, { kategorie_id: b.kategorie_id, kategorie_herkunft: "regel", matched_regeln: r.matched_regeln, bestaetigt_durch: auto ? "auto" : "mensch" });
      } else if (b.vorgeschlagen) {
        Object.assign(tx, { kategorisierung_status: "vorgeschlagen", kategorie_id: b.kategorie_id, kategorie_herkunft: "agent" });
      } else if (b.agent) {
        Object.assign(tx, { kategorie_id: b.kategorie_id, kategorie_herkunft: "agent", bestaetigt_durch: auto ? "auto" : "mensch" });
      } else {
        Object.assign(tx, { kategorie_id: b.kategorie_id, kategorie_herkunft: "manuell", bestaetigt_durch: "mensch" });
      }
      if (b.fuer_person_id) {
        const ausRegel = r.matched_regeln.some((id) => REGELN.find((x) => x.regel_id === id)?.fuer_person_id === b.fuer_person_id);
        Object.assign(tx, { fuer_person_id: b.fuer_person_id, fuer_person_herkunft: ausRegel ? "regel" : "manuell" });
      }
    }
    if (b.immobilie_id) tx.immobilie_id = b.immobilie_id;
    if (b.paar !== undefined) paare.set(b.paar, { ...(paare.get(b.paar) ?? {}), [b.seite]: tx });
    transaktionen.push(tx);
  }

  const transfers = [];
  const paarListe = [...paare.values()].sort((a, b) => a.abgang.transaktion_id.localeCompare(b.abgang.transaktion_id));
  for (const [i, paar] of paarListe.entries()) {
    const transfer_id = `TRF-10000000-0000-4000-8000-${(i + 1).toString(16).padStart(12, "0")}`;
    paar.abgang.transfer_id = transfer_id;
    paar.zugang.transfer_id = transfer_id;
    transfers.push({ transfer_id, betrag: paar.zugang.betrag, typ: "intern", abgang_transaktion_id: paar.abgang.transaktion_id, zugang_transaktion_id: paar.zugang.transaktion_id });
  }

  const regelzahlungen = regelzahlungenListe();
  const match = matchRegelzahlungen(transaktionen, regelzahlungen);

  const REIHENFOLGE = ["transaktion_id", "dedupe_hash", "rohquelle", "konto_id", "buchungsdatum", "betrag", "gegenpartei", "verwendungszweck", "mandatsreferenz", "kategorisierung_status", "ist_transfer", "kategorie_id", "kategorie_herkunft", "matched_regeln", "bestaetigt_durch", "regelzahlung_id", "immobilie_id", "fuer_person_id", "fuer_person_herkunft", "transfer_id"];
  const geordnet = transaktionen.map((tx) => Object.fromEntries(REIHENFOLGE.filter((k) => tx[k] !== undefined).map((k) => [k, tx[k]])));

  return {
    dateien: {
      "personen.json": PERSONEN,
      "konten.json": KONTEN,
      "kategorien.json": KATEGORIEN,
      "kategorisierungsregeln.json": REGELN,
      "regelzahlungen.json": regelzahlungen,
      "darlehen.json": darlehenListe(),
      "immobilien.json": IMMOBILIEN,
      "vermoegenswerte.json": VERMOEGENSWERTE,
      "vorsorge.json": VORSORGE,
      "fristen.json": FRISTEN,
      "szenarien.json": SZENARIEN,
      "farben.json": { vorsorge: Object.fromEntries(VORSORGE.map((v, i) => [v.vorsorge_id, i % 15])) },
      "logos.json": [],
      "transfers.json": transfers,
      "transaktionen.jsonl": geordnet,
      "zeitwerte.jsonl": zeitwerteListe(geordnet, ERST),
      "agent_log.jsonl": agentLog(geordnet, match),
    },
    bericht: { match, minimum },
  };
}

// ------------------------------------------------------------------ Regelzahlungen

const rz = (id, felder) => ({ regelzahlung_id: id, ...felder, status: "bestaetigt", erstellt_am: felder.erstellt_am ?? "2026-06-01", qualitaet: felder.qualitaet ?? "belegt" });
const monatlich = { rhythmus_einheit: "monat", rhythmus_intervall: 1 };
const jaehrlich = { rhythmus_einheit: "jahr", rhythmus_intervall: 1 };
const quartal = { rhythmus_einheit: "monat", rhythmus_intervall: 3 };

// Betrag und Betragsverlauf aus einer Stufenreihe: "bis" ist der Tag vor der naechsten Stufe.
function mitVerlauf(reihe, vorzeichen, bemerkungen = {}) {
  const betrag_verlauf = [];
  for (let i = 0; i < reihe.length - 1; i++) {
    const naechste = reihe[i + 1][0];
    const e = { bis: plusTage(naechste.length === 4 ? `${naechste}-01-01` : `${naechste}-01`, -1), betrag: dez(vorzeichen * eur(reihe[i][1])) };
    if (bemerkungen[naechste]) e.bemerkung = bemerkungen[naechste];
    betrag_verlauf.push(e);
  }
  return { betrag: dez(vorzeichen * eur(reihe.at(-1)[1])), ...(betrag_verlauf.length ? { betrag_verlauf } : {}) };
}
const ANPASSUNG = "Beitragsanpassung";
const PREIS = "Preiserhoehung";
const TARIF = "Tariferhoehung";

// Erster Termin je Regelzahlung: die Liste zeigt "gueltig ab" vom Anker an.
const ERSTER_TERMIN = {
  "RZ-001": "2022-01-28", "RZ-002": "2022-01-28", "RZ-003": "2022-01-05", "RZ-004": "2022-01-03", "RZ-005": "2022-01-04",
  "RZ-006": "2022-01-15", "RZ-007": "2022-01-20", "RZ-008": "2022-01-10", "RZ-010": "2022-01-01", "RZ-011": "2022-01-15",
  "RZ-012": "2022-01-15", "RZ-013": "2024-04-15", "RZ-014": "2022-01-01", "RZ-015": "2022-01-01", "RZ-016": "2022-01-01",
  "RZ-017": "2022-01-10", "RZ-019": "2022-04-01", "RZ-020": "2022-11-28", "RZ-021": "2022-11-28", "RZ-022": "2022-01-12",
  "RZ-023": "2022-01-15", "RZ-024": "2023-08-09", "RZ-025": "2022-02-15", "RZ-026": "2022-02-15", "RZ-027": "2022-01-04",
  "RZ-028": "2022-01-18", "RZ-029": "2022-01-08", "RZ-030": "2022-01-03", "RZ-031": "2022-02-15", "RZ-032": "2024-09-05",
  "RZ-033": "2022-01-01", "RZ-034": "2022-10-01", "RZ-035": "2022-03-01", "RZ-036": "2022-09-01", "RZ-037": "2022-01-15",
  "RZ-038": "2024-03-21", "RZ-039": "2022-01-18", "RZ-040": "2022-01-20", "RZ-041": "2022-01-31", "RZ-042": "2022-03-20",
  "RZ-043": "2022-01-15", "RZ-044": "2022-01-15", "RZ-045": "2022-01-15", "RZ-046": "2022-01-15", "RZ-047": "2022-01-15",
  "RZ-048": "2022-01-15",
};

function regelzahlungenListe() {
  return regelzahlungenRoh().map((r) => ({ ...r, anker_datum: ERSTER_TERMIN[r.regelzahlung_id] ?? r.anker_datum }));
}

function regelzahlungenRoh() {
  return [
    rz("RZ-001", { bezeichnung: "Gehalt Lena", ...mitVerlauf(GEHALT_LENA, 1, { "2023-01": TARIF, "2024-04": TARIF, "2025-04": TARIF, "2026-04": TARIF }), ...monatlich, anker_datum: "2026-06-28", aktiv_bis: "2042-07-31", konto_id: "KTO-007", kategorie_id: "KAT-001", quelle_hinweis: "Gehaltsabrechnung 04/2026", quelle_standdatum: "2026-04-30" }),
    rz("RZ-002", { bezeichnung: "Gehalt Martin", ...mitVerlauf(GEHALT_MARTIN, 1, { "2023-03": TARIF, "2024-03": "Tarifabschluss mit Sockelbetrag", "2025-04": TARIF, "2026-05": "Stufenaufstieg" }), ...monatlich, anker_datum: "2026-06-28", aktiv_bis: "2045-04-30", konto_id: "KTO-008", kategorie_id: "KAT-001", quelle_hinweis: "Bezuegemitteilung 05/2026", quelle_standdatum: "2026-05-29" }),
    rz("RZ-003", { bezeichnung: "Kindergeld", ...mitVerlauf(KINDERGELD, 1, { "2023-01": "250 je Kind", "2025-01": "255 je Kind", "2026-01": "259 je Kind" }), ...monatlich, anker_datum: "2026-07-05", konto_id: "KTO-001", kategorie_id: "KAT-002", quelle_hinweis: "Bescheid Familienkasse", quelle_standdatum: "2026-01-05" }),
    rz("RZ-004", { bezeichnung: "Wohnungsdarlehen Rate", betrag: dez(-DAR001_RATE), ...monatlich, anker_datum: "2026-07-03", konto_id: "KTO-001", kategorie_id: "KAT-013", darlehen_id: "DAR-001", quelle_hinweis: "Darlehensvertrag", quelle_standdatum: "2021-08-15" }),
    rz("RZ-005", { bezeichnung: "Hausgeld und Ruecklage", ...mitVerlauf(HAUSGELD, -1, { "2023-01": "Wirtschaftsplan 2023", "2024-01": "Wirtschaftsplan 2024", "2026-01": "Wirtschaftsplan 2026" }), ...monatlich, anker_datum: "2026-07-04", konto_id: "KTO-001", kategorie_id: "KAT-003", quelle_hinweis: "Wirtschaftsplan 2026", quelle_standdatum: "2025-12-10" }),
    rz("RZ-006", { bezeichnung: "Stromabschlag", ...mitVerlauf(STROM, -1, { "2023-02": "Energiekrise", "2024-03": "Abschlag nach Jahresabrechnung", "2025-03": "Abschlag nach Jahresabrechnung" }), ...monatlich, anker_datum: "2026-07-15", konto_id: "KTO-001", kategorie_id: "KAT-003", quelle_hinweis: "Abschlagsplan Stadtwerke", quelle_standdatum: "2026-02-24" }),
    rz("RZ-007", { bezeichnung: "Internet Glasfaser", ...mitVerlauf(INTERNET, -1, { "2024-07": "Tarifwechsel" }), ...monatlich, anker_datum: "2026-07-20", konto_id: "KTO-001", kategorie_id: "KAT-016", quelle_hinweis: "Vertrag Netzwerk Telekom" }),
    rz("RZ-008", { bezeichnung: "Fahrkarten Nahverkehr", ...mitVerlauf(TICKETS, -1, { "2022-06": "9-Euro-Ticket Juni bis August", "2022-09": "wieder Monatskarte", "2023-05": "Deutschlandticket fuer zwei", "2025-01": "Preis 58 Euro", "2026-01": "Preis 63 Euro" }), ...monatlich, anker_datum: "2026-07-10", konto_id: "KTO-001", kategorie_id: "KAT-005", quelle_hinweis: "Abo Verkehrsverbund" }),
    rz("RZ-009", { bezeichnung: "Kita-Verpflegung", ...mitVerlauf(KITA, -1, { "2023-08": "Emma kommt in die Schule", "2024-08": PREIS }), ...monatlich, anker_datum: "2022-01-09", aktiv_bis: "2025-07-31", konto_id: "KTO-001", kategorie_id: "KAT-006", quelle_hinweis: "Betreuungsvertrag Kita", erstellt_am: "2022-02-02" }),
    rz("RZ-010", { bezeichnung: "Zahnzusatz Familie", ...mitVerlauf(ZAHNZUSATZ, -1, { "2024-01": ANPASSUNG, "2026-01": ANPASSUNG }), ...monatlich, anker_datum: "2026-07-01", konto_id: "KTO-001", kategorie_id: "KAT-007", vorsorge_id: "VS-013" }),
    rz("RZ-011", { bezeichnung: "Lebensmittel Planwert", betrag: "-860.00", betrag_verlauf: [{ bis: "2022-12-31", betrag: "-720.00" }, { bis: "2023-12-31", betrag: "-790.00" }, { bis: "2024-12-31", betrag: "-820.00" }, { bis: "2025-12-31", betrag: "-840.00" }], ...monatlich, anker_datum: "2026-07-15", kategorie_id: "KAT-004", qualitaet: "geschaetzt", quelle_hinweis: "Durchschnitt der letzten zwoelf Monate", quelle_standdatum: "2026-06-01" }),
    rz("RZ-012", { bezeichnung: "ETF-Sparplan", ...mitVerlauf(ETF_RATE, -1, { "2023-07": "Sparrate erhoeht", "2025-01": "Sparrate erhoeht", "2026-01": "Sparrate erhoeht" }), ...monatlich, anker_datum: "2026-07-15", konto_id: "KTO-001", kategorie_id: "KAT-009", quelle_hinweis: "Sparplan Depot" }),
    rz("RZ-013", { bezeichnung: "Autokredit Rate", betrag: dez(-DAR002_RATE), ...monatlich, anker_datum: "2026-07-15", aktiv_bis: "2029-02-28", konto_id: "KTO-001", kategorie_id: "KAT-013", darlehen_id: "DAR-002", quelle_hinweis: "Kreditvertrag", quelle_standdatum: "2024-03-15" }),
    rz("RZ-014", { bezeichnung: "Riester-Beitrag Lena", betrag: "-162.00", ...monatlich, anker_datum: "2026-07-01", aktiv_bis: "2042-07-31", konto_id: "KTO-007", kategorie_id: "KAT-007", vorsorge_id: "VS-003" }),
    rz("RZ-015", { bezeichnung: "Private RV Martin", ...mitVerlauf(RV_MARTIN, -1, { "2023-12": "Dynamik angenommen" }), ...monatlich, anker_datum: "2026-07-01", aktiv_bis: "2045-04-30", konto_id: "KTO-008", kategorie_id: "KAT-007", vorsorge_id: "VS-004" }),
    rz("RZ-016", { bezeichnung: "Risiko-LV Martin", betrag: "-28.00", ...monatlich, anker_datum: "2026-07-01", aktiv_bis: "2041-12-31", konto_id: "KTO-008", kategorie_id: "KAT-007", vorsorge_id: "VS-005" }),
    rz("RZ-017", { bezeichnung: "Kfz-Versicherung (alt)", ...mitVerlauf(KFZ_VERSICHERUNG, -1, { "2023": ANPASSUNG, "2024": "Neues Auto, Vollkasko", "2025": ANPASSUNG, "2026": ANPASSUNG }), ...jaehrlich, anker_datum: "2026-01-10", aktiv_bis: "2026-12-31", konto_id: "KTO-001", kategorie_id: "KAT-007", vorsorge_id: "VS-007" }),
    rz("RZ-018", { bezeichnung: "Kfz-Versicherung (neu)", betrag: "-694.80", ...jaehrlich, anker_datum: "2027-01-01", konto_id: "KTO-001", kategorie_id: "KAT-007", vorsorge_id: "VS-008", erstellt_am: "2026-06-15" }),
    rz("RZ-019", { bezeichnung: "Hausratversicherung", ...mitVerlauf(HAUSRAT, -1, { "2024": ANPASSUNG, "2026": ANPASSUNG }), ...jaehrlich, anker_datum: "2026-04-01", konto_id: "KTO-001", kategorie_id: "KAT-007", vorsorge_id: "VS-009" }),
    rz("RZ-020", { bezeichnung: "Weihnachtsgeld Lena", ...mitVerlauf(WEIHNACHTSGELD_LENA, 1, { "2023": TARIF, "2024": TARIF, "2025": TARIF }), ...jaehrlich, anker_datum: "2025-11-28", aktiv_bis: "2041-12-31", konto_id: "KTO-007", kategorie_id: "KAT-001", quelle_hinweis: "Arbeitsvertrag" }),
    rz("RZ-021", { bezeichnung: "Jahressonderzahlung Martin", ...mitVerlauf(SONDERZAHLUNG_MARTIN, 1, { "2023": TARIF, "2024": TARIF, "2025": TARIF }), ...jaehrlich, anker_datum: "2025-11-28", aktiv_bis: "2044-12-31", konto_id: "KTO-008", kategorie_id: "KAT-001", quelle_hinweis: "Tarifvertrag" }),
    rz("RZ-022", { bezeichnung: "Mobilfunk Lena", ...mitVerlauf(HANDY_LENA, -1, { "2024-02": "Neuer Tarif" }), ...monatlich, anker_datum: "2026-07-12", konto_id: "KTO-007", kategorie_id: "KAT-016" }),
    rz("RZ-023", { bezeichnung: "Mobilfunk Martin", ...mitVerlauf(HANDY_MARTIN, -1, { "2024-09": "Neuer Tarif" }), ...monatlich, anker_datum: "2026-07-15", konto_id: "KTO-008", kategorie_id: "KAT-016" }),
    rz("RZ-024", { bezeichnung: "Schulessen und Hort", ...mitVerlauf(SCHULE, -1, { "2024-08": PREIS, "2025-08": "Noah kommt in die Schule" }), ...monatlich, anker_datum: "2026-07-09", konto_id: "KTO-001", kategorie_id: "KAT-006", quelle_hinweis: "Anmeldung Hort", erstellt_am: "2023-09-01" }),
    rz("RZ-025", { bezeichnung: "Rundfunkbeitrag", betrag: "-55.08", ...quartal, anker_datum: "2026-08-15", konto_id: "KTO-001", kategorie_id: "KAT-016" }),
    rz("RZ-026", { bezeichnung: "Grundsteuer", ...mitVerlauf(GRUNDSTEUER, -1, { "2025-01": "Neuer Bescheid nach der Grundsteuerreform" }), ...quartal, anker_datum: "2026-08-15", konto_id: "KTO-001", kategorie_id: "KAT-003", quelle_hinweis: "Grundsteuerbescheid 2025", quelle_standdatum: "2025-01-20" }),
    rz("RZ-027", { bezeichnung: "Streaming Filme", ...mitVerlauf(FILMSTROM, -1, { "2024-06": PREIS, "2025-10": PREIS }), ...monatlich, anker_datum: "2026-07-04", konto_id: "KTO-003", kategorie_id: "KAT-016" }),
    rz("RZ-028", { bezeichnung: "Streaming Musik", ...mitVerlauf(KLANGWELLE, -1, { "2023-08": PREIS, "2025-02": PREIS }), ...monatlich, anker_datum: "2026-07-18", konto_id: "KTO-003", kategorie_id: "KAT-016" }),
    rz("RZ-029", { bezeichnung: "Zeitung digital", ...mitVerlauf(ZEITUNG, -1, { "2025-01": PREIS }), ...monatlich, anker_datum: "2026-07-08", konto_id: "KTO-007", kategorie_id: "KAT-016" }),
    rz("RZ-030", { bezeichnung: "Fitnessstudio Martin", ...mitVerlauf(FITNESS, -1, { "2024-01": PREIS, "2026-01": PREIS }), ...monatlich, anker_datum: "2026-07-03", konto_id: "KTO-008", kategorie_id: "KAT-008" }),
    rz("RZ-031", { bezeichnung: "Sportverein Kinder", ...mitVerlauf(SPORTVEREIN, -1, { "2024": "Beitragserhoehung" }), ...jaehrlich, anker_datum: "2026-02-15", konto_id: "KTO-001", kategorie_id: "KAT-006" }),
    rz("RZ-032", { bezeichnung: "Gitarrenunterricht Emma", betrag: "-66.00", betrag_verlauf: [{ bis: "2025-08-31", betrag: "-62.00" }], ...monatlich, anker_datum: "2026-07-05", konto_id: "KTO-001", kategorie_id: "KAT-006", fuer_person_id: "PER-003", quelle_hinweis: "Unterrichtsvertrag", erstellt_am: "2024-10-02" }),
    rz("RZ-033", { bezeichnung: "BU-Versicherung Lena", ...mitVerlauf(BU_LENA, -1, { "2023-01": "Dynamik angenommen", "2026-01": "Dynamik angenommen" }), ...monatlich, anker_datum: "2026-07-01", aktiv_bis: "2042-07-31", konto_id: "KTO-007", kategorie_id: "KAT-007", vorsorge_id: "VS-010" }),
    rz("RZ-034", { bezeichnung: "Privathaftpflicht", ...mitVerlauf(HAFTPFLICHT, -1, { "2024": ANPASSUNG }), ...jaehrlich, anker_datum: "2025-10-01", konto_id: "KTO-001", kategorie_id: "KAT-007", vorsorge_id: "VS-011" }),
    rz("RZ-035", { bezeichnung: "Rechtsschutz", ...mitVerlauf(RECHTSSCHUTZ, -1, { "2025": ANPASSUNG }), ...jaehrlich, anker_datum: "2026-03-01", konto_id: "KTO-001", kategorie_id: "KAT-007", vorsorge_id: "VS-012" }),
    rz("RZ-036", { bezeichnung: "Kinderunfallversicherung", betrag: "-148.80", ...jaehrlich, anker_datum: "2025-09-01", konto_id: "KTO-001", kategorie_id: "KAT-007", vorsorge_id: "VS-014" }),
    rz("RZ-037", { bezeichnung: "Risiko-LV Lena", betrag: "-19.50", ...monatlich, anker_datum: "2026-07-15", aktiv_bis: "2041-12-31", konto_id: "KTO-007", kategorie_id: "KAT-007", vorsorge_id: "VS-015" }),
    rz("RZ-038", { bezeichnung: "Kfz-Steuer", betrag: "-146.00", ...jaehrlich, anker_datum: "2026-03-21", konto_id: "KTO-001", kategorie_id: "KAT-005", quelle_hinweis: "Steuerbescheid Hauptzollamt", erstellt_am: "2024-04-01" }),
    rz("RZ-039", { bezeichnung: "Autoclub", betrag: "-98.00", betrag_verlauf: [{ bis: "2024-12-31", betrag: "-94.00" }], ...jaehrlich, anker_datum: "2026-01-18", konto_id: "KTO-001", kategorie_id: "KAT-005" }),
    rz("RZ-040", { bezeichnung: "Spende Kinderhilfe", betrag: "-20.00", betrag_verlauf: [{ bis: "2023-12-31", betrag: "-15.00", bemerkung: "Foerderbeitrag erhoeht" }], ...monatlich, anker_datum: "2026-07-20", konto_id: "KTO-001", kategorie_id: "KAT-023" }),
    rz("RZ-041", { bezeichnung: "Kontofuehrung", ...mitVerlauf(KONTOFUEHRUNG, -1, { "2024-01": "Neues Kontomodell" }), ...monatlich, anker_datum: "2026-06-30", konto_id: "KTO-001", kategorie_id: "KAT-011" }),
    rz("RZ-042", { bezeichnung: "Lohnsteuerhilfeverein", betrag: "-125.00", betrag_verlauf: [{ bis: "2024-12-31", betrag: "-110.00" }], ...jaehrlich, anker_datum: "2026-03-20", konto_id: "KTO-001", kategorie_id: "KAT-011" }),
    rz("RZ-043", { bezeichnung: "Tanken Planwert", betrag: "-190.00", betrag_verlauf: [{ bis: "2022-12-31", betrag: "-230.00" }, { bis: "2023-12-31", betrag: "-205.00" }], ...monatlich, anker_datum: "2026-07-15", kategorie_id: "KAT-005", qualitaet: "geschaetzt", quelle_hinweis: "Durchschnitt der letzten zwoelf Monate" }),
    rz("RZ-044", { bezeichnung: "Haushalt und Drogerie Planwert", betrag: "-290.00", betrag_verlauf: [{ bis: "2025-05-31", betrag: "-260.00" }], ...monatlich, anker_datum: "2026-07-15", kategorie_id: "KAT-020", qualitaet: "geschaetzt", quelle_hinweis: "Durchschnitt der letzten zwoelf Monate" }),
    rz("RZ-045", { bezeichnung: "Bargeld Planwert", betrag: "-275.00", ...monatlich, anker_datum: "2026-07-15", kategorie_id: "KAT-018", qualitaet: "geschaetzt", quelle_hinweis: "Durchschnitt der letzten zwoelf Monate" }),
    rz("RZ-046", { bezeichnung: "Restaurant und Lieferdienst Planwert", betrag: "-160.00", ...monatlich, anker_datum: "2026-07-15", kategorie_id: "KAT-021", qualitaet: "geschaetzt", quelle_hinweis: "Durchschnitt der letzten zwoelf Monate" }),
    rz("RZ-047", { bezeichnung: "Freizeit Planwert", betrag: "-150.00", ...monatlich, anker_datum: "2026-07-15", kategorie_id: "KAT-008", qualitaet: "geschaetzt", quelle_hinweis: "Durchschnitt der letzten zwoelf Monate" }),
    rz("RZ-048", { bezeichnung: "Urlaubsbudget", betrag: "-350.00", ...monatlich, anker_datum: "2026-07-15", kategorie_id: "KAT-022", qualitaet: "geschaetzt", quelle_hinweis: "Sommer- und Herbsturlaub, auf Monate verteilt" }),
  ];
}

// ------------------------------------------------------------------ uebrige Stammdaten

function darlehenListe() {
  const plan1 = tilgungsplan(DAR001, DAR001_RATE, "2046-08-31");
  const plan2 = tilgungsplan(DAR002, DAR002_RATE, DAR002.laufzeit_bis);
  return [
    { darlehen_id: "DAR-001", bezeichnung: "Wohnungsdarlehen", status: "aktiv", ...DAR001, sollrate: dez(DAR001_RATE), rhythmus_einheit: "monat", rhythmus_intervall: 1, laufzeit_bis: "2046-08-31", restschuld_laufzeitende: dez(plan1.at(-1).rest), immobilie_id: "IMM-001", konto_id: "KTO-001", zinsbindung_bis: "2031-08-31", quelle_hinweis: "Demo-Darlehensauszug", quelle_standdatum: "2026-01-05" },
    { darlehen_id: "DAR-002", bezeichnung: "Autokredit", status: "aktiv", ...DAR002, sollrate: dez(DAR002_RATE), rhythmus_einheit: "monat", rhythmus_intervall: 1, restschuld_laufzeitende: dez(plan2.at(-1).rest), konto_id: "KTO-001", quelle_hinweis: "Demo-Kreditvertrag", quelle_standdatum: "2024-03-15" },
  ];
}

const HAELFTIG = [{ person_id: "PER-001", zaehler: 1, nenner: 2 }, { person_id: "PER-002", zaehler: 1, nenner: 2 }];

const IMMOBILIEN = [
  { immobilie_id: "IMM-001", bezeichnung: "Eigentumswohnung Hannover", eigentumsanteile: HAELFTIG, status: "aktiv", nutzung: "selbstgenutzt", wohnflaeche: "86.00", adresse: "Demoallee 12, 301xx Hannover", anschaffungsdatum: "2021-09-01", anschaffungskosten: "315000.00", quelle_hinweis: "Demo-Kaufvertrag", quelle_standdatum: "2021-08-15", bemerkung: "Einbaukueche 2024 als Modernisierung erfasst" },
];

const VERMOEGENSWERTE = [
  { vermoegenswert_id: "VMW-001", typ: "sonstiges", bezeichnung: "Familienauto (Kombi)", eigentumsanteile: HAELFTIG, status: "aktiv", quelle_hinweis: "Demo-Fahrzeugbewertung", quelle_standdatum: "2026-06-01", bemerkung: "Gekauft im Maerz 2024, finanziert ueber den Autokredit" },
  { vermoegenswert_id: "VMW-002", typ: "beteiligung", bezeichnung: "Genossenschaftsanteile Wohnen", eigentumsanteile: HAELFTIG, status: "aktiv", quelle_hinweis: "Demo-Mitgliedsbescheinigung", quelle_standdatum: "2026-06-01" },
  { vermoegenswert_id: "VMW-003", typ: "sonstiges", bezeichnung: "Fahrraeder und Haushaltsgeraete", eigentumsanteile: HAELFTIG, status: "aktiv", quelle_hinweis: "Demo-Hausrat-Schaetzung", quelle_standdatum: "2026-06-01" },
  { vermoegenswert_id: "VMW-004", typ: "sonstiges", bezeichnung: "Altes Familienauto", eigentumsanteile: HAELFTIG, status: "veraeussert", aktiv_bis: "2024-03-14", quelle_hinweis: "Inzahlungnahme beim Autokauf", quelle_standdatum: "2024-03-14" },
  { vermoegenswert_id: "VMW-005", typ: "edelmetall", bezeichnung: "Goldmuenzen (Erbstueck)", eigentumsanteile: [{ person_id: "PER-001", zaehler: 1, nenner: 1 }], status: "aktiv", quelle_hinweis: "Ankaufskurs Haendler", quelle_standdatum: "2026-06-01", bemerkung: "Zwei Unzen im Bankschliessfach" },
];

const VORSORGE = [
  { vorsorge_id: "VS-001", art: "gesetzliche-rente", name: "Gesetzliche Rente Lena", versicherungsnummer: "12 150382 L 004", person_id: "PER-001", status: "geplant", kapitalbildend: false, geprueft_am: "2026-01-20", leistung_beginn: "2042-08-01", quelle_hinweis: "Renteninformation 2026", bemerkung: "Netto geschaetzt nach KV/PV/Steuer; brutto 2.050 lt. Renteninfo 2026" },
  { vorsorge_id: "VS-002", art: "gesetzliche-rente", name: "Gesetzliche Rente Martin", person_id: "PER-002", status: "geplant", kapitalbildend: false, geprueft_am: "2026-01-20", leistung_beginn: "2045-05-01", bemerkung: "Netto geschaetzt; brutto 1.620 lt. Renteninfo 2026" },
  { vorsorge_id: "VS-003", art: "riester", name: "Riester Lena (MusterversicherungA)", versicherungsnummer: "RV-4471-0815", person_id: "PER-001", status: "aktiv", kapitalbildend: false, kapitalwahl: "offen", geprueft_am: "2026-02-01", leistung_beginn: "2042-08-01", quelle_hinweis: "Standmitteilung 01/2026", bemerkung: "Kapitalwahl offen: Verrentung oder Teilkapital" },
  { vorsorge_id: "VS-004", art: "rentenversicherung", name: "Private RV Martin (MusterversicherungC)", versicherungsnummer: "00912345-01", person_id: "PER-002", status: "aktiv", kapitalbildend: true, kapitalwahl: "offen", geprueft_am: "2026-02-01", leistung_beginn: "2045-05-01", quelle_hinweis: "Vertragsstand 2025", beitragsbefreiung: ["bu"], dynamik: { termin: "12-01", verlauf: [{ termin: "2021-12-01", entscheidung: "angenommen" }, { termin: "2022-12-01", entscheidung: "abgelehnt" }, { termin: "2023-12-01", entscheidung: "angenommen" }, { termin: "2024-12-01", entscheidung: "abgelehnt" }, { termin: "2025-12-01", entscheidung: "abgelehnt" }] } },
  { vorsorge_id: "VS-005", art: "lebensversicherung", name: "Risiko-LV Martin", versicherungsnummer: "RL-90032", person_id: "PER-002", status: "aktiv", kapitalbildend: false, geprueft_am: "2026-02-01", bemerkung: "Reine Risiko-LV, Todesfallsumme 200.000, kein Rueckkaufswert" },
  { vorsorge_id: "VS-006", art: "betriebsrente", name: "bAV Lena (Direktzusage)", person_id: "PER-001", status: "geplant", kapitalbildend: false, leistung_beginn: "2042-08-01", bemerkung: "Ungeprueft, keine aktuelle Standmitteilung; loest vorsorge-ungeprueft aus" },
  { vorsorge_id: "VS-007", art: "schutzversicherung", sparte: "kfz", vermoegenswert_id: "VMW-001", name: "Kfz-Versicherung (alt)", versicherungsnummer: "K 412-0099", person_id: "PER-002", status: "gekuendigt", kapitalbildend: false, geprueft_am: "2026-03-01", aktiv_bis: "2026-12-31", bemerkung: "Zum Jahresende gekuendigt, Beitrag zuletzt deutlich gestiegen" },
  { vorsorge_id: "VS-008", art: "schutzversicherung", sparte: "kfz", vermoegenswert_id: "VMW-001", name: "Kfz-Versicherung (neu)", versicherungsnummer: "K 123-456789/0001", person_id: "PER-002", status: "aktiv", kapitalbildend: false, geprueft_am: "2026-06-15", ersetzt_vorsorge_id: "VS-007", bemerkung: "Nachfolger, lueckenloser Anschluss ab 2027-01-01" },
  { vorsorge_id: "VS-009", art: "schutzversicherung", sparte: "hausrat", immobilie_id: "IMM-001", name: "Hausratversicherung", versicherungsnummer: "HR-30020", person_id: "PER-001", status: "aktiv", kapitalbildend: false, geprueft_am: "2026-04-01", bemerkung: "Versicherungssumme 65.000, Unterversicherungsverzicht" },
  { vorsorge_id: "VS-010", art: "schutzversicherung", sparte: "berufsunfaehigkeit", name: "BU-Versicherung Lena", versicherungsnummer: "BU-5520-118", person_id: "PER-001", status: "aktiv", kapitalbildend: false, geprueft_am: "2026-01-15", dynamik: { termin: "01-01", verlauf: [{ termin: "2023-01-01", entscheidung: "angenommen" }, { termin: "2024-01-01", entscheidung: "abgelehnt" }, { termin: "2025-01-01", entscheidung: "abgelehnt" }, { termin: "2026-01-01", entscheidung: "angenommen" }] }, bemerkung: "BU-Rente 1.500 bis 67, Dynamik 3 Prozent jaehrlich" },
  { vorsorge_id: "VS-011", art: "schutzversicherung", sparte: "haftpflicht", name: "Privathaftpflicht Familie", versicherungsnummer: "PH-30018", person_id: "PER-002", status: "aktiv", kapitalbildend: false, geprueft_am: "2025-10-01", bemerkung: "Deckung 10 Mio., inkl. deliktunfaehige Kinder" },
  { vorsorge_id: "VS-012", art: "schutzversicherung", sparte: "rechtsschutz", name: "Rechtsschutz Familie", versicherungsnummer: "RS-30019", person_id: "PER-002", status: "aktiv", kapitalbildend: false, geprueft_am: "2026-03-01", bemerkung: "Privat, Beruf, Verkehr, Wohnen; 150 Selbstbeteiligung" },
  { vorsorge_id: "VS-013", art: "schutzversicherung", sparte: "krankenzusatz", name: "Zahnzusatz Familie", versicherungsnummer: "ZZ-7781", person_id: "PER-001", status: "aktiv", kapitalbildend: false, geprueft_am: "2026-01-10", bemerkung: "Zahnersatz 80 Prozent, Prophylaxe bis 150 je Jahr" },
  { vorsorge_id: "VS-014", art: "schutzversicherung", sparte: "unfall", name: "Kinderunfallversicherung", versicherungsnummer: "KU-30021", person_id: "PER-001", status: "aktiv", kapitalbildend: false, geprueft_am: "2025-09-01", bemerkung: "Fuer Emma und Noah, Grundsumme 100.000 mit Progression" },
  { vorsorge_id: "VS-015", art: "lebensversicherung", name: "Risiko-LV Lena", versicherungsnummer: "RL-90031", person_id: "PER-001", status: "aktiv", kapitalbildend: false, geprueft_am: "2026-02-01", bemerkung: "Reine Risiko-LV, Todesfallsumme 150.000, ueber Kreuz zugunsten Martin" },
  { vorsorge_id: "VS-016", art: "betriebsrente", name: "bAV Martin (Pensionskasse)", versicherungsnummer: "PK-118-2207", person_id: "PER-002", status: "geplant", kapitalbildend: false, geprueft_am: "2026-03-10", leistung_beginn: "2045-05-01", quelle_hinweis: "Jahresmitteilung 2025", bemerkung: "Entgeltumwandlung 120 im Monat, zahlt der Arbeitgeber direkt; keine Buchungen auf dem Konto" },
];

const FRISTEN = [
  { frist_id: "FR-001", bezeichnung: "Beitragsdynamik RV Martin widersprechen", art: "widerspruch", datum: "2026-11-15", rhythmus_einheit: "jahr", rhythmus_intervall: 1, vorsorge_id: "VS-004", bemerkung: "Dynamik zum 01.12. jedes Jahres; Widerspruch bis zwei Wochen vorher. Nach zwei Ablehnungen diesmal annehmen." },
  { frist_id: "FR-002", bezeichnung: "Steuererklaerung 2025 abgeben", art: "sonstiges", datum: "2026-07-31" },
  { frist_id: "FR-003", bezeichnung: "Hausgeldabrechnung 2025 pruefen", art: "wiedervorlage", datum: "2026-09-30", immobilie_id: "IMM-001", bemerkung: "Abrechnung kommt meist im Sommer; Nachzahlung oder Guthaben pruefen" },
  { frist_id: "FR-004", bezeichnung: "Kfz-Versicherung vergleichen", art: "kuendigung", datum: "2026-11-30", rhythmus_einheit: "jahr", rhythmus_intervall: 1, vorsorge_id: "VS-008", bemerkung: "Stichtag fuer den Wechsel zum Jahresende" },
  { frist_id: "FR-005", bezeichnung: "Anschlussfinanzierung Wohnungsdarlehen klaeren", art: "entscheidung", datum: "2030-08-31", darlehen_id: "DAR-001", bemerkung: "Zinsbindung endet am 31.08.2031; Forward-Darlehen fruehestens ein Jahr vorher" },
  { frist_id: "FR-006", bezeichnung: "Kapitalwahl Riester entscheiden", art: "entscheidung", datum: "2042-05-01", vorsorge_id: "VS-003", bemerkung: "Verrentung oder bis zu 30 Prozent Teilkapital" },
  { frist_id: "FR-007", bezeichnung: "Dynamik BU Lena widersprechen", art: "widerspruch", datum: "2026-12-15", rhythmus_einheit: "jahr", rhythmus_intervall: 1, vorsorge_id: "VS-010" },
  { frist_id: "FR-008", bezeichnung: "Tagesgeld-Zinssatz pruefen", art: "wiedervorlage", datum: "2026-09-30", konto_id: "KTO-002", bemerkung: "Aktionszins laeuft aus; Alternativen vergleichen" },
  { frist_id: "FR-009", bezeichnung: "Hausratversicherung Summe pruefen", art: "wiedervorlage", datum: "2027-03-01", rhythmus_einheit: "jahr", rhythmus_intervall: 1, vorsorge_id: "VS-009", bemerkung: "Nach Anschaffungen die Versicherungssumme anpassen" },
];

const SZENARIEN = [
  {
    szenario_id: "SZN-001", name: "Teilzeit ab 2027", status: "entwurf", stand: "2026-06-22", reichweite_bis: "2028-12-31", erstellt_am: "2026-06-22",
    beschreibung: "Martin reduziert auf 80 Prozent; zusaetzlich wird ein kleiner Nachhilfe-Puffer eingeplant.",
    phasen: [{ name: "Vollzeit", ab: "2026-06-01" }, { name: "Teilzeit", ab: "2027-01-01" }],
    annahmen: [
      { annahme_id: "A-001", art: "regelzahlung-aenderung", qualitaet: "geschaetzt", regelzahlung_id: "RZ-002", ab: "2027-01-01", aktion: "betrag-aendern", betrag: "1950.00" },
      { annahme_id: "A-002", art: "regelzahlung-neu", qualitaet: "geschaetzt", name: "Nachhilfe-Puffer", betrag: "-120.00", rhythmus_einheit: "monat", rhythmus_intervall: 1, ab: "2027-02-01", bis: "2028-07-31" },
      { annahme_id: "A-003", art: "einmalzahlung", qualitaet: "geschaetzt", datum: "2027-05-15", betrag: "900.00" },
    ],
  },
  {
    szenario_id: "SZN-002", name: "Sondertilgung aus Ruecklage", status: "entwurf", stand: "2026-06-22", reichweite_bis: "2029-12-31", erstellt_am: "2026-06-22",
    beschreibung: "Ein Teil der Ruecklage wird fuer eine Sondertilgung eingesetzt; die Liquiditaet sinkt, die Restschuld faellt.",
    annahmen: [
      { annahme_id: "A-001", art: "einmalzahlung", qualitaet: "belegt", datum: "2026-12-15", betrag: "-5000.00", gegenbuchung: { ziel_typ: "darlehen", ziel_id: "DAR-001" } },
    ],
  },
  {
    szenario_id: "SZN-003", name: "Auto 2032 ersetzen", status: "entwurf", stand: "2026-06-22", reichweite_bis: "2033-12-31", erstellt_am: "2026-06-22",
    beschreibung: "Der Kombi wird nach acht Jahren verkauft und durch ein Elektroauto ersetzt.",
    annahmen: [
      { annahme_id: "A-001", art: "einmalzahlung", qualitaet: "geschaetzt", datum: "2032-04-01", betrag: "9000.00", gegenbuchung: { ziel_typ: "vermoegenswert", ziel_id: "VMW-001" } },
      { annahme_id: "A-002", art: "einmalzahlung", qualitaet: "geschaetzt", datum: "2032-04-15", betrag: "-32000.00", gegenbuchung: { ziel_typ: "vermoegenswert", neue_position: { bezeichnung: "Elektroauto", wert: "32000.00" } } },
      { annahme_id: "A-003", art: "regelzahlung-aenderung", qualitaet: "geschaetzt", regelzahlung_id: "RZ-043", ab: "2032-05-01", aktion: "betrag-aendern", betrag: "-90.00" },
    ],
  },
  {
    szenario_id: "SZN-004", name: "Ruhestand Lena ab 2042", status: "entwurf", stand: "2026-06-22", reichweite_bis: "2048-12-31", erstellt_am: "2026-06-22",
    phasen: [{ name: "Arbeit", ab: "2026-06-01" }, { name: "Rente", ab: "2042-08-01" }],
    beschreibung: "Lena geht 2042 in Rente: Gehalt endet, gesetzliche Rente und Riester (Verrentung) beginnen.",
    annahmen: [
      { annahme_id: "A2", art: "vorsorge-leistung", vorsorge_id: "VS-001", arm: "rente", ab: "2042-08-01", qualitaet: "geschaetzt", begruendung: "Gesetzliche Rente Lena, netto aus Renteninfo 2026" },
      { annahme_id: "A3", art: "vorsorge-leistung", vorsorge_id: "VS-003", arm: "rente", ab: "2042-08-01", qualitaet: "geschaetzt", begruendung: "Riester-Verrentung; Rueckkaufswert wird zu Rentenbeginn abgebaut" },
    ],
  },
  {
    szenario_id: "SZN-005", name: "Todesfall Martin 2028", status: "entwurf", stand: "2026-06-22", reichweite_bis: "2040-12-31", erstellt_am: "2026-06-22",
    phasen: [{ name: "Wie heute", ab: "2026-06-01" }, { name: "Hinterbliebene mit Kindern", ab: "2028-03-01" }, { name: "Kinder aus dem Haus", ab: "2037-10-01" }],
    beschreibung: "Hypothese: Martin verstirbt 2028. Sein Gehalt endet, die Risiko-LV zahlt Kapital, Lena erhaelt Witwenrente, die Kinder Waisenrente.",
    annahmen: [
      { annahme_id: "A1", art: "regelzahlung-aenderung", regelzahlung_id: "RZ-002", aktion: "beenden", ab: "2028-03-01", qualitaet: "geschaetzt", begruendung: "Wegfall Erwerbseinkommen Martin" },
      { annahme_id: "A2", art: "vorsorge-leistung", vorsorge_id: "VS-005", arm: "kapital", ab: "2028-03-15", qualitaet: "belegt", begruendung: "Todesfallleistung Risiko-LV (200.000) an die Hinterbliebenen" },
      { annahme_id: "A3", art: "regelzahlung-neu", name: "Witwenrente Lena", betrag: "640.00", qualitaet: "geschaetzt", rhythmus_einheit: "monat", rhythmus_intervall: 1, ab: "2028-04-01", begruendung: "Grosse Witwenrente rund 55 Prozent der Anwartschaft Martin, netto geschaetzt" },
      { annahme_id: "A4", art: "regelzahlung-neu", name: "Waisenrente Emma", betrag: "230.00", qualitaet: "geschaetzt", rhythmus_einheit: "monat", rhythmus_intervall: 1, ab: "2028-04-01", bis: "2035-07-31", begruendung: "Halbwaisenrente bis 18" },
      { annahme_id: "A5", art: "regelzahlung-neu", name: "Waisenrente Noah", betrag: "230.00", qualitaet: "geschaetzt", rhythmus_einheit: "monat", rhythmus_intervall: 1, ab: "2028-04-01", bis: "2037-09-30", begruendung: "Halbwaisenrente bis 18" },
    ],
  },
  {
    szenario_id: "SZN-006", name: "Berufsunfaehigkeit Martin", status: "entwurf", stand: "2026-06-22", reichweite_bis: "2029-12-31", erstellt_am: "2026-06-22",
    beschreibung: "Martin wird ab 2027 berufsunfaehig: Gehalt endet, die Beitragsbefreiung der Rentenversicherung greift, die BU-Rente fliesst.",
    phasen: [{ name: "Arbeit", ab: "2026-06-01" }, { name: "Berufsunfaehig", ab: "2027-04-01" }],
    annahmen: [
      { annahme_id: "A-001", art: "regelzahlung-aenderung", qualitaet: "geschaetzt", regelzahlung_id: "RZ-002", ab: "2027-04-01", aktion: "beenden", begruendung: "Gehalt endet mit Eintritt der BU" },
      { annahme_id: "A-002", art: "ereignis", fall: "bu", person_id: "PER-002", ab: "2027-04-01", qualitaet: "geschaetzt", begruendung: "Beitragsbefreiung und BU-Rente aus den Vertraegen" },
    ],
  },
  {
    szenario_id: "SZN-007", name: "Anschlussfinanzierung 2031", status: "entwurf", stand: "2026-06-22", reichweite_bis: "2036-12-31", erstellt_am: "2026-06-22",
    beschreibung: "Die Zinsbindung endet im August 2031. Angenommen wird ein Anschlusszins um 4 Prozent; die Rate steigt, damit die Laufzeit gleich bleibt.",
    phasen: [{ name: "Zinsbindung", ab: "2026-06-01" }, { name: "Anschlussfinanzierung", ab: "2031-09-01" }],
    annahmen: [
      { annahme_id: "A-001", art: "regelzahlung-aenderung", qualitaet: "geschaetzt", regelzahlung_id: "RZ-004", ab: "2031-09-01", aktion: "betrag-aendern", betrag: "-1320.00", begruendung: "Anschlusszins geschaetzt, Rate fuer gleiche Restlaufzeit" },
    ],
  },
  {
    szenario_id: "SZN-008", name: "Studium Emma ab 2036", status: "entwurf", stand: "2026-06-22", reichweite_bis: "2041-12-31", erstellt_am: "2026-06-22",
    beschreibung: "Emma studiert ab Herbst 2036 in einer anderen Stadt: Zuschuss zu Miete und Lebenshaltung, das Kinderkonto finanziert den Umzug.",
    phasen: [{ name: "Schulzeit", ab: "2026-06-01" }, { name: "Studium", ab: "2036-10-01" }],
    annahmen: [
      { annahme_id: "A-001", art: "regelzahlung-neu", qualitaet: "geschaetzt", name: "Zuschuss Studium Emma", betrag: "-650.00", rhythmus_einheit: "monat", rhythmus_intervall: 1, ab: "2036-10-01", bis: "2041-09-30" },
      { annahme_id: "A-002", art: "einmalzahlung", qualitaet: "geschaetzt", datum: "2036-09-15", betrag: "-2500.00", begruendung: "Umzug und Erstausstattung" },
    ],
  },
];

// ------------------------------------------------------------------ Zeitwerte

function zeitwerteListe(transaktionen, ERST) {
  const z = [];
  const zwert = (entitaet, entitaet_id, feld, wert, standdatum, qualitaet, quelle_hinweis) => z.push({ entitaet, entitaet_id, feld, wert, standdatum, qualitaet, quelle_hinweis });

  // Kontostaende: Eroeffnung, Jahresenden, letzter Auszug; aus den Buchungen gerechnet.
  const saldo = (konto, bis) => transaktionen.reduce((s, tx) => (tx.konto_id === konto && tx.buchungsdatum <= bis ? s + toCents(tx.betrag) : s), ERST[konto] ?? 0);
  for (const konto of ["KTO-001", "KTO-002", "KTO-003", "KTO-005", "KTO-007", "KTO-008"]) {
    const quelle = konto === "KTO-003" ? "Demo-Kreditkartenabrechnung" : "Demo-Jahreskontoauszug";
    for (const datum of ["2021-12-31", "2022-12-31", "2023-12-31", "2024-12-31", "2025-12-31"]) zwert("konto", konto, "kontostand", dez(saldo(konto, datum)), datum, "belegt", quelle);
    const fehlend = konto === "KTO-003" ? FEHLENDE_GUTSCHRIFT_CENTS : 0;
    zwert("konto", konto, "kontostand", dez(saldo(konto, AUSZUG) + fehlend), AUSZUG, "belegt", fehlend ? "Demo-Kreditkartenabrechnung (enthaelt eine Gutschrift ueber 8,99 EUR, die im Import fehlt)" : "Demo-Kontoauszug");
  }
  zwert("konto", "KTO-009", "kontostand", dez(saldo("KTO-009", "2023-12-31")), "2023-12-31", "belegt", "Demo-Festgeldbestaetigung");
  zwert("konto", "KTO-009", "kontostand", dez(saldo("KTO-009", "2024-06-03")), "2024-06-03", "belegt", "Demo-Abschlussbestaetigung");

  // Depotwert je Monatsende: Vormonat mit Rendite plus Sparplan.
  let depot = eur(7400);
  zwert("konto", "KTO-004", "depotwert", dez(depot), "2021-12-31", "belegt", "Demo-Depotauszug");
  for (const { y, m, monat } of monate(START, AUSZUG)) {
    const einzahlung = transaktionen.filter((tx) => tx.konto_id === "KTO-004" && tx.buchungsdatum.startsWith(monat)).reduce((s, tx) => s + toCents(tx.betrag), 0);
    depot = Math.round(depot * (1 + DEPOT_RENDITE[y][m - 1] / 100)) + einzahlung;
    const datum = monat === AUSZUG.slice(0, 7) ? AUSZUG : letzterBankarbeitstag(monat);
    zwert("konto", "KTO-004", "depotwert", dez(Math.round(depot / 100) * 100), datum, "belegt", "Demo-Depotauszug");
  }

  for (const [d, w] of [["2021-12-31", 325000], ["2022-12-31", 338000], ["2023-12-31", 334000], ["2024-12-31", 345000], ["2025-12-31", 352000], ["2026-06-01", 356000]]) zwert("immobilie", "IMM-001", "marktwert", dez(eur(w)), d, "geschaetzt", "Demo-Vergleichswert Immobilienportal");

  // Darlehen: Restschuld laut Tilgungsplan.
  const plan1 = tilgungsplan(DAR001, DAR001_RATE, "2046-08-31");
  for (const d of ["2021-12-31", "2022-12-31", "2023-12-31", "2024-12-31", "2025-12-31", "2026-06-01"]) zwert("darlehen", "DAR-001", "restschuld", dez(restAm(plan1, d, toCents(DAR001.anfangsbetrag))), d, "belegt", "Demo-Restschuldmitteilung");
  const plan2 = tilgungsplan(DAR002, DAR002_RATE, DAR002.laufzeit_bis);
  for (const d of ["2024-12-31", "2025-12-31", "2026-06-01"]) zwert("darlehen", "DAR-002", "restschuld", dez(restAm(plan2, d, toCents(DAR002.anfangsbetrag))), d, "belegt", "Demo-Kreditkonto");

  for (const [d, w] of [["2024-03-14", 26000], ["2024-12-31", 23800], ["2025-12-31", 21200], ["2026-06-01", 20300]]) zwert("vermoegenswert", "VMW-001", "marktwert", dez(eur(w)), d, "geschaetzt", "Demo-Fahrzeugbewertung");
  for (const [d, w] of [["2024-12-31", 1700], ["2026-06-01", 1800]]) zwert("vermoegenswert", "VMW-002", "marktwert", dez(eur(w)), d, "belegt", "Demo-Bescheinigung");
  for (const [d, w] of [["2023-12-31", 2600], ["2026-06-01", 3400]]) zwert("vermoegenswert", "VMW-003", "marktwert", dez(eur(w)), d, "geschaetzt", "Demo-Hausratliste");
  for (const [d, w] of [["2021-12-31", 6400], ["2022-12-31", 5300], ["2023-12-31", 4500]]) zwert("vermoegenswert", "VMW-004", "marktwert", dez(eur(w)), d, "geschaetzt", "Demo-Fahrzeugbewertung");
  for (const [d, w] of [["2022-12-31", 3500], ["2023-12-31", 3700], ["2024-12-31", 5100], ["2025-12-31", 7000], ["2026-06-01", 7300]]) zwert("vermoegenswert", "VMW-005", "marktwert", dez(eur(w)), d, "geschaetzt", "Demo-Ankaufskurs");

  // Vorsorge: jaehrliche Mitteilungen
  const v = (id, feld, wert, d, q, quelle) => zwert("vorsorge", id, feld, dez(eur(wert)), d, q, quelle);
  for (const [d, w] of [["2023-01-18", 1270], ["2024-01-22", 1330], ["2025-01-15", 1380], ["2026-01-20", 1450]]) v("VS-001", "erwartete_rente", w, d, "geschaetzt", `Renteninformation ${d.slice(0, 4)} (netto geschaetzt)`);
  v("VS-001", "erwerbsminderungsrente", 1210, "2026-01-20", "belegt", "Renteninformation 2026 (volle Erwerbsminderung, brutto)");
  v("VS-001", "hinterbliebenenrente", 665.5, "2026-01-20", "geschaetzt", "Geschaetzt: grosse Witwenrente 55 Prozent der vollen Erwerbsminderungsrente");
  v("VS-001", "waisenrente", 121, "2026-01-20", "geschaetzt", "Geschaetzt: Halbwaisenrente 10 Prozent der vollen Erwerbsminderungsrente");
  for (const [d, w] of [["2024-01-22", 1080], ["2025-01-15", 1130], ["2026-01-20", 1180]]) v("VS-002", "erwartete_rente", w, d, "geschaetzt", `Renteninformation ${d.slice(0, 4)} (netto geschaetzt)`);
  v("VS-002", "erwerbsminderungsrente", 1020, "2026-01-20", "belegt", "Renteninformation 2026 (volle Erwerbsminderung, brutto)");
  v("VS-002", "hinterbliebenenrente", 561, "2026-01-20", "geschaetzt", "Geschaetzt: grosse Witwenrente 55 Prozent der vollen Erwerbsminderungsrente");
  v("VS-002", "waisenrente", 102, "2026-01-20", "geschaetzt", "Geschaetzt: Halbwaisenrente 10 Prozent der vollen Erwerbsminderungsrente");
  for (const [d, rkw, bs] of [["2023-01-12", 6400, 7480], ["2024-01-10", 7300, 9420], ["2025-01-10", 8200, 11360], ["2026-02-01", 9100, 13300]]) {
    v("VS-003", "rueckkaufswert", rkw, d, "belegt", `Standmitteilung ${d.slice(5, 7)}/${d.slice(0, 4)}`);
    v("VS-003", "beitragssumme", bs, d, "belegt", `Standmitteilung ${d.slice(5, 7)}/${d.slice(0, 4)} (Eigenbeitraege und Zulagen)`);
  }
  v("VS-003", "erwartete_rente", 115, "2026-02-01", "geschaetzt", "Standmitteilung 01/2026 (netto geschaetzt)");
  v("VS-003", "erwartete_kapitalleistung", 24000, "2026-02-01", "geschaetzt", "Hochrechnung Standmitteilung 01/2026");
  for (const [d, rkw, bs] of [["2023-02-01", 18900, 18100], ["2024-02-01", 20300, 19800], ["2025-02-01", 21800, 21600], ["2026-02-01", 23400, 23300]]) {
    v("VS-004", "rueckkaufswert", rkw, d, "belegt", `Vertragsstand ${Number(d.slice(0, 4)) - 1}`);
    v("VS-004", "beitragssumme", bs, d, "belegt", `Vertragsstand ${Number(d.slice(0, 4)) - 1} (gezahlte Beitraege)`);
  }
  v("VS-004", "erwartete_rente", 95, "2026-02-01", "geschaetzt", "Vertragsstand 2025 (netto geschaetzt)");
  v("VS-004", "erwartete_kapitalleistung", 31000, "2026-02-01", "geschaetzt", "Vertragsstand 2025");
  v("VS-004", "bu_rente", 1000, "2026-02-01", "belegt", "Vertragsstand 2025 (Berufsunfaehigkeits-Zusatzversicherung)");
  v("VS-004", "todesfallleistung", 23400, "2026-02-01", "belegt", "Vertragsstand 2025 (Todesfallleistung vor Rentenbeginn)");
  v("VS-005", "erwartete_kapitalleistung", 200000, "2026-02-01", "belegt", "Police Risiko-LV (Todesfallsumme)");
  v("VS-006", "erwartete_rente", 240, "2023-06-01", "geschaetzt", "Alte Hochrechnung, ungeprueft");
  v("VS-010", "bu_rente", 1500, "2026-01-15", "belegt", "Nachtrag Dynamik 01/2026");
  v("VS-015", "todesfallleistung", 150000, "2026-02-01", "belegt", "Police Risiko-LV");
  for (const [d, w, rente] of [["2024-03-08", 9800, 168], ["2025-03-12", 11900, 176], ["2026-03-10", 14100, 184]]) {
    v("VS-016", "vertragswert", w, d, "belegt", `Jahresmitteilung ${Number(d.slice(0, 4)) - 1}`);
    v("VS-016", "erwartete_rente", rente, d, "geschaetzt", `Jahresmitteilung ${Number(d.slice(0, 4)) - 1} (garantiert, netto geschaetzt)`);
  }
  return z;
}

function agentLog(transaktionen, match) {
  const imm = transaktionen.filter((t) => t.immobilie_id).map((t) => t.transaktion_id);
  return [
    { zeitpunkt: "2026-06-28T09:12:40.000Z", anlass: "import", inputs: ["data/demo/inbox"], anzahl_importiert: transaktionen.length, anzahl_offen: transaktionen.filter((t) => t.kategorisierung_status === "offen").length, anzahl_fehler: 0, notiz: "Demobestand Januar 2022 bis Juni 2026 eingespielt" },
    { zeitpunkt: "2026-06-28T09:14:05.000Z", anlass: "regelzahlung-matcher", inputs: ["transaktionen.jsonl", "regelzahlungen.json"], anzahl_importiert: 0, anzahl_offen: 0, anzahl_fehler: 0, notiz: `${match.zuordnungen.length} Buchungen Regelzahlungen zugeordnet` },
    { zeitpunkt: "2026-06-28T09:15:31.000Z", anlass: "transaktion-immobilie", inputs: ["transaktionen.jsonl", "immobilien.json"], anzahl_importiert: 0, anzahl_offen: 0, anzahl_fehler: 0, immobilienbezuege_gesetzt: imm.length, immobilienbezuege_entfernt: 0, notiz: "Immobilienbezug IMM-001 an Transaktionen gesetzt", betroffene_ids: imm },
  ];
}

// ------------------------------------------------------------------ Ausgabe

// Listen wie bisher im Demobestand: ein Datensatz je Zeile, mit Leerzeichen
// nach Doppelpunkt und Komma ({ "a": 1, "b": [2, 3] }); Zeilendateien kompakt.
function kompakt(wert) {
  if (Array.isArray(wert)) return `[${wert.map(kompakt).join(", ")}]`;
  if (wert && typeof wert === "object") {
    const teile = Object.entries(wert).map(([k, v]) => `${JSON.stringify(k)}: ${kompakt(v)}`);
    return teile.length ? `{ ${teile.join(", ")} }` : "{}";
  }
  return JSON.stringify(wert);
}

export function serialisiere(name, wert) {
  if (name.endsWith(".jsonl")) return wert.map((z) => JSON.stringify(z)).join("\n") + "\n";
  if (Array.isArray(wert)) return wert.length ? `[\n${wert.map((z) => `  ${kompakt(z)}`).join(",\n")}\n]\n` : "[]\n";
  return JSON.stringify(wert, null, 2) + "\n";
}

async function main() {
  const argv = process.argv.slice(2);
  const schreiben = argv.includes("--schreiben");
  const root = pflichtDatenroot(argv.find((a) => !a.startsWith("--")));
  if (!/[\\/]demo[\\/]?$/.test(fileURLToPath(root))) throw new Error("Nur fuer den Demobestand (data/demo).");
  const { dateien, bericht } = erzeugeDemo();
  console.log(JSON.stringify({
    modus: schreiben ? "geschrieben" : "vorschau",
    transaktionen: dateien["transaktionen.jsonl"].length,
    transfers: dateien["transfers.json"].length,
    regelzahlungen: dateien["regelzahlungen.json"].length,
    zugeordnet: bericht.match.zuordnungen.length,
    uebersprungen: bericht.match.uebersprungen.filter((u) => u.grund !== "ohne-konto"),
    mehrdeutig: bericht.match.mehrdeutig,
    luecken: bericht.match.je_regelzahlung.filter((j) => j.ohne_buchung > 0).map((j) => `${j.regelzahlung_id} ohne Buchung: ${j.ohne_buchung}`),
    tiefststand: Object.fromEntries(Object.entries(bericht.minimum).map(([k, w]) => [k, `${dez(w.wert)} am ${w.tag}`])),
  }, null, 2));
  if (!schreiben) return;
  for (const [name, wert] of Object.entries(dateien)) await ersetzeDatei(new URL(name, root), serialisiere(name, wert));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((error) => { console.error(error.stack ?? error.message); process.exitCode = 1; });
}
