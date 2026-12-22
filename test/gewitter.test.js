// Gewitter jetzt (lib/gewitter.js): Zellen aus dem Radar, Blitze, Zugrichtung, Abstand und Satz für den Piloten.
import test from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import { fromLV95, findCells, trackCells, lightningPoints, mergeStorms, stormNear, stormText, stormLevelNow, decodePng, bearing, LI_BBOX } from '../lib/gewitter.js';
import { toLV95, GRID } from '../lib/radar.js';
import { haversineKm } from '../lib/util.js';

const INT = { lat: 46.6863, lon: 7.8632 };   // Interlaken

test('LV95 hin und zurück auf wenige Meter', () => {
  const c = toLV95(INT.lat, INT.lon), p = fromLV95(c.e, c.n);
  assert.ok(haversineKm(p.lat, p.lon, INT.lat, INT.lon) < 0.01);
});

/** Radarraster mit einer runden Zelle (Kern mm/h) um einen Ort. */
function radarWith(cells) {
  const R = { nx: GRID.nx, ny: GRID.ny, g: new Uint16Array(GRID.nx * GRID.ny) };
  for (const { lat, lon, core, r } of cells) {
    const c = toLV95(lat, lon), cx = (c.e - GRID.e0) / 1000 - 0.5, cy = (GRID.n0 - c.n) / 1000 - 0.5;
    for (let y = Math.floor(cy - r - 1); y <= cy + r + 1; y++) for (let x = Math.floor(cx - r - 1); x <= cx + r + 1; x++) {
      const d = Math.hypot(x - cx, y - cy); if (d > r) continue;
      R.g[y * R.nx + x] = Math.round(core * (1 - 0.7 * d / r) * 100);
    }
  }
  return R;
}

test('Zelle im Radar wird gefunden, mit Mittelpunkt im Kern', () => {
  const R = radarWith([{ lat: 46.60, lon: 7.70, core: 60, r: 4 }, { lat: 46.9, lon: 8.3, core: 6, r: 5 }]);
  const cells = findCells(R, GRID);
  assert.equal(cells.length, 1, 'schwacher Regen (6 mm/h) ist keine Zelle');
  assert.ok(haversineKm(cells[0].lat, cells[0].lon, 46.60, 7.70) < 1.2);
  assert.ok(cells[0].max >= 45 && cells[0].area >= 20);
});

test('Zug: 5 km in 10 Minuten nach Nordosten = 30 km/h Richtung 45°', () => {
  const a = { lat: 46.60, lon: 7.70 }, b = { lat: 46.60 + 5 / 111.2 * Math.SQRT1_2, lon: 7.70 + 5 / (111.2 * Math.cos(46.6 / 57.3)) * Math.SQRT1_2 };
  const [c] = trackCells([{ ...b, r: 3, max: 50 }], [{ ...a, r: 3, max: 50 }], 10);
  assert.ok(Math.abs(c.speed - 30) <= 1, String(c.speed));
  assert.ok(Math.abs(c.toward - 45) <= 2, String(c.toward));
});

test('Blitzbild: Farbe von hellgelb (1) bis dunkelrot (20+)', () => {
  const w = 3, h = 1, rgba = new Uint8Array([254, 249, 189, 255, 0, 0, 0, 0, 177, 1, 38, 255]);
  const p = lightningPoints(rgba, w, h, LI_BBOX);
  assert.equal(p.length, 2);
  assert.equal(p[0].n, 1); assert.ok(p[1].n >= 19);
  assert.ok(p[0].lon < p[1].lon);
});

test('Zelle mit Blitzen ist Gewitter, ohne Blitze und mässig ist Schauer, Blitze ohne Zelle bleiben Gewitter', () => {
  const cells = [{ lat: 46.6, lon: 7.7, r: 3, max: 25 }, { lat: 46.9, lon: 8.3, r: 3, max: 20 }];
  const s = mergeStorms(cells, [{ lat: 46.62, lon: 7.72, n: 4 }, { lat: 47.5, lon: 9.5, n: 2 }]);
  assert.equal(s[0].kind, 'gewitter'); assert.equal(s[0].flashes, 4);
  assert.equal(s[1].kind, 'schauer');
  assert.equal(s.length, 3); assert.equal(s[2].kind, 'gewitter');
});

test('Gewitter 8 km südwestlich, zieht mit 30 km/h nach Nordosten: kommt auf dich zu, in etwa 15 Minuten', () => {
  const sw = { lat: INT.lat - 8 / 111.2 * Math.SQRT1_2, lon: INT.lon - 8 / (111.2 * Math.cos(INT.lat / 57.3)) * Math.SQRT1_2 };
  const n = stormNear([{ ...sw, r: 0, kind: 'gewitter', speed: 30, toward: 45 }], INT.lat, INT.lon);
  assert.ok(Math.abs(n.km - 8) < 0.3);
  assert.ok(Math.abs(n.from - 225) < 2);
  assert.ok(n.approaching); assert.ok(Math.abs(n.eta - 16) <= 1, String(n.eta));
  assert.equal(stormText(n), 'Gewitter 8 km im Südwesten, zieht auf dich zu (in etwa 15 Minuten da)');
  assert.equal(stormLevelNow(n), 'danger');
});

test('Gewitter zieht weg: keine Ankunft, Stufe nach Abstand', () => {
  const e = { lat: INT.lat, lon: INT.lon + 20 / (111.2 * Math.cos(INT.lat / 57.3)) };
  const n = stormNear([{ ...e, r: 2, kind: 'gewitter', speed: 25, toward: 90 }], INT.lat, INT.lon);
  assert.ok(!n.approaching); assert.equal(n.eta, null);
  assert.equal(stormText(n), 'Gewitter 18 km im Osten, zieht nach Osten');
  assert.equal(stormLevelNow(n), 'warn');
  assert.equal(stormNear([{ ...e, r: 2, kind: 'schauer' }], INT.lat, INT.lon), null, 'Schauer zählen nicht');
  assert.ok(Math.abs(bearing(INT, e) - 90) < 1);
});

test('PNG lesen (RGBA mit Filtern)', async () => {
  const w = 2, h = 2, rows = Buffer.from([1, 10, 20, 30, 255, 5, 5, 5, 0, 2, 1, 1, 1, 0, 2, 2, 2, 0]);
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6;
  const chunk = (t, d) => { const b = Buffer.alloc(12 + d.length); b.writeUInt32BE(d.length, 0); b.write(t, 4, 'latin1'); d.copy(b, 8); return b; };
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]);
  const { rgba } = await decodePng(png);
  assert.deepEqual([...rgba.slice(0, 8)], [10, 20, 30, 255, 15, 25, 35, 255]);
  assert.deepEqual([...rgba.slice(8, 16)], [11, 21, 31, 255, 17, 27, 37, 255]);
});
