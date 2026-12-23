// Seitenansicht: ein senkrechter Schnitt durch die Luft entlang der Route. Je Ort (Spalte) und Höhe (Zeile) steht,
// ob die Luft trägt, ob man aufpassen muss oder ob es kritisch ist, und warum. Nur Anzeige, der Score bleibt unverändert.
// Läuft im Browser (als /schnitt.js) und in den Tests.

const D2R = Math.PI / 180;
const isNum = v => typeof v === 'number' && Number.isFinite(v);
const R = Math.round;

/** Bedeutung der Zellen: höchstens drei Farben, dazu «keine Daten» als Schraffur (nie als ruhig). */
export const ART = { leer: 0, traegt: 1, vorsicht: 2, kritisch: 3, fehlt: -1 };

/** Wind ab dieser Geschwindigkeit (km/h): Vorsicht und kritisch, wie im Score (Stufe «Normal», lib/scoring.js LEVELS). */
export const GRENZEN = { windStrong: 28, windHard: 35 };

/** Windrichtung (woher, Grad) aus u/v (wohin, km/h). */
export const vonRichtung = (u, v) => (Math.atan2(-u, -v) / D2R + 360) % 360;

/**
 * Lee an einem Punkt in der Höhe z: gegen den Wind (bis 6 km) nach einer Krete suchen, die höher liegt als z oder knapp
 * darunter. Gleiche Regel wie die Lee-Karte (app-karte.js leeCell), nur je Höhe statt am Boden. Immer eine Schätzung.
 * terrain(lat, lon) -> m ü. M.; wind(lat, lon, z) -> { u, v } | null
 * -> { v 0–1, dh, dist km, sp km/h auf Kretenhöhe, krete m ü. M. } oder null
 */
export function leeBei(lat, lon, z, w, terrain, wind) {
  const sp0 = Math.hypot(w.u, w.v);
  if (sp0 < 8) return null;
  const from = vonRichtung(w.u, w.v), sx = Math.sin(from * D2R), sy = Math.cos(from * D2R), kx = 111.32 * Math.cos(lat * D2R);
  let best = null;
  for (let s = 1; s <= 24; s++) {
    const dist = s * 0.25, la = lat + sy * dist / 111.32, lo = lon + sx * dist / kx, H = terrain(la, lo);
    if (!isNum(H)) continue;
    const tief = H - z + 200;                 // auch bis 200 m über der Krete wird es hinter ihr noch unruhig
    if (tief < 120) continue;
    const reach = tief / 1000 * 7;            // so weit reicht das Lee hinter der Krete
    if (dist > reach) continue;
    const wk = wind(la, lo, H), sp = wk ? Math.hypot(wk.u, wk.v) : sp0;
    const v = Math.min(1, Math.max(0, (sp - 12) / 18)) * Math.min(1, tief / 600) * Math.sqrt(1 - dist / reach);
    if (!best || v > best.v) best = { v, dh: H - z, dist, sp, krete: H };
  }
  return best && best.v > 0.05 ? best : null;
}

/**
 * Den Schnitt für eine Stunde rechnen.
 * pts: Punkte entlang der Route [{ km, lat, lon, ground, h }] (h = geplante Flughöhe, darf fehlen)
 * q: {
 *   terrain(lat, lon) -> m,
 *   wind(lat, lon, z) -> { u, v, est } | null   (est = geschätzt, z. B. zwischen oder über den Modellhöhen),
 *   therm(lat, lon) -> { top, wstar } | null,   (Thermik-Obergrenze m ü. M., Aufwind m/s)
 *   base(lat, lon) -> m | null,                 (Wolkenbasis, nur wenn sich Quellwolken bilden)
 *   air(km) -> { lo, hi, name } | null,         (unterster Luftraum über diesem Ort)
 *   grenzen: { windStrong, windHard }
 * }
 * opts: { cols = 120, rows = 44, zBot, zTop }
 * -> { cols, rows, zBot, zTop, dz, km:[...], ground:[...], h:[...], base:[...], top:[...], art:Int8Array, cell(i, j) -> Begründung }
 */
export function schnitt(pts, q, { cols = 120, rows = 44, zBot = null, zTop = null } = {}) {
  if (!pts || pts.length < 2) return null;
  const G = { ...GRENZEN, ...(q.grenzen || {}) };
  const maxKm = pts[pts.length - 1].km;
  // gleichmässig über die Strecke verteilen
  const P = [];
  for (let i = 0, j = 0; i < cols; i++) {
    const km = maxKm * i / (cols - 1);
    while (j < pts.length - 2 && pts[j + 1].km < km) j++;
    const a = pts[j], b = pts[j + 1], t = b.km > a.km ? Math.min(1, Math.max(0, (km - a.km) / (b.km - a.km))) : 0;
    const lerp = k => (isNum(a[k]) && isNum(b[k]) ? a[k] + (b[k] - a[k]) * t : isNum(a[k]) ? a[k] : isNum(b[k]) ? b[k] : null);
    const lat = lerp('lat'), lon = lerp('lon'), g = q.terrain(lat, lon);
    P.push({ km, lat, lon, ground: isNum(g) ? g : lerp('ground'), h: lerp('h') });
  }
  const th = P.map(p => q.therm?.(p.lat, p.lon) || null), base = P.map(p => (q.base ? q.base(p.lat, p.lon) : null));
  const gmax = Math.max(...P.map(p => p.ground)), gmin = Math.min(...P.map(p => p.ground)), hmax = Math.max(...P.map(p => p.h).filter(isNum), gmax);
  const topMax = Math.max(...th.map(x => x?.top).filter(isNum), -Infinity), baseMax = Math.max(...base.filter(isNum), -Infinity);
  zBot ??= Math.max(0, Math.floor((gmin - 150) / 100) * 100);
  zTop ??= Math.min(5000, Math.ceil((Math.max(gmax + 700, hmax + 500, Math.min(topMax, gmax + 1800) + 300, Math.min(baseMax, gmax + 1800) + 400)) / 100) * 100);
  const dz = (zTop - zBot) / rows, art = new Int8Array(cols * rows), info = new Array(cols * rows);
  const windAt = (la, lo, z) => { const w = q.wind(la, lo, z); return w && isNum(w.u) && isNum(w.v) ? w : null; };

  for (let i = 0; i < cols; i++) {
    const p = P[i], T = th[i], B = base[i], air = q.air ? q.air(p.km) : null;
    const nutzbar = T && isNum(T.top) ? Math.min(T.top, isNum(B) ? B : Infinity) : null;
    for (let j = 0; j < rows; j++) {
      const z = zBot + (j + 0.5) * dz, k = j * cols + i;
      if (z < p.ground) { art[k] = ART.leer; info[k] = null; continue; }
      const why = [], w = windAt(p.lat, p.lon, z);
      let a = ART.leer, est = false;
      // Luftraum: bekannt, auch wenn Wetterdaten fehlen
      if (air && z >= air.lo && z <= air.hi) { a = ART.kritisch; why.push({ k: 'luft', a: 3, t: `Luftraum «${air.name}» ab ${R(air.lo)} m ü. M.` }); }
      if (!w) {
        info[k] = { z, why: why.length ? why : [{ k: 'fehlt', a: -1, t: 'Keine Winddaten für diese Höhe' }], fehlt: true };
        art[k] = a === ART.kritisch ? a : ART.fehlt;
        continue;
      }
      const sp = Math.hypot(w.u, w.v), dir = vonRichtung(w.u, w.v);
      if (w.est) est = true;
      if (sp > G.windHard) { a = ART.kritisch; why.push({ k: 'wind', a: 3, t: `Wind ${R(sp)} km/h, mehr als ${G.windHard}` }); }
      else if (sp > G.windStrong) { a = Math.max(a, ART.vorsicht); why.push({ k: 'wind', a: 2, t: `Wind ${R(sp)} km/h, kräftig` }); }
      const lee = leeBei(p.lat, p.lon, z, w, q.terrain, windAt);
      if (lee) {
        const lage = lee.dh > 0 ? `${R(lee.dh / 50) * 50} m höher` : `knapp unter dir`;
        if (lee.v >= 0.5) { a = ART.kritisch; why.push({ k: 'lee', a: 3, t: `Lee: Krete ${lage}, ${fmtKm(lee.dist)} gegen den Wind, Wind dort ${R(lee.sp)} km/h. Sinken und Rotor möglich`, est: true }); }
        else if (lee.v >= 0.22) { a = Math.max(a, ART.vorsicht); why.push({ k: 'lee', a: 2, t: `Leichtes Lee: Krete ${lage}, ${fmtKm(lee.dist)} gegen den Wind`, est: true }); }
        if (lee.v >= 0.22) est = true;
      }
      // Thermik: vom Gelände bis zur Obergrenze (oder bis zur Wolkenbasis)
      if (T && isNum(nutzbar) && z > p.ground + 50 && z < nutzbar && (T.wstar || 0) >= 1) {
        if (a === ART.leer) { a = ART.traegt; why.push({ k: 'thermik', a: 1, t: `Thermik bis ${R(nutzbar)} m, im Schnitt ${fmt1(T.wstar * 0.6)} m/s Steigen` }); }
        else why.push({ k: 'thermik', a: 0, t: 'Thermik vorhanden, aber zerrissen oder im Lee' });
      }
      const wolke = isNum(B) && z >= B;   // in der Wolke: wird als Wolke gezeichnet, keine eigene Farbe
      if (wolke) why.push({ k: 'wolke', a: 2, t: `In der Wolke (Basis ${R(B)} m): keine Sicht` });
      art[k] = a;
      info[k] = { z, sp: R(sp), dir: R(dir), est, wolke, why };
    }
  }
  const out = {
    cols, rows, zBot, zTop, dz, km: P.map(p => p.km), lat: P.map(p => p.lat), lon: P.map(p => p.lon), ground: P.map(p => R(p.ground)), h: P.map(p => (isNum(p.h) ? R(p.h) : null)),
    base: base.map(b => (isNum(b) ? R(b) : null)), top: th.map(x => (x && isNum(x.top) ? R(x.top) : null)), art,
    cell: (i, j) => info[j * cols + i] || null,
    at: (i, z) => { const j = Math.floor((z - zBot) / dz); return j < 0 || j >= rows ? null : { j, art: art[j * cols + i], ...(info[j * cols + i] || {}) }; }
  };
  return out;
}
const fmtKm = d => (d < 1 ? R(d * 1000 / 50) * 50 + ' m' : String(Math.round(d * 10) / 10).replace('.', ',') + ' km');
const fmt1 = v => String(Math.round(v * 10) / 10).replace('.', ',');

/**
 * Die wichtigste kritische Stelle über alle Stunden: zuerst auf der geplanten Flughöhe (± 300 m), sonst irgendwo im Schnitt.
 * hours: [{ hour, s: schnitt(...) }], name(lat, lon) -> Ortsname | null
 * -> { art, hour, km, zLo, zHi, kind: 'lee'|'wind'|'luft'|'wolke'|'fehlt', text } | null
 */
export function wichtigste(hours, name = () => null) {
  let best = null;
  const kindOf = c => (c.why || []).find(x => x.a === c.art && x.k !== 'wolke')?.k || 'fehlt';
  for (const { hour, s } of hours) {
    if (!s) continue;
    for (let i = 0; i < s.cols; i++) {
      const near = isNum(s.h[i]);
      for (let j = 0; j < s.rows; j++) {
        const a = s.art[j * s.cols + i];
        if (a < ART.vorsicht) continue;
        const z = s.zBot + (j + 0.5) * s.dz, onLine = near && Math.abs(z - s.h[i]) <= 300;
        // Rang: kritisch vor Vorsicht, auf der Flughöhe vor daneben, früher vor später
        const rank = (a === ART.kritisch ? 2 : 0) + (onLine ? 1 : 0);
        if (best && (rank < best.rank || (rank === best.rank && hour >= best.hour))) continue;
        const c = s.cell(i, j);
        best = { rank, art: a, hour, i, j, s, kind: kindOf({ ...c, art: a }) };
      }
    }
  }
  // Flughöhe an oder über der Wolkenbasis (weniger als 100 m darunter)
  for (const { hour, s } of hours) {
    if (!s) continue;
    for (let i = 0; i < s.cols; i++) {
      if (!isNum(s.h[i]) || !isNum(s.base[i]) || s.h[i] < s.base[i] - 100) continue;
      const rank = 1;
      if (best && (rank < best.rank || (rank === best.rank && hour >= best.hour))) continue;
      best = { rank, art: ART.vorsicht, hour, i, j: Math.max(0, Math.min(s.rows - 1, Math.floor((s.base[i] - s.zBot) / s.dz))), s, kind: 'wolke' };
    }
  }
  if (!best) return null;
  // Ausdehnung der Zone in dieser Spalte (gleiche Art)
  const { s, i } = best;
  let j0 = best.j, j1 = best.j;
  const same = j => j >= 0 && j < s.rows && s.art[j * s.cols + i] === best.art && kindOf({ ...s.cell(i, j), art: best.art }) === best.kind;
  while (same(j0 - 1)) j0--;
  while (same(j1 + 1)) j1++;
  if (best.kind === 'wolke') { j0 = best.j; j1 = s.rows - 1; }
  const zLo = R((s.zBot + j0 * s.dz) / 100) * 100, zHi = R((s.zBot + (j1 + 1) * s.dz) / 100) * 100;
  const ort = name(s.lat[i], s.lon[i]);
  const hoehe = zLo <= s.ground[i] + s.dz ? `unter ${zHi} m` : zHi >= s.zTop - s.dz ? `ab ${zLo} m` : `zwischen ${zLo} und ${zHi} m`;
  const wo = ort ? ` bei ${ort}` : ` bei Kilometer ${R(s.km[i])}`;
  const was = { lee: 'Lee hinter der Krete', wind: 'starker Wind', luft: 'Luftraum', wolke: 'Flughöhe an der Wolkenbasis', fehlt: 'Vorsicht' }[best.kind];
  const text = `Ab ${best.hour} Uhr ${was}${wo} ${hoehe}`;
  return { art: best.art, hour: best.hour, km: s.km[i], zLo, zHi, kind: best.kind, text };
}

if (typeof window !== 'undefined') window.AFCSchnitt = { schnitt, wichtigste, leeBei, ART, GRENZEN, vonRichtung };
