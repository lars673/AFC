import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

// Update (13.15): Das Handy holt bei einer neuen Version nur geänderte Dateien. Unveränderte (304) kommen aus dem alten Speicher.
const src = fs.readFileSync(new URL('../sw.js', import.meta.url), 'utf8');

function welt({ alt = {}, server }) {
  const stores = new Map([['afc-13.13', new Map(Object.entries(alt))]]), calls = [];
  const cacheObj = name => { if (!stores.has(name)) stores.set(name, new Map()); const m = stores.get(name); return { match: async u => m.get(u) || null, put: async (u, r) => { m.set(u, r); }, add: async req => { m.set(req.url, await fetchFn(req)); } }; };
  const fetchFn = async req => { const tag = req.headers?.['If-None-Match'] || null; calls.push([req.url, tag]); return server(req.url, tag); };
  const listeners = {};
  const ctx = {
    self: { addEventListener: (n, f) => { listeners[n] = f; }, skipWaiting: async () => {}, location: { origin: 'https://afc' } },
    caches: { keys: async () => [...stores.keys()], open: async n => cacheObj(n), match: async () => null, delete: async n => stores.delete(n) },
    fetch: fetchFn, Request: class { constructor(u, o = {}) { this.url = u; this.headers = o.headers || {}; } }, Response: class {}, URL, console
  };
  vm.runInNewContext(src, ctx);
  return { ctx, stores, calls, listeners, CACHE: src.match(/const CACHE = '([^']+)'/)[1] };
}
const resp = (status, tag, body) => ({ status, ok: status === 200, headers: { get: k => (k === 'ETag' ? tag : null) }, body });

test('Update: unveränderte Dateien aus dem alten Speicher, nur geänderte vom Server', async () => {
  const w = welt({
    alt: { '/app.js': resp(200, '"a1"', 'alt app'), '/app-gruppe.js': resp(200, '"g1"', 'alt gruppe') },
    server: (u, tag) => (u === '/app.js' && tag === '"a1"' ? resp(304, '"a1"') : resp(200, '"neu"', 'neu ' + u))
  });
  let p; w.listeners.install({ waitUntil: x => { p = x; } }); await p;
  const neu = w.stores.get(w.CACHE);
  assert.equal(neu.get('/app.js').body, 'alt app', 'unverändert: alte Fassung übernommen');
  assert.equal(neu.get('/app-gruppe.js').body, 'neu /app-gruppe.js', 'geändert: neue Fassung');
  assert.deepEqual(w.calls.find(c => c[0] === '/app.js'), ['/app.js', '"a1"'], 'fragt mit dem alten ETag');
  assert.equal(w.calls.find(c => c[0] === '/app-karte.js')[1], null, 'ohne alte Fassung: normal laden');
});

test('Update: Fehler bei einer Datei verhindert die Installation nicht', async () => {
  const w = welt({ server: u => (u === '/app.js' ? resp(500, null) : resp(200, '"x"', u)) });
  let p; w.listeners.install({ waitUntil: x => { p = x; } }); await p;
  assert.ok(w.stores.get(w.CACHE).size > 40);
});
