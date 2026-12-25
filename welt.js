// AFC-Welt: echtes Gelände aus swisstopo-Daten (Luftbild SWISSIMAGE, Höhen swissALTI3D) in Kacheln mit Detailstufen.
// Das Handy lädt nur, was gerade zu sehen ist: nah feine Kacheln (bis 25 cm Luftbild, 1 m Höhen), fern grobe.
// Kachelraster in Schweizer Landeskoordinaten (LV95), aufbereitet mit tools/welt/bauen.py, ausgeliefert unter /welt/.
// Dieser Teil kennt kein WebGL: er lädt, entschlüsselt, wählt Kacheln aus und baut Netze. Gezeichnet wird in view3d.js.
// Läuft im Browser als window.AFCWelt (und in Node für Tests: module.exports).
(() => {
  'use strict';
  const D2R = Math.PI / 180, M_LAT = 111320;
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  // Raster (muss zu tools/welt/lv95.py passen)
  const E0 = 2550000, N0 = 1095000, S0 = 131072, ZMAX = 11, NV = 64, NB = NV + 3, IMG = 256;
  const VER = 'v1';
  /**
   * Blätter: je Region ein eigenes Kachelgebiet von 131 km Seite mit eigenem Ursprung (LV95). Sie überlappen sich, jeder Startplatz
   * liegt mindestens 15 km innen; so genügt einer Ansicht immer ein Blatt. Alle Ursprünge liegen auf dem 8-km-Raster von «be».
   * Hier steht nur, was fertig aufbereitet ist (muss zu lib/welt.js und tools/welt/lv95.py passen).
   */
  const BLAETTER = {
    be: [E0, N0], beo: [E0, N0], vs: [2533616, 1045848], west: [2476272, 1078616], jura: [2517232, 1160536],
    zentral: [2631920, 1127768], ost: [2648304, 1185112], gr: [2713840, 1103192], ti: [2640112, 1054040]
  };
  /** Blatt für einen Ort: das, in dem er am weitesten innen liegt. null: keines. */
  function blattVon(lat, lon) {
    const [e, n] = toLV(lat, lon);
    let best = null, wert = 500;
    for (const [id, [e0, n0]] of Object.entries(BLAETTER)) {
      if (id === 'be') continue;      // ersetzt durch «beo»: gleiche Kacheln und dazu feine um die Plätze des SHV. «be» bleibt für ältere Versionen der App
      const w = Math.min(e - e0, n - n0, e0 + S0 - e, n0 + S0 - n);
      if (w > wert) { best = id; wert = w; }
    }
    return best;
  }

  /* ---- Landeskoordinaten (Näherungsformeln swisstopo, rund 1 m genau) */
  function toLV(lat, lon) {
    const p = (lat * 3600 - 169028.66) / 10000, l = (lon * 3600 - 26782.5) / 10000;
    return [2600072.37 + 211455.93 * l - 10938.51 * l * p - 0.36 * l * p * p - 44.54 * l * l * l,
      1200147.07 + 308807.95 * p + 3745.25 * l * l + 76.63 * p * p - 194.56 * l * l * p + 119.79 * p * p * p];
  }
  function toWGS(e, n) {
    const y = (e - 2600000) / 1e6, x = (n - 1200000) / 1e6;
    const l = 2.6779094 + 4.728982 * y + 0.791484 * y * x + 0.1306 * y * x * x - 0.0436 * y * y * y;
    const p = 16.9023892 + 3.238272 * x - 0.270978 * y * y - 0.002528 * x * x - 0.0447 * y * y * x - 0.0140 * x * x * x;
    return [p * 100 / 36, l * 100 / 36];
  }
  const size = z => S0 / (1 << z);
  const key = (z, x, y) => z + '/' + x + '/' + y;

  /** Höhen-Datei (.h, vom Server entpackt): Kopf 16 Byte, dann 67 × 67 int16 als Differenzen in dm. */
  function decodeH(buf) {
    const dv = new DataView(buf);
    if (dv.getUint32(0) !== 0x41464831) throw new Error('Welt: keine Höhendatei');      // 'AFH1'
    const kids = dv.getUint8(4), flags = dv.getUint8(5), min = dv.getFloat32(8, true), max = dv.getFloat32(12, true);
    const d = new Int16Array(buf.slice(16, 16 + NB * NB * 2)), h = new Float32Array(NB * NB);
    let row = 0;
    for (let j = 0; j < NB; j++) {
      row = j ? row + d[j * NB] : d[0];
      let v = row; h[j * NB] = v / 10;
      for (let i = 1; i < NB; i++) { v += d[j * NB + i]; h[j * NB + i] = v / 10; }
    }
    // Über 3276,7 m passt der erste Wert nicht in die Datei und ist dort abgeschnitten: Die ganze Kachel läge zu tief.
    // Der tiefste Punkt steht im Kopf genau, daraus ergibt sich die fehlende Höhe.
    if (d[0] === 32767) {
      let lo = Infinity;
      for (let j = 1; j < NB - 1; j++) for (let i = 1; i < NB - 1; i++) lo = Math.min(lo, h[j * NB + i]);
      const fehlt = Math.round((min - lo) * 10) / 10;
      if (fehlt > 0) for (let k = 0; k < h.length; k++) h[k] += fehlt;
    }
    return { kids, flags, min, max, h };
  }
  /** Häuser (.b): Punkte (int16 dm ab Kachelecke, Höhe ab Grundhöhe), Farben, Dreiecke. */
  function decodeB(buf) {
    const dv = new DataView(buf);
    if (dv.getUint32(0) !== 0x41464231) throw new Error('Welt: keine Häuserdatei');     // 'AFB1'
    const nv = dv.getUint32(4, true), ni = dv.getUint32(8, true), base = dv.getFloat32(12, true), w = dv.getUint8(16);
    let o = 20;
    const pos = new Int16Array(buf.slice(o, o + nv * 6)); o += nv * 6;
    const col = new Uint8Array(buf.slice(o, o + nv * 3)); o += nv * 3;
    const idx = w === 4 ? new Uint32Array(buf.slice(o, o + ni * 4)) : new Uint16Array(buf.slice(o, o + ni * 2));
    return { nv, ni, base, pos, col, idx };
  }
  /** Bäume (.t): je Baum 12 Byte (siehe tools/welt/baeume.py). */
  function decodeT(buf) {
    const dv = new DataView(buf);
    if (dv.getUint32(0) !== 0x41465431) throw new Error('Welt: keine Baumdatei');     // 'AFT1'
    const n = dv.getUint32(4, true), t = new Array(n);
    for (let i = 0, o = 8; i < n; i++, o += 12) t[i] = { x: dv.getUint16(o, true) / 10, y: dv.getUint16(o + 2, true) / 10, h: dv.getUint16(o + 4, true) / 100, r: dv.getUint8(o + 6) / 10, k: dv.getUint8(o + 7), c: [dv.getUint8(o + 8), dv.getUint8(o + 9), dv.getUint8(o + 10)] };
    return t;
  }

  /* ---- Gerätespeicher (Cache Storage): spart Daten und geht auch mit schwachem Empfang */
  let cacheP = null, cacheN = 0;
  const cacheOpen = () => (cacheP ||= (typeof caches !== 'undefined' ? caches.open('afc-welt-' + VER).catch(() => null) : Promise.resolve(null)));
  async function cacheTrim(c) {
    if (++cacheN % 200) return;
    try { const ks = await c.keys(); for (let i = 0; i < ks.length - 6000; i++) await c.delete(ks[i]); } catch { /* egal */ }
  }
  /**
   * frisch: bei «gibt es nicht» noch einmal am Browser-Speicher vorbei fragen (er merkte sich alte 404 bis zu einem Tag).
   * neu: beide Speicher übergehen (nach einem Fehler kann die gemerkte Kachel selbst kaputt sein).
   */
  async function getBuf(url, signal, frisch = false, neu = false) {
    const c = await cacheOpen();
    let r = c && !neu ? await c.match(url).catch(() => null) : null;
    if (!r) {
      r = await fetch(url, { signal, credentials: 'same-origin', ...(neu ? { cache: 'reload' } : {}) });
      if (r.status === 404 && frisch) r = await fetch(url, { signal, credentials: 'same-origin', cache: 'reload' });
      if (r.status === 404) return null;
      if (!r.ok) throw new Error('HTTP ' + r.status);
      if (c) c.put(url, r.clone()).then(() => cacheTrim(c)).catch(() => {});
    }
    return r;
  }

  class Node {
    constructor(w, z, x, y, parent) {
      this.w = w; this.z = z; this.x = x; this.y = y; this.p = parent; this.k = key(z, x, y);
      this.s = size(z); this.e0 = w.e0 + x * this.s; this.n0 = w.n0 + y * this.s;
      this.st = 0;            // 0 nichts, 1 lädt, 2 da, 3 fehlt, 4 Fehler (später nochmals)
      this.kids = null; this.h = null; this.img = null; this.used = 0; this.tries = 0;
      this.min = parent ? parent.min : 0; this.max = parent ? parent.max : 4500;
    }
    child(i) {
      if (!this.kids) this.kids = [];
      return this.kids[i] ||= new Node(this.w, this.z + 1, this.x * 2 + (i & 1), this.y * 2 + (i >> 1), this);
    }
    /** Hat diese Kachel ein Kind im Viertel i (Bit 0 SW, 1 SO, 2 NW, 3 NO)? Erst bekannt, wenn sie geladen ist. */
    has(i) { return this.st === 2 && !!(this.mask & (1 << i)); }
    /** Höhe an einer Stelle der Kachel (bilinear), e/n in LV95. */
    at(e, n) {
      const d = this.s / NV, fx = clamp((e - this.e0) / d + 1, 0, NB - 1.001), fy = clamp((this.n0 + this.s - n) / d + 1, 0, NB - 1.001);
      const i = fx | 0, j = fy | 0, tx = fx - i, ty = fy - j, h = this.h, k = j * NB + i;
      return (h[k] * (1 - tx) + h[k + 1] * tx) * (1 - ty) + (h[k + NB] * (1 - tx) + h[k + NB + 1] * tx) * ty;
    }
  }

  class Welt {
    /** base: Adresse der Kacheln (ohne Version). o.maxLoad: gleichzeitige Downloads, o.blatt: Kachelgebiet (Standard «be»). */
    constructor(base = '/welt', o = {}) {
      this.blatt = o.blatt && BLAETTER[o.blatt] ? o.blatt : 'be';
      [this.e0, this.n0] = BLAETTER[this.blatt];
      this.base = base.replace(/\/$/, '') + '/' + VER + (this.blatt === 'be' ? '' : '-' + this.blatt);
      this.root = new Node(this, 0, 0, 0, null);
      this.maxLoad = o.maxLoad || 16;
      this.loading = 0; this.queue = new Map(); this.listeners = new Set(); this.frame = 0;
      this.ready = 0; this.failed = false; this.meta = null;
    }
    /** Liegt ein Punkt im Gebiet mit Daten? (grob: Wurzelkachel; genauer entscheidet, ob Kacheln kommen) */
    covers(lat, lon) { const [e, n] = toLV(lat, lon); return e > this.e0 + 500 && n > this.n0 + 500 && e < this.e0 + S0 - 500 && n < this.n0 + S0 - 500; }
    onLoad(f) { this.listeners.add(f); return () => this.listeners.delete(f); }
    _emit(nd) { for (const f of this.listeners) { try { f(nd); } catch { /* Zuhörer weg */ } } }

    /** Kachel anfordern (prio: kleiner zuerst). */
    want(nd, prio) {
      if (nd.st === 1 || nd.st === 2 || nd.st === 3) return;
      if (nd.st === 4 && performance.now() - nd.failT < 4000 * nd.tries) return;
      const q = this.queue.get(nd.k);
      if (!q || q.prio > prio) this.queue.set(nd.k, { nd, prio, f: this.frame });
    }
    /** Warteschlange abarbeiten: nur, was im letzten Bild noch gewünscht war. */
    pump() {
      if (this.loading >= this.maxLoad || !this.queue.size) return;
      const list = [...this.queue.values()].filter(q => this.frame - q.f <= 2).sort((a, b) => a.prio - b.prio);
      this.queue.clear();
      for (const q of list) {
        if (this.loading >= this.maxLoad) { this.queue.set(q.nd.k, q); continue; }
        this._load(q.nd);
      }
    }
    async _load(nd) {
      nd.st = 1; this.loading++;
      try {
        const u = `${this.base}/${nd.z}/${nd.x}/${nd.y}`;
        const [rh, ri] = await Promise.all(['.h', '.webp'].map(x => getBuf(u + x, undefined, nd.z <= 2, nd.tries > 0)));   // ohne die groben Stufen fehlt das ganze Gelände
        if (!rh || !ri) { nd.st = 3; return; }
        const d = decodeH(await rh.arrayBuffer());
        nd.h = d.h; nd.min = d.min; nd.max = d.max; nd.mask = d.kids; nd.flags = d.flags;
        nd.img = await ri.blob();
        nd.st = 2; this.ready++;
        this._emit(nd);
      } catch (e) {
        nd.st = 4; nd.tries++; nd.failT = performance.now();
        if (nd.tries > 4 && nd.z <= 2) this.failed = true;
      } finally {
        this.loading--; this.pump();
      }
    }

    /**
     * Zusatz einer Kachel laden: 'b' Häuser (Stufe 9), 't' Bäume (Stufe 10). Ergebnis bleibt an der Kachel (nd.xb / nd.xt);
     * gibt es nichts (Kopf-Bit fehlt), bleibt es null. Ruft die Zuhörer, wenn es da ist.
     */
    extra(nd, ext) {
      const f = 'x' + ext, bit = ext === 'b' ? 1 : 2;
      if (nd[f] !== undefined || nd.st !== 2) return nd[f] || null;
      if (!(nd.flags & bit)) { nd[f] = null; return null; }
      if (this.xload >= 4) return null;
      nd[f] = 0; this.xload = (this.xload || 0) + 1;
      getBuf(`${this.base}/${nd.z}/${nd.x}/${nd.y}.${ext}`).then(async r => {
        nd[f] = r ? (ext === 'b' ? decodeB(await r.arrayBuffer()) : decodeT(await r.arrayBuffer())) : null;
        this._emit(nd);
      }).catch(() => { nd[f] = undefined; nd.xfail = performance.now(); }).finally(() => { this.xload--; });
      return null;
    }
    /** Linien (Bahnen, Leitungen) und Namen, einmal für das ganze Gebiet. */
    vektor(name) {
      this.vek ||= {};
      if (this.vek[name] !== undefined) return this.vek[name];
      this.vek[name] = null;
      fetch(`${this.base}/${name}.v`).then(r => (r.ok ? r.json() : null)).then(d => { this.vek[name] = d; if (d) this._emit(null); }).catch(() => { delete this.vek[name]; });
      return null;
    }
    /** Feinste geladene Kachel an einer Stelle. */
    leaf(e, n, zMax = ZMAX) {
      let nd = this.root, best = nd.st === 2 ? nd : null;
      while (nd.z < zMax) {
        const s = nd.s / 2, i = (e >= nd.e0 + s ? 1 : 0) + (n >= nd.n0 + s ? 2 : 0);
        if (!nd.has(i)) break;
        nd = nd.child(i);
        if (nd.st !== 2) break;
        best = nd;
      }
      return best;
    }
    /** Höhe über Meer (m) aus der feinsten geladenen Kachel; null, wenn noch nichts da ist. */
    height(lat, lon) {
      const [e, n] = toLV(lat, lon), nd = this.leaf(e, n);
      return nd ? nd.at(e, n) : null;
    }
    /**
     * Kacheln rund um einen Punkt bis zur Stufe z laden (zum Beispiel vor dem ersten Bild). Ergebnis: true, wenn alles da ist,
     * false bei Zeitablauf. Lädt nur, was es gibt (Kinder-Maske).
     */
    async prefetch(lat, lon, radius, zTo, timeout = 6000) {
      const [e, n] = toLV(lat, lon), t0 = performance.now();
      const hit = nd => nd.e0 < e + radius && nd.e0 + nd.s > e - radius && nd.n0 < n + radius && nd.n0 + nd.s > n - radius;
      // Alle Stufen gleichzeitig anfordern statt eine nach der anderen (die Lage jeder Kachel ist bekannt; was es nicht gibt, meldet 404)
      this.frame++;
      for (let z = 0; z <= zTo; z++) {
        const s = size(z), x0 = Math.floor((e - radius - this.e0) / s), x1 = Math.floor((e + radius - this.e0) / s), y0 = Math.floor((n - radius - this.n0) / s), y1 = Math.floor((n + radius - this.n0) / s);
        for (let x = Math.max(0, x0); x <= x1; x++) for (let y = Math.max(0, y0); y <= y1; y++) {
          if (x >= 1 << z || y >= 1 << z) continue;
          let nd = this.root, ok = true;
          for (let l = 1; l <= z && ok; l++) { const sh = z - l, i = ((x >> sh) & 1) | (((y >> sh) & 1) << 1); if (nd.st === 2 && !nd.has(i)) ok = false; else nd = nd.child(i); }
          if (ok && nd.st === 0) this.want(nd, nd.z);
        }
      }
      this.pump();
      for (;;) {
        let missing = 0;
        const walk = nd => {
          if (nd.st === 3) return;
          if (nd.st !== 2) { missing++; this.want(nd, nd.z); return; }
          if (nd.z >= zTo) return;
          for (let i = 0; i < 4; i++) if (nd.has(i)) { const c = nd.child(i); if (hit(c)) walk(c); }
        };
        this.frame++; walk(this.root); this.pump();
        if (!missing) return true;
        if (performance.now() - t0 > timeout || (this.failed && this.root.st !== 2)) return false;
        await new Promise(r => setTimeout(r, 60));
      }
    }
  }

  /* ---- Netz einer Kachel im örtlichen System einer Szene (x Osten, y Höhe*ex, z Süden, Meter ab Mitte c) */
  const VQ = NV + 1, NVERT = VQ * VQ + 4 * VQ;      // Gitter plus Schürzen an den vier Rändern
  /** Index-Puffer: vier Viertel hintereinander (SW, SO, NW, NO), je mit den Schürzen ihrer Aussenränder. */
  function buildIndex() {
    const out = [], ranges = [];
    const v = (i, j) => j * VQ + i, sk = (side, t) => VQ * VQ + side * VQ + t;   // side 0 N, 1 S, 2 W, 3 E
    const H = NV / 2;
    for (let q = 0; q < 4; q++) {
      const start = out.length, i0 = (q & 1) * H, j0 = (q & 2) ? 0 : H;    // Zeile 0 = Norden: N-Viertel oben
      for (let j = j0; j < j0 + H; j++) for (let i = i0; i < i0 + H; i++) { const a = v(i, j), b = v(i + 1, j), c = v(i, j + 1), d = v(i + 1, j + 1); out.push(a, c, b, b, c, d); }
      // Schürzen: senkrechte Streifen nach unten an den Kachelrändern, die zu diesem Viertel gehören
      if (j0 === 0) for (let i = i0; i < i0 + H; i++) { const a = v(i, 0), b = v(i + 1, 0); out.push(a, b, sk(0, i), b, sk(0, i + 1), sk(0, i)); }
      if (j0 + H === NV) for (let i = i0; i < i0 + H; i++) { const a = v(i, NV), b = v(i + 1, NV); out.push(a, sk(1, i), b, b, sk(1, i), sk(1, i + 1)); }
      if (i0 === 0) for (let j = j0; j < j0 + H; j++) { const a = v(0, j), b = v(0, j + 1); out.push(a, sk(2, j), b, b, sk(2, j), sk(2, j + 1)); }
      if (i0 + H === NV) for (let j = j0; j < j0 + H; j++) { const a = v(NV, j), b = v(NV, j + 1); out.push(a, b, sk(3, j), b, sk(3, j + 1), sk(3, j)); }
      ranges.push([start, out.length - start]);
    }
    return { I: new Uint16Array(out), ranges };
  }
  /** Bildkoordinaten (für alle Kacheln gleich): Randpixel liegen genau auf dem Kachelrand. */
  function buildUV() {
    const uv = new Float32Array(NVERT * 2), f = t => (0.5 + (IMG - 1) * t / NV) / IMG;
    for (let j = 0; j < VQ; j++) for (let i = 0; i < VQ; i++) { const k = (j * VQ + i) * 2; uv[k] = f(i); uv[k + 1] = f(j); }
    for (let t = 0; t < VQ; t++) {
      const put = (side, i, j) => { const k = (VQ * VQ + side * VQ + t) * 2; uv[k] = f(i); uv[k + 1] = f(j); };
      put(0, t, 0); put(1, t, NV); put(2, 0, t); put(3, NV, t);
    }
    return uv;
  }
  const STRIDE = 10;      // x y z, Höhe der Elternkachel (für das weiche Einblenden), nx nz, Ebene u v, Wölbung, Rand
  /**
   * Netz bauen. sc: { lat, lon, mLon, ex, grid } (grid: Geländeraster der App für die Ebenen-Koordinaten oder null).
   * Ergebnis Float32Array mit STRIDE Werten je Punkt und Hülle { min, max } in Szenenkoordinaten.
   */
  function buildMesh(nd, sc) {
    const V = new Float32Array(NVERT * STRIDE), h = nd.h, d = nd.s / NV, ex = sc.ex, g = sc.grid;
    const par = nd.p && nd.p.st === 2 ? nd.p : null;
    const skirt = Math.max(8, d * 1.5) * ex;
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    const hh = (i, j) => h[(j + 1) * NB + (i + 1)];
    const put = (k, i, j, drop) => {
      const e = nd.e0 + i * d, n = nd.n0 + nd.s - j * d, [la, lo] = toWGS(e, n), o = k * STRIDE, hv = hh(i, j);
      const x = (lo - sc.lon) * sc.mLon, z = -(la - sc.lat) * M_LAT, y = hv * ex - drop;
      V[o] = x; V[o + 1] = y; V[o + 2] = z;
      V[o + 3] = (par ? par.at(e, n) : hv) * ex - drop;
      const nx = (hh(i - 1, j) - hh(i + 1, j)) * ex, nz = (hh(i, j - 1) - hh(i, j + 1)) * ex, ny = 2 * d, l = Math.hypot(nx, ny, nz);
      V[o + 4] = nx / l; V[o + 5] = nz / l;
      if (g) { V[o + 6] = ((lo - g.lo0) / g.dlo + 0.5) / g.nx; V[o + 7] = (g.ny - 0.5 - (la - g.la0) / g.dla) / g.ny; }
      // Wölbung: Grate heller, Rinnen dunkler (wie im gezeichneten Relief, hier nur leicht)
      V[o + 8] = clamp(1.3 * (hv - (hh(i - 1, j) + hh(i + 1, j) + hh(i, j - 1) + hh(i, j + 1)) / 4) / d, -1, 1);
      V[o + 9] = drop ? 1 : 0;
      if (!drop) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; if (z < z0) z0 = z; if (z > z1) z1 = z; }
    };
    for (let j = 0; j < VQ; j++) for (let i = 0; i < VQ; i++) put(j * VQ + i, i, j, 0);
    for (let t = 0; t < VQ; t++) { put(VQ * VQ + t, t, 0, skirt); put(VQ * VQ + VQ + t, t, NV, skirt); put(VQ * VQ + 2 * VQ + t, 0, t, skirt); put(VQ * VQ + 3 * VQ + t, NV, t, skirt); }
    return { V, box: [x0, y0, z0, x1, y1, z1] };
  }

  /** Lage einer Kachel in der Szene: x/z linear aus LV95 (auf 256 m genauer als 1 cm). */
  function affine(nd, sc) {
    const p = (e, n) => { const [la, lo] = toWGS(e, n); return [(lo - sc.lon) * sc.mLon, -(la - sc.lat) * M_LAT]; };
    const a = p(nd.e0, nd.n0), b = p(nd.e0 + nd.s, nd.n0), c = p(nd.e0, nd.n0 + nd.s), k = 1 / nd.s;
    return { x0: a[0], z0: a[1], xe: (b[0] - a[0]) * k, ze: (b[1] - a[1]) * k, xn: (c[0] - a[0]) * k, zn: (c[1] - a[1]) * k };
  }
  /** Häuser einer z9-Kachel: je Punkt x, y, z (Szene) und Dachfarbe 0..1. */
  function buildHouses(nd, B, sc) {
    const A = affine(nd, sc), V = new Float32Array(B.nv * 6), ex = sc.ex;
    for (let i = 0; i < B.nv; i++) {
      const de = B.pos[i * 3] / 10, dn = B.pos[i * 3 + 1] / 10, h = B.base + B.pos[i * 3 + 2] / 10, o = i * 6;
      V[o] = A.x0 + de * A.xe + dn * A.xn; V[o + 1] = h * ex; V[o + 2] = A.z0 + de * A.ze + dn * A.zn;
      V[o + 3] = B.col[i * 3] / 255; V[o + 4] = B.col[i * 3 + 1] / 255; V[o + 5] = B.col[i * 3 + 2] / 255;
    }
    return V;
  }
  /** Bäume einer z10-Kachel als Instanzen (L Laub, N Nadel): x, Boden, z, Höhe, Kronenradius, Art, Farbe. ground(e, n) -> m */
  function buildTrees(nd, T, sc, ground) {
    const A = affine(nd, sc), ex = sc.ex, out = [[], []];
    for (const t of T) {
      const e = nd.e0 + t.x, n = nd.n0 + t.y;
      out[t.k ? 1 : 0].push(A.x0 + t.x * A.xe + t.y * A.xn, ((ground(e, n) ?? 0) - 0.6) * ex, A.z0 + t.x * A.ze + t.y * A.zn,
        t.h * ex, Math.max(0.8, t.r), t.k, t.c[0] / 255, t.c[1] / 255, t.c[2] / 255);
    }
    return { L: new Float32Array(out[0]), N: new Float32Array(out[1]) };
  }
  /** Grundformen der Bäume (Einheitsgrösse, Fuss bei y=0, Spitze bei y=1): Laubkrone und Nadelkegel, je Punkt Lage und Normale. */
  function treeShapes() {
    const out = [];
    const push = (p, n) => out.push(p[0], p[1], p[2], n[0], n[1], n[2]);
    // Laubbaum: Krone aus einem zweifach geteilten Oktaeder (rund), Stamm unten frei
    const oct = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]], F = [[2, 4, 0], [2, 1, 4], [2, 5, 1], [2, 0, 5], [3, 0, 4], [3, 4, 1], [3, 1, 5], [3, 5, 0]];
    const nrm = v => { const l = Math.hypot(...v); return v.map(c => c / l); };
    let tri = F.map(f => f.map(i => oct[i]));
    for (let r = 0; r < 1; r++) tri = tri.flatMap(([a, b, c]) => { const ab = nrm(a.map((v, i) => v + b[i])), bc = nrm(b.map((v, i) => v + c[i])), ca = nrm(c.map((v, i) => v + a[i])); return [[a, ab, ca], [ab, b, bc], [ca, bc, c], [ab, bc, ca]]; });
    for (const t of tri) for (const v of t) push([v[0] * 0.5, 0.62 + v[1] * 0.38, v[2] * 0.5], nrm([v[0], v[1] * 1.3, v[2]]));
    const nL = out.length / 6;
    // Nadelbaum: zwei Kegel übereinander (Stufen wie bei einer Fichte)
    const S = 7;
    for (const [y0, y1, r0] of [[0.12, 0.62, 0.5], [0.45, 1, 0.34]]) {
      for (let i = 0; i < S; i++) {
        const a0 = (i / S) * 2 * Math.PI, a1 = ((i + 1) / S) * 2 * Math.PI, am = (a0 + a1) / 2, k = r0 / (y1 - y0);
        const n0 = nrm([Math.sin(a0), k, Math.cos(a0)]), n1 = nrm([Math.sin(a1), k, Math.cos(a1)]), nm = nrm([Math.sin(am), k, Math.cos(am)]);
        push([Math.sin(a0) * r0, y0, Math.cos(a0) * r0], n0); push([Math.sin(a1) * r0, y0, Math.cos(a1) * r0], n1); push([0, y1, 0], nm);
        push([Math.sin(a1) * r0, y0, Math.cos(a1) * r0], [0, -1, 0]); push([Math.sin(a0) * r0, y0, Math.cos(a0) * r0], [0, -1, 0]); push([0, y0, 0], [0, -1, 0]);
      }
    }
    return { V: new Float32Array(out), nL, nN: out.length / 6 - nL };
  }

  /** Ungefähre Hülle einer (noch nicht geladenen) Kachel in Szenenkoordinaten. */
  function boxOf(nd, sc) {
    if (nd._bk === sc.key) return nd._box;
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (const [e, n] of [[nd.e0, nd.n0], [nd.e0 + nd.s, nd.n0], [nd.e0, nd.n0 + nd.s], [nd.e0 + nd.s, nd.n0 + nd.s]]) {
      const [la, lo] = toWGS(e, n), x = (lo - sc.lon) * sc.mLon, z = -(la - sc.lat) * M_LAT;
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (z < z0) z0 = z; if (z > z1) z1 = z;
    }
    nd._bk = sc.key;
    return (nd._box = [x0, nd.min * sc.ex - 30, z0, x1, nd.max * sc.ex + 30, z1]);
  }
  /** Liegt die Hülle (teilweise) im Sichtfeld? planes: 6 Ebenen aus der Kameramatrix. */
  function inFrustum(b, planes) {
    for (const p of planes) {
      const x = p[0] > 0 ? b[3] : b[0], y = p[1] > 0 ? b[4] : b[1], z = p[2] > 0 ? b[5] : b[2];
      if (p[0] * x + p[1] * y + p[2] * z + p[3] < 0) return false;
    }
    return true;
  }
  function planesOf(m) {
    const r = (a, b, c, d) => { const l = Math.hypot(a, b, c) || 1; return [a / l, b / l, c / l, d / l]; };
    return [
      r(m[3] + m[0], m[7] + m[4], m[11] + m[8], m[15] + m[12]), r(m[3] - m[0], m[7] - m[4], m[11] - m[8], m[15] - m[12]),
      r(m[3] + m[1], m[7] + m[5], m[11] + m[9], m[15] + m[13]), r(m[3] - m[1], m[7] - m[5], m[11] - m[9], m[15] - m[13]),
      r(m[3] + m[2], m[7] + m[6], m[11] + m[10], m[15] + m[14]), r(m[3] - m[2], m[7] - m[6], m[11] - m[10], m[15] - m[14])
    ];
  }
  const distBox = (b, e) => Math.hypot(Math.max(b[0] - e[0], 0, e[0] - b[3]), Math.max(b[1] - e[1], 0, e[1] - b[4]), Math.max(b[2] - e[2], 0, e[2] - b[5]));

  /**
   * Kacheln für ein Bild auswählen. cam: { eye, mvp, k } (k: Pixel je Bogenmass, also Bildhöhe / (2·tan(fov/2))).
   * Ergebnis: Liste { nd, q } (q: Bitmaske der Viertel, die diese Kachel selbst zeichnet). Fehlende Kinder werden angefordert.
   * o.tau: erlaubter Fehler in Pixeln (Bild-Texel), o.max: höchstens so viele Kacheln, o.zMax, o.clip(box): false = weglassen.
   */
  function select(w, sc, cam, o = {}) {
    const planes = planesOf(cam.mvp), out = [], tau = o.tau || 1.3, zMax = Math.min(o.zMax ?? ZMAX, ZMAX);
    w.frame++;
    const err = (nd, b) => (nd.s / (IMG - 1)) * sc.ex / Math.max(1, distBox(b, cam.eye)) * cam.k;
    const visit = nd => {
      const b = nd.st === 2 && nd._mk === sc.key ? nd._mbox : boxOf(nd, sc);
      if (!inFrustum(b, planes) || (o.clip && !o.clip(b))) return;
      nd.used = w.frame;
      const e = err(nd, b);
      let q = 15;
      if (nd.z < zMax && e > tau) {
        for (let i = 0; i < 4; i++) {
          if (!nd.has(i)) continue;
          const c = nd.child(i);
          if (c.st === 2 && (!o.ready || o.ready(c))) { q &= ~(1 << i); visit(c); }
          else w.want(c, -e);
        }
      }
      if (q) out.push({ nd, q, e });
    };
    if (w.root.st === 2) { if (!o.ready || o.ready(w.root)) visit(w.root); } else w.want(w.root, -1e9);
    w.pump();
    return out;
  }

  const shared = new Map();
  const api = { Welt, toLV, toWGS, decodeH, decodeB, decodeT, buildIndex, buildUV, buildMesh, buildHouses, buildTrees, treeShapes, affine, select, planesOf, inFrustum, size, STRIDE, NVERT, NB, NV, IMG, E0, N0, S0, ZMAX, VER, BLAETTER, blattVon,
    /** Eine gemeinsame Welt je Blatt für alle Ansichten (Daten nur einmal laden). Ohne Ort oder ohne passendes Blatt: «be». */
    shared(base, lat, lon) {
      const blatt = (Number.isFinite(lat) && Number.isFinite(lon) && blattVon(lat, lon)) || 'be';
      if (!shared.has(blatt)) shared.set(blatt, new Welt(base, { blatt }));
      return shared.get(blatt);
    } };
  if (typeof window !== 'undefined') window.AFCWelt = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
