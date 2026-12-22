// Wetterquelle für den Score: Open-Meteo (bisher) oder MeteoSchweiz direkt (Ziel: ohne Open-Meteo).
// Umgestellt wird erst, wenn der Vergleich zeigt, dass MeteoSchweiz direkt keinen zusätzlichen gefährlichen Fall bringt.
// Dafür rechnet AFC jeden Morgen und jeden Vorabend den Tag mit beiden Quellen, zur selben Zeit und mit denselben Regeln,
// und prüft danach beide gegen dieselbe Messung (Regeln wie bei der Trefferquote, lib/treffer.js).
// Alles hier ist rein (keine Datenbank, kein Netz), damit es sich genau testen lässt.
import { judge, klass } from './treffer.js';

/** So viele Tage mit Messung braucht es mindestens für ein Urteil. */
export const MIN_TAGE = 14;
/** Älter als das zählt ein Lauf von MeteoSchweiz direkt nicht mehr als frisch (neu alle 3 bzw. 6 Stunden, 2 bis 3 Stunden später da). */
export const MS_FRISCH = 9 * 3600000;

/** Zeitpunkt des neusten Laufs (ms). Der Abruf allein sagt nichts über das Alter: Er kann einen alten Lauf aus dem Speicher liefern. */
export const laufVon = ms => Math.max(ms?.ms?.ch1 || 0, ms?.ms?.ch2 || 0);

/**
 * Welche Prognose der Score nimmt. modus 'om' (Standard) oder 'ms'. Bei 'ms' bleibt Open-Meteo die Reserve, solange
 * MeteoSchweiz direkt fehlt oder alt ist. Der zweite Blick mit ECMWF kommt direkt aus den offenen Daten (ec, lib/ecmwf.js),
 * sonst von Open-Meteo, wenn er dort frisch ist.
 */
export function waehleRaw({ om = null, ms = null, ec = null, modus = 'om', now = Date.now() } = {}) {
  if (modus !== 'ms') return om;
  const lauf = laufVon(ms), alt = now - lauf;
  if (alt > MS_FRISCH) return !ms || (om && now - (om.fetchedAt || 0) < alt) ? om : { ...ms, fetchedAt: lauf };   // alter Lauf: die App zeigt sein wahres Alter
  return mitEcmwf(ms, om, now, ec);
}

/** MeteoSchweiz direkt, ergänzt um ECMWF: direkt (Lauf bis 18 Stunden alt) oder aus der Open-Meteo-Prognose (bis 12 Stunden alt). Ändert die Vorlagen nicht. */
export function mitEcmwf(ms, om, now = Date.now(), ec = null) {
  const direkt = ec?.byId && now - ec.ref <= 18 * 3600000 ? ec.byId : null;
  if (!ms || (!direkt && (!om || now - (om.fetchedAt || 0) > 12 * 3600000))) return ms;
  const areas = {};
  for (const [id, a] of Object.entries(ms.areas || {})) areas[id] = { ...a, ecmwf: gleicheStunden(direkt ? direkt[id] : om.areas?.[id]?.ecmwf, a.sea?.t) };
  return { ...ms, areas };
}
/** Legt eine Reihe auf eine andere Zeitachse (die Achsen beginnen nicht immer am gleichen Tag). Fehlende Stunden bleiben leer. */
export function gleicheStunden(reihe, t) {
  if (!reihe?.t || !t) return null;
  if (reihe.t.length === t.length && reihe.t[0] === t[0]) return reihe;
  const wo = new Map(reihe.t.map((x, i) => [x, i])), out = { ...reihe, t };
  for (const [k, v] of Object.entries(reihe)) if (k !== 't' && Array.isArray(v)) out[k] = t.map(x => v[wo.get(x)] ?? null);
  return out;
}

const leer = () => ({ n: 0, passt: 0, gefaehrlich: 0, zuStreng: 0 });
/**
 * Beide Quellen gegen die Messung. rows: [{ date, area, areaName, kind, om, ms, station, ogn }] mit den Scores beider Quellen.
 * Das Urteil der Piloten zählt hier nicht: Es gilt dem Score, den sie gesehen haben, also immer nur der einen Quelle.
 * -> { days, minDays, n, om, ms, neuGefaehrlich: [..], entschaerft, anders, verdict }
 * verdict: 'sammelt' | 'bereit' (kein zusätzlicher gefährlicher Fall) | 'nein' (mindestens einer)
 */
export function vergleicheScores(rows = [], { minDays = MIN_TAGE } = {}) {
  const om = leer(), ms = leer(), neu = [], tage = new Set();
  let entschaerft = 0, anders = 0, n = 0;
  for (const r of rows) {
    if (r.om == null || r.ms == null) continue;
    const a = judge({ score: r.om, station: r.station, ogn: r.ogn }), b = judge({ score: r.ms, station: r.station, ogn: r.ogn });
    if (!a || !b) continue;
    n++; tage.add(r.date);
    for (const [z, j] of [[om, a], [ms, b]]) { z.n++; if (j.outcome in z) z[j.outcome]++; }
    if (klass(r.om) !== klass(r.ms)) anders++;
    if (b.outcome === 'gefaehrlich' && a.outcome !== 'gefaehrlich') neu.push({ date: r.date, area: r.areaName || r.area, kind: r.kind, om: Math.round(r.om), ms: Math.round(r.ms), why: r.station?.why || [] });
    if (a.outcome === 'gefaehrlich' && b.outcome !== 'gefaehrlich') entschaerft++;
  }
  return { days: tage.size, minDays, n, om, ms, neuGefaehrlich: neu, entschaerft, anders, verdict: neu.length ? 'nein' : tage.size < minDays ? 'sammelt' : 'bereit' };
}
