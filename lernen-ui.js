// Reiter «Lernen»: Übersicht nach Sparte und Stufe, Lektionsseiten mit eigenen Animationen und Kurz-Quiz.
// Die Inhalte kommen aus lib/lernen.js (window.AFCLernen). Kein fremdes Bild- oder Videomaterial: alle Animationen zeichnet AFC selbst.
(() => {
  const E = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const noMo = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
  const RC = ['', 'go', 'go', 'check', 'wait', 'no'];
  const meter = (n, label) => `<span class="ln-meter" role="img" aria-label="${label} ${n} von 5">${[1, 2, 3, 4, 5].map(i => `<i${i <= n ? ` class="on ${RC[n]}"` : ''}></i>`).join('')}</span>`;
  const st = { filt: 0, open: null, anim: 0, done: {} };
  try { st.filt = Number(localStorage.getItem('afc.learnLv')) || 0; st.done = JSON.parse(localStorage.getItem('afc.learnDone') || '{}'); } catch { /* privat */ }
  const save = () => { try { localStorage.setItem('afc.learnLv', String(st.filt)); localStorage.setItem('afc.learnDone', JSON.stringify(st.done)); } catch { /* privat */ } };
  const use = k => { try { if (typeof useAdd === 'function') useAdd('feat', k); } catch { /* egal */ } };

  /** Gleichbleibend gemischte Antworten: jede Frage hat ihre feste Reihenfolge (nicht immer die richtige zuerst). */
  const order = q => { let h = 0; for (const c of q.id) h = (h * 31 + c.charCodeAt(0)) >>> 0; const ix = q.opts.map((_, i) => i); for (let i = ix.length - 1; i > 0; i--) { h = (h * 1103515245 + 12345) >>> 0; const j = h % (i + 1); [ix[i], ix[j]] = [ix[j], ix[i]]; } return ix; };

  function hub() {
    const L = window.AFCLernen;
    const ready = L.LESSONS.filter(L.isReady);
    const secs = L.SECTIONS.map(s => {
      const it = L.LESSONS.filter(l => l.sec === s.id && (!st.filt || l.lv === st.filt));
      if (!it.length) return '';
      return `<section class="ln-sec"><h2 class="sec-h">${E(s.t)}</h2><p class="fine ln-sd">${E(s.d)}</p><div class="ln-cards">${it.map(l => {
        const ok = L.isReady(l), dn = st.done[l.id];
        return `<button type="button" class="ln-card${ok ? '' : ' soon'}" ${ok ? `data-act="lesson" data-id="${E(l.id)}"` : 'disabled'}>
          <span class="ln-tags"><span class="ln-lv l${l.lv}">${E(L.LEVELS[l.lv])}</span>${ok ? (dn ? '<span class="ln-ok">✓ gelesen</span>' : '') : '<span class="fine ln-soon">kommt bald</span>'}</span>
          <b>${E(l.t)}</b><span class="fine">${E(l.sum)}</span><span class="fine ln-g">Gefahr ${meter(l.risk, 'Gefahr')}</span></button>`;
      }).join('')}</div></section>`;
    }).join('');
    return `<div class="ln-hub">
      <div class="headline ln-head"><h2>Lernen</h2><p>Theorie für Anfänger bis Profis. Jede Seite zeigt Stufe, Schwierigkeit und Gefahr, mit Sicherheitshinweisen und einem kurzen Quiz.</p></div>
      <div class="ln-lvls" role="group" aria-label="Stufe">${[0, 1, 2, 3, 4].map(n => `<button type="button" class="ln-pill" data-act="learnlv" data-v="${n}" aria-pressed="${st.filt === n}">${n ? E(L.LEVELS[n]) : 'Alle'}</button>`).join('')}</div>
      ${secs}
      <p class="fine">${ready.length} von ${L.LESSONS.length} Seiten fertig. Die Seiten ersetzen keine Ausbildung: Neues immer mit einer Flugschule lernen.</p></div>`;
  }

  function block(b) {
    if (b.warn) return `<div class="panel ln-warn"><h3>${E(b.warn.h)}</h3><ul>${b.warn.list.map(x => `<li>${E(x)}</li>`).join('')}</ul></div>`;
    if (b.tip) return `<div class="panel ln-tip"><h3>${E(b.tip.h)}</h3><ul>${b.tip.list.map(x => `<li>${E(x)}</li>`).join('')}</ul></div>`;
    const h = b.h ? `<h3>${E(b.h)}</h3>` : '';
    if (b.anim) return `<div class="panel">${h}<div class="ln-fig" data-anim="${E(b.anim)}"><svg viewBox="0 0 320 320" role="img" aria-label="${E(b.h || 'Animation')}"></svg></div>
      <div class="ln-figrow"><span class="ln-cap"></span><b class="ln-var"></b></div><p class="fine">Eigene Animation von AFC. ${E(b.cap || '')}</p></div>`;
    if (b.fig) return `<div class="panel">${h}<div class="ln-fig wide"><svg viewBox="0 0 320 240" role="img" aria-label="${E(b.h || 'Schemabild')}">${FIGS[b.fig]?.() || ''}</svg></div>
      <p class="fine">Eigenes Schemabild von AFC, vereinfacht. ${E(b.cap || '')}</p>${b.legend ? `<ol class="ln-legend">${b.legend.map(x => `<li>${E(x)}</li>`).join('')}</ol>` : ''}</div>`;
    if (b.photos) return `<div class="panel">${h}<div class="ln-photos${b.photos.length > 1 ? ' multi' : ''}">${b.photos.map(f => `<figure class="ln-photo">
      <img src="/lernen-fotos/${E(f.file)}" srcset="/lernen-fotos/${E(f.file.replace(/\.jpg$/, '-640.jpg'))} 640w, /lernen-fotos/${E(f.file)} 1280w" sizes="(min-width: 700px) 640px, 92vw" alt="${E(f.alt)}" loading="lazy" decoding="async">
      <figcaption>${f.cap ? `<span>${E(f.cap)}</span>` : ''}<small>Foto: ${E(f.by)}, <a href="${E(f.licUrl)}" target="_blank" rel="noopener">${E(f.lic)}</a>, <a href="${E(f.src)}" target="_blank" rel="noopener">Wikimedia Commons</a>${f.mod ? ', zugeschnitten' : ''}</small></figcaption></figure>`).join('')}</div>
      ${b.photos.length > 1 ? '<p class="fine">Wischen für weitere Bilder.</p>' : ''}</div>`;
    if (b.anim3d) return `<div class="panel">${h}<div class="ln-3d l3d" data-scene="${E(b.anim3d)}" role="img" aria-label="${E(b.h || '3D-Animation')}"></div>
      <p class="fine">Eigene 3D-Animation von AFC. ${E(b.cap || '')}</p></div>`;
    if (b.steps) return `<div class="panel">${h}${b.note ? `<p class="fine">${E(b.note)}</p>` : ''}<ol class="ln-steps">${b.steps.map(([a, t]) => `<li><b>${E(a)}</b> ${E(t)}</li>`).join('')}</ol></div>`;
    if (b.list) return `<div class="panel">${h}<ul>${b.list.map(x => `<li>${E(x)}</li>`).join('')}</ul></div>`;
    if (b.p) return `<div class="panel">${h}${b.p.map(x => `<p>${E(x)}</p>`).join('')}</div>`;
    return '';
  }

  function lesson(l) {
    const L = window.AFCLernen;
    return `<div class="ln-page">
      <button type="button" class="btn sec ln-back" data-act="learnback">‹ Alle Themen</button>
      <div class="ln-tags"><span class="ln-lv l${l.lv}">${E(L.LEVELS[l.lv])}</span><span class="fine">${l.min} Min. Lesen</span></div>
      <h2 class="ln-t">${E(l.t)}</h2>
      <div class="panel"><div class="ln-risk"><div><span class="fine">Schwierigkeit</span>${meter(l.diff, 'Schwierigkeit')}<b>${l.diff}/5</b></div><div><span class="fine">Gefahr bei Fehlern</span>${meter(l.risk, 'Gefahr')}<b>${l.risk}/5</b></div></div>
      <p class="ln-pre"><b>Voraussetzung:</b> ${E(l.pre)}</p></div>
      ${l.blocks.map(block).join('')}
      <div class="panel"><h3>Kurz prüfen</h3>${l.quiz.map(q => `<div class="ln-q" data-q="${E(q.id)}"><p><b>${E(q.q)}</b></p>${order(q).map(i => `<button type="button" data-act="learnq" data-q="${E(q.id)}" data-i="${i}">${E(q.opts[i])}</button>`).join('')}<p class="fine ln-why">${E(q.why)}</p></div>`).join('')}</div>
      <div class="panel ln-src"><h3>Geprüft mit</h3><ul>${l.src.map(s => `<li><a href="${E(s[1])}" target="_blank" rel="noopener">${E(s[0])}</a></li>`).join('')}</ul>
      <p class="fine">Diese Seite ersetzt keine Ausbildung. Neue Manöver immer mit einer Flugschule lernen.</p></div>
      <button type="button" class="btn sec ln-back" data-act="learnback">‹ Alle Themen</button></div>`;
  }

  /* ---- Schemabilder (statische SVG, eigene Zeichnung): für Wissen, das man nicht fotografieren kann */
  const tx = (x, y, s, c = '', a = 'start') => `<text class="ln-txt${c ? ' ' + c : ''}" x="${x}" y="${y}" text-anchor="${a}">${E(s)}</text>`;
  const arr = (x1, y1, x2, y2, c = 'f-a') => { const a = Math.atan2(y2 - y1, x2 - x1), h = 7; return `<path class="${c}" fill="none" d="M${x1} ${y1}L${x2} ${y2}M${(x2 - h * Math.cos(a - 0.45)).toFixed(1)} ${(y2 - h * Math.sin(a - 0.45)).toFixed(1)}L${x2} ${y2}L${(x2 - h * Math.cos(a + 0.45)).toFixed(1)} ${(y2 - h * Math.sin(a + 0.45)).toFixed(1)}"/>`; };
  const glider = (x, y, r = 0, c = '') => `<g transform="translate(${x} ${y}) rotate(${r}) scale(1.15)" class="${c}"><path class="wing" d="M-11 -4 Q0 -9 11 -4 L11 -1 Q0 -6 -11 -1Z"/><circle class="pil" r="2.2" cy="5"/></g>`;
  const topg = (x, y, r = 0) => `<g transform="translate(${x} ${y}) rotate(${r})"><path class="wing" d="M-13 3Q0 -5 13 3L13 6Q0 -1 -13 6Z"/><path class="pil" d="M0 -12l-4 7h8z"/></g>`;
  const cloud = (x, y, w, h) => `<path class="f-cloud" d="M${x} ${y}h${w}c${w * 0.12} 0 ${w * 0.16} ${-h * 0.45} ${w * 0.02} ${-h * 0.55}c${w * 0.06} ${-h * 0.5} ${-w * 0.2} ${-h * 0.6} ${-w * 0.3} ${-h * 0.35}c${-w * 0.08} ${-h * 0.5} ${-w * 0.42} ${-h * 0.55} ${-w * 0.45} ${-h * 0.1}c${-w * 0.25} ${-h * 0.15} ${-w * 0.38} ${h * 0.25} ${-w * 0.2} ${h * 0.45}c${-w * 0.14} ${h * 0.05} ${-w * 0.14} ${h * 0.5} ${-w * 0.07} ${h * 0.55}z"/>`;
  const axes = (x0, y0, x1, y1, xl, yl) => `<path class="f-ax" fill="none" d="M${x0} ${y1}V${y0}H${x1}"/>${tx((x0 + x1) / 2, y0 + 26, xl, '', 'middle')}${yl ? `<text class="ln-txt" transform="translate(${x0 - 28} ${(y0 + y1) / 2}) rotate(-90)" text-anchor="middle">${E(yl)}</text>` : ''}`;
  const FIGS = {
    // Temperatur über Höhe: steile Linie = stabil, flache = labil
    gradient() {
      const X = t => (52 + (t + 14) * 7.3).toFixed(1), Y = h => (206 - h * 0.062).toFixed(1);
      const line = (g, c) => `<path class="${c}" fill="none" d="M${X(18)} ${Y(0)}L${X(18 - g * 30)} ${Y(3000)}"/>`;
      const key = (y, c, lab) => `<path class="${c}" fill="none" d="M60 ${y - 4}h18"/>${tx(84, y, lab, 'f-b')}`;
      return axes(52, 206, 304, 16, 'Temperatur', 'Höhe über Grund (m)')
        + [0, 1000, 2000, 3000].map(h => tx(48, +Y(h) + 4, String(h), '', 'end')).join('')
        + line(0.4, 'f-go f-w') + line(0.7, 'f-a f-w') + line(1.0, 'f-no f-w')
        + `<path class="f-mu f-w" fill="none" stroke-dasharray="5 4" d="M${X(18)} ${Y(0)}L${X(9.6)} ${Y(1200)}L${X(11)} ${Y(1500)}L${X(4.4)} ${Y(2600)}"/>${tx(+X(11) + 6, +Y(1380) + 4, 'Inversion', 'f-b')}`
        + key(150, 'f-go f-w', '0,4° pro 100 m: stabil') + key(166, 'f-a f-w', '0,7°: gute Thermik') + key(182, 'f-no f-w', '1°: sehr labil, ruppig')
        + tx(300, 220, 'warm', '', 'end') + tx(56, 220, 'kalt');
    },
    // Vereinfachtes Emagramm: Temperatur, Taupunkt, Thermikblase, Basis, Obergrenze
    emagramm() {
      const X = t => (45 + (t + 6) * 8.333).toFixed(1), Y = h => (205 - (h - 200) * 0.0445).toFixed(1);
      const P = pts => 'M' + pts.map(([t, h]) => `${X(t)} ${Y(h)}`).join('L');
      return axes(45, 205, 304, 16, 'Temperatur', '') + tx(50, 14, 'Höhe m ü. M.')
        + [1000, 2000, 3000, 4000].map(h => tx(41, +Y(h) + 4, String(h), '', 'end')).join('')
        + `<rect class="f-cl" x="${X(-1)}" y="${Y(3360)}" width="${(+X(7) - +X(-1)).toFixed(1)}" height="${(+Y(2100) - +Y(3360)).toFixed(1)}" rx="10"/>`
        + `<path class="f-ink f-w" fill="none" d="${P([[22, 600], [7, 2100], [-0.8, 3300], [0.5, 3500], [-3.7, 4200]])}"/>`
        + `<path class="f-blue f-w" fill="none" stroke-dasharray="6 4" d="${P([[10, 600], [7, 2100]])}"/>`
        + `<path class="f-a f-w" fill="none" stroke-dasharray="2 4" d="${P([[22, 600], [7, 2100], [-0.56, 3360]])}"/>`
        + `<path class="f-mu" fill="none" stroke-dasharray="3 3" d="M45 ${Y(2100)}H300"/>` + tx(296, +Y(2100) - 5, 'Basis ≈ 2100 m', 'f-b', 'end')
        + tx(+X(0.5) + 6, +Y(3440), 'Inversion', 'f-b') + tx(+X(7) + 6, +Y(2800), 'Wolke', 'f-b')
        + tx(+X(-3.7) + 8, +Y(4200) + 4, 'Temperatur', 'f-b') + tx(+X(8.8) - 6, +Y(1300), 'Taupunkt', 'f-b', 'end')
        + `<path class="f-mu" fill="none" d="M${X(10)} ${+Y(600) + 8}H${X(22)}"/>` + tx(+X(10) - 4, +Y(600) + 12, '12° Spread × 125 m', '', 'end');
    },
    // Geschwindigkeitspolare mit Tangente (bestes Gleiten) und Gegenwind-Tangente
    polare() {
      const X = v => (45 + (v - 20) * 7.29).toFixed(1), Y = w => (30 + w * 60).toFixed(1);
      const pts = [[22, 1.6], [25, 1.15], [28, 1.05], [32, 1.12], [37, 1.25], [42, 1.55], [47, 2.0], [52, 2.6]].map(([v, w]) => [+X(v), +Y(w)]);
      let d = `M${pts[0][0]} ${pts[0][1]}`;
      for (let i = 0; i < pts.length - 1; i++) { const p0 = pts[i - 1] || pts[i], p1 = pts[i], p2 = pts[i + 1], p3 = pts[i + 2] || p2; d += `C${(p1[0] + (p2[0] - p0[0]) / 6).toFixed(1)} ${(p1[1] + (p2[1] - p0[1]) / 6).toFixed(1)} ${(p2[0] - (p3[0] - p1[0]) / 6).toFixed(1)} ${(p2[1] - (p3[1] - p1[1]) / 6).toFixed(1)} ${p2[0]} ${p2[1]}`; }
      return `<path class="f-ax" fill="none" d="M45 30H304M45 30V214"/>` + tx(175, 22, 'Geschwindigkeit km/h', '', 'middle')
        + [20, 30, 40, 50].map(v => tx(+X(v), 44, String(v), '', 'middle')).join('') + [1, 2, 3].map(w => tx(40, +Y(w) + 4, `−${w}`, '', 'end')).join('')
        + `<text class="ln-txt" transform="translate(18 120) rotate(-90)" text-anchor="middle">Sinken m/s</text>`
        + `<path class="f-a f-w" fill="none" d="M45 70.3L300 141.2"/><path class="f-no" fill="none" stroke-dasharray="6 4" d="M45 37.8L300 173.4"/>`
        + `<path class="f-ink f-w" fill="none" d="${d}"/>`
        + `<circle class="f-dot" cx="${X(28)}" cy="${Y(1.05)}" r="4"/><circle class="f-dot a" cx="${X(37)}" cy="${Y(1.25)}" r="4"/><circle class="f-dot n" cx="${X(42)}" cy="${Y(1.55)}" r="4"/>`
        + tx(+X(28) - 4, +Y(1.05) + 18, 'geringstes Sinken', 'f-b', 'middle') + tx(+X(37) - 24, +Y(1.25) + 30, 'bestes Gleiten ≈ 1:8', 'f-b', 'middle')
        + tx(300, 190, 'Gegenwind: schneller fliegen', 'f-bno', 'end') + tx(+X(22), +Y(1.6) + 32, 'Abriss', '', 'middle')
        + tx(300, 206, 'Nullpunkt um den Gegenwind verschoben', '', 'end') + tx(300, 220, 'ergibt die gestrichelte Tangente', '', 'end');
    },
    // 45-Grad-Regel unter einer Cumulus
    kegel45() {
      return `<path class="f-hill" d="M0 240V214C60 206 100 196 150 204S250 196 320 208V240Z"/>`
        + cloud(90, 72, 140, 46)
        + `<path class="f-coneno" d="M90 72L160 142L230 72Z"/><path class="f-no" fill="none" stroke-dasharray="5 4" d="M70 52L160 142L250 52"/>`
        + `<path class="f-mu" fill="none" d="M90 80V90M230 80V90M90 86H230"/>` + tx(160, 100, 'Basisbreite', '', 'middle')
        + `<path class="f-mu" fill="none" d="M270 72V142M264 72H276M264 142H276"/>` + tx(276, 112, 'halbe', '') + tx(276, 125, 'Breite', '')
        + glider(160, 120, 0) + tx(160, 160, 'im Kegel: das Steigen kann stärker sein als dein Gleiten', 'f-bno', 'middle')
        + glider(56, 128, 0) + arr(40, 128, 12, 138, 'f-go f-w') + tx(10, 182, 'ausserhalb: Wegfliegen im Gleitflug klappt', 'f-bgo');
    },
    // Aufwind am Hang: fünf Zonen
    soaren() {
      const g = 'M0 240V206C70 200 120 160 170 92C188 112 206 158 262 192C284 198 304 200 320 200V240Z';
      const flow = ['M0 60C90 60 130 52 170 46S250 66 320 74', 'M0 104C80 104 120 86 168 70S230 112 320 124', 'M0 150C70 150 112 128 160 96C190 126 214 168 320 176'];
      const n = (x, y, k, c = '') => `<circle class="f-num${c}" cx="${x}" cy="${y}" r="10"/>${tx(x, y + 4, String(k), 'f-numt', 'middle')}`;
      return `<path class="f-hill" d="${g}"/>` + flow.map(d => `<path class="ln-flow" fill="none" d="${d}"/>`).join('')
        + arr(14, 30, 58, 30) + tx(14, 22, 'Wind')
        + `<path class="f-a" fill="none" stroke-dasharray="3 4" d="M96 132c18-18 42-18 42 0s-24 18-42 0c-18-18-42-18-42 0s24 18 42 0"/>` + glider(138, 126, 20)
        + n(56, 188, 1) + n(122, 108, 2, ' go') + n(178, 70, 3) + n(232, 172, 4, ' no') + n(290, 150, 5, ' no')
        + `<ellipse class="ln-rot" cx="232" cy="172" rx="26" ry="11" fill="none" stroke-dasharray="4 5"/>`;
    },
    // Landevolte von oben
    volte() {
      return `<rect class="f-field" x="120" y="160" width="175" height="48" rx="6"/>` + tx(130, 202, 'Landefeld')
        + arr(96, 62, 44, 62, 'f-ink f-w') + tx(70, 54, 'Wind', '', 'middle')
        + `<path class="f-a f-w" fill="none" d="M250 34c18-14 40-14 40 0s-22 14-40 0c-18-14-40-14-40 0s22 14 40 0"/>` + tx(204, 30, 'Abbauraum (Achten)', 'f-b', 'end')
        + `<path class="f-a f-w" fill="none" d="M286 40C298 60 296 92 280 96H168Q160 96 160 104V176Q160 184 168 184H246"/>`
        + arr(200, 96, 190, 96, 'f-a f-w') + arr(160, 140, 160, 150, 'f-a f-w') + arr(228, 184, 238, 184, 'f-a f-w')
        + `<circle class="f-dot n" cx="250" cy="184" r="5"/>` + tx(258, 178, 'Landepunkt', 'f-b')
        + `<path class="f-mu" fill="none" stroke-dasharray="4 4" d="M250 184L162 96"/>` + tx(214, 138, '45°', 'f-b')
        + tx(225, 88, 'Gegenanflug', '', 'middle') + `<text class="ln-txt" transform="translate(150 140) rotate(-90)" text-anchor="middle">Queranflug</text>` + tx(196, 222, 'Endanflug gegen den Wind', '', 'middle');
    },
    // Warmfront, Warmsektor, Kaltfront im Schnitt
    front() {
      return `<path class="f-cold" d="M0 214V40L96 214Z"/><path class="f-cold" d="M196 214L320 70V214Z"/>`
        + `<path class="f-blue f-w" fill="none" d="M0 40L96 214"/><path class="f-no f-w" fill="none" d="M196 214L320 70"/>`
        + cloud(34, 140, 60, 92) + cloud(198, 212, 46, 50) + cloud(226, 150, 50, 22) + `<path class="f-mu" fill="none" stroke-width="2" d="M262 104h34M276 86h36M290 70h28"/>`
        + [204, 214, 224, 234].map(x => `<path class="f-blue" d="M${x} 214l-4 10"/>`).join('') + [48, 60, 72].map(x => `<path class="f-blue" d="M${x} 214l-5 12"/>`).join('')
        + `<path class="f-ax" fill="none" d="M0 214H320"/>` + arr(130, 30, 190, 30, 'f-ink f-w') + tx(160, 22, 'Zugrichtung', '', 'middle')
        + tx(4, 236, 'Kaltfront: Schauer, Böen', 'f-b') + tx(146, 120, 'Warmsektor', 'f-b', 'middle') + tx(316, 236, 'Warmfront: Landregen', 'f-b', 'end')
        + tx(304, 62, 'Ci', '', 'end') + tx(290, 98, 'Cs', '', 'end') + tx(262, 118, 'As', '', 'end') + tx(232, 176, 'Ns', '', 'end') + tx(64, 100, 'Cb', '', 'middle')
        + tx(14, 200, 'kalt') + tx(292, 200, 'kalt') + tx(146, 200, 'warm', '', 'middle');
    },
    // Talwind und Bergwind über den Tag
    talwind() {
      const X = h => (40 + h * 10.83).toFixed(1), Y = v => (120 - v * 3.2).toFixed(1);
      const pts = [[0, -6], [6, -8], [8, -6], [9.5, 0], [11, 10], [13, 20], [15, 25], [17, 20], [18.5, 8], [19.5, 0], [21, -5], [24, -6]];
      const d = 'M' + pts.map(([h, v]) => `${X(h)} ${Y(v)}`).join('L');
      return `<rect class="f-band" x="${X(13)}" y="20" width="${(+X(17) - +X(13)).toFixed(1)}" height="190"/>` + tx(+X(15), 200, '13 bis 17 Uhr', 'f-b', 'middle')
        + `<path class="f-area" d="${d}L${X(24)} 120L${X(0)} 120Z"/><path class="f-a f-w" fill="none" d="${d}"/>`
        + `<path class="f-ax" fill="none" d="M40 120H304M40 20V214"/>` + [0, 6, 12, 18, 24].map(h => tx(+X(h), 230, h + ' h', '', 'middle')).join('')
        + tx(46, 60, 'Talwind: talaufwärts', 'f-b') + tx(46, 160, 'Bergwind: talabwärts', 'f-b')
        + tx(+X(9.5), 140, 'Wechsel', '', 'middle') + tx(+X(19.5), 140, 'Wechsel', '', 'middle')
        + tx(+X(13) - 8, +Y(23), 'oft 20 bis 35 km/h', '', 'end') + tx(46, 30, 'Beispiel: sonniger Tag im Frühsommer', '');
    },
    // Druckverteilung bei Bise und Südföhn
    druck() {
      const map = (ox, title, hx, hy, tx2, ty) => `<g transform="translate(${ox} 0)"><rect class="f-field" x="4" y="30" width="148" height="176" rx="10"/>
        <path class="f-jura" d="M16 70C50 60 90 52 140 58"/><path class="f-alps" d="M14 140C50 128 100 124 144 132L144 160C100 152 50 156 14 168Z"/>
        ${tx(78, 22, title, 'f-b', 'middle')}${tx(hx, hy, 'H', 'f-H', 'middle')}${tx(tx2, ty, 'T', 'f-T', 'middle')}</g>`;
      return map(0, 'Bise', 34, 54, 128, 196) + map(164, 'Südföhn', 128, 196, 34, 54)
        + tx(22, 82, 'Jura') + tx(20, 150, 'Alpen') + arr(140, 96, 30, 112, 'f-blue f-w') + tx(100, 118, 'Bise', 'f-b', 'middle')
        + cloud(214, 186, 70, 22) + arr(240, 196, 232, 100, 'f-no f-w') + tx(240, 104, 'Föhn', 'f-b') + tx(204, 218, 'Stau im Süden', '', 'start')
        + tx(160, 238, 'H = Hoch, T = Tief. Wind weht vom Hoch zum Tief.', '', 'middle');
    },
    // Profil mit Anströmung und Kräften
    aero() {
      return `<path class="f-wingp" d="M80 128C92 108 140 100 200 106C240 110 262 118 270 124C250 128 210 132 170 134C130 136 96 138 80 128Z"/>`
        + [92, 112, 132].map(y => arr(12, y + 8, 64, y + 2, 'f-mu')).join('') + tx(12, 92, 'Anströmung')
        + `<path class="f-mu" fill="none" stroke-dasharray="4 4" d="M80 128L290 124"/><path class="f-mu" fill="none" stroke-dasharray="2 3" d="M80 128L290 152"/>` + tx(292, 148, 'α', 'f-b')
        + arr(170, 118, 170, 34, 'f-go f-w') + tx(176, 44, 'Auftrieb', 'f-b')
        + arr(170, 118, 244, 112, 'f-no f-w') + tx(246, 104, 'Widerstand', 'f-b')
        + arr(170, 140, 170, 214, 'f-ink f-w') + tx(176, 210, 'Gewicht', 'f-b')
        + tx(12, 190, 'α = Anstellwinkel', 'f-b') + tx(12, 204, 'zu gross: Abriss', '') + tx(12, 218, 'negativ: Klapper', '');
    },
    // Ausweichregeln: Begegnung, Hang, Thermik
    vortritt() {
      const pane = (ox, title) => `<rect class="f-field" x="${ox + 2}" y="30" width="102" height="184" rx="8"/>${tx(ox + 53, 22, title, 'f-b', 'middle')}`;
      return pane(0, 'Begegnung') + pane(108, 'Am Hang') + pane(216, 'In der Thermik')
        + topg(53, 70, 180) + topg(53, 176, 0) + arr(53, 84, 34, 116, 'f-a f-w') + arr(53, 162, 72, 130, 'f-a f-w') + tx(53, 206, 'beide nach rechts', '', 'middle')
        + `<path class="f-hill" d="M196 34H210V212H196Z"/>` + topg(178, 160, 0) + arr(178, 146, 178, 70, 'f-go f-w') + topg(150, 70, 180) + arr(150, 84, 128, 150, 'f-a f-w')
        + tx(126, 206, 'Hang rechts: Vortritt', '', 'start')
        + `<circle class="f-mu" fill="none" stroke-dasharray="4 4" cx="269" cy="112" r="36"/>` + topg(305, 112, 0) + topg(233, 112, 180) + arr(284, 77, 256, 77, 'f-a f-w')
        + tx(269, 176, 'gleiche Richtung', '', 'middle') + tx(269, 190, 'wie der Erste', '', 'middle');
    }
  };

  /* ---- Animationen (SVG, eigene Zeichnung) */
  function thermal(fig) {
    const s = fig.querySelector('svg'), panel = fig.closest('.panel'), cap = panel.querySelector('.ln-cap'), va = panel.querySelector('.ln-var');
    s.innerHTML = `<defs><radialGradient id="lnCore"><stop offset="0" stop-color="#f2a33a" stop-opacity=".95"/><stop offset=".45" stop-color="#f2a33a" stop-opacity=".45"/><stop offset="1" stop-color="#f2a33a" stop-opacity="0"/></radialGradient></defs>
      <g class="ln-mut" fill="none" stroke-width="1.5"><path d="M20 28h40m-8-5 8 5-8 5"/></g><text class="ln-txt" x="20" y="48">Wind</text>
      <circle class="core" r="70" fill="url(#lnCore)"/><path class="trail" fill="none" stroke-width="2"/>
      <g class="gl"><g transform="scale(1.7)"><path class="wing" d="M-11 -4 Q0 -9 11 -4 L11 -1 Q0 -6 -11 -1Z"/><circle class="pil" r="2.4" cy="5"/></g></g>`;
    const core = s.querySelector('.core'), gl = s.querySelector('.gl'), tr = s.querySelector('.trail'), R = 40;
    let cx, cy, kx, ky, ang, loop, pts, best, last = performance.now();
    const reset = () => { cx = 200; cy = 120; kx = 150; ky = 175; ang = 0; loop = 0; pts = []; best = { v: -9 }; };
    const lift = (x, y) => 4.2 * Math.exp(-((x - kx) ** 2 + (y - ky) ** 2) / (2 * 45 * 45)) - 1.1;
    const draw = (x, y, v) => {
      tr.setAttribute('d', pts.length ? 'M' + pts.map(p => p[0].toFixed(1) + ' ' + p[1].toFixed(1)).join('L') : '');
      core.setAttribute('cx', kx); core.setAttribute('cy', ky);
      gl.setAttribute('transform', `translate(${x.toFixed(1)},${y.toFixed(1)}) rotate(${(ang * 180 / Math.PI + 180).toFixed(1)})`);
      va.textContent = (v >= 0 ? '+' : '') + v.toFixed(1) + ' m/s'; va.dataset.s = v > 0.3 ? 'go' : v < 0 ? 'no' : '';
      cap.textContent = loop === 0 ? 'Eingedreht, aber neben dem Kern: Steigen nur auf einer Seite.' : loop < 3 ? 'Wo es stärker steigt, kurz flacher fliegen: Der Kreis rutscht in den Kern.' : 'Zentriert: gleichmässiges Steigen rundherum.';
    };
    reset();
    if (noMo()) { loop = 3; cx = kx; cy = ky; const x = cx + R, y = cy; draw(x, y, lift(x, y)); return; }
    const frame = now => {
      if (!fig.isConnected) return;
      const dt = Math.min(0.05, (now - last) / 1000); last = now;
      kx += 3.5 * dt; cx += 3.5 * dt; ang += dt * 1.25;                 // der Wind versetzt Thermik und Kreis gleich
      const x = cx + R * Math.cos(ang), y = cy + R * Math.sin(ang), v = lift(x, y);
      if (v > best.v) best = { v, x, y };
      if (ang > (loop + 1) * Math.PI * 2) {                             // nach jeder Runde: Kreis Richtung stärkstes Steigen schieben
        loop++; const bd = Math.hypot(best.x - cx, best.y - cy) || 1, step = 0.6 * Math.hypot(kx - cx, ky - cy);
        cx += (best.x - cx) / bd * step; cy += (best.y - cy) / bd * step; best = { v: -9 };
      }
      pts.push([x, y]); if (pts.length > 160) pts.shift();
      draw(x, y, v);
      if (loop > 6 || kx > 300) reset();
      st.anim = requestAnimationFrame(frame);
    };
    st.anim = requestAnimationFrame(frame);
  }
  function heli(fig) {
    const s = fig.querySelector('svg');
    s.innerHTML = `<circle class="ln-ring" cx="160" cy="160" r="118" fill="none" stroke-dasharray="4 6"/>
      <g class="ln-mut" fill="none" stroke-width="2"><path d="M160 34 a126 126 0 0 1 112 70"/><path d="M272 104 l-2-13 m2 13 l-12-4"/></g>
      <g class="wg"><path class="wing" d="M60 150 Q160 118 260 150 L260 162 Q160 132 60 162Z"/><path d="M160 116 l-8 12 h16z" fill="#f09b4a"/></g>
      <circle class="pil" cx="160" cy="160" r="6"/><text class="ln-txt" x="160" y="304" text-anchor="middle">Punkt = Pilot · Dreieck = Vorderkante</text>`;
    const cap = fig.closest('.panel').querySelector('.ln-cap'); if (cap) cap.textContent = 'Der Schirm dreht flach über dir, du sitzt ruhig darunter.';
    const wg = s.querySelector('.wg'); let a = 0, last = performance.now();
    if (noMo()) { wg.setAttribute('transform', 'rotate(25 160 160)'); return; }
    const f = now => { if (!fig.isConnected) return; a += (now - last) / 1000 * 70; last = now; wg.setAttribute('transform', `rotate(${a.toFixed(1)} 160 160)`); st.anim = requestAnimationFrame(f); };
    st.anim = requestAnimationFrame(f);
  }
  function lee(fig) {
    const s = fig.querySelector('svg');
    // Stromlinien: im Luv glatt den Hang hinauf, im Lee hinunter, darunter eine Walze (Rotor)
    const lines = ['M0 70 C90 70 120 60 160 52 S240 70 320 78', 'M0 110 C80 110 120 92 160 80 S220 120 320 128', 'M0 150 C70 150 110 128 158 108 C190 128 210 170 320 178'];
    s.innerHTML = `<path class="ln-ridge" d="M0 300 L0 240 C60 236 110 170 160 112 C180 140 192 225 232 262 C260 270 300 272 320 272 L320 300Z"/>
      ${lines.map(d => `<path class="ln-flow" d="${d}" fill="none"/>`).join('')}
      <ellipse class="ln-rot" cx="258" cy="230" rx="32" ry="16" fill="none" stroke-dasharray="5 6"/>
      <text class="ln-txt" x="34" y="226">Luv</text><text class="ln-txt" x="282" y="150">Lee</text><text class="ln-txt" x="240" y="206">Rotor</text>
      <g class="dots"></g>`;
    const cap = fig.closest('.panel').querySelector('.ln-cap'); if (cap) cap.textContent = 'Im Luv steigt die Luft ruhig, im Lee sinkt sie und dreht sich.';
    const paths = [...s.querySelectorAll('.ln-flow')], g = s.querySelector('.dots');
    const P = []; paths.forEach((p, i) => { const L = p.getTotalLength(); for (let k = 0; k < 6; k++) P.push({ p, L, u: k / 6 + i * 0.05 }); });
    const R = []; for (let k = 0; k < 8; k++) R.push({ a: k / 8 * Math.PI * 2 });
    g.innerHTML = P.map(() => '<circle class="ln-dot" r="3"/>').join('') + R.map(() => '<circle class="ln-dot rot" r="2.6"/>').join('');
    const cs = [...g.children];
    let last = performance.now();
    const draw = dt => {
      P.forEach((d, i) => { d.u = (d.u + dt * 0.12) % 1; const pt = d.p.getPointAtLength(d.u * d.L); cs[i].setAttribute('cx', pt.x.toFixed(1)); cs[i].setAttribute('cy', pt.y.toFixed(1)); });
      R.forEach((d, i) => { d.a -= dt * 2.2; const c = cs[P.length + i]; c.setAttribute('cx', (258 + 32 * Math.cos(d.a)).toFixed(1)); c.setAttribute('cy', (230 + 16 * Math.sin(d.a)).toFixed(1)); });
    };
    draw(0);
    if (noMo()) return;
    const f = now => { if (!fig.isConnected) return; draw(Math.min(0.05, (now - last) / 1000)); last = now; st.anim = requestAnimationFrame(f); };
    st.anim = requestAnimationFrame(f);
  }
  const ANIMS = { thermal, heli, lee };

  // 3D-Szenen: lernen-3d.js (Engine) und lernen-3d-szenen.js erst laden, wenn eine Seite sie braucht.
  let load3d = null, mounts = [];
  function need3d() {
    if (window.AFCLearn3D && window.AFCLearn3D.scene('gurtzeug-retter')) return Promise.resolve(window.AFCLearn3D);
    const js = src => new Promise((ok, no) => { const s = document.createElement('script'); s.src = src; s.async = true; s.onload = ok; s.onerror = no; document.head.appendChild(s); });
    return load3d ||= (window.AFCLearn3D ? Promise.resolve() : js('/lernen-3d.js'))
      .then(() => js('/lernen-3d-szenen.js'))
      .then(() => { if (!window.AFCLearn3D) throw new Error('3D fehlt'); return window.AFCLearn3D; })
      .catch(e => { load3d = null; throw e; });
  }
  // Szenen in der neuen, realistischen Technik (lernen-real.js, braucht WebGL 2). Sonst die bisherige Szene.
  const REAL = ['foehn', 'talwind', 'inversion', 'thermik-entsteht', 'gewitter', 'wolken', 'lee', 'bise', 'start', 'start-rueckwaerts', 'landevolte', 'aussenlandung', 'toplanding', 'klapper', 'stall', 'abstieg', 'notschirm', 'siv', 'baum-wasser', 'wingover', 'fullstall', 'heli', 'sat', 'asy-spirale', 'tumbling', 'thermik-1', 'thermik-2', 'thermik-3', 'strecke-1', 'strecke-2', 'strecke-3', 'ausweichen', 'luftraum', 'wild-kabel', 'schirmwahl', 'gurtzeug-retter'];
  let realOk = null;
  function canReal() { if (realOk === null) { try { realOk = !!document.createElement('canvas').getContext('webgl2'); } catch { realOk = false; } } return realOk; }
  function mount3d(box) {
    const id = box.dataset.scene;
    if (REAL.includes(id) && canReal() && !/[?&]alt3d=1/.test(location.search)) {
      import('/lernen-real.js').then(m => {
        if (!box.isConnected) return;
        const h = m.mount(box, id); mounts.push(h);
        h.whenReady.catch(() => { h.destroy(); if (box.isConnected) { box.classList.remove('l3d-real'); mountOld(box); } });
      }).catch(() => { if (box.isConnected) mountOld(box); });
      return;
    }
    mountOld(box);
  }
  function mountOld(box) {
    need3d().then(A => { if (box.isConnected) mounts.push(A.mount(box, box.dataset.scene)); })
      .catch(() => { if (box.isConnected) box.innerHTML = '<p class="l3d-none">Die 3D-Animation lädt gerade nicht. Später nochmals versuchen.</p>'; });
  }

  // Die App ruft render() bei jedem Datenupdate auf. Die Seite nur neu bauen, wenn sich zeigt, was sich ändert:
  // sonst springen Animationen, die 3D-Szene startet neu und beantwortete Quizfragen wären weg.
  // Die Inhalte (gut 200 KB) laden erst, wenn sie gebraucht werden oder die App beim Öffnen fertig ist: so bremsen sie den Start nicht.
  let dataP = null;
  // Die Übersetzungen der Lerninhalte (FR/IT, gut 380 KB) kommen zusammen mit den Inhalten, nie beim Start.
  const loadData = () => dataP || (dataP = Promise.all([import('/lernen.js'), window.AFCI18N?.extra('lernen')]).then(([m]) => m).catch(e => { dataP = null; throw e; }));
  const idle = window.requestIdleCallback ? (f, o) => window.requestIdleCallback(f, o) : f => setTimeout(f, 1500);
  window.addEventListener?.('load', () => setTimeout(() => idle(() => loadData().catch(() => {}), { timeout: 4000 }), 2500), { once: true });

  function render(el, force) {
    const L = window.AFCLernen;
    const key = L ? `${st.open}|${st.filt}|${Object.keys(st.done).length}` : 'laden';
    if (!force && el.dataset.lnKey === key && el.firstElementChild) return;
    el.dataset.lnKey = key;
    cancelAnimationFrame(st.anim);
    for (const m of mounts) m.destroy?.(); mounts = [];
    if (!L) { el.innerHTML = '<div class="panel"><p>Die Lerninhalte laden noch …</p></div>'; loadData().then(() => { if (el.isConnected) render(el, true); }); return; }
    const l = st.open && L.lessonById(st.open);
    el.innerHTML = l && L.isReady(l) ? lesson(l) : hub();
    for (const fig of el.querySelectorAll('.ln-fig')) ANIMS[fig.dataset.anim]?.(fig);
    for (const box of el.querySelectorAll('.ln-3d')) mount3d(box);
  }

  /** Klicks im Reiter: gibt true zurück, wenn behandelt. */
  function act(a, b, el) {
    if (a === 'lesson') { st.open = b.dataset.id; use('lesson'); render(el, true); window.scrollTo({ top: 0 }); return true; }
    if (a === 'learnback') { st.open = null; render(el, true); window.scrollTo({ top: 0 }); return true; }
    if (a === 'learnlv') { st.filt = Number(b.dataset.v) || 0; save(); render(el, true); return true; }
    if (a === 'learnq') {
      const box = b.closest('.ln-q'); if (!box || box.classList.contains('done')) return true;
      box.classList.add('done');
      box.querySelectorAll('button').forEach(x => { if (x.dataset.i === '0') x.classList.add('ok'); else if (x === b) x.classList.add('bad'); });
      const l = window.AFCLernen.lessonById(st.open);
      if (l && el.querySelectorAll('.ln-q.done').length === l.quiz.length) { st.done[l.id] = Date.now(); save(); }
      return true;
    }
    return false;
  }
  window.AFCLearnUI = { render, act, open: id => { st.open = id; }, figs: Object.keys(FIGS), real: REAL };
})();
