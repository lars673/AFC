// AFC Go: Route (Flugaufgabe) im Flug. Reine Rechnungen ohne Karte, damit sie getestet werden können.
// Das Format der Aufgabe kommt aus lib/task.js (gemeinsam mit der Karte und dem Flugtag-Planer).
// Läuft im Browser als /go-task.js und in den Tests.
import { normTask, optimizedDistance, faiCheck, fromXctskQr, decodeTask, TASK_KINDS, dist, brg, isClosed } from './task.js';

const isNum = v => typeof v === 'number' && Number.isFinite(v);
const km = m => (m >= 9950 ? String(Math.round(m / 1000)) : (Math.round(m / 100) / 10).toFixed(1).replace('.', ',')) + ' km';
const DIR8 = ['Norden', 'Nordosten', 'Osten', 'Südosten', 'Süden', 'Südwesten', 'Westen', 'Nordwesten'];
export const dir8Word = d => DIR8[Math.round(((d % 360) + 360) % 360 / 45) % 8];
export const fmtKm = km;

/** Name eines Wendepunkts für Anzeige und Sprache: «Start», «Ziel», «Wendepunkt 2» oder sein Name. */
export function tpName(task, i) {
  const p = task.pts[i], last = task.pts.length - 1;
  if (p?.name) return p.name;
  if (i === 0) return 'Start';
  if (i === last) return isClosed(task) ? 'Start (Ziel)' : 'Ziel';
  return `Wendepunkt ${i}`;
}
/** Kurzes Zeichen im Ring: S, 1, 2 …, Z. */
export function tpLabel(task, i) {
  const last = task.pts.length - 1;
  if (i === 0) return 'S';
  if (i === last) return isClosed(task) ? 'S' : 'Z';
  return String(i);
}

/** Zusammenfassung für Blatt und Karte: «FAI-Dreieck · 42,3 km · 3 Wendepunkte». */
export function taskSummary(task) {
  const t = normTask(task);
  if (!t) return null;
  const d = optimizedDistance(t), tps = Math.max(0, t.pts.length - 2);
  let kind = TASK_KINDS[t.kind]?.label || 'Route';
  let why = '';
  if (t.kind === 'dreieck' || t.kind === 'fai') {
    const f = faiCheck(t);
    kind = f.ok ? 'FAI-Dreieck' : 'Flaches Dreieck';
    if (!f.ok) why = f.text;
  }
  return { name: t.name, kind, m: d.m, km: km(d.m), tps, text: `${kind} · ${km(d.m)}${tps ? ` · ${tps} ${tps === 1 ? 'Wendepunkt' : 'Wendepunkte'}` : ''}`, why };
}

/**
 * Ankunft am nächsten Ring: wie hoch über Grund komme ich dort an?
 * pos { lat, lon, alt }, tgt { lat, lon, r, alt? }, ground: Höhe des Geländes am Ring (oder null), can: Gleitzahl über
 * Grund in diese Richtung (mit Wind). -> { m (bis zum Ring), arrive (m über Grund, gerundet auf 10) | null, verdict }
 * verdict: 'ok' (mehr als 300 m über Grund), 'tight' (0 bis 300 m), 'no' (nicht ohne Steigen), null (keine Höhe).
 */
export function ringArrival(pos, tgt, { ground = null, can = null } = {}) {
  const m = Math.max(0, dist(pos, tgt) - (tgt.r || 0));
  const g = isNum(ground) ? ground : isNum(tgt.alt) ? tgt.alt : null;
  if (!isNum(pos?.alt) || g == null || !(can > 0)) return { m, arrive: null, verdict: null };
  const arrive = Math.round((pos.alt - m / can - g) / 10) * 10;
  return { m, arrive, verdict: arrive > 300 ? 'ok' : arrive >= 0 ? 'tight' : 'no' };
}

/** Ansage, wenn Wendepunkte erreicht sind. prog = taskProgress(...). Kurz, weil sie im Flug kommt. */
export function reachText(task, prog, pos) {
  if (!prog?.reached?.length) return '';
  const last = prog.reached[prog.reached.length - 1];
  if (prog.done) return `${tpName(task, last)} erreicht. Route geschafft: ${km(optimizedDistance(task).m)}.`;
  const n = prog.next, d = Math.max(0, dist(pos, task.pts[n]) - task.pts[n].r);
  return `${tpName(task, last)} erreicht. Weiter nach ${tpName(task, n)}, ${km(d)} Richtung ${dir8Word(brg(pos, task.pts[n]))}.`;
}

/**
 * Text aus der Zwischenablage oder einem Link in eine Aufgabe verwandeln:
 * XCTrack-Code (XCTSK:… aus einem QR-Code), .xctsk-Datei (JSON), AFC-Link mit ?aufgabe=…, oder AFC-JSON.
 */
export function parseTaskText(s) {
  const raw = String(s ?? '').trim();
  if (!raw) return null;
  if (/^XCTSK:/i.test(raw)) return fromXctskQr(raw.replace(/^xctsk:/i, 'XCTSK:'));
  const m = raw.match(/[?&#]aufgabe=([^&\s#]+)/);
  if (m) { try { return decodeTask(decodeURIComponent(m[1])); } catch { return null; } }
  if (raw.startsWith('{')) {
    let j; try { j = JSON.parse(raw); } catch { return null; }
    if (Array.isArray(j?.turnpoints)) return fromXctskQr(raw);
    return normTask(j);
  }
  if (/^(ab|hin|dreieck|fai|frei)!/.test(raw)) return decodeTask(raw);
  return null;
}

/** Bekannte Punkte für die Skizze: Startplätze und Landeplätze mit Namen (ohne gesperrte), ohne doppelte. */
export function snapPlaces(sites = [], landings = []) {
  const out = [], seen = new Set();
  for (const [list, kind] of [[sites, 'start'], [landings, 'land']]) {
    for (const p of list || []) {
      if (!isNum(p?.lat) || !isNum(p?.lon) || /gesperrt/i.test(p.status || '')) continue;
      const k = p.lat.toFixed(4) + ',' + p.lon.toFixed(4);
      if (seen.has(k)) continue;
      seen.add(k);
      out.push({ lat: p.lat, lon: p.lon, name: p.short || p.name || '', alt: isNum(p.alt) ? p.alt : undefined, kind });
    }
  }
  return out;
}

/**
 * Aktive Route lesen. raw: was die Karte («In AFC Go fliegen») oder AFC Go selbst unter afc.goTask ablegt:
 * Aufgabe im Format von lib/task.js plus at (ISO) und plan { date, legs:[{ to, eta (Stunde, dezimal), arriveAgl }] } | null.
 * prog: { at, day, next } (wie weit ich heute gekommen bin). Eine Route gilt bis zu ihrem Flugtag (plan.date) bzw.
 * 7 Tage nach dem Speichern; der Fortschritt gilt nur am selben Tag für dieselbe Route.
 */
export function readActive(raw, prog, today, now = Date.now()) {
  try {
    const j = typeof raw === 'string' ? JSON.parse(raw) : raw;
    const task = normTask(j);
    if (!task) return null;
    const at = Date.parse(j.at || '') || 0, pd = typeof j.plan?.date === 'string' ? j.plan.date : null;
    if (pd ? pd < today : (!at || now - at > 7 * 86400000)) return null;
    const plan = j.plan && Array.isArray(j.plan.legs) && (!pd || pd === today) ? { date: pd, legs: j.plan.legs.map(l => ({ to: String(l?.to ?? ''), eta: isNum(l?.eta) ? l.eta : null, arriveAgl: isNum(l?.arriveAgl) ? l.arriveAgl : null })) } : null;
    const pr = typeof prog === 'string' ? JSON.parse(prog) : prog;
    const next = pr && pr.day === today && pr.at === (j.at || '') ? Math.min(Math.max(1, pr.next | 0), task.pts.length) : 1;
    return { task, plan, at: j.at || '', next };
  } catch { return null; }
}

const hhmm = h => { const m = Math.round(h * 60); return `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`; };
/**
 * Vergleich mit dem Zeitplan der Karte («Geisterpilot»): Plan-Zeit für den nächsten Wendepunkt und, sobald einer
 * erreicht ist, wie viel früher oder später als geplant. hourNow: Uhrzeit in der Schweiz als Dezimalstunde.
 * reachedAt: { [index]: Dezimalstunde }. -> { next: 'Plan 13:40', last: '4 min vor Plan' | null, diffMin } | null
 */
export function planCompare(plan, next, reachedAt = {}, hourNow = null) {
  if (!plan?.legs?.length) return null;
  const etaOf = i => plan.legs[i - 1]?.eta ?? null;
  const e = etaOf(next);
  let last = null, diffMin = null;
  for (let i = next - 1; i >= 1; i--) {
    if (isNum(reachedAt[i]) && isNum(etaOf(i))) { diffMin = Math.round((reachedAt[i] - etaOf(i)) * 60); break; }
  }
  if (diffMin == null && isNum(e) && isNum(hourNow) && hourNow > e) diffMin = Math.round((hourNow - e) * 60);   // schon später als geplant am nächsten
  if (diffMin != null) last = Math.abs(diffMin) <= 2 ? 'im Plan' : diffMin < 0 ? `${-diffMin} min vor Plan` : `${diffMin} min hinter Plan`;
  return { next: isNum(e) ? `Plan ${hhmm(e)}` : null, last, diffMin };
}
