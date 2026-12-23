// Jeder Pilot eine Wetterstation: aus den Kreisen eines Flugs Bärte (wo, von welcher Höhe bis wohin, wie stark) und
// den Wind auf Flughöhe herauslesen. Läuft auf dem Server (Live-Positionen aus AFC Go und hochgeladene IGC-Dateien).
// Gespeichert wird nur das Ergebnis, ohne Namen und ohne Spur; der Score bleibt gleich, bis ein Rückblick zeigt, dass es hilft.
import { isCircling } from './go.js';
import { estimateWind } from './igc.js';

const num = Number.isFinite;

/** Zahlen: ab wann ein Kreisen ein Bart ist. */
export const THERMIK = {
  gapMs: 15000,     // kurze Unterbrechung (Kreis neu zentrieren) gehört zum gleichen Bart
  minMs: 40000,     // so lange muss gekreist werden
  minClimb: 0.3,    // m/s im Schnitt, sonst zählt nur der Wind
  round: 3          // Nachkommastellen der Lage (etwa 100 m)
};

/**
 * Bärte aus Fixes [{ t ms, lat, lon, alt, gs? }] (1 bis 5 s Abstand).
 * -> [{ t0, t1, lat, lon, bottom, top, climb, wind: { dir, speed, alt } | null, open }]
 *    open = der Bart läuft beim letzten Fix noch (Live).
 */
export function thermalsFromFixes(fixes, cfg = THERMIK) {
  const fx = (fixes || []).filter(f => num(f?.t) && num(f.lat) && num(f.lon)).sort((a, b) => a.t - b.t);
  if (fx.length < 20) return [];
  // Kreisen je Fix (Fenster 20 s rückwärts), dann zusammenhängende Stücke
  const groups = [];
  let cur = null, lo = 0, from = 0;
  for (let i = 0; i < fx.length; i++) {
    while (fx[lo].t < fx[i].t - 25000) lo++;
    while (fx[from].t < fx[i].t - 20000) from++;
    if (i - lo < 8) continue;
    if (!isCircling(fx.slice(lo, i + 1))) continue;
    if (cur && fx[from].t - fx[cur.b].t <= cfg.gapMs) cur.b = i;
    else { cur = { a: from, b: i }; groups.push(cur); }
  }
  const last = fx[fx.length - 1].t, out = [];
  for (const g of groups) {
    const seg = fx.slice(g.a, g.b + 1), t0 = seg[0].t, t1 = seg[seg.length - 1].t;
    if (t1 - t0 < cfg.minMs) continue;
    const alts = seg.map(f => f.alt).filter(num);
    let climb = null, bottom = null, top = null;
    if (alts.length >= 2) {
      // Steigen als Gerade durch die Höhen (robuster als erster gegen letzter Punkt)
      const ts = seg.filter(f => num(f.alt)), n = ts.length, mt = ts.reduce((s, f) => s + f.t, 0) / n, ma = ts.reduce((s, f) => s + f.alt, 0) / n;
      let sxy = 0, sxx = 0;
      for (const f of ts) { sxy += (f.t - mt) * (f.alt - ma); sxx += (f.t - mt) ** 2; }
      climb = sxx > 0 ? sxy / sxx * 1000 : null;
      bottom = Math.min(...alts); top = Math.max(...alts);
    }
    const w = estimateWind(seg);
    const wind = w && w.speed != null ? { dir: w.dir, speed: w.speed, alt: w.alt } : null;
    if (!(climb >= cfg.minClimb) && !wind) continue;
    const k = 10 ** cfg.round, lat = seg.reduce((s, f) => s + f.lat, 0) / seg.length, lon = seg.reduce((s, f) => s + f.lon, 0) / seg.length;
    out.push({
      t0, t1, lat: Math.round(lat * k) / k, lon: Math.round(lon * k) / k,
      bottom: bottom == null ? null : Math.round(bottom), top: top == null ? null : Math.round(top),
      climb: climb == null ? null : Math.round(climb * 10) / 10, wind, open: last - t1 < cfg.gapMs
    });
  }
  return out;
}

/** Zeilen für die Karte «Thermik jetzt» (neueste zuerst): nur was in den letzten maxMin Minuten noch gekreist wurde. */
export function recentThermals(rows, now = Date.now(), maxMin = 60) {
  return (rows || []).filter(r => now - r.t1 <= maxMin * 60000).sort((a, b) => b.t1 - a.t1).map(r => ({
    lat: r.lat, lon: r.lon, climb: r.climb, top: r.top, bottom: r.bottom, min: Math.max(0, Math.round((now - r.t1) / 60000)),
    wind: num(r.wdir) || num(r.wspd) ? { dir: num(r.wdir) ? r.wdir : null, speed: r.wspd, alt: r.walt } : null
  }));
}
