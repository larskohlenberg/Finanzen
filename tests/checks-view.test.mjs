import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { apiAbwarten, bestandAntwort, demoBuchungen } from "./hilfe-bestand.mjs";

// Die Lese-APIs rechnen ueber den Bestand der App (data), den die Tests aendern.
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
  return {
    ok: true,
    json: async () => JSON.parse(body),
    text: async () => body,
  };
};
await import("../app/i18n.js");
const { kopfleisteModell } = await import("../app/kopfleiste.mjs");

const runtime = await import("../app/runtime.mjs");
const checksView = await import("../app/views/checks.mjs");
const { data, state } = runtime;
appDaten = data;
// Buchungen hat nur der Server; data dient hier als sein Bestand.
Object.assign(data, demoBuchungen());
const { renderChecks } = checksView;
const { verwerfeApiCaches } = await import("../app/api-daten.mjs");
// Die Pruefungen rechnet der Server (GET /api/v1/checks): Antworten verwerfen,
// zeichnen, auf die Antwort warten, erneut zeichnen.
async function checksGezeichnet() {
  verwerfeApiCaches();
  renderChecks();
  await apiAbwarten();
  return renderChecks();
}

test("Checks-View rendert ohne ReferenceError (Transfer- und Konto-Lookups)", async () => {
  // Realistische Transfer-Daten; die Pruefung rechnet der Server.
  data.transfers = [
    {
      transfer_id: "TR-001",
      betrag: "100.00",
      abgang_transaktion_id: "TX-001",
      zugang_transaktion_id: "TX-002",
    },
  ];
  data.transaktionen = [
    {
      transaktion_id: "TX-001",
      ist_transfer: true,
      transfer_id: "TR-001",
      buchungsdatum: "2026-06-01",
      gegenpartei: "Sparkonto",
    },
    {
      transaktion_id: "TX-002",
      ist_transfer: true,
      // Zeigt auf einen anderen Transfer: das Paar ist unvollstaendig und wird gelistet.
      transfer_id: "TR-ANDERS",
      buchungsdatum: "2026-06-01",
      gegenpartei: "Girokonto",
    },
  ];
  data.checks = [
    {
      scope: "konto",
      severity: "review",
      title_key: "checksPage.title",
      detail_key: "checksPage.lead",
      entity_id: data.konten[0]?.konto_id ?? "KON-001",
    },
  ];

  state.view = "checks";

  // Darf NICHT werfen (vorher: ReferenceError: transaktionenById is not defined).
  const html = (await checksGezeichnet());
  assert.equal(typeof html, "string");
  assert.match(html, /TR-001/, "Transfer muss in der Liste erscheinen");
});

test("Checks listen nur unvollstaendige Transfers, der Zaehler zaehlt sie mit", async () => {
  const ok = { transaktion_id: "TX-OK-A", ist_transfer: true, transfer_id: "TR-OK" };
  const okB = { transaktion_id: "TX-OK-B", ist_transfer: true, transfer_id: "TR-OK" };
  data.transfers = [
    { transfer_id: "TR-OK", betrag: "50.00", abgang_transaktion_id: "TX-OK-A", zugang_transaktion_id: "TX-OK-B" },
    { transfer_id: "TR-HALB", betrag: "20.00", abgang_transaktion_id: "TX-OK-A", zugang_transaktion_id: "TX-FEHLT" },
  ];
  data.transaktionen = [...data.transaktionen.filter((tx) => !tx.transaktion_id.startsWith("TX-OK-")), ok, okB];
  data.checks = [];

  const html = (await checksGezeichnet());
  assert.match(html, /TR-HALB/);
  assert.doesNotMatch(html, /TR-OK/, "vollstaendig gepaarte Transfers werden nicht aufgelistet");
  assert.doesNotMatch(html, /page-head/, "eingebettet in die Administration, ohne eigenen Seitenkopf");

  // Den Zaehler der Kopfleiste rechnet der Server (kopfleiste.mjs) ueber denselben Bestand.
  const zaehler = () => kopfleisteModell(data, "2026-10-19").offene_checks;
  const ohneTransfer = (() => { data.transfers = []; return zaehler(); })();
  data.transfers = [{ transfer_id: "TR-HALB", betrag: "20.00", abgang_transaktion_id: "TX-OK-A", zugang_transaktion_id: "TX-FEHLT" }];
  assert.equal(zaehler(), ohneTransfer + 1);
});

test("Administration zeigt Checks und Export als Bereiche", async () => {
  const { renderMasterdata } = await import("../app/views/stammdaten.mjs");
  state.view = "masterdata";
  state.masterSection = "checks";
  let html = renderMasterdata();
  assert.match(html, /data-master-section="checks"/);
  assert.match(html, /data-master-section="export"/);
  assert.match(html, /Prognose-Realismus/);
  state.masterSection = "export";
  html = renderMasterdata();
  assert.match(html, /export-karten/);
});
