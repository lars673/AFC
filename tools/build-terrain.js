#!/usr/bin/env node
// Berechnet einmalig die Geländedaten der Startplätze (Hangneigung, Exposition, Relief, Horizont)
// und schreibt sie als `terrain` in lib/sites.json. Nur bei neuen/geänderten Startplätzen nötig.
//
//   node tools/build-terrain.js
//
// Höhenmodell: AWS Terrain Tiles (Terrarium-PNG, Zoom 12, ca. 26 m Raster in der Schweiz), siehe tools/dem.js.
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createDem } from './dem.js';
import { gelaendeVon } from '../lib/gelaende.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SITES = path.join(ROOT, 'lib', 'sites.json');

const { elevation } = createDem(12);

/* ---------------------------------------------------------------- Ablauf */
const file = JSON.parse(await fs.readFile(SITES, 'utf8'));
const starts = file.sites.filter(s => s.type === 'start' && Number.isFinite(s.lat) && Number.isFinite(s.lon));
for (const s of starts) {
  const t = await gelaendeVon(elevation, s);
  s.terrain = t;
  if (!Number.isFinite(s.alt)) { s.alt = t.demAlt; s.altSource = 'Höhenmodell'; }
  const diff = Number.isFinite(s.alt) ? t.demAlt - s.alt : null;
  console.log(`${s.id.padEnd(24)} Neigung ${String(t.slopeDeg).padStart(4)}°  Exp. ${String(t.terrainAspect).padStart(3)}°  Relief ${t.relief500m} m  DEM ${t.demAlt} m${diff !== null && Math.abs(diff) > 120 ? `  ⚠ ${diff > 0 ? '+' : ''}${diff} m zur Platzhöhe` : ''}`);
}
file.meta = { ...file.meta, terrain: { source: 'AWS Terrain Tiles (Terrarium, Zoom 12)', built: new Date().toISOString().slice(0, 10) } };
await fs.writeFile(SITES, JSON.stringify(file, null, 1) + '\n');
console.log(`\n${starts.length} Startplätze aktualisiert.`);
