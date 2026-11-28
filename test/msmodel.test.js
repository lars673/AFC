// MeteoSchweiz direkt (lib/msmodel.js): Zellen, Einheiten, Zusammensetzen und Vergleich gegen die Messung
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { clusters, chooseCells, atPressure, windOf, mergeSeries, compareSources, fetchSurface, fetchLevels, MIN_DAYS } from '../lib/msmodel.js';

/** GRIB2-Nachricht wie bei MeteoSchweiz (einfache Packung, 16 Bit); ref = kleinster Wert. */
function makeGrib(values, { level = 1 } = {}) {
  const n = values.length, ref = Math.floor(Math.min(...values)) - 1, span = Math.max(...values) - ref;
  let e = -6; while (span / 2 ** e > 65000) e++;
  const s1 = Buffer.alloc(21); s1.writeUInt32BE(21, 0); s1[4] = 1;
  const s3 = Buffer.alloc(35); s3.writeUInt32BE(35, 0); s3[4] = 3; s3.writeUInt32BE(n, 6);
  const s4 = Buffer.alloc(34); s4.writeUInt32BE(34, 0); s4[4] = 4; s4.writeUInt16BE(0, 7); s4[17] = 1; s4.writeInt32BE(3, 18); s4[22] = 150; s4.writeUInt32BE(level, 24);
  const s5 = Buffer.alloc(21); s5.writeUInt32BE(21, 0); s5[4] = 5; s5.writeUInt32BE(n, 5); s5.writeFloatBE(ref, 11); s5.writeUInt16BE(e < 0 ? 0x8000 | -e : e, 15); s5[19] = 16;
  const s6 = Buffer.alloc(6); s6.writeUInt32BE(6, 0); s6[4] = 6; s6[5] = 255;
  const data = Buffer.alloc(n * 2);
  values.forEach((v, i) => data.writeUInt16BE(Math.round((v - ref) / 2 ** e), 2 * i));
  const s7 = Buffer.concat([Buffer.from([0, 0, 0, 0, 7]), data]); s7.writeUInt32BE(s7.length, 0);
  const body = Buffer.concat([s1, s3, s4, s5, s6, s7]);
  const s0 = Buffer.alloc(16); s0.write('GRIB', 0, 'latin1'); s0[7] = 2; s0.writeBigUInt64BE(BigInt(16 + body.length + 4), 8);
  return Buffer.concat([s0, body, Buffer.from('7777', 'latin1')]);
}

test('Zellen bündeln: kleine Lücken mitlesen, grosse trennen', () => {
  assert.deepEqual(clusters([5, 1, 3, 100], 10), [[1, 5], [100, 100]]);
  assert.deepEqual(clusters([7, 7, 7]), [[7, 7]]);
});

test('Ortswahl: Zelle auf ähnlicher Höhe statt einfach die nächste', () => {
  const g = { lat: [46.70, 46.701, 46.72], lon: [7.80, 7.80, 7.80], hs: [600, 1500, 1900] };
  assert.equal(chooseCells(g, [{ id: 'a', lat: 46.7, lon: 7.8, alt: 1900 }], 3).a.cell, 2);
  assert.equal(chooseCells(g, [{ id: 'b', lat: 46.7, lon: 7.8 }], 3).b.cell, 0);
});

test('Wind aus u/v und Druckflächen in log(p)', () => {
  const n = windOf(0, -5); assert.equal(Math.round(n.dir), 0); assert.equal(Math.round(n.speed), 18);
  assert.equal(Math.round(windOf(-5, 0).dir), 90);
  const prof = [{ p: 900, z: 1000 }, { p: 700, z: 3000 }];
  const z = atPressure(prof, 800, 'z');
  assert.ok(z > 1930 && z < 1945, String(z));
  assert.equal(atPressure(prof, 950, 'z'), null);
});

test('CH1 vor CH2, auf der Zeitachse von Open-Meteo', () => {
  const d0 = Date.UTC(2026, 10, 28), H = 3600000;
  const a = { elevation: 1000, t: [d0 + 10 * H, d0 + 11 * H], wind_speed_10m: [5, null] };
  const b = { t: [d0 + 10 * H, d0 + 11 * H, d0 + 12 * H], wind_speed_10m: [9, 9, 9] };
  const m = mergeSeries(a, b, { day0: d0, days: 1 });
  assert.equal(m.t.length, 24); assert.equal(m.elevation, 1000);
  assert.deepEqual(m.wind_speed_10m.slice(10, 13), [5, 9, 9]);
  assert.deepEqual(m.src.slice(9, 14), [0, 1, 2, 2, 0]);
});

test('Vergleich: nur Stunden mit beiden Quellen, Urteil erst nach genug Tagen', () => {
  const rows = [];
  for (let d = 0; d < MIN_DAYS; d++) for (const lc of [3, 24]) {
    const target = new Date(Date.UTC(2026, 10, 1 + d, 12)).toISOString();
    rows.push({ code: 'INT', target, lc, ow: 10, og: 20, od: 270, ot: 5, om_w: 14, om_g: 28, om_d: 250, om_t: 7, ms_w: 12, ms_g: 23, ms_d: 265, ms_t: 6 });
  }
  rows.push({ code: 'THU', target: rows[0].target, lc: 3, ow: 10, og: 20, om_w: 30, om_g: 50, ms_w: null, ms_g: null });
  const c = compareSources(rows);
  assert.equal(c.n, MIN_DAYS * 2);
  assert.equal(c.byLead[3].om.wind, 4); assert.equal(c.byLead[3].ms.wind, 2);
  assert.equal(c.byLead[24].ms.gust, 3); assert.equal(c.byLead[3].ms.dir, 5);
  assert.equal(c.verdict, 'besser');
  assert.equal(compareSources(rows.slice(0, 10)).verdict, 'sammelt');
});

/* ---- ganzer Weg über einen nachgebauten Katalog und GRIB-Dateien */
function mockMeteoSwiss() {
  const N = 40, REF = '2026-11-28T12:00:00Z';
  const lat = Array.from({ length: N }, (_, i) => 46.60 + (i % 8) * 0.02), lon = Array.from({ length: N }, (_, i) => 7.80 + Math.floor(i / 8) * 0.03);
  const hs = Array.from({ length: N }, (_, i) => 500 + i * 30);
  // Konstanten: 17 Nachrichten, die erste kürzer (ungleich lang wie bei MeteoSchweiz), HSURF 4, CLON 15, CLAT 16
  const hor = Buffer.concat(Array.from({ length: 17 }, (_, k) => makeGrib(k === 4 ? hs : k === 15 ? lon : k === 16 ? lat : Array(k === 0 ? 10 : N).fill(1))));
  const HHL = [6000, 5000, 4000, 3000, 2000, 1000, 400];      // 7 Halbschichten, oben -> unten
  const ver = Buffer.concat(HHL.map((z, k) => makeGrib(Array(N).fill(z), { level: k + 1 })));
  const P = [480, 560, 650, 750, 860, 940];                   // hPa je Schicht, oben -> unten
  const surface = (v, h) => {
    const c = { U_10M: 0, V_10M: -5, VMAX_10M: 8, T_2M: 280, TD_2M: 275, PMSL: 102000, CLCT: 50, CLCL: 20, TOT_PREC: 0.5 * h, ASWDIR_S: 100, ASWDIFD_S: 50, CAPE_ML: 10 }[v];
    return makeGrib(Array(N).fill(c));
  };
  const multi = v => Buffer.concat(P.map((p, k) => makeGrib(Array(N).fill({ U: -10, V: 0, T: 290 - (HHL[k] + HHL[k + 1]) / 2 * 0.0065, P: p * 100 }[v]), { level: k + 1 })));
  const files = new Map([['/hor.grib2', hor], ['/ver.grib2', ver]]);
  const srv = http.createServer(async (req, res) => {
    const u = new URL(req.url, 'http://x'), base = `http://127.0.0.1:${srv.address().port}`;
    if (req.method === 'GET' && u.pathname.startsWith('/collections/')) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ assets: { 'horizontal_constants_x.grib2': { href: base + '/hor.grib2' }, 'vertical_constants_x.grib2': { href: base + '/ver.grib2' } } }));
    }
    if (req.method === 'POST' && u.pathname === '/search') {
      let b = ''; for await (const c of req) b += c;
      const q = JSON.parse(b), v = q['forecast:variable'], max = q.collections[0].endsWith('ch1') ? 33 : 120;
      const hz = h => `P${Math.floor(h / 24)}DT${String(h % 24).padStart(2, '0')}H00M00S`;
      const hs0 = q['forecast:horizon'] ? [q['forecast:horizon']] : Array.from({ length: max + 1 }, (_, h) => hz(h));
      const feats = hs0.map(h => ({ properties: { 'forecast:reference_datetime': REF, 'forecast:horizon': h }, assets: { f: { href: `${base}/f/${v}/${h}.grib2` } } }));
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ features: feats, links: [] }));
    }
    let buf = files.get(u.pathname);
    const m = u.pathname.match(/^\/f\/(\w+)\/P(\d+)DT(\d+)H/);
    if (!buf && m) buf = ['U', 'V', 'T', 'P'].includes(m[1]) ? multi(m[1]) : surface(m[1], +m[2] * 24 + +m[3]);
    if (!buf) { res.writeHead(404); return res.end(); }
    const r = (req.headers.range || '').match(/bytes=(\d+)-(\d+)/);
    if (!r) { res.writeHead(200); return res.end(buf); }
    const a = +r[1], z = Math.min(+r[2], buf.length - 1);
    res.writeHead(206, { 'Content-Range': `bytes ${a}-${z}/${buf.length}` }); res.end(buf.subarray(a, z + 1));
  });
  return new Promise(ok => srv.listen(0, '127.0.0.1', () => ok({ url: `http://127.0.0.1:${srv.address().port}`, close: () => srv.close() })));
}

test('Bodenwerte und Druckflächen über HTTP-Range, in den Einheiten von Open-Meteo', async () => {
  const m = await mockMeteoSwiss();
  process.env.AFC_ICONCH_STAC = m.url;
  try {
    const now = Date.parse('2026-11-28T14:00:00Z');
    const pts = [{ id: 'X', lat: 46.64, lon: 7.83, alt: 800 }];
    const s = await fetchSurface('ch1', pts, { now, hours: () => [2, 3] });
    const o = s.byId.X;
    assert.deepEqual(s.steps, [1, 2, 3]);                    // Stunde 1 dazu für Summen und Mittel
    assert.equal(o.t[1], Date.parse('2026-11-28T14:00:00Z'));
    assert.equal(o.wind_speed_10m[1], 18); assert.equal(o.wind_direction_10m[1], 0); assert.equal(o.wind_gusts_10m[1], 28.8);
    assert.equal(o.pressure_msl[1], 1020); assert.equal(o.cloud_cover[1], 50); assert.equal(o.cloud_cover_low[1], 20);
    assert.equal(o.precipitation[1], 0.5); assert.equal(o.shortwave_radiation[1], 150); assert.equal(o.cape[1], 10);
    // Temperatur auf die Höhe des Ortes umgerechnet (Zelle liegt nicht genau auf 800 m)
    assert.ok(Math.abs(o.temperature_2m[1] - (6.85 + 0.0065 * (o._hs - 800))) < 0.15, `${o.temperature_2m[1]} ${o._hs}`);
    assert.ok(o.relative_humidity_2m[1] > 60 && o.relative_humidity_2m[1] < 75);
    const L = await fetchLevels('ch1', pts, { now, hours: () => [3] });
    const x = L.byId.X;
    assert.equal(x.wind_direction_700hPa[0], 90); assert.equal(x.wind_speed_700hPa[0], 36);
    assert.ok(x.geopotential_height_700hPa[0] > 2950 && x.geopotential_height_700hPa[0] < 3020, String(x.geopotential_height_700hPa[0]));
    assert.equal(x.wind_speed_950hPa[0], null);              // unter dem Boden des Modells
  } finally { m.close(); delete process.env.AFC_ICONCH_STAC; }
});
