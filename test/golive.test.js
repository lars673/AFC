// AFC Go Live-Link, Notfall und Wetterstation auf dem Server (lib/golive.js, lib/thermik.js, Routen in server.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { startMock } from './mock-upstream.js';
import { readGrid } from '../lib/pano.js';
import { demoFlight } from '../lib/go-demo.js';
import { cleanFixes, mergeFixes, parseLiveHeader, placeName, phoneKey, publicView, newLive, keyOk, LIVE } from '../lib/golive.js';

test('Hilfen: Punkte prüfen, verdichten, Schlüssel, Orte, Telefonnummern, öffentliche Sicht', () => {
  const now = Date.UTC(2026, 6, 12, 12);
  const fx = cleanFixes([[now - 5000, 46.7, 7.8, 2000.4, 1.26, 9.04], [now - 4500, 46.7001, 7.8, 2001, 1, 9], [now, 'x', 7.8], [now + 3600000, 46.7, 7.8], [now - 1000, 52, 7.8], 'kaputt', [now - 4000, 46.7002, 7.8, 99999, 99, -1]], now);
  assert.equal(fx.length, 3);
  assert.deepEqual(fx[0], [now - 5000, 46.7, 7.8, 2000, 1.3, 9]);
  assert.deepEqual(fx[2].slice(3), [null, null, null], 'unmögliche Werte weg');
  const m = mergeFixes([], fx, now);
  assert.equal(m.length, 2, 'höchstens alle 2 s ein Punkt');
  assert.equal(m.at(-1)[0], now - 4000, 'der neuste bleibt');
  assert.equal(mergeFixes(m, [[now - 9000, 46, 7, 1, 1, 1]], now).length, 2, 'ältere Punkte nicht nochmals');
  assert.equal(mergeFixes([[now - LIVE.keepMs - 1000, 46, 7, 1, 1, 1]], [[now, 46, 7, 1, 1, 1]], now).length, 1, 'zu alte fallen weg');
  const k = newLive();
  assert.match(k.token, /^[\w-]{16}$/); assert.match(k.key, /^[\w-]{32}$/);
  assert.deepEqual(parseLiveHeader(`${k.token}.${k.key}`), { token: k.token, key: k.key });
  assert.equal(parseLiveHeader('x.y'), null);
  assert.ok(keyOk({ key_hash: k.keyHash }, k.key)); assert.ok(!keyOk({ key_hash: k.keyHash }, k.key.replace(/./, 'A') === k.key ? 'B' + k.key.slice(1) : 'A' + k.key.slice(1)));
  const places = [{ name: 'Wilderswil', lat: 46.665, lon: 7.87, type: 'landing' }, { name: 'Niederhorn', lat: 46.711, lon: 7.778, type: 'site' }];
  assert.equal(placeName(places, { lat: 46.667, lon: 7.87 }), 'Landeplatz Wilderswil');
  assert.equal(placeName(places, { lat: 46.70, lon: 7.79 }), 'bei Niederhorn');
  assert.equal(placeName(places, { lat: 47.5, lon: 8.5 }), null);
  assert.equal(phoneKey('079 123 45 67'), '41791234567');
  assert.equal(phoneKey('+41 79 123 45 67'), '41791234567');
  assert.equal(phoneKey('0041791234567'), '41791234567');
  assert.equal(phoneKey('12'), null);
  const v = publicView({ state: 'flying', updated: now }, { name: 'Lars', fx: [[now - 25 * 60000, 46.7, 7.8, 2000, 1, 9]], takeoffAt: now - 3600000 }, now);
  assert.equal(v.state, 'silent', '20 min ohne Punkt im Flug');
  assert.equal(publicView({ state: 'flying' }, { fx: [], sos: { reason: 'knopf', at: now } }, now).state, 'sos');
  assert.equal(publicView({ state: 'flying' }, { fx: [], sos: { reason: 'knopf', at: now, cleared: now + 1 } }, now).state, 'flying');
});

async function serve(port, env = {}) {
  const mock = await startMock('good');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'afc-live-'));
  const base = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, ['server.js'], { cwd: path.resolve(import.meta.dirname, '..'), env: { ...process.env, PORT: String(port), AFC_DATA_DIR: dir, AFC_OPENMETEO_URL: mock.url, AFC_SMN_URL: mock.url, AFC_STATION_META_URL: mock.url + '/meta_stations.csv', AFC_UPDATE_CHECK: '0', AFC_AIRSPACE_URL: mock.url, AFC_OBSTACLE_URL: mock.url + '/ch.bazl.luftfahrthindernis/luftfahrthindernis/luftfahrthindernis_4326.kmz', AFC_BACKUP_DIR: '', XPC_SERVICE_NAME: '', AFC_AUTOSTART: '', ...env }, stdio: 'ignore' });
  const json = async (method, p, body, cookie, headers = {}) => {
    const r = await fetch(base + p, { method, headers: { 'X-AFC-Client': 'testgeraet-12345', 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
    const set = r.headers.get('set-cookie');
    return { status: r.status, json: await r.json().catch(() => null), cookie: set ? set.split(';')[0] : null, headers: r.headers };
  };
  for (let i = 0; i < 80; i++) { try { if ((await fetch(base + '/api/plan')).status === 200) break; } catch {} await new Promise(r => setTimeout(r, 250)); }
  return { base, dir, json, stop: async () => { const gone = new Promise(r => child.once('exit', r)); child.kill(); await gone; await mock.close(); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } };
}

test('Live-Link: anlegen, senden mit Schlüssel, öffentliche Seite, Landung mit Ort, Notfall an den Kontakt, Entwarnung, Ende', async () => {
  const got = [];
  const rx = http.createServer((req, res) => { const c = []; req.on('data', d => c.push(d)); req.on('end', () => { got.push(Buffer.concat(c)); res.writeHead(201); res.end(); }); });
  await new Promise(r => rx.listen(0, '127.0.0.1', r));
  const sms = [];   // ASPSMS zum Schein
  const sx = http.createServer((req, res) => { const c = []; req.on('data', d => c.push(d)); req.on('end', () => { sms.push({ path: req.url, ...JSON.parse(Buffer.concat(c).toString() || '{}') }); res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ StatusCode: '1', StatusInfo: 'OK' })); }); });
  await new Promise(r => sx.listen(0, '127.0.0.1', r));
  const s = await serve(18871, { AFC_PUSH_TEST_URL: `http://127.0.0.1:${rx.address().port}`, AFC_SMS_USER: 'test', AFC_SMS_PASS: 'geheim', AFC_SMS_URL: `http://127.0.0.1:${sx.address().port}` });
  try {
    const A = (await s.json('POST', '/api/auth/setup', { name: 'Lars Allenbach', email: 'lars@test.ch', password: 'Niesen-Soaring' })).cookie;
    const inv = await s.json('POST', '/api/admin/invite', { note: 'Beat' }, A);
    const B = (await s.json('POST', '/api/auth/register', { invite: inv.json.code, name: 'Beat', email: 'beat@test.ch', password: 'Grindelwald-1', terms: 'on' })).cookie;
    // Beat ist Lars' Notfallkontakt (gleiche Nummer, anders geschrieben) und hat Mitteilungen an
    assert.equal((await s.json('PUT', '/api/me', { profile: { phone: '+41 79 555 12 34' } }, B)).status, 200);
    assert.equal((await s.json('PUT', '/api/me', { profile: { emergName: 'Beat', emergPhone: '079 555 12 34', emerg2Name: 'Mia', emerg2Phone: '078 111 22 33' } }, A)).status, 200);
    const ua = crypto.createECDH('prime256v1'); ua.generateKeys();
    const sub = { endpoint: 'https://web.push.apple.com/QBeat', keys: { p256dh: ua.getPublicKey().toString('base64url'), auth: crypto.randomBytes(16).toString('base64url') } };
    assert.equal((await s.json('POST', '/api/push/subscribe', { subscription: sub }, B)).status, 200);

    assert.equal((await s.json('POST', '/api/go/live', { share: true })).status, 401, 'nur mit Konto');
    const c = await s.json('POST', '/api/go/live', { share: true, obs: true }, A);
    assert.equal(c.status, 200);
    const { token, header, url } = c.json;
    assert.match(url, new RegExp(`/l/${token}$`));
    assert.deepEqual(c.json.contacts, [{ name: 'Beat', phone: '079 555 12 34' }, { name: 'Mia', phone: '078 111 22 33' }]);
    assert.equal(c.json.name, 'Lars');
    // Wetterstation: Wahl ist gemerkt
    assert.equal((await s.json('GET', '/api/me', null, A)).json.prefs.station, true);
    // gleicher Tag: gleicher Link, neuer Schlüssel (der alte gilt nicht mehr)
    const c2 = await s.json('POST', '/api/go/live', { share: true, obs: true }, A);
    assert.equal(c2.json.token, token);
    assert.equal((await s.json('POST', '/api/go/live/pos', { fx: [] }, null, { 'X-AFC-Live': header })).status, 403, 'alter Schlüssel');
    const H = { 'X-AFC-Live': c2.json.header };

    // Seite ohne Konto
    { const r = await fetch(`${s.base}/l/${token}`); assert.equal(r.status, 200); assert.match(await r.text(), /golive\.js/); }
    for (const f of ['/golive.js', '/notfall.js', '/go-offline.js']) assert.equal((await fetch(s.base + f)).status, 200, f);
    assert.equal((await s.json('GET', '/api/l/AAAAAAAAAAAAAAAA')).status, 404);

    // Flug senden: Demo-Flug Niederhorn -> Interlaken in Stücken (Zeiten auf jetzt verschoben)
    const grid = readGrid(readFileSync(new URL('../lib/terrain-grid.bin', import.meta.url)));
    const raw = demoFlight(grid, { id: 'niederhorn-2', area: 'niederhorn', lat: 46.7114722, lon: 7.7779083, alt: 1956, aspects: [180] }, { lat: 46.6861167, lon: 7.8587194, alt: 569 }, 7, { wind: { speed: 12, dir: 250 } });
    const shift = Date.now() - raw.at(-1).t - 5000, fx = raw.map(f => [f.t + shift, f.lat, f.lon, f.alt, f.vz, f.gs]);
    const half = Math.floor(fx.length / 2);
    let r = await s.json('POST', '/api/go/live/pos', { fx: fx.slice(0, half), phase: 'flying', takeoffAt: fx[0][0], batt: 0.81, target: { name: 'Interlaken Höhematte', lat: 46.6861, lon: 7.8587 } }, null, H);
    assert.equal(r.status, 200);
    assert.deepEqual([r.json.share, r.json.obs, r.json.sos], [true, true, false]);
    let v = (await s.json('GET', `/api/l/${token}`)).json;
    assert.equal(v.state, 'flying'); assert.equal(v.name, 'Lars'); assert.equal(v.batt, 81);
    assert.equal(v.target.name, 'Interlaken Höhematte');
    assert.ok(Math.abs(v.start.lat - fx[0][1]) < 1e-5 && Math.abs(v.start.lon - fx[0][2]) < 1e-5, 'Startpunkt für die Distanz');
    assert.ok(v.track.length > 10 && v.track.length <= 601);
    r = await s.json('POST', '/api/go/live/pos', { fx: fx.slice(half), phase: 'landed', landedAt: fx.at(-1)[0] }, null, H);
    v = (await s.json('GET', `/api/l/${token}`)).json;
    assert.equal(v.state, 'landed');
    assert.match(v.place || '', /^(Landeplatz|bei) /, 'Landeort mit Namen: ' + v.place);
    assert.equal(v.landedAt, fx.at(-1)[0]);

    // Wetterstation: Bart über dem Niederhorn kommt ohne Namen in die Karte «Thermik jetzt»
    const th = (await s.json('GET', '/api/go/thermik?lat=46.70&lon=7.80', null, B)).json.thermals;
    assert.ok(th.some(x => x.climb >= 1 && x.wind && Math.abs(x.wind.dir - 250) <= 20), JSON.stringify(th));
    { const d = new DatabaseSync(path.join(s.dir, 'afc.sqlite')); const cols = d.prepare('PRAGMA table_info(pilot_obs)').all().map(x => x.name); const rows = d.prepare('SELECT * FROM pilot_obs').all(); d.close();
      assert.ok(!cols.includes('uid'), 'keine Konto-Spalte'); assert.ok(rows.length >= 1 && rows.every(x => x.src === 'live' && x.sid.length === 16)); }

    // Notfall: Seite zeigt ihn, Beat bekommt eine Mitteilung, ein zweites Mal nicht nochmals
    const n0 = got.length;
    r = await s.json('POST', '/api/go/live/sos', { reason: 'aufprall' }, null, H);
    assert.equal(r.status, 200);
    assert.equal(r.json.notified, 1);
    assert.match(r.json.text, /NOTFALL Gleitschirm: Lars\. Harte Landung erkannt/);
    assert.match(r.json.text, new RegExp(`Live: .*/l/${token}`));
    assert.equal(got.length, n0 + 1);
    // SMS an beide Notfallkontakte, mit Position und Live-Link
    assert.equal(r.json.sms, 2); assert.deepEqual(r.json.smsTo, ['Beat', 'Mia']); assert.equal(r.json.smsOn, true);
    assert.equal(sms.length, 1); assert.equal(sms[0].path, '/SendSimpleTextSMS');
    assert.deepEqual(sms[0].Recipients, ['+41795551234', '+41781112233']);
    assert.equal(sms[0].UserName, 'test'); assert.equal(sms[0].Originator, 'AFC Notfall');
    assert.match(sms[0].MessageText, /^NOTFALL Gleitschirm: Lars\. Harte Landung erkannt/);
    assert.match(sms[0].MessageText, /LV95 2'\d{3}'\d{3}/);
    assert.match(sms[0].MessageText, new RegExp(`/l/${token}`));
    assert.match(sms[0].MessageText, /Antworten auf diese SMS kommen nicht an/);
    v = (await s.json('GET', `/api/l/${token}`)).json;
    assert.ok(!JSON.stringify(v).includes('5551234'), 'die öffentliche Seite zeigt keine Nummern');
    assert.equal(v.state, 'sos'); assert.equal(v.sos.reason, 'aufprall'); assert.ok(Math.abs(v.sos.lat - fx.at(-1)[1]) < 1e-5);
    { const j = (await s.json('POST', '/api/go/live/sos', { reason: 'aufprall' }, null, H)).json;
      assert.equal(j.notified, 0); assert.equal(j.sms, 2, 'das Handy erfährt nochmals, wer die SMS hat'); assert.equal(sms.length, 1, 'keine zweite SMS'); }
    assert.equal((await s.json('POST', '/api/go/live/pos', { fx: [] }, null, H)).json.sos, true, 'das Handy erfährt, dass der Notfall offen ist');
    // Entwarnung
    assert.equal((await s.json('POST', '/api/go/live/ok', {}, null, H)).status, 200);
    assert.equal(got.length, n0 + 2, 'Entwarnung an Beat');
    assert.equal(sms.length, 2); assert.deepEqual(sms[1].Recipients, sms[0].Recipients);
    assert.match(sms[1].MessageText, /^Entwarnung von AFC Go: Lars hat gemeldet/);
    v = (await s.json('GET', `/api/l/${token}`)).json;
    assert.equal(v.state, 'landed'); assert.ok(v.sos.cleared);

    // nicht geteilt: Seite zu, ausser im Notfall
    await s.json('POST', '/api/go/live', { share: false, obs: true }, A);
    const H3 = { 'X-AFC-Live': (await s.json('POST', '/api/go/live', { share: false, obs: false }, A)).json.header };
    assert.equal((await s.json('GET', `/api/l/${token}`)).status, 404);
    await s.json('POST', '/api/go/live/sos', { reason: 'knopf', lat: 46.7, lon: 7.8 }, null, H3);
    assert.equal((await s.json('GET', `/api/l/${token}`)).json.state, 'sos');
    assert.equal(sms.length, 3, 'neuer Notfall: neue SMS');
    // zweite Nummer unbrauchbar: nur wer wirklich eine SMS bekommt, wird genannt
    await s.json('POST', '/api/go/live/ok', {}, null, H3);
    assert.equal((await s.json('PUT', '/api/me', { profile: { emergName: 'Beat', emergPhone: '079 555 12 34', emerg2Name: 'Mia', emerg2Phone: '078 111' } }, A)).status, 200);
    { const j = (await s.json('POST', '/api/go/live/sos', { reason: 'knopf', lat: 46.7, lon: 7.8 }, null, H3)).json;
      assert.deepEqual([j.sms, j.smsTo], [1, ['Beat']]); assert.deepEqual(sms.at(-1).Recipients, ['+41795551234']); }
    assert.equal((await s.json('GET', '/api/me', null, A)).json.prefs.station, false, 'Wetterstation abgewählt');
    { const d = new DatabaseSync(path.join(s.dir, 'afc.sqlite')); const rows = d.prepare('SELECT * FROM sms_log').all(); d.close();
      assert.deepEqual(rows.map(x => [x.kind, x.n, x.ok]), [['alarm', 2, 1], ['clear', 2, 1], ['alarm', 2, 1], ['clear', 2, 1], ['alarm', 1, 1]]);
      assert.ok(!JSON.stringify(rows).includes('5551234'), 'keine Nummern im Protokoll');
      const d2 = new DatabaseSync(path.join(s.dir, 'afc.sqlite')); const live = JSON.stringify(d2.prepare('SELECT data FROM go_live').all()); d2.close();
      assert.ok(live.includes('Beat') && !/555 ?12 ?34|5551234/.test(live), 'keine Nummern beim Live-Link'); }

    // Ende
    assert.equal((await s.json('POST', '/api/go/live/end', {}, null, H3)).status, 200);
    assert.equal((await s.json('GET', '/api/go/live', null, A)).json.live, null);
  } finally { await s.stop(); rx.close(); sx.close(); }
});

test('Wetterstation aus der IGC-Datei: nur wer mitmacht', async () => {
  const s = await serve(18872);
  try {
    const A = (await s.json('POST', '/api/auth/setup', { name: 'Lars', email: 'lars@test.ch', password: 'Niesen-Soaring' })).cookie;
    const grid = readGrid(readFileSync(new URL('../lib/terrain-grid.bin', import.meta.url)));
    const raw = demoFlight(grid, { id: 'niederhorn-2', area: 'niederhorn', lat: 46.7114722, lon: 7.7779083, alt: 1956, aspects: [180] }, { lat: 46.6861167, lon: 7.8587194, alt: 569 }, 7, { wind: { speed: 12, dir: 250 } });
    const shift = Date.now() - raw.at(-1).t - 60000;
    const d0 = new Date(raw[0].t + shift), pad = (n, w = 2) => String(n).padStart(w, '0');
    const lines = ['AXXXAFCGo', `HFDTEDATE:${pad(d0.getUTCDate())}${pad(d0.getUTCMonth() + 1)}${pad(d0.getUTCFullYear() % 100)},01`];
    for (const f of raw) {
      const t = new Date(f.t + shift), la = Math.abs(f.lat), lo = Math.abs(f.lon);
      const dm = (v, w) => pad(Math.floor(v), w) + pad(Math.round((v - Math.floor(v)) * 60000), 5);
      lines.push(`B${pad(t.getUTCHours())}${pad(t.getUTCMinutes())}${pad(t.getUTCSeconds())}${dm(la, 2)}N${dm(lo, 3)}EA${pad(Math.round(f.alt), 5)}${pad(Math.round(f.alt), 5)}`);
    }
    const igc = lines.join('\r\n') + '\r\n';
    const put = id => fetch(`${s.base}/api/logbook/igc/${id}`, { method: 'PUT', headers: { 'X-AFC-Client': 'testgeraet-12345', 'Content-Type': 'text/plain', Cookie: A }, body: igc });
    const count = () => { const d = new DatabaseSync(path.join(s.dir, 'afc.sqlite')); const n = d.prepare('SELECT COUNT(*) n FROM pilot_obs').get().n; d.close(); return n; };
    assert.equal((await s.json('PUT', '/api/logbook/flight/w1', { date: '2026-07-12', siteName: 'Niederhorn', durMin: 15 }, A)).status, 200);
    assert.equal((await put('w1')).status, 200);
    assert.equal(count(), 0, 'ohne Zustimmung nichts');
    assert.equal((await s.json('PUT', '/api/me', { prefs: { station: true } }, A)).status, 200);
    assert.equal((await put('w1')).status, 200);
    const n = count();
    assert.ok(n >= 1, 'Bärte gespeichert');
    assert.equal((await put('w1')).status, 200);
    assert.equal(count(), n, 'gleicher Flug nochmals: keine Doppelten');
  } finally { await s.stop(); }
});
