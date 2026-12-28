import test from 'node:test';
import assert from 'node:assert/strict';
import { gebietVon, tagesKennung, ostern, feiertage, ferien, tagesart, auswerten, MIN_TAGE } from '../lib/flugtage.js';
import { makeTracker, parseLive } from '../lib/live.js';

const starts = [{ id: 'amis-chalet', area: 'amisbuhl', lat: 46.7009528, lon: 7.8196333 }, { id: 'first', area: 'grindelwald', lat: 46.659, lon: 8.054 }];

test('Flugtage: Gebiet ist der nächste Startplatz in 5 km, sonst die Wetterzone', () => {
  assert.equal(gebietVon(46.705, 7.83, starts), 'amisbuhl');
  assert.equal(gebietVon(46.66, 8.05, starts), 'grindelwald');
  assert.equal(gebietVon(46.23, 7.36, starts), 'zone:wallis', 'Sion liegt weit weg von jedem Oberländer Start');
  assert.equal(gebietVon(48.8, 2.3, starts), null, 'ausserhalb der Schweiz zählt nichts');
});

test('Flugtage: Tageskennung ist je Tagesschlüssel anders und verrät das Gerät nicht', () => {
  const a = tagesKennung('s1', 'FLR123456'), b = tagesKennung('s2', 'FLR123456');
  assert.notEqual(a, b);
  assert.equal(a, tagesKennung('s1', 'FLR123456'));
  assert.ok(!a.includes('123456'));
});

test('Flugtage: Ostern, Feiertage, Ferien und Tagesart', () => {
  assert.equal(ostern(2026).toISOString().slice(0, 10), '2026-04-05');
  assert.equal(ostern(2027).toISOString().slice(0, 10), '2027-03-28');
  const f = feiertage(2027);
  assert.equal(f.get('2027-03-26'), 'Karfreitag'); assert.equal(f.get('2027-05-06'), 'Auffahrt'); assert.equal(f.get('2027-05-17'), 'Pfingstmontag');
  assert.equal(ferien('2026-12-23'), 'ja'); assert.equal(ferien('2027-07-20'), 'ja'); assert.equal(ferien('2027-02-15'), 'teils'); assert.equal(ferien('2027-06-01'), null);
  assert.deepEqual(tagesart('2026-12-26'), { wd: 5, wochenende: true, feiertag: 'Stephanstag', ferien: 'ja', klasse: 'frei' });
  assert.equal(tagesart('2026-12-23').klasse, 'ferien', 'Mittwoch in den Weihnachtsferien');
  assert.equal(tagesart('2027-06-02').klasse, 'werktag');
  assert.equal(tagesart('2027-05-06').klasse, 'frei', 'Auffahrt ist frei, auch an einem Donnerstag');
});

test('Flugtage: Vergleich nur mit Tagen gleicher Art, erst ab genug Tagen, nie im Score', () => {
  const rows = [];
  // Werktage im Juni 2027: 2 Piloten; Wochenenden: 10 Piloten
  for (const d of ['2027-06-01', '2027-06-02', '2027-06-03', '2027-06-04', '2027-06-07', '2027-06-08']) rows.push({ date: d, area: 'amisbuhl', pilots: 2, afc: 'Start' });
  for (const d of ['2027-06-05', '2027-06-06', '2027-06-12', '2027-06-13', '2027-06-19']) rows.push({ date: d, area: 'amisbuhl', pilots: 10, afc: 'Start' });
  rows.push({ date: '2027-06-09', area: 'amisbuhl', pilots: 6, afc: 'Prüfen' });
  rows.push({ date: '2027-06-09', area: 'zone:wallis', pilots: 3, afc: null });
  const a = auswerten(rows);
  assert.equal(a.imScore, false);
  const g = a.gebiete.find(x => x.area === 'amisbuhl');
  assert.equal(g.klassen.werktag.tage, 7); assert.equal(g.klassen.werktag.median, 2);
  assert.equal(g.klassen.frei.median, 10);
  assert.deepEqual(g.klassen.werktag.urteile.Prüfen, { tage: 1, median: 6 });
  const mi = a.tage.find(t => t.date === '2027-06-09' && t.area === 'amisbuhl');
  assert.equal(mi.ueblich, 2); assert.equal(mi.verhaeltnis, 3, '6 Piloten an einem Werktag sind dreimal so viele wie üblich');
  const wa = a.tage.find(t => t.area === 'zone:wallis');
  assert.equal(wa.ueblich, null, `unter ${MIN_TAGE} Tagen kein Vergleich`);
  assert.equal(a.bereit, true);
  assert.equal(auswerten([]).bereit, false);
  assert.equal(auswerten([{ date: 'x' }, null]).gebiete.length, 0);
});

const row = (lat, lon, alt, age, id) => `<m a="${lat},${lon},_a3,${id},${alt},09:56:47,${age},151,30,0,7,WFJ,0,${id}"/>`;
test('Live-Piloten: GPS-Höhensprung ergibt kein Steigen und keinen Steigpunkt', () => {
  const t = makeTracker(() => 1500), t0 = 1_800_000_000_000;
  t.update(parseLive(row(46.6, 7.9, 2000, 2, 'x')), t0);
  t.update(parseLive(row(46.6, 7.9, 4800, 2, 'x')), t0 + 60000);   // 2800 m in 60 s
  const s = t.snapshot([], t0 + 60000);
  assert.equal(s.pilots[0].climb, null);
  assert.equal(s.spots.length, 0);
  const l = t.inDerLuft(t0 + 60000);
  assert.equal(l.length, 1); assert.equal(l[0].id, 'x');
});
