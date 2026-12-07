import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { bestandAntwort } from "./hilfe-bestand.mjs";

globalThis.document = { querySelector: () => ({ innerHTML: "" }) };
globalThis.localStorage = { getItem: () => null, setItem: () => {} };
globalThis.window = globalThis;
globalThis.location = { ...globalThis.location, pathname: "/demo/" };
globalThis.fetch = async (path) => {
  const bestand = bestandAntwort(path);
  if (bestand) return bestand;
  const cleanPath = String(path).replace(/^\.\//, "").replace(/\?.*$/, "");
  const body = readFileSync(new URL(`../app/${cleanPath}`, import.meta.url), "utf8");
  return {
    ok: true,
    json: async () => JSON.parse(body),
    text: async () => body,
  };
};
await import("../app/i18n.js");

const runtime = await import("../app/runtime.mjs");
const regelzahlungenView = await import("../app/views/regelzahlungen.mjs");
const { data, state } = runtime;
const { renderRegelzahlungen } = regelzahlungenView;

test("Regelzahlungs-Liste rendert Eintrag mit formatiertem Betrag", () => {
  data.regelzahlungen = [
    {
      regelzahlung_id: "RZ-001",
      bezeichnung: "Gehalt Lena",
      betrag: "3200.00",
      rhythmus_einheit: "monat",
      rhythmus_intervall: 1,
      anker_datum: "2026-07-01",
      status: "bestaetigt",
      kategorie_id: "KAT-001",
    },
  ];

  state.view = "termine";

  const html = renderRegelzahlungen();
  assert.match(html, /Gehalt Lena/, "Bezeichnung must appear in the list");
  assert.match(html, /3\.200/, "Betrag must be rendered as money (3.200)");
});

test("Regelzahlungs-Liste zeigt das Konto, von dem gezahlt wird", () => {
  data.konten = [{ konto_id: "KTO-001", name: "Testgiro", kontotyp: "giro", inhaber_person_ids: [], liquiditaetsrelevant: true, status: "aktiv" }];
  data.regelzahlungen = [
    { regelzahlung_id: "RZ-001", bezeichnung: "Versicherung", betrag: "-100.00", rhythmus_einheit: "jahr", rhythmus_intervall: 1, anker_datum: "2026-07-01", status: "bestaetigt", konto_id: "KTO-001" },
    { regelzahlung_id: "RZ-002", bezeichnung: "Ohne Konto", betrag: "-10.00", rhythmus_einheit: "monat", rhythmus_intervall: 1, anker_datum: "2026-07-01", status: "bestaetigt" },
  ];
  state.view = "termine";
  state.lang = "de";
  const html = renderRegelzahlungen();
  assert.match(html, /<th>Konto<\/th>/);
  assert.match(html, /id="regelzahlung-RZ-001"[\s\S]*?Testgiro[\s\S]*?<\/tr>/);
  assert.match(html, /id="regelzahlung-RZ-002"[\s\S]*?class="muted">—[\s\S]*?<\/tr>/);
});

test("Regelzahlungen zeigen die ID und markieren die angesteuerte Zeile", () => {
  // Ids ohne Buchungen im Demobestand: sonst bestimmen dessen Buchungen "ueberfaellig".
  data.regelzahlungen = [
    { regelzahlung_id: "RZ-901", bezeichnung: "Erste", betrag: "-10.00", rhythmus_einheit: "monat", rhythmus_intervall: 1, anker_datum: "2026-07-01", status: "bestaetigt" },
    { regelzahlung_id: "RZ-902", bezeichnung: "Zweite", betrag: "-20.00", rhythmus_einheit: "monat", rhythmus_intervall: 1, anker_datum: "2026-07-01", status: "bestaetigt" },
  ];
  state.view = "termine";
  state.selectedRegelzahlungId = "RZ-902";
  const html = renderRegelzahlungen();
  // Die interne ID steht nachrangig unter dem Namen.
  assert.match(html, /id="regelzahlung-RZ-901" class="">[\s\S]*?Erste<div class="id-zeile muted">RZ-901<\/div>/);
  assert.match(html, /id="regelzahlung-RZ-902" class="angesteuert" aria-current="true">[\s\S]*?Zweite<div class="id-zeile muted">RZ-902<\/div>/);
  assert.match(html, /aria-sort="ascending"><button class="linkish sort-th" data-action="rz-sort" data-sort="bezeichnung">/);
  state.selectedRegelzahlungId = "";
});

test("Regelzahlungen zeigen die Gueltigkeit in Monaten und den Status nur als Symbol mit Tooltip", () => {
  data.regelzahlungen = [
    { regelzahlung_id: "RZ-901", bezeichnung: "Befristet", betrag: "100.00", rhythmus_einheit: "monat", rhythmus_intervall: 1, anker_datum: "2027-01-28", aktiv_bis: "2028-03-31", status: "bestaetigt" },
    { regelzahlung_id: "RZ-902", bezeichnung: "Offen", betrag: "-20.00", rhythmus_einheit: "monat", rhythmus_intervall: 1, anker_datum: "2026-07-01", status: "bestaetigt" },
  ];
  state.view = "termine";
  state.lang = "de";
  const html = renderRegelzahlungen();
  assert.match(html, /<th>Gültig<\/th>/);
  const zeile = (id) => html.match(new RegExp(`id="regelzahlung-${id}"[\\s\\S]*?</tr>`))[0];
  assert.match(zeile("RZ-901"), /<td>1\/2027 – 3\/2028<\/td>/);
  assert.match(zeile("RZ-902"), /<td>ab 7\/2026<\/td>/);
  // Bestaetigt: nur der Haken, das Wort steht im Tooltip und fuer Screenreader im aria-label.
  assert.match(zeile("RZ-901"), /<span class="chip success status-marke" title="Bestätigt" aria-label="Bestätigt"><svg/);
  assert.doesNotMatch(zeile("RZ-901"), /<\/svg>Bestätigt/);
  assert.doesNotMatch(zeile("RZ-901"), /bis 31\.3\.2028/);
});

test("Regelzahlungen zeigen den Betragsverlauf: heutiger Betrag, darunter der vorige, alles im Tooltip", () => {
  data.regelzahlungen = [
    { regelzahlung_id: "RZ-001", bezeichnung: "Mit Verlauf", betrag: "-130.00", betrag_verlauf: [{ bis: "2024-11-30", betrag: "-115.00" }, { bis: "2025-11-30", betrag: "-122.50" }], rhythmus_einheit: "monat", rhythmus_intervall: 1, anker_datum: "2024-01-01", status: "bestaetigt" },
    { regelzahlung_id: "RZ-002", bezeichnung: "Kuenftig", betrag: "-60.00", betrag_verlauf: [{ bis: "2099-12-31", betrag: "-50.00" }], rhythmus_einheit: "monat", rhythmus_intervall: 1, anker_datum: "2024-01-01", status: "bestaetigt" },
  ];
  state.view = "termine";
  state.lang = "de";
  const html = renderRegelzahlungen();
  const zeile = (id) => html.match(new RegExp(`id="regelzahlung-${id}"[\\s\\S]*?</tr>`))[0];
  assert.match(zeile("RZ-001"), /-130,00\s€<div class="id-zeile muted" title="Betragsverlauf\nbis 30\.11\.2024: -115,00\s€\nbis 30\.11\.2025: -122,50\s€\nab 1\.12\.2025: -130,00\s€">bis 30\.11\.2025: -122,50\s€<\/div>/);
  // Eine schon bekannte kuenftige Aenderung: heute gilt noch der alte Betrag, darunter der neue.
  assert.match(zeile("RZ-002"), /-50,00\s€<div[^>]*>ab 1\.1\.2100: -60,00\s€</);
});
