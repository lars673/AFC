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

/** Nächste Talstation für einen Landeplatz: höchstens 15 km weg und 450 m höher oder tiefer. */
export function talwindStation(lat, lon, alt, tabelle = TALWIND) {
  let best = null;
  for (const [code, s] of Object.entries(tabelle)) {
    if (!isNum(alt) || Math.abs(s.alt - alt) > 450) continue;
    const km = haversineKm(lat, lon, s.lat, s.lon);
    if (km <= 15 && (!best || km < best.km)) best = { code, km, ...s };
  }
  return best;
}
/** Talwind zur Stunde: null, wenn er dort selten stark ist; sonst { name, tag, p, ab, stark }. monat 1 bis 12, h Ortszeit. */
export function talwindBei(s, monat, h) {
  if (!s?.std) return null;
  const tag = s.tag[monat - 1], std = s.std[monat - 1], p = Math.max(std[h - 8] ?? 0, std[h - 7] ?? 0), i = std.findIndex(x => x >= 20);
  if (tag < TALWIND_TAG && p < TALWIND_STUNDE) return null;
  return { name: s.name, tag, p, ab: i >= 0 ? i + 8 : null, stark: p >= TALWIND_STUNDE };
}
