// Wetter-KI (Plan 23.12.2026): korrigiert die Prognose je Ort und Stunde für Mittelwind, Böen und Windrichtung.
//
// Gelernt wird auf dem Mac aus mehreren Jahren Messungen (MeteoSchweiz, SLF) und den Prognosen, die damals galten
// (tools/ki/). Die KI kennt jeden Ort nur über seine Merkmale (Höhe, Lage im Tal oder am Kamm, Schutz vor dem Wind,
// Hangrichtung). So bekommt auch ein Startplatz ohne Station eine Korrektur: dieselbe wie ähnliche Stationen.
//
// Zwei Arten, gleich geprüft, die bessere zählt (bei Gleichstand die einfachere):
//   «baeume»  kleine Entscheidungsbäume (Gradient Boosting, höchstens 4 Fragen je Baum), reines JavaScript
//   «linear»  klassische Wetterstatistik: eine lineare Korrektur je Lage (ruhig, Thermik, Westwind, Föhn, Bise, Starkwind)
//
// Sicherheit (anwenden): mehr Wind und Böen darf die KI immer sagen. Weniger nur in einer Lage, in der die Prüfung das
// belegt hat, nie bei Föhn, Bise, Starkwind oder einer aktiven Warnung, und höchstens 3 km/h. Warnungen rechnen mit
// dem höheren Wert von Prognose und KI (dazu der vorsichtige obere Böenwert, 80 % der Fälle darunter).
//
// Alles hier ist rein (keine Datenbank, kein Netz), damit es sich genau testen lässt.
import { isNum, clamp } from './util.js';

const RAD = Math.PI / 180;
export const sdiff = (a, b) => ((a - b + 540) % 360) - 180;   // a minus b, -180..180
const r1 = v => Math.round(v * 10) / 10;

/* ---------------------------------------------------------------- Merkmale */
/** Reihenfolge der Merkmale (Index = Spalte). Namen für die Begründung in der App. */
export const MERKMALE = [
  ['w', 'Prognose Wind'], ['g', 'Prognose Böen'], ['gw', 'Böigkeit der Prognose'],
  ['dsin', 'Windrichtung'], ['dcos', 'Windrichtung'],
  ['stunde', 'Tageszeit'], ['jsin', 'Jahreszeit'], ['jcos', 'Jahreszeit'],
  ['foehn', 'Föhnlage'], ['bise', 'Biselage'], ['stab', 'Schichtung'], ['w850', 'Höhenwind'],
  ['sonne', 'Sonne'], ['wolken', 'Wolken'],
  ['alt', 'Höhe des Orts'], ['ueberTal', 'Höhe über dem Tal'], ['tpi', 'Kuppe oder Mulde'],
  ['schutz', 'Schutz vor dem Wind'], ['luv', 'Hang im Wind']
];
export const NM = MERKMALE.length;
export const IDX = Object.fromEntries(MERKMALE.map(([k], i) => [k, i]));
const SEKTOR = d => Math.round((((d % 360) + 360) % 360) / 45) % 8;

/**
 * Ein Merkmalsvektor (Float64Array, fehlende Werte NaN).
 * p: Prognose am Ort { w, g, d, t2, sonne, wolken }
 * lage: grossräumig { foehn (hPa Lugano minus Kloten), bise (hPa Kloten minus Genf), t700, w850 }
 * ort: Ortsmerkmale aus tools/ki/merkmale.mjs { alt, ueberTal, tpi, schutz: [8 Winkel], hang: { neigung, richtung } }
 * zeit: { stunde (Ortszeit), tagImJahr }
 */
export function merkmale(p, lage, ort, zeit, x = new Float64Array(NM)) {
  x.fill(NaN);
  const v = (k, val) => { if (isNum(val)) x[IDX[k]] = val; };
  v('w', p?.w); v('g', p?.g);
  if (isNum(p?.w) && isNum(p?.g)) v('gw', p.g - p.w);
  if (isNum(p?.d)) { v('dsin', Math.sin(p.d * RAD)); v('dcos', Math.cos(p.d * RAD)); }
  v('stunde', zeit?.stunde);
  if (isNum(zeit?.tagImJahr)) { v('jsin', Math.sin(2 * Math.PI * zeit.tagImJahr / 365.25)); v('jcos', Math.cos(2 * Math.PI * zeit.tagImJahr / 365.25)); }
  v('foehn', lage?.foehn); v('bise', lage?.bise); v('w850', lage?.w850);
  if (isNum(lage?.t700) && isNum(p?.t2)) v('stab', lage.t700 - p.t2);
  v('sonne', p?.sonne); v('wolken', p?.wolken);
  v('alt', ort?.alt); v('ueberTal', ort?.ueberTal); v('tpi', ort?.tpi);
  if (isNum(p?.d) && Array.isArray(ort?.schutz)) v('schutz', ort.schutz[SEKTOR(p.d)]);
  // Weht der Wind den Hang hinauf (+1) oder kommt er von hinten (-1)? Hangrichtung = wohin der Hang abfällt.
  if (isNum(p?.d) && isNum(ort?.hang?.richtung) && isNum(ort?.hang?.neigung)) v('luv', Math.cos((p.d - ort.hang.richtung) * RAD) * Math.min(1, ort.hang.neigung / 30));
  return x;
}

/* ---------------------------------------------------------------- Lage */
export const LAGEN = { ruhig: 'ruhig', thermik: 'Thermik', west: 'Westwind', foehn: 'Föhn', bise: 'Bise', stark: 'Starkwind' };
/** In diesen Lagen sagt die KI nie weniger Wind, egal was die Prüfung zeigt. */
export const NIE_TIEFER = new Set(['foehn', 'bise', 'stark']);
export const FOEHN_HPA = 4, BISE_HPA = 2;   // wie die Warngrenzen in lib/learn.js PRESSURE_DEFAULTS
export function lageVon({ w, g, d, foehn, bise, sonne } = {}) {
  if (isNum(foehn) && foehn >= FOEHN_HPA) return 'foehn';
  if (isNum(bise) && bise >= BISE_HPA) return 'bise';
  if ((isNum(w) && w >= 25) || (isNum(g) && g >= 40)) return 'stark';
  if (isNum(w) && w >= 12 && isNum(d) && d >= 200 && d <= 320) return 'west';
  if (isNum(sonne) && sonne >= 350) return 'thermik';
  return 'ruhig';
}

/* ---------------------------------------------------------------- Bäume (Gradient Boosting, Histogramme) */
/** Schnittstellen je Merkmal aus den Quantilen (höchstens nb-1 Grenzen). */
export function grenzen(X, n, nb = 32) {
  const out = [];
  for (let f = 0; f < NM; f++) {
    const vals = [], schritt = Math.max(1, Math.floor(n / 200000));   // Quantile aus höchstens rund 200 000 Werten
    for (let i = 0; i < n; i += schritt) { const v = X[i * NM + f]; if (!Number.isNaN(v)) vals.push(v); }
    vals.sort((a, b) => a - b);
    const cuts = [];
    for (let k = 1; k < nb; k++) {
      const v = vals[Math.floor(k * vals.length / nb)];
      if (v !== undefined && (!cuts.length || v > cuts[cuts.length - 1])) cuts.push(v);
    }
    out.push(cuts);
  }
  return out;
}
/** Bin je Wert: 0 = fehlt, 1..k = Abschnitt. */
function binne(X, n, cuts) {
  const B = new Uint8Array(n * NM);
  for (let i = 0; i < n; i++) for (let f = 0; f < NM; f++) {
    const v = X[i * NM + f];
    if (Number.isNaN(v)) continue;
    const c = cuts[f];
    let lo = 0, hi = c.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (v < c[m]) hi = m; else lo = m + 1; }
    B[i * NM + f] = lo + 1;
  }
  return B;
}

/**
 * Lernt einen Baum-Satz für y (Float64Array, NaN = keine Messung). loss: 'l2' oder 'quantil' (tau).
 * Gibt { basis, rate, baeume: [[knoten...]] } zurück. Knoten: [merkmal, grenze, links, rechts, wert, fehltLinks]
 * (merkmal -1 = Blatt). Fehlt ein Wert, geht es dahin, wohin beim Lernen die meisten Fehlenden gingen.
 */
export function lerneBaeume(X, y, n, { tiefe = 4, baeume = 300, rate = 0.08, minBlatt = 80, loss = 'l2', tau = 0.8, anteil = 0.7, valX = null, valY = null, valN = 0, geduld = 25, seed = 1 } = {}) {
  const idx = []; for (let i = 0; i < n; i++) if (!Number.isNaN(y[i])) idx.push(i);
  if (idx.length < minBlatt * 2) return { basis: 0, rate, baeume: [] };
  const ys = idx.map(i => y[i]).sort((a, b) => a - b);
  const basis = loss === 'quantil' ? ys[Math.floor(tau * (ys.length - 1))] : ys.reduce((a, b) => a + b, 0) / ys.length;
  const cuts = grenzen(X, n), B = binne(X, n, cuts);
  const F = new Float64Array(n).fill(basis);
  let rnd = seed >>> 0 || 1;
  const zufall = () => { rnd ^= rnd << 13; rnd ^= rnd >>> 17; rnd ^= rnd << 5; return (rnd >>> 0) / 4294967296; };
  const out = [];
  const vIdx = []; if (valX) for (let i = 0; i < valN; i++) if (!Number.isNaN(valY[i])) vIdx.push(i);
  const vF = new Float64Array(valN).fill(basis);
  const vErr = () => { let s = 0; for (const i of vIdx) { const e = valY[i] - vF[i]; s += loss === 'quantil' ? (e >= 0 ? tau * e : (tau - 1) * e) : e * e; } return vIdx.length ? s / vIdx.length : 0; };
  let best = vErr(), bestN = 0;
  const g = new Float64Array(n);
  // Histogramme aller Merkmale hintereinander, ein Durchgang je Knoten (viel schneller als ein Durchgang je Merkmal)
  const start = new Int32Array(NM + 1); for (let f = 0; f < NM; f++) start[f + 1] = start[f] + cuts[f].length + 2;
  const hs = new Float64Array(start[NM]), hn = new Int32Array(start[NM]);
  for (let t = 0; t < baeume; t++) {
    for (const i of idx) { const e = y[i] - F[i]; g[i] = loss === 'quantil' ? (e >= 0 ? tau : tau - 1) : e; }
    const sub = Int32Array.from(idx.filter(() => zufall() < anteil));
    const knoten = [];
    baue(sub, 0);
    // Blattwerte: L2 = Mittel der Reste; Quantil = Quantil der Reste (nicht der Richtung), damit die Stufe stimmt
    function baue(rows, d) {
      const id = knoten.length;
      const wert = blattWert(rows);
      knoten.push([-1, 0, -1, -1, wert, 1]);
      if (d >= tiefe || rows.length < 2 * minBlatt) return id;
      const s = split(rows);
      if (!s) return id;
      const LR = new Int32Array(rows.length); let l = 0, rr = rows.length;
      for (let q = 0; q < rows.length; q++) { const i = rows[q], b = B[i * NM + s.f]; if (b === 0 ? s.fehlLinks : b <= s.b) LR[l++] = i; else LR[--rr] = i; }
      const L = LR.subarray(0, l), R = LR.subarray(l).reverse();   // Reihenfolge der Zeilen bleibt
      knoten[id][0] = s.f; knoten[id][1] = s.b; knoten[id][5] = s.fehlLinks ? 1 : 0;
      knoten[id][2] = baue(L, d + 1); knoten[id][3] = baue(R, d + 1);
      return id;
    }
    function blattWert(rows) {
      if (!rows.length) return 0;
      if (loss !== 'quantil') { let s = 0; for (let q = 0; q < rows.length; q++) s += y[rows[q]] - F[rows[q]]; return s / rows.length; }
      const r = new Float64Array(rows.length); for (let q = 0; q < rows.length; q++) r[q] = y[rows[q]] - F[rows[q]];
      r.sort();
      return r[Math.floor(tau * (r.length - 1))];
    }
    function split(rows) {
      let tot = 0;
      hs.fill(0); hn.fill(0);
      for (let q = 0; q < rows.length; q++) {
        const i = rows[q], gi = g[i], o = i * NM;
        tot += gi;
        for (let f = 0; f < NM; f++) { const h = start[f] + B[o + f]; hs[h] += gi; hn[h]++; }
      }
      const N = rows.length, base = tot * tot / N;
      let best = null;
      for (let f = 0; f < NM; f++) {
        const nb = cuts[f].length + 2, o = start[f];
        // Fehlende (Bin 0) einmal links, einmal rechts probieren
        for (const fehlLinks of [true, false]) {
          let ls = fehlLinks ? hs[o] : 0, ln = fehlLinks ? hn[o] : 0;
          for (let b = 1; b < nb - 1; b++) {
            ls += hs[o + b]; ln += hn[o + b];
            const rn = N - ln;
            if (ln < minBlatt || rn < minBlatt) continue;
            const rs = tot - ls, gain = ls * ls / ln + rs * rs / rn - base;
            if (gain > 1e-9 && (!best || gain > best.gain)) best = { f, b, fehlLinks, gain };
          }
        }
      }
      return best;
    }
    // Grenzen als echte Werte speichern (die App braucht keine Bins): Bin <= b heisst Wert < cuts[b-1]
    const fix = knoten.map(k => (k[0] < 0 ? [-1, 0, -1, -1, r1x(k[4]), 1] : [k[0], cuts[k[0]][k[1] - 1] ?? Infinity, k[2], k[3], r1x(k[4]), k[5]]));
    out.push(fix);
    for (const i of idx) F[i] += rate * baumWert(fix, X, i * NM);
    for (const i of vIdx) vF[i] += rate * baumWert(fix, valX, i * NM);
    if (vIdx.length) {
      const e = vErr();
      if (e < best - 1e-9) { best = e; bestN = out.length; } else if (out.length - bestN >= geduld) break;
    }
  }
  return { basis: r1x(basis), rate, loss, tau: loss === 'quantil' ? tau : undefined, baeume: vIdx.length ? out.slice(0, bestN) : out };
}
const r1x = v => Math.round(v * 1000) / 1000;
/** Ein Baum für die Zeile ab Offset o in X. Bins «b <= s.b» heissen «Wert < Grenze». */
function baumWert(k, X, o) {
  let j = 0;
  for (;;) {
    const n = k[j];
    if (n[0] < 0) return n[4];
    const v = X[o + n[0]];
    j = Number.isNaN(v) ? (n[5] ? n[2] : n[3]) : v < n[1] ? n[2] : n[3];
  }
}
/** Vorhersage eines Baum-Satzes für einen Merkmalsvektor x, auf Wunsch mit Beitrag je Merkmal (Begründung). */
export function baeumeWert(m, x, mitGrund = false) {
  if (!m?.baeume) return mitGrund ? { wert: 0, grund: null } : 0;
  let s = m.basis;
  const grund = mitGrund ? new Float64Array(NM) : null;
  for (const k of m.baeume) {
    let j = 0;
    for (;;) {
      const n = k[j];
      if (n[0] < 0) { s += m.rate * n[4]; break; }
      const v = x[n[0]], nx = Number.isNaN(v) ? (n[5] ? n[2] : n[3]) : v < n[1] ? n[2] : n[3];
      if (grund) grund[n[0]] += m.rate * (k[nx][4] - n[4]);   // Wert des Kinds minus Wert des Knotens (Saabas)
      j = nx;
    }
  }
  // Basis plus Wurzelwerte plus Summe der Beiträge = Wert; die Beiträge sagen, was diesen Fall vom Üblichen unterscheidet
  return grund ? { wert: s, grund } : s;
}

/* ---------------------------------------------------------------- Lineare Statistik je Lage */
/** Ridge-Regression je Lage auf standardisierten Merkmalen. Fehlende Werte = Mittel (0 nach Standardisierung). */
export function lerneLinear(X, y, n, lagen, { ridge = 5, minN = 200 } = {}) {
  const out = {};
  const by = {};
  for (let i = 0; i < n; i++) if (!Number.isNaN(y[i])) (by[lagen[i]] ||= []).push(i);
  const alle = Object.values(by).flat();
  for (const [lage, rows0] of [...Object.entries(by), ['alle', alle]]) {
    const rows = rows0;
    if (rows.length < minN) continue;
    const mu = new Float64Array(NM), sd = new Float64Array(NM), cnt = new Float64Array(NM);
    for (const i of rows) for (let f = 0; f < NM; f++) { const v = X[i * NM + f]; if (!Number.isNaN(v)) { mu[f] += v; cnt[f]++; } }
    for (let f = 0; f < NM; f++) mu[f] = cnt[f] ? mu[f] / cnt[f] : 0;
    for (const i of rows) for (let f = 0; f < NM; f++) { const v = X[i * NM + f]; if (!Number.isNaN(v)) sd[f] += (v - mu[f]) ** 2; }
    for (let f = 0; f < NM; f++) { const v = cnt[f] > 1 ? Math.sqrt(sd[f] / cnt[f]) : 0; sd[f] = v > 1e-3 ? v : 1; }
    const P = NM + 1, A = Array.from({ length: P }, () => new Float64Array(P)), b = new Float64Array(P);
    const z = new Float64Array(P);
    for (const i of rows) {
      z[0] = 1;
      for (let f = 0; f < NM; f++) { const v = X[i * NM + f]; z[f + 1] = Number.isNaN(v) ? 0 : (v - mu[f]) / sd[f]; }
      for (let a = 0; a < P; a++) { b[a] += z[a] * y[i]; for (let c = a; c < P; c++) A[a][c] += z[a] * z[c]; }
    }
    for (let a = 0; a < P; a++) { for (let c = 0; c < a; c++) A[a][c] = A[c][a]; if (a) A[a][a] += ridge; }
    const w = loese(A, b);
    if (!w) continue;
    out[lage] = { n: rows.length, mu: [...mu].map(r1x), sd: [...sd].map(r1x), w: [...w].map(r1x) };
  }
  return out;
}
function loese(A, b) {
  const n = b.length, M = A.map((r, i) => [...r, b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c; for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    if (Math.abs(M[p][c]) < 1e-12) return null;
    [M[c], M[p]] = [M[p], M[c]];
    for (let r = 0; r < n; r++) if (r !== c) { const k = M[r][c] / M[c][c]; for (let j = c; j <= n; j++) M[r][j] -= k * M[c][j]; }
  }
  return M.map((r, i) => r[n] / r[i]);
}
export function linearWert(m, x, lage, mitGrund = false) {
  const t = m?.[lage] || m?.alle;
  if (!t) return mitGrund ? { wert: 0, grund: null } : 0;
  let s = t.w[0];
  const grund = mitGrund ? new Float64Array(NM) : null;
  for (let f = 0; f < NM; f++) {
    const v = x[f];
    if (Number.isNaN(v)) continue;
    const c = t.w[f + 1] * (v - t.mu[f]) / t.sd[f];
    s += c; if (grund) grund[f] += c;
  }
  return mitGrund ? { wert: s, grund } : s;
}

/* ---------------------------------------------------------------- Vorhersage und sichere Anwendung */
/** Rohe Korrekturen der KI { dw, dg, dg80, dd } (km/h, Grad) für einen Merkmalsvektor. */
export function vorhersage(modell, x, lage, mitGrund = false) {
  if (!modell) return null;
  const art = modell.art || 'baeume', out = {}, gruende = {};
  for (const ziel of ['dw', 'dg', 'dg80', 'dd']) {
    const m = modell.ziele?.[ziel];
    if (!m) continue;
    const r = art === 'linear' ? linearWert(m, x, lage, mitGrund) : baeumeWert(m, x, mitGrund);
    out[ziel] = mitGrund ? r.wert : r;
    if (mitGrund) gruende[ziel] = r.grund;
  }
  return mitGrund ? { ...out, gruende } : out;
}

export const MAX_HOCH_W = 12, MAX_HOCH_G = 15, MAX_TIEFER = 3, MAX_RICHTUNG = 40, RICHTUNG_AB = 8;
/**
 * Prognose plus KI, mit den harten Regeln. basis { w, g, d }, k (vorhersage), ctx { lage, warnung, tieferErlaubt: { lage: true } }.
 * -> { w, g, d, gWarn, tiefer (wurde gesenkt), dw, dg, dd }   gWarn: Böen, mit denen Warnungen rechnen (nie tiefer als die Prognose)
 */
export function anwenden(basis, k, ctx = {}) {
  const { w, g, d } = basis || {};
  if (!k) return { w, g, d, gWarn: g, tiefer: false, dw: 0, dg: 0, dd: 0 };
  const darfTiefer = !ctx.warnung && !NIE_TIEFER.has(ctx.lage) && ctx.tieferErlaubt?.[ctx.lage] === true;
  const korr = (v, max) => (!isNum(v) ? 0 : v > 0 ? Math.min(v, max) : darfTiefer ? Math.max(v, -MAX_TIEFER) : 0);
  const dw = korr(k.dw, MAX_HOCH_W), dg = korr(k.dg, MAX_HOCH_G);
  const w2 = isNum(w) ? Math.max(0, w + dw) : w;
  const g2 = isNum(g) ? Math.max(w2 ?? 0, g + dg) : g;
  const oben = isNum(g) && isNum(k.dg80) ? g + clamp(k.dg80, 0, MAX_HOCH_G + 5) : null;
  const gWarn = isNum(g) ? Math.max(g, g2, oben ?? g) : g;
  let dd = 0, d2 = d;
  if (isNum(d) && isNum(k.dd) && isNum(w) && w >= RICHTUNG_AB) { dd = clamp(k.dd, -MAX_RICHTUNG, MAX_RICHTUNG); d2 = (d + dd + 360) % 360; }
  return { w: isNum(w2) ? r1(w2) : w2, g: isNum(g2) ? r1(g2) : g2, d: isNum(d2) ? Math.round(d2) : d2, gWarn: isNum(gWarn) ? r1(gWarn) : gWarn, tiefer: dw < 0 || dg < 0, dw: r1(dw), dg: r1(dg), dd: Math.round(dd) };
}

/** Die grössten Gründe einer Korrektur als Text, z.B. «Föhnlage +6 km/h, Tageszeit +2 km/h». */
export function begruendung(grund, { max = 3, ab = 1, einheit = 'km/h' } = {}) {
  if (!grund) return [];
  const sum = new Map();
  for (let f = 0; f < NM; f++) { const name = MERKMALE[f][1]; sum.set(name, (sum.get(name) || 0) + grund[f]); }
  return [...sum].filter(([, v]) => Math.abs(v) >= ab).sort((a, b) => Math.abs(b[1]) - Math.abs(a[1])).slice(0, max)
    .map(([name, v]) => ({ name, wert: Math.round(v), text: `${name} ${v > 0 ? '+' : '−'}${Math.abs(Math.round(v))} ${einheit}` }));
}
