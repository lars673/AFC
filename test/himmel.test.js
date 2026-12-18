// Nachthimmel in 3D (view3d.js): Sterne stehen am richtigen Ort, gehen mit der Dämmerung auf und haben einen Hauch Farbe.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const ctx = { window: {}, Math, Float32Array, Uint8Array, Uint16Array, Uint32Array, Int16Array, Float64Array, Map, Set, Promise, console, performance: { now: () => 0 } };
vm.runInNewContext(fs.readFileSync(new URL('../view3d.js', import.meta.url), 'utf8'), ctx);
const H = ctx.window.AFC3D.himmel, D = Math.PI / 180;

/** Höhe und Richtung (°) eines Sterns (RA, Dek J2000 in °) aus der Drehmatrix der Szene. */
function altAz(M, ra, de) {
  const e = [Math.cos(de * D) * Math.cos(ra * D), Math.cos(de * D) * Math.sin(ra * D), Math.sin(de * D)];
  const d = [0, 1, 2].map(r => M[r] * e[0] + M[3 + r] * e[1] + M[6 + r] * e[2]);
  return [Math.asin(d[1]) / D, (Math.atan2(d[0], -d[2]) / D + 360) % 360];
}

test('Sterne stehen am echten Ort (Vergleich mit astropy 8.0.3, Interlaken, ohne Refraktion)', () => {
  // Referenz: astropy SkyCoord(ICRS) → AltAz(lat 46.69, lon 7.86, pressure 0), auf 0.001° gerundet
  const REF = [
    ['2026-12-16T20:00:00Z', 'Betelgeuse', 88.7929, 7.4071, 28.418, 111.111],
    ['2026-12-16T20:00:00Z', 'Polarstern', 37.9546, 89.2641, 47.291, 0.219],
    ['2026-12-16T20:00:00Z', 'Sirius', 101.2872, -16.7161, 1.929, 117.126],
    ['2026-12-16T20:00:00Z', 'Kapella', 79.1723, 45.998, 58.477, 73.908],
    ['2027-03-20T22:30:00Z', 'Betelgeuse', 88.7929, 7.4071, 16.051, 263.71],
    ['2027-03-20T22:30:00Z', 'Wega', 279.2347, 38.7837, 12.866, 45.993],
    ['2026-07-01T23:00:00Z', 'Wega', 279.2347, 38.7837, 80.755, 146.142],
    ['2026-07-01T23:00:00Z', 'Sirius', 101.2872, -16.7161, -59.195, 343.552]
  ];
  for (const [t, name, ra, de, alt, az] of REF) {
    const [a, z] = altAz(H.skyMat(Date.parse(t), 46.69, 7.86), ra, de);
    assert.ok(Math.abs(a - alt) < 0.05, `${name} ${t}: Höhe ${a.toFixed(3)} statt ${alt}`);
    const dz = Math.abs(((z - az + 540) % 360) - 180) * Math.cos(alt * D);
    assert.ok(dz < 0.05, `${name} ${t}: Richtung ${z.toFixed(3)} statt ${az}`);
  }
});

test('Mond: Ort vom Berg aus (mit Parallaxe) und beleuchteter Anteil wie astropy 8.0.3', () => {
  // Referenz: astropy get_body('moon', t, Ort) → AltAz (ohne Refraktion); Anteil aus dem Phasenwinkel Sonne–Mond
  const REF = [['2026-12-16T20:30:00Z', 23.704, 238.118, 0.463], ['2026-12-24T22:00:00Z', 54.139, 114.218, 0.988],
    ['2027-01-03T06:00:00Z', 14.585, 153.329, 0.182], ['2027-02-14T15:00:00Z', 51.917, 111.458, 0.534]];
  for (const [t, alt, az, k] of REF) {
    const m = H.moonAt(Date.parse(t), 46.69, 7.86);
    assert.ok(Math.abs(m.alt - alt) < 0.15, `${t}: Höhe ${m.alt.toFixed(3)} statt ${alt}`);
    assert.ok(Math.abs(((m.az - az + 540) % 360) - 180) * Math.cos(alt * D) < 0.15, `${t}: Richtung ${m.az.toFixed(3)} statt ${az}`);
    assert.ok(Math.abs(m.k - k) < 0.01, `${t}: Anteil ${m.k.toFixed(3)} statt ${k}`);
    assert.ok(m.rad > 0.0042 && m.rad < 0.0051, 'Mondradius etwa ein Viertelgrad');
  }
  const full = H.moonAt(Date.parse('2026-12-24T22:00:00Z'), 46.69, 7.86), half = H.moonAt(Date.parse('2026-12-16T20:30:00Z'), 46.69, 7.86);
  assert.ok(full.lum > 0.6 && half.lum < 0.15, 'Halbmond gibt nur rund ein Zehntel des Vollmondlichts');
});

test('Planeten am richtigen Ort (astropy 8.0.3, geozentrisch, Grad)', () => {
  const REF = [['2026-12-16T20:30:00Z', 'Venus', 217.58, -11.721], ['2026-12-16T20:30:00Z', 'Mars', 159.396, 11.663], ['2026-12-16T20:30:00Z', 'Jupiter', 149.144, 13.457],
    ['2026-12-16T20:30:00Z', 'Saturn', 7.964, 0.692], ['2027-06-01T00:00:00Z', 'Merkur', 92.614, 24.846], ['2027-06-01T00:00:00Z', 'Jupiter', 142.741, 15.706]];
  for (const [t, name, ra, de] of REF) {
    const p = H.planetsAt(Date.parse(t)).find(q => q.name === name);
    const pra = (Math.atan2(p.dir[1], p.dir[0]) / D + 360) % 360, pde = Math.asin(p.dir[2]) / D;
    assert.ok(Math.abs(pra - ra) * Math.cos(de * D) < 0.1 && Math.abs(pde - de) < 0.1, `${name} ${t}: ${pra.toFixed(3)} ${pde.toFixed(3)}`);
  }
  const v = H.planetsAt(Date.parse('2026-12-16T20:30:00Z')).find(q => q.name === 'Venus');
  assert.ok(v.mag < -3.5, 'Venus ist das hellste Licht nach dem Mond');
});

test('Mondbild: Maria dunkel, Hochland hell, Tycho leuchtet', () => {
  const t = H.moonTex(128), at = (lat, lon) => { const x = Math.cos(lat * D) * Math.sin(lon * D), y = Math.sin(lat * D); return t[Math.floor((y + 1) / 2 * 128) * 128 + Math.floor((x + 1) / 2 * 128)]; };
  assert.ok(at(32.8, -15.6) < at(-30, 10) - 40, 'Mare Imbrium dunkler als das südliche Hochland');
  assert.ok(at(8.5, 31.4) < at(-30, 10) - 40, 'Mare Tranquillitatis dunkel');
  assert.ok(at(-43.3, -11.4) > 230, 'Tycho hell');
});

test('Die Drehung ist eine reine Drehung (keine Verzerrung)', () => {
  const M = H.skyMat(Date.parse('2026-12-16T21:30:00Z'), 46.7, 7.9);
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) {
    const dot = M[i * 3] * M[j * 3] + M[i * 3 + 1] * M[j * 3 + 1] + M[i * 3 + 2] * M[j * 3 + 2];
    assert.ok(Math.abs(dot - (i === j ? 1 : 0)) < 1e-6);
  }
});

test('Sterne gehen mit der Dämmerung auf: zuerst die hellsten, in voller Bergnacht bis Grösse 6,4', () => {
  assert.ok(H.starLim(5) < -1.5, 'am Tag keine Sterne');
  assert.ok(H.starLim(-3) < 0 && H.starLim(-3) > -1.5, 'kurz nach Sonnenuntergang nur Sirius und Co.');
  assert.ok(Math.abs(H.starLim(-12) - 4.6) < 0.01);
  assert.equal(H.starLim(-30), 6.4);
  for (let e = 0; e > -20; e -= 0.5) assert.ok(H.starLim(e - 0.5) >= H.starLim(e), 'je dunkler, desto mehr Sterne');
});

test('Sternfarben: Beteigeuze rötlich, Rigel bläulich, alle blass', () => {
  const red = H.starRgb(1.5), blue = H.starRgb(-0.03), sun = H.starRgb(0.65);
  assert.ok(red[0] > red[2] + 0.2, 'rot');
  assert.ok(blue[2] >= blue[0], 'blau');
  for (const c of [red, blue, sun]) for (const v of c) assert.ok(v >= 0.42 && v <= 1.0001, 'nur ein Hauch Farbe');
});

test('Sternkatalog: nach Helligkeit sortiert, nur von der Schweiz aus sichtbare Sterne', () => {
  const j = JSON.parse(fs.readFileSync(new URL('../vendor/sterne/sterne.json', import.meta.url), 'utf8'));
  assert.equal(j.s.length, j.n * 4);
  assert.ok(j.n > 3500, 'mehrere tausend Sterne');
  let prev = -Infinity;
  for (let i = 0; i < j.n; i++) {
    const ra = j.s[i * 4], de = j.s[i * 4 + 1], m = j.s[i * 4 + 2];
    assert.ok(ra >= 0 && ra < 36000 && de >= -4400 && de <= 9000 && m <= 650);
    assert.ok(m >= prev); prev = m;
  }
  assert.equal(j.s[2], -144, 'zuerst Sirius');
});
