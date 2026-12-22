#!/usr/bin/env node
// Rechnet die Geländewerte (Neigung, Relief, Horizont) der Start- und Landeplätze des SHV vor und schreibt sie nach
// lib/plaetze-gelaende.json: nur Kennung, Schlüssel der Lage und eigene Rechenwerte, keine Daten des SHV.
// Der Server rechnet neue oder verschobene Plätze später selber nach. Nur nötig, wenn viele dazukommen.
//
//   node tools/build-plaetze.js
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createDem } from './dem.js';
import { gelaendeVon } from '../lib/gelaende.js';
import { parsePlaetze, lageKey } from '../lib/shvplaetze.js';
import { httpGet } from '../lib/http.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), FILE = path.join(ROOT, 'lib', 'plaetze-gelaende.json');
const alt = JSON.parse(await fs.readFile(FILE, 'utf8').catch(() => '{}')), out = {}, { elevation } = createDem(12);
const { items } = parsePlaetze(await (await httpGet('https://airspace.shv-fsvl.ch/api/v2/geojson/flyingsites', { timeoutMs: 60000, accept: 'application/json' })).json());
let neu = 0;
for (const x of items) {
  if (x.y !== 'start' && !(x.y === 'landung' && x.alt == null)) continue;
  const k = lageKey(x);
  if (alt[x.id]?.k === k) { out[x.id] = alt[x.id]; continue; }
  out[x.id] = x.y === 'start' ? { k, ...await gelaendeVon(elevation, x) } : { k, demAlt: Math.round(await elevation(x.lat, x.lon)) };
  if (++neu % 25 === 0) console.log(neu, 'gerechnet');
}
await fs.writeFile(FILE, '{\n' + Object.keys(out).sort().map(k => `${JSON.stringify(k)}:${JSON.stringify(out[k])}`).join(',\n') + '\n}\n');
console.log(`${Object.keys(out).length} Plätze, davon ${neu} neu gerechnet.`);
