// @ts-check
import { isIP } from 'node:net';
import { istMandantenKennung } from './kennung.mjs';

/** @param {string | null | undefined} adresse */
export function normalisiereIp(adresse) {
  const text = String(adresse ?? '');
  return text.toLowerCase().startsWith('::ffff:') && isIP(text.slice(7)) === 4 ? text.slice(7) : text;
}
/**
 * @param {{socket: {remoteAddress?: string}, headers: {'remote-user'?: string | string[]}}} req
 * @param {{proxyIp?: string|null, lokal?: boolean}} [optionen]
 */
export function ermittleIdentitaet(req, { proxyIp = null, lokal = false } = {}) {
  if (lokal) return { weg: 'lokal', benutzer: null };
  if (!proxyIp || normalisiereIp(req.socket.remoteAddress) !== proxyIp) return null;
  const kopf = req.headers['remote-user'];
  if (typeof kopf !== 'string') return null;
  const benutzer = kopf.trim();
  if (benutzer.length < 1 || benutzer.length > 100 || !/^[A-Za-z0-9._@-]+$/.test(benutzer)) return null;
  return { weg: 'web', benutzer };
}
/**
 * @param {string} rohPfad
 * @returns {{ bereich: 'mandant', mandant: string, rest: string } | { bereich: 'demo', rest: string } | { bereich: 'admin', rest: string } | { bereich: 'wurzel' } | { bereich: 'ungueltig' }}
 */
export function zerlegeAdresse(rohPfad) {
  const ungueltig = /** @type {const} */ ({ bereich: 'ungueltig' });
  if (!rohPfad.startsWith('/')) return ungueltig;
  if (rohPfad === '/') return { bereich: 'wurzel' };
  const roh = rohPfad.slice(1).split('/');
  let teile;
  try { teile = roh.map((teil) => decodeURIComponent(teil)); } catch { return ungueltig; }
  if (teile.some((teil, i) => (teil === '' && i !== teile.length - 1) || teil === '.' || teil === '..' || /[/\\\u0000-\u001f\u007f]/.test(teil))) return ungueltig;
  if (roh[0] !== teile[0]) return ungueltig;
  const rest = (ab) => roh.length <= ab ? '/' : '/' + roh.slice(ab).join('/');
  if (teile[0] === 'm') {
    if (roh[1] !== teile[1] || !istMandantenKennung(teile[1])) return ungueltig;
    return { bereich: 'mandant', mandant: teile[1], rest: rest(2) };
  }
  if (teile[0] === 'demo' || teile[0] === 'admin') return { bereich: teile[0], rest: rest(1) };
  return ungueltig;
}
