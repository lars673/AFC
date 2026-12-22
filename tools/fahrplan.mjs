// Offiziellen Fahrplan laden und die Zeiten der Bergbahnen herausziehen (lib/fahrplan.js). Der Server ruft das einmal pro
// Woche in einem eigenen Prozess auf. Von Hand: node tools/fahrplan.mjs lib/fahrplan.json
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { auswerten, fahrplanJahr, planOk } from '../lib/fahrplan.js';

const ziel = process.argv[2];
if (!ziel) { console.error('Aufruf: node tools/fahrplan.mjs <ziel.json>'); process.exit(2); }
const jahr = fahrplanJahr(new Date().toISOString().slice(0, 10));
const GTFS = process.env.AFC_GTFS_URL || `https://data.opentransportdata.swiss/dataset/timetable-${jahr}-gtfs2020/permalink`;
const HALTE = process.env.AFC_HALTE_URL || 'https://data.geo.admin.ch/ch.bav.haltestellen-oev/haltestellen-oev/haltestellen-oev_2056_de.csv.zip';
const tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'afc-fahrplan-'));
try {
  const laden = async (url, name) => {
    const r = await fetch(url, { signal: AbortSignal.timeout(10 * 60000) });
    if (!r.ok) throw new Error(`${name}: Antwort ${r.status}`);
    await pipeline(r.body, fs.createWriteStream(path.join(tmp, name)));
    return path.join(tmp, name);
  };
  const [gtfs, halte] = await Promise.all([laden(GTFS, 'gtfs.zip'), laden(HALTE, 'halte.zip')]);
  const plan = await auswerten({ gtfs, halte });
  if (!planOk(plan)) throw new Error(`Auswertung unvollständig: ${plan.stationen.length} Stationen`);
  await fsp.writeFile(ziel + '.tmp', JSON.stringify({ quelle: 'opentransportdata.swiss (Fahrplan), BAV (Haltestellen)', ...plan }).replaceAll('{"nr"', '\n{"nr"'));
  await fsp.rename(ziel + '.tmp', ziel);
  console.log(`Fahrplan ${plan.stand}: ${plan.stationen.length} Bergstationen`);
} finally { await fsp.rm(tmp, { recursive: true, force: true }); }
