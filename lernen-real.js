/**
 * AFC Lernen: realistische 3D-Szenen (Three.js, MIT). Echtes Gelände der Jungfrau-Region (swissALTI3D über
 * Terrarium-Kacheln, 25 m), Volumenwolken (Föhnmauer, Linsenwolken), Wind als fliessende Fäden (eigenes Geländemodell
 * WindNinja/OpenFOAM) und das AFC-Schirmmodell (lernen-schirm.js). Szenen in lernen-real-szenen.js.
 * Im Browser: import('/lernen-real.js').then(m => m.mount(el, 'foehn')). Deterministisch: handle.seek(t).
 */
import * as THREE from '/vendor/three/three.module.js';
import { Sky } from '/vendor/three/addons/objects/Sky.js';
import { buildGlider, buildReserve } from '/lernen-schirm.js';
import { SCENES } from '/lernen-real-szenen.js';

export const ids = Object.keys(SCENES);
export const has = id => !!SCENES[id];
export function supported() { try { return !!document.createElement('canvas').getContext('webgl2'); } catch { return false; } }

const ss = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const s5 = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * t * (t * (t * 6 - 15) + 10); };
const win = (t, a, b, f = .6) => ss(a, a + f, t) * (1 - ss(b - f, b, t));
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));

// ---------- Geländedaten (einmal je Seite laden) ----------
let WORLD = null;
function loadWorld() {
  return WORLD ||= (async () => {
    const get = async (u, t) => { const r = await fetch(u); if (!r.ok) throw new Error(u); return t === 'json' ? r.json() : r.arrayBuffer(); };
    const [M, hb, wb] = await Promise.all([get('/lernen-3d/gelaende.json', 'json'), get('/lernen-3d/gelaende.bin'), get('/lernen-3d/wind-sued.bin')]);
    const NX = M.nx, NY = M.ny, RES = M.res, WM = (NX - 1) * RES, HM = (NY - 1) * RES;
    const d = new Int16Array(hb), H = new Float32Array(NX * NY);
    for (let j = 0; j < NY; j++) { let v = 0; const r = j * NX; for (let i = 0; i < NX; i++) { v += d[r + i]; H[r + i] = v; } }
    const WS = M.wind.scale;
    const w = { M, NX, NY, RES, WM, HM, H };
    w.ll = (lat, lon) => ({ x: (lon - M.W) * M.mlon - WM / 2, z: (M.N - lat) * M.mlat - HM / 2 });
    w.hAt = (x, z) => {
      const fx = clamp((x + WM / 2) / RES, 0, NX - 1.001), fz = clamp((z + HM / 2) / RES, 0, NY - 1.001), i = fx | 0, j = fz | 0, tx = fx - i, tz = fz - j, k = j * NX + i;
      return (H[k] * (1 - tx) + H[k + 1] * tx) * (1 - tz) + (H[k + NX] * (1 - tx) + H[k + NX + 1] * tx) * tz;
    };
    const mkWind = wb => { const WI = new Int8Array(wb); return (x, z) => {
      const W = M.wind, fx = clamp((x + WM / 2) / W.res, 0, W.nx - 1.001), fz = clamp((z + HM / 2) / W.res, 0, W.ny - 1.001), i = fx | 0, j = fz | 0, tx = fx - i, tz = fz - j;
      const g = (ii, jj, c) => WI[(jj * W.nx + ii) * 2 + c] * WS;
      const b = c => (g(i, j, c) * (1 - tx) + g(i + 1, j, c) * tx) * (1 - tz) + (g(i, j + 1, c) * (1 - tx) + g(i + 1, j + 1, c) * tx) * tz;
      return [b(0), b(1)];
    }; };
    w.windAt = mkWind(wb);
    const winds = { sued: Promise.resolve(w.windAt) };
    w.windFor = name => winds[name] ||= get(`/lernen-3d/wind-${name}.bin`).then(mkWind).catch(e => { delete winds[name]; throw e; });
    // 100-m-Raster und geglättete Fassungen
    const CN = 4, CX = Math.floor((NX - 1) / CN) + 1, CY = Math.floor((NY - 1) / CN) + 1, CR = RES * CN, HC = new Float32Array(CX * CY);
    for (let j = 0; j < CY; j++) for (let i = 0; i < CX; i++) HC[j * CX + i] = H[(j * CN) * NX + i * CN];
    const smooth = (src, r) => {
      const a = new Float32Array(CX * CY), b = new Float32Array(CX * CY);
      for (let j = 0; j < CY; j++) { let s = 0; const row = j * CX; for (let i = -r; i <= r; i++) s += src[row + clamp(i, 0, CX - 1)];
        for (let i = 0; i < CX; i++) { a[row + i] = s / (2 * r + 1); s += src[row + Math.min(CX - 1, i + r + 1)] - src[row + Math.max(0, i - r)]; } }
      for (let i = 0; i < CX; i++) { let s = 0; for (let j = -r; j <= r; j++) s += a[clamp(j, 0, CY - 1) * CX + i];
        for (let j = 0; j < CY; j++) { b[j * CX + i] = s / (2 * r + 1); s += a[Math.min(CY - 1, j + r + 1) * CX + i] - a[Math.max(0, j - r) * CX + i]; } }
      return b;
    };
    Object.assign(w, { CX, CY, CR, HC, HS1: smooth(HC, 4), HS2: smooth(HC, 12) });
    w.gAt = (G, x, z) => {
      const fx = clamp((x + WM / 2) / CR, 0, CX - 1.001), fz = clamp((z + HM / 2) / CR, 0, CY - 1.001), i = fx | 0, j = fz | 0, tx = fx - i, tz = fz - j, k = j * CX + i;
      return (G[k] * (1 - tx) + G[k + 1] * tx) * (1 - tz) + (G[k + CX] * (1 - tx) + G[k + CX + 1] * tx) * tz;
    };
    // Hauptkamm (Jungfrau–Mönch–Fiescherhörner): je x der höchste geglättete Punkt im Band, stark geglättet
    const crest = []; { const zN = w.ll(46.62, 8).z, zS = w.ll(46.47, 8).z;
      for (let i = 0; i < CX; i++) { const x = -WM / 2 + i * CR; let best = -1, bz = 0; for (let z = zN; z <= zS; z += 50) { const h = w.gAt(w.HS1, x, z); if (h > best) { best = h; bz = z; } } crest.push([bz, best]); }
      for (let p = 0; p < 80; p++) for (let i = 1; i < CX - 1; i++) crest[i] = [(crest[i - 1][0] + crest[i][0] * 2 + crest[i + 1][0]) / 4, (crest[i - 1][1] + crest[i][1] * 2 + crest[i + 1][1]) / 4]; }
    w.crestAt = x => { const f = clamp((x + WM / 2) / CR, 0, CX - 1.001), i = f | 0, t = f - i; return [crest[i][0] * (1 - t) + crest[i + 1][0] * t, crest[i][1] * (1 - t) + crest[i + 1][1] * t]; };
    return w;
  })().catch(e => { WORLD = null; throw e; });
}

// ---------- Rauschen für Wolken (kachelbar, einmal je Seite) ----------
let NOISE = null;
function noiseData(N) {
  const P = 8; let seed = 1234567; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const grad = new Float32Array(P * P * P * 3); for (let i = 0; i < grad.length; i += 3) { const a = rnd() * 6.283, z = rnd() * 2 - 1, r = Math.sqrt(1 - z * z); grad[i] = r * Math.cos(a); grad[i + 1] = r * Math.sin(a); grad[i + 2] = z; }
  const fade = t => t * t * t * (t * (t * 6 - 15) + 10);
  const perlin = (x, y, z, p) => {
    const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z), xf = x - xi, yf = y - yi, zf = z - zi, u = fade(xf), v = fade(yf), w = fade(zf); let res = 0;
    for (let c = 0; c < 8; c++) { const dx = c & 1, dy = (c >> 1) & 1, dz = (c >> 2) & 1;
      const gi = ((((xi + dx) % p + p) % p) * 73 + (((yi + dy) % p + p) % p) * 19 + (((zi + dz) % p + p) % p) * 7) % (P * P * P) * 3;
      res += (grad[gi] * (xf - dx) + grad[gi + 1] * (yf - dy) + grad[gi + 2] * (zf - dz)) * (dx ? u : 1 - u) * (dy ? v : 1 - v) * (dz ? w : 1 - w); }
    return res;
  };
  const cells = c => { const p = new Float32Array(c * c * c * 3); for (let i = 0; i < p.length; i++) p[i] = rnd(); return p; };
  const p1 = cells(4), p2 = cells(8), p3 = cells(16);
  const worley = (x, y, z, c, pts) => {
    const X = x * c, Y = y * c, Z = z * c, xi = Math.floor(X), yi = Math.floor(Y), zi = Math.floor(Z); let m = 9;
    for (let k = -1; k <= 1; k++) for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
      const a = ((xi + i) % c + c) % c, b = ((yi + j) % c + c) % c, d = ((zi + k) % c + c) % c, q = (d * c * c + b * c + a) * 3;
      const dx = xi + i + pts[q] - X, dy = yi + j + pts[q + 1] - Y, dz = zi + k + pts[q + 2] - Z, dd = dx * dx + dy * dy + dz * dz; if (dd < m) m = dd; }
    return 1 - Math.min(1, Math.sqrt(m));
  };
  const data = new Uint8Array(N * N * N * 4);
  for (let z = 0; z < N; z++) for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const u = x / N, v = y / N, w = z / N;
    let pf = 0, amp = .5, fr = 4; for (let o = 0; o < 4; o++) { pf += amp * perlin(u * fr, v * fr, w * fr, fr); amp *= .5; fr *= 2; }
    pf = clamp((pf * .5 + .5) * 1.4 - .2, 0, 1);
    const w1 = worley(u, v, w, 4, p1), w2 = worley(u, v, w, 8, p2), w3 = worley(u, v, w, 16, p3), wf = w1 * .625 + w2 * .25 + w3 * .125;
    const pw = clamp((pf - (1 - wf)) / (wf + 1e-3) * .5 + pf * .5, 0, 1), k = ((z * N + y) * N + x) * 4;
    data[k] = pw * 255; data[k + 1] = (w2 * .6 + w3 * .4) * 255; data[k + 2] = (w3 * .6 + worley(u, v, w, 16, p2) * .4) * 255; data[k + 3] = pf * 255;
  }
  return data;
}

// ---------- Shader ----------
const TERRAIN_GLSL = /* glsl */`
uniform sampler2D uNorm; uniform vec2 uSize; varying vec3 vWPos;
float th(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7)))*43758.5453); }
float tn(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f); return mix(mix(th(i),th(i+vec2(1,0)),f.x), mix(th(i+vec2(0,1)),th(i+vec2(1,1)),f.x), f.y); }
float tf(vec2 p){ float s=0., a=.5; for(int i=0;i<5;i++){ s+=a*tn(p); p*=2.03; a*=.5; } return s; }
vec3 tNormal(){ vec2 uv = (vWPos.xz + uSize*.5)/uSize; return normalize(texture2D(uNorm, uv).xyz*2.-1.); }
`;
const TERRAIN_COLOR = /* glsl */`
  vec3 nW = tNormal();
  float hh = vWPos.y, up = nW.y;
  vec2 P = vWPos.xz;
  float n1 = tf(P/90.), n2 = tf(P/700.), n3 = tn(P/9.), n4 = tf(P/2600.);
  vec3 col = mix(mix(vec3(.105,.115,.045), vec3(.16,.15,.075), n1), mix(vec3(.05,.10,.025), vec3(.09,.15,.04), n1), uSummer) * (.85+.3*n3);
  { // Parzellen im flachen Talboden (Wiesen unterschiedlich gemäht)
    vec2 pc = floor(P / vec2(70., 45.) + vec2(tn(P/300.)*.8, 0.)); float pr = th(pc);
    float flatF = smoothstep(.95, .99, up) * (1. - smoothstep(1200., 1500., hh));
    col *= 1. + flatF * (pr - .5) * .55;
    col = mix(col, col * vec3(1.15, 1.1, .8), flatF * step(.82, pr) * .6);
    col *= 1. - flatF * .06 * step(.5, fract(dot(P, vec2(.7,.7)) / 3.));   // Mähstreifen
  }
  float forest = smoothstep(.42,.55, n2*.7+n1*.35) * smoothstep(650.,800.,hh) * (1.-smoothstep(1750.,1950.+120.*n4,hh)) * smoothstep(.55,.72,up) * (1.-smoothstep(.985,.998,up)*.7);
  col = mix(col, vec3(.020,.034,.020)*(.8+.5*n3), forest);
  float rock = 1.-smoothstep(.62+.1*n1, .80+.06*n1, up);
  vec3 rockC = mix(vec3(.13,.12,.11), vec3(.24,.22,.20), n1) * (.75+.5*n3);
  rockC = mix(rockC, vec3(.075,.07,.07), smoothstep(.55,.8,n2)*.6);
  col = mix(col, rockC, rock);
  float sl = uSnow + 260.*(n4-.5) + 220.*max(0., nW.z) - 160.*max(0.,-nW.z);
  float snow = smoothstep(sl, sl+260., hh) * smoothstep(.50+.08*n1, .70+.08*n1, up);
  snow *= 1. - forest*.75*(1.-smoothstep(1600.,2000.,hh));
  col = mix(col, vec3(.80,.83,.88) * (.93+.1*n3), snow);
  col = mix(col, vec3(.72,.80,.90), smoothstep(2700.,3000.,hh)*smoothstep(.75,.9,up)*.5);
  float lake = max(1. - smoothstep(.35, .9, abs(hh - 558.)), 1. - smoothstep(.35, .9, abs(hh - 564.))) * smoothstep(.996,.9995,up);   // Thunersee 558 m, Brienzersee 564 m
  col = mix(col, vec3(.012,.04,.055), lake);
  for (int i = 0; i < 16; i++) {   // Schatten der Quellwolken (entlang der Sonne auf den Boden projiziert)
    if (float(i) >= uCuSN) break;
    vec4 C = uCuS[i]; if (uCuA[i] <= 0.) continue;
    vec2 q = P + uSunD.xz / max(uSunD.y, .15) * (C.z - hh);
    float d = length(q - C.xy) / C.w;
    col *= 1. - .62 * uCuA[i] * (1. - smoothstep(.45, 1., d + (tn(P / 400.) - .5) * .25));
  }
  if (uDim.y > 0.) col *= 1. - uDim.y * smoothstep(uDim.x + 30., uDim.x - 60., hh);   // unter dem Hochnebel: kein direktes Sonnenlicht
  if (uHeat > 0.) {   // Wärmebild: sonnige Flächen, Fels und Geröll warm, Wald, Wiese im Schatten und See kühl
    float sunF = clamp(dot(nW, uSunD), 0., 1.);
    float warm = clamp(sunF * sunF * (.42 + .75 * rock - .5 * forest) * (1. - lake) * (1. - snow * .85), 0., 1.);
    vec3 hc = mix(mix(vec3(.02,.05,.22), vec3(.25,.05,.25), smoothstep(.1,.35,warm)), mix(vec3(.9,.25,.04), vec3(1.,.8,.25), smoothstep(.7,.95,warm)), smoothstep(.3,.7,warm));
    col = mix(col, hc * .7, uHeat * .8);
  }
  diffuseColor.rgb = col;
`;

const CLOUD_FRAG = (LENS_N) => /* glsl */`
precision highp float; precision highp sampler3D;
varying vec2 vUv;
uniform sampler2D tDepth, tHeight, tCrest; uniform sampler3D tNoise;
uniform mat4 invPV; uniform vec3 camPos, sunDir; uniform vec2 uSize;
uniform float uJit, uK, uTime, uGrow, uFogD, uWall, uStepK, uLight; uniform vec3 uFog;
uniform vec4 uLens[${LENS_N}]; uniform vec4 uLensR[${LENS_N}];
uniform vec4 uCu[16]; uniform vec4 uCuB[16]; uniform float uCuN, uY0, uY1; uniform vec4 uLay[2]; uniform vec4 uFlash;
float hash(vec2 p){ return fract(52.9829189 * fract(dot(p, vec2(.06711056, .00583715)))); }
vec2 W2U(vec2 xz){ return (xz + uSize*.5)/uSize; }
float terr(vec2 xz){ return texture2D(tHeight, W2U(xz)).r; }
vec2 crest(float x){ return texture2D(tCrest, vec2((x+uSize.x*.5)/uSize.x, .5)).rg; }
float wallShape(vec3 p, out float leeD){
  leeD = 0.;
  if (uWall <= 0.) return 0.;
  vec2 cr = crest(p.x); float d = cr.x - p.z; leeD = d; float hc = cr.y;
  vec4 nl = texture(tNoise, vec3(p.x / 14000., .37, p.z / 14000. + uTime * .0009));
  vec4 nm = texture(tNoise, vec3(p.x / 4200., .71, p.z / 4200. + uTime * .003));
  float top = max(hc + 800., 4500.) + (nl.a - .5) * 1100. + (nm.r - .5) * 500. + mix(-1300., 0., uGrow);
  float tr = terr(p.xz);
  if (p.y < tr) return 0.;
  float s;
  if (d < 0.) {
    float bot = max(tr + 60., mix(2000. + (nm.a - .5) * 500., hc - 320., smoothstep(-2600., 0., d)));
    s = smoothstep(bot, bot + 350., p.y) * (1. - smoothstep(top - 450., top + 150., p.y)) * smoothstep(-24000., -12000., d);
  } else {
    float L = mix(300., 2600., uGrow) * (.55 + .9 * nl.r);
    float topL = top - d * .55, botL = hc - 320. - d * (1.0 + .5 * nm.g);
    s = smoothstep(botL, botL + 380., p.y) * (1. - smoothstep(topL - 450., topL + 150., p.y)) * (1. - smoothstep(.1 * L, L, d));
  }
  return s * uWall;
}
float lensShape(vec3 p){
  float s = 0.;
  for (int i = 0; i < ${LENS_N}; i++) {
    vec4 L = uLens[i], R = uLensR[i];
    if (R.w <= 0.) continue;
    vec3 q = (p - L.xyz) / R.xyz;
    if (abs(q.y) > 9. || abs(q.x) > 1.3 || abs(q.z) > 1.3) continue;
    float wob = (texture(tNoise, vec3(p.x / 6000., .2 + float(i) * .17, p.z / 6000.)).a - .5) * .35;
    float best = 0.;
    for (int k = 0; k < 3; k++) {
      float fk = float(k);
      vec3 qk = q - vec3(fk * .06, fk * 2.3 - 2.3, fk * -.08);
      qk.xz /= 1. - fk * .16;
      qk.y *= qk.y < 0. ? 1.7 : 1.0;
      float e = length(vec3(qk.x, qk.y / max(.55, 1. - .45 * dot(qk.xz, qk.xz)), qk.z)) + wob;
      best = max(best, 1. - smoothstep(.70, 1., e));
    }
    s = max(s, best * R.w);
  }
  return s;
}
// Quellwolken: flache Basis, quellende Türme (x, z, Basis, Radius) + (Obergrenze, Stärke)
float cuShape(vec3 p){
  float s = 0.;
  for (int i = 0; i < 16; i++) {
    if (float(i) >= uCuN) break;
    vec4 C = uCu[i], B = uCuB[i];
    if (B.y <= 0.) continue;
    float top = mix(C.z + 150., B.x, B.y);
    if (p.y < C.z - 60. || p.y > top + 300.) continue;
    float hy = clamp((p.y - C.z) / max(1., top - C.z), 0., 1.);
    float anv = B.z * smoothstep(top - 1700., top - 500., p.y);            // Amboss: oben breit und mit dem Höhenwind versetzt
    float r = C.w * (.75 + .5 * sin(hy * 3.1) * (1. - hy * .5)) * (.6 + .4 * B.y) * (1. + anv * 2.8);
    float d = length(p.xz - C.xy - vec2(anv * C.w * 1.8, 0.)) / r;
    float v = (1. - smoothstep(.55, 1., d)) * smoothstep(C.z - 60., C.z + 40., p.y) * (1. - smoothstep(top - 250., top + 250., p.y));
    s = max(s, v);
  }
  return s;
}
// Schichtwolken: (Basis, Obergrenze, Bedeckung, Art 0 = Nebel/Hochnebel, 1 = hoher Schleier)
float layShape(vec3 p, out float kind){
  float s = 0.; kind = 0.;
  for (int i = 0; i < 2; i++) {
    vec4 L = uLay[i]; if (L.z <= 0.) continue;
    float bump = (texture(tNoise, vec3(p.x / 2600., .53 + float(i) * .2, p.z / 2600. + uTime * .0004)).r - .5) * (L.w > .5 ? 300. : 110.);
    float v = smoothstep(L.x - 40., L.x + (L.w > .5 ? 250. : 30.), p.y) * (1. - smoothstep(L.y - (L.w > .5 ? 250. : 70.) + bump, L.y + 10. + bump, p.y)) * L.z;
    if (v > s) { s = v; kind = L.w; }
  }
  return s;
}
// wie tief im unteren Teil einer hohen Wolke (0..1): dort kommt weniger Himmelslicht hin
float cuDeep(vec3 p){
  float s = 0.;
  for (int i = 0; i < 16; i++) {
    if (float(i) >= uCuN) break;
    vec4 C = uCu[i], B = uCuB[i]; float top = mix(C.z + 150., B.x, B.y);
    if (top - C.z < 2500.) continue;
    float d = length(p.xz - C.xy) / (C.w * 1.3);
    s = max(s, (1. - smoothstep(.2, 1., d)) * (1. - smoothstep(C.z, C.z + (top - C.z) * .55, p.y)));
  }
  return s;
}
// Niederschlag unter Wolken mit Regen (uCuB.w)
float rainShape(vec3 p){
  float s = 0.;
  for (int i = 0; i < 16; i++) {
    if (float(i) >= uCuN) break;
    vec4 C = uCu[i], B = uCuB[i];
    if (B.w <= 0. || p.y > C.z + 50.) continue;
    float d = length(p.xz - C.xy - vec2((C.z - p.y) * .18, 0.)) / (C.w * .6);
    s = max(s, B.w * (1. - smoothstep(.45, 1., d)) * smoothstep(C.z + 50., C.z - 150., p.y));
  }
  return s;
}
float density(vec3 p, bool fine, out float isLens){
  float dX = 0.; float lk;
  float ly = layShape(p, lk);
  if (ly > .001) {
    vec3 ql = p + vec3(uTime * 3., 0., uTime * 1.5);
    if (lk > .5) dX = clamp((ly - (1. - texture(tNoise, vec3(ql.x / 9000., ql.y / 700., ql.z / 2500.)).a) * .7) * 1.4, 0., 1.) * .1;
    else { float nb = texture(tNoise, ql / 2400.).r; dX = clamp((ly * 1.25 - (1. - nb) * .3) * 2., 0., 1.); if (fine) dX = clamp(dX - (1. - texture(tNoise, ql / 500.).g) * .25 * (1. - dX), 0., 1.); }
  }
  float rn = uCuN > 0. ? rainShape(p) : 0.;
  if (rn > .001) dX = max(dX, rn * (.2 + .55 * texture(tNoise, vec3(p.x / 600., p.y / 6000. + uTime * .03, p.z / 600.)).g) * .3);
  float leeD; float w = wallShape(p, leeD); float l = lensShape(p);
  float cu = uCuN > 0. ? cuShape(p) : 0.;
  if (cu > .001) {
    vec3 qc = p + vec3(0., -2. * uTime, 3. * uTime);
    float bc = texture(tNoise, qc / 2600.).r;
    float bc2 = texture(tNoise, qc / 1100. + vec3(.5,.1,.3)).r;
    float dc = clamp((cu * 1.15 - (1. - bc) * .7 - (1. - bc2) * .45) * 2.6, 0., 1.);
    if (fine && dc > 0.) { float n2 = texture(tNoise, qc / 420. + vec3(.3,.5,.1)).g; dc = clamp(dc - (1. - n2) * .45 * (1. - dc), 0., 1.); }
    if (dc > max(w, l) * .9) { isLens = 0.; return max(dc, dX); }
  }
  isLens = step(w, l) * step(dX, .001);
  if (w <= .001 && l <= .001) return dX;
  float lee = smoothstep(-300., 600., leeD);
  vec3 q = p + vec3(0., lee * 5.5 * uTime, 13. * uTime);
  float base = texture(tNoise, q / 6500.).r;
  float dW = 0.;
  if (w > .001) {
    dW = clamp((w * 1.25 - (1. - base) * .75) * 2.2, 0., 1.);
    if (fine && dW > 0.) { vec4 n2 = texture(tNoise, q / 1300. + vec3(.31,.17,.53)); dW = clamp(dW - (1. - n2.g) * .30 * (1. - dW), 0., 1.); }
    dW *= 1. - lee * smoothstep(0., 1., clamp(leeD / 2600., 0., 1.)) * .6;
  }
  float dL = 0.;
  if (l > .001) { vec4 n3 = texture(tNoise, q / 2400. + vec3(.7,.2,.1)); dL = clamp((l - (1. - n3.a) * .25) * 2.2, 0., 1.) * .7; }
  return max(max(dW, dL), dX);
}
float hg(float c, float g){ float g2 = g*g; return (1. - g2) / (4.*3.14159*pow(1. + g2 - 2.*g*c, 1.5)); }
void main(){
  float dz = texture2D(tDepth, vUv).r;
  vec4 nf = invPV * vec4(vUv*2.-1., 1., 1.); nf /= nf.w;
  vec3 rd = normalize(nf.xyz - camPos);
  float tScene = 1e9;
  if (dz < 1.) { vec4 wp = invPV * vec4(vUv*2.-1., dz*2.-1., 1.); wp /= wp.w; tScene = length(wp.xyz - camPos); }
  float y0 = uY0, y1 = uY1, tA, tB;
  if (abs(rd.y) < 1e-4) { if (camPos.y < y0 || camPos.y > y1) { gl_FragColor = vec4(0., 0., 0., uK); return; } tA = 0.; tB = 90000.; }
  else { float ta = (y0 - camPos.y) / rd.y, tb = (y1 - camPos.y) / rd.y; tA = max(0., min(ta, tb)); tB = max(ta, tb); }
  tB = min(tB, min(tScene, 95000.));
  vec3 col = vec3(0.); float T = 1.;
  if (tB > tA) {
    float cosT = dot(rd, sunDir);
    float ph = mix(hg(cosT, .62), hg(cosT, -.25), .35) * 4. * 3.14159 * .55 + .45;
    vec3 sunC = vec3(1.0, .93, .82) * 11.0;
    float j = fract(hash(gl_FragCoord.xy) + uJit);
    float layTop = max(uLay[0].z > 0. && uLay[0].w < .5 ? uLay[0].y + 150. : 0., uLay[1].z > 0. && uLay[1].w < .5 ? uLay[1].y + 150. : 0.);   // dünne Nebelschicht nicht überspringen
    float t = tA + (camPos.y < layTop ? 45. : 200.) * j, fineUntil = -1.;
    for (int i = 0; i < 700; i++) {
      if (t > tB || T < .01) break;
      vec3 p = camPos + rd * t;
      float dl, lk2; float sh = max(max(wallShape(p, dl), lensShape(p)), uCuN > 0. ? max(cuShape(p), rainShape(p)) : 0.); sh = max(sh, layShape(p, lk2));
      if (t > fineUntil) {
        if (sh <= .001) { t += (p.y < layTop ? 45. : 200.) * uStepK; continue; }
        t = max(tA, t - 200. * uStepK); fineUntil = t + 400. * uStepK; continue;
      }
      float dt = (38. + t * .0016) * uStepK;
      if (sh > .001) {
        fineUntil = t + 400. * uStepK;
        float isL; float s = density(p, uStepK < 1.6, isL);
        if (s > .002) {
          float sig = s * (isL > .5 ? .012 : .018);
          float od = 0.; float ls = 100.; vec3 lp = p;
          for (int k = 0; k < 6; k++) { if (float(k) >= uLight) break; lp += sunDir * ls; float il; od += density(lp, false, il) * ls * (il > .5 ? .012 : .018); ls *= 1.75 * (6. / uLight); }
          float Tl = exp(-od); Tl = max(Tl, .42 * exp(-od * .12));
          float powder = 1. - exp(-sig * 300.);
          float hgt = clamp((p.y - 1500.) / 5000., 0., 1.);
          vec3 amb = mix(vec3(.46,.52,.64), vec3(.74,.83,.97), hgt) * 3.4;
          if (uCuN > 0.) { float rn = rainShape(p); amb *= 1. - .55 * clamp(rn * 2., 0., 1.); Tl *= 1. - .7 * clamp(rn * 2., 0., 1.); amb *= mix(1., .55, cuDeep(p)); }
          vec3 Ls = sunC * Tl * ph * mix(.6, 1., powder) + amb;
          Ls = mix(uFog * 1.9, Ls, exp(-pow(t * uFogD, 2.)));
          float Ts = exp(-sig * dt);
          if (uFlash.w > 0.) Ls += vec3(.8,.85,1.) * uFlash.w * 60. * exp(-length(p - uFlash.xyz) / 2500.);
          col += T * (1. - Ts) * Ls;
          T *= Ts;
        }
      }
      t += dt;
    }
  }
  gl_FragColor = vec4(col * .135, T) * uK;
}`;

const COMP_FRAG = /* glsl */`
#include <packing>
uniform sampler2D tColor, tDepth, tCloud; uniform vec2 uCRes; uniform float near, far; varying vec2 vUv;
float lin(float d){ return d >= 1. ? 1e7 : -perspectiveDepthToViewZ(d, near, far); }
void main(){
  vec3 sc = texture2D(tColor, vUv).rgb;
  float d0 = lin(texture2D(tDepth, vUv).r);
  vec2 cp = vUv * uCRes - .5, b = floor(cp), f = cp - b;
  vec4 acc = vec4(0.); float wsum = 0.;
  for (int j = 0; j < 2; j++) for (int i = 0; i < 2; i++) {
    vec2 c = (b + vec2(i, j) + .5) / uCRes;
    float dc = lin(texture2D(tDepth, c).r);
    float wb = (i == 0 ? 1. - f.x : f.x) * (j == 0 ? 1. - f.y : f.y);
    float w = wb / (1e-3 + abs(dc - d0) / max(d0, 1.) * 40.) + 1e-5;
    acc += texture2D(tCloud, c) * w; wsum += w;
  }
  vec4 cl = acc / wsum;
  gl_FragColor = vec4(sc * cl.a + cl.rgb, 1.);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

const FLOW_VS = /* glsl */`
attribute vec3 tang; attribute vec2 sl; attribute float side, kind, off;
uniform vec2 uRes; uniform float uWidth;
varying vec2 vSl; varying float vKind, vOff, vDist, vSide;
void main(){
  vec4 a = projectionMatrix * modelViewMatrix * vec4(position, 1.);
  vec4 b = projectionMatrix * modelViewMatrix * vec4(position + normalize(tang) * 10., 1.);
  vec2 dir = normalize((b.xy / b.w - a.xy / a.w) * uRes); vec2 nrm = vec2(-dir.y, dir.x);
  float w = uWidth * (kind > 3.5 ? .7 : kind > 2.5 ? 1.15 : kind > 1.5 ? 1.25 : 1.);
  a.xy += nrm * side * w / uRes * a.w * 2.;
  gl_Position = (a.w < 8. || b.w < 8.) ? vec4(3., 3., 3., 1.) : a;
  vSl = sl; vKind = kind; vOff = off; vSide = side; vDist = length((modelViewMatrix * vec4(position,1.)).xyz);
}`;
const FLOW_FS = /* glsl */`
uniform float uTime, uFogD, uLocal; uniform vec4 uShow;
varying vec2 vSl; varying float vKind, vOff, vDist, vSide;
void main(){
  float speed = vKind > 4.5 ? 4.5 : vKind > 3.5 ? 6.5 : vKind > 2.5 ? 11. : vKind > 1.5 ? 8. : 13.;
  float period = vKind > 4.5 ? 34. : vKind > 3.5 ? 110. : vKind > 2.5 ? 650. : vKind > 1.5 ? 900. : vKind > .5 ? 420. : 1600.;
  period = min(period, max(vSl.y * .6, 40.));   // kurze Linien (Rotor, Kante): kürzere Pulse
  float ph = fract((vSl.x - uTime * speed) / period + vOff);
  float tail = smoothstep(vKind > .5 && vKind < 1.5 || vKind > 2.5 && vKind < 3.5 || vKind > 4.5 ? .7 : .45, .97, ph) * (1. - smoothstep(.975, 1., ph));
  float eL = min(vKind > 4.5 ? 25. : vKind > 3.5 ? 60. : 600., vSl.y * .2); float ends = smoothstep(0., eL, vSl.x) * (1. - smoothstep(vSl.y - eL * 1.5, vSl.y, vSl.x));
  float edge = 1. - smoothstep(.35, 1., abs(vSide));
  float show = vKind < .5 ? uShow.x : vKind < 1.5 ? uShow.y : vKind < 2.5 ? uShow.z : vKind < 3.5 ? uShow.w : uLocal;
  vec3 c = vKind > 1.5 && vKind < 2.5 ? vec3(1., .32, .45) : vKind > 3.5 ? vec3(.85, .93, 1.) : vKind > 2.5 ? vec3(1., .72, .35) : vec3(.62, .88, 1.);
  float a = tail * tail * ends * show * (.35 + .65 * edge) * .95 * exp(-pow(vDist * uFogD * 1.3, 2.));
  if (a < .003) discard;
  gl_FragColor = vec4(c * (1. + 1.5 * pow(ph, 8.)), a);
}`;

function ribbonGeo(list) {
  const P = [], T = [], S = [], SIDE = [], K = [], OFF = [], idx = []; let base = 0, seed = 11;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (const L of list) {
    const p = L.pts, n = p.length / 3; if (n < 4) continue;
    let s = 0; const off = rnd() * 10, start = S.length;
    for (let i = 0; i < n; i++) {
      const a = Math.max(0, i - 1), b = Math.min(n - 1, i + 1);
      if (i > 0) s += Math.hypot(p[i * 3] - p[i * 3 - 3], p[i * 3 + 1] - p[i * 3 - 2], p[i * 3 + 2] - p[i * 3 - 1]);
      for (const sd of [-1, 1]) { P.push(p[i * 3], p[i * 3 + 1], p[i * 3 + 2]); T.push(p[b * 3] - p[a * 3], p[b * 3 + 1] - p[a * 3 + 1], p[b * 3 + 2] - p[a * 3 + 2]); S.push(s, 0); SIDE.push(sd); K.push(L.kind); OFF.push(off); }
      if (i < n - 1) { const q = base + i * 2; idx.push(q, q + 1, q + 2, q + 1, q + 3, q + 2); }
    }
    for (let i = start + 1; i < S.length; i += 2) S[i] = s;
    base += n * 2;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('tang', new THREE.Float32BufferAttribute(T, 3));
  g.setAttribute('sl', new THREE.Float32BufferAttribute(S, 2)); g.setAttribute('side', new THREE.Float32BufferAttribute(SIDE, 1));
  g.setAttribute('kind', new THREE.Float32BufferAttribute(K, 1)); g.setAttribute('off', new THREE.Float32BufferAttribute(OFF, 1));
  g.setIndex(idx); return g;
}

// ---------- Montieren ----------
export function mount(el, id, opts = {}) {
  const S = SCENES[id];
  el.classList.add('l3d', 'l3d-real');
  el.innerHTML = `<canvas class="l3d-cv"></canvas><div class="l3d-lbls" aria-hidden="true"></div>
    <div class="l3d-cap"><b class="l3d-h"></b><span class="l3d-p"></span></div>
    <div class="l3d-bar"><button type="button" class="l3d-play" aria-label="Abspielen oder anhalten">❚❚</button>
      <input class="l3d-rng" type="range" min="0" max="${Math.round(S.dur * 100)}" value="0" aria-label="Zeit">
      <button type="button" class="l3d-slow" aria-pressed="false">Zeitlupe</button></div>
    <div class="l3d-hint">Ziehen dreht · zwei Finger zoomen</div>
    <div class="l3d-load">Gelände wird geladen …</div>
    <div class="l3d-src">Gelände: swisstopo · Wind: AFC-Geländemodell</div>`;
  let dead = false, H = null;
  const handle = { destroy() { dead = true; H?.destroy(); }, seek(t) { H?.seek(t); }, get ready() { return !!H; }, scene: id, real: true };
  handle.whenReady = loadWorld().then(async w => { const windAt = await w.windFor(S.wind || 'sued'); if (dead || !el.isConnected) return; H = build(el, S, { ...w, windAt }, opts); el.querySelector('.l3d-load')?.remove(); return handle; });
  handle.whenReady.catch(() => { if (!dead) el.querySelector('.l3d-load').textContent = 'Das Gelände lädt gerade nicht. Später nochmals versuchen.'; });
  return handle;
}

function build(el, S, W, opts) {
  const phone = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
  const Q = opts.quality || (phone ? 'lo' : 'mid');      // 'lo' Telefon, 'mid' Rechner, 'hi' Video
  const cv = el.querySelector('canvas'), lblBox = el.querySelector('.l3d-lbls');
  const renderer = new THREE.WebGLRenderer({ canvas: cv, antialias: false, powerPreference: 'high-performance', preserveDrawingBuffer: !!opts.capture });
  renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = S.exposure ?? 0.7;
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFShadowMap;
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(50, 1, 4, 160000);
  const { ll, hAt, gAt, crestAt, windAt, WM, HM, NX, NY, RES, H } = W;

  // Sonne
  const sunDir = new THREE.Vector3();
  let sunKey = '', shadowN0 = 0, lightsReady = false, sunI = 3.1, sunK = 1;
  const sunCol = new THREE.Color();
  function setSun(azD, elD) {
    const k = azD.toFixed(1) + '/' + elD.toFixed(1); if (k === sunKey) return; sunKey = k;
    const az = THREE.MathUtils.degToRad(azD), e = THREE.MathUtils.degToRad(elD);
    sunDir.set(Math.sin(az) * Math.cos(e), Math.sin(e), -Math.cos(az) * Math.cos(e)).normalize();
    if (lightsReady) {
      su.sunPosition.value.copy(sunDir).multiplyScalar(1000); sun.position.copy(sunDir).multiplyScalar(40000);
      // tiefe Sonne: wärmer und schwächer
      const low = 1 - ss(4, 30, elD); sunCol.setRGB(1, .945 - .25 * low, .86 - .45 * low); sun.color.copy(sunCol); sunI = 3.1 * (.35 + .65 * ss(-1, 14, elD)); sun.intensity = sunI * sunK;
      shadowN0 = 0;
    }
  }
  setSun(S.sun?.az ?? 205, S.sun?.el ?? 18);
  const sky = new Sky(); sky.scale.setScalar(150000);
  const su = sky.material.uniforms; su.turbidity.value = S.turbidity ?? 1.6; su.rayleigh.value = 1.05; su.mieCoefficient.value = .0025; su.mieDirectionalG.value = .86; su.sunPosition.value.copy(sunDir).multiplyScalar(1000); su.cloudCoverage.value = 0;
  scene.add(sky);
  const FOG = new THREE.Color(...(S.fog || [.52, .66, .86])), FOGD = S.fogD ?? 1.25e-5;
  scene.fog = new THREE.FogExp2(FOG, FOGD);
  const sun = new THREE.DirectionalLight(0xfff1dc, 3.1); sun.castShadow = true;
  const shadowN = Q === 'lo' ? 2048 : 4096; sun.shadow.mapSize.set(shadowN, shadowN);
  Object.assign(sun.shadow.camera, { left: -34000, right: 34000, top: 34000, bottom: -34000, near: 1000, far: 90000 }); sun.shadow.camera.updateProjectionMatrix();
  sun.shadow.bias = -.0004; sun.shadow.normalBias = 25;
  scene.add(sun, sun.target, new THREE.HemisphereLight(0xa9c6ee, 0x6b6050, 1.15));
  lightsReady = true; sunKey = ''; setSun(S.sun?.az ?? 205, S.sun?.el ?? 18);

  // Gelände
  const step = Q === 'hi' ? 1 : Q === 'mid' ? 2 : 3;
  const nTex = (() => {
    const d = new Uint8Array(NX * NY * 4);
    for (let j = 0; j < NY; j++) for (let i = 0; i < NX; i++) {
      const k = j * NX + i, hx = H[j * NX + Math.min(NX - 1, i + 1)] - H[j * NX + Math.max(0, i - 1)], hz = H[Math.min(NY - 1, j + 1) * NX + i] - H[Math.max(0, j - 1) * NX + i];
      let nx = -hx / (2 * RES), nz = -hz / (2 * RES), ny = 1; const l = Math.hypot(nx, ny, nz);
      d[k * 4] = (nx / l * .5 + .5) * 255; d[k * 4 + 1] = (ny / l * .5 + .5) * 255; d[k * 4 + 2] = (nz / l * .5 + .5) * 255; d[k * 4 + 3] = 255;
    }
    const t = new THREE.DataTexture(d, NX, NY, THREE.RGBAFormat); t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.anisotropy = 8; t.needsUpdate = true; return t;
  })();
  const geo = (() => {
    const nx = Math.floor((NX - 1) / step) + 1, ny = Math.floor((NY - 1) / step) + 1, pos = new Float32Array(nx * ny * 3);
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) { const k = (j * nx + i) * 3; pos[k] = -WM / 2 + i * step * RES; pos[k + 1] = H[(j * step) * NX + i * step]; pos[k + 2] = -HM / 2 + j * step * RES; }
    const idx = new Uint32Array((nx - 1) * (ny - 1) * 6); let q = 0;
    for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) { const a = j * nx + i, b = a + 1, c = a + nx, d = c + 1; idx[q++] = a; idx[q++] = c; idx[q++] = b; idx[q++] = b; idx[q++] = c; idx[q++] = d; }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setIndex(new THREE.BufferAttribute(idx, 1)); g.computeVertexNormals(); g.computeBoundingSphere(); return g;
  })();
  const tMat = new THREE.MeshStandardMaterial({ roughness: .93, metalness: 0 });
  const tUni = { uHeat: { value: 0 }, uSunD: { value: sunDir }, uDim: { value: new THREE.Vector2() }, uCuS: { value: Array.from({ length: 16 }, () => new THREE.Vector4()) }, uCuA: { value: new Array(16).fill(0) }, uCuSN: { value: 0 } };
  tMat.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, tUni); sh.uniforms.uNorm = { value: nTex }; sh.uniforms.uSize = { value: new THREE.Vector2(WM, HM) }; sh.uniforms.uSnow = { value: S.snow ?? 1550 }; sh.uniforms.uSummer = { value: S.summer ? 1 : 0 };
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vWPos;').replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvWPos = (modelMatrix * vec4(transformed,1.0)).xyz;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nuniform float uSnow, uSummer, uHeat; uniform vec3 uSunD; uniform vec2 uDim; uniform vec4 uCuS[16]; uniform float uCuA[16]; uniform float uCuSN;\n' + TERRAIN_GLSL).replace('#include <color_fragment>', TERRAIN_COLOR)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, .55, snow*.6); roughnessFactor = mix(roughnessFactor, .07, lake);')
      .replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\n{ vec3 nn = nW; nn.xz += (vec2(tn(P/7.), tn(P/7.+31.))-.5)*.10*(1.-snow); normal = normalize((viewMatrix*vec4(normalize(nn),0.)).xyz); }');
  };
  const terrain = new THREE.Mesh(geo, tMat); terrain.receiveShadow = true; terrain.castShadow = true; scene.add(terrain);

  // Wolken
  const LENS_N = 4;
  if (!NOISE) { const N = Q === 'lo' ? 64 : 96; NOISE = { N, data: noiseData(N) }; }
  const noise = new THREE.Data3DTexture(NOISE.data, NOISE.N, NOISE.N, NOISE.N); noise.format = THREE.RGBAFormat; noise.wrapS = noise.wrapT = noise.wrapR = THREE.RepeatWrapping; noise.minFilter = noise.magFilter = THREE.LinearFilter; noise.unpackAlignment = 1; noise.needsUpdate = true;
  const hTex = (() => { const d = new Uint16Array(W.CX * W.CY); for (let i = 0; i < d.length; i++) d[i] = THREE.DataUtils.toHalfFloat(W.HC[i]); const t = new THREE.DataTexture(d, W.CX, W.CY, THREE.RedFormat, THREE.HalfFloatType); t.magFilter = t.minFilter = THREE.LinearFilter; t.needsUpdate = true; return t; })();
  const cTex = (() => { const d = new Uint16Array(W.CX * 2); for (let i = 0; i < W.CX; i++) { const c = crestAt(-WM / 2 + i * W.CR); d[i * 2] = THREE.DataUtils.toHalfFloat(c[0]); d[i * 2 + 1] = THREE.DataUtils.toHalfFloat(c[1]); } const t = new THREE.DataTexture(d, W.CX, 1, THREE.RGFormat, THREE.HalfFloatType); t.magFilter = t.minFilter = THREE.LinearFilter; t.needsUpdate = true; return t; })();
  const cloudMat = new THREE.ShaderMaterial({
    uniforms: { tDepth: { value: null }, tNoise: { value: noise }, tHeight: { value: hTex }, tCrest: { value: cTex }, invPV: { value: new THREE.Matrix4() }, camPos: { value: new THREE.Vector3() }, sunDir: { value: sunDir }, uSize: { value: new THREE.Vector2(WM, HM) },
      uJit: { value: 0 }, uK: { value: 1 }, uTime: { value: 0 }, uGrow: { value: 1 }, uFogD: { value: FOGD }, uWall: { value: 0 }, uStepK: { value: Q === 'lo' ? 2.2 : Q === 'mid' ? 1.4 : 1 }, uLight: { value: Q === 'lo' ? 3 : Q === 'mid' ? 4 : 6 }, uFog: { value: FOG },
      uCu: { value: Array.from({ length: 16 }, () => new THREE.Vector4()) }, uCuB: { value: Array.from({ length: 16 }, () => new THREE.Vector4()) }, uCuN: { value: 0 }, uY0: { value: 1500 }, uY1: { value: 7600 },
      uLay: { value: [new THREE.Vector4(), new THREE.Vector4()] }, uFlash: { value: new THREE.Vector4() },
      uLens: { value: Array.from({ length: LENS_N }, () => new THREE.Vector4()) }, uLensR: { value: Array.from({ length: LENS_N }, () => new THREE.Vector4()) } },
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }', fragmentShader: CLOUD_FRAG(LENS_N), depthTest: false, depthWrite: false,
    blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneFactor, transparent: true
  });
  const compMat = new THREE.ShaderMaterial({ uniforms: { tColor: { value: null }, tDepth: { value: null }, tCloud: { value: null }, uCRes: { value: new THREE.Vector2() }, near: { value: 1 }, far: { value: 1 } },
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }', fragmentShader: COMP_FRAG, depthTest: false, depthWrite: false });
  const quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const qScene = m => { const s = new THREE.Scene(), q = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), m); q.frustumCulled = false; s.add(q); return s; };
  const cloudScene = qScene(cloudMat), compScene = qScene(compMat);

  // Wind
  const flowMat = new THREE.ShaderMaterial({ uniforms: { uTime: { value: 0 }, uRes: { value: new THREE.Vector2(1, 1) }, uWidth: { value: 1.45 }, uShow: { value: new THREE.Vector4() }, uLocal: { value: 0 }, uFogD: { value: FOGD } },
    vertexShader: FLOW_VS, fragmentShader: FLOW_FS, transparent: true, depthWrite: false, side: THREE.DoubleSide });

  // Szene aufbauen
  const E = { THREE, scene, ll, hAt, gAt, crestAt, windAt, W, WM, HM, ss, s5, win, clamp, V3: (lat, lon, y) => { const p = ll(lat, lon); return new THREE.Vector3(p.x, y, p.z); },
    flow(lines) { const m = new THREE.Mesh(ribbonGeo(lines), flowMat); m.frustumCulled = false; m.renderOrder = 5; scene.add(m); return m; },
    glider(o) { const g = buildGlider(o); scene.add(g); return g; },
    reserve(o) { const g = buildReserve(o); scene.add(g); return g; },
    trees(lat, lon, radius, n, avoid = []) {   // Nadel- und Laubbäume im Talboden und an flachen Hängen rund um einen Ort
      const c = ll(lat, lon); let sd = 31; const rnd = () => (sd = (sd * 16807) % 2147483647) / 2147483647;
      const M = [], m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3(), ps = new THREE.Vector3();
      for (let k = 0; k < n * 6 && M.length < n; k++) {
        const a = rnd() * 6.283, r = Math.sqrt(rnd()) * radius, x = c.x + Math.cos(a) * r, z = c.z + Math.sin(a) * r, h = hAt(x, z);
        if (Math.abs(h - 558) < 1.5 || Math.abs(h - 564) < 1.5 || avoid.some(v => Math.hypot(x - v[0], z - v[1]) < v[2])) continue;
        const g = Math.hypot(hAt(x + 10, z) - hAt(x - 10, z), hAt(x, z + 10) - hAt(x, z - 10)) / 20;
        const cl = Math.sin(x * .004) * Math.cos(z * .005) + Math.sin(x * .013 + z * .009) * .5;     // Waldstücke und Hecken
        if (g > .9 || (g < .2 && cl < .55 && rnd() > .04)) continue;
        const s2 = 9 + rnd() * 14; ps.set(x, h - .5, z); sc.set(s2 * .32, s2, s2 * .32); m4.compose(ps, q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), rnd() * 6), sc); M.push(m4.clone());
      }
      const geo = new THREE.ConeGeometry(1, 1, 7); geo.translate(0, .62, 0);
      const mesh = new THREE.InstancedMesh(geo, new THREE.MeshStandardMaterial({ color: 0x1d3420, roughness: .95 }), M.length);
      M.forEach((m, i) => { mesh.setMatrixAt(i, m); mesh.setColorAt(i, new THREE.Color().setHSL(.3 + rnd() * .06, .35 + rnd() * .2, .08 + rnd() * .07)); });
      mesh.castShadow = false; mesh.receiveShadow = true; scene.add(mesh); return mesh;   // Schattenkarte zu grob für Bäume (Treppenmuster)
    } };
  const sc = S.setup(E);
  cloudMat.uniforms.uWall.value = sc.wall ? 1 : 0;

  // Beschriftungen
  const lbls = (sc.labels || []).map(L => { const e = document.createElement('div'); e.className = 'l3d-pin ' + (L.cls || ''); e.innerHTML = `<b>${L.txt}</b><i></i>`; lblBox.appendChild(e); return { ...L, el: e }; });
  const _v = new THREE.Vector3();

  // Bedienung (wie die bisherige 3D-Szene)
  const $ = s => el.querySelector(s), rng = $('.l3d-rng'), btn = $('.l3d-play'), slowB = $('.l3d-slow');
  const T_END = S.dur, cam = { az: 0, el: 0, zoom: 1 };
  let t = opts.t ?? 0, playing = !opts.paused && !opts.capture, slow = false, last = performance.now(), raf = 0, dead = false;
  const reduce = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (reduce && opts.t == null) { playing = false; t = S.still ?? T_END * .45; }
  btn.onclick = () => { if (t >= T_END - .01) t = 0; playing = !playing; last = performance.now(); sync(); };
  slowB.onclick = () => { slow = !slow; slowB.setAttribute('aria-pressed', String(slow)); };
  rng.oninput = () => { t = rng.value / 100; playing = false; sync(); frame(); };
  function sync() { btn.textContent = playing ? '❚❚' : '▶'; }
  sync();
  const ptrs = new Map(); let pinch0 = 0, zoom0 = 1;
  cv.addEventListener('pointerdown', e => { cv.setPointerCapture(e.pointerId); ptrs.set(e.pointerId, [e.clientX, e.clientY]); if (ptrs.size === 2) { const [a, b] = [...ptrs.values()]; pinch0 = Math.hypot(a[0] - b[0], a[1] - b[1]); zoom0 = cam.zoom; } });
  cv.addEventListener('pointermove', e => {
    const p = ptrs.get(e.pointerId); if (!p) return;
    if (ptrs.size === 1) { cam.az -= (e.clientX - p[0]) * .006; cam.el = clamp(cam.el + (e.clientY - p[1]) * .004, -.35, .6); }
    ptrs.set(e.pointerId, [e.clientX, e.clientY]);
    if (ptrs.size === 2) { const [a, b] = [...ptrs.values()]; const d = Math.hypot(a[0] - b[0], a[1] - b[1]); if (pinch0) cam.zoom = clamp(zoom0 * pinch0 / d, .4, 2.5); }
    if (!playing) frame();
  });
  const up = e => { ptrs.delete(e.pointerId); pinch0 = 0; };
  cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
  cv.addEventListener('wheel', e => { e.preventDefault(); cam.zoom = clamp(cam.zoom * Math.exp(e.deltaY * .001), .4, 2.5); if (!playing) frame(); }, { passive: false });

  // Auflösung passt sich an (Telefone starten tiefer)
  const dprMax = opts.dpr ?? Math.min(phone ? 1.5 : 2, window.devicePixelRatio || 1);
  let dpr = opts.dpr ?? (phone ? 1 : Math.min(1.5, dprMax)), slowN = 0, fastN = 0;
  function adapt(ms) {
    if (opts.dpr) return;
    if (ms > 40) { slowN++; fastN = 0; } else if (ms < 20) { fastN++; slowN = Math.max(0, slowN - 1); } else { fastN = 0; slowN = Math.max(0, slowN - 1); }
    if (slowN > 12 && dpr > .75) { dpr = Math.max(.75, dpr - .125); slowN = 0; }
    if (fastN > 180 && dpr < dprMax) { dpr = Math.min(dprMax, dpr + .15); fastN = 0; }
  }
  let RT = null, CRT = null;
  const cloudDiv = Q === 'lo' ? 3 : 2, ACC = opts.acc || 1;
  function targets(w, h) {
    if (!RT || RT.width !== w || RT.height !== h) { RT?.dispose(); RT = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, samples: Q === 'lo' ? 0 : 4 }); RT.depthTexture = new THREE.DepthTexture(w, h); RT.depthTexture.type = THREE.UnsignedIntType; }
    const cw = Math.ceil(w / cloudDiv), ch = Math.ceil(h / cloudDiv);
    if (!CRT || CRT.width !== cw || CRT.height !== ch) { CRT?.dispose(); CRT = new THREE.WebGLRenderTarget(cw, ch, { type: THREE.HalfFloatType, depthBuffer: false }); CRT.texture.minFilter = CRT.texture.magFilter = THREE.NearestFilter; }
  }
  const _pv = new THREE.Matrix4(), _off = new THREE.Vector3();
  function frame() {
    if (dead) return;
    const w = Math.max(1, Math.round(el.clientWidth * dpr)), h = Math.max(1, Math.round((cv.clientHeight || el.clientHeight) * dpr));
    if (cv.width !== w || cv.height !== h) { renderer.setSize(w, h, false); }
    camera.aspect = w / h;
    const st = sc.at(t);
    // Kamera: Szenenweg plus Drehen/Zoomen des Nutzers um den Blickpunkt
    const C = sc.cam(t, st);
    _off.copy(C.pos).sub(C.look);
    const r = _off.length() * cam.zoom, yaw = Math.atan2(_off.x, _off.z) + cam.az, pit = clamp(Math.asin(clamp(_off.y / (r / cam.zoom), -1, 1)) + cam.el, -1.3, 1.4);
    camera.position.set(C.look.x + Math.sin(yaw) * Math.cos(pit) * r, C.look.y + Math.sin(pit) * r, C.look.z + Math.cos(yaw) * Math.cos(pit) * r);
    camera.position.y = Math.max(camera.position.y, hAt(camera.position.x, camera.position.z) + (C.near < 1 ? 2 : 120));
    camera.near = C.near ?? 4; camera.fov = C.fov ?? 50; camera.updateProjectionMatrix();
    camera.lookAt(C.look); camera.updateMatrixWorld();
    // Wolken und Wind
    const cu = cloudMat.uniforms;
    cu.uGrow.value = st.grow ?? 1;
    const cus = (st.cu || []).slice(0, 16); cu.uCuN.value = cus.length; cus.forEach((c, i) => { cu.uCu.value[i].set(c.x, c.z, c.base, c.r); cu.uCuB.value[i].set(c.top, c.a, c.anvil || 0, c.rain || 0); });
    const lay = st.layers || []; for (let i = 0; i < 2; i++) { const L = lay[i]; if (L) cu.uLay.value[i].set(L.base, L.top, L.cover ?? 1, L.kind || 0); else cu.uLay.value[i].z = 0; }
    let y0 = 1500, y1 = 7600;
    for (const L of lay) { y0 = Math.min(y0, L.base - 60); y1 = Math.max(y1, L.top + 400); }
    for (const c of cus) { if (c.rain > 0) y0 = Math.min(y0, 300); y1 = Math.max(y1, (c.top || 0) + 500); }
    cu.uY0.value = y0; cu.uY1.value = y1;
    const fl = st.flash; if (fl) cu.uFlash.value.set(fl.x, fl.y, fl.z, fl.a); else cu.uFlash.value.w = 0;
    tUni.uCuSN.value = cus.length; cus.forEach((c, i) => { tUni.uCuS.value[i].set(c.x, c.z, c.base, c.r * (.6 + .4 * c.a) * (1 + (c.anvil || 0) * 1.2)); tUni.uCuA.value[i] = Math.min(1, c.a * 1.2) * (c.shade ?? 1); });
    tUni.uHeat.value = st.heat || 0; tUni.uDim.value.set(st.dim?.top ?? 0, st.dim?.k ?? 0);
    if (st.sun) setSun(st.sun.az, st.sun.el);
    sunK = st.sunK ?? 1; sun.intensity = sunI * sunK;
    const lens = st.lens || []; for (let i = 0; i < LENS_N; i++) { const L = lens[i]; if (L) { cu.uLens.value[i].set(L.x, L.y, L.z, 0); cu.uLensR.value[i].set(L.rx, L.ry, L.rz, L.a); } else cu.uLensR.value[i].w = 0; }
    const sh = st.show || [0, 0, 0, 0]; flowMat.uniforms.uShow.value.set(...sh); flowMat.uniforms.uLocal.value = st.local || 0;
    flowMat.uniforms.uTime.value = t; flowMat.uniforms.uRes.value.set(w, h);
    targets(w, h);
    renderer.shadowMap.autoUpdate = shadowN0++ < 2;
    renderer.setRenderTarget(RT); renderer.render(scene, camera);
    cu.tDepth.value = RT.depthTexture; _pv.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse); cu.invPV.value.copy(_pv).invert(); cu.camPos.value.copy(camera.position); cu.uTime.value = st.cloudTime ?? t;
    renderer.setRenderTarget(CRT); renderer.setClearColor(0x000000, 0); renderer.clear();
    renderer.autoClear = false; cu.uK.value = 1 / ACC;
    for (let i = 0; i < ACC; i++) { cu.uJit.value = (i * .618 + (opts.capture ? t * 3.7 : 0)) % 1; renderer.render(cloudScene, quadCam); }
    renderer.autoClear = true; renderer.setRenderTarget(null);
    const c = compMat.uniforms; c.tColor.value = RT.texture; c.tDepth.value = RT.depthTexture; c.tCloud.value = CRT.texture; c.uCRes.value.set(CRT.width, CRT.height); c.near.value = camera.near; c.far.value = camera.far;
    renderer.render(compScene, quadCam);
    // Beschriftungen
    const Wc = el.clientWidth, Hc = cv.clientHeight || el.clientHeight;
    for (const L of lbls) {
      const a = win(t, L.t0, L.t1, .5); if (a <= 0) { L.el.style.opacity = 0; continue; }
      _v.copy(L.at(st)).project(camera);
      if (_v.z > 1 || Math.abs(_v.x) > 1.2 || Math.abs(_v.y) > 1.2) { L.el.style.opacity = 0; continue; }
      const x = (_v.x * .5 + .5) * Wc, y = (-_v.y * .5 + .5) * Hc, hw = L.el.offsetWidth / 2, xc = clamp(x, hw + 6, Wc - hw - 6);
      L.el.style.transform = `translate(${xc - hw}px, ${y - L.el.offsetHeight}px)`; L.el.style.opacity = a;
    }
    // Schritt-Text
    let stp = S.steps[0]; for (const x of S.steps) if (t >= x.t) stp = x;
    const hEl = $('.l3d-h'), pEl = $('.l3d-p'), hTxt = `${S.steps.indexOf(stp) + 1}. ${stp.h}`;
    if (hEl.textContent !== hTxt) { hEl.textContent = hTxt; pEl.textContent = stp.p; }
    if (document.activeElement !== rng) rng.value = Math.round(t * 100);
    el.dataset.step = String(S.steps.indexOf(stp));
  }
  let seen = true;
  const io = typeof IntersectionObserver === 'function' ? new IntersectionObserver(es => { seen = es.at(-1).isIntersecting; }) : null;
  io?.observe(el);
  function loop(now) {
    if (dead) return;
    if (!el.isConnected) { destroy(); return; }
    const ms = now - last, dt = Math.min(.05, ms / 1000); last = now;
    if (!seen || document.hidden || !el.clientWidth) { raf = requestAnimationFrame(loop); return; }
    if (playing && ms < 300) adapt(ms);
    if (playing) { t += dt * (slow ? .33 : 1); if (t >= T_END) { t = opts.loop === false ? T_END : 0; if (opts.loop === false) playing = false; sync(); } }
    frame();
    raf = requestAnimationFrame(loop);
  }
  function destroy() {
    dead = true; io?.disconnect(); cancelAnimationFrame(raf);
    scene.traverse(o => { o.geometry?.dispose(); const m = o.material; if (m) (Array.isArray(m) ? m : [m]).forEach(x => x.dispose()); });
    for (const t of [nTex, noise, hTex, cTex]) t.dispose();
    RT?.dispose(); CRT?.dispose(); renderer.dispose(); renderer.forceContextLoss();
  }
  frame();
  if (!opts.capture) raf = requestAnimationFrame(loop);
  return { destroy, seek(x) { t = clamp(x, 0, T_END); frame(); }, play() { playing = true; last = performance.now(); sync(); }, pause() { playing = false; sync(); }, get t() { return t; }, duration: T_END, steps: S.steps };
}
