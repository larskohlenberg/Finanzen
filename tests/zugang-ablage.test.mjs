import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readFile, rm, stat, utimes, unlink } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { erstelleZugangsAblage, StandVeraltet } from '../app/zugang/zugang-ablage.mjs';
import { erstelleSicherheitsprotokoll } from '../app/zugang/sicherheit.mjs';
import { benenneMandant, ZugangFehler } from '../app/zugang/zugang.mjs';

const daten = {
  zugang: { format: 1, benutzer: [
    { name: 'eigentuemer', anzeigename: 'E', admin: true, rechte: { 'MND-001': 'schreiben', 'MND-002': 'schreiben' } },
    { name: 'mitglied', anzeigename: 'M', admin: false, rechte: { 'MND-001': 'schreiben' } },
    { name: 'eltern', anzeigename: 'P', admin: false, rechte: { 'MND-002': 'lesen' } },
    { name: 'verwalter', anzeigename: 'V', admin: true, rechte: {} },
  ] },
  mandanten: { format: 1, mandanten: [
    { id: 'MND-001', name: 'Haushalt', angelegt: '2026-12-07' },
    { id: 'MND-002', name: 'Eltern', angelegt: '2026-12-07' },
  ] },
};
const json = (x) => JSON.stringify(x, null, 2) + '\n';
async function tmpZugang(t) {
  const ordner = await mkdtemp(path.join(os.tmpdir(), 'zugang-'));
  t.after(() => rm(ordner, { recursive: true, force: true }));
  await Promise.all(['zugang', 'mandanten'].map((name) => writeFile(path.join(ordner, name + '.json'), json(daten[name]))));
  return ordner;
}
const umbenennen = (d) => benenneMandant(d, 'MND-002', 'Eltern Nord');

test('aendere schreibt atomar und erkennt veralteten Stand', async (t) => {
  const ablage = erstelleZugangsAblage(await tmpZugang(t));
  const { stand } = await ablage.lies();
  await ablage.aendere(umbenennen, { stand });
  await assert.rejects(ablage.aendere((d) => d, { stand }), StandVeraltet);
  assert.equal((await ablage.lies()).daten.mandanten.mandanten[1].name, 'Eltern Nord');
});
test('kaputte Datei liefert fehler statt Daten', async (t) => {
  const ordner = await tmpZugang(t);
  await writeFile(path.join(ordner, 'zugang.json'), '{ halb');
  assert.match((await erstelleZugangsAblage(ordner).lies()).fehler, /zugang\.json/);
});
test('Aenderung von aussen wird ohne Neustart gesehen', async (t) => {
  const ordner = await tmpZugang(t);
  const ablage = erstelleZugangsAblage(ordner);
  const vorher = await ablage.lies();
  const datei = path.join(ordner, 'mandanten.json');
  await writeFile(datei, json(umbenennen(daten).mandanten));
  await utimes(datei, new Date('2020-01-01'), new Date('2020-01-01'));
  const nachher = await ablage.lies();
  assert.equal(nachher.daten.mandanten.mandanten[1].name, 'Eltern Nord');
  assert.notEqual(nachher.stand, vorher.stand);
});
test('fehlende Datei liefert Fehler', async (t) => {
  const ordner = await tmpZugang(t);
  await unlink(path.join(ordner, 'zugang.json'));
  assert.match((await erstelleZugangsAblage(ordner).lies()).fehler, /zugang\.json/);
});
test('ungueltiges Recht liefert Fehler ohne Dateiinhalt', async (t) => {
  const ordner = await tmpZugang(t);
  const falsch = structuredClone(daten.zugang);
  falsch.benutzer[1].rechte['MND-001'] = 'alles';
  await writeFile(path.join(ordner, 'zugang.json'), json(falsch));
  const { fehler } = await erstelleZugangsAblage(ordner).lies();
  assert.match(fehler, /zugang\.json.*Rechtestufe/);
  assert.ok(!fehler.includes(json(falsch)));
});
test('ungueltige Aenderung schreibt keine Datei', async (t) => {
  const ordner = await tmpZugang(t);
  const ablage = erstelleZugangsAblage(ordner);
  const { stand } = await ablage.lies();
  const pfade = ['zugang.json', 'mandanten.json'].map((name) => path.join(ordner, name));
  const vorher = await Promise.all(pfade.map((p) => readFile(p)));
  await assert.rejects(ablage.aendere((d) => { d.zugang.benutzer.forEach((b) => { b.admin = false; }); return d; }, { stand }), ZugangFehler);
  assert.deepEqual(await Promise.all(pfade.map((p) => readFile(p))), vorher);
  await ablage.aendere(umbenennen, { stand });
});
test('gleichzeitige Aenderungen mit gleichem Stand: nur eine gelingt', async (t) => {
  const ablage = erstelleZugangsAblage(await tmpZugang(t));
  const { stand } = await ablage.lies();
  const ergebnisse = await Promise.allSettled([ablage.aendere(umbenennen, { stand }), ablage.aendere(umbenennen, { stand })]);
  assert.equal(ergebnisse.filter((r) => r.status === 'fulfilled').length, 1);
  const fehler = ergebnisse.find((r) => r.status === 'rejected');
  assert.ok(fehler.reason instanceof StandVeraltet);
});
test('Dateimodus nach Aenderung ist 0640', async (t) => {
  const ordner = await tmpZugang(t);
  const ablage = erstelleZugangsAblage(ordner);
  const { stand } = await ablage.lies();
  await ablage.aendere(umbenennen, { stand });
  for (const name of ['zugang.json', 'mandanten.json']) assert.equal((await stat(path.join(ordner, name))).mode & 0o777, 0o640);
});
test('Aenderung eines Leseergebnisses beeinflusst Cache nicht', async (t) => {
  const ablage = erstelleZugangsAblage(await tmpZugang(t));
  const ergebnis = await ablage.lies();
  try { ergebnis.daten.mandanten.mandanten[1].name = 'Falsch'; } catch (e) { assert.ok(e instanceof TypeError); }
  assert.equal((await ablage.lies()).daten.mandanten.mandanten[1].name, 'Eltern');
});

for (const bereitsGeliefert of [false, true]) {
  test(`Protokoll nach Neustart genau einmal, Ausfall ${bereitsGeliefert ? "nach" : "vor"} Zustellung`, async (t) => {
    const ordner = await tmpZugang(t);
    const datei = path.join(ordner, 'sicherheit.jsonl');
    const protokoll = erstelleSicherheitsprotokoll(datei);
    const ausfall = {
      ...protokoll,
      async uebernehme(auftrag) {
        if (bereitsGeliefert) await protokoll.uebernehme(auftrag);
        throw new Error('Zustellung unterbrochen');
      },
    };
    const ablage = erstelleZugangsAblage(ordner, ausfall);
    const { stand } = await ablage.lies();
    const ereignis = { ereignis: 'mandant-umbenannt', mandant: 'MND-002', benutzer: 'verwalter', weg: 'web', ergebnis: 'ok' };
    await assert.rejects(ablage.aendere((d, meldungen) => {
      meldungen.push(ereignis);
      return umbenennen(d);
    }, { stand }), /Protokoll.*ausstehend/);
    const neu = erstelleZugangsAblage(ordner, protokoll);
    const gespeichert = await neu.lies();
    assert.equal(gespeichert.daten.mandanten.mandanten[1].name, 'Eltern Nord');
    await neu.holeProtokollNach();
    await neu.holeProtokollNach();
    const zeilen = await protokoll.lies();
    assert.equal(zeilen.length, 1);
    assert.deepEqual(zeilen[0], { ...ereignis, zeit: zeilen[0].zeit, grund: null });
    assert.equal((await neu.lies()).stand, gespeichert.stand);
  });
}
