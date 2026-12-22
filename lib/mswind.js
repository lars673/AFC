// Windkarte und Thermikwerte der ganzen Schweiz direkt von MeteoSchweiz (ICON-CH1 und CH2, CC BY 4.0) statt über
// Open-Meteo. Gleicher Aufbau wie fetchWindGrid() in lib/windgrid.js, nur auf einem Raster über die ganze Schweiz.
//
// Boden (Wind, Sonne, tiefe Wolken, Regen, Temperatur): CH1 bis 33 h, danach CH2. Höhe (Wind auf 2000 und 3000 m,
// Temperaturprofil): CH2, jede zweite Modellschicht (im Mittel rund 400 m Abstand) genügt für ein 9-km-Raster. Ab dem
// dritten Tag und nachts wird die Höhe nur alle 2 bis 3 Stunden gelesen und dazwischen linear ergänzt.
import { fetchSurface, modelGrid, chooseCells, clusters, readFile, latestModelRun, latestRef, mergeSeries, rhFromQv, MODELS } from './msmodel.js';
import { limiter } from './iconch.js';
import { thermalFieldsFrom } from './windgrid.js';
import { isNum, toVector, fromVector, zurichParts } from './util.js';
import { SCHWEIZ, gitterVon, WINDGITTER } from './regionen.js';

const SFC = ['U_10M', 'V_10M', 'T_2M', 'TD_2M', 'CLCL', 'TOT_PREC', 'ASWDIR_S', 'ASWDIFD_S'];
export const HOEHEN = { 800: 2000, 700: 3000 };            // Windkarte «ca. 2000 m» und «ca. 3000 m»
const T_HOEHEN = [1460, 1950, 3010, 4200];                 // Stützpunkte des Temperaturprofils (m ü. M.)
/* Höhenprofile der Wetterzonen (13.4): dieselben Druckflächen wie bei Open-Meteo, gelesen auf ihrer Höhe in der
   Standardatmosphäre. lib/plan.js rechnet ohnehin über die Höhe, darum genügt das. */
export const PROFIL = { 950: 540, 925: 762, 900: 988, 850: 1457, 800: 1949, 700: 3012, 600: 4206 }, PROFIL_RH = [900, 850, 800, 700];
const TOP_Z = 4600;                                        // darüber braucht es keine Schichten

/** Raster über die ganze Schweiz auf dem Gitter der bisherigen Windkarte (WINDGITTER), umschliesst alle Fenster. */
export const RASTER = (() => {
  const g = gitterVon(SCHWEIZ), W = WINDGITTER;
  const y0 = Math.floor((g.la0 - W.la0) / W.dla), x0 = Math.floor((g.lo0 - W.lo0) / W.dlo);
  const y1 = Math.ceil((g.la0 + (g.ny - 1) * g.dla - W.la0) / W.dla), x1 = Math.ceil((g.lo0 + (g.nx - 1) * g.dlo - W.lo0) / W.dlo);
  const r = v => Math.round(v * 1e4) / 1e4;
  return Object.freeze({ la0: r(W.la0 + y0 * W.dla), lo0: r(W.lo0 + x0 * W.dlo), dla: W.dla, dlo: W.dlo, ny: y1 - y0 + 1, nx: x1 - x0 + 1 });
})();
export const rasterPunkte = (g = RASTER) => Array.from({ length: g.ny * g.nx }, (_, i) => ({ id: 'r' + i, lat: +(g.la0 + Math.floor(i / g.nx) * g.dla).toFixed(4), lon: +(g.lo0 + (i % g.nx) * g.dlo).toFixed(4) }));

/** Wert auf Höhe z aus einer Säule [{z, v}] von unten nach oben. Unter dem Modellboden gilt die unterste Schicht (plus lapse je m), darüber null. */
export function aufHoehe(col, z, lapse = 0) {
  if (!col.length) return null;
  if (z <= col[0].z) return col[0].v + lapse * (col[0].z - z);
  for (let k = 1; k < col.length; k++) if (col[k].z >= z) { const a = col[k - 1], b = col[k]; return a.v + (b.v - a.v) * (z - a.z) / (b.z - a.z); }
  return null;
}

/** Stunden für die Höhenwerte (Zürcher Zeit): die ersten zwei Tage 5 bis 22 Uhr stündlich, dazu 1 und 3 Uhr; danach alle 3 Stunden. */
export function hoehenStunden(maxStep, now) {
  return ref => Array.from({ length: maxStep + 1 }, (_, h) => h).filter(h => {
    const t = ref + h * 3600000, zh = zurichParts(t).hour;
    if (t < now - 6 * 3600000) return false;
    return h === maxStep || (t < now + 48 * 3600000 ? (zh >= 5 && zh <= 22) || zh === 1 || zh === 3 : zh % 3 === 0);
  });
}

/**
 * Wind und Temperatur auf festen Höhen für viele Punkte, Stunde für Stunde (so bleibt der Speicher klein).
 * profil: Kennungen von Punkten, die ein ganzes Höhenprofil samt Feuchte bekommen. -> { ref, byT: Map(ms -> { u, v, t, p? }) }
 */
export async function fetchHoehen(points, { now = Date.now(), run = limiter(16), hours = null, log = () => {}, model = 'ch2', profil = [] } = {}) {
  const g = await modelGrid(model, { run }), pick = chooseCells(g, points, MODELS[model].radiusKm);
  const cells = Object.values(pick).map(x => x.cell), blocks = clusters(cells).map(([lo, hi]) => [lo, hi, cells.filter(c => c >= lo && c <= hi)]);
  const hhl = await readFile(g.ver, blocks, { run }), L = hhl.length - 1;
  let from = 0;
  while (from < L - 1 && Math.min(...cells.map(c => hhl[from + 1].vals.get(c))) > TOP_Z) from++;
  const nimm = k => k >= from && k < L && ((L - 1 - k) % 2 === 0 || k === from);   // von unten jede zweite Schicht, dazu die oberste
  const lay = Array.from({ length: L }, (_, k) => k).filter(nimm);
  const r0 = await latestModelRun(model, ['U', 'V', 'T'], hours || hoehenStunden(MODELS[model].maxStep, now), now);
  if (!r0) throw new Error(`${MODELS[model].name}: kein vollständiger Lauf (Höhenwind)`);
  const byT = new Map(), t0 = Date.now(), todo = [...r0.steps], zs = Object.values(HOEHEN), r1 = x => (isNum(x) ? Math.round(x * 10) / 10 : null);
  const pPkt = points.filter(p => profil.includes(p.id) && pick[p.id]), pz = Object.values(PROFIL), rhz = PROFIL_RH.map(l => [PROFIL[l], l]);
  const pBlocks = clusters(pPkt.map(p => pick[p.id].cell)).map(([lo, hi]) => [lo, hi, pPkt.map(p => pick[p.id].cell).filter(c => c >= lo && c <= hi)]);
  const qvRun = pPkt.length ? await latestModelRun(model, ['QV'], () => r0.steps, now) : null, qv = qvRun?.ref === r0.ref ? qvRun.files.QV : {};
  const mitte = new Map(cells.map(c => [c, lay.map(k => (hhl[k].vals.get(c) + hhl[k + 1].vals.get(c)) / 2)]));
  await Promise.all([0, 1, 2].map(async () => {
    for (let h; (h = todo.shift()) !== undefined;) {
      const [U, V, T, Q] = await Promise.all([...['U', 'V', 'T'].map(v => readFile(r0.files[v][h], blocks, { run, nimm })), qv[h] ? readFile(qv[h], pBlocks, { run, nimm }) : []]);
      if ([U, V, T].some(a => a.length !== lay.length)) throw new Error(`Höhenwind: ${U.length} Schichten statt ${lay.length}`);
      const row = { u: zs.map(() => []), v: zs.map(() => []), t: T_HOEHEN.map(() => []) };
      for (const p of points) {
        const c = pick[p.id]?.cell, z = mitte.get(c);
        const col = A => (z ? A.map((l, i) => ({ z: z[i], v: l.vals.get(c) })).filter(x => isNum(x.v)).reverse() : []);
        const cu = col(U), cv = col(V), ct = col(T);
        zs.forEach((zz, i) => { const u = aufHoehe(cu, zz), v = aufHoehe(cv, zz); row.u[i].push(isNum(u) ? r1(u * 3.6) : null); row.v[i].push(isNum(v) ? r1(v * 3.6) : null); });
        T_HOEHEN.forEach((zz, i) => { const t = aufHoehe(ct, zz, 0.0065); row.t[i].push(isNum(t) ? r1(t - 273.15) : null); });
      }
      if (pPkt.length) {
        row.p = {};
        for (const p of pPkt) {
          const c = pick[p.id].cell, z = mitte.get(c), col = A => A.map((l, i) => ({ z: z[i], v: l.vals.get(c) })).filter(x => isNum(x.v)).reverse();
          const cu = col(U), cv = col(V), ct = col(T), cq = Q.length === lay.length ? col(Q) : [];
          // unter dem Modellboden keine Werte erfinden: dort bleibt die Druckfläche leer
          const auf = (C, zz) => (C.length && zz >= C[0].z - 60 ? aufHoehe(C, zz) : null);
          row.p[p.id] = {
            u: pz.map(zz => { const x = auf(cu, zz); return isNum(x) ? r1(x * 3.6) : null; }), v: pz.map(zz => { const x = auf(cv, zz); return isNum(x) ? r1(x * 3.6) : null; }),
            t: pz.map(zz => { const x = auf(ct, zz); return isNum(x) ? r1(x - 273.15) : null; }),
            rh: rhz.map(([zz, hPa]) => { const q = auf(cq, zz), t = auf(ct, zz); return isNum(q) && isNum(t) ? Math.round(Math.min(100, rhFromQv(q, t - 273.15, hPa))) : null; })
          };
        }
      }
      byT.set(r0.ref + h * 3600000, row);
    }
  }));
  log(`Höhenwind: ${r0.steps.length} Stunden, ${lay.length} Schichten, ${blocks.length} Blöcke, ${Math.round((Date.now() - t0) / 1000)} s`);
  return { ref: r0.ref, byT };
}

/** Fehlende Stunden zwischen zwei höchstens 3 Stunden auseinander liegenden Stunden linear ergänzen. */
export function ergaenzen(byT, t) {
  const hat = [...byT.keys()].sort((a, b) => a - b), out = new Map(byT);
  for (const ms of t) {
    if (out.has(ms)) continue;
    const a = hat.filter(x => x < ms).at(-1), b = hat.find(x => x > ms);
    if (a == null || b == null || b - a > 3 * 3600000) continue;
    const f = (ms - a) / (b - a), A = byT.get(a), B = byT.get(b), mix = (x, y) => x.map((r, i) => r.map((v, k) => (isNum(v) && isNum(y[i][k]) ? Math.round((v + (y[i][k] - v) * f) * 10) / 10 : null)));
    out.set(ms, { u: mix(A.u, B.u), v: mix(A.v, B.v), t: mix(A.t, B.t) });
  }
  return out;
}

/** Höhenprofil eines Punkts als Reihe wie fetchPressure() in lib/openmeteo.js; Lücken bis 3 Stunden linear ergänzt. */
export function profilReihe(hoehe, id, t) {
  const hat = [...(hoehe?.byT || [])].filter(([, r]) => r.p?.[id]).map(([ms, r]) => [ms, r.p[id]]).sort((a, b) => a[0] - b[0]);
  if (!hat.length) return null;
  const at = new Map(hat), out = { t }, L = Object.keys(PROFIL);
  for (const l of L) for (const k of ['geopotential_height', 'wind_speed', 'wind_direction', 'temperature']) out[`${k}_${l}hPa`] = [];
  for (const l of PROFIL_RH) out[`relative_humidity_${l}hPa`] = [];
  for (const ms of t) {
    let x = at.get(ms);
    if (!x) {
      const b = hat.findIndex(([m]) => m > ms), A = hat[b - 1], B = hat[b];
      if (A && B && B[0] - A[0] <= 3 * 3600000) { const f = (ms - A[0]) / (B[0] - A[0]), mix = k => A[1][k].map((v, i) => (isNum(v) && isNum(B[1][k][i]) ? v + (B[1][k][i] - v) * f : null)); x = { u: mix('u'), v: mix('v'), t: mix('t'), rh: mix('rh') }; }
    }
    L.forEach((l, i) => {
      const w = x && isNum(x.u[i]) && isNum(x.v[i]) ? fromVector(x.u[i], x.v[i]) : null;
      out[`geopotential_height_${l}hPa`].push(w ? PROFIL[l] : null);
      out[`wind_speed_${l}hPa`].push(w ? Math.round(w.speed * 10) / 10 : null); out[`wind_direction_${l}hPa`].push(w ? Math.round(w.dir) : null);
      out[`temperature_${l}hPa`].push(isNum(x?.t[i]) ? Math.round(x.t[i] * 10) / 10 : null);
    });
    PROFIL_RH.forEach((l, i) => out[`relative_humidity_${l}hPa`].push(isNum(x?.rh[i]) ? Math.round(x.rh[i]) : null));
  }
  return out;
}

/**
 * Ganzes Windraster der Schweiz. cache: Rückgabe von vorher (Teile, deren Lauf gleich ist, werden nicht neu gelesen).
 * -> { wg, cache }; wg wie fetchWindGrid(): { fetchedAt, grid, t, levels, thermal }
 */
export async function fetchMsWindGrid({ now = Date.now(), cache = null, run = limiter(16), log = () => {}, grid = RASTER, profil = [] } = {}) {
  const pts = rasterPunkte(grid), out = {};
  const ab = max => ref => Array.from({ length: max + 1 }, (_, h) => h).filter(h => ref + h * 3600000 >= now - 3 * 3600000);
  const teil = async (name, model, fn) => {
    const alt = cache?.[name];
    try {
      const ref = await latestRef(model, now);
      return alt && alt.ref === ref ? alt : await fn();
    } catch (e) { log(`${name}: ${e.message}`); return alt || null; }
  };
  for (const m of ['ch1', 'ch2']) out[m] = await teil(m, m, () => fetchSurface(m, pts, { now, run, vars: SFC, hours: ab(MODELS[m].maxStep), log }));
  const pk = [...profil].sort().join();
  if (cache?.hoehe && cache.hoehe.pk !== pk) cache = { ...cache, hoehe: { ...cache.hoehe, ref: null } };   // andere Profile verlangt: Höhe neu lesen, bis dahin gilt die alte
  out.hoehe = await teil('hoehe', 'ch2', async () => ({ ...await fetchHoehen(pts, { now, run, log, profil }), pk }));
  if (!out.ch2 || !out.hoehe) throw new Error('MeteoSchweiz: Windkarte unvollständig');
  return { wg: zusammensetzen(grid, pts, out, now), cache: out };
}

/** Teile (Boden CH1/CH2, Höhe) zum Windraster zusammensetzen. */
export function zusammensetzen(grid, pts, { ch1, ch2, hoehe }, now = Date.now()) {
  const day0 = Math.floor(now / 86400000) * 86400000, S = pts.map(p => mergeSeries(ch1?.byId[p.id], ch2?.byId[p.id], { day0 }));
  const t = S[0].t, H = ergaenzen(hoehe.byT, t), leer = pts.map(() => null), r1 = x => Math.round(x * 10) / 10;
  const u = [], v = [];
  for (let h = 0; h < t.length; h++) {
    const uv = S.map(s => (isNum(s.wind_speed_10m?.[h]) && isNum(s.wind_direction_10m?.[h]) ? toVector(s.wind_speed_10m[h], s.wind_direction_10m[h]) : null));
    u.push(uv.map(w => (w ? r1(w.u) : null))); v.push(uv.map(w => (w ? r1(w.v) : null)));
  }
  const levels = { '10m': { u, v } };
  Object.keys(HOEHEN).forEach((k, i) => { levels[k] = { u: t.map(ms => H.get(ms)?.u[i] || leer), v: t.map(ms => H.get(ms)?.v[i] || leer) }; });
  const thermal = thermalFieldsFrom(t.length, pts.length, (h, p) => {
    const s = S[p], T = H.get(t[h]);
    return { sun: s.shortwave_radiation?.[h], t2: s.temperature_2m?.[h], low: s.cloud_cover_low?.[h], rain: s.precipitation?.[h], ground: s.elevation, levels: T ? T_HOEHEN.map((z, i) => ({ z, temp: T.t[i][p] })) : [] };
  });
  // Bodenwerte für die Wolkenbasis (lib/clouds.js) in Regionen ohne eigene Prognosepunkte
  const boden = { elev: S.map(s => s.elevation), t2: t.map((_, h) => S.map(s => s.temperature_2m?.[h] ?? null)), rh: t.map((_, h) => S.map(s => s.relative_humidity_2m?.[h] ?? null)) };
  return { fetchedAt: now, source: 'MeteoSchweiz ICON-CH1/CH2', run: { ch1: ch1?.ref ?? null, ch2: ch2?.ref ?? null }, grid, t, levels, thermal, boden };
}

/** Stunden, die der neue Lauf nicht mehr rechnet (heute Morgen am Nachmittag), aus dem vorherigen Raster übernehmen. */
export function uebernehmen(neu, alt) {
  if (!alt || JSON.stringify(alt.grid) !== JSON.stringify(neu.grid)) return neu;
  const at = new Map(alt.t.map((x, i) => [x, i])), leer = r => !r || r.every(v => v == null);
  const paare = [...Object.keys(neu.levels).flatMap(k => ['u', 'v'].map(c => [neu.levels[k][c], alt.levels[k]?.[c]])), ...Object.keys(neu.thermal).map(k => [neu.thermal[k], alt.thermal?.[k]]), ...['t2', 'rh'].map(k => [neu.boden?.[k], alt.boden?.[k]])];
  neu.t.forEach((ms, i) => { const j = at.get(ms); if (j != null) for (const [n, a] of paare) if (n && a?.[j] && leer(n[i])) n[i] = a[j]; });
  return neu;
}
/** Gibt es einen neueren Lauf als im Raster wg? (zwei kleine Katalogaufrufe) */
export async function neuerLauf(wg, now = Date.now()) {
  if (!wg?.run) return true;
  const [a, b] = await Promise.all([latestRef('ch1', now), latestRef('ch2', now)]);
  return a !== wg.run.ch1 || b !== wg.run.ch2;
}
