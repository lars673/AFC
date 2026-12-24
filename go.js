// AFC Go: die Flugkarte (lädt erst beim Öffnen, siehe goOpen in app.js). Graue Landeskarte, darauf die Spur in
// Vario-Farben, der Schirm als Punkt mit Kurs (gleitet zwischen den Fixes, 60 Bilder pro Sekunde), grosse Zahlen,
// Landeplätze mit nötiger Gleitzahl, Ziel, Lufträume, Kabel, Stationen und Live-Piloten. Quellen: die iPhone-App
// (Plugin AFCGo, zeichnet auch mit dunklem Bildschirm auf), der Browser (nur Anzeige) und ein Demo-Flug zum Ausprobieren.
import { VARIO_COLORS, varioBin, isCircling, vzFromAlt, bearing, distM, landingsGlide, airspaceState, cablesAhead, trackSegments, fmtAlt, fmtVz, fmtDur, varioName, varioText } from '/go-lib.js';
import { readGrid, elevAt } from '/pano.js';
import { estimateWind } from '/igc.js';
import { luftZustand, giltZwischen } from '/luftstatus.js';
import { uploadPending } from '/go-upload.js';
import { stormNear, stormText, stormLevelNow } from '/gewitter-lib.js';
import { EmergencyWatch, lv95, fmtLv95, fmtWgs, sosText, REASON_TEXT } from '/notfall.js';
import { offlineTiles, offFetch, savedInfo, covers } from '/go-offline.js';
import { normTask, sketchToTask, optimizedDistance, taskProgress, isClosed } from '/task.js';
import { taskSummary, ringArrival, reachText, parseTaskText, snapPlaces, readActive, planCompare, tpName, tpLabel } from '/go-task.js';
import { glideCan } from '/go-lib.js';

const Z_CIRCLE = 15, Z_GLIDE = 13, Z_GROUND = 15;
const AIR_COL = { block: '#c62828', warn: '#ef6c00', wild: '#2e7d32' };
const DIR8 = ['N', 'NO', 'O', 'SO', 'S', 'SW', 'W', 'NW'];
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const dec = (v, n = 1) => v.toFixed(n).replace('.', ',');
const kmTxt = m => (m >= 9950 ? String(Math.round(m / 1000)) : dec(m / 1000)) + ' km';
const mTxt = m => (m >= 1000 ? kmTxt(m) : Math.max(10, Math.round(m / 10) * 10) + ' m');
const dir8 = deg => DIR8[Math.round((((deg % 360) + 360) % 360) / 45) % 8];
const clock = t => new Date(t).toLocaleTimeString('de-CH', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Zurich' });
const cap = s => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);
const lerpDeg = (a, b, u) => a + ((((b - a) % 360) + 540) % 360 - 180) * u;
const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const num = Number.isFinite;

let CUR = null, GRID = null, AIR = null, AIR_META = null;

/** Liegt der Ort im Raster, mit rund 3 km Abstand zum Rand? */
const imRaster = (g, p) => { const x = (p.lon - g.lo0) / g.dlo, y = (p.lat - g.la0) / g.dla; return x > 12 && y > 12 && x < g.nx - 13 && y < g.ny - 13; };
/** Geländeraster der Region, in der p liegt (ohne p: die Region der Karte). */
async function loadGrid(host, p = null) {
  if (GRID && (!p || imRaster(GRID, p))) return GRID;
  if (GRID) { try { GRID = (await host.grid?.(p.lat, p.lon)) || GRID; } catch { /* bisheriges behalten */ } return GRID; }
  try { GRID = (await host.grid?.(p?.lat, p?.lon)) || null; } catch { GRID = null; }
  if (!GRID) {
    try { const r = await fetch('/terrain-grid.bin'); if (r.ok) GRID = readGrid(new Uint8Array(await r.arrayBuffer())); } catch { /* ohne Gelände: Zahlen ohne «über Grund» */ }
  }
  return GRID;
}
async function loadAir() {
  if (AIR) return AIR;
  try {
    const r = await offFetch('/api/airspace');   // ohne Empfang: was vor dem Flug gespeichert wurde (go-offline.js)
    if (r.status === 200) {
      const j = await r.json(), heute = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Zurich' });
      if (j.items?.length) { AIR = j.items.filter(a => giltZwischen(a.v, heute)); AIR_META = { at: j.at, dataAt: j.dataAt }; }
    }
  } catch { /* warn() zeigt, dass die Lufträume fehlen */ }
  return AIR;
}

/**
 * Flugkarte öffnen. host: siehe goHost in app.js. mode: 'native' (iPhone-App zeichnet auf), 'web' (nur Anzeige),
 * 'demo' (Demo-Flug). Ist sie schon offen, bleibt es bei der offenen.
 */
export function openGo(host, { mode = 'web' } = {}) {
  if (CUR) return CUR;
  if (mode === 'native' && !host.plugin?.()) mode = 'web';
  CUR = new GoMap(host, mode);
  return CUR;
}

class GoMap {
  constructor(host, mode) {
    this.h = host; this.mode = mode; this.P = mode === 'native' ? host.plugin() : null;
    this.fx = [];                                   // alle Fixes dieses Flugs
    this.disp = null; this.anim = null; this.lastFixWall = 0; this.gap = 1000;
    this.follow = true; this.followAt = 0; this.zoomHold = 0; this.autoZ = false;
    this.circ = false; this.circSince = null; this.glideSince = null;
    this.look = { x: 0, y: 0 }; this.pan = { x: 0, y: 0, moved: 0, endAt: 0 };
    this.wind = null; this.windAt = 0; this.windFix = 0;
    this.target = null; this.lands = []; this.landAt = 0; this.landMk = new Map();
    this.obst = null; this.obstBox = null; this.obstBusy = false; this.airAt = null;
    this.warnKey = ''; this.warned = new Map();
    this.storms = null; this.stormsAt = 0; this.stormsTry = 0; this.stormSaid = 0;
    this.phase = mode === 'native' ? 'ground' : 'view'; this.takeoffAt = null; this.landedAt = null;
    this.batt = null; this.timers = []; this.subs = []; this.closed = false; this.sumShown = false;
    // Notfall: im Browser und im Demo-Flug prüft go.js selbst, in der iPhone-App die App (auch mit dunklem Bildschirm)
    this.em = mode === 'native' ? null : new EmergencyWatch(host.landings?.() || []);
    this.emState = null; this.liveSentT = 0; this.liveBusy = false; this.obsAt = 0;
    // Route (Flugaufgabe): von der Karte («In AFC Go fliegen»), hier gezeichnet oder als XCTrack-Code eingefügt
    this.rt = null; this.rtReached = {}; this.drawing = null;
    this.build(); this.initMap(); this.bind(); this.routeLoad();
    this.raf = requestAnimationFrame(t => this.frame(t));
    this.lock();
    this.start().catch(e => this.problem('Flugkarte nicht bereit', this.h.errTxt?.(e) || String(e?.message || e)));
  }

  /* ---- Aufbau */
  build() {
    const m = this.mode, r = this.root = document.createElement('div');
    r.className = 'gox gox-' + m;
    r.setAttribute('role', 'dialog'); r.setAttribute('aria-modal', 'true'); r.setAttribute('aria-label', 'AFC Go Flugkarte');
    const end = m === 'native' ? '<button type="button" class="gox-end" data-a="end" aria-label="Aufnahme beenden, lange drücken"><span>Beenden</span><small>lange drücken</small><i aria-hidden="true"></i></button>'
      : m === 'demo' ? '<button type="button" class="gox-b gox-speed" data-a="speed" aria-label="Tempo des Demo-Flugs">10×</button>' : '';
    r.innerHTML = `<div class="gox-map"></div>
      <div class="gox-tops"><header class="gox-top" aria-label="Flugdaten">
        <div class="gox-nums">
          <div class="gox-n" data-k="dur"><small>Flugzeit</small><span><b>0:00</b><u>h</u></span></div>
          <div class="gox-n" data-k="dist"><small>Distanz</small><span><b>0,0</b><u>km</u></span></div>
          <div class="gox-n gox-big" data-k="alt"><small>Höhe</small><span><b>–</b><u>m</u></span></div>
          <div class="gox-n" data-k="gs"><small>Tempo</small><span><b>–</b><u>km/h</u></span></div>
          <div class="gox-n gox-big gox-vz" data-k="vz"><small>Steigen</small><span><b>–</b><u>m/s</u></span></div>
        </div>
        <div class="gox-row">
          <span data-k="agl"><b>–</b> m über Grund</span><span data-k="clock"></span><span data-k="batt" hidden></span><span data-k="net" class="gox-net" hidden></span><span class="gox-state" data-k="state"></span>
        </div>
      </header>
      <div class="gox-warns" aria-live="assertive"></div></div>
      <div class="gox-side">
        <button type="button" class="gox-b gox-sos" data-a="sos" aria-label="Notfall">SOS</button>
        ${m === 'demo' ? '' : '<button type="button" class="gox-b gox-lv" data-a="live" aria-label="Live-Link"><i aria-hidden="true"></i>Live</button>'}
        <button type="button" class="gox-b" data-a="zin" aria-label="Näher">+</button>
        <button type="button" class="gox-b" data-a="zout" aria-label="Weiter weg">−</button>
        <button type="button" class="gox-b gox-ctr" data-a="ctr" aria-label="Zum Schirm" hidden><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4" fill="currentColor"/><circle cx="12" cy="12" r="8.5" fill="none" stroke="currentColor" stroke-width="2"/></svg></button>
        <button type="button" class="gox-b gox-va" data-a="vario" aria-label="Variometer" hidden><i aria-hidden="true"></i>Vario</button>
      </div>
      <div class="gox-comp" aria-hidden="true">
        <svg viewBox="-50 -50 100 100"><circle class="gox-c-ring" r="44"/><text class="gox-c-n" y="-28">N</text>
          <g class="gox-c-w" style="display:none"><path d="M0 22 V-18 M-9 -8 L0 -20 L9 -8"/></g>
          <g class="gox-c-t"><path d="M0 -48 L7 -38 H-7 Z"/></g></svg>
        <span data-k="wind">Wind nach zwei Kreisen</span>
      </div>
      <div class="gox-tgt" hidden></div>
      <footer class="gox-bot">
        <button type="button" class="gox-x" data-a="close" aria-label="Flugkarte schliessen"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/></svg></button>
        <button type="button" class="gox-b gox-goal" data-a="goal">Ziel</button>
        ${end}
      </footer>
      <div class="gox-draw" hidden><div class="gox-draw-h" aria-live="polite"></div><div class="gox-draw-b"></div></div>
      <div class="gox-sheet" hidden></div>
      <div class="gox-ask" hidden role="alertdialog" aria-modal="true" aria-labelledby="goxAskT"></div>`;
    document.body.append(r);
    document.documentElement.classList.add('gox-open');
    this.$ = s => r.querySelector(s);
    this.k = {};
    for (const el of r.querySelectorAll('[data-k]')) this.k[el.dataset.k] = el;
    this.state(m === 'demo' ? 'Demo' : m === 'web' ? 'Nur Anzeige' : 'Startet …');
  }
  initMap() {
    const L = window.L;
    const m = this.map = L.map(this.$('.gox-map'), { zoomControl: false, minZoom: 8, maxZoom: 17, zoomSnap: 0.5, keyboard: false, bounceAtZoomLimits: false, worldCopyJump: false });
    m.attributionControl.setPrefix(false);
    offlineTiles(L, { maxZoom: 17, keepBuffer: 4, attribution: '© <a href="https://www.swisstopo.admin.ch/" target="_blank" rel="noopener">swisstopo</a>, BAZL, SHV' }).addTo(m);
    for (const [n, z] of [['goAir', 405], ['goObst', 415], ['goTask', 420], ['goTrack', 425], ['goLine', 435], ['goMe', 660]]) {
      const p = m.createPane(n); p.style.zIndex = z; if (n !== 'goMe') p.style.pointerEvents = 'none';
    }
    this.rAir = L.canvas({ pane: 'goAir', padding: 0.6 });
    this.rObst = L.canvas({ pane: 'goObst', padding: 0.6 });
    this.rTrack = L.canvas({ pane: 'goTrack', padding: 0.6 });
    this.rLine = L.svg({ pane: 'goLine', padding: 0.6 });
    this.rTask = L.svg({ pane: 'goTask', padding: 0.6 });
    this.gAir = L.layerGroup().addTo(m); this.gObst = L.layerGroup().addTo(m); this.gTrack = L.layerGroup().addTo(m);
    this.gSt = L.layerGroup().addTo(m); this.gGw = L.layerGroup().addTo(m); this.gLive = L.layerGroup().addTo(m); this.gLand = L.layerGroup().addTo(m); this.gTask = L.layerGroup().addTo(m);
    this.me = L.marker([46.69, 7.86], { pane: 'goMe', interactive: false, keyboard: false, icon: L.divIcon({ className: 'gox-me', html: `<i class="gox-me-c"></i><i class="gox-me-d"></i>${this.who() ? `<span class="gox-me-n">${esc(this.who())}</span>` : ''}`, iconSize: [72, 72], iconAnchor: [36, 36] }) });
    this.view([46.69, 7.86], 11);
  }
  bind() {
    const m = this.map;
    m.on('dragstart', () => { this.follow = false; this.followAt = performance.now() + 30000; this.$('.gox-ctr').hidden = false; });
    m.on('zoomstart', () => { if (!this.autoZ) this.zoomHold = performance.now() + 60000; });
    m.on('zoomend', () => { this.autoZ = false; });
    this.root.addEventListener('click', e => this.click(e));
    // «lange drücken» (Notfall melden): 1,5 s halten, damit es nicht aus Versehen passiert
    this.root.addEventListener('pointerdown', e => { const h = e.target.closest('[data-hold]'); if (h) { e.preventDefault(); this.press(h, () => { if (h.dataset.hold === 'sosnow') this.sosNow(); }); } });
    for (const ev of ['pointerup', 'pointercancel', 'pointerout']) this.root.addEventListener(ev, e => { const h = e.target.closest?.('[data-hold]'); if (h && !(ev === 'pointerout' && h.contains(e.relatedTarget))) this.unpress(h); });
    const end = this.$('[data-a="end"]');
    if (end) {
      end.addEventListener('pointerdown', e => { e.preventDefault(); this.press(end); });
      for (const ev of ['pointerup', 'pointercancel', 'pointerleave']) end.addEventListener(ev, () => this.unpress(end));
      end.addEventListener('contextmenu', e => e.preventDefault());
    }
    this.onVis = () => { if (document.visibilityState === 'visible') { this.lock(); this.catchUp(); } };
    this.onKey = e => { if (e.key === 'Escape' && this.drawing) { this.drawEnd(); return; } if (e.key === 'Escape' && !this.root.classList.contains('gox-asking')) { if (!this.$('.gox-sheet').hidden && !this.sumShown) this.sheet(null); else this.close(); } };
    this.onSize = () => this.map.invalidateSize({ pan: false });
    document.addEventListener('visibilitychange', this.onVis);
    document.addEventListener('keydown', this.onKey);
    addEventListener('resize', this.onSize);
  }
  async lock() {
    try { if ('wakeLock' in navigator && document.visibilityState === 'visible' && !this.closed) this.wake = await navigator.wakeLock.request('screen'); } catch { /* Bildschirm darf ausgehen */ }
  }

  /* ---- Quellen */
  async start() {
    this.grid = await loadGrid(this.h);
    const air = () => loadAir().then(a => { this.air = a; this.airDone = true; if (this.fx.length) this.drawAir(this.fx.at(-1)); });
    air();
    this.every(60000, () => { if (!this.air) air(); });
    this.drawStations();
    if (this.mode === 'demo') return this.startDemo();
    this.every(30000, () => this.live());
    this.every(5000, () => this.gpsCheck());
    this.every(60000, () => this.obsLoad());
    this.liveInit();
    if (this.mode === 'web') { this.every(15000, () => this.livePush()); return this.startWeb(); }
    return this.startNative();
  }
  every(ms, fn) { this.timers.push(setInterval(() => { if (!this.closed) fn(); }, ms)); }

  demoPlace() {
    const sites = this.h.sites?.() || [], lands = this.h.landings?.() || [];
    const withLand = s => s && num(s.alt) && lands.some(l => l.area === s.area && num(l.alt));
    const near = this.h.near?.();
    const site = (withLand(near) && near) || sites.find(s => s.id === 'niederhorn-2' && withLand(s)) || sites.find(withLand)
      || { id: 'niederhorn-2', area: 'niederhorn', lat: 46.7114722, lon: 7.7779083, alt: 1956, aspects: [180] };
    const ls = lands.filter(l => l.area === site.area && num(l.alt)).sort((a, b) => (b.main ? 1 : 0) - (a.main ? 1 : 0) || distM(site, a) - distM(site, b));
    return { site, land: ls[0] || { lat: 46.6861167, lon: 7.8587194, alt: 569 } };
  }
  async startDemo() {
    const { demoFlight } = await import('/go-demo.js');
    if (this.closed) return;
    const { site, land } = this.demoPlace();
    this.grid = await loadGrid(this.h, site);
    if (this.closed) return;
    this.demo = { fx: demoFlight(this.grid, site, land, 7), i: 0, speed: 10, timer: 0 };
    this.view([site.lat, site.lon], Z_GROUND);
    this.demoTick();
  }
  demoTick() {
    const d = this.demo;
    if (this.closed || !d) return;
    if (d.paused) return;   // «Alles ok?» ist offen
    if (d.i >= d.fx.length) { this.summary(); return; }
    this.onFix({ ...d.fx[d.i++] });
    d.timer = setTimeout(() => this.demoTick(), 1000 / d.speed);
  }
  demoSpeed() {
    const d = this.demo; if (!d) return;
    d.speed = d.speed === 10 ? 30 : d.speed === 30 ? 1 : 10;
    this.$('[data-a="speed"]').textContent = d.speed + '×';
  }
  startWeb() {
    if (!navigator.geolocation) { this.problem('Kein Standort', 'Dieses Gerät gibt keinen Standort an.'); return; }
    this.watch = navigator.geolocation.watchPosition(p => {
      const c = p.coords;
      this.onFix({ t: p.timestamp || Date.now(), lat: c.latitude, lon: c.longitude, alt: num(c.altitude) ? c.altitude : null, gs: num(c.speed) ? c.speed : null, trk: num(c.heading) ? c.heading : null, acc: c.accuracy });
    }, e => {
      if (e.code === 1) this.problem('Standort nicht freigegeben', 'Erlaube AFC den Standort in den Einstellungen des Browsers, dann zeigt die Karte, wo du bist.');
    }, { enableHighAccuracy: true, maximumAge: 0, timeout: 30000 });
  }
  async startNative() {
    const P = this.P;
    let st = await P.status();
    if (!st?.recording) {
      const perm = await P.requestPermissions().catch(() => null);
      const loc = perm?.location;
      if (loc && loc !== 'granted') {
        this.problem('Standort erlauben', loc === 'reduced'
          ? 'Schalte «Genauer Standort» ein, sonst wird die Spur ungenau: Einstellungen › AFC › Standort.'
          : 'AFC Go braucht deinen Standort für die Aufzeichnung. Erlaube ihn unter Einstellungen › AFC › Standort: «Beim Verwenden der App» und «Genauer Standort». Die Aufnahme läuft dann auch mit dunklem Bildschirm.', true);
        return;
      }
      const pil = this.h.pilot?.() || {};
      st = await P.start({ pilot: pil.name || '', glider: pil.glider || '', account: this.h.account?.() || '' });
    }
    if (this.closed) return;
    this.recording = true;
    this.setPhase(st?.phase || 'ground', st);
    const on = async (ev, fn) => { try { this.subs.push(await P.addListener(ev, fn)); } catch { /* ältere App */ } };
    await on('fix', f => this.onFix(f));
    await on('phase', e => this.setPhase(e?.phase, e));
    await on('flight', e => this.landed(e));
    await on('battery', e => { this.batt = num(e?.level) ? e.level : null; this.row(); });
    if (num(st?.battery)) this.batt = st.battery;
    await on('vario', v => this.varioSet(v));
    await on('emergency', e => this.emShow(e));   // die App fragt «Alles ok?» und meldet den Notfall selbst
    this.nativeConfig();
    P.emergencyStatus?.().then(e => this.emShow(e)).catch(() => {});
    P.varioStatus().then(v => this.varioSet(v)).catch(() => {});   // ältere App: kein Knopf
    await this.catchUp();
  }
  /* ---- Variometer über Bluetooth */
  varioSet(v) {
    if (this.closed || !v?.state) return;
    this.va = v;
    const b = this.$('.gox-va'), t = varioText(v);
    b.hidden = false;
    b.dataset.c = t.cls;
    b.setAttribute('aria-label', 'Variometer' + (t.cls === 'ok' ? ', verbunden' : t.cls ? ', keine Daten' : ''));
    this.varioDraw();
  }
  async varioDo(what, arg) {
    try { this.varioSet(await this.P[what](arg || {})); } catch { this.h.toast?.('Das hat nicht geklappt. Suche nochmals.'); }
  }
  varioSheet() {
    this.sheet(`<div class="gox-sh-h"><h2>Variometer</h2><button type="button" class="gox-sh-x" data-a="shx" aria-label="Schliessen">✕</button></div>
      <div class="gox-va-s" aria-live="polite"></div>
      <ul class="gox-list gox-va-l"></ul>
      <details class="gox-va-o" hidden><summary>Andere Geräte (<span>0</span>)</summary><ul class="gox-list"></ul></details>
      <div class="gox-va-b"></div>`);
    this.varioDraw();
  }
  /** Nur ändern, was neu ist: sonst verschwindet eine Zeile unter dem Finger. */
  varioDraw() {
    const s = this.$('.gox-va-s'), v = this.va;
    if (!s || !v) return;
    const put = (el, html) => { if (el.dataset.h !== html) { el.dataset.h = html; el.innerHTML = html; } };
    const t = varioText(v), scan = v.state === 'scanning';
    const batt = num(v.battery) ? ` · Akku ${Math.round(v.battery * 100)} %` : '';
    put(s, scan ? '<p class="gox-va-t">Suche läuft. Schalte dein Variometer und sein Bluetooth ein.</p>'
      : (v.name ? `<h3>${esc(v.name)}${batt}</h3>` : '') + (t.text ? `<p class="gox-va-t" data-c="${t.cls}">${esc(t.text)}</p>`
        : '<p class="gox-va-t">Verbinde dein Variometer über Bluetooth. Dann kommen GPS, Höhe und Steigen von dort, und AFC Go verbindet es künftig von selbst.</p>'));
    const near = this.$('.gox-va-l'), rest = this.$('.gox-va-o'), list = scan || !v.name ? v.found || [] : [];
    if (!list.length) { near.innerHTML = ''; rest.hidden = true; rest.querySelector('ul').innerHTML = ''; }
    for (const d of list) {
      const ul = varioName(d.name) ? near : rest.querySelector('ul');
      if ([...ul.children].some(li => li.dataset.id === d.id)) continue;
      const li = document.createElement('li');
      li.dataset.id = d.id;
      li.innerHTML = `<button type="button" data-a="vcon" data-id="${esc(d.id)}"><span class="gox-l-n"><b>${esc(d.name)}</b></span><span class="gox-va-c">Verbinden</span></button>`;
      ul.append(li);
    }
    const n = rest.querySelector('ul').children.length;
    if (n) { rest.hidden = false; rest.querySelector('span').textContent = n; }
    const can = v.state !== 'unsupported' && v.state !== 'denied' && v.state !== 'off';
    put(this.$('.gox-va-b'), (t.settings ? '<button type="button" class="gox-b gox-wide gox-pri" data-a="settings">Einstellungen öffnen</button>' : '')
      + (scan ? '<button type="button" class="gox-b gox-wide" data-a="vstop">Suche beenden</button>'
        : can ? `<button type="button" class="gox-b gox-wide${v.name ? '' : ' gox-pri'}" data-a="vscan">${v.name ? 'Anderes Variometer suchen' : 'Variometer suchen'}</button>` : '')
      + (v.name && !scan ? '<button type="button" class="gox-b gox-wide" data-a="vdel">Nicht mehr verwenden</button>' : ''));
  }

  /** Nach dunklem Bildschirm oder beim Öffnen mitten im Flug: was die App inzwischen aufgezeichnet hat. */
  async catchUp() {
    if (!this.P || this.closed) return;
    const since = this.fx.at(-1)?.t ?? 0;
    try {
      const r = await this.P.track({ since });
      const list = (r?.fixes || []).filter(f => num(f?.t) && f.t > since);
      if (list.length > 3) this.addMany(list); else for (const f of list) this.onFix(f);
    } catch { /* kommt mit den nächsten Fixes */ }
  }
  setPhase(p, e = {}) {
    if (!p) return;
    this.phase = p;
    if (num(e.takeoffAt)) this.takeoffAt = e.takeoffAt;
    else if (p === 'flying' && !this.takeoffAt) this.takeoffAt = this.fx.at(-1)?.t ?? Date.now();
    if (num(e.landedAt)) this.landedAt = e.landedAt;
    this.state(p === 'flying' ? 'Aufnahme' : p === 'landed' ? 'Gelandet' : 'Bereit', p === 'flying' ? 'rec' : '');
    this.row();
    this.tgtCard();
  }
  gpsCheck() {
    const l = this.fx.at(-1);
    if (this.mode === 'demo' || this.sumShown) return;
    // ohne Netz: sagen, ob das Gebiet gespeichert ist (dann sind Karte, Lufträume und Kabel da)
    const off = navigator.onLine === false, n = this.k.net;
    if (n) { n.hidden = !off; if (off) n.textContent = l && covers(savedInfo(), l) ? 'Ohne Netz · Gebiet gespeichert' : 'Ohne Netz · Gebiet nicht gespeichert'; }
    const old = !l || performance.now() - this.lastFixWall > 10000;   // lastFixWall ist performance.now()
    this.root.classList.toggle('gox-nogps', old && this.lastFixWall > 0);
    if (old && this.lastFixWall > 0) this.state('Kein GPS', 'warn');
    else if (this.mode === 'web') this.state('Nur Anzeige');
    else if (this.mode === 'native') this.setPhase(this.phase);
  }

  /* ---- Fixes */
  norm(f) {
    const p = this.fx.at(-1);
    const g = { t: num(f.t) ? f.t : Date.now(), lat: +f.lat, lon: +f.lon, alt: num(f.alt) ? f.alt : null, vz: num(f.vz) ? f.vz : null, gs: num(f.gs) ? f.gs : null, trk: num(f.trk) ? f.trk : null, acc: num(f.acc) ? f.acc : null };
    if (p && g.t > p.t) {
      const d = distM(p, g), dt = (g.t - p.t) / 1000;
      if (g.gs == null) g.gs = d / dt;
      if (g.trk == null) g.trk = d > 2 ? bearing(p, g) : p.trk;
    }
    if (g.vz == null) g.vz = g.alt == null ? null : vzFromAlt([...this.fx.slice(-8), g]);
    if (g.trk == null) g.trk = p?.trk ?? 0;
    return g;
  }
  /** Beim Flug in eine andere Region das Gelände dazu laden (höchstens ein Versuch pro Minute). */
  gelaende(f) {
    if ((this.grid && imRaster(this.grid, f)) || performance.now() < (this.gridNext || 0)) return;
    this.gridNext = performance.now() + 60000;
    loadGrid(this.h, f).then(g => { if (g && !this.closed) this.grid = g; }).catch(() => {});
  }
  onFix(raw) {
    if (this.closed || !num(raw?.lat) || !num(raw?.lon)) return;
    const f = this.norm(raw), first = !this.fx.length, w = performance.now();
    if (!first && f.t <= this.fx.at(-1).t) return;
    this.fx.push(f);
    this.gelaende(f);
    if (this.lastFixWall) this.gap = Math.max(60, Math.min(1500, w - this.lastFixWall));
    this.lastFixWall = w;
    this.trackAdd(f);
    if (first) {
      this.disp = { lat: f.lat, lon: f.lon, trk: f.trk };
      this.me.setLatLng([f.lat, f.lon]).addTo(this.map);
      this.view([f.lat, f.lon], this.mode === 'demo' || this.phase !== 'flying' ? Z_GROUND : Z_GLIDE);
    } else this.anim = { a: { ...this.disp }, b: { lat: f.lat, lon: f.lon, trk: f.trk }, t0: w, dur: this.gap };
    if (this.mode !== 'native') this.detect(f);
    this.derive(f);
  }
  /** Viele Fixes auf einmal (nach dunklem Bildschirm): Spur neu, ohne Animation. */
  addMany(list) {
    for (const r of list) { if (!num(r?.lat) || !num(r?.lon)) continue; const f = this.norm(r); if (!this.fx.length || f.t > this.fx.at(-1).t) { this.fx.push(f); this.routeStep(f, true); } }
    const f = this.fx.at(-1);
    if (!f) return;
    this.trackRedraw();
    this.disp = { lat: f.lat, lon: f.lon, trk: f.trk }; this.anim = null; this.lastFixWall = performance.now();
    this.me.setLatLng([f.lat, f.lon]).addTo(this.map);
    this.view([f.lat, f.lon], this.phase === 'flying' ? Z_GLIDE : Z_GROUND);
    this.derive(f, true);
  }
  /** Start und Landung im Browser und im Demo-Flug (in der App macht das die App). */
  detect(f) {
    const n = this.fx.length, last = this.fx.slice(-6);
    if (!this.takeoffAt && last.length >= 5 && last.every(x => x.gs >= 4)) { this.takeoffAt = last[0].t; this.landedAt = null; if (this.mode === 'demo') this.phase = 'flying'; }
    if (this.takeoffAt && !this.landedAt && n > 25) {
      const w = this.fx.slice(-20);
      if (w.every(x => x.gs < 1.5) && Math.abs(w.at(-1).alt - w[0].alt) < 3) { this.landedAt = w[0].t; if (this.mode === 'demo') this.phase = 'landed'; }
    }
  }
  derive(f, bulk = false) {
    this.numbers(f);
    this.autoZoom(f);
    if (bulk || f.t - this.windFix > 30000) { this.windFix = f.t; this.windCalc(); }
    if (bulk || f.t - this.landAt > 2000) { this.landAt = f.t; this.landCalc(f); }
    this.drawAir(f);
    this.obstLoad(f);
    this.warn(f);
    this.tgtCard();
    if (!bulk) { this.emCheck(f); this.routeStep(f); }
  }

  /* ---- Spur */
  trackAdd(f) {
    const L = window.L, ll = [f.lat, f.lon], bin = varioBin(f.vz), prev = this.fx.at(-2);
    if (!this.casing) this.casing = L.polyline([ll], { renderer: this.rTrack, color: '#ffffff', opacity: 0.92, weight: 8.5, interactive: false, lineCap: 'round', lineJoin: 'round' }).addTo(this.gTrack);
    else this.casing.addLatLng(ll);
    if (!this.seg || this.seg.bin !== bin) {
      this.seg = { bin, line: L.polyline(prev ? [[prev.lat, prev.lon], ll] : [ll], { renderer: this.rTrack, color: VARIO_COLORS[bin], weight: 5, interactive: false, lineCap: 'round', lineJoin: 'round' }).addTo(this.gTrack) };
    } else this.seg.line.addLatLng(ll);
  }
  trackRedraw() {
    const L = window.L;
    this.gTrack.clearLayers(); this.seg = null;
    this.casing = L.polyline(this.fx.map(f => [f.lat, f.lon]), { renderer: this.rTrack, color: '#ffffff', opacity: 0.92, weight: 8.5, interactive: false, lineCap: 'round', lineJoin: 'round' }).addTo(this.gTrack);
    for (const s of trackSegments(this.fx)) this.seg = { bin: s.bin, line: L.polyline(s.pts, { renderer: this.rTrack, color: VARIO_COLORS[s.bin], weight: 5, interactive: false, lineCap: 'round', lineJoin: 'round' }).addTo(this.gTrack) };
  }

  /** Vorname aus dem Profil (für das Schild am Punkt). */
  who() { return String(this.liveCfg?.name || this.h.pilot?.()?.name || '').trim().split(/\s+/)[0].slice(0, 16); }
  /** Wo der Flug begann: erster Punkt ab dem Start. */
  startPos() {
    if (!this.takeoffAt) return (this.t0p = null);
    if (this.t0p?.at === this.takeoffAt) return this.t0p;
    const f = this.fx.find(x => x.t >= this.takeoffAt);
    return (this.t0p = f ? { at: this.takeoffAt, lat: f.lat, lon: f.lon } : null);
  }

  /* ---- Zahlen */
  set(k, v, cls) {
    const el = this.k[k]; if (!el) return;
    const b = el.querySelector('b') || el;
    if (b.textContent !== v) b.textContent = v;
    if (cls !== undefined && el.dataset.c !== cls) { el.dataset.c = cls; }
  }
  numbers(f) {
    this.set('alt', fmtAlt(f.alt));
    this.set('vz', f.vz == null ? '–' : fmtVz(f.vz), String(varioBin(f.vz)));
    this.set('gs', num(f.gs) ? String(Math.round(f.gs * 3.6)) : '–');
    const g = this.grid && f.alt != null ? elevAt(this.grid, f.lat, f.lon) : null;
    this.set('agl', g == null ? '–' : fmtAlt(Math.max(0, f.alt - g)));
    this.set('clock', clock(f.t));
    const s0 = this.startPos();
    const km = s0 ? distM(s0, f) / 1000 : 0;
    this.set('dist', dec(km, km >= 99.95 ? 0 : 1));
    this.row(f);
    // lange Werte (10 h, 128 km, −12,3 m/s): die Einheiten weichen, damit die Leiste auf jedes Handy passt
    const n = ['dur', 'dist', 'alt', 'gs', 'vz'].reduce((a, k) => a + this.k[k].querySelector('b').textContent.length, 0);
    this.k.alt.parentElement.classList.toggle('is-long', n >= 19);
  }
  row(f = this.fx.at(-1)) {
    const t0 = this.takeoffAt, t1 = this.landedAt || f?.t || Date.now();
    this.set('dur', t0 ? fmtDur(Math.max(0, t1 - t0)) : '0:00');
    if (this.mode === 'native' && this.batt != null) { this.k.batt.hidden = false; this.set('batt', `Akku ${Math.round(this.batt * 100)} %`); }
  }
  state(text, cls = '') {
    const el = this.k.state; if (!el) return;
    if (el.textContent !== text) el.textContent = text;
    el.className = 'gox-state' + (cls ? ' ' + cls : '');
  }

  /* ---- Karte mitführen und zoomen */
  frame(t) {
    if (this.closed) return;
    const dt = Math.min(0.1, (t - (this.lastT || t)) / 1000); this.lastT = t;
    if (this.anim) {
      const { a, b, t0, dur } = this.anim, u = Math.min(1, (t - t0) / dur);
      this.disp = { lat: a.lat + (b.lat - a.lat) * u, lon: a.lon + (b.lon - a.lon) * u, trk: lerpDeg(a.trk ?? b.trk ?? 0, b.trk ?? 0, u) };
      if (!this.map._animatingZoom) this.me.setLatLng([this.disp.lat, this.disp.lon]);
      if (u >= 1) this.anim = null;
    }
    if (this.disp) {
      const deg = Math.round(this.disp.trk ?? 0), c = this.me.getElement()?.firstChild;
      if (deg !== this.degShown) {
        this.degShown = deg;
        if (c) c.style.transform = `rotate(${deg}deg)`;
        this.$('.gox-c-t').setAttribute('transform', `rotate(${deg})`);
      }
    }
    if (!this.follow && t > this.followAt && this.followAt) this.recenter();
    this.followStep(t, dt);
    this.tgtLine();
    this.raf = requestAnimationFrame(x => this.frame(x));
  }
  followStep(t, dt) {
    const m = this.map;
    if (!this.follow || !this.disp || m._animatingZoom || m.dragging?._draggable?._moving) return;
    const size = m.getSize(), top = this.$('.gox-top').offsetHeight, bot = this.$('.gox-bot').offsetHeight;
    const cx = size.x / 2, cy = (top + size.y - bot) / 2, room = Math.max(80, size.y - top - bot);
    // beim Gleiten liegt der Schirm hinter der Mitte, damit man sieht, wohin es geht; beim Kreisen in der Mitte
    const look = this.circ || this.phase !== 'flying' ? 0 : Math.min(size.x, room) * 0.24, a = (this.disp.trk ?? 0) * Math.PI / 180;
    const k1 = 1 - Math.exp(-dt / 1.2);
    this.look.x += (-Math.sin(a) * look - this.look.x) * k1; this.look.y += (Math.cos(a) * look - this.look.y) * k1;
    const p = m.latLngToContainerPoint([this.disp.lat, this.disp.lon]), wx = cx + this.look.x, wy = cy + this.look.y;
    const k = 1 - Math.exp(-dt / 0.35);
    this.pan.x += (p.x - wx) * k; this.pan.y += (p.y - wy) * k;
    const ix = Math.trunc(this.pan.x), iy = Math.trunc(this.pan.y);
    if (ix || iy) {
      if (m._rawPanBy) { m._rawPanBy(window.L.point(ix, iy)); m.fire('move'); } else m.panBy([ix, iy], { animate: false });
      this.pan.x -= ix; this.pan.y -= iy; this.pan.moved += Math.abs(ix) + Math.abs(iy);
    }
    if (this.pan.moved && (t - this.pan.endAt > 500 || this.pan.moved > size.y / 4)) { m.fire('moveend'); this.pan.endAt = t; this.pan.moved = 0; }
  }
  recenter() { this.follow = true; this.followAt = 0; this.$('.gox-ctr').hidden = true; }
  /** Karte setzen, ohne dass es als Zoomen von Hand zählt. */
  view(ll, z) { this.autoZ = true; this.map.setView(ll, z, { animate: false }); this.autoZ = false; }
  zoomTo(z) {
    const m = this.map; z = Math.max(m.getMinZoom(), Math.min(m.getMaxZoom(), z));
    if (Math.abs(z - m.getZoom()) < 0.25) return;
    this.autoZ = true;
    const at = this.disp && this.follow ? m.latLngToContainerPoint([this.disp.lat, this.disp.lon]) : m.getSize().divideBy(2);
    m.setZoomAround(at, z, { animate: !reduced() });
  }
  autoZoom(f) {
    const c = this.fx.length > 20 && isCircling(this.fx.slice(-25));
    if (c) { this.circSince ??= f.t; this.glideSince = null; } else { this.glideSince ??= f.t; this.circSince = null; }
    if (!this.circ && c && f.t - this.circSince >= 6000) this.circ = true;
    if (this.circ && !c && f.t - this.glideSince >= 15000) this.circ = false;
    if (!this.follow || performance.now() < this.zoomHold) return;
    const flying = this.mode === 'web' ? f.gs >= 4 : this.phase === 'flying';
    this.zoomTo(!flying ? Z_GROUND : this.circ ? Z_CIRCLE : Z_GLIDE);
  }

  /* ---- Wind aus den Kreisen, Landeplätze mit Gleitzahl, Ziel */
  windCalc() {
    const t = this.fx.at(-1)?.t ?? 0, w = estimateWind(this.fx.filter(f => f.t >= t - 15 * 60000));
    if (w && w.speed != null) { this.wind = w; this.windAt = t; }
    else if (this.wind && t - this.windAt > 20 * 60000) this.wind = null;
    const g = this.$('.gox-c-w'), s = this.k.wind;
    if (this.wind && this.wind.dir != null) {
      g.style.display = '';   // zeigt wie überall in AFC mit dem Wind (gezeichnet nach Norden, gedreht auf die Windrichtung + 180°)
      g.setAttribute('transform', `rotate(${Math.round((this.wind.dir + 180) % 360)})`);
      s.textContent = `Wind ${this.wind.speed} km/h aus ${dir8(this.wind.dir)}`;
    } else { g.style.display = 'none'; s.textContent = this.wind ? 'Kaum Wind' : 'Wind nach zwei Kreisen'; }
  }
  landCalc(f) {
    const perf = this.h.perf?.() || { glide: 7, airspeed: 36 };
    const w = this.wind && this.wind.dir != null ? this.wind : null;
    this.lands = landingsGlide((this.h.landings?.() || []).filter(l => !/gesperrt/i.test(l.status || '')), f, perf, w, this.grid, 25);
    const L = window.L, seen = new Set();
    for (const l of this.lands.slice(0, 14)) {
      seen.add(l.id);
      const lab = l.need != null && num(l.need) && l.need < 99 ? dec(l.need) : '';
      let mk = this.landMk.get(l.id);
      if (!mk) {
        mk = L.marker([l.lat, l.lon], { keyboard: false, icon: L.divIcon({ className: 'gox-lp', html: `<i></i><span><em>${esc(l.name)}</em> <b></b></span>`, iconSize: null }) }).on('click', () => { this.setTarget(l.id); this.h.haptic?.('select'); }).addTo(this.gLand);
        this.landMk.set(l.id, mk);
      }
      const el = mk.getElement();
      if (el) {
        el.querySelector('b').textContent = lab;
        el.dataset.v = l.verdict || 'none';
        el.classList.toggle('is-tgt', this.target?.id === l.id);
      }
    }
    for (const [id, mk] of this.landMk) if (!seen.has(id)) { mk.remove(); this.landMk.delete(id); }
    if (this.target) this.target = this.lands.find(l => l.id === this.target.id) || this.target;
  }
  setTarget(id) {
    this.target = id ? this.lands.find(l => l.id === id) || null : null;
    for (const [lid, mk] of this.landMk) mk.getElement()?.classList.toggle('is-tgt', lid === id);
    if (!this.target && this.tgtL) { this.tgtL.remove(); this.tgtL = null; }
    this.routeBtn();
    this.tgtCard();
    this.tgtLine();
  }
  tgtLine() {
    const to = this.target || this.rtNext();
    if (!to || !this.disp || this.isLanded()) { if (this.tgtL) { this.tgtL.remove(); this.tgtL = null; } return; }
    const pts = [[this.disp.lat, this.disp.lon], [to.lat, to.lon]];
    if (!this.tgtL) this.tgtL = window.L.polyline(pts, { renderer: this.rLine, className: 'gox-tline', interactive: false, weight: 3 }).addTo(this.map);
    else this.tgtL.setLatLngs(pts);
  }
  /** Nach der Landung (bis zum nächsten Start) zeigt die Karte kein Ziel: am Boden gibt es keine Gleitzahl. */
  isLanded() { return this.phase === 'landed' || (this.mode !== 'native' && !!this.landedAt); }
  tgtCard() {
    if (!this.target && this.rt && !this.isLanded()) { this.routeCard(); return; }
    const el = this.$('.gox-tgt'), t = this.target;
    if (!t || this.isLanded()) { el.hidden = true; if (this.tgtL) { this.tgtL.remove(); this.tgtL = null; } return; }
    const sub = t.verdict == null ? 'ohne Höhe keine Gleitzahl' : t.blocked ? 'Gelände im Weg' : `Gleitzahl ${num(t.need) && t.need < 99 ? dec(t.need) : '–'} nötig, du schaffst ${t.can ? dec(t.can) : '–'}`;
    const arr = t.arrive == null ? '' : t.verdict === 'no' ? 'kommt nicht hin' : `Ankunft ${t.arrive >= 0 ? '+' : '−'}${Math.abs(t.arrive)} m`;
    const html = `<div class="gox-tgt-i" data-v="${t.verdict || 'none'}"><span class="gox-tgt-n"><b>${esc(t.name)}</b><small>${kmTxt(t.dist)} · ${dir8(t.brg)}</small></span><span class="gox-tgt-g"><b>${esc(arr || '–')}</b><small>${esc(sub)}</small></span><button type="button" class="gox-tgt-x" data-a="tgt" data-id="" aria-label="Ziel entfernen">✕</button></div>`;
    if (el.innerHTML !== html) el.innerHTML = html;
    el.hidden = false;
  }
  goalSheet() {
    const f = this.fx.at(-1);
    if (f) this.landCalc(f);
    const rows = this.lands.slice(0, 12).map(l => {
      const g = l.verdict == null ? '–' : l.blocked ? 'Gelände' : num(l.need) && l.need < 99 ? dec(l.need) : '–';
      const a = l.arrive == null || l.verdict === 'no' ? '' : `${l.arrive >= 0 ? '+' : '−'}${Math.abs(l.arrive)} m`;
      return `<li><button type="button" data-a="tgt" data-id="${esc(l.id)}" class="${this.target?.id === l.id ? 'is-on' : ''}"><span class="gox-l-n"><b>${esc(l.name)}</b><small>${kmTxt(l.dist)} · ${dir8(l.brg)}${l.alt != null ? ' · ' + l.alt + ' m' : ''}</small></span><span class="gox-l-g" data-v="${l.verdict || 'none'}"><b>${g}</b><small>${l.blocked ? 'im Weg' : a || (l.verdict ? 'nötig' : '')}</small></span></button></li>`;
    }).join('');
    const perf = this.h.perf?.() || {};
    this.sheet(`<div class="gox-sh-h"><h2>Route und Ziel</h2><button type="button" class="gox-sh-x" data-a="shx" aria-label="Schliessen">✕</button></div>
      ${this.routeBlock()}
      <h3 class="gox-sh-s">Landeplatz als Ziel</h3>
      ${rows ? `<ul class="gox-list">${rows}</ul>` : `<p class="gox-empty">${f ? 'Keine Landeplätze im Umkreis von 25 km bekannt.' : 'Noch keine Position.'}</p>`}
      ${this.target ? '<button type="button" class="gox-b gox-wide" data-a="tgt" data-id="">Kein Ziel</button>' : ''}
      <p class="gox-fine">Nötige Gleitzahl mit 50 m Reserve. Du schaffst etwa ${perf.glide ? dec(perf.glide) : '7'} mit deinem Schirm${this.wind?.dir != null ? ', mit dem Wind aus den Kreisen' : ' (Wind erst nach zwei Kreisen)'}. Gelände im Weg zählt als nicht erreichbar. Nur eine Hilfe: schau selbst.</p>`);
  }

  /* ---- Route (Flugaufgabe): Ringe, nächster Wendepunkt, Ankunft über Grund, Vergleich mit dem Zeitplan */
  today() { return new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Zurich' }); }
  hourNow(t = Date.now()) {
    const [h, m, s] = new Date(t).toLocaleTimeString('de-CH', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false, timeZone: 'Europe/Zurich' }).split(':').map(Number);
    return h + m / 60 + s / 3600;
  }
  routeLoad() {
    let raw = null, prog = null;
    try { raw = localStorage.getItem('afc.goTask'); prog = localStorage.getItem('afc.goTaskProg'); } catch { /* privat */ }
    this.rt = raw ? readActive(raw, prog, this.today()) : null;
    if (this.rt && this.mode === 'demo') this.rt.next = 1;   // der Demo-Flug fängt immer vorne an
    this.rtReached = {};
    this.routeBtn(); this.routeDraw();
  }
  /** Fortschritt merken (nicht im Demo-Flug): nach einem Neustart der App weiss AFC Go noch, welcher Wendepunkt kommt. */
  routeSave() {
    if (this.mode === 'demo') return;
    try {
      if (!this.rt) localStorage.removeItem('afc.goTaskProg');
      else localStorage.setItem('afc.goTaskProg', JSON.stringify({ at: this.rt.at, day: this.today(), next: this.rt.next }));
    } catch { /* privat */ }
  }
  /** Neue Route setzen (gezeichnet oder eingefügt) oder entfernen. Im Demo-Flug nur zum Üben, nichts wird gespeichert. */
  routeSet(task) {
    const t = task ? normTask(task) : null, at = new Date().toISOString();
    this.rt = t ? { task: t, plan: null, at, next: 1 } : null;
    if (this.mode !== 'demo') {
      try { if (t) localStorage.setItem('afc.goTask', JSON.stringify({ ...t, plan: null, at })); else { localStorage.removeItem('afc.goTask'); localStorage.removeItem('afc.goTaskProg'); } } catch { /* privat */ }
    }
    this.rtReached = {};
    this.routeSave(); this.routeDraw(); this.routeBtn(); this.tgtCard(); this.tgtLine();
  }
  rtDone() { return !!this.rt && this.rt.next >= this.rt.task.pts.length; }
  rtNext() { return this.rt && !this.rtDone() ? this.rt.task.pts[this.rt.next] : null; }
  routeBtn() { const b = this.$('[data-a="goal"]'); if (b) b.textContent = this.rt ? 'Route' : 'Ziel'; }
  /** Ringe und Schenkel zeichnen. preview: eine eben gezeichnete Skizze (noch nicht übernommen). */
  routeDraw(preview = null) {
    const L = window.L;
    this.gTask.clearLayers();
    const t = preview || this.rt?.task;
    if (!t) return;
    const next = preview ? -1 : this.rt.next, last = t.pts.length - 1, closed = isClosed(t);
    const d = optimizedDistance(t);
    L.polyline(d.touch.map(p => [p.lat, p.lon]), { renderer: this.rTask, className: 'gox-rleg-c', interactive: false, weight: 7 }).addTo(this.gTask);
    L.polyline(d.touch.map(p => [p.lat, p.lon]), { renderer: this.rTask, className: 'gox-rleg', interactive: false, weight: 3 }).addTo(this.gTask);
    t.pts.forEach((p, i) => {
      if (closed && i === last) return;   // Ziel = Start: ein Ring
      const st = closed && i === 0 ? (next === last ? ' is-next' : next > last ? ' is-done' : ' is-start')
        : i < next ? ' is-done' : i === next ? ' is-next' : i === 0 ? ' is-start' : '';
      L.circle([p.lat, p.lon], { radius: p.r, renderer: this.rTask, className: 'gox-ring' + st, interactive: false, weight: st === ' is-next' ? 4 : 2.5 }).addTo(this.gTask);
      L.marker([p.lat, p.lon], { pane: 'goTask', interactive: false, keyboard: false, icon: L.divIcon({ className: 'gox-rl' + st, html: `<b>${tpLabel(t, i)}</b>${p.name ? `<span>${esc(p.name)}</span>` : ''}`, iconSize: null }) }).addTo(this.gTask);
    });
  }
  /** Bei jedem Fix im Flug: Ring erreicht? Dann vibrieren, ansagen, nächsten Wendepunkt zeigen. */
  routeStep(f, silent = false) {
    if (!this.rt || this.drawing || this.rtDone()) return;
    const flying = this.mode === 'native' ? this.phase === 'flying' : !!this.takeoffAt && !this.landedAt;
    if (!flying) return;
    const p = taskProgress(this.rt.task, f, { next: this.rt.next });
    if (!p.reached.length) return;
    const h = this.hourNow(f.t);
    for (const i of p.reached) this.rtReached[i] = h;
    this.rt.next = p.next;
    this.routeSave(); this.routeDraw();
    if (silent) return;
    this.h.haptic?.('ok');
    const pc = planCompare(this.mode === 'demo' ? null : this.rt.plan, this.rt.next, this.rtReached, h);
    this.say(reachText(this.rt.task, p, f) + (pc?.last && pc.diffMin != null && p.reached.some(i => this.rt.plan?.legs?.[i - 1]?.eta != null) ? ` ${pc.last.replace('min', 'Minuten')}.` : ''));
    const el = this.$('.gox-tgt'); el.classList.remove('gox-hit'); void el.offsetWidth; el.classList.add('gox-hit');
  }
  routeCard() {
    const el = this.$('.gox-tgt'), rt = this.rt, t = rt.task, f = this.fx.at(-1);
    let html;
    if (this.rtDone()) {
      html = `<div class="gox-tgt-i" data-v="ok" data-a="goal"><span class="gox-tgt-n"><b>Route geschafft</b><small>${esc(taskSummary(t)?.text || '')}</small></span><span class="gox-tgt-g"><b>✓</b><small>alle Ringe</small></span></div>`;
    } else {
      const tgt = t.pts[rt.next], perf = this.h.perf?.() || { glide: 7, airspeed: 36 }, w = this.wind && this.wind.dir != null ? this.wind : null;
      const b = f ? bearing(f, tgt) : null;
      const ground = this.grid ? elevAt(this.grid, tgt.lat, tgt.lon) : null;
      const a = f ? ringArrival(f, tgt, { ground, can: glideCan(perf, w, b) }) : null;
      const rest = f ? taskProgress(t, f, { next: rt.next }).restM : optimizedDistance(t).m;
      const pc = this.mode === 'demo' ? null : planCompare(rt.plan, rt.next, this.rtReached, this.hourNow(f?.t));
      const arr = !a || a.arrive == null ? '–' : `${a.arrive >= 0 ? '+' : '−'}${Math.abs(a.arrive)} m`;
      const sub = !a ? 'noch keine Position' : a.verdict == null ? 'ohne Höhe keine Ankunft' : a.verdict === 'no' ? 'nur mit Steigen' : 'über Grund am Ring';
      html = `<div class="gox-tgt-i gox-rc" data-v="${a?.verdict || 'none'}" data-a="goal"><span class="gox-tgt-n"><b><i class="gox-rn">${tpLabel(t, rt.next)}</i>${esc(tpName(t, rt.next))}</b><small>${a ? `${kmTxt(a.m)} · ${dir8(b)} · ` : ''}noch ${kmTxt(rest)}${pc?.next ? ' · ' + pc.next : ''}</small>${pc?.last ? `<small class="gox-pl" data-d="${pc.diffMin < -2 ? 'vor' : pc.diffMin > 2 ? 'nach' : 'im'}">${esc(pc.last)}</small>` : ''}</span><span class="gox-tgt-g"><b>${arr}</b><small>${sub}</small></span></div>`;
    }
    if (el.innerHTML !== html) el.innerHTML = html;
    el.hidden = false;
    this.tgtLine();
  }
  /** Oberer Teil des Blatts «Route und Ziel». */
  routeBlock() {
    const rt = this.rt, demo = this.mode === 'demo' ? '<p class="gox-fine">Im Demo-Flug zum Üben: die Route wird nicht gespeichert.</p>' : '';
    if (!rt) {
      return `<p class="gox-rt-p">Zieh die Route mit dem Finger auf die Karte. AFC Go macht daraus Wendepunkte und rastet bei Start- und Landeplätzen ein. Im Flug zeigt die Karte die Ringe, den nächsten Wendepunkt und wie hoch du dort ankommst.</p>
        <div class="gox-rt-b"><button type="button" class="gox-b gox-wide gox-pri" data-a="rdraw">Route zeichnen</button><button type="button" class="gox-b gox-wide" data-a="rpaste">XCTrack-Code einfügen</button></div>
        <p class="gox-fine">Mit Zeitplan und Höhenprofil planst du auf der Karte: Route › «In AFC Go fliegen».</p>${demo}`;
    }
    const t = rt.task, s = taskSummary(t), last = t.pts.length - 1;
    const pc = this.mode === 'demo' ? null : planCompare(rt.plan, rt.next, this.rtReached, this.hourNow());
    const rows = t.pts.map((p, i) => {
      if (i === 0) return '';
      const st = i < rt.next ? 'is-done' : i === rt.next ? 'is-next' : '';
      const eta = rt.plan?.legs?.[i - 1]?.eta;
      const tm = num(eta) ? `${String(Math.floor(eta)).padStart(2, '0')}:${String(Math.round((eta % 1) * 60) % 60).padStart(2, '0')}` : '';
      return `<li class="${st}"><i class="gox-rn">${i < rt.next ? '✓' : tpLabel(t, i)}</i><span>${esc(tpName(t, i))}</span><small>${tm ? 'Plan ' + tm + ' · ' : ''}Ring ${p.r >= 1000 ? dec(p.r / 1000) + ' km' : p.r + ' m'}</small></li>`;
    }).join('');
    const sub = s.text.startsWith(t.name + ' · ') ? s.text.slice(t.name.length + 3) : s.text;
    return `<div class="gox-rt"><div class="gox-rt-s"><b>${esc(t.name)}</b><small>${esc(sub)}${rt.plan ? ' · mit Zeitplan' : ''}</small>${s.why ? `<small>${esc(s.why)}</small>` : ''}${pc?.last ? `<small class="gox-pl" data-d="${pc.diffMin < -2 ? 'vor' : pc.diffMin > 2 ? 'nach' : 'im'}">${esc(pc.last)}</small>` : ''}</div>
      <ol class="gox-rt-l">${rows}</ol>
      <div class="gox-rt-b gox-rt-b2">${rt.next > 1 ? '<button type="button" class="gox-b" data-a="rnext" data-d="-1">Zurück</button>' : ''}${rt.next <= last ? '<button type="button" class="gox-b" data-a="rnext" data-d="1">Wendepunkt überspringen</button>' : ''}</div>
      <div class="gox-rt-b gox-rt-b2"><button type="button" class="gox-b" data-a="rdraw">Neu zeichnen</button><button type="button" class="gox-b" data-a="rdel">Route entfernen</button></div>
      ${this.target ? '<p class="gox-fine">Ein Landeplatz ist als Ziel gewählt. «Kein Ziel» unten zeigt wieder die Route.</p>' : ''}${demo}</div>`;
  }
  routeSkip(d) {
    if (!this.rt) return;
    this.rt.next = Math.min(Math.max(1, this.rt.next + d), this.rt.task.pts.length);
    this.routeSave(); this.routeDraw(); this.tgtCard(); this.goalSheet();
  }

  /* ---- Route mit dem Finger zeichnen */
  drawStart(again = false) {
    this.sheet(null);
    if (this.drawing) this.drawClear(); else this.drawing = { follow: this.follow };
    this.drawing.line = []; this.drawing.task = null;
    this.follow = false; this.$('.gox-ctr').hidden = false;
    this.map.dragging.disable();
    this.root.classList.add('gox-drawing');
    if (!again && this.map.getZoom() > 11.5) { this.zoomHold = performance.now() + 120000; this.zoomTo(11); }
    if (this.rt) this.gTask.clearLayers();
    const el = this.$('.gox-draw');
    el.hidden = false;
    this.drawUi('Zieh die Route mit dem Finger: vom Start über die Wendepunkte zum Ziel. Für ein Dreieck endest du wieder beim Start.', '<button type="button" class="gox-b" data-a="rcancel">Abbrechen</button>');
    if (!this.drawBound) {
      this.drawBound = true;
      const pt = e => { const r = this.map.getContainer().getBoundingClientRect(); return window.L.point(e.clientX - r.left, e.clientY - r.top); };
      el.addEventListener('pointerdown', e => {
        if (!this.drawing || e.target.closest('button') || !e.isPrimary) return;
        e.preventDefault(); el.setPointerCapture?.(e.pointerId);
        this.drawClear(); this.drawing.task = null; this.gTask.clearLayers();
        const p = pt(e); this.drawing.down = true; this.drawing.px = p;
        const ll = this.map.containerPointToLatLng(p);
        this.drawing.line = [[ll.lat, ll.lng]];
        this.drawing.pl = window.L.polyline([ll], { renderer: this.rLine, className: 'gox-sketch', interactive: false, weight: 5 }).addTo(this.map);
        this.drawUi('Weiterziehen … Loslassen, wenn die Route fertig ist.', '<button type="button" class="gox-b" data-a="rcancel">Abbrechen</button>');
      });
      el.addEventListener('pointermove', e => {
        const d = this.drawing; if (!d?.down) return;
        const p = pt(e); if (p.distanceTo(d.px) < 5) return;
        d.px = p; const ll = this.map.containerPointToLatLng(p);
        d.line.push([ll.lat, ll.lng]); d.pl.addLatLng(ll);
      });
      const up = () => { const d = this.drawing; if (!d?.down) return; d.down = false; this.drawDone(); };
      el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
    }
  }
  drawUi(hint, buttons) { this.$('.gox-draw-h').innerHTML = hint; this.$('.gox-draw-b').innerHTML = buttons; }
  drawClear() { if (this.drawing?.pl) { this.drawing.pl.remove(); this.drawing.pl = null; } }
  drawDone() {
    const d = this.drawing;
    const task = sketchToTask(d.line, snapPlaces(this.h.sites?.() || [], this.h.landings?.() || []));
    if (!task) {
      this.drawClear();
      this.drawUi('Zu kurz. Zieh eine längere Linie (mindestens 500 m), oder zoome mit − weiter weg.', '<button type="button" class="gox-b" data-a="rcancel">Abbrechen</button>');
      return;
    }
    d.task = task;
    d.pl?.getElement?.()?.classList.add('is-faint');
    this.routeDraw(task);
    const s = taskSummary(task);
    this.h.haptic?.('select');
    this.drawUi(`<b>${esc(s.text)}</b>${s.why ? `<small>${esc(s.why)}</small>` : ''}<small>${esc(task.pts.map((p, i) => tpName(task, i)).filter((n, i, a) => !(isClosed(task) && i === a.length - 1)).join(' → '))}</small>`,
      '<button type="button" class="gox-b gox-pri" data-a="rok">Übernehmen</button><button type="button" class="gox-b" data-a="ragain">Nochmals</button><button type="button" class="gox-b" data-a="rcancel">Abbrechen</button>');
  }
  drawOk() {
    const t = this.drawing?.task;
    this.drawEnd(t);
    if (t) this.h.haptic?.('ok');
  }
  drawEnd(task = null) {
    const d = this.drawing; if (!d) return;
    this.drawClear();
    this.drawing = null;
    this.$('.gox-draw').hidden = true;
    this.root.classList.remove('gox-drawing');
    this.map.dragging.enable();
    if (task) this.routeSet(task); else this.routeDraw();
    if (d.follow) this.recenter();
  }

  /* ---- Route als XCTrack-Code (QR vom Briefing) oder AFC-Link einfügen */
  pasteSheet(err = '') {
    this.sheet(`<div class="gox-sh-h"><h2>Route einfügen</h2><button type="button" class="gox-sh-x" data-a="goal" aria-label="Zurück">✕</button></div>
      <p class="gox-rt-p">Füge den XCTrack-Code einer Aufgabe ein (er beginnt mit «XCTSK:», z.B. aus dem QR-Code vom Briefing) oder einen AFC-Routenlink.</p>
      <textarea class="gox-paste" rows="3" autocomplete="off" autocapitalize="off" spellcheck="false" aria-label="XCTrack-Code oder Link"></textarea>
      ${err ? `<p class="gox-err" role="alert">${esc(err)}</p>` : ''}
      <div class="gox-rt-b">${navigator.clipboard?.readText ? '<button type="button" class="gox-b gox-wide" data-a="rclip">Aus der Zwischenablage</button>' : ''}<button type="button" class="gox-b gox-wide gox-pri" data-a="rpasteok">Übernehmen</button></div>`);
  }
  async pasteClip() {
    try { const t = await navigator.clipboard.readText(); const ta = this.$('.gox-paste'); if (ta) ta.value = t; this.pasteUse(t); }
    catch { this.pasteSheet('Kein Zugriff auf die Zwischenablage. Füge den Text von Hand ins Feld ein.'); }
  }
  pasteUse(text) {
    const t = parseTaskText(text);
    if (!t) { const v = text; this.pasteSheet(String(v || '').trim() ? 'Das ist kein XCTrack-Code und kein AFC-Routenlink.' : 'Das Feld ist leer.'); const ta = this.$('.gox-paste'); if (ta) ta.value = v || ''; return; }
    this.routeSet(t);
    this.sheet(null);
    this.h.haptic?.('ok');
    try { this.zoomHold = performance.now() + 30000; this.map.fitBounds(t.pts.map(p => [p.lat, p.lon]), { padding: [60, 60], maxZoom: 13 }); } catch { /* Karte nicht bereit */ }
  }

  /* ---- Lufträume, Kabel, Warnungen */
  drawAir(f) {
    if (!this.air || (this.airAt && distM(this.airAt, f) < 8000)) return;
    this.airAt = { lat: f.lat, lon: f.lon };
    const L = window.L, padLa = 0.2, padLo = 0.3;
    this.gAir.clearLayers();
    for (const a of this.air) {
      const b = a.b, col = AIR_COL[a.k];
      if (!col || !b || b[2] < f.lat - padLa || b[0] > f.lat + padLa || b[3] < f.lon - padLo || b[1] > f.lon + padLo) continue;
      if (a.lo?.ref === 'MSL' && a.lo.m >= 3500) continue;   // hoch oben (CTA, obere TMA): nur als Warnung
      const ground = a.lo?.ref === 'AGL' && a.lo.m === 0;
      L.polygon(a.p, { renderer: this.rAir, interactive: false, color: col, weight: ground ? 2 : 1.5, opacity: 0.85, fillColor: col, fillOpacity: ground ? 0.1 : 0.03, dashArray: a.k === 'block' ? null : '6 5' }).addTo(this.gAir);
    }
  }
  async obstLoad(f) {
    const b = this.obstBox, m = 0.03;
    if (this.obstBusy || (b && f.lat > b[0] + m && f.lat < b[2] - m && f.lon > b[1] + m && f.lon < b[3] - m)) return;
    this.obstBusy = true;
    const box = [f.lat - 0.12, f.lon - 0.18, f.lat + 0.12, f.lon + 0.18].map(v => Math.round(v * 100) / 100);
    try {
      const r = await offFetch('/api/obstacles?b=' + box.map(v => v.toFixed(2)).join(','), '/api/obstacles', { keep: false });   // gespeichert wird nur das ganze Gebiet
      if (r.status === 200 && !this.closed) {
        const j = await r.json();
        this.obst = (j.items || []).filter(it => it.k !== 'pt' && Array.isArray(it.g));
        this.obstBox = box; this.obstMeta = { at: j.at, dataAt: j.dataAt, daily: true };
        const L = window.L;
        this.gObst.clearLayers();
        for (const it of this.obst) {
          L.polyline(it.g, { renderer: this.rObst, interactive: false, color: '#ffffff', weight: it.k === 'rope' ? 6 : 5, opacity: 0.85 }).addTo(this.gObst);
          L.polyline(it.g, { renderer: this.rObst, interactive: false, color: it.k === 'rope' ? '#7b1fa2' : '#d50000', weight: it.k === 'rope' ? 3.5 : 2.5, dashArray: it.k === 'rope' ? null : '9 5' }).addTo(this.gObst);
        }
      }
    } catch { /* kein Fehler im Flug, nächster Versuch beim nächsten Fix ausserhalb; warn() zeigt, dass Kabel fehlen */ }
    this.obstDone = true;
    this.obstBusy = false;
  }
  async loadStorms() {
    this.stormsTry = Date.now();
    try {
      const r = await fetch('/api/gewitter', { cache: 'no-store' });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const j = await r.json();
      this.storms = j.storms || []; this.stormsAt = Math.min(Date.now(), j.time || j.liTime || Date.now()); this.stormsFail = false;
      this.drawStorms();
    } catch { this.stormsFail = true; }
  }
  /** Gewitter auf der Karte: rote Fläche um die Zelle und ein Pfeil, wohin sie in 15 Minuten zieht. */
  drawStorms() {
    const L = window.L; if (!L || !this.gGw) return;
    this.gGw.clearLayers();
    for (const g of this.storms || []) {
      if (g.kind !== 'gewitter' || !num(g.lat)) continue;
      L.circle([g.lat, g.lon], { radius: ((g.r || 2) + 1) * 1000, color: '#c62828', weight: 2, fillColor: '#c62828', fillOpacity: 0.18, interactive: false }).addTo(this.gGw);
      if (g.speed > 0 && num(g.toward)) {
        // Zugweg der nächsten 15 Minuten als durchgezogener dunkelroter Pfeil (gestrichelt sah er aus wie ein Kabel)
        const kx = 111.2 * Math.cos(g.lat / 57.2958), at = (km, deg) => { const a = deg / 57.2958; return [km / 111.2 * Math.cos(a), km / kx * Math.sin(a)]; };
        const [dn, de] = at(g.speed / 4, g.toward), to = [g.lat + dn, g.lon + de], head = d => { const [hn, he] = at(Math.min(1.5, g.speed / 16), g.toward + 180 + d); return [to[0] + hn, to[1] + he]; };
        L.polyline([[g.lat, g.lon], to], { color: '#7f0000', weight: 4, opacity: 0.9, interactive: false }).addTo(this.gGw);
        L.polyline([head(-28), to, head(28)], { color: '#7f0000', weight: 4, opacity: 0.9, lineJoin: 'round', interactive: false }).addTo(this.gGw);
      }
    }
  }
  say(text) {
    try {
      const ss = window.speechSynthesis; if (!ss || !text) return;
      const u = new SpeechSynthesisUtterance(text); u.lang = 'de-CH'; u.rate = 1;
      ss.cancel(); ss.speak(u);
    } catch { /* ohne Sprachausgabe bleibt die Warnung auf dem Bildschirm und das Vibrieren */ }
  }
  warn(f) {
    const out = [], flying = this.mode === 'native' ? this.phase === 'flying' : this.takeoffAt && !this.landedAt;
    if (this.obst && flying && f.gs >= 3) {
      const c = cablesAhead(this.obst, f, f.trk, f.gs, { ground: this.grid ? (lat, lon) => elevAt(this.grid, lat, lon) : null })[0];
      if (c) out.push({ lvl: 'red', key: 'c' + c.id, t: `${c.name === 'Kabel' ? 'Kabel' : cap(c.name)} in ${mTxt(c.distM)}`, s: c.h != null ? `${c.h} m über Grund · nach draussen schauen` : 'nach draussen schauen' });
    }
    if (this.air) {
      const g = this.grid ? elevAt(this.grid, f.lat, f.lon) ?? 0 : 0, a = airspaceState(this.air, f, g, 1500);
      for (const x of a.inside) {
        const nm = esc(x.name) + (x.cls ? ` (${esc(x.cls)})` : '');
        if (x.kind === 'block') out.push({ lvl: 'red', key: 'a' + x.name, t: `Im Luftraum ${nm}`, s: [x.toCeil != null && x.ceil < 9000 ? `Obergrenze ↑ ${x.toCeil} m` : '', x.edgeM != null ? `Rand → ${mTxt(x.edgeM)}` : ''].filter(Boolean).join(' · ') });
        else if (x.kind === 'warn') out.push({ lvl: 'orange', key: 'a' + x.name, t: `Gefahrengebiet ${nm}`, s: 'Aktivzeiten im DABS prüfen' });
        else if (x.kind === 'wild') out.push({ lvl: 'green', key: 'a' + x.name, t: `Wildschutz ${nm}`, s: 'nicht tief überfliegen' });
      }
      const below = a.below.find(x => x.kind === 'block' && x.toFloor <= 200);
      if (below) out.push({ lvl: 'orange', key: 'b' + below.name, t: `Luftraum ${esc(below.name)} über dir`, s: `noch ${below.toFloor} m bis zur Untergrenze` });
      const near = a.near.find(x => x.kind === 'block' && x.distM <= 1000);
      if (near && !a.inside.some(x => x.kind === 'block')) out.push({ lvl: 'orange', key: 'n' + near.name, t: `Luftraum ${esc(near.name)} in ${mTxt(near.distM)}`, s: near.floor > 0 ? `ab ${near.floor} m ü. M.` : 'ab Boden' });
    }
    // Fehlende oder alte Daten heissen nicht «frei»: ruhiger Hinweis, solange nichts Dringenderes da ist
    const b = this.obstBox, obstDa = b && f.lat >= b[0] && f.lat <= b[2] && f.lon >= b[1] && f.lon <= b[3];
    const zu = [this.airDone && ['Lufträume', luftZustand(this.air ? AIR_META : {}).state], this.obstDone && ['Kabel', luftZustand(obstDa ? this.obstMeta : {}).state]].filter(x => x && x[1] !== 'ok');
    for (const st of ['fehlt', 'veraltet']) {
      const n = zu.filter(x => x[1] === st).map(x => x[0]);
      if (n.length) out.push({ lvl: 'info', key: 'd' + st, t: `${n.join(' und ')}: Daten ${st === 'fehlt' ? 'fehlen' : 'veraltet'}`, s: 'nicht als frei verstehen' });
    }
    // Gewitter in der Nähe (Radar MeteoSchweiz + Blitze vom Meteosat-Satelliten), alle 2 Minuten neu, mit Abstand, Richtung und Zug
    const tw = Date.now();
    if (tw - this.stormsTry > 120000 && navigator.onLine !== false) this.loadStorms();
    const sn = this.storms && tw - this.stormsAt < 20 * 60000 ? stormNear(this.storms, f.lat, f.lon) : null, sl = stormLevelNow(sn);
    if (sl) {
      out.push({ lvl: sl === 'danger' ? 'red' : 'orange', key: 'gw', t: esc(stormText(sn)), s: sn.approaching || sn.km <= 10 ? 'Landung jetzt planen' : 'Entwicklung beobachten' });
      // laut sagen (auch mit dem iPhone in der Tasche): beim ersten Mal und dann höchstens alle 5 Minuten, solange es gefährlich ist
      if (sl === 'danger' && tw - this.stormSaid > 5 * 60000) { this.stormSaid = tw; this.say(stormText(sn)); }
    } else if (this.stormsTry && (this.stormsFail || (this.storms && tw - this.stormsAt >= 20 * 60000)) && [4, 5, 6, 7, 8, 9].includes(new Date().getMonth() + 1)) {
      // Sommer: fehlende oder alte Gewitterdaten heissen nicht «kein Gewitter»
      out.push({ lvl: 'info', key: 'gwx', t: this.storms ? 'Gewitterdaten veraltet' : 'Gewitterdaten fehlen', s: 'Himmel selber beobachten' });
    }
    if (this.batt != null && this.batt < 0.15) out.push({ lvl: 'orange', key: 'batt', t: `Akku ${Math.round(this.batt * 100)} %`, s: 'Aufnahme läuft weiter, dunkler Bildschirm spart Strom' });
    const rank = { red: 0, orange: 1, green: 2, info: 3 };
    out.sort((x, y) => rank[x.lvl] - rank[y.lvl]);
    const show = out.slice(0, 2), key = show.map(x => x.key + x.t + x.s).join('|');
    const tnow = performance.now();
    for (const x of show) {
      if (x.lvl === 'red' && !(tnow - (this.warned.get(x.key) ?? -1e9) < 60000)) this.h.haptic?.('warn');
      this.warned.set(x.key, tnow);
    }
    if (key === this.warnKey) return;
    this.warnKey = key;
    // Warnungen am Platz nachführen: nur eine neue Warnung gleitet herein, Zahlen ändern sich ruhig (kein Flackern jede Sekunde)
    const box = this.$('.gox-warns'), old = new Map([...box.children].map(el => [el.dataset.key, el]));
    show.forEach((x, i) => {
      let el = old.get(x.key);
      if (el) old.delete(x.key);
      else { el = document.createElement('div'); el.className = 'gox-w'; el.dataset.key = x.key; el.innerHTML = '<b></b><small></small>'; }
      if (el.dataset.l !== x.lvl) el.dataset.l = x.lvl;
      const b = el.firstChild, sm = el.lastChild;
      if (b.innerHTML !== x.t) b.innerHTML = x.t;
      if (sm.innerHTML !== (x.s || '')) sm.innerHTML = x.s || '';
      sm.hidden = !x.s;
      if (box.children[i] !== el) box.insertBefore(el, box.children[i] || null);
    });
    for (const el of old.values()) el.remove();
  }

  /* ---- Stationen und Live-Piloten */
  drawStations() {
    const st = this.h.plan?.()?.stations || [], L = window.L;
    this.gSt.clearLayers();
    for (const x of st) {
      if (!num(x.lat) || !num(x.lon) || !num(x.wind)) continue;
      const w = Math.round(x.wind), g = num(x.gust) ? Math.round(x.gust) : null;
      const arrow = num(x.dir) ? `<svg viewBox="-10 -10 20 20" style="transform:rotate(${Math.round((x.dir + 180) % 360)}deg)"><path d="M0 -8 L6 6 L0 3 L-6 6 Z"/></svg>` : '';
      L.marker([x.lat, x.lon], { interactive: false, keyboard: false, icon: L.divIcon({ className: 'gox-st', html: `${arrow}<span>${w}${g != null ? '|' + g : ''}</span>`, iconSize: null }) }).addTo(this.gSt);
    }
  }
  async live() {
    if (this.mode === 'demo' || document.visibilityState !== 'visible') return;
    const f = this.fx.at(-1);
    if (!f) return;
    let j;
    try { const r = await fetch('/api/live'); if (!r.ok) return; j = await r.json(); } catch { return; }
    if (this.closed || !j?.ok) return;
    const L = window.L;
    this.gLive.clearLayers();
    for (const p of j.pilots || []) {
      if (!num(p.lat) || p.age > 180 || distM(f, p) > 30000) continue;
      L.marker([p.lat, p.lon], { interactive: false, keyboard: false, icon: L.divIcon({ className: 'gox-pl', html: `<svg viewBox="-10 -10 20 20" style="transform:rotate(${Math.round(p.track || 0)}deg)"><path d="M0 -8 L6 7 L0 3 L-6 7 Z"/></svg><span>${fmtAlt(p.alt)}${num(p.climb) && Math.abs(p.climb) >= 0.3 ? ' · ' + fmtVz(p.climb) : ''}</span>`, iconSize: null }) }).addTo(this.gLive);
    }
    for (const s of j.spots || []) {
      if (!num(s.lat) || s.min > 20 || distM(f, s) > 30000) continue;
      L.marker([s.lat, s.lon], { interactive: false, keyboard: false, icon: L.divIcon({ className: 'gox-sp', html: `<i></i><span>${fmtVz(s.climb)}</span>`, iconSize: null }) }).addTo(this.gLive);
    }
  }

  /* ---- Notfall: Knopf, «Alles ok?», Meldung (lib/notfall.js; in der iPhone-App prüft und meldet die App selbst) */
  emCheck(f) {
    if (!this.em || this.sumShown && this.mode !== 'demo') return;
    for (const e of this.em.update({ ...f, g: null, flying: !!this.takeoffAt && !this.landedAt })) this.emEvent(e);
  }
  emEvent(e) {
    if (!e || this.closed) return;
    if (e.kind === 'ask') { this.emState = { state: 'ask', reason: e.reason, until: Date.now() + (e.deadline - e.at), total: e.deadline - e.at }; this.askOpen(); }
    else if (e.kind === 'send') { if (this.emState?.state === 'sent') return; this.emState = { state: 'sent', reason: e.reason, pos: e.pos, at: Date.now() }; this.askClose(); this.sosSend(); }
    else if (e.kind === 'clear') { this.emState = null; this.askClose(); }
  }
  /** Zustand aus der iPhone-App: { state: 'watch'|'ask'|'sent', reason, deadline (ms), pos, delivered } */
  emShow(e) {
    if (!e || this.closed) return;
    if (e.state === 'ask') { const was = this.emState?.state === 'ask'; this.emState = { state: 'ask', reason: e.reason, until: e.deadline, total: e.total || (e.reason === 'still' ? 180000 : 90000) }; if (!was) this.askOpen(); }
    else if (e.state === 'sent') { const was = this.emState?.state === 'sent'; this.emState = { state: 'sent', reason: e.reason, pos: e.pos, at: e.at || Date.now(), delivered: !!e.delivered, text: e.text || null }; this.askClose(); if (!was || !this.$('.gox-sent')) this.sentSheet(); else this.sentStatus(); }
    else { const had = this.emState; this.emState = null; this.askClose(); if (had && this.$('.gox-sent')) this.sheet(null); }
  }
  askOpen() {
    const el = this.$('.gox-ask'), st = this.emState, demo = this.mode === 'demo';
    if (!el || !st) return;
    if (this.demo) this.demo.paused = true;
    el.innerHTML = `<div class="gox-ask-in">
      <div class="gox-ask-ring" aria-hidden="true"><svg viewBox="0 0 100 100"><circle class="gox-ask-bg" cx="50" cy="50" r="44"/><circle class="gox-ask-fg" cx="50" cy="50" r="44" pathLength="100"/></svg><b></b></div>
      <h2 id="goxAskT">Alles ok?</h2>
      <p>${esc(REASON_TEXT[st.reason] || 'Ungewöhnlicher Stillstand')}. Antwortest du nicht, meldet AFC Go einen Notfall mit deiner Position${this.contacts().length ? ' an ' + esc(this.contacts().map(c => c.name || c.phone).join(' und ')) : ''}.${demo ? ' <b>Übung im Demo-Flug: es geht nichts raus.</b>' : ''}</p>
      <button type="button" class="gox-b gox-wide gox-emok" data-a="emok">Mir geht es gut</button>
      <button type="button" class="gox-b gox-wide gox-emhelp" data-a="emhelp">Hilfe holen</button>
    </div>`;
    el.hidden = false;
    this.root.classList.add('gox-asking');
    this.h.haptic?.('warn');
    this.say('Alles in Ordnung? Tippe auf: Mir geht es gut.'); this.askSaid = Date.now();
    clearInterval(this.askT);
    this.askT = setInterval(() => this.askTick(), 250);
    this.askTick();
    el.querySelector('[data-a="emok"]')?.focus();
  }
  askTick() {
    const st = this.emState, el = this.$('.gox-ask');
    if (!st || st.state !== 'ask' || !el || el.hidden) { clearInterval(this.askT); return; }
    const left = Math.max(0, st.until - Date.now()), sec = Math.ceil(left / 1000);
    const b = el.querySelector('.gox-ask-ring b'), fg = el.querySelector('.gox-ask-fg');
    if (b && b.textContent !== String(sec)) { b.textContent = sec; if (sec <= 10 || sec % 15 === 0) this.h.haptic?.('warn'); }
    if (fg) fg.style.strokeDashoffset = String(100 - Math.round(left / st.total * 1000) / 10);
    if (Date.now() - (this.askSaid || 0) > 20000) { this.askSaid = Date.now(); this.say('Alles in Ordnung?'); }
    if (left <= 0 && !this.P) this.emFire();   // in der App läuft die Uhr dort (auch mit dunklem Bildschirm)
  }
  askClose() {
    clearInterval(this.askT);
    const el = this.$('.gox-ask'); if (el) { el.hidden = true; el.innerHTML = ''; }
    this.root.classList.remove('gox-asking');
    if (this.demo?.paused) { this.demo.paused = false; if (!this.sumShown) this.demoTick(); }
  }
  emFire() { if (this.em) for (const e of this.em.answer(false, Date.now())) this.emEvent(e); }
  async emOk() {
    const was = this.emState?.state;
    this.emState = null; this.askClose();
    if (this.P) { try { await this.P.emergencyAnswer({ ok: true }); } catch { /* ältere App */ } }
    else if (this.em) this.em.answer(true, Date.now());
    if (was === 'sent' && !this.P && this.liveCfg && this.mode !== 'demo') { try { await this.livePost('/api/go/live/ok', {}); } catch { /* ohne Netz: die Kontakte sehen die Meldung, bis du anrufst */ } }
    if (this.$('.gox-sent')) this.sheet(null);
    this.h.toast?.(was === 'sent' ? 'Entwarnung gesendet. Ruf deine Kontakte trotzdem kurz an.' : 'Gut. AFC Go meldet nichts.');
  }
  emHelp() {
    if (this.P) { this.P.emergencyAnswer({ ok: false }).then(e => this.emShow(e)).catch(() => this.h.toast?.('Melden hat nicht geklappt. Ruf die Rega an: 1414.')); return; }
    this.emFire();
  }
  /** Notfallknopf (lange drücken im Notfall-Blatt): sofort melden */
  sosNow() {
    this.h.haptic?.('ok');
    if (this.P) { this.P.sos?.().then(e => this.emShow(e)).catch(() => this.h.toast?.('Melden hat nicht geklappt. Ruf die Rega an: 1414.')); return; }
    const e = this.em.sos(Date.now(), this.posNow());
    this.emEvent(e);
  }
  posNow() { const f = this.fx.at(-1); return f ? { lat: f.lat, lon: f.lon, alt: f.alt } : null; }
  contacts() { return (this.liveCfg?.contacts || this.h.contacts?.() || []).filter(c => c?.phone); }
  smsUrl(text) {
    const nums = this.contacts().map(c => c.phone.replace(/[^\d+]/g, '')), body = encodeURIComponent(text);
    if (!nums.length) return null;
    return /iPhone|iPad|Macintosh/.test(navigator.userAgent) ? `sms:/open?addresses=${nums.join(',')}&body=${body}` : `sms:${nums.join(',')}?body=${body}`;
  }
  /** Meldung an den Server (Live-Seite, Mitteilung an Kontakte mit AFC). Ohne Netz: nochmals alle 30 s. */
  async sosSend() {
    const st = this.emState;
    if (!st || st.state !== 'sent') return;
    if (this.mode === 'demo') { st.delivered = false; st.demo = true; this.sentSheet(); return; }
    this.sentSheet();
    if (!this.liveCfg) { try { this.liveCfg = await this.h.liveStart?.({ keep: true }); } catch { this.liveCfg = null; } }
    if (!this.liveCfg) { st.delivered = false; st.why = this.h.canSave?.() ? 'net' : 'login'; this.sentStatus(); this.sosRetry(); return; }
    try {
      const p = st.pos || this.posNow() || {};
      const j = await this.livePost('/api/go/live/sos', { reason: st.reason, lat: p.lat, lon: p.lon, alt: p.alt, t: st.at });
      st.delivered = true; st.text = j.text; st.link = j.link; st.notified = j.notified; st.sms = j.sms || 0; st.smsTo = j.smsTo || [];
    } catch { st.delivered = false; st.why = 'net'; this.sosRetry(); }
    this.sentStatus();
  }
  sosRetry() { clearTimeout(this.sosT); this.sosT = setTimeout(() => { if (this.emState?.state === 'sent' && !this.emState.delivered && !this.closed) this.sosSend(); }, 30000); }
  coordHtml(p) {
    const c = p ? lv95(p.lat, p.lon) : null;
    return c ? `<div class="gox-coord"><small>Koordinaten für die Rega (LV95)</small><b>${fmtLv95(c)}</b><small>${esc(fmtWgs(p.lat, p.lon))}${num(p.alt) ? ` · ${Math.round(p.alt)} m ü. M.` : ''}</small></div>`
      : '<p class="gox-empty">Noch keine Position. Sag der Rega, wo du gestartet bist und wohin du geflogen bist.</p>';
  }
  sosSheet() {
    const p = this.posNow(), cs = this.contacts(), f = this.fx.at(-1);
    this.sheet(`<div class="gox-sh-h"><h2>Notfall</h2><button type="button" class="gox-sh-x" data-a="shx" aria-label="Schliessen">✕</button></div>
      ${this.coordHtml(p)}${f ? `<p class="gox-fine" style="margin-top:2px">Stand ${clock(f.t)}</p>` : ''}
      <div class="gox-sos-b">
        <a class="gox-b gox-wide gox-call" href="tel:1414">Rega 1414 anrufen</a>
        <a class="gox-b gox-wide" href="tel:112">112 anrufen</a>
        <button type="button" class="gox-b gox-wide gox-hold" data-hold="sosnow"><span>Notfall melden</span><small>lange drücken</small><i aria-hidden="true"></i></button>
      </div>
      <p class="gox-fine">${cs.length ? `Die Meldung geht mit deiner Position an ${esc(cs.map(c => c.name || c.phone).join(' und '))}${this.liveCfg ? ' und auf deinen Live-Link' : ''}.` : 'Du hast keine Notfallkontakte. Trag sie im Profil ein, dann bekommen sie die Meldung mit deiner Position.'}
      ${this.mode === 'demo' ? ' Im Demo-Flug ist alles nur eine Übung.' : ' Ohne Empfang: ruf trotzdem an, 112 geht oft über jedes Netz. Die Meldung geht raus, sobald wieder Empfang da ist.'}</p>
      ${this.mode === 'demo' ? '<button type="button" class="gox-b gox-wide" data-a="emdemo">Übung: so fragt AFC Go nach einem Unfall</button>' : ''}`);
  }
  sentSheet() {
    const st = this.emState; if (!st) return;
    const p = st.pos || this.posNow();
    this.sheet(`<div class="gox-sent"><div class="gox-sh-h"><h2>${st.demo ? 'Übung: Notfall' : 'Notfall gemeldet'}</h2></div>
      <p class="gox-sent-s" aria-live="polite"></p>
      ${this.coordHtml(p)}
      <div class="gox-sos-b">
        <a class="gox-b gox-wide gox-call" href="tel:1414">Rega 1414 anrufen</a>
        <a class="gox-b gox-wide gox-sms" hidden>SMS an Notfallkontakte</a>
        <button type="button" class="gox-b gox-wide" data-a="emok">Fehlalarm: mir geht es gut</button>
      </div></div>`, true);
    this.sentStatus();
  }
  sentStatus() {
    const st = this.emState, el = this.$('.gox-sent-s'); if (!st || !el) return;
    const cs = this.contacts(), who = cs.map(c => c.name || c.phone).join(' und ');
    el.textContent = st.demo ? 'Im Demo-Flug geht nichts raus. Im echten Flug bekäme ' + (who || 'dein Notfallkontakt') + ' jetzt deine Position.'
      : st.delivered && st.sms ? `Um ${clock(st.at)} gemeldet. ${(st.smsTo.join(' und ') || 'Deine Notfallkontakte')} ${st.smsTo.length > 1 ? 'haben' : 'hat'} eine SMS mit deiner Position bekommen.${st.notified ? ' Dazu eine Mitteilung in AFC.' : ''} Ruf die Rega an, wenn du kannst.`
      : st.delivered ? `Um ${clock(st.at)} gemeldet. ${st.notified ? `${st.notified === 1 ? 'Ein Kontakt hat' : st.notified + ' Kontakte haben'} eine Mitteilung bekommen. ` : ''}Schick zur Sicherheit auch die SMS.`
        : st.why === 'login' ? 'Nicht angemeldet: die Meldung kann nicht über AFC raus. Schick die SMS oder ruf an.'
          : 'Noch nicht gesendet (kein Empfang?). AFC Go versucht es alle 30 Sekunden. Schick die SMS oder ruf an.';
    const sms = this.$('.gox-sms'), p = st.pos || this.posNow() || {};
    const url = this.smsUrl(st.text || sosText({ name: this.liveCfg?.name || this.h.pilot?.()?.name?.split(' ')[0], reason: st.reason, ...p, t: st.at, link: st.link || this.liveCfg?.url }));
    if (sms) { sms.hidden = !url || st.demo; if (url) sms.href = url; sms.textContent = st.sms ? 'Selbst nochmals eine SMS schicken' : 'SMS an Notfallkontakte'; }
  }

  /* ---- Live-Link nach Hause und Wetterstation (lib/golive.js auf dem Server) */
  liveInit() {
    this.liveCfg = this.h.live?.() || null;
    this.liveBtn();
    if (!this.liveCfg && this.h.liveWanted?.()) this.h.liveStart?.({}).then(c => { if (this.closed) return; this.liveCfg = c; this.liveBtn(); this.nativeConfig(); }).catch(() => {});
  }
  liveBtn() {
    const b = this.$('.gox-lv'); if (!b) return;
    const on = !!this.liveCfg?.share;
    b.dataset.on = on ? '1' : '';
    b.setAttribute('aria-label', on ? `Live-Link an${this.liveViews ? `, ${this.liveViews} schauen zu` : ''}` : 'Live-Link');
  }
  async livePost(path, body) {
    const c = this.liveCfg; if (!c) throw new Error('kein Live-Link');
    const r = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-AFC-Live': c.header }, body: JSON.stringify(body) });
    if (r.status === 403) { this.liveCfg = null; this.liveBtn(); }
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return r.json();
  }
  /** Browser: neue Punkte alle 15 s (höchstens alle 2 s einer). In der App sendet die App selbst. */
  async livePush() {
    if (this.P || !this.liveCfg || this.liveBusy || navigator.onLine === false || document.visibilityState !== 'visible') return;
    const out = [];
    for (const f of this.fx) if (f.t > this.liveSentT && (!out.length || f.t - out.at(-1)[0] >= 2000)) out.push([f.t, f.lat, f.lon, f.alt, f.vz, f.gs]);
    if (!out.length && Date.now() - (this.livePing || 0) < 60000) return;
    this.liveBusy = true;
    try {
      const flying = !!this.takeoffAt && !this.landedAt;
      const j = await this.livePost('/api/go/live/pos', { fx: out, phase: flying ? 'flying' : this.landedAt ? 'landed' : 'ground', takeoffAt: this.takeoffAt ?? null, landedAt: this.landedAt ?? null, target: this.target ? { name: this.target.name, lat: this.target.lat, lon: this.target.lon } : this.rtNext() ? { name: tpName(this.rt.task, this.rt.next), lat: this.rtNext().lat, lon: this.rtNext().lon } : null });
      if (out.length) this.liveSentT = out.at(-1)[0];
      this.livePing = Date.now(); this.liveViews = j.views || 0; this.liveBtn();
    } catch { /* nächster Versuch in 15 s */ }
    this.liveBusy = false;
  }
  /** Der iPhone-App sagen, wohin sie sendet und wo die Landeplätze sind (für «Aussenlandung»). */
  nativeConfig() {
    if (!this.P?.configure) return;
    const c = this.liveCfg, o = location.origin;
    this.P.configure({
      live: c ? { pos: o + c.post, sos: o + '/api/go/live/sos', ok: o + '/api/go/live/ok', header: c.header, url: c.url, name: c.name || '', contacts: c.contacts || [] } : null,
      landings: (this.h.landings?.() || []).filter(l => num(l.lat) && num(l.lon)).map(l => [l.lat, l.lon])
    }).catch(() => {});
  }
  liveSheet() {
    const c = this.liveCfg, can = this.h.canSave?.(), st = this.h.station?.();
    this.sheet(`<div class="gox-sh-h"><h2>Live-Link</h2><button type="button" class="gox-sh-x" data-a="shx" aria-label="Schliessen">✕</button></div>
      ${!can ? '<p class="gox-empty">Melde dich in AFC an, dann kannst du deine Position mit einem Link teilen.</p>' : `
      <label class="gox-tg"><input type="checkbox" data-a="lshare"${c?.share ? ' checked' : ''}><span><b>Position teilen</b><small>Wer den Link hat, sieht dich bis heute Abend, ohne App.</small></span></label>
      ${c?.share ? `<div class="gox-lnk"><code>${esc(c.url)}</code><small>${this.liveViews ? `${this.liveViews === 1 ? 'Eine Person schaut' : this.liveViews + ' Personen schauen'} zu` : 'Noch niemand schaut zu'}</small></div>
        <div class="gox-sos-b"><button type="button" class="gox-b gox-wide gox-pri" data-a="lsend">Link teilen</button>${this.smsUrl('x') ? `<a class="gox-b gox-wide" href="${esc(this.smsUrl(`Ich fliege. Hier siehst du live, wo ich bin: ${c.url}`))}">Per SMS an Notfallkontakte</a>` : ''}</div>` : ''}
      <label class="gox-tg"><input type="checkbox" data-a="lobs"${st ? ' checked' : ''}><span><b>Wetterstation sein</b><small>Deine Kreise zeigen anderen Piloten ohne Namen, wo es steigt und wie der Wind oben weht.</small></span></label>`}
      <p class="gox-fine">Im Notfall zeigt der Link die Koordinaten für die Rega, auch wenn du ihn nicht geteilt hast.</p>`);
  }
  async liveSet(share, obs) {
    try {
      this.liveCfg = await this.h.liveStart?.({ share, obs });
      this.liveBtn(); this.nativeConfig();
      if (!this.P) { this.liveSentT = 0; this.livePush(); }
    } catch (e) { this.h.toast?.(this.h.errTxt?.(e) || 'Das hat nicht geklappt'); }
    this.liveSheet();
  }
  async liveShare() {
    const c = this.liveCfg; if (!c) return;
    const text = 'Ich fliege. Hier siehst du live, wo ich bin:';
    try { if (navigator.share) { await navigator.share({ title: 'AFC Live', text, url: c.url }); return; } } catch (e) { if (e?.name === 'AbortError') return; }
    try { await navigator.clipboard.writeText(c.url); this.h.toast?.('Link kopiert'); } catch { this.h.toast?.(c.url); }
  }
  /** Bärte anderer AFC-Piloten der letzten Stunde (ohne Namen) */
  async obsLoad() {
    const f = this.fx.at(-1);
    if (!f || !this.h.canSave?.() || document.visibilityState !== 'visible' || navigator.onLine === false) return;
    let j;
    try { const r = await fetch(`/api/go/thermik?lat=${f.lat.toFixed(3)}&lon=${f.lon.toFixed(3)}`); if (!r.ok) return; j = await r.json(); } catch { return; }
    if (this.closed) return;
    const L = window.L;
    this.gObs ||= L.layerGroup().addTo(this.map);
    this.gObs.clearLayers();
    for (const t of j.thermals || []) {
      if (!(t.climb >= 0.5)) continue;
      const w = t.wind && num(t.wind.dir) && t.wind.speed >= 3 ? `<svg viewBox="-10 -10 20 20" style="transform:rotate(${Math.round((t.wind.dir + 180) % 360)}deg)"><path d="M0 -8 L5 5 L0 2 L-5 5 Z"/></svg>` : '';
      L.marker([t.lat, t.lon], { interactive: false, keyboard: false, icon: L.divIcon({ className: 'gox-ob', html: `<i></i><span>${fmtVz(t.climb)}${num(t.top) ? ' · ' + fmtAlt(t.top) : ''}${t.min ? ` · ${t.min}′` : ''}</span>${w}`, iconSize: null }) }).addTo(this.gObs);
    }
    this.obsN = (j.thermals || []).length;
  }

  /* ---- Beenden, Landung, Zusammenfassung */
  press(btn, then = null) {
    if (this.pressT) return;
    btn.classList.add('is-press');
    this.pressT = setTimeout(async () => {
      this.pressT = null; btn.classList.remove('is-press');
      if (then) { then(); return; }
      this.h.haptic?.('ok');
      let r = null;
      try { r = await this.P.stop(); } catch (e) { this.h.toast?.(this.h.errTxt?.(e) || 'Beenden hat nicht geklappt'); return; }
      this.recording = false;
      if (r?.flight) this.landed(r.flight);
      else { this.h.toast?.('Kein Flug aufgezeichnet'); this.close(); }
    }, 1500);
  }
  unpress(btn) { if (this.pressT) { clearTimeout(this.pressT); this.pressT = null; } btn.classList.remove('is-press'); }
  stats() {
    const fx = this.fx, t0 = this.takeoffAt ?? fx[0]?.t, t1 = this.landedAt ?? fx.at(-1)?.t;
    const air = fx.filter(f => f.t >= t0 && f.t <= t1);
    let max = -Infinity, best = 0, path = 0;
    for (let i = 0; i < air.length; i++) {
      if (num(air[i].alt)) max = Math.max(max, air[i].alt);
      if (i) path += distM(air[i - 1], air[i]);
      const j = air.findIndex((x, k) => k > i && x.t - air[i].t >= 20000);
      if (j > 0 && num(air[i].alt) && num(air[j].alt)) best = Math.max(best, (air[j].alt - air[i].alt) / ((air[j].t - air[i].t) / 1000));
      else if (j < 0) break;
    }
    return { dur: t0 && t1 ? t1 - t0 : 0, max: max > -Infinity ? max : null, best, path };
  }
  summary(flight = null) {
    if (this.sumShown) return;
    this.sumShown = true;
    if (this.mode === 'demo' && !this.landedAt) this.landedAt = this.fx.at(-1)?.t;
    const s = this.stats(), demo = this.mode === 'demo';
    this.sheet(`<div class="gox-sum">
      <h2>${demo ? 'Demo-Flug gelandet' : 'Gelandet'}</h2>
      <div class="gox-sum-k"><div><b>${fmtDur(s.dur)}</b><small>Flugzeit</small></div><div><b>${fmtAlt(s.max)}</b><small>m max. Höhe</small></div><div><b>${s.best > 0 ? fmtVz(s.best) : '–'}</b><small>m/s bestes Steigen</small></div><div><b>${dec(s.path / 1000)}</b><small>km geflogen</small></div></div>
      <p class="gox-sum-up">${demo ? 'Nur eine Vorführung: nichts wird gespeichert.' : 'Kommt ins Flugbuch …'}</p>
      <div class="gox-sum-b">${demo ? '<button type="button" class="gox-b gox-wide" data-a="again">Nochmals</button>' : '<button type="button" class="gox-b gox-wide" data-a="film" hidden>Flugfilm</button><button type="button" class="gox-b gox-wide" data-a="book" hidden>Im Flugbuch</button>'}<button type="button" class="gox-b gox-wide gox-pri" data-a="close">Schliessen</button></div>
    </div>`, true);
    this.flightId = flight?.id ?? null;
    if (!demo && flight) this.uploadNow(this.flightId);
  }
  landed(e) {
    if (this.sumShown) return;
    this.phase = 'landed'; this.recording = false;
    if (num(e?.takeoffAt)) this.takeoffAt = e.takeoffAt;
    this.landedAt = num(e?.landedAt) ? e.landedAt : this.fx.at(-1)?.t ?? Date.now();
    this.state('Gelandet');
    this.tgtCard();
    this.summary(e || {});
  }
  async uploadNow(id) {
    const box = this.$('.gox-sum-up');
    if (!box || !this.P) return;
    if (!this.h.canSave?.()) { box.textContent = 'Melde dich in AFC an, dann kommt der Flug ins Flugbuch. Auf dem iPhone geht nichts verloren.'; return; }
    box.textContent = 'Kommt ins Flugbuch …';
    let r = null, fid = null;
    try { r = await uploadPending(this.P, this.h); } catch { r = null; }
    try { fid = id ? ((await this.P.flights())?.flights || []).find(f => f.id === id)?.flightId || null : null; } catch { fid = null; }
    if (this.closed) return;
    if (!id && r?.done && !r.pending) box.innerHTML = '<b class="gox-ok">✓ Im Flugbuch</b>';
    else if (fid) {
      box.innerHTML = '<b class="gox-ok">✓ Im Flugbuch</b>';
      for (const a of ['film', 'book']) { const b = this.$(`[data-a="${a}"]`); if (b) { b.dataset.id = fid; b.hidden = false; } }
    } else box.innerHTML = 'Wartet auf dem iPhone und kommt ins Flugbuch, sobald du Empfang hast. <button type="button" class="gox-link" data-a="retry">Nochmals versuchen</button>';
    this.h.done?.();
  }
  restartDemo() {
    clearTimeout(this.demo?.timer);
    this.sumShown = false; this.sheet(null);
    this.fx = []; this.seg = null; this.casing = null; this.gTrack.clearLayers();
    this.takeoffAt = null; this.landedAt = null; this.phase = 'view'; this.circ = false; this.wind = null; this.windFix = 0;
    this.setTarget(null); this.anim = null; this.disp = null; this.recenter(); this.zoomHold = 0;
    if (this.rt) { this.rt.next = 1; this.rtReached = {}; this.routeSave(); this.routeDraw(); }
    this.demo.i = 0; this.demo.paused = false;
    this.em = new EmergencyWatch(this.h.landings?.() || []); this.emState = null; this.askClose();
    this.demoTick();
  }

  /* ---- Blätter, Probleme, Bedienung */
  sheet(html, keep = false) {
    const el = this.$('.gox-sheet');
    if (html == null) { el.hidden = true; el.innerHTML = ''; return; }
    el.innerHTML = `<div class="gox-sh-in${keep ? ' gox-sh-sum' : ''}">${html}</div>`;
    el.hidden = false;
  }
  problem(title, text, settings = false) {
    this.sheet(`<div class="gox-sum"><h2>${esc(title)}</h2><p class="gox-sum-up">${esc(text)}</p><div class="gox-sum-b">${settings ? '<button type="button" class="gox-b gox-wide gox-pri" data-a="settings">Einstellungen öffnen</button>' : ''}<button type="button" class="gox-b gox-wide" data-a="close">Schliessen</button></div></div>`, true);
    this.sumShown = true;
  }
  click(e) {
    const b = e.target.closest('[data-a]');
    if (!b || !this.root.contains(b)) return;
    const a = b.dataset.a;
    if (a === 'end') return;   // langer Druck
    this.h.haptic?.('tap');
    if (a === 'zin' || a === 'zout') { this.zoomHold = performance.now() + 60000; this.zoomTo(Math.round(this.map.getZoom()) + (a === 'zin' ? 1 : -1)); }
    else if (a === 'ctr') this.recenter();
    else if (a === 'goal') this.goalSheet();
    else if (a === 'rdraw') this.drawStart();
    else if (a === 'rok') this.drawOk();
    else if (a === 'ragain') this.drawStart(true);
    else if (a === 'rcancel') this.drawEnd();
    else if (a === 'rdel') { this.routeSet(null); this.goalSheet(); }
    else if (a === 'rpaste') this.pasteSheet();
    else if (a === 'rclip') this.pasteClip();
    else if (a === 'rpasteok') this.pasteUse(this.$('.gox-paste')?.value);
    else if (a === 'rnext') this.routeSkip(+b.dataset.d || 1);
    else if (a === 'tgt') { this.setTarget(b.dataset.id || null); if (!this.sumShown) this.sheet(null); }
    else if (a === 'shx') { if (this.va?.state === 'scanning') this.varioDo('varioScanStop'); this.sheet(null); }
    else if (a === 'vario') this.varioSheet();
    else if (a === 'sos') this.sosSheet();
    else if (a === 'emok') this.emOk();
    else if (a === 'emdemo') { this.sheet(null); const t = Date.now(); this.emEvent({ kind: 'ask', reason: 'aufprall', at: t, deadline: t + 90000 }); }
    else if (a === 'emhelp') this.emHelp();
    else if (a === 'live') this.liveSheet();
    else if (a === 'lshare' || a === 'lobs') { const sh = this.$('[data-a="lshare"]'), ob = this.$('[data-a="lobs"]'); this.liveSet(!!sh?.checked, !!ob?.checked); }
    else if (a === 'lsend') this.liveShare();
    else if (a === 'vscan') this.varioDo('varioScan');
    else if (a === 'vstop') this.varioDo('varioScanStop');
    else if (a === 'vdel') this.varioDo('varioForget');
    else if (a === 'vcon') this.varioDo('varioConnect', { id: b.dataset.id });
    else if (a === 'speed') this.demoSpeed();
    else if (a === 'again') this.restartDemo();
    else if (a === 'retry') this.uploadNow(this.flightId);
    else if (a === 'settings') { this.P?.openSettings?.(); }
    else if (a === 'film' || a === 'book') { const id = b.dataset.id; this.close(); if (id) this.h.openFlight?.(id, a); }
    else if (a === 'close') this.close();
  }
  close() {
    if (this.closed) return;
    this.closed = true; CUR = null;
    cancelAnimationFrame(this.raf);
    clearTimeout(this.demo?.timer); clearTimeout(this.pressT); clearInterval(this.askT); clearTimeout(this.sosT);
    for (const t of this.timers) clearInterval(t);
    if (this.watch != null) navigator.geolocation.clearWatch(this.watch);
    for (const s of this.subs) { try { s?.remove?.(); } catch { /* schon weg */ } }
    document.removeEventListener('visibilitychange', this.onVis);
    document.removeEventListener('keydown', this.onKey);
    removeEventListener('resize', this.onSize);
    this.wake?.release?.().catch?.(() => {});
    try { this.map.remove(); } catch { /* schon weg */ }
    this.root.remove();
    document.documentElement.classList.remove('gox-open');
    if (this.mode === 'native' && this.recording) this.h.toast?.('Aufnahme läuft weiter. Beenden in AFC Go.');
    this.h.done?.();
  }
}
