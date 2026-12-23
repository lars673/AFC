import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createBahnen, bahnTag, normPerioden, jungfrauPerioden, jungfrauHeute, dayText, bahnPayload } from '../lib/bahnen.js';

const DATA = JSON.parse(fs.readFileSync(new URL('../lib/bahnen.json', import.meta.url), 'utf8'));
const SITES = JSON.parse(fs.readFileSync(new URL('../lib/sites.json', import.meta.url), 'utf8')).sites;

test('bahnen.json: jede Bahn hat Name und Link, Perioden lückenlos lesbar, Startplätze gibt es', () => {
  const ids = new Set(SITES.map(s => s.id));
  for (const [id, b] of Object.entries(DATA.bahnen)) {
    assert.ok(b.name && /^https:\/\//.test(b.url), id);
    const per = normPerioden(b.perioden);
    assert.equal(per.length, b.perioden.length, id + ': Periode mit falschem Datum');
    for (let i = 1; i < per.length; i++) assert.ok(per[i].von > per[i - 1].bis, `${id}: Perioden überlappen bei ${per[i].von}`);
  }
  for (const [sid, s] of Object.entries(DATA.sites)) {
    assert.ok(ids.has(sid), 'unbekannter Startplatz ' + sid);
    for (const b of s.b) assert.ok(DATA.bahnen[b], `${sid}: Bahn ${b} fehlt`);
  }
});

test('Männlichen 8.12.2026: beide Bahnen in Revision, wieder ab Samstag 12.12. (Rückmeldung der Tester)', () => {
  const B = createBahnen(DATA);
  const r = B.forSite('maennlichen', ['2026-12-08', '2026-12-11', '2026-12-12'], '2026-12-08');
  assert.equal(r.days['2026-12-08'].k, 'zu');
  assert.equal(r.days['2026-12-08'].ab, '2026-12-12');
  assert.match(r.days['2026-12-08'].txt, /^Männlichenbahnen .*geschlossen \(Revision\), wieder ab Sa 12\.12\./);
  assert.equal(r.days['2026-12-11'].k, 'zu');
  assert.equal(r.days['2026-12-12'].k, 'offen');
  assert.match(r.days['2026-12-12'].txt, /letzte Bergfahrt 16:15/);   // die spätere der beiden Bahnen
});

test('Zwei Bahnen: offen, sobald eine fährt (Männlichen über Wengen, Grindelwald zu)', () => {
  const B = createBahnen(DATA);
  const r = B.forSite('maennlichen', ['2027-05-20'], '2027-05-20');   // GGM bis 28.5. zu, LWM ab 15.5. offen
  assert.equal(r.days['2027-05-20'].k, 'offen');
  assert.deepEqual(r.days['2027-05-20'].b, ['jb-lwm']);
  assert.match(r.days['2027-05-20'].txt, /Gondelbahn Grindelwald–Männlichen geschlossen bis Fr 28\.5\./);
});

test('Ganzjährige Bahn ohne bekannte Revision: offen ohne Behauptung; saisonale Bahn nach dem Fahrplan: unbekannt', () => {
  const B = createBahnen(DATA);
  assert.equal(B.forSite('niederhorn-1', ['2026-12-18'], '2026-12-08').days['2026-12-18'].k, 'zu');
  assert.equal(B.forSite('niederhorn-1', ['2026-12-19'], '2026-12-08').days['2026-12-19'].k, 'offen');
  const st = B.forSite('stockhorn-1', ['2027-04-15'], '2027-04-15').days['2027-04-15'];
  assert.equal(st.k, 'unbekannt');
  assert.match(st.txt, /noch nicht veröffentlicht/);
  assert.equal(B.forSite('wispile-1', ['2026-12-08'], '2026-12-08').days['2026-12-08'].k, 'unbekannt');
  assert.equal(B.forSite('amis-chalet', ['2026-12-08'], '2026-12-08'), null);   // mit dem Auto erreichbar
});

test('Nur bestimmte Wochentage (Tschentenalp im Mai Do bis So)', () => {
  const b = { perioden: [['2027-05-06', '2027-05-16', 'o', { tage: [4, 5, 6, 0] }], ['2027-05-17', '2027-10-17', 'o', {}]] };
  const per = normPerioden(b.perioden);
  const mo = bahnTag(b, per, '2027-05-10');   // Montag
  assert.equal(mo.k, 'zu');
  assert.equal(mo.ab, '2027-05-13');
  assert.match(mo.t, /nur Do, Fr, Sa, So/);
  assert.equal(bahnTag(b, per, '2027-05-13').k, 'offen');
});

test('Geschlossen bis zum Ende der bekannten Daten: kein erfundenes Öffnungsdatum', () => {
  const b = { perioden: [['2027-01-01', '2027-01-31', 'z', { t: 'Revision' }]] };
  const r = bahnTag(b, normPerioden(b.perioden), '2027-01-10');
  assert.equal(r.k, 'zu');
  assert.equal(r.ab, null);
});

test('Jungfraubahnen: Perioden und heutiger Zustand aus der Antwort von jungfrau.ch', () => {
  const sch = d => ({ day: d, operatingState: 'OPEN', lastAscentTime: '16:00' });
  const per = jungfrauPerioden({ operatingData: [
    { periodTitle: { text: 'Eingestellt aufgrund von Revisionsarbeiten.' }, isSpecialPeriod: false, range: { startDate: '2026-10-26', endDate: '2026-12-11' }, availability: { type: 'ALWAYS_CLOSED' } },
    { isSpecialPeriod: false, range: { startDate: '2026-12-12', endDate: '2027-01-29' }, availability: { type: 'SCHEDULED_RAILWAY', schedules: ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY', 'SUNDAY'].map(sch) } },
    { isSpecialPeriod: false, range: { startDate: '2027-02-01', endDate: '2027-02-28' }, availability: { type: 'SCHEDULED_RAILWAY', schedules: ['SATURDAY', 'SUNDAY'].map(sch) } },
    { range: { startDate: 'kaputt', endDate: '2027-01-01' } }
  ] });
  assert.equal(per.length, 3);
  assert.deepEqual([per[0].o, per[0].t], [false, 'Revision']);
  assert.deepEqual([per[1].o, per[1].last, per[1].tage], [true, '16:00', null]);
  assert.deepEqual(per[2].tage, [6, 0]);
  assert.deepEqual(jungfrauHeute({ state: 'CLOSED', operatingLabel: 'Geschlossen', messages: [{ periodTitle: { text: 'Eingestellt aufgrund von Wind' } }] }).k, 'zu');
  assert.equal(jungfrauHeute({ state: 'CLOSED', operatingLabel: 'Geschlossen', messages: [{ periodTitle: { text: 'Eingestellt aufgrund von Wind' } }] }).t, 'Wind');
  assert.equal(jungfrauHeute({ state: 'OPEN' }).k, 'offen');
  assert.equal(jungfrauHeute({ state: 'IRGENDWAS' }), null);   // unbekannt: nichts behaupten
});

test('Live heute geht vor dem Fahrplan, aber nur frisch; die Live-Perioden ersetzen die gespeicherten', () => {
  const B = createBahnen(DATA);
  B.setLive('jb-first', { heute: { k: 'zu', t: 'Wind' }, at: Date.now() });
  const r = B.forSite('first', ['2026-12-08', '2026-12-09'], '2026-12-08');
  assert.equal(r.days['2026-12-08'].k, 'zu');
  assert.match(r.days['2026-12-08'].txt, /Firstbahn geschlossen \(Wind\)/);
  assert.equal(r.days['2026-12-09'].k, 'offen');   // morgen gilt der Fahrplan
  B.setLive('jb-first', { at: Date.now() - 4 * 3600000 });
  assert.equal(B.forSite('first', ['2026-12-08'], '2026-12-08').days['2026-12-08'].k, 'offen');
  B.setLive('jb-schynige', { perioden: normPerioden([['2026-12-01', '2026-12-31', 'o', {}]]) });
  assert.equal(B.forSite('schynige-1', ['2026-12-10'], '2026-12-08').days['2026-12-10'].k, 'offen');
});

test('Texte und Sammelantwort', () => {
  assert.equal(dayText('2026-12-09', '2026-12-08'), 'morgen');
  assert.equal(dayText('2026-12-12', '2026-12-08'), 'Sa 12.12.');
  assert.equal(dayText('2027-06-05', '2026-12-08'), '5.\u00a0Juni');
  const p = bahnPayload(createBahnen(DATA), ['2026-12-08'], '2026-12-08');
  assert.equal(p.ok, true);
  assert.equal(p.checked, DATA.meta.checked);
  assert.ok(p.sites.maennlichen && p.sites.first && !p.sites['amis-chalet']);
});
