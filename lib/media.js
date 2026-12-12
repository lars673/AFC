// Webcam-Bilder über den eigenen Server (nur Testphase; in der bezahlten Version nur Links) und ein kleiner Zwischenspeicher.
// Der Server holt die Bilder und gibt sie an die App weiter: so bleibt die App auf der eigenen Adresse.
// Das Regenradar (MeteoSchweiz) steht in lib/radar.js.
import net from 'node:net';

const PRIVATE = [/^10\./, /^127\./, /^169\.254\./, /^172\.(1[6-9]|2\d|3[01])\./, /^192\.168\./, /^0\./, /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./, /^::1$/, /^f[cd]/i, /^fe80/i];
/** Webcam-Adresse: nur https, keine Zugangsdaten, kein Port, kein lokales Netz. */
export function camUrlOk(v) {
  let u; try { u = new URL(String(v || '')); } catch { return null; }
  if (u.protocol !== 'https:' || u.username || u.password || (u.port && u.port !== '443') || u.href.length > 400) return null;
  const h = u.hostname.replace(/^\[|\]$/g, '');
  if (/^localhost$|\.local$|\.internal$|\.ts\.net$/i.test(h) || !h.includes('.') && !net.isIP(h)) return null;
  if (net.isIP(h) && PRIVATE.some(r => r.test(h))) return null;
  return u.href;
}

/**
 * Ausrichtung einer Webcam in der 3D-Welt: Standort (lat, lon), Höhe der Kamera (m ü. M.), Blickrichtung az (Kompass), Neigung tilt,
 * waagrechter Bildwinkel fov und Drehung roll (Grad). Gleiche Grenzen wie welt-cams.js (cleanGeo). Ergebnis gerundet oder null.
 */
export function camGeoOk(g) {
  if (!g || typeof g !== 'object') return null;
  const n = (v, a, b, d) => (v !== null && v !== '' && Number.isFinite(+v) && +v >= a && +v <= b ? Math.round(+v * 10 ** d) / 10 ** d : null);
  const o = { lat: n(g.lat, 45.6, 48, 6), lon: n(g.lon, 5.8, 10.7, 6), h: n(g.h, 0, 5000, 1), az: n(Number.isFinite(+g.az) ? ((+g.az % 360) + 360) % 360 : NaN, 0, 360, 2), tilt: n(g.tilt, -60, 45, 2), fov: n(g.fov, 5, 180, 2), roll: n(g.roll ?? 0, -25, 25, 2) };
  return Object.values(o).every(v => v != null) ? o : null;
}

/** Kleiner Zwischenspeicher mit Ablaufzeit und Höchstzahl. */
export function makeCache(max = 200) {
  const m = new Map();
  return {
    get(k) { const v = m.get(k); if (!v) return null; if (v.until < Date.now()) { m.delete(k); return null; } return v.val; },
    set(k, val, ms) { m.delete(k); m.set(k, { val, until: Date.now() + ms }); while (m.size > max) m.delete(m.keys().next().value); }
  };
}
