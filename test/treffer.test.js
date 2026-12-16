import test from 'node:test';
import assert from 'node:assert/strict';
import { klass, stationTruth, ognTruth, pilotTruth, judge, summarize } from '../lib/treffer.js';
import { accuracyData, accuracyHtml } from '../lib/genau.js';

const calm = (n = 7) => Array.from({ length: n }, () => ({ wind: 8, gust: 18, precip: 0 }));

test('Trefferquote: Stationen nach den Regeln des Rückblick-Tests', () => {
  assert.deepEqual([klass(85), klass(80), klass(79), klass(55), klass(54), klass(null)], ['Start', 'Start', 'Prüfen', 'Prüfen', 'Nein', null]);
  assert.equal(stationTruth({ hours: calm(2) }), null, 'zu wenig Messungen: kein Urteil');
  assert.equal(stationTruth({ hours: calm() }).truth, 'gut');
  const windy = stationTruth({ hours: [...calm(6), { wind: 31, gust: 40, precip: 0 }], code: 'INT' });
  assert.equal(windy.truth, 'schlecht'); assert.match(windy.why[0], /Wind 31\/40 km\/h \(INT\)/);
  assert.equal(stationTruth({ hours: calm(), foehnHours: 2 }).why[0], 'Föhn gemessen');
  assert.equal(stationTruth({ hours: calm(), biseHours: 3, lat: 46.55 }).truth, 'gut', 'Bise im Süden zählt nicht');
  assert.equal(stationTruth({ hours: [...calm(5), { precip: 0.6 }, { precip: 0.5 }] }).truth, 'schlecht', 'Regen');
  assert.equal(stationTruth({ hours: [...calm(6), { wind: 10, gust: 34, precip: 0 }] }).truth, 'mittel');
});

test('Trefferquote: Live-Flüge und Piloten', () => {
  assert.equal(ognTruth([]), null);
  assert.deepEqual(ognTruth([{ minutes: 10, maxn: 1, climb: 2 }]).flown, false, 'kurzer Abgleiter');
  assert.equal(ognTruth([{ minutes: 90, maxn: 1, climb: 0.4 }]).good, false, 'lange, aber kein Steigen');
  assert.equal(ognTruth([{ minutes: 30, maxn: 1, climb: 0 }, { minutes: 25, maxn: 3, climb: 1.8 }]).good, true);
  assert.equal(pilotTruth({}), null);
  assert.equal(pilotTruth({ richtig: 2, streng: 2 }).verdict, null, 'Gleichstand');
  assert.equal(pilotTruth({ richtig: 1, streng: 3 }).verdict, 'streng');
});

test('Trefferquote: Urteil je Gebiet und Tag, die Messung schlägt alles beim gefährlichen Fehler', () => {
  const bad = { truth: 'schlecht', why: ['Föhn gemessen'] }, good = { truth: 'gut', why: [] };
  assert.equal(judge({ score: 70 }), null, 'nichts zum Vergleichen');
  assert.equal(judge({ score: null, station: good }), null);
  assert.equal(judge({ score: 85, station: bad, pilots: { n: 3, verdict: 'richtig' } }).outcome, 'gefaehrlich');
  assert.equal(judge({ score: 70, station: bad }).outcome, 'passt', '«Prüfen» bei schlechtem Wetter ist kein Fehler');
  assert.equal(judge({ score: 40, station: good }).outcome, 'zuStreng');
  assert.equal(judge({ score: 40, station: { truth: 'mittel' }, ogn: { good: true } }).outcome, 'zuStreng', 'Piloten sind gut geflogen');
  assert.equal(judge({ score: 40, station: { truth: 'mittel' }, ogn: { good: false } }).outcome, 'passt');
  assert.equal(judge({ score: 40, station: good, pilots: { n: 2, verdict: 'richtig' } }).outcome, 'passt', 'Piloten vor Station im Tal');
  assert.equal(judge({ score: 82, station: good, pilots: { n: 2, verdict: 'mild' } }).outcome, 'zuMild');
  assert.equal(judge({ score: 60, pilots: { n: 1, verdict: 'streng' } }).outcome, 'zuStreng');
  assert.equal(judge({ score: 60, ogn: { good: true } }), null, 'nur Live-Flüge ohne Station und Piloten: kein Urteil');
  assert.deepEqual(judge({ score: 60, station: good, ogn: { good: false }, pilots: { n: 1, verdict: 'richtig' } }).src, ['station', 'ogn', 'piloten']);
});

test('Trefferquote: Summen, Tagespunkte und die Seite /genau', () => {
  const row = (date, area, outcome, kind = 'morgen', x = {}) => ({ date, area, areaName: area, kind, score: outcome === 'gefaehrlich' ? 84 : 60, afc: outcome === 'gefaehrlich' ? 'Start' : 'Prüfen', outcome, data: { src: ['station', 'piloten'], why: ['Föhn gemessen'], pilots: { n: 2 } }, ...x });
  const rows = [row('2026-12-01', 'thun', 'passt'), row('2026-12-01', 'hasli', 'gefaehrlich'), row('2026-12-02', 'thun', 'passt'), row('2026-12-02', 'hasli', 'zuStreng'),
    row('2026-12-03', 'thun', 'passt'), row('2026-12-03', 'hasli', 'passt'), row('2026-12-03', 'thun', 'passt', 'vorabend'), row('2026-10-01', 'thun', 'zuMild')];
  const s = summarize(rows, { days: 30 });
  assert.equal(s.morgen.n, 6, 'alter Tag ausserhalb der 30 Tage');
  assert.deepEqual([s.morgen.passt, s.morgen.gefaehrlich, s.morgen.zuStreng, s.morgen.pct], [4, 1, 1, 67]);
  assert.deepEqual(s.morgen.days.map(d => d.worst), ['gefaehrlich', 'zuStreng', 'passt']);
  assert.deepEqual([s.morgen.src.station, s.morgen.src.urteile], [6, 12]);
  assert.match(s.morgen.faelle[0], /^1\.12\. hasli: «Start» \(84\), Föhn gemessen/);
  assert.equal(s.vorabend.n, 1);
  // Seite: erst ab 5 Vergleichen, ohne JavaScript, Fälle sicher ausgegeben
  assert.doesNotMatch(accuracyHtml({ ...accuracyData({}), daily: summarize(rows.slice(0, 3)) }), /Jeden Tag geprüft/);
  const h = accuracyHtml({ ...accuracyData({}), daily: summarize([...rows, row('2026-12-03', '<b>', 'zuMild')]) });
  assert.match(h, /Jeden Tag geprüft/); assert.match(h, /57&nbsp;%/); assert.match(h, /&lt;b&gt;/); assert.match(h, /class="dots"/);
  assert.match(h, /Noch keine Zahlen/, 'Rückblick-Test fehlt weiterhin ehrlich');
  assert.ok(!/<script/.test(h));
});
