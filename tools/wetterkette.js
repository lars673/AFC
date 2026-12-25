#!/usr/bin/env node
// Wetterkette (lib/wetterkette.js): lernen und prüfen.
//
//   node tools/wetterkette.js --lernen
//       lernt aus den Stundenwerten 2020 bis 2024, prüft an 2025 und 2026 und schreibt lib/wetterkette.json
//   node tools/wetterkette.js --pruefen --daten ordner --from 2026-04-01 --to 2026-06-30
//       weiss die Kette mehr als die Prognose? Braucht die Zwischenspeicher von tools/backtest.js im Ordner
//   node tools/wetterkette.js --fehlalarme --daten ordner --zeiten 2026-04-01:2026-06-30,2026-09-01:2026-11-30
//       Föhn: was bringt die Kette zusätzlich zu den heutigen Föhnregeln der App, und wie oft warnt sie umsonst?
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { REGIONEN, EREIGNISSE, eingetreten, merkmale, lernen, chance, auc, erkannt } from '../lib/wetterkette.js';
import { regionalFromObs } from '../lib/regional.js';
import { foehnFromAloft, foehnFromGradient, worstLevel } from '../lib/scoring.js';
import { zoneById, foehnFuerZone, regionalFuerZone } from '../lib/wetterzonen.js';
import { haversineKm } from '../lib/util.js';

const arg = k => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : null; };
const VARS = { wind: 'fu3010h0', gust: 'fu3010h1', dir: 'dkl010h0', rh: 'ure200h0', rain: 'rre150h0', qff: 'pp0qffh0', foehn: 'wcc006h0' };
const SMN = 'https://data.geo.admin.ch/ch.meteoschweiz.ogd-smn', H = 3600000, T0 = Date.UTC(2020, 0, 1), N = Math.ceil((Date.now() - T0) / H);
const stunde = ms => Math.round((ms - T0) / H), pz = x => (x === null ? ' –' : String(Math.round(x * 100)).padStart(3));

async function meta() {
  const b = await (await fetch(`${SMN}/ogd-smn_meta_stations.csv`)).arrayBuffer();
  return Object.fromEntries(new TextDecoder('latin1').decode(b).split('\n').slice(1).filter(Boolean).map(l => l.split(';')).map(r => [r[0], { name: r[1], alt: +r[10], lat: +r[14], lon: +r[15] }]));
}
async function station(code, teile) {
  const c = code.toLowerCase(), out = {};
  for (const teil of teile) {
    const r = await fetch(`${SMN}/${c}/ogd-smn_${c}_h_${teil}.csv`);
    if (!r.ok) continue;
    const [kopf, ...zeilen] = (await r.text()).split('\n').map(l => l.trim().split(';'));
    const sp = Object.entries(VARS).map(([k, v]) => [k, kopf.indexOf(v)]).filter(([, i]) => i >= 0);
    for (const [k] of sp) out[k] ??= new Float32Array(N).fill(NaN);
    for (const z of zeilen) {
      const m = /^(\d\d)\.(\d\d)\.(\d{4}) (\d\d)/.exec(z[1] || ''), i = m ? stunde(Date.UTC(+m[3], +m[2] - 1, +m[1], +m[4])) : -1;
      if (i >= 0 && i < N) for (const [k, j] of sp) if (z[j]) out[k][i] = Number(z[j]);
    }
  }
  return out;
}
async function laden(codes, teile) {
  const S = {}, rest = [...codes];
  await Promise.all(Array.from({ length: 8 }, async () => { for (let c; (c = rest.shift());) S[c] = await station(c, teile); }));
  return (c, a, h) => { const x = S[c]?.[a]?.[h]; return x === undefined || Number.isNaN(x) ? null : x; };
}
/** Stunden am Tag (6 bis 18 Uhr), in denen das Ereignis noch nicht da ist, mit y = kommt es innert der Frist? */
function zeilen(art, r, m, von, bis) {
  const out = [], tag = h => { const u = h % 24; return u >= 5 && u <= 16; }, e = h => eingetreten(art, r, m, h);
  for (let h = Math.max(6, von); h < bis; h++) {
    if (!tag(h) || e(h) !== false || e(h - 1)) continue;
    let y = 0, da = 0;
    for (let j = 1; j <= EREIGNISSE[art].stunden; j++) { const x = e(h + j); if (x !== null) da++; if (x) y = 1; }
    if (da === EREIGNISSE[art].stunden) out.push([h, y]);
  }
  return out;
}
const hatStationen = (art, r) => (art === 'foehn' ? r.foehnSt : art === 'bise' ? r.biseSt : r.orte).length > 0;

async function lernlauf() {
  const M = await meta(), m = await laden(Object.keys(M), ['historical_2020-2029', 'recent']);
  const S25 = stunde(Date.UTC(2025, 0, 1)), modelle = {};
  const gut = (c, a) => { let n = 0; for (let h = 0; h < N; h += 97) if (m(c, a, h) !== null) n++; return n > N / 97 * 0.9; };
  const kandidaten = Object.fromEntries(['gust', 'rain'].map(a => [a, Object.keys(M).filter(c => gut(c, a))]));
  console.log('Anteil erkannter Stunden vor dem Ereignis (Warnung in 10 % der Stunden) und Trennschärfe, geprüft an 2025/26');
  for (const [art, E] of Object.entries(EREIGNISSE)) for (const r of REGIONEN) {
    if (!hatStationen(art, r)) continue;
    const tr0 = zeilen(art, r, m, 0, S25 - 24), te = zeilen(art, r, m, S25, N - 7), tr = tr0.filter(([h, y]) => y || h % 3 === 0);
    if (tr.filter(x => x[1]).length < 60) { console.log(E.name, r.name, 'zu selten'); continue; }
    const y = tr.map(x => x[1]), yt = te.map(x => x[1]);
    const rang = kandidaten[E.mess].filter(c => !r.orte.includes(c) && !(art === 'foehn' && r.foehnSt.includes(c)) && !(art === 'bise' && r.biseSt.includes(c)))
      .map(c => [c, auc(tr.map(x => m(c, E.mess, x[0]) ?? 0), y)]).sort((a, b) => b[1] - a[1]);
    const nb = [];   // die besten sechs, aber nicht mehrere aus derselben Ecke
    for (const [c] of rang) { if (nb.length < 6 && nb.every(d => haversineKm(M[c].lat, M[c].lon, M[d].lat, M[d].lon) >= 25)) nb.push(c); }
    const X = (z, n) => z.map(([h]) => merkmale(art, r, n, m, h));
    const ohne = lernen(X(tr, []), y), mit = lernen(X(tr, nb), y), po = X(te, []).map(x => chance(ohne, x)), pm = X(te, nb).map(x => chance(mit, x));
    const g = { ohne: [erkannt(po, yt), auc(po, yt)], mit: [erkannt(pm, yt), auc(pm, yt)] };
    console.log(`${E.name.padEnd(10)} ${r.name.padEnd(30)} n ${String(yt.reduce((a, b) => a + b, 0)).padStart(4)} | eigene ${pz(g.ohne[0])} % ${g.ohne[1]?.toFixed(2)} | Kette ${pz(g.mit[0])} % ${g.mit[1]?.toFixed(2)} | ${nb.join(' ')}`);
    const rund = a => a.map(x => Number(x.toPrecision(4)));
    (modelle[art] ??= {})[r.id] = { nachbarn: nb, mu: rund(mit.mu), sd: rund(mit.sd), w: rund(mit.w), erkannt: g.mit[0] === null ? null : Math.round(g.mit[0] * 100), eigene: g.ohne[0] === null ? null : Math.round(g.ohne[0] * 100) };
  }
  await writeFile(new URL('../lib/wetterkette.json', import.meta.url), '{\n' + Object.entries(modelle).map(([a, x]) => `  ${JSON.stringify(a)}: {\n${Object.entries(x).map(([k, v]) => `    ${JSON.stringify(k)}: ${JSON.stringify(v)}`).join(',\n')}\n  }`).join(',\n') + '\n}\n');
}

/** Prognose allein gegen Prognose plus Kette. Gewichte je Woche ausgelassen gelernt (jede Woche wird von den anderen beurteilt). */
async function pruefen() {
  const dir = arg('daten') || 'data', from = arg('from'), to = arg('to'), K = JSON.parse(await readFile(new URL('../lib/wetterkette.json', import.meta.url), 'utf8'));
  if (!from || !to) throw new Error('--from und --to fehlen');
  const codes = new Set(['LUG', 'KLO', 'GVE']);
  for (const r of REGIONEN) for (const c of [...r.orte, ...r.foehnSt, ...r.biseSt]) codes.add(c);
  for (const x of Object.values(K)) for (const v of Object.values(x)) v.nachbarn.forEach(c => codes.add(c));
  const m = await laden(codes, ['historical_2020-2029', 'recent']), summe = {};
  console.log(`Prognose gegen Prognose plus Wetterkette, ${from} bis ${to}: erkannte Stunden vor dem Ereignis (Warnung in 10 % der Stunden), Trennschärfe`);
  for (const r of REGIONEN) {
    let fc;
    try { fc = JSON.parse(await readFile(path.join(dir, `backtest-cache-${r.id === 'be' ? '' : r.id + '-'}${from}-${to}.json`), 'utf8')).sfcAreas; } catch { console.log(`${r.name}: kein Zwischenspeicher`); continue; }
    const P = Object.values(fc).map(x => ({ x, i: new Map(x.t.map((t, i) => [stunde(t), i])) }));
    const prog = (h, art) => {
      const g = [], n = [], p = [];
      for (const { x, i } of P) {
        const a = [], b = [];
        for (let j = 1; j <= EREIGNISSE[art].stunden; j++) { const q = i.get(h + j); if (q !== undefined) { a.push(x.wind_gusts_10m?.[q] ?? 0); b.push(x.precipitation?.[q] ?? 0); } }
        if (a.length) { g.push(Math.max(...a)); n.push(Math.max(...b)); p.push(x.cape?.[i.get(h + 1)] ?? 0); }
      }
      const mit = a => a.reduce((s, y) => s + y, 0) / a.length;
      return g.length ? [Math.max(...g), mit(g), Math.sqrt(Math.max(...n)), Math.sqrt(mit(n)), Math.sqrt(mit(p))] : null;
    };
    for (const [art, E] of Object.entries(EREIGNISSE)) {
      const k = K[art]?.[r.id];
      if (!k) continue;
      const z = zeilen(art, r, m, stunde(Date.parse(from)), stunde(Date.parse(to)) + 24).map(([h, y]) => ({ h, y, p: prog(h, art) })).filter(x => x.p);
      const y = z.map(x => x.y), pos = y.reduce((a, b) => a + b, 0);
      if (pos < 15) { console.log(`${E.name.padEnd(10)} ${r.name.padEnd(30)} zu selten (${pos})`); continue; }
      // Grundlage: Prognose, eigene Messungen und Druck; dazu mit Kette die gelernte Chance
      const A = z.map(x => [...x.p, ...merkmale(art, r, [], m, x.h)]), B = z.map((x, i) => { const c = Math.min(0.999, Math.max(0.001, chance(k, merkmale(art, r, k.nachbarn, m, x.h)))); return [...A[i], Math.log(c / (1 - c))]; });
      const woche = z.map(x => Math.floor(x.h / 168)), wochen = [...new Set(woche)];
      const urteil = X => { const p = Array(X.length); for (const w of wochen) { const t = X.map((_, i) => i).filter(i => woche[i] !== w), mo = lernen(t.map(i => X[i]), t.map(i => y[i]), 100); X.forEach((x, i) => { if (woche[i] === w) p[i] = chance(mo, x); }); } return p; };
      const nurP = z.map(x => (art === 'regen' ? x.p[3] : x.p[0])), a = urteil(A), b = urteil(B);
      console.log(`${E.name.padEnd(10)} ${r.name.padEnd(30)} n ${String(pos).padStart(4)} | nur Prognose ${pz(erkannt(nurP, y))} % ${auc(nurP, y).toFixed(2)} | dazu eigene Messung ${pz(erkannt(a, y))} % ${auc(a, y).toFixed(2)} | dazu Kette ${pz(erkannt(b, y))} % ${auc(b, y).toFixed(2)}`);
      const s = summe[art] ??= { n: 0, p: 0, a: 0, b: 0 };
      s.n += pos; s.p += pos * erkannt(nurP, y); s.a += pos * erkannt(a, y); s.b += pos * erkannt(b, y);
    }
  }
  for (const [art, s] of Object.entries(summe)) console.log(`Alle ${EREIGNISSE[art].name}: Prognose ${pz(s.p / s.n)} %, dazu eigene Messung ${pz(s.a / s.n)} %, dazu Kette ${pz(s.b / s.n)} % (${s.n} Stunden)`);
}
/**
 * Föhn: heutige Regeln der App (Prognose von Druck und Höhenwind in den nächsten sechs Stunden, gemessene Lage, Nachlauf am
 * selben Tag) gegen die Kette. Gelernt wird an 2020 bis 2024, die Warnschwelle kommt aus 2025 (mindestens die verlangte
 * Trefferquote der Warnungen), geprüft wird an den Zeiten danach. Verglichen mit der gleichen Rechnung ohne Nachbarn.
 */
async function fehlalarme() {
  const dir = arg('daten') || 'data', zeiten = (arg('zeiten') || '').split(',').filter(Boolean).map(z => z.split(':')), quoten = (arg('quoten') || '0.3,0.4,0.5').split(',').map(Number);
  if (!zeiten.length) throw new Error('--zeiten fehlt');
  const K = JSON.parse(await readFile(new URL('../lib/wetterkette.json', import.meta.url), 'utf8')).foehn, codes = new Set(['LUG', 'KLO', 'GVE', 'GUE', 'GRH', 'THU', 'BER']);
  for (const r of REGIONEN) if (K[r.id]) for (const c of [...r.orte, ...r.foehnSt, ...K[r.id].nachbarn]) codes.add(c);
  const m = await laden(codes, ['historical_2020-2029', 'recent']), S25 = stunde(Date.UTC(2025, 0, 1)), S26 = stunde(Date.UTC(2026, 0, 1)), summe = {};
  const lage = (r, h) => {
    const ms = T0 + h * H, obs = {}, idx = {}, qff = {};
    for (const c of codes) {
      obs[c] = { wind: m(c, 'wind', h), gust: m(c, 'gust', h), dir: m(c, 'dir', h) };
      const f = m(c, 'foehn', h), q = m(c, 'qff', h);
      if (f !== null) idx[c] = { value: f };
      if (q !== null) qff[c] = { qff: q, time: new Date(ms).toISOString() };
    }
    return (r.id === 'be' ? regionalFromObs(obs, idx, qff, ms) : regionalFuerZone(zoneById(r.id), obs, idx, qff, ms)).foehn !== 'ok';
  };
  const schwelle = (p, y, quote) => {   // tiefste Schwelle, bei der noch mindestens dieser Anteil der Warnungen stimmt
    const a = p.map((v, i) => [v, y[i]]).sort((b, c) => c[0] - b[0]);
    let k = 0, best = 1.01;
    a.forEach(([v, t], i) => { k += t; if (k / (i + 1) >= quote && i >= 9 && a[i + 1]?.[0] !== v) best = v; });
    return best;
  };
  for (const r of REGIONEN) {
    const k = K[r.id];
    if (!k) continue;
    const tr = zeilen('foehn', r, m, 0, S25 - 24).filter(([h, y]) => y || h % 3 === 0), ohne = lernen(tr.map(([h]) => merkmale('foehn', r, [], m, h)), tr.map(x => x[1]));
    const pm = h => chance(k, merkmale('foehn', r, k.nachbarn, m, h)), po = h => chance(ohne, merkmale('foehn', r, [], m, h));
    const w = zeilen('foehn', r, m, S25, S26), yw = w.map(x => x[1]), wm = w.map(x => pm(x[0])), wo = w.map(x => po(x[0]));
    const grenzen = quoten.map(q => [q, schwelle(wm, yw, q), schwelle(wo, yw, q)]);
    for (const [from, to] of zeiten) {
      let c;
      try { c = JSON.parse(await readFile(path.join(dir, `backtest-cache-${r.id === 'be' ? '' : r.id + '-'}${from}-${to}.json`), 'utf8')); } catch { console.log(`${r.name}: kein Zwischenspeicher`); continue; }
      const reihe = (x, v) => new Map(x.t.map((t, i) => [stunde(t), x[v][i]])), pl = c.plAreas.REF, P = Object.fromEntries(['speed_800', 'direction_800', 'speed_700', 'direction_700'].map(v => [v, reihe(pl, `wind_${v}hPa`)]));
      const lug = reihe(c.grad.LUG, 'pressure_msl'), klo = reihe(c.grad.KLO, 'pressure_msl');
      const prog = h => {
        const a = lug.get(h), b = klo.get(h), dp = a == null || b == null ? null : Math.round((a - b) * 10) / 10, u = n => (P['speed_' + n].get(h) == null ? null : { speed: P['speed_' + n].get(h), dir: P['direction_' + n].get(h) });
        return (r.id === 'be' ? worstLevel(foehnFromAloft(u(800), u(700)), foehnFromGradient(dp)) : foehnFuerZone(zoneById(r.id), dp, u(800), u(700)).level) !== 'ok';
      };
      const heute = h => {
        for (let j = 0; j <= 6; j++) if (prog(h + j)) return true;
        for (let j = h; j >= h - h % 24 + 4; j--) if ((r.id !== 'be' && prog(j)) || lage(r, j)) return true;
        return false;
      };
      const z = zeilen('foehn', r, m, stunde(Date.parse(from)), stunde(Date.parse(to)) + 24).map(([h, y]) => ({ h, y, tag: Math.floor(h / 24), heute: heute(h), m: pm(h), o: po(h) }));
      const pos = z.filter(x => x.y).length, trifft = f => z.filter(x => x.y && f(x)).length, foehntage = new Set(z.filter(x => x.y).map(x => x.tag));
      const zusatz = f => { const e = z.filter(x => !x.heute && f(x)), tage = new Set(e.map(x => x.tag)); return { gut: e.filter(x => x.y).length, falsch: e.filter(x => !x.y).length, tageUmsonst: [...tage].filter(t => !foehntage.has(t)).length, tageGut: [...tage].filter(t => foehntage.has(t)).length }; };
      const g = z.filter(x => x.heute).length;
      console.log(`${r.name.padEnd(30)} ${from.slice(0, 7)} | ${z.length} Std., ${pos} vor Föhn | heute erkannt ${pz(pos ? trifft(x => x.heute) / pos : null)} %, Warnungen richtig ${pz(g ? trifft(x => x.heute) / g : null)} %`);
      const s = summe[from] ??= { std: 0, pos: 0, heute: 0, warn: 0, q: {} };
      s.std += z.length; s.pos += pos; s.heute += trifft(x => x.heute); s.warn += g;
      for (const [q, gm, go] of grenzen) for (const [name, f] of [['Kette', x => x.m >= gm], ['nur eigene', x => x.o >= go]]) {
        const e = zusatz(f), t = s.q[`${q} ${name}`] ??= { gut: 0, falsch: 0, tageUmsonst: 0, tageGut: 0 };
        for (const a in e) t[a] += e[a];
        console.log(`    Ziel ${Math.round(q * 100)} % ${name.padEnd(10)} zusätzlich ${String(e.gut).padStart(3)} richtig, ${String(e.falsch).padStart(3)} umsonst | Tage: ${e.tageGut} mit Föhn, ${e.tageUmsonst} ohne`);
      }
    }
  }
  for (const [from, s] of Object.entries(summe)) {
    console.log(`\nAlle Regionen ab ${from}: ${s.std} Stunden, ${s.pos} vor Föhn, heute erkannt ${pz(s.heute / s.pos)} %, Warnungen richtig ${pz(s.heute / s.warn)} %`);
    for (const [n, e] of Object.entries(s.q)) console.log(`  ${n.padEnd(15)} erkannt danach ${pz((s.heute + e.gut) / s.pos)} % (+${e.gut}), umsonst +${e.falsch} Std., Tage: ${e.tageGut} mit Föhn, ${e.tageUmsonst} ohne`);
  }
}
if (process.argv.includes('--lernen')) await lernlauf();
else if (process.argv.includes('--fehlalarme')) await fehlalarme();
else if (process.argv.includes('--pruefen')) await pruefen();
else console.log('Aufruf: node tools/wetterkette.js --lernen | --pruefen --daten ordner --from JJJJ-MM-TT --to JJJJ-MM-TT | --fehlalarme --daten ordner --zeiten von:bis,von:bis');
