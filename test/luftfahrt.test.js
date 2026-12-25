// Luftfahrtdaten: ganze Schweiz, Prüfungen, Ausfälle und beschädigte Dateien. Ein schlechter Abruf ersetzt nie den letzten guten Stand.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { DatabaseSync } from 'node:sqlite';
import { startMock, makeZip, MOCK_AIXM, MOCK_SHV, MOCK_SHV_WILD, MOCK_OBST_KML } from './mock-upstream.js';
import { luftZustand, giltZwischen, pruefeEintraege, ablehnung, unterschied, regionen } from '../lib/luftstatus.js';
import { parseShv, shvHoehe } from '../lib/shvluft.js';
import { parseObstacleAixm } from '../lib/obstacles.js';

const H = 3600000, now = Date.parse('2026-12-22T12:00:00Z'), vor = h => new Date(now - h * H).toISOString();

test('Alter: fehlt, veraltet und Datenstand des Anbieters', () => {
  assert.equal(luftZustand({}, now).state, 'fehlt');
  assert.equal(luftZustand({ at: vor(5), dataAt: vor(10) }, now).state, 'ok');
  assert.equal(luftZustand({ at: vor(49) }, now).state, 'veraltet');
  assert.equal(luftZustand({ at: vor(1), dataAt: vor(200), daily: true }, now).state, 'veraltet', 'BAZL liefert seit Tagen nichts Neues');
  assert.equal(luftZustand({ at: vor(1), dataAt: vor(200) }, now).state, 'ok', 'SHV ändert nur bei Bedarf');
});

test('Gültigkeit: abgelaufen, offen, künftig', () => {
  assert.equal(giltZwischen(undefined, '2026-12-22'), true);
  assert.equal(giltZwischen([[null, '2021-03-24']], '2026-12-22'), false);
  assert.equal(giltZwischen([['2022-03-01', null]], '2026-12-22'), true);
  assert.equal(giltZwischen([['2026-12-30', '2027-01-05']], '2026-12-22'), false);
  assert.equal(giltZwischen([['2026-12-30', '2027-01-05']], '2026-12-22', '2027-01-01'), true);
  assert.equal(giltZwischen([['2026-12-22', '2026-12-22']], '2026-12-22'), true, 'letzter Tag zählt');
});

const punkt = (id, la, lo, x = {}) => ({ id, k: 'pt', h: 30, top: 900, g: [[[la, lo]]], b: [la, lo, la, lo], ...x });
test('Prüfung: fehlende Geometrie, falsche Koordinaten, Duplikate und unmögliche Höhen', () => {
  const a = punkt('a', 46.7, 7.8);
  const r = pruefeEintraege([a, { ...a }, punkt('b', 7.8, 46.7), punkt('c', NaN, 7), { ...a, id: 'd', g: [] }, punkt('e', 46.7, 7.9, { h: -5, top: 99999 })]);
  assert.deepEqual(r.maengel, { geometrie: 1, koordinaten: 2, hoehe: 1, doppelt: 1 });
  assert.deepEqual(r.items.map(x => x.id), ['a', 'e'], 'eine falsche Höhe versteckt das Hindernis nicht');
  assert.equal(r.items[1].h, null); assert.equal(r.items[1].top, null);
  const p = [[46, 7], [46, 8], [47, 8]], air = { id: 'x', p, b: [46, 7, 47, 8], lo: { m: 2000, ref: 'MSL' }, hi: { m: 1000, ref: 'MSL' } };
  const l = pruefeEintraege([air]).items[0];
  assert.deepEqual([l.lo.m, l.lo.ref, l.hi.m], [0, 'AGL', 99999], 'unklare Höhe gilt vom Boden bis unbegrenzt');
});

test('Ablehnung: geschrumpft, Region fehlt, zu wenig beim ersten Abruf', () => {
  const viel = Array.from({ length: 100 }, (_, i) => punkt('i' + i, i < 80 ? 46.8 : 46.0, i < 80 ? 7.6 : 8.7));
  const ok = pruefeEintraege(viel), prev = { count: 100, regions: regionen(viel) };
  assert.equal(ablehnung(ok, prev), null);
  assert.match(ablehnung(pruefeEintraege(viel.slice(0, 60)), prev), /nur noch 60 statt 100/);
  assert.match(ablehnung(pruefeEintraege(viel.slice(0, 85)), prev), /Tessin: nur noch 5 statt 20/);
  assert.match(ablehnung(ok, null, { min: 5000 }), /mindestens 5000/);
  assert.match(ablehnung(ok, null, { min: 50 }), /keine Einträge in: .*Graubünden/);
  assert.match(ablehnung(pruefeEintraege([]), null), /nur 0/);
});

test('Änderungen: neu, geändert, entfernt', () => {
  const a = punkt('a', 46, 7), b = punkt('b', 46, 7);
  assert.deepEqual(unterschied([a, b], [{ ...a, h: 31 }, punkt('c', 46, 7)]), { neu: ['c'], geaendert: ['a'], entfernt: ['b'] });
  assert.deepEqual(unterschied([a, b], [b, { ...a, x: undefined }]), { neu: [], geaendert: [], entfernt: [] }, 'Reihenfolge und leere Felder zählen nicht');
});

test('SHV: Höhen in allen Masssystemen, NOTAM vorsichtig', () => {
  assert.deepEqual(shvHoehe({ Metric: { Alt: { Type: 'm AGL', Altitude: 0 } } }), { m: 0, ref: 'AGL', text: 'Boden' });
  assert.deepEqual(shvHoehe({ Imperial: { Alt: { Type: 'FL', Altitude: 195 } } }, true), { m: 5944, ref: 'MSL', text: 'FL195' });
  assert.deepEqual(shvHoehe({ Imperial: { Alt: { Type: 'ft AGL', Altitude: 1000 } } }), { m: 305, ref: 'AGL', text: '305 m über Grund' });
  assert.equal(shvHoehe({ Metric: { Alt: { Type: 'm STD', Altitude: 3950 } }, Imperial: { Alt: { Type: 'FL', Altitude: 130 } } }, true).text, 'FL130');
  for (const l of [undefined, { Metric: { Alt: { Type: 'NOTAM', Altitude: 0 } } }]) { assert.deepEqual([shvHoehe(l).m, shvHoehe(l).ref], [0, 'AGL']); assert.equal(shvHoehe(l, true).m, 99999); }
  const zwei = shvHoehe({ Metric: { Alt: { Type: 'm QNH', Altitude: 1700 }, Alt2: { Type: 'm AGL', Altitude: 300 } } });
  assert.equal(zwei.m, 1700); assert.equal(zwei.text, '1700 m ü. M. / 300 m über Grund');
});

test('SHV: Arten, HX, DABS, Auslassungen; unbekannte Art gilt als gesperrt', () => {
  const { items, ausgelassen } = parseShv(MOCK_SHV);
  assert.equal(ausgelassen, 1);
  assert.deepEqual(items.map(x => [x.id, x.c, x.k]), [['ctr', 'CTR', 'block'], ['tma', 'D', 'block'], ['gefahr', 'Q', 'warn'], ['alt', 'R', 'block']]);
  assert.equal(items[0].hx, true); assert.equal(items[2].dabs, true); assert.deepEqual(items[3].v, [[null, '2021-03-24']]);
  assert.ok(items[0].p[0][0] > 46 && items[0].p[0][1] < 9, 'Breite zuerst');
  assert.equal(parseShv(MOCK_SHV_WILD, true).items[0].k, 'wild');
  const f = structuredClone(MOCK_SHV.features[0]); f.properties.ASType = 'NEU'; delete f.properties.ASClass;
  assert.equal(parseShv({ type: 'FeatureCollection', features: [f] }).items[0].k, 'block');
  assert.throws(() => parseShv({ error: 'x' }), /GeoJSON/);
});

test('AIXM: Enddatum, inaktive und in der KMZ fehlende Hindernisse; beschädigte Datei wirft', async () => {
  const zip = makeZip('daten.xml', MOCK_AIXM), r = await parseObstacleAixm(zip, new Set(['TEST-1', 'TEST-2', 'TEST-3']));
  assert.deepEqual([r.dataAt, r.total, r.inaktiv], ['2026-12-22T00:17:56', 5, 1]);
  assert.deepEqual([...r.ende], [['TEST-2', '2099-06-30'], ['TEST-3', '2020-01-31']], 'inaktive zählen nicht');
  assert.equal(r.extra.length, 1);
  assert.deepEqual([r.extra[0].id, r.extra[0].t, r.extra[0].h, r.extra[0].top, r.extra[0].g], ['TEST-BAUM', 'Baum oder Wald', 17, 621, [[[46.65, 7.95]]]]);
  await assert.rejects(parseObstacleAixm(zip.subarray(0, 200)));
  await assert.rejects(parseObstacleAixm(makeZip('daten.xml', '<leer/>')), /keine Hindernisse/);
  const kaputt = Buffer.from(zip); kaputt.fill(0xff, 60, 120);
  await assert.rejects(parseObstacleAixm(kaputt));
});

test('Server: Ausfall, beschädigter und geschrumpfter Datensatz lassen den guten Stand stehen, mit echtem Alter', async () => {
  const mock = await startMock('good'), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'afc-luft-')), port = 18871, base = `http://127.0.0.1:${port}`;
  let child = null;
  const start = async () => {
    child = spawn(process.execPath, ['server.js'], { cwd: path.resolve(import.meta.dirname, '..'), env: { ...process.env, PORT: String(port), AFC_DATA_DIR: dir, AFC_OPENMETEO_URL: mock.url, AFC_SMN_URL: mock.url, AFC_SLF_URL: mock.url, AFC_RADAR_STAC: mock.url, AFC_JUNGFRAU_URL: mock.url, AFC_STATION_META_URL: mock.url + '/meta_stations.csv', AFC_UPDATE_CHECK: '0', AFC_FETCH_TIMEOUT_MS: '5000', AFC_AIRSPACE_URL: mock.url, AFC_OBSTACLE_URL: mock.url + '/ch.bazl.luftfahrthindernis/luftfahrthindernis/luftfahrthindernis_4326.kmz', AFC_BACKUP_DIR: '', XPC_SERVICE_NAME: '', AFC_AUTOSTART: '' }, stdio: 'ignore' });
    for (let i = 0; i < 120; i++) { try { const h = await (await fetch(base + '/api/health')).json(); if (h.ingest.obstacles.checkedAt && h.ingest.airspace.checkedAt) return h.ingest; } catch {} await new Promise(r => setTimeout(r, 250)); }
    throw new Error('Server lädt die Luftfahrtdaten nicht');
  };
  const stop = async () => { child.kill('SIGTERM'); await new Promise(r => child.once('exit', r)); };
  const get = async p => { const r = await fetch(base + p); return { status: r.status, json: await r.json() }; };
  // Der gespeicherte Stand wird künstlich älter, damit der nächste Start neu lädt
  const ALT = new Date(Date.now() - 60 * H).toISOString();
  const altern = () => { for (const s of ['airspace', 'obstacles']) { const f = path.join(dir, `luft-${s}.json.gz`), j = JSON.parse(zlib.gunzipSync(fs.readFileSync(f))); j.at = ALT; fs.writeFileSync(f, zlib.gzipSync(JSON.stringify(j))); } };
  const obst = '/api/obstacles?b=46.6,7.7,46.8,8.0';
  try {
    // 1. ohne Daten und Quelle aus: ausdrücklich «fehlt», keine leere Liste
    mock.state.luftAus = true;
    let ing = await start();
    assert.equal(ing.airspace.ok, false); assert.equal(ing.airspace.at, null);
    assert.equal((await get('/api/airspace')).status, 202); assert.equal((await get(obst)).status, 202);
    assert.deepEqual((await get('/api/luft')).json.quellen.map(q => q.state), ['fehlt', 'fehlt']);
    await stop();

    // 2. guter Stand
    mock.state.luftAus = false;
    ing = await start();
    assert.equal(ing.obstacles.count, 4); assert.equal(ing.airspace.version, '2026-12-18T10:09:10');
    const items = (await get(obst)).json.items, id = k => items.find(x => x.id === k);
    assert.equal(id('TEST-2').ende, '2099-06-30');
    assert.equal(id('TEST-3').ende, '2020-01-31', 'überschrittenes Enddatum versteckt nichts');
    assert.ok(id('TEST-BAUM'));
    assert.deepEqual((await get('/api/airspace')).json.items.map(x => x.id), ['ctr', 'tma', 'gefahr', 'wild'], 'abgelaufener Luftraum fehlt');
    assert.ok((await get('/api/luft')).json.quellen.every(q => q.state === 'ok'));
    await stop();

    // 3. Quelle aus: alter Stand bleibt, Alter bleibt echt
    altern(); mock.state.luftAus = true;
    ing = await start();
    assert.equal(ing.airspace.at, ALT); assert.equal(ing.obstacles.at, ALT); assert.ok(ing.airspace.error && ing.obstacles.error);
    assert.equal((await get('/api/airspace')).json.at, ALT); assert.equal((await get(obst)).json.items.length, 4);
    assert.deepEqual((await get('/api/luft')).json.quellen.map(q => q.state), ['veraltet', 'veraltet']);
    await stop();

    // 4. Quelle antwortet, aber unvollständig (SHV) und fast leer (BAZL)
    mock.state.luftAus = false; mock.state.shvAnzahl = 300; mock.state.aixmAus = true;
    mock.state.obstKml = MOCK_OBST_KML.replace(/<Placemark><name>TEST-[23][\s\S]*?<\/Placemark>/g, '');
    ing = await start();
    assert.match(ing.airspace.error, /unvollständig/); assert.match(ing.obstacles.error, /abgelehnt/);
    assert.equal(ing.obstacles.at, ALT); assert.equal((await get(obst)).json.items.length, 4);
    await stop();

    // 5. wieder gut, ein Luftraum geändert, AIXM aus: Enddaten bleiben erhalten
    mock.state.shvAnzahl = null; mock.state.obstKml = MOCK_OBST_KML;
    mock.state.shv = structuredClone(MOCK_SHV); mock.state.shv.features[0].properties.Upper.Metric.Alt.Altitude = 2400;
    ing = await start();
    assert.equal(ing.airspace.error, null); assert.notEqual(ing.airspace.at, ALT);
    assert.deepEqual([ing.airspace.change.neu, ing.airspace.change.geaendert, ing.airspace.change.entfernt], [0, 1, 0]);
    assert.match(ing.obstacles.error, /Enddaten nicht aktualisiert/); assert.notEqual(ing.obstacles.at, ALT);
    const j = (await get(obst)).json.items;
    assert.equal(j.find(x => x.id === 'TEST-2').ende, '2099-06-30'); assert.ok(j.find(x => x.id === 'TEST-BAUM'));
    await stop(); child = null;
    const db = new DatabaseSync(path.join(dir, 'afc.sqlite'));
    const kinds = src => db.prepare('SELECT kind FROM luft_log WHERE src=? ORDER BY id').all(src).map(r => r.kind);
    assert.deepEqual(kinds('airspace'), ['fehler', 'erster', 'fehler', 'fehler', 'geaendert']);
    assert.deepEqual(kinds('obstacles'), ['fehler', 'erster', 'fehler', 'abgelehnt']);
    db.close();
  } finally { if (child) await stop(); await mock.close(); }
});

test('DABS: heute und morgen verlinkt, Quelle und NOTAM-Hinweis sichtbar', async () => {
  const { dabsKarte, dabsZeile } = await import('../lib/luftstatus.js');
  const h = dabsKarte('2026-12-31');
  assert.match(h, /o\/dabs\?today"[\s\S]*31\.12\.[\s\S]*o\/dabs\?tomorrow"[\s\S]*01\.01\./);
  for (const t of [h, dabsZeile()]) assert.match(t, /Quelle: Skyguide/);
  assert.match(h, /ersetzt die NOTAM nicht/);
});
