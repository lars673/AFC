/* AFC – App, Teil «karte» (aus app.js aufgeteilt am 22.12.2026; Ladereihenfolge in index.html). */
'use strict';

/* ---------------------------------------------------------------- Karte */
const SWT = (layer, ext = 'jpeg') => `https://wmts.geo.admin.ch/1.0.0/${layer}/default/current/3857/{z}/{x}/{y}.${ext}`;
const BASES = {
  color: { url: SWT('ch.swisstopo.pixelkarte-farbe'), attr: '© <a href="https://www.swisstopo.admin.ch/">swisstopo</a>', max: 18 },
  grey: { url: SWT('ch.swisstopo.pixelkarte-grau'), attr: '© <a href="https://www.swisstopo.admin.ch/">swisstopo</a>', max: 18 },
  photo: { url: SWT('ch.swisstopo.swissimage'), attr: '© <a href="https://www.swisstopo.admin.ch/">swisstopo</a>', max: 18 },
  osm: { url: 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', attr: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>-Mitwirkende', max: 18, subdomains: 'abc' }
};
const KK7 = layer => `https://thermal.kk7.ch/tiles/${layer}/{z}/{x}/{y}.png?src=${encodeURIComponent(location.hostname || 'afc')}`;
const KK7_ATTR = '<a href="https://thermal.kk7.ch">thermal.kk7.ch</a> (<a href="https://creativecommons.org/licenses/by-nc-sa/4.0/">CC BY-NC-SA</a>)';
const OVERLAYS = {
  slope: { url: SWT('ch.swisstopo.hangneigung-ueber_30', 'png'), name: 'Hangneigung', opacity: 0.55 },
  // kk7: Auswertung von rund 3,8 Mio. Flügen (XContest, DHV-XC, Leonardo u. a.), CC BY-NC-SA 4.0, nur nicht-kommerziell
  kk7thermal: { url: KK7('thermals_all_all'), name: 'Thermik aus Flügen (kk7)', opacity: 0.6, tms: true, maxNative: 12, attr: KK7_ATTR },
  kk7sky: { url: KK7('skyways_all_all'), name: 'Skyways aus Flügen (kk7)', opacity: 0.6, tms: true, maxNative: 13, attr: KK7_ATTR }
};
const M = { map: null, base: null, baseKey: null, ov: {}, group: null, me: null, errs: {}, loaded: 0 };

/** Quellen, die nur nicht-kommerziell erlaubt sind, blendet die bezahlte Version aus (Server: AFC_KOMMERZIELL=1). */
function applySrc(src) {
  if (!src) return;
  ME.src = src;
  if (!src.kk7) { delete OVERLAYS.kk7thermal; delete OVERLAYS.kk7sky; }
  for (const [k, on] of [['kk7thermal', src.kk7], ['kk7sky', src.kk7], ['radar', src.radar]]) { if (!on) $(`#layerPanel input[value="${k}"]`)?.closest('label')?.remove(); }
}
/* ---- Regenradar von MeteoSchweiz (1 km, alle 5 Minuten, Open Data) über den eigenen Server, /api/radar. */
const RAD = { frames: [], at: 0, layer: null, timer: null, near: new Map() };
async function radarFrames(force) {
  if (!force && RAD.frames.length && Date.now() - RAD.at < 5 * 60000) return RAD.frames;
  const r = await fetch('/api/radar', { cache: 'no-store' });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.frames?.length) throw new Error(j.error || 'Radar nicht verfügbar');
  RAD.frames = j.frames; RAD.at = Date.now();
  return RAD.frames;
}
const radarUrl = ts => `/api/radar/${ts}/{z}/{x}/{y}.png`;
async function setRadar(on) {
  if (on && ME.src?.radar === false) return;
  const keep = store.get('ov', {}); keep.radar = on; store.set('ov', keep);
  clearInterval(RAD.timer); RAD.timer = null;
  if (RAD.layer) { M.map?.removeLayer(RAD.layer); RAD.layer = null; }
  const chip = $('#radarChip');
  if (!on || !M.map) { if (chip) chip.hidden = true; return; }
  const draw = async force => {
    try {
      const f = await radarFrames(force), ts = f.at(-1);
      if (!RAD.layer) RAD.layer = L.tileLayer(radarUrl(ts), { opacity: 0.75, maxNativeZoom: 10, maxZoom: 18, zIndex: 450, attribution: 'Radar: Quelle <a href="https://www.meteoschweiz.admin.ch/" target="_blank" rel="noopener">MeteoSchweiz</a>' }).addTo(M.map);
      else RAD.layer.setUrl(radarUrl(ts));
      chip.textContent = `Regenradar ${timeOf(new Date(ts * 1000).toISOString())} Uhr`; chip.hidden = false;
    } catch (e) { chip.textContent = 'Regenradar: ' + errTxt(e); chip.hidden = false; }
  };
  await draw(false);
  RAD.timer = setInterval(() => { if (onMap()) draw(true); }, 10 * 60000);
}
/* ---- Wolken jetzt (EUMETSAT, /api/sat): sichtbares Bild 500 m, nur wo die Wolkenmaske Wolken sieht (Schnee bleibt weg).
   Gleicher Ausschnitt wie das Geländeraster: Karte und 3D legen das Bild direkt über das Gelände. */
const SAT = { info: null, at: 0, cv: null, key: '', layer: null, timer: null, film: null, filmReq: null, raf: 0, playing: false };
const satStamp = iso => iso.slice(0, 16).replace(/[-:T]/g, '');
const loadImg = url => new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => no(new Error('Satellitenbild nicht geladen')); i.src = url; });
/** Rohdaten eines Satellitenbilds: Wolkenanteil (0–1 je Pixel, aus dem Snow RGB oder der Maske), Helligkeit und Streckung. */
function satPrep(g, vis, snow, clm) {
  if (vis?.afcWolken) return satPrepW(g, vis);
  if (!snow && !clm) throw new Error('Wolkenmaske nicht verfügbar');
  const w = g.nx * 2, h = g.ny * 2, cv = document.createElement('canvas'); cv.width = w; cv.height = h;
  const ctx = cv.getContext('2d', { willReadFrequently: true });
  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(snow || clm, 0, 0, w, h); const m = ctx.getImageData(0, 0, w, h).data;
  const n = w * h, cloud = new Uint8Array(n), bri = new Uint8Array(n);
  for (let j = 0, i = 0; j < n; j++, i += 4) {
    // Snow RGB: Blau hoch und mindestens so stark wie Rot = Wolke; Schnee ist rot-orange, Wald und Wiese grün-braun (Blau tief).
    // Maske (Ersatz): Rot 40 = klar, 220 = Wolke
    const r = m[i], b = m[i + 2];
    cloud[j] = Math.round(255 * (snow ? Math.max(0, Math.min(1, (b - 175) / 60)) * Math.max(0, Math.min(1, (b - r + 25) / 40)) : Math.max(0, Math.min(1, (r - 40) / 180))));
  }
  ctx.clearRect(0, 0, w, h); ctx.drawImage(vis, 0, 0, w, h);
  const px = ctx.getImageData(0, 0, w, h).data;
  for (let j = 0, i = 0; j < n; j++, i += 4) bri[j] = px[i];
  // Helligkeit strecken: bei tiefer Sonne (Winter, Abend) ist das ganze Bild dunkel; Mass = helle Wolken im Ausschnitt
  const hist = new Uint32Array(256); let nc = 0;
  for (let j = 0; j < n; j += 4) if (cloud[j] > 170) { hist[bri[j]]++; nc++; }
  let p95 = 255; for (let v = 255, acc = 0; v > 0; v--) { acc += hist[v]; if (acc >= nc * 0.05) { p95 = v; break; } }
  return { w, h, cloud, bri, gain: 255 / Math.max(60, p95), cv };
}
/** Wie satPrep, aber aus dem fertigen Wolkenbild des Servers (Rot = Helligkeit, Grün = Wolkenanteil). */
function satPrepW(g, im) {
  const w = g.nx * 2, h = g.ny * 2, cv = document.createElement('canvas'); cv.width = w; cv.height = h;
  const ctx = cv.getContext('2d', { willReadFrequently: true });
  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(im, 0, 0, w, h); const px = ctx.getImageData(0, 0, w, h).data;
  const n = w * h, cloud = new Uint8Array(n), bri = new Uint8Array(n);
  for (let j = 0, i = 0; j < n; j++, i += 4) { bri[j] = px[i]; cloud[j] = px[i + 1]; }
  const hist = new Uint32Array(256); let nc = 0;
  for (let j = 0; j < n; j += 4) if (cloud[j] > 170) { hist[bri[j]]++; nc++; }
  let p95 = 255; for (let v = 255, acc = 0; v > 0; v--) { acc += hist[v]; if (acc >= nc * 0.05) { p95 = v; break; } }
  return { w, h, cloud, bri, gain: 255 / Math.max(60, p95), cv };
}
/** Wolkenbild malen: nur wo Wolken sind, hell nach dem sichtbaren Bild (Alpha bis 235). */
function satPaint(p, gain = p.gain) {
  const cv = p.cv, ctx = cv.getContext('2d', { willReadFrequently: true }), im = ctx.createImageData(p.w, p.h), px = im.data;
  for (let j = 0, i = 0; j < p.cloud.length; j++, i += 4) {
    const cl = p.cloud[j] / 255, b = Math.min(1, p.bri[j] * gain / 255);
    const a = cl * Math.max(0, Math.min(1, (b - 0.12) / 0.45)), c = Math.round(170 + 85 * b);
    px[i] = c; px[i + 1] = c; px[i + 2] = Math.min(255, c + 6); px[i + 3] = Math.round(235 * a);
  }
  ctx.putImageData(im, 0, 0);
  return cv;
}
// Zuerst das kleine fertige Wolkenbild des Servers; klappt das nicht, wie früher die drei Einzelbilder
const satImgs = (f, q = regQ(REG.id, true)) => loadImg(`/api/sat/wolken/${satStamp(f.vis)}-${satStamp(f.clm)}.png${q}`).then(i => { i.afcWolken = true; return [i, null, null]; })
  .catch(() => Promise.all([loadImg(`/api/sat/vis/${satStamp(f.vis)}.png${q}`), loadImg(`/api/sat/snow/${satStamp(f.vis)}.png${q}`).catch(() => null), loadImg(`/api/sat/clm/${satStamp(f.clm)}.png${q}`).catch(() => null)]));
/** Zusammengesetztes Wolkenbild (Canvas) und Zeiten, höchstens alle 5 Minuten neu. */
async function satClouds(force) {
  const id = REG.id;
  if (!force && SAT.cv && SAT.reg === id && Date.now() - SAT.at < 5 * 60000) return SAT;
  const r = await fetch('/api/sat' + regQ(id, true), { cache: 'no-store' }), j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || 'Satellit nicht verfügbar');
  const key = id + j.vis + j.clm;
  if (key !== SAT.key) {
    const g = await thermalGrid(id), [vis, snow, clm] = await satImgs(j, regQ(id, true)), cv = satPaint(satPrep(g, vis, snow, clm));
    if (id !== REG.id) return satClouds(force);                  // inzwischen andere Region
    SAT.cv = cv; SAT.key = key;
  }
  SAT.info = j; SAT.at = Date.now(); SAT.reg = id;
  return SAT;
}
/** Film der letzten zwei Stunden: [{ t (ms), iso, cv, key }], älteste zuerst. Helligkeit über drei Bilder geglättet, damit nichts flackert.
    onStep(geladen, alle) meldet den Fortschritt. */
async function satFilm(onStep) {
  const s = await satClouds(false), fr = s.info?.frames || [];
  if (fr.length < 2) throw new Error('zu wenig Bilder bei Tag für einen Film');
  const id = REG.id, key = id + fr[0].vis + fr.at(-1).vis;
  if (SAT.film?.key === key) return SAT.film;
  if (SAT.filmReg !== id) SAT.filmReq = null;
  SAT.filmReg = id;
  const lauf = SAT.filmReq ||= (async () => {
    const g = await thermalGrid(id); let done = 0;
    onStep?.(0, fr.length);
    // je 3 Bilder gleichzeitig: schnell, ohne den Server mit 39 Anfragen auf einmal zu überfahren
    const preps = new Array(fr.length); let next = 0;
    await Promise.all([0, 1, 2].map(async () => {
      while (next < fr.length) {
        const k = next++;
        try { const [v, sn, cm] = await satImgs(fr[k], regQ(id, true)); preps[k] = satPrep(g, v, sn, cm); } catch { preps[k] = null; }
        onStep?.(++done, fr.length);
      }
    }));
    const ok = fr.map((f, k) => ({ f, p: preps[k] })).filter(x => x.p);
    if (ok.length < 2) throw new Error('Satellitenbilder nicht geladen');
    const frames = ok.map((x, k) => {
      const nb = ok.slice(Math.max(0, k - 1), k + 2).map(y => y.p.gain).sort((a, b) => a - b);
      const cv = satPaint(x.p, nb[nb.length >> 1]);
      return { t: Date.parse(x.f.vis), iso: x.f.vis, cv, key: 'film' + x.f.vis };
    });
    const film = { key, frames };
    if (id === REG.id) SAT.film = film;
    return film;
  })().finally(() => { if (SAT.filmReg === id) SAT.filmReq = null; });
  return lauf;
}
/** Abspielen: u läuft von 0 bis zum letzten Bild (1 Bild = FILM_MS), danach kurz stehen und von vorn. Zwischen zwei Bildern weich überblendet. */
const SAT_FILM_MS = 650, SAT_FILM_HOLD = 1400;
function satFilmPos(n, ms) { const run = (n - 1) * SAT_FILM_MS, ph = Math.max(0, ms) % (run + SAT_FILM_HOLD); return Math.min(n - 1, ph / SAT_FILM_MS); }
const satClock = ms => { const d = new Date(ms), day = d.toLocaleDateString('sv-SE', { timeZone: 'Europe/Zurich' }) === todayKey() ? '' : d.toLocaleDateString('de-CH', { day: 'numeric', month: 'numeric', timeZone: 'Europe/Zurich' }) + ' '; return day + d.toLocaleTimeString('de-CH', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Zurich' }); };
async function satFilmMap(on) {
  cancelAnimationFrame(SAT.raf); SAT.raf = 0; SAT.playing = false;
  const chip = $('#satChip'), btn = chip?.querySelector('.sat-play');
  if (!on) {
    btn?.setAttribute('aria-pressed', 'false');
    if (SAT.layer && SAT.cv) SAT.layer.blend(SAT.cv);
    if (SAT.info) satChipText(satLabel(SAT.info));
    return;
  }
  if (!SAT.layer) return;
  btn?.classList.add('busy');
  let film;
  try { film = await satFilm((k, n) => satChipText(`Film lädt ${k} von ${n} Bildern`)); }
  catch (e) { btn?.classList.remove('busy'); satChipText('Satellitenfilm: ' + errTxt(e)); return; }
  finally { btn?.classList.remove('busy'); }
  if (!SAT.layer || !store.get('ov', {}).sat || !film.key.startsWith(REG.id + '2')) return;
  const fr = film.frames, t0 = performance.now();
  SAT.playing = true; btn?.setAttribute('aria-pressed', 'true');
  let lastLbl = '';
  const step = ts => {
    if (!SAT.playing || !SAT.layer) return;
    if (!onMap()) return satFilmMap(false);
    const u = noMotion() ? Math.floor(satFilmPos(fr.length, ts - t0)) : satFilmPos(fr.length, ts - t0), i = Math.floor(u), f = u - i;
    SAT.layer.blend(fr[i].cv, fr[i + 1]?.cv, fr[i + 1] ? f : 0);
    const lbl = `Wolken (Satellit) ${satClock(fr[i].t + f * ((fr[i + 1]?.t ?? fr[i].t) - fr[i].t))} Uhr · letzte 2 h`;
    if (lbl !== lastLbl) { satChipText(lbl); lastLbl = lbl; }
    SAT.raf = requestAnimationFrame(step);
  };
  SAT.raf = requestAnimationFrame(step);
}
function satChipText(t) { const el = $('#satChip .sat-txt'); if (el) el.textContent = t; }
function satLabel(j) {
  const t = new Date(j.vis), today = t.toLocaleDateString('sv-SE', { timeZone: 'Europe/Zurich' }) === todayKey();
  return `Wolken (Satellit) ${today ? '' : t.toLocaleDateString('de-CH', { day: 'numeric', month: 'numeric', timeZone: 'Europe/Zurich' }) + ' '}${timeOf(j.vis)} Uhr${j.day ? '' : ', letztes Bild bei Tag'}`;
}
async function setSat(on) {
  const keep = store.get('ov', {}); keep.sat = on; store.set('ov', keep);
  clearInterval(SAT.timer); SAT.timer = null;
  if (SAT.layer) { M.map?.removeLayer(SAT.layer); SAT.layer = null; }
  const chip = $('#satChip');
  satFilmMap(false);
  if (!on || !M.map) { if (chip) chip.hidden = true; return; }
  if (!chip.querySelector('.sat-txt')) chip.innerHTML = `<button type="button" class="sat-play film-btn" data-act="satfilm" aria-pressed="false" aria-label="Wolken der letzten 2 Stunden abspielen" title="Letzte 2 Stunden abspielen">${PLAY_SVG}</button><span class="sat-txt"></span>`;
  const draw = async force => {
    try {
      const id = REG.id, s = await satClouds(force), g = await thermalGrid(id);
      if (SAT.playing || id !== REG.id) return;
      if (!store.get('ov', {}).sat) return;
      if (!SAT.layer) {
        if (!M.map.getPane('sat')) M.map.createPane('sat').style.zIndex = 430;
        SAT.layer = new CanvasOverlay('', thermalBounds(g), { pane: 'sat', opacity: 1, className: 'sat-img', interactive: false, w: s.cv.width, h: s.cv.height, attribution: 'Wolken: <a href="https://www.eumetsat.int" target="_blank" rel="noopener">EUMETSAT</a>' }).addTo(M.map);
      }
      SAT.layer.blend(s.cv);
      satChipText(satLabel(s.info)); chip.hidden = false;
      chip.querySelector('.sat-play').hidden = (s.info.frames || []).length < 2;
    } catch (e) { satChipText('Satellit: ' + errTxt(e)); chip.hidden = false; }
  };
  await draw(false);
  SAT.timer = setInterval(() => { if (onMap()) draw(true); }, 10 * 60000);
}
/** Regen auf dem Radar in der Nähe eines Ortes: nächster Regen (km, Richtung) jetzt und vor 20 Minuten.
    Der Server rechnet direkt im 1-km-Raster von MeteoSchweiz (genauer und viel weniger Daten als über Kacheln). */
async function radarNear(lat, lon, radiusKm = 30) {
  const key = `${lat.toFixed(3)},${lon.toFixed(3)}`, hit = RAD.near.get(key);
  if (hit && Date.now() - hit.at < 5 * 60000) return hit.v;
  const r = await fetch(`/api/radar/near?lat=${lat.toFixed(4)}&lon=${lon.toFixed(4)}&r=${radiusKm}`, { cache: 'no-store' });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || 'Radar nicht verfügbar');
  const v = { ts: j.ts, radiusKm: j.radiusKm, now: j.now, before: j.before };
  RAD.near.set(key, { at: Date.now(), v });
  return v;
}
/** Gewitter jetzt beim Startplatz (Radar MeteoSchweiz + Blitze vom Meteosat-Satelliten): nächstes Gewitter, Zug, Satz. */
async function gewitterNear(lat, lon) {
  const r = await fetch(`/api/gewitter?lat=${lat.toFixed(4)}&lon=${lon.toFixed(4)}`, { cache: 'no-store' });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || 'Gewitterdaten nicht verfügbar');
  return j;
}
function gewitterHtml(g) {
  if (!g) return '';
  const src = `Radar ${g.time ? timeOf(new Date(g.time).toISOString()) + ' Uhr' : 'fehlt'}, Blitze ${g.liTime ? timeOf(new Date(g.liTime).toISOString()) + ' Uhr' : 'fehlen'}`;
  if (!g.level) return `<div class="rad-near ok"><b>Kein Gewitter</b> in der Nähe <span class="fine">(${src})</span></div>`;
  const n = g.near, extra = n.flashes ? ` · ${n.flashes} Blitze in 15 Minuten` : '';
  return `<div class="rad-near ${g.level === 'danger' ? 'danger' : 'warn'}"><b>${esc(g.text)}</b>${extra} <span class="fine">(${src})</span></div>`;
}
const DIR8 = ['Norden', 'Nordosten', 'Osten', 'Südosten', 'Süden', 'Südwesten', 'Westen', 'Nordwesten'];
const dir8 = deg => DIR8[Math.round(deg / 45) % 8];
const DIR8_ADJ = ['nördlich', 'nordöstlich', 'östlich', 'südöstlich', 'südlich', 'südwestlich', 'westlich', 'nordwestlich'];
function radarNearHtml(v) {
  const when = timeOf(new Date(v.ts * 1000).toISOString());
  if (!v.now) return `<div class="rad-near ok"><b>Kein Regen</b> im Umkreis von ${v.radiusKm} km <span class="fine">(Radar ${when} Uhr)</span></div>`;
  const d = Math.max(1, Math.round(v.now.d)), b = v.before ? Math.round(v.before.d) : null;
  const trend = b === null ? '' : !v.before ? '' : b - d >= 3 ? `, kommt näher (vor 20 min ${b} km)` : d - b >= 3 ? `, zieht weg (vor 20 min ${b} km)` : ', bleibt etwa gleich';
  const newRain = !v.before && v.now ? ', neu entstanden (Schauer?)' : '';
  const lvl = d <= 10 || (b !== null && b - d >= 3 && d <= 20) || newRain ? 'warn' : 'ok';
  return `<div class="rad-near ${lvl}"><b>Regen ${d <= 2 ? 'hier' : d + ' km ' + DIR8_ADJ[Math.round(v.now.deg / 45) % 8]}</b>${trend}${newRain} <span class="fine">(Radar ${when} Uhr)</span></div>`;
}
const NEAR = { radar: null, obst: null };                 // zuletzt gezeigter Stand je Startplatz: { id, html, sum, lvl, at }
function nearShow(kind, st) {
  const el = $(kind === 'radar' ? '#radarNear' : '#obstNear'), sm = $(kind === 'radar' ? '#radarSum' : '#obstSum');
  if (el) el.innerHTML = st.html;
  if (sm) { sm.textContent = st.sum; sm.closest('details')?.classList.toggle('fold-warn', st.lvl === 'warn'); }
}
async function fillRadarNear(s) {
  const el = $('#radarNear');
  if (!el) return;
  const old = NEAR.radar?.id === s.id ? NEAR.radar : null;
  if (old) { nearShow('radar', old); if (Date.now() - old.at < 120000) return; }
  let st;
  try {
    const [v, g] = await Promise.all([radarNear(s.lat, s.lon), gewitterNear(s.lat, s.lon).catch(() => null)]);
    const d = v.now ? Math.max(1, Math.round(v.now.d)) : null;
    const html = gewitterHtml(g) + radarNearHtml(v);
    st = { id: s.id, at: Date.now(), html, lvl: g?.level || /rad-near warn/.test(html) ? 'warn' : '', sum: g?.level ? g.text.replace(/ \(in etwa.*$/, '') : d == null ? `kein Regen im Umkreis von ${v.radiusKm} km` : d <= 2 ? 'Regen hier' : `Regen ${d} km ${DIR8_ADJ[Math.round(v.now.deg / 45) % 8]}` };
  } catch (e) { st = { id: s.id, at: 0, lvl: '', sum: 'Regenradar nicht verfügbar', html: `<p class="fine" style="margin:0">Regenradar nicht verfügbar (${esc(errTxt(e))}).</p>` }; }
  NEAR.radar = st;
  if ($('#radarNear') === el) nearShow('radar', st);
}
function mapMsg(t) { const m = $('#mapMsg'); m.hidden = !t; m.textContent = t || ''; }
function setBase(key) {
  if (!M.map || !BASES[key]) return;
  if (M.base) M.map.removeLayer(M.base);
  const b = BASES[key];
  M.baseKey = key; store.set('base', key);
  M.errs.base = 0; M.loaded = 0;
  M.base = L.tileLayer(b.url, { attribution: b.attr, maxZoom: b.max, subdomains: b.subdomains || 'abc' });
  M.base.on('tileload', () => { M.loaded++; });
  M.base.on('tileerror', () => {
    M.errs.base = (M.errs.base || 0) + 1;
    if (key !== 'osm' && M.errs.base >= 6 && !M.loaded) { toast('swisstopo-Karte nicht erreichbar, wechsle zu OpenStreetMap'); setBase('osm'); syncLayerPanel(); }
  });
  M.base.addTo(M.map);
  if (M.base.bringToBack) M.base.bringToBack();
}
function setOverlay(key, on) {
  if (!M.map) return;
  if (M.ov[key]) { M.map.removeLayer(M.ov[key]); delete M.ov[key]; }
  const keep = store.get('ov', {}); keep[key] = on; store.set('ov', keep);
  if (!on || !OVERLAYS[key]) return;
  const o = OVERLAYS[key];
  let errs = 0, ok = 0;
  const l = L.tileLayer(o.url, { opacity: o.opacity, maxZoom: 18, attribution: o.attr || '© swisstopo, BAZL', tms: !!o.tms, maxNativeZoom: o.maxNative || 18 });
  l.on('tileload', () => { ok++; });
  l.on('tileerror', () => { errs++; if (errs === 8 && !ok) { mapMsg(`Ebene «${o.name}» liefert keine Kacheln. Sie ist möglicherweise nicht verfügbar.`); setTimeout(() => mapMsg(''), 7000); } });
  l.addTo(M.map); M.ov[key] = l;
}
function syncLayerPanel() {
  $$('#layerPanel input[name="base"]').forEach(i => { i.checked = i.value === M.baseKey; });
  const ov = store.get('ov', {});
  $$('#layerPanel input[name="ov"]').forEach(i => { if (i.value in ov) i.checked = !!ov[i.value]; });
}
/* ---- Lufträume (SHV/FSVL, /api/airspace) auf der Karte und im Routenplaner (lib/airspace.js) */
const AIR = { list: null, at: null, dataAt: null, loaded: 0, req: null, layer: null, n: 0, raster: null, rasterKey: '' };
const AIR_STYLE = { block: { color: '#c62828', fillOpacity: 0.1, weight: 2 }, warn: { color: '#ef6c00', fillOpacity: 0.06, weight: 2, dashArray: '6 4' }, wild: { color: '#2e7d32', fillOpacity: 0.08, weight: 1.5, dashArray: '3 4' } };
const AIR_RULE = { block: 'für Gleitschirme gesperrt (ohne Bewilligung)', warn: 'Gefahrengebiet: Aktivzeiten im DABS prüfen', wild: 'Wildschutz: nicht tief überfliegen, Abstand halten' };
const airOn = kind => !!store.get('ov', {})[kind === 'wild' ? 'wild' : 'air'];   // standardmässig aus, damit die Karte übersichtlich bleibt
const AIR_MAX_LO = 3000;   // höher beginnende Lufträume (CTA, obere TMA) nur antippen, nicht zeichnen
async function airData() {
  if (AIR.list && Date.now() - AIR.loaded < 3 * 3600000) return AIR.list;
  AIR.req ??= fetch('/api/airspace').then(r => (r.status === 200 ? r.json() : null)).then(j => {
    AIR.req = null;
    if (!j?.items) return AIR.list;   // der letzte Stand bleibt, sein Alter zeigt airState()
    AIR.at = j.at; AIR.dataAt = j.dataAt; AIR.loaded = Date.now();
    AIR.list = j.items.map(a => ({ name: a.n, cls: a.c, type: a.t, kind: a.k, freq: a.f, lo: a.lo, hi: a.hi, bbox: a.b, poly: a.p, hx: a.hx, dabs: a.dabs, info: a.info, v: a.v }));
    return AIR.list;
  }).catch(() => { AIR.req = null; return AIR.list; });
  return AIR.req;
}
/** Zustand der Lufträume: fehlende oder alte Daten heissen nie «frei». */
const airState = () => window.AFCLuft?.luftZustand(AIR.list ? AIR : {}) || { state: 'fehlt', text: 'Daten fehlen' };
const NICHT_ENTHALTEN = () => window.AFCLuft?.NICHT_ENTHALTEN || 'DABS und NOTAM vor dem Flug prüfen.';
const dmy = d => d.split('-').reverse().join('.');
const airGilt = v => (v?.length ? ' · gilt ' + v.map(([a, b]) => [a && 'ab ' + dmy(a), b && 'bis ' + dmy(b)].filter(Boolean).join(' ')).join(', ') : '');
async function updateAir() {
  if (!M.map) return;
  const n = ++AIR.n;
  const list = airOn('air') || airOn('wild') ? await airData() : null;
  if (n !== AIR.n) return;
  const on = airOn('air') || airOn('wild'), chip = $('#airChip'), st = airState();
  if (chip) { chip.hidden = !on || st.state === 'ok'; chip.textContent = st.state === 'fehlt' ? 'Lufträume: Daten fehlen, nicht als frei verstehen' : 'Lufträume ' + st.text; }
  if (on && !AIR.list) setTimeout(() => { if (n === AIR.n) updateAir(); }, 15000);   // Server lädt noch oder keine Verbindung: später nochmals
  const btn = $('[data-act="airtoggle"]'); if (btn) btn.setAttribute('aria-pressed', String(airOn('air') || airOn('wild')));
  if (AIR.layer) { M.map.removeLayer(AIR.layer); AIR.layer = null; }
  if (!list) return;
  if (!M.map.getPane('air')) { const pn = M.map.createPane('air'); pn.style.zIndex = 430; pn.style.pointerEvents = 'none'; }
  const g = L.layerGroup();
  for (const a of list) {
    if (!AIR_STYLE[a.kind] || !airOn(a.kind)) continue;
    if (a.lo.ref === 'MSL' && a.lo.m >= AIR_MAX_LO) continue;
    // nur Lufträume ab Boden flächig, die übrigen als Umriss
    const ground = a.lo.ref === 'AGL' && a.lo.m === 0;
    L.polygon(a.poly, { pane: 'air', interactive: false, ...AIR_STYLE[a.kind], fillOpacity: ground ? AIR_STYLE[a.kind].fillOpacity : 0, weight: ground ? AIR_STYLE[a.kind].weight : 1.2 }).addTo(g);
  }
  AIR.layer = g.addTo(M.map);
}
/** Lufträume an einem Punkt als Liste für das Info-Blatt ('' = keine). */
function airHere(lat, lon) {
  if (!AIR.list || !window.AFCAir) return '';
  const g = T.grid, gx = g ? Math.round((lon - g.lo0) / g.dlo) : -1, gy = g ? Math.round((lat - g.la0) / g.dla) : -1, ground = g && gx >= 0 && gy >= 0 && gx < g.nx && gy < g.ny ? g.elev[gy * g.nx + gx] : 0;
  const here = window.AFCAir.airspaceAt(AIR.list, lat, lon, ground).filter(a => AIR_STYLE[a.kind] && airOn(a.kind));
  if (!here.length) return '';
  return `<h3 class="why-h">Luftraum hier</h3><ul class="air-list">${here.map(a => `<li style="--c:${AIR_STYLE[a.kind].color}"><b>${esc(a.name)}</b>${a.type || a.cls ? ` <span class="fine">(${esc(a.type || a.cls)})</span>` : ''}<br><span class="fine">${esc(a.lo.text)} bis ${esc(a.hi.text)} · ${AIR_RULE[a.kind]}${a.hx || /\bHX\b/.test(a.name) ? ' · nur zeitweise aktiv (HX), ohne Bestätigung als aktiv behandeln' : ''}${a.dabs ? ' · Aktivzeiten im DABS' : ''}${airGilt(a.v)}${a.freq ? ' · ' + esc(a.freq) : ''}${a.info ? '<br>' + esc(a.info) : ''}</span></li>`).join('')}</ul>`;
}
/** Raster der gesperrten Lufträume für den Routenplaner (gleiches Raster wie das Routenfeld). */
async function airRaster(F) {
  const list = await airData();
  if (!list || !window.AFCAir) return null;
  const key = `${F.la0},${F.lo0},${F.nx}x${F.ny}:${AIR.at}`;   // Fenster samt Ursprung: Regionen können gleich gross sein
  if (AIR.rasterKey !== key) { AIR.raster = window.AFCAir.airspaceRaster(list, F); AIR.rasterKey = key; }
  return AIR.raster;
}

/* ---- Luftfahrthindernisse des BAZL (Kabel, Seilbahnen, Masten …) über den eigenen Mac (/api/obstacles, täglich neu) */
const OB = { layer: null, n: 0, at: null, key: '', rend: null, sel: null };
const OB_MINZOOM = 11, OB_PTZOOM = 12;
const OB_KIND = { rope: 'Seilbahn oder Skilift', wire: 'Kabel oder Leitung', pt: 'Hindernis' };
const OB_NOTE = 'Erfasst sind nur meldepflichtige Hindernisse (in der Regel ab 25 m über Grund, in Siedlungen ab 60 m). Tiefere Kabel, Heuseile und viele Materialseilbahnen fehlen, ebenso alles ausserhalb der Schweiz: vor Ort schauen.';
const obstState = j => window.AFCLuft?.luftZustand({ at: j?.at, dataAt: j?.dataAt, daily: true }) || { state: 'fehlt', text: 'Daten fehlen' };
const obstEnde = d => (!d ? '' : d < new Date().toISOString().slice(0, 10) ? `Gemeldetes Ende ${dmy(d)} ist vorbei, das Hindernis steht aber noch im Datensatz: als vorhanden behandeln.` : `Befristet, voraussichtlich bis ${dmy(d)} (Schätzung, kann länger stehen).`);
const obstOn = () => !!store.get('ov', {}).obst;
const obstTitle = it => it.t ? it.t.charAt(0).toUpperCase() + it.t.slice(1) : OB_KIND[it.k];
async function updateObst() {
  if (!M.map) return;
  const n = ++OB.n;
  $('[data-act="obsttoggle"]')?.setAttribute('aria-pressed', String(obstOn()));
  if (!obstOn()) { if (OB.layer) { M.map.removeLayer(OB.layer); OB.layer = null; } OB.key = ''; if ($('#obstChip')) $('#obstChip').hidden = true; return; }
  const chip = $('#obstChip'), z = M.map.getZoom();
  const say = t => { if (chip) { chip.textContent = t; chip.hidden = !t; } };
  if (z < OB_MINZOOM) { if (OB.layer) { M.map.removeLayer(OB.layer); OB.layer = null; } OB.key = ''; say('Kabel und Hindernisse: näher heranzoomen'); return; }
  // Ausschnitt mit Rand, auf 0,05° gerundet (gleiche Abfrage beim leichten Verschieben)
  const bb = M.map.getBounds(), q = v => Math.round(v * 20) / 20;
  const b = [Math.floor(bb.getSouth() * 20) / 20 - 0.05, Math.floor(bb.getWest() * 20) / 20 - 0.05, Math.ceil(bb.getNorth() * 20) / 20 + 0.05, Math.ceil(bb.getEast() * 20) / 20 + 0.05].map(q);
  if (b[2] - b[0] > 1 || b[3] - b[1] > 1.5) { say('Kabel und Hindernisse: näher heranzoomen'); return; }
  const key = b.join(',') + ':' + (z >= OB_PTZOOM ? 'p' : 'l');
  if (key === OB.key && OB.layer) return;
  let j;
  try {
    const r = await fetch('/api/obstacles?b=' + b.map(v => v.toFixed(2)).join(','));
    j = await r.json().catch(() => ({}));
    if (r.status === 202) { say(j.error ? 'Kabel und Hindernisse: Daten fehlen, nicht als frei verstehen' : 'Kabel und Hindernisse werden geladen …'); setTimeout(() => { if (n === OB.n) { OB.key = ''; updateObst(); } }, 8000); return; }
    if (!r.ok) throw new Error(j.error || 'HTTP ' + r.status);
  } catch (e) { if (n === OB.n) say('Kabel und Hindernisse: Daten fehlen, nicht als frei verstehen (' + errTxt(e) + ')'); return; }
  if (n !== OB.n || !obstOn()) return;
  OB.at = j.at; OB.dataAt = j.dataAt; OB.key = key;
  if (!M.map.getPane('obst')) { const pn = M.map.createPane('obst'); pn.style.zIndex = 440; }
  OB.rend ||= L.canvas ? L.canvas({ pane: 'obst', tolerance: 10 }) : undefined;
  const g = L.layerGroup();
  const tap = it => e => { if (e && L.DomEvent) L.DomEvent.stopPropagation(e); if (RT.active) return routeClick(e.latlng); OB.sel = it; mapSheet('obst', it); };
  for (const it of j.items) {
    const title = `${obstTitle(it)}${it.h != null ? ', ' + it.h + ' m über Grund' : ''}`;
    if (it.k === 'pt') {
      if (z < OB_PTZOOM) continue;
      L.circleMarker(it.g[0][0], { pane: 'obst', renderer: OB.rend, radius: 4.5, color: '#fff', weight: 1.5, fillColor: '#c62828', fillOpacity: 1 }).bindTooltip?.(title).on('click', tap(it)).addTo(g);
      continue;
    }
    // weisser Rand, damit das Kabel auf Landeskarte und Luftbild sichtbar ist
    L.polyline(it.g, { pane: 'obst', renderer: OB.rend, color: '#fff', weight: it.k === 'rope' ? 6 : 5, opacity: 0.85, interactive: false }).addTo(g);
    L.polyline(it.g, { pane: 'obst', renderer: OB.rend, color: it.k === 'rope' ? '#7b1fa2' : '#d50000', weight: it.k === 'rope' ? 3.5 : 2.5, dashArray: it.k === 'rope' ? null : '9 5' }).bindTooltip?.(title).on('click', tap(it)).addTo(g);
  }
  if (OB.layer) M.map.removeLayer(OB.layer);
  OB.layer = g.addTo(M.map);
  const st = obstState(j);
  say(st.state !== 'ok' ? 'Kabel und Hindernisse ' + st.text : j.more ? 'Sehr viele Hindernisse hier: näher heranzoomen für alle' : '');
}
function obstSheetHtml(it) {
  const row = (k, v) => (v == null || v === '' ? '' : `<div><b>${esc(String(v))}</b><span>${k}</span></div>`);
  return `<div class="sheet-top"><div><h3>${esc(obstTitle(it))}</h3><p class="fine" style="margin:0">Luftfahrthindernis · Quelle BAZL, ${esc(obstState(OB).text)}</p></div></div>
    <div class="kv">${row('m über Grund (höchster Punkt)', it.h)}${row('m ü. M. (höchster Punkt)', it.top)}${row('m lang', it.len)}${row('Markierung', it.m)}${row('Befeuerung', it.l)}${row('Nummer BAZL', it.id)}${row('erfasst seit', it.ab && dmy(it.ab))}</div>
    ${it.ende ? `<p>${obstEnde(it.ende)}</p>` : ''}
    <p class="fine">${OB_NOTE}</p>
    <div class="sheet-act"><button class="btn sec" type="button" data-act="closesheet">Schliessen</button></div>`;
}
/** Kabel und Hindernisse um Start- und Landeplatz in der Startplatz-Ansicht. */
const fmtM = d => (d >= 1000 ? (d / 1000).toFixed(1).replace('.', ',') + ' km' : Math.round(d / 10) * 10 + ' m');
function obstNearList(items, what) {
  if (!items.length) return `<p class="fine" style="margin:0 0 6px">${what}: keine erfassten Kabel oder Hindernisse. Das heisst nicht frei.</p>`;
  return `<p style="margin:0 0 4px"><b>${what}</b></p><ul class="obst-list">${items.map(it => `<li class="ob-${it.k}"><b>${esc(obstTitle(it))}</b> ${it.d < 30 ? 'direkt hier' : fmtM(it.d) + ' ' + DIR8_ADJ[Math.round(it.deg / 45) % 8]}${it.h != null ? ` <span class="fine">· ${it.h} m über Grund</span>` : ''}${it.ende ? ' <span class="fine">· befristet</span>' : ''}</li>`).join('')}</ul>`;
}
/* Thermiksäule aus ICON-CH1 (MeteoSchweiz, 1 km, 80 Schichten). Nur zum Anschauen, zählt (noch) nicht zum Score. */
const ICH = new Map();
const zDay = ms => new Date(ms).toLocaleDateString('sv-SE', { timeZone: 'Europe/Zurich' });
const zHour = ms => Number(new Date(ms).toLocaleString('en-GB', { hour: '2-digit', hour12: false, timeZone: 'Europe/Zurich' }));
async function ichData(id) {
  const c = ICH.get(id);
  if (c && Date.now() - c.at < 10 * 60000) return c.d;
  const r = await fetch('/api/thermiksaeule?site=' + encodeURIComponent(id));
  const j = await r.json().catch(() => ({}));
  if (r.status === 202) throw new Error('Daten von MeteoSchweiz werden noch geladen');
  if (!r.ok) throw new Error(j.error || 'HTTP ' + r.status);
  ICH.set(id, { at: Date.now(), d: j });
  return j;
}
/* Thermiksäule für alle Startplätze einer Stunde (Karte und 3D). Fehlt sie, zeigen Karte und 3D einfach nichts davon. */
const ICHH = new Map();
async function ichHour(iso) {
  if (!iso || iso === 'now') iso = new Date(Math.round(Date.now() / 3600000) * 3600000).toISOString();
  const k = iso.slice(0, 13), c = ICHH.get(k);
  if (c && Date.now() - c.at < 10 * 60000) return c.d;
  try {
    const r = await fetch('/api/thermiksaeule?t=' + encodeURIComponent(iso));
    const d = r.ok ? await r.json() : null;
    ICHH.set(k, { at: Date.now(), d });
    if (ICHH.size > 40) ICHH.delete(ICHH.keys().next().value);
    return d;
  } catch { return null; }
}
/** Nutzbare Säule über dem Start: { top (bis Wolke/Obergrenze), capped, wstar } oder null. */
function ichUse(x, alt) {
  if (!x || !(x.wstar > 0.2) || !num(x.top)) return null;
  const capped = num(x.base) && x.base < x.top, top = capped ? x.base : x.top;
  return top > alt + 50 ? { top, capped, wstar: x.wstar } : null;
}
function ichSum(x, alt) {
  if (!x || !(x.wstar > 0.2) || x.top < alt + 50) return x?.base && x.base <= alt ? 'Start in den Wolken' : x?.base && x.base < alt + 300 ? 'Wolken knapp über dem Start, keine Thermik darüber' : x?.wstar > 0.2 && x.top > (x.zs ?? alt) + 50 ? 'Thermik nur unter dem Start' : 'keine Thermik über dem Start';
  const top = x.base ? Math.min(x.top, x.base) : x.top;
  return `bis ${Math.round(top / 50) * 50} m (${top - alt >= 0 ? '+' : ''}${Math.round((top - alt) / 50) * 50}), Steigen ca. ${x.wstar.toFixed(1)} m/s`;
}
/** Säule als Bild: Höhe nach oben, warme Säule bis zur Obergrenze, Wolke an der Basis, Sperrschicht gestrichelt. */
function ichSvg(x, pr, alt, oldTop, anaTop = null) {
  const W = 320, H = 230, L = 46, R = 12, T = 10, B = 22;
  const top = x.base ? Math.min(x.top, x.base) : x.top;
  const zMin = Math.max(0, Math.floor((Math.min(alt, x.zs ?? alt, top) - 500) / 500) * 500);
  const zMax = Math.ceil((Math.max(alt + 1200, top + 900, x.inv ? x.inv + 400 : 0, x.base ? x.base + 600 : 0)) / 500) * 500;
  const Y = z => T + (H - T - B) * (1 - (z - zMin) / (zMax - zMin));
  const ts = pr.z.map((z, i) => [z, pr.tc[i], pr.td[i]]).filter(([z]) => z >= zMin && z <= zMax);
  const tMin = Math.floor(Math.min(...ts.map(r => r[2])) / 5) * 5, tMax = Math.ceil(Math.max(...ts.map(r => r[1])) / 5) * 5 + 2;
  const X = t => L + (W - L - R) * ((t - tMin) / (tMax - tMin || 1));
  const line = k => ts.map(r => `${X(r[k]).toFixed(1)},${Y(r[0]).toFixed(1)}`).join(' ');
  const grid = []; for (let z = zMin; z <= zMax; z += 500) grid.push(`<line x1="${L}" x2="${W - R}" y1="${Y(z)}" y2="${Y(z)}" class="ich-g"/><text x="${L - 6}" y="${Y(z) + 4}" class="ich-ax" text-anchor="end">${z}</text>`);
  const thermal = x.wstar > 0.2 && top > (x.zs ?? alt) + 50;
  const colTop = Y(top), colBot = Y(Math.max(zMin, x.zs ?? alt));
  return `<svg class="ich-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="Thermiksäule: ${esc(ichSum(x, alt))}">
    <defs><linearGradient id="ichCol" x1="0" y1="1" x2="0" y2="0"><stop offset="0" stop-color="var(--wait)" stop-opacity=".55"/><stop offset="1" stop-color="var(--wait)" stop-opacity=".08"/></linearGradient></defs>
    ${grid.join('')}
    ${thermal ? `<rect class="ich-col" x="${L + 4}" y="${colTop}" width="${W - L - R - 8}" height="${Math.max(0, colBot - colTop)}" rx="8" fill="url(#ichCol)" style="transform-origin: 0 ${colBot}px"/>` : ''}
    ${x.base && x.base <= zMax ? `<g class="ich-cloud" transform="translate(${L + 92},${Y(x.base) - 17})"><path d="M10 16h46a9 9 0 0 0-2-17.8A13 13 0 0 0 29 0a11 11 0 0 0-20 5A8 8 0 0 0 10 16z"/></g>` : ''}
    ${x.inv ? `<line x1="${L}" x2="${W - R}" y1="${Y(x.inv)}" y2="${Y(x.inv)}" class="ich-inv"/>` : ''}
    ${oldTop && oldTop >= zMin && oldTop <= zMax ? `<line x1="${L}" x2="${L + 24}" y1="${Y(oldTop)}" y2="${Y(oldTop)}" class="ich-old"/><text x="${L + 30}" y="${Y(oldTop) + 4}" class="ich-lb ich-lb-old">bisher</text>` : ''}
    ${num(anaTop) && anaTop >= zMin && anaTop <= zMax ? `<line x1="${W - R - 70}" x2="${W - R}" y1="${Y(anaTop)}" y2="${Y(anaTop)}" class="ich-ana"/><text x="${W - R - 74}" y="${Y(anaTop) + 4}" class="ich-lb ich-lb-ana" text-anchor="end">so war es</text>` : ''}
    <polyline points="${line(2)}" class="ich-td"/><polyline points="${line(1)}" class="ich-t"/>
    ${x.base && x.base <= zMax ? `<text x="${L + 8}" y="${Y(x.base) - 4}" class="ich-lb">Basis ${Math.round(x.base / 50) * 50} m</text>` : ''}
    ${x.inv ? `<text x="${W - R - 2}" y="${Y(x.inv) - 4}" class="ich-lb" text-anchor="end">Sperrschicht${x.invDt ? ' +' + x.invDt.toFixed(1) + '°' : ''}</text>` : ''}
    <line x1="${L}" x2="${W - R}" y1="${Y(alt)}" y2="${Y(alt)}" class="ich-alt"/><text x="${L + 8}" y="${Y(alt) + 14}" class="ich-lb ich-lb-alt">Start ${alt} m</text>
    ${thermal ? `<text x="${W - R - 8}" y="${colBot - colTop >= 22 && Math.abs(colTop + 14 - Y(alt)) > 10 ? colTop + 14 : colBot + 14}" class="ich-lb ich-lb-top" text-anchor="end">Thermik bis ${Math.round(top / 50) * 50} m</text>` : ''}
  </svg>`;
}
/* Analyse (KENDA-CH1): wie hoch die Thermik heute wirklich ging, gegen die Prognose vom Morgen. Nur für heute. */
function anaNote(rows, hour, date, alt) {
  if (!rows?.length || date !== zDay(Date.now())) return null;
  // ohne Steigen (w* klein) ist «top» nur der Modellboden: dann keine Thermik und kein Vergleich
  const r50 = v => Math.round(v / 50) * 50, ok = r => r.wstar > 0.2 && num(r.top) && r.top > alt + 50;
  const cmp = r => (r.wstar > 0.2 && num(r.etop) && num(r.top) ? r.top - r.etop : null);
  const say = d => (Math.abs(d) < 150 ? 'wie am Morgen vorhergesagt' : `${r50(Math.abs(d))} m ${d > 0 ? 'höher' : 'tiefer'} als am Morgen vorhergesagt`);
  const here = rows.find(r => r.hour === hour);
  if (here) {
    const d = cmp(here);
    return { here, html: `<b>So war es um ${hour} Uhr</b> (Analyse mit allen Messungen): ${ok(here) ? `Thermik bis ${r50(here.top)} m` : 'keine Thermik über dem Start'}${d != null ? `, ${say(d)}` : ''}.` };
  }
  const last = [...rows].reverse().find(r => r.hour < hour && cmp(r) != null);
  if (!last) return null;
  const d = cmp(last);
  return { here: null, html: `<b>Heute bisher:</b> um ${last.hour} Uhr ging die Thermik ${say(d)}${Math.abs(d) >= 150 ? '. Für später eher ' + (d > 0 ? 'etwas mehr' : 'etwas weniger') + ' erwarten' : ''} (Analyse von MeteoSchweiz mit allen Messungen).` };
}
async function fillIch(s, date, hour, hr) {
  const el = $('#ichNear'), sum = t => { const e = $('#ichSum'); if (e) e.textContent = t; };
  if (!el) return;
  try {
    const j = await ichData(s.id);
    if ($('#ichNear') !== el) return;
    const i = j.hours.findIndex(x => zDay(x.t) === date && zHour(x.t) === hour);
    const past = i < 0 ? anaNote(j.ana, hour, date, s.alt) : null;
    if (past?.here) {
      const a = past.here;
      sum(a.wstar > 0.2 && num(a.top) && a.top > s.alt + 50 ? `so war es: bis ${Math.round(a.top / 50) * 50} m` : 'so war es: keine Thermik über dem Start');
      el.innerHTML = `<p class="ich-ana-note"><span class="ich-key ich-key-ana"></span>${past.html}</p><div class="kv">${num(a.wind) ? `<div class="ich-wind"><b>${Math.round(a.wind)} km/h ${arrow(a.dir)}</b><span>Wind auf Starthöhe ${dirLabel(a.dir)} (Analyse)</span></div>` : ''}${a.wstar > 0.2 ? `<div><b>${a.wstar.toFixed(1)} m/s</b><span>Steigen in der Thermik (Mittel, Analyse)</span></div>` : ''}${num(a.base) ? `<div><b>${Math.round(a.base / 50) * 50} m</b><span>Wolkenbasis (Analyse)</span></div>` : ''}</div><p class="fine" style="margin:4px 0 0">Quelle: MeteoSchweiz, Analyse KENDA-CH1 (1 km): das Modell mit allen Messungen von Stationen, Ballonen, Flugzeugen, Radar und Satellit zusammengeführt.</p>`;
      return;
    }
    if (i < 0) { sum('für diese Stunde noch nicht gerechnet'); el.innerHTML = '<p class="fine" style="margin:0">MeteoSchweiz rechnet dieses Modell 33 Stunden voraus, von 7 bis 20 Uhr. Für diese Stunde gibt es noch keine Säule.</p>'; return; }
    const x = j.hours[i], pr = j.profiles[i], alt = s.alt, top = x.base ? Math.min(x.top, x.base) : x.top;
    sum(ichSum(x, alt));
    const ana = anaNote(j.ana, hour, date, alt);
    const facts = [
      x.wstar > 0.2 && top > alt + 50 ? `<div><b>${Math.round(top / 50) * 50} m</b><span>Thermik bis (${top - alt >= 0 ? '+' : ''}${Math.round((top - alt) / 50) * 50} m über Start)</span></div>` : `<div><b>–</b><span>${x.shf != null && x.shf <= 15 ? 'Der Boden heizt kaum (' + (x.snow >= 50 ? 'Schnee' : 'zu wenig Sonne') + ')' : 'Keine Thermik über dem Start'}</span></div>`,
      `<div><b>${x.wstar ? x.wstar.toFixed(1) : '0'} m/s</b><span>${x.wstar > 0.2 && top <= alt + 50 ? 'Steigen unter dem Start (Mittel)' : 'Steigen in der Thermik (Mittel)'}</span></div>`,
      `<div><b>${x.base ? Math.round(x.base / 50) * 50 + ' m' : 'blau'}</b><span>${x.base ? 'Wolkenbasis' : 'keine Quellwolken (Blauthermik)'}</span></div>`,
      x.inv ? `<div><b>${Math.round(x.inv / 50) * 50} m</b><span>Sperrschicht (Inversion)${x.invDt ? ', ' + x.invDt.toFixed(1) + '° wärmer' : ''}</span></div>` : '',
      x.snow != null && x.snow >= 30 ? `<div><b>${x.snow} %</b><span>Schnee am Boden um den Start</span></div>` : '',
      x.wl ? `<div class="ich-wind"><b>${Math.round(x.wl.wind)} km/h ${arrow(x.wl.dir)}</b><span>Wind auf Starthöhe ${dirLabel(x.wl.dir)}${x.w2000 ? ` · 2000 m: ${Math.round(x.w2000.wind)} ${dirLabel(x.w2000.dir)}` : ''}${x.w3000 ? ` · 3000 m: ${Math.round(x.w3000.wind)} ${dirLabel(x.w3000.dir)}` : ''}</span></div>` : ''
    ].join('');
    const old = hr?.thermalTop != null ? `<p class="fine ich-cmp"><span class="ich-key ich-key-old"></span>Bisherige Rechnung: Thermik bis ${Math.round(hr.thermalTop / 50) * 50} m. Die Säule ist neu und wird jetzt an Flügen und am Wetterballon Payerne geprüft; der Score rechnet noch wie bisher.</p>` : '<p class="fine ich-cmp">Die Säule ist neu und wird jetzt an Flügen und am Wetterballon Payerne geprüft; der Score rechnet noch wie bisher.</p>';
    el.innerHTML = `${ichSvg(x, pr, alt, hr?.thermalTop, ana?.here?.top)}${ana ? `<p class="ich-ana-note"><span class="ich-key ich-key-ana"></span>${ana.html}</p>` : ''}<p class="fine ich-legend"><span class="ich-key ich-key-t"></span>Temperatur <span class="ich-key ich-key-td"></span>Taupunkt <span class="ich-key ich-key-col"></span>Thermik</p><div class="kv">${facts}</div>${old}<p class="fine" style="margin:4px 0 0">Quelle: MeteoSchweiz, Modell ICON-CH1 (1 km), Lauf ${new Date(j.run).toLocaleString('de-CH', { hour: '2-digit', minute: '2-digit', day: 'numeric', month: 'numeric', timeZone: 'Europe/Zurich' })} Uhr.</p>`;
    requestAnimationFrame(() => el.querySelector('.ich-col')?.classList.add('in'));
  } catch (e) { foldWeg(el, 'Thermiksäule', e); }
}

/* Wie sicher: dieselbe Stunde in 11 Wettervarianten von MeteoSchweiz (ICON-CH1-EPS). Jede Variante wird mit den
   Grenzen der eigenen Erfahrungsstufe geprüft: startbar (Wind, Böen, Rückenwind, Regen) und Thermik über dem Start. */
const ENS_LV = { careful: { w: 30, g: 34 }, normal: { w: 35, g: 40 }, expert: { w: 40, g: 46 } };
function ensVerdict(m, s, lv = ENS_LV[S.level] || ENS_LV.normal) {
  const [top, wind, dir, gust, rain, , base] = m, why = [];
  if (num(wind) && wind >= lv.w) why.push('wind');
  else if (num(gust) && gust >= lv.g) why.push('gust');
  if (num(wind) && num(dir) && wind >= 5 && s.aspects?.length) {
    const d = Math.min(...s.aspects.map(a => { const x = Math.abs(((dir - a) % 360 + 540) % 360 - 180); return x; }));
    if (-wind * Math.cos(d * Math.PI / 180) >= 8) why.push('tail');
  }
  if (num(rain) && rain >= 0.3) why.push('rain');
  if (num(base) && base <= s.alt + 50) why.push('cloud');
  return { ok: !why.length, therm: num(top) && top >= s.alt + 300, why };
}
function ensSummary(e, s) {
  const v = e.m.map(m => ensVerdict(m, s)), ok = v.filter(x => x.ok), th = ok.filter(x => x.therm);
  const cnt = k => v.filter(x => x.why.includes(k)).length;
  const why = [['wind', 'zu viel Wind'], ['gust', 'zu starke Böen'], ['tail', 'Rückenwind'], ['rain', 'Regen'], ['cloud', 'Start in den Wolken']].map(([k, t]) => [cnt(k), t]).filter(([c]) => c).map(([c, t]) => `${c} × ${t}`);
  const tops = e.m.map(m => m[0]).filter(num).sort((a, b) => a - b), q = f => tops[Math.min(tops.length - 1, Math.max(0, Math.round(f * (tops.length - 1))))];
  const r50 = x => Math.round(x / 50) * 50;
  return { v, n: e.n, ok: ok.length, th: th.length, why, top: tops.length ? { lo: r50(q(0.1)), mid: r50(q(0.5)), hi: r50(q(0.9)) } : null };
}
function ensDots(sm) {
  return `<div class="ens-dots" role="img" aria-label="${sm.ok} von ${sm.n} Varianten startbar, ${sm.th} mit Thermik">${sm.v.map((x, k) =>
    `<i class="ens-d ${x.ok ? (x.therm ? 'th' : 'ok') : 'no'}" style="--k:${k}" title="Variante ${k + 1}${k ? '' : ' (Hauptlauf)'}: ${x.ok ? (x.therm ? 'startbar, Thermik' : 'startbar') : 'nicht startbar'}"></i>`).join('')}</div>`;
}
async function fillEns(s, date, hour, planHours = null) {
  const el = $('#ensNear'), sum = t => { const e = $('#ensSum'); if (e) e.textContent = t; };
  if (!el) return;
  try {
    const j = await ichData(s.id);
    if ($('#ensNear') !== el) return;
    const day = j.hours.filter(x => zDay(x.t) === date && x.ens?.m?.length && (!planHours?.length || planHours.includes(zHour(x.t))));
    const x = day.find(x => zHour(x.t) === hour);
    if (!x) { sum('für diese Stunde noch nicht gerechnet'); el.innerHTML = '<p class="fine" style="margin:0">Die Varianten von MeteoSchweiz reichen 33 Stunden voraus, von 7 bis 20 Uhr. Für diese Stunde gibt es sie noch nicht.</p>'; return; }
    const sm = ensSummary(x.ens, s), word = sm.ok >= sm.n - 1 ? 'sicher' : sm.ok >= sm.n * 0.6 ? 'eher sicher' : sm.ok > sm.n * 0.3 ? 'unsicher' : sm.ok ? 'eher nicht' : 'nicht startbar';
    sum(`${sm.ok} von ${sm.n} Varianten startbar`);
    const strip = day.map(h => { const m = ensSummary(h.ens, s), f = m.ok / m.n, sel = zHour(h.t) === hour;
      return `<button type="button" class="ens-h${sel ? ' sel' : ''}" data-act="hour" data-h="${zHour(h.t)}" aria-label="${zHour(h.t)} Uhr: ${m.ok} von ${m.n} startbar"><i style="--f:${f.toFixed(2)};--t:${(m.th / m.n).toFixed(2)}"></i><span>${zHour(h.t)}</span></button>`; }).join('');
    el.innerHTML = `<p class="ens-big"><b>${sm.ok}</b> von ${sm.n} Varianten startbar <span class="ens-w ens-${word.replace(/ /g, '-')}">${word}</span></p>
      ${ensDots(sm)}
      <p class="fine ens-legend"><span class="ens-d th"></span>startbar mit Thermik <span class="ens-d ok"></span>startbar <span class="ens-d no"></span>nicht startbar</p>
      <div class="kv">
        ${sm.why.length ? `<div><b>${sm.n - sm.ok}</b><span>nicht startbar: ${esc(sm.why.join(', '))}</span></div>` : ''}
        <div><b>${sm.th} von ${sm.n}</b><span>mit Thermik über dem Start (mind. 300 m)</span></div>
        ${sm.top && sm.top.hi > s.alt ? `<div><b>${sm.top.lo === sm.top.hi ? sm.top.mid : sm.top.lo + '–' + sm.top.hi} m</b><span>Thermik bis (in 8 von 10 Varianten), Mitte ${sm.top.mid} m</span></div>` : ''}
      </div>
      ${day.length > 1 ? `<p class="fine" style="margin:8px 0 2px">Über den Tag (Balken: Anteil startbar, dunkler mit Thermik):</p><div class="ens-strip">${strip}</div>` : ''}
      <p class="fine" style="margin:6px 0 0">Gleiche Stunde, 11-mal gerechnet: der Hauptlauf und 10 leicht veränderte Läufe von MeteoSchweiz (ICON-CH1-EPS, 1 km). Je einiger sie sind, desto sicherer die Prognose. Geprüft mit deinen Grenzen (${esc(LEVEL_INFO[S.level]?.[0] || 'Normal')}). Der Score rechnet noch wie bisher.</p>`;
    requestAnimationFrame(() => el.querySelector('.ens-dots')?.classList.add('in'));
  } catch (e) { foldWeg(el, 'Wettervarianten', e); }
}

async function fillObstNear(s) {
  const el = $('#obstNear');
  if (!el) return;
  const l = nearestLanding(s)?.l;
  if (NEAR.obst?.id === s.id) { nearShow('obst', NEAR.obst); if (NEAR.obst.at) return; }
  let st;
  try {
    const get = async (lat, lon, r) => { const x = await fetch(`/api/obstacles?near=${lat.toFixed(5)},${lon.toFixed(5)}&r=${r}`); const j = await x.json().catch(() => ({})); if (x.status === 202) throw new Error('Daten werden noch geladen'); if (!x.ok) throw new Error(j.error || 'HTTP ' + x.status); return j; };
    const a = await get(s.lat, s.lon, 1500), b = l ? await get(l.lat, l.lon, 1000) : null;
    const ka = a.items.filter(x => x.k !== 'pt').length + (b ? b.items.filter(x => x.k !== 'pt').length : 0);
    const near = [...a.items, ...(b ? b.items : [])].filter(x => x.k !== 'pt').reduce((m, x) => Math.min(m, x.d), Infinity);
    const zu = obstState(a), alt = zu.state !== 'ok';
    st = { id: s.id, at: Date.now(), lvl: ka || alt ? 'warn' : '', sum: (alt ? 'Daten veraltet · ' : '') + (ka ? `${ka === 1 ? 'ein Kabel' : ka + ' Kabel oder Seilbahnen'} in der Nähe, das nächste ${near < 30 ? 'direkt hier' : fmtM(near)}` : 'keine erfassten Kabel in der Nähe'),
      html: `${alt ? `<p class="volte-warn" style="margin:0 0 6px">Hindernisdaten ${esc(zu.text)}. Neue Kabel können fehlen.</p>` : ''}${obstNearList(a.items.slice(0, 5), 'Um den Start (1,5 km)')}${b ? obstNearList(b.items.slice(0, 5), 'Um den Landeplatz ' + l.name + ' (1 km)') : ''}
      ${ka ? `<p class="volte-warn" style="margin:6px 0">${ka === 1 ? 'Ein Kabel' : ka + ' Kabel oder Seilbahnen'} in der Nähe: Lage vor dem Start auf der Karte anschauen.</p>` : ''}
      <p class="fine" style="margin:4px 0">${alt ? '' : 'BAZL, ' + esc(zu.text) + '. '}${OB_NOTE}</p>
      <button class="btn sec" type="button" data-act="obstmap" data-id="${esc(s.id)}">Kabel auf der Karte zeigen</button>` };
  } catch (e) { st = { id: s.id, at: 0, lvl: 'warn', sum: 'Daten fehlen, nicht als frei verstehen', html: `<p class="volte-warn" style="margin:0">Hindernisdaten fehlen (${esc(errTxt(e))}). Das heisst nicht, dass es hier keine Kabel hat: vor Ort schauen.</p>` }; }
  NEAR.obst = st;
  if ($('#obstNear') === el) nearShow('obst', st);
}

function initMap() {
  if (M.map) return true;
  if (typeof L === 'undefined') { mapMsg('Die Kartenbibliothek konnte nicht geladen werden. Prüfe die Verbindung und tippe auf «Aktualisieren».'); return false; }
  mapMsg('');
  M.map = L.map('map', { zoomControl: true, attributionControl: true }).setView([46.62, 7.85], 10);
  if (RUHIG() && wide()) M.map.panBy([-210, 0], { animate: false });   // links liegt die Spalte mit Panel und Liste
  M.group = L.layerGroup().addTo(M.map);
  M.sites = L.layerGroup().addTo(M.map);
  M.map.on('zoomend', () => { if (S.plan) { drawSites(); drawLandings(); drawStations(); } });
  M.map.on('dragstart', () => { if (onMap()) topCompact(true); });
  M.map.on('zoomstart', e => { if (onMap() && !M.flying) topCompact(true); });
  setBase(BASES[store.get('base')] ? store.get('base') : 'color');
  const ov = store.get('ov', {});
  for (const k of Object.keys(OVERLAYS)) if (ov[k]) setOverlay(k, true);
  if (ov.radar) setRadar(true);
  if (ov.sat) setSat(true);
  syncLayerPanel();
  M.map.on('moveend', () => { regMap(); if (obstOn()) updateObst(); if (M.map.getZoom() >= LF_ZOOM) lfDraw(); });
  if (ov.obst) updateObst();
  M.map.on('click', e => { if (RT.active) routeClick(e.latlng); else if (T.modes.size && T.data) mapSheet('thermal', e.latlng); else if (airHere(e.latlng.lat, e.latlng.lng)) mapSheet('air', e.latlng); else $('#mapSheet').hidden = true; });
  updateAir();
  for (const q of ['#v3dDlg', '#pvDlg', '#siteDlg']) $(q)?.addEventListener('close', regMap);   // 3D zeigte vielleicht eine andere Region
  return true;
}
/** Im Modus «Wind jetzt» bekommen Stationen, an denen die Prognose deutlich daneben liegt, einen Ring; Antippen zeigt beide Werte. */
function stationNow(st) { return W.meas?.stations.find(x => x.name === st.name) || null; }
function drawStationsNow() { if (M.map && S.plan && onMap()) renderMap(); }
/* Messstationen wie bei Burnair (12.36): farbige Scheibe mit Pfeil (wohin der Wind weht, Farbe = Mittelwind),
   daneben Mittelwind und Böen je mit eigener Farbe (gleiche Skala wie die Windkarte). Weit herausgezoomt
   oder wenn sich Stationen drängen, nur die Scheibe; Antippen zeigt immer alles samt Verlauf. */
const DARK_ON = new Set(['#d9b300', '#ef8a1f']);
const wChip = (v, cls) => { if (!num(v)) return ''; const c = windColor(v); return `<b class="${cls}${DARK_ON.has(c) ? ' dk' : ''}" style="--c:${c}">${Math.round(v)}</b>`; };
function stationIcon(st, compact) {
  const w = num(st.wind) ? st.wind : 0, g = num(st.gust) ? st.gust : null;
  const m = stationNow(st), off = m && (Math.abs(m.wind - m.fcWind) >= 10 || (Math.max(m.wind, m.fcWind) >= 12 && Math.abs(((m.dir - m.fcDir + 540) % 360) - 180) >= 60));
  const cls = (stOld(st) ? ' old' : '') + (m ? ' meas' : '') + (off ? ' off' : '') + (compact ? ' cp' : '') + (DARK_ON.has(windColor(w)) ? ' dk' : '');
  const disc = `<i class="mk-wd" style="--c:${windColor(w)}">${w < 2 || !num(st.dir) ? '<i class="mk-calm"></i>' : windArrow(st.dir, w, g)}</i>`;
  const html = `<div class="mk-w${cls}">${disc}${compact ? '' : `<span class="mk-wn">${wChip(w, 'mk-wm')}${g != null ? wChip(g, 'mk-wg') : ''}</span>`}</div>`;
  return L.divIcon({ className: '', iconSize: [24, 24], iconAnchor: [12, 12], html });
}
/** Ruhige Karte (30.12.2026): Landeplätze erst ab Zoom 11 (in der Übersicht zählen die Starts), und nie unter einem Startplatz-Punkt. */
const LAND_ZOOM = 11;
function drawLandings() {
  if (!M.map || !S.plan) return;
  if (!M.land) M.land = L.layerGroup().addTo(M.map);
  M.land.clearLayers();
  const i = $('#layerPanel input[value="landings"]');
  if ((i && !i.checked) || (M.map.getZoom() < LAND_ZOOM && !RT.active)) return lfDraw();
  const z = M.map.getZoom(), sites = S.plan.sites.map(s => M.map.project([s.lat, s.lon], z));
  for (const l of S.plan.landings || []) {
    const p = M.map.project([l.lat, l.lon], z);
    if (sites.some(q => q.distanceTo(p) < 22)) continue;
    L.marker([l.lat, l.lon], { icon: L.divIcon({ className: '', iconSize: [14, 14], iconAnchor: [7, 7], html: '<div class="mk-l"></div>' }), title: 'Landeplatz ' + l.name, keyboard: true, zIndexOffset: -1000 }).on('click', () => (RT.active ? routeClick({ lat: l.lat, lng: l.lon }, l.alt) : mapSheet('landing', l.id))).addTo(M.land);
  }
  lfDraw();
}
/* ---- Landefelder wie bei Burnair (13.15): ab Zoom 14 Landefläche, Volten und Sperrflächen am Landeplatz.
   Volten und Flächen kommen unverändert vom SHV. Welche Volte gilt, wählt AFC nach dem Wind am Landeplatz zur gewählten Stunde:
   Endanflug gegen den Wind. Gemessen, wenn jetzt gewählt ist, sonst Bodenwind der Prognose. Der Windsack vor Ort entscheidet.
   Auf der Karte stehen nur offizielle Volten. Den eigenen Vorschlag (ohne Volte beim SHV) nennt nur das Blatt, klar als Vorschlag. */
const LF = { data: null, req: null, bySid: new Map(), wreq: new Set() };
const LF_ZOOM = 14;
async function lfLoad() {
  if (LF.data) return LF.data;
  LF.req ??= (async () => {
    try {
      const r = await fetch('/api/plaetze/landefelder', { cache: 'no-cache' });
      if (r.status !== 200) return null;
      const j = await r.json();
      if (Array.isArray(j.felder)) {
        LF.data = j; LF.bySid.clear();
        for (const f of j.felder) { if (!LF.bySid.has(f.sid)) LF.bySid.set(f.sid, []); LF.bySid.get(f.sid).push(f); }
      }
    } catch { /* ohne Empfang später nochmals */ } finally { LF.req = null; }
    return LF.data;
  })();
  return LF.req;
}
const lfVolten = sid => (LF.bySid.get(sid) || []).filter(f => f.y === 'landingpattern' && f.g[0]?.length > 1);
/** SHV-Landeplatz zu einem Landeplatz von AFC (bis 300 m) und umgekehrt. */
const lfShvZu = l => PL.data?.landungen.find(x => haversineKm(l.lat, l.lon, x.lat, x.lon) < 0.3) || null;
const lfPlanZu = x => (S.plan?.landings || []).find(l => num(l.lat) && haversineKm(l.lat, l.lon, x.lat, x.lon) < 0.3) || null;
const lfJetzt = () => nowMode() || (S.day === 0 && isToday() && W.hour === nowHourToday());
/** Bodenwind der Prognose zur gewählten Stunde (gleiche Daten wie die Windkarte), einmal je Stunde geladen. */
function lfWindDaten() {
  const rg = windReg(), key = rg + '|10m|' + windTimeIso(), d = W.cache.get(key);
  if (d || LF.wreq.has(key)) return d || null;
  LF.wreq.add(key);
  fetch(`/api/wind?level=10m&t=${encodeURIComponent(windTimeIso())}` + regQ(rg)).then(r => (r.status === 200 ? r.json() : null)).then(j => {
    if (!j) return;
    W.cache.set(key, j); if (W.cache.size > 60) W.cache.delete(W.cache.keys().next().value);
    lfDraw();
    if (LF.offen && !$('#mapSheet').hidden) mapSheet(...LF.offen);   // offenes Blatt nennt jetzt die gültige Volte
  }).catch(() => {}).finally(() => setTimeout(() => LF.wreq.delete(key), 60000));
  return null;
}
/** Wind am Landeplatz: { dir (woher), kmh, src } oder null. */
function lfWind(lat, lon, alt) {
  if (lfJetzt()) {
    let st = null;
    for (const x of S.plan?.stations || []) {
      if (!num(x.lat) || !num(x.wind) || !num(x.dir) || stOld(x)) continue;
      const d = haversineKm(lat, lon, x.lat, x.lon);
      if (d <= 12 && (!num(alt) || Math.abs((x.alt ?? 0) - alt) <= 400) && (!st || d < st.d)) st = { x, d };
    }
    if (st && st.x.wind >= 4) return { dir: st.x.dir, kmh: Math.round(st.x.wind), src: `gemessen ${st.x.name}, ${st.d.toFixed(0)} km` };
  }
  const d = lfWindDaten();
  if (!d) return null;
  const w = windSample(d, lat, lon);   // gleiche Daten wie die Windkarte: ICON-CH1 (rund 1 km), sonst das grobe Raster
  if (!w) return null;
  return { dir: Math.round((Math.atan2(-w[0], -w[1]) / D2R + 360) % 360), kmh: Math.round(Math.hypot(w[0], w[1])), src: `Prognose ${W.hour} Uhr` };
}
const lfDiff = (a, b) => Math.abs(((a - b) % 360 + 540) % 360 - 180);
/** Welche Volte gilt: die mit dem Endanflug am besten gegen den Wind. Bei schwachem Wind oder Wind quer keine Wahl. */
function lfWahl(volten, w) {
  const mit = volten.filter(v => num(v.h));
  if (!mit.length) return { v: null, grund: 'ohne' };
  if (!w) return { v: null, grund: 'ohne' };
  if (w.kmh < 5) return { v: null, grund: 'schwach' };
  const best = mit.sort((a, b) => lfDiff(w.dir, a.h) - lfDiff(w.dir, b.h))[0], d = lfDiff(w.dir, best.h);
  return d <= 70 ? { v: best, grund: 'wind' } : { v: null, grund: d > 110 ? 'ruecken' : 'quer' };
}
/** Satz für Blatt und Hinweis: welche Volte gilt und warum. */
function lfText(volten, w, wahl) {
  const wt = w ? `Wind aus ${dirLabel(w.dir)}, ${w.kmh} km/h (${esc(w.src)})` : '';
  const liste = volten.map(v => `${esc(v.d || 'Volte')}${num(v.h) ? `: Endanflug nach ${dirLabel(v.h)}` : ''}`).join(' · ');
  const satz = wahl.v ? `<b>Es gilt: ${esc(wahl.v.d || 'Volte')}</b>, Endanflug nach ${dirLabel(wahl.v.h)}. ${wt}.`
    : wahl.grund === 'schwach' ? `${wt}: schwacher Wind, die Volte nach dem Windsack wählen.`
    : wahl.grund === 'quer' ? `${wt}: quer zu ${volten.length > 1 ? 'allen Volten' : 'der Volte'}, nach dem Windsack einteilen.`
    : wahl.grund === 'ruecken' ? `<span class="volte-warn" style="display:inline">${wt}: Rückenwind auf dem Endanflug. Vor Ort klären, nicht einfach anfliegen.</span>`
    : 'Welche Volte gilt, hängt vom Wind ab: Windsack ansehen.';
  return `<p style="margin:6px 0 0">${satz}</p><p class="fine" style="margin:4px 0 0">${liste}. Volten und Flächen: SHV. Der Windsack und die Tafel vor Ort gehen vor.</p>`;
}
/** Block im Kartenblatt eines Landeplatzes. */
function lfSheetHtml(x, offen) {
  LF.offen = offen;
  if (!LF.data && !LF.req && PL.data?.landungen?.length) lfLoad().then(d => { if (d && LF.offen === offen && !$('#mapSheet').hidden) mapSheet(...offen); });
  const sh = x.shv || null, volten = sh ? lfVolten(sh.id) : [], fl = sh ? LF.bySid.get(sh.id) || [] : [];
  const hin = fl.filter(f => (f.y === 'restrictedarea' || f.y === 'attention' || f.y === 'obstacle') && f.d).map(f => f.d);
  let h = '';
  if (volten.length) { const w = lfWind(x.lat, x.lon, x.alt); h += lfText(volten, w, lfWahl(volten, w)); }
  else if (x.plan) {
    const w = lfWind(x.lat, x.lon, x.alt), v = volteFor(x.plan, w);
    h += v.h != null ? `<p style="margin:6px 0 0">Vorschlag AFC: Volte ${v.side === 'R' ? 'rechts' : 'links'}, Endanflug nach ${dirLabel(v.h)}${v.mine ? ' (deine Angabe)' : w ? ` (${esc(w.src)})` : ''}.</p><p class="fine" style="margin:4px 0 0">Der SHV hat für diesen Platz keine Volte. Platzregeln vor Ort an der Tafel prüfen.</p>${v.mine ? '' : volteCabText(v)}` : '';
  }
  if (hin.length) h += `<p class="volte-warn" style="margin:6px 0 0">${hin.map(esc).join(' · ')}</p>`;
  if (!h && !fl.length && LF.data) h = '<p class="fine" style="margin:6px 0 0">Keine Landefläche und keine Volte beim SHV eingetragen.</p>';
  return h;
}
const lfZoomBtn = (lat, lon) => (M.map && M.map.getZoom() < LF_ZOOM ? `<button class="btn" type="button" data-act="lfzoom" data-lat="${lat}" data-lon="${lon}">Landefeld zeigen</button>` : '');
function lfZoom(lat, lon) {
  $('#mapSheet').hidden = true;
  if ($('#siteDlg')?.open) { closeDlg($('#siteDlg')); setTab('map'); }
  if (!initMap()) return;
  M.map.setView([lat, lon], 16);
}
/** Antippen eines Landefelds öffnet das Blatt des Landeplatzes (AFC-Platz, sonst SHV-Platz). */
function lfTap(e, sh, plan) {
  L.DomEvent.stopPropagation(e);
  if (RT.active) return routeClick(e.latlng);
  if (plan) mapSheet('landing', plan.id); else if (sh) mapSheet('platzland', sh.id);
}
function lfDraw() {
  if (!M.map || !S.plan) return;
  if (!M.lf) M.lf = L.layerGroup().addTo(M.map);
  M.lf.clearLayers();
  const i = $('#layerPanel input[value="landings"]'), z = M.map.getZoom();
  if ((i && !i.checked) || z < LF_ZOOM) return;
  if (!LF.data) { if (!LF.req && PL.data?.landungen?.length) lfLoad().then(d => { if (d) lfDraw(); }); }
  const box = M.map.getBounds().pad(0.3), tip = t => { const s = document.createElement('span'); s.textContent = t; return s; };
  const add = (lay, t, sh, plan) => { if (t) lay.bindTooltip(tip(t), { sticky: true }); lay.on('click', e => lfTap(e, sh, plan)).addTo(M.lf); };
  const shvSicht = (PL.data?.landungen || []).filter(x => box.contains([x.lat, x.lon]));
  for (const sh of shvSicht) {
    const fl = LF.bySid.get(sh.id) || [], plan = lfPlanZu(sh);
    // Flächen zuerst, Volten darüber
    for (const f of fl) {
      if (f.y === 'landingpattern') continue;
      const cl = { landingarea: 'lf-feld', restrictedarea: 'lf-sperr', attention: 'lf-acht', obstacle: 'lf-hind' }[f.y];
      const name = { landingarea: 'Landefläche', restrictedarea: 'Sperrfläche', attention: 'Achtung', obstacle: 'Hindernis' }[f.y];
      const t = f.d && f.d !== name && !/^landeplatz$/i.test(f.d) ? `${name}: ${f.d}` : `${name} ${sh.n}`;
      const lay = f.g[0].length === 1 ? L.circleMarker(f.g[0][0], { className: cl, radius: 5, weight: 2 }) : f.f ? L.polygon(f.g, { className: cl, weight: 1.5 }) : L.polyline(f.g, { className: cl, weight: 3 });
      add(lay, t, sh, plan);
    }
    const volten = lfVolten(sh.id);
    if (!volten.length) continue;
    const w = lfWind(sh.lat, sh.lon, sh.alt), wahl = lfWahl(volten, w);
    for (const v of [...volten].sort((a, b) => (a === wahl.v) - (b === wahl.v))) {
      const akt = v === wahl.v, offen = !wahl.v;
      const t = `${v.d || 'Volte'}${akt ? ` gilt ${lfJetzt() ? 'jetzt' : `um ${W.hour} Uhr`} (Wind aus ${dirLabel(w.dir)})` : offen ? ': nach Wind wählen' : ` bei Wind aus ${dirLabel(v.h)}`}`;
      L.polyline(v.g, { className: 'lf-halo' + (akt ? '' : ' leise'), interactive: false }).addTo(M.lf);
      const lay = L.polyline(v.g, { className: akt ? 'lf-volte akt' : offen ? 'lf-volte' : 'lf-volte alt', weight: akt ? 3.5 : 2.5 });
      add(lay, t, sh, plan);
      if (akt && z >= 15) {
        const k = v.g[0].findIndex((p, j) => j > 2 && p[0] === v.g[0][0][0] && p[1] === v.g[0][0][1]), ring = k > 0 ? v.g[0].slice(0, k) : [v.g[0][0]];
        const c = [ring.reduce((s, p) => s + p[0], 0) / ring.length, ring.reduce((s, p) => s + p[1], 0) / ring.length];
        L.marker(c, { icon: L.divIcon({ className: '', iconSize: null, html: `<span class="lf-tag">${esc(v.d || 'Volte')}</span>` }), interactive: false, keyboard: false }).addTo(M.lf);
      }
    }
  }
}
/** Zeichnet die Stationen neu (nach Daten, Zoom oder Ebenen). Stationen ohne Platz rücken als kleine Scheibe nach. */
function drawStations() {
  if (!M.map || !S.plan) return;
  if (!M.st) M.st = L.layerGroup().addTo(M.map);
  if (!M.slfAttr && (S.plan.stations || []).some(x => x.src)) { M.map.attributionControl?.addAttribution('Wind oben: <a href="https://www.slf.ch/" target="_blank" rel="noopener">WSL-Institut SLF</a>'); M.slfAttr = true; }
  M.st.clearLayers();
  const i = $('#layerPanel input[value="stations"]');
  if (i && !i.checked) return;
  const z = M.map.getZoom(), list = (S.plan.stations || []).filter(st => num(st.wind) && num(st.lat));
  // Wichtig zuerst: frische, windige Stationen; Modellstationen vor reinen Kartenstationen
  list.sort((a, b) => stOld(a) - stOld(b) || !!a.map - !!b.map || (b.gust ?? b.wind) - (a.gust ?? a.wind));
  const placed = [], sites = S.plan.sites.map(s => M.map.project([s.lat, s.lon], z));
  for (const st of list) {
    const p = M.map.project([st.lat, st.lon], z);
    // volles Schild braucht etwa 80 x 26 Pixel rechts der Scheibe; sonst nur die Scheibe
    const full = z >= 10 && !placed.some(q => q.full && Math.abs(q.p.x - p.x) < 84 && Math.abs(q.p.y - p.y) < 28) && !sites.some(q => q.x - p.x > -14 && q.x - p.x < 74 && Math.abs(q.y - p.y) < 24);
    if (!full && placed.some(q => q.p.distanceTo(p) < 18)) continue;
    // eine kleine Scheibe unter einem Startplatz-Punkt verdeckt beide: weglassen (Antippen des Platzes zeigt den Wind)
    if (!full && sites.some(q => q.distanceTo(p) < 26)) continue;
    placed.push({ p, full });
    const title = `${st.name}${st.alt != null ? ` (${Math.round(st.alt)} m)` : ''}: ${Math.round(st.wind)} km/h aus ${dirLabel(st.dir)}${num(st.gust) ? `, Böen ${Math.round(st.gust)}` : ''}`;
    L.marker([st.lat, st.lon], { icon: stationIcon(st, !full), title, keyboard: true, zIndexOffset: full ? -500 : -900 })
      .on('click', () => (RT.active ? routeClick({ lat: st.lat, lng: st.lon }) : mapSheet('station', st.code))).addTo(M.st);
  }
}
function renderMap() {
  syncWindBar();
  if (!initMap()) return;
  regMap();
  updateWind();
  updateThermal();
  setTimeout(() => M.map.invalidateSize(), 50);
  if (!S.plan) { mapMsg('Wetterdaten werden geladen …'); return; }
  if ($('#mapMsg').textContent.startsWith('Wetterdaten werden')) mapMsg('');
  M.group.clearLayers();
  liveDraw();
  const showOv = k => { const i = $(`#layerPanel input[value="${k}"]`); return i ? i.checked : true; };
  drawSites();
  drawLandings();
  drawStations();
  plDraw();
  if (!M.heim) { M.heim = true; if (heim() !== 'be') regGo(heim()); }   // die Karte beginnt in der eigenen Region
}
/**
 * Startplätze auf der Karte. Liegen Punkte näher als 38 Pixel beieinander (z.B. fünf Starts am Amisbühl),
 * werden sie zu einem Punkt mit dem besten Score und der Anzahl zusammengefasst. Antippen zeigt alle in einer Liste.
 */
function drawSites() {
  M.sites.clearLayers();
  const z = M.map.getZoom(), list = S.plan.sites.map(s => ({ s, b: s.days[S.day]?.best, p: M.map.project([s.lat, s.lon], z) }))
    .sort((x, y) => (y.s.blocked ? -1 : y.b?.score ?? -1) - (x.s.blocked ? -1 : x.b?.score ?? -1));
  const groups = [];
  for (const it of list) {
    const g = groups.find(g => g.p.distanceTo(it.p) < 38);
    if (g) g.m.push(it); else groups.push({ p: it.p, m: [it] });
  }
  for (const g of groups) {
    const top = g.m[0], s = top.s, b = top.b, c = s.blocked ? 'none' : cls(b?.score);
    const n = g.m.length;
    // ohne Bewertung (z.B. am Abend) nur ein kleiner grauer Punkt statt einer Kugel mit «–»
    const icon = !b && !s.blocked
      ? L.divIcon({ className: '', iconSize: [14, 14], iconAnchor: [7, 7], html: '<div class="mk-e"></div>' })
      : L.divIcon({ className: '', iconSize: [34, 34], iconAnchor: [17, 17], html: `<div class="mk s-${c}${s.blocked ? ' blocked' : ''}">${!s.blocked ? `<i class="mk-ring" style="--f:${Math.max(4, Math.min(100, b.score))}" aria-hidden="true"></i>` : ''}${s.blocked ? '✕' : b.score}${n > 1 ? `<span class="mk-n">${n}</span>` : ''}</div>` });   // Messring von oben (Stil C): farbiger Bogen wächst mit dem Score
    const at = n > 1 ? M.map.unproject(g.p, z) : [s.lat, s.lon];
    const ich = !s.blocked && T.modes.has('thermal') && ICHM.d?.sites ? ichUse(ICHM.d.sites[s.id], s.alt) : null;
    if (ich) L.marker(at, { icon: L.divIcon({ className: '', iconSize: [64, 18], iconAnchor: [32, -19], html: `<div class="mk-ich${ich.capped ? ' cap' : ''}" title="Thermik bis ${Math.round(ich.top / 50) * 50} m${ich.capped ? ' (Wolkenbasis)' : ''}, MeteoSchweiz ICON-CH1">${ich.capped ? '<i aria-hidden="true"></i>' : '↑'}${Math.round(ich.top / 50) * 50}</div>` }), interactive: false, keyboard: false, zIndexOffset: -1000 }).addTo(M.sites);
    L.marker(at, { icon, title: n > 1 ? `${n} Startplätze, bester ${s.name}: ${b ? b.score : 'keine Bewertung'}` : `${s.name}: ${b ? b.score : 'keine Bewertung'}`, keyboard: true, zIndexOffset: b ? b.score : 0 })
      .on('click', () => (RT.active ? routeClick({ lat: s.lat, lng: s.lon }, s.alt) : n > 1 ? mapSheet('group', g.m.map(x => x.s.id)) : mapSheet('site', s.id))).addTo(M.sites);
  }
}
/* ---- Windkarte: Partikel strömen mit dem Prognosewind (eigene Canvas-Ebene, ohne Zusatzbibliothek) */
const WIND_COLORS = [[10, '#2a7fd4'], [20, '#2fa84f'], [30, '#d9b300'], [40, '#ef8a1f'], [Infinity, '#d93a32']];
const windColor = kmh => WIND_COLORS.find(c => kmh < c[0])[1];
const WIND_WIDTH = { '#2a7fd4': 1.5, '#2fa84f': 1.8, '#d9b300': 2.1, '#ef8a1f': 2.4, '#d93a32': 2.7 };   // stärkerer Wind, kräftigere Spur
const W = { level: 'off', hour: 12, data: null, cache: new Map(), layer: null, req: 0, now: false, meas: null };
/* «Wind jetzt» (12.17): die Karte der laufenden Stunde, vom Server an die Messwerte der Stationen angepasst (lib/windnow.js).
   Gilt nur für heute und nicht im Tagesfilm; alle fünf Minuten neu. */
const nowMode = () => W.now && S.day === 0 && isToday() && !FILM.playing;
const nowKey = () => 'now|' + Math.floor(Date.now() / 300000);
const mapIso = () => (nowMode() ? 'now' : windTimeIso());

/** Bodenwind dem Gelände entlang: an Hängen steiler als 8° strömt die Luft dem Hang entlang statt durch den Berg (Schätzung). */
function terrainFlow(w, g, lat, lon) {
  if (!w || !g) return w;
  const x = Math.round((lon - g.lo0) / g.dlo), y = Math.round((lat - g.la0) / g.dla);
  if (x < 0 || y < 0 || x >= g.nx || y >= g.ny) return w;
  const k = y * g.nx + x, slope = g.slope[k];
  if (slope <= 8) return w;
  const a = g.aspect[k] * 360 / 256 * D2R, ax = Math.sin(a), ay = Math.cos(a), sp = Math.hypot(w[0], w[1]);
  if (sp < 0.5) return w;
  const f = Math.min(0.8, (slope - 8) / 22), c = (w[0] * ax + w[1] * ay) * f;
  let u = w[0] - c * ax, v = w[1] - c * ay;
  const n = Math.hypot(u, v);
  if (n < 0.2 * sp) return [u, v];
  const keep = sp * (1 - 0.25 * f) / n;                        // Betrag bleibt fast erhalten, am Hang etwas gebremst
  return [u * keep, v * keep];
}
function windSample(d, lat, lon) {
  if (d.fine) { const f = fineAt(d.fine, lat, lon); if (f) return f; }   // ICON-CH1, rund 1 km
  const g = d.grid, fx = (lon - g.lo0) / g.dlo, fy = (lat - g.la0) / g.dla;
  if (fx < 0 || fy < 0 || fx > g.nx - 1 || fy > g.ny - 1) return null;
  const x0 = Math.min(Math.floor(fx), g.nx - 2), y0 = Math.min(Math.floor(fy), g.ny - 2), tx = fx - x0, ty = fy - y0;
  const i = y0 * g.nx + x0, j = i + g.nx;
  const at = (arr) => {
    const a = arr[i], b = arr[i + 1], c = arr[j], e = arr[j + 1];
    if (a == null || b == null || c == null || e == null) return null;
    return (a * (1 - tx) + b * tx) * (1 - ty) + (c * (1 - tx) + e * tx) * ty;
  };
  const u = at(d.u), v = at(d.v);
  return u == null || v == null ? null : [u, v];
}

const WindLayer = typeof L === 'undefined' ? null : L.Layer.extend({
  onAdd(map) {
    this._map = map;
    if (!map.getPane('wind')) { const p = map.createPane('wind'); p.style.zIndex = 450; p.classList.add('leaflet-wind-pane'); }
    this._c = L.DomUtil.create('canvas', '', map.getPane('wind'));
    this._ctx = this._c.getContext('2d');
    this._still = matchMedia('(prefers-reduced-motion: reduce)').matches;
    map.on('movestart zoomstart', this._moveStart, this);
    map.on('moveend zoomend resize', this._moveEnd, this);
    this._reset();
  },
  _moveStart() { this._moving = true; this._stop(); },
  _moveEnd() { this._moving = false; this._reset(); },
  onRemove(map) {
    this._stop();
    map.off('movestart zoomstart', this._moveStart, this);
    map.off('moveend zoomend resize', this._moveEnd, this);
    this._c.remove();
  },
  setData(d) { this._d = d; this._reset(); },
  /** Neues Windfeld, ohne die Teilchen neu zu streuen (Tagesfilm: das Feld ändert sich laufend). */
  setField(d) {
    const had = this._d; this._d = d;
    if (this._moving) return;                                   // nach dem Verschieben baut sich die Ebene selbst neu auf
    if (!had || (!this._raf && !this._still)) return this._reset();
    if (this._sim) { const t = performance.now(); if (t - (this._fieldAt || 0) > 180) { this._fieldAt = t; this._sim.setField(this._sample); } return; }
    if (this._still && performance.now() - (this._stillAt || 0) > 400) { this._stillAt = performance.now(); this._ctx.clearRect(0, 0, this._w, this._h); this._drawArrows(); }
  },
  /** Geländeraster für den Bodenwind: an steilen Hängen strömt die Luft dem Hang entlang statt durch den Berg. */
  setTerrain(g) { this._g = g || null; },
  _flow(lat, lon) { return terrainFlow(windSample(this._d, lat, lon), this._g, lat, lon); },
  _stop() { cancelAnimationFrame(this._raf); this._raf = 0; if (this._ctx) this._ctx.clearRect(0, 0, this._c.width, this._c.height); },
  _reset() {
    this._stop();
    const map = this._map, size = map.getSize(), dpr = Math.min(2, window.devicePixelRatio || 1);
    L.DomUtil.setPosition(this._c, map.containerPointToLayerPoint([0, 0]));
    this._c.width = size.x * dpr; this._c.height = size.y * dpr;
    this._c.style.width = size.x + 'px'; this._c.style.height = size.y + 'px';
    this._ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this._w = size.x; this._h = size.y;
    // Bildschirm -> Geo linear (bei dieser Kartengrösse genau genug)
    const nw = map.containerPointToLatLng([0, 0]), se = map.containerPointToLatLng([size.x, size.y]);
    this._geo = (x, y) => [nw.lat + (se.lat - nw.lat) * y / size.y, nw.lng + (se.lng - nw.lng) * x / size.x];
    this._sim = null; this._c.classList.remove('wind-glow');
    if (!this._d) return;
    if (this._still) return this._drawArrows();
    if (window.AFCMotion) return this._motion(size, nw, se);
    const n = Math.round(Math.min(2200, size.x * size.y / 260));
    this._p = Array.from({ length: n }, () => this._spawn({}));
    this._last = 0;
    this._raf = requestAnimationFrame(t => this._frame(t));
  },
  /* Motion wie im Prototyp: einzelne leuchtende Punkte, die mit dem Wind fliessen und einen weichen Schweif hinter sich
     herziehen (das Bild klingt Bild für Bild aus), dazu ein Schein (Bloom). Über Graten schneller, hinter Graten (Lee)
     verwirbelt und magenta. Die Karte darunter wird leicht abgedunkelt, damit die Punkte leuchten, bleibt aber erkennbar.
     Eine kleine Szene über dem sichtbaren Ausschnitt: Meter um die Mitte, Höhe aus dem Geländeraster. */
  _motion(size, nw, se) {
    const cLat = (nw.lat + se.lat) / 2, cLon = (nw.lng + se.lng) / 2, mLat = 111320, mLon = 111320 * Math.cos(cLat * D2R);
    const hw = (se.lng - nw.lng) / 2 * mLon, hh = (nw.lat - se.lat) / 2 * mLat, g = T.grid;
    if (!g && !this._gridAsked) { this._gridAsked = true; thermalGrid().then(() => this._map && this._reset()).catch(() => {}); }
    const toGeo = (x, z) => [cLat - z / mLat, cLon + x / mLon];
    const flat = W.level === '700' || W.reg === 'ch' || !g;                         // auf 3000 m strömt die Luft frei über die Berge
    const hAt = (x, z) => { if (flat) return 0; const [la, lo] = toGeo(x, z), i = Math.round((lo - g.lo0) / g.dlo), j = Math.round((la - g.la0) / g.dla); return i < 0 || j < 0 || i >= g.nx || j >= g.ny ? 0 : g.elev[j * g.nx + i] || 0; };
    const sc = { R: Math.max(hw, hh) * 1.02, ex: 1, toGeo, _meshH: hAt };
    this._sample = (lat, lon) => { const w = windSample(this._d, lat, lon); if (!w) return null; return { g: this._g ? terrainFlow(w, this._g, lat, lon) || w : w, a: w }; };
    const n = Math.round(Math.min(innerWidth < 700 ? 2600 : 4200, size.x * size.y / 115));
    this._sim = AFCMotion.wind(sc, this._sample, { n, calm: calmOn(), glow: true, box: [hw, hh], speed: Math.min(6, Math.max(0.35, sc.R / 4200)) });
    this._kx = size.x / (2 * hw); this._kz = size.y / (2 * hh);
    const dpr = Math.min(2, window.devicePixelRatio || 1), mk = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };
    this._tr = mk(this._c.width, this._c.height); this._trx = this._tr.getContext('2d'); this._trx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this._bl = mk(Math.max(2, this._c.width >> 2), Math.max(2, this._c.height >> 2)); this._blx = this._bl.getContext('2d');
    this._c.classList.add('wind-glow'); this._c.classList.toggle('dark', MO.dark);
    this._last = 0;
    this._raf = requestAnimationFrame(t => this._mframe(t));
  },
  _mframe(t) {
    this._raf = requestAnimationFrame(tt => this._mframe(tt));
    if (document.hidden) { this._last = 0; return; }
    const dt = this._last ? Math.min(0.05, (t - this._last) / 1000) : 0.016; this._last = t;
    const tx = this._trx, w2 = this._w / 2, h2 = this._h / 2, kx = this._kx, kz = this._kz, B = new Map(), calm = calmOn();
    this._sim.calm = calm;
    this._sim.step(dt, (i, h, tl, r, g, b, a, wd) => {
      // nach Farbe und Helligkeit bündeln: wenige Zeichenaufrufe pro Bild, auch auf dem Handy flüssig
      const qa = Math.min(3, (a * 6) | 0), key = ((r * 7 + 0.5) | 0) * 64 + ((g * 7 + 0.5) | 0) * 8 + ((b * 7 + 0.5) | 0) + qa * 512;
      let q = B.get(key); if (!q) B.set(key, q = { c: `rgba(${(r * 255) | 0},${(g * 255) | 0},${(b * 255) | 0},${(0.3 + qa * 0.19).toFixed(2)})`, s: [] });
      const hx = w2 + h[0] * kx, hy = h2 + h[2] * kz;
      q.s.push(hx - (h[0] - tl[0]) * kx * 0.18, hy - (h[2] - tl[2]) * kz * 0.18, hx, hy);
    });
    // Schweif: das alte Bild klingt aus (im Ruhig-Modus schneller, also kürzer)
    tx.globalCompositeOperation = 'destination-out'; tx.fillStyle = `rgba(0,0,0,${calm ? 0.32 : 0.16})`; tx.fillRect(0, 0, this._w, this._h);
    tx.globalCompositeOperation = 'lighter'; tx.lineCap = 'round'; tx.lineWidth = calm ? 1.7 : 2.1;
    for (const q of B.values()) {
      tx.strokeStyle = q.c; tx.beginPath();
      for (let k = 0; k < q.s.length; k += 4) { tx.moveTo(q.s[k], q.s[k + 1]); tx.lineTo(q.s[k + 2], q.s[k + 3]); }
      tx.stroke();
    }
    // sichtbares Bild: Spuren, dazu ein weicher Schein aus dem verkleinerten Bild (Bloom)
    const ctx = this._ctx, W = this._c.width, H = this._c.height;
    ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, W, H);
    ctx.drawImage(this._tr, 0, 0);
    if (!calm) {
      const bx = this._blx, bw = this._bl.width, bh = this._bl.height;
      bx.clearRect(0, 0, bw, bh); bx.drawImage(this._tr, 0, 0, bw, bh);
      ctx.globalCompositeOperation = 'lighter'; ctx.globalAlpha = 0.75; ctx.drawImage(this._bl, 0, 0, W, H);
      ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
    }
  },
  _spawn(p) { p.x = Math.random() * this._w; p.y = Math.random() * this._h; p.age = Math.floor(Math.random() * 80); return p; },
  _frame(t) {
    this._raf = requestAnimationFrame(tt => this._frame(tt));
    if (t - this._last < 33 || document.hidden) return;   // ca. 30 Bilder pro Sekunde
    this._last = t;
    const ctx = this._ctx;
    ctx.globalCompositeOperation = 'destination-in';
    ctx.fillStyle = 'rgba(0,0,0,0.945)';                       // lange, weich auslaufende Spuren
    ctx.fillRect(0, 0, this._w, this._h);
    ctx.globalCompositeOperation = 'source-over';
    ctx.lineCap = 'round';
    const groups = new Map();
    for (const p of this._p) {
      const [lat, lon] = this._geo(p.x, p.y);
      const w = this._flow(lat, lon);
      if (!w || p.age++ > 110) { this._spawn(p); p.age = 0; continue; }
      const sp = Math.hypot(w[0], w[1]);
      if (sp < 1.5) { if (p.age > 30) { this._spawn(p); p.age = 0; } continue; }   // Windstille: keine stehenden Punkte
      const k = 0.3 / sp + 0.052;                             // km/h -> Pixel je Bild, unabhängig vom Zoom; schwacher Wind bleibt als Spur sichtbar
      const nx = p.x + w[0] * k, ny = p.y - w[1] * k;
      const col = windColor(sp);
      if (!groups.has(col)) groups.set(col, []);
      groups.get(col).push(p.x, p.y, nx, ny);
      p.x = nx; p.y = ny;
      if (nx < 0 || ny < 0 || nx > this._w || ny > this._h) this._spawn(p);
    }
    // zuerst ein heller Saum, damit die Spuren auf Wald, Fels und Schnee gleich gut lesbar sind, dann die Farbe
    ctx.strokeStyle = 'rgba(255,255,255,0.4)'; ctx.lineWidth = 3; ctx.beginPath();
    for (const seg of groups.values()) for (let i = 0; i < seg.length; i += 4) { ctx.moveTo(seg[i], seg[i + 1]); ctx.lineTo(seg[i + 2], seg[i + 3]); }
    ctx.stroke();
    for (const [col, seg] of groups) {
      ctx.strokeStyle = col; ctx.lineWidth = WIND_WIDTH[col] || 1.8; ctx.beginPath();
      for (let i = 0; i < seg.length; i += 4) { ctx.moveTo(seg[i], seg[i + 1]); ctx.lineTo(seg[i + 2], seg[i + 3]); }
      ctx.stroke();
    }
  },
  _drawArrows() {
    // Ruhige Darstellung bei «Bewegung reduzieren»: Pfeile im Raster
    const ctx = this._ctx, step = 46;
    ctx.lineWidth = 2;
    for (let y = step / 2; y < this._h; y += step) for (let x = step / 2; x < this._w; x += step) {
      const [lat, lon] = this._geo(x, y), w = this._flow(lat, lon);
      if (!w) continue;
      const sp = Math.hypot(w[0], w[1]); if (sp < 1) continue;
      const len = Math.min(20, 6 + sp / 2), dx = w[0] / sp * len, dy = -w[1] / sp * len;
      ctx.strokeStyle = windColor(sp); ctx.beginPath();
      ctx.moveTo(x - dx / 2, y - dy / 2); ctx.lineTo(x + dx / 2, y + dy / 2);
      const a = Math.atan2(dy, dx);
      ctx.lineTo(x + dx / 2 - 6 * Math.cos(a - 0.5), y + dy / 2 - 6 * Math.sin(a - 0.5));
      ctx.moveTo(x + dx / 2, y + dy / 2);
      ctx.lineTo(x + dx / 2 - 6 * Math.cos(a + 0.5), y + dy / 2 - 6 * Math.sin(a + 0.5));
      ctx.stroke();
    }
  }
});

function windTimeIso() {
  const date = S.plan?.dates?.[S.day];
  if (!date) return new Date().toISOString();
  return new Date(`${date}T${String(W.hour).padStart(2, '0')}:00:00`).toISOString();
}
function syncWindBar() {
  $$('#v-map .wseg[data-act="wind"]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.lvl === W.level)));
  $$('#v-map .tseg').forEach(b => b.setAttribute('aria-pressed', String(T.modes.has(b.dataset.mode))));
  { const cur = mapViewNow(); $$('#windBar [data-act="view"]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.v === cur))); }
  const on = W.level !== 'off';
  $('#windBar .wind-legend').hidden = !on;
  $('#windBar .wind-legend .fine').hidden = W.level !== '10m';
  $('#windBar .thermal-legend.sun-legend').hidden = !T.modes.has('sun');
  $('#windBar .thermal-legend.th-legend').hidden = !T.modes.has('thermal'); $('#windBar .soar-legend').hidden = !T.modes.has('soar'); $('#windBar .lee-legend').hidden = !T.modes.has('lee');
  const nw = nowMode();
  if (nw && nowHourToday() != null) W.hour = Math.min(20, Math.max(6, nowHourToday()));
  if (!FILM.playing && !mapBetween()) { $('#windHour').step = 'any'; $('#windHour').value = W.hour; $('#windHourT').textContent = nw ? 'Jetzt' : `${W.hour} Uhr`; sunArc(T.data?.sunPos); }
  const nb = $('#windNowBtn'); nb.setAttribute('aria-pressed', String(nw)); nb.hidden = !(S.day === 0 && isToday());
  $('#windHour').disabled = nw;
  const nt = $('#windNowT'), ms = nw ? W.meas || T.data?.measured : null;
  nt.hidden = !nw; if (nw) nt.textContent = ms ? `Gemessen an ${ms.stations.length} Stationen, Stand ${whenTxt(ms.at)}. Zwischen den Stationen geschätzt.` : 'Messwerte werden geladen …';
  const fb = $('#filmBtn');
  fb.setAttribute('aria-pressed', String(FILM.playing)); fb.classList.toggle('busy', FILM.busy);
  fb.setAttribute('aria-label', FILM.playing ? 'Tagesfilm anhalten' : 'Tagesfilm abspielen: Wind, Sonne und Thermik von 6 bis 20 Uhr');
  fb.title = FILM.playing ? 'Anhalten' : 'Tagesfilm abspielen';
  // Zusammengeklappt: nur Zusammenfassung und Uhrzeit, damit die Karte auf dem Handy frei bleibt
  $('#windBar').classList.toggle('multi', T.modes.size > 1);
  if (!RUHIG()) {
    const folded = store.get('barFold', innerWidth < 600);
    $('#windBar').classList.toggle('folded', folded);
    $('#windBar .bar-fold').setAttribute('aria-expanded', String(!folded));
  }
  $('#windBar').classList.toggle('any', W.level !== 'off' || T.modes.size > 0 || FILM.playing);
  const parts = [W.level === 'off' ? null : (nw ? 'Wind jetzt ' : 'Wind ') + ({ '10m': 'Boden', 800: '2000 m', 700: '3000 m' })[W.level], T_MODES.filter(m => T.modes.has(m)).map(m => T_NAMES[m]).join(', ')].filter(Boolean);
  if (parts.length && T.modes.size && windReg() === 'ch') parts[parts.length - 1] += ` nur ${regName()}`;       // Wind der ganzen Schweiz, Wärmekarten je Region
  else if (parts.length && T.modes.size && REG.id !== 'be') parts.push(regName());
  $('#barSum').textContent = parts.length ? parts.join(' · ') : 'Wind und Aufwind: aus';
  const lb = $('.map-tools [data-act="layers"]'); if (lb) lb.classList.toggle('on', parts.length > 0);
}
async function updateWind() {
  W.ft = null;
  syncWindBar();
  if (!M.map || !WindLayer) return;
  if (W.level === 'off') { if (W.layer) { M.map.removeLayer(W.layer); W.layer = null; } return; }
  if (FILM.playing) { W.reg = REG.id; if (!W.layer) W.layer = new WindLayer().addTo(M.map); windTerrain(); return filmDraw(); }
  const now = nowMode(), rg = windReg(), key = rg + '|' + (now ? `${W.level}|${nowKey()}` : `${W.level}|${windTimeIso()}`), req = ++W.req;
  let d = W.cache.get(key);
  if (!d) {
    try {
      const r = await fetch((now ? `/api/wind?level=${W.level}&now=1` : `/api/wind?level=${W.level}&t=${encodeURIComponent(windTimeIso())}`) + regQ(rg));
      if (r.status === 202) { mapMsg('Windkarte wird noch geladen, bitte in einer Minute nochmals versuchen.'); setTimeout(() => mapMsg(''), 6000); return; }
      if (!r.ok) throw new Error(r.status === 404 ? 'keine Daten für diese Zeit' : 'Fehler ' + r.status);
      d = await r.json();
      W.cache.set(key, d);
      if (W.cache.size > 60) W.cache.delete(W.cache.keys().next().value);
    } catch (err) { if (req === W.req) { mapMsg('Windkarte: ' + errTxt(err)); setTimeout(() => mapMsg(''), 6000); } return; }
  }
  if (req !== W.req || W.level === 'off') return;
  W.reg = rg;
  if (!W.layer) W.layer = new WindLayer().addTo(M.map);
  windTerrain();
  W.layer.setData(d);
  W.meas = now ? d.measured || null : null;
  syncWindBar();
  const stamp = W.meas?.at || null;
  if (stamp !== W.measAt) { W.measAt = stamp; drawStationsNow(); }   // Ringe an den Stationen nur neu zeichnen, wenn sich der Stand ändert
}
/** Am Boden folgt die Strömung dem Gelände; in der Höhe strömt sie frei darüber. */
function windTerrain() {
  if (!W.layer) return;
  if (W.level !== '10m' || W.reg === 'ch') return W.layer.setTerrain(null);
  if (T.grid) return W.layer.setTerrain(T.grid);
  thermalGrid().then(g => { if (W.layer && W.level === '10m') W.layer.setTerrain(g); }).catch(() => {});
}

/* ---- Regionen der Schweiz (13.2, Server: lib/regionen.js): Gelände, Wetterkarten und 3D gelten immer für ein Fenster von der
   Grösse des Berner Oberlands. Welches, entscheidet die Mitte der Karte oder der geöffnete Ort. So lädt das Handy nie die
   ganze Schweiz. Ohne Angabe liefert der Server das Berner Oberland. */
const REG = { id: 'be' };
const regList = () => S.plan?.regionen || [];
const regName = (id = REG.id) => regList().find(r => r.id === id)?.name || 'Berner Oberland';
const regQ = (id = REG.id, first = false) => (id === 'be' ? '' : `${first ? '?' : '&'}r=${id}`);
/** Wie weit innen ein Ort im Fenster liegt: 1 = Mitte, 0 = Rand, negativ = ausserhalb (gleich wie lage() im Server). */
function regIn(r, lat, lon) { const h = (r.ny - 1) * r.dla / 2, b = (r.nx - 1) * r.dlo / 2; return Math.min(1 - Math.abs(lat - r.la0 - h) / h, 1 - Math.abs(lon - r.lo0 - b) / b); }
/** Region eines Orts; im Kern des Berner Oberlands immer 'be', sonst das Fenster, in dem er am weitesten innen liegt. null ausserhalb der Schweiz. */
function regFor(lat, lon) {
  if (lat >= 46.38 && lat <= 46.84 && lon >= 7.18 && lon <= 8.34) return 'be';
  let best = null, v = 0;
  for (const r of regList()) { const w = regIn(r, lat, lon); if (w > v) { best = r.id; v = w; } }
  return best;
}
/** Region wechseln: Bilder der alten weg, was eingeschaltet ist, kommt für die neue. */
function regSet(id) {
  if (!id || id === REG.id) return;
  if (FILM.playing || FILM.busy) filmStop();
  REG.id = id; T.req++; T.data = null; SAT.req = (SAT.req || 0) + 1;
  FILM.frames = null; FILM.date = null; FILM.req++; RT.fields.clear(); ICHM.k = ''; W.ft = null;
  if (!M.map) return;
  for (const m of Object.keys(T.layers)) { M.map.removeLayer(T.layers[m]); delete T.layers[m]; }
  if (SAT.layer) { satFilmMap(false); M.map.removeLayer(SAT.layer); SAT.layer = null; }
  if (!onMap()) return;
  updateWind(); updateThermal(); liveLoad();
  if (store.get('ov', {}).sat) setSat(true);
}
/** Region des geöffneten Orts (3D, Flugspur, Startplatz). */
const regTo = (lat, lon) => { if (num(lat) && num(lon)) regSet(regFor(lat, lon) || REG.id); };
/** Region der Kartenmitte. Am Rand bleibt die bisherige, bis die Mitte deutlich drüben liegt (kein Hin und Her). */
function regMap() {
  if (!M.map || !onMap() || ['#v3dDlg', '#pvDlg', '#siteDlg'].some(q => $(q)?.open)) return;
  const c = M.map.getCenter(), cur = regList().find(r => r.id === REG.id), to = regFor(c.lat, c.lng);
  if (to && to !== REG.id && !(cur && to !== 'be' && regIn(cur, c.lat, c.lng) > 0.3)) return regSet(to);
  if (W.layer && W.reg !== windReg()) updateWind();
}
/** Weit herausgezoomt zeigt die Windkarte die ganze Schweiz grob (9 km), sonst die Region fein (1 km). */
const windReg = () => (M.map && M.map.getZoom() < 9.5 && regList().length ? 'ch' : REG.id);

/* ---- Thermik-Wärmekarte: Schätzung aus Sonne auf dem Hang, Thermikhöhe, Geländeform und Wolken.
   Soaring-Ansicht: wo der Wind frontal auf einen steilen Hang trifft (Hangaufwind, auch ohne Thermik).
   Das Geländeraster (ca. 250 m) kommt einmal vom Server, die Wetterwerte je Stunde aus /api/thermal. */
const T_MODES = ['sun', 'thermal', 'soar', 'lee'], T_NAMES = { sun: 'Sonne', thermal: 'Thermik', soar: 'Soaring', lee: 'Lee' };
const T = { modes: new Set(), layers: {}, grids: {}, gridReqs: {}, get grid() { return this.grids[REG.id] || null; }, cache: new Map(), layer: null, data: null, req: 0 };
const D2R = Math.PI / 180;

async function thermalGrid(id = REG.id) {
  if (T.grids[id]) return T.grids[id];
  T.gridReqs[id] ??= (async () => {
    // ohne Empfang: das Raster, das AFC Go vor dem Flug gespeichert hat (go-offline.js)
    const url = '/terrain-grid.bin' + regQ(id, true);
    const r = await fetch(url).catch(async e => { const hit = await caches.open('afc-go-daten').then(c => c.match(url)).catch(() => null); if (hit) return hit; throw e; });
    if (!r.ok) throw new Error('Geländeraster fehlt (' + r.status + ')');
    const buf = await r.arrayBuffer(), dv = new DataView(buf), hl = dv.getUint32(0, true);
    const g = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, hl)));
    const o = 4 + hl + ((4 + hl) % 2), N = g.ny * g.nx;
    const copy = (Ctor, off, n) => new Ctor(buf.slice(off, off + n * Ctor.BYTES_PER_ELEMENT));
    // Optional: Thermik aus Flügen (kk7), auf diesem Mac mit tools/calibrate-kk7.js erzeugt
    let kk7 = null;
    try {
      const rk = id === 'be' ? await fetch('/kk7-grid.bin') : null;
      if (rk?.ok) {
        const kb = await rk.arrayBuffer(), kl = new DataView(kb).getUint32(0, true), km = JSON.parse(new TextDecoder().decode(new Uint8Array(kb, 4, kl)));
        if (km.nx === g.nx && km.ny === g.ny) kk7 = new Uint8Array(kb, 4 + kl, N);
      }
    } catch {}
    // Bodenbedeckung (BFS Arealstatistik, tools/landcover.js): Thermikfaktor je Zelle × 100, 0 = keine Daten
    let land = null;
    try {
      const rl = await fetch('/landcover-grid.bin' + regQ(id, true));
      if (rl.ok) { const lb = await rl.arrayBuffer(), ll = new DataView(lb).getUint32(0, true), lm = JSON.parse(new TextDecoder().decode(new Uint8Array(lb, 4, ll))); if (lm.nx === g.nx && lm.ny === g.ny) land = new Uint8Array(lb, 4 + ll, N); }
    } catch {}
    // Bodenfaktor im Verhältnis zum Mittel seiner Umgebung (rund 1 km wie ICON-CH1): ICON kennt den Boden grob schon,
    // die feine Verteilung darin kommt aus der Arealstatistik
    let landRel = null;
    if (land) {
      landRel = new Float32Array(N); const R = 2;
      for (let y = 0; y < g.ny; y++) for (let x = 0; x < g.nx; x++) {
        let sm = 0, n = 0;
        for (let yy = Math.max(0, y - R); yy <= Math.min(g.ny - 1, y + R); yy++) for (let xx = Math.max(0, x - R); xx <= Math.min(g.nx - 1, x + R); xx++) { const v = land[yy * g.nx + xx]; if (v) { sm += v; n++; } }
        const v = land[y * g.nx + x]; landRel[y * g.nx + x] = v && n ? v / (sm / n) : 1;
      }
    }
    // höchstens drei Regionen im Speicher
    const alt = Object.keys(T.grids).filter(k => k !== REG.id); if (alt.length > 2) { delete T.grids[alt[0]]; delete T.gridReqs[alt[0]]; }
    return (T.grids[id] = { ...g, region: id, kk7, land, landRel, elev: copy(Uint16Array, o, N), slope: new Uint8Array(buf, o + 2 * N, N), aspect: new Uint8Array(buf, o + 3 * N, N), form: new Int8Array(buf, o + 4 * N, N) });
  })().catch(e => { delete T.gridReqs[id]; throw e; });
  return T.gridReqs[id];
}

/** Schneekarte aus ICON-CH1 (MeteoSchweiz) auf dem Geländeraster: 0-100 % je Zelle, 255 = keine Daten. Alle 30 Minuten neu gefragt. */
const SNOW = { r: {}, get data() { return this.r[REG.id]?.data || null; } };
async function snowGrid(id = REG.id) {
  const N = SNOW.r[id] ??= { at: 0, data: null, t: null, req: null };
  if (N.data && Date.now() - N.at < 30 * 60000) return N.data;
  N.req ??= (async () => {
    try {
      const r = await fetch('/api/schnee' + regQ(id, true));
      if (r.status === 200) { const g = await thermalGrid(id), b = new Uint8Array(await r.arrayBuffer()); if (b.length === g.nx * g.ny) { N.data = b; N.t = r.headers.get('X-AFC-Time'); } }
    } catch {}
    N.at = Date.now(); N.req = null;
    return N.data;
  })();
  return N.req;
}
/** Wetterwert am Ort (bilinear, fehlende Rasterpunkte werden übersprungen). */
function fieldAt(d, arr, lat, lon) {
  const g = d.grid, fx = Math.min(Math.max((lon - g.lo0) / g.dlo, 0), g.nx - 1), fy = Math.min(Math.max((lat - g.la0) / g.dla, 0), g.ny - 1);
  const x0 = Math.min(Math.floor(fx), g.nx - 2), y0 = Math.min(Math.floor(fy), g.ny - 2), tx = fx - x0, ty = fy - y0;
  // ohne Zwischenlisten: diese Funktion läuft für den Tagesfilm millionenfach
  const i = y0 * g.nx + x0, j = i + g.nx, a = arr[i], b = arr[i + 1], c = arr[j], e = arr[j + 1];
  let s = 0, w = 0, k;
  if (a != null) { k = (1 - tx) * (1 - ty); s += a * k; w += k; }
  if (b != null) { k = tx * (1 - ty); s += b * k; w += k; }
  if (c != null) { k = (1 - tx) * ty; s += c * k; w += k; }
  if (e != null) { k = tx * ty; s += e * k; w += k; }
  return w > 0 ? s / w : null;
}

/** Sonnenenergie auf dem Hang im Verhältnis zur Ebene (direkter Anteil nach Einfallswinkel, diffuser Anteil gleichmässig). */
function slopeSun(sw, pos, slopeDeg, aspectDeg) {
  if (!(sw > 0) || !(pos.elev > 0)) return 0;
  const s = slopeDeg * D2R, e = pos.elev * D2R;
  const cosi = Math.cos(s) * Math.sin(e) + Math.sin(s) * Math.cos(e) * Math.cos((pos.az - aspectDeg) * D2R);
  return sw * (0.28 + 0.72 * Math.min(3, Math.max(0, cosi) / Math.max(Math.sin(e), 0.15)));
}

/** Thermikwert 0–1 einer Rasterzelle mit Begründung. */
function thermalCell(d, g, k, lat, lon) {
  const elev = g.elev[k], slope = g.slope[k], aspect = g.aspect[k] * 360 / 256, form = g.form[k] * 2;
  const top = fieldAt(d, d.top, lat, lon), wstar = fieldAt(d, d.wstar, lat, lon) ?? 0;
  const low = fieldAt(d, d.low, lat, lon) ?? 0, rain = fieldAt(d, d.rain, lat, lon) ?? 0;
  // Der Boden braucht Zeit zum Aufheizen: diese und die vorherige Stunde zählen
  const swNow = fieldAt(d, d.sun, lat, lon), swBefore = fieldAt(d, d.sunBefore, lat, lon);
  const heatNow = slopeSun(swNow, d.sunPos, slope, aspect);
  const heatBefore = slopeSun(swBefore, d.sunPrev, slope, aspect);
  // Wärmestrom aus ICON-CH1 (1 km): wie viel Wärme der Boden wirklich an die Luft gibt, mit Wolken, Schnee, Boden und
  // Feuchte. Hangneigung und Ausrichtung verteilen ihn fein (Sonne auf dem Hang im Verhältnis zur Ebene).
  const shf = d.fine?.shf ? fieldAt({ grid: d.fine.grid }, d.fine.shf, lat, lon) : null;
  const flat = slopeSun(swNow, d.sunPos, 0, 0) * 0.6 + slopeSun(swBefore, d.sunPrev, 0, 0) * 0.4;
  const gain = flat > 20 ? Math.min(2.2, (0.6 * heatNow + 0.4 * heatBefore) / flat) : 1;
  const heat = shf != null ? Math.min(1.2, Math.max(0, shf) * gain / SHF_REF) : Math.min(1.2, (0.6 * heatNow + 0.4 * heatBefore) / 750);
  const reach = top == null ? 0 : top - elev;
  const fReach = Math.min(1, Math.max(0, (reach - 100) / 900));
  // Gewichtung abgeglichen mit kk7 (rund 3,8 Mio. Flüge, tools/calibrate-kk7.js, 30.10.2026):
  // Geländeform und Steilheit zählen weniger als angenommen, auch flaches Gelände liefert Thermik
  const fForm = Math.min(1.3, Math.max(0.25, 0.62 + form / 230));      // Kreten und Kuppen lösen etwas besser aus
  const fSlope = slope < 2 ? 0.6 : 0.84 + 0.16 * Math.min(1, slope / 40);
  // Wo Piloten tatsächlich Thermik gefunden haben (kk7), falls auf diesem Mac abgeglichen; sonst neutral
  const flights = g.kk7 ? g.kk7[k] / 255 : null;
  const fFlights = flights == null ? 1 : 0.4 + 0.9 * flights;
  const fStrength = Math.min(1.2, Math.max(0.2, wstar / 2));
  // Wolkenschatten, Schnee und Boden stecken im ICON-Wärmestrom schon drin: dann nur Regen und die feine Bodenverteilung
  const fRain = rain >= 0.3 ? 0 : rain >= 0.1 ? 0.5 : 1;
  const fCloud = shf != null ? fRain : (1 - 0.7 * Math.min(100, low) / 100) * fRain;
  // Boden (BFS Arealstatistik): Fels und Geröll heizen schneller, Wald träger, Wasser und Gletscher kaum
  const land = g.land && g.land[k] ? g.land[k] / 100 : null, fLand = shf != null ? Math.min(1.6, Math.max(0.2, g.landRel?.[k] ?? 1)) : land ?? 1;
  // Schnee (ICON-CH1): weisser Boden wirft die Sonne zurück und heizt kaum
  const sd = SNOW.r[g.region]?.data, sn = sd && sd.length === g.elev.length && sd[k] <= 100 ? sd[k] : null, fSnow = sn == null || shf != null ? 1 : 1 - 0.85 * sn / 100;
  let v = heat * fReach * fForm * fSlope * fStrength * fCloud * fFlights * fLand * fSnow;
  // Lee: hinter Kreten zerreisst oder unterdrückt absinkende Luft die Thermik (nur rechnen, wo es überhaupt Thermik gibt)
  let lee = 0;
  if (v > 0.05) { lee = leeCell(d, g, k, lat, lon).v || 0; v *= 1 - 0.6 * lee; }
  v = Math.min(1, v ** 1.4);   // nur die besten Stellen leuchten
  return { v, elev, slope, aspect, form, top, reach, wstar, low, rain, flights, land, snow: sn, lee, heat: Math.round(0.6 * heatNow + 0.4 * heatBefore), shf: shf == null ? null : Math.round(Math.max(0, shf) * gain) };
}
const SHF_REF = 250;   // W/m² Wärmestrom, der einem kräftigen Thermiktag in der Ebene entspricht (Wert 1)

const THERMAL_RAMP = [[0.2, [255, 230, 90, 0]], [0.3, [255, 210, 60, 110]], [0.5, [255, 140, 30, 170]], [0.7, [235, 60, 30, 200]], [1, [180, 0, 60, 220]]];
const SOAR_RAMP = [[0.2, [80, 200, 220, 0]], [0.35, [80, 200, 220, 110]], [0.6, [30, 150, 230, 170]], [1, [20, 70, 200, 215]]];
const SOAR_STRONG = [200, 40, 200, 190];
function rampRgba(ramp, v) {
  if (v <= ramp[0][0]) return null;
  for (let i = 1; i < ramp.length; i++) {
    const [b, cb] = ramp[i], [a, ca] = ramp[i - 1];
    if (v <= b) { const t = (v - a) / (b - a); return ca.map((c, j) => Math.round(c + (cb[j] - c) * t)); }
  }
  return ramp[ramp.length - 1][1];
}

/** Wind auf Geländehöhe: Bodenwind in tiefen Lagen, darüber zwischen 2000 m und 3000 m interpoliert. */
function windAtAlt(d, lat, lon, elev) { return windMix(windLevels(d, lat, lon), elev); }
/** Wind der drei Höhen an einem Ort: [Boden, ca. 2000 m, ca. 3000 m], je [u, v] oder null. */
/** Wind in drei Höhen [Boden, ca. 2000 m, ca. 3000 m] (u, v km/h). Boden aus ICON-CH1 (rund 1 km), wenn vorhanden; coarse = nur das grobe Raster. */
function windLevels(d, lat, lon, coarse = false) {
  const at = k => { const w = d.wind?.[k]; if (!w) return null; const u = fieldAt(d, w.u, lat, lon), v = fieldAt(d, w.v, lat, lon); return u == null || v == null ? null : [u, v]; };
  const f = !coarse && d.fine ? fineAt(d.fine, lat, lon) : null;
  return [f || at('10m'), at('800'), at('700')];
}
function fineAt(f, lat, lon) {
  const g = f.grid, fx = (lon - g.lo0) / g.dlo, fy = (lat - g.la0) / g.dla;
  if (fx < 0 || fy < 0 || fx > g.nx - 1 || fy > g.ny - 1) return null;
  const u = fieldAt({ grid: g }, f.u, lat, lon), v = fieldAt({ grid: g }, f.v, lat, lon);
  return u == null || v == null ? null : [u, v];
}
function windMix(lv, elev) {
  const mix = (a, b, t) => (!a ? b : !b ? a : [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
  if (elev <= 1200) return lv[0];
  if (elev <= 1950) return mix(lv[0], lv[1], (elev - 1200) / 750);
  return mix(lv[1], lv[2], Math.min(1, (elev - 1950) / 1060));
}

/** Soaringwert 0–1 einer Rasterzelle: Wind frontal auf steilen Hang, Kreten verstärken. */
function soarCell(d, g, k, lat, lon) {
  const elev = g.elev[k], slope = g.slope[k], aspect = g.aspect[k] * 360 / 256, form = g.form[k] * 2;
  const w = windAtAlt(d, lat, lon, elev);
  if (!w) return { v: 0, elev, slope, aspect, form, speed: null };
  const speed = Math.hypot(w[0], w[1]);
  // Anteil, der frontal auf den Hang strömt (der Hang schaut nach «aspect», der Wind muss von dort kommen)
  const into = -(w[0] * Math.sin(aspect * D2R) + w[1] * Math.cos(aspect * D2R));
  const from = (Math.atan2(-w[0], -w[1]) / D2R + 360) % 360;
  const fWind = into < 8 ? 0 : into < 15 ? (into - 8) / 7 : into <= 28 ? 1 : Math.max(0.6, 1 - (into - 28) / 17);
  const fSlope = Math.min(1, Math.max(0, (slope - 10) / 15));
  const fForm = Math.min(1.3, Math.max(0.3, 0.6 + form / 100));
  const strong = speed > 35 && into > 20 && slope >= 10;
  return { v: Math.min(1, fWind * fSlope * fForm), strong, elev, slope, aspect, form, speed, into, from };
}

/**
 * Lee einer Rasterzelle: Gibt es gegen den Wind (bis 6 km) eine Krete, die deutlich höher liegt, sinkt die Luft dahinter
 * ab und kann Rotoren bilden. Je höher die Krete, desto weiter reicht das Lee (etwa 8-mal ihre Höhe über der Zelle).
 * Zählt erst ab 12 km/h Wind auf Kretenhöhe, voll ab 30 km/h.
 */
const LEE_RAMP = [[0.12, [125, 90, 200, 0]], [0.25, [125, 90, 200, 90]], [0.55, [95, 55, 175, 150]], [1, [60, 25, 120, 205]]];
function leeCell(d, g, k, lat, lon) {
  const x = k % g.nx, y = (k - x) / g.nx, e = g.elev[k];
  const lv = windLevels(d, lat, lon), w0 = windMix(lv, e + 600);
  if (!w0) return { v: 0, elev: e, speed: null };
  const from = (Math.atan2(-w0[0], -w0[1]) / D2R + 360) % 360, sp0 = Math.hypot(w0[0], w0[1]);
  if (sp0 < 8) return { v: 0, elev: e, speed: sp0, from };
  const kx = g.dlo * 111.32 * Math.cos(lat * D2R), ky = g.dla * 111.32, sx = Math.sin(from * D2R), sy = Math.cos(from * D2R);
  let best = { v: 0 };
  for (let s = 1; s <= 24; s++) {
    const dist = s * 0.25, px = Math.round(x + sx * dist / kx), py = Math.round(y + sy * dist / ky);
    if (px < 0 || py < 0 || px >= g.nx || py >= g.ny) break;
    const h = g.elev[py * g.nx + px], dh = h - e;
    if (dh < 120 || dh / (dist * 1000) < 0.1) continue;
    const reach = dh / 1000 * 8;
    if (dist > reach) continue;
    const w = windMix(lv, h), sp = w ? Math.hypot(w[0], w[1]) : sp0;
    const fWind = Math.min(1, Math.max(0, (sp - 12) / 18));
    const v = fWind * Math.min(1, dh / 500) * Math.sqrt(1 - dist / reach);
    if (v > best.v) best = { v, dh, dist, sp };
  }
  return { ...best, v: Math.min(1, best.v), elev: e, speed: sp0, from };
}
function leeWhy(c) {
  const level = c.v >= 0.55 ? 'stark' : c.v >= 0.25 ? 'deutlich' : c.v > 0.12 ? 'leicht' : 'kaum';
  const why = [];
  if (c.speed == null) return { title: 'Lee', elev: c.elev, why: ['keine Winddaten'] };
  why.push(`Wind ${Math.round(c.speed)} km/h aus ${dirLabel(c.from)}`);
  if (c.dh) {
    why.push(`${dirLabel(c.from)} von hier liegt in ${c.dist.toFixed(1).replace('.0', '')} km eine Krete, rund ${Math.round(c.dh / 50) * 50} m höher`);
    why.push(`Wind auf Kretenhöhe ${Math.round(c.sp)} km/h: ${c.v >= 0.25 ? 'absinkende Luft, Turbulenz und Rotor möglich, hier nicht tief fliegen und nicht landen' : 'schwaches Lee, Turbulenz möglich'}`);
  } else why.push(c.speed < 8 ? 'wenig Wind: kaum Lee' : 'gegen den Wind keine höhere Krete in der Nähe');
  why.push('Grobe Schätzung aus Gelände und Modellwind, Talwind und Thermik sind nicht eingerechnet');
  return { title: 'Lee ' + level, elev: c.elev, why };
}

/**
 * Sonne und Schatten einer Rasterzelle: Steht die Sonne über dem Horizont, wirft eine Krete in Sonnenrichtung (bis 9 km)
 * Schatten, wenn sie höher liegt als der Sonnenstrahl; sonst zählt, wie steil die Sonne auf den Hang fällt.
 */
function sunCell(d, g, k, lat, lon) {
  const pos = d.sunPos, e = g.elev[k], slope = g.slope[k], aspect = g.aspect[k] * 360 / 256;
  if (!(pos.elev > 0.5)) return { night: true, elev: e, slope, aspect };
  const x = k % g.nx, y = (k - x) / g.nx;
  const kx = g.dlo * 111.32 * Math.cos(lat * D2R), ky = g.dla * 111.32, sx = Math.sin(pos.az * D2R), sy = Math.cos(pos.az * D2R), tan = Math.tan(pos.elev * D2R);
  for (let s = 1; s <= 30; s++) {
    const dist = s <= 12 ? s * 0.25 : 3 + (s - 12) * 0.34, px = Math.round(x + sx * dist / kx), py = Math.round(y + sy * dist / ky);
    if (px < 0 || py < 0 || px >= g.nx || py >= g.ny) break;
    const dh = g.elev[py * g.nx + px] - e;
    if (dh > dist * 1000 * tan + 25) return { cast: true, dh, dist, elev: e, slope, aspect };
  }
  const sl = slope * D2R, el = pos.elev * D2R;
  const cosi = Math.cos(sl) * Math.sin(el) + Math.sin(sl) * Math.cos(el) * Math.cos((pos.az - aspect) * D2R);
  const sw = fieldAt(d, d.sun, lat, lon) ?? 0, clear = 990 * Math.sin(el) - 30;
  return { cosi, self: cosi <= 0.02, sky: Math.min(1, Math.max(0, sw / Math.max(60, clear))), sw, elev: e, slope, aspect };
}
/** Helligkeit einer Zelle: -1 Schatten oder Nacht, 0 flaches Licht, bis 1 voll besonnter Hang (unter Wolken blasser). */
function sunLight(c) {
  if (c.night) return -1.15;
  if (c.cast || c.self) return -1;
  return Math.min(1, Math.max(0, (c.cosi - 0.18) / 0.6)) * (0.3 + 0.7 * c.sky);
}
/** Sonnenbild: Lichtfeld rechnen, weichzeichnen (Halbschatten statt Treppenkanten), dann einfärben. */
function sunImage(d, g, ctx, img, step = 1) {
  const W2 = img.width, H2 = img.height, N = W2 * H2;
  let f = new Float32Array(N), t = new Float32Array(N);
  for (let y = 0; y < H2; y++) { const gy = y * step, lat = g.la0 + gy * g.dla; for (let x = 0; x < W2; x++) f[y * W2 + x] = sunLight(sunCell(d, g, gy * g.nx + x * step, lat, g.lo0 + x * step * g.dlo)); }
  for (let pass = 0; pass < (step > 1 ? 1 : 2); pass++) {
    for (let y = 0; y < H2; y++) for (let x = 0; x < W2; x++) { const k = y * W2 + x; t[k] = (f[x > 0 ? k - 1 : k] + f[k] + f[x < W2 - 1 ? k + 1 : k]) / 3; }
    for (let y = 0; y < H2; y++) for (let x = 0; x < W2; x++) { const k = y * W2 + x; f[k] = (t[y > 0 ? k - W2 : k] + t[k] + t[y < H2 - 1 ? k + W2 : k]) / 3; }
  }
  const px = img.data;
  for (let y = 0; y < H2; y++) for (let x = 0; x < W2; x++) {
    const v = f[y * W2 + x], o = ((H2 - 1 - y) * W2 + x) * 4;
    if (v < 0) { px[o] = 20; px[o + 1] = 32; px[o + 2] = 78; px[o + 3] = Math.round(Math.min(1.15, -v) * 92); }
    else { px[o] = 255; px[o + 1] = 190; px[o + 2] = 56; px[o + 3] = Math.round(v * 96); }
  }
  ctx.putImageData(img, 0, 0);
}
function sunWhy(d, c) {
  const pos = d.sunPos, why = [];
  if (c.night) return { title: 'Sonne: noch nicht aufgegangen oder schon unter', elev: c.elev, why: ['Die Sonne steht unter dem Horizont'] };
  why.push(`Sonne ${Math.round(pos.elev)}° hoch im ${dirLabel(pos.az)}`);
  if (c.cast) why.push(`Schatten: ${dirLabel(pos.az)} von hier liegt in ${c.dist.toFixed(1).replace('.0', '')} km Gelände, das rund ${Math.round(c.dh / 50) * 50} m höher ist`);
  else if (c.self) why.push(`${dirLabel(c.aspect)}-Hang: von der Sonne abgewandt`);
  else {
    why.push(c.slope >= 8 ? `${dirLabel(c.aspect)}-Hang, ${c.slope}° steil: ${c.cosi >= 0.6 ? 'die Sonne trifft fast senkrecht auf' : c.cosi >= 0.3 ? 'die Sonne trifft schräg auf' : 'die Sonne streift nur flach'}` : 'flaches Gelände in der Sonne');
    if (c.sky < 0.45) why.push('Wolken dämpfen die Sonne deutlich');
    else if (c.sky < 0.8) why.push('Etwas Bewölkung, die Sonne kommt nur teilweise durch');
  }
  why.push('Schattenwurf aus dem Geländemodell (250 m): schmale Felsbänder und Wald fehlen');
  return { title: c.cast || c.self ? 'Schatten' : 'Sonne', elev: c.elev, why };
}

/** Bild einer Ebene. step 2 rechnet nur jede zweite Zelle (viermal schneller, für den Tagesfilm; beim Anhalten kommt das genaue Bild). */
function thermalImage(d, g, mode, step = 1) {
  const W2 = Math.floor((g.nx - 1) / step) + 1, H2 = Math.floor((g.ny - 1) / step) + 1;
  const c = document.createElement('canvas'); c.width = W2; c.height = H2;
  const ctx = c.getContext('2d'), img = ctx.createImageData(W2, H2);
  if (mode === 'sun') { sunImage(d, g, ctx, img, step); return c; }
  for (let y = 0; y < H2; y++) {
    const gy = y * step, lat = g.la0 + gy * g.dla, row = (H2 - 1 - y) * W2;      // Bild beginnt im Norden
    for (let x = 0; x < W2; x++) {
      const k = gy * g.nx + x * step, lon = g.lo0 + x * step * g.dlo;
      let col;
      if (mode === 'lee') col = rampRgba(LEE_RAMP, leeCell(d, g, k, lat, lon).v);
      else if (mode === 'soar') { const c = soarCell(d, g, k, lat, lon); col = c.strong ? SOAR_STRONG : rampRgba(SOAR_RAMP, c.v); }
      else col = rampRgba(THERMAL_RAMP, thermalCell(d, g, k, lat, lon).v);
      if (col) img.data.set(col, (row + x) * 4);
    }
  }
  ctx.putImageData(img, 0, 0);
  return c;
}

/** Bild-Ebene, die direkt aus einer Zeichenfläche kommt: zwei Stunden lassen sich stufenlos überblenden. */
const CanvasOverlay = typeof L === 'undefined' ? null : L.ImageOverlay.extend({
  _initImage() {
    const c = this._image = L.DomUtil.create('canvas', 'leaflet-image-layer ' + (this._zoomAnimated ? 'leaflet-zoom-animated ' : '') + (this.options.className || ''));
    c.width = this.options.w; c.height = this.options.h;
    c.onselectstart = L.Util.falseFn; c.onmousemove = L.Util.falseFn;
    this._ctx2 = c.getContext('2d');
  },
  /** Bild a, oder Mischung aus a und b (f = Anteil von b, 0–1). */
  blend(a, b, f = 0) {
    const ctx = this._ctx2; if (!ctx || !a) return;
    const w = ctx.canvas.width, h = ctx.canvas.height;
    ctx.imageSmoothingEnabled = true;
    ctx.globalCompositeOperation = 'copy'; ctx.globalAlpha = b ? 1 - f : 1; ctx.drawImage(a, 0, 0, w, h);
    if (b && f > 0) { ctx.globalCompositeOperation = 'lighter'; ctx.globalAlpha = f; ctx.drawImage(b, 0, 0, w, h); }
    ctx.globalCompositeOperation = 'source-over'; ctx.globalAlpha = 1;
  }
});

/** Kurze Begründung beim Antippen der Karte. */
function thermalWhy(lat, lon) {
  const g = T.grid, d = T.data;
  if (!g || !d) return null;
  const x = Math.round((lon - g.lo0) / g.dlo), y = Math.round((lat - g.la0) / g.dla);
  if (x < 0 || y < 0 || x >= g.nx || y >= g.ny) return null;
  const k = y * g.nx + x, parts = [];
  if (T.modes.has('sun')) parts.push(sunWhy(d, sunCell(d, g, k, lat, lon)));
  if (T.modes.has('thermal')) parts.push(thermikWhy(d, g, k, lat, lon));
  if (T.modes.has('soar')) parts.push(soarWhy(soarCell(d, g, k, lat, lon)));
  if (T.modes.has('lee')) parts.push(leeWhy(leeCell(d, g, k, lat, lon)));
  if (!parts.length) return null;
  if (parts.length === 1) return parts[0];
  return { title: parts.map(x => x.title).join(' · '), elev: parts[0].elev, why: parts.flatMap(x => x.why.map((w, i) => (i === 0 ? `${x.title.split(' ')[0]}: ${w}` : w))) };
}
function thermikWhy(d, g, k, lat, lon) {
  const c = thermalCell(d, g, k, lat, lon);
  const level = c.v >= 0.6 ? 'stark' : c.v >= 0.35 ? 'mittel' : c.v > 0.2 ? 'schwach' : 'kaum';
  const why = [];
  why.push(c.slope >= 8 ? `${dirLabel(c.aspect)}-Hang, ${c.slope}° steil, ${c.heat} W/m² Sonne auf dem Hang` : `flaches Gelände, ${c.heat} W/m² Sonne`);
  if (c.shf != null) why.push(c.shf < 30 ? `Der Boden gibt kaum Wärme an die Luft ab (${c.shf} W/m², MeteoSchweiz ICON-CH1)` : `Der Boden gibt ${c.shf} W/m² Wärme an die Luft ab (MeteoSchweiz ICON-CH1, mit Wolken, Schnee und Bodenfeuchte)`);
  if (c.top == null) why.push('keine Daten zur Thermikhöhe');
  else if (c.reach <= 100) why.push(`Thermik endet bei ca. ${Math.round(c.top / 100) * 100} m, also unter diesem Gelände`);
  else why.push(`Thermik bis ca. ${Math.round(c.top / 100) * 100} m (${Math.round(c.reach / 100) * 100} m über Gelände), Steigen um ${c.wstar.toFixed(1)} m/s`);
  if (c.form >= 25) why.push('Krete oder Kuppe: hier lösen Thermikblasen ab');
  else if (c.form <= -25) why.push('Mulde oder Tal: Thermik löst eher weiter oben ab');
  if (c.flights != null && c.flights !== 0.5) {
    if (c.flights >= 0.9) why.push('Bekannter Thermikspot: hier fanden Piloten besonders oft Thermik (kk7, 3,8 Mio. Flüge)');
    else if (c.flights >= 0.7) why.push('In Flügen häufig Thermik an dieser Stelle (kk7)');
    else if (c.flights <= 0.15) why.push('In Flügen selten Thermik an dieser Stelle (kk7)');
  }
  if (c.land != null && c.land <= 0.3) why.push('Wasser oder Gletscher: der Boden heizt kaum');
  else if (c.land != null && c.land >= 1.15) why.push('Fels oder Geröll: heizt schnell auf');
  else if (c.land != null && c.land <= 0.85) why.push('Wald: heizt langsamer auf als Wiese oder Fels');
  if (c.snow != null && c.snow >= 50) why.push(`Schnee (${c.snow} %): der Boden heizt kaum (MeteoSchweiz ICON-CH1)`);
  if (c.lee >= 0.25) why.push('Im Lee einer Krete: Thermik zerrissen oder unterdrückt');
  if (c.rain >= 0.1) why.push('Regen dämpft die Thermik');
  else if (c.low >= 40) why.push(`tiefe Wolken (${Math.round(c.low)} %) beschatten den Hang`);
  return { title: 'Thermik ' + level, elev: c.elev, why };
}
function soarWhy(c) {
  const why = [];
  if (c.speed == null) return { title: 'Soaring', elev: c.elev, why: ['keine Winddaten'] };
  const level = c.strong ? 'zu starker Wind' : c.v >= 0.6 ? 'gut' : c.v >= 0.35 ? 'möglich' : c.v > 0.2 ? 'schwach' : 'kaum';
  why.push(`Wind ${Math.round(c.speed)} km/h aus ${dirLabel(c.from)} auf ca. ${Math.round(c.elev / 100) * 100} m`);
  why.push(c.slope >= 8 ? `${dirLabel(c.aspect)}-Hang, ${c.slope}° steil` : 'flaches Gelände: kein Hangaufwind');
  if (c.slope >= 8) {
    if (c.into < 8) why.push(c.into < -5 ? 'Wind kommt von hinten über den Hang: Lee, Turbulenz' : 'Wind streicht seitlich oder zu schwach auf den Hang');
    else why.push(`${Math.round(c.into)} km/h strömen frontal auf den Hang${c.into > 28 ? ': kräftig' : ''}`);
  }
  if (c.form >= 25 && c.into >= 8) why.push('Krete: der Aufwind ist hier am stärksten');
  if (c.strong) why.push('Über 35 km/h: für Gleitschirme zu stark');
  return { title: 'Soaring ' + level, elev: c.elev, why };
}

/** Thermik- und Winddaten einer Stunde (zwischengespeichert); null, solange der Server noch lädt. */
async function thermalData(iso, id = REG.id) {
  const key = id + '|' + (iso === 'now' ? nowKey() : iso);
  let d = T.cache.get(key);
  if (d) return d;
  const [r] = await Promise.all([fetch((iso === 'now' ? '/api/thermal?now=1' : `/api/thermal?t=${encodeURIComponent(iso)}`) + regQ(id)), snowGrid(id)]);   // Schnee vor dem ersten Bild
  if (r.status === 202) return null;
  if (!r.ok) throw new Error(r.status === 404 ? 'keine Daten für diese Zeit' : 'Fehler ' + r.status);
  d = await r.json();
  d.img = {};
  T.cache.set(key, d);
  if (T.cache.size > 40) T.cache.delete(T.cache.keys().next().value);
  return d;
}

/* ---- XC-Routenplaner (lib/route.js): A und B auf der Karte antippen */
const LAND_RESERVE = 300;   // Reserve über dem Landeplatz
// vorsichtige Gleitzahl und Trimmgeschwindigkeit je Schirmklasse (eher tiefer als Herstellerangaben, mit Kurbeln und Sinken)
const GLIDER_PERF = { A: { glide: 6.5, airspeed: 34 }, B: { glide: 7, airspeed: 36 }, C: { glide: 7.5, airspeed: 38 }, D: { glide: 8, airspeed: 40 } };
function gliderPerf() { const k = store.get('pilot')?.glider; return { key: GLIDER_PERF[k] ? k : 'B', ...(GLIDER_PERF[k] || GLIDER_PERF.B) }; }

/** Raster ca. 500 m für die Routensuche aus Gelände- und Wetterdaten. */
function routeField(g, d, glide) {
  const B = 2, nx = Math.floor(g.nx / B), ny = Math.floor(g.ny / B), N = nx * ny;
  const F = { la0: g.la0 + (B - 1) * g.dla / 2, lo0: g.lo0 + (B - 1) * g.dlo / 2, dla: g.dla * B, dlo: g.dlo * B, nx, ny,
    q: new Float32Array(N), top: new Float32Array(N), ground: new Float32Array(N), u: new Float32Array(N), v: new Float32Array(N), wstar: new Float32Array(N), needH: new Float32Array(N) };
  const lands = (S.plan?.landings || []).filter(l => num(l.lat) && num(l.alt));
  for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) {
    const k = y * nx + x, lat = F.la0 + y * F.dla, lon = F.lo0 + x * F.dlo;
    let qs = [], gmax = 0, gsum = 0;
    for (let yy = 0; yy < B; yy++) for (let xx = 0; xx < B; xx++) {
      const gy = y * B + yy, gx = x * B + xx, gk = gy * g.nx + gx;
      gmax = Math.max(gmax, g.elev[gk]); gsum += g.elev[gk];
      qs.push(thermalCell(d, g, gk, g.la0 + gy * g.dla, g.lo0 + gx * g.dlo).v);
    }
    qs.sort((a, b) => b - a);
    F.q[k] = (qs[0] + qs[1]) / 2;                                // die besten Stellen der Zelle zählen
    F.ground[k] = (gmax + gsum / (B * B)) / 2;                  // zwischen höchstem und mittlerem Gelände der Zelle
    F.top[k] = fieldAt(d, d.top, lat, lon) ?? NaN;
    F.wstar[k] = fieldAt(d, d.wstar, lat, lon) ?? 0;
    const w = windAtAlt(d, lat, lon, Math.max(gmax, (F.top[k] || 2500) - 500));   // Wind auf Flughöhe
    F.u[k] = w ? w[0] : 0; F.v[k] = w ? w[1] : 0;
    // Mindesthöhe, um den nächsten Landeplatz mit Reserve zu erreichen
    F.needH[k] = lands.reduce((m, l) => Math.min(m, l.alt + LAND_RESERVE + haversineKm(lat, lon, l.lat, l.lon) * 1000 / glide), Infinity);
  }
  return F;
}
function haversineKm(a, b, c, e) {
  const r = Math.PI / 180, x = Math.sin((c - a) * r / 2) ** 2 + Math.cos(a * r) * Math.cos(c * r) * Math.sin((e - b) * r / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(x));
}
function nearName(p) {
  let best = null, bd = 2.5;
  for (const s of [...(S.plan?.sites || []), ...(S.plan?.landings || [])]) { const dd = haversineKm(p[0], p[1], s.lat, s.lon); if (dd < bd) { bd = dd; best = s.name; } }
  return best;
}
const thermalBounds = g => [[g.la0 - g.dla / 2, g.lo0 - g.dlo / 2], [g.la0 + (g.ny - 0.5) * g.dla, g.lo0 + (g.nx - 0.5) * g.dlo]];
/** Ebenen anlegen oder entfernen, passend zu den gewählten Karten (Sonne zuunterst, Lee zuoberst). */
function thermalLayers(g) {
  for (const m of Object.keys(T.layers)) if (!T.modes.has(m)) { M.map.removeLayer(T.layers[m]); delete T.layers[m]; }
  // mehrere Ebenen zusammen etwas durchsichtiger
  const n = T.modes.size - (T.modes.has('sun') ? 1 : 0), op = n > 1 ? 0.62 : 0.75;
  for (const [i, mode] of T_MODES.entries()) {
    if (!T.modes.has(mode) || !g) continue;
    const pane = 'aw-' + mode, o = mode === 'sun' ? 0.9 : op;
    if (!M.map.getPane(pane)) M.map.createPane(pane).style.zIndex = 416 + i;
    if (T.layers[mode]) T.layers[mode].setOpacity(o);
    else T.layers[mode] = new CanvasOverlay('', thermalBounds(g), { pane, opacity: o, className: 'thermal-img', interactive: false, w: g.nx, h: g.ny }).addTo(M.map);
  }
}
/* Karte: unter jedem Startplatz die Thermik-Obergrenze aus der Säule (nur mit Ebene «Thermik»). */
const ICHM = { k: '', d: null };
async function ichMap(iso) {
  if (!T.modes.has('thermal')) return;
  const d = await ichHour(iso), k = iso + '|' + (d?.run || '');
  if (!T.modes.has('thermal') || k === ICHM.k) return;
  ICHM.k = k; ICHM.d = d;
  if (S.plan && M.map) drawSites();
}
async function updateThermal() {
  syncWindBar();
  if (!M.map || !CanvasOverlay) return;
  if (!T.modes.has('thermal') && ICHM.d) { ICHM.d = null; ICHM.k = ''; if (S.plan) drawSites(); }
  if (!T.modes.size) { thermalLayers(null); T.data = null; sunArc(null); return; }
  if (FILM.playing) {
    try { thermalLayers(await thermalGrid()); if (await filmPrepare()) filmDraw(); }
    catch (err) { mapMsg('Thermikkarte: ' + errTxt(err)); setTimeout(() => mapMsg(''), 6000); }
    return;
  }
  const iso = mapIso(), req = ++T.req;
  ichMap(iso);
  try {
    const g = await thermalGrid();
    const d = await thermalData(iso);
    if (!d) { mapMsg('Thermikkarte wird noch geladen, bitte in ein paar Minuten nochmals versuchen.'); setTimeout(() => mapMsg(''), 6000); return; }
    if (req !== T.req || FILM.playing) return;
    T.data = d;
    thermalLayers(g);
    for (const mode of T_MODES) {
      if (!T.modes.has(mode)) continue;
      d.img[mode] ??= thermalImage(d, g, mode);
      if (req !== T.req || FILM.playing) return;
      T.layers[mode]?.blend(d.img[mode]);
    }
    sunArc(d.sunPos);
  } catch (err) { if (req === T.req) { mapMsg('Thermikkarte: ' + errTxt(err)); setTimeout(() => mapMsg(''), 6000); } }
}

/* ---- Tagesfilm: der ganze Tag läuft auf der Karte ab. Wind, Sonne und Schatten, Thermik, Soaring und Lee
   werden zwischen den Prognosestunden stufenlos überblendet. Alle Stunden kommen in einem Abruf (/api/film). */
const FILM = { playing: false, busy: false, starting: false, tok: 0, loadedAt: 0, t: 12, date: null, frames: null, raf: 0, last: 0, req: 0, H0: 6, H1: 20, perHour: 1300 };
const filmIso = (date, h) => new Date(`${date}T${String(h).padStart(2, '0')}:00:00`).toISOString();
const filmClock = t => { const m = Math.round(t * 6) * 10, h = Math.floor(m / 60); return `${h}:${String(m - h * 60).padStart(2, '0')}`; };
const lerpArr = (a, b, f) => (!b || f <= 0 ? a : a.map((x, i) => (x == null || b[i] == null ? x : x + (b[i] - x) * f)));
const lerpDeg = (a, b, f) => a + ((((b - a) % 360) + 540) % 360 - 180) * f;

/** Alle Stunden des gewählten Tages laden (einmal je Tag und Datenstand). */
/** Zeitregler der Karte zwischen zwei Stunden: nur wenn der Tag als Film geladen ist (und nicht «Wind jetzt»). */
function mapBetween() { return W.ft != null && !FILM.playing && !nowMode() && !!FILM.frames && FILM.date === S.plan?.dates?.[S.day] && (W.level !== 'off' || T.modes.size > 0); }
/** Den Tag im Hintergrund laden, damit der Zeitregler stufenlos gleitet. */
function filmPreload() { if (FILM.pre || (FILM.frames && FILM.date === S.plan?.dates?.[S.day])) return; FILM.pre = filmLoad().catch(() => {}).finally(() => { FILM.pre = null; }); }
async function filmLoad() {
  const date = S.plan?.dates?.[S.day];
  if (!date) throw new Error('noch keine Wetterdaten');
  if (FILM.frames && FILM.date === date && Date.now() - FILM.loadedAt < 30 * 60000) return FILM.frames;   // nach 30 Minuten frisch holen (neue Prognose)
  const id = REG.id, r = await fetch(`/api/film?t=${encodeURIComponent(filmIso(date, FILM.H0))}&n=${FILM.H1 - FILM.H0 + 1}${regQ(id)}`);
  if (r.status === 202) throw new Error('die Daten werden noch geladen, bitte in einer Minute nochmals versuchen');
  if (!r.ok) throw new Error(r.status === 404 ? 'für diesen Tag gibt es keine Stundenwerte' : 'Fehler ' + r.status);
  const j = await r.json();
  const frames = new Array(FILM.H1 - FILM.H0 + 1).fill(null);
  for (const h of j.hours) {
    const i = Math.round((Date.parse(h.t) - Date.parse(filmIso(date, FILM.H0))) / 3600000);
    if (i < 0 || i >= frames.length) continue;
    const iso = filmIso(date, FILM.H0 + i);
    // gleiche Daten wie die Einzelstunde: was schon gerechnet ist, wird wiederverwendet
    const ck = id + '|' + iso, d = T.cache.get(ck) || { ...h, grid: j.grid, fetchedAt: j.fetchedAt, img: {} };
    d.film ??= {};
    if (!T.cache.has(ck)) T.cache.set(ck, d);
    frames[i] = d;
  }
  if (frames.filter(Boolean).length < 2) throw new Error('für diesen Tag gibt es zu wenig Stundenwerte');
  // Lücken am Rand (z.B. letzter Prognosetag) mit der nächsten vorhandenen Stunde füllen
  for (let i = 1; i < frames.length; i++) frames[i] ??= frames[i - 1];
  for (let i = frames.length - 2; i >= 0; i--) frames[i] ??= frames[i + 1];
  if (id !== REG.id) throw new Error('andere Region gewählt, bitte nochmals starten');
  Object.assign(FILM, { frames, date, loadedAt: Date.now() });
  return frames;
}
/** Bilder aller Stunden für die gewählten Ebenen rechnen, mit Fortschritt; false = abgebrochen. */
async function filmPrepare() {
  const req = ++FILM.req, modes = T_MODES.filter(m => T.modes.has(m));
  const done = () => { if (req !== FILM.req) return false; if (FILM.busy) { FILM.busy = false; syncWindBar(); } if (/^Tagesfilm wird/.test($('#mapMsg').textContent)) mapMsg(''); return true; };
  if (!modes.length || !FILM.frames) return done();
  let g;
  try { g = await thermalGrid(); await snowGrid(); } catch (err) { done(); throw err; }
  if (req !== FILM.req) return false;
  const todo = [];
  for (const d of new Set(FILM.frames)) for (const m of modes) if (!d.film[m]) todo.push([d, m]);
  if (!todo.length) return done();
  FILM.busy = true; syncWindBar();
  let last = performance.now();
  for (const [n, [d, m]] of todo.entries()) {
    d.film[m] ??= d.img[m] || thermalImage(d, g, m, 2);
    if (performance.now() - last > 40) {
      mapMsg(`Tagesfilm wird vorbereitet … ${Math.round((n + 1) / todo.length * 100)} %`);
      await new Promise(r => setTimeout(r, 0)); last = performance.now();
      if (req !== FILM.req) return false;
    }
  }
  return done();
}
/** Den Film am Zeitpunkt FILM.t zeichnen. */
function filmDraw() {
  const fr = FILM.frames; if (!fr || !M.map) return;
  const x = Math.min(FILM.H1, Math.max(FILM.H0, FILM.t)) - FILM.H0, i = Math.min(fr.length - 1, Math.floor(x)), f = x - i, a = fr[i], b = fr[Math.min(fr.length - 1, i + 1)];
  for (const m of T_MODES) if (T.layers[m] && a.film[m]) T.layers[m].blend(a.film[m], b.film[m] && b !== a ? b.film[m] : null, f);
  if (W.layer && W.level !== 'off' && a.wind?.[W.level]) {
    const wa = a.wind[W.level], wb = b.wind?.[W.level] || wa;
    W.layer.setField({ grid: a.grid, u: lerpArr(wa.u, wb.u, f), v: lerpArr(wa.v, wb.v, f) });
  }
  T.data = f < 0.5 ? a : b;                                       // Antippen der Karte erklärt die nächstgelegene Stunde
  const pos = { elev: a.sunPos.elev + (b.sunPos.elev - a.sunPos.elev) * f, az: lerpDeg(a.sunPos.az, b.sunPos.az, f) };
  sunArc(pos);
  const sl = $('#windHour'), clock = filmClock(FILM.t), lbl = $('#windHourT');
  if (sl.step !== 'any') sl.step = 'any';
  sl.value = FILM.t;
  if (lbl.textContent !== clock) lbl.textContent = clock;
}
function filmTick(ts) {
  if (!FILM.playing) return;
  FILM.raf = requestAnimationFrame(filmTick);
  // Tag gewechselt oder Karte verlassen: Film beenden statt Falsches zu zeigen
  if (S.plan?.dates?.[S.day] !== FILM.date || !$('#map')?.offsetParent) return filmStop();
  if (document.hidden || FILM.busy) { FILM.last = ts; return; }
  const dt = Math.min(100, ts - (FILM.last || ts)); FILM.last = ts;
  if (FILM.hold > 0) { FILM.hold -= dt; return; }
  FILM.t += dt / FILM.perHour;
  if (FILM.t >= FILM.H1) { FILM.t = FILM.H1; filmDraw(); FILM.t = FILM.H0; FILM.hold = 1400; return; }   // am Abend kurz stehen bleiben, dann von vorn
  // die Bilder ändern sich langsam: 20 Schritte pro Sekunde reichen und schonen Akku und schwächere Handys
  if (ts - (FILM.drawn || 0) < 48) return;
  FILM.drawn = ts;
  filmDraw();
}
async function filmStart() {
  if (FILM.playing || FILM.starting) return;
  const tok = ++FILM.tok;
  FILM.starting = true;
  try {
    // ohne gewählte Karte zeigt der Film das, was den Tag am besten erklärt
    if (W.level === 'off' && !T.modes.size) { W.level = '10m'; T.modes.add('sun'); T.modes.add('thermal'); store.set('wind', W.level); store.set('thermal', [...T.modes]); }
    FILM.busy = true; syncWindBar();
    await filmLoad();
    const g = await thermalGrid();
    if (tok !== FILM.tok) return;                                 // inzwischen angehalten
    Object.assign(FILM, { playing: true, t: W.hour >= FILM.H1 - 1 ? FILM.H0 : W.hour, last: 0, hold: 0, drawn: 0 });
    // die Schleife läuft ab jetzt; solange Bilder gerechnet werden (busy), wartet sie
    cancelAnimationFrame(FILM.raf); FILM.raf = requestAnimationFrame(filmTick);
    await updateWind();
    thermalLayers(g);
    if (await filmPrepare()) filmDraw();
  } catch (err) {
    if (tok !== FILM.tok) return;
    cancelAnimationFrame(FILM.raf); FILM.raf = 0;
    FILM.playing = false; FILM.busy = false; FILM.req++;
    mapMsg('Tagesfilm: ' + errTxt(err)); setTimeout(() => { if (/^Tagesfilm: /.test($('#mapMsg').textContent)) mapMsg(''); }, 6000);
    syncWindBar(); updateWind(); updateThermal();
  } finally { FILM.starting = false; }
}
/** Film anhalten: die Karte bleibt auf der nächsten vollen Stunde stehen und verhält sich wieder wie gewohnt. */
function filmStop() {
  if (!FILM.playing && !FILM.busy && !FILM.starting) return;
  cancelAnimationFrame(FILM.raf); FILM.raf = 0; FILM.req++; FILM.tok++;
  const was = FILM.playing;
  FILM.playing = false; FILM.busy = false;
  if (was) W.hour = Math.min(FILM.H1, Math.max(FILM.H0, Math.round(FILM.t)));
  if (/^Tagesfilm wird/.test($('#mapMsg').textContent)) mapMsg('');
  syncWindBar(); updateWind(); updateThermal();
}
/** Kleiner Sonnenbogen neben der Uhrzeit: wo die Sonne gerade steht (Ost links, West rechts). */
function sunArc(pos) {
  const el = $('#sunArc'); if (!el) return;
  el.toggleAttribute('hidden', !pos);
  if (!pos) return;
  const x = 4 + 36 * Math.min(1, Math.max(0, (pos.az - 60) / 240)), up = pos.elev > 0;
  const y = up ? 19 - 15 * Math.min(1, pos.elev / 66) : 19 + Math.min(3, -pos.elev / 4);
  const dot = el.querySelector('circle');
  dot.setAttribute('cx', x.toFixed(1)); dot.setAttribute('cy', y.toFixed(1));
  el.classList.toggle('down', !up);
  el.setAttribute('aria-label', up ? `Sonne ${Math.round(pos.elev)}° hoch im ${dirLabel(pos.az)}` : 'Sonne unter dem Horizont');
}

function mapSheet(kind, id) {
  const el = $('#mapSheet');
  let h = '';
  if (kind === 'platz' || kind === 'platzland') {
    h = plSheetHtml(kind, id);
  } else if (kind === 'obst') {
    h = obstSheetHtml(id);
  } else if (kind === 'site') {
    const s = siteById(id), b = s.days[S.day]?.best;
    h = `<div class="sheet-top"><div><h3>${esc(nmFull(s))}</h3><p class="fine" style="margin:0">${s.alt} m · ${esc(aspectText(s))} · ${b ? winText(b) : 'kein Fenster'}</p></div>${pill(s.blocked ? null : b?.score)}</div><div class="sheet-act"><button class="btn" type="button" data-act="site" data-id="${esc(id)}">Details</button>${starBtn(id)}<button class="btn sec" type="button" data-act="closesheet">Schliessen</button></div>`;
  } else if (kind === 'group') {
    const ss = id.map(siteById).filter(Boolean);
    const pts = ss.map(x => [x.lat, x.lon]);
    M.groupBounds = pts;
    h = `<div class="sheet-top"><div><h3>${ss.length} Startplätze hier</h3><p class="fine" style="margin:0">Bester zuerst. Antippen für Details.</p></div></div>
      <div class="sheet-list">${ss.map(x => { const b = x.days[S.day]?.best; return `<button type="button" class="sheet-row" data-act="site" data-id="${esc(x.id)}"><span><b>${esc(x.name)}</b><small>${x.alt} m · ${esc(aspectText(x))} · ${b ? winText(b) : 'kein Fenster'}</small></span><span class="mini-pill s-${x.blocked ? 'none' : cls(b?.score)}">${x.blocked ? '✕' : b ? b.score : '–'}</span></button>`; }).join('')}</div>
      <div class="sheet-act"><button class="btn sec" type="button" data-act="groupzoom">Hineinzoomen</button><button class="btn sec" type="button" data-act="closesheet">Schliessen</button></div>`;
  } else if (kind === 'landing') {
    const l = S.plan.landings.find(x => x.id === id);
    h = `<div class="sheet-top"><div><h3>Landeplatz ${esc(l.name)}</h3><p class="fine" style="margin:0">${l.alt ?? '–'} m${l.status ? ' · ' + esc(l.status) : ''}</p>${lfSheetHtml({ lat: l.lat, lon: l.lon, alt: l.alt, shv: lfShvZu(l), plan: l }, ['landing', id])}</div></div><div class="sheet-act">${lfZoomBtn(l.lat, l.lon)}<button class="btn sec" type="button" data-act="closesheet">Schliessen</button></div>`;
  } else if (kind === 'route') {
    h = routeSheetHtml();
  } else if (kind === 'air') {
    h = `<div class="sheet-top"><div><h3>Luftraum</h3><p class="fine" style="margin:0">Quelle SHV/FSVL, ${esc(airState().text)}</p></div></div>${airHere(id.lat, id.lng)}<p class="fine">${NICHT_ENTHALTEN()}<br>${window.AFCLuft?.dabsZeile() || ''}</p><div class="sheet-act"><button class="btn sec" type="button" data-act="closesheet">Schliessen</button></div>`;
  } else if (kind === 'thermal') {
    const t = thermalWhy(id.lat, id.lng);
    if (!t) { el.hidden = true; return; }
    h = `<div class="sheet-top"><div><h3>${esc(t.title)}</h3><p class="fine" style="margin:0">${t.elev} m · ${T.data?.t ? new Date(T.data.t).getHours() : W.hour} Uhr · Schätzung</p></div></div><ul class="why-list">${t.why.map(x => `<li>${esc(x)}</li>`).join('')}</ul>${airHere(id.lat, id.lng)}<div class="sheet-act"><button class="btn sec" type="button" data-act="closesheet">Schliessen</button></div>`;
  } else {
    const st = S.plan.stations.find(x => x.code === id);
    h = `<div class="sheet-top"><div><h3>${esc(st.name)}</h3><p class="fine" style="margin:0">${st.alt ?? '–'} m · ${ageTxt(ageMin(st.time, st.age))} · ${st.src ? SLF_LINK : 'MeteoSchweiz'}</p>${st.src ? '<p class="fine" style="margin:2px 0 0">30-Minuten-Mittel, zählt nicht zum Score.</p>' : ''}</div></div><div class="kv st-kv"><div><b>${wChip(st.wind, 'mk-wm')} ${arrow(st.dir)}</b><span>Wind km/h aus ${dirLabel(st.dir)}</span></div><div><b>${num(st.gust) ? wChip(st.gust, 'mk-wg') : '–'}</b><span>Böen km/h</span></div><div><b>${num(st.temp) ? st.temp.toFixed(1) + '°' : '–'}</b><span>Temperatur</span></div></div>${(m => m ? `<p class="fine" style="margin:8px 0 0">Prognose für jetzt: ${m.fcWind} km/h aus ${dirLabel(m.fcDir)}. Gemessen: ${m.wind} km/h aus ${dirLabel(m.dir)}${Math.abs(m.wind - m.fcWind) >= 10 ? `, also ${m.wind > m.fcWind ? 'deutlich mehr' : 'deutlich weniger'} als vorhergesagt` : ''}.</p>` : '')(stationNow(st))}<div class="st-hist" data-code="${esc(st.code)}"><p class="fine" style="margin:0">Verlauf wird geladen …</p></div><div class="sheet-act"><button class="btn sec" type="button" data-act="closesheet">Schliessen</button></div>`;
  }
  el.innerHTML = h; el.hidden = false;
  if (kind === 'station') stationHist(id);
}
/** Letzte 3 Stunden einer Station: Fläche = Mittelwind, Linie = Böen, Pfeile = Richtung, Farben wie auf der Karte. */
async function stationHist(code) {
  const box = () => $(`#mapSheet .st-hist[data-code="${code}"]`);
  let j = null;
  try { const r = await fetch('/api/station?code=' + encodeURIComponent(code), { cache: 'no-cache' }); if (r.ok) j = await r.json(); } catch { /* offline */ }
  const el = box();
  if (!el) return;
  const hs = (j?.hist || []).filter(x => num(x.w));
  if (hs.length < 3) { el.innerHTML = ''; return; }
  el.innerHTML = stationHistSvg(hs);
}
function stationHistSvg(hs) {
  const W0 = 320, H0 = 96, padL = 4, padR = 26, top = 14, bot = 18, t0 = Date.parse(hs[0].t), t1 = Date.parse(hs.at(-1).t);
  const max = Math.max(20, ...hs.map(x => x.g ?? x.w)) * 1.1, span = Math.max(1, t1 - t0);
  const X = t => padL + (Date.parse(t) - t0) / span * (W0 - padL - padR), Y = v => top + (1 - v / max) * (H0 - top - bot);
  const id = 'sh' + Math.random().toString(36).slice(2, 7);
  const stops = WIND_COLORS.flatMap(([lim, c], i) => { const lo = i ? WIND_COLORS[i - 1][0] : 0; if (lo >= max) return []; const hi = Math.min(max, lim); return [[1 - hi / max, c], [1 - lo / max, c]]; })
    .sort((a, b) => a[0] - b[0]).map(([o, c]) => `<stop offset="${o.toFixed(3)}" stop-color="${c}"/>`).join('');
  const area = `M${X(hs[0].t).toFixed(1)},${Y(0)} ` + hs.map(x => `L${X(x.t).toFixed(1)},${Y(x.w).toFixed(1)}`).join(' ') + ` L${X(hs.at(-1).t).toFixed(1)},${Y(0)} Z`;
  const gl = hs.filter(x => num(x.g)), gust = gl.length > 1 ? `<path d="${gl.map((x, i) => `${i ? 'L' : 'M'}${X(x.t).toFixed(1)},${Y(x.g).toFixed(1)}`).join(' ')}" fill="none" stroke="url(#${id})" stroke-width="2" stroke-dasharray="3 2.5" stroke-linecap="round"/>` : '';
  const every = Math.max(1, Math.round(hs.length / 6)), arrows = hs.filter((x, i) => num(x.d) && x.w >= 2 && (i % every === 0 || i === hs.length - 1)).map(x => `<g transform="translate(${X(x.t).toFixed(1)},7) rotate(${Math.round(x.d)})"><path d="M0,-5 L0,5 M-3.2,1.8 L0,5 L3.2,1.8" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></g>`).join('');
  const hrs = []; for (let t = Math.ceil(t0 / 3600000) * 3600000; t <= t1; t += 3600000) hrs.push(t);
  const ax = hrs.map(t => { const x = X(new Date(t).toISOString()); return `<line x1="${x.toFixed(1)}" x2="${x.toFixed(1)}" y1="${top}" y2="${H0 - bot}" class="sh-grid"/><text x="${x.toFixed(1)}" y="${H0 - 4}" text-anchor="middle">${new Date(t).toLocaleTimeString('de-CH', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Zurich' })}</text>`; }).join('');
  const last = hs.at(-1), lab = v => `<text x="${W0 - padR + 4}" y="${(Y(v) + 4).toFixed(1)}" class="sh-v">${Math.round(v)}</text>`;
  const avg = a => a.reduce((x, y) => x + y, 0) / a.length;
  const trend = (() => { const a = hs.slice(0, Math.min(3, hs.length)), b = hs.slice(-3), d = avg(b.map(x => x.w)) - avg(a.map(x => x.w)); return Math.abs(d) < 4 ? 'gleichbleibend' : d > 0 ? `zunehmend (+${Math.round(d)} km/h)` : `abnehmend (${Math.round(d)} km/h)`; })();
  return `<p class="st-hist-h"><b>Letzte ${Math.round(span / 3600000)} Stunden</b> <span>Wind ${trend}</span></p><svg class="st-hist-svg" viewBox="0 0 ${W0} ${H0}" role="img" aria-label="Wind und Böen der letzten Stunden, ${trend}"><defs><linearGradient id="${id}" x1="0" y1="${top}" x2="0" y2="${H0 - bot}" gradientUnits="userSpaceOnUse">${stops}</linearGradient></defs>${ax}<path d="${area}" fill="url(#${id})" opacity=".42"/><path d="${hs.map((x, i) => `${i ? 'L' : 'M'}${X(x.t).toFixed(1)},${Y(x.w).toFixed(1)}`).join(' ')}" fill="none" stroke="url(#${id})" stroke-width="2.4" stroke-linejoin="round"/>${gust}${arrows}${lab(last.w)}${num(last.g) && last.g - last.w >= 3 ? lab(last.g) : ''}</svg><p class="fine sh-key"><span><span class="sh-k a"></span> Mittelwind</span><span><span class="sh-k g"></span> Böen</span><span>Pfeil: wohin der Wind weht</span></p>`;
}
function locate() {
  if (!navigator.geolocation) return toast('Standort wird von diesem Gerät nicht unterstützt');
  navigator.geolocation.getCurrentPosition(pos => {
    if (!initMap()) return;
    const ll = [pos.coords.latitude, pos.coords.longitude];
    if (M.me) M.group.removeLayer(M.me);
    M.me = L.marker(ll, { icon: L.divIcon({ className: '', iconSize: [16, 16], iconAnchor: [8, 8], html: '<div class="mk-me"></div>' }), title: 'Mein Standort' }).addTo(M.map);
    M.map.setView(ll, 12);
  }, err => toast(err.code === 1 ? 'Standortfreigabe verweigert' : 'Standort nicht verfügbar'), { enableHighAccuracy: true, timeout: 10000 });
}

/* ---- Karte ohne Warten (26.12.2026, Lars: «alles schnell, keine Ruckler, gleich viel Detail»).
   Solange niemand die Karte geöffnet hat, holt AFC still die Kacheln genau der ersten Ansicht (gleiche Mitte, gleicher
   Zoom, gleiche Grundkarte). Der Service Worker legt sie auf dem Handy ab (sw.js, afc-karte-1): beim Antippen von «Karte»
   steht sie sofort, in voller Schärfe. Nicht bei «Daten sparen» und nur einmal pro Öffnen. */
const KV = { done: false };
function karteVorladen() {
  if (KV.done || M.map || navigator.connection?.saveData || !navigator.serviceWorker?.controller) return;
  const b = BASES[store.get('base')] || BASES.color;
  if (!b.url.includes('wmts.geo.admin.ch')) return;
  KV.done = true;
  const W = window.innerWidth, H = window.innerHeight;
  const px = (lat, lon, z) => { const s = 256 * 2 ** z, r = Math.sin(lat * Math.PI / 180); return [(lon + 180) / 360 * s, (0.5 - Math.log((1 + r) / (1 - r)) / (4 * Math.PI)) * s]; };
  let at = [46.62, 7.85], z = 10;   // wie regGo('be')
  const h = heim();
  if (h !== 'be') {
    const r = regList().find(x => x.id === h);
    if (!r) return;
    const [a, c] = regBox(r), p0 = px(a[0], a[1], 0), p1 = px(c[0], c[1], 0);
    at = [(a[0] + c[0]) / 2, (a[1] + c[1]) / 2];
    z = Math.max(9, Math.min(18, Math.floor(Math.log2(Math.min(W / Math.abs(p1[0] - p0[0]), H / Math.abs(p1[1] - p0[1]))))));
  }
  const [cx, cy] = px(at[0], at[1], z), urls = [];
  for (let x = Math.floor((cx - W / 2) / 256); x <= Math.floor((cx + W / 2) / 256); x++)
    for (let y = Math.floor((cy - H / 2) / 256); y <= Math.floor((cy + H / 2) / 256); y++)
      urls.push(b.url.replace('{z}', z).replace('{x}', x).replace('{y}', y));
  let i = 0;
  const next = () => { if (M.map || i >= urls.length) return; fetch(urls[i++], { mode: 'cors', credentials: 'omit', priority: 'low' }).catch(() => {}).finally(next); };
  for (let k = 0; k < 3; k++) next();   // drei gleichzeitig, damit nichts anderes warten muss
}
