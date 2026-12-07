// Lesepfad auf Dateigenerationen (E1 Schritt 4, ADR 0035): Server-Snapshot,
// Statik, Export, Validator- und Pruefbericht-CLI und MCP-Lesewerkzeuge lesen
// aus einer Lease, wenn data/master wie nach der Migration ein Symlink auf
// master.gen/aktuell ist. Im einfachen Ordner bleibt alles wie bisher.
// Temp-Verzeichnisse, erfundene Demodaten.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtempSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { chmod, mkdir, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import http from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { createAppServer } from "../app/server.mjs";
import { legeDatenortAn } from "./hilfe-datenort.mjs";
import { erstelleSnapshotQuelle, leseSnapshot, standKennung } from "../app/stand.mjs";
import { einrichten, generationsOrdner, mitSchreiber } from "../app/tools/lib/generationen.mjs";
import { bestandsBasis, lesestandId, mitLesestand } from "../app/tools/lib/lesestand.mjs";
import { demoTransaktionen, legeAbzugAn, starteServer } from "./mcp-hilfe.mjs";

const DEMO = fileURLToPath(new URL("../app/data/demo/", import.meta.url));

// app/data/master -> master.gen/aktuell, wie es die Migration (Schritt 5) anlegt.
async function generationsLayout(dataOrdner, name = "master") {
  const basis = join(dataOrdner, `${name}.gen`);
  await einrichten(basis, DEMO);
  symlinkSync(join(`${name}.gen`, "aktuell"), join(dataOrdner, name));
  return basis;
}

const leases = async (basis, id) => (await readdir(generationsOrdner(basis, id))).filter((n) => n.startsWith(".leser-"));

// Eine Datei im Bestand aendern, wie es der Schreibpfad tun wird.
async function schreibe(basis, datei, aendere) {
  return mitSchreiber(basis, async (tx) => {
    await tx.schreibe(datei, aendere(await tx.lies(datei)));
  });
}

let wurzel;
before(() => {
  wurzel = mkdtempSync(join(tmpdir(), "lesepfad-gen-"));
});
after(() => rmSync(wurzel, { recursive: true, force: true }));

test("bestandsBasis: einfacher Ordner, Symlink auf <basis>/aktuell, Basis selbst", async () => {
  const data = join(wurzel, "basis-test");
  await mkdir(data, { recursive: true });
  const basis = await generationsLayout(data);
  assert.equal(await bestandsBasis(join(data, "master")), basis);
  assert.equal(await bestandsBasis(`${join(data, "master")}/`), basis);
  assert.equal(await bestandsBasis(basis), basis);
  assert.equal(await bestandsBasis(DEMO), DEMO.replace(/\/$/, ""));
  assert.equal(await lesestandId(join(data, "master")), "000001");
  assert.equal(await lesestandId(DEMO), "ordner");
});

test("mitLesestand: Lease waehrend des Lesens, danach weg; Leser bleibt auf seiner Generation", async () => {
  const data = join(wurzel, "lease-test");
  await mkdir(data, { recursive: true });
  const basis = await generationsLayout(data);
  const root = join(data, "master");
  await mitLesestand(root, async (leser) => {
    assert.equal(leser.id, "000001");
    assert.equal((await leases(basis, "000001")).length, 1);
    const vorher = await readFile(join(leser.ordner, "personen.json"), "utf8");
    await schreibe(basis, "personen.json", (t) => `${JSON.stringify(JSON.parse(t))}\n`);
    assert.equal(await lesestandId(root), "000002");
    assert.equal(await readFile(join(leser.ordner, "personen.json"), "utf8"), vorher, "alte Generation unveraendert");
    assert.equal(leser.url.href.endsWith("/"), true);
  });
  assert.deepEqual(await leases(basis, "000001"), []);
});

test("stand.mjs: Generations-Id als Stand, Grunddaten aus der Lease, neuer Stand nach Schreiben", async () => {
  const data = join(wurzel, "stand-test");
  await mkdir(data, { recursive: true });
  const basis = await generationsLayout(data);
  const root = join(data, "master");
  assert.equal(await standKennung(root), "g000001-f1");
  const quelle = erstelleSnapshotQuelle(root);
  const erst = await quelle.grunddaten();
  assert.equal(erst.stand, "g000001-f1");
  await schreibe(basis, "konten.json", (t) => JSON.stringify([...JSON.parse(t), null]));
  assert.equal(await standKennung(root), "g000002-f1");
  const neu = JSON.parse((await quelle.grunddaten()).body);
  assert.equal(neu.stand, "g000002-f1");
  assert.equal(neu.validierung.valid, false);
  assert.deepEqual(await leases(basis, "000002"), [], "Lease nach dem Lesen frei");
  // Einfacher Ordner: wie bisher ein Hash.
  assert.match((await leseSnapshot(DEMO)).stand, /^[0-9a-f]{24}$/);
});

function hole(port, pfad, headers = {}) {
  return new Promise((resolve, reject) => {
    http.get({ host: "127.0.0.1", port, path: pfad, headers }, (res) => {
      const teile = [];
      res.on("data", (t) => teile.push(t));
      res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(teile) }));
    }).on("error", reject);
  });
}

// Dateinamen aus einer ungepackten ZIP (export.mjs speichert ohne Kompression).
function zipNamen(puffer) {
  const namen = [];
  for (let i = 0; i + 46 <= puffer.length; i += 1) {
    if (puffer.readUInt32LE(i) !== 0x02014b50) continue;
    const laenge = puffer.readUInt16LE(i + 28);
    namen.push(puffer.subarray(i + 46, i + 46 + laenge).toString("utf8"));
  }
  return namen;
}

test("App-Server: Grunddaten, 304, Logos und Export aus der aktuellen Generation", async () => {
  const app = join(wurzel, "server-test", "app");
  const datenort = await legeDatenortAn({ mitDemoKopie: false });
  const master = datenort.orte["MND-001"].master;
  const data = join(master, "..");
  await rm(master, { recursive: true });
  await mkdir(app, { recursive: true });
  await mkdir(data, { recursive: true });
  await writeFile(join(app, "index.html"), "<!doctype html><title>t</title>");
  const basis = await generationsLayout(data);
  // Ein Logo in einer neuen Generation.
  await mitSchreiber(basis, async (tx) => {
    await mkdir(join(tx.ordner, "logos"), { recursive: true });
    await tx.schreibe("logos/beispiel.example.png", Buffer.from([0x89, 0x50, 0x4e, 0x47]));
  });
  const server = createAppServer({ appDir: app, env: datenort.env, lokal: true, log: () => {} });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  try {
    const stand = JSON.parse((await hole(port, "/m/MND-001/api/v1/stand")).body).stand;
    assert.equal(stand, "g000002-f1");
    const snap = await hole(port, "/m/MND-001/api/v1/grunddaten");
    assert.equal(snap.status, 200);
    assert.equal(snap.headers.etag, `"${stand}"`);
    assert.equal((await hole(port, "/m/MND-001/api/v1/grunddaten", { "If-None-Match": `"${stand}"` })).status, 304);

    const logo = await hole(port, "/m/MND-001/data/master/logos/beispiel.example.png");
    assert.equal(logo.status, 200);
    assert.equal(logo.headers["content-type"], "image/png");
    assert.equal((await hole(port, "/m/MND-001/data/master/konten.json")).status, 404);
    assert.equal((await hole(port, "/m/MND-001/data/master.gen/aktuell/konten.json")).status, 404);

    const zip = await hole(port, "/m/MND-001/api/export/daten");
    assert.equal(zip.status, 200);
    const namen = zipNamen(zip.body);
    assert.ok(namen.includes("Daten/konten.json"), namen.join(", "));
    assert.ok(namen.includes("Daten/logos/beispiel.example.png"));
    assert.ok(namen.includes("Daten/buchungen.csv"));
    assert.ok(!namen.some((n) => n.includes(".leser-") || n.includes("generationen/")), namen.join(", "));
    assert.deepEqual(await leases(basis, "000002"), [], "keine Lease bleibt liegen");
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await datenort.aufraeumen();
  }
});

// Produktionsfall 19.10.2026: der Webdienst laeuft mit ProtectSystem=strict
// und darf nur die Inbox schreiben. Nachgebildet: der ganze Generationsbestand
// ohne Schreibrecht. Lesen muss trotzdem gehen, ohne Lease-Dateien.
test("App-Server liest einen Generationsbestand ohne Schreibrecht", { skip: process.getuid?.() === 0 && "root ignoriert Dateirechte" }, async () => {
  const app = join(wurzel, "readonly-test", "app");
  const datenort = await legeDatenortAn({ mitDemoKopie: false });
  const master = datenort.orte["MND-001"].master;
  const data = join(master, "..");
  await rm(master, { recursive: true });
  await mkdir(app, { recursive: true });
  await mkdir(join(data, "inbox"), { recursive: true });
  await writeFile(join(app, "index.html"), "<!doctype html><title>t</title>");
  const basis = await generationsLayout(data);
  await schreibe(basis, "personen.json", (t) => `${JSON.stringify(JSON.parse(t))}\n`);
  const ordner = [basis, join(basis, "generationen"), generationsOrdner(basis, "000001"), generationsOrdner(basis, "000002")];
  for (const o of ordner) await chmod(o, 0o555);
  const server = createAppServer({ appDir: app, env: datenort.env, lokal: true, log: () => {} });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  try {
    const stand = JSON.parse((await hole(port, "/m/MND-001/api/v1/stand")).body).stand;
    assert.equal(stand, "g000002-f1");
    const grund = await hole(port, "/m/MND-001/api/v1/grunddaten");
    assert.equal(grund.status, 200, grund.body.toString());
    assert.equal(JSON.parse(grund.body).stand, stand);
    assert.equal((await hole(port, "/m/MND-001/api/export/daten")).status, 200);
    assert.deepEqual(await leases(basis, "000002"), []);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    for (const o of ordner) await chmod(o, 0o755);
    await datenort.aufraeumen();
  }
});

// Echter Pfad: die CLIs laufen nur, wenn argv[1] ihrem Modulpfad entspricht (macOS: /var -> /private/var).
const lauf = ({ app, umgebung }, skript, root) => new Promise((resolve) => {
  execFile(process.execPath, [join(realpathSync(app), "tools", skript), root], { cwd: app, env: { ...process.env, ...umgebung } }, (fehler, stdout, stderr) => resolve({ code: fehler?.code ?? 0, stdout, stderr }));
});

test("MCP-Lesewerkzeuge und CLIs lesen den Generationsbestand ueber data/master", async () => {
  const abzug = legeAbzugAn();
  try {
    // data/master des Abzugs in einen Generationsbestand umbauen.
    const data = abzug.mandantenpfad;
    await rename(abzug.master, join(data, "quelle"));
    await einrichten(join(data, "master.gen"), join(data, "quelle"));
    rmSync(join(data, "quelle"), { recursive: true, force: true });
    symlinkSync(join("master.gen", "aktuell"), abzug.master);

    const validator = await lauf(abzug, "validator.mjs", "data/master");
    assert.equal(validator.code, 0, validator.stderr);
    assert.match(validator.stdout, /validation passed/);
    const bericht = await lauf(abzug, "pruefbericht.mjs", "data/master");
    assert.equal(bericht.code, 0, bericht.stderr);

    const s = starteServer(abzug);
    try {
      const status = JSON.parse((await s.werkzeug("status")).text);
      assert.equal(status.stand, "000001");
      assert.equal(status.transaktionen, demoTransaktionen().length);
      assert.equal(status.validator.gueltig, true);
      assert.ok(!(await s.werkzeug("kennzahlen")).isError);
      assert.ok(!(await s.werkzeug("transaktionen_abfragen", { limit: 1 })).isError);
      const pb = await s.werkzeug("pruefbericht");
      assert.ok(!pb.isError, pb.text);

      // Suche: jede Bestandsdatei genau einmal, unter data/master, nie in den Generationen.
      const treffer = (await s.werkzeug("dateien_suchen", { muster: "konten.json" })).text.split("\n");
      assert.deepEqual(treffer, ["data/master/konten.json"]);
      const gelesen = await s.werkzeug("datei_lesen", { pfad: "data/master/konten.json" });
      assert.ok(!gelesen.isError, gelesen.text);
      // Ein fremder Symlink unter data/ wird weiter nicht verfolgt.
      symlinkSync(abzug.wurzel, join(data, "ausbruch"));
      writeFileSync(join(abzug.wurzel, "geheim.json"), "{}");
      assert.equal((await s.werkzeug("dateien_suchen", { muster: "geheim.json" })).text, "Keine Treffer.");
    } finally {
      await s.beenden();
    }
    assert.deepEqual(readdirSync(join(data, "master.gen", "generationen", "000001")).filter((n) => n.startsWith(".leser-")), []);
  } finally {
    abzug.aufraeumen();
  }
});

test("MCP-Dateisuche behandelt einen Inbox-Unterordner als normalen Ordner", async (t) => {
  const abzug = legeAbzugAn();
  t.after(abzug.aufraeumen);
  const unterordner = join(abzug.inbox, "ablage");
  const leer = join(abzug.wurzel, "leerer-testordner");
  await mkdir(join(unterordner, "generationen"), { recursive: true });
  await mkdir(leer);
  symlinkSync(leer, join(unterordner, "aktuell"));
  await writeFile(join(unterordner, "notiz.txt"), "Ablage im Testbestand\n");
  const s = starteServer(abzug);
  try {
    const treffer = await s.werkzeug("dateien_suchen", { muster: "data/inbox/ablage/**" });
    assert.equal(treffer.text, "data/inbox/ablage/notiz.txt");
  } finally {
    await s.beenden();
  }
});
