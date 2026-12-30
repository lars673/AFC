/* AFC – App, Teil «3d» (aus app.js aufgeteilt am 22.12.2026; Ladereihenfolge in index.html). */
'use strict';

/* ------------------------------------------------------------------ 3D-Ansicht (view3d.js): Startplatz im Gelände und Flug-Replay */
const V3 = { scene: null, mode: null, tok: 0, site: null, land: null, hour: 12, t: 12, layer: null, wind: true, cables: true, clouds: store.get('v3dClouds', true), tour: true, reg: null, volte: null, playing: false, base: store.get('v3dBase', true), fl: null, obst: null, d: null, hr: null, home: null, shT: 0 };
const noMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
/* Motion-Grafik (motion.js): Glow-Look in 3D und Ruhig-Modus (weniger Teilchen, kein Schein, langsamer, kein Intro-Flug). */
const MO = { calm: !!store.get('ruhig', false), glow: store.get('v3dGlow3', true) !== false, dark: !!store.get('v3dDunkel', false) };   // dark: Nacht-Look (stark abgedunkelt); sonst hell, nur leicht gedämpft (Lars 2026-11-26: «wirkt wie Nacht»)
const duskK = () => MO.dark ? 1 : 0.5;   // Glow wie im ersten Video, aber mit erkennbarer Karte (Farben gedämpft statt einfarbig)
const calmOn = () => MO.calm || noMotion();
function motionSync() {
  document.documentElement.classList.toggle('ruhig', MO.calm);
  const sc = V3.scene; if (!sc) return;
  sc.glow = MO.glow ? 1 : 0; sc.dusk = duskK(); sc.calm = calmOn();
  for (const sim of [V3.wsim, V3.tsim]) if (sim) { sim.glow = MO.glow; sim.calm = calmOn(); }
  sc.invalidate();
}
const V3_LAYERS = {
  thermal: ['Thermik', 'Thermik: Schätzung aus Sonne auf dem Hang, Thermikhöhe und Geländeform. Schläuche: die stärksten Stellen, vom Wind geneigt, bis zur Obergrenze oder (weisser Ring) zur Wolkenbasis.'],
  soar: ['Soaring', 'Soaring: wo der Wind frontal auf einen steilen Hang trifft.'],
  lee: ['Lee', 'Lee: absinkende Luft und Rotoren hinter höheren Kreten, gegen den Wind gesehen.'],
  sat: ['Satellit', 'Satellit: echte Wolken vom letzten Bild bei Tag (EUMETSAT, alle 10 Minuten, 500 m), Schnee ausgeblendet. Die Wolken schweben auf ihrer Höhe (MeteoSchweiz, Analyse KENDA-CH1 oder ICON-CH1) und werfen Schatten mit dem Sonnenstand der Aufnahme. Mit ▶ ziehen die Wolken der letzten 2 Stunden vorbei. Gilt für jetzt, nicht für die gewählte Stunde.']
};
const PLAY_SVG = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path class="i-play" d="M8 5.2v13.6a.8.8 0 0 0 1.2.7l11-6.8a.8.8 0 0 0 0-1.4l-11-6.8A.8.8 0 0 0 8 5.2z"/><path class="i-pause" d="M7 5h3.5v14H7zM13.5 5H17v14h-3.5z"/></svg>';
/** Position im 3D-Flug: ein klarer Punkt wie in anderen Flug-Apps (ein kleiner Schirm zeigt die Richtung nicht verlässlich). */
const GLIDER_DOT = (c = '#ff5a36') => `<span class="v3d-dot" style="--c:${c}" aria-hidden="true"></span>`;
/* ---- Drei Ansichten statt vieler Schalter (Lars 2026-11-26): man wählt, was man wissen will, nicht welche Ebene.
   Luft: der Wind fliesst übers Gelände, grün wo er am Hang hochsteigt (Soaring), magenta wo er hinter Kreten wirbelt (Lee).
   Thermik: Thermik-Karte und Thermik-Säulen; Sonne und Schatten folgen immer der Tageszeit (keine eigene Wahl mehr). Sicherheit: Lee, Wind und Kabel.
   Einzelne Ebenen gibt es weiter unter «Einzeln wählen». Gleiche Ansichten auf der Karte (mapView) und in 3D (v3dView). */
const VIEW_3D = { luft: { wind: true, layer: null }, sonne: { wind: false, layer: 'thermal' }, sicher: { wind: true, layer: 'lee', cables: true } };
const view3dStart = () => ({ ...(VIEW_3D[store.get('view', 'luft')] || VIEW_3D.luft) });
const VIEWS = { luft: 'Luft', sonne: 'Thermik', sicher: 'Sicherheit' };   // Schlüssel «sonne» bleibt, damit gespeicherte Wahl gilt
const VIEW_TIP = { luft: 'Wind fliesst übers Gelände: grün steigt er am Hang (Soaring), magenta wirbelt er hinter Kreten (Lee).', sonne: 'Wo die Thermik am besten steigt. Sonne und Schatten folgen der Tageszeit.', sicher: 'Lee hinter den Kreten, Wind und Kabel.' };
function v3dViewNow() { return V3.wind && !V3.layer ? 'luft' : !V3.wind && V3.layer === 'thermal' ? 'sonne' : V3.wind && V3.layer === 'lee' ? 'sicher' : ''; }
function v3dViewSync() { const cur = v3dViewNow(); $$('#v3dBar [data-act="v3dview"]').forEach(x => x.setAttribute('aria-pressed', String(x.dataset.v === cur))); }
function v3dViews(extra = '') { const cur = v3dViewNow(); return `<div class="v3d-chips v3d-views" role="group" aria-label="Ansicht">${Object.entries(VIEWS).map(([k, n]) => `<button type="button" class="v3d-chip view" data-act="v3dview" data-v="${k}" aria-pressed="${cur === k}" title="${esc(VIEW_TIP[k])}">${n}</button>`).join('')}${extra}</div>`; }
function v3dView(v) {
  const want = VIEW_3D[v]; if (!want) return;
  const cab = want.cables && !V3.cables;
  Object.assign(V3, want); store.set('view', v);
  v3dViewSync();
  $$('#v3dBar [data-act="v3dlayer"]').forEach(x => x.setAttribute('aria-pressed', String(x.dataset.v === V3.layer)));
  $$('#v3dBar [data-act="v3dtog"]').forEach(x => x.setAttribute('aria-pressed', String(!!V3[x.dataset.v])));
  if (cab) v3dCables();
  v3dApply();
}
/** Dieselben drei Ansichten auf der Karte. */
function mapViewNow() { const m = [...T.modes].sort().join(); return W.level === '10m' && !m ? 'luft' : W.level === 'off' && m === 'sun,thermal' ? 'sonne' : W.level === '10m' && m === 'lee' ? 'sicher' : ''; }
function mapView(v) {
  const want = { luft: ['10m', []], sonne: ['off', ['sun', 'thermal']], sicher: ['10m', ['lee']] }[v]; if (!want) return;
  W.level = want[0]; T.modes = new Set(want[1]); store.set('wind', W.level); store.set('thermal', want[1]); store.set('view', v);
  updateWind(); updateThermal();
  if (W.level !== 'off') setTimeout(filmPreload, 1500);
}
/* Auswahl wie vor den drei Ansichten (Lars 2026-11-26: «mach es wieder so wie es war»): einzelne Schalter, Lee und Soaring bleiben. */
const v3dLayerChips = () => Object.entries(V3_LAYERS).map(([k, v]) => v3dChip('v3dlayer', k, v[0], V3.layer === k)).join('');
const v3dChip = (act, v, label, on) => `<button type="button" class="v3d-chip" data-act="${act}" data-v="${v}" aria-pressed="${!!on}">${label}</button>`;

function v3dShell(title, sub, bar) {
  return `<div class="v3d">
    <div class="v3d-top"><div><h2 id="v3dT">${esc(title)}</h2><p class="fine" id="v3dSub">${esc(sub)}</p></div><button class="x-btn" type="button" data-act="v3dclose" aria-label="Schliessen">×</button></div>
    <div class="v3d-stage" id="v3dStage">
      <div class="v3d-load" id="v3dLoad"><div class="spinner"></div><span>3D-Gelände wird aufgebaut …</span></div>
      <div class="v3d-hud" id="v3dHud" aria-live="off"></div>
      <div class="v3d-tools">
        <button type="button" data-act="v3dzoom" data-v="0.7" aria-label="Näher heran" title="Näher heran">+</button>
        <button type="button" data-act="v3dzoom" data-v="1.43" aria-label="Weiter weg" title="Weiter weg">−</button>
        <button type="button" data-act="v3drot" data-v="-45" aria-label="Nach links drehen" title="Nach links drehen">⟲</button>
        <button type="button" data-act="v3drot" data-v="45" aria-label="Nach rechts drehen" title="Nach rechts drehen">⟳</button>
        <button type="button" data-act="v3dnorth" aria-label="Nach Norden ausrichten" title="Nach Norden ausrichten"><svg id="v3dNorth" viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><path d="M12 2.5l4.6 9.5H7.4z" fill="#e0453c"/><path d="M12 21.5L7.4 12h9.2z" fill="currentColor" opacity=".5"/></svg></button>
        <button type="button" data-act="v3dbase" id="v3dBaseBtn" aria-pressed="${!!V3.base}" aria-label="Luftbild ein oder aus" title="Luftbild ein oder aus" hidden><svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M3 18l6-9 4 6 2.5-3.5L21 18z" fill="currentColor"/><circle cx="17" cy="6.5" r="2.2" fill="currentColor"/></svg></button>
      </div>
      <p class="v3d-attr" id="v3dAttr" hidden>Luftbild © swisstopo</p>
    </div>
    <div class="v3d-card" id="v3dCard" hidden></div>
    <div class="v3d-bar" id="v3dBar">${bar}</div>
  </div>`;
}
/** 3D beenden: Zeichenfläche freigeben, laufende Abläufe abbrechen. */
function v3dEnd() {
  V3.tok++;
  if (typeof briefStop === 'function') briefStop();
  V3.scene?.destroy();
  Object.assign(V3, { scene: null, mode: null, playing: false, fl: null, volte: null, obst: null, d: null, hr: null, home: null, reg: null, tilt: false, flat: null, wsim: null, tsim: null });
}
function v3dFail(msg) { const el = $('#v3dLoad'); if (el) { el.hidden = false; el.innerHTML = `<span>${esc(msg)}</span>`; } }
/** Feines Gelände: eigene Kacheln aus swissALTI3D (© swisstopo), sonst offene Höhenkacheln (Terrain Tiles, Mapzen/AWS Open Data, rund 30 m). */
const DEM_AWS = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png';
/** swissALTI3D von swisstopo (auf rund 13 m gemittelt, tools/swisstopo-dem.py); ausserhalb des Berner Oberlands die offenen 30-m-Daten. */
const DEM_URL = '/dem/{z}/{x}/{y}.png', DEM_O = { maxZ: 13, fallback: DEM_AWS, eigen: [13, 4260, 2888, 4285, 2901] };
const RELIEF_NOTE = dem => (V3.scene?.W ? 'Gelände swissALTI3D, Luftbild SWISSIMAGE (swisstopo).' 
  : dem && !dem.eigen ? 'Relief aus offenen Höhendaten (Terrain Tiles, rund 30 m).' : dem ? (dem.z >= 13 ? 'Relief aus swissALTI3D von swisstopo (rund 13 m).' : 'Relief aus swissALTI3D von swisstopo.') : 'Relief aus dem 250-m-Geländemodell: zeigt die Lage, nicht jede Kante.');
/** Feines Höhenmodell für den Ausschnitt; null bei grossem Ausschnitt, ohne Netz oder wenn es zu lange dauert (dann grobes Relief). */
async function v3dDem(g, area, timeout = 7000) {
  const el = $('#v3dLoad span'); if (el && !$('#v3dLoad').hidden) el.textContent = 'Feines Gelände wird geladen …';
  const eng = v3dEngine();
  // Gebiet mit echter Welt (swisstopo-Kacheln): das alte Höhenmodell braucht es nicht, die Welt-Kacheln schon jetzt vorladen
  const AW = window.AFCWelt, w = area ? AW?.shared('/welt', area.lat, area.lon) : null;
  if (w && area && w.covers(area.lat, area.lon)) { w.prefetch(area.lat, area.lon, Math.min(area.radius || 4000, 4000), 6, 5000).catch(() => {}); await eng; return null; }
  try { return await AFC3D.loadDem(DEM_URL, area, { ...DEM_O, grid: g, timeout }); } catch { return null; } finally { await eng; }
}
/* ---- Neue 3D-Ansicht (Three.js + WebGPU, sonst WebGL2) für die echte Welt, wo swisstopo-Kacheln das Gebiet abdecken.
   Vorerst nur zum Testen: einmal mit ?w3=1 öffnen schaltet sie auf diesem Gerät ein (bleibt gemerkt), ?w3=0 wieder aus.
   Sonst die bewährte Ansicht aus view3d.js. */
const W3 = { mod: null, p: null };
function w3On() {
  const f = new URLSearchParams(location.search).get('w3');
  try { if (f === '1') localStorage.setItem('afc-w3', '1'); else if (f === '0') localStorage.removeItem('afc-w3'); return localStorage.getItem('afc-w3') === '1'; } catch { return f === '1'; }
}
function v3dEngine() {
  if (!w3On()) return Promise.resolve(null);
  return (W3.p ||= import('/welt3-scene.js').then(m => (W3.mod = m), () => null));
}
/** Neue 3D-Welt: auf Handys und Tablets den bewährten WebGL2-Weg (schneller, mit gespeichertem Landschaftsbild), WebGPU nur am Computer. */
const w3Gl = () => !navigator.gpu || !!matchMedia?.('(pointer: coarse)').matches || /iPhone|iPad|Android/.test(navigator.userAgent);
function v3dUseNew(area) {
  const S3 = W3.mod?.Scene3, AW = window.AFCWelt;
  return !!(S3 && AW && AW.shared('/welt', area.lat, area.lon).covers(area.lat, area.lon));
}
/** Wolken und Nebelmeer einer Stunde für die Szene: Bedeckung aus dem Raster, Basis am Ort (wenn bekannt) oder aus der Region. */
function cloudsFor(d, lat, lon, base) {
  if (!d || (!d.cloud?.base && !num(base))) return null;
  const fog = d.cloud?.fog?.top ?? null, low = { grid: d.grid, v: d.low }, lv = windLevels(d, lat, lon);
  return { cover: fog != null ? (d.cloud.up ?? 0) / 100 : low, base: num(base) && !(fog != null && base < fog + 50) ? base : d.cloud?.base ?? null, fog, wind: lv[1] || lv[0] || [0, 0] };
}
/* Echte Wolken aus ICON-CH1: unterste Wolkenschicht je km mit Basis, Obergrenze und Bedeckung (aus den Modellflächen). */
const ICHC = new Map();
async function ichClouds(iso) {
  if (!iso || iso === 'now') iso = new Date(Math.round(Date.now() / 3600000) * 3600000).toISOString();
  const id = REG.id, k = id + iso.slice(0, 13), c = ICHC.get(k);
  if (c && Date.now() - c.at < 10 * 60000) return c.d;
  try {
    const r = await fetch('/api/wolken3d?t=' + encodeURIComponent(iso) + regQ(id));
    let d = r.ok ? await r.json() : null;
    if (!Array.isArray(d?.base)) { d = null; return d; }   // {warming: true}: der Server rechnet noch, nicht merken
    ICHC.set(k, { at: Date.now(), d });
    if (ICHC.size > 30) ICHC.delete(ICHC.keys().next().value);
    return d;
  } catch { return null; }
}
function cloudsIch(c3, d, lat, lon) {
  const fog = d?.cloud?.fog?.top ?? null, n = c3.base.length, cov = new Array(n), base = new Array(n), thick = new Array(n);
  for (let k = 0; k < n; k++) {
    const b = c3.base[k], t = c3.top[k], c = c3.cov[k];
    // dieselbe Schicht wie das gemessene Nebelmeer zeigt schon die Nebeldecke
    if (b == null || !(c > 0) || (fog != null && t <= fog + 150)) { cov[k] = 0; base[k] = null; thick[k] = 0; continue; }
    cov[k] = c; base[k] = b; thick[k] = Math.max(0, t - b);
  }
  const lv = d ? windLevels(d, lat, lon) : [];
  return { cover: { grid: c3.grid, v: cov }, base, thick, fog, wind: lv[1] || lv[0] || [0, 0], ich: true };
}
/* Wolken jetzt in 3D: Bedeckung aus dem Satellitenbild (EUMETSAT, alle 10 min), Höhe und Dicke aus ICON-CH1, wo es dort
   Wolken hat, sonst aus der Wolkenbasis im Bild. So schweben die echten Wolken über dem Gelände und werfen Schatten. */
function cloudsSat(sat, c3, d, lat, lon) {
  const g = T.grid;
  if (!g || !sat?.cv) return null;
  if (!sat.alpha || sat.alphaKey !== sat.key) {
    const cv = sat.cv; sat.alpha = cv.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, cv.width, cv.height).data; sat.alphaKey = sat.key; sat.aw = cv.width; sat.ah = cv.height;
  }
  const G = c3?.grid || { la0: g.la0, lo0: g.lo0, dla: g.dla * 4, dlo: g.dlo * 4, nx: Math.floor((g.nx - 1) / 4) + 1, ny: Math.floor((g.ny - 1) / 4) + 1 };
  const n = G.nx * G.ny, cov = new Array(n), base = new Array(n), thick = new Array(n);
  const W = g.lo0 - g.dlo / 2, N = g.la0 + (g.ny - 0.5) * g.dla, sx = sat.aw / (g.nx * g.dlo), sy = sat.ah / (g.ny * g.dla);
  const bases = c3 ? c3.base.filter(num).sort((a, b) => a - b) : [];
  const b0 = bases.length ? bases[bases.length >> 1] : 2000;
  for (let y = 0; y < G.ny; y++) for (let x = 0; x < G.nx; x++) {
    const k = y * G.nx + x, la = G.la0 + y * G.dla, lo = G.lo0 + x * G.dlo;
    const cx = Math.round((lo - W) * sx), cy = Math.round((N - la) * sy), r = Math.max(1, Math.round(G.dlo * sx / 2));
    let a = 0, m = 0;
    for (let yy = cy - r; yy <= cy + r; yy++) for (let xx = cx - r; xx <= cx + r; xx++) if (xx >= 0 && yy >= 0 && xx < sat.aw && yy < sat.ah) { a += sat.alpha[(yy * sat.aw + xx) * 4 + 3]; m++; }
    cov[k] = m ? Math.min(100, a / m / 235 * 100) : 0;
    const ib = c3 && num(c3.base[k]);
    base[k] = ib ? c3.base[k] : b0; thick[k] = ib ? Math.max(120, c3.top[k] - c3.base[k]) : 300;
  }
  const lv = d ? windLevels(d, lat, lon) : [];
  return { cover: { grid: G, v: cov }, base, thick, fog: null, wind: lv[1] || lv[0] || [0, 0] };
}
function v3dScene(g, area) {
  skyPark();                                               // nur eine grosse 3D-Welt im Grafikspeicher
  const avoid = () => [$('#v3dHud'), $('#v3dStage .v3d-tools')];
  const sc = V3.scene = v3dUseNew(area) ? new W3.mod.Scene3($('#v3dStage'), g, { avoid, webgl: w3Gl() })
    : new AFC3D.Scene($('#v3dStage'), g, { mesh: innerWidth >= 700 ? 513 : 301, avoid });   // Handy: bewährte Netzgrösse, bis es auf dem iPhone geprüft ist
  sc.still = noMotion(); sc.cloudsOn = !!V3.clouds;
  sc.glow = sc._glow = MO.glow ? 1 : 0; sc.dusk = duskK(); sc.calm = calmOn();
  sc.setArea(area);
  sc.canvas.setAttribute('aria-label', 'Gelände in 3D. Ziehen verschiebt, zwei Finger zoomen, drehen und neigen (Maus: rechte Taste dreht). Mit der Tastatur: Pfeiltasten drehen, Plus und Minus zoomen.');
  { const k = store.get('v3dHint', 0) || 0; if (k < 2) { store.set('v3dHint', k + 1); setTimeout(() => toast(matchMedia('(pointer: coarse)').matches ? 'Ein Finger verschiebt, zwei Finger zoomen, drehen und neigen.' : 'Ziehen verschiebt, ⟲ ⟳ oder rechte Maustaste dreht, Mausrad zoomt.'), 900); } }
  sc.onDraw = () => { const n = $('#v3dNorth'); if (n) n.style.transform = `rotate(${(-sc.heading).toFixed(1)}deg)`; };
  // Luftbild von swisstopo über das Relief; ohne Netz bleibt das gezeichnete Relief stehen
  sc.drapeOn = !!V3.base;
  sc.setDrape(BASES.photo.url).then(ok => { if (V3.scene !== sc || !ok) return; $('#v3dBaseBtn').hidden = false; $('#v3dAttr').hidden = !V3.base; });
  // Echte Welt (swisstopo-Kacheln): Schnee aus der Schneekarte bzw. nach Jahreszeit des gewählten Tags
  sc.setSnow(SNOW.data, v3dMonth());
  sc.onWelt = ok => { if (V3.scene !== sc || !ok) return; $('#v3dBaseBtn').hidden = false; v3dAttr(); if (V3.reg) { V3.reg.mk = null; v3dRegionMarkers(); } };
  // Echte Welt kommt gleich: nicht zuerst das alte Relief zeigen und dann umspringen, sondern kurz warten und weich einblenden
  if (sc.W && !sc.welt) {
    const els = () => document.querySelectorAll('#v3dStage > .v3d-c, #v3dStage > .v3d-labels');
    els().forEach(e => { e.style.opacity = '0'; });
    { const el = $('#v3dLoad span'); if (el) el.textContent = 'Echte Welt wird geladen …'; }
    let done = false;
    const show = () => { if (done || V3.scene !== sc) return; done = true; els().forEach(e => { e.style.transition = 'opacity .35s'; e.style.opacity = ''; }); $('#v3dLoad').hidden = true; };
    const t = setTimeout(show, 5500), prev = sc.onWelt;
    sc.onWelt = ok => { clearTimeout(t); show(); prev?.(ok); };
  } else $('#v3dLoad').hidden = true;
  return sc;
}
/** Quellenhinweis unten im 3D-Bild: mit der echten Welt immer sichtbar (Gelände, Häuser, Namen sind swisstopo-Daten). */
function v3dAttr() {
  const el = $('#v3dAttr'), sc = V3.scene; if (!el) return;
  const w = !!sc?.welt;
  el.hidden = !(w || V3.base);
  el.textContent = w ? 'Gelände, Luftbild, Häuser, Bäume, Namen © swisstopo' : 'Luftbild © swisstopo';
}
function v3dMonth() { const d = S.plan?.dates?.[S.day]; const t = d ? Date.parse(d) : NaN; return new Date(Number.isFinite(t) ? t : Date.now()).getMonth(); }
function v3dCam(to, ms) { V3.scene?.flyTo(to, noMotion() ? 0 : ms); }

/* ---- Jeder Startplatz als kleines 3D-Modell: oben im Startplatz-Fenster dreht sich der Berg langsam, das Licht folgt der gewählten Stunde.
   Der Dialog wird bei jedem Stundenwechsel neu aufgebaut; die Zeichenfläche bleibt darum hier erhalten und wird nur wieder eingehängt. */
const MINI = { ok: null, id: null, host: null, sc: null, tok: 0, t: 0, io: null, sleep: false, seen: true };
const MINI_SPIN = 5.5;                                     // Grad je Sekunde
const miniOk = () => (MINI.ok ??= !!window.AFC3D?.supported());
function miniHtml(s) {
  return miniOk() && num(s?.lat) ? `<div class="mini3d" id="siteMini"><button type="button" class="mini3d-open" data-act="site3d" data-id="${esc(s.id)}" title="Startplatz gross in 3D ansehen"><svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M9 4H4v5M15 4h5v5M9 20H4v-5M15 20h5v-5" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>Gross in 3D</button></div>` : '';
}
function miniEnd() {
  MINI.tok++; clearTimeout(MINI.t); MINI.io?.disconnect();
  MINI.sc?.destroy(); MINI.host?.remove();
  Object.assign(MINI, { id: null, host: null, sc: null, io: null, sleep: false, seen: true });
}
/** Drehen anhalten, solange niemand hinschaut (anderes Fenster darüber, weggescrollt, App im Hintergrund). */
function miniWake() {
  const sc = MINI.sc;
  if (!sc) return;
  const quiet = !MINI.seen || document.hidden || $('#v3dDlg')?.open || $('#pvDlg')?.open || noMotion();
  if (quiet) { if (sc.orbit) { sc.orbit = 0; MINI.sleep = true; } return; }
  if (MINI.sleep) { MINI.sleep = false; sc.orbit = MINI_SPIN; sc.invalidate(); }
}
/** Licht der gewählten Stunde und Farbe des Punkts nachführen. */
function miniLight(hr) {
  const sc = MINI.sc, s = siteById(MINI.id);
  if (!sc || !s) return;
  const sun = AFC3D.sunAt(Date.parse(filmIso(S.plan.dates[S.day], hr?.h ?? S.hour ?? 12)), s.lat, s.lon);
  sc.setSun({ az: sun.az, elev: Math.max(15, sun.elev) });     // ein Modell zum Anschauen: nie ganz im Dunkeln
  if (hr) sc.moveMarker('s', s.lat, s.lon, sc.ground(s.lat, s.lon), `<span class="v3d-dot s-${cls(hr.score)}"></span>`);
  sc.invalidate();
}
async function miniMount(hr = null) {
  const slot = $('#siteMini'), s = siteById(S.site);
  if (!slot || !s) { if (!slot) miniEnd(); return; }
  if (MINI.id === s.id && MINI.host) { slot.prepend(MINI.host); clearTimeout(MINI.lightT); MINI.lightT = setTimeout(() => requestAnimationFrame(() => miniLight(hr)), 0); return; }   // Licht nach dem Zeichnen der neuen Stunde: der Tipp reagiert sofort
  miniEnd();
  const tok = MINI.tok;
  MINI.id = s.id;
  const host = MINI.host = document.createElement('div');
  host.className = 'mini3d-stage'; slot.prepend(host);
  regTo(s.lat, s.lon);
  try {
    const g = await thermalGrid();
    if (tok !== MINI.tok) return;
    const R = 2400, area = { lat: s.lat, lon: s.lon, radius: R };
    const dem = await AFC3D.loadDem(DEM_URL, area, { ...DEM_O, grid: g, timeout: 3500 }).catch(() => null);
    if (tok !== MINI.tok) return;
    const bg = (getComputedStyle($('#siteDlg')).backgroundColor.match(/[\d.]+/g) || [255, 255, 255]).slice(0, 3).map(v => v / 255);
    const sc = MINI.sc = new AFC3D.Scene(host, g, { spin: true, bg });
    sc.still = noMotion(); sc.cloudsOn = false;
    sc.setArea({ ...area, dem, n: 121 });
    sc.canvas.setAttribute('aria-label', `Gelände um ${s.name} als kleines 3D-Modell. Seitlich ziehen dreht es, antippen öffnet die grosse 3D-Ansicht.`);
    // das ganze Modell soll ins Bild: Blick auf die mittlere Höhe, Abstand nach Breite und Höhe des Ausschnitts
    const face = num(s.aspects?.[0]) ? s.aspects[0] : 180, az = (face + 150) % 360, alt = (sc.hMin + sc.hMax) / 2, el = 27 * D2R;
    const fit = Math.min(3.3, Math.max(1.7, (R * Math.sin(el) + (sc.hMax - sc.hMin) * sc.ex / 2 * Math.cos(el)) / (Math.tan(19 * D2R) * 0.78) / R));
    sc.setMarkers([{ id: 's', lat: s.lat, lon: s.lon, cls: 'top', html: '<span class="v3d-dot"></span>' }]);
    sc.flyTo({ lat: s.lat, lon: s.lon, alt, az, el: 27, dist: R * fit * (noMotion() ? 1 : 1.03) }, 0);
    if (!noMotion()) { sc.flyTo({ dist: R * fit }, 1300); sc.orbit = MINI_SPIN; }
    sc.onUser = () => { clearTimeout(MINI.t); MINI.t = setTimeout(() => { if (MINI.sc === sc) { MINI.sleep = true; miniWake(); } }, 2600); };
    sc.onTap = () => open3dSite(s.id);
    if (typeof IntersectionObserver !== 'undefined') { MINI.io = new IntersectionObserver(es => { MINI.seen = es[es.length - 1].isIntersecting; if (MINI.seen) MINI.sleep = MINI.sleep || !sc.orbit; miniWake(); }); MINI.io.observe(host); }
    miniLight(hr || S.detailData?.days?.[S.day]?.hours?.find(h => h.h === S.hour) || null);
    requestAnimationFrame(() => host.classList.add('on'));
  } catch { if (tok === MINI.tok) { miniEnd(); $('#siteMini')?.classList.add('off'); } }
}

/* ---- Himmel live (Dezember 2026, Idee 10 von Lars): oben auf der Startseite ein ruhiges, echtes 3D-Panorama vom
   Lieblingsstartplatz. Der Blick geht vom Start hinaus in die Startrichtung; das Licht folgt dem Sonnenstand genau jetzt,
   die Wolken kommen aus dem Satellitenbild (Höhe und Dicke aus ICON-CH1), der Wind aus Messstationen und Modell.
   Score und Wind schweben dezent darüber. Für einen anderen Tag zeigt das Bild die beste Stunde dieses Tages (Prognose).
   Bewährte 3D (view3d.js, WebGL1), höchstens 30 Bilder je Sekunde, schläft, wenn niemand hinschaut. Damit es sofort da
   ist, zeigt die Seite zuerst das letzte Bild (gespeichert) und blendet weich ins lebende Bild über. Reine Anzeige. */
const SKY = { sc: null, host: null, id: null, tok: 0, io: null, seen: true, ready: false, key: '', t: 0, sunT: 0, d: null, wsim: null, snapT: 0, eye: null, applying: false, act: Date.now(), idle: false, idleT: 0, lvl: 0, perf: null };
const SKY_R = 12000;                                       // Ausschnitt (m): so weit liegen Wolken und Wind um den Start
const SKY_IDLE = 3 * 60000;                                // so lange ohne Berührung, dann steht das Bild still (Akku)
/** Jede Berührung, jedes Scrollen: das Bild lebt weiter (nach einer Ruhepause wacht es sofort auf). */
function skyTouch() { SKY.act = Date.now(); if (SKY.idle) { SKY.idle = false; skyWake(); } }
for (const e of ['pointerdown', 'keydown', 'wheel', 'scroll']) addEventListener(e, skyTouch, { passive: true, capture: true });
const SKY_DEFAULT = true;                                 // für alle an (Lars 16.12.2026), im Profil abschaltbar
const skyOk = () => S.theme !== 'sun' && store.get('skyLive', SKY_DEFAULT) !== false && miniOk();
/** Welcher Startplatz: selbst gewählt, sonst der erste Favorit, sonst der meistgeflogene, sonst der beste heute. */
function skySite(h) {
  const ok = id => { const s = id && siteById(id); return s && num(s.lat) && num(s.lon) ? s : null; };
  const n = new Map(); for (const f of LB.data?.flights || []) if (f.siteId) n.set(f.siteId, (n.get(f.siteId) || 0) + 1);
  const most = [...n].sort((a, b) => b[1] - a[1])[0]?.[0];
  if (h?.aw) return ok(store.get('skySite')) || ok(h.aw);      // «Eine Antwort»: das Bild zeigt den Startplatz der Antwort
  return ok(store.get('skySite')) || [...S.fav].map(ok).find(Boolean) || ok(most) || ok(h?.site) || null;
}
/** Zeigt das Himmelsbild den Himmel von jetzt? Heute ja; und auch, wenn der Entscheid von selbst auf morgen gesprungen ist
    (abends ist heute vorbei): dann sieht man Abendrot, Sterne und Mond. Wer einen Tag selbst wählt, sieht dessen beste Stunde. */
const skyLive = () => isToday() || (!S.dayPicked && !!S.plan?.dates?.includes(todayKey()));
/** Wann: jetzt (di: Index von heute), sonst die beste Stunde des gewählten Tags. */
function skyWhen(s) {
  const ds = S.plan?.dates || [];
  if (skyLive()) { const di = ds.indexOf(todayKey()); return { live: true, iso: 'now', h: zHour(Date.now()), t: Date.now(), date: ds[di], di }; }
  const date = ds[S.day], h = s.days?.[S.day]?.best?.peak ?? 13, iso = filmIso(date, h);
  return { live: false, iso, h, t: Date.parse(iso), date, di: S.day };
}
/** Nächste Messstation (Wind jetzt), wenn sie nah und frisch genug ist; Höhenunterschied zählt mit. */
function skyStation(s) {
  let best = null, bk = 1e9;
  for (const st of S.plan?.stations || []) {
    if (!num(st.wind) || !num(st.lat) || (st.age ?? 0) > 70) continue;
    const km = haversineKm(s.lat, s.lon, st.lat, st.lon), k = km + Math.abs((st.alt ?? s.alt) - s.alt) / 180;
    if (km < 14 && k < bk) { bk = k; best = st; }
  }
  return best;
}
/** Die Zahlen über dem Bild: Score der Stunde, Wind (gemessen oder Prognose am Start), Wolkenbasis. */
function skyHudHtml(s, w) {
  const di = w.di ?? S.day, day = s.days?.[di], i = num(w.h) ? w.h - S.plan.h0 : -1, sc = day?.scores?.[i];
  const score = num(sc) && !(w.live && AFC3D.sunAt(Date.now(), s.lat, s.lon).elev < -3) ? sc : null;   // nach der Dämmerung keine Flugzahl
  const st = w.live ? skyStation(s) : null, d = SKY.id === s.id && SKY.d && SKY.key.endsWith(w.iso) ? SKY.d : null;
  let wind = '';
  if (st) wind = `<span class="sky-n" title="Gemessen ${esc(st.name)}, vor ${st.age ?? 0} min"><i class="sky-ar" style="--d:${(st.dir ?? 0) + 180}deg" aria-hidden="true"></i><b>${Math.round(st.wind)}</b> km/h ${dirLabel(st.dir)}${num(st.gust) && st.gust >= st.wind + 4 ? `<small>Böen ${Math.round(st.gust)}</small>` : ''}</span>`;
  else if (d) { const v = windAtAlt(d, s.lat, s.lon, s.alt); if (v) { const kmh = Math.hypot(v[0], v[1]), from = (Math.atan2(-v[0], -v[1]) / D2R + 360) % 360; wind = `<span class="sky-n" title="Wind am Start laut Prognose"><i class="sky-ar" style="--d:${from + 180}deg" aria-hidden="true"></i><b>${Math.round(kmh)}</b> km/h ${dirLabel(from)}</span>`; } }
  const cb = (S.plan.region?.days?.[di]?.hours || []).find(x => x.h === w.h)?.cb;
  const base = num(cb) && (!day?.sky || day.sky.cloud > 5) ? `<span class="sky-n">Basis <b>${Math.round(cb / 50) * 50}</b> m</span>` : '';
  const when = w.live ? '<i class="sky-live-dot" aria-hidden="true"></i>jetzt' : `${esc(dayName(S.day))} ${w.h} Uhr`;
  return `<button type="button" class="sky-where" data-act="skypick" aria-label="Startplatz fürs Himmelsbild wählen (jetzt ${esc(nm(s))})"><b>${esc(nm(s))}</b><span>${when}</span><svg viewBox="0 0 24 24" width="13" height="13" aria-hidden="true"><path d="M6 9l6 6 6-6" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg></button>
    <button type="button" class="sky-nums" data-act="site" data-id="${esc(s.id)}" aria-label="${esc(nm(s))} öffnen">${score != null ? `<span class="sky-sc s-${cls(score)}">${score}</span>` : ''}${wind}${base}</button>`;
}
/* ---- Gemerkte Bilder (Dezember 2026, «nirgends ein Standbild»): je Startplatz und Licht (Tag, Dämmerung, Nacht) ein kleines
   Bild, damit beim Öffnen sofort der richtige Himmel steht und nie ein Nachtbild am Mittag. Höchstens 6 Bilder (je rund 20 KB). */
const SKY_SNAPS = 6, SKY_SNAP_AGE = 36 * 3600000;
/** Licht eines Moments am Startplatz: 'd' Tag, 't' Dämmerung, 'n' Nacht. */
function skyLight(s, t) { const e = AFC3D.sunAt(t, s.lat, s.lon).elev; return e > 8 ? 'd' : e > -4 ? 't' : 'n'; }
function skySnapGet(s, t) {
  if (!window.AFC3D || !s) return null;
  const all = store.get('skySnaps', {}), k = s.id + '|' + skyLight(s, t), x = all[k];
  return x?.url && Date.now() - (x.at || 0) < SKY_SNAP_AGE ? x : null;
}
function skySnapPut(s, t, url) {
  const all = store.get('skySnaps', {});
  all[s.id + '|' + skyLight(s, t)] = { url, at: Date.now() };
  const ks = Object.keys(all).sort((a, b) => all[b].at - all[a].at);
  for (const k of ks.slice(SKY_SNAPS)) delete all[k];
  store.set('skySnaps', all);
  store.del('skySnap');                                    // alte Form (ein Bild für alles)
}
/** Gemerktes Bild als <img>: setzt sich in den ersten Sekunden ganz sacht (kleiner Zoom), damit nie ein starres Standbild
    steht, bis das lebende Bild weich darüber blendet. */
const skySnapImg = x => `<img class="sky-snap" src="${x.url}" alt="" aria-hidden="true" decoding="async">`;
/**
 * Gleich beim Zeichnen der Startseite alles fürs Himmelsbild anstossen, was nur Netz braucht: Gelände, Prognose der Stunde,
 * Wolken und die Kacheln der echten Welt. Bisher begann das erst nach dem Auftakt (rund 1,9 s) und lief nacheinander;
 * jetzt liegt beim Aufbau der Szene meist schon alles bereit. Ergebnis: SKY.pre = { key, d (Promise der Daten), c (Wolken) }.
 */
function skyPrefetch(s) {
  if (!s || !window.AFC3D?.supported()) return;
  const w = skyWhen(s), key = s.id + '|' + (w.live ? nowKey() : '') + '|' + w.iso;
  if (SKY.pre?.key === key) return;
  const reg = regFor(s.lat, s.lon) || REG.id, same = reg === REG.id;
  thermalGrid(reg).catch(() => {});
  const fa = skyFace(s) * D2R, ahead = 2500, la = s.lat + Math.cos(fa) * ahead / 111320, lo = s.lon + Math.sin(fa) * ahead / (111320 * Math.cos(s.lat * D2R));
  try { const W = window.AFCWelt?.shared(undefined, la, lo); if (W?.covers(la, lo)) W.prefetch(la, lo, Math.min(SKY_R, 4000), 6, 6000).catch(() => {}); } catch { /* ohne echte Welt: Relief */ }
  if (!same) { SKY.pre = null; return; }                    // andere Region: Daten holt skyApply nach dem Wechsel
  const d = thermalData(w.iso).catch(() => null);
  SKY.pre = { key, d, c: d.then(dd => lookClouds(w, dd, s)).catch(() => null) };
}
/** Bühne für das lebende Bild im Kopf der Tagesaussage (die Zeichenfläche selbst hängt skyMount ein). */
function skyHeroHtml(h) {
  if (!skyOk() || !S.plan) return '';
  const s = skySite(h);
  if (!s) return '';
  const w = skyWhen(s), snap = !(SKY.ready && SKY.id === s.id) && skySnapGet(s, w.t);
  if (!(SKY.ready && SKY.id === s.id)) skyPrefetch(s);
  return `<div class="sky-slot" id="skySlot" data-id="${esc(s.id)}">${snap ? skySnapImg(snap) : ''}</div><div class="sky-hud">${skyHudHtml(s, w)}</div>`;
}
/** Tempo prüfen (die ersten Sekunden): schafft das Gerät das lebende Bild nicht flüssig, wird es zuerst ruhiger (weniger
    Windkörner, 20 Bilder je Sekunde), sonst ein stehendes Bild (echtes Licht und echte Wolken, nur ohne Bewegung).
    Das Ergebnis gilt zwei Wochen für dieses Gerät. store 'skyPerf' = { v: 'ok' | 'calm' | 'still' | 'off', at }. */
function skyPerfLvl() {
  const p = store.get('skyPerf');
  if (p?.v === 'off') return -1;
  return p && Date.now() - (p.at || 0) < 14 * 864e5 ? ({ calm: 1, still: 2 })[p.v] || 0 : 0;
}
function skyPerf(sc, ts) {
  const P = SKY.perf;
  if (!P || P.done || !SKY.ready || SKY.sc !== sc) return;
  const dt = P.last ? ts - P.last : 0; P.last = ts;
  if (dt <= 0 || dt > 400) return;                         // Pause (Schlaf, Hintergrund) zählt nicht
  P.n++; P.t += dt;
  if (P.t < 4000) return;
  const fps = P.n * 1000 / P.t; P.n = 0; P.t = 0;
  if (fps >= 20) { P.done = true; if (!SKY.lvl) store.set('skyPerf', { v: 'ok', at: Date.now() }); return; }
  SKY.lvl++;
  store.set('skyPerf', { v: SKY.lvl >= 2 ? 'still' : 'calm', at: Date.now() });
  skyLevel(sc);
  if (SKY.lvl >= 2) P.done = true;
}
/** Stufe anwenden: 1 = ruhiger, 2 = stehendes Bild. */
function skyLevel(sc) {
  if (SKY.lvl >= 1) { sc.o.fps = Math.min(sc.o.fps || 30, 20); if (SKY.wsim) SKY.wsim.calm = true; }
  if (SKY.lvl >= 2) sc.still = true;
  sc.invalidate();
}
/** Platz machen für die grosse 3D-Ansicht (Grafikspeicher auf dem iPhone): das Bild bleibt als Foto stehen, die Szene geht.
    Ist das Fenster wieder zu, baut skyMount sie neu auf (die Kacheln liegen dann schon im Speicher des Browsers). */
function skyPark() {
  if (!SKY.sc) return;
  const slot = $('#skySlot'), s = slot && siteById(slot.dataset.id), snap = s && skySnapGet(s, skyWhen(s).t);
  skyEnd();
  if (!slot) return;
  slot.classList.remove('on');
  if (snap && !slot.querySelector('.sky-snap')) slot.insertAdjacentHTML('beforeend', skySnapImg(snap));
}
function skyEnd() {
  SKY.tok++; clearTimeout(SKY.t); clearTimeout(SKY.idleT); clearTimeout(SKY.snapT); SKY.io?.disconnect();
  SKY.sc?.destroy(); SKY.host?.remove();
  Object.assign(SKY, { sc: null, host: null, id: null, io: null, ready: false, key: '', d: null, wsim: null, eye: null, applying: false, perf: null });
}
/** Schlafen, solange niemand hinschaut: anderer Reiter, weggescrollt, App im Hintergrund, ein Fenster darüber,
    oder drei Minuten lang keine Berührung (dann bleibt das letzte Bild stehen, bis der Finger wieder kommt). */
function skyWake() {
  const sc = SKY.sc;
  clearTimeout(SKY.idleT);
  if (!sc) return;
  const rest = SKY_IDLE - (Date.now() - SKY.act);
  SKY.idle = rest <= 0 && !sc.pov?.held;
  const quiet = SKY.idle || !SKY.seen || document.hidden || S.tab !== 'decide' || RUHIG() || !SKY.host?.isConnected || [...document.querySelectorAll('dialog')].some(d => d.open);
  if (quiet) { sc.sleep = true; return; }
  if (sc.sleep) { sc.sleep = false; sc.invalidate(); }
  SKY.idleT = setTimeout(skyWake, Math.max(1000, rest + 50));
  if (Date.now() - SKY.sunT > 60000) skyApply();       // das Licht wandert mit: jede Minute nachführen
}
/** Startrichtung: Mitte aller Richtungen, in die der Startplatz schaut (Kreismittel), sonst Süden. */
function skyFace(s) {
  const as = (s.aspects || []).filter(num);
  if (!as.length) return 180;
  const x = as.reduce((a, d) => a + Math.sin(d * D2R), 0), y = as.reduce((a, d) => a + Math.cos(d * D2R), 0);
  return Math.hypot(x, y) < 0.3 ? as[0] : (Math.atan2(x, y) / D2R + 360) % 360;
}
/** Blick vom Start hinaus: etwas hinter und über dem Startplatz, in Startrichtung. Die Neigung richtet sich nach dem Gelände:
    die Bergkette am Horizont steht auf gut einem Drittel der Bildhöhe, darunter liegt das Tal. */
function skyEye(sc, s) {
  const face = skyFace(s), a = face * D2R, back = 70, kLo = 111320 * Math.cos(s.lat * D2R);
  const lat = s.lat - Math.cos(a) * back / 111320, lon = s.lon - Math.sin(a) * back / kLo;
  const alt = Math.max(sc.ground(lat, lon) ?? 0, sc.ground(s.lat, s.lon) ?? 0) + 90, fov = 50;
  let top = -30;
  for (let d = 500; d <= 32000; d *= 1.15) for (const dy of [-14, 0, 14]) {
    const b = (face + dy) * D2R, gh = sc.ground(lat + Math.cos(b) * d / 111320, lon + Math.sin(b) * d / kLo);
    if (num(gh)) top = Math.max(top, Math.atan2(gh - alt, d) / D2R);
  }
  // Tag: die Berge füllen das Bild bis gut zur Hälfte. Nacht: der Blick hebt sich, gut die Hälfte Himmel (da sind die Sterne)
  // pMax: so weit darf sich der Blick nachts für den Mond heben, dass die Bergkette noch über den Zahlen steht (bei 70 % der Höhe)
  const tf = Math.tan(fov / 2 * D2R), pDay = Math.min(6, Math.max(-14, top - Math.atan(0.28 * tf) / D2R)), pNight = Math.min(22, Math.max(-6, top + Math.atan(0.12 * tf) / D2R));
  const E = { lat, lon, alt, yaw: face, face, pitch: pDay, pDay, pNight, pMax: Math.min(26, Math.max(pNight, top + Math.atan(0.4 * tf) / D2R)), fov, fog: 26000 };
  const A = skyNightAim(sc, E); E.yaw = A.yaw; E.pitch = A.pitch;
  return E;
}
/** Nachts sucht das Himmelsbild den Mond: es dreht sich höchstens 70° zur Seite und hebt sich höchstens bis pMax (die
    Bergkette bleibt über den Zahlen). Der Mond kommt ins obere Bild, nie hinter die Schlagzeile, gern etwas rechts der
    Mitte; geht das nicht, bleibt der Blick in Startrichtung. Zurück kommen Richtung und Neigung, in der Dämmerung gleitend
    zwischen Tag- und Nachtblick. */
function skyNightAim(sc, E) {
  const n = lookNight(sc), base = { yaw: E.face, pitch: E.pDay + (E.pNight - E.pDay) * n }, m = sc.moon?.();
  if (!m || n <= 0 || m.alt < 0.5) return base;
  const tv = Math.tan(E.fov / 2 * D2R), th = tv * (sc.w || 1) / Math.max(1, sc.h || 1), d = ((m.az - E.face + 540) % 360) - 180;
  const rects = skyTextRects(), rm = 0.045, ca = Math.cos(m.alt * D2R), sa = Math.sin(m.alt * D2R), pMax = Math.max(E.pNight, E.pMax ?? E.pNight);
  let best = null;
  for (let p = E.pNight; p <= pMax + 0.01; p += 0.5) {
    const cp = Math.cos(p * D2R), sp = Math.sin(p * D2R);
    for (let t = -70; t <= 70; t += 1) {
      // Lage des Monds im Bild (0 links/oben, 1 rechts/unten) bei Drehung t und Neigung p, wie die Kamera der Szene rechnet
      const f = (d - t) * D2R, z = Math.cos(f) * ca * cp + sa * sp;
      if (z < 0.2) continue;
      const x = 0.5 + Math.sin(f) * ca / z / th / 2, y = 0.5 - (sa * cp - Math.cos(f) * ca * sp) / z / tv / 2;
      if (x < 0.12 || x > 0.85 || y < 0.08 || y > 0.6) continue;
      if (rects.some(q => x > q.x0 - rm && x < q.x1 + rm && y > q.y0 - rm && y < q.y1 + rm)) continue;
      const k = Math.abs(t) + 1.5 * (p - E.pNight) + 10 * Math.abs(x - 0.62) + 4 * Math.max(0, y - 0.4);   // wenig drehen und heben
      if (!best || k < best.k) best = { k, t, p };
    }
  }
  return best ? { yaw: E.face + best.t * n, pitch: E.pDay + (best.p - E.pDay) * n } : base;
}
/** Zeilen der Schlagzeile über dem Himmelsbild als Anteile der Bildfläche (x0, x1, y0, y1; 0 links und oben). */
function skyTextRects() {
  const st = SKY.host?.getBoundingClientRect(), h2 = SKY.host?.closest('.hl-hero')?.querySelector('h2');
  if (!st?.width || !st.height || !h2) return [];
  const r = document.createRange(); r.selectNodeContents(h2);
  return [...r.getClientRects()].filter(q => q.width > 2).map(q => ({ x0: (q.left - st.left) / st.width, x1: (q.right - st.left) / st.width, y0: (q.top - st.top) / st.height, y1: (q.bottom - st.top) / st.height }));
}
/** Wie sehr es Nacht ist: 0 bis 3° Sonne unter dem Horizont, 1 ab 9° darunter. */
function lookNight(sc) { const e = sc?.sun?.elev ?? 30; return Math.min(1, Math.max(0, (-e - 3) / 6)); }
async function skyMount(h) {
  const slot = $('#skySlot');
  if (!slot) { if (!skyOk() || RUHIG()) skyEnd(); else skyWake(); return; }   // Pilotenansicht: die Karte ist die Startseite
  const s = siteById(slot.dataset.id);
  if (!s) return;
  if (SKY.host && SKY.id === s.id) {
    slot.prepend(SKY.host);
    if (SKY.ready) { slot.classList.add('on'); slot.querySelector('.sky-snap')?.remove(); }
    skyObserve(); skyWake(); skyLater(skyApply); return;
  }
  // Während dem Auftakt beim Öffnen noch nicht aufbauen: das Einrichten der 3D-Szene blockiert kurz und liesse die Animation
  // ruckeln. Bis dahin steht das zuletzt gespeicherte Bild (sky-snap) im Fenster.
  // Nur noch den bewegten Teil abwarten (Zahlen zählen hoch, rund 0,6 s), nicht mehr die ganzen 1,6 s; geprüft wird alle 100 ms.
  if (!noMotion() && (!S.shown || performance.now() < (S.liveAt || 0) + 650)) { clearTimeout(SKY.waitT); SKY.waitT = setTimeout(() => skyMount(h), 100); return; }
  skyEnd();
  const tok = SKY.tok;
  SKY.id = s.id; SKY.act = Date.now(); SKY.gl = null; SKY.glT = null;
  const host = SKY.host = document.createElement('div');
  host.className = 'sky-stage'; slot.prepend(host);
  if (!onMap()) regTo(s.lat, s.lon);                       // auf der Karte entscheidet deren Mitte
  try {
    const g = await thermalGrid(regFor(s.lat, s.lon) || REG.id);
    if (tok !== SKY.tok) return;
    const phone = innerWidth < 700;
    const sc = SKY.sc = new AFC3D.Scene(host, g, { look: true, twilight: true, fps: phone ? 30 : 40, weltWait: 4500, weltCap: phone ? 220 : 420 });
    const lvl = skyPerfLvl(); SKY.lvl = Math.max(0, lvl); SKY.perf = lvl < 0 || noMotion() || SKY.lvl >= 2 ? null : { n: 0, t: 0, last: 0, done: false };
    sc.still = noMotion(); sc.calm = calmOn(); sc.cloudsOn = true; sc.glow = sc._glow = 0;
    if (SKY.lvl) skyLevel(sc);
    sc.namesOn = false;                                    // ruhig: keine Ortsnamen im Panorama
    sc.sky = { top: [0.19, 0.40, 0.74], bot: [0.70, 0.81, 0.92] };   // etwas tieferes Blau als in der Karte: ein Himmel zum Anschauen
    // Mitte der Szene etwas vor dem Start (in Startrichtung): Wind und Wolken liegen dort, wohin der Blick geht
    const fa = skyFace(s) * D2R, ahead = 2500;
    sc.setArea({ lat: s.lat + Math.cos(fa) * ahead / 111320, lon: s.lon + Math.sin(fa) * ahead / (111320 * Math.cos(s.lat * D2R)), radius: SKY_R, n: 121 });
    sc.setSnow(SNOW.data, new Date(skyWhen(s).t).getMonth());
    sc.canvas.setAttribute('aria-label', `Himmel über ${s.name} als 3D-Bild: Licht, Wolken und Wind ${skyLive() ? 'jetzt' : 'zur besten Stunde'}. Seitlich ziehen schaut dich um, antippen zeigt den Blick vom Start.`);
    SKY.eye = skyEye(sc, s); sc.setPov(SKY.eye);
    sc.onTap = () => pvOpen(s.id);                         // antippen: am Start stehen und hinausschauen
    // ganz sachtes Atmen des Blicks (ein paar Grad hin und her), damit das Bild lebt, ohne zu unterhalten
    sc.onFrame = ts => {
      skyPerf(sc, ts);
      const lv = lv3Frame(sc, ts, liveOn() && skyLive()), E = SKY.eye;   // Live-Piloten fliegen mit
      if (!E || sc.still || !sc.pov || sc.pov.held) return lv;
      const k = Math.min(1, Math.max(0, ts - (SKY.glT ?? ts)) / 2500); SKY.glT = ts;   // neue Richtung (Mond, Nacht): weich hingleiten, nicht springen
      SKY.gl = SKY.gl ? { y: SKY.gl.y + (((E.yaw - SKY.gl.y + 540) % 360) - 180) * k, p: SKY.gl.p + (E.pitch - SKY.gl.p) * k } : { y: E.yaw, p: E.pitch };
      sc.pov.yaw = SKY.gl.y + Math.sin(ts / 21000) * 3.2; sc.pov.pitch = SKY.gl.p + Math.sin(ts / 33000) * 0.8; return true;
    };
    lv3Data(sc);
    const show = () => {
      if (SKY.sc !== sc || SKY.ready) return;
      SKY.eye = skyEye(sc, s); sc.setPov({ ...SKY.eye, yaw: sc.pov?.yaw ?? SKY.eye.yaw });   // jetzt mit den genauen Höhen der echten Welt
      SKY.ready = true;
      if (!SKY.timed) { SKY.timed = true; useSpeed('himmel', performance.now()); useRuck('himmel', () => S.tab === 'decide'); }   // ab Öffnen der App, einmal je Start
      const sl = SKY.host?.parentElement;
      sl?.classList.add('on');
      setTimeout(() => sl?.querySelector('.sky-snap')?.remove(), 900);
      setTimeout(() => skySnap(sc, s.id), 2500);
    };
    sc.onWelt = ok => { if (ok) setTimeout(show, 250); };
    if (!sc.W) setTimeout(show, 400);                      // ausserhalb der echten Welt: gleich das Relief zeigen
    setTimeout(show, 6000);                                // nie ewig auf Kacheln warten
    skyObserve();
    await skyApply();
    skyWake();
  } catch { if (tok === SKY.tok) { skyEnd(); $('#skySlot')?.classList.add('off'); } }
}
/** Schwere Arbeit fürs Himmelsbild erst, wenn die Antwort auf den Fingertipp schon gezeichnet ist (Tag wechseln soll sofort
    reagieren; das Bild zieht einen Augenblick später nach). */
function skyLater(f) {
  clearTimeout(SKY.laterT);
  const go = () => requestAnimationFrame(() => setTimeout(f, 0));
  SKY.laterT = setTimeout(() => (window.requestIdleCallback ? requestIdleCallback(go, { timeout: 400 }) : go()), 280);
}
function skyObserve() {
  if (typeof IntersectionObserver === 'undefined' || !SKY.host) return;
  SKY.io?.disconnect();
  SKY.io = new IntersectionObserver(es => { SKY.seen = es[es.length - 1].isIntersecting; skyWake(); });
  SKY.io.observe(SKY.host);
}
/** Licht, Wolken und Wind für den Moment setzen (heute jetzt, sonst beste Stunde). Wolken und Wind nur bei neuer Stunde neu. */
async function skyApply() {
  const sc = SKY.sc, s = siteById(SKY.id);
  if (!sc || !s || SKY.applying) return;
  const w = skyWhen(s), tok = SKY.tok;
  SKY.sunT = Date.now();
  sc.setSun(AFC3D.sunAt(w.live ? Date.now() : w.t, s.lat, s.lon));
  const E = SKY.eye;
  if (E?.pNight != null) {                                  // in der Dämmerung hebt sich der Blick langsam zum Sternenhimmel (und dreht sich zum Mond)
    const A = skyNightAim(sc, E), p = A.pitch, y = A.yaw;
    if (Math.abs(p - E.pitch) > 0.05 || Math.abs(y - E.yaw) > 0.05) { E.pitch = p; E.yaw = y; if (sc.pov && !sc.pov.held && sc.still) sc.setPov({ ...E }); }
  }
  const key = s.id + '|' + (w.live ? nowKey() : '') + '|' + w.iso;
  if (key === SKY.key && Date.now() - SKY.at < 10 * 60000) return;
  SKY.applying = true;
  try {
    const pre = SKY.pre?.key === key ? SKY.pre : null;      // schon beim Zeichnen angestossen (skyPrefetch)
    let d = null; try { d = await (pre ? pre.d : thermalData(w.iso)); } catch { d = null; }
    if (tok !== SKY.tok || SKY.sc !== sc) return;
    SKY.d = d; SKY.key = key; SKY.at = Date.now();
    const c = (pre && await pre.c) || await lookClouds(w, d, s);   // jetzt aus dem Satelliten, sonst die Prognose
    if (tok !== SKY.tok || SKY.sc !== sc) return;
    sc.setClouds(c, noMotion() || !SKY.ready ? 1 : 1500);
    SKY.fog = c?.fog ?? 0;
    // Wind: feine Fäden am Gelände, wie in der 3D-Ansicht, nur weniger und ruhiger (nachts nicht: im Dunkeln sähen sie aus wie Lichter)
    if (d && window.AFCMotion && sc.sun.elev > -5) {
      if (SKY.wsim && sc.streaks.get('wind')?.sim === SKY.wsim) SKY.wsim.setField(windSampler(d));
      else { SKY.wsim = AFCMotion.wind(sc, windSampler(d), { n: innerWidth < 700 ? 3500 : 5000, calm: calmOn() || SKY.lvl >= 1, glow: false, R: 4500, plain: true }); sc.setStreaks('wind', SKY.wsim); }
      SKY.wsim.under = SKY.fog || 0;
      if (!wnCovers(sc.c.lat, sc.c.lon, sc.R * 0.5)) wnEnsure(sc.c.lat, sc.c.lon, sc.R * 0.5).then(ok => { if (ok && SKY.sc === sc && SKY.wsim && SKY.d) SKY.wsim.setField(windSampler(SKY.d)); });
    } else { sc.setStreaks('wind', null); SKY.wsim = null; }
    // Zahlen nachführen (Wind aus der Prognose braucht die Daten)
    const hud = $('.sky-hud'); if (hud && $('#skySlot')?.dataset.id === s.id) hud.innerHTML = skyHudHtml(s, w);
    sc.invalidate();
  } finally { SKY.applying = false; }
}
/** Letztes Bild klein merken: beim nächsten Öffnen ist der Himmel sofort da, bis das lebende Bild übernimmt. */
function skySnap(sc, id) {
  if (SKY.sc !== sc || !sc.welt && sc.W) return;
  const prev = sc.onDraw;
  sc.onDraw = () => {
    sc.onDraw = prev; prev?.();
    try {
      const cv = sc.canvas, k = Math.min(1, 520 / cv.width), c2 = document.createElement('canvas');
      c2.width = Math.round(cv.width * k); c2.height = Math.round(cv.height * k);
      c2.getContext('2d').drawImage(cv, 0, 0, c2.width, c2.height);
      const st = siteById(id); if (st) skySnapPut(st, skyWhen(st).t, c2.toDataURL('image/jpeg', 0.72));
    } catch { /* voll oder nicht lesbar: egal */ }
  };
  sc.invalidate();
  clearTimeout(SKY.snapT); SKY.snapT = setTimeout(() => skySnap(sc, id), 10 * 60000);
}
/** Startplatz fürs Himmelsbild wählen: Favoriten, der beste heute, oder automatisch. */
function skyPick() {
  const cur = store.get('skySite') || '', h = headlineFor(S.day), seen = new Set();
  const opts = [...S.fav, h.site].map(siteById).filter(s => s && num(s.lat) && !seen.has(s.id) && seen.add(s.id));
  const row = (id, t, sub) => `<button type="button" class="sky-opt" data-act="skyset" data-id="${esc(id)}" aria-pressed="${cur === id}"><b>${esc(t)}</b>${sub ? `<span>${esc(sub)}</span>` : ''}</button>`;
  dlg('#msgDlg', `<div class="dlg-in"><div class="dlg-h"><h2 id="msgDlgT">Himmel über …</h2><button class="x-btn" type="button" data-act="closemsg" aria-label="Schliessen">×</button></div>
    <p class="fine" style="margin-top:0">Welcher Startplatz oben auf der Startseite zu sehen ist.</p>
    <div class="sky-opts">${row('', 'Automatisch', S.fav.size ? 'dein erster Favorit' : 'dein meistgeflogener oder der beste Start')}${opts.map(s => row(s.id, nm(s), `${s.alt} m${S.fav.has(s.id) ? ' · Favorit' : ' · bester Start ' + dayName(S.day).toLowerCase()}`)).join('')}</div>
    <p class="fine">Weitere Startplätze mit dem Stern als Favorit merken. Das Bild lässt sich unter Einstellungen › Darstellung ausschalten.</p></div>`);
}
function skySet(id) {
  if (id) store.set('skySite', id); else store.del('skySite');
  closeDlg($('#msgDlg'));
  if (S.tab === 'decide') renderDecide();
}

/** Wolken für einen Moment: jetzt aus dem Satelliten (Höhe und Dicke aus ICON-CH1), sonst die Prognose. */
async function lookClouds(w, d, s) {
  let c = null;
  if (w.live) { try { const st = await satClouds(false), c3 = await ichClouds(st.info?.vis || 'now'); c = cloudsSat(st, c3, d, s.lat, s.lon); } catch { c = null; } }
  if (!c) { const c3 = await ichClouds(w.iso).catch(() => null); c = c3 ? cloudsIch(c3, d, s.lat, s.lon) : cloudsFor(d, s.lat, s.lon, null); }
  return c;
}

/* ---- Blick vom Start (Dezember 2026, Lars: «man klickt auf den Startplatz und sieht, wie es aussieht, wenn man gleich starten
   will, wie eine Webcam aus der Sicht des Piloten»). Bildschirmfüllend, wie eine Webcam auf einem Mast knapp hinter dem Start:
   Blick in Startrichtung, echte 3D-Welt ohne Überhöhung. Licht, Wolken und Wind von jetzt (oder der gewählten Stunde), ein
   Windsack am Start und in Worten, ob der Wind von vorne, seitlich oder von hinten kommt. Umschauen mit dem Finger, zoomen mit
   zwei Fingern, die Zeit mit dem Regler. Reine Anzeige: entscheiden tut die Pilotin oder der Pilot vor Ort. */
const PV = { sc: null, id: null, tok: 0, h: null, d: null, act: 0, sockAt: null, key: '', applying: false, again: false, eye: null, ready: false, clock: 0, wind: null, sockT: 0, arT: 0, fovT: 0, ar: null, t: 0 };
// Kamera wie eine Webcam auf einem Mast am Start: 6 m hinter dem Startpunkt, 12 m über Boden; so liegt der Starthang im Bild,
// ohne das Bild zu füllen. Nicht weiter hinten: dort stehen oft Bergstation, Beizli oder Hotel, und die Kamera stünde im Dach.
const PV_EYE = { back: 6, up: 12, hfov: 64 }, PV_IDLE = 120000;
/** Blickwinkel wie eine Webcam: rund 64° in der Breite. Hochkant (Handy) wird es enger (gut 40°, umschauen mit dem Finger),
    quer breiter (bis gut 80°). Zurück kommt der Winkel in der Höhe, den die Szene braucht. */
function pvFov(sc) {
  const c = sc?.canvas, r = c && c.clientHeight ? c.clientWidth / c.clientHeight : 0.6;
  return Math.min(80, Math.max(48, 2 * Math.atan(Math.tan(PV_EYE.hfov / 2 * D2R) / r) / D2R));
}
/** Welche Zeit: heute ohne Regler jetzt (live), sonst die Stunde vom Regler, aus dem Startplatz-Fenster oder die beste. */
function pvWhen(s) {
  const date = S.plan?.dates?.[S.day];
  if (PV.h == null && isToday()) return { live: true, iso: 'now', h: nowHourToday(), x: null, t: Date.now(), date };
  const x = PV.h ?? (S.site === s.id && num(S.hour) ? S.hour : s.days?.[S.day]?.best?.peak ?? 13), h = Math.min(20, Math.max(6, Math.round(x)));
  return { live: false, iso: filmIso(date, h), h, x, t: Date.parse(filmIso(date, Math.floor(x))) + (x % 1) * 3600e3, date };
}
/** Stundenwerte des Startplatzes (Details, falls geladen). */
function pvHour(s, h) {
  const det = S.detailData?.site?.id === s.id ? S.detailData : S.detail.get(`${S.level}:${s.id}`)?.data;
  return det?.days?.[S.day]?.hours?.find(x => x.h === h) || null;
}
/** Wo unten die Zahlen beginnen, als Anteil der Bildhöhe (mit Luft). Solange die Quelle des Winds noch fehlt, etwas
    mehr Luft: dann kommt noch eine Zeile dazu. */
function pvFloor(sc) {
  const c = sc?.canvas, u = $('#pvDlg .pv-ui');
  if (!c || !u || !c.clientHeight) return 0.74;
  const r = c.getBoundingClientRect(), top = u.getBoundingClientRect().top - r.top - (u.querySelector('.pv-src') ? 12 : 34);
  return Math.min(0.86, Math.max(0.58, top / r.height));
}
/** Kamera wie eine Webcam hinter dem Start; geneigt so, dass die Bergkette auf gut einem Drittel der Bildhöhe steht.
    Dazu der Platz für den Windsack: links im Bild, so nah wie möglich und ganz über den Zahlen. Auf steilen Starts neigt
    sich die Kamera dafür etwas mehr nach unten (höchstens 9°), sonst stünde der Windsack hinter den Zahlen. */
function pvEye(sc, s) {
  const face = skyFace(s), a = face * D2R, kLo = 111320 * Math.cos(s.lat * D2R), fov = pvFov(sc);
  const lat = s.lat - Math.cos(a) * PV_EYE.back / 111320, lon = s.lon - Math.sin(a) * PV_EYE.back / kLo;
  const g0 = sc.ground(lat, lon), g1 = sc.ground(s.lat, s.lon), gm = Math.max(num(g0) ? g0 : -1e9, num(g1) ? g1 : -1e9, -1e8) + PV_EYE.up;
  const alt = gm > -1e7 ? gm : s.alt + PV_EYE.up;
  let top = -40;
  for (let d = 250; d <= 32000; d *= 1.15) for (const dy of [-18, 0, 18]) {
    const b = (face + dy) * D2R, gh = sc.ground(lat + Math.cos(b) * d / 111320, lon + Math.sin(b) * d / kLo);
    if (num(gh)) top = Math.max(top, Math.atan2(gh - alt, d) / D2R);
  }
  const tv = Math.tan(fov / 2 * D2R), p0 = Math.min(4, Math.max(-24, top - Math.atan(0.3 * tv) / D2R));
  const c = sc.canvas, r = c?.clientHeight ? c.clientWidth / c.clientHeight : 0.6, hf = 2 * Math.atan(tv * r) / D2R, side = hf * 0.28;
  const sa = (face - side) * D2R, th = Math.atan((pvFloor(sc) - 0.5) * 2 * tv) / D2R;
  let sock = null;
  for (let d = 14; d <= 46; d += 4) {
    const la = lat + Math.cos(sa) * d / 111320, lo = lon + Math.sin(sa) * d / kLo, g = sc.ground(la, lo);
    if (!num(g)) continue;
    // Fuss des Windsacks genau auf der Kante über den Zahlen: so weit darf die Kamera höchstens nach oben schauen
    const need = th - Math.atan2(alt - g, d * Math.cos(side * D2R)) / D2R, extra = Math.max(0, p0 - need);
    const k = Math.min(extra, 9) + Math.max(0, extra - 9) * 4 + d * 0.12;   // lieber nah und gross, aber nicht um jeden Preis geneigt
    if (!sock || k < sock.k) sock = { la, lo, g, k, extra };
  }
  const pitch = sock ? Math.max(-28, p0 - Math.min(9, sock.extra)) : p0;
  return { lat, lon, alt, yaw: face, pitch, fov, fog: 26000, sock };
}
/** Station für den Wind am Start: frisch, nah und auf ähnlicher Höhe (eine Talstation misst den Talwind, nicht den am Start). */
function pvStation(s) {
  let best = null, bk = 1e9;
  for (const st of S.plan?.stations || []) {
    if (!num(st.wind) || !num(st.lat) || (st.age ?? 0) > 70 || Math.abs((st.alt ?? s.alt) - s.alt) > 600) continue;
    const km = haversineKm(s.lat, s.lon, st.lat, st.lon), k = km + Math.abs((st.alt ?? s.alt) - s.alt) / 180;
    if (km < 12 && k < bk) { bk = k; best = st; }
  }
  return best;
}
/** Wind am Start: jetzt gemessen (passende frische Station), sonst Prognose der Stunde, sonst Modell. */
function pvWind(s, w) {
  const hr = pvHour(s, w.h), st = w.live ? pvStation(s) : null;
  if (st) return { kmh: st.wind, gust: num(st.gust) ? st.gust : st.wind, from: st.dir ?? 0, src: `gemessen ${st.name}, vor ${st.age ?? 0} min`, hr: null };
  if (hr && num(hr.speed) && num(hr.dir)) return { kmh: hr.speed, gust: num(hr.gust) ? hr.gust : hr.speed, from: hr.dir, src: 'Prognose am Start', hr };
  const v = PV.d ? windAtAlt(PV.d, s.lat, s.lon, s.alt) : null;
  if (v) { const kmh = Math.hypot(v[0], v[1]); return { kmh, gust: kmh, from: (Math.atan2(-v[0], -v[1]) / D2R + 360) % 360, src: 'Modell am Start', hr: null }; }
  return null;
}
/** Wie der Wind zum Start steht (gleiche Regel wie im Unterricht): von vorne, Seitenwind links/rechts, Rückenwind, fast still. */
function pvRel(s, W) {
  const face = skyFace(s), as = (s.aspects || []).filter(num), rel = ((W.from - face + 540) % 360) - 180;
  const wd = W.hr && num(W.hr.wd) ? W.hr.wd : Math.min(...(as.length ? as : [face]).map(a => Math.abs(((W.from - a + 540) % 360) - 180)));
  const tail = (W.hr && (W.hr.tail || 0) > 3) || wd > 100, side = !tail && wd > 45, calm = W.kmh < 4;
  return { rel, calm, tail, side, t: calm ? 'Fast windstill' : tail ? 'Rückenwind' : side ? `Seitenwind von ${rel > 0 ? 'rechts' : 'links'}` : 'Wind von vorne', tone: calm || (!tail && !side) ? 'ok' : tail ? 'bad' : 'warn' };
}
function pvHudHtml(s, w) {
  const W = PV.wind = pvWind(s, w), hr = pvHour(s, w.h), i = num(w.h) ? w.h - S.plan.h0 : -1;
  const score = num(hr?.score) ? hr.score : s.days?.[S.day]?.scores?.[i] ?? null;
  const R = W ? pvRel(s, W) : null;
  const wind = W ? `<div class="pv-w ${R.tone}"><i class="pv-ar" id="pvAr" aria-hidden="true"><svg viewBox="0 0 24 24" width="22" height="22"><path d="M12 20.5V4.5M5.8 10.4 12 4.2l6.2 6.2" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"/></svg></i><b>${R.t}</b><span>${Math.round(W.kmh)} km/h aus ${dirLabel(W.from)}${W.gust >= W.kmh + 4 ? `, Böen ${Math.round(W.gust)}` : ''}</span></div>` : '<div class="pv-w"><b>Wind wird geladen …</b></div>';
  const base = num(hr?.cloudBase) ? (num(hr.cloud) && hr.cloud <= 10 || hr.cloudBase > 4500 ? `<span class="sky-n">${hr.cloudBase > 4500 && !(hr.cloud <= 10) ? 'Basis über 4500 m' : 'keine Wolken'}</span>` : `<span class="sky-n">Basis <b>${Math.round(hr.cloudBase / 50) * 50}</b> m${ueberStart(hr.cloudMargin, hr.cloud) ? ` <small>${ueberStart(hr.cloudMargin, hr.cloud)}</small>` : ''}</span>`) : '';
  const th = num(hr?.thermalTop) && hr.thermalTop > s.alt + 100 ? `<span class="sky-n">Thermik bis <b>${Math.round(hr.thermalTop / 50) * 50}</b> m</span>` : '';
  return `${wind}<div class="pv-nums">${score != null ? `<span class="sky-sc s-${cls(score)}">${score}</span>` : ''}${base}${th}</div>${W ? `<p class="pv-src">${esc(W.src)}${R.tail ? '. Mit Rückenwind wird nicht gestartet.' : ''}</p>` : ''}`;
}
function pvStamp(s, w) {
  const el = $('#pvStamp');
  if (!el) return;
  const d = new Date(w.live ? Date.now() : w.t), day = d.toLocaleDateString('de-CH', { weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'Europe/Zurich' }), tm = d.toLocaleTimeString('de-CH', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Zurich' });
  el.innerHTML = `<b>${w.live ? '<i class="pv-dot" aria-hidden="true"></i>LIVE' : 'PROGNOSE'}</b><span>${esc(nmFull(s))} · ${s.alt} m</span><span>${esc(day)} · ${tm}</span>`;
}
function pvHud() {
  const s = siteById(PV.id), el = $('#pvHud');
  if (!s || !el) return;
  const w = pvWhen(s);
  el.innerHTML = pvHudHtml(s, w); pvStamp(s, w); PV.ar = null; pvArrow();
  const now = $('#pvNow'), sl = $('#pvHour'), t = $('#pvHourT'), x = w.live ? nowHourToday() + new Date().getMinutes() / 60 : w.x;
  if (now) { now.hidden = !isToday(); now.setAttribute('aria-pressed', String(w.live)); }
  if (sl && document.activeElement !== sl) sl.value = Math.min(20, Math.max(6, x));
  if (t) t.textContent = w.live ? new Date().toLocaleTimeString('de-CH', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Zurich' }) : filmClock(x);
}
/** Pfeil im Wind-Kärtchen: zeigt, wohin der Wind weht, so wie man gerade schaut (von vorne = auf einen zu). */
function pvArrow() {
  const sc = PV.sc, el = $('#pvAr');
  if (!sc || !el || !PV.wind) return;
  const d = Math.round(((PV.wind.from + 180 - sc.heading) % 360 + 360) % 360);
  if (PV.ar == null) PV.ar = d;
  const n = PV.ar + ((d - PV.ar % 360 + 540) % 360 - 180);  // stetig weiterdrehen, nie den langen Weg rundum
  if (n !== PV.ar || !el.style.getPropertyValue('--d')) { PV.ar = n; el.style.setProperty('--d', n + 'deg'); }
}
/** Windsack am Start (Dreiecke): Stange 5 m, Sack 3 m rot-weiss. Zeigt, wohin der Wind weht, hängt bei Flaute, flattert bei Böen. */
function pvSockTris(sc, base, W, t) {
  const out = [], ex = sc.ex, e = sc.sun?.elev ?? 30, day = Math.min(1, Math.max(0.07, (e + 6) / 16)), sunK = e > 0 ? 0.62 * Math.min(1, e / 8) : 0;
  const sd = sc._skyU?.d || [0, 1, 0], push = (p, c, k) => out.push(p[0], p[1], p[2], c[0] * k, c[1] * k, c[2] * k, 1);
  const ml = (sc._ml || 0) * 0.45, ld = sc._lightD || sd;   // nachts: Mondlicht
  const lit = n => 0.3 * day + 0.08 + sunK * Math.max(0, n[0] * sd[0] + n[1] * sd[1] + n[2] * sd[2]) + ml * Math.max(0, n[0] * ld[0] + n[1] * ld[1] + n[2] * ld[2]);
  const [bx, by, bz] = base, H = 5 * ex, grey = [0.62, 0.64, 0.66];
  for (const [dx, dz] of [[0.07, 0], [0, 0.07]]) {   // Stange: zwei gekreuzte schmale Flächen
    const a = [bx - dx, by, bz - dz], b = [bx + dx, by, bz + dz], c = [bx + dx, by + H, bz + dz], d = [bx - dx, by + H, bz - dz], k = lit([dz ? 1 : 0, 0, dx ? 1 : 0]) + 0.1;
    push(a, grey, k); push(b, grey, k); push(c, grey, k); push(a, grey, k); push(c, grey, k); push(d, grey, k);
  }
  const kmh = W ? W.kmh : 0, gust = W ? W.gust : 0, from = W ? W.from : 0, fill = Math.min(1, Math.max(0, (kmh - 2) / 16));
  const fl = noMotion() ? 0 : Math.sin(t * (2.1 + fill * 3.4)) * (1.5 + Math.min(10, gust - kmh) * 0.6) * D2R;
  const az = (from + 180) * D2R + fl, dr = (1 - fill) * 70 * D2R + (noMotion() ? 0 : Math.sin(t * 1.3) * (1 - fill) * 3 * D2R);
  const dir = [Math.sin(az) * Math.cos(dr), -Math.sin(dr), -Math.cos(az) * Math.cos(dr)];
  let u = [-dir[2], 0, dir[0]]; const ul = Math.hypot(u[0], u[2]) || 1; u = [u[0] / ul, 0, u[2] / ul];
  const v = [u[1] * dir[2] - u[2] * dir[1], u[2] * dir[0] - u[0] * dir[2], u[0] * dir[1] - u[1] * dir[0]];
  const top = [bx, by + H - 0.25 * ex, bz], L = 3, N = 10, rings = [];
  for (let i = 0; i <= 5; i++) {
    const f = i / 5, r = 0.38 - 0.24 * f, sag = (1 - fill) * f * f * 0.5, c = [top[0] + dir[0] * L * f, top[1] + (dir[1] * L * f - sag) * ex, top[2] + dir[2] * L * f], ring = [];
    for (let j = 0; j <= N; j++) { const q = j / N * 6.2832, n = [u[0] * Math.cos(q) + v[0] * Math.sin(q), u[1] * Math.cos(q) + v[1] * Math.sin(q), u[2] * Math.cos(q) + v[2] * Math.sin(q)]; ring.push({ p: [c[0] + n[0] * r, c[1] + n[1] * r * ex, c[2] + n[2] * r], n }); }
    rings.push(ring);
  }
  for (let i = 0; i < 5; i++) {
    const col = i % 2 ? [0.95, 0.94, 0.92] : [0.88, 0.2, 0.12];
    for (let j = 0; j < N; j++) {
      const a = rings[i][j], b = rings[i][j + 1], c = rings[i + 1][j + 1], d = rings[i + 1][j], k = lit(a.n) + 0.06;
      push(a.p, col, k); push(b.p, col, k); push(c.p, col, k); push(a.p, col, k); push(c.p, col, k); push(d.p, col, k);
    }
  }
  return out;
}
/** Wo der Windsack steht: den Platz sucht pvEye mit der Kamera aus. Der Fuss folgt dem Gelände, falls feinere Kacheln
    nachladen. */
function pvSockAt(sc, s) {
  const E = PV.eye;
  if (!E) return null;
  if (PV.sockAt?.eye !== E) PV.sockAt = E.sock ? { la: E.sock.la, lo: E.sock.lo, g: E.sock.g, eye: E } : { la: s.lat, lo: s.lon, g: s.alt, eye: E };
  const g = sc.ground(PV.sockAt.la, PV.sockAt.lo);
  if (num(g)) PV.sockAt.g = g;
  return PV.sockAt;
}
function pvSock(ts) {
  const sc = PV.sc, s = siteById(PV.id), at = sc && s ? pvSockAt(sc, s) : null;
  if (!at) return;
  sc.setTris('sock', pvSockTris(sc, sc.toLocal(at.la, at.lo, at.g), PV.wind, (ts || performance.now()) / 1000));
}
function pvShell(s) {
  const cam = '<path d="M4 8.5h3l1.6-2.2h6.8L17 8.5h3v10H4z" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round"/><circle cx="12" cy="13.3" r="3.2" fill="none" stroke="currentColor" stroke-width="1.9"/>';
  return `<div class="pv-wrap" tabindex="-1" autofocus><div class="pv-stage" id="pvStage"></div>
    <div class="pv-stamp" id="pvStamp" aria-live="off"></div>
    <div class="ff-top"><h2 id="pvT">Am Start: ${esc(nmFull(s))}</h2><button type="button" class="wc-chip pv-up" data-act="pvtop" data-id="${esc(s.id)}" title="Startplatz von oben in 3D">Von oben</button><button class="x-btn" type="button" data-act="pvclose" aria-label="Schliessen">×</button></div>
    <div class="ff-load" id="pvLoad"><svg viewBox="0 0 24 24" width="34" height="34" aria-hidden="true">${cam}</svg><p>Blick vom Start wird geladen …</p></div>
    <p class="pv-hint" id="pvHint" hidden>Ziehen schaut dich um</p>
    <div class="pv-ui"><div class="pv-hud" id="pvHud"></div>
      <div class="pv-time"><button type="button" class="wc-chip" data-act="pvnow" id="pvNow" aria-pressed="true">Jetzt</button><input id="pvHour" type="range" min="6" max="20" step="any" aria-label="Uhrzeit"><b id="pvHourT"></b></div></div></div>`;
}
async function pvOpen(id) {
  const s = siteById(id);
  if (!s || !S.plan || !num(s.lat)) return;
  if (!miniOk()) { toast('Dieses Gerät kann die 3D-Ansicht nicht darstellen.'); return; }
  pvEnd(); skyPark();                                      // nur eine grosse 3D-Welt im Grafikspeicher
  const tok = PV.tok; PV.id = s.id; PV.h = null; PV.ready = false;
  dlg('#pvDlg', pvShell(s)); setTimeout(miniWake, 0); regTo(s.lat, s.lon);
  pvHud();
  if (!pvHour(s, pvWhen(s).h)) loadDetail(s.id, { quiet: true }).then(() => { if (tok === PV.tok) pvHud(); }).catch(() => {});
  try {
    const g = await thermalGrid();
    if (tok !== PV.tok) return;
    const phone = innerWidth < 700, fa = skyFace(s) * D2R, ahead = 2000;
    const sc = PV.sc = new AFC3D.Scene($('#pvStage'), g, { look: true, lookFree: true, lookHold: 9000, twilight: true, ex: 1, fps: phone ? 30 : 45, weltWait: 4500, weltCap: phone ? 240 : 460 });
    sc.still = noMotion(); sc.calm = calmOn(); sc.cloudsOn = true; sc.glow = sc._glow = 0; sc.namesOn = false;
    sc.sky = { top: [0.19, 0.40, 0.74], bot: [0.70, 0.81, 0.92] };
    sc.setArea({ lat: s.lat + Math.cos(fa) * ahead / 111320, lon: s.lon + Math.sin(fa) * ahead / (111320 * Math.cos(s.lat * D2R)), radius: 10000, n: 161 });
    sc.setSnow(SNOW.data, new Date(pvWhen(s).t).getMonth());
    sc.clearing = { lat: s.lat, lon: s.lon, r: 55 };          // am Start selbst stehen keine Bäume (offene Startwiese, Windsack frei)
    sc.canvas.setAttribute('aria-label', `Blick vom Startplatz ${s.name} wie eine Webcam: Gelände, Licht, Wolken und Wind. Ziehen schaut dich um, zwei Finger zoomen.`);
    PV.eye = pvEye(sc, s); sc.setPov(PV.eye);
    const l = nearestLanding(s)?.l;
    sc._lvKeep = l && num(l.lat) ? [{ id: 'land', lat: l.lat, lon: l.lon, cls: 'top', yield: true, html: `<span class="v3d-pin land">L</span><span class="v3d-name">${esc(l.name)}</span>` }] : [];
    sc.setMarkers(sc._lvKeep);
    lv3Data(sc);                                              // Live-Piloten in der Luft
    sc.onFrame = ts => {
      if (ts - PV.fovT > 500) {                                 // Handy gedreht: Blickwinkel anpassen
        PV.fovT = ts; const fov = pvFov(sc);
        if (sc.pov && PV.eye && Math.abs(fov - PV.eye.fov) > 0.5) { PV.eye = pvEye(sc, s); sc.setPov(PV.eye); }
      }
      if (ts - PV.sockT > (noMotion() ? 1e9 : 66)) { PV.sockT = ts; pvSock(ts); }
      if (ts - PV.arT > 120) { PV.arT = ts; pvArrow(); }
      const lv = lv3Frame(sc, ts, liveOn() && !!pvWhen(s).live);
      return (!noMotion() || lv) && performance.now() - PV.act < PV_IDLE;   // zwei Minuten ohne Berührung: Bild steht still (spart Akku)
    };
    PV.act = performance.now();
    $('#pvDlg .pv-wrap')?.addEventListener('pointerdown', () => { PV.act = performance.now(); sc.invalidate(); }, { passive: true });
    const show = () => {
      if (PV.sc !== sc || PV.ready) return;
      PV.ready = true;
      PV.eye = pvEye(sc, s); sc.setPov(PV.eye);              // jetzt mit den genauen Höhen der echten Welt
      pvSock(); $('#pvLoad')?.classList.add('done');
      const nh = store.get('pvHint') || 0, hint = $('#pvHint');
      if (hint && nh < 3 && !noMotion()) { hint.hidden = false; store.set('pvHint', nh + 1); }
    };
    sc.onWelt = ok => { if (ok) setTimeout(show, 250); };
    if (!sc.W) setTimeout(show, 400);
    setTimeout(show, 6000);
    PV.clock = setInterval(() => { if (PV.sc !== sc) return; const w = pvWhen(s); pvStamp(s, w); if (w.live) pvApply(); }, 30000);
    await pvApply();
  } catch (e) { if (tok === PV.tok) { const el = $('#pvLoad'); if (el) el.innerHTML = `<p>Der Blick vom Start konnte nicht aufgebaut werden: ${esc(errTxt(e))}</p>`; } }
}
/** Licht, Wolken und Wind für die Zeit setzen. Das Licht sofort, Wolken und Wind bei neuer Stunde. */
async function pvApply() {
  const sc = PV.sc, s = siteById(PV.id);
  if (!sc || !s) return;
  const w = pvWhen(s), tok = PV.tok;
  sc.setSun(AFC3D.sunAt(w.live ? Date.now() : w.t, s.lat, s.lon));
  pvHud(); pvSock();
  const key = s.id + '|' + (w.live ? nowKey() : '') + '|' + w.iso;
  if (key === PV.key) return;
  if (PV.applying) { PV.again = true; return; }
  PV.applying = true;
  try {
    let d = null; try { d = await thermalData(w.iso); } catch { d = null; }
    if (tok !== PV.tok) return;
    PV.d = d; PV.key = key;
    const c = await lookClouds(w, d, s);
    if (tok !== PV.tok) return;
    sc.setClouds(c, noMotion() || !PV.ready ? 1 : 900);
    pvHud(); pvSock();
    sc.invalidate();
  } finally { PV.applying = false; if (PV.again && tok === PV.tok) { PV.again = false; pvApply(); } }
}
function pvScrub(v) {
  const s = siteById(PV.id);
  if (!PV.sc || !s) return;
  PV.h = Math.min(20, Math.max(6, v)); PV.act = performance.now();
  const w = pvWhen(s);
  PV.sc.setSun(AFC3D.sunAt(w.t, s.lat, s.lon));                     // Licht gleitet sofort mit
  const t = $('#pvHourT'); if (t) t.textContent = filmClock(PV.h);
  $('#pvNow')?.setAttribute('aria-pressed', 'false');
  clearTimeout(PV.t); PV.t = setTimeout(pvApply, 180);
}
function pvEnd() {
  PV.tok++; clearInterval(PV.clock); clearTimeout(PV.t);
  PV.sc?.destroy();
  Object.assign(PV, { sc: null, d: null, sockAt: null, key: '', applying: false, again: false, eye: null, ready: false, wind: null, ar: null });
}

/* ---- Live-Piloten in der 3D-Welt (Dezember 2026, Lars: «die Live-Piloten im Panorama»). Im Himmelsbild und im Blick vom
   Start fliegt jeder Pilot, den das OGN gerade meldet, als kleiner Schirm in seiner Farbe. Wer steigt, kreist (Thermik), wer
   gleitet, zieht geradeaus weiter; zwischen den Meldungen (alle 20 bis 30 s) rechnet AFC weich weiter und gleitet dann sanft
   zur neuen Meldung. Dahinter eine feine Spur, daneben das Steigen. Nur «jetzt», nie in einer Prognose-Stunde.
   Weit weg wird der Schirm grösser gezeichnet, als er ist (sonst wäre er unsichtbar klein); antippen zeigt Höhe und Steigen. */
const LV3_COL = [[0.97, 0.45, 0.12], [0.98, 0.80, 0.16], [0.88, 0.17, 0.24], [0.18, 0.56, 0.95], [0.52, 0.84, 0.24], [0.62, 0.32, 0.86]];
const LV3_R = 45, LV3_W = 2 * Math.PI / 24, LV3_TRAIL = 22;     // Kreis beim Thermikfliegen: 45 m, eine Runde in 24 s; Spur 22 s
/** Zustand je Szene: neue Meldungen übernehmen (weich von der gezeichneten Lage aus). */
function lv3Data(sc) {
  const st = sc._lv || (sc._lv = { m: new Map(), sig: '', drawT: 0, trT: 0 });
  const d = LIVE.data, now = Date.now(), seen = new Set();
  for (const p of d?.pilots || []) {
    if (!num(p.lat) || !num(p.alt)) continue;
    seen.add(p.k);
    let q = st.m.get(p.k);
    if (q && q.lat === p.lat && q.lon === p.lon && q.alt === p.alt) { q.p = p; continue; }   // dieselbe Meldung
    const t = now - (p.age || 0) * 1000;
    const from = q ? lv3Pos(q, now) : null, h = (p.k.charCodeAt(0) * 31 + p.k.charCodeAt(1) * 7 + p.k.charCodeAt(2)) | 0;
    const gs = num(p.gs) ? p.gs / 3.6 : 9, tr = (num(p.track) ? p.track : 0) * D2R, climb = num(p.climb) ? Math.max(-4, Math.min(6, p.climb)) : 0;
    q = { k: p.k, p, lat: p.lat, lon: p.lon, alt: p.alt, t, ve: Math.sin(tr) * gs, vn: Math.cos(tr) * gs, climb, circ: climb >= 0.4 && gs < 14,
      dir: h & 1 ? 1 : -1, ph: (h % 628) / 100, col: LV3_COL[Math.abs(h) % LV3_COL.length], from, fromT: now, ...lv3Drift(p) };
    st.m.set(p.k, q);
  }
  for (const k of [...st.m.keys()]) if (!seen.has(k)) st.m.delete(k);
  const sig = [...st.m.keys()].sort().join(',') + '|' + [...st.m.values()].map(q => q.p.climb).join(',');
  if (sig !== st.sig) { st.sig = sig; lv3Marks(sc); }
  sc.invalidate();
}
/** Abdrift beim Kreisen (m/s Ost, Nord): der Weg der echten Spur über die letzten gut zwei Minuten durch die Zeit.
    Wer im Wind kreist, wandert mit dem Wind; so bleibt der gerechnete Kreis nahe bei der nächsten Meldung. */
function lv3Drift(p) {
  const tp = Array.isArray(p.tr) ? p.tr : [], b = tp.at(-1), a = b && tp.find(x => x[3] - b[3] <= 150);
  if (!a || a[3] - b[3] < 50) return { de: 0, dn: 0 };
  const sec = a[3] - b[3], de = (b[1] - a[1]) * 111320 * Math.cos(b[0] * D2R) / sec, dn = (b[0] - a[0]) * 111320 / sec, v = Math.hypot(de, dn), k = v > 12 ? 12 / v : 1;
  return { de: de * k, dn: dn * k };
}
/** Lage eines Piloten zur Zeit now (ms): kreisend um die gemeldete Stelle (die mit dem Wind wandert) oder geradeaus weiter, höchstens 40 s weit gerechnet. */
function lv3Model(q, now) {
  const dt = Math.min(40, Math.max(-30, (now - q.t) / 1000)), kLo = 111320 * Math.cos(q.lat * D2R), alt = q.alt + q.climb * dt;   // vor der Meldung: zurückgerechnet (Spur)
  if (q.circ) {
    const a = q.ph + q.dir * LV3_W * (now / 1000), e = Math.cos(a) * LV3_R + q.de * dt, n = Math.sin(a) * LV3_R + q.dn * dt;
    return { lat: q.lat + n / 111320, lon: q.lon + e / kLo, alt, hd: (Math.atan2(-Math.sin(a) * q.dir, Math.cos(a) * q.dir) / D2R + 360) % 360, roll: 24 * q.dir };
  }
  return { lat: q.lat + q.vn * dt / 111320, lon: q.lon + q.ve * dt / kLo, alt, hd: (Math.atan2(q.ve, q.vn) / D2R + 360) % 360, roll: 0 };
}
function lv3Pos(q, now) {
  const m = lv3Model(q, now), f = q.from ? Math.min(1, (now - q.fromT) / 2600) : 1;
  if (f >= 1) { q.from = null; return m; }
  const e = f * f * (3 - 2 * f), F = q.from;
  return { lat: F.lat + (m.lat - F.lat) * e, lon: F.lon + (m.lon - F.lon) * e, alt: F.alt + (m.alt - F.alt) * e, hd: m.hd, roll: m.roll * e };
}
/** Beschriftung eines Piloten an die Lage setzen oder ausblenden (g null). */
function lv3Mark(sc, k, g, lift) {
  const m = sc.markers.find(x => x.id === 'lv:' + k);
  if (!m) return;
  if (!g) { if (!m.hide) { m.hide = true; sc.invalidate(); } return; }
  m.hide = false;
  sc.moveMarker(m.id, g.lat, g.lon, g.alt + lift);
}
/** Beschriftung je Pilot: das Steigen (antippen: mehr dazu). */
function lv3Marks(sc) {
  const st = sc._lv;
  if (!st) return;
  sc.setMarkers([...(sc._lvKeep || []), ...[...st.m.values()].map(q => ({ id: 'lv:' + q.k, lat: q.lat, lon: q.lon, alt: q.alt + 40, hide: true, cls: 'lv3', act: 'lv3', title: liveTip(q.p),
    html: `<span class="lv3-c lv-${liveCls(q.p.climb)}">${q.p.climb != null ? liveNum(q.p.climb) : q.p.kind === 'hg' ? 'Delta' : 'Schirm'}</span>` }))]);
}
/** Text zu einem Piloten (Karte und 3D). */
function liveTip(p) {
  return `${p.kind === 'hg' ? 'Delta' : 'Gleitschirm'} auf ${p.alt} m${p.agl != null ? ` (${p.agl} m über Grund)` : ''}${p.climb != null ? `, ${p.climb >= 0.3 ? 'steigt' : p.climb <= -0.3 ? 'sinkt' : 'hält die Höhe'} ${liveNum(p.climb)} m/s` : ''}, gemeldet vor ${p.age} s.`;
}
/** Schirm als Dreiecke: Kappe als Bogen, Leinen zu den Flügelenden, darunter der Pilot. span in m, px: Meter je Bildpunkt. */
function lv3Glider(out, sc, P, hd, roll, span, col, px) {
  const ex = sc.ex, e = sc.sun?.elev ?? 30, day = Math.min(1, Math.max(0.12, (e + 6) / 16)), sd = sc._skyU?.d || [0, 1, 0];
  const h = hd * D2R, f = [Math.sin(h), 0, -Math.cos(h)], r0 = [Math.cos(h), 0, Math.sin(h)], rl = roll * D2R;
  const u = [-r0[0] * Math.sin(rl), Math.cos(rl), -r0[2] * Math.sin(rl)], r = [r0[0] * Math.cos(rl), Math.sin(rl), r0[2] * Math.cos(rl)];
  const L = span * 0.58, R = span * 0.6, ch = span * 0.27, N = 9, A = 68 * D2R;
  // Punkt im Schirm (x quer, y hoch, z vorwärts, in m) in die Szene: nur die Höhe wird überhöht
  const w = (x, y, z) => [P[0] + r[0] * x + u[0] * y + f[0] * z, P[1] + (r[1] * x + u[1] * y) * ex, P[2] + r[2] * x + u[2] * y + f[2] * z];
  const at = (a, k) => w(R * Math.sin(a), L - R * 0.62 * (1 - Math.cos(a)), ch * (1 - 0.35 * (a / A) ** 2) * k);
  const lit = a => { const s0 = 0.62 * Math.sin(a), c0 = Math.cos(a), n = [r[0] * s0 + u[0] * c0, r[1] * s0 + u[1] * c0, r[2] * s0 + u[2] * c0], l = Math.max(0, (n[0] * sd[0] + n[1] * sd[1] + n[2] * sd[2]) / Math.hypot(...n)); return 0.34 + 0.12 * day + (e > 0 ? 0.62 * Math.min(1, e / 8) : 0) * l; };
  const push = (p, k) => out.push(p[0], p[1], p[2], Math.min(1, col[0] * k), Math.min(1, col[1] * k), Math.min(1, col[2] * k), 1);
  for (let i = 0; i < N; i++) {
    const a0 = -A + 2 * A * i / N, a1 = -A + 2 * A * (i + 1) / N, k = lit((a0 + a1) / 2) * (i % 2 ? 0.93 : 1);
    const p0 = at(a0, 0.65), p1 = at(a1, 0.65), p2 = at(a1, -0.35), p3 = at(a0, -0.35);
    push(p0, k); push(p1, k); push(p2, k); push(p0, k); push(p2, k); push(p3, k);
  }
  // Leinen: von den Flügelenden und der Mitte zum Piloten, fein und hell (von weitem sieht man sie kaum; dunkel wirken sie wie ein Fächer)
  const d = [0.16, 0.17, 0.2], ln = [0.42 + 0.3 * day, 0.44 + 0.3 * day, 0.5 + 0.3 * day], lw = Math.max(span * 0.0025, px * 0.42);
  for (const a of [-A * 0.97, -A * 0.4, A * 0.4, A * 0.97]) {
    const x = R * Math.sin(a), y = L - R * 0.62 * (1 - Math.cos(a)), t = w(x, y, 0), b0 = w(-lw, 0, 0), b1 = w(lw, 0, 0), t1 = w(x + lw * 2, y, 0);
    for (const p of [b0, b1, t1, b0, t1, t]) out.push(p[0], p[1], p[2], ln[0], ln[1], ln[2], 0.42);
  }
  // Pilot: kleiner dunkler Körper unter der Kappe
  const b = span * 0.075;
  const a1 = w(-b, -b * 1.2, 0), a2 = w(b, -b * 1.2, 0), a3 = w(b, b * 1.4, 0), a4 = w(-b, b * 1.4, 0);
  for (const p of [a1, a2, a3, a1, a3, a4]) out.push(p[0], p[1], p[2], d[0], d[1], d[2], 1);
}
/** Je Bild: Schirme weiterbewegen, Spur und Beschriftung nachführen. Gibt true zurück, solange sich etwas bewegt. */
function lv3Frame(sc, ts, on) {
  const st = sc._lv;
  if (!st || !on || !st.m.size) { if (st?.drawn) { sc.setTris('lv', null); sc.setLines('lvtr', null); for (const q of st.m.values()) lv3Mark(sc, q.k, null); st.drawn = false; st.lines = false; } return false; }
  const now = Date.now(), eye = sc._eye || sc.pov?.eye || [0, 0, 0], fov = (sc.pov?.fov || 50) * (sc.pov?.fz || 1), kpx = Math.tan(fov / 2 * D2R) / Math.max(100, sc.h / 2);
  const out = [], lines = [], trail = !sc.still && ts - st.trT > 140;
  if (trail) st.trT = ts;
  for (const q of st.m.values()) {
    const g = lv3Pos(q, now), P = sc.toLocal(g.lat, g.lon, g.alt), dist = Math.hypot(P[0] - eye[0], P[1] - eye[1], P[2] - eye[2]);
    if (Math.hypot(P[0], P[2]) > sc.R * 1.6 || dist > 30000) { lv3Mark(sc, q.k, null); continue; }
    const span = Math.max(11, 34 * dist * kpx);                    // mindestens 34 Bildpunkte breit
    lv3Glider(out, sc, P, g.hd, g.roll, span, q.col, dist * kpx);
    lv3Mark(sc, q.k, g, span * 0.8);                                 // Zahl knapp über der Kappe
    if (trail || !st.lines) {
      const pts = [], cols = [];
      for (let i = 0; i <= 20; i++) {
        const tt = now - i * LV3_TRAIL * 50, m = i ? lv3Model(q, tt) : g;
        pts.push([m.lat, m.lon, m.alt]); cols.push([1, 1, 1, 0.75 * (1 - i / 20) ** 1.3]);
      }
      lines.push({ pts, colors: cols, width: Math.max(2.2, Math.min(4, 2400 / dist)) });
    }
  }
  sc.setTris('lv', out.length ? out : null);
  if (trail || !st.lines) { sc.setLines('lvtr', lines.length ? lines : null); st.lines = true; }
  st.drawn = true;
  return !sc.still;
}

/* ---- Startplatz in 3D */
function v3dSiteBar() {
  return `<div class="v3d-chips" role="group" aria-label="Was im Gelände gezeigt wird">${v3dChip('v3dtog', 'wind', 'Wind', V3.wind)}${v3dChip('v3dtog', 'clouds', 'Wolken', V3.clouds)}${v3dChip('v3dtog', 'cables', 'Kabel', V3.cables)}${v3dLayerChips()}${V3.land && !V3.site.shv ? v3dChip('v3dvolte', '', 'Landevolte', V3.volte) : ''}</div>
    <div class="v3d-time"><button type="button" class="film-btn" id="v3dPlay" data-act="v3dplay" aria-pressed="false" aria-label="Tag abspielen" title="Tag abspielen">${PLAY_SVG}</button><b id="v3dHourT">${V3.hour} Uhr</b><input id="v3dHour" type="range" min="6" max="20" step="any" value="${V3.hour}" aria-label="Uhrzeit in der 3D-Ansicht"></div>
    <p class="fine v3d-note" id="v3dNote"></p>`;
}
async function open3dSite(id) {
  const s = S.plan && (siteById(id) || await plSite3d(id));   // eigener Startplatz oder Platz aus dem Verzeichnis des SHV
  if (!s || !S.plan) return;
  if (!window.AFC3D?.supported()) { toast('Dieses Gerät kann die 3D-Ansicht nicht darstellen.'); return; }
  v3dEnd(); setTimeout(miniWake, 0);
  const tok = V3.tok, l = s.shv ? s.land : nearestLanding(s)?.l || null;
  const hour = Math.min(20, Math.max(6, S.site === id && num(S.hour) ? S.hour : W.hour));
  Object.assign(V3, { mode: 'site', site: s, land: l, hour, t: hour, layer: null });
  regTo(s.lat, s.lon);
  dlg('#v3dDlg', v3dShell(`${s.name} in 3D`, `${s.alt} m · ${dayName(S.day)} ${dayDate(S.day)}`, v3dSiteBar()));
  try {
    const g = await thermalGrid();
    if (tok !== V3.tok) return;
    const dL = l ? haversineKm(s.lat, s.lon, l.lat, l.lon) * 1000 : 0, R = Math.min(9000, Math.max(4500, dL + 1800));
    const dem = await v3dDem(g, { lat: s.lat, lon: s.lon, radius: R });
    if (tok !== V3.tok) return;
    const sc = v3dScene(g, { lat: s.lat, lon: s.lon, radius: R, dem });
    // Blick von vorne auf den Hang: Kamera steht dort, wohin der Startplatz schaut
    const face = num(s.aspects?.[0]) ? s.aspects[0] : 180, az = (face + 162) % 360;
    V3.home = { lat: s.lat, lon: s.lon, alt: sc.ground(s.lat, s.lon) - 250, az, el: 27, dist: R * 1.75 };
    sc.flyTo({ ...V3.home, az: az - 80, el: 60, dist: R * 2.5 }, 0);
    v3dCam(V3.home, 2600);
    sc.onFrame = v3dSiteFrame;
    v3dSiteMarkers(); v3dApply(); v3dCables();
  } catch (e) { if (tok === V3.tok) v3dFail('Die 3D-Ansicht konnte nicht aufgebaut werden: ' + errTxt(e)); }
}
/** Bewertung der Stunde aus den Details (wenn geladen), sonst der Score aus dem Plan. */
function v3dHourData() {
  const s = V3.site, det = S.detailData?.site?.id === s.id ? S.detailData : S.detail.get(`${S.level}:${s.id}`)?.data;
  if (s.shv) return { hr: V3.hr = s.stunde(V3.hour), score: s.score(V3.hour) };
  const hr = det?.days?.[S.day]?.hours?.find(h => h.h === V3.hour) || null;
  V3.hr = hr;
  return { hr, score: hr?.score ?? siteById(s.id)?.days?.[S.day]?.scores?.[V3.hour - S.plan.h0] ?? null };
}
function v3dSiteMarkers() {
  const sc = V3.scene, s = V3.site, l = V3.land;
  if (!sc) return;
  const { score } = v3dHourData();
  const ms = [{ id: 'start', lat: s.lat, lon: s.lon, cls: 'top', html: `<span class="v3d-pin s-${cls(score)}">${num(score) ? score : ''}</span><span class="v3d-name">${esc(s.name)}</span>` }];
  if (l) ms.push({ id: 'land', lat: l.lat, lon: l.lon, cls: 'top', yield: true, html: `<span class="v3d-pin land">L</span><span class="v3d-name">${esc(l.name)}</span>` });
  for (const o of S.plan.sites) {
    if (o.id === s.id || o.blocked || !num(o.lat) || haversineKm(s.lat, s.lon, o.lat, o.lon) * 1000 > sc.R * 0.88) continue;
    ms.push({ id: o.id, lat: o.lat, lon: o.lon, act: 'site3d', cls: 'other', yield: true, title: o.name + ' in 3D ansehen', html: `<span class="v3d-dot s-${cls(o.days?.[S.day]?.best?.score)}"></span><span class="v3d-name sm">${esc(o.name)}</span>` });
  }
  if (V3.volte) { const p = V3.volte.pts[0]; ms.push({ id: 'gl', lat: p[0], lon: p[1], alt: p[2], air: true, center: true, cls: 'glider', html: GLIDER_DOT() }); }
  sc.setMarkers(ms);
  v3dPillars(S.plan.sites.filter(o => num(o.lat) && haversineKm(s.lat, s.lon, o.lat, o.lon) * 1000 < sc.R * 0.88));
}
/** Satellitenfilm in 3D: Knopf und Uhrzeit, nur mit der Ebene Satellit. */
function v3dSatBox() {
  if (V3.layer !== 'sat' || !(SAT.info?.frames?.length >= 2)) return '';
  return `<div class="v3d-box v3d-sat"><button type="button" class="film-btn" id="v3dSatBtn" data-act="v3dsat" aria-pressed="${!!V3.satPlay}" aria-label="Wolken der letzten 2 Stunden abspielen" title="Letzte 2 Stunden abspielen">${PLAY_SVG}</button><span id="v3dSatT">${V3.satPlay ? '' : `Satellit ${satClock(Date.parse(SAT.info.vis))} Uhr · letzte 2 h abspielen`}</span></div>`;
}
/** Die Wolken der letzten zwei Stunden ziehen über das Gelände, Sonne und Schatten mit der Zeit der Aufnahme. */
async function v3dSatFilm(on) {
  const sc = V3.scene, tok = V3.tok, setT = t => { const el = $('#v3dSatT'); if (el) el.textContent = t; };
  cancelAnimationFrame(V3.satRaf); V3.satRaf = 0;
  const was = V3.satPlay; V3.satPlay = false;
  if (!on || !sc) { $('#v3dSatBtn')?.setAttribute('aria-pressed', 'false'); if (was && sc && V3.layer === 'sat') v3dApply(); return; }
  if (V3.playing) await v3dPlay(false);
  $('#v3dSatBtn')?.classList.add('busy');
  let film;
  try { film = await satFilm((k, n) => setT(`Film lädt ${k} von ${n} Bildern`)); }
  catch (e) { $('#v3dSatBtn')?.classList.remove('busy'); setT('Satellitenfilm: ' + errTxt(e)); return; }
  const s = V3.mode === 'region' ? V3.reg : V3.site;
  if (tok !== V3.tok || V3.scene !== sc || V3.layer !== 'sat' || !s) return;
  // Höhe der Wolken je Stunde der Aufnahme (Analyse KENDA-CH1, sonst ICON-CH1)
  const c3 = new Map();
  for (const h of new Set(film.frames.map(f => f.iso.slice(0, 13)))) c3.set(h, await ichClouds(h + ':00:00Z'));
  const cs = [];
  let last = performance.now();
  for (const f of film.frames) {
    cs.push(cloudsSat({ cv: f.cv, key: f.key }, c3.get(f.iso.slice(0, 13)), V3.d, s.lat, s.lon));
    if (performance.now() - last > 40) { await new Promise(r => setTimeout(r, 0)); last = performance.now(); }
  }
  $('#v3dSatBtn')?.classList.remove('busy');
  if (tok !== V3.tok || V3.scene !== sc || V3.layer !== 'sat' || cs.some(c => !c)) return;
  const fr = film.frames, t0 = performance.now();
  V3.satPlay = true; V3.satC = true; sc.cloudsOn = true;
  $('#v3dSatBtn')?.setAttribute('aria-pressed', 'true');
  let cur = -1, sunT = 0, lbl = '';
  sc.setClouds(cs[0], noMotion() ? 1 : 900);
  const step = ts => {
    if (!V3.satPlay) return;
    if (tok !== V3.tok || V3.scene !== sc || V3.layer !== 'sat') { V3.satPlay = false; return; }
    const u = satFilmPos(fr.length, ts - t0), i = Math.floor(u), f = u - i, b = fr[i + 1] || fr[i];
    // jedes Bild gleitet in SAT_FILM_MS zum nächsten: die Wolken ziehen, statt zu springen
    if (i !== cur) { cur = i; sc.setClouds(cs[i + 1] || cs[i], noMotion() ? 1 : i + 1 < cs.length ? SAT_FILM_MS : 600); }
    const t = fr[i].t + f * (b.t - fr[i].t);
    if (ts - sunT > 130) { sunT = ts; sc.setSun(AFC3D.sunAt(t, s.lat, s.lon)); }
    const l = `Satellit ${satClock(t)} Uhr`;
    if (l !== lbl) { lbl = l; setT(l); }
    sc.invalidate();
    V3.satRaf = requestAnimationFrame(step);
  };
  V3.satRaf = requestAnimationFrame(step);
}
function v3dSiteHud(err = '') {
  const { hr, score } = v3dHourData(), el = $('#v3dHud');
  if (!el) return;
  el.innerHTML = `<div class="v3d-box">${num(score) ? `<span class="mini-pill s-${cls(score)}">${score}</span>` : ''}${hr ? `<span>Wind <b>${hr.speed ?? '–'}</b> km/h ${arrow(hr.dir)} ${dirLabel(hr.dir)}${num(hr.gust) ? ` · Böen <b>${hr.gust}</b>` : ''}</span>` : `<span>${V3.hour} Uhr</span>`}</div>${v3dSatBox()}${err ? `<div class="v3d-box warn" role="status">${esc(err)}</div>` : ''}`;
  const cab = V3.cables && V3.obstN != null ? (V3.obstN ? `${V3.obstN} Kabel und Seilbahnen im Ausschnitt (BAZL, nur meldepflichtige). ` : 'Keine erfassten Kabel im Ausschnitt (BAZL, nur meldepflichtige). ') : V3.cables && V3.obstErr ? 'Kabeldaten fehlen: nicht als frei verstehen. ' : '';
  const cw = V3.clouds ? V3.scene?.clouds : null;
  const cld = cw ? `${cw.fog != null ? `Nebelmeer bis etwa ${Math.round(cw.fog / 50) * 50} m. ` : ''}${cw.deck ? `Wolkenbasis etwa ${Math.round(cw.base / 50) * 50} m. ` : ''}${V3.satC ? '' : V3.c3 ? 'Wolken aus MeteoSchweiz ICON-CH1: Basis, Dicke und Menge je Kilometer, die einzelnen Wolken sind angedeutet. ' : 'Höhe und Menge aus der Prognose, die einzelnen Wolken sind nur angedeutet. '}` : '';
  $('#v3dNote').textContent = `${V3.layer ? V3_LAYERS[V3.layer][1] + ' ' : ''}${V3.wind ? (V3.d?.measured ? `Wind jetzt: an ${V3.d.measured.stations.length} Messstationen angepasst, dazwischen geschätzt. ` : `${WN_NOTE()} `) : ''}${cld}${cab}${RELIEF_NOTE(V3.scene?.dem)}`;
  const m = V3.scene?.markers.find(x => x.id === 'start');
  if (m) V3.scene.moveMarker('start', V3.site.lat, V3.site.lon, null, `<span class="v3d-pin s-${cls(score)}">${num(score) ? score : ''}</span><span class="v3d-name">${esc(V3.site.name)}</span>`);
}
/** Sonne, Ebene und Wind für die gewählte Stunde. */
async function v3dApply() {
  const sc = V3.scene, tok = V3.tok, reg = V3.mode === 'region', s = reg ? V3.reg : V3.site, iso = nowMode() && V3.hour === nowHourToday() ? 'now' : filmIso(S.plan.dates[S.day], V3.hour);
  if (!sc || (V3.mode !== 'site' && !reg)) return;
  let d = null, err = '';
  const c3p = ichClouds(iso);
  try { d = await thermalData(iso); if (!d) err = 'Die Wetterdaten werden noch geladen, gleich nochmals versuchen.'; } catch (e) { err = 'Wind und Thermik für diese Stunde fehlen (' + errTxt(e) + ').'; }
  if (tok !== V3.tok || V3.scene !== sc) return;
  V3.d = d;
  if (!V3.playing && !V3.satPlay && !v3dBetween()) sc.setSun(d?.sunPos || AFC3D.sunAt(Date.parse(iso), s.lat, s.lon));
  let satC = null;
  if (V3.layer === 'sat') {
    // die Wolken schweben auf ihrer Höhe und werfen Schatten, statt flach auf dem Gelände zu liegen
    try { const st = await satClouds(false), c3n = await ichClouds(st.info?.vis || 'now'); satC = cloudsSat(st, c3n, d, s.lat, s.lon); if (satC && st.info?.vis && !V3.playing && !V3.satPlay) sc.setSun(AFC3D.sunAt(Date.parse(st.info.vis), s.lat, s.lon)); } catch (e) { err = 'Satellit: ' + errTxt(e); }
    if (tok !== V3.tok || V3.scene !== sc) return;
    sc.setOverlay(null);
  } else sc.setOverlay(d && V3.layer ? (d.img[V3.layer] ??= thermalImage(d, T.grid, V3.layer)) : null, noMotion() ? 1 : 450);
  sc.ovA = V3.wind && V3.layer === 'lee' ? 0.5 : 1;   // Lee-Fläche zarter, damit die Wirbel darauf sichtbar bleiben
  if (!reg) v3dHourData();
  const c3 = await c3p;
  if (tok !== V3.tok || V3.scene !== sc) return;
  V3.c3 = !!c3; V3.satC = !!satC;
  sc.cloudsOn = satC ? true : !!V3.clouds;
  if (!(V3.satPlay && satC)) sc.setClouds(satC || (c3 ? cloudsIch(c3, d, s.lat, s.lon) : cloudsFor(d, s.lat, s.lon, reg ? null : V3.hr?.cloudBase)), noMotion() ? 1 : V3.playing ? 1400 : 700);
  v3dWind(d);
  v3dThermals(d);
  v3dIch(iso, tok);
  if (reg) { v3dRegionMarkers(); v3dRegionHud(err); } else v3dSiteHud(err);
}
/* ---- Thermik zum Sehen: über den stärksten Stellen steigt ein Schlauch auf, vom Wind geneigt, bis zur Thermikobergrenze
   oder zur Wolkenbasis. Mit der Stunde wachsen und schrumpfen die Schläuche. Alles Schätzung, wie die Thermik-Ebene. */
function thermalSpots(sc, d) {
  const g = T.grid, R = sc.R, c = sc.c, dLa = R / 111320, dLo = R / sc.mLon;
  const x0 = Math.max(1, Math.floor((c.lon - dLo - g.lo0) / g.dlo)), x1 = Math.min(g.nx - 2, Math.ceil((c.lon + dLo - g.lo0) / g.dlo));
  const y0 = Math.max(1, Math.floor((c.lat - dLa - g.la0) / g.dla)), y1 = Math.min(g.ny - 2, Math.ceil((c.lat + dLa - g.la0) / g.dla));
  const st = Math.max(1, Math.ceil(Math.max(x1 - x0, y1 - y0) / 64)), cand = [];
  for (let y = y0; y <= y1; y += st) for (let x = x0; x <= x1; x += st) {
    const lat = g.la0 + y * g.dla, lon = g.lo0 + x * g.dlo;
    if (haversineKm(c.lat, c.lon, lat, lon) * 1000 > R * 0.86) continue;
    const t = thermalCell(d, g, y * g.nx + x, lat, lon);
    if (t.v >= 0.1 && num(t.top) && t.reach > 250) cand.push({ lat, lon, v: t.v, top: t.top, wstar: t.wstar });
  }
  cand.sort((a, b) => b.v - a.v);
  // nur was neben der besten Stelle besteht: an schwachen Tagen wenige, an starken viele Schläuche
  const out = [], sep = Math.max(650, R * 0.13), max = R > 12000 ? 14 : 10, vMin = (cand[0]?.v || 0) * 0.45;
  for (const p of cand) { if (out.length >= max || p.v < vMin) break; if (out.every(q => haversineKm(p.lat, p.lon, q.lat, q.lon) * 1000 > sep)) out.push(p); }
  return out;
}
function v3dThermals(d) {
  const sc = V3.scene;
  if (!sc) return;
  if (!d || V3.layer !== 'thermal') { sc.setTris('therm', null); sc.setLines('thermL', null); sc.setLines('thermC', null); sc.setStreaks('therm', null); V3.tsim = null; V3.thN = null; return; }
  const glowSpots = [];
  const spots = thermalSpots(sc, d), base = sc.clouds?.deck ? sc.clouds.base : null;
  const tris = [], lines = [], caps = [], col = [1, 0.66, 0.2];
  for (const [i, p] of spots.entries()) {
    const g0 = sc.ground(p.lat, p.lon), capped = num(base) && base < p.top, top = Math.max(g0 + 200, capped ? base : p.top), H = top - g0;
    const lv = windLevels(d, p.lat, p.lon), w = lv[1] || lv[0] || [0, 0], kmh = Math.hypot(w[0], w[1]);
    // der Wind neigt den Schlauch: je schwächer das Steigen, desto flacher
    const lean = Math.min(H * 0.7, kmh / 3.6 / Math.max(1.2, p.wstar || 1.5) * H * 0.55), lx = kmh > 0.5 ? w[0] / kmh * lean : 0, lz = kmh > 0.5 ? -w[1] / kmh * lean : 0;
    const r0 = Math.max(40, Math.min(300, sc.R * 0.011)) * (0.7 + 0.6 * p.v), r1 = r0 * 1.9;
    const A = sc.toLocal(p.lat, p.lon, g0), B = [A[0] + lx, top * sc.ex, A[2] + lz], a = 0.14 + 0.22 * p.v, n = 16;
    glowSpots.push({ A, lean: [lx, lz], H, climb: p.wstar || 1.5, v: p.v });
    if (window.AFCMotion) { const cp = []; for (let k = 0; k <= 20; k++) { const [la, lo] = sc.toGeo(B[0] + Math.cos(k / 20 * 2 * Math.PI) * r1, B[2] + Math.sin(k / 20 * 2 * Math.PI) * r1); cp.push([la, lo, top]); } caps.push({ pts: cp, color: capped ? [1, 1, 1, 0.9] : [1, 0.74, 0.3, 0.55], width: 1.8 }); continue; }
    const ring = (C, r, k) => [C[0] + Math.cos(k / n * 2 * Math.PI) * r, C[1], C[2] + Math.sin(k / n * 2 * Math.PI) * r];
    for (let k = 0; k < n; k++) {
      const a0 = ring(A, r0, k), a1 = ring(A, r0, k + 1), b0 = ring(B, r1, k), b1 = ring(B, r1, k + 1);
      tris.push(...b0, ...col, a, ...a0, ...col, a * 0.2, ...b1, ...col, a, ...b1, ...col, a, ...a0, ...col, a * 0.2, ...a1, ...col, a * 0.2);
    }
    // aufsteigende Fäden: zwei Wendeln im Schlauch, die nach oben fliessen
    const geo = (x, z) => sc.toGeo(x, z), turns = Math.max(1.2, H / 520), N = Math.round(18 * turns);
    for (let h = 0; h < 2; h++) {
      const pts = [], cols = [];
      for (let k = 0; k <= N; k++) {
        const t = k / N, ang = t * turns * 2 * Math.PI + h * Math.PI + i, r = (r0 + (r1 - r0) * t) * 0.72;
        const [la, lo] = geo(A[0] + lx * t + Math.cos(ang) * r, A[2] + lz * t + Math.sin(ang) * r);
        pts.push([la, lo, g0 + H * t]); cols.push([1, 0.82 - 0.1 * t, 0.42, (0.35 + 0.5 * p.v) * Math.min(1, t * 5) * Math.min(1, (1 - t) * 4 + 0.25)]);
      }
      lines.push({ pts, colors: cols, width: 2.6, speed: 0.3 + 0.16 * (p.wstar || 1.5), phase: i * 311 + h * 170 });
    }
    // Deckel: wo der Schlauch endet (weiss an der Wolkenbasis, sonst in der Farbe des Schlauchs)
    const cp = []; for (let k = 0; k <= 20; k++) { const [la, lo] = geo(B[0] + Math.cos(k / 20 * 2 * Math.PI) * r1, B[2] + Math.sin(k / 20 * 2 * Math.PI) * r1); cp.push([la, lo, top]); }
    caps.push({ pts: cp, color: capped ? [1, 1, 1, 0.9] : [1, 0.74, 0.3, 0.75], width: 2.2 });
  }
  V3.thN = spots.length;
  if (window.AFCMotion) {
    // Thermik als Glow-Säule: Teilchen kreisen nach oben, je stärker, desto heller und schneller
    V3.tsim = glowSpots.length ? AFCMotion.thermals(sc, glowSpots, { n: motionBudget(0.55), calm: calmOn(), glow: MO.glow }) : null;
    sc.setStreaks('therm', V3.tsim);
    sc.setTris('therm', null); sc.setLines('thermL', null); sc.setLines('thermC', caps, { bias: 0.001 });
    return;
  }
  sc.setTris('therm', tris);
  sc.setLines('thermL', lines, { flow: 520, alpha: 1, bias: 0.001 });
  sc.setLines('thermC', caps, { bias: 0.001 });
}
/* 3D: die Thermiksäule aus ICON-CH1 über jedem Startplatz im Bild (mit Ebene «Thermik»): warmer, nach oben
   verblassender Zylinder vom Start bis zur Obergrenze, an der Wolkenbasis ein weisser Ring mit Wolkendeckel. */
/* ---- Atmende Thermiksäulen: über jedem Startplatz wächst die Säule (MeteoSchweiz ICON-CH1) am Vormittag stufenlos in die Höhe
   und sinkt am Abend wieder zusammen; Lichtfäden steigen darin auf, schneller bei stärkerem Steigen. Zwischen den Stunden gemischt. */
const ICHD = new Map();
async function ichSeries(date) {
  const c = ICHD.get(date);
  if (c && Date.now() - c.at < 10 * 60000) return c.d;
  try {
    const r = await fetch(`/api/thermiksaeule?from=${encodeURIComponent(filmIso(date, 5))}&to=${encodeURIComponent(filmIso(date, 21))}`);
    const d = r.ok ? await r.json() : null;
    if (d?.series) { ICHD.set(date, { at: Date.now(), d }); if (ICHD.size > 4) ICHD.delete(ICHD.keys().next().value); }
    return d;
  } catch { return null; }
}
/** Säule eines Startplatzes zur Zeit t (ms) aus der Stundenreihe [[t, top, base, wstar]]: { top, capped, wstar } oder null.
    Fehlt die Thermik in einer der beiden Stunden, wächst die Säule vom Boden aus (oder sinkt dorthin zurück). */
function ichAt(rows, t, alt, g0) {
  if (!rows?.length) return null;
  let i = rows.findIndex(r => r[0] > t);
  if (i === 0) return null;
  if (i < 0) i = rows.length;
  const A = rows[i - 1], B = rows[i];
  const use = r => (r ? ichUse({ top: r[1], base: r[2], wstar: r[3] }, alt) : null);
  const ua = use(A), ub = B && B[0] - A[0] <= 2 * 3600000 ? use(B) : null;
  const f = ub || ua ? (B ? Math.max(0, Math.min(1, (t - A[0]) / (B[0] - A[0]))) : 0) : 0;
  if (!B && t - A[0] > 30 * 60000) return null;
  if (!ua && !ub) return null;
  // weich: Ein- und Ausschwingen statt linearer Knicke zur vollen Stunde
  const e = f * f * (3 - 2 * f), ga = Math.max(alt, g0);
  const top = (ua ? ua.top : ga) + ((ub ? ub.top : ga) - (ua ? ua.top : ga)) * e;
  const wstar = (ua?.wstar || 0) + ((ub?.wstar || 0) - (ua?.wstar || 0)) * e;
  return { top, wstar, capped: e < 0.5 ? !!ua?.capped : !!ub?.capped, fade: ua && ub ? 1 : ua ? 1 - e : e };
}
async function v3dIch(iso, tok) {
  const sc = V3.scene;
  if (!sc) return;
  if (V3.layer !== 'thermal') return v3dIchClear();
  const date = S.plan?.dates?.[S.day];
  const ser = date ? await ichSeries(date) : null;
  if (tok !== V3.tok || V3.scene !== sc || V3.layer !== 'thermal') return;
  if (ser?.series) { V3.ichSer = { date, s: ser.series }; return v3dIchT(); }
  // ohne Reihe: wie bisher je volle Stunde
  V3.ichSer = null;
  const d = await ichHour(iso);
  if (tok !== V3.tok || V3.scene !== sc) return;
  if (!d?.sites || V3.layer !== 'thermal') return v3dIchClear();
  ichDraw(sc, S.plan.sites.map(o => ({ o, u: ichUse(d.sites[o.id], o.alt) })));
}
function v3dIchClear() { const sc = V3.scene; sc?.setTris('ich', null); sc?.setLines('ichC', null); sc?.setLines('ichF', null); V3.ichN = 0; V3.ichSer = null; }
/** Säulen zur Zeit des Zeitreglers (V3.t, stufenlos), höchstens etwa zehnmal pro Sekunde neu gebaut. */
function v3dIchT(force = true) {
  const sc = V3.scene, ser = V3.ichSer;
  if (!sc || !ser || V3.layer !== 'thermal' || ser.date !== S.plan?.dates?.[S.day]) return;
  const now = performance.now();
  if (!force && now - (V3.ichT0 || 0) < 90) return;
  V3.ichT0 = now;
  const t = nowMode() && V3.hour === nowHourToday() && !V3.playing && Math.abs((V3.t ?? V3.hour) - V3.hour) < 0.02 ? Date.now() : Date.parse(filmIso(ser.date, Math.floor(V3.t ?? V3.hour))) + ((V3.t ?? V3.hour) % 1) * 3600000;
  ichDraw(sc, S.plan.sites.map(o => ({ o, u: num(o.lat) ? ichAt(ser.s[o.id], t, o.alt, sc.ground(o.lat, o.lon)) : null })));
}
function ichDraw(sc, list) {
  const c = sc.c, tris = [], rings = [], threads = [], col = [1, 0.62, 0.22], n = 24;
  for (const { o, u } of list) {
    if (!u || o.blocked || !num(o.lat) || haversineKm(c.lat, c.lon, o.lat, o.lon) * 1000 > sc.R * 0.88) continue;
    const g0 = Math.max(o.alt, sc.ground(o.lat, o.lon)), H = u.top - g0, fade = u.fade ?? 1;
    if (H < 25) continue;
    // die Säule wird mit dem Steigen etwas dicker und kräftiger: so «atmet» sie über den Tag
    const r = Math.max(70, Math.min(260, sc.R * 0.012)) * (0.8 + Math.min(0.6, u.wstar / 4)) * (0.6 + 0.4 * fade), A = sc.toLocal(o.lat, o.lon, g0), yT = u.top * sc.ex;
    const a0 = (0.24 + Math.min(0.22, u.wstar * 0.08)) * fade;
    const P = (k, y) => [A[0] + Math.cos(k / n * 2 * Math.PI) * r, y, A[2] + Math.sin(k / n * 2 * Math.PI) * r];
    for (let k = 0; k < n; k++) {
      const b0 = P(k, A[1]), b1 = P(k + 1, A[1]), t0 = P(k, yT), t1 = P(k + 1, yT);
      tris.push(...b0, ...col, a0, ...t0, ...col, a0 * 0.35, ...b1, ...col, a0, ...b1, ...col, a0, ...t0, ...col, a0 * 0.35, ...t1, ...col, a0 * 0.35);
      if (u.capped) { const m = [A[0], yT, A[2]]; tris.push(...m, 1, 1, 1, 0.55 * fade, ...t0, 1, 1, 1, 0.42 * fade, ...t1, 1, 1, 1, 0.42 * fade); }
    }
    const ring = []; for (let k = 0; k <= n; k++) { const q = P(k, yT), [la, lo] = sc.toGeo(q[0], q[2]); ring.push([la, lo, u.top]); }
    rings.push({ pts: ring, color: u.capped ? [1, 1, 1, 0.95 * fade] : [1, 0.7, 0.3, 0.85 * fade], width: 2.4 });
    // aufsteigende Lichtfäden: drei je Säule, Tempo nach dem Steigen (w*)
    for (let k = 0; k < 3; k++) {
      const q = P(k * 8 + 3, 0), qx = A[0] + (q[0] - A[0]) * 0.45, qz = A[2] + (q[2] - A[2]) * 0.45, [la, lo] = sc.toGeo(qx, qz);
      threads.push({ pts: [[la, lo, g0 + 10], [la, lo, g0 + H * 0.5], [la, lo, u.top - 10]], color: [1, 0.86, 0.6, 0.9 * fade], width: 2, speed: 0.35 + Math.min(1.2, u.wstar * 0.45), phase: k * 97 + (o.alt % 300) });
    }
  }
  V3.ichN = rings.length;
  sc.setTris('ich', tris.length ? tris : null);
  sc.setLines('ichC', rings.length ? rings : null, { bias: 0.001 });
  sc.setLines('ichF', threads.length ? threads : null, { bias: 0.001, flow: Math.max(160, sc.R * 0.02) });
  const nt = $('#v3dNote');
  if (nt && rings.length && !nt.textContent.includes('ICON-CH1')) nt.textContent += ' Säulen über den Startplätzen: Thermik bis zur Obergrenze oder Wolkenbasis (MeteoSchweiz ICON-CH1), stufenlos über den Tag.';
}
/** Windfäden: Stromlinien des Bodenwinds, dem Gelände entlang, als fliessende Linien 45 m über Grund. */
function windLines3d(sc, d) {
  const g = T.grid, R = sc.R, n = 12, lines = [], step = Math.max(170, R * 0.03), agl = Math.max(45, R * 0.004);
  let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    let x = (-1 + (i + 0.15 + 0.7 * rnd()) * 2 / n) * R, z = (-1 + (j + 0.15 + 0.7 * rnd()) * 2 / n) * R;
    const ph = rnd(), pts = []; let sum = 0;
    for (let k = 0; k < 15 && Math.hypot(x, z) < R * 0.93; k++) {
      const [lat, lon] = sc.toGeo(x, z), w = terrainFlow(windLevels(d, lat, lon)[0], g, lat, lon), v = w ? Math.hypot(w[0], w[1]) : 0;
      if (v < 1.5) break;
      pts.push([lat, lon, null]); sum += v;
      x += w[0] / v * step; z -= w[1] / v * step;
    }
    if (pts.length < 4) continue;
    const kmh = sum / pts.length;
    lines.push({ pts, agl, color: windColor(kmh), width: 2.4, speed: 0.1 + kmh * 0.0095, phase: ph * 2400 });
  }
  return lines;
}
/* ---- WindNinja (US Forest Service): Bodenwind im Gelände, für 16 Richtungen im Voraus gerechnet (tools/windninja.py, lib/wn.js).
   Je Zelle und Richtung ein Faktor und eine Ablenkung; zwischen den Richtungen weich gemischt, linear im Tempo der Prognose. */
const WN = { f: null, key: '', p: null };
const WN_NOTE = () => (WN.f && V3.scene && wnCovers(V3.scene.c.lat, V3.scene.c.lon, V3.scene.R * 0.5) ? (WN.f.anteil < 0.95 ? 'Wind am Boden rund um den Startplatz mit WindNinja im Gelände gerechnet (100 m), weiter weg geschätzt.' : 'Wind am Boden mit WindNinja im Gelände gerechnet (100 m).') : 'Wind am Boden folgt dem Gelände (Schätzung).');
function wnCovers(lat, lon, R) {
  const F = WN.f; if (!F) return false;
  const dLa = R / 111320, dLo = R / (111320 * Math.cos(lat * D2R));
  return lat - dLa >= F.la0 && lat + dLa <= F.la0 + (F.ny - 1) * F.dla && lon - dLo >= F.lo0 && lon + dLo <= F.lo0 + (F.nx - 1) * F.dlo;
}
function wnEnsure(lat, lon, R) {
  if (wnCovers(lat, lon, R)) return Promise.resolve(true);
  const dLa = R / 111320, dLo = R / (111320 * Math.cos(lat * D2R)), b = [lat - dLa, lon - dLo, lat + dLa, lon + dLo].map(v => v.toFixed(3)).join(',');
  if (WN.key === b && WN.p) return WN.p;
  WN.key = b;
  return (WN.p = fetch(`/api/wn?b=${b}&n=${R > 15000 ? 280 : 200}`).then(r => (r.ok ? r.arrayBuffer() : null)).then(buf => {
    if (!buf) return false;
    const hl = new DataView(buf).getUint32(0, true), h = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, hl)));
    h.u8 = new Uint8Array(buf, 4 + hl); h.i8 = new Int8Array(buf, 4 + hl); WN.f = h;
    return true;
  }).catch(() => false));
}
/** Bodenwind w = [u, v] km/h an einem Punkt nach WindNinja; null ausserhalb des gerechneten Gebiets. */
function wnFlow(w, lat, lon) {
  const F = WN.f;
  if (!F || !w) return null;
  const fx = (lon - F.lo0) / F.dlo, fy = (lat - F.la0) / F.dla;
  if (fx < 0 || fy < 0 || fx > F.nx - 1 || fy > F.ny - 1) return null;
  const s = Math.hypot(w[0], w[1]);
  if (s < 0.05) return w;
  const from = (Math.atan2(-w[0], -w[1]) / D2R + 360) % 360, dr = from / (360 / F.dirs), d0 = Math.floor(dr) % F.dirs, d1 = (d0 + 1) % F.dirs, t = dr - Math.floor(dr);
  const N = F.nx * F.ny, x0 = Math.min(F.nx - 2, Math.floor(fx)), y0 = Math.min(F.ny - 2, Math.floor(fy)), tx = fx - x0, ty = fy - y0, k = y0 * F.nx + x0;
  if (F.loch && !(F.u8[k] && F.u8[k + 1] && F.u8[k + F.nx] && F.u8[k + F.nx + 1])) return null;       // hier ist nichts gerechnet
  const bil = (A, o) => (A[o + k] * (1 - tx) + A[o + k + 1] * tx) * (1 - ty) + (A[o + k + F.nx] * (1 - tx) + A[o + k + F.nx + 1] * tx) * ty;
  const fA = bil(F.u8, d0 * 2 * N), fB = bil(F.u8, d1 * 2 * N), aA = bil(F.i8, d0 * 2 * N + N), aB = bil(F.i8, d1 * 2 * N + N);
  const sp = s * (fA + (fB - fA) * t) / F.fScale, to = (from + aA + (aB - aA) * t + 180) * D2R;
  return [Math.sin(to) * sp, Math.cos(to) * sp];
}
/** Wind für die Teilchen: Bodenwind im Gelände (WindNinja, sonst Schätzung) und Höhenwind (ca. 2000 m) an einem Punkt, in km/h. */
// WindNinja rechnet aus dem grossräumigen Wind (grobes Raster); ausserhalb seiner Gebiete fliesst der feine ICON-CH1-Wind dem Gelände entlang
const windSampler = d => (lat, lon) => { const lv = windLevels(d, lat, lon), g = wnFlow(windLevels(d, lat, lon, true)[0], lat, lon) || terrainFlow(lv[0], T.grid, lat, lon); return g ? { g, a: lv[1] || lv[0] } : null; };
/** Zwei Stunden weich gemischt (Zeitregler zwischen den vollen Stunden). */
const windSamplerMix = (a, b, f) => { const A = windSampler(a), B = windSampler(b); return (lat, lon) => { const p = A(lat, lon), q = B(lat, lon); if (!p || !q) return p || q; const m = (x, y) => [x[0] + (y[0] - x[0]) * f, x[1] + (y[1] - x[1]) * f]; return { g: m(p.g, q.g), a: m(p.a, q.a) }; }; };
/** 3D-Wind als feine Lichtfäden: viele Teilchen wie im Tunnel-Vorbild (ein Faden kostet wenig) */
const windBudget = (k = 1) => Math.round((innerWidth < 700 ? 26000 : 60000) * k);   // wird automatisch weniger, wenn das Gerät ruckelt
const motionBudget = (k = 1) => Math.round((innerWidth < 700 ? 4200 : 6500) * k);   // so viel, dass der Wind lebt, so wenig, dass die Karte erkennbar bleibt
/** Wind in 3D als leuchtender Partikelstrom (motion.js): Tempo und Farbe aus dem Modell, Lee-Wirbel hinter den Graten. */
function v3dWind(d) {
  const sc = V3.scene;
  if (!sc) return;
  sc.setLines('wind', null);
  if (!V3.wind || !d || !window.AFCMotion) { sc.setStreaks('wind', null); V3.wsim = null; return; }
  if (V3.wsim && sc.streaks.get('wind')?.sim === V3.wsim) { V3.wsim.leeLight = V3.layer === 'lee'; if (!v3dBetween()) V3.wsim.setField(windSampler(d)); sc.invalidate(); return; }
  V3.wsim = AFCMotion.wind(sc, windSampler(d), { n: windBudget(), calm: calmOn(), glow: MO.glow });
  V3.wsim.leeLight = V3.layer === 'lee';
  sc.setStreaks('wind', V3.wsim);
  // WindNinja-Feld nachladen; sobald es da ist, fliessen die Teilchen im gerechneten Geländewind
  if (!wnCovers(sc.c.lat, sc.c.lon, sc.R)) wnEnsure(sc.c.lat, sc.c.lon, sc.R).then(ok => { if (ok && V3.scene === sc && V3.wsim && V3.d) { V3.wsim.setField(windSampler(V3.d)); sc.invalidate(); } });
}
/** Kabel, Seilbahnen und hohe Hindernisse des BAZL im Ausschnitt. */
async function v3dCables() {
  const sc = V3.scene, tok = V3.tok;
  if (!sc) return;
  const clear = () => { for (const k of ['cabH', 'cab', 'rope', 'obpt']) sc.setLines(k, null); };
  if (!V3.cables) return clear();
  if (!V3.obst) {
    const dLa = sc.R / 111320, dLo = sc.R / sc.mLon, c = sc.c;
    try {
      const r = await fetch('/api/obstacles?b=' + [c.lat - dLa, c.lon - dLo, c.lat + dLa, c.lon + dLo].map(v => v.toFixed(3)).join(','));
      const j = await r.json().catch(() => ({}));
      if (tok !== V3.tok) return;
      if (r.status === 202) { setTimeout(() => { if (tok === V3.tok) v3dCables(); }, 8000); return; }
      if (!r.ok) throw new Error(j.error || 'HTTP ' + r.status);
      V3.obst = j.items || [];
      V3.obstErr = false;
    } catch { if (tok !== V3.tok) return; V3.obstN = null; V3.obstErr = true; return v3dSiteHud(); }
  }
  const inside = p => haversineKm(sc.c.lat, sc.c.lon, p[0], p[1]) * 1000 < sc.R * 0.96;
  const wire = [], rope = [], halo = [], pole = [];
  let n = 0;
  for (const it of V3.obst) {
    if (it.k === 'pt') { const p = it.g?.[0]?.[0]; if (p && inside(p) && num(it.h)) { const h0 = sc.ground(p[0], p[1]); pole.push({ pts: [[p[0], p[1], h0], [p[0], p[1], h0 + Math.max(25, it.h)]], color: '#ff453a', width: 3 }); } continue; }
    let any = false;
    for (const ln of it.g || []) {
      // nur Abschnitte ganz im Ausschnitt, sonst hingen Linien neben der Reliefscheibe in der Luft
      let run = [];
      const flush = () => { if (run.length > 1) { any = true; halo.push({ pts: run, agl: 14, color: [1, 1, 1, 0.85], width: it.k === 'rope' ? 5.5 : 4.5 }); (it.k === 'rope' ? rope : wire).push({ pts: run, agl: 14, color: it.k === 'rope' ? '#b36bff' : '#ff453a', width: it.k === 'rope' ? 3 : 2.4 }); } run = []; };
      for (const p of ln) { if (inside(p)) run.push([p[0], p[1], null]); else flush(); }
      flush();
    }
    if (any) n++;
  }
  V3.obstN = n;
  sc.setLines('cabH', halo, { xray: true, bias: 0.0008 });
  sc.setLines('cab', wire, { xray: true, dash: 70, bias: 0.001 });
  sc.setLines('rope', rope, { xray: true, bias: 0.001 });
  sc.setLines('obpt', pole, { xray: true });
  if (V3.mode === 'site') v3dSiteHud();
}
/** Landevolte am Landeplatz im Gelände: Gegenanflug, Queranflug, Endanflug, mit Wind und einem Schirm, der sie abfliegt. */
async function v3dVolte(on) {
  const sc = V3.scene, l = V3.land, tok = V3.tok;
  if (!sc || !l) return;
  if (on && !landObst(l) && LAND_OB.get(l.id) instanceof Promise) { await LAND_OB.get(l.id); if (tok !== V3.tok || V3.scene !== sc) return; }
  const card = $('#v3dCard');
  if (!on) {
    V3.volte = null; sc.setPov(null); sc.canvas.classList.remove('cut'); $('#v3dStage')?.classList.remove('pov');
    for (const k of ['volte', 'volteF', 'volteW']) sc.setLines(k, null);
    sc.setTris('volteC', null); card.hidden = true;
    v3dSiteMarkers(); v3dCam(V3.home, 1500);
    return;
  }
  const wind = landWind(l, V3.hr), v = volteFor(l, wind);
  if (v.h == null) { toast('Für die Volte fehlt eine Windangabe. Du kannst sie beim Landeplatz selbst eintragen.'); return; }
  const mLo = 111320 * Math.cos(l.lat * D2R), go = (p, deg, m) => [p[0] + Math.cos(deg * D2R) * m / 111320, p[1] + Math.sin(deg * D2R) * m / mLo];
  const T0 = [l.lat, l.lon], P2 = go(T0, v.h + 180, 200), P1 = go(P2, v.side === 'R' ? v.h + 90 : v.h - 90, 160), P0 = go(P1, v.h, 280);
  const g0 = sc.ground(l.lat, l.lon), at = (p, agl) => [p[0], p[1], Math.max(sc.ground(p[0], p[1]), g0) + agl];
  const pts = [at(P0, 170), at(P1, 105), at(P2, 55), at(T0, 3)];
  sc.setLines('volte', [{ pts: pts.slice(0, 3), color: '#ffffff', width: 5 }], { dash: 34, xray: true });
  sc.setLines('volteF', [{ pts: pts.slice(2), color: '#35d07f', width: 6 }], { xray: true });
  sc.setTris('volteC', V3.volte?.pov ? null : sc.curtain(pts, '#ffffff', 0.2, 0.02));
  if (wind) {
    // drei Windfäden über dem Platz: zeigen, wohin der Wind weht
    const side = d => go(T0, wind.dir + 90, d);
    sc.setLines('volteW', [-130, 0, 130].map((d, i) => ({ pts: [go(side(d), wind.dir, 330), side(d), go(side(d), wind.dir + 180, 330)].map(p => at(p, 30)), color: '#4aa8ff', width: 3, speed: 0.55, phase: i * 220 })), { flow: 660, xray: true });
  } else sc.setLines('volteW', null);
  const len = [0]; for (let i = 1; i < pts.length; i++) len.push(len[i - 1] + haversineKm(pts[i - 1][0], pts[i - 1][1], pts[i][0], pts[i][1]) * 1000);
  V3.volte = { pts, len, t0: performance.now(), pov: !!V3.volte?.pov, yaw: null };
  const off = v.mine && wind ? Math.abs(((wind.dir - v.mine.dir) % 360 + 540) % 360 - 180) : null;
  card.innerHTML = `<b>Volte ${v.side === 'R' ? 'rechts' : 'links'}, Endanflug nach ${dirLabel(v.h)}</b>
    <p class="fine">${v.mine ? 'Deine Angabe.' : `Vorschlag gegen den Wind${v.R ? `, Seite nach Platzregel bei ${v.tal ? 'Talwind' : 'Bergwind'}` : v.ob ? ', Seite nach den Kabeln, Platzregeln vor Ort prüfen' : ', Seite und Hindernisse vor Ort klären'}.`}${wind ? ` Blau: Wind aus ${dirLabel(wind.dir)} (${esc(wind.src)}).` : ''} Grün ist der Endanflug.</p>
    ${noMotion() ? '' : `<button type="button" class="v3d-chip v3d-vpov" data-act="v3dvpov" aria-pressed="${!!V3.volte.pov}">Aus Pilotensicht anfliegen</button>`}
    ${volteCabText(v)}
    ${off != null && off > 100 ? '<p class="volte-warn" role="alert">Rückenwind auf deinem Endanflug. Anders einteilen.</p>' : ''}${(l.notes || []).slice(0, 1).map(n => `<p class="volte-warn">${esc(n)}</p>`).join('')}`;
  card.hidden = false;
  v3dSiteMarkers();
  v3dCam({ lat: (P1[0] + T0[0]) / 2, lon: (P1[1] + T0[1]) / 2, alt: g0 + 60, az: (v.h + (v.side === 'R' ? -38 : 38) + 360) % 360, el: 40, dist: Math.max(1150, sc.R * 0.125) }, 1700);
}
function v3dSiteFrame(ts, dt) {
  const sc = V3.scene;
  let busy = false;
  const reg = V3.mode === 'region';
  if (V3.playing) {
    V3.t = Math.min(20, V3.t + dt / (reg ? 2600 : 1500));
    if (reg && V3.tour && !sc.flying) {
      // Überflug: die Kamera wandert mit der Sonne von Südosten nach Südwesten, so liegen die besonnten Hänge im Blick
      const u = (V3.t - 6) / 14, c = sc.cam, q = Math.min(1, dt / 900);
      c.az = lerpDeg(c.az, -62 + 124 * u, q); c.el += (36 - 7 * Math.sin(Math.PI * u) - c.el) * q; c.dist *= Math.pow(sc.R * (1.85 - 0.3 * Math.sin(Math.PI * u)) / c.dist, q);
    }
    const h = Math.min(19, Math.floor(V3.t)), f = V3.t - h, a = FILM.frames?.[h - FILM.H0], b = FILM.frames?.[h + 1 - FILM.H0];
    if (a && b && ts - V3.shT > 130) { V3.shT = ts; sc.setSun({ elev: a.sunPos.elev + (b.sunPos.elev - a.sunPos.elev) * f, az: lerpDeg(a.sunPos.az, b.sunPos.az, f) }); }
    $('#v3dHourT').textContent = filmClock(V3.t) + ' Uhr'; $('#v3dHour').value = V3.t;
    v3dIchT(false);
    const hh = Math.round(V3.t);
    if (hh !== V3.hour) { V3.hour = hh; v3dApply(); }
    if (V3.t >= 20) v3dPlay(false); else busy = true;
  }
  const vo = V3.volte;
  if (vo && !noMotion()) {
    // Schirm fliegt die Volte in 9 s ab, hält kurz am Boden und beginnt neu
    const T = vo.pov ? 16000 : 9000, ph = (performance.now() - vo.t0) % (T + 1500), u = Math.min(1, ph / T) * vo.len[3];
    let i = 1; while (i < 3 && vo.len[i] < u) i++;
    const k = (u - vo.len[i - 1]) / Math.max(1, vo.len[i] - vo.len[i - 1]), a = vo.pts[i - 1], b = vo.pts[i];
    const p = [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k + (vo.pov ? 2 : 0)];
    if (vo.pov) {
      // Blick entlang des Schenkels, in den Kurven weich mitgedreht; vor dem Neubeginn kurz abblenden
      const brg = (Math.atan2((b[1] - a[1]) * sc.mLon, (b[0] - a[0]) * 111320) / D2R + 360) % 360;
      vo.yaw = vo.yaw == null || ph < (vo.ph ?? 0) ? brg : lerpDeg(vo.yaw, brg, 1 - Math.exp(-dt / 420));
      sc.setPov({ lat: p[0], lon: p[1], alt: p[2], yaw: vo.yaw, pitch: -4 - 8 * Math.min(1, (p[2] - vo.pts[3][2]) / 60) });   // kurz vor dem Boden hebt sich der Blick
      sc.canvas.classList.toggle('cut', ph > T + 1180);
    }
    vo.ph = ph;
    sc.moveMarker('gl', p[0], p[1], p[2]);
    busy = true;
  }
  return busy;
}
/** Zeitregler stufenlos (Scroll = Zeit): Sonne, Schatten und Windströmung gleiten zwischen den Stunden, Thermik und Wolken je volle Stunde. */
/** Steht der Zeitregler zwischen zwei vollen Stunden (und der Tagesfilm ist geladen), mischt v3dScrub Sonne und Wind; v3dApply springt dann nicht zurück. */
function v3dBetween() { const date = S.plan?.dates?.[S.day]; return Math.abs((V3.t ?? V3.hour) - V3.hour) > 0.02 && !!FILM.frames && FILM.date === date; }
function v3dScrub(t) {
  const sc = V3.scene;
  if (!sc || (V3.mode !== 'site' && V3.mode !== 'region')) return;
  V3.t = Math.min(20, Math.max(6, t));
  const sl = $('#v3dHour'); if (sl && Math.abs(Number(sl.value) - V3.t) > 0.01) sl.value = V3.t;
  $('#v3dHourT').textContent = filmClock(V3.t) + ' Uhr';
  const date = S.plan?.dates?.[S.day], fr = FILM.frames && FILM.date === date ? FILM.frames : null;
  if (!fr) { if (!V3.filmReq && date) V3.filmReq = filmLoad().catch(() => {}).finally(() => { V3.filmReq = null; }); }
  else {
    const h = Math.min(19, Math.floor(V3.t)), f = V3.t - h, a = fr[h - FILM.H0], b = fr[h + 1 - FILM.H0];
    if (a && b) {
      sc.setSun({ elev: a.sunPos.elev + (b.sunPos.elev - a.sunPos.elev) * f, az: lerpDeg(a.sunPos.az, b.sunPos.az, f) });
      const now = performance.now();
      if (V3.wsim && now - (V3.wT || 0) > 110) { V3.wT = now; V3.wsim.setField(windSamplerMix(a, b, f)); }
    }
  }
  v3dIchT(false);
  const hh = Math.round(V3.t);
  if (hh !== V3.hour) { V3.hour = hh; clearTimeout(V3.scrubT); V3.scrubT = setTimeout(v3dApply, 90); }
  sc.invalidate();
}
async function v3dPlay(on) {
  const sc = V3.scene, btn = $('#v3dPlay'), sl = $('#v3dHour');
  if (!sc || (V3.mode !== 'site' && V3.mode !== 'region') || !btn) return;
  if (!on) {
    V3.playing = false; V3.hour = Math.min(20, Math.max(6, Math.round(V3.t))); V3.t = V3.hour;
    btn.setAttribute('aria-pressed', 'false'); btn.classList.remove('busy'); sl.step = 'any'; sl.value = V3.hour; $('#v3dHourT').textContent = V3.hour + ' Uhr';
    return v3dApply();
  }
  if (V3.satPlay) v3dSatFilm(false);
  const tok = V3.tok;
  btn.classList.add('busy');
  try { await filmLoad(); } catch (e) { if (tok === V3.tok) { btn.classList.remove('busy'); toast('Tag abspielen: ' + errTxt(e)); } return; }
  if (tok !== V3.tok) return;
  // Bilder der gewählten Ebene für alle Stunden vorab rechnen, damit der Tag ohne Ruckeln läuft
  if (V3.layer && FILM.frames) {
    let last = performance.now();
    for (const d of new Set(FILM.frames)) {
      d.img[V3.layer] ??= thermalImage(d, T.grid, V3.layer);
      if (performance.now() - last > 40) { await new Promise(r => setTimeout(r, 0)); last = performance.now(); if (tok !== V3.tok) return; }
    }
  }
  btn.classList.remove('busy'); btn.setAttribute('aria-pressed', 'true'); sl.step = 'any';
  if (V3.t >= 19.9) V3.t = FILM.H0;
  V3.playing = true; V3.shT = 0; sc.invalidate();
}

/* ---- Tagesfilm in 3D: Überflug über die Region; Sonne und Schatten, Wolken, Wind und Thermik laufen durch den Tag */
function v3dRegionBar() {
  return `<div class="v3d-chips" role="group" aria-label="Was im Gelände gezeigt wird">${v3dChip('v3dtog', 'wind', 'Wind', V3.wind)}${v3dChip('v3dtog', 'clouds', 'Wolken', V3.clouds)}${v3dLayerChips()}${v3dChip('v3dtour', '', 'Überflug', V3.tour)}</div>
    <div class="v3d-time"><button type="button" class="film-btn" id="v3dPlay" data-act="v3dplay" aria-pressed="false" aria-label="Tag abspielen" title="Tag abspielen">${PLAY_SVG}</button><b id="v3dHourT">${V3.hour} Uhr</b><input id="v3dHour" type="range" min="6" max="20" step="any" value="${V3.hour}" aria-label="Uhrzeit im Tagesfilm"></div>
    <p class="fine v3d-note" id="v3dNote"></p>`;
}
async function open3dRegion() {
  if (!S.plan) return;
  if (!window.AFC3D?.supported()) { toast('Dieses Gerät kann die 3D-Ansicht nicht darstellen.'); return; }
  if (FILM.playing || FILM.busy) filmStop();
  v3dEnd();
  const tok = V3.tok, all = S.plan.sites.filter(x => !x.blocked && num(x.lat) && num(x.lon)), fav = all.filter(x => S.fav.has(x.id)), pts = fav.length ? fav : all;
  if (!pts.length) { toast('Für den Tagesfilm fehlen Startplätze.'); return; }
  Object.assign(V3, { mode: 'region', site: null, land: null, hour: 9, t: 9, layer: 'thermal', tour: true });
  dlg('#v3dDlg', v3dShell('Tagesfilm in 3D', `${dayName(S.day)} ${dayDate(S.day)} · ${fav.length ? 'rund um deine Startplätze' : regName()}`, v3dRegionBar()));
  try {
    const g = await thermalGrid();
    if (tok !== V3.tok) return;
    // Ausschnitt um die gewählten Startplätze: mindestens 13 km, höchstens so weit das Geländeraster reicht
    const la = pts.map(x => x.lat), lo = pts.map(x => x.lon), kLo = 111.32 * Math.cos((g.la0 + g.ny * g.dla / 2) * D2R);
    const n0 = g.la0 + 0.03, n1 = g.la0 + (g.ny - 1) * g.dla - 0.03, e0 = g.lo0 + 0.04, e1 = g.lo0 + (g.nx - 1) * g.dlo - 0.04;
    let lat = (Math.min(...la) + Math.max(...la)) / 2, lon = (Math.min(...lo) + Math.max(...lo)) / 2;
    lat = Math.min(n1 - 13 / 111.32, Math.max(n0 + 13 / 111.32, lat)); lon = Math.min(e1 - 13 / kLo, Math.max(e0 + 13 / kLo, lon));
    const ext = Math.max(...pts.map(x => haversineKm(lat, lon, x.lat, x.lon))), room = Math.min((lat - n0) * 111.32, (n1 - lat) * 111.32, (lon - e0) * kLo, (e1 - lon) * kLo);
    const R = Math.round(Math.min(room, 38, Math.max(13, ext * 1.25 + 5)) * 1000);
    V3.reg = { lat, lon, sites: all.filter(x => haversineKm(lat, lon, x.lat, x.lon) * 1000 < R * 0.9) };
    const dem = await v3dDem(g, { lat, lon, radius: R });
    if (tok !== V3.tok) return;
    const sc = v3dScene(g, { lat, lon, radius: R, dem, n: dem ? undefined : 281 });
    V3.home = { lat, lon, alt: sc.ground(lat, lon), az: -62 + 124 * (V3.t - 6) / 14, el: 34, dist: R * 1.8 };
    sc.flyTo({ ...V3.home, el: 62, dist: R * 2.7 }, 0);
    v3dCam(V3.home, 2400);
    sc.onFrame = v3dSiteFrame;
    // selber drehen oder zoomen beendet den Überflug; der Film läuft weiter
    sc.onUser = () => { if (!V3.tour) return; V3.tour = false; $('#v3dBar [data-act="v3dtour"]')?.setAttribute('aria-pressed', 'false'); };
    await v3dApply();
    if (tok === V3.tok && !noMotion()) v3dPlay(true);
  } catch (e) { if (tok === V3.tok) v3dFail('Der Tagesfilm konnte nicht aufgebaut werden: ' + errTxt(e)); }
}
/* ---- Karte kippt in 3D: derselbe Ort, derselbe Ausschnitt. Die Karte neigt sich, das Gelände übernimmt aus demselben
   Blickwinkel und dreht dann weich in die Schrägsicht; beim Schliessen geht es denselben Weg zurück. */
function mapTilt(on) {
  const el = M.map?.getContainer();
  if (el) el.classList.toggle('tilted', !!on && !noMotion());
  if (!on) { mapMsg(''); $('#v3dDlg')?.classList.remove('tilt-in', 'tilt-show'); }
}
async function open3dMap() {
  if (!S.plan || !M.map) return open3dRegion();
  if (!window.AFC3D?.supported()) { toast('Dieses Gerät kann die 3D-Ansicht nicht darstellen.'); return; }
  if (FILM.playing || FILM.busy) filmStop();
  v3dEnd();
  const tok = V3.tok, dl = $('#v3dDlg'), still = noMotion(), t0 = performance.now();
  const c = M.map.getCenter(), b = M.map.getBounds(), kLo = 111320 * Math.cos(c.lat * D2R);
  const Wm = Math.abs(b.getEast() - b.getWest()) * kLo, Hm = Math.abs(b.getNorth() - b.getSouth()) * 111320;
  const hour = Math.min(20, Math.max(6, Math.round(W.hour))), layer = ['thermal', 'soar', 'lee'].find(k => T.modes.has(k)) || null;
  Object.assign(V3, { mode: 'region', site: null, land: null, hour, t: hour, layer, tour: false, tilt: true, flat: null });
  dl.classList.remove('tilt-show');
  dl.classList.toggle('tilt-in', !still);
  if (!still) { mapTilt(true); mapMsg('3D-Gelände wird aufgebaut …'); }
  dlg('#v3dDlg', v3dShell('Karte in 3D', `${dayName(S.day)} ${dayDate(S.day)} · derselbe Ausschnitt wie auf der Karte`, v3dRegionBar()));
  const show = () => { mapMsg(''); dl.classList.add('tilt-show'); };
  try {
    const g = await thermalGrid();
    if (tok !== V3.tok) return;
    const n0 = g.la0 + 0.03, n1 = g.la0 + (g.ny - 1) * g.dla - 0.03, e0 = g.lo0 + 0.04, e1 = g.lo0 + (g.nx - 1) * g.dlo - 0.04, m = 5000;
    const lat = Math.min(n1 - m / 111320, Math.max(n0 + m / 111320, c.lat)), lon = Math.min(e1 - m / kLo, Math.max(e0 + m / kLo, c.lng));
    if (haversineKm(lat, lon, c.lat, c.lng) > 12) { show(); v3dFail('Für diese Gegend hat AFC kein Geländemodell. Schiebe die Karte in die Schweiz und tippe nochmals auf 3D.'); return; }
    const room = Math.min((lat - n0) * 111320, (n1 - lat) * 111320, (lon - e0) * kLo, (e1 - lon) * kLo);
    const R = Math.round(Math.min(38000, room, Math.max(4500, Math.max(Wm, Hm) / 2 * 1.05)));
    const all = S.plan.sites.filter(x => !x.blocked && num(x.lat) && num(x.lon));
    V3.reg = { lat, lon, sites: all.filter(x => haversineKm(lat, lon, x.lat, x.lon) * 1000 < R * 0.9) };
    const dem = await v3dDem(g, { lat, lon, radius: R });
    if (tok !== V3.tok) return;
    const sc = v3dScene(g, { lat, lon, radius: R, dem, n: dem ? undefined : 281 });
    // Kamera so, dass sie zuerst etwa dasselbe zeigt wie die geneigte Karte: Norden oben, gleiche Breite
    const st = $('#v3dStage'), asp = st.clientWidth / Math.max(1, st.clientHeight);
    const dist = Math.min(R * 3.3, Math.max(R * 0.6, Math.min(Wm, 2 * R) / (0.6886 * asp)));
    V3.flat = { lat, lon, alt: sc.ground(lat, lon), az: 0, el: 46, dist };
    V3.home = { ...V3.flat, az: -24, el: 31, dist: dist * 0.86 };
    sc.flyTo(V3.flat, 0);
    sc.onFrame = v3dSiteFrame;
    sc.onUser = () => { if (!V3.tour) return; V3.tour = false; $('#v3dBar [data-act="v3dtour"]')?.setAttribute('aria-pressed', 'false'); };
    await v3dApply();
    // ist alles schon geladen, soll die Karte trotzdem erst sichtbar kippen, bevor das Gelände übernimmt
    if (!still) await new Promise(r => setTimeout(r, Math.max(0, 560 - (performance.now() - t0))));
    if (tok !== V3.tok) return;
    show();
    v3dCam(V3.home, 1900);
  } catch (e) { if (tok === V3.tok) { show(); v3dFail('Die 3D-Ansicht konnte nicht aufgebaut werden: ' + errTxt(e)); } }
}
/** Zurück zur Karte: Kamera dreht in den Blick der geneigten Karte, 3D blendet aus, die Karte richtet sich auf. */
function tiltClose() {
  const dl = $('#v3dDlg'), sc = V3.scene;
  if (!V3.tilt || noMotion() || !sc || !V3.flat || !dl.classList.contains('tilt-show')) { closeDlg(dl); return; }
  if (dl._closing) return;
  if (V3.playing) v3dPlay(false);
  sc.flyTo(V3.flat, 650);
  dl._closing = setTimeout(() => {
    dl.classList.remove('tilt-show');
    M.map?.getContainer().classList.remove('tilted');
    dl._closing = setTimeout(() => { dl._closing = 0; if (dl.open) dl.close(); }, 440);
  }, 640);
}
/** Bewertung der Startplätze zur Stunde: Favoriten gross mit Zahl, die übrigen als Punkt. */
function v3dRegionMarkers() {
  const sc = V3.scene, reg = V3.reg;
  if (!sc || !reg) return;
  const at = o => o.days?.[S.day]?.scores?.[V3.hour - S.plan.h0] ?? null, key = V3.hour + ':' + S.day + ':' + [...S.fav].join();
  if (reg.mk === key) return;
  reg.mk = key;
  v3dPillars(reg.sites);
  const fav = reg.sites.filter(o => S.fav.has(o.id)), rest = reg.sites.filter(o => !S.fav.has(o.id));
  // ohne Favoriten: die fünf Besten des Tages gross
  const big = fav.length ? fav : rest.slice().sort((a, b) => (b.days?.[S.day]?.best?.score ?? -1) - (a.days?.[S.day]?.best?.score ?? -1)).slice(0, 5);
  sc.setMarkers([
    ...big.sort((a, b) => (at(b) ?? -1) - (at(a) ?? -1)).map((o, i) => ({ id: o.id, lat: o.lat, lon: o.lon, agl: num(at(o)) && !o.blocked ? pilH(sc, at(o)) : 0, act: 'site3d', cls: 'top', yield: i > 0, title: o.name + ' in 3D ansehen', html: `<span class="v3d-pin s-${cls(at(o))}">${num(at(o)) ? at(o) : ''}</span><span class="v3d-name">${esc(o.name)}</span>` })),
    ...rest.filter(o => !big.includes(o)).map(o => ({ id: o.id, lat: o.lat, lon: o.lon, agl: num(at(o)) && !o.blocked ? pilH(sc, at(o)) : 0, act: 'site3d', cls: 'other', yield: true, title: o.name + ' in 3D ansehen', html: `${num(at(o)) && !o.blocked ? `<span class="v3d-pin sm s-${cls(at(o))}">${at(o)}</span>` : `<span class="v3d-dot s-${cls(at(o))}"></span>`}<span class="v3d-name sm">${esc(o.name)}</span>` }))
  ]);
}
/* ---- Score-Farben für Nadel und Ring: grün sehr gut, gelb prüfen, orange/rot schwach. */
const PIL_COL = s => (s >= 85 ? [0.25, 1, 0.55] : s >= 80 ? [0.5, 1, 0.35] : s >= 70 ? [1, 0.85, 0.25] : s >= 55 ? [1, 0.55, 0.2] : [1, 0.3, 0.28]);
/** Score als Messnadel mit Bodenring (Lars 2026-11-27, Stil C): der Ring liegt im Gelände, sein farbiger Teil und die
    Nadel wachsen mit dem Score, die Zahl steht darüber. Klar technisch, damit es nicht wie Thermik aussieht. */
const pilF = s => Math.min(1, Math.max(0.04, s / 100));
/** Höhe der Nadel über Grund (m): dort steht die Zahl. */
// In der echten Welt (Lars 2026-12-12: «viel zu gross und störend») klein und nah am Boden: die Landschaft steht im Vordergrund.
const pilH = (sc, s, big = 1) => (sc.welt ? Math.min(sc.R * 0.12, 220) : sc.R * 0.12) * (big > 1 ? 1.2 : 1) * (0.25 + 0.75 * pilF(s));
function pilSet(sc, items, big = 1) {
  const R = sc.R, f = pilF;
  const wl = sc.welt, rr = wl ? Math.min(R * 0.035, 90) : R * 0.035;
  sc.setPillars(items.map(p => ({ lat: p.o.lat, lon: p.o.lon, h: pilH(sc, p.s, big), color: PIL_COL(p.s), w: (wl ? 4 : 13) * big, f: f(p.s) })), 2);
  const kLo = Math.cos(46.7 * D2R) * 111320, ring = (o, r) => Array.from({ length: 41 }, (_, i) => [o.lat + Math.sin(i / 40 * 2 * Math.PI) * r / 111320, o.lon + Math.cos(i / 40 * 2 * Math.PI) * r / kLo, null]);
  const col = s => [...PIL_COL(s), 0.95];
  sc.setLines('pilRing', items.flatMap(p => { const r = rr * f(p.s); return [{ pts: ring(p.o, r), color: col(p.s), width: (wl ? 1.6 : 2.6) * big, agl: wl ? 3 : 12 }, { pts: ring(p.o, rr), color: [1, 1, 1, 0.35], width: (wl ? 0.8 : 1.2) * big, agl: wl ? 3 : 12, dash: wl ? 20 : 60 }]; }), { bias: 0.002 });
}
function v3dPillars(sites) {
  const sc = V3.scene; if (!sc) return;
  const at = o => o.days?.[S.day]?.scores?.[V3.hour - S.plan.h0] ?? null;
  pilSet(sc, sites.filter(o => num(at(o)) && !o.blocked).map(o => ({ o, s: at(o) })));
}
function v3dRegionHud(err = '') {
  const el = $('#v3dHud'), reg = V3.reg;
  if (!el || !reg) return;
  const at = o => o.days?.[S.day]?.scores?.[V3.hour - S.plan.h0] ?? null;
  const pool = reg.sites.some(o => S.fav.has(o.id)) ? reg.sites.filter(o => S.fav.has(o.id)) : reg.sites;
  const top = pool.filter(o => num(at(o))).sort((a, b) => at(b) - at(a))[0];
  el.innerHTML = `<div class="v3d-box">${top ? `<span class="mini-pill s-${cls(at(top))}">${at(top)}</span><span>${V3.hour} Uhr: am besten <b>${esc(top.name)}</b></span>` : `<span>${V3.hour} Uhr: keine Bewertung</span>`}</div>${v3dSatBox()}${err ? `<div class="v3d-box warn" role="status">${esc(err)}</div>` : ''}`;
  const cw = V3.clouds ? V3.scene?.clouds : null;
  const cld = cw ? `${cw.fog != null ? `Nebelmeer bis etwa ${Math.round(cw.fog / 50) * 50} m. ` : ''}${cw.deck ? `Wolkenbasis etwa ${Math.round(cw.base / 50) * 50} m. ` : ''}${V3.satC ? '' : 'Die einzelnen Wolken sind nur angedeutet. '}` : '';
  $('#v3dNote').textContent = `${V3.layer ? V3_LAYERS[V3.layer][1] + ' ' : ''}${V3.wind ? WN_NOTE() + ' ' : ''}${cld}Zahlen: Bewertung der Startplätze zur gezeigten Stunde. ${RELIEF_NOTE(V3.scene?.dem)}`;
}

/* ---- Flug-Replay in 3D: Spur aus dem Flugbuch im Gelände, daneben was AFC vorhergesagt hat */
const VARIO_RAMP = [[-3, [0.16, 0.5, 0.83]], [-1, [0.47, 0.7, 0.92]], [0, [0.96, 0.96, 0.94]], [1, [0.96, 0.76, 0.29]], [3, [0.91, 0.27, 0.17]]];
function varioCol(v) {
  const R = VARIO_RAMP;
  if (v <= R[0][0]) return [...R[0][1], 1];
  for (let i = 1; i < R.length; i++) if (v <= R[i][0]) { const f = (v - R[i - 1][0]) / (R[i][0] - R[i - 1][0]); return [...R[i - 1][1].map((c, k) => c + (R[i][1][k] - c) * f), 1]; }
  return [...R[R.length - 1][1], 1];
}
function v3dFlightBar() {
  const F = V3.fl;
  return `<div class="v3d-time"><button type="button" class="film-btn" id="v3dPlay" data-act="v3dfplay" aria-pressed="false" aria-label="Flug abspielen" title="Flug abspielen">${PLAY_SVG}</button><b id="v3dHourT">${esc(F.f.start || '')}</b><input id="v3dScrub" type="range" min="0" max="1000" step="1" value="0" aria-label="Zeitpunkt im Flug"></div>
    <div class="v3d-chips" role="group" aria-label="Wiedergabe">${[10, 30, 60, 150].map(v => v3dChip('v3dspeed', v, v + '×', F.speed === v)).join('')}${v3dChip('v3dfollow', '', 'Schirm folgen', F.follow)}${v3dChip('v3dpov', '', 'Pilotensicht', F.pov)}${v3dChip('v3dcmp', '', 'Prognose', F.card === 'cmp')}${v3dChip('v3dfadd', '', F.others.length ? `Flüge (${F.others.length + 1})` : '+ Flug', F.card === 'add')}</div>
    <p class="fine v3d-note">Spur: rot steigt, blau sinkt. <span id="v3dPovNote"></span>Orange Säulen sind deine Thermiken${num(F.f.afcFc?.top) ? ', der blaue Ring zeigt, bis wohin AFC die Thermik vorhergesagt hat' : ''}. ${F.others.length ? `Die anderen Flüge haben je eine Farbe und laufen nach der Uhrzeit mit${F.others.some(o => o.date !== F.f.date) ? ', Flüge von anderen Tagen zur selben Tageszeit' : ''}. ` : ''}<span id="v3dRelief"></span></p>`;
}
/* ---- Mehrere Flüge gleichzeitig: eigene Flüge und IGC-Dateien von Kollegen laufen nach der Uhrzeit mit */
const FLX = new Map();                                     // Flug-ID -> weitere Flüge dieser Ansicht (nur im Speicher, nichts wird gespeichert)
const FL_COLS = ['#b98cff', '#5fe0a0', '#ffd24a', '#ff8fb8', '#63d2ff'], FL_ME = '#ff5a36';
/** Karte unter dem Gelände: Prognose gegen Flug ('cmp'), Flüge dazunehmen ('add') oder zu (null). */
function v3dFlightCard(kind) {
  const F = V3.fl, card = $('#v3dCard');
  if (!F || !card) return;
  F.card = kind;
  card.hidden = !kind;
  if (kind === 'cmp') card.innerHTML = v3dCmpHtml(F.f);
  if (kind === 'add') {
    const L = LG(), used = new Set(F.others.map(o => o.own).filter(Boolean)), full = F.others.length >= FL_COLS.length;
    const own = (LB.data?.flights || []).filter(x => x.id !== F.f.id && !used.has(x.id) && x.track?.line?.length > 2);
    const same = own.filter(x => x.date === F.f.date), site = own.filter(x => x.date !== F.f.date && F.f.siteId && x.siteId === F.f.siteId).slice(0, 4);
    const row = (col, name, sub, del) => `<div class="v3d-fl"><i style="background:${col}"></i><span><b>${esc(name)}</b> <small>${esc(sub)}</small></span>${del != null ? `<button type="button" class="v3d-fx" data-act="v3dfdel" data-v="${del}" aria-label="${esc(name)} entfernen">×</button>` : ''}</div>`;
    const sub = o => [o.date !== F.f.date ? ddmm(o.date) + o.date.slice(0, 4) : '', o.start && o.start + ' Uhr', o.durMin && L.fmtDur(o.durMin) + ' h'].filter(Boolean).join(' · ');
    const cand = x => `<button type="button" class="v3d-chip" data-act="v3dfown" data-id="${esc(x.id)}">+ ${esc(x.date !== F.f.date ? ddmm(x.date) + ' ' : '')}${esc(x.start || '')}${x.durMin ? ' · ' + L.fmtDur(x.durMin) + ' h' : ''}</button>`;
    card.innerHTML = `<div class="v3d-flh"><b>Flüge zusammen ansehen</b>${full ? '' : '<label class="v3d-chip lb-file v3d-igc">+ IGC von Kollegen<input type="file" id="v3dIgc" accept=".igc,.IGC,application/octet-stream,text/plain" multiple></label>'}</div>
      <div class="v3d-fls">${row(FL_ME, 'Dein Flug', sub(F.f), null)}${F.others.map((o, k) => row(o.col, o.name, sub(o), k)).join('')}</div>
      ${full ? `<p class="fine">Mehr als ${FL_COLS.length + 1} Flüge zusammen werden unübersichtlich. Entferne zuerst einen.</p>` : `
      ${same.length ? `<p class="fine">Deine weiteren Flüge an diesem Tag:</p><div class="v3d-chips">${same.map(cand).join('')}</div>` : ''}
      ${site.length ? `<p class="fine">Frühere Flüge vom selben Startplatz:</p><div class="v3d-chips">${site.map(cand).join('')}</div>` : ''}`}
      <p class="fine">Lass dir die IGC-Datei deiner Kollegen schicken, zum Beispiel per WhatsApp oder AirDrop. Sie wird nur hier gezeigt und nirgends gespeichert.</p>`;
  }
  $$('#v3dBar [data-act="v3dcmp"]').forEach(b => b.setAttribute('aria-pressed', String(kind === 'cmp')));
  $$('#v3dBar [data-act="v3dfadd"]').forEach(b => b.setAttribute('aria-pressed', String(kind === 'add')));
}
/** Flüge der Ansicht ändern und neu aufbauen (der Ausschnitt muss alle Spuren fassen). */
function v3dFlightSet(list, card = 'add') {
  const F = V3.fl;
  if (!F) return;
  FLX.set(F.f.id, list.slice(0, FL_COLS.length));
  open3dFlight(F.f.id, { now: F.now, card, speed: F.speed });
}
async function v3dAddIgc(files) {
  const F = V3.fl, I = window.AFCIgc;
  if (!F || !I || !files?.length) return;
  const list = (FLX.get(F.f.id) || []).slice(), c = F.pts?.[0] || F.f.track.line[0];
  let bad = 0, far = 0, over = 0;
  for (const file of files) {
    if (list.length >= FL_COLS.length) { over++; continue; }
    let a = null;
    try { a = file.size < 20e6 ? I.analyzeIgc(await file.text(), file.name) : null; } catch { /* nicht lesbar */ }
    const line = a?.track?.line;
    if (!line || line.length < 3) { bad++; continue; }
    if (haversineKm(c[0], c[1], line[0][0], line[0][1]) > 40) { far++; continue; }
    const base = String(a.pilot || '').replace(/[_]+/g, ' ').trim() || file.name.replace(/\.igc$/i, '');
    list.push({ key: 'igc' + Date.now().toString(36) + list.length, own: null, name: base.slice(0, 22), date: a.date, start: a.start, durMin: a.durMin, line });
  }
  if (V3.fl !== F) return;
  const msg = [bad && `${bad} ${bad === 1 ? 'Datei' : 'Dateien'} nicht lesbar`, far && `${far === 1 ? 'ein Flug liegt' : far + ' Flüge liegen'} zu weit weg von deinem`, over && `höchstens ${FL_COLS.length + 1} Flüge zusammen`].filter(Boolean).join(', ');
  if (msg) toast(msg[0].toUpperCase() + msg.slice(1) + '.');
  if (list.length !== (FLX.get(F.f.id) || []).length) v3dFlightSet(list);
}
function v3dCmpHtml(f) {
  const fc = f.afcFc, L = LG(), sym = { ok: '✓', more: '↑', less: '↓' };
  if (!fc) return '<b>Prognose gegen Flug</b><p class="fine">Für diesen Flug hat AFC keine Prognose festgehalten. Das geht bei Flügen, die du einträgst, solange der Tag noch in der Prognose steht.</p>';
  const rv = L.flightReview(f);
  return `<b>AFC sagte für ${fc.h}–${fc.h + 1} Uhr</b>
    <p class="fine">Score ${fc.score ?? '–'} · Wind ${fc.speed ?? '–'} km/h${num(fc.dir) ? ' aus ' + dirLabel(fc.dir) : ''} · Böen ${fc.gust ?? '–'}${num(fc.top) ? ' · Thermik bis ' + fc.top + ' m' : ''}</p>
    ${rv.length ? `<div class="v3d-rv">${rv.map(x => `<div class="rv-${x.lvl}"><i aria-hidden="true">${sym[x.lvl]}</i><span><b>${esc(x.k)}:</b> ${esc(x.note)}<small>Prognose ${esc(x.fc)} · Flug ${esc(x.real)}</small></span></div>`).join('')}</div>` : ''}
    ${f.afcVerdict ? `<p class="fine">Dein Urteil: ${esc(L.VERDICTS[f.afcVerdict])}.</p>` : ''}`;
}
async function open3dFlight(id, keep = null) {
  const f = LB.data?.flights.find(x => x.id === id), line = f?.track?.line;
  if (!f || !Array.isArray(line) || line.length < 3) { toast('Zu diesem Flug gibt es keine Spur. Mit einer IGC-Datei zeigt AFC den Flug in 3D.'); return; }
  if (!window.AFC3D?.supported()) { toast('Dieses Gerät kann die 3D-Ansicht nicht darstellen.'); return; }
  v3dEnd();
  const tok = V3.tok, n = line.length, dur = Math.max(60, (f.durMin || 0) * 60 || n * 10), dtp = dur / (n - 1);
  const t0 = Date.parse(`${f.date}T${f.start || '12:00'}:00`);
  // weitere Flüge dieser Ansicht: eigene aus dem Flugbuch (frisch gelesen) und geladene IGC-Dateien; alle am Tag des Hauptflugs
  const others = (FLX.get(id) || []).map(o => (o.own ? (x => x && x.track?.line?.length > 2 && { ...o, name: 'Dein Flug' + (x.start ? ' ' + x.start : ''), tag: x.date !== f.date ? ddmm(x.date) : x.start || 'Flug', date: x.date, start: x.start, durMin: x.durMin, line: x.track.line })(LB.data.flights.find(x => x.id === o.own)) : o)).filter(Boolean)
    .map((o, k) => { const on = o.line.length, od = Math.max(60, (o.durMin || 0) * 60 || on * 10); const ot = Date.parse(`${f.date}T${o.start || f.start || '12:00'}:00`); return { ...o, tag: o.tag || o.name.split(' ')[0].slice(0, 12), col: FL_COLS[k], n: on, dtp: od / (on - 1), t0: ot, t1: ot + od * 1000 }; });
  const allPts = [...line, ...others.flatMap(o => o.line)];
  const la = allPts.map(p => p[0]), lo = allPts.map(p => p[1]), cLat = (Math.min(...la) + Math.max(...la)) / 2, cLon = (Math.min(...lo) + Math.max(...lo)) / 2;
  const ext = Math.max(...allPts.map(p => haversineKm(cLat, cLon, p[0], p[1]))) * 1000, R = Math.min(32000, Math.max(3500, ext * 1.35 + 1500));
  const vario = line.map((p, i) => (line[Math.min(n - 1, i + 1)][2] - line[Math.max(0, i - 1)][2]) / ((Math.min(n - 1, i + 1) - Math.max(0, i - 1)) * dtp));
  const t1 = t0 + dur * 1000, tA = Math.min(t0, ...others.map(o => o.t0)), tB = Math.max(t1, ...others.map(o => o.t1));
  const F = V3.fl = { f, n, dtp, t0, t1, i: 0, tA, tB, now: Math.min(tB, Math.max(tA, keep?.now ?? tA)), others, card: keep?.card ?? 'cmp', speed: keep?.speed || 60, playing: false, follow: true, vario, shown: -1, hud: -1, hudT: 0, sunT: 0, drag: false };
  V3.mode = 'flight'; regTo(cLat, cLon);
  dlg('#v3dDlg', v3dShell(`${f.siteName || 'Flug'} · ${ddmm(f.date)}${f.date.slice(0, 4)}`, [f.start && f.start + ' Uhr', f.durMin && LG().fmtDur(f.durMin) + ' h', num(f.km) && f.km + ' km', num(f.maxAlt) && 'max. ' + Math.round(f.maxAlt) + ' m'].filter(Boolean).join(' · '), v3dFlightBar()));
  try {
    const g = await thermalGrid();
    if (tok !== V3.tok) return;
    const dem = await v3dDem(g, { lat: cLat, lon: cLon, radius: R });
    if (tok !== V3.tok) return;
    const sc = v3dScene(g, { lat: cLat, lon: cLon, radius: R, dem });
    // Spur nie unter das (weichgezeichnete) Relief: am Start und bei der Landung liegt sie sonst im Berg
    const pts = F.pts = line.map(p => [p[0], p[1], Math.max(p[2], sc.ground(p[0], p[1]) + 4)]);
    sc.setLines('trackH', [{ pts, color: [0, 0, 0, 0.45], width: 6.5 }], { xray: false });
    sc.setLines('track', [{ pts, colors: vario.map(varioCol), width: 3.6 }], { xray: true });
    sc.setTris('curt', sc.curtain(pts, '#ffffff', 0.2, 0.02));
    for (const o of others) o.pts = o.line.map(q => [q[0], q[1], Math.max(q[2], sc.ground(q[0], q[1]) + 4)]);
    sc.setLines('othH', others.map(o => ({ pts: o.pts, color: [0, 0, 0, 0.4], width: 5.5 })), { xray: false });
    sc.setLines('oth', others.map(o => ({ pts: o.pts, color: o.col, width: 3.1 })), { xray: true });
    const th = (f.track.thermals || []).filter(x => num(x.lat) && num(x.alt) && num(x.base));
    F.thTris = th.flatMap(x => sc.column(x.lat, x.lon, x.base, x.alt, Math.max(55, R * 0.012), [1, 0.55, 0.12]));
    sc.setTris('therm', F.thTris);
    const ms = [
      { id: 'st', lat: pts[0][0], lon: pts[0][1], cls: 'top', html: `<span class="v3d-pin st">S</span><span class="v3d-name">${esc(f.siteName || 'Start')}</span>` },
      { id: 'ld', lat: pts[n - 1][0], lon: pts[n - 1][1], cls: 'top', yield: true, html: `<span class="v3d-pin land">L</span><span class="v3d-name">${esc(f.landingName || 'Landung')}</span>` },
      ...th.slice().sort((a, b) => b.gain - a.gain).slice(0, 5).map((x, i) => ({ id: 'th' + i, lat: x.lat, lon: x.lon, alt: x.alt, air: true, yield: true, cls: 'tag th', html: `+${x.rate} m/s<small>${esc(x.at || '')} · bis ${x.alt} m</small>` })),
      ...others.map((o, k) => ({ id: 'gl' + k, lat: o.pts[0][0], lon: o.pts[0][1], alt: o.pts[0][2], air: true, center: true, cls: 'glider sub', html: GLIDER_DOT(o.col) + `<span class="v3d-gn">${esc(o.tag)}</span>` })),
      { id: 'gl', lat: pts[0][0], lon: pts[0][1], alt: pts[0][2], air: true, center: true, cls: 'glider', html: GLIDER_DOT() }
    ];
    const fc = f.afcFc, rr = Math.min(R * 0.8, Math.max(700, ext * 0.8));
    const ring = (alt, key, color, label) => {
      const c = Array.from({ length: 49 }, (_, i) => { const a = i / 48 * 2 * Math.PI; return [cLat + Math.cos(a) * rr / 111320, cLon + Math.sin(a) * rr / sc.mLon, alt]; });
      sc.setLines(key, [{ pts: c, color, width: 2.6 }], { dash: Math.max(90, rr / 14), xray: true });
      ms.push({ id: key, lat: c[0][0], lon: c[0][1], alt, air: true, yield: true, cls: 'tag fc', html: label });
    };
    if (num(fc?.top)) ring(fc.top, 'fcTop', '#6cc3e2', `AFC: Thermik bis ${Math.round(fc.top)} m`);
    if (num(fc?.base) && (!num(fc?.top) || Math.abs(fc.base - fc.top) > 150)) ring(fc.base, 'fcBase', '#ffffff', `AFC: Wolkenbasis ${Math.round(fc.base)} m`);
    sc.setMarkers(ms);
    { const rn = $('#v3dRelief'); if (rn) rn.textContent = RELIEF_NOTE(sc.dem); }
    sc.setSun(AFC3D.sunAt(t0 + dur * 500, cLat, cLon)); F.sunT = t0 + dur * 500;
    $('#v3dHud').innerHTML = '<div class="v3d-box v3d-stats"><span><b id="fAlt">–</b><small>m ü. M.</small></span><span><b id="fVar">–</b><small>m/s</small></span><span><b id="fAgl">–</b><small>m über Grund</small></span><span><b id="fDist">–</b><small>km vom Start</small></span></div>'
      + (others.length ? `<div class="v3d-box v3d-pil"><span><i style="background:${FL_ME}"></i>Du<b id="fP">–</b></span>${others.map((o, k) => `<span><i style="background:${o.col}"></i>${esc(o.tag)}<b id="fP${k}">–</b></span>`).join('')}</div>` : '');
    v3dFlightCard(F.card);
    // erst der Überblick über den ganzen Flug, dann zum Start und los
    const brg = (Math.atan2((pts[n - 1][1] - pts[0][1]) * sc.mLon, (pts[n - 1][0] - pts[0][0]) * 111320) / D2R + 360) % 360;
    V3.home = { lat: cLat, lon: cLon, alt: (Math.min(...pts.map(p => p[2])) + Math.max(...pts.map(p => p[2]))) / 2, az: (brg + 300) % 360, el: 38, dist: Math.max(R * 1.25, 3000) };
    sc.flyTo(V3.home, 0);
    sc.onFrame = v3dFlightFrame; sc.onUser = () => {};
    v3dWarmTrack(F, tok);
    v3dFlightPose();
    if (!noMotion() && !keep) setTimeout(() => { if (tok === V3.tok && V3.fl === F && !F.playing && F.now === F.tA) v3dFlightPlay(true); }, 1400);
  } catch (e) { if (tok === V3.tok) v3dFail('Der Flug konnte nicht in 3D gezeigt werden: ' + errTxt(e)); }
}
/**
 * Gelände entlang der ganzen Spur vorladen (echte Welt, swisstopo-Kacheln), damit beim Abspielen und Drehen nichts erst
 * unscharf nachlädt: zuerst grob für die Übersicht, dann fein, beginnend beim Start. Läuft im Hintergrund.
 */
async function v3dWarmTrack(F, tok) {
  const pts = F.pts, w = pts && window.AFCWelt?.shared('/welt', pts[0][0], pts[0][1]);
  if (!w || !w.covers(pts[0][0], pts[0][1])) return;
  const step = Math.max(1, Math.floor(pts.length / 40)), sample = pts.filter((_, i) => i % step === 0).concat([pts[pts.length - 1]]);
  for (const [z, r] of [[7, 2500], [9, 900]]) {
    for (const p of sample) {
      if (tok !== V3.tok || V3.fl !== F) return;
      await w.prefetch(p[0], p[1], r, z, 4000).catch(() => {});
    }
  }
  V3.scene?.invalidate();
}
/** In der Pilotensicht das Gelände kurz vor dem Schirm fein nachladen (15 s Flugzeit voraus). */
function v3dWarmAhead(F, at) {
  const w = window.AFCWelt?.shared('/welt', F.pts[0][0], F.pts[0][1]), t = performance.now();
  if (!w || (F.warmT && t - F.warmT < 700)) return;
  F.warmT = t;
  const q = at(F.pts, F.t0, F.dtp, F.n, F.now + 15000);
  if (w.covers(q[0], q[1])) w.prefetch(q[0], q[1], 700, 10, 3000).catch(() => {});
}
/* ---- Pilotensicht: die Kamera sitzt im Gurtzeug. Ort und Blickrichtung sind geglättet, damit beim Kreisen nichts schwindlig macht. */
/** Weicher Schnitt statt eines Sprungs: Bild kurz abblenden, umstellen, aufblenden. */
function povCut(fn) {
  const cv = V3.scene?.canvas, tok = V3.tok;
  if (!cv || noMotion()) { fn(); return; }
  cv.classList.add('cut');
  setTimeout(() => { if (tok !== V3.tok) return; fn(); requestAnimationFrame(() => cv.classList.remove('cut')); }, 240);
}
function v3dPov(on) {
  const F = V3.fl, sc = V3.scene;
  if (!F || !sc || !F.pts || !!F.pov === on) return;
  povCut(() => {
    F.pov = on; F.yaw = null; F.roll = 0; F.povT = null; F.shown = -1;
    if (on) { F.follow = true; F.spd0 = F.speed; F.speed = Math.min(F.speed, 10); sc.setTris('curt', null); sc.setTris('therm', null); }      // Vorhang und Säulen würden von innen nur die Sicht färben
    else {
      F.speed = F.spd0 || F.speed; sc.setPov(null);
      sc.setTris('curt', sc.curtain(F.pts, '#ffffff', 0.2, 0.02)); sc.setTris('therm', F.thTris);
      v3dCam({ dist: Math.max(2600, sc.R * 0.45), el: 30 }, 1100);
    }
    $('#v3dStage')?.classList.toggle('pov', on);
    $$('#v3dBar [data-act="v3dpov"]').forEach(x => x.setAttribute('aria-pressed', String(on)));
    $$('#v3dBar [data-act="v3dfollow"]').forEach(x => x.setAttribute('aria-pressed', String(F.follow)));
    $$('#v3dBar [data-act="v3dspeed"]').forEach(x => x.setAttribute('aria-pressed', String(Number(x.dataset.v) === F.speed)));
    const nt = $('#v3dPovNote'); if (nt) nt.textContent = on ? 'Pilotensicht: Ziehen schaut dich um, der Blick kehrt von selbst nach vorn zurück. Die Säulen sind hier ausgeblendet. ' : '';
    v3dFlightPose(); sc.invalidate();
  });
}
function v3dVoltePov(on) {
  const vo = V3.volte, sc = V3.scene;
  if (!vo || !sc || !!vo.pov === on) return;
  povCut(() => {
    if (V3.volte !== vo) return;
    vo.pov = on; vo.yaw = null; vo.t0 = performance.now();
    if (!on) sc.setPov(null);
    sc.setTris('volteC', on ? null : sc.curtain(vo.pts, '#ffffff', 0.2, 0.02));     // der Vorhang stünde von innen nur im Weg
    $('#v3dStage')?.classList.toggle('pov', on);
    $$('#v3dCard [data-act="v3dvpov"]').forEach(x => x.setAttribute('aria-pressed', String(on)));
    sc.invalidate();
  });
}
function v3dFlightPlay(on) {
  const F = V3.fl, btn = $('#v3dPlay');
  if (!F || !btn) return;
  if (on && F.now >= F.tB) F.now = F.tA;
  F.playing = on; btn.setAttribute('aria-pressed', String(on));
  if (on && F.follow && !F.pov) v3dCam({ dist: Math.min(V3.scene.cam.dist, Math.max(2600, V3.scene.R * 0.45)), el: 30 }, 1600);
  V3.scene?.invalidate();
}
function v3dFlightFrame(ts, dt) {
  const F = V3.fl;
  if (!F) return false;
  if (F.playing) {
    F.now = Math.min(F.tB, F.now + dt * F.speed);
    // Pause zwischen zwei Flügen (niemand in der Luft): direkt zum nächsten Start
    const spans = [[F.t0, F.t1], ...F.others.map(o => [o.t0, o.t1])];
    if (!spans.some(q => F.now >= q[0] && F.now <= q[1] + 20000)) { const nx = spans.map(q => q[0]).filter(q => q > F.now); if (nx.length) F.now = Math.min(...nx); }
    if (F.now >= F.tB) v3dFlightPlay(false);
  }
  if (F.now !== F.shown || F.now !== F.hud || F.follow) v3dFlightPose(ts);
  return F.playing || !!(F.pov && F.povBusy);
}
/** Schirm an die Stelle F.i setzen, Anzeige nachführen, Kamera folgt weich. */
function v3dFlightPose(ts = performance.now()) {
  const F = V3.fl, sc = V3.scene;
  if (!F || !sc || !F.pts) return;
  // Stelle auf einer Spur zur Zeit F.now: vor dem Start am Startpunkt, nach der Landung am Landepunkt
  const at = (pts, t0, dtp, n, now = F.now) => { const j = Math.min(n - 1, Math.max(0, (now - t0) / (dtp * 1000))), j0 = Math.min(n - 2, Math.floor(j)), q = j - j0, a = pts[j0], b = pts[j0 + 1]; return [a[0] + (b[0] - a[0]) * q, a[1] + (b[1] - a[1]) * q, a[2] + (b[2] - a[2]) * q, j]; };
  const state = (t0, t1, alt) => (F.now < t0 ? 'am Start' : F.now >= t1 ? 'gelandet' : Math.round(alt) + ' m');
  const [lat, lon, alt, fi] = at(F.pts, F.t0, F.dtp, F.n), gr = sc.ground(lat, lon);
  F.i = fi;
  const i0 = Math.min(F.n - 2, Math.floor(F.i)), k = F.i - i0;
  if (F.pov) {
    // Auge und Blick über ein Zeitfenster gemittelt: ein Kreis in der Thermik wird zu einem ruhigen Steigen, der Blick geht dorthin, wo der Flug hinführt
    // Blick dorthin, wohin der Schirm gerade fliegt (wenige Sekunden Flugzeit voraus), damit man in der Kurve sieht, wohin man dreht.
    // Das Auge selbst ist nur leicht geglättet (GPS-Zittern), die Richtung folgt der Kurve fast ohne Verzug.
    const win = 4000;
    const avg = c => { const o = [0, 0, 0]; for (let j = -2; j <= 2; j++) { const q = at(F.pts, F.t0, F.dtp, F.n, c + j * win / 8); o[0] += q[0] / 5; o[1] += q[1] / 5; o[2] += q[2] / 5; } return o; };
    const e = avg(F.now), a = avg(F.now + win), dx = (a[1] - e[1]) * sc.mLon, dy = (a[0] - e[0]) * 111320;
    const dts = Math.min(120, Math.max(0, ts - (F.povT ?? ts))); F.povT = ts;
    const prev = F.yaw, goal = Math.hypot(dx, dy) > 6 || prev == null ? (Math.atan2(dx, dy) / D2R + 360) % 360 : prev;
    F.yaw = prev == null || noMotion() || F.drag ? goal : lerpDeg(prev, goal, 1 - Math.exp(-dts / 160));
    const rate = prev == null || !dts ? 0 : (((F.yaw - prev) % 360 + 540) % 360 - 180) / dts * 1000;
    F.roll += (Math.max(-13, Math.min(13, -rate * 0.22)) - F.roll) * Math.min(1, dts / 320 || 1);
    sc.setPov({ lat: e[0], lon: e[1], alt: e[2] + 2, yaw: F.yaw, pitch: -9, roll: noMotion() ? 0 : F.roll });
    v3dWarmAhead(F, at);
    F.povBusy = Math.abs(((goal - F.yaw) % 360 + 540) % 360 - 180) > 0.3 || Math.abs(F.roll) > 0.2;
    if (F.now !== F.shown) sc.moveMarker('gl', e[0], e[1], e[2] + 2);        // der eigene Schirm sitzt in der Kamera und ist darum nicht zu sehen
  }
  if (F.now !== F.shown) {
    if (!F.pov) sc.moveMarker('gl', lat, lon, alt);
    F.others.forEach((o, j) => { const q = o.pos = at(o.pts, o.t0, o.dtp, o.n); sc.moveMarker('gl' + j, q[0], q[1], q[2]); });
    sc.setLines('drop', [{ pts: [[lat, lon, alt], [lat, lon, Math.min(alt, gr)]], color: [1, 1, 1, 0.85], width: 1.6 }], { bias: 0.001 });
  }
  if (F.follow && !sc.flying) {
    // ist dein Flug noch nicht gestartet oder schon gelandet, folgt die Kamera dem, der gerade fliegt
    const lead = F.now >= F.t0 && F.now <= F.t1 ? null : F.others.find(o => o.pos && F.now >= o.t0 && F.now <= o.t1);
    const p = lead ? sc.toLocal(lead.pos[0], lead.pos[1], lead.pos[2]) : sc.toLocal(lat, lon, alt), t = sc.cam.t, q = F.playing ? 0.09 : 0.25;
    if (Math.hypot(p[0] - t[0], p[1] - t[1], p[2] - t[2]) > 2) { for (let j = 0; j < 3; j++) t[j] += (p[j] - t[j]) * q; sc.invalidate(); }
  }
  const now = F.now;
  if (Math.abs(now - F.sunT) > 15 * 60000) { F.sunT = now; sc.setSun(AFC3D.sunAt(now, lat, lon)); }
  if (F.now !== F.hud && (ts - F.hudT > 110 || !F.playing)) {   // Anzeige höchstens neunmal je Sekunde, aber nie auf einem alten Stand stehen lassen
    F.hudT = ts; F.hud = F.now;
    const v = F.vario[i0] + (F.vario[i0 + 1] - F.vario[i0]) * k, set = (id, t) => { const el = $('#' + id); if (el) el.textContent = t; };
    set('fAlt', Math.round(alt)); set('fVar', (v >= 0 ? '+' : '') + v.toFixed(1)); set('fAgl', Math.max(0, Math.round((alt - gr) / 10) * 10)); set('fDist', haversineKm(F.pts[0][0], F.pts[0][1], lat, lon).toFixed(1));
    set('v3dHourT', new Date(now).toLocaleTimeString('de-CH', { hour: '2-digit', minute: '2-digit' }));
    const fv = $('#fVar'); if (fv) fv.className = v > 0.5 ? 'up' : v < -1.5 ? 'down' : '';
    if (!F.drag && $('#v3dScrub')) $('#v3dScrub').value = Math.round((F.now - F.tA) / (F.tB - F.tA) * 1000);
    if (F.others.length) { set('fP', state(F.t0, F.t1, alt)); F.others.forEach((o, j) => set('fP' + j, state(o.t0, o.t1, o.pos?.[2]))); }
  }
  F.shown = F.now;
}
