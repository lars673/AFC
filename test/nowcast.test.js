// Morgen-Abgleich (lib/nowcast.js) und Startplatz-Lernen aus der Analyse (lib/learn.js siteLearn)
import test from 'node:test';
import assert from 'node:assert/strict';
import { candidates, singleNowcast, blendNowcast, applyNowcast, stationChecks, nowcastSummary, NC_MIN_DAYS } from '../lib/nowcast.js';
import { siteLearn, siteCorrection, siteLearnCheck, SITE_CHECK_MIN_DAYS } from '../lib/learn.js';

const NOW = Date.parse('2026-11-28T09:05:00Z'), H = 3600000, T0 = Date.parse('2026-11-28T00:00:00Z');
const series = (w, g, d) => ({ t: Array.from({ length: 48 }, (_, i) => T0 + i * H), wind_speed_10m: Array(48).fill(w), wind_gusts_10m: Array(48).fill(g), wind_direction_10m: Array(48).fill(d) });
function ctx() {
  const stationMeta = {
    AAA: { name: 'A', lat: 46.70, lon: 7.80, alt: 1900 }, BBB: { name: 'B', lat: 46.75, lon: 7.85, alt: 2000 },
    CCC: { name: 'C', lat: 46.68, lon: 7.86, alt: 570 }, FAR: { name: 'F', lat: 47.5, lon: 8.5, alt: 1950 }
  };
  const obs = {
    AAA: { time: '2026-11-28T09:00:00Z', wind: 20, gust: 30, dir: 280 }, BBB: { time: '2026-11-28T09:00:00Z', wind: 16, gust: 26, dir: 300 },
    CCC: { time: '2026-11-28T09:00:00Z', wind: 5, gust: 9, dir: 90 }, FAR: { time: '2026-11-28T09:00:00Z', wind: 40, gust: 60, dir: 200 }
  };
  const raw = { stations: { AAA: series(12, 20, 260), BBB: series(12, 20, 260), CCC: series(5, 9, 90), FAR: series(10, 15, 200) }, sites: {} };
  return { obs, stationMeta, raw, now: NOW };
}

test('Kandidaten: weit weg und zu alte Messungen zählen nicht', () => {
  const c = ctx(), p = { lat: 46.71, lon: 7.82, alt: 1950 };
  assert.deepEqual(candidates(p, c).map(x => x.code).sort(), ['AAA', 'BBB']);
  c.obs.AAA.time = '2026-11-28T08:00:00Z';
  assert.deepEqual(candidates(p, c).map(x => x.code), ['BBB']);
});

test('Böe: die stärkste der letzten Stunde zählt, nicht nur die letzten 10 Minuten', () => {
  const c = ctx(), p = { lat: 46.71, lon: 7.82, alt: 1950 };
  const a = () => candidates(p, c).find(x => x.code === 'AAA');
  assert.equal(a().gustBias, 10);                 // ohne Stundenwert: 30 gemessen, 20 prognostiziert
  c.obs.AAA.gust1h = 42;
  assert.equal(a().gustBias, 20);                 // 42 - 20, gekappt bei 20
  assert.equal(a().obsGust, 42);
  c.obs.AAA.gust1h = 25;                          // Stundenwert tiefer als die letzte Messung (sollte nicht sein): die höhere zählt
  assert.equal(a().gustBias, 10);
});

test('Bisher eine Station, neu gewichtet aus mehreren samt Richtung', () => {
  const c = ctx(), p = { lat: 46.71, lon: 7.82, alt: 1950 };
  const a = singleNowcast(p, c), b = blendNowcast(p, c);
  assert.equal(a.code, 'AAA'); assert.equal(a.bias, 8); assert.equal(a.dirBias, null);
  assert.equal(b.n, 2); assert.ok(b.bias > 4 && b.bias < 8, String(b.bias));
  assert.ok(b.dirBias > 20 && b.dirBias < 40, String(b.dirBias));
  assert.equal(blendNowcast(p, c, { exclude: 'AAA' }).stations.join(), 'BBB');
});

test('Anwenden: Bergstation mit mehr Wind hebt nur die Böen, Richtung klingt ab', () => {
  const nc = { bias: 8, gustBias: 10, mountain: true, dirBias: 30 };
  const r = applyNowcast(nc, { speed: 12, gust: 20, dir: 260 }, 0);
  assert.equal(r.speed, 12); assert.equal(r.gust, 30); assert.equal(r.dir, 290);
  const later = applyNowcast(nc, { speed: 12, gust: 20, dir: 260 }, 4);
  assert.ok(later.dir > 260 && later.dir < 266);
  const v = applyNowcast({ bias: -4, gustBias: -4, mountain: false }, { speed: 10, gust: 15, dir: 90 }, 0);
  assert.equal(v.speed, 6); assert.equal(v.gust, 11);
});

test('Prüfung an Stationen: jede aus den anderen, 1 bis 3 Stunden voraus', () => {
  const rows = stationChecks(ctx());
  const a = rows.filter(r => r.code === 'AAA');
  assert.deepEqual(a.map(r => r.lead), [1, 2, 3]);
  assert.equal(a[0].target, Date.parse('2026-11-28T10:00:00Z'));
  assert.ok(a[0].neu.d > 260, 'Richtung aus BBB korrigiert');
  assert.ok(!rows.some(r => r.code === 'FAR'), 'FAR hat keine Nachbarn');
});

test('Auswertung: Urteil erst nach genug Tagen, neu besser wenn kleinerer Fehler', () => {
  const rows = [];
  for (let d = 0; d < NC_MIN_DAYS; d++) for (const lead of [1, 2, 3]) rows.push({ code: 'X', target: new Date(T0 + d * 86400000).toISOString(), lead, fw: 10, fg: 20, fd: 250, ow: 14, og: 26, od: 260, nw: 15, ng: 27, nd: 275, mw: 16, mg: 28, md: 280 });
  const s = nowcastSummary(rows);
  assert.equal(s.verdict, 'besser'); assert.equal(s.all.old.wind, 2); assert.equal(s.all.neu.wind, 1);
  assert.equal(nowcastSummary(rows.slice(0, 6)).verdict, 'sammelt');
});

/* ---- Startplatz lernt aus der Analyse */
function learnRows({ days = 14, withObs = false } = {}) {
  const rows = [];
  for (let d = 0; d < days; d++) for (const hour of [10, 11, 12, 13, 15, 16]) {
    const ms = Date.parse('2026-11-01T00:00:00Z') + d * 86400000 + (hour - 1) * H;
    // Prognose immer 5 km/h zu schwach und 20° zu wenig gedreht; Analyse und Messung treffen
    const truth = 14 + (d % 3), dir = 270;
    rows.push({ code: 'S1', ms, hour, pw: truth - 5, pd: dir - 20, aw: truth, ad: dir, ...(withObs ? { ow: truth, od: dir } : {}) });
  }
  return rows;
}

test('Startplatz lernt Stärke und Richtung, aber erst mit genug Stunden', () => {
  const now = Date.parse('2026-11-20T00:00:00Z');
  const l = siteLearn(learnRows(), now).S1;
  assert.ok(l.wind.mode !== 'none' && l.wind.avg > 4, JSON.stringify(l.wind));
  assert.ok(l.dir.mode !== 'none' && l.dir.avg > 15, JSON.stringify(l.dir));
  const c = siteCorrection(l, 12, 250, 10);
  assert.ok(c.wind > 4 && c.dir > 15);
  assert.equal(siteCorrection(siteLearn(learnRows({ days: 3 }), now).S1, 12, 250, 10), null);
  assert.equal(siteCorrection(l, 20, 250, 10), null);     // abends kein Block
});

test('Prüfung an Stationen: Korrektur aus der Analyse trifft die Messung besser', () => {
  const now = Date.parse('2026-11-20T00:00:00Z');
  const c = siteLearnCheck(learnRows({ withObs: true }), now, 0.6);
  assert.ok(c.days >= SITE_CHECK_MIN_DAYS);
  assert.ok(c.wind.mae < c.wind.mae0 * 0.7, JSON.stringify(c.wind));
  assert.ok(c.dir.mae < c.dir.mae0 * 0.7, JSON.stringify(c.dir));
  assert.equal(c.verdict, 'besser');
});
