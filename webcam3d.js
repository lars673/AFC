// AFC Webcam in 3D: Ansicht und Ausrichten. Zeigt die ausgerichteten Webcams rund um einen Startplatz in der echten Welt,
// fliegt in eine Webcam hinein und blendet ihr Foto deckungsgleich über die 3D-Welt (Schieber Foto ↔ 3D).
// Ausrichten (wer die Webcam hinterlegt hat): 1. Standort im Gelände antippen, Höhe über Boden; 2. Foto über die 3D-Welt legen
// und durch Ziehen (Richtung, Neigung) und Zoomen (Bildwinkel) zur Deckung bringen. Gespeichert wird nur geo, das Bild bleibt beim Betreiber.
import * as THREE from './vendor/three/three.webgpu.js';
import { Welt3 } from './welt3.js';
import { WeltCams, cleanGeo, camDir, vfovOf } from './welt-cams.js';

const D2R = Math.PI / 180;
const el = (tag, cls, html) => { const e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; };
const easeIO = t => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

/**
 * host: Element (füllt es). o: { site: { lat, lon, name }, cams: [{ id, name, img, geo, at }], focus (id), canEdit(id) -> bool,
 * onSave(id, geo) -> Promise, webgl, toast(text) }. Rückgabe: { destroy() }.
 */
export function openCamView(host, o) {
  host.classList.add('wc-host');
  const stage = el('div', 'wc-stage'); host.appendChild(stage);
  const photo = el('img', 'wc-photo'); photo.alt = ''; photo.hidden = true; host.appendChild(photo);
  const ui = el('div', 'wc-ui'); host.appendChild(ui);
  const w = new Welt3(stage, { lat: o.site.lat, lon: o.site.lon, base: o.base || '/welt', webgl: !!o.webgl, fov: 50 });
  w.setSun(o.sunAt || Date.now());
  const cams = new WeltCams(w);
  const S = { mode: 'overview', id: o.focus || null, mix: 1, raf: 0, dead: false, anim: null, edit: null };
  const toast = o.toast || (() => {});
  let busy = false, dirty = true;

  const camList = () => o.cams.filter(c => cleanGeo(c.geo));
  const rebuild = () => { cams.set(o.cams.map(c => ({ ...c, geo: S.edit && S.edit.id === c.id ? S.edit.geo : c.geo }))); dirty = true; };

  /* ---- Bildschleife: zeichnet, solange etwas lädt oder sich bewegt */
  async function loop() {
    if (S.dead) return;
    if (S.anim) { const k = Math.min(1, (performance.now() - S.anim.t0) / S.anim.ms); S.anim.step(easeIO(k)); if (k >= 1) { const a = S.anim; S.anim = null; a.done?.(); } dirty = true; }
    if (dirty || w.dirty || w.moving) {
      dirty = false; w.dirty = false;
      cams.update(w.cam.position.toArray());
      if (!busy) { busy = true; try { const b = await w.render(); if (b) dirty = true; } finally { busy = false; } }
    }
    S.raf = requestAnimationFrame(loop);
  }

  /* ---- Kamera: Übersicht (Orbit) und freie Pose */
  const ov = { az: 200, el: 32, dist: 6000, lat: o.site.lat, lon: o.site.lon };
  const overview = () => { w.setCamera(null); w.cam.fov = 50; w.cam.updateProjectionMatrix(); w.setView(ov); dirty = true; };
  function flyTo(eye, target, fovV, ms = 1600, done) {
    const c = w.cam, e0 = c.position.toArray(), d0 = new THREE.Vector3(); c.getWorldDirection(d0);
    const t0 = [e0[0] + d0.x * 1000, e0[1] + d0.y * 1000, e0[2] + d0.z * 1000], f0 = c.fov;
    S.anim = { t0: performance.now(), ms, done, step: k => {
      // auf einem Bogen: zuerst etwas hoch, dann hinein
      const lift = Math.sin(k * Math.PI) * Math.min(600, Math.hypot(eye[0] - e0[0], eye[2] - e0[2]) * 0.25);
      const E = [e0[0] + (eye[0] - e0[0]) * k, e0[1] + (eye[1] - e0[1]) * k + lift, e0[2] + (eye[2] - e0[2]) * k];
      const T = [t0[0] + (target[0] - t0[0]) * k, t0[1] + (target[1] - t0[1]) * k, t0[2] + (target[2] - t0[2]) * k];
      w.setCamera(E, T); c.fov = f0 + (fovV - f0) * k; c.updateProjectionMatrix();
    } };
  }
  /** Senkrechtes Sichtfeld, damit die Fotobreite genau der Bildschirmbreite entspricht (Foto mittig, oben/unten 3D). */
  const fitV = (hfov) => { const a = host.clientWidth / Math.max(1, host.clientHeight); return Math.min(120, vfovOf(hfov, a)); };

  /* ---- Ansicht einer Webcam: hineinfliegen, Foto einblenden */
  function enter(id) {
    const p = cams.pose(id); if (!p) return;
    S.mode = 'cam'; S.id = id; render();
    const it = cams.items.get(id); if (it) it.hide = true;
    photo.src = p.img; photo.hidden = false; photo.style.opacity = 0;
    flyTo(p.eye, p.target, fitV(p.hfov), 1800, () => { setMix(S.mix); });
  }
  function leave() {
    S.mode = 'overview'; photo.hidden = true;
    for (const it of cams.items.values()) it.hide = false;
    const g = cleanGeo(o.cams.find(c => c.id === S.id)?.geo);
    if (g) { ov.lat = g.lat; ov.lon = g.lon; ov.az = g.az + 180; }
    overview(); render();
  }
  const setMix = v => { S.mix = v; photo.style.opacity = String(v); };

  /* ---- Ausrichten */
  function startEdit(id) {
    const c = o.cams.find(x => x.id === id); if (!c) return;
    const g = cleanGeo(c.geo) || { lat: o.site.lat, lon: o.site.lon, h: (w.ground(o.site.lat, o.site.lon) ?? 1500) + 8, az: 180, tilt: -3, fov: 60, roll: 0 };
    S.edit = { id, geo: { ...g }, agl: Math.max(0, Math.round(g.h - (w.ground(g.lat, g.lon) ?? g.h))) || 8, step: cleanGeo(c.geo) ? 2 : 1 };
    S.mode = 'edit'; photo.src = c.img; render();
    if (S.edit.step === 1) { ov.lat = g.lat; ov.lon = g.lon; ov.el = 55; ov.dist = 2500; overview(); }
    else editView();
  }
  function editView() {
    const g = S.edit.geo, p = w.toLocal(g.lat, g.lon, g.h), d = camDir(g.az, g.tilt);
    w.setCamera(p, [p[0] + d[0] * 1000, p[1] + d[1] * 1000, p[2] + d[2] * 1000]);
    w.cam.fov = fitV(g.fov); w.cam.updateProjectionMatrix();
    photo.hidden = false; photo.style.opacity = String(S.edit.alpha ?? 0.5);
    const it = cams.items.get(S.edit.id); if (it) it.hide = true;
    dirty = true;
  }
  // Standort antippen (Schritt 1): Strahl ins Gelände
  const ray = new THREE.Raycaster(), ndc = new THREE.Vector2();
  function pick(ev) {
    const r = stage.getBoundingClientRect(); ndc.set((ev.clientX - r.left) / r.width * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(ndc, w.cam);
    const hit = ray.intersectObjects(w.root.children, false)[0];
    if (!hit) return;
    const lat = w.lat - hit.point.z / 111320, lon = w.lon + hit.point.x / w.mLon, gr = w.ground(lat, lon) ?? hit.point.y;
    Object.assign(S.edit.geo, { lat, lon, h: gr + S.edit.agl });
    rebuild(); render();
  }
  // Ziehen = Richtung und Neigung, Zwei-Finger/Mausrad = Bildwinkel (Schritt 2); in der Übersicht: drehen und zoomen
  const ptr = new Map(); let last = null, pinch0 = null, moved = 0;
  stage.addEventListener('pointerdown', e => { stage.setPointerCapture(e.pointerId); ptr.set(e.pointerId, [e.clientX, e.clientY]); last = [e.clientX, e.clientY]; moved = 0; if (ptr.size === 2) { const [a, b] = [...ptr.values()]; pinch0 = Math.hypot(a[0] - b[0], a[1] - b[1]); } });
  stage.addEventListener('pointermove', e => {
    if (!ptr.has(e.pointerId)) return;
    ptr.set(e.pointerId, [e.clientX, e.clientY]);
    if (ptr.size === 2 && pinch0) { const [a, b] = [...ptr.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]); zoom(pinch0 / d); pinch0 = d; return; }
    const dx = e.clientX - last[0], dy = e.clientY - last[1]; last = [e.clientX, e.clientY]; moved += Math.abs(dx) + Math.abs(dy);
    if (S.mode === 'edit' && S.edit.step === 2) {
      const g = S.edit.geo, k = g.fov / Math.max(1, host.clientWidth) * (e.pointerType === 'touch' ? 0.5 : 0.35);     // fein: halbe Geschwindigkeit
      g.az = ((g.az - dx * k) % 360 + 360) % 360; g.tilt = Math.max(-60, Math.min(45, g.tilt + dy * k)); editView(); render();
    } else if (S.mode !== 'cam' && !S.anim) { ov.az -= dx * 0.3; ov.el = Math.max(8, Math.min(85, ov.el + dy * 0.2)); overview(); }
  });
  const up = e => { const tap = moved < 6 && ptr.size === 1; ptr.delete(e.pointerId); if (ptr.size < 2) pinch0 = null; if (tap && S.mode === 'edit' && S.edit.step === 1) pick(e); };
  stage.addEventListener('pointerup', up); stage.addEventListener('pointercancel', up);
  stage.addEventListener('wheel', e => { e.preventDefault(); zoom(Math.exp(e.deltaY * 0.001)); }, { passive: false });
  function zoom(f) {
    if (S.mode === 'edit' && S.edit.step === 2) { const g = S.edit.geo; g.fov = Math.max(5, Math.min(140, g.fov * f)); editView(); render(); }
    else if (S.mode !== 'cam') { ov.dist = Math.max(400, Math.min(30000, ov.dist * f)); overview(); }
  }

  /* ---- Automatisch angleichen: Kanten im Foto (Grate, Horizont) mit Kanten der gezeichneten 3D-Welt vergleichen und
     Richtung, Neigung und Bildwinkel schrittweise verbessern (je Achse ein paar Proben, dann feiner). Ehrlich: nur übernehmen,
     wenn die Übereinstimmung klar besser wird. */
  const SW = 160;
  function edges(src, w, h) {
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    const x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(src, 0, 0, w, h);
    const d = x.getImageData(0, 0, w, h).data, g = new Float32Array(w * h), e = new Float32Array(w * h);
    for (let i = 0; i < w * h; i++) g[i] = 0.3 * d[i * 4] + 0.59 * d[i * 4 + 1] + 0.11 * d[i * 4 + 2];
    for (let y = 1; y < h - 1; y++) for (let X = 1; X < w - 1; X++) {
      const i = y * w + X, gx = g[i - w + 1] + 2 * g[i + 1] + g[i + w + 1] - g[i - w - 1] - 2 * g[i - 1] - g[i + w - 1], gy = g[i + w - 1] + 2 * g[i + w] + g[i + w + 1] - g[i - w - 1] - 2 * g[i - w] - g[i - w + 1];
      e[i] = Math.sqrt(gx * gx + gy * gy);
    }
    // weichzeichnen (zweimal Kasten 3x3), damit kleine Verschiebungen noch zählen
    for (let k = 0; k < 2; k++) { const t = e.slice(); for (let y = 1; y < h - 1; y++) for (let X = 1; X < w - 1; X++) { const i = y * w + X; e[i] = (t[i - w - 1] + t[i - w] + t[i - w + 1] + t[i - 1] + t[i] + t[i + 1] + t[i + w - 1] + t[i + w] + t[i + w + 1]) / 9; } }
    let m = 0; for (const v of e) m += v; m /= e.length; let sd = 0; for (const v of e) sd += (v - m) ** 2; sd = Math.sqrt(sd / e.length) || 1;
    for (let i = 0; i < e.length; i++) e[i] = (e[i] - m) / sd;
    return e;
  }
  async function renderFor(geo, wPx, hPx) {
    const p = w.toLocal(geo.lat, geo.lon, geo.h), d = camDir(geo.az, geo.tilt);
    w.setCamera(p, [p[0] + d[0] * 1000, p[1] + d[1] * 1000, p[2] + d[2] * 1000]);
    w.cam.fov = vfovOf(geo.fov, wPx / hPx); w.cam.updateProjectionMatrix();
    let b = await w.render(), n = 0; while (b && n++ < 40) { await new Promise(r => setTimeout(r, 40)); b = await w.render(); }
    return edges(w.renderer.domElement, wPx, hPx);
  }
  async function autoAlign(onStep) {
    const it = cams.items.get(S.edit.id), img = photo, asp = img.naturalWidth / img.naturalHeight || 4 / 3;
    const W = SW, H = Math.round(SW / asp), ref = edges(img, W, H);
    // Zeichenfläche vorübergehend im Seitenverhältnis des Fotos
    const r = w.renderer, keep = [host.clientWidth, host.clientHeight];
    const adaptKeep = w._adapt; w._adapt = () => {};   // feste Grösse beim Vergleichen
    r.setSize(Math.round(keep[1] * asp) > keep[0] ? keep[0] : Math.round(keep[1] * asp), Math.round(keep[1] * asp) > keep[0] ? Math.round(keep[0] / asp) : keep[1], false);
    const score = async g => { const e = await renderFor(g, W, H); let s = 0; for (let i = 0; i < e.length; i++) s += e[i] * ref[i]; return s / e.length; };
    const g = { ...S.edit.geo }; let best = await score(g); const start = best;
    const steps = { az: 4, tilt: 2, fov: g.fov * 0.08 };
    for (let round = 0; round < 4; round++) {
      for (const k of ['az', 'tilt', 'fov']) {
        for (const dir of [-1, 1]) {
          for (let tries = 0; tries < 4; tries++) {
            const c = { ...g, [k]: g[k] + dir * steps[k] }; if (k === 'fov') c.fov = Math.max(5, Math.min(140, c.fov));
            const sc = await score(c); onStep?.(round, k);
            if (sc > best + 1e-4) { best = sc; Object.assign(g, c); } else break;
          }
        }
        steps[k] /= 2;
      }
    }
    w._adapt = adaptKeep; r.setSize(keep[0], keep[1], false); w.resize();
    return { geo: g, gain: best - start, best };
  }

  /* ---- Bedienleiste */
  function render() {
    const list = camList(), E = S.edit;
    if (S.mode === 'overview') {
      ui.innerHTML = `<div class="wc-bar">${list.length ? `<p class="wc-t">${list.length === 1 ? 'Eine Webcam' : list.length + ' Webcams'} an ihrem Ort. Antippen fliegt hinein.</p>
        <div class="wc-chips">${list.map(c => `<button type="button" class="wc-chip" data-wc="go" data-id="${c.id}">${esc(c.name)}</button>`).join('')}</div>` : '<p class="wc-t">Hier ist noch keine Webcam ausgerichtet.</p>'}
        ${o.cams.filter(c => o.canEdit?.(c.id)).map(c => `<button type="button" class="btn sec btn-sm" data-wc="edit" data-id="${c.id}">${cleanGeo(c.geo) ? 'Ausrichtung ändern' : 'Webcam ausrichten'}: ${esc(c.name)}</button>`).join('')}</div>`;
    } else if (S.mode === 'cam') {
      const c = o.cams.find(x => x.id === S.id);
      ui.innerHTML = `<div class="wc-bar"><p class="wc-t"><b>${esc(c?.name || 'Webcam')}</b>${c?.at ? ' · ' + esc(c.at) : ''}</p>
        <label class="wc-mix"><span>3D</span><input type="range" min="0" max="1" step="0.01" value="${S.mix}" data-wc="mix" aria-label="Foto oder 3D-Welt"><span>Foto</span></label>
        <button type="button" class="btn sec btn-sm" data-wc="back">Zurück zur Übersicht</button></div>`;
    } else if (S.mode === 'edit') {
      ui.innerHTML = E.step === 1
        ? `<div class="wc-bar"><p class="wc-t"><b>1/2 Wo steht die Webcam?</b> Tippe im Gelände auf ihren Standort.</p>
           <label class="wc-row">Höhe über Boden <input type="range" min="0" max="80" step="1" value="${E.agl}" data-wc="agl"> <b>${E.agl} m</b></label>
           <div class="wc-btns"><button type="button" class="btn sec btn-sm" data-wc="cancel">Abbrechen</button><button type="button" class="btn btn-sm" data-wc="next">Weiter</button></div></div>`
        : `<div class="wc-bar"><p class="wc-t"><b>2/2 Bild zur Deckung bringen.</b> Ziehen dreht die Blickrichtung, zwei Finger zoomen, bis Berge und Grate übereinander liegen.</p>
           <label class="wc-row">Foto <input type="range" min="0" max="1" step="0.01" value="${E.alpha ?? 0.5}" data-wc="alpha"></label>
           <label class="wc-row">Bildwinkel <input type="range" min="5" max="140" step="0.5" value="${E.geo.fov}" data-wc="fov"> <b>${Math.round(E.geo.fov)}°</b></label>
           <div class="wc-btns"><button type="button" class="btn sec btn-sm" data-wc="auto">Automatisch angleichen</button><button type="button" class="btn sec btn-sm" data-wc="prev">Standort</button><button type="button" class="btn sec btn-sm" data-wc="cancel">Abbrechen</button><button type="button" class="btn btn-sm" data-wc="save">Speichern</button></div></div>`;
    }
  }
  const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  ui.addEventListener('click', async e => {
    const b = e.target.closest('[data-wc]'); if (!b) return;
    const k = b.dataset.wc, id = b.dataset.id;
    if (k === 'go') enter(id);
    else if (k === 'back') leave();
    else if (k === 'edit') startEdit(id);
    else if (k === 'next') { S.edit.step = 2; render(); editView(); }
    else if (k === 'prev') { S.edit.step = 1; photo.hidden = true; ov.lat = S.edit.geo.lat; ov.lon = S.edit.geo.lon; ov.el = 55; ov.dist = 2500; overview(); render(); }
    else if (k === 'cancel') { S.edit = null; rebuild(); leave(); }
    else if (k === 'auto') {
      b.disabled = true; const t0 = b.textContent; b.textContent = 'Gleiche an …'; photo.style.visibility = 'hidden';
      try {
        const r = await autoAlign((rd, ax) => { b.textContent = `Gleiche an … ${rd + 1}/4`; });
        if (r.gain > 0.02 && r.best > 0.15) { Object.assign(S.edit.geo, r.geo); toast('Angeglichen. Prüfe mit dem Foto-Schieber und korrigiere falls nötig.'); }
        else toast('Keine sichere Übereinstimmung gefunden. Bitte von Hand ausrichten (Berge im Foto sichtbar?).');
      } finally { photo.style.visibility = ''; b.disabled = false; b.textContent = t0; editView(); render(); }
    }
    else if (k === 'save') {
      const geo = cleanGeo(S.edit.geo); if (!geo) { toast('Ausrichtung unvollständig'); return; }
      b.disabled = true;
      try { await o.onSave?.(S.edit.id, geo); const c = o.cams.find(x => x.id === S.edit.id); if (c) c.geo = geo; S.edit = null; rebuild(); toast('Webcam ausgerichtet'); enter(c.id); }
      catch (err) { b.disabled = false; toast('Nicht gespeichert: ' + (err?.message || err)); }
    }
  });
  ui.addEventListener('input', e => {
    const k = e.target.dataset.wc, v = +e.target.value;
    if (k === 'mix') setMix(v);
    else if (k === 'alpha') { S.edit.alpha = v; photo.style.opacity = String(v); }
    else if (k === 'fov') { S.edit.geo.fov = v; e.target.nextElementSibling.textContent = Math.round(v) + '°'; editView(); }
    else if (k === 'agl') { S.edit.agl = v; const g = S.edit.geo; g.h = (w.ground(g.lat, g.lon) ?? g.h) + v; e.target.nextElementSibling.textContent = v + ' m'; rebuild(); }
  });

  const ready = (async () => {
    await w.ready;
    rebuild(); overview(); render();
    loop();
    if (o.focus) { if (cleanGeo(o.cams.find(c => c.id === o.focus)?.geo)) setTimeout(() => enter(o.focus), 400); else if (o.canEdit?.(o.focus)) startEdit(o.focus); }
  })();
  const ro = new ResizeObserver(() => { w.resize(); if (S.mode === 'cam') { const p = cams.pose(S.id); if (p) { w.cam.fov = fitV(p.hfov); w.cam.updateProjectionMatrix(); } } else if (S.mode === 'edit' && S.edit.step === 2) editView(); dirty = true; });
  ro.observe(host);
  return {
    ready, welt: w, cams, state: S, enter, leave, startEdit, autoAlign,
    destroy() { S.dead = true; cancelAnimationFrame(S.raf); ro.disconnect(); cams.destroy(); w.destroy(); host.innerHTML = ''; host.classList.remove('wc-host'); }
  };
}
