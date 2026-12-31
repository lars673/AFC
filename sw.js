// AFC Service Worker
// - App-Dateien: sofort aus dem Zwischenspeicher, im Hintergrund aktualisiert (neue Fassung beim nächsten Öffnen).
// - /api/ wird nie zwischengespeichert; die App hält den letzten Plan selbst vor und kennzeichnet ihn als alt.
// - Leaflet liegt im Projekt (/vendor/leaflet) und gehört zu den App-Dateien.
const CACHE = 'afc-13.15';
// Kartenkacheln von swisstopo (Grundkarte, Luftbild): auf dem Handy behalten, damit die Karte sofort steht.
// swisstopo erlaubt nur 1 Stunde Zwischenspeicher, danach fragte jede Kachel neu nach und die Karte wartete aufs Netz.
// Jetzt: sofort aus dem Speicher, nach 30 Tagen still im Hintergrund erneuert. Höchstens KARTE_MAX Kacheln (rund 45 MB).
const KARTE = 'afc-karte-1', KARTE_MAX = 1500, KARTE_ALT = 30 * 864e5;
const KARTE_RX = /^\/1\.0\.0\/ch\.swisstopo\.(pixelkarte-farbe|pixelkarte-grau|swissimage)\/default\/current\/3857\/\d+\/\d+\/\d+\.jpeg$/;
const CORE = ['/', '/vorab.js', '/app.js', '/app-entscheid.js', '/app-flugbuch.js', '/app-dialoge.js', '/app-karte.js', '/app-routen.js', '/app-schnitt.js', '/app-flugtag.js', '/app-plaetze.js', '/app-aktionen.js', '/app-konto.js', '/app-3d.js', '/app-filme.js', '/app-gruppe.js', '/app-start.js', '/welt.js', '/view3d.js', '/motion.js', '/i18n.js', '/pilot.js', '/route.js', '/schnitt.js', '/task.js', '/go.js', '/go.css', '/go-lib.js', '/gewitter-lib.js', '/go-upload.js', '/go-demo.js', '/go-offline.js', '/go-task.js', '/notfall.js', '/pano.js', '/airspace.js', '/luftstatus.js', '/logbook.js', '/igc.js', '/lernen.js', '/lernen-ui.js', '/app.css', '/manifest.json', '/pano.json', '/icon-192.png', '/icon-512.png', '/vendor/leaflet/leaflet.js', '/vendor/leaflet/leaflet.css', '/vendor/fonts/fonts.css', '/vendor/fonts/instrument-sans-latin.woff2', '/vendor/fonts/barlow-400-latin.woff2', '/vendor/fonts/barlow-500-latin.woff2', '/vendor/fonts/barlow-600-latin.woff2', '/vendor/fonts/barlow-700-latin.woff2', '/vendor/fonts/barlow-condensed-600-latin.woff2', '/vendor/fonts/barlow-condensed-700-latin.woff2'];

// Neue Version: nur Dateien holen, die sich wirklich geändert haben. Für jede Datei fragt das Handy mit dem Kennzeichen (ETag)
// der bisherigen Fassung; antwortet der Server «unverändert» (304), wird die bisherige Fassung übernommen. Bis 13.14 lud jedes
// Update alle Dateien neu (rund 940 KB), auch wenn sich nur eine Zeile geändert hatte.
// Die alte Lernen-3D-Technik (lernen-3d*.js, nur für Geräte ohne WebGL 2) wird nicht mehr vorab geladen, sondern erst bei Bedarf.
async function bisherige(u) {
  for (const k of (await caches.keys()).filter(k => /^afc-\d/.test(k) && k !== CACHE).reverse()) {
    const r = await (await caches.open(k)).match(u);
    if (r) return r;
  }
  return null;
}
async function holen(c, u) {
  const alt = await bisherige(u), tag = alt?.headers.get('ETag');
  const res = await fetch(new Request(u, { cache: 'no-store', headers: tag ? { 'If-None-Match': tag } : {} }));
  if (res.status === 304 && alt) return c.put(u, alt);
  if (!res.ok) throw new Error(u + ' ' + res.status);
  return c.put(u, res);
}
self.addEventListener('install', e => e.waitUntil((async () => {
  const c = await caches.open(CACHE);
  // einzeln, damit eine fehlende Datei die Installation nicht verhindert
  await Promise.allSettled(CORE.map(u => holen(c, u).catch(() => c.add(new Request(u, { cache: 'reload' })))));
  await self.skipWaiting();
})()));

self.addEventListener('activate', e => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k !== CACHE && k !== KARTE && k !== 'afc-dem' && !k.startsWith('afc-welt-') && !k.startsWith('afc-go-')) await caches.delete(k);   // afc-dem: Höhenkacheln der 3D-Ansicht (view3d.js), afc-go-: Gebiet ohne Empfang (go-offline.js)
  await self.clients.claim();
})()));

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const u = new URL(req.url);
  if (u.origin === self.location.origin && u.pathname.startsWith('/api/')) return;
  if (u.origin === self.location.origin && u.pathname.startsWith('/welt/')) return;   // 3D-Kacheln: eigener Speicher in welt.js

  if (u.hostname === 'wmts.geo.admin.ch' && KARTE_RX.test(u.pathname)) { e.respondWith(karteTile(u.href, e)); return; }
  if (u.origin !== self.location.origin) return;

  // Sofort aus dem Speicher auf dem Handy, im Hintergrund die neue Fassung holen (gilt ab dem nächsten Öffnen).
  // Vorher wartete jeder Start auf das Netz: am Startplatz mit schlechtem Empfang bis zu 4 Sekunden.
  // Eine neue Version (neuer Name in CACHE) legt beim Installieren einen ganz neuen Speicher an, dann lädt die App neu (app-start.js).
  // Andere Seiten (/genau, /quellen, /status, /start …) kommen vom Server und bleiben Netz zuerst.
  const nav = req.mode === 'navigate', root = nav && u.pathname === '/', key = root ? '/' : req;
  if (nav && !root) {
    e.respondWith(fetch(req).catch(async () => (await caches.match(req)) || new Response('AFC offline', { status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' } })));
    return;
  }
  const refresh = caches.open(CACHE).then(c => fetch(req, { cache: 'no-cache' }).then(res => { if (res.ok && res.type === 'basic') c.put(key, res.clone()); return res; }));
  refresh.catch(() => {});
  e.respondWith((async () => {
    const c = await caches.open(CACHE);
    const hit = await c.match(key);
    if (hit) { e.waitUntil(refresh.catch(() => {})); return hit; }
    try { return await refresh; } catch {
      return (await caches.match(key)) || new Response('AFC offline', { status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
    }
  })());
});

let karteNeu = 0;
async function karteHole(c, url) {
  const res = await fetch(url, { mode: 'cors', credentials: 'omit' });
  if (res.ok) {
    // eigener Zeitstempel: die Kopfzeile «Date» ist bei Antworten von anderen Seiten nicht lesbar
    const blob = await res.blob(), h = { 'Content-Type': res.headers.get('content-type') || 'image/jpeg', 'X-AFC-At': String(Date.now()) };
    await c.put(url, new Response(blob, { headers: h }));
    karteSchnitt(c).catch(() => {});
    return new Response(blob, { headers: h });
  }
  return res;
}
/** Ab und zu die ältesten Kacheln wegräumen (Reihenfolge im Speicher = zuletzt geholt). */
async function karteSchnitt(c) {
  if (++karteNeu % 100) return;
  const keys = await c.keys();
  for (const k of keys.slice(0, Math.max(0, keys.length - KARTE_MAX))) await c.delete(k);
}
async function karteTile(url, e) {
  const c = await caches.open(KARTE);
  const hit = await c.match(url);
  if (hit) {
    const t = Number(hit.headers.get('X-AFC-At'));
    if (!(t > Date.now() - KARTE_ALT)) e.waitUntil(karteHole(c, url).catch(() => {}));
    return hit;
  }
  try { return await karteHole(c, url); } catch { return fetch(url); }
}

// Benachrichtigungen vom eigenen Mac (Web Push, siehe lib/webpush.js)
self.addEventListener('push', e => {
  let m = {};
  try { m = e.data ? e.data.json() : {}; } catch { m = { body: e.data ? e.data.text() : '' }; }
  // Knöpfe (z. B. «Lag richtig» / «Zu streng» in der Abendmeldung): zeigt nur, wer sie kann (Android, Mac); das iPhone zeigt die Meldung ohne
  const actions = Array.isArray(m.actions) ? m.actions.filter(x => x && /^[a-z]{1,20}$/.test(x.action) && x.title).slice(0, 2) : [];
  e.waitUntil(self.registration.showNotification(m.title || 'AFC', { body: m.body || '', tag: m.tag || undefined, icon: '/icon-192.png', badge: '/icon-192.png', data: { url: m.url || '/' }, ...(actions.length ? { actions } : {}) }));
});
self.addEventListener('notificationclick', e => {
  e.notification.close();
  const u = new URL(e.notification.data?.url || '/', self.location.origin);
  if (e.action && /^[a-z]{1,20}$/.test(e.action)) u.searchParams.set('v', e.action);   // Knopf in der Meldung: Urteil gleich mitgeben
  const url = u.href;
  e.waitUntil((async () => {
    for (const c of await self.clients.matchAll({ type: 'window', includeUncontrolled: true })) {
      if ('focus' in c) { c.postMessage({ type: 'open', url }); return c.focus(); }
    }
    return self.clients.openWindow(url);
  })());
});
