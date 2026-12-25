// AFC Flugfilm: der eigene Flug als Film von 15 bis 25 Sekunden durch die echte 3D-Welt (welt3.js), mit Thermik und Wolken vom Tag.
// Regie (Kamera, Zeitraffer, Einblendungen) in flugfilm-regie.js. Hier: Szene bauen, Bild für Bild zeichnen, als Video speichern.
// Bild für Bild heisst: jedes Gerät zeigt denselben Film, beim Speichern wird jedes Bild fertig geladen gezeichnet (ruckelfrei, auch auf älteren Handys).
import * as THREE from './vendor/three/three.webgpu.js';
import { attribute, uniform, vec3, vec4, float, mix, smoothstep, positionLocal, positionWorld, cameraPosition, normalWorld, dot, abs, pow, clamp, normalize, sin, time, Discard, If } from './vendor/three/three.tsl.js';
import { Welt3 } from './welt3.js';
import { planFilm, varioRGB, FILM } from './flugfilm-regie.js';

const D2R = Math.PI / 180;
/** Bildschirmgrösse des Punkts (Anteil der Bildhöhe). */
const DOT_SIZE = 0.018;
/** Einfacher Punkt mit weissem Rand, immer gleich gross auf dem Bildschirm, nie vom Gelände verdeckt. */
function dotSprite(color) {
  const S = 128, cv = document.createElement('canvas'); cv.width = cv.height = S;
  const c = cv.getContext('2d'), m = S / 2;
  // ganz einfacher Punkt mit dünnem weissem Rand, ohne Schein (Wunsch Lars)
  c.fillStyle = '#ffffff'; c.beginPath(); c.arc(m, m, S * 0.5, 0, 7); c.fill();
  c.fillStyle = color; c.beginPath(); c.arc(m, m, S * 0.4, 0, 7); c.fill();
  const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace;
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, sizeAttenuation: false, depthTest: false, transparent: true }));
  sp.renderOrder = 10; sp.frustumCulled = false; sp.scale.setScalar(DOT_SIZE);
  return sp;
}

/* ---- Spur als Vorhang bis zum Boden mit leuchtender Oberkante, Farbe nach Steigen. Sichtbar bis uUpto (Index der Spur). */
function trackMeshes(plan, ground) {
  const { P, V } = plan.track, n = P.length, SUB = 4, m = (n - 1) * SUB + 1;
  const pos = [], col = [], sA = [], band = [], idx = [], wall = [], wcol = [], ws = [], widx = [], wk = [], gp = [], gc = [], perp = [];
  const cr = s => { const i = Math.min(n - 2, Math.floor(s)), t = s - i, p0 = P[Math.max(0, i - 1)], p1 = P[i], p2 = P[i + 1], p3 = P[Math.min(n - 1, i + 2)]; const o = []; for (let k = 0; k < 3; k++) { const m1 = (p2[k] - p0[k]) / 2, m2 = (p3[k] - p1[k]) / 2, t2 = t * t, t3 = t2 * t; o.push((2 * t3 - 3 * t2 + 1) * p1[k] + (t3 - 2 * t2 + t) * m1 + (-2 * t3 + 3 * t2) * p2[k] + (t3 - t2) * m2); } return o; };
  // Kreisen (Summe der Richtungswechsel in ±20 s): dort keinen Vorhang, sonst entsteht ein Glasrohr
  const dtp = plan.track.dtp || 5, W = Math.max(2, Math.round(20 / dtp)), hd = [], circ = [];
  for (let i = 0; i < n; i++) { const a = P[Math.max(0, i - 1)], b = P[Math.min(n - 1, i + 1)]; hd.push(Math.atan2(b[0] - a[0], -(b[2] - a[2]))); }
  for (let i = 0; i < n; i++) { let t = 0; for (let j = Math.max(1, i - W); j <= Math.min(n - 1, i + W); j++) { let d = hd[j] - hd[j - 1]; d = Math.atan2(Math.sin(d), Math.cos(d)); t += Math.abs(d); } const rate = t / D2R / ((Math.min(n - 1, i + W) - Math.max(1, i - W) + 1) * dtp), x = Math.min(1, Math.max(0, (rate - 2.5) / 3.5)); circ.push(x * x * (3 - 2 * x)); }
  const wc = [];
  for (let j = 0; j < m; j++) {
    const s = j / SUB, p = cr(s), v = V[Math.min(n - 1, Math.round(s))], c = varioRGB(v), gr = ground(p[0], p[2]) ?? p[1] - 300, g = Math.max(gr, p[1] - 320);   // Vorhang höchstens 320 m tief
    // Band: zwei Punkte (oben, unten); die Dicke kommt im Shader (wächst mit dem Abstand)
    pos.push(...p, ...p); col.push(...c, ...c); sA.push(s, s); band.push(0, 1);
    wall.push(p[0], p[1], p[2], p[0], g, p[2]); wcol.push(...c, ...c); ws.push(s, s); wk.push(0, 1);
    { const i = Math.min(n - 2, Math.floor(s)), t = s - i, cv = circ[i] * (1 - t) + circ[i + 1] * t; wc.push(cv, cv); }
    const q = cr(Math.min(n - 1, s + 0.25)), o = cr(Math.max(0, s - 0.25)), dx = q[0] - o[0], dz = q[2] - o[2], dl = Math.hypot(dx, dz) || 1;
    gp.push(p[0], gr + 4, p[2], p[0], gr + 4, p[2]); gc.push(0.04, 0.07, 0.1, 0.04, 0.07, 0.1); perp.push(-dz / dl, 0, dx / dl, -dz / dl, 0, dx / dl);
    if (j) { const a = (j - 1) * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); widx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
  }
  const uUpto = uniform(0), uBand = uniform(6), uFade = uniform(1), uWall = uniform(1);
  const mk = (P3, C3, S, K, I, wallMode, shadow = false, CI = null) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(P3, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(C3, 3));
    g.setAttribute('sIdx', new THREE.Float32BufferAttribute(S, 1)); g.setAttribute('kBand', new THREE.Float32BufferAttribute(K, 1)); if (CI) g.setAttribute('circ', new THREE.Float32BufferAttribute(CI, 1)); g.setIndex(I);
    const mat = new THREE.MeshBasicNodeMaterial({ transparent: true, side: THREE.DoubleSide, depthWrite: false, fog: wallMode || shadow });      // die Spur selbst bleibt auch weit weg klar
    const s = attribute('sIdx', 'float'), k = attribute('kBand', 'float'), c = attribute('color', 'vec3');
    // Band: Dicke wächst mit dem Abstand zur Kamera (bleibt auf dem Bildschirm etwa gleich dünn)
    // In der Übersicht eines langen Flugs (über 9 km weit weg) etwas dicker, sonst sieht man die Spur dort kaum
    const weit = positionLocal.sub(cameraPosition).length();
    if (!wallMode && !shadow) mat.positionNode = positionLocal.sub(vec3(0, k.mul(clamp(weit.mul(0.0032).max(weit.sub(9000).mul(0.0085)), 1.2, 300)), 0));
    // vorne (beim Schirm) sanft auslaufen, nichts hinter dem Schirm zeigen
    const head = float(1);   // wie weit die Spur reicht, regelt drawRange in seek() (zuverlässiger als ein Vergleich im Shader)
    mat.colorNode = wallMode ? mix(c, vec3(0.85, 0.92, 1), 0.55) : shadow ? c : c.mul(1.15);
    // nah an der Kamera durchsichtig, damit der Vorhang nie das Bild verdeckt
    const near = smoothstep(40, 220, positionWorld.sub(cameraPosition).length());
    mat.opacityNode = shadow ? float(0.42).mul(head).mul(uFade) : wallMode ? near.mul(float(1).sub(attribute('circ', 'float').mul(0.9))).mul(float(0.16).mul(pow(float(1).sub(k), float(1.6))).mul(head).mul(uFade).mul(uWall)) : smoothstep(8, 45, positionWorld.sub(cameraPosition).length()).mul(head).mul(uFade);
    if (shadow) { g.setAttribute('perp', new THREE.Float32BufferAttribute(perp, 3)); mat.positionNode = positionLocal.add(attribute('perp', 'vec3').mul(k.mul(2).sub(1)).mul(uBand).mul(0.6)); }
    const mesh = new THREE.Mesh(g, mat); mesh.frustumCulled = false; mesh.renderOrder = wallMode ? 2 : 3;
    return mesh;
  };
  const group = new THREE.Group();
  group.add(mk(wall, wcol, ws, wk, widx, true, false, wc), mk(pos, col, sA, band, idx, false), mk(gp, gc, ws, wk, widx, false, true));
  return { group, uUpto, uBand, uFade, uWall, SUB };
}

/* ---- Thermik-Säulen: weiche, leuchtende Schläuche vom Boden der Thermik bis zum Gipfel, Farbe nach Stärke. */
function columnMeshes(plan) {
  const group = new THREE.Group(), list = [];
  for (const c of plan.columns) {
    const h = Math.max(60, c.top - c.base), r = 55 + Math.min(4, c.rate) * 12;
    const geo = new THREE.CylinderGeometry(r * 0.85, r, h, 40, 16, true);
    geo.translate(0, h / 2, 0);
    const k = uniform(0), near = uniform(1), col = varioRGB(Math.min(4, c.rate + 0.6));
    const m = new THREE.MeshBasicNodeMaterial({ transparent: true, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending, fog: false });
    const vDir = normalize(cameraPosition.sub(positionWorld)), rim = float(1).sub(abs(dot(normalWorld, vDir))), y = positionLocal.y.div(h);
    const breathe = sin(time.mul(1.6).add(positionLocal.y.mul(0.02))).mul(0.12).add(0.88);
    m.colorNode = vec3(...col);
    m.opacityNode = pow(rim, float(2.0)).mul(0.38).add(0.03).mul(smoothstep(0, 0.15, y)).mul(float(1).sub(smoothstep(0.75, 1, y))).mul(k).mul(near).mul(breathe);
    const mesh = new THREE.Mesh(geo, m); mesh.position.set(c.c[0], c.base, c.c[2]); mesh.renderOrder = 4; mesh.frustumCulled = false;
    group.add(mesh); list.push({ c, k, near, r, mesh });
  }
  return { group, list };
}

/* ---- Quellwolken an der Wolkenbasis über den Bärten (nur wenn die Prognose eine Basis hatte):
   viele weiche Bällchen (Sprites) in Kuppelform, unten flach und etwas grauer, oben hell. */
let puffTex = null;
function puff() {
  if (puffTex) return puffTex;
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const x = c.getContext('2d'), g = x.createRadialGradient(64, 64, 4, 64, 64, 62);
  g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.45, 'rgba(255,255,255,.85)'); g.addColorStop(0.8, 'rgba(255,255,255,.25)'); g.addColorStop(1, 'rgba(255,255,255,0)');
  x.fillStyle = g; x.fillRect(0, 0, 128, 128);
  puffTex = new THREE.CanvasTexture(c); puffTex.colorSpace = THREE.SRGBColorSpace;
  return puffTex;
}
function cloudMeshes(plan) {
  const group = new THREE.Group();
  let seed = 11; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (const cl of plan.clouds) {
    const S = cl.size, n = 26;
    for (let i = 0; i < n; i++) {
      const a = rnd() * Math.PI * 2, rr = Math.sqrt(rnd()) * S * 0.75, hgt = (1 - rr / (S * 0.8)) * S * 0.55 * (0.5 + rnd() * 0.6);
      const sz = S * (0.35 + rnd() * 0.35);
      const shade = 0.72 + 0.28 * Math.min(1, hgt / (S * 0.45));          // unten grauer, oben hell
      const m = new THREE.SpriteNodeMaterial({ map: puff(), transparent: true, depthWrite: false, fog: true });
      m.color.setRGB(shade * 0.97, shade * 0.98, shade); m.opacity = 0.92;
      const sp = new THREE.Sprite(m); sp.scale.set(sz, sz * 0.82, 1);
      sp.position.set(cl.p[0] + Math.cos(a) * rr, cl.p[1] + Math.max(sz * 0.25, hgt), cl.p[2] + Math.sin(a) * rr); sp.renderOrder = 5;
      group.add(sp);
    }
  }
  return group;
}

/* ---- Einblendungen (2D über dem Bild). ov aus der Regie, W/H Pixel. */
const fmtInt = v => String(Math.round(v)).replace(/\B(?=(\d{3})+(?!\d))/g, '’');
const fmtDec = v => (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v).toFixed(1).replace('.', ',');
/** Leiste mit den Flugdaten (Einheiten: Bildbreite 1080). Oben bleibt Platz für den Schliessen-Knopf und die Anzeige von Instagram und Co. */
const BAR = { x: 40, y: 236, w: 1000, h: 138, bottom: 424 };
function drawBar(ctx, u, ov, cond, font) {
  const T = s => (window.AFCI18N ? window.AFCI18N.T(s) : s).toUpperCase(), min = Math.floor(ov.air / 60 + 1e-6);
  // [Beschriftung, [Zahl, Einheit, …], Breite]
  const cells = [['Flugzeit', [String(Math.floor(min / 60)), 'h', String(min % 60).padStart(2, '0'), 'm'], 1.1], ['Distanz', [ov.dist.toFixed(1).replace('.', ','), 'km'], 1], ['Höhe', [fmtInt(ov.alt), 'm'], 1.05],
    ...(ov.speed != null ? [['Tempo', [String(ov.speed), 'km/h'], 1]] : []), ['Steigen', [fmtDec(ov.vario), 'm/s'], 1.12]];
  ctx.save(); ctx.globalAlpha = ov.live; ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = 'rgba(16,24,34,.74)'; ctx.strokeStyle = 'rgba(255,255,255,.22)'; ctx.lineWidth = 2 * u;
  ctx.beginPath(); ctx.roundRect(BAR.x * u, BAR.y * u, BAR.w * u, BAR.h * u, 22 * u); ctx.fill(); ctx.stroke();
  ctx.beginPath(); ctx.roundRect(470 * u, (BAR.y + BAR.h) * u, 140 * u, (BAR.bottom - BAR.y - BAR.h) * u, [0, 0, 16 * u, 16 * u]); ctx.fill();
  ctx.fillStyle = '#fff'; ctx.textAlign = 'center'; ctx.font = `700 ${30 * u}px ${font}`; ctx.fillText('AFC', 540 * u, (BAR.bottom - 14) * u);
  const sum = cells.reduce((m, c) => m + c[2], 0), big = `700 ${58 * u}px ${cond}`, small = `600 ${31 * u}px ${cond}`;
  ctx.font = big; const dw = Math.max(...'0123456789'.split('').map(d => ctx.measureText(d).width));
  // Ziffern in gleich breiten Feldern, damit die Zahlen beim Laufen nicht zittern
  const numW = s => [...s].reduce((m, c) => m + (/\d/.test(c) ? dw : ctx.measureText(c).width), 0);
  let x = BAR.x + 14; const wAll = BAR.w - 28;
  for (const [k, v, share] of cells) {
    const w = wAll * share / sum, cx = (x + w / 2) * u; x += w;
    ctx.textAlign = 'center'; ctx.globalAlpha = ov.live * 0.8; ctx.font = `600 ${29 * u}px ${cond}`; ctx.fillText(T(k), cx, (BAR.y + 44) * u, (w - 10) * u);
    ctx.globalAlpha = ov.live;
    const parts = v.map((s, i) => { ctx.font = i % 2 ? small : big; return { s, unit: i % 2 === 1, w: i % 2 ? ctx.measureText(s).width : numW(s) }; });
    const gapU = 6 * u, gapN = 12 * u, tot = parts.reduce((m, p, i) => m + p.w + (i ? (p.unit ? gapU : gapN) : 0), 0);
    let px = cx - tot / 2; ctx.textAlign = 'left';
    parts.forEach((p, i) => {
      if (i) px += p.unit ? gapU : gapN;
      ctx.font = p.unit ? small : big; ctx.globalAlpha = ov.live * (p.unit ? 0.8 : 1);
      if (p.unit) { ctx.fillText(p.s, px, (BAR.y + 108) * u); px += p.w; return; }
      for (const c of p.s) { const d = /\d/.test(c), cw = ctx.measureText(c).width; ctx.fillText(c, px + (d ? (dw - cw) / 2 : 0), (BAR.y + 108) * u); px += d ? dw : cw; }
    });
  }
  ctx.restore();
}
/** Kleines Wasserzeichen im exportierten Video, unten rechts: Schirm-Zeichen und «AFC», halb durchsichtig. */
function drawMark(ctx, W, H, a, font = 'Barlow, system-ui, sans-serif') {
  if (a <= 0) return;
  const u = W / 1080, x = 1080 - 176, y = H / u - 118;
  ctx.save(); ctx.scale(u, u); ctx.globalAlpha = 0.78 * a; ctx.shadowColor = 'rgba(0,0,0,.6)'; ctx.shadowBlur = 10 * u;
  ctx.strokeStyle = ctx.fillStyle = '#fff'; ctx.lineCap = 'butt';
  ctx.lineWidth = 6; ctx.beginPath(); ctx.arc(x, y, 21, Math.PI, 2 * Math.PI); ctx.stroke();
  ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(x - 14, y - 11); ctx.lineTo(x, y + 16); ctx.lineTo(x + 14, y - 11); ctx.stroke();
  ctx.beginPath(); ctx.arc(x, y + 16, 4.5, 0, 2 * Math.PI); ctx.fill();
  ctx.font = `700 40px ${font}`; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic'; ctx.fillText('AFC', x + 36, y + 14);
  ctx.restore();
}
function drawOverlay(ctx, W, H, fr, info, plan, lift = 0) {
  const ov = fr.ov, u = W / 1080, font = info.font || 'Barlow, system-ui, sans-serif', cond = info.fontCond || `'Barlow Condensed', ${font}`;
  ctx.save(); ctx.textBaseline = 'alphabetic';
  const shade = (y0, y1, a) => { const g = ctx.createLinearGradient(0, y0, 0, y1); g.addColorStop(0, `rgba(6,14,24,${a})`); g.addColorStop(1, 'rgba(6,14,24,0)'); ctx.fillStyle = g; ctx.fillRect(0, Math.min(y0, y1), W, Math.abs(y1 - y0)); };
  const txt = (s, x, y, size, w = 600, a = 1, al = 'left', f = font) => { ctx.globalAlpha = a; ctx.font = `${w} ${size * u}px ${f}`; ctx.textAlign = al; ctx.fillStyle = '#fff'; ctx.shadowColor = 'rgba(0,0,0,.45)'; ctx.shadowBlur = 10 * u; ctx.fillText(window.AFCI18N ? window.AFCI18N.T(String(s)) : s, x, y); ctx.shadowBlur = 0; ctx.globalAlpha = 1; };
  const panel = (x, y, w, h, r, a, fill = 'rgba(8,16,28,.62)') => { ctx.globalAlpha = a; ctx.fillStyle = fill; ctx.beginPath(); ctx.roundRect(x * u, y * u, w * u, h * u, r * u); ctx.fill(); ctx.globalAlpha = 1; };
  const HU = H / u;                                         // Bildhöhe in den Einheiten der Breite 1080
  // Name über dem Punkt, senkrecht wie ein Fähnchen; liegt der Punkt zu weit oben, hängt es darunter
  if (info.name && info.dot && fr.g.vis > 0.02) {
    const x = info.dot[0] * W, y = info.dot[1] * H, w = 58 * u, gap = 28 * u, tip = 13 * u;
    ctx.font = `700 ${36 * u}px ${font}`;
    const h = ctx.measureText(info.name).width + 40 * u, up = y - gap - tip - h > BAR.bottom * u ? -1 : 1, y0 = y + up * (gap + tip);
    ctx.globalAlpha = fr.g.vis; ctx.fillStyle = 'rgba(10,14,20,.94)';
    ctx.beginPath(); ctx.roundRect(x - w / 2, up < 0 ? y0 - h : y0, w, h, 10 * u); ctx.fill();
    ctx.beginPath(); ctx.moveTo(x - tip, y0 + up); ctx.lineTo(x + tip, y0 + up); ctx.lineTo(x, y + up * gap); ctx.closePath(); ctx.fill();
    ctx.save(); ctx.translate(x, y0 + up * h / 2); ctx.rotate(-Math.PI / 2); ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillStyle = '#fff'; ctx.fillText(info.name, 0, 2 * u); ctx.restore();
    ctx.globalAlpha = 1;
  }
  // Flugdaten in Echtzeit: Leiste oben
  if (ov.live > 0) drawBar(ctx, u, ov, cond, font);
  // Titel
  if (ov.title > 0) {
    const dy = (1 - ov.title) * 30 * u;
    ctx.globalAlpha = 1; { const g = ctx.createLinearGradient(0, 400 * u, 0, 760 * u); g.addColorStop(0, 'rgba(6,14,24,0)'); g.addColorStop(0.45, `rgba(6,14,24,${0.42 * ov.title})`); g.addColorStop(1, 'rgba(6,14,24,0)'); ctx.fillStyle = g; ctx.fillRect(0, 400 * u, W, 360 * u); }
    txt('FLUGFILM', 80 * u, 505 * u - dy, 30, 700, ov.title * 0.85, 'left', cond);
    txt(info.site || 'Mein Flug', 80 * u, 585 * u - dy, 76, 700, ov.title);
    txt(info.when || '', 80 * u, 645 * u - dy, 38, 500, ov.title * 0.9);
  }
  // stärkste Thermik und höchster Punkt: unten links, dort verdecken sie weder Leiste noch Punkt
  const by = HU - 560;
  if (ov.thermal > 0 && plan.thermal) {
    const a = ov.thermal;
    panel(60, by, 560, 170, 26, a * 0.9);
    txt('BESTER BART', 94 * u, (by + 52) * u, 26, 700, a * 0.8, 'left', cond);
    txt(fmtDec(plan.thermal.rate) + ' m/s', 94 * u, (by + 128) * u, 70, 700, a, 'left', cond);
    txt('+' + fmtInt(ov.thermalGain) + ' m', 586 * u, (by + 128) * u, 44, 600, a * 0.9, 'right', cond);
  }
  if (ov.top > 0) {
    const a = ov.top;
    panel(60, by, 400, 170, 26, a * 0.9);
    txt('HÖCHSTER PUNKT', 94 * u, (by + 52) * u, 26, 700, a * 0.8, 'left', cond);
    txt(fmtInt(plan.stats.maxAlt) + ' m', 94 * u, (by + 128) * u, 70, 700, a, 'left', cond);
  }
  // Abspann
  if (ov.end > 0) {
    const a = ov.end, s = plan.stats, E = H - lift * u;     // lift: in der App über den Knöpfen, im Video ganz unten
    shade(H, E - 860 * u, 0.78 * a);
    const dy = (1 - a) * 40 * u;
    txt(info.site || 'Mein Flug', 80 * u, E - 640 * u + dy, 64, 700, a);
    txt(info.when || '', 80 * u, E - 585 * u + dy, 34, 500, a * 0.85);
    const cells = [['DAUER', s.dur >= 60 ? `${Math.floor(s.dur / 60)}:${String(s.dur % 60).padStart(2, '0')} h` : `${s.dur} min`], ['STRECKE', `${String(s.km).replace('.', ',')} km`], ['MAX. HÖHE', `${fmtInt(s.maxAlt)} m`], ['BESTES STEIGEN', `${fmtDec(s.climb)} m/s`]];
    cells.forEach(([k, v], i) => {
      const x = 80 * u + (i % 2) * 470 * u, y = E - 450 * u + Math.floor(i / 2) * 170 * u + dy;
      txt(k, x, y, 26, 700, a * 0.75, 'left', cond); txt(v, x, y + 66 * u, 64, 700, a, 'left', cond);
    });
    txt('AFC · Advanced Flight Check', 80 * u, E - 90 * u + dy, 28, 600, a * 0.7);
    txt('Gelände © swisstopo', W - 80 * u, E - 90 * u + dy, 22, 500, a * 0.55, 'right');
  }
  ctx.restore();
}

/**
 * Flugfilm in host. flight: Flug aus dem Flugbuch ({ track: { line, thermals, climbMax }, durMin, date, start, siteName, km, maxAlt, afcFc }).
 * o: { webgl (WebGL2 erzwingen), base ('/welt'), name (Vorname über dem Punkt), speeds (Tempo je Spurpunkt aus der Original-IGC), onProgress(text, k) }.
 * Methoden: ready (Promise), play(), pause(), seek(t), exportVideo({ width, height, onProgress }) -> Blob (MP4), destroy().
 */
export class FlugFilm {
  constructor(host, flight, o = {}) {
    this.host = host; this.f = flight; this.o = o;
    const tr = flight.track || {}, line = tr.line;
    if (!Array.isArray(line) || line.length < 3) throw new Error('Zu diesem Flug gibt es keine Spur.');
    host.classList.add('ff-host');
    this.stage = document.createElement('div'); this.stage.className = 'ff-stage'; host.appendChild(this.stage);
    this.ov = document.createElement('canvas'); this.ov.className = 'ff-ov'; host.appendChild(this.ov);
    const lat0 = line[0][0], lon0 = line[0][1];
    // Handy: etwas gröbere Kacheln (halber Grafikspeicher, gleich ruhiges Bild), Rechner fein
    const phone = typeof innerWidth !== 'undefined' && innerWidth < 700;
    this.w = new Welt3(this.stage, { lat: lat0, lon: lon0, base: o.base || '/welt', webgl: !!o.webgl, fov: 46, tau: o.tau || (phone ? 1.5 : 1.1), maxTiles: o.maxTiles });
    const t0 = Date.parse(`${flight.date}T${flight.start || '13:00'}:00`);
    this.t0 = Number.isFinite(t0) ? t0 : Date.now();
    this.w.setSun(this.t0);
    this.info = {
      name: String(o.name || '').trim().slice(0, 14),
      site: flight.siteName || 'Mein Flug',
      when: (() => { try { return new Date(this.t0).toLocaleDateString('de-CH', { day: 'numeric', month: 'long', year: 'numeric' }) + (flight.start ? ' · ' + flight.start + ' Uhr' : ''); } catch { return flight.date || ''; } })()
    };
    try { const cs = getComputedStyle(document.documentElement); const fb = cs.getPropertyValue('--f-body').trim(); if (fb) this.info.font = fb; } catch { /* Standardschrift */ }
    this.t = 0; this.playing = false;
    this.ready = this._init();
  }
  async _init() {
    const w = this.w, f = this.f, tr = f.track, line = tr.line, prog = this.o.onProgress || (() => {});
    prog('Welt laden', 0.05);
    await w.ready;
    // Schriften der Einblendungen laden, sonst haben die ersten Bilder eine Ersatzschrift
    if (document.fonts?.load) await Promise.race([Promise.all(["700 40px 'Barlow Condensed'", "600 40px 'Barlow Condensed'", '700 40px Barlow', '500 40px Barlow'].map(x => document.fonts.load(x))).catch(() => {}), new Promise(r => setTimeout(r, 3000))]);
    // Gelände entlang der Spur: grob für die Übersicht, fein dort, wo die Kamera nah ist
    const AW = w.AW, pts = line.filter((_, i) => i % Math.max(1, Math.floor(line.length / 24)) === 0).concat([line[line.length - 1]]);
    let k = 0;
    for (const p of pts) { await w.w.prefetch(p[0], p[1], 1800, 7, 4000); prog('Welt laden', 0.05 + 0.3 * (++k / pts.length)); }
    const ground = (x, z) => { const la = this.w.lat - z / 111320, lo = this.w.lon + x / this.w.mLon; return w.w.height(la, lo); };
    this.ground = ground;
    // Ohne Gelände gäbe es nur weissen Himmel: lieber ehrlich sagen, warum es nicht geht
    const ohne = pts.filter(p => !w.w.covers(p[0], p[1]) || w.w.height(p[0], p[1]) == null).length;
    if (ohne > pts.length / 2) {
      const da = w.w.covers(line[0][0], line[0][1]) && w.w.root.st !== 2;   // Schweiz, aber nicht einmal die gröbste Kachel ist da: Ladefehler
      throw Object.assign(new Error(da ? 'Das Gelände liess sich nicht laden. Versuche es in einer Minute nochmals.' : 'Die echte 3D-Welt gibt es bisher nur in der Schweiz.'), { ohneWelt: !da });
    }
    const host = this.host, aspect = Math.max(0.3, host.clientWidth / Math.max(1, host.clientHeight)) || 9 / 16;
    this.plan = planFilm({ line, durMin: f.durMin, speeds: this.o.speeds, thermals: tr.thermals, km: f.km, maxAlt: f.maxAlt, climbMax: tr.climbMax, fc: f.afcFc }, { ground, fovV: 46, aspect: this.o.aspect || aspect });
    this._scene();
    // Jedes Bild des Films schon vorher scharf: die Kamerafahrt ist bekannt, also genau die Kacheln laden, die sie braucht
    // Zuerst die ersten 3 Sekunden ganz scharf (dann startet der Film), den Rest lädt der Vorlauf im Hintergrund weiter,
    // immer ein gutes Stück vor der laufenden Stelle.
    const cams = this.plan.frames.map(fr => ({ eye: fr.eye, target: fr.target })).filter((_, i) => i % 3 === 0);
    const head = Math.ceil(3 * this.plan.FPS / 3);
    await w.warmPath(cams.slice(0, head), { timeout: this.o.warmTimeout ?? 15000, onProgress: k => prog('Welt laden', 0.35 + 0.63 * k) });
    this.warming = (async () => { for (let i = head; i < cams.length && !this._dead && !w.warmFull && !this._exporting; i += head) await w.warmPath(cams.slice(i, i + head), { timeout: 15000, bg: true }); })();
    prog('Bereit', 1);
    this.seek(0);
    return true;
  }
  _scene() {
    const S = this.w.scene, plan = this.plan;
    this.trk = trackMeshes(plan, this.ground); S.add(this.trk.group);
    this.cols = columnMeshes(plan); S.add(this.cols.group);
    this.clouds = cloudMeshes(plan); S.add(this.clouds);
    // Der eigene Schirm als klarer Punkt (gleich gross auf dem Bildschirm, wie in anderen Flug-Apps)
    const g = this.glider = dotSprite('#ff5a36');
    S.add(g);
  }
  /** Bild zur Filmzeit t (s) einstellen (noch nicht zeichnen). */
  seek(t) {
    if (!this.plan) return;
    const P = this.plan, N = P.N;
    this.t = Math.min(P.T, Math.max(0, t));
    const fi = Math.min(N - 1, this.t * P.FPS), i = Math.floor(fi), j = Math.min(N - 1, i + 1), a = fi - i, A = P.frames[i], B = P.frames[j];
    const L = (x, y) => x + (y - x) * a, L3 = (x, y) => [L(x[0], y[0]), L(x[1], y[1]), L(x[2], y[2])];
    const fr = this.fr = { ...A, eye: L3(A.eye, B.eye), target: L3(A.target, B.target), g: { ...A.g, p: L3(A.g.p, B.g.p), scale: L(A.g.scale, B.g.scale), bank: L(A.g.bank, B.g.bank) }, upto: L(A.upto, B.upto) };
    this.w.setCamera(fr.eye, fr.target);
    // Schirm
    const g = this.glider, gs = fr.g;
    g.position.set(gs.p[0], gs.p[1], gs.p[2]); g.visible = gs.vis > 0.02;
    g.scale.setScalar(DOT_SIZE);
    // Spur, Bärte
    this.trk.uUpto.value = fr.upto + 0.0001;
    { const cnt = Math.max(0, Math.round(fr.upto * this.trk.SUB)) * 6; for (const m of this.trk.group.children) m.geometry.setDrawRange(0, cnt); }
    const d = Math.hypot(fr.eye[0] - gs.p[0], fr.eye[1] - gs.p[1], fr.eye[2] - gs.p[2]);
    const camD = Math.hypot(fr.eye[0] - fr.target[0], fr.eye[1] - fr.target[1], fr.eye[2] - fr.target[2]);
    this.trk.uWall.value = Math.max(0, Math.min(1, (2600 - camD) / 1400));      // Vorhang nur aus der Nähe, in der Übersicht nur die Linie
    this.trk.uBand.value = Math.max(2.5, Math.hypot(fr.eye[0] - fr.target[0], fr.eye[1] - fr.target[1], fr.eye[2] - fr.target[2]) * 0.0042);
    for (const c of this.cols.list) {
      c.k.value = Math.max(0, Math.min(1, (fr.upto - c.c.s + 2) / 6));
      // Kamera nahe an oder in der Säule: ausblenden, sonst füllt ein Glasrohr das Bild
      const dA = Math.hypot(fr.eye[0] - c.c.c[0], fr.eye[2] - c.c.c[2]);
      c.near.value = Math.max(0, Math.min(1, (dA - c.r * 1.4) / (c.r * 2.5)));
    }
    this.w.setSun(this.t0 + (P.track.dtp * fr.s) * 1000);
  }
  /** Lage des Punkts im Bild (0..1 von links und oben) nach dem Zeichnen, null = nicht im Bild. */
  _dot() {
    const v = new THREE.Vector3(...this.fr.g.p).project(this.w.cam);
    this.info.dot = v.z < 1 && Math.abs(v.x) < 1.05 && Math.abs(v.y) < 1.05 ? [(v.x + 1) / 2, (1 - v.y) / 2] : null;
  }
  async renderFrame() {
    const busy = await this.w.render();
    this._overlay(this.ov, this.host.clientWidth, this.host.clientHeight, devicePixelRatio || 1);
    return busy;
  }
  _overlay(cv, cssW, cssH, dpr) {
    const W = Math.round(cssW * dpr), H = Math.round(cssH * dpr);
    if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H; }
    const ctx = cv.getContext('2d'); ctx.clearRect(0, 0, W, H);
    // Einblendungen sind für 1080 Breite gesetzt; im Querformat schmaler Streifen wie im Hochformat
    this._dot();
    drawOverlay(ctx, W, H, this.fr, this.info, this.plan, 270);
  }
  play() {
    if (this.playing || !this.plan) return;
    this.playing = true;
    this.w.buildPerFrame = 2;                   // beim Abspielen wenige neue Netze je Bild, sonst stockt es
    let last = performance.now();
    const step = async now => {
      if (!this.playing) return;
      this.t += Math.min(0.1, (now - last) / 1000); last = now;
      if (this.t >= this.plan.T) { this.t = this.plan.T; this.playing = false; this.o.onEnd?.(); }
      this.seek(this.t); await this.renderFrame();
      if (this.playing) this.raf = requestAnimationFrame(step);
    };
    this.raf = requestAnimationFrame(step);
  }
  pause() { this.playing = false; this.w.buildPerFrame = 0; cancelAnimationFrame(this.raf); }
  /**
   * Video Bild für Bild: jedes Bild wird erst gezeichnet, wenn das Gelände dafür geladen ist. MP4 (H.264) mit WebCodecs,
   * sonst Aufnahme in Echtzeit (MediaRecorder). 1080 × 1920, am Computer mit 60 Bildern pro Sekunde wie in der App, auf dem Handy mit 30.
   * Ergebnis: Blob.
   */
  async exportVideo({ width = 1080, height = 1920, onProgress = () => {}, maxWait = 2500 } = {}) {
    this.pause();
    // Speicher: Vorlauf beenden, alte Kacheln, Häuser und Bäume wieder wegräumen lassen (sonst beendet das iPhone die Seite)
    this._exporting = true;
    await this.warming;
    const W3 = this.w, capKeep = W3.cap, keepX = W3.keepExtras;
    W3.keepExtras = false; W3.cap = W3.phone ? 320 : 600;
    const P = this.plan, r = this.w.renderer, cv = r.domElement;
    const keep = { pr: r.getPixelRatio(), w: this.host.clientWidth, h: this.host.clientHeight };
    const out = document.createElement('canvas'); out.width = width; out.height = height;
    const ctx = out.getContext('2d');
    const ovc = document.createElement('canvas');
    // Zeichenfläche auf Videogrösse (sichtbar bleibt sie verkleinert)
    // feste Videogrösse: die laufende Auflösungsregelung von Welt3 (_adapt) solange aus
    const adaptKeep = this.w._adapt; this.w._adapt = () => {};
    // Handy: Landschaft mit 864 × 1536 rechnen (mehr als sein Bildschirm zeigt, schont den Grafikspeicher), Schrift und Linien voll scharf
    const q3 = W3.phone ? 0.8 : 1;
    r.setPixelRatio(1); r.setSize(Math.round(width * q3), Math.round(height * q3), false); this.w.cam.aspect = width / height; this.w.cam.updateProjectionMatrix();
    cv.style.width = '100%'; cv.style.height = '100%'; cv.style.objectFit = 'contain';
    const tauKeep = this.w.tau; this.w.tau = W3.phone ? tauKeep : Math.min(tauKeep, 1.0);
    // bestes Format, das dieses Gerät kodieren kann
    const wahl = [...(W3.phone ? [] : [{ codec: 'avc1.64002a', fps: 60, bitrate: 24e6 }]), { codec: 'avc1.640028', fps: P.FPS, bitrate: 14e6 }];
    let fmt = null;
    for (const c of typeof VideoEncoder === 'function' ? wahl : []) {
      if (await VideoEncoder.isConfigSupported?.({ codec: c.codec, width, height, bitrate: c.bitrate, framerate: c.fps }).then(x => x.supported).catch(() => false)) { fmt = c; break; }
    }
    const fps = fmt?.fps || P.FPS, N = Math.round(P.T * fps);
    let blob;
    try {
      if (fmt) {
        const { Muxer, ArrayBufferTarget } = await import('./vendor/mp4-muxer/mp4-muxer.mjs');
        const target = new ArrayBufferTarget();
        const muxer = new Muxer({ target, video: { codec: 'avc', width, height, frameRate: fps }, fastStart: 'in-memory' });
        let err = null;
        const enc = new VideoEncoder({ output: (chunk, meta) => muxer.addVideoChunk(chunk, meta), error: e => { err = e; } });
        enc.configure({ codec: fmt.codec, width, height, bitrate: fmt.bitrate, framerate: fps, latencyMode: 'quality' });
        for (let i = 0; i < N; i++) {
          if (err) throw err;
          if (this._abort) { enc.close(); throw new DOMException('Abgebrochen', 'AbortError'); }
          await this._frameReady(i / fps, maxWait);
          this._compose(ctx, ovc, width, height);
          const vf = new VideoFrame(out, { timestamp: Math.round(i * 1e6 / fps), duration: Math.round(1e6 / fps) });
          enc.encode(vf, { keyFrame: i % (fps * 2) === 0 }); vf.close();
          while (enc.encodeQueueSize > 4) await new Promise(res => setTimeout(res, 5));
          onProgress((i + 1) / N);
        }
        await enc.flush(); enc.close(); muxer.finalize();
        blob = new Blob([target.buffer], { type: 'video/mp4' });
      } else {
        // Rückfall: Aufnahme in Echtzeit, Bilder trotzdem fertig geladen (die Aufnahme pausiert zwischen den Bildern nicht, daher vorher laden)
        const types = ['video/mp4;codecs=avc1', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm'];
        const type = types.find(t => window.MediaRecorder?.isTypeSupported?.(t)) || '';
        const stream = out.captureStream(0), track = stream.getVideoTracks()[0];
        const rec = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: 14e6 }), parts = [];
        rec.ondataavailable = e => e.data.size && parts.push(e.data);
        const done = new Promise(res => { rec.onstop = res; });
        rec.start();
        for (let i = 0; i < N; i++) {
          if (this._abort) { rec.stop(); throw new DOMException('Abgebrochen', 'AbortError'); }
          const t0 = performance.now();
          await this._frameReady(i / fps, maxWait);
          this._compose(ctx, ovc, width, height); track.requestFrame?.();
          const wait = 1000 / fps - (performance.now() - t0); if (wait > 0) await new Promise(res => setTimeout(res, wait));
          onProgress((i + 1) / N);
        }
        rec.stop(); await done;
        blob = new Blob(parts, { type: type.split(';')[0] || 'video/webm' });
      }
    } finally {
      this._exporting = false; W3.cap = capKeep; W3.keepExtras = keepX;
      this.w.tau = tauKeep; this.w._adapt = adaptKeep; r.setPixelRatio(keep.pr); this.w.resize(); cv.style.objectFit = '';
      this.seek(this.t); this.renderFrame();
    }
    return blob;
  }
  async _frameReady(t, maxWait) {
    this.seek(t);
    const t0 = performance.now();
    let busy = await this.w.render(), idle = 0;
    while ((busy || idle < 1) && performance.now() - t0 < maxWait) { await new Promise(r => setTimeout(r, busy ? 30 : 0)); busy = await this.w.render(); idle = busy ? 0 : idle + 1; }
  }
  _compose(ctx, ovc, W, H) {
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(this.w.renderer.domElement, 0, 0, W, H);
    if (ovc.width !== W || ovc.height !== H) { ovc.width = W; ovc.height = H; }
    const o = ovc.getContext('2d'); o.clearRect(0, 0, W, H);
    this._dot();
    drawOverlay(o, W, H, this.fr, this.info, this.plan);
    drawMark(o, W, H, 1 - this.fr.ov.end, this.info.font);      // im Abspann steht AFC schon unten links
    ctx.drawImage(ovc, 0, 0);
  }
  destroy() { this._dead = true; this.pause(); this.w.destroy(); this.stage.remove(); this.ov.remove(); this.host.classList.remove('ff-host'); }
}

export { FILM };
