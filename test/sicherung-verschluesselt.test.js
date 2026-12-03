import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startMock } from './mock-upstream.js';
import { newKeyPair, encryptFile, decryptFile, publicKeyOk } from '../lib/backupcrypt.js';

test('Sicherung verschlüsseln: nur mit dem privaten Schlüssel lesbar', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'afc-enc-'));
  const { publicKey, privateKey } = newKeyPair(), other = newKeyPair();
  assert.equal(publicKeyOk(publicKey), true); assert.equal(publicKeyOk('kaputt'), false);
  const data = Buffer.concat([Buffer.from('SQLite format 3\0Pilot Lars Notfallkontakt 079'), Buffer.alloc(300000, 7)]);
  fs.writeFileSync(path.join(dir, 'a.tgz'), data);
  await encryptFile(path.join(dir, 'a.tgz'), path.join(dir, 'a.afcenc'), publicKey);
  const enc = fs.readFileSync(path.join(dir, 'a.afcenc'));
  assert.ok(!enc.includes(Buffer.from('Notfallkontakt')));
  await decryptFile(path.join(dir, 'a.afcenc'), path.join(dir, 'b.tgz'), privateKey);
  assert.deepEqual(fs.readFileSync(path.join(dir, 'b.tgz')), data);
  await assert.rejects(decryptFile(path.join(dir, 'a.afcenc'), path.join(dir, 'c.tgz'), other.privateKey));
  enc[enc.length - 100] ^= 1; fs.writeFileSync(path.join(dir, 'd.afcenc'), enc);
  await assert.rejects(decryptFile(path.join(dir, 'd.afcenc'), path.join(dir, 'd.tgz'), privateKey));
  assert.equal(fs.existsSync(path.join(dir, 'd.tgz')), false);
});

test('Mac-Sicherung vom Server: verschlüsselt verpackt, mit Werkzeug wieder offen, Prüfung der Kopie', async () => {
  const mock = await startMock('good');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'afc-encs-'));
  const { publicKey, privateKey } = newKeyPair();
  fs.writeFileSync(path.join(dir, 'priv.txt'), privateKey);
  const port = 18822, base = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, ['server.js'], { cwd: path.resolve(import.meta.dirname, '..'), env: { ...process.env, PORT: String(port), AFC_DATA_DIR: path.join(dir, 'd'), AFC_OPENMETEO_URL: mock.url, AFC_SMN_URL: mock.url, AFC_STATION_META_URL: mock.url + '/meta_stations.csv', AFC_UPDATE_CHECK: '0', AFC_AIRSPACE_URL: mock.url, AFC_OBSTACLE_URL: mock.url + '/ch.bazl.luftfahrthindernis/luftfahrthindernis/luftfahrthindernis_4326.kmz', AFC_BACKUP_DIR: '', XPC_SERVICE_NAME: '', AFC_AUTOSTART: '', AFC_ADMIN_2FA: '0', AFC_BACKUP_PUBKEY: publicKey.replace(/\n/g, '\\n') }, stdio: 'ignore' });
  const H = { 'X-AFC-Client': 'testgeraet-12345', 'Content-Type': 'application/json' };
  try {
    for (let i = 0; i < 80; i++) { try { if ((await fetch(base + '/api/plan')).status === 200) break; } catch {} await new Promise(r => setTimeout(r, 250)); }
    const r = await fetch(base + '/api/auth/setup', { method: 'POST', headers: H, body: JSON.stringify({ name: 'Lars', email: 'lars@test.ch', password: 'Niesen-Soaring' }) });
    const cookie = r.headers.get('set-cookie').split(';')[0];
    const k = await (await fetch(base + '/api/admin/backup/key', { method: 'POST', headers: { ...H, Cookie: cookie } })).json();
    const s = await fetch(base + '/api/sicherung', { headers: { 'X-AFC-Sicherung': k.key } });
    assert.equal(s.status, 200);
    const buf = Buffer.from(await s.arrayBuffer());
    assert.equal(buf.subarray(0, 2).toString('hex'), '1f8b');   // das Mac-Werkzeug prüft genau das
    const f = path.join(dir, 'afc-sicherung-test.tgz'); fs.writeFileSync(f, buf);
    const list = execFileSync('tar', ['-tzf', f]).toString();
    assert.match(list, /afc-sicherung\.afcenc/); assert.doesNotMatch(list, /afc\.sqlite/);
    execFileSync(process.execPath, ['tools/sicherung-oeffnen.js', f, path.join(dir, 'priv.txt')], { cwd: path.resolve(import.meta.dirname, '..') });
    const open = path.join(dir, 'afc-sicherung-test-offen.tgz');
    assert.match(execFileSync('tar', ['-tzf', open]).toString(), /data\/afc\.sqlite/);
    const st = await (await fetch(base + '/api/admin/backup/status', { headers: { ...H, Cookie: cookie } })).json();
    assert.equal(st.encrypted, true); assert.equal(st.check.ok, true); assert.equal(st.check.users, 1);
  } finally { child.kill(); await mock.close(); }
});
