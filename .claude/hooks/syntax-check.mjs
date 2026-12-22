// Prüft nach jeder Änderung die Syntax der Datei. Still, wenn alles stimmt.
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';

const file = JSON.parse(readFileSync(0, 'utf8')).tool_input?.file_path ?? '';
if (!file || /[\\/](vendor|node_modules)[\\/]/.test(file)) process.exit(0);

let error = '';
if (/\.(js|mjs|cjs)$/.test(file)) error = run(process.execPath, ['--check', file]);
else if (/\.(sh|command)$/.test(file)) error = run('bash', ['-n', file]);
else if (file.endsWith('.json')) {
  try { JSON.parse(readFileSync(file, 'utf8')); } catch (e) { error = e.message; }
}

if (error) {
  console.error(`Syntaxfehler in ${file}:\n${error}`);
  process.exit(2);   // 2 = Claude sieht die Meldung und korrigiert
}

function run(cmd, args) {
  const r = spawnSync(cmd, args, { encoding: 'utf8' });
  return r.status ? r.stderr.trim() : '';
}
