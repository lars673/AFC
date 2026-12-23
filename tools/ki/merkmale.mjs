#!/usr/bin/env node
// Wetter-KI, Schritt 3: Ortsmerkmale für alle Messstationen (data/ki/stationen.json) und die Startplätze
// (lib/sites.json) aus dem Geländeraster (lib/ki-orte.js). Ergebnis: data/ki/orte.json
//   node tools/ki/merkmale.mjs
import fs from 'node:fs';
import path from 'node:path';
import { readGrid } from '../../lib/pano.js';
import { ortsMerkmale } from '../../lib/ki-orte.js';
import { KI, ROOT, jsonLesen, jsonSchreiben } from './ablage.mjs';

const g = readGrid(fs.readFileSync(path.join(ROOT, 'lib', 'terrain-grid.bin')));
const st = (await jsonLesen(path.join(KI, 'stationen.json'), { stationen: [] })).stationen;
const sites = JSON.parse(fs.readFileSync(path.join(ROOT, 'lib', 'sites.json'), 'utf8')).sites.filter(s => s.type === 'start');
const orte = {}, ohne = [];
for (const s of st) { const m = ortsMerkmale(g, s); if (m) orte[`${s.src}:${s.code}`] = { ...m, name: s.name, lat: s.lat, lon: s.lon, src: s.src }; else ohne.push(s.code); }
for (const s of sites) { const m = ortsMerkmale(g, s); if (m) orte[`site:${s.id}`] = { ...m, name: s.name, lat: s.lat, lon: s.lon, src: 'site' }; }
await jsonSchreiben(path.join(KI, 'orte.json'), orte);
console.log(`${Object.keys(orte).length} Orte, ausserhalb des Rasters: ${ohne.join(', ') || 'keine'}`);
