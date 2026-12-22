// Der App-Code steht seit dem Aufräumen (22.12.2026) in mehreren Dateien (app.js, app-*.js).
// Für Tests, die den Quelltext prüfen: alle App-Dateien in der Reihenfolge von index.html, zu einem Text verbunden.
import { readFileSync } from 'node:fs';

export function appQuelle() {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const files = [...html.matchAll(/<script src="\/(app(?:-[a-z0-9]+)?\.js)" defer><\/script>/g)].map(m => m[1]);
  return files.map(f => readFileSync(new URL('../' + f, import.meta.url), 'utf8')).join('\n');
}
