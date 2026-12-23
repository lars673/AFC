// Seitenansicht: ein senkrechter Schnitt durch die Luft entlang der Route. Je Ort (Spalte) und Höhe (Zeile) steht,
// ob die Luft trägt, ob man aufpassen muss oder ob es kritisch ist, und warum. Nur Anzeige, der Score bleibt unverändert.
// Läuft im Browser (als /schnitt.js) und in den Tests.

const D2R = Math.PI / 180;
const isNum = v => typeof v === 'number' && Number.isFinite(v);
const R = Math.round, klemm = (v, a, b) => Math.min(b, Math.max(a, v));

/** Bedeutung der Zellen: höchstens drei Farben, dazu «keine Daten» als Schraffur (nie als ruhig). */
export const ART = { leer: 0, traegt: 1, vorsicht: 2, kritisch: 3, fehlt: -1 };
/** Wind in km/h je Erfahrungsstufe: ab hier Vorsicht, ab hier kritisch. Gleich wie im Score (lib/scoring.js LEVELS). */
export const GRENZEN = { careful: { windStrong: 24, windHard: 30 }, normal: { windStrong: 28, windHard: 35 }, expert: { windStrong: 32, windHard: 40 } };
/** Das Modell liefert Wind bis rund 3000 m. Bis 3400 m wird er weitergeführt (geschätzt), darüber gibt es keine Daten. */
export const WIND_MODELL = 3010, WIND_ENDE = 3400;
/** So nah an der geplanten Flughöhe (m) zählt eine Stelle als «auf der Route». */
export const NAH = 150;

/** Windrichtung (woher, Grad) aus u/v (wohin, km/h). */
export const vonRichtung = (u, v) => (Math.atan2(-u, -v) / D2R + 360) % 360;

/**
 * Kreten gegen den Wind (bis 6 km), die diesen Ort ins Lee stellen. Gleiche Regel und gleiche Stärke am Boden wie die
 * Lee-Karte (app-karte.js leeCell). Immer eine Schätzung aus Gelände und Modellwind.
 * wind(z) -> { u, v } | null; terrain(lat, lon) -> m ü. M. | null
 * -> { kreten: [{ v, dh, dist, sp, krete, reach }], luecke: true, wenn Gelände oder Wind für die Suche fehlt }
 */
export function leeKreten(lat, lon, ground, wind, terrain) {
  const w = wind(Math.min(ground + 600, WIND_ENDE));
  if (!w) return { kreten: [], luecke: true };
  const sp0 = Math.hypot(w.u, w.v), kreten = [];
  if (sp0 < 8) return { kreten, luecke: false };
  const from = vonRichtung(w.u, w.v) * D2R, sx = Math.sin(from), sy = Math.cos(from), kx = 111.32 * Math.cos(lat * D2R);
  let luecke = false;
  for (let s = 1; s <= 24; s++) {
    const dist = s * 0.25, H = terrain(lat + sy * dist / 111.32, lon + sx * dist / kx);
    if (!isNum(H)) { luecke = true; break; }
    const dh = H - ground, reach = dh / 1000 * 8;
    if (dh < 120 || dh / (dist * 1000) < 0.1 || dist > reach) continue;
    const wk = wind(Math.min(H, WIND_ENDE)) || w, sp = Math.hypot(wk.u, wk.v);
    const v = klemm((sp - 12) / 18, 0, 1) * Math.min(1, dh / 500) * Math.sqrt(1 - dist / reach);
    if (v > 0.05) kreten.push({ v, dh, dist, sp, krete: H, reach });
  }
  return { kreten, luecke };
}
/** Stärkstes Lee in der Höhe z: hinter der Krete reicht es bis 150 m über sie und sinkt mit dem Abstand zum Boden ab. */
export function leeAuf(kreten, ground, z) {
  let best = null;
  for (const k of kreten) {
    const oben = k.krete + 150 - k.dh * (k.dist / k.reach), v = k.v * klemm((oben - z) / 150, 0, 1);
    if (v > 0.05 && (!best || v > best.v)) best = { ...k, v };
  }
  return best;
}

/**
 * Den Schnitt für eine Stunde rechnen.
 * pts: Punkte entlang der Route [{ km, lat, lon, ground, h, t }] (h geplante Flughöhe m, t Stunden seit dem Start)
 * q: {
 *   terrain(lat, lon) -> m | null,
 *   wind(lat, lon) -> (z -> { u, v, est } | null),        Wind eines Orts je Höhe
 *   therm(lat, lon) -> { top, wstar, q } | null,          Obergrenze m ü. M., Aufwind m/s, Güte 0–1 (null = keine Daten)
 *   wolke(lat, lon) -> { base, top, cov } | { base, est } | false | null,   false = keine Wolke, null = keine Daten
 *   luft(lat, lon, ground) -> [{ lo, hi, name, kind }] | null,              null = Daten fehlen
 *   grenzen: { windStrong, windHard }
 * }
 */
export function schnitt(pts, q, { cols = 120, rows = 48, zBot = null, zTop = null } = {}) {
  if (!pts || pts.length < 2 || !(pts[pts.length - 1].km > 0)) return null;
  const G = q.grenzen || GRENZEN.normal, maxKm = pts[pts.length - 1].km, P = [];
  for (let i = 0, j = 0; i < cols; i++) {   // gleichmässig über die Strecke verteilen
    const km = maxKm * i / (cols - 1);
    while (j < pts.length - 2 && pts[j + 1].km < km) j++;
    const a = pts[j], b = pts[j + 1], t = b.km > a.km ? klemm((km - a.km) / (b.km - a.km), 0, 1) : 0;
    const lerp = k => (isNum(a[k]) && isNum(b[k]) ? a[k] + (b[k] - a[k]) * t : isNum(a[k]) ? a[k] : isNum(b[k]) ? b[k] : null);
    const lat = lerp('lat'), lon = lerp('lon'), g = q.terrain(lat, lon);
    P.push({ km, lat, lon, ground: isNum(g) ? g : lerp('ground'), h: lerp('h'), t: lerp('t') });
  }
  const gs = P.map(p => p.ground), gmax = Math.max(...gs), gmin = Math.min(...gs), hmax = Math.max(gmax, ...P.map(p => p.h).filter(isNum));
  zBot ??= Math.max(0, Math.floor((gmin - 100) / 100) * 100);
  zTop ??= Math.min(5000, Math.ceil((Math.max(gmax + 500, hmax + 500, WIND_ENDE + 200)) / 100) * 100);
  const dz = (zTop - zBot) / rows, art = new Int8Array(cols * rows), info = new Array(cols * rows).fill(null);
  const fehlt = { wind: false, thermik: false, wolken: false, luft: false, lee: false }, basis = [], top = [], baender = [];

  for (let i = 0; i < cols; i++) {
    const p = P[i], T = q.therm(p.lat, p.lon), W = q.wolke(p.lat, p.lon), L = q.luft(p.lat, p.lon, p.ground), wind = q.wind(p.lat, p.lon) || (() => null);
    if (!T) fehlt.thermik = true;
    if (W === null || W?.est) fehlt.wolken = true;
    if (!L) fehlt.luft = true;
    const lee = leeKreten(p.lat, p.lon, p.ground, wind, q.terrain);
    if (lee.luecke) fehlt.lee = true;
    basis.push(W ? { base: W.base, top: W.top ?? null, cov: W.cov ?? null, est: !!W.est } : null);
    baender.push(L || []);
    // Thermik wie im Routenplaner: nur wo man brauchbar steigen kann (Güte 0,3 und 0,8 m/s)
    const trag = T && isNum(T.top) && T.q >= 0.3 && T.wstar >= 0.8 ? Math.min(T.top, W && W.base > p.ground + 100 ? W.base : Infinity) : null;
    top.push(trag);
    for (let j = 0; j < rows; j++) {
      const z = zBot + (j + 0.5) * dz, k = j * cols + i;
      if (z < p.ground) continue;
      const why = [], w = wind(z);
      let a = ART.leer, est = false;
      const melde = (kind, stufe, t, extra) => { why.push({ k: kind, a: stufe, t, ...extra }); a = Math.max(a, stufe); };
      for (const b of L || []) if (z >= b.lo && z <= b.hi) melde('luft', b.kind === 'block' ? 3 : 2, `Luftraum «${b.name}» ab ${R(b.lo)} m`);
      if (W && !W.est && z >= W.base && z <= (W.top ?? Infinity)) melde('wolke', (W.cov ?? 100) >= 50 ? 3 : 2, `In den Wolken (Basis ${R(W.base)} m): keine Sicht`);
      let sp = null, dir = null;
      if (w) {
        sp = Math.hypot(w.u, w.v); dir = vonRichtung(w.u, w.v);
        if (sp > G.windHard) melde('wind', 3, `Wind ${R(sp)} km/h, zu viel für deine Stufe (Grenze ${G.windHard})`, { est: w.est });
        else if (sp > G.windStrong) melde('wind', 2, `Wind ${R(sp)} km/h, kräftig für deine Stufe`, { est: w.est });
        const l = leeAuf(lee.kreten, p.ground, z);
        if (l && l.v >= 0.25) melde('lee', l.v >= 0.55 ? 3 : 2, l.v >= 0.55 ? `Starkes Lee: Krete auf ${R(l.krete / 50) * 50} m, ${kmText(l.dist)} gegen den Wind, dort ${R(l.sp)} km/h` : `Mögliches Lee: Krete auf ${R(l.krete / 50) * 50} m, ${kmText(l.dist)} gegen den Wind, dort ${R(l.sp)} km/h`, { est: true });
      } else if (z <= WIND_ENDE) fehlt.wind = true;
      if (trag !== null && z > p.ground && z < trag) {
        const steig = `Thermik bis ${R(trag)} m, im Schnitt ${zahl1(Math.max(0.5, T.wstar * 0.6))} m/s Steigen`;
        why.push({ k: 'thermik', a: 1, t: steig });
        if (a === ART.leer) a = ART.traegt;
      }
      // Ohne Wind oder ohne Gelände gegen den Wind ist nicht bekannt, ob es ruhig ist
      if (!w) why.push({ k: 'fehlt', a: -1, t: 'Keine Winddaten für diese Höhe' });
      else if (lee.luecke && z < p.ground + 1500) why.push({ k: 'fehlt', a: -1, t: 'Lee hier nicht berechnet: Gelände oder Wind fehlt' });
      if (a < ART.vorsicht && why.some(x => x.k === 'fehlt')) a = ART.fehlt;
      else est = a >= ART.vorsicht && why.filter(x => x.a === a).every(x => x.est);
      art[k] = a;
      info[k] = { z, sp: sp === null ? null : R(sp), dir: dir === null ? null : R(dir), wEst: !!w?.est, est, why };
    }
  }
  return {
    cols, rows, zBot, zTop, dz, maxKm, art, fehlt, basis, top, baender,
    km: P.map(p => p.km), lat: P.map(p => p.lat), lon: P.map(p => p.lon), ground: P.map(p => R(p.ground)), h: P.map(p => (isNum(p.h) ? R(p.h) : null)), t: P.map(p => p.t),
    cell: (i, j) => info[j * cols + i],
    /** Zeile zu einer Höhe; unter dem Gelände die erste Zeile darüber. */
    zeile: (i, z) => { let j = klemm(Math.floor((z - zBot) / dz), 0, rows - 1); while (j < rows - 1 && !info[j * cols + i]) j++; return j; }
  };
}
const kmText = d => (d < 1 ? R(d * 1000 / 50) * 50 + ' m' : zahl1(d) + ' km');
const zahl1 = v => String(R(v * 10) / 10).replace('.', ',');

/** Zeilen einer Spalte nahe der Flughöhe. */
function* nahe(s, i, r = NAH) {
  if (!isNum(s.h[i])) return;
  for (let j = Math.max(0, Math.floor((s.h[i] - r - s.zBot) / s.dz)); j < s.rows && s.zBot + (j + 0.5) * s.dz <= s.h[i] + r; j++) if (s.cell(i, j)) yield j;
}
/** Schlimmste Art auf der Flughöhe in dieser Stunde, für die Farbe im Zeitregler. Fehlende Daten sind nie «ruhig». */
export function stundenArt(s) {
  if (!s) return ART.fehlt;
  let max = 0, luecke = false, trag = 0;
  for (let i = 0; i < s.cols; i++) {
    let t = false;
    for (const j of nahe(s, i)) { const a = s.art[j * s.cols + i]; if (a === ART.fehlt) luecke = true; else if (a >= 2) max = Math.max(max, a); else if (a === 1) t = true; }
    if (t) trag++;
  }
  return max || (luecke || s.fehlt.luft ? ART.fehlt : trag >= s.cols / 4 ? ART.traegt : ART.leer);
}

const hat = (s, i, j, k, a) => !!s.cell(i, j)?.why.some(x => x.k === k && x.a === a);
/**
 * Die wichtigste Stelle über alle Stunden. Zuerst zählt, was auf der Flughöhe liegt, dann wie schlimm es ist, dann ob man
 * zu dieser Zeit dort vorbeikommt, dann die frühere Stunde. Abseits der Flughöhe zählt nur Kritisches (Wind, Lee).
 * hours: [{ hour, s }] aufsteigend; start: Startzeit (Stunde); name(lat, lon) -> Ortsname | null
 * -> { art, kind, km, zLo, zHi, von, bis, immer, abEnde, eta, ort, aufRoute, est, teile:[...], text } | null
 */
export function wichtigste(hours, { name = () => null, start = null } = {}) {
  hours = hours.filter(x => x.s);
  let best = null;
  const spalte = (s, i, k, a, linie) => {
    if (linie) { for (const j of nahe(s, i)) if (hat(s, i, j, k, a)) return j; return -1; }
    for (let j = 0; j < s.rows; j++) if (hat(s, i, j, k, a)) return j;
    return -1;
  };
  for (const { hour, s } of hours) for (const linie of [true, false]) for (const a of linie ? [3, 2] : [3]) for (const k of linie ? ['lee', 'wind', 'wolke', 'luft'] : ['lee', 'wind']) {
    for (let i = 0; i < s.cols; i++) {
      if (spalte(s, i, k, a, linie) < 0) continue;
      const i0 = i; while (i + 1 < s.cols && spalte(s, i + 1, k, a, linie) >= 0) i++;
      const i1 = i;
      let dort = false;
      if (linie && isNum(start)) for (let c = i0; c <= i1; c++) if (isNum(s.t[c]) && Math.abs(start + s.t[c] - hour) <= 0.5) dort = true;
      const rang = linie ? (a === 3 ? 6 : 4) + (dort ? 1 : 0) : 2, breit = i1 - i0;
      if (best && (rang < best.rang || (rang === best.rang && (hour > best.hour || (hour === best.hour && breit <= best.breit))))) continue;
      best = { rang, breit, hour, s, i0, i1, k, a, linie };
    }
  }
  if (!best) return null;
  const { s, i0, i1, k, a, linie } = best;
  // Wie lange: zusammenhängende Stunden, in denen dieselbe Stelle betroffen ist
  const da = hours.map(x => { for (let i = i0; i <= i1; i++) if (spalte(x.s, i, k, a, linie) >= 0) return true; return false; });
  const n = hours.findIndex(x => x.hour === best.hour); let n0 = n, n1 = n;
  while (n0 > 0 && da[n0 - 1]) n0--;
  while (n1 < hours.length - 1 && da[n1 + 1]) n1++;
  // Höhe: ganze zusammenhängende Zone in diesen Spalten
  let lo = Infinity, hi = -Infinity, boden = false, est = true;
  for (let i = i0; i <= i1; i++) {
    const m = spalte(s, i, k, a, linie); if (m < 0) continue;
    let j0 = m, j1 = m; while (j0 > 0 && hat(s, i, j0 - 1, k, a)) j0--; while (j1 < s.rows - 1 && hat(s, i, j1 + 1, k, a)) j1++;
    if (!s.cell(i, j0 - 1)) boden = true;
    if (!s.cell(i, m).why.find(x => x.k === k && x.a === a).est) est = false;
    lo = Math.min(lo, s.zBot + j0 * s.dz); hi = Math.max(hi, s.zBot + (j1 + 1) * s.dz);
  }
  const zLo = Math.floor(lo / 100) * 100, zHi = Math.ceil(hi / 100) * 100, offen = hi >= Math.min(s.zTop, WIND_ENDE) - s.dz, mitte = R((i0 + i1) / 2);
  const von = hours[n0].hour, bis = hours[n1].hour, immer = n0 === 0 && n1 === hours.length - 1, abEnde = n1 === hours.length - 1;
  const zeit = k === 'luft' ? null : immer ? 'Den ganzen Tag' : abEnde ? `Ab ${von} Uhr` : von === bis ? `Um ${von} Uhr` : `Von ${von} bis ${bis} Uhr`;
  const was = { lee: a === 3 ? 'starkes Lee hinter der Krete' : 'mögliches Lee hinter der Krete', wind: a === 3 ? 'zu viel Wind' : 'kräftiger Wind', wolke: 'Wolken auf deiner Flughöhe', luft: a === 3 ? 'Luftraum auf deiner Flughöhe' : 'Gefahrengebiet auf deiner Flughöhe' }[k];
  const ort = name(s.lat[mitte], s.lon[mitte]), wo = i1 - i0 > s.cols * 0.6 ? 'auf fast der ganzen Route' : ort ? `bei ${ort}` : `bei Kilometer ${R(s.km[mitte])}`;
  const hoehe = boden && offen ? 'auf allen Höhen' : boden ? `unter ${zHi} m` : offen ? `ab ${zLo} m` : `zwischen ${zLo} und ${zHi} m`;
  const teile = [zeit, was, wo, hoehe].filter(Boolean);
  if (!zeit) teile[0] = teile[0][0].toUpperCase() + teile[0].slice(1);
  return { art: a, kind: k, km: s.km[mitte], i: mitte, z: s.cell(mitte, Math.max(0, spalte(s, mitte, k, a, linie)))?.z ?? null, zLo, zHi, von, bis, immer, hour: best.hour, eta: isNum(start) && isNum(s.t[mitte]) ? start + s.t[mitte] : null, ort, aufRoute: linie, est, teile, text: teile.join(' ') };
}

if (typeof window !== 'undefined') window.AFCSchnitt = { schnitt, wichtigste, stundenArt, ART, GRENZEN, WIND_MODELL, WIND_ENDE };
