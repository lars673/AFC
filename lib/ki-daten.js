// Gemeinsame Bausteine der Wetter-KI für das Lernen (tools/ki/lernen.mjs) und den Betrieb (server.js): Zeit und
// grossräumige Lage gleich gerechnet, damit die KI im Betrieb dieselben Eingaben sieht wie beim Lernen.
import { isNum, zurichParts } from './util.js';

const zeitCache = new Map();
/** Stunde (Ortszeit Zürich) und Tag im Jahr für einen Zeitpunkt (volle Stunde). */
export function zeitVon(ms) {
  let z = zeitCache.get(ms);
  if (!z) {
    const p = zurichParts(ms), d = Date.parse(p.date + 'T00:00:00Z');
    z = { stunde: p.hour, tagImJahr: Math.floor((d - Date.UTC(Number(p.date.slice(0, 4)), 0, 1)) / 86400000) + 1, datum: p.date };
    if (zeitCache.size > 200000) zeitCache.clear();
    zeitCache.set(ms, z);
  }
  return z;
}
/** Föhn- und Bisedruck aus dem Luftdruck (auf Meereshöhe) in Lugano, Kloten und Genf: wie lib/regional.js. */
export function druckLage(lug, klo, gve) {
  return { foehn: isNum(lug) && isNum(klo) ? lug - klo : null, bise: isNum(klo) && isNum(gve) ? klo - gve : null };
}
/** Stunden, die für Piloten zählen (Ortszeit): gelernt und geprüft wird nur hier. */
export const KI_VON = 7, KI_BIS = 20;
