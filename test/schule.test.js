// Flugschul-Modus: Ampel für Schüler, Schnappschuss, Tagesquiz, wer hat es gesehen, und der ganze Ablauf am Server.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startMock } from './mock-upstream.js';
import { quizItems } from '../lib/lernen.js';
import { studentVerdict, briefSnapshot, dataQuestions, quizFor, quizPublic, gradeQuiz, topicsFor, readStatus, cleanBrief, cleanClass, briefNotice, dir8, THEORY } from '../lib/schule.js';

const why = (k, lvl, t) => ({ k, lvl, t });
const hour = (h, o = {}) => ({ h, score: 82, hard: [], speed: 10, gust: 14, dir: 180, wd: 10, tail: 0, cloudMargin: 1800, topMargin: 900, thermalTop: 2200, sun: 400, pop: 5, cape: 50, valley: [12, 18],
  why: [why('Start', 'ok', 'Wind 10 km/h aus S, Böen 14, gerade von vorn'), why('Thermik', 'ok', 'Thermik bis ca. 2200 m'), why('Wolken', 'ok', 'Basis 1800 m über Start'), why('Wetterlage', 'ok', 'Keine Front, kein Föhn, keine Bise, keine Gewitter')], ...o });
const day = (hours, best = { score: 82, from: 11, to: 14, peak: 12, decision: { label: 'Startbereit' } }) => ({ date: '2026-12-09', best, hours });
const site = { id: 'amis-chalet', name: 'Amisbühl Start 1 (Chalet)', short: 'Chalet', alt: 1316, aspects: [180] };

test('Ampel für Schüler: grün, gelb, rot nach Sicherheit, nicht nach Score allein', () => {
  const ok = day([10, 11, 12, 13, 14].map(h => hour(h)));
  const g = studentVerdict(ok);
  assert.equal(g.k, 'go'); assert.equal(g.label, 'Für Schüler geeignet');
  assert.ok(g.why.length && g.why.every(x => x.lvl === 'ok'));
  // Thermik-Warnung (schwach) macht nicht gelb: das ist Flugqualität, keine Gefahr
  const calm = day([11, 12, 13].map(h => hour(h, { why: [why('Start', 'ok', 'Wind 6 km/h'), why('Thermik', 'warn', 'Schwache Thermik, eher Abgleiter')] })), { score: 76, from: 11, to: 14, peak: 12 });
  assert.equal(studentVerdict(calm).k, 'go', 'ruhiger Wintertag mit 76 ist ein guter Schulungstag');
  // Böig im Fenster: gelb mit Grund
  const gusty = day([11, 12, 13].map(h => hour(h, h === 12 ? { why: [why('Start', 'warn', 'Wind 14 km/h, Böen 24: böig, unruhige Luft')] } : {})));
  const y = studentVerdict(gusty);
  assert.equal(y.k, 'check'); assert.match(y.why[0].t, /böig/); assert.equal(y.why[0].h, 12);
  // unsichere Prognose: gelb
  assert.equal(studentVerdict(ok, { level: 'unsicher', why: ['Modelle uneinig beim Wind'] }).k, 'check');
  // Score unter 70: gelb, unter 55: rot
  assert.equal(studentVerdict(day(ok.hours, { score: 64, from: 11, to: 14 })).k, 'check');
  assert.equal(studentVerdict(day(ok.hours, { score: 50, from: 11, to: 14 })).k, 'no');
  // K.-o. im Fenster oder Gefahr: rot, auch bei hohem Score
  const ko = day([11, 12, 13].map(h => hour(h, h === 13 ? { hard: ['K.-o.: Böen'], why: [why('Start', 'danger', 'Wind 25, Böen 38: zu stark für «Vorsichtig»')] } : {})));
  const r = studentVerdict(ko);
  assert.equal(r.k, 'no'); assert.equal(r.why[0].lvl, 'danger');
  // Gefahr ausserhalb des Fensters zählt nicht
  const late = day([11, 12, 13, 16].map(h => hour(h, h === 16 ? { why: [why('Wetterlage', 'danger', 'Gewitter wahrscheinlich')] } : {})));
  assert.equal(studentVerdict(late).k, 'go');
  // kein Fenster
  assert.equal(studentVerdict(day([hour(12)], null)).k, 'no');
});

test('Schnappschuss und Fragen aus den Zahlen des Tages', () => {
  const det = { site, days: [day([10, 11, 12, 13, 14].map(h => hour(h)))] };
  const snap = briefSnapshot(det, 0, { level: 'gut', why: ['ICON und ECMWF sind sich einig'] }, { hours: [{ h: 12, foehn: 'ok', bise: 'ok', front: 'ok', cape: 50 }] });
  assert.equal(snap.verdict.k, 'go'); assert.equal(snap.ref.h, 12); assert.equal(snap.site.short, 'Chalet');
  assert.deepEqual(snap.region, { foehn: 'ok', bise: 'ok', front: 'ok', storm: 'ok' });
  const qs = dataQuestions(snap), by = Object.fromEntries(qs.map(q => [q.id, q]));
  assert.equal(qs[0].id, 'verdict'); assert.equal(by.verdict.opts[0], 'Für Schüler geeignet');
  assert.equal(by.dir.opts[0], 'Aus Süden'); assert.ok(!by.dir.opts.slice(1).includes('Aus Süden'));
  assert.equal(by.face.opts[0], 'Von vorn');
  assert.match(by.gust.opts[0], /^Ruhig/);            // 14 - 10 = 4
  assert.match(by.base.opts[0], /^Mehr als 1500/);
  assert.match(by.therm.opts[0], /^300 bis 1000/);
  assert.equal(by.window.opts[0], '11 bis 14 Uhr'); assert.equal(new Set(by.window.opts).size, 3);
  assert.match(by.valley.opts[0], /^Schwach/);          // max(12, 0.75*18=13.5)
  assert.match(by.lage.opts[0], /^Ruhige Lage/);
  for (const q of qs) { assert.equal(new Set(q.opts).size, q.opts.length, q.id + ' Antworten verschieden'); assert.ok(q.why.length > 10); }
  // Rückenwind und Böen
  const tailSnap = briefSnapshot({ site, days: [day([11, 12, 13].map(h => hour(h, { dir: 0, wd: 170, tail: 9, gust: 23 })))] }, 0);
  const t = Object.fromEntries(dataQuestions(tailSnap).map(q => [q.id, q]));
  assert.equal(t.face.opts[0], 'Von hinten (Rückenwind)'); assert.match(t.gust.opts[0], /^Sehr böig/);
  assert.ok(topicsFor(tailSnap).includes('wind') && topicsFor(tailSnap).includes('gust'));
  // zwei Wetterthemen gleichzeitig: keine Lage-Frage (Antwort wäre nicht eindeutig)
  const two = briefSnapshot(det, 0, null, { hours: [{ h: 12, foehn: 'warn', bise: 'ok', front: 'ok', cape: 900 }] });
  assert.ok(!dataQuestions(two).some(q => q.id === 'lage'));
  assert.deepEqual(topicsFor(two).slice(0, 2), ['foehn', 'storm']);
  // Föhn allein: Lage-Frage mit Föhn
  const fo = briefSnapshot(det, 0, null, { hours: [{ h: 12, foehn: 'danger', bise: 'ok', front: 'ok', cape: 0 }] });
  assert.equal(dataQuestions(fo).find(q => q.id === 'lage').opts[0], 'Föhn');
  assert.equal(dir8(350), 'Norden'); assert.equal(dir8(225), 'Südwesten');
});

test('Tagesquiz: 4 Fragen, Ampelfrage immer dabei, je Schüler eigene Auswahl, gleiche beim Bewerten', () => {
  const snap = briefSnapshot({ site, days: [day([10, 11, 12, 13, 14].map(h => hour(h)))] }, 0, null, { hours: [] });
  const a = quizFor(snap, '7:anna'), a2 = quizFor(snap, '7:anna'), b = quizFor(snap, '7:beat');
  assert.equal(a.length, 4); assert.deepEqual(a, a2, 'gleicher Startwert, gleiche Fragen');
  assert.ok(a.some(q => q.id === 'verdict') && b.some(q => q.id === 'verdict'));
  const lern = new Set(quizItems().map(q => q.id));
  assert.ok(a.some(q => q.id.startsWith('t-') || lern.has(q.id)), 'eine Theoriefrage');
  const sets = new Set(['7:anna', '7:beat', '7:cla', '7:dora', '7:emil', '7:fritz'].map(s => quizFor(snap, s).map(q => q.id + q.a).join()));
  assert.ok(sets.size >= 3, 'verschiedene Schüler bekommen verschiedene Quiz');
  for (const q of a) { assert.ok(q.a >= 0 && q.a < q.opts.length); }
  assert.ok(quizPublic(a).every(q => !('a' in q) && !('why' in q)), 'ohne Lösung zum Schüler');
  const right = a.map(q => q.a), wrong = a.map(q => (q.a + 1) % q.opts.length);
  assert.equal(gradeQuiz(a, right).right, 4);
  assert.equal(gradeQuiz(a, wrong).right, 0);
  assert.equal(gradeQuiz(a, [0, 1]), null, 'unvollständig');
  assert.equal(gradeQuiz(a, [9, 9, 9, 9]), null, 'ungültig');
  // auch ohne Fenster (kein Flugtag) gibt es 4 Fragen
  const no = briefSnapshot({ site, days: [day([11, 12, 13].map(h => hour(h, { hard: ['K.-o.: Regen'] })), null)] }, 0);
  assert.equal(no.verdict.k, 'no'); assert.equal(quizFor(no, 'x').length, 4);
  // Theoriefragen sauber: 3 verschiedene Antworten, Erklärung
  for (const qs of Object.values(THEORY)) for (const q of qs) { assert.equal(new Set(q.opts).size, 3, q.id); assert.ok(q.why.length > 20, q.id); }
});

test('Wer hat es gesehen, Eingaben, Mitteilung', () => {
  const st = readStatus([{ uid: 'a', name: 'Anna' }, { uid: 'b', name: 'Beat' }, { uid: 'c', name: 'Cla' }], [{ uid: 'b', first_at: '2026-12-09T06:40:00Z', quiz: JSON.stringify({ right: 3, total: 4, at: 'x' }) }, { uid: 'c', first_at: '2026-12-09T06:50:00Z' }]);
  assert.deepEqual([st.seen, st.total, st.quiz, st.avg], [2, 3, 1, 75]);
  assert.equal(st.list[0].name, 'Anna', 'wer es noch nicht gesehen hat, steht oben');
  assert.equal(cleanBrief({ siteId: 'niesen', date: '2026-12-30', note: ' Treffpunkt 9 Uhr ', classId: 3 }, '2026-12-09').date, '2026-12-09');
  assert.equal(cleanBrief({ siteId: '../x' }, '2026-12-09'), null);
  assert.equal(cleanBrief({ siteId: 'niesen', date: '2026-12-11', classId: 3 }, '2026-12-09').date, '2026-12-11');
  assert.deepEqual(cleanClass({ name: ' Grundkurs ', sites: ['a', 'a', 'x y'] }), { name: 'Grundkurs', school: null, sites: ['a'] });
  const n = briefNotice({ id: 5, snap: { site, verdict: { label: 'Für Schüler geeignet' } }, meet: '9 Uhr Talstation', dayWord: 'heute' }, 'Peter', 7);
  assert.equal(n.url, '/?brief=5'); assert.match(n.title, /Peter: Chalet heute/); assert.match(n.body, /Talstation/);
  assert.equal(briefNotice({ id: 5, snap: {} }, 'Peter', 23), null, 'nachts keine Mitteilung');
});

test('Flugschul-Ablauf am Server: Fluglehrer, Klasse, Beitritt, Morgenblick, Briefing, gesehen, Quiz', async () => {
  const mock = await startMock('good');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'afc-schule-'));
  const port = 18811, base = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, ['server.js'], { cwd: path.resolve(import.meta.dirname, '..'), env: { ...process.env, PORT: String(port), AFC_DATA_DIR: dir, AFC_OPENMETEO_URL: mock.url, AFC_SMN_URL: mock.url, AFC_STATION_META_URL: mock.url + '/meta_stations.csv', AFC_UPDATE_CHECK: '0', AFC_AIRSPACE_URL: mock.url, AFC_OBSTACLE_URL: mock.url + '/ch.bazl.luftfahrthindernis/luftfahrthindernis/luftfahrthindernis_4326.kmz', AFC_BACKUP_DIR: '', AFC_PUSH: '0', XPC_SERVICE_NAME: '', AFC_AUTOSTART: '' }, stdio: 'ignore' });
  const H = { 'X-AFC-Client': 'testgeraet-12345', 'Content-Type': 'application/json' };
  const call = async (method, p, body, cookie) => {
    const r = await fetch(base + p, { method, headers: { ...H, ...(cookie ? { Cookie: cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const set = r.headers.get('set-cookie');
    return { status: r.status, json: await r.json().catch(() => null), cookie: set ? set.split(';')[0] : null };
  };
  try {
    for (let i = 0; i < 80; i++) { try { if ((await fetch(base + '/api/plan')).status === 200) break; } catch {} await new Promise(r => setTimeout(r, 250)); }
    const A = (await call('POST', '/api/auth/setup', { name: 'Lars', email: 'lars@test.ch', password: 'Niesen-Soaring' })).cookie;
    const reg = async (name, mail) => { const inv = await call('POST', '/api/admin/invite', { note: name }, A); return (await call('POST', '/api/auth/register', { invite: inv.json.code, name, email: mail, password: 'Grindelwald-1', terms: 'on' })).cookie; };
    const P = await reg('Peter Lehrer', 'peter@test.ch');
    const S1 = await reg('Anna Schülerin', 'anna@test.ch');
    // ohne Freischaltung keine Klasse
    assert.equal((await call('POST', '/api/schule/class', { name: 'Grundkurs' }, P)).status, 403);
    const ov = await call('GET', '/api/admin/overview', null, A);
    const pid = ov.json.users.find(x => x.name === 'Peter Lehrer').id;
    assert.equal(ov.json.users.find(x => x.name === 'Lars').teacher, true, 'Admin ist immer Fluglehrer');
    assert.equal((await call('POST', '/api/admin/teacher', { uid: pid, on: true }, P)).status, 403, 'nur der Admin schaltet frei');
    assert.equal((await call('POST', '/api/admin/teacher', { uid: pid, on: true }, A)).status, 200);
    assert.equal((await call('GET', '/api/me', null, P)).json.schule.teacher, true);
    assert.equal((await call('POST', '/api/schule/class', { name: ' ' }, P)).status, 400);
    const cr = await call('POST', '/api/schule/class', { name: 'Grundkurs Frühling', school: 'Flugschule Test' }, P);
    assert.equal(cr.status, 200);
    const cl = cr.json.classes[0], cid = cl.id;
    assert.equal(cl.role, 'teacher'); assert.match(cl.code, /^[a-z0-9]{8}$/);
    // Klassen-Link: Info ohne Anmeldung, neues Konto damit, bestehendes Konto tritt bei
    const st = await call('GET', '/api/auth/state?klasse=' + cl.code);
    assert.deepEqual([st.json.klasse.ok, st.json.klasse.name, st.json.klasse.teacher], [true, 'Grundkurs Frühling', 'Peter Lehrer']);
    assert.equal((await call('GET', '/api/auth/state?klasse=falsch1234')).json.klasse.ok, false);
    assert.equal((await call('POST', '/api/auth/register', { klasse: 'falsch1234', name: 'X', email: 'x@test.ch', password: 'Grindelwald-1', terms: 'on' })).status, 400);
    const nb = await call('POST', '/api/auth/register', { klasse: cl.code, name: 'Beat Neu', email: 'beat@test.ch', password: 'Grindelwald-1', terms: 'on' });
    assert.equal(nb.status, 200); assert.equal(nb.json.profile.license, 'student', 'über den Klassen-Link: Schülerausweis');
    const S2 = nb.cookie;
    assert.equal((await call('POST', '/api/schule/join', { code: 'falsch1234' }, S1)).status, 404);
    const jn = await call('POST', '/api/schule/join', { code: cl.code }, S1);
    assert.equal(jn.status, 200); assert.equal(jn.json.classes[0].role, 'student');
    assert.equal(jn.json.classes[0].code, undefined, 'Schüler sehen den Link und die Liste nicht');
    assert.equal((await call('GET', '/api/schule', null, P)).json.classes[0].students, 2);
    // Morgenblick nur für den Fluglehrer
    assert.equal((await call('GET', '/api/schule/morgen?class=' + cid, null, S1)).status, 403);
    const plan = (await call('GET', '/api/plan?level=careful', null, P)).json;
    const date = plan.dates[1];
    const mo = await call('GET', `/api/schule/morgen?class=${cid}&date=${date}`, null, P);
    assert.equal(mo.status, 200); assert.ok(mo.json.sites.length > 0 && mo.json.sites.length <= 8);
    for (const s of mo.json.sites) assert.ok(['go', 'check', 'no'].includes(s.verdict.k));
    const order = mo.json.sites.map(s => ({ go: 0, check: 1, no: 2 })[s.verdict.k]);
    assert.deepEqual(order, [...order].sort((a, b) => a - b), 'geeignete zuerst');
    // eigene Startplätze der Klasse
    const pick = mo.json.sites.slice(0, 2).map(s => s.siteId);
    await call('PUT', '/api/schule/class/' + cid, { sites: pick }, P);
    const mo2 = await call('GET', `/api/schule/morgen?class=${cid}&date=${date}`, null, P);
    assert.deepEqual(mo2.json.sites.map(s => s.siteId).sort(), [...pick].sort()); assert.equal(mo2.json.own, true);
    // Briefing senden
    assert.equal((await call('POST', '/api/schule/brief', { classId: cid, siteId: pick[0], date }, S1)).status, 403);
    const se = await call('POST', '/api/schule/brief', { classId: cid, siteId: pick[0], date, note: 'Treffpunkt 9 Uhr Talstation, Material kontrollieren.', meet: '9:00 Talstation' }, P);
    assert.equal(se.status, 200);
    const bid = se.json.sent;
    let bt = se.json.classes[0].briefs.find(b => b.id === bid);
    assert.deepEqual([bt.status.seen, bt.status.total], [0, 2]);
    assert.equal((await call('GET', `/api/schule/morgen?class=${cid}&date=${date}`, null, P)).json.sites.find(s => s.siteId === pick[0]).sent, bid);
    // Schüler sieht es in der Liste, öffnet es: gilt als gesehen
    let sl = (await call('GET', '/api/schule', null, S1)).json.classes[0].briefs[0];
    assert.equal(sl.id, bid); assert.equal(sl.seen, null); assert.equal(sl.meet, '9:00 Talstation');
    const op = await call('GET', '/api/schule/brief/' + bid, null, S1);
    assert.equal(op.status, 200); assert.equal(op.json.quiz.done, false); assert.equal(op.json.quiz.qs.length, 4);
    assert.ok(op.json.quiz.qs.every(q => q.a === undefined), 'keine Lösungen vor dem Abschicken');
    assert.equal(op.json.snap.level, 'careful'); assert.ok(op.json.now);
    sl = (await call('GET', '/api/schule', null, S1)).json.classes[0].briefs[0];
    assert.ok(sl.seen);
    // Fluglehrer: Anna gesehen, Beat nicht; Erinnern geht an Beat
    let tv = await call('GET', '/api/schule/brief/' + bid, null, P);
    assert.equal(tv.json.role, 'teacher'); assert.equal(tv.json.status.seen, 1);
    assert.equal(tv.json.status.list[0].name, 'Beat Neu'); assert.equal(tv.json.status.list[0].seen, null);
    assert.ok(tv.json.quiz.preview && tv.json.quiz.qs[0].a !== undefined, 'Fluglehrer sieht ein Beispiel-Quiz mit Lösungen');
    const rm = await call('POST', `/api/schule/brief/${bid}/remind`, {}, P);
    assert.equal(rm.status, 200); assert.equal(rm.json.open, 1);
    assert.equal((await call('POST', `/api/schule/brief/${bid}/remind`, {}, P)).status, 429, 'nicht gleich nochmals');
    // Quiz lösen: einmal, bewertet am Server
    assert.equal((await call('POST', `/api/schule/brief/${bid}/quiz`, { answers: [0] }, S1)).status, 400);
    const qz = await call('POST', `/api/schule/brief/${bid}/quiz`, { answers: [0, 0, 0, 0] }, S1);
    assert.equal(qz.status, 200); assert.equal(qz.json.total, 4);
    assert.equal(qz.json.right, qz.json.qs.filter(q => q.a === 0).length);
    assert.ok(qz.json.qs.every(q => q.why));
    assert.equal((await call('POST', `/api/schule/brief/${bid}/quiz`, { answers: [1, 1, 1, 1] }, S1)).status, 409, 'nur einmal');
    assert.equal((await call('POST', `/api/schule/brief/${bid}/quiz`, { answers: [1, 1, 1, 1] }, P)).status, 403);
    const again = await call('GET', '/api/schule/brief/' + bid, null, S1);
    assert.equal(again.json.quiz.done, true); assert.equal(again.json.quiz.right, qz.json.right);
    tv = await call('GET', '/api/schule/brief/' + bid, null, P);
    assert.equal(tv.json.status.quiz, 1); assert.equal(tv.json.status.list.find(x => x.name === 'Anna Schülerin').quiz.right, qz.json.right);
    // Beat bekommt ein anderes Quiz (eigene Auswahl oder Reihenfolge) oder zumindest eins mit 4 Fragen
    const ob = await call('GET', '/api/schule/brief/' + bid, null, S2);
    assert.equal(ob.json.quiz.qs.length, 4);
    // Fremde sehen nichts
    const X = await reg('Fremd', 'fremd@test.ch');
    assert.equal((await call('GET', '/api/schule/brief/' + bid, null, X)).status, 404);
    assert.equal((await call('PUT', '/api/schule/class/' + cid, { name: 'gekapert' }, X)).status, 403);
    // Meine Daten enthalten Klasse und Quiz
    const ex = await call('GET', '/api/me/export', null, S1);
    assert.equal(ex.status, 200); assert.equal(ex.json.klassen[0].name, 'Grundkurs Frühling'); assert.equal(ex.json.briefings[0].quiz.von, 4);
    // Schüler entfernen, Klasse verlassen, Fluglehrer allein kann nicht verlassen
    const aid = (await call('GET', '/api/schule', null, P)).json.classes[0].members.find(m => m.name === 'Anna Schülerin').uid;
    assert.equal((await call('DELETE', `/api/schule/class/${cid}/member/${aid}`, null, P)).status, 200);
    assert.equal((await call('GET', '/api/schule', null, S1)).json.classes.length, 0);
    assert.equal((await call('POST', '/api/schule/leave', { classId: cid }, P)).status, 409);
    // Neuer Link: alter gilt nicht mehr
    const nc = await call('POST', `/api/schule/class/${cid}/code`, {}, P);
    assert.notEqual(nc.json.classes[0].code, cl.code);
    assert.equal((await call('POST', '/api/schule/join', { code: cl.code }, S1)).status, 404);
    // Briefing löschen, Klasse löschen
    assert.equal((await call('DELETE', '/api/schule/brief/' + bid, null, P)).status, 200);
    assert.equal((await call('DELETE', '/api/schule/class/' + cid, null, P)).status, 200);
    assert.equal((await call('GET', '/api/schule', null, S2)).json.classes.length, 0);
  } finally { child.kill(); await mock.close?.(); }
});

test('Eigene Gruppen: jeder kann eine erstellen, Beiträge nur für Mitglieder, öffentlicher Teil bleibt getrennt', async () => {
  const mock = await startMock('good');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'afc-gruppen-'));
  const port = 18812, base = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, ['server.js'], { cwd: path.resolve(import.meta.dirname, '..'), env: { ...process.env, PORT: String(port), AFC_DATA_DIR: dir, AFC_OPENMETEO_URL: mock.url, AFC_SMN_URL: mock.url, AFC_STATION_META_URL: mock.url + '/meta_stations.csv', AFC_UPDATE_CHECK: '0', AFC_AIRSPACE_URL: mock.url, AFC_OBSTACLE_URL: mock.url + '/ch.bazl.luftfahrthindernis/luftfahrthindernis/luftfahrthindernis_4326.kmz', AFC_BACKUP_DIR: '', AFC_PUSH: '0', XPC_SERVICE_NAME: '', AFC_AUTOSTART: '' }, stdio: 'ignore' });
  const H = { 'X-AFC-Client': 'testgeraet-12345', 'Content-Type': 'application/json' };
  const call = async (method, p, body, cookie) => {
    const r = await fetch(base + p, { method, headers: { ...H, ...(cookie ? { Cookie: cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const set = r.headers.get('set-cookie');
    return { status: r.status, json: await r.json().catch(() => null), cookie: set ? set.split(';')[0] : null };
  };
  try {
    for (let i = 0; i < 80; i++) { try { if ((await fetch(base + '/api/plan')).status === 200) break; } catch {} await new Promise(r => setTimeout(r, 250)); }
    const A = (await call('POST', '/api/auth/setup', { name: 'Lars', email: 'lars@test.ch', password: 'Niesen-Soaring' })).cookie;
    const reg = async (name, mail) => { const inv = await call('POST', '/api/admin/invite', { note: name }, A); return (await call('POST', '/api/auth/register', { invite: inv.json.code, name, email: mail, password: 'Grindelwald-1', terms: 'on' })).cookie; };
    const B = await reg('Beat', 'beat@test.ch'), C = await reg('Cla', 'cla@test.ch'), X = await reg('Xaver', 'x@test.ch');
    // normaler Pilot: eigene Gruppe ja, Flugschul-Klasse nein
    assert.equal((await call('POST', '/api/schule/class', { name: 'Klasse' }, B)).status, 403);
    const cr = await call('POST', '/api/schule/class', { kind: 'group', name: 'Thermik-Crew Thun', school: 'wird ignoriert' }, B);
    assert.equal(cr.status, 200);
    const g = cr.json.classes[0];
    assert.deepEqual([g.kind, g.role, g.school, g.briefs.length], ['group', 'teacher', null, 0]);
    // Morgenblick und Briefing gibt es nur für Klassen
    assert.equal((await call('GET', '/api/schule/morgen?class=' + g.id, null, B)).status, 403);
    // Gruppen-Link nimmt nur bestehende Konten auf
    assert.equal((await call('GET', '/api/auth/state?klasse=' + g.code)).json.klasse.kind, 'group');
    assert.equal((await call('POST', '/api/auth/register', { klasse: g.code, name: 'Neu', email: 'neu@test.ch', password: 'Grindelwald-1', terms: 'on' })).status, 400);
    const jn = await call('POST', '/api/schule/join', { code: g.code }, C);
    assert.equal(jn.json.classes[0].role, 'student');
    // Beitrag in der Gruppe: Mitglieder sehen ihn, der öffentliche Teil nicht, Fremde nicht
    assert.equal((await call('POST', '/api/community', { kind: 'plan', text: 'Morgen 10 Uhr Niesen?', grp: g.id }, X)).status, 403);
    const po = await call('POST', '/api/community', { kind: 'plan', text: 'Morgen 10 Uhr Niesen?', grp: g.id }, C);
    assert.equal(po.status, 200); assert.equal(po.json.grp, g.id); assert.equal(po.json.posts.length, 1);
    const pid = po.json.posts[0].id;
    await call('POST', '/api/community', { kind: 'report', text: 'Öffentlich: schöner Tag' }, X);
    const pub = (await call('GET', '/api/community', null, C)).json;
    assert.equal(pub.grp, null); assert.ok(pub.posts.every(x => x.id !== pid)); assert.equal(pub.posts.length, 1);
    assert.equal((await call('GET', '/api/community?grp=' + g.id, null, B)).json.posts[0].id, pid);
    const fx = (await call('GET', '/api/community?grp=' + g.id, null, X)).json;
    assert.equal(fx.grp, null, 'Fremde bekommen den öffentlichen Teil'); assert.ok(fx.posts.every(x => x.id !== pid));
    // Antwort erbt die Gruppe, Fremde können weder antworten noch liken
    assert.equal((await call('POST', '/api/community', { text: 'Bin dabei', parent: pid }, X)).status, 403);
    assert.equal((await call('POST', `/api/community/${pid}/like`, {}, X)).status, 404);
    const rp = await call('POST', '/api/community', { text: 'Bin dabei', parent: pid }, B);
    assert.equal(rp.json.posts[0].replies.length, 1);
    // Gruppenleiter darf Beiträge in seiner Gruppe löschen
    assert.equal(rp.json.posts[0].canDel, true);
    assert.equal((await call('DELETE', `/api/community/${pid}`, null, X)).status, 404);
    assert.equal((await call('DELETE', `/api/community/${pid}`, null, B)).status, 200);
    // Gruppe löschen: Beiträge weg, Mitglieder draussen
    await call('POST', '/api/community', { kind: 'ask', text: 'Wer hat Funk?', grp: g.id }, C);
    assert.equal((await call('POST', '/api/schule/leave', { classId: g.id }, B)).status, 409);
    assert.equal((await call('DELETE', '/api/schule/class/' + g.id, null, B)).status, 200);
    assert.equal((await call('GET', '/api/schule', null, C)).json.classes.length, 0);
    // höchstens 5 eigene Gruppen
    for (let i = 0; i < 5; i++) assert.equal((await call('POST', '/api/schule/class', { kind: 'group', name: 'G' + i }, C)).status, 200);
    assert.equal((await call('POST', '/api/schule/class', { kind: 'group', name: 'G6' }, C)).status, 409);
  } finally { child.kill(); await mock.close?.(); }
});

test('Tagesquiz: ab Briefing-Version 2 auch Fragen der Lernseiten (nur Anfänger/Intermediate), ältere Briefings unverändert', async () => {
  const { quizItems, lessonById } = await import('../lib/lernen.js');
  const base = briefSnapshot({ site, days: [day([10, 11, 12, 13, 14].map(h => hour(h)))] }, 0, null, { hours: [] });
  assert.equal(base.v, 2);
  const lernIds = new Set(quizItems().map(q => q.id));
  const seen = new Set();
  for (let i = 0; i < 60; i++) for (const q of quizFor(base, 'b:' + i)) if (lernIds.has(q.id)) seen.add(q.id);
  assert.ok(seen.size > 0, 'keine Lernfrage gezogen');
  for (const id of seen) assert.ok(quizItems().find(q => q.id === id).lv <= 2);
  const old = { ...base, v: 1 };
  for (let i = 0; i < 60; i++) for (const q of quizFor(old, 'b:' + i)) assert.ok(!lernIds.has(q.id), 'Version 1 darf keine Lernfrage ziehen');
  assert.ok(lessonById('thermik-1'));
});
