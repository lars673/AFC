/**
 * Geländewind ausserhalb des Berner Oberlands: Kacheln von rund 22 x 18 km um die Startplätze (tools/wind/region.py,
 * WindNinja Impuls-Modus mit OpenFOAM), im Speicher unter wind/v1/. Hier entsteht daraus der Ausschnitt einer Szene,
 * im gleichen Format wie lib/wn.js slice(). Kacheln überlappen und werden zum Rand weich überblendet, das bisherige Feld
 * (wn/wind.bin) füllt, wo es reicht. Wo nichts gerechnet ist, steht der Faktor 0 (Kopf: loch = 1).
 */
import zlib from 'node:zlib';
import { load } from './wn.js';

const COS = new Float32Array(256), SIN = new Float32Array(256);
for (let i = 0; i < 256; i++) { const a = (i > 127 ? i - 256 : i) * Math.PI / 180; COS[i] = Math.cos(a); SIN[i] = Math.sin(a); }
const LA = 111.32, weich = x => { const w = Math.min(1, Math.max(0, x)); return w * w * (3 - 2 * w); };

/** get(name) -> Buffer | null, z. B. aus dem Speicher. */
export function createKacheln(get, { max = 12 } = {}) {
  const mem = new Map(); let liste = null, bis = 0;
  async function namen() {
    if (liste && Date.now() < bis) return liste;
    bis = Date.now() + 10 * 60000;
    try { const b = await get('liste.json'); liste = b ? JSON.parse(b.toString()).filter(k => /^\d{4}_\d{4}$/.test(k)) : liste || []; } catch { liste ||= []; }
    return liste;
  }
  function kachel(k) {
    if (mem.has(k)) { const p = mem.get(k); mem.delete(k); mem.set(k, p); return p; }
    const p = (async () => {
      const z = await get(k + '.wn'); if (!z) return null;
      const b = zlib.gunzipSync(z), hl = b.readUInt32LE(0), h = JSON.parse(b.subarray(4, 4 + hl)), d = b.subarray(4 + hl);
      if (d.length !== h.nx * h.ny * h.dirs * 2) throw new Error('Windkachel unvollständig: ' + k);
      return { h, d };
    })();
    mem.set(k, p); p.catch(() => mem.delete(k));
    while (mem.size > max) mem.delete(mem.keys().next().value);
    return p;
  }
  /** Ausschnitt b = [süd, west, nord, ost] oder null, wenn dort keine neue Kachel liegt. */
  async function slice(root, b, n = 200) {
    const basis = load(root), B = basis?.meta;
    if (B && b[0] >= B.la0 && b[1] >= B.lo0 && b[2] <= B.la0 + (B.ny - 1) * B.dla && b[3] <= B.lo0 + (B.nx - 1) * B.dlo) return null;   // liegt ganz im bisherigen Feld
    const lage = (await namen()).map(k => { const [a, o] = k.split('_').map(x => x / 100); return { k, f: Math.max(0, Math.min(b[2], a + 0.16) - Math.max(b[0], a)) * Math.max(0, Math.min(b[3], o + 0.29) - Math.max(b[1], o)) }; }).filter(x => x.f > 0).sort((x, y) => y.f - x.f);
    const K = (await Promise.all(lage.map(x => kachel(x.k)))).filter(Boolean);
    if (!K.length) return null;
    // Raster der wichtigsten Kachel weiterführen: dort kommen die Werte ohne Umrechnen
    const { la0, lo0, dla, dlo, dirs, fScale, speed, src } = K[0].h, st = Math.max(1, Math.ceil(Math.max((b[2] - b[0]) / dla, (b[3] - b[1]) / dlo) / (n - 2)));
    const y0 = Math.floor((b[0] - la0) / dla), x0 = Math.floor((b[1] - lo0) / dlo), ny = Math.ceil(((b[2] - la0) / dla - y0) / st) + 1, nx = Math.ceil(((b[3] - lo0) / dlo - x0) / st) + 1, N = nx * ny;
    const lagen = [...K.map(({ h, d }) => ({ h, d, rand: true })), ...(basis ? [{ h: B, d: basis.buf, rand: false }] : [])].map(q => {
      const idx = new Int32Array(N).fill(-1), w = new Float32Array(N);
      for (let y = 0; y < ny; y++) {
        const la = la0 + (y0 + y * st) * dla, j = Math.round((la - q.h.la0) / q.h.dla);
        if (j < 0 || j >= q.h.ny) continue;
        for (let x = 0; x < nx; x++) {
          const lo = lo0 + (x0 + x * st) * dlo, i = Math.round((lo - q.h.lo0) / q.h.dlo);
          if (i < 0 || i >= q.h.nx) continue;
          const r = Math.min(Math.min(j, q.h.ny - 1 - j) * q.h.dla * LA, Math.min(i, q.h.nx - 1 - i) * q.h.dlo * LA * Math.cos(la * Math.PI / 180));
          const g = q.rand ? weich(r / 2 - 0.25) : 1;       // am Rand rechnet OpenFOAM unsauber, wie in tools/windninja.py
          if (g > 0) { idx[y * nx + x] = j * q.h.nx + i; w[y * nx + x] = g; }
        }
      }
      return { ...q, idx, w, M: q.h.nx * q.h.ny };
    });
    const neu = lagen.filter(q => q.rand), alt = lagen.find(q => !q.rand), summe = new Float32Array(N); let voll = 0;
    for (const q of neu) for (let i = 0; i < N; i++) summe[i] += q.w[i];
    for (let i = 0; i < N; i++) if (summe[i] > 0 || alt?.idx[i] >= 0) voll++;
    const kopf = Buffer.from(JSON.stringify({ la0: la0 + y0 * dla, lo0: lo0 + x0 * dlo, dla: dla * st, dlo: dlo * st, nx, ny, dirs, speed, fScale, src, loch: 1, anteil: Math.round(voll / N * 100) / 100 }));
    const out = Buffer.alloc(4 + kopf.length + N * dirs * 2); out.writeUInt32LE(kopf.length, 0); kopf.copy(out, 4);
    const o0 = 4 + kopf.length;
    for (let r = 0; r < dirs; r++) for (let i = 0; i < N; i++) {
      let c = 0, s = 0, sw = summe[i];
      if (sw > 0) for (const q of neu) { const k = q.idx[i]; if (k < 0) continue; const f = q.d[r * 2 * q.M + k] * q.w[i], a = q.d[r * 2 * q.M + q.M + k]; c += f * COS[a]; s += f * SIN[a]; }
      if (alt?.idx[i] >= 0 && sw < 1) { const k = alt.idx[i], f = alt.d[r * 2 * alt.M + k] * (1 - sw), a = alt.d[r * 2 * alt.M + alt.M + k]; c += f * COS[a]; s += f * SIN[a]; sw = 1; }
      if (!(sw > 0)) continue;
      out[o0 + r * 2 * N + i] = Math.min(255, Math.max(1, Math.round(Math.hypot(c, s) / sw)));
      out.writeInt8(Math.max(-127, Math.min(127, Math.round(Math.atan2(s, c) * 180 / Math.PI))), o0 + r * 2 * N + N + i);
    }
    return out;
  }
  return { slice, namen };
}
