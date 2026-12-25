import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startMock } from './mock-upstream.js';
import { hashPassword, verifyPassword, passwordProblem, cleanProfile, wingLoading, cleanUserPrefs, cleanPhoto, cleanFeedback, cleanEmail } from '../lib/auth.js';

test('Konten: Passwort, Profil und Eingaben werden geprüft', () => {
  const h = hashPassword('Thermik2026!');
  assert.ok(h.startsWith('scrypt$'));
  assert.equal(verifyPassword('Thermik2026!', h), true);
  assert.equal(verifyPassword('thermik2026!', h), false);
  assert.equal(verifyPassword('x', 'kaputt'), false);
  assert.ok(passwordProblem('kurz'));
  assert.ok(passwordProblem('12345678'));
  assert.equal(passwordProblem('Niesen-Soaring'), null);
  assert.equal(cleanEmail(' Lars@Example.CH '), 'lars@example.ch');
  assert.equal(cleanEmail('lars@'), null);
  const p = cleanProfile({ license: 'brevet', since: '2015', weight: '95', wingArea: '23.6', wingMin: 100, wingMax: 80, styles: ['thermal', 'hack'], homes: ['niederhorn', '../x'], emergPhone: '079 123 45 67<script>', maxWind: 300 }, new Set(['niederhorn']));
  assert.equal(p.license, 'brevet'); assert.equal(p.since, 2015);
  assert.deepEqual(p.styles, ['thermal']); assert.deepEqual(p.homes, ['niederhorn']);
  assert.equal(p.wingMin, 80); assert.equal(p.wingMax, 100);   // vertauscht korrigiert
  assert.equal(p.emergPhone, '079 123 45 67');
  assert.equal(p.maxWind, 60);
  assert.deepEqual(wingLoading(p), { load: 4.03, pos: 0.75 });
  const pr = cleanUserPrefs({ fav: ['niederhorn-1', 'x y', 'niederhorn-1'], level: 'hacker', pilot: { flights: '150', glider: 'B', student: 'ja' } });
  assert.deepEqual(pr.fav, ['niederhorn-1']); assert.equal(pr.level, null); assert.equal(pr.pilot.flights, 150); assert.equal(pr.pilot.student, false);
  assert.equal(cleanPhoto('data:image/jpeg;base64,' + Buffer.from('nichtjpeg').toString('base64')), null);
  assert.ok(cleanPhoto('data:image/jpeg;base64,' + Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2]).toString('base64')));
  assert.equal(cleanFeedback({ kind: 'idea', text: '  ' }), null);
  assert.equal(cleanFeedback({ kind: 'nofly', reason: 'wind', score: 88 }).reason, 'wind');
});

test('Konten: erstes Konto übernimmt die Daten, Einladung, Anmeldung, getrennte Flugbücher, Admin, Löschen', async () => {
  const mock = await startMock('good');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'afc-acc-'));
  const port = 18796, base = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, ['server.js'], { cwd: path.resolve(import.meta.dirname, '..'), env: { ...process.env, PORT: String(port), AFC_DATA_DIR: dir, AFC_OPENMETEO_URL: mock.url, AFC_SMN_URL: mock.url, AFC_STATION_META_URL: mock.url + '/meta_stations.csv', AFC_UPDATE_CHECK: '0', AFC_AIRSPACE_URL: mock.url, AFC_OBSTACLE_URL: mock.url + '/ch.bazl.luftfahrthindernis/luftfahrthindernis/luftfahrthindernis_4326.kmz', AFC_BACKUP_DIR: '', XPC_SERVICE_NAME: '', AFC_AUTOSTART: '' }, stdio: 'ignore' });
  const H = { 'X-AFC-Client': 'testgeraet-12345', 'Content-Type': 'application/json' };
  const call = async (method, p, body, cookie) => {
    const r = await fetch(base + p, { method, headers: { ...H, ...(cookie ? { Cookie: cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const set = r.headers.get('set-cookie');
    return { status: r.status, json: await r.json().catch(() => null), cookie: set ? set.split(';')[0] : null };
  };
  try {
    for (let i = 0; i < 80; i++) { try { if ((await fetch(base + '/api/plan')).status === 200) break; } catch {} await new Promise(r => setTimeout(r, 250)); }
    // ohne Konten wie bisher: Flugbuch ohne Anmeldung
    assert.equal((await call('PUT', '/api/logbook/flight/f1', { date: '2026-10-01', siteName: 'Niesen', durMin: 40 })).status, 200);
    let st = await call('GET', '/api/auth/state');
    assert.equal(st.json.setup, true);
    // öffentlicher Zugang (Tailscale Funnel): ohne Konto gesperrt, erstes Konto nicht von dort
    const F = { ...H, 'Tailscale-Funnel-Request': '?1' };
    assert.equal((await fetch(base + '/api/logbook', { headers: F })).status, 403);
    assert.equal((await fetch(base + '/api/auth/state', { headers: F })).status, 200);
    assert.equal((await fetch(base + '/api/auth/setup', { method: 'POST', headers: F, body: JSON.stringify({ name: 'Fremd', email: 'f@test.ch', password: 'Niesen-Soaring' }) })).status, 403);
    // erstes Konto = Admin, übernimmt das Flugbuch
    assert.equal((await call('POST', '/api/auth/setup', { name: 'Lars', email: 'lars@test.ch', password: 'kurz' })).status, 400);
    const ad = await call('POST', '/api/auth/setup', { name: 'Lars', email: 'Lars@Test.ch', password: 'Niesen-Soaring', prefs: { fav: ['niesen-1'], pilot: { flights: 150 } } });
    assert.equal(ad.status, 200); assert.ok(ad.cookie?.startsWith('afc_s='));
    assert.equal(ad.json.user.role, 'admin'); assert.equal(ad.json.prefs.pilot.flights, 150);
    const A = ad.cookie;
    assert.equal((await call('POST', '/api/auth/setup', { name: 'X', email: 'x@test.ch', password: 'Niesen-Soaring' })).status, 409);
    // jetzt braucht alles eine Anmeldung
    assert.equal((await call('GET', '/api/plan')).status, 401);
    assert.equal((await call('GET', '/api/logbook')).status, 401);
    assert.equal((await call('GET', '/api/meta')).status, 200);
    assert.equal((await fetch(base + '/')).status, 200);   // App selbst lädt
    assert.equal((await call('GET', '/api/plan', null, A)).status, 200);
    let lb = await call('GET', '/api/logbook', null, A);
    assert.equal(lb.json.flights.length, 1, 'bisheriger Flug gehört jetzt Lars');
    // Einladung
    const inv = await call('POST', '/api/admin/invite', { note: 'Beat' }, A);
    assert.equal(inv.status, 200); assert.ok(/^[a-z0-9]{10}$/.test(inv.json.code));
    st = await call('GET', '/api/auth/state?invite=' + inv.json.code);
    assert.equal(st.json.invite.ok, true);
    assert.equal((await call('POST', '/api/auth/register', { invite: 'falsch12345', name: 'Beat', email: 'beat@test.ch', password: 'Grindelwald-1', terms: 'on' })).status, 400);
    assert.equal((await call('POST', '/api/auth/register', { invite: inv.json.code, name: 'Beat', email: 'lars@test.ch', password: 'Grindelwald-1', terms: 'on' })).status, 409);
    const be = await call('POST', '/api/auth/register', { invite: inv.json.code, name: 'Beat', email: 'beat@test.ch', password: 'Grindelwald-1', terms: 'on' });
    assert.equal(be.status, 200); assert.equal(be.json.user.role, 'pilot');
    // Nutzungsbedingungen: ohne Häkchen kein Konto, die angenommene Fassung wird gespeichert
    const invO = (await call('POST', '/api/admin/invite', { note: 'Ohne' }, A)).json.code;
    // Startplätze des SHV: für alle angemeldeten Piloten, nie ohne Anmeldung
    let pl; for (let i = 0; i < 60; i++) { pl = await call('GET', '/api/plaetze', null, A); if (pl.status === 200) break; await new Promise(r => setTimeout(r, 250)); }
    assert.equal(pl.json.starts.length, 2);
    assert.equal((await call('GET', '/api/platz?id=s1', null, A)).status, 200);
    assert.ok((await call('GET', '/api/plaetze', null, be.cookie)).json.starts.length, 'seit 13.11 für alle angemeldeten Piloten');
    assert.equal((await call('GET', '/api/platz?id=s1', null, be.cookie)).status, 200);
    assert.equal((await call('GET', '/api/plaetze')).status, 401);
    const ohne = await call('POST', '/api/auth/register', { invite: invO, name: 'Ohne', email: 'ohne@test.ch', password: 'Grindelwald-1' });
    assert.equal(ohne.status, 400, 'ohne Häkchen kein Konto'); assert.equal(ohne.json.terms, true);
    assert.equal((await call('POST', '/api/auth/register', { invite: invO, name: 'Ohne', email: 'ohne@test.ch', password: 'Grindelwald-1', terms: false })).status, 400);
    assert.equal(be.json.terms.ok, true, 'Beat hat bei der Registrierung zugestimmt');
    assert.equal(be.json.terms.due, false, 'wer zugestimmt hat, wird nicht nochmals gefragt');
    assert.equal((await call('GET', '/api/me', null, A)).json.terms.due, false, 'der Admin ist der Anbieter und wird nicht gefragt');
    {
      // bestehendes Konto ohne Zustimmung (wie die Tester vor 13.1): muss beim nächsten Öffnen annehmen
      const { DatabaseSync } = await import('node:sqlite');
      const d = new DatabaseSync(path.join(dir, 'afc.sqlite')); d.prepare("UPDATE users SET terms=NULL WHERE email='beat@test.ch'").run(); d.close();
      const me = (await call('GET', '/api/me', null, be.cookie)).json;
      assert.equal(me.terms.ok, false); assert.equal(me.terms.due, true, 'bestehende Konten werden gefragt');
      assert.equal((await call('POST', '/api/me/terms', { v: 'alt' }, be.cookie)).status, 409, 'nur die aktuelle Fassung');
      const ok = (await call('POST', '/api/me/terms', { v: me.terms.v }, be.cookie)).json;
      assert.equal(ok.terms.ok, true); assert.equal(ok.terms.due, false);
    }
    for (const pg of ['/nutzung', '/impressum', '/privacy']) {
      const r = await fetch(base + pg); assert.equal(r.status, 200, pg);
      if (pg === '/nutzung') { const t = await r.text(); assert.match(t, /AFC kann Fehler machen/); assert.match(t, /grobfahrlässig/); }
    }
    const B = be.cookie;
    assert.equal((await call('POST', '/api/auth/register', { invite: inv.json.code, name: 'Eva', email: 'eva@test.ch', password: 'Grindelwald-1', terms: 'on' })).status, 400, 'Einladung nur einmal');
    // persönlicher Link: Beat lädt Kollegen ein, gezählt wird, wer wen gebracht hat
    assert.equal((await call('GET', '/api/me/invite', null, B)).json.invite, null);
    const ref = await call('POST', '/api/me/invite', {}, B);
    assert.equal(ref.json.invite.max, 5);
    assert.equal((await call('POST', '/api/me/invite', {}, B)).json.invite.code, ref.json.invite.code, 'gleicher Link, solange er gilt');
    assert.equal((await call('GET', '/api/auth/state?invite=' + ref.json.invite.code)).json.invite.name, 'Beat');
    const me1 = await call('GET', '/api/me', null, B);
    assert.equal(me1.json.test.goal.flights, 100);
    // getrennte Flugbücher
    assert.equal((await call('GET', '/api/logbook', null, B)).json.flights.length, 0);
    assert.equal((await call('PUT', '/api/logbook/flight/f2', { date: '2026-10-02', siteName: 'First', durMin: 30, afcVerdict: 'streng' }, B)).status, 200);
    assert.equal((await call('PUT', '/api/logbook/settings/main', { flightsBefore: 12 }, B)).status, 200);
    assert.equal((await call('GET', '/api/logbook', null, A)).json.flights.length, 1);
    assert.equal((await call('GET', '/api/logbook', null, A)).json.settings.flightsBefore || 0, 0);
    assert.equal((await call('GET', '/api/logbook', null, B)).json.flights[0].id, 'f2');
    assert.equal((await call('GET', '/api/logbook', null, B)).json.backup, null);
    assert.equal((await call('POST', '/api/logbook/backup', null, B)).status, 403);
    // Wächter getrennt
    assert.equal((await call('POST', '/api/watch', { siteId: 'niederhorn-1' }, B)).status, 200);
    assert.equal((await call('GET', '/api/watch', null, A)).json.watches.length, 0);
    assert.equal((await call('GET', '/api/watch', null, B)).json.watches.length, 1);
    // Profil und Einstellungen
    const me = await call('PUT', '/api/me', { name: 'Beat Muster', profile: { license: 'brevet', weight: 90, wingArea: 22, homes: ['niederhorn', 'gibtsnicht'] }, prefs: { fav: ['first-1'] } }, B);
    assert.equal(me.status, 200); assert.equal(me.json.user.name, 'Beat Muster');
    assert.deepEqual(me.json.profile.homes.length <= 1, true);
    assert.deepEqual(me.json.prefs.fav, ['first-1']);
    assert.equal(me.json.stats.flights, 13);
    // Pilotentyp wird mit dem Flug gespeichert (vom Server, nicht von der App) und bleibt beim Ändern
    assert.equal((await call('PUT', '/api/me', { profile: { license: 'brevetXc', styles: ['xc', 'thermal'], weight: 90, wingArea: 22 }, prefs: { level: 'expert' } }, B)).status, 200);
    let fx = await call('PUT', '/api/logbook/flight/f3', { date: '2026-10-03', siteId: 'first-1', afcVerdict: 'streng', pilot: { level: 'careful', license: 'student' } }, B);
    assert.equal(fx.json.item.pilot.level, 'expert'); assert.deepEqual(fx.json.item.pilot.styles, ['xc', 'thermal']); assert.equal(fx.json.item.pilot.load, 4.09);
    assert.equal((await call('PUT', '/api/me', { prefs: { level: 'normal' } }, B)).status, 200);
    fx = await call('PUT', '/api/logbook/flight/f3', { date: '2026-10-03', siteId: 'first-1', afcVerdict: 'streng', note: 'geändert' }, B);
    assert.equal(fx.json.item.pilot.level, 'expert', 'Typ vom ersten Speichern');
    // Profilbild
    const jpg = 'data:image/jpeg;base64,' + Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 74, 70, 73, 70]).toString('base64');
    const ph = await call('PUT', '/api/me/photo', { photo: jpg }, B);
    assert.equal(ph.status, 200); assert.ok(ph.json.user.photo.startsWith('/api/photo/'));
    const img = await fetch(base + ph.json.user.photo, { headers: { Cookie: A } });
    assert.equal(img.status, 200); assert.equal(img.headers.get('content-type'), 'image/jpeg');
    assert.equal((await fetch(base + ph.json.user.photo)).status, 401);
    // Rückmeldung und Fehlerbericht
    assert.equal((await call('POST', '/api/feedback', { kind: 'nofly', reason: 'wind', site: 'niederhorn-1', score: 82 }, B)).status, 200);
    assert.equal((await call('POST', '/api/feedback', { kind: 'idea', text: 'Bitte Webcam am First' }, B)).status, 200);
    assert.equal((await call('POST', '/api/client-error', { msg: 'TypeError: x is undefined', src: '/app.js', line: 10 }, B)).status, 200);
    assert.equal((await call('POST', '/api/client-error', { msg: 'TypeError: x is undefined', src: '/app.js', line: 10 }, B)).status, 200);
    // Nutzungsmessung: nur angemeldet, nur Zähler, Admin sieht die Summe
    assert.equal((await call('POST', '/api/usage', { ev: [{ k: 'tab', key: 'map', n: 1, s: 30 }] })).status, 401);
    assert.equal((await call('POST', '/api/usage', { ev: [{ k: 'sess', key: 'all', n: 1, s: 90 }, { k: 'tab', key: 'map', n: 2, s: 60 }, { k: 'feat', key: 'compare', n: 1 }, { k: 'hack', key: 'x', n: 1 }] }, B)).status, 200);
    assert.equal((await call('POST', '/api/usage', { ev: [{ k: 'tab', key: 'map', n: 1, s: 30 }, { k: 'exit', key: 'tab:decide', n: 1 }] }, B)).status, 200);
    assert.equal((await call('POST', '/api/usage', { ev: [{ k: 'sess', key: 'all', n: 1, s: 600 }] }, A)).status, 200);
    assert.equal((await call('GET', '/api/admin/usage', null, B)).status, 403);
    const us = (await call('GET', '/api/admin/usage?days=7', null, A)).json;
    assert.equal(us.pilots, 1, 'Admin zählt standardmässig nicht mit');
    assert.equal(us.sessions, 1); assert.equal(us.tabs[0].key, 'map'); assert.equal(us.tabs[0].secs, 90); assert.equal(us.tabs[0].n, 3);
    assert.equal(us.feats[0].key, 'compare'); assert.equal(us.exits[0].key, 'tab:decide'); assert.equal(us.daily.length, 7);
    assert.equal((await call('GET', '/api/admin/usage?days=7&admin=1', null, A)).json.pilots, 2);
    // Admin-Übersicht nur für Lars
    assert.equal((await call('GET', '/api/admin/overview', null, B)).status, 403);
    const ov = await call('GET', '/api/admin/overview', null, A);
    assert.equal(ov.status, 200);
    assert.equal(ov.json.users.length, 2);
    assert.equal(ov.json.feedback.length, 2);
    assert.equal(ov.json.errors[0].n, 2);
    const xc = ov.json.groups.find(g => g.key === 's:xc');
    assert.equal(xc.pilots, 1); assert.equal(xc.flights, 2, 'älterer Flug ohne Typ bekommt das heutige Profil'); assert.equal(xc.streng, 2); assert.equal(xc.nofly.wind, 1);
    assert.ok(ov.json.groups.find(g => g.key === 'l:expert').flights >= 1);
    assert.equal(ov.json.verdicts.streng, 2);
    assert.equal(ov.json.usage.today, 2); assert.equal(ov.json.users[0].days14, 1);
    assert.ok(Array.isArray(ov.json.learned)); assert.ok(ov.json.learned.length >= 1); assert.ok('normal' in ov.json.learned[0].adj);
    assert.equal(ov.json.backup.hasKey, false);
    assert.equal(ov.json.invites.find(i => i.kind === 'invite' && i.usedBy).usedBy, 'Beat Muster');
    // Ganze Sicherung: nur Admin im Browser, oder der Mac mit dem Sicherungs-Schlüssel
    assert.equal((await call('GET', '/api/admin/backup', null, B)).status, 403);
    assert.equal((await fetch(base + '/api/sicherung', { headers: { 'X-AFC-Sicherung': 'x'.repeat(40) } })).status, 403);
    const bk = await fetch(base + '/api/admin/backup', { headers: { ...H, Cookie: A } });
    assert.equal(bk.status, 200); assert.equal(bk.headers.get('content-type'), 'application/gzip');
    const tgz = Buffer.from(await bk.arrayBuffer());
    assert.equal(tgz[0], 0x1f); assert.equal(tgz[1], 0x8b);
    const kr = await call('POST', '/api/admin/backup/key', null, A); const key = kr.json?.key || ''; if (!key) console.log('KEY', kr.status, kr.json);
    assert.ok(key.length >= 40, JSON.stringify([kr.status, kr.json]));
    const mac = await fetch(base + '/api/sicherung', { headers: { 'X-AFC-Sicherung': key } });
    assert.equal(mac.status, 200); assert.ok((await mac.arrayBuffer()).byteLength > 1000);
    const bs = (await call('GET', '/api/admin/backup/status', null, A)).json;
    assert.equal(bs.hasKey, true); assert.ok(bs.mac); assert.equal(bs.last.by, 'mac');
    for (let i = 0; i < 20 && fs.readdirSync(dir).some(f => f.startsWith('tmp-sicherung-')); i++) await new Promise(r => setTimeout(r, 100));
    assert.ok(!fs.readdirSync(dir).some(f => f.startsWith('tmp-sicherung-')), 'Zwischenordner aufgeräumt');
    assert.equal((await call('PUT', '/api/admin/survey', { on: true }, A)).status, 200);
    assert.equal((await call('GET', '/api/me', null, B)).json.survey, true);
    assert.equal((await call('POST', '/api/feedback', { kind: 'survey', answers: { nps: 9, gut: 'Begründungen' } }, B)).status, 200);
    assert.equal((await call('GET', '/api/me', null, B)).json.survey, false);
    // Status: Betriebsdetails nur für den Admin
    assert.equal((await call('GET', '/api/status', null, B)).json.admin, false);
    assert.equal((await call('GET', '/api/status', null, B)).json.openMeteo, undefined);
    // Anmelden, Abmelden, falsches Passwort
    assert.equal((await call('POST', '/api/auth/login', { email: 'beat@test.ch', password: 'falsch-falsch' })).status, 401);
    const li = await call('POST', '/api/auth/login', { email: 'BEAT@test.ch', password: 'Grindelwald-1' });
    assert.equal(li.status, 200); assert.ok(li.cookie);
    assert.equal((await call('POST', '/api/auth/logout', null, li.cookie)).status, 200);
    assert.equal((await call('GET', '/api/me', null, li.cookie)).status, 401);
    // Passwort vergessen: Lars erstellt einen Link
    const rs = await call('POST', '/api/admin/invite', { kind: 'reset', uid: be.json.user.id }, A);
    assert.equal(rs.status, 200);
    st = await call('GET', '/api/auth/state?invite=' + rs.json.code);
    assert.equal(st.json.invite.kind, 'reset'); assert.equal(st.json.invite.name, 'Beat Muster');
    const nr = await call('POST', '/api/auth/reset', { invite: rs.json.code, password: 'Neues-Passwort-9' });
    assert.equal(nr.status, 200);
    assert.equal((await call('GET', '/api/me', null, B)).status, 401, 'alte Sitzungen abgemeldet');
    const B2 = nr.cookie;
    // Export und Konto löschen
    const ex = await fetch(base + '/api/me/export', { headers: { ...H, Cookie: B2 } });
    const exj = await ex.json();
    assert.equal(exj.flugbuch.flights.length, 2); assert.equal(exj.rueckmeldungen.length, 3);
    assert.equal((await call('DELETE', '/api/me', { password: 'falsch-falsch' }, B2)).status, 400);
    // Spuren in Nebentabellen: Wetter zu Flügen, Code der Warteliste, Eintrag auf der Warteliste
    assert.equal((await call('GET', '/api/me/warteliste', null, B2)).status, 200);
    const uidB = be.json.user.id;
    {
      const { DatabaseSync } = await import('node:sqlite');
      const d = new DatabaseSync(path.join(dir, 'afc.sqlite'));
      d.prepare("INSERT INTO flight_wx(uid,fid,k,data,at) VALUES(?,?,?,?,?)").run(uidB, 'f1', 'k', '{}', '2026-12-23');
      d.prepare("INSERT INTO waitlist(email,name,at) VALUES(?,?,?)").run('Beat@Test.ch', 'Beat', '2026-12-01');
      d.close();
    }
    assert.equal((await call('DELETE', '/api/me', { password: 'Neues-Passwort-9' }, B2)).status, 200);
    {
      const { DatabaseSync } = await import('node:sqlite');
      const d = new DatabaseSync(path.join(dir, 'afc.sqlite'), { readOnly: true });
      const tabs = d.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(r => r.name);
      for (const t of tabs) {
        const cols = d.prepare(`PRAGMA table_info(${t})`).all().map(c => c.name);
        for (const c of cols.filter(c => ['uid', 'owner', 'used_by', 'by_uid'].includes(c))) assert.equal(d.prepare(`SELECT COUNT(*) n FROM ${t} WHERE ${c}=?`).get(uidB).n, 0, `nach dem Löschen nichts mehr in ${t}.${c}`);
      }
      assert.equal(d.prepare("SELECT COUNT(*) n FROM waitlist WHERE lower(email)='beat@test.ch'").get().n, 0, 'Warteliste mit derselben Adresse gelöscht');
      d.close();
    }
    assert.equal((await call('POST', '/api/auth/login', { email: 'beat@test.ch', password: 'Neues-Passwort-9' })).status, 401);
    assert.equal((await call('GET', '/api/admin/overview', null, A)).json.users.length, 1);
    assert.ok(fs.readdirSync(dir).some(f => f.startsWith('afc-vor-konten-')), 'Kopie vor der Umstellung');
    // Gruppenlink: ein Link für mehrere, zählt mit, danach voll
    assert.equal((await call('POST', '/api/admin/invite', { kind: 'group', max: 1 }, A)).status, 400);
    const gr = await call('POST', '/api/admin/invite', { kind: 'group', max: 2, note: 'Club' }, A);
    assert.equal(gr.status, 200); assert.equal(gr.json.max, 2);
    assert.equal((await call('GET', '/api/auth/state?invite=' + gr.json.code)).json.invite.ok, true);
    assert.equal((await call('POST', '/api/auth/register', { invite: gr.json.code, name: 'G1', email: 'g1@test.ch', password: 'Grindelwald-1', terms: 'on' })).status, 200);
    assert.equal((await call('POST', '/api/auth/register', { invite: gr.json.code, name: 'G2', email: 'g2@test.ch', password: 'Grindelwald-1', terms: 'on' })).status, 200);
    assert.equal((await call('POST', '/api/auth/register', { invite: gr.json.code, name: 'G3', email: 'g3@test.ch', password: 'Grindelwald-1', terms: 'on' })).status, 400, 'Gruppenlink voll');
    const gov = await call('GET', '/api/admin/overview', null, A);
    if (gov.status === 200) { const g = gov.json.invites.find(x => x.code === gr.json.code); assert.equal(g.uses, 2); assert.equal(g.max, 2); }
  } finally { child.kill(); await mock.close(); }
});

test('Austausch: Beiträge, Antworten, Bin dabei, Tagesbild je Startplatz', async () => {
  const mock = await startMock('good');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'afc-grp-'));
  const port = 18798, base = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, ['server.js'], { cwd: path.resolve(import.meta.dirname, '..'), env: { ...process.env, PORT: String(port), AFC_DATA_DIR: dir, AFC_OPENMETEO_URL: mock.url, AFC_SMN_URL: mock.url, AFC_STATION_META_URL: mock.url + '/meta_stations.csv', AFC_UPDATE_CHECK: '0', AFC_AIRSPACE_URL: mock.url, AFC_OBSTACLE_URL: mock.url + '/ch.bazl.luftfahrthindernis/luftfahrthindernis/luftfahrthindernis_4326.kmz', AFC_BACKUP_DIR: '', XPC_SERVICE_NAME: '', AFC_AUTOSTART: '' }, stdio: 'ignore' });
  const H = { 'X-AFC-Client': 'testgeraet-12345', 'Content-Type': 'application/json' };
  const call = async (method, p, body, cookie) => {
    const r = await fetch(base + p, { method, headers: { ...H, ...(cookie ? { Cookie: cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const set = r.headers.get('set-cookie');
    return { status: r.status, json: await r.json().catch(() => null), cookie: set ? set.split(';')[0] : null };
  };
  try {
    for (let i = 0; i < 80; i++) { try { if ((await fetch(base + '/api/plan')).status === 200) break; } catch {} await new Promise(r => setTimeout(r, 250)); }
    const A = (await call('POST', '/api/auth/setup', { name: 'Lars', email: 'lars@test.ch', password: 'Niesen-Soaring' })).cookie;
    const inv = await call('POST', '/api/admin/invite', { note: 'Beat' }, A);
    const B = (await call('POST', '/api/auth/register', { invite: inv.json.code, name: 'Beat', email: 'beat@test.ch', password: 'Grindelwald-1', terms: 'on' })).cookie;
      // Austausch: Beiträge, Antwort, «Bin dabei», Tagesbild je Startplatz, Namen nur mit Freigabe
        const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Zurich' });
        assert.equal((await call('GET', '/api/community')).status, 401);
        // Webcam-Check: eine Adresse je Startplatz für alle; ändern darf nur, wer sie hinterlegt hat, oder der Admin
        assert.equal((await call('GET', '/api/cams')).status, 401);
        assert.equal((await call('PUT', '/api/cams', { id: 'gibt-es-nicht', u: 'https://cam.example.ch/a.jpg' }, B)).status, 400);
        assert.equal((await call('PUT', '/api/cams', { id: 'niesen', u: 'http://192.168.1.5/a.jpg' }, B)).status, 400);
        assert.equal((await call('PUT', '/api/cams', { id: 'niesen', u: 'https://cam.example.ch/a.jpg' }, B)).status, 200);
        const camA = (await call('GET', '/api/cams', null, A)).json.cams.niesen;
        assert.equal(camA.u, 'https://cam.example.ch/a.jpg'); assert.equal(camA.by, 'Beat'); assert.equal(camA.own, true);   // Admin darf ändern
        assert.equal((await call('PUT', '/api/cams', { id: 'niesen', u: 'https://cam.example.ch/b.jpg' }, A)).status, 200);
        assert.equal((await call('PUT', '/api/cams', { id: 'niesen', u: 'https://cam.example.ch/c.jpg' }, B)).status, 403);
        assert.equal((await call('GET', '/api/cams', null, B)).json.cams.niesen.own, false);
        // Ausrichtung in der 3D-Welt (geo): nur wer darf, nur gültige Werte, gleiche Adresse behält sie, neue Adresse verwirft sie
        const geo = { lat: 46.6525, lon: 7.6510, h: 2366, az: 382, tilt: -5, fov: 64, roll: 0 };
        assert.equal((await call('PUT', '/api/cams', { id: 'niesen', geo }, B)).status, 403);
        assert.equal((await call('PUT', '/api/cams', { id: 'niesen', geo: { ...geo, lat: 52 } }, A)).status, 400);
        assert.equal((await call('PUT', '/api/cams', { id: 'stockhorn-1', geo }, A)).status, 400, 'ohne Webcam keine Ausrichtung');
        let g = (await call('PUT', '/api/cams', { id: 'niesen', geo }, A)).json.cams.niesen;
        assert.equal(g.u, 'https://cam.example.ch/b.jpg'); assert.equal(g.geo.az, 22); assert.equal(g.geo.by, 'Lars');
        assert.equal((await call('GET', '/api/cams', null, B)).json.cams.niesen.geo.fov, 64);
        g = (await call('PUT', '/api/cams', { id: 'niesen', u: 'https://cam.example.ch/b.jpg' }, A)).json.cams.niesen;
        assert.equal(g.geo?.az, 22, 'gleiche Adresse behält die Ausrichtung');
        g = (await call('PUT', '/api/cams', { id: 'niesen', u: 'https://cam.example.ch/d.jpg' }, A)).json.cams.niesen;
        assert.equal(g.geo, undefined, 'neue Adresse: Ausrichtung weg');
        assert.equal((await call('PUT', '/api/cams', { id: 'niesen', u: '' }, A)).json.cams.niesen, undefined);
        assert.equal((await call('PUT', '/api/logbook/flight/cf1', { date: today, siteId: 'niesen-x', siteName: 'Niesen', durMin: 75, rating: 5, km: 12 }, B)).status, 200);
        let c = await call('GET', '/api/community', null, A);
        assert.equal(c.status, 200);
        const ni = c.json.sites.find(x => x.siteId === 'niesen-x');
        assert.equal(ni.flights, 1); assert.equal(ni.rating, 5); assert.deepEqual(ni.names, [], 'ohne Freigabe kein Name');
        assert.equal((await call('PUT', '/api/me', { prefs: { shareName: true } }, B)).status, 200);
        c = await call('GET', '/api/community', null, A);
        assert.deepEqual(c.json.sites.find(x => x.siteId === 'niesen-x').names, ['Beat']);
        assert.equal((await call('POST', '/api/community', { text: '  ' }, B)).status, 400);
        const po = await call('POST', '/api/community', { kind: 'plan', text: 'Morgen 11 Uhr Niesen, wer kommt?', siteId: 'niesen-x', siteName: 'Niesen', date: '2000-01-01' }, B);
        assert.equal(po.status, 200);
        const plan = po.json.posts[0];
        assert.equal(plan.kind, 'plan'); assert.equal(plan.date, today, 'Datum in der Vergangenheit wird heute'); assert.equal(plan.who.name, 'Beat'); assert.equal(plan.mine, true);
        c = await call('POST', `/api/community/${plan.id}/like`, null, A);
        assert.equal(c.json.posts[0].likes, 1); assert.equal(c.json.posts[0].liked, true);
        c = await call('POST', '/api/community', { parent: plan.id, text: 'Bin dabei!' }, A);
        assert.equal(c.json.posts[0].replies[0].who.name, 'Lars');
        assert.equal((await call('DELETE', `/api/community/${plan.id}`, null, A)).status, 200, 'Admin darf löschen');
        const p2 = await call('POST', '/api/community', { kind: 'warn', text: 'Bise am Start' }, A);
        assert.equal((await call('DELETE', `/api/community/${p2.json.posts[0].id}`, null, B)).status, 403, 'fremde Beiträge nicht');
        assert.equal(p2.json.posts.length, 1, 'gelöschter Beitrag samt Antwort weg');
        assert.equal((await call('DELETE', '/api/logbook/flight/cf1', null, B)).status, 200);

  } finally { child.kill(); await mock.close(); }
});

test('Eigener Server (AFC_SERVER=1): Admin darf über den öffentlichen Zugang Updates prüfen, andere nicht', async () => {
  const mock = await startMock('good');
  const run = async (port, server) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'afc-srv-'));
    const base = `http://127.0.0.1:${port}`;
    const child = spawn(process.execPath, ['server.js'], { cwd: path.resolve(import.meta.dirname, '..'), env: { ...process.env, PORT: String(port), AFC_DATA_DIR: dir, AFC_OPENMETEO_URL: mock.url, AFC_SMN_URL: mock.url, AFC_STATION_META_URL: mock.url + '/meta_stations.csv', AFC_UPDATE_CHECK: '0', AFC_AIRSPACE_URL: mock.url, AFC_OBSTACLE_URL: mock.url + '/ch.bazl.luftfahrthindernis/luftfahrthindernis/luftfahrthindernis_4326.kmz', AFC_BACKUP_DIR: '', XPC_SERVICE_NAME: '', AFC_AUTOSTART: '', AFC_SERVER: server ? '1' : '' }, stdio: 'ignore' });
    const H = { 'X-AFC-Client': 'testgeraet-12345', 'Content-Type': 'application/json' };
    try {
      for (let i = 0; i < 80; i++) { try { if ((await fetch(base + '/api/meta')).status === 200) break; } catch {} await new Promise(r => setTimeout(r, 250)); }
      const F = { ...H, 'Tailscale-Funnel-Request': '?1' };
      // ohne Konten: auch auf dem Server nichts von aussen
      assert.equal((await fetch(base + '/api/update/check', { method: 'POST', headers: F })).status, 403);
      const ad = await fetch(base + '/api/auth/setup', { method: 'POST', headers: H, body: JSON.stringify({ name: 'Lars', email: 'lars@test.ch', password: 'Niesen-Soaring' }) });
      const A = ad.headers.get('set-cookie').split(';')[0];
      const inv = await (await fetch(base + '/api/admin/invite', { method: 'POST', headers: { ...H, Cookie: A }, body: '{}' })).json();
      const pi = await fetch(base + '/api/auth/register', { method: 'POST', headers: H, body: JSON.stringify({ code: inv.code, name: 'Beat', email: 'beat@test.ch', password: 'Niesen-Soaring', terms: 'on' }) });
      const B = pi.headers.get('set-cookie')?.split(';')[0];
      return {
        admin: (await fetch(base + '/api/update/check', { method: 'POST', headers: { ...F, Cookie: A } })).status,
        pilot: B ? (await fetch(base + '/api/update/check', { method: 'POST', headers: { ...F, Cookie: B } })).status : 403
      };
    } finally { child.kill(); }
  };
  try {
    assert.deepEqual(await run(18801, true), { admin: 200, pilot: 403 });
    assert.deepEqual(await run(18802, false), { admin: 403, pilot: 403 }, 'auf dem Mac bleibt es wie bisher');
  } finally { await mock.close(); }
});
