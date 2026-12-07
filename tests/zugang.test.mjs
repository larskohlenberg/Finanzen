import test from "node:test";
import assert from "node:assert/strict";
import {
  pruefe, pruefeZugangsdaten, erlaubteMandanten, istAdmin, istKontext,
  setzeBenutzer, entferneBenutzer, benenneMandant, ZugangFehler,
} from "../app/zugang/zugang.mjs";

const daten = {
  zugang: { format: 1, benutzer: [
    { name: "eigentuemer", anzeigename: "E", admin: true, rechte: { "MND-001": "schreiben", "MND-002": "schreiben" } },
    { name: "mitglied", anzeigename: "M", admin: false, rechte: { "MND-001": "schreiben" } },
    { name: "eltern", anzeigename: "P", admin: false, rechte: { "MND-002": "lesen" } },
    { name: "verwalter", anzeigename: "V", admin: true, rechte: {} },
  ] },
  mandanten: { format: 1, mandanten: [{ id: "MND-001", name: "Haushalt", angelegt: "2026-12-07" }, { id: "MND-002", name: "Eltern", angelegt: "2026-12-07" }] },
};
const web = (benutzer) => ({ weg: "web", benutzer });
const nf = (detail) => ({ ok: false, grund: "nicht-gefunden", detail });

test("Matrix pruefe", () => {
  const f = (b, m, r) => pruefe({ identitaet: web(b), mandant: m, recht: r }, daten);
  assert.equal(f("eigentuemer", "MND-002", "schreiben").ok, true);
  assert.deepEqual(f("mitglied", "MND-002", "lesen"), nf("kein-recht"));
  assert.deepEqual(f("eltern", "MND-002", "schreiben"), nf("nur-lesen"));
  assert.deepEqual(f("verwalter", "MND-001", "lesen"), nf("kein-recht"));
  assert.deepEqual(f("fremd", "MND-001", "lesen"), nf("unbekannter-benutzer"));
  assert.deepEqual(f("eigentuemer", "MND-009", "lesen"), nf("unbekannter-mandant"));
});

test("Pruefreihenfolge: Benutzer vor Mandant vor Recht", () => {
  const f = (b, m, r) => pruefe({ identitaet: web(b), mandant: m, recht: r }, daten);
  assert.deepEqual(f("fremd", "MND-009", "lesen"), nf("unbekannter-benutzer"));
  assert.deepEqual(f("eltern", "MND-009", "schreiben"), nf("unbekannter-mandant"));
  assert.deepEqual(f("eltern", "kaputt", "lesen"), nf("unbekannter-mandant"));
  assert.deepEqual(f(null, "MND-001", "lesen"), nf("unbekannter-benutzer"));
  assert.deepEqual(pruefe({ identitaet: { weg: "gast", benutzer: "mitglied" }, mandant: "MND-001", recht: "lesen" }, daten), nf("unbekannter-benutzer"));
  assert.deepEqual(pruefe({ identitaet: { weg: "mcp-ssh", benutzer: null }, mandant: "MND-001", recht: "lesen" }, daten), nf("unbekannter-benutzer"));
  assert.equal(pruefe({ identitaet: { weg: "mcp-ssh", benutzer: "mitglied" }, mandant: "MND-001", recht: "schreiben" }, daten).ok, true);
});

test("ungueltige Rechtestufe ist ein Programmierfehler", () => {
  for (const r of ["alles", undefined, "keins"]) {
    assert.throws(() => pruefe({ identitaet: web("mitglied"), mandant: "MND-001", recht: r }, daten), ZugangFehler);
  }
});

test("lokal und betrieb: jeder vorhandene Mandant, schreiben", () => {
  for (const weg of ["lokal", "betrieb"]) {
    const id = { weg, benutzer: null };
    const r = pruefe({ identitaet: id, mandant: "MND-002", recht: "schreiben" }, daten);
    assert.equal(r.ok, true);
    assert.equal(r.kontext.recht, "schreiben");
    assert.deepEqual(pruefe({ identitaet: id, mandant: "MND-009", recht: "lesen" }, daten), nf("unbekannter-mandant"));
  }
  assert.equal(istAdmin({ weg: "lokal", benutzer: null }, daten), true);
  assert.equal(istAdmin({ weg: "betrieb", benutzer: null }, daten), false);
});

test("Kontext ist nicht faelschbar", () => {
  const { kontext } = pruefe({ identitaet: web("mitglied"), mandant: "MND-001", recht: "lesen" }, daten);
  assert.equal(istKontext(kontext), true);
  assert.equal(istKontext({ ...kontext }), false);
  assert.equal(istKontext(null), false);
  assert.equal(Object.isFrozen(kontext), true);
  assert.equal(Object.isFrozen(kontext.identitaet), true);
  assert.equal(kontext.mandant, "MND-001");
});

test("kontext.recht ist das tatsaechliche Recht, nicht das verlangte", () => {
  const { kontext } = pruefe({ identitaet: web("mitglied"), mandant: "MND-001", recht: "lesen" }, daten);
  assert.equal(kontext.recht, "schreiben");
});

test("Kontext haelt eine Kopie der Identitaet", () => {
  const id = web("mitglied");
  const { kontext } = pruefe({ identitaet: id, mandant: "MND-001", recht: "lesen" }, daten);
  id.benutzer = "eigentuemer";
  assert.equal(kontext.identitaet.benutzer, "mitglied");
});

test("letzter Admin bleibt", () => {
  const ohneV = entferneBenutzer(daten, "verwalter");
  assert.throws(() => setzeBenutzer(ohneV, { name: "eigentuemer", anzeigename: "E", admin: false, rechte: {} }), ZugangFehler);
  assert.throws(() => entferneBenutzer(ohneV, "eigentuemer"), ZugangFehler);
});

test("pruefeZugangsdaten findet Fehler", () => {
  const kaputt = structuredClone(daten);
  kaputt.zugang.benutzer[1].rechte["MND-007"] = "lesen";
  kaputt.zugang.benutzer[2].rechte["MND-002"] = "alles";
  assert.equal(pruefeZugangsdaten(kaputt).length, 2);
  assert.deepEqual(pruefeZugangsdaten(daten), []);
});

test("pruefeZugangsdaten: Format, Doppelte, Kennung, Anzeigename, kein Admin", () => {
  const mod = (fn) => { const d = structuredClone(daten); fn(d); return pruefeZugangsdaten(d); };
  assert.equal(mod((d) => { d.zugang.format = 2; }).length, 1);
  assert.equal(mod((d) => { d.mandanten.format = 2; }).length, 1);
  assert.equal(mod((d) => { d.zugang.benutzer[1].name = "eltern"; }).length, 1);
  assert.equal(mod((d) => { d.zugang.benutzer[1].rechte = { "xyz": "lesen" }; }).length, 1);
  assert.equal(mod((d) => { d.zugang.benutzer[1].anzeigename = ""; }).length, 1);
  assert.equal(mod((d) => { d.zugang.benutzer[1].anzeigename = "x".repeat(61); }).length, 1);
  assert.equal(mod((d) => { d.zugang.benutzer[1].name = "mit leerzeichen"; }).length, 1);
  assert.equal(mod((d) => { d.zugang.benutzer[0].admin = false; d.zugang.benutzer[3].admin = false; }).length, 1);
  assert.equal(mod((d) => { d.mandanten.mandanten[1].id = "MND-001"; d.zugang.benutzer[0].rechte = {}; d.zugang.benutzer[2].rechte = {}; }).length, 1);
});

test("erlaubteMandanten", () => {
  assert.deepEqual(erlaubteMandanten(web("mitglied"), daten).map((m) => m.id), ["MND-001"]);
  assert.deepEqual(erlaubteMandanten({ weg: "lokal", benutzer: null }, daten).map((m) => m.id), ["MND-001", "MND-002"]);
  assert.deepEqual(erlaubteMandanten(web("eltern"), daten), [{ id: "MND-002", name: "Eltern", recht: "lesen" }]);
  assert.deepEqual(erlaubteMandanten(web("fremd"), daten), []);
  assert.deepEqual(erlaubteMandanten({ weg: "betrieb", benutzer: null }, daten).map((m) => m.recht), ["schreiben", "schreiben"]);
  const ohne = structuredClone(daten);
  ohne.mandanten.mandanten.pop();
  assert.deepEqual(erlaubteMandanten(web("eigentuemer"), ohne).map((m) => m.id), ["MND-001"]);
});

test("istAdmin", () => {
  assert.equal(istAdmin(web("eigentuemer"), daten), true);
  assert.equal(istAdmin(web("mitglied"), daten), false);
  assert.equal(istAdmin(web("fremd"), daten), false);
});

test("Verwaltung gibt neue Objekte zurueck und veraendert die Eingabe nicht", () => {
  const vorher = structuredClone(daten);
  const a = setzeBenutzer(daten, { name: "neu", anzeigename: "N", admin: false, rechte: { "MND-001": "lesen" } });
  assert.equal(a.zugang.benutzer.length, 5);
  const b = setzeBenutzer(daten, { name: "mitglied", anzeigename: "M2", admin: false, rechte: {} });
  assert.equal(b.zugang.benutzer.length, 4);
  assert.equal(b.zugang.benutzer[1].anzeigename, "M2");
  const c = entferneBenutzer(daten, "mitglied");
  assert.equal(c.zugang.benutzer.length, 3);
  const d = benenneMandant(daten, "MND-001", "Neu");
  assert.equal(d.mandanten.mandanten[0].name, "Neu");
  assert.deepEqual(daten, vorher);
  assert.throws(() => benenneMandant(daten, "MND-009", "x"), ZugangFehler);
  assert.throws(() => benenneMandant(daten, "MND-001", ""), ZugangFehler);
  assert.throws(() => entferneBenutzer(daten, "gibtsnicht"), ZugangFehler);
  assert.throws(() => setzeBenutzer(daten, { name: "x", anzeigename: "X", admin: false, rechte: { "MND-009": "lesen" } }), ZugangFehler);
  assert.throws(() => setzeBenutzer(daten, { name: "x", anzeigename: "X", admin: false, rechte: { "MND-001": "keins" } }), ZugangFehler);
  assert.deepEqual(daten, vorher);
});

test("Mandantenname 1 bis 60 Zeichen, auch in Handdateien", () => {
  assert.throws(() => benenneMandant(daten, "MND-001", "x".repeat(61)), ZugangFehler);
  assert.throws(() => benenneMandant(daten, "MND-001", "   "), ZugangFehler);
  assert.equal(benenneMandant(daten, "MND-001", "x".repeat(60)).mandanten.mandanten[0].name.length, 60);
  const mod = (fn) => { const d = structuredClone(daten); fn(d); return pruefeZugangsdaten(d); };
  assert.equal(mod((d) => { d.mandanten.mandanten[0].name = ""; }).length, 1);
  assert.equal(mod((d) => { d.mandanten.mandanten[0].name = "x".repeat(61); }).length, 1);
  assert.equal(mod((d) => { d.mandanten.mandanten[0].name = 5; }).length, 1);
});

test("Strukturpruefung: Listen, rechte, Leerzeichen-Anzeigename", () => {
  assert.ok(pruefeZugangsdaten({ zugang: { format: 1 }, mandanten: daten.mandanten }).length >= 2);
  assert.ok(pruefeZugangsdaten({ zugang: daten.zugang, mandanten: { format: 1 } }).length >= 1);
  assert.ok(pruefeZugangsdaten({ zugang: { format: 1 } }).length >= 1);
  const mod = (fn) => { const d = structuredClone(daten); fn(d); return pruefeZugangsdaten(d); };
  assert.equal(mod((d) => { d.zugang.benutzer[1].rechte = null; }).length, 1);
  assert.equal(mod((d) => { d.zugang.benutzer[1].rechte = ["MND-001"]; }).length, 1);
  assert.equal(mod((d) => { d.zugang.benutzer[1].anzeigename = "  "; }).length, 1);
});
