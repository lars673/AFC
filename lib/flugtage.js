// Flugtage: Wie viele Piloten an einem Tag in einem Gebiet geflogen sind, und was das über das Wetter sagt.
// Idee von Lars (28.12.2026): «Bei diesem Wetter sind so viele geflogen.» Aber an einem Werktag fliegen weniger als am
// Wochenende, an Feiertagen oder in den Ferien. Darum vergleicht AFC einen Tag nur mit Tagen derselben Art.
//
// Gezählt wird aus dem Open Glider Network (nur wer ein sendendes Gerät hat, also immer weniger als wirklich fliegen).
// Gespeichert wird nur die Zahl pro Gebiet und Tag. Die Geräte werden mit einem Tagesschlüssel unkenntlich gemacht, nur
// bis zum Tagesende gehalten (damit niemand doppelt zählt) und dann gelöscht.
//
// WICHTIG: Das ist reine Beobachtung. Sie fliesst nicht in den Score und darf nie eine Warnung abschwächen: Dass viele
// fliegen, heisst nicht, dass es sicher ist.
// Alles hier ist rein (keine Datenbank, kein Netz), damit es sich genau testen lässt.
import crypto from 'node:crypto';
import { haversineKm } from './util.js';
import { zoneVon } from './wetterzonen.js';

export const NAH_KM = 5;            // so nah an einem Startplatz zählt ein Pilot zu dessen Gebiet
export const MIN_TAGE = 5;          // ab so vielen Tagen gleicher Art ist ein Vergleich aussagekräftig

/** Gebiet eines Piloten: Gebiet des nächsten Startplatzes in 5 km (Berner Oberland), sonst die Wetterzone ('zone:wallis'). */
export function gebietVon(lat, lon, starts = []) {
  let best = null, bd = Infinity;
  for (const s of starts) {
    const d = haversineKm(lat, lon, s.lat, s.lon);
    if (d < bd) { bd = d; best = s; }
  }
  if (best && bd <= NAH_KM && best.area) return best.area;
  const z = zoneVon(lat, lon);
  return z ? `zone:${z}` : null;
}

/** Unkenntliche Tageskennung eines Geräts. Der Schlüssel gilt einen Tag; am nächsten Tag lässt sich nichts mehr zuordnen. */
export const tagesKennung = (salt, id) => crypto.createHash('sha256').update(`${salt}|${id}`).digest('hex').slice(0, 16);

/** Ostersonntag (Gauss/Meeus), Monat 1-basiert. */
export function ostern(jahr) {
  const a = jahr % 19, b = Math.floor(jahr / 100), c = jahr % 100, d = Math.floor(b / 4), e = b % 4;
  const f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const monat = Math.floor((h + l - 7 * m + 114) / 31), tag = ((h + l - 7 * m + 114) % 31) + 1;
  return new Date(Date.UTC(jahr, monat - 1, tag));
}
const iso = d => d.toISOString().slice(0, 10);
const plus = (d, n) => new Date(d.getTime() + n * 86400000);

/** Feiertage im Kanton Bern (wie in den meisten Kantonen der Deutschschweiz). -> Map 'YYYY-MM-DD' -> Name */
export function feiertage(jahr) {
  const o = ostern(jahr), m = new Map([
    [`${jahr}-01-01`, 'Neujahr'], [`${jahr}-01-02`, 'Berchtoldstag'], [`${jahr}-08-01`, 'Bundesfeier'],
    [`${jahr}-12-25`, 'Weihnachten'], [`${jahr}-12-26`, 'Stephanstag']
  ]);
  m.set(iso(plus(o, -2)), 'Karfreitag'); m.set(iso(plus(o, 1)), 'Ostermontag');
  m.set(iso(plus(o, 39)), 'Auffahrt'); m.set(iso(plus(o, 50)), 'Pfingstmontag');
  return m;
}

/**
 * Schulferien, ungefähr: Die Daten sind je Gemeinde und Kanton verschieden, und die Piloten kommen aus der ganzen Schweiz.
 * 'ja' = fast überall Ferien (Weihnachten, Sommer), 'teils' = in vielen Kantonen (Sport, Frühling, Herbst), sonst null.
 */
export function ferien(datum) {
  const d = new Date(`${datum}T12:00:00Z`), j = d.getUTCFullYear(), md = datum.slice(5);
  if (md >= '12-22' || md <= '01-04') return 'ja';
  if (md >= '07-06' && md <= '08-09') return 'ja';
  if ((md >= '06-29' && md < '07-06') || (md > '08-09' && md <= '08-16')) return 'teils';
  if (md >= '01-31' && md <= '03-08') return 'teils';                   // Sportferien, je Kanton eine bis zwei Wochen
  if (md >= '09-26' && md <= '10-25') return 'teils';                   // Herbstferien
  const o = ostern(j);
  if (d >= plus(o, -14) && d <= plus(o, 15)) return 'teils';             // Frühlingsferien rund um Ostern
  return null;
}

/** Art des Tages. klasse: 'frei' (Wochenende, Feiertag), 'ferien' (Werktag in den Sommer- oder Weihnachtsferien), 'werktag'. */
export function tagesart(datum) {
  const d = new Date(`${datum}T12:00:00Z`), wd = (d.getUTCDay() + 6) % 7;   // 0 = Montag
  const feiertag = feiertage(d.getUTCFullYear()).get(datum) || null, fe = ferien(datum);
  const klasse = wd >= 5 || feiertag ? 'frei' : fe === 'ja' ? 'ferien' : 'werktag';
  return { wd, wochenende: wd >= 5, feiertag, ferien: fe, klasse };
}

const median = a => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const r1 = v => (v == null ? null : Math.round(v * 10) / 10);
const urteil = afc => (afc === 'Start' || afc === 'Prüfen' || afc === 'Nein' ? afc : 'ohne');

/**
 * Auswertung. rows: [{ date, area, pilots, score?, afc? }] (afc = was AFC am Morgen sagte).
 * -> { gebiete: [{ area, tage, klassen: { frei|ferien|werktag: { tage, median, urteile: { Start: {tage, median}, ... } } } }],
 *      tage: [{ date, area, pilots, klasse, ueblich, verhaeltnis }], bereit, imScore: false }
 * ueblich = Median der Piloten an Tagen derselben Art im selben Gebiet; verhaeltnis = pilots / ueblich (ab MIN_TAGE Tagen).
 */
export function auswerten(rows = []) {
  const by = new Map();
  for (const r of rows) {
    if (!r?.area || !r.date || !Number.isFinite(r.pilots)) continue;
    const t = tagesart(r.date);
    if (!by.has(r.area)) by.set(r.area, []);
    by.get(r.area).push({ ...r, klasse: t.klasse, urteil: urteil(r.afc) });
  }
  const gebiete = [], tage = [];
  for (const [area, rs] of by) {
    const klassen = {};
    for (const k of ['frei', 'ferien', 'werktag']) {
      const ks = rs.filter(r => r.klasse === k);
      if (!ks.length) continue;
      const urteile = {};
      for (const u of ['Start', 'Prüfen', 'Nein', 'ohne']) {
        const us = ks.filter(r => r.urteil === u);
        if (us.length) urteile[u] = { tage: us.length, median: r1(median(us.map(r => r.pilots))) };
      }
      klassen[k] = { tage: ks.length, median: r1(median(ks.map(r => r.pilots))), urteile };
    }
    gebiete.push({ area, tage: rs.length, klassen });
    for (const r of rs) {
      const k = klassen[r.klasse], ueblich = k.tage >= MIN_TAGE ? k.median : null;
      tage.push({ date: r.date, area, pilots: r.pilots, klasse: r.klasse, afc: r.afc ?? null, ueblich, verhaeltnis: ueblich ? r1(r.pilots / ueblich) : null });
    }
  }
  gebiete.sort((a, b) => b.tage - a.tage || a.area.localeCompare(b.area));
  tage.sort((a, b) => b.date.localeCompare(a.date) || a.area.localeCompare(b.area));
  const bereit = gebiete.some(g => Object.values(g.klassen).filter(k => k.tage >= MIN_TAGE).length >= 2);
  return { gebiete, tage, bereit, imScore: false };
}
