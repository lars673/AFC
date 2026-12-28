// 13.1 «Sicher laufen»: Statusseite, Mitteilung an alle, Testserver (Staging)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { cleanNotice, activeNotice, statusSummary, statusHtml, NOTICE_MAX } from '../lib/status.js';
import { startMock } from './mock-upstream.js';

test('Mitteilung: prüfen, Ablauf, leer heisst löschen', () => {
  const now = Date.parse('2026-12-22T08:00:00Z');
  assert.deepEqual(cleanNotice({ text: '   ' }), { notice: null });
  assert.ok(cleanNotice({ text: 'x'.repeat(NOTICE_MAX + 1) }).error);
  assert.ok(cleanNotice({ text: 'Wartung', hours: 0 }).error);
  assert.ok(cleanNotice({ text: 'Wartung', hours: 'viel' }).error);
  const r = cleanNotice({ text: '  Heute  20 Uhr\nWartung ', level: 'warn', hours: 3 }, now).notice;
  assert.equal(r.text, 'Heute 20 Uhr Wartung');
  assert.equal(r.level, 'warn');
  assert.equal(r.until, '2026-12-22T11:00:00.000Z');
  assert.equal(cleanNotice({ text: 'a', level: '<script>' }).notice.level, 'info');
  assert.equal(cleanNotice({ text: 'a', hours: '' }).notice.until, null, 'ohne Dauer bis zum Löschen');
  assert.equal(activeNotice(r, now + 2 * 3600000).text, 'Heute 20 Uhr Wartung');
  assert.equal(activeNotice(r, now + 3 * 3600000), null, 'abgelaufen');
  assert.equal(activeNotice(null), null);
});

test('Statusseite: Zustand aus den Problemen, ohne JavaScript, Texte maskiert', () => {
  const ok = statusSummary({ problems: [], version: '13.1', fcAgeMin: 20, obsAgeMin: 12 });
  assert.equal(ok.state, 'ok');
  assert.equal(statusSummary({ problems: [{ id: 'obs', title: 'AFC: Messwerte fehlen' }] }).state, 'eingeschraenkt');
  const bad = statusSummary({ problems: [{ id: 'forecast', title: 'AFC: Prognose veraltet' }], notice: { text: '<b>Wartung</b>', level: 'warn' }, staging: true });
  assert.equal(bad.state, 'gestoert');
  assert.equal(bad.problems[0].title, 'Prognose veraltet');
  const h = statusHtml(bad);
  assert.match(h, /AFC hat eine Störung/);
  assert.match(h, /&lt;b&gt;Wartung/);
  assert.match(h, /Testserver/);
  assert.doesNotMatch(h, /<script/i);
  assert.match(statusHtml(ok), /AFC läuft normal[\s\S]*20 Minuten alt/);
});

test('Server: Mitteilung an alle, /status, Status-JSON mit Vergleich, Testserver markiert', async () => {
  const mock = await startMock('good');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'afc-st-'));
  const port = 18971, base = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, ['server.js'], { cwd: path.resolve(import.meta.dirname, '..'), env: { ...process.env, PORT: String(port), AFC_DATA_DIR: dir, AFC_OPENMETEO_URL: mock.url, AFC_SMN_URL: mock.url, AFC_STATION_META_URL: mock.url + '/meta_stations.csv', AFC_UPDATE_CHECK: '0', AFC_AIRSPACE_URL: mock.url, AFC_OBSTACLE_URL: mock.url + '/ch.bazl.luftfahrthindernis/luftfahrthindernis/luftfahrthindernis_4326.kmz', AFC_RADAR_STAC: mock.url, AFC_JUNGFRAU_URL: mock.url, AFC_SLF_URL: mock.url, AFC_BACKUP_DIR: '', XPC_SERVICE_NAME: '', AFC_AUTOSTART: '', AFC_STAGING: '1' }, stdio: 'ignore' });
  const H = { 'X-AFC-Client': 'testgeraet-12345', 'Content-Type': 'application/json' };
  const call = async (method, p, body, cookie) => {
    const r = await fetch(base + p, { method, headers: { ...H, ...(cookie ? { Cookie: cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const set = r.headers.get('set-cookie');
    return { status: r.status, json: await r.json().catch(() => null), cookie: set ? set.split(';')[0] : null, headers: r.headers };
  };
  try {
    for (let i = 0; i < 80; i++) { try { if ((await fetch(base + '/api/plan')).status === 200) break; } catch {} await new Promise(r => setTimeout(r, 250)); }
    const A = (await call('POST', '/api/auth/setup', { name: 'Lars', email: 'lars@test.ch', password: 'Niesen-Soaring' })).cookie;
    assert.ok(A);
    let plan = await call('GET', '/api/plan', null, A);
    assert.equal(plan.json.staging, true);
    assert.equal(plan.json.notice, null);
    assert.match(plan.headers.get('x-robots-tag') || '', /noindex/);
    // nur der Admin darf eine Mitteilung setzen
    assert.equal((await call('PUT', '/api/admin/statusmeldung', { text: 'x' })).status, 401);
    assert.equal((await call('PUT', '/api/admin/statusmeldung', { text: 'x'.repeat(300) }, A)).status, 400);
    const put = await call('PUT', '/api/admin/statusmeldung', { text: 'Heute 20 Uhr kurze Wartung', level: 'warn', hours: 3 }, A);
    assert.equal(put.status, 200);
    plan = await call('GET', '/api/plan', null, A);
    assert.equal(plan.json.notice.text, 'Heute 20 Uhr kurze Wartung', 'gespeicherter Plan wird neu gebaut');
    assert.equal((await call('GET', '/api/admin/overview', null, A)).json.notice.level, 'warn');
    // öffentliche Statusseite ohne Anmeldung
    const st = await fetch(base + '/status');
    assert.equal(st.status, 200);
    const html = await st.text();
    assert.match(html, /Heute 20 Uhr kurze Wartung/);
    assert.match(html, /Testserver/);
    // Health für den Uptime-Wächter: Zustand und Stand des MeteoSchweiz-Vergleichs
    assert.equal((await fetch(base + '/api/health')).status, 401, 'Health mit Details nur angemeldet');
    const sj = await fetch(base + '/status.json');
    assert.equal(sj.status, 200);
    const h = await sj.json();
    assert.equal(h.ok, true); assert.equal(h.staging, true); assert.equal(typeof h.version, 'string');
    assert.equal(h.status, undefined); assert.ok(h.state);
    h.status = h.state;
    assert.ok(['ok', 'eingeschraenkt', 'gestoert'].includes(h.status));
    assert.equal(h.msDirect.minDays, 21);
    assert.equal(h.msDirect.verdict, 'sammelt');
    assert.equal(h.flugtage.imScore, false, 'Flugtage sind reine Beobachtung');
    assert.equal(h.flugtage.tage, 0); assert.equal(h.flugtage.bereit, false);
    // löschen
    assert.equal((await call('PUT', '/api/admin/statusmeldung', { text: '' }, A)).status, 200);
    assert.equal((await call('GET', '/api/plan', null, A)).json.notice, null);
  } finally { child.kill(); await mock.close?.(); }
});
