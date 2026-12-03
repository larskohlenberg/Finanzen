import { test } from "node:test";
import assert from "node:assert/strict";
import { validateMasterData } from "../app/tools/validate-core.mjs";

const TXN_BEITRAG = "TXN-11111111-1111-4111-8111-111111111111";

function basis(extra = {}) {
  return {
    personen: [{ person_id: "PER-001", name: "Lena", status: "aktiv" }],
    konten: [],
    kategorien: [],
    transaktionen: [],
    transfers: [],
    ...extra,
  };
}

function beitragsTransaktion(extra = {}) {
  return {
    transaktion_id: TXN_BEITRAG,
    dedupe_hash: "hash-vorsorge-beitrag",
    rohquelle: "Belege/2026/Versicherungen/beitrag.csv",
    konto_id: "KTO-001",
    buchungsdatum: "2026-06-15",
    betrag: "-162.00",
    gegenpartei: "MusterversicherungA",
    verwendungszweck: "Riester Beitrag",
    kategorisierung_status: "offen",
    ist_transfer: false,
    ...extra,
  };
}

test("Transaktion darf eine existierende Regelzahlung erfüllen", () => {
  const result = validateMasterData(basis({
    konten: [{ konto_id: "KTO-001", name: "Giro", kontotyp: "giro", inhaber_person_ids: ["PER-001"], liquiditaetsrelevant: true, status: "aktiv" }],
    regelzahlungen: [{ regelzahlung_id: "RZ-001", bezeichnung: "Riester", betrag: "-162.00", rhythmus_einheit: "monat", rhythmus_intervall: 1, anker_datum: "2026-01-01", status: "bestaetigt", erstellt_am: "2026-01-01", qualitaet: "belegt" }],
    transaktionen: [beitragsTransaktion({ regelzahlung_id: "RZ-001" })],
  }));
  assert.deepEqual(result.errors, []);
});

test("Transaktion darf keine unbekannte Regelzahlung referenzieren", () => {
  const result = validateMasterData(basis({
    konten: [{ konto_id: "KTO-001", name: "Giro", kontotyp: "giro", inhaber_person_ids: ["PER-001"], liquiditaetsrelevant: true, status: "aktiv" }],
    regelzahlungen: [],
    transaktionen: [beitragsTransaktion({ regelzahlung_id: "RZ-999" })],
  }));
  assert.match(result.errors.join("\n"), /regelzahlung_id.*RZ-999.*existiert nicht/);
});

test("valide Vorsorge (Riester als gebundenes Kapital) besteht", () => {
  const data = basis({
    vorsorge: [{
      vorsorge_id: "VS-001", art: "riester", name: "Riester Lena", person_id: "PER-001",
      status: "aktiv", kapitalbildend: false, kapitalwahl: "offen", geprueft_am: "2026-01-15",
    }],
  });
  assert.deepEqual(validateMasterData(data).errors, []);
});

test("unbekannte art ist Fehler", () => {
  const data = basis({ vorsorge: [{ vorsorge_id: "VS-001", art: "krypto", name: "X", person_id: "PER-001", status: "aktiv", kapitalbildend: false }] });
  assert.ok(validateMasterData(data).errors.some((e) => e.includes("art")));
});

test("fehlendes kapitalbildend ist Fehler", () => {
  const data = basis({ vorsorge: [{ vorsorge_id: "VS-001", art: "schutzversicherung", name: "KFZ-HV", person_id: "PER-001", status: "aktiv" }] });
  assert.ok(validateMasterData(data).errors.some((e) => e.includes("kapitalbildend")));
});

test("kapitalbildend muss boolean sein", () => {
  const data = basis({ vorsorge: [{ vorsorge_id: "VS-001", art: "riester", name: "X", person_id: "PER-001", status: "aktiv", kapitalbildend: "ja" }] });
  assert.ok(validateMasterData(data).errors.some((e) => e.includes("kapitalbildend")));
});

test("vorsorge-Zeitwert mit rueckkaufswert ist valide", () => {
  const data = basis({
    vorsorge: [{ vorsorge_id: "VS-001", art: "rentenversicherung", name: "R", person_id: "PER-001", status: "aktiv", kapitalbildend: true }],
    zeitwerte: [{ entitaet: "vorsorge", entitaet_id: "VS-001", feld: "rueckkaufswert", wert: "9100.00", standdatum: "2026-01-01", qualitaet: "belegt" }],
  });
  assert.deepEqual(validateMasterData(data).errors, []);
});

test("vorsorge-Zeitwert auf unbekannte vorsorge_id ist Fehler", () => {
  const data = basis({
    vorsorge: [],
    zeitwerte: [{ entitaet: "vorsorge", entitaet_id: "VS-999", feld: "erwartete_rente", wert: "1480.00", standdatum: "2026-01-01", qualitaet: "geschaetzt" }],
  });
  assert.ok(validateMasterData(data).errors.some((e) => e.includes("VS-999")));
});

test("Regelzahlung mit gueltiger vorsorge_id ist valide", () => {
  const data = basis({
    vorsorge: [{ vorsorge_id: "VS-001", art: "schutzversicherung", name: "KFZ", person_id: "PER-001", status: "aktiv", kapitalbildend: false }],
    regelzahlungen: [{ regelzahlung_id: "RZ-001", bezeichnung: "KFZ-Beitrag", betrag: "-92.00", rhythmus_einheit: "jahr", rhythmus_intervall: 1, anker_datum: "2026-01-01", status: "bestaetigt", erstellt_am: "2026-01-01", qualitaet: "belegt", vorsorge_id: "VS-001" }],
  });
  assert.deepEqual(validateMasterData(data).errors, []);
});

test("Regelzahlung mit unbekannter vorsorge_id ist Fehler", () => {
  const data = basis({
    vorsorge: [],
    regelzahlungen: [{ regelzahlung_id: "RZ-001", bezeichnung: "X", betrag: "-92.00", rhythmus_einheit: "jahr", rhythmus_intervall: 1, anker_datum: "2026-01-01", status: "bestaetigt", erstellt_am: "2026-01-01", vorsorge_id: "VS-404" }],
  });
  assert.ok(validateMasterData(data).errors.some((e) => e.includes("VS-404")));
});

test("Vorsorge mit unbekannter person_id ist Fehler", () => {
  const data = basis({ vorsorge: [{ vorsorge_id: "VS-001", art: "riester", name: "R", person_id: "PER-999", status: "aktiv", kapitalbildend: true }] });
  assert.ok(validateMasterData(data).errors.some((e) => e.includes("PER-999")));
});

test("ersetzt_vorsorge_id muss auf existierende Vorsorge zeigen", () => {
  const data = basis({ vorsorge: [{ vorsorge_id: "VS-002", art: "schutzversicherung", name: "KFZ neu", person_id: "PER-001", status: "aktiv", kapitalbildend: false, ersetzt_vorsorge_id: "VS-001" }] });
  assert.ok(validateMasterData(data).errors.some((e) => e.includes("ersetzt_vorsorge_id")));
});

// Versichertes Objekt: eine Immobilie oder ein Vermoegenswert, hoechstens eines.
const ANTEIL = [{ person_id: "PER-001", zaehler: 1, nenner: 1 }];
const objekte = {
  immobilien: [{ immobilie_id: "IMM-001", bezeichnung: "Wohnung", eigentumsanteile: ANTEIL, status: "aktiv" }],
  vermoegenswerte: [{ vermoegenswert_id: "VMW-001", typ: "sonstiges", bezeichnung: "Auto", eigentumsanteile: ANTEIL, status: "aktiv" }],
};
const versicherung = (extra) => ({ vorsorge_id: "VS-001", art: "schutzversicherung", name: "Versicherung", person_id: "PER-001", status: "aktiv", kapitalbildend: false, ...extra });

test("versichertes Objekt: existierende Immobilie oder existierender Vermoegenswert ist gueltig", () => {
  for (const feld of [{ immobilie_id: "IMM-001", sparte: "wohngebaeude" }, { vermoegenswert_id: "VMW-001", sparte: "kfz" }]) {
    assert.deepEqual(validateMasterData(basis({ ...objekte, vorsorge: [versicherung(feld)] })).errors, []);
  }
});

test("versichertes Objekt: fehlende ID ist ein harter Fehler", () => {
  const imm = validateMasterData(basis({ ...objekte, vorsorge: [versicherung({ immobilie_id: "IMM-404" })] }));
  assert.ok(imm.befunde.some((b) => b.code === "verweis" && b.objekt === "VS-001" && b.feld === "immobilie_id" && b.stufe === "fehler"), JSON.stringify(imm.befunde));
  const vmw = validateMasterData(basis({ ...objekte, vorsorge: [versicherung({ vermoegenswert_id: "VMW-404" })] }));
  assert.ok(vmw.errors.some((e) => e.includes("vermoegenswert_id") && e.includes("VMW-404")));
});

test("versichertes Objekt: Immobilie und Vermoegenswert zugleich ist ein Fehler", () => {
  const r = validateMasterData(basis({ ...objekte, vorsorge: [versicherung({ immobilie_id: "IMM-001", vermoegenswert_id: "VMW-001" })] }));
  assert.ok(r.befunde.some((b) => b.code === "objekt-bezug" && b.objekt === "VS-001"), JSON.stringify(r.befunde));
});

test("versichertes Objekt: falsches ID-Format ist ein Fehler", () => {
  const r = validateMasterData(basis({ ...objekte, vorsorge: [versicherung({ immobilie_id: "VMW-001" })] }));
  assert.ok(r.errors.some((e) => e.includes("immobilie_id")));
});

test("vorsorge-leistung-Annahme mit unbekannter vorsorge_id ist Fehler", () => {
  const data = basis({
    vorsorge: [],
    szenarien: [{ szenario_id: "SZN-001", name: "Ruhestand", status: "entwurf", stand: "2026-06-28", reichweite_bis: "2050-12-31", erstellt_am: "2026-06-28",
      annahmen: [{ annahme_id: "A1", art: "vorsorge-leistung", vorsorge_id: "VS-777", arm: "rente", ab: "2042-01-01" }] }],
  });
  assert.ok(validateMasterData(data).errors.some((e) => e.includes("VS-777")));
});

test("vorsorge-leistung: fortfuehrung nur beim Kapital-Arm, beitragsfrei braucht beitragsfrei_ab", () => {
  const fehler = (annahme) => validateMasterData(basis({
    vorsorge: [{ vorsorge_id: "VS-003", art: "lebensversicherung", name: "LV", person_id: "PER-001", status: "aktiv", kapitalbildend: true }],
    szenarien: [{ szenario_id: "SZN-001", name: "LV", status: "entwurf", stand: "2026-06-28", reichweite_bis: "2050-12-31", erstellt_am: "2026-06-28",
      annahmen: [{ annahme_id: "A1", art: "vorsorge-leistung", vorsorge_id: "VS-003", arm: "kapital", ab: "2041-03-01", qualitaet: "belegt", ...annahme }] }],
  })).errors.filter((e) => e.includes("SZN-001"));
  assert.deepEqual(fehler({}), []);
  assert.deepEqual(fehler({ fortfuehrung: "beitragsfrei", beitragsfrei_ab: "2026-09-01" }), []);
  assert.deepEqual(fehler({ fortfuehrung: "kuendigen" }), []);
  assert.ok(fehler({ fortfuehrung: "pausieren" }).some((e) => e.includes("fortfuehrung ungueltig")));
  assert.ok(fehler({ fortfuehrung: "beitragsfrei" }).some((e) => e.includes("beitragsfrei_ab")));
  assert.ok(fehler({ fortfuehrung: "beitragsfrei", beitragsfrei_ab: "2042-01-01" }).some((e) => e.includes("beitragsfrei_ab")), "nach ab");
  assert.ok(fehler({ beitragsfrei_ab: "2026-09-01" }).some((e) => e.includes("nur mit fortfuehrung beitragsfrei")));
  assert.ok(fehler({ arm: "rente", fortfuehrung: "kuendigen" }).some((e) => e.includes("nur beim arm kapital")));
});

// --- Review-Fixes ---

test("gegenbuchung(vorsorge) mit existierender vorsorge_id ist valide", () => {
  const data = basis({
    vorsorge: [{ vorsorge_id: "VS-003", art: "lebensversicherung", name: "LV", person_id: "PER-001", status: "aktiv", kapitalbildend: true }],
    szenarien: [{ szenario_id: "SZN-001", name: "Kapital", status: "entwurf", stand: "2026-06-28", reichweite_bis: "2030-12-31", erstellt_am: "2026-06-28",
      annahmen: [{ annahme_id: "A1", art: "einmalzahlung", qualitaet: "belegt", datum: "2027-01-15", betrag: "9100.00", gegenbuchung: { ziel_typ: "vorsorge", ziel_id: "VS-003" } }] }],
  });
  assert.deepEqual(validateMasterData(data).errors, []);
});

test("gegenbuchung(vorsorge) mit unbekannter ziel_id ist Fehler", () => {
  const data = basis({
    vorsorge: [{ vorsorge_id: "VS-003", art: "lebensversicherung", name: "LV", person_id: "PER-001", status: "aktiv", kapitalbildend: true }],
    szenarien: [{ szenario_id: "SZN-001", name: "Kapital", status: "entwurf", stand: "2026-06-28", reichweite_bis: "2030-12-31", erstellt_am: "2026-06-28",
      annahmen: [{ annahme_id: "A1", art: "einmalzahlung", qualitaet: "belegt", datum: "2027-01-15", betrag: "9100.00", gegenbuchung: { ziel_typ: "vorsorge", ziel_id: "VS-404" } }] }],
  });
  assert.ok(validateMasterData(data).errors.some((e) => e.includes("VS-404")));
});

test("doppelter Abbau derselben Vorsorge im Szenario ist Fehler", () => {
  const data = basis({
    vorsorge: [{ vorsorge_id: "VS-003", art: "lebensversicherung", name: "LV", person_id: "PER-001", status: "aktiv", kapitalbildend: true }],
    szenarien: [{ szenario_id: "SZN-001", name: "Kapital", status: "entwurf", stand: "2026-06-28", reichweite_bis: "2030-12-31", erstellt_am: "2026-06-28",
      annahmen: [
        { annahme_id: "A1", art: "einmalzahlung", qualitaet: "belegt", datum: "2027-01-15", betrag: "9100.00", gegenbuchung: { ziel_typ: "vorsorge", ziel_id: "VS-003" } },
        { annahme_id: "A2", art: "einmalzahlung", qualitaet: "belegt", datum: "2028-01-15", betrag: "9100.00", gegenbuchung: { ziel_typ: "vorsorge", ziel_id: "VS-003" } },
      ] }],
  });
  assert.ok(validateMasterData(data).errors.some((e) => e.includes("mehrfach abgebaut")));
});

test("gesetzliche-rente darf nicht kapitalbildend sein", () => {
  const data = basis({ vorsorge: [{ vorsorge_id: "VS-001", art: "gesetzliche-rente", name: "GRV Lena", person_id: "PER-001", status: "geplant", kapitalbildend: true }] });
  assert.ok(validateMasterData(data).errors.some((e) => e.includes("kapitalbildend")));
});

test("schutzversicherung darf nicht kapitalbildend sein", () => {
  const data = basis({ vorsorge: [{ vorsorge_id: "VS-001", art: "schutzversicherung", name: "Risiko-LV", person_id: "PER-001", status: "aktiv", kapitalbildend: true }] });
  assert.ok(validateMasterData(data).errors.some((e) => e.includes("kapitalbildend")));
});

test("Riester darf nicht kapitalbildend sein, als gebundenes Kapital mit Rueckkaufswert aber valide", () => {
  const kb = basis({ vorsorge: [{ vorsorge_id: "VS-001", art: "riester", name: "Riester", person_id: "PER-001", status: "aktiv", kapitalbildend: true }] });
  assert.ok(validateMasterData(kb).errors.some((e) => e.includes("VS-001.kapitalbildend") && e.includes("zweckgebunden")));
  const gebunden = basis({
    vorsorge: [{ vorsorge_id: "VS-001", art: "riester", name: "Riester", person_id: "PER-001", status: "aktiv", kapitalbildend: false, kapitalwahl: "offen" }],
    zeitwerte: [{ entitaet: "vorsorge", entitaet_id: "VS-001", feld: "rueckkaufswert", wert: "9100.00", standdatum: "2026-01-01", qualitaet: "belegt" }],
  });
  assert.deepEqual(validateMasterData(gebunden).errors, []);
});

test("Vorsorge-Status muss zu eingeschraenkter art passen", () => {
  const gesetzlicheRente = basis({
    vorsorge: [{ vorsorge_id: "VS-001", art: "gesetzliche-rente", name: "GRV", person_id: "PER-001", status: "aktiv", kapitalbildend: false }],
  });
  const lebensversicherung = basis({
    vorsorge: [{ vorsorge_id: "VS-002", art: "lebensversicherung", name: "LV", person_id: "PER-001", status: "laufend", kapitalbildend: true }],
  });

  assert.ok(validateMasterData(gesetzlicheRente).errors.includes(
    "vorsorge.VS-001.status: status aktiv passt nicht zu art gesetzliche-rente; erlaubt: geplant|laufend|beendet",
  ));
  assert.ok(validateMasterData(lebensversicherung).errors.includes(
    "vorsorge.VS-002.status: status laufend passt nicht zu art lebensversicherung; erlaubt: aktiv|gekuendigt|ruhend",
  ));
});

test("Hybrid-Vorsorgearten erlauben beide Statusfamilien", () => {
  const data = basis({
    vorsorge: [
      { vorsorge_id: "VS-001", art: "riester", name: "Riester aktiv", person_id: "PER-001", status: "aktiv", kapitalbildend: false },
      { vorsorge_id: "VS-002", art: "riester", name: "Riester laufend", person_id: "PER-001", status: "laufend", kapitalbildend: false },
    ],
  });

  assert.deepEqual(validateMasterData(data).errors, []);
});

test("zeitwert-feld muss zur Entitaet passen (konto.rueckkaufswert ist Fehler)", () => {
  const data = basis({
    konten: [{ konto_id: "KTO-001", name: "Giro", kontotyp: "giro", inhaber_person_ids: ["PER-001"], liquiditaetsrelevant: true, status: "aktiv" }],
    zeitwerte: [{ entitaet: "konto", entitaet_id: "KTO-001", feld: "rueckkaufswert", wert: "9100.00", standdatum: "2026-01-01", qualitaet: "belegt" }],
  });
  assert.ok(validateMasterData(data).errors.some((e) => e.includes("feld")));
});

test("zeitwert-feld passend zur Entitaet ist valide (konto.kontostand)", () => {
  const data = basis({
    konten: [{ konto_id: "KTO-001", name: "Giro", kontotyp: "giro", inhaber_person_ids: ["PER-001"], liquiditaetsrelevant: true, status: "aktiv" }],
    zeitwerte: [{ entitaet: "konto", entitaet_id: "KTO-001", feld: "kontostand", wert: "4850.00", standdatum: "2026-01-01", qualitaet: "belegt" }],
  });
  assert.deepEqual(validateMasterData(data).errors, []);
});

const mitDynamik = (dynamik) => basis({ vorsorge: [{ vorsorge_id: "VS-001", art: "lebensversicherung", name: "LV", person_id: "PER-001", status: "aktiv", kapitalbildend: true, dynamik }] });

test("dynamik mit Termin und Verlauf ist gueltig", () => {
  const data = mitDynamik({ termin: "11-01", erlischt_nach: 3, verlauf: [{ termin: "2024-11-01", entscheidung: "angenommen" }, { termin: "2025-11-01", entscheidung: "abgelehnt", bemerkung: "Widerspruch per Brief" }] });
  assert.deepEqual(validateMasterData(data).errors, []);
});

test("dynamik.termin muss MM-TT sein", () => {
  assert.ok(validateMasterData(mitDynamik({ termin: "2026-11-01" })).errors.some((e) => e.includes("dynamik.termin")));
  assert.ok(validateMasterData(mitDynamik({ termin: "13-01" })).errors.some((e) => e.includes("dynamik.termin")));
});

test("dynamik.verlauf: Entscheidung aus der Liste, je Jahr nur eine", () => {
  const falsch = validateMasterData(mitDynamik({ termin: "11-01", verlauf: [{ termin: "2025-11-01", entscheidung: "vielleicht" }] })).errors;
  assert.ok(falsch.some((e) => e.includes("entscheidung")));
  const doppelt = validateMasterData(mitDynamik({ termin: "11-01", verlauf: [{ termin: "2025-11-01", entscheidung: "abgelehnt" }, { termin: "2025-12-01", entscheidung: "angenommen" }] })).errors;
  assert.ok(doppelt.some((e) => e.includes("2025 ist schon erfasst")));
});

test("dynamik: unbekannte Felder und falsche Schwelle", () => {
  const errors = validateMasterData(mitDynamik({ termin: "11-01", erlischt_nach: 0, quote: "3 %" })).errors;
  assert.ok(errors.some((e) => e.includes("dynamik.quote: unbekanntes Feld")));
  assert.ok(errors.some((e) => e.includes("erlischt_nach")));
});
