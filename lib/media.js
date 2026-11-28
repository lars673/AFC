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

/** Kleiner Zwischenspeicher mit Ablaufzeit und Höchstzahl. */
export function makeCache(max = 200) {
  const m = new Map();
  return {
    get(k) { const v = m.get(k); if (!v) return null; if (v.until < Date.now()) { m.delete(k); return null; } return v.val; },
    set(k, val, ms) { m.delete(k); m.set(k, { val, until: Date.now() + ms }); while (m.size > max) m.delete(m.keys().next().value); }
  };
}
