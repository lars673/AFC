// AFC-Welt auf dem Server: Kacheln (Höhen .h, Luftbild .webp, Häuser .b, Bäume .t, Namen/Seile .v) ausliefern.
// Quellen der Reihe nach:
//  1. Ordner mit Einzeldateien <dir>/<z>/<x>/<y>.<ext> (Entwicklung, Mac)
//  2. Ordner mit Paketen <dir>/packs/<name>.afcp (gleiches Format wie im Bucket)
//  3. Railway Bucket (S3): Pakete unter welt/<VER>/<name>.afcp, Teilstücke per Range gelesen
//  4. Paketquelle über HTTPS (AFC_WELT_URL, z. B. Anhänge der GitHub-Freigabe welt-v1), ebenso per Range
// Paket (.afcp): 'AFCP', u32 Anzahl, dann je Kachel 28 Byte: u8 z, u8 Art, u16 0, u32 x, u32 y, u32 0, u32 Start, u32 Länge;
// dann die Daten. Arten: 0 h, 1 webp, 2 b, 3 t, 4 v. Pakete: 'basis' (Stufen 0–5) und 'c<x>_<y>' (je 4-km-Block, Stufe 5).
import fs from 'node:fs/promises';
import fsc from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import https from 'node:https';
import zlib from 'node:zlib';

// offene Verbindungen wiederverwenden: sonst kostet jeder Abruf einen neuen TLS-Handschlag (rund 0,1–0,3 s)
const AGENT = new https.Agent({ keepAlive: true, maxSockets: 24, keepAliveMsecs: 30000 });

export const VER = 'v1';
export const ARTEN = ['h', 'webp', 'b', 't', 'v'];
const TYP = { h: 'application/octet-stream', webp: 'image/webp', b: 'application/octet-stream', t: 'application/octet-stream', v: 'application/octet-stream' };
const GZ = { h: true, b: true, t: true, v: true };      // liegen schon gzip-gepackt vor

/** Raster der Welt-Kacheln (wie welt.js): Ursprung und Seitenlänge der Stufe 0 in LV95. */
export const LV = { E0: 2550000, N0: 1095000, S0: 131072 };
/** Blätter: je Region ein eigenes Kachelgebiet, Ursprung wie in welt.js. Nur was fertig aufbereitet ist. */
export const BLAETTER = {
  be: [LV.E0, LV.N0], beo: [LV.E0, LV.N0], vs: [2533616, 1045848], west: [2476272, 1078616], jura: [2517232, 1160536],
  zentral: [2631920, 1127768], ost: [2648304, 1185112], gr: [2713840, 1103192], ti: [2640112, 1054040]
};
const pfadVon = blatt => VER + (!blatt || blatt === 'be' ? '' : '-' + blatt);
/** WGS84 -> LV95 (Näherung von swisstopo, wie welt.js). */
export function lv95(lat, lon) {
  const p = (lat * 3600 - 169028.66) / 10000, l = (lon * 3600 - 26782.5) / 10000;
  return [2600072.37 + 211455.93 * l - 10938.51 * l * p - 0.36 * l * p * p - 44.54 * l * l * l,
    1200147.07 + 308807.95 * p + 3745.25 * l * l + 76.63 * p * p - 194.56 * l * l * p + 119.79 * p * p * p];
}
/** Merkspeicher für fertige Kacheln und Netzblöcke. Mehrere Blätter teilen sich einen, so bleibt der Arbeitsspeicher begrenzt, egal wie viele Regionen offen sind. */
export function weltSpeicher({ mem = 96 * 1024 * 1024, blockMem = 160 * 1024 * 1024 } = {}) {
  const topf = max => {
    const m = new Map(); let size = 0;
    return {
      get size() { return size; }, get anzahl() { return m.size; },
      get(k) { const b = m.get(k); if (b) { m.delete(k); m.set(k, b); } return b; },
      set(k, b) {
        const alt = m.get(k); if (alt) { m.delete(k); size -= alt.length; }
        m.set(k, b); size += b.length;
        while (size > max) { const [k0, b0] = m.entries().next().value; m.delete(k0); size -= b0.length; }
      }
    };
  };
  return { kacheln: topf(mem), bloecke: topf(blockMem) };
}
/** Welcher Paketname gehört zu einer Kachel? */
export function packOf(z, x, y) {
  return z <= 5 ? 'basis' : `c${x >> (z - 5)}_${y >> (z - 5)}`;      // je 4-km-Block (Stufe 5): jedes Paket unter 100 MB
}
export function parseIndex(buf) {
  if (buf.length < 8 || buf.toString('latin1', 0, 4) !== 'AFCP') throw new Error('kein AFC-Paket');
  const n = buf.readUInt32LE(4), m = new Map();
  for (let i = 0; i < n; i++) {
    const o = 8 + i * 28, z = buf[o], a = buf[o + 1], x = buf.readUInt32LE(o + 4), y = buf.readUInt32LE(o + 8);
    m.set(`${z}/${x}/${y}.${ARTEN[a]}`, [buf.readUInt32LE(o + 16), buf.readUInt32LE(o + 20)]);
  }
  return { n, m };
}
/** Paket aus Einzeldateien bauen (für tools/welt/packen.js und Tests). files: [{ z, x, y, ext, buf }] */
export function buildPack(files) {
  const head = Buffer.alloc(8 + files.length * 28);
  head.write('AFCP', 0, 'latin1'); head.writeUInt32LE(files.length, 4);
  let off = head.length;
  files.forEach((f, i) => {
    const o = 8 + i * 28;
    head[o] = f.z; head[o + 1] = ARTEN.indexOf(f.ext); head.writeUInt32LE(f.x, o + 4); head.writeUInt32LE(f.y, o + 8);
    head.writeUInt32LE(off, o + 16); head.writeUInt32LE(f.buf.length, o + 20); off += f.buf.length;
  });
  return Buffer.concat([head, ...files.map(f => f.buf)]);
}

/* ---- S3 (Railway Bucket) mit Signatur V4, ohne Zusatzpaket */
const sha = b => crypto.createHash('sha256').update(b).digest('hex');
const hmac = (k, s) => crypto.createHmac('sha256', k).update(s).digest();
export function s3Sign({ method, url, region, key, secret, headers = {}, body = '', now = new Date() }) {
  const u = new URL(url), amz = now.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, ''), day = amz.slice(0, 8);
  const ph = typeof body === 'string' && body === '' ? sha('') : 'UNSIGNED-PAYLOAD';
  const h = { ...headers, host: u.host, 'x-amz-date': amz, 'x-amz-content-sha256': ph };
  const names = Object.keys(h).map(k => k.toLowerCase()).sort();
  const lower = Object.fromEntries(Object.entries(h).map(([k, v]) => [k.toLowerCase(), String(v).trim()]));
  const q = [...u.searchParams].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)).map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join('&');
  const canon = [method, u.pathname.split('/').map(s => encodeURIComponent(decodeURIComponent(s))).join('/'), q, names.map(n => `${n}:${lower[n]}\n`).join(''), names.join(';'), ph].join('\n');
  const scope = `${day}/${region}/s3/aws4_request`;
  const sts = ['AWS4-HMAC-SHA256', amz, scope, sha(canon)].join('\n');
  const kS = hmac(hmac(hmac(hmac('AWS4' + secret, day), region), 's3'), 'aws4_request');
  const sig = crypto.createHmac('sha256', kS).update(sts).digest('hex');
  return { ...h, authorization: `AWS4-HMAC-SHA256 Credential=${key}/${scope}, SignedHeaders=${names.join(';')}, Signature=${sig}` };
}
/** Einmal-Adresse zum Hochladen (S3 «presigned PUT»): gilt nur für diese Datei, diese Grösse und eine Stunde. */
export function s3Presign({ url, region, key, secret, size, now = new Date(), expires = 3600 }) {
  const u = new URL(url), amz = now.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, ''), scope = `${amz.slice(0, 8)}/${region}/s3/aws4_request`;
  const q = { 'X-Amz-Algorithm': 'AWS4-HMAC-SHA256', 'X-Amz-Credential': `${key}/${scope}`, 'X-Amz-Date': amz, 'X-Amz-Expires': String(expires), 'X-Amz-SignedHeaders': 'content-length;host' };
  const qs = Object.keys(q).sort().map(k => `${k}=${encodeURIComponent(q[k])}`).join('&');
  const canon = ['PUT', u.pathname, qs, `content-length:${size}\nhost:${u.host}\n`, 'content-length;host', 'UNSIGNED-PAYLOAD'].join('\n');
  const kS = [amz.slice(0, 8), region, 's3', 'aws4_request'].reduce((k, x) => hmac(k, x), 'AWS4' + secret);
  return `${u.origin}${u.pathname}?${qs}&X-Amz-Signature=${crypto.createHmac('sha256', kS).update(['AWS4-HMAC-SHA256', amz, scope, sha(canon)].join('\n')).digest('hex')}`;
}
function req(method, url, headers, body) {
  return new Promise((ok, bad) => {
    const r = https.request(url, { method, headers, timeout: 30000 }, res => {
      const parts = []; res.on('data', d => parts.push(d)); res.on('end', () => ok({ status: res.statusCode, headers: res.headers, body: Buffer.concat(parts) }));
    });
    r.on('timeout', () => r.destroy(new Error('Zeitüberschreitung'))); r.on('error', bad);
    if (body && typeof body.pipe === 'function') body.pipe(r); else r.end(body);
  });
}
export function bucketFromEnv(env = process.env) {
  if (!env.BUCKET || !env.ENDPOINT || !env.ACCESS_KEY_ID || !env.SECRET_ACCESS_KEY) return null;
  const ep = env.ENDPOINT.replace(/\/$/, ''), pathStyle = env.AFC_BUCKET_PATHSTYLE === '1';
  const base = pathStyle ? `${ep}/${env.BUCKET}` : ep.replace('://', `://${env.BUCKET}.`);
  const region = env.REGION || 'auto', key = env.ACCESS_KEY_ID, secret = env.SECRET_ACCESS_KEY;
  const url = k => `${base}/${k.split('/').map(encodeURIComponent).join('/')}`;
  return {
    async get(k, range) {
      const headers = s3Sign({ method: 'GET', url: url(k), region, key, secret, headers: range ? { range } : {} });
      const r = await req('GET', url(k), headers);
      if (r.status === 404) return null;
      if (r.status !== 200 && r.status !== 206) throw new Error('Bucket ' + r.status + ' ' + r.body.toString().slice(0, 120));
      return r.body;
    },
    async put(k, file, size) {
      const headers = s3Sign({ method: 'PUT', url: url(k), region, key, secret, headers: { 'content-length': size }, body: null });
      const r = await req('PUT', url(k), headers, fsc.createReadStream(file));
      if (r.status !== 200) throw new Error('Bucket PUT ' + r.status + ' ' + r.body.toString().slice(0, 160));
    },
    presignPut(k, size, now) { return s3Presign({ url: url(k), region, key, secret, size, now }); },
    async head(k) {
      const headers = s3Sign({ method: 'HEAD', url: url(k), region, key, secret });
      const r = await req('HEAD', url(k), headers);
      return r.status === 200 ? Number(r.headers['content-length']) : null;
    }
  };
}

/**
 * Pakete über HTTPS (z. B. die Anhänge einer GitHub-Freigabe): base + name, Teilstücke per Range. Weiterleitungen werden gefolgt
 * und die Ziel-Adresse kurz gemerkt (GitHub leitet auf eine signierte Adresse um, die einige Minuten gilt).
 */
export function remoteFromUrl(base, o = {}) {
  if (!base) return null;
  const b = base.replace(/\/?$/, '/'), hop = new Map(), TTL = o.ttl ?? 4 * 60000, auth = o.token ? { authorization: 'token ' + o.token } : {};
  const fetch1 = (url, headers, n = 0) => new Promise((ok, bad) => {
    const r = https.get(url, { agent: AGENT, headers: { 'user-agent': 'afc-welt', ...headers }, timeout: 30000 }, res => {
      if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location && n < 4) { res.resume(); return ok(fetch1(new URL(res.headers.location, url).href, headers, n + 1)); }
      const parts = []; res.on('data', d => parts.push(d)); res.on('end', () => ok({ status: res.statusCode, body: Buffer.concat(parts), url }));
    });
    r.on('timeout', () => r.destroy(new Error('Zeitüberschreitung'))); r.on('error', bad);
  });
  return {
    async get(name, range) {
      const h = range ? { range } : {}, c = hop.get(name);
      let r = c && Date.now() - c.t < TTL ? await fetch1(c.url, h).catch(() => null) : null;
      if (!r || (r.status !== 200 && r.status !== 206)) { r = await fetch1(b + name, { ...h, ...auth }); if (r.status === 200 || r.status === 206) hop.set(name, { url: r.url, t: Date.now() }); }
      if (r.status === 404) return null;
      if (r.status !== 200 && r.status !== 206) throw new Error('Welt-Quelle ' + r.status);
      return r.body;
    }
  };
}

/**
 * Einmal alle Pakete von der Paketquelle in den Bucket kopieren (liste.json nennt sie). Fertig-Marke: welt/<VER>/fertig.
 * Läuft im Hintergrund; log(text) meldet den Stand. Bereits kopierte Pakete gleicher Grösse werden übersprungen.
 */
export async function syncWelt(remote, bucket, log = () => {}) {
  const pfad = VER;
  if (!remote || !bucket) return false;
  if (await bucket.head(`welt/${pfad}/fertig`)) return true;
  const L = JSON.parse((await remote.get('liste.json')).toString());
  const tmp = path.join((await import('node:os')).tmpdir(), 'afc-welt-sync.bin');
  let n = 0;
  for (const { name, size } of L) {
    const k = `welt/${pfad}/${name}`;
    if ((await bucket.head(k)) !== size) {
      const b = await remote.get(name);
      if (!b || b.length !== size) throw new Error('Welt-Paket unvollständig: ' + name);
      await fs.writeFile(tmp, b); await bucket.put(k, tmp, size);
    }
    if (++n % 20 === 0) log(`Welt: ${n}/${L.length} Pakete im Bucket`);
  }
  await fs.writeFile(tmp, 'ok'); await bucket.put(`welt/${pfad}/fertig`, tmp, 2); await fs.rm(tmp, { force: true });
  log(`Welt: alle ${L.length} Pakete im Bucket`);
  return true;
}

/**
 * Kachelquelle. o: { dir, bucket, remote }. get(z, x, y, ext) -> Buffer oder null (gibt es nicht).
 * ersatz: Welt, die einspringt, wenn hier eine Kachel oder Datei fehlt («beo» -> «be» auf dem Mac ohne Bucket).
 * Kleiner Speicher für häufige Kacheln (die groben Stufen brauchen alle).
 */
export function createWelt(o = {}) {
  const pfad = pfadVon(o.blatt), [E0, N0] = BLAETTER[o.blatt || 'be'] || [LV.E0, LV.N0];
  const dir = o.dir, bucket = o.bucket ?? null, remote = o.remote ?? null, idx = new Map();
  const { kacheln, bloecke } = o.speicher ?? weltSpeicher(o), merk = k => pfad + '/' + k;
  const remember = (k, b) => { if (b.length <= 2e6) kacheln.set(merk(k), b); };
  // Paketquelle übers Netz: immer ganze Blöcke (256 KB) holen und merken. Nachbarkacheln liegen im Paket nebeneinander,
  // so kommt eine Ansicht mit wenigen Abrufen aus statt einem je Kachel (jeder Abruf kostet rund 0,1 s).
  const BLK = o.block ?? 256 * 1024, fly = new Map();
  function blockGet(p, i) {
    const k = p.key + '#' + i, da = bloecke.get(k);
    if (da) return da;
    if (fly.has(k)) return fly.get(k);
    const job = p.src.get(p.key, `bytes=${i * BLK}-${(i + 1) * BLK - 1}`).then(b => {
      fly.delete(k);
      if (b) bloecke.set(k, b);
      return b;
    }, err => { fly.delete(k); throw err; });
    fly.set(k, job);
    return job;
  }
  async function block(p, off, len) {
    const i0 = Math.floor(off / BLK), i1 = Math.floor((off + len - 1) / BLK);
    if (i1 - i0 > 3) return p.src.get(p.key, `bytes=${off}-${off + len - 1}`);
    const parts = await Promise.all(Array.from({ length: i1 - i0 + 1 }, (_, j) => blockGet(p, i0 + j)));
    if (parts.some(x => !x)) return null;
    const all = parts.length === 1 ? parts[0] : Buffer.concat(parts), s0 = off - i0 * BLK;
    return all.length >= s0 + len ? Buffer.from(all.subarray(s0, s0 + len)) : null;
  }
  async function index(name) {
    if (idx.has(name)) return idx.get(name);
    const job = (async () => {
      const f = dir && path.join(dir, 'packs', name + '.afcp');
      if (f && fsc.existsSync(f)) {
        const fh = await fs.open(f, 'r');
        try {
          const h = Buffer.alloc(8); await fh.read(h, 0, 8, 0);
          const n = h.readUInt32LE(4), b = Buffer.alloc(8 + n * 28); await fh.read(b, 0, b.length, 0);
          return { ...parseIndex(b), file: f };
        } finally { await fh.close(); }
      }
      for (const [src, k] of [[bucket, `welt/${pfad}/${name}.afcp`], [remote, `${name}.afcp`]]) {
        if (!src) continue;
        const h = await src.get(k, 'bytes=0-7');
        if (!h) continue;
        const n = h.readUInt32LE(4), b = await src.get(k, `bytes=0-${8 + n * 28 - 1}`);
        return { ...parseIndex(b), key: k, src };
      }
      return null;
    })();
    idx.set(name, job);
    job.then(r => { if (!r) setTimeout(() => idx.get(name) === job && idx.delete(name), 10 * 60000).unref?.(); }, () => idx.delete(name));   // fehlt oder Netzfehler: später nochmals
    return job;
  }
  return {
    get available() { return !!(dir && fsc.existsSync(dir)) || !!bucket || !!remote; },
    async get(z, x, y, ext) {
      const k = `${z}/${x}/${y}.${ext}`;
      let b = kacheln.get(merk(k)) ?? null;
      if (b) return b;
      if (dir) { try { b = await fs.readFile(path.join(dir, String(z), String(x), `${y}.${ext}`)); } catch { b = null; } }
      if (!b) {
        const p = await index(packOf(z, x, y));
        const e = p?.m.get(k);
        if (!e) return o.ersatz ? o.ersatz.get(z, x, y, ext) : null;
        if (p.buf) b = Buffer.from(p.buf.subarray(e[0], e[0] + e[1]));
        else if (p.file) { const fh = await fs.open(p.file, 'r'); try { b = Buffer.alloc(e[1]); await fh.read(b, 0, e[1], e[0]); } finally { await fh.close(); } }
        else b = await block(p, e[0], e[1]);
      }
      if (b && z <= 8) remember(k, b);
      return b;
    },
    /** Einzeldatei der Welt (linien.v, namen.v): im Ordner, im Bucket unter welt/<VER>/ oder bei der Paketquelle. */
    async file(name) {
      if (!/^[a-z]+\.v$/.test(name)) return null;
      let b = kacheln.get(merk(name)) ?? null;
      if (b) return b;
      if (dir) { try { b = await fs.readFile(path.join(dir, name)); } catch { b = null; } }
      if (!b && bucket) b = await bucket.get(`welt/${pfad}/${name}`);
      if (!b && remote) b = await remote.get(name);
      if (b) remember(name, b);
      return b || (o.ersatz ? o.ersatz.file(name) : null);
    },
    /**
     * Gleich beim Start: Verzeichnis aller Pakete (index.afci, ein Abruf) und das grobe Paket 'basis' (Stufen 0–5) ganz in den Speicher.
     * Danach braucht jede Kachel höchstens noch einen Abruf, und die grobe Welt ist sofort da. Nur mit Paketquelle übers Netz.
     * Liegt die Region nur im Bucket, kommt von dort das grobe Paket; die übrigen Verzeichnisse folgen mit warmAround.
     */
    async warm(log = () => {}) {
      if (!(remote || bucket) || (dir && fsc.existsSync(path.join(dir, 'packs')))) return false;
      const t0 = Date.now();
      try {
        const z = remote && await remote.get('index.afci');
        if (z) {
          const b = zlib.gunzipSync(z);
          if (b.toString('latin1', 0, 4) === 'AFCI') {
            let o = 8; const n = b.readUInt32LE(4);
            for (let i = 0; i < n; i++) {
              const l = b[o], name = b.toString('latin1', o + 1, o + 1 + l); o += 1 + l;
              const len = b.readUInt32LE(o); o += 4;
              const ix = parseIndex(b.subarray(o, o + len)); o += len;
              if (!idx.has(name)) idx.set(name, Promise.resolve({ ...ix, key: `${name}.afcp`, src: remote }));
            }
            log(`Welt: Verzeichnis von ${n} Paketen geladen (${Date.now() - t0} ms)`);
          }
        }
      } catch (e) { log('Welt: Verzeichnis nicht geladen: ' + e.message); }
      try {
        const b = remote ? await remote.get('basis.afcp') : await bucket.get(`welt/${pfad}/basis.afcp`);
        if (b) { idx.set('basis', Promise.resolve({ ...parseIndex(b), buf: b })); log(`Welt: grobe Stufen im Speicher (${Math.round(b.length / 1e6)} MB, ${Date.now() - t0} ms)`); }
      } catch (e) { log('Welt: grobe Stufen nicht geladen: ' + e.message); }
      return true;
    },
    /**
     * Kacheln rund um die Startplätze (Stufen 6 und 7, je 2,5 km) schon vorab holen und merken: dort öffnen die meisten die 3D-Ansicht.
     * points: [[lat, lon]]. Läuft im Hintergrund, höchstens 8 Abrufe gleichzeitig.
     */
    async warmAround(points, o = {}) {
      const zs = o.levels || [6, 7], r = o.radius || 2500, want = new Set();
      for (const [lat, lon] of points) {
        const [e, n] = lv95(lat, lon);
        if (e < E0 || n < N0 || e > E0 + LV.S0 || n > N0 + LV.S0) continue;
        for (const z of zs) {
          const sz = LV.S0 / (1 << z);
          for (let x = Math.floor((e - r - E0) / sz); x <= Math.floor((e + r - E0) / sz); x++)
            for (let y = Math.floor((n - r - N0) / sz); y <= Math.floor((n + r - N0) / sz); y++) if (x >= 0 && y >= 0) want.add(`${z}/${x}/${y}`);
        }
      }
      const list = [...want]; let i = 0, got = 0;
      const run = async () => { while (i < list.length) { const [z, x, y] = list[i++].split('/').map(Number); for (const ext of ['h', 'webp']) { try { if (await this.get(z, x, y, ext)) got++; } catch { /* später */ } } } };
      await Promise.all(Array.from({ length: o.parallel || 8 }, run));
      return { tiles: list.length, files: got };
    },
    stats() { return { packs: idx.size, mem: kacheln.anzahl, memSize: kacheln.size, blocks: bloecke.anzahl, blockSize: bloecke.size }; }
  };
}

/** Welt zum Pfadteil v1 oder v1-<blatt>. alle: eine einzelne Welt («be») oder Map blatt -> Welt. */
const weltZu = (alle, v) => (alle instanceof Map ? [...alle].find(([b]) => pfadVon(b) === v)?.[1] : v === VER ? alle : null) || null;
/** Anfrage /welt/<VER>[-<blatt>]/<z>/<x>/<y>.<ext> beantworten. Ergebnis false, wenn der Pfad nicht passt. */
export async function serveWelt(alle, req, res, p, extra = {}) {
  const W = weltZu(alle, /^\/welt\/([^/]+)\//.exec(p)?.[1]);
  const f = /^\/welt\/(v\d+(?:-[a-z]+)?)\/([a-z]+\.v)$/.exec(p);
  if (f) {
    let b = null;
    if (W) { try { b = await W.file(f[2]); } catch { res.writeHead(503, { 'Retry-After': '5', ...extra }); res.end(); return true; } }
    if (!b) { res.writeHead(404, extra); res.end(); return true; }
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Encoding': 'gzip', 'Cache-Control': 'public, max-age=86400', 'Content-Length': b.length, ...extra });
    res.end(req.method === 'HEAD' ? undefined : b);
    return true;
  }
  const m = /^\/welt\/(v\d+(?:-[a-z]+)?)\/(\d{1,2})\/(\d{1,6})\/(\d{1,6})\.(h|webp|b|t)$/.exec(p);
  if (!m) return false;
  const [, , zs, xs, ys, ext] = m, z = +zs;
  if (!W || z > 13) { res.writeHead(404, extra); res.end(); return true; }
  let b = null;
  try { b = await W.get(z, +xs, +ys, ext); } catch (e) { res.writeHead(503, { 'Retry-After': '5', ...extra }); res.end(); return true; }
  if (!b) { res.writeHead(404, { 'Cache-Control': z <= 5 ? 'no-store' : 'public, max-age=3600', ...extra });   /* nur kurz merken: Regionen kommen dazu */ res.end(); return true; }
  const h = { 'Content-Type': TYP[ext], 'Cache-Control': 'public, max-age=31536000, immutable', 'Content-Length': b.length, ...extra };
  if (GZ[ext]) h['Content-Encoding'] = 'gzip';
  res.writeHead(200, h);
  res.end(req.method === 'HEAD' ? undefined : b);
  return true;
}
