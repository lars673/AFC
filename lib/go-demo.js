// AFC Go: Demo-Flug zum Vorführen der Flugkarte (ohne GPS, nichts wird gespeichert): Start, Bart mit Kreisen,
// Gleitflug zum Landeplatz, Höhe abbauen, Volte und Landung gegen den Wind. 1 Fix pro Sekunde wie die Aufzeichnung,
// immer über dem Gelände (zu nah am Hang trägt der Hangaufwind), Kreise in der Luft (der Wind versetzt sie, so misst
// AFC Go den Wind), gleich bei gleichem Samen. Läuft im Browser (als /go-demo.js) und in den Tests.
import { elevAt } from './pano.js';

const M_LAT = 111195, D2R = Math.PI / 180, T0 = Date.UTC(2026, 6, 12, 9, 30);
const TURN = 25 * D2R;                       // grösste Drehrate im Geradeausflug (°/s), wie ein Gleitschirm
const FINAL = 250, BASE = 150, DOWNWIND = 350;  // Volte in Metern

/** Zufall mit Samen (mulberry32), damit der Demo-Flug bei gleichem Samen gleich aussieht. */
function rng(seed) {
  let a = (Number(seed) >>> 0) || 1;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const angDiff = (a, b) => { let d = (a - b) % (2 * Math.PI); if (d > Math.PI) d -= 2 * Math.PI; if (d < -Math.PI) d += 2 * Math.PI; return d; };

/**
 * Demo-Flug vom Startplatz site zum Landeplatz landing ({ lat, lon, alt, aspects? }) über dem Geländeraster grid.
 * o.wind = { speed (km/h), dir (woher, Grad) }, Standard 8 km/h von vorn beim Start, höchstens 15 km/h.
 * -> [{ t, lat, lon, alt, vz, gs, trk }] wie die Fixes der Aufzeichnung (t ms, alt m, vz und gs m/s, trk Grad).
 */
export function demoFlight(grid, site, landing, seed = 1, o = {}) {
  const rnd = rng(seed);
  const gauss = () => Math.sqrt(-2 * Math.log(1 - rnd())) * Math.cos(2 * Math.PI * rnd());
  const ou = (a, s) => { let v = 0; return () => (v = v * a + s * Math.sqrt(1 - a * a) * gauss()); };   // ruhiges Rauschen
  const lat0 = site.lat, lon0 = site.lon, mLon = M_LAT * Math.cos(lat0 * D2R);
  const terr = (x, y) => elevAt(grid, lat0 + y / M_LAT, lon0 + x / mLon);
  const landAlt = Number.isFinite(landing.alt) ? landing.alt : (elevAt(grid, landing.lat, landing.lon) ?? 600);
  const siteAlt = Number.isFinite(site.alt) ? site.alt : (elevAt(grid, site.lat, site.lon) ?? landAlt + 800);
  const Lx = (landing.lon - lon0) * mLon, Ly = (landing.lat - lat0) * M_LAT;

  // Startrichtung: Mittel der Startrichtungen, sonst dorthin, wo das Gelände am stärksten abfällt
  let h0;
  if (site.aspects?.length) {
    let sx = 0, sy = 0;
    for (const a of site.aspects) { sx += Math.sin(a * D2R); sy += Math.cos(a * D2R); }
    h0 = Math.atan2(sx, sy);
  } else {
    let best = Infinity;
    for (let k = 0; k < 16; k++) {
      const a = k * Math.PI / 8, e = terr(400 * Math.sin(a), 400 * Math.cos(a)) ?? Infinity;
      if (e < best) { best = e; h0 = a; }
    }
    if (h0 == null) h0 = Math.atan2(Lx, Ly);
  }

  // Wind: Standard 8 km/h den Hang hinauf (von vorn beim Start); ein Demo-Flug zeigt einen ruhigen Flugtag, also höchstens 15 km/h
  const w = o.wind || { speed: 8, dir: (h0 / D2R + 360) % 360 };
  const ws = clamp(Number(w.speed) || 0, 0, 15) / 3.6, wTo = ((Number(w.dir) || 0) + 180) * D2R;
  const wx = ws * Math.sin(wTo), wy = ws * Math.cos(wTo);

  // Volte: Endanflug möglichst gegen den Wind (ohne Wind gerade weiter), Gegen- und Queranflug auf der Seite, wo das
  // Gelände den Gleitpfad (1:7) nicht stört; in engen Tälern kleiner oder schräg zum Wind
  const fHead = ws > 0.3 ? wTo - Math.PI : Math.atan2(Lx, Ly);
  let pat = null;
  for (const dA of [0, 30, -30, 60, -60, 90, -90]) for (const sd of [1, -1]) for (const sc of [1, 0.7, 0.5]) {
    const fh = fHead + dA * D2R, ex = Math.sin(fh), ey = Math.cos(fh), nx = ey * sd, ny = -ex * sd;
    const F = [Lx - ex * FINAL * sc, Ly - ey * FINAL * sc], B = [F[0] + nx * BASE * sc, F[1] + ny * BASE * sc];
    const D = [B[0] + ex * DOWNWIND * sc, B[1] + ey * DOWNWIND * sc], pts = [D, B, F, [Lx, Ly]];
    let rem = (DOWNWIND + BASE + FINAL) * sc, cost = 0;
    for (let k = 0; k < 3; k++) {
      const [ax, ay] = pts[k], [bx, by] = pts[k + 1], len = Math.hypot(bx - ax, by - ay);
      for (let q = 0; q < len && rem - q > 50; q += 25) {
        const e = terr(ax + (bx - ax) * q / len, ay + (by - ay) * q / len), r = rem - q;
        if (e != null) cost = Math.max(cost, e + clamp(r / 10, 5, 30) - (landAlt + r / 7));
      }
      rem -= len;
    }
    for (let k = 0; k < 8; k++) {   // Platz zum Kreisen um den Abbaupunkt
      const e = terr(D[0] + 70 * Math.sin(k * Math.PI / 4), D[1] + 70 * Math.cos(k * Math.PI / 4));
      if (e != null) cost = Math.max(cost, e + 30 - (landAlt + (DOWNWIND + BASE + FINAL) * sc / 7));
    }
    const score = cost + Math.abs(dA) / 30 * 8 + (1 - sc) * 30 + (sd < 0 ? 0.5 : 0);
    if (!pat || score < pat.score) pat = { score, D, B, F, sc };
  }
  const [Fx, Fy] = pat.F, [Bx, By] = pat.B, [Dx, Dy] = pat.D, LEGS = (DOWNWIND + BASE + FINAL) * pat.sc;

  // Kurs mit Vorhalt gegen den Seitenwind: Luftkurs, damit der Weg über Grund zum Ziel zeigt; along = Tempo dorthin
  const toward = (tx, ty, V) => {
    const dx = tx - x, dy = ty - y, d = Math.hypot(dx, dy) || 1, ex = dx / d, ey = dy / d;
    const wPar = wx * ex + wy * ey, px = wx - wPar * ex, py = wy - wPar * ey;
    const along = Math.sqrt(Math.max(0, V * V - px * px - py * py));
    return { a: Math.atan2(-px + along * ex, -py + along * ey), gs: Math.max(0.5, wPar + along), d };
  };
  const turnTo = a => clamp(angDiff(a, h), -TURN, TURN);
  // Höhe, die es braucht, um geradeaus zum Abbaupunkt zu gleiten (Gleitzahl 7, 80 m über Gelände, 150 m über Landeplatz)
  const desired = () => {
    const dx = Dx - x, dy = Dy - y, D = Math.hypot(dx, dy);
    let need = landAlt + 150 + D / 7;
    for (let s = 0; s < D; s += 100) {
      const e = terr(x + dx * s / D, y + dy * s / D);
      if (e != null) need = Math.max(need, e + 80 + s / 7);
    }
    return need;
  };

  const P = [];
  let x = 0, y = 0, alt = siteAlt, h = h0, air = 0;
  const push = () => P.push([x, y, alt]);
  // eine Sekunde fliegen: dh Drehung, V Fluggeschwindigkeit (m/s), vz Steigen; floor: nie zu nah ans Gelände
  const step = (dh, V, vz, floor = true) => {
    const hm = h + dh / 2;
    h += dh; air++;
    x += V * Math.sin(hm) + wx; y += V * Math.cos(hm) + wy;
    const prev = alt;
    alt += vz;
    const g = floor ? terr(x, y) : null;
    if (g != null) {
      const m = Math.min(40, 20 + 2 * air);
      if (alt < g + m) alt = Math.min(g + m, prev + 3);   // Hangaufwind, höchstens +3 m/s
      if (alt < g + Math.min(15, air)) alt = g + Math.min(15, air);   // nie ins Gelände (am Start erst nach und nach)
    }
    push();
  };

  // 1) am Start stehen, 2) Startlauf
  for (let i = 0; i < 15; i++) push();
  for (const v of [1.5, 3, 4.5, 6, 7.5, 8.5]) { x += v * Math.sin(h0); y += v * Math.cos(h0); push(); }

  // 3) vom Hang weg gleiten
  const nGlide = ou(0.92, 0.3);
  for (let i = 0; i < 90; i++) step(0, 10, -1.1 + nGlide());

  // 4) Bart: in der Luft kreisen (der Wind versetzt), Steigen stärker auf der Seite des Kerns, oben schwächer
  const dirC = rnd() < 0.5 ? 1 : -1, perC = 19 + 4 * rnd(), Rc = 30 + 4 * rnd(), Vc = 2 * Math.PI * Rc / perC, omC = dirC * 2 * Math.PI / perC;
  const core = rnd() * 2 * Math.PI, nClimb = ou(0.8, 0.18), climb0 = alt;
  const climbTarget = () => Math.min(4300, Math.max(desired() + 60, siteAlt + 200));
  let top = climbTarget();
  for (let t = 1; t <= 1500; t++) {
    const p = clamp((alt - climb0) / Math.max(50, top - climb0), 0, 1), ramp = Math.min(1, t / 8);
    const lift = 1.2 + 1.4 * Math.sin(Math.PI * (0.05 + 0.9 * p)) + 0.6 * Math.cos(h - core);
    step(omC, Vc, -1.1 * (1 - ramp) + ramp * lift + nClimb());
    if (t % 5 === 0) top = climbTarget();
    if (alt >= top && Math.abs(angDiff(toward(Dx, Dy, 10.5).a, h)) <= Math.abs(omC)) break;   // ausleiten Richtung Landeplatz
  }

  // 5) Gleitflug zum Abbaupunkt; zu hoch -> beschleunigen und schneller sinken
  for (let t = 0; t < 4000; t++) {
    const k = clamp((alt - desired() - 30) / 60, 0, 1), V = 10.5 + 2.5 * k, c = toward(Dx, Dy, V);
    if (c.d < 40) break;
    step(turnTo(c.a), V, -1.1 - 1.3 * k + nGlide());
  }

  // 6) Höhe abbauen: Kreise über dem Abbaupunkt, bis die Höhe für die Volte passt; versetzt der Wind die Kreise
  // mehr als 150 m, mit angelegten Ohren gegen den Wind zurück und wieder kreisen
  const patAlt = () => landAlt + (Math.hypot(Dx - x, Dy - y) + LEGS) / 7;
  if (alt > patAlt() + 20) {
    const dirD = rnd() < 0.5 ? 1 : -1, perD = 13 + 2 * rnd(), Rd = 26 + 4 * rnd(), Vd = 2 * Math.PI * Rd / perD, omD = dirD * 2 * Math.PI / perD;
    const nD = ou(0.8, 0.2), aligned = () => Math.abs(angDiff(toward(Dx, Dy, 10).a, h)) <= Math.abs(omD);
    let back = false;
    for (let t = 0; t < 1500; t++) {
      const sink = 2.5 + clamp((alt - patAlt() - 100) / 100, 0, 1.5), dD = Math.hypot(Dx - x, Dy - y);
      if (!back && dD > 150 && aligned()) back = true;
      else if (back && dD < 30) back = false;
      if (back) step(turnTo(toward(Dx, Dy, 11).a), 11, -Math.min(sink, 2.5) + nD());
      else step(omD, Vd, -sink + nD());
      if (alt <= patAlt() + 20 && (back || aligned())) break;
    }
  }

  // 7) Volte: Gegenanflug, Queranflug (Höhe nach Gleitpfad 1:7), dann Endanflug gegen den Wind bis auf den Boden
  const nP = ou(0.8, 0.12), WP = [[Dx, Dy], [Bx, By], [Fx, Fy]];
  for (let k = 0; k < WP.length; k++) {
    const [tx, ty] = WP[k];
    if (Math.hypot(tx - x, ty - y) < 25) continue;
    const lx = tx - x, ly = ty - y;
    for (let t = 0; t < 300; t++) {
      if (Math.hypot(tx - x, ty - y) < 25 || (tx - x) * lx + (ty - y) * ly < 0) break;   // erreicht oder vorbei
      let s = Math.hypot(tx - x, ty - y);
      for (let j = k; j < WP.length; j++) s += Math.hypot((WP[j + 1]?.[0] ?? Lx) - WP[j][0], (WP[j + 1]?.[1] ?? Ly) - WP[j][1]);
      const tgt = landAlt + s / 7, vz = alt < tgt ? -1.0 : -1.2 - clamp((alt - tgt) / 40, 0, 1);
      step(turnTo(toward(tx, ty, 10).a), 10, vz + nP());
    }
  }
  const fx0 = Lx - x, fy0 = Ly - y;
  for (let t = 0; t < 300; t++) {
    const c = toward(Lx, Ly, 9.5);
    if (c.d <= c.gs + 0.5 || (Lx - x) * fx0 + (Ly - y) * fy0 < 0) { h += turnTo(c.a); x = Lx; y = Ly; alt = landAlt; push(); break; }
    step(turnTo(c.a), 9.5, -(alt - landAlt) * Math.min(1, c.gs / c.d), false);
  }
  // 8) ausrollen und stehen
  for (const v of [3, 2, 1, 0.4]) { x += v * Math.sin(h); y += v * Math.cos(h); alt = landAlt; push(); }
  for (let i = 0; i < 20; i++) push();

  // Fixes: Zeit, Koordinaten, Steigen und Tempo aus den Nachbarn (2 s), Kurs über Grund (beim Stehen der letzte)
  const out = [];
  let trk = (h0 / D2R + 360) % 360;
  for (let i = 0; i < P.length; i++) {
    const a = P[Math.max(0, i - 1)], b = P[Math.min(P.length - 1, i + 1)], dt = Math.min(P.length - 1, i + 1) - Math.max(0, i - 1);
    const dx = b[0] - a[0], dy = b[1] - a[1], gs = Math.hypot(dx, dy) / dt;
    if (gs > 0.5) trk = (Math.atan2(dx, dy) / D2R + 360) % 360;
    out.push({
      t: T0 + i * 1000,
      lat: +(lat0 + P[i][1] / M_LAT).toFixed(7), lon: +(lon0 + P[i][0] / mLon).toFixed(7),
      alt: Math.round(P[i][2] * 10) / 10,
      vz: Math.round((b[2] - a[2]) / dt * 100) / 100, gs: Math.round(gs * 100) / 100, trk: Math.round(trk * 10) / 10
    });
  }
  return out;
}
