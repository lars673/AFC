// Wetterzonen (13.4): Föhn, Bise und Talwind je Region mit eigenen Messstationen und Warngrenzen.
//
// Die Regeln in lib/regional.js und lib/scoring.js sind für das Berner Oberland gemacht und bleiben dort genau so.
// Für die übrigen Zonen stammen die Warngrenzen aus Messungen der MeteoSchweiz 2020 bis 2026 (stündlich, 8–15 UTC,
// tools/zonen-messungen.js): an wie vielen Tagen meldete der Föhnindex mindestens zwei Stunden Föhn mit Böen ab 30 km/h (so misst
// auch der Rückblick-Test), je nach Druckunterschied Lugano minus Zürich-Kloten? Massstab ist das Berner Oberland:
// Vorsicht ab rund 16 % der Tage (dort ab 4 hPa), Gefahr dort, wo der Föhn meistens durchkommt. In Nordbünden bricht er
// im Schams schon bei 1 hPa so oft durch.
import { platzRegion } from './regionen.js';
import { foehnFromAloft, foehnFromGradient, worstLevel } from './scoring.js';
import { pressureDiffs } from './regional.js';
import { windComponent, haversineKm, isNum } from './util.js';

const Z = (id, name, region, ref, regeln) => Object.freeze({ id, name, region, ref: Object.freeze({ id: 'REF', lat: ref[0], lon: ref[1] }), ...regeln });
/**
 * sued/nord: [Vorsicht, Gefahr] in hPa für Südföhn (Lugano höher) und Nordföhn (Kloten höher), null = kommt hier nicht vor.
 * bise: 'full' = offen für Bise, 'half' = abgeschirmt. biseVoll: ab diesem Druckunterschied zählt sie auch ohne Messung voll.
 * foehnSt: Stationen mit Föhnindex, biseSt: Stationen, an denen man die Bise sieht. orte: wo man den Wind nachschaut.
 */
export const ZONEN = Object.freeze([
  Z('oberwallis', 'Oberwallis', 'vs', [46.32, 7.98], { sued: [1.5, 6], nord: null, bise: 'half', biseVoll: 3, foehnSt: ['VIS'], biseSt: [], orte: 'Visp und Ulrichen' }),
  Z('wallis', 'Mittelwallis', 'vs', [46.22, 7.38], { sued: [4, 8], nord: null, bise: 'half', biseVoll: 3, foehnSt: ['SIO', 'MVE'], biseSt: [], orte: 'Sion und Montana' }),
  Z('chablais', 'Unterwallis und Chablais', 'vs', [46.30, 6.98], { sued: [3, 8], nord: null, bise: 'half', biseVoll: 3, foehnSt: ['EVI', 'AIG'], biseSt: ['VEV'], orte: 'Evionnaz und Aigle' }),
  Z('west', 'Westschweiz', 'west', [46.60, 6.90], { sued: null, nord: null, bise: 'full', biseVoll: 2, foehnSt: [], biseSt: ['PAY', 'PRE', 'GVE', 'MAS', 'DOL', 'ORO'], orte: 'Payerne und Genf' }),
  Z('jura', 'Jura und Mittelland', 'jura', [47.15, 7.20], { sued: null, nord: null, bise: 'full', biseVoll: 2, foehnSt: [], biseSt: ['NEU', 'CRM', 'CHA', 'GRE', 'WYN', 'CDF', 'RUE'], orte: 'Neuenburg und Grenchen' }),
  Z('zentral', 'Zentralschweiz', 'zentral', [46.95, 8.45], { sued: [4, 8], nord: null, bise: 'full', biseVoll: 3, foehnSt: ['ALT', 'LUZ', 'GIH', 'ENG'], biseSt: ['LUZ', 'CHZ', 'EGO', 'PIL', 'SPF'], orte: 'Altdorf und Luzern' }),
  Z('ost', 'Ostschweiz', 'ost', [47.28, 9.20], { sued: [4, 8], nord: null, bise: 'full', biseVoll: 3, foehnSt: ['STG', 'EBK', 'HOE'], biseSt: ['STG', 'HOE', 'SAE', 'GUT', 'TAE'], orte: 'St. Gallen und auf dem Säntis' }),
  Z('rheintal', 'Glarus, Walensee und Rheintal', 'ost', [47.05, 9.35], { sued: [3, 6], nord: null, bise: 'full', biseVoll: 3, foehnSt: ['VAD', 'RAG', 'GLA', 'ELM', 'OBR'], biseSt: ['SAE', 'OBR'], orte: 'Vaduz und Bad Ragaz' }),
  Z('gr', 'Nord- und Mittelbünden', 'gr', [46.80, 9.55], { sued: [1, 5], nord: null, bise: 'half', biseVoll: 3, foehnSt: ['CHU', 'AND', 'DAV'], biseSt: [], orte: 'Chur und Andeer' }),
  Z('engadin', 'Engadin und Südtäler', 'gr', [46.50, 9.88], { sued: null, nord: [2.5, 6], bise: 'half', biseVoll: 3, foehnSt: ['ROB', 'VIO'], biseSt: [], orte: 'Samedan und Poschiavo' }),
  Z('tessinnord', 'Nordtessin und Misox', 'ti', [46.42, 8.88], { sued: null, nord: [2, 6], bise: 'half', biseVoll: 3, foehnSt: ['PIO', 'COM', 'CEV', 'SBE', 'GRO'], biseSt: [], orte: 'Piotta und Acquarossa' }),
  Z('tessin', 'Südtessin', 'ti', [46.08, 8.88], { sued: null, nord: [5, 8], bise: 'half', biseVoll: 3, foehnSt: ['LUG', 'OTL', 'MAG', 'SBO'], biseSt: [], orte: 'Lugano und Locarno' })
]);
/**
 * Zonen mit vollem Score: Im Rückblick-Test (Frühling und Herbst 2026) nicht mehr gefährliche Fälle als im Berner Oberland, mit dem OK
 * von Lars (25.12.2026). Jura, West und Chablais am 30.12.2026 dazu (Lars): Dezember, Frühling und Herbst ungekürzt gerechnet, im Tal
 * 0 gefährliche Tage, auf Starthöhe 0,6 bis 1,0 % (Berner Oberland 1,0 %), meist an exponierten Stationen (Chasseral, Grosser St. Bernhard).
 */
export const FREIGEGEBEN = Object.freeze(['wallis', 'zentral', 'ost', 'gr', 'engadin', 'tessinnord', 'tessin', 'jura', 'west', 'chablais']);
/**
 * Zonen, deren Score zwar sichtbar ist, aber nie «Startbereit» heisst (höchstens 79): mehr gefährliche Fälle als im Berner
 * Oberland (rheintal: im Tal 6 von 2321 Tagen) oder Herbst noch nicht gerechnet (oberwallis). Nach bestandenem Test nach FREIGEGEBEN.
 */
export const VORSICHTIG = Object.freeze(['oberwallis', 'rheintal']);
export const VORSICHT_MAX = 79;
export const zoneById = id => ZONEN.find(z => z.id === id) || null;

/* Alpenhauptkamm vom Nufenen bis ins Unterengadin (Lon, Lat): südlich davon weht der Föhn von Norden. */
const HAUPTKAMM = [[8.387, 46.477], [8.566, 46.556], [8.80, 46.563], [9.04, 46.494], [9.17, 46.495], [9.33, 46.505], [9.55, 46.43], [9.73, 46.47], [9.84, 46.58], [9.95, 46.75], [10.30, 46.92]];
/* Kamm nördlich des Vorderrheins (Oberalp, Tödi, Ringelspitz): südlich davon liegt die Surselva. */
const NORDKAMM = [[8.66, 46.66], [8.91, 46.81], [9.17, 46.90], [9.42, 46.92]];
const linieBei = (L, lon) => {
  const i = L.findIndex(([lo]) => lon < lo);
  if (i < 1) return null;
  const [a, b] = [L[i - 1], L[i]];
  return a[1] + (b[1] - a[1]) * (lon - a[0]) / (b[0] - a[0]);
};
/** Kennung der Wetterzone eines Orts: 'be' (bisherige Regeln), eine der ZONEN oder null ausserhalb der Schweiz. */
export function zoneVon(lat, lon) {
  const r = platzRegion(lat, lon);
  if (!r) return null;
  if (r === 'be') return 'be';
  const k = linieBei(HAUPTKAMM, lon), n = linieBei(NORDKAMM, lon);
  if (k !== null && r !== 'vs') { if (lat < k) return lon >= 9.36 ? 'engadin' : lat >= 46.3 ? 'tessinnord' : 'tessin'; }
  else if (r === 'ti') return lat >= 46.3 ? 'tessinnord' : 'tessin';
  if (lon >= 10.3 && r === 'gr') return 'engadin';
  if ((r === 'vs' && lon < 7.12) || (r === 'west' && lat < 46.46 && lon >= 6.78)) return 'chablais';
  if (r === 'vs') return lon >= 7.6 ? 'oberwallis' : 'wallis';
  if (r === 'west' || r === 'jura') return r;
  if ((n !== null && lat < n) || r === 'gr') return 'gr';
  if ((lat < 47.18 && lon >= 8.97) || lon >= 9.42) return 'rheintal';   // Glarus, Walensee, Rheintal
  return r === 'ost' ? 'ost' : 'zentral';
}

const drehen = u => (u && isNum(u.dir) ? { speed: u.speed, dir: (u.dir + 180) % 360 } : u);
/** Föhn aus der Prognose für eine Zone: { level, art: 'Südföhn' | 'Nordföhn', dp } (dp = Betrag in Föhnrichtung). */
export function foehnFuerZone(zone, dp, u800, u700, warnExtra = 0) {
  let best = { level: 'ok', art: null, dp: null };
  for (const [art, g, vz] of [['Südföhn', zone.sued, 1], ['Nordföhn', zone.nord, -1]]) {
    if (!g) continue;
    const x = isNum(dp) ? dp * vz : null;
    const level = worstLevel(foehnFromAloft(vz > 0 ? u800 : drehen(u800), vz > 0 ? u700 : drehen(u700)), foehnFromGradient(x, g[0] + warnExtra, g[1]));
    if (level !== 'ok' && worstLevel(best.level, level) !== best.level) best = { level, art, dp: x };
  }
  return best;
}

const indexVon = (idx, c) => { const p = idx?.[c]; if (!p) return null; const v = Number(p.value ?? p.foehn_index ?? p.index ?? p.foehn); return Number.isFinite(v) ? v : null; };
const nordost = d => Math.max(windComponent(d, 45), windComponent(d, 30), windComponent(d, 60));
/**
 * Lage einer Zone aus den Messwerten, im selben Format und auf derselben Skala wie regionalFromObs (ab 40 Vorsicht,
 * ab 70 Gefahr). Föhn: Föhnindex der MeteoSchweiz an den Stationen der Zone, Wind am Alpenkamm und gemessener Druck.
 */
export function regionalFuerZone(zone, obs = {}, foehnIndex = {}, qff = {}, now = Date.now()) {
  const dp = pressureDiffs(qff, now), reasons = [], namen = [];
  let foehn = 0, bise = 0, official = 0, tal = false;
  for (const c of zone.foehnSt) {
    const v = indexVon(foehnIndex, c), o = obs[c] || {};
    if (v === null) continue;
    official = Math.max(official, v);
    if (v >= 2) { namen.push(c); if ((o.gust || 0) >= 30 || (o.wind || 0) >= 20) tal = true; }
  }
  if (official >= 2) { foehn += tal ? 70 : 45; reasons.push(`Föhn gemessen (Föhnindex ${namen.join(', ')})`); }
  else if (official >= 1) foehn += 24;
  for (const [g, aus, art] of [[zone.sued, 180, 'Süd'], [zone.nord, 0, 'Nord']]) {
    if (!g) continue;
    const gu = obs.GUE || {};
    if (isNum(gu.dir) && isNum(gu.wind)) {
      const s = windComponent(gu.dir, aus);
      if (s > 0.75 && gu.wind >= 28) { foehn += 28; reasons.push(`Gütsch: ${art}strömung am Alpenkamm`); }
      else if (s > 0.55 && gu.wind >= 20) foehn += 16;
    }
    const x = isNum(dp.foehn) ? (aus ? dp.foehn : -dp.foehn) : null;
    if (isNum(x) && x >= g[1]) { foehn += 35; reasons.push(`${art}föhndruck ${x.toFixed(1)} hPa gemessen`); }
    else if (isNum(x) && x >= g[0]) { foehn += 18; reasons.push(`${art}föhndruck ${x.toFixed(1)} hPa gemessen`); }
  }
  // Bise: an wie vielen Stationen der Zone weht sie, und wie stark ist der Druckunterschied?
  let ne = 0, stark = 0;
  for (const c of zone.biseSt) {
    const o = obs[c] || {};
    if (!isNum(o.dir) || !isNum(o.wind) || nordost(o.dir) <= 0.7) continue;
    if (o.wind >= 12) ne++;
    if (o.wind >= 20 || (o.gust || 0) >= 35) stark++;
  }
  const lokal = stark > 0 && (!isNum(dp.bise) || dp.bise >= 1);
  if (ne >= 2) bise += 28;
  if (lokal) { bise += stark >= 2 ? 40 : 22; reasons.push(`Bise an ${stark === 1 ? 'einer Station' : stark + ' Stationen'} gemessen`); }
  if (isNum(dp.bise) && dp.bise >= 4) { bise += 50; reasons.push(`Bisedruck Kloten–Genf +${dp.bise} hPa: starke Bise`); }
  else if (isNum(dp.bise) && dp.bise >= 2) { bise += 25; reasons.push(`Bisedruck Kloten–Genf +${dp.bise} hPa`); }
  foehn = Math.min(100, foehn); bise = Math.min(100, bise);
  return { zone: zone.id, foehnScore: foehn, biseScore: bise, talwindScore: 0, biseOberland: lokal, foehnCrestOnly: false,
    foehn: foehn >= 70 ? 'danger' : foehn >= 40 ? 'warn' : 'ok', reasons, official, dp };
}

/**
 * Startplätze des SHV im Format von lib/sites.json, damit derselbe Rechenweg (lib/plan.js) gilt. Gebiete entstehen aus den
 * Landeplätzen: Landeplätze bis 3 km auseinander sind ein Gebiet, jeder Start gehört zum nächsten (bis 8 km, darin zuerst
 * tiefer gelegene). Starts ohne Landeplatz in der Nähe bilden unter sich ein Gebiet.
 * items: parsePlaetze(...).items, gelaende: lib/plaetze-gelaende.json -> { zone: [site, …] }
 */
export function zonenPlaetze(items, gelaende = {}, belegt = new Set()) {
  const hoehe = x => x.alt ?? gelaende[x.id]?.demAlt ?? null, out = {};
  const punkte = y => items.filter(x => x.y === y && !x.zu && isNum(hoehe(x))).sort((a, b) => (a.id < b.id ? -1 : 1));
  const gebiete = [];
  const gebiet = (x, km, zone) => {
    let g = gebiete.filter(k => k.zone === zone).map(k => ({ k, d: haversineKm(k.lat, k.lon, x.lat, x.lon) })).filter(k => k.d <= km).sort((a, b) => a.d - b.d)[0]?.k;
    if (!g) gebiete.push(g = { id: `${zone}-${x.id.slice(0, 8)}`, zone, lat: x.lat, lon: x.lon, name: x.n });
    return g;
  };
  const rein = (x, g, type) => (out[g.zone] ??= []).push({ id: x.id, name: x.n, type, area: g.id, group: g.name, lat: x.lat, lon: x.lon, alt: hoehe(x), aspects: x.asp || [], pg: true, status: null, season: null, source: 'SHV', ...(gelaende[x.id] ? { terrain: gelaende[x.id] } : {}) });
  const land = punkte('landung').filter(x => (zoneVon(x.lat, x.lon) ?? 'be') !== 'be').map(x => ({ x, g: gebiet(x, 3, zoneVon(x.lat, x.lon)) }));
  for (const x of punkte('start')) {
    const zone = zoneVon(x.lat, x.lon);
    if (!zone || zone === 'be' || belegt.has(x.id)) continue;
    const l = land.map(k => ({ k, d: haversineKm(x.lat, x.lon, k.x.lat, k.x.lon) })).filter(k => k.k.g.zone === zone && k.d <= 8 && hoehe(k.k.x) < hoehe(x)).sort((a, b) => a.d - b.d)[0];
    rein(x, l ? l.k.g : gebiet(x, 6, zone), 'start');
  }
  for (const { x, g } of land) if (out[g.zone]?.some(s => s.area === g.id)) rein(x, g, 'landing');
  return out;
}
