// Gewitter jetzt: Zellen aus dem Regenradar von MeteoSchweiz (alle 5 Minuten, 1 km) und Blitze vom Lightning Imager
// auf Meteosat Third Generation (EUMETSAT, alle 5 Minuten, etwa 15 Minuten Verzug, Level-2-Produkt «Accumulated Flash
// Area», CC BY 4.0, auch kommerziell). Daraus: wo eine Zelle ist, ob sie blitzt, wohin und wie schnell sie zieht.
//
// Reine Funktionen (Zellen finden, verfolgen, Abstand und Richtung zu einem Punkt) laufen auch im Browser (AFC Go),
// der Server holt die Daten (makeGewitter).

export const LI_SOURCE = 'EUMETSAT (Meteosat Third Generation, Lightning Imager)';
export const CELL_MMH = 8;          // ab hier ein Schauer-/Gewitterkern (Radar, mm/h)
export const STRONG_MMH = 40;       // so viel Regen fällt fast nur in Gewittern
export const LI_BBOX = Object.freeze({ w: 5.0, s: 45.3, e: 11.5, n: 48.3, px: 325, py: 150 });
const R2D = 180 / Math.PI;
/** Abstand in km (eigene Kopie, damit die Datei ohne weitere Module im Browser läuft). */
export function haversineKm(la1, lo1, la2, lo2) {
  const f1 = la1 / R2D, f2 = la2 / R2D, df = f2 - f1, dl = (lo2 - lo1) / R2D;
  const a = Math.sin(df / 2) ** 2 + Math.cos(f1) * Math.cos(f2) * Math.sin(dl / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(a)));
}

/** LV95 -> WGS84 (Näherungsformeln von swisstopo, auf etwa 1 m genau). */
export function fromLV95(e, n) {
  const y = (e - 2600000) / 1e6, x = (n - 1200000) / 1e6;
  const l = 2.6779094 + 4.728982 * y + 0.791484 * y * x + 0.1306 * y * x * x - 0.0436 * y * y * y;
  const p = 16.9023892 + 3.238272 * x - 0.270978 * y * y - 0.002528 * x * x - 0.0447 * y * y * x - 0.014 * x * x * x;
  return { lat: p * 100 / 36, lon: l * 100 / 36 };
}

/** Kompassrichtung (Grad) von a nach b. */
export function bearing(a, b) {
  const f1 = a.lat / R2D, f2 = b.lat / R2D, dl = (b.lon - a.lon) / R2D;
  const y = Math.sin(dl) * Math.cos(f2), x = Math.cos(f1) * Math.sin(f2) - Math.sin(f1) * Math.cos(f2) * Math.cos(dl);
  return (Math.atan2(y, x) * R2D + 360) % 360;
}
const DIRS = ['Norden', 'Nordosten', 'Osten', 'Südosten', 'Süden', 'Südwesten', 'Westen', 'Nordwesten'];
const DIRS_TO = ['nach Norden', 'nach Nordosten', 'nach Osten', 'nach Südosten', 'nach Süden', 'nach Südwesten', 'nach Westen', 'nach Nordwesten'];
export const dirName = deg => DIRS[Math.round(((deg % 360) + 360) % 360 / 45) % 8];
export const dirTo = deg => DIRS_TO[Math.round(((deg % 360) + 360) % 360 / 45) % 8];

/**
 * Zellen im Radarraster: zusammenhängende Flächen ab CELL_MMH (mindestens 3 km²). R: { nx, ny, g (mm/h × 100, 65535 = keine Daten) },
 * grid: { e0, n0, d }. Ergebnis: [{ lat, lon, max, area, r }] (r: Radius einer gleich grossen Kreisfläche, km).
 */
export function findCells(R, grid, { min = CELL_MMH, minArea = 3 } = {}) {
  const { nx, ny, g } = R, seen = new Uint8Array(nx * ny), thr = Math.round(min * 100), out = [];
  const stack = [];
  for (let k = 0; k < nx * ny; k++) {
    if (seen[k] || g[k] === 65535 || g[k] < thr) continue;
    let sw = 0, se = 0, sn = 0, max = 0, area = 0;
    stack.push(k); seen[k] = 1;
    while (stack.length) {
      const q = stack.pop(), x = q % nx, y = (q - x) / nx, v = g[q] / 100;
      area++; max = Math.max(max, v);
      const w = v;                                   // nach Regenmenge gewichtet: der Mittelpunkt liegt im Kern
      sw += w; se += w * (grid.e0 + (x + 0.5) * grid.d); sn += w * (grid.n0 - (y + 0.5) * grid.d);
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const X = x + dx, Y = y + dy; if (X < 0 || Y < 0 || X >= nx || Y >= ny) continue;
        const j = Y * nx + X; if (seen[j] || g[j] === 65535 || g[j] < thr) continue;
        seen[j] = 1; stack.push(j);
      }
    }
    const km2 = area * (grid.d / 1000) ** 2;
    if (km2 < minArea) continue;
    out.push({ ...fromLV95(se / sw, sn / sw), max: Math.round(max), area: Math.round(km2), r: Math.round(Math.sqrt(km2 / Math.PI) * 10) / 10 });
  }
  return out.sort((a, b) => b.max - a.max);
}

/** Zug der Zellen: jede jetzige Zelle bekommt die nächste frühere (höchstens 25 km, dt Minuten früher). Tempo km/h, Richtung (wohin). */
export function trackCells(now, before, dtMin) {
  if (!before?.length || !(dtMin > 0)) return now;
  const maxKm = Math.max(8, 25 * dtMin / 10);
  return now.map(c => {
    let best = null, bd = Infinity;
    for (const b of before) { const d = haversineKm(c.lat, c.lon, b.lat, b.lon); if (d < bd) { bd = d; best = b; } }
    if (!best || bd > maxKm) return c;
    const speed = bd / (dtMin / 60);
    if (speed < 3) return { ...c, speed: 0 };                     // steht praktisch
    return { ...c, speed: Math.round(Math.min(90, speed)), toward: Math.round(bearing(best, c)) };
  });
}

/**
 * Blitzbild (WMS-PNG des Lightning Imagers, RGBA) -> Blitzpunkte [{ lat, lon, n }]. Die Farbe läuft von hellgelb (1 Blitz in
 * 5 Minuten) bis dunkelrot (20 und mehr); n wird aus dem Grünanteil geschätzt.
 */
export function lightningPoints(rgba, w, h, bbox = LI_BBOX) {
  const out = [];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 4; if (rgba[i + 3] < 40) continue;
    const t = Math.max(0, Math.min(1, 1 - rgba[i + 1] / 250));
    out.push({ lat: bbox.n - (y + 0.5) / h * (bbox.n - bbox.s), lon: bbox.w + (x + 0.5) / w * (bbox.e - bbox.w), n: Math.max(1, Math.round(10 ** (t * Math.log10(20)))) });
  }
  return out;
}

/**
 * Zellen und Blitze zusammenführen. Eine Zelle gilt als Gewitter, wenn es in ihrer Nähe (Radius + 6 km) in den letzten Minuten
 * blitzte oder ihr Kern sehr stark regnet. Blitze ohne Radarzelle (ausserhalb der Radarreichweite) werden eigene Gewitter.
 */
export function mergeStorms(cells, flashes) {
  const used = new Set();
  const out = cells.map(c => {
    let n = 0;
    flashes.forEach((f, i) => { if (haversineKm(c.lat, c.lon, f.lat, f.lon) <= c.r + 6) { n += f.n; used.add(i); } });
    return { ...c, flashes: n, kind: n > 0 || c.max >= STRONG_MMH ? 'gewitter' : 'schauer' };
  });
  // übrige Blitze: in Gruppen zu 10 km zusammenfassen
  const rest = flashes.filter((_, i) => !used.has(i)), groups = [];
  for (const f of rest) {
    const g = groups.find(q => haversineKm(q.lat, q.lon, f.lat, f.lon) <= 10);
    if (g) { g.sl += f.lat * f.n; g.so += f.lon * f.n; g.n += f.n; g.lat = g.sl / g.n; g.lon = g.so / g.n; }
    else groups.push({ lat: f.lat, lon: f.lon, sl: f.lat * f.n, so: f.lon * f.n, n: f.n });
  }
  for (const g of groups) out.push({ lat: g.lat, lon: g.lon, max: null, area: null, r: 3, flashes: g.n, kind: 'gewitter' });
  return out;
}

/**
 * Nächstes Gewitter (oder starker Schauer) zu einem Punkt: Abstand zum Rand (km), Richtung, ob es näher kommt und wann
 * es da sein könnte. storms: Ergebnis von mergeStorms (+ trackCells). Ohne Gewitter in maxKm: null.
 */
export function stormNear(storms, lat, lon, { maxKm = 40, kinds = ['gewitter'] } = {}) {
  let best = null;
  for (const s of storms || []) {
    if (!kinds.includes(s.kind)) continue;
    const dc = haversineKm(lat, lon, s.lat, s.lon), d = Math.max(0, dc - (s.r || 0));
    if (d > maxKm) continue;
    const from = bearing({ lat, lon }, s);                       // wo das Gewitter liegt (vom Punkt aus)
    let closing = 0, eta = null;
    if (s.speed > 0 && Number.isFinite(s.toward)) {
      // Anteil der Zugbewegung, die auf den Punkt zu zeigt (Gegenrichtung von «from»)
      closing = s.speed * Math.cos(((s.toward - (from + 180)) % 360) / R2D);
      if (closing > 3) eta = Math.round(d / closing * 60);
    }
    const c = { ...s, km: Math.round(d * 10) / 10, from: Math.round(from), closing: Math.round(closing), eta, approaching: closing > 3 };
    // das gefährlichste zuerst: nah und kommt näher
    const rank = d - (c.approaching ? 6 : 0);
    if (!best || rank < best.rank) best = { ...c, rank };
  }
  if (!best) return null;
  delete best.rank;
  return best;
}

/** Ein Satz für den Piloten: «Gewitter 4 km im Südwesten, zieht auf dich zu (in etwa 10 Minuten da)». */
export function stormText(n) {
  if (!n) return '';
  const where = n.km < 1 ? 'direkt bei dir' : `${n.km < 10 ? n.km.toFixed(n.km < 3 ? 1 : 0) : Math.round(n.km)} km im ${dirName(n.from)}`;
  const what = n.kind === 'gewitter' ? 'Gewitter' : 'Starker Schauer';
  let move = '';
  if (n.approaching) move = `, zieht auf dich zu${n.eta != null && n.eta <= 90 ? ` (in etwa ${Math.max(5, Math.round(n.eta / 5) * 5)} Minuten da)` : ''}`;
  else if (n.speed > 0 && Number.isFinite(n.toward)) move = `, zieht ${dirTo(n.toward)}`;
  return `${what} ${where}${move}`;
}

/** Warnstufe für einen Punkt: 'danger' (≤ 10 km oder kommt in ≤ 30 min), 'warn' (≤ 25 km), sonst null. */
export function stormLevelNow(n) {
  if (!n) return null;
  if (n.km <= 10 || (n.approaching && n.eta != null && n.eta <= 30)) return 'danger';
  if (n.km <= 25) return 'warn';
  return null;
}

/* ---------------------------------------------------------------- PNG lesen (nur 8 Bit RGB/RGBA, wie es der WMS liefert) */
export async function decodePng(buf) {
  const zlib = await import('node:zlib');
  if (buf.readUInt32BE(0) !== 0x89504e47) throw new Error('kein PNG');
  let i = 8, w = 0, h = 0, ct = 0, bd = 0; const idat = [];
  while (i < buf.length) {
    const len = buf.readUInt32BE(i), type = buf.toString('latin1', i + 4, i + 8);
    if (type === 'IHDR') { w = buf.readUInt32BE(i + 8); h = buf.readUInt32BE(i + 12); bd = buf[i + 16]; ct = buf[i + 17]; }
    else if (type === 'IDAT') idat.push(buf.subarray(i + 8, i + 8 + len));
    else if (type === 'IEND') break;
    i += 12 + len;
  }
  if (bd !== 8 || (ct !== 6 && ct !== 2)) throw new Error('PNG-Format nicht unterstützt');
  const bpp = ct === 6 ? 4 : 3, stride = w * bpp, raw = zlib.inflateSync(Buffer.concat(idat));
  const px = Buffer.alloc(h * stride), out = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)], src = y * (stride + 1) + 1, dst = y * stride;
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? px[dst + x - bpp] : 0, b = y ? px[dst - stride + x] : 0, c = x >= bpp && y ? px[dst - stride + x - bpp] : 0;
      let v = raw[src + x];
      if (f === 1) v += a; else if (f === 2) v += b; else if (f === 3) v += (a + b) >> 1;
      else if (f === 4) { const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c); v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
      px[dst + x] = v & 255;
    }
  }
  for (let k = 0; k < w * h; k++) { out[k * 4] = px[k * bpp]; out[k * 4 + 1] = px[k * bpp + 1]; out[k * 4 + 2] = px[k * bpp + 2]; out[k * 4 + 3] = bpp === 4 ? px[k * bpp + 3] : 255; }
  return { w, h, rgba: out };
}

/* ---------------------------------------------------------------- Dienst (Server) */
const LI_BASE = () => (process.env.AFC_LI_URL || 'https://view.eumetsat.int/geoserver').replace(/\/$/, '');

/**
 * radar: makeRadar()-Dienst (info, grid), get: httpGet. Ergebnis von now(): { time, liTime, storms, source } und höchstens alle
 * 2 Minuten neu gerechnet. Fällt eine Quelle aus, kommt die andere trotzdem (ehrlich: liOk/radarOk).
 */
export function makeGewitter({ radar, get, grid, now = () => Date.now() }) {
  let last = null, lastAt = 0, req = null;
  async function liFrames() {
    const cap = await (await get(`${LI_BASE()}/mtg_fd/li_afa/ows?service=WMS&version=1.3.0&request=GetCapabilities`, { timeoutMs: 15000 })).text();
    const m = /<Dimension name="time"[^>]*default="([^"]+)"/.exec(cap);
    if (!m) throw new Error('Blitzdaten: keine Zeit');
    const t1 = Date.parse(m[1]);
    if (!(now() - t1 < 60 * 60000)) throw new Error('Blitzdaten veraltet');
    const B = LI_BBOX, pts = [];
    // die letzten 15 Minuten (3 Bilder zu 5 Minuten)
    await Promise.all([0, 1, 2].map(async k => {
      const t = new Date(t1 - k * 5 * 60000).toISOString().replace('.000Z', 'Z');
      const url = `${LI_BASE()}/ows?service=WMS&version=1.3.0&request=GetMap&layers=mtg_fd:li_afa&styles=&crs=EPSG:4326&bbox=${B.s},${B.w},${B.n},${B.e}&width=${B.px}&height=${B.py}&format=image/png&transparent=true&time=${t}`;
      const r = await get(url, { accept: 'image/png', timeoutMs: 20000 });
      const { w, h, rgba } = await decodePng(Buffer.from(await r.arrayBuffer()));
      pts.push(...lightningPoints(rgba, w, h, B));
    }));
    return { time: t1, pts };
  }
  async function radarCells() {
    const { frames } = await radar.info(), f1 = frames.at(-1), f0 = frames.at(-2);
    const R1 = await radar.grid(f1.time), c1 = findCells(R1, grid);
    let c0 = null, dt = 0;
    if (f0) { try { c0 = findCells(await radar.grid(f0.time), grid); dt = (f1.time - f0.time) / 60; } catch { /* nur ohne Zug */ } }
    return { time: f1.time * 1000, cells: trackCells(c1, c0, dt) };
  }
  async function compute() {
    const [rc, li] = await Promise.allSettled([radarCells(), liFrames()]);
    const cells = rc.status === 'fulfilled' ? rc.value.cells : [], pts = li.status === 'fulfilled' ? li.value.pts : [];
    if (rc.status !== 'fulfilled' && li.status !== 'fulfilled') throw rc.reason;
    return {
      time: rc.status === 'fulfilled' ? rc.value.time : null, liTime: li.status === 'fulfilled' ? li.value.time : null,
      radarOk: rc.status === 'fulfilled', liOk: li.status === 'fulfilled',
      storms: mergeStorms(cells, pts).filter(s => s.kind === 'gewitter' || s.max >= 15).slice(0, 60),
      source: ['MeteoSchweiz (Radar)', LI_SOURCE]
    };
  }
  async function current() {
    if (last && now() - lastAt < 2 * 60000) return last;
    req ??= compute().then(v => { last = v; lastAt = now(); return v; }).finally(() => { req = null; });
    try { return await req; } catch (e) { if (last && now() - lastAt < 15 * 60000) return last; throw e; }
  }
  return { current };
}
