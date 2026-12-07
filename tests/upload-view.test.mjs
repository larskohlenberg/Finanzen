// tests/upload-view.test.mjs
// Upload-Ansicht: Route, i18n-Schluessel in beiden Sprachen, Verdrahtung.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { routeFromState, parseRoute } from "../app/routing.mjs";

globalThis.window = globalThis;
await import("../app/i18n.js");

function t(lang, path) {
  let current = window.FINANCE_I18N[lang];
  for (const part of path.split(".")) current = current?.[part];
  return typeof current === "string" ? current : undefined;
}

test("Route #/hochladen <-> View upload", () => {
  assert.equal(routeFromState({ view: "upload" }), "#/hochladen");
  assert.deepEqual(parseRoute("#/hochladen"), { view: "upload" });
});

test("Upload-Texte existieren in de und en", () => {
  const schluessel = [
    "nav.upload",
    "uploadPage.title", "uploadPage.lead", "uploadPage.hinweis",
    "uploadPage.dropTitle", "uploadPage.dropHint", "uploadPage.choose",
    "uploadPage.queueTitle", "uploadPage.inboxTitle", "uploadPage.inboxEmpty",
    "uploadPage.inboxLoading", "uploadPage.refresh", "uploadPage.apiUnavailable",
    "uploadPage.neuerName",
    "uploadPage.status.wartet", "uploadPage.status.laedt", "uploadPage.status.hochgeladen",
    "uploadPage.status.vorhanden", "uploadPage.status.abgelehnt",
    "uploadPage.grund.dateiname-ungueltig", "uploadPage.grund.endung-nicht-erlaubt",
    "uploadPage.grund.zu-gross", "uploadPage.grund.kopfzeile-fehlt",
    "uploadPage.grund.origin-abgelehnt", "uploadPage.grund.api-fehlt",
    "uploadPage.grund.netzwerk", "uploadPage.grund.serverfehler",
    "uploadPage.grund.heic-konverter-fehlt", "uploadPage.grund.heic-unlesbar",
  ];
  for (const lang of ["de", "en"]) {
    for (const key of schluessel) assert.ok(t(lang, key), `${key} fehlt in ${lang}`);
  }
  assert.equal(t("de", "nav.upload"), "Hochladen");
  assert.equal(t("en", "nav.upload"), "Upload");
  // Hinweistext nennt Bilder und die HEIC-Umwandlung
  assert.match(t("de", "uploadPage.dropHint"), /HEIC.*JPEG/);
  assert.match(t("en", "uploadPage.dropHint"), /HEIC.*JPEG/);
});

test("Upload-Ansicht ist im Menue und in main.js verdrahtet", async () => {
  const runtime = await readFile(new URL("../app/runtime.mjs", import.meta.url), "utf8");
  const main = await readFile(new URL("../app/main.js", import.meta.url), "utf8");
  const view = await readFile(new URL("../app/views/upload.mjs", import.meta.url), "utf8");
  assert.match(runtime, /\["upload", "nav\.upload", "upload"\]/);
  assert.match(main, /renderUpload\(\)/);
  assert.match(view, /"X-Finanzen-Upload": "1"/);
  assert.match(view, /type="file" multiple/);
  assert.match(view, /vorpruefeDatei/);
  assert.match(view, /accept="\$\{escapeHtml\(ACCEPT\)\}"/);
  assert.match(view, /ERLAUBTE_ENDUNGEN\.map/, "accept folgt den gemeinsamen Upload-Regeln (inkl. Bilder)");
});

test("Leser sehen die Inbox ohne Upload-Bedienung", async (t) => {
  const { bestandAntwort } = await import("./hilfe-bestand.mjs");
  const vorher = { document: globalThis.document, location: globalThis.location, localStorage: globalThis.localStorage, fetch: globalThis.fetch };
  t.after(() => Object.assign(globalThis, vorher));
  globalThis.document = { querySelector: () => null };
  globalThis.location = { pathname: "/m/MND-001/" };
  globalThis.localStorage = { getItem: () => null, setItem: () => {} };
  const ich = { admin: false, mandanten: [{ id: "MND-001", recht: "lesen" }, { id: "MND-002", recht: "schreiben" }] };
  globalThis.fetch = async (pfad) => {
    if (pfad === "./api/ich") return Response.json(ich);
    if (pfad === "./api/inbox") return Response.json({
      dateien: [{ name: "probe.csv", groesse: 12, geaendert: "2026-01-01T00:00:00Z" }],
    });
    if (pfad === "./api/v1/importe") return Response.json({ auftraege: [] });
    return bestandAntwort(pfad);
  };
  const { ladeInbox, renderUpload } = await import("../app/views/upload.mjs");
  await ladeInbox(() => {});
  assert.match(renderUpload(), /probe\.csv/);
  assert.doesNotMatch(renderUpload(), /data-upload-drop|data-upload-input|upload-choose/);
  ich.mandanten[0].recht = "schreiben";
  const { state } = await import("../app/runtime.mjs");
  state.ich = ich;
  assert.match(renderUpload(), /data-upload-input/);
});
