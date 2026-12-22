// AFC Go: reine Flug-Logik für die Flugkarte. Läuft im Browser (als /go-lib.js) und in den Tests (test/go.test.js).
// Fix:  { t (ms UTC), lat, lon, alt (m ü. M., beste Höhe), vz (m/s), gs (m/s über Grund), trk (Grad, Kurs über Grund) }
// Wind: { speed (km/h), dir (woher, Grad) } wie estimateWind in lib/igc.js.  Schirm: { glide, airspeed (km/h) }.

import { distM } from './igc.js';
import { elevAt } from './pano.js';
import { inPoly, limitMsl } from './airspace.js';

export { distM };

const D2R = Math.PI / 180, MPD = 6371000 * D2R; // Meter pro Grad Breite

/* ---- Vario-Farben (Spur) */

const VARIO_STEPS = [-2.5, -1.5, -0.8, -0.3, 0.3, 1, 2, 3];
/** Sinken blau (dunkel = stark), ruhig grau, Steigen grün bis rot (stark). Index = varioBin. */
export const VARIO_COLORS = ['#1e3a8a', '#2563eb', '#60a5fa', '#a9c7ee', '#b9bfc7', '#8fd6a2', '#22a95b', '#f2a516', '#e5484d'];
export function varioBin(vz) {
  if (!Number.isFinite(vz)) return 4;
  let b = 0;
  for (const s of VARIO_STEPS) if (vz >= s) b++;
  return b;
}

/* ---- Richtung, Kreisen, Steigen */

export function bearing(a, b) {
  const f1 = a.lat * D2R, f2 = b.lat * D2R, dl = (b.lon - a.lon) * D2R;
  const y = Math.sin(dl) * Math.cos(f2), x = Math.cos(f1) * Math.sin(f2) - Math.sin(f1) * Math.cos(f2) * Math.cos(dl);
  return (Math.atan2(y, x) / D2R + 360) % 360;
}
const wrap180 = d => ((d % 360) + 540) % 360 - 180;

/** Die Fixe der letzten sec Sekunden (bezogen auf den letzten Fix). */
function recent(fixes, sec) {
  if (!fixes?.length) return [];
  const t0 = fixes[fixes.length - 1].t - sec * 1000;
  let i = fixes.length - 1;
  while (i > 0 && fixes[i - 1].t >= t0) i--;
  return fixes.slice(i);
}

/** Summe der Richtungsänderungen (Grad, + = rechts herum) und deren Dauer (s) in den letzten sec Sekunden.
 *  Nur Stücke mit mindestens 3 m/s zählen, sonst dreht am Boden das GPS-Rauschen die Richtung wild. */
function turnSum(fixes, sec) {
  const fx = recent(fixes, sec);
  let sum = 0, prev = null, t1 = null, t2 = null;
  for (let i = 1; i < fx.length; i++) {
    const a = fx[i - 1], b = fx[i], d = distM(a, b), dt = (b.t - a.t) / 1000;
    const v = Number.isFinite(b.gs) ? b.gs : d / dt;
    if (!(dt > 0) || d < 2 || !(v >= 3)) { prev = null; continue; }
    const h = bearing(a, b);
    if (prev != null) { sum += wrap180(h - prev); if (t1 == null) t1 = a.t; t2 = b.t; }
    prev = h;
  }
  return { sum, sec: t1 == null ? 0 : (t2 - t1) / 1000 };
}
/** Drehrate in Grad pro Sekunde (+ = rechts herum). */
export function turnRate(fixes, sec = 20) {
  const r = turnSum(fixes, sec);
  return r.sec > 0 ? r.sum / r.sec : 0;
}
/** Kreisen: in den letzten 20 s mindestens 300° in eine Richtung gedreht. */
export function isCircling(fixes, sec = 20) {
  return Math.abs(turnSum(fixes, sec).sum) >= 300;
}
/** Steigen (m/s) aus der Höhe der letzten sec Sekunden, für Quellen ohne Luftdruck (Browser). */
export function vzFromAlt(fixes, sec = 4) {
  const fx = recent(fixes, sec);
  if (fx.length < 2) return 0;
  const a = fx[0], b = fx[fx.length - 1], dt = (b.t - a.t) / 1000;
  return dt > 0 && Number.isFinite(a.alt) && Number.isFinite(b.alt) ? (b.alt - a.alt) / dt : 0;
}

/* ---- Gleitzahl zu Landeplätzen */

/** Nötige Gleitzahl von from nach to (beide { lat, lon, alt }), mit margin Metern Reserve über dem Ziel. */
export function glideNeed(from, to, margin = 50) {
  const dist = distM(from, to), h = from.alt - to.alt - margin;
  return { dist, need: h > 0 ? dist / h : Infinity };
}
/** Erreichbare Gleitzahl über Grund in Richtung brg: Schirm-Gleitzahl mal (Tempo über Grund / Fluggeschwindigkeit).
 *  Seitenwind wird vorgehalten (kostet Tempo), Rückenwind zählt dazu. 0 = kommt nicht vorwärts. */
export function glideCan(perf, wind, brg) {
  const V = perf.airspeed, g = perf.glide;
  if (!wind || !(wind.speed > 0) || !Number.isFinite(wind.dir)) return g;
  const to = (wind.dir + 180) * D2R, b = brg * D2R;
  const wt = wind.speed * Math.cos(b - to), wc = wind.speed * Math.sin(b - to);
  if (wc * wc >= V * V) return 0;
  const gs = Math.sqrt(V * V - wc * wc) + wt;
  return gs > 0 ? g * gs / V : 0;
}
/** 'ok' ab 1,25-facher Reserve, 'tight' knapp erreichbar, 'no' nicht erreichbar. */
export function glideVerdict(need, can) {
  if (!(can > 0) || !Number.isFinite(need)) return 'no';
  if (can >= 1.25 * need) return 'ok';
  return can >= need ? 'tight' : 'no';
}

const SKIP_START = 200, SKIP_END = 300, STEP = 100;
/**
 * Liegt Gelände auf der Gleitlinie von from nach to? Mit glide sinkt die Linie mit 1/glide ab from.alt, sonst geht sie
 * gerade von from.alt nach to.alt. Geprüft alle 100 m im Raster (lib/pano.js), mit clearance Metern Abstand; die
 * ersten 200 m und die letzten 300 m nicht (Raster 250 m: am eigenen Ort und am Landeplatz zu grob).
 * true = Gelände im Weg, false = frei, null = kein Raster dort.
 */
export function terrainBlocked(grid, from, to, clearance = 50, glide = null) {
  if (!grid) return null;
  const dist = distM(from, to);
  if (dist < SKIP_START + SKIP_END) return elevAt(grid, (from.lat + to.lat) / 2, (from.lon + to.lon) / 2) == null ? null : false;
  let checked = 0;
  for (let s = SKIP_START; s <= dist - SKIP_END; s += STEP) {
    const f = s / dist, e = elevAt(grid, from.lat + (to.lat - from.lat) * f, from.lon + (to.lon - from.lon) * f);
    if (e == null) continue;
    checked++;
    const line = glide > 0 ? from.alt - s / glide : from.alt + (to.alt - from.alt) * f;
    if (e + clearance > line) return true;
  }
  return checked ? false : null;
}

/**
 * Landeplätze im Umkreis von maxKm mit nötiger und erreichbarer Gleitzahl, nach Distanz sortiert.
 * Gelände im Weg macht 'no'. Ohne Höhe gibt es nur Distanz und Richtung (verdict null).
 */
export function landingsGlide(list, pos, perf, wind, grid, maxKm = 25) {
  const out = [];
  if (!pos || !Number.isFinite(pos.lat) || !Number.isFinite(pos.lon)) return out;
  for (const l of list || []) {
    if (!Number.isFinite(l?.lat) || !Number.isFinite(l?.lon)) continue;
    const dist = distM(pos, l);
    if (dist > maxKm * 1000) continue;
    const e = { id: l.id, name: l.short || l.name, lat: l.lat, lon: l.lon, alt: l.alt, dist, brg: bearing(pos, l), need: null, can: null, verdict: null, blocked: null, arrive: null };
    if (Number.isFinite(pos.alt) && Number.isFinite(l.alt)) {
      e.need = glideNeed(pos, l).need;
      e.can = glideCan(perf, wind, e.brg);
      e.arrive = e.can > 0 ? Math.round(pos.alt - dist / e.can - l.alt) : null;
      e.blocked = terrainBlocked(grid, pos, { lat: l.lat, lon: l.lon, alt: l.alt + 50 }, 50, e.can > 0 ? e.can : null);
      e.verdict = e.blocked ? 'no' : glideVerdict(e.need, e.can);
    }
    out.push(e);
  }
  return out.sort((a, b) => a.dist - b.dist);
}

/* ---- Lufträume und Kabel */

/** Kürzester Abstand (m) vom Punkt zur Linie pts [[lat, lon], …] (lokal eben); closed verbindet den letzten mit dem ersten Punkt. */
function lineDistM(lat, lon, pts, closed) {
  const kx = MPD * Math.cos(lat * D2R), n = pts.length;
  const xy = p => [(p[1] - lon) * kx, (p[0] - lat) * MPD];
  if (n === 1) { const [x, y] = xy(pts[0]); return Math.hypot(x, y); }
  let best = Infinity;
  for (let i = closed ? 0 : 1; i < n; i++) {
    const [x1, y1] = xy(pts[i === 0 ? n - 1 : i - 1]), [x2, y2] = xy(pts[i]);
    const dx = x2 - x1, dy = y2 - y1, l2 = dx * dx + dy * dy;
    const t = l2 ? Math.max(0, Math.min(1, -(x1 * dx + y1 * dy) / l2)) : 0;
    best = Math.min(best, Math.hypot(x1 + t * dx, y1 + t * dy));
  }
  return best;
}

/**
 * Lufträume am Ort (Einträge wie /api/airspace: { n, c, k, lo, hi, b, p }); ground = Gelände am Ort (für «über Grund»).
 * inside: man ist drin (Abstand zur Obergrenze, zur Untergrenze und zum Rand), below: man ist darunter (Abstand zur
 * Untergrenze), near: in höchstens nearM Metern daneben und auf passender Höhe. Jeweils das Dringendste zuerst.
 */
export function airspaceState(spaces, pos, ground = 0, nearM = 2000) {
  const res = { inside: [], below: [], near: [] };
  if (!spaces?.length || !pos || !Number.isFinite(pos.lat) || !Number.isFinite(pos.lon)) return res;
  const alt = Number.isFinite(pos.alt) ? pos.alt : null;
  const padLat = nearM / MPD, padLon = nearM / (MPD * Math.cos(pos.lat * D2R));
  for (const a of spaces) {
    const b = a.b, p = a.p;
    if (!Array.isArray(p) || p.length < 3) continue;
    if (b && (pos.lat < b[0] - padLat || pos.lat > b[2] + padLat || pos.lon < b[1] - padLon || pos.lon > b[3] + padLon)) continue;
    const floor = a.lo ? limitMsl(a.lo, ground) : ground, ceil = a.hi ? limitMsl(a.hi, ground) : 99999;
    const base = { name: a.n, cls: a.c, kind: a.k, floor: Math.round(floor), ceil: Math.round(ceil) };
    if (inPoly(pos.lat, pos.lon, p)) {
      if (alt == null || (alt >= floor && alt <= ceil)) {
        res.inside.push({ ...base, toCeil: alt == null ? null : Math.round(ceil - alt), toFloor: alt == null ? null : Math.round(alt - floor), edgeM: Math.round(lineDistM(pos.lat, pos.lon, p, true)) });
      } else if (alt < floor) res.below.push({ ...base, toFloor: Math.round(floor - alt) });
      continue;
    }
    if (alt != null && (alt < floor - 100 || alt > ceil + 100)) continue;
    const d = lineDistM(pos.lat, pos.lon, p, true);
    if (d <= nearM) res.near.push({ ...base, distM: Math.round(d) });
  }
  res.inside.sort((x, y) => (x.toCeil ?? 0) - (y.toCeil ?? 0));
  res.below.sort((x, y) => x.toFloor - y.toFloor);
  res.near.sort((x, y) => x.distM - y.distM);
  return res;
}

/**
 * Kabel und Seilbahnen (Einträge wie /api/obstacles, ohne Einzelpunkte) auf dem Weg der nächsten sec Sekunden:
 * Vorausschau gs·sec (200 bis 1500 m) in Flugrichtung trk, Treffer wenn die Leitung höchstens corridor Meter neben dem
 * Weg liegt. distM = Weg bis zur engsten Stelle. Leitungen, die mehr als 100 m unter einem liegen, zählen nicht:
 * - top (höchster Punkt ü. M.) gilt für die ganze Leitung, bei langen Stromleitungen oft weit weg;
 * - mit ground(lat, lon) (Gelände in m ü. M.) zählt darum auch die Höhe über Grund an der engsten Stelle: höher als
 *   h (höchste Stelle der Leitung über Grund) + 100 m über dem höchsten Gelände rund um die engste Stelle, mit dem
 *   Sinken bis dorthin, ist man über jeder Stelle der Leitung.
 */
export function cablesAhead(cables, pos, trk, gs, { sec = 45, corridor = 150, ground = null } = {}) {
  if (!cables?.length || !pos || !Number.isFinite(trk)) return [];
  const look = Math.max(200, Math.min(1500, (Number.isFinite(gs) ? gs : 0) * sec));
  const kx = MPD * Math.cos(pos.lat * D2R), dx = Math.sin(trk * D2R), dy = Math.cos(trk * D2R);
  const pad = look + corridor, padLat = pad / MPD, padLon = pad / kx;
  const out = [];
  for (const c of cables) {
    if (c.k === 'pt' || !Array.isArray(c.g)) continue;
    if (Number.isFinite(pos.alt) && Number.isFinite(c.top) && pos.alt > c.top + 100) continue;
    const b = c.b;
    if (b && (pos.lat < b[0] - padLat || pos.lat > b[2] + padLat || pos.lon < b[1] - padLon || pos.lon > b[3] + padLon)) continue;
    let best = Infinity, at = 0;
    for (let s = 0; s <= look; s += 20) {
      const lat = pos.lat + dy * s / MPD, lon = pos.lon + dx * s / kx;
      let d = Infinity;
      for (const seg of c.g) if (seg.length) d = Math.min(d, lineDistM(lat, lon, seg, false));
      if (d < best) { best = d; at = s; }
    }
    if (best > corridor) continue;
    if (ground && Number.isFinite(pos.alt) && Number.isFinite(c.h)) {
      // höchstes Gelände rund um die engste Stelle (±50 m): das Raster glättet steile Hänge und Grate
      const lat0 = pos.lat + dy * at / MPD, lon0 = pos.lon + dx * at / kx, o = 50 / MPD, ol = 50 / kx;
      const gs5 = [[0, 0], [o, 0], [-o, 0], [0, ol], [0, -ol]].map(([a, e]) => ground(lat0 + a, lon0 + e)).filter(Number.isFinite);
      const g = gs5.length ? Math.max(...gs5) : null;
      const sink = Number.isFinite(pos.vz) && pos.vz < 0 && Number.isFinite(gs) && gs > 0 ? -pos.vz * at / gs : 0;
      if (Number.isFinite(g) && pos.alt - sink - g > c.h + 100) continue;
    }
    out.push({ id: c.id, name: c.t || 'Kabel', distM: at, h: c.h ?? null, top: c.top ?? null });
  }
  return out.sort((a, b) => a.distM - b.distM);
}

/* ---- Spur und Zahlen */

/** Spur in Stücke gleicher Vario-Farbe; aufeinanderfolgende Stücke teilen sich einen Punkt (keine Lücken). */
export function trackSegments(fixes) {
  const out = [];
  if (!fixes?.length) return out;
  let cur = { bin: varioBin(fixes[0].vz), pts: [[fixes[0].lat, fixes[0].lon]] };
  for (let i = 1; i < fixes.length; i++) {
    const p = [fixes[i].lat, fixes[i].lon], bin = varioBin(fixes[i].vz);
    cur.pts.push(p);
    if (bin !== cur.bin) { out.push(cur); cur = { bin, pts: [p] }; }
  }
  if (cur.pts.length >= 2) out.push(cur);
  return out;
}

export const fmtAlt = m => (Number.isFinite(m) ? String(Math.round(m)) : '–');
export function fmtVz(v) {
  if (!Number.isFinite(v)) return '–';
  const r = Math.round(v * 10) / 10;
  return r === 0 ? '0,0' : (r > 0 ? '+' : '−') + Math.abs(r).toFixed(1).replace('.', ',');
}
/** Flugzeit als h:mm. */
export function fmtDur(ms) {
  const m = Math.max(0, Math.floor((ms || 0) / 60000));
  return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`;
}

/* ---- Variometer über Bluetooth (nur iPhone-App) */
/** Klingt der Name nach einem Variometer? Nur für die Reihenfolge der Liste: ob es eines ist, zeigen erst seine Daten. */
export const varioName = n => /xc.?t|vario|fly|bip|stodeus|naviter|oudie|hyper|skytraxx|sensbox|syride|digifly|volirium|ascent|br(ä|ae|a)uniger/i.test(n || '');
/** Zustand des Variometers in Worten. cls: ok (liefert), warn (gemerkt, liefert aber nicht), '' (keines). */
export function varioText(v) {
  if (!v) return { cls: '', text: '' };
  if (v.state === 'unsupported') return { cls: 'warn', text: 'Dieses Gerät kann kein Bluetooth LE.' };
  if (v.state === 'denied') return { cls: 'warn', text: 'Bluetooth ist für AFC nicht erlaubt.', settings: true };
  if (v.state === 'off') return { cls: 'warn', text: 'Bluetooth ist ausgeschaltet. Schalte es im Kontrollzentrum ein.' };
  if (!v.name) return { cls: '', text: '' };
  if (v.state !== 'connected') return { cls: 'warn', text: 'Nicht verbunden. AFC verbindet von selbst, sobald es eingeschaltet und in der Nähe ist. Bis dahin gelten die Daten des iPhones.' };
  if (v.unreadable) return { cls: 'warn', text: 'Verbunden, sendet aber nichts, was AFC lesen kann. Stelle am Variometer die Bluetooth-Ausgabe auf XCTRC, LK8EX1 oder LXWP0. Bis dahin gelten die Daten des iPhones.' };
  if (!v.reading) return { cls: 'warn', text: 'Verbunden, wartet auf Daten.' };
  const baro = Number.isFinite(v.alt) || Number.isFinite(v.vz);
  if (v.gps) return { cls: 'ok', text: baro ? 'GPS, Höhe und Steigen kommen vom Variometer.' : 'Das GPS kommt vom Variometer, das Steigen vom iPhone.' };
  return { cls: 'ok', text: 'Höhe und Steigen kommen vom Variometer. Es sendet kein GPS, die Position kommt vom iPhone.' };
}
