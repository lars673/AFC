/* ---- Routen 2.0 auf der Karte: Aufgaben mit Wendepunkten (lib/task.js), gerechnet Abschnitt für Abschnitt (planTask in
   lib/route.js). Punkte antippen oder mit dem Finger zeichnen, Ringe ziehen, Höhenprofil, Zeitplan, Kabel, Speichern im
   Konto, Teilen per Link, Export für XCTrack (QR-Code), GPX und SeeYou, Übergabe an AFC Go (store 'goTask').
   Ersetzt den alten A-nach-B-Planer; die Aufrufe routeStart, routeClick, computeRoute, clearRoute bleiben gleich. */
const RT = {
  active: false,            // Antippen auf der Karte setzt Punkte
  task: null,               // { kind, name, pts:[{ lat, lon, r, name, alt }] }
  kind: 'ab', mode: 'safe', layer: null, res: null, req: 0, fields: new Map(), obst: new Map(),
  drawing: false, line: [], lineL: null, id: null, saved: null, dirty: false, region: null
};
const RT_NEED = { ab: 2, hin: 2, dreieck: 3, fai: 3, frei: 0 };      // so viele Punkte braucht die Art, dann wird gerechnet
const RT_RINGS = [200, 400, 1000, 2000, 3000];
const ISSUE_COL = { weak: '#d97706', low: '#dc2626', head: '#7c3aed', land: '#b45309', air: '#c2185b', cable: '#374151' };
const AT = () => window.AFCTask;
const hhmm = h => { if (!num(h)) return '–'; const m = Math.round(h * 60); return `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`; };
const durTxt = h => (h >= 1 ? `${Math.floor(h)} h ${String(Math.round((h % 1) * 60)).padStart(2, '0')} min` : `${Math.round(h * 60)} min`);
const kmTxtR = m => (m / 1000).toFixed(m >= 100000 ? 0 : 1).replace('.', ',') + ' km';
const rtPlaces = () => [...(S.plan?.sites || []).map(s => ({ lat: s.lat, lon: s.lon, name: s.name, alt: s.alt })), ...(S.plan?.landings || []).map(l => ({ lat: l.lat, lon: l.lon, name: l.name, alt: l.alt }))].filter(p => num(p.lat) && num(p.lon));
const rtNewId = () => 'rt-' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);

function routeStart(kind = RT.kind) {
  RT.req++; RT.active = true; RT.kind = kind; RT.task = { kind, pts: [] }; RT.res = null; RT.id = null; RT.dirty = false;
  clearRoute(); rtStopDraw(); drawRoute();
  mapSheet('route');
}
function clearRoute() { if (RT.layer) { M.map.removeLayer(RT.layer); RT.layer = null; } }
function routeOff() {
  RT.active = false; RT.task = RT.res = null; RT.req++; rtStopDraw(); clearRoute(); mapMsg(''); $('#mapSheet').hidden = true;
}
// Escape-Taste (Mac) schliesst die Route, solange kein Dialog offen ist
document.addEventListener('keydown', e => { if (e.key === 'Escape' && RT.task && !document.querySelector('dialog[open]')) { if (RT.drawing) rtStopDraw(); else routeOff(); } });
/** Punkt setzen (Karte, Startplatz, Landeplatz oder Station angetippt). */
function routeClick(ll, alt) {
  if (!RT.task || RT.drawing) return;
  const pts = RT.task.pts, need = RT_NEED[RT.task.kind];
  if (need && pts.length >= need) return;
  const p = [ll.lat, ll.lng], name = nearName(p) || '';
  pts.push({ lat: ll.lat, lon: ll.lng, r: 400, name, ...(num(alt) ? { alt } : {}) });
  haptic?.('select');
  RT.dirty = true;
  if (need && pts.length >= need) { RT.active = false; return rtSetTask(RT.task); }
  drawRoute(); mapSheet('route');
}
/** Aufgabe übernehmen (vereinheitlicht) und rechnen. */
function rtSetTask(t, { fit = true } = {}) {
  RT.noFit = !fit;
  const n = AT().normTask(t);
  if (!n) { RT.task = t; drawRoute(); mapSheet('route'); return; }
  RT.task = n; RT.kind = n.kind;
  drawRoute();
  if (fit && M.map) M.map.fitBounds(L.latLngBounds(n.pts.map(p => [p.lat, p.lon])).pad(0.25), { paddingBottomRight: [20, Math.min(360, ($('#mapSheet')?.offsetHeight || 0) + 40)] });
  computeRoute();
}

/* ---- Rechnen */
/** Region, in deren Fenster alle Punkte liegen (am weitesten innen). Die aktuelle Region zuerst. */
function rtRegion(pts) {
  const list = regList();
  if (!list.length) return REG.id;
  const inside = r => Math.min(...pts.map(p => regIn(r, p.lat, p.lon)));
  const cur = list.find(r => r.id === REG.id);
  if (cur && inside(cur) > 0.04) return cur.id;
  let best = null, v = 0.04;
  for (const r of list) { const w = inside(r); if (w > v) { v = w; best = r.id; } }
  return best;
}
/** Kabel und Hindernisse (BAZL) als Raster: je Zelle die höchste Oberkante m ü. M. */
async function rtObstRaster(F, pts) {
  const lat = pts.map(p => p.lat), lon = pts.map(p => p.lon), q = v => Math.round(v * 20) / 20;
  let b = [q(Math.min(...lat) - 0.06), q(Math.min(...lon) - 0.08), q(Math.max(...lat) + 0.06), q(Math.max(...lon) + 0.08)];
  if (b[2] - b[0] > 1) { const c = (b[0] + b[2]) / 2; b = [c - 0.5, b[1], c + 0.5, b[3]]; }
  if (b[3] - b[1] > 1.5) { const c = (b[1] + b[3]) / 2; b = [b[0], c - 0.75, b[2], c + 0.75]; }
  const key = b.map(v => v.toFixed(2)).join(',') + '|' + F.la0 + ',' + F.lo0 + ',' + F.nx;
  if (RT.obst.has(key)) return RT.obst.get(key);
  const r = await fetch('/api/obstacles?b=' + b.map(v => v.toFixed(2)).join(','));
  if (r.status !== 200) return null;
  const j = await r.json(), N = F.nx * F.ny, top = new Float32Array(N).fill(NaN);
  const put = (la, lo, h) => { const x = Math.round((lo - F.lo0) / F.dlo), y = Math.round((la - F.la0) / F.dla); if (x < 0 || y < 0 || x >= F.nx || y >= F.ny) return; const k = y * F.nx + x; if (!(top[k] >= h)) top[k] = h; };
  for (const it of j.items || []) {
    if (!num(it.top)) continue;
    for (const seg of it.g || []) {
      if (seg.length === 1) { put(seg[0][0], seg[0][1], it.top); continue; }
      for (let i = 1; i < seg.length; i++) {
        const [a, c] = [seg[i - 1], seg[i]], steps = Math.max(1, Math.ceil(AT().dist(a, c) / 120));
        for (let s = 0; s <= steps; s++) put(a[0] + (c[0] - a[0]) * s / steps, a[1] + (c[1] - a[1]) * s / steps, it.top);
      }
    }
  }
  const out = { top, more: !!j.more, items: j.items || [] };
  RT.obst.set(key, out); if (RT.obst.size > 6) RT.obst.delete(RT.obst.keys().next().value);
  return out;
}
async function computeRoute() {
  const t = RT.task && AT().normTask(RT.task);
  if (!t) return;
  const req = ++RT.req, iso = windTimeIso();
  RT.calc = true; mapSheet('route');
  try {
    const reg = rtRegion(t.pts);
    if (!reg) throw new Error('Die Punkte liegen zu weit auseinander für ein Gebiet (rund 80 × 120 km). Teile die Route in zwei Teile.');
    RT.region = reg;
    const g = await thermalGrid(reg), d = await thermalData(iso, reg);
    if (!d) throw new Error('Wetterdaten werden noch geladen, bitte in ein paar Minuten nochmals versuchen');
    const perf = gliderPerf();
    const field = (key, dd) => {
      let F = RT.fields.get(key);
      if (!F) { F = routeField(g, dd, perf.glide); RT.fields.set(key, F); if (RT.fields.size > 16) RT.fields.delete(RT.fields.keys().next().value); }
      return F;
    };
    const F = field(reg + iso + perf.key, d);
    // folgende Stunden (bis 20 Uhr): das Wetter ändert sich während des Flugs mit
    const date = S.plan?.dates?.[S.day], later = [];
    for (let h = W.hour + 1; date && h <= Math.min(20, W.hour + 7); h++) {
      const iso2 = new Date(`${date}T${String(h).padStart(2, '0')}:00:00`).toISOString();
      const d2 = await thermalData(iso2, reg).catch(() => null);
      if (!d2) break;
      later.push(field(reg + iso2 + perf.key, d2));
    }
    if (req !== RT.req) return;
    const p0 = t.pts[0], ga = Math.round((p0.lat - g.la0) / g.dla) * g.nx + Math.round((p0.lon - g.lo0) / g.dlo);
    const [air, ob] = await Promise.all([airRaster(F), rtObstRaster(F, t.pts).catch(() => null)]);
    if (req !== RT.req) return;
    const res = window.AFCRoute.planTask(F, t, { mode: RT.mode, startAlt: num(p0.alt) ? p0.alt : g.elev[ga] ?? null, glide: perf.glide, airspeed: perf.airspeed, later, air, obst: ob?.top || null, startHour: W.hour });
    res.perf = perf; res.laterHours = later.length; res.airOk = !!air; res.airSt = airState(); res.obstOk = !!ob; res.obstMore = !!ob?.more;
    res.startHour = W.hour; res.feld = { la0: F.la0, lo0: F.lo0, dla: F.dla, dlo: F.dlo, nx: F.nx, ny: F.ny };
    res.task = t; res.opt = AT().optimizedDistance(t); res.fai = t.kind === 'fai' || t.kind === 'dreieck' ? AT().faiCheck(t) : null;
    RT.res = res; RT.calc = false; RT.heim = null; mapMsg(''); drawRoute(); mapSheet('route'); syncWindBar();
    if (res.ok && typeof rtHeimweg === 'function') rtHeimweg(res).then(h => { if (req !== RT.req || RT.res !== res) return; RT.heim = h; const sh = $('#mapSheet'); if (!sh.hidden && sh.querySelector('.rt-kv')) { const y = sh.scrollTop; mapSheet('route'); sh.scrollTop = y; } }).catch(() => {});
    if (res.path?.length && !RT.noFit) M.map.fitBounds(L.latLngBounds([...res.path, ...t.pts.map(p => [p.lat, p.lon])]), { paddingTopLeft: [30, 60], paddingBottomRight: [30, Math.min(420, ($('#mapSheet')?.offsetHeight || 0) + 30)] });
    RT.noFit = false;
    haptic?.(res.ok ? 'ok' : 'warn');
  } catch (err) { if (req === RT.req) { RT.calc = false; RT.res = { ok: false, reason: errTxt(err), legs: [] }; mapSheet('route'); } }
}

/* ---- Zeichnen auf der Karte */
const ptLabel = (i, n, closed) => (i === 0 ? 'S' : i === n - 1 ? (closed ? 'S' : 'Z') : String(i));
function drawRoute() {
  if (!M.map) return;
  clearRoute();
  const grp = L.layerGroup(), t = RT.task, pts = t?.pts || [], closed = t && AT().isClosed(t) && pts.length > 2;
  // geplante Linie zwischen den Wendepunkten (fein), darüber die gerechnete Route
  if (pts.length > 1) L.polyline(pts.map(p => [p.lat, p.lon]), { color: '#0d5b78', weight: 2, opacity: 0.55, dashArray: '4 6', interactive: false }).addTo(grp);
  if (RT.res?.path?.length) {
    L.polyline(RT.res.path, { color: '#ffffff', weight: 8, opacity: 0.85, interactive: false, className: 'rt-line rt-halo' }).addTo(grp);
    L.polyline(RT.res.path, { color: RT.res.ok ? '#0d5b78' : '#b45309', weight: 4, interactive: false, className: 'rt-line' }).addTo(grp);
    (RT.res.issues || []).forEach((it, i) => L.marker(it.at, { icon: L.divIcon({ className: '', iconSize: [22, 22], iconAnchor: [11, 11], html: `<div class="rt-issue" style="--c:${ISSUE_COL[it.kind] || '#555'}">${i + 1}</div>` }), title: it.text, keyboard: false }).addTo(grp));
  }
  const last = closed ? pts.length - 1 : pts.length;
  for (let i = 0; i < last; i++) {
    const p = pts[i];
    if (i > 0) L.circle([p.lat, p.lon], { radius: p.r || 400, color: '#0d5b78', weight: 1.5, fillOpacity: 0.08, interactive: false }).addTo(grp);
    const eta = RT.res?.legs?.[i - 1]?.eta;
    const mk = L.marker([p.lat, p.lon], { draggable: true, autoPan: true, keyboard: true, title: (p.name || 'Wendepunkt') + ' (ziehen zum Verschieben)',
      icon: L.divIcon({ className: '', iconSize: [30, 30], iconAnchor: [15, 15], html: `<div class="rt-pin${i === 0 ? ' is-start' : ''}">${ptLabel(i, pts.length, closed)}${num(eta) ? `<small>${hhmm(eta)}</small>` : ''}</div>` }) });
    mk.on('dragstart', () => { RT.req++; haptic?.('tap'); });
    mk.on('dragend', e => {
      const ll = e.target.getLatLng();
      Object.assign(p, { lat: ll.lat, lon: ll.lng, name: nearName([ll.lat, ll.lng]) || '' });
      delete p.alt;
      if (i === 0 && closed) Object.assign(pts[pts.length - 1], { lat: ll.lat, lon: ll.lng, name: p.name });
      RT.dirty = true;
      if (i === 0) { const s = (S.plan?.sites || []).find(x => AT().dist(x, p) < 300); if (s) p.alt = s.alt; }
      rtSetTask(RT.task, { fit: false });
    });
    mk.addTo(grp);
  }
  RT.layer = grp.addTo(M.map);
}

/* Mit dem Finger eine Linie ziehen: daraus macht AFC Wendepunkte (sketchToTask) */
function rtStartDraw() {
  if (!M.map) return;
  RT.drawing = true; RT.active = false; RT.line = [];
  M.map.dragging.disable(); M.map.getContainer().classList.add('rt-drawing');
  mapMsg('Zeichne die Route mit dem Finger. Endet sie beim Start, wird es eine Runde.');
  const el = M.map.getContainer();
  const at = e => M.map.mouseEventToLatLng(e);
  const down = e => { if (!RT.drawing) return; e.preventDefault(); el.setPointerCapture?.(e.pointerId); RT.line = [[at(e).lat, at(e).lng]]; RT.lineL?.remove(); RT.lineL = L.polyline(RT.line, { color: '#0d5b78', weight: 5, opacity: 0.8, interactive: false }).addTo(M.map); };
  const move = e => { if (!RT.drawing || !RT.lineL) return; const ll = at(e), lastP = RT.line[RT.line.length - 1]; if (AT().dist(lastP, [ll.lat, ll.lng]) < 60) return; RT.line.push([ll.lat, ll.lng]); RT.lineL.addLatLng(ll); };
  const up = () => {
    if (!RT.drawing || !RT.lineL) return;
    const t = AT().sketchToTask(RT.line, rtPlaces());
    rtStopDraw();
    if (!t) { mapMsg('Die Linie ist zu kurz. Nochmals zeichnen oder Punkte antippen.'); setTimeout(() => mapMsg(''), 4000); mapSheet('route'); return; }
    const s0 = (S.plan?.sites || []).find(x => AT().dist(x, t.pts[0]) < 300);
    if (s0) t.pts[0].alt = s0.alt;
    RT.dirty = true; haptic?.('ok');
    rtSetTask(t);
  };
  RT.drawFns = { down, move, up };
  el.addEventListener('pointerdown', down); el.addEventListener('pointermove', move); el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
  mapSheet('route');
}
function rtStopDraw() {
  if (!RT.drawFns || !M.map) { RT.drawing = false; return; }
  const el = M.map.getContainer(), f = RT.drawFns;
  el.removeEventListener('pointerdown', f.down); el.removeEventListener('pointermove', f.move); el.removeEventListener('pointerup', f.up); el.removeEventListener('pointercancel', f.up);
  RT.drawFns = null; RT.drawing = false; RT.lineL?.remove(); RT.lineL = null;
  M.map.dragging.enable(); el.classList.remove('rt-drawing'); mapMsg('');
}

/* ---- Höhenprofil (SVG): Gelände, Flughöhe, Thermik-Obergrenze, Luftraum-Untergrenze, Kabel */
function rtProfileSvg(prof) {
  if (!prof?.length || prof.length < 2) return '';
  const W0 = 640, H0 = 170, pl = 38, pr = 8, pt = 10, pb = 22, maxKm = Math.max(prof[prof.length - 1].km, 0.5);
  prof = prof.map(p => ({ ...p, top: num(p.top) && p.top > p.ground + 50 ? p.top : null }));   // Thermik nur, wo sie über dem Gelände liegt
  let lo = Math.min(...prof.flatMap(p => [p.ground, p.h].filter(num))), hi = Math.max(...prof.flatMap(p => [p.h, p.ground].filter(num)));
  hi = Math.max(hi, Math.min(hi + 800, Math.max(...prof.map(p => p.top).filter(num), -Infinity)));   // Thermik zeigen, aber das Profil nicht flachdrücken
  lo = Math.max(0, Math.floor((lo - 100) / 100) * 100); hi = Math.ceil((hi + 150) / 100) * 100;   // eng um Gelände und Flughöhe, nicht ab 0 m
  const span = hi - lo, tstep = span > 3000 ? 1000 : span > 1400 ? 500 : span > 600 ? 200 : 100;
  const x = km => pl + (km / maxKm) * (W0 - pl - pr), y = m => pt + (1 - (m - lo) / (hi - lo)) * (H0 - pt - pb);
  const line = key => prof.map((p, i) => (num(p[key]) ? `${i && num(prof[i - 1][key]) ? 'L' : 'M'}${x(p.km).toFixed(1)},${y(Math.min(p[key], hi)).toFixed(1)}` : '')).join('');
  const ground = `M${x(0)},${y(lo)}` + prof.map(p => `L${x(p.km).toFixed(1)},${y(p.ground).toFixed(1)}`).join('') + `L${x(prof[prof.length - 1].km)},${y(lo)}Z`;
  // Luftraum: rote Fläche von der Untergrenze nach oben
  let air = '';
  for (let i = 1; i < prof.length; i++) { const a = prof[i - 1], b = prof[i]; if (num(a.air) && num(b.air)) air += `M${x(a.km).toFixed(1)},${y(Math.min(hi, a.air)).toFixed(1)}L${x(b.km).toFixed(1)},${y(Math.min(hi, b.air)).toFixed(1)}L${x(b.km).toFixed(1)},${pt}L${x(a.km).toFixed(1)},${pt}Z`; }
  const cables = prof.filter(p => num(p.obst)).map(p => `<line x1="${x(p.km).toFixed(1)}" x2="${x(p.km).toFixed(1)}" y1="${y(p.ground).toFixed(1)}" y2="${y(p.obst).toFixed(1)}" class="rp-cab"/>`).join('');
  const ticks = []; for (let m = Math.ceil(lo / tstep) * tstep; m <= hi; m += tstep) ticks.push(`<text x="${pl - 4}" y="${y(m) + 4}" text-anchor="end">${m}</text><line x1="${pl}" x2="${W0 - pr}" y1="${y(m)}" y2="${y(m)}" class="rp-grid"/>`);
  const step = maxKm > 60 ? 20 : maxKm > 25 ? 10 : maxKm > 8 ? 5 : maxKm > 3 ? 1 : 0.5, kt = [];
  for (let k = 0; k <= maxKm; k += step) kt.push(`<text x="${x(k)}" y="${H0 - 6}" text-anchor="middle">${String(Math.round(k * 10) / 10).replace('.', ',')} km</text>`);
  // Wendepunkte als feine senkrechte Linien
  const legEnds = []; for (let i = 1; i < prof.length; i++) if (prof[i].leg !== prof[i - 1].leg) legEnds.push(prof[i - 1].km);
  const tps = legEnds.map((k, i) => `<line x1="${x(k)}" x2="${x(k)}" y1="${pt}" y2="${H0 - pb}" class="rp-tp"/><text x="${x(k) + 3}" y="${pt + 10}" class="rp-tpt">${i + 1}</text>`).join('');
  return `<figure class="rt-prof"><svg viewBox="0 0 ${W0} ${H0}" role="img" aria-label="Höhenprofil der Route: Gelände, Flughöhe, Thermik und Lufträume">
    ${ticks.join('')}<path d="${air}" class="rp-air"/><path d="${ground}" class="rp-ground"/>${cables}<path d="${line('top')}" class="rp-top"/>${tps}<path d="${line('h')}" class="rp-h"/>${kt.join('')}</svg>
    <figcaption><i class="rp-k-h"></i>Flughöhe <i class="rp-k-top"></i>Thermik bis <i class="rp-k-air"></i>Luftraum <i class="rp-k-cab"></i>Kabel</figcaption></figure>`;
}

/* ---- Blatt unten */
function routeSheetHtml() {
  const t = RT.task, pts = t?.pts || [], K = AT().TASK_KINDS, need = RT_NEED[t?.kind || 'ab'];
  const kinds = `<div class="seg rt-kinds" role="group" aria-label="Art der Route">${Object.entries(K).map(([k, v]) => `<button type="button" data-act="rtkind" data-v="${k}" aria-pressed="${(t?.kind || RT.kind) === k}">${v.short}</button>`).join('')}</div>`;
  const modes = `<div class="seg" role="group" aria-label="Rechnen">${Object.entries(window.AFCRoute.ROUTE_MODES).map(([k, m]) => `<button type="button" data-act="rtmode" data-v="${k}" aria-pressed="${RT.mode === k}">${m.label}</button>`).join('')}</div>`;
  const close = `<button class="btn sec" type="button" data-act="routeoff">Schliessen</button>`;
  const res = RT.res;
  // noch beim Setzen der Punkte
  if (!res && !RT.calc) {
    const left = need ? need - pts.length : null;
    const hint = RT.drawing ? 'Zeichne jetzt mit dem Finger auf der Karte.'
      : !pts.length ? 'Tippe auf den Startplatz (oder irgendwo auf die Karte). Oder zeichne die ganze Route mit dem Finger.'
      : left > 1 ? `Noch ${left} Punkte antippen${t.kind === 'hin' ? ' (Wendepunkt)' : ''}.` : left === 1 ? `Noch 1 Punkt antippen${t.kind === 'hin' ? ' (Wendepunkt)' : ''}.` : 'Weitere Wendepunkte antippen, dann «Rechnen».';
    return `<div class="sheet-top"><div><h3>Route planen</h3><p class="fine" style="margin:0">${dayName(S.day)}, Start ${W.hour} Uhr · Uhrzeit mit dem Regler unten ändern</p></div><button class="x-btn rt-x" type="button" data-act="routeoff" aria-label="Route schliessen">×</button></div>
      ${kinds}<p class="rt-hint">${esc(hint)}</p>${rtPointList()}
      <div class="sheet-act"><button class="btn" type="button" data-act="rtdraw" aria-pressed="${RT.drawing}">${RT.drawing ? 'Zeichnen abbrechen' : 'Mit dem Finger zeichnen'}</button>
      ${t?.kind === 'frei' && pts.length >= 2 ? '<button class="btn" type="button" data-act="rtcalc">Rechnen</button>' : ''}
      <button class="btn sec" type="button" data-act="rtsuggest">Was liegt heute drin?</button><button class="btn sec" type="button" data-act="rtmine">Meine Routen</button>${close}</div>`;
  }
  const name = t?.name || AT().normTask(t)?.name || 'Route';
  const head = `<div class="sheet-top"><div><h3>${esc(name)}</h3><p class="fine" style="margin:0">${esc(K[t?.kind]?.label || '')} · ${dayName(S.day)}, Start ${W.hour} Uhr${RT.region && RT.region !== REG.id ? ' · ' + esc(regName(RT.region)) : ''}</p></div><button class="x-btn rt-x" type="button" data-act="routeoff" aria-label="Route schliessen">×</button></div>`;
  if (RT.calc && !res) return `${head}<p class="rt-hint" aria-live="polite">Route wird gerechnet …</p>${kinds}${rtPointList()}`;
  if (!res.ok) {
    return `${head}${RT.calc ? '<p class="rt-hint">Wird neu gerechnet …</p>' : ''}<p class="rt-fail">${esc(res.reason || 'Keine Route gefunden')}</p>
      ${res.legs?.length ? rtLegs(res) : ''}<p class="fine">Tipp: Wendepunkt näher an die Thermik ziehen, früher starten (Regler unten) oder «Schnell» wählen.</p>
      ${modes}${kinds}${rtPointList()}<div class="sheet-act"><button class="btn sec" type="button" data-act="rtdraw">Neu zeichnen</button>${close}</div>`;
  }
  const opt = res.opt, fai = res.fai;
  return `${head}${RT.calc ? '<p class="rt-hint" aria-live="polite">Wird neu gerechnet …</p>' : ''}
    <div class="kv rt-kv"><div><b>${kmTxtR(opt.m)}</b><span>${t.pts.length > 2 ? 'Aufgabe (über die Ringe)' : 'Strecke'}${fai ? ' · ' + esc(fai.ok ? 'FAI' : 'kein FAI') : ''}</span></div>
      <div><b>${durTxt(res.hours)}</b><span>Flugzeit · ${res.distKm} km geflogen</span></div>
      <div><b>${hhmm(res.landHour)}</b><span>Ankunft am Ziel</span></div>
      <div><b>${res.climbs ? res.climbs + '×' : 'Gleitflug'}</b><span>${res.climbs ? 'Thermik nötig' : 'ohne Thermik möglich'}</span></div></div>
    ${rtProfileSvg(res.profile)}
    <button class="btn sec rt-sn" type="button" data-act="rtschnitt">Seitenansicht: Wind, Lee und Wolken</button>
    ${rtLegs(res)}
    ${typeof rtHeimHtml === 'function' ? rtHeimHtml(RT.heim, res) : ''}
    ${res.issues.length ? `<h3 class="why-h">Darauf achten</h3><ol class="rt-issues">${res.issues.map(i => `<li style="--c:${ISSUE_COL[i.kind] || '#555'}">${esc(i.text)}</li>`).join('')}</ol>` : '<p>Keine kritischen Stellen: Thermik, Arbeitshöhe, Wind, Kabel und Landeplätze passen auf der ganzen Strecke.</p>'}
    ${fai && !fai.ok && t.kind === 'fai' ? `<p class="fine">${esc(fai.text)}.</p>` : ''}
    ${modes}
    <div class="sheet-act rt-act"><button class="btn" type="button" data-act="rtgo">In AFC Go fliegen</button><button class="btn sec" type="button" data-act="rtsave">${RT.id && !RT.dirty ? 'Gespeichert' : 'Speichern'}</button><button class="btn sec" type="button" data-act="rtshare">Teilen</button><button class="btn sec" type="button" data-act="rtexport">Für XCTrack und Co.</button>${close}</div>
    <details class="rt-more"><summary>Wendepunkte bearbeiten</summary>${kinds}${rtPointList(true)}</details>
    <p class="fine">${RT.mode === 'safe' ? 'Sicher: bleibt bei Thermik, 200 m über dem Gelände, 100 m über Kabeln und mit Landeplatz im Gleitbereich (300 m Reserve).' : 'Schnell: kürzeste Flugzeit, nimmt schwächere Abschnitte in Kauf.'} Gerechnet mit ${esc(window.AFCPilot?.GLIDERS?.[res.perf.key] || 'EN-B')} (Gleitzahl ${res.perf.glide}, ${res.perf.airspeed} km/h)${store.get('pilot')?.glider ? '' : ', Schirm im Profil ändern'}. ${res.laterHours ? `Wetter bis ${W.hour + res.laterHours} Uhr berücksichtigt.` : 'Wetter einer Stunde.'} ${res.airOk ? `${res.airSt.state === 'ok' ? 'Lufträume (SHV) sind berücksichtigt' : '<b>Lufträume (SHV) sind ' + esc(res.airSt.text) + '</b>'}. ${NICHT_ENTHALTEN()}` : '<b>Lufträume fehlen in dieser Route</b>: nicht als frei verstehen, vor dem Flug selbst prüfen.'} ${res.obstOk ? `Kabel und Hindernisse (BAZL, nur meldepflichtige) sind eingerechnet${res.obstMore ? ', in sehr dichten Gebieten nicht alle' : ''}.` : '<b>Kabel fehlen in dieser Rechnung.</b>'} Die Route ist eine Planung, kein Fluginstrument. ${window.AFCLuft?.dabsZeile() || ''}</p>`;
}
function rtLegs(res) {
  if (!res.legs?.length) return '';
  return `<ol class="rt-legs">${res.legs.map((l, i) => `<li class="${l.ok ? '' : 'is-bad'}"><span class="rt-l-t">${l.ok ? hhmm(l.eta) : '–'}</span><span class="rt-l-n"><b>${esc(l.to)}</b><small>${l.ok ? `${l.distKm} km · ${durTxt(l.hours)} · ${l.arriveAgl} m über Grund` : esc(l.reason || 'nicht machbar')}</small></span></li>`).join('')}</ol>`;
}
function rtPointList(edit = false) {
  const pts = RT.task?.pts || [];
  if (!pts.length) return '';
  const closed = AT().isClosed(RT.task) && pts.length > 2, n = closed ? pts.length - 1 : pts.length;
  return `<ol class="rt-pts">${pts.slice(0, n).map((p, i) => `<li><span class="rt-pin sm${i === 0 ? ' is-start' : ''}">${ptLabel(i, pts.length, closed)}</span><span class="rt-p-n">${esc(p.name || (i === 0 ? 'Start' : 'Punkt ' + i))}</span>
    ${i > 0 ? `<button type="button" class="chip" data-act="rtring" data-i="${i}" aria-label="Ring ändern">Ring ${p.r >= 1000 ? (p.r / 1000).toString().replace('.', ',') + ' km' : p.r + ' m'}</button>` : ''}
    <button type="button" class="x-btn" data-act="rtdel" data-i="${i}" aria-label="Punkt entfernen">×</button></li>`).join('')}</ol>
    ${edit || (RT.task?.kind === 'frei') ? '<p class="fine">Punkte auf der Karte ziehen zum Verschieben.' + (RT.task?.kind === 'frei' ? ' <button type="button" class="linkish" data-act="rtadd">Punkt hinzufügen</button>' : '') + '</p>' : ''}`;
}

/* ---- Aktionen (aus app-aktionen.js) */
function rtAction(act, b) {
  const t = RT.task;
  switch (act) {
    case 'rtkind': {
      const k = b.dataset.v;
      RT.kind = k;
      if (!t || t.pts.length < 2) { RT.task = { kind: k, pts: (t?.pts || []).slice(0, 1) }; RT.active = true; RT.res = null; drawRoute(); mapSheet('route'); return; }
      // Art wechseln: Punkte behalten, wo es passt
      const start = t.pts[0];
      if (k === 'ab') return rtSetTask({ kind: k, pts: [start, t.pts[AT().isClosed(t) ? 1 : t.pts.length - 1]] });
      if (k === 'hin') return rtSetTask({ kind: k, pts: [start, t.pts[1]] });
      if (k === 'frei') return rtSetTask({ kind: k, pts: t.pts });
      const inner = t.pts.slice(1, AT().isClosed(t) ? -1 : undefined);
      if (inner.length >= 2) return rtSetTask({ kind: k, pts: [start, inner[0], inner[inner.length - 1]] });
      // aus einem Punkt ein Dreieck in dieselbe Richtung
      const d = AT().dist(start, inner[0]) / 1000, deg = AT().brg(start, inner[0]);
      return rtSetTask({ ...AT().shapeTask(k, start, deg, Math.max(5, d)), kind: k });
    }
    case 'rtmode': RT.mode = b.dataset.v; computeRoute(); return;
    case 'rtdraw': if (RT.drawing) { rtStopDraw(); RT.active = true; mapSheet('route'); } else { RT.res = null; RT.task = { kind: RT.kind, pts: [] }; clearRoute(); rtStartDraw(); } return;
    case 'rtcalc': RT.active = false; return rtSetTask(t);
    case 'rtadd': RT.active = true; RT.res = null; mapMsg('Tippe auf die Karte für den nächsten Wendepunkt'); setTimeout(() => mapMsg(''), 4000); mapSheet('route'); return;
    case 'rtdel': {
      const i = +b.dataset.i, inner = AT().isClosed(t) && t.pts.length > 2 ? t.pts.slice(0, -1) : t.pts.slice();
      inner.splice(i, 1);
      t.pts = inner; RT.res = null; RT.dirty = true;
      if (inner.length >= Math.max(2, RT_NEED[t.kind] || 2)) return rtSetTask(t, { fit: false });
      RT.active = true; drawRoute(); mapSheet('route'); return;
    }
    case 'rtring': { const p = t.pts[+b.dataset.i]; p.r = RT_RINGS[(RT_RINGS.indexOf(p.r) + 1) % RT_RINGS.length]; RT.dirty = true; return rtSetTask(t, { fit: false }); }
    case 'rtgo': return rtToGo();
    case 'rtsave': return rtSave();
    case 'rtshare': return rtShare();
    case 'rtexport': return rtExport();
    case 'rtdl': return rtDownload(b.dataset.v);
    case 'rtcopy': navigator.clipboard?.writeText(AT().toXctskQr(RT.task)).then(() => toast('Code kopiert'), () => toast('Kopieren ging nicht')); return;
    case 'rtmine': return rtMine();
    case 'rtload': { const it = RT.saved?.find(x => x.id === b.dataset.id); if (it) { closeDlg($('#msgDlg')); RT.id = it.id; RT.dirty = false; RT.active = false; rtSetTask(it); } return; }
    case 'rtrm': return rtRemove(b.dataset.id);
    case 'rtsuggest': return rtSuggest();
    case 'rtpick': { const s = RT.sugg?.[+b.dataset.i]; if (s) { RT.id = null; RT.dirty = true; RT.active = false; rtSetTask(s.task); } return; }
  }
}

/** An AFC Go übergeben: die Flugkarte zeigt die Ringe, den nächsten Wendepunkt und die Ankunftshöhe. */
function rtToGo() {
  const t = AT().normTask(RT.task);
  if (!t) return;
  store.set('goTask', { ...t, plan: RT.res?.ok ? { startHour: W.hour, date: S.plan?.dates?.[S.day] || null, legs: RT.res.legs.map(l => ({ to: l.to, eta: l.eta, arriveAgl: l.arriveAgl })), landHour: RT.res.landHour } : null, at: new Date().toISOString() });
  haptic?.('ok');
  toast('Route ist in AFC Go. Beim nächsten Flug zeigt die Flugkarte die Wendepunkte.');
}
async function rtSave() {
  const t = AT().normTask(RT.task);
  if (!t) return;
  if (!ME.user) { toast('Zum Speichern bitte anmelden'); return; }
  RT.id ||= rtNewId();
  try {
    const r = await fetch('/api/me/routen/' + RT.id, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(t) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || 'HTTP ' + r.status);
    RT.task = { ...RT.task, name: j.name }; RT.dirty = false; RT.saved = null;
    toast('Route gespeichert'); haptic?.('ok'); mapSheet('route');
  } catch (e) { toast('Speichern ging nicht: ' + errTxt(e)); }
}
async function rtMine() {
  if (!ME.user) { toast('Gespeicherte Routen gibt es mit einem Konto'); return; }
  let items = [];
  try { const r = await fetch('/api/me/routen', { cache: 'no-store' }); items = (await r.json()).items || []; } catch (e) { toast(errTxt(e)); return; }
  RT.saved = items;
  dlg('#msgDlg', `<div class="dlg-in">${dlgHead('Meine Routen')}
    ${items.length ? `<div class="sheet-list">${items.map(it => { const o = AT().optimizedDistance(it); return `<div class="rt-mine"><button type="button" class="sheet-row" data-act="rtload" data-id="${esc(it.id)}"><span><b>${esc(it.name)}</b><small>${esc(AT().TASK_KINDS[it.kind]?.label || '')} · ${kmTxtR(o.m)}</small></span></button><button type="button" class="x-btn" data-act="rtrm" data-id="${esc(it.id)}" aria-label="${esc(it.name)} löschen">×</button></div>`; }).join('')}</div>` : '<p>Noch keine Routen gespeichert. Plane eine Route und tippe auf «Speichern».</p>'}
    <div class="btn-row"><button class="btn sec" type="button" data-act="closemsg">Schliessen</button></div></div>`);
}
async function rtRemove(id) {
  try { await fetch('/api/me/routen/' + encodeURIComponent(id), { method: 'DELETE' }); } catch { /* unten neu laden */ }
  if (RT.id === id) RT.id = null;
  rtMine();
}
function rtLink() { return `${location.origin}/?route=${encodeURIComponent(AT().encodeTask(RT.task))}`; }
async function rtShare() {
  const t = AT().normTask(RT.task), url = rtLink();
  const text = `${t.name}: ${kmTxtR(AT().optimizedDistance(t).m)}${RT.res?.ok ? `, ca. ${durTxt(RT.res.hours)}` : ''} (AFC)`;
  try {
    if (navigator.share) { await navigator.share({ title: t.name, text, url }); return; }
    await navigator.clipboard.writeText(url); toast('Link kopiert');
  } catch (e) { if (e?.name !== 'AbortError') toast('Teilen ging nicht'); }
}
async function rtExport() {
  const code = AT().toXctskQr(RT.task);
  let qr = '';
  try { const q = (await loadQr())(0, 'L'); q.addData(code); q.make(); qr = q.createImgTag(4, 8, 'QR-Code der Route für XCTrack, SeeYou Navigator und FlySkyHy'); } catch { /* ohne QR: Dateien reichen */ }
  dlg('#msgDlg', `<div class="dlg-in">${dlgHead('Route fürs Fluginstrument')}
    ${qr ? `<div class="rt-qr">${qr}</div><p class="fine">Mit XCTrack, SeeYou Navigator oder FlySkyHy scannen (Aufgabe › QR-Code). Wendepunkte mit Ring, Start und Ziel.</p>` : ''}
    <div class="btn-row rt-dl"><button class="btn sec" type="button" data-act="rtdl" data-v="xctsk">XCTrack (.xctsk)</button><button class="btn sec" type="button" data-act="rtdl" data-v="gpx">GPX</button><button class="btn sec" type="button" data-act="rtdl" data-v="cup">SeeYou (.cup)</button><button class="btn sec" type="button" data-act="rtcopy">Code kopieren</button></div>
    <div class="btn-row"><button class="btn sec" type="button" data-act="closemsg">Schliessen</button></div></div>`);
}
function rtDownload(kind) {
  const t = AT().normTask(RT.task), base = t.name.replace(/[^\wäöüÄÖÜ -]+/g, '').replace(/\s+/g, '-').slice(0, 40) || 'route';
  const [txt, type] = kind === 'gpx' ? [AT().toGpx(t), 'application/gpx+xml'] : kind === 'cup' ? [AT().toCup(t), 'text/plain'] : [JSON.stringify(AT().toXctsk(t), null, 2), 'application/xctsk'];
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([txt], { type })); a.download = `${base}.${kind}`;
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 3000);
}

/* ---- «Was liegt heute drin?»: Runden ab dem Startplatz in alle Richtungen prüfen, die grössten sicheren zeigen */
async function rtSuggest() {
  const p0 = RT.task?.pts?.[0] || (() => { const fav = store.get('fav') || []; const s = (S.plan?.sites || []).find(x => fav.includes(x.id)) || (S.plan?.sites || [])[0]; return s && { lat: s.lat, lon: s.lon, name: s.name, alt: s.alt }; })();
  if (!p0) return;
  const req = ++RT.req;
  RT.calc = true; RT.res = null; RT.task = { kind: 'fai', pts: [p0] }; drawRoute();
  $('#mapSheet').hidden = false;
  $('#mapSheet').innerHTML = `<div class="sheet-top"><div><h3>Was liegt heute drin?</h3><p class="fine" style="margin:0">ab ${esc(p0.name || 'Start')} · ${dayName(S.day)}, Start ${W.hour} Uhr</p></div></div><p class="rt-hint" aria-live="polite">AFC rechnet Runden in alle Richtungen …</p>`;
  try {
    const reg = rtRegion([p0]), g = await thermalGrid(reg), d = await thermalData(windTimeIso(), reg);
    if (!d) throw new Error('Wetterdaten werden noch geladen');
    const perf = gliderPerf(), date = S.plan?.dates?.[S.day], later = [], F = routeField(g, d, perf.glide);
    for (let h = W.hour + 1; date && h <= Math.min(20, W.hour + 7); h++) { const d2 = await thermalData(new Date(`${date}T${String(h).padStart(2, '0')}:00:00`).toISOString(), reg).catch(() => null); if (!d2) break; later.push(routeField(g, d2, perf.glide)); }
    const air = await airRaster(F), ga = Math.round((p0.lat - g.la0) / g.dla) * g.nx + Math.round((p0.lon - g.lo0) / g.dlo);
    const startAlt = num(p0.alt) ? p0.alt : g.elev[ga];
    const out = [];
    // Kandidaten: FAI-Dreiecke und Hin-und-zurück in 12 Richtungen, Grösse wachsend; je Richtung die grösste, die aufgeht
    const sizes = [6, 10, 15, 20, 28, 36, 45, 56, 70];
    for (const kind of ['fai', 'hin']) for (let deg = 0; deg < 360; deg += 30) {
      let best = null;
      for (const km of sizes) {
        if (req !== RT.req) return;
        const t = AT().shapeTask(kind, p0, deg, kind === 'hin' ? km * 1.4 : km);
        if (rtRegion(t.pts) !== reg) break;
        const r = window.AFCRoute.planTask(F, t, { mode: 'safe', startAlt, glide: perf.glide, airspeed: perf.airspeed, later, air, startHour: W.hour });
        if (!r.ok || r.landHour > Math.min(19, W.hour + later.length + 0.5) || r.issues.some(i => i.kind === 'low' || i.kind === 'air')) break;
        best = { task: t, res: r, km: AT().optimizedDistance(t).m / 1000 };
      }
      if (best) out.push(best);
      await new Promise(r => setTimeout(r, 0));   // Bildschirm bleibt flüssig
    }
    if (req !== RT.req) return;
    out.sort((a, b) => b.km - a.km);
    RT.sugg = out.slice(0, 5); RT.calc = false;
    $('#mapSheet').innerHTML = `<div class="sheet-top"><div><h3>Was liegt heute drin?</h3><p class="fine" style="margin:0">ab ${esc(p0.name || 'Start')} · ${dayName(S.day)}, Start ${W.hour} Uhr · Modus Sicher</p></div></div>
      ${RT.sugg.length ? `<div class="sheet-list">${RT.sugg.map((s, i) => `<button type="button" class="sheet-row" data-act="rtpick" data-i="${i}"><span><b>${esc(AT().TASK_KINDS[s.task.kind].label)} ${Math.round(s.km)} km</b><small>Richtung ${esc(['Nord', 'Nordost', 'Nordost', 'Ost', 'Südost', 'Südost', 'Süd', 'Südwest', 'Südwest', 'West', 'Nordwest', 'Nordwest'][Math.round(AT().brg(p0, s.task.pts[1]) / 30) % 12])} · ${durTxt(s.res.hours)} · zurück um ${hhmm(s.res.landHour)}</small></span></button>`).join('')}</div>
        <p class="fine">Gerechnet mit Thermik, Wind, Lufträumen und Landeplätzen der gewählten Stunde. Antippen, dann Punkte verschieben.</p>`
        : '<p>Heute geht ab hier keine sichere Runde auf. Ein Abgleiter oder ein anderer Startplatz ist besser.</p>'}
      <div class="sheet-act"><button class="btn sec" type="button" data-act="route">Selbst planen</button><button class="btn sec" type="button" data-act="routeoff">Schliessen</button></div>`;
  } catch (e) { if (req === RT.req) { RT.calc = false; mapMsg('Vorschlag: ' + errTxt(e)); setTimeout(() => mapMsg(''), 6000); } }
}

/** Link mit Route (?route=...) öffnet die Karte mit dieser Route. */
function rtFromUrl() {
  const q = new URLSearchParams(location.search).get('route');
  if (!q) return;
  const t = AT()?.decodeTask(q);
  history.replaceState(null, '', location.pathname);
  if (!t) return;
  const go = () => { if (!S.plan || !M.map) return setTimeout(go, 400); RT.id = null; RT.dirty = true; RT.active = false; rtSetTask(t); };
  setTab(RUHIG() ? 'decide' : 'map'); setTimeout(go, 300);
}
