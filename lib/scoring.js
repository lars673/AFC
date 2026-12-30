// Bewertungslogik von AFC. Reine Funktionen ohne Netzwerk, ohne Datenbank und ohne
// globalen Zustand, damit sie sich testen lassen (test/scoring.test.js).
//
// Grundprinzip (Quellen: DHV-Magazin, SHV-Prüfungskatalog, MeteoSchweiz):
//   1. K.-o.-Kriterien: Kaltfront, Gewitter, Föhn-Durchbruch, zu starker Wind/Böen, Regen,
//      Wolke am Startplatz. Der Score wird gedeckelt, gute Thermik gleicht das nicht aus.
//   2. Starke Abzüge: Böigkeit, Rückenwind, Windscherung, Regen möglich, Frontnähe, Landewind.
//   3. Leichte Abzüge/Bonus: Höhenwind, Thermik, Hangbesonnung, Gelände.
import {
  clamp, isNum, windDiff, windComponent, toVector, fromVector, solarPosition, dirLabel, gustMissing
} from './util.js';

/* ---------------------------------------------------------------- Erfahrungsstufen */
export const LEVELS = {
  careful: { id: 'careful', label: 'Vorsichtig', windSoft: 18, windStrong: 24, windHard: 30, gustHard: 34, gustExSoft: 6, gustExStrong: 10, shearScale: 0.8 },
  normal:  { id: 'normal',  label: 'Normal',     windSoft: 22, windStrong: 28, windHard: 35, gustHard: 40, gustExSoft: 8, gustExStrong: 12, shearScale: 1 },
  expert:  { id: 'expert',  label: 'Erfahren',   windSoft: 26, windStrong: 32, windHard: 40, gustHard: 46, gustExSoft: 10, gustExStrong: 15, shearScale: 1.25 }
};
export const DEFAULT_LEVEL = 'normal';
export const levelOf = id => LEVELS[id] || LEVELS[DEFAULT_LEVEL];

/** Deckel je K.-o.-Grund (Reihenfolge = Priorität des ersten Treffers). */
const CAP_RULES = [
  [/Front/, 30],
  [/Gewitter|Konvektion/, 35],
  [/Föhn/, 35],
  [/Wind am Startplatz|Böen/, 35],
  [/Niederschlag|Regen/, 40],
  [/Wolke/, 45],
  [/Rückenwind|Abwind/, 45]
];
export const KO_PREFIX = 'K.-o.: ';

/* ---------------------------------------------------------------- Entscheidung */
export function decisionFor(score) {
  if (!isNum(score)) return { id: 'unknown', label: 'UNSICHER', cls: 'warn', detail: 'Noch nicht genug belastbare Daten' };
  if (score >= 85) return { id: 'go', label: 'Sehr gut', cls: 'ok', detail: 'Sehr gute Ausgangslage' };
  if (score >= 80) return { id: 'ready', label: 'Gut', cls: 'ok', detail: 'Gute Ausgangslage, Startkontrolle vor Ort' };
  if (score >= 70) return { id: 'check', label: 'Prüfen', cls: 'warn', detail: 'Brauchbar, Details prüfen' };
  if (score >= 55) return { id: 'wait', label: 'Abwarten', cls: 'warn', detail: 'Kein klares Startsignal' };
  return { id: 'nogo', label: 'Nicht starten', cls: 'danger', detail: 'Bedingungen zu ungünstig' };
}

/* ---------------------------------------------------------------- Wind in der Höhe */
/** levels: [{z, speed, dir}] (Meter MSL, km/h, Grad). Interpoliert vektoriell auf targetAlt. */
export function interpolateWind(levels, targetAlt) {
  const pts = (levels || []).filter(l => isNum(l.z) && isNum(l.speed) && isNum(l.dir)).sort((a, b) => a.z - b.z);
  if (!pts.length || !isNum(targetAlt)) return null;
  const at = l => ({ speed: l.speed, dir: l.dir });
  if (targetAlt <= pts[0].z) return { ...at(pts[0]), source: 'unterstes Druckniveau' };
  const top = pts[pts.length - 1];
  if (targetAlt >= top.z) return { ...at(top), source: 'oberstes Druckniveau' };
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i], b = pts[i + 1];
    if (targetAlt >= a.z && targetAlt <= b.z) {
      const f = (targetAlt - a.z) / (b.z - a.z || 1);
      const va = toVector(a.speed, a.dir), vb = toVector(b.speed, b.dir);
      const w = fromVector(va.u + (vb.u - va.u) * f, va.v + (vb.v - va.v) * f);
      return { ...w, source: `interpoliert ${Math.round(a.z)}–${Math.round(b.z)} m` };
    }
  }
  return null;
}

/** Windprofil über dem Startplatz plus Scherung als Turbulenzindikator (modellbasiert). */
export function windProfile(levels, alt) {
  const heights = [0, 250, 500, 1000, 1500].map(d => alt + d);
  const pts = heights.map((z, i) => {
    const w = interpolateWind(levels, z);
    return w ? { dz: [0, 250, 500, 1000, 1500][i], z: Math.round(z), speed: Math.round(w.speed), dir: Math.round(w.dir) } : null;
  });
  const p0 = pts[0], p500 = pts[2], p1000 = pts[3];
  const vecDiff = (a, b) => {
    if (!a || !b) return null;
    const va = toVector(a.speed, a.dir), vb = toVector(b.speed, b.dir);
    return Math.hypot(va.u - vb.u, va.v - vb.v);
  };
  const turn = (a, b) => (a && b && a.speed >= 10 && b.speed >= 10 ? windDiff(a.dir, b.dir) : null);
  return {
    points: pts.filter(Boolean),
    shear500: vecDiff(p0, p500),
    shear1000: vecDiff(p0, p1000),
    turn1000: turn(p0, p1000)
  };
}

/** Böen am Startplatz: 10-m-Böen, aber nie weniger als der (höhenkorrigierte) Wind mal Böenfaktor. */
export function gustAtLaunch(speedAlt, speed10, gust10) {
  if (gustMissing(speed10, gust10)) gust10 = null;
  // Bei schwachem Mittelwind liefert das Modell oft Böen von 30–70 km/h (Konvektion im Modell), gemessen werden
  // an Bergstationen dann meist 10–20 km/h, etwa doppelter Mittelwind (Rückblick-Test Aug–Okt 2026). Deshalb höchstens
  // doppelter Mittelwind bzw. Mittelwind + 10 km/h. Gewitterböen deckt die Konvektion (CAPE) ab.
  const ref = Math.max(isNum(speedAlt) ? speedAlt : 0, isNum(speed10) ? speed10 : 0);
  const cap = g => (isNum(g) && (isNum(speedAlt) || isNum(speed10)) ? Math.min(g, Math.max(ref * 2, ref + 10)) : g);
  if (!isNum(speedAlt)) return isNum(gust10) ? cap(gust10) : null;
  const base = isNum(speed10) ? Math.max(speed10, 4) : 6;
  const ratio = isNum(gust10) ? clamp(gust10 / base, 1.25, 2.0) : 1.45;
  return cap(Math.max(isNum(gust10) ? gust10 : 0, speedAlt * ratio));
}

/* ---------------------------------------------------------------- Thermik */
/** Wolkenbasis (Kumulus-Kondensationsniveau) über Meer: 125 m je Grad Taupunktdifferenz. */
export function cloudBaseMsl(tempC, dewC, groundAlt) {
  if (!isNum(tempC) || !isNum(dewC) || !isNum(groundAlt)) return null;
  return Math.round(groundAlt + Math.max(0, 125 * (tempC - dewC)));
}
/**
 * Luft auf Höhe z (m ü. M.) aus den Druckflächen: Temperatur, relative Feuchte und Taupunkt, linear zwischen zwei Flächen.
 * Nur innerhalb der Flächen (keine Verlängerung nach unten oder oben). -> { t, rh, td } oder null.
 */
export function airAt(levels, z) {
  if (!isNum(z) || !Array.isArray(levels)) return null;
  const L = levels.filter(l => isNum(l.z) && isNum(l.temp) && isNum(l.rh)).sort((a, b) => a.z - b.z);
  for (let k = 0; k < L.length - 1; k++) {
    const a = L[k], b = L[k + 1];
    if (a.z <= z && z <= b.z) {
      const f = b.z === a.z ? 0 : (z - a.z) / (b.z - a.z);
      const t = a.temp + f * (b.temp - a.temp), rh = Math.max(1, Math.min(100, a.rh + f * (b.rh - a.rh)));
      const g = Math.log(rh / 100) + 17.62 * t / (243.12 + t);
      return { t: Math.round(t * 10) / 10, rh: Math.round(rh), td: Math.round(10 * 243.12 * g / (17.62 - g)) / 10 };
    }
  }
  return null;
}
/** Ab dieser Feuchte auf Starthöhe steckt der Start in der Wolke (Modelle erreichen in Wolken selten ganz 100 %). */
export const RH_IN_CLOUD = 95;
/** Darunter ist die Luft am Start sicher trocken: tiefe Wolken liegen dann unter (Nebelmeer) oder über dem Start.
 *  Gegenprobe Saison 2026 mit 14 Bergstationen (tools/wolke-check.js): Modelle unterschätzen die Feuchte in Wolken
 *  oft stark (Pilatus 7.11. den ganzen Tag in der Wolke bei 78-89 %), deshalb erst unter 50 % entwarnen. */
export const RH_DRY = 50;
/**
 * Winter-Inversion (Rückblick Dezember 2026: häufigster Grund für «zu streng» in allen Regionen, z. B. Ost 48 von 94):
 * Feuchte Talluft oder Hochnebel unter dem Start ergeben aus dem Taupunkt am Boden eine Basis «am Start», obwohl die Luft
 * auf Starthöhe klar ungesättigt ist. Liegt die Feuchte auf Starthöhe unter diesem Wert, gilt dann frühestens das
 * Kondensationsniveau der Startluft. Nur wo die Bodenbasis sonst ein K.-o. wäre; gesättigte Startluft bleibt «in der Wolke».
 * AFC_RH_UNTER=0 schaltet die Regel ab (Gegenprobe im Rückblick).
 */
export const RH_UNTER = Number(globalThis.process?.env?.AFC_RH_UNTER ?? 70);
/** Ruhiger Tag für die Inversionsregel: kein Bise-, Föhn- oder Frontsignal, Böen am Start unter 25 km/h. */
const ruhigerTag = w => (!w.bise || w.bise.level === 'ok') && (!w.foehn || w.foehn === 'ok') && (!w.local?.foehn || w.local.foehn === 'ok')
  && (!w.front || w.front.level === 'ok' || w.front === 'ok') && (w.gust ?? 0) < 25 && (w.speed ?? 0) < 15;

/** Deardorff-Konvektionsgeschwindigkeit w* (grobe Schätzung, ~20 % der Strahlung als fühlbarer Wärmestrom). */
export function convectiveVelocity(zi, tempC, shortwave) {
  if (!(zi > 0) || !(shortwave > 0) || !isNum(tempC)) return 0;
  const kin = (0.2 * shortwave) / (1.15 * 1005);
  const w3 = (9.81 / (tempC + 273.15)) * zi * kin;
  return w3 > 0 ? Math.cbrt(w3) : 0;
}
/**
 * Thermikprofil nach der Paketmethode: ein am Startplatz erwärmtes Luftpaket steigt trocken-adiabatisch
 * (9.8 °C/km), bis es nicht mehr wärmer ist als die Umgebung (Temperatur auf den Druckflächen).
 * levels: [{z, temp}] (m ü. M., °C); t2: Temperatur 2 m am Startplatz; groundAlt: Höhe dazu; sun: W/m².
 * -> { top (m ü. M.), inversion (Untergrenze einer Inversion bis 1500 m über Grund oder null), wstar (m/s) } | null
 */
export function thermalProfile(levels, t2, groundAlt, sun) {
  if (!isNum(t2) || !isNum(groundAlt) || !Array.isArray(levels)) return null;
  const env = [{ z: groundAlt, temp: t2 }, ...levels.filter(l => isNum(l.temp) && isNum(l.z) && l.z > groundAlt + 50).sort((a, b) => a.z - b.z)];
  if (env.length < 3) return null;
  const surplus = clamp((sun || 0) / 300, 0, 2);          // Überwärmung des Pakets durch die Sonne, höchstens 2 °C
  const parcel = z => t2 + surplus - 0.0098 * (z - groundAlt);
  let top = env[env.length - 1].z, inversion = null;
  for (let k = 1; k < env.length; k++) {
    const a = env[k - 1], b = env[k];
    if (inversion === null && b.z - groundAlt <= 1500 && (b.temp - a.temp) / (b.z - a.z) > -0.002) inversion = Math.round(a.z);
    const da = parcel(a.z) - a.temp, db = parcel(b.z) - b.temp;
    if (db <= 0) { top = da <= 0 ? a.z : a.z + (b.z - a.z) * da / (da - db); break; }
  }
  if (!(sun > 80)) top = groundAlt;                         // ohne Sonne keine Thermik
  const wstar = convectiveVelocity(top - groundAlt, t2, sun);
  return { top: Math.round(top), inversion, wstar: Math.round(wstar * 10) / 10 };
}

/**
 * Thermikindex 0–100. Mit Thermikprofil (topMargin = Thermikobergrenze über Start, wstar) wird die
 * tatsächliche Arbeitshöhe bewertet; ohne Profil grobe Schätzung aus Sonne und Wolkenbasis.
 */
export function thermalPotential(w) {
  let t = 0;
  const sun = w.sun || 0, cape = w.cape || 0, rain = w.rainRisk || 0;
  if (isNum(w.topMargin)) {
    const m = w.topMargin, ws = w.wstar || 0;
    if (sun > 550) t += 15; else if (sun > 400) t += 12; else if (sun > 250) t += 7; else if (sun > 120) t += 3;
    if (m >= 1500) t += 30; else if (m >= 1000) t += 22; else if (m >= 600) t += 12; else if (m >= 300) t += 4; else t -= 15;
    if (ws >= 2.5) t += 25; else if (ws >= 1.8) t += 18; else if (ws >= 1.2) t += 10; else if (ws >= 0.7) t += 4;
    if (cape > 900) t += 6; else if (cape > 300) t += 4;
    const cb = isNum(w.cloudMargin) ? w.cloudMargin : null;
    if (cb !== null && cb < 150) t -= 18;
  } else {
    if (sun > 550) t += 28; else if (sun > 400) t += 22; else if (sun > 250) t += 14; else if (sun > 120) t += 6;
    if (cape > 1400) t += 18; else if (cape > 900) t += 14; else if (cape > 500) t += 9; else if (cape > 250) t += 4;
    const cb = isNum(w.cloudMargin) ? w.cloudMargin : null; // Basis über Startplatz
    if (cb !== null) { if (cb >= 1400) t += 18; else if (cb >= 900) t += 12; else if (cb >= 400) t += 5; else if (cb < 150) t -= 18; }
  }
  if (rain > 70) t -= 45; else if (rain > 50) t -= 30; else if (rain > 30) t -= 18; else if (rain > 15) t -= 8;
  return clamp(Math.round(t), 0, 100);
}
export function terrainThermalFactor(site, w, ms) {
  const tr = site.terrain || {};
  const sun = solarPosition(ms, site.lat, site.lon);
  const radiation = clamp((w.sun || 0) / 650, 0, 1);
  if (sun.elevationDeg <= 5 || radiation <= 0.05) return { score: 0, sun, detail: null };
  const aspects = site.aspects?.length ? site.aspects : [isNum(tr.terrainAspect) ? tr.terrainAspect : 180];
  let aspect = aspects[0], best = -1;
  for (const a of aspects) { const c = Math.cos((sun.azimuthDeg - a) * Math.PI / 180); if (c > best) { best = c; aspect = a; } }
  const slope = clamp(Number(tr.slopeDeg) || 20, 0, 50);
  const aspectAlign = Math.max(0, best);
  const elevFactor = Math.max(0, Math.sin(sun.elevationDeg * Math.PI / 180));
  const slopeFactor = 0.65 + 0.35 * Math.cos(slope * Math.PI / 180);
  const hm = tr.horizonAngles || {};
  const keys = Object.keys(hm);
  const nearest = keys.length ? keys.reduce((b, k) => (Math.abs(Number(k) - sun.azimuthDeg) < Math.abs(Number(b) - sun.azimuthDeg) ? k : b), keys[0]) : null;
  const horizon = nearest != null ? Number(hm[nearest]) : 0;
  const horizonFactor = sun.elevationDeg > horizon + 8 ? 1 : sun.elevationDeg > horizon ? 0.82 : 0.55;
  const incidence = clamp(0.45 + 0.55 * aspectAlign * elevFactor, 0, 1) * slopeFactor * horizonFactor;
  const rel = Number(tr.relief500m) || 0;
  const complexity = rel > 1200 ? -3 : rel > 700 ? -2 : rel > 250 ? 1 : 0;
  return { score: Math.round(22 * radiation * incidence) + complexity, sun, detail: `Sonne ${Math.round(sun.elevationDeg)}° bei ${Math.round(sun.azimuthDeg)}°, Hangsonne ${Math.round(incidence * 100)} %` };
}
export function terrainLaunchFactor(site) {
  const tr = site.terrain || {};
  const slope = Number(tr.slopeDeg), relief = Number(tr.relief250m ?? tr.relief500m);
  const out = { score: 0, detail: [] };
  if (isNum(slope)) {
    if (slope >= 12 && slope <= 38) out.score += 5;
    else if (slope < 8) { out.score -= 4; out.detail.push('Gelände wenig geneigt'); }
    else if (slope > 45) { out.score -= 5; out.detail.push('sehr steiles Gelände'); }
  }
  if (isNum(relief)) {
    if (relief > 900) { out.score -= 4; out.detail.push('sehr reliefreich'); }
    else if (relief < 100) out.score -= 1;
  }
  return out;
}

/* ---------------------------------------------------------------- Start-Anströmung */
export function startWindQuality(speed, diff) {
  if (!isNum(speed) || !isNum(diff)) return { penalty: 0, hard: null, reason: null, headwind: null, tailwind: null };
  const rad = diff * Math.PI / 180;
  const headwind = Math.max(0, speed * Math.cos(rad)), tailwind = Math.max(0, -speed * Math.cos(rad));
  // Rückenwind: ab spürbarer Stärke K.-o., schwach nur Abzug (Modellrichtung bei wenig Wind unsicher)
  if (tailwind >= 8) return { penalty: 36, hard: 'Rückenwind/Abwind am Start', reason: null, headwind, tailwind };
  // Bei Windstille ist die Richtung unbestimmt und ein Vorwärtsstart möglich: kein Richtungsabzug.
  // Die Windstärke selbst bewertet assessHour je Erfahrungsstufe; hier zählt nur die Richtung.
  let penalty = 0, reason = null;
  if (speed < 5 || diff <= 35) { /* gerade angeströmt oder unbestimmt */ }
  else if (diff > 135) { penalty = 18; reason = 'leichter Rückenwind möglich'; }
  else if (diff > 75) { penalty = speed >= 12 ? 18 : 10; reason = 'Wind kommt seitlich zum Startplatz'; }
  else if (headwind > 24) { penalty = 13; reason = 'kräftige seitliche Anströmung'; }
  else { penalty = 7; reason = 'leicht seitliche Anströmung'; }
  return { penalty, hard: null, reason, headwind, tailwind };
}

/* ---------------------------------------------------------------- Front / Föhn / Gewitter */
export const LVL = { ok: 0, warn: 1, danger: 2 };
export const worseLevel = (a, b) => (LVL[b] > LVL[a] ? b : a);

/**
 * Frontrisiko je Stunde aus der Prognose eines Referenzpunkts.
 * s: { P, T, D800, S800, CAPE, POP, lh, month } (gleich lange Arrays; lh = Ortsstunde, month = Monat 1–12, darf fehlen).
 * Signale: Druckfall/-anstieg in 6 h, Windsprung auf 2000 m, Temperatursturz tagsüber, Schauer mit CAPE.
 * Für K.-o. braucht es mindestens zwei Signale. Wer jetzt startet, ist 1–3 h oben: Maximum der nächsten 3 h.
 */
export const FRONT_WINTER_CAPE = 100;
export function frontRiskSeries(s) {
  const n = (s.P || []).length;
  const F = isNum;
  const base = [];
  for (let i = 0; i < n; i++) {
    let sc = 0, sig = 0;
    const why = [];
    const i0 = Math.max(0, i - 3), i1 = Math.min(n - 1, i + 3);
    if (F(s.P[i0]) && F(s.P[i1])) {
      const dp = s.P[i1] - s.P[i0];
      if (dp <= -3) { sc += 30; sig++; why.push(`Druckfall ${(-dp).toFixed(1)} hPa in 6 h`); }
      else if (dp <= -1.5) { sc += 14; why.push(`Druckfall ${(-dp).toFixed(1)} hPa in 6 h`); }
      else if (dp >= 3) { sc += 30; sig++; why.push(`Druckanstieg ${dp.toFixed(1)} hPa in 6 h (Rückseite einer Front)`); }
    }
    const j0 = Math.max(0, i - 2);
    if (F(s.D800?.[j0]) && F(s.D800?.[i1]) && F(s.S800?.[j0]) && F(s.S800?.[i1])) {
      const sh = windDiff(s.D800[j0], s.D800[i1]), sp = Math.max(s.S800[j0], s.S800[i1]);
      if (sh >= 60 && sp >= 20) { sc += 26; sig++; why.push(`Windsprung ${Math.round(sh)}° auf 2000 m`); }
      else if (sh >= 40 && sp >= 15) sc += 10;
    }
    const hr = s.lh?.[i];
    const i3 = Math.min(n - 1, i + 3);
    // nur bis 13 Uhr (Fenster endet 16 Uhr), damit die normale Abkühlung am Nachmittag nicht als Front zählt
    if (hr >= 9 && hr <= 13 && F(s.T?.[i]) && F(s.T?.[i3]) && s.T[i] - s.T[i3] >= 3) {
      sc += 20; sig++; why.push(`Temperatursturz ${(s.T[i] - s.T[i3]).toFixed(1)} °C in 3 h`);
    }
    if (F(s.POP?.[i1]) && s.POP[i1] >= 60 && F(s.CAPE?.[i1]) && s.CAPE[i1] >= 300) { sc += 14; sig++; why.push('Schauer- und Gewitterpotenzial im Frontbereich'); }
    let level = (sc >= 55 && sig >= 2) ? 'danger' : (sc >= 30 && sig >= 1) ? 'warn' : 'ok';
    // Winter (Dezember bis Februar): Eine Front ohne Gewitterenergie bringt keine Böenwalze wie im Sommer. Sie bleibt
    // eine Warnung (Deckel 62); Wind, Böen, Regen und Schnee werden ohnehin eigens bewertet (Lars, 16.11.2026).
    const mo = s.month?.[i];
    if (level === 'danger' && (mo === 12 || mo === 1 || mo === 2)) {
      let cmax = 0;
      for (let k = i0; k <= i1; k++) if (F(s.CAPE?.[k])) cmax = Math.max(cmax, s.CAPE[k]);
      if (cmax < FRONT_WINTER_CAPE) { level = 'warn'; why.push('Winterfront ohne Gewitterenergie: Wind und Niederschlag zählen einzeln'); }
    }
    base.push({ level, score: sc, why });
  }
  return base.map((b, i) => {
    let w = b;
    for (let k = i + 1; k <= Math.min(n - 1, i + 3); k++) if (LVL[base[k].level] > LVL[w.level]) w = base[k];
    return w;
  });
}

/** Föhn aus dem Höhenwind (Südkomponente). 3000 m entscheidet, 2000 m kann nur warnen. */
export function foehnFromAloft(up800, up700) {
  let level = 'ok';
  if (up700 && isNum(up700.speed)) {
    const south = Math.cos((up700.dir - 180) * Math.PI / 180);
    if (south > 0.7 && up700.speed > 40) level = 'danger';
    else if (south > 0.5 && up700.speed > 25) level = 'warn';
  }
  if (level === 'ok' && up800 && isNum(up800.speed)) {
    const south = Math.cos((up800.dir - 180) * Math.PI / 180);
    if (south > 0.6 && up800.speed >= 30) level = 'warn';
  }
  return level;
}

/**
 * Föhn aus dem Druckunterschied Lugano minus Zürich-Kloten (hPa, Meereshöhe). Klassische Föhnregel:
 * ab etwa 4 hPa Südföhn im Haslital und Lauterbrunnental möglich, ab 8 hPa kräftig.
 * Die Wettermodelle treffen den Druck besser als den Wind am Alpenkamm (Rückblick-Test Frühling 2026).
 */
export function foehnFromGradient(dp, warn = 4, danger = 8) {
  if (!isNum(dp)) return 'ok';
  return dp >= danger ? 'danger' : dp >= warn ? 'warn' : 'ok';
}
const FLEVEL = { ok: 0, warn: 1, danger: 2 };
export const worstLevel = (...l) => l.reduce((a, b) => (FLEVEL[b] > FLEVEL[a] ? b : a), 'ok');

export const stormLevel = (cape, pop) => ((cape > 800 || pop > 70) ? 'danger' : (cape > 300 || pop > 40) ? 'warn' : 'ok');
export const upperWindLevel = (kmh, rising) => (kmh >= 60 ? 'danger' : (kmh >= 40 || rising) ? 'warn' : 'ok');

/**
 * Regionales Urteil je Stunde (Lage-Tab, Tagesprozent). K.-o.-Faktoren entscheiden allein,
 * alles andere sind gewichtete Abzüge.
 */
/**
 * Bise (Nordostwind über dem Mittelland, kanalisiert über Thuner- und Brienzersee und den Brünig).
 * Prognose: Druck Zürich minus Genf (bdp) und Wind auf 800 hPa aus Nordost; Messung: Bise-Signal (0–100).
 * Ergebnis { level, why[] }. Lars am 1.11.2026: Bise in Interlaken, Fliegen «eigentlich nicht möglich».
 */
export function biseLevel(bdp, u800, localScore = 0, warnAt = 2, oberland = false, zone = null) {
  const why = [];
  let lvl = 'ok', strong = false;
  const up = (l, t, weak = false) => { if (FLEVEL[l] > FLEVEL[lvl]) lvl = l; if (!weak) strong = true; why.push(t); };
  if (isNum(bdp) && bdp >= 4) up('danger', `Bisedruck Zürich–Genf +${bdp.toFixed(1)} hPa (stark)`);
  // Rückblick März–Mai 2026: ab 2 hPa Prognose war an 8 von 15 Tagen Bise gemessen (darunter 1 von 77).
  // Unter 3 hPa aber nur an 3 von 9 Tagen, und am 30.10. und 4.11.2026 blieb es in Brienz und Interlaken ruhig:
  // schwache Bise zählt darum nur voll, wenn Brienz, Meiringen oder Interlaken sie auch messen (Lars, 5.11.2026).
  else if (isNum(bdp) && bdp >= warnAt) up('warn', `Bisedruck Zürich–Genf +${bdp.toFixed(1)} hPa${warnAt < 2 ? ' (Warngrenze gelernt: ' + warnAt + ' hPa)' : ''}`, bdp < (zone?.biseVoll ?? 3));
  const ne = u800 && isNum(u800.speed) && isNum(u800.dir) && windDiff(u800.dir, 45) <= 50;
  if (ne && u800.speed >= 40 && isNum(bdp) && bdp >= 2) up('danger', `Nordostwind auf 2000 m ${Math.round(u800.speed)} km/h`);
  else if (ne && u800.speed >= 28) up('warn', `Nordostwind auf 2000 m ${Math.round(u800.speed)} km/h`);
  if (localScore >= 70) up('danger', zone ? 'Starke Bise gemessen' : 'Bise gemessen: starke Böen im Vorland und im Bödeli');
  // Ohne Bise in Brienz, Meiringen oder Interlaken kommt ein mittleres Signal nur aus Druck und Bern: schwach
  else if (localScore >= 40) up('warn', zone ? (oberland ? 'Bise in der Region gemessen' : 'Bisedruck gemessen') : oberland ? 'Bise gemessen, auch im Oberland' : 'Bise im Vorland gemessen', !oberland);
  if (oberland && lvl !== 'ok') strong = true;
  const weak = lvl === 'warn' && !strong;
  if (weak) why.push(zone ? 'Schwach: in der Region (noch) nicht gemessen' : 'Schwach: in Brienz, Meiringen und Interlaken (noch) nicht gemessen');
  return { level: lvl, why, weak };
}

export function regionVerdict(h) {
  const factors = {
    front: h.front?.level || 'ok',
    storm: stormLevel(h.cape || 0, h.pop || 0),
    foehn: h.foehn || 'ok',
    bise: h.bise || 'ok',
    upper: upperWindLevel(h.up800?.speed || 0, !!h.rising)
  };
  if (h.valleyLevel) factors.valley = h.valleyLevel;
  const KO = ['front', 'storm', 'foehn'];
  const PEN = { front: { warn: 30, danger: 100 }, storm: { warn: 25, danger: 100 }, foehn: { warn: 25, danger: 100 }, bise: { weak: 8, warn: 20, danger: 45 }, valley: { warn: 15, danger: 35 }, upper: { warn: 8, danger: 20 } };
  let score = 100, worst = null, worstPen = 0, ko = false;
  for (const [k, v] of Object.entries(factors)) {
    const pen = PEN[k]?.[v] || 0;
    if (KO.includes(k) && v === 'danger') ko = true;
    score -= pen;
    if (pen > worstPen) { worstPen = pen; worst = k; }
  }
  score = ko ? 0 : Math.max(0, score);
  return { score, status: (ko || score < 40) ? 'danger' : score < 75 ? 'warn' : 'ok', worst, factors };
}

/* ---------------------------------------------------------------- Bewertung einer Stunde */
/**
 * site: { alt, aspects, terrain, lat, lon, blocked }
 * w:    { ms, speed, gust, dir, speed10, cloudBase, cloudCover, pop, precip, cape, sun, valley:{speed,gust},
 *         front, foehn, local, trend, shear:{shear500,turn1000}, spread, nowBias }
 * lv:   LEVELS[...]
 */
/**
 * Bewertung einer Stunde. Mit persönlichem Profil (lib/personal.js) gilt zusätzlich: «Startbereit» (80+) nur, wenn die
 * Stunde auch für die eigene Stufe startbereit ist. Persönliches hebt höchstens bis 79 («Prüfen»). Grund: Im
 * Rückblick-Test (Frühling/Herbst 2026, lockerstes erlaubtes Profil) wurden sonst Stunden «Startbereit», an denen
 * die Prognose den Wind stark unterschätzte (12.05. Grindelwald, 16.11. Frutigen: gemessen 23/47 und 26/55 km/h).
 */
export function assessHour(site, w, lv = LEVELS.normal) {
  const a = assessHourCore(site, w, lv);
  if (!lv?.personal) return a;
  const base = LEVELS[lv.base] || LEVELS.normal;
  const b = assessHourCore(site, w, base);
  // Score der eigenen Stufe: das Startfenster (plan.js daySummary) prüft dieselbe Regel für das ganze Fenster
  a.baseScore = b.score; a.baseCap = b.cap;
  if (a.score < 80 || b.score >= 80) return a;
  const score = 79;
  a.reasons.push(`Für dich: höher als für «${base.label || base.id}» (${b.score}), «Gut» aber nur, wenn es auch für deine Stufe «Gut» ist: Prognosen unterschätzen Wind manchmal`);
  return { ...a, score, status: a.hard.length ? 'danger' : 'warn', decision: decisionFor(score), personalCap: b.score };
}

function assessHourCore(site, w, lv = LEVELS.normal) {
  if (site.blocked) {
    return { score: 0, cap: 0, status: 'danger', hard: [KO_PREFIX + 'Startplatz nicht für Gleitschirme freigegeben'], reasons: [], thermal: 0, decision: decisionFor(0) };
  }
  const reasons = [], hard = [];
  let s = 100, cap = 100;
  const speed = isNum(w.speed) ? w.speed : 0;
  const gust = isNum(w.gust) ? w.gust : speed;
  const rain = Math.max(isNum(w.pop) ? w.pop : 0, w.precip >= 1 ? 80 : w.precip >= 0.3 ? 55 : w.precip >= 0.1 ? 30 : 0);
  const cape = isNum(w.cape) ? w.cape : 0;
  const alt = isNum(site.alt) ? site.alt : null;

  // Wind und Böen am Startplatz (persönliche Grenzen: lib/personal.js, Begründung «Für dich: …» unten)
  const P = lv.personal || null, PB = P?.base || null;
  if (speed > lv.windHard) { s -= 42; hard.push(PB && speed <= PB.windHard ? `Wind am Startplatz über deiner persönlichen Grenze (${lv.windHard} km/h)` : 'Wind am Startplatz sehr stark'); }
  else if (speed > lv.windStrong) { s -= 28; reasons.push('kräftiger Wind am Startplatz'); }
  else if (speed > lv.windSoft) { s -= 15; reasons.push('stärkerer Wind'); }
  else if (speed < 5) { s -= 3; reasons.push('kaum Wind: Vorwärtsstart, auf Ablösungen achten'); }
  const gustEx = Math.max(0, gust - speed);
  if (gust >= lv.gustHard) { s -= 35; hard.push(PB && gust < PB.gustHard ? `Böen über deiner persönlichen Grenze (${lv.gustHard} km/h)` : 'starke Böen'); }
  else if (gustEx >= lv.gustExStrong) { s -= 20; reasons.push('deutliche Böen'); }
  else if (gustEx >= lv.gustExSoft) { s -= 9; reasons.push('Böigkeit'); }
  if (P) reasons.push(...personalWindNotes(speed, gust, lv));
  // Fehlende Wind- oder Böendaten zählen nicht als Windstille: höchstens 79 (Lars, 23.12.2026)
  if (!isNum(w.speed)) { cap = Math.min(cap, 79); reasons.push('Keine Winddaten am Startplatz: Wind vor Ort prüfen'); }
  else if (!isNum(w.gust)) { cap = Math.min(cap, 79); reasons.push('Keine Böendaten am Startplatz: Böen vor Ort prüfen'); }

  // Anströmung
  let wd = null, headwind = null, tailwind = null;
  if (site.aspects?.length && isNum(w.dir)) {
    wd = Math.min(...site.aspects.map(x => windDiff(w.dir, x)));
    const q = startWindQuality(speed, wd);
    s -= q.penalty; if (q.hard) hard.push(q.hard); if (q.reason) reasons.push(q.reason);
    headwind = q.headwind; tailwind = q.tailwind;
  }

  // Wolkenbasis über dem Startplatz (nur relevant, wenn sich überhaupt Wolken bilden)
  // Die Basis aus der Bodenfeuchte (Taupunkt in 2 m) taugt bei Inversionen nicht: feuchte Talluft oder ein
  // Nebelmeer unter dem Start ergäben eine Basis «am Start». Mit der Feuchte auf Starthöhe (Druckflächen) gilt:
  // gesättigt = Start in der Wolke, auch bei hoher Bodenbasis; sehr trocken = frühestens am Kondensationsniveau
  // der Startluft. Dazwischen gilt die Bodenbasis wie bisher (sicherer, die Gegenprobe zeigt es).
  let cloudMargin = null;
  const air = w.launchAir && isNum(w.launchAir.rh) ? w.launchAir : null;
  let base = w.cloudBase;
  // Sehr trockene Startluft: die Bodenbasis ist nicht glaubwürdig, die Wolke liegt frühestens am Kondensationsniveau
  if (air && air.rh < RH_DRY && isNum(base) && alt !== null) base = Math.max(base, alt + Math.max(0, 125 * (air.t - air.td)));
  // nur an ruhigen Inversionstagen: mit Bise, Föhn, Front oder kräftigen Böen kann die Wolke trotzdem am Start hängen (Stau),
  // und der Rückblick zeigte genau an solchen Tagen Starkwind oben, den die Prognose unterschätzte
  else if (air && air.rh < RH_UNTER && isNum(base) && alt !== null && base - alt < 200 && ruhigerTag(w)) base = Math.max(base, alt + Math.max(0, 125 * (air.t - air.td)));
  if (alt !== null && isNum(base)) {
    cloudMargin = Math.round(base - alt);
    // Nur tiefe Wolken können den Start einhüllen; hohe Schleierbewölkung (Cirren) zählt hier nicht
    const cover = isNum(w.cloudCoverLow) ? w.cloudCoverLow : (w.cloudCover || 0) * 0.7;
    if (air && air.rh >= RH_IN_CLOUD && cover >= 30) { cloudMargin = Math.min(cloudMargin, 0); s -= 38; hard.push('Wolke am Startplatz, Basis zu nah'); }
    else if (cover >= 30) {
      if (cloudMargin < 200) { s -= 38; hard.push('Wolke am Startplatz, Basis zu nah'); }
      else if (cloudMargin < 400) { s -= 20; reasons.push('geringe Reserve zur Wolkenbasis'); }
      else if (cloudMargin < 700) { s -= 8; reasons.push('begrenzte Wolkenbasisreserve'); }
    } else if (cover >= 10 && cloudMargin < 200) { s -= 8; reasons.push('Wolkenbildung am Startplatz möglich'); }
  }

  // Nebel gemessen (lib/fog.js): Start oder Landeplatz in der Schicht, oder durch die Decke hinunter
  const fg = w.fog;
  if (fg) {
    const where = fg.src ? ` (gemessen: ${fg.src})` : '';
    if (fg.kind === 'under') { s -= 6; reasons.push(`Hochnebel ab ca. ${fg.base} m gemessen: unter der Decke bleiben, wenig Thermik`); }
    else if (fg.state === 'measured') {
      s -= 40;
      hard.push(fg.kind === 'launch' ? `Startplatz im Nebel${where}` : fg.kind === 'land' ? `Landeplatz im Nebel${fg.land ? ' (' + fg.land + ')' : ''}${where}` : `Nebeldecke zwischen Start und Landeplatz, ca. ${fg.base} bis ${fg.top} m${where}`);
    } else {
      s -= 15; cap = Math.min(cap, 70);
      reasons.push(fg.seen
        ? `Nebel bis ca. ${fg.top} m gemessen, die Prognose hält ihn noch länger: ob er sich bis dann auflöst, ist unsicher. Webcam prüfen`
        : `Am Morgen Nebel bis ca. ${fg.top} m gemessen, die Prognose sieht ihn nicht: ob er sich bis dann auflöst, ist unsicher. Webcam prüfen`);
    }
  }

  // Niederschlag und Konvektion
  if (rain >= 70) { s -= 42; hard.push('hohe Niederschlagswahrscheinlichkeit'); }
  else if (rain >= 45) { s -= 25; reasons.push('erhöhtes Regenrisiko'); }
  else if (rain >= 25) { s -= 9; reasons.push('Regen möglich'); }
  if (cape >= 1200) { s -= 28; hard.push('hohes Gewitterpotenzial (Konvektion)'); }
  else if (cape >= 800) { s -= 14; reasons.push('erhöhte Konvektion'); }
  else if (cape >= 500) { s -= 6; reasons.push('spürbare Konvektion'); }
  // Schauer im Tagesverlauf: Ein Flug dauert, die Landung muss vor dem Schauer sicher sein
  const later = w.later || {};
  const laterRain = isNum(later.precip) ? later.precip : 0, laterCape = isNum(later.cape) ? later.cape : 0;
  if (rain < 45 && (laterRain >= 1 || laterCape >= 1200)) { s -= 22; reasons.push(`Schauer/Gewitter ab ca. ${later.hour ?? 'später'} Uhr möglich: früh landen`); }
  else if (rain < 45 && (laterRain >= 0.3 || laterCape >= 800)) { s -= 12; reasons.push(`Schauerneigung im Tagesverlauf (ab ca. ${later.hour ?? 'später'} Uhr): Entwicklung beobachten`); }

  // Landeplatz
  if (w.valley && isNum(w.valley.speed)) {
    const v = Math.max(w.valley.speed, 0.75 * (w.valley.gust || 0));
    if (v >= 35) { s -= 32; reasons.push('starker Landewind'); }
    else if (v >= 28) { s -= 18; reasons.push('kräftiger Landewind'); }
    else if (v >= 22) { s -= 8; reasons.push('Landewind beachten'); }
    const L = w.valley.learned;
    if (L) reasons.push(`Talwind an der Landung ${L.dw > 0 || L.dg > 0 ? 'stärker' : 'schwächer'} gerechnet: ${L.name} mass zuletzt ${L.dw > 0 || L.dg > 0 ? 'mehr' : 'weniger'} als prognostiziert`);
  }

  // Tal mit regelmässig starkem Talwind (lib/talwind.js, nur Zonen ausserhalb des Berner Oberlands): nur vorsichtiger
  if (w.talwind) {
    const T = w.talwind;
    if (T.stark) { s -= 10; cap = Math.min(cap, 74); reasons.push(`Um diese Zeit oft starker Talwind: ${T.name} misst dann an ${T.p} von 100 Tagen Böen ab 37 km/h`); }
    else { cap = Math.min(cap, 79); reasons.push(`Tal mit oft starkem Talwind${T.ab ? ` ab ca. ${T.ab} Uhr` : ''} (${T.name}, Messungen 2020 bis 2025): früh landen`); }
  }

  // Berg mit oft starkem Nachmittagswind nach ruhigem Morgen (lib/talwind.js Passwind, nur Zonen): nur vorsichtiger
  if (w.passwind) {
    const P = w.passwind;
    cap = Math.min(cap, 79);
    reasons.push(`Am Berg am Nachmittag oft stark${P.ab ? ` ab ca. ${P.ab} Uhr` : ''}: ${P.name} misst nach ruhigem Morgen an ${P.tag} von 100 Tagen Böen ab 40 km/h`);
  }

  // Front: K.-o. bei klarem Signal, sonst Warnung mit Deckel
  const fr = w.front;
  if (fr?.level === 'danger') { s -= 40; hard.push('Kaltfront/Frontdurchgang erwartet (' + (fr.why?.[0] || 'Drucktendenz') + ')'); }
  else if (fr?.level === 'warn') { s -= 14; cap = Math.min(cap, 62); reasons.push('Frontnähe: ' + (fr.why?.[0] || 'Drucktendenz auffällig')); }

  // Höhenwind: bewusst nur leichter Abzug
  if (isNum(w.up800)) { if (w.up800 >= 50) { s -= 8; reasons.push('kräftiger Höhenwind (2000 m)'); } else if (w.up800 >= 40) { s -= 4; reasons.push('Höhenwind spürbar'); } }
  if (isNum(w.up700)) { if (w.up700 >= 75) { s -= 6; reasons.push('starker Höhenwind (3000 m)'); } else if (w.up700 >= 60) s -= 3; }

  // Windscherung über dem Startplatz (Turbulenz-/Rotorindikator, modellbasiert)
  const sh = w.shear;
  if (sh) {
    const k = lv.shearScale || 1;
    if (isNum(sh.shear500)) {
      if (sh.shear500 >= 30 * k) { s -= 12; reasons.push('starke Windscherung über dem Startplatz'); }
      else if (sh.shear500 >= 20 * k) { s -= 6; reasons.push('Windscherung über dem Startplatz'); }
    }
    if (isNum(sh.turn1000) && sh.turn1000 >= 90 && speed >= 15) { s -= 8; reasons.push('Wind dreht stark mit der Höhe (Lee-/Rotorgefahr)'); }
  }

  // Föhn (Modell) und regionale Messungen
  const nordF = w.foehnArt === 'Nordföhn', dpF = isNum(w.foehnDp) ? (nordF ? -w.foehnDp : w.foehnDp) : null;
  const dpTxt = isNum(dpF) && dpF >= (w.zone ? 2 : 4) ? ` (Druck ${nordF ? 'Zürich–Lugano' : 'Lugano–Zürich'} +${dpF.toFixed(1)} hPa)` : '', foehnW = nordF ? 'Nordföhn' : 'Föhn';
  // Föhn nur am Kamm, im Bödeli ruhig (lib/regional.js foehnCrestOnly): tiefe, geschützte Plätze über dem Bödeli sind dann
  // kein K.-o., sondern höchstens «Abwarten» (69) mit klarem Hinweis. Nur mit frischer Messung (also heute), nie ab 8 hPa.
  // Lars hat das am 16.11.2026 so entschieden (vorsichtige Variante); sobald eine Talstation Föhn misst, gilt wieder K.-o.
  const shelter = !!(w.foehnShelter && w.local?.foehnCrestOnly && !(isNum(w.foehnDp) && w.foehnDp >= 8) && (w.foehn === 'danger' || w.local.foehn === 'danger'));
  if (shelter) {
    s -= 20; cap = Math.min(cap, 69);
    reasons.push('Föhn in der Höhe' + dpTxt + ', im Bödeli noch ruhig (Interlaken, Brienz, Meiringen gemessen): nur tief und nah am Hang bleiben, nicht aufdrehen. Bricht der Föhn durch, sofort landen');
  }
  else if (w.foehn === 'danger') { s -= 28; hard.push(foehnW + '-Durchbruch möglich' + dpTxt); }
  else if (w.foehn === 'warn') { s -= 12; cap = Math.min(cap, 74); reasons.push((nordF ? 'Nordföhnsignal' : 'Föhnsignal') + ' möglich' + dpTxt); }
  else if (w.foehnLater) { s -= 6; cap = Math.min(cap, 79); reasons.push(`${w.foehnLater.art || 'Föhn'} ab ca. ${w.foehnLater.hour} Uhr möglich: vorher landen`); }
  else if (w.foehnVorher) { s -= 6; cap = Math.min(cap, 79); reasons.push(`${w.foehnVorher.art || 'Föhn'}signal bis ${w.foehnVorher.hour} Uhr: kann in der Höhe noch wehen, vor dem Start prüfen`); }
  if (w.local && !shelter) {
    if (w.local.foehn === 'danger') { s -= 24; hard.push('regionales Föhnsignal (Messwerte)'); }
    // Föhnlage: höchstens «Vorsicht», auch wenn das Modell im Tal ruhigen Wind rechnet (Rückblick-Test Frühling 2026)
    else if (w.local.foehn === 'warn') { s -= 10; cap = Math.min(cap, 74); reasons.push('Föhn am Alpenkamm gemessen: kann am Nachmittag ins Tal durchbrechen'); }
    if (w.local.talwindScore >= 55) reasons.push('Talwind Richtung Oberland verstärkt sich');
  }
  if (w.trend?.foehn > 12) { s -= 8; reasons.push('Föhntrend nimmt zu'); }

  // Bise: Plätze am Nordrand der Alpen (Thuner-/Brienzersee, Haslital) voll, tiefere Täler halb.
  // Hänge, die von Nordost abgewandt sind, liegen im Lee: Rotoren und harte Böen, auch wenn der Startwind ruhig wirkt.
  if (w.bise && w.bise.level !== 'ok' && site.aspects?.length) {
    const lee = Math.min(...site.aspects.map(x => windDiff(45, x))) > 90;
    const full = w.biseExposure === 'full', danger = w.bise.level === 'danger';
    const why = w.bise.why?.[0] ? ` (${w.bise.why[0]})` : '';
    // Schwache Bise (unter 3 hPa, im Oberland nicht gemessen): kleiner Abzug, Deckel 79 statt 74. Kein «Start» ohne
    // Messung: am 28./29.5.2026 war es am Morgen überall ruhig, die Bise kam erst am Nachmittag (Rückblick-Test 5.11.2026).
    if (w.bise.weak) {
      if (full && lee) { s -= 8; cap = Math.min(cap, 77); reasons.push(`Schwache Bise möglich: Startplatz im Lee, Wind in ${w.zone?.orte || 'Brienz und Interlaken'} prüfen` + why); }
      else if (full) { s -= 4; cap = Math.min(cap, 79); reasons.push(`Schwache Bise möglich: Wind in ${w.zone?.orte || 'Brienz und Interlaken'} prüfen` + why); }
      else reasons.push('Schwache Bise in der Region' + why);
    }
    else if (danger && full && lee) { s -= 30; hard.push('Bise: Startplatz im Lee, Rotoren und harte Böen, Landeplatz mit starkem Ostwind' + why); }
    else if (danger && full) { s -= 15; cap = Math.min(cap, 70); reasons.push('Starke Bise von Nordost: böig, Landeplatz mit starkem Wind' + why); }
    else if ((danger && lee) || (full && lee)) { s -= 14; cap = Math.min(cap, 74); reasons.push('Bise: Startplatz im Lee, Turbulenz möglich' + why); }
    // Rückblick 22.4. und 28./29.5.2026: Bise gemessen, AFC sagte trotzdem «Start» an Nordost-Hängen am Nordrand
    else if (full) { s -= 8; cap = Math.min(cap, 74); reasons.push('Bise von Nordost: böig, nur mit Vorsicht' + why); }
    else reasons.push('Bise in der Region' + why);
  }

  // Messung weicht von der Prognose ab (Nowcasting)
  if (w.mtnGust) {
    const g = w.mtnGust, a = Math.abs(Math.round(g.add));
    reasons.push(g.why !== 'learned' ? `${g.name} misst mehr Wind als prognostiziert: Böen um ${a} km/h angehoben`
      : g.add > 0 ? `Böen um ${a} km/h angehoben: ${g.name} mass in den letzten ${g.days} Tagen${g.when ? ' ' + g.when : ''} meist mehr als prognostiziert`
      : `Böen um ${a} km/h gesenkt: ${g.name} mass in den letzten ${g.days} Tagen${g.when ? ' ' + g.when : ''} meist weniger als prognostiziert`);
  }
  if (isNum(w.nowBias) && Math.abs(w.nowBias) >= 6) reasons.push(`Messung liegt ${w.nowBias > 0 ? 'über' : 'unter'} der Prognose (${w.nowBias > 0 ? '+' : ''}${Math.round(w.nowBias)} km/h), korrigiert`);

  // Unsicherheit: mit Wettervarianten (Ensemble) offen sagen, in wie vielen davon es kritisch wird.
  // Sind sich die Varianten einig, zählt die Uneinigkeit von ICON und ECMWF nicht mehr (ECMWF ist dann der Ausreisser).
  const E = w.ens;
  if (E && E.n >= 8) {
    const of = p => `${Math.round(p * E.n)} von ${E.n}`;
    let pen = 0;
    if (gust < lv.gustHard && E.pHard >= 0.25) { pen += E.pHard >= 0.5 ? 14 : 8; cap = Math.min(cap, E.pHard >= 0.5 ? 74 : 79); reasons.push(`starke Böen in ${of(E.pHard)} Wettervarianten`); }
    else if (speed <= lv.windStrong && E.pStrong >= 0.3) { pen += 6; reasons.push(`kräftiger Wind in ${of(E.pStrong)} Wettervarianten`); }
    if (rain < 45 && E.pRain >= 0.4) { pen += 6; reasons.push(`Regen in ${of(E.pRain)} Wettervarianten`); }
    if (cape < 800 && E.pCape >= 0.3) { pen += 6; reasons.push(`Gewitterpotenzial in ${of(E.pCape)} Wettervarianten`); }
    if ((w.foehn || 'ok') === 'ok' && (!w.local?.foehn || w.local.foehn === 'ok') && E.pFoehn >= 0.3) { pen += 8; cap = Math.min(cap, 79); reasons.push(`Föhn in ${of(E.pFoehn)} Wettervarianten`); }
    if ((!w.bise || w.bise.level === 'ok') && !w.biseLater && w.biseExposure === 'full' && E.pBise >= 0.3) { pen += 6; cap = Math.min(cap, 79); reasons.push(`Bise in ${of(E.pBise)} Wettervarianten`); }
    s -= pen;
    if (!pen && isNum(w.spread) && w.spread >= 10 && E.pHard > 0.1) { s -= 3; reasons.push('Wettermodelle uneinig'); }
  } else if (isNum(w.spread)) {
    if (w.spread >= 10) { s -= 5; reasons.push('Wettermodelle uneinig'); }
    else if (w.spread >= 7) s -= 2;
  }
  // Bise erst später (Varianten bis dann ruhig): kleiner Abzug, Landung vor der Bise einplanen
  if (w.biseLater && site.aspects?.length) {
    const L = w.biseLater;
    s -= 3;
    reasons.push(`${L.weak ? 'Schwache Bise' : 'Bise'} erst ab ca. ${L.hour} Uhr erwartet${isNum(L.p) && L.n ? ` (dann in ${Math.round(L.p * L.n)} von ${L.n} Wettervarianten)` : ''}, bis dann fast alle Varianten ruhig: vorher landen`);
  }

  // Thermik, Hangbesonnung, Gelände (leichter Bonus/Abzug)
  const tp = w.thermik;
  let topMargin = null, thermalTop = null;
  if (tp && alt !== null) {
    // Erreicht die Thermik das Kondensationsniveau, bilden sich Quellwolken: dort ist Schluss
    thermalTop = isNum(base) ? Math.min(tp.top, base) : tp.top;
    // Gelernt aus den eigenen IGC-Flügen im Gebiet (lib/learn.js), nur wenn überhaupt Thermik prognostiziert ist
    const tl = w.thermLearn;
    if (tl?.add && thermalTop > alt + 100) {
      thermalTop += tl.add;
      reasons.push(`Thermik-Obergrenze ${tl.add > 0 ? '+' : ''}${tl.add} m: deine ${tl.n} Flüge hier gingen im Mittel ${Math.abs(tl.median)} m ${tl.median > 0 ? 'höher' : 'weniger hoch'} als prognostiziert`);
    }
    topMargin = Math.round(thermalTop - alt);
  }
  // Steigen aus den IGC-Flügen im Gebiet gelernt (Faktor auf w*)
  const cf = w.thermLearn?.climb?.factor;
  let wstar = tp?.wstar;
  if (isNum(wstar) && isNum(cf) && cf !== 1 && wstar > 0.3) {
    wstar = Math.round(wstar * cf * 10) / 10;
    reasons.push(`Steigen ${cf > 1 ? 'stärker' : 'schwächer'} gerechnet (×${cf.toFixed(2)}): ${w.thermLearn.climb.n} Flüge hier stiegen im Mittel ${cf > 1 ? 'besser' : 'schwächer'} als prognostiziert`);
  }
  // Für dich: kräftigere Thermik als bei deinen eigenen Flügen (IGC, lib/personal.js)
  if (P?.climb && isNum(wstar) && wstar >= Math.max(2, P.climb.exp + 1)) {
    s -= 5;
    reasons.push(`Für dich: Steigen um ${wstar.toFixed(1)} m/s erwartet, kräftiger als bei deinen Flügen (bis ${P.climb.exp.toFixed(1)} m/s in ${P.climb.n} Flügen mit Thermik): aktiv fliegen, eher früh oder spät`);
  }
  const therm = thermalPotential({ sun: w.sun, cape, cloudMargin, rainRisk: rain, topMargin, wstar });
  const sunTerrain = terrainThermalFactor(site, w, w.ms);
  const launch = terrainLaunchFactor(site);
  const thermal = clamp(Math.round(therm + sunTerrain.score), 0, 100);
  s += launch.score;
  if (thermal >= 72) reasons.push('Thermik und Hangbesonnung günstig');
  else if (thermal < 30 && (w.sun || 0) > 50) reasons.push(isNum(topMargin) && topMargin < 300 ? 'kaum Thermik über dem Start (stabile Luft/Inversion)' : 'schwaches Thermiksignal');
  // Flugwert: Ein sicherer Start allein ist noch kein guter Flugtag. Ohne Thermik und ohne Soaringwind
  // bleibt es beim Abgleiter, deshalb begrenzt der Flugwert den Score (85+ braucht gute Thermik oder Soaring).
  const soar = isNum(wd) && wd <= 45 && isNum(headwind) ? (headwind >= 25 ? 55 : headwind >= 15 ? 65 : headwind >= 10 ? 45 : 0) : 0;
  // Ruhige Luft ohne Thermik ist auch ein Flugtag: ein schöner, ruhiger Abgleiter (vor allem im Winter).
  // Höchstens «Prüfen» (76): mit 82 wurden im Rückblick-Test ruhige Abend- und Morgenstunden an Sturm- und
  // Regentagen «Startbereit» (Frühling/Herbst 2026: 13 gefährliche Fälle statt 0).
  const calm0 = isNum(w.speed) && isNum(w.gust) ? (w.gust <= 15 && w.speed <= 12 ? 40 : w.gust <= 20 && w.speed <= 15 ? 25 : 0) : 0;
  // Nur an ruhigen Wetterlagen: kein Föhn-, Bise- oder Frontsignal, keine Schauer später am Tag. Sonst bleibt der
  // bisherige Deckel (vorsichtig, weil ein ruhiger Morgen vor Bise oder Front im Winter gut aussieht).
  const quietDay = (!w.bise || w.bise.level === 'ok') && !w.biseLater && (w.foehn || 'ok') === 'ok'
    && (!w.local?.foehn || w.local.foehn === 'ok') && (!fr || fr.level === 'ok' || !fr.level) && !(w.trend?.foehn > 12)
    && laterRain < 0.3 && laterCape < 800;
  // Flugstil (lib/personal.js): Abgleiter-Piloten zählt ruhige Luft mehr, Thermik-Piloten weniger, Soaring-Piloten
  // der Hangwind mehr. Mehr nur an ruhigen Wetterlagen und nie bis «Startbereit» (höchstens 79), weniger immer.
  const pc = P?.pref?.calm || 0, ps = P?.pref?.soar || 0;
  const calm = calm0 > 0 && pc && (pc < 0 || quietDay) ? Math.max(0, Math.round(calm0 + pc * calm0 / 40)) : calm0;
  const soarP = soar > 0 && ps > 0 && quietDay ? soar + ps : soar;
  const calmGlide = calm > Math.max(thermal, soarP);
  const flightValue = Math.max(thermal, soarP, calm);
  let ceiling = Math.round(60 + 0.4 * flightValue);
  // Sicherheit: Der Flugstil darf eine Stunde nie in «Startbereit» heben. Im Rückblick-Test (Frühling/Herbst 2026,
  // lockerstes erlaubtes Profil) machte ein Deckel von 80 ruhige Abendstunden an Sturm- und Regentagen
  // «Startbereit». Mehr als der normale Deckel höchstens bis 79 («Prüfen»): der Stil ordnet nur innerhalb von «Prüfen».
  const ceiling0 = Math.round(60 + 0.4 * Math.max(thermal, soar, calm0));
  if (ceiling > ceiling0) ceiling = Math.max(ceiling0, Math.min(ceiling, 79));
  if (P && calm !== calm0 && calm0 > Math.max(thermal, soarP) && calm0 >= 25) reasons.push(pc > 0
    ? `Für dich: ruhige Luft zählt mehr, du fliegst meist Abgleiter (${Math.round((P.style?.glide || 0) * 100)} % deiner Flüge)`
    : `Für dich: ruhige Luft ohne Thermik zählt weniger, du fliegst meist Thermik (${Math.round((P.style?.thermal || 0) * 100)} % deiner Flüge)`);
  else if (P && soarP > soar && soarP >= thermal) reasons.push(`Für dich: Hangwind zum Soaren zählt mehr, du fliegst oft Soaring (${Math.round((P.style?.soar || 0) * 100)} % deiner Flüge)`);
  // Ausserhalb der Thermiksaison (Winter) ist ein ruhiger, sicherer Abgleiter der normale gute Flugtag:
  // fehlende Thermik zieht den Score dann nicht herunter, vorhandene Thermik gibt nur einen Bonus.
  // Übergang im Herbst und Frühling fliessend nach der Mittagshöhe der Sonne (offSeasonWeight).
  const ows = offSeasonWeight(w.ms, site.lat);
  let winterBonus = false;
  if (ows > 0 && quietDay) {
    const winterValue = Math.max(soarP, calm0 >= 40 ? WINTER.calm : calm0 >= 25 ? WINTER.light : 0);
    const winterCeil = Math.min(100, Math.round(60 + 0.4 * winterValue + WINTER.thermal * thermal));
    if (winterValue > 0 && winterCeil > ceiling) {
      ceiling = Math.round(ceiling + (winterCeil - ceiling) * ows);
      winterBonus = true;
    }
  }
  // Abzüge bleiben auch unter dem Deckel sichtbar (halb gewichtet)
  const limited = Math.round(ceiling - Math.max(0, 100 - s) * 0.5);
  if (s > limited) {
    // Ein sicherer Tag (ohne Deckel 55+) bleibt mindestens «Prüfen»: «Nicht starten» nur bei echten Gefahren
    s = s >= 55 ? Math.max(limited, 55) : limited;
    if (flightValue < 45 && !calmGlide && !winterBonus) reasons.unshift('wenig Thermik und kein Soaringwind: eher Abgleiter');
  }
  if (calmGlide && calm0 >= 40) reasons.push('ruhige Luft: schöner Abgleiter');
  if (winterBonus && ows >= 0.5) reasons.push(thermal >= 30 ? 'Winter: ruhige Luft zählt voll, etwas Thermik gibt Bonus' : 'Winter: fehlende Thermik zählt nicht als Abzug');
  reasons.push(...launch.detail);

  // Deine Rückmeldungen nach Flügen an diesem Platz (lib/logbook.js siteFeedback). Deckel bleiben bestehen.
  const fb = w.feedback;
  if (fb?.adj) {
    s += fb.adj;
    const who = fb.other ? 'Rückmeldungen von Piloten hier' : 'Rückmeldungen hier';
    reasons.push(fb.adj > 0
      ? `${who}: ${fb.streng} von ${fb.n} Rückmeldungen «zu streng»${fb.pilots > 1 ? ` von ${fb.pilots} Piloten` : ''}, AFC wertet ${fb.adj} Punkte grosszügiger (nur Piloten deiner Stufe oder vorsichtigere)`
      : `${who}: ${fb.mild} von ${fb.n} Rückmeldungen «zu mild», AFC wertet ${-fb.adj} Punkte vorsichtiger`);
  }

  // Datenqualität
  const missing = [];
  if (!isNum(w.speed)) missing.push('Wind');
  if (!isNum(w.gust)) missing.push('Böen');
  if (!isNum(w.dir)) missing.push('Richtung');
  let dataQuality = 100 - missing.length * 22;
  if (w.windSource === 'Bodenwind') dataQuality -= 8;
  if (missing.length >= 2 && !hard.length) reasons.unshift('Datenlage unvollständig, Entscheidung zurückhaltend');
  if (dataQuality < 45) { hard.push('zu geringe Datenqualität für eine belastbare Freigabe'); cap = Math.min(cap, 54); }

  // Deckel und K.-o.-Kennzeichnung
  for (const hm of hard) {
    let c = 45;
    for (const [re, v] of CAP_RULES) if (re.test(hm)) { c = v; break; }
    cap = Math.min(cap, c);
  }
  const hardTagged = hard.map(h => (h.startsWith('K.-o.') ? h : KO_PREFIX + h));
  const score = clamp(Math.round(Math.min(cap, s)), 0, 100);
  return {
    score, cap: cap < 100 ? cap : null,
    status: hard.length ? 'danger' : score < 55 ? 'danger' : score < 80 ? 'warn' : 'ok',
    hard: hardTagged, reasons: reasons.filter(Boolean), thermal,
    windDiff: wd === null ? null : Math.round(wd), headwind, tailwind, cloudMargin, topMargin, thermalTop,
    cloudBase: isNum(base) ? Math.round(base) : null, launchRh: air ? air.rh : null,
    sunDetail: sunTerrain.detail, dataQuality: Math.max(0, dataQuality), flightValue, calmGlide, winterBonus,
    decision: decisionFor(score)
  };
}

/* ---------------------------------------------------------------- Persönliche Grenzen: Begründung */
/**
 * Sätze «Für dich: …», wenn die persönlichen Grenzen (lib/personal.js) für diese Stunde etwas anderes ergeben als die
 * Stufe allein. lv.personal.base = Grenzen der Stufe, lv.personal.why = Begründung je Grenze.
 */
export function personalWindNotes(speed, gust, lv) {
  const P = lv.personal, B = P?.base, why = P?.why || {};
  if (!B) return [];
  const out = [], R = Math.round, gEx = Math.max(0, gust - speed);
  const band = (v, L) => (v > L.windHard ? 3 : v > L.windStrong ? 2 : v > L.windSoft ? 1 : 0);
  const gband = (g, e, L) => (g >= L.gustHard ? 3 : e >= L.gustExStrong ? 2 : e >= L.gustExSoft ? 1 : 0);
  const wb = band(speed, B), wp = band(speed, lv), gb = gband(gust, gEx, B), gp = gband(gust, gEx, lv);
  const wKey = ['windSoft', 'windSoft', 'windStrong', 'windHard'], gKey = ['gustExSoft', 'gustExSoft', 'gustExStrong', 'gustHard'];
  const newSite = P.newSite ? ' (an diesem Startplatz bist du noch nie gestartet, darum zählt das nur halb)' : '';
  if (wp < wb) out.push(`Für dich: ${R(speed)} km/h Wind ${wp === 0 ? 'ohne Abzug' : wp === 1 ? 'nur mit kleinem Abzug' : 'noch kein K.-o.'}, weil ${why[wKey[wb]] || why.windSoft || 'deine Flüge das zeigen'}${newSite}`);
  else if (wp > wb) out.push(`Für dich: ${R(speed)} km/h Wind zählt ${wp === 3 ? 'als zu viel' : wp === 2 ? 'als kräftig' : 'als stärkerer Wind'}, weil ${why[wKey[wp]] || 'deine Flüge das zeigen'}`);
  if (gp < gb) out.push(`Für dich: Böen bis ${R(gust)} km/h ${gp === 0 ? 'ohne Abzug' : gp === 1 ? 'nur mit kleinem Abzug' : 'noch kein K.-o.'}, weil ${why[gKey[gb]] || why.gustExSoft || 'deine Flüge das zeigen'}${newSite}`);
  else if (gp > gb) out.push(`Für dich: Böen bis ${R(gust)} km/h zählen ${gp === 3 ? 'als zu stark' : 'als böig'}, weil ${why[gKey[gp]] || 'deine Flüge das zeigen'}`);
  if (P.newSite && !out.length && (wb > 0 || gb > 0)) out.push('Für dich: an diesem Startplatz bist du noch nie gestartet, deine höheren Wind- und Böengrenzen zählen hier nur halb');
  return out;
}

/* ---------------------------------------------------------------- Thermiksaison */
/**
 * Winter-Werte für den Flugwert-Deckel: ruhige Luft (Böen bis 15, Wind bis 12) zählt wie WINTER.calm,
 * leichter Wind (Böen bis 20, Wind bis 15) wie WINTER.light; Thermik gibt WINTER.thermal Punkte je Thermikpunkt dazu.
 */
export const WINTER = { calm: 65, light: 50, thermal: 0.2 };
/**
 * 0 = Thermiksaison, 1 = Winter. Nach der Mittagshöhe der Sonne am Ort: ab 43° (Mitte März bis Mitte September)
 * Saison, bis 30° (etwa Anfang November bis Mitte Februar) Winter, dazwischen fliessend.
 */
export function offSeasonWeight(ms, lat = 46.7) {
  if (!isNum(ms)) return 0;
  const d = new Date(ms);
  const doy = Math.floor((ms - Date.UTC(d.getUTCFullYear(), 0, 1)) / 86400000);
  const dec = -23.44 * Math.cos(2 * Math.PI * (doy + 10) / 365);
  const noon = 90 - Math.abs((isNum(lat) ? lat : 46.7) - dec);
  return clamp((43 - noon) / 13, 0, 1);
}

/* ---------------------------------------------------------------- Startfenster */
/**
 * hours: [{score, cap}|null] (null = Nacht/keine Daten); fromIdx = erster zulässiger Index (jetzt).
 * Bester 3-h-Block: Mitte 60 %, Schnitt 40 %, Abzug für Schwankung, gedeckelt auf den niedrigsten Deckel.
 */
export function pickWindow(hours, fromIdx = 0) {
  const win = pickWindowRaw(hours, fromIdx);
  // Persönliches Profil: ein Fenster «Startbereit» nur, wenn auch das Fenster der eigenen Stufe startbereit ist.
  // Sonst würden gehobene Folgestunden (je bis 79) ein Fenster über 80 ziehen (Rückblick-Test 12.05./16.11.2026).
  if (!win || win.score < 80 || !hours.some(h => h && isNum(h.baseScore))) return win;
  const base = pickWindowRaw(hours.map(h => (h ? { score: h.baseScore, cap: h.baseCap } : null)), fromIdx);
  return base && base.score >= 80 ? win : { ...win, score: 79, personalCap: base ? base.score : null };
}

function pickWindowRaw(hours, fromIdx = 0) {
  let best = null;
  const val = i => (hours[i] && isNum(hours[i].score) ? hours[i].score : null);
  for (let k = Math.max(0, fromIdx); k < hours.length; k++) {
    const c = val(k);
    if (c === null) continue;
    const idxs = [k, k + 1, k + 2].filter(i => i < hours.length && val(i) !== null);
    const vals = idxs.map(val);
    const avg = vals.reduce((a, b) => a + b, 0) / vals.length;
    const stab = vals.length > 1 ? Math.max(...vals) - Math.min(...vals) : 0;
    const capWin = Math.min(...idxs.map(i => (isNum(hours[i].cap) ? hours[i].cap : 100)));
    const cand = Math.min(capWin, Math.round(c * 0.6 + avg * 0.4 - Math.min(10, stab * 0.25)));
    if (!best || cand > best.score) best = { idx: k, score: cand, raw: c, avg, stability: stab };
  }
  if (!best) return null;
  const thr = Math.max(55, best.score - 12);
  let from = best.idx, to = best.idx;
  while (from - 1 >= Math.max(0, fromIdx) && val(from - 1) !== null && val(from - 1) >= thr) from--;
  while (to + 1 < hours.length && val(to + 1) !== null && val(to + 1) >= thr) to++;
  return { ...best, from, to };
}

/* ---------------------------------------------------------------- Kurz erklärt */
/**
 * Kurze Begründung einer Stunde in fünf Punkten, je mit Ampel: Start, Thermik/Soaring, Wolken und Regen,
 * Wetterlage, Landeplatz. a = assessHour-Ergebnis, w = Eingangswerte, lv = Erfahrungsstufe.
 * -> [{ k, lvl: 'ok'|'warn'|'danger', t }]
 */
export function explainHour(a, w, lv = LEVELS.normal) {
  const R = Math.round, out = [];
  const add = (k, lvl, t) => out.push({ k, lvl, t });
  const ko = re => a.hard.some(h => re.test(h));

  // Start: Wind, Richtung, Böen
  const sp = isNum(w.speed) ? R(w.speed) : null, gu = isNum(w.gust) ? R(w.gust) : null;
  const dirTxt = isNum(w.dir) ? ' aus ' + dirLabel(w.dir) : '';
  if (sp === null) add('Start', 'warn', 'Keine Winddaten am Startplatz');
  else if (ko(/Rückenwind|Wind am Startplatz|Böen/)) add('Start', 'danger', ko(/Rückenwind/) ? `Rückenwind ${R(a.tailwind || 0)} km/h, Start nicht möglich` : `Wind ${sp}${dirTxt}, Böen ${gu ?? '–'} km/h: zu stark für ${lv.personal ? 'deine persönlichen Grenzen' : '«' + lv.label + '»'}`);
  else if (sp < 5) add('Start', 'ok', `Fast windstill${gu ? ' (Böen ' + gu + ')' : ''}: Vorwärtsstart, Ablösungen abwarten`);
  else {
    const notes = [];
    if (sp > lv.windSoft) notes.push('kräftig, Rückwärtsstart sicher beherrschen');
    if ((gu ?? sp) - sp >= lv.gustExSoft) notes.push('böig, unruhige Luft');
    if (isNum(a.windDiff) && a.windDiff > 35) notes.push(a.windDiff > 75 ? `kommt seitlich zum Hang (${a.windDiff}°)` : `leicht seitlich (${a.windDiff}°)`);
    const base = `Wind ${sp} km/h${dirTxt}, Böen ${gu ?? '–'}`;
    add('Start', notes.length ? 'warn' : 'ok', notes.length ? `${base}: ${notes.join(', ')}` : `${base}${isNum(a.windDiff) && a.windDiff <= 35 ? ', gerade von vorn' : ''}`);
  }

  // Thermik oder Soaring
  const tp = w.thermik;
  const above = isNum(a.topMargin) ? a.topMargin : null;
  if (a.calmGlide && a.flightValue >= 40) add('Thermik', 'ok', 'Wenig Thermik, dafür ruhige Luft: schöner Abgleiter');
  else if ((w.sun || 0) < 80) add('Thermik', 'warn', 'Keine Sonne, keine Thermik');
  else if (above !== null && above < 300) add('Thermik', 'warn', `Thermik kommt kaum über den Start${tp?.inversion ? ' (Inversion ab ' + tp.inversion + ' m)' : ''}: eher Abgleiter`);
  else if (a.flightValue >= 65) add('Thermik', 'ok', above !== null ? `Thermik bis ca. ${R(a.thermalTop / 100) * 100} m (${above} m über Start)${tp.wstar ? ', Steigen um ' + tp.wstar.toFixed(1) + ' m/s' : ''}` : 'Gute Thermik und Hangsonne');
  else if (a.flightValue >= 45) add('Thermik', 'ok', above !== null ? `Mässige Thermik bis ca. ${R(a.thermalTop / 100) * 100} m` : 'Mässige Thermik');
  else add('Thermik', 'warn', 'Schwache Thermik, kein Soaringwind: eher Abgleiter');

  // Wolken und Regen
  if (ko(/Nebel/)) add('Wolken', 'danger', w.fog?.kind === 'through' ? `Nebeldecke von ca. ${w.fog.base} bis ${w.fog.top} m zwischen Start und Landeplatz (gemessen)` : `${w.fog?.kind === 'land' ? 'Landeplatz' : 'Startplatz'} im Nebel, Obergrenze ca. ${w.fog?.top} m (gemessen)`);
  else if (w.fog?.state === 'unsure' && w.fog.kind !== 'under') add('Wolken', 'warn', `Nebel bis ca. ${w.fog.top} m am Morgen gemessen, Auflösung unsicher: Webcam prüfen`);
  else if (ko(/Wolke/)) add('Wolken', 'danger', isNum(a.launchRh) && a.launchRh >= RH_IN_CLOUD ? `Start in der Wolke (Luftfeuchte auf Starthöhe ${a.launchRh} %)` : `Wolke am Startplatz (Basis nur ${a.cloudMargin} m über Start)`);
  else if (ko(/Niederschlag|Regen/)) add('Wolken', 'danger', `Regen wahrscheinlich (${R(Math.max(w.pop || 0, 0))} %)`);
  else if ((w.pop || 0) >= 25 || (isNum(a.cloudMargin) && a.cloudMargin < 400 && (isNum(w.cloudCoverLow) ? w.cloudCoverLow : (w.cloudCover || 0) * 0.7) >= 30)) add('Wolken', 'warn', `${(w.pop || 0) >= 25 ? 'Regen möglich (' + R(w.pop) + ' %)' : 'Basis knapp über dem Start (' + a.cloudMargin + ' m)'}`);
  else add('Wolken', 'ok', isNum(a.cloudMargin) && a.cloudMargin < 3000 ? `Basis ${a.cloudMargin} m über Start, kein Regen` : 'Kaum Wolken, kein Regen');

  // Wetterlage: Front, Föhn, Gewitter, Höhenwind
  if (ko(/Front/)) add('Wetterlage', 'danger', 'Kaltfront zieht durch: ' + (w.front?.why?.[0] || 'Drucktendenz'));
  else if (ko(/Föhn/)) add('Wetterlage', 'danger', 'Föhn: Turbulenz und plötzlicher Starkwind');
  else if (ko(/Gewitter|Konvektion/)) add('Wetterlage', 'danger', 'Gewitter wahrscheinlich');
  else if (w.foehnShelter && w.local?.foehnCrestOnly && (w.foehn === 'danger' || w.local.foehn === 'danger') && a.reasons?.some(r => r.startsWith('Föhn in der Höhe'))) add('Wetterlage', 'warn', 'Föhn in der Höhe, im Bödeli noch ruhig: nur tief bleiben, bei Durchbruch sofort landen');
  else if (ko(/Bise/)) add('Wetterlage', 'danger', 'Bise: Startplatz im Lee, Rotoren und harte Böen, starker Wind am Landeplatz');
  else if (w.bise?.weak) add('Wetterlage', w.biseExposure === 'full' ? 'warn' : 'ok', 'Schwache Bise möglich (' + (w.bise.why?.[0] || 'Nordost') + '), ' + (w.zone ? 'in der Region' : 'im Oberland') + ' noch nicht gemessen. Wind in ' + (w.zone?.orte || 'Brienz und Interlaken') + ' prüfen');
  else if (w.bise && w.bise.level !== 'ok') add('Wetterlage', w.bise.level === 'danger' || w.biseExposure === 'full' ? 'warn' : 'ok', 'Bise: ' + (w.bise.why?.[0] || 'Nordostwind') + '. Böig, Lee-Seiten meiden');
  else if (w.front?.level === 'warn' || w.foehn === 'warn' || w.local?.foehn === 'warn' || (w.cape || 0) >= 500) add('Wetterlage', 'warn', w.front?.level === 'warn' ? 'Front in der Nähe' : (w.cape || 0) >= 500 ? 'Schauer/Gewitter möglich, Wolkenentwicklung beobachten' : 'Föhntendenz, Höhenwind beobachten');
  else if ((w.later?.precip || 0) >= 0.3 || (w.later?.cape || 0) >= 800) add('Wetterlage', 'warn', `Schauer/Gewitter ab ca. ${w.later.hour ?? 'später'} Uhr möglich: früh landen`);
  else if ((w.up800 || 0) >= 40) add('Wetterlage', 'warn', `Kräftiger Höhenwind auf 2000 m (${R(w.up800)} km/h)`);
  else if (w.shear && (w.shear.shear500 || 0) >= 20 * (lv.shearScale || 1)) add('Wetterlage', 'warn', 'Windscherung über dem Start: Turbulenz möglich');
  else if (w.foehnLater) add('Wetterlage', 'warn', `${w.foehnLater.art || 'Föhn'} ab ca. ${w.foehnLater.hour} Uhr möglich: vorher landen`);
  else if (w.foehnVorher) add('Wetterlage', 'warn', `${w.foehnVorher.art || 'Föhn'}signal bis ${w.foehnVorher.hour} Uhr: kann in der Höhe noch wehen`);
  else if (w.biseLater) add('Wetterlage', 'warn', `Bise erst ab ca. ${w.biseLater.hour} Uhr erwartet, bis dann sind fast alle Wettervarianten ruhig: vorher landen`);
  else if (!w.ens && (w.spread || 0) >= 10) add('Wetterlage', 'warn', 'Wettermodelle uneinig: Prognose unsicher, vor Ort prüfen');
  else add('Wetterlage', 'ok', 'Keine Front, kein Föhn, keine Bise, keine Gewitter');

  if (w.passwind) add('Höhenwind', 'warn', `Nach ruhigem Morgen am Nachmittag oft stark${w.passwind.ab ? ` ab ca. ${w.passwind.ab} Uhr` : ''} (${w.passwind.name}, Messungen 2020 bis 2025): früh fliegen`);

  // Landeplatz
  if (w.valley && isNum(w.valley.speed)) {
    const v = Math.max(w.valley.speed, 0.75 * (w.valley.gust || 0));
    const T = w.talwind, oft = T ? (T.stark ? `. Um diese Zeit ist er in ${T.name} oft stark` : `. In diesem Tal oft stark${T.ab ? ` ab ca. ${T.ab} Uhr` : ''}: früh landen`) : '';
    add('Landung', v >= 28 ? 'danger' : v >= 22 || T ? 'warn' : 'ok', `Talwind ${R(w.valley.speed)} km/h, Böen ${R(w.valley.gust || w.valley.speed)}${v >= 22 ? ': Landung anspruchsvoll' : ''}${oft}`);
  }
  // Wie sicher: was die Wettervarianten sagen
  const E = w.ens;
  if (E && E.n >= 8) {
    const of = p => `${Math.round(p * E.n)} von ${E.n}`;
    // known: die Hauptprognose zeigt es schon (dann bestätigen die Varianten nur); neu: nur ein Teil der Varianten sieht es
    const rainNow = Math.max(w.pop || 0, w.precip >= 0.3 ? 55 : 0) >= 45;
    const risks = [[E.pHard, 'starke Böen', (w.gust || 0) >= lv.gustHard], [E.pRain, 'Regen', rainNow], [E.pCape, 'Gewitterpotenzial', (w.cape || 0) >= 800],
      [E.pFoehn, 'Föhn', !!(w.foehn && w.foehn !== 'ok')], [E.pBise, 'Bise', !!(w.bise && w.bise.level !== 'ok')]].filter(x => isNum(x[0]) && x[0] >= 0.2).sort((x, y) => y[0] - x[0]);
    const band = `Böen ${E.g[0]} bis ${E.g[1]} km/h`;
    const fresh = risks.filter(x => !x[2]), known = risks.filter(x => x[2]);
    const txt = list => list.slice(0, 2).map(x => `${x[1]} in ${of(x[0])}`).join(', ') + ' Wettervarianten';
    if (fresh.length) add('Wie sicher', fresh[0][0] >= 0.5 ? 'danger' : 'warn', `${band}; ${txt(fresh)}, obwohl die Hauptprognose es nicht zeigt`);
    else if (known.length) add('Wie sicher', 'ok', `${band}; ${txt(known)}: die Varianten bestätigen die Prognose`);
    else add('Wie sicher', 'ok', `${E.n} Wettervarianten sind sich einig: ${band}, nichts Kritisches`);
  }
  return out;
}

/* ---------------------------------------------------------------- Wetterbild (nur Anzeige)
 * Wie schön ist es? Sonne, Wolken, Regen wie in einer Wetter-App. Zählt NICHT zum Score: Sicherheit und
 * Flugqualität rechnet assessHour, das hier ist nur ein Bild für die Pilotin oder den Piloten (Lars, 5.11.2026).
 * Codes: sun (sonnig), few (meist sonnig), part (wechselnd bewölkt), cloud (bewölkt), shower (teils Regen),
 * rain (Regen), storm (Gewitter möglich).
 */
export const SKY_TEXT = { sun: 'Sonnig', few: 'Meist sonnig', part: 'Wechselnd bewölkt', cloud: 'Bewölkt', shower: 'Teils Regen', rain: 'Regen', storm: 'Gewitter möglich' };
const skyCloud = c => (c < 20 ? 'sun' : c < 50 ? 'few' : c < 80 ? 'part' : 'cloud');

/** Eine Stunde: { cloud, precip, pop, cape } -> Code. */
export function skyHour({ cloud, precip, pop, cape } = {}) {
  const wet = isNum(precip) && (precip >= 0.5 || (precip >= 0.1 && (pop ?? 0) >= 60));
  if (wet) return (cape ?? 0) >= 800 ? 'storm' : 'rain';
  return isNum(cloud) ? skyCloud(cloud) : null;
}

/** Wetterbild aus einer Open-Meteo-Reihe für die Indizes idx (Tagesstunden). { k, t, cloud } oder null. */
export function skyOf(fc, idx) {
  if (!fc || !idx?.length) return null;
  const cl = [], codes = [];
  for (const i of idx) {
    const c = fc.cloud_cover?.[i];
    const k = skyHour({ cloud: c, precip: fc.precipitation?.[i], pop: fc.precipitation_probability?.[i], cape: fc.cape?.[i] });
    if (isNum(c)) cl.push(c);
    if (k) codes.push(k);
  }
  if (!codes.length) return null;
  const cloud = cl.length ? Math.round(cl.reduce((a, b) => a + b, 0) / cl.length) : null;
  const wet = codes.filter(k => k === 'rain' || k === 'storm').length;
  const k = codes.includes('storm') ? 'storm' : wet >= Math.max(3, codes.length / 2) ? 'rain' : wet ? 'shower' : isNum(cloud) ? skyCloud(cloud) : 'part';
  return { k, t: SKY_TEXT[k], cloud };
}
