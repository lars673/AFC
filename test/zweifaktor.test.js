import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { startMock } from './mock-upstream.js';
import { base32Encode, base32Decode, hotp, totp, verifyTotp, newSecret, otpauthUrl, newRecoveryCodes, hashRecovery, useRecovery, seal, unseal, loadKey } from '../lib/totp.js';

test('Zweiter Schritt: TOTP nach RFC 6238, Notfall-Codes, Verschlüsselung', () => {
  // RFC 6238 Anhang B (SHA-1, Geheimnis «12345678901234567890»), letzte 6 Ziffern
  const sec = base32Encode(Buffer.from('12345678901234567890'));
  assert.equal(sec, 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
  assert.equal(base32Decode(sec).toString(), '12345678901234567890');
  assert.equal(totp(sec, 59000), '287082');
  assert.equal(totp(sec, 1111111109000), '081804');
  assert.equal(totp(sec, 1234567890000), '005924');
  assert.equal(hotp(sec, 0), '755224');   // RFC 4226
  // ±30 s Toleranz, kein zweites Mal derselbe Code, Unsinn abgelehnt
  const now = 1234567890000;
  const step = verifyTotp(sec, totp(sec, now - 30000), { ms: now });
  assert.equal(step, Math.floor(now / 30000) - 1);
  assert.equal(verifyTotp(sec, totp(sec, now), { ms: now, lastStep: Math.floor(now / 30000) }), null);
  assert.equal(verifyTotp(sec, totp(sec, now - 90000), { ms: now }), null);
  assert.equal(verifyTotp(sec, 'abcdef', { ms: now }), null);
  assert.equal(newSecret().length, 32);
  assert.match(otpauthUrl(sec, 'lars@test.ch'), /^otpauth:\/\/totp\/AFC%3Alars%40test\.ch\?secret=GEZ.*issuer=AFC/);
  // Notfall-Codes: einmal verwendbar, Schreibweise egal
  const codes = newRecoveryCodes();
  assert.equal(codes.length, 10); assert.match(codes[0], /^[a-z2-9]{4}-[a-z2-9]{4}$/);
  const hashes = codes.map(hashRecovery);
  const left = useRecovery(hashes, codes[3].toUpperCase().replace('-', ' '));
  assert.equal(left.length, 9);
  assert.equal(useRecovery(left, codes[3]), null);
  assert.equal(useRecovery(hashes, 'falsch12'), null);
  // Geheimnis verschlüsselt: falscher Schlüssel oder veränderter Text -> null
  const k = crypto.randomBytes(32), box = seal(sec, k);
  assert.ok(!box.includes(sec));
  assert.equal(unseal(box, k), sec);
  assert.equal(unseal(box, crypto.randomBytes(32)), null);
  assert.equal(unseal(box.slice(0, -2) + (box.endsWith('AA') ? 'BB' : 'AA'), k), null);   // immer wirklich verändert (sonst 1:4096 gleich)
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'afc-key-')), f = path.join(dir, 'geheim.key');
  const k1 = loadKey('', f, fs), k2 = loadKey('', f, fs);
  assert.deepEqual(k1, k2); assert.equal(k1.length, 32);
  assert.throws(() => loadKey('kurz', f, fs));
});

test('Zweiter Schritt im Server: einschalten, Anmeldung in zwei Schritten, Notfall-Code, Geräte, Admin-Pflicht', async () => {
  const mock = await startMock('good');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'afc-2fa-'));
  const port = 18871, base = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, ['server.js'], { cwd: path.resolve(import.meta.dirname, '..'), env: { ...process.env, PORT: String(port), AFC_DATA_DIR: dir, AFC_OPENMETEO_URL: mock.url, AFC_SMN_URL: mock.url, AFC_STATION_META_URL: mock.url + '/meta_stations.csv', AFC_UPDATE_CHECK: '0', AFC_AIRSPACE_URL: mock.url, AFC_OBSTACLE_URL: mock.url + '/ch.bazl.luftfahrthindernis/luftfahrthindernis/luftfahrthindernis_4326.kmz', AFC_BACKUP_DIR: '', XPC_SERVICE_NAME: '', AFC_AUTOSTART: '', AFC_ADMIN_2FA: '1' }, stdio: 'ignore' });
  const H = { 'X-AFC-Client': 'testgeraet-12345', 'Content-Type': 'application/json' };
  const call = async (method, p, body, cookie, ua) => {
    const r = await fetch(base + p, { method, headers: { ...H, ...(cookie ? { Cookie: cookie } : {}), ...(ua ? { 'User-Agent': ua } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const set = r.headers.get('set-cookie');
    return { status: r.status, json: await r.json().catch(() => null), cookie: set ? set.split(';')[0] : null };
  };
  try {
    for (let i = 0; i < 80; i++) { try { if ((await fetch(base + '/api/plan')).status === 200) break; } catch {} await new Promise(r => setTimeout(r, 250)); }
    const ad = await call('POST', '/api/auth/setup', { name: 'Lars', email: 'lars@test.ch', password: 'Niesen-Soaring' });
    assert.equal(ad.status, 200);
    let c = ad.cookie;
    assert.deepEqual(ad.json.twofa, { on: false, required: true });
    // Admin ohne zweiten Schritt: Admin-Bereich gesperrt
    const g = await call('GET', '/api/admin/overview', null, c);
    assert.equal(g.status, 403); assert.equal(g.json.need2fa, true);
    // einschalten: Passwort nötig, dann Code aus der App
    assert.equal((await call('POST', '/api/me/2fa/start', { password: 'falsch' }, c)).status, 400);
    const st = await call('POST', '/api/me/2fa/start', { password: 'Niesen-Soaring' }, c);
    assert.equal(st.status, 200); assert.match(st.json.url, /^otpauth:/);
    assert.equal((await call('POST', '/api/me/2fa/enable', { code: '000000' }, c)).status, 400);
    // zweites Gerät vorher angemeldet -> wird beim Einschalten abgemeldet
    const other = await call('POST', '/api/auth/login', { email: 'lars@test.ch', password: 'Niesen-Soaring' }, null, 'Anderes Gerät');
    assert.ok(other.cookie);
    const en = await call('POST', '/api/me/2fa/enable', { code: totp(st.json.secret) }, c);
    assert.equal(en.status, 200); assert.equal(en.json.codes.length, 10);
    assert.equal((await call('GET', '/api/me', null, other.cookie)).status, 401);
    assert.equal((await call('GET', '/api/admin/overview', null, c)).status, 200);
    // in der DB steht das Geheimnis nicht lesbar
    // Anmeldung: nach dem Passwort kommt nur ein Ticket, kein Cookie
    const l1 = await call('POST', '/api/auth/login', { email: 'lars@test.ch', password: 'Niesen-Soaring' });
    assert.equal(l1.status, 200); assert.equal(l1.json.twofa, true); assert.equal(l1.cookie, null);
    assert.equal((await call('POST', '/api/auth/2fa', { ticket: l1.json.ticket, code: '123456' })).status, 400);
    // derselbe Code wie beim Einschalten zählt nicht nochmals (gleicher Zeitschritt); Notfall-Code geht
    const l2 = await call('POST', '/api/auth/2fa', { ticket: l1.json.ticket, code: en.json.codes[0] });
    assert.equal(l2.status, 200); assert.ok(l2.cookie); assert.equal(l2.json.recoveryUsed, true); assert.equal(l2.json.recoveryLeft, 9);
    // Notfall-Code nur einmal
    const l3 = await call('POST', '/api/auth/login', { email: 'lars@test.ch', password: 'Niesen-Soaring' });
    assert.equal((await call('POST', '/api/auth/2fa', { ticket: l3.json.ticket, code: en.json.codes[0] })).status, 400);
    // fünf falsche Codes: Ticket verfällt
    for (let i = 0; i < 3; i++) await call('POST', '/api/auth/2fa', { ticket: l3.json.ticket, code: '000000' });
    const dead = await call('POST', '/api/auth/2fa', { ticket: l3.json.ticket, code: '000001' });
    assert.equal(dead.json.restart, true);
    // Geräte: zwei Sitzungen, eine ist die aktuelle; andere abmelden
    const ss = await call('GET', '/api/me/sessions', null, l2.cookie);
    assert.equal(ss.json.sessions.length, 2); assert.equal(ss.json.sessions.filter(x => x.current).length, 1);
    assert.equal((await call('DELETE', '/api/me/sessions/andere', null, l2.cookie)).status, 200);
    assert.equal((await call('GET', '/api/me', null, c)).status, 401);
    assert.equal((await call('GET', '/api/me/sessions', null, l2.cookie)).json.sessions.length, 1);
    // Admin darf den zweiten Schritt nicht ausschalten
    assert.equal((await call('POST', '/api/me/2fa/disable', { password: 'Niesen-Soaring', code: en.json.codes[1] }, l2.cookie)).status, 400);
    // Datenbank: Geheimnis verschlüsselt, Schlüssel liegt daneben
    const raw = fs.readFileSync(path.join(dir, 'afc.sqlite')).toString('latin1') + (fs.existsSync(path.join(dir, 'afc.sqlite-wal')) ? fs.readFileSync(path.join(dir, 'afc.sqlite-wal')).toString('latin1') : '');
    assert.ok(!raw.includes(st.json.secret));
    assert.ok(fs.existsSync(path.join(dir, 'geheim.key')));
  } finally { child.kill(); await mock.close(); }
});
