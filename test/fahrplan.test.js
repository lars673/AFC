import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { auswerten, bahnenBei, csv, fahrplanJahr, planOk, planTag, platzBahn, stationsName } from '../lib/fahrplan.js';
import { createBahnen } from '../lib/bahnen.js';

const lies = f => JSON.parse(fs.readFileSync(new URL('../lib/' + f, import.meta.url), 'utf8'));
const PLAN = lies('fahrplan.json');

/** Kleines ZIP wie beim Fahrplan: Grösse und Lage stehen im ZIP64-Zusatz. */
function zip(files) {
  const teile = [], dir = [];
  let pos = 0;
  for (const [name, text] of Object.entries(files)) {
    const n = Buffer.from(name), roh = Buffer.from(text), d = zlib.deflateRawSync(roh), k = Buffer.alloc(30), c = Buffer.alloc(46), x = Buffer.alloc(28);
    k.writeUInt32LE(0x04034b50, 0); k.writeUInt16LE(8, 8); k.writeUInt16LE(n.length, 26);
    c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(8, 10); c.writeUInt16LE(n.length, 28); c.writeUInt16LE(28, 30);
    for (const o of [20, 24, 42]) c.writeUInt32LE(0xffffffff, o);
    x.writeUInt16LE(1, 0); x.writeUInt16LE(24, 2); x.writeBigUInt64LE(BigInt(roh.length), 4); x.writeBigUInt64LE(BigInt(d.length), 12); x.writeBigUInt64LE(BigInt(pos), 20);
    teile.push(k, n, d); dir.push(c, n, x); pos += 30 + n.length + d.length;
  }
  const D = Buffer.concat(dir), e = Buffer.alloc(22);
  e.writeUInt32LE(0x06054b50, 0); e.writeUInt32LE(D.length, 12); e.writeUInt32LE(pos, 16);
  return Buffer.concat([...teile, D, e]);
}

test('Fahrplanjahr wechselt am zweiten Sonntag im Dezember', () => {
  assert.equal(fahrplanJahr('2026-12-12'), 2026);
  assert.equal(fahrplanJahr('2026-12-13'), 2027);
  assert.equal(fahrplanJahr('2027-12-11'), 2027);
  assert.equal(fahrplanJahr('2027-12-12'), 2028);
  assert.deepEqual(csv('"a,b","","c ""d""",5'), ['a,b', '', 'c "d"', '5']);
});

test('Auswertung: letzte Bergfahrt zählt die Sektion im Tal, Talfahrten und Busse zählen nicht', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'afc-fp-'));
  const z = (n, f) => { fs.writeFileSync(path.join(dir, n), zip(f)); return path.join(dir, n); };
  const t = (id, l) => l.map(([ab, s], i) => `"${id}","${ab}","${ab}","${s}","${i + 1}"`).join('\n');
  const gtfs = z('g.zip', {
    'feed_info.txt': '\ufefffeed_publisher_name,feed_start_date,feed_end_date,feed_version\n"SBB","20261213","20271211","20261219"\n',
    'agency.txt': 'agency_id,agency_name\n"1","Testbahn AG"\n',
    'routes.txt': 'route_id,agency_id,route_type\n"r","1","1300"\n"bus","1","700"\n',
    'stops.txt': 'stop_id,stop_name,stop_lat,stop_lon,original_stop_id,didok\n"T","Tal","46.6","7.9","","1"\n"M","Mitte","46.61","7.9","","2"\n"G","Gipfel (Bergstation)","46.62","7.9","","3"\n',
    'trips.txt': 'route_id,service_id,trip_id\n"r","jeden","a"\n"r","jeden","b"\n"r","sommer","c"\n"r","jeden","ab"\n"bus","jeden","x"\n',
    'calendar.txt': 'service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\n"jeden","1","1","1","1","1","1","1","20261213","20270331"\n"sommer","0","0","0","0","0","1","1","20270601","20270630"\n',
    'calendar_dates.txt': 'service_id,date,exception_type\n"jeden","20261225","2"\n"sommer","20270602","1"\n',
    'frequencies.txt': 'trip_id,start_time,end_time,headway_secs\n"b","09:00:00","17:30:00","60"\n',
    'stop_times.txt': `trip_id,arrival_time,departure_time,stop_id,stop_sequence\n${t('a', [['16:00:00', 'T'], ['16:10:00', 'M']])}\n${t('b', [['09:00:00', 'M'], ['09:10:00', 'G']])}\n${t('c', [['18:00:00', 'T'], ['18:10:00', 'M'], ['18:20:00', 'G']])}\n${t('ab', [['19:00:00', 'G'], ['19:10:00', 'T']])}\n${t('x', [['23:00:00', 'T'], ['23:10:00', 'G']])}\n`
  });
  const halte = z('h.zip', { 'Betriebspunkt.csv': '\ufeffName,Nummer,H\nTal,1,600\n"Mitte, Alp",2,1200\nGipfel,3,1900\n' });
  const p = await auswerten({ gtfs, halte });
  fs.rmSync(dir, { recursive: true });
  assert.equal(p.tage, 364); assert.equal(p.stand, '2026-12-19');
  assert.deepEqual(p.stationen.map(s => s.nr), ['2', '3']);
  const g = p.stationen[1];
  assert.equal(g.op, 'Testbahn AG');
  assert.deepEqual(planTag(p, g, '2026-12-23'), { k: 'offen', last: '16:00' });   // oben bis 17:30, aber ab Tal nur bis 16:00
  assert.deepEqual(planTag(p, g, '2026-12-25'), { k: 'zu', t: null, bis: '2026-12-25', ab: '2026-12-26' });
  assert.equal(planTag(p, g, '2027-04-10').ab, '2027-06-02');
  assert.equal(planTag(p, g, '2027-06-05').last, '18:00');
  assert.equal(planTag(p, g, '2027-06-07').k, 'zu');
  assert.equal(planTag(p, g, '2027-08-01').k, 'unbekannt');   // nichts mehr eingetragen: kein «geschlossen» behaupten
  assert.equal(planTag(p, g, '2028-01-01'), null);
  assert.equal(planOk(p), false);
});

test('mitgelieferter Fahrplan ist vollständig und stimmt mit den Angaben der Betreiber überein', () => {
  assert.ok(planOk(PLAN));
  const D = lies('bahnen.json'), B = createBahnen(D), tage = Array.from({ length: 300 }, (_, i) => new Date(Date.parse('2026-12-22T12:00:00Z') + i * 86400000).toISOString().slice(0, 10));
  for (const [id, b] of Object.entries(D.bahnen)) {
    const st = PLAN.stationen.find(s => s.nr === b.halt);
    assert.ok(st, id + ': Station fehlt im Fahrplan');
    const anders = tage.filter(d => { const x = B.bahnAm(id, d, '2026-12-22'); return b.perioden?.some(p => p[0] <= d && d <= p[1]) && x.k === 'offen' && planTag(PLAN, st, d).k === 'zu'; });
    assert.ok(anders.length <= 1, `${id}: ${anders.length} Tage widersprechen sich, z. B. ${anders[0]}`);
  }
});

test('Fahrplan füllt nur Tage ohne eigene Angabe', () => {
  const B = createBahnen(lies('bahnen.json')); B.setFahrplan(PLAN);
  const tag = (s, d) => B.forSite(s, [d], '2026-12-22').days[d];
  assert.match(tag('niederhorn-1', '2027-03-10').txt, /geschlossen, wieder ab 1\.\sMai/);
  assert.match(tag('allmenalp', '2026-12-23').txt, /Winterpause\), wieder ab 6\.\sMai/);
  assert.equal(tag('ramslauen', '2026-12-26').k, 'offen');
  B.setFahrplan(null);
  assert.equal(tag('ramslauen', '2026-12-26').k, 'unbekannt');
});

test('Bergstation zum Startplatz: Abstand, Höhe und Hinweis im Zugang entscheiden', () => {
  const s = PLAN.stationen.find(x => x.nr === '8507459');   // Niesen Kulm
  const bei = (m, alt, zugang) => bahnenBei(PLAN, { lat: s.lat + m / 111195, lon: s.lon, alt, zugang });
  assert.equal(bei(200, 2300)[0].s.nr, s.nr);
  assert.equal(bei(700, 2250).length, 0);
  assert.equal(bei(700, 2250, 'Mit der Niesenbahn, dann 10 Minuten').length, 1);
  assert.equal(bahnenBei(PLAN, { lat: s.lat + 700 / 111195, lon: s.lon, alt: 2250, n: 'Niesen West' }).length, 1);
  assert.equal(bei(700, 2250, 'Fragen per Telefon').length, 0);
  assert.equal(bei(200, 1500).length, 0);
  const r = platzBahn(PLAN, { lat: s.lat, lon: s.lon, alt: 2300 }, ['2026-12-23', '2027-05-03'], '2026-12-22');
  assert.equal(r.days['2026-12-23'].k, 'zu');
  assert.match(r.days['2026-12-23'].txt, /^Die Bahn nach Niesen Kulm fährt laut Fahrplan nicht, wieder ab 24\.4\./);
  assert.equal(r.days['2027-05-03'].k, 'offen');
  assert.equal(platzBahn(null, { lat: 46, lon: 8 }, ['2026-12-23'], '2026-12-22'), null);
  assert.equal(stationsName('Männlichen (Gondelbahn)'), 'Männlichen');
  assert.equal(stationsName('First (Grindelwald)'), 'First (Grindelwald)');
});
