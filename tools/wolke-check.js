#!/usr/bin/env node
// Gegenprobe «Wolke am Startplatz»: Sagt die Regel richtig voraus, ob ein Ort auf Berghöhe in der Wolke steckt?
// Wahrheit = Bergstationen der MeteoSchweiz (stündlich): in der Wolke = Luftfeuchte ab 97 % und höchstens 6 Minuten Sonne,
// frei = Feuchte unter 90 % oder mindestens 30 Minuten Sonne. Prognose = Open-Meteo-Archiv (wie der Rückblick-Test).
// Verglichen werden die alte Regel (Basis aus dem 2-m-Taupunkt) und die neue (Feuchte auf Höhe der Station) mit
// mehreren Schwellen. Wichtig ist vor allem: wie oft steckt die Station in der Wolke, und die Regel sagt «frei» (verpasst).
//
//   node tools/wolke-check.js --from 2026-03-01 --to 2026-12-14
//
// Ergebnis: Terminal und data/wolke-check-<von>-bis-<bis>.txt (+ .csv mit allen Stunden).
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { httpGet } from '../lib/http.js';
import { PL_VARS } from '../lib/openmeteo.js';
import { levelsAt } from '../lib/openmeteo.js';
import { airAt, cloudBaseMsl } from '../lib/scoring.js';
import { dewPoint } from '../lib/plan.js';
import { omTimeToMs, zurichParts, isNum } from '../lib/util.js';
import { parseCSVLine } from '../lib/stations.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const arg = k => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : null; };
const FROM = arg('from') || '2026-03-01', TO = arg('to') || '2026-12-14';
const HIST = (process.env.AFC_HISTORY_URL || 'https://historical-forecast-api.open-meteo.com').replace(/\/$/, '');
const SMN = (process.env.AFC_SMN_URL || 'https://data.geo.admin.ch').replace(/\/$/, '');
const OUT = process.env.AFC_DATA_DIR || path.join(ROOT, 'data');
/** Bergstationen von etwa 1300 bis 3000 m (Höhe der Startplätze); oberhalb 700 hPa fehlt die Feuchte. */
const CODES = ['ABO', 'ULR', 'BLA', 'ANT', 'NAP', 'CHA', 'MLS', 'GRH', 'PIL', 'GUE', 'SAE', 'WFJ', 'EGH', 'DIA'];
const SURF = ['temperature_2m', 'relative_humidity_2m', 'cloud_cover', 'cloud_cover_low'];
const THS = [80, 85, 88, 90, 92, 95];

async function json(url) {
  for (let i = 0; i < 6; i++) {
    try { return await (await httpGet(url, { accept: 'application/json', timeoutMs: 240000, retries: 0 })).json(); }
    catch (e) { if (i === 5) throw e; process.stdout.write(` (${e.message.slice(0, 40)}, warte) `); await new Promise(r => setTimeout(r, /429/.test(e.message) ? 65000 : 10000)); }
  }
}
async function text(url) { return (await httpGet(url, { timeoutMs: 120000 })).text(); }

const meta = (await text(`${SMN}/ch.meteoschweiz.ogd-smn/ogd-smn_meta_stations.csv`)).split(/\r?\n/);
const head = parseCSVLine(meta[0]), col = n => head.indexOf(n);
const ST = meta.slice(1).map(l => parseCSVLine(l)).filter(r => CODES.includes(r[col('station_abbr')]))
  .map(r => ({ code: r[col('station_abbr')], name: r[col('station_name')], alt: Number(r[col('station_height_masl')]), lat: Number(r[col('station_coordinates_wgs84_lat')]), lon: Number(r[col('station_coordinates_wgs84_lon')]) }));
console.log(`Stationen: ${ST.map(s => `${s.code} ${s.alt} m`).join(', ')}`);

// Wahrheit: stündliche Messwerte (laufendes Jahr)
const truth = new Map();
for (const s of ST) {
  const lines = (await text(`${SMN}/ch.meteoschweiz.ogd-smn/${s.code.toLowerCase()}/ogd-smn_${s.code.toLowerCase()}_h_recent.csv`)).split(/\r?\n/);
  const h = parseCSVLine(lines[0]), iT = h.indexOf('reference_timestamp'), iU = h.indexOf('ure200h0'), iS = h.indexOf('sre000h0');
  for (const l of lines.slice(1)) {
    const r = parseCSVLine(l); if (r.length < 3) continue;
    const m = /^(\d\d)\.(\d\d)\.(\d{4}) (\d\d):(\d\d)/.exec(r[iT]); if (!m) continue;
    const ms = Date.UTC(+m[3], +m[2] - 1, +m[1], +m[4]);       // Stundenwert, Zeit in UTC (Ende der Stunde)
    const u = Number(r[iU]), sun = Number(r[iS]);
    if (!isNum(u) || r[iU] === '' || r[iS] === '' || !isNum(sun)) continue;
    truth.set(s.code + '|' + (ms - 3600000), u >= 97 && sun <= 6 ? 'wolke' : (u < 90 || sun >= 30) ? 'frei' : null);
  }
  process.stdout.write('.');
}
console.log(' Messwerte geladen');

// Prognose-Archiv
const fc = {}, pl = {};
const coords = pts => `latitude=${pts.map(p => p.lat.toFixed(4)).join(',')}&longitude=${pts.map(p => p.lon.toFixed(4)).join(',')}`;
const norm = d => { const h = d?.hourly; if (!h?.time) return null; const o = { elevation: d.elevation, t: h.time.map(omTimeToMs) }; for (const k of Object.keys(h)) if (k !== 'time') o[k.replace(/_(meteoswiss_icon_seamless|icon_seamless)$/, '')] = h[k]; return o; };
for (let i = 0; i < ST.length; i += 5) {
  const ch = ST.slice(i, i + 5);
  const a = await json(`${HIST}/v1/forecast?${coords(ch)}&hourly=${SURF.join(',')}&models=meteoswiss_icon_seamless&start_date=${FROM}&end_date=${TO}&timezone=UTC`);
  const b = await json(`${HIST}/v1/forecast?${coords(ch)}&hourly=${PL_VARS.join(',')}&models=icon_seamless&start_date=${FROM}&end_date=${TO}&timezone=UTC&wind_speed_unit=kmh`);
  [].concat(a).forEach((d, k) => { fc[ch[k].code] = norm(d); });
  [].concat(b).forEach((d, k) => { pl[ch[k].code] = norm(d); });
  process.stdout.write('.');
}
console.log(' Prognosen geladen');

const rows = [], tab = {}, add = (k, st, pred, tr) => { const o = tab[k] ||= {}; const x = o[st] ||= { hit: 0, miss: 0, fa: 0, ok: 0 }; if (tr === 'wolke') pred ? x.hit++ : x.miss++; else pred ? x.fa++ : x.ok++; };
for (const s of ST) {
  const F = fc[s.code], P = pl[s.code]; if (!F || !P) continue;
  for (let i = 0; i < F.t.length; i++) {
    const ms = F.t[i], zp = zurichParts(ms);
    if (zp.hour < 8 || zp.hour > 17) continue;
    const tr = truth.get(s.code + '|' + ms); if (!tr) continue;
    const t2 = F.temperature_2m?.[i], rh2 = F.relative_humidity_2m?.[i];
    const cover = isNum(F.cloud_cover_low?.[i]) ? F.cloud_cover_low[i] : (F.cloud_cover?.[i] || 0) * 0.7;
    const base = cloudBaseMsl(t2, dewPoint(t2, rh2), F.elevation ?? s.alt);
    const j = P.t.indexOf(ms); if (j < 0) continue;
    const air = airAt(levelsAt(P, j), s.alt);
    if (!air) continue;
    const old = cover >= 30 && isNum(base) && base - s.alt < 200;
    add('alt (2-m-Taupunkt)', s.code, old, tr); add('alt (2-m-Taupunkt)', 'alle', old, tr);
    for (const th of THS) { const p = air.rh >= th && cover >= 30; add(`neu ab ${th} %`, s.code, p, tr); add(`neu ab ${th} %`, 'alle', p, tr); }
    // nur Feuchte, ohne Bedingung tiefe Bewölkung
    for (const th of [88, 92]) { const p = air.rh >= th; add(`nur Feuchte ab ${th} %`, 'alle', p, tr); }
    rows.push([s.code, zp.date, zp.hour, tr, Math.round(cover), isNum(base) ? Math.round(base - s.alt) : '', air.rh].join(';'));
  }
}
const pct = (a, b) => (b ? Math.round(100 * a / b) + ' %' : '–');
const out = [`Gegenprobe Wolke am Ort, ${FROM} bis ${TO}, 8–17 Uhr. Wahrheit: Station in der Wolke (Feuchte >= 97 %, Sonne <= 6 min) oder frei.`, '',
  'Regel                    | Wolke erkannt | verpasst (gefährlich) | Fehlalarm (zu streng) | Stunden in Wolke / frei'];
for (const [k, o] of Object.entries(tab)) { const x = o.alle; if (!x) continue; out.push(`${k.padEnd(24)} | ${pct(x.hit, x.hit + x.miss).padStart(6)} | ${String(x.miss).padStart(5)} (${pct(x.miss, x.hit + x.miss)}) | ${String(x.fa).padStart(5)} (${pct(x.fa, x.fa + x.ok)} der freien) | ${x.hit + x.miss} / ${x.fa + x.ok}`); }
out.push('', 'Je Station (verpasst / Fehlalarm), alt und neu ab 90 %:');
for (const s of ST) { const a = tab['alt (2-m-Taupunkt)']?.[s.code], n = tab['neu ab 90 %']?.[s.code]; if (a && n) out.push(`  ${s.code} ${s.alt} m: alt ${a.miss}/${a.fa}, neu ${n.miss}/${n.fa} (Wolkenstunden ${a.hit + a.miss})`); }
const stamp = `${FROM}-bis-${TO}`;
await fs.mkdir(OUT, { recursive: true });
await fs.writeFile(path.join(OUT, `wolke-check-${stamp}.txt`), out.join('\n') + '\n');
await fs.writeFile(path.join(OUT, `wolke-check-${stamp}.csv`), 'code;date;hour;truth;lowcover;oldMargin;rhAt\n' + rows.join('\n') + '\n');
console.log(out.join('\n'));
