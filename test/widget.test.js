import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startMock } from './mock-upstream.js';
import { widgetData, widgetLine, scriptableScript, EVENING_HOUR } from '../lib/widget.js';

const best = (score, from = 11, to = 15) => ({ score, from, to, decision: { label: score >= 85 ? 'Starten' : score >= 80 ? 'Startbereit' : score >= 70 ? 'Prüfen' : 'Abwarten' } });
const site = (id, name, s0, s1, extra = {}) => ({ id, name, area: 'a', days: [{ best: s0 == null ? null : best(s0) }, { best: s1 == null ? null : best(s1, 10, 14) }], ...extra });
const hours = f => Array.from({ length: 12 }, (_, i) => ({ h: 7 + i, foehn: f(7 + i), bise: 'ok' }));
const plan = (sites, f0 = () => 'ok', f1 = () => 'ok') => ({ ok: true, dates: ['2026-12-12', '2026-12-13'], fetchedAt: '2026-12-12T08:00:00Z', sites, region: { days: [{ hours: hours(f0) }, { hours: hours(f1) }] } });
const NOW = Date.parse('2026-12-12T09:00:00Z');

test('Widget: bester Startplatz heute, Favoriten zuerst, gesperrte nie, zwei weitere', () => {
  const p = plan([site('n', 'Niesen', 92, 50, { blocked: true }), site('a', 'Amisbühl', 84, 60, { short: 'Amisbühl' }), site('f', 'First', 78, 88), site('m', 'Männlichen Royal', 66, 70, { short: 'Männlichen' })]);
  const w = widgetData(p, { now: { date: '2026-12-12', hour: 10 }, fetchedAt: p.fetchedAt, nowMs: NOW });
  assert.equal(w.ok, true); assert.equal(w.day, 0); assert.equal(w.dayLabel, 'Heute'); assert.equal(w.fav, false);
  assert.deepEqual(w.best, { id: 'a', name: 'Amisbühl', short: 'Amisbühl', area: 'a', score: 84, label: 'Startbereit', cls: 'ok', from: 11, to: 15 });
  assert.deepEqual(w.more.map(m => [m.short, m.score, m.cls]), [['First', 78, 'warn'], ['Männlichen', 66, 'warn']]);
  assert.equal(w.url, '/?site=a'); assert.equal(w.ageMin, 60); assert.equal(w.stale, false);
  const f = widgetData(p, { favs: ['m'], now: { date: '2026-12-12', hour: 10 }, nowMs: NOW });
  assert.equal(f.best.id, 'm'); assert.equal(f.fav, true); assert.equal(f.more.length, 0);
  assert.equal(widgetData(p, { favs: ['m'], scope: 'all', now: { date: '2026-12-12', hour: 10 }, nowMs: NOW }).best.id, 'a');
  // Favoriten ohne Fenster: dann alle, damit das Widget nie leer bleibt
  assert.equal(widgetData(p, { favs: ['n'], now: { date: '2026-12-12', hour: 10 }, nowMs: NOW }).best.id, 'a');
  assert.equal(widgetLine(w), 'Heute 84 Amisbühl');
});

test('Widget: abends und ohne Fenster heute zeigt es morgen; alte Prognose wird markiert', () => {
  const p = plan([site('a', 'Amisbühl', 84, 60), site('f', 'First', null, 88)]);
  const ev = widgetData(p, { now: { date: '2026-12-12', hour: EVENING_HOUR }, nowMs: NOW });
  assert.equal(ev.day, 1); assert.equal(ev.dayLabel, 'Morgen'); assert.equal(ev.best.id, 'f'); assert.equal(ev.best.from, 10);
  const none = plan([site('a', 'Amisbühl', null, 72)]);
  assert.equal(widgetData(none, { now: { date: '2026-12-12', hour: 9 }, nowMs: NOW }).dayLabel, 'Morgen');
  const old = widgetData(p, { now: { date: '2026-12-12', hour: 9 }, fetchedAt: '2026-12-12T04:00:00Z', nowMs: NOW });
  assert.equal(old.stale, true);
  const empty = widgetData(plan([site('a', 'A', null, null)]), { now: { date: '2026-12-12', hour: 9 }, nowMs: NOW });
  assert.equal(empty.best, null); assert.equal(widgetLine(empty), 'AFC Morgen: kein Fenster');
  assert.equal(widgetData(null).ok, false); assert.equal(widgetLine({ ok: false }), 'AFC: keine Prognose');
});

test('Widget: Föhn- und Bisewarnung der Region, die stärkere zuerst', () => {
  const p = plan([site('a', 'Amisbühl', 70, 60)], h => (h >= 13 ? 'danger' : 'ok'));
  const w = widgetData(p, { now: { date: '2026-12-12', hour: 9 }, nowMs: NOW });
  assert.deepEqual(w.warn, { text: 'Föhnwarnung', level: 'danger' });
  assert.equal(widgetLine(w), 'Heute 70 Amisbühl · Föhnwarnung');
  const b = plan([site('a', 'Amisbühl', 70, 60)], h => (h >= 10 && h <= 12 ? 'warn' : 'ok'));
  b.region.days[0].hours.forEach(h => { if (h.h >= 9) h.bise = 'danger'; });
  assert.deepEqual(widgetData(b, { now: { date: '2026-12-12', hour: 9 }, nowMs: NOW }).warn, { text: 'Starke Bise', level: 'danger' });
  assert.equal(widgetData(plan([site('a', 'A', 70, 60)]), { now: { date: '2026-12-12', hour: 9 }, nowMs: NOW }).warn, null);
});

test('Widget: Scriptable-Skript ist gültiges JavaScript und enthält den persönlichen Link', () => {
  const s = scriptableScript({ base: 'https://afc.example.ch/', key: 'abc_DEF-123' });
  assert.match(s, /const URL_ = "https:\/\/afc\.example\.ch\/api\/widget\?k=abc_DEF-123";/);
  assert.match(s, /accessoryCircular/); assert.match(s, /Script\.setWidget/);
  // als Modul mit await auf oberster Ebene übersetzbar (so führt Scriptable es aus)
  assert.doesNotThrow(() => new Function(`return (async () => {${s}\n})`));
});

test('Widget: Schlüssel im Profil, Abruf ohne Anmeldung, erneuern sperrt den alten, Löschen', async () => {
  const mock = await startMock('good');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'afc-widget-'));
  const port = 18851, base = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, ['server.js'], { cwd: path.resolve(import.meta.dirname, '..'), env: { ...process.env, PORT: String(port), AFC_DATA_DIR: dir, AFC_OPENMETEO_URL: mock.url, AFC_SMN_URL: mock.url, AFC_STATION_META_URL: mock.url + '/meta_stations.csv', AFC_UPDATE_CHECK: '0', AFC_AIRSPACE_URL: mock.url, AFC_OBSTACLE_URL: mock.url + '/ch.bazl.luftfahrthindernis/luftfahrthindernis/luftfahrthindernis_4326.kmz', AFC_BACKUP_DIR: '', XPC_SERVICE_NAME: '', AFC_AUTOSTART: '' }, stdio: 'ignore' });
  const H = { 'X-AFC-Client': 'testgeraet-12345', 'Content-Type': 'application/json' };
  const call = async (method, p, body, cookie, extra = {}) => {
    const r = await fetch(base + p, { method, headers: { ...H, ...extra, ...(cookie ? { Cookie: cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const set = r.headers.get('set-cookie');
    return { status: r.status, json: await r.json().catch(() => null), cookie: set ? set.split(';')[0] : null };
  };
  try {
    for (let i = 0; i < 80; i++) { try { if ((await fetch(base + '/api/plan')).status === 200) break; } catch {} await new Promise(r => setTimeout(r, 250)); }
    // ohne Konten (Mac zu Hause): ohne Schlüssel
    const open = await call('GET', '/api/widget');
    assert.equal(open.status, 200); assert.equal(open.json.ok, true); assert.ok(open.json.best?.score >= 0);
    const ad = await call('POST', '/api/auth/setup', { name: 'Lars', email: 'lars@test.ch', password: 'Niesen-Soaring', prefs: { fav: ['niesen-1'] } });
    const A = ad.cookie;
    assert.equal((await call('GET', '/api/widget')).status, 403, 'mit Konten nur mit Schlüssel');
    assert.equal((await call('GET', '/api/widget?k=falsch-falsch-falsch-falsch')).status, 403);
    assert.equal((await call('GET', '/api/me/widget', null, A)).json.has, false);
    assert.equal((await call('POST', '/api/me/widget', {})).status, 401);
    const k1 = await call('POST', '/api/me/widget', {}, A, { 'X-Forwarded-Proto': 'https', 'X-Forwarded-Host': 'afc.example.ch' });
    assert.equal(k1.status, 200); assert.match(k1.json.url, /^https:\/\/afc\.example\.ch\/api\/widget\?k=[\w-]{40,}$/);
    assert.ok(k1.json.script.includes(k1.json.url));
    const q1 = '/api/widget?k=' + k1.json.url.split('k=')[1];
    const w = await call('GET', q1);
    assert.equal(w.status, 200); assert.equal(w.json.ok, true); assert.ok(['Heute', 'Morgen'].includes(w.json.dayLabel));
    assert.equal(typeof w.json.version, 'string');
    if (w.json.best) assert.ok(Number.isInteger(w.json.best.score));
    const st = await call('GET', '/api/me/widget', null, A);
    assert.equal(st.json.has, true); assert.ok(st.json.lastUsed);
    const k2 = await call('POST', '/api/me/widget', {}, A);
    assert.equal((await call('GET', q1)).status, 403, 'alter Link gesperrt');
    const q2 = '/api/widget?k=' + k2.json.url.split('k=')[1];
    assert.equal((await call('GET', q2)).status, 200);
    assert.equal((await call('DELETE', '/api/me/widget', null, A)).json.has, false);
    assert.equal((await call('GET', q2)).status, 403);
  } finally { child.kill(); await mock.close(); }
});
