// AFC Webcams in der echten 3D-Welt (welt3.js): jedes ausgerichtete Webcam-Bild hängt dort, wohin die Kamera schaut,
// als Bildtafel im Blickfeld der Webcam (mit feinen Linien zum Kamerastandort). «Am Ort ansehen» fliegt in die Webcam hinein
// und blendet das Foto deckungsgleich über die 3D-Welt: Wolken, Nebel und Sicht stehen dort, wo sie wirklich sind.
// Ausrichtung je Webcam: geo = { lat, lon, h (m ü. M. der Kamera), az (Blickrichtung, Kompass), tilt (Grad, + nach oben), fov (waagrecht, Grad), roll }.
import * as THREE from './vendor/three/three.webgpu.js';
import { uniform, float, vec2, texture, uv, smoothstep, mix } from './vendor/three/three.tsl.js';

const D2R = Math.PI / 180;

/** Prüft und rundet eine Ausrichtung; null, wenn sie nicht taugt (gleiche Regeln wie der Server). */
export function cleanGeo(g) {
  if (!g || typeof g !== 'object') return null;
  const n = (v, a, b, d = 5) => (Number.isFinite(+v) && +v >= a && +v <= b ? Math.round(+v * 10 ** d) / 10 ** d : null);
  const o = { lat: n(g.lat, 45.6, 48, 6), lon: n(g.lon, 5.8, 10.7, 6), h: n(g.h, 0, 5000, 1), az: n(((+g.az % 360) + 360) % 360, 0, 360, 2), tilt: n(g.tilt, -60, 45, 2), fov: n(g.fov, 5, 180, 2), roll: n(g.roll ?? 0, -25, 25, 2) };
  return Object.values(o).every(v => v != null) ? o : null;
}

/** Blickrichtung (Einheitsvektor in Weltkoordinaten: x Ost, y oben, z Süd) aus az und tilt. */
export function camDir(az, tilt) {
  const a = az * D2R, t = tilt * D2R;
  return [Math.sin(a) * Math.cos(t), Math.sin(t), -Math.cos(a) * Math.cos(t)];
}

/** Senkrechtes Sichtfeld (Grad) aus waagrechtem Sichtfeld und Seitenverhältnis (Breite/Höhe). */
export const vfovOf = (hfov, aspect) => 2 * Math.atan(Math.tan(hfov * D2R / 2) / aspect) / D2R;

export class WeltCams {
  /** welt: Welt3. o: { onPick(id) } */
  constructor(welt, o = {}) {
    this.welt = welt; this.o = o;
    this.group = new THREE.Group(); this.group.name = 'webcams'; welt.scene.add(this.group);
    this.items = new Map();
  }
  /** Liste setzen: [{ id, name, geo, img (Bild-URL, gleiche Herkunft oder Blob), at }]. Nur ausgerichtete werden gezeigt. */
  set(list) {
    const keep = new Set();
    for (const c of list) {
      const geo = cleanGeo(c.geo); if (!geo || !c.img) continue;
      keep.add(c.id);
      const old = this.items.get(c.id);
      if (old && old.img === c.img && JSON.stringify(old.geo) === JSON.stringify(geo)) continue;
      if (old) this._drop(old);
      this.items.set(c.id, this._make({ ...c, geo }));
    }
    for (const [id, it] of this.items) if (!keep.has(id)) { this._drop(it); this.items.delete(id); }
    this.welt.dirty = true;
  }
  _make(c) {
    const w = this.welt, g = c.geo, p = w.toLocal(g.lat, g.lon, g.h), d = camDir(g.az, g.tilt);
    const root = new THREE.Group(); root.position.set(...p);
    // Ausrichtung: lokale -z = Blickrichtung, dann um die Blickachse rollen
    root.lookAt(p[0] + d[0], p[1] + d[1], p[2] + d[2]); root.rotateZ(-g.roll * D2R);
    // lookAt einer Gruppe dreht ihre +z-Achse zum Ziel: die Tafel liegt auf +z, lokales +x zeigt nach links
    const it = { ...c, root, k: uniform(1), aspect: 4 / 3, D: 150 };
    const tex = new THREE.TextureLoader().load(c.img, t => { it.aspect = t.image.width / t.image.height || 4 / 3; this._size(it); w.dirty = true; });
    tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4;
    it.tex = tex;
    // Bildtafel: vorne das Foto (von hinter der Kamera gesehen richtig herum), hinten dunkel
    const plane = new THREE.PlaneGeometry(1, 1);
    const front = new THREE.MeshBasicNodeMaterial({ side: THREE.BackSide, transparent: true, fog: false, depthWrite: false });
    front.colorNode = texture(tex, vec2(float(1).sub(uv().x), uv().y)).rgb;      // von hinten gesehen: waagrecht spiegeln, damit das Bild richtig herum steht
    const edge = smoothstep(0, 0.012, uv().x).mul(smoothstep(1, 0.988, uv().x)).mul(smoothstep(0, 0.016, uv().y)).mul(smoothstep(1, 0.984, uv().y));
    front.opacityNode = float(0.96).mul(it.k).mul(mix(float(0.6), float(1), edge));
    const back = new THREE.MeshBasicNodeMaterial({ side: THREE.FrontSide, color: 0x0c1620, transparent: true, fog: false, depthWrite: false });
    back.opacityNode = float(0.55).mul(it.k);
    it.card = new THREE.Group();
    const mf = new THREE.Mesh(plane, front), mb = new THREE.Mesh(plane, back);
    mf.renderOrder = 6; mb.renderOrder = 6; it.card.add(mf, mb); root.add(it.card);
    // Rahmen und Linien zum Kamerastandort
    const lg = new THREE.BufferGeometry(); lg.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(3 * 16), 3));
    const lm = new THREE.LineBasicNodeMaterial({ color: 0xffffff, transparent: true, fog: false, depthWrite: false }); lm.opacityNode = float(0.7).mul(it.k);
    it.lines = new THREE.LineSegments(lg, lm); it.lines.renderOrder = 7; it.lines.frustumCulled = false; root.add(it.lines);
    // Standort: Punkt und Stange bis zum Boden
    const dot = new THREE.Mesh(new THREE.SphereGeometry(1, 16, 12), new THREE.MeshBasicNodeMaterial({ color: 0xffffff, fog: false }));
    it.dot = dot; root.add(dot);
    const pole = new THREE.BufferGeometry(); pole.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 0, -1, 0], 3));
    it.pole = new THREE.LineSegments(pole, lm); it.pole.frustumCulled = false; this.group.add(it.pole); it.pole.position.set(...p);
    this.group.add(root);
    this._size(it);
    return it;
  }
  _size(it) {
    const g = it.geo, D = it.D, w = 2 * D * Math.tan(g.fov * D2R / 2), h = w / it.aspect;
    it.card.position.set(0, 0, D); it.card.scale.set(w, h, 1);
    const a = it.lines.geometry.attributes.position, c = [[-w / 2, -h / 2], [w / 2, -h / 2], [w / 2, h / 2], [-w / 2, h / 2]];
    let k = 0; const put = (x, y, z) => { a.setXYZ(k++, x, y, z); };
    for (const [x, y] of c) { put(0, 0, 0); put(x, y, D); }
    for (let i = 0; i < 4; i++) { const [x1, y1] = c[i], [x2, y2] = c[(i + 1) % 4]; put(x1, y1, D); put(x2, y2, D); }
    a.needsUpdate = true;
    it.dot.scale.setScalar(Math.max(2, D * 0.025));
    const gr = this.welt.ground(g.lat, g.lon);
    it.pole.scale.set(1, Math.max(0, g.h - (gr ?? g.h)), 1);
  }
  /** Je Bild aufrufen: Grösse nach Blickabstand, ausblenden, wenn man selbst in der Webcam steht. */
  update(eye) {
    for (const it of this.items.values()) {
      const p = it.root.position, d = Math.hypot(p.x - eye[0], p.y - eye[1], p.z - eye[2]);
      const D = Math.min(900, Math.max(60, d * 0.12));
      if (Math.abs(D - it.D) / it.D > 0.05) { it.D = D; this._size(it); }
      it.k.value = it.hide ? 0 : Math.min(1, Math.max(0, (d - 30) / 120));
    }
  }
  /** Kamera-Pose der Webcam für Welt3.setCamera: { eye, target, vfov(aspect) }. */
  pose(id) {
    const it = this.items.get(id); if (!it) return null;
    const g = it.geo, p = this.welt.toLocal(g.lat, g.lon, g.h), d = camDir(g.az, g.tilt);
    return { eye: p, target: [p[0] + d[0] * 1000, p[1] + d[1] * 1000, p[2] + d[2] * 1000], hfov: g.fov, roll: g.roll, aspect: it.aspect, img: it.img };
  }
  _drop(it) { it.tex?.dispose(); it.root.traverse(o => { o.geometry?.dispose(); o.material?.dispose?.(); }); this.group.remove(it.root); this.group.remove(it.pole); }
  destroy() { for (const it of this.items.values()) this._drop(it); this.items.clear(); this.welt.scene.remove(this.group); }
}
