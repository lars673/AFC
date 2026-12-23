// XC-Routenplaner: kürzeste Flugzeit von A nach B über ein Raster (ca. 500 m) mit der Flughöhe als Zustand:
// Gleiten kostet Höhe, Thermik bringt sie zurück. Gewichtet nach Thermik, Abstand zum Gelände, Wind auf
// Flughöhe und erreichbaren Landeplätzen.
// Läuft im Browser (als /route.js) und in den Tests.

const D2R = Math.PI / 180;
const isNum = v => typeof v === 'number' && Number.isFinite(v);

export const ROUTE_MODES = {
  safe: { label: 'Sicher', weak: 2.5, noLanding: 1.5, lowClear: 1.0 },
  fast: { label: 'Schnell', weak: 1.0, noLanding: 0.3, lowClear: 0.3 }
};

/**
 * field: { la0, lo0, dla, dlo, nx, ny, q, top, ground, u, v, wstar, needH } – Arrays je Zelle (Zeile von Süden):
 *   q Thermikgüte 0–1, top Thermikobergrenze m, ground höchstes Gelände m, u/v Wind km/h (wohin), wstar m/s,
 *   needH Mindesthöhe m, um von hier einen Landeplatz zu erreichen (Infinity = keiner)
 * opts.startAlt: Höhe beim Start (Startplatz); ohne Angabe das Gelände bei A.
 * opts.air: { lo, hi, name } je Zelle das unterste gesperrte Luftraumband in m ü. M. (NaN = frei, lib/airspace.js).
 *   Die Route bleibt darunter (oder darüber); wo ein Luftraum bis zum Boden reicht, geht sie aussen herum.
 * Gerechnet wird mit der Flughöhe: im Gleitflug sinkt man (Gleitzahl), in brauchbarer Thermik steigt man bis zur
 * Obergrenze. Damit geht auch ein reiner Gleitflug ohne Thermik, solange die Höhe reicht.
 * -> { ok, path:[[lat,lon]...], cells, heights, distKm, hours, avgKmh, climbs, issues:[{ kind, text, at }] }
 */
export function planRoute(field, from, to, { mode = 'safe', airspeed = 36, startAlt = null, glide = 7, later = [], air = null, goalR = 0, t0 = 0, obst = null, launch = true } = {}) {
  // goalR: Ring um das Ziel in m (Wendepunkt gilt als erreicht, sobald man im Ring ist); t0: Stunden seit Flugbeginn
  // (Wetter der späteren Stunden); obst: je Zelle die höchste Kabel-/Hindernishöhe m ü. M. (NaN = keins), darunter
  // fliegt die Route nicht durch; launch: false für Abschnitte, die in der Luft beginnen (kein Hangflug am Start)
  // later: Felder für die folgenden Stunden (gleiches Raster); das Wetter ändert sich während des Flugs mit
  const M = ROUTE_MODES[mode] || ROUTE_MODES.safe, hourly = [field, ...later];
  let F = field;
  const use = t => (F = hourly[Math.min(hourly.length - 1, Math.max(0, Math.floor(t + t0)))]);
  const cellOf = p => {
    const x = Math.round((p[1] - F.lo0) / F.dlo), y = Math.round((p[0] - F.la0) / F.dla);
    return x < 0 || y < 0 || x >= F.nx || y >= F.ny ? -1 : y * F.nx + x;
  };
  const start = cellOf(from), goal = cellOf(to);
  if (start < 0 || goal < 0) return { ok: false, reason: 'Punkt ausserhalb des Gebiets' };
  const N = F.nx * F.ny;
  // Zielzellen: die Zielzelle und alle Zellen, deren Mitte im Ring liegt
  const inGoal = new Uint8Array(N); inGoal[goal] = 1;
  if (goalR > 0) {
    const ry = Math.ceil(goalR / 1000 / (F.dla * 111.32)) + 1, rx = Math.ceil(goalR / 1000 / (F.dlo * 111.32 * Math.cos(to[0] * D2R))) + 1;
    const gx = goal % F.nx, gy = Math.floor(goal / F.nx);
    for (let y = Math.max(0, gy - ry); y <= Math.min(F.ny - 1, gy + ry); y++) for (let x = Math.max(0, gx - rx); x <= Math.min(F.nx - 1, gx + rx); x++) {
      const la = F.la0 + y * F.dla, lo = F.lo0 + x * F.dlo;
      if (Math.hypot((la - to[0]) * 111.32, (lo - to[1]) * 111.32 * Math.cos(to[0] * D2R)) * 1000 <= goalR) inGoal[y * F.nx + x] = 1;
    }
  }
  const isGoal = k => inGoal[k] === 1;
  const OBST_GAP = 100;   // so viel über dem höchsten Kabel bleiben
  const obstTop = k => (obst && isNum(obst[k]) ? obst[k] : -Infinity);
  const kmY = F.dla * 111.32, kmX = lat => F.dlo * 111.32 * Math.cos(lat * D2R);
  const latOf = k => F.la0 + Math.floor(k / F.nx) * F.dla, lonOf = k => F.lo0 + (k % F.nx) * F.dlo;
  const top = k => (isNum(F.top[k]) ? F.top[k] : -Infinity);
  const lift = k => (F.q[k] || 0) >= 0.3 && (F.wstar[k] || 0) >= 0.8;   // hier kann man kurbeln
  const climbRate = k => Math.max(0.5, (F.wstar[k] || 0) * 0.6);          // m/s im Schnitt
  const MIN_AGL = mode === 'safe' ? 200 : 120;                             // Mindestabstand zum Gelände im Gleitflug
  const h0 = isNum(startAlt) ? startAlt : F.ground[start];
  const AIR_GAP = 50;   // Abstand zur Luftraumgrenze
  const band = k => (air && !Number.isNaN(air.lo[k]) ? [air.lo[k], air.hi[k]] : null);
  // Höhe in der Zelle mit Luftraum: im Band nicht erlaubt -> unter die Untergrenze sinken
  const airCap = (k, h) => { const b = band(k); return !b || h < b[0] - AIR_GAP || h > b[1] + AIR_GAP ? h : b[0] - AIR_GAP; };

  function step(a, b, h, t) {
    use(t);
    const ya = Math.floor(a / F.nx), yb = Math.floor(b / F.nx), lat = (latOf(a) + latOf(b)) / 2;
    const dx = ((b % F.nx) - (a % F.nx)) * kmX(lat), dy = (yb - ya) * kmY, dist = Math.hypot(dx, dy);
    const ux = dx / dist, uy = dy / dist;
    const wu = ((F.u[a] || 0) + (F.u[b] || 0)) / 2, wv = ((F.v[a] || 0) + (F.v[b] || 0)) / 2;
    const along = wu * ux + wv * uy, cross = wu * -uy + wv * ux;
    if (Math.abs(cross) >= airspeed * 0.9) return null;
    const gs = Math.sqrt(airspeed * airspeed - cross * cross) + along;
    if (gs < 8) return null;                                    // Gegenwind zu stark
    // Sinken im Gleitflug: Gleitzahl gegenüber Luft, Wind verlängert oder verkürzt den Weg über Grund
    let h2 = airCap(b, h - dist * 1000 / (glide * gs / airspeed));
    // Am Startplatz selbst (erster Kilometer) liegt man noch nah am Hang, das ist normal
    const nearStart = launch && Math.hypot(((b % F.nx) - (start % F.nx)) * kmX(lat), (yb - Math.floor(start / F.nx)) * kmY) <= 1;
    if (!isGoal(b) && h2 - F.ground[b] < (nearStart ? -50 : MIN_AGL)) return null;
    // Kabel und Seilbahnen: nicht auf ihrer Höhe durch die Zelle (am Start und am Ziel ist man ohnehin tief)
    if (!isGoal(b) && !nearStart && h2 < obstTop(b) + OBST_GAP) return null;
    // Luftraum bis zum Boden (z.B. Kontrollzone): nur das Ziel selbst darf darin liegen
    if (!isGoal(b) && band(b) && h2 < band(b)[0] - AIR_GAP + 1 && band(b)[0] - AIR_GAP - F.ground[b] < (nearStart ? 0 : MIN_AGL)) return null;
    if (isGoal(b) && h2 < F.ground[b]) return null;
    const q = Math.min(F.q[a] || 0, F.q[b] || 0);
    const variant = (h, climb) => {
      const landOk = h >= (F.needH?.[b] ?? Infinity);
      // Tief über Grund ist nur heikel, wenn kein Landeplatz mehr erreichbar ist (der Endanflug ist immer tief)
      const pen = 1 + M.weak * (1 - q) * 0.5 + (landOk ? 0 : M.noLanding + (h - F.ground[b] < 500 ? M.lowClear : 0));
      return { dist, gs, h, climb, cost: dist / gs * pen + climb };
    };
    // Durchgleiten oder in der Thermik aufdrehen: beide Möglichkeiten weiterverfolgen
    const out = [variant(h2, 0)];
    // Steigen nur bis unter einen Luftraum (ausser man ist schon darüber)
    const bb = band(b), tb = bb && h2 < bb[0] ? Math.min(top(b), bb[0] - AIR_GAP) : top(b);
    if (lift(b) && tb > h2 + 100) out.push(variant(tb, (tb - h2) / climbRate(b) / 3600));
    return out;
  }

  // Dijkstra über (Zelle, Höhe): je Zelle zählt die schnellste Ankunft, eine deutlich höhere Ankunft bleibt zusätzlich im Rennen
  const NB = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1], [2, 1], [2, -1], [-2, 1], [-2, -1], [1, 2], [1, -2], [-1, 2], [-1, -2]];
  const bestC = new Float64Array(N).fill(Infinity), bestH = new Float64Array(N).fill(-Infinity);
  const labels = [];          // [cost, cell, height, parentLabel, dist, time, climb]
  const heap = [];
  const push = (l) => { heap.push(l); let i = heap.length - 1; while (i > 0) { const p = (i - 1) >> 1; if (labels[heap[p]][0] <= labels[heap[i]][0]) break; [heap[p], heap[i]] = [heap[i], heap[p]]; i = p; } };
  const pop = () => { const t = heap[0], last = heap.pop(); if (heap.length) { heap[0] = last; let i = 0; for (;;) { const l = 2 * i + 1, r = l + 1; let m = i; if (l < heap.length && labels[heap[l]][0] < labels[heap[m]][0]) m = l; if (r < heap.length && labels[heap[r]][0] < labels[heap[m]][0]) m = r; if (m === i) break; [heap[m], heap[i]] = [heap[i], heap[m]]; i = m; } } return t; };
  const add = (c, k, h, parent, e) => {
    if (!(c < bestC[k] || h > bestH[k] + 150)) return;
    if (c < bestC[k]) bestC[k] = c;
    if (h > bestH[k]) bestH[k] = h;
    const t = (parent >= 0 ? labels[parent][8] : 0) + (e ? e.dist / e.gs + (e.climb || 0) : 0);   // Flugzeit seit Start in h
    labels.push([c, k, h, parent, e?.dist || 0, e ? e.dist / e.gs : 0, e?.climb || 0, e?.gs || null, t]);
    push(labels.length - 1);
  };
  // Direkt losgleiten oder zuerst am Start aufdrehen: beide Varianten bleiben im Rennen
  add(0, start, h0, -1, null);
  const sb = band(start), topS = sb && h0 < sb[0] ? Math.min(top(start), sb[0] - AIR_GAP) : top(start);
  if (lift(start) && topS > h0 + 100) add((topS - h0) / climbRate(start) / 3600, start, topS, -1, { dist: 0, gs: 1, climb: (topS - h0) / climbRate(start) / 3600 });
  let found = -1, budget = 400000;
  while (heap.length && budget-- > 0) {
    const li = pop(), [c, k, h, , , , , , t] = labels[li];
    if (isGoal(k)) { found = li; break; }
    if (c > bestC[k] && h <= bestH[k] - 150) continue;
    const x = k % F.nx, y = Math.floor(k / F.nx);
    for (const [dx, dy] of NB) {
      const nx = x + dx, ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= F.nx || ny >= F.ny) continue;
      const j = ny * F.nx + nx;
      // Sprünge über zwei Zellen: auch die überflogene Zelle muss unter der Flughöhe liegen
      if (Math.abs(dx) === 2 || Math.abs(dy) === 2) { const m = (y + Math.round(dy / 2)) * F.nx + x + Math.round(dx / 2); if (F.ground[m] > h - 100 || airCap(m, h) !== h || (h < obstTop(m) + OBST_GAP && !isGoal(m))) continue; }
      const es = step(k, j, h, t);
      if (es) for (const e of es) add(c + e.cost, j, e.h, li, e);
    }
  }
  if (found < 0) return { ok: false, reason: 'Keine fliegbare Route: Die Höhe reicht nicht, die Thermik ist zu schwach oder zu tief, oder der Gegenwind ist zu stark' };

  const chain = [];
  for (let l = found; l !== -1; l = labels[l][3]) chain.unshift(labels[l]);
  const cells = chain.map(l => l[1]), heights = chain.map(l => Math.round(l[2])), times = chain.map(l => Math.round(l[8] * 1000) / 1000);
  const endCell = cells[cells.length - 1];
  let distKm = 0, hours = chain[0][6] || 0, climbs = chain[0][6] > 0 ? 1 : 0;
  const segs = [];
  for (let i = 1; i < chain.length; i++) {
    const [, k, h, , dist, time, climb, gs, t] = chain[i];
    distKm += dist; hours += time + climb;
    if (climb > 0) climbs++;
    segs.push({ k, dist, gs, h, glide: climb === 0, F: hourly[Math.min(hourly.length - 1, Math.max(0, Math.floor(t - time - climb + t0)))] });
  }

  const issues = [];
  const at = k => [latOf(k), lonOf(k)];
  const run = (test, minKm, make) => {
    let len = 0, first = null, worst = null;
    const flush = () => { if (len >= minKm) issues.push(make(len, first, worst)); len = 0; first = null; worst = null; };
    for (const s of segs) { if (test(s)) { len += s.dist; first ??= s; worst = !worst || s.h - F.ground[s.k] < worst.h - F.ground[worst.k] ? s : worst; } else flush(); }
    flush();
  };
  const lifts = (s2) => (s2.F.q[s2.k] || 0) >= 0.3 && (s2.F.wstar[s2.k] || 0) >= 0.8;
  const pureGlide = climbs === 0;   // reiner Gleitflug: dann ist «ohne Thermik» kein Warnsignal
  run(s => !pureGlide && s.glide && !lifts(s), 3, (len, s) => ({ kind: 'weak', at: at(s.k), text: `${Math.round(len)} km Gleitflug ohne brauchbare Thermik: mit voller Höhe einsteigen` }));
  run(s => !isGoal(s.k) && s.h - F.ground[s.k] < 500 && s.h < (s.F.needH?.[s.k] ?? Infinity), 1, (len, s, w) => ({ kind: 'low', at: at(w.k), text: `nur ca. ${Math.round((w.h - F.ground[w.k]) / 50) * 50} m über dem Gelände: knapp, mit Reserve anfliegen` }));
  run(s => s.gs < 22, 3, (len, s) => ({ kind: 'head', at: at(s.k), text: `${Math.round(len)} km mit Gegenwind (über Grund ca. ${Math.round(s.gs)} km/h)` }));
  run(s => !isGoal(s.k) && s.h < (s.F.needH?.[s.k] ?? Infinity), 2, (len, s) => ({ kind: 'land', at: at(s.k), text: `${Math.round(len)} km ohne bekannten Landeplatz im Gleitbereich` }));
  // Lufträume entlang der Route: je Luftraum ein Hinweis
  if (air) {
    const seen = new Map();
    for (const s of segs) { const b = band(s.k); if (b && s.h < b[0] && !seen.has(air.name[s.k])) seen.set(air.name[s.k], { s, lo: b[0] }); }
    for (const [name, { s, lo }] of seen) {
      const inside = lo - F.ground[s.k] < MIN_AGL;
      issues.push({ kind: 'air', at: at(s.k), text: inside ? `Ziel liegt in «${name}»: Landung dort nur mit Bewilligung` : `Unter «${name}» durch: unter ${Math.round(lo)} m ü. M. bleiben` });
    }
  }
  // Kabel knapp unter der Route (weniger als 250 m darunter): Hinweis, damit man sie im Flug kennt
  if (obst) {
    const seenC = new Set();
    for (const s of segs) { const o = obstTop(s.k); if (o > -Infinity && s.h - o < 250 && !seenC.has(Math.round(o / 50))) { seenC.add(Math.round(o / 50)); issues.push({ kind: 'cable', at: at(s.k), text: `Kabel bis ${Math.round(o)} m ü. M. unter der Route: mindestens ${OBST_GAP} m darüber bleiben` }); } }
  }
  const arrive = heights[heights.length - 1] - F.ground[endCell];
  // Höhenprofil entlang der Route: Gelände, Flughöhe, Thermik-Obergrenze, Luftraum-Untergrenze, Kabel
  let along = 0;
  const profile = cells.map((k, i) => {
    if (i) { const a = cells[i - 1], la = (latOf(a) + latOf(k)) / 2; along += Math.hypot(((k % F.nx) - (a % F.nx)) * kmX(la), (Math.floor(k / F.nx) - Math.floor(a / F.nx)) * kmY); }
    const Fk = hourly[Math.min(hourly.length - 1, Math.max(0, Math.floor(times[i] + t0)))];
    return { km: Math.round(along * 100) / 100, ground: Math.round(F.ground[k]), h: heights[i], top: isNum(Fk.top[k]) ? Math.round(Fk.top[k]) : null, air: band(k) ? Math.round(band(k)[0]) : null, obst: obstTop(k) > -Infinity ? Math.round(obstTop(k)) : null, t: times[i] };
  });

  return {
    ok: true, mode, cells, heights, times, profile, end: at(endCell), path: cells.map(at), distKm: Math.round(distKm * 10) / 10, climbs,
    arriveAgl: Math.round(arrive), hours: Math.round(hours * 10) / 10, avgKmh: hours > 0 ? Math.round(distKm / hours) : null, issues
  };
}

/**
 * Routen 2.0: eine ganze Aufgabe (Start, Wendepunkte, Ziel) Abschnitt für Abschnitt rechnen. Höhe und Uhrzeit am Ende
 * eines Abschnitts sind der Anfang des nächsten; das Wetter der späteren Stunden zählt mit (opts.later).
 * task: { kind, pts:[{ lat, lon, r, name, alt }] } (siehe lib/task.js). opts wie planRoute, dazu startHour (Uhrzeit
 * beim Start, nur für die Anzeige).
 * -> { ok, path, heights, times, profile, distKm, hours, climbs, arriveAgl, issues, legs:[{ from, to, ok, distKm, hours,
 *      arriveAgl, eta, reason }], failedLeg }
 */
export function planTask(field, task, opts = {}) {
  const P = task?.pts || [];
  if (P.length < 2) return { ok: false, reason: 'Mindestens Start und Ziel setzen', legs: [] };
  const { startHour = null, startAlt = null } = opts;
  const out = { ok: true, mode: opts.mode || 'safe', path: [], heights: [], times: [], profile: [], issues: [], legs: [], distKm: 0, hours: 0, climbs: 0, arriveAgl: null };
  let from = [P[0].lat, P[0].lon], alt = isNum(startAlt) ? startAlt : isNum(P[0].alt) ? P[0].alt : null, t = 0, km = 0;
  for (let i = 1; i < P.length; i++) {
    const to = [P[i].lat, P[i].lon], last = i === P.length - 1;
    const r = planRoute(field, from, to, { ...opts, startAlt: alt, t0: t, goalR: P[i].r || 0, launch: i === 1 });
    const leg = { from: P[i - 1].name || (i === 1 ? 'Start' : 'Punkt ' + (i - 1)), to: P[i].name || (last ? 'Ziel' : 'Punkt ' + i), ok: !!r.ok };
    if (!r.ok) {
      leg.reason = r.reason; out.legs.push(leg); out.ok = false; out.failedLeg = i;
      out.reason = `Abschnitt ${i} (${leg.from} → ${leg.to}): ${r.reason}`;
      break;
    }
    Object.assign(leg, { distKm: r.distKm, hours: r.hours, arriveAgl: r.arriveAgl, climbs: r.climbs, eta: startHour != null ? startHour + t + r.hours : null, at: r.end });
    out.legs.push(leg);
    const skip = out.path.length ? 1 : 0;   // erster Punkt eines Abschnitts = letzter des vorherigen
    out.path.push(...r.path.slice(skip)); out.heights.push(...r.heights.slice(skip));
    out.times.push(...r.times.slice(skip).map(v => Math.round((v + t) * 1000) / 1000));
    out.profile.push(...r.profile.slice(skip).map(p => ({ ...p, km: Math.round((p.km + km) * 100) / 100, t: Math.round((p.t + t) * 1000) / 1000, leg: i })));
    out.issues.push(...r.issues.map(x => ({ ...x, leg: i })));
    km += r.profile.length ? r.profile[r.profile.length - 1].km : r.distKm;
    out.distKm += r.distKm; out.climbs += r.climbs; t += r.hours;
    from = r.end; alt = r.heights[r.heights.length - 1]; out.arriveAgl = r.arriveAgl;
  }
  out.end = from;   // wo die Route endet (Mitte der letzten Zelle)
  out.distKm = Math.round(out.distKm * 10) / 10; out.hours = Math.round(t * 10) / 10;
  out.avgKmh = t > 0 ? Math.round(out.distKm / t) : null;
  if (startHour != null) out.landHour = startHour + t;
  return out;
}

if (typeof window !== 'undefined') window.AFCRoute = { planRoute, planTask, ROUTE_MODES };
