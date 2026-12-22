// Prognose direkt von MeteoSchweiz statt über Open-Meteo: ICON-CH1 (1 km, bis 33 h, alle 3 h neu) und
// ICON-CH2 (2,1 km, bis 120 h, alle 6 h neu), Open Government Data, CC BY 4.0, «Quelle: MeteoSchweiz».
//
// Ziel: genau die Zeitreihen liefern, die AFC heute von Open-Meteo bekommt (gleiche Namen und Einheiten), damit der
// Score sie ohne Umbau lesen kann. Zuerst läuft das nur PARALLEL: AFC rechnet beide Prognosen und vergleicht sie
// jeden Tag mit den Stationsmessungen. Umgestellt wird erst, wenn MeteoSchweiz direkt mindestens gleich gut ist.
//
// Datenweg wie bei der Thermiksäule (lib/iconch.js): je Grösse und Stunde eine GRIB2-Datei; AFC liest mit HTTP-Range
// nur den Kopf und die Zellen, die es braucht. Weil die Orte über die ganze Schweiz verteilt sein können (Föhn- und
// Bisedruck Lugano, Kloten, Genf), werden die Zellen zu wenigen zusammenhängenden Blöcken gebündelt.
//
// Ortswahl: wie Open-Meteo (Zelle auf ähnlicher Höhe statt einfach die nächste): im Umkreis von 3 km (CH2: 4 km) die
// Zelle, deren Modellhöhe am besten zur Höhe des Ortes passt (100 m Höhenunterschied zählen wie 1 km Distanz).
// Temperatur wird mit 0,65 °C pro 100 m auf die echte Höhe umgerechnet.
import { gribHead, gribValues, byteRange, limiter, hoursOf, horizonIso } from './iconch.js';
import { PRESSURE_LEVELS, RH_LEVELS } from './openmeteo.js';
import { isNum, zurichParts, repairGusts } from './util.js';

const STAC = () => (process.env.AFC_ICONCH_STAC || 'https://data.geo.admin.ch/api/stac/v1').replace(/\/$/, '');
export const MODELS = {
  ch1: { coll: 'ch.meteoschweiz.ogd-forecasting-icon-ch1', maxStep: 33, every: 3, radiusKm: 3, name: 'ICON-CH1' },
  ch2: { coll: 'ch.meteoschweiz.ogd-forecasting-icon-ch2', maxStep: 120, every: 6, radiusKm: 4, name: 'ICON-CH2' }
};
export const SOURCE = 'MeteoSchweiz ICON-CH1/CH2 (direkt)';
export const SFC = ['U_10M', 'V_10M', 'VMAX_10M', 'T_2M', 'TD_2M', 'PMSL', 'CLCT', 'CLCL', 'TOT_PREC', 'ASWDIR_S', 'ASWDIFD_S', 'CAPE_ML'];
export const ML = ['U', 'V', 'T', 'P', 'QV'];
const ACC = new Set(['TOT_PREC']);                  // seit Laufbeginn aufsummiert
const AVG = new Set(['ASWDIR_S', 'ASWDIFD_S']);     // seit Laufbeginn gemittelt
const TOP_P = 560;                                  // Modellschichten bis etwas über 600 hPa genügen
const GAP = 12000;                                  // Zellen: kleinere Lücken lieber mitlesen als neue Abfrage

/** Relative Feuchte (%) aus spezifischer Feuchte QV (kg/kg), Temperatur (°C) und Druck (hPa), über Wasser (Magnus). */
export function rhFromQv(qv, tC, pHpa) {
  if (![qv, tC, pHpa].every(isNum)) return null;
  const e = qv * pHpa / (0.622 + 0.378 * qv), es = 6.112 * Math.exp(17.62 * tC / (243.12 + tC));
  return Math.max(0, Math.min(100, 100 * e / es));
}

/* ---------------------------------------------------------------- HTTP */
async function range(url, a, b) {
  const r = await fetch(url, { headers: { Range: `bytes=${a}-${b}`, 'User-Agent': 'AFC (+paragliding weather assistant)' }, signal: AbortSignal.timeout(60000) });
  if (r.status !== 206 && r.status !== 200) throw new Error(`MeteoSchweiz-Daten: HTTP ${r.status}`);
  const buf = Buffer.from(await r.arrayBuffer());
  if (r.status === 200) return Object.assign(buf.subarray(a, b + 1), { total: buf.length });
  return Object.assign(buf, { total: Number((r.headers.get('content-range') || '').split('/')[1]) });
}
async function retry(fn, n = 3) {
  let last;
  for (let i = 0; i < n; i++) { try { return await fn(); } catch (e) { last = e; await new Promise(r => setTimeout(r, 400 * (i + 1))); } }
  throw last;
}
async function search(coll, body) {
  const items = [];
  let url = `${STAC()}/search`, payload = { collections: [coll], limit: 100, ...body };
  for (let page = 0; page < 40 && url && payload; page++) {
    const r = await retry(() => fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/geo+json', 'User-Agent': 'AFC (+paragliding weather assistant)' }, body: JSON.stringify(payload), signal: AbortSignal.timeout(60000) }).then(x => { if (!x.ok) throw new Error(`MeteoSchweiz-Katalog: HTTP ${x.status}`); return x; }));
    const d = await r.json();
    items.push(...(d.features || []));
    const nx = (d.links || []).find(l => l.rel === 'next');
    url = nx?.href || null; payload = nx?.body ? { ...payload, ...nx.body } : null;
  }
  return items;
}

/* ---------------------------------------------------------------- Zellen bündeln und lesen */
/** Sortierte Zellnummern -> wenige Blöcke [lo, hi]; Lücken unter gap werden mitgelesen. */
export function clusters(cells, gap = GAP) {
  const s = [...new Set(cells)].filter(Number.isInteger).sort((a, b) => a - b), out = [];
  for (const c of s) { const last = out.at(-1); if (last && c - last[1] <= gap) last[1] = c; else out.push([c, c]); }
  return out;
}
/** Werte bestimmter Zellen aus einer Nachricht (Kopf schon gelesen). -> Map(Zelle -> Wert) */
async function readCells(url, off, head, blocks, run) {
  const out = new Map();
  if (head.bitmap) throw new Error('GRIB2 mit Bitmap: hier nicht erwartet');
  await Promise.all(blocks.map(async ([lo, hi, want]) => {
    const br = byteRange(head, lo, hi);
    const vals = gribValues(head, br ? await run(() => retry(() => range(url, off + br[0], off + br[1]))) : null, lo, hi);
    for (const c of want) out.set(c, vals[c - lo]);
  }));
  return out;
}
/** Eine Datei: alle Nachrichten ab fromMsg (Schichten von oben nach unten), mit nimm(k) nur bestimmte -> [{ level, step, vals: Map }] */
export async function readFile(url, blocks, { run = fn => fn(), fromMsg = 0, single = false, nimm = null } = {}) {
  const first = await run(() => retry(() => range(url, 0, 299)));
  const h0 = gribHead(first), total = first.total;
  const offs = [0];
  if (!single && total && total > h0.len) {
    if (total % h0.len === 0) for (let o = h0.len; o < total; o += h0.len) offs.push(o);
    else for (let o = h0.len; o < total; o += gribHead(await run(() => retry(() => range(url, o, o + 299)))).len) offs.push(o);
  }
  const res = await Promise.all(offs.map(async (o, k) => {
    if (k < fromMsg || (nimm && !nimm(k))) return null;
    const head = k === 0 ? h0 : gribHead(await run(() => retry(() => range(url, o, o + 299))));
    return { level: head.level, step: head.step, vals: await readCells(url, o, head, blocks, run) };
  }));
  return res.filter(Boolean);
}

/**
 * Wie readFile, aber für sehr viele Zellen (ganze Karten): Werte dicht in der Reihenfolge von cells (aufsteigend sortiert).
 * -> [{ level, step, vals: Float32Array }]
 */
export async function readDicht(url, cells, { run = fn => fn(), gap = 2000, single = false, nimm = null } = {}) {
  const bl = [];
  for (let i = 0; i < cells.length; i++) { const l = bl.at(-1); if (l && cells[i] - cells[l[1]] <= gap) l[1] = i; else bl.push([i, i]); }
  const first = await run(() => retry(() => range(url, 0, 299))), h0 = gribHead(first), total = first.total, offs = [0];
  if (!single && total && total > h0.len) {
    if (total % h0.len === 0) for (let o = h0.len; o < total; o += h0.len) offs.push(o);
    else for (let o = h0.len; o < total;) { offs.push(o); o += gribHead(await run(() => retry(() => range(url, o, o + 299)))).len; }
  }
  const res = await Promise.all(offs.map(async (o, k) => {
    if (nimm && !nimm(k)) return null;
    const head = k === 0 ? h0 : gribHead(await run(() => retry(() => range(url, o, o + 299)))), vals = new Float32Array(cells.length);
    if (head.bitmap) throw new Error('GRIB2 mit Bitmap: hier nicht erwartet');
    await Promise.all(bl.map(async ([a, b]) => {
      const lo = cells[a], hi = cells[b], br = byteRange(head, lo, hi);
      const v = gribValues(head, br ? await run(() => retry(() => range(url, o + br[0], o + br[1]))) : null, lo, hi);
      for (let i = a; i <= b; i++) vals[i] = v[cells[i] - lo];
    }));
    return { level: head.level, step: head.step, vals };
  }));
  return res.filter(Boolean);
}

/* ---------------------------------------------------------------- Gitter und Ortswahl */
const gridCache = new Map();
/** Breite, Länge, Modellhöhe aller Zellen (einmal je Modell) und Schichthöhen der gewählten Zellen. */
export async function modelGrid(model, { run = limiter(12) } = {}) {
  if (gridCache.has(model)) return gridCache.get(model);
  const M = MODELS[model];
  const coll = await retry(async () => { const r = await fetch(`${STAC()}/collections/${M.coll}`, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(60000) }); if (!r.ok) throw new Error('MeteoSchweiz-Katalog: HTTP ' + r.status); return r.json(); });
  const href = k => Object.entries(coll.assets || {}).find(([n]) => n.startsWith(k))?.[1]?.href;
  const hor = href('horizontal_constants'), ver = href('vertical_constants');
  if (!hor || !ver) throw new Error('MeteoSchweiz: Gitterkonstanten fehlen');
  const h0 = gribHead(await retry(() => range(hor, 0, 299)));
  // Nachrichten sind ungleich lang: von Kopf zu Kopf bis zur CLAT (Index 16) gehen
  const heads = [{ off: 0, head: h0 }];
  while (heads.length <= 16) {
    const off = heads.at(-1).off + heads.at(-1).head.len;
    heads.push({ off, head: gribHead(await retry(() => range(hor, off, off + 299))) });
  }
  // ganze Nachrichten lesen (alle Zellen): HSURF (4), CLON (15), CLAT (16)
  const whole = async idx => {
    const { off, head } = heads[idx];
    const br = byteRange(head, 0, head.n - 1);
    return gribValues(head, await run(() => retry(() => range(hor, off + br[0], off + br[1]))), 0, head.n - 1);
  };
  const [hs, lon, lat] = await Promise.all([whole(4), whole(15), whole(16)]);
  const g = { model, n: h0.n, lat, lon, hs, ver };
  gridCache.set(model, g);
  return g;
}
/** Beste Zelle je Ort. points: [{id, lat, lon, alt?}] -> { id: { cell, hs, d } } */
export function chooseCells(g, points, radiusKm = 3) {
  const out = {};
  for (const p of points) {
    const cosl = Math.cos(p.lat * Math.PI / 180), r2 = (radiusKm / 111.2) ** 2;
    let best = -1, bs = Infinity, near = -1, nd = Infinity;
    for (let i = 0; i < g.lat.length; i++) {
      const dy = g.lat[i] - p.lat; if (dy * dy > r2) continue;
      const dx = (g.lon[i] - p.lon) * cosl, d2 = dx * dx + dy * dy;
      if (d2 < nd) { nd = d2; near = i; }
      if (d2 > r2) continue;
      const km = Math.sqrt(d2) * 111.2, s = isNum(p.alt) ? km + Math.abs(g.hs[i] - p.alt) / 100 : km;
      if (s < bs) { bs = s; best = i; }
    }
    const c = best >= 0 ? best : near;
    if (c >= 0) out[p.id] = { cell: c, hs: g.hs[c], d: Math.round(Math.sqrt(nd) * 111.2 * 10) / 10 };
  }
  return out;
}

/* ---------------------------------------------------------------- Lauf finden */
/** Neuester Lauf, in dem die gewünschten Stunden für alle Grössen schon liegen. -> { ref, files: {VAR: {h: url}} } */
export async function latestModelRun(model, vars, steps, now = Date.now()) {
  const M = MODELS[model];
  const probe = await search(M.coll, { 'forecast:variable': vars[0], 'forecast:perturbed': false, 'forecast:horizon': horizonIso(0) });
  const refs = [...new Set(probe.map(f => f.properties['forecast:reference_datetime']))].filter(r => Date.parse(r) <= now).sort().reverse();
  for (const ref of refs.slice(0, 3)) {
    const want = steps(Date.parse(ref));
    const files = {};
    let ok = true;
    for (const v of vars) {
      const items = await search(M.coll, { 'forecast:variable': v, 'forecast:perturbed': false, 'forecast:reference_datetime': ref });
      files[v] = {};
      for (const f of items) { const h = hoursOf(f.properties['forecast:horizon']); if (want.includes(h)) files[v][h] = Object.values(f.assets || {})[0]?.href; }
      if (want.some(h => !files[v][h])) { ok = false; break; }
    }
    if (ok) return { ref: Date.parse(ref), files, steps: want };
  }
  return null;
}

/* ---------------------------------------------------------------- Physik und Einheiten */
const rhOf = (tC, tdC) => { const e = x => Math.exp((17.625 * x) / (x + 243.04)); return Math.max(1, Math.min(100, 100 * e(tdC) / e(tC))); };
export const windOf = (u, v) => ({ speed: Math.hypot(u, v) * 3.6, dir: (Math.atan2(-u, -v) * 180 / Math.PI + 360) % 360 });
const r1 = x => (isNum(x) ? Math.round(x * 10) / 10 : null);
/** Wert in log(p) zwischen zwei Schichten. prof: [{p (hPa), ...}] von unten nach oben. */
export function atPressure(prof, pl, key) {
  for (let k = 0; k < prof.length - 1; k++) {
    const a = prof[k], b = prof[k + 1];
    if (a.p >= pl && b.p <= pl) {
      const f = (Math.log(a.p) - Math.log(pl)) / (Math.log(a.p) - Math.log(b.p));
      return a[key] + f * (b[key] - a[key]);
    }
  }
  return null;
}

/**
 * Bodenwerte für alle Orte und alle Stunden eines Laufs. -> { ref, model, byId: { id: { elevation, t, <Open-Meteo-Namen> } } }
 * vars: nur diese Grössen lesen (Standard: alle; fehlende bleiben null).
 * hours: welche Vorlaufstunden (Standard: alle). Für Summen und Mittel braucht es auch die Stunde davor.
 */
export async function fetchSurface(model, points, { now = Date.now(), run = limiter(16), hours = null, vars = SFC, log = () => {} } = {}) {
  const M = MODELS[model], g = await modelGrid(model, { run });
  const pick = chooseCells(g, points, M.radiusKm);
  const cells = Object.values(pick).map(x => x.cell);
  if (!cells.length) throw new Error('keine Zellen für die Orte');
  const blocks = clusters(cells).map(([lo, hi]) => [lo, hi, cells.filter(c => c >= lo && c <= hi)]);
  const stepsOf = hours || (() => Array.from({ length: M.maxStep + 1 }, (_, h) => h));
  // Summen/Mittel seit Laufbeginn: für jede Stunde auch die Stunde davor lesen
  const withPrev = ref => [...new Set(stepsOf(ref).flatMap(h => (h > 0 ? [h - 1, h] : [h])))].sort((a, b) => a - b);
  const run0 = await latestModelRun(model, vars, withPrev, now);
  if (!run0) throw new Error(`${M.name}: kein vollständiger Lauf gefunden`);
  const t0 = Date.now(), V = {};
  await Promise.all(vars.map(async v => {
    V[v] = {};
    await Promise.all(run0.steps.map(async h => { V[v][h] = (await readFile(run0.files[v][h], blocks, { run, single: true }))[0].vals; }));
  }));
  log(`${M.name} Boden: Lauf ${new Date(run0.ref).toISOString()}, ${run0.steps.length} Stunden, ${blocks.length} Blöcke, ${Math.round((Date.now() - t0) / 1000)} s`);
  const byId = {};
  for (const p of points) {
    const pc = pick[p.id]; if (!pc) continue;
    const c = pc.cell, dz = isNum(p.alt) ? pc.hs - p.alt : 0;
    const o = { elevation: isNum(p.alt) ? p.alt : Math.round(pc.hs), t: [], wind_speed_10m: [], wind_direction_10m: [], wind_gusts_10m: [], temperature_2m: [], relative_humidity_2m: [], pressure_msl: [], cloud_cover: [], cloud_cover_low: [], precipitation: [], shortwave_radiation: [], cape: [], _cell: c, _hs: Math.round(pc.hs) };
    for (const h of run0.steps) {
      const get = v => V[v]?.[h]?.get(c);
      const prev = v => V[v]?.[h - 1]?.get(c);
      const u = get('U_10M'), vv = get('V_10M'), w = isNum(u) && isNum(vv) ? windOf(u, vv) : null;
      const t2 = get('T_2M'), td = get('TD_2M');
      const tC = isNum(t2) ? t2 - 273.15 + 0.0065 * dz : null, tdC = isNum(td) ? td - 273.15 + 0.0065 * dz : null;
      const acc = v => { const a = get(v), b = prev(v); return h === 0 ? 0 : isNum(a) && isNum(b) ? Math.max(0, a - b) : null; };
      const avg = v => { const a = get(v), b = prev(v); return h === 0 ? (isNum(a) ? a : null) : isNum(a) && isNum(b) ? Math.max(0, a * h - b * (h - 1)) : null; };
      const sw = [avg('ASWDIR_S'), avg('ASWDIFD_S')];
      o.t.push(run0.ref + h * 3600000);
      o.wind_speed_10m.push(r1(w?.speed)); o.wind_direction_10m.push(w ? Math.round(w.dir) : null);
      o.wind_gusts_10m.push(r1(isNum(get('VMAX_10M')) ? Math.max(get('VMAX_10M') * 3.6, h === 0 ? 0 : w?.speed ?? 0) : null));   // Stunde 0: noch keine Böen im Lauf, repairGusts ergänzt
      o.temperature_2m.push(r1(tC)); o.relative_humidity_2m.push(isNum(tC) && isNum(tdC) ? Math.round(rhOf(tC, Math.min(tC, tdC))) : null);
      o.pressure_msl.push(r1(isNum(get('PMSL')) ? get('PMSL') / 100 : null));
      o.cloud_cover.push(isNum(get('CLCT')) ? Math.round(get('CLCT')) : null); o.cloud_cover_low.push(isNum(get('CLCL')) ? Math.round(get('CLCL')) : null);
      o.precipitation.push(r1(acc('TOT_PREC'))); o.shortwave_radiation.push(sw.every(isNum) ? Math.round(sw[0] + sw[1]) : null);
      o.cape.push(isNum(get('CAPE_ML')) ? Math.round(get('CAPE_ML')) : null);
    }
    byId[p.id] = repairGusts(o);
  }
  return { ref: run0.ref, model, byId, steps: run0.steps };
}

/**
 * Wind und Temperatur auf den Druckflächen von Open-Meteo (950 bis 600 hPa) aus den Modellschichten.
 * -> { ref, model, byId: { id: { t, geopotential_height_850hPa: [...], wind_speed_..., wind_direction_..., temperature_... } } }
 */
export async function fetchLevels(model, points, { now = Date.now(), run = limiter(16), hours = null, log = () => {} } = {}) {
  const M = MODELS[model], g = await modelGrid(model, { run });
  const pick = chooseCells(g, points, M.radiusKm);
  const cells = Object.values(pick).map(x => x.cell);
  const blocks = clusters(cells).map(([lo, hi]) => [lo, hi, cells.filter(c => c >= lo && c <= hi)]);
  // Schichthöhen (HHL, n+1 Halbschichten von oben nach unten) der gewählten Zellen
  const hhl = await readFile(g.ver, blocks, { run });
  const stepsOf = hours || (() => Array.from({ length: M.maxStep + 1 }, (_, h) => h));
  const run0 = await latestModelRun(model, ML, stepsOf, now);
  if (!run0) throw new Error(`${M.name}: kein vollständiger Lauf (Schichten)`);
  // nur Schichten, deren Druck irgendwo unter TOP_P liegen kann: grob über die Höhe (600 hPa ≈ 4200 m, mit Reserve 5200 m)
  let fromMsg = 0;
  while (fromMsg < hhl.length - 2 && Math.min(...cells.map(c => hhl[fromMsg + 1].vals.get(c))) > 5200) fromMsg++;
  const t0 = Date.now(), V = {};
  await Promise.all(ML.map(async v => {
    V[v] = {};
    await Promise.all(run0.steps.map(async h => { V[v][h] = await readFile(run0.files[v][h], blocks, { run, fromMsg }); }));
  }));
  log(`${M.name} Schichten: ${run0.steps.length} Stunden ab Schicht ${fromMsg}, ${Math.round((Date.now() - t0) / 1000)} s`);
  const byId = {};
  for (const p of points) {
    const pc = pick[p.id]; if (!pc) continue;
    const c = pc.cell, o = { t: [] };
    for (const l of PRESSURE_LEVELS) for (const k of ['geopotential_height', 'wind_speed', 'wind_direction', 'temperature']) o[`${k}_${l}hPa`] = [];
    for (const l of RH_LEVELS) o[`relative_humidity_${l}hPa`] = [];
    for (const h of run0.steps) {
      const L = V.U[h].length, prof = [];
      for (let k = L - 1; k >= 0; k--) {             // von unten nach oben
        const lev = fromMsg + k, z = (hhl[lev].vals.get(c) + hhl[lev + 1].vals.get(c)) / 2;
        const u = V.U[h][k].vals.get(c), v = V.V[h][k].vals.get(c), t = V.T[h][k].vals.get(c), pp = V.P[h][k].vals.get(c);
        const qv = V.QV?.[h]?.[k]?.vals.get(c);
        if ([z, u, v, t, pp].every(isNum)) prof.push({ z, u, v, t: t - 273.15, p: pp / 100, rh: isNum(qv) ? rhFromQv(qv, t - 273.15, pp / 100) : null });
      }
      o.t.push(run0.ref + h * 3600000);
      for (const l of PRESSURE_LEVELS) {
        const z = atPressure(prof, l, 'z'), u = atPressure(prof, l, 'u'), v = atPressure(prof, l, 'v'), t = atPressure(prof, l, 't');
        const w = isNum(u) && isNum(v) ? windOf(u, v) : null;
        o[`geopotential_height_${l}hPa`].push(isNum(z) ? Math.round(z) : null);
        o[`wind_speed_${l}hPa`].push(r1(w?.speed)); o[`wind_direction_${l}hPa`].push(w ? Math.round(w.dir) : null);
        o[`temperature_${l}hPa`].push(r1(t));
      }
      for (const l of RH_LEVELS) { const rh = prof.some(x => isNum(x.rh)) ? atPressure(prof.filter(x => isNum(x.rh)), l, 'rh') : null; o[`relative_humidity_${l}hPa`].push(isNum(rh) ? Math.round(rh) : null); }
    }
    byId[p.id] = o;
  }
  return { ref: run0.ref, model, byId, steps: run0.steps };
}

/**
 * CH1 (fein, kurz) und CH2 (länger) zu einer Reihe auf der Zeitachse von Open-Meteo zusammensetzen:
 * stündlich ab 00 UTC des Tages, `days` Tage. Wo CH1 rechnet, gilt CH1; sonst CH2; davor/danach null.
 */
export function mergeSeries(a, b, { day0, days = 5 } = {}) {
  const n = days * 24, t = Array.from({ length: n }, (_, i) => day0 + i * 3600000);
  const keys = new Set([...Object.keys(a || {}), ...Object.keys(b || {})].filter(k => Array.isArray((a || b)[k]) && k !== 't'));
  const idx = s => { const m = new Map(); (s?.t || []).forEach((x, i) => m.set(x, i)); return m; };
  const ia = idx(a), ib = idx(b);
  const out = { elevation: a?.elevation ?? b?.elevation ?? null, t, src: [] };
  for (const k of keys) out[k] = new Array(n).fill(null);
  t.forEach((ms, i) => {
    const ka = ia.get(ms), kb = ib.get(ms);
    // CH1 nur, wenn die Stunde vollständig ist (Wind da); sonst CH2
    const probeKey = 'wind_speed_10m' in (a || {}) ? 'wind_speed_10m' : 'wind_speed_700hPa';
    const useA = ka != null && isNum(a[probeKey]?.[ka]);
    const s = useA ? a : kb != null ? b : null, k0 = useA ? ka : kb;
    out.src.push(s ? (useA ? 1 : 2) : 0);
    if (!s) return;
    for (const k of keys) out[k][i] = s[k]?.[k0] ?? null;
  });
  return out;
}

/** Stunden 5 bis 22 Uhr Zürcher Zeit (Schichten braucht der Score nur tagsüber), ab 6 h vor jetzt. */
export function dayHours(maxStep, now = Date.now()) {
  return refMs => {
    const out = [];
    for (let h = 0; h <= maxStep; h++) { const t = refMs + h * 3600000, zh = zurichParts(t).hour; if (t >= now - 6 * 3600000 && zh >= 5 && zh <= 22) out.push(h); }
    return out;
  };
}

/** Neuester Lauf eines Modells (nur ein kleiner Katalogaufruf), ms oder null. */
export async function latestRef(model, now = Date.now()) {
  const M = MODELS[model];
  const probe = await search(M.coll, { 'forecast:variable': 'U_10M', 'forecast:perturbed': false, 'forecast:horizon': horizonIso(M.maxStep) });
  const refs = probe.map(f => Date.parse(f.properties['forecast:reference_datetime'])).filter(r => r <= now).sort((a, b) => b - a);
  return refs[0] ?? null;
}

/**
 * Ganze Parallelprognose im Aufbau von Open-Meteo (gleich wie state.raw), nur aus MeteoSchweiz direkt.
 * pts: { sites, areas, ref, stations, grad } je [{id, lat, lon, alt?}]. cache: Ergebnis des letzten Aufrufs (Läufe,
 * die sich nicht geändert haben, werden nicht neu gelesen). -> raw mit raw.ms = { ch1, ch2 (Laufzeit), secs }
 */
export async function buildMsRaw(pts, { now = Date.now(), cache = null, log = () => {}, run = limiter(16) } = {}) {
  const t0 = Date.now();
  const areaLike = [...pts.areas, pts.ref];
  const sfcPts = [...pts.sites, ...areaLike, ...pts.stations, ...pts.grad];
  const uniq = [...new Map(sfcPts.map(p => [p.id + '|' + p.lat + '|' + p.lon, p])).values()];
  const keyOf = p => p.id + '|' + p.lat + '|' + p.lon;
  const from = h => ref => { const out = []; for (let k = 0; k <= h; k++) if (ref + k * 3600000 >= now - 6 * 3600000) out.push(k); return out; };
  const part = async (model, kind, fn) => {
    const c = cache?.[model];
    try {
      const ref = await latestRef(model, now);
      if (c?.[kind] && c[kind].ref === ref) return c[kind];
      return await fn();
    } catch (e) { log(`${MODELS[model].name} ${kind}: ${e.message}`); return c?.[kind] || null; }
  };
  const out = {};
  for (const model of ['ch1', 'ch2']) {
    const M = MODELS[model];
    const sfc = await part(model, 'sfc', () => fetchSurface(model, uniq.map(p => ({ ...p, id: keyOf(p) })), { now, run, hours: from(M.maxStep), log }));
    // CH2-Schichten nur für Stunden, die CH1 nicht schon abdeckt (spart rund einen Viertel der Abfragen)
    const ch1End = model === 'ch2' && out.ch1?.lev ? Math.max(...out.ch1.lev.steps.map(h => out.ch1.lev.ref + h * 3600000)) : -Infinity;
    const hrs = ref => dayHours(M.maxStep, now)(ref).filter(h => ref + h * 3600000 > ch1End);
    const lev = await part(model, 'lev', () => fetchLevels(model, areaLike.map(p => ({ ...p, id: keyOf(p) })), { now, run, hours: hrs, log }));
    out[model] = { ref: sfc?.ref ?? lev?.ref ?? null, sfc, lev };
  }
  if (!out.ch1.sfc && !out.ch2.sfc) throw new Error('MeteoSchweiz direkt: keine Bodenprognose');
  const day0 = Math.floor(now / 86400000) * 86400000;
  const S = (p, days = 5) => mergeSeries(out.ch1.sfc?.byId[keyOf(p)], out.ch2.sfc?.byId[keyOf(p)], { day0, days });
  const L = p => mergeSeries(out.ch1.lev?.byId[keyOf(p)], out.ch2.lev?.byId[keyOf(p)], { day0 });
  const raw = { fetchedAt: now, model: 'meteoswiss_direct', source: SOURCE, sites: {}, areas: {}, ref: { sea: S(pts.ref), pl: L(pts.ref) }, stations: {}, grad: {} };
  for (const p of pts.sites) raw.sites[p.id] = S(p);
  for (const p of pts.areas) raw.areas[p.id] = { sea: S(p), pl: L(p), ecmwf: null };
  for (const p of pts.stations) raw.stations[p.id] = S(p, 2);
  for (const p of pts.grad) raw.grad[p.id] = S(p, 2);
  raw.ms = { ch1: out.ch1.ref, ch2: out.ch2.ref, secs: Math.round((Date.now() - t0) / 1000) };
  return { raw, cache: out };
}

/* ---------------------------------------------------------------- Vergleich gegen die Messung */
/**
 * Beide Quellen an denselben Stationen und Stunden gegen die Messung. rows: [{ code, target, lc (3 oder 24 h Vorlauf),
 * ow, og, od, ot (gemessen), om_w, om_g, om_d, om_t, ms_w, ms_g, ms_d, ms_t }] — nur Zeilen, in denen beide Quellen
 * eine Prognose haben (sonst wäre der Vergleich nicht fair).
 * -> { n, days, byLead: { '3': {...}, '24': {...} }, daily: [{ day, n, om, ms }], verdict, minDays }
 */
export const MIN_DAYS = 21;
export function compareSources(rows, { dayOf = t => t.slice(0, 10) } = {}) {
  const dd = (a, b) => { const x = Math.abs(a - b) % 360; return x > 180 ? 360 - x : x; };
  const r1x = x => (x == null ? null : Math.round(x * 10) / 10);
  const stat = rs => {
    const m = (src, k, obs, f = (a, b) => Math.abs(a - b), keep = () => true) => {
      const v = rs.filter(r => isNum(r[`${src}_${k}`]) && isNum(r[obs]) && keep(r)).map(r => f(r[`${src}_${k}`], r[obs]));
      return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
    };
    const one = src => ({
      wind: r1x(m(src, 'w', 'ow')), gust: r1x(m(src, 'g', 'og')), temp: r1x(m(src, 't', 'ot')),
      dir: r1x(m(src, 'd', 'od', dd, r => (r.ow ?? 0) >= 8)), windBias: r1x(m(src, 'w', 'ow', (a, b) => a - b))
    });
    return { n: rs.length, om: one('om'), ms: one('ms') };
  };
  const both = rows.filter(r => (isNum(r.om_w) || isNum(r.om_g)) && (isNum(r.ms_w) || isNum(r.ms_g)) && (isNum(r.ow) || isNum(r.og)));
  const byLead = {};
  for (const lc of [3, 24]) byLead[lc] = stat(both.filter(r => r.lc === lc));
  const days = [...new Set(both.map(r => dayOf(r.target)))].sort();
  const daily = days.slice(-14).map(day => { const s = stat(both.filter(r => dayOf(r.target) === day)); return { day, n: s.n, om: { wind: s.om.wind, gust: s.om.gust, temp: s.om.temp }, ms: { wind: s.ms.wind, gust: s.ms.gust, temp: s.ms.temp } }; });
  // Urteil: Fehler von MeteoSchweiz direkt im Verhältnis zu Open-Meteo, gemittelt über Wind, Böen und Temperatur
  // bei beiden Vorlaufzeiten. Unter 1 = genauer. Gleich gut heisst: höchstens 3 % mehr Fehler.
  const ratios = [];
  for (const lc of [3, 24]) for (const k of ['wind', 'gust', 'temp']) { const a = byLead[lc].ms[k], b = byLead[lc].om[k]; if (isNum(a) && isNum(b) && b > 0) ratios.push(a / b); }
  const ratio = ratios.length ? Math.round(ratios.reduce((a, b) => a + b, 0) / ratios.length * 1000) / 1000 : null;
  const verdict = days.length < MIN_DAYS || ratio == null ? 'sammelt' : ratio <= 0.97 ? 'besser' : ratio <= 1.03 ? 'gleich' : 'schlechter';
  return { n: both.length, days: days.length, minDays: MIN_DAYS, ratio, byLead, daily, verdict };
}

/* ---------------------------------------------------------------- Wettervarianten direkt (ICON-CH2-EPS) */
export const ENS_MS = 'ICON-CH2-EPS, direkt von MeteoSchweiz';
/**
 * Alle Varianten (Hauptlauf und 20 gestörte Läufe) für Orte -> { ref, model, members, byId } im Format von lib/ensemble.js.
 * points: [{ id, lat, lon, druck }]: mit druck nur der Luftdruck (Föhn, Bise), sonst Wind, Böen, Regen und Gewitterenergie.
 * Nur Stunden von 5 bis 22 Uhr: Nachts startet niemand, und es sind so ein Drittel weniger Abfragen.
 */
export async function fetchEnsMs(points, { now = Date.now(), run = limiter(32), stunden = 60, log = () => {} } = {}) {
  const g = await modelGrid('ch2', { run }), pick = chooseCells(g, points, MODELS.ch2.radiusKm), t0 = Date.now();
  const ref = await latestRef('ch2', now);
  if (ref == null) throw new Error('Varianten: kein Lauf gefunden');
  const tags = dayHours(MODELS.ch2.maxStep, now)(ref).filter(h => ref + h * 3600000 <= now + stunden * 3600000);
  const gruppe = druck => { const ids = points.filter(p => !!p.druck === druck && pick[p.id]).map(p => p.id), cells = ids.map(id => pick[id].cell); return { ids, blocks: cells.length ? clusters(cells).map(([lo, hi]) => [lo, hi, cells.filter(c => c >= lo && c <= hi)]) : [] }; };
  const wetter = gruppe(false), druck = gruppe(true), W = {};
  await Promise.all([['U_10M', wetter], ['V_10M', wetter], ['VMAX_10M', wetter], ['TOT_PREC', wetter], ['CAPE_ML', wetter], ['PMSL', druck]].map(async ([v, o]) => {
    W[v] = {};
    if (!o.ids.length) return;
    const [haupt, gest] = await Promise.all([filesOfColl(ref, v, false), filesOfColl(ref, v, true)]);
    const steps = v === 'TOT_PREC' ? [...new Set(tags.flatMap(h => (h ? [h - 1, h] : [h])))] : tags;   // Regen ist eine Summe seit Laufbeginn
    await Promise.all(steps.map(async h => {
      if (!haupt[h] || !gest[h]) return;
      const [a, b] = await Promise.all([readFile(haupt[h], o.blocks, { run, single: true }), readFile(gest[h], o.blocks, { run })]);
      W[v][h] = [a[0].vals, ...b.map(x => x.vals)];
    }));
  }));
  const n = Math.max(0, ...Object.values(W.VMAX_10M).map(a => a.length)), t = Array.from({ length: (tags.at(-1) ?? -1) - (tags[0] ?? 0) + 1 }, (_, i) => ref + (tags[0] + i) * 3600000), byId = {};
  const reihe = f => Array.from({ length: n }, (_, k) => t.map(ms => { const x = f((ms - ref) / 3600000, k); return isNum(x) ? Math.round(x * 10) / 10 : null; }));
  for (const p of points) {
    const c = pick[p.id]?.cell; if (c == null) continue;
    const at = (v, h, k) => W[v]?.[h]?.[k]?.get(c);
    if (p.druck) { byId[p.id] = { t, m: { pressure_msl: reihe((h, k) => { const x = at('PMSL', h, k); return isNum(x) ? x / 100 : null; }) } }; continue; }
    const wind = reihe((h, k) => { const u = at('U_10M', h, k), v = at('V_10M', h, k); return isNum(u) && isNum(v) ? Math.hypot(u, v) * 3.6 : null; });
    const boe = reihe((h, k) => { const x = at('VMAX_10M', h, k); return h > 0 && isNum(x) ? x * 3.6 : null; }).map((r, k) => r.map((x, i) => (isNum(x) && isNum(wind[k][i]) ? Math.max(x, wind[k][i]) : x)));
    byId[p.id] = { t, m: { wind_speed_10m: wind, wind_gusts_10m: boe, cape: reihe((h, k) => at('CAPE_ML', h, k)),
      precipitation: reihe((h, k) => { const a = at('TOT_PREC', h, k), b = at('TOT_PREC', h - 1, k); return h === 0 ? 0 : isNum(a) && isNum(b) ? Math.max(0, a - b) : null; }) } };
  }
  const da = Object.keys(W.VMAX_10M).length;
  if (n < 8 || da < tags.length * 0.8) throw new Error(`Varianten: Lauf noch unvollständig (${da} von ${tags.length} Stunden)`);
  log(`Varianten: Lauf ${new Date(ref).toISOString()}, ${n} Varianten, ${tags.length} Stunden, ${Math.round((Date.now() - t0) / 1000)} s`);
  return { ref, model: ENS_MS, members: n, byId };
}
const filesOfColl = async (ref, v, perturbed) => {
  const items = await search(MODELS.ch2.coll, { 'forecast:variable': v, 'forecast:perturbed': perturbed, 'forecast:reference_datetime': new Date(ref).toISOString().replace('.000', '') }), out = {};
  for (const f of items) out[hoursOf(f.properties['forecast:horizon'])] = Object.values(f.assets || {})[0]?.href;
  return out;
};
