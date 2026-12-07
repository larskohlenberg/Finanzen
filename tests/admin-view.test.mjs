import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test, { beforeEach } from "node:test";

globalThis.document = { querySelector: () => null };
globalThis.window = { location: { pathname: "/admin/" } };
globalThis.localStorage = { getItem: () => null };
// Formular-Attrappe: werte statt echter Felder.
globalThis.FormData = class {
  constructor(formular) { this.formular = formular; }
  get(name) { return this.formular.werte[name] ?? null; }
};
Function("window", readFileSync(new URL("../app/i18n.js", import.meta.url), "utf8"))(window);

const grundbenutzer = () => [
  { name: "verwalter", anzeigename: "Verwaltung", admin: true, rechte: {}, zuletzt_gesehen: new Date().toISOString() },
  { name: "eltern", anzeigename: "Eltern", admin: false, rechte: { "MND-001": "lesen", "MND-002": "lesen" }, zuletzt_gesehen: new Date().toISOString() },
  { name: "mitglied", anzeigename: "Mitglied", admin: false, rechte: { "MND-001": "schreiben" } },
];
const grundmandanten = () => [
  { id: "MND-001", name: "Haushalt", angelegt: "2026-01-01" },
  { id: "MND-002", name: "Eltern", angelegt: "2026-02-01" },
];
let api;
let aufrufe;
globalThis.fetch = async (pfad, optionen = {}) => {
  aufrufe.push({ pfad, optionen });
  if (optionen.method === "POST") return { ok: api.status === 200, status: api.status, json: async () => ({ stand: "nachher", meldung: api.meldung }) };
  return { ok: true, json: async () => ({ stand: "vorher", benutzer: api.benutzer, mandanten: api.mandanten }) };
};

const { ladeVerwaltung, renderVerwaltung, aendereBenutzerrecht, oeffneAuswahl, verwaltungAendern, verwaltungKlick, verwaltungHinzufuegen, verwaltungFilter } = await import("../app/views/admin.mjs");
const { state } = await import("../app/runtime.mjs");

const posts = () => aufrufe.filter(({ optionen }) => optionen.method === "POST");
const body = (aufruf) => JSON.parse(aufruf.optionen.body);
// Klick-Attrappe: closest liefert das Element, wenn das Attribut passt.
const klick = (attribut, dataset) => ({ closest: (auswahl) => (auswahl === `[${attribut}]` ? { dataset } : null) });
const formular = (art, bezug, werte) => ({ dataset: { adminHinzufuegen: art, adminBezug: bezug }, werte });

beforeEach(async () => {
  api = { status: 200, benutzer: grundbenutzer(), mandanten: grundmandanten() };
  aufrufe = [];
  state.adminAuswahl = null;
  verwaltungFilter({ dataset: { adminListenfilter: "benutzer" }, value: "" });
  verwaltungFilter({ dataset: { adminListenfilter: "mandanten" }, value: "" });
  await ladeVerwaltung();
});

test("Listen: Benutzer und Mandanten ohne Spalte je Mandant", () => {
  const html = renderVerwaltung();
  assert.match(html, /data-admin-oeffne="benutzer" data-admin-id="eltern"/);
  assert.match(html, /data-admin-oeffne="mandant" data-admin-id="MND-002"/);
  assert.match(html, /seit 90 Tagen nicht angemeldet/);
  assert.doesNotMatch(html, /data-admin-recht=/);
  assert.match(html, /data-admin-eintragen/);
  assert.match(html, /neuer-mandant/);
  // Kacheln stehen im Abstandscontainer wie auf den anderen Seiten.
  assert.match(html, /<div class="stack">\s*<section class="panel panel-pad klapp-panel/);
});

test("Benutzerliste filtert nach Name und Anzeigename", () => {
  verwaltungFilter({ dataset: { adminListenfilter: "benutzer" }, value: "elt" });
  const html = renderVerwaltung();
  assert.match(html, /data-admin-id="eltern"/);
  assert.doesNotMatch(html, /data-admin-id="mitglied"/);
  // Keine Treffer: eine Tabellenzeile ueber alle Spalten, kein Absatz im tbody.
  verwaltungFilter({ dataset: { adminListenfilter: "benutzer" }, value: "zzz" });
  const leer = renderVerwaltung();
  assert.match(leer, /<tbody><tr><td colspan="4" class="muted">[^<]+<\/td><\/tr><\/tbody>/);
  assert.doesNotMatch(leer, /<tbody>\s*<p/);
  verwaltungFilter({ dataset: { adminListenfilter: "benutzer" }, value: "" });
});

test("Mit 500 Mandanten und 50 Benutzern bleiben die Listen schlank", () => {
  api.mandanten = Array.from({ length: 500 }, (_, i) => ({ id: `MND-${String(i + 1).padStart(3, "0")}`, name: `Haushalt ${i + 1}`, angelegt: "2026-01-01" }));
  api.benutzer = Array.from({ length: 50 }, (_, i) => ({ name: `benutzer${i}`, anzeigename: `Person ${i}`, admin: false, rechte: { "MND-001": "lesen" } }));
  return ladeVerwaltung().then(() => {
    const html = renderVerwaltung();
    assert.doesNotMatch(html, /MND-500/);
    assert.doesNotMatch(html, /<th scope="col">Haushalt/);
    assert.ok((html.match(/data-admin-oeffne="mandant"/g) ?? []).length <= 100);
    assert.match(html, /<tr><td colspan="4" class="muted">[^<]*weitere Einträge ausgeblendet/);
    assert.doesNotMatch(html, /colspan="9"/);
    verwaltungFilter({ dataset: { adminListenfilter: "mandanten" }, value: "MND-500" });
    assert.match(renderVerwaltung(), /data-admin-id="MND-500"/);
  });
});

test("Benutzer-Detail zeigt nur vorhandene Rechte; Recht setzen sendet die vollstaendige Rechtekarte", async () => {
  oeffneAuswahl("benutzer", "eltern");
  const html = renderVerwaltung();
  assert.match(html, /data-admin-recht="MND-002"/);
  assert.doesNotMatch(html, /data-admin-benutzer="mitglied"/);
  assert.match(html, /data-admin-zurueck/);
  await verwaltungAendern({ dataset: { adminBenutzer: "eltern", adminRecht: "MND-002" }, value: "schreiben" });
  assert.equal(posts().length, 1);
  const { pfad, optionen } = posts()[0];
  assert.equal(pfad, "./api/benutzer");
  assert.equal(optionen.headers["X-Finanzen-Schreiben"], "1");
  assert.deepEqual(body(posts()[0]), {
    stand: "vorher", aktion: "setzen", name: "eltern", anzeigename: "Eltern", admin: false,
    rechte: { "MND-001": "lesen", "MND-002": "schreiben" },
  });
});

test("Recht entziehen im Benutzer-Detail: ein POST ohne dieses Recht", async () => {
  oeffneAuswahl("benutzer", "eltern");
  await verwaltungKlick(klick("data-admin-entziehen", { adminBenutzer: "eltern", adminRecht: "MND-001" }));
  assert.equal(posts().length, 1);
  assert.deepEqual(body(posts()[0]).rechte, { "MND-002": "lesen" });
});

test("Mandant-Detail: Benutzer mit Recht, Setzen und Entziehen betreffen genau einen Benutzer", async () => {
  oeffneAuswahl("mandant", "MND-001");
  const html = renderVerwaltung();
  assert.match(html, /data-admin-benutzer="eltern" data-admin-recht="MND-001"/);
  assert.match(html, /data-admin-benutzer="mitglied" data-admin-recht="MND-001"/);
  assert.doesNotMatch(html, /data-admin-benutzer="verwalter" data-admin-recht/);
  await verwaltungAendern({ dataset: { adminBenutzer: "mitglied", adminRecht: "MND-001" }, value: "lesen" });
  assert.equal(posts().length, 1);
  assert.equal(body(posts()[0]).name, "mitglied");
  assert.deepEqual(body(posts()[0]).rechte, { "MND-001": "lesen" });
  await verwaltungKlick(klick("data-admin-entziehen", { adminBenutzer: "eltern", adminRecht: "MND-001" }));
  assert.equal(posts().length, 2);
  assert.equal(body(posts()[1]).name, "eltern");
  assert.deepEqual(body(posts()[1]).rechte, { "MND-002": "lesen" });
});

test("Hinzufuegen im Benutzer-Detail ueber die Vorschlagsliste (Name oder Kennung)", async () => {
  state.adminAuswahl = null;
  api.benutzer = [{ name: "mitglied", anzeigename: "Mitglied", admin: false, rechte: { "MND-001": "lesen" } }];
  await ladeVerwaltung();
  oeffneAuswahl("benutzer", "mitglied");
  const html = renderVerwaltung();
  assert.match(html, /<datalist id="admin-vorschlaege-mandant"><option value="Eltern \(MND-002\)">/);
  assert.doesNotMatch(html, /option value="Haushalt \(MND-001\)"/);
  await verwaltungHinzufuegen(formular("mandant", "mitglied", { ziel: "Eltern (MND-002)", recht: "schreiben" }));
  assert.equal(posts().length, 1);
  assert.deepEqual(body(posts()[0]).rechte, { "MND-001": "lesen", "MND-002": "schreiben" });
  await verwaltungHinzufuegen(formular("mandant", "mitglied", { ziel: "mnd-002", recht: "lesen" }));
  assert.deepEqual(body(posts()[1]).rechte, { "MND-001": "lesen", "MND-002": "lesen" });
});

test("Hinzufuegen im Mandant-Detail ueber die Vorschlagsliste", async () => {
  oeffneAuswahl("mandant", "MND-002");
  const html = renderVerwaltung();
  assert.match(html, /<option value="Mitglied \(mitglied\)">/);
  assert.doesNotMatch(html, /<option value="Eltern \(eltern\)">/);
  await verwaltungHinzufuegen(formular("benutzer", "MND-002", { ziel: "Mitglied (mitglied)", recht: "lesen" }));
  assert.equal(posts().length, 1);
  assert.equal(body(posts()[0]).name, "mitglied");
  assert.deepEqual(body(posts()[0]).rechte, { "MND-001": "schreiben", "MND-002": "lesen" });
});

test("Unbekannte Eingabe oder schon vergebenes Recht speichert nichts und zeigt einen Hinweis", async () => {
  oeffneAuswahl("benutzer", "eltern");
  await verwaltungHinzufuegen(formular("mandant", "eltern", { ziel: "Gibt es nicht", recht: "lesen" }));
  await verwaltungHinzufuegen(formular("mandant", "eltern", { ziel: "MND-001", recht: "lesen" }));
  await verwaltungHinzufuegen(formular("mandant", "eltern", { ziel: "", recht: "lesen" }));
  assert.equal(posts().length, 0);
  assert.match(renderVerwaltung(), /Keine passende Auswahl gefunden, es wurde nichts gespeichert/);
});

test("409: Hinweis und Neuladen, 422: Meldung des Servers", async () => {
  oeffneAuswahl("benutzer", "eltern");
  api.status = 409;
  const vorher = aufrufe.length;
  await aendereBenutzerrecht("eltern", "MND-002", "schreiben");
  assert.match(renderVerwaltung(), /Inzwischen geändert, neu geladen/);
  assert.ok(aufrufe.slice(vorher).some(({ optionen }) => !optionen.method), "neu geladen");
  api.status = 422;
  api.meldung = "Ungueltiges Recht";
  await aendereBenutzerrecht("eltern", "MND-002", "schreiben");
  assert.match(renderVerwaltung(), /Ungueltiges Recht/);
});

test("Zurueck zur Liste und unbekannte Auswahl", async () => {
  oeffneAuswahl("benutzer", "eltern");
  await verwaltungKlick(klick("data-admin-zurueck", {}));
  assert.equal(state.adminAuswahl, null);
  assert.match(renderVerwaltung(), /data-admin-eintragen/);
  oeffneAuswahl("mandant", "MND-999");
  assert.match(renderVerwaltung(), /Eintrag nicht gefunden/);
});
