// @ts-check
import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { open, readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { ersetzeDatei } from '../tools/lib/datei.mjs';
import { nimmSperre } from '../tools/lib/schreibsperre.mjs';

export const EREIGNISSE = ['mandant-geoeffnet', 'abgewiesen', 'rechte-geaendert', 'admin-geaendert', 'benutzer-entfernt', 'mandant-umbenannt', 'mandant-angelegt', 'schreiben', 'zugang-unlesbar', 'umzug'];
const TAG = 86400000;
/** @type {Map<string, string>} */
const gekuerztAm = new Map();
/** @typedef {{zeit: string, ereignis: string, benutzer: string|null, mandant: string|null, weg: string|null, ergebnis: string|null, grund: string|null}} Zeile */
/** @typedef {{ereignis: string, benutzer?: unknown, mandant?: unknown, weg?: unknown, ergebnis?: unknown, grund?: unknown, [key: string]: unknown}} Ereignis */
/** @typedef {Zeile & {kennung: string}} Auftragszeile */
/** @param {Ereignis} e @param {string} zeit @returns {Zeile} */
function protokollzeile(e, zeit) {
  if (!EREIGNISSE.includes(e.ereignis) || (e.ergebnis != null && e.ergebnis !== 'ok' && e.ergebnis !== 'abgewiesen')) throw new TypeError('Ungueltiges Ereignis oder Ergebnis');
  const wert = (v) => v == null ? null : String(v);
  return { zeit, ereignis: e.ereignis, benutzer: wert(e.benutzer), mandant: wert(e.mandant), weg: wert(e.weg), ergebnis: wert(e.ergebnis), grund: wert(e.grund) };
}
/** @param {string} datei @returns {Promise<(Zeile & {kennung?: string})[]>} */
async function zeilenLesen(datei) {
  let inhalt;
  try { inhalt = await readFile(datei, 'utf8'); } catch (e) { if (e.code === 'ENOENT') return []; throw e; }
  return inhalt.split('\n').flatMap((text) => {
    try { const z = JSON.parse(text); return z && typeof z.zeit === 'string' && Number.isFinite(Date.parse(z.zeit)) ? [z] : []; } catch { return []; }
  });
}
/** @param {string} datei @param {string} zeile */
async function haengeZeileAn(datei, zeile) {
  const vorhanden = await open(datei, constants.O_RDWR | constants.O_APPEND | constants.O_NOFOLLOW).catch((e) => {
    if (e.code === 'ENOENT') return null;
    throw e;
  });
  const dateiHandle = vorhanden ?? await open(datei, 'ax+', 0o600);
  try {
    if (!vorhanden) await dateiHandle.chmod(0o640);
    // Nach einem abgebrochenen Append darf ein unvollstaendiger Rest
    // nicht mit der naechsten Ereigniszeile verschmelzen.
    const { size } = await dateiHandle.stat();
    const letztesByte = Buffer.alloc(1);
    if (size > 0) await dateiHandle.read(letztesByte, 0, 1, size - 1);
    const trenner = size > 0 && letztesByte[0] !== 10 ? '\n' : '';
    await dateiHandle.appendFile(trenner + zeile + '\n');
    await dateiHandle.sync();
  } finally { await dateiHandle.close(); }
}
/**
 * @param {string} datei
 * @param {{jetzt?: () => Date, log?: (zeile: string) => void}} [optionen]
 */
export function erstelleSicherheitsprotokoll(datei, { jetzt = () => new Date(), log = (zeile) => console.error(zeile) } = {}) {
  datei = resolve(datei);
  let kette = Promise.resolve();
  let tag = '';
  const geoeffnet = new Set();
  /** @template T @param {() => Promise<T>} fn */
  async function mitProtokollSperre(fn) {
    const sperre = await nimmSperre(dirname(datei), { dateiname: ".schreibsperre-protokoll" });
    try { return await fn(); } finally { await sperre.freigeben(); }
  }
  /** Unter der Protokollsperre, hoechstens einmal am Tag. */
  async function kuerze(bisher, datum) {
    const behalten = bisher.filter((alt) => Date.parse(alt.zeit) >= datum.getTime() - 365 * TAG);
    if (behalten.length !== bisher.length) {
      await ersetzeDatei(datei, behalten.map((z) => JSON.stringify(z) + '\n').join(''));
    }
    gekuerztAm.set(datei, datum.toISOString().slice(0, 10));
  }
  /** @param {{ereignis: string, benutzer?: unknown, mandant?: unknown, weg?: unknown, ergebnis?: unknown, grund?: unknown, [key: string]: unknown}} e */
  async function melde(e) {
    const datum = jetzt();
    const z = protokollzeile(e, datum.toISOString());
    const arbeit = kette.then(async () => {
      const heute = z.zeit.slice(0, 10);
      if (tag !== heute) { tag = heute; geoeffnet.clear(); }
      const schluessel = JSON.stringify([z.benutzer, z.mandant]);
      if (z.ereignis === 'mandant-geoeffnet' && geoeffnet.has(schluessel)) return;
      try {
        await mitProtokollSperre(async () => {
          const kuerzen = gekuerztAm.get(datei) !== heute;
          const bisher = kuerzen || z.ereignis === 'mandant-geoeffnet' ? await zeilenLesen(datei) : [];
          if (kuerzen) await kuerze(bisher, datum);
          if (z.ereignis === 'mandant-geoeffnet' && bisher.some((alt) =>
            alt.ereignis === z.ereignis && alt.benutzer === z.benutzer && alt.mandant === z.mandant && alt.zeit.startsWith(heute))) return;
          await haengeZeileAn(datei, JSON.stringify(z));
        });
        if (z.ereignis === 'mandant-geoeffnet') geoeffnet.add(schluessel);
      } catch { try { log('Sicherheitsprotokoll konnte nicht geschrieben werden'); } catch {} }
    });
    kette = arbeit.catch(() => {});
    return arbeit;
  }
  /** @param {{seitTagen?: number, mandant?: string|null}} [optionen] @returns {Promise<Zeile[]>} */
  async function lies({ seitTagen = 30, mandant = null } = {}) {
    const grenze = jetzt().getTime() - seitTagen * TAG;
    return (await zeilenLesen(datei)).filter((z) => Date.parse(z.zeit) >= grenze && (mandant === null || z.mandant === mandant))
      .map(({ kennung, ...zeile }) => zeile);
  }
  function probe() {
    // Dieselbe Schreiboperation wie beim Anhaengen eines Ereignisses.
    // Eine Leerzeile wird beim Lesen uebersprungen.
    const arbeit = kette.then(() => mitProtokollSperre(() => haengeZeileAn(datei, '')));
    kette = arbeit.catch(() => {});
    return arbeit;
  }
  /** @param {Ereignis[]} meldungen @returns {Auftragszeile[]} */
  function erstelleAuftrag(meldungen) {
    const zeit = jetzt().toISOString();
    return meldungen.map((e) => ({ ...protokollzeile(e, zeit), kennung: randomUUID() }));
  }

  // Nach einem Abbruch koennen bereits einzelne Zeilen auf der Platte stehen.
  // Kennungen unter derselben Sperre lesen und ergaenzen wie normale Appends.
  /** @param {Auftragszeile[]} auftrag */
  async function uebernehme(auftrag) {
    await mitProtokollSperre(async () => {
      const bisher = await zeilenLesen(datei);
      const datum = jetzt();
      if (gekuerztAm.get(datei) !== datum.toISOString().slice(0, 10)) await kuerze(bisher, datum);
      const vorhanden = new Set(bisher.map((z) => z.kennung));
      const grenze = datum.getTime() - 365 * TAG;
      const offen = auftrag.filter((z) => !vorhanden.has(z.kennung) && Date.parse(z.zeit) >= grenze);
      if (offen.length) {
        await haengeZeileAn(datei, offen.map((z) => JSON.stringify(z)).join('\n'));
      } else if (auftrag.some((z) => Date.parse(z.zeit) >= grenze)) {
        // Ein frueherer Append kann vor seinem fsync abgebrochen sein.
        const handle = await open(datei, constants.O_RDWR | constants.O_NOFOLLOW);
        try { await handle.sync(); } finally { await handle.close(); }
      }
    });
  }
  return { melde, lies, probe, erstelleAuftrag, uebernehme };
}
