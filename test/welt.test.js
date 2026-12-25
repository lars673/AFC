import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import zlib from 'node:zlib';
import vm from 'node:vm';
import { packOf, parseIndex, buildPack, createWelt, weltSpeicher, serveWelt, s3Sign, remoteFromUrl } from '../lib/welt.js';

// welt.js läuft im Browser (window.AFCWelt); hier in einer kleinen Sandbox laden
function loadClient(extra = {}) {
  const ctx = { window: {}, performance: { now: () => 0 }, console, URL, Math, ...extra };
  vm.runInNewContext(fs.readFileSync(new URL('../welt.js', import.meta.url), 'utf8'), ctx);
  return ctx.window.AFCWelt;
}
const AW = loadClient();

/** Höhenkachel wie tools/welt/bauen.py: Kopf, dann 67×67 Werte als dm-Unterschiede */
function makeH(h, kids = 0, flags = 0) {
  const NB = AW.NB, head = Buffer.alloc(16);
  head.write('AFH1', 0, 'latin1'); head[4] = kids; head[5] = flags;
  let lo = Infinity, hi = -Infinity; h.forEach((v, k) => { const i = k % NB, j = Math.floor(k / NB); if (i && j && i < NB - 1 && j < NB - 1) { lo = Math.min(lo, v); hi = Math.max(hi, v); } });   // ohne Rand
  head.writeFloatLE(lo, 8); head.writeFloatLE(hi, 12);
  const d = new Int16Array(NB * NB), q = h.map(v => Math.round(v * 10));
  for (let j = 0; j < NB; j++) for (let i = 0; i < NB; i++) {
    const k = j * NB + i;
    d[k] = i === 0 ? (j === 0 ? Math.min(q[k], 32767) : q[k] - q[(j - 1) * NB]) : q[k] - q[k - 1];
  }
  return zlib.gzipSync(Buffer.concat([head, Buffer.from(d.buffer)]));
}

test('Koordinaten: LV95 hin und zurück auf unter 1 m (Eiger)', () => {
  const [e, n] = AW.toLV(46.5776, 8.0053);
  assert.ok(Math.abs(e - 2642200) < 1500 && Math.abs(n - 1158500) < 1500, `${e} ${n}`);
  const [la, lo] = AW.toWGS(e, n);
  assert.ok(Math.abs(la - 46.5776) * 111320 < 1 && Math.abs(lo - 8.0053) * 76000 < 1);
});

test('Höhenkachel entschlüsseln: Kinder, Zusätze, Höhen genau auf 10 cm', () => {
  const NB = AW.NB, h = Array.from({ length: NB * NB }, (_, k) => 600 + (k % NB) * 1.3 + Math.floor(k / NB) * 2.1);
  const buf = makeH(h, 0b1010, 3), raw = zlib.gunzipSync(buf);
  const d = AW.decodeH(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.length));
  assert.equal(d.kids, 0b1010); assert.equal(d.flags, 3);
  for (const k of [0, 1, NB, NB * NB - 1, 1234]) assert.ok(Math.abs(d.h[k] - h[k]) <= 0.051, `${k}: ${d.h[k]} vs ${h[k]}`);
});

test('Höhenkachel über 3276,7 m: der abgeschnittene erste Wert wird aus dem Kopf ergänzt', () => {
  const NB = AW.NB, h = Array.from({ length: NB * NB }, (_, k) => 4240 - (k % NB) * 9.3 - Math.floor(k / NB) * 4.1);
  const raw = zlib.gunzipSync(makeH(h));
  assert.equal(raw.readInt16LE(16), 32767, 'wie in den Dateien abgeschnitten');
  const d = AW.decodeH(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.length));
  for (const k of [0, 1, NB, NB * NB - 1, 1234]) assert.ok(Math.abs(d.h[k] - h[k]) <= 0.11, `${k}: ${d.h[k]} vs ${h[k]}`);
});

test('Häuser (.b) und Bäume (.t) entschlüsseln und in die Szene legen', () => {
  // ein Dreieck, Sockel 1000 m
  const head = Buffer.alloc(20); head.write('AFB1', 0, 'latin1'); head.writeUInt32LE(3, 4); head.writeUInt32LE(3, 8); head.writeFloatLE(1000, 12); head[16] = 2;
  const pos = Buffer.from(new Int16Array([0, 0, 0, 100, 0, 50, 0, 100, 80]).buffer), col = Buffer.from([10, 20, 30, 40, 50, 60, 70, 80, 90]), idx = Buffer.from(new Uint16Array([0, 1, 2]).buffer);
  const b = Buffer.concat([head, pos, col, idx]);
  const B = AW.decodeB(b.buffer.slice(b.byteOffset, b.byteOffset + b.length));
  assert.equal(B.nv, 3); assert.equal(B.ni, 3); assert.equal(B.base, 1000); assert.deepEqual([...B.idx], [0, 1, 2]);
  const w = new AW.Welt('/welt'), nd = w.root;
  nd.z = 9; nd.s = AW.size(9); nd.e0 = 2630000; nd.n0 = 1160000;
  const [la, lo] = AW.toWGS(nd.e0, nd.n0), sc = { lat: la, lon: lo, mLon: 111320 * Math.cos(la * Math.PI / 180), ex: 1 };
  const V = AW.buildHouses(nd, B, sc);
  assert.ok(Math.abs(V[0]) < 0.5 && Math.abs(V[2]) < 0.5 && Math.abs(V[1] - 1000) < 1e-6, 'erster Punkt an der Kachelecke');
  assert.ok(Math.abs(V[6] - 10) < 0.3 && Math.abs(V[7] - 1005) < 1e-3, '10 m östlich, 5 m höher');
  assert.ok(Math.abs(V[14] + 10) < 0.3, '10 m nördlich = -z');
  const t = Buffer.alloc(8 + 12); t.write('AFT1', 0, 'latin1'); t.writeUInt32LE(1, 4);
  t.writeUInt16LE(500, 8); t.writeUInt16LE(250, 10); t.writeUInt16LE(2350, 12); t[14] = 31; t[15] = 1; t[16] = 40; t[17] = 70; t[18] = 30;
  const T = AW.decodeT(t.buffer.slice(t.byteOffset, t.byteOffset + t.length));
  assert.deepEqual({ x: T[0].x, y: T[0].y, h: T[0].h, r: T[0].r, k: T[0].k }, { x: 50, y: 25, h: 23.5, r: 3.1, k: 1 });
  const I = AW.buildTrees(nd, T, sc, () => 1200);
  assert.equal(I.L.length, 0); assert.equal(I.N.length, 9);
  assert.ok(Math.abs(I.N[1] - 1199.4) < 1e-3 && I.N[3] === 23.5);
  const S = AW.treeShapes();
  assert.ok(S.nL > 0 && S.nN > 0 && S.V.length === (S.nL + S.nN) * 6);
});

test('Netz: Rand mit Schürze, Index passt zu den Vierteln', () => {
  const ix = AW.buildIndex();
  let n = 0; for (const r of ix.ranges) n += r[1];
  assert.equal(n, ix.I.length);
  let mx = 0; for (const v of ix.I) mx = Math.max(mx, v);
  assert.ok(mx < AW.NVERT);
});

test('Pakete: Name je Block, Index lesen, Teilstücke finden', () => {
  assert.equal(packOf(3, 1, 2), 'basis');
  assert.equal(packOf(9, 300, 170), `c${300 >> 4}_${170 >> 4}`);
  const files = [{ z: 9, x: 300, y: 170, ext: 'h', buf: Buffer.from('abc') }, { z: 9, x: 300, y: 170, ext: 'webp', buf: Buffer.from('defgh') }];
  const pk = buildPack(files), ix = parseIndex(pk);
  assert.equal(ix.n, 2);
  const [o, l] = ix.m.get('9/300/170.webp');
  assert.equal(pk.subarray(o, o + l).toString(), 'defgh');
});

test('Server: Kachel aus Paket, gzip-Kopf, 404 und Namen-Datei', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'welt-'));
  fs.mkdirSync(path.join(dir, 'packs'));
  const hz = zlib.gzipSync(Buffer.from('hoehe'));
  fs.writeFileSync(path.join(dir, 'packs', 'basis.afcp'), buildPack([{ z: 0, x: 0, y: 0, ext: 'h', buf: hz }, { z: 0, x: 0, y: 0, ext: 'webp', buf: Buffer.from('RIFF') }]));
  fs.writeFileSync(path.join(dir, 'namen.v'), zlib.gzipSync(Buffer.from('{"namen":[]}')));
  const W = createWelt({ dir });
  const srv = http.createServer(async (req, res) => { if (!(await serveWelt(W, req, res, new URL(req.url, 'http://x').pathname))) { res.writeHead(400); res.end(); } });
  await new Promise(r => srv.listen(0, r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  try {
    let r = await fetch(base + '/welt/v1/0/0/0.h');
    assert.equal(r.status, 200); assert.equal(await r.text(), 'hoehe');   // fetch packt gzip selbst aus
    assert.match(r.headers.get('cache-control'), /immutable/);
    r = await fetch(base + '/welt/v1/0/0/0.webp'); assert.equal(r.headers.get('content-type'), 'image/webp');
    r = await fetch(base + '/welt/v1/5/1/1.h'); assert.equal(r.status, 404);
    assert.equal(r.headers.get('cache-control'), 'no-store', 'fehlende grobe Kachel nie merken, sonst fehlt das Gelände noch einen Tag lang');
    r = await fetch(base + '/welt/v1/namen.v'); assert.equal(r.status, 200); assert.deepEqual(await r.json(), { namen: [] });
    r = await fetch(base + '/welt/v1/../../x.v'); assert.notEqual(r.status, 200);
  } finally { srv.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('Paketquelle über HTTPS-Adresse: Weiterleitung, Range, fehlendes Paket', async () => {
  const pk = buildPack([{ z: 7, x: 40, y: 20, ext: 'h', buf: Buffer.from('xyz') }]);
  let hits = 0;
  const srv = http.createServer((req, res) => {
    hits++;
    if (req.url === '/dl/c10_5.afcp') { res.writeHead(302, { location: '/obj/c10_5.afcp?sig=1' }); return res.end(); }
    if (req.url.startsWith('/obj/c10_5.afcp')) {
      const m = /bytes=(\d+)-(\d+)/.exec(req.headers.range || ''); const a = m ? +m[1] : 0, b = m ? +m[2] : pk.length - 1;
      res.writeHead(m ? 206 : 200); return res.end(pk.subarray(a, b + 1));
    }
    res.writeHead(404); res.end();
  });
  await new Promise(r => srv.listen(0, r));
  try {
    // remoteFromUrl spricht https; für den Test eine http-Variante über denselben Code-Weg ist nicht nötig: Index und Lesen prüfen
    // wir mit einer gleich gebauten Quelle
    const base = `http://127.0.0.1:${srv.address().port}`;
    const src = { async get(name, range) { const r = await fetch(`${base}/dl/${name}`, { headers: range ? { range } : {} }); return r.status === 404 ? null : Buffer.from(await r.arrayBuffer()); } };
    const W = createWelt({ remote: src });
    assert.equal((await W.get(7, 40, 20, 'h')).toString(), 'xyz');
    assert.equal(await W.get(7, 41, 20, 'h'), null);
    assert.equal(await W.get(6, 99, 99, 'h'), null);
    assert.ok(hits >= 3);
    assert.equal(typeof remoteFromUrl('https://example.org/x/').get, 'function');
    assert.equal(remoteFromUrl(''), null);
  } finally { srv.close(); }
});

test('S3-Signatur: gleiche Eingabe, gleiche Unterschrift; Bereich wird mit unterschrieben', () => {
  const o = { method: 'GET', url: 'https://bucket.t3.storageapi.dev/welt/v1/basis.afcp', region: 'auto', key: 'K', secret: 'S', now: new Date('2026-12-11T10:00:00Z') };
  const a = s3Sign(o), b = s3Sign(o), c = s3Sign({ ...o, headers: { range: 'bytes=0-7' } });
  assert.equal(a.authorization, b.authorization);
  assert.notEqual(a.authorization, c.authorization);
  assert.match(c.authorization, /SignedHeaders=host;range;x-amz-content-sha256;x-amz-date/);
});

test('Bucket füllen: alle Pakete aus der Liste kopieren, dann Fertig-Marke; zweiter Lauf tut nichts', async () => {
  const files = { 'liste.json': Buffer.from(JSON.stringify([{ name: 'basis.afcp', size: 4 }, { name: 'namen.v', size: 2 }])), 'basis.afcp': Buffer.from('AFCP'), 'namen.v': Buffer.from('{}') };
  let gets = 0;
  const remote = { async get(n) { gets++; return files[n] ?? null; } };
  const store = new Map();
  const bucket = { async head(k) { return store.has(k) ? store.get(k).length : null; }, async put(k, f, size) { const b = fs.readFileSync(f); assert.equal(b.length, size); store.set(k, b); } };
  const { syncWelt } = await import('../lib/welt.js');
  assert.equal(await syncWelt(remote, bucket), true);
  assert.equal(store.get('welt/v1/basis.afcp').toString(), 'AFCP');
  assert.ok(store.has('welt/v1/fertig'));
  const g = gets; assert.equal(await syncWelt(remote, bucket), true); assert.equal(gets, g);
});

test('warm: Gesamtverzeichnis und basis in einem Abruf, danach jede Kachel mit höchstens einem Abruf', async () => {
  const basis = buildPack([{ z: 3, x: 1, y: 2, ext: 'h', buf: Buffer.from('BASIS') }]);
  const c = buildPack([{ z: 7, x: 9, y: 9, ext: 'webp', buf: Buffer.from('KACHEL7') }]);
  const ix = p => p.subarray(0, 8 + p.readUInt32LE(4) * 28);
  const parts = [Buffer.from('AFCI'), Buffer.alloc(4)]; parts[1].writeUInt32LE(2);
  for (const [n, p] of [['basis', basis], ['c2_2', c]]) { const l = Buffer.alloc(4); l.writeUInt32LE(ix(p).length); parts.push(Buffer.from([n.length]), Buffer.from(n, 'latin1'), l, ix(p)); }
  const files = { 'index.afci': zlib.gzipSync(Buffer.concat(parts)), 'basis.afcp': basis, 'c2_2.afcp': c }, calls = [];
  const remote = { async get(name, range) { calls.push(name + (range ? ' ' + range : '')); const b = files[name]; if (!b) return null; if (!range) return b; const [a, e] = range.slice(6).split('-').map(Number); return b.subarray(a, e + 1); } };
  const W = createWelt({ remote, block: 64 });
  assert.equal(await W.warm(), true);
  assert.deepEqual(calls, ['index.afci', 'basis.afcp']);
  assert.equal(String(await W.get(3, 1, 2, 'h')), 'BASIS');
  assert.equal(calls.length, 2, 'basis kommt aus dem Speicher');
  assert.equal(String(await W.get(7, 9, 9, 'webp')), 'KACHEL7');
  assert.equal(calls.filter(x => x.startsWith('c2_2')).length, 1, 'Verzeichnis war schon da: nur noch der Datenblock');
});

test('Blätter: Client und Server kennen dieselben, jede Region bekommt ihr eigenes Kachelgebiet', async () => {
  const AW = loadClient(), { BLAETTER } = await import('../lib/welt.js');
  assert.equal(JSON.stringify(AW.BLAETTER), JSON.stringify(BLAETTER));
  assert.equal(AW.blattVon(46.69, 7.86), 'beo', 'ersetzt «be»');
  assert.equal(AW.blattVon(48.4, 9.6), null, 'ohne Blatt bleibt es bei der einfacheren Ansicht');
  for (const [ort, la, lo, b] of [['Verbier', 46.12, 7.24, 'vs'], ['Zinal', 46.14, 7.63, 'vs'], ['Lugano', 46.0, 8.95, 'ti'], ['Scuol', 46.8, 10.3, 'gr'], ['Genf', 46.2, 6.15, 'west'], ['Weissenstein', 47.25, 7.51, 'jura']])
    assert.equal(AW.blattVon(la, lo), b, ort);
  assert.equal(AW.blattVon(47.4, 9.4), 'ost');
  const w = AW.shared('/welt', 47.4, 9.4), [e, n] = AW.toLV(47.4, 9.4);
  assert.equal(w.base, '/welt/v1-ost');
  assert.ok(w.covers(47.4, 9.4) && !w.covers(46.69, 7.0));
  assert.ok(e > w.root.e0 && n > w.root.n0 && w.root.e0 === 2648304);
  assert.equal(AW.shared('/welt', 46.69, 7.86).base, '/welt/v1-beo');
  assert.equal(AW.shared('/welt', 47.4, 9.4), w, 'nur einmal laden');
});
test('Blätter: gemeinsamer Merkspeicher bleibt begrenzt und verwechselt keine Kacheln', async () => {
  const S = weltSpeicher({ mem: 100, blockMem: 100 });
  const ordner = async (b, txt) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'afc-blatt-')); fs.mkdirSync(path.join(d, '3/1'), { recursive: true }); for (const y of [1, 2, 3]) fs.writeFileSync(path.join(d, '3/1', y + '.h'), txt.repeat(20) + y); return createWelt({ blatt: b, dir: d, speicher: S }); };
  const A = await ordner('vs', 'VS'), B = await ordner('ti', 'TI');
  assert.match(String(await A.get(3, 1, 1, 'h')), /^VS.*1$/); assert.match(String(await B.get(3, 1, 1, 'h')), /^TI.*1$/);
  for (const y of [1, 2, 3]) { assert.match(String(await A.get(3, 1, y, 'h')), /^VS/); assert.match(String(await B.get(3, 1, y, 'h')), /^TI/); }
  assert.ok(A.stats().memSize <= 100 && A.stats().memSize === B.stats().memSize);
});
test('Blätter: «beo» wärmt aus dem Bucket vor und nimmt sonst die Kacheln von «be»', async () => {
  const basis = buildPack([{ z: 3, x: 1, y: 2, ext: 'h', buf: Buffer.from('BEO') }]), rufe = [];
  const lesen = d => async (k, range) => { rufe.push(k); const b = d[k]; if (!b) return null; if (!range) return b; const [a, e] = range.slice(6).split('-').map(Number); return b.subarray(a, e + 1); };
  const W = createWelt({ blatt: 'beo', bucket: { get: lesen({ 'welt/v1-beo/basis.afcp': basis }) } });
  assert.equal(await W.warm(), true);
  assert.equal(String(await W.get(3, 1, 2, 'h')), 'BEO');
  assert.deepEqual(rufe, ['welt/v1-beo/basis.afcp'], 'die groben Stufen kommen danach aus dem Speicher');
  const be = createWelt({ remote: { get: lesen({ 'basis.afcp': buildPack([{ z: 3, x: 1, y: 2, ext: 'h', buf: Buffer.from('BE') }]), 'namen.v': Buffer.from('NAMEN') }) } });
  const ohne = createWelt({ blatt: 'beo', ersatz: be });
  assert.equal(String(await ohne.get(3, 1, 2, 'h')), 'BE'); assert.equal(String(await ohne.file('namen.v')), 'NAMEN');
  assert.equal(await ohne.get(3, 1, 3, 'h'), null);
});
test('Blätter: der Server liefert je Blatt aus seinem Ordner', async () => {
  const antwort = async (W, p) => { const r = {}; await serveWelt(W, { method: 'GET' }, { writeHead: c => { r.code = c; }, end: b => { r.body = b?.toString(); } }, p); return r; };
  const W = new Map([['be', { get: async () => Buffer.from('BE') }], ['vs', { get: async () => Buffer.from('VS') }]]);
  assert.equal((await antwort(W, '/welt/v1/3/1/2.webp')).body, 'BE');
  assert.equal((await antwort(W, '/welt/v1-vs/3/1/2.webp')).body, 'VS');
  assert.equal((await antwort(W, '/welt/v1-gr/3/1/2.webp')).code, 404);
});

test('Fehlt die gröbste Kachel im Browser-Speicher (alter 404), fragt die Welt noch einmal frisch', async () => {
  const rufe = [], fetch = async (u, o = {}) => { rufe.push(o.cache); return o.cache === 'reload' ? new Response('da', { status: 200 }) : new Response(null, { status: 404 }); };
  const C = loadClient({ fetch }), w = new C.Welt('/welt', { blatt: 'beo' });
  await w._load(w.root);
  assert.notEqual(w.root.st, 3, 'nicht als «gibt es nicht» abgehakt');
  assert.ok(rufe.includes('reload'));
});

test('Nach einem Fehler holt die Welt die Kachel am Speicher vorbei (die gemerkte kann kaputt sein)', async () => {
  const rufe = [], fetch = async (u, o = {}) => { rufe.push(o.cache); return new Response('kaputt', { status: 200 }); };
  const C = loadClient({ fetch }), w = new C.Welt('/welt', { blatt: 'beo' });
  await w._load(w.root);
  assert.equal(w.root.st, 4);
  assert.ok(rufe.every(c => c === undefined), 'erster Versuch normal');
  rufe.length = 0;
  await w._load(w.root);
  assert.ok(rufe.length === 2 && rufe.every(c => c === 'reload'));
});
