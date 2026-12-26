#!/usr/bin/env node
// Wetter-KI, Schritt 1: Messungen laden (ohne Open-Meteo).
//
//   node tools/ki/messungen.mjs              MeteoSchweiz (alle Stationen mit Böen) und SLF-Bergstationen
//   node tools/ki/messungen.mjs --nur smn    nur MeteoSchweiz
//   node tools/ki/messungen.mjs --nur slf    nur SLF
//
// MeteoSchweiz: Stundenwerte ab 1.1.2020 (data.geo.admin.ch, offene Daten, auch kommerziell, mit Quellenangabe).
// SLF: Halbstundenwerte des Messnetzes IMIS (CC BY 4.0), zu Stunden wie in der App (lib/slf.js slfHours).
// Ergebnis: data/ki/messungen/ und data/ki/stationen.json (Code, Name, Lage, Höhe, Quelle). Schon geladene
// Stationen werden nur aufgefrischt, wenn die Datei älter als ein Tag ist.
import fs from 'node:fs/promises';
import path from 'node:path';
import { parseCSVLine } from '../../lib/stations.js';
import { slfRow, dropFrozen, slfHours, slfListe } from '../../lib/slf.js';
import { KI, T0, H, nStunden, schreibeReihe, jsonLesen, jsonSchreiben } from './ablage.mjs';

const arg = k => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : null; };
const NUR = arg('nur');
const SMN = 'https://data.geo.admin.ch/ch.meteoschweiz.ogd-smn';
const SLF_API = 'https://measurement-api.slf.ch', SLF_DATA = 'https://measurement-data.slf.ch';
const N = nStunden();
// Beginnen die vorhandenen Reihen an einem anderen Tag (ältere Version des Werkzeugs), wird alles neu geladen
const VORHER = await jsonLesen(path.join(KI, 'stationen.json'), { stationen: [] }), GLEICHER_BEGINN = VORHER.t0 === T0;
if (VORHER.stationen.length && !GLEICHER_BEGINN) console.log(`Neuer Beginn der Reihen (${new Date(T0).toISOString().slice(0, 10)}): alle Messungen werden neu geladen`);

async function holen(url, { text = true, versuche = 3 } = {}) {
  for (let v = 1; ; v++) {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(180000) });
      if (r.status === 404) return null;
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return text ? r.text() : r.json();
    } catch (e) { if (v >= versuche) throw new Error(`${url}: ${e.message}`); await new Promise(r => setTimeout(r, 2000 * v)); }
  }
}
const frisch = async datei => { if (!GLEICHER_BEGINN) return false; try { return Date.now() - (await fs.stat(datei)).mtimeMs < 86400000; } catch { return false; } };
const latin = buf => new TextDecoder('latin1').decode(buf);

async function smnStationen() {
  const meta = latin(await (await fetch(`${SMN}/ogd-smn_meta_stations.csv`)).arrayBuffer()).split(/\r?\n/).filter(Boolean);
  const inv = (await holen(`${SMN}/ogd-smn_meta_datainventory.csv`)).split(/\r?\n/);
  const mitBoe = new Set(inv.filter(l => l.split(';')[1] === 'fu3010h1').map(l => l.split(';')[0]));
  const h = parseCSVLine(meta[0]);
  const col = k => h.indexOf(k);
  return meta.slice(1).map(l => parseCSVLine(l)).filter(r => mitBoe.has(r[0])).map(r => ({
    code: r[0], name: r[col('station_name')], src: 'smn', lat: Number(r[col('station_coordinates_wgs84_lat')]), lon: Number(r[col('station_coordinates_wgs84_lon')]),
    alt: Number(r[col('station_height_masl')])
  })).filter(s => Number.isFinite(s.lat) && Number.isFinite(s.alt));
}

async function smnReihe(code) {
  const c = code.toLowerCase(), out = { w: new Float32Array(N).fill(NaN), g: new Float32Array(N).fill(NaN), d: new Float32Array(N).fill(NaN), q: new Float32Array(N).fill(NaN) };
  let zeilen = 0;
  for (const teil of ['historical_2020-2029', 'recent']) {
    const txt = await holen(`${SMN}/${c}/ogd-smn_${c}_h_${teil}.csv`);
    if (!txt) continue;
    const lines = txt.split(/\r?\n/), kopf = lines[0].split(';').map(s => s.trim());
    const ti = kopf.indexOf('reference_timestamp'), sp = { w: kopf.indexOf('fu3010h0'), g: kopf.indexOf('fu3010h1'), d: kopf.indexOf('dkl010h0'), q: kopf.indexOf('pp0qffh0') };
    for (let k = 1; k < lines.length; k++) {
      const z = lines[k].split(';'), m = /^(\d\d)\.(\d\d)\.(\d{4}) (\d\d):(\d\d)/.exec(z[ti] || '');
      if (!m) continue;
      const i = (Date.UTC(+m[3], +m[2] - 1, +m[1], +m[4], +m[5]) - T0) / H;
      if (!(i >= 0 && i < N) || i % 1) continue;
      for (const [f, j] of Object.entries(sp)) if (j >= 0 && z[j] !== '' && z[j] != null) { const v = Number(z[j]); if (Number.isFinite(v)) out[f][i] = v; }
      zeilen++;
    }
  }
  return zeilen ? out : null;
}

async function slfReihe(code) {
  // Die Datei je Station enthält alles seit den 1990er-Jahren; geladen wird nur das Ende ab T0 (HTTP Range)
  const datei = `${SLF_DATA}/imis/data/by_station/${code}.csv`;
  const kopfTxt = await (await fetch(datei, { headers: { Range: 'bytes=0-600' }, signal: AbortSignal.timeout(60000) })).text();
  const kopf = kopfTxt.split(/\r?\n/)[0].replace(/^\uFEFF/, '').split(',').map(s => s.trim());
  if (!kopf.includes('VW_30MIN_MEAN')) return null;
  const bytes = Math.ceil((Date.now() - T0) / 86400000 + 5) * 48 * 130;
  const txt = await (await fetch(datei, { headers: { Range: `bytes=-${bytes}` }, signal: AbortSignal.timeout(300000) })).text();
  const rows = [];
  for (const line of txt.split(/\r?\n/)) {
    if (!line.startsWith(code + ',')) continue;
    const c = line.split(','), r = slfRow(Object.fromEntries(kopf.map((k, i) => [k, c[i]])));
    if (r && Date.parse(r.time) >= T0) rows.push(r);
  }
  if (!rows.length) return null;
  const out = { w: new Float32Array(N).fill(NaN), g: new Float32Array(N).fill(NaN), d: new Float32Array(N).fill(NaN), q: new Float32Array(N).fill(NaN) };
  for (const [ms, v] of slfHours(dropFrozen(rows))) {
    const i = (ms - T0) / H;
    if (!(i >= 0 && i < N)) continue;
    if (v.wind != null) out.w[i] = v.wind; if (v.gust != null) out.g[i] = v.gust; if (v.dir != null) out.d[i] = v.dir;
  }
  return out;
}

const liste = [];
if (NUR !== 'slf') {
  const st = await smnStationen();
  console.log(`MeteoSchweiz: ${st.length} Stationen mit Böen`);
  for (const [k, s] of st.entries()) {
    const datei = path.join(KI, 'messungen', `smn-${s.code}.f32`);
    if (!(await frisch(datei))) {
      try { const r = await smnReihe(s.code); if (!r) { console.log(`  ${s.code}: keine Daten`); continue; } await schreibeReihe(datei, r, N); }
      catch (e) { console.log(`  ${s.code}: ${e.message}`); continue; }
    }
    liste.push(s);
    if ((k + 1) % 20 === 0) console.log(`  ${k + 1} von ${st.length}`);
  }
}
if (NUR !== 'smn') {
  const st = Object.values(slfListe(await holen(`${SLF_API}/public/api/imis/stations`, { text: false })) || {});
  console.log(`SLF: ${st.length} Stationen mit Wind`);
  for (const [k, s] of st.entries()) {
    const datei = path.join(KI, 'messungen', `slf-${s.code}.f32`);
    if (!(await frisch(datei))) {
      try { const r = await slfReihe(s.code); if (!r) { console.log(`  ${s.code}: keine Daten`); continue; } await schreibeReihe(datei, r, N); }
      catch (e) { console.log(`  ${s.code}: ${e.message}`); continue; }
    }
    liste.push({ code: s.code, name: s.name, src: 'slf', lat: s.lat, lon: s.lon, alt: s.alt });
    if ((k + 1) % 20 === 0) console.log(`  ${k + 1} von ${st.length}`);
  }
}
const bisher = (GLEICHER_BEGINN ? VORHER.stationen : []).filter(s => !liste.some(x => x.src === s.src && x.code === s.code) && (NUR && s.src !== NUR));
await jsonSchreiben(path.join(KI, 'stationen.json'), { t0: T0, n: N, stand: new Date().toISOString(), stationen: [...bisher, ...liste] });
console.log(`Fertig: ${liste.length + bisher.length} Stationen in ${path.join(KI, 'stationen.json')}`);
