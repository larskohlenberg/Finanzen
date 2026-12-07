import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import test, { after, before } from "node:test";
import { fileURLToPath } from "node:url";
import { createAppServer } from "../app/server.mjs";
import { hole, legeDatenortAn, starte } from "./hilfe-datenort.mjs";

const appDir = fileURLToPath(new URL("../app/", import.meta.url));
const mandanten = ["MND-001", "MND-002"];
const benutzer = [
  { name: "eigentuemer", anzeigename: "Eigentuemer", admin: true, rechte: { "MND-001": "schreiben", "MND-002": "schreiben" } },
  { name: "mitglied", anzeigename: "Mitglied", admin: false, rechte: { "MND-001": "schreiben" } },
  { name: "eltern", anzeigename: "Eltern", admin: false, rechte: { "MND-002": "lesen" } },
  { name: "verwalter", anzeigename: "Verwalter", admin: true, rechte: {} },
];
const wege = [
  ["GET", "/api/v1/stand"], ["GET", "/api/v1/grunddaten"], ["GET", "/api/v1/transaktionen"],
  ["GET", "/api/belege"], ["GET", "/Belege/beleg.pdf"], ["GET", "/api/inbox"],
  ["GET", "/api/export/daten"], ["PUT", "/api/inbox/a.csv"], ["GET", "/"],
];
let ort, s;
before(async () => {
  ort = await legeDatenortAn({ mandanten, zugang: { benutzer } });
  s = await starte(createAppServer({ appDir, env: ort.env, proxyIp: "127.0.0.1", log: () => {} }));
});
after(async () => {
  if (s?.listening) await new Promise((resolve) => s.close(resolve));
  await ort?.aufraeumen();
});

for (const als of [...benutzer.map((b) => b.name), "fremd"]) {
  for (const mandant of [...mandanten, "MND-009"]) {
    for (const [methode, rest] of wege) {
      test(`${als} ${methode} /m/${mandant}${rest}`, async () => {
        const recht = benutzer.find((b) => b.name === als)?.rechte[mandant];
        const darf = methode === "PUT" ? recht === "schreiben" : Boolean(recht);
        const rumpf = methode === "PUT" ? "a;b\n1;2\n" : undefined;
        const r = await hole(s, `/m/${mandant}${rest}`, { als, methode, rumpf });
        const text = await r.text();
        if (darf) assert.equal(r.status, methode === "PUT" && als === "eigentuemer" ? 201 : 200);
        else {
          assert.equal(r.status, 404);
          const fehlt = await hole(s, `/m/MND-009${rest}`, { als, methode, rumpf });
          assert.equal(text, await fehlt.text());
          assert.doesNotMatch(text, /MND-00[12]|Haushalt|Eltern/);
        }
      });
    }
  }
}

async function ereignisse() {
  const text = await readFile(join(ort.zugangDir, "sicherheit.jsonl"), "utf8");
  return text.trim().split("\n").map((z) => JSON.parse(z));
}

test("Abweisung und erfolgreicher Upload stehen im Protokoll", async () => {
  await hole(s, "/m/MND-002/api/v1/stand", { als: "mitglied" });
  const zeilen = await ereignisse();
  assert.ok(zeilen.some((z) => z.ereignis === "abgewiesen" && z.benutzer === "mitglied" && z.mandant === "MND-002" && z.grund === "kein-recht" && z.weg === "web"));
  assert.ok(zeilen.some((z) => z.ereignis === "schreiben" && z.mandant === "MND-002" && z.grund === "upload"));
  assert.doesNotMatch(JSON.stringify(zeilen), /a\.csv/);
});

test("/api/ich nennt nur erlaubte Mandanten; Protokoll ist mandantengebunden", async () => {
  for (const pfad of ["/m/MND-001/api/ich", "/demo/api/ich", "/admin/api/ich"]) {
    const antwort = await hole(s, pfad, { als: "mitglied" });
    assert.equal(antwort.headers.get("cache-control"), "no-store");
    const ich = await antwort.json();
    assert.equal(ich.admin, false);
    assert.deepEqual(ich.mandanten.map((m) => m.id), ["MND-001"]);
  }
  const r = await hole(s, "/m/MND-001/api/protokoll?tage=30", { als: "mitglied" });
  const { zeilen } = await r.json();
  assert.ok(zeilen.length > 0);
  assert.ok(zeilen.every((z) => z.mandant === "MND-001"));
  assert.equal((await hole(s, "/m/MND-002/api/protokoll", { als: "mitglied" })).status, 404);
  assert.equal((await hole(s, "/demo/api/v1/stand", { als: "fremd" })).status, 200);
});

test("Recht entzogen wirkt bei der naechsten Anfrage", async () => {
  const adresse = "/m/MND-002/api/v1/stand";
  assert.equal((await hole(s, adresse, { als: "eltern" })).status, 200);
  const ohneRecht = benutzer.map((b) => b.name === "eltern" ? { ...b, rechte: {} } : b);
  await writeFile(join(ort.zugangDir, "zugang.json"), JSON.stringify({ format: 1, benutzer: ohneRecht }));
  assert.equal((await hole(s, adresse, { als: "eltern" })).status, 404);
});

test("kaputte zugang.json sperrt Web-Benutzer und wird einmal gemeldet", async () => {
  await writeFile(join(ort.zugangDir, "zugang.json"), "{ halb");
  for (const pfad of ["/m/MND-001/api/v1/stand", "/demo/api/ich"]) {
    assert.equal((await hole(s, pfad, { als: "eigentuemer" })).status, 404);
  }
  assert.equal((await ereignisse()).filter((z) => z.ereignis === "zugang-unlesbar").length, 1);
});
