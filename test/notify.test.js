import test from 'node:test';
import assert from 'node:assert/strict';
import { buildNotices, cleanPrefs, goodDayNotice, foehnNotice, askFlownNotice } from '../lib/notify.js';

const site = (id, name, score, extra = {}) => ({ id, name, days: [{ best: null }, { best: score === null ? null : { score, from: 11, to: 15, decision: { label: score >= 85 ? 'Starten' : 'Prüfen' } } }], ...extra });
const hours = f => Array.from({ length: 12 }, (_, i) => ({ h: 7 + i, foehn: f(7 + i) }));
const plan = (sites, f0 = () => 'ok', f1 = () => 'ok') => ({ dates: ['2026-11-02', '2026-11-03'], sites, region: { days: [{ hours: hours(f0) }, { hours: hours(f1) }] } });

test('Guter Flugtag morgen: Favoriten zuerst, Schwelle, gesperrte Plätze nie', () => {
  const p = plan([site('a', 'Amisbühl', 86), site('n', 'Niesen', 90, { blocked: true }), site('f', 'First', 78), site('m', 'Männlichen', 60)]);
  const n = goodDayNotice(p, 1, cleanPrefs({}));
  assert.equal(n.title, 'Morgen 86 am Amisbühl');
  assert.match(n.body, /11–15 Uhr \(Starten\)\. Auch gut: First 78\./);
  assert.equal(n.key, 'good:2026-11-03');
  assert.equal(goodDayNotice(p, 1, cleanPrefs({ favs: ['m'] })), null);   // Favorit nur 60
  assert.equal(goodDayNotice(p, 1, cleanPrefs({ favs: ['f'] })).title, 'Morgen 78 am First');
  assert.equal(goodDayNotice(p, 1, cleanPrefs({ threshold: 85, favs: ['f'] })), null);
});

test('Föhn: Warnung bei K.-o., Hinweis erst ab zwei Stunden Vorsicht', () => {
  assert.equal(foehnNotice(plan([], undefined, h => (h >= 13 ? 'danger' : 'ok')), 1).title, 'Föhnwarnung morgen');
  assert.match(foehnNotice(plan([], undefined, h => (h >= 13 ? 'danger' : 'ok')), 1).body, /ab etwa 13 Uhr/);
  assert.equal(foehnNotice(plan([], undefined, h => (h === 12 ? 'warn' : 'ok')), 1), null);
  assert.equal(foehnNotice(plan([], h => (h >= 10 && h <= 11 ? 'warn' : 'ok')), 0).title, 'Föhn möglich heute');
  assert.equal(foehnNotice(plan([], undefined, h => (h === 20 ? 'danger' : 'ok')), 1), null);   // nur Tagesstunden
});

test('Morgens Föhn und Ausrüstung, abends Ausblick; abgeschaltete Arten fehlen', () => {
  const now = Date.parse('2026-11-02T07:00:00Z');
  const gear = [{ id: 'r', type: 'reserve', brand: 'Supair', model: 'Light', packedLast: '2026-05-10', packMonths: 6 }, { id: 'old', type: 'reserve', retired: true, packedLast: '2020-01-01', packMonths: 6 }];
  const p = plan([site('a', 'Amisbühl', 86)], h => (h === 9 ? 'danger' : 'ok'));
  const m = buildNotices({ phase: 'morning', plan: p, prefs: cleanPrefs({}), gear, now });
  assert.deepEqual(m.map(x => x.title), ['Föhnwarnung heute', 'Retter packen bald fällig']);
  assert.equal(buildNotices({ phase: 'morning', plan: p, prefs: cleanPrefs({ gear: false, foehn: false }), gear, now }).length, 0);
  assert.deepEqual(buildNotices({ phase: 'evening', plan: p, prefs: cleanPrefs({}), gear, now }).map(x => x.title), ['Morgen 86 am Amisbühl']);
  assert.deepEqual(cleanPrefs({ threshold: 99, level: 'x' }), { good: true, foehn: true, gear: true, health: true, review: true, group: true, replies: true, threshold: 75, favs: [], level: 'normal' });
});

test('Abends Rückblick für heutige Flüge ohne Rückmeldung', async () => {
  const { buildNotices, cleanPrefs } = await import('../lib/notify.js');
  const flights = [{ id: 'a1', date: '2026-07-12', siteName: 'Niesen', afcVerdict: '' }, { id: 'a2', date: '2026-07-12', afcVerdict: 'richtig' }, { id: 'a3', date: '2026-07-11' }];
  const plan = { dates: ['2026-07-12'], sites: [], region: { days: [] } };
  const n = buildNotices({ phase: 'evening', plan, prefs: cleanPrefs({}), flights });
  const rv = n.filter(x => x.key.startsWith('review:'));
  assert.equal(rv.length, 1);
  assert.match(rv[0].title, /Niesen/);
  assert.equal(rv[0].url, '/?tab=book&flight=a1');
  assert.equal(buildNotices({ phase: 'evening', plan, prefs: cleanPrefs({ review: false }), flights }).filter(x => x.key.startsWith('review:')).length, 0);
});

test('Gruppe: Mitteilung bei neuen Beiträgen, Antworten nur an Beteiligte, nie an sich selbst, nachts nicht', async () => {
  const { groupNotice, cleanPrefs } = await import('../lib/notify.js');
  const on = cleanPrefs({}), post = { id: 7, uid: 'a', parent: null, kind: 'plan', text: 'Morgen Niesen 11 Uhr', siteName: 'Niesen', name: 'Beat' };
  assert.equal(on.group, true); assert.equal(on.replies, true);
  const n = groupNotice(post, 'b', on, new Set(), 12);
  assert.equal(n.title, 'Beat geht fliegen · Niesen'); assert.equal(n.url, '/?tab=group'); assert.equal(n.key, 'post:7');
  assert.equal(groupNotice(post, 'a', on, new Set(), 12), null, 'nicht an sich selbst');
  assert.equal(groupNotice(post, 'b', on, new Set(), 23), null, 'nachts nicht');
  assert.equal(groupNotice(post, 'b', cleanPrefs({ group: false }), new Set(), 12), null);
  const reply = { id: 8, uid: 'c', parent: 7, text: 'Bin dabei!', name: 'Sara' };
  assert.equal(groupNotice(reply, 'b', on, new Set(['a', 'c']), 12), null, 'nicht beteiligt');
  assert.equal(groupNotice(reply, 'a', on, new Set(['a', 'c']), 12).title, 'Sara hat geantwortet');
  assert.equal(groupNotice(reply, 'a', cleanPrefs({ replies: false }), new Set(['a', 'c']), 12), null);
});

test('Abends «Bist du heute geflogen?»: nur ohne Flug heute, nur an fliegbaren Tagen, nicht nach «nicht gestartet»', () => {
  const today = '2026-11-02';
  const day = sc => ({ id: 'a', name: 'Amisbühl', days: [{ best: { score: sc, from: 11, to: 15 } }] });
  const p = sc => ({ dates: [today], sites: [day(sc)], region: { days: [{ hours: hours(() => 'ok') }] } });
  const n = askFlownNotice(p(72), [], today, cleanPrefs({}), 40);
  assert.equal(n.key, 'flown:' + today); assert.equal(n.url, '/?quick=1&qs=a'); assert.match(n.body, /noch 40/);
  assert.match(n.body, /^Geflogen ab Amisbühl\?/, 'nennt den wahrscheinlichsten Startplatz');
  assert.deepEqual(n.actions.map(x => x.action), ['richtig', 'streng'], 'ein Tipp direkt in der Meldung');
  assert.equal(askFlownNotice(p(50), [], today, cleanPrefs({})), null, 'schlechter Tag: nicht fragen');
  assert.equal(askFlownNotice(p(72), [{ date: today, id: 'x', afcVerdict: 'richtig' }], today, cleanPrefs({})), null, 'Flug schon da');
  const all = buildNotices({ phase: 'evening', plan: p(72), prefs: cleanPrefs({ good: false, foehn: false }), today });
  assert.ok(all.some(x => x.key === 'flown:' + today));
  const no = buildNotices({ phase: 'evening', plan: p(72), prefs: cleanPrefs({ good: false, foehn: false }), today, noflyToday: true });
  assert.ok(!no.some(x => x.key === 'flown:' + today));
  const off = buildNotices({ phase: 'evening', plan: p(72), prefs: cleanPrefs({ good: false, foehn: false, review: false }), today });
  assert.ok(!off.some(x => x.key === 'flown:' + today));
});
