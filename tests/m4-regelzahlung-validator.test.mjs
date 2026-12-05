import { test } from "node:test";
import assert from "node:assert/strict";
import { validateMasterData } from "../app/tools/validator.mjs";

function base() {
  return {
    personen: [{ person_id: "PER-001", name: "Person A", status: "aktiv" }],
    konten: [{ konto_id: "KTO-001", name: "Giro", kontotyp: "giro", inhaber_person_ids: ["PER-001"], liquiditaetsrelevant: true, status: "aktiv" }],
    kategorien: [{ kategorie_id: "KAT-001", name: "Gehalt", typ: "einnahme", lebenshaltung_relevant: false, status: "aktiv" }],
    transaktionen: [],
    transfers: [],
  };
}

function rz(extra = {}) {
  return { regelzahlung_id: "RZ-001", bezeichnung: "Gehalt", betrag: "3500.00", rhythmus_einheit: "monat", rhythmus_intervall: 1, anker_datum: "2026-01-30", status: "bestaetigt", kategorie_id: "KAT-001", erstellt_am: "2026-06-02", qualitaet: "belegt", ...extra };
}

test("gueltige Regelzahlung passiert den Validator", () => {
  const data = { ...base(), regelzahlungen: [rz()] };
  const result = validateMasterData(data);
  assert.equal(result.valid, true, result.errors.join("\n"));
});

test("fehlendes regelzahlungen-Feld ist erlaubt (optional)", () => {
  const result = validateMasterData(base());
  assert.equal(result.valid, true, result.errors.join("\n"));
});

test("unbekannte kategorie_id wird gemeldet", () => {
  const data = { ...base(), regelzahlungen: [rz({ kategorie_id: "KAT-999" })] };
  const result = validateMasterData(data);
  assert.equal(result.valid, false);
  assert.match(result.errors.join("\n"), /KAT-999 existiert nicht/);
});

test("aktiv_bis vor anker_datum wird gemeldet", () => {
  const data = { ...base(), regelzahlungen: [rz({ anker_datum: "2026-05-01", aktiv_bis: "2026-04-01" })] };
  const result = validateMasterData(data);
  assert.equal(result.valid, false);
  assert.match(result.errors.join("\n"), /aktiv_bis: liegt vor anker_datum/);
});

test("rhythmus_intervall 0 ist ungueltig", () => {
  const data = { ...base(), regelzahlungen: [rz({ rhythmus_intervall: 0 })] };
  const result = validateMasterData(data);
  assert.equal(result.valid, false);
  assert.match(result.errors.join("\n"), /rhythmus_intervall: muss mindestens 1 sein/);
});

test("nicht-ganzzahliges rhythmus_intervall ist ungueltig", () => {
  const data = { ...base(), regelzahlungen: [rz({ rhythmus_intervall: 1.5 })] };
  const result = validateMasterData(data);
  assert.equal(result.valid, false);
  assert.match(result.errors.join("\n"), /rhythmus_intervall: muss eine Ganzzahl sein/);
});

test("Regelzahlung mit qualitaet=geschaetzt und quelle_hinweis ist valide", () => {
  const data = { ...base(), regelzahlungen: [rz({ qualitaet: "geschaetzt", quelle_hinweis: "Vertrag.pdf" })] };
  const result = validateMasterData(data);
  assert.equal(result.valid, true, result.errors.join("\n"));
});

test("bestaetigte Regelzahlung ohne qualitaet ist Fehler", () => {
  const ohneQualitaet = rz();
  delete ohneQualitaet.qualitaet;
  const data = { ...base(), regelzahlungen: [ohneQualitaet] };
  const result = validateMasterData(data);
  assert.equal(result.valid, false);
  assert.match(result.errors.join("\n"), /qualitaet.*Pflichtfeld fehlt/);
});

test("Regelzahlung mit unbekannter qualitaet ist Fehler", () => {
  const data = { ...base(), regelzahlungen: [rz({ qualitaet: "vielleicht" })] };
  const result = validateMasterData(data);
  assert.equal(result.valid, false);
  assert.ok(result.errors.some((e) => e.includes("qualitaet")));
});

test("konto_id ist optional und muss auf ein bestehendes Konto zeigen", () => {
  assert.equal(validateMasterData({ ...base(), regelzahlungen: [rz({ konto_id: "KTO-001" })] }).valid, true);
  const result = validateMasterData({ ...base(), regelzahlungen: [rz({ konto_id: "KTO-999" })] });
  assert.equal(result.valid, false);
  assert.match(result.errors.join("\n"), /regelzahlungen\.RZ-001\.konto_id: KTO-999 existiert nicht/);
});

test("betrag_verlauf: gueltig mit aufsteigendem bis und passendem Vorzeichen", () => {
  const data = { ...base(), regelzahlungen: [rz({ betrag_verlauf: [{ bis: "2025-12-31", betrag: "3300.00" }, { bis: "2026-06-30", betrag: "3400.00", bemerkung: "Tariferhoehung" }] })] };
  const result = validateMasterData(data);
  assert.equal(result.valid, true, result.errors.join("\n"));
});

test("betrag_verlauf: Reihenfolge, Vorzeichen, aktiv_bis und unbekannte Felder werden gemeldet", () => {
  const data = { ...base(), regelzahlungen: [rz({ aktiv_bis: "2026-12-31", betrag_verlauf: [
    { bis: "2026-06-30", betrag: "3400.00" },
    { bis: "2026-03-31", betrag: "-3300.00", von: "2026-01-01" },
    { bis: "2027-01-31", betrag: "3,00" },
  ] })] };
  const fehler = validateMasterData(data).errors.join("\n");
  assert.match(fehler, /betrag_verlauf\[1\]\.bis.*aufsteigend/);
  assert.match(fehler, /betrag_verlauf\[1\]\.betrag.*Vorzeichen/);
  assert.match(fehler, /betrag_verlauf\[1\]\.von.*unbekanntes Feld/);
  assert.match(fehler, /betrag_verlauf\[2\]\.bis.*aktiv_bis/);
  assert.match(fehler, /betrag_verlauf\[2\]\.betrag.*Decimal/);
});
