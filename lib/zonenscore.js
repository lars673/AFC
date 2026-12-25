// Score je Startplatz ausserhalb des Berner Oberlands (13.4): derselbe Rechenweg wie bei den 43 bisherigen Plätzen
// (lib/plan.js), aber mit den Regeln und Stationen der eigenen Wetterzone (lib/wetterzonen.js) und nur mit Prognosen
// direkt von MeteoSchweiz. Dazu der tägliche Vergleich und das Lernen, wie bei den bisherigen Plätzen:
//   1. Prognose an den Messstationen gegen die Messung (Böen und Wind, je Tageszeit und Windrichtung, lib/learn.js)
//   2. Föhn- und Bisegrenzen der Zone: verpasste Tage senken die Warngrenze (pressureLearn)
//   3. Score vom Morgen und Vorabend gegen den gemessenen Tag, je Gebiet (lib/treffer.js)
// Gerechnet und verglichen wird für alle Zonen, auch bevor ihr Score in der App steht. Sichtbar ist er erst, wenn die
// Zone freigegeben ist (FREIGEGEBEN in lib/wetterzonen.js): nach dem Rückblick-Test und mit dem OK von Lars. Zonen in
// VORSICHTIG zeigen höchstens 79 Punkte. Festgehalten und verglichen wird immer der ungekürzte Score, sonst fielen
// gefährliche Fälle im täglichen Vergleich nicht mehr auf.
import { PlanModel, areasOf, isRanked, FOEHN_POINTS } from './plan.js';
import { ZONEN, VORSICHT_MAX, zoneById, zonenPlaetze, regionalFuerZone } from './wetterzonen.js';
import { stationLearn, simplifyLearned, pressureLearn, STATION_DAYS, PRESSURE_DAYS, boeDerStunde } from './learn.js';
import { stationTruth, judge, klass, FLY_FROM, FLY_TO } from './treffer.js';
import { fogFromObs, fogTimeline } from './fog.js';
import { profilReihe, rasterPunkte, RASTER } from './mswind.js';
import { haversineKm, isNum, zurichParts } from './util.js';

const DAY = 86400000, H = 3600000;
const VORSICHT_GRUND = 'Region noch in der Testphase: Score höchstens 79, Wind und Wetter vor Ort besonders genau prüfen';
/** Älter als das ist eine Prognose nicht mehr gut genug für einen Score. */
export const ZONE_FRISCH = 12 * H;
export const ZONE_TABELLEN = `CREATE TABLE IF NOT EXISTS zone_fc (code TEXT NOT NULL, target TEXT NOT NULL, lead REAL, wind REAL, gust REAL, dir REAL, PRIMARY KEY(code, target));
CREATE TABLE IF NOT EXISTS zone_druck (target TEXT PRIMARY KEY, lead REAL, fdp REAL, bdp REAL);
CREATE TABLE IF NOT EXISTS zone_lage (zone TEXT NOT NULL, time TEXT NOT NULL, foehn REAL, bise REAL, odp REAL, obdp REAL, PRIMARY KEY(zone, time));
CREATE TABLE IF NOT EXISTS zone_foehn (code TEXT NOT NULL, time TEXT NOT NULL, idx REAL, PRIMARY KEY(code, time));
CREATE TABLE IF NOT EXISTS zone_pred (scope TEXT NOT NULL, id TEXT NOT NULL, zone TEXT NOT NULL, date TEXT NOT NULL, kind TEXT NOT NULL, made TEXT, score REAL, site TEXT, peak REAL, PRIMARY KEY(scope, id, date, kind));
CREATE TABLE IF NOT EXISTS zone_treffer (area TEXT NOT NULL, zone TEXT NOT NULL, date TEXT NOT NULL, kind TEXT NOT NULL, score REAL, afc TEXT, outcome TEXT, data TEXT, at TEXT, PRIMARY KEY(area, date, kind));`;

/** Rasterpunkt der Windkarte, der einem Ort am nächsten liegt: von dort kommt das Höhenprofil. */
export const rasterId = (lat, lon, g = RASTER) => 'r' + (Math.max(0, Math.min(g.ny - 1, Math.round((lat - g.la0) / g.dla))) * g.nx + Math.max(0, Math.min(g.nx - 1, Math.round((lon - g.lo0) / g.dlo))));
/** Die ein bis zwei Stationen für ein Gebiet: ähnliche Höhe wie der Landeplatz, höchstens 25 km weg (wie im Rückblick-Test). */
export function talStationen(area, stationen, n = 2) {
  const h = Math.min(...(area.landings.length ? area.landings : area.sites).map(x => x.alt));
  return Object.entries(stationen).filter(([, s]) => isNum(s.alt) && isNum(s.lat) && Math.abs(s.alt - h) <= 450)
    .map(([code, s]) => ({ code, d: haversineKm(area.lat, area.lon, s.lat, s.lon) })).filter(x => x.d <= 25).sort((a, b) => a.d - b.d).slice(0, n);
}
/** Warngrenzen einer Zone mit dem Gelernten: verpasste Föhntage senken die Grenze, angehoben wird nie. */
export function zoneDruckLernen(zone, rows, now) {
  const g = zone.sued || zone.nord, vz = zone.nord ? -1 : 1, def = { foehn: { warn: g?.[0] ?? 4, danger: g?.[1] ?? 8 }, bise: { warn: 2, danger: 4 } };
  const L = pressureLearn(rows.map(r => ({ ...r, fdp: isNum(r.fdp) ? r.fdp * vz : r.fdp, odp: isNum(r.odp) ? r.odp * vz : r.odp })), now, def);
  return { ...L, foehn: { ...L.foehn, bias: L.foehn.bias * vz } };
}

/**
 * dep: { db, stationen(): alle Stationen {CODE: {lat, lon, alt, name}}, obs(): letzte Messwerte, foehnIndex(), qff(),
 *        lernen(): 'off' | 'simple' | 'full', feedback(): nach Stufe, frei: Set der freigegebenen Zonen,
 *        vorsicht: Set der Zonen, die höchstens VORSICHT_MAX zeigen }
 */
export function createZonen(dep) {
  const { db } = dep;
  db.exec(ZONE_TABELLEN);
  const all = (q, p = []) => db.prepare(q).all(...p), Z = { sites: {}, areas: {}, zoneVon: new Map(), wetter: null, hoehe: null, ec: null, cache: new Map(), gelernt: null, druck: new Map() };
  const zonen = () => ZONEN.filter(z => Z.areas[z.id]?.length);
  const leeren = () => Z.cache.clear();

  function einrichten(items, gelaende, belegt) {
    Z.sites = zonenPlaetze(items, gelaende, belegt);
    Z.areas = Object.fromEntries(Object.entries(Z.sites).map(([z, s]) => [z, areasOf(s)]));
    Z.zoneVon = new Map(Object.entries(Z.sites).flatMap(([z, s]) => s.filter(isRanked).map(x => [x.id, z])));
    leeren();
  }
  /** Stationen, an denen AFC für die Zonen Prognose und Messung vergleicht: im Tal, am Berg und für Föhn und Bise. */
  function lernStationen() {
    const S = dep.stationen(), out = new Set();
    for (const z of zonen()) {
      for (const c of [...z.foehnSt, ...z.biseSt]) if (S[c]) out.add(c);
      for (const a of Z.areas[z.id]) for (const x of talStationen(a, S)) out.add(x.code);
      const ranked = Z.sites[z.id].filter(isRanked);
      for (const [c, s] of Object.entries(S)) if (s.alt >= 1500 && isNum(s.lat) && ranked.some(x => Math.abs(x.alt - s.alt) <= 700 && haversineKm(x.lat, x.lon, s.lat, s.lon) <= 20)) out.add(c);
    }
    return [...out].sort();
  }
  /** Zusätzliche Punkte für die Bodenprognose: Gebiete, Bezugspunkte, Druckpunkte und Stationen. */
  function punkte() {
    const S = dep.stationen();
    return [
      ...zonen().flatMap(z => [{ id: 'z:' + z.id, lat: z.ref.lat, lon: z.ref.lon }, ...Z.areas[z.id].map(a => ({ id: 'a:' + a.id, lat: a.lat, lon: a.lon, alt: a.landings.length ? Math.round(a.landings.reduce((s, l) => s + l.alt, 0) / a.landings.length) : a.alt }))]),
      ...(zonen().length ? FOEHN_POINTS.map(p => ({ id: 'g:' + p.id, lat: p.lat, lon: p.lon })) : []),
      ...lernStationen().map(c => ({ id: 's:' + c, lat: S[c].lat, lon: S[c].lon, alt: S[c].alt }))
    ];
  }
  const orte = z => [z.ref, ...Z.areas[z.id]];
  const profile = () => [...new Set(zonen().flatMap(z => orte(z).map(o => rasterId(o.lat, o.lon))))].sort();
  const ecPunkte = () => zonen().flatMap(z => Z.areas[z.id].map(a => ({ id: a.id, lat: a.lat, lon: a.lon })));
  function setWetter(w) { Z.wetter = w; leeren(); }
  /** Höhenprofile aus der Windkarte (nur was die Zonen brauchen, damit die Datei klein bleibt). */
  function setHoehe(h) {
    const ids = profile();
    if (!h?.byT || !ids.length) return false;
    const rows = [...h.byT].filter(([, r]) => r.p).map(([ms, r]) => [ms, { p: Object.fromEntries(ids.filter(i => r.p[i]).map(i => [i, r.p[i]])) }]);
    if (!rows.length) return false;
    Z.hoehe = { ref: h.ref, byT: rows }; leeren();
    return true;
  }
  const hoeheFehlt = () => { const ids = profile(); return ids.length > 0 && !(Z.hoehe?.byT.length && ids.every(i => Z.hoehe.byT[0][1].p[i])); };

  /** Prognose einer Zone im Format von PlanModel; null, wenn etwas fehlt oder zu alt ist. */
  function rohdaten(z, now = Date.now()) {
    const W = Z.wetter, lauf = Math.max(W?.ch1 || 0, W?.ch2 || 0), S = id => W?.byId?.[id] || null, ref = S('z:' + z.id);
    if (!ref?.t || now - lauf > ZONE_FRISCH || !Z.hoehe || now - Z.hoehe.ref > 18 * H) return null;
    const P = o => profilReihe(Z.hoehe, rasterId(o.lat, o.lon), ref.t), raw = { fetchedAt: lauf, model: 'meteoswiss_direct', sites: {}, areas: {}, ref: { sea: ref, pl: P(z.ref) }, stations: {}, grad: {} };
    for (const s of Z.sites[z.id]) if (isRanked(s) && S(s.id)) raw.sites[s.id] = S(s.id);
    for (const a of Z.areas[z.id]) raw.areas[a.id] = { sea: S('a:' + a.id), pl: P(a), ecmwf: Z.ec?.(a.id, ref.t) || null };
    for (const p of FOEHN_POINTS) raw.grad[p.id] = S('g:' + p.id);
    // ohne Höhenwind oder Druck fehlt die Föhn- und Bisewarnung: dann lieber gar kein Score
    return raw.ref.pl?.wind_speed_700hPa?.some(isNum) && raw.grad.LUG && raw.grad.KLO && raw.grad.GVE ? raw : null;
  }
  function gelernt(now = Date.now()) {
    const modus = dep.lernen();
    if (modus === 'off') return null;
    if (!Z.gelernt || now - Z.gelernt.at > H) {
      const rows = all(`SELECT p.code, p.target, p.wind pw, p.gust pg, p.dir pd, o.wind ow, ${boeDerStunde('p.code', 'p.target')} og FROM zone_fc p JOIN observations o ON o.code=p.code AND o.time=p.target WHERE p.target>=?`, [new Date(now - STATION_DAYS * DAY).toISOString()])
        .map(r => { const ms = Date.parse(r.target); return { ...r, ms, hour: zurichParts(ms).hour }; });
      Z.gelernt = { at: now, n: rows.length, l: simplifyLearned(stationLearn(rows, now)) };   // nur anheben: im Rückblick-Test so geprüft
    }
    return Z.gelernt.l;
  }
  function druckGelernt(z, now = Date.now()) {
    if (dep.lernen() === 'off') return null;
    const c = Z.druck.get(z.id);
    if (c && now - c.at < H) return c.l;
    const rows = all('SELECT f.target, f.fdp, f.bdp, o.odp, o.obdp, o.foehn foehnObs, o.bise biseObs FROM zone_druck f JOIN zone_lage o ON o.time=f.target AND o.zone=? WHERE f.target>=?', [z.id, new Date(now - PRESSURE_DAYS * DAY).toISOString()]).map(r => ({ ...r, ms: Date.parse(r.target) }));
    const l = zoneDruckLernen(z, rows, now);
    Z.druck.set(z.id, { at: now, l });
    return l;
  }
  const lage = (z, now = Date.now()) => {
    const obs = dep.obs(), frisch = Object.fromEntries([...z.foehnSt, ...z.biseSt, 'GUE'].filter(c => obs[c] && now - Date.parse(obs[c].time) <= 90 * 60000).map(c => [c, obs[c]]));
    return regionalFuerZone(z, frisch, dep.foehnIndex(), dep.qff(), now);
  };
  function nebel(z, now) {
    const S = dep.stationen(), R = orte(z), nah = Object.fromEntries(Object.entries(S).filter(([, s]) => isNum(s.lat) && R.some(o => haversineKm(o.lat, o.lon, s.lat, s.lon) <= 30)));
    try { const o = fogFromObs(dep.obs(), nah, now); return o ? { obs: o, tl: o.top ? fogTimeline(o, {}, now) : null } : null; } catch { return null; }
  }
  function modell(zid, now = Date.now()) {
    const c = Z.cache.get(zid);
    if (c && now - c.at < 5 * 60000 && c.date === zurichParts(now).date) return c.m;
    const z = zoneById(zid), raw = z && Z.areas[zid]?.length ? rohdaten(z, now) : null;
    let m = null;
    if (raw) {
      m = new PlanModel({ zone: z, now, raw, obs: dep.obs(), stationMeta: dep.stationen(), regional: lage(z, now), trend: null, learned: gelernt(now), pressureLearn: druckGelernt(z, now), modelLearn: null, thermLearn: null, ens: null, fog: nebel(z, now), feedbackByLevel: dep.feedback?.() || null, sites: Z.sites[zid], fetchedAt: raw.fetchedAt });
      if (!m.ok) m = null;
    }
    Z.cache.set(zid, { at: now, date: zurichParts(now).date, m });
    return m;
  }
  const MAX = dep.hoechstens ?? VORSICHT_MAX;
  const frei = zid => dep.frei.has('alle') || dep.frei.has(zid) || vorsicht(zid);
  function vorsicht(zid) { return !!dep.vorsicht?.has(zid) && !dep.frei.has(zid); }
  const zeigen = (zid, score) => (vorsicht(zid) && isNum(score) ? Math.min(MAX, score) : score);

  /** Bester Score je Tag für alle freigegebenen Startplätze: { zonen, dates, s: { id: [{ s, v, b, p } | null, …] } } */
  function scores(level, now = Date.now()) {
    const out = { zonen: [], dates: [], s: {} };
    for (const z of zonen()) {
      if (!frei(z.id)) continue;
      const m = modell(z.id, now);
      if (!m) continue;
      const plan = m.planPayload(level);
      out.zonen.push(z.id); if (plan.dates.length > out.dates.length) out.dates = plan.dates;
      for (const x of plan.sites) out.s[x.id] = x.days.map(d => (d.best ? { s: Math.round(zeigen(z.id, d.best.score)), v: d.best.from, b: d.best.to, p: d.best.peak } : null));
    }
    return out;
  }
  /** Bewertung eines Platzes Stunde für Stunde mit Begründung; null, solange die Zone nicht freigegeben oder die Prognose alt ist. */
  function bewertung(id, level, now = Date.now()) {
    const zid = Z.zoneVon.get(id), z = zoneById(zid);
    if (!z || !frei(zid)) return null;
    const m = modell(zid, now), d = m?.siteDetail(id, level);
    if (!d) return null;
    const vs = vorsicht(zid), kappt = h => vs && h.score > MAX, bester = b => (b ? { ...b, score: zeigen(zid, b.score) } : b);
    return { zone: { id: z.id, name: z.name, ...(vs ? { hoechstens: MAX } : {}) }, stand: new Date(m.ctx.fetchedAt).toISOString(), tage: d.days.map(t => ({ date: t.date, best: bester(t.best), stunden: t.hours.map(h => ({ h: h.h, score: zeigen(zid, h.score), status: kappt(h) ? 'warn' : h.status, hard: h.hard, reasons: kappt(h) ? [VORSICHT_GRUND, ...h.reasons] : h.reasons, why: h.why, speed: h.speed, gust: h.gust, dir: h.dir, thermal: h.thermal })) })), lage: m.regionPayload().now };
  }

  /* ---------------------------------------------------------------- Festhalten, vergleichen, lernen */
  /** Nach jedem Messwert-Abruf: Föhnindex und Lage jeder Zone zur vollen Stunde. */
  function messen(now = Date.now()) {
    const t = new Date(Math.floor(now / H) * H).toISOString(), idx = dep.foehnIndex();
    const upF = db.prepare('INSERT INTO zone_foehn(code,time,idx) VALUES(?,?,?) ON CONFLICT(code,time) DO UPDATE SET idx=max(idx,excluded.idx)');
    const upL = db.prepare('INSERT INTO zone_lage(zone,time,foehn,bise,odp,obdp) VALUES(?,?,?,?,?,?) ON CONFLICT(zone,time) DO UPDATE SET foehn=max(coalesce(foehn,0),excluded.foehn), bise=max(coalesce(bise,0),excluded.bise), odp=coalesce(excluded.odp,odp), obdp=coalesce(excluded.obdp,obdp)');
    for (const z of zonen()) {
      const l = lage(z, now);
      upL.run(z.id, t, l.foehnScore, l.biseScore, l.dp.foehn, l.dp.bise);
      for (const c of z.foehnSt) { const v = Number(idx?.[c]?.value ?? idx?.[c]?.foehn_index ?? idx?.[c]?.index ?? idx?.[c]?.foehn); if (v >= 1) upF.run(c, t, v); }
    }
  }
  /** Prognose an den Stationen und Druckunterschiede festhalten, 1 bis 6 Stunden voraus (am nächsten bei 3 Stunden zählt). */
  function vorhersagen(now = Date.now()) {
    const W = Z.wetter;
    if (!W || now - Math.max(W.ch1 || 0, W.ch2 || 0) > ZONE_FRISCH) return 0;
    const near = t => `ON CONFLICT DO UPDATE SET lead=excluded.lead, ${t} WHERE abs(excluded.lead - 3) < abs(lead - 3)`;
    const up = db.prepare('INSERT INTO zone_fc(code,target,lead,wind,gust,dir) VALUES(?,?,?,?,?,?) ' + near('wind=excluded.wind, gust=excluded.gust, dir=excluded.dir'));
    const upD = db.prepare('INSERT INTO zone_druck(target,lead,fdp,bdp) VALUES(?,?,?,?) ' + near('fdp=excluded.fdp, bdp=excluded.bdp'));
    const h0 = Math.ceil(now / H) * H, G = Object.fromEntries(FOEHN_POINTS.map(p => [p.id, W.byId['g:' + p.id]]));
    let n = 0;
    for (let k = 0; k < 6; k++) {
      const ms = h0 + k * H, lead = (ms - now) / H, t = new Date(ms).toISOString();
      if (lead < 1) continue;
      for (const [id, fc] of Object.entries(W.byId)) {
        if (!id.startsWith('s:')) continue;
        const i = fc.t.indexOf(ms);
        if (i >= 0 && isNum(fc.wind_speed_10m?.[i])) { up.run(id.slice(2), t, lead, fc.wind_speed_10m[i], fc.wind_gusts_10m?.[i] ?? null, fc.wind_direction_10m?.[i] ?? null); n++; }
      }
      const p = c => { const i = G[c]?.t.indexOf(ms) ?? -1; return i >= 0 ? G[c].pressure_msl?.[i] ?? null : null; }, d = (a, b) => (isNum(p(a)) && isNum(p(b)) ? Math.round((p(a) - p(b)) * 10) / 10 : null);
      if (d('LUG', 'KLO') !== null) upD.run(t, lead, d('LUG', 'KLO'), d('KLO', 'GVE'));
    }
    return n;
  }
  /** Was AFC am Morgen für heute und am Vorabend für morgen sagt: für alle Zonen, auch die noch nicht freigegebenen. */
  function tagFesthalten(now = Date.now()) {
    const zp = zurichParts(now), kind = zp.hour >= 7 && zp.hour < 11 ? 'morgen' : zp.hour >= 18 && zp.hour < 23 ? 'vorabend' : null;
    if (!kind) return 0;
    const date = kind === 'morgen' ? zp.date : zurichParts(now + DAY).date, made = new Date(now).toISOString();
    const ins = db.prepare('INSERT OR IGNORE INTO zone_pred(scope,id,zone,date,kind,made,score,site,peak) VALUES(?,?,?,?,?,?,?,?,?)');
    let n = 0;
    for (const z of zonen()) {
      if (all('SELECT 1 x FROM zone_pred WHERE zone=? AND date=? AND kind=? LIMIT 1', [z.id, date, kind]).length) continue;
      const m = modell(z.id, now);
      if (!m) continue;
      const plan = m.planPayload('normal'), di = plan.dates.indexOf(date);
      if (di < 0) continue;
      for (const a of plan.areas) { const b = a.days[di]; if (isNum(b?.best?.score)) { ins.run('area', a.id, z.id, date, kind, made, b.best.score, b.siteId, b.best.peak ?? null); n++; } }
      for (const s of plan.sites) { const b = s.days[di]?.best; if (isNum(b?.score)) ins.run('site', s.id, z.id, date, kind, made, b.score, s.id, b.peak ?? null); }
    }
    return n;
  }
  /** Der gemessene Tag eines Gebiets im Startfenster (10 bis 16 Uhr), gleiche Regeln wie bei den bisherigen Plätzen. */
  function wahrheit(z, area, hrs) {
    const S = dep.stationen(), von = new Date(hrs[0]).toISOString(), bis = new Date(hrs.at(-1) + H).toISOString();
    for (const { code } of talStationen(area, S, 4)) {
      const rows = all('SELECT time, wind, gust, precip FROM observations WHERE code=? AND time>? AND time<=?', [code, von, bis]).map(r => ({ ...r, ms: Date.parse(r.time) }));
      if (rows.length < 12 || !rows.some(r => isNum(r.gust))) continue;
      const hours = hrs.map(t => {
        const rs = rows.filter(r => r.ms > t && r.ms <= t + H), v = k => rs.map(r => r[k]).filter(isNum), w = v('wind'), g = v('gust'), p = v('precip');
        return rs.length ? { wind: w.length ? w.reduce((a, b) => a + b, 0) / w.length : null, gust: g.length ? Math.max(...g) : null, precip: p.length ? p.reduce((a, b) => a + b, 0) : null } : null;
      });
      const nah = z.foehnSt.filter(c => S[c] && haversineKm(area.lat, area.lon, S[c].lat, S[c].lon) <= 30);
      const foehnHours = hrs.filter(t => { const a = new Date(t).toISOString(), b = new Date(t + H).toISOString(); return nah.some(c => all('SELECT 1 x FROM zone_foehn WHERE code=? AND time=? AND idx>=2', [c, a]).length && all('SELECT 1 x FROM observations WHERE code=? AND time>? AND time<=? AND gust>=30 LIMIT 1', [c, a, b]).length); }).length;
      const biseHours = z.bise === 'full' ? all('SELECT 1 x FROM zone_lage WHERE zone=? AND time>=? AND time<=? AND (bise>=70 OR obdp>=4)', [z.id, von, bis]).length : 0;
      return stationTruth({ hours, foehnHours, biseHours, lat: 47, code });
    }
    return null;
  }
  /** Score gegen Messung: heute ab 17 Uhr und die letzten 3 Tage. pilots(date, ids) und ogn(date, ids) liefert der Server. */
  function pruefen(now = Date.now(), { pilots = () => null, ogn = () => null } = {}) {
    const zp = zurichParts(now), up = db.prepare('INSERT INTO zone_treffer(area,zone,date,kind,score,afc,outcome,data,at) VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(area,date,kind) DO UPDATE SET score=excluded.score, afc=excluded.afc, outcome=excluded.outcome, data=excluded.data, at=excluded.at');
    let n = 0;
    for (let i = zp.hour >= 17 ? 0 : 1; i <= 3; i++) {
      const date = zurichParts(now - i * DAY).date, preds = all("SELECT * FROM zone_pred WHERE scope='area' AND date=?", [date]), hrs = [];
      if (!preds.length) continue;
      for (let t = Date.parse(date + 'T00:00:00Z') - 3 * H; t < Date.parse(date + 'T00:00:00Z') + 27 * H; t += H) { const p = zurichParts(t); if (p.date === date && p.hour >= FLY_FROM && p.hour <= FLY_TO) hrs.push(t); }
      for (const z of zonen()) for (const a of Z.areas[z.id]) {
        const mine = preds.filter(p => p.id === a.id);
        if (!mine.length) continue;
        const ids = new Set(a.sites.map(s => s.id)), station = wahrheit(z, a, hrs), P = pilots(date, ids), O = ogn(date, ids);
        for (const p of mine) {
          const j = judge({ score: p.score, station, ogn: O, pilots: P });
          if (!j) continue;
          up.run(a.id, z.id, date, p.kind, p.score, j.afc, j.outcome, JSON.stringify({ src: j.src, why: station?.why || [], truth: station?.truth || null, site: p.site, made: p.made }), new Date(now).toISOString());
          n++;
        }
      }
    }
    return n;
  }
  /** Stand je Zone: Trefferquote der letzten 60 Tage, gelernte Warngrenzen, ob der Score freigegeben ist. */
  function status(now = Date.now()) {
    const since = new Date(now - 60 * DAY).toISOString().slice(0, 10), rows = all('SELECT zone, date, area, outcome, score, data FROM zone_treffer WHERE date>=? ORDER BY date DESC', [since]);
    return zonen().map(z => {
      const rs = rows.filter(r => r.zone === z.id), c = k => rs.filter(r => r.outcome === k).length, L = druckGelernt(z, now);
      return { id: z.id, name: z.name, frei: frei(z.id), ...(vorsicht(z.id) ? { hoechstens: MAX } : {}), starts: Z.sites[z.id].filter(isRanked).length, gebiete: Z.areas[z.id].length, bereit: !!modell(z.id, now), tage: new Set(rs.map(r => r.date)).size, n: rs.length,
        passt: c('passt'), gefaehrlich: c('gefaehrlich'), zuMild: c('zuMild'), zuStreng: c('zuStreng'), faelle: rs.filter(r => r.outcome === 'gefaehrlich').slice(0, 5).map(r => ({ date: r.date, gebiet: Z.areas[z.id].find(a => a.id === r.area)?.name || r.area, score: Math.round(r.score), afc: klass(r.score), why: JSON.parse(r.data || '{}').why || [] })),
        foehnWarn: L?.foehn?.warn ?? null, foehnDefault: (z.sued || z.nord)?.[0] ?? null, biseWarn: L?.bise?.warn ?? null };
    });
  }
  /** Score eines Startplatzes vom Morgen (sonst vom Vorabend), für den Vergleich im Flugbuch; nur freigegebene Zonen. */
  const scoreVom = (id, date) => (frei(Z.zoneVon.get(id)) ? zeigen(Z.zoneVon.get(id), all("SELECT score FROM zone_pred WHERE scope='site' AND id=? AND date=? ORDER BY CASE kind WHEN 'morgen' THEN 0 ELSE 1 END LIMIT 1", [id, date])[0]?.score ?? null) : null);
  function aufraeumen(now = Date.now()) {
    const c = d => new Date(now - d * DAY).toISOString();
    db.prepare('DELETE FROM zone_fc WHERE target<?').run(c(STATION_DAYS + 5));
    for (const t of ['zone_lage', 'zone_foehn']) db.prepare(`DELETE FROM ${t} WHERE time<?`).run(c(120));
    db.prepare('DELETE FROM zone_druck WHERE target<?').run(c(120));
  }
  return { einrichten, punkte, profile, ecPunkte, setWetter, setHoehe, hoeheFehlt, hoehe: () => Z.hoehe, setEc: f => { Z.ec = f; leeren(); }, modell, scores, bewertung, messen, vorhersagen, tagFesthalten, pruefen, status, scoreVom, aufraeumen, neu: leeren, zoneVonPlatz: id => Z.zoneVon.get(id) || null, frei };
}
