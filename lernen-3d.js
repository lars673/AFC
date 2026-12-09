// AFC Lernen 3D: wirklichkeitsnahe Abläufe als Echtzeit-3D (WebGL, ohne Zusatzpakete).
// Eigenes Modell: Gleitschirm mit Zellen, Profil, Bogen, Leinen in Kaskaden, Tragegurten und Bremsen,
// Pilot mit Gurtzeug, Gelände mit Startplatz, Wald, Tal, See, Landewiese und Bergen, Licht mit Sonne, Himmel,
// Dunst und Schatten, Wolken, Luftströmung als Linien, Beschriftungen.
// Jede Szene ist fest gerechnet (gleiche Zeit = gleiches Bild), darum lässt sie sich anhalten, spulen und in
// Zeitlupe zeigen. Die Szenen selbst stehen in lernen-3d-szenen.js (AFCLearn3D.def).
// Im Browser: window.AFCLearn3D.mount(el, 'start').
(() => {
  'use strict';
  const D2R = Math.PI / 180;
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const mix = (a, b, f) => a + (b - a) * f;
  const sstep = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
  /** 0 → 1 → 0: an zwischen a und b, aus zwischen c und d. */
  const pulse = (a, b, c, d, x) => sstep(a, b, x) * (1 - sstep(c, d, x));
  const hexc = h => { const n = parseInt(h.slice(1), 16); return [(n >> 16 & 255) / 255, (n >> 8 & 255) / 255, (n & 255) / 255]; };
  const mixc = (a, b, f) => [mix(a[0], b[0], f), mix(a[1], b[1], f), mix(a[2], b[2], f)];

  /* ---------- Vektoren und Matrizen (spaltenweise) */
  const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const scl = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const crs = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const len = a => Math.hypot(a[0], a[1], a[2]);
  const nrm = a => { const l = len(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
  const lerp3 = (a, b, f) => [mix(a[0], b[0], f), mix(a[1], b[1], f), mix(a[2], b[2], f)];
  /** Punkt p um die Achse k (Einheitsvektor) drehen. */
  const rotAx = (p, k, a) => { const c = Math.cos(a), s = Math.sin(a), d = dot(k, p), x = crs(k, p); return [p[0] * c + x[0] * s + k[0] * d * (1 - c), p[1] * c + x[1] * s + k[1] * d * (1 - c), p[2] * c + x[2] * s + k[2] * d * (1 - c)]; };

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
  /** Quader/Kugel an Stelle p mit Halbachsen (sx, sy, sz), um die Hochachse gedreht. */
  const boxM = (p, sx, sy, sz, yaw = 0) => basis([Math.cos(yaw) * sx, 0, -Math.sin(yaw) * sx], [0, sy, 0], [Math.sin(yaw) * sz, 0, Math.cos(yaw) * sz], p);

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

  /* ---------- Gelände: Startplatz auf einer Schulter (0/0/0), Hang nach +x, Talboden auf -820 m mit See und
     Landewiese, Bergkette gegenüber (x > 2200) und auf beiden Seiten. Sonne von hinten links (Südhang = +z). */
  const FLOOR = -820, LAKE = { x: 1380, z: -260, rx: 640, rz: 190 };
  const FIELD = { x: 1150, z: 560, hx: 130, hz: 62 };                         // Landewiese im Tal
  const CABLE = { z: 650, x0: 760, x1: 1720, h: 14 };                         // Stromleitung am Wiesenrand
  function slopeY(x, z) {
    const u = Math.max(0, x - 7);
    let y = -0.1 * x - 0.06 * u * u / (1 + 0.09 * u);
    y -= 0.0022 * z * z * sstep(-30, 80, x) + 0.0009 * z * z * (1 - sstep(-30, 80, x));
    { const u = Math.max(0, -x - 12); y += 0.004 * u * u / (1 + u / 250); }      // Berg hinter dem Start, flacht weit hinten ab
    return y;
  }
  function H(x, z) {
    const r = Math.hypot(x, z);
    let y = slopeY(x, z);
    y += fbm(x / 22, z / 22, 3) * (0.12 + 2.4 * sstep(8, 60, r)) + fbm(x / 260, z / 260, 4) * 90 * sstep(80, 900, r);
    y = FLOOR + softplus(y - FLOOR, 30);
    y += 1700 * sstep(2200, 5200, x) * (0.4 + 0.6 * ridged(x / 1700, z / 1700));
    y += 1500 * sstep(2400, 5200, Math.abs(z)) * (0.4 + 0.6 * ridged(x / 1600 + 3, z / 1600));
    const lk = ((x - LAKE.x) / LAKE.rx) ** 2 + ((z - LAKE.z) / LAKE.rz) ** 2;
    if (lk < 1.25) y = mix(y, FLOOR - 2, sstep(1.25, 0.95, lk));
    return y;
  }
  const G = (x, z) => H(x, z);
  /** Schnelle Höhe für jedes Bild (Schirm am Boden, Schatten, Leinen): Gitter 0,5 m, bilinear, Werte gemerkt.
      Weicht höchstens wenige Zentimeter von H ab, spart aber tausende Rauschberechnungen pro Bild. */
  /*  Nahe am Startplatz und am Schwerpunkt der Szene 0,5 m, weiter weg gröber (wie das Geländenetz). */
  const GC = new Map(), GF = { x: 0, z: 0 };
  const gcv = (L, i, j) => { const k = (L * 32768 + i + 16384) * 32768 + j + 16384; let v = GC.get(k); if (v === undefined) { if (GC.size > 150000) GC.clear(); const c = 0.5 * 2 ** L; v = H(i * c, j * c); GC.set(k, v); } return v; };
  function Gf(x, z) {
    const d = Math.min(Math.hypot(x, z), Math.hypot(x - GF.x, z - GF.z));
    const L = d < 300 ? 0 : Math.min(4, Math.floor(Math.log2(d / 300)) + 1), c = 0.5 * 2 ** L;
    const fx = x / c, fz = z / c, i = Math.floor(fx), j = Math.floor(fz), u = fx - i, v = fz - j;
    return mix(mix(gcv(L, i, j), gcv(L, i + 1, j), u), mix(gcv(L, i, j + 1), gcv(L, i + 1, j + 1), u), v);
  }
  const inLake = (x, z) => ((x - LAKE.x) / LAKE.rx) ** 2 + ((z - LAKE.z) / LAKE.rz) ** 2 < 0.98;

  /* ---------- WebGL. uMode: 0 beleuchtet, 1 unbeleuchtet + Dunst, 2 Himmel, 3 Schatten, 4 Wolke (weicher Rand) */
  const VS = `attribute vec3 aP;attribute vec3 aN;attribute vec3 aC;uniform mat4 uVP;uniform mat4 uM;uniform mat3 uNM;
varying vec3 vN;varying vec3 vC;varying vec3 vW;varying float vS;
void main(){vec4 w=uM*vec4(aP,1.);vW=w.xyz;vN=uNM*aN;vC=aC;vS=0.;gl_Position=uVP*w;}`;
  /* Viele Ellipsoide mit einem Aufruf (Pilot, Schatten, Wolkenballen): je Instanz drei Achsen, Mitte, Farbe, Glanz.
     Normale = inverse Transponierte für Achsen, die senkrecht aufeinander stehen. */
  const VSI = `attribute vec3 aP;attribute vec3 aN;attribute vec3 aIa;attribute vec3 aIb;attribute vec3 aIc;attribute vec3 aIo;attribute vec3 aIC;attribute float aIS;
uniform mat4 uVP;varying vec3 vN;varying vec3 vC;varying vec3 vW;varying float vS;
void main(){vec3 w=aIo+aIa*aP.x+aIb*aP.y+aIc*aP.z;vW=w;
vN=aIa*(aN.x/max(dot(aIa,aIa),1e-8))+aIb*(aN.y/max(dot(aIb,aIb),1e-8))+aIc*(aN.z/max(dot(aIc,aIc),1e-8));
vC=aIC;vS=aIS;gl_Position=uVP*vec4(w,1.);}`;
  const FS = `precision highp float;varying vec3 vN;varying vec3 vC;varying vec3 vW;varying float vS;
uniform vec3 uL;uniform vec3 uSun;uniform vec3 uSky;uniform vec3 uGnd;uniform vec3 uFog;uniform vec3 uCam;uniform vec3 uTint;
uniform float uFogD;uniform float uTrans;uniform float uSpec;uniform float uAlpha;uniform float uMode;uniform float uDet;
float hh(vec2 p){p=mod(p,289.);return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
float vn(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(hh(i),hh(i+vec2(1,0)),f.x),mix(hh(i+vec2(0,1)),hh(i+vec2(1,1)),f.x),f.y);}
float tn(vec2 a,vec2 b,float k,float s){return mix(vn(a/s),vn(b/s),k);}
void main(){
 if(uMode>2.5&&uMode<3.5){gl_FragColor=vec4(0.03,0.04,0.06,uAlpha);return;}
 vec3 c=vC*uTint;vec3 col;float a=uAlpha;
 vec3 n=normalize(vN);if(!gl_FrontFacing)n=-n;vec3 V=normalize(uCam-vW);
 if(uDet>.5){
  // Gelände: feine Struktur pro Pixel (Gras, Fels, Wald), damit grosse Netzzellen nicht verschmiert wirken
  float d=length(uCam-vW),k=1.-smoothstep(.55,.9,n.y);vec2 a1=vW.xz,b1=vec2(vW.x+vW.z,vW.y*1.6);
  float m=tn(a1,b1,k,90.)*.45+tn(a1,b1,k,23.)*.35*(1.-smoothstep(900.,3000.,d))+tn(a1,b1,k,5.)*.2*(1.-smoothstep(120.,500.,d));
  c*=.8+.4*m;
  float rk=smoothstep(.78,.6,n.y+.12*(m-.5));c=mix(c,mix(vec3(.47,.45,.42),vec3(.62,.6,.56),m)*mix(1.,.8,step(vW.y,-600.)),rk*.55*smoothstep(-700.,-500.,vW.y));
 }
 if(uMode>3.5){float d=dot(n,uL);col=c*(mix(uGnd,uSky,n.y*.5+.5)*1.5+uSun*(max(d,0.)*.75+.25));
  a*=smoothstep(.02,.6,abs(dot(n,V)));}
 else if(uMode>0.5){col=c;}else{
  float d=dot(n,uL);
  vec3 amb=mix(uGnd,uSky,n.y*.5+.5);
  col=c*(amb+uSun*max(d,0.));
  col+=c*uSun*uTrans*max(-d,0.);
  vec3 Hh=normalize(uL+V);col+=uSun*(uSpec+vS)*pow(max(dot(n,Hh),0.),36.);
 }
 if(uMode<1.5||uMode>3.5){float dist=length(uCam-vW);float f=1.-exp(-pow(dist*uFogD,1.35));
  float hz=clamp(1.-(vW.y+900.)/3200.,0.,1.);col=mix(col,uFog,clamp(f*(.75+.25*hz),0.,1.));}
 col=col/(1.+col*.18)*1.12;
 gl_FragColor=vec4(pow(col,vec3(.96)),a);}`;

  function mkGL(canvas) {
    const gl = canvas.getContext('webgl', { antialias: true, stencil: true, alpha: false, preserveDrawingBuffer: false }) ||
      canvas.getContext('experimental-webgl', { antialias: true, stencil: true });
    if (!gl) return null;
    const sh = (t, s) => { const o = gl.createShader(t); gl.shaderSource(o, s); gl.compileShader(o); if (!gl.getShaderParameter(o, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(o)); return o; };
    const prog = (vs, attrs) => {
      const p = gl.createProgram(); gl.attachShader(p, sh(gl.VERTEX_SHADER, vs)); gl.attachShader(p, sh(gl.FRAGMENT_SHADER, FS));
      attrs.forEach((a, i) => a && gl.bindAttribLocation(p, i, a));
      gl.linkProgram(p); if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
      const U = {}; for (const n of ['uVP', 'uM', 'uNM', 'uL', 'uSun', 'uSky', 'uGnd', 'uFog', 'uCam', 'uTint', 'uFogD', 'uTrans', 'uSpec', 'uAlpha', 'uMode', 'uDet']) U[n] = gl.getUniformLocation(p, n);
      return { p, U };
    };
    const main = prog(VS, ['aP', 'aN', 'aC']);
    gl.useProgram(main.p);
    const A = { P: 0, N: 1, C: 2 };
    let I = null;
    const ext = gl.getExtension('ANGLE_instanced_arrays');
    if (ext) { try { I = { ...prog(VSI, ['aP', 'aN', null, 'aIa', 'aIb', 'aIc', 'aIo', 'aIC', 'aIS']), ext, buf: gl.createBuffer() }; } catch (e) { I = null; } }
    return { gl, U: main.U, A, p: main.p, I };
  }
  function mesh(R, d, dyn) {
    const { gl } = R, m = { n: 0, lines: !!d.lines, dyn };
    m.p = gl.createBuffer(); m.nb = gl.createBuffer(); m.c = gl.createBuffer();
    if (d.idx) m.i = gl.createBuffer();
    upd(R, m, d); return m;
  }
  /** Puffer füllen. Bei gleicher Grösse nur überschreiben (schneller, kein neuer Speicher). keep: Farbe und Indizes bleiben. */
  function upd(R, m, d, keep) {
    const { gl } = R, u = m.dyn ? gl.DYNAMIC_DRAW : gl.STATIC_DRAW;
    const put = (tgt, buf, arr, key) => {
      gl.bindBuffer(tgt, buf);
      if (m.dyn && m[key] === arr.length) gl.bufferSubData(tgt, 0, arr); else { gl.bufferData(tgt, arr, u); m[key] = arr.length; }
    };
    put(gl.ARRAY_BUFFER, m.p, d.pos instanceof Float32Array ? d.pos : new Float32Array(d.pos), 'sp');
    if (d.nrm || !keep) put(gl.ARRAY_BUFFER, m.nb, d.nrm instanceof Float32Array ? d.nrm : new Float32Array(d.nrm || d.pos.length), 'sn');
    if (!keep) put(gl.ARRAY_BUFFER, m.c, d.col instanceof Float32Array ? d.col : new Float32Array(d.col), 'sc');
    if (d.idx) { if (!keep) put(gl.ELEMENT_ARRAY_BUFFER, m.i, d.idx instanceof Uint16Array ? d.idx : new Uint16Array(d.idx), 'si'); m.n = d.idx.length; }
    else m.n = d.pos.length / 3;
  }
  function draw(R, m, M = ID, NM, o = {}) {
    const { gl, U, A } = R;
    if (!m.n) return;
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
  /** Instanzen-Liste: je 16 Zahlen (Achse a, b, c, Mitte, Farbe, Glanz). */
  function instList() { return { a: new Float32Array(16 * 64), n: 0 }; }
  function instPush(L, M, col, spec = 0) {
    if ((L.n + 1) * 16 > L.a.length) { const b = new Float32Array(L.a.length * 2); b.set(L.a); L.a = b; }
    const a = L.a, k = L.n++ * 16;
    a[k] = M[0]; a[k + 1] = M[1]; a[k + 2] = M[2]; a[k + 3] = M[4]; a[k + 4] = M[5]; a[k + 5] = M[6];
    a[k + 6] = M[8]; a[k + 7] = M[9]; a[k + 8] = M[10]; a[k + 9] = M[12]; a[k + 10] = M[13]; a[k + 11] = M[14];
    a[k + 12] = col[0]; a[k + 13] = col[1]; a[k + 14] = col[2]; a[k + 15] = spec;
  }
  function drawInst(R, m, L, o = {}) {
    const { gl, I } = R;
    if (!L.n) return;
    if (!I) {                                                                  // ohne Erweiterung: einzeln zeichnen
      const a = L.a;
      for (let i = 0; i < L.n; i++) { const k = i * 16; draw(R, m, new Float32Array([a[k], a[k + 1], a[k + 2], 0, a[k + 3], a[k + 4], a[k + 5], 0, a[k + 6], a[k + 7], a[k + 8], 0, a[k + 9], a[k + 10], a[k + 11], 1]), null, { ...o, tint: [a[k + 12], a[k + 13], a[k + 14]], spec: (o.spec || 0) + a[k + 15] }); }
      L.n = 0; return;
    }
    const U = I.U, ext = I.ext;
    gl.useProgram(I.p);
    gl.uniform3fv(U.uTint, o.tint || [1, 1, 1]); gl.uniform1f(U.uTrans, o.trans || 0); gl.uniform1f(U.uSpec, o.spec || 0);
    gl.uniform1f(U.uAlpha, o.alpha ?? 1); gl.uniform1f(U.uMode, o.mode || 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, m.p); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, m.nb); gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 0, 0);
    gl.disableVertexAttribArray(2);
    gl.bindBuffer(gl.ARRAY_BUFFER, I.buf); gl.bufferData(gl.ARRAY_BUFFER, L.a.subarray(0, L.n * 16), gl.DYNAMIC_DRAW);
    const lay = [[3, 3, 0], [4, 3, 3], [5, 3, 6], [6, 3, 9], [7, 3, 12], [8, 1, 15]];
    for (const [loc, sz, off] of lay) { gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, sz, gl.FLOAT, false, 64, off * 4); ext.vertexAttribDivisorANGLE(loc, 1); }
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, m.i); ext.drawElementsInstancedANGLE(gl.TRIANGLES, m.n, gl.UNSIGNED_SHORT, 0, L.n);
    for (const [loc] of lay) { ext.vertexAttribDivisorANGLE(loc, 0); gl.disableVertexAttribArray(loc); }
    gl.useProgram(R.p);
    L.n = 0;
  }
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
  function cube() {
    const pos = [], nrmv = [], idx = [];
    const F = [[[1, 0, 0], [0, 1, 0], [0, 0, 1]], [[-1, 0, 0], [0, 1, 0], [0, 0, -1]], [[0, 1, 0], [0, 0, 1], [1, 0, 0]], [[0, -1, 0], [0, 0, -1], [1, 0, 0]], [[0, 0, 1], [1, 0, 0], [0, 1, 0]], [[0, 0, -1], [-1, 0, 0], [0, 1, 0]]];
    for (const [n, u, v] of F) {
      const b = pos.length / 3;
      for (const [a, c] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) { pos.push(n[0] + u[0] * a + v[0] * c, n[1] + u[1] * a + v[1] * c, n[2] + u[2] * a + v[2] * c); nrmv.push(...n); }
      idx.push(b, b + 1, b + 2, b, b + 2, b + 3);
    }
    return { pos, nrm: nrmv, col: pos.map(() => 1), idx };
  }

  /* ---------- Gelände-Netz: dicht um den Startplatz und um den Schwerpunkt der Szene */
  function axisSteps(min, max, step0, grow, dense, c = 0, cap = 140) {             // cap: weit weg nicht zu grob (sonst Streifen)
    const a = [c]; let s = step0;
    for (let x = c; x < max;) { x += x - c < dense ? step0 : (s = Math.min(cap, s * grow)); a.push(Math.min(x, max)); if (x >= max) break; }
    const b = []; s = step0;
    for (let x = c; x > min;) { x -= c - x < dense ? step0 : (s = Math.min(cap, s * grow)); b.push(Math.max(x, min)); if (x <= min) break; }
    return [...b.reverse(), ...a];
  }
  const C = {
    grass: hexc('#5c8640'), grass2: hexc('#77994d'), mowed: hexc('#86a85b'), forest: hexc('#2e4a26'), forest2: hexc('#3b5a2c'),
    rock: hexc('#8b867e'), rock2: hexc('#6f6b66'), snow: hexc('#eef1f4'), water: hexc('#3f7591'), valley: hexc('#7d9d50'), path: hexc('#a99c80'),
    field1: hexc('#9bb25e'), field2: hexc('#b8b06a'), field3: hexc('#6f9443'), road: hexc('#8c8a84'),
  };
  function terrainMesh(focus, lite) {                                          // lite: Telefon, etwa halb so viele Punkte
    const [fx, fz] = focus || [0, 0], far = Math.hypot(fx, fz) > 60, k = lite ? 1.45 : 1, g = lite ? 1.1 : 1;
    const xs = far ? axisSteps(-3500, 7000, 2 * k, 1.07 * g, 180, fx) : axisSteps(-3500, 7000, 0.7 * k, 1.08 * g, 22);
    const zs = far ? axisSteps(-7000, 7000, 2 * k, 1.07 * g, 160, fz) : axisSteps(-7000, 7000, 0.7 * k, 1.08 * g, 18);
    const nx = xs.length, nz = zs.length, pos = new Float32Array(nx * nz * 3), col = new Float32Array(nx * nz * 3), nr = new Float32Array(nx * nz * 3);
    for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
      const x = xs[i], z = zs[j], y = H(x, z), k = (j * nx + i) * 3, e = Math.max(0.4, Math.min(Math.hypot(x, z), Math.hypot(x - fx, z - fz)) * 0.004);
      const n = nrm([-(H(x + e, z) - H(x - e, z)) / (2 * e), 1, -(H(x, z + e) - H(x, z - e)) / (2 * e)]);
      pos[k] = x; pos[k + 1] = y; pos[k + 2] = z; nr[k] = n[0]; nr[k + 1] = n[1]; nr[k + 2] = n[2];
      const c = groundColor(x, y, z, n[1], fx, fz); col[k] = c[0]; col[k + 1] = c[1]; col[k + 2] = c[2];
    }
    const parts = [], rowsPer = Math.floor(65000 / nx);
    for (let j0 = 0; j0 < nz - 1; j0 += rowsPer - 1) {
      const j1 = Math.min(nz - 1, j0 + rowsPer - 1), rows = j1 - j0 + 1;
      const p = pos.subarray(j0 * nx * 3, (j1 + 1) * nx * 3), c = col.subarray(j0 * nx * 3, (j1 + 1) * nx * 3), nn = nr.subarray(j0 * nx * 3, (j1 + 1) * nx * 3);
      const idx = new Uint16Array((rows - 1) * (nx - 1) * 6); let q = 0;
      for (let j = 0; j < rows - 1; j++) for (let i = 0; i < nx - 1; i++) { const a = j * nx + i, b = a + nx; idx[q++] = a; idx[q++] = b; idx[q++] = a + 1; idx[q++] = a + 1; idx[q++] = b; idx[q++] = b + 1; }
      parts.push({ pos: p, col: c, nrm: nn, idx });
    }
    return parts;
  }
  function groundColor(x, y, z, ny, fx = 0, fz = 0) {
    const dmin = Math.min(Math.hypot(x, z), Math.hypot(x - fx, z - fz)), cs = dmin * 0.06;   // ungefähre Zellgrösse: feines Rauschen weit weg ausblenden
    const n1 = mix(fbm(x / 9, z / 9, 3) * 0.5 + 0.5, 0.5, sstep(3, 18, cs)), n2 = fbm(x / 140 + 5, z / 140, 4);
    let c = mixc(C.grass, C.grass2, n1);
    if (x > -14 && x < 9 && Math.abs(z) < 9 + 2 * n1) c = mixc(C.mowed, C.grass2, 0.25 + 0.2 * Math.sin(z * 1.6) ** 2);
    if (Math.abs(z + 11 + 2 * Math.sin(x / 7)) < 0.8 && x < 6 && x > -80) c = mixc(c, C.path, 0.75);
    const forest = x > 16 && y > FLOOR + 25 && y < 520 && n2 > -0.05 - 0.25 * sstep(40, 120, x) && ny > 0.62;
    if (forest) c = mixc(C.forest, C.forest2, n1);
    if (y < FLOOR + 14) {
      // Talboden: Felder im Flickenteppich, eine Strasse, die gemähte Landewiese
      const cx = Math.floor((x + 37) / 95), cz = Math.floor((z + 11) / 70), hsh = hash(cx * 7 + 3, cz * 13 + 1);
      c = mixc(hsh < 0.33 ? C.field1 : hsh < 0.6 ? C.field3 : hsh < 0.8 ? C.valley : C.field2, mixc(C.field1, C.field3, 0.5), sstep(25, 70, cs));
      c = mixc(c, C.grass2, n1 * 0.3);
      if (Math.abs(z - 380 - 30 * Math.sin(x / 300)) < 3.5) c = C.road;
      if (Math.abs(x - FIELD.x) < FIELD.hx && Math.abs(z - FIELD.z) < FIELD.hz) c = mixc(C.mowed, C.grass2, 0.2 + 0.25 * (Math.floor((x - FIELD.x) / 9) & 1));
    }
    if (ny < 0.74) c = mixc(c, mixc(C.rock, C.rock2, n1), sstep(0.74, 0.55, ny));
    if (y > 380) c = mixc(c, mixc(C.rock, C.rock2, n1), sstep(380, 700, y));
    if (y > 820 && ny > 0.5) c = mixc(c, C.snow, sstep(820, 1050, y + 120 * n2) * sstep(0.5, 0.7, ny));
    if (inLake(x, z)) c = C.water;
    const far = sstep(900, 2600, Math.min(Math.hypot(x, z), Math.hypot(x - FIELD.x, z - FIELD.z) + 300)) * (1 - 0.7 * sstep(60, 400, Math.hypot(fx, fz)));
    if (far > 0 && !inLake(x, z)) c = mixc(c, mixc(hexc('#7c8a86'), hexc('#5d7354'), n1), far * 0.55);
    return c;
  }
  /** Bäume: Tannen am Hang, dazu Laubbäume (kind 1) aus der Szene. */
  function treeMesh(extra = []) {
    const pos = [], col = [], idx = [], nrmv = [];
    const trunk = (x, z, y0, h, r) => {
      const seg = 7, base = pos.length / 3, tc = hexc('#5a4632');
      for (let i = 0; i <= seg; i++) { const u = i / seg * 2 * Math.PI, c = Math.cos(u), s = Math.sin(u); pos.push(x + c * r, y0 - 0.3, z + s * r, x + c * r, y0 + h, z + s * r); nrmv.push(c, 0, s, c, 0, s); col.push(...tc, ...tc); }
      for (let i = 0; i < seg; i++) { const a = base + i * 2; idx.push(a, a + 1, a + 2, a + 2, a + 1, a + 3); }
    };
    const cone = (x, z, h, r, dark) => {
      const y0 = G(x, z), seg = 9, lc = mixc(hexc('#2a4424'), hexc('#3d5e30'), dark);
      trunk(x, z, y0, h * 0.3, r * 0.09);
      for (let t = 0; t < 3; t++) {
        const b2 = pos.length / 3, yb = y0 + h * (0.18 + t * 0.24), yt = y0 + h * (0.55 + t * 0.22), rr = r * (1 - t * 0.27);
        pos.push(x, yt, z); nrmv.push(0, 1, 0); col.push(...mixc(lc, [1, 1, 1], 0.05));
        for (let i = 0; i <= seg; i++) { const u = i / seg * 2 * Math.PI + t, c = Math.cos(u), s = Math.sin(u); pos.push(x + c * rr, yb, z + s * rr); const nn = nrm([c, rr / (yt - yb), s]); nrmv.push(...nn); col.push(...lc); }
        for (let i = 0; i < seg; i++) idx.push(b2, b2 + 1 + i, b2 + 2 + i);
      }
    };
    const leafy = (x, z, h, r, dark) => {                                     // Laubbaum: Stamm und drei Kronenballen
      const y0 = G(x, z), lc = mixc(hexc('#3f6a2c'), hexc('#5b8236'), dark);
      trunk(x, z, y0, h * 0.5, r * 0.08);
      const s = sphere(10, 7);
      for (const [ox, oy, oz, rr] of [[0, 0.62, 0, 0.78], [0.35, 0.5, 0.2, 0.55], [-0.3, 0.52, -0.25, 0.55]]) {
        const b = pos.length / 3, cx = x + ox * r, cy = y0 + h * oy + r * 0.2, cz = z + oz * r;
        for (let i = 0; i < s.pos.length; i += 3) {
          const w = 1 + 0.12 * vnoise(s.pos[i] * 3 + x, s.pos[i + 2] * 3 + z);
          pos.push(cx + s.pos[i] * r * rr * w, cy + s.pos[i + 1] * r * rr * 0.85 * w, cz + s.pos[i + 2] * r * rr * w);
          nrmv.push(s.pos[i], s.pos[i + 1], s.pos[i + 2]); col.push(...mixc(lc, [0.1, 0.15, 0.05], 0.25 * (1 - s.pos[i + 1])));
        }
        for (const q of s.idx) idx.push(b + q);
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
    for (const [x, z, h, r, kind, dark] of extra) (kind ? leafy : cone)(x, z, h, r, dark ?? 0.5);
    // Wer mehr als 65535 Punkte hat, wird geteilt
    const parts = []; let start = 0;
    while (start < idx.length) {
      const map = new Map(), P = [], Cc = [], N = [], I = [];
      let end = start;
      for (; end < idx.length && map.size < 65000; end += 3) for (let q = 0; q < 3; q++) {
        const v = idx[end + q]; let m = map.get(v);
        if (m == null) { m = map.size; map.set(v, m); P.push(pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]); Cc.push(col[v * 3], col[v * 3 + 1], col[v * 3 + 2]); N.push(nrmv[v * 3], nrmv[v * 3 + 1], nrmv[v * 3 + 2]); }
        I.push(m);
      }
      parts.push({ pos: P, col: Cc, nrm: N, idx: I }); start = end;
    }
    return parts;
  }
  function skyMesh(top = '#2f6fc0', midC = '#7fb2e6', horC = '#d9e8f2') {
    const s = sphere(32, 18), col = [];
    const tp = hexc(top), mid = hexc(midC), hor = hexc(horC);
    for (let i = 0; i < s.pos.length; i += 3) { const y = s.pos[i + 1]; const c = y > 0.25 ? mixc(mid, tp, sstep(0.25, 1, y)) : mixc(hor, mid, sstep(-0.05, 0.25, y)); col.push(...c); }
    s.col = col; return s;
  }

  /* ---------- Gleitschirm (eigenes Modell): Zellen, elliptische Fläche, Profil mit Wölbung, Bogen.
     Ein Schirmtyp legt Grösse, Streckung und Farben fest (Schirmwahl zeigt mehrere). */
  const NU = 15;
  const US = (() => { const a = []; for (let i = 0; i < NU; i++) { const t = i / (NU - 1); a.push(0.5 - 0.5 * Math.cos(t * Math.PI)); } return a; })();
  const thick = u => 5 * 0.155 * (0.2969 * Math.sqrt(u) - 0.126 * u - 0.3516 * u * u + 0.2843 * u ** 3 - 0.1036 * u ** 4);
  const camber = u => 0.042 * 4 * u * (1 - u) * (1 - 0.3 * u);
  const ROWS = [0.07, 0.3, 0.55, 0.78];
  const LINE_COL = [hexc('#b04a40'), hexc('#a8925a'), hexc('#6c7079'), hexc('#6c7079')], BRK = hexc('#d8782e');
  const COLORS = {
    afc: { base: '#f3f4f6', le: '#1f86d6', tip: '#ff7a1f', stripe: '#16365e' },
    rot: { base: '#f6f1ea', le: '#d8342c', tip: '#2b2f38', stripe: '#f2b233' },
    gruen: { base: '#eef3e6', le: '#3d9a4a', tip: '#f4d03f', stripe: '#1d4d2a' },
    lila: { base: '#f1eef6', le: '#7a4cc2', tip: '#26c1b5', stripe: '#2d1d52' },
    gelb: { base: '#fbf6df', le: '#f2b705', tip: '#1f3f8a', stripe: '#c0392b' },
  };
  function wingType(o = {}) {
    const wt = { cells: 40, span: 11.2, c0: 2.75, R: 7.6, arcDeg: 52, sub: 2, colors: 'afc', ...o };
    wt.NR = wt.cells * wt.sub + 1;
    const cs = typeof wt.colors === 'string' ? COLORS[wt.colors] : wt.colors;
    wt.col = { base: hexc(cs.base), le: hexc(cs.le), tip: hexc(cs.tip), stripe: hexc(cs.stripe) };
    wt.topo = wingTopology(wt);
    wt.lines = lineSet(wt);
    wt.rest = restLengths(wt);
    return wt;
  }
  function wingTopology(wt) {
    const NR = wt.NR, idx = [], col = [], nv = NR * NU * 2;
    const vid = (r, k, side) => (side * NR + r) * NU + k;
    for (let side = 0; side < 2; side++) for (let r = 0; r < NR - 1; r++) for (let k = 0; k < NU - 1; k++) {
      const a = vid(r, k, side), b = vid(r + 1, k, side), c = vid(r, k + 1, side), d = vid(r + 1, k + 1, side);
      if (side === 0) idx.push(a, c, b, b, c, d); else idx.push(a, b, c, b, d, c);
    }
    for (const r of [0, NR - 1]) for (let k = 0; k < NU - 1; k++) { const a = vid(r, k, 0), b = vid(r, k + 1, 0), c = vid(r, k, 1), d = vid(r, k + 1, 1); idx.push(a, b, c, b, d, c); }
    const W = wt.col;
    for (let side = 0; side < 2; side++) for (let r = 0; r < NR; r++) for (let k = 0; k < NU; k++) {
      const s = r / (NR - 1) * 2 - 1, u = US[k], as = Math.abs(s);
      let c = W.base;
      if (u < 0.34 + 0.08 * Math.cos(s * 2.2)) c = W.le;
      if (as > 0.8) c = W.tip;
      if (Math.abs(u - (0.36 + 0.08 * Math.cos(s * 2.2))) < 0.025 && as < 0.8) c = W.stripe;
      if (side === 1) c = mixc(c, [0.2, 0.22, 0.26], 0.12);
      if (side === 1 && u < 0.045) c = mixc(c, [0.05, 0.06, 0.08], 0.75);
      if (r % wt.sub === 0) c = mixc(c, [0.1, 0.1, 0.12], 0.08);
      col.push(...c);
    }
    return { idx: new Uint16Array(idx), col: new Float32Array(col), nv };
  }
  /**
   * Schirmform im eigenen Rahmen (Aufhängung im Ursprung, vorne = +x, oben = +y, rechts = +z).
   * theta: Winkel hinter der Senkrechten (97 = liegt ausgelegt), lay 0..1 ausgelegt, infl Füllung, brakeL/brakeR,
   * layY: Höhe der ausgelegten Fläche im Schirmrahmen (am Boden egal, auf dem Wasser nötig), lag: Enden hinten, roll (rad), fold/foldSide/foldChord: seitlicher Klapper, front: Frontklapper, ears: Ohren,
   * bst: B-Stall, squeeze: Spannweite zieht zusammen (Stall), defl/deflSide: eine Seite fällt zusammen,
   * flutter: Tuch schlägt, twist: Schirm gegen den Piloten verdreht (rad, Hochachse), swing: seitlich ausgependelt (rad).
   */
  function wingPoints(wt, st, pos) {
    const { theta = 0, lay = 0, infl = 1, lag = 0, roll = 0, time = 0, fold = 0, foldSide = 1, foldChord = 0.62, front = 0, ears = 0, bst = 0,
      squeeze = 0, layY = -4, defl = 0, deflSide = 1, flutter = 0, twist = 0, swing = 0 } = st;
    const brakeL = st.brakeL ?? st.brake ?? 0, brakeR = st.brakeR ?? st.brake ?? 0;
    const NR = wt.NR, half = wt.span / 2, Rarc = half / (wt.arcDeg * D2R), sq = 1 - 0.4 * squeeze - 0.3 * bst - 0.22 * front;
    const s0 = 0.64, earPivot = s => {                                        // Knickstelle der Ohren und des Klappers
      const ph = s * wt.arcDeg * D2R;
      return [Rarc * Math.sin(ph) * sq, -Rarc * (1 - Math.cos(ph)) * (1 + 0.7 * squeeze + 0.5 * bst + 0.6 * front)];
    };
    const ct = Math.cos(twist), stw = Math.sin(twist), cw = Math.cos(swing), sw = Math.sin(swing);
    for (let r = 0; r < NR; r++) {
      const s = r / (NR - 1) * 2 - 1, as = Math.abs(s), phi = s * wt.arcDeg * D2R;
      const th = (theta + lag * s * s) * D2R;
      const tipIn = as > 0.88 ? sstep(0.88, 1, as) : 0;
      const c = wt.c0 * (0.33 + 0.67 * Math.sqrt(Math.max(0, 1 - s * s * 0.985))) * (1 - 0.12 * bst);
      let inflR = clamp(infl - (0.25 * lag / 18 + 0.45 * (1 - infl)) * s * s, 0.08, 1);
      if (defl) inflR *= 1 - 0.85 * defl * sstep(-0.4, 0.5, s * deflSide);
      const fb = 1 - 2 * fold, fw = fold ? sstep(fb, fb + 0.18, s * foldSide) : 0;
      const fp = fw > 0 ? earPivot(clamp(fb + 0.06, -0.95, 0.95) * foldSide) : null;          // Klapper: Knick in Spannweite
      inflR *= 1 - 0.45 * fw - 0.3 * front - 0.25 * bst;
      const flut = (1 - inflR) * 0.05 + 0.006 + flutter * 0.045;
      const Rr = wt.R - 0.35 * (1 - Math.cos(phi)) - 0.6 * bst;
      const base = [-Rr * Math.sin(th), Rr * Math.cos(th), 0];
      const alpha = th;                                                        // Profil steht immer quer zu den Leinen
      const fwv = [Math.cos(alpha), Math.sin(alpha), 0], up = [-Math.sin(alpha), Math.cos(alpha), 0];
      const arcA = Rarc * (1 - Math.cos(phi)) * (1 + 0.7 * squeeze + 0.5 * bst + 0.6 * front), arcF = 2.6 * (1 - Math.cos(phi * 1.1));
      const sweep = -0.32 * (1 - Math.sqrt(Math.max(0, 1 - s * s))) * wt.c0 + front * 0.8 * wt.c0 * s * s;   // Frontklapper: Enden kommen nach vorne (Hufeisen)
      const spanZ = Rarc * Math.sin(phi) * sq;
      const brake = s < 0 ? brakeL : brakeR;
      const ew = ears && as > s0 ? ears * sstep(s0, s0 + 0.07, as) : 0, ep = ew ? earPivot(s0 * Math.sign(s)) : null;
      const rollC = Math.cos(roll), rollS = Math.sin(roll);
      for (let side = 0; side < 2; side++) for (let k = 0; k < NU; k++) {
        const u = US[k], mid = r % wt.sub !== 0;
        const bulge = mid && side === 0 ? 0.018 * c * inflR * Math.sin(Math.PI * Math.min(1, u * 1.15)) : 0;
        const tk = thick(u) * c * (0.12 + 0.88 * inflR) * (1 - 0.5 * tipIn);
        let lx = (0.28 - u) * c + sweep;
        let ly = camber(u) * c * inflR + (side === 0 ? tk * 0.62 + bulge : -tk * 0.38) - arcA;
        ly += flut * c * Math.sin(time * 13 + s * 9 + u * 4) * sstep(0.55, 1, u) * (1 + 2 * flutter * (1 - u));
        ly -= brake * (as > 0.15 ? sstep(0.6, 1, u) * (0.1 + 0.18 * as) * c : 0);
        // Klapper: der vordere Teil der Fläche klappt nach unten und hinten
        const fwk = Math.max(fw, front * (0.75 + 0.25 * (1 - as)));
        const fc = fw >= front ? foldChord : 0.45;
        if (fwk > 0 && u < fc) {
          const xf = (0.28 - fc) * c + sweep, yf = camber(fc) * c * inflR - arcA, A = Math.PI * 0.93 * fwk;
          const dx = lx - xf, dy = ly - yf;
          lx = xf + dx * Math.cos(A) + dy * Math.sin(A); ly = yf - dx * Math.sin(A) + dy * Math.cos(A) - 0.05 * fwk;
        }
        // B-Stall: Profil knickt an der B-Ebene, Nase und Hinterkante hängen nach unten
        if (bst > 0) {
          const xb = (0.28 - 0.3) * c + sweep, yb = camber(0.3) * c - arcA, A = (u < 0.3 ? -0.9 : 1.05) * bst;
          const dx = lx - xb, dy = ly - yb;
          lx = xb + dx * Math.cos(A) - dy * Math.sin(A) * Math.sign(dx || 1) * 0 + 0; ly = yb + dy * Math.cos(A) - Math.abs(dx) * Math.sin(Math.abs(A));
        }
        let lz = spanZ * (1 - 0.04 * tipIn);
        // Ohren: Flügelenden klappen um die Knickstelle nach unten und innen
        if (ew > 0) {                                                          // Ohr hängt nach unten, schlägt leicht und zieht nach hinten
          const A = -Math.sign(s) * (2.0 + 0.2 * Math.sin(time * 7 + s * 5)) * ew, dz = lz - ep[0], dy = ly - ep[1];
          lz = ep[0] + dz * Math.cos(A) - dy * Math.sin(A); ly = ep[1] + dz * Math.sin(A) + dy * Math.cos(A);
          lx -= ew * 0.4 * Math.abs(dz);
        }
        if (fw > 0) {                                                          // geklappte Seite fällt nach unten und innen weg
          const A = -Math.sign(s) * (1.25 + 0.15 * Math.sin(time * 9 + u * 4)) * fw * Math.min(1, fold * 3), dz = lz - fp[0], dy = ly - fp[1];
          lz = fp[0] + dz * Math.cos(A) - dy * Math.sin(A); ly = fp[1] + dz * Math.sin(A) + dy * Math.cos(A);
          lx -= fw * 0.3 * Math.abs(dz);
        }
        const ry = ly * rollC - lz * rollS, rz = ly * rollS + lz * rollC;
        let px = base[0] + fwv[0] * lx + up[0] * ry, py = base[1] + fwv[1] * lx + up[1] * ry, pz = base[2] + rz;
        // Ausgelegt: Obersegel liegt am Boden, Untersegel mit den Leinen oben, Eintrittskante zum Piloten, leichter Bogen
        // (Mitte weiter hinten). Beim Aufziehen löst sich zuerst die Eintrittskante in der Mitte, dann rollt das Tuch nach
        // hinten und zu den Enden hin vom Boden ab (lay 1 → 0).
        if (lay > 0) {
          const wpe = sstep(0, 0.32, (1 - lay) * 1.45 - (u * 0.8 + 0.18 * as));
          if (wpe < 1) {
            const ripple = 0.05 * Math.sin(s * 23 + u * 5) * (1 - wpe);
            const fx = -wt.R * 0.9 + arcF + (0.28 - u) * c * 0.97 + sweep + ripple, fz = half * s * 0.97;
            px = mix(fx, px, wpe); py = mix(layY, py, sstep(0, 0.4, wpe)); pz = mix(fz, pz, wpe);
          }
        }
        if (swing) { const y2 = py * cw - pz * sw, z2 = py * sw + pz * cw; py = y2; pz = z2; }
        if (twist) { const x2 = px * ct + pz * stw, z2 = -px * stw + pz * ct; px = x2; pz = z2; }
        const i = ((side * NR + r) * NU + k) * 3; pos[i] = px; pos[i + 1] = py; pos[i + 2] = pz;
      }
    }
  }
  function bottomAt(wt, pos, r, u) {
    let k = 0; while (k < NU - 2 && US[k + 1] < u) k++;
    const f = (u - US[k]) / (US[k + 1] - US[k]), i = ((wt.NR + r) * NU + k) * 3, j = i + 3;
    return [mix(pos[i], pos[j], f), mix(pos[i + 1], pos[j + 1], f), mix(pos[i + 2], pos[j + 2], f)];
  }
  function lineSet(wt) {
    const NR = wt.NR, L = [], ribs = []; for (let r = 0; r < NR; r += wt.sub * 2) ribs.push(r);
    for (let side = -1; side <= 1; side += 2) for (let row = 0; row < 4; row++) {
      const rs = ribs.filter(r => (r - (NR - 1) / 2) * side > 0.1 || (r === (NR - 1) / 2 && side < 0)).sort((a, b) => Math.abs(a - (NR - 1) / 2) - Math.abs(b - (NR - 1) / 2));
      const groups = []; for (let i = 0; i < rs.length; i += 3) groups.push(rs.slice(i, i + 3));
      L.push({ side, row, groups, color: LINE_COL[row] });
    }
    return L;
  }
  function restLengths(wt) {
    const p = new Float32Array(wt.topo.nv * 3), rest = {};
    wingPoints(wt, {}, p);
    for (const g of wt.lines) g.groups.forEach((grp, gi) => {
      const kk = [0, 0, g.side * 0.21], rt = add(kk, [0.04 * (1.5 - g.row), 0.5, 0]);
      const ws = grp.map(r => bottomAt(wt, p, r, ROWS[g.row]));
      const cen = scl(ws.reduce((a, b) => add(a, b), [0, 0, 0]), 1 / ws.length), knot = lerp3(rt, cen, 0.62);
      rest[`${g.side}${g.row}${gi}`] = { main: len(sub(knot, rt)), top: ws.map(w => len(sub(w, knot))) };
    });
    return rest;
  }
  function sagLine(out, a, b, rest, color, ground) {
    const d = len(sub(b, a)), slack = Math.max(0, rest - d), sag = Math.sqrt(0.375 * d * slack), n = slack > 0.02 ? 6 : 1;
    let prev = a;
    for (let i = 1; i <= n; i++) {
      const t = i / n, p = lerp3(a, b, t); p[1] -= sag * 4 * t * (1 - t);
      if (ground) { const g = Gf(p[0], p[2]) + 0.02; if (p[1] < g) p[1] = g; }
      out.pos.push(...prev, ...p); out.col.push(...color, ...color); prev = p;
    }
  }

  /* ---------- Pilot */
  function legAng(gait, amp, ph, sit, speed = 0) {
    const sw = Math.sin(ph), fwd = Math.cos(ph);
    let th = amp * sw + 5 * D2R * gait, kn = (7 + 8 * gait + (22 + 70 * gait) * Math.max(0, fwd) ** 1.6 * Math.min(1, amp * 4)) * D2R;
    th = mix(th, mix(80, 98, speed) * D2R, sit); kn = mix(kn, mix(84, 12, speed) * D2R, sit);
    return [th, kn];
  }
  function legDrop(gait, amp, ph, sit) {
    let d = 0;
    for (const p of [ph, ph + Math.PI]) { const [th, kn] = legAng(gait, amp, p, sit); d = Math.max(d, Math.cos(th) * 0.46 + Math.cos(th - kn) * 0.45); }
    return d;
  }
  const P = {
    jacket: hexc('#2b4f7a'), pants: hexc('#2d3138'), boots: hexc('#6b4a2e'), helmet: hexc('#f4f4f2'), visor: hexc('#1d2228'),
    skin: hexc('#d9a77f'), harness: hexc('#34383f'), harness2: hexc('#5c636d'), riserA: hexc('#c8403a'), riser: hexc('#24262b'), metal: hexc('#b9bec6'), glove: hexc('#22252a'),
    handle: hexc('#f2c230'), reserve: hexc('#e9e4d6'),
  };
  /** Wo die Karabiner relativ zur Hüfte sitzen (Mitte). */
  const kOff = lean => [Math.sin(lean * D2R) * 0.16 + 0.04, Math.cos(lean * D2R) * 0.16, 0];
  function pilotParts(pp) {
    const { hip, lean, head, gait = 0, amp = 0, phase = 0, sit, handL, handR, speed = 0, jacket } = pp;
    const parts = [], E = (M, col, spec = 0.05) => parts.push({ M, col, spec });
    const dirAt = (a, l) => [Math.sin(a) * l, Math.cos(a) * l, 0];
    const lam = lean * D2R;
    const neck = add(hip, dirAt(lam, 0.56));
    const headC = add(neck, dirAt(lam + head * D2R, 0.17));
    const shL = add(add(neck, dirAt(lam, -0.05)), [0, 0, -0.2]), shR = add(add(neck, dirAt(lam, -0.05)), [0, 0, 0.2]);
    E(segM(add(hip, [0, 0.02, 0]), add(neck, dirAt(lam, -0.02)), 0.17, 0.2), jacket || P.jacket);
    E(segM(neck, add(neck, dirAt(lam, 0.07)), 0.06), P.skin);
    E(basis(scl([Math.cos(lam + head * D2R), -Math.sin(lam + head * D2R), 0], 0.14), scl([Math.sin(lam + head * D2R), Math.cos(lam + head * D2R), 0], 0.15), [0, 0, 0.135], headC), P.helmet, 0.5);
    const fwd = [Math.cos(lam + head * D2R), -Math.sin(lam + head * D2R), 0];
    E(basis(scl(fwd, 0.04), [0, 0.05, 0], [0, 0, 0.1], add(add(headC, scl(fwd, 0.105)), [0, -0.02, 0])), P.visor, 0.8);
    const leg = (zs, ph) => {
      const [th, kn] = legAng(gait, amp, ph, sit, speed);
      const h = add(hip, [0, -0.04, zs]), kneeP = add(h, [Math.sin(th) * 0.46, -Math.cos(th) * 0.46, 0]);
      const sa = th - kn, ank = add(kneeP, [Math.sin(sa) * 0.45, -Math.cos(sa) * 0.45, 0]);
      E(segM(h, kneeP, 0.085), P.pants); E(segM(kneeP, ank, 0.065), P.pants);
      const fa = mix(Math.PI / 2 - 0.08 + 0.35 * Math.min(0, Math.sin(ph)) * gait, sa + Math.PI / 2 + 0.25, sit);
      E(segM(add(ank, [-0.05 * Math.sin(fa), -0.03, 0]), add(ank, [Math.sin(fa) * 0.2, -0.03 - Math.cos(fa) * 0.2, 0]), 0.05, 0.06), P.boots);
      return ank;
    };
    const ankL = leg(-0.1, phase), ankR = leg(0.1, phase + Math.PI);
    const back = add(hip, dirAt(lam - Math.PI / 2, 0.14));
    E(segM(add(back, [0, -0.12, 0]), add(add(neck, dirAt(lam - Math.PI / 2, 0.17)), dirAt(lam, -0.08)), 0.15, 0.2), P.harness, 0.12);
    const seatA = mix(-0.05, 0.12, sit);
    E(basis([0.21, 0, 0], [0, 0.05, 0], [0, 0, 0.2], add(hip, [seatA, -0.1, 0])), P.harness2, 0.1);
    E(segM(add(hip, [0.02, 0.0, -0.1]), add(hip, [0.08, -0.16, -0.1]), 0.095, 0.1), P.harness);
    E(segM(add(hip, [0.02, 0.0, 0.1]), add(hip, [0.08, -0.16, 0.1]), 0.095, 0.1), P.harness);
    // Retter-Container unter dem Sitz mit gelbem Griff rechts
    const cont = add(hip, [seatA - 0.02, -0.2, 0]);
    E(basis([0.17, 0, 0], [0, 0.06, 0], [0, 0, 0.16], cont), P.harness2, 0.1);
    const grip = add(hip, [seatA + 0.02, -0.12, 0.22]);
    if (!pp.noGrip) E(basis([0.05, 0, 0], [0, 0.025, 0], [0, 0, 0.03], grip), P.handle, 0.3);
    const kL = add(hip, add(dirAt(lam, 0.16), [0.04, 0, -0.21])), kR = add(hip, add(dirAt(lam, 0.16), [0.04, 0, 0.21]));
    E(segM(add(kL, [0, -0.04, 0]), add(kL, [0, 0.04, 0]), 0.02), P.metal, 0.9); E(segM(add(kR, [0, -0.04, 0]), add(kR, [0, 0.04, 0]), 0.02), P.metal, 0.9);
    const arm = (sh, hand, zs) => {
      const d = sub(hand, sh), l = len(d), L1 = 0.31, L2 = 0.3, ll = Math.min(l, L1 + L2 - 0.01);
      const a = (L1 * L1 - L2 * L2 + ll * ll) / (2 * ll), hgt = Math.sqrt(Math.max(0, L1 * L1 - a * a)), dn = nrm(d);
      let side = nrm(crs(dn, [0, 0, 1])); if (side[1] > 0) side = scl(side, -1);
      const elb = add(add(sh, scl(dn, a)), add(scl(side, hgt * 0.7), [0, 0, zs * hgt * 0.7]));
      const hd = add(sh, scl(dn, ll));
      E(segM(sh, elb, 0.06), jacket || P.jacket); E(segM(elb, hd, 0.05), jacket || P.jacket); E(basis([0.05, 0, 0], [0, 0.05, 0], [0, 0, 0.04], hd), P.glove);
      return hd;
    };
    const hL = arm(shL, handL, -1), hR = arm(shR, handR, 1);
    return { parts, kL, kR, hL, hR, neck, headC, ankL, ankR, shL, shR, grip, cont };
  }

  /* ---------- Rettungsschirm: runde Kappe aus Bahnen, Fangleinen, Verbindungsleine zum Gurtzeug */
  const RES = { gores: 18, rings: 7, r: 3.9 };
  function reserveTopo() {
    const idx = [], col = [], n = RES.gores * 2 + 1;                          // je Bahn zwei Spalten für Farbwechsel
    for (let j = 0; j < RES.rings; j++) for (let i = 0; i < n - 1; i++) { const a = j * n + i, b = a + n; idx.push(a, b, a + 1, a + 1, b, b + 1); }
    for (let j = 0; j <= RES.rings; j++) for (let i = 0; i < n; i++) col.push(...(Math.floor(i / 2) % 2 ? hexc('#e9e4d6') : hexc('#f0a020')));
    return { idx: new Uint16Array(idx), col: new Float32Array(col), nv: n * (RES.rings + 1) };
  }
  /** Punkte der Kappe: Scheitel apex, Achse ax (Scheitel → Pilot), Öffnung o (0 Paket, 1 offen). */
  function reservePoints(apex, ax, o, time, pos) {
    const n = RES.gores * 2 + 1, k = nrm(ax);
    let e1 = nrm(crs(k, [0, 1, 0])); if (len(crs(k, [0, 1, 0])) < 1e-3) e1 = [1, 0, 0];
    const e2 = crs(k, e1), r0 = RES.r * mix(0.08, 1, o), dep = mix(0.5, 2.6, o);
    for (let j = 0; j <= RES.rings; j++) for (let i = 0; i < n; i++) {
      const a = i / (n - 1) * 2 * Math.PI, v = j / RES.rings;
      const bil = 1 + 0.05 * Math.cos(a * RES.gores) * o + 0.04 * Math.sin(time * 6 + a * 3) * (1 - o * 0.6);
      const rr = r0 * Math.sin(v * Math.PI / 2 * 1.05) * bil, hh = dep * (1 - Math.cos(v * Math.PI / 2));
      const p = add(add(apex, scl(k, hh)), add(scl(e1, Math.cos(a) * rr), scl(e2, Math.sin(a) * rr)));
      const q = (j * n + i) * 3; pos[q] = p[0]; pos[q + 1] = p[1]; pos[q + 2] = p[2];
    }
  }

  /* ---------- Flugbahn: Lage folgt der Beschleunigung (Pendel), wie beim echten Gleitschirm */
  /** P(t) → [x,y,z]. Gibt Rahmen {o, f, u, r} für die Aufhängung zurück, dazu Geschwindigkeit. */
  function frameOnPath(Pf, t, o = {}) {
    const h = o.h ?? 0.18, a = Pf(t - h), b = Pf(t), c = Pf(t + h);
    const vel = scl(sub(c, a), 1 / (2 * h)), acc = scl(add(sub(c, scl(b, 2)), a), 1 / (h * h));
    const g = 9.81, upv = nrm([-acc[0] * (o.k ?? 1), g - acc[1] * (o.k ?? 1), -acc[2] * (o.k ?? 1)]);
    let f = sub(vel, scl(upv, dot(vel, upv))); if (len(f) < 1e-3) f = o.fwd || [1, 0, 0]; f = nrm(f);
    if (o.pitch) f = nrm(rotAx(f, nrm(crs(f, upv)), o.pitch * D2R));
    let u = nrm(sub(upv, scl(f, dot(upv, f)))); if (o.bankAdd) u = nrm(rotAx(u, f, o.bankAdd * D2R));
    const r = crs(f, u);
    return { o: b, f, u, r, vel, speed: len(vel), acc };
  }
  /** Rahmen aus Richtung (Grad), Querneigung (Grad, rechts positiv) und Nicken (Grad, Nase hoch positiv). */
  function frameFrom(o, yawDeg, bankDeg = 0, pitchDeg = 0) {
    const y = yawDeg * D2R, f0 = [Math.cos(y), 0, Math.sin(y)];
    let f = rotAx(f0, nrm(crs(f0, [0, 1, 0])), pitchDeg * D2R), u = rotAx([0, 1, 0], nrm(crs(f0, [0, 1, 0])), pitchDeg * D2R);
    u = rotAx(u, f, bankDeg * D2R);
    return { o, f, u, r: crs(f, u) };
  }
  const yawOf = f => Math.atan2(f[2], f[0]) / D2R;
  /** Kamera-Azimut, damit die Kamera hinter (0) oder seitlich (90 = rechts) der Richtung f steht. */
  const azFor = (f, off = 0) => Math.atan2(-f[2], f[0]) / D2R + off;
  /** Weiche Kurve durch Stützpunkte (Catmull-Rom), gleichmässig in t. */
  function spline(pts, closed) {
    const n = pts.length;
    return u => {
      const m = closed ? n : n - 1, x = clamp(u, 0, 1) * m, i = Math.min(Math.floor(x), m - 1), f = x - i;
      const P = k => pts[closed ? ((k % n) + n) % n : clamp(k, 0, n - 1)];
      const p0 = P(i - 1), p1 = P(i), p2 = P(i + 1), p3 = P(i + 2), f2 = f * f, f3 = f2 * f;
      return [0, 1, 2].map(d => 0.5 * (2 * p1[d] + (-p0[d] + p2[d]) * f + (2 * p0[d] - 5 * p1[d] + 4 * p2[d] - p3[d]) * f2 + (-p0[d] + 3 * p1[d] - 3 * p2[d] + p3[d]) * f3));
    };
  }
  /** Spline nach Bogenlänge, damit die Geschwindigkeit gleich bleibt. Gibt (s in m) → Punkt und Länge zurück. */
  function pathByLength(pts, closed) {
    const sp = spline(pts, closed), N = 400, acc = [0];
    let prev = sp(0);
    for (let i = 1; i <= N; i++) { const p = sp(i / N); acc.push(acc[i - 1] + len(sub(p, prev))); prev = p; }
    const L = acc[N];
    const at = s => {
      s = closed ? ((s % L) + L) % L : clamp(s, 0, L);
      let lo = 0, hi = N; while (hi - lo > 1) { const m = (lo + hi) >> 1; if (acc[m] < s) lo = m; else hi = m; }
      const f = (s - acc[lo]) / ((acc[hi] - acc[lo]) || 1);
      return sp((lo + f) / N);
    };
    at.L = L; return at;
  }

  /* ---------- Szenen */
  const SCENES = {};
  /** Szene anmelden. s: { dur, steps:[{t,h,p}], focus:[x,z], trees, sky, fog, setup(env) → { pose(t), cam(t, ctx), drawOpaque?, drawTrans?, labels? } } */
  function def(id, s) { SCENES[id] = s; }

  /* ---------- Szene montieren */
  function mount(el, id = 'start', opts = {}) {
    const S = SCENES[id];
    if (!S) { el.innerHTML = '<p class="l3d-none">Diese 3D-Szene gibt es noch nicht.</p>'; return { destroy() {} }; }
    const STEPS = S.steps, T_END = S.dur;
    if (S.focus) { GF.x = S.focus[0]; GF.z = S.focus[1]; } else { GF.x = 0; GF.z = 0; }
    el.classList.add('l3d');
    el.innerHTML = `<canvas class="l3d-cv"></canvas><div class="l3d-lbls" aria-hidden="true"></div>
      <div class="l3d-cap"><b class="l3d-h"></b><span class="l3d-p"></span></div>
      <div class="l3d-bar"><button type="button" class="l3d-play" aria-label="Abspielen oder anhalten">❚❚</button>
        <input class="l3d-rng" type="range" min="0" max="${Math.round(T_END * 100)}" value="0" aria-label="Zeit">
        <button type="button" class="l3d-slow" aria-pressed="false">Zeitlupe</button></div>
      <div class="l3d-hint">Ziehen dreht · zwei Finger zoomen</div>`;
    const cv = el.querySelector('canvas'), lblBox = el.querySelector('.l3d-lbls');
    let R;
    try { R = mkGL(cv); } catch (e) { R = null; }
    if (!R) { el.innerHTML = '<p class="l3d-none">3D ist auf diesem Gerät nicht verfügbar.</p>'; return { destroy() {} }; }
    const { gl, U } = R;
    gl.enable(gl.DEPTH_TEST); gl.enable(gl.CULL_FACE); gl.cullFace(gl.BACK);
    const phone = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
    const terrain = terrainMesh(S.focus, phone).map(p => mesh(R, p)), trees = treeMesh(S.trees || []).map(p => mesh(R, p));
    const skyC = S.sky || [];
    const sky = mesh(R, skyMesh(...skyC));
    const sph = mesh(R, sphere(16, 10)), sphLo = mesh(R, sphere(10, 7)), cyl = mesh(R, cylinder(10)), box = mesh(R, cube());
    const scratch = mesh(R, { pos: [0, 0, 0, 0, 0, 0], col: [0, 0, 0, 0, 0, 0], lines: true }, true);
    const scratchL = mesh(R, { pos: [0, 0, 0, 0, 0, 0], col: [0, 0, 0, 0, 0, 0], lines: true }, true);
    const scratchT = mesh(R, { pos: [0, 0, 0, 0, 0, 0, 0, 0, 0], col: [0, 0, 0, 0, 0, 0, 0, 0, 0] }, true);
    const sun = nrm(S.sun || [-0.42, 0.78, 0.46]);

    // Schirme, die die Szene braucht
    const gliders = [];
    const env = {
      glider(o = {}) {
        const wt = o.type || DEFAULT_WT();
        const wpos = new Float32Array(wt.topo.nv * 3);
        const g = { wt, wpos, wing: mesh(R, { pos: wpos, nrm: wpos, col: wt.topo.col, idx: wt.topo.idx }, true), shadow: mesh(R, { pos: wpos, col: wt.topo.col, idx: wt.topo.idx }, true), jacket: o.jacket ? hexc(o.jacket) : null };
        if (o.reserve) { g.rt = reserveTopo(); g.rpos = new Float32Array(g.rt.nv * 3); g.res = mesh(R, { pos: g.rpos, nrm: g.rpos, col: g.rt.col, idx: g.rt.idx }, true); }
        gliders.push(g); return gliders.length - 1;
      },
      wingType, G, H, FIELD, CABLE, LAKE, FLOOR,
    };
    const sc = S.setup(env);

    const cam = { uAz: 0, uEl: 0, uZoom: 1 };
    let t = opts.t ?? 0, playing = !opts.paused, slow = false, last = performance.now(), raf = 0, dead = false;
    const reduce = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduce && opts.t == null) { playing = false; t = S.still ?? T_END * 0.45; }

    const $ = s => el.querySelector(s), rng = $('.l3d-rng'), btn = $('.l3d-play'), slowB = $('.l3d-slow');
    btn.onclick = () => { if (t >= T_END - 0.01) t = 0; playing = !playing; last = performance.now(); sync(); };
    slowB.onclick = () => { slow = !slow; slowB.setAttribute('aria-pressed', String(slow)); slowB.classList.toggle('on', slow); };
    rng.oninput = () => { t = rng.value / 100; playing = false; sync(); frame(); };
    function sync() { btn.textContent = playing ? '❚❚' : '▶'; }
    sync();
    const ptrs = new Map(); let pinch0 = 0, zoom0 = 1;
    cv.addEventListener('pointerdown', e => { cv.setPointerCapture(e.pointerId); ptrs.set(e.pointerId, [e.clientX, e.clientY]); if (ptrs.size === 2) { const [a, b] = [...ptrs.values()]; pinch0 = Math.hypot(a[0] - b[0], a[1] - b[1]); zoom0 = cam.uZoom; } });
    cv.addEventListener('pointermove', e => {
      const p = ptrs.get(e.pointerId); if (!p) return;
      if (ptrs.size === 1) { cam.uAz += (e.clientX - p[0]) * 0.35; cam.uEl = clamp(cam.uEl + (e.clientY - p[1]) * 0.2, -8, 50); }
      ptrs.set(e.pointerId, [e.clientX, e.clientY]);
      if (ptrs.size === 2) { const [a, b] = [...ptrs.values()]; const d = Math.hypot(a[0] - b[0], a[1] - b[1]); if (pinch0) cam.uZoom = clamp(zoom0 * pinch0 / d, 0.45, 2.6); }
      if (!playing) frame();
    });
    const up = e => { ptrs.delete(e.pointerId); pinch0 = 0; };
    cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
    cv.addEventListener('wheel', e => { e.preventDefault(); cam.uZoom = clamp(cam.uZoom * Math.exp(e.deltaY * 0.001), 0.45, 2.6); if (!playing) frame(); }, { passive: false });

    // Auflösung passt sich an: läuft es nicht flüssig (unter ~45 Bilder/s), rechnet die Szene mit weniger Pixeln,
    // läuft es lange gut, wieder mit mehr. Telefone starten bei 1,5.
    let dprMax = Math.min(phone ? 1.5 : 2, window.devicePixelRatio || 1), dprCur = dprMax, slowN = 0, fastN = 0;
    function adapt(ms) {
      if (ms > 22) { slowN++; fastN = 0; } else if (ms < 13) { fastN++; slowN = Math.max(0, slowN - 1); } else { fastN = 0; slowN = Math.max(0, slowN - 1); }
      if (slowN > 20 && dprCur > 1) { dprCur = Math.max(1, dprCur - 0.25); slowN = 0; }
      if (fastN > 240 && dprCur < dprMax) { dprCur = Math.min(dprMax, dprCur + 0.25); fastN = 0; }
    }
    function resize() {
      const dpr = opts.dpr ?? dprCur, w = el.clientWidth, h = cv.clientHeight || el.clientHeight;
      if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); }
    }

    /** Schirm g nach Zustand st in die Welt legen. Gibt wichtige Weltpunkte zurück. */
    function placeGlider(g, st) {
      const X = st.X, sc0 = st.scale || 1, wt = g.wt;
      const W = p => [X.o[0] + sc0 * (X.f[0] * p[0] + X.u[0] * p[1] + X.r[0] * p[2]), X.o[1] + sc0 * (X.f[1] * p[0] + X.u[1] * p[1] + X.r[1] * p[2]), X.o[2] + sc0 * (X.f[2] * p[0] + X.u[2] * p[1] + X.r[2] * p[2])];
      const XM = basis(scl(X.f, sc0), scl(X.u, sc0), scl(X.r, sc0), X.o);
      const p = st.p || {}, lean = p.lean ?? -12, sit = p.sit ?? 1;
      const hip = scl(kOff(lean), -1);
      const dirAt = (a, l) => [Math.sin(a) * l, Math.cos(a) * l, 0];
      const neck = add(hip, dirAt(lean * D2R, 0.56));
      const bl = st.w.brakeL ?? st.w.brake ?? 0, br = st.w.brakeR ?? st.w.brake ?? 0;
      const handB = (z, b) => add(neck, [0.18 - 0.1 * sit, -0.08 - 0.42 * b, z * 0.42]);
      const handA = z => add(neck, [-0.32, 0.12, z * 0.5]);
      const hb = p.hb ?? 1;
      let hL = p.handL || lerp3(handA(-1), handB(-1, bl), hb), hR = p.handR || lerp3(handA(1), handB(1, br), hb);
      const pil = pilotParts({ hip, lean, head: p.head ?? 6, gait: p.gait, amp: p.amp, phase: p.phase, sit, handL: hL, handR: hR, speed: p.speed, jacket: g.jacket, noGrip: p.noGrip });
      // Schirm
      wingPoints(wt, { ...st.w, time: t }, g.wpos);
      const wp = g.wpos, ground = st.ground;
      for (let i = 0; i < wp.length; i += 3) {
        const q = W([wp[i], wp[i + 1], wp[i + 2]]);
        if (ground) { const gg = Gf(q[0], q[2]) + 0.04 + (i >= wp.length / 2 ? 0.03 : 0); if (q[1] < gg) q[1] = gg; }
        wp[i] = q[0]; wp[i + 1] = q[1]; wp[i + 2] = q[2];
      }
      upd(R, g.wing, { pos: wp, nrm: calcNormals(wp, wt.topo.idx), idx: wt.topo.idx }, true);
      const kLw = W(pil.kL), kRw = W(pil.kR), hLw = W(pil.hL), hRw = W(pil.hR), hang = scl(add(kLw, kRw), 0.5);
      // Leinen
      const L = { pos: [], col: [] }, NR = wt.NR, ears = st.w.ears || 0, bst = st.w.bst || 0;
      const wingUp = nrm(sub(bottomAt(wt, wp, (NR - 1) / 2, 0.3), hang)), fx = X.f;
      if (!st.noLines) for (const lg of wt.lines) lg.groups.forEach((grp, gi) => {
        const kk = lg.side < 0 ? kLw : kRw, hand = lg.side < 0 ? hLw : hRw;
        let rt = add(kk, add(scl(wingUp, 0.48 * sc0), scl(fx, 0.035 * (1.5 - lg.row) * sc0)));
        if (lg.row === 1 && bst > 0) rt = lerp3(rt, hand, sstep(0, 0.4, bst));       // B-Gurte in den Händen
        if (gi === 0) { L.pos.push(...kk, ...rt); L.col.push(...(lg.row === 0 ? P.riserA : P.riser), ...(lg.row === 0 ? P.riserA : P.riser)); }
        const ws = grp.map(r => bottomAt(wt, wp, r, ROWS[lg.row])), rs = wt.rest[`${lg.side}${lg.row}${gi}`];
        const cen = scl(ws.reduce((a, b) => add(a, b), [0, 0, 0]), 1 / ws.length);
        let from = rt;
        if (lg.row === 0 && ears > 0 && gi === lg.groups.length - 1) from = lerp3(rt, hand, sstep(0, 0.3, ears));   // äussere A-Leine in der Hand
        const dTot = len(sub(cen, from)) / sc0, restTot = rs.main + rs.top.reduce((a, b) => a + b, 0) / rs.top.length;
        const fr = Math.min(1, dTot / restTot), knot = lerp3(from, cen, rs.main / restTot * fr + (1 - fr) * 0.5);
        sagLine(L, from, knot, rs.main * sc0, lg.color, ground);
        ws.forEach((w, wi) => sagLine(L, knot, w, rs.top[wi] * sc0, lg.color, ground));
      });
      if (!st.noLines) for (const side of [-1, 1]) {
        const hand = side < 0 ? hLw : hRw, tes = [];
        for (let r = 0; r < NR; r += wt.sub * 2) { const sr = r / (NR - 1) * 2 - 1; if (sr * side > 0.2) tes.push(bottomAt(wt, wp, r, 0.995)); }
        const cen = scl(tes.reduce((a, b) => add(a, b), [0, 0, 0]), 1 / tes.length), knot = lerp3(hand, cen, 0.55);
        const lay = st.w.lay || 0;
        sagLine(L, hand, knot, len(sub(knot, hand)) + (0.6 * lay + (st.brakeSlack || 0)) * sc0, BRK, ground);
        tes.forEach(w => sagLine(L, knot, w, len(sub(w, knot)) + 0.3 * lay * sc0, BRK, ground));
      }
      // Retter
      let resInfo = null;
      if (g.res && st.res && st.res.o >= 0) {
        const rs = st.res, shoulders = scl(add(kLw, kRw), 0.5);
        reservePoints(rs.apex, sub(shoulders, rs.apex), rs.o, t, g.rpos);
        upd(R, g.res, { pos: g.rpos, nrm: calcNormals(g.rpos, g.rt.idx), idx: g.rt.idx }, true);
        const n = RES.gores * 2 + 1, skirt = [];
        for (let i = 0; i < n - 1; i += 4) { const q = (RES.rings * n + i) * 3; skirt.push([g.rpos[q], g.rpos[q + 1], g.rpos[q + 2]]); }
        const conf = add(shoulders, scl(nrm(sub(rs.apex, shoulders)), Math.min(1.6, len(sub(rs.apex, shoulders)) * 0.25)));
        for (const s of skirt) { L.pos.push(...conf, ...s); L.col.push(0.85, 0.82, 0.75, 0.85, 0.82, 0.75); }
        L.pos.push(...shoulders, ...conf); L.col.push(0.15, 0.15, 0.17, 0.15, 0.15, 0.17);
        resInfo = { shoulders };
      }
      return { XM, pil, L, hang, hip: W(hip), neck: W(pil.neck), kLw, kRw, hLw, hRw, grip: W(pil.grip), cont: W(pil.cont), W, resInfo };
    }

    // Zeichenhilfen für die Szene
    const lbls = [], IL = instList(), CM = new Float32Array(16); CM[15] = 1;
    let VPcur = null, eyeCur = [0, 0, 0];
    const D = {
      sph(M, col, o = {}) { draw(R, o.lo ? sphLo : sph, M, null, { tint: col, spec: o.spec, mode: o.mode, alpha: o.alpha, trans: o.trans }); },
      cyl(M, col, o = {}) { draw(R, cyl, M, null, { tint: col, spec: o.spec, mode: o.mode, alpha: o.alpha }); },
      box(M, col, o = {}) { draw(R, box, M, null, { tint: col, spec: o.spec, mode: o.mode, alpha: o.alpha }); },
      /** Linien: pos/col als flache Listen (Paare). add = aufhellend (für Luftströmung). */
      lines(pos, col, o = {}) {
        if (!pos.length) return;
        upd(R, scratch, { pos, col });
        if (o.add) { gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE); gl.depthMask(false); }
        else if ((o.alpha ?? 1) < 1) { gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA); gl.depthMask(false); }
        draw(R, scratch, ID, null, { mode: 1, alpha: o.alpha ?? 1 });
        gl.disable(gl.BLEND); gl.depthMask(true);
      },
      /** Dreiecke (unbeleuchtet oder beleuchtet), z. B. Flächen für Lufträume. */
      tris(pos, col, o = {}) {
        if (!pos.length) return;
        upd(R, scratchT, { pos, col, nrm: o.nrm || pos.map((_, i) => (i % 3 === 1 ? 1 : 0)) });
        const tr = (o.alpha ?? 1) < 1;
        if (tr) { gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA); gl.depthMask(false); }
        gl.disable(gl.CULL_FACE);
        draw(R, scratchT, ID, null, { mode: o.mode ?? 1, alpha: o.alpha ?? 1 });
        gl.enable(gl.CULL_FACE); if (tr) { gl.disable(gl.BLEND); gl.depthMask(true); }
      },
      /** Wolke aus Ballen [x,y,z,r]: weicher Rand, nach Entfernung sortiert. */
      cloud(balls, o = {}) {
        gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA); gl.depthMask(false);
        const ex = eyeCur[0], ey = eyeCur[1], ez = eyeCur[2], d2 = b => (b[0] - ex) ** 2 + (b[1] - ey) ** 2 + (b[2] - ez) ** 2;
        const sorted = balls.slice().sort((a, b) => d2(b) - d2(a));
        const fl = o.flat ?? 0.8, dc = o.col || [0.97, 0.97, 0.98];
        for (const b of sorted) { CM[0] = b[3]; CM[5] = b[3] * fl; CM[10] = b[3]; CM[12] = b[0]; CM[13] = b[1]; CM[14] = b[2]; instPush(IL, CM, b[4] || dc); }
        drawInst(R, sphLo, IL, { mode: 4, alpha: o.alpha ?? 0.85 });
        gl.disable(gl.BLEND); gl.depthMask(true);
      },
      /** Beschriftung an einem Weltpunkt. kind: '' | 'warn' | 'ok' | 'info'. */
      label(p, txt, kind = '') { lbls.push({ p, txt, kind }); },
      glider: i => placed[i],
      t: () => t, G: Gf, mixc, hexc, sstep, mix, clamp, segM, basis, boxM, add, sub, scl, nrm, len, lerp3, crs, dot, rotAx,
    };
    let placed = [];
    const lblEls = [];
    function drawLabels(VP, w, h) {
      for (let i = 0; i < Math.max(lbls.length, lblEls.length); i++) {
        let e = lblEls[i];
        if (!e) { e = document.createElement('span'); e.className = 'l3d-lbl'; lblBox.appendChild(e); lblEls[i] = e; }
        const L = lbls[i];
        if (!L) { e.style.display = 'none'; continue; }
        const p = L.p, x = VP[0] * p[0] + VP[4] * p[1] + VP[8] * p[2] + VP[12], y = VP[1] * p[0] + VP[5] * p[1] + VP[9] * p[2] + VP[13], ww = VP[3] * p[0] + VP[7] * p[1] + VP[11] * p[2] + VP[15];
        if (ww <= 0.1) { e.style.display = 'none'; continue; }
        const sx = (x / ww * 0.5 + 0.5) * w, sy = (1 - (y / ww * 0.5 + 0.5)) * h;
        if (sx < -40 || sx > w + 40 || sy < -20 || sy > h + 20) { e.style.display = 'none'; continue; }
        e.style.display = ''; if (e.textContent !== L.txt) e.textContent = L.txt;
        const cls = 'l3d-lbl' + (L.kind ? ' ' + L.kind : ''); if (e.className !== cls) e.className = cls;
        e.style.transform = `translate(${sx.toFixed(1)}px, ${sy.toFixed(1)}px) translate(-50%, -100%)`;
      }
    }

    function frame() {
      if (dead) return;
      resize();
      const states = sc.pose(t);
      placed = states.map((st, i) => (st && gliders[i] ? placeGlider(gliders[i], st) : null));
      const asp = cv.width / Math.max(1, cv.height), wide = Math.max(1, 1.45 / asp), wFov = Math.min(wide, 1.45);
      const c = sc.cam(t, { g: placed, st: states, wide, asp });
      const az = (c.az + cam.uAz) * D2R, el2 = clamp(c.el + cam.uEl, -6, 85) * D2R, dist = c.dist * cam.uZoom * (wide / wFov);
      const tgt = c.tgt;
      const eye = [tgt[0] - Math.cos(az) * Math.cos(el2) * dist, tgt[1] + Math.sin(el2) * dist, tgt[2] + Math.sin(az) * Math.cos(el2) * dist];
      const gE = G(eye[0], eye[2]) + (c.minH ?? 1.6); if (eye[1] < gE) eye[1] = gE;
      eyeCur = eye;
      const V = lookAt(eye, tgt), Pm = persp(2 * Math.atan(Math.tan((c.fov ?? 50) / 2 * D2R) * wFov), asp, c.near ?? 0.25, 16000);
      const VP = mul(Pm, V); VPcur = VP;
      gl.viewport(0, 0, cv.width, cv.height);
      gl.clearColor(0.85, 0.91, 0.95, 1); gl.clearStencil(0); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT | gl.STENCIL_BUFFER_BIT);
      const lt = S.light || {};
      const sunNow = sc.sun ? nrm(sc.sun(t)) : sun;
      const frameUni = U => {
        gl.uniformMatrix4fv(U.uVP, false, VP);
        gl.uniform3fv(U.uL, sunNow); gl.uniform3fv(U.uSun, lt.sun || [1.05, 0.98, 0.88]); gl.uniform3fv(U.uSky, lt.sky || [0.42, 0.52, 0.66]); gl.uniform3fv(U.uGnd, lt.gnd || [0.24, 0.26, 0.2]);
        gl.uniform3fv(U.uFog, lt.fog || [0.74, 0.82, 0.9]); gl.uniform3fv(U.uCam, eye); gl.uniform1f(U.uFogD, S.fogD || 1 / 2300);
      };
      if (R.I) { gl.useProgram(R.I.p); frameUni(R.I.U); gl.useProgram(R.p); }
      frameUni(U);
      gl.depthMask(false); gl.disable(gl.CULL_FACE);
      draw(R, sky, basis([14000, 0, 0], [0, 14000, 0], [0, 0, 14000], eye), null, { mode: 2 });
      gl.depthMask(true); gl.enable(gl.CULL_FACE);
      gl.uniform1f(U.uDet, 1); for (const m of terrain) draw(R, m, ID, null, {}); gl.uniform1f(U.uDet, 0);
      for (const m of trees) draw(R, m, ID, null, {});
      lbls.length = 0;
      sc.drawOpaque?.(D, t);
      // Schatten der Schirme in Bodennähe
      gl.enable(gl.STENCIL_TEST); gl.stencilFunc(gl.EQUAL, 0, 0xff); gl.stencilOp(gl.KEEP, gl.KEEP, gl.INCR);
      gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA); gl.depthMask(false); gl.disable(gl.CULL_FACE);
      gl.enable(gl.POLYGON_OFFSET_FILL); gl.polygonOffset(-2, -4);
      const sn = sunNow, proj = (x, y, z) => { let tt = (y - Gf(x, z)) / sn[1]; for (let k = 0; k < 2; k++) { const sx = x - sn[0] * tt, sz = z - sn[2] * tt; tt = (y - Gf(sx, sz) - 0.03) / sn[1]; } return [x - sn[0] * tt, y - sn[1] * tt, z - sn[2] * tt]; };
      placed.forEach((pg, i) => {
        if (!pg || states[i].noShadow) return;
        const hAbove = pg.hang[1] - Gf(pg.hang[0], pg.hang[2]);
        if (hAbove > 70) return;
        const g = gliders[i], wp = g.wpos, sp = new Float32Array(wp.length);
        for (let k = 0; k < wp.length; k += 3) { const q = proj(wp[k], wp[k + 1], wp[k + 2]); sp[k] = q[0]; sp[k + 1] = q[1] + 0.02; sp[k + 2] = q[2]; }
        upd(R, g.shadow, { pos: sp, idx: g.wt.topo.idx }, true);
        const a = 0.3 * (1 - sstep(25, 70, hAbove));
        draw(R, g.shadow, ID, null, { mode: 3, alpha: a });
        for (const pt of pg.pil.parts) {
          const M = mul(pg.XM, pt.M), q = proj(M[12], M[13], M[14]);
          const sx = Math.hypot(M[0], M[1], M[2]), sz = Math.hypot(M[8], M[9], M[10]), sy = Math.hypot(M[4], M[5], M[6]);
          const r = Math.max(sx, sz);
          instPush(IL, basis([Math.max(r, sy * 0.6), 0, 0], [0, 0.01, 0], [0, 0, r], q), [0, 0, 0]);
        }
        drawInst(R, sphLo, IL, { mode: 3, alpha: a });
      });
      gl.disable(gl.POLYGON_OFFSET_FILL); gl.depthMask(true); gl.disable(gl.STENCIL_TEST); gl.disable(gl.BLEND); gl.enable(gl.CULL_FACE);
      // Pilot, Leinen, Schirm, Retter
      let nl = 0;
      placed.forEach(pg => { if (pg) { for (const pt of pg.pil.parts) instPush(IL, mul(pg.XM, pt.M), pt.col, pt.spec); nl += pg.L.pos.length; } });
      drawInst(R, sph, IL, {});
      const allL = { pos: new Float32Array(nl), col: new Float32Array(nl) };
      { let o = 0; placed.forEach(pg => { if (pg) { allL.pos.set(pg.L.pos, o); allL.col.set(pg.L.col, o); o += pg.L.pos.length; } }); }
      if (nl) { upd(R, scratchL, allL); gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA); gl.depthMask(false); draw(R, scratchL, ID, null, { mode: 1, alpha: 0.55 }); gl.depthMask(true); gl.disable(gl.BLEND); }
      gl.disable(gl.CULL_FACE);
      placed.forEach((pg, i) => {
        if (!pg) return;
        if (!states[i].noWing) draw(R, gliders[i].wing, ID, null, { trans: 0.55, spec: 0.12 });
        if (gliders[i].res && states[i].res && states[i].res.o >= 0) draw(R, gliders[i].res, ID, null, { trans: 0.5, spec: 0.08 });
      });
      gl.enable(gl.CULL_FACE);
      sc.drawTrans?.(D, t);
      sc.labels?.(D, t);
      drawLabels(VP, el.clientWidth, cv.clientHeight || el.clientHeight);

      let st = STEPS[0]; for (const x of STEPS) if (t >= x.t) st = x;
      const hEl = $('.l3d-h'), pEl = $('.l3d-p');
      const hTxt = `${STEPS.indexOf(st) + 1}. ${st.h}`;
      if (hEl.textContent !== hTxt) { hEl.textContent = hTxt; pEl.textContent = st.p; }
      if (document.activeElement !== rng) rng.value = Math.round(t * 100);
      el.dataset.step = String(STEPS.indexOf(st));
    }
    let seen = true;
    const io = typeof IntersectionObserver === 'function' ? new IntersectionObserver(es => { seen = es.at(-1).isIntersecting; }) : null;
    io?.observe(el);
    function loop(now) {
      if (dead) return;
      if (!el.isConnected) { destroy(); return; }
      const ms = now - last, dt = Math.min(0.05, ms / 1000); last = now;
      if (!seen || document.hidden || !el.clientWidth) { raf = requestAnimationFrame(loop); return; }
      if (playing && ms < 200) adapt(ms);
      if (playing) { t += dt * (slow ? 0.33 : 1); if (t >= T_END) { t = T_END; playing = !!opts.loop; if (opts.loop) t = 0; sync(); } }
      frame();
      raf = requestAnimationFrame(loop);
    }
    function destroy() { dead = true; io?.disconnect(); cancelAnimationFrame(raf); const ext = gl.getExtension('WEBGL_lose_context'); ext?.loseContext(); }
    frame(); raf = requestAnimationFrame(loop);
    return { destroy, seek(x) { t = clamp(x, 0, T_END); frame(); }, play() { playing = true; last = performance.now(); sync(); }, pause() { playing = false; sync(); }, get t() { return t; }, steps: STEPS, duration: T_END };
  }
  let _dwt = null;
  const DEFAULT_WT = () => (_dwt ||= wingType());

  const U3 = { D2R, clamp, mix, sstep, pulse, hexc, mixc, add, sub, scl, dot, crs, len, nrm, lerp3, rotAx, hash, vnoise, fbm, G, H, FLOOR, LAKE, FIELD, CABLE, inLake,
    frameOnPath, frameFrom, yawOf, Gf, azFor, spline, pathByLength, kOff, legDrop, wingType, segM, basis, boxM };
  window.AFCLearn3D = { mount, def, U: U3, get scenes() { return Object.keys(SCENES); }, scene: id => SCENES[id] };
})();
