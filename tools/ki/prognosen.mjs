#!/usr/bin/env node
// Wetter-KI, Schritt 2: alte Prognosen aus dem Archiv von Open-Meteo laden, an jeder Messstation.
//
//   node tools/ki/prognosen.mjs                  höchstens 4000 Abrufe heute (UTC-Tag, wie Open-Meteo zählt)
//   node tools/ki/prognosen.mjs --max 2500       anderes Tageslimit
//   node tools/ki/prognosen.mjs --modell icon_d2 nur ein Modell
//   node tools/ki/prognosen.mjs --stand          nur zeigen, wie viel schon da ist
//
// Reihenfolge: zuerst ICON-CH1 (1 km, das Modell, mit dem AFC rechnet, Archiv ab 29.7.2025), dann ICON-D2 (2 km, ab
// 24.11.2022, für mehr Jahre). Stationen nahe beim Berner Oberland zuerst. Jedes Stück (eine Station, 92 Tage) wird
// sofort gespeichert; ein neuer Start macht dort weiter, wo der letzte aufgehört hat. Sagt Open-Meteo «zu viel», hört
// das Werkzeug für heute auf. Der Server auf Railway hat ein eigenes Kontingent und ist davon nicht betroffen.
import path from 'node:path';
import { openMeteoWeight } from '../../lib/http.js';
import { haversineKm } from '../../lib/util.js';
import { REF_POINT } from '../../lib/plan.js';
import { KI, DAY, jsonLesen, jsonSchreiben } from './ablage.mjs';

const arg = k => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : null; };
const MAX = Number(arg('max') || 4000), NUR = arg('modell'), STAND = process.argv.includes('--stand');
const URL0 = (process.env.AFC_HISTORY_URL || 'https://historical-forecast-api.open-meteo.com').replace(/\/$/, '');
export const MODELLE = [
  { id: 'meteoswiss_icon_ch1', name: 'ICON-CH1', ab: Date.UTC(2025, 6, 29) },
  { id: 'icon_d2', name: 'ICON-D2', ab: Date.UTC(2022, 10, 24) }
];
// 9 Variablen kosten so viel wie eine (Open-Meteo zählt erst ab 10 anteilig mehr)
export const VARS = ['wind_speed_10m', 'wind_gusts_10m', 'wind_direction_10m', 'temperature_2m', 'shortwave_radiation', 'cloud_cover', 'pressure_msl', 'temperature_700hPa', 'wind_speed_850hPa'];
const STUECK = 92;   // Tage je Abruf
const ymd = ms => new Date(ms).toISOString().slice(0, 10);
const bis = Math.floor(Date.now() / DAY) * DAY - 2 * DAY;   // das Archiv ist bis vorgestern sicher vollständig

const stationen = (await jsonLesen(path.join(KI, 'stationen.json'), { stationen: [] })).stationen
  .sort((a, b) => haversineKm(REF_POINT.lat, REF_POINT.lon, a.lat, a.lon) - haversineKm(REF_POINT.lat, REF_POINT.lon, b.lat, b.lon));
if (!stationen.length) { console.error('Zuerst die Messungen laden: node tools/ki/messungen.mjs'); process.exit(1); }

const auftraege = [];
for (const m of MODELLE.filter(x => !NUR || x.id === NUR)) for (const s of stationen) for (let t = m.ab; t <= bis; t += STUECK * DAY) {
  const e = Math.min(bis, t + (STUECK - 1) * DAY);
  auftraege.push({ m, s, von: ymd(t), bis: ymd(e), datei: path.join(KI, 'prognosen', m.id, `${s.src}-${s.code}`, `${ymd(t)}.json`) });
}
// Das letzte Stück wächst jeden Tag: neu geladen wird es erst, wenn mindestens 30 Tage dazugekommen sind
const da = async a => { const j = await jsonLesen(a.datei); return !!j && Date.parse(a.bis) - Date.parse(j.bis) < 30 * DAY; };
const offen = [];
for (const a of auftraege) if (!(await da(a))) offen.push(a);
const url = a => `${URL0}/v1/forecast?latitude=${a.s.lat}&longitude=${a.s.lon}&start_date=${a.von}&end_date=${a.bis}&hourly=${VARS.join(',')}&models=${a.m.id}&timezone=GMT&wind_speed_unit=kmh`;
const gewicht = offen.reduce((t, a) => t + openMeteoWeight(url(a)), 0);
console.log(`${auftraege.length - offen.length} von ${auftraege.length} Stücken da, noch rund ${Math.round(gewicht)} Abrufe (${Math.ceil(gewicht / MAX)} Tage bei ${MAX} pro Tag)`);
if (STAND || !offen.length) process.exit(0);
// Bis dahin braucht der Herbsttest das Kontingent des Macs (Open-Meteo zählt ab Mitternacht UTC)
const FRUEHESTENS = Date.UTC(2026, 11, 25);
if (Date.now() < FRUEHESTENS && !process.argv.includes('--jetzt')) { console.log('Noch nicht: Bis zum 25.12.2026, 01:00 Uhr braucht der Herbsttest das Kontingent. Danach wieder starten.'); process.exit(0); }

const KF = path.join(KI, 'kontingent.json');
const heute = () => new Date().toISOString().slice(0, 10);
let k = await jsonLesen(KF, {});
if (k.tag !== heute()) k = { tag: heute(), abrufe: 0 };
let minute = [], fertig = 0;
for (const a of offen) {
  const u = url(a), w = openMeteoWeight(u);
  if (k.tag !== heute()) k = { tag: heute(), abrufe: 0 };
  if (k.abrufe + w > MAX) { console.log(`Tageslimit ${MAX} erreicht. Morgen wieder starten (nach 01:00 Uhr).`); break; }
  // höchstens 300 pro Minute und 4500 pro Stunde (Open-Meteo erlaubt 600 und 5000)
  const now = Date.now();
  minute = minute.filter(x => now - x.t < 60000);
  const proMin = minute.reduce((t, x) => t + x.w, 0);
  if (proMin + w > 300) await new Promise(r => setTimeout(r, 60000 - (now - minute[0].t) + 200));
  if ((k.stunde?.h === Math.floor(Date.now() / 3600000) ? k.stunde.w : 0) + w > 4500) { console.log('Stundenlimit, warte bis zur vollen Stunde'); await new Promise(r => setTimeout(r, 3600000 - Date.now() % 3600000 + 5000)); }
  let r;
  try { r = await fetch(u, { signal: AbortSignal.timeout(120000) }); }
  catch (e) { console.log(`  ${a.s.code} ${a.von}: ${e.message}, später nochmals`); await new Promise(r => setTimeout(r, 10000)); continue; }
  if (r.status === 429) { const t = await r.text(); console.log(`Open-Meteo sagt: zu viel (${t.slice(0, 120)}). Für heute Schluss.`); break; }
  const h = Math.floor(Date.now() / 3600000);
  k.abrufe = Math.round((k.abrufe + w) * 10) / 10; k.stunde = { h, w: (k.stunde?.h === h ? k.stunde.w : 0) + w };
  minute.push({ t: Date.now(), w });
  await jsonSchreiben(KF, k);
  if (!r.ok) { console.log(`  ${a.s.code} ${a.von}: HTTP ${r.status} ${(await r.text()).slice(0, 120)}`); continue; }
  const j = await r.json();
  await jsonSchreiben(a.datei, { modell: a.m.id, code: a.s.code, src: a.s.src, von: a.von, bis: a.bis, elevation: j.elevation, hourly: j.hourly });
  if (++fertig % 25 === 0) console.log(`  ${fertig} Stücke, heute ${Math.round(k.abrufe)} Abrufe`);
}
console.log(`Heute geladen: ${fertig} Stücke, ${Math.round(k.abrufe)} Abrufe. Noch offen: ${offen.length - fertig}.`);
