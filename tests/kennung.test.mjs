import assert from "node:assert/strict";
import { test } from "node:test";
import { MANDANT_MUSTER, istMandantenKennung, naechsteKennung } from "../app/zugang/kennung.mjs";

test("naechsteKennung zaehlt ueber die hoechste hinaus", () => {
  assert.equal(naechsteKennung([]), "MND-001");
  assert.equal(naechsteKennung(["MND-001", "MND-003"]), "MND-004");
  assert.equal(naechsteKennung(["MND-003", "MND-001"]), "MND-004");
  assert.equal(naechsteKennung(["MND-998"]), "MND-999");
  assert.throws(() => naechsteKennung(["MND-999"]), Error);
});

test("Mandantenkennungen erfordern das genaue Format", () => {
  assert.deepEqual(MANDANT_MUSTER, /^MND-\d{3}$/);
  assert.equal(istMandantenKennung("MND-012"), true);
  for (const wert of ["mnd-012", "MND-12", "MND-0123", "MND-012/", "", null, 12]) {
    assert.equal(istMandantenKennung(wert), false);
    assert.throws(() => naechsteKennung(["MND-001", wert]), Error);
  }
});
