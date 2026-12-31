import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startMock } from './mock-upstream.js';
import http from 'node:http';
import crypto from 'node:crypto';

async function boot(scenario, port, extraEnv = {}) {
  const mock = await startMock(scenario);
  extraEnv = { AFC_SLF_URL: mock.url, ...extraEnv };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'afc-test-'));
  const child = spawn(process.execPath, ['server.js'], {
    cwd: path.resolve(import.meta.dirname, '..'),
    env: { ...process.env, PORT: String(port), AFC_DATA_DIR: dir, AFC_OPENMETEO_URL: mock.url, AFC_SMN_URL: mock.url, AFC_STATION_META_URL: mock.url + '/meta_stations.csv', AFC_FETCH_TIMEOUT_MS: '5000', AFC_TRUSTED_PROXY_HOPS: '1', AFC_UPDATE_CHECK: '0', AFC_AIRSPACE_URL: mock.url, AFC_OBSTACLE_URL: mock.url + '/ch.bazl.luftfahrthindernis/luftfahrthindernis/luftfahrthindernis_4326.kmz', AFC_RADAR_STAC: mock.url, AFC_JUNGFRAU_URL: mock.url, XPC_SERVICE_NAME: '', AFC_AUTOSTART: '', AFC_BACKUP_DIR: '', ...extraEnv },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  let log = '';
  child.stdout.on('data', d => (log += d)); child.stderr.on('data', d => (log += d));
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 80; i++) {
    try { const r = await fetch(base + '/api/plan'); if (r.status === 200) break; } catch {}
    await new Promise(r => setTimeout(r, 250));
  }
  return { base, mock, log: () => log, stop: async () => { child.kill('SIGTERM'); await new Promise(r => child.once('exit', r)); await mock.close(); } };
}

test('Server liefert Plan, Detail, Health – guter Tag', async () => {
  const s = await boot('good', 18781);
  try {
    assert.equal((await fetch(s.base + '/healthz')).status, 200);
    const g = await fetch(s.base + '/genau'); assert.equal(g.status, 200); assert.match(await g.text(), /So genau war AFC/);
    // App-Dateien: Brotli, sobald im Hintergrund gepackt (vorher gzip); gleicher Inhalt, 304 bei gleichem ETag
    const raw = (u, ae, extra = {}) => new Promise((ok, no) => http.get(s.base + u, { headers: { 'Accept-Encoding': ae, ...extra } }, res => { const c = []; res.on('data', d => c.push(d)); res.on('end', () => ok({ st: res.statusCode, h: res.headers, b: Buffer.concat(c) })); }).on('error', no));
    await raw('/app.js', 'gzip'); await new Promise(r => setTimeout(r, 1500));
    const [plain, br] = [await raw('/app.js', 'identity'), await raw('/app.js', 'gzip, deflate, br')];
    assert.equal(br.h['content-encoding'], 'br'); assert.ok(br.b.length < plain.b.length / 2, `${br.b.length} von ${plain.b.length}`);
    assert.equal((await import('node:zlib')).brotliDecompressSync(br.b).toString(), plain.b.toString());
    assert.equal((await raw('/app.js', 'br', { 'If-None-Match': br.h.etag })).st, 304);
    const r = await fetch(s.base + '/api/plan?level=normal');
    assert.equal(r.status, 200, s.log());
    const p = await r.json();
    assert.equal(p.ok, true);
    assert.ok(p.sites.length >= 35 && p.landings.length >= 15);
    assert.ok(p.areas.length >= 8);
    assert.ok(p.dates.length >= 4);
    assert.ok(p.headline.text.length > 10);
    if (p.headline.site) { assert.equal(p.headline.win.length, 2); assert.ok(Array.isArray(p.headline.why)); assert.equal(typeof p.headline.over, 'boolean'); }
    assert.ok(["gut", "mittel", "unsicher"].includes(p.days[0].conf?.level), JSON.stringify(p.days[0].conf));
    const best = p.days[0].top || p.days[1].top;
    assert.ok(best.best.score >= 55, 'bester Score ' + best.best.score);
    assert.ok(r.headers.get('etag'));
    const r2 = await fetch(s.base + '/api/plan?level=normal', { headers: { 'If-None-Match': r.headers.get('etag') } });
    assert.equal(r2.status, 304);
    assert.ok(p.stations.length >= 5);
    // Kartenstation ausserhalb des Modellrahmens: auf der Karte (map), aber nicht im Modell und nicht in «Wind jetzt»
    const pix = p.stations.find(x => x.code === 'PIX');
    assert.ok(pix && pix.map === true && Number.isFinite(pix.wind) && Number.isFinite(pix.gust), JSON.stringify(p.stations.map(x => x.code)));
    assert.ok(!p.stations.some(x => x.code === 'ZZZ'));
    assert.ok(p.stations.filter(x => !x.map).length >= 5);
    const hist = await (await fetch(s.base + '/api/station?code=PIX')).json();
    assert.ok(hist.hist.length >= 1 && Number.isFinite(hist.hist[0].w) && Number.isFinite(hist.hist[0].g));
    // SLF-Bergstation: mit Quelle in km/h auf Karte und Messkarten, Verlauf abrufbar; vereiste und ausgefallene fehlen
    const els = p.stations.find(x => x.code === 'ELS1');
    assert.ok(els && els.src === 'SLF' && els.wind === 18 && els.gust === 36 && els.dir === 225, JSON.stringify(els));
    assert.ok(!p.stations.some(x => x.code === 'GUT1' || x.code === 'MAN1'));
    assert.match(p.sources.slf.note, /^10 von 12 /);
    // Windstation ausserhalb des Berner Oberlands: nur auf der Karte; Schneestationen in Mulden gar nicht
    const vsc = p.stations.find(x => x.code === 'VSC1');
    assert.ok(vsc && vsc.map === true && vsc.src === 'SLF' && vsc.wind === 18, JSON.stringify(vsc));
    assert.ok(!p.stations.some(x => x.code === 'DAV2'));
    assert.ok((await (await fetch(s.base + '/api/station?code=ELS1')).json()).hist.length >= 4);
    // nie im Score: kein Startplatz nimmt eine SLF-Station für den Morgen-Abgleich
    assert.ok(!p.sites.some(x => /^[A-Z]{3}[0-9]$/.test(x.nowcast?.station || '')));
    assert.equal((await fetch(s.base + '/api/station?code=ZZZ')).status, 404);
    assert.equal((await fetch(s.base + '/api/station?code=../x')).status, 404);
    assert.ok(p.region.days[0].hours.length > 0);
    // Detail
    const d = await (await fetch(s.base + '/api/site/' + p.sites[0].id)).json();
    assert.equal(d.ok, true);
    assert.ok(d.days[1].hours.length >= 6, 'Stunden ' + d.days[1].hours.length);   // im Winter nur ~8 helle Stunden
    assert.ok(d.days[1].hours[5].prof.length >= 3);
    // Validierung
    assert.equal((await fetch(s.base + '/api/plan?level=hacker')).status, 400);
    assert.equal((await fetch(s.base + '/api/site/..%2Fetc')).status, 404);
    assert.equal((await fetch(s.base + '/api/forecast-snapshot', { method: 'POST' })).status, 404);
    const h = await (await fetch(s.base + '/api/health')).json();
    assert.equal(h.ingest.observations.ok, true);
    assert.equal(h.ingest.forecast.ok, true);
    assert.equal(h.ingest.pressure.ok, true);
    // Windkarte
    let wr;
    for (let i = 0; i < 40; i++) { wr = await fetch(s.base + '/api/wind?level=800'); if (wr.status === 200) break; await new Promise(r => setTimeout(r, 250)); }
    assert.equal(wr.status, 200, s.log());
    const wg = await wr.json();
    assert.equal(wg.u.length, wg.grid.nx * wg.grid.ny);
    assert.ok(wg.u.every(Number.isFinite) && wg.v.every(Number.isFinite));
    // Wind aus Süden (ca. 205°) strömt nach Norden: v > 0
    assert.ok(wg.v[0] > 0, 'v ' + wg.v[0]);
    assert.equal((await fetch(s.base + '/api/wind?level=500')).status, 400);
    // «Wind jetzt»: gleiche Karte, an die Messwerte angepasst, mit den verwendeten Stationen
    const wn = await (await fetch(s.base + '/api/wind?level=10m&now=1')).json();
    assert.equal(wn.u.length, wn.grid.nx * wn.grid.ny);
    assert.ok(wn.measured.stations.length > 0 && wn.measured.stations.every(x => Number.isFinite(x.wind) && Number.isFinite(x.fcWind)));
    assert.ok(!wn.measured.stations.some(x => x.name === 'Pilatus Test'));
    const tn = await (await fetch(s.base + '/api/thermal?now=1')).json();
    assert.ok(tn.wind['10m'].u.length === wn.u.length && tn.measured.at);
    // Thermikkarte: Wetterwerte je Rasterpunkt und Geländeraster
    const noon = new Date(); noon.setUTCHours(11, 0, 0, 0);
    const tr = await fetch(s.base + '/api/thermal?t=' + noon.toISOString());
    assert.equal(tr.status, 200);
    const th = await tr.json();
    assert.equal(th.sun.length, th.grid.nx * th.grid.ny);
    assert.ok(th.sunPos.elev > 15, 'Sonnenhöhe ' + th.sunPos.elev);   // Mittag um Wintersonnenwende in Interlaken: knapp 20°
    assert.ok(th.top.every(x => x === null || x > 1000) && th.top.some(x => x > 1500), 'Thermikhöhe ' + th.top.slice(0, 3));
    assert.equal(th.wind['800'].u.length, th.grid.nx * th.grid.ny);
    // Tagesfilm: alle Stunden eines Tages in einer Antwort, gleiche Werte wie die Einzelstunde
    const six = new Date(noon); six.setUTCHours(5);
    const fr = await fetch(s.base + '/api/film?t=' + six.toISOString() + '&n=15');
    assert.equal(fr.status, 200);
    const film = await fr.json();
    assert.equal(film.hours.length, 15);
    assert.deepEqual(film.grid, th.grid);
    const same = film.hours.find(h => h.t === th.t);
    assert.ok(same, 'Mittagsstunde im Film');
    assert.deepEqual(same.sun, th.sun); assert.deepEqual(same.wind['10m'], th.wind['10m']); assert.deepEqual(same.sunPos, th.sunPos);
    assert.ok(film.hours.every((h, i) => i === 0 || Date.parse(h.t) - Date.parse(film.hours[i - 1].t) === 3600000), 'Stunden lückenlos');
    assert.equal((await fetch(s.base + '/api/film')).status, 400);
    assert.equal((await fetch(s.base + '/api/film?t=2001-01-01T06:00:00Z')).status, 404);
    assert.equal((await fetch(s.base + '/kk7-grid.bin')).status, 404);   // nur nach lokalem kk7-Abgleich vorhanden
    const gr = await fetch(s.base + '/terrain-grid.bin');
    assert.equal(gr.status, 200);
    const buf = Buffer.from(await gr.arrayBuffer()), hl = buf.readUInt32LE(0), meta = JSON.parse(buf.subarray(4, 4 + hl));
    assert.equal(buf.length, 4 + hl + ((4 + hl) % 2) + meta.nx * meta.ny * 5);
    // Regionen: jedes Fenster einzeln, ohne Angabe das Berner Oberland; ohne Daten eine Lücke, nie die Werte einer anderen Region
    assert.equal(p.regionen.length, 8);
    for (const x of p.regionen) {
      const b = Buffer.from(await (await fetch(`${s.base}/terrain-grid.bin?r=${x.id}`)).arrayBuffer()), m = JSON.parse(b.subarray(4, 4 + b.readUInt32LE(0)));
      assert.deepEqual([m.region, m.nx, m.ny, m.la0], [x.id, x.nx, x.ny, x.la0]);
      if (x.id === 'be') assert.ok(b.equals(buf));
    }
    assert.equal((await fetch(s.base + '/terrain-grid.bin?r=paris')).status, 400);
    assert.equal((await fetch(s.base + '/landcover-grid.bin?r=ti')).status, 200);
    assert.equal((await fetch(s.base + '/api/wind?level=10m&r=paris')).status, 400);
    assert.notEqual((await fetch(s.base + '/api/wind?level=10m&r=gr')).status, 200);
    assert.notEqual((await fetch(s.base + '/api/thermal?r=ti')).status, 200);
    assert.equal((await fetch(s.base + '/api/live?r=vs')).status, 200);
    const q = (await (await fetch(s.base + '/status.json')).json()).scoreVergleich;
    assert.deepEqual([q.quelle, q.verdict], ['om', 'sammelt']);
  } finally { await s.stop(); }
});

test('Frontlage: heute K.-o., Vorsicht-Kopfzeile', async () => {
  const s = await boot('front', 18782);
  try {
    const p = await (await fetch(s.base + '/api/plan')).json();
    // Mock-Front gilt für den UTC-Tag: kurz vor Mitternacht ist das in Zürich schon «gestern»
    const today = p.region.days.slice(0, 2).flatMap(d => d.hours);
    assert.ok(today.some(h => h.front === 'danger' || h.front === 'warn'), JSON.stringify(today.map(h => h.front)));
    const t = p.days[0].top;
    if (t) assert.ok(t.best.score < 60, 'Score trotz Front ' + t.best.score);
  } finally { await s.stop(); }
});

test('Föhn aus Messwerten wirkt auf die Lage', async () => {
  const s = await boot('foehn', 18783);
  try {
    const p = await (await fetch(s.base + '/api/plan')).json();
    assert.ok(['warn', 'danger'].includes(p.region.now.foehn), JSON.stringify(p.region.now));
    assert.ok(p.region.days[0].hours.some(h => h.foehn !== 'ok'));
  } finally { await s.stop(); }
});

test('Flugbericht: Validierung, Limit und Datenschutz', async () => {
  const s = await boot('good', 18784);
  try {
    const H = { 'Content-Type': 'application/json', 'X-AFC-Client': 'test-client-0001' };
    const post = (b, h = H) => fetch(s.base + '/api/flight-report', { method: 'POST', headers: h, body: JSON.stringify(b) });
    const t = new Date(Date.now() - 3600000).toISOString();
    assert.equal((await post({ siteId: 'nope', launchTime: t, quality: 3 })).status, 400);
    assert.equal((await post({ siteId: 'x', launchTime: t, quality: 3 }, { 'Content-Type': 'application/json' })).status, 400);
    const plan = await (await fetch(s.base + '/api/plan')).json();
    const id = plan.sites[0].id;
    assert.equal((await post({ siteId: id, launchTime: new Date(Date.now() + 86400000).toISOString(), quality: 3 })).status, 422);
    assert.equal((await post({ siteId: id, launchTime: t, quality: 9 })).status, 422);
    assert.equal((await post({ siteId: id, launchTime: t, quality: 4, launched: true, afcScore: 77, note: 'gut\u0000' })).status, 200);
    assert.equal((await post({ siteId: id, launchTime: t, quality: 4 })).status, 409);
    const ex = await (await fetch(s.base + '/api/privacy/export', { headers: H })).json();
    assert.equal(ex.flightReports.length, 1);
    assert.equal((await fetch(s.base + '/api/privacy/delete', { method: 'DELETE', headers: H })).status, 200);
    const ex2 = await (await fetch(s.base + '/api/privacy/export', { headers: H })).json();
    assert.equal(ex2.flightReports.length, 0);
    const big = await fetch(s.base + '/api/flight-report', { method: 'POST', headers: H, body: 'x'.repeat(40000) });
    assert.equal(big.status, 413);
  } finally { await s.stop(); }
});

test('Rate-Limit nach X-Forwarded-For', async () => {
  const s = await boot('good', 18785);
  try {
    let limited = 0;
    for (let i = 0; i < 200; i++) {
      const r = await fetch(s.base + '/api/meta', { headers: { 'X-Forwarded-For': '203.0.113.7' } });
      if (r.status === 429) limited++;
    }
    assert.ok(limited > 0);
    const other = await fetch(s.base + '/api/meta', { headers: { 'X-Forwarded-For': '203.0.113.99' } });
    assert.equal(other.status, 200);
  } finally { await s.stop(); }
});

test('Rückblick-Test läuft gegen das Archiv und erkennt gefährliche Tage', async () => {
  const mock = await startMock('good');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'afc-bt-'));
  try {
    const code = await new Promise(r => spawn(process.execPath, ['tools/backtest.js', '--days', '15', '--auto'], {
      cwd: path.resolve(import.meta.dirname, '..'), stdio: 'ignore',
      env: { ...process.env, AFC_HISTORY_URL: mock.url, AFC_SMN_URL: mock.url, AFC_DATA_DIR: dir }
    }).on('exit', r));
    assert.equal(code, 0);
    const txt = fs.readFileSync(path.join(dir, fs.readdirSync(dir).find(f => f.endsWith('.txt'))), 'utf8');
    assert.match(txt, /Bewertete Gebietstage: \d+/);
    // Im Mock ist die Prognose immer gut, gemessen wird jeden 7. Tag Sturm: die Messung muss als «schlecht» auffallen.
    // Weil der Test wie die App die Morgenmessung mitnimmt, darf AFC diese Tage selbst erkennen (dann kein GEFÄHRLICH).
    assert.match(txt, /schlecht \d+/);
    assert.match(txt, /GEFÄHRLICH: +\d+/);
    assert.match(txt, /BISE-PROGNOSE/);
    assert.match(txt, /Gefahr: +\d+ Tage, davon Bise gemessen \d+/);
    // Kurzfassung für die App, Zwischenspeicher nach automatischem Lauf gelöscht
    const hist = JSON.parse(fs.readFileSync(path.join(dir, 'backtest-history.json'), 'utf8'));
    assert.equal(hist.length, 1);
    assert.ok(hist[0].auto && hist[0].n > 0 && hist[0].passt + hist[0].gefaehrlich + hist[0].zuStreng <= hist[0].n);
    assert.ok(!fs.readdirSync(dir).some(f => f.startsWith('backtest-cache-')));
  } finally { await mock.close(); }
});

test('Status zeigt Open-Meteo-Verbrauch, Update nur mit Autostart', async () => {
  const s = await boot('good', 18789);
  try {
    const j = await (await fetch(s.base + '/api/status')).json();
    assert.equal(j.ok, true);
    assert.ok(j.openMeteo.calls > 0 && j.openMeteo.requests > 0, JSON.stringify(j.openMeteo));
    assert.equal(j.openMeteo.limitDay, 10000);
    assert.equal(j.msDirect.on, false); assert.equal(j.msDirect.n, 0); assert.equal(j.msDirect.verdict, 'sammelt');   // Vergleich läuft, SQL ok
    assert.equal(j.nowcast.verdict, 'sammelt'); assert.equal(j.nowcast.on, false); assert.equal(j.siteLearn.on, false); assert.equal(j.siteLearn.learned, undefined);
    assert.equal(j.update.enabled, false);
    assert.equal(j.update.canApply, false);
    assert.equal((await fetch(s.base + '/api/update', { method: 'POST', headers: { 'X-AFC-Client': 'x' } })).status, 403);
  } finally { await s.stop(); }
});

test('Open-Meteo-Gewichtung: Orte x Variablen/10 x Tage/14, anteilig wie bei Open-Meteo', async () => {
  const { openMeteoWeight } = await import('../lib/http.js');
  assert.equal(openMeteoWeight('https://api.open-meteo.com/v1/forecast?latitude=1,2,3&longitude=1,2,3&hourly=a,b,c&forecast_days=5'), 3);
  assert.equal(openMeteoWeight('https://api.open-meteo.com/v1/forecast?latitude=1,2&longitude=1,2&hourly=' + 'v,'.repeat(14) + 'v&forecast_days=7'), 3);
  // Archiv über 28 Tage: doppelt
  assert.equal(openMeteoWeight('https://historical-forecast-api.open-meteo.com/v1/forecast?latitude=1&longitude=1&hourly=a&start_date=2026-10-01&end_date=2026-10-28'), 2);
  assert.equal(openMeteoWeight('https://data.geo.admin.ch/x.csv'), 0);
});

test('Lufträume: Server liefert SHV-Lufträume und Wildschutz, abgelaufene und rein informative fehlen', async () => {
  const s = await boot('good', 18790);
  try {
    let r;
    for (let i = 0; i < 40; i++) { r = await fetch(s.base + '/api/airspace'); if (r.status === 200) break; await new Promise(res => setTimeout(res, 250)); }
    assert.equal(r.status, 200, s.log());
    const j = await r.json();
    assert.deepEqual(j.items.map(a => a.k).sort(), ['block', 'block', 'warn', 'wild']);
    assert.ok(j.items.every(a => a.p.length >= 3 && a.b.length === 4 && a.lo && a.hi));
    for (let i = 0; i < 40 && !/Lufträume: 5/.test(s.log()); i++) await new Promise(res => setTimeout(res, 50));   // die Zeile kommt kurz nach den Daten
    assert.match(s.log(), /Lufträume: 5/);
  } finally { await s.stop(); }
});

test('Startplätze der ganzen Schweiz: Liste, ein Platz mit Angaben, nie ein Score', async () => {
  const s = await boot('good', 18977);
  try {
    let r; for (let i = 0; i < 60; i++) { r = await fetch(s.base + '/api/plaetze'); if (r.status === 200) break; await new Promise(res => setTimeout(res, 250)); }
    const l = await r.json();
    assert.deepEqual(l.starts.map(x => x.id).sort(), ['s1', 's2']); assert.equal(l.landungen.length, 1); assert.deepEqual(l.bySite, {});
    const p = await (await fetch(s.base + '/api/platz?id=s1')).json();
    assert.equal(p.bewertung, null); assert.equal(p.region, 'ti'); assert.equal(p.platz.gefahr, 'Starker Talwind'); assert.equal(p.wetter, null);
    assert.equal(p.landungen[0].id, 'l1'); assert.equal(p.flaechen[0].y, 'launcharea');
    assert.equal((await fetch(s.base + '/api/platz?id=../x')).status, 404);
  } finally { await s.stop(); }
});

test('Hindernisse: Server lädt BAZL-KMZ, liefert Ausschnitt und Umkreis', async () => {
  const s = await boot('good', 18779);
  try {
    let r;
    for (let i = 0; i < 40; i++) { r = await fetch(s.base + '/api/obstacles?b=46.6,7.7,46.8,7.9'); if (r.status === 200) break; await new Promise(res => setTimeout(res, 250)); }
    assert.equal(r.status, 200, s.log());
    const j = await r.json();
    assert.deepEqual(j.items.map(x => x.k), ['rope', 'wire', 'pt'], 'Kabel vor Punkten, höchste zuerst, Paris fehlt');
    const sb = j.items.find(x => x.k === 'rope');
    assert.equal(sb.h, 42); assert.equal(sb.top, 1891); assert.equal(sb.m, 'Kugeln'); assert.equal(sb.g[0].length, 3); assert.ok(sb.len > 1800 && sb.len < 2000);
    assert.equal(j.items.find(x => x.k === 'pt').h, 80);
    assert.match(s.log(), /Hindernisse: 4/);
    const n = await (await fetch(s.base + '/api/obstacles?near=46.7,7.8&r=1500')).json();
    assert.deepEqual(n.items.map(x => x.id), ['TEST-1', 'TEST-3']);
    assert.equal(n.items[0].d, 0);
    assert.equal((await fetch(s.base + '/api/obstacles?b=45,5,48,11')).status, 400, 'zu grosser Ausschnitt');
  } finally { await s.stop(); }
});

test('Bahn-Hinweis: Jungfraubahnen live, geschlossene Bahn als Bemerkung, Score unverändert', async () => {
  const s = await boot('good', 18778);
  try {
    let h;
    for (let i = 0; i < 40; i++) { h = await (await fetch(s.base + '/api/health')).json(); if (h.ingest.bahnen?.at) break; await new Promise(r => setTimeout(r, 250)); }
    assert.ok(h.ingest.bahnen.at, s.log());
    assert.equal(h.ingest.bahnen.ok, true, JSON.stringify(h.ingest.bahnen));
    const p = await (await fetch(s.base + '/api/plan?level=normal')).json();
    const r = await fetch(s.base + '/api/bahnen');
    assert.equal(r.status, 200);
    const b = await r.json();
    assert.equal(b.ok, true);
    const today = p.dates[0], m = b.sites.maennlichen;
    assert.equal(m.days[today].k, 'zu');
    assert.equal(m.days[today].live, true);
    assert.match(m.days[today].txt, /Revision/);
    assert.ok(m.days[today].ab, 'Datum der Wiedereröffnung');
    assert.equal(b.sites.first.days[today].k, 'offen');   // live: Firstbahn offen, obwohl der Fahrplan aus dem Test zu sagt
    assert.equal(b.sites['amis-chalet'], undefined);        // Startplatz ohne Bahn: kein Hinweis
    // der Score kennt die Bahn nicht
    const site = p.sites.find(x => x.id === 'maennlichen');
    assert.equal(JSON.stringify(site).includes('bahn'), false);
  } finally { await s.stop(); }
});

test('Flugbuch-API: speichern, lesen, löschen, nur mit Gerätekennung', async () => {
  const s = await boot('good', 18791);
  try {
    const H = { 'Content-Type': 'application/json', 'X-AFC-Client': 'test-client-0001' };
    assert.equal((await fetch(s.base + '/api/logbook')).status, 400);
    const put = (kind, id, b) => fetch(`${s.base}/api/logbook/${kind}/${id}`, { method: 'PUT', headers: H, body: JSON.stringify(b) });
    assert.equal((await put('flight', 'f1', { note: 'ohne Datum' })).status, 400);
    assert.equal((await put('gear', 'g1', { type: 'glider', brand: 'Advance', model: 'Iota' })).status, 200);
    assert.equal((await put('flight', 'f1', { date: '2026-07-01', durMin: 75, gliderId: 'g1', siteName: 'Niesen' })).status, 200);
    assert.equal((await put('flight', 'f2', { date: '2026-08-01', durMin: 20 })).status, 200);
    assert.equal((await put('settings', 'main', { flightsBefore: 40 })).status, 200);
    let j = await (await fetch(s.base + '/api/logbook', { headers: H })).json();
    assert.deepEqual(j.flights.map(f => f.id), ['f2', 'f1']);
    assert.equal((await put('flight', 'f3', { date: '2026-08-02', kind: 'thermik' })).status, 200);
    assert.equal((await (await fetch(s.base + '/api/logbook', { headers: H })).json()).flights[0].kind, 'thermik');
    await fetch(s.base + '/api/logbook/flight/f3', { method: 'DELETE', headers: H });
    assert.equal(j.gear[0].model, 'Iota');
    assert.equal(j.settings.flightsBefore, 40);
    assert.equal((await fetch(s.base + '/api/logbook/flight/f2', { method: 'DELETE', headers: H })).status, 200);
    j = await (await fetch(s.base + '/api/logbook', { headers: H })).json();
    assert.equal(j.flights.length, 1);
  } finally { await s.stop(); }
});

test('Flugbuch: Export als Tabelle und Datei, Sicherung in einen zweiten Ordner, Einspielen', async () => {
  const cloud = fs.mkdtempSync(path.join(os.tmpdir(), 'afc-cloud-'));
  const s = await boot('good', 18793, { AFC_BACKUP_DIR: cloud, AFC_LB_BACKUP_DELAY_MS: '300' });
  try {
    const H = { 'Content-Type': 'application/json', 'X-AFC-Client': 'test-client-0001' };
    const put = (kind, id, b) => fetch(`${s.base}/api/logbook/${kind}/${id}`, { method: 'PUT', headers: H, body: JSON.stringify(b) });
    await put('gear', 'g1', { type: 'glider', brand: 'Advance', model: 'Iota' });
    await put('flight', 'f1', { date: '2026-07-01', start: '11:05', durMin: 75, gliderId: 'g1', siteName: 'Niesen', km: 4.5, note: 'Thermik; gut' });
    await put('flight', 'f2', { date: '2026-08-01', durMin: 20, siteName: '=HYPERLINK("x")' });
    assert.equal((await fetch(s.base + '/api/logbook/export.csv')).status, 400);   // ohne Gerätekennung nicht
    const raw = Buffer.from(await (await fetch(s.base + '/api/logbook/export.csv', { headers: H })).arrayBuffer());
    assert.deepEqual([...raw.subarray(0, 3)], [0xef, 0xbb, 0xbf]);   // BOM, damit Excel die Umlaute richtig liest
    const csv = raw.toString('utf8').slice(1);
    const lines = csv.trim().split('\r\n');
    assert.equal(lines.length, 3);
    assert.ok(lines[0].startsWith('Nr.;Datum'));
    assert.match(lines[1], /^1;01\.07\.2026;11:05;1:15;75;Niesen;;;Advance Iota;;;4,5;/);
    assert.match(lines[1], /"Thermik; gut"$/);
    assert.match(lines[2], /;"'=HYPERLINK\(""x""\)";/);   // keine Formel in Excel
    const file = await (await fetch(s.base + '/api/logbook/export.json', { headers: H })).json();
    assert.equal(file.type, 'flugbuch');
    assert.equal(file.flights.length, 2);
    // Sicherung kurz nach der Änderung, lokal und im zweiten Ordner
    let ok = false;
    for (let i = 0; i < 40 && !ok; i++) { await new Promise(r => setTimeout(r, 150)); ok = fs.readdirSync(cloud).some(f => /^flugbuch-\d{4}-\d{2}-\d{2}\.json$/.test(f)); }
    assert.ok(ok, 'keine Sicherung im Ordner: ' + s.log());
    assert.ok(fs.existsSync(path.join(cloud, 'flugbuch-tabelle.csv')));
    const st = (await (await fetch(s.base + '/api/logbook', { headers: H })).json()).backup;
    assert.equal(st.flights, 2);
    assert.ok(st.cloud && !st.cloudError);
    // Einspielen: f1 geändert, f9 neu, nichts gelöscht; fremde Dateien abgelehnt
    file.flights[0].note = 'geändert';
    file.flights.push({ id: 'f9', date: '2025-05-05', durMin: 30 });
    const imp = r => fetch(s.base + '/api/logbook/import', { method: 'POST', headers: H, body: JSON.stringify(r) });
    assert.equal((await imp({ hallo: 1 })).status, 400);
    await fetch(s.base + '/api/logbook/flight/f2', { method: 'DELETE', headers: H });
    const n = await (await imp(file)).json();
    assert.deepEqual([n.added, n.updated, n.gear], [2, 1, 1]);
    const j = await (await fetch(s.base + '/api/logbook', { headers: H })).json();
    assert.deepEqual(j.flights.map(f => f.id).sort(), ['f1', 'f2', 'f9']);
    assert.ok(j.flights.some(f => f.note === 'geändert'));
  } finally { await s.stop(); fs.rmSync(cloud, { recursive: true, force: true }); }
});

test('Rückblick-Test: Status zeigt den letzten Lauf aus dem Verlauf', async () => {
  const s = await boot('good', 18792);
  try {
    let j = await (await fetch(s.base + '/api/status')).json();
    assert.equal(j.backtest.auto, false);
    assert.equal(j.backtest.last, null);
    assert.equal((await fetch(s.base + '/api/backtest', { method: 'POST' })).status, 403);
  } finally { await s.stop(); }
});

test('Handy: Karte kommt vom eigenen Server, nichts von cdnjs', async () => {
  const s = await boot('good', 18793);
  try {
    const html = await (await fetch(s.base + '/')).text();
    assert.ok(!/cdnjs/.test(html));
    for (const f of ['/vendor/leaflet/leaflet.js', '/vendor/leaflet/leaflet.css', '/vendor/leaflet/images/marker-icon.png', '/igc.js', '/view3d.js', '/motion.js', '/sw.js']) assert.equal((await fetch(s.base + f)).status, 200, f);
  } finally { await s.stop(); }
});

test('Benachrichtigungen: anmelden, Test, Ausrüstung fällig nur einmal, abgelaufenes Abo wird entfernt', async () => {
  const got = [];
  let answer = 201;
  const rx = http.createServer((req, res) => { const c = []; req.on('data', d => c.push(d)); req.on('end', () => { got.push({ path: req.url, headers: req.headers, body: Buffer.concat(c) }); res.writeHead(answer); res.end(); }); });
  await new Promise(r => rx.listen(0, '127.0.0.1', r));
  const s = await boot('good', 18794, { AFC_PUSH_TEST_URL: `http://127.0.0.1:${rx.address().port}`, AFC_HEALTH_GRACE_MIN: '0' });
  try {
    const H = { 'Content-Type': 'application/json', 'X-AFC-Client': 'test-client-0001' };
    const post = (u, b) => fetch(s.base + u, { method: 'POST', headers: H, body: JSON.stringify(b) });
    const key = await (await fetch(s.base + '/api/push/key', { headers: H })).json();
    assert.equal(Buffer.from(key.publicKey, 'base64url').length, 65);
    const ua = crypto.createECDH('prime256v1'); ua.generateKeys();
    const auth = crypto.randomBytes(16);
    const endpoint = 'https://web.push.apple.com/QTestGeraet';
    const subscription = { endpoint, keys: { p256dh: ua.getPublicKey().toString('base64url'), auth: auth.toString('base64url') } };
    assert.equal((await post('/api/push/subscribe', { subscription: { ...subscription, endpoint: 'https://evil.example/x' } })).status, 400);
    const sj = await (await post('/api/push/subscribe', { subscription, prefs: { threshold: 80, level: 'careful', favs: ['a', '../x'] } })).json();
    assert.deepEqual([sj.prefs.threshold, sj.prefs.level, sj.prefs.favs], [80, 'careful', ['a']]);
    const decrypt = body => {
      const salt = body.subarray(0, 16), idlen = body[20], asPub = body.subarray(21, 21 + idlen), ct = body.subarray(21 + idlen);
      const ikm = Buffer.from(crypto.hkdfSync('sha256', ua.computeSecret(asPub), auth, Buffer.concat([Buffer.from('WebPush: info\0'), ua.getPublicKey(), asPub]), 32));
      const d = crypto.createDecipheriv('aes-128-gcm', Buffer.from(crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16)), Buffer.from(crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12)));
      d.setAuthTag(ct.subarray(-16));
      return JSON.parse(Buffer.concat([d.update(ct.subarray(0, -16)), d.final()]).subarray(0, -1).toString());
    };
    assert.equal((await post('/api/push/test', { endpoint })).status, 200);
    assert.equal(got.length, 1);
    assert.equal(got[0].path, '/QTestGeraet');
    assert.match(got[0].headers.authorization, /^vapid t=.+, k=/);
    assert.equal(decrypt(got[0].body).title, 'AFC-Test');
    // Retter seit 7 Monaten nicht gepackt: morgens eine Meldung, beim zweiten Durchlauf keine mehr
    await fetch(s.base + '/api/logbook/gear/r1', { method: 'PUT', headers: H, body: JSON.stringify({ type: 'reserve', brand: 'Supair', model: 'Light', packedLast: new Date(Date.now() - 210 * 86400000).toISOString().slice(0, 10), packMonths: 6 }) });
    assert.equal((await (await post('/api/push/run', { phase: 'morning' })).json()).sent, 1);
    const m = decrypt(got[1].body);
    assert.equal(m.title, 'Retter packen fällig');
    assert.match(m.body, /Supair Light/);
    assert.equal((await (await post('/api/push/run', { phase: 'morning' })).json()).sent, 0);
    // Flugtag-Wächter
    const wpost = b => fetch(s.base + '/api/watch', { method: 'POST', headers: H, body: JSON.stringify(b) });
    assert.equal((await wpost({ siteId: 'gibtsnicht' })).status, 400);
    let wj = await (await wpost({ siteId: 'niesen', level: 'careful' })).json();
    assert.deepEqual(wj.watches.map(w => [w.siteId, w.level]), [['niesen', 'careful']]);
    assert.equal(wj.devices, 1);
    await wpost({ siteId: 'stockhorn-1' }); await wpost({ siteId: 'first' });
    assert.equal((await wpost({ siteId: 'maennlichen' })).status, 400);   // höchstens 3
    assert.equal(typeof (await (await post('/api/push/run', { phase: 'watch', hour: 12 })).json()).sent, 'number');
    wj = await (await wpost({ siteId: 'niesen', on: false })).json();
    assert.deepEqual(wj.watches.map(w => w.siteId).sort(), ['first', 'stockhorn-1']);
    // Prognose je Startplatz festhalten, Flug mit Thermik wird damit verglichen
    const zpOf = ms => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Zurich', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(ms)).reduce((m, x) => ({ ...m, [x.type]: x.value }), {});
    // heute 11 Uhr Schweizer Zeit (Thermik nur bei Tag)
    let noon = Date.now() - (Date.now() % 3600000);
    while (zpOf(noon).hour !== '11') noon += zpOf(noon).hour < '11' ? 3600000 : -3600000;
    const zp = zpOf(noon);
    assert.ok((await (await post('/api/push/run', { phase: 'snapshot', now: new Date(noon).toISOString() })).json()).sent > 30);
    await fetch(s.base + '/api/logbook/flight/t1', { method: 'PUT', headers: H, body: JSON.stringify({ date: `${zp.year}-${zp.month}-${zp.day}`, start: `${zp.hour}:05`, durMin: 50, siteId: 'niesen', siteName: 'Niesen', track: { thermals: [{ lat: 46.6, lon: 7.6, base: 2000, alt: 2900, rate: 2, gain: 900, at: `${zp.hour}:20` }] } }) });
    const th = (await (await fetch(s.base + '/api/status')).json()).thermal;
    assert.equal(th.niesen.n, 1);
    assert.equal(th.niesen.add, 0);   // ein Flug genügt nicht
    // Trefferquote: Prognose einmal pro Tag festhalten, Kurzbewertung ohne Score bekommt den festgehaltenen Score, Urteil zählt.
    // Vormittags der Morgen-Stand für heute, sonst (heute hat dann keine kommenden Stunden mehr) der Vorabend-Stand für morgen.
    const morning = Number(zpOf(Date.now()).hour) < 13;   // ab 13 Uhr ist die Prognose beim Vorabend-Stand (19 Uhr) höchstens 6 Stunden alt
    // Kurz nach Mitternacht wäre die Prognose um 8 Uhr schon über 6 Stunden alt: dann gilt der Vorabend von gestern für heute.
    const nacht = Number(zpOf(Date.now()).hour) < 3;
    const snapAt = nacht ? noon - 16 * 3600000 : morning ? noon - 3 * 3600000 : noon + 8 * 3600000, judgeAt = morning ? noon + 7 * 3600000 : noon + 31 * 3600000;
    assert.equal(zpOf(snapAt).hour, morning && !nacht ? '08' : '19');
    const dz = zpOf(morning ? noon : noon + 86400000), predDate = `${dz.year}-${dz.month}-${dz.day}`;
    const dp = (await (await post('/api/push/run', { phase: 'daypred', now: new Date(snapAt).toISOString() })).json()).sent;
    assert.ok(dp > 0, 'Gebiete festgehalten');
    assert.equal((await (await post('/api/push/run', { phase: 'daypred', now: new Date(snapAt + 1800000).toISOString() })).json()).sent, 0, 'nur einmal pro Tag');
    const qf = await (await fetch(s.base + '/api/logbook/flight/q1', { method: 'PUT', headers: H, body: JSON.stringify({ date: predDate, siteId: 'niesen', siteName: 'Niesen', afcVerdict: 'richtig', quick: true }) })).json();
    assert.equal(typeof qf.item.afcScore, 'number', 'festgehaltener Score eingesetzt');
    const tr = (await (await post('/api/push/run', { phase: 'treffer', now: new Date(judgeAt).toISOString() })).json()).sent;
    assert.ok(tr >= 1);
    const gj = await (await fetch(s.base + '/api/genau')).json();
    const dk = gj.daily[morning && !nacht ? 'morgen' : 'vorabend'];
    assert.ok(dk.n >= 1 && dk.src.piloten >= 1);
    // Selbstüberwachung: im guten Szenario keine Störung, also keine Meldung
    const stat = await (await fetch(s.base + '/api/status')).json();
    assert.deepEqual(stat.problems, []);
    assert.equal(stat.awake.enabled, false);
    assert.equal((await (await post('/api/push/run', { phase: 'health', hour: 12 })).json()).sent, 0);
    let st = await (await post('/api/push/status', { endpoint })).json();
    assert.ok(st.subscribed && st.lastOk);
    // Gerät hat das Abo gelöscht: der Push-Dienst meldet 410, AFC vergisst das Gerät
    answer = 410;
    assert.equal((await post('/api/push/test', { endpoint })).status, 502);
    st = await (await post('/api/push/status', { endpoint })).json();
    assert.equal(st.subscribed, false);
  } finally { await s.stop(); rx.close(); }
});

test('Selbstüberwachung: fehlende Messwerte melden, einmal pro Tag', async () => {
  const got = [];
  const rx = http.createServer((req, res) => { req.resume(); req.on('end', () => { got.push(req.url); res.writeHead(201); res.end(); }); });
  await new Promise(r => rx.listen(0, '127.0.0.1', r));
  const s = await boot('good', 18795, { AFC_PUSH_TEST_URL: `http://127.0.0.1:${rx.address().port}`, AFC_HEALTH_GRACE_MIN: '0', AFC_SMN_URL: 'http://127.0.0.1:9' });
  try {
    const H = { 'Content-Type': 'application/json', 'X-AFC-Client': 'test-client-0001' };
    const post = (u, b) => fetch(s.base + u, { method: 'POST', headers: H, body: JSON.stringify(b) });
    const ua = crypto.createECDH('prime256v1'); ua.generateKeys();
    const keys = { p256dh: ua.getPublicKey().toString('base64url'), auth: crypto.randomBytes(16).toString('base64url') };
    await post('/api/push/subscribe', { subscription: { endpoint: 'https://web.push.apple.com/QHealth', keys }, prefs: {} });
    const stat = await (await fetch(s.base + '/api/status')).json();
    assert.deepEqual(stat.problems.map(p => p.id), ['obs']);
    assert.equal((await (await post('/api/push/run', { phase: 'health', hour: 12 })).json()).sent, 1);
    assert.equal((await (await post('/api/push/run', { phase: 'health', hour: 12 })).json()).sent, 0);
    assert.equal((await (await post('/api/push/run', { phase: 'health', hour: 23 })).json()).sent, 0);   // nachts nie
    await post('/api/push/subscribe', { subscription: { endpoint: 'https://web.push.apple.com/QHealth2', keys }, prefs: { health: false } });
    assert.equal((await (await post('/api/push/run', { phase: 'health', hour: 12 })).json()).sent, 0);
  } finally { await s.stop(); rx.close(); }
});

test('Regenradar von MeteoSchweiz über den eigenen Server, Webcam-Adressen geprüft', async () => {
  const s = await boot('good', 18799);
  try {
    const r = await fetch(s.base + '/api/radar');
    assert.equal(r.status, 200, s.log());
    const j = await r.json();
    assert.equal(j.ok, true);
    assert.equal(j.source, 'MeteoSchweiz');
    assert.equal(j.frames.length, 3);
    assert.equal(j.frames[2] - j.frames[1], 600);
    const ts = j.frames.at(-1);
    const t = await fetch(`${s.base}/api/radar/${ts}/9/267/181.png`);
    assert.equal(t.status, 200, s.log());
    assert.equal(t.headers.get('content-type'), 'image/png');
    const buf = Buffer.from(await t.arrayBuffer());
    assert.equal(buf.subarray(1, 4).toString(), 'PNG');
    assert.equal((await fetch(`${s.base}/api/radar/${ts}/13/66/45.png`)).status, 400);     // höchstens Zoom 12
    assert.equal((await fetch(`${s.base}/api/radar/${ts}/7/200/45.png`)).status, 400);     // ausserhalb des Rasters
    assert.equal((await fetch(`${s.base}/api/radar/1000000000/7/66/45.png`)).status, 404); // altes Bild
    assert.equal((await fetch(`${s.base}/api/radar/${ts}/3/0/0.png`)).status, 200);        // weit weg: leere Kachel
    // Regen in der Nähe von Interlaken: Zelle rund 25 km nordwestlich, auch vor 20 Minuten
    const n = await (await fetch(`${s.base}/api/radar/near?lat=46.686&lon=7.863&r=40`)).json();
    assert.equal(n.ok, true, JSON.stringify(n));
    assert.ok(n.now && n.now.d > 15 && n.now.d < 30, JSON.stringify(n));
    assert.ok(n.now.deg > 270 && n.now.deg < 360, JSON.stringify(n));
    assert.ok(n.before, JSON.stringify(n));
    assert.equal((await fetch(`${s.base}/api/radar/near?lat=40&lon=7`)).status, 400);
    for (const bad of ['http://example.com/a.jpg', 'https://127.0.0.1/a.jpg', 'https://localhost/a.jpg', 'https://192.168.1.10/cam.jpg', 'https://user:pw@example.com/a.jpg', 'https://example.com:8080/a.jpg']) {
      assert.equal((await fetch(s.base + '/api/camimg?u=' + encodeURIComponent(bad))).status, 400, bad);
    }
  } finally { await s.stop(); }
});

test('Schrift vom eigenen Server, keine Verbindung zu Google', async () => {
  const s = await boot('good', 18843);
  try {
    const css = await fetch(s.base + '/vendor/fonts/fonts.css');
    assert.equal(css.status, 200);
    const urls = [...(await css.text()).matchAll(/url\((\/vendor\/fonts\/[a-z0-9-]+\.woff2)\)/g)].map(m => m[1]);
    assert.equal(urls.length, 16);   // Instrument Sans (2, Hausschrift) + Barlow (14, für Quellen und Datenschutz)
    assert.ok(urls.includes('/vendor/fonts/instrument-sans-latin.woff2'));
    const f = await fetch(s.base + urls[0]);
    assert.equal(f.status, 200); assert.equal(f.headers.get('content-type'), 'font/woff2');
    const home = await fetch(s.base + '/');
    assert.doesNotMatch(await home.text(), /fonts\.googleapis|fonts\.gstatic/);
    assert.doesNotMatch(home.headers.get('content-security-policy') || '', /google/);
  } finally { await s.stop(); }
});

test('Neustart mit frischer Prognose holt nichts neu bei Open-Meteo (Kontingent sparen)', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'afc-snap-'));
  const a = await boot('good', 18791, { AFC_DATA_DIR: dir });
  for (let i = 0; i < 80 && !(fs.existsSync(path.join(dir, 'raw.json')) && fs.existsSync(path.join(dir, 'windgrid.json'))); i++) await new Promise(r => setTimeout(r, 250));
  await a.stop();
  const b = await boot('good', 18792, { AFC_DATA_DIR: dir });
  try {
    await new Promise(r => setTimeout(r, 1500));
    const om = b.mock.state.hits.filter(p => p.startsWith('/v1/'));
    assert.deepEqual(om, [], 'keine Open-Meteo-Abrufe nach dem Neustart');
    const plan = await (await fetch(b.base + '/api/plan')).json();
    assert.equal(plan.sources.forecast.ok, true); assert.equal(plan.sources.forecast.error, null);
    assert.equal(plan.sources.pressure.ok, true); assert.equal(plan.sources.ecmwf.ok, true);
  } finally { await b.stop(); }
});

test('Nachlernen aus den letzten Tagen füllt Föhn- und Bise-Daten', async () => {
  const s = await boot('good', 18797, { AFC_BACKFILL: '1' });
  try {
    let st;
    for (let i = 0; i < 60; i++) {
      st = await (await fetch(s.base + '/api/status')).json();
      if (st.backfill) break;
      await new Promise(r => setTimeout(r, 250));
    }
    assert.ok(st.backfill, s.log());
    assert.equal(st.backfill.ok, true, JSON.stringify(st.backfill));
    assert.ok(st.backfill.obs > 24 && st.backfill.fc > 24, JSON.stringify(st.backfill));
    assert.ok(st.pressure.bise.n > 0, JSON.stringify(st.pressure));
  } finally { await s.stop(); }
});

test('Bezahlte Version: nicht-kommerzielle Quellen aus, Quellenseite öffentlich', async () => {
  const s = await boot('good', 18841, { AFC_KOMMERZIELL: '1' });
  try {
    const q = await fetch(s.base + '/quellen');
    assert.equal(q.status, 200);
    assert.match(await q.text(), /Open-Meteo/);
    const st = await (await fetch(s.base + '/api/auth/state')).json();
    assert.equal(st.src.commercial, true);
    assert.equal(st.src.kk7, false);
    assert.equal(st.src.radar, true);                                   // Radar MeteoSchweiz: auch kommerziell erlaubt
    assert.equal((await fetch(s.base + '/api/radar')).status, 200);
    assert.equal((await fetch(s.base + '/api/camimg?u=' + encodeURIComponent('https://example.com/cam.jpg'))).status, 410);
    assert.doesNotMatch((await fetch(s.base + '/')).headers.get('content-security-policy') || '', /kk7/);
  } finally { await s.stop(); }
});

test('Startseite mit Warteliste: öffentlich, Eintrag, doppelt = gleicher Platz, ungültig = 400', async () => {
  const s = await boot('good', 18795);
  try {
    const g = await fetch(s.base + '/start?von=abc123'); assert.equal(g.status, 200); const h = await g.text();
    assert.match(h, /Auf die Warteliste/); assert.match(h, /value="abc123"/);
    const post = body => fetch(s.base + '/start', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body });
    const a = await post('email=eins%40test.ch&name=Eins&von=abc123'); assert.equal(a.status, 200); assert.match(await a.text(), /Platz <b>1<\/b>.*Gründerplatz/s);
    const b = await post('email=zwei%40test.ch'); assert.match(await b.text(), /Platz <b>2<\/b>/);
    const c = await post('email=EINS%40test.ch'); assert.match(await c.text(), /Platz <b>1<\/b>/);
    const d = await post('email=kaputt'); assert.equal(d.status, 400); assert.match(await d.text(), /gültige E-Mail/);
    const e = await post('email=bot%40test.ch&website=x'); assert.equal(e.status, 200);
    assert.match(await (await fetch(s.base + '/start')).text(), /Noch <b>298<\/b> frei/, 'Bot zählt nicht');
  } finally { await s.stop(); }
});
