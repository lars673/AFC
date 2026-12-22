// AFC Go: reine Flug-Logik (lib/go.js) – Vario-Farben, Kreisen, Gleitzahl, Gelände, Luftraum, Kabel, Spur.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { appQuelle } from './app-quelle.js';
import { readGrid, elevAt } from '../lib/pano.js';
import { estimateWind } from '../lib/igc.js';
import { demoFlight } from '../lib/go-demo.js';
import {
  varioBin, VARIO_COLORS, turnRate, isCircling, vzFromAlt, bearing, distM, glideNeed, glideCan, glideVerdict,
  terrainBlocked, landingsGlide, airspaceState, cablesAhead, trackSegments, fmtAlt, fmtVz, fmtDur, varioName, varioText
} from '../lib/go.js';

const M_LAT = 111195; // Meter pro Grad Breite (R = 6371 km)
const mLon = lat => M_LAT * Math.cos(lat * Math.PI / 180);
const north = (p, m) => ({ ...p, lat: p.lat + m / M_LAT });
const grid = readGrid(readFileSync(new URL('../lib/terrain-grid.bin', import.meta.url)));
const sites = JSON.parse(readFileSync(new URL('../lib/sites.json', import.meta.url), 'utf8')).sites;
const site = id => sites.find(s => s.id === id);

/** Kreis mit Radius r (m) und Umlaufzeit period (s), 1 Hz, optional vom Wind versetzt (drift m/s nach Osten). */
function circleFixes({ lat0 = 46.65, lon0 = 7.7, r = 40, period = 18, n = 30, drift = 0 } = {}) {
  const out = [];
  for (let i = 0; i < n; i++) {
    const a = 2 * Math.PI * i / period, x = r * Math.sin(a) + drift * i, y = r * Math.cos(a);
    out.push({ t: i * 1000, lat: lat0 + y / M_LAT, lon: lon0 + x / mLon(lat0), alt: 1500, vz: 1, gs: 2 * Math.PI * r / period, trk: null });
  }
  return out;
}
const straightFixes = (n = 30, v = 10) => Array.from({ length: n }, (_, i) => ({ t: i * 1000, lat: 46.65 + v * i / M_LAT, lon: 7.7, alt: 1500, vz: -1, gs: v, trk: 0 }));

test('varioBin: starkes Sinken 0, ruhig 4, starkes Steigen 8, 9 Farben', () => {
  assert.equal(varioBin(-3), 0);
  assert.equal(varioBin(0), 4);
  assert.equal(varioBin(3), 8);
  assert.equal(varioBin(0.5), 5);
  assert.equal(varioBin(-1), 2);
  assert.equal(varioBin(NaN), 4);
  assert.equal(VARIO_COLORS.length, 9);
  for (const c of VARIO_COLORS) assert.match(c, /^#[0-9a-f]{6}$/i);
});

test('isCircling erkennt Kreise, auch vom Wind versetzt, aber keine Gerade', () => {
  assert.equal(isCircling(circleFixes()), true);
  assert.equal(isCircling(circleFixes({ drift: 4 })), true);
  assert.equal(isCircling(straightFixes()), false);
  assert.equal(isCircling([]), false);
  const tr = turnRate(circleFixes());
  assert.ok(Math.abs(Math.abs(tr) - 20) < 2, `Drehrate ${tr}`);
});

test('isCircling: Stillstand am Boden mit GPS-Rauschen ist kein Kreisen', () => {
  const fx = Array.from({ length: 30 }, (_, i) => ({ t: i * 1000, lat: 46.65 + (i % 3) * 2 / M_LAT, lon: 7.7 + ((i * 7) % 5) * 2 / mLon(46.65), alt: 700, vz: 0, gs: 0.4, trk: null }));
  assert.equal(isCircling(fx), false);
});

test('vzFromAlt: 2 m/s gleichmässiges Steigen aus der GPS-Höhe', () => {
  const fx = Array.from({ length: 10 }, (_, i) => ({ t: i * 1000, lat: 46.65, lon: 7.7, alt: 1000 + 2 * i }));
  assert.ok(Math.abs(vzFromAlt(fx) - 2) < 1e-9);
  assert.equal(vzFromAlt(fx.slice(0, 1)), 0);
});

test('bearing und distM: 1 km nach Norden', () => {
  const a = { lat: 46.65, lon: 7.7 }, b = north(a, 1000);
  assert.ok(Math.abs(distM(a, b) - 1000) < 1);
  assert.ok(bearing(a, b) < 0.5 || bearing(a, b) > 359.5);
  assert.ok(Math.abs(bearing(b, a) - 180) < 0.5);
});

test('glideNeed: 5 km und 500 m ergibt 10, zu tief ergibt Unendlich', () => {
  const from = { lat: 46.6, lon: 7.7, alt: 1500 }, to = { ...north(from, 5000), alt: 1000 };
  const g = glideNeed(from, to, 0);
  assert.ok(Math.abs(g.dist - 5000) < 2);
  assert.ok(Math.abs(g.need - 10) < 0.01);
  assert.ok(Math.abs(glideNeed(from, to).need - 5000 / 450) < 0.01);
  assert.equal(glideNeed({ ...from, alt: 1040 }, to).need, Infinity);
});

test('glideCan: Rückenwind hilft, Gegenwind und Seitenwind kosten, Sturm von vorn ergibt 0', () => {
  const perf = { glide: 8, airspeed: 38 }, wind = { speed: 15, dir: 0 };
  assert.equal(glideCan(perf, null, 90), 8);
  assert.equal(glideCan(perf, { speed: 10, dir: null }, 90), 8);
  assert.ok(glideCan(perf, wind, 180) > 8);
  assert.ok(Math.abs(glideCan(perf, wind, 180) - 8 * 53 / 38) < 0.01);
  assert.ok(glideCan(perf, wind, 0) < 8);
  assert.ok(glideCan(perf, wind, 90) < 8 && glideCan(perf, wind, 90) > glideCan(perf, wind, 0));
  assert.equal(glideCan(perf, { speed: 45, dir: 0 }, 0), 0);
});

test('glideVerdict: ok ab 1,25-facher Reserve, knapp ab 1,0, sonst nein', () => {
  assert.equal(glideVerdict(8, 10), 'ok');
  assert.equal(glideVerdict(9.5, 10), 'tight');
  assert.equal(glideVerdict(11, 10), 'no');
  assert.equal(glideVerdict(Infinity, 10), 'no');
  assert.equal(glideVerdict(5, 0), 'no');
});

test('terrainBlocked: Niesen-Rücken im Weg, über dem Thunersee frei, ausserhalb des Rasters unbekannt', () => {
  assert.equal(terrainBlocked(grid, { lat: 46.645, lon: 7.60, alt: 1800 }, { lat: 46.645, lon: 7.70, alt: 750 }), true);
  assert.equal(terrainBlocked(grid, { lat: 46.645, lon: 7.60, alt: 2600 }, { lat: 46.645, lon: 7.70, alt: 750 }, 50, 8), true);
  assert.equal(terrainBlocked(grid, { lat: 46.72, lon: 7.665, alt: 900 }, { lat: 46.69, lon: 7.72, alt: 700 }), false);
  assert.equal(terrainBlocked(grid, { lat: 48.5, lon: 9.0, alt: 1500 }, { lat: 48.55, lon: 9.05, alt: 500 }), null);
});

test('landingsGlide: nach Distanz sortiert, max. 25 km, Gelände macht rot, ohne Raster unbekannt', () => {
  const perf = { glide: 8, airspeed: 38 };
  const list = ['first-grund', 'niesen-land-1', 'niesen-land-2', 'stockhorn-land-1'].map(site);
  const pos = { lat: 46.645, lon: 7.60, alt: 1800 };
  const r = landingsGlide(list, pos, perf, null, grid);
  assert.deepEqual(r.map(x => x.id).includes('first-grund'), false);
  for (let i = 1; i < r.length; i++) assert.ok(r[i].dist >= r[i - 1].dist);
  const l1 = r.find(x => x.id === 'niesen-land-1');
  assert.equal(l1.blocked, true);
  assert.equal(l1.verdict, 'no');
  assert.ok(l1.need > 5 && l1.need < 8, `nötig ${l1.need}`);
  assert.equal(l1.can, 8);
  assert.ok(Number.isFinite(l1.arrive));
  const st = r.find(x => x.id === 'stockhorn-land-1');
  assert.equal(st.blocked, false);
  assert.equal(st.verdict, 'ok');
  const nogrid = landingsGlide(list, pos, perf, null, null);
  assert.equal(nogrid.find(x => x.id === 'niesen-land-1').blocked, null);
  assert.deepEqual(landingsGlide([], pos, perf, null, grid), []);
  const far = landingsGlide(list, { lat: 47.5, lon: 9.0, alt: 1500 }, perf, null, grid);
  assert.deepEqual(far, []);
  const noAlt = landingsGlide(list, { lat: 46.645, lon: 7.60, alt: null }, perf, null, grid);
  assert.ok(noAlt.length > 0 && noAlt.every(x => x.verdict === null));
});

test('airspaceState: im Luftraum mit Abstand zur Obergrenze und zum Rand, darunter, daneben', () => {
  const p = [[46.6, 7.6], [46.6, 7.8], [46.8, 7.8], [46.8, 7.6]], b = [46.6, 7.6, 46.8, 7.8];
  const ctr = { n: 'TEST CTR', c: 'D', k: 'block', lo: { m: 0, ref: 'AGL', text: 'Boden' }, hi: { m: 2000, ref: 'MSL', text: '2000 m ü. M.' }, b, p };
  const tma = { n: 'TEST TMA', c: 'C', k: 'block', lo: { m: 1800, ref: 'MSL', text: '1800 m ü. M.' }, hi: { m: 4000, ref: 'MSL', text: '4000 m ü. M.' }, b, p };
  const s = airspaceState([ctr], { lat: 46.7, lon: 7.7, alt: 1500 }, 600);
  assert.equal(s.inside.length, 1);
  const i = s.inside[0];
  assert.equal(i.name, 'TEST CTR');
  assert.equal(i.cls, 'D');
  assert.equal(i.floor, 600);
  assert.equal(i.ceil, 2000);
  assert.equal(i.toCeil, 500);
  assert.ok(Math.abs(i.edgeM - 0.1 * mLon(46.7)) < 60, `Rand ${i.edgeM}`);
  assert.equal(airspaceState([ctr], { lat: 46.7, lon: 7.7, alt: 2500 }, 600).inside.length, 0);
  const nb = airspaceState([ctr], { lat: 46.81, lon: 7.7, alt: 1500 }, 600);
  assert.equal(nb.inside.length, 0);
  assert.equal(nb.near.length, 1);
  assert.ok(Math.abs(nb.near[0].distM - 0.01 * M_LAT) < 30, `daneben ${nb.near[0].distM}`);
  assert.equal(airspaceState([ctr], { lat: 46.9, lon: 7.7, alt: 1500 }, 600).near.length, 0);
  const under = airspaceState([tma], { lat: 46.7, lon: 7.7, alt: 1500 }, 600);
  assert.equal(under.inside.length, 0);
  assert.equal(under.below.length, 1);
  assert.equal(under.below[0].toFloor, 300);
  assert.deepEqual(airspaceState([], { lat: 46.7, lon: 7.7, alt: 1500 }, 600), { inside: [], below: [], near: [] });
});

test('cablesAhead findet ein Kabel 300 m voraus, nicht hinten und nicht weit darunter', () => {
  const pos = { lat: 46.65, lon: 7.7, alt: 1150 }, y = 46.65 + 300 / M_LAT;
  const cable = { id: 'X1', t: 'Seilbahn', k: 'rope', h: 40, top: 1200, g: [[[y, 7.69], [y, 7.71]]], b: [y, 7.69, y, 7.71] };
  const mast = { id: 'M1', t: 'Mast', k: 'pt', h: 60, top: 1210, g: [[[y, 7.7]]], b: [y, 7.7, y, 7.7] };
  const r = cablesAhead([cable, mast], pos, 0, 10);
  assert.equal(r.length, 1);
  assert.equal(r[0].name, 'Seilbahn');
  assert.ok(Math.abs(r[0].distM - 300) <= 20, `voraus ${r[0].distM}`);
  assert.deepEqual(cablesAhead([cable], pos, 180, 10), []);
  assert.deepEqual(cablesAhead([cable], { ...pos, alt: 2000 }, 0, 10), []);
  assert.deepEqual(cablesAhead([], pos, 0, 10), []);
});

test('cablesAhead: keine Warnung hoch über einer langen Leitung, deren höchster Punkt anderswo liegt', () => {
  // echte BAZL-Leitung TL25005000: 49 km lang, höchster Punkt 2449 m ü. M., höchstens 342 m über Grund
  const y = 46.65 + 300 / M_LAT;
  const line = { id: 'L1', t: 'Stromleitung', k: 'wire', h: 342, top: 2449, g: [[[y, 7.69], [y, 7.71]]], b: [y, 7.69, y, 7.71] };
  const ground = () => 700;
  const high = { lat: 46.65, lon: 7.7, alt: 1998, vz: -2.5 };
  assert.deepEqual(cablesAhead([line], high, 0, 15, { ground }), [], '1300 m über Grund ist weit über jeder Stelle der Leitung');
  const low = { ...high, alt: 1100 };
  assert.equal(cablesAhead([line], low, 0, 15, { ground }).length, 1, '400 m über Grund: die Leitung kann bis 342 m hoch sein, Reserve 100 m');
  assert.equal(cablesAhead([line], high, 0, 15, { ground: () => null }).length, 1, 'ohne Gelände zählt nur die Höhe ü. M.');
  const ridge = (lat) => (lat > y + 20 / M_LAT ? 1700 : 700);   // steiler Hang direkt neben der Leitung: das Raster kann die Masthöhe verfehlen
  assert.equal(cablesAhead([line], high, 0, 15, { ground: ridge }).length, 1, 'das höchste Gelände rund um die engste Stelle zählt');
  assert.equal(cablesAhead([line], high, 0, 15).length, 1);
});

test('trackSegments gruppiert gleiche Farben und verbindet die Stücke', () => {
  const fx = [0, 0, 0, 1.5, 1.5, -2].map((vz, i) => ({ t: i * 1000, lat: 46.65 + i * 1e-4, lon: 7.7, alt: 1000, vz }));
  const seg = trackSegments(fx);
  assert.deepEqual(seg.map(s => s.bin), [4, 6]);
  assert.equal(seg[0].pts.length, 4);
  assert.deepEqual(seg[0].pts[3], seg[1].pts[0]);
  assert.deepEqual(seg[1].pts.at(-1), [fx[5].lat, fx[5].lon]);
  assert.deepEqual(trackSegments([]), []);
});

test('Zahlenformat für die Flugkarte', () => {
  assert.equal(fmtAlt(1234.4), '1234'); // wie überall in AFC ohne Tausender-Zeichen
  assert.equal(fmtAlt(null), '–');
  assert.equal(fmtVz(1.24), '+1,2');   // Komma wie bei den Live-Piloten
  assert.equal(fmtVz(-0.86), '−0,9');
  assert.equal(fmtVz(0.04), '0,0');
  assert.equal(fmtDur(65 * 60000), '1:05');
  assert.equal(fmtDur(0), '0:00');
});

test('Reiter «AFC Go» ersetzt «Flugtag», alter Reiter und alte Links führen zu AFC Go, Hinweis wörtlich', () => {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const app = appQuelle();
  // bis AFC Go für alle frei ist, steht im HTML «Flugtag»; goTab() macht daraus «AFC Go» für Admins, die iPhone-App und mit AFC_GO=1 für alle
  assert.match(html, /data-tab="go"[^>]*>.*<span>Flugtag<\/span>/);
  assert.match(app, /true: '<svg[^']*<span>AFC Go<\/span>'/);
  assert.match(app, /const goOn = \(\) => !!goPlugin\(\) \|\| !!ME\.go \|\| isAdminMe\(\);/);
  assert.doesNotMatch(html, /data-tab="day"/);
  assert.match(html, /<section id="v-go" class="view"/);
  assert.match(app, /store\.get\('tab'\) === 'day' \? 'go'/);
  assert.match(app, /q\.get\('tab'\) === 'day' \? 'go'/);
  // Wortlaut aus dem AGB-Faden, darf nur zusammen mit den Nutzungsbedingungen geändert werden (dann GO_OK_VER erhöhen)
  assert.ok(app.includes('AFC Go ist kein Fluginstrument'));
  assert.ok(app.includes('Position, Lufträume, Kabel und Gleitzahl können ungenau oder veraltet sein. Verbindlich sind die amtlichen Karten. Du bist im Flug allein verantwortlich: Schau nach draussen, nicht aufs Handy. Deine Live-Position sehen nur die Gruppen, die du auswählst.'));
  assert.match(app, />Verstanden</);
  assert.match(app, /href="\/nutzung"[^>]*>Nutzungsbedingungen</);
  // die Flugkarte lädt erst beim Öffnen
  assert.doesNotMatch(html, /src="\/go\.js"|href="\/go\.css"/);
  assert.match(app, /import\('\/go\.js'\)/);
});

test('demoFlight: vom Startplatz zum Landeplatz, immer über dem Gelände, mit Kreisen, 1 Hz, gleich bei gleichem Samen', () => {
  for (const [s, l] of [['niederhorn-2', 'niederhorn-land-2'], ['niesen', 'niesen-land-1'], ['first', 'first-grund']]) {
    const S = site(s), Lp = site(l), fx = demoFlight(grid, S, Lp, 7);
    assert.ok(fx.length > 600 && fx.length < 3600, `${s}: ${fx.length} s`);
    assert.ok(distM(fx[0], S) < 30, `${s}: Start ${Math.round(distM(fx[0], S))} m daneben`);
    assert.ok(distM(fx.at(-1), Lp) < 60, `${s}: Landung ${Math.round(distM(fx.at(-1), Lp))} m daneben`);
    for (let i = 1; i < fx.length; i++) assert.equal(fx[i].t - fx[i - 1].t, 1000);
    for (let i = 30; i < fx.length - 60; i++) {
      const agl = fx[i].alt - elevAt(grid, fx[i].lat, fx[i].lon);
      assert.ok(agl >= 20, `${s} nach ${i} s: nur ${Math.round(agl)} m über Grund`);
    }
    let circ = false;
    for (let i = 30; i < fx.length && !circ; i += 5) circ = isCircling(fx.slice(0, i + 1));
    assert.ok(circ, `${s}: keine Kreise`);
    for (const f of fx) assert.ok(Number.isFinite(f.vz) && Number.isFinite(f.gs) && Number.isFinite(f.trk) && Number.isFinite(f.alt));
    assert.deepEqual(demoFlight(grid, S, Lp, 7), fx);
  }
});

test('demoFlight: Wind aus den Kreisen stimmt mit dem Demo-Wind überein', () => {
  const fx = demoFlight(grid, site('niederhorn-2'), site('niederhorn-land-2'), 3, { wind: { speed: 12, dir: 250 } });
  const w = estimateWind(fx);
  assert.ok(w, 'Wind erkannt');
  assert.ok(Math.abs(w.speed - 12) <= 4, `Wind ${w.speed} km/h`);
  assert.ok(Math.abs(((w.dir - 250 + 540) % 360) - 180) <= 25, `Richtung ${w.dir}`);
});

test('Variometer: der Pilot sieht immer, woher die Daten kommen', () => {
  const v = o => varioText({ state: 'connected', name: 'XCTracer', reading: true, gps: true, alt: 1500, vz: 1, ...o });
  assert.equal(varioText(null).text, '');
  assert.equal(varioText({ state: 'idle', name: null }).cls, '', 'ohne Variometer keine Warnung');
  assert.match(v({}).text, /^GPS, Höhe und Steigen/);
  assert.match(v({ gps: false }).text, /kein GPS, die Position kommt vom iPhone/);
  assert.match(v({ alt: null, vz: null }).text, /Steigen vom iPhone/);
  assert.equal(v({ reading: false }).cls, 'warn');
  assert.match(v({ reading: false, unreadable: true }).text, /XCTRC, LK8EX1 oder LXWP0/);
  assert.match(v({ state: 'connecting', reading: false }).text, /Daten des iPhones/);
  assert.equal(v({ state: 'off' }).cls, 'warn');
  assert.equal(v({ state: 'denied' }).settings, true);
  for (const n of ['XCTracer Maxx II', 'UltraBip-12', 'Flymaster GPS LS', 'BlueFlyVario']) assert.ok(varioName(n), n);
  for (const n of ['AirPods', 'JBL Go 3', '', null]) assert.ok(!varioName(n), String(n));
});

test('Variometer: Web-App und iPhone-App benutzen dieselben Namen', () => {
  const swift = readFileSync(new URL('../app-ios/ios/App/App/AFCGoPlugin.swift', import.meta.url), 'utf8');
  const go = readFileSync(new URL('../go.js', import.meta.url), 'utf8');
  for (const m of ['varioStatus', 'varioScan', 'varioScanStop', 'varioConnect', 'varioForget']) {
    assert.ok(swift.includes(`name: "${m}"`) && swift.includes(`@objc func ${m}(`), m);
    assert.ok(go.includes(m), m);
  }
  const plist = readFileSync(new URL('../app-ios/ios/App/App/Info.plist', import.meta.url), 'utf8');
  assert.match(plist, /NSBluetoothAlwaysUsageDescription/);
  assert.match(plist, /bluetooth-central/);
});
