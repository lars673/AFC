// Routen 2.0: eine Flugaufgabe mit Wendepunkten (Start, Wendepunkte, Ziel) als gemeinsames Format für die Karte,
// den Flugtag-Planer und AFC Go. Rechnet Distanz über Wendepunkt-Ringe, prüft FAI-Dreiecke, macht aus einer mit dem
// Finger gezeichneten Linie Wendepunkte und schreibt die Aufgabe für XCTrack (Datei und QR-Code), GPX und SeeYou.
// Läuft im Browser (als /task.js), im Server und in den Tests. Keine Abhängigkeiten.

const D2R = Math.PI / 180, R_EARTH = 6371000;
const isNum = v => typeof v === 'number' && Number.isFinite(v);

export const TASK_KINDS = {
  ab: { label: 'A nach B', short: 'A → B' },
  hin: { label: 'Hin und zurück', short: 'Hin und zurück' },
  dreieck: { label: 'Flaches Dreieck', short: 'Dreieck' },
  fai: { label: 'FAI-Dreieck', short: 'FAI' },
  frei: { label: 'Freie Strecke', short: 'Frei' }
};
export const TP_RADIUS = 400;           // Standard-Ring in m (wie XCTrack)
export const MAX_POINTS = 12;

/** Distanz in m zwischen zwei Punkten [lat, lon] oder {lat, lon} (Kugel, wie XContest-Näherung). */
export function dist(a, b) {
  const la1 = (a.lat ?? a[0]) * D2R, la2 = (b.lat ?? b[0]) * D2R, dl = ((b.lon ?? b[1]) - (a.lon ?? a[1])) * D2R;
  const x = Math.sin((la2 - la1) / 2) ** 2 + Math.cos(la1) * Math.cos(la2) * Math.sin(dl / 2) ** 2;
  return 2 * R_EARTH * Math.asin(Math.min(1, Math.sqrt(x)));
}
/** Richtung in Grad (0 = Nord) von a nach b. */
export function brg(a, b) {
  const la1 = (a.lat ?? a[0]) * D2R, la2 = (b.lat ?? b[0]) * D2R, dl = ((b.lon ?? b[1]) - (a.lon ?? a[1])) * D2R;
  const y = Math.sin(dl) * Math.cos(la2), x = Math.cos(la1) * Math.sin(la2) - Math.sin(la1) * Math.cos(la2) * Math.cos(dl);
  return (Math.atan2(y, x) / D2R + 360) % 360;
}
/** Punkt in d Metern Richtung deg von p. */
export function move(p, deg, d) {
  const la = (p.lat ?? p[0]) * D2R, lo = (p.lon ?? p[1]) * D2R, t = deg * D2R, a = d / R_EARTH;
  const la2 = Math.asin(Math.sin(la) * Math.cos(a) + Math.cos(la) * Math.sin(a) * Math.cos(t));
  const lo2 = lo + Math.atan2(Math.sin(t) * Math.sin(a) * Math.cos(la), Math.cos(a) - Math.sin(la) * Math.sin(la2));
  return { lat: la2 / D2R, lon: ((lo2 / D2R + 540) % 360) - 180 };
}

const clean = s => String(s ?? '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 40);
/**
 * Aufgabe prüfen und vereinheitlichen (auch für Daten vom Server oder aus einem Link).
 * -> { v:1, kind, name, pts:[{ lat, lon, r, name, alt? }], ... } oder null
 * Bei «hin», «dreieck» und «fai» ist der letzte Punkt der Start (geschlossene Runde); das wird hier ergänzt.
 */
export function normTask(t) {
  if (!t || typeof t !== 'object' || !Array.isArray(t.pts)) return null;
  const kind = TASK_KINDS[t.kind] ? t.kind : 'frei';
  let pts = t.pts.slice(0, MAX_POINTS + 1).map(p => ({
    lat: +p.lat, lon: +p.lon, r: Math.round(Math.min(20000, Math.max(50, isNum(+p.r) && +p.r ? +p.r : TP_RADIUS))),
    name: clean(p.name), ...(isNum(+p.alt) && p.alt !== null && p.alt !== '' ? { alt: Math.round(+p.alt) } : {})
  })).filter(p => isNum(p.lat) && isNum(p.lon) && Math.abs(p.lat) <= 90 && Math.abs(p.lon) <= 180);
  if (pts.length < 2) return null;
  const closed = kind === 'hin' || kind === 'dreieck' || kind === 'fai';
  if (closed && dist(pts[0], pts[pts.length - 1]) > 50) pts.push({ ...pts[0] });
  if (!closed && pts.length > MAX_POINTS) pts = pts.slice(0, MAX_POINTS);
  const out = { v: 1, kind, name: clean(t.name) || autoName({ kind, pts }), pts };
  for (const k of ['id', 'date', 'start']) if (t[k] != null) out[k] = typeof t[k] === 'string' ? t[k].slice(0, 40) : t[k];
  return out;
}
export const isClosed = t => t.kind === 'hin' || t.kind === 'dreieck' || t.kind === 'fai';
function autoName(t) {
  const a = t.pts[0]?.name, b = t.pts[t.pts.length - 1]?.name, mid = t.pts[1]?.name;
  if (isClosed(t)) return a ? `${TASK_KINDS[t.kind].short} ab ${a}` : TASK_KINDS[t.kind].label;
  return a && b ? `${a} → ${b}` : mid ? `Route über ${mid}` : 'Meine Route';
}

/**
 * Kürzeste Strecke durch alle Ringe (Mittelpunkt-Distanz minus Ringe, iterativ optimiert wie XCTrack).
 * -> { m, centerM, legs:[m], touch:[{lat,lon}] } – touch: wo die kürzeste Linie die Ringe berührt.
 */
export function optimizedDistance(task) {
  const P = task.pts, n = P.length;
  if (n < 2) return { m: 0, centerM: 0, legs: [], touch: P.map(p => ({ lat: p.lat, lon: p.lon })) };
  // Start und Ziel: Mitte (Start auf dem Startplatz, Ziel = Landung im Ring zählt ab Rand)
  let touch = P.map(p => ({ lat: p.lat, lon: p.lon }));
  for (let it = 0; it < 6; it++) {
    for (let i = 1; i < n - 1; i++) {
      const p = P[i], a = touch[i - 1], b = touch[i + 1];
      // Richtung zur Winkelhalbierenden: Punkt auf dem Ring, der a und b am nächsten liegt
      const ba = brg(p, a), bb = brg(p, b);
      let mid = (ba + bb) / 2; if (Math.abs(ba - bb) > 180) mid = (mid + 180) % 360;
      const cand = [move(p, mid, p.r), move(p, (mid + 180) % 360, p.r)];
      touch[i] = cand.reduce((m, c) => (dist(a, c) + dist(c, b) < dist(a, m) + dist(m, b) ? c : m), cand[0]);
      if (dist(a, b) < 1 || dist(p, a) <= p.r || dist(p, b) <= p.r) touch[i] = { lat: p.lat, lon: p.lon };
    }
    if (n > 1 && !isClosed(task)) { const g = P[n - 1], a = touch[n - 2]; touch[n - 1] = dist(g, a) > g.r ? move(g, brg(g, a), g.r) : { lat: g.lat, lon: g.lon }; }
  }
  const legs = [];
  for (let i = 1; i < n; i++) legs.push(dist(touch[i - 1], touch[i]));
  let centerM = 0;
  for (let i = 1; i < n; i++) centerM += dist(P[i - 1], P[i]);
  return { m: legs.reduce((s, v) => s + v, 0), centerM, legs, touch };
}

/** FAI-Dreieck: kürzester Schenkel mindestens 28 % der Summe (unter 500 km). Gibt auch das Mass zurück. */
export function faiCheck(task) {
  const P = task.pts;
  if (P.length < 4) return { ok: false, ratio: 0, text: 'Ein Dreieck braucht drei Punkte' };
  const legs = [dist(P[0], P[1]), dist(P[1], P[2]), dist(P[2], P[3] ?? P[0])];
  const sum = legs.reduce((s, v) => s + v, 0), ratio = sum ? Math.min(...legs) / sum : 0;
  return { ok: ratio >= 0.28, ratio: Math.round(ratio * 1000) / 1000, legs, text: ratio >= 0.28 ? 'FAI-Dreieck' : `Kürzester Schenkel ${Math.round(ratio * 100)} %, FAI braucht 28 %` };
}

/** Punkte für ein Dreieck/Hin-und-zurück um einen Start in Richtung deg mit Schenkel ca. legKm. */
export function shapeTask(kind, start, deg, legKm) {
  const s = { lat: start.lat, lon: start.lon, name: start.name || '', r: TP_RADIUS, ...(isNum(start.alt) ? { alt: start.alt } : {}) };
  if (kind === 'hin') return normTask({ kind, pts: [s, { ...move(s, deg, legKm * 1000), r: TP_RADIUS, name: '' }, s] });
  if (kind === 'fai' || kind === 'dreieck') {
    const w = kind === 'fai' ? 30 : 45;   // gleichseitig (FAI) oder flach (langer Schenkel hin und zurück)
    const p1 = move(s, deg - w, legKm * 1000), p2 = move(s, deg + w, legKm * 1000 * (kind === 'fai' ? 1 : 0.8));
    return normTask({ kind, pts: [s, { ...p1, r: TP_RADIUS }, { ...p2, r: TP_RADIUS }, s] });
  }
  return normTask({ kind: 'ab', pts: [s, { ...move(s, deg, legKm * 1000), r: TP_RADIUS }] });
}

/* ---- Skizze: aus einer mit dem Finger gezogenen Linie Wendepunkte machen */
function rdp(pts, eps, kx, ky) {
  if (pts.length < 3) return pts;
  const [a, b] = [pts[0], pts[pts.length - 1]];
  const ax = a[1] * kx, ay = a[0] * ky, bx = b[1] * kx, by = b[0] * ky, dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy;
  let worst = -1, wd = 0;
  for (let i = 1; i < pts.length - 1; i++) {
    const px = pts[i][1] * kx, py = pts[i][0] * ky;
    const t = l2 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / l2)) : 0;
    const d = Math.hypot(px - ax - t * dx, py - ay - t * dy);
    if (d > wd) { wd = d; worst = i; }
  }
  if (wd <= eps) return [a, b];
  return [...rdp(pts.slice(0, worst + 1), eps, kx, ky).slice(0, -1), ...rdp(pts.slice(worst), eps, kx, ky)];
}
/**
 * Skizze -> Aufgabe. line: [[lat,lon], ...] in Zeichenreihenfolge. places: bekannte Punkte [{ lat, lon, name, alt, kind }]
 * (Startplätze, Landeplätze, Gipfel); ein Wendepunkt in deren Nähe (snapM) springt dorthin und übernimmt den Namen.
 * Liegt das Ende nahe beim Anfang, wird es eine geschlossene Runde (Dreieck, FAI oder Hin und zurück).
 */
export function sketchToTask(line, places = [], { snapM = 1500, epsM = null } = {}) {
  const L = (line || []).filter(p => isNum(p?.[0]) && isNum(p?.[1]));
  if (L.length < 2) return null;
  let len = 0; for (let i = 1; i < L.length; i++) len += dist(L[i - 1], L[i]);
  if (len < 500) return null;
  const lat0 = L[0][0], kx = 111320 * Math.cos(lat0 * D2R), ky = 110540;
  const closedSketch = dist(L[0], L[L.length - 1]) < Math.max(1500, len * 0.12);
  let eps = epsM ?? Math.max(400, len * 0.04);
  let simple = rdp(L, eps, kx, ky);
  while (simple.length > MAX_POINTS && eps < len) { eps *= 1.5; simple = rdp(L, eps, kx, ky); }
  if (closedSketch) {
    // die Runde endet am Start; auf die zwei bis drei am weitesten auseinander liegenden Ecken verdichten
    simple[simple.length - 1] = simple[0];
    if (simple.length > 4) {
      const inner = simple.slice(1, -1);
      let best = null;
      for (let i = 0; i < inner.length; i++) for (let j = i + 1; j < inner.length; j++) {
        const per = dist(simple[0], inner[i]) + dist(inner[i], inner[j]) + dist(inner[j], simple[0]);
        if (!best || per > best.per) best = { per, pts: [inner[i], inner[j]] };
      }
      simple = [simple[0], ...best.pts, simple[0]];
    }
  }
  const snap = p => {
    let best = null, bd = snapM;
    for (const s of places) { if (!isNum(s?.lat) || !isNum(s?.lon)) continue; const d = dist(p, s); if (d < bd) { bd = d; best = s; } }
    return best ? { lat: best.lat, lon: best.lon, name: clean(best.name), r: TP_RADIUS, ...(isNum(best.alt) ? { alt: best.alt } : {}) } : { lat: p[0], lon: p[1], name: '', r: TP_RADIUS };
  };
  let pts = simple.map(snap);
  pts = pts.filter((p, i) => i === 0 || dist(p, pts[i - 1]) > 300 || (closedSketch && i === pts.length - 1));
  let kind = 'frei';
  if (closedSketch) {
    const inner = pts.length - 2;
    if (inner <= 1) kind = 'hin';
    else { kind = faiCheck({ pts }).ok ? 'fai' : 'dreieck'; if (inner > 2) kind = 'frei'; }
  } else if (pts.length === 2) kind = 'ab';
  return normTask({ kind, pts });
}

/* ---- Export */
const r5 = v => Math.round(v * 1e5) / 1e5;
/** XCTrack-Datei (.xctsk, Version 1). opts.startUtc '11:30:00Z' (optional, öffnet den Start), deadlineUtc. */
export function toXctsk(task, { startUtc = null, deadlineUtc = null } = {}) {
  const t = normTask(task), P = t.pts;
  const tps = P.map((p, i) => ({
    ...(i === 0 ? { type: 'TAKEOFF' } : i === 1 && P.length > 2 ? { type: 'SSS' } : i === P.length - 1 ? { type: 'ESS' } : {}),
    radius: i === 0 ? Math.max(p.r, 400) : p.r,
    waypoint: { name: (p.name || (i === 0 ? 'START' : i === P.length - 1 ? 'ZIEL' : 'WP' + i)).slice(0, 20), lat: r5(p.lat), lon: r5(p.lon), altSmoothed: p.alt ?? 0, description: '' }
  }));
  const out = { taskType: 'CLASSIC', version: 1, earthModel: 'WGS84', turnpoints: tps, goal: { type: 'CYLINDER', ...(deadlineUtc ? { deadline: deadlineUtc } : {}) } };
  if (P.length > 2) out.sss = { type: 'RACE', direction: 'EXIT', timeGates: [startUtc || '00:00:00Z'] };
  return out;
}
/** Google-Polyline: eine vorzeichenbehaftete Zahl. */
function encNum(v) {
  let n = v < 0 ? ~(v << 1) : v << 1, s = '';
  while (n >= 0x20) { s += String.fromCharCode((0x20 | (n & 0x1f)) + 63); n >>>= 5; }
  return s + String.fromCharCode(n + 63);
}
function decNums(z) {
  const out = []; let i = 0;
  while (i < z.length) {
    let res = 0, shift = 0, b;
    do { b = z.charCodeAt(i++) - 63; res |= (b & 0x1f) << shift; shift += 5; } while (b >= 0x20 && i < z.length);
    out.push(res & 1 ? ~(res >> 1) : res >> 1);
  }
  return out;
}
/** XCTrack-Code für den QR-Code (XCTSK:, Version 2). */
export function toXctskQr(task, opts = {}) {
  const x = toXctsk(task, opts);
  const t = x.turnpoints.map(tp => ({
    z: encNum(Math.round(tp.waypoint.lon * 1e5)) + encNum(Math.round(tp.waypoint.lat * 1e5)) + encNum(Math.round(tp.waypoint.altSmoothed || 0)) + encNum(Math.round(tp.radius)),
    n: tp.waypoint.name, ...(tp.type === 'TAKEOFF' ? { t: 1 } : tp.type === 'SSS' ? { t: 2 } : tp.type === 'ESS' ? { t: 3 } : {})
  }));
  const q = { taskType: 'CLASSIC', version: 2, t, g: { t: 2 } };
  if (x.sss) q.s = { g: x.sss.timeGates, d: 2, t: 1 };
  return 'XCTSK:' + JSON.stringify(q);
}
/** XCTSK:-Code wieder lesen (z.B. vom Wettkampf-Briefing). */
export function fromXctskQr(s) {
  const raw = String(s || '').trim();
  let j;
  try { j = JSON.parse(raw.startsWith('XCTSK:') ? raw.slice(6) : raw); } catch { return null; }
  if (j?.version === 1 && Array.isArray(j.turnpoints)) {
    return normTask({ kind: 'frei', pts: j.turnpoints.map(tp => ({ lat: tp.waypoint?.lat, lon: tp.waypoint?.lon, alt: tp.waypoint?.altSmoothed, r: tp.radius, name: tp.waypoint?.name })) });
  }
  if (j?.version !== 2 || !Array.isArray(j.t)) return null;
  return normTask({ kind: 'frei', pts: j.t.map(tp => { const [lo, la, alt, r] = decNums(String(tp.z || '')); return { lat: la / 1e5, lon: lo / 1e5, alt, r, name: tp.n }; }) });
}
const xml = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[c]);
/** GPX mit Route (rte) und Wegpunkten. */
export function toGpx(task) {
  const t = normTask(task);
  const pt = (tag, p, i) => `<${tag} lat="${r5(p.lat)}" lon="${r5(p.lon)}">${p.alt != null ? `<ele>${p.alt}</ele>` : ''}<name>${xml(p.name || 'WP' + i)}</name></${tag}>`;
  return `<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="AFC" xmlns="http://www.topografix.com/GPX/1/1">\n<metadata><name>${xml(t.name)}</name></metadata>\n${t.pts.map((p, i) => pt('wpt', p, i)).join('\n')}\n<rte><name>${xml(t.name)}</name>\n${t.pts.map((p, i) => pt('rtept', p, i)).join('\n')}\n</rte>\n</gpx>\n`;
}
const cupCoord = (v, lat) => {
  const a = Math.abs(v), d = Math.floor(a), m = (a - d) * 60;
  return String(d).padStart(lat ? 2 : 3, '0') + m.toFixed(3).padStart(6, '0') + (lat ? (v >= 0 ? 'N' : 'S') : (v >= 0 ? 'E' : 'W'));
};
/** SeeYou .cup (Wegpunkte + Aufgabe), liest auch Flymaster, Oudie und XCSoar. */
export function toCup(task) {
  const t = normTask(task), names = t.pts.map((p, i) => (p.name || 'WP' + i).replace(/"/g, ''));
  const rows = t.pts.map((p, i) => `"${names[i]}","WP${i}",CH,${cupCoord(p.lat, true)},${cupCoord(p.lon, false)},${p.alt ?? 0}m,1,,,,""`);
  const seen = new Set(), uniq = rows.filter((r, i) => !seen.has(names[i]) && seen.add(names[i]));
  return `name,code,country,lat,lon,elev,style,rwdir,rwlen,freq,desc\n${uniq.join('\n')}\n-----Related Tasks-----\n"${t.name.replace(/"/g, '')}",${names.map(n => `"${n}"`).join(',')}\n${t.pts.map((p, i) => `ObsZone=${i},Style=${i === 0 ? 2 : i === t.pts.length - 1 ? 3 : 1},R1=${p.r}m,A1=180`).join('\n')}\n`;
}

/* ---- Teilen per Link: kurze Zeichenkette ohne Server (z.B. ?aufgabe=...) */
export function encodeTask(task) {
  const t = normTask(task);
  const z = t.pts.map(p => encNum(Math.round(p.lon * 1e5)) + encNum(Math.round(p.lat * 1e5)) + encNum(p.r)).join('.');
  const n = t.pts.map(p => encodeURIComponent(p.name || '')).join('~');
  return [t.kind, z, n].join('!');
}
export function decodeTask(s) {
  const [kind, z, n] = String(s || '').split('!');
  if (!z) return null;
  const names = (n || '').split('~').map(v => { try { return decodeURIComponent(v); } catch { return ''; } });
  return normTask({ kind, pts: z.split('.').map((zz, i) => { const [lo, la, r] = decNums(zz); return { lat: la / 1e5, lon: lo / 1e5, r, name: names[i] || '' }; }) });
}

/* ---- Im Flug (AFC Go): wo stehe ich in der Aufgabe? */
/**
 * Fortschritt entlang der Aufgabe. state: { next } (Index des nächsten Wendepunkts, Start = 0 gilt als erreicht).
 * pos: { lat, lon }. Gibt den neuen Index und Angaben zum nächsten Punkt zurück. Ein Punkt gilt als erreicht, sobald
 * man in seinem Ring ist (Start: beim Verlassen zählt der erste Wendepunkt als nächster).
 */
export function taskProgress(task, pos, state = { next: 1 }) {
  const P = task.pts;
  let next = Math.min(Math.max(1, state.next | 0), P.length);
  const reached = [];
  while (next < P.length && dist(pos, P[next]) <= P[next].r) { reached.push(next); next++; }
  const done = next >= P.length;
  const tgt = done ? P[P.length - 1] : P[next];
  let restM = done ? 0 : Math.max(0, dist(pos, tgt) - tgt.r);
  for (let i = next + 1; i < P.length; i++) restM += dist(P[i - 1], P[i]);
  return { next, reached, done, tgt, tgtM: Math.max(0, dist(pos, tgt) - (done ? 0 : tgt.r)), tgtBrg: brg(pos, tgt), restM };
}

if (typeof window !== 'undefined') window.AFCTask = { TASK_KINDS, normTask, optimizedDistance, faiCheck, shapeTask, sketchToTask, toXctsk, toXctskQr, fromXctskQr, toGpx, toCup, encodeTask, decodeTask, taskProgress, dist, brg, move, isClosed };
