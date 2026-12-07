// app/demo-modus.mjs
// Browserpfade sind relativ zum Mandanten- oder Demo-Praefix.
import { kodierePfad } from "./belege.mjs";
import { parseRoute, routeFromState } from "./routing.mjs";

// Fester "heute" der Demo: das Ende der Demo-Buchungen. So passt die Demo zu
// jedem Datum (Kennzahlen, Faelligkeiten, Checks), statt mit der Zeit zu veralten.
export const DEMO_STICHTAG = "2026-06-30";

export function belegeApiUrl() {
  return "./api/belege";
}

export function belegDateiUrl(pfad) {
  return kodierePfad(String(pfad ?? ""));
}

export function exportUrl(art) {
  return `./api/export/${art}`;
}

export function uploadMoeglich(dataMode, recht) {
  return dataMode === "live" && recht === "schreiben";
}

export function zielBeimBestandswechsel({ setting, value, dataMode, mandant, mandanten, zuletzt, hash }) {
  const neuerHash = hashNachModuswechsel(hash);
  if (setting === "data-mode" && value === "demo") {
    return dataMode === "demo" ? null : `/demo/${neuerHash}`;
  }
  const ziel = setting === "mandant"
    ? mandanten.find((m) => m.id === value)
    : mandanten.find((m) => m.id === zuletzt) ?? mandanten[0];
  if (!ziel || ziel.id === mandant || !/^MND-\d{3}$/.test(ziel.id)) return null;
  return `/m/${ziel.id}/${neuerHash}`;
}

// Rueckweg aus der Verwaltung: zum zuletzt genutzten erlaubten Mandanten,
// sonst zum ersten; ohne Mandantenrecht (reiner Admin) in die Demo.
export function zielAusVerwaltung({ mandanten, zuletzt }) {
  return zielBeimBestandswechsel({ setting: "data-mode", value: "live", dataMode: "admin", mandant: null, mandanten, zuletzt, hash: "" }) ?? "/demo/";
}

// Nach dem Wechsel zwischen Echt und Demo: dieselbe Seite und derselbe Reiter,
// aber ohne ausgewaehlten Datensatz, Filter oder Dokument; die gehoeren zum
// anderen Bestand.
const BEHALTEN = ["view", "masterSection", "vermoegenTab", "vorsorgeTab", "termineTab"];

export function hashNachModuswechsel(hash) {
  if (!String(hash ?? "").replace(/^#\/?/, "")) return "";
  const route = parseRoute(hash);
  if (route.view === "admin") return "";
  return routeFromState(Object.fromEntries(BEHALTEN.filter((k) => route[k] !== undefined).map((k) => [k, route[k]])));
}
