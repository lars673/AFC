// Routen 2.0: Aufgabenformat (lib/task.js) und mehrteilige Routen (planTask in lib/route.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { normTask, optimizedDistance, faiCheck, shapeTask, sketchToTask, toXctsk, toXctskQr, fromXctskQr, toGpx, toCup, encodeTask, decodeTask, taskProgress, dist, move } from '../lib/task.js';
import { planRoute, planTask } from '../lib/route.js';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startMock } from './mock-upstream.js';

const NIEDERHORN = { lat: 46.7106, lon: 7.7712, name: 'Niederhorn', alt: 1950 };

test('Aufgabe: vereinheitlichen, Runde schliesst sich, Unsinn fällt weg', () => {
  assert.equal(normTask(null), null);
  assert.equal(normTask({ pts: [{ lat: 46.7, lon: 7.7 }] }), null, 'ein Punkt ist keine Aufgabe');
  const t = normTask({ kind: 'dreieck', pts: [NIEDERHORN, { lat: 46.8, lon: 7.9 }, { lat: 46.65, lon: 7.95, r: 'x' }], name: '<b>Test</b>' });
  assert.equal(t.pts.length, 4, 'Dreieck endet wieder am Start');
  assert.deepEqual([t.pts[3].lat, t.pts[3].lon], [NIEDERHORN.lat, NIEDERHORN.lon]);
  assert.equal(t.pts[2].r, 400, 'unbrauchbarer Radius -> Standard');
  assert.equal(t.name, 'bTest/b', 'keine spitzen Klammern im Namen');
  assert.equal(normTask({ kind: 'quatsch', pts: [NIEDERHORN, { lat: 46.8, lon: 7.9 }] }).kind, 'frei');
  assert.equal(normTask({ pts: [NIEDERHORN, { lat: 'a', lon: 7 }, { lat: 46.8, lon: 7.9 }] }).pts.length, 2);
});

test('Aufgabe: optimierte Distanz ist kürzer als über die Mittelpunkte', () => {
  const t = normTask({ kind: 'ab', pts: [NIEDERHORN, { ...move(NIEDERHORN, 90, 10000), r: 2000 }, { ...move(NIEDERHORN, 0, 0.1), r: 400 }] });
  const o = optimizedDistance(t);
  assert.ok(o.centerM > 19900 && o.centerM < 20100, 'Mitte ' + o.centerM);
  assert.ok(o.m < o.centerM - 3500 && o.m > o.centerM - 4500, `optimiert ${o.m} (zwei Mal 2 km weniger)`);
  assert.equal(o.legs.length, 2);
});

test('Aufgabe: FAI-Prüfung und Dreieck aus einer Richtung', () => {
  const fai = shapeTask('fai', NIEDERHORN, 60, 15);
  assert.equal(fai.kind, 'fai');
  assert.equal(fai.pts.length, 4);
  assert.equal(faiCheck(fai).ok, true, JSON.stringify(faiCheck(fai)));
  const flach = normTask({ kind: 'dreieck', pts: [NIEDERHORN, move(NIEDERHORN, 90, 20000), move(NIEDERHORN, 95, 18000)] });
  assert.equal(faiCheck(flach).ok, false);
  assert.match(faiCheck(flach).text, /28 %/);
  const hin = shapeTask('hin', NIEDERHORN, 45, 12);
  assert.ok(Math.abs(optimizedDistance(hin).centerM - 24000) < 50);
});

test('Skizze: aus einer krummen Linie werden wenige Wendepunkte, nahe Plätze geben den Namen', () => {
  const a = NIEDERHORN, b = move(a, 90, 12000), c = move(b, 20, 10000);
  const line = [];
  for (let i = 0; i <= 40; i++) { const p = move(a, 90, 12000 * i / 40); line.push([p.lat + Math.sin(i) * 0.0004, p.lon]); }
  for (let i = 1; i <= 40; i++) { const p = move(b, 20, 10000 * i / 40); line.push([p.lat, p.lon + Math.cos(i) * 0.0004]); }
  const places = [{ ...move(c, 200, 600), name: 'Landeplatz Ziel', alt: 600 }];
  const t = sketchToTask(line, places);
  assert.equal(t.pts.length, 3, t.pts.map(p => p.name).join(','));
  assert.ok(dist(t.pts[1], b) < 1200, 'Knick erkannt');
  assert.equal(t.pts[2].name, 'Landeplatz Ziel');
  assert.equal(t.pts[2].alt, 600);
  // geschlossene Skizze -> Runde
  const ring = [];
  for (let i = 0; i <= 90; i++) { const ang = i / 90 * 2 * Math.PI; ring.push([a.lat + Math.sin(ang) * 0.08, a.lon + (1 - Math.cos(ang)) * 0.11]); }
  const r = sketchToTask(ring, []);
  assert.ok(['fai', 'dreieck'].includes(r.kind), r.kind);
  assert.equal(r.pts.length, 4);
  assert.equal(sketchToTask([[46.7, 7.7], [46.7001, 7.7]]), null, 'zu kurz');
});

test('Export: XCTrack-Datei, QR-Code hin und zurück, GPX, SeeYou, Link', () => {
  const t = normTask({ kind: 'ab', pts: [NIEDERHORN, { lat: 46.66, lon: 7.95, name: 'Schynige Platte', r: 1000 }, { lat: 46.6865, lon: 7.8638, name: 'Lehn', alt: 570 }] });
  const x = toXctsk(t);
  assert.equal(x.version, 1);
  assert.deepEqual(x.turnpoints.map(tp => tp.type), ['TAKEOFF', 'SSS', 'ESS']);
  assert.equal(x.turnpoints[1].radius, 1000);
  const qr = toXctskQr(t);
  assert.match(qr, /^XCTSK:\{"taskType":"CLASSIC","version":2,/);
  const back = fromXctskQr(qr);
  assert.equal(back.pts.length, 3);
  back.pts.forEach((p, i) => { assert.ok(Math.abs(p.lat - t.pts[i].lat) < 2e-5 && Math.abs(p.lon - t.pts[i].lon) < 2e-5); assert.equal(p.r, x.turnpoints[i].radius); });
  assert.equal(back.pts[2].alt, 570);
  assert.equal(fromXctskQr(JSON.stringify(x)).pts.length, 3, 'auch die Datei (Version 1)');
  assert.equal(fromXctskQr('kaputt'), null);
  // bekanntes Beispiel aus der XCTrack-Beschreibung: z = lon, lat, alt, radius
  const known = fromXctskQr('XCTSK:{"taskType":"CLASSIC","version":2,"t":[{"z":"{v~a@wa{mGgkA_X","n":"D01"}]}');
  assert.equal(known, null, 'ein Punkt allein ist keine Aufgabe');
  const gpx = toGpx(t);
  assert.match(gpx, /<rtept lat="46.66" lon="7.95"><name>Schynige Platte<\/name><\/rtept>/);
  const cup = toCup(t);
  assert.match(cup, /"Niederhorn","WP0",CH,4642\.636N,00746\.272E,1950m/);
  assert.match(cup, /-----Related Tasks-----/);
  const link = encodeTask(t), dec = decodeTask(link);
  assert.equal(dec.pts.length, 3); assert.equal(dec.pts[1].name, 'Schynige Platte'); assert.equal(dec.pts[1].r, 1000);
  assert.ok(link.length < 120, link);
});

test('Im Flug: Wendepunkt gilt im Ring als erreicht, Rest-Distanz sinkt', () => {
  const t = normTask({ kind: 'ab', pts: [NIEDERHORN, { ...move(NIEDERHORN, 90, 10000), r: 1000, name: 'WP' }, { ...move(NIEDERHORN, 90, 20000), name: 'Ziel' }] });
  const p0 = taskProgress(t, move(NIEDERHORN, 90, 2000));
  assert.equal(p0.next, 1); assert.ok(Math.abs(p0.tgtM - 7000) < 50, p0.tgtM); assert.ok(Math.abs(p0.restM - 17000) < 80);
  const p1 = taskProgress(t, move(NIEDERHORN, 90, 9300), p0);
  assert.equal(p1.next, 2); assert.deepEqual(p1.reached, [1]);
  const p2 = taskProgress(t, move(NIEDERHORN, 90, 19900), p1);
  assert.equal(p2.done, true);
});

// Testfeld: 500-m-Raster, Gelände 1000 m, gute Thermik bis 3000 m
function feld(nx = 80, ny = 60) {
  const N = nx * ny;
  return { la0: 46.6, lo0: 7.6, dla: 0.0045, dlo: 0.0065, nx, ny, q: new Float32Array(N).fill(0.6), top: new Float32Array(N).fill(3000), ground: new Float32Array(N).fill(1000), u: new Float32Array(N), v: new Float32Array(N), wstar: new Float32Array(N).fill(1.8), needH: new Float32Array(N).fill(1300) };
}
const at = (F, x, y) => ({ lat: F.la0 + y * F.dla, lon: F.lo0 + x * F.dlo });

test('Routen 2.0: Dreieck Abschnitt für Abschnitt, Uhrzeit und Höhe laufen weiter', () => {
  const F = feld();
  const task = normTask({ kind: 'dreieck', pts: [{ ...at(F, 10, 10), alt: 1800, name: 'Start' }, { ...at(F, 60, 15), name: 'Ost' }, { ...at(F, 35, 50), name: 'Nord' }] });
  const r = planTask(F, task, { startHour: 11, later: [F, F, F, F] });
  assert.equal(r.ok, true, r.reason);
  assert.equal(r.legs.length, 3);
  assert.ok(r.legs.every(l => l.ok && l.distKm > 5), JSON.stringify(r.legs));
  assert.ok(r.legs[1].eta > r.legs[0].eta && r.legs[2].eta > r.legs[1].eta, 'Ankunftszeiten steigen');
  assert.ok(Math.abs(r.landHour - (11 + r.hours)) < 0.06);
  assert.equal(r.path.length, r.heights.length); assert.equal(r.path.length, r.times.length); assert.equal(r.profile.length, r.path.length);
  for (let i = 1; i < r.times.length; i++) assert.ok(r.times[i] >= r.times[i - 1] - 1e-9, 'Zeit läuft vorwärts');
  for (let i = 1; i < r.profile.length; i++) assert.ok(r.profile[i].km >= r.profile[i - 1].km, 'Profil-km steigen');
  assert.ok(Math.abs(r.profile[r.profile.length - 1].km - r.distKm) < 1.5, `${r.profile[r.profile.length - 1].km} vs ${r.distKm}`);
  assert.ok(dist(r.path[r.path.length - 1], task.pts[0]) < 800, 'endet beim Start');
  assert.deepEqual(r.end, r.path[r.path.length - 1]);
});

test('Routen 2.0: Ring um den Wendepunkt kürzt den Weg', () => {
  const F = feld();
  const A = at(F, 5, 30), B = at(F, 70, 30);
  const eng = planRoute(F, [A.lat, A.lon], [B.lat, B.lon], { startAlt: 1800 });
  const ring = planRoute(F, [A.lat, A.lon], [B.lat, B.lon], { startAlt: 1800, goalR: 3000 });
  assert.equal(eng.ok, true); assert.equal(ring.ok, true);
  assert.ok(ring.distKm < eng.distKm - 2, `${ring.distKm} < ${eng.distKm}`);
});

test('Routen 2.0: unter einem Kabel wird nicht durchgeflogen', () => {
  const F = feld(80, 30);
  F.top.fill(1700); F.q.fill(0); F.wstar.fill(0);   // reiner Gleitflug ab 3200 m
  const N = F.nx * F.ny, obst = new Float32Array(N).fill(NaN);
  // Kabel quer über das Tal bei x = 40 bis 2100 m ü. M., mit Lücke bei y = 5 (dort nur 1200 m)
  for (let y = 0; y < F.ny; y++) obst[y * F.nx + 40] = y === 5 ? 1200 : 2100;
  const A = at(F, 25, 20), B = at(F, 55, 20);
  const ohne = planRoute(F, [A.lat, A.lon], [B.lat, B.lon], { startAlt: 3200, glide: 9 });
  assert.equal(ohne.ok, true, ohne.reason);
  const xOf = k => k % F.nx;
  const mit = planRoute(F, [A.lat, A.lon], [B.lat, B.lon], { startAlt: 3200, glide: 9, obst });
  assert.equal(mit.ok, true, mit.reason);
  mit.cells.forEach((k, i) => { if (xOf(k) === 40) assert.ok(mit.heights[i] >= obst[k] + 100, `über dem Kabel: ${mit.heights[i]} bei ${obst[k]}`); });
  // überall Kabel bis 3300 m und kein Steigen: keine Route
  for (let y = 0; y < F.ny; y++) obst[y * F.nx + 40] = 3300;
  assert.equal(planRoute(F, [A.lat, A.lon], [B.lat, B.lon], { startAlt: 3200, glide: 9, obst }).ok, false);
});

test('Routen 2.0: scheitert ein Abschnitt, sagt die Antwort welcher', () => {
  const F = feld();
  for (let y = 0; y < F.ny; y++) F.ground[y * F.nx + 50] = 3500;   // unüberwindbare Wand
  const task = normTask({ kind: 'frei', pts: [{ ...at(F, 5, 10), alt: 1800, name: 'Start' }, { ...at(F, 30, 30), name: 'Mitte' }, { ...at(F, 70, 30), name: 'Hinter der Wand' }] });
  const r = planTask(F, task, { startHour: 11 });
  assert.equal(r.ok, false);
  assert.equal(r.failedLeg, 2);
  assert.match(r.reason, /Abschnitt 2 \(Mitte → Hinter der Wand\)/);
  assert.equal(r.legs[0].ok, true);
});

async function serve(port, env = {}) {
  const mock = await startMock('good');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'afc-rt-'));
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

test('Routen speichern im Konto: nur eigene, geprüft, gelöscht mit dem Konto', async () => {
  const s = await serve(18947);
  try {
    assert.equal((await fetch('http://127.0.0.1:18947/task.js')).status, 200, 'Modul wird ausgeliefert');
    assert.equal((await s.json('GET', '/api/me/routen')).status, 401);
    const A = (await s.json('POST', '/api/auth/setup', { name: 'Lars', email: 'lars@test.ch', password: 'Niesen-Soaring' })).cookie;
    const t = { kind: 'dreieck', name: 'Hausrunde', pts: [NIEDERHORN, { lat: 46.75, lon: 7.9 }, { lat: 46.68, lon: 7.95 }] };
    const put = await s.json('PUT', '/api/me/routen/rt-abc123', t, A);
    assert.equal(put.status, 200);
    assert.equal(put.json.pts.length, 4, 'geschlossen');
    assert.equal((await s.json('PUT', '/api/me/routen/rt-abc123', { ...t, name: 'Hausrunde 2' }, A)).status, 200);
    assert.equal((await s.json('PUT', '/api/me/routen/x', t, A)).status, 404, 'zu kurze Kennung');
    assert.equal((await s.json('PUT', '/api/me/routen/rt-kaputt', { pts: [] }, A)).status, 400);
    const list = await s.json('GET', '/api/me/routen', null, A);
    assert.deepEqual(list.json.items.map(x => x.name), ['Hausrunde 2']);
    const inv = await s.json('POST', '/api/admin/invite', { note: 'Beat' }, A);
    const B = (await s.json('POST', '/api/auth/register', { invite: inv.json.code, name: 'Beat', email: 'beat@test.ch', password: 'Grindelwald-1', terms: 'on' })).cookie;
    assert.deepEqual((await s.json('GET', '/api/me/routen', null, B)).json.items, [], 'fremde Routen sieht niemand');
    assert.equal((await s.json('DELETE', '/api/me/routen/rt-abc123', null, B)).status, 200);
    assert.equal((await s.json('GET', '/api/me/routen', null, A)).json.items.length, 1, 'Beat kann Lars nichts löschen');
    assert.equal((await s.json('GET', '/api/me/export', null, A)).json.routen.length, 1, 'gehört zu «Meine Daten»');
    assert.equal((await s.json('DELETE', '/api/me/routen/rt-abc123', null, A)).status, 200);
    assert.equal((await s.json('GET', '/api/me/routen', null, A)).json.items.length, 0);
  } finally { await s.stop(); }
});
