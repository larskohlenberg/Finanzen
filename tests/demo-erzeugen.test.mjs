// Der Demobestand wird erzeugt (app/tools/demo-erzeugen.mjs): derselbe Lauf
// ergibt dieselben Dateien, und die eingecheckten Dateien sind genau diese.
// Wer die Demo aendert, aendert das Drehbuch und erzeugt neu.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { erzeugeDemo, serialisiere } from "../app/tools/demo-erzeugen.mjs";
import { validateMasterData } from "../app/tools/validator.mjs";

const { dateien } = erzeugeDemo();

test("Demo-Generator ist deterministisch und entspricht den eingecheckten Dateien", () => {
  const zweiter = erzeugeDemo().dateien;
  for (const [name, wert] of Object.entries(dateien)) {
    const text = serialisiere(name, wert);
    assert.equal(serialisiere(name, zweiter[name]), text, `${name} nicht deterministisch`);
    assert.equal(readFileSync(new URL(`../app/data/demo/${name}`, import.meta.url), "utf8"), text, `${name} weicht ab: node app/tools/demo-erzeugen.mjs data/demo --schreiben`);
  }
});

test("Erzeugter Demobestand ist valide", () => {
  const daten = Object.fromEntries(Object.entries(dateien).map(([name, wert]) => [name.replace(/\.jsonl?$/, ""), wert]));
  assert.deepEqual(validateMasterData(daten).errors, []);
});
