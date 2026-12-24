// Ortsmerkmale für die Wetter-KI (lib/ki.js) aus dem Geländeraster der ganzen Schweiz (lib/terrain-grid.bin, rund 250 m).
// Dieselbe Rechnung für Messstationen (beim Lernen) und Startplätze (im Betrieb), damit beide gleich beschrieben sind.
//   ueberTal  Höhe über dem tiefsten Punkt im Umkreis von 5 km (Tal: klein, Gipfel: gross)
//   tpi       Höhe über dem Mittel im Umkreis von 2 km (Kuppe: positiv, Mulde: negativ)
//   schutz    je Windrichtung (8 Sektoren, woher der Wind kommt) der höchste Geländewinkel bis 10 km in dieser Richtung
//   hang      Neigung (Grad) und Richtung, in die der Hang abfällt (Grad), über 500 m gemittelt
import { elevAt } from './pano.js';
import { isNum } from './util.js';

const M_LAT = 111320;
const versatz = (lat, lon, dist, az) => {
  const r = az * Math.PI / 180;
  return [lat + dist * Math.cos(r) / M_LAT, lon + dist * Math.sin(r) / (M_LAT * Math.cos(lat * Math.PI / 180))];
};

export function ortsMerkmale(g, { lat, lon, alt }) {
  const h0 = elevAt(g, lat, lon);
  if (!isNum(h0)) return null;
  const a = isNum(alt) ? alt : h0;
  let min = Infinity, sum = 0, n = 0;
  for (let dy = -5000; dy <= 5000; dy += 250) for (let dx = -5000; dx <= 5000; dx += 250) {
    const r2 = dx * dx + dy * dy;
    if (r2 > 25e6) continue;
    const h = elevAt(g, lat + dy / M_LAT, lon + dx / (M_LAT * Math.cos(lat * Math.PI / 180)));
    if (!isNum(h)) continue;
    min = Math.min(min, h);
    if (r2 <= 4e6) { sum += h; n++; }
  }
  const schutz = [];
  for (let k = 0; k < 8; k++) {
    let best = -90;
    for (let d = 500; d <= 10000; d += 250) {
      const [la, lo] = versatz(lat, lon, d, k * 45), h = elevAt(g, la, lo);
      if (isNum(h)) best = Math.max(best, Math.atan2(h - a, d) * 180 / Math.PI);
    }
    schutz.push(Math.round(best * 10) / 10);
  }
  const at = az => { const [la, lo] = versatz(lat, lon, 500, az); return elevAt(g, la, lo); };
  const n_ = at(0), o = at(90), s = at(180), w = at(270);
  let hang = null;
  if ([n_, o, s, w].every(isNum)) {
    const dzdx = (o - w) / 1000, dzdy = (n_ - s) / 1000;
    hang = { neigung: Math.round(Math.atan(Math.hypot(dzdx, dzdy)) * 180 / Math.PI * 10) / 10, richtung: Math.round((Math.atan2(-dzdx, -dzdy) * 180 / Math.PI + 360) % 360) };
  }
  return { alt: Math.round(a), gelaende: Math.round(h0), ueberTal: Math.round(a - min), tpi: n ? Math.round(a - sum / n) : null, schutz, hang };
}
