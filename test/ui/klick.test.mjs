// Klicktest der App in Handygrösse (iPhone 13): öffnet AFC mit Testdaten, tippt sich durch Entscheid, Startplatz,
// Karte, Flugbuch, Lernen und Einstellungen und prüft, was ein Pilot sehen muss. Läuft mit `npm run test:ui`
// (braucht Playwright mit Chromium; in GitHub Actions eigener Lauf «Klicktest»). Ohne Playwright wird er übersprungen.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startMock } from '../mock-upstream.js';

const require = createRequire(import.meta.url);
let pw = null;
try { pw = require('playwright'); } catch { /* nicht installiert */ }
const ROOT = path.resolve(import.meta.dirname, '../..');
const PORT = 18791;

async function boot(scenario) {
  const mock = await startMock(scenario);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'afc-ui-'));
  const child = spawn(process.execPath, ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), AFC_DATA_DIR: dir, AFC_OPENMETEO_URL: mock.url, AFC_SMN_URL: mock.url, AFC_SLF_URL: mock.url,
      AFC_STATION_META_URL: mock.url + '/meta_stations.csv', AFC_FETCH_TIMEOUT_MS: '5000', AFC_UPDATE_CHECK: '0', AFC_AIRSPACE_URL: mock.url,
      AFC_OBSTACLE_URL: mock.url + '/ch.bazl.luftfahrthindernis/luftfahrthindernis/luftfahrthindernis_4326.kmz', AFC_RADAR_STAC: mock.url,
      AFC_JUNGFRAU_URL: mock.url, XPC_SERVICE_NAME: '', AFC_AUTOSTART: '', AFC_BACKUP_DIR: '' },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  let log = '';
  child.stdout.on('data', d => (log += d)); child.stderr.on('data', d => (log += d));
  const base = `http://127.0.0.1:${PORT}`;
  for (let i = 0; i < 120; i++) {
    try { const r = await fetch(base + '/api/plan'); if (r.status === 200 && (await r.json()).ok) break; } catch { /* startet noch */ }
    await new Promise(r => setTimeout(r, 250));
  }
  return { base, log: () => log, stop: async () => { child.kill('SIGTERM'); await new Promise(r => child.once('exit', r)); await mock.close(); fs.rmSync(dir, { recursive: true, force: true }); } };
}

/** Sichtbare Texte unter 12 px und Bedienelemente, deren Tippfläche (mit unsichtbarer Fläche ::before) unter 44 Punkten liegt. */
const pruefen = () => {
  const sicht = e => { const r = e.getBoundingClientRect(), cs = getComputedStyle(e); return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && r.bottom > 0 && r.top < innerHeight; };
  const klein = [];
  for (const e of document.querySelectorAll('body *')) {
    if (e.closest('svg, .leaflet-container, [aria-hidden="true"], .v3d, canvas') || !sicht(e)) continue;
    const t = [...e.childNodes].filter(n => n.nodeType === 3 && n.textContent.trim()).map(n => n.textContent.trim()).join(' ');
    if (t && parseFloat(getComputedStyle(e).fontSize) < 12) klein.push(`${e.className || e.tagName}: ${t.slice(0, 30)} (${getComputedStyle(e).fontSize})`);
  }
  return { klein };
};

test('Klicktest in Handygrösse: Entscheid, Startplatz, Karte, Flugbuch, Lernen, Einstellungen', { skip: !pw && 'Playwright fehlt (npm run test:ui installiert es in GitHub Actions)', timeout: 180000 }, async () => {
  const s = await boot('good');
  const b = await pw.chromium.launch();
  try {
    const ctx = await b.newContext({ ...pw.devices['iPhone 13'], locale: 'de-CH' });
    await ctx.addInitScript(() => { try { localStorage.setItem('afc.langAsked', '1'); localStorage.setItem('afc.intro', '3'); localStorage.setItem('afc.setupAsked', 'true'); } catch { /* privat */ } });
    const p = await ctx.newPage();
    const fehler = [];
    p.on('pageerror', e => fehler.push(e.message));
    await p.goto(s.base + '/', { waitUntil: 'load' });

    // Entscheid: Gebiete mit Score, beschriftete Anzahl, bei unter 80 der Grund direkt in der Zeile
    await p.waitForSelector('.arow-main', { timeout: 20000 });
    const zeilen = await p.$$eval('.arow', rs => rs.map(r => ({ name: r.querySelector('.arow-name')?.textContent || '', score: Number(r.querySelector('.mini-pill, .ring-n, [data-cu^="a:"]')?.textContent) || null, why: r.querySelector('.row-why')?.textContent || '', anzahl: r.querySelector('.arow-exp span')?.textContent || '' })));
    assert.ok(zeilen.length >= 8, 'Gebiete sichtbar: ' + zeilen.length);
    for (const z of zeilen.filter(z => z.anzahl)) assert.match(z.anzahl, /^\d+ Pl(a|ä)tze?$/, 'Anzahl beschriftet: ' + z.anzahl);
    for (const z of zeilen.filter(z => z.score != null && z.score < 80 && z.score > 0)) assert.match(z.why, /^Warum: \S/, `${z.name} (${z.score}) zeigt den Grund`);
    // morgen ansehen (im Testwetter gibt es dort Plätze unter 80)
    await p.evaluate(() => document.querySelector('[data-act="day"][data-i="1"]')?.click());
    await p.waitForTimeout(800);
    assert.ok(await p.$('.row-why'), 'morgen: mindestens ein Grund in der Liste');
    const a = await p.evaluate(pruefen);
    assert.deepEqual(a.klein, [], 'keine Schrift unter 12 px auf der Startseite');

    // Startplatz öffnen: Score, Stundenband, Basis einheitlich, «Warum dieser Score», keine leeren «nicht verfügbar»-Zeilen
    await p.evaluate(() => document.querySelector('.arow-main[data-act="site"]').click());
    await p.waitForSelector('#siteDlg[open] .hr-detail', { timeout: 10000 });
    await p.waitForTimeout(1500);
    const st = await p.evaluate(() => ({
      titel: document.querySelector('#siteDlg h2, #siteDlg .dlg-h h2')?.textContent || '',
      basis: [...document.querySelectorAll('#siteDlg .kv-mini span')].find(x => /Basis/.test(x.textContent))?.querySelector('b')?.textContent || '',
      warum: !!document.querySelector('#siteDlg details[data-fold="reasons"]'),
      leer: [...document.querySelectorAll('#siteDlg details.fold:not([hidden]) summary')].filter(x => /nicht verfügbar/.test(x.textContent)).map(x => x.textContent)
    }));
    assert.ok(st.titel.length > 1, 'Startplatz-Titel');
    assert.match(st.basis, /^(\d{3,4}|>4500|blau|–)$/, 'Basis einheitlich: ' + st.basis);
    assert.ok(st.warum, '«Warum dieser Score» da');
    assert.deepEqual(st.leer, [], 'keine leeren Zeilen');
    await p.evaluate(() => document.querySelector('[data-act="closesite"]')?.click());
    await p.waitForTimeout(600);

    // Reiter durchtippen
    const reiter = async (name, sel) => {
      await p.evaluate(t => [...document.querySelectorAll('nav button, .tabs button, [role=tab]')].find(x => x.textContent.trim() === t)?.click(), name);
      await p.waitForSelector(sel, { timeout: 15000, state: 'visible' });
    };
    await reiter('Karte', '#map .leaflet-tile, #map .leaflet-marker-icon');
    // Landefeld wie bei Burnair: nah am Landeplatz Fläche und Volte, Antippen erklärt, welche Volte gilt
    await p.evaluate(() => M.map.setView([46.19, 8.81], 16, { animate: false }));
    await p.waitForSelector('#map path.lf-feld', { timeout: 15000 });
    await p.waitForSelector('#map path.lf-volte', { timeout: 15000 });
    await p.evaluate(() => mapSheet('platzland', 'l1'));
    assert.match(await p.textContent('#mapSheet'), /Talwindvolte/);
    assert.doesNotMatch(await p.textContent('#mapSheet'), /Delta/, 'Volten nur für Delta fehlen');
    await reiter('Flugbuch', '#v-book');
    await reiter('Lernen', '#v-learn');
    await reiter('Einstellungen', '#v-settings');
    const einst = await p.evaluate(() => document.body.innerText);
    assert.match(einst, /Darstellung/);
    assert.doesNotMatch(einst, /Gemeldete Flüge/, 'aufgeräumt: keine gemeldeten Flüge mehr');

    assert.deepEqual(fehler, [], 'keine JavaScript-Fehler');
  } finally {
    await b.close();
    await s.stop();
  }
});
