// Windmessungen in der Höhe vom SLF (WSL-Institut für Schnee- und Lawinenforschung), Messnetz IMIS, CC BY 4.0.
// Alle 30 Minuten, meist 10 bis 25 Minuten später abrufbar, einzelne Stationen bis 90. Wind ist das 30-Minuten-Mittel, die Böe der höchste
// 5-Sekunden-Wert. Das SLF liefert m/s, AFC rechnet überall in km/h.
//
// AFC zeigt die Werte (Karte, Messkarten, «Wind jetzt») und nutzt sie auf Wunsch im Rückblick-Test als Messung am Berg.
// Der Score nutzt sie NICHT: Jede Bergstation aus den anderen vorhergesagt (Saison 2026, 1.3.–13.12.) wurde der
// Böenfehler mit SLF grösser statt kleiner (9.5 -> 10.0 km/h). «Wind jetzt» wurde besser (Stärke 5.7 -> 5.3 km/h).
import { httpGet } from './http.js';
import { isNum, toIsoTime } from './util.js';
import { regionVon } from './regionen.js';

// Berner Oberland: gilt, solange die Stationsliste des SLF (slfListe) noch nicht geladen ist oder ausfällt.
export const SLF_STATIONS = Object.fromEntries([
  ['ELS1', 'Elsighorn', 46.53469, 7.63964, 2340], ['MAN1', 'Männlichen', 46.61812, 7.93807, 2341],
  ['ADE3', 'Lavey-Sattligrat', 46.47553, 7.49014, 2355], ['SWM1', 'Schwarzmönch', 46.55137, 7.92754, 2673],
  ['SCH1', 'Schilthorn', 46.55731, 7.8352, 2996], ['GUT1', 'Bänzlauistock', 46.69252, 8.27798, 2528],
  ['ROA1', 'Brienzer Rothorn', 46.78712, 8.04692, 2348], ['FAE1', 'Albristhorn', 46.49712, 7.48934, 2761],
  ['GAN1', 'Sackhorn', 46.43968, 7.76625, 3193], ['LAU1', 'Lauenehore', 46.44021, 7.3545, 2476],
  ['PLD2', 'Primelod', 46.42636, 7.25062, 2050]
].map(([code, name, lat, lon, alt]) => [code, { code, name, lat, lon, alt, src: 'SLF' }]));

/** So alt darf ein SLF-Wert sein und gilt noch als aktuell (Takt 30 Minuten plus Verzug). */
export const SLF_MAX_AGE = 75;
const FROZEN_ROWS = 4;
const kmh = v => { const n = v === '' || v == null ? NaN : Number(v); return Number.isFinite(n) && n >= 0 && n <= 70 ? Math.round(n * 36) / 10 : null; };
const num = v => { const n = v === '' || v == null ? NaN : Number(v); return Number.isFinite(n) ? n : null; };

/** Eine Zeile (JSON der Schnittstelle oder CSV) -> { time, wind, gust, dir, temp } in km/h, sonst null. */
export function slfRow(r) {
  const time = toIsoTime(String(r.measure_date || '').replace(' ', 'T')), wind = kmh(r.VW_30MIN_MEAN);
  if (!time || wind == null) return null;
  const gust = kmh(r.VW_30MIN_MAX), dir = num(r.DW_30MIN_MEAN);
  return { time, wind, gust: gust != null && gust >= wind ? gust : null, dir: dir != null && dir >= 0 && dir <= 360 && wind > 0 ? dir : null, temp: num(r.TA_30MIN_MEAN) };
}

/** Vereister Windmesser: 2 Stunden und länger kein Hauch, auch keine Böe. Solche Werte sind keine Windstille. */
export function dropFrozen(rows) {
  const s = rows.slice().sort((a, b) => (a.time < b.time ? -1 : 1)), out = [];
  for (let i = 0; i < s.length;) {
    let j = i;
    while (j < s.length && s[j].wind === 0 && !(s[j].gust > 0)) j++;
    if (j === i) { out.push(s[i++]); continue; }
    if (j - i < FROZEN_ROWS) out.push(...s.slice(i, j));
    i = j;
  }
  return out;
}

/** Adresse des SLF. Mit umgeleiteter MeteoSchweiz (Tests) nur, wenn auch das SLF umgeleitet ist: kein Abruf ins echte Netz. */
const base = (key, real) => (process.env[key] ?? (process.env.AFC_SMN_URL ? '' : real)).replace(/\/$/, '');
export const slfOn = () => !!base('AFC_SLF_URL', 'x');

/**
 * Windstationen des SLF in der ganzen Schweiz aus der Stationsliste der Schnittstelle: Grat- und Gipfelstationen (WIND) und
 * FlowCapt-Masten. Die Schneestationen (SNOW_*) stehen absichtlich windgeschützt in Mulden, ihr Wind sagt fürs Fliegen
 * wenig aus. -> { CODE: { code, name, lat, lon, alt, src } } oder null, wenn die Liste unbrauchbar ist.
 */
export function slfListe(d) {
  const out = {};
  for (const x of Array.isArray(d) ? d : []) {
    if (!['WIND', 'FLOWCAPT'].includes(x?.type) || !/^[A-Z0-9]{3,5}$/.test(x.code) || ![x.lat, x.lon, x.elevation].every(isNum) || !regionVon(x.lat, x.lon)) continue;
    out[x.code] = { code: x.code, name: String(x.label || x.code).slice(0, 40), lat: Math.round(x.lat * 1e5) / 1e5, lon: Math.round(x.lon * 1e5) / 1e5, alt: Math.round(x.elevation), src: 'SLF' };
  }
  return Object.keys(out).length >= 5 ? out : null;
}
const hole = async (url, pfad) => (await httpGet(`${url}/public/api/imis/${pfad}`, { accept: 'application/json', retries: 0 })).json();
export async function fetchSlfListe() {
  const url = base('AFC_SLF_URL', 'https://measurement-api.slf.ch');
  return url ? slfListe(await hole(url, 'stations')) : null;
}
/** Letzte 24 Stunden aller Stationen in einem Abruf (gepackt rund 350 kB), nur die gewünschten Codes. -> [{ code, time, wind, gust, dir, temp }] */
export async function fetchSlf(codes = Object.keys(SLF_STATIONS)) {
  const url = base('AFC_SLF_URL', 'https://measurement-api.slf.ch'), by = new Map(codes.map(c => [c, []]));
  if (!url) return [];
  for (const x of await hole(url, 'measurements')) { const r = by.has(x?.station_code) && slfRow(x); if (r) by.get(x.station_code).push(r); }
  const rows = [...by].flatMap(([code, rs]) => dropFrozen(rs).map(r => ({ code, ...r })));
  if (!rows.length) throw new Error('SLF: keine Station liefert Werte');
  return rows;
}

/** Halbstundenwerte -> volle Stunden wie bei der MeteoSchweiz: Mittel des Winds, höchste Böe. Map ms -> { wind, gust, dir } */
export function slfHours(rows) {
  const by = new Map(rows.map(r => [Date.parse(r.time), r])), out = new Map();
  for (const [ms, b] of by) {
    if (ms % 3600000) continue;
    const a = by.get(ms - 1800000), g = [a?.gust, b.gust].filter(isNum);
    out.set(ms, { wind: a ? (a.wind + b.wind) / 2 : b.wind, gust: g.length ? Math.max(...g) : null, dir: b.dir, precip: null, qff: null });
  }
  return out;
}

/** Verlauf einer Station ab «from» aus der CSV-Datei des SLF (bis 50 MB seit den 1990er-Jahren): nur das Ende laden. */
export async function slfHistory(code, from, to) {
  const url = base('AFC_SLF_HIST_URL', 'https://measurement-data.slf.ch');
  if (!url) throw new Error('SLF-Verlauf ausgeschaltet');
  const file = `${url}/imis/data/by_station/${code}.csv`, bytes = Math.ceil((Date.now() - from) / 86400000 + 3) * 48 * 110;
  const get = async range => (await httpGet(file, { accept: 'text/csv', timeoutMs: 60000, headers: { Range: range } })).text();
  const head = (await get('bytes=0-400')).split(/\r?\n/)[0].replace(/^\uFEFF/, '').split(',').map(s => s.trim());
  if (!head.includes('VW_30MIN_MEAN')) throw new Error(`${code}: Spalten nicht erkannt`);
  const rows = [];
  for (const line of (await get(`bytes=-${bytes}`)).split(/\r?\n/)) {
    if (!line.startsWith(code + ',')) continue;
    const c = line.split(','), r = slfRow(Object.fromEntries(head.map((h, i) => [h, c[i]]))), ms = r && Date.parse(r.time);
    if (r && ms >= from && ms <= to) rows.push(r);
  }
  return slfHours(dropFrozen(rows));
}
