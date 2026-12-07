import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

test("Vorschau, Erstinstallation und fortlaufende Kennung", async (t) => {
  const ort = await mkdtemp(join(tmpdir(), "neuer-mandant-"));
  t.after(() => rm(ort, { recursive: true, force: true }));
  const lauf = (...args) => spawnSync(process.execPath, ["app/tools/neuer-mandant.mjs", ...args], {
    env: { ...process.env, FINANZEN_DATEN: ort }, encoding: "utf8",
  });
  assert.equal(lauf("--name=Haushalt").status, 2);
  const vorschau = lauf("--name=Haushalt", "--admin=eigentuemer");
  assert.equal(vorschau.status, 0, vorschau.stderr);
  assert.match(vorschau.stdout, /Vorschau.*MND-001/s);
  assert.deepEqual(await readdir(ort), []);
  const erster = lauf("--name=Haushalt", "--admin=eigentuemer", "--schreiben");
  assert.equal(erster.status, 0, erster.stderr);
  const zweiter = lauf("--name=Eltern", "--schreiben");
  assert.equal(zweiter.status, 0, zweiter.stderr);
  const zugang = JSON.parse(await readFile(join(ort, "zugang", "zugang.json"), "utf8"));
  assert.deepEqual(zugang.benutzer[0].rechte, { "MND-001": "schreiben" });
  const register = JSON.parse(await readFile(join(ort, "zugang", "mandanten.json"), "utf8"));
  assert.deepEqual(register.mandanten.map((m) => m.id), ["MND-001", "MND-002"]);
  assert.deepEqual(await readdir(join(ort, "mandanten", "MND-002")), ["Belege", "import-profile", "inbox", "master", "papierkorb"]);
});
