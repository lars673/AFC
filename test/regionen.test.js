// Regionen der Schweiz, nationales Wind- und Feinraster, Vergleich der Wetterquellen: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
const ROOT = path.resolve(import.meta.dirname, '..');
import { REGIONEN, SCHWEIZ, GITTER, gitterVon, regionById, regionVon, zuschneiden, windAusschnitt } from '../lib/regionen.js';
import { RASTER, aufHoehe, ergaenzen, uebernehmen, hoehenStunden, zusammensetzen, rasterPunkte } from '../lib/mswind.js';
import { GRID, windSlice, thermalSlice } from '../lib/windgrid.js';
import { FEIN_GITTER, FEHLT, SUB, legen, feinWind, feinSchnee, feinWolken, packen, auspacken } from '../lib/feinfeld.js';
import { waehleRaw, vergleicheScores, gleicheStunden, MS_FRISCH } from '../lib/quelle.js';

const H = 3600000;
const SITES = JSON.parse(fs.readFileSync(path.join(ROOT, 'lib/sites.json'), 'utf8'));
const alleSites = Array.isArray(SITES) ? SITES : SITES.sites || Object.values(SITES).flat();

test('Regionen decken die ganze Schweiz ab und das Berner Oberland bleibt das bisherige Raster', () => {
  assert.deepEqual(gitterVon(regionById('be')), { ...GITTER, ny: 321, nx: 468 });
  const orte = { Genf: [46.20, 6.14], Basel: [47.55, 7.59], Schaffhausen: [47.70, 8.63], Chiasso: [45.84, 9.03], 'Val Müstair': [46.60, 10.45], Zermatt: [46.02, 7.75], Samnaun: [46.95, 10.37], StGallen: [47.42, 9.37], Verbier: [46.10, 7.22], Fiesch: [46.41, 8.13] };
  for (const [n, [la, lo]] of Object.entries(orte)) assert.ok(regionVon(la, lo), n);
  assert.equal(regionVon(46.686, 7.863), 'be');
  assert.equal(regionVon(46.10, 7.22), 'vs');
  assert.equal(regionVon(46.17, 8.80), 'ti');
  assert.equal(regionVon(48.5, 9), null);
  assert.equal(regionVon(NaN, 9), null);
  for (const r of REGIONEN) assert.ok(r.nx * r.ny < 1.35 * 321 * 468, `${r.id} ist zu gross für das Handy`);
});
test('Alle Startplätze mit Score liegen weiter in der Region Berner Oberland', () => {
  assert.ok(alleSites.length > 40);
  for (const s of alleSites) if (Number.isFinite(s.lat)) assert.equal(regionVon(s.lat, s.lon), 'be', s.name);
});
test('Raster: jede Region lässt sich aus der ganzen Schweiz schneiden, Werte am richtigen Ort', () => {
  const buf = fs.readFileSync(path.join(ROOT, 'lib/terrain-grid.bin')), lies = b => { const n = b.readUInt32LE(0), g = JSON.parse(b.toString('utf8', 4, 4 + n)); return { g, o: 4 + n + (4 + n) % 2 }; };
  const all = lies(buf);
  for (const r of REGIONEN) {
    const c = zuschneiden(buf, r, [2, 1, 1, 1]), k = lies(c);
    assert.equal(c.length, k.o + r.nx * r.ny * 5);
    for (const [y, x] of [[0, 0], [r.ny - 1, r.nx - 1], [100, 200]]) {
      const Y = r.y0 - SCHWEIZ.y0 + y, X = r.x0 - SCHWEIZ.x0 + x;
      assert.equal(c.readInt16LE(k.o + 2 * (y * r.nx + x)), buf.readInt16LE(all.o + 2 * (Y * all.g.nx + X)), r.id);
    }
  }
  assert.throws(() => zuschneiden(buf, { id: 'x', x0: SCHWEIZ.x0 - 5, y0: SCHWEIZ.y0, nx: 10, ny: 10 }, [2, 1, 1, 1]));
});

/** Kleines, vollständiges Windraster: Wert = Nummer des Punkts, damit ein Versatz auffällt. */
function raster(t, f = (h, i) => i) {
  const n = RASTER.nx * RASTER.ny, feld = () => t.map((_, h) => Array.from({ length: n }, (_, i) => f(h, i)));
  return { fetchedAt: 0, grid: { ...RASTER }, t, levels: { '10m': { u: feld(), v: feld() }, 800: { u: feld(), v: feld() }, 700: { u: feld(), v: feld() } }, thermal: { sun: feld(), low: feld(), rain: feld(), top: feld(), wstar: feld() }, boden: { elev: [], t2: feld(), rh: feld() } };
}
test('Windkarte: Ausschnitt je Region umschliesst das Fenster und stimmt mit dem Raster überein', () => {
  const wg = raster([0]);
  for (const r of REGIONEN) {
    const s = windSlice(wg, 0, '10m', r), f = gitterVon(r), g = s.grid;
    assert.ok(g.la0 <= f.la0 + 1e-6 && g.lo0 <= f.lo0 + 1e-6, r.id);
    assert.ok(g.la0 + (g.ny - 1) * g.dla >= f.la0 + (f.ny - 1) * f.dla - 1e-6 && g.lo0 + (g.nx - 1) * g.dlo >= f.lo0 + (f.nx - 1) * f.dlo - 1e-6, r.id);
    const y0 = Math.round((g.la0 - RASTER.la0) / RASTER.dla), x0 = Math.round((g.lo0 - RASTER.lo0) / RASTER.dlo);
    assert.equal(s.u[g.nx + 1], (y0 + 1) * RASTER.nx + x0 + 1, r.id);
    assert.equal(s.u.length, g.nx * g.ny);
    assert.ok(thermalSlice(wg, 0, r), r.id);
  }
  // Berner Oberland: gleicher Ursprung wie bisher, im Osten eine Spalte mehr (das Gelände reicht 100 m weiter als die alte Windkarte)
  const be = windAusschnitt(RASTER, regionById('be'));
  assert.deepEqual([be.nx, be.ny], [GRID.nx + 1, GRID.ny]);
});
test('Reserve von Open-Meteo deckt nur das Berner Oberland: andere Regionen zeigen eine Lücke statt falscher Werte', () => {
  const n = GRID.nx * GRID.ny, wg = { fetchedAt: 0, grid: GRID, t: [0], levels: { '10m': { u: [new Array(n).fill(1)], v: [new Array(n).fill(1)] } }, thermal: null };
  assert.ok(windSlice(wg, 0, '10m', regionById('be')));
  assert.equal(windSlice(wg, 0, '10m', regionById('gr')), null);
});
test('Höhenwerte: zwischen Schichten linear, unter dem Boden unterste Schicht, darüber nichts', () => {
  const col = [{ z: 1000, v: 0 }, { z: 2000, v: 10 }];
  assert.equal(aufHoehe(col, 1500), 5);
  assert.equal(aufHoehe(col, 500), 0);
  assert.equal(aufHoehe(col, 800, 0.0065).toFixed(2), '1.30');
  assert.equal(aufHoehe(col, 2500), null);
  assert.equal(aufHoehe([], 1500), null);
});
test('Höhenwerte: ergänzt wird nur über höchstens 3 Stunden, nie über den Rand hinaus', () => {
  const w = x => ({ u: [[x]], v: [[x]], t: [[x]] }), t = Array.from({ length: 12 }, (_, i) => i * H);
  const e = ergaenzen(new Map([[H, w(0)], [4 * H, w(3)], [9 * H, w(9)]]), t);
  assert.deepEqual([e.get(2 * H).u[0][0], e.get(3 * H).u[0][0]], [1, 2]);
  assert.equal(e.get(6 * H), undefined);
  assert.equal(e.get(0), undefined);
  assert.equal(e.get(10 * H), undefined);
});
test('Höhenwerte: am Tag jede Stunde, ab Tag 3 alle 3 Stunden, Lücken nie grösser als 3 Stunden', () => {
  const now = Date.UTC(2026, 11, 22, 9), s = hoehenStunden(120, now)(Date.UTC(2026, 11, 22, 6));
  for (let i = 1; i < s.length; i++) assert.ok(s[i] - s[i - 1] <= 3, `${s[i - 1]} -> ${s[i]}`);
  assert.equal(s.at(-1), 120);
  assert.ok(s.length < 80);
});
test('Neuer Lauf: frühere Stunden von heute bleiben, neue Werte werden nie überschrieben', () => {
  const alt = raster([0, H]), neu = raster([0, H], h => (h === 0 ? null : 7));
  uebernehmen(neu, alt);
  assert.equal(neu.levels['10m'].u[0][5], 5);
  assert.equal(neu.levels['10m'].u[1][5], 7);
  assert.equal(neu.boden.t2[0][5], 5);
  const fremd = raster([0], () => null); fremd.grid = { ...fremd.grid, nx: 3 };
  assert.equal(uebernehmen(fremd, alt).levels['10m'].u[0][5], null);
});
test('Windraster zusammensetzen: fehlende Punkte bleiben leer und werden nicht erfunden', () => {
  const g = { ...RASTER, nx: 2, ny: 1 }, pts = rasterPunkte(g), now = Date.UTC(2026, 11, 22, 0);
  const s = { t: [now], elevation: 600, wind_speed_10m: [10], wind_direction_10m: [270], temperature_2m: [5], relative_humidity_2m: [80], cloud_cover_low: [0], precipitation: [0], shortwave_radiation: [0] };
  const wg = zusammensetzen(g, pts, { ch1: null, ch2: { ref: now, byId: { [pts[0].id]: s } }, hoehe: { ref: now, byT: new Map() } }, now);
  assert.equal(wg.levels['10m'].u[0][0], 10);
  assert.equal(wg.levels['10m'].u[0][1], null);
  assert.equal(wg.levels['800'].u[0][0], null);
});

test('Feine Felder: Ausschnitt, Lücken und Speichern', () => {
  const n = FEIN_GITTER.nx * FEIN_GITTER.ny, pos = Int32Array.from({ length: n }, (_, i) => i), vals = Array.from({ length: n }, (_, i) => i % 1000);
  const a = legen(vals, pos), leer = legen(null, pos), snow = new Uint8Array(SCHWEIZ.nx * SCHWEIZ.ny).fill(255);
  const r = regionById('gr'); snow[(r.y0 - SCHWEIZ.y0) * SCHWEIZ.nx + r.x0 - SCHWEIZ.x0] = 42;
  const F = { run: 0, t: [H], u: [a], v: [a], shf: [leer], snow, cloud: { t: [H], base: [a], top: [a], cov: [leer] } };
  assert.equal(leer[0], FEHLT);
  for (const X of [F, auspacken(packen(F))]) {
    const w = feinWind(X, r, H, true), s = feinSchnee(X, r), c = feinWolken(X, r, H);
    assert.equal(w.u.length, w.grid.nx * w.grid.ny);
    assert.ok(Math.abs(w.grid.la0 - gitterVon(r).la0) <= SUB * GITTER.dla);
    assert.equal(w.shf[0], null);
    assert.equal(s.length, r.nx * r.ny); assert.equal(s[0], 42); assert.equal(s[1], 255);
    assert.equal(c.cov[0], 0);
    assert.equal(feinWind(X, r, 5 * H), null);
  }
  assert.equal(auspacken(JSON.stringify({ gitter: { nx: 1 } })), null);
});

test('Quelle für den Score: Open-Meteo bleibt Standard, MeteoSchweiz nur auf Wunsch und nur frisch', () => {
  const now = 100 * H, om = { fetchedAt: now - H, areas: { a: { ecmwf: { t: [0, H], wind_gusts_10m: [1, 2] } } } }, ms = { fetchedAt: now, ms: { ch1: now - 5 * H, ch2: now - 8 * H }, areas: { a: { sea: { t: [H, 2 * H] }, ecmwf: null } } };
  assert.equal(waehleRaw({ om, ms, now }), om);
  assert.equal(waehleRaw({ om: null, ms, now }), null);
  const w = waehleRaw({ om, ms, modus: 'ms', now });
  assert.deepEqual(w.areas.a.ecmwf.wind_gusts_10m, [2, null]);
  assert.equal(ms.areas.a.ecmwf, null);
  assert.equal(waehleRaw({ om: null, ms, modus: 'ms', now }), ms);
  const altMs = { ...ms, ms: { ch1: now - MS_FRISCH - 1, ch2: null } };   // eben abgerufen, aber alter Lauf
  assert.equal(waehleRaw({ om, ms: altMs, modus: 'ms', now }), om);
  assert.equal(waehleRaw({ om: null, ms: altMs, modus: 'ms', now }).fetchedAt, now - MS_FRISCH - 1);
  assert.equal(gleicheStunden(null, [1]), null);
});
test('Vergleich der Quellen: ein einziger zusätzlicher gefährlicher Fall verhindert das Umstellen', () => {
  const tag = i => new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10), schlecht = { truth: 'schlecht', why: ['Föhn gemessen'] }, gut = { truth: 'gut', why: [] };
  const ok = Array.from({ length: 14 }, (_, i) => ({ date: tag(i), area: 'x', kind: 'morgen', om: 85, ms: 82, station: gut }));
  assert.equal(vergleicheScores(ok.slice(1)).verdict, 'sammelt');
  assert.equal(vergleicheScores(ok).verdict, 'bereit');
  const v = vergleicheScores([...ok, { date: tag(2), area: 'y', kind: 'morgen', om: 60, ms: 81, station: schlecht }]);
  assert.equal(v.verdict, 'nein');
  assert.equal(v.neuGefaehrlich.length, 1);
  const w = vergleicheScores([...ok, { date: tag(2), area: 'y', kind: 'morgen', om: 90, ms: 40, station: schlecht }, { date: tag(3), area: 'y', kind: 'morgen', om: 90, ms: null, station: schlecht }]);
  assert.equal(w.verdict, 'bereit'); assert.equal(w.entschaerft, 1); assert.equal(w.n, 15);
});
