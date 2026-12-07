// @ts-check
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ermittleIdentitaet, zerlegeAdresse } from '../app/zugang/eingang.mjs';

test('zerlegeAdresse', () => {
  assert.deepEqual(zerlegeAdresse('/m/MND-002/api/v1/stand'), { bereich: 'mandant', mandant: 'MND-002', rest: '/api/v1/stand' });
  assert.deepEqual(zerlegeAdresse('/demo/Belege/a.pdf'), { bereich: 'demo', rest: '/Belege/a.pdf' });
  assert.deepEqual(zerlegeAdresse('/admin/api/zugang'), { bereich: 'admin', rest: '/api/zugang' });
  assert.deepEqual(zerlegeAdresse('/'), { bereich: 'wurzel' });
  for (const p of ['/m/MND-001/../MND-002/api/v1/stand', '/m/mnd-002/', '/m/MND-002%2F..%2FMND-001/', '/m//MND-001/', '/m/MND-001/a%00b', '/x/MND-001/', '/m/MND-001/%2e%2e', '/demo/a\\b', '/main.js', '/m', '/demo//', '/demo/%']) assert.equal(zerlegeAdresse(p).bereich, 'ungueltig', p);
  assert.deepEqual(zerlegeAdresse('/m/MND-001'), { bereich: 'mandant', mandant: 'MND-001', rest: '/' });
  assert.deepEqual(zerlegeAdresse('/demo'), { bereich: 'demo', rest: '/' });
  assert.deepEqual(zerlegeAdresse('/m/MND-001/Belege/a%20b.pdf'), { bereich: 'mandant', mandant: 'MND-001', rest: '/Belege/a%20b.pdf' });
  for (const p of ['//m/MND-001/', '/m/MND-001//x', '/m/MND-001%2f', '/m/MND-001/a%0ab', '/%64emo/', '/%6d/MND-001/', '/m/%4dND-001/', '/%61dmin/']) {
    assert.deepEqual(zerlegeAdresse(p), { bereich: 'ungueltig' }, p);
  }
  assert.deepEqual(zerlegeAdresse('/m/MND-001/%252e%252e/MND-002/x'), {
    bereich: 'mandant', mandant: 'MND-001', rest: '/%252e%252e/MND-002/x',
  });
});
test('Remote-User nur vom Proxy', () => {
  const req = (ip, user) => ({ socket: { remoteAddress: ip }, headers: user === undefined ? {} : { 'remote-user': user } });
  assert.deepEqual(ermittleIdentitaet(req('10.0.0.2', 'mitglied'), { proxyIp: '10.0.0.2' }), { weg: 'web', benutzer: 'mitglied' });
  assert.equal(ermittleIdentitaet(req('10.0.0.9', 'mitglied'), { proxyIp: '10.0.0.2' }), null);
  assert.equal(ermittleIdentitaet(req('10.0.0.2', ' '), { proxyIp: '10.0.0.2' }), null);
  assert.equal(ermittleIdentitaet(req('10.0.0.2', 'a b'), { proxyIp: '10.0.0.2' }), null);
  assert.deepEqual(ermittleIdentitaet(req('::ffff:10.0.0.2', ' mitglied '), { proxyIp: '10.0.0.2' }), { weg: 'web', benutzer: 'mitglied' });
  assert.deepEqual(ermittleIdentitaet(req('::FFFF:10.0.0.2', 'mitglied'), { proxyIp: '10.0.0.2' }), { weg: 'web', benutzer: 'mitglied' });
  assert.deepEqual(ermittleIdentitaet(req('10.0.0.9', []), { lokal: true }), { weg: 'lokal', benutzer: null });
  assert.equal(ermittleIdentitaet(req('10.0.0.2', 'mitglied')), null);
  assert.equal(ermittleIdentitaet(req('10.0.0.2', ['mitglied']), { proxyIp: '10.0.0.2' }), null);
  assert.equal(ermittleIdentitaet(req('10.0.0.2', 'a'.repeat(101)), { proxyIp: '10.0.0.2' }), null);
});
