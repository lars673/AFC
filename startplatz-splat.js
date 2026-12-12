// AFC Startplatz fotoecht: ein Startplatz als Gaussian Splat (aus Drohnen- oder Handyaufnahmen, z. B. mit Postshot erstellt)
// mitten in der echten 3D-Welt (welt3.js). «Am Start stehen»: Kamera auf Augenhöhe am Startplatz, Umschauen durch Ziehen.
// Ein Splat ist eine Wolke aus Millionen kleiner, farbiger, halbdurchsichtiger Flecken: aus der Nähe sieht er aus wie ein Foto, das man drehen kann.
// Lage im Gelände (info.json je Startplatz): { file, lat, lon, h (m ü. M. des Splat-Ursprungs), yaw (Grad), pitch, roll, scale, up ('y'|'z'), radius (m), by, date, licence }.
import * as THREE from './vendor/three/three.webgpu.js';
import { GaussianSplat } from './vendor/three/addons/splat/GaussianSplat.js';

const D2R = Math.PI / 180;

/** Splat-Geometrie laden (.spz bevorzugt, sonst .ply). onProgress(k 0..1). */
export async function loadSplatGeometry(url, onProgress = () => {}) {
  const ext = url.split('?')[0].split('.').pop().toLowerCase();
  const mod = ext === 'spz' ? await import('./vendor/three/addons/splat/SPZLoader.js') : await import('./vendor/three/addons/splat/GaussianSplatPLYLoader.js');
  const L = ext === 'spz' ? new mod.SPZLoader() : new mod.GaussianSplatPLYLoader();
  return await L.loadAsync(url, e => { if (e.lengthComputable) onProgress(e.loaded / e.total); });
}

/** Lage des Splats in der Welt setzen (Ursprung, Drehung, Massstab, Achse «oben»). */
export function placeSplat(welt, obj, info) {
  const p = welt.toLocal(info.lat, info.lon, info.h ?? (welt.ground(info.lat, info.lon) ?? 0));
  obj.position.set(p[0], p[1], p[2]);
  const up = info.up === 'z' ? new THREE.Euler(-Math.PI / 2, 0, 0) : info.up === '-y' ? new THREE.Euler(Math.PI, 0, 0) : new THREE.Euler(0, 0, 0);
  const q = new THREE.Quaternion().setFromEuler(new THREE.Euler((info.pitch || 0) * D2R, -(info.yaw || 0) * D2R, (info.roll || 0) * D2R, 'YXZ'));
  obj.quaternion.copy(q.multiply(new THREE.Quaternion().setFromEuler(up)));
  obj.scale.setScalar(info.scale || 1);
  obj.updateMatrixWorld(true);
}

/**
 * Splat eines Startplatzes in die Welt holen. Rückgabe: { obj, info, standAt(dirDeg) -> { eye, target }, remove() }.
 * Der Splat wird weich eingeblendet; die Welt bleibt aussen herum sichtbar.
 */
export async function addStartplatzSplat(welt, info, base, onProgress) {
  const geo = await loadSplatGeometry(base + info.file, onProgress);
  const obj = new GaussianSplat(geo);
  obj.frustumCulled = false; obj.renderOrder = 1;
  placeSplat(welt, obj, info);
  welt.scene.add(obj); welt.dirty = true;
  const site = welt.toLocal(info.siteLat ?? info.lat, info.siteLon ?? info.lon, 0);
  return {
    obj, info,
    /** Augenhöhe am Startplatz, Blick in Startrichtung (Kompass, Grad). */
    standAt(dir = info.launchDir ?? 180, eyeH = 1.7) {
      const la = info.siteLat ?? info.lat, lo = info.siteLon ?? info.lon, g = welt.ground(la, lo) ?? info.h ?? 0;
      const e = [site[0], g + eyeH, site[2]], a = dir * D2R;
      return { eye: e, target: [e[0] + Math.sin(a) * 500, e[1] - 40, e[2] - Math.cos(a) * 500] };
    },
    remove() { welt.scene.remove(obj); obj.geometry?.dispose(); obj.material?.dispose(); welt.dirty = true; }
  };
}

/**
 * «Am Start stehen»: eigene Ansicht mit Welt und Splat. host: Element. o: { info (aus /splats/<id>.json), base ('/splats/'), webgl,
 * sunAt, onProgress(k) }. Ziehen = umschauen, zwei Finger/Rad = zoomen. Rückgabe: { ready, welt, destroy() }.
 */
export async function openSplatView(host, o) {
  const { Welt3 } = await import('./welt3.js');
  const info = o.info, la = info.siteLat ?? info.lat, lo = info.siteLon ?? info.lon;
  const w = new Welt3(host, { lat: la, lon: lo, base: '/welt', webgl: !!o.webgl, fov: 62 });
  w.setSun(o.sunAt || Date.now());
  const V = { yaw: info.launchDir ?? 180, pitch: -6, fov: 62, dead: false, raf: 0, dirty: true, busy: false, sp: null };
  const apply = () => {
    if (!V.sp) return;
    const s = V.sp.standAt(V.yaw), e = s.eye, a = V.yaw * D2R, p = V.pitch * D2R;
    w.setCamera(e, [e[0] + Math.sin(a) * Math.cos(p) * 500, e[1] + Math.sin(p) * 500, e[2] - Math.cos(a) * Math.cos(p) * 500]);
    w.cam.fov = V.fov; w.cam.updateProjectionMatrix(); V.dirty = true;
  };
  async function loop() {
    if (V.dead) return;
    if ((V.dirty || w.dirty || w.moving) && !V.busy) {
      V.dirty = false; w.dirty = false; V.busy = true;
      try { if (await w.render()) V.dirty = true; } finally { V.busy = false; }
    }
    V.raf = requestAnimationFrame(loop);
  }
  // Umschauen: Ziehen dreht, Rad/Pinch zoomt
  const pts = new Map(); let pinch0 = 0, fov0 = V.fov;
  const cv = host;
  const down = e => { cv.setPointerCapture?.(e.pointerId); pts.set(e.pointerId, [e.clientX, e.clientY]); if (pts.size === 2) { const [a, b] = [...pts.values()]; pinch0 = Math.hypot(a[0] - b[0], a[1] - b[1]); fov0 = V.fov; } };
  const move = e => {
    if (!pts.has(e.pointerId)) return;
    const prev = pts.get(e.pointerId); pts.set(e.pointerId, [e.clientX, e.clientY]);
    if (pts.size === 2) { const [a, b] = [...pts.values()]; const d = Math.hypot(a[0] - b[0], a[1] - b[1]); if (pinch0) V.fov = Math.min(80, Math.max(20, fov0 * pinch0 / d)); }
    else { const k = V.fov / Math.max(200, host.clientHeight); V.yaw -= (e.clientX - prev[0]) * k; V.pitch = Math.min(40, Math.max(-50, V.pitch + (e.clientY - prev[1]) * k)); }
    apply();
  };
  const up = e => { pts.delete(e.pointerId); pinch0 = 0; };
  const wheel = e => { e.preventDefault(); V.fov = Math.min(80, Math.max(20, V.fov * (e.deltaY > 0 ? 1.06 : 0.94))); apply(); };
  cv.addEventListener('pointerdown', down); cv.addEventListener('pointermove', move); cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up); cv.addEventListener('wheel', wheel, { passive: false });
  cv.style.touchAction = 'none';
  const ro = new ResizeObserver(() => { w.resize(); V.dirty = true; }); ro.observe(host);
  const ready = (async () => {
    await w.ready;
    V.sp = await addStartplatzSplat(w, info, o.base || '/splats/', o.onProgress);
    apply(); loop();
  })();
  return {
    ready, welt: w, view: V,
    look(yaw, pitch) { V.yaw = yaw; if (pitch != null) V.pitch = pitch; apply(); },
    destroy() {
      V.dead = true; cancelAnimationFrame(V.raf); ro.disconnect();
      cv.removeEventListener('pointerdown', down); cv.removeEventListener('pointermove', move); cv.removeEventListener('pointerup', up); cv.removeEventListener('pointercancel', up); cv.removeEventListener('wheel', wheel);
      try { V.sp?.remove(); } catch { /* weg */ }
      w.destroy();
    }
  };
}
