// AFC Go Notfall (lib/notfall.js): Schweizer Koordinaten und die Erkennung «Alles ok?».
// Dieselben Fälle prüft EmergencyWatchTests.swift auf dem iPhone-Kern.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lv95, fmtLv95, fmtWgs, sosText, EmergencyWatch, NOTFALL } from '../lib/notfall.js';

const M_LAT = 111195;
const LAND = { lat: 46.6861, lon: 7.8587 };           // Landeplatz
/** Flugstück: n Sekunden ab t0, Start p, Richtung Norden mit gs m/s, Sinken vz m/s */
function leg(t0, p, n, { gs = 9, vz = -1.2, flying = true, g = null, dLat = null } = {}) {
  const out = [];
  let { lat, lon, alt } = p;
  for (let i = 0; i < n; i++) {
    lat += (dLat ?? gs / M_LAT); alt += vz;
    out.push({ t: t0 + i * 1000, lat, lon, alt, vz, gs, g, flying });
  }
  return out;
}
function run(w, fixes) { const ev = []; for (const f of fixes) ev.push(...w.update(f)); return ev; }
const last = a => a[a.length - 1];
/** Anflug und normale Landung beim Punkt p, danach still stehen (flying bleibt 60 s wahr wie beim FlightDetector). */
function flightTo(p, { finalVz = -1.2, g = null, stillSec = 120 } = {}) {
  const a = leg(0, { lat: p.lat - 0.02, lon: p.lon, alt: p.alt + 300 }, 200, { gs: 9, vz: -1.2 });
  const b = leg(last(a).t + 1000, last(a), 6, { gs: 9, vz: finalVz });
  const flare = leg(last(b).t + 1000, last(b), 3, { gs: 2, vz: finalVz <= -3 ? finalVz : -0.3, g });   // ohne Abfangen bei einem Absturz
  const still = leg(last(flare).t + 1000, last(flare), stillSec, { gs: 0.2, vz: 0, dLat: 0 }).map((f, i) => ({ ...f, flying: i < 60 }));
  return [...a, ...b, ...flare, ...still];
}

test('LV95: Bezugspunkt von swisstopo auf 2 m genau, Darstellung zum Vorlesen', () => {
  // swisstopo-Beispiel: 46° 02′ 38,87″ N, 8° 43′ 49,79″ O = 2 700 000 / 1 100 000
  const c = lv95(46 + 2 / 60 + 38.87 / 3600, 8 + 43 / 60 + 49.79 / 3600);
  assert.ok(Math.abs(c.E - 2700000) <= 2 && Math.abs(c.N - 1100000) <= 2, JSON.stringify(c));
  assert.equal(fmtLv95({ E: 2632451, N: 1168120 }), "2'632'451 / 1'168'120");
  assert.equal(fmtWgs(46.68123, 7.85432), '46,68123° N, 7,85432° O');
  assert.equal(lv95(40, 7), null, 'weit ausserhalb der Schweiz');
  const t = sosText({ name: 'Lars', reason: 'aufprall', lat: 46.68, lon: 7.85, alt: 812, t: Date.UTC(2026, 6, 1, 12, 5), link: 'https://x/l/abc' });
  assert.match(t, /NOTFALL Gleitschirm: Lars\. Harte Landung erkannt um 14:05\./);
  assert.match(t, /LV95 2'\d{3}'\d{3} \/ 1'\d{3}'\d{3}/);
  assert.match(t, /812 m ü\. M\./);
  assert.match(t, /Live: https:\/\/x\/l\/abc/);
  assert.match(t, /Rega 1414/);
});

test('Normale Landung beim Landeplatz: keine Frage', () => {
  const w = new EmergencyWatch([LAND]);
  const ev = run(w, flightTo({ ...LAND, alt: 600 }));
  assert.deepEqual(ev, []);
  assert.equal(w.state, 'watch');
});

test('Am Retter oder Klapper bis zum Boden: «Alles ok?», nach 90 s die Meldung', () => {
  const w = new EmergencyWatch([LAND]);
  const a = leg(0, { lat: 46.66, lon: 7.85, alt: 1500 }, 120, { gs: 9, vz: -1.2 });
  const res = leg(last(a).t + 1000, last(a), 60, { gs: 3, vz: -5.2 });
  const ground = leg(last(res).t + 1000, last(res), 200, { gs: 0.1, vz: 0, dLat: 0 }).map((f, i) => ({ ...f, flying: i < 60 }));
  const ev = run(w, [...a, ...res, ...ground]);
  const ask = ev.find(e => e.kind === 'ask'), send = ev.find(e => e.kind === 'send');
  assert.equal(ask?.reason, 'aufprall');
  assert.equal(ask.at - ground[0].t, NOTFALL.stillMs, 'gefragt nach 20 s Stillstand');
  assert.equal(send?.reason, 'aufprall');
  assert.equal(send.at - ask.at, NOTFALL.askImpactMs);
  assert.ok(Math.abs(send.pos.lat - ground[0].lat) < 1e-4, 'Position des Stillstands');
  assert.equal(w.state, 'sent');
  // nur einmal
  assert.deepEqual(run(w, leg(last(ground).t + 1000, last(ground), 30, { gs: 0.1, vz: 0, dLat: 0, flying: false })), []);
});

test('«Mir geht es gut» beendet die Frage, es geht nichts raus', () => {
  const w = new EmergencyWatch([LAND]);
  const fx = flightTo({ ...LAND, alt: 600 }, { finalVz: -5 });
  const i = fx.findIndex((f, k) => w.update(f).some(e => e.kind === 'ask'));
  assert.ok(i > 0, 'gefragt');
  assert.deepEqual(w.answer(true, fx[i].t + 5000), [{ kind: 'clear' }]);
  assert.deepEqual(run(w, fx.slice(i + 1)), []);
  assert.equal(w.state, 'watch');
});

test('«Hilfe holen» und Notfallknopf senden sofort', () => {
  const w = new EmergencyWatch([LAND]);
  const fx = flightTo({ ...LAND, alt: 600 }, { finalVz: -5 });
  for (const f of fx) if (w.update(f).some(e => e.kind === 'ask')) break;
  const [s] = w.answer(false, 123);
  assert.equal(s.kind, 'send'); assert.equal(s.reason, 'aufprall');
  const w2 = new EmergencyWatch([]);
  run(w2, leg(0, { lat: 46.7, lon: 7.8, alt: 2000 }, 10));
  const k = w2.sos(5000);
  assert.equal(k.kind, 'send'); assert.equal(k.reason, 'knopf'); assert.ok(k.pos.lat > 46.7);
});

test('Harter Schlag (Beschleunigung) bei sonst normalem Anflug', () => {
  const w = new EmergencyWatch([LAND]);
  const ev = run(w, flightTo({ ...LAND, alt: 600 }, { g: 7.5 }));
  assert.equal(ev.find(e => e.kind === 'ask')?.reason, 'aufprall');
});

test('Spirale in der Luft und Weiterflug: nichts', () => {
  const w = new EmergencyWatch([LAND]);
  const sp = leg(0, { lat: 46.64, lon: 7.85, alt: 2200 }, 40, { gs: 16, vz: -12 });
  const rest = flightTo({ ...LAND, alt: 600 });
  const ev = run(w, [...sp, ...rest.map(f => ({ ...f, t: f.t + 41000 }))]);
  assert.deepEqual(ev, []);
});

test('Aussenlandung und lange keine Bewegung: Frage nach 25 min, Meldung nach 3 min', () => {
  const w = new EmergencyWatch([LAND]);
  const far = { lat: LAND.lat + 0.03, lon: LAND.lon, alt: 900 };   // gut 3 km weg
  const fx = flightTo(far, { stillSec: 30 * 60 });
  // Zusammenpacken: kleine Bewegungen am Ort zählen nicht als Weggehen
  for (let i = 400; i < 900; i += 37) fx[fx.length - 1800 + i] = { ...fx[fx.length - 1800 + i], gs: 1.0 };
  const ev = run(w, fx);
  const ask = ev.find(e => e.kind === 'ask'), send = ev.find(e => e.kind === 'send');
  assert.equal(ask?.reason, 'still');
  const stillAt = fx.findIndex(f => f.gs < 1.5);
  assert.ok(Math.abs(ask.at - fx[stillAt].t - NOTFALL.outStillMs) <= 1000);
  assert.equal(send?.reason, 'still');
  assert.equal(send.at - ask.at, NOTFALL.askStillMs);
});

test('Aussenlandung, dann weggelaufen: nichts', () => {
  const w = new EmergencyWatch([LAND]);
  const far = { lat: LAND.lat + 0.03, lon: LAND.lon, alt: 900 };
  const fx = flightTo(far, { stillSec: 10 * 60 });
  const walk = leg(last(fx).t + 1000, last(fx), 120, { gs: 1.3, vz: 0, flying: false, dLat: 1.3 / M_LAT });
  const stand = leg(last(walk).t + 1000, last(walk), 30 * 60, { gs: 0.1, vz: 0, flying: false, dLat: 0 });
  assert.deepEqual(run(w, [...fx, ...walk, ...stand]), []);
});

test('Im Auto (nie «fliegt»): Stillstand nach starkem Gefälle löst nichts aus', () => {
  const w = new EmergencyWatch([LAND]);
  const car = leg(0, { lat: 46.6, lon: 7.8, alt: 1200 }, 60, { gs: 25, vz: -3.5, flying: false });
  const stop = leg(last(car).t + 1000, last(car), 300, { gs: 0, vz: 0, flying: false, dLat: 0 });
  assert.deepEqual(run(w, [...car, ...stop]), []);
});

test('Browser ohne Vario: Höhenverlust vor dem Stillstand zählt', () => {
  const w = new EmergencyWatch([LAND]);
  const fx = flightTo({ ...LAND, alt: 600 }, { finalVz: -5 }).map(f => ({ ...f, vz: null }));
  assert.equal(run(w, fx).find(e => e.kind === 'ask')?.reason, 'aufprall');
});
