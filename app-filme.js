/* AFC – App, Teil «filme» (aus app.js aufgeteilt am 22.12.2026; Ladereihenfolge in index.html). */
'use strict';

/* ------------------------------------------------------------------ Briefing: 15-Sekunden-Film je Startplatz (Zeichenfläche 720 × 1280), als Video speicherbar */
const BR = { ids: [], k: 0, t: 0, last: 0, raf: 0, scene: null, data: null, playing: false, rec: null, file: null, tok: 0, len: 15 };
const BR_LEN = 15, BR_W = 720, BR_H = 1280;
const cssVar = n => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
const WHY_ORDER = { danger: 0, bad: 0, warn: 1, ok: 2 };

function briefShell(recap = null) {
  return `<div class="v3d brief">
    <div class="v3d-top"><div><h2 id="v3dT">${recap ? 'Rückblick' : 'Briefing'}</h2><p class="fine" id="v3dSub"></p></div><button class="x-btn" type="button" data-act="v3dclose" aria-label="Schliessen">×</button></div>
    <div class="v3d-stage brief-stage"><canvas id="briefC" width="${BR_W}" height="${BR_H}" role="img" aria-label="${recap ? 'Rückblick auf dein Flugjahr' : 'Briefing'} als kurzer Film. Der Inhalt steht als Text unter dem Film."></canvas>
      <div class="v3d-load" id="v3dLoad"><div class="spinner"></div><span>${recap ? 'Rückblick' : 'Briefing'} wird vorbereitet …</span></div></div>
    <div class="v3d-bar">
      <div class="brief-prog" id="briefProg" aria-hidden="true"></div>
      <div class="brief-acts">
        <button type="button" class="film-btn" id="briefPlay" data-act="briefplay" aria-pressed="false" aria-label="Film abspielen oder anhalten" title="Abspielen oder anhalten">${PLAY_SVG}</button>
        ${recap && recap.years.length > 1 ? recap.years.slice(0, 4).map(y => v3dChip('recapyear', y, y, y === recap.y)).join('') : ''}
        ${BR.ids.length > 1 ? '<button type="button" class="v3d-chip" data-act="briefnav" data-v="-1" aria-label="Vorheriger Startplatz">‹</button><button type="button" class="v3d-chip" data-act="briefnav" data-v="1" aria-label="Nächster Startplatz">›</button>' : ''}
        <button type="button" class="v3d-chip" id="briefRec" data-act="briefrec" ${typeof MediaRecorder === 'undefined' || !HTMLCanvasElement.prototype.captureStream ? 'hidden' : ''}>Als Video speichern</button>
        <button type="button" class="v3d-chip" id="briefShare" data-act="briefshare">In der Gruppe teilen</button>
      </div>
      <p class="fine v3d-note" id="briefNote" aria-live="polite"></p>
    </div>
  </div>`;
}
function briefOpen(ids) {
  ids = (ids || []).filter(id => siteById(id) && !siteById(id).blocked);
  if (!ids.length || !S.plan) { toast('Für das Briefing fehlt ein Startplatz. Markiere Startplätze mit dem Stern.'); return; }
  v3dEnd();
  V3.mode = 'brief';
  Object.assign(BR, { ids, k: 0, file: null });
  dlg('#v3dDlg', briefShell());
  briefLoad(0);
}
/** Aufnahme und Wiedergabe anhalten, 3D-Hintergrund freigeben. */
function briefStop() {
  BR.tok++; cancelAnimationFrame(BR.raf); BR.raf = 0; BR.playing = false;
  if (BR.rec) { try { BR.rec.onstop = null; BR.rec.stop(); } catch { /* lief nicht */ } BR.rec = null; }
  BR.scene?.destroy(); BR.scene = null; BR.data = null;
}
/** Text zum Briefing: steht unter dem Film, im Beitrag für die Gruppe und beim Teilen des Videos. */
function briefText(D) {
  const hr = D.hr, c = cls(D.score);
  return `${D.s.name}, ${dayName(D.day)} ${dayDate(D.day)}: Score ${num(D.score) ? D.score : '–'} (${DECISION[c]}), ${D.best ? 'bestes Fenster ' + winText(D.best) : 'kein Fenster'}${hr ? `. Um ${hr.h} Uhr Wind ${hr.speed ?? '–'} km/h aus ${dirLabel(hr.dir)}, Böen ${hr.gust ?? '–'}${num(hr.cloudBase) ? ', Basis ' + hr.cloudBase + ' m' : ''}` : ''}.`;
}
async function briefLoad(k) {
  briefStop();
  const tok = BR.tok, s = siteById(BR.ids[k]), day = S.day;
  Object.assign(BR, { k, t: 0, last: 0, file: null, len: BR_LEN });
  $('#v3dSub').textContent = `${s.name} · ${dayName(day)} ${dayDate(day)}${BR.ids.length > 1 ? ` · ${k + 1} von ${BR.ids.length}` : ''}`;
  $('#briefProg').innerHTML = BR.ids.map((_, i) => `<i class="${i < k ? 'done' : ''}"><b></b></i>`).join('');
  $('#briefRec').textContent = 'Als Video speichern'; $('#briefRec').disabled = false;
  $('#v3dLoad').hidden = false; regTo(s.lat, s.lon);
  try {
    const [det, g] = await Promise.all([loadDetail(s.id), thermalGrid().catch(() => null), document.fonts?.load?.('700 60px "Barlow Condensed"').catch(() => {})]);
    if (tok !== BR.tok || V3.mode !== 'brief') return;
    const dem = g && window.AFC3D?.supported() ? await AFC3D.loadDem(DEM_URL, { lat: s.lat, lon: s.lon, radius: 5200 }, { ...DEM_O, grid: g, timeout: 4000 }).catch(() => null) : null;
    if (tok !== BR.tok || V3.mode !== 'brief') return;
    const dd = det.days[day], best = dd?.best || null, hours = dd?.hours || [];
    const hr = hours.find(h => h.h === best?.peak) || hours.slice().sort((a, b) => (b.score ?? -1) - (a.score ?? -1))[0] || null;
    const scores = Array(16).fill(null);
    for (const h of hours) scores[h.h - S.plan.h0] = h.score;
    const face = num(s.aspects?.[0]) ? s.aspects[0] : 180;
    const D = BR.data = { s, day, date: S.plan.dates[day], best, hr, scores, score: best?.score ?? hr?.score ?? null, az0: face + 135, why: (hr?.why || []).slice().sort((a, b) => (WHY_ORDER[a.lvl] ?? 3) - (WHY_ORDER[b.lvl] ?? 3)).slice(0, 3), saved: det._savedAt || null };
    $('#briefNote').textContent = briefText(D) + (D.saved ? ' Gespeicherter Stand ohne Empfang, nicht für den Startentscheid verwenden.' : '') + ' AFC kann Fehler machen, der Entscheid fällt vor Ort.';
    // 3D-Hintergrund: der Startplatz dreht sich langsam, Sonne und Wind zur besten Stunde
    let sc = null;
    if (g && window.AFC3D?.supported()) {
      try {
        sc = new AFC3D.Scene(null, g, { size: [BR_W, BR_H], interactive: false, manual: true, fov: 42 });
        sc.setArea({ lat: s.lat, lon: s.lon, radius: 5200, n: dem ? 221 : 121, dem });
        sc.flyTo({ lat: s.lat, lon: s.lon, alt: sc.ground(s.lat, s.lon) - 200, az: D.az0, el: 23, dist: 8200 }, 0);
        const iso = filmIso(D.date, hr?.h ?? 12);
        // Licht der besten Stunde, aber nie tiefer als 20°: der Hintergrund soll auch früh und spät erkennbar sein
        const light = p => ({ az: p.az, elev: Math.max(20, p.elev) });
        sc.setSun(light(AFC3D.sunAt(Date.parse(iso), s.lat, s.lon)));
        thermalData(iso).then(d => { if (d && BR.scene === sc) { sc.setSun(light(d.sunPos)); sc.setLines('wind', windLines3d(sc, d), { flow: 2400, alpha: 0.9, bias: 0.001 }); sc.setClouds(cloudsFor(d, s.lat, s.lon, hr?.cloudBase), 1); } }).catch(() => {});
        sc.setDrape(BASES.photo.url);
      } catch { sc?.destroy(); sc = null; }
    }
    BR.scene = sc;
    $('#v3dLoad').hidden = true;
    if (noMotion()) { BR.t = 13; briefDraw(0); briefSync(); } else briefPlay(true);
  } catch (e) { if (tok === BR.tok) v3dFail('Das Briefing konnte nicht geladen werden: ' + errTxt(e)); }
}
function briefSync() {
  const b = $('#briefPlay'); if (b) b.setAttribute('aria-pressed', String(BR.playing));
  const p = $('#briefProg')?.children[BR.k]?.firstElementChild; if (p) p.style.width = Math.min(100, BR.t / BR.len * 100).toFixed(1) + '%';
}
function briefPlay(on) {
  if (!BR.data) return;
  if (on && BR.t >= BR.len) BR.t = 0;
  BR.playing = on; BR.last = 0; briefSync();
  if (on && !BR.raf) BR.raf = requestAnimationFrame(briefTick);
}
function briefTick(ts) {
  BR.raf = 0;
  if (V3.mode !== 'brief' || !BR.data || !BR.playing) return;
  const dt = Math.min(0.1, (ts - (BR.last || ts)) / 1000); BR.last = ts;
  BR.t += dt;
  briefDraw(dt); briefSync();
  if (BR.t >= BR.len + (BR.rec ? 0.15 : 1.3)) {
    if (BR.rec) return briefRecEnd();
    if (BR.k < BR.ids.length - 1) return briefLoad(BR.k + 1);     // nächster Favorit
    BR.playing = false; BR.t = BR.len; return briefSync();
  }
  BR.raf = requestAnimationFrame(briefTick);
}
/** Ein Bild des Briefings zum Zeitpunkt BR.t zeichnen. */
function briefDraw(dt) {
  const cv = $('#briefC'), D = BR.data;
  if (!cv || !D) return;
  if (D.recap) return recapDraw(dt);
  if (D.dayclip) return dayClipDraw(dt);
  const x = cv.getContext('2d'), t = BR.t, W = BR_W, H = BR_H, sc = BR.scene;
  const ph = (a, b) => Math.min(1, Math.max(0, (t - a) / (b - a))), eo = v => 1 - Math.pow(1 - v, 3);
  const NUM = '"Barlow Condensed", "Barlow", system-ui, sans-serif', TXT = '"Barlow", system-ui, -apple-system, sans-serif';
  const col = { go: cssVar('--go'), ready: cssVar('--ready'), check: cssVar('--check'), wait: cssVar('--wait'), no: cssVar('--no'), none: '#6b7a70' };
  const text = (s, px, py, font, fill, align = 'left', a = 1) => { x.globalAlpha = a; x.font = font; x.fillStyle = fill; x.textAlign = align; x.fillText(tl(String(s)), px, py); x.globalAlpha = 1; };
  const fit = (s, max) => { if (x.measureText(s).width <= max) return s; let n = s.length; while (n > 3 && x.measureText(s.slice(0, n) + '…').width > max) n--; return s.slice(0, n).trimEnd() + '…'; };
  const box = (px, py, w, h, r, fill) => { x.beginPath(); if (x.roundRect) x.roundRect(px, py, w, h, r); else x.rect(px, py, w, h); x.fillStyle = fill; x.fill(); };
  x.setTransform(1, 0, 0, 1, 0, 0); x.globalAlpha = 1; x.textBaseline = 'alphabetic';
  // Hintergrund: 3D-Gelände, sonst ein ruhiger Verlauf
  let pin = null;
  if (sc) {
    sc.cam.az = D.az0 + t * 5.2; sc.renderNow(dt); x.drawImage(sc.canvas, 0, 0, W, H);
    pin = sc.project(sc.toLocal(D.s.lat, D.s.lon, null));
  } else { const g = x.createLinearGradient(0, 0, 0, H); g.addColorStop(0, '#34526f'); g.addColorStop(1, '#16241c'); x.fillStyle = g; x.fillRect(0, 0, W, H); }
  let g = x.createLinearGradient(0, 0, 0, 470); g.addColorStop(0, 'rgba(6,14,10,.9)'); g.addColorStop(0.55, 'rgba(6,14,10,.55)'); g.addColorStop(1, 'rgba(6,14,10,0)'); x.fillStyle = g; x.fillRect(0, 0, W, 470);
  g = x.createLinearGradient(0, 640, 0, H); g.addColorStop(0, 'rgba(6,14,10,0)'); g.addColorStop(0.36, 'rgba(6,14,10,.9)'); g.addColorStop(1, 'rgba(6,14,10,.97)'); x.fillStyle = g; x.fillRect(0, 640, W, H - 640);
  // Startplatz im Gelände
  if (pin && pin.y > 430 && pin.y < 800) {
    const pu = (t % 1.7) / 1.7;
    x.beginPath(); x.arc(pin.x, pin.y, 10 + pu * 30, 0, 7); x.strokeStyle = `rgba(255,255,255,${(0.75 * (1 - pu)).toFixed(3)})`; x.lineWidth = 3; x.stroke();
    x.beginPath(); x.arc(pin.x, pin.y, 9, 0, 7); x.fillStyle = col[cls(D.score)]; x.fill(); x.lineWidth = 3; x.strokeStyle = '#fff'; x.stroke();
  }
  // Kopf
  let a = eo(ph(0.15, 0.9)), dy = (1 - a) * -18;
  x.save(); if ('letterSpacing' in x) x.letterSpacing = '5px';
  text('AFC BRIEFING', 40, 92 + dy, `600 26px ${TXT}`, '#6cc3e2', 'left', a); x.restore();
  let px = 78; x.font = `700 ${px}px ${NUM}`;
  while (px > 50 && x.measureText(D.s.name).width > 640) { px -= 4; x.font = `700 ${px}px ${NUM}`; }
  text(fit(D.s.name, 640), 40, 176 + dy, `700 ${px}px ${NUM}`, '#fff', 'left', a);
  a = eo(ph(0.45, 1.2));
  text(`${dayName(D.day)} · ${new Date(D.date + 'T12:00').toLocaleDateString('de-CH', { weekday: 'long', day: 'numeric', month: 'long' })}`, 40, 226, `500 30px ${TXT}`, '#d5e2d8', 'left', a);
  // Score-Ring füllt sich, Zahl zählt hoch
  const c = cls(D.score), sv = num(D.score) ? D.score : 0, k = eo(ph(1.1, 2.9)), cx = 150, cy = 880, R = 92;
  a = eo(ph(0.8, 1.4));
  x.globalAlpha = a; x.lineWidth = 20; x.lineCap = 'round';
  x.beginPath(); x.arc(cx, cy, R, 0, 7); x.strokeStyle = 'rgba(255,255,255,.14)'; x.stroke();
  if (sv * k > 0.5) { x.beginPath(); x.arc(cx, cy, R, -Math.PI / 2, -Math.PI / 2 + sv / 100 * k * 2 * Math.PI); x.strokeStyle = col[c]; x.stroke(); }
  x.globalAlpha = 1;
  text(num(D.score) ? String(Math.round(sv * k)) : '–', cx, cy + 30, `700 88px ${NUM}`, '#fff', 'center', a);
  a = eo(ph(2.8, 3.4));
  text(DECISION[c] === '–' ? 'Keine Bewertung' : DECISION[c], 285 + (1 - a) * 24, 858, `700 58px ${NUM}`, c === 'none' ? '#d5e2d8' : col[c], 'left', a);
  a = eo(ph(3.2, 3.8));
  text('Bestes Fenster', 285, 906, `500 26px ${TXT}`, '#a9b9ad', 'left', a);
  text(D.best ? winText(D.best) : 'kein Fenster', 285 + (1 - a) * 24, 966, `700 60px ${NUM}`, '#fff', 'left', a);
  // Stundenband 6 bis 21 Uhr
  for (let i = 0; i < 16; i++) {
    const s = D.scores[i], u = eo(ph(4.3 + i * 0.06, 4.8 + i * 0.06)), h = (num(s) ? 16 + 54 * s / 100 : 8) * u, bx = 40 + i * 40;
    if (u <= 0) continue;
    box(bx, 1100 - h, 37, h, 5, num(s) ? col[cls(s)] : 'rgba(255,255,255,.18)');
    if (i % 3 === 0) text(String(S.plan.h0 + i), bx + 18, 1130, `500 21px ${TXT}`, '#a9b9ad', 'center', u);
  }
  if (D.best) {
    const u = eo(ph(5.3, 5.9)), x0 = 40 + (D.best.from - S.plan.h0) * 40, x1 = 40 + (D.best.to - S.plan.h0) * 40 - 3;
    if (u > 0 && x1 > x0) { x.globalAlpha = u; x.fillStyle = '#fff'; x.fillRect(x0, 1016, (x1 - x0) * u, 4); x.globalAlpha = 1; }
  }
  // Kennzahlen zur besten Stunde
  const hr = D.hr;
  if (hr) {
    const facts = [[`${hr.speed ?? '–'} km/h`, `Wind ${dirLabel(hr.dir)}`], [`${hr.gust ?? '–'} km/h`, 'Böen'], [num(hr.cloudBase) ? `${hr.cloudBase} m` : '–', 'Wolkenbasis'], [num(hr.thermalTop) ? `${hr.thermalTop} m` : '–', 'Thermik bis']];
    facts.forEach(([v, l], i) => {
      const u = eo(ph(6.4 + i * 0.22, 7 + i * 0.22)), fx = 40 + i * 163;
      text(v, fx, 1190 + (1 - u) * 14, `700 38px ${NUM}`, '#fff', 'left', u); text(l, fx, 1218, `500 20px ${TXT}`, '#a9b9ad', 'left', u);
    });
    if (num(hr.dir)) {
      const u = eo(ph(6.4, 7.2));
      x.save(); x.globalAlpha = u; x.font = `700 38px ${NUM}`; x.translate(40 + x.measureText(facts[0][0]).width + 24, 1177); x.rotate((hr.dir + 180 + (1 - u) * 160) * Math.PI / 180);
      x.strokeStyle = '#6cc3e2'; x.lineWidth = 4; x.lineCap = 'round'; x.lineJoin = 'round'; x.beginPath(); x.moveTo(0, 12); x.lineTo(0, -12); x.moveTo(-7, -4); x.lineTo(0, -12); x.lineTo(7, -4); x.stroke(); x.restore();
    }
  }
  // Kurz erklärt: die drei wichtigsten Gründe
  const out = 1 - ph(13.2, 13.6);
  D.why.forEach((w, i) => {
    const u = eo(ph(9 + i * 0.75, 9.6 + i * 0.75)) * out, y = 462 + i * 96, bx = 40 - (1 - u) * 46;
    if (u <= 0) return;
    x.globalAlpha = u; box(bx, y, 640, 82, 16, 'rgba(8,16,12,.8)');
    x.beginPath(); x.arc(bx + 42, y + 41, 22, 0, 7); x.fillStyle = w.lvl === 'ok' ? col.go : w.lvl === 'warn' ? col.check : col.no; x.fill();
    x.globalAlpha = 1;
    text(w.lvl === 'ok' ? '✓' : w.lvl === 'warn' ? '!' : '✕', bx + 42, y + 51, `700 28px ${TXT}`, '#0a140e', 'center', u);
    x.font = `700 26px ${TXT}`; text(fit(String(w.k || ''), 540), bx + 80, y + 35, `700 26px ${TXT}`, '#fff', 'left', u);
    x.font = `400 22px ${TXT}`; text(fit(String(w.t || ''), 540), bx + 80, y + 65, `400 22px ${TXT}`, '#c9d6cc', 'left', u);
  });
  // Schluss
  a = eo(ph(13.6, 14.2));
  if (a > 0) {
    x.globalAlpha = a * 0.82; box(40, 520, 640, 150, 20, 'rgba(8,16,12,.86)'); x.globalAlpha = 1;
    text('Der Entscheid fällt vor Ort', W / 2, 588 + (1 - a) * 12, `700 50px ${NUM}`, '#fff', 'center', a);
    text('Wind, Wolken und Schirme am Start anschauen', W / 2, 636, `500 25px ${TXT}`, '#c9d6cc', 'center', a);
  }
  text(`AFC · Prognose von ${whenTxt(D.saved || S.plan.fetchedAt)}${sc?.draped ? ' · Luftbild © swisstopo' : ''} · AFC kann Fehler machen`, W / 2, 1262, `500 18px ${TXT}`, '#8fa095', 'center', 1);
}
/* ---- Video aufnehmen (so lange wie der Film) und danach teilen oder sichern */
function briefRecord() {
  const cv = $('#briefC'), btn = $('#briefRec');
  if (!BR.data || !cv || BR.rec) return;
  if (BR.file) return briefSend();
  const mime = ['video/mp4;codecs=avc1.42E01E', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm'].find(m => { try { return MediaRecorder.isTypeSupported(m); } catch { return false; } });
  if (!mime) { toast('Dieses Gerät kann hier kein Video aufnehmen.'); return; }
  let rec;
  try { rec = new MediaRecorder(cv.captureStream(30), { mimeType: mime, videoBitsPerSecond: 5000000 }); } catch (e) { toast('Die Aufnahme liess sich nicht starten: ' + errTxt(e)); return; }
  const parts = [], D = BR.data, tok = BR.tok;
  rec.ondataavailable = e => { if (e.data?.size) parts.push(e.data); };
  rec.onstop = () => {
    if (tok !== BR.tok) return;
    BR.rec = null;
    const ext = mime.startsWith('video/mp4') ? 'mp4' : 'webm';
    BR.file = new File(parts, `${D.file || `AFC-Briefing-${D.s.id}-${D.date}`}.${ext}`, { type: mime.split(';')[0] });
    btn.disabled = false; btn.textContent = navigator.canShare?.({ files: [BR.file] }) ? 'Video teilen' : 'Video sichern';
    toast('Das Video ist bereit.');
  };
  BR.rec = rec; BR.t = 0; btn.disabled = true; btn.textContent = 'Aufnahme läuft …';
  rec.start(); briefPlay(true);
}
function briefRecEnd() { BR.playing = false; BR.t = BR.len; briefSync(); try { BR.rec?.stop(); } catch { BR.rec = null; } }
async function briefSend() {
  const f = BR.file, D = BR.data;
  if (!f || !D) return;
  if (navigator.canShare?.({ files: [f] })) {
    try { await navigator.share({ files: [f], title: D.title || 'AFC Briefing ' + D.s.name, text: D.text || briefText(D) }); } catch (e) { if (e.name !== 'AbortError') toast('Teilen nicht möglich: ' + errTxt(e)); }
    return;
  }
  const u = URL.createObjectURL(f), a = document.createElement('a');
  a.href = u; a.download = f.name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 4000);
}
/** Briefing als Beitrag in die Gruppe: die anderen sehen den Film mit ihrem aktuellen Stand der Prognose. */
async function briefShare() {
  const D = BR.data;
  if (!D) return;
  if (!ME.user) { toast('Zum Teilen in der Gruppe brauchst du ein Konto.'); return; }
  const btn = $('#briefShare'); btn.disabled = true;
  try {
    groupSet(await jsonPost('/api/community', D.recap || D.dayclip ? { kind: 'report', text: D.text } : { kind: 'brief', siteId: D.s.id, siteName: D.s.name, date: D.date, text: briefText(D) }));
    toast('In der Gruppe geteilt'); btn.textContent = 'Geteilt ✓';
  } catch (e) { btn.disabled = false; toast('Nicht geteilt: ' + errTxt(e)); }
}

/* ------------------------------------------------------------------ Tagesclip (Lars 2026-11-26): der Tag als kurzer Film zum Teilen.
   Die Sonne zieht von 9 bis 17 Uhr über das Gelände, der Wind fliesst als Lichtstrom, jeder Startplatz leuchtet als Säule
   so hoch und hell wie sein Score zur Stunde. Läuft im Rahmen des Briefings (Aufnahme, Teilen, Gruppe). */
const DC_LEN = 17, DC_H0 = 9, DC_H1 = 17;
const dcHour = t => DC_H0 + (DC_H1 - DC_H0) * Math.min(1, Math.max(0, (t - 2.4) / 10.6));
const DC_SAY = { go: 'Guter Flugtag', ready: 'Guter Flugtag', check: 'Flugtag mit Fragezeichen', wait: 'Eher schwacher Tag', no: 'Kein Flugtag', none: 'Ohne Bewertung' };
/** Score eines Startplatzes zur Stunde h (auch zwischen vollen Stunden, weich gemischt). */
function dcScore(o, day, h) {
  const a = o.days?.[day]?.scores || [], i = Math.floor(h) - S.plan.h0, f = h - Math.floor(h), p = a[i], q = a[i + 1];
  if (!num(p)) return num(q) && f > 0.5 ? q : null;
  return num(q) ? p + (q - p) * f : p;
}
function dayClipOpen() {
  if (!S.plan) return;
  if (!window.AFC3D?.supported()) { toast('Dieses Gerät kann den Tagesclip nicht darstellen.'); return; }
  v3dEnd();
  V3.mode = 'brief';
  Object.assign(BR, { ids: [], k: 0, file: null });
  dlg('#v3dDlg', briefShell());
  $('#v3dT').textContent = 'Tagesclip';
  const l = $('#v3dLoad span'); if (l) l.textContent = 'Tagesclip wird vorbereitet …';
  dayClipLoad();
}
function dayClipText(D) {
  const b = D.top[0], rest = D.top.slice(1);
  return `AFC ${dayName(D.day)} ${dayDate(D.day)}: ${DC_SAY[cls(D.score)]}.${b ? ` Am besten ${nmFull(b.o)} (${b.s}, ${winText(b.best)})` : ''}${rest.length ? `, danach ${rest.map(r => `${nmFull(r.o)} ${r.s}`).join(', ')}` : ''}.${D.gw ? ` ${D.gw.k === 'foehn' ? 'Föhn' : 'Bise'}-${D.gw.lvl === 'danger' ? 'Gefahr' : 'Warnung'} ab ${D.gw.h} Uhr.` : ''} Der Entscheid fällt vor Ort.`;
}
async function dayClipLoad() {
  briefStop();
  const tok = BR.tok, day = S.day, date = S.plan.dates[day];
  Object.assign(BR, { k: 0, t: 0, last: 0, file: null, len: DC_LEN });
  $('#briefProg').innerHTML = '<i><b></b></i>';
  $('#briefRec').textContent = 'Als Video speichern'; $('#briefRec').disabled = false;
  $('#v3dLoad').hidden = false;
  try {
    const all = S.plan.sites.filter(o => !o.blocked && num(o.lat) && num(o.lon)), fav = all.filter(o => S.fav.has(o.id));
    const pool = fav.length >= 2 ? fav : all, best = o => o.days?.[day]?.best;
    const top = pool.filter(o => num(best(o)?.score)).sort((a, b) => best(b).score - best(a).score).slice(0, 3).map(o => ({ o, s: best(o).score, best: best(o) }));
    const c = top[0]?.o || pool[0];
    if (!c) throw new Error('keine Startplätze');
    regTo(c.lat, c.lon);
    $('#v3dSub').textContent = `${dayName(day)} ${dayDate(day)} · ${fav.length >= 2 ? 'deine Startplätze' : regName()}`;
    const hrs = []; for (let h = DC_H0; h <= DC_H1; h++) hrs.push(h);
    const [g, ds] = await Promise.all([thermalGrid().catch(() => null), Promise.all(hrs.map(h => thermalData(filmIso(date, h)).catch(() => null))), document.fonts?.load?.('700 60px "Barlow Condensed"').catch(() => {})]);
    if (tok !== BR.tok || V3.mode !== 'brief') return;
    const R = 14000, lat = c.lat, lon = c.lon;
    const dem = g ? await AFC3D.loadDem(DEM_URL, { lat, lon, radius: R }, { ...DEM_O, grid: g, timeout: 5000 }).catch(() => null) : null;
    if (tok !== BR.tok || V3.mode !== 'brief') return;
    await Promise.race([wnEnsure(lat, lon, R), new Promise(r => setTimeout(r, 4000))]);
    if (tok !== BR.tok || V3.mode !== 'brief') return;
    const sites = all.filter(o => haversineKm(lat, lon, o.lat, o.lon) * 1000 < R * 0.9);
    const face = num(c.aspects?.[0]) ? c.aspects[0] : 180;
    const D = BR.data = { dayclip: true, day, date, top, sites, ds, score: top[0]?.s ?? null, gw: gwOf(day), az0: face + 150, h: -1, sunAt: -9,
      file: `AFC-Tag-${date}`, title: `AFC ${dayName(day)} ${dayDate(day)}` };
    D.text = dayClipText(D);
    let sc = null;
    if (g) {
      try {
        sc = new AFC3D.Scene(null, g, { size: [BR_W, BR_H], interactive: false, manual: true, fov: 42 });
        sc.still = false; sc.cloudsOn = false; sc.glow = sc._glow = 1; sc.dusk = duskK();
        sc.setArea({ lat, lon, radius: R, n: dem ? 221 : 121, dem });
        sc.flyTo({ lat, lon, alt: sc.ground(lat, lon) - 300, az: D.az0, el: 33, dist: R * 2.1 }, 0);
        const d0 = ds.find(Boolean);
        if (d0 && window.AFCMotion) { D.sim = AFCMotion.wind(sc, windSampler(d0), { n: innerWidth < 700 ? 9000 : 16000, glow: true }); sc.setStreaks('wind', D.sim); }
      } catch { sc?.destroy(); sc = null; }
    }
    BR.scene = sc;
    $('#briefNote').textContent = D.text;
    $('#v3dLoad').hidden = true;
    if (noMotion()) { BR.t = 14.6; briefDraw(0); briefSync(); } else briefPlay(true);
  } catch (e) { if (tok === BR.tok) v3dFail('Der Tagesclip konnte nicht geladen werden: ' + errTxt(e)); }
}
/** Ein Bild des Tagesclips: Titel, die Stunden laufen durch (Sonne, Wind, Lichtsäulen), Schlusskarte mit den Besten. */
function dayClipDraw(dt) {
  const cv = $('#briefC'), D = BR.data, x = cv.getContext('2d'), t = BR.t, W = BR_W, H = BR_H, sc = BR.scene, day = D.day;
  const ph = (a, b) => Math.min(1, Math.max(0, (t - a) / (b - a))), eo = v => 1 - Math.pow(1 - v, 3);
  const NUM = '"Barlow Condensed", "Barlow", system-ui, sans-serif', TXT = '"Barlow", system-ui, -apple-system, sans-serif', SKY = '#6cc3e2', SOFT = '#c9d6cc';
  const col = { go: cssVar('--go'), ready: cssVar('--ready'), check: cssVar('--check'), wait: cssVar('--wait'), no: cssVar('--no'), none: '#6b7a70' };
  const text = (s, px, py, font, fill, align = 'left', a = 1) => { if (a <= 0) return; x.globalAlpha = Math.min(1, a); x.font = font; x.fillStyle = fill; x.textAlign = align; x.fillText(tl(String(s)), px, py); x.globalAlpha = 1; };
  const fit = (s, max, font) => { x.font = font; if (x.measureText(s).width <= max) return s; let n = s.length; while (n > 3 && x.measureText(s.slice(0, n) + '…').width > max) n--; return s.slice(0, n).trimEnd() + '…'; };
  const box = (px, py, w, h, r, fill) => { x.beginPath(); if (x.roundRect) x.roundRect(px, py, w, h, r); else x.rect(px, py, w, h); x.fillStyle = fill; x.fill(); };
  const hh = dcHour(t), hi = Math.round(hh);
  x.setTransform(1, 0, 0, 1, 0, 0); x.globalAlpha = 1; x.textBaseline = 'alphabetic';
  // Gelände: Sonne wandert, Wind wechselt zur vollen Stunde, Säulen wachsen und schrumpfen mit dem Score
  if (sc) {
    if (Math.abs(hh - D.sunAt) > 0.12 || (t < 0.05 && D.sunAt < 0)) {
      D.sunAt = hh;
      const p = AFC3D.sunAt(Date.parse(filmIso(D.date, Math.floor(hh))) + (hh % 1) * 3600000, D.sites[0]?.lat ?? 46.65, D.sites[0]?.lon ?? 7.9);
      sc.setSun({ az: p.az, elev: Math.max(9, p.elev) });
    }
    const dH = D.ds[hi - DC_H0];
    if (hi !== D.h && dH && D.sim) { D.h = hi; D.sim.setField(windSampler(dH)); }
    if (Math.abs(hh - (D.pilAt ?? -9)) > 0.04) { D.pilAt = hh; pilSet(sc, D.sites.map(o => ({ o, s: dcScore(o, day, hh) })).filter(p => num(p.s)), 1.6); }
    sc.cam.az = D.az0 + t * 4.2; sc.cam.dist = sc.R * (2.1 - 0.45 * eo(Math.min(1, t / DC_LEN)));
    sc.renderNow(dt); x.drawImage(sc.canvas, 0, 0, W, H);
  } else { const g = x.createLinearGradient(0, 0, 0, H); g.addColorStop(0, '#34526f'); g.addColorStop(1, '#16241c'); x.fillStyle = g; x.fillRect(0, 0, W, H); }
  let g = x.createLinearGradient(0, 0, 0, 420); g.addColorStop(0, 'rgba(4,10,14,.88)'); g.addColorStop(1, 'rgba(4,10,14,0)'); x.fillStyle = g; x.fillRect(0, 0, W, 420);
  g = x.createLinearGradient(0, 860, 0, H); g.addColorStop(0, 'rgba(4,10,14,0)'); g.addColorStop(0.5, 'rgba(4,10,14,.82)'); g.addColorStop(1, 'rgba(4,10,14,.95)'); x.fillStyle = g; x.fillRect(0, 860, W, H - 860);
  // Namen der Besten über ihren Säulen (zur laufenden Stunde)
  const mid = 1 - ph(13.1, 13.6);
  if (sc && mid > 0) D.top.forEach((r, i) => {
    const p = sc.project(sc.toLocal(r.o.lat, r.o.lon, null)), s = dcScore(r.o, day, hh), a = eo(ph(2.2 + i * 0.25, 2.9 + i * 0.25)) * mid;
    if (!p || p.y < 330 || p.y > 900 || p.x < 30 || p.x > W - 30 || a <= 0) return;
    const lbl = `${nmFull(r.o)}${num(s) ? ' ' + Math.round(s) : ''}`, f = `600 24px ${TXT}`; x.font = f; const w = x.measureText(lbl).width + 26;
    const bx = Math.min(W - w - 16, Math.max(16, p.x - w / 2)), by = p.y + 18;
    x.globalAlpha = a * 0.85; box(bx, by, w, 38, 19, 'rgba(4,10,14,.78)'); x.globalAlpha = 1;
    text(lbl, bx + w / 2, by + 27, f, num(s) ? col[cls(s)] : SOFT, 'center', a);
  });
  // Kopf: Tag und Aussage
  let a = eo(ph(0.15, 0.9));
  x.save(); if ('letterSpacing' in x) x.letterSpacing = '5px';
  text('AFC TAGESCLIP', 40, 92 - (1 - a) * 18, `600 26px ${TXT}`, SKY, 'left', a); x.restore();
  const dl = new Date(D.date + 'T12:00').toLocaleDateString('de-CH', { weekday: 'long', day: 'numeric', month: 'long' });
  let fs = 70; x.font = `700 ${fs}px ${NUM}`; while (fs > 46 && x.measureText(dl).width > 640) { fs -= 2; x.font = `700 ${fs}px ${NUM}`; }
  text(fit(dl, 640, `700 ${fs}px ${NUM}`), 40, 172, `700 ${fs}px ${NUM}`, '#fff', 'left', eo(ph(0.3, 1.1)));
  const c = cls(D.score);
  text(DC_SAY[c], 40, 224, `600 36px ${TXT}`, c === 'none' ? SOFT : col[c], 'left', eo(ph(0.8, 1.5)));
  // Föhn/Bise: Warnstreifen mit pulsierendem Rand
  if (D.gw) {
    const u = eo(ph(1.6, 2.2)) * mid, pu = 0.55 + 0.45 * Math.sin(t * 4);
    if (u > 0) {
      x.globalAlpha = u; box(40, 252, 640, 60, 14, 'rgba(60,8,8,.72)');
      x.lineWidth = 3; x.strokeStyle = `rgba(255,${D.gw.lvl === 'danger' ? 70 : 150},70,${(0.5 + 0.5 * pu).toFixed(3)})`; x.stroke(); x.globalAlpha = 1;
      text(`${D.gw.k === 'foehn' ? 'Föhn' : 'Bise'}: ${D.gw.lvl === 'danger' ? 'Gefahr' : 'Vorsicht'} ab ${D.gw.h} Uhr`, 64, 292, `700 28px ${TXT}`, '#ffd2c4', 'left', u);
    }
  }
  // Mitte: die Uhr läuft, darunter das Band der Stunden (Farbe = bester Score der Gegend zur Stunde)
  a = eo(ph(2, 2.7)) * mid;
  if (a > 0) {
    const hr = Math.floor(hh), mi = Math.floor((hh % 1) * 60 / 15) * 15;
    text(`${hr}:${String(mi).padStart(2, '0')}`, 40, 1060, `700 120px ${NUM}`, '#fff', 'left', a);
    const now = D.sites.map(o => ({ o, s: dcScore(o, day, hh) })).filter(p => num(p.s)).sort((p, q) => q.s - p.s)[0];
    if (now) {
      text('Jetzt am besten', 300, 990, `500 26px ${TXT}`, '#a9b9ad', 'left', a);
      text(fit(nmFull(now.o), 380, `700 46px ${NUM}`), 300, 1042, `700 46px ${NUM}`, '#fff', 'left', a);
      const sv = Math.round(now.s), sc2 = cls(sv); x.font = `700 46px ${NUM}`;
      text(String(sv), 680, 1042, `700 46px ${NUM}`, col[sc2], 'right', a);
    }
    const n = DC_H1 - DC_H0 + 1, bw = 640 / n;
    for (let i = 0; i < n; i++) {
      const h = DC_H0 + i, s = Math.max(-1, ...D.sites.map(o => o.days?.[day]?.scores?.[h - S.plan.h0] ?? -1)), on = h <= hh + 0.5;
      x.globalAlpha = a * (on ? 1 : 0.35); box(40 + i * bw, 1100, bw - 4, 14, 5, s >= 0 ? col[cls(s)] : 'rgba(255,255,255,.2)'); x.globalAlpha = 1;
      if (i % 2 === 0) text(String(h), 40 + i * bw + (bw - 4) / 2, 1146, `500 21px ${TXT}`, '#a9b9ad', 'center', a);
    }
    const px = 40 + (hh - DC_H0 + 0.5) * bw - 2;
    x.globalAlpha = a; x.beginPath(); x.arc(px, 1107, 11, 0, 7); x.fillStyle = '#fff'; x.fill(); x.globalAlpha = 1;
  }
  // Schluss: die drei Besten des Tages
  a = eo(ph(13.4, 14.1));
  if (a > 0) {
    x.fillStyle = `rgba(4,10,14,${(0.5 * a).toFixed(3)})`; x.fillRect(0, 0, W, H);
    text('Die Besten heute', 40, 420 + (1 - a) * 16, `700 58px ${NUM}`, '#fff', 'left', a);
    D.top.forEach((r, i) => {
      const u = eo(ph(13.7 + i * 0.3, 14.4 + i * 0.3)), y = 470 + i * 150, bx = 40 + (1 - u) * 40, k = cls(r.s);
      if (u <= 0) return;
      x.globalAlpha = u * 0.88; box(bx, y, 640, 128, 20, 'rgba(8,16,20,.86)'); x.globalAlpha = 1;
      x.globalAlpha = u; x.beginPath(); x.arc(bx + 66, y + 64, 40, 0, 7); x.fillStyle = col[k]; x.fill(); x.globalAlpha = 1;
      text(String(r.s), bx + 66, y + 80, `700 44px ${NUM}`, '#0a140e', 'center', u);
      text(fit(nmFull(r.o), 500, `700 42px ${NUM}`), bx + 128, y + 58, `700 42px ${NUM}`, '#fff', 'left', u);
      text(`${winText(r.best)} · ${DECISION[k]}`, bx + 128, y + 98, `500 26px ${TXT}`, SOFT, 'left', u);
    });
    if (!D.top.length) text('Heute ohne Fenster', 40, 520, `500 32px ${TXT}`, SOFT, 'left', a);
    const u = eo(ph(15, 15.6));
    text('Der Entscheid fällt vor Ort', W / 2, 1060, `700 44px ${NUM}`, '#fff', 'center', u);
    text('Wind, Wolken und Schirme am Start anschauen', W / 2, 1104, `500 24px ${TXT}`, SOFT, 'center', u);
  }
  text(`AFC · Prognose von ${whenTxt(S.plan.fetchedAt)}${sc?.dem ? ' · Gelände © swisstopo' : ''} · AFC kann Fehler machen`, W / 2, 1262, `500 18px ${TXT}`, '#8fa095', 'center', 1);
}

/* ------------------------------------------------------------------ Saison-Rückblick: das Flugjahr als kurzer Film (läuft im Rahmen des Briefings) */
const RC_LEN = 22;
const recapYears = () => [...new Set((LB.data?.flights || []).map(f => f.date.slice(0, 4)))].sort().reverse();
const recapYear = () => { const ys = recapYears(); return LB.year !== 'all' && ys.includes(LB.year) ? LB.year : ys[0] || null; };
function recapText(st) {
  const L = LG(), fl = n => `${n} ${n === 1 ? 'Flug' : 'Flüge'}`;
  return `Mein Flugjahr ${st.year}: ${fl(st.n)}${st.min ? `, ${L.fmtDur(st.min)} h in der Luft` : ''} an ${st.days} ${st.days === 1 ? 'Tag' : 'Tagen'}${st.sites.length > 1 ? `, ${st.sites.length} Startplätze` : ''}.${st.longest ? ` Längster Flug ${L.fmtDur(st.longest.durMin)} h${st.longest.siteName ? ` (${st.longest.siteName})` : ''}.` : ''}${st.highest ? ` Höchster Punkt ${Math.round(st.highest.maxAlt)} m.` : ''}`;
}
function recapOpen(y = recapYear()) {
  if (!y || !LG()) { toast('Für den Rückblick braucht es mindestens einen Flug im Flugbuch.'); return; }
  v3dEnd();
  V3.mode = 'brief';
  Object.assign(BR, { ids: [], k: 0, file: null });
  dlg('#v3dDlg', briefShell({ y, years: recapYears() }));
  recapLoad(y);
}
async function recapLoad(y) {
  briefStop();
  const tok = BR.tok, st = LG().seasonStats(LB.data.flights, y);
  Object.assign(BR, { k: 0, t: 0, last: 0, file: null, len: RC_LEN });
  $('#v3dSub').textContent = `Flugjahr ${y} · ${st.n} ${st.n === 1 ? 'Flug' : 'Flüge'}`;
  $('#briefProg').innerHTML = '<i><b></b></i>';
  $('#briefRec').textContent = 'Als Video speichern'; $('#briefRec').disabled = false;
  $$('#v3dDlg [data-act="recapyear"]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.v === y)));
  $('#v3dLoad').hidden = false;
  try {
    // Schauplatz: der meistbesuchte Startplatz mit bekannter Lage, sonst der Start der ersten Spur. Darüber die Spuren des Jahres.
    const home = S.plan ? st.sites.map(x => x.id && siteById(x.id)).find(x => x && num(x.lat)) || null : null;
    const tr = st.flights.filter(f => f.track?.line?.length > 2);
    const c = home ? { lat: home.lat, lon: home.lon } : tr[0] ? { lat: tr[0].track.line[0][0], lon: tr[0].track.line[0][1] } : null;
    if (c) regTo(c.lat, c.lon);
    const [g] = await Promise.all([thermalGrid().catch(() => null), document.fonts?.load?.('700 60px "Barlow Condensed"').catch(() => {})]);
    if (tok !== BR.tok || V3.mode !== 'brief') return;
    const az0 = (num(home?.aspects?.[0]) ? home.aspects[0] : 180) + 135;
    let sc = null, shown = 0;
    if (c && g && window.AFC3D?.supported() && g.la0 < c.lat && c.lat < g.la0 + g.ny * g.dla && g.lo0 < c.lon && c.lon < g.lo0 + g.nx * g.dlo) {
      const near = tr.filter(f => haversineKm(c.lat, c.lon, f.track.line[0][0], f.track.line[0][1]) < 5).slice(-40);
      const ext = Math.max(0, ...near.flatMap(f => f.track.line.map(p => haversineKm(c.lat, c.lon, p[0], p[1])))) * 1000;
      const R = Math.round(Math.min(11000, Math.max(5200, ext * 1.1 + 600)));
      const dem = await AFC3D.loadDem(DEM_URL, { ...c, radius: R }, { ...DEM_O, grid: g, timeout: 4000 }).catch(() => null);
      if (tok !== BR.tok || V3.mode !== 'brief') return;
      try {
        sc = new AFC3D.Scene(null, g, { size: [BR_W, BR_H], interactive: false, manual: true, fov: 42 });
        sc.setArea({ ...c, radius: R, n: dem ? 221 : 121, dem });
        sc.flyTo({ ...c, alt: sc.ground(c.lat, c.lon) - R * 0.04, az: az0, el: 25, dist: R * 1.6 }, 0);
        sc.setSun({ az: 215, elev: 38 });
        const kLon = Math.cos(c.lat * D2R) * 111320, inside = p => Math.abs(p[0] - c.lat) * 111320 < R * 0.97 && Math.abs(p[1] - c.lon) * kLon < R * 0.97;
        const lines = near.map(f => { const l = f.track.line, n = l.findIndex(p => !inside(p)); return (n < 0 ? l : l.slice(0, n)).map(p => [p[0], p[1], Math.max(p[2], sc.ground(p[0], p[1]) + 4)]); }).filter(l => l.length > 1);
        shown = lines.length;
        sc.setLines('trkH', lines.map(pts => ({ pts, color: [0, 0, 0, 0.4], width: 5.5 })), { xray: false });
        sc.setLines('trk', lines.map(pts => ({ pts, color: [1, 0.8, 0.32, 0.95], width: 2.8 })), { xray: true });
        sc.setDrape(BASES.photo.url);
      } catch { sc?.destroy(); sc = null; }
    }
    const D = BR.data = { recap: true, st, az0, name: ME.user?.name?.split(' ')[0] || '', file: `AFC-Rueckblick-${y}`, title: `Mein Flugjahr ${y}`, text: recapText(st) };
    $('#briefNote').textContent = D.text + (shown ? ` Im Hintergrund: ${home ? home.name : 'dein Fluggebiet'} mit ${shown === 1 ? 'deiner Spur' : `${shown} deiner Spuren`}.` : '');
    BR.scene = sc;
    $('#v3dLoad').hidden = true;
    if (noMotion()) { BR.t = 7.6; briefDraw(0); briefSync(); } else briefPlay(true);
  } catch (e) { if (tok === BR.tok) v3dFail('Der Rückblick konnte nicht geladen werden: ' + errTxt(e)); }
}
/** Ein Bild des Rückblicks zum Zeitpunkt BR.t: Titel, Zahlen, Monate, Höhepunkte, Startplätze, Schluss. */
function recapDraw(dt) {
  const cv = $('#briefC'), D = BR.data, st = D.st, L = LG();
  const x = cv.getContext('2d'), t = BR.t, W = BR_W, H = BR_H, sc = BR.scene;
  const ph = (a, b) => Math.min(1, Math.max(0, (t - a) / (b - a))), eo = v => 1 - Math.pow(1 - v, 3);
  const win = (a, b) => eo(ph(a, a + 0.6)) * (1 - ph(b - 0.45, b));
  const NUM = '"Barlow Condensed", "Barlow", system-ui, sans-serif', TXT = '"Barlow", system-ui, -apple-system, sans-serif', SKY = '#6cc3e2', SOFT = '#c9d6cc', GOLD = '#ffcc52';
  const text = (s, px, py, font, fill, align = 'left', a = 1) => { if (a <= 0) return; x.globalAlpha = Math.min(1, a); x.font = font; x.fillStyle = fill; x.textAlign = align; x.fillText(tl(String(s)), px, py); x.globalAlpha = 1; };
  const fit = (s, max, font) => { x.font = font; if (x.measureText(s).width <= max) return s; let n = s.length; while (n > 3 && x.measureText(s.slice(0, n) + '…').width > max) n--; return s.slice(0, n).trimEnd() + '…'; };
  const box = (px, py, w, h, r, fill) => { x.beginPath(); if (x.roundRect) x.roundRect(px, py, w, h, r); else x.rect(px, py, w, h); x.fillStyle = fill; x.fill(); };
  const fl = n => (n === 1 ? 'Flug' : 'Flüge'), dateLong = d => new Date(d + 'T12:00').toLocaleDateString('de-CH', { weekday: 'long', day: 'numeric', month: 'long' });
  const where = f => [f.siteName, ddmm(f.date)].filter(Boolean).join(' · ');
  x.setTransform(1, 0, 0, 1, 0, 0); x.globalAlpha = 1; x.textBaseline = 'alphabetic';
  if (sc) { sc.cam.az = D.az0 + t * 4.4; sc.renderNow(dt); x.drawImage(sc.canvas, 0, 0, W, H); }
  else { const g = x.createLinearGradient(0, 0, 0, H); g.addColorStop(0, '#34526f'); g.addColorStop(1, '#16241c'); x.fillStyle = g; x.fillRect(0, 0, W, H); }
  // Abdunkeln: am Anfang und am Schluss bleibt das Gelände heller
  const dim = 0.3 + 0.3 * ph(2.6, 3.6) - 0.22 * ph(20.4, 21.2);
  x.fillStyle = `rgba(6,14,10,${dim.toFixed(3)})`; x.fillRect(0, 0, W, H);
  let g = x.createLinearGradient(0, 0, 0, 380); g.addColorStop(0, 'rgba(6,14,10,.9)'); g.addColorStop(1, 'rgba(6,14,10,0)'); x.fillStyle = g; x.fillRect(0, 0, W, 380);
  g = x.createLinearGradient(0, 900, 0, H); g.addColorStop(0, 'rgba(6,14,10,0)'); g.addColorStop(1, 'rgba(6,14,10,.94)'); x.fillStyle = g; x.fillRect(0, 900, W, H - 900);
  // Kopf
  let a = eo(ph(0.15, 0.9));
  x.save(); if ('letterSpacing' in x) x.letterSpacing = '5px';
  text('AFC RÜCKBLICK', 40, 92 - (1 - a) * 18, `600 26px ${TXT}`, SKY, 'left', a); x.restore();
  text(st.year, W - 40, 96, `700 44px ${NUM}`, '#fff', 'right', eo(ph(3.2, 3.9)) * (1 - ph(20.3, 20.7)));
  const head = (s, a2) => text(s, 40, 232 + (1 - Math.min(1, a2)) * 14, `700 62px ${NUM}`, '#fff', 'left', a2);
  // 1 Titel
  a = win(0.3, 3.3);
  if (a > 0) {
    text(D.name ? `${D.name}, dein Flugjahr` : 'Dein Flugjahr', W / 2, 560, `500 44px ${TXT}`, SOFT, 'center', a);
    x.save(); x.translate(W / 2, 800); const z = 0.86 + 0.14 * eo(ph(0.3, 1.5)); x.scale(z, z);
    text(st.year, 0, 0, `700 290px ${NUM}`, '#fff', 'center', a); x.restore();
    x.globalAlpha = a; x.fillStyle = GOLD; x.fillRect(W / 2 - 120 * eo(ph(0.9, 1.8)), 850, 240 * eo(ph(0.9, 1.8)), 6); x.globalAlpha = 1;
  }
  // 2 Die grossen Zahlen
  if (t > 3 && t < 8.5) {
    head('Das war deine Saison', win(3.2, 8.4));
    const rows = [[k => String(Math.round(st.n * k)), fl(st.n)], st.min ? [k => L.fmtDur(Math.round(st.min * k)), 'Stunden in der Luft'] : null, [k => String(Math.round(st.days * k)), st.days === 1 ? 'Flugtag' : 'Flugtage'], st.km >= 1 ? [k => String(Math.round(st.km * k)), 'Kilometer vom Start zur Landung'] : null].filter(Boolean);
    rows.forEach(([val, label], i) => {
      const t0 = 3.5 + i * 0.5, u = eo(ph(t0, t0 + 0.7)) * (1 - ph(7.95, 8.4)), y = 430 + i * 205;
      text(val(eo(ph(t0, t0 + 1.9))), 40 - (1 - Math.min(1, u)) * 30, y, `700 150px ${NUM}`, i === 0 ? GOLD : '#fff', 'left', u);
      text(label, 44, y + 46, `500 32px ${TXT}`, SOFT, 'left', u);
    });
  }
  // 3 Monate
  if (t > 8 && t < 13) {
    const out = 1 - ph(12.35, 12.8), byMin = st.min > 0, v = m => (byMin ? m.min : m.n), mx = Math.max(1, ...st.per.map(v)), topI = st.per.reduce((b, m, i) => (v(m) > v(st.per[b]) ? i : b), 0);
    head(byMin ? 'Flugstunden je Monat' : 'Flüge je Monat', win(8.4, 12.8));
    st.per.forEach((m, i) => {
      const u = eo(ph(8.6 + i * 0.07, 9.5 + i * 0.07)), h = (v(m) ? 14 + 420 * v(m) / mx : 5) * u, bx = 48 + i * 52;
      x.globalAlpha = out * (u > 0 ? 1 : 0); box(bx, 880 - h, 44, h, 8, i === topI && v(m) ? GOLD : v(m) ? 'rgba(255,255,255,.86)' : 'rgba(255,255,255,.22)'); x.globalAlpha = 1;
      text(MONTHS[i].slice(0, 1), bx + 22, 922, `600 26px ${TXT}`, i === topI ? '#fff' : '#a9b9ad', 'center', out * eo(ph(8.4, 9)));
    });
    const tm = st.per[topI], u = eo(ph(10.2, 10.9)) * out;
    if (v(tm)) {
      text('Stärkster Monat', 40, 1010, `500 28px ${TXT}`, SKY, 'left', u);
      text(MONTHS[topI], 40 - (1 - Math.min(1, u)) * 24, 1086, `700 84px ${NUM}`, '#fff', 'left', u);
      text(`${tm.n} ${fl(tm.n)}${tm.min ? ' · ' + L.fmtDur(tm.min) + ' h' : ''}`, 40, 1134, `500 30px ${TXT}`, SOFT, 'left', u);
    }
  }
  // 4 Höhepunkte
  if (t > 12.4 && t < 17.7) {
    const out = 1 - ph(17.15, 17.6), bd = st.bestDay;
    head('Deine Höhepunkte', win(12.8, 17.6));
    const cards = [
      bd && st.days > 1 ? ['Bester Tag', dateLong(bd.date), `${bd.n} ${fl(bd.n)}${bd.min ? ' · ' + L.fmtDur(bd.min) + ' h in der Luft' : ''}`] : null,
      st.longest ? ['Längster Flug', L.fmtDur(st.longest.durMin) + ' h', where(st.longest)] : null,
      st.highest ? ['Höchster Punkt', Math.round(st.highest.maxAlt) + ' m', where(st.highest)] : null,
      st.farthest && st.farthest.km >= 1 ? ['Weitester Flug', String(st.farthest.km).replace('.', ',') + ' km', where(st.farthest)] : null,
      st.climb ? ['Stärkstes Steigen', '+' + st.climb.track.climbMax.toFixed(1).replace('.', ',') + ' m/s', where(st.climb)] : null
    ].filter(Boolean).slice(0, 4);
    cards.forEach(([k, val, sub], i) => {
      const u = eo(ph(12.9 + i * 0.55, 13.6 + i * 0.55)) * out, y = 300 + i * 212, bx = 40 - (1 - Math.min(1, u)) * 60;
      if (u <= 0) return;
      x.globalAlpha = u; box(bx, y, 640, 188, 22, 'rgba(8,16,12,.8)'); box(bx, y + 24, 6, 140, 3, GOLD); x.globalAlpha = 1;
      text(k, bx + 34, y + 50, `500 27px ${TXT}`, SKY, 'left', u);
      const f = k === 'Bester Tag' ? `700 58px ${NUM}` : `700 78px ${NUM}`;
      text(fit(val, 580, f), bx + 34, y + (k === 'Bester Tag' ? 118 : 124), f, '#fff', 'left', u);
      text(fit(sub, 580, `500 25px ${TXT}`), bx + 34, y + 162, `500 25px ${TXT}`, SOFT, 'left', u);
    });
    if (!cards.length) text('Trage Dauer und Höhe ein oder lade IGC-Dateien: dann stehen hier deine Höhepunkte.', W / 2, 640, `500 26px ${TXT}`, SOFT, 'center', win(12.9, 17.6));
  }
  // 5 Startplätze
  if (t > 17.2 && t < 20.9) {
    const out = 1 - ph(20.35, 20.8), top = st.sites.slice(0, 4), mx = Math.max(1, ...top.map(s => s.n));
    head(st.sites.length === 1 ? 'Dein Startplatz' : 'Deine Startplätze', win(17.6, 20.8));
    top.forEach((s, i) => {
      const u = eo(ph(17.7 + i * 0.3, 18.4 + i * 0.3)) * out, k = eo(ph(17.9 + i * 0.3, 19.2 + i * 0.3)), y = 380 + i * 168;
      let px = 54; x.font = `700 ${px}px ${NUM}`;
      while (px > 40 && x.measureText(s.name).width > 470) { px -= 2; x.font = `700 ${px}px ${NUM}`; }
      text(fit(s.name, 470, `700 ${px}px ${NUM}`), 40, y, `700 ${px}px ${NUM}`, '#fff', 'left', u);
      text(`${s.n}×${s.min ? ' · ' + L.fmtDur(s.min) + ' h' : ''}`, W - 40, y, `600 32px ${NUM}`, SOFT, 'right', u);
      x.globalAlpha = Math.min(1, u); box(40, y + 22, 640, 14, 7, 'rgba(255,255,255,.16)'); if (k > 0.01) box(40, y + 22, Math.max(14, 640 * s.n / mx * k), 14, 7, i === 0 ? GOLD : 'rgba(255,255,255,.86)'); x.globalAlpha = 1;
    });
    if (st.sites.length > 4) text(`und ${st.sites.length - 4} ${st.sites.length - 4 === 1 ? 'weiterer' : 'weitere'}`, 40, 380 + 4 * 168 - 30, `500 28px ${TXT}`, SOFT, 'left', eo(ph(19.1, 19.7)) * out);
  }
  // 6 Schluss
  a = eo(ph(20.7, 21.4));
  if (a > 0) {
    x.globalAlpha = a * 0.84; box(40, 500, 640, 250, 24, 'rgba(8,16,12,.86)'); x.globalAlpha = 1;
    text(`Flugjahr ${st.year}`, W / 2, 596 + (1 - a) * 14, `700 84px ${NUM}`, '#fff', 'center', a);
    text(`${st.n} ${fl(st.n)}${st.min ? ' · ' + L.fmtDur(st.min) + ' h' : ''} · ${st.days} ${st.days === 1 ? 'Flugtag' : 'Flugtage'}`, W / 2, 652, `600 32px ${TXT}`, GOLD, 'center', a);
    text('Auf viele weitere schöne Flüge', W / 2, 706, `500 27px ${TXT}`, SOFT, 'center', a);
  }
  text(`AFC · aus deinem Flugbuch${sc?.draped ? ' · Luftbild © swisstopo' : ''}`, W / 2, 1262, `500 18px ${TXT}`, '#8fa095', 'center', 1);
}

/* ------------------------------------------------------------------ Flugfilm (Lars 2026-12-12): nach dem Flug läuft die eigene Spur
   als Film von 15 bis 25 Sekunden durch die echte 3D-Welt (welt3.js), mit den Bärten des Flugs und Wolken an der prognostizierten Basis.
   Bild für Bild gezeichnet (flugfilm.js, Regie in flugfilm-regie.js), als MP4 speicher- und teilbar. Nach einem IGC-Import startet er von selbst. */
const FFM = { film: null, tok: 0, blob: null, busy: false };
const ffAutoOn = () => store.get('ffAuto') !== false;
/** Kann dieses Gerät die echte Welt zeichnen? WebGPU, sonst WebGL2. */
const ffCan = () => !!window.AFCWelt && (!!navigator.gpu || (() => { try { return !!document.createElement('canvas').getContext('webgl2'); } catch { return false; } })());
const ffHasTrack = f => Array.isArray(f?.track?.line) && f.track.line.length > 2;
function ffHtml(f) {
  return `<div class="ff-wrap">
    <div class="ff-film" id="ffFilm" aria-hidden="true"></div>
    <div class="ff-load" id="ffLoad"><div class="ff-bar"><i id="ffBar"></i></div><p id="ffLoadT">Die Welt um deinen Flug wird geladen …</p></div>
    <div class="ff-top"><h2 id="ffT">Flugfilm</h2><button class="x-btn" type="button" data-act="ffclose" aria-label="Schliessen">×</button></div>
    <div class="ff-ctl" id="ffCtl" hidden>
      <button class="btn sec" type="button" data-act="ffplay">${PLAY_SVG} Nochmals</button>
      <button class="btn" type="button" data-act="ffsave" id="ffSave">Als Video speichern</button>
      <label class="ff-auto fine"><input type="checkbox" id="ffAuto"${ffAutoOn() ? ' checked' : ''}> Nach jedem IGC-Import zeigen</label>
    </div>
    <div class="ff-exp" id="ffExp" hidden><div class="ff-bar"><i id="ffExpBar"></i></div><p id="ffExpT">Video wird erstellt …</p><button class="btn sec btn-sm" type="button" data-act="ffstop">Abbrechen</button></div>
  </div>`;
}
/** Feine Spur und Tempo je Punkt aus der Original-IGC, wenn sie auf dem Server liegt (bei langen Flügen hat das Flugbuch nur einen Punkt je Minute,
    Kreise wären Zacken). null: der Film nimmt die vereinfachte Spur. */
async function ffFein(f) {
  if (!f.igc || !window.AFCIgc) return null;
  try {
    const r = await lbFetch('/api/logbook/igc/' + encodeURIComponent(f.id), { signal: AbortSignal.timeout(6000) });
    const a = r.ok ? window.AFCIgc.analyzeIgc(await r.text(), '', 2000) : null, p = a?.track.line[0], q = f.track.line[0];
    return a && a.durMin === f.durMin && Math.abs(p[0] - q[0]) < 1e-4 && Math.abs(p[1] - q[1]) < 1e-4 ? { line: a.track.line, speeds: a.speeds } : null;
  } catch { return null; }                                   // ohne Empfang läuft der Film trotzdem
}
/** Film zu einem Flug zeigen. auto: nach dem Import (spielt sofort); then: danach (zum Beispiel das Flugformular). */
async function ffOpen(id, { auto = false, then = null } = {}) {
  const f = LB.data?.flights.find(x => x.id === id);
  if (!ffHasTrack(f)) { toast('Zu diesem Flug gibt es keine Spur. Mit einer IGC-Datei macht AFC daraus einen Flugfilm.'); then?.(); return; }
  if (!ffCan()) { toast('Dieses Gerät kann die 3D-Welt nicht darstellen.'); then?.(); return; }
  const d = $('#ffDlg'); if (!d) return;
  ffEnd();
  const tok = ++FFM.tok;
  FFM.then = then; FFM.id = id;
  d.innerHTML = ffHtml(f);
  if (!d.open) d.showModal();
  try {
    const tFilm = performance.now();
    const [{ FlugFilm }, fein] = await Promise.all([import('/flugfilm.js'), ffFein(f)]);
    if (tok !== FFM.tok) return;
    const film = FFM.film = new FlugFilm($('#ffFilm'), fein ? { ...f, track: { ...f.track, line: fein.line } } : f, {
      webgl: !navigator.gpu, aspect: 9 / 16, name: String(ME.user?.name || '').trim().split(/\s+/)[0], speeds: fein?.speeds,
      onProgress: (_, k) => { const b = $('#ffBar'); if (b) b.style.width = Math.round(k * 100) + '%'; },
      onEnd: () => { const c = $('#ffCtl'); if (c) c.hidden = false; }
    });
    await film.ready;
    if (tok !== FFM.tok) return;
    useSpeed('flugfilm', performance.now() - tFilm);
    $('#ffLoad').classList.add('done');
    if (noMotion()) { film.seek(film.plan.T); await film.renderFrame(); $('#ffCtl').hidden = false; }
    else film.play();
    if (!auto) $('#ffCtl').hidden = false;
  } catch (e) {
    if (tok !== FFM.tok) return;
    console.error(e);
    // Spur ausserhalb der Schweiz: sagen, wo sie laut Flugdatei liegt. So sieht der Pilot auch, ob die Datei einen falschen Ort hat.
    if (e?.ohneWelt && !auto && !then) { ffOhne(f); return; }
    toast('Flugfilm nicht möglich: ' + errTxt(e));
    closeDlg(d);
  }
}
/** Statt des Films: warum es für diesen Flug keinen gibt. */
function ffOhne(f) {
  const l = $('#ffLoad'), [la, lo] = f.track.line[0], o = `${la.toFixed(4)}, ${lo.toFixed(4)}`;
  try { FFM.film?.destroy(); } catch { /* schon weg */ }
  FFM.film = null;
  if (!l) return;
  l.classList.add('ff-ohne');
  l.innerHTML = `<b>Kein Flugfilm für diesen Flug</b>
    <p>Laut der Flugdatei liegt der Start ausserhalb der Schweiz. Dort hat AFC noch kein Gelände für den Film.</p>
    <p class="ff-ort"><span>Start laut Datei</span> <b>${esc(o)}</b></p>
    <p>Stimmt der Ort nicht, hat das Gerät eine falsche Position aufgezeichnet.</p>`;
}
function ffEnd() {
  FFM.tok++;
  try { FFM.film?.destroy(); } catch { /* schon weg */ }
  FFM.film = null; FFM.blob = null; FFM.busy = false;
}
async function ffSave() {
  const film = FFM.film, f = LB.data?.flights.find(x => x.id === FFM.id);
  if (!film || FFM.busy) return;
  if (FFM.blob) { ffShare(); return; }
  FFM.busy = true; film._abort = false;
  const ex = $('#ffExp'), bar = $('#ffExpBar'), tx = $('#ffExpT'), ctl = $('#ffCtl');
  ex.hidden = false; ctl.hidden = true;
  try {
    FFM.blob = await film.exportVideo({ onProgress: k => { bar.style.width = Math.round(k * 100) + '%'; tx.textContent = `Video wird erstellt … ${Math.round(k * 100)} %`; } });
    FFM.name = `AFC-Flugfilm-${f?.date || 'flug'}${f?.start ? '-' + f.start.replace(':', '') : ''}.${FFM.blob.type.includes('mp4') ? 'mp4' : 'webm'}`;
    const b = $('#ffSave'); if (b) b.textContent = navigator.canShare ? 'Video teilen' : 'Video sichern';
    toast('Video fertig');
  } catch (e) {
    if (e?.name !== 'AbortError') toast('Video nicht erstellt: ' + errTxt(e));
  } finally { FFM.busy = false; ex.hidden = true; ctl.hidden = false; }
}
/** Teilen braucht ein frisches Antippen (iPhone), darum ein eigener Schritt nach dem Erstellen. */
async function ffShare() {
  const blob = FFM.blob; if (!blob) return;
  const file = new File([blob], FFM.name, { type: blob.type });
  if (navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file], title: 'Mein Flug' }); return; } catch (e) { if (e?.name === 'AbortError') return; }
  }
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = FFM.name; document.body.appendChild(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 4000);
}

/* ------------------------------------------------------------------ Webcam in 3D (Lars 2026-12-12): die gemeinsame Webcam eines Startplatzes
   steht an ihrem Ort in der echten Welt. Hineinfliegen legt ihr Foto deckungsgleich über die 3D-Welt. Wer sie hinterlegt hat, richtet sie aus
   (Standort antippen, Bild zur Deckung ziehen oder «Automatisch angleichen»). Gespeichert wird nur die Ausrichtung (geo), das Bild bleibt beim Betreiber. */
const WC = { view: null, tok: 0 };
async function wcOpen(id) {
  const s = siteById(id), c = camOf(id), d = $('#wcDlg');
  if (!s || !c || !d) return;
  if (!ffCan()) { toast('Dieses Gerät kann die 3D-Welt nicht darstellen.'); return; }
  wcEnd(); const tok = ++WC.tok;
  d.innerHTML = `<div class="wc-wrap"><div class="ff-top"><h2 id="wcT">Webcam ${esc(nmFull(s))}</h2><button class="x-btn" type="button" data-act="wcclose" aria-label="Schliessen">×</button></div><div class="wc-area" id="wcArea"><p class="wc-wait fine">Webcam-Bild und 3D-Welt werden geladen …</p></div></div>`;
  if (!d.open) d.showModal();
  try {
    const r = await fetch('/api/camimg?u=' + encodeURIComponent(c.u), { cache: 'no-store' });
    if (!r.ok) throw new Error('Die Adresse liefert kein Bild. Für 3D braucht es die Bildadresse der Webcam.');
    const at = r.headers.get('X-AFC-Image-Time'), img = URL.createObjectURL(await r.blob());
    if (tok !== WC.tok) { URL.revokeObjectURL(img); return; }
    WC.img = img;
    const { openCamView } = await import('/webcam3d.js');
    if (tok !== WC.tok) return;
    const area = $('#wcArea'); area.innerHTML = '';
    WC.view = openCamView(area, {
      site: { lat: s.lat, lon: s.lon, name: nmFull(s) }, webgl: !navigator.gpu, toast, focus: id,
      cams: [{ id, name: nmFull(s), img, geo: c.geo || null, at: at ? whenTxt(at) : '' }],
      canEdit: () => !!c.own,
      onSave: async (cid, geo) => { const j = await jsonPost('/api/cams', { id: cid, geo }, 'PUT'); CAMS.map = j.cams || CAMS.map; CAMS.at = Date.now(); }
    });
    await WC.view.ready;
  } catch (e) {
    if (tok !== WC.tok) return;
    console.error(e); toast('Webcam in 3D nicht möglich: ' + errTxt(e)); closeDlg(d);
  }
}
function wcEnd() { WC.tok++; try { WC.view?.destroy(); } catch { /* weg */ } WC.view = null; if (WC.img) { URL.revokeObjectURL(WC.img); WC.img = null; } }

/* ------------------------------------------------------------------ Am Start stehen (Gaussian Splat): ein Startplatz fotoecht zum Umschauen,
   eingebettet in die echte Welt. Liste /splats/index.json ({ sites: { <id>: true } }), je Startplatz /splats/<id>.json und die .spz-Datei. */
const SPL = { ids: new Set(), view: null, tok: 0 };
fetch('/splats/index.json').then(r => (r.ok ? r.json() : null)).then(j => { if (j?.sites) { SPL.ids = new Set(Object.keys(j.sites)); if ($('#siteDlg')?.open && S.detailData) renderSite(); } }).catch(() => {});
async function splOpen(id) {
  const s = siteById(id), d = $('#splDlg');
  if (!s || !d) return;
  splEnd(); const tok = ++SPL.tok;
  d.innerHTML = `<div class="wc-wrap"><div class="ff-top"><h2 id="splT">Am Start: ${esc(nmFull(s))}</h2><button class="x-btn" type="button" data-act="splclose" aria-label="Schliessen">×</button></div><div class="wc-area spl-area" id="splArea"></div><div class="ff-load" id="splLoad"><div class="ff-bar"><i id="splBar"></i></div><p>Der Startplatz wird geladen …</p></div><p class="spl-hint fine">Ziehen zum Umschauen, zwei Finger zum Zoomen</p></div>`;
  if (!d.open) d.showModal();
  try {
    const info = await (await fetch('/splats/' + encodeURIComponent(id) + '.json')).json();
    const { openSplatView } = await import('/startplatz-splat.js');
    if (tok !== SPL.tok) return;
    SPL.view = await openSplatView($('#splArea'), { info, base: '/splats/', webgl: !navigator.gpu, onProgress: k => { const b = $('#splBar'); if (b) b.style.width = Math.round(k * 100) + '%'; } });
    await SPL.view.ready;
    if (tok !== SPL.tok) return;
    $('#splLoad')?.classList.add('done');
    if (info.by) $('#splArea').insertAdjacentHTML('beforeend', `<p class="spl-by fine">Aufnahme ${esc(info.by)}${info.date ? ', ' + esc(info.date) : ''} · Gelände © swisstopo</p>`);
  } catch (e) {
    if (tok !== SPL.tok) return;
    console.error(e); toast('Startplatz nicht geladen: ' + errTxt(e)); closeDlg(d);
  }
}
function splEnd() { SPL.tok++; try { SPL.view?.destroy(); } catch { /* weg */ } SPL.view = null; }
