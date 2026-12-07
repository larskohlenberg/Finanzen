import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cp, link, mkdir, mkdtemp, readFile, readlink, readdir, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

const demo = new URL("../app/data/demo/", import.meta.url);

async function variante(t) {
  const ort = await mkdtemp(join(tmpdir(), "mandanten-umzug-"));
  t.after(() => rm(ort, { recursive: true, force: true }));
  const lauf = (...args) => spawnSync(process.execPath, ["app/tools/mandanten-umzug.mjs", "--admin=eigentuemer", "--mitglieder=mitglied", ...args], {
    env: { ...process.env, FINANZEN_DATEN: ort }, encoding: "utf8",
  });
  return { ort, lauf };
}

test("Umzug erhaelt Generationen und Hardlinks", async (t) => {
  const { ort, lauf } = await variante(t);
  const master = join(ort, "master");
  const erste = join(master, "generationen", "000001");
  const zweite = join(master, "generationen", "000002");
  await cp(demo, erste, { recursive: true });
  await cp(demo, zweite, { recursive: true });
  await rm(join(zweite, "konten.json"));
  await link(join(erste, "konten.json"), join(zweite, "konten.json"));
  for (const [ordner, id] of [[erste, "000001"], [zweite, "000002"]]) {
    await writeFile(join(ordner, "MANIFEST.json"), JSON.stringify({ format: 1, id, dateien: {} }));
  }
  await symlink("generationen/000002", join(master, "aktuell"));
  await mkdir(join(ort, "Belege"));
  const vorschau = lauf();
  assert.equal(vorschau.status, 0, vorschau.stderr);
  assert.deepEqual(await readdir(ort), ["Belege", "master"]);
  const r = lauf("--schreiben");
  assert.equal(r.status, 0, r.stderr);
  const ziel = join(ort, "mandanten", "MND-001", "master");
  assert.equal(await readlink(join(ziel, "aktuell")), "generationen/000002");
  assert.equal((await stat(join(ziel, "generationen", "000002", "konten.json"))).nlink, 2);
  const { benutzer } = JSON.parse(await readFile(join(ort, "zugang", "zugang.json"), "utf8"));
  assert.deepEqual(benutzer.map((b) => [b.name, b.admin, b.rechte["MND-001"]]),
    [["eigentuemer", true, "schreiben"], ["mitglied", false, "schreiben"]]);
});

test("ungueltiger Bestand bleibt nach Abbruch am alten Ort", async (t) => {
  const { ort, lauf } = await variante(t);
  await cp(demo, join(ort, "master"), { recursive: true });
  await writeFile(join(ort, "master", "konten.json"), "defekt");
  assert.equal(lauf("--schreiben").status, 1);
  assert.deepEqual(await readdir(ort), ["master"]);
  assert.equal(await readFile(join(ort, "master", "konten.json"), "utf8"), "defekt");
});

test("externes Produktionslayout behaelt master und aktuell einschliesslich Rueckweg", async (t) => {
  const { ort, lauf } = await variante(t);
  const basis = join(ort, "master.gen");
  const generation = join(basis, "generationen", "000001");
  const konten = join(generation, "konten.json");
  await cp(demo, generation, { recursive: true });
  await writeFile(join(generation, "MANIFEST.json"), JSON.stringify({ format: 1, id: "000001", dateien: {} }));
  await symlink("generationen/000001", join(basis, "aktuell"));
  await symlink("master.gen/aktuell", join(ort, "master"));
  await mkdir(join(ort, "inbox"));
  await writeFile(join(ort, "inbox", "beispiel.csv"), "Testinhalt\n");
  await mkdir(join(ort, "Belege"));
  await link(konten, join(ort, "Belege", "inhalt.json"));
  const vorher = await readFile(konten, "utf8");
  const inode = (await stat(konten)).ino;
  const layout = ["Belege", "inbox", "master", "master.gen"];
  const pruefeLayout = async (wurzel, erwarteterInhalt) => {
    assert.equal(await readlink(join(wurzel, "master")), "master.gen/aktuell");
    assert.equal(await readlink(join(wurzel, "master.gen", "aktuell")), "generationen/000001");
    assert.equal(await readFile(join(wurzel, "master", "konten.json"), "utf8"), erwarteterInhalt);
    assert.equal(await readFile(join(wurzel, "inbox", "beispiel.csv"), "utf8"), "Testinhalt\n");
    assert.equal((await stat(join(wurzel, "master", "konten.json"))).ino, inode);
    assert.equal((await stat(join(wurzel, "Belege", "inhalt.json"))).ino, inode);
  };

  const vorschau = lauf();
  assert.equal(vorschau.status, 0, vorschau.stderr);
  assert.deepEqual((await readdir(ort)).sort(), layout);

  await writeFile(konten, "defekt");
  const abbruch = lauf("--schreiben");
  assert.equal(abbruch.status, 1, abbruch.stderr);
  assert.match(abbruch.stderr, /defekt/);
  assert.deepEqual((await readdir(ort)).sort(), layout);
  await pruefeLayout(ort, "defekt");

  await writeFile(konten, vorher);
  const umzug = lauf("--schreiben");
  assert.equal(umzug.status, 0, umzug.stderr);
  assert.deepEqual((await readdir(ort)).sort(), ["mandanten", "zugang"]);
  await pruefeLayout(join(ort, "mandanten", "MND-001"), vorher);
});
