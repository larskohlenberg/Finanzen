import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { zielAusVerwaltung, zielBeimBestandswechsel } from "../app/demo-modus.mjs";
import { bestandAntwort } from "./hilfe-bestand.mjs";

const mandanten = [{ id: "MND-001", name: "Haushalt" }, { id: "MND-002", name: "Eltern" }];

test("Wechsel behaelt Seite und Reiter, verwirft die Auswahl", () => {
  const basis = { mandanten, mandant: "MND-001", dataMode: "live", hash: "#/vermoegen/konten/KTO-001" };
  assert.equal(zielBeimBestandswechsel({ ...basis, setting: "mandant", value: "MND-002" }), "/m/MND-002/#/vermoegen/konten");
  assert.equal(zielBeimBestandswechsel({ ...basis, setting: "mandant", value: "MND-009" }), null);
  assert.equal(zielBeimBestandswechsel({ ...basis, setting: "data-mode", value: "demo" }), "/demo/#/vermoegen/konten");
  assert.equal(zielBeimBestandswechsel({ ...basis, dataMode: "demo", mandant: null, setting: "data-mode", value: "live", zuletzt: "MND-002" }), "/m/MND-002/#/vermoegen/konten");
  assert.equal(zielBeimBestandswechsel({ ...basis, dataMode: "demo", mandant: null, setting: "data-mode", value: "live", zuletzt: "MND-009" }), "/m/MND-001/#/vermoegen/konten");
});

test("Rueckweg aus der Verwaltung fuehrt zum zuletzt genutzten erlaubten Mandanten", () => {
  assert.equal(zielAusVerwaltung({ mandanten, zuletzt: "MND-002" }), "/m/MND-002/");
  assert.equal(zielAusVerwaltung({ mandanten, zuletzt: "MND-009" }), "/m/MND-001/");
  assert.equal(zielAusVerwaltung({ mandanten, zuletzt: null }), "/m/MND-001/");
  assert.equal(zielAusVerwaltung({ mandanten: [], zuletzt: "MND-001" }), "/demo/");
});

test("Mandantenauswahl steht in der Seitenleiste, nur bei mehreren erlaubten Mandanten", async () => {
  globalThis.document = { querySelector: () => null };
  globalThis.window = { location: { pathname: "/m/MND-001/" } };
  globalThis.localStorage = { getItem: () => null, setItem() {} };
  Function("window", readFileSync(new URL("../app/i18n.js", import.meta.url), "utf8"))(window);
  globalThis.fetch = async (pfad) => pfad === "./api/ich"
    ? { ok: true, json: async () => ({ mandanten: [mandanten[0]], admin: true }) }
    : bestandAntwort(pfad);
  const { renderTopbar, renderSidebar, renderTabbar } = await import("../app/rahmen.mjs");
  const { state, navItems, t } = await import("../app/runtime.mjs");
  state.settingsMenuOpen = true;
  // Ein Mandant: keine Auswahl, der Name steht im Fuss der Seitenleiste.
  assert.doesNotMatch(renderSidebar(), /data-setting="mandant"/);
  assert.match(renderSidebar(), /Mandant · Haushalt/);
  state.ich.mandanten = [...mandanten, { id: "MND-003", name: "Anderer" }];
  const leiste = renderSidebar();
  assert.match(leiste, /<select id="mandantenwahl-sidebar" data-setting="mandant">/);
  // Sortiert nach Anzeigename, der aktive Mandant gewaehlt, kein Eintrag im Zahnrad, keine Fusszeile.
  assert.match(leiste, /<option value="MND-003">Anderer<\/option>\s*<option value="MND-002">Eltern<\/option>\s*<option value="MND-001" selected>Haushalt<\/option>/);
  assert.doesNotMatch(leiste, /Mandant · /);
  assert.ok(leiste.indexOf('class="brand"') < leiste.indexOf("mandantenwahl") && leiste.indexOf("mandantenwahl") < leiste.indexOf('class="nav"'));
  assert.doesNotMatch(renderTopbar(), /data-setting="mandant"/);
  // Schmale Bildschirme: oben im Mehr-Menue der Tab-Leiste.
  state.moreMenuOpen = true;
  assert.match(renderTabbar(), /tabbar-more-menu">\s*<div class="mandantenwahl[^"]*">[\s\S]*?id="mandantenwahl-mobil"/);
  state.moreMenuOpen = false;
  // Demo: leere Vorauswahl.
  state.dataMode = "demo";
  assert.match(renderSidebar(), /<option value="" selected disabled>Mandant wählen …<\/option>/);
  state.dataMode = "live";
  state.dataMode = "admin";
  assert.match(renderTopbar(), /<a href="\/m\/MND-001\/" class="chip neutral linkish">Zurück zur App<\/a>/);
  assert.doesNotMatch(renderTopbar(), /href="\/admin\/"/);
  state.dataMode = "live";
  assert.doesNotMatch(renderTopbar(), /Zurück zur App/);
  // Logs steht im Echtmodus direkt unter der Administration.
  const ids = navItems.map(([id]) => id);
  assert.equal(ids.at(-1), "zugaenge");
  assert.equal(ids.at(-2), "masterdata");
  assert.equal(t(navItems.at(-1)[1]), "Logs");
});
