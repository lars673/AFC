// AFC Flugfilm, Regie: plant aus einer Flugspur einen Film von 15 bis 25 Sekunden (Kamerafahrt, Zeitraffer, Einblendungen).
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

export const FILM = { T: 15, TMAX: 25, FPS: 30 };
/**
 * Filmlänge (s) nach dem Weg über Grund (km, ohne Kreise): bis 10 km 15 s, jede Verdoppelung 3 s mehr, höchstens 25 s.
 * So dauert ein 100-km-Flug nur wenig länger als ein kurzer, rast aber auch nicht durchs Bild.
 */
export const filmLen = km => Math.min(FILM.TMAX, Math.round((FILM.T + 3 * Math.log2(Math.max(1, km / 10))) * 2) / 2);
/** Weg über Grund (m, je Punkt ab Start) entlang der über ±win Sekunden gemittelten Spur: Kreisen und Achten zählen kaum. */
function wayOf(P, dtp, win = 90) {
  const k = Math.max(1, Math.round(win / dtp)), n = P.length, sx = [0], sz = [0];
  for (const p of P) { sx.push(sx.at(-1) + p[0]); sz.push(sz.at(-1) + p[2]); }
  let w = 0, q = null; const out = [];
  for (let i = 0; i < n; i++) { const h = Math.min(k, i, n - 1 - i), a = i - h, b = i + h + 1, c = [(sx[b] - sx[a]) / (b - a), (sz[b] - sz[a]) / (b - a)]; if (q) w += Math.hypot(c[0] - q[0], c[1] - q[1]); q = c; out.push(w); }
  return out;
}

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
 * Reihe so wenig wie möglich ändern, dass sie sich je Schritt i höchstens um lim[i] ändert (Mitte der oberen und unteren Hülle).
 * Für die Kamera: keine Schwenks und kein Heranzoomen, denen das Auge nicht folgen kann.
 */
export function limitRate(A, lim) {
  const lo = A.slice(), hi = A.slice(), n = A.length;
  for (let i = 1; i < n; i++) { lo[i] = Math.min(lo[i], lo[i - 1] + lim[i]); hi[i] = Math.max(hi[i], hi[i - 1] - lim[i]); }
  for (let i = n - 2; i >= 0; i--) { lo[i] = Math.min(lo[i], lo[i + 1] + lim[i + 1]); hi[i] = Math.max(hi[i], hi[i + 1] - lim[i + 1]); }
  return lo.map((v, i) => (v + hi[i]) / 2);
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
  const FPS = o.FPS || FILM.FPS, fovV = o.fovV || 46, aspect = o.aspect || 9 / 16;
  const line = (f.line || []).filter(p => Number.isFinite(p[0]) && Number.isFinite(p[1]) && Number.isFinite(p[2]));
  if (line.length < 3) throw new Error('Flugfilm: Spur zu kurz');
  const F = localFrame(line[0][0], line[0][1]);
  const P = line.map(p => F.to(p[0], p[1], p[2])), n = P.length;
  const dur = Math.max(60, (f.durMin || 0) * 60 || n * 10), dtp = dur / (n - 1);
  const way = wayOf(P, dtp);
  const T = o.T || filmLen(way[n - 1] / 1000), N = Math.round(T * FPS), X = T - FILM.T;      // X: so viel länger ist der Flugteil als beim kurzen Film
  const V = varioOf(P, dtp), Sp = speedOf(P, dtp, f.speeds);
  const groundRaw = o.ground || (() => null);
  const ground = (x, z) => { const g = groundRaw(x, z); return Number.isFinite(g) ? g : null; };
  const th = bestThermal(P, V, f.thermals, F, dtp);

  // --- Zeitraffer: Filmzeit -> Index (Kommazahl) in der Spur
  let sTake = Math.min(n - 1, Math.max(2, Math.round(Math.min(90, dur * 0.08) / dtp)));
  if (th && th.a >= 4 && th.a <= sTake + 1) sTake = th.a - 2;      // gleich nach dem Start in den Bart: Startaufnahme kürzer
  const sLand = Math.max(sTake + 2, n - 1 - Math.round(Math.min(150, dur * 0.12) / dtp));
  const B0 = 2.0, C0 = 4.0, D0 = 10.6 + X, E0 = 12.6 + X, U1 = 13.6 + X;      // Abschnitte (s): Anflug, Start, Flug, Übersicht, Landung und Abspann
  const knots = [[0, 0], [B0, 0], [C0, sTake]];
  // Filmzeit im Flugteil: 40 % nach Flugzeit, 60 % nach Weg. Nur nach Zeit wären lange Gleitstrecken in einem Wimpernschlag vorbei
  // und das Kreisen dauerte ewig.
  const prog = i => 0.4 * i / (n - 1) + 0.6 * way[i] / Math.max(1, way[n - 1]);
  const leg = (a, b, t0, t1) => {      // Stützpunkte zwischen zwei Stellen, alle rund 0,5 s
    const m = Math.min(b - a, Math.max(1, Math.round((t1 - t0) / 0.5))), pa = prog(a), pb = prog(b);
    for (let k = 1, i = a; k < m; k++) { const w = pa + (pb - pa) * k / m; while (i < b - 1 && prog(i) < w) i++; if (i > knots.at(-1)[1]) knots.push([t0 + (t1 - t0) * k / m, i]); }
  };
  let thFilm = null;
  if (th && th.a > sTake + 1 && th.b < sLand - 1) {
    // die stärkste Thermik bekommt 2,4 s (im längeren Film etwas mehr), der Rest nach Zeit und Weg
    const len = 2.4 + X * 0.12, rest = (D0 - C0) - len, before = prog(th.a) - prog(sTake), after = prog(sLand) - prog(th.b), k = rest / Math.max(1e-6, before + after);
    const ta = C0 + before * k, tb = ta + len;
    leg(sTake, th.a, C0, ta); knots.push([ta, th.a], [tb, th.b]); leg(th.b, sLand, tb, D0);
    thFilm = { t0: ta, t1: tb };
  } else leg(sTake, sLand, C0, D0);
  knots.push([D0, sLand], [E0, n - 1 - (n - 1 - sLand) * 0.25], [U1, n - 1], [T, n - 1]);
  const sRoh = monotone(knots);
  // Tempo des Zeitraffers glätten: er zieht nach dem Start sanft an, statt loszuschiessen
  const zeit = (() => {
    const d = Array.from({ length: N }, (_, i) => [i ? sRoh(i / FPS) - sRoh((i - 1) / FPS) : 0, 0, 0]), g = smoothSeries(smoothSeries(d, 0.2), 0.2);
    const vor = i => ease((i / FPS - B0 + 0.3) / 0.5), sum = [0];      // vor dem Start steht der Schirm
    for (let i = 1; i < N; i++) sum.push(sum[i - 1] + g[i][0] * vor(i));
    return sum.map(v => v * (n - 1) / sum[N - 1]);
  })();
  const sAt = t => { const x = clamp(t * FPS, 0, N - 1), i = Math.min(N - 2, Math.floor(x)); return lerp(zeit[i], zeit[i + 1], x - i); };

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
  const orbitEye = (az, el, d, c) => [c[0] + Math.sin(az) * Math.cos(el) * d, c[1] + Math.sin(el) * d, c[2] - Math.cos(az) * Math.cos(el) * d];

  // --- Kamera je Bild (roh), dann Bodenabstand, Sichtlinie und Glättung
  const head0 = headAt(Math.min(sTake, 3));
  // Kreisfahrt um den Bart von der Talseite her (dort ist Platz für die Kamera)
  let thAz = 0;
  if (th) {
    let best = Infinity;
    for (let k = 0; k < 24; k++) { const a = k * Math.PI / 12; let hs = 0; for (const r of [150, 300, 450]) hs += ground(th.c[0] + Math.sin(a) * r, th.c[2] - Math.cos(a) * r) ?? 0; if (hs < best) { best = hs; thAz = a; } }
  }
  const tgts = [], frames = [], sph = [];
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
  // Richtung der Übersicht: nah genug für die ganze Spur, aber ohne weiten Schwenk vom letzten Flugbild her
  const azVor = limitRate(crs.slice(0, Math.round(D0 * FPS)).map((c, i) => c + Math.PI * 0.75 + (i / FPS - C0) * 0.22), crs.map(() => 38 * D2R / FPS)).at(-1);
  let sideAz = 0, fitDist = Infinity, wert = Infinity;
  for (let k = 0; k < 16; k++) {
    const az = k * Math.PI / 8, d = fitFrom(az, 40 * D2R), w = d * (1 + 0.8 * Math.abs(Math.atan2(Math.sin(az - azVor), Math.cos(az - azVor))) / Math.PI);
    if (w < wert) { wert = w; fitDist = d; sideAz = az; }
  }
  fitDist = Math.min(75000, fitDist);
  // Schirm im Film: bei starkem Zeitraffer folgt er der geglätteten Spur (sonst zuckt er über die Kreise); kreiste er wirklich,
  // zeigt ein ruhiger Kreis um diese Linie das Kreisen an. Die Spur selbst bleibt immer die echte.
  const Sa = [], Gr = [];
  for (let i = 0; i < N; i++) { Sa.push(sAt(i / FPS)); Gr.push(posAt(Sa[i])); }
  const anchor = smoothSeries(smoothSeries(Gr, 0.17), 0.17);
  // Tempo der Fahrt (m je Filmsekunde, über ±0,5 s): je schneller, desto weiter weg und höher fliegt die Kamera mit. So zieht das
  // Gelände auch bei einem langen Streckenflug ruhig vorbei. Kurze Flüge (unter 1500 m/s) bleiben nah dran.
  const fast = smoothSeries(anchor.map((_, i) => { const a = Math.max(0, i - FPS / 2 | 0), b = Math.min(N - 1, i + FPS / 2 | 0); return [Math.max(0, v3.len(v3.sub(anchor[b], anchor[a])) / ((b - a) / FPS) - 1500), 0, 0]; }), 0.06).map(v => Math.min(2400, v[0] * 0.4));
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
    shots.push({ w: ease((t - C0 + 0.3) / 1.0) * (1 - ease((t - D0 + 0.2) / 1.1)), eye: orbitEye(azC, (17 + Math.min(11, fast[i] / 130)) * D2R, Math.min(5500, 240 + Math.max(5 * spread, fast[i])), ga), tgt: ga, focus: 1 });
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
    // gewichtet mischen: Blickziel gerade, die Kamera als Richtung, Höhenwinkel und Abstand dazu. So schwenkt sie zwischen zwei
    // Aufnahmen aussen herum, statt quer über den Schirm zu springen
    let ws = 0, tgt = [0, 0, 0], focus = 0, az = 0, el = 0, ld = 0;
    const ref = sph.length ? sph[i - 1][0] : head0 + Math.PI * 0.92;
    for (const q of shots) {
      if (q.w <= 0) continue;
      const o = v3.sub(q.eye, q.tgt), h = Math.hypot(o[0], o[2]); let a = Math.atan2(o[0], -o[2]) - ref; a -= 2 * Math.PI * Math.round(a / (2 * Math.PI));
      ws += q.w; tgt = v3.add(tgt, v3.mul(q.tgt, q.w)); focus += (q.focus || 0) * q.w; az += a * q.w; el += Math.atan2(o[1], h) * q.w; ld += Math.log(v3.len(o)) * q.w;
    }
    tgt = v3.mul(tgt, 1 / ws); sph.push([ref + az / ws, el / ws, ld / ws]);
    tgts.push(tgt);
    frames.push({ t, s, g, hd: Hd[i], bank: Bk[i].kF > 0.5 ? 0.5 * Bk[i].circ : bankAt(s), focus: focus / ws });
  }
  // Ruhige Kamera: höchstens 38° Schwenk je Sekunde; im Flug ändert sich der Abstand je Sekunde höchstens um den Faktor 3
  const tOf = i => i / FPS, azs = limitRate(sph.map(q => q[0]), sph.map(() => 38 * D2R / FPS));
  // Übersicht: Abstand für die Richtung, aus der die Kamera wirklich schaut (sie kommt vielleicht nicht ganz bis zur besten)
  for (let i = Math.floor((D0 - 0.2) * FPS); i < N; i++) {
    const kD = ease((tOf(i) - D0 + 0.2) / 1.1); if (kD <= 0) continue;
    sph[i][2] += kD * (Math.log(Math.min(75000, fitFrom(azs[i], sph[i][1]))) - Math.log(fitDist));
  }
  const lds = limitRate(sph.map(q => q[2]), sph.map((_, i) => (tOf(i) < C0 - 0.6 ? 9 : tOf(i) < D0 - 0.4 ? 1.8 : 2.6) / FPS));
  const cam = smoothSeries(azs.map((a, i) => [a, sph[i][1], lds[i]]), 0.12);
  // Blickziel: geglättet wird sein Abstand zum Anker (geglättete Lage), so bleibt die Kamera auch im schnellen Zeitraffer beim Schirm
  const Gt = smoothSeries(tgts.map((g, i) => v3.sub(g, anchor[i])), 0.25);
  const G = Gt.map((o, i) => v3.add(anchor[i], o)), E = G.map((g, i) => orbitEye(cam[i][0], cam[i][1], Math.exp(cam[i][2]), g));
  // Bodenabstand und freie Sicht auf den Schirm. Alle Korrekturen verschieben Kamera und Blickziel zusammen oder heben die Kamera
  // an, sie drehen sie nie zur Seite: das Bild bleibt ruhig.
  const blocked = (eye, look) => { for (let k = 1; k < 16; k++) { const q = v3.mix(eye, look, k / 16), gq = ground(q[0], q[2]); if (gq != null && q[1] < gq + 12) return true; } return false; };
  /** Was es bei Bild i braucht: [Anteil näher heran, Meter höher]. */
  const need = i => {
    const look = frames[i].g, e0 = E[i], d0 = v3.len(v3.sub(look, e0)), up = e => { const ge = ground(e[0], e[2]); return ge == null ? 0 : Math.max(0, ge + 35 - e[1]); };
    let k = 0, e = v3.add(e0, [0, up(e0), 0]);
    // Gelände zwischen Kamera und Schirm: erst näher heran (Blickwinkel bleibt), dann wenn nötig höher
    for (let it = 0; it < 10 && blocked(e, look) && d0 * (1 - k) > 70; it++) { k = 1 - (1 - k) * 0.8; e = v3.mix(e0, look, k); e = v3.add(e, [0, up(e), 0]); }
    let y = e[1];
    for (let m = 1; m < 12; m++) { const q = v3.mix([e[0], y, e[2]], look, m / 12), gq = ground(q[0], q[2]); if (gq != null && q[1] < gq + 12) y += (gq + 12 - q[1]) * 12 / (12 - m); }
    return [k, y - v3.mix(e0, look, k)[1], 0];
  };
  const free = sm => { smoothSeries(E.map((_, i) => need(i)), sm).forEach(([k, h], i) => { const g = frames[i].g; G[i] = v3.mix(G[i], g, k); E[i] = v3.add(v3.mix(E[i], g, k), [0, h, 0]); }); };
  // Schirm im Bild halten: liegt er ausserhalb des inneren Bildbereichs, fährt die Kamera seitlich mit
  // oben mehr Platz: dort stehen die Leiste mit den Flugdaten und der Name über dem Punkt
  const limV = tanV * 0.48, limUp = tanV * 0.22, limH = tanH * 0.42;
  const pan = sm => {
    const D = E.map((e, i) => {
      const f = v3.sub(G[i], e), fd = v3.mul(f, 1 / v3.len(f)), rl = Math.hypot(fd[0], fd[2]) || 1, r = [-fd[2] / rl, 0, fd[0] / rl], u = [r[1] * fd[2] - r[2] * fd[1], r[2] * fd[0] - r[0] * fd[2], r[0] * fd[1] - r[1] * fd[0]];
      const q = v3.sub(frames[i].g, e), z = Math.max(20, q[0] * fd[0] + q[1] * fd[1] + q[2] * fd[2]), x = q[0] * r[0] + q[2] * r[2], y = q[0] * u[0] + q[1] * u[1] + q[2] * u[2];
      const w = Math.min(1, frames[i].focus * 1.5);
      return v3.mul(v3.add(v3.mul(r, x - clamp(x, -limH * z, limH * z)), v3.mul(u, y - clamp(y, -limV * z, limUp * z))), w);
    });
    smoothSeries(D, sm).forEach((d, i) => { E[i] = v3.add(E[i], d); G[i] = v3.add(G[i], d); });
  };
  pan(0.12); free(0.2); pan(0.2); free(0.4); pan(0.35);
  for (const e of E) { const ge = ground(e[0], e[2]); if (ge != null) e[1] = Math.max(e[1], ge + 25); }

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
        live: ease((t - 0.2) / 0.5) * (1 - ease((t - 12.7 - X) / 0.4)),
        air: fr.s * dtp, dist: Math.hypot(fr.g[0] - P[0][0], fr.g[2] - P[0][2]) / 1000,
        alt: Math.round(fr.g[1]), speed: Sp ? Math.round(mean(Sp, i)) : null, vario: Math.round(mean(V, i) * 10) / 10,
        thermal: inTh, thermalGain: th && inTh > 0 ? Math.round(clamp(fr.g[1] - climbFrom, 0, th.top - th.base)) : 0,
        top: tMax != null ? ease((t - tMax) / 0.3) * (1 - ease((t - tMax - 1.6) / 0.4)) * (t < E0 ? 1 : 0) : 0,
        end: ease((t - 12.9 - X) / 0.6)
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
