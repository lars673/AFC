// Trefferquote: Jeden Tag prüft AFC die eigene, echte Prognose (so wie sie am Morgen und am Vorabend in der App stand)
// gegen das, was danach wirklich war. Drei unabhängige Quellen:
//   1. Stationen der MeteoSchweiz (Föhn, Bise, Wind, Böen, Regen zwischen 10 und 16 Uhr), gleiche Regeln wie der Rückblick-Test
//   2. Live-Flüge aus dem Open Glider Network (wie lange und wie viele Piloten in der Luft waren, bestes Steigen)
//   3. Das Urteil der Piloten nach dem Flug («lag richtig», «zu streng», «zu mild»)
// Der Unterschied zum wöchentlichen Rückblick-Test: Der rechnet mit archivierten Kurzfrist-Prognosen nach und prüft die
// Bewertungslogik. Hier zählt nur, was AFC den Piloten wirklich gesagt hat, bevor sie entschieden haben.
// Alles hier ist rein (keine Datenbank, kein Netz), damit es sich genau testen lässt.

export const FLY_FROM = 10, FLY_TO = 16;   // Startfenster wie im Rückblick-Test
export const KINDS = { morgen: 'am Morgen', vorabend: 'am Vorabend' };

/** Das Wort, das die App zeigt: «Start» ab 80, «Prüfen» ab 55, sonst «Nein». */
export const klass = s => (s == null || !Number.isFinite(Number(s)) ? null : s >= 80 ? 'Start' : s >= 55 ? 'Prüfen' : 'Nein');

/**
 * Was die Station gemessen hat. hours: stündliche Werte im Startfenster [{ wind, gust, precip }] (Mittel, Böenspitze,
 * Regensumme der Stunde). foehnHours/biseHours: Stunden mit gemessenem Föhn bzw. Bise. Bise zählt wie im Rückblick-Test
 * nur nördlich von 46,6° (im Haslital und in den Tälern dahinter bläst sie kaum).
 * -> { truth: 'gut' | 'mittel' | 'schlecht', why: [..] } oder null ohne Messungen
 */
export function stationTruth({ hours = [], foehnHours = 0, biseHours = 0, lat = 47, code = '' } = {}) {
  const hs = hours.filter(h => h && (Number.isFinite(h.wind) || Number.isFinite(h.gust) || Number.isFinite(h.precip)));
  if (hs.length < 3) return null;   // zu wenig gemessen: lieber gar kein Urteil
  const maxGust = Math.max(0, ...hs.map(h => h.gust ?? 0)), maxWind = Math.max(0, ...hs.map(h => h.wind ?? 0));
  const rain = hs.reduce((s, h) => s + (h.precip ?? 0), 0), rainHours = hs.filter(h => (h.precip ?? 0) >= 0.3).length;
  const why = [];
  if (foehnHours >= 2) why.push('Föhn gemessen');
  if (biseHours >= 2 && lat >= 46.6) why.push('Bise gemessen');
  if (maxGust >= 45 || maxWind >= 30) why.push(`Wind ${Math.round(maxWind)}/${Math.round(maxGust)} km/h${code ? ` (${code})` : ''}`);
  if (rain >= 1 || rainHours >= 2) why.push(`Regen ${rain.toFixed(1).replace('.', ',')} mm${code ? ` (${code})` : ''}`);
  return { truth: why.length ? 'schlecht' : rain === 0 && maxGust < 30 ? 'gut' : 'mittel', why, maxWind: Math.round(maxWind), maxGust: Math.round(maxGust), rain: Math.round(rain * 10) / 10 };
}

/**
 * Was die Live-Flüge zeigen. rows: je Startplatz des Gebiets { minutes, maxn, climb } (Minuten mit Piloten in der Luft,
 * höchste Zahl gleichzeitig, bestes Steigen m/s). -> { flown, good, minutes, pilots, climb } oder null ohne Daten.
 * «flown»: mindestens 20 Minuten jemand in der Luft. «good»: dazu richtig gestiegen (ab 1 m/s) und nicht nur ein
 * einzelner kurzer Abgleiter: mehrere Piloten oder lange in der Luft.
 */
export function ognTruth(rows = []) {
  const rs = rows.filter(Boolean);
  if (!rs.length) return null;
  const minutes = Math.max(0, ...rs.map(r => r.minutes || 0)), pilots = Math.max(0, ...rs.map(r => r.maxn || 0));
  const climb = Math.max(0, ...rs.map(r => r.climb || 0));
  const flown = minutes >= 20;
  return { flown, good: flown && climb >= 1 && (pilots >= 2 || minutes >= 60), minutes, pilots, climb: Math.round(climb * 10) / 10 };
}

/** Urteil der Piloten: die Mehrheit, bei Gleichstand keines. counts: { richtig, streng, mild } */
export function pilotTruth(counts = {}) {
  const c = { richtig: counts.richtig || 0, streng: counts.streng || 0, mild: counts.mild || 0 };
  const n = c.richtig + c.streng + c.mild;
  if (!n) return null;
  const top = Object.entries(c).sort((a, b) => b[1] - a[1]);
  return { n, ...c, verdict: top[0][1] > top[1][1] ? top[0][0] : null };
}

/**
 * Ein Gebiet an einem Tag. -> { afc, outcome, src } oder null (keine Prognose oder nichts zum Vergleichen).
 * outcome: 'passt' | 'gefaehrlich' (Start gesagt, Station mass schlechtes Wetter) | 'zuMild' (Piloten: zu mild) |
 *          'zuStreng' (Nein gesagt, aber gutes Wetter gemessen, Piloten sind gut geflogen oder sagen «zu streng»)
 * Reihenfolge: Die Messung schlägt alles beim gefährlichen Fehler (der darf nie schöngeredet werden). Danach zählt das
 * Urteil der Piloten, die dort waren, vor den Live-Flügen und der Station im Tal.
 */
export function judge({ score, station = null, ogn = null, pilots = null } = {}) {
  const afc = klass(score);
  if (!afc) return null;
  const src = [station && 'station', ogn && 'ogn', pilots && 'piloten'].filter(Boolean);
  if (!src.length) return null;
  const pv = pilots?.verdict;
  let outcome = 'passt';
  if (afc === 'Start' && station?.truth === 'schlecht') outcome = 'gefaehrlich';
  else if (pv === 'mild' && afc !== 'Nein') outcome = 'zuMild';
  else if (pv === 'streng' && afc !== 'Start') outcome = 'zuStreng';
  else if (pv === 'richtig') outcome = 'passt';
  else if (afc === 'Nein' && station?.truth !== 'schlecht' && (station?.truth === 'gut' || ogn?.good)) outcome = 'zuStreng';
  else if (!station && !pv) return null;   // nur Live-Flüge ohne klares Zeichen: kein Urteil
  return { afc, outcome, src };
}

const pct = (a, n) => (n ? Math.round(a / n * 100) : null);
const OUT = ['passt', 'gefaehrlich', 'zuStreng', 'zuMild'];
const WORST = { gefaehrlich: 3, zuMild: 2, zuStreng: 1, passt: 0 };

/**
 * Summen für /genau. rows: gespeicherte Urteile [{ date, area, areaName, kind, score, afc, outcome, data: { src, why, ogn, pilots } }].
 * -> { morgen, vorabend } je { from, to, n, passt, gefaehrlich, zuStreng, zuMild, pct, days: [{ date, n, worst }], src, faelle }
 */
export function summarize(rows = [], { days = 30, today = null } = {}) {
  const out = {};
  for (const kind of Object.keys(KINDS)) {
    const rs = rows.filter(r => r && r.kind === kind && OUT.includes(r.outcome)).sort((a, b) => a.date.localeCompare(b.date));
    if (!rs.length) { out[kind] = null; continue; }
    const to = today || rs.at(-1).date, from = new Date(Date.parse(to) - (days - 1) * 86400000).toISOString().slice(0, 10);
    const win = rs.filter(r => r.date >= from && r.date <= to);
    if (!win.length) { out[kind] = null; continue; }
    const c = Object.fromEntries(OUT.map(k => [k, win.filter(r => r.outcome === k).length]));
    const byDay = new Map();
    for (const r of win) {
      const d = byDay.get(r.date) || { date: r.date, n: 0, passt: 0, worst: 'passt' };
      d.n++; if (r.outcome === 'passt') d.passt++;
      if (WORST[r.outcome] > WORST[d.worst]) d.worst = r.outcome;
      byDay.set(r.date, d);
    }
    const src = { station: 0, ogn: 0, piloten: 0, urteile: 0 };
    for (const r of win) {
      for (const s of r.data?.src || []) if (s in src) src[s]++;
      src.urteile += r.data?.pilots?.n || 0;
    }
    const faelle = win.filter(r => r.outcome === 'gefaehrlich' || r.outcome === 'zuMild').slice(-5).reverse()
      .map(r => `${Number(r.date.slice(8))}.${Number(r.date.slice(5, 7))}. ${r.areaName || r.area}: «${r.afc}» (${Math.round(r.score)}), ${r.outcome === 'gefaehrlich' ? (r.data?.why || []).join(', ') || 'schlechtes Wetter gemessen' : 'Piloten: zu mild'}`);
    out[kind] = { from: win[0].date, to: win.at(-1).date, n: win.length, ...c, pct: pct(c.passt, win.length), days: [...byDay.values()], src, faelle };
  }
  return out;
}
