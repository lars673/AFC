// Regionen der Schweiz (13.2). AFC rechnet Karte, Wind, Thermik, Wolken und 3D je Region in einem Fenster, das etwa so
// gross ist wie bisher das Berner Oberland. So bleibt die App auf dem Handy gleich schnell, egal wie viele Regionen es gibt.
//
// Alle Fenster liegen auf demselben Gitter wie das Geländeraster der ganzen Schweiz (lib/terrain-grid.bin). Das Fenster
// «be» ist genau das bisherige Raster. Fenster dürfen sich überlappen: wer am Rand steht, sieht trotzdem über die Grenze.
export const GITTER = { la0: 46.22, lo0: 6.98, dla: 0.00225, dlo: 0.0033 };   // Ursprung = bisheriges Raster Berner Oberland
export const WINDGITTER = { la0: 46.22, lo0: 6.98, dla: 0.08, dlo: 0.11 };    // grobes Windraster (rund 9 km), gleicher Ursprung

/** Fenster je Region: Süd, West, Nord, Ost in Grad (auf ganze Zellen gerundet). */
const F = (id, name, s, w, n, e) => {
  const y0 = Math.round((s - GITTER.la0) / GITTER.dla), x0 = Math.round((w - GITTER.lo0) / GITTER.dlo);
  return Object.freeze({ id, name, y0, x0, ny: Math.round((n - s) / GITTER.dla) + 1, nx: Math.round((e - w) / GITTER.dlo) + 1 });
};
export const REGIONEN = Object.freeze([
  F('be', 'Berner Oberland', 46.22, 6.98, 46.94, 8.52),
  F('vs', 'Wallis', 45.83, 6.70, 46.55, 8.24),
  F('west', 'Westschweiz', 46.10, 5.92, 46.84, 7.40),
  F('jura', 'Jura und Mittelland', 46.82, 6.40, 47.58, 8.10),
  F('zentral', 'Zentralschweiz', 46.50, 7.90, 47.22, 9.44),
  F('ost', 'Ostschweiz', 46.98, 8.20, 47.82, 9.74),
  F('gr', 'Graubünden', 46.16, 8.96, 47.08, 10.52),
  F('ti', 'Tessin', 45.80, 8.20, 46.64, 9.46)
]);
export const START_REGION = 'be';
/** Das Raster der ganzen Schweiz: umfasst alle Fenster. */
export const SCHWEIZ = (() => {
  const y0 = Math.min(...REGIONEN.map(r => r.y0)), x0 = Math.min(...REGIONEN.map(r => r.x0));
  return Object.freeze({ id: 'ch', name: 'Ganze Schweiz', y0, x0, ny: Math.max(...REGIONEN.map(r => r.y0 + r.ny)) - y0, nx: Math.max(...REGIONEN.map(r => r.x0 + r.nx)) - x0 });
})();

const rund = v => Math.round(v * 1e6) / 1e6;
/** Fenster als Rasterkopf { la0, lo0, dla, dlo, ny, nx }. */
export const gitterVon = r => ({ la0: rund(GITTER.la0 + r.y0 * GITTER.dla), lo0: rund(GITTER.lo0 + r.x0 * GITTER.dlo), dla: GITTER.dla, dlo: GITTER.dlo, ny: r.ny, nx: r.nx });
export const regionById = id => REGIONEN.find(r => r.id === id) || null;

/** Abstand eines Orts zum nächsten Fensterrand als Anteil der halben Fensterbreite: 1 = Mitte, 0 = Rand, negativ = ausserhalb. */
export function lage(r, lat, lon) {
  const g = gitterVon(r), h = (g.ny - 1) * g.dla / 2, b = (g.nx - 1) * g.dlo / 2;
  return Math.min(1 - Math.abs(lat - g.la0 - h) / h, 1 - Math.abs(lon - g.lo0 - b) / b);
}
/** Region eines Orts. Das Berner Oberland behält seinen Bereich (nichts ändert sich für bestehende Startplätze), sonst gilt das Fenster, in dem der Ort am weitesten innen liegt. null ausserhalb. */
export function regionVon(lat, lon) {
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  if (lat >= 46.38 && lat <= 46.84 && lon >= 7.18 && lon <= 8.34) return START_REGION;
  let best = null, wert = 0;
  for (const r of REGIONEN) { const w = lage(r, lat, lon); if (w > wert) { best = r.id; wert = w; } }
  return best;
}
/** Für die App: Kennung, Name und Fenster aller Regionen. */
export const regionenListe = () => REGIONEN.map(r => ({ id: r.id, name: r.name, ...gitterVon(r) }));

/* ------------------------------------------------------------------ Dateien im Rasterformat zuschneiden */
/**
 * Ausschnitt einer Rasterdatei (u32 LE Kopflänge, JSON-Kopf, Ebenen nacheinander, Zeilen von Süden nach Norden).
 * ebenen: Byte je Zelle und Ebene, z. B. [2, 1, 1, 1] für das Geländeraster; pad: Kopf auf 2 Byte auffüllen.
 */
export function zuschneiden(buf, r, ebenen, pad = true) {
  const hl = buf.readUInt32LE(0), g = JSON.parse(buf.toString('utf8', 4, 4 + hl)), N = g.nx * g.ny;
  const x0 = r.x0 - Math.round((g.lo0 - GITTER.lo0) / g.dlo), y0 = r.y0 - Math.round((g.la0 - GITTER.la0) / g.dla);
  if (x0 < 0 || y0 < 0 || x0 + r.nx > g.nx || y0 + r.ny > g.ny) throw new Error(`Raster deckt die Region ${r.id} nicht ab`);
  const head = Buffer.from(JSON.stringify({ ...g, ...gitterVon(r), region: r.id }));
  const p = pad ? (4 + head.length) % 2 : 0, out = Buffer.alloc(4 + head.length + p + r.nx * r.ny * ebenen.reduce((a, b) => a + b, 0));
  out.writeUInt32LE(head.length, 0); head.copy(out, 4);
  let o = 4 + head.length + p, von = 4 + hl + (pad ? (4 + hl) % 2 : 0);
  for (const b of ebenen) {
    for (let y = 0; y < r.ny; y++, o += r.nx * b) { const a = von + ((y0 + y) * g.nx + x0) * b; buf.copy(out, o, a, a + r.nx * b); }
    von += N * b;
  }
  return out;
}

/* ------------------------------------------------------------------ Grobes Windraster der ganzen Schweiz */
/** Teil des Windrasters für ein Fenster: { x0, y0, nx, ny } in einem Raster g, das das Fenster ganz umschliesst (soweit vorhanden). */
export function windAusschnitt(g, r) {
  const f = gitterVon(r), x0 = Math.max(0, Math.floor((f.lo0 - g.lo0) / g.dlo + 1e-6)), y0 = Math.max(0, Math.floor((f.la0 - g.la0) / g.dla + 1e-6));
  const x1 = Math.min(g.nx - 1, Math.ceil((f.lo0 + (f.nx - 1) * f.dlo - g.lo0) / g.dlo - 1e-6)), y1 = Math.min(g.ny - 1, Math.ceil((f.la0 + (f.ny - 1) * f.dla - g.la0) / g.dla - 1e-6));
  return { x0, y0, nx: x1 - x0 + 1, ny: y1 - y0 + 1 };
}

/* Hauptkamm der Berner Alpen (Lon, Lat): Das Fenster 'be' reicht bis ins Goms, südlich des Kamms liegt aber das Wallis. */
const KAMM = [[7.0, 46.24], [7.19, 46.305], [7.36, 46.36], [7.53, 46.4], [7.69, 46.425], [7.77, 46.49], [7.88, 46.48], [7.96, 46.537], [8.126, 46.537], [8.33, 46.56], [8.42, 46.573]];
/** Region, zu der ein Platz gehört (Name, später auch die Wetterregeln). Das Kartenfenster dazu liefert regionVon. */
export function platzRegion(lat, lon) {
  const r = regionVon(lat, lon), i = KAMM.findIndex(([lo]) => lon < lo);
  if (i < 1 || (r !== 'be' && lon < 8.3)) return r;
  const [a, b] = [KAMM[i - 1], KAMM[i]], kamm = a[1] + (b[1] - a[1]) * (lon - a[0]) / (b[0] - a[0]);
  return lat < kamm && (r === 'be' || lat > 46.38) ? 'vs' : r;
}
