// 3D-Ansicht auf Three.js (Welt3): dieselbe Schnittstelle wie AFC3D.Scene aus view3d.js, damit app.js sie ohne Umbau
// verwenden kann, wo WebGPU (oder WebGL2) da ist und die echte Welt das Gebiet abdeckt. Was hier fehlt, macht nichts kaputt.
import * as THREE from './vendor/three/three.webgpu.js';
import { attribute, vec3, float } from './vendor/three/three.tsl.js';
import { Welt3 } from './welt3.js';
import { Line2 } from './vendor/three/addons/gpu/Line2.js';
import { LineGeometry } from './vendor/three/addons/gpu/LineGeometry.js';

const D2R = Math.PI / 180, M_LAT = 111320, clamp = (v, a, b) => Math.max(a, Math.min(b, v));
function rgba(c) {
  if (Array.isArray(c)) return [c[0], c[1], c[2], c[3] ?? 1];
  if (typeof c !== 'string') return [1, 1, 1, 1];
  const m = /^#?([0-9a-f]{6})([0-9a-f]{2})?$/i.exec(c.trim());
  if (m) { const n = parseInt(m[1], 16); return [(n >> 16 & 255) / 255, (n >> 8 & 255) / 255, (n & 255) / 255, m[2] ? parseInt(m[2], 16) / 255 : 1]; }
  const r = /rgba?\(([^)]+)\)/.exec(c); if (r) { const p = r[1].split(',').map(Number); return [p[0] / 255, p[1] / 255, p[2] / 255, p[3] ?? 1]; }
  return [1, 1, 1, 1];
}
/** Grobe Höhe aus dem Geländeraster der App (bilinear), solange die feinen Kacheln fehlen. */
function gridSampler(g) {
  if (!g || !g.elev) return () => 0;
  return (la, lo) => {
    const x = clamp((lo - g.lo0) / g.dlo, 0, g.nx - 1.001), y = clamp((la - g.la0) / g.dla, 0, g.ny - 1.001), i = x | 0, j = y | 0, tx = x - i, ty = y - j, k = j * g.nx + i, E = g.elev;
    return (E[k] * (1 - tx) + E[k + 1] * tx) * (1 - ty) + (E[k + g.nx] * (1 - tx) + E[k + g.nx + 1] * tx) * ty;
  };
}

export class Scene3 {
  constructor(host, grid, o = {}) {
    this.host = host; this.g = grid; this.o = o; this.ex = o.ex || 1.15;
    this._coarse = gridSampler(grid);
    this.cam = { t: [0, 0, 0], az: 0, el: 32, dist: 6000 };
    this.sun = { az: 180, elev: 45 };
    this.lines = new Map(); this.tris = new Map(); this.streaks = new Map(); this.markers = []; this.objs = new Map();
    this.glow = 0; this.time = 0; this.pov = null; this._vel = [0, 0]; this._pvel = [0, 0]; this.orbit = 0;
    this.lab = document.createElement('div'); this.lab.className = 'v3d-labels'; host.appendChild(this.lab);
    if (host && typeof ResizeObserver !== 'undefined') { this._ro = new ResizeObserver(() => { this.W?.resize(); this.invalidate(); }); this._ro.observe(host); }
  }
  /** Ist die echte Welt sichtbar? (hier immer, sobald die groben Kacheln da sind) */
  get welt() { return !!this._ok; }
  get canvas() { return this.W?.renderer.domElement || null; }
  get w() { return this.host.clientWidth; }
  get h() { return this.host.clientHeight; }

  setArea({ lat, lon, radius }) {
    const keep = this.W && Math.abs(this.c.lat - lat) < 1e-6 && Math.abs(this.c.lon - lon) < 1e-6;
    this.R = radius; this.c = { lat, lon }; this.mLon = M_LAT * Math.cos(lat * D2R);
    if (!keep) {
      this.W?.destroy();
      const W = this.W = new Welt3(this.host, { lat, lon, ex: this.ex, webgl: this.o.webgl, fov: this.o.fov || 38, dbg: this.o.dbg });
      W.setGrid(this.g); if (this._snow) W.setSnow(this._snow.data, this._snow.month); if (this._ov) W.setOverlay(this._ov, 0, this.ovA ?? 1);
      W.renderer.domElement.className = 'v3d-c'; W.renderer.domElement.tabIndex = 0;
      this.host.insertBefore(W.renderer.domElement, this.host.firstChild);
      this._ok = false;
      W.ready.then(ok => { if (this.W !== W) return; this._ok = ok; this.cam.t[1] = this.ground(lat, lon) * this.ex; this.onWelt?.(ok); this._rebuild(); this.invalidate(); });
      if (this.o.interactive !== false) this._controls(W.renderer.domElement);
      this._applySun();
    }
    this.cam.t = [0, this.ground(lat, lon) * this.ex, 0];
    this._rebuild(); this.invalidate();
  }
  ground(lat, lon) { return this.W?.w.height(lat, lon) ?? this._coarse(lat, lon); }
  /** Höhe (m, nicht überhöht) an Szenen-x/z, wie view3d._meshH (für den Wind aus motion.js). */
  _meshH(x, z) { const g = this.toGeo(x, z); return this.ground(g[0], g[1]); }
  toLocal(lat, lon, h = 0) { return [(lon - this.c.lon) * this.mLon, h * this.ex, -(lat - this.c.lat) * M_LAT]; }
  toGeo(x, z) { return [this.c.lat - z / M_LAT, this.c.lon + x / this.mLon]; }

  /* ---- Licht und Wetter */
  setSun(s) { this.sun = { ...s }; this._applySun(); this.invalidate(); }
  _applySun() { if (this.W && this.sun) this.W.setSunDeg(this.sun.elev, this.sun.az); }
  setClouds(c, ms) {
    this._clouds = c; if (!this.W) return;
    if (!c) return this.W.setClouds(null);
    const avg = v => { if (v == null) return null; if (typeof v === 'number') return v; const a = v.v || v; let s = 0, n = 0; for (const x of a) if (Number.isFinite(x)) { s += x; n++; } return n ? s / n : null; };
    let cov = avg(c.cover); if (cov != null && c.cover?.v) cov /= 100;
    const base = avg(c.base) ?? 2500, thick = avg(c.thick) ?? 1400;
    this.W.setClouds(cov > 0.02 ? { cover: clamp(cov, 0, 1), base, top: base + Math.max(300, thick), wind: c.wind || [0, 0] } : null);
    this.invalidate();
  }
  setSnow(data, month) { this._snow = { data, month }; this.W?.setSnow(data, month); this.invalidate(); }
  setDrape() { return Promise.resolve(true); }
  setOverlay(canvas, ms = 450) { this._ov = canvas || null; this.W?.setOverlay(canvas, ms, this.ovA ?? 1); this.invalidate(); }
  get draped() { return true; }
  get clouds() { return this._clouds || null; }

  /* ---- Linien, Flächen, Säulen, Leuchtstreifen */
  _group(key) { this._drop(key); const g = new THREE.Group(); this.objs.set(key, g); this.W?.scene.add(g); return g; }
  get scene() { return this.W?.scene; }
  setLines(key, lines, o = {}) {
    if (!lines || !lines.length) { this.lines.delete(key); this._drop('L:' + key); return this.invalidate(); }
    this.lines.set(key, { lines, o }); if (this.W) this._buildLines(key); this.invalidate();
  }
  _drop(k) { const g = this.objs.get(k); if (!g) return; g.parent?.remove(g); g.traverse(x => { x.geometry?.dispose(); x.material?.dispose?.(); }); this.objs.delete(k); }
  _buildLines(key) {
    const { lines, o } = this.lines.get(key), g = this._group('L:' + key);
    for (const l of lines) {
      if (!l.pts || l.pts.length < 2) continue;
      const P = [], C = [];
      l.pts.forEach((p, i) => { const q = this.toLocal(p[0], p[1], p[2] == null ? this.ground(p[0], p[1]) + (l.agl ?? 6) : p[2]); P.push(...q); const c = rgba(l.colors ? l.colors[i] : l.color || '#ffffff'); C.push(c[0], c[1], c[2]); });
      const geo = new LineGeometry(); geo.setPositions(P); if (l.colors) geo.setColors(C);
      const c = rgba(l.color || '#ffffff');
      const m = new THREE.Line2NodeMaterial({ color: l.colors ? 0xffffff : new THREE.Color(c[0], c[1], c[2]), linewidth: (l.width || 3), worldUnits: false, transparent: true, opacity: (o.alpha ?? 1) * c[3], vertexColors: !!l.colors, dashed: !!o.dash, depthTest: !o.xray, depthWrite: false });
      if (o.dash) { m.dashSize = o.dash; m.gapSize = o.dash * 0.7; }
      const line = new Line2(geo, m); if (o.dash) line.computeLineDistances(); line.renderOrder = 5; line.frustumCulled = false; g.add(line);
    }
  }
  setTris(key, verts, o = {}) {
    if (!verts || !verts.length) { this.tris.delete(key); this._drop('T:' + key); return this.invalidate(); }
    this.tris.set(key, { verts, o }); if (this.W) this._buildTris(key); this.invalidate();
  }
  _buildTris(key) {
    const { verts, o } = this.tris.get(key), g = this._group('T:' + key), n = verts.length / 7, P = new Float32Array(n * 3), C = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) { P[i * 3] = verts[i * 7]; P[i * 3 + 1] = verts[i * 7 + 1]; P[i * 3 + 2] = verts[i * 7 + 2]; C.set([verts[i * 7 + 3], verts[i * 7 + 4], verts[i * 7 + 5], verts[i * 7 + 6] * (o.alpha ?? 1)], i * 4); }
    const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.BufferAttribute(P, 3)); geo.setAttribute('color', new THREE.BufferAttribute(C, 4));
    const m = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide });
    const col = attribute('color', 'vec4'); m.colorNode = col.rgb; m.opacityNode = col.a; m.fog = false;
    const mesh = new THREE.Mesh(geo, m); mesh.renderOrder = 4; mesh.frustumCulled = false; g.add(mesh);
  }
  /** Score-Nadeln: dünner Stab vom Boden bis h, Farbe nach Score. */
  setPillars(list, sty = 0) {
    this._pil = list && list.length ? { list, sty } : null;
    if (this.W) this._buildPillars(); this.invalidate();
  }
  _buildPillars() {
    if (!this._pil) return this._drop('P');
    const g = this._group('P');
    for (const it of this._pil.list) {
      const gr = this.ground(it.lat, it.lon), b = this.toLocal(it.lat, it.lon, gr), t = this.toLocal(it.lat, it.lon, gr + it.h);
      const geo = new LineGeometry(); geo.setPositions([...b, ...t]);
      const c = it.color, m = new THREE.Line2NodeMaterial({ color: new THREE.Color(c[0], c[1], c[2]), linewidth: Math.max(2, (it.w || 7) * 0.6), worldUnits: false, transparent: true, opacity: 0.95, depthWrite: false });
      const l = new Line2(geo, m); l.renderOrder = 6; l.frustumCulled = false; g.add(l);
    }
  }
  setStreaks(key, sim) {
    const old = this.streaks.get(key); if (old) { old.obj.parent?.remove(old.obj); old.obj.geometry.dispose(); old.obj.material.dispose(); }
    if (!sim) { this.streaks.delete(key); return this.invalidate(); }
    const max = Math.min(sim.lines ? 200000 : 16000, sim.max), P = new Float32Array(max * 6), C = new Float32Array(max * 8);
    const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.BufferAttribute(P, 3).setUsage(THREE.DynamicDrawUsage)); geo.setAttribute('color', new THREE.BufferAttribute(C, 4).setUsage(THREE.DynamicDrawUsage)); geo.setDrawRange(0, 0);
    const m = new THREE.LineBasicNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
    const col = attribute('color', 'vec4'); m.colorNode = col.rgb.mul(col.a); m.opacityNode = col.a; m.fog = false;
    const obj = new THREE.LineSegments(geo, m); obj.frustumCulled = false; obj.renderOrder = 7; this.W?.scene.add(obj);
    const put = (i, h, t, r, g, b, a, tail) => { if (i >= max) return; P.set(h, i * 6); P.set(t, i * 6 + 3); C.set([r, g, b, a, r, g, b, sim.lines ? (tail ?? a * 0.12) : a * 0.1], i * 8); };
    this.streaks.set(key, { sim, max, put, obj, P, C, fresh: true });
    this.invalidate();
  }
  _stepStreaks(dt) {
    let any = false;
    for (const s of this.streaks.values()) {
      if (!s.obj.parent && this.W) this.W.scene.add(s.obj);
      const n = Math.min(s.max, s.sim.step(s.fresh ? 0 : (this.still ? 0 : dt), s.put) || 0); s.fresh = false;
      s.obj.geometry.setDrawRange(0, n * 2); s.obj.geometry.attributes.position.needsUpdate = true; s.obj.geometry.attributes.color.needsUpdate = true;
      any = any || n > 0;
    }
    return any;
  }
  curtain(pts, color, aTop = 0.26, aBot = 0.03) {
    const c = rgba(color), v = [];
    const P = pts.map(p => [this.toLocal(p[0], p[1], p[2]), this.toLocal(p[0], p[1], Math.min(p[2], this.ground(p[0], p[1])))]);
    for (let i = 0; i < P.length - 1; i++) {
      const [a, a0] = P[i], [b, b0] = P[i + 1];
      v.push(...a, c[0], c[1], c[2], aTop, ...a0, c[0], c[1], c[2], aBot, ...b, c[0], c[1], c[2], aTop, ...b, c[0], c[1], c[2], aTop, ...a0, c[0], c[1], c[2], aBot, ...b0, c[0], c[1], c[2], aBot);
    }
    return v;
  }
  column(lat, lon, base, top, radius, color, a = 0.42) {
    const c = rgba(color), v = [], n = 14, p = this.toLocal(lat, lon, 0), yb = base * this.ex, yt = top * this.ex;
    for (let i = 0; i < n; i++) {
      const t0 = i / n * 2 * Math.PI, t1 = (i + 1) / n * 2 * Math.PI, x0 = p[0] + Math.cos(t0) * radius, z0 = p[2] + Math.sin(t0) * radius, x1 = p[0] + Math.cos(t1) * radius, z1 = p[2] + Math.sin(t1) * radius;
      v.push(x0, yt, z0, c[0], c[1], c[2], a, x0, yb, z0, c[0], c[1], c[2], a * 0.25, x1, yt, z1, c[0], c[1], c[2], a, x1, yt, z1, c[0], c[1], c[2], a, x0, yb, z0, c[0], c[1], c[2], a * 0.25, x1, yb, z1, c[0], c[1], c[2], a * 0.25);
    }
    return v;
  }
  /** Nach neuem Gebiet oder sobald feine Höhen da sind: alles, was am Boden klebt, neu setzen. */
  _rebuild() {
    if (!this.W) return;
    for (const k of this.lines.keys()) this._buildLines(k);
    for (const k of this.tris.keys()) this._buildTris(k);
    this._buildPillars();
    for (const m of this.markers) if (m.alt == null) m.p = this.toLocal(m.lat, m.lon, this.ground(m.lat, m.lon) + (m.agl ?? 0));
    if (this._clouds) this.setClouds(this._clouds);
  }

  /* ---- Beschriftungen */
  setMarkers(list) {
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
  project(p) {
    if (!this.W) return null;
    const v = new THREE.Vector3(p[0], p[1], p[2]).applyMatrix4(this.W.cam.matrixWorldInverse); if (v.z > -0.01) return null;
    const w = -v.z; v.applyMatrix4(this.W.cam.projectionMatrix);
    return { x: (v.x * 0.5 + 0.5) * this.w, y: (0.5 - v.y * 0.5) * this.h, w };
  }
  _occluded(p) { const e = this._eye; return e ? this.W._hidden(e, p) : false; }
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
    const key = (this._eye || []).join() + this.w, moved = key !== this._mk; this._mk = key;
    for (const m of this.markers) {
      const s = this.project(m.p);
      if (!s || s.x < -40 || s.y < -40 || s.x > this.w + 40 || s.y > this.h + 40) { if (!m.off) { m.el.style.display = 'none'; m.off = true; } continue; }
      if (m.off) { m.el.style.display = ''; m.off = false; }
      m.el.style.transform = `translate(${s.x.toFixed(1)}px,${s.y.toFixed(1)}px) translate(-50%,${m.center ? '-50%' : '-100%'})`;
      if (moved || m.dirty !== false) { const oc = m.air ? false : this._occluded(m.p); if (oc !== m.oc) { m.oc = oc; m.el.classList.toggle('behind', oc); } m.dirty = false; }
      m.sx = s.x; m.sy = s.y;
    }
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
  _clampCam() {
    const c = this.cam, R = this.R || 10000;
    c.el = clamp(c.el, 5, 88); c.dist = clamp(c.dist, Math.max(150, R * 0.03), R * 3.4);
    const r = Math.hypot(c.t[0], c.t[2]); if (r > R * 0.85) { c.t[0] *= R * 0.85 / r; c.t[2] *= R * 0.85 / r; }
  }
  setPov(o) {
    if (!o) { if (this.pov) { this.pov = null; this._mk = null; this.invalidate(); } return; }
    const p = this.pov || (this.pov = { look: [0, 0], held: 0, rel: 0 }), e = this.toLocal(o.lat, o.lon, o.alt);
    e[1] = Math.max(e[1], (this.ground(o.lat, o.lon) + 8) * this.ex);
    p.eye = e; p.yaw = o.yaw || 0; p.pitch = o.pitch ?? -10; p.roll = o.roll || 0;
    this.invalidate();
  }
  get heading() { return this.pov ? this.pov.yaw + this.pov.look[0] : this.cam.az; }
  flyTo(to, ms = 1200) {
    const c = this.cam, t = to.lat != null ? this.toLocal(to.lat, to.lon, to.alt ?? this.ground(to.lat, to.lon)) : c.t.slice();
    const goal = { t, az: to.az ?? c.az, el: to.el ?? c.el, dist: to.dist ?? c.dist };
    if (ms <= 0) { Object.assign(c, goal); this._fly = null; this._clampCam(); return this.invalidate(); }
    this._fly = { from: { t: c.t.slice(), az: c.az, el: c.el, dist: c.dist }, to: goal, t0: performance.now(), ms };
    this.invalidate();
  }
  get flying() { return !!this._fly; }
  zoom(f) { this._fly = null; this.flyTo({ dist: clamp(this.cam.dist * f, (this.R || 1e4) * 0.03, (this.R || 1e4) * 3.4) }, 260); }
  _pan(dx, dy) {
    const c = this.cam, a = c.az * D2R, k = c.dist / Math.max(1, this.h) * 1.1, ky = k / Math.max(0.35, Math.sin(c.el * D2R));
    c.t[0] += (-Math.cos(a) * dx * k) + (-Math.sin(a) * -dy * ky);
    c.t[2] += (-Math.sin(a) * dx * k) + (Math.cos(a) * -dy * ky);
    const g = this.toGeo(c.t[0], c.t[2]); c.t[1] += (this.ground(g[0], g[1]) * this.ex - c.t[1]) * 0.25;
  }
  _controls(c) {
    const pts = new Map(); let last = null, moved = 0;
    const stop = () => { this._fly = null; this.orbit = 0; this.onUser?.(); };
    c.style.touchAction = 'none';
    const down = e => { c.setPointerCapture?.(e.pointerId); pts.set(e.pointerId, [e.clientX, e.clientY]); last = null; moved = 0; this._vel = [0, 0]; this._pvel = [0, 0]; this._glide = false; this._pt = performance.now(); stop(); };
    const move = e => {
      if (!pts.has(e.pointerId)) return;
      const prev = pts.get(e.pointerId); pts.set(e.pointerId, [e.clientX, e.clientY]); this._pt = performance.now();
      const cam = this.cam, pv = this.pov;
      if (pv) { if (pts.size === 1) { const dx = e.clientX - prev[0], dy = e.clientY - prev[1]; moved += Math.abs(dx) + Math.abs(dy); pv.look[0] = clamp(pv.look[0] - dx * 0.25, -160, 160); pv.look[1] = clamp(pv.look[1] + dy * 0.2, -55, 40); } }
      else if (pts.size === 1) {
        const dx = e.clientX - prev[0], dy = e.clientY - prev[1]; moved += Math.abs(dx) + Math.abs(dy);
        if (e.shiftKey || e.altKey || e.ctrlKey || e.buttons === 2) { cam.az -= dx * 0.35; cam.el += dy * 0.28; this._vel = [-dx * 0.35, dy * 0.28]; }
        else { this._pan(dx, dy); this._pvel = [dx, dy]; }
      } else if (pts.size === 2) {
        const [a, b] = [...pts.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]), mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2, ang = Math.atan2(b[1] - a[1], b[0] - a[0]);
        if (last) { cam.dist *= clamp(last.d / Math.max(20, d), 0.8, 1.25); cam.el += (my - last.my) * 0.3; this._pan((mx - last.mx), 0); cam.az -= ((ang - last.ang + 3 * Math.PI) % (2 * Math.PI) - Math.PI) / D2R; }
        last = { d: Math.max(20, d), mx, my, ang }; this._pvel = [0, 0];
      }
      this._clampCam(); this.invalidate();
    };
    const up = e => { const had = pts.delete(e.pointerId); last = null; if (pts.size || performance.now() - (this._pt || 0) > 80) this._pvel = [0, 0]; else this._glide = true; if (had && e.type === 'pointerup' && pts.size === 0 && moved < 6) this.onTap?.(e); this.invalidate(); };
    c.addEventListener('pointerdown', down); c.addEventListener('pointermove', move); c.addEventListener('pointerup', up); c.addEventListener('pointercancel', up);
    c.addEventListener('contextmenu', e => e.preventDefault());
    c.addEventListener('wheel', e => { e.preventDefault(); if (this.pov) return; stop(); const dy = e.ctrlKey ? e.deltaY * 4 : e.deltaY; this.cam.dist *= Math.exp(clamp(dy, -120, 120) * 0.0016); if (!e.ctrlKey && Math.abs(e.deltaX) > Math.abs(e.deltaY)) this.cam.az -= clamp(e.deltaX, -60, 60) * 0.35; this._clampCam(); this.invalidate(); }, { passive: false });
    c.addEventListener('keydown', e => {
      const k = { ArrowLeft: [8, 0, 1], ArrowRight: [-8, 0, 1], ArrowUp: [0, 5, 1], ArrowDown: [0, -5, 1], '+': [0, 0, 0.85], '=': [0, 0, 0.85], '-': [0, 0, 1.18] }[e.key];
      if (!k) return; e.preventDefault(); stop(); this.cam.az += k[0]; this.cam.el += k[1]; this.cam.dist *= k[2]; this._clampCam(); this.invalidate();
    });
  }

  /* ---- Zeichnen */
  invalidate() { if (!this._raf && !this._dead && !this.o.manual) this._raf = requestAnimationFrame(() => this._loop()); }
  async renderNow(dt = 0) { await this._frame(dt); }
  async _loop() {
    this._raf = 0;
    const now = performance.now(), dt = this._last ? Math.min(100, now - this._last) : 16; this._last = now;
    const busy = await this._frame(dt);
    // Nur Kabinen oder Wolken bewegen sich: gut 20 Bilder je Sekunde reichen und schonen den Akku
    if (busy && this._ambient) { clearTimeout(this._amb); this._amb = setTimeout(() => this.invalidate(), 45); }
    else if (busy) this.invalidate(); else this._last = 0;
  }
  async _frame(dt) {
    const W = this.W; if (!W || this._dead) return false;
    let busy = false; const c = this.cam;
    if (this._fly) {
      const f = this._fly, u = clamp((performance.now() - f.t0) / f.ms, 0, 1), e = u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2;
      const daz = ((f.to.az - f.from.az + 540) % 360) - 180;
      c.t = f.from.t.map((v, i) => v + (f.to.t[i] - v) * e); c.az = f.from.az + daz * e; c.el = f.from.el + (f.to.el - f.from.el) * e; c.dist = f.from.dist * Math.pow(f.to.dist / f.from.dist, e);
      if (u >= 1) this._fly = null; busy = true;
    } else if (this._glide && Math.hypot(...this._pvel) > 0.3) { this._pan(this._pvel[0], this._pvel[1]); this._pvel = this._pvel.map(v => v * 0.9); busy = true; }
    else if (Math.hypot(...this._vel) > 0.05 && !this.pov) { c.az += this._vel[0]; c.el += this._vel[1]; this._vel = this._vel.map(v => v * 0.88); busy = true; }
    if (this.orbit) { c.az += this.orbit * dt / 1000; busy = true; }
    this._clampCam();
    if (this.pov) {
      const pv = this.pov, yw = (pv.yaw + pv.look[0]) * D2R, pt = clamp(pv.pitch + pv.look[1], -80, 60) * D2R, e = pv.eye;
      W.setCamera(e, [e[0] + Math.sin(yw) * Math.cos(pt) * 100, e[1] + Math.sin(pt) * 100, e[2] - Math.cos(yw) * Math.cos(pt) * 100]);
    } else { W.setCamera(null); W.view.t = c.t.slice(); W.view.az = c.az; W.view.el = c.el; W.view.dist = c.dist; }
    this.time += dt / 1000;
    if (this.onFrame && this.onFrame(performance.now(), dt)) busy = true;
    if (this.streaks.size && this._stepStreaks(dt / 1000)) busy = true;
    if (W._ovA !== (this.ovA ?? 1) && this._ov) W.overlayAlpha = this.ovA ?? 1;
    const more = await W.render();
    c.el = W.view.el;                                 // die Welt hält die Kamera über dem Gelände
    this._eye = W.cam.position.toArray();
    this._place();
    this.onDraw?.();
    this._ambient = !busy && !more && W.moving;
    return busy || more || W.moving;
  }
  destroy() {
    this._dead = true; cancelAnimationFrame(this._raf); clearTimeout(this._amb); this._ro?.disconnect();
    for (const s of this.streaks.values()) { s.obj.geometry.dispose(); s.obj.material.dispose(); }
    this.W?.destroy(); this.lab.remove();
  }
}
