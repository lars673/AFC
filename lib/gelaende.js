// Geländewerte eines Startplatzes: Hangneigung, Exposition, Relief und Horizont (Bergschatten). Rein: die Höhe kommt als
// Funktion elevation(lat, lon) herein. Genutzt von tools/build-terrain.js (die 43 Plätze mit Score) und vom Server für
// die Startplätze des SHV.
const R_EARTH = 6371000, HORIZON_STEP = 15, HORIZON_MAX = 20000;   // Grad zwischen den Richtungen; so weit (m) wird nach Bergschatten gesucht

/** Punkt in Entfernung dist (m) und Richtung az (Grad). */
function offset(lat, lon, dist, az) {
  const r = az * Math.PI / 180;
  return [lat + (dist * Math.cos(r)) / 111320, lon + (dist * Math.sin(r)) / (111320 * Math.cos(lat * Math.PI / 180))];
}
async function slopeAspect(elevation, lat, lon, d = 30) {
  // Horn-Verfahren auf einem 3x3-Gitter mit Abstand d
  const g = {};
  for (const [k, dn, de] of [['a', 1, -1], ['b', 1, 0], ['c', 1, 1], ['d', 0, -1], ['f', 0, 1], ['g', -1, -1], ['h', -1, 0], ['i', -1, 1]]) {
    g[k] = await elevation(lat + (dn * d) / 111320, lon + (de * d) / (111320 * Math.cos(lat * Math.PI / 180)));
  }
  const dzdx = ((g.c + 2 * g.f + g.i) - (g.a + 2 * g.d + g.g)) / (8 * d); // nach Osten
  const dzdy = ((g.a + 2 * g.b + g.c) - (g.g + 2 * g.h + g.i)) / (8 * d); // nach Norden
  const slopeDeg = Math.atan(Math.hypot(dzdx, dzdy)) * 180 / Math.PI;
  const aspect = (Math.atan2(-dzdx, -dzdy) * 180 / Math.PI + 360) % 360; // Richtung, in die der Hang abfällt
  return { slopeDeg: Math.round(slopeDeg * 10) / 10, terrainAspect: Math.round(aspect) };
}
async function relief(elevation, lat, lon, radius) {
  let lo = Infinity, hi = -Infinity;
  for (let dy = -radius; dy <= radius; dy += 25) for (let dx = -radius; dx <= radius; dx += 25) {
    if (dx * dx + dy * dy > radius * radius) continue;
    const h = await elevation(lat + dy / 111320, lon + dx / (111320 * Math.cos(lat * Math.PI / 180)));
    lo = Math.min(lo, h); hi = Math.max(hi, h);
  }
  return Math.round(hi - lo);
}
async function horizon(elevation, lat, lon, eye) {
  const out = {};
  for (let az = 0; az < 360; az += HORIZON_STEP) {
    let best = -90;
    for (let d = 60; d <= HORIZON_MAX; d *= 1.06) {
      const [la, lo] = offset(lat, lon, d, az);
      const h = (await elevation(la, lo)) - (d * d) / (2 * R_EARTH) * 0.87; // Erdkrümmung mit Refraktion
      best = Math.max(best, Math.atan2(h - eye, d) * 180 / Math.PI);
    }
    out[az] = Math.round(Math.max(0, best) * 10) / 10;
  }
  return out;
}
/** Alle Geländewerte eines Platzes, wie `terrain` in lib/sites.json. alt: Platzhöhe, sonst gilt das Höhenmodell. */
export async function gelaendeVon(elevation, { lat, lon, alt = null }) {
  const dem = await elevation(lat, lon), eye = (Number.isFinite(alt) ? alt : dem) + 2;
  return {
    ...(await slopeAspect(elevation, lat, lon)),
    relief250m: await relief(elevation, lat, lon, 250), relief500m: await relief(elevation, lat, lon, 500),
    horizonAngles: await horizon(elevation, lat, lon, eye), demAlt: Math.round(dem)
  };
}
