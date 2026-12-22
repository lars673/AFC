#!/usr/bin/env node
// Fertige Pakete (packen.py) in den Speicher der App legen, siehe lib/weltablage.js.
// Aufruf: node tools/welt/ablegen.mjs <blatt> <ordner> <schluessel.pem> [adresse]
// Schon abgelegte Pakete gleicher Grösse werden übersprungen; abgebrochene Läufe einfach nochmals starten.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const lauf = promisify(execFile);
const [, , blatt, dir, pem, host = 'https://afc-production-444da80d.up.railway.app'] = process.argv;
const key = crypto.createPrivateKey(fs.readFileSync(pem));
const L = fs.readdirSync(dir).filter(f => (blatt === 'wind' ? /\.wn$|^liste\.json$/ : /\.(afcp|v)$/).test(f)).map(name => ({ name, size: fs.statSync(path.join(dir, name)).size }));
const curl = async a => (await lauf('curl', ['-sS', '--fail-with-body', '--retry', '4', ...a], { maxBuffer: 1e7 })).stdout;
let neu = 0, da = 0; const t0 = Date.now();
for (let i = 0; i < L.length; i += 24) {
  const body = JSON.stringify({ t: Date.now(), blatt, pakete: L.slice(i, i + 24) }), sig = crypto.sign(null, Buffer.from(body), key).toString('base64');
  const { pakete } = JSON.parse(await curl(['-X', 'POST', '-H', 'Content-Type: application/json', '-H', 'X-AFC-Sig: ' + sig, '--data-binary', body, host + '/api/welt/ablage']));
  const q = [...pakete];
  await Promise.all(Array.from({ length: 6 }, async () => {
    for (let p; (p = q.shift());) {
      if (p.da) { da++; continue; }
      await curl(['-X', 'PUT', '-H', 'Content-Type:', '-T', path.join(dir, p.name), p.url]); neu++;
    }
  }));
  console.log(`${Math.min(i + 24, L.length)}/${L.length} (${neu} neu, ${da} schon da, ${Math.round((Date.now() - t0) / 1000)} s)`);
}
