import test from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import { rzcTime, pickFrames, decodeRzc, toLV95, rateAt, colorOf, encodePng, renderTile, tileOutside, tileOk, GRID } from '../lib/radar.js';
import { mockRzc, rzcName } from './mock-upstream.js';

test('Dateiname von MeteoSchweiz ergibt die Bildzeit (UTC)', () => {
  assert.equal(new Date(rzcTime('rzc263322020vl.001.h5')).toISOString(), '2026-11-28T20:20:00.000Z');
  assert.equal(new Date(rzcTime('rzc260010005vl.001.h5')).toISOString(), '2026-01-01T00:05:00.000Z');
  assert.ok(Number.isNaN(rzcTime('cpc2633220200_00060.001.h5')));
  assert.ok(Number.isNaN(rzcTime('rzc269992020vl.001.h5')));
  assert.equal(rzcName(Date.UTC(2026, 10, 28, 20, 20)), 'rzc263322020vl.001.h5');
});

test('Bilder alle 10 Minuten, 2 Stunden zurück, Lücken bleiben Lücken', () => {
  const t = Date.UTC(2026, 10, 28, 12, 5), files = [];
  for (let k = 0; k < 40; k++) if (k !== 4) files.push({ name: rzcName(t - k * 300000), href: 'x' + k });
  const f = pickFrames(files);
  assert.equal(f.at(-1).time, t / 1000);
  assert.ok(f.every((q, i) => i === 0 || (q.time - f[i - 1].time) % 600 === 0));
  assert.equal(f.length, 12);                    // 13 Zeitpunkte, einer fehlt (k = 4 = 20 Minuten)
  assert.ok(!f.some(q => q.time === t / 1000 - 1200));
});

test('RZC-Raster lesen: Werte, Reichweite und Lage im LV95-Raster', () => {
  const R = decodeRzc(mockRzc());
  assert.equal(R.g.length, GRID.nx * GRID.ny);
  assert.equal(R.wet, 42);
  // Ecke oben links des Rasters (MeteoSchweiz-Angabe UL 49.3744 / 2.6894) liegt auf E 2 255 000 / N 1 480 000
  const ul = toLV95(49.3744010925293, 2.689419984817505);
  assert.ok(Math.abs(ul.e - 2255000) < 20 && Math.abs(ul.n - 1480000) < 20, JSON.stringify(ul));
  const bern = toLV95(46.95108, 7.43863);                          // Nullpunkt LV95 (alte Sternwarte Bern, WGS84) = 2 600 000 / 1 200 000
  assert.ok(Math.abs(bern.e - 2600000) < 5 && Math.abs(bern.n - 1200000) < 5, JSON.stringify(bern));
  assert.equal(rateAt(R, GRID.e0 + 361500, GRID.n0 - 292500), 5);   // mitten in der Regenzelle
  assert.equal(rateAt(R, 2632000, 1170000), 0);                     // Interlaken trocken
  assert.equal(rateAt(R, GRID.e0 + 5000, 1200000), null);           // ausserhalb der Reichweite
  assert.equal(rateAt(R, 2000000, 1200000), null);                  // ausserhalb des Rasters
  assert.throws(() => decodeRzc(Buffer.concat([Buffer.from('xyz'), zlib.deflateSync(Buffer.alloc(100))])), /nicht lesbar/);
});

test('Farbskala, PNG und Kacheln', () => {
  assert.equal(colorOf(0), null); assert.equal(colorOf(0.1), null); assert.equal(colorOf(null), null);
  assert.ok(colorOf(0.3)[3] > 0); assert.notDeepEqual(colorOf(1), colorOf(30));
  const png = encodePng(2, 1, Buffer.from([255, 0, 0, 255, 0, 0, 255, 128]));
  assert.equal(png.subarray(1, 4).toString(), 'PNG');
  assert.ok(tileOk(12, 2000, 1400)); assert.ok(!tileOk(13, 0, 0)); assert.ok(!tileOk(7, 200, 1));
  assert.ok(tileOutside(3, 0, 0)); assert.ok(!tileOutside(8, 133, 90));
  const R = decodeRzc(mockRzc()), t = renderTile(R, 9, 267, 181);
  assert.equal(t.subarray(1, 4).toString(), 'PNG');
});
