// AFC Flugfilm, Regie: plant aus einer Flugspur einen 15-Sekunden-Film (Kamerafahrt, Zeitraffer, Einblendungen).
// Kennt weder WebGL noch das DOM: rechnet nur Zahlen, damit es in Node getestet werden kann und jedes Gerät denselben Film zeigt.
// Koordinaten wie in der Welt (welt3.js): x Osten, y Höhe über Meer, z Süden, Meter ab dem Startpunkt.

const D2R = Math.PI / 180, M_LAT = 111320;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const lerp = (a, b, t) => a + (b - a) * t;
const ease = t => { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); };
const easeIO = t => { t = clamp(t, 0, 1); return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2; };
const v3 = {
  add: (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]], sub: (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]],
  mul: (a, s) => [a[0] * s, a[1] * s, a[2] * s], len: a => Math.hypot(a[0], a[1], a[2]),
  mix: (a, b, t) => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)]
};

export const FILM = { T: 15, FPS: 30 };

/** Örtliches System um (lat0, lon0) wie Welt3.toLocal. */
export function localFrame(lat0, lon0) {
  const mLon = M_LAT * Math.cos(lat0 * D2R);
  return { lat0, lon0, mLon, to: (lat, lon, h = 0) => [(lon - lon0) * mLon, h, -(lat - lat0) * M_LAT], back: (x, z) => [lat0 - z / M_LAT, lon0 + x / mLon] };
}

/** Catmull-Rom (zentripetal) durch die Punkte P zur Zeit s (Index als Kommazahl). */
function cr(P, s) {
  const n = P.length, i = clamp(Math.floor(s), 0, n - 2), t = clamp(s - i, 0, 1);
  const p0 = P[Math.max(0, i - 1)], p1 = P[i], p2 = P[i + 1], p3 = P[Math.min(n - 1, i + 2)];
  const out = [0, 0, 0];
  for (let k = 0; k < 3; k++) {
    const m1 = (p2[k] - p0[k]) / 2, m2 = (p3[k] - p1[k]) / 2, t2 = t * t, t3 = t2 * t;
    out[k] = (2 * t3 - 3 * t2 + 1) * p1[k] + (t3 - 2 * t2 + t) * m1 + (-2 * t3 + 3 * t2) * p2[k] + (t3 - t2) * m2;
  }
  return out;
}

/** Steigen (m/s) je Punkt, über ±win Sekunden gemittelt. */
function varioOf(P, dtp, win = 20) {
  const k = Math.max(1, Math.round(win / dtp / 2));
  return P.map((_, i) => { const a = Math.max(0, i - k), b = Math.min(P.length - 1, i + k); return b > a ? (P[b][1] - P[a][1]) / ((b - a) * dtp) : 0; });
}

/** Stärkste Thermik als Zeitfenster der Spur (Indizes), aus den Thermiken der IGC-Auswertung oder selbst gesucht. */
export function bestThermal(P, V, thermals, F, dtp) {
  const cand = (thermals || []).filter(t => Number.isFinite(t.lat) && Number.isFinite(t.alt) && Number.isFinite(t.base) && t.alt - t.base >= 80)
    .map(t => ({ ...t, c: F.to(t.lat, t.lon) })).sort((a, b) => (b.gain || b.alt - b.base) - (a.gain || a.alt - a.base));
  for (const t of cand) {
    // Punkte nahe der Thermik zwischen Basis und Gipfel, zusammenhängend um den höchsten Punkt
    const near = i => Math.hypot(P[i][0] - t.c[0], P[i][2] - t.c[2]) < 450 && P[i][1] >= t.base - 40 && P[i][1] <= t.alt + 40;
    let top = -1;
    for (let i = 0; i < P.length; i++) if (near(i) && (top < 0 || P[i][1] > P[top][1])) top = i;
    if (top < 0) continue;
    let a = top, b = top;
    while (a > 0 && near(a - 1)) a--;
    while (b < P.length - 1 && near(b + 1) && P[b + 1][1] >= P[b][1] - 30) b++;
    if ((top - a) * dtp < 40) continue;
    const rate = (P[top][1] - P[a][1]) / Math.max(1, (top - a) * dtp);
    return { a, b: top, c: [t.c[0], 0, t.c[2]], base: P[a][1], top: P[top][1], rate: Math.round((t.rate || rate) * 10) / 10 };
  }
  // ohne Angaben: längstes Stück mit Steigen über 0,7 m/s
  let best = null;
  for (let i = 0; i < V.length;) {
    if (V[i] <= 0.7) { i++; continue; }
    let j = i; while (j < V.length - 1 && V[j + 1] > 0.3) j++;
    const gain = P[j][1] - P[i][1];
    if (gain >= 80 && (j - i) * dtp >= 40 && (!best || gain > best.gain)) best = { a: i, b: j, gain };
    i = j + 1;
  }
  if (!best) return null;
  const seg = P.slice(best.a, best.b + 1), c = [seg.reduce((s, p) => s + p[0], 0) / seg.length, 0, seg.reduce((s, p) => s + p[2], 0) / seg.length];
  return { a: best.a, b: best.b, c, base: P[best.a][1], top: P[best.b][1], rate: Math.round(best.gain / ((best.b - best.a) * dtp) * 10) / 10 };
}

/** Monotone Zeitabbildung Filmzeit -> Flugzeit durch Stützpunkte (Fritsch-Carlson), damit der Zeitraffer weich anzieht und bremst. */
function monotone(knots) {
  const n = knots.length, x = knots.map(k => k[0]), y = knots.map(k => k[1]);
  const d = [], m = new Array(n).fill(0);
  for (let i = 0; i < n - 1; i++) d.push((y[i + 1] - y[i]) / Math.max(1e-6, x[i + 1] - x[i]));
  m[0] = d[0]; m[n - 1] = d[n - 2];
  for (let i = 1; i < n - 1; i++) m[i] = d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) / 2;
  for (let i = 0; i < n - 1; i++) {
    if (d[i] === 0) { m[i] = m[i + 1] = 0; continue; }
    const a = m[i] / d[i], b = m[i + 1] / d[i], s = a * a + b * b;
    if (s > 9) { const t = 3 / Math.sqrt(s); m[i] = t * a * d[i]; m[i + 1] = t * b * d[i]; }
  }
  return t => {
    if (t <= x[0]) return y[0];
    if (t >= x[n - 1]) return y[n - 1];
    let i = 0; while (t > x[i + 1]) i++;
    const h = x[i + 1] - x[i], s = (t - x[i]) / h, s2 = s * s, s3 = s2 * s;
    return (2 * s3 - 3 * s2 + 1) * y[i] + (s3 - 2 * s2 + s) * h * m[i] + (-2 * s3 + 3 * s2) * y[i + 1] + (s3 - s2) * h * m[i + 1];
  };
}

/** Nullphasen-Glättung (vorwärts und rückwärts) einer Reihe von Vektoren; k = Anteil je Bild. */
function smoothSeries(A, k) {
  const out = A.map(a => a.slice());
  for (let pass = 0; pass < 2; pass++) {
    for (let i = 1; i < out.length; i++) for (let c = 0; c < 3; c++) out[i][c] = lerp(out[i - 1][c], out[i][c], k);
    for (let i = out.length - 2; i >= 0; i--) for (let c = 0; c < 3; c++) out[i][c] = lerp(out[i + 1][c], out[i][c], k);
  }
  return out;
}

/**
 * Tempo über Grund (km/h) je Punkt. speeds: aus der Original-IGC (analyzeIgc), sonst aus der vereinfachten Spur gerechnet.
 * Liegen deren Punkte weiter als 10 s auseinander, schneidet sie beim Kreisen ab und das Tempo wäre zu klein: dann null (nicht zeigen).
 */
export function speedOf(P, dtp, speeds) {
  if (Array.isArray(speeds) && speeds.length === P.length && speeds.every(Number.isFinite)) return speeds;
  if (dtp > 10) return null;
  const k = Math.max(1, Math.round(6 / dtp));
  return P.map((_, i) => {
    const a = Math.max(0, i - k), b = Math.min(P.length - 1, i + k);
    let w = 0; for (let j = a + 1; j <= b; j++) w += Math.hypot(P[j][0] - P[j - 1][0], P[j][2] - P[j - 1][2]);
    return w / ((b - a) * dtp) * 3.6;
  });
}

/**
 * Film planen. f: { line: [[lat, lon, alt], …], durMin, speeds, thermals, date, start, siteName, km, maxAlt, climbMax, fc: { base } }.
 * o: { ground(x, z) -> Höhe (m) oder null, fovV (Grad), aspect (Breite/Höhe), T, FPS }.
 * Ergebnis: { F, frames: [{ t, g: { p, head, bank, scale }, eye, target, fov, upto, ov }], thermal, clouds, stats, track: { P, V } }.
 */
export function planFilm(f, o = {}) {
  const T = o.T || FILM.T, FPS = o.FPS || FILM.FPS, N = Math.round(T * FPS), fovV = o.fovV || 46, aspect = o.aspect || 9 / 16;
  const line = (f.line || []).filter(p => Number.isFinite(p[0]) && Number.isFinite(p[1]) && Number.isFinite(p[2]));
  if (line.length < 3) throw new Error('Flugfilm: Spur zu kurz');
  const F = localFrame(line[0][0], line[0][1]);
  const P = line.map(p => F.to(p[0], p[1], p[2])), n = P.length;
  const dur = Math.max(60, (f.durMin || 0) * 60 || n * 10), dtp = dur / (n - 1);
  const V = varioOf(P, dtp), Sp = speedOf(P, dtp, f.speeds);
  const groundRaw = o.ground || (() => null);
  const ground = (x, z) => { const g = groundRaw(x, z); return Number.isFinite(g) ? g : null; };
  const th = bestThermal(P, V, f.thermals, F, dtp);

  // --- Zeitraffer: Filmzeit -> Index (Kommazahl) in der Spur
  let sTake = Math.min(n - 1, Math.max(2, Math.round(Math.min(90, dur * 0.08) / dtp)));
  if (th && th.a >= 4 && th.a <= sTake + 1) sTake = th.a - 2;      // gleich nach dem Start in den Bart: Startaufnahme kürzer
  const sLand = Math.max(sTake + 2, n - 1 - Math.round(Math.min(150, dur * 0.12) / dtp));
  const B0 = 2.0, C0 = 4.0, D0 = 10.6, E0 = 12.6, U1 = 13.6;      // Abschnitte (s): Anflug, Start, Flug, Übersicht, Landung und Abspann
  const knots = [[0, 0], [B0, 0], [C0, sTake]];
  let thFilm = null;
  if (th && th.a > sTake + 1 && th.b < sLand - 1) {
    // die stärkste Thermik bekommt 2,4 s, der Rest nach Flugzeit
    const len = 2.4, rest = (D0 - C0) - len, before = th.a - sTake, after = sLand - th.b, k = rest / Math.max(1, before + after);
    const ta = C0 + before * k, tb = ta + len;
    knots.push([ta, th.a], [tb, th.b]);
    thFilm = { t0: ta, t1: tb };
  }
  knots.push([D0, sLand], [E0, n - 1 - (n - 1 - sLand) * 0.25], [U1, n - 1], [T, n - 1]);
  const sAt = monotone(knots);

  // --- Schirm: Lage, Kurs und Querlage aus der geglätteten Spur
  const posAt = s => cr(P, clamp(s, 0, n - 1));
  const headAt = s => { const a = posAt(s - 0.5), b = posAt(s + 0.5); return Math.atan2(b[0] - a[0], -(b[2] - a[2])); };   // Kompass (Bogenmass)
  const bankAt = s => {
    const h1 = headAt(s - 0.6), h2 = headAt(s + 0.6); let dh = h2 - h1; while (dh > Math.PI) dh -= 2 * Math.PI; while (dh < -Math.PI) dh += 2 * Math.PI;
    const w = dh / (1.2 * dtp), a = posAt(s - 0.5), b = posAt(s + 0.5), v = Math.hypot(b[0] - a[0], b[2] - a[2]) / dtp;
    return clamp(Math.atan(v * w / 9.81), -0.75, 0.75);      // Querlage aus Kurvenradius und Fahrt, höchstens 43°
  };

  // --- Übersicht: die ganze Spur im Bild, aus der Richtung mit dem nächsten Ausschnitt
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const p of P) { x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]); z0 = Math.min(z0, p[2]); z1 = Math.max(z1, p[2]); y0 = Math.min(y0, p[1]); y1 = Math.max(y1, p[1]); }
  const ctr = [(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2];
  const tanV = Math.tan(fovV * D2R / 2), tanH = tanV * aspect;
  const fitFrom = (az, el) => {
    const f = [-Math.sin(az) * Math.cos(el), -Math.sin(el), Math.cos(az) * Math.cos(el)];        // Blick zur Mitte
    const rl = Math.hypot(f[0], f[2]), r = [-f[2] / rl, 0, f[0] / rl], u = [r[1] * f[2] - r[2] * f[1], r[2] * f[0] - r[0] * f[2], r[0] * f[1] - r[1] * f[0]];
    let d = 350;
    for (const p of P) {
      const q = v3.sub(p, ctr), px = Math.abs(q[0] * r[0] + q[2] * r[2]), py = Math.abs(q[0] * u[0] + q[1] * u[1] + q[2] * u[2]), pz = q[0] * f[0] + q[1] * f[1] + q[2] * f[2];
      d = Math.max(d, px / (tanH * 0.84) + pz, py / (tanV * 0.62) + pz);      // unten Platz für den Abspann
    }
    return d;
  };
  let sideAz = 0, fitDist = Infinity;
  for (let k = 0; k < 16; k++) { const az = k * Math.PI / 8, d = fitFrom(az, 40 * D2R); if (d < fitDist) { fitDist = d; sideAz = az; } }
  fitDist = Math.min(16000, fitDist);
  const orbitEye = (az, el, d, c) => [c[0] + Math.sin(az) * Math.cos(el) * d, c[1] + Math.sin(el) * d, c[2] - Math.cos(az) * Math.cos(el) * d];

  // --- Kamera je Bild (roh), dann Bodenabstand, Sichtlinie und Glättung
  const head0 = headAt(Math.min(sTake, 3));
  // Kreisfahrt um den Bart von der Talseite her (dort ist Platz für die Kamera)
  let thAz = 0;
  if (th) {
    let best = Infinity;
    for (let k = 0; k < 24; k++) { const a = k * Math.PI / 12; let hs = 0; for (const r of [150, 300, 450]) hs += ground(th.c[0] + Math.sin(a) * r, th.c[2] - Math.cos(a) * r) ?? 0; if (hs < best) { best = hs; thAz = a; } }
  }
  const eyes = [], tgts = [], frames = [];
  const climbFrom = th ? th.base : null;
  // Kurs über Grund, stark geglättet (±90 s Flugzeit, dann über die Filmbilder): Kreise und Achten drehen die Kamera nicht mit
  const winP = Math.max(1, 90 / dtp), course = [];
  for (let i = 0; i < N; i++) {
    const s = sAt(i / FPS), a = posAt(s - winP), b = posAt(s + winP);
    let c = Math.hypot(b[0] - a[0], b[2] - a[2]) > 40 ? Math.atan2(b[0] - a[0], -(b[2] - a[2])) : (course[i - 1] ?? headAt(s));
    if (i) { while (c - course[i - 1] > Math.PI) c -= 2 * Math.PI; while (c - course[i - 1] < -Math.PI) c += 2 * Math.PI; }
    course.push(c);
  }
  const crs = smoothSeries(course.map(c => [c, 0, 0]), 0.12).map(v => v[0]);
  // Schirm im Film: bei starkem Zeitraffer folgt er der geglätteten Spur (sonst zuckt er über die Kreise); kreiste er wirklich,
  // zeigt ein ruhiger Kreis um diese Linie das Kreisen an. Die Spur selbst bleibt immer die echte.
  const Sa = [], Gr = [];
  for (let i = 0; i < N; i++) { Sa.push(sAt(i / FPS)); Gr.push(posAt(Sa[i])); }
  const anchor = smoothSeries(Gr, 0.12);
  const Gd = [], Hd = [], Bk = [];
  let phase = 0;
  for (let i = 0; i < N; i++) {
    const sp = (Sa[Math.min(N - 1, i + 1)] - Sa[Math.max(0, i - 1)]) * FPS / 2 * dtp;     // Flugsekunden je Filmsekunde
    const kF = ease((sp - 25) / 60), vi = V[clamp(Math.round(Sa[i]), 0, n - 1)];
    const circ = kF * ease((vi - 0.4) / 0.6);                                        // nur wo es stieg (Kreisen im Bart)
    phase += (2 * Math.PI / 1.7) / FPS * circ;
    // Punkt immer auf der echten Spur (Wunsch Lars: die Linie muss bis zum Punkt reichen); ruhig bleibt die Kamera über anchor
    Gd.push(Gr[i]);
    Bk.push({ circ, kF, phase });
  }
  for (let i = 0; i < N; i++) {
    const a = Gd[Math.max(0, i - 1)], b = Gd[Math.min(N - 1, i + 1)], raw = headAt(Sa[i]);
    const hd = Math.hypot(b[0] - a[0], b[2] - a[2]) > 0.3 ? Math.atan2(b[0] - a[0], -(b[2] - a[2])) : raw;
    Hd.push(Bk[i].kF > 0.5 ? hd : raw);
  }
  for (let i = 0; i < N; i++) {
    const t = i / FPS, s = Sa[i], g = Gd[i], hd = crs[i];
    const fwd = [Math.sin(hd), 0, -Math.cos(hd)];
    // Aufnahmen
    const shots = [];
    // A Anflug: von hinten-oben über den Startplatz auf den Schirm zu
    const kA = easeIO(t / (B0 + 0.4));
    const eyeA = orbitEye(head0 + Math.PI * 0.92, lerp(30, 12, kA) * D2R, lerp(2400, 95, kA), P[0]);
    shots.push({ w: 1 - ease((t - B0 + 0.2) / 0.8), focus: kA, eye: eyeA, tgt: v3.add(P[0], v3.mul([Math.sin(head0), 0, -Math.cos(head0)], lerp(400, 60, kA))) });
    // B Start: Verfolger knapp hinter dem Schirm
    shots.push({ w: ease((t - B0 + 0.2) / 0.8) * (1 - ease((t - C0 + 0.3) / 1.0)), eye: v3.add(v3.add(g, v3.mul(fwd, -55)), [0, 13, 0]), tgt: v3.add(g, v3.add(v3.mul(fwd, 45), [0, 3, 0])), focus: 1 });
    // C Flug: Drohne, die langsam um den Schirm wandert
    const azC = hd + Math.PI * 0.75 + (t - C0) * 0.22;
    // im schnellen Zeitraffer weiter weg und auf die geglättete Lage gerichtet: der Punkt läuft die echten Kreise ab und bleibt im Bild
    const ga = anchor[i], spread = v3.len(v3.sub(g, ga));
    shots.push({ w: ease((t - C0 + 0.3) / 1.0) * (1 - ease((t - D0 + 0.2) / 1.1)), eye: orbitEye(azC, 17 * D2R, 240 + 5 * spread, ga), tgt: ga, focus: 1 });
    // C' Thermik: Kreisfahrt um den Bart
    if (thFilm) {
      const kT = ease((t - thFilm.t0 + 0.5) / 0.7) * (1 - ease((t - thFilm.t1 + 0.3) / 0.7));
      if (kT > 0) {
        const c = [th.c[0], g[1], th.c[2]], az = thAz - 0.8 + (t - thFilm.t0) / (thFilm.t1 - thFilm.t0 + 1) * 1.6;
        shots.push({ w: kT * 3, eye: v3.add(orbitEye(az, 8 * D2R, 300, c), [0, 30, 0]), tgt: v3.mix(g, [c[0], g[1] + 30, c[2]], 0.35), focus: 1 });
      }
    }
    // D Übersicht: zieht hoch und zeigt die ganze Spur, E dreht langsam weiter
    const kD = ease((t - D0 + 0.2) / 1.1), azD = sideAz + (t - D0) * 0.05;
    shots.push({ w: kD, eye: orbitEye(azD, lerp(28, 44, easeIO((t - D0) / 4)) * D2R, fitDist * lerp(1, 0.92, ease((t - E0) / 2.4)), ctr), tgt: ctr });
    // gewichtet mischen
    let ws = 0, eye = [0, 0, 0], tgt = [0, 0, 0], focus = 0;
    for (const q of shots) { if (q.w <= 0) continue; ws += q.w; eye = v3.add(eye, v3.mul(q.eye, q.w)); tgt = v3.add(tgt, v3.mul(q.tgt, q.w)); focus += (q.focus || 0) * q.w; }
    eye = v3.mul(eye, 1 / ws); tgt = v3.mul(tgt, 1 / ws);
    // geglättet wird der Abstand zum Schirm, nicht die Lage: so bleibt die Kamera auch im schnellen Zeitraffer beim Schirm
    eyes.push(eye); tgts.push(tgt);
    frames.push({ t, s, g, hd: Hd[i], bank: Bk[i].kF > 0.5 ? 0.5 * Bk[i].circ : bankAt(s), focus: focus / ws });
  }
  // Kamera folgt dem Anker (geglättete Lage), der Schirm bewegt sich im Bild
  for (let i = 0; i < N; i++) { frames[i].a = anchor[i]; eyes[i] = v3.sub(eyes[i], anchor[i]); tgts[i] = v3.sub(tgts[i], anchor[i]); }
  // Bodenabstand und freie Sicht auf den Schirm (Gelände dazwischen: Kamera anheben)
  const blocked = (eye, look) => { for (let k = 1; k < 16; k++) { const q = v3.mix(eye, look, k / 16), gq = ground(q[0], q[2]); if (gq != null && q[1] < gq + 12) return k / 16; } return 0; };
  const clear = (eye, look) => {
    const ge = ground(eye[0], eye[2]);
    if (ge != null) eye[1] = Math.max(eye[1], ge + 35);
    // Gelände zwischen Kamera und Schirm: erst näher heran (Blickwinkel bleibt), dann wenn nötig höher
    const d0 = v3.len(v3.sub(look, eye));
    for (let it = 0; it < 10 && blocked(eye, look); it++) {
      const d = v3.len(v3.sub(look, eye)); if (d < Math.min(70, d0)) break;
      const e2 = v3.mix(eye, look, 0.2), g2 = ground(e2[0], e2[2]); e2[1] = Math.max(e2[1], (g2 ?? -1e9) + 35); eye.splice(0, 3, ...e2);
    }
    for (let k = 1; k < 12; k++) {
      const q = v3.mix(eye, look, k / 12), gq = ground(q[0], q[2]);
      if (gq != null && q[1] < gq + 12) eye[1] += (gq + 12 - q[1]) * 12 / (12 - k);
    }
    return eye;
  };
  // freie Sicht zuerst roh, dann glätten, dann noch einmal (kleine Reste) und leicht nachglätten, damit nichts springt
  const off = (A, i) => v3.sub(A, frames[i].a), abs = (o, i) => v3.add(frames[i].a, o);
  const Er = eyes.map((o, i) => off(clear(abs(o, i), frames[i].g), i));
  const Eo = smoothSeries(Er, 0.2), Go = smoothSeries(tgts, 0.25);
  const E1 = Eo.map((o, i) => off(clear(abs(o, i), frames[i].g), i));
  const E = smoothSeries(E1, 0.5).map((o, i) => { const e = abs(o, i), ge = ground(e[0], e[2]); if (ge != null) e[1] = Math.max(e[1], ge + 25); return e; });
  const G = Go.map((o, i) => v3.add(frames[i].a, o));
  // Schirm im Bild halten: liegt er ausserhalb des inneren Bildbereichs, wird der Blick zu ihm gedreht
  // oben mehr Platz: dort stehen die Leiste mit den Flugdaten und der Name über dem Punkt
  const limV = tanV * 0.6, limUp = tanV * 0.34, limH = tanH * 0.66;
  const keepInView = (G, hard) => {
    for (let i = 0; i < N; i++) {
      const k = hard ? Math.min(1, frames[i].focus * 1.5) : frames[i].focus; if (k <= 0.01) continue;
      const e = E[i], gp = frames[i].g;
      for (let it = 0; it < 8; it++) {
        const f = v3.sub(G[i], e), fd = v3.mul(f, 1 / v3.len(f));
        const rl = Math.hypot(fd[0], fd[2]) || 1, r = [-fd[2] / rl, 0, fd[0] / rl], u = [r[1] * fd[2] - r[2] * fd[1], r[2] * fd[0] - r[0] * fd[2], r[0] * fd[1] - r[1] * fd[0]];
        const q = v3.sub(gp, e), z = q[0] * fd[0] + q[1] * fd[1] + q[2] * fd[2];
        const x = (q[0] * r[0] + q[2] * r[2]) / Math.max(1, z), y = (q[0] * u[0] + q[1] * u[1] + q[2] * u[2]) / Math.max(1, z);
        if (z > 0 && Math.abs(x) <= limH && y >= -limV && y <= limUp) break;
        G[i] = v3.mix(G[i], gp, 0.3 * k);
      }
    }
  };
  keepInView(G, false);
  const Gs = smoothSeries(G.map((g, i) => v3.sub(g, frames[i].a)), 0.35).map((o, i) => v3.add(frames[i].a, o));
  G.splice(0, N, ...Gs);
  keepInView(G, true);
  const Gs2 = smoothSeries(G.map((g, i) => v3.sub(g, frames[i].a)), 0.6).map((o, i) => v3.add(frames[i].a, o));
  G.splice(0, N, ...Gs2);

  // --- Einblendungen
  const iMax = P.reduce((m, p, i) => (p[1] > P[m][1] ? i : m), 0);
  let tMax = (() => { for (let i = 0; i < N; i++) if (frames[i].s >= iMax) return frames[i].t; return null; })();
  // «Höchster Punkt» steht am selben Ort wie «Bester Bart»: erst zeigen, wenn dieser weg ist
  if (tMax != null && thFilm && tMax > thFilm.t0 - 2 && tMax < thFilm.t1 + 0.2) tMax = thFilm.t1 + 0.2;
  const stats = {
    dur: Math.round(dur / 60), km: Number.isFinite(f.km) ? f.km : Math.round(Math.hypot(P[n - 1][0], P[n - 1][2]) / 100) / 10,
    maxAlt: Math.round(Number.isFinite(f.maxAlt) ? f.maxAlt : P[iMax][1]), climb: Number.isFinite(f.climbMax) ? f.climbMax : Math.round(Math.max(0, ...V) * 10) / 10,
    gain: Math.round(P[iMax][1] - P[0][1]), start: Math.round(P[0][1])
  };
  // Der Punkt sitzt immer genau auf der echten Spur (die Linie endet bei ihm); die Kamera folgt der geglätteten Bahn, damit sie ruhig bleibt
  // Tempo und Steigen in der Leiste: Mittel über je 6 Bilder (0,2 s Film), sonst flackern die Zahlen im Zeitraffer
  const HOLD = 6, mean = (A, i) => {
    const h = i - i % HOLD, a = clamp(Math.round(frames[h].s), 0, n - 1), b = clamp(Math.round(frames[Math.min(N - 1, h + HOLD)].s), a, n - 1);
    let q = 0; for (let j = a; j <= b; j++) q += A[j]; return q / (b - a + 1);
  };
  const out = [];
  for (let i = 0; i < N; i++) {
    const fr = frames[i], t = fr.t, d = v3.len(v3.sub(fr.g, E[i]));
    const inTh = thFilm ? ease((t - thFilm.t0) / 0.4) * (1 - ease((t - thFilm.t1 + 0.2) / 0.4)) : 0;
    out.push({
      t, s: fr.s, eye: E[i], target: G[i], fov: fovV,
      g: { p: fr.g, head: fr.hd, bank: fr.bank, scale: clamp(d / 150, 1, 6), vis: 1 - ease((t - U1 - 0.2) / 0.6) },
      upto: fr.s,
      ov: {
        title: ease(t / 0.5) * (1 - ease((t - 2.6) / 0.5)),
        // Leiste oben, der ganze Flug: Flugzeit (s), Distanz ab Start (Luftlinie, km), Höhe, Tempo (null = nicht bekannt), Steigen
        live: ease((t - 0.2) / 0.5) * (1 - ease((t - 12.7) / 0.4)),
        air: fr.s * dtp, dist: Math.hypot(fr.g[0] - P[0][0], fr.g[2] - P[0][2]) / 1000,
        alt: Math.round(fr.g[1]), speed: Sp ? Math.round(mean(Sp, i)) : null, vario: Math.round(mean(V, i) * 10) / 10,
        thermal: inTh, thermalGain: th && inTh > 0 ? Math.round(clamp(fr.g[1] - climbFrom, 0, th.top - th.base)) : 0,
        top: tMax != null ? ease((t - tMax) / 0.3) * (1 - ease((t - tMax - 1.6) / 0.4)) * (t < E0 ? 1 : 0) : 0,
        end: ease((t - 12.9) / 0.6)
      }
    });
  }
  // Wolken: nur wenn die Prognose eine Wolkenbasis hatte und die Thermik bis nahe an sie reichte (ehrlich, nichts erfunden)
  const base = Number.isFinite(f.fc?.base) ? f.fc.base : null;
  const clouds = base ? (f.thermals || []).filter(t => Number.isFinite(t.alt) && Number.isFinite(t.lat) && t.alt >= base - 350)
    .map(t => ({ p: F.to(t.lat, t.lon, base), size: clamp(180 + (t.rate || 1) * 120, 200, 700) })) : [];
  const columns = (f.thermals || []).filter(t => Number.isFinite(t.lat) && Number.isFinite(t.alt) && Number.isFinite(t.base))
    .map(t => {
      // ab wann der Bart im Film sichtbar wird: wenn der Schirm ihn erreicht
      const c = F.to(t.lat, t.lon);
      let si = n - 1;
      for (let i = 0; i < n; i++) if (Math.hypot(P[i][0] - c[0], P[i][2] - c[2]) < 450 && P[i][1] >= t.base - 50) { si = i; break; }
      return { c, base: t.base, top: t.alt, rate: t.rate || 1, s: si };
    });
  return { F, frames: out, thermal: th && { ...th, t0: thFilm?.t0 ?? null, t1: thFilm?.t1 ?? null }, clouds, columns, stats, track: { P, V, dtp }, T, FPS, N };
}

/** Farbe fürs Steigen: blau sinken, hellblau gleiten (gut sichtbar auch vor Schnee), gelb bis rot steigen. Rückgabe [r, g, b] 0..1. */
export function varioRGB(v) {
  const st = [[-3, [0.2, 0.4, 0.95]], [-1.2, [0.35, 0.75, 1]], [0, [0.62, 0.95, 1]], [0.8, [1, 0.88, 0.32]], [2.2, [1, 0.56, 0.16]], [3.8, [0.95, 0.22, 0.16]]];
  if (v <= st[0][0]) return st[0][1];
  for (let i = 1; i < st.length; i++) if (v <= st[i][0]) { const t = (v - st[i - 1][0]) / (st[i][0] - st[i - 1][0]); return v3.mix(st[i - 1][1], st[i][1], t); }
  return st[st.length - 1][1];
}
