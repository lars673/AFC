// AFC Go auf dem Server: IGC-Datei zum Flug (hochladen, herunterladen, löschen), «Verstanden» für den Hinweis
// und wer AFC Go schon sieht (zuerst nur Admins und die iPhone-App, AFC_GO=1 für alle).
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { startMock } from './mock-upstream.js';

const IGC = ['AXXXAFCGo', 'HFDTEDATE:181226,01', 'HFPLTPILOTINCHARGE:Test', 'HFALGALTGPS:GEO', 'HFALPALTPRESSURE:ISA',
  'B1200004638663N00738955EA0228002279', 'B1200014638664N00738956EA0228102280', 'B1200024638665N00738957EA0228202281', ''].join('\r\n');

test('AFC Go: IGC-Datei zum Flug, Löschen mit Flug und Konto, «Verstanden» für den Hinweis', async () => {
  const mock = await startMock('good');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'afc-go-'));
  const port = 18861, base = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, ['server.js'], { cwd: path.resolve(import.meta.dirname, '..'), env: { ...process.env, PORT: String(port), AFC_DATA_DIR: dir, AFC_OPENMETEO_URL: mock.url, AFC_SMN_URL: mock.url, AFC_STATION_META_URL: mock.url + '/meta_stations.csv', AFC_UPDATE_CHECK: '0', AFC_AIRSPACE_URL: mock.url, AFC_OBSTACLE_URL: mock.url + '/ch.bazl.luftfahrthindernis/luftfahrthindernis/luftfahrthindernis_4326.kmz', AFC_BACKUP_DIR: '', XPC_SERVICE_NAME: '', AFC_AUTOSTART: '' }, stdio: 'ignore' });
  const H = { 'X-AFC-Client': 'testgeraet-12345' };
  const json = async (method, p, body, cookie) => {
    const r = await fetch(base + p, { method, headers: { ...H, 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const set = r.headers.get('set-cookie');
    return { status: r.status, json: await r.json().catch(() => null), cookie: set ? set.split(';')[0] : null };
  };
  const igc = (method, id, text, cookie, headers = H) => fetch(`${base}/api/logbook/igc/${id}`, { method, headers: { ...headers, 'Content-Type': 'text/plain', ...(cookie ? { Cookie: cookie } : {}) }, body: text });
  try {
    for (let i = 0; i < 80; i++) { try { if ((await fetch(base + '/api/plan')).status === 200) break; } catch {} await new Promise(r => setTimeout(r, 250)); }

    // Module der Flugkarte werden ausgeliefert
    for (const f of ['/go.js', '/go-lib.js', '/pano.js', '/go-demo.js', '/go-upload.js']) {
      const r = await fetch(base + f);
      assert.equal(r.status, 200, f);
      assert.match(r.headers.get('content-type'), /javascript/);
    }
    { const r = await fetch(base + '/go.css'); assert.equal(r.status, 200); assert.match(r.headers.get('content-type'), /text\/css/); }

    // IGC zum Flug: hochladen, gleicher Text zurück, als Datei mit Datum und Flug-Nummer
    assert.equal((await json('PUT', '/api/logbook/flight/g1', { date: '2026-12-18', siteName: 'Niesen', durMin: 42 })).status, 200);
    let r = await igc('PUT', 'g1', IGC);
    assert.equal(r.status, 200);
    const up = await r.json();
    assert.equal(up.ok, true);
    assert.equal(up.size, Buffer.byteLength(IGC));
    r = await igc('GET', 'g1');
    assert.equal(r.status, 200);
    assert.equal(await r.text(), IGC);
    assert.match(r.headers.get('content-disposition'), /attachment; filename="AFC-2026-12-18-g1\.igc"/);
    assert.equal((await json('GET', '/api/logbook')).json.flights.find(f => f.id === 'g1').igc, true, 'Flugbuch weiss, dass es die Datei gibt');
    // nochmals hochladen ersetzt die Datei
    const IGC2 = IGC + 'B1200034638666N00738958EA0228302282\r\n';
    assert.equal((await igc('PUT', 'g1', IGC2)).status, 200);
    assert.equal(await (await igc('GET', 'g1')).text(), IGC2);
    // gepackt gespeichert
    { const d = new DatabaseSync(path.join(dir, 'afc.sqlite')); const row = d.prepare("SELECT gz, size FROM igc_files WHERE flight_id='g1'").get(); d.close(); assert.equal(row.gz[0], 0x1f); assert.equal(row.gz[1], 0x8b); assert.equal(row.size, Buffer.byteLength(IGC2)); }

    // keine IGC-Datei, unbekannter Flug, zu gross, ohne Gerätekennung
    assert.equal((await igc('PUT', 'g1', 'Hallo Welt\r\nHFDTE181226\r\n')).status, 400);
    assert.equal((await igc('PUT', 'gibtsnicht', IGC)).status, 404);
    assert.equal((await igc('GET', 'gibtsnicht')).status, 404);
    assert.equal((await igc('PUT', 'g1', IGC + 'X'.repeat(5 * 1024 * 1024))).status, 413);
    assert.equal((await igc('PUT', 'g1', IGC, null, {})).status, 400);
    assert.equal(await (await igc('GET', 'g1')).text(), IGC2, 'abgelehnte Versuche ändern nichts');

    // nur die Datei löschen, dann Flug mit Datei löschen
    assert.equal((await json('PUT', '/api/logbook/flight/g2', { date: '2026-12-18', siteName: 'Niesen', durMin: 20 })).status, 200);
    assert.equal((await igc('PUT', 'g2', IGC)).status, 200);
    assert.equal((await igc('DELETE', 'g2')).status, 200);
    assert.equal((await igc('GET', 'g2')).status, 404);
    { const g2 = (await json('GET', '/api/logbook')).json.flights.find(f => f.id === 'g2'); assert.ok(g2, 'Flug bleibt'); assert.equal(g2.igc, undefined); }
    assert.equal((await json('DELETE', '/api/logbook/flight/g1')).status, 200);
    assert.equal((await igc('GET', 'g1')).status, 404, 'Datei geht mit dem Flug');

    // erstes Konto übernimmt Flüge samt IGC-Dateien
    assert.equal((await json('PUT', '/api/logbook/flight/g3', { date: '2026-12-19', siteName: 'Niesen', durMin: 30 })).status, 200);
    assert.equal((await igc('PUT', 'g3', IGC)).status, 200);
    const ad = await json('POST', '/api/auth/setup', { name: 'Lars', email: 'lars@test.ch', password: 'Niesen-Soaring' });
    assert.equal(ad.status, 200);
    const A = ad.cookie;
    assert.equal(ad.json.goOk, null, 'Hinweis noch nicht bestätigt');
    r = await igc('GET', 'g3', null, A);
    assert.equal(r.status, 200);
    assert.equal(await r.text(), IGC);

    // «Verstanden» für den Hinweis «AFC Go ist kein Fluginstrument»
    assert.equal((await json('POST', '/api/me/go-ok', { v: 'alt' }, A)).status, 409);
    const ok = await json('POST', '/api/me/go-ok', { v: '2026-12' }, A);
    assert.equal(ok.status, 200);
    assert.equal(ok.json.goOk.v, '2026-12');
    assert.ok(Date.parse(ok.json.goOk.at) > Date.now() - 60000);
    assert.equal((await json('GET', '/api/me', null, A)).json.goOk.v, '2026-12');

    // Konto löschen nimmt die IGC-Dateien mit
    assert.equal((await json('DELETE', '/api/me', { password: 'Niesen-Soaring' }, A)).status, 200);
    { const d = new DatabaseSync(path.join(dir, 'afc.sqlite')); const n = d.prepare('SELECT COUNT(*) n FROM igc_files').get().n; d.close(); assert.equal(n, 0); }
  } finally {
    child.kill();
    await mock.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

/** Server mit Mock-Daten starten; json(method, pfad, body, cookie) wie oben. */
async function serve(port, env = {}) {
  const mock = await startMock('good');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'afc-go-'));
  const base = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, ['server.js'], { cwd: path.resolve(import.meta.dirname, '..'), env: { ...process.env, PORT: String(port), AFC_DATA_DIR: dir, AFC_OPENMETEO_URL: mock.url, AFC_SMN_URL: mock.url, AFC_STATION_META_URL: mock.url + '/meta_stations.csv', AFC_UPDATE_CHECK: '0', AFC_AIRSPACE_URL: mock.url, AFC_OBSTACLE_URL: mock.url + '/ch.bazl.luftfahrthindernis/luftfahrthindernis/luftfahrthindernis_4326.kmz', AFC_BACKUP_DIR: '', XPC_SERVICE_NAME: '', AFC_AUTOSTART: '', AFC_GO: '', ...env }, stdio: 'ignore' });
  const json = async (method, p, body, cookie) => {
    const r = await fetch(base + p, { method, headers: { 'X-AFC-Client': 'testgeraet-12345', 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const set = r.headers.get('set-cookie');
    return { status: r.status, json: await r.json().catch(() => null), cookie: set ? set.split(';')[0] : null };
  };
  for (let i = 0; i < 80; i++) { try { if ((await fetch(base + '/api/plan')).status === 200) break; } catch {} await new Promise(r => setTimeout(r, 250)); }
  return { json, stop: async () => { const gone = new Promise(r => child.once('exit', r)); child.kill(); await gone; await mock.close(); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } };
}

test('AFC Go zuerst nur für Admins (und in der iPhone-App), Tester sehen weiter «Flugtag»; AFC_GO=1 schaltet es für alle ein', async () => {
  for (const [port, env, pilot] of [[18862, {}, false], [18863, { AFC_GO: '1' }, true]]) {
    const s = await serve(port, env);
    try {
      const ad = await s.json('POST', '/api/auth/setup', { name: 'Lars', email: 'lars@test.ch', password: 'Niesen-Soaring' });
      assert.equal(ad.status, 200);
      assert.equal((await s.json('GET', '/api/me', null, ad.cookie)).json.go, true, 'Admin sieht AFC Go');
      const inv = await s.json('POST', '/api/admin/invite', { note: 'Beat' }, ad.cookie);
      assert.equal(inv.status, 200);
      const be = await s.json('POST', '/api/auth/register', { invite: inv.json.code, name: 'Beat', email: 'beat@test.ch', password: 'Grindelwald-1', terms: 'on' });
      assert.equal(be.status, 200);
      assert.equal((await s.json('GET', '/api/me', null, be.cookie)).json.go, pilot, env.AFC_GO ? 'mit AFC_GO=1 sehen es alle' : 'Tester sehen zuerst «Flugtag»');
    } finally { await s.stop(); }
  }
});
