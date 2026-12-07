import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

globalThis.document = { querySelector: () => null };
globalThis.window = { location: { pathname: "/admin/" } };
globalThis.localStorage = { getItem: () => null };
Function("window", readFileSync(new URL("../app/i18n.js", import.meta.url), "utf8"))(window);
const benutzer = [
  { name: "eltern", anzeigename: "Eltern", admin: false, rechte: { "MND-001": "lesen", "MND-002": "lesen" } },
];
const mandanten = [{ id: "MND-001", name: "Haushalt" }, { id: "MND-002", name: "Eltern" }];
const aufrufe = [];
globalThis.fetch = async (pfad, optionen = {}) => {
  aufrufe.push({ pfad, optionen });
  if (optionen.method === "POST") return { ok: true, json: async () => ({ stand: "nachher" }) };
  return { ok: true, json: async () => ({ stand: "vorher", benutzer, mandanten }) };
};

const { ladeVerwaltung, renderVerwaltung, aendereBenutzerrecht } = await import("../app/views/admin.mjs");

test("Verwaltung rendert jedes Recht in der Mandantenspalte", async () => {
  await ladeVerwaltung();
  const html = renderVerwaltung();
  assert.match(html, /Haushalt/);
  assert.match(html, /data-admin-benutzer="eltern" data-admin-recht="MND-002"[\s\S]*?<option value="lesen" selected>/);
  assert.match(html, /seit 90 Tagen nicht angemeldet/);
});

test("Rechte aendern sendet Stand und vollstaendige Rechtekarte", async () => {
  await ladeVerwaltung();
  await aendereBenutzerrecht("eltern", "MND-002", "schreiben");
  const { pfad, optionen } = aufrufe.find(({ optionen }) => optionen.method === "POST");
  assert.equal(pfad, "./api/benutzer");
  assert.equal(optionen.headers["X-Finanzen-Schreiben"], "1");
  assert.deepEqual(JSON.parse(optionen.body), {
    stand: "vorher", aktion: "setzen", name: "eltern", anzeigename: "Eltern", admin: false,
    rechte: { "MND-001": "lesen", "MND-002": "schreiben" },
  });
});
