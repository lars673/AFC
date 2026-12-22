// Geländewind ausserhalb des Berner Oberlands (lib/wnkacheln.js): Kacheln überblenden, Löcher kennzeichnen.
import test from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createKacheln } from '../lib/wnkacheln.js';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
function kachel(la0, lo0, fac, dev) {
  const h = { la0, lo0, dla: 0.0009, dlo: 0.0013, nx: 224, ny: 178, dirs: 16, speed: 20, fScale: 64, src: 'test' }, N = h.nx * h.ny, d = Buffer.alloc(N * 32);
  for (let r = 0; r < 16; r++) { d.fill(fac + r, r * 2 * N, r * 2 * N + N); d.fill(dev & 255, r * 2 * N + N, (r + 1) * 2 * N); }
  const k = Buffer.from(JSON.stringify(h)), l = Buffer.alloc(4); l.writeUInt32LE(k.length);
  return zlib.gzipSync(Buffer.concat([l, k, d]));
}
const D = { 'liste.json': Buffer.from('["4710_0900","4710_0920","../x"]'), '4710_0900.wn': kachel(47.10, 9.00, 60, 20), '4710_0920.wn': kachel(47.10, 9.20, 100, -20) };
const W = createKacheln(async f => D[f] ?? null);
const lies = out => { const hl = out.readUInt32LE(0), h = JSON.parse(out.subarray(4, 4 + hl)), d = out.subarray(4 + hl), N = h.nx * h.ny; return { h, bei: (la, lo, r = 0) => { const i = Math.round((la - h.la0) / h.dla) * h.nx + Math.round((lo - h.lo0) / h.dlo); return [d[r * 2 * N + i], d.readInt8(r * 2 * N + N + i)]; }, d, N }; };

test('Kachel innen unverändert, Überlappung dazwischen, ohne Kachel ein Loch', async () => {
  const { h, bei, d, N } = lies(await W.slice(ROOT, [47.05, 9.05, 47.25, 9.45], 400));
  assert.equal(d.length, N * 32); assert.equal(h.loch, 1);
  assert.deepEqual(bei(47.18, 9.10), [60, 20]); assert.deepEqual(bei(47.18, 9.10, 3), [63, 20]);
  assert.deepEqual(bei(47.18, 9.40), [100, -20]);
  const [f, a] = bei(47.18, 9.245); assert.ok(f > 60 && f < 100 && a > -20 && a < 20, `${f} ${a}`);
  assert.equal(bei(47.06, 9.10)[0], 0, 'südlich der Kacheln nichts');
  assert.ok(h.anteil > 0.3 && h.anteil < 0.95);
  assert.ok(h.la0 <= 47.05 && h.lo0 <= 9.05 && h.la0 + (h.ny - 1) * h.dla >= 47.25 && h.lo0 + (h.nx - 1) * h.dlo >= 9.45, 'deckt den ganzen Ausschnitt');
});
test('grosser Ausschnitt gröber, im bisherigen Feld und ohne Kachel zuständig ist lib/wn.js', async () => {
  const { h } = lies(await W.slice(ROOT, [47.0, 8.9, 47.4, 9.6], 100)); assert.ok(h.nx <= 101 && h.ny <= 101);
  assert.equal(await W.slice(ROOT, [46.6, 7.7, 46.7, 7.9]), null);
  assert.equal(await W.slice(ROOT, [46.0, 9.8, 46.1, 9.9]), null);
  assert.equal(await createKacheln(async () => { throw new Error('kein Netz'); }).slice(ROOT, [47.1, 9.1, 47.2, 9.2]), null);
});
