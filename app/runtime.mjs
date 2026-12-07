// app/runtime.mjs
// Gemeinsames Fundament der UI: geladener Bestand, Laufzeit-Zustand, i18n und
// abgeleitete Nachschlage-Maps. main.js (Orchestrierung) und die View-Module
// importieren von hier — so teilen sie EINE Zustands-/Datenquelle (Objekte per
// Referenz). Bewusst ohne DOM-Render-Logik (die liegt in main.js/views/).
import { loadFinanceData, modusAusAdresse } from "./data-loader.mjs";
import { escapeHtml, formatierer, fuelle } from "./format.mjs";
import { neuesSalz, verschleierterFormatierer } from "./diffusor.mjs";
import { LEERE_FILTER } from "./navigation.mjs";
import { defaultHorizonEnd, localTodayIso, toCents } from "./liquiditaet.mjs";

export const app = document.querySelector("#app");
const MANDANT_STORAGE_KEY = "finance-mandant";
const modus = modusAusAdresse(window.location?.pathname);

function showBootstrapError(error) {
  if (!app) return;
  if (error?.status === 403 || error?.status === 404) {
    const sprache = localStorage.getItem("finance-m2-language") || "de";
    const text = uebersetze("chrome.keinZugang", window.FINANCE_I18N, sprache);
    app.innerHTML = `<div class="bootstrap-error" role="alert"><h1>${escapeHtml(text)}</h1></div>`;
    return;
  }
  app.innerHTML = `
    <div class="bootstrap-error" role="alert">
      <h1>Daten konnten nicht geladen werden</h1>
      <p>Die Masterdaten (<code>data/master/*</code>) oder die Sprachdatei (<code>i18n.js</code>) wurden nicht oder unvollständig geladen.</p>
      <p>Bitte die Seite über den lokalen Webserver öffnen und neu laden. Falls das Problem bestehen bleibt, Datenbestand und Serverpfade prüfen.</p>
      <p><code>${escapeHtml(error?.message || "Unbekannter Ladefehler")}</code></p>
    </div>`;
}

async function ladeIch() {
  try {
    const antwort = await fetch("./api/ich", { cache: "no-store" });
    if (antwort?.ok) return await antwort.json();
  } catch { /* Die Ansicht kann ohne Auswahl weiter angezeigt werden. */ }
  return { mandanten: [], admin: false };
}

async function bootstrap() {
  try {
    const { dataMode, mandant } = modus;
    if (!dataMode) throw Object.assign(new Error("Kein Zugang"), { status: 404 });
    const [loadedData, ich] = await Promise.all([
      dataMode === "admin" ? {} : loadFinanceData({ dataMode }), ladeIch(),
    ]);
    if (mandant && ich.mandanten?.some((m) => m.id === mandant)) localStorage.setItem(MANDANT_STORAGE_KEY, mandant);
    const loadedDictionaries = window.FINANCE_I18N;
    // Kaputte Collections sind kein Ladefehler: sie meldet unten der Validator im Banner.
    if (!loadedData || typeof loadedData !== "object" || !loadedDictionaries) {
      throw new Error("FINANCE_I18N oder geladene Masterdaten fehlen/unvollstaendig.");
    }
    return { data: loadedData, dictionaries: loadedDictionaries, ich };
  } catch (error) {
    showBootstrapError(error);
    throw error;
  }
}

const bootstrapped = await bootstrap();
export const data = bootstrapped.data;
const dictionaries = bootstrapped.dictionaries;

// "Das Tool prueft" gilt auch in der UI: den Validator-Befund (data.validation)
// liefert der Server mit den Grunddaten, dieselbe Logik wie das CLI. Er treibt
// Status-Chip und Fehlerbanner. Die Listen sind strukturell lesbar: was keine
// Liste oder kein Objekt ist, hat der Server herausgenommen und als Fehler
// gemeldet.

export const storageKeys = {
  lang: "finance-m2-language",
  theme: "finance-m2-theme",
  mandant: MANDANT_STORAGE_KEY,
  sidebarCollapsed: "finance-m2-sidebar-collapsed",
  pageSize: "finance-m2-page-size",
  diffusor: "finance-m2-diffusor",
};

// Reihenfolge gilt fuer Desktop-Sidebar und mobiles Mehr-Menue; die Tabs
// der mobilen Tab-Bar folgen TABBAR_VIEWS. vermoegen vor termine, damit die
// Kernsichten der mobilen Tab-Bar zusammenhaengen.
export const navItems = [
  ["overview", "nav.overview", "overview"],
  ["liquiditaet", "nav.liquiditaet", "liquiditaet"],
  ["vermoegen", "nav.vermoegen", "vermoegen"],
  ["vorsorge", "nav.vorsorge", "vorsorge"],
  // Plan & Ist: Regelzahlungen gegen Buchungen, direkt vor den Terminen,
  // die die Regelzahlungen fuehren (hinter den Kernsichten der Tab-Bar).
  ["planIst", "nav.planIst", "planIst"],
  // Termine buendelt Regelzahlungen und Fristen (Reiter der Seite).
  ["termine", "nav.termine", "termine"],
  ["szenarien", "nav.szenarien", "szenarien"],
  // Transaktionen hinter den Auswertungen, direkt vor den Dokumenten.
  ["transactions", "nav.transactions", "transactions"],
  ["belege", "nav.belege", "belege"],
  ["upload", "nav.upload", "upload"],
  // Administration buendelt Stammdaten, Checks und Export (Bereiche der Seite).
  ["masterdata", "nav.masterdata", "masterdata"],
  // Logs: Sicherheitsprotokoll des Mandanten, unter der Administration.
  ...(modus.dataMode === "live" ? [["zugaenge", "zugang.logs", "masterdata"]] : []),
];

// Mobile Bottom-Tab-Bar: die vier Kernsichten als Tabs in dieser Reihenfolge,
// der Rest im Mehr-Menü.
// Liquidität bleibt Tab, weil sie die führende Geldsicht ist (ADR 0016).
export const TABBAR_VIEWS = ["overview", "transactions", "liquiditaet", "vermoegen"];

export const state = {
  view: "overview",
  adminAuswahl: null,
  uiError: null,
  lang: localStorage.getItem(storageKeys.lang) || "de",
  theme: localStorage.getItem(storageKeys.theme) || "system",
  ...modus,
  ich: bootstrapped.ich,
  sidebarCollapsed: localStorage.getItem(storageKeys.sidebarCollapsed) === "true",
  // Diffusor-Modus (diffusor.mjs): Betraege und Namen verdeckt; gemerkt im Browser.
  diffusor: localStorage.getItem(storageKeys.diffusor) === "true",
  // Filter der Buchungsliste (navigation.mjs: LEERE_FILTER, Spruenge, URL).
  transactionFilters: { ...LEERE_FILTER },
  transactionSort: { key: "date", dir: "desc" },
  transactionPage: 1,
  // Buchungs-Id, auf deren Seite gesprungen werden soll (rechnet der Server).
  transactionJumpTo: "",
  // Zeilen je Seite der Buchungsliste; gemerkt im Browser.
  pageSize: [10, 20, 50, 100].includes(Number(localStorage.getItem(storageKeys.pageSize))) ? Number(localStorage.getItem(storageKeys.pageSize)) : 50,
  selectedTransactionId: "",
  detailRailClosed: false,
  masterSection: "konten",
  selectedKonto: "",
  selectedRegel: "",
  moreMenuOpen: false,
  nextActionCopied: false,
  nextActionMenuOpen: false,
  settingsMenuOpen: false,
  nextActionPromptFallback: "",
  // Name des Datumsfelds, dessen Kalender offen ist ("" = keiner).
  kalenderOffen: "",
  // Getipptes, noch nicht uebernommenes Datum { name, text, ungueltig }.
  datumEingabe: null,
  liquiditaet: {
    granularitaet: "monat",
    bisDatum: defaultHorizonEnd(localTodayIso()),
  },
  liquiditaetExpanded: new Set(),
  // Plan & Ist: Granularitaet der Auswahl, Zeitraum ("" Bestand, "12m", "2026",
  // "2026-Q2", "2026-05"), Darstellung Ø je Monat oder Summe; offene Kategorien.
  planIst: { granularitaet: "jahr", periode: "", darstellung: "monat" },
  planIstOffen: new Set(),
  // Termine, Regelzahlungen: Auswahl (termine-modell.mjs ZEIGEN) und Sortierung.
  regelzahlungZeigen: "aktiv",
  // Schnellsuche (Cmd/Strg+K): offen, Suchtext, ausgewaehlter Treffer.
  schnellsuche: { offen: false, text: "", index: 0 },
  regelzahlungSort: { key: "bezeichnung", dir: "asc" },
  // Vermoegensseite: aktiver Tab und ausgewaehltes Objekt ("klasse:id").
  vermoegenTab: "uebersicht",
  selectedVermoegenId: "",
  immobilieOhneRate: false,
  immobilieDrill: "",
  // Vorsorgeseite: aktiver Tab und Personenfilter im Tab.
  vorsorgeTab: "uebersicht",
  // Zuletzt gewaehlter Vertrag je Tab bzw. Objekt je Vermoegens-Tab: ein Tabwechsel
  // zeigt wieder, was dort zuletzt offen war.
  vorsorgeAuswahl: {},
  vermoegenAuswahl: {},
  vorsorgeFilters: { person: "" },
  // Auf-/zugeklappte Kacheln (komponenten.mjs klappKachel) je id; leer = Standard der Ansicht.
  klappKacheln: {},
  wertstaendeFilters: { search: "", klasse: "", qualitaet: "" },
  wertstaendeSort: { key: "stand", dir: "desc" },
  selectedVorsorgeId: "",
  vermoegenDetailRailClosed: false,
  selectedSzenarioId: "",
  // Szenarien: Detail gegen Basis oder ein anderes Szenario, Vergleich mehrerer,
  // Anzeige-Schalter und aufgeklappte Abschnitte.
  szenarioVergleichMit: "",
  szenarioVergleichIds: [],
  szenarioAuswahl: new Set(),
  szenarioAufloesung: "jahr",
  szenarioDiagrammModus: "absolut",
  szenarioPhaseOffen: new Set(),
  szenarioBeschreibungOffen: false,
  szenarioNettoOffen: false,
  szenarioNettoTabelle: false,
  szenarioGrundlageOffen: false,
  szenarioBasisExpanded: false,
  selectedRegelzahlungId: "",
  termineTab: "regelzahlungen",
  // Dokumente (#/dokumente): ausgewaehlte Datei oder ausgewaehlter Ordner, App-relativ.
  selectedBeleg: "",
};

export const personenById = new Map();
export const kontenById = new Map();
export const kategorienById = new Map();

function fuelleNachschlagen() {
  const tabellen = [
    [personenById, data.personen, "person_id"],
    [kontenById, data.konten, "konto_id"],
    [kategorienById, data.kategorien, "kategorie_id"],
  ];
  for (const [map, liste, schluessel] of tabellen) {
    map.clear();
    for (const eintrag of liste ?? []) map.set(eintrag[schluessel], eintrag);
  }
}
fuelleNachschlagen();

// Zaehlt die Bestandswechsel ohne Seiten-Reload (ersetzeDaten). Was aus dem
// Bestand abgeleitet und zwischengespeichert wird, merkt sich den Zaehler und
// rechnet neu, wenn er sich geaendert hat.
let datenWechsel = 0;
export function datenVersion() {
  return datenWechsel;
}

// Neuer Stand vom Server (stand-wechsel.mjs): data wird an Ort und Stelle
// ersetzt, damit alle Module, die data importieren, ihn sofort sehen. Zustand,
// Filter und Auswahl (state) bleiben.
export function ersetzeDaten(neu) {
  for (const schluessel of Object.keys(data)) delete data[schluessel];
  Object.assign(data, neu);
  fuelleNachschlagen();
  datenWechsel += 1;
}

export function t(path) {
  return uebersetze(path, dictionaries, state.lang);
}

function uebersetze(path, texte, sprache) {
  const parts = path.split(".");
  let current = texte?.[sprache] || texte?.de;
  for (const part of parts) {
    current = current?.[part];
  }
  if (typeof current === "string") return current;
  return path;
}

export { escapeHtml };

// t() mit benannten Platzhaltern: { n: 3 } ersetzt "{n}" im Text des Schluessels.
export function tf(path, werte = {}) {
  return fuelle(t(path), werte);
}

// Salz der verdeckten Zeichen im Diffusor-Modus: neu je Seitenaufruf, damit die
// Zeichen eines Betrags nicht ueber Sitzungen hinweg wiedererkennbar sind.
export const diffusorSalz = neuesSalz();
let verdeckterFormatierer = null;

// Die Formatierer der aktuellen Sprache (format.mjs); im Diffusor-Modus mit
// verdeckten Geldbetraegen.
export function fmt() {
  const basis = formatierer(state.lang);
  if (!state.diffusor) return basis;
  if (verdeckterFormatierer?.basis !== basis) verdeckterFormatierer = { basis, f: verschleierterFormatierer(basis, diffusorSalz) };
  return verdeckterFormatierer.f;
}

export const cents = toCents;

// Sitzungssperre (sitzung.mjs): geladenen Bestand und alles daraus Abgeleitete
// aus dem Speicher werfen, bevor die Seite neu laedt oder abmeldet.
export function verwerfeDaten() {
  for (const schluessel of Object.keys(data)) delete data[schluessel];
  for (const map of [personenById, kontenById, kategorienById]) map.clear();
  state.liquiditaetExpanded.clear();
  state.nextActionPromptFallback = "";
  state.transactionFilters.search = "";
  state.vorsorgeFilters.person = "";
}
