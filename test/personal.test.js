import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startMock } from './mock-upstream.js';
import { learnPersonal, personalLevel, levelForSite, flightRecord, wQuantile, PERS } from '../lib/personal.js';
import { assessHour, LEVELS, explainHour } from '../lib/scoring.js';
import { estimateWind, analyzeIgc } from '../lib/igc.js';
import { makeIgc } from './igc-fixture.js';
import { planWxCalls, wxFromArchive, zurichHourMs, needsWx, wxKey, flightHour, wxFromSitePred, fetchFlightWx } from '../lib/flugwetter.js';
import { watchCheck } from '../lib/watch.js';
import { cleanFlight } from '../lib/logbook.js';

const NOW = Date.parse('2026-07-15T12:00:00Z');   // Sommer: Thermiksaison, kein Winterbonus
const day = i => new Date(NOW - i * 86400000).toISOString().slice(0, 10);
/** n Flüge, je einer pro Tag ab gestern; wind(i) -> Prognose-Wind, Böen = Wind + gex. */
function flights(n, wind, { gex = 6, rating = 4, kind = 'thermik', site = i => (i % 2 ? 'first' : 'amis-chalet'), extra = () => ({}) } = {}) {
  return Array.from({ length: n }, (_, i) => ({ id: 'f' + i, date: day(i + 1), siteId: site(i), durMin: 40, rating, kind, afcFc: { h: 13, speed: wind(i), gust: wind(i) + gex, dir: 180 }, ...extra(i) }));
}
const SITE = { alt: 1500, aspects: [180], lat: 46.6, lon: 7.8 };
const hour = (speed, gust, more = {}) => ({ ms: NOW, speed, gust, dir: 180, sun: 600, ...more });

test('Persönlich: ohne Flüge keine Anpassung, mit Hinweis was fehlt', () => {
  const p = learnPersonal({ flights: [], level: 'normal', now: NOW });
  assert.equal(p.active, false);
  assert.deepEqual(p.lv, { windSoft: 22, windStrong: 28, windHard: 35, gustHard: 40, gustExSoft: 8, gustExStrong: 12 });
  assert.ok(p.next.some(x => /Noch 12 Flüge mit Wetterdaten/.test(x)));
  assert.equal(personalLevel(p), LEVELS.normal);
});

test('Persönlich: Starkwind-Pilot mit vielen guten Flügen bekommt höhere Windgrenzen, mit Begründung', () => {
  const fl = flights(30, i => (i < 12 ? 24 + (i % 8) : 12 + (i % 6)));
  const p = learnPersonal({ flights: fl, level: 'normal', now: NOW });
  assert.equal(p.active, true);
  assert.equal(p.lv.windSoft, 26);          // nie über «Erfahren» (26)
  assert.equal(p.lv.windStrong, 32);
  const c = p.changes.find(x => x.k === 'windSoft');
  assert.equal(c.from, 22); assert.equal(c.dir, 'up');
  assert.match(c.why, /an 12 Tagen bei 24 bis 31 km\/h Prognose gut geflogen/);
  const lv = personalLevel(p);
  const a = assessHour(SITE, hour(25, 31), LEVELS.normal), b = assessHour(SITE, hour(25, 31), lv);
  assert.ok(b.score > a.score, `${b.score} > ${a.score}`);
  assert.ok(b.reasons.some(r => /^Für dich: 25 km\/h Wind ohne Abzug, weil du bist an 12 Tagen/.test(r)));
  // Erklärung: «zu stark für deine persönlichen Grenzen» statt Stufenname
  const k = assessHour(SITE, hour(38, 44), lv);
  assert.match(explainHour(k, hour(38, 44), lv)[0].t, /deine persönlichen Grenzen/);
});

test('Persönlich: Sicherheit, K.-o. bleibt: Front, Föhn, Gewitter, Regen, Rückenwind unverändert', () => {
  const p = learnPersonal({ flights: flights(30, i => 26 + (i % 6), { gex: 9 }), level: 'normal', now: NOW });
  const lv = personalLevel(p);
  const cases = [
    { front: { level: 'danger', why: ['Drucktendenz'] } }, { foehn: 'danger' }, { cape: 1500 }, { pop: 90, precip: 2 },
    { local: { foehn: 'danger' } }, { bise: { level: 'danger', why: ['x'] }, biseExposure: 'full' }
  ];
  for (const more of cases) {
    const a = assessHour(SITE, hour(10, 16, more), LEVELS.normal), b = assessHour(SITE, hour(10, 16, more), lv);
    assert.ok(b.hard.length > 0, JSON.stringify(more));
    assert.equal(b.cap, a.cap, JSON.stringify(more));
    assert.ok(b.score <= Math.max(a.score, a.cap ?? 100), JSON.stringify(more));
  }
  // Rückenwind: Wind aus Norden auf einen Südhang
  const t = assessHour(SITE, { ...hour(20, 26), dir: 0 }, lv);
  assert.ok(t.hard.some(h => /Rückenwind/.test(h)));
});

test('Persönlich: feste Obergrenzen, auch mit sehr vielen Flügen bei sehr viel Wind', () => {
  const p = learnPersonal({ flights: flights(60, i => 34 + (i % 6), { gex: 14 }), level: 'normal', now: NOW });
  assert.ok(p.lv.windSoft <= LEVELS.expert.windSoft && p.lv.windStrong <= LEVELS.expert.windStrong);
  assert.ok(p.lv.windHard <= LEVELS.expert.windHard && p.lv.gustHard <= LEVELS.expert.gustHard);
  assert.ok(p.lv.gustExSoft <= LEVELS.expert.gustExSoft && p.lv.gustExStrong <= LEVELS.expert.gustExStrong);
  // Erfahrene: Mittelwind bis «Erfahren» + 4, K.-o.-Grenzen nie höher
  const e = learnPersonal({ flights: flights(60, i => 30 + (i % 6), { gex: 6 }), level: 'expert', now: NOW });
  assert.equal(e.lv.windSoft, 30); assert.equal(e.lv.windHard, 40); assert.ok(e.lv.gustHard <= 46);
  // 45 km/h bleibt für alle K.-o.
  assert.ok(assessHour(SITE, hour(45, 52), personalLevel(e)).hard.length > 0);
});

test('Persönlich: Schüler, lange Pause und «wegen Wind nicht gestartet» lockern nie', () => {
  const fl = flights(30, i => 24 + (i % 8));
  const s = learnPersonal({ flights: fl, level: 'careful', now: NOW, pilot: { student: true } });
  assert.ok(!s.changes.some(c => c.dir === 'up')); assert.match(s.paused, /Ausbildung/);
  const old = fl.map((f, i) => ({ ...f, date: day(60 + i) }));
  const o = learnPersonal({ flights: old, level: 'normal', now: NOW });
  assert.ok(!o.changes.some(c => c.dir === 'up')); assert.match(o.paused, /Seit 60 Tagen nicht geflogen/);
  const nf = learnPersonal({ flights: fl, level: 'normal', now: NOW, nofly: [{ date: day(3), reason: 'wind' }, { date: day(20), reason: 'wind' }] });
  assert.ok(!nf.changes.some(c => c.dir === 'up')); assert.match(nf.paused, /2× wegen Wind nicht gestartet/);
  // zu wenige windige Tage: noch nicht, mit Hinweis
  const few = learnPersonal({ flights: flights(20, i => (i < 2 ? 26 : 15)), level: 'normal', now: NOW });
  assert.ok(!few.changes.some(c => c.k === 'windSoft' && c.dir === 'up'));
  assert.ok(few.next.some(x => /erst an 2 Tagen/.test(x)));
});

test('Persönlich: schlechte Flüge bei Wind machen vorsichtiger, und zu viele schlechte verhindern das Lockern', () => {
  const fl = flights(14, i => 12 + (i % 5));
  fl.push({ id: 'b1', date: day(20), siteId: 'first', durMin: 10, rating: 1, afcFc: { speed: 20, gust: 30 } });
  fl.push({ id: 'b2', date: day(21), siteId: 'first', durMin: 10, rating: 2, afcVerdict: 'mild', afcFc: { speed: 19, gust: 27 } });
  const p = learnPersonal({ flights: fl, level: 'normal', now: NOW });
  const c = p.changes.find(x => x.k === 'windSoft');
  assert.equal(c.dir, 'down'); assert.equal(p.lv.windSoft, 18);
  assert.match(c.why, /schlecht oder AFC war dir zu mild/);
  const lv = personalLevel(p);
  const b = assessHour(SITE, hour(20, 24), lv);
  assert.ok(b.score < assessHour(SITE, hour(20, 24), LEVELS.normal).score);
  assert.ok(b.reasons.some(r => /^Für dich: 20 km\/h Wind zählt als stärkerer Wind/.test(r)));
  // im Flug gemessener Wind (IGC) zählt beim Vorsichtiger-Werden: Prognose 12 und 13, gemessen 26 und 25 (zu 85 %)
  const g = flights(14, i => 16 + (i % 4));
  const bad = [{ id: 'b3', date: day(25), siteId: 'first', durMin: 10, rating: 1, afcFc: { speed: 12, gust: 16 } }, { id: 'b4', date: day(26), siteId: 'first', durMin: 10, rating: 2, afcFc: { speed: 13, gust: 16 } }];
  assert.equal(learnPersonal({ flights: [...g, ...bad], level: 'normal', now: NOW }).lv.windSoft, 22);
  const withIgc = [{ ...bad[0], track: { wind: { speed: 26 } } }, { ...bad[1], track: { wind: { speed: 25 } } }];
  assert.equal(learnPersonal({ flights: [...g, ...withIgc], level: 'normal', now: NOW }).lv.windSoft, 20);
});

test('Persönlich: noch nie so viel Wind geflogen -> Erfahrungsgrenze, eigene Grenzen im Profil sind hart', () => {
  const p = learnPersonal({ flights: flights(15, i => 6 + (i % 7)), level: 'normal', now: NOW });
  assert.equal(p.lv.windSoft, 16);   // zweitwindigster Tag 12 + 4
  assert.match(p.changes.find(c => c.k === 'windSoft').why, /höchstens 12 km\/h/);
  const m = learnPersonal({ flights: [], level: 'normal', now: NOW, profile: { maxWind: 25, maxGust: 32 } });
  assert.equal(m.active, true); assert.equal(m.lv.windHard, 25); assert.equal(m.lv.gustHard, 32);
  assert.ok(m.lv.windStrong < m.lv.windHard && m.lv.windSoft < m.lv.windStrong);
  const a = assessHour(SITE, hour(27, 30), personalLevel(m));
  assert.ok(a.hard.some(h => /persönlichen Grenze \(25 km\/h\)/.test(h)));
  assert.ok(a.score <= 35);
});

test('Persönlich: Flugstil Abgleiter zählt ruhige Luft mehr (nur an ruhigen Lagen, nie «Startbereit»), Thermik weniger', () => {
  const g = learnPersonal({ flights: flights(20, () => 8, { kind: 'abgleiter', gex: 4 }), level: 'normal', now: NOW });
  assert.ok(g.pref.calm > 0); assert.equal(g.style.glide, 1);
  const lv = personalLevel(g), calm = hour(6, 10, { sun: 0 });
  const a = assessHour(SITE, calm, LEVELS.normal), b = assessHour(SITE, calm, lv);
  assert.ok(b.score > a.score && b.score <= 79, `${a.score} -> ${b.score}`);
  assert.ok(b.reasons.some(r => /ruhige Luft zählt mehr, du fliegst meist Abgleiter \(100 %/.test(r)));
  // nicht an einem Bise-Tag
  const bise = { ...calm, bise: { level: 'warn', why: ['x'] }, biseExposure: 'half' };
  assert.equal(assessHour(SITE, bise, lv).score, assessHour(SITE, bise, LEVELS.normal).score);
  // Soaring-Piloten: Hangwind zählt mehr, hebt aber keine Stunde von «Prüfen» nach «Startbereit»
  const so = learnPersonal({ flights: flights(20, () => 18, { kind: 'soaring' }), level: 'normal', now: NOW });
  assert.ok(so.pref.soar > 0);
  for (const sp of [10, 14, 18, 22]) for (const sun of [0, 300, 600]) {
    const h = hour(sp, sp + 6, { sun }), n = assessHour(SITE, h, LEVELS.normal), m = assessHour(SITE, h, personalLevel(so));
    if (n.score < 80) assert.ok(m.score < 80, `Wind ${sp}, Sonne ${sun}: ${n.score} -> ${m.score}`);
  }
  for (const sun of [0, 300, 600]) { const h = hour(6, 10, { sun }); if (assessHour(SITE, h, LEVELS.normal).score < 80) assert.ok(assessHour(SITE, h, lv).score < 80); }
  const t = learnPersonal({ flights: flights(20, () => 10, { kind: 'thermik' }), level: 'normal', now: NOW });
  assert.ok(t.pref.calm < 0);
  assert.ok(assessHour(SITE, calm, personalLevel(t)).score <= a.score);
});

test('Persönlich: neue Startplätze zählen gelockertes halb, Thermik-Erfahrung aus IGC', () => {
  const p = learnPersonal({ flights: flights(30, i => 25 + (i % 6), { site: () => 'first' }), level: 'normal', now: NOW });
  const lv = personalLevel(p), nw = levelForSite(lv, 'niesen-1');
  assert.equal(levelForSite(lv, 'first'), lv);
  assert.equal(nw.windSoft, Math.round(22 + (lv.windSoft - 22) / 2));
  assert.equal(nw.personal.newSite, true);
  // Thermik: zweitbester Flug 2.0 m/s; angesagt 3.4 -> Hinweis und kleiner Abzug, 2.6 -> nichts
  const th = flights(12, () => 10, { extra: i => ({ track: { thermals: [{ rate: 1 + (i % 5) * 0.25 }] } }) });
  const c = learnPersonal({ flights: th, level: 'normal', now: NOW });
  assert.deepEqual(c.climb, { exp: 2, n: 12 });
  const tp = { top: 3500, wstar: 3.4, inversion: null };
  const hi = assessHour(SITE, hour(8, 12, { thermik: tp }), personalLevel(c));
  assert.ok(hi.reasons.some(r => /^Für dich: Steigen um 3.4 m\/s erwartet, kräftiger als bei deinen Flügen \(bis 2.0 m\/s/.test(r)));
  assert.ok(!assessHour(SITE, hour(8, 12, { thermik: { ...tp, wstar: 2.6 } }), personalLevel(c)).reasons.some(r => /Steigen um/.test(r)));
});

test('Persönlich: Flug-Eintrag, Gewichte, Quantil', () => {
  const r = flightRecord({ id: 'x', date: day(365), rating: null, durMin: 20, afcFc: { speed: 20, gust: 26 }, wx: { speed: 5, gust: 8 } }, NOW);
  assert.equal(r.speed, 20); assert.equal(r.src, 'afc'); assert.ok(Math.abs(r.weight - 0.3) < 0.01);
  assert.equal(flightRecord({ date: day(900), afcFc: { speed: 1 } }, NOW), null);
  assert.equal(flightRecord({ id: 'y', date: day(3), afcVerdict: 'mild', rating: 5, wx: { speed: 9, gust: 12 } }, NOW).bad, true);
  assert.equal(wQuantile([{ v: 1, w: 1 }, { v: 5, w: 3 }], 0.5), 5);
});

test('Persönlich: Beobachten (Push) rechnet mit persönlichen Grenzen', () => {
  const p = learnPersonal({ flights: [], level: 'normal', now: NOW, profile: { maxGust: 30 } });
  const detail = { site: { id: 'first', name: 'First' }, nowcast: { ageMin: 5, obs: 18, obsGust: 27, name: 'X' }, days: [{ hours: [] }] };
  assert.equal(watchCheck(detail, 'normal', {}, 12, NOW).alerts.length, 0);
  assert.equal(watchCheck(detail, personalLevel(p), {}, 12, NOW).alerts[0]?.type, 'gust');
});

test('IGC: Wind aus Kreisen messen (künstliche Spur) und im Flugbuch behalten', () => {
  const mk = (W, from) => {
    const fx = []; let x = 0, y = 0;
    const wx = -W * Math.sin(from * Math.PI / 180), wy = -W * Math.cos(from * Math.PI / 180);
    for (let t = 0; t < 500; t++) { const a = t / 22 * 2 * Math.PI; x += 10 * Math.sin(a) + wx; y += 10 * Math.cos(a) + wy; fx.push({ t: t * 1000, lat: 46.6 + y / 111195, lon: 7.8 + x / (111195 * Math.cos(46.6 * Math.PI / 180)), alt: 1500 + t }); }
    return fx;
  };
  const w = estimateWind(mk(5, 270));
  assert.equal(w.speed, 18); assert.equal(w.dir, 270); assert.ok(w.n >= 10);
  assert.equal(estimateWind(mk(0, 0)).speed, 0);
  assert.equal(estimateWind(mk(5, 90).slice(0, 15)), null);
  const f = analyzeIgc(makeIgc(), 'test.igc');
  assert.equal(f.track.wind?.speed ?? 0, 0);   // Testflug ohne Wind
  const c = cleanFlight({ date: '2026-07-01', track: { ...f.track, wind: { speed: 22, dir: 250, n: 4, alt: 2100 } } });
  assert.deepEqual(c.track.wind, { speed: 22, dir: 250, n: 4, alt: 2100 });
});

test('Flugwetter: Startstunde, Abrufe bündeln, Archiv lesen, AFC-Archiv zuerst', async () => {
  assert.deepEqual(flightHour({ start: '13:50' }), { h: 14, approx: false });
  assert.deepEqual(flightHour({ start: '' }), { h: 13, approx: true });
  assert.equal(new Date(zurichHourMs('2026-07-05', 13)).toISOString(), '2026-07-05T11:00:00.000Z');
  assert.equal(new Date(zurichHourMs('2026-01-05', 13)).toISOString(), '2026-01-05T12:00:00.000Z');
  const sites = { first: { id: 'first', lat: 46.65, lon: 8.05 } };
  const f1 = { id: 'a', date: '2025-07-05', start: '12:49', siteId: 'first' }, f2 = { id: 'b', date: '2025-07-12', start: '', siteId: 'first' }, f3 = { id: 'c', date: '2025-09-01', start: '10:00', siteId: 'first' };
  const have = new Map([['c', wxKey(f3)]]);
  assert.equal(needsWx(f1, sites, have, '2026-12-08'), true);
  assert.equal(needsWx(f3, sites, have, '2026-12-08'), false);
  assert.equal(needsWx({ ...f1, afcFc: { speed: 10 } }, sites, have, '2026-12-08'), false);
  assert.equal(needsWx({ ...f1, siteId: 'unbekannt' }, sites, have, '2026-12-08'), false);
  const calls = planWxCalls([f1, f2, { ...f3, id: 'd' }].map(f => ({ f, site: sites.first })));
  assert.equal(calls.length, 2); assert.equal(calls[0].start, '2025-07-05'); assert.equal(calls[0].end, '2025-07-12');
  const data = { hourly: { time: ['2025-07-05T13:00', '2025-07-12T13:00'], wind_speed_10m: [14.4, 8.2], wind_gusts_10m: [25.1, 6], wind_direction_10m: [200, 90] } };
  const wx = wxFromArchive(calls[0], data, 'icon_seamless');
  assert.deepEqual(wx.get('a'), { speed: 14, gust: 25, dir: 200, h: 13, approx: false, src: 'archiv', model: 'icon_seamless' });
  assert.equal(wx.get('b').gust, 8);   // Böe nie unter dem Mittelwind
  // erstes Modell leer -> zweites Modell
  const urls = [];
  const r = await fetchFlightWx(calls.slice(0, 1), { hist: 'https://h', pause: 0, getJson: async u => { urls.push(u); return /meteoswiss/.test(u) ? { hourly: { time: [] } } : data; } });
  assert.equal(r.wx.size, 2); assert.equal(urls.length, 2); assert.match(urls[0], /timezone=Europe%2FZurich/);
  const sp = wxFromSitePred({ date: '2026-12-05', start: '14:05', siteId: 'first' }, (sid, t) => (t === '2026-12-05T13:00:00.000Z' ? { wind: 9.6, gust: 15.2, dir: 40 } : null));
  assert.deepEqual(sp, { speed: 10, gust: 15, dir: 40, h: 14, approx: false, src: 'afc-archiv' });
});

test('Persönlich im Server: Profil, persönlicher Plan, Vergleich mit der Stufe, ausschalten', async () => {
  const mock = await startMock('good');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'afc-pers-'));
  const port = 18823, base = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, ['server.js'], { cwd: path.resolve(import.meta.dirname, '..'), env: { ...process.env, PORT: String(port), AFC_DATA_DIR: dir, AFC_OPENMETEO_URL: mock.url, AFC_SMN_URL: mock.url, AFC_STATION_META_URL: mock.url + '/meta_stations.csv', AFC_UPDATE_CHECK: '0', AFC_AIRSPACE_URL: mock.url, AFC_OBSTACLE_URL: mock.url + '/ch.bazl.luftfahrthindernis/luftfahrthindernis/luftfahrthindernis_4326.kmz', AFC_BACKUP_DIR: '', XPC_SERVICE_NAME: '', AFC_AUTOSTART: '', AFC_FLIGHT_WX: '0' }, stdio: 'ignore' });
  const H = { 'X-AFC-Client': 'testgeraet-12345', 'Content-Type': 'application/json' };
  let cookie = '';
  const call = async (method, p, body) => {
    const r = await fetch(base + p, { method, headers: { ...H, ...(cookie ? { Cookie: cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const set = r.headers.get('set-cookie'); if (set) cookie = set.split(';')[0];
    return { status: r.status, json: await r.json().catch(() => null) };
  };
  try {
    for (let i = 0; i < 80; i++) { try { if ((await fetch(base + '/api/plan')).status === 200) break; } catch {} await new Promise(r => setTimeout(r, 250)); }
    assert.equal((await call('POST', '/api/auth/setup', { name: 'Pia', email: 'pia@test.ch', password: 'Niesen-Soaring' })).status, 200);
    let pp = await call('GET', '/api/me/personal?level=normal');
    assert.equal(pp.json.ok, true); assert.equal(pp.json.active, false); assert.equal(pp.json.on, true);
    const today = Date.now();
    for (let i = 0; i < 16; i++) {
      const d = new Date(today - (i + 1) * 86400000).toISOString().slice(0, 10), sp = i < 8 ? 25 + (i % 5) : 14;
      assert.equal((await call('PUT', `/api/logbook/flight/p${i}`, { date: d, siteId: 'first', siteName: 'First', durMin: 30, rating: 4, kind: 'soaring', afcFc: { h: 13, speed: sp, gust: sp + 6, dir: 180 } })).status, 200);
    }
    pp = await call('GET', '/api/me/personal?level=normal');
    assert.equal(pp.json.active, true);
    assert.equal(pp.json.n.wx, 16);
    const ws = pp.json.changes.find(c => c.k === 'windSoft');
    assert.equal(ws.from, 22); assert.ok(ws.to > 22); assert.equal(ws.label, 'Wind ohne Abzug bis');
    let plan = await call('GET', '/api/plan?level=normal');
    assert.equal(plan.status, 200); assert.match(plan.json.personal, /^p-/); assert.equal(plan.json.level, 'normal');
    const det = await call('GET', '/api/site/first?level=normal');
    assert.ok(det.json.personal?.id); assert.equal(det.json.personal.newSite, false);
    assert.ok(det.json.days[0].hours.every(h => typeof h.base === 'number'));
    // ausschalten: wieder der gemeinsame Plan der Stufe
    assert.equal((await call('POST', '/api/me/personal', { on: false })).json.on, false);
    plan = await call('GET', '/api/plan?level=normal');
    assert.equal(plan.json.personal, null);
    assert.equal((await call('GET', '/api/me/personal?level=normal')).json.on, false);
  } finally { child.kill(); await mock.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('Persönlich: «Startbereit» nur, wenn auch die eigene Stufe startbereit ist', () => {
  const p = learnPersonal({ flights: flights(40, i => 26 + (i % 6), { kind: 'soaring' }), level: 'normal', now: NOW });
  const lv = personalLevel(p);
  let lifted = 0;
  for (const sp of [8, 14, 18, 22, 25, 28]) for (const ge of [4, 8, 12]) for (const sun of [0, 300, 600, 800]) for (const dir of [180, 200, 160]) {
    const h = hour(sp, sp + ge, { sun, dir }), n = assessHour(SITE, h, LEVELS.normal), m = assessHour(SITE, h, lv);
    if (n.score < 80) assert.ok(m.score < 80, `Wind ${sp}/${sp + ge}: ${n.score} -> ${m.score}`);
    if (m.personalCap !== undefined) { lifted++; assert.equal(m.score, 79); assert.ok(m.reasons.some(r => /Startbereit» aber nur/.test(r))); }
    if (n.hard.length === 0 && m.score > n.score) assert.ok(m.score <= Math.max(79, n.score + 30));
  }
  assert.ok(p.lv.windSoft > LEVELS.normal.windSoft);
});

test('Persönlich: Erfahrungsgrenze zählt den windigsten guten Flug des Tages', () => {
  // 12 Tage mit je zwei Flügen: morgens 5 km/h, mittags 16 km/h -> Erfahrung bis 16, nicht 5
  const fl = [];
  for (let i = 0; i < 12; i++) for (const [h, sp] of [[10, 5], [14, 16]]) fl.push({ id: `d${i}h${h}`, date: day(i + 1), siteId: 'first', durMin: 30, rating: 4, kind: 'abgleiter', afcFc: { h, speed: sp, gust: sp + 5, dir: 180 } });
  const p = learnPersonal({ flights: fl, level: 'normal', now: NOW });
  assert.equal(p.lv.windSoft, 20);
});

test('Persönlich: Startfenster «Startbereit» nur, wenn auch das Fenster der eigenen Stufe startbereit ist', async () => {
  const { pickWindow } = await import('../lib/scoring.js');
  // Stufe: Spitze 82, danach 70/70 -> Fenster 76. Persönlich: Folgestunden je 79 -> wäre 80
  const hrs = [{ score: 82, baseScore: 82 }, { score: 79, baseScore: 70 }, { score: 79, baseScore: 70 }];
  const w = pickWindow(hrs);
  assert.equal(w.score, 79); assert.equal(w.personalCap, 76);
  // ohne Persönliches unverändert
  assert.equal(pickWindow(hrs.map(h => ({ score: h.score }))).score, 80);
  // eigene Stufe auch startbereit -> bleibt
  assert.equal(pickWindow([{ score: 86, baseScore: 84 }, { score: 84, baseScore: 82 }, { score: 84, baseScore: 82 }]).score, 85);
});
