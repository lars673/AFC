// AFC 3D: Gelände als Relief mit WebGL, ohne Zusatzpakete.
// Baut aus dem Geländeraster (ca. 250 m, weich interpoliert) oder aus einem feinen Höhenmodell (offene Höhenkacheln,
// rund 30 m) eine runde Reliefscheibe um einen Punkt, beleuchtet sie nach dem Sonnenstand (mit Schattenwurf der Berge),
// legt wahlweise das Kartenbild und eine Ebene (Thermik, Lee …) darüber und zeichnet Wolken und Nebelmeer, Linien
// (Kabel, Flugspur, Wind), Flächen und Beschriftungen. Bedienung: ziehen dreht, zwei Finger zoomen und verschieben.
// Läuft im Browser als window.AFC3D.
(() => {
  'use strict';
  const D2R = Math.PI / 180, M_LAT = 111320;
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const ease = t => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
  const lerpDeg = (a, b, f) => a + ((((b - a) % 360) + 540) % 360 - 180) * f;

  /* ---- 4x4-Matrizen (spaltenweise) */
  function persp(fov, asp, n, f) {
    const t = 1 / Math.tan(fov / 2), o = new Float32Array(16);
    o[0] = t / asp; o[5] = t; o[10] = (f + n) / (n - f); o[11] = -1; o[14] = 2 * f * n / (n - f);
    return o;
  }
  function look(e, c, roll = 0) {
    let zx = e[0] - c[0], zy = e[1] - c[1], zz = e[2] - c[2], l = Math.hypot(zx, zy, zz) || 1;
    zx /= l; zy /= l; zz /= l;
    let xx = zz, xy = 0, xz = -zx; l = Math.hypot(xx, xz) || 1; xx /= l; xz /= l;      // up = (0,1,0)
    let yx = zy * xz - zz * xy, yy = zz * xx - zx * xz, yz = zx * xy - zy * xx;
    if (roll) {                                                                        // Schräglage: um die Blickachse drehen
      const k = Math.cos(roll), q = Math.sin(roll), ax = xx * k + yx * q, ay = xy * k + yy * q, az = xz * k + yz * q;
      yx = yx * k - xx * q; yy = yy * k - xy * q; yz = yz * k - xz * q; xx = ax; xy = ay; xz = az;
    }
    return new Float32Array([xx, yx, zx, 0, xy, yy, zy, 0, xz, yz, zz, 0, -(xx * e[0] + xy * e[1] + xz * e[2]), -(yx * e[0] + yy * e[1] + yz * e[2]), -(zx * e[0] + zy * e[1] + zz * e[2]), 1]);
  }
  /** Umkehrmatrix (4×4, Spalten wie WebGL); für die Blickrichtung je Himmelspixel */
  function inv4(m) {
    const a = m, o = new Float32Array(16);
    const b00 = a[0] * a[5] - a[1] * a[4], b01 = a[0] * a[6] - a[2] * a[4], b02 = a[0] * a[7] - a[3] * a[4], b03 = a[1] * a[6] - a[2] * a[5];
    const b04 = a[1] * a[7] - a[3] * a[5], b05 = a[2] * a[7] - a[3] * a[6], b06 = a[8] * a[13] - a[9] * a[12], b07 = a[8] * a[14] - a[10] * a[12];
    const b08 = a[8] * a[15] - a[11] * a[12], b09 = a[9] * a[14] - a[10] * a[13], b10 = a[9] * a[15] - a[11] * a[13], b11 = a[10] * a[15] - a[11] * a[14];
    let d = b00 * b11 - b01 * b10 + b02 * b09 + b03 * b08 - b04 * b07 + b05 * b06; if (!d) return o; d = 1 / d;
    o[0] = (a[5] * b11 - a[6] * b10 + a[7] * b09) * d; o[1] = (a[2] * b10 - a[1] * b11 - a[3] * b09) * d; o[2] = (a[13] * b05 - a[14] * b04 + a[15] * b03) * d; o[3] = (a[10] * b04 - a[9] * b05 - a[11] * b03) * d;
    o[4] = (a[6] * b08 - a[4] * b11 - a[7] * b07) * d; o[5] = (a[0] * b11 - a[2] * b08 + a[3] * b07) * d; o[6] = (a[14] * b02 - a[12] * b05 - a[15] * b01) * d; o[7] = (a[8] * b05 - a[10] * b02 + a[11] * b01) * d;
    o[8] = (a[4] * b10 - a[5] * b08 + a[7] * b06) * d; o[9] = (a[1] * b08 - a[0] * b10 - a[3] * b06) * d; o[10] = (a[12] * b04 - a[13] * b02 + a[15] * b00) * d; o[11] = (a[9] * b02 - a[8] * b04 - a[11] * b00) * d;
    o[12] = (a[5] * b07 - a[4] * b09 - a[6] * b06) * d; o[13] = (a[0] * b09 - a[1] * b07 + a[2] * b06) * d; o[14] = (a[13] * b01 - a[12] * b03 - a[14] * b00) * d; o[15] = (a[8] * b03 - a[9] * b01 + a[10] * b00) * d;
    return o;
  }
  function mul(a, b) {
    const o = new Float32Array(16);
    for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
    return o;
  }
  function rgba(c, a = 1) {
    if (Array.isArray(c)) return c.length > 3 ? c : [c[0], c[1], c[2], a];
    const h = String(c).replace('#', ''), n = parseInt(h.length === 3 ? h.replace(/./g, '$&$&') : h, 16);
    return [(n >> 16 & 255) / 255, (n >> 8 & 255) / 255, (n & 255) / 255, a];
  }

  /* ---- Höhe aus dem Raster: weich (Catmull-Rom) für das Relief, schnell (bilinear) für den Schattenwurf */
  function samplers(g) {
    const { nx, ny, elev } = g;
    const at = (x, y) => elev[clamp(y, 0, ny - 1) * nx + clamp(x, 0, nx - 1)];
    const cr = (a, b, c, d, t) => b + 0.5 * t * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a)));
    const smooth = (lat, lon) => {
      const fx = (lon - g.lo0) / g.dlo, fy = (lat - g.la0) / g.dla, x = Math.floor(fx), y = Math.floor(fy), tx = fx - x, ty = fy - y;
      const r = j => cr(at(x - 1, y + j), at(x, y + j), at(x + 1, y + j), at(x + 2, y + j), tx);
      return cr(r(-1), r(0), r(1), r(2), ty);
    };
    const fast = (lat, lon) => {
      const fx = clamp((lon - g.lo0) / g.dlo, 0, nx - 1.001), fy = clamp((lat - g.la0) / g.dla, 0, ny - 1.001), x = fx | 0, y = fy | 0, tx = fx - x, ty = fy - y, k = y * nx + x;
      return (elev[k] * (1 - tx) + elev[k + 1] * tx) * (1 - ty) + (elev[k + nx] * (1 - tx) + elev[k + nx + 1] * tx) * ty;
    };
    return { smooth, fast };
  }
  /** Seen: Flächen, die im Raster völlig eben sind (z.B. Thuner- und Brienzersee). Ergebnis 0/1 je Rasterzelle. */
  function lakes(g) {
    if (g._lakes) return g._lakes;
    const { nx, ny, elev } = g, core = new Uint8Array(nx * ny), out = new Uint8Array(nx * ny);
    for (let y = 1; y < ny - 1; y++) for (let x = 1; x < nx - 1; x++) {
      const k = y * nx + x, e = elev[k];
      let ok = true;
      for (let dy = -1; dy <= 1 && ok; dy++) for (let dx = -1; dx <= 1; dx++) if (elev[k + dy * nx + dx] !== e) { ok = false; break; }
      if (ok) core[k] = 1;
    }
    for (let y = 1; y < ny - 1; y++) for (let x = 1; x < nx - 1; x++) {
      const k = y * nx + x;
      if (!core[k]) continue;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) out[k + dy * nx + dx] = 1;
    }
    return (g._lakes = out);
  }

  /* ---- Feines Höhenmodell aus offenen Höhenkacheln (Terrarium-Format: Höhe = R·256 + G + B/256 − 32768) */
  const demMem = new Map();
  const mercY = (lat, n) => (1 - Math.log(Math.tan(lat * D2R) + 1 / Math.cos(lat * D2R)) / Math.PI) / 2 * n;
  async function demTrim(store) { const keys = await store.keys(); if (keys.length > 160) for (const k of keys.slice(0, keys.length - 120)) await store.delete(k); }
  /** Eine Kachel als Bild: zuerst aus dem Zwischenspeicher des Geräts (spart Daten und geht ohne Empfang), sonst aus dem Netz. */
  async function demTile(url, alt) {
    if (alt) { try { return await demTile(url); } catch { return demTile(alt); } }   // eigene Kachel fehlt (ausserhalb): offene Daten
    let res = null, store = null;
    try { store = await caches.open('afc-dem'); res = await store.match(url); } catch { /* kein Zwischenspeicher, z.B. im privaten Fenster */ }
    if (!res) {
      res = await fetch(url, { mode: 'cors', credentials: 'omit' });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      if (store) store.put(url, res.clone()).then(() => demTrim(store)).catch(() => {});
    }
    const blob = await res.blob();
    if (typeof createImageBitmap === 'function') { try { return await createImageBitmap(blob, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' }); } catch { /* unten als <img> */ } }
    return new Promise((ok, bad) => { const im = new Image(), u = URL.createObjectURL(blob); im.onload = () => { URL.revokeObjectURL(u); ok(im); }; im.onerror = () => { URL.revokeObjectURL(u); bad(new Error('Kachel nicht lesbar')); }; im.src = u; });
  }
  /**
   * Feines Höhenmodell für einen Ausschnitt laden. tpl: Kachel-Adresse mit {z}/{x}/{y}. Ergebnis null, wenn es sich nicht
   * lohnt (grosser Ausschnitt), das Netz fehlt, es zu lange dauert (o.timeout) oder die Daten nicht zum groben Raster
   * passen (o.grid: das grobe Raster zum Vergleich): dann bleibt das Relief aus dem groben Raster.
   */
  async function loadDem(tpl, { lat, lon, radius }, o = {}) {
    if (!tpl || typeof document === 'undefined') return null;
    const cosL = Math.cos(lat * D2R), want = 2 * radius / 300;                 // Maschenweite des Reliefs in m
    const zMax = o.maxZ ?? 12;
    if (want > (zMax > 12 ? 320 : 150)) return null;
    let z = zMax; while (z > 10 && 40075016 * cosL / 2 ** z / 256 < want * 0.5) z--;
    const n = 2 ** z, pad = radius + 400, mLon = M_LAT * cosL;
    const x0 = Math.floor((lon - pad / mLon + 180) / 360 * n), x1 = Math.floor((lon + pad / mLon + 180) / 360 * n), y0 = Math.floor(mercY(lat + pad / M_LAT, n)), y1 = Math.floor(mercY(lat - pad / M_LAT, n));
    const nx = x1 - x0 + 1, ny = y1 - y0 + 1;
    if (nx * ny > 20) return null;
    const key = [z, x0, y0, x1, y1].join('/');
    if (demMem.has(key)) return demMem.get(key);
    const keep = dem => { if (!dem) return; demMem.set(key, dem); if (demMem.size > 3) demMem.delete(demMem.keys().next().value); };
    const job = (async () => {
      const jobs = [];
      const u = (t, x, y) => t && t.replace('{z}', z).replace('{x}', x0 + x).replace('{y}', y0 + y);
      // Eigene Kacheln gibt es nur im Gebiet o.eigen [z, x0, y0, x1, y1]: ausserhalb gleich die Ersatzkacheln, ohne vergeblichen Abruf
      const da = (x, y) => { if (!o.eigen) return true; const [ez, ax, ay, bx, by] = o.eigen, k = 2 ** (ez - z), X = x0 + x, Y = y0 + y; return (X + 1) * k > ax && X * k <= bx && (Y + 1) * k > ay && Y * k <= by; };
      let eigen = true;
      for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) { const e = da(x, y); eigen &&= e; jobs.push(demTile(e ? u(tpl, x, y) : u(o.fallback, x, y), e ? u(o.fallback, x, y) : null)); }
      const ims = await Promise.all(jobs);
      const W = nx * 256, H = ny * 256, cv = document.createElement('canvas'); cv.width = W; cv.height = H;
      const ctx = cv.getContext('2d', { willReadFrequently: true });
      ims.forEach((im, i) => { ctx.drawImage(im, (i % nx) * 256, Math.floor(i / nx) * 256, 256, 256); im.close?.(); });
      const px = ctx.getImageData(0, 0, W, H).data, data = new Float32Array(W * H);
      for (let i = 0, q = 0; i < data.length; i++, q += 4) data[i] = px[q] * 256 + px[q + 1] + px[q + 2] / 256 - 32768;
      cv.width = cv.height = 1;
      const dem = {
        z, eigen, res: 40075016 * cosL / n / 256, W, H, data,
        has(la, lo) { const fx = ((lo + 180) / 360 * n - x0) * 256, fy = (mercY(la, n) - y0) * 256; return fx >= 1 && fy >= 1 && fx <= W - 1 && fy <= H - 1; },
        at(la, lo) {
          const fx = clamp(((lo + 180) / 360 * n - x0) * 256 - 0.5, 0, W - 1.001), fy = clamp((mercY(la, n) - y0) * 256 - 0.5, 0, H - 1.001), x = fx | 0, y = fy | 0, tx = fx - x, ty = fy - y, k = y * W + x;
          return (data[k] * (1 - tx) + data[k + 1] * tx) * (1 - ty) + (data[k + W] * (1 - tx) + data[k + W + 1] * tx) * ty;
        }
      };
      // Plausibilität gegen das grobe Raster: ein falsch gelesenes Bild darf nie als Gelände erscheinen
      const chk = o.grid ? samplers(o.grid).fast : o.check;
      if (chk) {
        let sum = 0, cnt = 0;
        for (let j = -2; j <= 2; j++) for (let i = -2; i <= 2; i++) { const la = lat + j * radius * 0.4 / M_LAT, lo = lon + i * radius * 0.4 / mLon, c = chk(la, lo); if (Number.isFinite(c)) { sum += Math.abs(dem.at(la, lo) - c); cnt++; } }
        if (cnt && sum / cnt > 220) throw new Error('Höhendaten unplausibel');
      }
      return dem;
    })();
    job.then(keep).catch(() => {});      // kommt es erst nach der Wartezeit an, steht es beim nächsten Öffnen bereit
    return Promise.race([job, new Promise(r => setTimeout(() => r(null), o.timeout ?? 7000))]).catch(() => null);
  }

  /** Kachelbares Rauschen (128 × 128) für die Wolken: drei Kanäle mit grober, mittlerer und feiner Struktur, je gleichverteilt 0–255. */
  function noiseData() {
    const S = 128, out = new Uint8Array(S * S * 4);
    let seed = 20261111; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const layer = cells => {
      const g = new Float32Array(cells * cells).map(rnd);
      return (x, y) => {
        const fx = x / S * cells, fy = y / S * cells, x0 = Math.floor(fx), y0 = Math.floor(fy), tx = fx - x0, ty = fy - y0, sx = tx * tx * (3 - 2 * tx), sy = ty * ty * (3 - 2 * ty);
        const a = g[(y0 % cells) * cells + x0 % cells], b = g[(y0 % cells) * cells + (x0 + 1) % cells], c = g[((y0 + 1) % cells) * cells + x0 % cells], d = g[((y0 + 1) % cells) * cells + (x0 + 1) % cells];
        return (a + (b - a) * sx) * (1 - sy) + (c + (d - c) * sx) * sy;
      };
    };
    [[[4, 0.5], [8, 0.3], [16, 0.2]], [[8, 0.55], [16, 0.45]], [[16, 0.55], [32, 0.45]]].forEach((oct, ch) => {
      const fs = oct.map(([cells, w]) => [layer(cells), w]), v = new Float32Array(S * S);
      for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) { let t = 0; for (const [fn, w] of fs) t += fn(x, y) * w; v[y * S + x] = t; }
      // Rangfolge statt Wert: so entspricht der Anteil über einer Schwelle genau der gewünschten Bedeckung
      const order = Array.from(v.keys()).sort((a, b) => v[a] - v[b]);
      order.forEach((k, r) => { out[k * 4 + ch] = Math.round(r / (S * S - 1) * 255); });
    });
    for (let i = 3; i < out.length; i += 4) out[i] = 255;
    return out;
  }

  const smooth01 = x => { x = clamp(x, 0, 1); return x * x * (3 - 2 * x); };
  /* ---- Shader */
  const HI = '#ifdef GL_FRAGMENT_PRECISION_HIGH\nprecision highp float;\n#else\nprecision mediump float;\n#endif\n';
  /* Himmel nach Blickrichtung: oben tiefblau, zum Horizont hell und dunstig, um die Sonne ein Schein, bei tiefer Sonne warm.
     Dieselbe Farbe nimmt der Dunst über dem echten Gelände an (fern verschwimmen die Berge im Himmel). */
  const SKYF = `uniform vec3 u_top, u_fog, u_sunD; uniform float u_warm, u_sg;
    vec3 skyCol(vec3 d){
      float h = max(d.y, 0.), mu = dot(d, u_sunD), hg = exp(-h*3.2);
      vec3 c = mix(u_top, u_fog, exp(-h*5.));
      c += vec3(.48, .2, -.03)*u_warm*hg*pow(mu*.5 + .5, 5.);
      c += vec3(1., .92, .78)*(pow(max(mu, 0.), 10.)*.16 + pow(max(mu, 0.), 90.)*.3)*u_sg*(1. - .5*u_warm);
      return c;
    }`;
  const VS_SKY = 'attribute vec2 a_p; uniform mat4 u_ivp; varying vec3 v_d; varying float v_y; void main(){ vec4 a = u_ivp*vec4(a_p, -1., 1.), b = u_ivp*vec4(a_p, 1., 1.); v_d = b.xyz/b.w - a.xyz/a.w; v_y = a_p.y*.5+.5; gl_Position = vec4(a_p, 0.999, 1.); }';
  // u_bloom (Pilotensicht): die Sonne blendet weich in den Himmel hinein, statt als flache Scheibe dazustehen
  /* Milchstrasse (Nachthimmel der Pilotensicht): ein Band entlang der echten galaktischen Ebene (u_gal: Szene → galaktisch),
     zum Zentrum im Schützen hin breiter und heller, die Winter-Milchstrasse (Fuhrmann, Einhorn) schwach, die Schwanwolke hell,
     dazu der dunkle Riss vom Schwan zum Adler. Körnung aus dem Wolkenrauschen in zwei Projektionen (ohne Naht). */
  const MILKY = `uniform mat3 u_gal; uniform float u_mw; uniform sampler2D u_mwN;
    float milky(vec3 d){
      vec3 g = u_gal*d; float r = max(length(g.xy), 1e-4); vec2 cs = g.xy/r; float b = atan(g.z, r);
      float dc = 1. - cs.x, wid = .085 + .085*exp(-dc*6.), A = .3 + .7*exp(-dc*1.15);
      A += .3*exp(-(1. - dot(cs, vec2(.191, .982)))*22.);
      float w = cs.x*cs.x, n1 = mix(texture2D(u_mwN, vec2(g.y, g.z)*1.6 + .17).g, texture2D(u_mwN, vec2(g.x, g.z)*1.6 + .53).g, w);
      float n2 = mix(texture2D(u_mwN, vec2(g.y, g.z)*4.1 + .71).b, texture2D(u_mwN, vec2(g.x, g.z)*4.1 + .29).b, w);
      float rl = 1. - smoothstep(.06, .19, 1. - dot(cs, vec2(.731, .682)));
      float rift = rl*exp(-pow((b - .035 - .03*(n1 - .5))/(.024 + .03*n2), 2.))*.85;
      float bw = b/wid;
      return A*exp(-bw*bw)*(.45 + .9*n1*n1 + .35*(n2 - .5))*(1. - rift)*smoothstep(-.02, .2, d.y);
    }`;
  /* Mond: eine Kugel, von der echten Sonne beleuchtet (so stimmen Phase und die Lage der hellen Seite von selbst), Oberfläche
     aus dem eigenen Mondbild, Licht nach Lommel-Seeliger (der Vollmond ist fast gleichmässig hell, nicht wie eine Kugel
     schattiert), die Nachtseite schwach im Erdschein. Darum ein Hof, der nachts den Himmel um den Mond aufhellt.
     u_moon: x Sinus des Bildradius, y Erdschein, z Hof, w an. u_moonC: Farbe und Helligkeit der beleuchteten Seite. */
  const MOONF = `uniform vec3 u_moonD, u_moonR, u_moonN, u_moonC; uniform vec4 u_moon; uniform sampler2D u_moonT;
    vec3 moon(vec3 d){
      float cd = dot(d, u_moonD); if (cd < .2) return vec3(0.);
      float t = 1. - cd; vec3 c = vec3(0.);
      if (u_moon.z > .001) c = vec3(.72, .8, 1.)*u_moon.z*(exp(-t*12000.)*.32 + exp(-t*900.)*.12 + exp(-t*70.)*.05);
      vec2 q = vec2(dot(d, u_moonR), dot(d, u_moonN))/u_moon.x; float r = length(q);
      if (r < 1.) {
        vec3 N = q.x*u_moonR + q.y*u_moonN - sqrt(1. - r*r)*u_moonD;
        float mu0 = dot(N, u_sunD), mu = sqrt(1. - r*r), alb = texture2D(u_moonT, q*.5 + .5).r;
        float lit = pow(2.*max(mu0, 0.)/(max(mu0, 0.) + mu + .03), .6)*smoothstep(-.03, .05, mu0);
        c += (u_moonC*lit + vec3(.55, .62, .78)*u_moon.y)*alb*smoothstep(1., .9, r);
      }
      return c;
    }`;
  const FS_SKY = HI + SKYF + MILKY + MOONF + `varying vec3 v_d; varying float v_y; uniform float u_flat, u_bloom; uniform vec3 u_bot;
    void main(){ vec3 d = normalize(v_d); float mu = max(dot(d, u_sunD), 0.);
      vec3 c = u_flat > .5 ? mix(u_bot, u_top, smoothstep(.25, 1., v_y)) : skyCol(d) + vec3(1., .95, .85)*(smoothstep(.99985, .99993, mu) + u_bloom*(pow(mu, 900.)*.5 + pow(mu, 6000.)*.9))*u_sg;
      if (u_mw > .0005) c += vec3(.82, .87, 1.)*milky(d)*u_mw;
      if (u_moon.w > .5) c += moon(d);
      gl_FragColor = vec4(c, 1.); }`;
  /* Sterne (Dezember 2026): jeder Stern ein weicher Punkt am echten Ort. Helligkeit und Grösse nach seiner Grösse (mag),
     ein Hauch Farbe nach B−V. Zum Horizont hin mehr Luft: schwächer und röter (Luftmasse nach Kasten & Young, vereinfacht).
     u_st: x Grenzgrösse (Dämmerung), y Gesamtstärke (Wolken, Mond), z Uhr fürs Funkeln (s), w Funkeln an. u_px: Bildpunkte je CSS-Pixel. */
  const VS_STAR = `attribute vec4 a_s, a_c; uniform mat4 u_mvp; uniform mat3 u_eq; uniform vec4 u_st; uniform float u_px; varying vec4 v_c;
    void main(){
      vec3 d = u_eq*a_s.xyz; float h = max(d.y, 0.), X = 1./(h + .025*exp(-11.*h));
      float m = a_s.w + .3*(X - 1.), b = clamp((u_st.x - m)/4.2, 0., 1.), f = smoothstep(0., .5, u_st.x - m);
      float tw = a_c.a < 0. ? 1. : 1. + u_st.w*(.07 + .45*pow(1. - h, 8.))*sin(u_st.z*(4. + 6.*a_c.a) + a_c.a*61.);   // a < 0: Planet, funkelt nicht
      vec3 c = a_c.rgb*mix(vec3(1.), vec3(1., .74, .5), clamp((X - 1.)/16., 0., 1.));
      float I = f*mix(.4, 1., b*b)*tw*u_st.y;                 // schwache Sterne etwas kräftiger: auf dem Handy sonst kaum zu sehen
      v_c = vec4(c*I, 3.6 + 2.8*(1. - b));
      vec4 p = u_mvp*vec4(d, 0.);
      gl_Position = I > .004 && d.y > -.03 ? vec4(p.xy, 0., p.w) : vec4(2., 2., 2., 1.);
      gl_PointSize = (2.8 + 5.6*b*b*b)*u_px*(1. + .2*max(0., -1. - m));
    }`;
  const FS_STAR = HI + `varying vec4 v_c; void main(){ vec2 q = gl_PointCoord*2. - 1.; float r2 = dot(q, q); if (r2 > 1.) discard;
    float k = v_c.a, a = (exp(-r2*k) - exp(-k))/(1. - exp(-k)); gl_FragColor = vec4(v_c.rgb*a, 1.); }`;
  const VS_TER = `attribute vec3 a_pos, a_n; attribute vec2 a_uv, a_duv; attribute float a_w, a_sh, a_cv;
    uniform mat4 u_mvp; varying vec3 v_pos, v_n; varying vec2 v_uv, v_duv; varying float v_w, v_sh, v_cv;
    void main(){ v_pos = a_pos; v_n = a_n; v_uv = a_uv; v_duv = a_duv; v_w = a_w; v_sh = a_sh; v_cv = a_cv; gl_Position = u_mvp*vec4(a_pos, 1.); }`;
  const FS_TER = d => (d ? '#extension GL_OES_standard_derivatives : enable\n' : '') + HI + `
    varying vec3 v_pos, v_n; varying vec2 v_uv, v_duv; varying float v_w, v_sh, v_cv;
    uniform vec3 u_sun, u_sunCol, u_amb, u_eye, u_fog; uniform vec2 u_c; uniform vec3 u_f;   // u_f: Radius, Nebel ab, Nebel bis
    uniform sampler2D u_ov0, u_ov1, u_dr, u_noise, u_cov; uniform float u_ovMix, u_ovA, u_drape, u_ex, u_glow;
    uniform vec4 u_cv, u_cl; uniform vec2 u_coff, u_sunH;   // u_cl: Wolken an, Basis, Massstab, Nebel-Obergrenze (Szenenhöhe)
    void main(){
      float r = length(v_pos.xz - u_c), edge = 1. - smoothstep(u_f.x*.94, u_f.x, r);
      if (edge < .01) discard;
      vec3 n = normalize(v_n); float h = v_pos.y/u_ex;
      vec3 c = mix(vec3(.45,.58,.34), vec3(.29,.43,.27), smoothstep(650., 1500., h));
      c = mix(c, vec3(.57,.61,.39), smoothstep(1750., 2150., h));
      c = mix(c, vec3(.60,.58,.55), smoothstep(2250., 2700., h));
      float steep = smoothstep(.82, .60, n.y);
      c = mix(c, vec3(.53,.51,.49), steep*.85);
      c = mix(c, vec3(.95,.97,1.), smoothstep(2750., 3150., h)*(1. - steep*.5));
      c *= 1. + v_cv*.3;                                        // Grate heller, Rinnen dunkler: die Form bleibt auch im Schatten lesbar
      c = mix(c, vec3(.20,.42,.58), smoothstep(.35, .65, v_w));
      ${d ? 'float f = h/100., fw = fwidth(f); float l = (1. - smoothstep(0., 1.3*fw, abs(fract(f - .5) - .5)))*clamp(1. - fw*2.5, 0., 1.); c *= 1. - l*.22*(1. - smoothstep(.35, .65, v_w))*(1. - u_drape);' : ''}
      float cs = 0., fg = 0.;
      if (u_cl.x > 0.) {
        // Schatten der Wolken wandert über das Gelände (dem Sonnenstand nach versetzt)
        vec2 sp = v_pos.xz + u_sunH*max(0., u_cl.y - v_pos.y);
        float cov = texture2D(u_cov, sp*u_cv.xy + u_cv.zw).r, th = 1.02 - cov*1.04;
        cs = smoothstep(th, th + .09, texture2D(u_noise, sp/u_cl.z + u_coff).r)*step(v_pos.y, u_cl.y)*u_cl.x;
      }
      if (u_cl.w > 0. && v_pos.y < u_cl.w) fg = smoothstep(.5, .8, texture2D(u_cov, v_pos.xz*u_cv.xy + u_cv.zw).g);
      float dif = max(dot(n, u_sun), 0.)*v_sh*(1. - .8*cs)*(1. - .85*fg);
      float hemi = .8 + .28*n.y;                               // Himmelslicht: flache Stellen heller als steile
      vec3 lit = c*(u_amb*hemi*(1. - .16*cs) + u_sunCol*dif);
      vec4 dr = texture2D(u_dr, v_duv);
      lit = mix(lit, dr.rgb*(1. + v_cv*.16)*(u_amb*1.25*hemi + u_sunCol*(.35 + .65*dif)), u_drape);
      vec4 ov = mix(texture2D(u_ov0, v_uv), texture2D(u_ov1, v_uv), u_ovMix)*u_ovA;
      lit = lit*(1. - ov.a) + ov.rgb*(.72 + .28*dif);
      if (u_glow > .001) {
        // Glow-Look: wie in der Dämmerung. Die Kartenfarben (Wald, Wiese, Fels, Schnee) bleiben erkennbar, nur dunkler und
        // kühler, damit Wind und Thermik darauf leuchten; feine Höhenlinien in Cyan
        vec3 nt = lit*vec3(.50, .54, .72)*(1. + v_cv*.35) + vec3(.012, .010, .040);
        ${d ? 'float g5 = h/500., gw = fwidth(g5), g1 = h/100., gw1 = fwidth(g1); nt += vec3(.17, .94, 1.)*((1. - smoothstep(0., 1.4*gw, abs(fract(g5 - .5) - .5)))*.07 + (1. - smoothstep(0., 1.2*gw1, abs(fract(g1 - .5) - .5)))*.035*clamp(1. - gw1*2.5, 0., 1.));' : ''}
        nt = mix(nt, vec3(.03, .06, .13), smoothstep(.35, .65, v_w));
        lit = mix(lit, nt, u_glow);
        // Schnee und helle Felsen gedämpft, damit Wind und Wirbel auch dort sichtbar bleiben
        float lum = dot(lit, vec3(.3, .55, .15));
        lit *= 1. - .42*smoothstep(.45, .95, lum)*clamp(u_glow*2., 0., 1.);
      }
      float fd = length(v_pos - u_eye);
      lit = mix(lit, u_fog, clamp((fd - u_f.y)/(u_f.z - u_f.y), 0., .6));
      gl_FragColor = vec4(lit, edge);
    }`;
  const VS_LINE = `attribute vec3 a_p, a_q, a_m; attribute vec4 a_col; attribute float a_sp;
    uniform mat4 u_mvp; uniform vec2 u_vp; uniform float u_bias; uniform vec2 u_fade;
    varying vec4 v_col; varying float v_d, v_s, v_sp, v_f;
    void main(){
      vec4 cp = u_mvp*vec4(a_p, 1.), cq = u_mvp*vec4(a_q, 1.);
      v_f = u_fade.y > 0. ? 1. - smoothstep(u_fade.x, u_fade.y, cp.w) : 1.;   // feine Seile verschwinden in der Ferne
      // reicht ein Ende hinter die Kamera, wird der Abschnitt kurz vor ihr gekappt: so bleibt die Breite überall gleich
      if (cp.w < 2. && cq.w > 2.) cp = mix(cq, cp, (cq.w - 2.)/(cq.w - cp.w));
      else if (cq.w < 2. && cp.w > 2.) cq = mix(cp, cq, (cp.w - 2.)/(cp.w - cq.w));
      vec2 dir = (cq.xy/max(cq.w, 1e-3) - cp.xy/max(cp.w, 1e-3))*u_vp; float l = length(dir);
      dir = l > 1e-4 ? dir/l : vec2(1., 0.);
      float side = sign(a_m.x), flip = abs(a_m.x) > 1.5 ? -1. : 1.;       // Betrag 2: Ende des Abschnitts, Richtung gespiegelt
      cp.xy += vec2(-dir.y, dir.x)*side*flip*a_m.z*2./u_vp*cp.w;
      cp.z -= u_bias*cp.w;
      v_col = a_col; v_d = a_m.y; v_s = side; v_sp = a_sp; gl_Position = cp;
    }`;
  const FS_LINE = HI + `varying vec4 v_col; varying float v_d, v_s, v_sp, v_f; uniform float u_time, u_alpha, u_flow, u_dash;
    void main(){
      float a = v_col.a*u_alpha*v_f*(1. - smoothstep(.5, 1., abs(v_s)));
      if (u_flow > 0.) { float f = fract(v_d/u_flow - u_time*v_sp); a *= .1 + .9*f*f*f; }
      if (u_dash > 0.) a *= step(.45, fract(v_d/u_dash));
      gl_FragColor = vec4(v_col.rgb, a);
    }`;
  // Leuchtstreifen (Partikel): Kopf und Schwanz je Streifen, vier Ecken; Breite in Bildpunkten. Wind und Thermik als Motion-Grafik.
  const VS_STR = `attribute vec3 a_h, a_t, a_m; attribute vec4 a_c;
    uniform mat4 u_mvp; uniform vec2 u_vp; uniform float u_wk; varying vec4 v_c; varying vec2 v_q;
    void main(){
      vec4 h = u_mvp*vec4(a_h, 1.), t = u_mvp*vec4(a_t, 1.);
      if (h.w < 2. || t.w < 2.) { gl_Position = vec4(2., 2., 2., 1.); v_c = vec4(0.); v_q = vec2(1.); return; }
      vec2 d = (h.xy/h.w - t.xy/t.w)*u_vp; float l = length(d); d = l > 1e-3 ? d/l : vec2(1., 0.);
      float w = a_m.z*u_wk; vec4 p = a_m.y < .5 ? h : t;
      p.xy += (vec2(-d.y, d.x)*a_m.x*w + d*(a_m.y < .5 ? w : -w*.5))*2./u_vp*p.w;
      p.z -= .0008*p.w;
      v_c = a_c; v_q = vec2(a_m.y, a_m.x); gl_Position = p;
    }`;
  const FS_STR = HI + `varying vec4 v_c; varying vec2 v_q; uniform float u_core, u_a; uniform vec3 u_tint;
    void main(){
      // leuchtender Punkt vorn, kurzer weicher Schweif dahinter: sieht aus wie fliessende Punkte, nicht wie Striche
      float s = abs(v_q.y), hd = 1. - smoothstep(0., .3, v_q.x), a = v_c.a*u_a*pow(1. - v_q.x, 2.2)*(u_core > .5 ? 1. - s*s : (1. - s)*(1. - s))*(1. + hd*.9);
      vec3 c = u_core < -.5 ? u_tint : mix(v_c.rgb, vec3(1.), hd*.45*step(.5, u_core)); gl_FragColor = vec4(c*a, a); }`;
  /* Lichtsäulen (Score je Startplatz): senkrechtes Band, zur Kamera gedreht, unten hell und nach oben auslaufend,
     pulsiert sanft; ein Lichtring steigt langsam hoch. a_s: -1/1 Seite, a_v: 0 unten bis 1 oben. */
  const VS_PIL = 'attribute vec3 a_p; attribute float a_s; attribute float a_v; attribute vec4 a_c; attribute float a_w; uniform mat4 u_mvp; uniform vec2 u_vp; uniform float u_sty; varying vec4 v_c; varying float v_s; varying float v_v; void main(){ v_c = a_c; v_s = a_s; v_v = a_v; vec4 p = u_mvp*vec4(a_p, 1.); p.x += a_s*a_w*(u_sty < .5 ? 1. - .55*a_v : 1.)*2./u_vp.x*p.w; gl_Position = p; }';
  /* Stil 0 Glow (weich, additiv), 1 Messskala (Rahmen, Füllung, Striche), 2 Nadel (dünner Stab mit Rautenkopf), 3 LED-Segmente.
     Bei 1 bis 3 trägt a_c.a den Score 0..1 (Füllhöhe), bei 0 die Phase des Pulses. */
  const FS_PIL = HI + 'varying vec4 v_c; varying float v_s; varying float v_v; uniform float u_t; uniform float u_sty; void main(){ vec3 c = v_c.rgb; float ax = abs(v_s);'
    + ' if (u_sty < .5) { float ph = v_c.a; float k = .72 + .28*sin(u_t*2.1 + ph*6.283); float r = fract(u_t*.28 + ph); float band = exp(-pow((v_v - r)*9., 2.))*.9; float a = pow(1. - v_v, 1.6)*(1. - v_s*v_s)*k + band*(1. - v_s*v_s)*(1. - v_v); gl_FragColor = vec4(c*a, a*.6); return; }'
    + ' float f = v_c.a; vec3 col = c; float a = 0.;'
    + ' if (u_sty < 1.5) { if (ax > .8) { col = vec3(.93); a = .9; } else if (ax < .62) { if (v_v < f) { a = .9; float sc = fract(u_t*.45)*f; col = c + .45*exp(-pow((v_v - sc)*40., 2.)); } else { col = vec3(.05,.08,.1); a = .45; }'
    + '   float tk = fract(v_v*10. + .5); if (abs(tk - .5) < .045) { col = vec3(.02,.04,.05); a = .9; } if (abs(v_v - f) < .012) { col = vec3(1.); a = 1.; } } }'
    + ' else if (u_sty < 2.5) { float head = 1. - abs(v_v - .93)/.07; if (head > 0. && ax < head) { a = 1.; col = mix(c, vec3(1.), .25 + .35*sin(u_t*3.)*sin(u_t*3.)); } else if (v_v < .9 && ax < .2) { a = .95; } }'
    + ' else { float sg = floor(v_v*10.), fr = fract(v_v*10.); if (fr < .74 && ax < .86) { if (sg < floor(f*10. + .5)) { a = .95; float top = step(floor(f*10. + .5) - 1., sg); col = mix(c, vec3(1.), top*(.3 + .3*sin(u_t*4.))); } else { col = c*.35; a = .3; } } }'
    + ' gl_FragColor = vec4(col, a); }';
  /* Feine Lichtfäden (Wind in 3D): je Teilchen ein bis zwei Linienstücke, ein Pixel breit, vorn hell, hinten auslaufend */
  const VS_FL = 'attribute vec3 a_p; attribute vec4 a_c; uniform mat4 u_mvp; varying vec4 v_c; void main(){ v_c = a_c; vec4 p = u_mvp*vec4(a_p, 1.); p.z -= .0008*p.w; gl_Position = p; }';
  const FS_FL = HI + 'varying vec4 v_c; uniform float u_a; void main(){ float a = v_c.a*u_a; gl_FragColor = vec4(v_c.rgb*a, a); }';
  /* Wind als einzelne Körner: jeder Punkt rund und weich, hellere Körner etwas grösser (Grösse in Pixeln, u_ps je Gerät) */
  const VS_DOT = 'attribute vec3 a_p; attribute vec4 a_c; uniform mat4 u_mvp; uniform float u_ps; varying vec4 v_c; void main(){ v_c = a_c; vec4 p = u_mvp*vec4(a_p, 1.); p.z -= .0008*p.w; gl_Position = p; gl_PointSize = u_ps*(.7 + 1.5*sqrt(clamp(a_c.a, 0., 1.)))*clamp(2400./p.w, .55, 1.6); }';
  // u_core: heller Kern (Pilotensicht 0: über Nebelmeer und Schnee sähen helle Kerne wie Ringe aus)
  const FS_DOT = HI + 'varying vec4 v_c; uniform float u_a, u_core; void main(){ vec2 q = gl_PointCoord*2. - 1.; float r = dot(q, q); if (r > 1.) discard; float a = v_c.a*u_a*(1. - r)*(1. - r)*1.6; vec3 c = mix(v_c.rgb, vec3(1.), u_core*(1. - r)*clamp(v_c.a*1.4, 0., 1.)); gl_FragColor = vec4(c*a, a); }';
  /* Bloom (Schein um die Wind- und Thermik-Teilchen, wie im Prototyp): Teilchen in halber Auflösung, mit der Tiefe des Geländes
     (hinter Bergen leuchtet nichts durch), weichgezeichnet und aufaddiert */
  const VS_Q = 'attribute vec2 a_p; varying vec2 v_uv; void main(){ v_uv = a_p*.5 + .5; gl_Position = vec4(a_p, 0., 1.); }';
  const FS_BLUR = HI + `varying vec2 v_uv; uniform sampler2D u_t; uniform vec2 u_d; uniform float u_k;
    void main(){ vec4 c = texture2D(u_t, v_uv)*.227027;
      c += (texture2D(u_t, v_uv + u_d*1.3846) + texture2D(u_t, v_uv - u_d*1.3846))*.316216;
      c += (texture2D(u_t, v_uv + u_d*3.2308) + texture2D(u_t, v_uv - u_d*3.2308))*.070270;
      gl_FragColor = c*u_k; }`;
  const VS_CLD = 'attribute vec4 a_pos; uniform mat4 u_mvp; uniform float u_lift, u_kv; varying vec3 v_pos; void main(){ v_pos = vec3(a_pos.x, a_pos.y + u_lift + u_kv*a_pos.w, a_pos.z); gl_Position = u_mvp*vec4(v_pos, 1.); }';
  const FS_CLD = HI + `varying vec3 v_pos; uniform sampler2D u_noise, u_cov; uniform vec4 u_cv; uniform vec2 u_off; uniform vec3 u_lit, u_dim, u_eye, u_fogc, u_sunD;
    uniform float u_k, u_R, u_sc, u_fog, u_a, u_hzk;
    void main(){
      float edge = 1. - smoothstep(u_R*.86, u_R*.985, length(v_pos.xz));
      if (edge < .01) discard;
      vec2 q = v_pos.xz/u_sc + u_off; vec4 cv = texture2D(u_cov, v_pos.xz*u_cv.xy + u_cv.zw);
      float n = texture2D(u_noise, q).r, d = texture2D(u_noise, q*3.3 + u_off*.7).g, a; vec3 c;
      if (u_fog > .5) {
        // Nebelmeer: geschlossene Decke mit sanften Wellen, nur wo die Prognose tiefe Wolken zeigt
        a = (.5 + .3*n)*smoothstep(.5, .8, cv.g);
        c = mix(u_dim, u_lit, .5 + .5*u_k)*(.9 + .1*d);
        if (u_hzk > 0.) {
          // Pilotensicht: dichte Decke mit grossen, sanften Wogen; in der Ferne geht sie im Dunst auf
          vec2 qf = v_pos.xz/1500. + u_off*2.;
          float f0 = texture2D(u_noise, qf).r, f1 = texture2D(u_noise, qf + u_sunD.xz*.018).r, big = texture2D(u_noise, v_pos.xz/7000. + .43).b;
          a = (.86 + .14*f0)*smoothstep(.45, .75, cv.g);
          c = mix(u_dim, u_lit, clamp(.5 + .4*u_k + (f1 - f0)*3. + (big - .5)*.25, 0., 1.))*(.92 + .1*f0);
          c = mix(c, u_fogc, (1. - exp(-length(v_pos - u_eye)/u_hzk))*.7);
        }
      } else {
        // Quellwolken: die Schwelle steigt nach oben, so wölben sich die Wolken; bei voller Bedeckung eine Decke
        float th = 1.02 - cv.r*1.04 + u_k*(.07 + .2*(1. - cv.r)) + (d - .5)*.1*u_k;
        a = smoothstep(th, th + .09, n)*.6;
        c = mix(u_dim, u_lit, clamp(u_k*.8 + .25*smoothstep(th, th + .35, n), 0., 1.));
      }
      gl_FragColor = vec4(c, a*edge*u_a);
    }`;
  /* Quellwolken als weiche Ballen (Pilotensicht, o.look): jede Wolke aus einem Dutzend kamerazugewandter Ballen, unten flach
     auf der Basis, oben zur Kuppel gehäuft. Licht je Ballen aus seiner Lage in der Wolke (Sonnenseite hell, Unterseite und
     Schattenseite grau), der Rand vom Rauschen ausgefranst. Über Kopf blenden sie aus: von unten wären flache Ballen keine Wolken. */
  const VS_PUFF = `attribute vec4 a_c; attribute vec4 a_s; attribute vec3 a_o; attribute vec2 a_q;
    uniform mat4 u_mvp; uniform vec3 u_rt, u_up, u_eye, u_sv; uniform vec2 u_dr; uniform float u_RR, u_t;
    varying vec2 v_q; varying vec3 v_p; varying float v_base, v_seed, v_a, v_l;
    void main(){
      vec3 c = a_c.xyz; c.xz = mod(c.xz + u_dr + u_RR, 2.*u_RR) - u_RR;      // ziehen mit dem Wind, am Rand kommen sie wieder
      float sz = a_c.w*(1. + .04*sin(u_t*.21 + a_s.x*40.));                   // ganz leise wachsen und schrumpfen
      vec3 p = c + (u_rt*a_q.x + u_up*a_q.y)*sz;
      v_q = a_q; v_p = p; v_base = a_s.y; v_seed = a_s.x;
      float k = clamp((c.y - a_s.y)/max(1., a_s.w - a_s.y), 0., 1.), ol = length(a_o);
      float sd = ol > .01 ? dot(a_o/ol, u_sv)*min(1., ol) : 0.;
      v_l = clamp(.2 + .48*k + .3*sd + .12*u_sv.y, 0., 1.);
      vec3 d = c - u_eye; float el = d.y/max(1., length(d));
      v_a = a_s.z*(1. - smoothstep(u_RR*.8, u_RR*.97, max(abs(c.x), abs(c.z))))*(1. - smoothstep(.3, .52, el));
      gl_Position = u_mvp*vec4(p, 1.);
    }`;
  const FS_PUFF = HI + SKYF + `varying vec2 v_q; varying vec3 v_p; varying float v_base, v_seed, v_a, v_l;
    uniform sampler2D u_noise; uniform vec3 u_lit, u_dim, u_eye; uniform float u_vis, u_ex, u_a;
    void main(){
      float r2 = dot(v_q, v_q); if (r2 > 1.) discard;
      vec2 nq = v_q*.42 + vec2(v_seed*7.31, v_seed*3.17);
      float n = texture2D(u_noise, nq).r*.6 + texture2D(u_noise, nq*2.7 + .37).g*.4;
      // ausgefranst: das Rauschen frisst sich von aussen in den Ballen, die Mitte bleibt dicht
      float d = 1. - sqrt(r2), dens = clamp(d*1.9 - (1. - n)*.95, 0., 1.);
      float a = dens*dens*(3. - 2.*dens)*smoothstep(v_base - 10.*u_ex, v_base + 90.*u_ex, v_p.y)*v_a*u_a;   // flache Unterseite
      if (a < .01) discard;
      vec3 c = mix(u_dim, u_lit, clamp(v_l + (n - .5)*.22 + (d - .5)*.08, 0., 1.));
      vec3 vd = normalize(v_p - u_eye); float hz = 1. - exp(-length(v_p - u_eye)/u_vis);
      c = mix(c, skyCol(normalize(vec3(vd.x, max(vd.y, 0.)*.25 + .02, vd.z))), clamp(hz*.85, 0., .9));
      gl_FragColor = vec4(c, a*(1. - hz*.3));
    }`;
  /* Echtes Gelände (AFC-Welt): Kacheln mit Luftbild, sanft eingeblendet (Höhe wächst aus der Elternkachel) */
  const VS_WT = `attribute vec3 a_pos; attribute float a_hp; attribute vec2 a_n, a_uv, a_img; attribute float a_cv;
    uniform mat4 u_mvp; uniform float u_morph; varying vec3 v_pos; varying vec2 v_n, v_uv, v_img; varying float v_cv;
    void main(){ vec3 p = vec3(a_pos.x, mix(a_pos.y, a_hp, u_morph), a_pos.z); v_pos = p; v_n = a_n; v_uv = a_uv; v_img = a_img; v_cv = a_cv; gl_Position = u_mvp*vec4(p, 1.); }`;
  const FS_WT = d => (d ? '#extension GL_OES_standard_derivatives : enable\n' : '') + HI + `
    varying vec3 v_pos; varying vec2 v_n, v_uv, v_img; varying float v_cv;
    uniform vec3 u_sun, u_sunCol, u_amb, u_eye; uniform vec2 u_c; uniform vec3 u_f;
    uniform sampler2D u_img, u_ov0, u_ov1, u_noise, u_cov, u_sh; uniform float u_ovMix, u_ovA, u_drape, u_ex, u_glow, u_disc, u_time; uniform sampler2D u_snow; uniform vec4 u_snw;` + SKYF + SMF + `
    uniform vec4 u_cv, u_cl, u_shr, u_hz; uniform vec2 u_coff, u_sunH;   // u_shr: Schattenbild (Mitte, 1/Breite, an); u_hz: Dunst (Sichtweite m, Stärke, Höhe m, Ende m)
    void main(){
      float r = length(v_pos.xz - u_c), edge = u_disc > 0. ? 1. - smoothstep(u_disc*.94, u_disc, r) : 1.;
      if (edge < .01) discard;
      vec3 n = normalize(vec3(v_n.x, sqrt(max(.02, 1. - dot(v_n, v_n))), v_n.y)); float h = v_pos.y/u_ex;
      // gezeichnete Farben (wenn das Luftbild aus ist), wie beim Relief
      vec3 c = mix(vec3(.45,.58,.34), vec3(.29,.43,.27), smoothstep(650., 1500., h));
      c = mix(c, vec3(.57,.61,.39), smoothstep(1750., 2150., h));
      c = mix(c, vec3(.60,.58,.55), smoothstep(2250., 2700., h));
      float steep = smoothstep(.82, .60, n.y);
      c = mix(c, vec3(.53,.51,.49), steep*.85);
      c = mix(c, vec3(.95,.97,1.), smoothstep(2750., 3150., h)*(1. - steep*.5));
      c *= 1. + v_cv*.3;
      vec4 im = texture2D(u_img, v_img); vec3 ph = im.rgb; float wa = 1. - smoothstep(.70, .90, im.a);   // Alpha 160/255: See
      float cs = 0., fg = 0.;
      if (u_cl.x > 0.) {
        vec2 sp = v_pos.xz + u_sunH*max(0., u_cl.y - v_pos.y);
        float cov = texture2D(u_cov, sp*u_cv.xy + u_cv.zw).r, th = 1.02 - cov*1.04;
        cs = smoothstep(th, th + .09, texture2D(u_noise, sp/u_cl.z + u_coff).r)*step(v_pos.y, u_cl.y)*u_cl.x;
      }
      if (u_cl.w > 0. && v_pos.y < u_cl.w) fg = smoothstep(.5, .8, texture2D(u_cov, v_pos.xz*u_cv.xy + u_cv.zw).g);
      vec2 st = (v_pos.xz - u_shr.xy)*u_shr.z + .5;
      float sh = u_shr.w > 0. && st.x > 0. && st.y > 0. && st.x < 1. && st.y < 1. ? texture2D(u_sh, st).r : 1.;
      sh = mixSh(sh, v_pos, n);
      if (u_smi.z > 1.5) { gl_FragColor = vec4(vec3(u_smi.z > 2.5 ? sh : mixSh(1., v_pos, n)), 1.); return; }   // Prüfansicht
      float dif = max(dot(n, u_sun), 0.)*sh*(1. - .8*cs)*(1. - .85*fg);
      float hemi = .8 + .28*n.y;
      vec3 L = u_amb*hemi*(1. - .16*cs) + u_sunCol*dif;
      vec3 lit = c*L;
      // Luftbild: es trägt schon das Licht des Aufnahmetags. Darum nur zur Hälfte neu beleuchten: Tageszeit,
      // Bergschatten und Wolkenschatten wirken, die echten Farben bleiben.
      float day = clamp(dot(u_amb, vec3(.33)) * 1.9 - .45, 0., 1.);
      // tiefe Sonne: das Licht des Aufnahmetags tritt zurück, Hänge zur Sonne glühen, abgewandte liegen im Schatten
      float lowK = smoothstep(.04, .45, u_sun.y);
      vec3 pl = ph*(.42*(.35 + .65*day)*(.4 + .6*lowK)*vec3(1.) + (.78 + .42*(1. - lowK))*L)*(1. + v_cv*.10);
      // Nahbereich (Blick vom Start): feine Körnung, damit Wiese und Schnee aus der Nähe nicht verwaschen wirken
      float det = 1. - smoothstep(40., 420., length(v_pos - u_eye));
      float gr = det*((texture2D(u_noise, v_pos.xz/2.7).r - .5)*.12 + (texture2D(u_noise, v_pos.xz/.83).g - .5)*.08);
      pl *= 1. + gr;
      // Schnee über dem Sommer-Luftbild: aus der Schneekarte (ICON-CH1, je Zelle 0-100 %) oder aus der Schneegrenze der Jahreszeit.
      // Er liegt zuerst oben, auf flachem Gelände und an Schattenhängen; steile Wände und Wald bleiben länger dunkel.
      if (u_snw.x > .5) {
        float sd = u_snw.z > .5 ? texture2D(u_snow, v_uv).r : 1.;
        float cover = sd < .99 ? sd*2.55 : smoothstep(u_snw.y - 180., u_snw.y + 260., h);
        float lum = dot(ph, vec3(.3, .55, .15)), forest = smoothstep(.34, .18, lum)*smoothstep(-.02, .04, ph.g - ph.r);
        float nz = texture2D(u_noise, v_pos.xz/170.).r*.5 + texture2D(u_noise, v_pos.xz/37.).g*.5;
        float k = cover*1.3 - smoothstep(.55, .25, n.y)*.55 - forest*.45 + (nz - .5)*.35 + max(0., -dot(n.xz, u_sun.xz))*.08;
        float sw = smoothstep(.42, .62, k)*(1. - wa)*(1. - .7*forest);   // im Wald bleibt es dunkel, nur etwas Schnee zwischen den Bäumen
        // Schnee: hell, aber mit Relief; Schatten bläulich (Himmelslicht), Sonnenseite warm
        vec3 sc = vec3(.84, .87, .93)*(u_amb*vec3(.8, .87, 1.02)*(.7 + .3*n.y) + u_sunCol*dif*(.74 + .3*smoothstep(.35, .05, u_sun.y)))*(1. + v_cv*.12)*(1. + gr*.9);
        pl = mix(pl, sc, sw);
      }
      if (wa > .01) {
        // See: Himmel spiegelt sich (je flacher der Blick, desto mehr), kleine Wellen, Glitzern in der Sonne; die Farbe
        // des Wassers aus dem Luftbild bleibt darunter sichtbar (Brienzersee türkis, Thunersee blau)
        vec2 q = v_pos.xz;
        vec2 rp = (texture2D(u_noise, q/53. + vec2(u_time*.011, u_time*.007)).gb + texture2D(u_noise, q/19. - vec2(u_time*.017, -u_time*.013)).gb - 1.)*.07;
        vec3 wn = normalize(vec3(rp.x, 1., rp.y)), vd = normalize(v_pos - u_eye), rf = reflect(vd, wn);
        float fr = .03 + .97*pow(1. - max(dot(-vd, wn), 0.), 5.);
        vec3 sky = skyCol(vec3(rf.x, max(rf.y, .02), rf.z));
        float gl2 = pow(max(dot(rf, u_sun), 0.), 380.)*7. + pow(max(dot(rf, u_sun), 0.), 40.)*.25;
        vec3 wc = ph*(.30 + .55*dot(u_amb, vec3(.33)))*(1. - .5*cs);
        wc = mix(wc, sky*(.75 + .25*sh), clamp(fr*1.25, 0., 1.)) + u_sunCol*gl2*sh*(1. - cs)*(1. - fg);
        pl = mix(pl, wc, wa);
      }
      lit = mix(lit, pl, u_drape);
      vec4 ov = mix(texture2D(u_ov0, v_uv), texture2D(u_ov1, v_uv), u_ovMix)*u_ovA;
      lit = lit*(1. - ov.a) + ov.rgb*(.72 + .28*dif);
      if (u_glow > .001) {
        vec3 nt = lit*vec3(.50, .54, .72)*(1. + v_cv*.35) + vec3(.012, .010, .040);
        ${d ? 'float g5 = h/500., gw = fwidth(g5), g1 = h/100., gw1 = fwidth(g1); nt += vec3(.17, .94, 1.)*((1. - smoothstep(0., 1.4*gw, abs(fract(g5 - .5) - .5)))*.07 + (1. - smoothstep(0., 1.2*gw1, abs(fract(g1 - .5) - .5)))*.035*clamp(1. - gw1*2.5, 0., 1.));' : ''}
        lit = mix(lit, nt, u_glow);
        float lum = dot(lit, vec3(.3, .55, .15));
        lit *= 1. - .42*smoothstep(.45, .95, lum)*clamp(u_glow*2., 0., 1.);
      }
      // Dunst: ferne Berge werden blasser und blauer (Luftperspektive), unten dichter als oben; am Rand ganz im Himmel
      float fd = length(v_pos - u_eye), hk = exp(-max(0., min(v_pos.y, u_eye.y)/u_ex - 400.)/u_hz.z);
      float hz = (1. - exp(-fd/u_hz.x*(.55 + .45*hk)))*u_hz.y;
      hz = max(hz, smoothstep(u_hz.w*.7, u_hz.w, fd));
      vec3 vd2 = v_pos - u_eye; lit = mix(lit, skyCol(normalize(vec3(vd2.x, max(vd2.y, 0.)*.25 + .015*fd, vd2.z))), clamp(hz, 0., 1.));
      gl_FragColor = vec4(lit, edge);
    }`;
  /* Feine Schatten (Schattenbild aus Sonnensicht, Tiefe in RGBA verpackt): Grate, Häuser und Bäume werfen scharfe Schatten.
     Ausserhalb mischt sich der grobe Bergschatten ein. */
  const SMF = `uniform highp sampler2D u_smap; uniform mat4 u_smvp; uniform vec4 u_smi;   // u_smi: Texel, Versatz, an, Normalenversatz (m)
    float unpk(vec4 c){ return dot(c, vec4(1., 1./255., 1./65025., 1./16581375.)); }
    float mixSh(float coarse, vec3 p, vec3 n){
      if (u_smi.z < .5 || coarse < -1.) return coarse;
      vec4 s = u_smvp*vec4(p + n*u_smi.w, 1.); vec3 q = s.xyz/s.w*.5 + .5; vec2 e = min(q.xy, 1. - q.xy);
      float w = smoothstep(0., .06, min(e.x, e.y)); if (w <= 0. || q.z > 1.) return coarse;
      float d = q.z - u_smi.y, t = u_smi.x, r = 0.;
      for (int i = -1; i <= 1; i++) for (int j = -1; j <= 1; j++) r += step(d, unpk(texture2D(u_smap, q.xy + vec2(float(i), float(j))*t)));
      return mix(coarse, min(r/9., smoothstep(.12, .5, coarse)), w);
    }`;
  const VS_SM = 'attribute vec3 a_pos; uniform mat4 u_mvp; void main(){ gl_Position = u_mvp*vec4(a_pos, 1.); }';
  const FS_SM = HI + 'void main(){ vec4 e = fract(gl_FragCoord.z*vec4(1., 255., 65025., 16581375.)); e -= e.yzww*vec4(1./255., 1./255., 1./255., 0.); gl_FragColor = e; }';
  // Schneegrenze nach Monat (Berner Oberland, Mittel der letzten Jahre), wenn keine Schneekarte da ist
  const SNOWLINE = [900, 1000, 1300, 1700, 2200, 2600, 3000, 3100, 2900, 2300, 1500, 1000];
  /* Häuser und Bäume der echten Welt: gleiche Beleuchtung, Schatten und gleicher Dunst wie das Gelände */
  const WX_COM = SKYF + SMF + `uniform vec3 u_sun, u_sunCol, u_amb, u_eye; uniform vec4 u_hz, u_shr; uniform float u_ex; uniform sampler2D u_sh;
    float shAt(vec3 p, vec3 n){ vec2 st = (p.xz - u_shr.xy)*u_shr.z + .5; return mixSh(u_shr.w > 0. && st.x > 0. && st.y > 0. && st.x < 1. && st.y < 1. ? texture2D(u_sh, st).r : 1., p, n); }
    float dayK(){ return clamp(dot(u_amb, vec3(.33))*1.9 - .45, 0., 1.); }
    vec3 haze(vec3 c, vec3 p){ float fd = length(p - u_eye), hk = exp(-max(0., min(p.y, u_eye.y)/u_ex - 400.)/u_hz.z);
      float hz = max((1. - exp(-fd/u_hz.x*(.55 + .45*hk)))*u_hz.y, smoothstep(u_hz.w*.7, u_hz.w, fd)); vec3 v = p - u_eye; return mix(c, skyCol(normalize(vec3(v.x, max(v.y, 0.)*.25 + .015*fd, v.z))), clamp(hz, 0., 1.)); }`;
  const VS_BD = `attribute vec3 a_pos, a_col; uniform mat4 u_mvp; uniform float u_base, u_grow; varying vec3 v_pos, v_col;
    void main(){ vec3 p = vec3(a_pos.x, u_base + (a_pos.y - u_base)*u_grow, a_pos.z); v_pos = p; v_col = a_col; gl_Position = u_mvp*vec4(p, 1.); }`;
  const FS_BD = d => (d ? '#extension GL_OES_standard_derivatives : enable\n' : '') + HI + WX_COM + `
    varying vec3 v_pos, v_col; uniform float u_base, u_glow; uniform vec4 u_snw;
    void main(){
      ${d ? 'vec3 n = normalize(cross(dFdx(v_pos), dFdy(v_pos))); if (dot(n, u_eye - v_pos) < 0.) n = -n;' : 'vec3 n = vec3(0., 1., 0.);'}
      float roof = smoothstep(.35, .62, n.y), sh = shAt(v_pos, n), dif = max(dot(n, u_sun), 0.)*sh, lowK = smoothstep(.04, .45, u_sun.y);
      vec3 L = u_amb*(.62 + .4*n.y) + u_sunCol*dif*1.12;
      // Dach: Farbe aus dem Luftbild (trägt schon Licht, darum nur zur Hälfte neu beleuchtet); Wände: heller Verputz, leicht in Dachfarbe
      vec3 rc = v_col*(.42*(.35 + .65*dayK())*(.4 + .6*lowK) + (.78 + .42*(1. - lowK))*L);
      // Wände: unten heller Verputz, oben Holz wie bei Chalets (in den Bergdörfern meist, im Tal seltener)
      float hb = (v_pos.y - u_base)/u_ex, wood = smoothstep(2.6, 3.4, hb)*(u_base/u_ex > 700. ? .5 : .2);
      vec3 wc = mix(mix(vec3(.88, .85, .79), vec3(.60, .44, .29), wood), v_col, .12)*L*1.05;
      float ao = .72 + .28*smoothstep(0., 3.5*u_ex, v_pos.y - u_base);
      // Schnee auf Dächern über der Schneegrenze (flache Dächer zuerst)
      if (u_snw.x > .5) rc = mix(rc, vec3(.86, .89, .95)*(u_amb*vec3(.8, .87, 1.02) + u_sunCol*dif*.74), smoothstep(u_snw.y - 150., u_snw.y + 150., v_pos.y/u_ex)*smoothstep(.55, .8, n.y));
      vec3 c = mix(wc*ao, rc, roof);
      c = mix(c, c*vec3(.5, .55, .8) + vec3(.03, .02, .06), u_glow);
      gl_FragColor = vec4(haze(c, v_pos), 1.);
    }`;
  const VS_TR = `attribute vec3 a_v, a_vn, a_ip, a_is, a_ic; uniform mat4 u_mvp; uniform vec3 u_eye; uniform float u_far, u_time, u_ex; uniform vec4 u_clr; varying vec3 v_pos, v_n, v_col, v_lp; varying float v_y;
    void main(){
      float k = 1. - smoothstep(u_far*.72, u_far, length(a_ip.xz - u_eye.xz));
      if (u_clr.w > .5) k *= smoothstep(u_clr.z*.75, u_clr.z, length(a_ip.xz - u_clr.xy));   // Lichtung am Startplatz (Blick vom Start)
      float rnd = fract(sin(dot(a_ip.xz, vec2(12.9898, 78.233)))*43758.55), ca = cos(rnd*6.28), sa = sin(rnd*6.28);
      float w = 2.*a_is.y*k*(a_is.z > .5 ? 1.3 : 1.45)*(.88 + .24*rnd), hgt = a_is.x*k;
      vec2 r2 = vec2(a_v.x*ca - a_v.z*sa, a_v.x*sa + a_v.z*ca);                 // jeder Baum etwas anders gedreht und geformt
      vec3 p = a_ip + vec3(r2.x*w*(1. + .12*sin(a_v.y*9. + rnd*20.)), a_v.y*hgt, r2.y*w*(1. + .12*cos(a_v.y*7. + rnd*13.)));
      v_lp = vec3(r2.x, a_v.y*2., r2.y)*3. + rnd*17.;
      float ph = u_time*1.3 + a_ip.x*.21 + a_ip.z*.17; p.xz += vec2(sin(ph), cos(ph*.8))*.14*a_v.y*k;
      v_pos = p; v_n = normalize(vec3(a_vn.x/w, a_vn.y/max(hgt, .1), a_vn.z/w)); v_col = a_ic*vec3(.88 + .16*rnd, .9 + .22*fract(rnd*7.3), .86 + .2*fract(rnd*3.1)); v_y = a_v.y;   // jeder Baum etwas anders grün
      gl_Position = u_mvp*vec4(p, 1.);
    }`;
  const FS_TR = HI + WX_COM + `
    varying vec3 v_pos, v_n, v_col, v_lp; varying float v_y; uniform float u_glow;
    void main(){
      // Laub in Büscheln: etwas Rauschen in der Normalen und Helligkeit, sonst sehen Kronen aus wie Ballone
      vec3 q = v_lp; float nz = sin(q.x*2.1 + sin(q.y*1.7))*sin(q.z*2.3 + sin(q.x*1.3))*sin(q.y*2.7 + q.z*.9);
      vec3 n = normalize(v_n + vec3(sin(q.y*3.1 + q.x), cos(q.z*2.9 - q.y), sin(q.x*2.7 + q.z))*.35); float sh = shAt(v_pos, n), nd = dot(n, u_sun);
      float dif = (max(nd, 0.)*.85 + max(-nd, 0.)*.12)*sh;          // etwas Licht scheint durchs Laub
      vec3 L = u_amb*(.72 + .3*n.y) + u_sunCol*dif;
      vec3 base = mix(vec3(dot(v_col, vec3(.33))), v_col, 1.3)*.94;
      vec3 c = base*(.40*(.35 + .65*dayK()) + .85*L)*(.5 + .5*v_y)*(.82 + .3*nz);
      c = mix(c, c*vec3(.5, .55, .8) + vec3(.01, .01, .04), u_glow);
      gl_FragColor = vec4(haze(c, v_pos), 1.);
    }`;
  const VS_FLAT = 'attribute vec3 a_pos; attribute vec4 a_col; uniform mat4 u_mvp; varying vec4 v_col; void main(){ v_col = a_col; gl_Position = u_mvp*vec4(a_pos, 1.); }';
  const FS_FLAT = HI + 'varying vec4 v_col; uniform float u_alpha; void main(){ gl_FragColor = vec4(v_col.rgb, v_col.a*u_alpha); }';

  class Scene {
    /**
     * host: Element, in das die Zeichenfläche und die Beschriftungen kommen. grid: Geländeraster der App.
     * o.interactive (Standard true): Bedienung mit Finger und Maus. o.size [b, h]: feste Grösse in Pixeln (für Clips).
     * o.spin: nur seitlich drehen, die Seite scrollt weiter (kleines Modell). o.bg [r, g, b]: einfarbiger Grund statt Himmel.
     * o.look: Pilotensicht zum Umschauen (seitlich ziehen), die Seite scrollt weiter; Häuser, Bäume und Schatten bleiben.
     * o.fps: höchstens so viele Bilder je Sekunde (schont den Akku, wenn sich nur Wolken und Wind langsam bewegen).
     * sleep = true hält das Zeichnen an (z. B. wenn die Szene nicht zu sehen ist); invalidate() nach sleep = false weckt sie.
     */
    constructor(host, grid, o = {}) {
      this.host = host; this.g = grid; this.o = o;
      const s = samplers(grid); this.ground = s.smooth; this._fast = s.fast;
      this.ex = o.ex || 1.15;
      this.cam = { t: [0, 0, 0], az: 0, el: 32, dist: 6000 };
      this.sun = { az: 180, elev: 45 };
      this.sky = o.sky || { top: [0.36, 0.56, 0.80], bot: [0.80, 0.88, 0.94] };
      this.lines = new Map(); this.tris = new Map(); this.streaks = new Map(); this.markers = [];
      this.glow = 0; this._glow = 0; this._sdt = 0;
      this._ov = { mix: 1, t0: 0, ms: 1, on: false }; this._drape = { a: 0, t0: 0, ok: false };
      this._vel = [0, 0]; this.orbit = 0; this.time = 0; this.pov = null;
      const c = this.canvas = document.createElement('canvas');
      c.className = 'v3d-c'; c.setAttribute('role', 'img'); c.tabIndex = o.interactive === false ? -1 : 0;
      if (host) {
        host.appendChild(c);
        this.nm = document.createElement('div'); this.nm.className = 'v3d-labels v3d-names'; host.appendChild(this.nm);
        this.lab = document.createElement('div'); this.lab.className = 'v3d-labels'; host.appendChild(this.lab);
      }
      const opt = { antialias: true, alpha: false, powerPreference: 'high-performance', preserveDrawingBuffer: !!o.keep };
      this.gl = c.getContext('webgl', opt) || c.getContext('experimental-webgl', opt);
      if (!this.gl) throw new Error('Dieses Gerät unterstützt keine 3D-Darstellung (WebGL).');
      this._lost = e => { e.preventDefault(); this._gone = true; cancelAnimationFrame(this._raf); this._raf = 0; };
      this._back = () => { this._gone = false; this._bl = null; this._initGL(); this._upload(); this.invalidate(); };
      c.addEventListener('webglcontextlost', this._lost); c.addEventListener('webglcontextrestored', this._back);
      this._initGL();
      if (o.interactive !== false) this._controls();
      if (host && !o.size && typeof ResizeObserver !== 'undefined') { this._ro = new ResizeObserver(() => this.invalidate()); this._ro.observe(host); }
    }

    /* ---- WebGL einrichten (auch nach einem verlorenen Kontext) */
    _prog(vs, fs) {
      const gl = this.gl, mk = (t, src) => { const s = gl.createShader(t); gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error('3D-Shader: ' + gl.getShaderInfoLog(s)); return s; };
      const p = gl.createProgram(); gl.attachShader(p, mk(gl.VERTEX_SHADER, vs)); gl.attachShader(p, mk(gl.FRAGMENT_SHADER, fs)); gl.linkProgram(p);
      if (!gl.getProgramParameter(p, gl.LINK_STATUS) && !gl.isContextLost()) throw new Error('3D-Programm: ' + gl.getProgramInfoLog(p));
      const o = { p, a: {}, u: {} };
      for (let i = 0, n = gl.getProgramParameter(p, gl.ACTIVE_ATTRIBUTES) | 0; i < n; i++) { const x = gl.getActiveAttrib(p, i); o.a[x.name] = gl.getAttribLocation(p, x.name); }
      for (let i = 0, n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS) | 0; i < n; i++) { const x = gl.getActiveUniform(p, i); o.u[x.name] = gl.getUniformLocation(p, x.name); }
      return o;
    }
    _tex(src) {
      const gl = this.gl, t = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
      if (src) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src);
      else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
      return t;
    }
    _initGL() {
      const gl = this.gl, deriv = !!gl.getExtension('OES_standard_derivatives');
      this._u32 = !!gl.getExtension('OES_element_index_uint');      // erlaubt ein Relief mit mehr als 65 000 Punkten
      this.P = { sky: this._prog(VS_SKY, FS_SKY), ter: this._prog(VS_TER, FS_TER(deriv)), line: this._prog(VS_LINE, FS_LINE), flat: this._prog(VS_FLAT, FS_FLAT), cld: this._prog(VS_CLD, FS_CLD), str: this._prog(VS_STR, FS_STR), blur: this._prog(VS_Q, FS_BLUR), fl: this._prog(VS_FL, FS_FL), dot: this._prog(VS_DOT, FS_DOT), pil: this._prog(VS_PIL, FS_PIL), wt: this._prog(VS_WT, FS_WT(deriv)), bd: this._prog(VS_BD, FS_BD(deriv)), tr: this._prog(VS_TR, FS_TR), sm: this._prog(VS_SM, FS_SM), smt: this._prog(VS_TR, FS_SM), puff: this._prog(VS_PUFF, FS_PUFF), star: this._prog(VS_STAR, FS_STAR) };
      this._inst = gl.getExtension('ANGLE_instanced_arrays');
      this._wt = null; this._aniso = gl.getExtension('EXT_texture_filter_anisotropic') || gl.getExtension('WEBKIT_EXT_texture_filter_anisotropic');
      this.B = { sky: gl.createBuffer(), ter: gl.createBuffer(), sh: gl.createBuffer(), idx: gl.createBuffer(), cld: gl.createBuffer(), cldF: gl.createBuffer(), cldI: gl.createBuffer() };
      gl.bindBuffer(gl.ARRAY_BUFFER, this.B.sky); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
      this.X = { ov0: this._tex(), ov1: this._tex(), dr: this._tex(), cov: this._tex(), noise: gl.createTexture() };
      gl.bindTexture(gl.TEXTURE_2D, this.X.noise);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 128, 128, 0, gl.RGBA, gl.UNSIGNED_BYTE, Scene._noise ||= noiseData());
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); gl.generateMipmap(gl.TEXTURE_2D);
      if (this._cl) { this._cl.dirty = true; this._cl.pfBuf = null; this._cl.pfIdx = null; this._cl.pfIdxN = 0; this._cl.pfKey = ''; }
      for (const m of [this.lines, this.tris]) for (const v of m.values()) v.buf = null;
      for (const v of this.streaks.values()) v.buf = null;
      this._strIdx = null; this._stB = null; this._plB = null; this.X.moon = null;
    }
    /** Alles, was im Speicher der App liegt, (wieder) auf die Grafikkarte laden. */
    _upload() {
      const gl = this.gl;
      if (!this.V) return;
      gl.bindBuffer(gl.ARRAY_BUFFER, this.B.ter); gl.bufferData(gl.ARRAY_BUFFER, this.V, gl.STATIC_DRAW);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.B.sh); gl.bufferData(gl.ARRAY_BUFFER, this.SH, gl.DYNAMIC_DRAW);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.B.idx); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, this.I, gl.STATIC_DRAW);
      if (this._ov.src) { gl.deleteTexture(this.X.ov1); this.X.ov1 = this._tex(this._ov.src); }
      if (this._drape.src) this._drapeTex(this._drape.src);
    }

    /* ---- Ausschnitt: runde Scheibe mit Radius (m) um lat/lon */
    /** dem: feines Höhenmodell aus AFC3D.loadDem (sonst das grobe Raster). n: Punkte je Seite (ohne Angabe passend zur Auflösung). */
    setArea({ lat, lon, radius, n, dem = null }) {
      const g = this.g, coarse = samplers(g).smooth, nMax = this._u32 ? (this.o.mesh || 301) : 255;
      this.dem = dem;
      this.ground = dem ? (la, lo) => (dem.has(la, lo) ? dem.at(la, lo) : coarse(la, lo)) : coarse;
      n = Math.min(nMax, n || (dem ? Math.max(141, Math.ceil(2 * radius / dem.res) | 1) : 141));
      const R = this.R = radius, N = this.N = n, s = this.step = 2 * R / (N - 1), ex = this.ex;
      this.c = { lat, lon }; this.mLon = M_LAT * Math.cos(lat * D2R);
      const H = this.H = new Float32Array(N * N), V = this.V = new Float32Array(N * N * 12);
      // Kartenkacheln für das Kartenbild: Zoomstufe so, dass höchstens 8 Kacheln nebeneinander liegen
      let z = 16; while (z > 8 && 2 * R / (40075016 * Math.cos(lat * D2R) / 2 ** z) > 6.4) z--;
      const mx = lo => (lo + 180) / 360 * 2 ** z, my = la => (1 - Math.log(Math.tan(la * D2R) + 1 / Math.cos(la * D2R)) / Math.PI) / 2 * 2 ** z;
      const laN = lat + R / M_LAT, laS = lat - R / M_LAT, loW = lon - R / this.mLon, loE = lon + R / this.mLon;
      const tl = this.tiles = { z, x0: Math.floor(mx(loW)), x1: Math.floor(mx(loE)), y0: Math.floor(my(laN)), y1: Math.floor(my(laS)) };
      tl.nx = tl.x1 - tl.x0 + 1; tl.ny = tl.y1 - tl.y0 + 1;
      for (let j = 0; j < N; j++) {
        const la = lat + (R - j * s) / M_LAT;
        for (let i = 0; i < N; i++) H[j * N + i] = this.ground(la, lon + (-R + i * s) / this.mLon);
      }
      const hAt = (i, j) => H[clamp(j, 0, N - 1) * N + clamp(i, 0, N - 1)];
      const lk = lakes(g);
      let lo = Infinity, hi = -Infinity;
      for (let j = 0; j < N; j++) {
        const zc = -R + j * s, la = lat - zc / M_LAT;
        for (let i = 0; i < N; i++) {
          const k = j * N + i, o = k * 12, xc = -R + i * s, lon2 = lon + xc / this.mLon, h = H[k];
          if (h < lo) lo = h; if (h > hi) hi = h;
          let nx = (hAt(i - 1, j) - hAt(i + 1, j)) * ex, ny = 2 * s, nz = (hAt(i, j - 1) - hAt(i, j + 1)) * ex; const l = Math.hypot(nx, ny, nz);
          const gx = (lon2 - g.lo0) / g.dlo, gy = (la - g.la0) / g.dla;
          V[o] = xc; V[o + 1] = h * ex; V[o + 2] = zc; V[o + 3] = nx / l; V[o + 4] = ny / l; V[o + 5] = nz / l;
          V[o + 6] = (gx + 0.5) / g.nx; V[o + 7] = (g.ny - 0.5 - gy) / g.ny;
          V[o + 8] = (mx(lon2) - tl.x0) / tl.nx; V[o + 9] = (my(la) - tl.y0) / tl.ny;
          // Wölbung in zwei Massstäben (kleine Rippen und ganze Grate): hebt die Geländeform hervor
          V[o + 11] = clamp(1.3 * (h - (hAt(i - 1, j) + hAt(i + 1, j) + hAt(i, j - 1) + hAt(i, j + 1)) / 4) / s + 1.1 * (h - (hAt(i - 4, j) + hAt(i + 4, j) + hAt(i, j - 4) + hAt(i, j + 4)) / 4) / (4 * s), -1, 1);
          if (dem) V[o + 10] = Math.max(Math.abs(hAt(i - 1, j) - h), Math.abs(hAt(i + 1, j) - h), Math.abs(hAt(i, j - 1) - h), Math.abs(hAt(i, j + 1) - h)) < 0.05 ? 1 : 0;   // Seen sind im feinen Modell völlig eben
          else { const x0 = clamp(Math.floor(gx), 0, g.nx - 2), y0 = clamp(Math.floor(gy), 0, g.ny - 2), tx = clamp(gx - x0, 0, 1), ty = clamp(gy - y0, 0, 1), q = y0 * g.nx + x0;
            V[o + 10] = (lk[q] * (1 - tx) + lk[q + 1] * tx) * (1 - ty) + (lk[q + g.nx] * (1 - tx) + lk[q + g.nx + 1] * tx) * ty; }
        }
      }
      this.hMin = lo; this.hMax = hi;
      const I = this.I = new (N * N > 65535 ? Uint32Array : Uint16Array)((N - 1) * (N - 1) * 6);
      for (let j = 0, q = 0; j < N - 1; j++) for (let i = 0; i < N - 1; i++) { const a = j * N + i, b = a + 1, c2 = a + N, d = c2 + 1; I[q++] = a; I[q++] = c2; I[q++] = b; I[q++] = b; I[q++] = c2; I[q++] = d; }
      this.SH = new Float32Array(N * N).fill(1);
      this._shadow();
      this.cam.t = [0, this.ground(lat, lon) * ex, 0];
      if (this._cl) this._cl.dirty = true;
      this._weltSetup(lat, lon);
      this._upload(); this.invalidate();
    }

    /* ---- Echte Welt (welt.js): Luftbild und feine Höhen in Kacheln mit Detailstufen. Bis die Kacheln da sind, bleibt das Relief. */
    _weltSetup(lat, lon) {
      const AW = typeof window !== 'undefined' ? window.AFCWelt : null;
      this._wtOff?.(); this._wtOff = null;
      if (this.o.welt === false || !AW || !this._u32) { this.W = null; return; }
      const w = AW.shared(this.o.weltBase, lat, lon);
      if (!w.covers(lat, lon)) { this.W = null; return; }
      const W = this.W = { w, ok: false, key: [lat, lon, this.ex].join(','), lat, lon, mLon: this.mLon, ex: this.ex, grid: this.g, tau: this.o.spin ? 1.6 : 1.25, reach: Math.max(this.R * 6, 42000) };
      const coarse = this._groundBase || (this._groundBase = this.ground);
      this._groundBase = coarse;
      this.ground = (la, lo) => (this.W === W && W.ok ? w.height(la, lo) ?? coarse(la, lo) : coarse(la, lo));
      this._wtOff = w.onLoad(() => { if (this.W === W && W.ok) this.invalidate(); });
      W.ready = w.prefetch(lat, lon, Math.min(this.R, 4000), this.o.spin ? 7 : 6, this.o.weltWait ?? 5000).then(() => {
        if (this.W !== W || this._dead) return false;
        W.ok = w.root.st === 2; this._wtShDirty = true; this.invalidate(); this.onWelt?.(W.ok);
        return W.ok;
      });
    }
    /** Ist das echte Gelände im Bild (statt dem gezeichneten Relief)? */
    get welt() { return !!(this.W && this.W.ok); }
    _weltGL() {
      const gl = this.gl, AW = window.AFCWelt, ix = AW.buildIndex(), g = { tiles: new Map(), ranges: ix.ranges, n: ix.I.length, up: 0 };
      g.idx = gl.createBuffer(); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, g.idx); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, ix.I, gl.STATIC_DRAW);
      g.uv = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, g.uv); gl.bufferData(gl.ARRAY_BUFFER, AW.buildUV(), gl.STATIC_DRAW);
      g.sh = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, g.sh);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.LUMINANCE, 1, 1, 0, gl.LUMINANCE, gl.UNSIGNED_BYTE, new Uint8Array([255]));
      this._wtShDirty = true;
      g.cap = this.o.weltCap || ((typeof innerWidth !== 'undefined' && innerWidth < 700) ? 260 : 480);
      return g;
    }
    /** Kachel fürs Zeichnen bereit? Sonst Bild entpacken und hochladen (höchstens einige je Bild, damit nichts ruckelt). */
    _wtReady(nd) {
      const g = this._wt, W = this.W, e = g.tiles.get(nd.k);
      if (e) e.used = g.frame || 0;                              // auch Eltern, durch die die Auswahl geht, gelten als gebraucht (sonst Hin und Her)
      if (e && e.tex && e.key === W.key) return true;
      if (e && e.tex && e.key !== W.key) {                     // neue Szenenmitte: nur das Netz neu
        if (g.up >= 12) return false;
        g.up++; this._wtMesh(e, nd); return true;
      }
      if (e) return false;                                       // wird gerade entpackt
      const ent = { tex: null, vbo: null, key: null, t0: 0, used: 0 };
      g.tiles.set(nd.k, ent);
      const done = src => {
        if (this._dead || this._wt !== g || this.gl.isContextLost()) { src?.close?.(); return; }
        ent.src = src; g.wait = (g.wait || 0) + 1; this.invalidate();
      };
      if (typeof createImageBitmap === 'function') createImageBitmap(nd.img, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' }).then(done, () => g.tiles.delete(nd.k));
      else { const im = new Image(), u = URL.createObjectURL(nd.img); im.onload = () => { URL.revokeObjectURL(u); done(im); }; im.onerror = () => { URL.revokeObjectURL(u); g.tiles.delete(nd.k); }; im.src = u; }
      return false;
    }
    _wtUpload(ent, nd) {
      const gl = this.gl;
      ent.tex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, ent.tex);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, ent.src); ent.src.close?.(); ent.src = null;
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      if (this._aniso) gl.texParameterf(gl.TEXTURE_2D, this._aniso.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(8, gl.getParameter(this._aniso.MAX_TEXTURE_MAX_ANISOTROPY_EXT)));
      this._wtMesh(ent, nd);
    }
    _wtMesh(ent, nd) {
      const gl = this.gl, W = this.W, m = window.AFCWelt.buildMesh(nd, W);
      if (!ent.vbo) ent.vbo = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, ent.vbo); gl.bufferData(gl.ARRAY_BUFFER, m.V, gl.STATIC_DRAW);
      ent.key = W.key; nd._mk = W.key; nd._mbox = m.box;
    }
    _wtFree(ent) { const gl = this.gl; if (ent.tex) gl.deleteTexture(ent.tex); if (ent.vbo) gl.deleteBuffer(ent.vbo); ent.src?.close?.(); }
    /** Kacheln wählen und zeichnen. depth: nur Tiefe (Bloom-Puffer), mit der Auswahl vom letzten Mal. */
    _weltDraw(P, mvp, eye, fov, depth = false) {
      const gl = this.gl, W = this.W, AW = window.AFCWelt, g = this._wt || (this._wt = this._weltGL());
      if (!depth) {
        // fertig entpackte Bilder hochladen (höchstens 10 je Bild)
        g.up = 0;
        if (g.wait) for (const [k, ent] of g.tiles) { if (!ent.src) continue; if (g.up >= 10) break; const nd = this._wtNode(k); if (!nd) { g.tiles.delete(k); this._wtFree(ent); g.wait--; continue; } this._wtUpload(ent, nd); g.wait--; g.up++; }
        // Detail nach Bildpunkten, aber auf Retina-Handys nicht für jedes Gerätepixel (spart rund die Hälfte der Kacheln, kaum sichtbar)
        const k = this.canvas.height * Math.min(1, 1.5 / Math.max(1, this.canvas.height / Math.max(1, this.h))) / (2 * Math.tan(fov * D2R / 2)), reach = W.reach;
        this._wtList = AW.select(W.w, W, { eye, mvp: this._selMvp || mvp, k }, { tau: W.tau, ready: nd => this._wtReady(nd), clip: b => Math.hypot(Math.max(b[0], 0, -b[3]), Math.max(b[2], 0, -b[5])) < reach });
        // zu viele Kacheln: etwas gröber; wieder Luft: feiner (nie feiner als der Grundwert)
        const n = this._wtList.length, base = this.o.spin ? 1.6 : 1.25;
        if (!(g.tauF > 0)) { if (n > g.cap * 0.8) { W.tau = Math.min(6, W.tau * 1.12); g.tauF = 20; } else if (n < g.cap * 0.45 && W.tau > base) { W.tau = Math.max(base, W.tau / 1.06); g.tauF = 20; } } else g.tauF--;   // ruhig nachregeln, nie hin und her
        if (this._wtShDirty && this.SH) {
          const N = this.N, b = new Uint8Array(N * N); for (let i = 0; i < b.length; i++) b[i] = Math.round(this.SH[i] * 255);
          gl.bindTexture(gl.TEXTURE_2D, g.sh); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1); gl.texImage2D(gl.TEXTURE_2D, 0, gl.LUMINANCE, N, N, 0, gl.LUMINANCE, gl.UNSIGNED_BYTE, b); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
          this._wtShDirty = false;
        }
        gl.uniform4f(P.u.u_shr, 0, 0, 1 / (2 * this.R), this.SH ? 1 : 0);
        gl.activeTexture(gl.TEXTURE6); gl.bindTexture(gl.TEXTURE_2D, g.sh); gl.uniform1i(P.u.u_sh, 6);
        const vis = this.vis || 42000;
        gl.uniform4f(P.u.u_hz, vis, this._glow > 0.5 ? 0.6 : 0.92, 2600, reach);
        gl.uniform1f(P.u.u_disc, this.o.bg ? this.R : 0); gl.uniform1f(P.u.u_time, this.time); this._skyUni(P); this._smUni(P);
        this._snowUni(P);
      }
      const list = this._wtList || [], A = P.a, now = performance.now(), fr = (g.frame = (g.frame || 0) + (depth ? 0 : 1));
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, g.idx);
      gl.bindBuffer(gl.ARRAY_BUFFER, g.uv); gl.enableVertexAttribArray(A.a_img); gl.vertexAttribPointer(A.a_img, 2, gl.FLOAT, false, 8, 0);
      for (const k of ['a_pos', 'a_hp', 'a_n', 'a_uv', 'a_cv']) if (A[k] >= 0) gl.enableVertexAttribArray(A[k]);
      gl.activeTexture(gl.TEXTURE5); gl.uniform1i(P.u.u_img, 5);
      let busy = false;
      const ST = AW.STRIDE * 4;
      for (const { nd, q } of list) {
        const e = g.tiles.get(nd.k);
        if (!e || !e.tex) continue;
        if (!e.t0) e.t0 = now;
        e.used = fr;
        const m = this.o.manual || this.still ? 0 : 1 - clamp((now - e.t0) / 300, 0, 1);
        if (m > 0) busy = true;
        gl.uniform1f(P.u.u_morph, m * m);
        gl.bindTexture(gl.TEXTURE_2D, e.tex);
        gl.bindBuffer(gl.ARRAY_BUFFER, e.vbo);
        gl.vertexAttribPointer(A.a_pos, 3, gl.FLOAT, false, ST, 0);
        if (A.a_hp >= 0) gl.vertexAttribPointer(A.a_hp, 1, gl.FLOAT, false, ST, 12);
        if (A.a_n >= 0) gl.vertexAttribPointer(A.a_n, 2, gl.FLOAT, false, ST, 16);
        if (A.a_uv >= 0) gl.vertexAttribPointer(A.a_uv, 2, gl.FLOAT, false, ST, 24);
        if (A.a_cv >= 0) gl.vertexAttribPointer(A.a_cv, 1, gl.FLOAT, false, ST, 32);
        if (q === 15) gl.drawElements(gl.TRIANGLES, g.n, gl.UNSIGNED_SHORT, 0);
        else for (let i = 0; i < 4; i++) if (q & (1 << i)) { const r = g.ranges[i]; gl.drawElements(gl.TRIANGLES, r[1], gl.UNSIGNED_SHORT, r[0] * 2); }
      }
      for (const k of ['a_pos', 'a_hp', 'a_n', 'a_uv', 'a_cv', 'a_img']) if (A[k] >= 0) gl.disableVertexAttribArray(A[k]);
      if (!depth && g.tiles.size > g.cap) {
        // Grafikspeicher: was länger nicht gezeichnet wurde, fliegt raus
        const old = [...g.tiles].filter(([, e]) => e.tex && fr - e.used > 30).sort((a, b) => a[1].used - b[1].used);
        for (let i = 0; i < old.length && g.tiles.size > g.cap * 0.85; i++) { this._wtFree(old[i][1]); g.tiles.delete(old[i][0]); }
      }
      if (!depth && (busy || g.wait || W.w.loading || W.w.queue.size)) this._wtBusy = true;
    }
    /** Häuser (z9-Kacheln) und Bäume (z10-Kacheln) dort, wo feines Gelände liegt. Nah zuerst; fern werden sie kleiner und verschwinden. */
    _weltExtras(mvp, eye, U) {
      const gl = this.gl, W = this.W, AW = window.AFCWelt, w = W.w, g = this._wt, list = this._wtList;
      if (!g || !list || this.o.spin || this.extrasOn === false) return;
      // Kabinenpositionen hängen an der Zeit: this.time läuft nur, solange gezeichnet wird
      const phone = g.cap < 400, hD = this.o.houseDist || (phone ? 3500 : 6000), tD = this._treeD = this.o.treeDist || (phone ? 1600 : 2800);
      const X = g.ex || (g.ex = new Map()), now = performance.now(), fr = g.frame;
      const centre = nd => { if (nd._ck !== W.key) { const A = AW.affine(nd, W); nd._ck = W.key; nd._c = [A.x0 + (A.xe + A.xn) * nd.s / 2, A.z0 + (A.ze + A.zn) * nd.s / 2]; } return nd._c; };
      const want = this._wxWant = { b: new Set(), t: new Set() };
      for (const { nd } of list) {
        if (nd.z < 9) continue;
        let a = nd; while (a.z > 9) a = a.p;
        if (!want.b.has(a) && (a.flags & 1)) { const c = centre(a); if (Math.hypot(c[0] - eye[0], c[1] - eye[2]) < hD + 200) want.b.add(a); }
        if (nd.z >= 10) { let t = nd; while (t.z > 10) t = t.p; if (!want.t.has(t) && (t.flags & 2)) { const c = centre(t); if (Math.hypot(c[0] - eye[0], c[1] - eye[2]) < tD + 120) want.t.add(t); } }
      }
      let built = 0, busy = false;
      const ent = (nd, kind) => {
        const k = kind + nd.k; let e = X.get(k);
        const data = w.extra(nd, kind);
        if (!data) return null;
        if (!e) { e = { t0: 0 }; X.set(k, e); }
        e.used = fr;
        if (e.key === W.key && !(kind === 't' && e.lz < (w.leaf(nd.e0 + nd.s / 2, nd.n0 + nd.s / 2)?.z ?? 0) && built < 3)) return e;
        if (built >= 3) return e.key ? e : null;            // höchstens drei neue Netze je Bild
        built++;
        if (kind === 'b') {
          const V = AW.buildHouses(nd, data, W);
          e.vb ||= gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, e.vb); gl.bufferData(gl.ARRAY_BUFFER, V, gl.STATIC_DRAW);
          if (!e.ib) { e.ib = gl.createBuffer(); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, e.ib); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, data.idx, gl.STATIC_DRAW); }
          e.n = data.ni; e.u32 = data.idx instanceof Uint32Array; e.base = data.base * W.ex;
        } else {
          const T = AW.buildTrees(nd, data, W, (ee, nn) => w.leaf(ee, nn)?.at(ee, nn));
          e.lz = w.leaf(nd.e0 + nd.s / 2, nd.n0 + nd.s / 2)?.z ?? 0;
          for (const s of ['L', 'N']) { e[s] ||= gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, e[s]); gl.bufferData(gl.ARRAY_BUFFER, T[s], gl.STATIC_DRAW); e['n' + s] = T[s].length / 9; }
        }
        if (!e.key) e.t0 = now;
        e.key = W.key;
        return e;
      };
      const uni = P => {
        gl.useProgram(P.p); gl.uniformMatrix4fv(P.u.u_mvp, false, mvp);
        gl.uniform3fv(P.u.u_sun, U.sv); gl.uniform3fv(P.u.u_sunCol, U.sc); gl.uniform3fv(P.u.u_amb, U.amb); gl.uniform3fv(P.u.u_eye, eye); gl.uniform3fv(P.u.u_fog, U.fog); this._skyUni(P); this._smUni(P);
        if (P.u.u_snw) { const S = this._snow || {}, m = S.month ?? new Date().getMonth(); gl.uniform4f(P.u.u_snw, S.off ? 0 : 1, SNOWLINE[m], 0, 0); }
        gl.uniform4f(P.u.u_hz, this.vis || 42000, U.tk > 0.5 ? 0.6 : 0.92, 2600, W.reach); gl.uniform4f(P.u.u_shr, 0, 0, 1 / (2 * this.R), this.SH ? 1 : 0);
        gl.uniform1f(P.u.u_ex, this.ex); gl.uniform1f(P.u.u_glow, U.tk);
        gl.activeTexture(gl.TEXTURE6); gl.bindTexture(gl.TEXTURE_2D, g.sh); gl.uniform1i(P.u.u_sh, 6);
      };
      gl.disable(gl.BLEND);
      // Häuser
      if (want.b.size) {
        const P = this.P.bd; uni(P);
        gl.enableVertexAttribArray(P.a.a_pos); gl.enableVertexAttribArray(P.a.a_col);
        for (const nd of want.b) {
          const e = ent(nd, 'b'); if (!e || !e.key) continue;
          const gr = this.o.manual || this.still ? 1 : clamp((now - e.t0) / 700, 0, 1); if (gr < 1) busy = true;
          gl.uniform1f(P.u.u_base, e.base); gl.uniform1f(P.u.u_grow, 1 - (1 - gr) * (1 - gr) * (1 - gr));
          gl.bindBuffer(gl.ARRAY_BUFFER, e.vb); gl.vertexAttribPointer(P.a.a_pos, 3, gl.FLOAT, false, 24, 0); gl.vertexAttribPointer(P.a.a_col, 3, gl.FLOAT, false, 24, 12);
          gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, e.ib); gl.drawElements(gl.TRIANGLES, e.n, e.u32 ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT, 0);
        }
        gl.disableVertexAttribArray(P.a.a_pos); gl.disableVertexAttribArray(P.a.a_col);
      }
      // Bäume (Instanzen: eine Grundform, tausendfach versetzt)
      const I = this._inst;
      if (want.t.size && I) {
        const P = this.P.tr; uni(P); gl.uniform1f(P.u.u_far, tD); gl.uniform1f(P.u.u_time, this.time); gl.uniform4fv(P.u.u_clr, this._clrU());
        if (!g.shape) { const S = AW.treeShapes(); g.shape = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, g.shape); gl.bufferData(gl.ARRAY_BUFFER, S.V, gl.STATIC_DRAW); g.nL = S.nL; g.nN = S.nN; }
        const A = P.a, ia = ['a_ip', 'a_is', 'a_ic'];
        gl.enableVertexAttribArray(A.a_v); gl.enableVertexAttribArray(A.a_vn);
        gl.bindBuffer(gl.ARRAY_BUFFER, g.shape); gl.vertexAttribPointer(A.a_v, 3, gl.FLOAT, false, 24, 0); gl.vertexAttribPointer(A.a_vn, 3, gl.FLOAT, false, 24, 12);
        for (const a of ia) { gl.enableVertexAttribArray(A[a]); I.vertexAttribDivisorANGLE(A[a], 1); }
        for (const nd of want.t) {
          const e = ent(nd, 't'); if (!e || !e.key) continue;
          for (const [s, first, cnt] of [['L', 0, g.nL], ['N', g.nL, g.nN]]) {
            if (!e['n' + s]) continue;
            gl.bindBuffer(gl.ARRAY_BUFFER, e[s]);
            gl.vertexAttribPointer(A.a_ip, 3, gl.FLOAT, false, 36, 0); gl.vertexAttribPointer(A.a_is, 3, gl.FLOAT, false, 36, 12); gl.vertexAttribPointer(A.a_ic, 3, gl.FLOAT, false, 36, 24);
            I.drawArraysInstancedANGLE(gl.TRIANGLES, first, cnt, e['n' + s]);
          }
        }
        for (const a of ia) { I.vertexAttribDivisorANGLE(A[a], 0); gl.disableVertexAttribArray(A[a]); }
        gl.disableVertexAttribArray(A.a_v); gl.disableVertexAttribArray(A.a_vn);
      }
      this._wxBuilt = built;
      this._weltVek();
      this._cabMove = this._weltCabins(mvp, eye) && !this.still && !this.o.manual;
      if (this._cabMove) busy = true;
      gl.enable(gl.BLEND);
      if (built >= 3 || busy || w.xload) this._wtBusy = true;
      if (X.size > 400) for (const [k, e] of X) if (fr - e.used > 60) { for (const b of [e.vb, e.ib, e.L, e.N]) if (b) gl.deleteBuffer(b); X.delete(k); }
    }
    /** Seilbahnen und Stromleitungen (swissTLM3D) als feine Seile mit Durchhang und Masten; Kabinen fahren darauf. */
    _weltVek() {
      const W = this.W, w = W.w, AW = window.AFCWelt;
      if (this._wvKey === W.key) return;
      const L = w.vektor('linien');
      if (!L) return;
      this._wvKey = W.key;
      const R = Math.max(this.R * 2.5, 14000), lines = [], masts = [], lifts = [];
      const geo = q => AW.toWGS(L.e0 + q[0], L.n0 + q[1]);
      const near = ([la, lo]) => Math.abs((lo - W.lon) * W.mLon) < R && Math.abs((la - W.lat) * M_LAT) < R;
      // Seil: an jeder Stütze h über Boden, an den Stationen etwas tiefer; dazwischen durchhängend, nie im Boden
      const rope = (pp, h, sagK) => {
        const G = pp.map(geo), out = [];
        for (let i = 0; i < pp.length - 1; i++) {
          const a = G[i], b = G[i + 1], ha = pp[i][2] + (i === 0 ? h * 0.55 : h), hb = pp[i + 1][2] + (i + 1 === pp.length - 1 ? h * 0.55 : h);
          const span = Math.hypot(pp[i + 1][0] - pp[i][0], pp[i + 1][1] - pp[i][1]), n = clamp(Math.round(span / 40), 1, 24);
          for (let k = i ? 1 : 0; k <= n; k++) {
            const t = k / n, la = a[0] + (b[0] - a[0]) * t, lo = a[1] + (b[1] - a[1]) * t;
            let alt = ha + (hb - ha) * t - sagK * span * 4 * t * (1 - t);
            const gr = this.ground(la, lo); if (gr != null) alt = Math.max(alt, gr + 2.5);
            out.push([la, lo, alt]);
          }
        }
        return out;
      };
      for (const b of L.bahn) {
        if (!b.p.length || !b.p.some(q => near(geo(q)))) continue;
        const pts = rope(b.p, b.h, b.a === 'K' ? 0.01 : 0.035);
        lines.push({ pts, color: b.a === 'K' ? '#3b3f44' : '#24272b', width: b.a === 'L' ? 1.1 : 0.85 });
        for (let i = 1, last = b.p[0]; i < b.p.length - 1; i++) { if (Math.hypot(b.p[i][0] - last[0], b.p[i][1] - last[1]) < 40) continue; last = b.p[i]; const [la, lo] = geo(b.p[i]); masts.push({ pts: [[la, lo, b.p[i][2] - 1], [la, lo, b.p[i][2] + b.h + 0.6]], color: '#5b6066', width: b.a === 'L' ? 2.4 : 1.6 }); }
        if (!b.x && 'LGS'.includes(b.a)) {
          const P = pts.map(q => this.toLocal(q[0], q[1], q[2])), cum = [0];
          for (let i = 1; i < P.length; i++) cum.push(cum[i - 1] + Math.hypot(P[i][0] - P[i - 1][0], P[i][1] - P[i - 1][1], P[i][2] - P[i - 1][2]));
          if (cum[cum.length - 1] > 60) lifts.push({ a: b.a, P, cum, len: cum[cum.length - 1], ph: (b.p[0][0] * 7.3) % 1 });
        }
      }
      for (const st of L.strom) {
        if (!st.p.some(q => near(geo(q)))) continue;
        lines.push({ pts: rope(st.p, st.h, 0.03), color: '#2f3236', width: 0.75 });
        // Masten: nur dort, wo die Leitung einen Knick macht oder nach genug Abstand (die Linie hat oft mehr Punkte als Masten)
        for (let i = 0, last = null; i < st.p.length; i++) {
          const q = st.p[i], a = st.p[i - 1], c = st.p[i + 1];
          const bend = a && c ? Math.abs(Math.atan2(c[1] - q[1], c[0] - q[0]) - Math.atan2(q[1] - a[1], q[0] - a[0])) % (2 * Math.PI) : 1;
          if (last && Math.hypot(q[0] - last[0], q[1] - last[1]) < (bend > 0.05 && bend < 6.23 ? 40 : 110)) continue;
          last = q; const [la, lo] = geo(q); masts.push({ pts: [[la, lo, st.p[i][2] - 1], [la, lo, st.p[i][2] + st.h + 1]], color: '#6a6f75', width: st.h > 30 ? 2.2 : 1.4 }); }
      }
      // Pilotensicht zum Umschauen (Himmelsbild): Seile und Masten fein in der Ferne ausblenden, sonst stehen dunkle Striche im Panorama
      const fade = this.o.look ? [1600, 4200] : null;
      this.setLines('welt-seile', lines, { alpha: 0.85, bias: 0.0002, fade });
      this.setLines('welt-masten', masts, { alpha: 0.9, bias: 0.0002, fade });
      this._lifts = lifts;
    }
    /** Kabinen: Luftseilbahn zwei Kabinen im Pendel, Gondeln und Sessel im Umlauf (hinauf links, hinunter rechts). */
    _weltCabins(mvp, eye) {
      const lifts = this._lifts; if (!lifts || !lifts.length || this.liftsRun === false) return false;
      const gl = this.gl, t = this.time, out = [], vis = 5500;
      const box = (p, dx, dz, sz, hang, col) => {
        const [w2, h, d2] = sz, c = [p[0] + dx, p[1] - hang, p[2] + dz], l = Math.hypot(dx, dz) || 1, ux = -dz / l, uz = dx / l;   // längs zum Seil
        const C = (a, b, y) => [c[0] + ux * a * w2 + dx / l * b * d2, c[1] + y, c[2] + uz * a * w2 + dz / l * b * d2];
        const v = [C(-1, -1, -h), C(1, -1, -h), C(1, 1, -h), C(-1, 1, -h), C(-1, -1, 0), C(1, -1, 0), C(1, 1, 0), C(-1, 1, 0)];
        const f = (i, j, k, m, sh) => { for (const q of [i, j, k, i, k, m]) out.push(v[q][0], v[q][1], v[q][2], col[0] * sh, col[1] * sh, col[2] * sh, 1); };
        f(4, 5, 6, 7, 1.05); f(0, 1, 5, 4, 0.8); f(1, 2, 6, 5, 0.66); f(2, 3, 7, 6, 0.74); f(3, 0, 4, 7, 0.6); f(0, 3, 2, 1, 0.45);
        // Gehänge
        const top = [p[0] + dx, p[1], p[2] + dz]; out.push(top[0] - 0.12, top[1], top[2], 0.2, 0.2, 0.2, 1, top[0] + 0.12, top[1], top[2], 0.2, 0.2, 0.2, 1, c[0], c[1], c[2], 0.2, 0.2, 0.2, 1);
      };
      const at = (L, s) => {
        s = clamp(s, 0, L.len); let lo = 0, hi = L.cum.length - 1;
        while (hi - lo > 1) { const m = (lo + hi) >> 1; if (L.cum[m] <= s) lo = m; else hi = m; }
        const a = L.P[lo], b = L.P[hi], f = (s - L.cum[lo]) / Math.max(1e-6, L.cum[hi] - L.cum[lo]);
        return { p: [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f], dx: b[0] - a[0], dz: b[2] - a[2] };
      };
      for (const L of lifts) {
        const m = L.P[L.P.length >> 1];
        if (Math.hypot(m[0] - eye[0], m[2] - eye[2]) > vis + L.len / 2) continue;
        const side = (q, k) => { const l = Math.hypot(q.dx, q.dz) || 1; return [-q.dz / l * k, q.dx / l * k]; };
        if (L.a === 'L') {
          // Pendel: Fahrt mit 8 m/s, 40 s Halt in der Station
          const T = L.len / 8, per = 2 * T + 80, x = (t / 1 + L.ph * per) % per, u = x < T ? x / T : x < T + 40 ? 1 : x < 2 * T + 40 ? 1 - (x - T - 40) / T : 0;
          const e = u * u * (3 - 2 * u);
          for (const [s, k] of [[e * L.len, 4.5], [(1 - e) * L.len, -4.5]]) { const q = at(L, s), o = side(q, k); box(q.p, o[0], o[1], [1.6, 3, 3.4], 5.5 * this.ex, [0.78, 0.17, 0.15]); }
        } else {
          const gap = L.a === 'G' ? 70 : 28, v = L.a === 'G' ? 5 : 2.3, sz = L.a === 'G' ? [1.1, 2.2, 1.2] : [1.0, 0.5, 0.35], col = L.a === 'G' ? [0.86, 0.86, 0.84] : [0.22, 0.24, 0.27], hang = L.a === 'G' ? 3 : 2.2;
          const off = (t * v + L.ph * gap) % gap;
          for (let s = off; s < L.len; s += gap) {
            const q1 = at(L, s), o1 = side(q1, 2.6); box(q1.p, o1[0], o1[1], sz, hang * this.ex, col);
            const q2 = at(L, L.len - s), o2 = side(q2, -2.6); box(q2.p, o2[0], o2[1], sz, hang * this.ex, col);
          }
        }
      }
      if (!out.length) return false;
      const P = this.P.flat; gl.useProgram(P.p); gl.uniformMatrix4fv(P.u.u_mvp, false, mvp); gl.uniform1f(P.u.u_alpha, 1);
      const g = this._wt; g.cab ||= gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, g.cab); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(out), gl.DYNAMIC_DRAW);
      gl.enableVertexAttribArray(P.a.a_pos); gl.enableVertexAttribArray(P.a.a_col);
      gl.vertexAttribPointer(P.a.a_pos, 3, gl.FLOAT, false, 28, 0); gl.vertexAttribPointer(P.a.a_col, 4, gl.FLOAT, false, 28, 12);
      gl.drawArrays(gl.TRIANGLES, 0, out.length / 7);
      gl.disableVertexAttribArray(P.a.a_pos); gl.disableVertexAttribArray(P.a.a_col);
      return true;
    }
    /** Namen aus swissNAMES3D: Gipfel (mit Höhe), Pässe, Orte, Seen. Wichtiges zuerst, nichts überlappt, hinter Bergen Verdecktes fehlt. */
    _names() {
      const W = this.W, nm = this.nm;
      if (!W || !W.ok || this.namesOn === false || this.o.spin) { if (this._nmOn?.size) { for (const e of this._nmEl.values()) e.remove(); this._nmEl.clear(); this._nmOn.clear(); } return; }
      const D = W.w.vektor('namen'); if (!D) return;
      const AW = window.AFCWelt;
      if (this._nmKey !== W.key) {
        for (const e of (this._nmEl || new Map()).values()) e.remove();
        this._nmEl = new Map(); this._nmOn = new Set(); this._nmT = 0;
        this._nmKey = W.key; const R = W.reach;
        this._nmL = [];
        for (const [k, n, wt, de, dn, z] of D.namen || []) {
          const [la, lo] = AW.toWGS(D.e0 + de, D.n0 + dn), x = (lo - W.lon) * W.mLon, zz = -(la - W.lat) * M_LAT;
          if (Math.hypot(x, zz) > R) continue;
          this._nmL.push({ k, n, wt, z, p: [x, (z + (k === 'g' ? 4 : k === 's' ? 2 : 12)) * this.ex, zz], t: k === 'g' && z > 1000 ? `${n} <i>${Math.round(z)}</i>` : n });
        }
        this._nmL.sort((a, b) => b.wt - a.wt);
      }
      const now = performance.now(), eye = this._eye, key = eye.join() + this.w + this.h;
      if (key !== this._nmMk && now - this._nmT > 140) {
        this._nmMk = key; this._nmT = now;
        const phone = this.w < 700, max = phone ? 12 : 22, rects = [], on = new Set();
        for (const m of this.markers || []) if (!m.off && m.sx != null) rects.push([m.sx - m.bw / 2 - 4, m.sy - m.bh - 4, m.sx + m.bw / 2 + 4, m.sy + 4]);
        let tests = 0;
        for (let i = 0; i < this._nmL.length && on.size < max && tests < 90; i++) {
          const L = this._nmL[i], d = Math.hypot(L.p[0] - eye[0], L.p[1] - eye[1], L.p[2] - eye[2]);
          if (d > 2600 * Math.pow(1.45, L.wt) || d < 60) continue;
          const s = this.project(L.p); if (!s || s.x < 20 || s.y < 24 || s.x > this.w - 20 || s.y > this.h - 10) continue;
          const wpx = L.n.length * 6.6 + (L.k === 'g' ? 44 : 14), r = [s.x - wpx / 2, s.y - 20, s.x + wpx / 2, s.y + 2];
          if (rects.some(q => r[0] < q[2] && r[2] > q[0] && r[1] < q[3] && r[3] > q[1])) continue;
          tests++;
          if (this._nmHidden(L.p)) continue;
          rects.push(r); on.add(L);
        }
        for (const L of on) if (!this._nmEl.has(L)) {
          const e = document.createElement('div'); e.className = 'v3d-nm k-' + L.k + (L.wt >= 8 ? ' big' : ''); e.innerHTML = L.t;
          nm.appendChild(e); this._nmEl.set(L, e); requestAnimationFrame(() => e.classList.add('on'));
        }
        for (const [L, e] of this._nmEl) if (!on.has(L)) { this._nmEl.delete(L); e.classList.remove('on'); setTimeout(() => e.remove(), 400); }
        this._nmOn = on;
      }
      for (const [L, e] of this._nmEl) { const s = this.project(L.p); if (s) e.style.transform = `translate(${s.x.toFixed(1)}px,${s.y.toFixed(1)}px) translate(-50%,-100%)`; }
    }
    _nmHidden(p) {
      const e = this._eye;
      for (let i = 1; i < 24; i++) {
        const f = i / 24, x = e[0] + (p[0] - e[0]) * f, y = e[1] + (p[1] - e[1]) * f, z = e[2] + (p[2] - e[2]) * f, [la, lo] = this.toGeo(x, z);
        const g = this.ground(la, lo); if (g != null && g * this.ex > y + 6) return true;
      }
      return false;
    }
    /** Schattenbild aus Sonnensicht rund um den Blickpunkt (neu nur, wenn sich Sonne, Ausschnitt oder Kacheln ändern). */
    _weltShadow(sv, eye) {
      const gl = this.gl, W = this.W, AW = window.AFCWelt, g = this._wt;
      if (!g || this._light().elev < 0.5 || this.o.spin || this.fineShadows === false) { this._sm = null; return; }
      const phone = g.cap < 400, size = phone ? 1024 : 2048;
      let sm = g.sm;
      if (!sm) {
        sm = g.sm = { size, tex: gl.createTexture(), fb: gl.createFramebuffer(), rb: gl.createRenderbuffer() };
        gl.bindTexture(gl.TEXTURE_2D, sm.tex); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, size, size, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
        for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.NEAREST], [gl.TEXTURE_MAG_FILTER, gl.NEAREST], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
        gl.bindRenderbuffer(gl.RENDERBUFFER, sm.rb); gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT16, size, size);
        gl.bindFramebuffer(gl.FRAMEBUFFER, sm.fb); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, sm.tex, 0); gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, sm.rb);
        sm.ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE; gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      }
      if (!sm.ok) { this._sm = null; return; }
      // Ausschnitt: um den Blickpunkt (Umlaufkamera) oder vor dem Auge (Pilotensicht)
      const pv = this.pov, c = this.cam;
      const S = clamp((pv ? 2500 : c.dist * 1.25), 900, phone ? 5000 : 7000), C = pv ? [eye[0], eye[1], eye[2]] : c.t;
      const texel = 2 * S / size, D = S + 4500;
      const V = look(sv, [0, 0, 0]);
      const cx = V[0] * C[0] + V[4] * C[1] + V[8] * C[2], cy = V[1] * C[0] + V[5] * C[1] + V[9] * C[2], cz = V[2] * C[0] + V[6] * C[1] + V[10] * C[2];
      const sx = Math.round(cx / texel) * texel, sy = Math.round(cy / texel) * texel, sz = Math.round(cz / 50) * 50;
      const l = sx - S, r = sx + S, b = sy - S, t = sy + S, n = -sz - D, f = -sz + D;
      const O = new Float32Array([2 / (r - l), 0, 0, 0, 0, 2 / (t - b), 0, 0, 0, 0, -2 / (f - n), 0, -(r + l) / (r - l), -(t + b) / (t - b), -(f + n) / (f - n), 1]);
      const M = mul(O, V);
      const key = [sx, sy, sz, S, sv.map(v => v.toFixed(4)), W.key].join();
      // dieselben Kacheln wie im Bild (vom letzten Bild): Werfer und Empfänger haben genau dieselbe Form, so gibt es keine falschen
      // Schatten in Mulden; Berge ausserhalb des Bildes liefert der grobe Bergschatten
      sm.list = this._wtList || [];
      let sig = sm.list.length; for (const { nd, q } of sm.list) sig = (sig * 31 + nd.z * 7 + nd.x * 3 + nd.y + q) % 1e9;
      const X = g.ex; if (X) for (const [k, e] of X) if (e.key === W.key && g.frame - e.used < 3) sig = (sig * 17 + k.length + (e.n || 0) + (e.nL || 0)) % 1e9;
      sm.M = M; sm.texel = 1 / size; sm.bias = 1.2 / (f - n); sm.nOff = texel * 1.3;
      this._sm = sm;
      if (key === sm.key && sig === sm.sig) return;
      sm.key = key; sm.sig = sig;
      gl.bindFramebuffer(gl.FRAMEBUFFER, sm.fb); gl.viewport(0, 0, size, size);
      gl.clearColor(1, 1, 1, 1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT); gl.enable(gl.DEPTH_TEST); gl.depthMask(true); gl.disable(gl.BLEND);
      let P = this.P.sm; gl.useProgram(P.p); gl.uniformMatrix4fv(P.u.u_mvp, false, M); gl.enableVertexAttribArray(P.a.a_pos);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, g.idx);
      const ST = AW.STRIDE * 4;
      for (const { nd, q } of sm.list) {
        const e = g.tiles.get(nd.k); if (!e || !e.vbo || e.key !== W.key) continue;
        gl.bindBuffer(gl.ARRAY_BUFFER, e.vbo); gl.vertexAttribPointer(P.a.a_pos, 3, gl.FLOAT, false, ST, 0);
        if (q === 15) gl.drawElements(gl.TRIANGLES, g.n, gl.UNSIGNED_SHORT, 0);
        else for (let i = 0; i < 4; i++) if (q & (1 << i)) { const rr = g.ranges[i]; gl.drawElements(gl.TRIANGLES, rr[1], gl.UNSIGNED_SHORT, rr[0] * 2); }
      }
      if (X) for (const e of X.values()) {
        if (e.key !== W.key || !e.vb || g.frame - e.used > 3) continue;
        gl.bindBuffer(gl.ARRAY_BUFFER, e.vb); gl.vertexAttribPointer(P.a.a_pos, 3, gl.FLOAT, false, 24, 0);
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, e.ib); gl.drawElements(gl.TRIANGLES, e.n, e.u32 ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT, 0);
      }
      gl.disableVertexAttribArray(P.a.a_pos);
      const I = this._inst;
      if (X && I && g.shape) {
        P = this.P.smt; gl.useProgram(P.p); gl.uniformMatrix4fv(P.u.u_mvp, false, M); gl.uniform3fv(P.u.u_eye, eye); gl.uniform1f(P.u.u_far, this._treeD || 2800); gl.uniform1f(P.u.u_time, 0); gl.uniform1f(P.u.u_ex, this.ex); gl.uniform4fv(P.u.u_clr, this._clrU());
        const A = P.a, ia = ['a_ip', 'a_is', 'a_ic'].filter(a => A[a] >= 0);
        gl.enableVertexAttribArray(A.a_v); gl.bindBuffer(gl.ARRAY_BUFFER, g.shape); gl.vertexAttribPointer(A.a_v, 3, gl.FLOAT, false, 24, 0);
        if (A.a_vn >= 0) { gl.enableVertexAttribArray(A.a_vn); gl.vertexAttribPointer(A.a_vn, 3, gl.FLOAT, false, 24, 12); }
        for (const a of ia) { gl.enableVertexAttribArray(A[a]); I.vertexAttribDivisorANGLE(A[a], 1); }
        for (const e of X.values()) {
          if (e.key !== W.key || !(e.L || e.N) || g.frame - e.used > 3) continue;
          for (const [s2, first, cnt] of [['L', 0, g.nL], ['N', g.nL, g.nN]]) {
            if (!e['n' + s2]) continue;
            gl.bindBuffer(gl.ARRAY_BUFFER, e[s2]);
            for (const [a, off] of [['a_ip', 0], ['a_is', 12], ['a_ic', 24]]) if (A[a] >= 0) gl.vertexAttribPointer(A[a], 3, gl.FLOAT, false, 36, off);
            I.drawArraysInstancedANGLE(gl.TRIANGLES, first, cnt, e['n' + s2]);
          }
        }
        for (const a of ia) { I.vertexAttribDivisorANGLE(A[a], 0); gl.disableVertexAttribArray(A[a]); }
        gl.disableVertexAttribArray(A.a_v); if (A.a_vn >= 0) gl.disableVertexAttribArray(A.a_vn);
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, this.canvas.width, this.canvas.height); gl.clearColor(0, 0, 0, 0);
    }
    /**
     * Schnee für die echte Welt: data = Uint8Array auf dem Geländeraster (0-100 %, 255 = keine Daten) oder null; ohne Karte gilt die
     * Schneegrenze der Jahreszeit (month 0-11). Abschalten: setSnow(false).
     */
    setSnow(data, month) {
      const gl = this.gl, g = this.g;
      this._snow ||= { tex: null };
      const S = this._snow;
      S.off = data === false; S.month = month ?? S.month ?? new Date().getMonth();
      S.has = !!(data && g && data.length === g.nx * g.ny);
      if (S.has) {
        if (!S.tex) S.tex = gl.createTexture();
        const b = new Uint8Array(data.length);
        // Zeilen umdrehen wie das Geländeraster (Norden oben), fehlende Werte als 255 lassen
        for (let j = 0; j < g.ny; j++) for (let i = 0; i < g.nx; i++) b[(g.ny - 1 - j) * g.nx + i] = data[j * g.nx + i];
        gl.bindTexture(gl.TEXTURE_2D, S.tex); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.LUMINANCE, g.nx, g.ny, 0, gl.LUMINANCE, gl.UNSIGNED_BYTE, b); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
        for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
      }
      this.invalidate();
    }
    _snowUni(P) {
      const gl = this.gl, S = this._snow || {}, m = S.month ?? new Date().getMonth();
      const line = SNOWLINE[m];
      gl.uniform4f(P.u.u_snw, S.off ? 0 : 1, line, S.has ? 1 : 0, 0);
      if (S.has) { gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, S.tex); gl.uniform1i(P.u.u_snow, 2); }
      else { gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, this.X.cov); gl.uniform1i(P.u.u_snow, 2); }
    }
    _smUni(P) {
      const gl = this.gl, sm = this._sm;
      if (!sm) { gl.uniform4f(P.u.u_smi, 0, 0, 0, 0); return; }
      gl.activeTexture(gl.TEXTURE7); gl.bindTexture(gl.TEXTURE_2D, sm.tex); gl.uniform1i(P.u.u_smap, 7);
      gl.uniformMatrix4fv(P.u.u_smvp, false, sm.M); gl.uniform4f(P.u.u_smi, sm.texel, sm.bias, this.debugShadow || 1, sm.nOff);
    }
    /** Lichtung: { lat, lon, r (m) } – dort stehen keine Bäume (der Startplatz selbst ist offen; sonst verdecken sie den Windsack). */
    _clrU() { const c = this.clearing; if (!c || !this.c) return [0, 0, 0, 0]; const p = this.toLocal(c.lat, c.lon, 0); return [p[0], p[2], c.r, 1]; }
    /** Mond, wie ihn die Szene zeigt: { alt, az (°), k beleuchteter Anteil, lum Helligkeit (Vollmond 1), … } oder null. */
    moon() { return this._moonNow(); }
    /** Woher das Licht aufs Gelände kommt: am Tag und in der frühen Dämmerung von der Sonne; in der Pilotensicht nachts vom Mond,
        wenn er über dem Horizont steht. Danach richten sich Licht und Schatten (grob und fein). */
    _light() {
      const e = this.sun.elev;
      if (this.o.look && !this.o.bg && e < -1.5) {
        const m = this._moonNow();
        if (m && m.alt > 0.3 && m.light * smooth01((-e - 2) / 6) > 0.003) return { az: m.az, elev: m.alt, moon: true };
      }
      return { az: this.sun.az, elev: e, moon: false };
    }
    /** Mond für Zeit und Ort der Szene (nur neu, wenn sich die Zeit ändert): Richtung, Bildachsen (Mondnorden oben),
        Lichtrichtung fürs Gelände und Stärke des Mondlichts (Vollmond hoch am Himmel = 1, Halbmond gut 0.3). */
    _moonNow() {
      if (this.sun.t == null || !this.c) return null;
      const key = this.sun.t + '|' + this.c.lat + '|' + this.c.lon;
      if (this._moK === key) return this._mo;
      this._moK = key;
      const m = moonAt(this.sun.t, this.c.lat, this.c.lon), d = m.dir, p = m.pole, pd = p[0] * d[0] + p[1] * d[1] + p[2] * d[2];
      let N = [p[0] - d[0] * pd, p[1] - d[1] * pd, p[2] - d[2] * pd]; const nl = Math.hypot(...N) || 1; N = N.map(v => v / nl);
      const R = [d[1] * N[2] - d[2] * N[1], d[2] * N[0] - d[0] * N[2], d[0] * N[1] - d[1] * N[0]];   // rechts im Bild (Mare Crisium)
      const el = Math.max(m.alt, 0.5) * D2R, az = m.az * D2R;
      m.N = N; m.R = R; m.lightD = [Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el)];
      m.light = Math.sqrt(m.lum) * smooth01((m.alt + 1) / 9);
      return (this._mo = m);
    }
    _moonUni(P, mo, nk) {
      const gl = this.gl;
      if (!mo || mo.alt < -3) { gl.uniform4f(P.u.u_moon, 0, 0, 0, 0); return; }
      if (!this.X.moon) {
        const t = this.X.moon = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.LUMINANCE, 128, 128, 0, gl.LUMINANCE, gl.UNSIGNED_BYTE, moonTex(128)); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE); gl.generateMipmap(gl.TEXTURE_2D);
      }
      // Luftmasse wie bei den Sternen: tief am Horizont schwächer und orange
      const h = Math.max(mo.dir[1], 0), X = 1 / (h + 0.025 * Math.exp(-11 * h)), ext = Math.pow(10, -0.4 * 0.25 * (X - 1)), red = clamp((X - 1) / 14, 0, 1);
      const day = 1 - nk, b = (0.95 - 0.62 * day) * ext, col = [1, 0.96 - 0.22 * red, 0.88 - 0.42 * red].map(v => v * b);
      gl.uniform3fv(P.u.u_moonD, mo.dir); gl.uniform3fv(P.u.u_moonR, mo.R); gl.uniform3fv(P.u.u_moonN, mo.N); gl.uniform3fv(P.u.u_moonC, col);
      gl.uniform4f(P.u.u_moon, Math.sin(mo.rad * (this.moonX ?? 3)), 0.05 * (1 - mo.k) * nk, Math.sqrt(mo.lum) * nk * ext, 1);
      gl.activeTexture(gl.TEXTURE5); gl.bindTexture(gl.TEXTURE_2D, this.X.moon); gl.uniform1i(P.u.u_moonT, 5);
    }
    /** Drehungen für Zeit und Ort (Sterne und Milchstrasse), nur neu, wenn sich die Zeit ändert. */
    _skyMats() {
      const key = this.sun.t + '|' + this.c.lat + '|' + this.c.lon;
      if (this._eqK === key) return;
      this._eqK = key; const M = this._eqM = skyMat(this.sun.t, this.c.lat, this.c.lon), G = this._galM = new Float32Array(9);
      for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) { let v = 0; for (let k = 0; k < 3; k++) v += GAL[r][k] * M[k * 3 + c]; G[c * 3 + r] = v; }
    }
    /** Stärke der Milchstrasse: erst in tiefer Nacht (Sonne gut 12° unter dem Horizont), nicht durch Wolken. */
    _milkyK() {
      if (!this.o.look || this.sun.t == null || !this.c) return 0;
      const k = clamp((starLim(this.sun.elev) - 4.6) / 1.2, 0, 1) * this._starK() * (1 - 0.92 * clamp((this._ml || 0) * 2.5, 0, 1));
      if (k <= 0) return 0;
      this._skyMats();
      return k * (this.milky ?? 0.12);
    }
    /** Sterne über den Himmel legen (vor dem Gelände: Berge, Häuser und Wolken decken sie danach zu). Nur in der Pilotensicht
        (o.look), nur mit bekannter Zeit (setSun mit t) und erst, wenn es dunkel genug ist. Gezeichnet werden nur die Sterne,
        die bei dieser Dämmerung sichtbar sein können (der Katalog ist nach Helligkeit sortiert). */
    _drawStars(mvp) {
      if (!this.o.look || this.o.bg || this.sun.t == null || !this.c) return;
      const lim = starLim(this.sun.elev) - 1.6 * (this._ml || 0);   // Mondlicht überstrahlt die schwachen Sterne
      if (lim < -1.5) return;
      const S = STAR;
      if (!S) { starLoad()?.then(d => { if (d) this.invalidate(); }); return; }
      const k = this._starK();
      if (k < 0.01) return;
      let n = 0; { let lo = 0, hi = S.n; const m = lim + 0.6; while (lo < hi) { const mid = (lo + hi) >> 1; if (S.mag[mid] <= m) lo = mid + 1; else hi = mid; } n = lo; }
      if (!n) return;
      const gl = this.gl, P = this.P.star;
      if (!this._stB) { this._stB = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, this._stB); gl.bufferData(gl.ARRAY_BUFFER, S.buf, gl.STATIC_DRAW); }
      this._skyMats();
      gl.useProgram(P.p); gl.bindBuffer(gl.ARRAY_BUFFER, this._stB);
      gl.enableVertexAttribArray(P.a.a_s); gl.vertexAttribPointer(P.a.a_s, 4, gl.FLOAT, false, 32, 0);
      gl.enableVertexAttribArray(P.a.a_c); gl.vertexAttribPointer(P.a.a_c, 4, gl.FLOAT, false, 32, 16);
      gl.uniformMatrix4fv(P.u.u_mvp, false, mvp); gl.uniformMatrix3fv(P.u.u_eq, false, this._eqM);
      gl.uniform4f(P.u.u_st, lim, k, this._twt || 0, this.still ? 0 : 1); gl.uniform1f(P.u.u_px, this.canvas.width / Math.max(1, this.w));
      gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE);
      gl.drawArrays(gl.POINTS, 0, n);
      // Planeten: eigener kleiner Puffer, neu, wenn sich die Zeit um mehr als zehn Minuten ändert
      const pk = Math.round(this.sun.t / 600000);
      if (this._plK !== pk || !this._plB) {
        this._plK = pk; const pa = new Float32Array(PLANETS.length * 8);
        planetsAt(this.sun.t).forEach((q, i) => { const c = starRgb(q.bv); pa.set([q.dir[0], q.dir[1], q.dir[2], q.mag, c[0], c[1], c[2], -1], i * 8); });
        if (!this._plB) this._plB = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, this._plB); gl.bufferData(gl.ARRAY_BUFFER, pa, gl.DYNAMIC_DRAW);
      } else gl.bindBuffer(gl.ARRAY_BUFFER, this._plB);
      gl.vertexAttribPointer(P.a.a_s, 4, gl.FLOAT, false, 32, 0); gl.vertexAttribPointer(P.a.a_c, 4, gl.FLOAT, false, 32, 16);
      gl.drawArrays(gl.POINTS, 0, PLANETS.length);
      gl.disable(gl.BLEND); gl.disableVertexAttribArray(P.a.a_s); gl.disableVertexAttribArray(P.a.a_c);
    }
    /** Wie stark die Sterne durchkommen: Wolkendecke (Mittel über das Gebiet) dämpft sie. */
    _starK() {
      const cl = this._cl?.cur;
      if (!cl || !(cl.an > 0.004) || this.cloudsOn === false) return 1;
      if (this._stCl !== cl) { this._stCl = cl; let a = 0; for (const v of cl.cov) a += v; this._stCov = cl.cov.length ? a / cl.cov.length : 0; }
      return 1 - 0.96 * clamp((this._stCov * cl.an - 0.25) / 0.65, 0, 1);
    }
    _skyUni(P, top, bot) {
      const u = this._skyU; if (!u) return;
      { const gl = this.gl; gl.uniform3fv(P.u.u_top, top || this._skyTop); if (bot) gl.uniform3fv(P.u.u_fog, bot); gl.uniform3fv(P.u.u_sunD, u.d); gl.uniform1f(P.u.u_warm, u.warm); gl.uniform1f(P.u.u_sg, u.sg); }
    }
    _wtNode(k) {
      const [z, x, y] = k.split('/').map(Number);
      let nd = this.W.w.root;
      for (let l = 1; l <= z && nd; l++) { const sh = z - l, i = ((x >> sh) & 1) + (((y >> sh) & 1) << 1); nd = nd.kids?.[i]; }
      return nd && nd.st === 2 ? nd : null;
    }
    toLocal(lat, lon, alt) { return [(lon - this.c.lon) * this.mLon, (alt ?? this.ground(lat, lon)) * this.ex, -(lat - this.c.lat) * M_LAT]; }
    toGeo(x, z) { return [this.c.lat - z / M_LAT, this.c.lon + x / this.mLon]; }

    /* ---- Sonne: Richtung, Farbe und Schattenwurf der Berge (je Geländepunkt, weichgezeichnet) */
    /** pos: { az, elev } in Grad, dazu t (ms, aus sunAt): die Zeit, nach der Sterne und Mond stehen. */
    setSun(pos) { if (!pos) return; this.sun = { az: pos.az, elev: pos.elev, t: pos.t ?? null }; if (this.H) { this._shadow(); this._wtShDirty = true; const gl = this.gl; gl.bindBuffer(gl.ARRAY_BUFFER, this.B.sh); gl.bufferData(gl.ARRAY_BUFFER, this.SH, gl.DYNAMIC_DRAW); } this.invalidate(); }
    _shadow() {
      const { N, H, step: s, R } = this, L = this._light(), e = L.elev, out = this.SH;   // nachts in der Pilotensicht: Mondschatten
      if (e <= 0.3) { out.fill(0); return; }
      // dichtes Relief: nur jeden zweiten Punkt rechnen und dazwischen mitteln (gleich schnell wie beim groben Relief)
      const q = N > 190 ? 2 : 1, M = Math.floor((N - 1) / q) + 1;
      const tan = Math.tan(e * D2R), sx = Math.sin(L.az * D2R), sz = -Math.cos(L.az * D2R), d0 = Math.max(s * q, 120);
      const tmp = this._shTmp?.length === M * M ? this._shTmp : (this._shTmp = new Float32Array(M * M)), sm = this._shSm?.length === M * M ? this._shSm : (this._shSm = new Float32Array(M * M));
      const top = Math.max(this.hMax, 4300);
      for (let b = 0; b < M; b++) for (let a = 0; a < M; a++) {
        const i = Math.min(N - 1, a * q), j = Math.min(N - 1, b * q), h0 = H[j * N + i], x0 = -R + i * s, z0 = -R + j * s;
        let lit = 1;
        for (let d = d0; d < 9000; d += d0 * (1 + d / 3000)) {
          const need = h0 + d * tan + 18;
          if (need > top) break;
          const x = x0 + sx * d, z = z0 + sz * d;
          const hh = Math.abs(x) < R && Math.abs(z) < R ? this._meshH(x, z) : this._fast(this.c.lat - z / M_LAT, this.c.lon + x / this.mLon);
          if (hh > need) { lit = 0; break; }
        }
        tmp[b * M + a] = lit;
      }
      for (let b = 0; b < M; b++) for (let a = 0; a < M; a++) {
        let v = 0, n = 0;
        for (let db = -1; db <= 1; db++) for (let da = -1; da <= 1; da++) { const bb = b + db, aa = a + da; if (bb >= 0 && aa >= 0 && bb < M && aa < M) { v += tmp[bb * M + aa]; n++; } }
        sm[b * M + a] = v / n;
      }
      if (q === 1) { out.set(sm); return; }
      for (let j = 0; j < N; j++) {
        const fb = Math.min(M - 1.001, j / q), b = fb | 0, tb = fb - b;
        for (let i = 0; i < N; i++) {
          const fa = Math.min(M - 1.001, i / q), a = fa | 0, ta = fa - a, k = b * M + a;
          out[j * N + i] = (sm[k] * (1 - ta) + sm[k + 1] * ta) * (1 - tb) + (sm[k + M] * (1 - ta) + sm[k + M + 1] * ta) * tb;
        }
      }
    }
    _meshH(x, z) {
      const { N, H, step: s, R } = this, fx = clamp((x + R) / s, 0, N - 1.001), fz = clamp((z + R) / s, 0, N - 1.001), i = fx | 0, j = fz | 0, tx = fx - i, tz = fz - j, k = j * N + i;
      return (H[k] * (1 - tx) + H[k + 1] * tx) * (1 - tz) + (H[k + N] * (1 - tx) + H[k + N + 1] * tx) * tz;
    }

    /* ---- Ebene über dem Gelände (Bild über das ganze Raster, Norden oben), weich überblendet */
    setOverlay(canvas, ms = 450) {
      const gl = this.gl, o = this._ov;
      if (!canvas && !o.on) return;
      const old = this.X.ov0; this.X.ov0 = this.X.ov1; gl.deleteTexture(old);
      this.X.ov1 = this._tex(canvas || null);
      o.src = canvas || null; o.on = !!canvas;
      o.mix = 0; o.t0 = performance.now(); o.ms = Math.max(1, ms);
      this.invalidate();
    }

    /* ---- Kartenbild (Kacheln, z.B. swisstopo) über das Relief legen; ohne Netz bleibt das gezeichnete Relief */
    setDrape(tpl, sub = 'abc') {
      const t = this.tiles, tok = this._drape.tok = (this._drape.tok || 0) + 1;
      if (!tpl || !t || t.nx * t.ny > 64) return Promise.resolve(false);
      const size = Math.max(t.nx, t.ny) > 4 ? 2048 : 1024, cv = document.createElement('canvas'); cv.width = cv.height = size;
      const ctx = cv.getContext('2d'), w = size / t.nx, h = size / t.ny;
      let ok = 0, bad = 0; const total = t.nx * t.ny;
      return new Promise(res => {
        const end = () => {
          if (ok + bad < total || tok !== this._drape.tok || this._dead) return;
          if (bad > total * 0.15) return res(false);
          try { this._drape.src = cv; this._drapeTex(cv); this._drape.ok = true; this._drape.t0 = performance.now(); this.invalidate(); res(true); } catch { this._drape.src = null; res(false); }
        };
        for (let y = 0; y < t.ny; y++) for (let x = 0; x < t.nx; x++) {
          const im = new Image(); im.crossOrigin = 'anonymous'; im.decoding = 'async';
          im.onload = () => { try { ctx.drawImage(im, Math.floor(x * w), Math.floor(y * h), Math.ceil(w), Math.ceil(h)); ok++; } catch { bad++; } end(); };
          im.onerror = () => { bad++; end(); };
          im.src = tpl.replace('{z}', t.z).replace('{x}', t.x0 + x).replace('{y}', t.y0 + y).replace('{s}', sub[(x + y) % sub.length]);
        }
        setTimeout(() => { if (ok + bad < total) { bad = total - ok; end(); } }, 9000);
      });
    }
    _drapeTex(cv) {
      const gl = this.gl;
      gl.deleteTexture(this.X.dr); this.X.dr = this._tex(cv);
      gl.generateMipmap(gl.TEXTURE_2D); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    }
    get draped() { return this._drape.ok; }

    /* ---- Wolken und Nebelmeer: Schalen aus durchscheinenden Flächen auf Höhe der Basis, vom Wind verschoben */
    /**
     * c: { cover: 0–1 oder { grid, v: [0–100 je Rasterpunkt] }, base: m ü. M. (Zahl oder Liste je Rasterpunkt), fog: Obergrenze
     * des Nebelmeers in m oder null, fogCover: wie cover (wo der Nebel liegt), wind: [u, v] km/h }. null blendet alles aus.
     */
    setClouds(c, ms = 700) {
      const cl = this._cl ||= { cur: null, from: null, to: null, t0: 0, ms: 1, off: [0.13, 0.71], wind: [0, 0], time: null, dirty: true };
      const prev = cl.cur, g = c ? (c.cover?.grid || c.fogCover?.grid || null) : (prev?.g || null), n = g ? g.nx * g.ny : 1;
      const fill = (src, def, k) => { const a = new Float32Array(n); for (let i = 0; i < n; i++) { const v = src == null ? def : typeof src === 'number' ? src : (src.v ? src.v[i] : src[i]); a[i] = (Number.isFinite(v) ? v : def) * k; } return a; };
      let to;
      if (!c) to = prev ? { ...prev, an: 0 } : null;
      else {
        const base = fill(c.base, NaN, 1), has = base.some(Number.isFinite);
        const mean = has ? base.reduce((a, v) => a + (Number.isFinite(v) ? v : 0), 0) / base.filter(Number.isFinite).length : (prev ? prev.base[0] : 2500);
        for (let i = 0; i < n; i++) if (!Number.isFinite(base[i])) base[i] = mean;
        const cov = fill(c.cover, 0, c.cover?.v ? 0.01 : 1).map(v => clamp(v, 0, 1));
        const thick = fill(c.thick, 0, 1).map(v => Math.max(0, v));
        to = { g, n, cov, thick, real: !!c.thick, fogc: fill(c.fogCover, 1, c.fogCover?.v ? 0.01 : 1).map(v => clamp(v, 0, 1)), base, fogTop: c.fog ?? prev?.fogTop ?? 1000, fogA: c.fog != null ? 1 : 0, deckA: has && cov.some(v => v > 0.02) ? 1 : 0, an: 1 };
        if (c.wind) cl.wind = [c.wind[0] || 0, c.wind[1] || 0];
      }
      if (!to) return;
      const same = prev && prev.n === to.n && (prev.g?.nx || 0) === (to.g?.nx || 0) && (prev.g?.dla || 0) === (to.g?.dla || 0);
      // weicher Übergang: vom jetzigen Stand zum neuen; die Höhe einer Schicht, die erst erscheint, wird nicht «hergefahren»
      cl.from = same ? { ...prev, base: prev.deckA * prev.an > 0.02 ? prev.base : to.base, fogTop: prev.fogA * prev.an > 0.02 ? prev.fogTop : to.fogTop } : { ...to, an: 0 };
      cl.to = to; cl.t0 = performance.now(); cl.ms = Math.max(1, ms); cl.cur = null;
      this._cloudStep(ms <= 1);
      this.invalidate();
    }
    /** Stand der Wolken für dieses Bild (zwischen altem und neuem Zustand gemischt). true, solange der Übergang läuft. */
    _cloudStep(end) {
      const cl = this._cl;
      if (!cl?.to) return false;
      const k = end ? 1 : ease(clamp((performance.now() - cl.t0) / cl.ms, 0, 1)), a = cl.from, b = cl.to;
      if (cl.cur && cl.k === k) return k < 1;
      const mix = (x, y) => x + (y - x) * k, arr = (x, y) => (k >= 1 ? y : x.map((v, i) => v + (y[i] - v) * k));
      cl.cur = { g: b.g, n: b.n, real: b.real, cov: arr(a.cov, b.cov), thick: arr(a.thick || b.thick, b.thick), fogc: arr(a.fogc, b.fogc), base: arr(a.base, b.base), fogTop: mix(a.fogTop, b.fogTop), fogA: mix(a.fogA, b.fogA), deckA: mix(a.deckA, b.deckA), an: mix(a.an, b.an) };
      cl.k = k; cl.dirty = true;
      return k < 1;
    }
    /** Bedeckung als kleine Textur und die Wolkenfläche (Höhe der Basis je Punkt) auf die Grafikkarte laden. */
    _cloudUpload() {
      const gl = this.gl, cl = this._cl, c = cl.cur, g = c.g, nx = g ? g.nx : 1, ny = g ? g.ny : 1, px = new Uint8Array(nx * ny * 4);
      for (let i = 0; i < nx * ny; i++) { px[i * 4] = Math.round(c.cov[i] * 255); px[i * 4 + 1] = Math.round(c.fogc[i] * 255); px[i * 4 + 3] = 255; }
      gl.bindTexture(gl.TEXTURE_2D, this.X.cov); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, nx, ny, 0, gl.RGBA, gl.UNSIGNED_BYTE, px);
      // feines Raster (ICON-CH1, 1 km): mehr Stützpunkte, damit Basis und Dicke der Wolken dem Modell folgen
      const M = c.real ? 65 : 33, R = this.R, V = new Float32Array(M * M * 4), F = new Float32Array(M * M * 4);
      const at = (arr, la, lo) => {
        if (!g) return arr[0];
        const fx = clamp((lo - g.lo0) / g.dlo, 0, g.nx - 1.001), fy = clamp((la - g.la0) / g.dla, 0, g.ny - 1.001), x = fx | 0, y = fy | 0, tx = fx - x, ty = fy - y, k = y * g.nx + x;
        return (arr[k] * (1 - tx) + arr[k + 1] * tx) * (1 - ty) + (arr[k + g.nx] * (1 - tx) + arr[k + g.nx + 1] * tx) * ty;
      };
      let sum = 0, tmax = 0;
      for (let j = 0; j < M; j++) for (let i = 0; i < M; i++) {
        const o = (j * M + i) * 4, x = -R + i * 2 * R / (M - 1), z = -R + j * 2 * R / (M - 1), geo = this.toGeo(x, z), b = at(c.base, geo[0], geo[1]), th = c.thick ? at(c.thick, geo[0], geo[1]) : 0;
        V[o] = F[o] = x; V[o + 2] = F[o + 2] = z; V[o + 1] = b * this.ex; V[o + 3] = th * this.ex; sum += b; tmax = Math.max(tmax, th);
      }
      cl.mean = sum / (M * M); cl.tmax = tmax;
      gl.bindBuffer(gl.ARRAY_BUFFER, this.B.cld); gl.bufferData(gl.ARRAY_BUFFER, V, gl.DYNAMIC_DRAW);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.B.cldF); gl.bufferData(gl.ARRAY_BUFFER, F, gl.STATIC_DRAW);
      const I = new Uint16Array((M - 1) * (M - 1) * 6);   // 65² Punkte passen noch in 16 Bit
      for (let j = 0, q = 0; j < M - 1; j++) for (let i = 0; i < M - 1; i++) { const a = j * M + i, b = a + 1, c2 = a + M, d = c2 + 1; I[q++] = a; I[q++] = c2; I[q++] = b; I[q++] = b; I[q++] = c2; I[q++] = d; }
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.B.cldI); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, I, gl.STATIC_DRAW);
      cl.nI = I.length;
      if (this.o.look) this._puffBuild();
      // Rasterpunkt aus der Lage in der Szene: u = x·a + b, v = z·c + d
      cl.cv = g ? [1 / (this.mLon * g.dlo * g.nx), -1 / (M_LAT * g.dla * g.ny), ((this.c.lon - g.lo0) / g.dlo + 0.5) / g.nx, ((this.c.lat - g.la0) / g.dla + 0.5) / g.ny] : [0, 0, 0.5, 0.5];
      cl.dirty = false;
    }
    /** Ballen für die Quellwolken (Pilotensicht): auf einem Gitter von gut anderthalb Kilometern je nach Bedeckung eine oder zwei
        Wolken, Basis und Dicke vom Ort. Fest gestreut (gleiche Lage bei jedem Aufbau), damit beim Nachladen nichts springt.
        Höchstens PUFF_MAX Ballen: bei voller Decke werden die fernsten Wolken weggelassen. */
    _puffBuild() {
      const cl = this._cl, c = cl.cur, g = c?.g, PUFF_MAX = 12000;
      cl.pf = null;
      if (!c || !g || !(c.deckA > 0.01)) return;
      const RR = cl.pfRR = Math.max(this.R * 2.2, 26000), step = 1700, M = Math.ceil(2 * RR / step), clouds = [];
      const at = (arr, la, lo) => {
        const fx = (lo - g.lo0) / g.dlo, fy = (la - g.la0) / g.dla;
        if (fx < 0 || fy < 0 || fx > g.nx - 1 || fy > g.ny - 1) return null;
        const x = Math.min(g.nx - 2, fx | 0), y = Math.min(g.ny - 2, fy | 0), tx = fx - x, ty = fy - y, k = y * g.nx + x;
        return (arr[k] * (1 - tx) + arr[k + 1] * tx) * (1 - ty) + (arr[k + g.nx] * (1 - tx) + arr[k + g.nx + 1] * tx) * ty;
      };
      const hash = (i, j, u) => { let h = (i * 374761393 + j * 668265263 + u * 1442695041) | 0; h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };
      for (let j = 0; j < M; j++) for (let i = 0; i < M; i++) for (let w = 0; w < 2; w++) {
        const cx = -RR + (i + 0.2 + 0.6 * hash(i, j, w * 9 + 1)) * step, cz = -RR + (j + 0.2 + 0.6 * hash(i, j, w * 9 + 2)) * step, [la, lo] = this.toGeo(cx, cz);
        const cov = at(c.cov, la, lo);
        if (cov == null || hash(i, j, w * 9) > (w ? cov * 1.4 - 0.8 : cov * 1.2)) continue;
        const base = at(c.base, la, lo); if (!Number.isFinite(base)) continue;
        clouds.push({ i, j, w, cx, cz, cov, base, d: Math.hypot(cx, cz), th: c.real ? Math.max(180, at(c.thick, la, lo) || 0) : 280 + 800 * cov });
      }
      clouds.sort((a, b) => a.d - b.d);
      const out = []; let n = 0;
      for (const C of clouds) {
        const { i, j, w, cx, cz, cov, base, th } = C, h = u => hash(i, j, w * 97 + u);
        const W = (600 + 800 * h(3)) * (0.75 + 0.45 * Math.min(1, th / 1100)) * (cov > 0.8 ? 1.5 : 1), H = Math.min(th, W * 1.05), R0 = W / 2;
        const top = base + H, mid = base + H * 0.45, m = (cov > 0.8 ? 7 : 9) + Math.floor(h(4) * 6);
        if (n + m > PUFF_MAX) break;
        for (let q = 0; q < m; q++) {
          const t = h(10 + q * 4) ** 1.4, rr = Math.sqrt(h(11 + q * 4)) * (1 - 0.55 * t), ang = h(12 + q * 4) * 6.283;
          const x = cx + Math.cos(ang) * rr * R0 * 0.85, z = cz + Math.sin(ang) * rr * R0 * 0.85;
          const sz = R0 * (0.42 + 0.25 * h(13 + q * 4)) * (1 - 0.35 * t), y = base + sz * 0.5 + t * Math.max(0, H - sz);
          if (Math.abs(x) < this.R && Math.abs(z) < this.R && y - sz * 0.3 < this._meshH(x, z) + 30) continue;      // nicht im Berg
          out.push(x, y * this.ex, z, sz * this.ex, h(200 + q), base * this.ex, clamp(0.5 + cov * 0.8, 0.35, 1), top * this.ex,
            (x - cx) / R0, (y - mid) / Math.max(60, H * 0.55), (z - cz) / R0);
          n++;
        }
      }
      cl.pf = n ? new Float32Array(out) : null;
      cl.pfKey = '';
    }
    /** Ballen zeichnen: von hinten nach vorn sortiert (neu, wenn die Wolken ein Stück gezogen sind), Zug mit dem Wind im Shader. */
    _drawPuffs(mvp, eye, at, U) {
      const gl = this.gl, cl = this._cl, pf = cl.pf, F = 11, V4 = 13;
      if (!pf) return;
      const n = pf.length / F, RR = cl.pfRR, dr = cl.pd || (cl.pd = [0, 0]);
      const wrap = v => ((v + RR) % (2 * RR) + 2 * RR) % (2 * RR) - RR;
      const key = n + '|' + Math.round(eye[0] / 80) + ',' + Math.round(eye[2] / 80) + '|' + Math.round(dr[0] / 250) + ',' + Math.round(dr[1] / 250);
      if (key !== cl.pfKey || !cl.pfBuf) {
        cl.pfKey = key;
        const ord = new Array(n);
        for (let i = 0; i < n; i++) { const x = wrap(pf[i * F] + dr[0]) - eye[0], y = pf[i * F + 1] - eye[1], z = wrap(pf[i * F + 2] + dr[1]) - eye[2]; ord[i] = [x * x + y * y + z * z, i]; }
        ord.sort((a, b) => b[0] - a[0]);
        const V = cl.pfV && cl.pfV.length === n * 4 * V4 ? cl.pfV : (cl.pfV = new Float32Array(n * 4 * V4)), Q = [-1, -1, 1, -1, 1, 1, -1, 1];
        for (let r = 0; r < n; r++) {
          const o = ord[r][1] * F;
          for (let k = 0; k < 4; k++) { const v = (r * 4 + k) * V4; for (let e = 0; e < F; e++) V[v + e] = pf[o + e]; V[v + F] = Q[k * 2]; V[v + F + 1] = Q[k * 2 + 1]; }
        }
        if (!cl.pfBuf) cl.pfBuf = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, cl.pfBuf); gl.bufferData(gl.ARRAY_BUFFER, V, gl.DYNAMIC_DRAW);
        if (!cl.pfIdx || cl.pfIdxN < n) {
          const I = new Uint16Array(n * 6); for (let i = 0; i < n; i++) { const v = i * 4, q = i * 6; I[q] = v; I[q + 1] = v + 1; I[q + 2] = v + 2; I[q + 3] = v; I[q + 4] = v + 2; I[q + 5] = v + 3; }
          if (cl.pfIdx) gl.deleteBuffer(cl.pfIdx);
          cl.pfIdx = gl.createBuffer(); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, cl.pfIdx); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, I, gl.STATIC_DRAW); cl.pfIdxN = n;
        }
      }
      // Kamera-Achsen für die Ausrichtung der Ballen
      let fw = [at[0] - eye[0], at[1] - eye[1], at[2] - eye[2]]; const fl = Math.hypot(...fw); fw = fw.map(v => v / fl);
      let rt = [-fw[2], 0, fw[0]]; const rl = Math.hypot(rt[0], rt[2]) || 1; rt = [rt[0] / rl, 0, rt[2] / rl];
      const up = [rt[1] * fw[2] - rt[2] * fw[1], rt[2] * fw[0] - rt[0] * fw[2], rt[0] * fw[1] - rt[1] * fw[0]];
      const P = this.P.puff; gl.useProgram(P.p);
      gl.uniformMatrix4fv(P.u.u_mvp, false, mvp); gl.uniform3fv(P.u.u_rt, rt); gl.uniform3fv(P.u.u_up, up); gl.uniform3fv(P.u.u_eye, eye);
      gl.uniform3fv(P.u.u_sv, this._lightD || this._skyU?.d || [0, 1, 0]);
      gl.uniform2f(P.u.u_dr, dr[0], dr[1]); gl.uniform1f(P.u.u_RR, RR); gl.uniform1f(P.u.u_t, this.time); gl.uniform1f(P.u.u_ex, this.ex);
      gl.uniform1f(P.u.u_vis, (this.vis || 42000) * 0.75); gl.uniform1f(P.u.u_a, U.a);
      gl.uniform3fv(P.u.u_lit, U.lit); gl.uniform3fv(P.u.u_dim, U.dim); this._skyUni(P, null, U.bot);
      gl.activeTexture(gl.TEXTURE3); gl.bindTexture(gl.TEXTURE_2D, this.X.noise); gl.uniform1i(P.u.u_noise, 3);
      gl.bindBuffer(gl.ARRAY_BUFFER, cl.pfBuf); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, cl.pfIdx);
      const A = P.a, S4 = V4 * 4; for (const k of ['a_c', 'a_s', 'a_o', 'a_q']) if (A[k] >= 0) gl.enableVertexAttribArray(A[k]);
      gl.vertexAttribPointer(A.a_c, 4, gl.FLOAT, false, S4, 0); gl.vertexAttribPointer(A.a_s, 4, gl.FLOAT, false, S4, 16); gl.vertexAttribPointer(A.a_o, 3, gl.FLOAT, false, S4, 32); gl.vertexAttribPointer(A.a_q, 2, gl.FLOAT, false, S4, 44);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      gl.drawElements(gl.TRIANGLES, n * 6, gl.UNSIGNED_SHORT, 0);
      for (const k of ['a_c', 'a_s', 'a_o', 'a_q']) if (A[k] >= 0) gl.disableVertexAttribArray(A[k]);
    }
    /** Was gerade zu sehen ist: { base, cover, fog } oder null (für Anzeigen der App). */
    get clouds() { const c = this._cl?.to; return c && c.an > 0.5 && (c.deckA > 0.5 || c.fogA > 0.5) ? { base: c.base.reduce((a, v) => a + v, 0) / c.n, deck: c.deckA > 0.5, fog: c.fogA > 0.5 ? c.fogTop : null } : null; }

    /* ---- Linien: Bänder mit fester Breite am Bildschirm. lines: [{ pts: [[lat, lon, alt]], color, colors, width, speed, agl }] */
    setLines(key, lines, o = {}) {
      if (!lines || !lines.length) { const old = this.lines.get(key); if (old?.buf) this.gl.deleteBuffer(old.buf); this.lines.delete(key); return this.invalidate(); }
      let segs = 0; for (const l of lines) segs += Math.max(0, l.pts.length - 1);
      const A = new Float32Array(segs * 6 * 14); let q = 0;
      const put = (p, o2, side, d, hw, c, sp) => { A[q++] = p[0]; A[q++] = p[1]; A[q++] = p[2]; A[q++] = o2[0]; A[q++] = o2[1]; A[q++] = o2[2]; A[q++] = side; A[q++] = d; A[q++] = hw; A[q++] = c[0]; A[q++] = c[1]; A[q++] = c[2]; A[q++] = c[3]; A[q++] = sp; };
      for (const l of lines) {
        const P = l.pts.map(p => this.toLocal(p[0], p[1], p[2] == null ? this.ground(p[0], p[1]) + (l.agl ?? 6) : p[2]));
        const col = rgba(l.color || '#ffffff'), hw = (l.width || 3) / 2 + 0.75, sp = l.speed ?? 0.35;
        let d = l.phase || 0;
        for (let i = 0; i < P.length - 1; i++) {
          const a = P[i], b = P[i + 1], len = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
          const ca = l.colors ? rgba(l.colors[i]) : col, cb = l.colors ? rgba(l.colors[i + 1]) : col;
          // zwei Dreiecke je Abschnitt; Betrag 2 markiert das zweite Ende (dort ist die Richtung gespiegelt)
          put(a, b, -1, d, hw, ca, sp); put(a, b, 1, d, hw, ca, sp); put(b, a, 2, d + len, hw, cb, sp);
          put(a, b, -1, d, hw, ca, sp); put(b, a, 2, d + len, hw, cb, sp); put(b, a, -2, d + len, hw, cb, sp);
          d += len;
        }
      }
      const old = this.lines.get(key); if (old?.buf) this.gl.deleteBuffer(old.buf);
      this.lines.set(key, { data: A, n: segs * 6, buf: null, xray: !!o.xray, flow: o.flow || 0, dash: o.dash || 0, alpha: o.alpha ?? 1, bias: o.bias ?? 0.0006, fade: o.fade || null });
      this.invalidate();
    }
    /** Flächen aus Dreiecken: verts = [x, y, z, r, g, b, a, …] in Szenen-Koordinaten (toLocal). */
    /** Lichtsäulen: [{lat, lon, h (m), color [r,g,b] 0..1, w (px), k (0..1 Stärke)}]; leer oder null entfernt sie. */
    setPillars(list, sty = 0) {
      const gl = this.gl;
      if (this._pil?.buf) gl.deleteBuffer(this._pil.buf);
      this._pil = null;
      if (list && list.length) {
        const A = new Float32Array(list.length * 6 * 10); let q = 0;
        const put = (p, s, v, c, ph, w) => { A[q++] = p[0]; A[q++] = p[1]; A[q++] = p[2]; A[q++] = s; A[q++] = v; A[q++] = c[0]; A[q++] = c[1]; A[q++] = c[2]; A[q++] = ph; A[q++] = w; };
        list.forEach((it, i) => {
          const g = this.ground(it.lat, it.lon), b = this.toLocal(it.lat, it.lon, g), t = this.toLocal(it.lat, it.lon, g + it.h), k = it.k ?? 1;
          const c = sty ? it.color : it.color.map(x => x * (0.45 + 0.55 * k)), ph = sty ? (it.f ?? k) : (i * 0.618) % 1, w = it.w || 7;
          put(b, -1, 0, c, ph, w); put(b, 1, 0, c, ph, w); put(t, 1, 1, c, ph, w); put(b, -1, 0, c, ph, w); put(t, 1, 1, c, ph, w); put(t, -1, 1, c, ph, w);
        });
        this._pil = { data: A, n: list.length * 6, buf: null, sty };
      }
      this.invalidate();
    }
    _drawPillars(mvp) {
      const p = this._pil; if (!p) return;
      const gl = this.gl, P = this.P.pil;
      if (!p.buf) { p.buf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, p.buf); gl.bufferData(gl.ARRAY_BUFFER, p.data, gl.STATIC_DRAW); } else gl.bindBuffer(gl.ARRAY_BUFFER, p.buf);
      gl.useProgram(P.p); gl.uniformMatrix4fv(P.u.u_mvp, false, mvp); gl.uniform2f(P.u.u_vp, this.w, this.h); gl.uniform1f(P.u.u_t, this.time); gl.uniform1f(P.u.u_sty, p.sty || 0);
      const at = (n, k, off) => { gl.enableVertexAttribArray(P.a[n]); gl.vertexAttribPointer(P.a[n], k, gl.FLOAT, false, 40, off); };
      at('a_p', 3, 0); at('a_s', 1, 12); at('a_v', 1, 16); at('a_c', 4, 20); at('a_w', 1, 36);
      gl.enable(gl.BLEND); if (p.sty) gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA); else gl.blendFunc(gl.ONE, gl.ONE); gl.depthMask(false);
      gl.drawArrays(gl.TRIANGLES, 0, p.n);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      for (const n of ['a_p', 'a_s', 'a_v', 'a_c', 'a_w']) gl.disableVertexAttribArray(P.a[n]);
    }
    setTris(key, verts, o = {}) {
      const old = this.tris.get(key); if (old?.buf) this.gl.deleteBuffer(old.buf);
      if (!verts || !verts.length) { this.tris.delete(key); return this.invalidate(); }
      this.tris.set(key, { data: verts instanceof Float32Array ? verts : new Float32Array(verts), n: verts.length / 7, buf: null, alpha: o.alpha ?? 1 });
      this.invalidate();
    }
    /**
     * Leuchtstreifen, die sich selbst bewegen (Wind, Thermik). sim = { max, step(dt, put) -> Anzahl }:
     * step rückt um dt Sekunden vor (0 = stehen lassen) und schreibt jeden Streifen mit
     * put(i, kopf[x,y,z], schwanz[x,y,z], r, g, b, a, breitePx) in Szenen-Koordinaten. Höchstens 16 000 je Schlüssel.
     */
    setStreaks(key, sim) {
      const old = this.streaks.get(key); if (old?.buf) this.gl.deleteBuffer(old.buf);
      if (!sim) { this.streaks.delete(key); return this.invalidate(); }
      if (sim.lines) {
        // Linienmodus: 2 Ecken je Stück (Position + Farbe), vorn Deckkraft a, hinten fast null
        const max = Math.min(200000, sim.max), data = new Float32Array(max * 14);
        const put = (i, h, t, r, g, b, a, tailA) => {
          if (i >= max) return;
          const o = i * 14;
          data[o] = h[0]; data[o + 1] = h[1]; data[o + 2] = h[2]; data[o + 3] = r; data[o + 4] = g; data[o + 5] = b; data[o + 6] = a;
          data[o + 7] = t[0]; data[o + 8] = t[1]; data[o + 9] = t[2]; data[o + 10] = r; data[o + 11] = g; data[o + 12] = b; data[o + 13] = tailA ?? a * 0.12;
        };
        this.streaks.set(key, { sim, max, data, put, buf: null, n: 0, fresh: true, lines: true });
        return this.invalidate();
      }
      const max = Math.min(16000, sim.max), data = new Float32Array(max * 52);
      const put = (i, h, t, r, g, b, a, w) => {
        let o = i * 52;
        for (let k = 0; k < 4; k++) {
          data[o] = h[0]; data[o + 1] = h[1]; data[o + 2] = h[2]; data[o + 3] = t[0]; data[o + 4] = t[1]; data[o + 5] = t[2];
          data[o + 6] = k & 1 ? 1 : -1; data[o + 7] = k < 2 ? 0 : 1; data[o + 8] = w; data[o + 9] = r; data[o + 10] = g; data[o + 11] = b; data[o + 12] = a; o += 13;
        }
      };
      this.streaks.set(key, { sim, max, data, put, buf: null, n: 0, fresh: true });
      this.invalidate();
    }
    /** Vorhang von einer Linie in der Luft bis zum Boden (macht die Flughöhe sichtbar). */
    curtain(pts, color, aTop = 0.26, aBot = 0.03) {
      const c = rgba(color), v = [];
      const P = pts.map(p => [this.toLocal(p[0], p[1], p[2]), this.toLocal(p[0], p[1], Math.min(p[2], this.ground(p[0], p[1])))]);
      for (let i = 0; i < P.length - 1; i++) {
        const [a, a0] = P[i], [b, b0] = P[i + 1];
        v.push(...a, c[0], c[1], c[2], aTop, ...a0, c[0], c[1], c[2], aBot, ...b, c[0], c[1], c[2], aTop, ...b, c[0], c[1], c[2], aTop, ...a0, c[0], c[1], c[2], aBot, ...b0, c[0], c[1], c[2], aBot);
      }
      return v;
    }
    /** Stehende Säule (z.B. Thermik): Zylindermantel von base bis top (m ü. M.), unten durchsichtiger. */
    column(lat, lon, base, top, radius, color, a = 0.42) {
      const c = rgba(color), v = [], n = 14;
      for (let i = 0; i < n; i++) {
        const t0 = i / n * 2 * Math.PI, t1 = (i + 1) / n * 2 * Math.PI, p = this.toLocal(lat, lon, 0);
        const x0 = p[0] + Math.cos(t0) * radius, z0 = p[2] + Math.sin(t0) * radius, x1 = p[0] + Math.cos(t1) * radius, z1 = p[2] + Math.sin(t1) * radius, yb = base * this.ex, yt = top * this.ex;
        v.push(x0, yt, z0, c[0], c[1], c[2], a, x0, yb, z0, c[0], c[1], c[2], a * 0.25, x1, yt, z1, c[0], c[1], c[2], a, x1, yt, z1, c[0], c[1], c[2], a, x0, yb, z0, c[0], c[1], c[2], a * 0.25, x1, yb, z1, c[0], c[1], c[2], a * 0.25);
      }
      return v;
    }

    /* ---- Beschriftungen: HTML über der Zeichenfläche, folgt dem Punkt; hinter dem Berg blass */
    setMarkers(list) {
      if (!this.lab) return;
      this.lab.textContent = '';
      this.markers = (list || []).map(m => {
        const el = document.createElement(m.act ? 'button' : 'div');
        el.className = 'v3d-m ' + (m.cls || ''); el.innerHTML = m.html;
        if (m.act) { el.type = 'button'; el.dataset.act = m.act; if (m.id != null) el.dataset.id = m.id; }
        if (m.title) el.title = m.title;
        this.lab.appendChild(el);
        return { ...m, el, bw: 0, bh: 0, p: this.toLocal(m.lat, m.lon, m.alt == null ? this.ground(m.lat, m.lon) + (m.agl ?? 0) : m.alt) };
      });
      for (const m of this.markers) { m.bw = m.el.offsetWidth; m.bh = m.el.offsetHeight; }
      this._mk = null; this.invalidate();
    }
    moveMarker(id, lat, lon, alt, html) {
      const m = this.markers.find(x => x.id === id); if (!m) return;
      m.p = this.toLocal(lat, lon, alt); if (html != null && html !== m.html) { m.html = html; m.el.innerHTML = html; }
      this.invalidate();
    }
    /** Punkt (Szenen-Koordinaten) auf den Bildschirm: { x, y } in CSS-Pixeln, null wenn hinter der Kamera. */
    project(p) {
      const m = this._mvp; if (!m) return null;
      const w = m[3] * p[0] + m[7] * p[1] + m[11] * p[2] + m[15];
      if (w <= 0.01) return null;
      const x = (m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12]) / w, y = (m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13]) / w;
      return { x: (x * 0.5 + 0.5) * this.w, y: (0.5 - y * 0.5) * this.h, w };
    }
    _occluded(p) {
      const e = this._eye;
      for (let i = 1; i < 20; i++) {
        const f = i / 20, x = e[0] + (p[0] - e[0]) * f, y = e[1] + (p[1] - e[1]) * f, z = e[2] + (p[2] - e[2]) * f;
        if (Math.abs(x) < this.R && Math.abs(z) < this.R && this._meshH(x, z) * this.ex > y + 25) return true;
      }
      return false;
    }
    _avoid() {
      const f = this.o.avoid, now = performance.now();
      if (!f) return [];
      if (!this._ko || now - this._koT > 400) {
        const h = this.host.getBoundingClientRect();
        this._ko = f().map(e => { const q = e && !e.hidden ? e.getBoundingClientRect() : null; return q && q.width ? [q.left - h.left, q.top - h.top, q.right - h.left, q.bottom - h.top] : null; }).filter(Boolean);
        this._koT = now;
      }
      return this._ko;
    }
    _place() {
      const key = this._eye.join() + this.w, moved = key !== this._mk; this._mk = key;
      for (const m of this.markers) {
        const s = this.project(m.p);
        if (m.hide || !s || s.x < -40 || s.y < -40 || s.x > this.w + 40 || s.y > this.h + 40) { if (!m.off) { m.el.style.display = 'none'; m.off = true; } continue; }   // m.hide: von aussen ausgeblendet
        if (m.off) { m.el.style.display = ''; m.off = false; }
        m.el.style.transform = `translate(${s.x.toFixed(1)}px,${s.y.toFixed(1)}px) translate(-50%,${m.center ? '-50%' : '-100%'})`;
        if (moved || m.dirty !== false) { const oc = m.air ? false : this._occluded(m.p); if (oc !== m.oc) { m.oc = oc; m.el.classList.toggle('behind', oc); } m.dirty = false; }
        m.sx = s.x; m.sy = s.y;
      }
      // Gedränge: weiter vorn in der Liste hat Vorrang, spätere Beschriftungen weichen (Klasse «crowd»);
      // unter Anzeigen und Knöpfen über dem Bild (o.avoid) blenden Beschriftungen aus (Klasse «kout»)
      const rects = [], ko = this._avoid(), cut = (r, q) => r[0] < q[2] && r[2] > q[0] && r[1] < q[3] && r[3] > q[1];
      for (const m of this.markers) {
        if (m.off) continue;
        const r = [m.sx - m.bw / 2 - 3, m.center ? m.sy - m.bh / 2 : m.sy - m.bh - 2, m.sx + m.bw / 2 + 3, m.center ? m.sy + m.bh / 2 : m.sy + 2];
        const out = !m.center && ko.some(q => cut([r[0] + 9, r[1] + 8, r[2] - 9, r[3] - 4], q));
        if (out !== !!m.kout) { m.kout = out; m.el.classList.toggle('kout', out); }
        if (out) continue;
        const hit = !!m.yield && rects.some(q => cut(r, q));
        if (hit !== !!m.crowd) { m.crowd = hit; m.el.classList.toggle('crowd', hit); }
        if (!hit) rects.push(r);
      }
    }

    /* ---- Kamera */
    _eyePos() {
      const c = this.cam, a = c.az * D2R, e = c.el * D2R, h = c.dist * Math.cos(e);
      return [c.t[0] - Math.sin(a) * h, c.t[1] + c.dist * Math.sin(e), c.t[2] + Math.cos(a) * h];
    }
    _clampCam() {
      const c = this.cam, R = this.R;
      c.el = clamp(c.el, 5, 88); c.dist = clamp(c.dist, this.welt ? Math.max(150, R * 0.03) : R * 0.1, R * 3.4);   // echte Welt: näher heran (Häuser, Bäume)
      const r = Math.hypot(c.t[0], c.t[2]); if (r > R * 0.85) { c.t[0] *= R * 0.85 / r; c.t[2] *= R * 0.85 / r; }
      // nie unter das Gelände: Kamera notfalls anheben
      for (let i = 0; i < 6; i++) {
        const e = this._eyePos();
        if (Math.abs(e[0]) > this.R || Math.abs(e[2]) > this.R || e[1] > this._meshH(e[0], e[2]) * this.ex + 60) break;
        c.el = Math.min(88, c.el + 4);
      }
    }
    /** Freie Kamera (Pilotensicht): { lat, lon, alt, yaw, pitch, roll } in Grad, yaw wie ein Kompass. null: zurück zur Sicht von aussen. */
    setPov(o) {
      if (!o) { if (this.pov) { this.pov = null; this._mk = null; this.invalidate(); } return; }
      const p = this.pov || (this.pov = { look: [0, 0], held: 0, rel: 0 }), e = this.toLocal(o.lat, o.lon, o.alt);
      // nie im Gelände: gegen das, was gezeichnet ist (echte Welt, sonst das Relief)
      if (Math.abs(e[0]) < this.R && Math.abs(e[2]) < this.R) { const g = this.welt ? this.ground(o.lat, o.lon) : null; e[1] = Math.max(e[1], ((g ?? this._meshH(e[0], e[2])) + (o.agl ?? 8)) * this.ex); }
      p.eye = e; p.yaw = o.yaw || 0; p.pitch = o.pitch ?? -10; p.roll = o.roll || 0; p.fov = o.fov || 0; p.fog = o.fog || 0;
      this.invalidate();
    }
    /** Blickrichtung als Kompasskurs. */
    get heading() { return this.pov ? this.pov.yaw + this.pov.look[0] : this.cam.az; }
    /** Kamera weich an einen Ort fliegen. to: { lat, lon, alt, az, el, dist } (nur Angegebenes ändert sich). */
    flyTo(to, ms = 1200) {
      const c = this.cam, t = to.lat != null ? this.toLocal(to.lat, to.lon, to.alt) : c.t.slice();
      const goal = { t, az: to.az ?? c.az, el: to.el ?? c.el, dist: to.dist ?? c.dist };
      if (ms <= 0) { Object.assign(c, goal); this._fly = null; this._clampCam(); return this.invalidate(); }
      this._fly = { from: { t: c.t.slice(), az: c.az, el: c.el, dist: c.dist }, to: goal, t0: performance.now(), ms };
      this.invalidate();
    }
    _controls() {
      const c = this.canvas, pts = new Map();
      let last = null, moved = 0;
      const stop = () => { this._fly = null; this.orbit = 0; this.onUser?.(); };
      // o.lookFree (Blick vom Start, bildschirmfüllend): rundum und hoch/runter schauen, zwei Finger zoomen; o.look allein lässt die Seite scrollen
      const free = !!this.o.lookFree, spin = !free && (!!this.o.spin || !!this.o.look), held = () => { if (this.pov) { this.pov.held = pts.size; this.pov.rel = performance.now(); } };
      c.style.touchAction = spin ? 'pan-y' : 'none';
      const down = e => { c.setPointerCapture?.(e.pointerId); pts.set(e.pointerId, [e.clientX, e.clientY]); last = null; moved = 0; this._vel = [0, 0]; this._pvel = [0, 0]; this._glide = false; this._pt = performance.now(); stop(); held(); };
      const move = e => {
        if (!pts.has(e.pointerId)) return;
        const prev = pts.get(e.pointerId); pts.set(e.pointerId, [e.clientX, e.clientY]); this._pt = performance.now();
        const cam = this.cam, pv = this.pov;
        if (pv) {
          // Pilotensicht: ziehen heisst umschauen
          const zk = pv.fz || 1;   // eingezoomt: Finger bewegt den Blick entsprechend weniger
          if (pts.size === 1) { const dx = e.clientX - prev[0], dy = e.clientY - prev[1]; moved += Math.abs(dx) + Math.abs(dy); pv.look[0] = free ? ((pv.look[0] - dx * 0.25 * zk) % 360 + 540) % 360 - 180 : clamp(pv.look[0] - dx * 0.25, -160, 160); if (!this.o.look || free) pv.look[1] = clamp(pv.look[1] + dy * 0.2 * zk, -55, 40); }
          else if (pts.size === 2 && free) {
            const [a, b] = [...pts.values()], d = Math.max(20, Math.hypot(a[0] - b[0], a[1] - b[1]));
            if (last) pv.fz = clamp((pv.fz || 1) * last.d / d, 0.35, 1.2);
            last = { d }; moved += 10;
          }
        } else if (spin) {
          const dx = e.clientX - prev[0]; moved += Math.abs(dx) + Math.abs(e.clientY - prev[1]);
          if (pts.size === 1) { cam.az -= dx * 0.45; this._vel = [-dx * 0.45, 0]; }
        } else if (pts.size === 1) {
          // wie auf einer Karte: ein Finger (oder die Maus) verschiebt das Gelände und gleitet nach.
          // Drehen und Neigen: rechte Maustaste oder Shift/Alt/Ctrl beim Ziehen, auf dem Handy zwei Finger.
          const dx = e.clientX - prev[0], dy = e.clientY - prev[1]; moved += Math.abs(dx) + Math.abs(dy);
          if (e.shiftKey || e.altKey || e.ctrlKey || e.buttons === 2) { cam.az -= dx * 0.35; cam.el += dy * 0.28; this._vel = [-dx * 0.35, dy * 0.28]; }
          else { this._pan(dx, dy); this._pvel = [dx, dy]; }
        } else if (pts.size === 2) {
          // zwei Finger: auseinander zoomt, drehen dreht, beide zusammen hoch oder runter neigt
          const [a, b] = [...pts.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]), mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2, ang = Math.atan2(b[1] - a[1], b[0] - a[0]);
          if (last) { cam.dist *= clamp(last.d / Math.max(20, d), 0.8, 1.25); cam.el += (my - last.my) * 0.3; this._pan((mx - last.mx), 0); cam.az -= ((ang - last.ang + 3 * Math.PI) % (2 * Math.PI) - Math.PI) / D2R; }
          last = { d: Math.max(20, d), mx, my, ang };
          this._pvel = [0, 0];
        }
        this._clampCam(); this.invalidate();
      };
      const up = e => { const had = pts.delete(e.pointerId); last = null; held(); if (pts.size || performance.now() - (this._pt || 0) > 80) this._pvel = [0, 0]; else this._glide = true; if (had && e.type === 'pointerup' && pts.size === 0 && moved < 6) this.onTap?.(e); this.invalidate(); };
      c.addEventListener('pointerdown', down); c.addEventListener('pointermove', move); c.addEventListener('pointerup', up); c.addEventListener('pointercancel', up);
      c.addEventListener('contextmenu', e => e.preventDefault());
      if (spin) { c.addEventListener('keydown', e => { const k = { ArrowLeft: 10, ArrowRight: -10 }[e.key]; if (k) { e.preventDefault(); stop(); this.cam.az += k; this.invalidate(); } }); return; }
      // Mausrad zoomt; auf dem Trackpad: zwei Finger seitlich drehen, auf- und zuziehen zoomt
      c.addEventListener('wheel', e => { e.preventDefault(); if (this.pov) { if (free) { this.pov.fz = clamp((this.pov.fz || 1) * Math.exp(clamp(e.deltaY, -120, 120) * 0.0016), 0.35, 1.2); this.pov.rel = performance.now(); this.invalidate(); } return; } stop(); const dy = e.ctrlKey ? e.deltaY * 4 : e.deltaY; this.cam.dist *= Math.exp(clamp(dy, -120, 120) * 0.0016); if (!e.ctrlKey && Math.abs(e.deltaX) > Math.abs(e.deltaY)) this.cam.az -= clamp(e.deltaX, -60, 60) * 0.35; this._clampCam(); this.invalidate(); }, { passive: false });
      c.addEventListener('keydown', e => {
        const k = { ArrowLeft: [8, 0, 1], ArrowRight: [-8, 0, 1], ArrowUp: [0, 5, 1], ArrowDown: [0, -5, 1], '+': [0, 0, 0.85], '=': [0, 0, 0.85], '-': [0, 0, 1.18] }[e.key];
        if (!k) return;
        if (this.pov) { e.preventDefault(); const pv = this.pov; pv.look[0] = clamp(pv.look[0] - k[0] * 1.5, -160, 160); pv.look[1] = clamp(pv.look[1] + k[1] * 1.5, -55, 40); pv.rel = performance.now(); return this.invalidate(); }
        e.preventDefault(); stop(); this.cam.az += k[0]; this.cam.el += k[1]; this.cam.dist *= k[2]; this._clampCam(); this.invalidate();
      });
    }
    _pan(dx, dy) {
      const c = this.cam, a = c.az * D2R, k = c.dist / this.h * 1.1, ky = k / Math.max(0.35, Math.sin(c.el * D2R));
      c.t[0] += (-Math.cos(a) * dx * k) + (-Math.sin(a) * -dy * ky);
      c.t[2] += (-Math.sin(a) * dx * k) + (Math.cos(a) * -dy * ky);
      const g = this.toGeo(c.t[0], c.t[2]); c.t[1] += (this.ground(g[0], g[1]) * this.ex - c.t[1]) * 0.25;
    }
    get flying() { return !!this._fly; }
    zoom(f) { this._fly = null; this.flyTo({ dist: clamp(this.cam.dist * f, this.R * 0.1, this.R * 3.4) }, 260); }

    /* ---- Zeichnen */
    invalidate() { if (!this._raf && !this._dead && !this._gone && !this.o.manual && !this.sleep) this._raf = requestAnimationFrame(t => this._loop(t)); }
    _loop(ts) {
      this._raf = 0;
      if (this._dead || this._gone || this.sleep) { this._last = 0; return; }
      // Bildrate begrenzen: zu früh für das nächste Bild -> nur wieder anmelden
      if (this.o.fps && this._last && ts - this._last < 1000 / this.o.fps - 3) { this.invalidate(); return; }
      const dt = Math.min(80, ts - (this._last || ts)); this._last = ts;
      this._twt = (this._twt || 0) + dt / 1000;
      let busy = false; const c = this.cam;
      if (this._fly) {
        const f = this._fly, k = ease(clamp((performance.now() - f.t0) / f.ms, 0, 1));
        for (let i = 0; i < 3; i++) c.t[i] = f.from.t[i] + (f.to.t[i] - f.from.t[i]) * k;
        c.az = lerpDeg(f.from.az, f.to.az, k); c.el = f.from.el + (f.to.el - f.from.el) * k; c.dist = f.from.dist * Math.pow(f.to.dist / f.from.dist, k);
        if (k >= 1) this._fly = null; else busy = true;
      } else if (Math.abs(this._vel[0]) + Math.abs(this._vel[1]) > 0.02) {
        c.az += this._vel[0]; c.el += this._vel[1]; this._vel[0] *= 0.92; this._vel[1] *= 0.86; this._clampCam(); busy = true;
      }
      const pvv = this._pvel;
      if (this._glide && pvv && !this._fly && Math.abs(pvv[0]) + Math.abs(pvv[1]) > 0.3) {
        // Verschieben gleitet nach dem Loslassen weich aus
        const k = Math.min(2, dt / 16); this._pan(pvv[0] * k, pvv[1] * k); pvv[0] *= Math.pow(0.9, k); pvv[1] *= Math.pow(0.9, k); this._clampCam(); busy = true;
      } else this._glide = false;
      if (this.orbit) { c.az += this.orbit * dt / 1000; busy = true; }
      const pv = this.pov;
      if (pv && !pv.held && (pv.look[0] || pv.look[1])) {
        if (performance.now() - pv.rel > (this.o.lookHold || 900)) { const k = Math.pow(this.o.lookHold ? 0.95 : 0.9, dt / 16); pv.look[0] *= k; pv.look[1] *= k; if (Math.abs(pv.look[0]) + Math.abs(pv.look[1]) < 0.15) pv.look = [0, 0]; }
        busy = true;
      }
      const o = this._ov;
      if (o.mix < 1) { o.mix = clamp((performance.now() - o.t0) / o.ms, 0, 1); busy = busy || o.mix < 1; }
      const d = this._drape;
      if (d.ok && d.a < 1) { d.a = clamp((performance.now() - d.t0) / 700, 0, 1); busy = true; }
      if (this._cloudStep()) busy = true;
      if (this.onFrame && this.onFrame(ts, dt)) busy = true;
      if (this.flowing || (this._cabMove && this.welt)) { this.time += dt / 1000; busy = true; }   // Kabinen fahren auch ohne Wind-Teilchen
      if (Math.abs(this.glow - this._glow) > 0.002) { this._glow += (this.glow - this._glow) * Math.min(1, dt / 260); busy = true; } else this._glow = this.glow;
      if (this.streaks.size && !this.still) { this._sdt = dt / 1000; busy = true; }
      this._wtBusy = false;
      this._draw();
      if (this._wtBusy) busy = true;
      if (busy) this.invalidate(); else this._last = 0;
    }
    _size() {
      const cv = this.canvas, o = this.o;
      const w = o.size ? o.size[0] : Math.max(2, this.host.clientWidth), h = o.size ? o.size[1] : Math.max(2, this.host.clientHeight);
      const dpr = o.size ? 1 : Math.min(2, window.devicePixelRatio || 1), pw = Math.round(w * dpr), ph = Math.round(h * dpr);
      if (cv.width !== pw || cv.height !== ph) { cv.width = pw; cv.height = ph; }
      this.w = w; this.h = h;
    }
    _draw() {
      const gl = this.gl;
      if (!this.V || gl.isContextLost()) return;
      this._size();
      const cv = this.canvas, c = this.cam, pv = this.pov;
      let eye, at = c.t, near, far, fov = this.o.fov || 38, fogA = c.dist * 1.1;
      if (pv) {
        const yw = (pv.yaw + pv.look[0]) * D2R, pt = clamp(pv.pitch + pv.look[1], -80, 60) * D2R;
        eye = pv.eye; at = [eye[0] + Math.sin(yw) * Math.cos(pt), eye[1] + Math.sin(pt), eye[2] - Math.cos(yw) * Math.cos(pt)];
        near = 6; far = this.R * 6; fov = (pv.fov || 62) * (pv.fz || 1); fogA = pv.fog || this.R * 0.8;
      } else { eye = this._eyePos(); near = Math.max(this.welt ? 8 : 20, c.dist * 0.04); far = c.dist + this.R * 5; }
      if (this.welt) far = Math.max(far, this.W.reach * 1.05);
      this._eye = eye;
      const mvp = this._mvp = mul(persp(fov * D2R, cv.width / cv.height, near, far), look(eye, at, pv ? pv.roll * D2R : 0));
      // Pilotensicht: Kacheln für einen etwas weiteren Blick wählen, damit beim sachten Schwenken am Rand nichts nachlädt
      this._selMvp = this.o.look ? mul(persp((fov + 16) * D2R, cv.width / cv.height, near, far), look(eye, at, pv ? pv.roll * D2R : 0)) : mvp;
      gl.viewport(0, 0, cv.width, cv.height);
      gl.clear(gl.DEPTH_BUFFER_BIT | gl.COLOR_BUFFER_BIT);
      // o.twilight (Himmelsbild): die Dämmerung bleibt länger hell, wie in echt (bis etwa 7° unter dem Horizont)
      const e = this.sun.elev, tw = !!this.o.twilight, day = tw ? clamp((e + 7) / 17, 0, 1) ** 1.3 : clamp(e / 12, 0, 1), low = clamp(e / 30, 0, 1);
      // o.look (Himmelsbild, Blick vom Start): echter Nachthimmel, fast schwarz, zum Horizont ein Hauch Licht aus den Tälern
      const lk = !!this.o.look, night = lk ? [0.011, 0.018, 0.038] : [0.07, 0.10, 0.17], nightB = lk ? [0.034, 0.046, 0.078] : night.map(v => v * 1.6), bg = this.o.bg;
      const top = bg ? bg.slice() : this.sky.top.map((v, i) => night[i] + (v - night[i]) * day), bot = bg ? bg.slice() : this.sky.bot.map((v, i) => nightB[i] + (v - nightB[i]) * day);
      if (!bg && e > -4 && e < 12) { const w = 1 - Math.abs(e - 3) / 9; bot[0] += 0.12 * Math.max(0, w); bot[1] += 0.035 * Math.max(0, w); }
      // Blaue Stunde (Pilotensicht): nach Sonnenuntergang bleibt der Himmel tiefblau, bis die Sonne gut 10° unter dem Horizont ist
      if (lk && !bg && e < 0 && e > -14) { const b = smooth01((e + 14) / 9) * (1 - day); for (let i = 0; i < 3; i++) { top[i] += [0.024, 0.05, 0.13][i] * b; bot[i] += [0.05, 0.07, 0.15][i] * b; } }
      // Mond (Pilotensicht): am Tag eine blasse Scheibe, nachts Licht für Himmel, Berge und Wolken. nk: wie sehr es dafür Nacht ist
      const mo = lk && !bg ? this._moonNow() : null, nk = smooth01((-e - 2) / 6), ML = this._ml = mo ? mo.light * nk : 0;
      if (ML > 0) for (let i = 0; i < 3; i++) { top[i] += [0.03, 0.055, 0.12][i] * ML; bot[i] += [0.05, 0.07, 0.13][i] * ML; }
      const gk = this._glow, tk = gk * (this.dusk ?? 1);   // tk: wie stark Himmel und Gelände abgedunkelt werden (hell 0.3, Nacht-Look 1)
      if (tk > 0) { const gt = [0.03, 0.016, 0.11], gb = [0.09, 0.05, 0.22]; for (let i = 0; i < 3; i++) { top[i] += (gt[i] - top[i]) * tk; bot[i] += (gb[i] - bot[i]) * tk; } }
      // Himmel
      let P = this.P.sky; gl.useProgram(P.p); gl.disable(gl.DEPTH_TEST); gl.disable(gl.BLEND);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.B.sky); gl.enableVertexAttribArray(P.a.a_p); gl.vertexAttribPointer(P.a.a_p, 2, gl.FLOAT, false, 0, 0);
      { const es = e * D2R, as = this.sun.az * D2R, wl = lk ? 9 : 6, warm = clamp((14 - e) / 12, 0, 1) * clamp((e + wl) / wl, 0, 1);   // Pilotensicht: das Abendrot hält länger
        this._skyU = { d: [Math.sin(as) * Math.cos(es), Math.sin(es), -Math.cos(as) * Math.cos(es)], warm: warm * (1 - tk), sg: clamp((e + 2) / 4, 0, 1) * (1 - tk) * (bg ? 0 : 1) };
        gl.uniformMatrix4fv(P.u.u_ivp, false, inv4(mvp)); gl.uniform1f(P.u.u_flat, bg ? 1 : 0); gl.uniform1f(P.u.u_bloom, this.o.look ? 1 : 0); this._skyUni(P, top, bot);
        const mw = bg ? 0 : this._milkyK();
        gl.uniform1f(P.u.u_mw, mw);
        if (mw > 0) { gl.uniformMatrix3fv(P.u.u_gal, false, this._galM); gl.activeTexture(gl.TEXTURE3); gl.bindTexture(gl.TEXTURE_2D, this.X.noise); gl.uniform1i(P.u.u_mwN, 3); }
        this._moonUni(P, mo, nk); }
      gl.uniform3fv(P.u.u_top, top); gl.uniform3fv(P.u.u_bot, bot); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4); this._skyTop = top; gl.disableVertexAttribArray(P.a.a_p);
      this._drawStars(mvp);
      // Gelände
      const WT = this.welt;
      if (WT && this._wt) { const L = this._light(), es = Math.max(L.elev, 0.5) * D2R, as = L.az * D2R; this._weltShadow([Math.sin(as) * Math.cos(es), Math.sin(es), -Math.cos(as) * Math.cos(es)], eye); }
      P = WT ? this.P.wt : this.P.ter; gl.useProgram(P.p); gl.enable(gl.DEPTH_TEST); gl.depthMask(true); gl.depthFunc(gl.LEQUAL);
      gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      if (!WT) {
        gl.bindBuffer(gl.ARRAY_BUFFER, this.B.ter);
        const st = 48, att = (loc, n, off) => { if (loc >= 0) { gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, n, gl.FLOAT, false, st, off); } };
        att(P.a.a_pos, 3, 0); att(P.a.a_n, 3, 12); att(P.a.a_uv, 2, 24); att(P.a.a_duv, 2, 32); att(P.a.a_w, 1, 40); att(P.a.a_cv, 1, 44);
        gl.bindBuffer(gl.ARRAY_BUFFER, this.B.sh); gl.enableVertexAttribArray(P.a.a_sh); gl.vertexAttribPointer(P.a.a_sh, 1, gl.FLOAT, false, 0, 0);
      }
      const er = Math.max(e, 0) * D2R, sa = this.sun.az * D2R, moonLit = ML > 0.003 && e < -1.5;
      const sv = moonLit ? mo.lightD : [Math.sin(sa) * Math.cos(er), Math.sin(er) * 1.0, -Math.cos(sa) * Math.cos(er)];
      this._lightD = moonLit ? mo.lightD : this._skyU?.d;
      const warm = 1 - low;
      gl.uniformMatrix4fv(P.u.u_mvp, false, mvp);
      gl.uniform3fv(P.u.u_sun, sv);
      // echte Welt: tiefe Sonne kräftiger und wärmer (Abendlicht), Umgebungslicht kühler und schwächer
      const wk = clamp(1 - e / 22, 0, 1) ** 1.6, sk = clamp((e + 1.5) / 4, 0, 1), dA = tw ? clamp((e + 7) / 21, 0, 1) : clamp(e / 14, 0, 1);   // Alpenglühen: auch knapp über dem Horizont noch kräftiges, rosiges Licht auf den Gipfeln
      const SC = moonLit ? [0.5 * ML, 0.55 * ML, 0.68 * ML] : WT ? [(1.0 + 0.14 * wk) * sk, (0.93 - 0.40 * wk) * sk, (0.84 - 0.50 * wk) * sk] : [(0.78 + 0.16 * warm) * day, (0.74 - 0.06 * warm) * day, (0.66 - 0.2 * warm) * day];
      const AM = WT ? [0.17 + 0.35 * dA, 0.2 + 0.35 * dA, 0.29 + 0.31 * dA] : [0.24 + 0.30 * day, 0.27 + 0.30 * day, 0.34 + 0.28 * day];
      if (lk && !bg) { const k = smooth01((-e - 3) / 7), an = [0.092 + 0.07 * ML, 0.108 + 0.08 * ML, 0.165 + 0.1 * ML]; for (let i = 0; i < 3; i++) AM[i] += (an[i] - AM[i]) * k; }   // Nacht: Berge dunkel, Schnee schimmert (so hell, wie es dunkelgewöhnte Augen sehen)
      gl.uniform3fv(P.u.u_sunCol, SC); gl.uniform3fv(P.u.u_amb, AM);
      gl.uniform3fv(P.u.u_eye, eye); gl.uniform3fv(P.u.u_fog, bot); gl.uniform2f(P.u.u_c, 0, 0);
      gl.uniform3f(P.u.u_f, this.R, fogA, fogA + this.R * 2.6);
      // Wolken: Stand für dieses Bild, Verschiebung mit dem Wind (zur Anschauung beschleunigt)
      const cl = this._cl, cc = cl?.cur && cl.cur.an > 0.004 && this.cloudsOn !== false ? cl.cur : null;
      let flow = false;
      if (cc) {
        if (cl.dirty || cl.R !== this.R) { this._cloudUpload(); cl.R = this.R; }
        cl.sc = clamp(this.R * 1.3, 6000, 36000);
        const dtc = this.time - (cl.time ?? this.time); cl.time = this.time;
        cl.off[0] -= cl.wind[0] / 3.6 * dtc * 14 / cl.sc; cl.off[1] += cl.wind[1] / 3.6 * dtc * 14 / cl.sc;
        if (this.o.look) { const pd = cl.pd || (cl.pd = [0, 0]); pd[0] += cl.wind[0] / 3.6 * dtc * 7 * this.ex; pd[1] -= cl.wind[1] / 3.6 * dtc * 7; }   // Ballen ziehen etwas schneller als echt (wie im Zeitraffer)
        if (!this.still && Math.hypot(cl.wind[0], cl.wind[1]) > 0.5) flow = true;
        const sh = e > 2 ? 1 / Math.max(Math.tan(e * D2R), 0.35) : 0;
        gl.uniform4f(P.u.u_cl, e > 2 ? cc.an * cc.deckA : 0, cl.mean * this.ex, cl.sc, cc.fogA * cc.an > 0.5 ? cc.fogTop * this.ex : 0);
        gl.uniform4fv(P.u.u_cv, cl.cv); gl.uniform2fv(P.u.u_coff, cl.off); gl.uniform2f(P.u.u_sunH, Math.sin(sa) * sh, -Math.cos(sa) * sh);
      } else gl.uniform4f(P.u.u_cl, 0, 0, 1, 0);
      gl.activeTexture(gl.TEXTURE3); gl.bindTexture(gl.TEXTURE_2D, this.X.noise); gl.uniform1i(P.u.u_noise, 3);
      gl.activeTexture(gl.TEXTURE4); gl.bindTexture(gl.TEXTURE_2D, this.X.cov); gl.uniform1i(P.u.u_cov, 4);
      gl.uniform1f(P.u.u_glow, tk); gl.uniform1f(P.u.u_ex, this.ex); gl.uniform1f(P.u.u_ovMix, this._ov.mix); gl.uniform1f(P.u.u_ovA, this.ovA ?? 1); gl.uniform1f(P.u.u_drape, WT ? (this.drapeOn === false ? 0 : 1) : this._drape.a * (this.drapeOn === false ? 0 : 1));
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.X.ov0); gl.uniform1i(P.u.u_ov0, 0);
      gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, this.X.ov1); gl.uniform1i(P.u.u_ov1, 1);
      gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, this.X.dr); gl.uniform1i(P.u.u_dr, 2);
      if (WT) { this._weltDraw(P, mvp, eye, fov); this._weltExtras(mvp, eye, { sv, sc: SC, amb: AM, fog: bot, tk }); gl.useProgram(P.p); }
      else { gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.B.idx); gl.drawElements(gl.TRIANGLES, this.I.length, this.I instanceof Uint32Array ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT, 0); }
      this._bloomOn = this.streaks.size > 0 && gk > 0.3 && !this.calm && this.bloom !== false && this._bloomPrep();
      if (this._bloomOn) {
        // nur die Tiefe des Geländes in den Bloom-Puffer, damit Teilchen hinter Bergen dort nicht leuchten
        const b = this._bl; gl.bindFramebuffer(gl.FRAMEBUFFER, b.f0); gl.viewport(0, 0, b.w, b.h);
        gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT); gl.colorMask(false, false, false, false);
        if (WT) this._weltDraw(P, mvp, eye, fov, true);
        else gl.drawElements(gl.TRIANGLES, this.I.length, this.I instanceof Uint32Array ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT, 0);
        gl.colorMask(true, true, true, true); gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, cv.width, cv.height);
      }
      for (const k in P.a) if (P.a[k] >= 0) gl.disableVertexAttribArray(P.a[k]);
      // Flächen (durchsichtig, schreiben keine Tiefe)
      gl.depthMask(false);
      if (cc) {
        // Wolken und Nebelmeer: je einige Schalen übereinander, die fernere Schicht zuerst, Berge ragen heraus
        P = this.P.cld; gl.useProgram(P.p); gl.uniformMatrix4fv(P.u.u_mvp, false, mvp);
        gl.activeTexture(gl.TEXTURE3); gl.bindTexture(gl.TEXTURE_2D, this.X.noise); gl.uniform1i(P.u.u_noise, 3);
        gl.activeTexture(gl.TEXTURE4); gl.bindTexture(gl.TEXTURE_2D, this.X.cov); gl.uniform1i(P.u.u_cov, 4);
        gl.uniform4fv(P.u.u_cv, cl.cv); gl.uniform2fv(P.u.u_off, cl.off); gl.uniform1f(P.u.u_R, this.R); gl.uniform1f(P.u.u_sc, cl.sc);
        gl.uniform3fv(P.u.u_eye, eye); gl.uniform3fv(P.u.u_fogc, bot); gl.uniform1f(P.u.u_hzk, this.o.look ? (this.vis || 42000) * 0.45 : 0); gl.uniform3fv(P.u.u_sunD, this._skyU?.d || [0, 1, 0]);
        const amb = [0.24 + 0.30 * day, 0.27 + 0.30 * day, 0.34 + 0.28 * day], sun = [(0.78 + 0.16 * warm) * day, (0.74 - 0.06 * warm) * day, (0.66 - 0.2 * warm) * day];
        if (lk && !bg) { const k = smooth01((-e - 1) / 6); for (let i = 0; i < 3; i++) { amb[i] += (AM[i] - amb[i]) * k; sun[i] += (SC[i] - sun[i]) * k; } }   // Nebelmeer nachts dunkel, im Mondlicht silbern
        gl.uniform3f(P.u.u_lit, Math.min(1, amb[0] * 0.78 + sun[0] * 0.75), Math.min(1, amb[1] * 0.78 + sun[1] * 0.75), Math.min(1, amb[2] * 0.78 + sun[2] * 0.75));
        gl.uniform3f(P.u.u_dim, amb[0] * 1.02 + 0.06 * day, amb[1] * 1.02 + 0.07 * day, amb[2] * 1.02 + 0.09 * day);
        if (tk > 0.5) { gl.uniform3f(P.u.u_lit, 0.42 - 0.1 * tk, 0.40 - 0.08 * tk, 0.62); gl.uniform3f(P.u.u_dim, 0.10, 0.08, 0.24); }
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.B.cldI); gl.enableVertexAttribArray(P.a.a_pos);
        const thick = clamp(this.R * 0.045, 220, 900) * this.ex, fogT = 90 * this.ex;
        const layers = [];
        // echte Wolken (ICON-CH1): jede Schale folgt der Dicke der Wolke am Ort (a_pos.w), dicke Wolken bekommen mehr Schalen
        if (cc.deckA > 0.01 && !this.o.look) layers.push(cc.real ? { y: cl.mean * this.ex, n: clamp(Math.round((cl.tmax || 0) / 160), 6, 12), buf: this.B.cld, fog: 0, a: cc.an * cc.deckA, lift: k => k * 40 * this.ex, real: 1 }
          : { y: cl.mean * this.ex, n: 6, buf: this.B.cld, fog: 0, a: cc.an * cc.deckA, lift: k => k * thick, real: 0 });
        if (cc.fogA > 0.01) layers.push({ y: cc.fogTop * this.ex, n: 4, buf: this.B.cldF, fog: 1, a: cc.an * cc.fogA, lift: k => cc.fogTop * this.ex - (1 - k) * fogT });
        layers.sort((p, q2) => Math.abs(q2.y - eye[1]) - Math.abs(p.y - eye[1]));
        for (const L of layers) {
          gl.bindBuffer(gl.ARRAY_BUFFER, L.buf); gl.vertexAttribPointer(P.a.a_pos, 4, gl.FLOAT, false, 16, 0);
          gl.uniform1f(P.u.u_fog, L.fog); gl.uniform1f(P.u.u_a, L.a);
          const up = eye[1] > L.y;
          for (let i = 0; i < L.n; i++) { const k = (up ? i : L.n - 1 - i) / (L.n - 1); gl.uniform1f(P.u.u_k, k); gl.uniform1f(P.u.u_kv, k); gl.uniform1f(P.u.u_lift, L.lift(k)); gl.drawElements(gl.TRIANGLES, cl.nI, gl.UNSIGNED_SHORT, 0); }
        }
        gl.disableVertexAttribArray(P.a.a_pos);
        if (this.o.look && cc.deckA > 0.01) {
          // Licht der Ballen: Sonnenfarbe wie auf dem Gelände (Abendrot auf den Wolken), Schattenseite kühl
          const lit = [0, 1, 2].map(i => Math.min(1.05, AM[i] * 0.72 + SC[i] * 0.78)), dim = [0, 1, 2].map(i => AM[i] * 0.95 + [0.05, 0.06, 0.09][i] * day);
          this._drawPuffs(mvp, eye, at, { lit, dim, bot, a: cc.an * cc.deckA });
        }
      }
      if (this.tris.size) {
        P = this.P.flat; gl.useProgram(P.p); gl.uniformMatrix4fv(P.u.u_mvp, false, mvp);
        gl.enableVertexAttribArray(P.a.a_pos); gl.enableVertexAttribArray(P.a.a_col);
        for (const t of this.tris.values()) {
          if (!t.buf) { t.buf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, t.buf); gl.bufferData(gl.ARRAY_BUFFER, t.data, gl.STATIC_DRAW); } else gl.bindBuffer(gl.ARRAY_BUFFER, t.buf);
          gl.vertexAttribPointer(P.a.a_pos, 3, gl.FLOAT, false, 28, 0); gl.vertexAttribPointer(P.a.a_col, 4, gl.FLOAT, false, 28, 12);
          gl.uniform1f(P.u.u_alpha, t.alpha); gl.drawArrays(gl.TRIANGLES, 0, t.n);
        }
        gl.disableVertexAttribArray(P.a.a_pos); gl.disableVertexAttribArray(P.a.a_col);
      }
      // Linien
      if (this.lines.size) {
        P = this.P.line; gl.useProgram(P.p); gl.uniformMatrix4fv(P.u.u_mvp, false, mvp); gl.uniform2f(P.u.u_vp, this.w, this.h); gl.uniform1f(P.u.u_time, this.time);
        const A = P.a, on = ['a_p', 'a_q', 'a_m', 'a_col', 'a_sp'].filter(k => A[k] >= 0);
        for (const k of on) gl.enableVertexAttribArray(A[k]);
        for (const l of this.lines.values()) {
          if (!l.buf) { l.buf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, l.buf); gl.bufferData(gl.ARRAY_BUFFER, l.data, gl.STATIC_DRAW); } else gl.bindBuffer(gl.ARRAY_BUFFER, l.buf);
          gl.vertexAttribPointer(A.a_p, 3, gl.FLOAT, false, 56, 0); gl.vertexAttribPointer(A.a_q, 3, gl.FLOAT, false, 56, 12); gl.vertexAttribPointer(A.a_m, 3, gl.FLOAT, false, 56, 24); gl.vertexAttribPointer(A.a_col, 4, gl.FLOAT, false, 56, 36);
          if (A.a_sp >= 0) gl.vertexAttribPointer(A.a_sp, 1, gl.FLOAT, false, 56, 52);
          const fl = l.flow && !this.still ? l.flow : 0;
          gl.uniform1f(P.u.u_flow, fl); gl.uniform1f(P.u.u_dash, l.dash); gl.uniform1f(P.u.u_bias, l.bias); gl.uniform2f(P.u.u_fade, l.fade ? l.fade[0] : 0, l.fade ? l.fade[1] : 0);
          if (fl) flow = true;
          if (l.xray) { gl.disable(gl.DEPTH_TEST); gl.uniform1f(P.u.u_alpha, l.alpha * 0.22); gl.drawArrays(gl.TRIANGLES, 0, l.n); gl.enable(gl.DEPTH_TEST); }
          gl.uniform1f(P.u.u_alpha, l.alpha); gl.drawArrays(gl.TRIANGLES, 0, l.n);
        }
        for (const k of on) gl.disableVertexAttribArray(A[k]);
      }
      if (this.streaks.size) this._drawStreaks(mvp);
      this._drawPillars(mvp);
      gl.depthMask(true);
      this.flowing = flow || (!!this._pil && !this.still);
      if (this.lab) this._place();
      if (this.nm) this._names();
      this.onDraw?.();
    }
    /** Leuchtstreifen: vorrücken, hochladen und zweimal zeichnen (weicher Schein, dann heller Kern). Im Glow-Look addiert sich das Licht. */
    _drawStreaks(mvp) {
      const gl = this.gl, P = this.P.str, sdt = this._sdt; this._sdt = 0;
      let need = 0;
      for (const st of this.streaks.values()) {
        if (sdt > 0 || st.fresh) { st.n = Math.min(st.max, st.sim.step(st.fresh ? 0 : Math.min(sdt, 0.08), st.put) | 0); st.dirty = true; st.fresh = false; }
        if (!st.lines) need = Math.max(need, st.n);
      }
      if (!need) { this._drawLines(mvp, this._glow * (this.dusk ?? 1)); if (this._bloomOn) this._bloomRun(); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA); return; }
      if (!this._strIdx || this._strIdx.n < need) {
        const n = Math.max(need, 4096), I = new Uint16Array(n * 6);
        for (let i = 0; i < n; i++) { const v = i * 4, o = i * 6; I[o] = v; I[o + 1] = v + 1; I[o + 2] = v + 2; I[o + 3] = v + 1; I[o + 4] = v + 3; I[o + 5] = v + 2; }
        if (this._strIdx) gl.deleteBuffer(this._strIdx.buf);
        this._strIdx = { n, buf: gl.createBuffer() }; gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this._strIdx.buf); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, I, gl.STATIC_DRAW);
      }
      gl.useProgram(P.p); gl.uniformMatrix4fv(P.u.u_mvp, false, mvp); gl.uniform2f(P.u.u_vp, this.w, this.h);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this._strIdx.buf);
      const A = P.a, on = ['a_h', 'a_t', 'a_m', 'a_c'].filter(k => A[k] >= 0), gk = this._glow, calm = !!this.calm;
      for (const k of on) gl.enableVertexAttribArray(A[k]);
      for (const st of this.streaks.values()) {
        if (!st.n || st.lines) continue;
        if (!st.buf) { st.buf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, st.buf); gl.bufferData(gl.ARRAY_BUFFER, st.data, gl.DYNAMIC_DRAW); st.dirty = false; }
        else { gl.bindBuffer(gl.ARRAY_BUFFER, st.buf); if (st.dirty) { gl.bufferSubData(gl.ARRAY_BUFFER, 0, st.data.subarray(0, st.n * 52)); st.dirty = false; } }
        gl.vertexAttribPointer(A.a_h, 3, gl.FLOAT, false, 52, 0); gl.vertexAttribPointer(A.a_t, 3, gl.FLOAT, false, 52, 12);
        gl.vertexAttribPointer(A.a_m, 3, gl.FLOAT, false, 52, 24); gl.vertexAttribPointer(A.a_c, 4, gl.FLOAT, false, 52, 36);
        // Schein: im Glow-Look farbig und addiert, bei Tag ein dunkler Saum (lesbar auf hellem Gelände)
        if (!calm) {
          if (gk > 0.5) { gl.blendFunc(gl.ONE, gl.ONE); gl.uniform1f(P.u.u_core, 0); gl.uniform1f(P.u.u_a, 0.12 * gk); }
          else { gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); gl.uniform1f(P.u.u_core, -1); gl.uniform3f(P.u.u_tint, 0.02, 0.03, 0.08); gl.uniform1f(P.u.u_a, 0.2 * (1 - gk)); }
          gl.uniform1f(P.u.u_wk, 3.4); gl.drawElements(gl.TRIANGLES, st.n * 6, gl.UNSIGNED_SHORT, 0);
        }
        gl.blendFunc(gl.ONE, gk > 0.5 ? gl.ONE : gl.ONE_MINUS_SRC_ALPHA); gl.uniform1f(P.u.u_core, 1); gl.uniform1f(P.u.u_a, gk > 0.5 ? 1 : 0.95); gl.uniform1f(P.u.u_wk, 1);
        gl.drawElements(gl.TRIANGLES, st.n * 6, gl.UNSIGNED_SHORT, 0);
        if (this._bloomOn) {
          // dieselben Teilchen etwas breiter in den Bloom-Puffer (Tiefe vom Gelände)
          const b = this._bl; gl.bindFramebuffer(gl.FRAMEBUFFER, b.f0); gl.viewport(0, 0, b.w, b.h);
          gl.blendFunc(gl.ONE, gl.ONE); gl.uniform2f(P.u.u_vp, b.w, b.h); gl.uniform1f(P.u.u_a, 0.55); gl.uniform1f(P.u.u_wk, 1.2);
          gl.drawElements(gl.TRIANGLES, st.n * 6, gl.UNSIGNED_SHORT, 0);
          gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, this.canvas.width, this.canvas.height); gl.uniform2f(P.u.u_vp, this.w, this.h);
        }
      }
      for (const k of on) gl.disableVertexAttribArray(A[k]);
      this._drawLines(mvp, gk * (this.dusk ?? 1));
      if (this._bloomOn) this._bloomRun();
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    }
    /** Lichtfäden: additiv im Glow-Look (Licht summiert sich wie im Tunnel-Vorbild), bei Tag normal gemischt; dazu in den Bloom-Puffer. */
    _drawLines(mvp, gk) {
      const gl = this.gl, P = this.P.fl;
      let any = false; for (const st of this.streaks.values()) if (st.lines && st.n) any = true;
      // Himmelsbild: die Windfäden werden mit dem Tageslicht leiser und sind nachts weg (sonst leuchten sie wie Lichter übers Land)
      const lit = this.o.look ? clamp((this.sun.elev + 5) / 8, 0, 1) : 1;
      if (!any || lit < 0.02) return;
      gl.useProgram(P.p); gl.uniformMatrix4fv(P.u.u_mvp, false, mvp);
      gl.enableVertexAttribArray(P.a.a_p); gl.enableVertexAttribArray(P.a.a_c);
      for (const st of this.streaks.values()) {
        if (!st.lines || !st.n) continue;
        if (!st.buf) { st.buf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, st.buf); gl.bufferData(gl.ARRAY_BUFFER, st.data, gl.DYNAMIC_DRAW); st.dirty = false; }
        else { gl.bindBuffer(gl.ARRAY_BUFFER, st.buf); if (st.dirty) { gl.bufferSubData(gl.ARRAY_BUFFER, 0, st.data.subarray(0, st.n * 14)); st.dirty = false; } }
        const dots = !!st.sim?.dots, Q = dots ? this.P.dot : P, mode = dots ? gl.POINTS : gl.LINES;
        if (dots) { gl.useProgram(Q.p); gl.uniformMatrix4fv(Q.u.u_mvp, false, mvp); gl.uniform1f(Q.u.u_ps, 1.9 * this.canvas.width / Math.max(1, this.w)); gl.uniform1f(Q.u.u_core, this.o.look ? 0 : 0.35); gl.enableVertexAttribArray(Q.a.a_p); gl.enableVertexAttribArray(Q.a.a_c); }
        gl.vertexAttribPointer(Q.a.a_p, 3, gl.FLOAT, false, 28, 0); gl.vertexAttribPointer(Q.a.a_c, 4, gl.FLOAT, false, 28, 12);
        gl.blendFunc(gl.ONE, gk > 0.75 ? gl.ONE : gl.ONE_MINUS_SRC_ALPHA); gl.uniform1f(Q.u.u_a, lit);   // heller Look: deckend statt additiv, sonst verschwinden die Fäden auf Schnee
        gl.drawArrays(mode, 0, st.n * 2);
        if (this._bloomOn) {
          const b = this._bl; gl.bindFramebuffer(gl.FRAMEBUFFER, b.f0); gl.viewport(0, 0, b.w, b.h);
          gl.blendFunc(gl.ONE, gl.ONE); gl.uniform1f(Q.u.u_a, 0.9 * lit); gl.drawArrays(mode, 0, st.n * 2);
          gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, this.canvas.width, this.canvas.height);
        }
        if (dots) { gl.useProgram(P.p); gl.uniformMatrix4fv(P.u.u_mvp, false, mvp); }
      }
      gl.disableVertexAttribArray(P.a.a_p); gl.disableVertexAttribArray(P.a.a_c);
    }
    _bloomPrep() {
      const gl = this.gl, w = Math.max(2, this.canvas.width >> 1), h = Math.max(2, this.canvas.height >> 1);
      if (this._bl?.w === w && this._bl.h === h) return true;
      if (this._bl === false) return false;
      try {
        const tex = (tw, th) => { const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, tw, th, 0, gl.RGBA, gl.UNSIGNED_BYTE, null); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE); return t; };
        const fb = t => { const f = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, f); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0); return f; };
        this._bloomFree();
        const qw = Math.max(2, w >> 1), qh = Math.max(2, h >> 1), b = { w, h, qw, qh };
        b.t0 = tex(w, h); b.f0 = fb(b.t0);
        b.rb = gl.createRenderbuffer(); gl.bindRenderbuffer(gl.RENDERBUFFER, b.rb); gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT16, w, h);
        gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, b.rb);
        const ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
        b.t1 = tex(qw, qh); b.f1 = fb(b.t1); b.t2 = tex(qw, qh); b.f2 = fb(b.t2);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        if (!b.q) { b.q = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b.q); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW); }
        this._bl = ok ? b : false;
        return ok;
      } catch { gl.bindFramebuffer(gl.FRAMEBUFFER, null); this._bl = false; return false; }
    }
    _bloomFree() {
      const gl = this.gl, b = this._bl; if (!b) return;
      for (const k of ['t0', 't1', 't2']) gl.deleteTexture(b[k]);
      for (const k of ['f0', 'f1', 'f2']) gl.deleteFramebuffer(b[k]);
      gl.deleteRenderbuffer(b.rb); if (b.q) gl.deleteBuffer(b.q); this._bl = null;
    }
    /** Weichzeichnen (halbe -> viertel Auflösung, waagrecht und senkrecht, zweimal) und aufs Bild addieren. */
    _bloomRun() {
      const gl = this.gl, b = this._bl, P = this.P.blur, gk = this._glow;
      gl.disable(gl.DEPTH_TEST); gl.useProgram(P.p);
      gl.bindBuffer(gl.ARRAY_BUFFER, b.q); gl.enableVertexAttribArray(P.a.a_p); gl.vertexAttribPointer(P.a.a_p, 2, gl.FLOAT, false, 0, 0);
      gl.activeTexture(gl.TEXTURE0); gl.uniform1i(P.u.u_t, 0);
      const pass = (src, sw, sh, dst, dw, dh, dx, dy, k, add) => {
        gl.bindFramebuffer(gl.FRAMEBUFFER, dst); gl.viewport(0, 0, dw, dh);
        if (add) { gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE); } else gl.disable(gl.BLEND);
        gl.bindTexture(gl.TEXTURE_2D, src); gl.uniform2f(P.u.u_d, dx / sw, dy / sh); gl.uniform1f(P.u.u_k, k);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      };
      pass(b.t0, b.w, b.h, b.f1, b.qw, b.qh, 1, 0, 1, false);
      pass(b.t1, b.qw, b.qh, b.f2, b.qw, b.qh, 0, 1, 1, false);
      pass(b.t2, b.qw, b.qh, b.f1, b.qw, b.qh, 2, 0, 1, false);
      pass(b.t1, b.qw, b.qh, b.f2, b.qw, b.qh, 0, 2, 1, false);
      const W = this.canvas.width, H = this.canvas.height;
      pass(b.t2, b.qw, b.qh, null, W, H, 0, 0, 0.8 * gk, true);       // breiter, weicher Schein
      pass(b.t0, b.w, b.h, null, W, H, 0.7, 0, 0.25 * gk, true);       // enger Schein direkt um die Punkte
      gl.disableVertexAttribArray(P.a.a_p); gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, W, H); gl.enable(gl.DEPTH_TEST);
    }
    /** Sofort zeichnen (für Clips, die das Bild gleich weiterverwenden). */
    renderNow(dt = 0) { if (this._dead || this._gone) return; this.time += dt; this._twt = (this._twt || 0) + dt; this._sdt = dt; this._glow = this.glow; if (this.orbit) this.cam.az += this.orbit * dt; this._ov.mix = 1; if (this._drape.ok) this._drape.a = 1; this._cloudStep(true); this._draw(); }

    destroy() {
      this._dead = true; cancelAnimationFrame(this._raf); this._ro?.disconnect(); this._wtOff?.();
      this.canvas.removeEventListener('webglcontextlost', this._lost); this.canvas.removeEventListener('webglcontextrestored', this._back);
      try { this.gl.getExtension('WEBGL_lose_context')?.loseContext(); } catch { /* schon weg */ }
      this.canvas.remove(); this.lab?.remove(); this.nm?.remove();
    }
  }

  /** Sonnenstand (NOAA-Näherung, wie lib/util.js): { elev, az } in Grad. */
  /* ---- Sterne (Dezember 2026, Lars: «der Nachthimmel mit Sternen»). Katalog: vendor/sterne/sterne.json (7235 Sterne bis
     Grösse 6.5, aus d3-celestial / Hipparcos), einmal je Seite geladen, erst wenn es dämmert. */
  let STAR = null, STAR_P = null, STAR_FAIL = 0;
  function starLoad() {
    if (STAR || STAR_P || Date.now() - STAR_FAIL < 60000) return STAR_P;
    STAR_P = fetch('/vendor/sterne/sterne.json').then(r => (r.ok ? r.json() : null)).then(j => {
      const s = j?.s, n = s ? (s.length / 4) | 0 : 0;
      if (!n) throw new Error('keine Sterne');
      const buf = new Float32Array(n * 8), mag = new Float32Array(n);
      for (let i = 0; i < n; i++) {
        const ra = s[i * 4] / 100 * D2R, de = s[i * 4 + 1] / 100 * D2R, c = Math.cos(de), rgb = starRgb(s[i * 4 + 3] / 100);
        mag[i] = s[i * 4 + 2] / 100;
        buf.set([c * Math.cos(ra), c * Math.sin(ra), Math.sin(de), mag[i], rgb[0], rgb[1], rgb[2], (i * 0.6180339887) % 1], i * 8);
      }
      STAR = { buf, mag, n }; return STAR;
    }).catch(() => { STAR_FAIL = Date.now(); return null; }).finally(() => { STAR_P = null; });
    return STAR_P;
  }
  /** Sternfarbe aus dem Farbindex B−V: Temperatur nach Ballesteros (2012), Farbe eines schwarzen Strahlers, nur ein Hauch davon
      (nachts sieht das Auge kaum Farben; die hellsten roten und blauen Sterne erkennt man trotzdem). */
  function starRgb(bv) {
    bv = clamp(Number.isFinite(bv) ? bv : 0.6, -0.4, 2);
    const t = 46 * (1 / (0.92 * bv + 1.7) + 1 / (0.92 * bv + 0.62));
    const r = t <= 66 ? 255 : 329.698727446 * Math.pow(t - 60, -0.1332047592);
    const g = t <= 66 ? 99.4708025861 * Math.log(t) - 161.1195681661 : 288.1221695283 * Math.pow(t - 60, -0.0755148492);
    const b = t >= 66 ? 255 : t <= 19 ? 0 : 138.5177312231 * Math.log(t - 10) - 305.0447927307;
    const c = [r, g, b].map(v => clamp(v, 0, 255) / 255), mx = Math.max(...c, 1e-6);
    return c.map(v => 0.42 + 0.58 * v / mx);
  }
  /** Grenzgrösse nach Sonnenhöhe (°): ab etwa −2° die hellsten Sterne, bei −12° (nautische Dämmerung vorbei) bis Grösse 4.6,
      in voller Nacht in den Bergen bis 6.4. */
  function starLim(e) {
    const T = [[-2, -1.6], [-4, 0], [-6, 1.2], [-9, 3], [-12, 4.6], [-15, 5.6], [-18, 6.4]];
    if (e >= -2) return -1.6;
    for (let i = 1; i < T.length; i++) if (e >= T[i][0]) { const [e0, l0] = T[i - 1], [e1, l1] = T[i]; return l0 + (l1 - l0) * (e - e0) / (e1 - e0); }
    return 6.4;
  }
  /** Drehung von Himmelsrichtungen (Äquator J2000, x zum Frühlingspunkt, z zum Himmelsnordpol) in die Szene (x Ost, y oben,
      z Süd) für Zeit ms und Ort. Mit Präzession (IAU 1976) und mittlerer Sternzeit; Nutation und Refraktion vernachlässigt
      (unter einer Bogenminute). Ergebnis spaltenweise für WebGL (mat3). */
  // Äquator J2000 → galaktisch (Zeilen: zum Zentrum der Milchstrasse, l = 90°, galaktischer Nordpol)
  const GAL = [[-0.0548755604162154, -0.8734370902348850, -0.4838350155487132], [0.4941094278755837, -0.4448296299600112, 0.7469822444972189], [-0.8676661490190047, -0.1980763734312015, 0.4559837761750669]];
  function skyMat(ms, latDeg, lonDeg) {
    const jd = ms / 86400000 + 2440587.5, d = jd - 2451545, T = d / 36525, as = D2R / 3600;
    const ze = (2306.2181 * T + 0.30188 * T * T) * as, z = (2306.2181 * T + 1.09468 * T * T) * as, th = (2004.3109 * T - 0.42665 * T * T) * as;
    const cz = Math.cos(ze), sz = Math.sin(ze), cZ = Math.cos(z), sZ = Math.sin(z), ct = Math.cos(th), st = Math.sin(th);
    const P = [[cz * ct * cZ - sz * sZ, -sz * ct * cZ - cz * sZ, -st * cZ], [cz * ct * sZ + sz * cZ, -sz * ct * sZ + cz * cZ, -st * sZ], [cz * st, -sz * st, ct]];
    const H = horizRows(d, T, latDeg, lonDeg), out = new Float32Array(9);
    for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) out[c * 3 + r] = H[r][0] * P[0][c] + H[r][1] * P[1][c] + H[r][2] * P[2][c];
    return out;
  }

  /** Zeilen der Drehung Äquator (des Datums) → Szene für d Tage seit J2000 und Ort (mittlere Sternzeit). */
  function horizRows(d, T, latDeg, lonDeg) {
    const L = ((280.46061837 + 360.98564736629 * d + 0.000387933 * T * T + lonDeg) % 360) * D2R, f = latDeg * D2R;
    const cL = Math.cos(L), sL = Math.sin(L), cf = Math.cos(f), sf = Math.sin(f);
    return [[-sL, cL, 0], [cf * cL, cf * sL, sf], [sf * cL, sf * sL, -cf]];
  }
  const rows = (H, v) => H.map(r => r[0] * v[0] + r[1] * v[1] + r[2] * v[2]);
  /* ---- Mond (Dezember 2026, Lars: «dann der Mond»). Ort nach der gekürzten Mondtheorie von Montenbruck & Pfleger
     (Astronomie mit dem Personal Computer; auf wenige Bogenminuten genau), dazu die Parallaxe: der Mond ist so nah, dass er
     vom Berg aus bis 1° tiefer steht als vom Erdmittelpunkt. Die Phase muss das Bild nicht rechnen: die Mondkugel wird von
     der echten Sonne beleuchtet. Hier gerechnet für das Licht: beleuchteter Anteil und Helligkeit (Vollmond = 1). */
  function moonAt(ms, latDeg, lonDeg) {
    const jd = ms / 86400000 + 2440587.5, d = jd - 2451545, T = d / 36525, P2 = 2 * Math.PI, fr = x => x - Math.floor(x), ARC = 206264.806;
    const L0 = fr(0.606433 + 1336.855225 * T), l = P2 * fr(0.374897 + 1325.552410 * T), ls = P2 * fr(0.993133 + 99.997361 * T);
    const D = P2 * fr(0.827361 + 1236.853086 * T), F = P2 * fr(0.259086 + 1342.227825 * T), sn = Math.sin;
    const dL = 22640 * sn(l) - 4586 * sn(l - 2 * D) + 2370 * sn(2 * D) + 769 * sn(2 * l) - 668 * sn(ls) - 412 * sn(2 * F) - 212 * sn(2 * l - 2 * D)
      - 206 * sn(l + ls - 2 * D) + 192 * sn(l + 2 * D) - 165 * sn(ls - 2 * D) - 125 * sn(D) - 110 * sn(l + ls) + 148 * sn(l - ls) - 55 * sn(2 * F - 2 * D);
    const S = F + (dL + 412 * sn(2 * F) + 541 * sn(ls)) / ARC, h = F - 2 * D;
    const N = -526 * sn(h) + 44 * sn(l + h) - 31 * sn(-l + h) - 23 * sn(ls + h) + 11 * sn(-ls + h) - 25 * sn(-2 * l + F) + 21 * sn(-l + F);
    const lam = P2 * fr(L0 + dL / 1296000), bet = (18520 * sn(S) + N) / ARC;
    const rKm = 385000 - 20905 * Math.cos(l) - 3699 * Math.cos(2 * D - l) - 2956 * Math.cos(2 * D) - 570 * Math.cos(2 * l) + 246 * Math.cos(2 * l - 2 * D);
    const eps = (23.439291 - 0.0130042 * T) * D2R, ce = Math.cos(eps), se = Math.sin(eps), cb = Math.cos(bet);
    const eq = [cb * Math.cos(lam), ce * cb * sn(lam) - se * sn(bet), se * cb * sn(lam) + ce * sn(bet)];
    const H = horizRows(d, T, latDeg, lonDeg), g = rows(H, eq), k = rKm / 6378.14;
    const v = [g[0] * k, g[1] * k - 1, g[2] * k], n = Math.hypot(v[0], v[1], v[2]), dir = v.map(c => c / n);   // vom Beobachter aus (Parallaxe)
    // Sonne (ekliptikale Länge wie in sunAt) und Phasenwinkel
    const Mr = ((357.52911 + 35999.05029 * T) % 360) * D2R, C = (1.914602 - 0.004817 * T) * sn(Mr) + 0.019993 * sn(2 * Mr) + 0.000289 * sn(3 * Mr);
    const lamS = (((280.46 + 36000.77 * T) % 360) + C) * D2R, cpsi = cb * Math.cos(lam - lamS), psi = Math.acos(clamp(cpsi, -1, 1));
    const i = Math.atan2(1.496e8 * sn(psi), rKm - 1.496e8 * cpsi) / D2R;          // Phasenwinkel (0 Vollmond, 180 Neumond)
    const lum = Math.pow(10, -0.4 * (0.026 * Math.abs(i) + 4e-9 * i ** 4));     // Helligkeit gegenüber Vollmond (Halbmond ≈ 0.09)
    return { dir, alt: Math.asin(clamp(dir[1], -1, 1)) / D2R, az: (Math.atan2(dir[0], -dir[2]) / D2R + 360) % 360, rKm, rad: Math.asin(1737.4 / (n * 6378.14)),
      i, k: (1 + Math.cos(i * D2R)) / 2, lum, pole: rows(H, [0, -se, ce]) };
  }
  /* ---- Planeten (Dezember 2026): Merkur bis Saturn nach den genäherten Bahnelementen des JPL (Standish, «Keplerian Elements
     for Approximate Positions of the Major Planets», gültig 1800–2050, auf Bogenminuten genau). Sie sind oft die hellsten
     Lichter am Abendhimmel; anders als Sterne funkeln sie nicht. */
  const PLANETS = [   // a, e, I, L, Länge des Perihels, Knoten; je Wert und Änderung pro Jahrhundert; dazu Helligkeit H, Phasengang, B−V
    ['Merkur', [0.38709927, 0.00000037, 0.20563593, 0.00001906, 7.00497902, -0.00594749, 252.25032350, 149472.67411175, 77.45779628, 0.16047689, 48.33076593, -0.12534081], -0.42, [0.038, -0.000273, 0.000002], 0.93],
    ['Venus', [0.72333566, 0.00000390, 0.00677672, -0.00004107, 3.39467605, -0.00078890, 181.97909950, 58517.81538729, 131.60246718, 0.00268329, 76.67984255, -0.27769418], -4.40, [0.0009, 0.000239, -0.00000065], 0.82],
    ['Mars', [1.52371034, 0.00001847, 0.09339410, 0.00007882, 1.84969142, -0.00813131, -4.55343205, 19140.30268499, -23.94362959, 0.44441088, 49.55953891, -0.29257343], -1.52, [0.016, 0, 0], 1.36],
    ['Jupiter', [5.20288700, -0.00011607, 0.04838624, -0.00013253, 1.30439695, -0.00183714, 34.39644051, 3034.74612775, 14.72847983, 0.21252668, 100.47390909, 0.20469106], -9.40, [0.005, 0, 0], 0.83],
    ['Saturn', [9.53667594, -0.00125060, 0.05386179, -0.00050991, 2.48599187, 0.00193609, 49.95424423, 1222.49362201, 92.59887831, -0.41897216, 113.66242448, -0.28867794], -8.88, [0.044, 0, 0], 1.04]];
  const EARTH = [1.00000261, 0.00000562, 0.01671123, -0.00004392, -0.00001531, -0.01294668, 100.46457166, 35999.37244981, 102.93768193, 0.32327364, 0, 0];
  /** Ort in der Ekliptik J2000 (AE) aus den Bahnelementen zur Zeit T (Jahrhunderte seit J2000). */
  function kepler(el, T) {
    const v = i => el[i] + el[i + 1] * T, a = v(0), e = v(2), I = v(4) * D2R, L = v(6), w0 = v(8), O = v(10);
    const w = (w0 - O) * D2R, Om = O * D2R; let M = ((L - w0) % 360 + 540) % 360 - 180; M *= D2R;
    let E = M + e * Math.sin(M); for (let k = 0; k < 6; k++) E -= (E - e * Math.sin(E) - M) / (1 - e * Math.cos(E));
    const xp = a * (Math.cos(E) - e), yp = a * Math.sqrt(1 - e * e) * Math.sin(E), cw = Math.cos(w), sw = Math.sin(w), cO = Math.cos(Om), sO = Math.sin(Om), cI = Math.cos(I), sI = Math.sin(I);
    return [(cw * cO - sw * sO * cI) * xp + (-sw * cO - cw * sO * cI) * yp, (cw * sO + sw * cO * cI) * xp + (-sw * sO + cw * cO * cI) * yp, sw * sI * xp + cw * sI * yp];
  }
  /** Planeten für Zeit ms: je Name, Richtung (Äquator J2000, Einheitsvektor) und Helligkeit (mag). */
  function planetsAt(ms) {
    const T = (ms / 86400000 + 2440587.5 - 2451545) / 36525, ea = kepler(EARTH, T), ce = Math.cos(23.43928 * D2R), se = Math.sin(23.43928 * D2R);
    return PLANETS.map(([name, el, H, ph, bv]) => {
      const p = kepler(el, T), g = [p[0] - ea[0], p[1] - ea[1], p[2] - ea[2]], r = Math.hypot(...p), dl = Math.hypot(...g);
      const al = Math.acos(clamp((p[0] * g[0] + p[1] * g[1] + p[2] * g[2]) / (r * dl), -1, 1)) / D2R;   // Phasenwinkel
      const mag = H + 5 * Math.log10(r * dl) + ph[0] * al + ph[1] * al * al + ph[2] * al ** 3;
      const eq = [g[0] / dl, (ce * g[1] - se * g[2]) / dl, (se * g[1] + ce * g[2]) / dl];
      return { name, dir: eq, mag, bv };
    });
  }
  /** Mondbild (Vorderseite, Norden oben, Mare Crisium rechts) als Helligkeit 0–255, eigene Arbeit von AFC: die grossen Maria
      als dunkle Flächen an ihren echten Orten (selenografische Breite, Länge, Radius in Grad), helle Strahlenkrater (Tycho,
      Kopernikus, Kepler, Aristarch), dazu feines Rauschen. Reicht für die 10 bis 20 Bildpunkte, die der Mond am Himmel hat. */
  let MOON_TEX = null;
  function moonTex(S = 128) {
    if (MOON_TEX) return MOON_TEX;
    const MARIA = [[32.8, -15.6, 17, 0.5], [28, 17.5, 11, 0.52], [8.5, 31.4, 13, 0.5], [17, 59.1, 8.5, 0.48], [-7.8, 51.3, 12, 0.58], [-15.2, 35.5, 5.5, 0.55],
      [-21.3, -16.6, 10.5, 0.6], [-24.4, -38.6, 6.4, 0.55], [-10, -23.1, 6, 0.6], [7.5, -30.9, 8, 0.6], [13.3, 3.6, 4, 0.6], [2.4, 1.7, 3, 0.66], [10.9, -8.8, 4, 0.62],
      [18, -57, 19, 0.52], [3, -53, 15, 0.55], [33, -52, 13, 0.55], [-4, -41, 11, 0.6], [24, -41, 10, 0.55], [45, -38, 8, 0.6], [-12, -62, 9, 0.62],
      [57, -30, 5.5, 0.62], [56, -10, 5.5, 0.62], [57, 10, 5.5, 0.62], [58, 28, 5, 0.65], [44.1, -31.5, 4.5, 0.58], [16, 86, 4, 0.65], [-2, 84, 4, 0.65], [-45, 80, 6, 0.7]];
    const RAYS = [[-43.3, -11.4, 1.6, 48, 1.0], [9.6, -20.1, 1.3, 16, 0.6], [8.1, -38, 0.9, 10, 0.45], [23.7, -47.4, 0.8, 5, 0.5]];
    const gc = (a1, o1, a2, o2) => { const c = Math.sin(a1 * D2R) * Math.sin(a2 * D2R) + Math.cos(a1 * D2R) * Math.cos(a2 * D2R) * Math.cos((o2 - o1) * D2R); return Math.acos(clamp(c, -1, 1)) / D2R; };
    const brg = (a1, o1, a2, o2) => Math.atan2(Math.sin((o2 - o1) * D2R) * Math.cos(a2 * D2R), Math.cos(a1 * D2R) * Math.sin(a2 * D2R) - Math.sin(a1 * D2R) * Math.cos(a2 * D2R) * Math.cos((o2 - o1) * D2R));
    let seed = 1729; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const rayDir = RAYS.map(r => Array.from({ length: 14 }, () => rnd() * 2 * Math.PI));
    const nz = noiseData(), out = new Uint8Array(S * S);
    for (let j = 0; j < S; j++) for (let i = 0; i < S; i++) {
      const x = (i + 0.5) / S * 2 - 1, y = (j + 0.5) / S * 2 - 1, r2 = x * x + y * y;
      if (r2 > 1.02) { out[j * S + i] = 180; continue; }
      const z = Math.sqrt(Math.max(0, 1 - r2)), lat = Math.asin(clamp(y, -1, 1)) / D2R, lon = Math.atan2(x, z) / D2R;
      const tn = nz[((j & 127) * 128 + (i & 127)) * 4] / 255, tf = nz[(((j * 3) & 127) * 128 + ((i * 3) & 127)) * 4 + 2] / 255;
      let a = 0.86 + 0.1 * tn + 0.06 * (tf - 0.5), mare = 1;
      for (const [mla, mlo, mr, md] of MARIA) {   // überlappende Maria werden nicht doppelt dunkel: das dunkelste zählt
        const dd = gc(lat, lon, mla, mlo), edge = mr * (0.75 + 0.55 * tn);
        if (dd < edge * 1.3) mare = Math.min(mare, 1 - (1 - md) * smooth01((edge * 1.3 - dd) / (edge * 0.5)) * (0.9 + 0.2 * tf));
      }
      a *= mare;
      RAYS.forEach(([rla, rlo, rr, rl, rk], q) => {
        const dd = gc(lat, lon, rla, rlo);
        if (dd < rr) a += 0.5 * rk * (1 - dd / rr);
        else if (dd < rl) { const b = brg(rla, rlo, lat, lon); let w = 0; for (const t of rayDir[q]) { const db = Math.abs(((b - t + 3 * Math.PI) % (2 * Math.PI)) - Math.PI); w = Math.max(w, Math.exp(-((db * dd * D2R * 60) ** 2))); } a += 0.16 * rk * w * (1 - dd / rl); }
      });
      out[j * S + i] = Math.round(clamp(a, 0, 1) * 255);
    }
    return (MOON_TEX = out);
  }

  function sunAt(ms, latDeg, lonDeg) {
    const jd = ms / 86400000 + 2440587.5, T = (jd - 2451545) / 36525, Mr = ((357.52911 + 35999.05029 * T) % 360) * D2R;
    const C = (1.914602 - 0.004817 * T) * Math.sin(Mr) + 0.019993 * Math.sin(2 * Mr) + 0.000289 * Math.sin(3 * Mr);
    const lam = (((280.46 + 36000.77 * T) % 360) + C) * D2R, eps = (23.439291 - 0.0130042 * T) * D2R, dec = Math.asin(Math.sin(eps) * Math.sin(lam));
    const gmst = (280.46061837 + 360.98564736629 * (jd - 2451545)) % 360, ra = Math.atan2(Math.cos(eps) * Math.sin(lam), Math.cos(lam));
    const H = (gmst + lonDeg) * D2R - ra, la = latDeg * D2R;
    const elev = Math.asin(Math.sin(la) * Math.sin(dec) + Math.cos(la) * Math.cos(dec) * Math.cos(H));
    const az = Math.atan2(Math.sin(H), Math.cos(H) * Math.sin(la) - Math.tan(dec) * Math.cos(la));
    return { elev: elev / D2R, az: (az / D2R + 540) % 360, t: ms };
  }

  window.AFC3D = { Scene, sunAt, loadDem, himmel: { skyMat, starLim, starRgb, moonAt, moonTex, planetsAt }, supported() { if (this._sup == null) { try { const c = document.createElement('canvas'); this._sup = !!(c.getContext('webgl') || c.getContext('experimental-webgl')); c.getContext('webgl')?.getExtension('WEBGL_lose_context')?.loseContext(); } catch { this._sup = false; } } return this._sup; } };   // einmal prüfen: jede Prüfung legte eine neue Grafik-Verbindung an
})();
