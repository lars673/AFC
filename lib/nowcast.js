// Morgen-Abgleich (Nowcast): Messung minus Prognose an den Stationen in der Nähe, für die nächsten Stunden.
//
// Bisher (lib/plan.js biasFor): die eine beste Station, nur die Windstärke, klingt nach 2 Stunden ab (Bergstation mit
// mehr Wind als prognostiziert: Böen, langsam über den Tag). Neu (blend): bis zu 3 Stationen, nach Distanz und
// Höhenunterschied gewichtet, dazu die Windrichtung. Beide laufen parallel; der Server prüft an den Stationen selber
// (jede Station wird aus den ANDEREN vorhergesagt, so wie ein Startplatz ohne eigene Station), welche Art näher an der
// Messung liegt. Der Score nutzt «blend» erst, wenn das belegt ist.
import { isNum, haversineKm } from './util.js';

export const MOUNTAIN_ALT = 1500, MOUNTAIN_DECAY_H = 8, VALLEY_DECAY_H = 2, MAX_AGE_MIN = 30;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const signedDiff = (a, b) => ((a - b + 540) % 360) - 180;   // a minus b, -180..180
const nearestIdx = (t, ms) => { let best = 0, bd = Infinity; for (let i = 0; i < t.length; i++) { const d = Math.abs(t[i] - ms); if (d < bd) { bd = d; best = i; } } return best; };

/**
 * Alle Stationen, die für einen Ort taugen, mit ihrer Abweichung. point: {lat, lon, alt, id?}; ctx wie PlanModel:
 * { obs, stationMeta, raw, now }. exclude: Stationscode, der nicht zählen darf (Prüfung an der Station selber).
 */
export function candidates(point, ctx, { exclude = null } = {}) {
  const { obs, stationMeta, raw, now } = ctx, out = [];
  if (!obs || !stationMeta) return out;
  for (const [code, o] of Object.entries(obs)) {
    if (code === exclude) continue;
    const m = stationMeta[code];
    if (!m || !isNum(o?.wind) || !isNum(m.alt) || !isNum(m.lat)) continue;
    const age = (now - Date.parse(o.time)) / 60000;
    if (!(age <= MAX_AGE_MIN)) continue;
    const dist = haversineKm(point.lat, point.lon, m.lat, m.lon);
    const mtn = m.alt >= MOUNTAIN_ALT;
    if (dist > (mtn ? 20 : 15) || Math.abs(m.alt - point.alt) > (mtn ? 700 : 600)) continue;
    const fc = raw?.stations?.[code]?.wind_speed_10m ? raw.stations[code] : mtn && point.id ? raw?.sites?.[point.id] : null;
    if (!fc?.wind_speed_10m) continue;
    const i = nearestIdx(fc.t, Date.parse(o.time)), f = fc.wind_speed_10m[i];
    if (!isNum(f)) continue;
    const fg = fc.wind_gusts_10m?.[i], fd = fc.wind_direction_10m?.[i];
    // Böe: die stärkste der letzten Stunde (gust1h), wie die Prognose sie meint; nur die letzten 10 Minuten wären zu tief.
    const og = isNum(o.gust1h) ? Math.max(o.gust1h, o.gust ?? 0) : o.gust;
    out.push({
      code, name: m.name || code, dist, alt: m.alt, mountain: mtn, age, time: o.time, obs: o.wind, fc: f, obsGust: og, obsDir: o.dir, fcDir: fd,
      score: dist + (mtn ? 0 : 10),
      bias: clamp(o.wind - f, -12, mtn ? 15 : 12),
      gustBias: isNum(og) && isNum(fg) ? clamp(og - fg, -15, 20) : null,
      dirBias: isNum(o.dir) && isNum(fd) && o.wind >= 8 && f >= 8 ? signedDiff(o.dir, fd) : null
    });
  }
  return out;
}

/** Bisherige Art: die eine beste Station (gleich wie PlanModel.biasFor). */
export function singleNowcast(point, ctx, opt) {
  const c = candidates(point, ctx, opt);
  if (!c.length) return null;
  const b = c.reduce((a, x) => (x.score < a.score ? x : a));
  return { ...b, dirBias: null, n: 1, stations: [b.code] };
}

/**
 * Neue Art: bis zu 3 Stationen, Gewicht 1/(Distanz+3 km)² und kleiner bei grossem Höhenunterschied; Talstationen zählen
 * für Startplätze am Berg weniger. Die Richtung nur aus Stationen mit Wind (ab 8 km/h), höchstens ±40°.
 */
export function blendNowcast(point, ctx, { exclude = null, max = 3 } = {}) {
  const c = candidates(point, ctx, { exclude }).sort((a, b) => a.score - b.score).slice(0, max);
  if (!c.length) return null;
  const hi = point.alt >= MOUNTAIN_ALT - 300;
  for (const x of c) x.w = (1 / (x.dist + 3) ** 2) * Math.exp(-Math.abs(x.alt - point.alt) / 500) * (hi && !x.mountain ? 0.3 : 1);
  const avg = k => { let s = 0, w = 0; for (const x of c) if (isNum(x[k])) { s += x.w * x[k]; w += x.w; } return w ? s / w : null; };
  const best = c[0], dir = avg('dirBias');
  return {
    ...best, n: c.length, stations: c.map(x => x.code), mountain: c.some(x => x.mountain && x.w >= best.w * 0.5),
    bias: avg('bias'), gustBias: avg('gustBias'), dirBias: isNum(dir) ? clamp(dir, -40, 40) : null
  };
}

/**
 * Korrektur anwenden (gleiche Regeln wie im Score): ha = Stunden ab jetzt, today = heute.
 * Bergstation mit mehr Wind als prognostiziert: nur die Böen, langsam abklingend, nur heute. Sonst Wind und Böen
 * mit 2 Stunden Abklingzeit. Richtung (nur blend) klingt wie der Wind ab.
 * -> { speed, gust, dir }
 */
export function applyNowcast(nc, { speed, gust, dir }, ha, today = true) {
  if (!nc || ha < -1) return { speed, gust, dir };
  const keep = nc.mountain && Math.max(nc.bias, nc.gustBias ?? -1) > 0 && today;
  const decay = Math.exp(-Math.max(0, ha) / (keep ? MOUNTAIN_DECAY_H : VALLEY_DECAY_H));
  let s = speed, g = gust, d = dir;
  if (keep) { if (isNum(g)) g = Math.max(s ?? 0, g + Math.max(0, nc.gustBias ?? nc.bias) * decay); }
  else {
    if (isNum(s)) s = Math.max(0, s + nc.bias * decay);
    if (isNum(g)) g = Math.max(s ?? 0, g + nc.bias * decay);
  }
  if (isNum(d) && isNum(nc.dirBias)) d = (d + nc.dirBias * Math.exp(-Math.max(0, ha) / VALLEY_DECAY_H) + 360) % 360;
  return { speed: s, gust: g, dir: d };
}

/**
 * Prüfung an den Stationen: jede Station aus den anderen vorhergesagt, 1 bis 3 Stunden voraus.
 * -> [{ code, target (ms), lead, fc:{w,g,d}, old:{w,g,d}, neu:{w,g,d} }]
 */
export function stationChecks(ctx, { leads = [1, 2, 3] } = {}) {
  const { stationMeta, raw, now } = ctx, out = [];
  const h0 = Math.ceil(now / 3600000) * 3600000;
  for (const [code, m] of Object.entries(stationMeta || {})) {
    const fc = raw?.stations?.[code];
    if (!fc?.t || !isNum(m.alt) || !isNum(m.lat)) continue;
    const p = { lat: m.lat, lon: m.lon, alt: m.alt };
    const a = singleNowcast(p, ctx, { exclude: code }), b = blendNowcast(p, ctx, { exclude: code });
    if (!a && !b) continue;
    for (const L of leads) {
      const target = h0 + (L - 1) * 3600000, ha = (target - now) / 3600000, i = fc.t.indexOf(target);
      if (i < 0) continue;
      const base = { speed: fc.wind_speed_10m?.[i], gust: fc.wind_gusts_10m?.[i], dir: fc.wind_direction_10m?.[i] };
      if (!isNum(base.speed)) continue;
      const o = applyNowcast(a, base, ha), n = applyNowcast(b, base, ha);
      const r = x => ({ w: isNum(x.speed) ? Math.round(x.speed * 10) / 10 : null, g: isNum(x.gust) ? Math.round(x.gust * 10) / 10 : null, d: isNum(x.dir) ? Math.round(x.dir) : null });
      out.push({ code, target, lead: L, fc: r(base), old: r(o), neu: r(n) });
    }
  }
  return out;
}

/**
 * Auswertung: rows [{ code, target, lead, fw,fg,fd, ow_,og_,od_ (alt), nw,ng,nd (neu), mw,mg,md (gemessen) }].
 * -> { n, days, byLead: { 1: { fc:{wind,gust,dir}, old:{...}, neu:{...} } }, verdict }
 */
export const NC_MIN_DAYS = 10;
export function nowcastSummary(rows, { dayOf = t => String(t).slice(0, 10) } = {}) {
  const r1 = x => (x == null ? null : Math.round(x * 10) / 10);
  const mae = (rs, p, m, f = (a, b) => Math.abs(a - b), keep = () => true) => { const v = rs.filter(r => isNum(r[p]) && isNum(r[m]) && keep(r)).map(r => f(r[p], r[m])); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; };
  const dd = (a, b) => Math.abs(signedDiff(a, b));
  const one = (rs, pre) => ({ wind: r1(mae(rs, pre + 'w', 'mw')), gust: r1(mae(rs, pre + 'g', 'mg')), dir: r1(mae(rs, pre + 'd', 'md', dd, r => (r.mw ?? 0) >= 8)) });
  const byLead = {};
  for (const L of [1, 2, 3]) { const rs = rows.filter(r => r.lead === L); byLead[L] = { n: rs.length, fc: one(rs, 'f'), old: one(rs, 'o'), neu: one(rs, 'n') }; }
  const all = { fc: one(rows, 'f'), old: one(rows, 'o'), neu: one(rows, 'n') };
  const days = new Set(rows.map(r => dayOf(r.target))).size;
  const ratio = k => (isNum(all.neu[k]) && all.old[k] > 0 ? all.neu[k] / all.old[k] : null);
  const rs = ['wind', 'gust', 'dir'].map(ratio).filter(isNum);
  const q = rs.length ? Math.round(rs.reduce((a, b) => a + b, 0) / rs.length * 1000) / 1000 : null;
  // besser nur, wenn im Mittel 3 % weniger Fehler UND keine Grösse mehr als 2 % schlechter
  const verdict = days < NC_MIN_DAYS || q == null ? 'sammelt' : q <= 0.97 && rs.every(x => x <= 1.02) ? 'besser' : q <= 1.03 ? 'gleich' : 'schlechter';
  return { n: rows.length, days, minDays: NC_MIN_DAYS, ratio: q, all, byLead, verdict };
}
