// Feine Karten der ganzen Schweiz aus ICON-CH1 (rund 1 km, MeteoSchweiz, CC BY 4.0): Bodenwind, Wärmestrom, Schnee und
// die unterste Wolkenschicht für 3D. Für das Berner Oberland kommen dieselben Werte schon aus lib/iconch.js (samt
// Thermiksäulen der Startplätze); dieses Modul liefert sie für alle anderen Regionen in einem Abruf.
//
// Gespeichert wird dicht in Ganzzahlen (Int16, FEHLT = keine Daten), damit 14 Stunden der ganzen Schweiz in rund 25 MB
// passen. Der Server schneidet daraus je Region ein Fenster (ausschnitt).
import { modelGrid, readDicht, latestModelRun } from './msmodel.js';
import { rasterCells, stepsFor, cloudLayer, limiter, SOURCE } from './iconch.js';
import { SCHWEIZ, gitterVon } from './regionen.js';

export const SUB = 4;                         // jede 4. Zelle des Geländerasters (rund 1 km)
export const FEHLT = -32768;
const WOLKEN_TOP = 7000;                      // höhere Schichten braucht die 3D-Ansicht nicht
const VARS = ['U_10M', 'V_10M', 'ASHFL_S'];
const g0 = gitterVon(SCHWEIZ);
export const FEIN_GITTER = Object.freeze({ la0: g0.la0, lo0: g0.lo0, dla: g0.dla * SUB, dlo: g0.dlo * SUB, nx: Math.floor((g0.nx - 1) / SUB) + 1, ny: Math.floor((g0.ny - 1) / SUB) + 1 });

let zellen = null;
/** Welche ICON-Zelle gehört zu welchem Rasterpunkt (einmal je Serverstart). */
async function zuordnung(run) {
  if (zellen) return zellen;
  const g = await modelGrid('ch1', { run }), rc = rasterCells(g.lat, g.lon, g0), F = FEIN_GITTER;
  if (!rc) throw new Error('ICON-CH1: Raster ohne Zellen');
  const dicht = idx => {                      // -> { cells (sortiert), pos: Rasterpunkt -> Stelle in cells oder -1 }
    const cells = Int32Array.from(new Set(idx.filter(c => c >= 0))).sort(), at = new Map();
    cells.forEach((c, i) => at.set(c, i));
    return { cells, pos: Int32Array.from(idx, c => (c >= 0 ? at.get(c) : -1)) };
  };
  const voll = Int32Array.from(rc.map, c => (c >= 0 ? c + rc.lo : -1)), sub = new Int32Array(F.nx * F.ny);
  for (let y = 0; y < F.ny; y++) for (let x = 0; x < F.nx; x++) sub[y * F.nx + x] = voll[y * SUB * g0.nx + x * SUB];
  return (zellen = { ver: g.ver, fein: dicht(sub), voll: dicht(voll) });
}
/** Werte auf die Rasterpunkte legen: gerundet als Int16, FEHLT ohne Zelle oder Wert. */
export function legen(vals, pos, f = x => x) {
  const out = new Int16Array(pos.length);
  for (let i = 0; i < pos.length; i++) { const v = pos[i] >= 0 && vals ? f(vals[pos[i]]) : NaN; out[i] = Number.isFinite(v) ? Math.max(-32767, Math.min(32767, Math.round(v))) : FEHLT; }
  return out;
}

/** Neuesten Lauf holen. alt: letztes Ergebnis (gleicher Lauf -> null). wolken: false lässt die 3D-Wolken weg. */
export async function fetchFein({ now = Date.now(), run = limiter(16), alt = null, wolken = true, log = () => {} } = {}) {
  const want = ref => { const s = stepsFor(ref, now); return [...new Set(s.flatMap(h => (h > 0 ? [h - 1, h] : [h])))].sort((a, b) => a - b); };
  const lr = await latestModelRun('ch1', wolken ? [...VARS, 'SNOWC', 'CLC'] : [...VARS, 'SNOWC'], want, now);
  if (!lr) throw new Error('ICON-CH1: noch kein vollständiger Lauf');
  if (alt && lr.ref <= alt.ref) return null;
  const steps = stepsFor(lr.ref, now), t0 = Date.now(), Z = await zuordnung(run), eins = (v, h) => readDicht(lr.files[v][h], Z.fein.cells, { run, single: true }).then(m => m[0].vals);
  if (!steps.length) throw new Error('ICON-CH1: keine Tagesstunden im Lauf');
  const out = { ref: lr.ref, at: now, source: SOURCE, t: steps.map(h => lr.ref + h * 3600000), u: [], v: [], shf: [], snow: null, cloud: null };
  const H = new Map(), waerme = h => { if (h <= 0) return null; if (!H.has(h)) H.set(h, eins('ASHFL_S', h)); return H.get(h); };
  for (const h of steps) {
    const [U, V, A, B] = await Promise.all([eins('U_10M', h), eins('V_10M', h), waerme(h), waerme(h - 1)]);
    H.delete(h - 2);
    out.u.push(legen(U, Z.fein.pos, x => x * 3.6)); out.v.push(legen(V, Z.fein.pos, x => x * 3.6));
    // Mittel seit Laufbeginn -> Stundenmittel; ICON zählt nach unten positiv, die Karte nach oben
    const s = A ? A.map((a, i) => -(h * a - (h > 1 ? (h - 1) * B[i] : 0))) : null;
    out.shf.push(legen(s, Z.fein.pos));
  }
  const S = (await readDicht(lr.files.SNOWC[steps[0]], Z.voll.cells, { run, single: true }))[0].vals;
  out.snow = Uint8Array.from(Z.voll.pos, p => (p >= 0 && Number.isFinite(S[p]) ? Math.max(0, Math.min(100, Math.round(S[p]))) : 255));
  log(`feine Karten: ${steps.length} Stunden, ${Z.fein.cells.length} Zellen, ${Math.round((Date.now() - t0) / 1000)} s`);
  if (wolken) {
    try { out.cloud = await holeWolken(lr, steps, Z, run); } catch (e) { log('3D-Wolken: ' + e.message); }
    log(`3D-Wolken: ${out.cloud?.t.length ?? 0} Stunden, ${Math.round((Date.now() - t0) / 1000)} s`);
  }
  return out;
}

let schichten = null;                         // Schichthöhen je Zelle (Int16, m), einmal je Serverstart
async function holeWolken(lr, steps, Z, run) {
  const { cells, pos } = Z.fein, n = cells.length;
  if (!schichten) {
    const all = await readDicht(Z.ver, cells, { run }), tief = m => { let x = Infinity; for (const v of m.vals) if (v < x) x = v; return x; };
    let from = 0;
    while (from < all.length - 2 && tief(all[from + 1]) > WOLKEN_TOP) from++;
    schichten = { from, hh: all.slice(from).map(m => Int16Array.from(m.vals, Math.round)) };
  }
  const { from, hh } = schichten, L = hh.length - 1, res = new Array(steps.length), todo = steps.map((h, i) => [h, i]);
  await Promise.all([0, 1, 2, 3].map(async () => {
    for (let j; (j = todo.shift());) {
      const [h, i] = j, C = await readDicht(lr.files.CLC[h], cells, { run, nimm: k => k >= from });
      if (C.length !== L) throw new Error(`${C.length} Schichten statt ${L}`);
      const b = new Float32Array(n).fill(NaN), tp = new Float32Array(n).fill(NaN), cv = new Float32Array(n), hz = new Array(L + 1), cz = new Array(L);
      for (let c = 0; c < n; c++) {
        for (let k = 0; k <= L; k++) hz[k] = hh[k][c];
        for (let k = 0; k < L; k++) cz[k] = C[k].vals[c];
        const w = cloudLayer(hz, cz);
        if (w) { b[c] = w.base; tp[c] = w.top; cv[c] = w.cov; }
      }
      res[i] = { t: lr.ref + h * 3600000, base: legen(b, pos), top: legen(tp, pos), cov: legen(cv, pos) };
    }
  }));
  return { t: res.map(r => r.t), base: res.map(r => r.base), top: res.map(r => r.top), cov: res.map(r => r.cov) };
}

/* ---------------------------------------------------------------- Fenster einer Region */
/** Teil des feinen Rasters, der die Region ganz umschliesst (soweit vorhanden). */
export function feinFenster(r) {
  const x0 = Math.max(0, Math.floor((r.x0 - SCHWEIZ.x0) / SUB)), y0 = Math.max(0, Math.floor((r.y0 - SCHWEIZ.y0) / SUB));
  const x1 = Math.min(FEIN_GITTER.nx - 1, Math.ceil((r.x0 + r.nx - 1 - SCHWEIZ.x0) / SUB)), y1 = Math.min(FEIN_GITTER.ny - 1, Math.ceil((r.y0 + r.ny - 1 - SCHWEIZ.y0) / SUB));
  const G = FEIN_GITTER, rd = v => Math.round(v * 1e6) / 1e6;
  return { x0, y0, grid: { la0: rd(G.la0 + y0 * G.dla), lo0: rd(G.lo0 + x0 * G.dlo), dla: G.dla, dlo: G.dlo, nx: x1 - x0 + 1, ny: y1 - y0 + 1 } };
}
const schneide = (a, f) => { const out = []; for (let y = 0; y < f.grid.ny; y++) { const o = (f.y0 + y) * FEIN_GITTER.nx + f.x0; for (let x = 0; x < f.grid.nx; x++) { const v = a[o + x]; out.push(v === FEHLT ? null : v); } } return out; };
const stunde = (t, ms) => (t ? t.findIndex(x => Math.abs(x - ms) <= 30 * 60000) : -1);

/** Bodenwind (und mit heat der Wärmestrom) einer Stunde, Aufbau wie bisher «fine» im Server. null ohne Daten. */
export function feinWind(F, r, ms, heat = false) {
  const i = stunde(F?.t, ms);
  if (i < 0) return null;
  const f = feinFenster(r);
  return { grid: f.grid, u: schneide(F.u[i], f), v: schneide(F.v[i], f), ...(heat ? { shf: schneide(F.shf[i], f) } : {}), src: 'ICON-CH1' };
}
/** Unterste Wolkenschicht einer Stunde: { t, grid, base, top, cov } oder null. */
export function feinWolken(F, r, ms) {
  const c = F?.cloud, i = stunde(c?.t, ms);
  if (i < 0) return null;
  const f = feinFenster(r);
  return { t: c.t[i], grid: f.grid, base: schneide(c.base[i], f), top: schneide(c.top[i], f), cov: schneide(c.cov[i], f).map(x => x ?? 0) };
}
/** Schneekarte der Region auf dem Geländeraster: 1 Byte je Zelle (0 bis 100 %, 255 = keine Daten). */
export function feinSchnee(F, r) {
  if (!F?.snow) return null;
  const out = Buffer.alloc(r.nx * r.ny);
  for (let y = 0; y < r.ny; y++) { const o = (r.y0 - SCHWEIZ.y0 + y) * SCHWEIZ.nx + r.x0 - SCHWEIZ.x0; out.set(F.snow.subarray(o, o + r.nx), y * r.nx); }
  return out;
}

/* ---------------------------------------------------------------- Speichern */
const b64 = a => Buffer.from(a.buffer, a.byteOffset, a.byteLength).toString('base64');
const i16 = s => { const b = Buffer.from(s, 'base64'), c = new Uint8Array(b.length); c.set(b); return new Int16Array(c.buffer); };
export const packen = F => JSON.stringify({ ...F, gitter: FEIN_GITTER, u: F.u.map(b64), v: F.v.map(b64), shf: F.shf.map(b64), snow: b64(F.snow), cloud: F.cloud && { t: F.cloud.t, base: F.cloud.base.map(b64), top: F.cloud.top.map(b64), cov: F.cloud.cov.map(b64) } });
export function auspacken(txt) {
  const F = JSON.parse(txt);
  if (JSON.stringify(F.gitter) !== JSON.stringify(FEIN_GITTER)) return null;     // Raster geändert: neu holen
  return { ...F, u: F.u.map(i16), v: F.v.map(i16), shf: F.shf.map(i16), snow: new Uint8Array(Buffer.from(F.snow, 'base64')), cloud: F.cloud && { t: F.cloud.t, base: F.cloud.base.map(i16), top: F.cloud.top.map(i16), cov: F.cloud.cov.map(i16) } };
}
