import assert from "node:assert/strict";
import { test } from "node:test";
import { regelzahlungLoesen } from "../app/tools/regelzahlung-loesen.mjs";
import { matchRegelzahlungen } from "../app/tools/regelzahlung-matcher.mjs";
import { validateMasterData } from "../app/tools/validator.mjs";

const tx = (id, over = {}) => ({
  transaktion_id: id,
  konto_id: "KTO-001",
  buchungsdatum: "2026-01-28",
  betrag: "-100.00",
  gegenpartei: "Max Mustermann",
  verwendungszweck: "Sparplan",
  kategorisierung_status: "bestaetigt",
  ist_transfer: false,
  kategorie_id: "KAT-001",
  ...over,
});
const rz = {
  regelzahlung_id: "RZ-001",
  bezeichnung: "Sparrate",
  betrag: "-100.00",
  rhythmus_einheit: "monat",
  rhythmus_intervall: 1,
  anker_datum: "2026-01-28",
  status: "bestaetigt",
  erstellt_am: "2026-01-01",
  qualitaet: "belegt",
  konto_id: "KTO-001",
  kategorie_id: "KAT-001",
};

test("loesen entfernt regelzahlung_id und schliesst die Buchung aus", () => {
  const out = regelzahlungLoesen({ transaktionen: [tx("T1", { regelzahlung_id: "RZ-001" }), tx("T2")], ids: ["T1"] });
  assert.equal(out.blockiert, false);
  assert.equal(out.transaktionen[0].regelzahlung_id, undefined);
  assert.equal(out.transaktionen[0].regelzahlung_ausgeschlossen, true);
  assert.deepEqual(out.transaktionen[1], tx("T2"));
  assert.deepEqual(out.report.geloest, [{ transaktion_id: "T1", regelzahlung_id: "RZ-001" }]);
});

test("loesen einer Buchung ohne Zuordnung schliesst sie trotzdem aus", () => {
  const out = regelzahlungLoesen({ transaktionen: [tx("T1")], ids: ["T1"] });
  assert.equal(out.transaktionen[0].regelzahlung_ausgeschlossen, true);
  assert.deepEqual(out.report.geloest, [{ transaktion_id: "T1", regelzahlung_id: null }]);
});

test("automatisch gibt die Buchung an den Matcher zurueck", () => {
  const out = regelzahlungLoesen({ transaktionen: [tx("T1", { regelzahlung_ausgeschlossen: true })], ids: ["T1"], automatisch: true });
  assert.equal(out.transaktionen[0].regelzahlung_ausgeschlossen, undefined);
  assert.equal(out.report.freigegeben, 1);
});

test("unbekannte ID blockiert und aendert nichts", () => {
  const transaktionen = [tx("T1", { regelzahlung_id: "RZ-001" })];
  const out = regelzahlungLoesen({ transaktionen, ids: ["T9"] });
  assert.equal(out.blockiert, true);
  assert.deepEqual(out.report.nicht_gefunden, ["T9"]);
  assert.equal(out.transaktionen, transaktionen);
});

test("ohne ids ist das ein Fehler", () => {
  assert.throws(() => regelzahlungLoesen({ transaktionen: [tx("T1")], ids: [] }), /ids/);
});

test("der Matcher ordnet eine ausgeschlossene Buchung nicht wieder zu", () => {
  const transaktionen = [
    tx("T1"),
    tx("T2", { buchungsdatum: "2026-02-28", betrag: "-105.00", regelzahlung_ausgeschlossen: true }),
    tx("T3", { buchungsdatum: "2026-03-28" }),
  ];
  const out = matchRegelzahlungen(transaktionen, [rz]);
  const zugeordnet = out.zuordnungen.map((z) => z.transaktion_id).sort();
  assert.deepEqual(zugeordnet, ["T1", "T3"]);
  assert.equal(out.transaktionen.find((t) => t.transaktion_id === "T2").regelzahlung_id, undefined);
});

test("Validator: Ausschluss und regelzahlung_id zugleich ist ein Fehler", () => {
  const daten = (txs) => ({ transaktionen: txs, regelzahlungen: [rz] });
  const ok = validateMasterData(daten([tx("T1", { regelzahlung_ausgeschlossen: true })]));
  assert.ok(!JSON.stringify(ok.errors ?? []).includes("regelzahlung_ausgeschlossen"), JSON.stringify(ok.errors));
  const kaputt = validateMasterData(daten([tx("T1", { regelzahlung_ausgeschlossen: true, regelzahlung_id: "RZ-001" })]));
  assert.ok(JSON.stringify(kaputt.errors ?? []).includes("regelzahlung_ausgeschlossen"), JSON.stringify(kaputt.errors));
});
