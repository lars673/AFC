// Regelmässig starker Talwind (13.4): In einigen Tälern bläst der Talwind an schönen Nachmittagen so stark, dass Landen
// gefährlich wird, und die Prognose unterschätzt ihn dort. lib/talwind.json sagt aus Messungen der MeteoSchweiz 2020 bis
// 2025, wie oft das an jeder Station vorkommt (tools/zonen-messungen.js --talwind). Die Regel macht einen Score nur
// vorsichtiger, nie besser. Sie gilt in den Wetterzonen ausserhalb des Berner Oberlands.
import { readFileSync } from 'node:fs';
import { haversineKm, isNum } from './util.js';

export const TALWIND = JSON.parse(readFileSync(new URL('./talwind.json', import.meta.url), 'utf8'));
/** Ab diesem Anteil Tage im Monat mit Böen ab 45 km/h gilt ein Tal als windig (das Berner Oberland liegt meist darunter). */
export const TALWIND_TAG = 8;
/** Ab diesem Anteil Tage mit Böen ab 37 km/h in der Stunde des Flugs oder der nächsten ist mit starkem Talwind zu rechnen. */
export const TALWIND_STUNDE = 40;

/**
 * Talstation für einen Landeplatz: höchstens 15 km weg und 450 m höher oder tiefer. Ohne Landeplatz (alt null) zählt eine
 * Station im Tal unter dem Start (startAlt). Sind mehrere fast gleich nah (bis 3 km weiter), gilt die windigste davon:
 * An Talmündungen weiss man nicht, welches Tal bläst.
 */
export function talwindStation(lat, lon, alt, startAlt = null, tabelle = TALWIND) {
  const nah = Object.entries(tabelle).map(([code, s]) => ({ code, km: haversineKm(lat, lon, s.lat, s.lon), ...s }))
    .filter(s => s.km <= 15 && (isNum(alt) ? Math.abs(s.alt - alt) <= 450 : isNum(startAlt) && s.alt <= startAlt - 300)).sort((a, b) => a.km - b.km);
  const max = s => Math.max(...s.tag);
  return nah.filter(s => s.km <= nah[0].km + 3).sort((a, b) => max(b) - max(a) || a.km - b.km)[0] || null;
}
/** Talwind zur Stunde: null, wenn er dort selten stark ist; sonst { name, tag, p, ab, stark }. monat 1 bis 12, h Ortszeit. */
export function talwindBei(s, monat, h) {
  if (!s?.std) return null;
  const tag = s.tag[monat - 1], std = s.std[monat - 1], p = Math.max(std[h - 8] ?? 0, std[h - 7] ?? 0), i = std.findIndex(x => x >= 20);
  if (tag < TALWIND_TAG && p < TALWIND_STUNDE) return null;
  return { name: s.name, tag, p, ab: i >= 0 ? i + 8 : null, stark: p >= TALWIND_STUNDE };
}

/**
 * Passwind: An einigen Pässen und Hochtälern folgt auf einen ruhigen Morgen oft ein stürmischer Nachmittag, auch ohne
 * Föhn und Bise (Grosser St. Bernhard, Engadin, Andermatt). Die Prognose rechnet das zu schwach.
 * lib/passwind.json zählt es aus Messungen 2020 bis 2025 (tools/zonen-messungen.js --passwind).
 */
export const PASSWIND = JSON.parse(readFileSync(new URL('./passwind.json', import.meta.url), 'utf8'));
/** Ab diesem Anteil der ruhigen Morgen mit starkem Nachmittag (jeder vierte) wird gewarnt. */
export const PASSWIND_TAG = 25;
/** Bergstation auf Höhe des Startplatzes: höchstens 15 km weg und 450 m höher oder tiefer. */
export function passwindStation(lat, lon, alt, tabelle = PASSWIND) {
  if (!isNum(alt)) return null;
  return Object.entries(tabelle).map(([code, s]) => ({ code, km: haversineKm(lat, lon, s.lat, s.lon), ...s }))
    .filter(s => s.km <= 15 && Math.abs(s.alt - alt) <= 450).sort((a, b) => a.km - b.km)[0] || null;
}
/** null, wenn starker Nachmittagswind dort in diesem Monat selten ist; sonst { name, tag, ab }. monat 1 bis 12. */
export function passwindBei(s, monat) {
  const tag = s?.tag[monat - 1] ?? 0;
  return tag >= PASSWIND_TAG ? { name: s.name, tag, ab: s.ab[monat - 1] } : null;
}
