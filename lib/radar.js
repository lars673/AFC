// Regenradar von MeteoSchweiz (Open Government Data, CC BY 4.0, «Quelle: MeteoSchweiz»).
// Produkt PRECIP (RZC): Niederschlag am Boden aus allen fünf Schweizer Radars, 1 km, alle 5 Minuten,
// 14 Tage auf data.geo.admin.ch. Ersetzt RainViewer (nur persönliche Nutzung, höchstens Zoom 7).
//
// Die Datei ist ODIM-HDF5 mit einem einzigen gzip-Block (640 × 710 Werte, Float64 big-endian, mm/h).
// Statt eine HDF5-Bibliothek einzubauen, sucht AFC den zlib-Block, der genau auf diese Grösse entpackt.
// Raster: Schweizer Koordinaten LV95, Ecke oben links E 2 255 000 / N 1 480 000, 1 km pro Zelle, erste Zeile = Norden.
// Der Server rechnet daraus Kartenkacheln (Web-Mercator, 256 px) mit weicher Interpolation und einer festen Farbskala.
import zlib from 'node:zlib';
import { httpGet } from './http.js';

export const RADAR_SOURCE = 'MeteoSchweiz';
export const GRID = Object.freeze({ nx: 710, ny: 640, e0: 2255000, n0: 1480000, d: 1000 });
export const RADAR_MAX_Z = 12;          // höher zoomt die Karte die Kachel nur noch auf
const NODATA = 65535;                    // ausserhalb der Radar-Reichweite
const COLL = 'ch.meteoschweiz.ogd-radar-precip';
const BASE = () => (process.env.AFC_RADAR_STAC || 'https://data.geo.admin.ch').replace(/\/$/, '');

/** Dateiname «rzc263322020vl.001.h5» -> Zeit in ms (UTC): Jahr 26, Tag 332, 20:20. */
export function rzcTime(name) {
  const m = /^rzc(\d{2})(\d{3})(\d{2})(\d{2})vl\.\d{3}\.h5$/.exec(String(name || ''));
  if (!m) return NaN;
  const [, yy, doy, hh, mi] = m.map(Number);
  if (doy < 1 || doy > 366 || hh > 23 || mi > 59) return NaN;
  return Date.UTC(2000 + yy, 0, 1) + (doy - 1) * 86400000 + hh * 3600000 + mi * 60000;
}

/** Aus den Dateien eines Tages (oder mehrerer) die Bilder alle 10 Minuten, 2 Stunden zurück, vom neusten an gerechnet. */
export function pickFrames(files, { every = 10, back = 120, max = 13 } = {}) {
  const all = files.map(f => ({ ...f, t: rzcTime(f.name) })).filter(f => Number.isFinite(f.t) && f.href).sort((a, b) => a.t - b.t);
  if (!all.length) return [];
  const last = all.at(-1).t, byT = new Map(all.map(f => [f.t, f]));
  const out = [];
  for (let k = 0; k * every <= back && out.length < max; k++) {
    const f = byT.get(last - k * every * 60000);
    if (f) out.unshift({ time: Math.round(f.t / 1000), href: f.href });
  }
  return out;
}

/** Den zlib-Block finden, der genau nx·ny Float64-Werte ergibt, und als Raster (mm/h × 100, Uint16) zurückgeben. */
export function decodeRzc(buf, { nx = GRID.nx, ny = GRID.ny } = {}) {
  const want = nx * ny * 8;
  for (let i = 0; i < buf.length - 2; i++) {
    if (buf[i] !== 0x78 || ((buf[i] << 8) | buf[i + 1]) % 31) continue;
    let raw;
    try { raw = zlib.inflateSync(buf.subarray(i), { maxOutputLength: want + 1 }); } catch { continue; }
    if (raw.length !== want) continue;
    const g = new Uint16Array(nx * ny);
    let wet = 0;
    for (let k = 0; k < nx * ny; k++) {
      const v = raw.readDoubleBE(k * 8);
      if (!Number.isFinite(v)) { g[k] = NODATA; continue; }
      const c = Math.max(0, Math.min(65000, Math.round(v * 100)));
      g[k] = c; if (c >= 20) wet++;
    }
    return { nx, ny, g, wet };
  }
  throw new Error('Radarbild nicht lesbar (Format geändert?)');
}

/** WGS84 -> LV95 (Näherungsformeln von swisstopo, auf etwa 1 m genau). */
export function toLV95(lat, lon) {
  const p = (lat * 3600 - 169028.66) / 10000, l = (lon * 3600 - 26782.5) / 10000;
  const e = 2600072.37 + 211455.93 * l - 10938.51 * l * p - 0.36 * l * p * p - 44.54 * l * l * l;
  const n = 1200147.07 + 308807.95 * p + 3745.25 * l * l + 76.63 * p * p - 194.56 * l * l * p + 119.79 * p * p * p;
  return { e, n };
}

/** Wert (mm/h) an einem Punkt, weich zwischen den vier Nachbarzellen; null = ausserhalb, 0 = trocken. */
export function rateAt(R, e, n) {
  const fx = (e - GRID.e0) / GRID.d - 0.5, fy = (GRID.n0 - n) / GRID.d - 0.5;
  if (fx < -0.5 || fy < -0.5 || fx > R.nx - 0.5 || fy > R.ny - 0.5) return null;
  const x0 = Math.floor(fx), y0 = Math.floor(fy), ax = fx - x0, ay = fy - y0;
  let sum = 0, wsum = 0, any = false;
  for (const [dx, dy, w] of [[0, 0, (1 - ax) * (1 - ay)], [1, 0, ax * (1 - ay)], [0, 1, (1 - ax) * ay], [1, 1, ax * ay]]) {
    const x = Math.min(R.nx - 1, Math.max(0, x0 + dx)), y = Math.min(R.ny - 1, Math.max(0, y0 + dy));
    const v = R.g[y * R.nx + x];
    if (v === NODATA) continue;
    any = true; sum += w * v; wsum += w;
  }
  if (!any || wsum < 0.3) return null;
  return sum / wsum / 100;
}

// Farbskala in mm/h (an die bekannte Radarskala angelehnt): hellblau -> blau -> grün -> gelb -> orange -> rot -> violett
export const SCALE = [
  [0.2, [150, 200, 255, 150]], [0.6, [90, 160, 255, 175]], [1, [40, 110, 240, 190]], [2, [20, 180, 120, 200]],
  [4, [120, 210, 40, 210]], [6, [240, 230, 30, 220]], [10, [255, 170, 0, 230]], [20, [255, 90, 0, 235]],
  [40, [220, 20, 30, 240]], [60, [200, 0, 160, 245]], [100, [150, 60, 230, 250]]
];
export function colorOf(mmh) {
  if (!(mmh >= SCALE[0][0])) return null;
  for (let i = SCALE.length - 1; i >= 0; i--) if (mmh >= SCALE[i][0]) return SCALE[i][1];
  return null;
}

/** PNG (RGBA) ohne fremde Bibliothek. */
export function encodePng(w, h, rgba) {
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) { raw[y * (w * 4 + 1)] = 0; rgba.copy ? rgba.copy(raw, y * (w * 4 + 1) + 1, y * w * 4, (y + 1) * w * 4) : raw.set(rgba.subarray(y * w * 4, (y + 1) * w * 4), y * (w * 4 + 1) + 1); }
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(zlib.crc32(td) >>> 0);
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 6 })), chunk('IEND', Buffer.alloc(0))]);
}

const tile2lon = (x, z) => x / 2 ** z * 360 - 180;
const tile2lat = (y, z) => { const n = Math.PI - 2 * Math.PI * y / 2 ** z; return 180 / Math.PI * Math.atan(Math.sinh(n)); };
/** Liegt die Kachel ganz ausserhalb des Radarrasters? (Ecken grob in LV95) */
export function tileOutside(z, x, y) {
  const pts = [[tile2lat(y, z), tile2lon(x, z)], [tile2lat(y + 1, z), tile2lon(x + 1, z)], [tile2lat(y, z), tile2lon(x + 1, z)], [tile2lat(y + 1, z), tile2lon(x, z)]].map(([la, lo]) => toLV95(la, lo));
  const es = pts.map(p => p.e), ns = pts.map(p => p.n);
  return Math.max(...es) < GRID.e0 - 2000 || Math.min(...es) > GRID.e0 + GRID.nx * GRID.d + 2000 || Math.max(...ns) < GRID.n0 - GRID.ny * GRID.d - 2000 || Math.min(...ns) > GRID.n0 + 2000;
}
export const tileOk = (z, x, y) => [z, x, y].every(Number.isInteger) && z >= 0 && z <= RADAR_MAX_Z && x >= 0 && y >= 0 && x < 2 ** z && y < 2 ** z;

/** Eine 256er-Kachel aus dem Raster rechnen. */
export function renderTile(R, z, x, y) {
  const S = 256, px = Buffer.alloc(S * S * 4);
  for (let j = 0; j < S; j++) {
    const lat = tile2lat(y + (j + 0.5) / S, z);
    for (let i = 0; i < S; i++) {
      const { e, n } = toLV95(lat, tile2lon(x + (i + 0.5) / S, z));
      const c = colorOf(rateAt(R, e, n));
      if (c) px.set(c, (j * S + i) * 4);
    }
  }
  return encodePng(S, S, px);
}

const ymd = ms => new Date(ms).toISOString().slice(0, 10).replace(/-/g, '');

/** Radar-Dienst mit Zwischenspeicher: Bildliste (2 Minuten), Raster (letzte 16 Bilder), Kacheln (600). */
export function makeRadar({ get = httpGet, now = () => Date.now() } = {}) {
  let idx = null, idxAt = 0, idxReq = null;
  const grids = new Map(), gridReq = new Map(), tiles = new Map();
  async function dayFiles(day) {
    const j = await (await get(`${BASE()}/api/stac/v1/collections/${COLL}/items/${day}-ch`, { accept: 'application/json', timeoutMs: 30000 })).json();
    return Object.entries(j.assets || {}).filter(([k]) => k.startsWith('rzc')).map(([k, a]) => ({ name: k, href: a.href }));
  }
  async function info() {
    if (idx && now() - idxAt < 2 * 60000) return idx;
    idxReq ??= (async () => {
      const t = now(), days = [ymd(t)];
      if (new Date(t).getUTCHours() < 3) days.unshift(ymd(t - 86400000));
      const files = (await Promise.all(days.map(d => dayFiles(d).catch(() => [])))).flat();
      const frames = pickFrames(files);
      if (!frames.length) throw new Error('Kein Radarbild von MeteoSchweiz');
      if (t - frames.at(-1).time * 1000 > 45 * 60000) throw new Error('Radarbild von MeteoSchweiz ist veraltet');
      idx = { frames, source: RADAR_SOURCE }; idxAt = t;
      return idx;
    })().finally(() => { idxReq = null; });
    return idxReq;
  }
  async function grid(ts) {
    if (grids.has(ts)) return grids.get(ts);
    if (!gridReq.has(ts)) gridReq.set(ts, (async () => {
      const f = (await info()).frames.find(q => q.time === ts);
      if (!f) { const e = new Error('Radarbild nicht mehr verfügbar'); e.code = 404; throw e; }
      const r = await get(f.href, { accept: 'application/x-hdf5', timeoutMs: 30000 });
      const R = decodeRzc(Buffer.from(await r.arrayBuffer()));
      grids.set(ts, R);
      while (grids.size > 16) grids.delete(grids.keys().next().value);
      return R;
    })().finally(() => gridReq.delete(ts)));
    return gridReq.get(ts);
  }
  let empty = null;
  async function tile(ts, z, x, y) {
    if (tileOutside(z, x, y)) return (empty ??= encodePng(256, 256, Buffer.alloc(256 * 256 * 4)));
    const key = `${ts}/${z}/${x}/${y}`;
    if (tiles.has(key)) return tiles.get(key);
    const png = renderTile(await grid(ts), z, x, y);
    tiles.set(key, png);
    while (tiles.size > 600) tiles.delete(tiles.keys().next().value);
    return png;
  }
  /** Regen in der Nähe eines Punktes (km, Richtung), direkt aus dem Raster: genauer als über Kacheln. */
  async function near(lat, lon, radiusKm = 30, ts = null) {
    const { frames } = await info();
    const R = await grid(ts ?? frames.at(-1).time), c = toLV95(lat, lon);
    let best = null, cells = 0;
    const r = Math.ceil(radiusKm);
    const cx = (c.e - GRID.e0) / GRID.d - 0.5, cy = (GRID.n0 - c.n) / GRID.d - 0.5;
    for (let y = Math.max(0, Math.floor(cy - r)); y <= Math.min(R.ny - 1, Math.ceil(cy + r)); y++) for (let x = Math.max(0, Math.floor(cx - r)); x <= Math.min(R.nx - 1, Math.ceil(cx + r)); x++) {
      const v = R.g[y * R.nx + x];
      if (v === NODATA || v < 20) continue;
      const dx = x - cx, dy = y - cy, d = Math.hypot(dx, dy) * GRID.d / 1000;
      if (d > radiusKm) continue;
      cells++;
      if (!best || d < best.d) best = { d, deg: (Math.atan2(dx, -dy) * 180 / Math.PI + 360) % 360 };
    }
    return best ? { ...best, cells } : null;
  }
  return { info, grid, tile, near };
}
