// ECMWF direkt aus den offenen Daten (IFS 0,25°, CC BY 4.0) statt über Open-Meteo: der «zweite Blick» neben MeteoSchweiz.
// Quelle: gleiche Dateien bei Google Cloud und AWS, je Vorhersageschritt eine GRIB2-Datei mit Verzeichnis (.index).
// AFC holt je Feld nur den Anfang der Nachricht: Die Daten beginnen am Nordpol, die Schweiz liegt im ersten Viertel.
//
// Die Schritte liegen 3 Stunden auseinander. Dazwischen wird linear interpoliert (wie bei Open-Meteo), Regen gleichmässig
// auf die drei Stunden verteilt. Alles hier rechnet ohne Zusatzbibliothek, auch das Entpacken (CCSDS 121.0-B).
import { limiter } from './iconch.js';
import { isNum } from './util.js';

export const EC_SOURCE = 'ECMWF IFS 0,25° (offene Daten, CC BY 4.0)';
const SPIEGEL = () => (process.env.AFC_ECMWF_URL ? [process.env.AFC_ECMWF_URL] : ['https://storage.googleapis.com/ecmwf-open-data', 'https://ecmwf-forecasts.s3.eu-central-1.amazonaws.com']);
/** Spätestens so alt darf ein Lauf sein: neu alle 6 Stunden, 7 bis 9 Stunden später bereit. */
export const EC_FRISCH = 18 * 3600000;
const HOLEN = { u: ['10u'], v: ['10v'], g: ['10fg', '10fg3'], r: ['tp'], c: ['tcc'] };

/* ---------------------------------------------------------------- Entpacken */
const SE = (() => { const t = []; for (let i = 0; i < 13; i++) { const ms = t.length; for (let j = 0; j <= i; j++) t.push([i, ms]); } return t; })();
/**
 * CCSDS-121-Datenstrom (GRIB2-Packung 5.42) bis und mit Wert `bis` entpacken -> Uint32Array. p: { bits, block, rsi, flags }.
 * Wirft, wenn die Bytes vorher aufhören: Ein angeschnittener Strom ergibt nie erfundene Werte.
 */
export function ccsdsDecode(b, { bits: n, block: J, rsi, flags }, bis) {
  if (!(flags & 8) || flags & 1 || flags & 16 || n < 1 || n > 24) throw new Error('GRIB2: diese CCSDS-Art wird nicht unterstützt');
  const out = new Uint32Array(bis + 1 + J * 64), xmax = 2 ** n - 1, med = 2 ** (n - 1), idLen = n > 16 ? 5 : n > 8 ? 4 : 3, idMax = (1 << idLen) - 1, ende = b.length * 8;
  let pos = 0, o = 0;
  const bit = () => { if (pos >= ende) throw new RangeError('CCSDS: Daten zu kurz'); const x = (b[pos >> 3] >> (7 - (pos & 7))) & 1; pos++; return x; };
  const lies = k => { if (pos + k > ende) throw new RangeError('CCSDS: Daten zu kurz'); let x = 0; while (k > 0) { const frei = 8 - (pos & 7), m = Math.min(frei, k); x = x * (1 << m) + ((b[pos >> 3] >> (frei - m)) & ((1 << m) - 1)); pos += m; k -= m; } return x; };
  // Anzahl Nullen bis zur nächsten Eins, byteweise gezählt
  const fs = () => {
    let m = 0;
    for (;;) {
      if (pos >= ende) throw new RangeError('CCSDS: Daten zu kurz');
      const frei = 8 - (pos & 7), x = b[pos >> 3] & ((1 << frei) - 1);
      if (x) { const nullen = frei - (32 - Math.clz32(x)); pos += nullen + 1; return m + nullen; }
      m += frei; pos += frei;
    }
  };
  const d = new Uint32Array(rsi * J);
  while (o <= bis) {
    // ein Abschnitt (RSI): der erste Wert steht roh da, danach nur Unterschiede
    let i = 0, bl = 0;
    while (bl < rsi && o + i <= bis) {
      const id = lies(idLen), ref = bl === 0 ? 1 : 0, von = bl * J;
      let bloecke = 1;
      if (id === idMax) for (let k = 0; k < J; k++) d[von + k] = lies(n);
      else if (id === 0) {
        const zwei = bit(); if (ref) d[von] = lies(n);
        if (zwei) for (let k = ref; k < J;) { const c = fs(), s = SE[c]; if (!s) throw new Error('CCSDS: ungültiger Code'); const m = c - s[1]; if (!(k & 1)) d[von + k++] = s[0] - m; d[von + k++] = m; }
        else { const z = fs() + 1; bloecke = z === 5 ? Math.min(rsi - bl, 64 - bl % 64) : z > 5 ? z - 1 : z; d.fill(0, von + ref, von + bloecke * J); }
      } else {
        if (ref) d[von] = lies(n);
        for (let k = ref; k < J; k++) d[von + k] = fs();
        const kb = id - 1; if (kb) for (let k = ref; k < J; k++) d[von + k] = d[von + k] * 2 ** kb + lies(kb);
      }
      bl += bloecke; i = bl * J;
    }
    let x = d[0]; out[o] = x;
    const m = Math.min(i, bis + 1 - o);
    for (let k = 1; k < m; k++) {
      const v = d[k], h = Math.ceil(v / 2), mask = x < med ? 0 : xmax, platz = mask ? xmax - x : x;
      x = h <= platz ? (v & 1 ? x - h : x + h) : mask ? xmax - v : v;
      out[o + k] = x;
    }
    o += i;
  }
  return out.subarray(0, bis + 1);
}

/** Kopf einer ECMWF-Nachricht: Gitter und Packung. */
export function ecHead(buf) {
  const b = Buffer.from(buf); let p = 16; const h = {};
  if (b.toString('latin1', 0, 4) !== 'GRIB' || b[7] !== 2) throw new Error('keine GRIB2-Nachricht');
  const s16 = v => (v & 0x8000 ? -(v & 0x7fff) : v), s32 = v => (v & 0x80000000 ? -(v & 0x7fffffff) : v);
  while (p + 5 <= b.length) {
    const sl = b.readUInt32BE(p), sn = b[p + 4];
    if (sn === 7) { h.data = p + 5; return h; }
    if (sn === 3) Object.assign(h, { nx: b.readUInt32BE(p + 30), ny: b.readUInt32BE(p + 34), la0: s32(b.readUInt32BE(p + 46)) / 1e6, lo0: s32(b.readUInt32BE(p + 50)) / 1e6, dlo: b.readUInt32BE(p + 63) / 1e6, dla: b.readUInt32BE(p + 67) / 1e6, scan: b[p + 71], templ: b.readUInt16BE(p + 12) });
    if (sn === 5) Object.assign(h, { packung: b.readUInt16BE(p + 9), ref: b.readFloatBE(p + 11), e: s16(b.readUInt16BE(p + 15)), d: s16(b.readUInt16BE(p + 17)), bits: b[p + 19], flags: b[p + 21], block: b[p + 22], rsi: b.readUInt16BE(p + 23) });
    if (sn === 6 && b[p + 5] !== 255) throw new Error('GRIB2: Bitmap nicht erwartet');
    if (!(sl > 0)) break;
    p += sl;
  }
  throw new Error('GRIB2-Kopf unvollständig');
}
/** Zelle, in der ein Ort liegt (nächster Gitterpunkt). */
export const ecCell = (h, lat, lon) => Math.round((h.la0 - lat) / h.dla) * h.nx + ((Math.round((lon - h.lo0) / h.dlo) % h.nx) + h.nx) % h.nx;
/** Werte an den Orten aus dem Anfang einer Nachricht. */
export function ecValues(buf, pts) {
  const h = ecHead(buf);
  if (h.templ !== 0 || h.scan !== 0 || (h.bits && h.packung !== 42)) throw new Error('ECMWF: unerwartetes Gitter oder andere Packung');
  const cells = pts.map(p => ecCell(h, p.lat, p.lon)), f = v => (h.ref + v * 2 ** h.e) * 10 ** -h.d;
  if (!h.bits) return cells.map(() => f(0));
  const v = ccsdsDecode(buf.subarray(h.data), h, Math.max(...cells));
  return cells.map(c => f(v[c]));
}

/* ---------------------------------------------------------------- Holen */
async function hole(pfad, bereich) {
  let last;
  for (let i = 0; i < 4; i++) {
    const url = SPIEGEL()[i % SPIEGEL().length] + pfad;
    try {
      const r = await fetch(url, { headers: bereich ? { Range: `bytes=${bereich[0]}-${bereich[1]}` } : {}, signal: AbortSignal.timeout(30000) });
      if (r.status === 404) return null;
      if (r.ok) { const b = Buffer.from(await r.arrayBuffer()); return bereich && r.status === 200 ? b.subarray(bereich[0], bereich[1] + 1) : b; }
      last = new Error('HTTP ' + r.status);
    } catch (e) { last = e; }
    await new Promise(r => setTimeout(r, 400 * (i + 1)));
  }
  throw new Error('ECMWF: ' + (last?.message || 'nicht erreichbar'));
}
const name = (ref, h) => { const d = new Date(ref), t = d.toISOString().slice(0, 10).replace(/-/g, ''), z = String(d.getUTCHours()).padStart(2, '0'); return `/${t}/${z}z/ifs/0p25/${z === '00' || z === '12' ? 'oper' : 'scda'}/${t}${z}0000-${h}h-${z === '00' || z === '12' ? 'oper' : 'scda'}-fc`; };
const index = b => b.toString('utf8').split('\n').filter(Boolean).map(z => JSON.parse(z)).filter(x => x.levtype === 'sfc');
/** Neuster Lauf, der bis `bis` Stunden vollständig da ist. */
export async function ecLatest(now = Date.now(), bis = 120) {
  const s6 = 6 * 3600000;
  for (let ref = Math.floor((now - 5 * 3600000) / s6) * s6; now - ref < EC_FRISCH + s6; ref -= s6) if (await hole(name(ref, bis) + '.index')) return ref;
  return null;
}
/**
 * Prognose für Orte [{ id, lat, lon }] -> { ref, byId: { id: { t, wind_speed_10m, wind_gusts_10m, precipitation, cloud_cover } } }
 * auf Stunden ab Lauf, Wind in km/h. Fehlt ein Schritt, bleiben seine Stunden leer.
 */
export async function fetchEcmwf(points, { now = Date.now(), ref = null, bis = 120, run = limiter(8) } = {}) {
  ref ??= await ecLatest(now, bis);
  if (ref == null) throw new Error('ECMWF: kein vollständiger Lauf gefunden');
  const steps = Array.from({ length: bis / 3 + 1 }, (_, i) => i * 3), W = {}, fehler = [];
  await Promise.all(steps.map(async h => {
    W[h] = {};
    try {
      const ix = index(await run(() => hole(name(ref, h) + '.index')) || Buffer.alloc(0));
      await Promise.all(Object.entries(HOLEN).map(async ([k, ps]) => {
        const e = ix.find(x => ps.includes(x.param)); if (!e) return;
        const lies = teil => run(() => hole(name(ref, h) + '.grib2', [e._offset, e._offset + Math.ceil(e._length * teil) - 1]));
        try { W[h][k] = ecValues(await lies(0.4), points); } catch (err) { if (!(err instanceof RangeError)) throw err; W[h][k] = ecValues(await lies(1), points); }
      }));
    } catch (e) { fehler.push(`+${h} h: ${e.message}`); }
  }));
  if (fehler.length > steps.length / 4) throw new Error('ECMWF: ' + fehler[0]);
  const byId = {}, r1 = v => (isNum(v) ? Math.round(v * 10) / 10 : null), t = Array.from({ length: bis + 1 }, (_, h) => ref + h * 3600000);
  points.forEach((p, i) => {
    const at = (h, k) => W[h]?.[k]?.[i], wind = h => { const u = at(h, 'u'), v = at(h, 'v'); return isNum(u) && isNum(v) ? Math.hypot(u, v) * 3.6 : null; };
    const zw = f => t.map((_, h) => { const a = Math.floor(h / 3) * 3, x = f(a); if (h === a) return x; const y = f(a + 3); return isNum(x) && isNum(y) ? x + (y - x) * (h - a) / 3 : null; });
    const g = zw(h => (h === 0 ? null : isNum(at(h, 'g')) ? at(h, 'g') * 3.6 : null)), w = zw(wind);
    byId[p.id] = {
      t, wind_speed_10m: w.map(r1), wind_gusts_10m: g.map(r1), cloud_cover: zw(h => (isNum(at(h, 'c')) ? at(h, 'c') * 100 : null)).map(v => (isNum(v) ? Math.round(v) : null)),
      precipitation: t.map((_, h) => { if (h === 0) return 0; const b = Math.ceil(h / 3) * 3, x = at(b - 3, 'r') ?? (b === 3 ? 0 : null), y = at(b, 'r'); return isNum(x) && isNum(y) ? r1(Math.max(0, y - x) * 1000 / 3) : null; })
    };
  });
  return { ref, byId, fehler };
}
