#!/usr/bin/env node
// Wetter-KI, Schritt 4 und 5: lernen und blind prüfen (auf dem Mac).
//
//   node tools/ki/lernen.mjs                          ICON-CH1: lernen bis März 2026, prüfen ab April 2026
//   node tools/ki/lernen.mjs --modell icon_d2         ICON-D2: lernen bis Oktober 2025, prüfen ab November 2025
//   node tools/ki/lernen.mjs --modell ecmwf_ifs       ECMWF: lernen ab 2020 (sieben Jahre), prüfen ab November 2025
//   node tools/ki/lernen.mjs --test-ab 2026-06-01     anderer Beginn des Prüfteils (alles davor wird gelernt)
//   node tools/ki/lernen.mjs --rollend                dazu jeden Testmonat mit allem bis dahin neu lernen (wie im Betrieb)
//   node tools/ki/lernen.mjs --rollend --schreiben    Modell nach lib/ki-modell.json, nur wenn keine Prüfung «gefährlicher» sagt
//   node tools/ki/lernen.mjs --export                 dazu alle geprüften Stunden nach data/ki/proben-<modell>.jsonl
//   node tools/ki/lernen.mjs --ohne-stationstest      ohne den Test mit weggelassenen Stationen (schneller)
//
// Ablauf: Proben bauen (jede Stunde 7 bis 20 Uhr an jeder Station mit Prognose und Messung), Bäume und lineare
// Statistik lernen (Lernteil). In der Zeit danach abwechselnd eine Woche für den Abbruch und eine für die Wahl (Bäume oder
// linear) und «darf senken», beides auch mit ganzen Stationen, die beim Lernen fehlten (wie ein Startplatz ohne Station).
// Erst dann, nur mit der gewählten Art, der Testteil, den nichts davon je gesehen hat, gegen das, was AFC heute rechnet. Bericht: data/ki/bericht-<modell>-<datum>.txt und .json
import fs from 'node:fs/promises';
import path from 'node:path';
import { MERKMALE, NM, IDX, merkmale, lageVon, lerneLinear, vorhersage, anwenden, sdiff } from '../../lib/ki.js';
import { pruefe, urteil, mehrVerpasst, nieTieferAlsHeute, tieferBelegen, lernenNachspielen, heuteAnwenden, jahreszeit, ortsart, gemessen } from '../../lib/ki-pruefung.js';
import { zeitVon, druckLage, KI_VON, KI_BIS } from '../../lib/ki-daten.js';
import { STATION_DAYS } from '../../lib/learn.js';
import { LEVELS } from '../../lib/scoring.js';
import { haversineKm, gustMissing, isNum } from '../../lib/util.js';
import { KI, ROOT, T0, H, DAY, leseReihe, jsonLesen, jsonSchreiben } from './ablage.mjs';
import { lerneBaeume, geteilt } from './kerne.mjs';

const arg = k => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : null; };
const hat = k => process.argv.includes('--' + k);
const MODELL = arg('modell') || 'meteoswiss_icon_ch1';
const PLAN = {
  meteoswiss_icon_ch1: { ab: '2025-07-29', valAb: '2026-02-01', testAb: '2026-04-01' },
  icon_d2: { ab: '2022-11-24', valAb: '2025-05-01', testAb: '2025-11-01' },
  ecmwf_ifs: { ab: '2020-01-01', valAb: '2025-05-01', testAb: '2025-11-01' }
}[MODELL];
if (!PLAN) { console.error(`Unbekanntes Modell ${MODELL}`); process.exit(1); }
const testAb = Date.parse(arg('test-ab') || PLAN.testAb), valAb = arg('test-ab') ? testAb - 60 * DAY : Date.parse(PLAN.valAb), ab = Date.parse(PLAN.ab);
const BAEUME = Number(arg('baeume') || 300), STUFE = LEVELS.normal;
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

/* ---------------------------------------------------------------- Daten */
const { stationen, n: NH, t0 } = await jsonLesen(path.join(KI, 'stationen.json'), {});
const orte = await jsonLesen(path.join(KI, 'orte.json'), {});
if (!stationen?.length || !Object.keys(orte).length) { console.error('Zuerst: node tools/ki/messungen.mjs und node tools/ki/merkmale.mjs'); process.exit(1); }

if (t0 !== T0) { console.error('Die Messungen haben einen anderen Beginn. Zuerst neu laden: node tools/ki/messungen.mjs'); process.exit(1); }

const FV = ['wind_speed_10m', 'wind_gusts_10m', 'wind_direction_10m', 'temperature_2m', 'shortwave_radiation', 'cloud_cover', 'pressure_msl', 'temperature_700hPa', 'wind_speed_850hPa'];
async function prognose(modell, s) {
  const dir = path.join(KI, 'prognosen', modell, `${s.src}-${s.code}`);
  let files = []; try { files = await fs.readdir(dir); } catch { return null; }
  const out = Object.fromEntries(FV.map(v => [v, new Float32Array(NH).fill(NaN)]));
  let n = 0;
  for (const f of files.filter(f => f.endsWith('.json'))) {
    const j = JSON.parse(await fs.readFile(path.join(dir, f), 'utf8')), h = j.hourly;
    if (!h?.time) continue;
    for (let k = 0; k < h.time.length; k++) {
      const i = (Date.parse(h.time[k] + ':00Z') - T0) / H;
      if (!(i >= 0 && i < NH)) continue;
      for (const v of FV) { const x = h[v]?.[k]; if (isNum(x)) out[v][i] = x; }
      n++;
    }
  }
  return n ? out : null;
}
log(`Modell ${MODELL}: lernen ${PLAN.ab} bis ${new Date(valAb).toISOString().slice(0, 10)}, Abbruch/Belegen bis ${new Date(testAb).toISOString().slice(0, 10)}, Test danach`);
const ST = [];
for (const s of stationen) {
  const key = `${s.src}:${s.code}`, o = orte[key];
  if (!o) continue;
  let fc = await prognose(MODELL, s);
  if (!fc) continue;
  // ICON-CH1 und ECMWF haben im Archiv keine Druckflächen: Höhenwind und Temperatur auf 700 hPa dann aus ICON-D2 am selben Ort
  if (MODELL !== 'icon_d2' && !fc.temperature_700hPa.some(x => !Number.isNaN(x))) {
    const d2 = await prognose('icon_d2', s);
    if (d2) { fc.temperature_700hPa = d2.temperature_700hPa; fc.wind_speed_850hPa = d2.wind_speed_850hPa; }
  }
  const obs = await leseReihe(path.join(KI, 'messungen', `${s.src}-${s.code}.f32`)).catch(() => null);
  if (!obs) continue;
  ST.push({ ...s, key, o, fc, obs, art: ortsart(o) });
}
const byCode = Object.fromEntries(ST.map(s => [s.key, s]));
const druckSt = c => byCode[`smn:${c}`];
const [LUG, KLO, GVE] = ['LUG', 'KLO', 'GVE'].map(druckSt);
if (!LUG || !KLO || !GVE) { console.error('Lugano, Kloten und Genf fehlen (Föhn- und Bisedruck)'); process.exit(1); }
log(`${ST.length} Stationen mit Prognose und Messung`);

// Proben zählen, dann füllen
const bisMs = T0 + NH * H;
const stunden = [];
for (let i = Math.max(0, (ab - T0) / H); i < NH; i++) { const z = zeitVon(T0 + i * H); if (z.stunde >= KI_VON && z.stunde <= KI_BIS) stunden.push(i); }
let N = 0;
for (const s of ST) for (const i of stunden) if (!Number.isNaN(s.fc.wind_speed_10m[i]) && !Number.isNaN(s.obs.w[i]) && !Number.isNaN(s.obs.g[i])) N++;
log(`${N.toLocaleString('de-CH')} Proben`);
const X = new Float32Array(N * NM), P = {
  st: new Uint16Array(N), i: new Uint32Array(N), lage: new Array(N),
  fw: new Float32Array(N), fg: new Float32Array(N), fd: new Float32Array(N),
  ow: new Float32Array(N), og: new Float32Array(N), od: new Float32Array(N), fo: new Float32Array(N), bo: new Float32Array(N)
};
const x = new Float64Array(NM);
let k = 0;
for (const [si, s] of ST.entries()) for (const i of stunden) {
  const fw = s.fc.wind_speed_10m[i], ow = s.obs.w[i], og = s.obs.g[i];
  if (Number.isNaN(fw) || Number.isNaN(ow) || Number.isNaN(og)) continue;
  const f = s.fc, n = v => (Number.isNaN(v) ? null : v);
  const lage = { ...druckLage(n(LUG.fc.pressure_msl[i]), n(KLO.fc.pressure_msl[i]), n(GVE.fc.pressure_msl[i])), t700: n(f.temperature_700hPa[i]), w850: n(f.wind_speed_850hPa[i]) };
  // Das Archiv liefert seit Dezember 2026 jede dritte Stunde Böen von 0: das ist «fehlt», nicht «windstill»
  const g0 = n(f.wind_gusts_10m[i]), g = g0 != null && gustMissing(fw, g0) ? null : g0;
  const p = { w: fw, g, d: n(f.wind_direction_10m[i]), t2: n(f.temperature_2m[i]), sonne: n(f.shortwave_radiation[i]), wolken: n(f.cloud_cover[i]) };
  merkmale(p, lage, s.o, zeitVon(T0 + i * H), x);
  X.set(x, k * NM);
  P.st[k] = si; P.i[k] = i; P.lage[k] = lageVon({ ...p, foehn: lage.foehn, bise: lage.bise });
  P.fw[k] = fw; P.fg[k] = p.g ?? NaN; P.fd[k] = p.d ?? NaN; P.ow[k] = ow; P.og[k] = og; P.od[k] = s.obs.d[i];
  const mo = druckLage(n(LUG.obs.q[i]), n(KLO.obs.q[i]), n(GVE.obs.q[i]));
  P.fo[k] = mo.foehn ?? NaN; P.bo[k] = mo.bise ?? NaN;
  k++;
}
const msOf = j => T0 + P.i[j] * H;
const clampT = (v, a) => (Number.isNaN(v) ? NaN : Math.max(-a, Math.min(a, v)));
const ziel = {
  dw: j => clampT(P.ow[j] - P.fw[j], 40),
  dg: j => (Number.isNaN(P.fg[j]) ? NaN : clampT(P.og[j] - P.fg[j], 50)),
  dd: j => (P.ow[j] >= 8 && P.fw[j] >= 8 && !Number.isNaN(P.od[j]) && !Number.isNaN(P.fd[j]) ? clampT(sdiff(P.od[j], P.fd[j]), 90) : NaN)
};

/* ---------------------------------------------------------------- Teile */
const teil = j => { const ms = msOf(j); return ms < valAb ? 'lern' : ms >= testAb ? 'test' : Math.floor((ms - valAb) / (7 * DAY)) % 2 ? 'wahl' : 'abbruch'; };
function auswahl(filter) {
  const idx = []; for (let j = 0; j < N; j++) if (filter(j)) idx.push(j);
  const Xs = geteilt(Float32Array, idx.length * NM);
  idx.forEach((j, q) => Xs.set(X.subarray(j * NM, (j + 1) * NM), q * NM));
  const y = Object.fromEntries(Object.entries(ziel).map(([z, f]) => { const a = geteilt(Float64Array, idx.length); idx.forEach((j, q) => { a[q] = f(j); }); return [z, a]; }));
  return { idx, X: Xs, n: idx.length, y, lagen: idx.map(j => P.lage[j]) };
}
async function lerne(lernF, valF, art) {
  const L = auswahl(lernF), V = auswahl(valF);
  log(`  lernen (${art}): ${L.n.toLocaleString('de-CH')} Proben, Abbruch an ${V.n.toLocaleString('de-CH')}`);
  const ziele = {};
  if (art === 'baeume') {
    const Z = ['dw', 'dg', 'dd'], fertig = await Promise.all([
      ...Z.map(z => lerneBaeume(L.X, L.y[z], L.n, { baeume: BAEUME, valX: V.X, valY: V.y[z], valN: V.n, seed: 3 })),
      lerneBaeume(L.X, L.y.dg, L.n, { baeume: BAEUME, loss: 'quantil', tau: 0.8, valX: V.X, valY: V.y.dg, valN: V.n, seed: 5 })
    ]);
    Z.concat('dg80').forEach((z, q) => { ziele[z] = fertig[q]; });
  } else {
    for (const z of ['dw', 'dg', 'dd']) ziele[z] = lerneLinear(L.X, L.y[z], L.n, L.lagen);
    // Oberer Wert: lineare Böenkorrektur plus das 80-%-Quantil ihrer Reste je Lage (am Prüfteil)
    const dg80 = JSON.parse(JSON.stringify(ziele.dg)), reste = {};
    const xs = new Float64Array(NM);
    for (let q = 0; q < V.n; q++) {
      if (Number.isNaN(V.y.dg[q])) continue;
      for (let f = 0; f < NM; f++) xs[f] = V.X[q * NM + f];
      const pr = vorhersage({ art: 'linear', ziele: { dg: ziele.dg } }, xs, V.lagen[q]).dg;
      (reste[V.lagen[q] in dg80 ? V.lagen[q] : 'alle'] ||= []).push(V.y.dg[q] - pr);
    }
    for (const [lg, r] of Object.entries(reste)) { r.sort((a, b) => a - b); if (dg80[lg]) dg80[lg].w[0] = Math.round((dg80[lg].w[0] + r[Math.floor(0.8 * (r.length - 1))]) * 1000) / 1000; }
    ziele.dg80 = dg80;
  }
  return { art, modell: MODELL, ziele };
}

/* ---------------------------------------------------------------- Was AFC heute rechnet (30-Tage-Lernen nachgespielt) */
function zeilenVon(filterMs, wert = null) {
  const rows = [];
  for (let j = 0; j < N; j++) {
    const ms = msOf(j);
    if (!filterMs(ms)) continue;
    const z = zeitVon(ms), v = wert ? wert(j) : { w: P.fw[j], g: P.fg[j] };
    if (!isNum(v?.g)) continue;
    rows.push({ code: ST[P.st[j]].key, ms, hour: z.stunde, pw: v.w, pg: v.g, pd: P.fd[j], ow: P.ow[j], og: P.og[j] });
  }
  return rows;
}
log('Nachspielen, was AFC heute rechnet (30-Tage-Lernen, jeden Tag neu)');
const vorlauf = valAb - (STATION_DAYS + 1) * DAY;
const HEUTE = lernenNachspielen(zeilenVon(ms => ms >= vorlauf), valAb, bisMs);
const tagVon = ms => Math.floor(ms / DAY);
const heuteBei = (key, ms) => HEUTE.get(`${key}|${tagVon(ms)}`);

/** Nachbar für einen Startplatz ohne Station, wie lib/plan.js learnedFor/valleyFor: andere Station, die heute dafür zählen würde. */
function nachbar(s) {
  let best = null;
  for (const t of ST) {
    if (t === s) continue;
    const dist = haversineKm(s.lat, s.lon, t.lat, t.lon);
    const ok = s.alt >= 1500 ? t.alt >= 1500 && dist <= 20 && Math.abs(t.alt - s.alt) <= 700 : s.alt < 1100 ? t.alt < 1100 && dist <= 15 : false;
    if (ok && (!best || dist < best.dist)) best = { t, dist };
  }
  return best?.t || null;
}

/* ---------------------------------------------------------------- Proben für den Prüfstand */
const xs = new Float64Array(NM);
function proben(filter, modelle, { tiefer = {}, nachbarn = false } = {}) {
  const out = [];
  for (let j = 0; j < N; j++) {
    if (!filter(j)) continue;
    const s = ST[P.st[j]], ms = msOf(j), z = zeitVon(ms);
    for (let f = 0; f < NM; f++) xs[f] = X[j * NM + f];
    const basis = { w: P.fw[j], g: Number.isNaN(P.fg[j]) ? null : P.fg[j], d: Number.isNaN(P.fd[j]) ? null : P.fd[j] };
    const lern = nachbarn ? (s.nb ??= nachbar(s) || false) : s;
    const lh = lern ? heuteBei(lern.key, ms) : null;
    const m = typeof modelle === 'function' ? modelle(s) : modelle;
    const k0 = vorhersage(m, xs, P.lage[j]);
    const heute = heuteAnwenden(basis, lh, { alt: s.alt, hour: z.stunde });
    const warnung = (isNum(basis.g) && basis.g >= STUFE.gustHard) || basis.w >= STUFE.windHard;
    const ki = anwenden(basis, k0, { lage: P.lage[j], warnung, tieferErlaubt: tiefer });
    const frei = anwenden(basis, k0, { lage: P.lage[j], warnung, tieferErlaubt: Object.fromEntries(Object.keys(tiefer).concat(['ruhig', 'thermik', 'west']).map(l => [l, true])) });
    out.push({
      j, ort: s.key, ortsart: s.art, jahreszeit: jahreszeit(ms), lageKi: P.lage[j],
      lage: gemessen({ foehnObs: P.fo[j], biseObs: P.bo[j], w: P.ow[j], g: P.og[j] }),
      obs: { w: P.ow[j], g: P.og[j], d: Number.isNaN(P.od[j]) ? null : P.od[j] },
      v: { prognose: { ...basis, gWarn: basis.g }, heute, ki, sicher: nieTieferAlsHeute(ki, heute), 'ki-frei': nieTieferAlsHeute(frei, heute, { ohneGrenze: true }) }
    });
  }
  return out;
}
/** KI plus das 30-Tage-Lernen auf dem, was die KI noch falsch macht. */
function plusHeute(ps, vorher) {
  const rows = [...vorher, ...ps].filter(p => isNum(p.v.ki.g)).map(p => { const ms = msOf(p.j); return { code: p.ort, ms, hour: zeitVon(ms).stunde, pw: p.v.ki.w, pg: p.v.ki.g, pd: p.v.ki.d, ow: p.obs.w, og: p.obs.g }; });
  const L = lernenNachspielen(rows, ps.reduce((m, p) => Math.min(m, msOf(p.j)), Infinity), bisMs);
  for (const p of ps) {
    const ms = msOf(p.j), s = byCode[p.ort], l = L.get(`${p.ort}|${tagVon(ms)}`);
    const r = heuteAnwenden(p.v.ki, l, { alt: s.alt, hour: zeitVon(ms).stunde });
    p.v['ki+heute'] = { ...r, gWarn: Math.max(r.g ?? -1, p.v.ki.gWarn ?? -1) };
  }
}

/* ---------------------------------------------------------------- Lernen, belegen, wählen, prüfen */
const isoTag = ms => new Date(ms).toISOString().slice(0, 10);
const ergebnis = { modell: MODELL, stand: new Date().toISOString(), zeitraum: { lernen: [PLAN.ab, isoTag(valAb)], abbruch: [isoTag(valAb), isoTag(testAb)], test: [isoTag(testAb), isoTag(bisMs)] }, stationen: ST.length, proben: N, arten: {} };
const GRUPPEN = 5, gruppe = s => [...s.key].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7) % GRUPPEN;
const ohneOrt = hat('ohne-stationstest');
const summe = o => o.verpasstStufen.reduce((a, b) => a + b, 0);
const kandidaten = {};
// Alles hier sieht nur Lernteil, Abbruch- und Wahlwochen. Der Testteil kommt erst nach der Wahl, und nur einmal.
for (const art of ['baeume', 'linear']) {
  const m = await lerne(j => teil(j) === 'lern', j => teil(j) === 'abbruch', art);
  const roh = proben(j => teil(j) === 'wahl', m);
  let tiefer = {}, fm = null, rohOhne = null;
  if (!ohneOrt) {
    // Dasselbe mit weggelassenen Stationen (wie ein Startplatz ohne eigene Station): Senken muss auch dort belegt sein
    fm = await Promise.all(Array.from({ length: GRUPPEN }, (_, g) => lerne(j => teil(j) === 'lern' && gruppe(ST[P.st[j]]) !== g, j => teil(j) === 'abbruch' && gruppe(ST[P.st[j]]) !== g, art)));
    rohOhne = proben(j => teil(j) === 'wahl', s => fm[gruppe(s)], { nachbarn: true });
    const a = tieferBelegen(roh, { stufe: STUFE }), b = tieferBelegen(rohOhne, { stufe: STUFE });
    tiefer = Object.fromEntries(Object.keys(a).map(l => [l, a[l] === true && b[l] === true]));
  }
  const erg = pruefe(proben(j => teil(j) === 'wahl', m, { tiefer }), { stufe: STUFE });
  const ergOhne = fm ? pruefe(proben(j => teil(j) === 'wahl', s => fm[gruppe(s)], { tiefer, nachbarn: true }), { stufe: STUFE }) : null;
  const u = [urteil(erg, { ki: 'sicher' }).urteil, ...(ergOhne ? [urteil(ergOhne, { ki: 'sicher' }).urteil] : [])];
  const fehler = [erg, ergOhne].filter(Boolean).map(e => e.alle.sicher.boeen);
  kandidaten[art] = { m, fm, tiefer, gefaehrlich: u.includes('gefährlicher'), fehler: fehler.reduce((a, b) => a + b, 0) / fehler.length };
  ergebnis.arten[art] = { tieferErlaubt: tiefer, wahlwochen: u, boeen: Math.round(kandidaten[art].fehler * 100) / 100, verpasst: summe(erg.alle.sicher), baeume: art === 'baeume' ? Object.fromEntries(Object.entries(m.ziele).map(([z, v]) => [z, v.baeume.length])) : undefined };
  log(`  ${art}: Wahlwochen ${u.join(', ')}, Böenfehler ${ergebnis.arten[art].boeen}`);
}
// Wahl: nie eine gefährlichere; sonst die mit kleinerem Böenfehler; bei weniger als 2 % Unterschied die einfachere (linear)
const gut = Object.entries(kandidaten).filter(([, c]) => !c.gefaehrlich).sort((a, b) => a[1].fehler - b[1].fehler).map(([a]) => a);
const wahl = gut.length === 2 && kandidaten.linear.fehler <= kandidaten.baeume.fehler * 1.02 ? 'linear' : gut[0] || null;
ergebnis.wahl = wahl;
if (wahl) {
  const { m, fm, tiefer } = kandidaten[wahl], imTest = j => teil(j) === 'test';
  log(`Gewählt: ${wahl}. Blinder Test ab ${isoTag(testAb)}`);
  const blind = pt => { const erg = pruefe(pt, { stufe: STUFE }); return { urteil: urteil(erg, { ki: 'sicher' }), urteilKi: urteil(erg), gruppen: erg }; };
  const pt = proben(imTest, m, { tiefer });
  plusHeute(pt, proben(j => ['abbruch', 'wahl'].includes(teil(j)), m, { tiefer }));
  ergebnis.test = blind(pt);
  if (hat('export')) {
    // Alle Wahl- und Teststunden mit jeder Variante, für Versuche ausserhalb dieses Werkzeugs
    // «ohne»: dieselbe Stunde, als hätte der Ort keine eigene Station (Modell ohne sie gelernt, 30-Tage-Lernen vom Nachbarn)
    const zeile = p => JSON.stringify([teil(p.j), p.ort, msOf(p.j), p.lageKi, p.obs.w, p.obs.g, ...['prognose', 'heute', 'ki', 'sicher', 'ki-frei'].flatMap(v => [p.v[v].w, p.v[v].g])]);
    await fs.writeFile(path.join(KI, `proben-${MODELL}.jsonl`), [...proben(j => teil(j) === 'wahl', m, { tiefer }), ...pt].map(zeile).join('\n'));
    if (fm) await fs.writeFile(path.join(KI, `proben-ohne-${MODELL}.jsonl`), proben(j => ['wahl', 'test'].includes(teil(j)), s => fm[gruppe(s)], { tiefer, nachbarn: true }).map(zeile).join('\n'));
  }
  if (fm) { log('Blinder Test ohne eigene Station'); ergebnis.stationstest = blind(proben(imTest, s => fm[gruppe(s)], { tiefer, nachbarn: true })); }
  if (hat('rollend')) {
    // Wie im Betrieb: jeden Monat neu lernen mit allem, was bis dahin da war, dann nur diesen Monat prüfen
    const alle = [], d0 = new Date(testAb);
    for (let mo = 0; ; mo++) {
      const von = mo ? Date.UTC(d0.getUTCFullYear(), d0.getUTCMonth() + mo, 1) : testAb, bis = Math.min(bisMs, Date.UTC(d0.getUTCFullYear(), d0.getUTCMonth() + mo + 1, 1));
      if (von >= bisMs) break;
      log(`Rollend: ${isoTag(von)} bis ${isoTag(bis)}`);
      const mm = await lerne(j => msOf(j) < von - 60 * DAY, j => msOf(j) >= von - 60 * DAY && msOf(j) < von, wahl);
      for (const p of proben(j => msOf(j) >= von && msOf(j) < bis, mm, { tiefer })) alle.push(p);
    }
    ergebnis.rollend = blind(alle);
  }
}
const tag = isoTag(Date.now());
await jsonSchreiben(path.join(KI, `bericht-${MODELL}-${tag}.json`), ergebnis);
await fs.writeFile(path.join(KI, `bericht-${MODELL}-${tag}.txt`), bericht(ergebnis));
console.log('\n' + bericht(ergebnis));

if (hat('schreiben')) {
  const pruefungen = [ergebnis.test, ergebnis.stationstest, ergebnis.rollend];
  if (!pruefungen.every(t => t && t.urteil.urteil !== 'gefährlicher')) console.log('Kein Modell geschrieben: es braucht den blinden Test, den Test ohne eigene Station und --rollend, und keiner darf «gefährlicher» sagen.');
  else {
    // Für den Betrieb mit allen Daten neu gelernt (die letzten 60 Tage für den Abbruch), wie im rollenden Test geprüft
    log('Modell für den Betrieb: neu lernen mit allen Daten');
    const m = await lerne(j => msOf(j) < bisMs - 60 * DAY, j => msOf(j) >= bisMs - 60 * DAY, wahl), a = ergebnis.rollend.gruppen.alle;
    await fs.writeFile(path.join(ROOT, 'lib', 'ki-modell.json'), JSON.stringify({
      version: 1, art: wahl, modell: MODELL, gelernt: tag, zeitraum: { ...ergebnis.zeitraum, betrieb: [PLAN.ab, isoTag(bisMs)] }, merkmale: MERKMALE.map(m => m[0]),
      tieferErlaubt: kandidaten[wahl].tiefer, ziele: m.ziele,
      pruefung: { urteil: ergebnis.test.urteil.urteil, stationstest: ergebnis.stationstest.urteil.urteil, rollend: ergebnis.rollend.urteil.urteil, heute: a.heute, sicher: a.sicher }
    }));
    console.log(`Modell geschrieben: lib/ki-modell.json (${wahl})`);
  }
}

/* ---------------------------------------------------------------- Bericht als Text */
function bericht(e) {
  const z = [], f = v => (v == null ? '–' : String(v)).padStart(5), V = ['prognose', 'heute', 'ki', 'sicher', 'ki+heute'];
  z.push(`Wetter-KI, Prüfbericht ${e.modell}, ${e.stand.slice(0, 16).replace('T', ' ')} UTC`);
  z.push(`Gelernt ${e.zeitraum.lernen.join(' bis ')}, Abbruch und Wahl (abwechselnde Wochen) ${e.zeitraum.abbruch.join(' bis ')}, blind geprüft ${e.zeitraum.test.join(' bis ')}`);
  z.push(`${e.stationen} Stationen, ${e.proben.toLocaleString('de-CH')} Stunden (7 bis 20 Uhr). Gefahrenstunde: Böen ab ${STUFE.gustHard} oder Wind ab ${STUFE.windHard} km/h (Stufe Normal).`);
  z.push('Varianten: prognose = nackt, heute = AFC heute (30-Tage-Lernen, nachgespielt mit Stundenwerten), ki = Wetter-KI allein, sicher = KI, aber nie weniger als heute (das käme in die App), ki+heute = KI und danach 30-Tage-Lernen.');
  const monate = new Set(P.i.subarray(0, k).reduce((a, i) => { const ms = T0 + i * H; if (ms < valAb && a.at(-1) !== isoTag(ms).slice(5, 7)) a.push(isoTag(ms).slice(5, 7)); return a; }, []));
  if (monate.size < 12) z.push(`Achtung: im Lernteil fehlen die Monate ${Array.from({ length: 12 }, (_, i) => String(i + 1).padStart(2, '0')).filter(m => !monate.has(m)).join(', ')}.`);
  z.push('');
  for (const [art, a] of Object.entries(e.arten)) z.push(`${art === 'baeume' ? 'Entscheidungsbäume' : 'Lineare Statistik je Lage'}: Wahlwochen ${a.wahlwochen.join(' / ')}, Böenfehler ${a.boeen}, darf senken in: ${Object.entries(a.tieferErlaubt).filter(([, v]) => v).map(([l]) => l).join(', ') || 'keiner Lage'}`);
  z.push(`Gewählt: ${e.wahl || 'keine (alle gefährlicher als heute)'}\n`);
  const tabelle = (titel, t) => {
    z.push(`== ${titel}: ${t.urteil.urteil}${t.urteil.schlimmer.length ? ' – ' + t.urteil.schlimmer.join('; ') : ''} (KI allein: ${t.urteilKi.urteil})`);
    z.push(`  ${'Gruppe'.padEnd(34)}${'Variante'.padEnd(10)}  Wind  Böen Richt. Gefahr verpasst Fehlalarm  verpasst je Stufe`);
    for (const [g, a] of Object.entries(t.gruppen).filter(([g]) => !g.startsWith('Ort|')).sort()) for (const v of V) if (a[v]) {
      const m = a[v];
      z.push(`  ${(v === 'prognose' ? `${g} (${m.n})` : '').padEnd(34)}${v.padEnd(10)}${f(m.wind)} ${f(m.boeen)} ${f(m.richtung)}° ${f(m.gefahr)} ${f(m.verpasst)}    ${f(m.fehlalarm)}      ${m.verpasstStufen.join('/')}`);
    }
    const orte = Object.entries(t.gruppen).filter(([g, a]) => g.startsWith('Ort|') && a.sicher && a.heute);
    const schlimm = orte.filter(([, a]) => mehrVerpasst(a.sicher, a.heute));
    z.push(`  Orte: an ${orte.filter(([, a]) => a.sicher.boeen < a.heute.boeen).length} von ${orte.length} trifft «sicher» die Böen besser als heute. Mehr Gefahrenstunden verpasst: ${schlimm.length ? schlimm.map(([g]) => g.slice(4)).join(', ') : 'nirgends'}\n`);
  };
  if (e.test) tabelle('Blinder Test', e.test);
  if (e.stationstest) tabelle('Ohne eigene Station (beim Lernen weggelassen)', e.stationstest);
  if (e.rollend) tabelle('Rollend, jeden Monat neu gelernt', e.rollend);
  return z.join('\n') + '\n';
}
