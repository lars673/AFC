// Verschlüsselte Sicherungen: der Server kennt nur den öffentlichen Schlüssel (AFC_BACKUP_PUBKEY),
// öffnen kann sie nur, wer den privaten Schlüssel hat (Lars, im Passwort-Manager). So liegt in iCloud
// oder bei einem Speicher-Anbieter nie etwas Lesbares.
// Format: «AFCENC1\n» | 2 Byte Länge | RSA-OAEP-SHA256(AES-Schlüssel) | 12 Byte IV | AES-256-GCM-Daten | 16 Byte Prüfwert
import crypto from 'node:crypto';
import fs from 'node:fs';
import { pipeline } from 'node:stream/promises';

const MAGIC = Buffer.from('AFCENC1\n');

export function publicKeyOk(pem) {
  try { const k = crypto.createPublicKey(pem); return k.asymmetricKeyType === 'rsa' && k.asymmetricKeyDetails.modulusLength >= 3072; } catch { return false; }
}
export function newKeyPair() {
  return crypto.generateKeyPairSync('rsa', { modulusLength: 4096, publicKeyEncoding: { type: 'spki', format: 'pem' }, privateKeyEncoding: { type: 'pkcs8', format: 'pem' } });
}

export async function encryptFile(inFile, outFile, publicPem) {
  const key = crypto.randomBytes(32), iv = crypto.randomBytes(12);
  const wrapped = crypto.publicEncrypt({ key: publicPem, padding: crypto.constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' }, key);
  const head = Buffer.alloc(2); head.writeUInt16BE(wrapped.length);
  const out = fs.createWriteStream(outFile, { mode: 0o600 });
  out.write(Buffer.concat([MAGIC, head, wrapped, iv]));
  const c = crypto.createCipheriv('aes-256-gcm', key, iv);
  await pipeline(fs.createReadStream(inFile), c, out, { end: false });
  await new Promise((res, rej) => out.end(c.getAuthTag(), e => (e ? rej(e) : res())));
}

export async function decryptFile(inFile, outFile, privatePem) {
  const fd = await fs.promises.open(inFile, 'r');
  try {
    const size = (await fd.stat()).size;
    const pre = Buffer.alloc(MAGIC.length + 2);
    await fd.read(pre, 0, pre.length, 0);
    if (!pre.subarray(0, MAGIC.length).equals(MAGIC)) throw new Error('keine verschlüsselte AFC-Sicherung');
    const wl = pre.readUInt16BE(MAGIC.length), start = pre.length + wl + 12;
    const wrapped = Buffer.alloc(wl), iv = Buffer.alloc(12), tag = Buffer.alloc(16);
    await fd.read(wrapped, 0, wl, pre.length);
    await fd.read(iv, 0, 12, pre.length + wl);
    await fd.read(tag, 0, 16, size - 16);
    const key = crypto.privateDecrypt({ key: privatePem, padding: crypto.constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' }, wrapped);
    const d = crypto.createDecipheriv('aes-256-gcm', key, iv); d.setAuthTag(tag);
    const tmp = outFile + '.teil';
    try {
      await pipeline(fs.createReadStream(inFile, { start, end: size - 17 }), d, fs.createWriteStream(tmp, { mode: 0o600 }));
      await fs.promises.rename(tmp, outFile);
    } catch (e) { await fs.promises.rm(tmp, { force: true }); throw e.message?.includes('authenticate') ? new Error('Schlüssel passt nicht oder Datei beschädigt') : e; }
  } finally { await fd.close(); }
}
