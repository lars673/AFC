#!/usr/bin/env node
// Rückblick-Test: Rechnet AFC mit archivierten Prognosen für vergangene Tage durch und vergleicht
// das Urteil mit dem, was die MeteoSchweiz-Stationen tatsächlich gemessen haben.
//
//   node tools/backtest.js              letzte 45 Tage
//   node tools/backtest.js --days 90
//   node tools/backtest.js --from 2026-08-01 --to 2026-09-30
//   node tools/backtest.js --zone wallis   eine andere Wetterzone (lib/wetterzonen.js) mit den Startplätzen des SHV
//   node tools/backtest.js --zone wallis --nur-laden   nur Prognosen und Messungen holen und zwischenspeichern
//   node tools/backtest.js --slf        Wind am Berg zusätzlich gegen die SLF-Bergstationen prüfen
//
// Ergebnis: Zusammenfassung im Terminal und in data/backtest-<datum>.txt, Einzelwerte in data/backtest-<datum>.csv.
//
// Grenzen: Das Open-Meteo-Archiv enthält die jeweils kürzesten Vorhersagen (wenige Stunden voraus). Getestet
// wird also die Bewertungslogik, nicht wie gut eine Prognose von gestern für heute war. Die «Wahrheit» kommt von
// Talstationen; Wind am Startplatz misst niemand. Ein Ergebnis ist ein Hinweis, kein Urteil.
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { httpGet, openMeteoUsage, openMeteoBlocked } from '../lib/http.js';
// Verbrauch am Schluss melden (der Server zählt ihn zum Tageskontingent)
process.on('exit', () => { const c = openMeteoUsage().calls; if (c) process.stderr.write(`\nAFC_OM_CALLS ${c}\n`); });
import { PlanModel, areasOf, isRanked, REF_POINT, FOEHN_POINTS } from '../lib/plan.js';
import { CORE_STATIONS, parseCSVLine, loadStationList } from '../lib/stations.js';
import { SLF_STATIONS, slfHistory } from '../lib/slf.js';
import { regionalFromObs } from '../lib/regional.js';
import { biseLevel } from '../lib/scoring.js';
import { zoneById, zonenPlaetze, regionalFuerZone } from '../lib/wetterzonen.js';
import { parsePlaetze, zuordnen } from '../lib/shvplaetze.js';
import { PL_VARS } from '../lib/openmeteo.js';
import { stationLearn, simplifyLearned, pressureLearn, modelLearn, STATION_DAYS, PRESSURE_DAYS, boeDerStunde } from '../lib/learn.js';
import { existsSync } from 'node:fs';
import { omTimeToMs, zurichParts, haversineKm, isNum, repairGusts } from '../lib/util.js';

import * as WN from '../lib/wn.js';
import { personalLevel, learnPersonal } from '../lib/personal.js';
import { LEVELS } from '../lib/scoring.js';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const HIST = (process.env.AFC_HISTORY_URL || 'https://historical-forecast-api.open-meteo.com').replace(/\/$/, '');
const SMN = (process.env.AFC_SMN_URL || 'https://data.geo.admin.ch').replace(/\/$/, '');
const DAY = 86400000;
const OUT = process.env.AFC_DATA_DIR ? path.resolve(process.env.AFC_DATA_DIR) : path.join(ROOT, 'data');

/* ---------------------------------------------------------------- Argumente */
const arg = k => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : null; };
const today = new Date(); today.setUTCHours(0, 0, 0, 0);
const to = arg('to') ? Date.parse(arg('to')) : today.getTime() - DAY;
const from = arg('from') ? Date.parse(arg('from')) : to - (Number(arg('days') || 45) - 1) * DAY;
if (!(to >= from)) { console.error('Zeitraum ungültig'); process.exit(1); }
const ymd = ms => new Date(ms).toISOString().slice(0, 10);
// --zone: Regeln, Stationen und Startplätze einer anderen Wetterzone; ohne Angabe wie bisher das Berner Oberland
const ZONE = arg('zone') ? zoneById(arg('zone')) : null;
if (arg('zone') && !ZONE) { console.error(`Zone unbekannt: ${arg('zone')}`); process.exit(1); }
const REF = ZONE ? ZONE.ref : REF_POINT, ZTAG = ZONE ? ZONE.id + '-' : '', FVZ = ZONE?.nord ? -1 : 1;
// Abrufgewicht pro Minute: 400 reicht für einen Lauf; für viele Zonen nacheinander --tempo 75 (Open-Meteo: 5000 pro Stunde)
const TEMPO = Math.max(10, Number(arg('tempo')) || 400);

/* ---------------------------------------------------------------- Stufe oder persönliches Profil
 *   --stufe careful|normal|expert
 *   --persoenlich max      das lockerste persönliche Profil, das AFC je erlaubt (Grenzen «Erfahren», Flugstil-Bonus voll,
 *                          alle Startplätze bekannt): zeigt, ob Personalisierung gefährliche Tage freigeben kann
 *   --persoenlich datei.json  Ergebnis von learnPersonal (z.B. aus /api/me/personal)
 */
const LV = await (async () => {
  const pa = arg('persoenlich');
  if (!pa) return LEVELS[arg('stufe')] ? arg('stufe') : 'normal';
  if (pa === 'max' || pa === 'max-abgleiter' || pa === 'max-soaring') {
    const base = LEVELS[arg('stufe')] ? arg('stufe') : 'normal';
    const p = learnPersonal({ flights: [], level: base });
    const E = LEVELS.expert, ex = base === 'expert' ? 4 : 0;
    p.lv = { windSoft: E.windSoft + ex, windStrong: E.windStrong + ex, windHard: E.windHard, gustHard: E.gustHard, gustExSoft: E.gustExSoft, gustExStrong: E.gustExStrong };
    p.changes = Object.keys(p.lv).filter(k => p.lv[k] !== p.base[k]).map(k => ({ k, from: p.base[k], to: p.lv[k], why: 'Rückblick-Test: lockerstes Profil' }));
    p.pref = { calm: pa === 'max-soaring' ? 0 : 15, soar: pa === 'max-abgleiter' ? 0 : 10 };
    p.style = { thermal: 0, soar: pa === 'max-soaring' ? 1 : 0, glide: pa === 'max-soaring' ? 0 : 1 };
    p.active = true;
    p.sites = Object.fromEntries(JSON.parse(await fs.readFile(path.join(ROOT, 'lib', 'sites.json'), 'utf8')).sites.map(x => [x.id, 1]));
    p.key = 'max-' + pa + '-' + base;
    return personalLevel(p);
  }
  return personalLevel(JSON.parse(await fs.readFile(pa, 'utf8')));
})();
const LV_NAME = typeof LV === 'object' ? `persönlich (${arg('persoenlich')}, Basis ${LV.base})` : { careful: 'Vorsichtig', normal: 'Normal', expert: 'Erfahren' }[LV];

/* ---------------------------------------------------------------- Prognose-Archiv */
const SURFACE = ['wind_speed_10m', 'wind_direction_10m', 'wind_gusts_10m', 'temperature_2m', 'relative_humidity_2m', 'pressure_msl', 'cloud_cover', 'cloud_cover_low', 'precipitation', 'shortwave_radiation', 'cape'];
const PL = PL_VARS;

function normalize(d) {
  const h = d?.hourly;
  if (!h?.time?.length) return null;
  const out = { elevation: isNum(d.elevation) ? d.elevation : null, t: h.time.map(omTimeToMs) };
  for (const k of Object.keys(h)) if (k !== 'time') out[k.replace(/_(meteoswiss_icon_seamless|icon_seamless)$/, '')] = h[k];
  return out;
}
/** Alles beisammen: Zwischenstände von history() löschen. */
async function teileWeg() {
  for (const f of await fs.readdir(OUT)) if (f.startsWith(`backtest-teil-${ZTAG}${ymd(from - 2 * DAY)}-`)) await fs.rm(path.join(OUT, f), { force: true });
}
async function history(art, points, vars, models) {
  const byId = {};
  const start = ymd(from - 2 * DAY), end = ymd(Math.min(to + 5 * DAY, today.getTime() - DAY));
  // Open-Meteo gewichtet Abrufe nach Orten, Variablen und Zeitraum und erlaubt rund 600 pro Minute.
  // Deshalb kleine Pakete mit Pause nach Gewicht und bei «HTTP 429» (zu viele Abrufe) warten und wiederholen.
  // --paket 1: ein Ort pro Abruf, wenn das Archiv bei grossen Paketen nicht antwortet (gleich viele Abrufe im Kontingent)
  const SIZE = Math.max(1, Math.min(5, Number(arg('paket')) || 5));
  // --ein-modell: lieber abbrechen als still auf ein anderes Wettermodell ausweichen (Regionen bleiben vergleichbar)
  if (process.argv.includes('--ein-modell')) models = models.slice(0, 1);
  const weight = SIZE * Math.max(1, vars.length / 10) * Math.max(1, (Date.parse(end) - Date.parse(start)) / DAY / 14);
  // art gehört in den Namen: Gebiet und Startplatz können gleich heissen (Niesen, Schilthorn).
  // Nach jedem Paket sichern, damit ein Abbruch (langsames Archiv, Mac schläft) nichts kostet
  const teilFile = path.join(OUT, `backtest-teil-${ZTAG}${start}-${end}-${art}.json`);
  try { Object.assign(byId, JSON.parse(await fs.readFile(teilFile, 'utf8'))); } catch { /* erster Lauf */ }
  points = points.filter(p => !byId[p.id]);
  for (let i = 0; i < points.length; i += SIZE) {
    const chunk = points.slice(i, i + SIZE);
    let lastErr;
    for (const model of models) {
      for (let attempt = 0; attempt < (TEMPO < 400 ? 70 : 6); attempt++) {
        try {
          const url = `${HIST}/v1/forecast?latitude=${chunk.map(p => p.lat.toFixed(4)).join(',')}&longitude=${chunk.map(p => p.lon.toFixed(4)).join(',')}&hourly=${vars.join(',')}&models=${model}&start_date=${start}&end_date=${end}&timezone=UTC&wind_speed_unit=kmh`;
          const raw = await (await httpGet(url, { accept: 'application/json', timeoutMs: 180000, retries: 0 })).json();
          const arr = Array.isArray(raw) ? raw : [raw];
          chunk.forEach((p, k) => { const n = normalize(arr[k]); if (n) byId[p.id] = n; });
          lastErr = null;
        } catch (e) {
          lastErr = e;
          if (/HTTP 429|Kontingent/.test(e.message)) {
            // lib/http.js fragt nach einer Bremse bis zum Ende der Sperre nicht mehr: so lange warten, sonst sind alle Versuche umsonst
            const warte = Math.max(65000, openMeteoBlocked() - Date.now() + 5000);
            process.stdout.write(` (Open-Meteo bremst, warte ${Math.ceil(warte / 60000)} Minuten) `);
            await new Promise(r => setTimeout(r, warte)); continue;
          }
          if (attempt < 8 && /timeout|Zeitüberschreitung|fetch failed|HTTP 5/i.test(e.message)) { process.stdout.write(' (Archiv antwortet nicht, nochmals) '); await new Promise(r => setTimeout(r, 20000)); continue; }
        }
        break;
      }
      if (!lastErr) break;
    }
    if (lastErr) throw new Error(`Prognose-Archiv (${vars.length} Variablen): ${lastErr.message}`);
    await fs.mkdir(OUT, { recursive: true }); await fs.writeFile(teilFile, JSON.stringify(byId));
    process.stdout.write('.');
    await new Promise(r => setTimeout(r, Math.min(TEMPO < 400 ? 300000 : 60000, weight / TEMPO * 60000)));
  }
  return byId;
}

/* ---------------------------------------------------------------- Messungen (MeteoSchweiz, stündlich) */
async function stationHours(code) {
  const c = code.toLowerCase();
  const text = await (await httpGet(`${SMN}/ch.meteoschweiz.ogd-smn/${c}/ogd-smn_${c}_h_recent.csv`, { accept: 'text/csv', timeoutMs: 60000 })).text();
  const lines = text.replace(/^﻿/, '').split(/\r?\n/).filter(Boolean);
  const h = parseCSVLine(lines[0]).map(s => s.trim());
  const col = (...names) => names.map(n => h.indexOf(n)).find(i => i >= 0);
  const ti = col('reference_timestamp'), wi = col('fu3010h0'), gi = col('fu3010h1'), di = col('dkl010h0'), pi = col('rre150h0'), qi = col('pp0qffh0'), fi = col('wcc006h0');
  if (ti == null || (wi == null && qi == null)) throw new Error(`${code}: Spalten nicht erkannt (${h.slice(0, 12).join(', ')})`);
  const n = (r, i) => { if (i == null) return null; const v = Number(String(r[i] ?? '').replace(',', '.')); return String(r[i] ?? '').trim() === '' || !Number.isFinite(v) ? null : v; };
  const out = new Map();
  for (const line of lines.slice(1)) {
    const r = parseCSVLine(line);
    const m = String(r[ti]).match(/^(\d{2})\.(\d{2})\.(\d{4}) (\d{2}):(\d{2})/);
    const ms = m ? Date.UTC(+m[3], +m[2] - 1, +m[1], +m[4], +m[5]) : Date.parse(r[ti]);
    if (!Number.isFinite(ms) || ms < from - DAY || ms > to + 2 * DAY) continue;
    out.set(ms, { wind: n(r, wi), gust: n(r, gi), dir: n(r, di), precip: n(r, pi), qff: n(r, qi), ...(ZONE ? { foehn: n(r, fi) } : {}) });
  }
  return out;
}

/* ---------------------------------------------------------------- Ablauf */
const sitesFile = JSON.parse(await fs.readFile(path.join(ROOT, 'lib', 'sites.json'), 'utf8'));
const sites = ZONE ? await (async () => {
  const url = process.env.AFC_SHV_SITES_URL || 'https://airspace.shv-fsvl.ch/api/v2/geojson/flyingsites';
  const { items } = parsePlaetze(await (await httpGet(url, { accept: 'application/json', timeoutMs: 60000 })).json());
  const { belegt } = zuordnen(sitesFile.sites.filter(s => s.type === 'start'), items.filter(x => x.y === 'start'));
  return zonenPlaetze(items, JSON.parse(await fs.readFile(path.join(ROOT, 'lib', 'plaetze-gelaende.json'), 'utf8')), belegt)[ZONE.id] || [];
})() : sitesFile.sites;
const ranked = sites.filter(isRanked);
const areas = areasOf(sites.map(s => ({ ...s })));
console.log(`Rückblick ${ZONE ? ZONE.name + ' ' : ''}${ymd(from)} bis ${ymd(to)}: ${ranked.length} Startplätze, ${areas.length} Gebiete`);

// Archivdaten zwischenspeichern: ein zweiter Lauf über denselben Zeitraum braucht keine Abrufe
const cacheFile = path.join(OUT, `backtest-cache-${ZTAG}${ymd(from)}-${ymd(to)}.json`);
let cache = null;
if (!process.argv.includes('--fresh')) { try { cache = JSON.parse(await fs.readFile(cacheFile, 'utf8')); } catch { /* kein Cache */ } }
let sfcSites, sfcAreas, plAreas;
if (cache) { ({ sfcSites, sfcAreas, plAreas } = cache); console.log('Prognose-Archiv aus Zwischenspeicher (--fresh lädt neu)'); }
else {
  process.stdout.write('Prognose-Archiv laden ');
  const sitePts = ranked.map(s => ({ id: s.id, lat: s.lat, lon: s.lon }));
  const areaPts = [...areas.map(a => ({ id: a.id, lat: a.lat, lon: a.lon })), REF];
  sfcSites = await history('plaetze', sitePts, SURFACE, ['meteoswiss_icon_seamless', 'icon_seamless', 'best_match']);
  sfcAreas = await history('gebiete', areaPts, SURFACE, ['meteoswiss_icon_seamless', 'icon_seamless', 'best_match']);
  plAreas = await history('hoehe', areaPts, PL, ['icon_seamless', 'best_match']);
  console.log(' ok');
  await fs.mkdir(OUT, { recursive: true });
  await fs.writeFile(cacheFile, JSON.stringify({ sfcSites, sfcAreas, plAreas }));
  await teileWeg();
}

// Böen 0 bei Wind (Open-Meteo, seit 2.12.2026) ergänzen wie live; auch bei älteren Zwischenspeichern
if (!process.argv.includes('--rohe-boeen')) for (const x of [...Object.values(sfcSites), ...Object.values(sfcAreas)]) repairGusts(x);

// Stationen für die Wahrheit im Tal: im Berner Oberland die Kernstationen, sonst je Gebiet die nächste auf ähnlicher Höhe
const alleSt = ZONE ? await loadStationList().then(({ list, map }) => Object.values({ ...map, ...list })) : [];
const TAL = ZONE ? Object.fromEntries(areas.flatMap(a => {
  const h = Math.min(...(a.landings.length ? a.landings : a.sites).map(x => x.alt));
  return alleSt.filter(s => isNum(s.alt) && Math.abs(s.alt - h) <= 450).map(s => ({ s, d: haversineKm(a.lat, a.lon, s.lat, s.lon) })).filter(x => x.d <= 25).sort((x, y) => x.d - y.d).slice(0, 2).map(x => [x.s.code, x.s]);
})) : CORE_STATIONS;
const obs = {};
// Zusätzlich zu den Kernstationen: Plaffeien (Bise im Vorland), Druck in Lugano, Kloten, Genf
const STATIONS = ZONE ? [...new Set([...Object.keys(TAL), ...ZONE.foehnSt, ...ZONE.biseSt, 'GUE', 'LUG', 'KLO', 'GVE'])] : [...Object.keys(CORE_STATIONS), 'PLF', 'LUG', 'KLO', 'GVE'];
if (cache?.obs) {
  for (const [c, rows] of Object.entries(cache.obs)) obs[c] = new Map(rows);
  const missing = STATIONS.filter(c => !obs[c] && !(cache.missing || []).includes(c));
  if (missing.length) {
    process.stdout.write('Neue Stationen nachladen ');
    const failed = [];
    for (const code of missing) { try { obs[code] = await stationHours(code); process.stdout.write('.'); } catch (e) { failed.push(code); console.log(`\n  ${e.message}`); } }
    console.log(' ok');
    const prev = JSON.parse(await fs.readFile(cacheFile, 'utf8'));
    prev.obs = Object.fromEntries(Object.entries(obs).map(([c, m]) => [c, [...m]]));
    prev.missing = [...new Set([...(prev.missing || []), ...failed])];
    await fs.writeFile(cacheFile, JSON.stringify(prev));
  }
} else {
  process.stdout.write('Messwerte MeteoSchweiz laden ');
  for (const code of STATIONS) {
    try { obs[code] = await stationHours(code); process.stdout.write('.'); } catch (e) { console.log(`\n  ${e.message}`); }
  }
  console.log(' ok');
  await fs.writeFile(cacheFile, JSON.stringify({ sfcSites, sfcAreas, plAreas, obs: Object.fromEntries(Object.entries(obs).map(([c, m]) => [c, [...m]])) }));
}
if (!Object.keys(obs).length) { console.error('Keine Messwerte, Abbruch.'); process.exit(1); }

// Bergstationen (ab 1500 m): messen Wind und Böen dort, wo gestartet wird, nicht im Tal
const mountain = {};
if (cache?.mountain) for (const [c, v] of Object.entries(cache.mountain)) mountain[c] = { ...v.meta, rows: new Map(v.rows) };
else {
  process.stdout.write('Bergstationen laden ');
  const list = ZONE ? Object.fromEntries(alleSt.filter(m => ranked.some(s => haversineKm(s.lat, s.lon, m.lat, m.lon) <= 20)).map(m => [m.code, m])) : (await loadStationList()).list;
  for (const st of Object.values(list).filter(x => isNum(x.alt) && x.alt >= 1500)) {
    try { mountain[st.code] = { code: st.code, name: st.name, lat: st.lat, lon: st.lon, alt: st.alt, rows: await stationHours(st.code) }; process.stdout.write('.'); } catch (e) { console.log(`\n  ${st.code}: ${e.message}`); }
  }
  console.log(` ${Object.keys(mountain).length} Stationen`);
  const prev = JSON.parse(await fs.readFile(cacheFile, 'utf8'));
  prev.mountain = Object.fromEntries(Object.entries(mountain).map(([c, m]) => [c, { meta: { code: m.code, name: m.name, lat: m.lat, lon: m.lon, alt: m.alt }, rows: [...m.rows] }]));
  await fs.writeFile(cacheFile, JSON.stringify(prev));
}
// --slf: zusätzlich die SLF-Bergstationen als Messung (näher an den Startplätzen). Nur als Vergleich: die Korrektur der
// Prognose und die automatischen Läufe (Selbstprüfung des Lernens) bleiben bei der MeteoSchweiz.
const slfTruth = {};
if (process.argv.includes('--slf')) {
  let saved = cache?.slf;
  if (!saved) {
    process.stdout.write('SLF-Bergstationen laden ');
    saved = {};
    for (const code of Object.keys(SLF_STATIONS)) { try { saved[code] = [...await slfHistory(code, from - DAY, to + 2 * DAY)]; process.stdout.write('.'); } catch (e) { console.log(`\n  ${code}: ${e.message}`); } }
    console.log(` ${Object.keys(saved).length} Stationen`);
    const prev = JSON.parse(await fs.readFile(cacheFile, 'utf8'));
    prev.slf = saved;
    await fs.writeFile(cacheFile, JSON.stringify(prev));
  }
  for (const [c, r] of Object.entries(saved)) slfTruth[c] = { ...SLF_STATIONS[c], name: SLF_STATIONS[c].name + ', SLF', rows: new Map(r) };
}
/** Nächste Bergstation zu einem Startplatz: höchstens 20 km entfernt und 700 m Höhenunterschied. */
const mountainFor = site => [...Object.values(mountain), ...Object.values(slfTruth)].map(m => ({ m, d: haversineKm(site.lat, site.lon, m.lat, m.lon), dz: Math.abs((site.alt ?? 0) - m.alt) }))
  .filter(x => x.d <= 20 && x.dz <= 700).sort((a, b) => a.d + a.dz / 100 - (b.d + b.dz / 100))[0]?.m || null;
const mRows = [];

// Föhnregel: Druck Lugano und Zürich-Kloten (wird bei älteren Zwischenspeichern nachgeladen)
let grad = cache?.grad;
if (!grad || !grad.GVE) {
  process.stdout.write('Druck Lugano/Zürich/Genf laden ');
  try {
    grad = await history('druck', FOEHN_POINTS, ['pressure_msl'], ['meteoswiss_icon_seamless', 'icon_seamless', 'best_match']);
    const prev = JSON.parse(await fs.readFile(cacheFile, 'utf8'));
    prev.grad = grad;
    await fs.writeFile(cacheFile, JSON.stringify(prev));
    await teileWeg();
    console.log(' ok');
  } catch (e) { console.log(` nicht verfügbar (${e.message}), ohne Föhnregel weiter`); grad = {}; }
}
const raw = { fetchedAt: to, model: 'Archiv', sites: sfcSites, areas: {}, ref: { sea: sfcAreas.REF, pl: plAreas.REF || null }, stations: {}, grad };
for (const a of areas) raw.areas[a.id] = { sea: sfcAreas[a.id] || null, pl: plAreas[a.id] || null, ecmwf: null };
if (!raw.ref.sea) { console.error('Keine Referenzprognose, Abbruch.'); process.exit(1); }

if (process.argv.includes('--nur-laden')) { console.log(`Gespeichert: ${cacheFile}`); process.exit(0); }
/** Messungen einer Stunde für alle Stationen (für Föhnerkennung). */
const obsAt = ms => Object.fromEntries(Object.entries(obs).map(([c, m]) => [c, m.get(ms)]).filter(([, v]) => v));
/** Gemessener Luftdruck (QFF) einer Stunde im Format der App. */
const qffAt = ms => Object.fromEntries(['LUG', 'KLO', 'GVE'].map(c => [c, obs[c]?.get(ms)]).filter(([, v]) => v && isNum(v.qff)).map(([c, v]) => [c, { qff: v.qff, time: new Date(ms).toISOString() }]));
/** Bise gemessen in einer Stunde: Druck Kloten–Genf ab 4 hPa oder Bise-Muster der Stationen (Score ab 70). */
/** Föhnindex der MeteoSchweiz einer Stunde im Format der App (nur Zonen, im Berner Oberland rechnet der Test ohne). */
const idxAt = ms => Object.fromEntries(Object.entries(obs).map(([c, m]) => [c, m.get(ms)?.foehn]).filter(([, v]) => isNum(v)).map(([c, v]) => [c, { value: v }]));
const lageAt = (ms, mitQff = true) => (ZONE ? regionalFuerZone(ZONE, obsAt(ms), idxAt(ms), mitQff ? qffAt(ms) : {}, ms) : regionalFromObs(obsAt(ms), {}, mitQff ? qffAt(ms) : {}, ms));
const biseAt = ms => { const r = lageAt(ms); return { score: r.biseScore, dp: r.dp?.bise ?? null }; };
/** Nächste Kernstation mit Messwerten zu einem Gebiet. */
const nearestStation = a => Object.entries(TAL).filter(([c]) => obs[c] && (!ZONE || [...obs[c].values()].some(o => isNum(o.gust)))).map(([c, s]) => ({ c, d: haversineKm(a.lat, a.lon, s.lat, s.lon) })).sort((x, y) => x.d - y.d)[0];

// Selbst nachkalibrieren wie live (lib/learn.js stationLearn): Böenfehler je Bergstation, Tageszeit und Windrichtung vor dem Testtag.
// Live wird mit der Prognose am Stationsort verglichen; das Archiv hat nur Startplätze, darum der nächste Startplatz.
const allMeta = Object.fromEntries(Object.values(mountain).map(m => [m.code, { name: m.name, lat: m.lat, lon: m.lon, alt: m.alt }]));
const proxy = Object.fromEntries(Object.values(mountain).map(m => {
  const s = ranked.map(x => ({ x, d: haversineKm(x.lat, x.lon, m.lat, m.lon), dz: Math.abs((x.alt ?? 0) - m.alt) })).filter(o => o.d <= 20 && o.dz <= 700).sort((a, b) => a.d - b.d)[0]?.x;
  const fc = s ? raw.sites[s.id] : null;
  return [m.code, fc?.wind_gusts_10m ? { fc, idx: new Map(fc.t.map((t, i) => [t, i])) } : null];
}));
// Eigene gespeicherte Daten des Servers (data/afc.sqlite): Prognose und Messung je Station, Föhn-/Bisedruck,
// beide Modelle. Damit hat das Lernen im Rückblick-Test dieselbe Vorgeschichte wie live (bis 30 bzw. 90 Tage).
const own = await (async () => {
  const file = path.join(OUT, 'afc.sqlite');
  if (ZONE || !existsSync(file) || process.argv.includes('--ohne-eigene')) return null;
  try {
    const { DatabaseSync } = await import('node:sqlite');
    const db = new DatabaseSync(file, { readOnly: true });
    const q = (sql, p = []) => { try { return db.prepare(sql).all(...p); } catch { return []; } };
    const since = new Date(from - PRESSURE_DAYS * DAY).toISOString();
    const st = q(`SELECT p.code, p.target, p.wind pw, p.gust pg, p.dir pd, o.wind ow, ${boeDerStunde('p.code', 'p.target')} og FROM fc_pred p JOIN observations o ON o.code=p.code AND o.time=p.target WHERE p.target>=?`, [since]).map(r => { const ms = Date.parse(r.target); return { ...r, ms, hour: zurichParts(ms).hour }; });
    const reg = q('SELECT f.target, f.fdp, f.bdp, o.odp, o.obdp, o.foehn foehnObs, o.bise biseObs FROM reg_fc f JOIN reg_obs o ON o.time=f.target WHERE f.target>=?', [since]).map(r => ({ ...r, ms: Date.parse(r.target) }));
    // Stationsliste für Talstationen und den Modellvergleich (nächste Station je Gebiet)
    let meta = {};
    try { meta = (await loadStationList()).list; } catch { /* ohne Netz: nur Bergstationen */ }
    const mod = [];
    for (const a of areas) {
      const near = Object.entries(meta).filter(([, m]) => isNum(m.lat)).map(([code, m]) => ({ code, d: haversineKm(a.lat, a.lon, m.lat, m.lon) })).filter(x => x.d <= 15).sort((x, y) => x.d - y.d)[0];
      if (near) for (const r of q(`SELECT m.target, m.ig, m.eg, ${boeDerStunde('o.code', 'm.target')} og FROM model_fc m JOIN observations o ON o.code=? AND o.time=m.target WHERE m.area=? AND m.target>=?`, [near.code, a.id, since])) mod.push({ ...r, area: a.id, code: near.code, ms: Date.parse(r.target) });
    }
    db.close();
    const ownMeta = Object.fromEntries(Object.entries(meta).map(([c, m]) => [c, { name: m.name, lat: m.lat, lon: m.lon, alt: m.alt }]));
    return { st, reg, mod, ownMeta, keys: new Set(st.map(r => r.code + '|' + r.ms)) };
  } catch { return null; }
})();

function learnedAt(d) {
  if (process.argv.includes('--ohne-lernen')) return null;
  const rows = [];
  for (const m of Object.values(mountain)) {
    const p = proxy[m.code];
    if (!p) continue;
    for (let ms = d - STATION_DAYS * DAY; ms < d; ms += 3600000) {
      const o = m.rows.get(ms), i = p.idx.get(ms);
      if (!o || !isNum(o.gust) || i === undefined || !isNum(p.fc.wind_gusts_10m[i]) || own?.keys.has(m.code + '|' + ms)) continue;
      rows.push({ code: m.code, ms, hour: zurichParts(ms).hour, og: o.gust, ow: o.wind, pg: p.fc.wind_gusts_10m[i], pw: p.fc.wind_speed_10m?.[i], pd: p.fc.wind_direction_10m?.[i] });
    }
  }
  if (own) for (const r of own.st) if (r.ms < d && r.ms >= d - STATION_DAYS * DAY) rows.push(r);
  const l = stationLearn(rows, d);
  // --lernen-einfach: nur das Stationsmittel und nur anheben (zweite Stufe der Selbstprüfung)
  return process.argv.includes('--lernen-einfach') ? simplifyLearned(l) : l;
}

const stLage = Object.fromEntries(alleSt.map(s => [s.code, s]));
const rows = [], dayLines = [], foehnDays = [], biseDays = [];
for (let d = from; d <= to; d += DAY) {
  const date = ymd(d);
  // Wie in der App am Morgen: Prognose plus die Messwerte von dann (Föhn am Alpenkamm, Bise, Talwind)
  const nowMs = d + 5 * 3600000, obsNow = obsAt(nowMs);
  const regional = Object.keys(obsNow).length ? lageAt(nowMs) : null;
  // Bergstationen am Morgen: wie live korrigieren sie die Windprognose für Startplätze in der Nähe
  const mObs = {}, mMeta = {};
  if (!process.argv.includes('--ohne-berg')) for (const m of Object.values(mountain)) {
    const o = m.rows.get(nowMs);
    if (o && isNum(o.wind)) { mObs[m.code] = { time: new Date(nowMs).toISOString(), wind: o.wind, gust: o.gust, dir: o.dir }; mMeta[m.code] = { name: m.name, lat: m.lat, lon: m.lon, alt: m.alt }; }
  }
  // Föhn-/Bisedruck und Modellwahl nur im vollen Lauf (nicht --lernen-einfach, nicht --ohne-lernen)
  const full = own && !process.argv.includes('--ohne-lernen') && !process.argv.includes('--lernen-einfach');
  const model = new PlanModel({ zone: ZONE, ohnePasswind: process.argv.includes('--ohne-passwind'), ohneGleitend: process.argv.includes('--ohne-gleitend'), ohneNachlauf: process.argv.includes('--ohne-foehn-nachlauf'), bergAbklingen: Number(arg('berg-abklingen')) || null, now: nowMs, raw, obs: mObs, stationMeta: { ...allMeta, ...mMeta, ...(own ? own.ownMeta : {}) }, learned: learnedAt(d), regional, trend: null, sites, fetchedAt: d,
    pressureLearn: full ? pressureLearn(own.reg, d) : null, modelLearn: full ? modelLearn(own.mod, d) : null,
    wn: process.argv.includes('--wn') ? (lat, lon, dir) => WN.at(ROOT, lat, lon, dir) : null });
  if (!model.ok) continue;
  const plan = model.planPayload(LV);
  const di = plan.dates.indexOf(date);
  if (di < 0) continue;
  const hrs = [];
  for (let ms = d; ms < d + DAY; ms += 3600000) { const h = zurichParts(ms).hour; if (h >= 10 && h <= 16) hrs.push(ms); }
  // Föhn aus Messungen (gleiche Logik wie live), mindestens 2 Stunden
  // In den Zonen: Föhnindex «Föhn» mit Böen ab 30 km/h an einer Station bis 30 km vom Gebiet
  const foehnStunden = a => (ZONE ? hrs.filter(ms => ZONE.foehnSt.some(c => { const o = obs[c]?.get(ms); return o?.foehn >= 2 && (o.gust ?? 0) >= 30 && (!a || haversineKm(a.lat, a.lon, stLage[c].lat, stLage[c].lon) <= 30); })).length : foehnHours);
  const foehnHours = ZONE ? foehnStunden(null) : hrs.filter(ms => regionalFromObs(obsAt(ms), {}).foehn === 'danger').length;
  // Föhnregel aus der Prognose: grösster Druckunterschied Lugano–Zürich im Startfenster
  const dpMax = Math.max(-99, ...plan.region.days[di].hours.filter(h => h.h >= 10 && h.h <= 16).map(h => (isNum(h.dp) ? h.dp * FVZ : -99)));
  if (dpMax > -99) foehnDays.push({ date, dp: dpMax, measured: foehnHours >= 2 });
  // Bise: Prognose allein (Druck Kloten–Genf und Nordostwind auf 2000 m, ohne Messungen) gegen Messung 10–16 Uhr
  const bHours = hrs.map(biseAt);
  const biseHours = bHours.filter(b => b.score >= 70 || (isNum(b.dp) && b.dp >= 4)).length;
  const fcHours = plan.region.days[di].hours.filter(h => h.h >= 10 && h.h <= 16);
  const bdpMax = Math.max(-99, ...fcHours.map(h => h.bdp ?? -99));
  const fcLv = fcHours.map(h => biseLevel(h.bdp, h.up800 ? { speed: h.up800[0], dir: h.up800[1] } : null, 0, 2, false, ZONE).level);
  const fcBise = fcLv.includes('danger') ? 'danger' : fcLv.includes('warn') ? 'warn' : 'ok';
  const mdp = bHours.map(b => b.dp).filter(isNum);
  if (bdpMax > -99) biseDays.push({ date, bdp: bdpMax, fc: fcBise, measured: biseHours >= 2, mdp: mdp.length ? Math.max(...mdp) : null, score: Math.max(0, ...bHours.map(b => b.score)) });
  const parts = [];
  for (const a of plan.areas) {
    const bestObj = a.days[di] ?? null;
    const best = bestObj?.best?.score ?? null;
    // Was hat AFC zu diesem Urteil gebracht? Gründe zur besten Stunde des besten Startplatzes
    let ko = '', reasons = '', fc = {};
    if (bestObj) {
      const hr = model.siteDetail(bestObj.siteId, LV)?.days[di]?.hours.find(h => h.h === bestObj.best.peak);
      if (hr) {
        ko = hr.hard.map(x => x.replace(/^K\.-o\.: /, '')).join(', ');
        reasons = hr.reasons.slice(0, 3).join(', ');
        fc = { wind: hr.speed, gust: hr.gust, cape: hr.cape, pop: hr.pop, therm: hr.thermal, site: bestObj.siteId, hour: hr.h };
      }
    }
    const area = areas.find(x => x.id === a.id);
    const st = nearestStation(area);
    const series = hrs.map(ms => obs[st.c].get(ms)).filter(Boolean);
    const maxGust = Math.max(0, ...series.map(o => o.gust ?? 0));
    const maxWind = Math.max(0, ...series.map(o => o.wind ?? 0));
    const rain = series.reduce((s, o) => s + (o.precip ?? 0), 0);
    const rainHours = series.filter(o => (o.precip ?? 0) >= 0.3).length;
    const why = [];
    if (foehnStunden(area) >= 2) why.push('Föhn gemessen');
    if (biseHours >= 2 && (ZONE ? ZONE.bise === 'full' : area.lat >= 46.6)) why.push('Bise gemessen');
    if (maxGust >= 45 || maxWind >= 30) why.push(`Wind ${Math.round(maxWind)}/${Math.round(maxGust)} km/h (${st.c})`);
    if (rain >= 1 || rainHours >= 2) why.push(`Regen ${rain.toFixed(1)} mm (${st.c})`);
    const truth = why.length ? 'schlecht' : (rain === 0 && maxGust < 30 ? 'gut' : 'mittel');
    const afc = best === null ? '–' : best >= 80 ? 'Start' : best >= 55 ? 'Prüfen' : 'Nein';
    const verdict = best === null ? 'keine Bewertung' : afc === 'Start' && truth === 'schlecht' ? 'GEFÄHRLICH' : afc === 'Nein' && truth === 'gut' ? 'zu streng' : 'passt';
    // Vergleich mit der Bergstation zur besten Stunde (± 1 Stunde)
    const site = fc.site ? sites.find(x => x.id === fc.site) : null, mst = site ? mountainFor(site) : null;
    if (mst && best !== null) {
      const peakMs = hrs.find(ms => zurichParts(ms).hour === fc.hour);
      const near = peakMs ? [peakMs - 3600000, peakMs, peakMs + 3600000].map(ms => mst.rows.get(ms)).filter(o => o && isNum(o.wind)) : [];
      if (near.length) {
        const mw = Math.max(...near.map(o => o.wind)), mg = Math.max(...near.map(o => o.gust ?? o.wind));
        // nur zählen, wenn Wind oder Böen den Score wirklich gedrückt haben (K.-o. oder deutlicher Abzug)
        const windKo = /Wind|Böen/.test(ko) || /deutliche Böen|kräftiger Wind|stärkerer Wind/.test(reasons);
        const strong = mg >= 40 || mw >= 28;
        const mv = afc === 'Start' && strong ? 'GEFÄHRLICH' : afc === 'Prüfen' && strong ? 'zu mild' : afc === 'Nein' && windKo && mg < 25 ? 'zu streng' : 'passt';
        mRows.push({ date, area: a.name, site: site.name, station: mst.code, stationName: mst.name, best, afc, fcWind: fc.wind, fcGust: fc.gust, obsWind: Math.round(mw), obsGust: Math.round(mg), verdict: mv });
      }
    }
    rows.push({ date, area: a.name, best, afc, truth, verdict, why: why.join('; '), station: st.c, maxWind: Math.round(maxWind), maxGust: Math.round(maxGust), rain: +rain.toFixed(1), site: fc.site ?? '', hour: fc.hour ?? '', fcWind: fc.wind ?? '', fcGust: fc.gust ?? '', fcCape: fc.cape ?? '', fcPop: fc.pop ?? '', thermal: fc.therm ?? '', ko, reasons });
    if (verdict !== 'passt' && best !== null) parts.push(`${a.name} ${best} → ${verdict}${why.length ? ' (' + why.join('; ') + ')' : ''}`);
  }
  dayLines.push(`${date}  ${parts.length ? parts.join(' | ') : 'alles passt'}`);
  process.stdout.write('.');
}
console.log('');

/* ---------------------------------------------------------------- Bericht */
const n = rows.filter(r => r.best !== null).length;
const cnt = v => rows.filter(r => r.verdict === v).length;
const pct = x => (n ? Math.round(x / n * 100) : 0) + ' %';
const byTruth = t => rows.filter(r => r.truth === t && r.best !== null);
const avg = a => (a.length ? Math.round(a.reduce((s, r) => s + r.best, 0) / a.length) : '–');
// Warngrenzen und Richtung der Föhnregel (Nordföhn: Zürich höher als Lugano)
function foehnGrenzen() { return ZONE ? ZONE.sued || ZONE.nord : [4, 8]; }
/** Föhnregel Lugano–Zürich gegen gemessenen Föhn: trifft sie, und wie oft warnt sie umsonst? */
function foehnReport() {
  if (!foehnDays.length) return ['FÖHNREGEL (Druck Lugano–Zürich): keine Druckdaten', ''];
  const row = (lo, hi) => { const d = foehnDays.filter(x => x.dp >= lo && x.dp < hi); return `${d.length} Tage, davon Föhn gemessen ${d.filter(x => x.measured).length}`; };
  const [G1, G2] = foehnGrenzen() || [4, 8], missed = foehnDays.filter(x => x.measured && x.dp < G1);
  return [
    `FÖHNREGEL (Druck ${FVZ < 0 ? 'Zürich-Kloten minus Lugano' : 'Lugano minus Zürich-Kloten'}, grösster Wert 10–16 Uhr)`,
    `  unter ${G1} hPa (kein Signal): ${row(-99, G1)}`,
    `  ${G1} bis ${G2} hPa (Vorsicht):    ${row(G1, G2)}`,
    `  ab ${G2} hPa (Föhn-K.-o.):     ${row(G2, 99)}`,
    `  Föhntage ohne Signal: ${missed.length ? missed.map(x => `${x.date} (${x.dp.toFixed(1)} hPa)`).join(', ') : 'keine'}`,
    ''
  ];
}

/** Bise-Prognose (ohne Messungen) gegen gemessene Bise: trifft sie, und wie oft warnt sie umsonst? */
function biseReport() {
  if (!biseDays.length) return ['BISE: keine Druckdaten', ''];
  const row = lv => { const d = biseDays.filter(x => x.fc === lv); return `${d.length} Tage, davon Bise gemessen ${d.filter(x => x.measured).length}`; };
  const missed = biseDays.filter(x => x.measured && x.fc === 'ok');
  const fmt = x => `${x.date} (Prognose ${x.bdp.toFixed(1)} hPa${isNum(x.mdp) ? `, gemessen ${x.mdp.toFixed(1)} hPa` : ''}, Stationen ${Math.round(x.score)})`;
  const bins = [[-99, 1], [1, 2], [2, 2.5], [2.5, 3], [3, 4], [4, 99]].map(([lo, hi]) => { const d = biseDays.filter(x => x.bdp >= lo && x.bdp < hi); return `  ${lo === -99 ? 'unter ' + hi : hi === 99 ? 'ab ' + lo : lo + ' bis ' + hi} hPa: ${d.length} Tage, Bise gemessen ${d.filter(x => x.measured).length}`; });
  return [
    'BISE-PROGNOSE (Druck Kloten minus Genf und Nordostwind auf 2000 m, ohne Messungen, 10–16 Uhr)',
    `  keine Warnung: ${row('ok')}`,
    `  Vorsicht:      ${row('warn')}`,
    `  Gefahr:        ${row('danger')}`,
    'Nach prognostiziertem Druckunterschied:',
    ...bins,
    `  Bisetage ohne Warnung: ${missed.length ? missed.map(fmt).join(', ') : 'keine'}`,
    `  Gefahr ohne Bise:      ${biseDays.filter(x => x.fc === 'danger' && !x.measured).map(fmt).join(', ') || 'keine'}`,
    '(Bise gemessen = mindestens 2 Stunden Druck Kloten–Genf ab 4 hPa oder starkes Bise-Muster an den Stationen.)',
    ''
  ];
}

const report = [
  `AFC Rückblick-Test ${ZONE ? ZONE.name + ' ' : ''}${ymd(from)} bis ${ymd(to)} (Erfahrungsstufe ${LV_NAME}, bestes Startfenster 10–16 Uhr je Gebiet)`,
  '',
  `Bewertete Gebietstage: ${n}`,
  `  passt:       ${cnt('passt')} (${pct(cnt('passt'))})`,
  `  GEFÄHRLICH:  ${cnt('GEFÄHRLICH')} (${pct(cnt('GEFÄHRLICH'))})  AFC sagte «Start» (80+), gemessen wurde Föhn, Starkwind oder Regen`,
  `  zu streng:   ${cnt('zu streng')} (${pct(cnt('zu streng'))})  AFC sagte «Nein» (unter 55), gemessen war es ruhig und trocken`,
  '',
  `Durchschnittlicher AFC-Score nach Messung: gut ${avg(byTruth('gut'))} · mittel ${avg(byTruth('mittel'))} · schlecht ${avg(byTruth('schlecht'))}`,
  '(Ein guter Score trennt diese drei Gruppen deutlich.)',
  '',
  'Gefährliche Fälle:',
  ...(rows.filter(r => r.verdict === 'GEFÄHRLICH').map(r => `  ${r.date} ${r.area}: Score ${r.best} (${r.site} ${r.hour} Uhr: Prognose Wind ${r.fcWind}/${r.fcGust}, CAPE ${r.fcCape}, Regen ${r.fcPop} %), gemessen: ${r.why}`)),
  ...(cnt('GEFÄHRLICH') ? [] : ['  keine']),
  '',
  'Häufigste Gründe, wenn AFC zu streng war:',
  ...Object.entries(rows.filter(r => r.verdict === 'zu streng').reduce((m, r) => { const k = r.ko || r.reasons.split(', ')[0] || '–'; m[k] = (m[k] || 0) + 1; return m; }, {})).sort((x, y) => y[1] - x[1]).slice(0, 8).map(([k, v]) => `  ${v}× ${k}`),
  '',
  'Tag für Tag (nur Abweichungen):',
  ...dayLines,
  '',
  'Hinweis: getestet wird die Bewertungslogik mit kurzfristigen Prognosen. Die Messung stammt von Talstationen.',
  '',
  ...foehnReport(),
  ...biseReport(),
  ...mountainReport()
].join('\n');

function mountainReport() {
  if (!mRows.length) return ['Bergstationen: keine passenden Messungen (Station höchstens 20 km und 700 m Höhe vom Startplatz).'];
  const c = v => mRows.filter(r => r.verdict === v).length;
  const err = (rs, k) => { const v = rs.filter(r => isNum(r['fc' + k]) && isNum(r['obs' + k])).map(r => r['fc' + k] - r['obs' + k]); return v.length ? { bias: v.reduce((x, y) => x + y, 0) / v.length, mae: v.reduce((x, y) => x + Math.abs(y), 0) / v.length, n: v.length } : null; };
  const f = e => (e ? `${e.bias >= 0 ? '+' : ''}${e.bias.toFixed(1)} km/h (Ø Abweichung ${e.mae.toFixed(1)})` : '–');
  const byStation = Object.values(mRows.reduce((m, r) => { (m[r.station] ||= { name: r.stationName, code: r.station, rs: [] }).rs.push(r); return m; }, {}));
  return [
    'WIND UND BÖEN AUF STARTHÖHE (Bergstationen ab 1500 m, beste Stunde ± 1 h)',
    `Verglichene Gebietstage: ${mRows.length}`,
    `  passt:       ${c('passt')} (${Math.round(c('passt') / mRows.length * 100)} %)`,
    `  GEFÄHRLICH:  ${c('GEFÄHRLICH')}  AFC sagte «Start», oben gemessen Böen ab 40 oder Wind ab 28 km/h`,
    `  zu mild:     ${c('zu mild')}  AFC sagte «Prüfen», oben gemessen Böen ab 40 oder Wind ab 28 km/h`,
    `  zu streng:   ${c('zu streng')}  AFC sagte «Nein» wegen Wind/Böen, oben gemessen Böen unter 25 km/h`,
    `Prognose minus Messung, alle: Wind ${f(err(mRows, 'Wind'))}, Böen ${f(err(mRows, 'Gust'))}`,
    '(Plus = AFC rechnet mit mehr Wind als gemessen, Minus = AFC unterschätzt den Wind.)',
    'Je Station:',
    ...byStation.map(b => `  ${b.name} (${b.code}, ${b.rs.length} Tage): Wind ${f(err(b.rs, 'Wind'))}, Böen ${f(err(b.rs, 'Gust'))}`),
    ...(c('GEFÄHRLICH') ? ['Gefährliche Fälle (oben gemessen):', ...mRows.filter(r => r.verdict === 'GEFÄHRLICH').map(r => `  ${r.date} ${r.area} (${r.site}): Score ${r.best}, Prognose ${r.fcWind}/${r.fcGust}, gemessen ${r.obsWind}/${r.obsGust} km/h (${r.stationName})`)] : []),
    ...(c('zu streng') ? ['Zu streng wegen Wind (oben ruhig):', ...mRows.filter(r => r.verdict === 'zu streng').slice(0, 15).map(r => `  ${r.date} ${r.area} (${r.site}): Score ${r.best}, Prognose ${r.fcWind}/${r.fcGust}, gemessen ${r.obsWind}/${r.obsGust} km/h (${r.stationName})`)] : [])
  ];
}
console.log('\n' + report);
const stamp = `${ZTAG}${ymd(from)}-bis-${ymd(to)}${process.argv.includes('--slf') ? '-slf' : ''}${typeof LV === 'object' ? '-persoenlich-' + String(arg('persoenlich')).replace(/[^\w-]/g, '').slice(0, 20) + '-' + LV.base : LV !== 'normal' ? '-' + LV : ''}`;   // je Zeitraum eine Datei, damit Frühling und Winter sich nicht überschreiben
await fs.mkdir(OUT, { recursive: true });
await fs.writeFile(path.join(OUT, `backtest-${stamp}.txt`), report + '\n');
const head = Object.keys(rows[0] || { date: 0 });
await fs.writeFile(path.join(OUT, `backtest-${stamp}.csv`), [head.join(';'), ...rows.map(r => head.map(k => String(r[k] ?? '').replace(/;/g, ',')).join(';'))].join('\n') + '\n');
if (mRows.length) { const mh = Object.keys(mRows[0]); await fs.writeFile(path.join(OUT, `backtest-${stamp}-berg.csv`), [mh.join(';'), ...mRows.map(r => mh.map(k => String(r[k] ?? '').replace(/;/g, ',')).join(';'))].join('\n') + '\n'); }
console.log(`\nGespeichert: ${path.join(OUT, `backtest-${stamp}.txt`)} und .csv`);

// Kurzfassung für die App (Profil > Verbrauch und Updates): Verlauf der letzten 52 Läufe
const mc = v => mRows.filter(r => r.verdict === v).length;
const gustErr = mRows.filter(r => isNum(r.fcGust) && isNum(r.obsGust)).map(r => r.fcGust - r.obsGust);
const summary = { ...(ZONE ? { zone: ZONE.id } : {}),
  at: new Date().toISOString(), from: ymd(from), to: ymd(to), auto: process.argv.includes('--auto'), wn: process.argv.includes('--wn'),
  n, passt: cnt('passt'), gefaehrlich: cnt('GEFÄHRLICH'), zuStreng: cnt('zu streng'),
  berg: mRows.length ? { n: mRows.length, gefaehrlich: mc('GEFÄHRLICH'), zuMild: mc('zu mild'), zuStreng: mc('zu streng'), gustBias: gustErr.length ? Math.round(gustErr.reduce((a, b) => a + b, 0) / gustErr.length * 10) / 10 : null } : null,
  bise: biseDays.length ? { tage: biseDays.filter(x => x.measured).length, verpasst: biseDays.filter(x => x.measured && x.fc === 'ok').length, umsonst: biseDays.filter(x => x.fc === 'danger' && !x.measured).length } : null,
  faelle: rows.filter(r => r.verdict === 'GEFÄHRLICH').slice(0, 10).map(r => `${r.date} ${r.area}: Score ${r.best}, gemessen ${r.why}`),
  datei: `backtest-${stamp}.txt`
};
if (ZONE) { await fs.writeFile(path.join(OUT, `backtest-zone-${stamp}.json`), JSON.stringify(summary, null, 1)); process.exit(0); }
if (process.argv.includes('--slf')) { console.log('(Lauf mit SLF-Bergstationen: nicht im Verlauf gespeichert)'); process.exit(0); }
// Vergleichslauf (ohne Lernen) für die Selbstprüfung des Servers: nicht in den Verlauf, Zwischenspeicher behalten
if (process.argv.includes('--vergleich') || typeof LV === 'object' || LV !== 'normal') {
  if (typeof LV === 'object' || LV !== 'normal') { console.log('(Lauf mit anderer Stufe: nicht im Verlauf gespeichert)'); process.exit(0); }
  await fs.writeFile(path.join(OUT, 'backtest-vergleich.json'), JSON.stringify({ ...summary, ohneLernen: process.argv.includes('--ohne-lernen') }, null, 1));
  process.exit(0);
}
const histFile = path.join(OUT, 'backtest-history.json');
let hist = [];
try { hist = JSON.parse(await fs.readFile(histFile, 'utf8')); if (!Array.isArray(hist)) hist = []; } catch { /* erster Lauf */ }
hist.push(summary);
await fs.writeFile(histFile, JSON.stringify(hist.slice(-52), null, 1));
// automatischer Lauf: Zwischenspeicher wieder löschen (10–15 MB)
if (process.argv.includes('--auto')) await fs.rm(cacheFile, { force: true });
