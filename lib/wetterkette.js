// Wetterkette: Was andere Regionen gerade messen, kündigt an, was hier in den nächsten Stunden kommt (Idee von Lars,
// 22.12.2026). Beispiel: Föhn in Altdorf, meist etwa zwei Stunden später in Meiringen. Für jede Region und jedes
// Ereignis lernt tools/wetterkette.js aus den Stundenwerten der MeteoSchweiz seit 2020, welche Stationen am besten
// vorwarnen (lib/wetterkette.json). Nicht in der App: Gegen die heutigen Föhnregeln bringt die Kette fast nur Fehlalarme
// (tools/wetterkette.js --fehlalarme, Frühling und Herbst 2026).
import { ZONEN } from './wetterzonen.js';

/** Ereignisse: innert wie vieler Stunden, und welche Messung der Nachbarn vorwarnt. */
export const EREIGNISSE = Object.freeze({
  starkwind: { name: 'Starkwind', stunden: 3, mess: 'gust' },
  regen: { name: 'Regen', stunden: 3, mess: 'rain' },
  foehn: { name: 'Föhn', stunden: 6, mess: 'gust' },
  bise: { name: 'Bise', stunden: 6, mess: 'gust' }
});
/** Talstationen, an denen man das Wetter einer Region sieht. */
const ORTE = {
  be: ['INT', 'MER', 'ABO', 'FRU', 'THU'], oberwallis: ['VIS', 'ULR', 'ZER'], wallis: ['SIO', 'MVE', 'EVO'], chablais: ['EVI', 'AIG', 'VEV'], west: ['PAY', 'PRE', 'GVE', 'ORO'],
  jura: ['NEU', 'CRM', 'CDF', 'WYN'], zentral: ['ALT', 'LUZ', 'GIH', 'ENG'], ost: ['STG', 'EBK', 'GUT', 'TAE'], rheintal: ['VAD', 'RAG', 'GLA', 'OBR'],
  gr: ['CHU', 'AND', 'DAV'], engadin: ['SAM', 'SCU', 'ROB'], tessinnord: ['PIO', 'COM', 'GRO'], tessin: ['LUG', 'OTL', 'MAG', 'SBO']
};
export const REGIONEN = Object.freeze([
  { id: 'be', name: 'Berner Oberland', orte: ORTE.be, foehnSt: ['ABO', 'INT', 'MER'], biseSt: ['INT', 'THU'] },
  ...ZONEN.map(z => ({ id: z.id, name: z.name, orte: ORTE[z.id], foehnSt: z.foehnSt, biseSt: z.biseSt }))
]);
const da = v => v !== null && v !== undefined && !Number.isNaN(v);

/** Tritt das Ereignis zur Stunde h ein? m(code, art, h) liefert einen Messwert (wind, gust, dir, rh, rain, qff, foehn) oder null. null = nicht gemessen. */
export function eingetreten(art, r, m, h) {
  const st = art === 'foehn' ? r.foehnSt : art === 'bise' ? r.biseSt : r.orte;
  let n = 0, k = 0;
  for (const c of st) {
    const g = m(c, 'gust', h), w = m(c, art === 'regen' ? 'rain' : art === 'foehn' ? 'foehn' : 'gust', h);
    if (!da(w)) continue;
    n++;
    if (art === 'regen' ? w >= 0.3 : art === 'starkwind' ? g >= 45 : art === 'foehn' ? w >= 2 && g >= 30 : g >= 35 && m(c, 'dir', h) <= 100) k++;
  }
  return n ? k >= (art === 'regen' ? Math.min(2, n) : 1) : null;
}
/** Merkmale zur Stunde h: Druck, eigene Region, Nachbarn. Fehlt ein Wert, gilt der von einer Stunde vorher, sonst null (= Mittel). */
export function merkmale(art, r, nachbarn, m, h) {
  const v = (c, a, x = h) => { const y = m(c, a, x); return da(y) ? y : (z => (da(z) ? z : null))(m(c, a, x - 1)); };
  const diff = (a, b) => (a === null || b === null ? null : a - b);
  const dp = x => diff(v('LUG', 'qff', x), v('KLO', 'qff', x)), bdp = x => diff(v('KLO', 'qff', x), v('GVE', 'qff', x));
  return [dp(h), diff(dp(h), dp(h - 3)), bdp(h), diff(bdp(h), bdp(h - 3)), diff(v('KLO', 'qff'), v('KLO', 'qff', h - 3)),
    ...r.orte.flatMap(c => [v(c, 'gust'), v(c, 'rh')]), ...nachbarn.map(c => v(c, EREIGNISSE[art].mess))];
}
/** Chance 0 bis 1 aus einem gelernten Modell { mu, sd, w }. Höchstens vier Standardabweichungen zählen. */
export function chance(modell, x) {
  let z = modell.w[x.length];
  for (let j = 0; j < x.length; j++) if (x[j] !== null) z += modell.w[j] * Math.max(-4, Math.min(4, (x[j] - modell.mu[j]) / modell.sd[j]));
  return 1 / (1 + Math.exp(-z));
}
/** Logistische Regression mit leichter Dämpfung. X: Zeilen mit Zahlen oder null, y: 0/1. */
export function lernen(X, y, runden = 150) {
  const k = X[0].length, n = X.length, mu = Array(k).fill(0), sd = Array(k).fill(1);
  for (let j = 0; j < k; j++) {
    let a = 0, b = 0, c = 0;
    for (const x of X) if (x[j] !== null) { a += x[j]; c++; }
    mu[j] = c ? a / c : 0;
    for (const x of X) if (x[j] !== null) b += (x[j] - mu[j]) ** 2;
    sd[j] = Math.sqrt(b / Math.max(1, c)) || 1;
  }
  const Z = new Float64Array(n * k);
  for (let i = 0; i < n; i++) for (let j = 0; j < k; j++) Z[i * k + j] = X[i][j] === null ? 0 : Math.max(-4, Math.min(4, (X[i][j] - mu[j]) / sd[j]));
  const w = Array(k + 1).fill(0), v = Array(k + 1).fill(0), g = new Float64Array(k + 1), anteil = y.reduce((a, b) => a + b, 0) / n;
  w[k] = Math.log(Math.max(anteil, 1e-4) / Math.max(1 - anteil, 1e-4));
  for (let it = 0; it < runden; it++) {
    g.fill(0);
    for (let i = 0; i < n; i++) {
      let z = w[k];
      for (let j = 0; j < k; j++) z += w[j] * Z[i * k + j];
      const e = 1 / (1 + Math.exp(-z)) - y[i];
      for (let j = 0; j < k; j++) g[j] += e * Z[i * k + j];
      g[k] += e;
    }
    for (let j = 0; j <= k; j++) { v[j] = 0.9 * v[j] - 0.5 * (g[j] / n + (j < k ? 0.001 * w[j] : 0)); w[j] += v[j]; }
  }
  return { mu, sd, w };
}
/** Trennschärfe: 0.5 = geraten, 1 = perfekt. */
export function auc(p, y) {
  const a = p.map((v, i) => [v, y[i]]).sort((b, c) => b[0] - c[0]);
  let r = 0, P = 0;
  for (let i = 0; i < a.length;) { let j = i; while (j < a.length && a[j][0] === a[i][0]) j++; for (let q = i; q < j; q++) if (a[q][1]) { r += (i + j + 1) / 2; P++; } i = j; }
  return P && P < a.length ? (r - P * (P + 1) / 2) / (P * (a.length - P)) : null;
}
/** Anteil der Stunden vor einem Ereignis, die erkannt werden, wenn in einem Zehntel aller Stunden gewarnt wird. */
export function erkannt(p, y, quote = 0.1) {
  const P = y.reduce((a, b) => a + b, 0);
  return P ? p.map((v, i) => [v, y[i]]).sort((a, b) => b[0] - a[0]).slice(0, Math.round(p.length * quote)).reduce((a, x) => a + x[1], 0) / P : null;
}
