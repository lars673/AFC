import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createSplats, serveSplat } from '../lib/splats.js';

const fakeRes = () => { const r = { status: 0, headers: {}, body: null, writeHead(s, h) { r.status = s; r.headers = h || {}; }, end(b) { r.body = b; } }; return r; };

test('Splats: Ordner zuerst, dann Daten-Repo; fremde Namen abgewiesen; Fehlen wird gemerkt', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'afc-spl-'));
  fs.writeFileSync(path.join(dir, 'index.json'), '{"sites":{"first":true}}');
  let calls = 0;
  const remote = { async get(n) { calls++; return n === 'first.spz' ? Buffer.from('SPZ') : null; } };
  const SP = createSplats({ dir, remote });
  assert.equal(String(await SP.get('index.json')), '{"sites":{"first":true}}');
  assert.equal(calls, 0, 'aus dem Ordner, ohne Netz');
  assert.equal(String(await SP.get('first.spz')), 'SPZ');
  await SP.get('first.spz'); assert.equal(calls, 1, 'gemerkt');
  assert.equal(await SP.get('../geheim.key'), null);
  assert.equal(await SP.get('x.exe'), null);
  assert.equal(await SP.get('fehlt.json'), null); await SP.get('fehlt.json');
  assert.equal(calls, 2, 'Fehlen gemerkt');
  let res = fakeRes();
  assert.equal(await serveSplat(SP, { method: 'GET' }, res, '/splats/first.spz'), true);
  assert.equal(res.status, 200); assert.equal(res.headers['Content-Type'], 'application/octet-stream');
  res = fakeRes(); await serveSplat(SP, { method: 'GET' }, res, '/splats/..%2Fx.json'); assert.equal(res.status, 404);
  assert.equal(await serveSplat(SP, { method: 'GET' }, fakeRes(), '/welt/v1/a.v'), false);
});
