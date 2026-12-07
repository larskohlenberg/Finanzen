// @ts-check
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile, readFile, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { erstelleSicherheitsprotokoll } from '../app/zugang/sicherheit.mjs';

async function umgebung(fn) {
  const ordner = await mkdtemp(path.join(os.tmpdir(), 'sicherheit-'));
  try { await fn(path.join(ordner, 'protokoll')); } finally { await rm(ordner, { recursive: true, force: true }); }
}
const zeit = () => new Date('2026-12-07T10:00:00Z');
test('nur erlaubte Felder, keine Inhalte', () => umgebung(async (datei) => {
  const p = erstelleSicherheitsprotokoll(datei, { jetzt: zeit });
  await p.melde({ ereignis: 'abgewiesen', benutzer: 'fremd', mandant: 'MND-002', weg: 'web', ergebnis: 'abgewiesen', grund: 'kein-recht', betrag: '-12.34' });
  const [z] = await p.lies();
  assert.deepEqual(Object.keys(z), ['zeit', 'ereignis', 'benutzer', 'mandant', 'weg', 'ergebnis', 'grund']);
}));
test('mandant-geoeffnet einmal je Tag', () => umgebung(async (datei) => {
  let tag = 7; const p = erstelleSicherheitsprotokoll(datei, { jetzt: () => new Date(`2026-12-${String(tag).padStart(2, '0')}T10:00:00Z`) });
  const e = { ereignis: 'mandant-geoeffnet', benutzer: 'mitglied', mandant: 'MND-001' };
  await Promise.all([p.melde(e), p.melde(e)]); assert.equal((await p.lies()).length, 1);
  tag++; await p.melde(e); assert.equal((await p.lies()).length, 2);
}));
test('aelter als 365 Tage wird gekuerzt', () => umgebung(async (datei) => {
  await writeFile(datei, JSON.stringify({ zeit: '2025-11-02T10:00:00.000Z' }) + '\nkaputt\n');
  const p = erstelleSicherheitsprotokoll(datei, { jetzt: zeit }); await p.melde({ ereignis: 'schreiben' });
  assert.equal((await p.lies({ seitTagen: 1000 })).length, 1);
  assert.equal((await readFile(datei, 'utf8')).trim().split('\n').length, 1);
}));
test('normale Ereignisse und die Schreibprobe behalten den Inode', () => umgebung(async (datei) => {
  await writeFile(datei, JSON.stringify({ zeit: '2025-11-02T10:00:00.000Z' }) + '\n');
  const p = erstelleSicherheitsprotokoll(datei, { jetzt: zeit });
  await p.melde({ ereignis: 'schreiben' });
  const inode = (await stat(datei)).ino;
  await p.melde({ ereignis: 'abgewiesen' });
  assert.equal((await stat(datei)).ino, inode);
  await p.probe();
  assert.equal((await stat(datei)).ino, inode);
  assert.deepEqual((await p.lies()).map((z) => z.ereignis), ['schreiben', 'abgewiesen']);
}));
test('eine neue Protokolldatei bekommt auch bei restriktiver umask den Modus 0640', () => umgebung(async (datei) => {
  const vorher = process.umask(0o077);
  try {
    const p = erstelleSicherheitsprotokoll(datei, { jetzt: zeit });
    await p.melde({ ereignis: 'schreiben' });
    assert.equal((await stat(datei)).mode & 0o777, 0o640);
  } finally { process.umask(vorher); }
}));
test('zwei Instanzen kuerzen dieselbe Datei am selben Kalendertag hoechstens einmal', () => umgebung(async (datei) => {
  let jetzt = zeit();
  await writeFile(datei, JSON.stringify({ zeit: '2025-12-07T10:01:00.000Z' }) + '\n');
  const erstes = erstelleSicherheitsprotokoll(datei, { jetzt: () => jetzt });
  const zweites = erstelleSicherheitsprotokoll(datei, { jetzt: () => jetzt });
  await erstes.melde({ ereignis: 'schreiben' });
  const inode = (await stat(datei)).ino;
  jetzt = new Date('2026-12-07T10:02:00Z');
  await zweites.melde({ ereignis: 'abgewiesen' });
  assert.equal((await stat(datei)).ino, inode);
  assert.equal((await zweites.lies({ seitTagen: 1000 })).length, 3);
  jetzt = new Date('2026-12-08T10:00:00Z');
  await erstes.melde({ ereignis: 'schreiben' });
  assert.deepEqual((await erstes.lies({ seitTagen: 1000 })).map((z) => z.ereignis), ['schreiben', 'abgewiesen', 'schreiben']);
}));
test('unbekanntes Ereignis und Ergebnis werfen', () => umgebung(async (datei) => {
  const p = erstelleSicherheitsprotokoll(datei, { jetzt: zeit });
  await assert.rejects(p.melde({ ereignis: 'egal' })); await assert.rejects(p.melde({ ereignis: 'schreiben', ergebnis: 'falsch' }));
  assert.deepEqual(await p.lies(), []);
}));
test('Schreibfehler wird gemeldet und nicht geworfen', () => umgebung(async (datei) => {
  await writeFile(datei, ''); const meldungen = [];
  const p = erstelleSicherheitsprotokoll(path.join(datei, 'protokoll'), { jetzt: zeit, log: (z) => meldungen.push(z) });
  await p.melde({ ereignis: 'schreiben', grund: 'geheim' }); assert.equal(meldungen.length, 1); assert.ok(!meldungen[0].includes('geheim'));
}));
test('lies filtert nach Mandant', () => umgebung(async (datei) => {
  const p = erstelleSicherheitsprotokoll(datei, { jetzt: zeit });
  await Promise.all([p.melde({ ereignis: 'schreiben', mandant: 'MND-001' }), p.melde({ ereignis: 'schreiben', mandant: 'MND-002' })]);
  assert.deepEqual((await p.lies({ mandant: 'MND-002' })).map(z => z.mandant), ['MND-002']);
}));
test('zwei Protokollinstanzen verlieren keine Ereignisse', () => umgebung(async (datei) => {
  const erstes = erstelleSicherheitsprotokoll(datei, { jetzt: zeit });
  const zweites = erstelleSicherheitsprotokoll(datei, { jetzt: zeit });
  const geoeffnet = { ereignis: 'mandant-geoeffnet', benutzer: 'mitglied', mandant: 'MND-001' };
  await Promise.all([
    erstes.melde(geoeffnet), zweites.melde(geoeffnet),
    erstes.melde({ ereignis: 'schreiben', mandant: 'MND-001' }),
    zweites.melde({ ereignis: 'abgewiesen', mandant: 'MND-002' }),
  ]);
  assert.deepEqual((await erstes.lies()).map((z) => z.ereignis).sort(), ['abgewiesen', 'mandant-geoeffnet', 'schreiben']);
}));
