// Seitenansicht: Rechenkern (lib/schnitt.js) und Einbindung in die App.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { schnitt, wichtigste, stundenArt, leeKreten, leeAuf, ART, GRENZEN, WIND_ENDE } from '../lib/schnitt.js';
import { LEVELS } from '../lib/scoring.js';
import { appQuelle } from './app-quelle.js';

const LAT = 46.7, KX = 111.32 * Math.cos(LAT * Math.PI / 180), kmOst = lon => (lon - 7.8) * KX;
// Route 12 km nach Osten auf 1000 m Gelände, bei km 5 eine Krete von 2000 m (quer zur Route)
const krete = (lat, lon) => { const d = Math.abs(kmOst(lon) - 5); return d < 1 ? 2000 - d * 1000 : 1000; };
const pts = (h = 1800) => Array.from({ length: 49 }, (_, i) => ({ km: i / 4, t: i / 48, lat: LAT, lon: 7.8 + i / 4 / KX, ground: 1000, h: typeof h === 'function' ? h(i / 4) : h }));
const west = sp => () => z => (z > WIND_ENDE ? null : { u: sp, v: 0, est: z > 3010 });
const q = o => ({ terrain: krete, wind: west(10), therm: () => ({ top: 900, wstar: 0, q: 0 }), wolke: () => false, luft: () => [], grenzen: GRENZEN.normal, ...o });
const bei = (s, km, z) => { const i = Math.round(km / 12 * (s.cols - 1)), j = s.zeile(i, z); return { art: s.art[j * s.cols + i], ...s.cell(i, j) }; };
const kinds = c => c.why.map(x => x.k);

test('Grenzen für den Wind sind die gleichen wie im Score', () => {
  for (const k of Object.keys(LEVELS)) assert.deepEqual(GRENZEN[k], { windStrong: LEVELS[k].windStrong, windHard: LEVELS[k].windHard }, k);
});

test('Ruhige Luft bleibt farblos, Thermik trägt bis zur Obergrenze, Wolkenbasis begrenzt sie', () => {
  let s = schnitt(pts(), q());
  assert.equal(bei(s, 9, 1800).art, ART.leer);
  assert.equal(stundenArt(s), ART.leer);
  assert.equal(wichtigste([{ hour: 12, s }]), null);
  s = schnitt(pts(), q({ therm: () => ({ top: 2600, wstar: 2, q: 0.6 }) }));
  assert.equal(bei(s, 9, 1800).art, ART.traegt); assert.equal(bei(s, 9, 2800).art, ART.leer);
  assert.equal(stundenArt(s), ART.traegt);
  s = schnitt(pts(), q({ therm: () => ({ top: 2600, wstar: 2, q: 0.6 }), wolke: () => ({ base: 2200, top: 2700, cov: 80 }) }));
  assert.equal(bei(s, 9, 2100).art, ART.traegt); assert.equal(bei(s, 9, 2400).art, ART.kritisch, 'in der Wolke fehlt die Sicht');
  assert.equal(bei(s, 9, 2900).art, ART.leer, 'über der Wolke');
});

test('Lee liegt hinter der Krete, nie davor, nimmt mit der Höhe ab und ist als geschätzt markiert', () => {
  const s = schnitt(pts(), q({ wind: west(30) , grenzen: { windStrong: 60, windHard: 70 } }));
  const c = bei(s, 6.5, 1300);
  assert.equal(c.art, ART.kritisch); assert.deepEqual(kinds(c), ['lee']); assert.equal(c.est, true);
  assert.equal(bei(s, 3, 1300).art, ART.leer, 'Luv');
  assert.equal(bei(s, 6.5, 2600).art, ART.leer, 'weit über der Krete');
  const { kreten } = leeKreten(LAT, 7.8 + 6.5 / KX, 1000, z => west(30)()(z), krete);
  let vor = Infinity; for (const z of [1000, 1400, 1800, 2000, 2200]) { const v = leeAuf(kreten, 1000, z)?.v || 0; assert.ok(v <= vor, 'Höhe ' + z); vor = v; }
  // Gegenwind aus Osten: jetzt liegt die andere Seite im Lee
  const o = schnitt(pts(), q({ wind: () => z => ({ u: -30, v: 0 }), grenzen: { windStrong: 60, windHard: 70 } }));
  assert.equal(bei(o, 3.5, 1300).art, ART.kritisch); assert.equal(bei(o, 8, 1300).art, ART.leer);
});

test('Ebenes Gelände und flacher Hang geben auch bei starkem Wind kein Lee', () => {
  const s = schnitt(pts(), q({ terrain: (la, lo) => 1000 + kmOst(lo) * -40, wind: west(34) }));
  assert.ok(!Array.from({ length: s.cols * s.rows }, (_, k) => s.cell(k % s.cols, Math.floor(k / s.cols))).some(c => c && kinds(c).includes('lee')));
});

test('Fehlende Daten sind nie ruhig: kein Wind, kein Gelände gegen den Wind, keine Lufträume', () => {
  let s = schnitt(pts(), q());
  assert.equal(bei(s, 9, 3500).art, ART.fehlt, 'über der obersten Modellhöhe');
  s = schnitt(pts(), q({ wind: () => null, therm: () => ({ top: 2600, wstar: 2, q: 0.6 }) }));
  assert.equal(bei(s, 9, 1800).art, ART.fehlt, 'Thermik allein macht es nicht ruhig'); assert.equal(stundenArt(s), ART.fehlt); assert.ok(s.fehlt.wind);
  s = schnitt(pts(), q({ terrain: (la, lo) => (kmOst(lo) < 0 ? null : 1000) }));
  assert.equal(bei(s, 1, 1800).art, ART.fehlt); assert.ok(s.fehlt.lee); assert.equal(bei(s, 9, 1800).art, ART.leer);
  s = schnitt(pts(), q({ luft: () => null }));
  assert.ok(s.fehlt.luft); assert.equal(stundenArt(s), ART.fehlt);
  s = schnitt(pts(), q({ therm: () => null, wolke: () => null }));
  assert.ok(s.fehlt.thermik && s.fehlt.wolken);
  assert.equal(stundenArt(null), ART.fehlt);
  // Bekannte Gefahr bleibt sichtbar, auch wenn daneben Daten fehlen
  s = schnitt(pts(), q({ wind: () => null, luft: () => [{ lo: 1700, hi: 3000, name: 'TMA', kind: 'block' }] }));
  assert.equal(bei(s, 9, 1800).art, ART.kritisch);
});

test('Lufträume: alle Bänder übereinander, gesperrt ist kritisch, Gefahrengebiet Vorsicht', () => {
  const s = schnitt(pts(), q({ luft: () => [{ lo: 1000, hi: 1500, name: 'CTR', kind: 'block' }, { lo: 2000, hi: 2500, name: 'D', kind: 'warn' }, { lo: 2800, hi: 9000, name: 'TMA', kind: 'block' }] }));
  assert.deepEqual([1300, 1800, 2200, 2700, 3000].map(z => bei(s, 9, z).art), [ART.kritisch, ART.leer, ART.vorsicht, ART.leer, ART.kritisch]);
});

test('Satz zuoberst: früheste kritische Stelle auf der Flughöhe, mit Ort, Höhe und Uhrzeit', () => {
  const st = sp => schnitt(pts(1700), q({ wind: west(sp), grenzen: { windStrong: 60, windHard: 70 } }));
  const hours = [[12, 8], [13, 12], [14, 28], [15, 30]].map(([hour, sp]) => ({ hour, s: st(sp) }));
  const w = wichtigste(hours, { start: 12, name: () => 'Testgrat' });
  assert.equal(w.kind, 'lee'); assert.equal(w.von, 14); assert.equal(w.aufRoute, true); assert.equal(w.est, true);
  assert.match(w.text, /^Ab 14 Uhr starkes Lee hinter der Krete bei Testgrat unter \d{4} m$/);
  assert.ok(w.km > 5 && w.km < 9, 'hinter der Krete: km ' + w.km);
  assert.match(wichtigste(hours).text, /bei Kilometer \d/);
  // geht es vorbei, steht das Ende dabei; gilt es immer, steht keine Uhrzeit
  assert.match(wichtigste([...hours, { hour: 16, s: st(8) }]).text, /^Von 14 bis 15 Uhr /);
  assert.match(wichtigste(hours.slice(2)).text, /^Den ganzen Tag /);
  // Was auf der Flughöhe liegt, geht vor starkem Wind weit darüber
  const hoch = () => z => ({ u: z > 2800 ? 50 : 24, v: 0 });
  const beide = schnitt(pts(1700), q({ wind: hoch }));
  assert.equal(wichtigste([{ hour: 12, s: beide }]).aufRoute, true);
  const nurHoch = schnitt(pts(1700), q({ wind: () => z => ({ u: z > 2800 ? 50 : 5, v: 0 }) }));
  const h = wichtigste([{ hour: 12, s: nurHoch }]);
  assert.equal(h.aufRoute, false); assert.match(h.text, /zu viel Wind auf fast der ganzen Route ab 2\d00 m/);
  assert.equal(stundenArt(nurHoch), ART.leer, 'auf der Flughöhe selbst ist nichts');
});

test('Unbrauchbare Route gibt keinen Schnitt', () => {
  assert.equal(schnitt([], q()), null); assert.equal(schnitt([pts()[0]], q()), null);
  assert.equal(schnitt([pts()[0], pts()[0]], q()), null);
});

test('Tempo: ein Schnitt rechnet in wenigen Millisekunden', () => {
  schnitt(pts(), q()); const t = performance.now(); for (let i = 0; i < 10; i++) schnitt(pts(), q({ wind: west(30) }));
  assert.ok((performance.now() - t) / 10 < 60);
});

test('Einbindung: Knopf, Dateien im Offline-Speicher, und der Score kennt die Seitenansicht nicht', () => {
  const src = appQuelle(), sw = readFileSync(new URL('../sw.js', import.meta.url), 'utf8'), server = readFileSync(new URL('../server.js', import.meta.url), 'utf8');
  assert.match(src, /data-act="rtschnitt"/); assert.match(src, /case 'rtschnitt': openSchnitt\(\)/);
  for (const f of ['/schnitt.js', '/app-schnitt.js']) { assert.ok(sw.includes(`'${f}'`), f); assert.ok(server.includes(`['${f}',`), f); }
  for (const f of ['scoring', 'plan', 'personal', 'zonenscore']) assert.ok(!/schnitt\.js/.test(readFileSync(new URL(`../lib/${f}.js`, import.meta.url), 'utf8')), f);
});
