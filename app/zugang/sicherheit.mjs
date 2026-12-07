// @ts-check
import { readFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { ersetzeDatei, haengeAn } from '../tools/lib/datei.mjs';
import { nimmSperre } from '../tools/lib/schreibsperre.mjs';

export const EREIGNISSE = ['mandant-geoeffnet', 'abgewiesen', 'rechte-geaendert', 'admin-geaendert', 'benutzer-entfernt', 'mandant-umbenannt', 'mandant-angelegt', 'schreiben', 'zugang-unlesbar', 'umzug'];
const TAG = 86400000;
/** @typedef {{zeit: string, ereignis: string, benutzer: string|null, mandant: string|null, weg: string|null, ergebnis: string|null, grund: string|null}} Zeile */
/** @param {string} datei */
async function zeilenLesen(datei) {
  let inhalt;
  try { inhalt = await readFile(datei, 'utf8'); } catch (e) { if (e.code === 'ENOENT') return []; throw e; }
  return inhalt.split('\n').flatMap((text) => {
    try { const z = JSON.parse(text); return z && typeof z.zeit === 'string' && Number.isFinite(Date.parse(z.zeit)) ? [z] : []; } catch { return []; }
  });
}
/**
 * @param {string} datei
 * @param {{jetzt?: () => Date, log?: (zeile: string) => void}} [optionen]
 */
export function erstelleSicherheitsprotokoll(datei, { jetzt = () => new Date(), log = (zeile) => console.error(zeile) } = {}) {
  let kette = Promise.resolve();
  let tag = '';
  const geoeffnet = new Set();
  let gekuerzt = '';
  /** @template T @param {() => Promise<T>} fn */
  async function mitProtokollSperre(fn) {
    const sperre = await nimmSperre(dirname(datei), { dateiname: ".schreibsperre-protokoll" });
    try { return await fn(); } finally { await sperre.freigeben(); }
  }
  /** @param {{ereignis: string, benutzer?: unknown, mandant?: unknown, weg?: unknown, ergebnis?: unknown, grund?: unknown, [key: string]: unknown}} e */
  function melde(e) {
    if (!EREIGNISSE.includes(e.ereignis) || (e.ergebnis != null && e.ergebnis !== 'ok' && e.ergebnis !== 'abgewiesen')) return Promise.reject(new TypeError('Ungueltiges Ereignis oder Ergebnis'));
    const arbeit = kette.then(async () => {
      const datum = jetzt(); const zeit = datum.toISOString(); const heute = zeit.slice(0, 10);
      if (tag !== heute) { tag = heute; geoeffnet.clear(); }
      const wert = (v) => v == null ? null : String(v);
      const z = { zeit, ereignis: e.ereignis, benutzer: wert(e.benutzer), mandant: wert(e.mandant), weg: wert(e.weg), ergebnis: e.ergebnis ?? null, grund: wert(e.grund) };
      const schluessel = JSON.stringify([z.benutzer, z.mandant]);
      if (z.ereignis === 'mandant-geoeffnet' && geoeffnet.has(schluessel)) return;
      try {
        await mitProtokollSperre(async () => {
          const bisher = await zeilenLesen(datei);
          if (z.ereignis === 'mandant-geoeffnet' && bisher.some((alt) =>
            alt.ereignis === z.ereignis && alt.benutzer === z.benutzer && alt.mandant === z.mandant && alt.zeit.startsWith(heute))) return;
          const behalten = gekuerzt === heute ? bisher : bisher.filter((alt) => Date.parse(alt.zeit) >= datum.getTime() - 365 * TAG);
          await ersetzeDatei(datei, [...behalten, z].map((zeile) => JSON.stringify(zeile)).join('\n') + '\n');
          gekuerzt = heute;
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
    return (await zeilenLesen(datei)).filter((z) => Date.parse(z.zeit) >= grenze && (mandant === null || z.mandant === mandant));
  }
  function probe() {
    // Dieselbe atomare Schreiboperation wie beim Anhaengen eines Ereignisses.
    // Eine Leerzeile wird beim Lesen uebersprungen.
    const arbeit = kette.then(() => mitProtokollSperre(() => haengeAn(datei, '\n')));
    kette = arbeit.catch(() => {});
    return arbeit;
  }
  return { melde, lies, probe };
}
