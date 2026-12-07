// @ts-check
import { createHash } from 'node:crypto';
import { chmod, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { pruefeZugangsdaten, ZugangFehler } from './zugang.mjs';
import { ersetzeDatei } from '../tools/lib/datei.mjs';
import { erstelleSicherheitsprotokoll } from './sicherheit.mjs';
import { mitSperre } from '../tools/lib/schreibsperre.mjs';

/** @typedef {import('./zugang.mjs').Daten} Daten */
/** @typedef {import('./sicherheit.mjs').Auftragszeile[]} Auftrag */
/** @typedef {import('./sicherheit.mjs').Ereignis} Ereignis */
/** @typedef {{ daten: Daten, stand: string, offen: Partial<Record<keyof Daten, Auftrag>> } | { fehler: string }} Leseergebnis */
const REGISTER = /** @type {const} */ (['mandanten', 'zugang']);
const serialisiere = (wert) => JSON.stringify(wert, null, 2) + '\n';
export class ProtokollAusstehend extends Error {}

export class StandVeraltet extends Error {}

/** @param {Buffer} mandanten @param {Buffer} zugang */
function berechneStand(mandanten, zugang) {
  return createHash('sha256').update(mandanten).update(Buffer.from([0])).update(zugang).digest('hex').slice(0, 16);
}

/** @param {string} ordner */
export function erstelleZugangsAblage(ordner, protokoll = erstelleSicherheitsprotokoll(path.join(ordner, 'sicherheit.jsonl'))) {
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
    /** @type {Partial<Record<keyof Daten, Auftrag>>} */
    const offen = {};
    for (const name of REGISTER) {
      try {
        bytes[name] = await readFile(pfade[name]);
      } catch {
        return { fehler: `${name}.json: Datei fehlt oder ist nicht lesbar` };
      }
      try {
        const register = JSON.parse(bytes[name].toString('utf8'));
        if (Object.hasOwn(register, 'protokollauftrag')) {
          if (!Array.isArray(register.protokollauftrag)) return { fehler: `${name}.json: ungueltiger Protokollauftrag` };
          offen[name] = register.protokollauftrag;
          delete register.protokollauftrag;
          // Der vom Client gesehene Stand bleibt nach der Zustellung gleich.
          bytes[name] = Buffer.from(serialisiere(register));
        }
        daten[name] = register;
      } catch {
        return { fehler: `${name}.json: ungueltiges JSON` };
      }
    }
    try {
      const vollstaendig = /** @type {Daten} */ (daten);
      const fehler = pruefeZugangsdaten(vollstaendig);
      if (fehler.length) return { fehler: fehler[0] };
      return { daten: vollstaendig, offen, stand: berechneStand(/** @type {Buffer} */ (bytes.mandanten), /** @type {Buffer} */ (bytes.zugang)) };
    } catch {
      return { fehler: 'zugang.json oder mandanten.json: ungueltige Datenstruktur' };
    }
  }

  /** @returns {Promise<Leseergebnis>} */
  async function liesIntern() {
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

  async function lies() {
    const gelesen = await liesIntern();
    if ('fehler' in gelesen) return gelesen;
    return { daten: gelesen.daten, stand: gelesen.stand };
  }

  /** @template T @param {() => Promise<T>} fn */
  function unterSperre(fn) {
    const auftrag = warteschlange.then(() => mitSperre(ordner, fn));
    warteschlange = auftrag.catch(() => {});
    return auftrag;
  }

  /** @param {Extract<Leseergebnis, { daten: Daten }>} gelesen */
  async function zustellen(gelesen) {
    for (const name of REGISTER) {
      const auftrag = gelesen.offen[name];
      if (!auftrag) continue;
      try {
        await protokoll.uebernehme(auftrag);
        await ersetzeDatei(pfade[name], serialisiere(gelesen.daten[name]), { modus: 0o640 });
      } catch (ursache) {
        throw new ProtokollAusstehend('Protokollzustellung ausstehend', { cause: ursache });
      } finally {
        cache = undefined;
      }
    }
  }

  async function holeProtokollNach() {
    const stand = await liesIntern();
    if ('fehler' in stand || !Object.keys(stand.offen).length) return;
    await unterSperre(async () => {
      const frisch = await frischLesen();
      if ('fehler' in frisch) throw new ZugangFehler(frisch.fehler);
      await zustellen(frisch);
    });
  }

  /** @param {(daten: Daten, meldungen: Ereignis[]) => Daten|Promise<Daten>} fn @param {{ stand: string }} optionen @returns {Promise<{ daten: Daten, stand: string }>} */
  function aendere(fn, { stand }) {
    return unterSperre(async () => {
      const aktuell = await frischLesen();
      if ('fehler' in aktuell) throw new ZugangFehler(aktuell.fehler);
      await zustellen(aktuell);
      if (aktuell.stand !== stand) throw new StandVeraltet('Der Stand ist veraltet');
      /** @type {Ereignis[]} */
      const meldungen = [];
      const neu = await fn(structuredClone(aktuell.daten), meldungen);
      const fehler = pruefeZugangsdaten(neu);
      if (fehler.length) throw new ZugangFehler(fehler[0]);
      const geaendert = REGISTER.filter((name) => serialisiere(neu[name]) !== serialisiere(aktuell.daten[name]));
      if (meldungen.length && geaendert.length > 1) throw new ZugangFehler('Protokollierte Aenderung braucht ein einzelnes Register');
      const auftrag = protokoll.erstelleAuftrag(meldungen);
      try {
        for (const name of REGISTER) {
          if (geaendert.includes(name)) {
            // Der eine atomare Dateitausch veroeffentlicht Recht und Zustellauftrag gemeinsam.
            const inhalt = auftrag.length ? { ...neu[name], protokollauftrag: auftrag } : neu[name];
            await ersetzeDatei(pfade[name], serialisiere(inhalt), { modus: 0o640 });
          } else if (((await stat(pfade[name])).mode & 0o777) !== 0o640) {
            await chmod(pfade[name], 0o640);
          }
        }
      } finally {
        cache = undefined;
      }
      const gespeichert = await frischLesen();
      if ('fehler' in gespeichert) throw new ZugangFehler(gespeichert.fehler);
      await zustellen(gespeichert);
      return { daten: gespeichert.daten, stand: gespeichert.stand };
    });
  }
  return { lies, aendere, holeProtokollNach };
}
