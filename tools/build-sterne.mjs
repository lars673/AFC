// Baut vendor/sterne/sterne.json, den Sternkatalog für den Nachthimmel in 3D (view3d.js).
// Quelle: data/stars.8.json aus dem npm-Paket d3-celestial (Olaf Frohn, BSD-3-Clause; Sterne aus XHIP / Hipparcos, ESA).
//   node tools/build-sterne.mjs <pfad/zu/stars.8.json> [grenzgrösse, Standard 6.5]
// Ergebnis: alle Sterne bis Grösse 6.5 (dunkler Bergnachthimmel), die man von der Schweiz aus je sehen kann (Deklination ab −44°), nach Helligkeit
// sortiert, als flache Zahlenliste [RA·100, Dek·100, mag·100, B−V·100, …] (Grad, Epoche J2000).
import { readFileSync, writeFileSync } from 'node:fs';

const src = process.argv[2], MAX = Number(process.argv[3] || 6.5);
if (!src) { console.error('Pfad zu stars.8.json fehlt'); process.exit(1); }
const f = JSON.parse(readFileSync(src, 'utf8')).features;
const rows = [];
for (const x of f) {
  const [lon, dec] = x.geometry.coordinates, mag = Number(x.properties.mag), bv = Number(x.properties.bv);
  if (!Number.isFinite(lon) || !Number.isFinite(dec) || !Number.isFinite(mag) || mag > MAX || dec < -44) continue;
  const ra = (lon + 360) % 360;                                     // GeoJSON: −180…180 → 0…360 Grad
  rows.push([Math.round(ra * 100) % 36000, Math.round(dec * 100), Math.round(mag * 100), Number.isFinite(bv) ? Math.round(bv * 100) : 60]);
}
rows.sort((a, b) => a[2] - b[2]);
const out = { quelle: 'd3-celestial 0.7.35 (Olaf Frohn, BSD-3-Clause), Sterne aus XHIP (Anderson & Francis 2012) nach Hipparcos (ESA)', epoche: 'J2000',
  felder: ['RA in Grad ·100', 'Deklination in Grad ·100', 'Helligkeit (mag) ·100', 'Farbindex B−V ·100'], n: rows.length, s: rows.flat() };
writeFileSync(new URL('../vendor/sterne/sterne.json', import.meta.url), JSON.stringify(out));
console.log(rows.length, 'Sterne geschrieben');
