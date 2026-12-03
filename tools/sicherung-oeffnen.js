#!/usr/bin/env node
// Verschlüsselte AFC-Sicherung öffnen:
//   node tools/sicherung-oeffnen.js afc-sicherung-2026-12-04.tgz AFC-Sicherungsschluessel-PRIVAT.txt
// Ergebnis: afc-sicherung-2026-12-04-offen.tgz (wie früher, für «AFC Umzug ins Internet» oder zum Anschauen).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { decryptFile } from '../lib/backupcrypt.js';

const [file, keyFile] = process.argv.slice(2);
if (!file || !keyFile) { console.error('Aufruf: node tools/sicherung-oeffnen.js <sicherung.tgz> <privater-schluessel>'); process.exit(1); }
const pem = fs.readFileSync(keyFile, 'utf8');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'afc-oeffnen-'));
try {
  let enc = file;
  if (!file.endsWith('.afcenc')) { execFileSync('tar', ['-xzf', file, '-C', tmp]); enc = path.join(tmp, 'afc-sicherung.afcenc'); }
  if (!fs.existsSync(enc)) throw new Error('Diese Sicherung ist nicht verschlüsselt, sie lässt sich direkt öffnen.');
  const out = file.replace(/(\.tgz|\.afcenc)$/, '') + '-offen.tgz';
  await decryptFile(enc, out, pem);
  console.log('Geöffnet:', out);
} catch (e) { console.error('Fehler:', e.message); process.exitCode = 1; }
finally { fs.rmSync(tmp, { recursive: true, force: true }); }
