#!/usr/bin/env node
// Wetter-KI: «ähnliche Tage» als zweite Meinung zu den Böen, streng geprüft (lib/ki-aehnlich.js).
//
//   node tools/ki/lernen.mjs --export      zuerst: geprüfte Stunden mit KI und «heute» (ohne --ohne-stationstest)
//   node tools/ki/aehnlich.mjs             dann: Anteil und Zuschlag aus den Wahlwochen, blind geprüft am Testteil
//   node tools/ki/aehnlich.mjs --modell icon_d2
//
// Die Bibliothek sind die Messungen von MeteoSchweiz ab 2010 (2010 bis 2019 wird einmal geladen: data/ki/lang/). Für jeden
// Tag zählen nur Tage davor. Zwei Fälle: Ort mit eigener Station, und Ort ohne (Modell ohne diese Station gelernt, die
// ähnlichen Tage kommen von der Nachbarstation: ihre Korrektur zählt zu einem gelernten Teil).
import fs from 'node:fs/promises';
import path from 'node:path';
import { tagMerkmale, aehnlicheTage, medianVon, mischeBoeen, AEHNLICH_UTC, TAG_NF } from '../../lib/ki-aehnlich.js';
import { pruefe, urteil, jahreszeit, ortsart, gemessen } from '../../lib/ki-pruefung.js';
import { NIE_TIEFER } from '../../lib/ki.js';
import { druckLage } from '../../lib/ki-daten.js';
import { LEVELS } from '../../lib/scoring.js';
import { haversineKm } from '../../lib/util.js';
import { KI, T0, H, DAY, FELDER, leseReihe, schreibeReihe, jsonLesen } from './ablage.mjs';

const arg = k => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : null; };
const MODELL = arg('modell') || 'meteoswiss_icon_ch1', L0 = Date.UTC(2010, 0, 1), VOR = (T0 - L0) / H, STUFEN = Object.values(LEVELS);
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

/* ---------------------------------------------------------------- Messungen ab 2010 */
const { stationen, n: NH } = await jsonLesen(path.join(KI, 'stationen.json'), {});
const orte = await jsonLesen(path.join(KI, 'orte.json'), {});
const SMN = stationen.filter(s => s.src === 'smn'), N = VOR + NH, NT = Math.floor(N / 24);
async function lang(code) {
  const datei = path.join(KI, 'lang', `smn-${code}.f32`), c = code.toLowerCase();
  try { return await leseReihe(datei); } catch { /* noch nicht geladen */ }
  const r = await fetch(`https://data.geo.admin.ch/ch.meteoschweiz.ogd-smn/${c}/ogd-smn_${c}_h_historical_2010-2019.csv`, { signal: AbortSignal.timeout(180000) });
  // Stationen, die es erst seit 2020 gibt, haben keine Datei (der Speicher antwortet mit 403 oder 404): ohne Ablage weiter
  if (!r.ok && ![403, 404].includes(r.status)) throw new Error(`${code}: HTTP ${r.status}`);
  const zeilen = r.ok ? (await r.text()).split(/\r?\n/) : [''], kopf = zeilen[0].split(';').map(s => s.trim());
  const ti = kopf.indexOf('reference_timestamp'), sp = { w: 'fu3010h0', g: 'fu3010h1', d: 'dkl010h0', q: 'pp0qffh0' };
  const out = Object.fromEntries(FELDER.map(f => [f, new Float32Array(VOR).fill(NaN)]));
  for (const f of FELDER) sp[f] = kopf.indexOf(sp[f]);
  for (const zeile of zeilen.slice(1)) {
    const z = zeile.split(';'), m = /^(\d\d)\.(\d\d)\.(\d{4}) (\d\d):00/.exec(z[ti] || '');
    if (!m) continue;
    const i = (Date.UTC(+m[3], +m[2] - 1, +m[1], +m[4]) - L0) / H;
    if (i >= 0 && i < VOR) for (const f of FELDER) if (sp[f] >= 0 && z[sp[f]]) out[f][i] = Number(z[sp[f]]);
  }
  if (!r.ok) return out;
  await schreibeReihe(datei, out, VOR);
  return leseReihe(datei);
}
const R = {};
const warten = SMN.slice();
await Promise.all(Array.from({ length: 6 }, async () => {
  for (let s; (s = warten.pop());) {
    const a = await lang(s.code), b = await leseReihe(path.join(KI, 'messungen', `smn-${s.code}.f32`));
    R[s.code] = Object.fromEntries(FELDER.map(f => { const x = new Float32Array(N); x.set(a[f]); x.set(b[f], VOR); return [f, x]; }));
  }
}));
log(`${SMN.length} Stationen mit Messungen ab 2010`);

/* ---------------------------------------------------------------- Ähnliche Tage je Ort und Stunde */
const wert = (c, f, i) => { const v = R[c]?.[f][i]; return v === undefined || Number.isNaN(v) ? null : v; };
const wind = (c, i) => ({ w: wert(c, 'w', i), d: wert(c, 'd', i) });
function tag(code, t) {
  const i = t * 24 + AEHNLICH_UTC, q = (c, k = 0) => wert(c, 'q', i - k);
  return i < 12 ? null : tagMerkmale({ lug: q('LUG'), klo: q('KLO'), gve: q('GVE'), lug6: q('LUG', 6), klo6: q('KLO', 6), gve6: q('GVE', 6), klo12: q('KLO', 12), jun: wind('JUN', i), gue: wind('GUE', i), g: wert(code, 'g', i) }, L0 + t * DAY);
}
const bib = new Map(), cache = new Map();
function bibliothek(code) {
  let F = bib.get(code);
  if (!F) {
    F = new Float32Array(NT * TAG_NF).fill(NaN);
    for (let t = 0; t < NT; t++) { const x = tag(code, t); if (x) F.set(x, t * TAG_NF); }
    bib.set(code, F);
  }
  return F;
}
/** Median der Böen an ähnlichen Tagen, nur aus Tagen vor gestern; null, wenn der Morgen nicht gemessen ist. */
function aehnlich(code, ms) {
  const t = Math.floor((ms - L0) / DAY), std = (ms - L0) / H % 24;
  if (std <= AEHNLICH_UTC || !R[code]) return null;
  const key = `${code}|${t}`;
  let tage = cache.get(key);
  if (tage === undefined) { const x = tag(code, t); tage = x ? aehnlicheTage(bibliothek(code), x, t - 1) : null; cache.set(key, tage); }
  return tage ? medianVon(tage.map(e => wert(code, 'g', e * 24 + std))) : null;
}

/* ---------------------------------------------------------------- Proben */
const byKey = Object.fromEntries(stationen.map(s => [`${s.src}:${s.code}`, s]));
function nachbar(s) {   // wie tools/ki/lernen.mjs nachbar, aber nur MeteoSchweiz (dort reichen die Messungen bis 2010 zurück)
  let best = null;
  for (const t of SMN) {
    if (t.code === s.code && s.src === 'smn') continue;
    const dist = haversineKm(s.lat, s.lon, t.lat, t.lon), hoch = s.alt >= 1500;
    if ((hoch ? t.alt >= 1500 && dist <= 20 && Math.abs(t.alt - s.alt) <= 700 : (s.alt < 1100) === (t.alt < 1100) && t.alt < 1500 && dist <= 15 && Math.abs(t.alt - s.alt) <= 400) && (!best || dist < best.dist)) best = { t, dist };
  }
  return best?.t || null;
}
async function lies(name) {
  const out = [];
  for (const z of (await fs.readFile(path.join(KI, name), 'utf8')).split('\n')) {
    const [teil, ort, ms, lageKi, ow, og, , , hw, hg, , kg, sw, sg] = JSON.parse(z);
    if (hg == null || kg == null) continue;
    out.push({ teil, ort, ms, lageKi, ow, og, hw, hg, kg, sw, sg });
  }
  return out;
}
const mit = (await lies(`proben-${MODELL}.jsonl`)).filter(p => { if (!p.ort.startsWith('smn:')) return false; p.a = aehnlich(p.ort.slice(4), p.ms); return p.a != null; });
log(`${mit.length.toLocaleString('de-CH')} Stunden mit eigener Station und ähnlichen Tagen`);
const korr = new Map(mit.map(p => [`${p.ort}|${p.ms}`, p.a - p.kg]));   // was die ähnlichen Tage an der KI ändern würden
const ohne = (await lies(`proben-ohne-${MODELL}.jsonl`)).filter(p => {
  const s = byKey[p.ort]; if (s.nb === undefined) s.nb = nachbar(s);
  const k = s.nb && korr.get(`smn:${s.nb.code}|${p.ms}`);
  if (k == null) return false;
  p.a = Math.max(0, p.kg + k); return true;
});
log(`${ohne.length.toLocaleString('de-CH')} Stunden ohne eigene Station, ähnliche Tage vom Nachbarn (${new Set(ohne.map(p => p.ort)).size} Orte)`);

/* ---------------------------------------------------------------- Anteil und Zuschlag aus den Wahlwochen */
const mae = (ps, f) => ps.reduce((s, p) => s + Math.abs(p.og - f(p)), 0) / ps.length;
const verpasst = (ps, f) => STUFEN.map(L => ps.reduce((n, p) => n + (p.og >= L.gustHard && f(p) < L.gustHard ? 1 : 0), 0));
function lerne(ps, streng = true) {
  const out = {};
  for (const lage of new Set(ps.map(p => p.lageKi))) {
    const a = ps.filter(p => p.lageKi === lage), nieTiefer = streng && NIE_TIEFER.has(lage);
    if (a.length < 500) continue;
    const g = (anteil, zuschlag) => p => mischeBoeen({ ki: p.kg, aehnlich: p.a, heute: p.hg, w: p.hw }, { anteil, zuschlag, nieTiefer });
    let anteil = 0, best = Infinity;
    for (let x = 0; x <= 1.0001; x += 0.05) { const m = mae(a, p => p.kg + x * (p.a - p.kg)); if (m < best) { best = m; anteil = Math.round(x * 100) / 100; } }
    // Kleinster Zuschlag, mit dem bei keiner der drei Stufen mehr Gefahrenstunden verpasst werden als heute
    const soll = verpasst(a, p => p.hg);
    let zuschlag = 0;
    while (zuschlag < 25 && verpasst(a, g(anteil, zuschlag)).some((v, i) => v > soll[i])) zuschlag += 0.5;
    out[lage] = { anteil, zuschlag, nieTiefer, n: a.length };
  }
  return out;
}
const bericht = [`Wetter-KI mit ähnlichen Tagen, ${MODELL}, ${new Date().toISOString().slice(0, 16)} UTC`,
  'heute = AFC heute, sicher = Wetter-KI nie unter heute, aehnlich = KI und ähnliche Tage mit Anteil und Zuschlag je Lage (Föhn, Bise, Starkwind nie unter heute), frei = dasselbe, darf aber auch dort senken (nur zum Vergleich). Nur Böen, Wind wie heute.', ''];
for (const [titel, ps] of [['Mit eigener Station', mit], ['Ohne eigene Station (Nachbar)', ohne]]) {
  const par = lerne(ps.filter(p => p.teil === 'wahl')), test = ps.filter(p => p.teil === 'test');
  const misch = q => p => mischeBoeen({ ki: p.kg, aehnlich: p.a, heute: p.hg, w: p.hw }, q[p.lageKi] || { nieTiefer: true });
  const parFrei = lerne(ps.filter(p => p.teil === 'wahl'), false), neu = misch(par), frei = misch(parFrei);
  const erg = pruefe(test.map(p => {
    const i = VOR + (p.ms - T0) / H, l = druckLage(wert('LUG', 'q', i), wert('KLO', 'q', i), wert('GVE', 'q', i));
    return { ort: p.ort, ortsart: ortsart(orte[p.ort]), jahreszeit: jahreszeit(p.ms), lage: gemessen({ foehnObs: l.foehn, biseObs: l.bise, w: p.ow, g: p.og }), obs: { w: p.ow, g: p.og },
      v: { heute: { w: p.hw, g: p.hg }, sicher: { w: p.sw, g: p.sg }, aehnlich: { w: p.hw, g: neu(p) }, frei: { w: p.hw, g: frei(p) } } };
  }), { stufe: LEVELS.normal });
  const u = urteil(erg, { ki: 'aehnlich' }), uf = urteil(erg, { ki: 'frei' }).schlimmer.filter(x => !x.startsWith('Ort|'));
  bericht.push(`== ${titel}: ${u.urteil}`, `   Je Lage: ${Object.entries(par).map(([l, x]) => `${l} ${x.anteil}+${x.zuschlag}`).join(', ')}`, `   Frei je Lage: ${Object.entries(parFrei).map(([l, x]) => `${l} ${x.anteil}+${x.zuschlag}`).join(', ')}`,
    `   Verpasst mehr als heute (ohne Orte): aehnlich ${u.schlimmer.filter(x => !x.startsWith('Ort|')).join('; ') || 'nirgends'} | frei ${uf.join('; ') || 'nirgends'}`);
  bericht.push(`   ${'Gruppe'.padEnd(38)}${'Variante'.padEnd(10)} Böen  Bias Gefahr verpasst Fehlalarm  verpasst je Stufe  10 km/h zu tief`);
  for (const [gr, a] of Object.entries(erg).filter(([g]) => !g.startsWith('Ort|')).sort()) for (const [v, m] of Object.entries(a))
    bericht.push(`   ${(v === 'heute' ? `${gr} (${m.n})` : '').padEnd(38)}${v.padEnd(10)} ${String(m.boeen).padStart(4)} ${String(m.boeenBias).padStart(5)} ${String(m.gefahr).padStart(6)} ${String(m.verpasst).padStart(8)} ${String(m.fehlalarm).padStart(9)}  ${m.verpasstStufen.join('/').padEnd(18)} ${m.starkUnter}`);
  const o = Object.entries(erg).filter(([g]) => g.startsWith('Ort|'));
  bericht.push(`   Orte: ${o.filter(([, a]) => a.aehnlich.boeen < a.heute.boeen).length} von ${o.length} mit kleinerem Böenfehler, ${o.filter(([, a]) => a.aehnlich.verpasst > a.heute.verpasst).length} mit mehr verpassten Gefahrenstunden (Normal)`);
  bericht.push(...o.map(([g, a]) => [g.slice(4), a.aehnlich.verpasst - a.heute.verpasst, a.heute]).filter(x => x[1] > 0).sort((a, b) => b[1] - a[1]).slice(0, 15).map(([g, d, h]) => `     ${g} ${byKey[g]?.name || ''}: ${d} mehr als heute (${h.verpasst} von ${h.gefahr})`), '');
}
await fs.writeFile(path.join(KI, `aehnlich-${MODELL}-${new Date().toISOString().slice(0, 10)}.txt`), bericht.join('\n'));
console.log('\n' + bericht.join('\n'));
