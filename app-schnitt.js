/* ---- Seitenansicht: senkrechter Schnitt durch die Luft entlang der gerechneten Route (lib/schnitt.js). Baut auf dem auf, was
   der Routenplaner schon geladen hat: Gelände, Wind in drei Höhen, Thermik, Lufträume, Kabel, Flughöhe; dazu die Wolken aus
   ICON-CH1. Nur Anzeige, der Score bleibt unverändert. */
'use strict';
const SN = { req: 0, res: null, reg: null, g: null, pts: null, hours: [], hour: null, tap: null, top: null, air: null, kabel: null, wolken: new Map(), laedt: false, geo: null };
const SNX = () => window.AFCSchnitt;

/** Wolken einer Stunde für die Region der Route: Schicht aus ICON-CH1 oder null, wenn es für diese Stunde keine gibt. */
async function snWolken(iso, reg) {
  const k = reg + iso, c = SN.wolken.get(k);
  if (c && Date.now() - c.at < 10 * 60000) return c.d;
  try {
    const r = await fetch('/api/wolken3d?t=' + encodeURIComponent(iso) + regQ(reg)), j = r.status === 200 ? await r.json() : null, d = Array.isArray(j?.base) ? j : null;
    if (d || r.status === 404) { SN.wolken.set(k, { at: Date.now(), d }); if (SN.wolken.size > 40) SN.wolken.delete(SN.wolken.keys().next().value); }
    return d;
  } catch { return null; }
}
/** Datenquellen einer Stunde für lib/schnitt.js. d: Antwort von /api/thermal, w3: Wolken aus ICON-CH1 */
function snQuelle(g, d, w3) {
  const imRaster = (r, lat, lon) => lat >= r.la0 - r.dla && lon >= r.lo0 - r.dlo && lat <= r.la0 + r.ny * r.dla && lon <= r.lo0 + r.nx * r.dlo;
  const zelle = (lat, lon) => { const x = Math.round((lon - g.lo0) / g.dlo), y = Math.round((lat - g.la0) / g.dla); return x < 0 || y < 0 || x >= g.nx || y >= g.ny ? -1 : y * g.nx + x; };
  const { WIND_MODELL, WIND_ENDE } = SNX();
  return {
    terrain: (lat, lon) => { const k = zelle(lat, lon); return k < 0 ? null : g.elev[k]; },
    wind(lat, lon) {
      if (!d || !imRaster(d.grid, lat, lon)) return null;
      const lv = windLevels(d, lat, lon);
      return z => {
        // Fehlt eine der Höhen, zwischen denen gerechnet wird, gibt es dort keinen Wind statt eines geratenen
        if (z > WIND_ENDE || (z < 1950 && !lv[0]) || (z > 1200 && !lv[1]) || (z > 1950 && !lv[2])) return null;
        const w = windMix(lv, z);
        return w ? { u: w[0], v: w[1], est: z > WIND_MODELL } : null;
      };
    },
    therm(lat, lon) {
      if (!d || !imRaster(d.grid, lat, lon)) return null;
      const top = fieldAt(d, d.top, lat, lon), wstar = fieldAt(d, d.wstar, lat, lon);
      if (top == null || wstar == null) return null;
      // die besten Stellen rundherum zählen, wie im Routenplaner (routeField)
      const v = []; for (const [a, b] of [[-0.5, -0.5], [-0.5, 0.5], [0.5, -0.5], [0.5, 0.5]]) { const la = lat + a * g.dla, lo = lon + b * g.dlo, k = zelle(la, lo); if (k >= 0) v.push(thermalCell(d, g, k, la, lo).v); }
      v.sort((a, b) => b - a);
      return { top, wstar, q: v.length > 1 ? (v[0] + v[1]) / 2 : v[0] || 0 };
    },
    wolke(lat, lon) {
      if (w3 && imRaster(w3.grid, lat, lon)) {
        const G = w3.grid, x = Math.min(G.nx - 1, Math.max(0, Math.round((lon - G.lo0) / G.dlo))), y = Math.min(G.ny - 1, Math.max(0, Math.round((lat - G.la0) / G.dla))), k = y * G.nx + x;
        return w3.base[k] == null || !(w3.cov[k] > 0) ? false : { base: w3.base[k], top: w3.top[k], cov: w3.cov[k] };
      }
      const b = d?.cloud?.base ? fieldAt(d, d.cloud.base, lat, lon) : null;   // nur geschätzt aus Temperatur und Feuchte am Boden
      return b == null ? null : { base: b, est: true };
    },
    luft: (lat, lon, ground) => (SN.air ? window.AFCAir.airspaceAt(SN.air, lat, lon, ground).filter(a => a.kind === 'block' || a.kind === 'warn').map(a => ({ lo: window.AFCAir.limitMsl(a.lo, ground), hi: window.AFCAir.limitMsl(a.hi, ground), name: a.name, kind: a.kind, ref: a.lo.ref })) : null),
    grenzen: SNX().GRENZEN[S.level] || SNX().GRENZEN.normal
  };
}
/** Kabel und Seilbahnen, welche die Route an Start und Landung (erste und letzte 1,5 km) auf höchstens 300 m kommen. */
function snKabel(items, pts) {
  const max = pts[pts.length - 1].km, out = [];
  for (const ende of [0, 1]) {
    const P = pts.filter(p => (ende ? p.km >= max - 1.5 : p.km <= 1.5)), nah = [];
    const la0 = Math.min(...P.map(p => p.lat)) - 0.004, la1 = Math.max(...P.map(p => p.lat)) + 0.004, lo0 = Math.min(...P.map(p => p.lon)) - 0.006, lo1 = Math.max(...P.map(p => p.lon)) + 0.006;
    for (const it of items || []) {
      if (!num(it.top)) continue;
      let best = null;
      const test = (la, lo) => { if (la < la0 || la > la1 || lo < lo0 || lo > lo1) return; for (const p of P) { const m = haversineKm(la, lo, p.lat, p.lon) * 1000; if (m <= 300 && (!best || m < best.m)) best = { m, km: p.km }; } };
      for (const seg of it.g || []) {
        test(seg[0][0], seg[0][1]);
        for (let i = 1; i < seg.length; i++) { const a = seg[i - 1], b = seg[i], n = Math.min(200, Math.max(1, Math.ceil(haversineKm(a[0], a[1], b[0], b[1]) * 1000 / 80))); for (let s = 1; s <= n; s++) test(a[0] + (b[0] - a[0]) * s / n, a[1] + (b[1] - a[1]) * s / n); }
      }
      if (best) nah.push({ km: best.km, m: Math.round(best.m / 10) * 10, top: Math.round(it.top), name: obstTitle(it), ende });
    }
    out.push(...nah.sort((a, b) => b.top - a.top).slice(0, 4));
  }
  return out;
}

/** Route als Punkte mit Ort, Höhe und Zeit. */
const snPunkte = res => res.profile.map((p, i) => ({ km: p.km, t: p.t, ground: p.ground, h: p.h, lat: res.path[i][0], lon: res.path[i][1] }));
const snIso = h => { const date = S.plan?.dates?.[S.day]; return new Date(`${date}T${String(h).padStart(2, '0')}:00:00`).toISOString(); };

async function openSchnitt() {
  const res = RT.res;
  if (!res?.ok || !res.profile?.length || !SNX()) return;
  const req = ++SN.req, reg = RT.region;
  Object.assign(SN, { res, reg, start: res.startHour, pts: snPunkte(res), hours: [], hour: res.startHour, tap: null, top: null, laedt: true, geo: null });
  dlg('#snDlg', snHtml());
  try {
    SN.g = await thermalGrid(reg);
    const [air, ob] = await Promise.all([airData().catch(() => null), rtObstRaster(res.feld, res.task.pts).catch(() => null)]);
    if (req !== SN.req) return;
    SN.air = air; SN.kabel = ob?.items ? snKabel(ob.items, SN.pts) : null; SN.kabelMehr = !!ob?.more;
    // zuerst die Startstunde zeigen, dann die übrigen: der Routenplaner hat sie meist schon geladen
    const heute = nowHourToday(), h0 = Math.max(6, SN.start - 2, heute ?? 0), liste = [];
    for (let h = Math.min(h0, SN.start); h <= Math.min(20, SN.start + 7); h++) liste.push(h);
    SN.hours = liste.map(hour => ({ hour, s: null }));
    const rechne = async x => {
      const iso = snIso(x.hour), [d, w3] = await Promise.all([thermalData(iso, reg).catch(() => null), snWolken(iso, reg)]);
      if (req !== SN.req) return;
      x.s = SNX().schnitt(SN.pts, snQuelle(SN.g, d, w3)); x.ohne = !d;
    };
    await rechne(SN.hours.find(x => x.hour === SN.start));
    if (req !== SN.req) return;
    snRender();
    await Promise.all(SN.hours.filter(x => !x.s).map(rechne));
    if (req !== SN.req) return;
    SN.laedt = false; snRender();
  } catch (err) { if (req === SN.req) { SN.laedt = false; const el = $('#snSatz'); if (el) { el.className = 'sn-satz is-fehlt'; el.innerHTML = `<b>Seitenansicht nicht verfügbar</b> <small>${esc(errTxt(err))}</small>`; } } }
}
const snCur = () => SN.hours.find(x => x.hour === SN.hour);

function snHtml() {
  const n = SN.res.task.name || SN.res.task.pts.map(p => p.name).filter(Boolean).join(' – ') || 'Route';
  return `<div class="dlg-in sn"><div class="dlg-h"><div><h2 id="snT">Seitenansicht</h2><p class="fine" style="margin:0"><span>${esc(n)}</span> · <span>${dayName(S.day)}</span></p></div><button class="x-btn" type="button" data-act="snclose" aria-label="Schliessen">×</button></div>
    <div class="sn-satz is-laedt" id="snSatz" aria-live="polite"><b>Wird gerechnet …</b></div>
    <p class="sn-luecke" id="snLuecke" hidden></p>
    <div class="sn-bild"><canvas id="snCv" tabindex="0" role="img" aria-label="Schnitt entlang der Route. Mit den Pfeiltasten eine Stelle wählen."></canvas></div>
    <div class="sn-zeit"><output id="snUhr"></output><div class="sn-seg" id="snSeg" aria-hidden="true"></div><input type="range" id="snReg" min="0" max="0" value="0" step="1" aria-label="Uhrzeit"><div class="sn-tick" id="snTick" aria-hidden="true"></div></div>
    <div class="sn-karte" id="snKarte" aria-live="polite"><p class="fine" style="margin:0">Tippe ins Bild für Zahlen und Begründung.</p></div>
    <div class="sn-leg"><span><i class="sn-c1"></i>Trägt (Thermik)</span><span><i class="sn-c2"></i>Vorsicht</span><span><i class="sn-c3"></i>Kritisch</span><span><i class="sn-cx"></i>Keine Daten</span><span><i class="sn-ce"></i>Geschätzt</span><span><i class="sn-cl"></i>Deine Flughöhe</span></div>
    <p class="fine sn-note"><span>Nur Anzeige, der Score bleibt gleich.</span> <span>Lee ist eine Schätzung aus Gelände und Modellwind. Böen, Talwind und kleine Hindernisse sind nicht eingerechnet.</span> <span>Farblos heisst nur: in diesen Daten nichts Auffälliges.</span> <span>${esc(NICHT_ENTHALTEN())}</span></p></div>`;
}

/** Satz zuoberst, Lücken, Zeitregler und Bild auf den neusten Stand bringen. */
function snRender() {
  if (!isOpen($('#snDlg'))) return;
  const { wichtigste, stundenArt, ART } = SNX(), fertig = SN.hours.filter(x => x.s), el = $('#snSatz'), luft = airState();
  const w = SN.top = wichtigste(fertig, { start: SN.start, name: (la, lo) => nearName([la, lo]) });
  const lueck = new Set();
  for (const { s, ohne } of fertig) { if (ohne) lueck.add('Wetter für einzelne Stunden'); if (s.fehlt.wind) lueck.add('Wind'); if (s.fehlt.thermik) lueck.add('Thermik'); if (s.fehlt.wolken) lueck.add('Wolken'); if (s.fehlt.lee) lueck.add('Lee an einzelnen Stellen'); }
  if (!SN.air || luft.state === 'fehlt') lueck.add('Lufträume'); else if (luft.state !== 'ok') lueck.add('aktuelle Lufträume');
  if (!SN.kabel) lueck.add('Kabel'); else if (SN.kabelMehr) lueck.add('einzelne Kabel');
  const linieLeer = fertig.some(x => stundenArt(x.s) === ART.fehlt);
  if (w) {
    el.className = 'sn-satz ' + (w.art === 3 ? 'is-kritisch' : 'is-vorsicht');
    el.innerHTML = `<b>${w.teile.map(t => `<span>${esc(t)}</span>`).join(' ')}</b>${w.aufRoute ? num(w.eta) ? ` <small>Bei Start um ${SN.start} Uhr bist du etwa um ${hhmm(w.eta)} dort.</small>` : '' : ' <small>Deine geplante Flughöhe ist davon nicht betroffen.</small>'}${w.est ? ' <small>Geschätzt.</small>' : ''}`;
  } else if (SN.laedt) { el.className = 'sn-satz is-laedt'; el.innerHTML = '<b>Weitere Stunden werden geladen …</b>'; }
  else if (linieLeer) { el.className = 'sn-satz is-fehlt'; el.innerHTML = '<b>Nicht beurteilbar: auf deiner Flughöhe fehlen Daten</b>'; }
  else { el.className = 'sn-satz is-ok'; el.innerHTML = '<b>Auf deiner Flughöhe keine kritische Stelle gefunden</b>'; }
  const L = $('#snLuecke'); L.hidden = !lueck.size;
  if (lueck.size) L.innerHTML = `<b>Es fehlt:</b> ${[...lueck].map(x => `<span>${esc(x)}</span>`).join(', ')}. <span>Nicht als frei oder ruhig verstehen.</span>`;
  const reg = $('#snReg'), i = Math.max(0, SN.hours.findIndex(x => x.hour === SN.hour));
  reg.max = Math.max(0, SN.hours.length - 1); reg.value = i; reg.style.setProperty('--n', SN.hours.length);
  $('#snSeg').innerHTML = SN.hours.map(x => `<i class="${x.s ? { [ART.kritisch]: 'sn-c3', [ART.vorsicht]: 'sn-c2', [ART.traegt]: 'sn-c1', [ART.leer]: 'sn-c0', [ART.fehlt]: 'sn-cx' }[stundenArt(x.s)] : 'sn-cw'}"></i>`).join('');
  $('#snTick').innerHTML = SN.hours.map(x => `<span>${x.hour}</span>`).join('');
  snZeit();
}
function snZeit() { $('#snUhr').textContent = SN.hour + ' Uhr'; $('#snReg').setAttribute('aria-valuetext', SN.hour + ' Uhr'); snZeichne(); snKarte(); }

/* ---- Bild (Canvas): 120 × 48 Zellen, weich vergrössert, darüber Gelände, Wolken, Lufträume, Kabel, Flughöhe */
const snFarbe = () => { const c = getComputedStyle($('#snDlg')), v = k => c.getPropertyValue(k).trim(); return { c1: v('--sn1'), c2: v('--sn2'), c3: v('--sn3'), ink: v('--ink'), muted: v('--muted'), line: v('--line'), panel: v('--panel'), himmel: v('--sn-himmel'), boden: v('--sn-boden'), wolke: v('--sn-wolke'), font: c.fontFamily }; };
function snMuster(x, r, farbe, art) {
  const p = document.createElement('canvas'), n = 8; p.width = p.height = n * r;
  const q = p.getContext('2d'); q.scale(r, r); q.strokeStyle = q.fillStyle = farbe;
  if (art === 'schraffur') { q.lineWidth = 1.3; q.beginPath(); for (const o of [-n, 0, n]) { q.moveTo(o - 1, n + 1); q.lineTo(o + n + 1, -1); } q.stroke(); }
  else for (const [a, b] of [[2, 2], [6, 6]]) { q.beginPath(); q.arc(a, b, 0.95, 0, 7); q.fill(); }
  const P = x.createPattern(p, 'repeat'); P.setTransform(new DOMMatrix().scale(1 / r)); return P;
}
function snZeichne() {
  const cv = $('#snCv'), s = snCur()?.s;
  if (!cv) return;
  const W0 = cv.clientWidth, H0 = cv.clientHeight, r = Math.min(3, window.devicePixelRatio || 1);
  if (!W0 || !H0) return;
  if (cv.width !== Math.round(W0 * r) || cv.height !== Math.round(H0 * r)) { cv.width = Math.round(W0 * r); cv.height = Math.round(H0 * r); }
  const x = cv.getContext('2d'), C = snFarbe(); x.setTransform(r, 0, 0, r, 0, 0); x.clearRect(0, 0, W0, H0);
  const pl = 36, pr = 8, pt = 8, pb = 36, w = W0 - pl - pr, h = H0 - pt - pb;
  const gross = document.documentElement.dataset.theme === 'sun' ? 1.15 : 1, F = (px, g = 500) => `${g} ${px * gross}px ${C.font}`;
  if (!s) { x.fillStyle = C.himmel; x.fillRect(pl, pt, w, h); x.fillStyle = C.muted; x.font = F(13); x.textAlign = 'center'; x.fillText(tl(SN.laedt ? 'Wird geladen …' : 'Für diese Stunde fehlen Daten'), pl + w / 2, pt + h / 2); SN.geo = null; return; }
  const X = km => pl + km / s.maxKm * w, Y = z => pt + (1 - (z - s.zBot) / (s.zTop - s.zBot)) * h, cw = w / (s.cols - 1), ch = h / s.rows;
  SN.geo = { pl, pt, w, h };
  const text = (t, tx, ty, farbe, font, align = 'left') => { x.font = font; x.textAlign = align; const b = x.measureText(t).width, x0 = align === 'right' ? tx - b : align === 'center' ? tx - b / 2 : tx, dx = Math.max(pl + 2, Math.min(W0 - pr - b - 1, x0)); x.textAlign = 'left'; x.lineWidth = 3.5; x.lineJoin = 'round'; x.strokeStyle = C.panel; x.strokeText(t, dx, ty); x.fillStyle = farbe; x.fillText(t, dx, ty); };
  x.save(); x.beginPath(); x.rect(pl, pt, w, h); x.clip();
  x.fillStyle = C.himmel; x.fillRect(pl, pt, w, h);
  // Flächen: ein kleines Bild, weich vergrössert. Wolken haben keine eigene Farbe, sie werden als Wolken gezeichnet
  const nurWolke = c => c.why.filter(q => q.a >= 2).every(q => q.k === 'wolke');
  const off = document.createElement('canvas'); off.width = s.cols; off.height = s.rows;
  const ox = off.getContext('2d'), im = ox.createImageData(s.cols, s.rows), rgb = [null, C.c1, C.c2, C.c3].map(f => f && [1, 3, 5].map(i => parseInt(f.slice(i, i + 2), 16))), alpha = [0, 90, 165, 190];
  for (let j = 0; j < s.rows; j++) for (let i = 0; i < s.cols; i++) {
    let c = s.cell(i, j), jj = j;
    if (!c) { while (jj < s.rows - 1 && !c) c = s.cell(i, ++jj); if (!c || jj - j > 2) continue; }   // knapp unter dem Gelände weiterziehen, damit am Boden kein heller Rand bleibt
    let a = s.art[jj * s.cols + i]; if (a >= 2 && nurWolke(c)) a = 0;
    if (a < 1) continue;
    const p = ((s.rows - 1 - j) * s.cols + i) * 4; im.data.set(rgb[a], p); im.data[p + 3] = alpha[a];
  }
  ox.putImageData(im, 0, 0); x.imageSmoothingEnabled = true; x.imageSmoothingQuality = 'high'; x.drawImage(off, pl - cw / 2, pt, w + cw, h);
  // Muster: keine Daten schraffiert, Geschätztes gepunktet
  const schr = snMuster(x, r, C.muted, 'schraffur'), pkt = snMuster(x, r, C.ink, 'punkte');
  for (const [muster, test, al] of [[schr, (a, c) => a === -1, 0.55], [pkt, (a, c) => a >= 2 && c.est, 0.4]]) {
    x.beginPath();
    for (let i = 0; i < s.cols; i++) for (let j = 0; j < s.rows; j++) {
      const j0 = j; while (j < s.rows && s.cell(i, j) && test(s.art[j * s.cols + i], s.cell(i, j))) j++;
      if (j > j0) x.rect(pl + i * cw - cw / 2, pt + (s.rows - j) * ch, cw, (j - j0) * ch);
    }
    x.fillStyle = muster; x.globalAlpha = al; x.fill(); x.globalAlpha = 1;
  }
  // Höhenlinien
  const span = s.zTop - s.zBot, step = span > 2600 ? 1000 : 500, hoehen = []; for (let z = Math.ceil(s.zBot / step) * step; z <= s.zTop - 60; z += step) hoehen.push(z);
  x.strokeStyle = C.ink; x.globalAlpha = 0.1; x.lineWidth = 1; for (const z of hoehen) { x.beginPath(); x.moveTo(pl, Y(z)); x.lineTo(pl + w, Y(z)); x.stroke(); } x.globalAlpha = 1;
  // Wolken: echte Schicht als Fläche mit runder Unterseite, geschätzte Basis nur als gestrichelte Linie
  let bas = null;
  x.fillStyle = C.wolke; x.globalAlpha = 0.88;
  for (let i = 0; i < s.cols; i++) {
    const da = q => s.basis[q] && !s.basis[q].est && s.basis[q].base < s.zTop;
    if (!da(i)) continue;
    const i0 = i; while (i + 1 < s.cols && da(i + 1)) i++;
    bas ??= { i: i0, z: s.basis[i0].base, est: false };
    x.beginPath(); x.moveTo(X(s.km[i0]) - cw / 2, Y(s.basis[i0].base));
    for (let q = i0; q <= i; q++) { x.lineTo(X(s.km[q]) - cw / 2, Y(s.basis[q].base)); x.lineTo(X(s.km[q]) + cw / 2, Y(s.basis[q].base)); }
    for (let q = i; q >= i0; q--) { const y = Math.min(Y(Math.min(s.basis[q].top ?? s.zTop, s.zTop + 200)), Y(s.basis[q].base) - 4), xr = X(s.km[q]) + cw / 2; if ((i - q) % 4 === 0) x.quadraticCurveTo(xr, y - 5, Math.max(X(s.km[i0]) - cw / 2, xr - cw * 2), y - 5); if ((i - q) % 4 === 2 || q === i0) x.quadraticCurveTo(xr - cw * 0.5, y - 5, X(s.km[Math.max(i0, q - 1)]) - cw / 2, y); }
    x.closePath(); x.fill();
  }
  x.globalAlpha = 1; x.strokeStyle = C.muted; x.lineWidth = 1.2; x.setLineDash([5, 4]); x.beginPath();
  for (let i = 0, an = false; i < s.cols; i++) { const b = s.basis[i]; if (!b || !b.est || b.base > s.zTop || b.base < s.ground[i]) { an = false; continue; } x[an ? 'lineTo' : 'moveTo'](X(s.km[i]), Y(b.base)); an = true; bas ??= { i, z: b.base, est: true }; }
  x.stroke(); x.setLineDash([]);
  // Lufträume: rot (gesperrt) oder orange (Gefahrengebiet) umrandet
  const luft = [];
  for (let i = 0; i < s.cols; i++) for (const b of s.baender[i]) { const l = luft.find(q => q.name === b.name && q.i1 === i - 1); if (l) { l.i1 = i; l.p.push(b); } else luft.push({ name: b.name, kind: b.kind, i0: i, i1: i, p: [b] }); }
  for (const l of luft) {
    if (l.p.every(b => b.lo > s.zTop)) continue;
    x.beginPath(); const xa = q => X(s.km[l.i0 + q]);
    l.p.forEach((b, q) => x[q ? 'lineTo' : 'moveTo'](xa(q), Y(Math.max(b.lo, s.ground[l.i0 + q])))); for (let q = l.p.length - 1; q >= 0; q--) x.lineTo(xa(q), Math.max(pt - 3, Y(l.p[q].hi))); x.closePath();
    x.strokeStyle = l.kind === 'block' ? C.c3 : C.c2; x.lineWidth = 2; x.stroke();
  }
  // Gelände
  x.beginPath(); x.moveTo(X(0), pt + h + 2); s.ground.forEach((g, i) => x.lineTo(X(s.km[i]), Y(g))); x.lineTo(X(s.maxKm), pt + h + 2); x.closePath(); x.fillStyle = C.boden; x.fill();
  // Beschriftung im Bild: Plätze zuerst vergeben, damit sich nichts überdeckt (Pfeile weichen aus)
  const schrift = [], frei = (x0, y0, x1, y1) => !schrift.some(b => x0 < b.x + b.b + 3 && x1 > b.x - 3 && y0 < b.y + 4 && y1 > b.y - 11);
  const platz = (t, tx, ys, farbe, font, align = 'left') => {
    x.font = font; const b = x.measureText(t).width, x0 = Math.max(pl + 2, Math.min(W0 - pr - b - 2, align === 'right' ? tx - b : align === 'center' ? tx - b / 2 : tx));
    const y = ys.map(q => Math.max(pt + 12, Math.min(pt + h - 5, q))).find(q => frei(x0, q - 11, x0 + b, q + 4)); if (y !== undefined) schrift.push({ t, x: x0, y, b, farbe, font });
  };
  const mast = c => Math.max(pl + 8, Math.min(pl + w - 8, X(c.km)));
  for (const e of [0, 1]) { const c = (SN.kabel || []).find(q => q.ende === e); if (c) platz(tl(`Kabel bis ${c.top} m`), e ? mast(c) - 11 : mast(c) + 11, [Y(c.top) + 4, Y(c.top) - 9, Y(c.top) + 17], C.c3, F(11, 700), e ? 'right' : 'left'); }
  for (const l of luft) {
    if (l.p.every(b => b.lo > s.zTop) || (l.i1 - l.i0) * cw < 14) continue;
    // über der Untergrenze und über dem Gelände (Grenzen über Grund steigen mit dem Hang)
    const y = Y(Math.max(...l.p.map((b, q) => Math.max(b.lo, s.ground[l.i0 + q])))) - 6;
    platz(l.p[0].ref === 'AGL' ? l.name : `${l.name} · ${Math.round(l.p[0].lo)} m`, (X(s.km[l.i0]) + X(s.km[l.i1])) / 2, [y, y - 14, y + 20], l.kind === 'block' ? C.c3 : C.ink, F(11, 700), 'center');
  }
  if (bas) platz(tl(bas.est ? `Wolkenbasis etwa ${Math.round(bas.z / 50) * 50} m` : `Wolkenbasis ${Math.round(bas.z / 10) * 10} m`), X(s.km[bas.i]) + 4, [Y(bas.z) + 13, Y(bas.z) - 6], C.ink, F(11, 600));
  // Wind je Ort und Höhe: Pfeil zeigt, wohin die Luft entlang der Route schiebt (nach rechts = Rückenwind), Zahl in km/h
  const nx = Math.max(3, Math.round(w / 85));
  for (let q = 0; q < nx; q++) for (const z of [1000, 2000, 3000]) {
    const i = Math.round((q + 0.5) / nx * (s.cols - 1)), c = z < s.ground[i] + 200 ? null : s.cell(i, s.zeile(i, z)); if (!c || c.sp === null) continue;
    const i0 = Math.max(0, i - 3), i1 = Math.min(s.cols - 1, i + 3), kurs = Math.atan2((s.lon[i1] - s.lon[i0]) * Math.cos(s.lat[i] * D2R), s.lat[i1] - s.lat[i0]), laengs = -Math.cos(c.dir * D2R - kurs);
    const cx = X(s.km[i]), cy = Y(z), len = 7 + Math.min(12, c.sp * 0.3), sg = laengs < 0 ? -1 : 1; if (!frei(cx - 14, cy - 17, cx + 14, cy + 5)) continue; x.strokeStyle = x.fillStyle = C.ink; x.globalAlpha = 0.75; x.lineWidth = 1.5;
    if (Math.abs(laengs) < 0.35) { x.beginPath(); x.arc(cx, cy, 4, 0, 7); x.stroke(); x.beginPath(); x.arc(cx, cy, 1.4, 0, 7); x.fill(); }   // Seitenwind: Punkt im Kreis
    else { x.beginPath(); x.moveTo(cx - sg * len / 2, cy); x.lineTo(cx + sg * len / 2, cy); x.stroke(); x.beginPath(); x.moveTo(cx + sg * (len / 2 + 3), cy); x.lineTo(cx + sg * (len / 2 - 2), cy - 3.5); x.lineTo(cx + sg * (len / 2 - 2), cy + 3.5); x.fill(); }
    x.globalAlpha = 1; text(String(c.sp), cx, cy - 6, C.ink, F(10.5, 600), 'center');
  }
  // Kabel an Start und Landung, dazu feine Striche für Kabel unterwegs
  x.strokeStyle = C.ink; x.lineWidth = 1.4;
  for (const p of SN.res.profile) if (num(p.obst)) { x.beginPath(); x.moveTo(X(p.km), Y(p.ground)); x.lineTo(X(p.km), Y(p.obst)); x.stroke(); }
  for (const c of SN.kabel || []) { const i = Math.round(c.km / s.maxKm * (s.cols - 1)), cx = mast(c); x.strokeStyle = C.c3; x.lineWidth = 2; x.beginPath(); x.moveTo(cx, Y(Math.min(s.ground[i], c.top - 20))); x.lineTo(cx, Y(c.top)); x.moveTo(cx - 6, Y(c.top)); x.lineTo(cx + 6, Y(c.top)); x.stroke(); }
  // Flughöhe
  const linie = () => { x.beginPath(); let an = false; s.h.forEach((v, i) => { if (v === null) { an = false; return; } x[an ? 'lineTo' : 'moveTo'](X(s.km[i]), Y(v)); an = true; }); x.stroke(); };
  x.lineJoin = x.lineCap = 'round'; x.strokeStyle = C.panel; x.lineWidth = 5.5; linie(); x.strokeStyle = C.ink; x.lineWidth = 2.6; linie(); x.lineCap = 'butt';
  // wo man zur gewählten Stunde ist
  const td = SN.hour - SN.start, di = s.t.findIndex(t => num(t) && t >= td);
  if (td >= 0 && di >= 0 && s.h[di] !== null) { x.beginPath(); x.arc(X(s.km[di]), Y(s.h[di]), 5.5, 0, 7); x.fillStyle = C.ink; x.strokeStyle = C.panel; x.lineWidth = 2; x.fill(); x.stroke(); }
  for (const b of schrift) text(b.t, b.x, b.y, b.farbe, b.font);
  x.restore();
  // Achsen
  x.fillStyle = C.muted; x.font = F(11); x.textAlign = 'right'; for (const z of hoehen) x.fillText(String(z), pl - 4, Y(z) + 4);
  const kst = s.maxKm > 60 ? 20 : s.maxKm > 25 ? 10 : s.maxKm > 8 ? 5 : s.maxKm > 3 ? 1 : 0.5; x.textAlign = 'center'; for (let k = 0; k <= s.maxKm; k += kst) if (X(k) < W0 - 14) x.fillText(String(Math.round(k * 10) / 10).replace('.', ',') + (k ? '' : ' km'), X(k), H0 - 5);
  // Wendepunkte mit Namen, wo Platz ist
  const P = SN.res.task.pts, orte = [{ km: 0, n: P[0].name || 'Start' }]; SN.res.profile.forEach((p, i, a) => { if (i && p.leg !== a[i - 1].leg) orte.push({ km: a[i - 1].km, n: P[a[i - 1].leg]?.name || String(a[i - 1].leg) }); }); orte.push({ km: s.maxKm, n: P[P.length - 1].name || 'Ziel' });
  x.strokeStyle = C.ink; x.lineWidth = 1; x.setLineDash([2, 3]); x.globalAlpha = 0.35; for (const o of orte.slice(1, -1)) { x.beginPath(); x.moveTo(X(o.km), pt); x.lineTo(X(o.km), pt + h); x.stroke(); } x.setLineDash([]); x.globalAlpha = 1;
  const belegt = []; x.font = F(11, 600); x.fillStyle = C.ink; x.textAlign = 'left';
  for (const o of [orte[0], orte[orte.length - 1], ...orte.slice(1, -1)]) {
    let n = tl(o.n); const maxB = w * 0.4; while (n.length > 4 && x.measureText(n).width > maxB) n = n.slice(0, -2).trimEnd() + '…';
    const b = x.measureText(n).width, x0 = Math.max(pl, Math.min(W0 - pr - b, X(o.km) - b / 2)); if (belegt.some(q => x0 < q[1] + 6 && x0 + b > q[0] - 6)) continue; belegt.push([x0, x0 + b]); x.fillText(n, x0, pt + h + 15);
  }
  // angetippte Stelle
  if (SN.tap) { const cx = X(s.km[SN.tap.i]), cy = Y(Math.max(SN.tap.z, s.ground[SN.tap.i])); x.strokeStyle = C.panel; x.lineWidth = 6; x.beginPath(); x.arc(cx, cy, 8, 0, 7); x.stroke(); x.strokeStyle = C.ink; x.lineWidth = 2.5; x.stroke(); }
}

/* ---- Antippen: Zahlen und Begründung */
function snKarte() {
  const el = $('#snKarte'), s = snCur()?.s, t = SN.tap;
  if (!el || !t) return;
  if (!s) { el.innerHTML = '<p style="margin:0">Für diese Stunde fehlen Daten</p>'; return; }
  const boden = t.z < s.ground[t.i], j = s.zeile(t.i, t.z), c = s.cell(t.i, j), a = s.art[j * s.cols + t.i];
  if (!c) return;
  const [kl, wort] = { 3: ['sn-c3', 'Kritisch'], 2: ['sn-c2', 'Vorsicht'], 1: ['sn-c1', 'Trägt'], 0: ['sn-c0', 'Unauffällig'], [-1]: ['sn-cx', 'Keine Daten'] }[a];
  const why = [...c.why].sort((p, q) => q.a - p.a), z = Math.round(c.z / 10) * 10, hoehe = z - s.ground[t.i], lh = s.h[t.i];
  const kab = (SN.kabel || []).filter(k => Math.abs(k.km - s.km[t.i]) <= Math.max(0.4, s.maxKm * 0.02));
  const b = s.basis[t.i];
  el.innerHTML = `<p class="sn-k-h"><span class="sn-pill ${kl}">${wort}</span> <b><span>${z} m über Meer</span> · <span>Kilometer ${kmZahl(s.km[t.i])}</span> · <span>${SN.hour} Uhr</span></b></p>
    ${why.length ? `<ul>${why.map(q => `<li><span>${esc(q.t)}</span>${q.est ? ' <em>geschätzt</em>' : ''}</li>`).join('')}</ul>` : '<p><span>In diesen Daten nichts Auffälliges.</span></p>'}
    <p class="fine"><span>${boden ? 'Knapp über dem Boden' : `${Math.max(0, Math.round(hoehe / 10) * 10)} m über Grund`}</span>${c.sp !== null ? ` · <span>Wind ${c.sp} km/h aus ${dirLabel(c.dir)}</span>${c.wEst ? ' <em>geschätzt</em>' : ''}` : ''}${b ? ` · <span>Wolkenbasis ${Math.round(b.base / 10) * 10} m</span>${b.est ? ' <em>geschätzt</em>' : ''}` : ''}${lh !== null ? ` · <span>Deine Flughöhe hier ${lh} m</span>` : ''}</p>
    ${kab.map(k => `<p class="fine sn-kab"><span>${esc(k.name)}</span>: <span>bis ${k.top} m über Meer</span>, <span>${k.m} m neben der Route</span></p>`).join('')}`;
}
const kmZahl = v => String(Math.round(v * 10) / 10).replace('.', ',');
function snTippe(e) {
  const s = snCur()?.s, G = SN.geo; if (!s || !G) return;
  const r = $('#snCv').getBoundingClientRect(), zoom = r.width / $('#snCv').clientWidth || 1, px = (e.clientX - r.left) / zoom, py = (e.clientY - r.top) / zoom;
  const i = Math.round(Math.min(1, Math.max(0, (px - G.pl) / G.w)) * (s.cols - 1)), z = s.zBot + Math.min(0.999, Math.max(0, 1 - (py - G.pt) / G.h)) * (s.zTop - s.zBot);
  SN.tap = { i, z }; snZeichne(); snKarte();
}
{
  const d = $('#snDlg'); let raf = 0, zieht = false;
  d?.addEventListener('input', e => { if (e.target.id !== 'snReg') return; const x = SN.hours[+e.target.value]; if (!x || x.hour === SN.hour) return; SN.hour = x.hour; cancelAnimationFrame(raf); raf = requestAnimationFrame(snZeit); });
  d?.addEventListener('pointerdown', e => { if (e.target.id === 'snCv') { zieht = true; snTippe(e); } });
  d?.addEventListener('pointermove', e => { if (zieht && e.target.id === 'snCv') snTippe(e); });
  for (const n of ['pointerup', 'pointercancel']) d?.addEventListener(n, () => { zieht = false; });
  d?.addEventListener('keydown', e => {
    const s = snCur()?.s, m = { ArrowLeft: [-2, 0], ArrowRight: [2, 0], ArrowUp: [0, 100], ArrowDown: [0, -100] }[e.key];
    if (e.target.id !== 'snCv' || !m || !s) return;
    e.preventDefault(); const t = SN.tap || { i: Math.round(s.cols / 2), z: s.h[Math.round(s.cols / 2)] ?? s.zBot };
    SN.tap = { i: Math.min(s.cols - 1, Math.max(0, t.i + m[0])), z: Math.min(s.zTop - 1, Math.max(s.ground[t.i], t.z + m[1])) }; snZeichne(); snKarte();
  });
  d?.addEventListener('close', () => { SN.req++; d.innerHTML = ''; SN.hours = []; });
  window.addEventListener('resize', () => { if (isOpen(d)) snZeichne(); });
}
