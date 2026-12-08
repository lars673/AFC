// AFC Lernen 3D: wirklichkeitsnahe Abläufe als Echtzeit-3D (WebGL, ohne Zusatzpakete).
// Eigenes Modell: Gleitschirm mit Zellen, Profil, Bogen, Leinen in Kaskaden, Tragegurten und Bremsen,
// Pilot mit Gurtzeug, Startplatz mit Gelände, Wald, Tal und Bergen, Licht mit Sonne, Himmel, Dunst und Schatten.
// Der Ablauf ist fest gerechnet (gleiche Zeit = gleiches Bild), darum lässt er sich anhalten, spulen und in
// Zeitlupe zeigen. Läuft im Browser als window.AFCLearn3D.mount(el, 'start').
(() => {
  'use strict';
  const D2R = Math.PI / 180;
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const mix = (a, b, f) => a + (b - a) * f;
  const sstep = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
  const hexc = h => { const n = parseInt(h.slice(1), 16); return [(n >> 16 & 255) / 255, (n >> 8 & 255) / 255, (n & 255) / 255]; };
  const mixc = (a, b, f) => [mix(a[0], b[0], f), mix(a[1], b[1], f), mix(a[2], b[2], f)];

  /* ---------- Vektoren und Matrizen (spaltenweise) */
  const v3 = (x, y, z) => [x, y, z];
  const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const scl = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const crs = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const len = a => Math.hypot(a[0], a[1], a[2]);
  const nrm = a => { const l = len(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
  const lerp3 = (a, b, f) => [mix(a[0], b[0], f), mix(a[1], b[1], f), mix(a[2], b[2], f)];

  function persp(fov, asp, n, f) {
    const t = 1 / Math.tan(fov / 2), o = new Float32Array(16);
    o[0] = t / asp; o[5] = t; o[10] = (f + n) / (n - f); o[11] = -1; o[14] = 2 * f * n / (n - f); return o;
  }
  function lookAt(e, c) {
    const z = nrm(sub(e, c)), x = nrm(crs([0, 1, 0], z)), y = crs(z, x);
    return new Float32Array([x[0], y[0], z[0], 0, x[1], y[1], z[1], 0, x[2], y[2], z[2], 0, -dot(x, e), -dot(y, e), -dot(z, e), 1]);
  }
  function mul(a, b) {
    const o = new Float32Array(16);
    for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
    return o;
  }
  /** Matrix aus Achsen (schon skaliert) und Mittelpunkt. */
  const basis = (ax, ay, az, p) => new Float32Array([ax[0], ax[1], ax[2], 0, ay[0], ay[1], ay[2], 0, az[0], az[1], az[2], 0, p[0], p[1], p[2], 1]);
  function normalMat(m) {
    const a = m[0], b = m[1], c = m[2], d = m[4], e = m[5], f = m[6], g = m[8], h = m[9], i = m[10];
    const A = e * i - f * h, B = -(d * i - f * g), C = d * h - e * g, det = a * A + b * B + c * C || 1;
    return new Float32Array([A / det, B / det, C / det, -(b * i - c * h) / det, (a * i - c * g) / det, -(a * h - b * g) / det, (b * f - c * e) / det, -(a * f - c * d) / det, (a * e - b * d) / det]);
  }
  const ID = basis([1, 0, 0], [0, 1, 0], [0, 0, 1], [0, 0, 0]), ID3 = normalMat(ID);
  /** Ellipsoid (Einheitskugel) zwischen zwei Punkten, Dicke r (rz optional). */
  function segM(a, b, r, rz, up = [0, 0, 1]) {
    const d = sub(b, a), l = len(d) || 1e-6, y = scl(d, 1 / l);
    let x = crs(y, up); if (len(x) < 1e-4) x = crs(y, [1, 0, 0]); x = nrm(x); const z = crs(x, y);
    return basis(scl(x, r), scl(y, l / 2), scl(z, rz ?? r), scl(add(a, b), 0.5));
  }

  /* ---------- Rauschen für Gelände */
  function hash(x, y) { let h = (x * 374761393 + y * 668265263) | 0; h = (h ^ (h >>> 13)) * 1274126177 | 0; return ((h ^ (h >>> 16)) >>> 0) / 4294967295; }
  function vnoise(x, y) {
    const xi = Math.floor(x), yi = Math.floor(y), tx = x - xi, ty = y - yi, sx = tx * tx * (3 - 2 * tx), sy = ty * ty * (3 - 2 * ty);
    const a = hash(xi, yi), b = hash(xi + 1, yi), c = hash(xi, yi + 1), d = hash(xi + 1, yi + 1);
    return mix(mix(a, b, sx), mix(c, d, sx), sy) * 2 - 1;
  }
  const fbm = (x, y, o = 5) => { let s = 0, a = 0.5, f = 1; for (let i = 0; i < o; i++) { s += a * vnoise(x * f, y * f); f *= 2.03; a *= 0.5; } return s; };
  const ridged = (x, y) => { let s = 0, a = 0.55, f = 1; for (let i = 0; i < 5; i++) { s += a * (1 - Math.abs(vnoise(x * f + 17, y * f - 9))); f *= 2.1; a *= 0.5; } return s; };
  const softplus = (x, k) => (x > 30 * k ? x : k * Math.log1p(Math.exp(x / k)));

  /* ---------- Gelände: Startplatz auf einer breiten Schulter, Hang, Tal mit See, Bergkette gegenüber */
  const FLOOR = -820, LAKE = { x: 1380, z: -260, rx: 640, rz: 190 };
  function slopeY(x, z) {
    const u = Math.max(0, x - 7);
    let y = -0.1 * x - 0.06 * u * u / (1 + 0.09 * u);
    y -= 0.0022 * z * z * sstep(-30, 80, x) + 0.0009 * z * z * (1 - sstep(-30, 80, x));      // Schulter fällt seitlich ab
    y += 0.004 * Math.max(0, -x - 12) ** 2;                                                    // Berg hinter dem Start
    return y;
  }
  function H(x, z) {
    const r = Math.hypot(x, z);
    let y = slopeY(x, z);
    y += fbm(x / 22, z / 22, 3) * (0.12 + 2.4 * sstep(8, 60, r)) + fbm(x / 260, z / 260, 4) * 90 * sstep(80, 900, r);
    y = FLOOR + softplus(y - FLOOR, 30);
    y += 1700 * sstep(2200, 5200, x) * (0.4 + 0.6 * ridged(x / 1700, z / 1700));             // Kette gegenüber
    y += 1500 * sstep(2400, 5200, Math.abs(z)) * (0.4 + 0.6 * ridged(x / 1600 + 3, z / 1600)); // Ketten links und rechts
    const lk = ((x - LAKE.x) / LAKE.rx) ** 2 + ((z - LAKE.z) / LAKE.rz) ** 2;
    if (lk < 1.25) y = mix(y, FLOOR - 2, sstep(1.25, 0.95, lk));
    return y;
  }
  /** Boden an einer Stelle, die nah am Start liegt (ohne die grossen Formen, für Füsse und Leinen). */
  const G = (x, z) => H(x, z);

  /* ---------- WebGL */
  const VS = `attribute vec3 aP;attribute vec3 aN;attribute vec3 aC;uniform mat4 uVP;uniform mat4 uM;uniform mat3 uNM;
varying vec3 vN;varying vec3 vC;varying vec3 vW;
void main(){vec4 w=uM*vec4(aP,1.);vW=w.xyz;vN=uNM*aN;vC=aC;gl_Position=uVP*w;}`;
  const FS = `precision highp float;varying vec3 vN;varying vec3 vC;varying vec3 vW;
uniform vec3 uL;uniform vec3 uSun;uniform vec3 uSky;uniform vec3 uGnd;uniform vec3 uFog;uniform vec3 uCam;uniform vec3 uTint;
uniform float uFogD;uniform float uTrans;uniform float uSpec;uniform float uAlpha;uniform float uMode;
void main(){
 if(uMode>2.5){gl_FragColor=vec4(0.03,0.04,0.06,uAlpha);return;}
 vec3 c=vC*uTint;vec3 col;
 if(uMode>0.5){col=c;}else{
  vec3 n=normalize(vN);if(!gl_FrontFacing)n=-n;
  float d=dot(n,uL);vec3 V=normalize(uCam-vW);
  vec3 amb=mix(uGnd,uSky,n.y*.5+.5);
  col=c*(amb+uSun*max(d,0.));
  col+=c*uSun*uTrans*max(-d,0.);
  vec3 Hh=normalize(uL+V);col+=uSun*uSpec*pow(max(dot(n,Hh),0.),36.);
 }
 if(uMode<1.5){float dist=length(uCam-vW);float f=1.-exp(-pow(dist*uFogD,1.35));
  float hz=clamp(1.-(vW.y+900.)/3200.,0.,1.);col=mix(col,uFog,clamp(f*(.75+.25*hz),0.,1.));}
 col=col/(1.+col*.18)*1.12;
 gl_FragColor=vec4(pow(col,vec3(.96)),uAlpha);}`;

  function mkGL(canvas) {
    const gl = canvas.getContext('webgl', { antialias: true, stencil: true, alpha: false, preserveDrawingBuffer: false }) ||
      canvas.getContext('experimental-webgl', { antialias: true, stencil: true });
    if (!gl) return null;
    const sh = (t, s) => { const o = gl.createShader(t); gl.shaderSource(o, s); gl.compileShader(o); if (!gl.getShaderParameter(o, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(o)); return o; };
    const p = gl.createProgram(); gl.attachShader(p, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(p, sh(gl.FRAGMENT_SHADER, FS)); gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    gl.useProgram(p);
    const U = {}; for (const n of ['uVP', 'uM', 'uNM', 'uL', 'uSun', 'uSky', 'uGnd', 'uFog', 'uCam', 'uTint', 'uFogD', 'uTrans', 'uSpec', 'uAlpha', 'uMode']) U[n] = gl.getUniformLocation(p, n);
    const A = { P: gl.getAttribLocation(p, 'aP'), N: gl.getAttribLocation(p, 'aN'), C: gl.getAttribLocation(p, 'aC') };
    return { gl, U, A };
  }
  function mesh(R, d, dyn) {
    const { gl } = R, m = { n: d.idx ? d.idx.length : d.pos.length / 3, lines: !!d.lines, dyn };
    m.p = gl.createBuffer(); m.nb = gl.createBuffer(); m.c = gl.createBuffer();
    if (d.idx) m.i = gl.createBuffer();
    upd(R, m, d); return m;
  }
  function upd(R, m, d) {
    const { gl } = R, u = m.dyn ? gl.DYNAMIC_DRAW : gl.STATIC_DRAW;
    gl.bindBuffer(gl.ARRAY_BUFFER, m.p); gl.bufferData(gl.ARRAY_BUFFER, d.pos instanceof Float32Array ? d.pos : new Float32Array(d.pos), u);
    gl.bindBuffer(gl.ARRAY_BUFFER, m.nb); gl.bufferData(gl.ARRAY_BUFFER, d.nrm instanceof Float32Array ? d.nrm : new Float32Array(d.nrm || d.pos.length), u);
    gl.bindBuffer(gl.ARRAY_BUFFER, m.c); gl.bufferData(gl.ARRAY_BUFFER, d.col instanceof Float32Array ? d.col : new Float32Array(d.col), u);
    if (d.idx) { gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, m.i); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, d.idx instanceof Uint16Array ? d.idx : new Uint16Array(d.idx), u); m.n = d.idx.length; }
    else m.n = d.pos.length / 3;
  }
  function draw(R, m, M = ID, NM, o = {}) {
    const { gl, U, A } = R;
    gl.uniformMatrix4fv(U.uM, false, M); gl.uniformMatrix3fv(U.uNM, false, NM || (M === ID ? ID3 : normalMat(M)));
    gl.uniform3fv(U.uTint, o.tint || [1, 1, 1]); gl.uniform1f(U.uTrans, o.trans || 0); gl.uniform1f(U.uSpec, o.spec || 0);
    gl.uniform1f(U.uAlpha, o.alpha ?? 1); gl.uniform1f(U.uMode, o.mode || 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, m.p); gl.enableVertexAttribArray(A.P); gl.vertexAttribPointer(A.P, 3, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, m.nb); gl.enableVertexAttribArray(A.N); gl.vertexAttribPointer(A.N, 3, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, m.c); gl.enableVertexAttribArray(A.C); gl.vertexAttribPointer(A.C, 3, gl.FLOAT, false, 0, 0);
    const prim = m.lines ? gl.LINES : gl.TRIANGLES;
    if (m.i) { gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, m.i); gl.drawElements(prim, m.n, gl.UNSIGNED_SHORT, 0); }
    else gl.drawArrays(prim, 0, m.n);
  }
  /** Normalen aus Dreiecken (für bewegte Netze). */
  function calcNormals(pos, idx) {
    const n = new Float32Array(pos.length);
    for (let i = 0; i < idx.length; i += 3) {
      const a = idx[i] * 3, b = idx[i + 1] * 3, c = idx[i + 2] * 3;
      const ux = pos[b] - pos[a], uy = pos[b + 1] - pos[a + 1], uz = pos[b + 2] - pos[a + 2];
      const vx = pos[c] - pos[a], vy = pos[c + 1] - pos[a + 1], vz = pos[c + 2] - pos[a + 2];
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      for (const k of [a, b, c]) { n[k] += nx; n[k + 1] += ny; n[k + 2] += nz; }
    }
    for (let i = 0; i < n.length; i += 3) { const l = Math.hypot(n[i], n[i + 1], n[i + 2]) || 1; n[i] /= l; n[i + 1] /= l; n[i + 2] /= l; }
    return n;
  }

  /* ---------- Grundformen */
  function sphere(seg = 18, ring = 12) {
    const pos = [], idx = [];
    for (let j = 0; j <= ring; j++) { const v = j / ring * Math.PI; for (let i = 0; i <= seg; i++) { const u = i / seg * 2 * Math.PI; pos.push(Math.sin(v) * Math.cos(u), Math.cos(v), Math.sin(v) * Math.sin(u)); } }
    for (let j = 0; j < ring; j++) for (let i = 0; i < seg; i++) { const a = j * (seg + 1) + i, b = a + seg + 1; idx.push(a, b, a + 1, a + 1, b, b + 1); }
    return { pos, nrm: pos.slice(), col: pos.map(() => 1), idx };
  }
  function cylinder(seg = 10) {
    const pos = [], nrmv = [], idx = [];
    for (let i = 0; i <= seg; i++) { const u = i / seg * 2 * Math.PI, c = Math.cos(u), s = Math.sin(u); pos.push(c, -1, s, c, 1, s); nrmv.push(c, 0, s, c, 0, s); }
    for (let i = 0; i < seg; i++) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 2, a + 1, a + 3); }
    return { pos, nrm: nrmv, col: pos.map(() => 1), idx };
  }

  /* ---------- Gelände-Netz */
  function axisSteps(min, max, step0, grow, dense) {
    const a = [0]; let s = step0;
    for (let x = 0; x < max;) { x += x < dense ? step0 : (s *= grow); a.push(Math.min(x, max)); if (x >= max) break; }
    const b = []; s = step0;
    for (let x = 0; x > min;) { x -= x > -dense ? step0 : (s *= grow); b.push(Math.max(x, min)); if (x <= min) break; }
    return [...b.reverse(), ...a];
  }
  const C = {
    grass: hexc('#5c8640'), grass2: hexc('#77994d'), mowed: hexc('#86a85b'), forest: hexc('#2e4a26'), forest2: hexc('#3b5a2c'),
    rock: hexc('#8b867e'), rock2: hexc('#6f6b66'), snow: hexc('#eef1f4'), water: hexc('#3f7591'), valley: hexc('#7d9d50'), path: hexc('#a99c80'),
  };
  function terrainMesh() {
    const xs = axisSteps(-160, 7000, 0.7, 1.08, 22), zs = axisSteps(-7000, 7000, 0.7, 1.08, 18);
    const nx = xs.length, nz = zs.length, pos = new Float32Array(nx * nz * 3), col = new Float32Array(nx * nz * 3), nrm = new Float32Array(nx * nz * 3);
    for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
      const x = xs[i], z = zs[j], y = H(x, z), k = (j * nx + i) * 3, e = Math.max(0.4, Math.hypot(x, z) * 0.004);
      const n = nrm3([-(H(x + e, z) - H(x - e, z)) / (2 * e), 1, -(H(x, z + e) - H(x, z - e)) / (2 * e)]);
      pos[k] = x; pos[k + 1] = y; pos[k + 2] = z; nrm[k] = n[0]; nrm[k + 1] = n[1]; nrm[k + 2] = n[2];
      const c = groundColor(x, y, z, n[1]); col[k] = c[0]; col[k + 1] = c[1]; col[k + 2] = c[2];
    }
    // Netz in Kacheln < 65536 Punkte aufteilen
    const parts = [], rowsPer = Math.floor(65000 / nx);
    for (let j0 = 0; j0 < nz - 1; j0 += rowsPer - 1) {
      const j1 = Math.min(nz - 1, j0 + rowsPer - 1), rows = j1 - j0 + 1;
      const p = pos.subarray(j0 * nx * 3, (j1 + 1) * nx * 3), c = col.subarray(j0 * nx * 3, (j1 + 1) * nx * 3), nn = nrm.subarray(j0 * nx * 3, (j1 + 1) * nx * 3);
      const idx = new Uint16Array((rows - 1) * (nx - 1) * 6); let q = 0;
      for (let j = 0; j < rows - 1; j++) for (let i = 0; i < nx - 1; i++) { const a = j * nx + i, b = a + nx; idx[q++] = a; idx[q++] = b; idx[q++] = a + 1; idx[q++] = a + 1; idx[q++] = b; idx[q++] = b + 1; }
      parts.push({ pos: p, col: c, nrm: nn, idx });
    }
    return parts;
  }
  function nrm3(a) { return nrm(a); }
  function groundColor(x, y, z, ny) {
    const n1 = fbm(x / 9, z / 9, 3) * 0.5 + 0.5, n2 = fbm(x / 140 + 5, z / 140, 4);
    let c = mixc(C.grass, C.grass2, n1);
    if (x > -14 && x < 9 && Math.abs(z) < 9 + 2 * n1) c = mixc(C.mowed, C.grass2, 0.25 + 0.2 * Math.sin(z * 1.6) ** 2);   // gemähter Startplatz
    if (Math.abs(z + 11 + 2 * Math.sin(x / 7)) < 0.8 && x < 6 && x > -80) c = mixc(c, C.path, 0.75);                    // Weg zum Start
    const forest = x > 16 && y > FLOOR + 25 && y < 520 && n2 > -0.05 - 0.25 * sstep(40, 120, x) && ny > 0.62;
    if (forest) c = mixc(C.forest, C.forest2, n1);
    if (y < FLOOR + 14) c = mixc(C.valley, C.grass2, n1 * 0.5);
    if (ny < 0.74) c = mixc(c, mixc(C.rock, C.rock2, n1), sstep(0.74, 0.55, ny));
    if (y > 380) c = mixc(c, mixc(C.rock, C.rock2, n1), sstep(380, 700, y));
    if (y > 820 && ny > 0.5) c = mixc(c, C.snow, sstep(820, 1050, y + 120 * n2) * sstep(0.5, 0.7, ny));
    const lk = ((x - LAKE.x) / LAKE.rx) ** 2 + ((z - LAKE.z) / LAKE.rz) ** 2;
    if (lk < 0.98) c = C.water;
    const far = sstep(900, 2600, Math.hypot(x, z));
    if (far > 0 && lk >= 0.98) c = mixc(c, mixc(hexc('#7c8a86'), hexc('#5d7354'), n1), far * 0.55);
    return c;
  }
  function treeMesh() {
    const pos = [], col = [], idx = [], nrmv = [];
    const cone = (x, z, h, r, dark) => {
      const y0 = G(x, z), seg = 9, base = pos.length / 3, tc = hexc('#5a4632'), lc = mixc(hexc('#2a4424'), hexc('#3d5e30'), dark);
      for (let i = 0; i <= seg; i++) {                                                  // Stamm
        const u = i / seg * 2 * Math.PI, c = Math.cos(u), s = Math.sin(u);
        pos.push(x + c * r * 0.09, y0 - 0.3, z + s * r * 0.09, x + c * r * 0.09, y0 + h * 0.3, z + s * r * 0.09); nrmv.push(c, 0, s, c, 0, s); col.push(...tc, ...tc);
      }
      for (let i = 0; i < seg; i++) { const a = base + i * 2; idx.push(a, a + 1, a + 2, a + 2, a + 1, a + 3); }
      for (let t = 0; t < 3; t++) {                                                     // drei Etagen Nadeln
        const b2 = pos.length / 3, yb = y0 + h * (0.18 + t * 0.24), yt = y0 + h * (0.55 + t * 0.22), rr = r * (1 - t * 0.27);
        pos.push(x, yt, z); nrmv.push(0, 1, 0); col.push(...mixc(lc, [1, 1, 1], 0.05));
        for (let i = 0; i <= seg; i++) { const u = i / seg * 2 * Math.PI + t, c = Math.cos(u), s = Math.sin(u); pos.push(x + c * rr, yb, z + s * rr); const nn = nrm([c, rr / (yt - yb), s]); nrmv.push(...nn); col.push(...lc); }
        for (let i = 0; i < seg; i++) idx.push(b2, b2 + 1 + i, b2 + 2 + i);
      }
    };
    let k = 0;
    for (let i = 0; i < 2600 && k < 900; i++) {
      const x = 14 + hash(i, 3) ** 1.6 * 260, z = (hash(i, 7) * 2 - 1) * (30 + x * 1.2);
      if (Math.abs(z) < 22 + x * 0.08 && x < 260) continue;
      const y = G(x, z), n2 = fbm(x / 140 + 5, z / 140, 4);
      if (n2 < -0.05 - 0.25 * sstep(40, 120, x) || y < FLOOR + 25) continue;
      cone(x, z, 9 + hash(i, 11) * 10, 1.6 + hash(i, 13) * 1.4, hash(i, 17)); k++;
    }
    for (const [x, z] of [[-26, 14], [-30, 18], [-22, 21], [-34, -20], [-40, -16], [-18, -26]]) cone(x, z, 11, 2.2, 0.4);
    return { pos, col, nrm: nrmv, idx };
  }
  function skyMesh() {
    const s = sphere(32, 18), col = [];
    const top = hexc('#2f6fc0'), mid = hexc('#7fb2e6'), hor = hexc('#d9e8f2');
    for (let i = 0; i < s.pos.length; i += 3) { const y = s.pos[i + 1]; const c = y > 0.25 ? mixc(mid, top, sstep(0.25, 1, y)) : mixc(hor, mid, sstep(-0.05, 0.25, y)); col.push(...c); }
    s.col = col; return s;
  }

  /* ---------- Gleitschirm (eigenes Modell): 40 Zellen, elliptische Fläche, Profil mit Wölbung, Bogen */
  const W = {
    cells: 40, span: 11.2, c0: 2.75, R: 7.6, arcDeg: 52, sub: 2, nu: 15,
    top: { base: hexc('#f3f4f6'), le: hexc('#1f86d6'), tip: hexc('#ff7a1f'), stripe: hexc('#16365e') },
  };
  const NR = W.cells * W.sub + 1;
  const US = (() => { const a = []; for (let i = 0; i < W.nu; i++) { const t = i / (W.nu - 1); a.push(0.5 - 0.5 * Math.cos(t * Math.PI)); } return a; })();
  /** Profil: Dicke und Wölbung an der Stelle u (0 Vorderkante, 1 Hinterkante). */
  const thick = u => 5 * 0.155 * (0.2969 * Math.sqrt(u) - 0.126 * u - 0.3516 * u * u + 0.2843 * u ** 3 - 0.1036 * u ** 4);
  const camber = u => 0.042 * 4 * u * (1 - u) * (1 - 0.3 * u);
  const ROWS = [0.07, 0.3, 0.55, 0.78];                       // A, B, C, D
  function wingTopology() {
    const idx = [], col = [], nv = NR * W.nu * 2;
    const vid = (r, k, side) => (side * NR + r) * W.nu + k;
    for (let side = 0; side < 2; side++) for (let r = 0; r < NR - 1; r++) for (let k = 0; k < W.nu - 1; k++) {
      const a = vid(r, k, side), b = vid(r + 1, k, side), c = vid(r, k + 1, side), d = vid(r + 1, k + 1, side);
      if (side === 0) idx.push(a, c, b, b, c, d); else idx.push(a, b, c, b, d, c);
    }
    for (const r of [0, NR - 1]) for (let k = 0; k < W.nu - 1; k++) { const a = vid(r, k, 0), b = vid(r, k + 1, 0), c = vid(r, k, 1), d = vid(r, k + 1, 1); idx.push(a, b, c, b, d, c); }
    for (let side = 0; side < 2; side++) for (let r = 0; r < NR; r++) for (let k = 0; k < W.nu; k++) {
      const s = r / (NR - 1) * 2 - 1, u = US[k], as = Math.abs(s);
      let c = W.top.base;
      if (u < 0.34 + 0.08 * Math.cos(s * 2.2)) c = W.top.le;                           // blaue Nase, zur Mitte breiter
      if (as > 0.8) c = W.top.tip;                                                    // orange Ohren
      if (Math.abs(u - (0.36 + 0.08 * Math.cos(s * 2.2))) < 0.025 && as < 0.8) c = W.top.stripe;
      if (side === 1) c = mixc(c, [0.2, 0.22, 0.26], 0.12);
      if (side === 1 && u < 0.045) c = mixc(c, [0.05, 0.06, 0.08], 0.75);              // Zellöffnungen
      if (r % W.sub === 0) c = mixc(c, [0.1, 0.1, 0.12], 0.08);                        // Profilrippen
      col.push(...c);
    }
    return { idx: new Uint16Array(idx), col: new Float32Array(col), nv };
  }
  /** Lage des Schirms je Rippe: theta (Winkel hinter der Senkrechten), lay (1 = liegt ausgelegt), infl (Füllung), brake. */
  function wingPoints(st, out) {
    const { hang, theta, lay, infl, brake, lag, roll, time = 0 } = st;
    const pos = out.pos, half = W.span / 2, Rarc = half / (W.arcDeg * D2R);
    for (let r = 0; r < NR; r++) {
      const s = r / (NR - 1) * 2 - 1, as = Math.abs(s), phi = s * W.arcDeg * D2R;
      const th = (theta + lag * s * s) * D2R;
      const tipIn = as > 0.88 ? sstep(0.88, 1, as) : 0;
      const c = W.c0 * (0.33 + 0.67 * Math.sqrt(Math.max(0, 1 - s * s * 0.985)));
      const inflR = clamp(infl - (0.25 * lag / 18 + 0.45 * (1 - infl)) * s * s, 0.08, 1);
      const flut = (1 - inflR) * (1 - lay) * 0.05 + 0.006;
      // Mittelpunkt dieser Rippe auf dem Kreis um den Aufhängepunkt
      const Rr = W.R - 0.35 * (1 - Math.cos(phi)) * (1 - lay);
      const base = [hang[0] - Rr * Math.sin(th), hang[1] + Rr * Math.cos(th), hang[2]];
      const alpha = th * sstep(97 * D2R, 82 * D2R, th);                                 // ausgelegt flach, dann Wand, dann über dem Kopf
      const fw = [Math.cos(alpha), Math.sin(alpha), 0], up = [-Math.sin(alpha), Math.cos(alpha), 0];
      const arcA = (1 - lay) * Rarc * (1 - Math.cos(phi)), arcL = lay * 2.6 * (1 - Math.cos(phi * 1.1));
      const sweep = -0.32 * (1 - Math.sqrt(Math.max(0, 1 - s * s))) * W.c0;
      const spanZ = Rarc * Math.sin(phi) * (1 - lay * 0.06);
      const rollC = Math.cos(roll), rollS = Math.sin(roll);
      for (let side = 0; side < 2; side++) for (let k = 0; k < W.nu; k++) {
        const u = US[k];
        const mid = r % W.sub !== 0;
        const bulge = mid && side === 0 ? 0.018 * c * inflR * Math.sin(Math.PI * Math.min(1, u * 1.15)) : 0;
        const tk = thick(u) * c * (0.12 + 0.88 * inflR) * (1 - 0.5 * tipIn);
        let lx = (0.28 - u) * c + sweep + arcL;
        let ly = camber(u) * c * inflR + (side === 0 ? tk * 0.62 + bulge : -tk * 0.38) - arcA;
        ly += flut * c * Math.sin(time * 13 + s * 9 + u * 4) * sstep(0.55, 1, u);       // Tuch flattert, solange es nicht prall ist
        ly -= brake * (as > 0.15 ? sstep(0.6, 1, u) * (0.1 + 0.18 * as) * c : 0);       // Bremse zieht die Hinterkante
        const lz = spanZ * (1 - 0.04 * tipIn);
        // Schräglage (roll) um die Längsachse
        const ry = ly * rollC - lz * rollS, rz = ly * rollS + lz * rollC;
        const p = [base[0] + fw[0] * lx + up[0] * ry, base[1] + fw[1] * lx + up[1] * ry, base[2] + rz];
        const g = G(p[0], p[2]) + 0.04 + side * 0.03;
        if (p[1] < g) p[1] = g;                                                          // liegt auf dem Gras
        const i = ((side * NR + r) * W.nu + k) * 3; pos[i] = p[0]; pos[i + 1] = p[1]; pos[i + 2] = p[2];
      }
    }
  }
  /** Unterseiten-Punkt an Rippe r, Sehne u (für Leinen). */
  function bottomAt(pos, r, u) {
    let k = 0; while (k < W.nu - 2 && US[k + 1] < u) k++;
    const f = (u - US[k]) / (US[k + 1] - US[k]), i = ((NR + r) * W.nu + k) * 3, j = i + 3;
    return [mix(pos[i], pos[j], f), mix(pos[i + 1], pos[j + 1], f), mix(pos[i + 2], pos[j + 2], f)];
  }

  /* ---------- Leinen: Kaskaden aus Stamm-, Mittel- und Topleinen, Bremsspinne */
  const LINE_COL = [hexc('#b04a40'), hexc('#a8925a'), hexc('#6c7079'), hexc('#6c7079')], BRK = hexc('#d8782e');
  function lineSet() {
    const L = [];                                                       // {wing:[r,u], knot, level}
    const ribs = []; for (let r = 0; r < NR; r += W.sub * 2) ribs.push(r);
    for (let side = -1; side <= 1; side += 2) for (let row = 0; row < 4; row++) {
      const rs = ribs.filter(r => (r - (NR - 1) / 2) * side > 0.1 || (r === (NR - 1) / 2 && side < 0)).sort((a, b) => Math.abs(a - (NR - 1) / 2) - Math.abs(b - (NR - 1) / 2));
      const groups = []; for (let i = 0; i < rs.length; i += 3) groups.push(rs.slice(i, i + 3));
      L.push({ side, row, groups, color: LINE_COL[row] });
    }
    return L;
  }
  const LINES = lineSet();
  function sagLine(out, a, b, rest, color, alpha = 1) {
    const d = len(sub(b, a)), slack = Math.max(0, rest - d), sag = Math.sqrt(0.375 * d * slack), n = slack > 0.02 ? 6 : 1;
    let prev = a;
    for (let i = 1; i <= n; i++) {
      const t = i / n, p = lerp3(a, b, t); p[1] -= sag * 4 * t * (1 - t);
      const g = G(p[0], p[2]) + 0.02; if (p[1] < g) p[1] = g;
      out.pos.push(...prev, ...p); out.col.push(...color, ...color); prev = p;
    }
  }

  /** Bein: Oberschenkel- und Kniewinkel (rad) für Gang, Schrittweite, Phase und Sitzen. */
  function legAng(gait, amp, ph, sit) {
    const sw = Math.sin(ph), fwd = Math.cos(ph);
    let th = amp * sw + 5 * D2R * gait, kn = (7 + 8 * gait + (22 + 70 * gait) * Math.max(0, fwd) ** 1.6 * Math.min(1, amp * 4)) * D2R;
    th = mix(th, 80 * D2R, sit); kn = mix(kn, 84 * D2R, sit);
    return [th, kn];
  }
  /** Wie tief reichen die Füsse unter die Hüfte (Standbein). */
  function legDrop(gait, amp, ph, sit) {
    let d = 0;
    for (const p of [ph, ph + Math.PI]) { const [th, kn] = legAng(gait, amp, p, sit); d = Math.max(d, Math.cos(th) * 0.46 + Math.cos(th - kn) * 0.45); }
    return d;
  }
  /* ---------- Pilot */
  const P = {
    jacket: hexc('#2b4f7a'), pants: hexc('#2d3138'), boots: hexc('#6b4a2e'), helmet: hexc('#f4f4f2'), visor: hexc('#1d2228'),
    skin: hexc('#d9a77f'), harness: hexc('#34383f'), harness2: hexc('#5c636d'), riserA: hexc('#c8403a'), riser: hexc('#24262b'), metal: hexc('#b9bec6'), glove: hexc('#22252a'),
  };
  /** Glieder und Gurtzeug aus Ellipsoiden; liefert Liste {M, col} und wichtige Punkte. */
  function pilotParts(pp) {
    const { hip, lean, head, gait, amp = 0, phase, sit, handL, handR } = pp;
    const parts = [], E = (M, col, spec = 0.05) => parts.push({ M, col, spec });
    const dirAt = (a, l) => [Math.sin(a) * l, Math.cos(a) * l, 0];
    const lam = lean * D2R;
    const neck = add(hip, dirAt(lam, 0.56));
    const headC = add(neck, dirAt(lam + head * D2R, 0.17));
    const shL = add(add(neck, dirAt(lam, -0.05)), [0, 0, -0.2]), shR = add(add(neck, dirAt(lam, -0.05)), [0, 0, 0.2]);
    // Rumpf
    E(segM(add(hip, [0, 0.02, 0]), add(neck, dirAt(lam, -0.02)), 0.17, 0.2), P.jacket);
    E(segM(neck, add(neck, dirAt(lam, 0.07)), 0.06), P.skin);
    // Helm mit Visier
    E(basis(scl([Math.cos(lam + head * D2R), -Math.sin(lam + head * D2R), 0], 0.14), scl([Math.sin(lam + head * D2R), Math.cos(lam + head * D2R), 0], 0.15), [0, 0, 0.135], headC), P.helmet, 0.5);
    const fwd = [Math.cos(lam + head * D2R), -Math.sin(lam + head * D2R), 0];
    E(basis(scl(fwd, 0.04), [0, 0.05, 0], [0, 0, 0.1], add(add(headC, scl(fwd, 0.105)), [0, -0.02, 0])), P.visor, 0.8);
    // Beine (Vorwärtskinematik)
    const leg = (zs, ph) => {
      const [th, kn] = legAng(gait, amp, ph, sit);
      const h = add(hip, [0, -0.04, zs]), kneeP = add(h, [Math.sin(th) * 0.46, -Math.cos(th) * 0.46, 0]);
      const sa = th - kn, ank = add(kneeP, [Math.sin(sa) * 0.45, -Math.cos(sa) * 0.45, 0]);
      E(segM(h, kneeP, 0.085), P.pants); E(segM(kneeP, ank, 0.065), P.pants);
      const fa = mix(Math.PI / 2 - 0.08 + 0.35 * Math.min(0, Math.sin(ph)) * gait, sa + Math.PI / 2 + 0.25, sit);   // Fuss bleibt flach, beim Absitzen gestreckt
      E(segM(add(ank, [-0.05 * Math.sin(fa), -0.03, 0]), add(ank, [Math.sin(fa) * 0.2, -0.03 - Math.cos(fa) * 0.2, 0]), 0.05, 0.06), P.boots);
      return ank;
    };
    const ankL = leg(-0.1, phase), ankR = leg(0.1, phase + Math.PI);
    // Gurtzeug: Rückenprotektor, Sitzbrett, Beingurte
    const back = add(hip, dirAt(lam - Math.PI / 2, 0.14));
    E(segM(add(back, [0, -0.12, 0]), add(add(neck, dirAt(lam - Math.PI / 2, 0.17)), dirAt(lam, -0.08)), 0.15, 0.2), P.harness, 0.12);
    const seatA = mix(-0.05, 0.12, sit);
    E(basis([0.21, 0, 0], [0, 0.05, 0], [0, 0, 0.2], add(hip, [seatA, -0.1, 0])), P.harness2, 0.1);
    E(segM(add(hip, [0.02, 0.0, -0.1]), add(hip, [0.08, -0.16, -0.1]), 0.095, 0.1), P.harness);
    E(segM(add(hip, [0.02, 0.0, 0.1]), add(hip, [0.08, -0.16, 0.1]), 0.095, 0.1), P.harness);
    // Karabiner
    const kL = add(hip, add(dirAt(lam, 0.16), [0.04, 0, -0.21])), kR = add(hip, add(dirAt(lam, 0.16), [0.04, 0, 0.21]));
    E(segM(add(kL, [0, -0.04, 0]), add(kL, [0, 0.04, 0]), 0.02), P.metal, 0.9); E(segM(add(kR, [0, -0.04, 0]), add(kR, [0, 0.04, 0]), 0.02), P.metal, 0.9);
    // Arme: einfache Zweigelenk-Kette zur Hand
    const arm = (sh, hand, zs) => {
      const d = sub(hand, sh), l = len(d), L1 = 0.31, L2 = 0.3, ll = Math.min(l, L1 + L2 - 0.01);
      const a = (L1 * L1 - L2 * L2 + ll * ll) / (2 * ll), hgt = Math.sqrt(Math.max(0, L1 * L1 - a * a)), dn = nrm(d);
      let side = nrm(crs(dn, [0, 0, 1])); if (side[1] > 0) side = scl(side, -1);
      const elb = add(add(sh, scl(dn, a)), add(scl(side, hgt * 0.7), [0, 0, zs * hgt * 0.7]));
      const hd = add(sh, scl(dn, ll));
      E(segM(sh, elb, 0.06), P.jacket); E(segM(elb, hd, 0.05), P.jacket); E(basis([0.05, 0, 0], [0, 0.05, 0], [0, 0, 0.04], hd), P.glove);
      return hd;
    };
    const hL = arm(shL, handL, -1), hR = arm(shR, handR, 1);
    return { parts, kL, kR, hL, hR, neck, headC, ankL, ankR, shL, shR };
  }

  /* ---------- Ablauf Vorwärtsstart: fest gerechnet, 120 Bilder pro Sekunde */
  const STEPS = [
    { t: 0, h: 'Startcheck', p: 'Gurte zu, Retter, Kappe und Leinen frei, Wind und Luftraum prüfen.' },
    { t: 2.6, h: 'Aufziehen', p: 'A-Gurte in der Hand, Oberkörper vor, gleichmässig losgehen. Die Arme folgen dem Schirm.' },
    { t: 5.3, h: 'Kontrollieren', p: 'Kontrollblick nach oben: Kappe offen, über dir, Leinen frei. Vorschiessen kurz bremsen.' },
    { t: 7.7, h: 'Entscheiden', p: 'Stimmt alles? Nur dann weiter. Sonst abbrechen.' },
    { t: 8.5, h: 'Beschleunigen', p: 'Kräftig laufen, bis du abhebst. Erst in der Luft ins Gurtzeug setzen.' },
    { t: 12.6, h: 'In der Luft', p: 'Sitzen, Bremsen leicht, vom Hang weg fliegen.' },
  ];
  const T_END = 17;
  function buildTimeline() {
    const hz = 120, n = Math.ceil(T_END * hz) + 1, tl = [], dt = 1 / hz;
    let x = -1.2, y = null, airborne = false, tLift = 0, phase = 0, th = 97, om = 0, vPrev = 0;
    const speed = t => {
      if (t < 2.6) return 0;
      if (t < 6.0) return mix(0, 1.15, sstep(2.6, 3.4, t));
      if (t < 8.5) return mix(1.15, 0.75, sstep(5.9, 6.7, t));
      if (t < 11.6) return mix(0.75, 5.6, sstep(8.4, 11.3, t));
      return mix(5.6, 7.4, sstep(11.6, 13.6, t));
    };
    for (let i = 0; i < n; i++) {
      const t = i / hz, v = speed(t), acc = (v - vPrev) / dt; vPrev = v;
      x += v * dt;
      const gH = G(x, 0) + 0.93;
      if (!airborne && t > 10.4 && v > 4.4) {
        const yn = (y ?? gH) - 0.11 * v * dt;
        if (yn > G(x, 0) + 0.96) { airborne = true; tLift = t; }
      }
      if (airborne) y = Math.max(G(x, 0) + 0.96, y - 0.115 * v * dt * sstep(tLift, tLift + 1.2, t) - 0.02 * v * dt);
      else y = gH;
      // Schritte: Kadenz und Schrittlänge passen zur Geschwindigkeit, damit die Füsse nicht rutschen
      const gait = airborne ? 0 : clamp(v / 5.2, 0, 1), steps = mix(1.7, 2.9, gait);
      phase += dt * (v < 0.05 ? 0 : Math.PI * steps);
      const stepLen = v / steps, amp = Math.asin(clamp(stepLen / 2 / 0.86, 0, 0.75));
      // Schirm: gedämpfte Schwingung zu einem Ziel, Reibung am Boden, Trägheit beim Beschleunigen, Bremse dämpft
      let target = 97, wn = 2.0, zeta = 0.5;
      const brake = 0.34 * sstep(5.75, 6.05, t) * (1 - sstep(6.7, 7.5, t)) + 0.1 * sstep(7.2, 8, t) * (1 - sstep(9.2, 10.6, t)) + 0.1 * sstep(12.6, 13.6, t);
      if (t >= 2.65) target = airborne ? 2.5 : (t < 8.5 ? 0 : 3.5);
      if (t >= 2.65 && t < 5.2) wn = mix(0.8, 1.6, sstep(2.65, 4.4, t));             // Wand füllt sich, dann zieht der Schirm hoch
      zeta += brake * 1.6;
      let alp = wn * wn * (target - th) - 2 * zeta * wn * om;
      if (th > 84 && t > 2.65) alp -= 4 * om;                                       // Hinterkante schleift im Gras
      alp += clamp(acc, -3, 3) * 2.4;                                               // Pilot beschleunigt: Schirm bleibt kurz zurück
      if (airborne && t - tLift < dt * 1.5) om += 9;                                 // Abheben: kleiner Pendelschwung
      om += alp * dt; th += om * dt; if (th > 97) { th = 97; if (om > 0) om = 0; }
      const pull = sstep(2.6, 3.0, t) * (1 - sstep(5.4, 6.3, t));
      const lay = 1 - sstep(2.75, 4.3, t);
      const infl = mix(0.16, 1, sstep(2.85, 5.0, t));
      const lag = 17 * Math.sin(Math.PI * clamp((t - 2.7) / 3.5, 0, 1)) ** 1.4;
      const roll = 5 * Math.sin(Math.PI * clamp((t - 3.6) / 3.6, 0, 1)) ** 2 * (t < 7.2 ? 1 : 0);
      const sit = airborne ? sstep(tLift + 0.7, tLift + 2.6, t) : 0;
      const lean = mix(4 + 22 * pull + 10 * sstep(5.9, 6.3, t) * (1 - sstep(7.4, 8.4, t)) + 22 * sstep(8.5, 9.8, t) * (airborne ? 1 - sstep(tLift, tLift + 1.4, t) : 1), -12, sit);
      const head = -40 * sstep(5.95, 6.35, t) * (1 - sstep(7.1, 7.7, t)) + (t < 2.4 ? -14 * Math.sin(t * 1.25) ** 2 : 0) + 8 * sit;
      const kick = airborne ? (1 - sit) * 0.7 : 0;                                   // Beine laufen nach dem Abheben noch kurz weiter
      tl.push({ t, x, y, theta: th, lay, infl, lag, brake, sit, lean, head, gait: Math.max(gait, kick), amp: airborne ? 0.5 * (1 - sit) : amp, phase, pull, brakeHands: sstep(5.85, 6.45, t), roll, airborne });
    }
    // weich zeichnen (vor- und rückwärts), damit Übergänge ohne Ruck sind
    for (const k of ['lean', 'head', 'gait', 'amp', 'brakeHands', 'sit', 'brake', 'pull', 'roll']) {
      const a = 0.06;
      for (let i = 1; i < tl.length; i++) tl[i][k] = mix(tl[i - 1][k], tl[i][k], a);
      for (let i = tl.length - 2; i >= 0; i--) tl[i][k] = mix(tl[i + 1][k], tl[i][k], a);
    }
    return { hz, tl };
  }

  /* ---------- Szene montieren */
  function mount(el, scene = 'start', opts = {}) {
    el.classList.add('l3d');
    el.innerHTML = `<canvas class="l3d-cv"></canvas>
      <div class="l3d-cap"><b class="l3d-h"></b><span class="l3d-p"></span></div>
      <div class="l3d-bar"><button type="button" class="l3d-play" aria-label="Abspielen oder anhalten">❚❚</button>
        <input class="l3d-rng" type="range" min="0" max="${T_END * 100}" value="0" aria-label="Zeit">
        <button type="button" class="l3d-slow" aria-pressed="false">Zeitlupe</button></div>
      <div class="l3d-hint">Ziehen dreht · zwei Finger zoomen</div>`;
    const cv = el.querySelector('canvas');
    let R;
    try { R = mkGL(cv); } catch (e) { R = null; }
    if (!R) { el.innerHTML = '<p class="l3d-none">3D ist auf diesem Gerät nicht verfügbar.</p>'; return { destroy() {} }; }
    const { gl, U } = R;
    gl.enable(gl.DEPTH_TEST); gl.enable(gl.CULL_FACE); gl.cullFace(gl.BACK);
    const terrain = terrainMesh().map(p => mesh(R, p)), trees = mesh(R, treeMesh()), sky = mesh(R, skyMesh());
    const sph = mesh(R, sphere(16, 10)), cyl = mesh(R, cylinder(10));
    const topo = wingTopology(), wpos = new Float32Array(topo.nv * 3);
    const wing = mesh(R, { pos: wpos, nrm: wpos, col: topo.col, idx: topo.idx }, true);
    const shadowW = mesh(R, { pos: wpos, col: topo.col, idx: topo.idx }, true);
    const lines = mesh(R, { pos: [0, 0, 0, 0, 0, 0], col: [0, 0, 0, 0, 0, 0], lines: true }, true);
    const { hz, tl } = buildTimeline();
    // Ruhelängen der Leinen aus der Fluglage
    const restPos = new Float32Array(topo.nv * 3);
    wingPoints({ hang: [0, 0, 0], theta: 0, lay: 0, infl: 1, brake: 0, lag: 0, roll: 0 }, { pos: restPos });
    const rest = {};
    const riserTop = (k, row, side, fwd) => add(k, add(scl(fwd, 0.5), [0.04 * (1.5 - row), 0, 0]));
    const flatUp = [0, 1, 0];
    for (const g of LINES) g.groups.forEach((grp, gi) => {
      const kk = [0, 0, g.side * 0.21], rt = riserTop(kk, g.row, g.side, flatUp);
      const ws = grp.map(r => bottomAt(restPos, r, ROWS[g.row]));
      const cen = scl(ws.reduce((a, b) => add(a, b), [0, 0, 0]), 1 / ws.length), knot = lerp3(rt, cen, 0.62);
      rest[`${g.side}${g.row}${gi}`] = { main: len(sub(knot, rt)), top: ws.map(w => len(sub(w, knot))), f: 0.62 };
    });

    const sun = nrm([-0.42, 0.78, 0.46]);
    const cam = { az: 58, el: 11, dist: 16, uAz: 0, uEl: 0, uZoom: 1, user: false };
    let t = opts.t ?? 0, playing = !opts.paused, slow = false, last = performance.now(), raf = 0, dead = false;
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduce && opts.t == null) { playing = false; t = 7; }

    const $ = s => el.querySelector(s), rng = $('.l3d-rng'), btn = $('.l3d-play'), slowB = $('.l3d-slow');
    btn.onclick = () => { if (t >= T_END - 0.01) t = 0; playing = !playing; last = performance.now(); sync(); };
    slowB.onclick = () => { slow = !slow; slowB.setAttribute('aria-pressed', String(slow)); slowB.classList.toggle('on', slow); };
    rng.oninput = () => { t = rng.value / 100; playing = false; sync(); frame(); };
    function sync() { btn.textContent = playing ? '❚❚' : '▶'; }
    sync();
    // Bedienung: ziehen dreht, Rad oder zwei Finger zoomen
    const ptrs = new Map(); let pinch0 = 0, zoom0 = 1;
    cv.addEventListener('pointerdown', e => { cv.setPointerCapture(e.pointerId); ptrs.set(e.pointerId, [e.clientX, e.clientY]); if (ptrs.size === 2) { const [a, b] = [...ptrs.values()]; pinch0 = Math.hypot(a[0] - b[0], a[1] - b[1]); zoom0 = cam.uZoom; } });
    cv.addEventListener('pointermove', e => {
      const p = ptrs.get(e.pointerId); if (!p) return;
      if (ptrs.size === 1) { cam.uAz += (e.clientX - p[0]) * 0.35; cam.uEl = clamp(cam.uEl + (e.clientY - p[1]) * 0.2, -8, 50); cam.user = true; }
      ptrs.set(e.pointerId, [e.clientX, e.clientY]);
      if (ptrs.size === 2) { const [a, b] = [...ptrs.values()]; const d = Math.hypot(a[0] - b[0], a[1] - b[1]); if (pinch0) cam.uZoom = clamp(zoom0 * pinch0 / d, 0.45, 2.6); }
      if (!playing) frame();
    });
    const up = e => { ptrs.delete(e.pointerId); pinch0 = 0; };
    cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
    cv.addEventListener('wheel', e => { e.preventDefault(); cam.uZoom = clamp(cam.uZoom * Math.exp(e.deltaY * 0.001), 0.45, 2.6); if (!playing) frame(); }, { passive: false });

    function sample(tt) {
      const f = clamp(tt * hz, 0, tl.length - 1), i = Math.floor(f), j = Math.min(tl.length - 1, i + 1), k = f - i, a = tl[i], b = tl[j], o = {};
      for (const key in a) o[key] = typeof a[key] === 'number' ? mix(a[key], b[key], k) : a[key];
      return o;
    }
    function resize() {
      const dpr = Math.min(2, window.devicePixelRatio || 1), w = el.clientWidth, h = cv.clientHeight || el.clientHeight;
      if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); }
    }
    function frame() {
      if (dead) return;
      resize();
      const s = sample(t), grounded = s.airborne ? 0 : 1;
      const hipG = G(s.x, 0) + 0.04 + legDrop(s.gait, s.amp, s.phase, s.sit) + 0.06;
      const hip = [s.x, grounded ? hipG : Math.max(s.y, hipG), 0];
      // Hände: zuerst an den A-Gurten hinten oben, dann an den Bremsen
      const lam = s.lean * D2R, neck = add(hip, [Math.sin(lam) * 0.56, Math.cos(lam) * 0.56, 0]);
      const handA = z => add(neck, [-0.32, 0.12, z * 0.5]), handB = z => add(neck, [0.18 - 0.1 * s.sit, -0.08 - 0.25 * s.brake, z * 0.42]);
      const hb = s.brakeHands;
      const pil = pilotParts({ hip, lean: s.lean, head: s.head, gait: s.gait, amp: s.amp, phase: s.phase, sit: s.sit, handL: lerp3(handA(-1), handB(-1), hb), handR: lerp3(handA(1), handB(1), hb) });
      const hang = scl(add(pil.kL, pil.kR), 0.5);
      wingPoints({ hang, theta: s.theta, lay: s.lay, infl: s.infl, brake: s.brake, lag: s.lag, roll: s.roll * D2R, time: t }, { pos: wpos });
      const wn = calcNormals(wpos, topo.idx);
      upd(R, wing, { pos: wpos, nrm: wn, col: topo.col, idx: topo.idx });
      // Leinen und Tragegurte
      const L = { pos: [], col: [] };
      const wingUp = nrm(sub(bottomAt(wpos, (NR - 1) / 2, 0.3), hang));
      for (const g of LINES) g.groups.forEach((grp, gi) => {
        const kk = g.side < 0 ? pil.kL : pil.kR, rt = add(kk, add(scl(wingUp, 0.48), scl([1, 0, 0], 0.035 * (1.5 - g.row))));
        if (gi === 0) { L.pos.push(...kk, ...rt); L.col.push(...(g.row === 0 ? P.riserA : P.riser), ...(g.row === 0 ? P.riserA : P.riser)); }
        const ws = grp.map(r => bottomAt(wpos, r, ROWS[g.row])), rs = rest[`${g.side}${g.row}${gi}`];
        const cen = scl(ws.reduce((a, b) => add(a, b), [0, 0, 0]), 1 / ws.length);
        const dTot = len(sub(cen, rt)), restTot = rs.main + rs.top.reduce((a, b) => a + b, 0) / rs.top.length;
        const knot = lerp3(rt, cen, rs.main / restTot * Math.min(1, dTot / restTot) + (1 - Math.min(1, dTot / restTot)) * 0.5);
        sagLine(L, rt, knot, rs.main, g.color);
        ws.forEach((w, wi) => sagLine(L, knot, w, rs.top[wi], g.color));
      });
      // Bremsleinen zur Hand
      for (const side of [-1, 1]) {
        const hand = side < 0 ? pil.hL : pil.hR, tes = [];
        for (let r = 0; r < NR; r += W.sub * 2) { const sr = r / (NR - 1) * 2 - 1; if (sr * side > 0.2) tes.push(bottomAt(wpos, r, 0.995)); }
        const cen = scl(tes.reduce((a, b) => add(a, b), [0, 0, 0]), 1 / tes.length), knot = lerp3(hand, cen, 0.55);
        sagLine(L, hand, knot, len(sub(knot, hand)) + 0.6 * s.lay, BRK);
        tes.forEach(w => sagLine(L, knot, w, len(sub(w, knot)) + 0.3 * s.lay, BRK));
      }
      upd(R, lines, L);
      // Schatten: alles entlang der Sonne auf den Boden legen
      const proj = (x, y, z) => { let tt = (y - G(x, z)) / sun[1]; for (let k = 0; k < 2; k++) { const sx = x - sun[0] * tt, sz = z - sun[2] * tt; tt = (y - G(sx, sz) - 0.03) / sun[1]; } return [x - sun[0] * tt, y - sun[1] * tt, z - sun[2] * tt]; };
      const sp = new Float32Array(wpos.length);
      for (let i = 0; i < wpos.length; i += 3) { const q = proj(wpos[i], wpos[i + 1], wpos[i + 2]); sp[i] = q[0]; sp[i + 1] = q[1] + 0.02; sp[i + 2] = q[2]; }
      upd(R, shadowW, { pos: sp, col: topo.col, idx: topo.idx });

      // Kamera folgt dem Piloten
      const auto = { az: mix(128, 96, sstep(1, 8, t)) - mix(0, 8, sstep(11, 16, t)), el: mix(8, 14, sstep(3, 9, t)) + 6 * sstep(11.5, 16, t), dist: mix(12.5, 16.5, sstep(2.5, 7, t)) + 14 * sstep(11, 16.5, t) };
      // Hochformat (Handy): gleich viel Breite zeigen wie im Querformat, halb über den Blickwinkel, halb über Abstand
      const asp = cv.width / Math.max(1, cv.height), wide = Math.max(1, 1.45 / asp), wFov = Math.min(wide, 1.45);
      const az = (auto.az + cam.uAz) * D2R, el2 = clamp(auto.el + cam.uEl, -6, 70) * D2R, dist = auto.dist * cam.uZoom * (wide / wFov);
      const tgt = add(hip, [1.6 - 1.2 * s.lay - 1.6 * (wide - 1) * s.lay + 9 * sstep(11.5, 16, t), mix(2.2, 3.4, 1 - s.lay) - 4 * sstep(11.5, 16, t), 0]);
      const eye = [tgt[0] - Math.cos(az) * Math.cos(el2) * dist, tgt[1] + Math.sin(el2) * dist, tgt[2] + Math.sin(az) * Math.cos(el2) * dist];
      const gE = G(eye[0], eye[2]) + mix(1.6, 7, sstep(8, 40, eye[0])); if (eye[1] < gE) eye[1] = gE;
      const V = lookAt(eye, tgt), Pm = persp(2 * Math.atan(Math.tan(25 * D2R) * wFov), asp, 0.25, 16000);
      const VP = mul(Pm, V);
      gl.viewport(0, 0, cv.width, cv.height);
      gl.clearColor(0.85, 0.91, 0.95, 1); gl.clearStencil(0); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT | gl.STENCIL_BUFFER_BIT);
      gl.uniformMatrix4fv(U.uVP, false, VP);
      gl.uniform3fv(U.uL, sun); gl.uniform3fv(U.uSun, [1.05, 0.98, 0.88]); gl.uniform3fv(U.uSky, [0.42, 0.52, 0.66]); gl.uniform3fv(U.uGnd, [0.24, 0.26, 0.2]);
      gl.uniform3fv(U.uFog, [0.74, 0.82, 0.9]); gl.uniform3fv(U.uCam, eye); gl.uniform1f(U.uFogD, 1 / 2300);
      // Himmel
      gl.depthMask(false); gl.disable(gl.CULL_FACE);
      draw(R, sky, basis([14000, 0, 0], [0, 14000, 0], [0, 0, 14000], eye), null, { mode: 2 });
      gl.depthMask(true); gl.enable(gl.CULL_FACE);
      for (const m of terrain) draw(R, m, ID, null, {});
      draw(R, trees, ID, null, {});
      // Windsack am Startplatz
      const wsP = [-4.5, G(-4.5, -6), -6];
      draw(R, cyl, basis([0.04, 0, 0], [0, 2.1, 0], [0, 0, 0.04], add(wsP, [0, 2.1, 0])), null, { tint: hexc('#d7d7d2'), spec: 0.3 });
      const fl = Math.sin(t * 7) * 0.08;
      for (let k = 0; k < 4; k++) {
        const a0 = add(wsP, [-k * 0.33, 4.05 - k * 0.07 + fl * k * 0.3, fl * k * 0.5]), a1 = add(wsP, [-(k + 1) * 0.33, 4.05 - (k + 1) * 0.07 + fl * (k + 1) * 0.3, fl * (k + 1) * 0.5]);
        draw(R, sph, segM(a0, a1, 0.2 - k * 0.03, null, [0, 1, 0]), null, { tint: k % 2 ? hexc('#f2f2ee') : hexc('#ff5a1f'), spec: 0.1 });
      }
      // Schatten (Stencil: jede Stelle nur einmal abdunkeln)
      gl.enable(gl.STENCIL_TEST); gl.stencilFunc(gl.EQUAL, 0, 0xff); gl.stencilOp(gl.KEEP, gl.KEEP, gl.INCR);
      gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA); gl.depthMask(false); gl.disable(gl.CULL_FACE);
      gl.enable(gl.POLYGON_OFFSET_FILL); gl.polygonOffset(-2, -4);
      draw(R, shadowW, ID, null, { mode: 3, alpha: 0.3 });
      for (const pt of pil.parts) {
        const M = pt.M, c = [M[12], M[13], M[14]], q = proj(c[0], c[1], c[2]);
        const sx = Math.hypot(M[0], M[1], M[2]), sz = Math.hypot(M[8], M[9], M[10]), sy = Math.hypot(M[4], M[5], M[6]);
        const r = Math.max(sx, sz);
        draw(R, sph, basis([Math.max(r, sy * 0.6), 0, 0], [0, 0.01, 0], [0, 0, r], q), null, { mode: 3, alpha: 0.3 });
      }
      gl.disable(gl.POLYGON_OFFSET_FILL); gl.depthMask(true); gl.disable(gl.STENCIL_TEST);
      // Leinen
      draw(R, lines, ID, null, { mode: 1, alpha: 0.55 });
      gl.disable(gl.BLEND); gl.enable(gl.CULL_FACE);
      // Pilot
      for (const pt of pil.parts) draw(R, sph, pt.M, null, { tint: pt.col, spec: pt.spec });
      // Schirm (beidseitig, Licht scheint durchs Tuch)
      gl.disable(gl.CULL_FACE);
      draw(R, wing, ID, null, { trans: 0.55, spec: 0.12 });
      gl.enable(gl.CULL_FACE);

      // Text zum Schritt
      let st = STEPS[0]; for (const x of STEPS) if (t >= x.t) st = x;
      const hEl = $('.l3d-h'), pEl = $('.l3d-p');
      const hTxt = `${STEPS.indexOf(st) + 1}. ${st.h}`;
      if (hEl.textContent !== hTxt) { hEl.textContent = hTxt; pEl.textContent = st.p; }
      if (document.activeElement !== rng) rng.value = Math.round(t * 100);
      el.dataset.step = String(STEPS.indexOf(st));
    }
    function loop(now) {
      if (dead) return;
      if (!el.isConnected) { destroy(); return; }
      const dt = Math.min(0.05, (now - last) / 1000); last = now;
      // nicht sichtbar (weggescrollt, anderer Reiter, App im Hintergrund): nicht zeichnen, Zeit steht
      if (!seen || document.hidden || !el.clientWidth) { raf = requestAnimationFrame(loop); return; }
      if (playing) { t += dt * (slow ? 0.33 : 1); if (t >= T_END) { t = T_END; playing = !!opts.loop; if (opts.loop) t = 0; sync(); } }
      frame();
      raf = requestAnimationFrame(loop);
    }
    let seen = true;
    const io = typeof IntersectionObserver === 'function' ? new IntersectionObserver(es => { seen = es.at(-1).isIntersecting; }) : null;
    io?.observe(el);
    function destroy() { dead = true; io?.disconnect(); cancelAnimationFrame(raf); const ext = gl.getExtension('WEBGL_lose_context'); ext?.loseContext(); }
    frame(); raf = requestAnimationFrame(loop);
    return { destroy, seek(x) { t = clamp(x, 0, T_END); frame(); }, play() { playing = true; last = performance.now(); sync(); }, pause() { playing = false; sync(); }, get t() { return t; }, steps: STEPS, duration: T_END };
  }

  window.AFCLearn3D = { mount, scenes: ['start'], _test: { buildTimeline, H, wingTopology, STEPS, T_END } };
})();
