// Persönlicher Score (13.0): AFC lernt aus den eigenen Flügen, wie viel Wind, Böen und Thermik eine Pilotin oder ein
// Pilot gewohnt ist und welche Art Flug sie oder er sucht, und rechnet den Score mit diesen persönlichen Grenzen.
// Läuft im Server (Profil lernen, Score rechnen); die App bekommt das Ergebnis über /api/me/personal.
//
// Grundsätze (Lars, 8.12.2026: «nur wenn richtig und detailliert, jedes Profil individuell»):
//   1. Lernen nur aus Flügen mit Wetter: was AFC zur Startzeit gerechnet hat (afcFc) oder, für ältere Flüge, das
//      Prognose-Archiv für Startplatz und Stunde (wx). Gelernt wird in Prognose-Werten, weil der Score auch mit
//      Prognose-Werten rechnet: «bei 26 km/h Prognose fliegt diese Pilotin gut».
//   2. Lockern braucht viele, frische, gute Flüge an mehreren Tagen; vorsichtiger werden geht schneller.
//   3. Nie über feste Obergrenzen (Stufe «Erfahren», Böen nie darüber); Front, Gewitter, Föhn, Bise, Regen, Nebel,
//      Wolke, Rückenwind bleiben für alle gleich. Eigene Grenzen im Profil sind harte Grenzen.
//   4. Schüler, und wer seit 6 Wochen nicht geflogen ist, bekommen nie lockerere Grenzen.
//   5. Jede Anpassung hat einen Satz «weil …» mit den Flügen dahinter.
import { LEVELS, DEFAULT_LEVEL } from './scoring.js';

const isNum = v => typeof v === 'number' && Number.isFinite(v);
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const DAY = 86400000;

/** Alle Schwellen an einem Ort, damit sie sich prüfen und erklären lassen. */
export const PERS = {
  maxAgeDays: 730,      // ältere Flüge zählen nicht
  halfLife: 365,        // ein Flug vor einem Jahr zählt halb
  unrated: 0.6,         // Flug ohne Sterne zählt 0.6
  minWx: 12,            // so viele Flüge mit Wetter, bevor AFC lockert
  minWxTight: 8,        // vorsichtiger: ab so vielen Flügen
  minStrongDays: 3,     // Lockern: gute Flüge über der Grenze an mindestens 3 Tagen
  minStrongWeight: 3,   // … und zusammen mindestens Gewicht 3 (z.B. 3 gute, frische Flüge)
  badShareMax: 0.25,    // höchstens jeder vierte windige Flug schlecht, sonst kein Lockern
  currentDays: 42,      // länger nicht geflogen: nicht lockern
  noflyWindDays: 180,   // zweimal «wegen Wind nicht gestartet» in einem halben Jahr: nicht lockern
  minStyle: 8,          // Flugstil erst ab 8 Flügen mit Art
  minClimb: 5,          // Thermik-Erfahrung erst ab 5 Flügen mit Thermiken (IGC)
  igcFactor: 0.85       // im Flug gemessener Wind (IGC) zählt zu 85 % als Startwind, nur fürs Vorsichtiger-Werden
};
/** Feste Grenzen: nie lockerer als «Erfahren» (Mittelwind für erfahrene Soaring-Piloten +4), nie strenger als das hier. */
export const CEIL = base => ({
  windSoft: LEVELS.expert.windSoft + (base.id === 'expert' ? 4 : 0),
  windStrong: LEVELS.expert.windStrong + (base.id === 'expert' ? 4 : 0),
  windHard: LEVELS.expert.windHard, gustHard: LEVELS.expert.gustHard,
  gustExSoft: LEVELS.expert.gustExSoft, gustExStrong: LEVELS.expert.gustExStrong
});
export const FLOOR = { windSoft: 12, windStrong: 18, windHard: 22, gustHard: 26, gustExSoft: 5, gustExStrong: 8 };
const KEYS = ['windSoft', 'windStrong', 'windHard', 'gustHard', 'gustExSoft', 'gustExStrong'];
export const KEY_TEXT = {
  windSoft: 'Wind ohne Abzug bis', windStrong: 'Kräftiger Wind ab', windHard: 'Zu viel Wind (K.-o.) ab',
  gustHard: 'Zu starke Böen (K.-o.) ab', gustExSoft: 'Böigkeit (Böe minus Wind) ohne Abzug bis', gustExStrong: 'Deutliche Böen ab'
};
const STYLE_OF = { thermik: 'thermal', xc: 'thermal', soaring: 'soar', abgleiter: 'glide', training: 'glide' };
export const STYLE_TEXT = { thermal: 'Thermik', soar: 'Soaring', glide: 'Abgleiter' };

/** Gewichtetes Quantil (q 0..1) aus [{ v, w }]. */
export function wQuantile(items, q) {
  const xs = items.filter(x => isNum(x.v) && x.w > 0).sort((a, b) => a.v - b.v);
  if (!xs.length) return null;
  const tot = xs.reduce((s, x) => s + x.w, 0);
  let acc = 0;
  for (const x of xs) { acc += x.w; if (acc >= q * tot - 1e-9) return x.v; }
  return xs.at(-1).v;
}
/** Zweithöchster Wert (ein einzelner Ausreisser bestimmt keine Grenze). */
const second = arr => { const s = arr.filter(isNum).sort((a, b) => b - a); return s.length >= 2 ? s[1] : null; };
const daysAgo = (date, now) => Math.max(0, (now - Date.parse(date)) / DAY);

/**
 * Wetter eines Fluges für das Lernen. f.afcFc (was AFC beim Speichern gerechnet hat) zählt vor f.wx (Archiv).
 * -> { date, siteId, speed, gust, gustEx, dir, wstar, igcWind, rating, verdict, good, bad, weight, style, climb, src } oder null
 */
export function flightRecord(f, now = Date.now()) {
  if (!f?.date || !Number.isFinite(Date.parse(f.date))) return null;
  const age = daysAgo(f.date, now);
  if (Date.parse(f.date) > now + DAY || age > PERS.maxAgeDays) return null;
  const fc = f.afcFc && isNum(f.afcFc.speed) ? { ...f.afcFc, src: 'afc' } : f.wx && isNum(f.wx.speed) ? { ...f.wx, src: f.wx.src || 'archiv' } : null;
  const rating = isNum(f.rating) ? f.rating : null, verdict = f.afcVerdict || '';
  // Schlecht: «zu mild» (AFC war zu optimistisch) oder 1–2 Sterne. Gut: 3+ Sterne, oder ohne Sterne geflogen und nicht «zu mild».
  const bad = verdict === 'mild' || (rating !== null && rating <= 2);
  const good = !bad && (rating === null ? !!(f.durMin > 0 || f.track || f.quick) : rating >= 3);
  const th = (f.track?.thermals || []).map(t => t.rate).filter(isNum);
  let style = STYLE_OF[f.kind] || null;
  if (!style && f.track && f.kind !== 'tandem') style = th.length >= 2 || (f.durMin || 0) >= 30 ? 'thermal' : 'glide';
  const speed = fc && isNum(fc.speed) ? fc.speed : null, gust = fc && isNum(fc.gust) ? Math.max(fc.gust, speed ?? 0) : null;
  return {
    id: f.id, date: f.date, siteId: f.siteId || null, src: fc?.src || null,
    speed, gust, gustEx: isNum(speed) && isNum(gust) ? Math.max(0, gust - speed) : null, dir: fc && isNum(fc.dir) ? fc.dir : null,
    wstar: fc && isNum(fc.wstar) ? fc.wstar : null, igcWind: isNum(f.track?.wind?.speed) ? f.track.wind.speed : null,
    rating, verdict, good, bad, style: f.kind === 'tandem' ? null : style, climb: th.length ? Math.max(...th) : null,
    // «Zu streng» nach einem guten Flug ist die deutlichste Rückmeldung: zählt 1.5-fach
    weight: Math.pow(0.5, age / PERS.halfLife) * (rating === null ? PERS.unrated : 1) * (good && verdict === 'streng' ? 1.5 : 1), age
  };
}

/** Flüge eines Tages zu einem Eintrag: fürs Lockern der kleinste Wind (vorsichtig), fürs Strenger-Werden der grösste. */
function byDay(recs) {
  const m = new Map();
  for (const r of recs) { const k = r.date; if (!m.has(k)) m.set(k, []); m.get(k).push(r); }
  return [...m.values()];
}

/**
 * Persönliches Profil lernen.
 * input: { flights: [Flugbuch-Einträge, optional mit wx], nofly: [{ date, reason }], profile: { maxWind, maxGust, styles, license },
 *          pilot: { student, lastFlight }, level: 'careful'|'normal'|'expert', now }
 * -> { v, level, active, paused, n, lv: {…6 Grenzen}, changes: [{ k, from, to, dir: 'up'|'down', why }], style, pref, climb,
 *      sites: { id: Anzahl }, next: [Sätze], key }
 */
export function learnPersonal(input = {}) {
  const now = input.now ?? Date.now();
  const level = LEVELS[input.level] ? input.level : DEFAULT_LEVEL, base = LEVELS[level], ceil = CEIL(base);
  const profile = input.profile || {}, pilot = input.pilot || {};
  const flights = (input.flights || []).filter(f => f && f.date);
  const recs = flights.map(f => flightRecord(f, now)).filter(Boolean);
  const wx = recs.filter(r => isNum(r.speed));
  const sites = {};
  for (const f of flights) if (f.siteId) sites[f.siteId] = (sites[f.siteId] || 0) + 1;
  const last = [pilot.lastFlight, ...flights.map(f => f.date)].filter(d => d && Number.isFinite(Date.parse(d))).sort().at(-1) || null;
  const sinceLast = last ? Math.floor(daysAgo(last, now)) : null;
  const student = !!pilot.student || profile.license === 'student';
  const noflyWind = (input.nofly || []).filter(x => x.reason === 'wind' && daysAgo(x.date, now) <= PERS.noflyWindDays).length;

  const lv = Object.fromEntries(KEYS.map(k => [k, base[k]]));
  const changes = [], next = [];
  const set = (k, v, why) => {
    const to = Math.round(v);
    if (to === lv[k]) return;
    const prev = changes.find(c => c.k === k);
    if (prev) { prev.to = to; prev.why = why; prev.dir = to > prev.from ? 'up' : 'down'; if (to === prev.from) changes.splice(changes.indexOf(prev), 1); }
    else changes.push({ k, from: lv[k], to, dir: to > lv[k] ? 'up' : 'down', why });
    lv[k] = to;
  };

  // ---- Lockern: viele gute Flüge bei mehr Wind, als die Stufe erlaubt
  let paused = null;
  if (student) paused = 'In Ausbildung: AFC lockert keine Grenzen';
  else if (sinceLast !== null && sinceLast > PERS.currentDays) paused = `Seit ${sinceLast} Tagen nicht geflogen: lockerere Grenzen ruhen, bis du wieder fliegst`;
  else if (noflyWind >= 2) paused = `Zuletzt ${noflyWind}× wegen Wind nicht gestartet: AFC lockert die Windgrenzen nicht`;
  else if (wx.length < PERS.minWx) next.push(`Noch ${PERS.minWx - wx.length} Flüge mit Wetterdaten, dann kann AFC deine Windgrenzen an dich anpassen`);

  const days = byDay(wx);
  const goodDays = days.map(d => d.filter(r => r.good)).filter(d => d.length)
    .map(d => ({ date: d[0].date, w: Math.max(...d.map(r => r.weight)), speed: Math.min(...d.map(r => r.speed)), gust: Math.min(...d.map(r => r.gust ?? r.speed)), gustEx: Math.min(...d.map(r => r.gustEx ?? 0)),
      // für die Erfahrungsgrenze: der windigste gute Flug des Tages (Lockern rechnet vorsichtig mit dem ruhigsten)
      speedMax: Math.max(...d.map(r => r.speed)), gustExMax: Math.max(...d.map(r => r.gustEx ?? 0)) }));
  // Für schlechte Flüge: Prognose oder im Flug gemessen, was mehr ist (vorsichtig)
  const effBad = r => Math.max(r.speed, isNum(r.igcWind) ? r.igcWind * PERS.igcFactor : 0);
  const badDays = days.map(d => d.filter(r => r.bad)).filter(d => d.length)
    .map(d => ({ date: d[0].date, w: Math.max(...d.map(r => r.weight)), speed: Math.max(...d.map(effBad)), gust: Math.max(...d.map(r => r.gust ?? r.speed)), mild: d.some(r => r.verdict === 'mild') }));
  const fmt = (list, key) => { const v = list.map(x => Math.round(x[key])).sort((a, b) => a - b); return v.length > 1 && v[0] !== v.at(-1) ? `${v[0]} bis ${v.at(-1)}` : `${v[0]}`; };

  if (!paused && wx.length >= PERS.minWx) {
    // Mittelwind
    const strong = goodDays.filter(d => d.speed > base.windSoft);
    const zone = [...goodDays.filter(d => d.speed > base.windSoft - 2), ...badDays.filter(d => d.speed > base.windSoft - 2)];
    const badShare = zone.length ? badDays.filter(d => d.speed > base.windSoft - 2).length / zone.length : 0;
    const sw = strong.reduce((s, d) => s + d.w, 0);
    if (strong.length >= PERS.minStrongDays && sw >= PERS.minStrongWeight && badShare < PERS.badShareMax) {
      const med = wQuantile(strong.map(d => ({ v: d.speed, w: d.w })), 0.5);
      const why = `du bist an ${strong.length} Tagen bei ${fmt(strong, 'speed')} km/h Prognose gut geflogen`;
      set('windSoft', clamp(med, base.windSoft, ceil.windSoft), why);
      set('windStrong', clamp(lv.windSoft + (base.windStrong - base.windSoft), base.windStrong, ceil.windStrong), why);
      const s2 = second(strong.map(d => d.speed));
      if (isNum(s2) && s2 + 3 > base.windHard) set('windHard', clamp(s2 + 3, base.windHard, ceil.windHard), `du bist schon mehrmals bei bis zu ${Math.round(s2)} km/h Prognose gut geflogen`);
    } else if (strong.length && badShare >= PERS.badShareMax) next.push('Bei mehr Wind waren einige deiner Flüge schlecht: AFC lockert die Windgrenze deshalb nicht');
    else if (strong.length) next.push(`Bei mehr als ${base.windSoft} km/h bist du erst an ${strong.length} Tag${strong.length === 1 ? '' : 'en'} geflogen (ab ${PERS.minStrongDays} Tagen passt AFC die Windgrenze an)`);
    // Böigkeit
    const gusty = goodDays.filter(d => d.gustEx >= base.gustExSoft);
    const gw = gusty.reduce((s, d) => s + d.w, 0);
    const badGusty = badDays.filter(d => d.gust - d.speed >= base.gustExSoft - 2).length;
    if (gusty.length >= PERS.minStrongDays && gw >= PERS.minStrongWeight && badGusty / (gusty.length + badGusty) < PERS.badShareMax) {
      const med = wQuantile(gusty.map(d => ({ v: d.gustEx + 1, w: d.w })), 0.5);
      const why = `du bist an ${gusty.length} Tagen mit ${fmt(gusty, 'gustEx')} km/h Böen über dem Mittelwind gut geflogen`;
      set('gustExSoft', clamp(med, base.gustExSoft, ceil.gustExSoft), why);
      set('gustExStrong', clamp(lv.gustExSoft + (base.gustExStrong - base.gustExSoft), base.gustExStrong, ceil.gustExStrong), why);
    }
    // Böen absolut (K.-o.)
    const hiG = goodDays.filter(d => d.gust > base.gustHard - 6);
    const g2 = second(hiG.map(d => d.gust));
    if (hiG.length >= PERS.minStrongDays && isNum(g2) && g2 + 3 > base.gustHard && !badDays.some(d => d.gust >= base.gustHard - 6))
      set('gustHard', clamp(g2 + 3, base.gustHard, ceil.gustHard), `du bist schon mehrmals bei Böen bis ${Math.round(g2)} km/h gut geflogen`);
  }

  // ---- Vorsichtiger: schlechte Flüge bei Wind, oder noch nie so viel Wind geflogen (gilt auch für Schüler)
  if (wx.length >= PERS.minWxTight) {
    const windyBad = badDays.filter(d => d.speed >= base.windSoft - 4 || d.mild).sort((a, b) => b.speed - a.speed);
    if (windyBad.length >= 2) {
      const b2 = windyBad[1].speed;
      const goodAbove = goodDays.filter(d => d.speed >= b2).length;
      if (windyBad.length / (windyBad.length + goodAbove) >= 0.4 && b2 - 1 < lv.windSoft)
        set('windSoft', Math.max(FLOOR.windSoft, b2 - 1), `${windyBad.length} deiner Flüge bei ${fmt(windyBad.slice(0, 4), 'speed')} km/h waren schlecht oder AFC war dir zu mild`);
    }
    // Erfahrungsgrenze: so viel Wind wie bei den eigenen Flügen, plus etwas Reserve
    const all = goodDays.map(d => Math.max(d.speedMax, 0));
    const m2 = second(all);
    if (isNum(m2) && m2 + 4 < lv.windSoft && all.length >= PERS.minWxTight)
      set('windSoft', Math.max(FLOOR.windSoft, m2 + 4), `deine Flüge mit Wetterdaten waren bei höchstens ${Math.round(m2)} km/h Prognose (zweitwindigster Tag): mehr Wind ist für dich neu`);
    const ge2 = second(goodDays.map(d => d.gustExMax));
    if (isNum(ge2) && ge2 + 3 < lv.gustExSoft && goodDays.length >= PERS.minWxTight)
      set('gustExSoft', Math.max(FLOOR.gustExSoft, ge2 + 3), `bei deinen Flügen lagen die Böen höchstens ${Math.round(ge2)} km/h über dem Mittelwind`);
  }

  // ---- Eigene Grenzen im Profil: hart
  if (isNum(profile.maxWind)) {
    if (profile.maxWind < lv.windHard) set('windHard', Math.max(FLOOR.windHard, profile.maxWind), `deine eigene Grenze im Profil: ${profile.maxWind} km/h Wind`);
  }
  if (isNum(profile.maxGust) && profile.maxGust < lv.gustHard) set('gustHard', Math.max(FLOOR.gustHard, profile.maxGust), `deine eigene Grenze im Profil: ${profile.maxGust} km/h Böen`);
  // Reihenfolge der Schwellen erhalten: weich < kräftig < K.-o.
  if (lv.windStrong >= lv.windHard) set('windStrong', lv.windHard - 1, changes.find(c => c.k === 'windHard')?.why || 'unter deiner K.-o.-Grenze');
  if (lv.windSoft >= lv.windStrong) set('windSoft', lv.windStrong - 2, changes.find(c => c.k === 'windStrong')?.why || 'unter deiner Grenze für kräftigen Wind');
  if (lv.gustExSoft >= lv.gustExStrong) set('gustExSoft', lv.gustExStrong - 2, changes.find(c => c.k === 'gustExStrong')?.why || '');

  // ---- Thermik-Erfahrung (IGC): stärkstes mittleres Steigen in einer Thermik, zweitbester Flug
  const climbs = recs.filter(r => r.good && isNum(r.climb)).map(r => r.climb);
  const climb = climbs.length >= PERS.minClimb ? { exp: Math.round(second(climbs) * 10) / 10, n: climbs.length } : null;
  if (!climb && climbs.length) next.push(`Noch ${PERS.minClimb - climbs.length} Flüge mit IGC-Thermiken, dann kennt AFC deine Thermik-Erfahrung`);

  // ---- Flugstil: was du fliegst und wie gut es dir gefällt
  const styled = recs.filter(r => r.style);
  let style = null, pref = { calm: 0, soar: 0 };
  const decl = Array.isArray(profile.styles) ? profile.styles : [];
  if (styled.length + decl.length * 3 >= PERS.minStyle) {
    const sc = { thermal: 0, soar: 0, glide: 0 };
    for (const r of styled) sc[r.style] += Math.pow(0.5, r.age / PERS.halfLife) * (r.rating === null ? 1 : r.rating >= 4 ? 1.5 : r.rating <= 2 ? 0.5 : 1);
    // Angaben im Profil zählen wie je 3 Flüge
    for (const s of decl) { const k = s === 'thermal' || s === 'xc' ? 'thermal' : s === 'soaring' ? 'soar' : s === 'glide' ? 'glide' : null; if (k) sc[k] += 3; }
    const tot = sc.thermal + sc.soar + sc.glide;
    if (tot > 0) {
      style = { thermal: Math.round(sc.thermal / tot * 100) / 100, soar: Math.round(sc.soar / tot * 100) / 100, glide: Math.round(sc.glide / tot * 100) / 100, n: styled.length };
      // Abgleiter-Piloten: ruhige Luft ist ihr guter Flugtag (nur an ruhigen Wetterlagen, siehe scoring.js)
      if (style.glide >= 0.6) pref.calm = Math.round(15 * clamp((style.glide - 0.4) / 0.6, 0, 1));
      // Thermik-Piloten: ruhige Luft ohne Thermik ist für sie weniger wert (nur senken, nie über die Sicherheit)
      else if (style.thermal >= 0.6) pref.calm = -Math.round(10 * clamp((style.thermal - 0.4) / 0.6, 0, 1));
      if (style.soar >= 0.3) pref.soar = Math.round(10 * clamp((style.soar - 0.2) / 0.5, 0, 1));
    }
  } else next.push(`Noch ${PERS.minStyle - styled.length - decl.length * 3} Flüge mit Flugart (Thermik, Soaring, Abgleiter), dann kennt AFC deinen Flugstil`);

  const active = changes.length > 0 || pref.calm !== 0 || pref.soar !== 0 || !!climb;
  const out = {
    v: 1, level, active, paused, student, sinceLast,
    n: { flights: flights.length, wx: wx.length, afc: wx.filter(r => r.src === 'afc').length, rated: recs.filter(r => r.rating !== null || r.verdict).length, good: recs.filter(r => r.good).length, bad: recs.filter(r => r.bad).length },
    base: Object.fromEntries(KEYS.map(k => [k, base[k]])), lv, changes, style, pref, climb, sites, next
  };
  out.key = personalKey(out);
  return out;
}

/** Kurzer, stabiler Schlüssel (für Zwischenspeicher): gleiches Profil = gleicher Plan. */
export function personalKey(p) {
  const s = JSON.stringify([p.level, KEYS.map(k => p.lv[k]), p.pref.calm, p.pref.soar, p.climb?.exp ?? null, Object.keys(p.sites).sort()]);
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0).toString(36);
}

/**
 * Erfahrungsstufe für die Bewertung: die Grenzen der Stufe, ersetzt durch die persönlichen, plus was assessHour für
 * die Begründungen braucht. Ohne aktives Profil: die Stufe selbst.
 */
export function personalLevel(p) {
  const base = LEVELS[p?.level] || LEVELS[DEFAULT_LEVEL];
  if (!p?.active) return base;
  const why = Object.fromEntries(p.changes.map(c => [c.k, c.why]));
  return {
    ...base, ...p.lv, id: 'p-' + p.key, base: base.id, label: 'für dich',
    personal: { base: { ...p.base }, why, pref: { ...p.pref }, climb: p.climb, sites: p.sites, style: p.style }
  };
}

/**
 * An einem Startplatz, an dem die Pilotin noch nie geflogen ist, zählt gelockertes nur halb (Lee, Startgelände,
 * Landeplatz unbekannt). Vorsichtigeres gilt voll.
 */
export function levelForSite(lv, siteId) {
  const P = lv?.personal;
  if (!P || P.sites?.[siteId]) return lv;
  let changed = false;
  const o = { ...lv };
  for (const k of KEYS) if (lv[k] > P.base[k]) { o[k] = Math.round(P.base[k] + (lv[k] - P.base[k]) / 2); changed = true; }
  if (!changed) return lv;
  o.id = lv.id + '-neu';
  o.personal = { ...P, newSite: true };
  return o;
}

