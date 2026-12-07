// tests/demo-isolation.test.mjs
// Demo-Modus zeigt nur Demo-Dokumente: Dokumentenliste, Dateien, Export und
// Inbox kommen im Demo-Modus nie aus den echten Verzeichnissen, und ein Upload
// landet nicht in der echten Inbox. Temp-Verzeichnis, erfundene Dateien.
import assert from "node:assert/strict";
import { test, before, after } from "node:test";
import http from "node:http";
import { mkdtemp, mkdir, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { createAppServer } from "../app/server.mjs";
import { legeDatenortAn } from "./hilfe-datenort.mjs";
import { belegDateiUrl, belegeApiUrl, exportUrl, hashNachModuswechsel, uploadMoeglich } from "../app/demo-modus.mjs";

let datenort;
let wurzel;
let appDir;
let inboxDir;
let server;
let port;

const DATEIEN = {
  "index.html": "<!doctype html><title>t</title>",
  "Belege/Steuern/echt-bescheid.pdf": "%PDF-echt",
  "data/inbox/echt-auszug.csv": "a;b",
  "data/master/personen.json": "[]",
  "data/demo/personen.json": "[]",
  "data/demo-belege/Konten/KTO-001_Demo/demo-auszug.pdf": "%PDF-demo",
  "data/demo-belege/Sonstiges/boese.html": "<script>alert(1)</script>",
};

before(async () => {
  wurzel = await mkdtemp(join(tmpdir(), "demo-isolation-"));
  datenort = await legeDatenortAn({ mitDemoKopie: false });
  appDir = join(wurzel, "app");
  inboxDir = datenort.orte["MND-001"].inbox;
  for (const [pfad, inhalt] of Object.entries(DATEIEN)) {
    const { master, inbox, belege } = datenort.orte["MND-001"];
    const ziel = pfad.startsWith("data/master/") ? join(master, pfad.slice(12))
      : pfad.startsWith("data/inbox/") ? join(inbox, pfad.slice(11))
        : pfad.startsWith("Belege/") ? join(belege, pfad.slice("Belege/".length))
          : join(appDir, pfad);
    await mkdir(dirname(ziel), { recursive: true });
    await writeFile(ziel, inhalt);
  }
  server = createAppServer({ appDir, env: datenort.env, lokal: true, log: () => {} });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  port = server.address().port;
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
  await datenort.aufraeumen();
  await rm(wurzel, { recursive: true, force: true });
});

function anfrage(pfad, { method = "GET", headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: "127.0.0.1", port, path: pfad, method, headers }, (res) => {
      const teile = [];
      res.on("data", (c) => teile.push(c));
      res.on("end", () => {
        const puffer = Buffer.concat(teile);
        let json = null;
        try { json = JSON.parse(puffer.toString("utf8")); } catch { /* keine JSON-Antwort */ }
        resolve({ status: res.statusCode, body: puffer, json });
      });
    });
    req.on("error", reject);
    if (body !== undefined) req.write(body);
    req.end();
  });
}

test("GET /api/belege listet nur die Demo-Dokumente", async () => {
  const demo = (await anfrage("/demo/api/belege")).json.dateien.map((d) => d.pfad);
  assert.deepEqual(demo, ["Belege/Konten/KTO-001_Demo/demo-auszug.pdf", "Belege/Sonstiges/boese.html"]);
  const echt = (await anfrage("/m/MND-001/api/belege")).json.dateien.map((d) => d.pfad);
  assert.deepEqual(echt, ["Belege/Steuern/echt-bescheid.pdf"]);
});

test("Demo-Dokumente kommen unter data/demo-belege/, ohne ausfuehrbare Typen", async () => {
  const r = await anfrage("/demo/Belege/Konten/KTO-001_Demo/demo-auszug.pdf");
  assert.equal(r.status, 200);
  assert.equal(r.body.toString(), "%PDF-demo");
  assert.equal((await anfrage("/demo/Belege/Sonstiges/boese.html")).status, 404);
  assert.equal((await anfrage("/m/MND-001/data/master/Belege/Steuern/echt-bescheid.pdf")).status, 404);
});

test("Export im Demo-Modus enthaelt keine echten Dokumente", async () => {
  for (const art of ["dokumente", "komplett"]) {
    const zip = (await anfrage(`/demo/api/export/${art}`)).body.toString("latin1");
    assert.match(zip, /demo-auszug\.pdf/, art);
    assert.doesNotMatch(zip, /echt-bescheid/, art);
  }
  assert.match((await anfrage("/m/MND-001/api/export/dokumente")).body.toString("latin1"), /echt-bescheid/);
});

test("Inbox im Demo-Modus: leere Liste, Upload abgelehnt, echte Inbox unberuehrt", async () => {
  const liste = await anfrage("/demo/api/inbox");
  assert.equal(liste.status, 200);
  assert.deepEqual(liste.json.dateien, []);
  const vorher = (await readdir(inboxDir)).sort();
  const r = await anfrage("/demo/api/inbox/demo.csv", {
    method: "PUT",
    headers: { "X-Finanzen-Upload": "1", "X-Finanzen-Schreiben": "1", Origin: `http://127.0.0.1:${port}`, "Content-Length": "1" },
    body: "x",
  });
  assert.equal(r.status, 409);
  assert.equal(r.json.grund, "demo-modus");
  assert.deepEqual((await readdir(inboxDir)).sort(), vorher);
});

test("demo-modus: URLs je Modus", () => {
  assert.equal(belegeApiUrl("live"), "./api/belege");
  assert.equal(belegeApiUrl("demo"), "./api/belege");
  assert.equal(belegDateiUrl("Belege/A B/ä.pdf", "live"), "Belege/A%20B/%C3%A4.pdf");
  assert.equal(belegDateiUrl("Belege/A B/ä.pdf", "demo"), "Belege/A%20B/%C3%A4.pdf");
  for (const art of ["dokumente", "daten", "komplett"]) {
    assert.equal(exportUrl(art, "live"), `./api/export/${art}`);
    assert.equal(exportUrl(art, "demo"), `./api/export/${art}`);
  }
  assert.equal(uploadMoeglich("live", "schreiben"), true);
  assert.equal(uploadMoeglich("live", "lesen"), false);
  assert.equal(uploadMoeglich("live"), false);
  assert.equal(uploadMoeglich("demo", "schreiben"), false);
});

test("hashNachModuswechsel: Auswahl faellt weg, die Seite bleibt", () => {
  assert.equal(hashNachModuswechsel("#/dokumente/Konten/KTO-001_Giro/auszug.pdf"), "#/dokumente");
  assert.equal(hashNachModuswechsel("#/transaktionen/TXN-000123"), "#/transaktionen");
  assert.equal(hashNachModuswechsel("#/vermoegen/immobilien/IMM-001"), "#/vermoegen/immobilien");
  assert.equal(hashNachModuswechsel("#/vorsorge/VS-003"), "#/vorsorge");
  assert.equal(hashNachModuswechsel("#/szenarien/vergleich/SZN-001,SZN-002"), "#/szenarien");
  assert.equal(hashNachModuswechsel("#/termine/fristen"), "#/termine/fristen");
  assert.equal(hashNachModuswechsel("#/administration/checks"), "#/administration/checks");
  assert.equal(hashNachModuswechsel("#/konten/KTO-001"), "#/vermoegen/konten", "altes Konto-Detail liegt unter Vermoegen");
  assert.equal(hashNachModuswechsel("#/uebersicht"), "#/uebersicht");
  assert.equal(hashNachModuswechsel(""), "");
  assert.equal(hashNachModuswechsel("#/admin?benutzer=eltern"), "", "Verwaltungsauswahl gilt nicht fuer einen Bestand");
});
