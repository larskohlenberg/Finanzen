// @ts-check
import { createHash } from 'node:crypto';
import { chmod, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { pruefeZugangsdaten, ZugangFehler } from './zugang.mjs';
import { ersetzeDatei } from '../tools/lib/datei.mjs';
import { mitSperre } from '../tools/lib/schreibsperre.mjs';

/** @typedef {import('./zugang.mjs').Daten} Daten */
/** @typedef {{ daten: Daten, stand: string } | { fehler: string }} Leseergebnis */

export class StandVeraltet extends Error {}

/** @param {Buffer} mandanten @param {Buffer} zugang */
function berechneStand(mandanten, zugang) {
  return createHash('sha256').update(mandanten).update(Buffer.from([0])).update(zugang).digest('hex').slice(0, 16);
}

/** @param {string} ordner */
export function erstelleZugangsAblage(ordner) {
  const pfade = { mandanten: path.join(ordner, 'mandanten.json'), zugang: path.join(ordner, 'zugang.json') };
  /** @type {{ schluessel: string, ergebnis: Leseergebnis } | undefined} */
  let cache;
  /** @type {Promise<unknown>} */
  let warteschlange = Promise.resolve();

  /** @returns {Promise<Leseergebnis>} */
  async function frischLesen() {
    /** @type {Partial<Record<'mandanten'|'zugang', Buffer>>} */
    const bytes = {};
    /** @type {Partial<Daten>} */
    const daten = {};
    for (const name of /** @type {const} */ (['mandanten', 'zugang'])) {
      try {
        bytes[name] = await readFile(pfade[name]);
      } catch {
        return { fehler: `${name}.json: Datei fehlt oder ist nicht lesbar` };
      }
      try {
        daten[name] = JSON.parse(bytes[name].toString('utf8'));
      } catch {
        return { fehler: `${name}.json: ungueltiges JSON` };
      }
    }
    try {
      const vollstaendig = /** @type {Daten} */ (daten);
      const fehler = pruefeZugangsdaten(vollstaendig);
      if (fehler.length) return { fehler: fehler[0] };
      return { daten: vollstaendig, stand: berechneStand(/** @type {Buffer} */ (bytes.mandanten), /** @type {Buffer} */ (bytes.zugang)) };
    } catch {
      return { fehler: 'zugang.json oder mandanten.json: ungueltige Datenstruktur' };
    }
  }

  /** @returns {Promise<Leseergebnis>} */
  async function lies() {
    try {
      const infos = await Promise.all([stat(pfade.mandanten), stat(pfade.zugang)]);
      const schluessel = JSON.stringify(infos.map((s) => [s.mtimeMs, s.ctimeMs, s.size, s.ino]));
      if (cache?.schluessel === schluessel) return structuredClone(cache.ergebnis);
      const ergebnis = await frischLesen();
      cache = { schluessel, ergebnis };
      return structuredClone(ergebnis);
    } catch {
      cache = undefined;
      return frischLesen();
    }
  }

  /** @param {(daten: Daten) => Daten|Promise<Daten>} fn @param {{ stand: string }} optionen @returns {Promise<{ daten: Daten, stand: string }>} */
  function aendere(fn, { stand }) {
    const auftrag = warteschlange.then(() => mitSperre(ordner, async () => {
      const aktuell = await frischLesen();
      if ('fehler' in aktuell) throw new ZugangFehler(aktuell.fehler);
      if (aktuell.stand !== stand) throw new StandVeraltet('Der Stand ist veraltet');
      const neu = await fn(structuredClone(aktuell.daten));
      const fehler = pruefeZugangsdaten(neu);
      if (fehler.length) throw new ZugangFehler(fehler[0]);
      const mandanten = JSON.stringify(neu.mandanten, null, 2) + '\n';
      const zugang = JSON.stringify(neu.zugang, null, 2) + '\n';
      try {
        for (const [name, text] of /** @type {const} */ ([['mandanten', mandanten], ['zugang', zugang]])) {
          if (JSON.stringify(neu[name]) !== JSON.stringify(aktuell.daten[name])) {
            await ersetzeDatei(pfade[name], text, { modus: 0o640 });
          } else if (((await stat(pfade[name])).mode & 0o777) !== 0o640) {
            await chmod(pfade[name], 0o640);
          }
        }
      } finally {
        cache = undefined;
      }
      const gespeichert = await frischLesen();
      if ('fehler' in gespeichert) throw new ZugangFehler(gespeichert.fehler);
      return gespeichert;
    }));
    warteschlange = auftrag.catch(() => {});
    return auftrag;
  }
  return { lies, aendere };
}
