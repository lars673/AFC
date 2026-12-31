// Start- und Landeplätze der ganzen Schweiz aus der Schnittstelle des SHV/FSVL (airspace.shv-fsvl.ch/api/v2, GeoJSON):
// Lage, Startrichtungen, Gefahren, Zugang und Regeln der Vereine, dazu Landevolten, Sperrflächen und Kabel am Platz.
//
// AFC übernimmt die Angaben unverändert und erfindet nichts dazu: Was der SHV nicht angibt, bleibt null und steht in der
// App als «keine Angabe». Ein schlechter Abruf ersetzt nie den letzten guten Stand (lib/luftstatus.js).
import { bboxOf } from './airspace.js';
import { createHash } from 'node:crypto';
import { haversineKm, isNum } from './util.js';
import { platzRegion } from './regionen.js';

const RICHTUNG = { N: 0, NE: 45, E: 90, SE: 135, S: 180, SW: 225, W: 270, NW: 315 };
const r5 = v => Math.round(v * 1e5) / 1e5;
const text = (v, max) => { const t = typeof v === 'string' ? v.replace(/\r\n?/g, '\n').replace(/[ \t]+/g, ' ').trim() : ''; return t ? (t.length > max ? t.slice(0, max - 1).trimEnd() + '…' : t) : null; };
const ja = v => (typeof v === 'boolean' ? v : null);
/** Nur echte Webadressen, damit kein Eintrag etwas anderes auslösen kann. */
const link = v => { try { const u = new URL(v); return /^https?:$/.test(u.protocol) ? u.href : null; } catch { return null; } };
const STUFE = { easy: 'leicht', moderate: 'mittel', difficult: 'schwierig' };
const FLAECHEN = new Set(['launcharea', 'landingarea', 'landingpattern', 'restrictedarea', 'attention', 'obstacle', 'parking', 'packingarea', 'access', 'roadclosed']);

/**
 * GeoJSON -> { items, ausgelassen }. Punkte: { id, y: 'start' | 'landung', n, alt, asp, …, g, b }, Flächen und Linien am
 * Platz: { id, sid, y, d, g, b }. g = Linien [[[lat, lon], …]], b = Rahmen (wie bei den Hindernissen).
 */
export function parsePlaetze(json) {
  const f = json?.features;
  if (json?.type !== 'FeatureCollection' || !Array.isArray(f)) throw new Error('keine GeoJSON-Daten');
  const items = [];
  let ausgelassen = 0;
  for (const { geometry: g, properties: p } of f) {
    if (!p || !p.SiteId) { ausgelassen++; continue; }
    const punkt = c => [r5(c?.[1]), r5(c?.[0])];
    if (p.Type === 'launch' || p.Type === 'landing') {
      if (p.Paraglider === false || g?.type !== 'Point') { ausgelassen++; continue; }   // nur für Delta
      const ll = punkt(g.coordinates), start = p.Type === 'launch', asp = (p.LaunchDirections || []).map(x => RICHTUNG[x]).filter(isNum);
      items.push({
        id: p.SiteId, y: start ? 'start' : 'landung', n: text(p.SiteName, 80) || 'ohne Namen', lat: ll[0], lon: ll[1],
        alt: p.Elevation > 0 && p.Elevation < 4600 ? Math.round(p.Elevation) : null,
        ...(start ? { asp, soaring: ja(p.Soaring), strecke: ja(p.CrossCountry), hike: ja(p.HikeAndFly), toplanden: ja(p.Toplanding) } : {}),
        stufe: STUFE[p.Difficulty] || null, auto: ja(p.AccessibleByCar), oev: ja(p.PublicTransport),
        zu: p.OpeningStatus === 'closed', offen: text(p.OpeningInfo, 400),
        info: text(p.SiteDescription, 1500), gefahr: text(p.Hazards, 1500), zugang: text(p.Access, 900), gebuehr: text(p.Fees, 600),
        verein: text(p.Responsible, 100), web: link(p.ClubLink), g: [[ll]], b: bboxOf([ll])
      });
    } else if (FLAECHEN.has(p.Type)) {
      const linien = (g?.type === 'Point' ? [[g.coordinates]] : g?.type === 'LineString' ? [g.coordinates] : g?.type === 'Polygon' ? g.coordinates : []).map(l => l.map(punkt));
      items.push({ id: `${p.SiteId}:${p.Type}:${p.FeatureIndex ?? 0}`, sid: p.SiteId, y: p.Type, d: text(p.Description, 200), flaeche: g?.type === 'Polygon', g: linien, b: linien.flat().length ? bboxOf(linien.flat()) : null });
    } else ausgelassen++;
  }
  return { items, ausgelassen };
}

/**
 * Bestehende Startplätze (lib/sites.json) den SHV-Plätzen zuordnen: je Platz der nächste im Umkreis von maxKm, zuerst einer
 * mit passender Startrichtung. Der SHV fasst oft mehrere Starts von AFC zu einem zusammen, darum darf einer mehrfach
 * vorkommen. Die bestehenden behalten Kennung, Lage und Score. -> { bySite: { siteId: shvId }, belegt: Set }
 */
export function zuordnen(sites, starts, maxKm = 0.25) {
  // Etwas weiter weg nur, wenn der Name gleich beginnt und die Startrichtungen zusammenpassen (z. B. Grimer, Wispile Nord)
  const wort = n => n.toLowerCase().split(/[^\p{L}]+/u).filter(Boolean)[0], passt = (s, x) => (s.aspects || []).every(a => windLage(a, x.asp) === 'passt');
  const bySite = {};
  for (const s of sites) {
    const nah = starts.map(x => ({ x, p: passt(s, x), d: haversineKm(s.lat, s.lon, x.lat, x.lon) })).filter(k => k.d <= maxKm || (k.d <= 0.4 && k.p && wort(s.name) === wort(k.x.n)));
    const k = nah.sort((a, b) => b.p - a.p || a.d - b.d)[0];
    if (k) bySite[s.id] = k.x.id;
  }
  return { bySite, belegt: new Set(Object.values(bySite)) };
}

/** Kurzer Schlüssel der Lage: Ändert der SHV Ort oder Höhe, werden die Geländewerte neu gerechnet. */
export const lageKey = x => createHash('sha256').update(`${x.lat}|${x.lon}|${x.alt ?? ''}`).digest('hex').slice(0, 10);

/** Passt der Wind (Richtung, aus der er kommt) zu den Startrichtungen? 'passt' bis 45° daneben, 'quer' bis 90°, sonst 'rueckenwind'; null ohne Angabe. */
export function windLage(dir, asp) {
  if (!isNum(dir) || !asp?.length) return null;
  const d = Math.min(...asp.map(a => { const x = Math.abs(a - dir) % 360; return x > 180 ? 360 - x : x; }));
  return d <= 45 ? 'passt' : d < 90 ? 'quer' : 'rueckenwind';
}

/** Liste für Karte und Suche: nur, was jede Ansicht braucht. Texte kommen erst mit dem einzelnen Platz. */
export function platzListe(items, belegt = new Set(), gelaende = {}) {
  const alt = x => x.alt ?? gelaende[x.id]?.demAlt ?? null;
  return {
    starts: items.filter(x => x.y === 'start' && !belegt.has(x.id)).map(x => ({ id: x.id, n: x.n, lat: x.lat, lon: x.lon, alt: alt(x), asp: x.asp, r: platzRegion(x.lat, x.lon), ...(x.zu ? { zu: 1 } : {}) })),
    landungen: items.filter(x => x.y === 'landung').map(x => ({ id: x.id, n: x.n, lat: x.lat, lon: x.lon, alt: alt(x), r: platzRegion(x.lat, x.lon), ...(x.zu ? { zu: 1 } : {}) }))
  };
}

/* ---- Landefelder für die Karte (wie bei Burnair): Landefläche, Volten und was dort zu beachten ist.
   Die Volte zeichnet der SHV als Linie mit Positionskreis, Gegen-, Quer- und Endanflug und einer Pfeilspitze am Landepunkt. */
const LF_TYPEN = new Set(['landingarea', 'landingpattern', 'restrictedarea', 'attention', 'obstacle']);
const NUR_DELTA = /delta|starrfl|hängegleiter|hang ?glider/i;
const D2R = Math.PI / 180;
/** Richtung des Endanflugs (Grad, wohin man fliegt) einer SHV-Volte: das Stück vor der Pfeilspitze. null ohne Linie. */
export function volteRichtung(g) {
  const n = g?.length || 0, gleich = (a, b) => a[0] === b[0] && a[1] === b[1];
  if (n < 2) return null;
  // Pfeilspitze: der Punkt, der am Ende zweimal vorkommt (Spitze, Flügel, Spitze, Flügel)
  let tip = n - 1;
  for (let i = Math.max(1, n - 6), hit = false; i < n && !hit; i++) for (let j = i + 1; j < n; j++) if (gleich(g[i], g[j])) { tip = i; hit = true; break; }
  const a = g[tip - 1], b = g[tip], y = (b[1] - a[1]) * Math.cos(a[0] * D2R), x = b[0] - a[0];
  return x || y ? Math.round((Math.atan2(y, x) / D2R + 360) % 360) : null;
}
/** Linie vereinfachen (Douglas-Peucker in Metern), damit die Karte wenig laden muss. Erster und letzter Punkt bleiben. */
export function vereinfachen(g, tolM = 1.5) {
  if (!g || g.length < 3) return g;
  const k = Math.cos(g[0][0] * D2R) * 111320, m = p => [p[1] * k, p[0] * 111320];
  const P = g.map(m), keep = new Uint8Array(g.length); keep[0] = keep[g.length - 1] = 1;
  const st = [[0, g.length - 1]];
  while (st.length) {
    const [a, b] = st.pop(), A = P[a], B = P[b], dx = B[0] - A[0], dy = B[1] - A[1], L = Math.hypot(dx, dy);
    let best = -1, bi = -1;
    for (let i = a + 1; i < b; i++) {
      const d = L ? Math.abs(dy * (P[i][0] - A[0]) - dx * (P[i][1] - A[1])) / L : Math.hypot(P[i][0] - A[0], P[i][1] - A[1]);
      if (d > best) { best = d; bi = i; }
    }
    if (best > tolM) { keep[bi] = 1; st.push([a, bi], [bi, b]); }
  }
  return g.filter((_, i) => keep[i]);
}
/** Alles, was die Karte zu den Landeplätzen zeigt: { sid, y, d, f (Fläche), g, h (Endanflug der Volte) }. Volten nur für Delta fehlen. */
export function landefelder(items) {
  const land = new Set(items.filter(x => x.y === 'landung').map(x => x.id));
  return items.filter(x => LF_TYPEN.has(x.y) && land.has(x.sid) && x.g?.length && !(x.y === 'landingpattern' && NUR_DELTA.test(x.d || '')))
    .map(x => {
      const g = x.g.map(l => (x.y === 'landingpattern' ? l : vereinfachen(l)));
      return { sid: x.sid, y: x.y, d: x.d, ...(x.flaeche ? { f: 1 } : {}), g: x.y === 'landingpattern' ? g.map(l => vereinfachen(l.slice(0, -4)).concat(l.slice(-4))) : g, ...(x.y === 'landingpattern' ? { h: volteRichtung(x.g[0]) } : {}) };
    });
}
