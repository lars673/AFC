// Jeder Pilot eine Wetterstation (lib/thermik.js): Bärte und Wind auf Flughöhe aus den Kreisen.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { readGrid } from '../lib/pano.js';
import { demoFlight } from '../lib/go-demo.js';
import { thermalsFromFixes, recentThermals } from '../lib/thermik.js';

const grid = readGrid(readFileSync(new URL('../lib/terrain-grid.bin', import.meta.url)));
const site = { id: 'niederhorn-2', area: 'niederhorn', lat: 46.7114722, lon: 7.7779083, alt: 1956, aspects: [180] };
const land = { lat: 46.6861167, lon: 7.8587194, alt: 569 };

test('Demo-Flug: Bart über dem Niederhorn mit Steigen, Obergrenze und dem Wind, der eingestellt war', () => {
  const fx = demoFlight(grid, site, land, 7, { wind: { speed: 12, dir: 250 } });
  const th = thermalsFromFixes(fx);
  const up = th.find(x => x.climb >= 0.3);
  assert.ok(up, JSON.stringify(th));
  assert.ok(up.top > up.bottom + 200, 'Höhengewinn');
  assert.ok(up.climb >= 1 && up.climb <= 4, 'Steigen ' + up.climb);
  assert.ok(Math.abs(up.lat - site.lat) < 0.02 && Math.abs(up.lon - site.lon) < 0.03, 'beim Startplatz');
  assert.ok(up.wind && Math.abs(up.wind.dir - 250) <= 15 && Math.abs(up.wind.speed - 12) <= 3, JSON.stringify(up.wind));
  assert.equal(up.lat, Math.round(up.lat * 1000) / 1000, 'Lage gerundet (etwa 100 m)');
  assert.equal(up.open, false);
  // Live: abgeschnitten mitten im Bart -> «läuft noch»
  const cut = fx.filter(f => f.t <= up.t0 + 60000);
  assert.equal(thermalsFromFixes(cut).at(-1)?.open, true);
});

test('Geradeausflug und zu wenig Fixes: keine Bärte', () => {
  const fx = Array.from({ length: 300 }, (_, i) => ({ t: i * 1000, lat: 46.6 + i * 9 / 111195, lon: 7.8, alt: 2000 - i, gs: 9 }));
  assert.deepEqual(thermalsFromFixes(fx), []);
  assert.deepEqual(thermalsFromFixes(fx.slice(0, 10)), []);
  assert.deepEqual(thermalsFromFixes(null), []);
});

test('Karte «Thermik jetzt»: nur die letzte Stunde, neueste zuerst, Wind dabei', () => {
  const now = 10 * 3600000;
  const rows = [
    { lat: 46.7, lon: 7.8, climb: 2.1, top: 2400, bottom: 1800, t1: now - 5 * 60000, wdir: 240, wspd: 14, walt: 2100 },
    { lat: 46.6, lon: 7.7, climb: 1.2, top: 2000, bottom: 1500, t1: now - 70 * 60000 },
    { lat: 46.65, lon: 7.75, climb: 0.8, top: 1900, bottom: 1600, t1: now - 1 * 60000 }
  ];
  const r = recentThermals(rows, now);
  assert.equal(r.length, 2);
  assert.equal(r[0].min, 1);
  assert.deepEqual(r[1].wind, { dir: 240, speed: 14, alt: 2100 });
  assert.equal(r[0].wind, null);
});
