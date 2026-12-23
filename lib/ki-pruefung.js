// Prüfstand der Wetter-KI (lib/ki.js): vergleicht Varianten an Messungen, die beim Lernen nie gesehen wurden.
//
// Varianten je Probe (Stunde an einer Station):
//   prognose   die nackte Prognose
//   heute      was AFC heute rechnet: Prognose plus das 30-Tage-Lernen der Stationen (lib/learn.js über lib/plan.js)
//   ki         Prognose plus Wetter-KI mit den harten Regeln (lib/ki.js anwenden)
//   sicher     die KI, aber nie weniger Wind und Böen als «heute», ausser in einer Lage, in der Senken belegt ist
//   ki+heute   KI, danach das 30-Tage-Lernen auf dem, was die KI noch falsch macht
// Zahlen je Gruppe (Ort, Ortsart, Jahreszeit, gemessener Föhn, gemessene Bise, Starkwind, ruhig): mittlerer Fehler
// von Wind und Böen, Richtungsfehler ab 8 km/h und als wichtigste Zahl die verpassten Gefahrenstunden: Wind oder Böen
// gemessen über der Grenze, die Variante blieb darunter. Gezählt wird mit dem angezeigten Wert, nicht mit dem vorsichtigen
// oberen Böenwert (der steht als «verpasstWarn» daneben), und für alle drei Stufen, weil Senken bei jeder Grenze schaden kann.
// Alles hier ist rein (keine Datenbank, kein Netz).
import { isNum, zurichParts } from './util.js';
import { sdiff, RICHTUNG_AB, NIE_TIEFER } from './ki.js';
import { stationLearn, STATION_DAYS } from './learn.js';
import { learnedGustAdd, valleyAdjust } from './plan.js';
import { LEVELS } from './scoring.js';

const DAY = 86400000, r1 = v => Math.round(v * 10) / 10;

export function jahreszeit(ms) {
  const m = Number(zurichParts(ms).date.slice(5, 7));
  return m === 12 || m <= 2 ? 'Winter' : m <= 5 ? 'Frühling' : m <= 8 ? 'Sommer' : 'Herbst';
}
/** Ortsart aus den Ortsmerkmalen: Kamm (Kuppe, hoch über dem Tal), Tal, sonst Hang. */
export function ortsart(o) {
  if (!o) return 'unbekannt';
  if (isNum(o.tpi) && o.tpi >= 80 && isNum(o.ueberTal) && o.ueberTal >= 500) return 'Kamm';
  if (isNum(o.ueberTal) && o.ueberTal < 250) return 'Tal';
  return 'Hang';
}
/** Gemessene Lage einer Stunde (Druck an den Stationen und Wind): für die Aufschlüsselung, nicht fürs Lernen. */
export function gemessen({ foehnObs, biseObs, w, g } = {}) {
  return { foehn: isNum(foehnObs) && foehnObs >= 4, bise: isNum(biseObs) && biseObs >= 2, stark: (isNum(w) && w >= 30) || (isNum(g) && g >= 45) };
}

/** Gruppen einer Probe. */
export function gruppenVon(p) {
  const out = ['alle', `Jahreszeit|${p.jahreszeit}`, `Ortsart|${p.ortsart}`, `Ort|${p.ort}`];
  if (p.lage?.foehn) out.push('Lage|Föhn gemessen');
  if (p.lage?.bise) out.push('Lage|Bise gemessen');
  if (p.lage?.stark) out.push('Lage|Starkwind gemessen');
  if (!p.lage?.foehn && !p.lage?.bise && !p.lage?.stark) out.push('Lage|ohne Föhn, Bise, Starkwind');
  return out;
}

const STUFEN = Object.values(LEVELS);
function leer() { return { n: 0, sw: 0, sg: 0, bg: 0, nd: 0, sd: 0, gefahr: 0, verpasst: 0, fehlalarm: 0, verpasstWarn: 0, fehlalarmWarn: 0, starkUnter: 0, stufen: STUFEN.map(() => 0), ng: 0 }; }
const ueber = (w, g, L) => (isNum(g) && g >= L.gustHard) || (isNum(w) && w >= L.windHard);
function zaehle(m, obs, v, stufe) {
  m.n++;
  if (isNum(obs.w) && isNum(v.w)) m.sw += Math.abs(obs.w - v.w);
  if (isNum(obs.g) && isNum(v.g)) { m.sg += Math.abs(obs.g - v.g); m.bg += v.g - obs.g; m.ng++; if (obs.g - v.g >= 10) m.starkUnter++; }
  if (isNum(obs.d) && isNum(v.d) && obs.w >= RICHTUNG_AB && v.w >= RICHTUNG_AB) { m.nd++; m.sd += Math.abs(sdiff(obs.d, v.d)); }
  const warn = isNum(v.gWarn) ? v.gWarn : v.g;
  if (isNum(obs.g) && isNum(v.g)) {
    const sagt = ueber(v.w, v.g, stufe), sagtWarn = ueber(v.w, warn, stufe);
    if (ueber(obs.w, obs.g, stufe)) { m.gefahr++; if (!sagt) m.verpasst++; if (!sagtWarn) m.verpasstWarn++; }
    else { if (sagt) m.fehlalarm++; if (sagtWarn) m.fehlalarmWarn++; }
    STUFEN.forEach((L, k) => { if (ueber(obs.w, obs.g, L) && !ueber(v.w, v.g, L)) m.stufen[k]++; });
  }
}
function fertig(m) {
  return { n: m.n, wind: m.n ? r1(m.sw / m.n) : null, boeen: m.ng ? r1(m.sg / m.ng) : null, boeenBias: m.ng ? r1(m.bg / m.ng) : null,
    richtung: m.nd ? Math.round(m.sd / m.nd) : null, nRichtung: m.nd, gefahr: m.gefahr, verpasst: m.verpasst, fehlalarm: m.fehlalarm, verpasstWarn: m.verpasstWarn, fehlalarmWarn: m.fehlalarmWarn, starkUnter: m.starkUnter, verpasstStufen: m.stufen };
}

/**
 * proben: [{ ort, ortsart, jahreszeit, lage: gemessen(...), obs: { w, g, d }, v: { variante: { w, g, d, gWarn } } }]
 * -> { [gruppe]: { [variante]: { n, wind, boeen, boeenBias, richtung, gefahr, verpasst, fehlalarm } } }
 */
export function pruefe(proben, { stufe = LEVELS.normal } = {}) {
  const acc = {};
  for (const p of proben) {
    for (const gr of gruppenVon(p)) {
      const a = (acc[gr] ||= {});
      for (const [name, v] of Object.entries(p.v)) zaehle((a[name] ||= leer()), p.obs, v, stufe);
    }
  }
  return Object.fromEntries(Object.entries(acc).map(([gr, a]) => [gr, Object.fromEntries(Object.entries(a).map(([k, m]) => [k, fertig(m)]))]));
}

/** Verpasst k bei irgendeiner Stufe (Vorsichtig, Normal, Erfahren) mehr Gefahrenstunden als b? */
export const mehrVerpasst = (k, b) => k.verpasstStufen.some((v, i) => v > b.verpasstStufen[i]);
/**
 * Urteil KI gegen heute: «besser» nur, wenn die KI in KEINER Gruppe (ausser einzelnen Orten mit weniger als 200 Stunden)
 * mehr Gefahrenstunden verpasst und Wind oder Böen insgesamt um mindestens 3 % besser trifft, ohne die Richtung
 * um mehr als 2 % zu verschlechtern. Verpasst sie irgendwo mehr: «gefährlicher», mit den Gruppen. Warnt sie deutlich
 * öfter umsonst (über 20 % mehr Fehlalarme, mehr als 2 je 1000 Stunden und mehr, als sie Gefahrenstunden zusätzlich findet): «strenger», dann entscheidet Lars.
 */
export function urteil(erg, { ki = 'ki', basis = 'heute', minN = 200 } = {}) {
  const schlimmer = [];
  for (const [gr, a] of Object.entries(erg)) {
    const k = a[ki], b = a[basis];
    if (!k || !b || (gr.startsWith('Ort|') && k.n < minN)) continue;
    if (mehrVerpasst(k, b)) schlimmer.push(`${gr}: ${k.verpasstStufen.join('/')} statt ${b.verpasstStufen.join('/')} verpasst`);
  }
  const k = erg.alle?.[ki], b = erg.alle?.[basis];
  if (!k || !b) return { urteil: 'keine Daten', schlimmer };
  if (schlimmer.length) return { urteil: 'gefährlicher', schlimmer };
  const mehrAlarm = k.fehlalarm - b.fehlalarm;
  if (mehrAlarm > b.fehlalarm * 0.2 && mehrAlarm > k.n * 0.002 && mehrAlarm > b.verpasst - k.verpasst) return { urteil: 'strenger', schlimmer };
  const besser = (x, y) => isNum(x) && isNum(y) && x <= y * 0.97, schlechter = (x, y) => isNum(x) && isNum(y) && x > y * 1.02;
  if ((besser(k.wind, b.wind) || besser(k.boeen, b.boeen) || besser(k.richtung, b.richtung)) && !schlechter(k.richtung, b.richtung) && !schlechter(k.wind, b.wind) && !schlechter(k.boeen, b.boeen)) return { urteil: 'besser', schlimmer };
  if (schlechter(k.wind, b.wind) || schlechter(k.boeen, b.boeen) || schlechter(k.richtung, b.richtung)) return { urteil: 'schlechter', schlimmer };
  return { urteil: 'gleich', schlimmer };
}

/**
 * In welchen Lagen darf die KI weniger sagen? Belegt auf eigenen Prüfwochen (nicht dem Testteil): die Variante, die
 * überall senken darf (frei), verpasst in dieser Lage bei keiner der drei Stufen mehr als heute, unterschätzt Böen nicht
 * öfter stark (10 km/h und mehr) und trifft sie um mindestens 5 % besser. Föhn, Bise und Starkwind sind ausgeschlossen
 * (lib/ki.js NIE_TIEFER), egal was hier herauskommt. proben wie bei pruefe, dazu p.lageKi (lib/ki.js lageVon).
 */
export function tieferBelegen(proben, { frei = 'ki-frei', basis = 'heute', stufe = LEVELS.normal, minN = 500 } = {}) {
  const by = {};
  for (const p of proben) { const a = (by[p.lageKi] ||= { f: leer(), b: leer() }); zaehle(a.f, p.obs, p.v[frei], stufe); zaehle(a.b, p.obs, p.v[basis], stufe); }
  const out = {};
  for (const [lage, a] of Object.entries(by)) {
    const f = fertig(a.f), b = fertig(a.b);
    out[lage] = f.n >= minN && !mehrVerpasst(f, b) && f.starkUnter <= b.starkUnter && isNum(f.boeen) && f.boeen <= b.boeen * 0.95 && !NIE_TIEFER.has(lage);
  }
  return out;
}

/**
 * Was die App zeigen würde: die KI, aber nie weniger Wind und Böen als das, was AFC heute rechnet. Ausnahme: die KI durfte
 * in einer belegten Lage senken (ki.dw oder ki.dg unter 0), und dadurch fällt bei keiner Stufe eine Grenze weg, die mit
 * den Werten von heute überschritten ist. ohneGrenze: für den Beleg (tieferBelegen), der genau das messen muss.
 */
export function nieTieferAlsHeute(ki, heute, { ohneGrenze = false } = {}) {
  const hoch = (a, b) => (isNum(a) && isNum(b) ? Math.max(a, b) : a ?? b);
  const voll = { w: hoch(ki.w, heute.w), g: hoch(ki.g, heute.g), d: ki.d, gWarn: hoch(hoch(ki.gWarn, heute.gWarn), heute.g) };
  if (!(ki.dw < 0) && !(ki.dg < 0)) return voll;
  const tief = { ...voll, w: ki.dw < 0 ? ki.w : voll.w, g: ki.dg < 0 ? ki.g : voll.g };
  if (isNum(tief.w) && isNum(tief.g)) tief.g = Math.max(tief.g, tief.w);
  return !ohneGrenze && STUFEN.some(L => ueber(voll.w, voll.g, L) && !ueber(tief.w, tief.g, L)) ? voll : tief;
}

/* ---------------------------------------------------------------- Was AFC heute rechnet, nachgespielt */
/**
 * Das 30-Tage-Lernen der Stationen, für jeden Tag neu aus den 30 Tagen davor (wie der Server, der täglich neu lernt).
 * zeilen: [{ code, ms, hour, pg, pw, pd, og, ow }] wie stationLearn. -> Map(`${code}|${tag}`) -> gelernt
 * Um Rechenzeit zu sparen, wird je `alle` Tage neu gelernt (Standard 1 = jeden Tag, wie im Betrieb).
 */
export function lernenNachspielen(zeilen, vonMs, bisMs, { alle = 1 } = {}) {
  const sortiert = zeilen.slice().sort((a, b) => a.ms - b.ms), out = new Map();
  let lo = 0, hi = 0, gelernt = {};
  for (let t = Math.floor(vonMs / DAY) * DAY, k = 0; t <= bisMs; t += DAY, k++) {
    if (k % alle === 0) {
      while (hi < sortiert.length && sortiert[hi].ms < t) hi++;
      while (lo < hi && sortiert[lo].ms < t - STATION_DAYS * DAY) lo++;
      gelernt = stationLearn(sortiert.slice(lo, hi), t);
    }
    for (const [code, l] of Object.entries(gelernt)) out.set(`${code}|${t / DAY}`, l);
  }
  return out;
}
/** Korrektur von heute für eine Stunde: Bergstation (ab 1500 m) Böen, Talstation (unter 1100 m) Wind und Böen. */
export function heuteAnwenden(basis, l, { alt, hour }) {
  const { w, g, d } = basis;
  if (!l || !isNum(g)) return { w, g, d, gWarn: g };
  if (alt >= 1500) {
    const a = learnedGustAdd(l, hour, d, w);
    const g2 = a ? Math.max(w ?? 0, g + a.add) : g;
    return { w, g: g2, d, gWarn: g2 };
  }
  if (alt < 1100) {
    const { dw, dg } = valleyAdjust(l, hour, d, w);
    const w2 = isNum(w) ? Math.max(0, w + dw) : w, g2 = Math.max(w2 ?? 0, g + dg);
    return { w: w2, g: g2, d, gWarn: g2 };
  }
  return { w, g, d, gWarn: g };
}
