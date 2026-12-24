// Echte 3D-Welt mit Three.js (WebGPU, sonst WebGL2): Gelände und Luftbild aus welt.js (window.AFCWelt), Himmel mit Lichtstreuung,
// Seen mit Spiegelung, Sonnenschatten, Dunst. Daten, Kachelwahl und Netze teilt sie mit der bisherigen Ansicht (view3d.js).
import * as THREE from './vendor/three/three.webgpu.js';
import { Fn, Loop, If, Break, viewportDepthTexture, screenUV, perspectiveDepthToViewZ, cameraNear, cameraFar, mx_fractal_noise_float, saturate, attribute, texture, vec3, vec4, float, mix, smoothstep, fog, rangeFogFactor, uniform, positionWorld, cameraPosition, length, exp, max, min, normalWorld, dot, pow, clamp, vec2, step, positionLocal } from './vendor/three/three.tsl.js';
import { SkyMesh } from './vendor/three/addons/gpu/SkyMesh.js';

const D2R = Math.PI / 180, M_LAT = 111320;
const FOREST_L = new THREE.Color().setRGB(0.16, 0.26, 0.08, THREE.SRGBColorSpace), FOREST_N = new THREE.Color().setRGB(0.07, 0.15, 0.07, THREE.SRGBColorSpace);
const SNOWLINE = [900, 1000, 1300, 1700, 2200, 2600, 3000, 3100, 2900, 2300, 1500, 1000];   // wie view3d.js: Schneegrenze je Monat (m)

/** Sonnenstand (Grad) für Zeit ms an einem Ort: { elev, az } (az wie ein Kompass). */
export function sunAt(ms, latDeg, lonDeg) {
  const jd = ms / 86400000 + 2440587.5, T = (jd - 2451545) / 36525, Mr = ((357.52911 + 35999.05029 * T) % 360) * D2R;
  const C = (1.914602 - 0.004817 * T) * Math.sin(Mr) + 0.019993 * Math.sin(2 * Mr) + 0.000289 * Math.sin(3 * Mr);
  const lam = (((280.46 + 36000.77 * T) % 360) + C) * D2R, eps = (23.439291 - 0.0130042 * T) * D2R, dec = Math.asin(Math.sin(eps) * Math.sin(lam));
  const gmst = (280.46061837 + 360.98564736629 * (jd - 2451545)) % 360, ra = Math.atan2(Math.cos(eps) * Math.sin(lam), Math.cos(lam));
  const H = (gmst + lonDeg) * D2R - ra, la = latDeg * D2R;
  const elev = Math.asin(Math.sin(la) * Math.sin(dec) + Math.cos(la) * Math.cos(dec) * Math.cos(H));
  const az = Math.atan2(Math.sin(H), Math.cos(H) * Math.sin(la) - Math.tan(dec) * Math.cos(la));
  return { elev: elev / D2R, az: (az / D2R + 540) % 360 };
}

export class Welt3 {
  /**
   * host: Element, o: { lat, lon, base ('/welt'), maxTiles }. Danach setView() und setSun(); ready: Promise, sobald die groben Kacheln da sind.
   */
  constructor(host, o = {}) {
    const AW = window.AFCWelt;
    this.host = host; this.o = o; this.AW = AW;
    this.lat = o.lat; this.lon = o.lon;
    this.mLon = M_LAT * Math.cos(o.lat * D2R);
    this.w = AW.shared(o.base || '/welt', o.lat, o.lon);
    this.ex = o.ex || 1;   // Überhöhung wie in der bisherigen Ansicht (dort 1.15)
    this.sc = { key: 'w3:' + o.lat + ',' + o.lon + ',' + this.ex, lat: o.lat, lon: o.lon, mLon: this.mLon, ex: this.ex, grid: null };
    this.tau = o.tau || 1.25;
    this.view = { t: [0, 0, 0], az: 200, el: 20, dist: 3000 };
    this.terrainHooks = []; this.onFrame = null;
    // Ebene über dem Gelände (Lee, Thermik …) und Schnee: beide auf dem Raster der App (Norden oben)
    const blank = new THREE.DataTexture(new Uint8Array(4), 1, 1); blank.needsUpdate = true; this._blank = blank;
    this.U = { ovA: uniform(0), ovMix: uniform(1), snowOn: uniform(0), snowLine: uniform(2600), snowHas: uniform(0), gridMap: uniform(new THREE.Vector4(0, 0, 0, 0)) };
    this._ovN0 = texture(blank); this._ovN1 = texture(blank); this._snN = texture(blank);
    this._fx = { snow: false, ov: false };   // Schnee und Ebene nur im Shader, wenn gebraucht (spart Rechenzeit je Bildpunkt)
    { const N = 128, d = new Uint8Array(N * N * 4); let sd = 12345; const rnd = () => ((sd = (sd * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff) * 255;
      for (let i = 0; i < d.length; i++) d[i] = rnd();
      const nt = new THREE.DataTexture(d, N, N); nt.wrapS = nt.wrapT = THREE.RepeatWrapping; nt.magFilter = nt.minFilter = THREE.LinearFilter; nt.needsUpdate = true;
      this._noiseN = texture(nt); }
    this.tiles = new Map(); this.frame = 0; this.up = 0; this.cap = o.maxTiles || ((innerWidth < 700) ? 320 : 600);
    // Obergrenze für den Grafikspeicher, auch beim Vorladen (iPhone: zu viele Kacheln beendet Safari, die Seite lädt neu)
    this.phone = innerWidth < 700 || /iPhone|iPad|iPod/.test(navigator.userAgent || '') || (navigator.maxTouchPoints > 1 && /Mac/.test(navigator.platform || ''));
    this.capMax = o.maxTiles ? o.maxTiles * 2 : (this.phone ? 480 : 900);

    const r = this.renderer = new THREE.WebGPURenderer({ antialias: true, forceWebGL: !!o.webgl });
    // Auflösung: Handy etwas tiefer starten; danach regelt _adapt() nach der echten Bildzeit nach
    this.prMax = Math.min(2, devicePixelRatio || 1); this.pr = innerWidth < 700 ? Math.min(1.5, this.prMax) : this.prMax; this._prT = 0; this._ema = 16;
    r.setPixelRatio(this.pr);
    r.toneMapping = THREE.NeutralToneMapping; r.toneMappingExposure = 0.95;
    r.shadowMap.enabled = true; r.shadowMap.type = THREE.PCFShadowMap;
    host.appendChild(r.domElement); r.domElement.style.display = 'block'; r.domElement.style.width = '100%'; r.domElement.style.height = '100%';

    const S = this.scene = new THREE.Scene();
    this.cam = new THREE.PerspectiveCamera(o.fov || 38, 1, 5, 120000);

    // Himmel: physikalische Lichtstreuung (Rayleigh + Mie)
    const sky = this.sky = new SkyMesh(); sky.scale.setScalar(200000);
    sky.turbidity.value = 2.2; sky.rayleigh.value = 1.1; sky.mieCoefficient.value = 0.004; sky.mieDirectionalG.value = 0.8;
    S.add(sky);

    // Licht: Sonne mit Schatten, Himmelslicht aus der Umgebung
    const sun = this.sun = new THREE.DirectionalLight(0xffffff, 3.2);
    sun.castShadow = true; sun.shadow.mapSize.set(innerWidth < 700 ? 1024 : 2048, innerWidth < 700 ? 1024 : 2048); sun.shadow.bias = -0.0004; sun.shadow.normalBias = 1.5;
    const sc = sun.shadow.camera; sc.near = 10; sc.far = 40000;
    sun.layers.enableAll(); sun.shadow.autoUpdate = false;   // Schatten nur neu, wenn das Landschaftsbild neu gezeichnet wird
    S.add(sun); S.add(sun.target);
    this.hemi = new THREE.HemisphereLight(0xbcd4f0, 0x5a5040, 0.9); this.hemi.layers.enableAll(); S.add(this.hemi);

    // Dunst: Farbe des Horizonts, nimmt mit Entfernung zu
    this.hazeCol = uniform(new THREE.Color(0.70, 0.78, 0.88));
    this.hazeNear = uniform(1500); this.hazeFar = uniform(60000);
    S.fogNode = fog(this.hazeCol, rangeFogFactor(this.hazeNear, this.hazeFar).pow(1.4).mul(0.8));

    this.ix = AW.buildIndex(); this.uv = new THREE.BufferAttribute(AW.buildUV(), 2);
    this.indexAttr = new THREE.BufferAttribute(this.ix.I, 1);
    this.root = new THREE.Group(); S.add(this.root);

    this._resize = () => this.resize(); addEventListener('resize', this._resize); this.resize();
    this.setSun(Date.now());
    this.ready = (async () => {
      await r.init(); this._inited = true;
      await this.w.prefetch(o.lat, o.lon, 4000, 6, 6000);   // grob genügt zum Start, der Rest kommt beim Zeichnen
      this._env();
      return this.w.root.st === 2;
    })();
    this._off = this.w.onLoad(() => this.dirty = true);
  }
  /** Bildzeit messen und die Auflösung nachführen: lieber etwas weicher als ruckelnd. */
  _adapt(now) {
    const gap = this._t0 ? now - this._t0 : 0;
    if (gap <= 0 || gap > 400) return;                 // nur bei laufendem Zeichnen messen
    this._ema += (gap - this._ema) * 0.15;
    if (now - this._prT < 1200) return;
    let pr = this.pr;
    if (this._ema > 40 && pr > 0.8) pr = Math.max(0.8, pr * 0.82);
    else if (this._ema < 19 && pr < this.prMax) pr = Math.min(this.prMax, pr * 1.12);
    if (Math.abs(pr - this.pr) > 0.02) { this.pr = pr; this._prT = now; this.renderer.setPixelRatio(pr); this.resize(); }
  }
  resize() {
    const w = Math.max(2, this.host.clientWidth), h = Math.max(2, this.host.clientHeight);
    this.renderer.setSize(w, h, false); this.cam.aspect = w / h; this.cam.updateProjectionMatrix(); this.dirty = true;
  }
  /** Szenenkoordinaten (m) eines Orts; y = Höhe über Meer. */
  toLocal(lat, lon, h = 0) { return [(lon - this.lon) * this.mLon, h * this.ex, -(lat - this.lat) * M_LAT]; }
  /** Szenenkoordinaten zurück zu [lat, lon, Höhe m]. */
  toGeo(x, y, z) { return [this.lat - z / M_LAT, this.lon + x / this.mLon, y / this.ex]; }
  ground(lat, lon) { return this.w.height(lat, lon) ?? 0; }
  /**
   * Wolken mit Volumen: { cover 0..1, base, top (m ü. M.), wind [m/s Ost, m/s Nord] } oder null (keine).
   * Gezeichnet als Strahl durch eine Schicht, die am Gelände endet (Tiefe des Bilds), beleuchtet von der Sonne.
   */
  setClouds(c) {
    if (!c || !(c.cover > 0.02)) { if (this._cl) this._cl.visible = false; return; }
    if (!this._cl) this._cl = this._cloudMesh();
    const u = this._clU; u.cover.value = c.cover; u.base.value = c.base * this.ex; u.top.value = Math.max(c.base + 200, c.top) * this.ex;
    this._clWind = c.wind || [0, 0]; this._cl.visible = true; this.dirty = true;
  }
  _cloudMesh() {
    const u = this._clU = { cover: uniform(0.4), base: uniform(2200), top: uniform(3600), off: uniform(new THREE.Vector3()), fwd: uniform(new THREE.Vector3(0, 0, -1)),
      sun: uniform(new THREE.Vector3(0, 1, 0)), sunCol: uniform(new THREE.Color(1, 1, 1)), amb: uniform(new THREE.Color(0.55, 0.62, 0.75)) };
    const phone = this.cap < 400, steps = phone ? 14 : 32, oct = phone ? 2 : 3;
    const dens = Fn(([p]) => {
      // einzelne Haufenwolken: grobes Rauschen bestimmt, wo eine Wolke steht (Anteil = cover), feines formt den Rand;
      // flacher Boden, oben je nach Wolke verschieden hoch
      const q = p.add(u.off).mul(0.00032);
      const big = mx_fractal_noise_float(q.mul(vec3(1, 0.4, 1)), oct, 2.0, 0.5).mul(0.5).add(0.5);
      const fine = mx_fractal_noise_float(q.mul(4.0), 2, 2.0, 0.5).mul(0.5).add(0.5);
      const h = p.y.sub(u.base).div(u.top.sub(u.base));   // base/top schon überhöht
      const thr = mix(float(0.66), float(0.34), u.cover);
      const top = big.sub(thr).mul(4.0).clamp(0.15, 1.0);
      const shape = smoothstep(0.0, 0.06, h).mul(smoothstep(top, top.mul(0.55), h));
      return saturate(big.mul(0.8).add(fine.mul(0.2)).sub(thr).mul(7.0)).mul(shape);
    });
    const frag = Fn(() => {
      const ro = cameraPosition, rd = positionWorld.sub(ro).normalize();
      const ry = rd.y.abs().max(1e-4).mul(rd.y.sign().add(rd.y.equal(0).select(1, 0)));
      const ta = u.base.sub(ro.y).div(ry), tb = u.top.sub(ro.y).div(ry);
      const t0 = min(ta, tb).max(0).toVar(), t1 = max(ta, tb).min(45000).toVar();
      const zv = perspectiveDepthToViewZ(viewportDepthTexture(screenUV).x, cameraNear, cameraFar);
      const tTer = zv.negate().div(dot(rd, u.fwd).max(1e-3));
      t1.assign(min(t1, tTer));
      const T = float(1).toVar(), col = vec3(0).toVar();
      If(t1.greaterThan(t0), () => {
        const dt = t1.sub(t0).div(steps), t = t0.add(dt.mul(0.5)).toVar();
        Loop(steps, () => {
          const p = ro.add(rd.mul(t)), d = dens(p);
          If(d.greaterThan(0.01), () => {
            const ls = phone ? dens(p.add(u.sun.mul(300))).mul(2) : dens(p.add(u.sun.mul(180))).add(dens(p.add(u.sun.mul(500))));
            const light = exp(ls.mul(-1.6)), pow2 = exp(d.mul(-2.0)).oneMinus();
            const c = u.sunCol.mul(light.mul(0.9).add(0.12)).add(u.amb.mul(0.55));
            const a = float(1).sub(exp(d.mul(dt).mul(-0.008)));
            col.addAssign(c.mul(a).mul(T)); T.mulAssign(a.oneMinus());
          });
          t.addAssign(dt);
          If(T.lessThan(0.02), () => { Break(); });
        });
      });
      // in der Ferne im Dunst auflösen
      const fade = exp(t0.mul(-1 / 40000));
      return vec4(col, T.oneMinus().mul(fade));
    });
    const m = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, depthTest: false, side: THREE.BackSide });
    m.fog = false; const f = frag(); m.colorNode = f.rgb.div(f.a.max(1e-3)); m.opacityNode = f.a;
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), m); mesh.frustumCulled = false; mesh.renderOrder = 10; mesh.layers.set(1); this.scene.add(mesh);
    return mesh;
  }
  _cloudFrame() {
    const cl = this._cl; if (!cl || !cl.visible) return false;
    const u = this._clU, c = this.cam, w = this._clWind;
    cl.position.set(c.position.x, (u.base.value + u.top.value) / 2, c.position.z); cl.scale.set(90000, Math.max(u.top.value - u.base.value, 10) + 20000, 90000);
    u.off.value.set(-w[0] * this.time * 1, 0, w[1] * this.time * 1);
    c.getWorldDirection(u.fwd.value); u.sun.value.copy(this.sunDir); const el = this.sunDeg?.elev ?? 30, ss = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
    u.sunCol.value.copy(this.sun.color).multiplyScalar(Math.min(1.4, this.sun.intensity / 2.6) * ss(-3, 6, el));
    u.amb.value.setRGB(0.55, 0.62, 0.75).multiplyScalar(0.12 + 0.88 * ss(-8, 12, el));   // nachts nur noch ein Hauch Himmelslicht
    return Math.hypot(w[0], w[1]) > 0.1;
  }
  /** Geländefarbe erweitern: f(colorNode, { tex, t, water, material }) -> colorNode. Gilt sofort auch für schon geladene Kacheln. */
  /** Raster der App (lo0, la0, dlo, dla, nx, ny), auf dem Ebene und Schneekarte liegen. */
  setGrid(g) {
    this.grid = g || null; if (!g) return;
    const ny = g.ny, nx = g.nx;
    this.U.gridMap.value.set(1 / (this.mLon * g.dlo * nx), ((this.lon - g.lo0) / g.dlo + 0.5) / nx, 1 / (M_LAT * g.dla * ny), (ny - 0.5 - (this.lat - g.la0) / g.dla) / ny);
  }
  /** Bild über das ganze Raster (Canvas, Norden oben) weich einblenden; null blendet aus. a = Deckkraft. */
  setOverlay(canvas, ms = 450, a = 1) {
    if (!canvas && !this._ovOn) return;
    const old = this._ovN0.value; this._ovN0.value = this._ovN1.value;
    if (old !== this._blank && old !== this._ovN0.value) old.dispose();
    let t = this._blank;
    if (canvas) { t = new THREE.CanvasTexture(canvas); t.flipY = false; t.colorSpace = THREE.SRGBColorSpace; t.minFilter = THREE.LinearFilter; t.generateMipmaps = false; t.needsUpdate = true; }
    this._ovN1.value = t; this._ovOn = !!canvas; this._ovA = a;
    if (canvas && !this._fx.ov) { this._fx.ov = true; this._remat(); }
    this._ovFade = { t0: performance.now(), ms: Math.max(1, ms) }; this.U.ovMix.value = 0; this.U.ovA.value = a;
    this.dirty = true;
  }
  set overlayAlpha(a) { this._ovA = a; this.U.ovA.value = a; this.dirty = true; }
  /**
   * Schnee über dem Sommer-Luftbild: data = Uint8Array auf dem Raster (0-100 %, 255 = keine Daten) oder null (dann Schneegrenze
   * des Monats); false schaltet ihn ab.
   */
  setSnow(data, month) {
    const U = this.U, g = this.grid;
    U.snowOn.value = data === false ? 0 : 1;
    const want = data !== false && SNOWLINE[month ?? new Date().getMonth()] < 3200;
    if (want !== this._fx.snow) { this._fx.snow = want; this._remat(); }
    U.snowLine.value = SNOWLINE[month ?? new Date().getMonth()];
    const has = !!(data && g && data.length === g.nx * g.ny);
    U.snowHas.value = has ? 1 : 0;
    if (has) {
      const b = new Uint8Array(g.nx * g.ny * 4);
      for (let j = 0; j < g.ny; j++) for (let i = 0; i < g.nx; i++) { const v = data[j * g.nx + i], o = ((g.ny - 1 - j) * g.nx + i) * 4; b[o] = b[o + 1] = b[o + 2] = v; b[o + 3] = 255; }
      const t = new THREE.DataTexture(b, g.nx, g.ny); t.magFilter = t.minFilter = THREE.LinearFilter; t.needsUpdate = true;
      if (this._snN.value !== this._blank) this._snN.value.dispose();
      this._snN.value = t;
    }
    this.dirty = true;
  }
  addTerrainHook(f) { this.terrainHooks.push(f); this._remat(); return () => { this.terrainHooks = this.terrainHooks.filter(x => x !== f); this._remat(); }; }
  _remat() { for (const e of this.tiles.values()) if (e.mesh) { [].concat(e.mesh.material).forEach(m => m.dispose()); e.mesh.material = [this._material(e.tex)]; } this.dirty = true; }
  /** LV95 (E, N, Höhe m) zu Szenenkoordinaten. */
  fromLV(e, n, h = 0) { const [la, lo] = this.AW.toWGS(e, n); return this.toLocal(la, lo, h); }
  /** Geländehöhe (m ü. M.) an LV95 E/N aus der feinsten geladenen Kachel, sonst null. */
  heightLV(e, n) { const nd = this.w.leaf(e, n); return nd ? nd.at(e, n) : null; }
  /** Freie Kamera: eye und target in Szenenkoordinaten (Arrays [x, y, z]); null = wieder setView-Kamera. */
  setCamera(eye, target) { this.freeCam = eye ? { eye: [...eye], target: [...target] } : null; }   // die Kamera selbst prüft _draw
  /** Kamera: Blick auf lat/lon aus Richtung az (Kompass), Neigung el, Abstand dist (m). */
  setView(v) {
    const t = this.toLocal(v.lat, v.lon, this.ground(v.lat, v.lon));
    Object.assign(this.view, { t, az: v.az ?? this.view.az, el: v.el ?? this.view.el, dist: v.dist ?? this.view.dist });
    this.dirty = true;
  }
  setSun(ms) { const s = sunAt(ms, this.lat, this.lon); this.setSunDeg(s.elev, s.az); }
  /** Sonne direkt: Höhe und Richtung (Kompass) in Grad. */
  setSunDeg(elev, az) {
    const s = { elev, az }; this.sunDeg = s;
    const e = Math.max(-4, s.elev) * D2R, a = s.az * D2R;
    this.sunDir = new THREE.Vector3(Math.sin(a) * Math.cos(e), Math.sin(e), -Math.cos(a) * Math.cos(e)).normalize();
    this.sky.sunPosition.value.copy(this.sunDir);
    // tiefe Sonne: wärmer und schwächer, mehr Dunst in Sonnenfarbe
    const k = THREE.MathUtils.clamp(s.elev / 35, 0, 1);
    this.sun.color.setRGB(1, 0.78 + 0.22 * k, 0.55 + 0.45 * k); this.sun.intensity = 0.8 + 3.2 * Math.sqrt(k);
    const day = THREE.MathUtils.smoothstep(s.elev, -8, 6); this._day = day;
    this.hemi.intensity = 0.1 + 0.35 * day + 0.45 * k;   // Schatten nicht schwarz: Himmelslicht hellt auf
    this.hazeCol.value.setRGB(0.62 + 0.1 * k, 0.66 + 0.14 * k, 0.72 + 0.16 * k);
    // Umgebungslicht nur neu, wenn die Sonne spürbar weiter ist (der Flugfilm stellt sie in jedem Bild;
    // ein neues Umgebungslicht je Bild liess den Film stocken)
    const last = this._envSun;
    if (!last || Math.abs(last.elev - elev) > 1.5 || Math.abs(((last.az - az + 540) % 360) - 180) > 3) this._envDirty = true;
    this.dirty = true;
  }
  _env() {
    // Umgebungslicht und Spiegelung aus dem Himmel (vorgefiltert)
    // Himmel und Szene nur einmal anlegen (ein neuer Himmel braucht ein neues Shaderprogramm), altes Bild freigeben
    if (!this._envScene) { this._envScene = new THREE.Scene(); this._envSky = new SkyMesh(); this._envSky.scale.setScalar(1000); this._envScene.add(this._envSky); }
    const sky = this._envSky;
    for (const k of ['turbidity', 'rayleigh', 'mieCoefficient', 'mieDirectionalG']) sky[k].value = this.sky[k].value;
    sky.sunPosition.value.copy(this.sunDir);
    this.pmrem ||= new THREE.PMREMGenerator(this.renderer);
    const rt = this.pmrem.fromScene(this._envScene, 0, 1, 2000);
    this.scene.environment = rt.texture; this.scene.environmentIntensity = 0.12 + 0.3 * (this._day ?? 1);
    this._envRT?.dispose(); this._envRT = rt;
    this._envSun = { ...this.sunDeg };
    this._envDirty = false;
  }

  _material(tex) {
    const m = new THREE.MeshStandardNodeMaterial(), fx = this._fx;
    const t = texture(tex), water = smoothstep(0.85, 0.7, t.a).mul(smoothstep(0.5, 0.9, attribute('seeEben', 'float')));   // Alpha 160 und völlig eben: See
    m.colorNode = mix(t.rgb, t.rgb.mul(vec3(0.42, 0.50, 0.56)), water);
    m.roughnessNode = mix(float(0.93), float(0.04), water);
    m.metalnessNode = float(0);
    const U = this.U, gm = U.gridMap, pw = positionWorld, guv = vec2(pw.x.mul(gm.x).add(gm.y), pw.z.mul(gm.z).add(gm.w));
    // Schnee: zuerst oben, auf flachem Gelände und an Schattenhängen; steile Wände und Wald bleiben länger dunkel
    if (fx.snow) {
      const h = pw.y.div(this.ex), sd = this._snN.sample(guv).r;
      const inG = step(0, guv.x).mul(step(guv.x, 1)).mul(step(0, guv.y)).mul(step(guv.y, 1));
      const cover = mix(smoothstep(U.snowLine.sub(180), U.snowLine.add(260), h), sd.mul(2.55), U.snowHas.mul(step(sd, float(0.99))).mul(inG));
      const ph = t.rgb, lum = dot(ph, vec3(0.3, 0.55, 0.15)), forest = smoothstep(0.34, 0.18, lum).mul(smoothstep(-0.02, 0.04, ph.g.sub(ph.r)));
      const nz = this._noiseN.sample(vec2(pw.x, pw.z).div(170)).r.mul(0.6).add(this._noiseN.sample(vec2(pw.x, pw.z).div(41)).g.mul(0.4));
      const k = cover.mul(1.3).sub(smoothstep(0.55, 0.25, normalWorld.y).mul(0.55)).sub(forest.mul(0.45)).add(nz.sub(0.5).mul(0.35));
      const sw = smoothstep(0.32, 0.55, k).mul(float(1).sub(water)).mul(float(1).sub(forest.mul(0.6))).mul(U.snowOn);
      m.colorNode = mix(m.colorNode, vec3(0.9, 0.92, 0.97), sw);
      m.roughnessNode = mix(m.roughnessNode, float(0.75), sw);
    }
    // Ebene der App (Lee, Thermik …): überblendet, leicht selbstleuchtend, damit sie auch im Schatten lesbar bleibt
    if (fx.ov) {
      const inside = step(0, guv.x).mul(step(guv.x, 1)).mul(step(0, guv.y)).mul(step(guv.y, 1));   // ausserhalb des Rasters nichts (sonst Streifen)
      const o = mix(this._ovN0.sample(guv), this._ovN1.sample(guv), U.ovMix), a = o.a.mul(U.ovA).mul(inside);
      m.colorNode = mix(m.colorNode, o.rgb, a);
      m.emissiveNode = o.rgb.mul(a).mul(0.22);
    }
    for (const f of this.terrainHooks) m.colorNode = f(m.colorNode, { tex, t, water, material: m }) || m.colorNode;
    if (this.o.dbg === 'see') { m.colorNode = vec3(attribute('seeEben', 'float'), water, t.a); m.roughnessNode = float(1); }
    return m;
  }
  _ready(nd) {
    let e = this.tiles.get(nd.k);
    if (e) { e.used = this.frame; return !!e.mesh; }
    e = { used: this.frame, mesh: null };
    this.tiles.set(nd.k, e);
    createImageBitmap(nd.img, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' }).then(bm => { e.bm = bm; this.dirty = true; }, () => this.tiles.delete(nd.k));
    return false;
  }
  _build(e, nd) {
    const AW = this.AW, m = AW.buildMesh(nd, this.sc), V = m.V, n = V.length / AW.STRIDE;
    const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3), flat = new Float32Array(n);
    // Seen sind im Höhenmodell völlig eben. Die Höhen sind auf 10 cm gerundet, mitten im See kann also eine Stufe von 10 cm liegen:
    // Punkt eben, wenn die Nachbarn (bei feinen Kacheln auch die drei Punkte weiter) höchstens eine solche Stufe höher oder tiefer sind (sonst zogen sich helle Linien über die Seen).
    const H = nd.h, NB = AW.NB, NV = AW.NV, VQ = NV + 1, fl = (i, j) => {
      const h = H[(j + 1) * NB + i + 1];
      for (const d of nd.z > 8 ? [1, 3] : [1]) for (const [a, b] of [[i + 1 - d, j + 1], [i + 1 + d, j + 1], [i + 1, j + 1 - d], [i + 1, j + 1 + d]]) if (a >= 0 && b >= 0 && a < NB && b < NB && Math.abs(H[b * NB + a] - h) > 0.15) return 0;
      return 1;
    };
    for (let j = 0; j < VQ; j++) for (let i = 0; i < VQ; i++) flat[j * VQ + i] = fl(i, j);
    for (let i = 0; i < n; i++) {
      const o = i * AW.STRIDE, nx = V[o + 4], nz = V[o + 5];
      pos[i * 3] = V[o]; pos[i * 3 + 1] = V[o + 1]; pos[i * 3 + 2] = V[o + 2];
      nor[i * 3] = nx; nor[i * 3 + 1] = Math.sqrt(Math.max(0, 1 - nx * nx - nz * nz)); nor[i * 3 + 2] = nz;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    g.setAttribute('uv', this.uv); g.setAttribute('seeEben', new THREE.BufferAttribute(flat, 1)); g.setIndex(this.indexAttr);
    g.boundingBox = new THREE.Box3(new THREE.Vector3(m.box[0], m.box[1], m.box[2]), new THREE.Vector3(m.box[3], m.box[4], m.box[5]));
    g.boundingSphere = g.boundingBox.getBoundingSphere(new THREE.Sphere());
    const tex = new THREE.Texture(e.bm); tex.colorSpace = THREE.SRGBColorSpace; tex.flipY = false;
    tex.anisotropy = 8; tex.generateMipmaps = true; tex.minFilter = THREE.LinearMipmapLinearFilter; tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping; tex.needsUpdate = true;
    const mesh = new THREE.Mesh(g, this._material(tex));
    mesh.castShadow = true; mesh.receiveShadow = true; mesh.matrixAutoUpdate = false; mesh.frustumCulled = false;
    e.mesh = mesh; e.tex = tex; e.q = -1; e.bm = null; nd._mk = this.sc.key; nd._mbox = m.box;
  }
  _free(e) { if (!e.mesh) return; e.mesh.geometry.dispose(); [].concat(e.mesh.material).forEach(m => m.dispose()); e.tex.dispose(); this.root.remove(e.mesh); }

  _camera() {
    if (this.freeCam) {
      const c = this.cam, { eye, target } = this.freeCam, d = Math.hypot(eye[0] - target[0], eye[1] - target[1], eye[2] - target[2]);
      c.position.set(...eye); c.lookAt(...target); c.near = Math.max(2, Math.min(40, d * 0.02)); c.far = 120000; c.updateProjectionMatrix(); c.updateMatrixWorld();
      this.view.t = [...target]; this.view.dist = d;
      return eye;
    }
    const v = this.view, a = v.az * D2R;
    const eyeAt = elD => { const el = elD * D2R, h = v.dist * Math.cos(el); return [v.t[0] - Math.sin(a) * h, v.t[1] + v.dist * Math.sin(el), v.t[2] + Math.cos(a) * h]; };
    // nie unter das Gelände: Kamera notfalls steiler stellen
    let eye = eyeAt(v.el);
    for (let i = 0; i < 20; i++) { const g = this.w.height(this.lat - eye[2] / M_LAT, this.lon + eye[0] / this.mLon); if (g == null || eye[1] > g * this.ex + 60 || v.el >= 88) break; v.el = Math.min(88, v.el + 3); eye = eyeAt(v.el); }
    const c = this.cam; c.position.set(...eye); c.lookAt(v.t[0], v.t[1], v.t[2]);
    c.near = Math.max(4, v.dist * 0.02); c.far = 120000; c.updateProjectionMatrix(); c.updateMatrixWorld();
    return eye;
  }
  /**
   * Vorlauf für eine bekannte Kamerafahrt (Flugfilm): alle Kacheln laden und als Netze bauen, die die Bilder cams
   * ([{ eye, target }]) in voller Schärfe brauchen, damit beim Abspielen nichts unscharf nachlädt. Die Auswahl steigt
   * je Durchgang eine Stufe tiefer, bis nichts mehr fehlt oder timeout (ms) abgelaufen ist. Danach bleiben die Kacheln
   * im Speicher (cap wird angehoben). onProgress(k 0..1). Ergebnis: Anzahl Kacheln.
   */
  async warmPath(cams, { timeout = 25000, onProgress = () => {}, bg = false } = {}) {
    // bg: Vorlauf während der Film läuft. Dann nur wenig Arbeit je Durchgang (höchstens 2 Netze, Häuser/Bäume für ein
    // Bild), sonst stockt das laufende Bild. Die Kamera des Films wird nach jedem Durchgang zurückgesetzt.
    if (!this._inited) await this.ready;
    const keep = this.freeCam, t0 = performance.now(), AW = this.AW, capKeep = this.cap;
    this.cap = this.capMax;                     // während des Vorlaufs nichts wegräumen, aber nie über die Speichergrenze
    let full = false;
    let pass = 0;
    for (;;) {
      let miss = 0;
      const cur = this.freeCam;                 // laufende Filmkamera (ändert sich zwischen den Durchgängen)
      for (const cm of cams) {
        this.freeCam = cm;
        const eye = this._camera(), c = this.cam;
        const mvp = Float32Array.from(new THREE.Matrix4().multiplyMatrices(c.projectionMatrix, c.matrixWorldInverse).elements);
        const k = this.renderer.domElement.height / (2 * Math.tan(c.fov * D2R / 2));
        AW.select(this.w, this.sc, { eye, mvp, k }, { tau: this.tau, ready: nd => { const r = this._ready(nd); if (!r) miss++; return r; } });
      }
      if (bg) { this.freeCam = cur; this._camera(); }
      let nb = 0;
      for (const [key, e] of this.tiles) { if (!e.bm || e.mesh) continue; if (bg && nb++ >= 2) break; const nd = this._node(key); if (nd) this._build(e, nd); else { e.bm.close?.(); this.tiles.delete(key); } }
      for (const e of this.tiles.values()) e.used = this.frame;
      const busy = this.w.loading || this.w.queue.size, waitBm = [...this.tiles.values()].some(e => !e.mesh);
      pass++;
      const open = miss + this.w.queue.size + this.w.loading, done = [...this.tiles.values()].filter(e => e.mesh).length;
      onProgress(Math.max(0, Math.min(0.9, done / Math.max(1, done + open))));
      if (this.tiles.size >= this.capMax) { full = true; break; }   // Speicher voll: Rest lädt beim Abspielen
      if (!busy && !waitBm && !miss) break;
      if (this._dead || performance.now() - t0 > timeout) break;
      await new Promise(r => setTimeout(r, bg ? 60 : busy || waitBm ? 40 : 0));
    }
    // Häuser und Bäume für dieselben Bilder (je Aufruf baut _extras nur wenige, darum mehrere Durchgänge)
    let ci = 0;
    for (; !full;) {
      let busy = false;
      const cur = this.freeCam;
      for (const cm of bg ? [cams[ci++ % cams.length]] : cams) {
        this.freeCam = cm;
        const eye = this._camera(), c = this.cam;
        const mvp = Float32Array.from(new THREE.Matrix4().multiplyMatrices(c.projectionMatrix, c.matrixWorldInverse).elements);
        const k = this.renderer.domElement.height / (2 * Math.tan(c.fov * D2R / 2));
        const list = AW.select(this.w, this.sc, { eye, mvp, k }, { tau: this.tau, ready: nd => this._ready(nd) });
        this._extras(list, eye);
        if (this.extrasBusy) busy = true;
      }
      if (bg) { this.freeCam = cur; this._camera(); if (ci < cams.length) busy = true; }
      if (!busy || this._dead || performance.now() - t0 > timeout) break;
      await new Promise(r => setTimeout(r, bg ? 60 : 30));
    }
    this.keepExtras = !this.phone;              // bis zum Ende der Fahrt nichts davon wegräumen (auf dem iPhone zu viel Speicher)
    if (!bg) this.freeCam = keep;
    this.cap = Math.min(this.capMax, Math.max(capKeep, this.tiles.size + 80));
    this.warmFull = full;
    this.dirty = true;
    return this.tiles.size;
  }
  /** Ein Bild: Kacheln wählen, fertige hochladen, zeichnen. Gibt true zurück, wenn noch etwas lädt. */
  async render() {
    if (!this._inited || this._dead) return !this._dead;   // Grafik noch nicht bereit: später nochmals
    this.frame++;
    const eye = this._camera(), c = this.cam, AW = this.AW;
    if (this._envDirty && this.pmrem) this._env();
    // fertig entpackte Luftbilder zu Netzen (höchstens 12 je Bild)
    let up = 0;
    for (const [k, e] of this.tiles) { if (!e.bm || e.mesh) continue; if (up++ >= (this.buildPerFrame || (this.cap < 400 ? 3 : 6))) break; const nd = this._node(k); if (nd) this._build(e, nd); else { e.bm.close?.(); this.tiles.delete(k); } }
    const mvp = new THREE.Matrix4().multiplyMatrices(c.projectionMatrix, c.matrixWorldInverse).elements;
    const k = this.renderer.domElement.height / (2 * Math.tan(c.fov * D2R / 2));
    const list = AW.select(this.w, this.sc, { eye, mvp: Float32Array.from(mvp), k }, { tau: this.tau, ready: nd => this._ready(nd) });
    const on = new Set();
    for (const { nd, q } of list) {
      const e = this.tiles.get(nd.k); if (!e || !e.mesh) continue;
      on.add(e); e.used = this.frame;
      if (e.q !== q) {
        const g = e.mesh.geometry; g.clearGroups();
        if (q === 15) g.addGroup(0, this.ix.I.length, 0); else for (let i = 0; i < 4; i++) if (q & (1 << i)) { const r = this.ix.ranges[i]; g.addGroup(r[0], r[1], 0); }
        e.mesh.material = Array.isArray(e.mesh.material) ? e.mesh.material : [e.mesh.material];
        e.q = q;
      }
      if (!e.mesh.parent) this.root.add(e.mesh);
    }
    for (const e of this.tiles.values()) if (e.mesh && e.mesh.parent && !on.has(e)) this.root.remove(e.mesh);
    // Grafikspeicher: lange Unbenutztes weg
    if (this.tiles.size > this.cap) {
      const old = [...this.tiles].filter(([, e]) => this.frame - e.used > 30).sort((a, b) => a[1].used - b[1].used);
      for (let i = 0; i < old.length && this.tiles.size > this.cap * 0.85; i++) { this._free(old[i][1]); this.tiles.delete(old[i][0]); }
    }
    this.tilesOn = on.size;
    this._extras(list, eye);
    this._vek();
    const now = performance.now(); this._adapt(now); this._dt = this._t0 ? Math.min(0.1, (now - this._t0) / 1000) : 0; this.time = (this.time || 0) + this._dt; this._t0 = now;
    this.moving = this._cabins(eye);
    if (this._ovFade) { const u = Math.min(1, (now - this._ovFade.t0) / this._ovFade.ms); this.U.ovMix.value = u; if (u >= 1) this._ovFade = null; else this.moving = true; this.dirty = true; }
    if (this.onFrame && this.onFrame(this._dt || 0)) { this.moving = true; this.dirty = true; }
    if (this._cloudFrame()) this.moving = true;
    this._names(eye);
    // Schatten folgt dem Blickziel
    const t = this.view.t, R = Math.min(9000, Math.max(1500, this.view.dist * 1.4)), sd = this.sunDir;
    const sh = this.sun.shadow.camera; sh.left = -R; sh.right = R; sh.top = R; sh.bottom = -R; sh.updateProjectionMatrix();
    this.sun.target.position.set(t[0], t[1], t[2]); this.sun.position.set(t[0] + sd.x * 20000, t[1] + sd.y * 20000, t[2] + sd.z * 20000);
    this.sun.target.updateMatrixWorld(); this.sun.updateMatrixWorld();
    this.hazeNear.value = Math.max(800, this.view.dist * 0.6); this.hazeFar.value = Math.max(60000, this.view.dist * 2.6);
    let sig = up + ':' + this.root.children.length + ':' + (this.exGroup?.children.length || 0) + ':' + this.scene.children.length + ':' + this.extrasBusy;
    for (const e of on) sig += ',' + e.mesh.id + '.' + e.q;
    this._draw(c, sig);
    return !!(this.extrasBusy || this.w.loading || this.w.queue.size || [...this.tiles.values()].some(e => e.bm && !e.mesh) || [...this.tiles.values()].some(e => !e.mesh));
  }
  /**
   * Zeichnen. Mit o.cache (Scene3): die ruhende Landschaft (Gelände, Häuser, Bäume, Himmel, Schatten) wird nur neu gerechnet,
   * wenn sich Kamera, Licht oder Kacheln ändern; sonst wird das gespeicherte Bild samt Tiefe hingelegt und nur, was sich bewegt
   * (Wind, Kabinen, Wolken: Ebene 1), darüber gezeichnet. Das macht Wind und Kabinen auf dem Handy flüssig.
   */
  _draw(c, stat) {
    const r = this.renderer;
    if (!this.o.cache || !r.backend?.isWebGLBackend) {
      c.layers.enableAll(); this.sun.shadow.needsUpdate = true; r.render(this.scene, c); c.layers.set(0); return;
    }
    const sz = r.getDrawingBufferSize(this._sz ||= new THREE.Vector2());
    if (!this._bg || this._bg.width !== sz.x || this._bg.height !== sz.y) {
      this._bg?.dispose();
      const dt = new THREE.DepthTexture(sz.x, sz.y); dt.type = THREE.FloatType;
      this._bg = new THREE.RenderTarget(sz.x, sz.y, { type: THREE.HalfFloatType, samples: 4, depthTexture: dt });
      if (!this._quad) {
        const qm = new THREE.MeshBasicNodeMaterial(); qm.fog = false;
        this._bgT = texture(this._bg.texture); this._bgD = texture(dt);
        qm.colorNode = this._bgT.rgb; qm.depthNode = this._bgD.x; qm.depthTest = false; qm.depthWrite = true;
        this._quad = new THREE.QuadMesh(qm);
      } else { this._bgT.value = this._bg.texture; this._bgD.value = dt; }
      this.dirty = true;
    }
    const e = c.matrixWorld.elements, pj = c.projectionMatrix.elements;
    let sig = stat + '|' + pj[0].toFixed(5) + ',' + pj[5].toFixed(5) + ',' + pj[10].toFixed(6);
    for (let i = 0; i < 16; i++) sig += ',' + e[i].toFixed(2);
    if (this.dirty || sig !== this._sig) {
      this._sig = sig; this.dirty = false; this.bgFrames = (this.bgFrames || 0) + 1;
      c.layers.set(0); this.sun.shadow.needsUpdate = true;
      r.setRenderTarget(this._bg); r.render(this.scene, c); r.setRenderTarget(null);
    }
    this._quad.render(r);
    let dyn = false; this.scene.traverseVisible(o => { if (!dyn && o.layers.mask === 2 && (o.geometry || o.isSprite)) dyn = true; });
    if (dyn) { c.layers.set(1); const ac = r.autoClear; r.autoClear = false; r.render(this.scene, c); r.autoClear = ac; }
    c.layers.set(0);
  }
  /* ---- Häuser (swissBUILDINGS3D, Stufe 9) und Bäume (Stufe 10) in der Nähe der Kamera */
  _extras(list, eye) {
    const AW = this.AW, w = this.w, sc = this.sc, phone = this.cap < 400;
    const hD = this.o.houseDist || (phone ? 3500 : 6000), tD = this.o.treeDist || (phone ? 1800 : 3200);
    const X = this.exMap ||= new Map(), G = this.exGroup ||= (() => { const g = new THREE.Group(); this.scene.add(g); return g; })();
    const centre = nd => { if (nd._ck !== sc.key) { const A = AW.affine(nd, sc); nd._ck = sc.key; nd._c = [A.x0 + (A.xe + A.xn) * nd.s / 2, A.z0 + (A.ze + A.zn) * nd.s / 2]; } return nd._c; };
    const want = new Map();
    for (const { nd } of list) {
      if (nd.z < 9) continue;
      let a = nd; while (a.z > 9) a = a.p;
      if ((a.flags & 1) && !want.has('b' + a.k)) { const c = centre(a); if (Math.hypot(c[0] - eye[0], c[1] - eye[2]) < hD + 200) want.set('b' + a.k, [a, 'b']); }
      if (nd.z >= 10) { let t = nd; while (t.z > 10) t = t.p; if ((t.flags & 2) && !want.has('t' + t.k)) { const c = centre(t); if (Math.hypot(c[0] - eye[0], c[1] - eye[2]) < tD + 120) want.set('t' + t.k, [t, 't']); } }
    }
    let built = 0;
    for (const [k, [nd, kind]] of want) {
      let e = X.get(k);
      if (e?.obj) { e.used = this.frame; if (!e.obj.parent) G.add(e.obj); continue; }
      const data = w.extra(nd, kind);
      if (!data || built >= 3) continue;
      built++;
      e = { used: this.frame, obj: kind === 'b' ? this._houses(nd, data) : this._trees(nd, data, phone) };
      X.set(k, e); G.add(e.obj);
    }
    for (const [k, e] of X) {
      if (!want.has(k) && e.obj.parent) G.remove(e.obj);
      if (!this.keepExtras && this.frame - e.used > 120) { e.obj.traverse(o => { if (o.geometry && o.geometry !== this._treeGeo?.L && o.geometry !== this._treeGeo?.N) o.geometry.dispose(); }); X.delete(k); }
    }
    this.extrasBusy = built > 0 || w.xload > 0;
  }
  /* ---- Seilbahnen und Stromleitungen (swissTLM3D): durchhängende Seile, Masten */
  _vek() {
    if (this._vekDone) return;
    const L = this.w.vektor('linien'); if (!L) return;
    this._vekDone = true;
    const AW = this.AW, R = 16000, geo = q => AW.toWGS(L.e0 + q[0], L.n0 + q[1]);
    const near = q => { const [la, lo] = geo(q); return Math.abs((lo - this.lon) * this.mLon) < R && Math.abs((la - this.lat) * M_LAT) < R; };
    const seg = { rope: [], mast: [] };
    const rope = (pp, h, sagK) => {
      const G = pp.map(geo); let prev = null; const pts = [];
      for (let i = 0; i < pp.length - 1; i++) {
        const a = G[i], b = G[i + 1], ha = pp[i][2] + (i === 0 ? h * 0.55 : h), hb = pp[i + 1][2] + (i + 1 === pp.length - 1 ? h * 0.55 : h);
        const span = Math.hypot(pp[i + 1][0] - pp[i][0], pp[i + 1][1] - pp[i][1]), n = Math.min(24, Math.max(1, Math.round(span / 40)));
        for (let k = i ? 1 : 0; k <= n; k++) {
          const t = k / n, la = a[0] + (b[0] - a[0]) * t, lo = a[1] + (b[1] - a[1]) * t, gr = this.w.height(la, lo);
          let alt = ha + (hb - ha) * t - sagK * span * 4 * t * (1 - t); if (gr != null) alt = Math.max(alt, gr + 2.5);
          const p = this.toLocal(la, lo, alt); if (prev) seg.rope.push(...prev, ...p); prev = p; pts.push(p);
        }
      }
      return pts;
    };
    const lifts = this.lifts = [];
    const mast = (q, h) => { const [la, lo] = geo(q); seg.mast.push(...this.toLocal(la, lo, q[2] - 1), ...this.toLocal(la, lo, q[2] + h + 1)); };
    for (const b of L.bahn) {
      if (!b.p.length || !b.p.some(near)) continue;
      const P = rope(b.p, b.h, b.a === 'K' ? 0.01 : 0.035);
      if (!b.x && 'LGS'.includes(b.a)) {
        const cum = [0]; for (let i = 1; i < P.length; i++) cum.push(cum[i - 1] + Math.hypot(P[i][0] - P[i - 1][0], P[i][1] - P[i - 1][1], P[i][2] - P[i - 1][2]));
        if (cum[cum.length - 1] > 60) lifts.push({ a: b.a, P, cum, len: cum[cum.length - 1], ph: (b.p[0][0] * 7.3) % 1 });
      }
      for (let i = 1, last = b.p[0]; i < b.p.length - 1; i++) { if (Math.hypot(b.p[i][0] - last[0], b.p[i][1] - last[1]) < 40) continue; last = b.p[i]; mast(b.p[i], b.h); }
    }
    for (const st of L.strom) {
      if (!st.p.some(near)) continue;
      rope(st.p, st.h, 0.03);
      for (let i = 0, last = null; i < st.p.length; i++) {
        const q = st.p[i], a = st.p[i - 1], c = st.p[i + 1];
        const bend = a && c ? Math.abs(Math.atan2(c[1] - q[1], c[0] - q[0]) - Math.atan2(q[1] - a[1], q[0] - a[0])) % (2 * Math.PI) : 1;
        if (last && Math.hypot(q[0] - last[0], q[1] - last[1]) < (bend > 0.05 && bend < 6.23 ? 40 : 110)) continue;
        last = q; mast(q, st.h);
      }
    }
    for (const [k, col] of [['rope', 0x26292d], ['mast', 0x6a6f75]]) {
      if (!seg[k].length) continue;
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(seg[k], 3));
      const ls = new THREE.LineSegments(g, new THREE.LineBasicNodeMaterial({ color: col, transparent: true, opacity: 0.85 })); ls.frustumCulled = false; this.scene.add(ls);
    }
  }
  /* ---- Fahrende Kabinen: Pendelbahnen (rot, mit Halt), Gondeln (hell) und Sessel (dunkel) im Umlauf */
  _cabins(eye) {
    const L0 = this.lifts, o3 = this.o; if (!L0 || !L0.length || this.o.lifts === false) return false;
    if (!this._cab) {
      const g = new THREE.BoxGeometry(1, 1, 1); g.translate(0, -0.5, 0);
      const im = this._cab = new THREE.InstancedMesh(g, new THREE.MeshStandardNodeMaterial({ roughness: 0.5, metalness: 0.1 }), 3000);
      im.castShadow = !o3.cache; im.frustumCulled = false; im.count = 0; im.layers.set(1); this.scene.add(im);
    }
    const im = this._cab, t = this.time, M = new THREE.Matrix4(), Q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), C = new THREE.Color(), vis = 5500;
    let n = 0;
    const at = (L, s) => {
      s = Math.min(L.len, Math.max(0, s)); let lo = 0, hi = L.cum.length - 1;
      while (hi - lo > 1) { const m = (lo + hi) >> 1; if (L.cum[m] <= s) lo = m; else hi = m; }
      const a = L.P[lo], b = L.P[hi], f = (s - L.cum[lo]) / Math.max(1e-6, L.cum[hi] - L.cum[lo]);
      return { p: [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f], dx: b[0] - a[0], dz: b[2] - a[2] };
    };
    const put = (q, k, sz, hang, col) => {
      if (n >= 3000) return;
      const l = Math.hypot(q.dx, q.dz) || 1, ox = -q.dz / l * k, oz = q.dx / l * k;
      Q.setFromAxisAngle(up, Math.atan2(q.dx, q.dz));
      M.compose(new THREE.Vector3(q.p[0] + ox, q.p[1] - hang, q.p[2] + oz), Q, new THREE.Vector3(sz[0] * 2, sz[1], sz[2] * 2));
      im.setMatrixAt(n, M); im.setColorAt(n, C.setRGB(...col)); n++;
    };
    for (const L of L0) {
      const m = L.P[L.P.length >> 1];
      if (Math.hypot(m[0] - eye[0], m[2] - eye[2]) > vis + L.len / 2) continue;
      if (L.a === 'L') {
        const T = L.len / 8, per = 2 * T + 80, x = (t + L.ph * per) % per, u = x < T ? x / T : x < T + 40 ? 1 : x < 2 * T + 40 ? 1 - (x - T - 40) / T : 0, e = u * u * (3 - 2 * u);
        put(at(L, e * L.len), 4.5, [1.6, 3, 3.4], 5.5, [0.78, 0.17, 0.15]); put(at(L, (1 - e) * L.len), -4.5, [1.6, 3, 3.4], 5.5, [0.78, 0.17, 0.15]);
      } else {
        const G = L.a === 'G', gap = G ? 70 : 28, v = G ? 5 : 2.3, sz = G ? [1.1, 2.2, 1.2] : [1.0, 0.5, 0.35], col = G ? [0.86, 0.86, 0.84] : [0.22, 0.24, 0.27], hang = G ? 3 : 2.2;
        for (let s = (t * v + L.ph * gap) % gap; s < L.len; s += gap) { put(at(L, s), 2.6, sz, hang, col); put(at(L, L.len - s), -2.6, sz, hang, col); }
      }
    }
    im.count = n; im.instanceMatrix.needsUpdate = true; if (im.instanceColor) im.instanceColor.needsUpdate = true;
    return n > 0;
  }
  /* ---- Namen (swissNAMES3D): Gipfel mit Höhe, Orte, Seen; Wichtiges zuerst, nichts überlappt, Verdecktes fehlt */
  _names(eye) {
    const D = this.w.vektor('namen'); if (!D) return;
    if (!this.nm) { const d = this.nm = document.createElement('div'); d.className = 'v3d-names'; d.style.cssText = 'position:absolute;inset:0;pointer-events:none;overflow:hidden'; this.host.style.position ||= 'relative'; this.host.appendChild(d); }
    if (!this._nmL) {
      const AW = this.AW; this._nmL = [];
      for (const [k, name, wt, de, dn, z] of D.namen) {
        const [la, lo] = AW.toWGS(D.e0 + de, D.n0 + dn), p = this.toLocal(la, lo, z);
        if (Math.abs(p[0]) > 30000 || Math.abs(p[2]) > 30000) continue;
        this._nmL.push({ k, name, wt, z, p, el: null });
      }
      this._nmL.sort((a, b) => b.wt - a.wt);
    }
    const key = eye.map(v => Math.round(v)).join() + this.renderer.domElement.width;
    if (key === this._nmKey) return; this._nmKey = key;
    const W = this.host.clientWidth, H = this.host.clientHeight, v = new THREE.Vector3(), boxes = [], maxD = Math.max(9000, this.view.dist * 5);
    let shown = 0;
    for (const L of this._nmL) {
      let vis = false;
      const d = Math.hypot(L.p[0] - eye[0], L.p[1] - eye[1], L.p[2] - eye[2]);
      if (shown < 28 && d < maxD * (L.wt > 2 ? 2 : 1)) {
        v.set(L.p[0], L.p[1] + 8, L.p[2]).project(this.cam);
        if (v.z < 1 && Math.abs(v.x) < 1.05 && Math.abs(v.y) < 1.05 && !this._hidden(eye, L.p)) {
          const x = (v.x + 1) / 2 * W, y = (1 - v.y) / 2 * H, w = 8 + L.name.length * 7, b = [x - w / 2, y - 18, x + w / 2, y + 4];
          if (!boxes.some(o => b[0] < o[2] && b[2] > o[0] && b[1] < o[3] && b[3] > o[1])) {
            boxes.push(b); vis = true; shown++;
            if (!L.el) { L.el = document.createElement('span'); L.el.className = 'v3d-nm on k-' + L.k; L.el.textContent = L.name; if (L.k === 'g') { const i = document.createElement('i'); i.textContent = ' ' + Math.round(L.z); L.el.appendChild(i); } this.nm.appendChild(L.el); }
            L.el.style.transform = `translate(${x.toFixed(1)}px,${y.toFixed(1)}px) translate(-50%,-100%)`;
          }
        }
      }
      if (L.el) L.el.style.display = vis ? '' : 'none';
    }
  }
  /** Liegt Gelände zwischen Auge und Punkt? (12 Proben entlang der Sichtlinie) */
  _hidden(eye, p) {
    for (let i = 1; i < 12; i++) {
      const t = i / 12, x = eye[0] + (p[0] - eye[0]) * t, y = eye[1] + (p[1] - eye[1]) * t, z = eye[2] + (p[2] - eye[2]) * t;
      const lat = this.lat - z / M_LAT, lon = this.lon + x / this.mLon, g = this.w.height(lat, lon);
      if (g != null && g * this.ex > y + 15) return true;
    }
    return false;
  }
  _houseMat() {
    if (this._hm) return this._hm;
    // vertexColors aus: die Farbe je Punkt steckt schon in colorNode (sonst würde sie doppelt multipliziert, Dächer zu dunkel)
    const m = this._hm = new THREE.MeshStandardNodeMaterial({ flatShading: true, roughness: 0.85, side: THREE.DoubleSide });
    // Wände: Verputz unten, in den Bergen oft Holz (Chalet); Dächer in der Farbe aus dem Luftbild
    const wall = smoothstep(0.55, 0.25, normalWorld.y.abs());
    const wood = smoothstep(750, 950, positionWorld.y).mul(0.55).add(0.15);
    const wallCol = mix(vec3(0.86, 0.83, 0.77), vec3(0.52, 0.37, 0.24), wood);
    m.colorNode = mix(attribute('color', 'vec3'), wallCol, wall);
    // Winter: Schnee auf den Dächern, sobald das Dorf über der Schneegrenze liegt
    const U = this.U, roof = smoothstep(0.35, 0.65, normalWorld.y);
    const sn = U.snowOn.mul(smoothstep(U.snowLine.sub(350), U.snowLine.add(50), positionWorld.y.div(this.ex))).mul(roof);
    m.colorNode = mix(m.colorNode, vec3(0.9, 0.92, 0.97), sn.mul(0.92));
    return m;
  }
  _houses(nd, B) {
    const V = this.AW.buildHouses(nd, B, this.sc), n = V.length / 6, pos = new Float32Array(n * 3), col = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { pos.set(V.subarray(i * 6, i * 6 + 3), i * 3); col.set(V.subarray(i * 6 + 3, i * 6 + 6), i * 3); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    g.setIndex(new THREE.BufferAttribute(B.idx, 1)); g.computeBoundingSphere();
    const m = new THREE.Mesh(g, this._houseMat()); m.castShadow = true; m.receiveShadow = true; m.matrixAutoUpdate = false;
    return m;
  }
  _treeGeos() {
    if (this._treeGeo) return this._treeGeo;
    // Laubbaum: unregelmässige Krone (Ikosaeder, Punkte zufällig verschoben) auf kurzem Stamm. Nadelbaum: vier schmaler werdende Stufen.
    const hash = (x, y, z) => { const v = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453; return v - Math.floor(v); };
    const crown = new THREE.IcosahedronGeometry(1, 2), P = crown.attributes.position;
    for (let i = 0; i < P.count; i++) {
      const x = P.getX(i), y = P.getY(i), z = P.getZ(i), k = 0.8 + 0.38 * hash(Math.round(x * 50), Math.round(y * 50), Math.round(z * 50));
      P.setXYZ(i, x * 0.5 * k, 0.6 + y * 0.4 * (0.85 + 0.15 * k) * (y < 0 ? 0.75 : 1), z * 0.5 * k);
    }
    crown.computeVertexNormals();
    // Normalen eher nach aussen-oben: weiche, runde Schattierung statt Facetten
    { const N = crown.attributes.normal, P2 = crown.attributes.position, v = new THREE.Vector3();
      for (let i = 0; i < N.count; i++) { v.set(P2.getX(i), (P2.getY(i) - 0.55) * 1.2, P2.getZ(i)).normalize(); N.setXYZ(i, N.getX(i) * 0.4 + v.x * 0.6, N.getY(i) * 0.4 + v.y * 0.6, N.getZ(i) * 0.4 + v.z * 0.6); } }
    const trunkL = new THREE.CylinderGeometry(0.035, 0.05, 0.3, 5, 1, true).translate(0, 0.15, 0);
    const parts = [];
    for (const [y0, y1, r] of [[0.08, 0.42, 0.5], [0.3, 0.62, 0.4], [0.5, 0.82, 0.29], [0.7, 1, 0.17]]) parts.push(new THREE.ConeGeometry(r, y1 - y0, 8, 1, false).translate(0, (y0 + y1) / 2, 0));
    const trunkN = new THREE.CylinderGeometry(0.03, 0.04, 0.12, 5, 1, true).translate(0, 0.06, 0);
    const merge = (list, trunk) => {
      // Stamm (dunkelbraun) und Krone in eine Form; Farbe je Punkt: Stamm 0, Krone 1 (unten dunkler, oben heller)
      const geos = [trunk, ...list].map(g => g.index ? g.toNonIndexed() : g), n = geos.reduce((a, g) => a + g.attributes.position.count, 0);
      const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3), kind = new Float32Array(n); let o = 0;
      geos.forEach((g, gi) => { const c = g.attributes.position.count; pos.set(g.attributes.position.array, o * 3); nor.set(g.attributes.normal.array, o * 3); kind.fill(gi ? 1 : 0, o, o + c); o += c; });
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.BufferAttribute(nor, 3)); g.setAttribute('krone', new THREE.BufferAttribute(kind, 1));
      return g;
    };
    const mat = new THREE.MeshStandardNodeMaterial({ roughness: 1 });
    const kr = attribute('krone', 'float'), yl = positionLocal.y;
    // Licht dringt kaum in die Krone: unten und innen dunkel, oben etwas heller
    // (die Farbe je Baum multipliziert Three.js selbst dazu)
    const clump = this._noiseN.sample(positionLocal.xz.mul(1.7).add(positionLocal.y.mul(2.3))).r.mul(0.35).add(0.8);   // Laubbüschel
    mat.colorNode = mix(vec3(0.55, 0.42, 0.3), vec3(mix(float(0.38), float(1.0), smoothstep(0.15, 1.0, yl)).mul(clump)), kr);
    return (this._treeGeo = { L: merge([crown], trunkL), N: merge(parts, trunkN), mat });
  }
  _trees(nd, T, phone) {
    const AW = this.AW, w = this.w, TG = this._treeGeos();
    const D = AW.buildTrees(nd, T, this.sc, (e, n) => w.leaf(e, n)?.at(e, n)), grp = new THREE.Group(), M = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), c = new THREE.Color();
    for (const kind of ['L', 'N']) {
      const A = D[kind], n = A.length / 9; if (!n) continue;
      const im = new THREE.InstancedMesh(TG[kind], TG.mat, n);
      for (let i = 0; i < n; i++) {
        const o = i * 9, x = A[o], y = A[o + 1], z = A[o + 2], h = A[o + 3], r = A[o + 4], rnd = Math.abs(Math.sin(x * 12.9898 + z * 78.233) * 43758.55) % 1;
        const wd = 2 * r * (kind === 'N' ? 0.95 : 1.3) * (0.85 + 0.3 * rnd);
        q.setFromAxisAngle(up, rnd * 6.283); M.compose(new THREE.Vector3(x, y, z), q, new THREE.Vector3(wd, h, wd));
        im.setMatrixAt(i, M);
        c.setRGB(A[o + 6], A[o + 7], A[o + 8], THREE.SRGBColorSpace);
        // Farbe aus den Daten, aber kräftiger Waldgrün (das Luftbild ist oft grau-blau verwaschen)
        if (kind === 'N') c.lerp(FOREST_N, 0.6); else c.lerp(FOREST_L, 0.5);
        c.multiplyScalar(0.8 + 0.4 * rnd); im.setColorAt(i, c);
      }
      im.castShadow = !phone; im.receiveShadow = true; im.computeBoundingSphere(); grp.add(im);
    }
    return grp;
  }
  _node(k) {
    // Schlüssel z/x/y zurück zum Knoten im Baum
    const [z, x, y] = k.split('/').map(Number); let nd = this.w.root;
    for (let l = 1; l <= z; l++) { const s = z - l, i = ((x >> s) & 1) | (((y >> s) & 1) << 1); if (!nd.kids || !nd.kids[i]) return null; nd = nd.kids[i]; }
    return nd.st === 2 ? nd : null;
  }
  destroy() { this._dead = true; this.nm?.remove(); this._off?.(); removeEventListener('resize', this._resize); for (const e of this.tiles.values()) this._free(e); this.renderer.dispose(); this.renderer.domElement.remove(); }
}
