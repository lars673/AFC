// Satellitenbild «Wolken jetzt» (EUMETSAT, Meteosat-12 FCI und Meteosat-11 SEVIRI, «Quelle: EUMETSAT»).
// Bei Tag alle 10 Minuten ein sichtbares Bild mit 500 m Auflösung (vis06_hrfi) und dazu das «Snow RGB» (1 km), das Wolken
// von Schnee unterscheidet (die Wolkenmaske clm, 3 km, hält im Winter verschneite Alpen oft für Wolken und bleibt nur Ersatz).
// Die App legt beides zusammen: nur wo Wolken sind, zeigt sie das Bild. Dazu ein Film der letzten zwei Stunden (filmTimes).
// Ausschnitt = Geländeraster (lib/terrain-grid.bin), damit Karte und 3D das Bild ohne Umrechnung über das Gelände legen.
import { httpGet } from './http.js';
import { solarPosition } from './util.js';
import { decodePng } from './gewitter.js';

const BASE = () => process.env.AFC_SAT_URL || 'https://view.eumetsat.int/geoserver';
export const SAT_SOURCE = 'EUMETSAT (Meteosat, Wolkenmaske)';
// snow: «Snow RGB» von Meteosat-12 (1,6 µm): Schnee rot, Wolken weiss bis hellblau. Unterscheidet im Winter viel besser als die Maske.
export const LAYERS = { vis: { name: 'mtg_fd:vis06_hrfi', step: 10 }, clm: { name: 'msg_fes:clm', step: 15 }, snow: { name: 'mtg_fd:rgb_snow', step: 10 } };
const SUN_MIN = 12;                   // darunter ist das sichtbare Bild zu dunkel und die Wolkenmaske hält Schnee und Schatten für Wolken

/**
 * Wolkenbild für die App in einem einzigen kleinen PNG statt drei grossen (vorher rund 1,8 MB je Bild, jetzt meist 20–200 KB).
 * Rot = Helligkeit aus dem sichtbaren Bild (nur wo Wolken sind, sonst 0), Grün = Wolkenanteil 0–255.
 * Gleiche Rechnung wie vorher in der App (satPrep): Snow RGB «Blau hoch und mindestens so stark wie Rot» = Wolke,
 * ohne Snow RGB die Wolkenmaske (Rot 40 = klar, 220 = Wolke). Wo keine Wolke ist, malt die App ohnehin nichts.
 * vis/snow/clm: { w, h, rgba } (decodePng), snow oder clm darf fehlen.
 */
export function composeClouds(vis, snow, clm) {
  const m = snow || clm;
  if (!m) throw new Error('Wolkenmaske nicht verfügbar');
  const { w, h } = vis, n = w * h, out = new Uint8Array(n * 3), cl = v => Math.max(0, Math.min(1, v));
  const at = (img, x, y) => (Math.min(img.h - 1, Math.floor(y * img.h / h)) * img.w + Math.min(img.w - 1, Math.floor(x * img.w / w))) * 4;
  for (let y = 0, j = 0; y < h; y++) for (let x = 0; x < w; x++, j++) {
    const i = at(m, x, y), r = m.rgba[i], b = m.rgba[i + 2];
    const c = Math.round(255 * (snow ? cl((b - 175) / 60) * cl((b - r + 25) / 40) : cl((r - 40) / 180)));
    out[j * 3] = c ? vis.rgba[j * 4] : 0; out[j * 3 + 1] = c;
  }
  return { w, h, rgb: out };
}

/** RGB-PNG schreiben (8 Bit, Filter «Sub» je Zeile: die vielen leeren Flächen packen dann sehr klein). */
export async function encodePngRgb(w, h, rgb) {
  const zlib = await import('node:zlib');
  const stride = w * 3, raw = Buffer.alloc(h * (stride + 1));
  for (let y = 0; y < h; y++) {
    const o = y * (stride + 1), s = y * stride; raw[o] = 1;
    for (let x = 0; x < stride; x++) raw[o + 1 + x] = (rgb[s + x] - (x >= 3 ? rgb[s + x - 3] : 0)) & 255;
  }
  const crcT = new Int32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c; });
  const crc = b => { let c = -1; for (const v of b) c = crcT[(c ^ v) & 255] ^ (c >>> 8); return (c ^ -1) >>> 0; };
  const chunk = (t, d) => { const len = Buffer.alloc(4), td = Buffer.concat([Buffer.from(t, 'latin1'), d]), c = Buffer.alloc(4); len.writeUInt32BE(d.length); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

/** Letzte verfügbare Zeit einer Ebene aus deren GetCapabilities (Standardwert der Zeitdimension). */
export function parseDefaultTime(xml) {
  const m = /<Dimension[^>]*name="time"[^>]*default="([^"]+)"/.exec(String(xml || ''));
  const t = m ? Date.parse(m[1]) : NaN;
  return Number.isFinite(t) ? t : null;
}

/** Jüngster Zeitpunkt (Raster step Minuten, nicht nach latest), an dem die Sonne über der Gegend genug hoch steht. */
export function lastDaylight(latest, grid, step = 10, now = latest) {
  const lat = grid.la0 + (grid.ny - 1) * grid.dla / 2, lon = grid.lo0 + (grid.nx - 1) * grid.dlo / 2;
  let t = Math.floor(Math.min(latest, now) / (step * 60000)) * step * 60000;
  for (let i = 0; i < 24 * 6 * 2; i++, t -= step * 60000) if (solarPosition(t, lat, lon).elevationDeg >= SUN_MIN) return t;
  return null;
}

/** Zeit der Wolkenmaske, die zum sichtbaren Bild passt (gleich oder kurz davor). */
export const clmFor = (tVis, latestClm) => Math.min(latestClm, Math.floor(tVis / (15 * 60000)) * 15 * 60000);

/** Bilder für den Film der letzten span Minuten bis tVis: alle 10 Minuten, nur bei genug Sonne. Älteste zuerst, je mit passender Wolkenmaske. */
export function filmTimes(tVis, latestClm, grid, span = 120) {
  const lat = grid.la0 + (grid.ny - 1) * grid.dla / 2, lon = grid.lo0 + (grid.nx - 1) * grid.dlo / 2, out = [];
  for (let t = tVis - span * 60000; t <= tVis; t += 10 * 60000) if (solarPosition(t, lat, lon).elevationDeg >= SUN_MIN) out.push({ vis: t, clm: clmFor(t, latestClm) });
  return out;
}

/** GetMap-Adresse für den ganzen Ausschnitt des Geländerasters (Pixel = Rastermitte, daher halber Schritt Rand). */
export function mapUrl(layer, t, grid, scale = 2) {
  const s = grid.la0 - grid.dla / 2, w = grid.lo0 - grid.dlo / 2, n = grid.la0 + (grid.ny - 0.5) * grid.dla, e = grid.lo0 + (grid.nx - 0.5) * grid.dlo;
  const q = new URLSearchParams({ service: 'WMS', version: '1.3.0', request: 'GetMap', layers: LAYERS[layer].name, styles: '', crs: 'EPSG:4326', bbox: [s, w, n, e].map(v => v.toFixed(5)).join(','), width: String(grid.nx * scale), height: String(grid.ny * scale), format: 'image/png', time: new Date(t).toISOString().replace('.000Z', 'Z') });
  return `${BASE()}/wms?${q}`;
}

export function createSat(grid) {
  const st = { at: 0, info: null, err: null, imgs: new Map(), busy: null, run: 0, wait: [] };
  // höchstens 4 Abrufe gleichzeitig bei EUMETSAT (der Film fragt 3 Ebenen × 13 Bilder auf einmal)
  const slot = async () => { if (st.run >= 4) await new Promise(r => st.wait.push(r)); st.run++; };
  const free = () => { st.run--; st.wait.shift()?.(); };
  const caps = async layer => {
    const [ns, name] = LAYERS[layer].name.split(':');
    const r = await httpGet(`${BASE()}/${ns}/${name}/ows?service=WMS&version=1.3.0&request=GetCapabilities`, { accept: 'application/xml', timeoutMs: 30000 });
    const t = parseDefaultTime(await r.text());
    if (!t) throw new Error('EUMETSAT: keine Zeit für ' + layer);
    return t;
  };
  /** { vis, clm, latest, day } (ms); höchstens alle 5 Minuten neu gefragt. */
  async function info(now = Date.now()) {
    if (st.info && now - st.at < 5 * 60000) return st.info;
    st.busy ??= (async () => {
      try {
        const [lv, lc] = await Promise.all([caps('vis'), caps('clm')]);
        const vis = lastDaylight(lv, grid, 10, now);
        if (!vis) throw new Error('kein Tageslichtbild in den letzten zwei Tagen');
        st.info = { vis, clm: clmFor(vis, lc), latest: lv, day: vis === Math.floor(lv / 600000) * 600000, frames: filmTimes(vis, lc, grid) };
        st.at = Date.now(); st.err = null;
        return st.info;
      } catch (e) { st.err = e.message; if (st.info) return st.info; throw e; }
      finally { st.busy = null; }
    })();
    return st.busy;
  }
  /** PNG einer Ebene zur Zeit t (Buffer), im Speicher gehalten (höchstens 60 Bilder: der Film braucht 3 Ebenen × 13). */
  async function image(layer, t) {
    if (!LAYERS[layer]) throw Object.assign(new Error('unbekannte Ebene'), { code: 400 });
    const k = layer + t, hit = st.imgs.get(k);
    if (hit) return hit;
    const p = (async () => {
      await slot();
      try {
        const r = await httpGet(mapUrl(layer, t, grid), { accept: 'image/png', timeoutMs: 45000 });
        const ct = r.headers.get('content-type') || '';
        if (!ct.startsWith('image/png')) throw new Error('EUMETSAT lieferte kein Bild');
        return Buffer.from(await r.arrayBuffer());
      } finally { free(); }
    })();
    st.imgs.set(k, p);
    p.catch(() => st.imgs.delete(k));
    while (st.imgs.size > 60) st.imgs.delete(st.imgs.keys().next().value);
    return p;
  }
  /** Zusammengesetztes Wolkenbild (composeClouds) zur Bildzeit tVis mit der Wolkenmaske tClm, im Speicher gehalten. */
  async function clouds(tVis, tClm) {
    const k = 'wolken' + tVis + '-' + tClm, hit = st.imgs.get(k);
    if (hit) return hit;
    const p = (async () => {
      const [v, sn] = await Promise.all([image('vis', tVis), image('snow', tVis).catch(() => null)]);
      const cm = sn ? null : await image('clm', tClm).catch(() => null);
      const dec = b => (b ? decodePng(b) : null);
      const c = composeClouds(await dec(v), await dec(sn), await dec(cm));
      return encodePngRgb(c.w, c.h, c.rgb);
    })();
    st.imgs.set(k, p);
    p.catch(() => st.imgs.delete(k));
    return p;
  }
  return { info, image, clouds, status: () => ({ at: st.at || null, error: st.err, vis: st.info?.vis ?? null }) };
}
