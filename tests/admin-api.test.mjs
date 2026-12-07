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
