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
  function mount3d(box) {
    need3d().then(A => { if (box.isConnected) mounts.push(A.mount(box, box.dataset.scene)); })
      .catch(() => { if (box.isConnected) box.innerHTML = '<p class="l3d-none">Die 3D-Animation lädt gerade nicht. Später nochmals versuchen.</p>'; });
  }

  // Die App ruft render() bei jedem Datenupdate auf. Die Seite nur neu bauen, wenn sich zeigt, was sich ändert:
  // sonst springen Animationen, die 3D-Szene startet neu und beantwortete Quizfragen wären weg.
  function render(el, force) {
    const L = window.AFCLernen;
    const key = L ? `${st.open}|${st.filt}|${Object.keys(st.done).length}` : 'laden';
    if (!force && el.dataset.lnKey === key && el.firstElementChild) return;
    el.dataset.lnKey = key;
    cancelAnimationFrame(st.anim);
    for (const m of mounts) m.destroy?.(); mounts = [];
    if (!L) { el.innerHTML = '<div class="panel"><p>Die Lerninhalte laden noch …</p></div>'; return; }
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
  window.AFCLearnUI = { render, act, open: id => { st.open = id; } };
})();
