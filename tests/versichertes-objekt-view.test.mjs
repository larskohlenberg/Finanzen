// Versichertes Objekt in der Rueckrichtung: Immobilie und Vermoegenswert zeigen
// im Detail die Versicherungen, die auf sie verweisen (vorsorge.immobilie_id bzw.
// vorsorge.vermoegenswert_id), als Link auf den Vertrag. Erfundene Testdaten.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { apiAbwarten, bestandAntwort } from "./hilfe-bestand.mjs";

let appDaten = null;
globalThis.document = { querySelector: () => ({ innerHTML: "" }) };
globalThis.localStorage = { getItem: () => null, setItem: () => {} };
globalThis.window = globalThis;
globalThis.location = { ...globalThis.location, pathname: "/demo/" };
globalThis.fetch = async (path) => {
  const bestand = bestandAntwort(path, { daten: appDaten });
  if (bestand) return bestand;
  const cleanPath = String(path).replace(/^\.\//, "").replace(/\?.*$/, "");
  const body = readFileSync(new URL(`../app/${cleanPath}`, import.meta.url), "utf8");
  return { ok: true, json: async () => JSON.parse(body), text: async () => body };
};
await import("../app/i18n.js");

const { data, state, personenById } = await import("../app/runtime.mjs");
appDaten = data;
const { verwerfeApiCaches } = await import("../app/api-daten.mjs");
const { renderVermoegen } = await import("../app/views/vermoegen.mjs");

async function gezeichnet() {
  verwerfeApiCaches();
  renderVermoegen();
  await apiAbwarten();
  return renderVermoegen();
}

const ANTEIL = [{ person_id: "PER-001", zaehler: 1, nenner: 1 }];
const versicherung = (id, name, extra) => ({ vorsorge_id: id, art: "schutzversicherung", name, person_id: "PER-001", status: "aktiv", kapitalbildend: false, ...extra });

function bestand() {
  Object.assign(data, {
    validation: { valid: true, errors: [] }, importfehler: [], checks: [],
    personen: [{ person_id: "PER-001", name: "Testperson", status: "aktiv" }],
    konten: [], transaktionen: [], transfers: [], regelzahlungen: [], darlehen: [], fristen: [], kategorien: [], kategorisierungsregeln: [],
    immobilien: [{ immobilie_id: "IMM-001", bezeichnung: "Testhaus", eigentumsanteile: ANTEIL, status: "aktiv" }],
    vermoegenswerte: [{ vermoegenswert_id: "VMW-001", typ: "sonstiges", bezeichnung: "Testauto", eigentumsanteile: ANTEIL, status: "aktiv" }],
    zeitwerte: [
      { entitaet: "immobilie", entitaet_id: "IMM-001", feld: "marktwert", standdatum: "2026-01-01", wert: "100000.00", qualitaet: "geschaetzt" },
      { entitaet: "vermoegenswert", entitaet_id: "VMW-001", feld: "marktwert", standdatum: "2026-01-01", wert: "5000.00", qualitaet: "geschaetzt" },
    ],
    vorsorge: [
      versicherung("VS-001", "Kfz alt", { sparte: "kfz", status: "gekuendigt", vermoegenswert_id: "VMW-001" }),
      versicherung("VS-002", "Kfz neu", { sparte: "kfz", vermoegenswert_id: "VMW-001" }),
      versicherung("VS-003", "Gebaeude", { sparte: "wohngebaeude", immobilie_id: "IMM-001" }),
      versicherung("VS-004", "Haftpflicht", { sparte: "haftpflicht" }),
    ],
  });
  personenById.clear();
  for (const p of data.personen) personenById.set(p.person_id, p);
  state.lang = "de";
  state.view = "vermoegen";
  state.heute = "2026-06-01";
  state.klappKacheln = {};
}

test("Immobilie zeigt in den Stammdaten ihre Versicherungen als Link", async (t) => {
  t.after(() => { delete state.heute; state.selectedVermoegenId = ""; });
  bestand();
  state.vermoegenTab = "immobilien";
  state.selectedVermoegenId = "immobilie:IMM-001";
  const html = await gezeichnet();
  const detail = html.slice(html.indexOf("objekt-detail-titel"));
  assert.match(detail, /Versicherungen[\s\S]*<a class="linkish" href="#\/vorsorge\/VS-003" data-action="open-vorsorge" data-vorsorge="VS-003">Gebaeude<\/a>/);
  assert.doesNotMatch(detail, /data-vorsorge="VS-00[124]"/);
});

test("Vermoegenswert zeigt seine Versicherungen, laufende vor gekuendigten", async (t) => {
  t.after(() => { delete state.heute; state.selectedVermoegenId = ""; });
  bestand();
  state.vermoegenTab = "sonstige";
  state.selectedVermoegenId = "vermoegenswert:VMW-001";
  const html = await gezeichnet();
  assert.match(html, /Versicherungen<\/div>/);
  assert.match(html, /data-vorsorge="VS-002">Kfz neu<\/a><br><a[^>]*data-vorsorge="VS-001">Kfz alt<\/a> <span class="muted">Gekündigt<\/span>/);
  assert.doesNotMatch(html, /data-vorsorge="VS-00[34]"/);
});

test("Ohne verweisende Versicherung keine Zeile", async (t) => {
  t.after(() => { delete state.heute; state.selectedVermoegenId = ""; });
  bestand();
  data.vorsorge = data.vorsorge.filter((vs) => !vs.vermoegenswert_id);
  state.vermoegenTab = "sonstige";
  state.selectedVermoegenId = "vermoegenswert:VMW-001";
  assert.doesNotMatch(await gezeichnet(), /Versicherungen<\/div>/);
});
