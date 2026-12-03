// Zweiter Faktor mit einer Authenticator-App (RFC 6238, 30 Sekunden, 6 Ziffern, SHA-1 wie alle gängigen Apps)
// plus Notfall-Codes. Ohne Fremdbibliothek, nur node:crypto. Läuft nur im Server.
import crypto from 'node:crypto';

const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export function base32Encode(buf) {
  let bits = 0, val = 0, out = '';
  for (const b of buf) {
    val = (val << 8) | b; bits += 8;
    while (bits >= 5) { out += B32[(val >>> (bits - 5)) & 31]; bits -= 5; }
  }
  if (bits > 0) out += B32[(val << (5 - bits)) & 31];
  return out;
}
export function base32Decode(s) {
  const clean = String(s || '').toUpperCase().replace(/[\s=-]/g, '');
  let bits = 0, val = 0;
  const out = [];
  for (const c of clean) {
    const i = B32.indexOf(c);
    if (i < 0) throw new Error('ungültiges Zeichen');
    val = (val << 5) | i; bits += 5;
    if (bits >= 8) { out.push((val >>> (bits - 8)) & 255); bits -= 8; }
  }
  return Buffer.from(out);
}

/** Neues Geheimnis (20 Byte = 160 Bit, wie von RFC 4226 empfohlen) in Base32. */
export const newSecret = () => base32Encode(crypto.randomBytes(20));

/** Code für einen Zeitschritt. */
export function hotp(secret, counter) {
  const key = base32Decode(secret), msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(counter));
  const h = crypto.createHmac('sha1', key).update(msg).digest();
  const o = h[h.length - 1] & 15;
  const n = ((h[o] & 127) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3];
  return String(n % 1e6).padStart(6, '0');
}
export const stepOf = (ms = Date.now()) => Math.floor(ms / 30000);
export const totp = (secret, ms = Date.now()) => hotp(secret, stepOf(ms));

/**
 * Prüft einen Code mit ±1 Schritt Toleranz (Uhr am Handy etwas daneben).
 * lastStep: zuletzt angenommener Schritt; derselbe oder ein älterer Code zählt nicht nochmals (kein Wiederverwenden).
 * Gibt den angenommenen Schritt zurück, sonst null.
 */
export function verifyTotp(secret, code, { ms = Date.now(), lastStep = -1 } = {}) {
  const c = String(code ?? '').replace(/\s/g, '');
  if (!/^\d{6}$/.test(c) || !secret) return null;
  const now = stepOf(ms);
  for (const s of [now, now - 1, now + 1]) {
    if (s <= lastStep) continue;
    const want = Buffer.from(hotp(secret, s)), got = Buffer.from(c);
    if (crypto.timingSafeEqual(want, got)) return s;
  }
  return null;
}

/** Link für die Authenticator-App (QR-Code oder direkt antippen auf dem Handy). */
export function otpauthUrl(secret, account, issuer = 'AFC') {
  const label = encodeURIComponent(`${issuer}:${account}`);
  return `otpauth://totp/${label}?secret=${secret}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=30`;
}

/* ---------------------------------------------------------------- Notfall-Codes */
// 10 Codes wie «k7m2-p9xq», einmal verwendbar; gespeichert werden nur Hashes
const ABC = 'abcdefghjkmnpqrstuvwxyz23456789';
export function newRecoveryCodes(n = 10) {
  return Array.from({ length: n }, () => {
    const b = crypto.randomBytes(8);
    const s = [...b].map(x => ABC[x % ABC.length]).join('');
    return `${s.slice(0, 4)}-${s.slice(4)}`;
  });
}
export const normRecovery = c => String(c ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
export const hashRecovery = c => crypto.createHash('sha256').update('afc-recovery:' + normRecovery(c)).digest('base64url');
/** Gibt die verbleibenden Hashes zurück, wenn der Code passt, sonst null. */
export function useRecovery(hashes, code) {
  const list = Array.isArray(hashes) ? hashes : [];
  if (normRecovery(code).length !== 8) return null;
  const h = hashRecovery(code);
  const i = list.indexOf(h);
  return i < 0 ? null : list.filter((_, j) => j !== i);
}

/* ---------------------------------------------------------------- Geheimnis verschlüsselt speichern */
// AES-256-GCM; so steht das Authenticator-Geheimnis nie lesbar in der Datenbank oder einer DB-Sicherung.
export function seal(plain, key) {
  const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', key, iv);
  const enc = Buffer.concat([c.update(String(plain), 'utf8'), c.final()]);
  return `v1.${iv.toString('base64url')}.${enc.toString('base64url')}.${c.getAuthTag().toString('base64url')}`;
}
export function unseal(box, key) {
  const [v, iv, enc, tag] = String(box || '').split('.');
  if (v !== 'v1' || !iv || !enc || !tag) return null;
  try {
    const d = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64url'));
    d.setAuthTag(Buffer.from(tag, 'base64url'));
    return Buffer.concat([d.update(Buffer.from(enc, 'base64url')), d.final()]).toString('utf8');
  } catch { return null; }
}
/** Schlüssel aus AFC_SECRET_KEY (base64, 32 Byte) oder aus einer Datei, die beim ersten Start entsteht. */
export function loadKey(envValue, file, fsMod) {
  if (envValue) {
    const k = Buffer.from(envValue, 'base64');
    if (k.length !== 32) throw new Error('AFC_SECRET_KEY muss 32 Byte (base64) lang sein');
    return k;
  }
  try { const k = Buffer.from(fsMod.readFileSync(file, 'utf8').trim(), 'base64'); if (k.length === 32) return k; } catch {}
  const k = crypto.randomBytes(32);
  fsMod.writeFileSync(file, k.toString('base64') + '\n', { mode: 0o600 });
  return k;
}
