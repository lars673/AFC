// Böen = 0 bei Wind: Open-Meteo lieferte beim MeteoSchweiz-Modell ab 2.12.2026 in der ersten Stunde jedes Laufs
// Böen 0 (nur vergangene Stunden, also Archiv und Rückblick-Test). AFC muss solche Stunden erkennen und ergänzen.
import test from 'node:test';
import assert from 'node:assert/strict';
import { gustMissing, repairGusts } from '../lib/util.js';
import { gustAtLaunch } from '../lib/scoring.js';
import { stationLearn, modelLearn } from '../lib/learn.js';
import { parseEnsemble } from '../lib/ensemble.js';
import { CORE_STATIONS } from '../lib/stations.js';

test('Böen unter dem Grundwind gelten als fehlend, echte schwache Böen nicht', () => {
  assert.equal(gustMissing(44.6, 0), true);
  assert.equal(gustMissing(10, 7), true);
  assert.equal(gustMissing(14.7, 14.4), false);   // Rundung
  assert.equal(gustMissing(0, 0), false);
  assert.equal(gustMissing(10, null), false);
  assert.equal(gustMissing(null, 0), false);
});

test('Fehlende Böen kommen aus den Nachbarstunden (Planplatten, 18.12.2026)', () => {
  const s = { wind_speed_10m: [37.2, 44.6, 25.4], wind_gusts_10m: [97.2, 0, 74.9] };
  repairGusts(s);
  assert.deepEqual(s.wind_gusts_10m, [97.2, 86.1, 74.9]);
  // am Rand nur ein Nachbar; nie unter Wind mal 1,3; ohne Nachbarn unbekannt statt 0
  assert.deepEqual(repairGusts({ wind_speed_10m: [20, 10], wind_gusts_10m: [0, 18] }).wind_gusts_10m, [26, 18]);
  assert.deepEqual(repairGusts({ wind_speed_10m: [20, 20], wind_gusts_10m: [0, 0] }).wind_gusts_10m, [null, null]);
  const ok = [12, 15, 18], same = { wind_speed_10m: [8, 9, 10], wind_gusts_10m: ok };
  assert.equal(repairGusts(same).wind_gusts_10m, ok);
  assert.deepEqual(repairGusts({ temperature_2m: [1] }), { temperature_2m: [1] });
});

test('Böen am Start: 0 bei Wind zählt wie unbekannt', () => {
  assert.equal(gustAtLaunch(30, 20, 0), gustAtLaunch(30, 20, null));
});

test('Lernen und Modellvergleich lassen Stunden mit kaputten Böen weg', () => {
  const now = Date.parse('2026-12-18T00:00Z'), rows = [];
  for (let d = 1; d <= 10; d++) for (let h = 9; h <= 16; h++) {
    const bad = h % 3 === 0;
    rows.push({ code: 'GRH', ms: now - d * 86400000 + h * 3600000, hour: h, pw: 20, pg: bad ? 0 : 35, pd: 180, ow: 20, og: 35, area: 'a', ig: bad ? 0 : 35, eg: 30 });
  }
  const past = rows.filter(r => r.ms < now);
  assert.equal(stationLearn(past, now).GRH.gust, 0);
  assert.equal(modelLearn(past, now).a.maeIcon, 0);
});

test('Wettervarianten: Böen 0 werden je Variante ergänzt', () => {
  const e = parseEnsemble({ hourly: { time: ['2026-12-18T08:00', '2026-12-18T09:00', '2026-12-18T10:00'],
    wind_speed_10m: [20, 20, 20], wind_gusts_10m: [40, 0, 44], wind_speed_10m_member01: [10, 10, 10], wind_gusts_10m_member01: [20, 0, 20] } });
  assert.deepEqual(e.m.wind_gusts_10m, [[40, 42, 44], [20, 20, 20]]);
});

test('Kernstationen: Kandersteg und Guttannen gibt es bei der MeteoSchweiz nicht, dafür Frutigen und Brienz', () => {
  assert.ok(!CORE_STATIONS.KAS && !CORE_STATIONS.GTT);
  assert.ok(CORE_STATIONS.FRU && CORE_STATIONS.BRZ);
});
