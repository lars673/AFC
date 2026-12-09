/**
 * AFC Föhn-Muster: Föhn im Berner Oberland mit echtem Gelände (swissALTI3D über Terrarium-Kacheln, 20 m),
 * Föhnmauer und Linsenwolken als Volumenwolken, Wind aus dem eigenen Geländemodell (WindNinja/OpenFOAM, Süd)
 * und ein Gleitschirm im Lee. Three.js (MIT). Zeitachse deterministisch: window.FOEHN.at(t) zeichnet Sekunde t.
 * URL: ?t=12 (Standbild), ?play=1 (abspielen), ?q=hi|lo.
 */
import * as THREE from 'three';
import { Sky } from 'three/addons/objects/Sky.js';
import { buildGlider } from '/proto/foehn/glider.js';

const Q = new URLSearchParams(location.search);
const HI = Q.get('q') !== 'lo';
const DUR = 36;

// ---------- Daten ----------
async function getBin(u) { const r = await fetch(u); if (!r.ok) throw new Error(u); return r.arrayBuffer(); }
async function getJson(u) { const r = await fetch(u); if (!r.ok) throw new Error(u); return r.json(); }

const [TM, tbuf, WM, wbuf] = await Promise.all([
  getJson('/proto/foehn/terrain-20.json'), getBin('/proto/foehn/terrain-20.bin'),
  getJson('/proto/foehn/wind-s.json'), getBin('/proto/foehn/wind-s.bin')
]);
const NX = TM.nx, NY = TM.ny, RES = TM.res, WM_ = (NX - 1) * RES, HM_ = (NY - 1) * RES;
const H = new Float32Array(NX * NY); { const u = new Uint16Array(tbuf); for (let i = 0; i < H.length; i++) H[i] = u[i] * TM.scale; }
const WIND = new Float32Array(wbuf);

/** Weltkoordinaten: x nach Osten, z nach Süden (Meter, Mitte = 0), y = Höhe über Meer. */
function ll(lat, lon) { return { x: (lon - TM.W) * TM.mlon - WM_ / 2, z: (TM.N - lat) * TM.mlat - HM_ / 2 }; }
function hAt(x, z) {
  const fx = Math.min(NX - 1.001, Math.max(0, (x + WM_ / 2) / RES)), fz = Math.min(NY - 1.001, Math.max(0, (z + HM_ / 2) / RES));
  const i = fx | 0, j = fz | 0, tx = fx - i, tz = fz - j, k = j * NX + i;
  return (H[k] * (1 - tx) + H[k + 1] * tx) * (1 - tz) + (H[k + NX] * (1 - tx) + H[k + NX + 1] * tx) * tz;
}
function windAt(x, z) {   // Geländewind bei Südanströmung: [u Ost, v Nord] als Vielfaches der Anströmung
  const fx = Math.min(WM.nx - 1.001, Math.max(0, (x + WM_ / 2) / WM.res)), fz = Math.min(WM.ny - 1.001, Math.max(0, (z + HM_ / 2) / WM.res));
  const i = fx | 0, j = fz | 0, tx = fx - i, tz = fz - j;
  const g = (ii, jj, c) => WIND[((jj * WM.nx) + ii) * 2 + c];
  const b = c => (g(i, j, c) * (1 - tx) + g(i + 1, j, c) * tx) * (1 - tz) + (g(i, j + 1, c) * (1 - tx) + g(i + 1, j + 1, c) * tx) * tz;
  return [b(0), b(1)];
}

// grob geglättetes Gelände (für Strömung und Kamm)
function smoothGrid(src, nx, ny, r) {
  const a = new Float32Array(nx * ny), b = new Float32Array(nx * ny);
  for (let j = 0; j < ny; j++) { let s = 0; const row = j * nx; for (let i = -r; i <= r; i++) s += src[row + Math.min(nx - 1, Math.max(0, i))];
    for (let i = 0; i < nx; i++) { a[row + i] = s / (2 * r + 1); s += src[row + Math.min(nx - 1, i + r + 1)] - src[row + Math.max(0, i - r)]; } }
  for (let i = 0; i < nx; i++) { let s = 0; for (let j = -r; j <= r; j++) s += a[Math.min(ny - 1, Math.max(0, j)) * nx + i];
    for (let j = 0; j < ny; j++) { b[j * nx + i] = s / (2 * r + 1); s += a[Math.min(ny - 1, j + r + 1) * nx + i] - a[Math.max(0, j - r) * nx + i]; } }
  return b;
}
// 100-m-Raster für Shader und Strömung
const CN = 5, CX = Math.floor((NX - 1) / CN) + 1, CY = Math.floor((NY - 1) / CN) + 1, CR = RES * CN;
const HC = new Float32Array(CX * CY);
for (let j = 0; j < CY; j++) for (let i = 0; i < CX; i++) HC[j * CX + i] = H[(j * CN) * NX + i * CN];
const HS1 = smoothGrid(HC, CX, CY, 4), HS2 = smoothGrid(HC, CX, CY, 12);
function gAt(G, x, z) {
  const fx = Math.min(CX - 1.001, Math.max(0, (x + WM_ / 2) / CR)), fz = Math.min(CY - 1.001, Math.max(0, (z + HM_ / 2) / CR));
  const i = fx | 0, j = fz | 0, tx = fx - i, tz = fz - j, k = j * CX + i;
  return (G[k] * (1 - tx) + G[k + 1] * tx) * (1 - tz) + (G[k + CX] * (1 - tx) + G[k + CX + 1] * tx) * tz;
}

// Hauptkamm (Wasserscheide Jungfrau–Mönch–Fiescherhörner): je x die Lage des höchsten geglätteten Punkts im Band
const crest = []; {
  const zN = ll(46.62, 8).z, zS = ll(46.47, 8).z;
  for (let i = 0; i < CX; i++) {
    const x = -WM_ / 2 + i * CR; let best = -1, bz = 0;
    for (let z = zN; z <= zS; z += 50) { const h = gAt(HS1, x, z); if (h > best) { best = h; bz = z; } }
    crest.push([bz, best]);
  }
  for (let pass = 0; pass < 80; pass++) for (let i = 1; i < CX - 1; i++) crest[i] = [(crest[i - 1][0] + crest[i][0] * 2 + crest[i + 1][0]) / 4, (crest[i - 1][1] + crest[i][1] * 2 + crest[i + 1][1]) / 4];
}
function crestAt(x) { const f = Math.min(CX - 1.001, Math.max(0, (x + WM_ / 2) / CR)), i = f | 0, t = f - i; return [crest[i][0] * (1 - t) + crest[i + 1][0] * t, crest[i][1] * (1 - t) + crest[i + 1][1] * t]; }

// ---------- Renderer ----------
const stage = document.getElementById('stage');
const renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance', preserveDrawingBuffer: true });
const DPR = Math.min(2, Number(Q.get('dpr')) || window.devicePixelRatio || 1);
renderer.setPixelRatio(DPR);
renderer.setSize(stage.clientWidth, stage.clientHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 0.7;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
stage.prepend(renderer.domElement);
document.getElementById('load').remove();

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(50, stage.clientWidth / stage.clientHeight, 3, 160000);

// Sonne: 9. Dezember, früher Nachmittag (Azimut ~205°, Höhe ~18°)
const SUN_AZ = THREE.MathUtils.degToRad(205), SUN_EL = THREE.MathUtils.degToRad(18);
const sunDir = new THREE.Vector3(Math.sin(SUN_AZ) * Math.cos(SUN_EL), Math.sin(SUN_EL), -Math.cos(SUN_AZ) * Math.cos(SUN_EL));
// Azimut von Nord im Uhrzeigersinn: Ost = +x, Süd = +z -> Nord = -z
sunDir.set(Math.sin(SUN_AZ) * Math.cos(SUN_EL), Math.sin(SUN_EL), -Math.cos(SUN_AZ) * Math.cos(SUN_EL)).normalize();

const sky = new Sky();
sky.scale.setScalar(150000);
const su = sky.material.uniforms;
su.turbidity.value = 1.6; su.rayleigh.value = 1.05; su.mieCoefficient.value = 0.0025; su.mieDirectionalG.value = 0.86;
su.sunPosition.value.copy(sunDir).multiplyScalar(1000); su.cloudCoverage.value = 0;
scene.add(sky);

const FOG = new THREE.Color(0.52, 0.66, 0.86);
scene.fog = new THREE.FogExp2(FOG, 1.25e-5);

const sun = new THREE.DirectionalLight(0xfff1dc, 3.1);
sun.position.copy(sunDir).multiplyScalar(40000);
sun.castShadow = true;
sun.shadow.mapSize.set(4096, 4096);
const sc = sun.shadow.camera; sc.left = -34000; sc.right = 34000; sc.top = 34000; sc.bottom = -34000; sc.near = 1000; sc.far = 90000;
sun.shadow.bias = -0.0004; sun.shadow.normalBias = 25;
scene.add(sun); scene.add(sun.target);
scene.add(new THREE.HemisphereLight(0xa9c6ee, 0x6b6050, 1.15));

// ---------- Gelände ----------
const normTex = (() => {
  const d = new Uint8Array(NX * NY * 4);
  for (let j = 0; j < NY; j++) for (let i = 0; i < NX; i++) {
    const k = j * NX + i, hx = H[j * NX + Math.min(NX - 1, i + 1)] - H[j * NX + Math.max(0, i - 1)], hz = H[Math.min(NY - 1, j + 1) * NX + i] - H[Math.max(0, j - 1) * NX + i];
    let nx = -hx / (2 * RES), nz = -hz / (2 * RES), ny = 1; const l = Math.hypot(nx, ny, nz); nx /= l; ny /= l; nz /= l;
    d[k * 4] = (nx * 0.5 + 0.5) * 255; d[k * 4 + 1] = (ny * 0.5 + 0.5) * 255; d[k * 4 + 2] = (nz * 0.5 + 0.5) * 255; d[k * 4 + 3] = 255;
  }
  const t = new THREE.DataTexture(d, NX, NY, THREE.RGBAFormat); t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.anisotropy = 8; t.needsUpdate = true; return t;
})();

function terrainGeo(step) {
  const nx = Math.floor((NX - 1) / step) + 1, ny = Math.floor((NY - 1) / step) + 1;
  const pos = new Float32Array(nx * ny * 3);
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) { const k = (j * nx + i) * 3; pos[k] = -WM_ / 2 + i * step * RES; pos[k + 1] = H[(j * step) * NX + i * step]; pos[k + 2] = -HM_ / 2 + j * step * RES; }
  const idx = new Uint32Array((nx - 1) * (ny - 1) * 6); let q = 0;
  for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) { const a = j * nx + i, b = a + 1, c = a + nx, d = c + 1; idx[q++] = a; idx[q++] = c; idx[q++] = b; idx[q++] = b; idx[q++] = c; idx[q++] = d; }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setIndex(new THREE.BufferAttribute(idx, 1)); g.computeVertexNormals(); g.computeBoundingSphere(); return g;
}

const TERRAIN_GLSL = /* glsl */`
uniform sampler2D uNorm; uniform vec2 uSize; varying vec3 vWPos;
float th(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7)))*43758.5453); }
float tn(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f); return mix(mix(th(i),th(i+vec2(1,0)),f.x), mix(th(i+vec2(0,1)),th(i+vec2(1,1)),f.x), f.y); }
float tf(vec2 p){ float s=0., a=.5; for(int i=0;i<5;i++){ s+=a*tn(p); p*=2.03; a*=.5; } return s; }
vec3 tNormal(){ vec2 uv = (vWPos.xz + uSize*.5)/uSize; return normalize(texture2D(uNorm, uv).xyz*2.-1.); }
`;

const terrainMat = new THREE.MeshStandardMaterial({ roughness: 0.93, metalness: 0 });
terrainMat.onBeforeCompile = sh => {
  sh.uniforms.uNorm = { value: normTex }; sh.uniforms.uSize = { value: new THREE.Vector2(WM_, HM_) };
  terrainMat.userData.sh = sh;
  sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vWPos;')
    .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvWPos = (modelMatrix * vec4(transformed,1.0)).xyz;');
  sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\n' + TERRAIN_GLSL)
    .replace('#include <color_fragment>', /* glsl */`
      vec3 nW = tNormal();
      float hh = vWPos.y, up = nW.y;
      vec2 P = vWPos.xz;
      float n1 = tf(P/90.), n2 = tf(P/700.), n3 = tn(P/9.), n4 = tf(P/2600.);
      // Wiese im Winter (Föhn hat Talboden ausgeapert): gelbbraun-grün
      vec3 col = mix(vec3(.105,.115,.045), vec3(.16,.15,.075), n1) * (.85+.3*n3);
      // Wald: Bänder an den Hängen 700-1850 m, Klumpen
      float forest = smoothstep(.42,.55, n2*.7+n1*.35) * smoothstep(650.,800.,hh) * (1.-smoothstep(1750.,1950.+120.*n4,hh)) * smoothstep(.55,.72,up) * (1.-smoothstep(.985,.998,up)*.7);
      col = mix(col, vec3(.020,.034,.020)*(.8+.5*n3), forest);
      // Fels: steil
      float rock = 1.-smoothstep(.62+.1*n1, .80+.06*n1, up);
      vec3 rockC = mix(vec3(.13,.12,.11), vec3(.24,.22,.20), n1) * (.75+.5*n3);
      rockC = mix(rockC, vec3(.075,.07,.07), smoothstep(.55,.8,n2)*.6);
      col = mix(col, rockC, rock);
      // Schnee: Dezember, Schneegrenze tiefer an Nordhängen, Föhn frisst Südhänge an
      float sl = 1550. + 260.*(n4-.5) + 220.*max(0., nW.z) - 160.*max(0.,-nW.z);
      float snow = smoothstep(sl, sl+260., hh) * smoothstep(.50+.08*n1, .70+.08*n1, up);
      snow *= 1. - forest*.75*(1.-smoothstep(1600.,2000.,hh));
      vec3 snowC = vec3(.80,.83,.88) * (.93+.1*n3);
      col = mix(col, snowC, snow);
      // Gletscher und hohe Firnfelder: blauer, glatter
      col = mix(col, vec3(.72,.80,.90), smoothstep(2700.,3000.,hh)*smoothstep(.75,.9,up)*.5);
      // Seen
      float lake = step(hh, 566.) * smoothstep(.996,.9995,up);
      col = mix(col, vec3(.012,.04,.055), lake);
      diffuseColor.rgb = col;
    `)
    .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, .55, snow*.6); roughnessFactor = mix(roughnessFactor, .07, lake);`)
    .replace('#include <normal_fragment_begin>', `#include <normal_fragment_begin>\n{ vec3 nn = nW; nn.xz += (vec2(tn(P/7.), tn(P/7.+31.))-.5)*.10*(1.-snow); normal = normalize((viewMatrix*vec4(normalize(nn),0.)).xyz); }`);
};
const terrain = new THREE.Mesh(terrainGeo(HI ? 1 : 2), terrainMat);
terrain.receiveShadow = true; terrain.castShadow = true;
scene.add(terrain);

// ---------- Export für Fortsetzung ----------
window.FOEHN = { THREE, scene, camera, renderer, ll, hAt, gAt, HS1, HS2, crestAt, windAt, sunDir, FOG, WM_, HM_, CX, CY, CR, HC, DUR, HI, Q, stage };


// ---------- Wolken: Rauschen (kachelbar) ----------
function noise3D(N) {
  // Perlin-Worley-artig: R = fbm-Wert * Worley, G = Worley mittel, B = Worley fein
  const P = 8, rnd = (() => { let s = 1234567; return () => (s = (s * 16807) % 2147483647) / 2147483647; })();
  const grad = new Float32Array(P * P * P * 3); for (let i = 0; i < grad.length; i += 3) { const a = rnd() * 6.283, z = rnd() * 2 - 1, r = Math.sqrt(1 - z * z); grad[i] = r * Math.cos(a); grad[i + 1] = r * Math.sin(a); grad[i + 2] = z; }
  const perlin = (x, y, z, p) => {
    const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z), xf = x - xi, yf = y - yi, zf = z - zi;
    const f = t => t * t * t * (t * (t * 6 - 15) + 10), u = f(xf), v = f(yf), w = f(zf);
    let res = 0;
    for (let c = 0; c < 8; c++) { const dx = c & 1, dy = (c >> 1) & 1, dz = (c >> 2) & 1;
      const gi = ((((xi + dx) % p + p) % p) * 73 + (((yi + dy) % p + p) % p) * 19 + (((zi + dz) % p + p) % p) * 7) % (P * P * P) * 3;
      const d = grad[gi] * (xf - dx) + grad[gi + 1] * (yf - dy) + grad[gi + 2] * (zf - dz);
      res += d * (dx ? u : 1 - u) * (dy ? v : 1 - v) * (dz ? w : 1 - w); }
    return res;
  };
  const cells = c => { const pts = new Float32Array(c * c * c * 3); for (let i = 0; i < pts.length; i++) pts[i] = rnd(); return pts; };
  const W1 = 4, W2 = 8, W3 = 16, p1 = cells(W1), p2 = cells(W2), p3 = cells(W3);
  const worley = (x, y, z, c, pts) => {   // x,y,z in [0,1)
    const X = x * c, Y = y * c, Z = z * c, xi = Math.floor(X), yi = Math.floor(Y), zi = Math.floor(Z); let m = 9;
    for (let k = -1; k <= 1; k++) for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
      const a = ((xi + i) % c + c) % c, b = ((yi + j) % c + c) % c, d = ((zi + k) % c + c) % c, q = (d * c * c + b * c + a) * 3;
      const dx = xi + i + pts[q] - X, dy = yi + j + pts[q + 1] - Y, dz = zi + k + pts[q + 2] - Z; const dd = dx * dx + dy * dy + dz * dz; if (dd < m) m = dd; }
    return 1 - Math.min(1, Math.sqrt(m));
  };
  const data = new Uint8Array(N * N * N * 4);
  for (let z = 0; z < N; z++) for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const u = x / N, v = y / N, w = z / N;
    let pf = 0, amp = 0.5, fr = 4; for (let o = 0; o < 4; o++) { pf += amp * perlin(u * fr, v * fr, w * fr, fr); amp *= 0.5; fr *= 2; }
    pf = pf * 0.5 + 0.5 + 0.5 * 0; pf = Math.min(1, Math.max(0, pf * 1.4 - 0.2));
    const w1 = worley(u, v, w, W1, p1), w2 = worley(u, v, w, W2, p2), w3 = worley(u, v, w, W3, p3);
    const wf = w1 * 0.625 + w2 * 0.25 + w3 * 0.125;
    const pw = Math.min(1, Math.max(0, (pf - (1 - wf)) / (1 - (1 - wf) + 1e-3) * 0.5 + pf * 0.5));
    const k = ((z * N + y) * N + x) * 4;
    data[k] = pw * 255; data[k + 1] = (w2 * 0.6 + w3 * 0.4) * 255; data[k + 2] = (w3 * 0.6 + worley(u, v, w, W3, p2) * 0.4) * 255; data[k + 3] = pf * 255;
  }
  const t = new THREE.Data3DTexture(data, N, N, N); t.format = THREE.RGBAFormat; t.wrapS = t.wrapT = t.wrapR = THREE.RepeatWrapping;
  t.minFilter = t.magFilter = THREE.LinearFilter; t.unpackAlignment = 1; t.needsUpdate = true; return t;
}
const NOISE = noise3D(HI ? 96 : 64);

// Höhe (100 m) und Kamm als Texturen für den Wolken-Shader
const heightTex = (() => { const d = new Uint16Array(CX * CY); for (let i = 0; i < d.length; i++) d[i] = THREE.DataUtils.toHalfFloat(HC[i]);
  const t = new THREE.DataTexture(d, CX, CY, THREE.RedFormat, THREE.HalfFloatType); t.magFilter = t.minFilter = THREE.LinearFilter; t.needsUpdate = true; return t; })();
const crestTex = (() => { const d = new Uint16Array(CX * 2); for (let i = 0; i < CX; i++) { const c = crestAt(-WM_ / 2 + i * CR); d[i * 2] = THREE.DataUtils.toHalfFloat(c[0]); d[i * 2 + 1] = THREE.DataUtils.toHalfFloat(c[1]); }
  const t = new THREE.DataTexture(d, CX, 1, THREE.RGFormat, THREE.HalfFloatType); t.magFilter = t.minFilter = THREE.LinearFilter; t.needsUpdate = true; return t; })();

// ---------- Render-Ziel und Wolken-Komposit ----------
function makeRT(w, h) {
  const rt = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, samples: 4 });
  rt.depthTexture = new THREE.DepthTexture(w, h); rt.depthTexture.type = THREE.UnsignedIntType;
  return rt;
}
let RT = makeRT(renderer.domElement.width, renderer.domElement.height);

const LENS_N = 4;
const cloudMat = new THREE.ShaderMaterial({
  uniforms: {
    tColor: { value: null }, tDepth: { value: null }, tNoise: { value: NOISE }, tHeight: { value: heightTex }, tCrest: { value: crestTex },
    invPV: { value: new THREE.Matrix4() }, camPos: { value: new THREE.Vector3() }, sunDir: { value: sunDir }, uSize: { value: new THREE.Vector2(WM_, HM_) },
    uTime: { value: 0 }, uGrow: { value: 1 }, uLens: { value: Array.from({ length: LENS_N }, () => new THREE.Vector4()) }, uLensR: { value: Array.from({ length: LENS_N }, () => new THREE.Vector4()) },
    uJit: { value: 0 }, uOut: { value: 0 }, uK: { value: 1 }, uStepK: { value: 1 }, uFog: { value: FOG }, uFogD: { value: 1.25e-5 }, uSteps: { value: HI ? 140 : 70 }, uRes: { value: new THREE.Vector2() }, uWall: { value: 1 }
  },
  vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }`,
  fragmentShader: /* glsl */`
    precision highp float; precision highp sampler3D;
    varying vec2 vUv;
    uniform sampler2D tColor, tDepth, tHeight, tCrest; uniform sampler3D tNoise;
    uniform mat4 invPV; uniform vec3 camPos, sunDir; uniform vec2 uSize, uRes;
    uniform float uOut, uK, uJit, uStepK, uTime, uGrow, uFogD, uSteps, uWall; uniform vec3 uFog;
    uniform vec4 uLens[${LENS_N}]; uniform vec4 uLensR[${LENS_N}];
    float hash(vec2 p){ return fract(sin(dot(p, vec2(12.9898,78.233)))*43758.5453); }
    vec2 W2U(vec2 xz){ return (xz + uSize*.5)/uSize; }
    float terr(vec2 xz){ return texture2D(tHeight, W2U(xz)).r; }
    vec2 crest(float x){ return texture2D(tCrest, vec2((x+uSize.x*.5)/uSize.x, .5)).rg; }
    // Grobe Form ohne Rauschen (für schnelles Überspringen)
    float wallShape(vec3 p, out float leeD){
      vec2 cr = crest(p.x); float d = cr.x - p.z; leeD = d; float hc = cr.y;
      // Unregelmässigkeit entlang des Kamms und mit der Zeit (langsam)
      vec4 nl = texture(tNoise, vec3(p.x / 14000., .37, p.z / 14000. + uTime * .0009));
      vec4 nm = texture(tNoise, vec3(p.x / 4200., .71, p.z / 4200. + uTime * .003));
      float top = max(hc + 800., 4500.) + (nl.a - .5) * 1100. + (nm.r - .5) * 500. + mix(-1300., 0., uGrow);
      float tr = terr(p.xz);
      if (p.y < tr) return 0.;
      float s;
      if (d < 0.) {
        float bot = max(tr + 60., mix(2000. + (nm.a - .5) * 500., hc - 320., smoothstep(-2600., 0., d)));
        s = smoothstep(bot, bot + 350., p.y) * (1. - smoothstep(top - 450., top + 150., p.y));
        s *= smoothstep(-24000., -12000., d);
      } else {
        float L = mix(300., 2600., uGrow) * (.55 + .9 * nl.r) ;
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
        // Umriss leicht gewellt
        float wob = (texture(tNoise, vec3(p.x / 6000., .2 + float(i) * .17, p.z / 6000.)).a - .5) * .35;
        float best = 0.;
        for (int k = 0; k < 3; k++) {
          float fk = float(k);
          vec3 qk = q - vec3(fk * .06, fk * 2.3 - 2.3, fk * -.08);
          float w = 1. - fk * .16;                 // obere Scheiben kleiner
          qk.xz /= w;
          qk.y *= qk.y < 0. ? 1.7 : 1.0;          // flache Unterseite, gewölbte Oberseite
          float e = length(vec3(qk.x, qk.y / max(.55, 1. - .45 * dot(qk.xz, qk.xz)), qk.z)) + wob;
          best = max(best, 1. - smoothstep(.70, 1., e));
        }
        s = max(s, best * R.w);
      }
      return s;
    }
    float density(vec3 p, bool fine, out float isLens){
      float leeD; float w = wallShape(p, leeD); float l = lensShape(p);
      isLens = step(w, l);
      if (w <= .001 && l <= .001) return 0.;
      // Strömung: Muster zieht mit dem Wind nach Norden (-z), im Lee zusätzlich abwärts
      float lee = smoothstep(-300., 600., leeD);
      vec3 adv = vec3(0., -lee * 5.5 * uTime, -13. * uTime);
      vec3 q = p + vec3(0., lee * 5.5 * uTime, 13. * uTime);
      vec4 n1 = texture(tNoise, q / 6500.);
      float base = n1.r;
      float dW = 0.;
      if (w > .001) {
        dW = clamp((w * 1.25 - (1. - base) * .75) * 2.2, 0., 1.);
        if (fine && dW > 0.) { vec4 n2 = texture(tNoise, q / 1300. + vec3(.31,.17,.53)); dW = clamp(dW - (1. - n2.g) * .30 * (1. - dW), 0., 1.); }
        dW *= 1. - lee * smoothstep(0., 1., clamp(leeD / 2600., 0., 1.)) * .6;
      }
      float dL = 0.;
      if (l > .001) {
        vec4 n3 = texture(tNoise, q / 2400. + vec3(.7,.2,.1));
        dL = clamp((l - (1. - n3.a) * .25) * 2.2, 0., 1.) * .7;
      }
      return max(dW, dL);
    }
    float hg(float c, float g){ float g2 = g*g; return (1. - g2) / (4.*3.14159*pow(1. + g2 - 2.*g*c, 1.5)); }
    void main(){
      vec4 sc = vec4(0.);
      float dz = texture2D(tDepth, vUv).r;
      vec4 nf = invPV * vec4(vUv*2.-1., 1., 1.); nf /= nf.w;
      vec3 rd = normalize(nf.xyz - camPos);
      float tScene = 1e9;
      if (dz < 1.) { vec4 wp = invPV * vec4(vUv*2.-1., dz*2.-1., 1.); wp /= wp.w; tScene = length(wp.xyz - camPos); }
      // Schicht 1500..7600 m
      float y0 = 1500., y1 = 7600.;
      float tA, tB;
      if (abs(rd.y) < 1e-4) { if (camPos.y < y0 || camPos.y > y1) { gl_FragColor = vec4(0., 0., 0., uK); return; } tA = 0.; tB = 90000.; }
      else { float ta = (y0 - camPos.y) / rd.y, tb = (y1 - camPos.y) / rd.y; tA = max(0., min(ta, tb)); tB = max(ta, tb); }
      tB = min(tB, min(tScene, 95000.));
      vec3 col = vec3(0.); float T = 1.;
      if (tB > tA) {
        float cosT = dot(rd, sunDir);
        float ph = mix(hg(cosT, .62), hg(cosT, -.25), .35) * 4. * 3.14159 * .55 + .45;
        vec3 sunC = vec3(1.0, .93, .82) * 11.0;
        float j = hash(gl_FragCoord.xy + uJit * 17.31);
        float t = tA + 200. * j, fineUntil = -1.;
        for (int i = 0; i < 900; i++) {
          if (t > tB || T < .01) break;
          vec3 p = camPos + rd * t;
          float dl; float sh = max(wallShape(p, dl), lensShape(p));
          if (t > fineUntil) {
            if (sh <= .001) { t += 200.; continue; }
            t = max(tA, t - 200.); fineUntil = t + 400.; continue;
          }
          float dt = (38. + t * .0016) * uStepK;
          if (sh > .001) {
            fineUntil = t + 400.;
            float isL; float s = density(p, true, isL);
            if (s > .002) {
              float sig = s * (isL > .5 ? .012 : .018);
              float od = 0.; float ls = 90.; vec3 lp = p;
              for (int k = 0; k < 6; k++) { lp += sunDir * ls; float il; od += density(lp, false, il) * ls * (il > .5 ? .012 : .018); ls *= 1.6; }
              float Tl = exp(-od); Tl = max(Tl, .42 * exp(-od * .12));
              float powder = 1. - exp(-sig * 300.);
              float hgt = clamp((p.y - 1500.) / 5000., 0., 1.);
              vec3 amb = mix(vec3(.46,.52,.64), vec3(.74,.83,.97), hgt) * 3.4;
              vec3 Ls = sunC * Tl * ph * mix(.6, 1., powder) + amb;
              float fogF = exp(-pow(t * uFogD, 2.));
              Ls = mix(uFog * 1.9 / .135 * .135, Ls, fogF);
              float Ts = exp(-sig * dt);
              col += T * (1. - Ts) * Ls;
              T *= Ts;
            }
          }
          t += dt;
        }
      }
      gl_FragColor = vec4(col * .135, T) * uK;
    }`,
  depthWrite: false, depthTest: false
});
const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), cloudMat);
const quadScene = new THREE.Scene(); quadScene.add(quad);
const quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
quad.frustumCulled = false;

const _pv = new THREE.Matrix4();
const ACC = Number(Q.get('acc') || 1);
let CRT = null;
// Zusammensetzen in voller Auflösung: Wolken (halbe Auflösung) tiefenbewusst hochrechnen
const compMat = new THREE.ShaderMaterial({
  uniforms: { tColor: { value: null }, tDepth: { value: null }, tCloud: { value: null }, uCRes: { value: new THREE.Vector2() }, near: { value: 1 }, far: { value: 1 } },
  vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }`,
  fragmentShader: /* glsl */`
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
        float wd = 1. / (1e-3 + abs(dc - d0) / max(d0, 1.) * 40.);
        float w = wb * wd + 1e-5;
        acc += texture2D(tCloud, c) * w; wsum += w;
      }
      vec4 cl = acc / wsum;
      gl_FragColor = vec4(sc * cl.a + cl.rgb, 1.);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`, depthTest: false, depthWrite: false });
const compScene = new THREE.Scene(); { const m = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), compMat); m.frustumCulled = false; compScene.add(m); }
let shadowDone = 0;
function frame(time, cloudTime = time) {
  const w = renderer.domElement.width, h = renderer.domElement.height;
  if (RT.width !== w || RT.height !== h) { RT.dispose(); RT = makeRT(w, h); }
  const cw = Math.ceil(w / 2), ch = Math.ceil(h / 2);
  if (!CRT || CRT.width !== cw || CRT.height !== ch) { CRT?.dispose(); CRT = new THREE.WebGLRenderTarget(cw, ch, { type: THREE.HalfFloatType, depthBuffer: false }); CRT.texture.minFilter = CRT.texture.magFilter = THREE.NearestFilter; }
  camera.updateMatrixWorld();
  if (window.FOEHN.flowMat) { window.FOEHN.flowMat.uniforms.uTime.value = time; window.FOEHN.flowMat.uniforms.uRes.value.set(w, h); }
  // Schatten nur am Anfang (Sonne und Gelände stehen still); der Schirm wirft keinen sichtbaren Schatten auf den fernen Boden
  renderer.shadowMap.autoUpdate = shadowDone++ < 2;
  renderer.setRenderTarget(RT);
  renderer.render(scene, camera);
  const u = cloudMat.uniforms;
  u.tDepth.value = RT.depthTexture;
  _pv.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse); u.invPV.value.copy(_pv).invert();
  u.camPos.value.copy(camera.position); u.uTime.value = cloudTime; u.uRes.value.set(cw, ch);
  renderer.setRenderTarget(CRT); renderer.setClearColor(0x000000, 0); renderer.clear();
  cloudMat.blending = THREE.CustomBlending; cloudMat.blendSrc = cloudMat.blendDst = cloudMat.blendSrcAlpha = cloudMat.blendDstAlpha = THREE.OneFactor; cloudMat.blendEquation = THREE.AddEquation; cloudMat.transparent = true; renderer.autoClear = false;
  u.uK.value = 1 / ACC;
  for (let i = 0; i < ACC; i++) { u.uJit.value = i * 0.618 + (time * 3.7) % 1; renderer.render(quadScene, quadCam); }
  renderer.autoClear = true;
  renderer.setRenderTarget(null);
  const c = compMat.uniforms; c.tColor.value = RT.texture; c.tDepth.value = RT.depthTexture; c.tCloud.value = CRT.texture; c.uCRes.value.set(cw, ch); c.near.value = camera.near; c.far.value = camera.far;
  renderer.render(compScene, quadCam);
}
Object.assign(window.FOEHN, { frame, cloudMat, sun });

// ---------- Wind: Stromlinien ----------
// Modell: oben gleichmässige Südströmung; über dem Kamm folgt die Luft dem geglätteten Gelände, im Lee stürzt die unterste
// Schicht als Fallwind ins Tal (Föhn), höhere Schichten schwingen als Leewellen (Linsenwolken auf den Wellenbergen).
// Bodennah lenkt das Geländemodell (WindNinja/OpenFOAM, Südanströmung) die Luft durch die Täler.
const LEE_WAVE = { lam: 6500, d0: 6700 };
function flowLine(x0, agl0, kind) {
  const pts = []; let x = x0, z = crestAt(x0)[0] + 9000, y = 0;
  const [, hc0] = crestAt(x0);
  for (let i = 0; i < 1400; i++) {
    const [zc, hc] = crestAt(x); const d = zc - z;
    const g1 = gAt(HS1, x, z), g2 = gAt(HS2, x, z), ht = hAt(x, z);
    let yt;
    if (kind === 0) {            // unterste Schicht: über den Kamm, dann Fallwind hinunter ins Tal
      yt = d < 0 ? Math.max(g2 + agl0, Math.min(hc + agl0, g1 + agl0 + 600 * Math.max(0, 1 + d / 6000)))
                 : Math.max(g1 + 90 + agl0 * Math.exp(-d / 1500), ht + 60);
    } else {                     // höhere Schichten: Leewelle
      const env = Math.max(g2, hc0 * Math.exp(-Math.max(0, d) / 9000));
      const A = kind === 2 ? 650 : 380, fade = Math.min(1, Math.max(0, d / 2000)) * Math.exp(-Math.max(0, d - 16000) / 8000);
      yt = (d < 0 ? Math.max(g2 + agl0, hc0 * (1 + d / 30000) + agl0) : hc0 + agl0 - 250 * fade) + (d > 0 ? A * Math.cos(2 * Math.PI * (d - LEE_WAVE.d0) / LEE_WAVE.lam) * fade : 0);
      yt = Math.max(yt, ht + 150);
    }
    y = i === 0 ? yt : y + (yt - y) * (kind === 0 && d > 0 ? 0.35 : 0.18);
    pts.push(x, y, z);
    // horizontal: nahe am Boden Geländewind, sonst Süd
    const agl = y - ht, wnb = 0;
    let vx = 0, vz = -1;
    if (wnb > 0) { const [u, v] = windAt(x, z); const l = Math.hypot(u, v) || 1; vx = vx * (1 - wnb) + (u / l) * wnb; vz = vz * (1 - wnb) - (v / l) * wnb; }
    const l = Math.hypot(vx, vz) || 1; x += vx / l * 45; z += vz / l * 45;
    if (z < -HM_ / 2 + 600 || x < -WM_ / 2 + 500 || x > WM_ / 2 - 500 || d > (kind ? 15000 : 11000)) break;
  }
  return pts;
}
function valleyLine(x0, z0, agl) {   // Fallwind am Talboden, Richtung aus dem Geländemodell
  const pts = []; let x = x0, z = z0;
  for (let i = 0; i < 700; i++) {
    const ht = gAt(HS1, x, z); pts.push(x, Math.max(ht, hAt(x, z) + 25) + agl, z);
    const [u, v] = windAt(x, z); const l = Math.hypot(u, v); if (l < 0.05) break;
    x += u / l * 40; z += -v / l * 40;
    if (z < -HM_ / 2 + 600) break;
  }
  return pts;
}
function rotorLine(cx, cy, cz, r, turns) {
  const pts = [];
  for (let i = 0; i <= 64 * turns; i++) { const a = i / 64 * Math.PI * 2; pts.push(cx + i * 1.2, cy - Math.cos(a) * r * 0.75, cz - Math.sin(a) * r); }
  return pts;
}
const lines = [];
{
  const rnd = (() => { let s = 99; return () => (s = (s * 16807) % 2147483647) / 2147483647; })();
  const xs = ll(46.55, 7.80).x, xe = ll(46.55, 8.20).x;
  for (let x = xs; x <= xe; x += 820) {
    lines.push({ pts: flowLine(x + rnd() * 250, 120 + rnd() * 160, 0), kind: 0 });
    if (rnd() < 0.45) lines.push({ pts: flowLine(x + 300 + rnd() * 200, 800 + rnd() * 250, 1), kind: 1 });
  }
  // Talwind (Fallwind) Grindelwald -> Lütschental -> Interlaken und Lauterbrunnental
  const vs = [[46.615, 8.07], [46.625, 8.04], [46.63, 8.0], [46.608, 8.10], [46.58, 7.91], [46.56, 7.905], [46.60, 7.91], [46.54, 7.90]];
  for (const [la, lo] of vs) for (let k = 0; k < 3; k++) { const p = ll(la + (rnd() - .5) * .006, lo + (rnd() - .5) * .008); lines.push({ pts: valleyLine(p.x, p.z, 50 + rnd() * 90), kind: 3 }); }
  // Rotoren im Lee unter dem ersten Wellenberg (Raum Grindelwald)
  for (let k = 0; k < 6; k++) {
    const p = ll(46.612 + (rnd() - .5) * .006, 7.99 + k * 0.017 + rnd() * .006), ht = gAt(HS2, p.x, p.z);
    lines.push({ pts: rotorLine(p.x, ht + 420 + rnd() * 150, p.z, 200 + rnd() * 80, 2), kind: 2, loop: true });
  }
}
function ribbonGeo(list) {
  const P = [], T = [], S = [], SIDE = [], K = [], OFF = [], idx = [];
  let base = 0;
  for (const L of list) {
    const p = L.pts, n = p.length / 3; if (n < 4) continue;
    let s = 0; const off = Math.random() * 10;
    for (let i = 0; i < n; i++) {
      const a = Math.max(0, i - 1), b = Math.min(n - 1, i + 1);
      const tx = p[b * 3] - p[a * 3], ty = p[b * 3 + 1] - p[a * 3 + 1], tz = p[b * 3 + 2] - p[a * 3 + 2];
      if (i > 0) s += Math.hypot(p[i * 3] - p[i * 3 - 3], p[i * 3 + 1] - p[i * 3 - 2], p[i * 3 + 2] - p[i * 3 - 1]);
      for (const sd of [-1, 1]) { P.push(p[i * 3], p[i * 3 + 1], p[i * 3 + 2]); T.push(tx, ty, tz); S.push(s, s / Math.max(1, 0) ); SIDE.push(sd); K.push(L.kind); OFF.push(off); }
      if (i < n - 1) { const q = base + i * 2; idx.push(q, q + 1, q + 2, q + 1, q + 3, q + 2); }
    }
    // Gesamtlänge für Ausblenden an den Enden
    for (let i = 0; i < n * 2; i++) S[(base + i) * 2 + 1] = s;
    base += n * 2;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('tang', new THREE.Float32BufferAttribute(T, 3));
  g.setAttribute('sl', new THREE.Float32BufferAttribute(S, 2)); g.setAttribute('side', new THREE.Float32BufferAttribute(SIDE, 1));
  g.setAttribute('kind', new THREE.Float32BufferAttribute(K, 1)); g.setAttribute('off', new THREE.Float32BufferAttribute(OFF, 1));
  g.setIndex(idx); return g;
}
const flowMat = new THREE.ShaderMaterial({
  uniforms: { uTime: { value: 0 }, uRes: { value: new THREE.Vector2(1, 1) }, uWidth: { value: 1.45 }, uShow: { value: new THREE.Vector4(1, 1, 1, 1) }, uLocal: { value: 0 }, uFogD: { value: 1.25e-5 } },
  vertexShader: /* glsl */`
    attribute vec3 tang; attribute vec2 sl; attribute float side, kind, off;
    uniform vec2 uRes; uniform float uWidth;
    varying vec2 vSl; varying float vKind, vOff, vDist, vSide;
    void main(){
      vec4 a = projectionMatrix * modelViewMatrix * vec4(position, 1.);
      vec4 b = projectionMatrix * modelViewMatrix * vec4(position + normalize(tang) * 10., 1.);
      vec2 sa = a.xy / a.w, sb = b.xy / b.w; vec2 dir = normalize((sb - sa) * uRes); vec2 nrm = vec2(-dir.y, dir.x);
      float w = uWidth * (kind > 3.5 ? .7 : kind > 2.5 ? 1.15 : kind > 1.5 ? 1.25 : 1.);
      a.xy += nrm * side * w / uRes * a.w * 2.;
      gl_Position = a;
      if (a.w < 8. || b.w < 8.) gl_Position = vec4(3., 3., 3., 1.);
      vSl = sl; vKind = kind; vOff = off; vSide = side; vDist = length((modelViewMatrix * vec4(position,1.)).xyz);
    }`,
  fragmentShader: /* glsl */`
    uniform float uTime, uFogD, uLocal; uniform vec4 uShow;
    varying vec2 vSl; varying float vKind, vOff, vDist, vSide;
    void main(){
      float speed = vKind > 3.5 ? 15. : vKind > 2.5 ? 26. : vKind > 1.5 ? 16. : 30.;
      float period = vKind > 3.5 ? 70. : vKind > 1.5 && vKind < 2.5 ? 900. : 1600.;
      float ph = fract((vSl.x - uTime * speed * 1.0) / period + vOff);
      float tail = smoothstep(.45, .97, ph) * (1. - smoothstep(.975, 1., ph));
      float eL = vKind > 3.5 ? 60. : 600.; float ends = smoothstep(0., eL, vSl.x) * (1. - smoothstep(vSl.y - eL * 1.5, vSl.y, vSl.x));
      float edge = 1. - smoothstep(.35, 1., abs(vSide));
      float show = vKind < .5 ? uShow.x : vKind < 1.5 ? uShow.y : vKind < 2.5 ? uShow.z : vKind < 3.5 ? uShow.w : uLocal;
      vec3 c = vKind > 1.5 && vKind < 2.5 ? vec3(1., .32, .45) : vKind > 3.5 ? vec3(.85, .93, 1.) : vKind > 2.5 ? vec3(1., .72, .35) : vec3(.62, .88, 1.);
      float a = tail * tail * ends * show * (.35 + .65 * edge) * .95;
      a *= exp(-pow(vDist * uFogD * 1.3, 2.));
      if (a < .003) discard;
      gl_FragColor = vec4(c * (1. + 1.5 * pow(ph, 8.)), a);
    }`,
  transparent: true, depthWrite: false, side: THREE.DoubleSide
});
const flow = new THREE.Mesh(ribbonGeo(lines), flowMat); flow.frustumCulled = false; flow.renderOrder = 5;
scene.add(flow);
Object.assign(window.FOEHN, { flowMat, flow, lines });

// ---------- Gleitschirm ----------
const glider = buildGlider();
scene.add(glider);
Object.assign(window.FOEHN, { glider });

// ---------- Ablauf ----------
const GP = ll(46.632, 8.03), GY = 2050;
{ // Windfäden um den Schirm (zeigen den starken Wind, der ihn nach hinten trägt)
  const loc = []; const rnd = (() => { let s = 7; return () => (s = (s * 16807) % 2147483647) / 2147483647; })();
  for (let k = 0; k < 70; k++) { const x = GP.x + (rnd() - .5) * 120, y = GY + (rnd() - .4) * 60, z0 = GP.z + 120; const pts = []; for (let z = z0; z > GP.z - 260; z -= 6) pts.push(x + Math.sin(z * .02 + k) * 1.5, y + Math.sin(z * .013 + k * 2) * 2 - (z0 - z) * .04, z); loc.push({ pts, kind: 4 }); }
  const m = new THREE.Mesh(ribbonGeo(loc), flowMat); m.frustumCulled = false; m.renderOrder = 6; scene.add(m);
}
const ss = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const s5 = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * t * (t * (t * 6 - 15) + 10); };
const win = (t, a, b, f = .6) => ss(a, a + f, t) * (1 - ss(b - f, b, t));
const V3 = (lat, lon, y) => { const p = ll(lat, lon); return new THREE.Vector3(p.x, y, p.z); };

function gliderState(t) {
  const tt = Math.max(0, t - 12);
  const pos = new THREE.Vector3(GP.x + Math.sin(tt * .21) * 4, GY - 2.4 * tt + Math.sin(tt * 1.3) * 1.2, GP.z - 4.2 * tt);   // fliegt nach Süden, wird mit ~4 m/s nach Norden versetzt
  const fold = ss(21.9, 22.25, t) * (1 - ss(23.3, 24.6, t)) * .78;
  const turb = Math.sin(t * 2.3) * .5 + Math.sin(t * 3.7 + 1) * .3 + Math.sin(t * 5.9 + 2) * .2;
  const roll = turb * .13 + fold * .32 + Math.sin(t * 1.1) * .04;
  const yaw = Math.sin(t * .7) * .07 + fold * .45 * ss(22, 23.5, t) - ss(23.5, 26, t) * .2 * (1 - ss(26, 28, t));
  const pitchW = Math.sin(t * 2.9 + .5) * .09 + Math.sin(t * 4.3) * .05 - fold * .12;
  return { pos, fold, roll, yaw, pitchW, brakeL: .12 + Math.max(0, turb) * .1 + ss(22.4, 22.9, t) * (1 - ss(24, 25, t)) * .35, brakeR: .12 + Math.max(0, -turb) * .1, flutter: .6 + Math.abs(turb) };
}

function shots(t, G) {
  const glOrbit = (a, d, h) => { const p = G.pos; return { pos: new THREE.Vector3(p.x + Math.sin(a) * d, p.y + h, p.z + Math.cos(a) * d), look: new THREE.Vector3(p.x, p.y + 3.2, p.z) }; };
  const S = [
    [0, { pos: V3(46.713, 7.868, 3450), look: V3(46.585, 7.985, 3250) }],
    [7.5, { pos: V3(46.685, 7.89, 3450), look: V3(46.58, 7.995, 3150) }],
    [10.5, { pos: V3(46.652, 7.935, 3050), look: V3(46.585, 8.0, 2550) }],
    [13.5, { pos: V3(46.645, 7.99, 2650), look: V3(46.605, 8.025, 2150) }],
    [17, glOrbit(2.15, 30, 7)],
    [21.5, glOrbit(2.55, 21, 5)],
    [26.5, glOrbit(3.05, 19, 4)],
    [28.5, glOrbit(3.2, 40, 12)],
    [33, { pos: V3(46.672, 8.085, 3550), look: V3(46.585, 7.99, 3000) }],
    [36, { pos: V3(46.678, 8.094, 3700), look: V3(46.585, 7.99, 3100) }]
  ];
  let i = 0; while (i < S.length - 2 && t > S[i + 1][0]) i++;
  const [ta, A] = S[i], [tb, B] = S[i + 1], k = s5(ta, tb, t);
  // innerhalb des Abschnitts weich überblenden, Blickpunkt leicht vorauseilend
  const pos = A.pos.clone().lerp(B.pos, k), look = A.look.clone().lerp(B.look, Math.min(1, k * 1.08));
  return { pos, look, near: pos.distanceTo(G.pos) < 400 ? 0.5 : 4 };
}

const labelBox = document.createElement('div'); labelBox.style.cssText = 'position:absolute;inset:0;pointer-events:none;overflow:hidden'; stage.appendChild(labelBox);
const LABELS = [
  { txt: 'Föhnmauer', at: () => V3(46.552, 7.985, 4420), t0: 4.2, t1: 14.5 },
  { txt: 'Linsenwolken', at: () => V3(46.615, 8.03, 5700), t0: 6.2, t1: 14.5 },
  { txt: 'Fallwind stürzt ins Tal', at: () => V3(46.598, 8.035, 2150), t0: 9.6, t1: 15.5, cls: 'flow' },
  { txt: 'Rotor: harte Turbulenz', at: () => V3(46.612, 8.0, 1750), t0: 11.3, t1: 16, cls: 'warn' },
  { txt: 'Schirm fliegt vorwärts, wird aber rückwärts versetzt', at: G => G.pos.clone().add(new THREE.Vector3(0, 9.2, 0)), t0: 17.6, t1: 21.6 },
  { txt: 'Klapper in der Turbulenz', at: G => G.pos.clone().add(new THREE.Vector3(0, 9.2, 0)), t0: 22.3, t1: 26, cls: 'warn' }
];
for (const L of LABELS) { L.el = document.createElement('div'); L.el.className = 'lbl ' + (L.cls || ''); L.el.innerHTML = `<b>${L.txt}</b><i></i>`; L.el.style.transition = 'none'; labelBox.appendChild(L.el); }
const CAPS = [
  { t0: .4, t1: 6.2, h: 'Föhn im Berner Oberland', s: 'Starker Südwind über dem Alpenkamm' },
  { t0: 29.5, t1: 36.5, h: 'Bei Föhn nicht fliegen', s: 'Auch nicht in Tälern, die noch ruhig wirken' }
];
const capEl = document.getElementById('cap'); capEl.style.transition = 'none';
const _v = new THREE.Vector3();
function placeLabels(t, G) {
  const W = stage.clientWidth, Hh = stage.clientHeight;
  for (const L of LABELS) {
    const a = win(t, L.t0, L.t1, .5); if (a <= 0) { L.el.style.opacity = 0; continue; }
    _v.copy(L.at(G)).project(camera);
    if (_v.z > 1 || Math.abs(_v.x) > 1.2 || Math.abs(_v.y) > 1.2) { L.el.style.opacity = 0; continue; }
    const x = (_v.x * .5 + .5) * W, y = (-_v.y * .5 + .5) * Hh;
    const half = L.el.offsetWidth / 2, xc = Math.min(W - half - 8, Math.max(half + 8, x));
    L.el.style.transform = `translate(${xc - half}px, ${y - L.el.offsetHeight}px)`; L.el.style.left = '0'; L.el.style.top = '0';
    L.el.style.opacity = a;
  }
  const c = CAPS.find(c => t >= c.t0 - .6 && t <= c.t1 + .6);
  if (c) { capEl.innerHTML = `${c.h}<small>${c.s}</small>`; capEl.style.opacity = win(t, c.t0, c.t1, .6); } else capEl.style.opacity = 0;
}

const L0 = ll(46.615, 8.03), L1 = ll(46.60, 7.84), L2 = ll(46.64, 8.22);
function at(t) {
  const u = cloudMat.uniforms;
  u.uGrow.value = .58 + .42 * ss(0, 9, t);
  u.uLens.value[0].set(L0.x, 5600, L0.z, 0); u.uLensR.value[0].set(8000, 75, 1700, ss(1.5, 8, t));
  u.uLens.value[1].set(L1.x, 6000, L1.z, 0); u.uLensR.value[1].set(5500, 65, 1300, .9 * ss(3, 10, t));
  u.uLens.value[2].set(L2.x, 6300, L2.z, 0); u.uLensR.value[2].set(6500, 70, 1500, .8 * ss(4, 11, t));
  const f = flowMat.uniforms;
  const near = ss(15, 17, t) * (1 - ss(27.5, 30, t)), nearL = ss(16.4, 17.4, t) * (1 - ss(27.6, 28.6, t));
  f.uShow.value.set(ss(7.5, 9.5, t) * (1 - .6 * near) * .75, ss(8.5, 10.5, t) * (1 - .6 * near) * .75, ss(10, 11.5, t) * (1 - near), ss(9, 11, t));
  f.uLocal.value = nearL * .8;
  const G = gliderState(t);
  glider.position.copy(G.pos);
  glider.rotation.set(0, G.yaw, 0, 'YXZ');
  glider.rotateZ(G.roll);
  glider.userData.wing.rotation.set(G.pitchW, 0, 0);
  glider.userData.update({ fold: G.fold, foldSide: -1, brakeL: G.brakeL, brakeR: G.brakeR, flutter: G.flutter, time: t });
  const C = shots(t, G);
  camera.near = C.near; camera.updateProjectionMatrix();
  camera.position.copy(C.pos); camera.position.y = Math.max(camera.position.y, hAt(C.pos.x, C.pos.z) + 120);
  camera.lookAt(C.look);
  // Wolkenzeit läuft als Zeitraffer (x4), Strömung in Echtzeit-Anmutung
  frame(t, t * 4);
  placeLabels(t, G);
}
// frame() setzt uTime = t; für den Zeitraffer danach die Wolken mit t*4 neu zeichnen wäre doppelt teuer -> frame bekommt die Wolkenzeit
Object.assign(window.FOEHN, { at, gliderState });

// Start
if (Q.get('play')) { const t0 = performance.now(); const loop = () => { at(((performance.now() - t0) / 1000) % DUR); requestAnimationFrame(loop); }; loop(); }
else at(Number(Q.get('t') || 0));
window.READY = true;
