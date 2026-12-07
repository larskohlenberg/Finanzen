import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import test, { after, before } from "node:test";
import { fileURLToPath } from "node:url";
import { standKennung } from "../app/stand.mjs";
import { leseZip } from "./hilfe-zip.mjs";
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
const testBuchung = "Matrix-Testbuchung";
const inboxDatei = (id) => `probe-${id}.csv`;
const inboxInhalt = (id) => `probe\n${id}\n`;
const belegInhalt = (id) => `%PDF-1.4 Testbeleg ${id}\n`;
const demoBeleg = "/Belege/Immobilien/IMM-001_Eigentumswohnung/grundsteuerbescheid-2026.pdf";

const wege = [
  ["GET", () => "/api/v1/stand", async (r, id) => {
    assert.equal((await r.json()).stand, await standKennung(bestand(id)));
  }],
  ["GET", () => "/api/v1/grunddaten", async (r, id) => {
    const grunddaten = await r.json();
    assert.equal(grunddaten.stand, await standKennung(bestand(id)));
    assert.ok(grunddaten.daten.konten.length);
  }],
  ["GET", () => `/api/v1/transaktionen?search=${testBuchung}`, async (r, id) => {
    const { zeilen } = await r.json();
    assert.deepEqual(zeilen.map((z) => z.verwendungszweck), id ? [`${testBuchung} ${id}`] : []);
  }],
  ["GET", () => "/api/belege", async (r, id) => {
    const pfade = (await r.json()).dateien.map((d) => d.pfad);
    assert.deepEqual(pfade.filter((pfad) => /^Belege\/MND-/.test(pfad)), id ? [`Belege/${id}.pdf`] : []);
    assert.ok(pfade.includes(demoBeleg.slice(1)));
  }],
  ["GET", (id) => id ? "/Belege/beleg.pdf" : demoBeleg, async (r, id) => {
    const erwartet = id ? Buffer.from(belegInhalt(id)) : await readFile(join(appDir, "data", "demo-belege", demoBeleg.slice("/Belege/".length)));
    assert.deepEqual(Buffer.from(await r.arrayBuffer()), erwartet);
  }],
  ["GET", () => "/api/inbox", async (r, id) => {
    const dateien = (await r.json()).dateien.map((d) => d.name).filter((name) => name !== "a.csv");
    assert.deepEqual(dateien, id ? [inboxDatei(id)] : []);
  }],
  ["GET", (id) => `/data/inbox/${inboxDatei(id ?? "MND-001")}`, async (r, id) => {
    assert.equal(await r.text(), inboxInhalt(id));
  }],
  ["GET", () => "/api/export/dokumente", async (r, id) => {
    const zip = leseZip(Buffer.from(await r.arrayBuffer()));
    assert.ok([...zip.keys()].every((pfad) => pfad.startsWith("Belege/")));
    pruefeZipBelege(zip, id);
  }],
  ["GET", () => "/api/export/daten", async (r, id) => {
    const zip = leseZip(Buffer.from(await r.arrayBuffer()));
    const buchungen = zip.get("Daten/buchungen.csv");
    const markierte = buchungen.split("\n").filter((zeile) => zeile.includes(testBuchung));
    assert.deepEqual(markierte.map((zeile) => zeile.match(/MND-\d{3}/)?.[0]), id ? [id] : []);
    assert.ok([...zip.keys()].every((pfad) => pfad.startsWith("Daten/")));
  }],
  ["GET", () => "/api/export/komplett", async (r, id) => {
    const zip = leseZip(Buffer.from(await r.arrayBuffer()));
    pruefeZipBelege(zip, id);
    assert.ok(zip.has("SICHERUNG.json"));
    assert.deepEqual([...zip.keys()].filter((pfad) => pfad.startsWith("Inbox/probe-")), id ? [`Inbox/${inboxDatei(id)}`] : []);
    if (id) assert.equal(zip.get(`Inbox/${inboxDatei(id)}`), inboxInhalt(id));
  }],
  ["PUT", () => "/api/inbox/a.csv"],
  ["GET", () => "/", async (r) => assert.match(await r.text(), /id="app"/)],
];
function pruefeZipBelege(zip, id) {
  assert.deepEqual([...zip.keys()].filter((pfad) => /^Belege\/MND-/.test(pfad)), id ? [`Belege/${id}.pdf`] : []);
  assert.equal(zip.get("Belege/beleg.pdf"), id ? belegInhalt(id) : undefined);
  assert.ok(zip.has(demoBeleg.slice(1)));
}

let ort, s;
before(async () => {
  ort = await legeDatenortAn({ mandanten, zugang: { benutzer } });
  s = await starte(createAppServer({ appDir, env: ort.env, proxyIp: "127.0.0.1", log: () => {} }));
});
after(async () => {
  if (s?.listening) await new Promise((resolve) => s.close(resolve));
  await ort?.aufraeumen();
});

const bestand = (id) => id ? ort.orte[id].master : join(appDir, "data", "demo");
const uploadDatei = (id) => readFile(join(ort.orte[id].inbox, "a.csv"), "utf8").catch((fehler) => {
  if (fehler.code !== "ENOENT") throw fehler;
  return null;
});

for (const als of [...benutzer.map((b) => b.name), "fremd"]) {
  const person = benutzer.find((b) => b.name === als);
  for (const mandant of [...mandanten, "MND-009", null]) {
    const praefix = mandant ? `/m/${mandant}` : "/demo";
    for (const [methode, pfad, pruefeInhalt] of wege) {
      const rest = pfad(mandant);
      test(`${als} ${methode} ${praefix}${rest}`, async () => {
        const recht = person?.rechte[mandant];
        const upload = methode === "PUT";
        const rumpf = upload ? `a;b\n1;${mandant ?? "demo"}\n` : undefined;
        const vorher = upload ? await Promise.all(mandanten.map(uploadDatei)) : [];
        const r = await hole(s, praefix + rest, { als, methode, rumpf });
        if (!mandant) {
          if (upload) {
            assert.equal(r.status, 409);
            assert.equal((await r.json()).grund, "demo-modus");
          } else if (rest.startsWith("/data/inbox/")) {
            assert.equal(r.status, 404);
            assert.doesNotMatch(await r.text(), /MND-001/);
          } else {
            assert.equal(r.status, 200);
            await pruefeInhalt(r, null);
          }
        } else if (upload ? recht === "schreiben" : recht) {
          assert.equal(r.status, upload && als === "eigentuemer" ? 201 : 200);
          if (upload) {
            assert.equal((await r.json()).name, "a.csv");
            vorher[mandanten.indexOf(mandant)] = rumpf;
          } else {
            await pruefeInhalt(r, mandant);
          }
        } else {
          assert.equal(r.status, 404);
          const gebucht = (await ereignisse()).at(-1);
          assert.deepEqual(gebucht && {
            ereignis: gebucht.ereignis, benutzer: gebucht.benutzer, mandant: gebucht.mandant,
            weg: gebucht.weg, ergebnis: gebucht.ergebnis, grund: gebucht.grund,
          }, {
            ereignis: "abgewiesen", benutzer: als, mandant, weg: "web", ergebnis: "abgewiesen",
            grund: !person ? "unbekannter-benutzer" : mandant === "MND-009" ? "unbekannter-mandant" : recht === "lesen" ? "nur-lesen" : "kein-recht",
          });
          const fehlt = await hole(s, `/m/MND-009${rest}`, { als, methode, rumpf });
          const text = await r.text();
          assert.equal(text, await fehlt.text());
          assert.doesNotMatch(text, /MND-00[129]|Haushalt|Eltern|eigentuemer|mitglied|verwalter|fremd/);
        }
        if (upload) assert.deepEqual(await Promise.all(mandanten.map(uploadDatei)), vorher);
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

test("Mandantenprotokoll zeigt Lesern nur eigene Ereignisse", async () => {
  const pfad = "/m/MND-002";
  for (const als of ["mitglied", "fremd"]) {
    assert.equal((await hole(s, pfad + "/api/v1/stand", { als })).status, 404);
  }
  const leser = await (await hole(s, pfad + "/api/protokoll", { als: "eltern" })).json();
  assert.ok(leser.zeilen.some((z) => z.ereignis === "mandant-geoeffnet"));
  assert.ok(leser.zeilen.every((z) => z.benutzer === "eltern" && z.grund !== "unbekannter-benutzer"));
  const admin = await (await hole(s, pfad + "/api/protokoll", { als: "eigentuemer" })).json();
  assert.ok(admin.zeilen.some((z) => z.benutzer === "mitglied" && z.grund === "kein-recht"));
  assert.ok(admin.zeilen.some((z) => z.benutzer === "fremd" && z.grund === "unbekannter-benutzer"));
  assert.ok(admin.zeilen.every((z) => z.mandant === "MND-002"));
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
