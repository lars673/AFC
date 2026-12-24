// AFC Go ohne Empfang (lib/go-offline.js): welche Kacheln fürs Gebiet, wie gross, Kasten für Kabel.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tilesFor, estimate, tileXY, tileUrl, dataBox, PLAN } from '../lib/go-offline.js';

test('Gebiet um Interlaken: alle Stufen, grob zuerst, vernünftige Grösse', () => {
  const c = { lat: 46.69, lon: 7.86 }, t = tilesFor(c);
  const z = k => +k.split('/')[0];
  assert.deepEqual([...new Set(t.map(z))], PLAN.map(p => p.z));
  assert.ok(t.every((k, i) => !i || z(t[i - 1]) <= z(k)), 'grob zuerst');
  assert.equal(new Set(t).size, t.length, 'keine Doppelten');
  const { x, y } = tileXY(c.lat, c.lon, 15);
  assert.ok(t.includes(`15/${x}/${y}`), 'feinste Stufe am Punkt');
  const e = estimate(c);
  assert.ok(e.tiles > 500 && e.tiles < 1500, String(e.tiles));
  assert.ok(e.mb >= 10 && e.mb <= 40, e.mb + ' MB');
  assert.equal(tileUrl('12/2138/1446'), 'https://wmts.geo.admin.ch/1.0.0/ch.swisstopo.pixelkarte-grau/default/current/3857/12/2138/1446.jpeg');
});

test('Route dazu: mehr Kacheln entlang der Strecke, Kasten für Kabel um den Startplatz', () => {
  const c = { lat: 46.69, lon: 7.86 };
  const route = [{ lat: 46.62, lon: 8.03 }, { lat: 46.57, lon: 8.2 }];
  assert.ok(tilesFor(c, route).length > tilesFor(c).length);
  const b = dataBox(c, 30);
  assert.ok(b[0] < c.lat && b[2] > c.lat && b[1] < c.lon && b[3] > c.lon);
  assert.ok(Math.abs((b[2] - b[0]) * 111.32 - 60) < 2, 'etwa 60 km hoch');
});
