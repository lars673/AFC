// Flugfilm-Regie (flugfilm-regie.js) und Webcam-Ausrichtung (lib/media.js camGeoOk, welt-cams.js cleanGeo-Regeln).
import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeIgc } from '../lib/igc.js';
import { planFilm, bestThermal, localFrame, varioRGB, speedOf, filmLen, limitRate, FILM } from '../flugfilm-regie.js';
import { camGeoOk } from '../lib/media.js';
import { makeFirstIgc } from './flugfilm-fixture.js';
import { makeIgc } from './igc-fixture.js';

const flight = (igc) => { const a = analyzeIgc(igc, 't.igc'); return { ...a, line: a.track.line, thermals: a.track.thermals, climbMax: a.track.climbMax }; };
// Gelände: schiefe Ebene, die nach Süden abfällt (wie ein Hang unter dem Start), nie über dem Flug
const ground = (x, z) => 1900 - z * 0.25;

test('Film hat 15 s mit 30 Bildern pro Sekunde und alle Abschnitte', () => {
  const p = planFilm(flight(makeFirstIgc()), { ground });
  assert.equal(p.N, FILM.T * FILM.FPS);
  assert.equal(p.frames.length, 450);
  assert.equal(p.frames[0].s, 0, 'beginnt am Start');
  assert.ok(p.frames.at(-1).s >= p.track.P.length - 1.001, 'endet bei der Landung');
  for (let i = 1; i < p.N; i++) assert.ok(p.frames[i].s >= p.frames[i - 1].s - 1e-9, 'Zeit läuft nie rückwärts');
});

test('stärkster Bart wird gefunden und bekommt eine Kreisfahrt mit Einblendung', () => {
  const f = flight(makeFirstIgc());
  const p = planFilm(f, { ground });
  assert.ok(p.thermal, 'Bart gefunden');
  assert.ok(p.thermal.rate >= 2.3 && p.thermal.rate <= 2.9, 'Steigen um 2,6 m/s: ' + p.thermal.rate);
  assert.ok(p.thermal.t1 - p.thermal.t0 > 2, 'mindestens 2 s im Film');
  const inTh = p.frames.filter(fr => fr.ov.thermal > 0.9);
  assert.ok(inTh.length >= 40, 'Einblendung «Bester Bart» sichtbar');
  assert.ok(inTh.at(-1).ov.thermalGain > inTh[0].ov.thermalGain, 'Höhengewinn zählt hoch');
});

test('Kamera bleibt über dem Gelände und der Schirm bleibt im Bild', () => {
  const p = planFilm(flight(makeFirstIgc()), { ground, aspect: 9 / 16, fovV: 46 });
  const tanV = Math.tan(23 * Math.PI / 180), tanH = tanV * 9 / 16;
  let out = 0;
  for (const fr of p.frames) {
    assert.ok(fr.eye[1] >= ground(fr.eye[0], fr.eye[2]) + 20, `Kamera über Boden bei t=${fr.t}`);
    if (fr.t < 2.2 || fr.t > 10.2) continue;           // Anflug und Übersicht zeigen bewusst das Ganze
    const f = [fr.target[0] - fr.eye[0], fr.target[1] - fr.eye[1], fr.target[2] - fr.eye[2]], fl = Math.hypot(...f), fd = f.map(v => v / fl);
    const rl = Math.hypot(fd[0], fd[2]), r = [-fd[2] / rl, 0, fd[0] / rl], u = [r[1] * fd[2] - r[2] * fd[1], r[2] * fd[0] - r[0] * fd[2], r[0] * fd[1] - r[1] * fd[0]];
    const q = [fr.g.p[0] - fr.eye[0], fr.g.p[1] - fr.eye[1], fr.g.p[2] - fr.eye[2]], z = q[0] * fd[0] + q[1] * fd[1] + q[2] * fd[2];
    const x = (q[0] * r[0] + q[2] * r[2]) / z, y = (q[0] * u[0] + q[1] * u[1] + q[2] * u[2]) / z;
    if (!(z > 0 && Math.abs(x) < tanH && Math.abs(y) < tanV)) out++;
  }
  assert.ok(out <= 3, `Schirm ausserhalb des Bildes in ${out} Bildern`);
});

test('Leiste mit Flugdaten: Flugzeit und Distanz laufen mit, Tempo stimmt auch beim Kreisen', () => {
  const f = flight(makeFirstIgc()), p = planFilm(f, { ground }), last = p.frames.at(-1).ov, live = p.frames.filter(fr => fr.ov.live > 0.99);
  assert.ok(live[0].t < 1 && live.at(-1).t > 12, 'fast den ganzen Film sichtbar');
  assert.equal(p.frames[0].ov.air, 0);
  assert.equal(p.frames[0].ov.dist, 0);
  for (let i = 1; i < p.N; i++) assert.ok(p.frames[i].ov.air >= p.frames[i - 1].ov.air - 1e-9, 'Flugzeit läuft nie zurück');
  assert.ok(Math.abs(last.air / 60 - f.durMin) < 1, 'am Ende die ganze Flugzeit');
  assert.ok(Math.abs(last.dist - f.km) < 0.15, 'am Ende die Luftlinie vom Start zur Landung');
  // im starken Bart fliegt der Schirm im Film-Flug mit 8 m/s im Kreis (29 km/h)
  const th = p.frames.filter(fr => fr.ov.thermal > 0.9).map(fr => fr.ov.speed);
  assert.ok(th.every(v => v >= 24 && v <= 34), 'Tempo im Bart: ' + th.join(' '));
});

test('Tempo: ohne Original-IGC nur zeigen, wenn die Spur fein genug ist', () => {
  const P = [[0, 0, 0], [100, 0, 0], [200, 0, 0], [300, 0, 0]];
  assert.ok(speedOf(P, 10, null).every(v => Math.abs(v - 36) < 0.01));
  assert.equal(speedOf(P, 24, null), null, 'zu grob: lieber nichts als eine falsche Zahl');
  assert.deepEqual(speedOf(P, 24, [30, 31, 32, 33]), [30, 31, 32, 33], 'aus der Original-IGC');
  assert.equal(speedOf(P, 24, [30, 31]), null, 'passt nicht zur Spur');
});

test('Punkt lässt oben Platz für die Leiste und den Namen', () => {
  const p = planFilm(flight(makeFirstIgc()), { ground, aspect: 9 / 16, fovV: 46 }), tanV = Math.tan(23 * Math.PI / 180);
  let out = 0;
  for (const fr of p.frames) {
    if (fr.t < 2.2 || fr.t > 10.2) continue;
    const f = fr.target.map((v, k) => v - fr.eye[k]), fl = Math.hypot(...f), fd = f.map(v => v / fl), rl = Math.hypot(fd[0], fd[2]);
    const r = [-fd[2] / rl, 0, fd[0] / rl], u = [r[1] * fd[2] - r[2] * fd[1], r[2] * fd[0] - r[0] * fd[2], r[0] * fd[1] - r[1] * fd[0]];
    const q = fr.g.p.map((v, k) => v - fr.eye[k]), y = (q[0] * u[0] + q[1] * u[1] + q[2] * u[2]) / (q[0] * fd[0] + q[1] * fd[1] + q[2] * fd[2]) / tanV;
    if (y > 0.5) out++;                                 // Unterkante der Leiste liegt bei 0,56
  }
  assert.ok(out <= 3, `Punkt unter der Leiste in ${out} Bildern`);
});

test('Kamera springt nicht (weiche Fahrt von Bild zu Bild)', () => {
  const p = planFilm(flight(makeFirstIgc()), { ground });
  for (let i = 2; i < p.N; i++) {
    const a = p.frames[i - 2].eye, b = p.frames[i - 1].eye, c = p.frames[i].eye;
    const acc = Math.hypot(c[0] - 2 * b[0] + a[0], c[1] - 2 * b[1] + a[1], c[2] - 2 * b[2] + a[2]);
    const v = Math.hypot(c[0] - b[0], c[1] - b[1], c[2] - b[2]);
    assert.ok(acc < Math.max(25, v * 0.6), `Ruck bei Bild ${i}: ${acc.toFixed(1)} m (Tempo ${v.toFixed(1)} m/Bild)`);
  }
});

test('Filmlänge: kurzer Flug 15 s, 100 km höchstens 25 s', () => {
  assert.equal(filmLen(0.5), 15); assert.equal(filmLen(5), 15); assert.equal(filmLen(20), 18);
  assert.equal(filmLen(100), 25); assert.equal(filmLen(400), 25);
});

test('Langer Streckenflug: ruhige Kamera, Punkt im Bild, Abspann ganz am Schluss', () => {
  // 100 km im Zickzack, 4 Stunden, abwechselnd gleiten und kreisen, ein Punkt je 8 s
  const line = [[46.66, 8.05, 2400]]; let hd = 270;
  for (let i = 1; i < 1800; i++) { const [la, lo, h] = line.at(-1), dreht = i % 45 > 29; if (i % 450 === 0) hd = (hd + 170) % 360; const a = (dreht ? i * 144 : hd) * Math.PI / 180, v = dreht ? 60 : 88; line.push([la + Math.cos(a) * v / 111320, lo + Math.sin(a) * v / 76400, h + (dreht ? 19 : -9.5)]); }
  const p = planFilm({ line, durMin: 240 }, { ground: () => 900 });
  assert.ok(p.T > 20 && p.T <= FILM.TMAX, `Länge ${p.T} s`);
  assert.equal(p.frames.length, p.N); assert.equal(p.frames.at(-1).ov.end, 1); assert.equal(p.frames.at(-1).ov.live, 0);
  const tanV = Math.tan(23 * Math.PI / 180); let raus = 0;
  for (const fr of p.frames) {
    if (fr.t < 2.2 || fr.t > p.T - 4.8) continue;
    const f = fr.target.map((v, k) => v - fr.eye[k]), fl = Math.hypot(...f), d = f.map(v => v / fl), rl = Math.hypot(d[0], d[2]), r = [-d[2] / rl, 0, d[0] / rl], u = [r[1] * d[2] - r[2] * d[1], r[2] * d[0] - r[0] * d[2], r[0] * d[1] - r[1] * d[0]];
    const q = fr.g.p.map((v, k) => v - fr.eye[k]), z = q[0] * d[0] + q[1] * d[1] + q[2] * d[2];
    if (!(z > 0 && Math.abs(q[0] * r[0] + q[2] * r[2]) / z < tanV * 9 / 16 && Math.abs(q[0] * u[0] + q[1] * u[1] + q[2] * u[2]) / z < tanV)) raus++;
  }
  assert.ok(raus <= p.N * 0.02, `Punkt in ${raus} Bildern ausserhalb`);
});

test('Kamera schwenkt nie schneller als 40° pro Sekunde (sonst wirkt der Film unruhig)', () => {
  const p = planFilm(flight(makeFirstIgc()), { ground }), az = p.frames.map(fr => Math.atan2(fr.target[0] - fr.eye[0], -(fr.target[2] - fr.eye[2])));
  for (let i = 1; i < p.N; i++) { const d = az[i] - az[i - 1], g = Math.abs(Math.atan2(Math.sin(d), Math.cos(d))) * 180 / Math.PI * p.FPS; assert.ok(g < 40, `${g.toFixed(0)}°/s bei t=${p.frames[i].t.toFixed(1)}`); }
  assert.deepEqual(limitRate([0, 0, 10, 10], [1, 1, 1, 1]).map((v, i, A) => (i ? Math.abs(v - A[i - 1]) <= 1 + 1e-9 : true)), [true, true, true, true]);
});

test('kurzer Abgleiter ohne Bart: Film ohne Kreisfahrt, ohne Wolken, Werte im Abspann', () => {
  const f = flight(makeIgc());
  f.thermals = []; f.track = { ...f.track, thermals: [] };
  const line = f.line.map(p => [p[0], p[1], p[2]]);
  // Steigen aus dem Beispiel entfernen: gleichmässig sinkend
  for (let i = 1; i < line.length; i++) line[i][2] = Math.min(line[i][2], line[i - 1][2] - 1);
  const p = planFilm({ ...f, line, thermals: [], fc: null }, { ground: () => 600 });
  assert.equal(p.thermal, null);
  assert.equal(p.clouds.length, 0);
  assert.ok(p.frames.every(fr => fr.ov.thermal === 0));
  assert.ok(p.stats.dur > 0 && p.stats.maxAlt > 0);
  assert.equal(p.frames.at(-1).ov.end, 1);
});

test('Wolken nur, wenn die Prognose eine Basis hatte und der Bart bis nahe an sie reichte', () => {
  const f = flight(makeFirstIgc());
  assert.equal(planFilm({ ...f, fc: null }, { ground }).clouds.length, 0);
  assert.equal(planFilm({ ...f, fc: { base: 4500 } }, { ground }).clouds.length, 0, 'Basis weit über dem Bart: keine Wolke');
  const p = planFilm({ ...f, fc: { base: 2900 } }, { ground });
  assert.ok(p.clouds.length >= 1);
  assert.ok(p.clouds.every(c => c.p[1] === 2900));
});

test('Spur zu kurz wird abgelehnt', () => {
  assert.throws(() => planFilm({ line: [[46.6, 8, 2000], [46.6, 8.001, 1990]] }), /zu kurz/);
});

test('örtliches System passt zu Welt3.toLocal (x Ost, z Süd)', () => {
  const F = localFrame(46.65, 8.05), p = F.to(46.66, 8.06, 2000);
  assert.ok(p[0] > 700 && p[0] < 800, 'Osten positiv');
  assert.ok(p[2] < -1100 && p[2] > -1120, 'Norden negativ');
  const [la, lo] = F.back(p[0], p[2]);
  assert.ok(Math.abs(la - 46.66) < 1e-9 && Math.abs(lo - 8.06) < 1e-9);
});

test('Farbe nach Steigen: sinken blau, steigen warm', () => {
  const s = varioRGB(-2), c = varioRGB(3);
  assert.ok(s[2] > s[0], 'sinken blau');
  assert.ok(c[0] > c[2], 'steigen warm');
});

test('bestThermal ohne Angaben findet das Steigen selbst', () => {
  const f = flight(makeFirstIgc()), F = localFrame(f.line[0][0], f.line[0][1]);
  const P = f.line.map(p => F.to(p[0], p[1], p[2])), dtp = f.durMin * 60 / (P.length - 1);
  const V = P.map((_, i) => (i > 0 && i < P.length - 1 ? (P[i + 1][1] - P[i - 1][1]) / (2 * dtp) : 0));
  const th = bestThermal(P, V, [], F, dtp);
  assert.ok(th && th.top - th.base > 500);
});

test('Webcam-Ausrichtung: gültig, gerundet, Grenzen', () => {
  assert.deepEqual(camGeoOk({ lat: 46.659512345, lon: 8.0547, h: 2180.25, az: -30, tilt: -3, fov: 62.345 }), { lat: 46.659512, lon: 8.0547, h: 2180.3, az: 330, tilt: -3, fov: 62.35, roll: 0 });
  assert.equal(camGeoOk({ lat: 40, lon: 8, h: 1000, az: 0, tilt: 0, fov: 60 }), null, 'ausserhalb der Schweiz');
  assert.equal(camGeoOk({ lat: 46.6, lon: 8, h: 1000, az: 0, tilt: 0, fov: 2 }), null, 'Bildwinkel zu klein');
  assert.equal(camGeoOk({ lat: 46.6, lon: 8, h: 1000, az: 'x', tilt: 0, fov: 60 }), null);
  assert.equal(camGeoOk(null), null);
});
