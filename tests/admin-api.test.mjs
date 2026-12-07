import assert from "node:assert/strict";
import { mkdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createAppServer } from "../app/server.mjs";
import { hole, legeDatenortAn, starte } from "./hilfe-datenort.mjs";

const appDir = fileURLToPath(new URL("../app/", import.meta.url));
const benutzer = [
  { name: "verwalter", anzeigename: "Verwaltung", admin: true, rechte: {} },
  { name: "mitglied", anzeigename: "Mitglied", admin: false, rechte: { "MND-001": "schreiben" } },
  { name: "eltern", anzeigename: "Eltern", admin: false, rechte: { "MND-002": "lesen" } },
];

async function mitServer(t) {
  const ort = await legeDatenortAn({ mandanten: ["MND-001", "MND-002"], zugang: { benutzer } });
  t.after(() => ort.aufraeumen());
  const s = await starte(createAppServer({ appDir, env: ort.env, proxyIp: "127.0.0.1", log: () => {} }));
  t.after(() => new Promise((resolve) => s.close(resolve)));
  return { s, ort };
}

const zugang = (s) => hole(s, "/admin/api/zugang", { als: "verwalter" });
const post = (s, daten, kopf = {}) => hole(s, "/admin/api/benutzer", {
  als: "verwalter", methode: "POST", rumpf: JSON.stringify(daten),
  kopf: { "Content-Type": "application/json", ...kopf },
});
const setzen = (stand) => ({ stand, aktion: "setzen", ...benutzer[2], rechte: { "MND-002": "schreiben" } });

test("nur Admins; reiner Admin sieht keine Bestandsdaten", async (t) => {
  const { s } = await mitServer(t);
  assert.equal((await hole(s, "/admin/api/zugang", { als: "mitglied" })).status, 404);
  assert.equal((await zugang(s)).status, 200);
  assert.equal((await hole(s, "/m/MND-001/api/v1/stand", { als: "verwalter" })).status, 404);
});

test("Rechte setzen protokolliert und wirkt sofort", async (t) => {
  const { s } = await mitServer(t);
  const { stand } = await (await zugang(s)).json();
  assert.equal((await post(s, setzen(stand))).status, 200);
  const { zeilen } = await (await hole(s, "/admin/api/protokoll?tage=30", { als: "verwalter" })).json();
  assert.ok(zeilen.some((z) => z.ereignis === "rechte-geaendert" && z.grund === "eltern:MND-002 lesen->schreiben"));
  assert.equal((await hole(s, "/m/MND-002/api/inbox/neue.csv", { als: "eltern", methode: "PUT", rumpf: "a;b" })).status, 201);
});

test("gleichzeitige Aenderungen desselben Stands ergeben 200 und 409", async (t) => {
  const { s } = await mitServer(t);
  const { stand } = await (await zugang(s)).json();
  const antworten = await Promise.all([post(s, setzen(stand)), post(s, setzen(stand))]);
  assert.deepEqual(antworten.map((r) => r.status).sort(), [200, 409]);
  assert.equal((await antworten.find((r) => r.status === 409).json()).grund, "stand-veraltet");
});

test("fehlende Schreib-Kopfzeile und fremde Origin ergeben 403", async (t) => {
  const { s } = await mitServer(t);
  const { stand } = await (await zugang(s)).json();
  for (const kopf of [{ "X-Finanzen-Schreiben": "" }, { Origin: "https://fremd.example" }]) {
    assert.equal((await post(s, setzen(stand), kopf)).status, 403);
  }
  assert.equal((await (await zugang(s)).json()).stand, stand);
});

test("letzter Admin kann nicht entfernt werden", async (t) => {
  const { s } = await mitServer(t);
  const { stand } = await (await zugang(s)).json();
  const r = await post(s, { stand, aktion: "entfernen", name: "verwalter" });
  assert.equal(r.status, 422);
  assert.equal((await r.json()).grund, "ungueltig");
});

test("ohne schreibbares Protokoll bleiben die Zugangsdateien bytegleich", async (t) => {
  const { s, ort } = await mitServer(t);
  const { stand } = await (await zugang(s)).json();
  const datei = join(ort.zugangDir, "zugang.json");
  const vorher = await readFile(datei, "utf8");
  await mkdir(join(ort.zugangDir, "sicherheit.jsonl"));
  const r = await post(s, setzen(stand));
  assert.equal(r.status, 503);
  assert.equal((await r.json()).grund, "protokoll-nicht-schreibbar");
  assert.equal(await readFile(datei, "utf8"), vorher);
});

test("reiner Admin wird von der Wurzel zur Verwaltung geleitet", async (t) => {
  const { s } = await mitServer(t);
  const r = await hole(s, "/", { als: "verwalter", redirect: "manual" });
  assert.equal(r.status, 302);
  assert.equal(r.headers.get("location"), "/admin/");
});

test("fehlende oder falsch typisierte Rechte ergeben 422 ohne Aenderung", async (t) => {
  const { s } = await mitServer(t);
  const { stand } = await (await zugang(s)).json();
  for (const rechte of [undefined, null, [], "lesen", 1]) {
    const r = await post(s, { ...setzen(stand), rechte });
    assert.equal(r.status, 422, String(JSON.stringify(rechte)));
    assert.equal((await r.json()).grund, "ungueltig");
  }
  assert.equal((await (await zugang(s)).json()).stand, stand);
});

test("Benutzerentfernung protokolliert jede bisherige Mandantenzuordnung", async (t) => {
  const { s } = await mitServer(t);
  const { stand } = await (await zugang(s)).json();
  const mitRechten = await post(s, {
    ...setzen(stand), rechte: { "MND-001": "lesen", "MND-002": "schreiben" },
  });
  assert.equal(mitRechten.status, 200);
  const danach = await mitRechten.json();
  const ohneRechte = await post(s, {
    stand: danach.stand, aktion: "setzen", name: "eigentuemer", anzeigename: "Eigentuemer", admin: false, rechte: {},
  });
  assert.equal(ohneRechte.status, 200);
  let aktuell = await ohneRechte.json();
  for (const name of ["eltern", "eigentuemer"]) {
    const r = await post(s, { stand: aktuell.stand, aktion: "entfernen", name });
    assert.equal(r.status, 200);
    aktuell = await r.json();
  }
  const { zeilen } = await (await hole(s, "/admin/api/protokoll", { als: "verwalter" })).json();
  const entfernt = zeilen.filter((z) => z.ereignis === "benutzer-entfernt");
  for (const [name, erwartet] of [["eltern", ["MND-001", "MND-002"]], ["eigentuemer", [null]]]) {
    assert.deepEqual(entfernt.filter((z) => z.grund === name).map((z) => z.mandant).sort(), erwartet);
  }
});

test("ungueltige Seitenpraefixe zeigen die Seite Kein Zugang", async (t) => {
  const { s } = await mitServer(t);
  for (const pfad of ["/unbekannt/", "/%64emo/", "/m/%4dND-001/"]) {
    const r = await hole(s, pfad, { als: "mitglied", kopf: { Accept: "text/html" } });
    assert.equal(r.status, 404);
    assert.match(r.headers.get("content-type"), /^text\/html/);
    assert.match(await r.text(), /<h1>Kein Zugang<\/h1>/);
  }
});
