// tests/logos-zentralisieren.test.mjs
// Umzug der Logos eines Mandanten in die zentrale Bibliothek (ADR 0043), auf
// einem Bestand mit Generationen (Hardlinks, wie nach der Migration).
// Temp-Verzeichnis, erfundene Daten.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { cp, mkdir, readFile, readdir, rm, stat, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { planeUmzug, vereinigeMuster } from "../app/tools/logos-zentralisieren.mjs";
import { aktuelleId, einrichten, generationsOrdner } from "../app/tools/lib/generationen.mjs";
import { legeDatenortAn } from "./hilfe-datenort.mjs";

const DEMO = fileURLToPath(new URL("../app/data/demo/", import.meta.url));
const CLI = fileURLToPath(new URL("../app/tools/logos-zentralisieren.mjs", import.meta.url));
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
const eintrag = (domain, muster, id) => ({ logo_id: id, name: domain, gegenpartei_pattern: muster, domain, datei: `logos/${domain}.png`, quelle: "https://x.example", abgerufen_am: "2026-12-07" });

test("Muster vereinigen und Umzug planen", () => {
  assert.equal(vereinigeMuster("MUSTERPRAXIS|PRAXIS NORD", "praxis  nord|Musterpraxis Sued"), "MUSTERPRAXIS|PRAXIS NORD|Musterpraxis Sued");
  const zentral = [eintrag("musterpraxis.example", "MUSTERPRAXIS", "LOGO-001")];
  const plan = planeUmzug(zentral, [
    eintrag("musterpraxis.example", "PRAXIS NORD", "LOGO-007"),
    eintrag("beispielbank.example", "BEISPIELBANK", "LOGO-001"),
    eintrag("ohnebild.example", "OHNE BILD", "LOGO-002"),
  ], new Set(["beispielbank.example", "musterpraxis.example"]));
  assert.deepEqual(plan.logos.map((l) => `${l.logo_id} ${l.domain} ${l.gegenpartei_pattern}`), [
    "LOGO-001 musterpraxis.example MUSTERPRAXIS|PRAXIS NORD",
    "LOGO-002 beispielbank.example BEISPIELBANK",
    "LOGO-003 ohnebild.example OHNE BILD",
  ]);
  assert.deepEqual(plan.bilder, ["beispielbank.example"], "das zentrale Bild bleibt");
  assert.deepEqual(plan.bericht.map((b) => b.aktion), ["muster-vereinigt", "neu", "neu"]);
  assert.equal(plan.bericht[2].hinweis, "ohne Bild im Bestand");
  assert.deepEqual(planeUmzug(plan.logos, [eintrag("musterpraxis.example", "praxis nord", "LOGO-009")]).bericht.map((b) => b.aktion), ["schon-zentral"]);
});

function lauf(env, args = []) {
  return new Promise((resolve) => {
    execFile(process.execPath, [CLI, ...args], { env: { ...process.env, FINANZEN_ZUGANGSWEG: "", FINANZEN_BENUTZER: "", ...env } }, (error, stdout, stderr) => resolve({ code: error ? error.code : 0, stdout, stderr }));
  });
}

test("Umzug mit Generationen: Eintraege und Bilder zentral, Bestand danach ohne Logos, zweiter Lauf aendert nichts", async () => {
  const datenort = await legeDatenortAn({ mitDemoKopie: false });
  try {
    const mandant = join(datenort.wurzel, "mandanten", "MND-001");
    const quelle = join(datenort.wurzel, "quelle");
    await cp(DEMO, quelle, { recursive: true });
    await writeFile(join(quelle, "logos.json"), JSON.stringify([eintrag("musterpraxis.example", "PRAXIS NORD", "LOGO-001"), eintrag("beispielbank.example", "BEISPIELBANK", "LOGO-002")]));
    await mkdir(join(quelle, "logos"));
    await writeFile(join(quelle, "logos", "musterpraxis.example.png"), Buffer.from("mandant-bild"));
    await writeFile(join(quelle, "logos", "beispielbank.example.png"), PNG);
    await rm(join(mandant, "master"), { recursive: true });
    const basis = join(mandant, "master.gen");
    await einrichten(basis, quelle);
    await symlink(join("master.gen", "aktuell"), join(mandant, "master"));
    // Zentral gibt es die Praxis schon (anderer Mandant), mit eigenem Bild.
    const zentral = join(datenort.wurzel, "logos");
    await mkdir(zentral);
    await writeFile(join(zentral, "logos.json"), JSON.stringify([eintrag("musterpraxis.example", "MUSTERPRAXIS", "LOGO-001")]));
    await writeFile(join(zentral, "musterpraxis.example.png"), PNG);
    const env = { ...datenort.env, FINANZEN_MANDANT: "MND-001" };

    assert.equal((await lauf({ ...datenort.env, FINANZEN_MANDANT: "" })).code, 2);
    const vorschau = await lauf(env);
    assert.equal(vorschau.code, 0, vorschau.stderr);
    assert.match(vorschau.stdout, /"aktion": "muster-vereinigt"/);
    assert.equal(await aktuelleId(basis), "000001");

    const r = await lauf(env, ["--schreiben"]);
    assert.equal(r.code, 0, r.stderr);
    const liste = JSON.parse(await readFile(join(zentral, "logos.json"), "utf8"));
    assert.deepEqual(liste.map((l) => `${l.logo_id} ${l.domain} ${l.gegenpartei_pattern}`), [
      "LOGO-001 musterpraxis.example MUSTERPRAXIS|PRAXIS NORD",
      "LOGO-002 beispielbank.example BEISPIELBANK",
    ]);
    assert.deepEqual(await readFile(join(zentral, "musterpraxis.example.png")), PNG, "zentrales Bild bleibt");
    assert.deepEqual(await readFile(join(zentral, "beispielbank.example.png")), PNG);
    const id = await aktuelleId(basis);
    assert.equal(id, "000002");
    assert.deepEqual(JSON.parse(await readFile(join(mandant, "master", "logos.json"), "utf8")), []);
    await assert.rejects(stat(join(mandant, "master", "logos")));
    // Die alte Generation behaelt ihren Stand.
    assert.ok((await readdir(join(generationsOrdner(basis, "000001"), "logos"))).includes("beispielbank.example.png"));
    const protokoll = (await readFile(join(mandant, "master", "agent_log.jsonl"), "utf8")).trim().split("\n").map((z) => JSON.parse(z)).at(-1);
    assert.equal(protokoll.anlass, "logos");
    assert.deepEqual(protokoll.vereinigt, ["musterpraxis.example"]);

    const vorher = await readFile(join(zentral, "logos.json"), "utf8");
    const zweiter = await lauf(env, ["--schreiben"]);
    assert.equal(zweiter.code, 0, zweiter.stderr);
    assert.match(zweiter.stdout, /nichts zu tun/);
    assert.equal(await aktuelleId(basis), id);
    assert.equal(await readFile(join(zentral, "logos.json"), "utf8"), vorher);
  } finally {
    await datenort.aufraeumen();
  }
});
