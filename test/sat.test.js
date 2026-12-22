import test from 'node:test';
import assert from 'node:assert/strict';
import { parseDefaultTime, lastDaylight, clmFor, mapUrl, filmTimes } from '../lib/sat.js';

const grid = { la0: 46.22, lo0: 6.98, dla: 0.00225, dlo: 0.0033, ny: 321, nx: 468 };

test('Satellit: letzte Zeit aus GetCapabilities', () => {
  assert.equal(parseDefaultTime('<Dimension name="time" default="2026-11-27T21:10:00Z" units="ISO8601">…</Dimension>'), Date.UTC(2026, 10, 27, 21, 10));
  assert.equal(parseDefaultTime('<x/>'), null);
});

test('Satellit: nachts das letzte Bild bei Tag, tagsüber das neuste', () => {
  const night = Date.UTC(2026, 10, 27, 21, 10), noon = Date.UTC(2026, 10, 27, 11, 20);
  const t = lastDaylight(night, grid);
  assert.ok(t < night && t > Date.UTC(2026, 10, 27, 11, 30) && t < Date.UTC(2026, 10, 27, 15, 0), new Date(t).toISOString());
  assert.equal(lastDaylight(noon, grid), noon);
  assert.equal(clmFor(Date.UTC(2026, 10, 27, 14, 50), Date.UTC(2026, 10, 27, 21, 0)), Date.UTC(2026, 10, 27, 14, 45));
  assert.equal(clmFor(Date.UTC(2026, 10, 27, 14, 50), Date.UTC(2026, 10, 27, 14, 30)), Date.UTC(2026, 10, 27, 14, 30));
});

test('Satellit: Ausschnitt deckt das Geländeraster genau ab', () => {
  const u = new URL(mapUrl('vis', Date.UTC(2026, 10, 27, 11, 20), grid));
  const [s, w, n, e] = u.searchParams.get('bbox').split(',').map(Number);
  assert.ok(Math.abs(s - (46.22 - 0.001125)) < 1e-4 && Math.abs(e - (6.98 + 467.5 * 0.0033)) < 1e-4);
  assert.equal(u.searchParams.get('layers'), 'mtg_fd:vis06_hrfi');
  assert.equal(u.searchParams.get('width'), '936');
  assert.equal(u.searchParams.get('time'), '2026-11-27T11:20:00Z');
});

test('Satellit: Film der letzten zwei Stunden, nur bei Tag, älteste zuerst', () => {
  const noon = Date.UTC(2026, 10, 27, 12, 0), f = filmTimes(noon, Date.UTC(2026, 10, 27, 12, 0), grid);
  assert.equal(f.length, 13);
  assert.equal(f[0].vis, Date.UTC(2026, 10, 27, 10, 0));
  assert.equal(f.at(-1).vis, noon);
  assert.equal(f[1].clm, Date.UTC(2026, 10, 27, 10, 0));   // 10:10 → Maske 10:00
  // Morgen: vor Sonnenhöhe 12° keine Bilder, der Film wird kürzer
  const early = filmTimes(Date.UTC(2026, 10, 27, 9, 0), Date.UTC(2026, 10, 27, 9, 0), grid);
  assert.ok(early.length < 13 && early.length >= 1, String(early.length));
  assert.equal(early.at(-1).vis, Date.UTC(2026, 10, 27, 9, 0));
});

test('Wolkenbild für die App: ein kleines PNG mit Helligkeit (rot) und Wolkenanteil (grün), gleiche Rechnung wie früher in der App', async () => {
  const { composeClouds, encodePngRgb } = await import('../lib/sat.js');
  const { decodePng } = await import('../lib/gewitter.js');
  const w = 40, h = 20, mk = f => { const rgba = new Uint8Array(w * h * 4); for (let j = 0; j < w * h; j++) rgba.set([...f(j % w, Math.floor(j / w)), 255], j * 4); return { w, h, rgba }; };
  const vis = mk(x => [100 + x, 0, 0]);
  const snow = mk(x => (x < 20 ? [200, 120, 80] : [220, 230, 255]));    // links Schnee (rot-orange), rechts Wolke (weiss-blau)
  const c = composeClouds(vis, snow, null);
  assert.equal(c.rgb[(5 * w + 3) * 3 + 1], 0, 'Schnee ist keine Wolke');
  assert.equal(c.rgb[(5 * w + 3) * 3], 0, 'ohne Wolke keine Helligkeit');
  assert.equal(c.rgb[(5 * w + 30) * 3 + 1], 255, 'Wolke');
  assert.equal(c.rgb[(5 * w + 30) * 3], 130, 'Helligkeit aus dem sichtbaren Bild');
  const png = await encodePngRgb(c.w, c.h, c.rgb), back = await decodePng(png);
  assert.equal(back.w, w); assert.equal(back.h, h);
  for (let j = 0; j < w * h; j++) { assert.equal(back.rgba[j * 4], c.rgb[j * 3]); assert.equal(back.rgba[j * 4 + 1], c.rgb[j * 3 + 1]); }
  const m = composeClouds(vis, null, mk(x => [x < 20 ? 40 : 220, 0, 0]));   // ohne Snow RGB: Wolkenmaske
  assert.equal(m.rgb[(2 * w + 1) * 3 + 1], 0); assert.equal(m.rgb[(2 * w + 25) * 3 + 1], 255);
  assert.throws(() => composeClouds(vis, null, null));
});
