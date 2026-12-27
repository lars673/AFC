// «Ähnliche Tage» der Wetter-KI (Idee von Lars, 24.12.2026): An welchen früheren Tagen sah das Wetter am Morgen gleich
// aus, und wie stark wurde der Wind dann wirklich? Verglichen wird, was um 6 Uhr UTC gemessen ist: Föhn- und Bisedruck,
// Luftdruck und seine Änderung, Höhenwind auf dem Jungfraujoch und dem Gütsch, die Böe am Ort und die Jahreszeit.
// Das ist eine zweite Meinung neben der Prognose, nie die einzige: der Median trifft normale Tage gut, zeigt aber
// seltene starke Böen zu tief. Darum gibt es einen Zuschlag (tools/ki/aehnlich.mjs wählt und prüft ihn).
// Alles hier ist rein (keine Datenbank, kein Netz).
import { isNum } from './util.js';

const RAD = Math.PI / 180, DAY = 86400000;
export const AEHNLICH_UTC = 6;     // Stunde (UTC), deren Messungen den Morgen beschreiben
export const NACHBARN = 30, MIN_WERTE = 20;
export const TAG_NF = 13;          // Zahl der Merkmale je Tag

/**
 * Merkmale eines Morgens, so gewichtet, dass der gewöhnliche Abstand passt. m: { lug, klo, gve } Druck (hPa) jetzt,
 * { lug6, klo6, gve6 } vor 6 Stunden, klo12 vor 12 Stunden, jun und gue { w, d }, g Böe am Ort. Fehlt etwas: null.
 */
export function tagMerkmale(m, ms) {
  const uv = s => (isNum(s?.w) && isNum(s?.d) ? [0.15 * s.w * Math.sin(s.d * RAD), 0.15 * s.w * Math.cos(s.d * RAD)] : [NaN, NaN]);
  const fo = m.lug - m.klo, bi = m.klo - m.gve, j = 2 * Math.PI * (ms / DAY % 365.25) / 365.25;
  const x = [2 * fo, fo - (m.lug6 - m.klo6), 2 * bi, bi - (m.klo6 - m.gve6), 0.4 * (m.klo - 1018), 0.6 * (m.klo - m.klo12),
    ...uv(m.jun), ...uv(m.gue), 2.5 * Math.sin(j), 2.5 * Math.cos(j), 0.2 * m.g];
  return [m.lug, m.klo, m.gve, m.lug6, m.klo6, m.gve6, m.klo12, m.g].every(isNum) && x.every(Number.isFinite) ? x : null;
}
/** Die k ähnlichsten Tage aus F (Float32Array, je Tag TAG_NF Werte, erster Wert NaN = Tag fehlt), nur Tage vor bis. */
export function aehnlicheTage(F, x, bis, k = NACHBARN) {
  const ab = new Float64Array(k).fill(Infinity), tag = new Int32Array(k).fill(-1);
  for (let e = 0; e < bis; e++) {
    const o = e * TAG_NF;
    if (Number.isNaN(F[o])) continue;
    let s = 0;
    for (let f = 0; f < TAG_NF && s < ab[k - 1]; f++) { const z = x[f] - F[o + f]; s += z * z; }
    if (!(s < ab[k - 1])) continue;
    let a = k - 1;
    while (a > 0 && ab[a - 1] > s) { ab[a] = ab[a - 1]; tag[a] = tag[a - 1]; a--; }
    ab[a] = s; tag[a] = e;
  }
  return [...tag].filter(t => t >= 0);
}
/** Median der Messungen (gleiche Stunde) an den ähnlichen Tagen, null bei zu wenig Werten. */
export function medianVon(werte) {
  const v = werte.filter(x => isNum(x)).sort((a, b) => a - b);
  return v.length >= MIN_WERTE ? v[v.length >> 1] : null;
}
/**
 * Böen aus KI und ähnlichen Tagen: Anteil je Lage plus Zuschlag. nieTiefer (Föhn, Bise, Starkwind): nie unter heute.
 * Ohne ähnliche Tage bleibt der Wert von heute. Nie unter dem Mittelwind.
 */
export function mischeBoeen({ ki, aehnlich, heute, w }, { anteil = 0, zuschlag = 0, nieTiefer = false } = {}) {
  if (!isNum(ki) || !isNum(aehnlich)) return heute ?? ki ?? null;
  const g = Math.max(ki + anteil * (aehnlich - ki) + zuschlag, isNum(w) ? w : 0);
  return nieTiefer && isNum(heute) ? Math.max(g, heute) : g;
}
