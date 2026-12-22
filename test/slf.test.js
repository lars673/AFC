// 13.0.10 SLF-Bergstationen (lib/slf.js): Umrechnung, vereiste Windmesser, Stundenwerte, Verlauf aus der grossen CSV-Datei.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { slfRow, dropFrozen, slfHours, slfHistory, slfListe, SLF_STATIONS, SLF_MAX_AGE } from '../lib/slf.js';
import { measuredWind } from '../lib/windnow.js';

const at = i => new Date(Date.UTC(2026, 5, 1, 6, 30 * i)).toISOString();
const r = (i, wind, gust) => ({ time: at(i), wind, gust, dir: 200, temp: 1 });

test('m/s wird km/h, unmögliche Werte fallen weg', () => {
  const x = slfRow({ measure_date: '2026-06-01T06:00:00Z', VW_30MIN_MEAN: 5, VW_30MIN_MAX: 10, DW_30MIN_MEAN: 225, TA_30MIN_MEAN: null });
  assert.deepEqual(x, { time: at(0), wind: 18, gust: 36, dir: 225, temp: null });
  assert.equal(slfRow({ measure_date: '2026-06-01T06:00:00Z', VW_30MIN_MEAN: null }), null);
  assert.equal(slfRow({ measure_date: '2026-06-01T06:00:00Z', VW_30MIN_MEAN: 999 }), null);
  assert.equal(slfRow({ measure_date: '2026-06-01T06:00:00Z', VW_30MIN_MEAN: 5, VW_30MIN_MAX: 1 }).gust, null);
});

test('vereister Windmesser (ab 2 Stunden ganz ohne Wind) zählt nicht als Windstille', () => {
  const frozen = [0, 1, 2, 3, 4].map(i => r(i, 0, 0));
  assert.equal(dropFrozen(frozen).length, 0);
  assert.equal(dropFrozen([r(0, 5, 9), r(1, 0, 0), r(2, 0, 0), r(3, 4, 8)]).length, 4);
  assert.equal(dropFrozen([0, 1, 2, 3, 4].map(i => r(i, 0, 3))).length, 5, 'schwache Böen: echt');
});

test('Stundenwert: Mittel des Winds, höchste Böe der beiden Halbstunden', () => {
  const m = slfHours([r(1, 10, 30), r(2, 20, 25), r(3, 5, 6)]);
  assert.equal(m.size, 1);
  assert.deepEqual(m.get(Date.parse(at(2))), { wind: 15, gust: 30, dir: 200, precip: null, qff: null });
});

test('Verlauf: lädt nur Kopf und Ende der Datei', async () => {
  const now = Math.floor(Date.now() / 3600000) * 3600000, head = 'station_code,measure_date,hyear,TA_30MIN_MEAN,VW_30MIN_MEAN,VW_30MIN_MAX,DW_30MIN_MEAN';
  const line = i => `ELS1,${new Date(now - i * 1800000).toISOString().slice(0, 19).replace('T', ' ')}+00:00,2027,-1.0,5.0,10.0,225.0`;
  const body = Buffer.from([head, ...Array.from({ length: 20000 }, (_, i) => line(20000 - i))].join('\n') + '\n');
  let sent = 0;
  const srv = http.createServer((q, res) => {
    const m = String(q.headers.range).match(/bytes=(\d*)-(\d*)/), part = m[1] === '' ? body.subarray(Math.max(0, body.length - m[2])) : body.subarray(+m[1], +m[2] + 1);
    sent += part.length; res.writeHead(206); res.end(part);
  });
  await new Promise(ok => srv.listen(0, '127.0.0.1', ok));
  process.env.AFC_SLF_HIST_URL = `http://127.0.0.1:${srv.address().port}`;
  try {
    const m = await slfHistory('ELS1', now - 3 * 86400000, now);
    assert.ok(m.size >= 70 && m.size <= 73, 'Stunden ' + m.size);
    assert.equal([...m.values()][5].wind, 18);
    assert.ok(sent < body.length / 10, `${sent} von ${body.length}`);
  } finally { delete process.env.AFC_SLF_HIST_URL; srv.close(); }
});

test('«Wind jetzt» nimmt SLF-Werte bis 75 Minuten, andere Stationen nur bis 40', () => {
  const grid = { la0: 46, lo0: 7, dla: 0.5, dlo: 0.5, nx: 4, ny: 4 }, n = 16, z = { u: Array(n).fill(0), v: Array(n).fill(0) };
  const s = { ...SLF_STATIONS.ELS1, wind: 20, dir: 270, age: 60 };
  const run = x => measuredWind({ '10m': z, 800: z, 700: z }, grid, null, [x]).stations.length;
  assert.equal(run({ ...s, maxAge: SLF_MAX_AGE }), 1);
  assert.equal(run(s), 0);
  assert.equal(run({ ...s, maxAge: SLF_MAX_AGE, age: 80 }), 0);
});

test('Stationsliste: nur Windstationen in der Schweiz, unbrauchbare Antwort ersetzt nichts', () => {
  const st = (code, type = 'WIND', x = {}) => ({ code, label: 'Gipfel ' + code, lat: 46.6, lon: 9.8, elevation: 2500.4, type, ...x });
  const l = slfListe([...['AAA1', 'BBB1', 'CCC1', 'DDD1'].map(c => st(c)), st('EEE3', 'FLOWCAPT'), st('SNO2', 'SNOW_FLAT'), st('WEG1', 'WIND', { lat: 48.9 }), st('NIX1', 'WIND', { elevation: null }), st('<b>', 'WIND')]);
  assert.deepEqual(Object.keys(l), ['AAA1', 'BBB1', 'CCC1', 'DDD1', 'EEE3']);
  assert.deepEqual(l.EEE3, { code: 'EEE3', name: 'Gipfel EEE3', lat: 46.6, lon: 9.8, alt: 2500, src: 'SLF' });
  assert.equal(slfListe([st('AAA1')]), null);
  assert.equal(slfListe({ error: 'x' }), null);
});
