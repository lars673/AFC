// Kacheln der 3D-Welt ablegen: nur mit gültiger Unterschrift, nur unter welt/v1-<blatt>/.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { ablage } from '../lib/weltablage.js';
import { s3Presign } from '../lib/welt.js';

const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
const pub = publicKey.export({ format: 'der', type: 'spki' }).toString('base64'), now = Date.UTC(2026, 11, 22, 16);
const bucket = { head: async k => (k.endsWith('basis.afcp') ? 100 : null), presignPut: (k, size) => `put:${k}:${size}` };
const frage = (d, o = {}) => { const body = Buffer.from(JSON.stringify({ t: now, blatt: 'vs', pakete: [], ...d })); return ablage({ body, sig: crypto.sign(null, body, privateKey).toString('base64'), bucket, pub, now, ...o }); };

test('Ablage: Adressen nur für neue Pakete der Region', async () => {
  const r = await frage({ pakete: [{ name: 'basis.afcp', size: 100 }, { name: 'c3_12.afcp', size: 5 }] });
  assert.deepEqual(r.json.pakete, [{ name: 'basis.afcp', da: true }, { name: 'c3_12.afcp', url: 'put:welt/v1-vs/c3_12.afcp:5' }]);
});
test('Ablage: ohne gültige Unterschrift, zu alt oder ausserhalb des Ordners gibt es nichts', async () => {
  assert.equal((await frage({}, { sig: 'AAAA' })).status, 403);
  assert.equal((await frage({}, { sig: undefined })).status, 403);
  assert.equal((await frage({}, { pub: undefined })).status, 403, 'fremder Schlüssel');
  assert.equal((await frage({ t: now - 6 * 60000 })).status, 400);
  assert.equal((await frage({ blatt: 'be' })).status, 400, 'das Berner Oberland bleibt unberührt');
  for (const name of ['../x.afcp', 'fertig', 'c1_1.afcp/../../x', 'a.html']) assert.equal((await frage({ pakete: [{ name, size: 5 }] })).status, 400, name);
  assert.equal((await frage({ pakete: [{ name: 'c1_1.afcp', size: 3e8 }] })).status, 400);
  assert.equal((await frage({ blatt: 'wind', pakete: [{ name: '4626_0691.wn', size: 5 }] })).json.pakete[0].url, 'put:wind/v1/4626_0691.wn:5');
  assert.equal((await frage({ blatt: 'wind', pakete: [{ name: 'c1_1.afcp', size: 5 }] })).status, 400);
  assert.equal((await frage({}, { bucket: null })).status, 503);
});
test('Einmal-Adresse: Grösse und Datei sind mit unterschrieben', () => {
  const o = { url: 'https://b.t3.storageapi.dev/welt/v1-vs/c1_1.afcp', region: 'auto', key: 'K', secret: 'S', size: 5, now: new Date(now) };
  const u = new URL(s3Presign(o)), sig = x => new URL(s3Presign({ ...o, ...x })).searchParams.get('X-Amz-Signature');
  assert.equal(u.searchParams.get('X-Amz-Credential'), 'K/20261222/auto/s3/aws4_request');
  assert.equal(u.searchParams.get('X-Amz-Signature'), '74dc91d9946bfc808529d645bf8bf02eee9fb1e63b3f0fd73343784b3f5aeeed', 'gleich wie botocore (AWS)');
  assert.notEqual(sig({}), sig({ size: 6 }));
  assert.notEqual(sig({}), sig({ url: o.url.replace('c1_1', 'c1_2') }));
});
