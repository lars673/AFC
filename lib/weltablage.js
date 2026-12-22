// Kacheln der echten 3D-Welt in den Speicher (Railway Bucket) legen, ohne dass Zugangsschlüssel den Server verlassen:
// Die Werkstatt (tools/welt/ablegen.mjs) schickt eine unterschriebene Liste von Paketen, der Server antwortet mit
// Einmal-Adressen zum Hochladen (S3 «presigned PUT», 1 Stunde gültig). Er prüft die Unterschrift mit dem öffentlichen
// Schlüssel hier; geschrieben werden kann nur unter welt/v1-<blatt>/, nie im Berner Oberland und nie anderswo.
import crypto from 'node:crypto';
import { VER } from './welt.js';

export const ABLAGE_SCHLUESSEL = 'MCowBQYDK2VwAyEAO8uLJJmrj3/eGLShdy1uxfZVkpw7IOf6NQy9zOYykX4=';
const REGIONEN = new Set(['beo', 'vs', 'west', 'jura', 'zentral', 'ost', 'gr', 'ti']);
const NAME = /^(basis|c\d{1,2}_\d{1,2})\.afcp$|^(linien|namen)\.v$/, WIND = /^\d{4}_\d{4}\.wn$|^liste\.json$/;   // blatt «wind»: Geländewind (lib/wnkacheln.js)
const MAX = 200 * 1024 * 1024, ALT = 5 * 60000;

export function unterschriftOk(body, sig, pub = ABLAGE_SCHLUESSEL) {
  try { return crypto.verify(null, body, crypto.createPublicKey({ key: Buffer.from(pub, 'base64'), format: 'der', type: 'spki' }), Buffer.from(String(sig || ''), 'base64')); } catch { return false; }
}
/** Anfrage beantworten. body: Buffer { t, blatt, pakete: [{ name, size }] }. Ergebnis { status, json }. */
export async function ablage({ body, sig, bucket, pub, now = Date.now() }) {
  if (!unterschriftOk(body, sig, pub)) return { status: 403, json: { error: 'Unterschrift ungültig' } };
  if (!bucket) return { status: 503, json: { error: 'Kein Speicher eingerichtet' } };
  let d; try { d = JSON.parse(body.toString()); } catch { d = null; }
  if (!d || !Number.isFinite(d.t) || Math.abs(now - d.t) > ALT) return { status: 400, json: { error: 'Anfrage zu alt' } };
  if (!(REGIONEN.has(d.blatt) || d.blatt === 'wind') || !Array.isArray(d.pakete) || d.pakete.length > 50) return { status: 400, json: { error: 'Angaben ungültig' } };
  if (!d.pakete.every(p => (d.blatt === 'wind' ? WIND : NAME).test(p?.name) && Number.isInteger(p.size) && p.size > 0 && p.size <= MAX)) return { status: 400, json: { error: 'Paket ungültig' } };
  const pakete = await Promise.all(d.pakete.map(async ({ name, size }) => {
    const k = d.blatt === 'wind' ? `wind/v1/${name}` : `welt/${VER}-${d.blatt}/${name}`;
    return (await bucket.head(k)) === size ? { name, da: true } : { name, url: bucket.presignPut(k, size, new Date(now)) };
  }));
  return { status: 200, json: { pakete } };
}
