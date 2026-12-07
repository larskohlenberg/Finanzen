// tests/app-server-logos.test.mjs
// Logos kommen aus der zentralen Bibliothek am Datenort (ADR 0043), aber je
// Mandant nur die Eintraege und Bilder, die seine Daten treffen; dort nur PNG.
// Temp-Verzeichnis, erfundene Dateien.
import assert from "node:assert/strict";
import { test, before, after } from "node:test";
import http from "node:http";
import { appendFile, cp, mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createAppServer, statikErlaubt } from "../app/server.mjs";
import { legeDatenortAn } from "./hilfe-datenort.mjs";

let datenort;
let wurzel;
let server;
let port;
let zentral;
const serverLog = [];

const eintrag = (domain, muster, id) => ({ logo_id: id, name: domain, gegenpartei_pattern: muster, domain, datei: `logos/${domain}.png`, quelle: "https://x.example", abgerufen_am: "2026-12-07" });

before(async () => {
  wurzel = await mkdtemp(join(tmpdir(), "app-server-logos-"));
  datenort = await legeDatenortAn({ mandanten: ["MND-001", "MND-002"] });
  // Nur MND-001 hat eine Buchung bei der Musterpraxis.
  const quelle = join(datenort.orte["MND-001"].master, "transaktionen.jsonl");
  const muster = JSON.parse((await readFile(quelle, "utf8")).split("\n", 1)[0]);
  await appendFile(quelle, JSON.stringify({ ...muster, transaktion_id: "TXN-00000000-0000-4000-8000-0000000b0001", dedupe_hash: "logo-test-praxis", gegenpartei: "Musterpraxis Zentral" }) + "\n");
  zentral = join(datenort.wurzel, "logos");
  await mkdir(zentral, { recursive: true });
  await writeFile(join(zentral, "logos.json"), JSON.stringify([
    eintrag("musterpraxis.example", "MUSTERPRAXIS ZENTRAL", "LOGO-001"),
    eintrag("niemand.example", "NIEMAND NUTZT DAS", "LOGO-002"),
  ]));
  for (const name of ["musterpraxis.example.png", "niemand.example.png"]) await writeFile(join(zentral, name), Buffer.from([0x89, 0x50, 0x4e, 0x47]));
  await writeFile(join(zentral, "boese.example.svg"), "<svg><script>alert(1)</script></svg>");
  // Ein alter Logo-Ordner im Bestand wird nicht mehr ausgeliefert.
  await mkdir(join(datenort.orte["MND-001"].master, "logos"));
  await writeFile(join(datenort.orte["MND-001"].master, "logos", "alt.example.png"), Buffer.from([0x89, 0x50, 0x4e, 0x47]));
  await mkdir(join(wurzel, "app"));
  await cp(new URL("../app/data/demo/", import.meta.url), join(wurzel, "app", "data", "demo"), { recursive: true });
  await writeFile(join(wurzel, "app", "index.html"), "<!doctype html><title>t</title>");
  server = createAppServer({ appDir: join(wurzel, "app"), env: datenort.env, lokal: true, log: (z) => serverLog.push(z) });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  port = server.address().port;
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
  await datenort.aufraeumen();
  await rm(wurzel, { recursive: true, force: true });
});

const hole = (pfad) => new Promise((resolve, reject) => {
  http.get({ host: "127.0.0.1", port, path: pfad }, (res) => {
    let body = "";
    res.setEncoding("utf8");
    res.on("data", (teil) => { body += teil; });
    res.on("end", () => resolve(Object.assign(res, { body })));
  }).on("error", reject);
});

test("statikErlaubt: im Logo-Ordner nur PNG", () => {
  assert.equal(statikErlaubt(["data", "master", "logos", "a.example.png"]), true);
  assert.equal(statikErlaubt(["data", "demo", "logos", "a.svg"]), false);
  // Das Logo-Verzeichnis selbst kommt mit dem Snapshot, nicht statisch.
  assert.equal(statikErlaubt(["data", "master", "logos.json"]), false);
});

test("Genutztes Logo kommt aus der zentralen Bibliothek als Bild mit Rasterbild-CSP", async () => {
  const res = await hole("/m/MND-001/data/master/logos/musterpraxis.example.png");
  assert.equal(res.statusCode, 200);
  assert.equal(res.headers["content-type"], "image/png");
  assert.match(res.headers["content-security-policy"], /default-src 'none'/);
  assert.equal(res.headers["x-content-type-options"], "nosniff");
});

test("Mandantentrennung: B nutzt das Logo von A nicht und bekommt weder Eintrag noch Datei", async () => {
  const a = JSON.parse((await hole("/m/MND-001/api/v1/grunddaten")).body);
  const b = JSON.parse((await hole("/m/MND-002/api/v1/grunddaten")).body);
  assert.deepEqual(a.daten.logos.map((l) => l.domain), ["musterpraxis.example"]);
  assert.deepEqual(b.daten.logos, []);
  assert.equal((await hole("/m/MND-002/data/master/logos/musterpraxis.example.png")).statusCode, 404);
  // Ungenutzt heisst wie fehlend: 404, die ganze Bibliothek ist nie sichtbar.
  assert.equal((await hole("/m/MND-001/data/master/logos/niemand.example.png")).statusCode, 404);
  assert.equal((await hole("/m/MND-001/data/master/logos/fehlt.example.png")).statusCode, 404);
  assert.ok(!JSON.stringify(a).includes("niemand"));
});

test("Abweichungen: Ausblendung nimmt das Logo heraus, Zusatzmuster gibt es B", async () => {
  await writeFile(join(datenort.orte["MND-001"].master, "logos.json"), JSON.stringify([{ domain: "musterpraxis.example", ausblenden: true }]));
  const name = JSON.parse(await readFile(join(datenort.orte["MND-002"].master, "konten.json"), "utf8"))[0].name;
  await writeFile(join(datenort.orte["MND-002"].master, "logos.json"), JSON.stringify([{ domain: "musterpraxis.example", gegenpartei_pattern: name }]));
  try {
    assert.deepEqual(JSON.parse((await hole("/m/MND-001/api/v1/grunddaten")).body).daten.logos, []);
    assert.equal((await hole("/m/MND-001/data/master/logos/musterpraxis.example.png")).statusCode, 404);
    const b = JSON.parse((await hole("/m/MND-002/api/v1/grunddaten")).body);
    assert.deepEqual(b.daten.logos.map((l) => `${l.domain} ${l.gegenpartei_pattern}`), [`musterpraxis.example ${name}`]);
    assert.equal((await hole("/m/MND-002/data/master/logos/musterpraxis.example.png")).statusCode, 200);
  } finally {
    await writeFile(join(datenort.orte["MND-001"].master, "logos.json"), "[]");
    await writeFile(join(datenort.orte["MND-002"].master, "logos.json"), "[]");
  }
});

test("Stand: haengt nur am ausgelieferten Ausschnitt, nicht an der ganzen Bibliothek", async () => {
  const { rename } = await import("node:fs/promises");
  const stand = async (m) => JSON.parse((await hole(`/m/${m}/api/v1/stand`)).body).stand;
  const ersetze = async (liste) => {
    await writeFile(join(zentral, "logos.json.neu"), JSON.stringify(liste));
    await rename(join(zentral, "logos.json.neu"), join(zentral, "logos.json"));
  };
  const a = await stand("MND-001");
  const b = await stand("MND-002");
  assert.match(a, /-l[0-9a-f]{12}$/);
  assert.doesNotMatch(b, /-l/, "B bekommt keine Logos, also kein Logo-Anteil");
  const liste = JSON.parse(await readFile(join(zentral, "logos.json"), "utf8"));
  // Ein neuer Eintrag, den niemand nutzt: kein Mandant sieht eine Aenderung.
  await ersetze([...liste, eintrag("dritte.example", "DRITTE", "LOGO-003")]);
  assert.equal(await stand("MND-001"), a);
  assert.equal(await stand("MND-002"), b);
  // Ein neues Bild des genutzten Logos: neuer Stand nur fuer A.
  await writeFile(join(zentral, "musterpraxis.example.png"), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d]));
  const a2 = await stand("MND-001");
  assert.notEqual(a2, a);
  assert.equal(await stand("MND-002"), b);
  assert.equal(JSON.parse((await hole("/m/MND-001/api/v1/grunddaten")).body).stand, a2);
});

test("Grunddaten: ausgeliefert werden nur domain, name, datei und treffende Musterteile", async () => {
  const a = JSON.parse((await hole("/m/MND-001/api/v1/grunddaten")).body);
  assert.deepEqual(a.daten.logos, [{ domain: "musterpraxis.example", name: "musterpraxis.example", datei: "logos/musterpraxis.example.png", gegenpartei_pattern: "MUSTERPRAXIS ZENTRAL" }]);
  assert.ok(!JSON.stringify(a).includes("LOGO-"), "keine logo_id");
});

test("Kaputte Bibliothek: leere Liste und Warnung im Log statt 500", async () => {
  const { rename } = await import("node:fs/promises");
  const echt = await readFile(join(zentral, "logos.json"), "utf8");
  await writeFile(join(zentral, "logos.json.neu"), "[ kaputt");
  await rename(join(zentral, "logos.json.neu"), join(zentral, "logos.json"));
  try {
    const r = await hole("/m/MND-001/api/v1/grunddaten");
    assert.equal(r.statusCode, 200);
    assert.deepEqual(JSON.parse(r.body).daten.logos, []);
    assert.equal((await hole("/m/MND-001/data/master/logos/musterpraxis.example.png")).statusCode, 404);
    assert.ok(serverLog.some((z) => /logo-bibliothek ergebnis=warnung/.test(z)), serverLog.join("\n"));
  } finally {
    await writeFile(join(zentral, "logos.json.neu"), echt);
    await rename(join(zentral, "logos.json.neu"), join(zentral, "logos.json"));
  }
  assert.equal((await hole("/m/MND-001/data/master/logos/musterpraxis.example.png")).statusCode, 200);
});

test("Uebergang vor dem Umzug: Vollform des Bestands samt Bild aus dessen logos/", async () => {
  const master = datenort.orte["MND-002"].master;
  const name = JSON.parse(await readFile(join(master, "konten.json"), "utf8"))[0].name;
  await writeFile(join(master, "logos.json"), JSON.stringify([eintrag("alt.example", name, "LOGO-001")]));
  try {
    const b = JSON.parse((await hole("/m/MND-002/api/v1/grunddaten")).body);
    assert.deepEqual(b.daten.logos.map((l) => l.domain), ["alt.example"]);
    // Das Bild liegt nur in MND-002/master/logos/ (siehe unten), nicht zentral.
    await mkdir(join(master, "logos"), { recursive: true });
    await writeFile(join(master, "logos", "alt.example.png"), Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    assert.equal((await hole("/m/MND-002/data/master/logos/alt.example.png")).statusCode, 200);
    // Verwaistes zentrales Bild ohne zentralen Eintrag: nie ausgeliefert.
    await writeFile(join(zentral, "verwaist.example.png"), Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    assert.equal((await hole("/m/MND-002/data/master/logos/verwaist.example.png")).statusCode, 404);
  } finally {
    await writeFile(join(master, "logos.json"), "[]");
  }
});

test("Demo sieht bei vorhandener Bibliothek nichts Zentrales", async () => {
  // Die Demo hat eine Buchung, deren Gegenpartei ein zentrales Muster traefe.
  const demoGegenpartei = JSON.parse((await readFile(new URL("../app/data/demo/transaktionen.jsonl", import.meta.url), "utf8")).split("\n", 1)[0]).gegenpartei;
  const { rename } = await import("node:fs/promises");
  const echt = await readFile(join(zentral, "logos.json"), "utf8");
  await writeFile(join(zentral, "logos.json.neu"), JSON.stringify([...JSON.parse(echt), eintrag("demotreffer.example", demoGegenpartei, "LOGO-009")]));
  await rename(join(zentral, "logos.json.neu"), join(zentral, "logos.json"));
  await writeFile(join(zentral, "demotreffer.example.png"), Buffer.from([0x89, 0x50, 0x4e, 0x47]));
  try {
    const demo = JSON.parse((await hole("/demo/api/v1/grunddaten")).body);
    assert.deepEqual(demo.daten.logos, []);
    for (const pfad of ["/demo/data/demo/logos/demotreffer.example.png", "/demo/data/master/logos/demotreffer.example.png", "/demo/data/demo/logos/musterpraxis.example.png"]) {
      assert.equal((await hole(pfad)).statusCode, 404, pfad);
    }
  } finally {
    await writeFile(join(zentral, "logos.json.neu"), echt);
    await rename(join(zentral, "logos.json.neu"), join(zentral, "logos.json"));
  }
});

test("Im Logo-Ordner: SVG, Text, Ordner, alter Bestandsordner und Pfad-Ausbruch sind 404", async () => {
  for (const pfad of [
    "/m/MND-001/data/master/logos/boese.example.svg",
    "/m/MND-001/data/master/logos/logos.json",
    "/m/MND-001/data/master/logos/",
    "/m/MND-001/data/master/logos/alt.example.png",
    "/m/MND-001/data/master/logos/..%2F..%2Findex.html",
    "/m/MND-001/data/master/logos/%2e%2e/logos.json",
  ]) {
    assert.equal((await hole(pfad)).statusCode, 404, pfad);
  }
  assert.equal((await hole("/m/MND-001/data/master/logos.json")).statusCode, 404);
});
