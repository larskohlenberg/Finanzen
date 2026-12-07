import { localTodayIso } from "./liquiditaet.mjs";

export const dataModes = {
  live: {
    key: "live",
    // Logos (logos/*.png) kommen statisch, beim Mandanten aus der zentralen Bibliothek.
    basePath: "./data/master",
    bundleVersion: "live-master",
    label: "Live-Masterdaten",
  },
  demo: {
    key: "demo",
    basePath: "./data/demo",
    bundleVersion: "demo",
    label: "Demodaten",
  },
};

// Was ein Datenbestand umfasst: Datei, Schluessel im Bestand und, fuer
// optionale Dateien, der Ersatz, wenn sie fehlen. Der App-Server liest genau
// diese Dateien (app/stand.mjs); fehlt eine Pflichtdatei oder ist eine
// unlesbar, gibt es keinen Stand. Der Browser bekommt davon die Grunddaten:
// alles ausser Buchungen und Transfers (NUR_SERVER in stand.mjs).
export const BESTAND_TEILE = Object.freeze([
  { datei: "personen.json", schluessel: "personen" },
  { datei: "konten.json", schluessel: "konten" },
  { datei: "kategorien.json", schluessel: "kategorien" },
  { datei: "transaktionen.jsonl", schluessel: "transaktionen" },
  { datei: "transfers.json", schluessel: "transfers" },
  { datei: "regelzahlungen.json", schluessel: "regelzahlungen" },
  { datei: "fristen.json", schluessel: "fristen", ersatz: [] },
  { datei: "szenarien.json", schluessel: "szenarien" },
  { datei: "immobilien.json", schluessel: "immobilien" },
  { datei: "darlehen.json", schluessel: "darlehen" },
  { datei: "vermoegenswerte.json", schluessel: "vermoegenswerte" },
  { datei: "vorsorge.json", schluessel: "vorsorge", ersatz: [] },
  { datei: "zeitwerte.jsonl", schluessel: "zeitwerte" },
  { datei: "kategorisierungsregeln.json", schluessel: "kategorisierungsregeln" },
  { datei: "logos.json", schluessel: "logos", ersatz: [] },
  // Fest vergebene Anzeigefarben (z. B. je Vorsorgevertrag); optional, kein Schema.
  { datei: "farben.json", schluessel: "farben", ersatz: {} },
  // Importauftraege (Review 1B.5); nur fuer den Server (stand.mjs NUR_SERVER).
  { datei: "importauftraege.jsonl", schluessel: "importauftraege", ersatz: [] },
].map(Object.freeze));

export const DATEN_DATEIEN = Object.freeze(BESTAND_TEILE.map((teil) => teil.datei));

export function modusAusAdresse(pathname = "") {
  const mandant = pathname.match(/^\/m\/(MND-\d{3})(?:\/|$)/)?.[1] ?? null;
  if (/^\/demo(?:\/|$)/.test(pathname)) return { dataMode: "demo", mandant: null };
  if (/^\/admin(?:\/|$)/.test(pathname)) return { dataMode: "admin", mandant: null };
  return { dataMode: mandant ? "live" : null, mandant };
}

export function normalizeDataMode(value) {
  return value === dataModes.demo.key ? dataModes.demo.key : dataModes.live.key;
}

export function parseJsonl(text, path = "JSONL") {
  return text
    .split(/\r?\n/)
    .map((line, index) => ({ line, number: index + 1 }))
    .filter(({ line }) => line.trim().length > 0)
    .map(({ line, number }) => {
      try {
        return JSON.parse(line);
      } catch (error) {
        throw new Error(`${path}:${number}: ${error.message}`);
      }
    });
}

// Endpunkte des App-Servers (server.mjs). Demo und Echt sind getrennte Bestaende.
export function standUrl() {
  return "./api/v1/stand";
}

export function grunddatenUrl() {
  return "./api/v1/grunddaten";
}

async function fehlerAus(response, url) {
  const grund = await response.json().then((body) => body?.meldung ?? body?.grund).catch(() => null);
  return Object.assign(new Error(`${url}: HTTP ${response.status}${grund ? ` (${grund})` : ""}`), { status: response.status });
}

// Kennung des aktuellen Datenstands auf dem Server.
export async function ladeStand() {
  const url = standUrl();
  const response = await fetch(url, { cache: "no-store" });
  if (!response.ok) throw await fehlerAus(response, url);
  const { stand } = await response.json();
  if (typeof stand !== "string" || !stand) throw new Error(`${url}: keine Standkennung`);
  return stand;
}

// Grunddaten samt Validator-Befund des Servers. Mit stand fragt der Browser
// bedingt (If-None-Match): ist der Stand unveraendert, kommt 304 und hier null.
// Kein Browser-Cache: die Finanzdaten bleiben no-store.
export async function ladeGrunddaten({ dataMode, stand = null } = {}) {
  const url = grunddatenUrl();
  const response = await fetch(url, { cache: "no-store", headers: stand ? { "If-None-Match": `"${stand}"` } : {} });
  if (response.status === 304) return null;
  if (!response.ok) throw await fehlerAus(response, url);
  return bundleAusGrunddaten(await response.json(), dataMode);
}

export function bundleAusGrunddaten(grunddaten, dataMode) {
  const mode = dataModes[normalizeDataMode(dataMode)];
  const { stand, validierung, daten } = grunddaten ?? {};
  if (typeof stand !== "string" || !daten || typeof daten !== "object" || typeof validierung?.valid !== "boolean") {
    throw new Error("Grunddaten unvollstaendig");
  }
  return {
    metadata: {
      bundleVersion: mode.bundleVersion,
      label: mode.label,
      dataMode: mode.key,
      generatedAt: localTodayIso(),
      stand,
      validation: validierung.valid ? "passed" : "failed",
    },
    ...daten,
    validation: { valid: validierung.valid, errors: validierung.errors ?? [] },
    checks: [],
    importfehler: [],
  };
}

export async function loadFinanceData(options = {}) {
  return ladeGrunddaten({ dataMode: options.dataMode });
}
