// AFC Go: Route im Flug (lib/go-task.js) mit dem gemeinsamen Format aus lib/task.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { taskSummary, ringArrival, reachText, parseTaskText, snapPlaces, readActive, planCompare, tpName, tpLabel } from '../lib/go-task.js';
import { normTask, taskProgress, toXctskQr, encodeTask, move, sketchToTask } from '../lib/task.js';

const NIEDERHORN = { lat: 46.7115, lon: 7.7779, name: 'Niederhorn', alt: 1950 };
const tri = () => normTask({ kind: 'fai', pts: [NIEDERHORN, { ...move(NIEDERHORN, 60, 12000), name: 'Brienz' }, { ...move(NIEDERHORN, 120, 12000) }] });

test('Zusammenfassung und Namen', () => {
  const t = tri();
  const s = taskSummary(t);
  assert.equal(s.kind, 'FAI-Dreieck');
  assert.equal(s.tps, 2);
  assert.match(s.text, /^FAI-Dreieck · 3\d km · 2 Wendepunkte$/);
  assert.equal(tpName(t, 0), 'Niederhorn');
  assert.equal(tpName(t, 1), 'Brienz');
  assert.equal(tpName(t, 2), 'Wendepunkt 2');
  assert.deepEqual(t.pts.map((_, i) => tpLabel(t, i)), ['S', '1', '2', 'S']);
  const ab = normTask({ kind: 'ab', pts: [{ lat: 46.7, lon: 7.8 }, { lat: 46.8, lon: 7.9 }] });
  assert.equal(tpName(ab, 1), 'Ziel'); assert.equal(tpLabel(ab, 1), 'Z');
  // flaches Dreieck sagt, warum es kein FAI ist
  const flat = normTask({ kind: 'dreieck', pts: [NIEDERHORN, move(NIEDERHORN, 80, 15000), move(NIEDERHORN, 95, 14000)] });
  const fs = taskSummary(flat);
  assert.equal(fs.kind, 'Flaches Dreieck'); assert.match(fs.why, /28 %/);
});

test('Ankunft am Ring: über Grund, mit Gleitzahl, ehrlich ohne Höhe', () => {
  const tgt = { ...move(NIEDERHORN, 90, 8400), r: 400 };   // 8 km bis zum Ring
  const a = ringArrival({ ...NIEDERHORN, alt: 2400 }, tgt, { ground: 1000, can: 8 });
  assert.ok(Math.abs(a.m - 8000) < 5);
  assert.equal(a.arrive, 400); assert.equal(a.verdict, 'ok');
  assert.equal(ringArrival({ ...NIEDERHORN, alt: 2100 }, tgt, { ground: 1000, can: 8 }).verdict, 'tight');
  assert.equal(ringArrival({ ...NIEDERHORN, alt: 1700 }, tgt, { ground: 1000, can: 8 }).verdict, 'no');
  const none = ringArrival({ ...NIEDERHORN, alt: null }, tgt, { ground: 1000, can: 8 });
  assert.equal(none.arrive, null); assert.equal(none.verdict, null);
  assert.equal(ringArrival({ ...NIEDERHORN, alt: 2400 }, tgt, { ground: null, can: 8 }).verdict, null);
  // Höhe des Wendepunkts (eingerastet auf einen Platz) wenn kein Gelände bekannt
  assert.equal(ringArrival({ ...NIEDERHORN, alt: 2400 }, { ...tgt, alt: 1000 }, { can: 8 }).arrive, 400);
});

test('Ansage beim Erreichen eines Wendepunkts und am Ziel', () => {
  const t = tri();
  const inRing = move(t.pts[1], 0, 100);
  const p = taskProgress(t, inRing, { next: 1 });
  assert.deepEqual(p.reached, [1]); assert.equal(p.next, 2);
  assert.match(reachText(t, p, inRing), /^Brienz erreicht\. Weiter nach Wendepunkt 2, 1\d(,\d)? km Richtung Süden\.$/);
  const home = move(t.pts[0], 0, 50);
  const q = taskProgress(t, home, { next: 3 });
  assert.ok(q.done);
  assert.match(reachText(t, q, home), /^Niederhorn erreicht\. Route geschafft: 3\d km\.$/);
  assert.equal(reachText(t, taskProgress(t, move(t.pts[1], 0, 3000), { next: 1 }), NIEDERHORN), '');
});

test('Route aus der Zwischenablage: XCTrack-Code, AFC-Link, JSON', () => {
  const t = tri();
  const fromQr = parseTaskText(toXctskQr(t));
  assert.equal(fromQr.pts.length, t.pts.length);
  assert.ok(Math.abs(fromQr.pts[1].lat - t.pts[1].lat) < 1e-4);
  assert.equal(fromQr.pts[1].name, 'Brienz');
  const fromLink = parseTaskText('https://afc.example/?karte=1&aufgabe=' + encodeURIComponent(encodeTask(t)));
  assert.equal(fromLink.kind, 'fai'); assert.equal(fromLink.pts.length, 4);
  assert.equal(parseTaskText(JSON.stringify(t)).pts.length, 4);
  assert.equal(parseTaskText(encodeTask(t)).kind, 'fai');
  for (const bad of ['', 'Hallo', '{kaputt', 'XCTSK:{"version":9}', '?aufgabe=%%%']) assert.equal(parseTaskText(bad), null, bad);
});

test('Punkte zum Einrasten: Start- und Landeplätze, ohne gesperrte und doppelte', () => {
  const pl = snapPlaces([{ lat: 46.71, lon: 7.77, name: 'Niederhorn Startplatz', short: 'Niederhorn', alt: 1950 }], [
    { lat: 46.686, lon: 7.858, name: 'Lehn', alt: 569 }, { lat: 46.686, lon: 7.858, name: 'Lehn doppelt' }, { lat: 46.6, lon: 7.9, name: 'Zu', status: 'gesperrt' }, { name: 'ohne Ort' }]);
  assert.deepEqual(pl.map(p => p.name), ['Niederhorn', 'Lehn']);
  assert.equal(pl[0].kind, 'start'); assert.equal(pl[1].kind, 'land');
  // eine Skizze rastet auf die Plätze ein
  const line = []; const a = move(pl[0], 200, 300), b = move(pl[1], 30, 400);
  for (let i = 0; i <= 20; i++) line.push([a.lat + (b.lat - a.lat) * i / 20, a.lon + (b.lon - a.lon) * i / 20]);
  const sk = sketchToTask(line, pl);
  assert.equal(sk.kind, 'ab'); assert.deepEqual(sk.pts.map(p => p.name), ['Niederhorn', 'Lehn']);
});

test('Aktive Route: Flugtag, Alter, Fortschritt nur für dieselbe Route am selben Tag', () => {
  const t = tri(), now = Date.parse('2026-12-23T08:00:00Z'), at = '2026-12-22T18:00:00.000Z';
  const raw = { ...t, at, plan: { date: '2026-12-23', startHour: 11, legs: [{ to: 'Brienz', eta: 11.6, arriveAgl: 900 }, { to: 'WP2', eta: 12.4, arriveAgl: 700 }, { to: 'Niederhorn', eta: 13.1, arriveAgl: 600 }] } };
  const a = readActive(JSON.stringify(raw), { at, day: '2026-12-23', next: 2 }, '2026-12-23', now);
  assert.equal(a.next, 2); assert.equal(a.plan.legs.length, 3); assert.equal(a.task.pts.length, 4);
  assert.equal(readActive(raw, { at: 'anders', day: '2026-12-23', next: 3 }, '2026-12-23', now).next, 1);
  assert.equal(readActive(raw, { at, day: '2026-12-22', next: 3 }, '2026-12-23', now).next, 1);
  assert.equal(readActive(raw, null, '2026-12-24', now), null);   // Flugtag vorbei
  const noPlan = { ...t, at: '2026-12-10T08:00:00Z', plan: null };
  assert.equal(readActive(noPlan, null, '2026-12-23', now), null);   // älter als 7 Tage
  assert.ok(readActive({ ...noPlan, at: '2026-12-20T08:00:00Z' }, null, '2026-12-23', now));
  assert.equal(readActive('kaputt', null, '2026-12-23', now), null);
  assert.equal(readActive({ pts: [] }, null, '2026-12-23', now), null);
});

test('Vergleich mit dem Plan («Geisterpilot»)', () => {
  const plan = { legs: [{ eta: 11.5 }, { eta: 12.25 }, { eta: 13 }] };
  assert.deepEqual(planCompare(plan, 1, {}, 11.2), { next: 'Plan 11:30', last: null, diffMin: null });
  assert.equal(planCompare(plan, 1, {}, 11.6).last, '6 min hinter Plan');   // noch nicht dort, schon später
  const r = planCompare(plan, 2, { 1: 11.4 }, 11.45);
  assert.equal(r.next, 'Plan 12:15'); assert.equal(r.last, '6 min vor Plan'); assert.equal(r.diffMin, -6);
  assert.equal(planCompare(plan, 3, { 1: 11.4, 2: 12.27 }, 12.3).last, 'im Plan');
  assert.equal(planCompare(null, 1, {}, 12), null);
  assert.equal(planCompare({ legs: [] }, 1), null);
});
