// AFC Go ohne Empfang: vor dem Flug das Gebiet aufs Handy laden (Landeskarte, Lufträume, Kabel, Gelände) und im Flug
// ohne Netz daraus lesen. Läuft im Browser (als /go-offline.js) und in den Tests (die reinen Rechnungen).
// Gespeichert wird im Speicher des Browsers (Cache Storage), in der iPhone-App im Speicher der App-Ansicht.
// Kacheln: swisstopo-Landeskarte grau (offene Daten des Bundes, Quelle wird auf der Karte genannt).

export const TILE_URL = 'https://wmts.geo.admin.ch/1.0.0/ch.swisstopo.pixelkarte-grau/default/current/3857/{z}/{x}/{y}.jpeg';
export const CACHE_TILES = 'afc-go-karte';
export const CACHE_DATA = 'afc-go-daten';
const META = 'afcGoOffline';
const KB_PER_TILE = 24;   // graue Landeskarte im Mittel (gemessen 12–30 KB)

/** Welche Zoomstufen wie weit um den Punkt: grob weit herum, fein nur nahe (dort wird gelandet und gekreist). */
export const PLAN = [
  { z: 8, km: 60 }, { z: 9, km: 60 }, { z: 10, km: 50 }, { z: 11, km: 40 },
  { z: 12, km: 30 }, { z: 13, km: 22 }, { z: 14, km: 14 }, { z: 15, km: 6 }
];
/** Entlang einer Route: feine Stufen in einem Band um jeden Punkt. */
export const ROUTE_PLAN = [{ z: 12, km: 12 }, { z: 13, km: 8 }, { z: 14, km: 5 }];

const D2R = Math.PI / 180;
export function tileXY(lat, lon, z) {
  const n = 2 ** z, x = Math.floor((lon + 180) / 360 * n);
  const r = lat * D2R, y = Math.floor((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * n);
  return { x: Math.max(0, Math.min(n - 1, x)), y: Math.max(0, Math.min(n - 1, y)) };
}
/** Kacheln im Quadrat ±km um p auf Stufe z */
function box(p, z, km, into) {
  const dLat = km / 111.32, dLon = km / (111.32 * Math.cos(p.lat * D2R));
  const a = tileXY(p.lat + dLat, p.lon - dLon, z), b = tileXY(p.lat - dLat, p.lon + dLon, z);
  for (let x = a.x; x <= b.x; x++) for (let y = a.y; y <= b.y; y++) into.add(`${z}/${x}/${y}`);
}
/**
 * Alle Kacheln für ein Gebiet: um center nach PLAN, dazu entlang der Route pts nach ROUTE_PLAN.
 * -> ['z/x/y', …] ohne Doppelte, grob zuerst (falls der Speicher ausgeht, ist wenigstens die Übersicht da)
 */
export function tilesFor(center, pts = [], plan = PLAN, routePlan = ROUTE_PLAN) {
  const s = new Set();
  if (center) for (const { z, km } of plan) box(center, z, km, s);
  for (const p of pts || []) if (Number.isFinite(p?.lat)) for (const { z, km } of routePlan) box(p, z, km, s);
  return [...s].sort((a, b) => +a.split('/')[0] - +b.split('/')[0]);
}
export const tileUrl = k => { const [z, x, y] = k.split('/'); return TILE_URL.replace('{z}', z).replace('{x}', x).replace('{y}', y); };
/** Grösse vorher sagen: { tiles, mb } */
export function estimate(center, pts = []) {
  const n = tilesFor(center, pts).length;
  return { tiles: n, mb: Math.max(1, Math.round(n * KB_PER_TILE / 1024)) };
}
/** Kasten für Kabel und Hindernisse um das Gebiet (wie /api/obstacles?b=süd,west,nord,ost) */
export function dataBox(center, km = 30) {
  const dLat = km / 111.32, dLon = km / (111.32 * Math.cos(center.lat * D2R)), r = v => Math.round(v * 100) / 100;
  return [r(center.lat - dLat), r(center.lon - dLon), r(center.lat + dLat), r(center.lon + dLon)];
}

/* ---- ab hier nur im Browser */

/** Was gespeichert ist: { at, name, lat, lon, km, tiles, mb, box, region } oder null */
export function savedInfo() {
  try { return JSON.parse(localStorage.getItem(META) || 'null'); } catch { return null; }
}
/** Liegt der Punkt im gespeicherten Gebiet? */
export function covers(info, p) {
  if (!info || !p) return false;
  const b = info.box;
  return !!b && p.lat >= b[0] && p.lat <= b[2] && p.lon >= b[1] && p.lon <= b[3];
}
/** Gespeichertes Gebiet löschen. */
export async function clearSaved() {
  localStorage.removeItem(META);
  try { await caches.delete(CACHE_TILES); await caches.delete(CACHE_DATA); } catch { /* kein Speicher */ }
}

/**
 * Gebiet speichern. o = { center: { lat, lon }, name, pts (Route), data: [[schlüssel, url], …] weitere Daten (Gelände),
 *   onProgress({ done, total, failed }), signal (AbortSignal) }
 * Kacheln, die schon da sind, werden übersprungen. -> { tiles, failed, mb }
 */
export async function saveArea(o) {
  if (!('caches' in self)) throw new Error('Dieses Gerät kann keine Karten speichern.');
  const { center, pts = [], name = '', data = [], onProgress = () => {}, signal } = o;
  const list = tilesFor(center, pts), box = dataBox(center);
  const tc = await caches.open(CACHE_TILES), dc = await caches.open(CACHE_DATA);
  // Daten zuerst (klein und am wichtigsten): Lufträume, Kabel, Gelände
  const extra = [['/api/airspace', '/api/airspace'], ['/api/obstacles', '/api/obstacles?b=' + box.map(v => v.toFixed(2)).join(',')], ...data];
  const total = list.length + extra.length;
  let done = 0, failed = 0, bytes = 0;
  for (const [key, url] of extra) {
    if (signal?.aborted) throw new DOMException('abgebrochen', 'AbortError');
    try { const r = await fetch(url, { cache: 'no-store', signal }); if (r.ok) { const b = await r.clone().arrayBuffer(); bytes += b.byteLength; await dc.put(key, r); } else failed++; } catch (e) { if (e.name === 'AbortError') throw e; failed++; }
    onProgress({ done: ++done, total, failed });
  }
  // Kacheln: 6 gleichzeitig, wie ein Browser
  let i = 0;
  const work = async () => {
    while (i < list.length) {
      if (signal?.aborted) return;
      const url = tileUrl(list[i++]);
      try {
        if (!(await tc.match(url))) {
          const r = await fetch(url, { mode: 'cors', signal });
          if (r.ok) { const b = await r.clone().blob(); bytes += b.size; await tc.put(url, r); } else failed++;
        }
      } catch (e) { if (e.name === 'AbortError') return; failed++; }
      done++;
      if (done % 12 === 0 || done === total) onProgress({ done, total, failed });
    }
  };
  await Promise.all(Array.from({ length: 6 }, work));
  if (signal?.aborted) throw new DOMException('abgebrochen', 'AbortError');
  const info = { at: Date.now(), name, lat: center.lat, lon: center.lon, km: PLAN.find(p => p.z === 13).km, tiles: list.length, failed, mb: Math.round(bytes / 1048576), box, route: pts.length };
  localStorage.setItem(META, JSON.stringify(info));
  onProgress({ done: total, total, failed });
  return info;
}

/**
 * Netz zuerst, ohne Netz aus dem Speicher. Was übers Netz kam, wird für das nächste Mal ohne Empfang aufgehoben
 * (nur Daten, die zum Gebiet gehören: key). -> Response oder Fehler, ob die Antwort aus dem Speicher kam: r.offline
 */
export async function offFetch(url, key = url, { timeout = 8000, keep = true } = {}) {
  let res = null;
  if (navigator.onLine !== false) {
    const ac = new AbortController(), t = setTimeout(() => ac.abort(), timeout);
    try { res = await fetch(url, { signal: ac.signal }); } catch { res = null; } finally { clearTimeout(t); }
    if (res?.ok) {
      if (keep) try { (await caches.open(CACHE_DATA)).put(key, res.clone()); } catch { /* kein Speicher */ }
      return res;
    }
  }
  try {
    const hit = await (await caches.open(CACHE_DATA)).match(key);
    if (hit) { Object.defineProperty(hit, 'offline', { value: true }); return hit; }
  } catch { /* kein Speicher */ }
  if (res) return res;
  throw new Error('Ohne Empfang und nicht gespeichert');
}

/**
 * Kachel-Ebene für Leaflet: zuerst aus dem Speicher (schnell, spart Daten im Flug), sonst übers Netz.
 * Ohne Speicher (alter Browser) verhält sie sich wie eine normale Ebene.
 */
export function offlineTiles(L, opts = {}) {
  const Layer = L.TileLayer.extend({
    createTile(coords, done) {
      const img = document.createElement('img');
      img.alt = ''; img.setAttribute('role', 'presentation');
      const url = this.getTileUrl(coords);
      const net = () => { img.onload = () => done(null, img); img.onerror = e => done(e, img); img.src = url; };
      if (!('caches' in self)) { net(); return img; }
      caches.open(CACHE_TILES).then(c => c.match(url)).then(hit => {
        if (!hit) return net();
        return hit.blob().then(b => {
          const u = URL.createObjectURL(b);
          img.onload = () => { URL.revokeObjectURL(u); done(null, img); };
          img.onerror = () => { URL.revokeObjectURL(u); net(); };
          img.src = u;
        });
      }).catch(net);
      return img;
    }
  });
  return new Layer(TILE_URL, opts);
}
