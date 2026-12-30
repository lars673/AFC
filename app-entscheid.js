/* AFC – App, Teil «entscheid» (aus app.js aufgeteilt am 22.12.2026; Ladereihenfolge in index.html). */
'use strict';

/* ---------------------------------------------------------------- Rendern */
function render() {
  applyTheme();
  renderStamp();
  renderBanner();
  layoutApply();
  if (RUHIG() && S.tab === 'map') S.tab = 'decide';     // Pilotenansicht: die Karte ist die Startseite, ohne eigenen Reiter
  document.body.dataset.tab = S.tab;
  document.body.classList.toggle('col-off', RUHIG() && !!store.get('colOff', false));
  document.documentElement.classList.toggle('antwort', ANTWORT()); document.documentElement.classList.toggle('has-go', typeof goPlugin === 'function' && !!goPlugin());   // in der iPhone-App bleibt AFC Go als Reiter (Flugkarte im Flug)
  $('#daybar').hidden = !S.plan || (RUHIG() ? !onMap() : ANTWORT() ? S.tab !== 'map' : !['decide', 'map'].includes(S.tab));
  if (S.plan) renderDaybar();
  for (const t of ['decide', 'learn', 'go', 'book', 'group', 'profile', 'settings']) $('#v-' + t).hidden = S.tab !== t;
  $('#v-map').hidden = !onMap(); $('#homeTop').hidden = $('#homeSheet').hidden = !(RUHIG() && onMap());
  $$('.tabs button').forEach(b => b.setAttribute('aria-selected', String(b.dataset.tab === S.tab)));
  tabMark();
  if (S.tab === 'decide') { renderDecide(); if (RUHIG()) { renderMap(); requestAnimationFrame(() => { if (SHEET.i > 0) topCompact(true); sheetApply(); }); } }
  else if (S.tab === 'map') renderMap();
  else if (S.tab === 'learn') window.AFCLearnUI?.render($('#v-learn'));
  else if (S.tab === 'go') renderGo();
  else if (S.tab === 'profile') renderProfile();
  else if (S.tab === 'settings') renderSettings();
  else if (S.tab === 'book') renderBook();
  else if (S.tab === 'group') renderGroup();
  if (S.plan && !S.shown) { S.shown = true; S.liveAt = performance.now(); useSpeed('start', S.liveAt); lively(0, null, true); setTimeout(() => (window.requestIdleCallback || setTimeout)(karteVorladen, { timeout: 3000 }), 4000); }   // erst nach dem Startbild: Karte still vorladen   // erster Stand nach dem Öffnen: Karten gleiten herein, Scores zählen hoch
}

function sourceState() {
  const p = S.plan; if (!p) return ['bad', 'Keine Daten'];
  const s = p.sources || {};
  const age = p.fetchedAt ? (Date.now() - Date.parse(p.fetchedAt)) / 60000 : 999;
  if (S.offline && S.plan) return ['bad', 'Offline'];
  if (!s.forecast?.ok || age > 180) return ['bad', 'Störung'];
  if (!s.observations?.ok || !s.pressure?.ok || s.forecast.error || age > 90) return ['warn', 'Teilweise'];
  return ['ok', 'Daten ok'];
}
function renderStamp() {
  const p = S.plan, st = sourceState();
  $('#srcDotI').className = 'dot ' + st[0];
  $('#srcDotT').textContent = st[1];
  $('#srcDotT').hidden = st[0] === 'ok';
  $('#srcDot').setAttribute('aria-label', `Datenquellen: ${st[1]}`);
  const old = p && Date.now() - Date.parse(p.fetchedAt) > 90 * 60000;
  $('#stamp').textContent = p ? `Prognose ${old ? whenTxt(p.fetchedAt).replace(' Uhr', '') + ' (' + ageTxt(ageMin(p.fetchedAt)) + ')' : timeOf(p.fetchedAt)}` : 'Lade Daten …';
}
function renderBanner() {
  const b = $('#banner');
  let msg = '', bad = false;
  const at = S.plan && (S.plan.fetchedAt || (S.cachedAt && new Date(S.cachedAt).toISOString()));
  const when = at ? (new Date(at).toDateString() === new Date().toDateString() ? `${timeOf(at)} Uhr` : `${new Date(at).toLocaleDateString('de-CH', { day: '2-digit', month: '2-digit' })} ${timeOf(at)} Uhr`) : 'früher';
  // Gespeicherter Stand beim Öffnen: still ersetzen, wenn er jung ist und der neue schnell kommt (die Zeit steht oben).
  // Nur wenn er älter als 30 Minuten ist und das Laden länger als 1,5 s dauert, steht der Hinweis da.
  if (S.refreshing && S.plan) { if (Date.now() - (S.cachedAt || 0) > 30 * 60000 && performance.now() - (S.cachedShownAt || 0) > 1500) msg = `Zeige letzten Stand von ${when}, neue Daten werden geladen …`; }
  else if (S.offline && S.plan) {
    msg = `${/^(Keine Verbindung|AFC ist gerade)/.test(S.err) ? S.err : `Keine Verbindung (${S.err})`}. Letzter Stand von ${when} – nicht für den Startentscheid verwenden.`; bad = true;
  } else if (S.offline) { msg = /^(Keine Verbindung|AFC ist gerade)/.test(S.err) ? S.err + '.' : `Daten nicht erreichbar: ${S.err}`; bad = true; }
  else if (S.plan) {
    const s = S.plan.sources || {};
    const issues = [];
    if (!s.observations?.ok) issues.push('Messwerte');
    if (!s.pressure?.ok) issues.push('Höhenwind');
    if (!s.ecmwf?.ok) issues.push('Modellvergleich');
    if (!s.foehn?.ok) issues.push('Föhnindex');
    if (s.forecast?.error) issues.push('Teile der Prognose');
    if (issues.length) msg = `Eingeschränkt: ${issues.join(', ')} derzeit nicht verfügbar. Die Bewertung ist vorsichtiger zu lesen.`;
    // 12.21: Prognose zu alt (Server holt keine neuen Daten): deutlich sagen, statt nur den Punkt oben zu färben
    const age = S.plan.fetchedAt ? (Date.now() - Date.parse(S.plan.fetchedAt)) / 60000 : 0;
    const ageH = h => (h < 1440 ? `${Math.max(1, Math.round(h / 60))} ${Math.round(h / 60) === 1 ? 'Stunde' : 'Stunden'}` : `${Math.round(h / 1440)} ${Math.round(h / 1440) === 1 ? 'Tag' : 'Tage'}`);
    if (age > 180) { msg = `Die Prognose ist ${ageH(age)} alt (Stand ${when}). AFC holt gerade keine neuen Daten. Nicht für den Startentscheid verwenden, Wind und Lage selbst prüfen.`; bad = true; }
    else if (age > 90) msg = `Die Prognose ist ${ageH(age)} alt (Stand ${when}). Neue Daten kommen meist bald, bis dahin vorsichtig lesen.${issues.length ? ' ' + msg : ''}`;
  }
  // 13.1: Mitteilung des Admins an alle (z. B. Wartung), läuft von selbst ab; Testserver deutlich markieren
  const n = S.plan?.notice;
  if (n?.text) { msg = `Mitteilung: ${n.text}${msg ? ' · ' + msg : ''}`; if (n.level === 'warn') bad = true; }
  document.documentElement.classList.toggle('is-staging', !!S.plan?.staging);
  b.hidden = !msg; b.textContent = msg; b.classList.toggle('bad', bad);
}

/* ---- Wetterbild wie in einer Wetter-App (Sonne, Wolken, Regen). Nur zur Info, zählt nicht zum Score. */
const SKY_T = { sun: 'Sonnig', few: 'Meist sonnig', part: 'Wechselnd bewölkt', cloud: 'Bewölkt', shower: 'Teils Regen', rain: 'Regen', storm: 'Gewitter möglich' };
function skySvg(k) {
  const rays = (cx, cy, r) => [0, 45, 90, 135, 180, 225, 270, 315].map(a => { const c = Math.cos(a * Math.PI / 180), s = Math.sin(a * Math.PI / 180); return `<line x1="${(cx + c * (r + 2.5)).toFixed(1)}" y1="${(cy + s * (r + 2.5)).toFixed(1)}" x2="${(cx + c * (r + 5)).toFixed(1)}" y2="${(cy + s * (r + 5)).toFixed(1)}"/>`; }).join('');
  const sun = (cx, cy, r) => `<g class="sky-sun"><circle cx="${cx}" cy="${cy}" r="${r}"/><g class="sky-ray">${rays(cx, cy, r)}</g></g>`;
  const cloud = (dx = 0, dy = 0, cl = 'sky-cl') => `<path class="${cl}" transform="translate(${dx} ${dy})" d="M9 25h15.5a5 5 0 0 0 .6-10A7 7 0 0 0 11.6 13 5.5 5.5 0 0 0 9 25z"/>`;
  const drops = `<g class="sky-drop"><line x1="12" y1="27.5" x2="10.8" y2="30.5"/><line x1="17" y1="27.5" x2="15.8" y2="30.5"/><line x1="22" y1="27.5" x2="20.8" y2="30.5"/></g>`;
  const g = {
    sun: sun(16, 16, 6.5),
    few: sun(13, 12, 5.5) + `<path class="sky-cl" d="M15 27h10a3.6 3.6 0 0 0 .4-7.2A5 5 0 0 0 16.5 18.6 3.9 3.9 0 0 0 15 27z"/>`,
    part: sun(11, 10, 4.5) + cloud(1, 1),
    cloud: cloud(-3, -2, 'sky-cl2') + cloud(1, 2),
    shower: sun(11, 9, 4) + cloud(1, -2) + drops,
    rain: cloud(0, -3, 'sky-cl2') + drops,
    storm: cloud(0, -3, 'sky-cl2') + `<path class="sky-bolt" d="M17 21l-4 6h3.5l-2 5 6-7h-3.5l2-4z"/>`
  };
  return g[k] || '';
}
function skyIcon(sky, size = 22, live = false) {
  const k = typeof sky === 'string' ? sky : sky?.k;
  if (!k || !SKY_T[k]) return '';
  const t = SKY_T[k] + (sky?.cloud != null ? `, Bewölkung etwa ${sky.cloud} %` : '');
  return `<svg class="sky${live ? ' sky-live' : ''}" viewBox="0 0 32 32" width="${size}" height="${size}" role="img" aria-label="${esc(t)}"><title>${esc(t)}</title>${skySvg(k)}</svg>`;
}

function renderDaybar() {
  const p = S.plan;
  const today = todayKey();
  $('#daybar').innerHTML = p.dates.map((_, i) => {
    const top = p.days[i].top, site = top && siteById(top.siteId);
    const sc = top?.best.score, past = p.dates[i] < today || (p.dates[i] === today && !top);
    return `<button type="button" class="day${past ? ' past' : ''}" data-act="day" data-i="${i}" aria-pressed="${i === S.day}">
      <span class="day-n">${dayName(i)}${past ? '' : skyIcon(p.days[i].sky, 20, true)}</span>
      <span class="day-h"><span class="day-d">${dayDate(i)}</span><span class="day-s t-${cls(sc)}" data-cu="d:${i}">${num(sc) ? sc : past ? 'vorbei' : '–'}</span></span>${!past && p.days[i].conf && p.days[i].conf.level !== 'gut' ? `<span class="day-c c-${p.days[i].conf.level}" title="Prognose ${p.days[i].conf.level === 'mittel' ? 'eher unsicher' : 'unsicher'}">${p.days[i].conf.level === 'mittel' ? 'eher unsicher' : 'unsicher'}</span>` : ''}
      ${site ? ribbon(site.days[i].scores, top.best) : '<div class="ribbon"></div>'}
    </button>`;
  }).join('');
}

function stateBox() {
  if (S.plan) return '';
  if (S.warming || !S.offline) return `<div class="skel" role="status"><div class="skel-b skel-hl"></div><div class="skel-b skel-h"></div>${'<div class="skel-b skel-row"></div>'.repeat(5)}<p class="fine">Wetterdaten werden geladen. Beim ersten Start dauert das bis zu einer Minute.</p></div>`;
  return `<div class="empty">Keine Daten verfügbar (${esc(S.err)}). <button class="btn sec" data-act="reload" type="button">Erneut versuchen</button></div>`;
}

/* ---- Entscheid */
function headlineFor(d) {
  const p = S.plan, h = p.headline;
  if (d === h.day) {
    if (!h.site || !h.win) return { tone: h.tone, title: h.title, text: h.text, gw: gwOf(d) };       // älterer gespeicherter Stand: nur Text
    return { tone: h.tone, title: h.title, text: h.text, site: h.site, score: h.score, win: h.win, gw: gwOf(d), notes: [h.over ? 'Der Flugtag ist vorbei.' : '', ...(h.why || []), h.region ? 'Regional: ' + h.region : '', h.after || ''].filter(Boolean) };
  }
  const t = p.days[d].top;
  if (!t) {
    const later = p.days.findIndex((x, i) => i > d && x.top);
    const next = later > 0 ? ` ${dayName(later)} sieht ${p.days[later].top.best.score >= 80 ? 'gut' : p.days[later].top.best.score >= 55 ? 'durchzogen' : 'schwierig'} aus (bester Score ${p.days[later].top.best.score}).` : '';
    if (S.plan.dates[d] <= todayKey()) return { tone: 'none', title: `${dayName(d)}: kein Flugfenster mehr`, text: `Der Flugtag ist vorbei.${next}`, next: later };
    return { tone: 'none', title: `${dayName(d)}: noch keine Bewertung`, text: 'Für diesen Tag liegen noch keine auswertbaren Daten vor.' };
  }
  const site = siteById(t.siteId), area = areaById(t.areaId), sc = t.best.score;
  const tone = sc >= 80 ? 'ok' : sc >= 55 ? 'warn' : 'danger';
  const title = sc >= 80 ? `${dayName(d)} sieht gut aus` : sc >= 55 ? `${dayName(d)} nur mit Vorsicht` : `${dayName(d)} besser am Boden bleiben`;
  let text = sc >= 55 ? `Bester Start: ${site.name}${site.name.startsWith(area.name) ? '' : ' (' + area.name + ')'}, ${winText(t.best)}, Score ${sc}.` : `Der beste Startplatz (${site.name}) erreicht nur ${sc} von 100.`;
  const dd = p.days[d];
  if (dd.regionStatus && dd.regionStatus !== 'ok') text += ` Regional: ${({ front: 'Kaltfront', storm: 'Gewitterrisiko', foehn: 'Föhn', bise: 'Bise', valley: 'Talwind', upper: 'starker Höhenwind' })[dd.regionWorst] || 'Lage'} ${dd.regionStatus === 'danger' ? '(K.-o.)' : '(Vorsicht)'}.`;
  const notes = [];
  if (dd.regionStatus && dd.regionStatus !== 'ok') notes.push(`Regional: ${({ front: 'Kaltfront', storm: 'Gewitterrisiko', foehn: 'Föhn', bise: 'Bise', valley: 'Talwind', upper: 'starker Höhenwind' })[dd.regionWorst] || 'Lage'} ${dd.regionStatus === 'danger' ? '(K.-o.)' : '(Vorsicht)'}`);
  if (d > 2) { text += ' Je weiter in der Zukunft, desto unsicherer.'; notes.push('Je weiter in der Zukunft, desto unsicherer'); }
  return { tone, title, text, site: t.siteId, score: sc, win: [t.best.from, t.best.to], notes, gw: gwOf(d) };
}

/** Lebendiger Himmel hinter der Tagesaussage: dezent Sonne, ziehende Wolken, Regen. Reine Zierde aus dem Wetterbild des Tages
    (zählt nicht zum Score). Die Uhrzeit bestimmt die Stellung, damit beim Neuzeichnen nichts springt. */
const HL_SKY = { sun: [1, 0, 0], few: [1, 1, 0], part: [1, 2, 0], cloud: [0, 3, 0], shower: [.6, 2, 1], rain: [0, 3, 2], storm: [0, 3, 2] };
function hlSkyHtml(sky) {
  const k = typeof sky === 'string' ? sky : sky?.k, c = HL_SKY[k];
  if (!c) return '';
  const now = (Date.now() / 1000) % 3600;
  const cl = [[2, 1, 62, 0], [24, .7, 80, 29], [10, .55, 71, 50]].slice(0, c[1]).map(([y, sc, dur, ph]) => `<svg class="hs-cl" viewBox="0 0 64 32" style="--y:${y}px;--s:${sc};animation-duration:${dur}s;animation-delay:${(-(now + ph)).toFixed(1)}s"><path d="M14 30a10 10 0 0 1-1-19.9 14 14 0 0 1 26.5-3A11.5 11.5 0 0 1 50 30z"/></svg>`).join('');
  return `<div class="hl-sky k-${k}" aria-hidden="true">${c[0] ? `<i class="hs-sun" style="--so:${c[0]}"></i>` : ''}${cl}${c[2] ? `<i class="hs-rainw${c[2] === 1 ? ' light' : ''}"><i class="hs-rain"></i></i>` : ''}${k === 'storm' ? '<i class="hs-flash"></i>' : ''}</div>`;
}

/** Bergpanorama im Startbild: die echte Silhouette vom besten Startplatz in Startrichtung (lib/pano.json, aus dem
    Geländeraster vorberechnet), drei Ebenen nah/mittel/weit, die sich sachte gegeneinander verschieben. Wechselt der
    beste Startplatz, blendet die alte Kette weich in die neue über. Reine Zierde, zählt nicht zum Score. */
const PANO = { data: null, req: null, shown: null };
function panoLoad() {
  PANO.req ??= fetch('/pano.json').then(r => (r.ok ? r.json() : null)).then(d => {
    if (!d?.sites) return;
    PANO.data = d;
    if (S.tab === 'decide' && S.plan) renderDecide();
  }).catch(() => { PANO.req = null; });
}
function panoPath(a, lo, hi) {
  const n = a.length, W = 400, y = v => +(94 - (Math.max(lo, Math.min(hi, v)) - lo) / (hi - lo) * 58).toFixed(1);
  const pts = a.map((v, i) => [+(i / (n - 1) * W).toFixed(1), y(v)]);
  let d = `M0 100L${pts[0][0]} ${pts[0][1]}`;
  for (let i = 1; i < n; i++) {   // weich (Catmull-Rom als Bézier)
    const p0 = pts[Math.max(0, i - 2)], p1 = pts[i - 1], p2 = pts[i], p3 = pts[Math.min(n - 1, i + 1)];
    d += `C${(p1[0] + (p2[0] - p0[0]) / 6).toFixed(1)} ${(p1[1] + (p2[1] - p0[1]) / 6).toFixed(1)} ${(p2[0] - (p3[0] - p1[0]) / 6).toFixed(1)} ${(p2[1] - (p3[1] - p1[1]) / 6).toFixed(1)} ${p2[0]} ${p2[1]}`;
  }
  return d + `L${W} 100Z`;
}
function panoSvg(siteId) {
  const p = PANO.data?.sites?.[siteId];
  if (!p) return '';
  const hi = Math.max(...p.f), lo = Math.min(Math.max(Math.min(...p.n), -16), hi - 8), now = Date.now() / 1000;
  const layer = (k, a, dur, dx) => `<path class="pn-${k}" d="${panoPath(a, lo, hi)}" style="--dx:${dx}%;--dur:${dur}s;--del:${(-(now % (2 * dur))).toFixed(1)}s"/>`;
  return `<svg class="pano" viewBox="0 0 400 100" preserveAspectRatio="none" aria-hidden="true"><defs><linearGradient id="pnSnow" x1="0" x2="0" y1="0" y2="1"><stop offset="0" class="pn-snow"/><stop offset=".3" class="pn-rock"/></linearGradient><linearGradient id="pnMid" x1="0" x2="0" y1="0" y2="1"><stop offset="0" class="pn-mt"/><stop offset=".6" class="pn-mb"/></linearGradient></defs>${layer('f', p.f, 46, 1.2)}${layer('m', p.m, 34, 2.2)}${layer('n', p.n, 24, 3.4)}</svg>`;
}
function panoHtml(siteId) {
  if (!PANO.data) { panoLoad(); return ''; }
  const svg = panoSvg(siteId), prev = PANO.shown;
  PANO.shown = svg ? { id: siteId, svg } : null;
  if (!svg) return '';
  if (prev?.id === siteId) return svg;
  return (prev ? `<div class="pano-old" aria-hidden="true">${prev.svg}</div>` : '') + svg.replace('class="pano"', 'class="pano pano-in"');
}

/* ---- Glow-Warnung bei Föhn und Bise: dunkle Karte, in der leuchtende Windstreifen in Windrichtung ziehen (Föhn aus Süden,
   Bise aus Nordosten), der Rand pulsiert. Fällt auf, ohne zu schreien; im Ruhig-Modus steht das Bild still. */
function gwOf(d) {
  const dd = S.plan?.days?.[d];
  if (!dd || !['warn', 'danger'].includes(dd.regionStatus)) return null;
  const hours = (S.plan.region?.days?.[d]?.hours || []).filter(h => h.h >= 8 && h.h <= 18);
  for (const k of ['foehn', 'bise']) {
    const hit = hours.find(h => h[k] === 'danger') || hours.find(h => h[k] === 'warn' && !h.biseWeak);
    if (hit) return { k, lvl: hit[k], h: hit.h };
  }
  return null;
}
function gwHtml(g) {
  if (!g) return '';
  const name = g.k === 'foehn' ? 'Föhn' : 'Bise', hint = g.k === 'foehn' ? (g.lvl === 'danger' ? 'starker Südwind, Turbulenz im Lee. Nicht fliegen.' : 'Südwind möglich, Lee-Seiten und Höhe meiden.') : (g.lvl === 'danger' ? 'starke Bise: Lee-Hänge am Thuner- und Brienzersee meiden.' : 'Bise möglich: auf Lee-Turbulenz achten.');
  return `<div class="gw gw-${g.k} ${g.lvl}" role="note"><canvas class="gw-c" data-k="${g.k}" data-l="${g.lvl}" aria-hidden="true"></canvas><span class="gw-t"><b>${name} ab ${g.h} Uhr</b> ${esc(hint)}</span></div>`;
}
const GW = { raf: 0, st: new WeakMap(), last: 0 };
function gwKick() { if (!GW.raf && document.querySelector('.gw-c')) GW.raf = requestAnimationFrame(gwTick); }
function gwTick(ts) {
  GW.raf = 0;
  const cvs = [...document.querySelectorAll('.gw-c')].filter(c => c.offsetParent);
  if (!document.querySelector('.gw-c')) return;
  const still = noMotion(), slow = calmOn();
  if (ts - GW.last >= 33 && !document.hidden) {
    const dt = Math.min(0.06, (ts - (GW.last || ts)) / 1000); GW.last = ts;
    for (const c of cvs) {
      const w = c.clientWidth, h = c.clientHeight, dpr = Math.min(2, devicePixelRatio || 1);
      if (!w || !h) continue;
      let st = GW.st.get(c);
      if (!st || st.w !== w || st.h !== h) {
        c.width = w * dpr; c.height = h * dpr;
        const n = Math.round(w * h / (slow ? 900 : 380)), P = [];
        for (let i = 0; i < n; i++) P.push({ x: Math.random() * w, y: Math.random() * h, s: 0.6 + Math.random() * 0.9, l: Math.random() });
        st = { w, h, P, drawn: false }; GW.st.set(c, st);
      }
      if (still && st.drawn) continue;
      const ctx = c.getContext('2d'); ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const foehn = c.dataset.k === 'foehn', danger = c.dataset.l === 'danger';
      // Föhn strömt nach Norden (oben), Bise nach Südwesten (links unten); leicht schräg, damit es nach Wind aussieht
      const ang = foehn ? -Math.PI / 2 + 0.25 : Math.PI * 0.78, vx = Math.cos(ang), vy = Math.sin(ang), sp = (danger ? 120 : 80) * (slow ? 0.45 : 1);
      ctx.globalCompositeOperation = 'destination-in'; ctx.fillStyle = `rgba(0,0,0,${still ? 0 : 0.82})`; ctx.fillRect(0, 0, w, h);
      ctx.globalCompositeOperation = 'source-over'; ctx.lineCap = 'round';
      const rgb = st.rgb ||= (getComputedStyle(c).getPropertyValue('--gwc').trim() || '#dc8426');
      for (const p of st.P) {
        const len = (still ? 26 : 14) * p.s, wob = Math.sin(ts / 600 + p.l * 9) * 0.25;
        const dx = (vx - vy * wob) * len, dy = (vy + vx * wob) * len;
        ctx.strokeStyle = rgb; ctx.globalAlpha = 0.3 + 0.45 * p.l; ctx.lineWidth = 1.2 + p.s * 0.6;
        ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(p.x + dx, p.y + dy); ctx.stroke();
        if (!still) { p.x += vx * sp * p.s * dt; p.y += vy * sp * p.s * dt; if (p.x < -30 || p.x > w + 30 || p.y < -30 || p.y > h + 30) { if (Math.abs(vx) > Math.abs(vy)) { p.x = vx > 0 ? -20 : w + 20; p.y = Math.random() * h; } else { p.y = vy > 0 ? -20 : h + 20; p.x = Math.random() * w; } } }
      }
      ctx.globalAlpha = 1; st.drawn = true;
    }
  }
  GW.raf = requestAnimationFrame(gwTick);
}

/** Tagesaussage: eine Überschrift, der beste Start als antippbare Zeile, darunter höchstens kurze Stichworte. */
function headlineHtml(h, conf, sky) {
  const s = h.site ? siteById(h.site) : null, area = s ? S.plan.areas.find(a => a.sites.includes(s.id)) : null;
  const best = s ? `<button type="button" class="hl-best" data-act="site" data-id="${esc(s.id)}"><span class="mini-pill s-${cls(h.score)}" data-cu="hl">${h.score}</span><span class="hl-bt"><small>${h.score >= 55 ? 'Bester Start' : 'Bester Startplatz, trotzdem zu tief'}</small><b>${esc(nm(s))}</b><span>${h.win[0]}–${h.win[1]} Uhr${area && area.name !== nm(s) ? ' · ' + esc(area.name) : ''}</span></span><svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M9 5l7 7-7 7" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg></button>` : '';
  const keep = (h.notes || []).filter(n => /^(Regional|Der Flugtag)/.test(n));   // nur das Nötigste: Gründe stehen im Startplatz
  const notes = s ? (keep.length ? `<ul class="hl-notes">${keep.map(n => `<li>${esc(n.charAt(0).toUpperCase() + n.slice(1).replace(/\.$/, ''))}</li>`).join('')}</ul>` : '') : `<p>${esc(h.text)}</p>`;
  const k = typeof sky === 'string' ? sky : sky?.k;
  const live = skyHeroHtml(h);
  const top = h.site || live ? `<div class="hl-hero k-${esc(k || 'few')}${live ? ' sky' : ''}">${hlSkyHtml(sky)}${h.site ? panoHtml(h.site) : ''}${live}<h2>${esc(h.title)}</h2></div>` : `<h2>${esc(h.title)}</h2>`;
  setTimeout(gwKick, 0);
  return `<div class="headline ${h.tone}${h.site || live ? ' has-hero' : ''}">${top}${gwHtml(h.gw)}${best}${fehlerLine('hl-fehler')}${notes}${confHtml(conf)}${isToday() ? liveAllHtml() : ''}${h.next > 0 ? `<button type="button" class="btn sec hl-next" data-act="day" data-i="${h.next}">${h.nextScore ? `${h.nextScore >= 80 ? 'Nächster guter Tag' : 'Besser'}: ${esc(dayName(h.next))} <span class="mini-pill s-${cls(h.nextScore)}">${h.nextScore}</span>` : `${esc(dayName(h.next))} ansehen`}</button>` : ''}</div>`;
}

/** Score-Ring für die besten Gebiete: füllt sich beim Öffnen und Tageswechsel (nur dann, siehe lively). */
function scoreRing(score, cu) {
  return `<span class="tc-ring" data-s="${cls(score)}" aria-hidden="true"><svg viewBox="0 0 56 56"><circle class="tr-bg" cx="28" cy="28" r="24"/><circle class="tr-fg" cx="28" cy="28" r="24" pathLength="100" style="--v:${Math.max(0, Math.min(100, score))}"/></svg><b data-cu="${esc(cu)}">${score}</b></span>`;
}
/** Weiche Tageskurve des Stundenscores (6 bis 21 Uhr), bestes Fenster hervorgehoben. */
function dayCurve(scores, best, nowH) {
  const h0 = S.plan.h0, W = 160, H = 34, x = i => +(i / 15 * W).toFixed(1), y = s => +(H - 2 - s / 100 * (H - 6)).toFixed(1);
  const segs = [];
  let cur = null;
  for (let i = 0; i < 16; i++) { if (num(scores[i])) { (cur ??= []).push([x(i), y(scores[i])]); } else if (cur) { segs.push(cur); cur = null; } }
  if (cur) segs.push(cur);
  const smooth = pts => pts.length === 1 ? `M${pts[0][0]} ${pts[0][1]}h.1` : pts.reduce((d, p, i) => {
    if (!i) return `M${p[0]} ${p[1]}`;
    const p0 = pts[Math.max(0, i - 2)], p1 = pts[i - 1], p3 = pts[Math.min(pts.length - 1, i + 1)];
    return d + `C${(p1[0] + (p[0] - p0[0]) / 6).toFixed(1)} ${(p1[1] + (p[1] - p0[1]) / 6).toFixed(1)} ${(p[0] - (p3[0] - p1[0]) / 6).toFixed(1)} ${(p[1] - (p3[1] - p1[1]) / 6).toFixed(1)} ${p[0]} ${p[1]}`;
  }, '');
  const line = segs.map(smooth).join(''), area = segs.filter(p => p.length > 1).map(p => smooth(p) + `L${p.at(-1)[0]} ${H}L${p[0][0]} ${H}Z`).join('');
  const now = nowH != null && nowH >= h0 && nowH < h0 + 16 ? `<line class="dc-now" x1="${x(nowH - h0)}" x2="${x(nowH - h0)}" y1="0" y2="${H}"/>` : '';
  return `<svg class="dcurve" data-s="${cls(best?.score)}" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="Tagesverlauf${best ? ', bestes Fenster ' + winText(best) : ''}"><path class="dc-a" d="${area}"/><path class="dc-l" d="${line}" pathLength="1"/>${now}</svg><span class="dc-ax" aria-hidden="true"><span>${h0}</span><span>${h0 + 5}</span><span>${h0 + 10}</span><span>${h0 + 15}</span></span>`;
}

/** Wochenblick und Vergleich: auf der Startseite und in «Eine Antwort» unter «Alle Gebiete». */
const WEEK_CMP_BTNS = `<button type="button" class="ico-btn" data-act="week" aria-label="Wochenblick" title="Wochenblick"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="18" height="16" rx="2" fill="none" stroke="currentColor" stroke-width="2"/><path d="M3 10h18M8 3v4M16 3v4" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg></button><button type="button" class="ico-btn" data-act="compare" aria-label="Startplätze vergleichen" title="Vergleichen"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 20V10M12 20V4M19 20v-7" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/></svg></button>`;
/** Kompakte Zeile pro Gebiet: Name, bester Start mit Fenster, Score; aufklappbar für alle Startplätze. */
function areaRow(a, top = false) {
  const d = a.days[S.day];
  const sites = a.sites.map(siteById).filter(Boolean);
  const open = S.open.has(a.id), hasFav = sites.some(s => S.fav.has(s.id));
  const best = d && siteById(d.siteId), nowH = nowHourToday();
  const km = S.pos ? Math.round(Math.min(...sites.map(s => haversineKm(S.pos[0], S.pos[1], s.lat, s.lon)))) : null;
  const sub = d ? `${esc(nm(best))} · ${winText(d.best)}${bahnTag(d.siteId)}` : (isToday() ? 'Heute kein Flugfenster mehr' : 'Kein auswertbares Fenster');
  const score = x => (x.blocked ? -1 : x.days[S.day].best?.score ?? -1);
  const srow = (s, inGroup) => {
    const b = s.days[S.day].best;
    return `<div class="srow${inGroup ? ' in-grp' : ''}"><button type="button" class="srow-main" data-act="site" data-id="${esc(s.id)}" aria-label="${esc(nmFull(s))} öffnen"><span class="srow-name">${esc(inGroup ? shortName(nm(s), inGroup) : nm(s))}${skyIcon(s.days[S.day].sky, 18)}</span><span class="srow-sub">${s.alt} m · ${esc(aspectText(s))} · ${b ? winText(b) : 'kein Fenster'}${s.blocked ? ' · gesperrt' : ''}${bahnTag(s.id)}</span>${!s.blocked && b?.why ? `<span class="row-why"><i>Warum:</i> ${esc(b.why)}</span>` : ''}${ribbon(s.days[S.day].scores, b, { now: nowH })}</button><div style="display:grid;justify-items:center">${starBtn(s.id)}<div class="mini-pill s-${s.blocked ? 'none' : cls(b?.score)}" data-cu="s:${esc(s.id)}">${s.blocked ? '✕' : b ? b.score : '–'}</div></div></div>`;
  };
  // Startplätze am selben Berg (höchstens 1.5 km auseinander) zusammen, beste Richtung zuerst
  const rows = mountainGroups(sites).map(g => g.sites.sort((x, y) => score(y) - score(x)))
    .sort((x, y) => score(y[0]) - score(x[0]))
    .map(g => {
      if (g.length === 1) return srow(g[0]);
      const name = mountainName(g), top = g[0], tb = top.days[S.day].best;
      if (!name || g.length === sites.length) return g.map(x => srow(x)).join('');   // ganzes Gebiet ein Berg: keine Zwischenzeile
      return `<div class="grp-h"><b>${esc(name)}</b><span>${g.length} Startrichtungen${tb ? ` · am besten ${esc(aspectText(top))} (${tb.score})` : ''}</span></div>${g.map(x => srow(x, name)).join('')}`;
    }).join('');
  return `<div class="arow${top ? ' tc-card' : ''}${open ? ' open' : ''}">
    <button type="button" class="arow-main${top ? ' tc-main' : ''}" data-act="${d ? 'site' : 'toggle'}" data-id="${d ? esc(d.siteId) : esc(a.id)}" aria-label="${esc(a.name)}${d ? ', Score ' + d.best.score + ', bester Start ' + esc(best.name) + ' öffnen' : ', aufklappen'}">
      ${top && d ? scoreRing(d.best.score, 'a:' + a.id) : ''}
      <span class="arow-txt"><span class="arow-name">${esc(a.name)}${skyIcon(a.sky?.[S.day], 20, top)}${hasFav ? ' <span class="arow-fav" aria-label="Favorit">★</span>' : ''}${km !== null ? ` <span class="arow-km">${km} km</span>` : ''}</span><span class="arow-sub">${sub}</span>${d?.best?.why ? `<span class="row-why"><i>Warum:</i> ${esc(d.best.why)}</span>` : ''}${d ? (top ? dayCurve(best.days[S.day].scores, d.best, nowH) : ribbon(best.days[S.day].scores, d.best, { now: nowH })) : ''}</span>
      ${top && d ? '' : `<span class="mini-pill s-${d ? cls(d.best.score) : 'none'}" data-cu="a:${esc(a.id)}">${d ? d.best.score : '–'}</span>`}</button>
    <button type="button" class="arow-exp" data-act="toggle" data-id="${esc(a.id)}" aria-expanded="${open}" aria-label="${sites.length} ${sites.length === 1 ? 'Startplatz' : 'Startplätze'} ${open ? 'zuklappen' : 'zeigen'}"><span>${sites.length} ${sites.length === 1 ? 'Platz' : 'Plätze'}</span><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 9l7 7 7-7" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg></button>
    ${open ? `<div class="rows arow-rows${S.justOpen === a.id ? ' new' : ''}">${rows}</div>` : ''}
  </div>`;
}
/** Startplätze gruppieren, die höchstens 1.5 km auseinander liegen (gleicher Berg, verschiedene Richtungen). */
function mountainGroups(sites) {
  const gs = [];
  for (const s of sites) {
    const hit = gs.filter(g => g.sites.some(x => haversineKm(x.lat, x.lon, s.lat, s.lon) <= 1.5));
    if (!hit.length) gs.push({ sites: [s] });
    else { const g = hit[0]; g.sites.push(s); for (const o of hit.slice(1)) { g.sites.push(...o.sites); gs.splice(gs.indexOf(o), 1); } }
  }
  return gs;
}
/** Gemeinsamer Namensanfang («Amisbühl Start 1 (Chalet)», «Amisbühl Start 5» → «Amisbühl»). */
function mountainName(g) {
  const w = g.map(x => x.name.split(/\s+/));
  const out = [];
  for (let i = 0; i < w[0].length; i++) { if (w.every(x => x[i] === w[0][i])) out.push(w[0][i]); else break; }
  const n = out.join(' ').replace(/\s+(Start|Startplatz)$/i, '').trim();
  return n.length >= 3 ? n : null;
}
const shortName = (name, group) => { const r = name.startsWith(group) ? name.slice(group.length).trim() : name; return r.length >= 2 ? r : name; };
/** Standort für «In der Nähe» (nur im Browser, wird nirgends gespeichert). */
function locateNear() {
  if (!navigator.geolocation) { toast('Dieses Gerät gibt keinen Standort an.'); return; }
  S.locating = true; renderDecide();
  navigator.geolocation.getCurrentPosition(p => {
    S.pos = [p.coords.latitude, p.coords.longitude]; S.locating = false; S.sort = 'near'; store.set('sort', 'near'); renderDecide();
  }, () => { S.locating = false; S.sort = 'best'; store.set('sort', 'best'); renderDecide(); toast('Standort nicht freigegeben. Auf dem iPhone: Einstellungen › Datenschutz › Ortungsdienste › Safari-Websites.'); }, { enableHighAccuracy: false, timeout: 10000, maximumAge: 15 * 60000 });
}
/** Erfahrungsstufe kurz anzeigen; ändern im Profil (dort wird sie aus Flügen, Stunden und Pause berechnet). */
function levelLine() {
  const pl = window.AFCPilot?.pilotLevel(store.get('pilot', {}));
  const src = !pl ? 'Profil noch nicht ausgefüllt' : pl.level === S.level ? 'aus deinem Profil' : 'von Hand gewählt';
  return `<div class="level"><span class="lbl">Erfahrung</span><b>${LEVEL_INFO[S.level][0]}</b><span class="lbl">${src}</span>${S.plan?.personal ? '<span class="pers-chip" title="AFC rechnet mit deinen persönlichen Grenzen aus deinen Flügen">für dich angepasst</span>' : ''}<button type="button" class="linkbtn" data-act="tab" data-tab="profile">${pl ? 'ändern' : 'Profil ausfüllen'}</button></div>`;
}
const CONF_WORD = { gut: 'eindeutig', mittel: 'eher unsicher', unsicher: 'unsicher' };
/** Wie sicher die Prognose für den gewählten Tag ist, mit Gründen (Vorlauf, ICON gegen ECMWF). */
function confHtml(c) {
  if (!c) return '';
  return `<p class="conf c-${c.level}" title="${esc(c.why.join(', '))}"><span class="conf-bar" aria-hidden="true"><i style="width:${c.score}%"></i></span><span><b>Prognose ${CONF_WORD[c.level]}</b>${c.level !== 'gut' && c.why[0] ? ' · ' + esc(c.why[0]) : ''}</span></p>`;
}
/* ---- Gewitter jetzt (Radar MeteoSchweiz + Blitze vom Meteosat-Satelliten): ein Satz oben auf der Startseite, nur heute und nur,
   wenn ein Gewitter dem gezeigten Startplatz oder einem Lieblingsplatz nahe ist. Alle 2 Minuten neu, ohne die Seite neu aufzubauen. */
const STORM = { at: 0, key: '', html: '', busy: false };
function stormHomeHtml(h) {
  if (!isToday()) return '';
  const ids = [h.site, ...S.fav].filter(Boolean), key = ids.join(',');
  if (key !== STORM.key || Date.now() - STORM.at > 120000) stormHomeLoad(ids, key);
  return `<div id="stormHome">${STORM.key === key ? STORM.html : ''}</div>`;
}
async function stormHomeLoad(ids, key) {
  if (STORM.busy) return; STORM.busy = true;
  try {
    const sites = [...new Set(ids)].map(siteById).filter(Boolean).slice(0, 4);
    const res = await Promise.all(sites.map(x => fetch(`/api/gewitter?lat=${x.lat.toFixed(4)}&lon=${x.lon.toFixed(4)}`, { cache: 'no-store' }).then(r => r.ok ? r.json() : null).catch(() => null)));
    // das gefährlichste zuerst
    const rank = { danger: 0, warn: 1 };
    const hit = res.map((g, i) => g?.level ? { g, s: sites[i] } : null).filter(Boolean).sort((a, b) => rank[a.g.level] - rank[b.g.level] || a.g.near.km - b.g.near.km)[0];
    STORM.html = hit ? `<div class="storm-home ${hit.g.level}" role="alert"><b>${esc(hit.g.text.replace(/zieht auf dich zu/, 'zieht auf den Startplatz zu').replace(/direkt bei dir/, 'direkt am Startplatz'))}</b><span>${esc(nm(hit.s))} · Radar und Blitze, ${timeOf(new Date(hit.g.time || hit.g.liTime).toISOString())} Uhr</span></div>` : '';
    STORM.key = key; STORM.at = Date.now();
    const el = $('#stormHome'); if (el && el.innerHTML !== STORM.html) el.innerHTML = STORM.html;
  } finally { STORM.busy = false; }
}
const dabsHtml = () => window.AFCLuft?.dabsKarte(todayKey()) || '';   // jeden Tag sichtbar, auch ohne Prognose
function renderDecide() {
  const el = $('#v-decide');
  if (!S.plan) { el.innerHTML = stateBox() + dabsHtml(); return; }
  const p = S.plan, h = headlineFor(S.day);
  // Schlechter Tag: direkt zum nächsten besseren Tag führen, statt den Piloten suchen zu lassen
  if (!(h.next > 0) && !(h.score >= 55)) {
    const sc = i => p.days[i]?.top?.best.score ?? -1;
    let nx = p.days.findIndex((x, i) => i > S.day && sc(i) >= 80);
    if (nx < 0) nx = p.days.findIndex((x, i) => i > S.day && sc(i) >= 55);
    if (nx > 0) { h.next = nx; h.nextScore = sc(nx); }
  }
  const favSites = [...S.fav].map(siteById).filter(Boolean);
  const clipBtn = window.AFC3D?.supported?.() ? `<button type="button" class="btn sec brief-btn" data-act="dayclip" title="Der Tag als kurzer Film zum Teilen">${PLAY_SVG} Tagesclip</button>` : '';
  const near = S.sort === 'near' && S.pos;
  const dist = a => Math.min(...a.sites.map(siteById).filter(Boolean).map(x => haversineKm(S.pos[0], S.pos[1], x.lat, x.lon)));
  const areas = [...p.areas].sort((a, b) => near ? dist(a) - dist(b) : (b.days[S.day]?.best.score ?? -1) - (a.days[S.day]?.best.score ?? -1));
  const nowH = nowHourToday();
  // Ruhige Liste: zuerst nur, was in Frage kommt (ab 55), mindestens 6 Gebiete; der Rest auf Wunsch
  const okN = areas.filter(a => (a.days[S.day]?.best.score ?? -1) >= 55).length;
  const shown = S.allAreas || near || areas.length <= 8 ? areas : areas.slice(0, Math.max(6, okN));
  // Die drei besten Gebiete (ab 55) gross mit Ring und Tageskurve, der Rest als ruhige Liste darunter
  const tops = near ? [] : shown.filter(a => (a.days[S.day]?.best.score ?? -1) >= 55).slice(0, 3), rest = shown.filter(a => !tops.includes(a));
  if (RUHIG()) $('#homePanel').innerHTML = homePanelHtml(h, p.days[S.day]?.conf, p.days[S.day]?.sky);
  { const t = h.site && siteById(h.site); $('#colShowT').textContent = t ? `${nm(t)} ${h.score}` : 'Übersicht'; }
  $('#sheetPeek').textContent = `Gebiete ${isToday() ? 'heute' : dayName(S.day) === 'Morgen' ? 'morgen' : 'am ' + dayName(S.day)}: ${okN} ${okN === 1 ? 'kommt' : 'kommen'} in Frage`;
  if (ANTWORT()) { el.innerHTML = awPageHtml(h, favSites, tops, rest, shown, areas, okN, clipBtn, near); renderLage(); skyMount({ ...h, aw: AW.site }); awLoad(); return; }
  el.innerHTML = `
    ${watchLineHtml()}
    ${stormHomeHtml(h)}
    ${surveyCard()}
    ${RUHIG() ? '' : headlineHtml(h, p.days[S.day]?.conf, p.days[S.day]?.sky)}
    ${dabsHtml()}
    ${typeof flugtagCardHtml === 'function' ? flugtagCardHtml() : ''}
    ${myAskHtml()}
    ${feedbackHtml() || flownAskHtml()}
    ${gearAlertHtml(gearAlerts().filter(x => x.level === 'due'))}
    ${favSites.length ? `<div class="sec-row"><h2 class="sec-h">Meine Startplätze</h2><button type="button" class="btn sec brief-btn" data-act="briefall">${PLAY_SVG} Briefing ${esc(dayName(S.day))}</button>${clipBtn}</div><div class="cards"><article class="card"><div class="rows" style="border-top:0">${favSites.map(s => {
      const b = s.days[S.day].best;
      return `<div class="srow"><button type="button" class="srow-main" data-act="site" data-id="${esc(s.id)}"><span class="srow-name">${esc(nmFull(s))}${skyIcon(s.days[S.day].sky, 18, true)}</span><span class="srow-sub">${s.alt} m · ${b ? winText(b) : 'kein Fenster'}${bahnTag(s.id)}</span>${ribbon(s.days[S.day].scores, b, { now: nowH })}</button><div style="display:grid;justify-items:center">${starBtn(s.id)}<div class="mini-pill s-${cls(b?.score)}" data-cu="f:${esc(s.id)}">${b ? b.score : '–'}</div></div></div>`;
    }).join('')}</div></article></div>` : ''}
    <div class="sec-row"><h2 class="sec-h">Gebiete ${isToday() ? 'heute' : dayName(S.day) === 'Morgen' ? 'morgen' : 'am ' + dayName(S.day)}</h2>
      <div class="sec-tools">${favSites.length ? '' : clipBtn}<div class="seg seg-sm" role="group" aria-label="Sortierung"><button type="button" data-act="sort" data-v="best" aria-pressed="${!near}">Beste</button><button type="button" data-act="sort" data-v="near" aria-pressed="${!!near}" ${S.locating ? 'disabled' : ''}>${S.locating ? 'Suche …' : 'Nähe'}</button></div>
      ${WEEK_CMP_BTNS}</div></div>
    ${tops.length ? `<div class="tops">${tops.map(x => areaRow(x, true)).join('')}</div>` : ''}
    ${rest.length || shown.length < areas.length ? `<div class="card alist${tops.length ? ' compact' : ''}">${rest.map(x => areaRow(x)).join('')}${shown.length < areas.length ? `<button type="button" class="alist-more" data-act="allareas">Alle ${areas.length} Gebiete zeigen</button>` : ''}</div>` : ''}
    <div class="folds lage-in">${fold('lage', 'Lage der Region', 'Stunde für Stunde: Föhn, Bise, Front, Wind, Basis', '<div id="lageBox"></div>')}</div>
    <p class="fine">Der Score ist eine Einschätzung, keine Freigabe, und AFC kann Fehler machen. K.-o.-Kriterien (Kaltfront, Gewitter, Föhn, zu starker Wind, Regen, Wolke am Start, Rückenwind) deckeln den Score. Den Startentscheid triffst immer du vor Ort. <a href="/nutzung" target="_blank" rel="noopener">Nutzungsbedingungen</a></p>`;
  renderLage();
  skyMount(h);
}
/* ---- «Eine Antwort» (13.12, 26.12.2026, Lars: «die App viel einfacher», «nirgends ein Delay»). Beim Öffnen steht oben
   gross eine einzige Antwort: ob, wo, ab wann und warum. Das Himmelsbild zeigt genau diesen Startplatz. Darunter nur der Tag,
   zwei, drei weitere gute Startplätze und ein Knopf zu allen Gebieten. Alles andere kommt erst beim Antippen.
   Nur Anzeige: Score und Regeln bleiben gleich. Einschalten: Einstellungen › Darstellung oder /?antwort=1 (zum Ansehen). */
const ANTWORT = () => store.get('start') === 'antwort' && !RUHIG();
const AW = { site: null, id: null, d: null, at: 0, busy: false };
/** Welcher Startplatz die Antwort ist: ein Favorit, wenn er fast so gut ist wie der beste (höchstens 8 Punkte darunter,
    mindestens 80), sonst der beste Startplatz des Tages. So zeigt AFC zuerst deinen Platz, ohne dir einen klar besseren zu verschweigen. */
function awSite(h) {
  const best = h.site && siteById(h.site);
  if (!best) return null;
  const sc = x => (x.blocked ? -1 : x.days[S.day]?.best?.score ?? -1);
  const fav = [...S.fav].map(siteById).filter(Boolean).sort((a, b) => sc(b) - sc(a))[0];
  return fav && fav.id !== best.id && sc(fav) >= Math.max(80, h.score - 8) ? fav : best;
}
const awDayWord = () => (isToday() ? 'heute' : dayName(S.day) === 'Morgen' ? 'morgen' : 'am ' + dayName(S.day));
/** Die Antwort in einem kurzen Satz: eine Einschätzung, kein Befehl (Lars 26.12.: der Pilot entscheidet selbst). */
function awBig(sc, over) {
  if (over) return { t: 'Für heute vorbei.', tone: 'none' };
  // Ganze Sätze je Tag, damit die Übersetzung sauber bleibt
  const d = isToday() ? 0 : dayName(S.day) === 'Morgen' ? 1 : 2, n = dayName(S.day);
  if (!num(sc)) return { t: ['Heute kein Flugfenster.', 'Morgen kein Flugfenster.', `Am ${n} kein Flugfenster.`][d], tone: 'none' };
  if (sc >= 80) return { t: ['Heute lohnt sich der Start.', 'Morgen lohnt sich der Start.', `Am ${n} lohnt sich der Start.`][d], tone: 'ok' };
  if (sc >= 55) return { t: ['Heute mit Vorsicht.', 'Morgen mit Vorsicht.', `Am ${n} mit Vorsicht.`][d], tone: 'warn' };
  return { t: ['Heute am Boden bleiben.', 'Morgen am Boden bleiben.', `Am ${n} am Boden bleiben.`][d], tone: 'danger' };
}
/** Stunde, für die das «Warum» gilt: heute im Fenster die laufende Stunde, sonst die beste. */
function awHour(s) {
  const b = s.days[S.day]?.best, nowH = nowHourToday();
  return isToday() && b && nowH != null && nowH >= b.from && nowH < b.to ? nowH : b?.peak;
}
const awShort = t => String(t || '').split(/[,:(]/)[0].trim();
/** Warum, in höchstens drei kurzen Punkten aus der Begründung des Startplatzes: Probleme zuerst, sonst Wind, Thermik, Lage. */
function awChips(s) {
  const d = AW.id === s.id ? AW.d : null, hh = awHour(s), hr = d?.days?.[S.day]?.hours?.find(x => x.h === hh);
  if (!hr) return null;
  const w = k => hr.why?.find(x => x.k === k), out = [];
  if (num(hr.speed)) out.push({ lvl: w('Start')?.lvl || 'ok', t: `Wind ${hr.speed} km/h ${dirLabel(hr.dir)}${num(hr.gust) && hr.gust >= hr.speed + 6 ? `, Böen ${hr.gust}` : ''}` });
  if (num(hr.thermalTop) && hr.thermalTop > s.alt + 150) out.push({ lvl: w('Thermik')?.lvl || 'ok', t: `Thermik bis ${Math.round(hr.thermalTop / 100) * 100} m` });
  else if (w('Thermik')) out.push({ lvl: w('Thermik').lvl, t: awShort(w('Thermik').t) });
  const lg = w('Wetterlage'); if (lg) out.push({ lvl: lg.lvl, t: lg.lvl === 'ok' ? 'Kein Föhn, keine Front' : awShort(lg.t) });
  for (const k of ['Wolken', 'Landung']) { const x = w(k); if (x && x.lvl !== 'ok') out.push({ lvl: x.lvl, t: (k === 'Landung' ? 'Landung: ' : '') + awShort(x.t) }); }
  for (const x of hr.hard || []) out.push({ lvl: 'danger', t: awShort(String(x).replace(/^K\.-o\.: /, '')) });
  const rank = { danger: 0, bad: 0, warn: 1, ok: 2 }, seen = new Set();
  // dasselbe nicht zweimal («Föhn» und «regionales Föhnsignal»): gleiche Wortstämme zählen als ein Grund
  const stems = t => (t.toLowerCase().match(/[a-zäöü]{4,}/g) || []).filter(v => !/^(kein|keine|bis|nur|mit|regional\w*|möglich)$/.test(v)).map(v => v.slice(0, 4));
  return out.filter(x => { const st = stems(x.t); if (st.some(v => seen.has(v))) return false; st.forEach(v => seen.add(v)); return true; })
    .map((x, i) => [x, i]).sort((a, b) => (rank[a[0].lvl] ?? 2) - (rank[b[0].lvl] ?? 2) || a[1] - b[1]).slice(0, 3).map(([x]) => x);
}
function awChipsHtml(s) {
  const c = awChips(s);
  if (!c) return '<span class="aw-chip aw-chip-wait"></span><span class="aw-chip aw-chip-wait"></span><span class="aw-chip aw-chip-wait"></span>';
  return c.map(x => `<span class="aw-chip l-${x.lvl === 'bad' ? 'danger' : esc(x.lvl)}">${esc(x.t)}</span>`).join('');
}
/** Begründung des Antwort-Startplatzes nachladen (dieselben Daten wie im Startplatz-Fenster, 3 Minuten gemerkt). */
function awLoad() {
  const s = AW.site && siteById(AW.site);
  if (!s || AW.busy || (AW.id === s.id && Date.now() - AW.at < 3 * 60000)) return;
  AW.busy = true;
  loadDetail(s.id, { quiet: true }).then(d => { AW.id = s.id; AW.d = d; AW.at = Date.now(); const el = $('#awWhy'); if (el && AW.site === s.id) el.innerHTML = awChipsHtml(s); }).catch(() => {}).finally(() => { AW.busy = false; });
}
function awDaysHtml() {
  const p = S.plan, today = todayKey();
  return `<div class="aw-days" role="group" aria-label="Tag wählen">${p.dates.map((_, i) => {
    const sc = p.days[i].top?.best.score, past = p.dates[i] < today || (p.dates[i] === today && !p.days[i].top);
    return `<button type="button" class="aw-day" data-act="day" data-i="${i}" aria-pressed="${i === S.day}"><span>${esc(dayName(i))}</span><b class="t-${cls(sc)}" data-cu="d:${i}">${num(sc) ? sc : past ? '–' : '·'}</b></button>`;
  }).join('')}</div>`;
}
function awRow(s, label) {
  const b = s.days[S.day]?.best;
  return `<button type="button" class="aw-row" data-act="site" data-id="${esc(s.id)}"><span class="mini-pill s-${cls(b?.score)}">${b ? b.score : '–'}</span><span class="aw-row-t"><b>${esc(nm(s))}</b><span>${b ? esc(winText(b)) : 'kein Fenster'}${label ? ' · ' + esc(label) : ''}</span></span><svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M9 5l7 7-7 7" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg></button>`;
}
function awPageHtml(h, favSites, tops, rest, shown, areas, okN, clipBtn, near) {
  const p = S.plan, s = awSite(h), day = p.days[S.day];
  AW.site = s?.id || null;
  const b = s?.days[S.day]?.best, nowH = nowHourToday();
  const over = isToday() && !!s && !!b && nowH != null && nowH >= b.to;
  const big = awBig(s ? b?.score ?? null : null, over || (isToday() && !s && h.tone === 'none' && /vorbei/.test(h.text || '')));
  const when = !b ? '' : !(b.score >= 55) ? `bester Startplatz, nur ${b.score} von 100` : isToday() && nowH != null && nowH >= b.from && nowH < b.to ? `jetzt bis ${b.to} Uhr` : `${b.from}–${b.to} Uhr`;
  const area = s ? p.areas.find(a => a.sites.includes(s.id)) : null;
  const k = typeof day?.sky === 'string' ? day.sky : day?.sky?.k;
  const hero = `<div class="hl-hero sky aw-hero k-${esc(k || 'few')}">${hlSkyHtml(day?.sky)}${s ? panoHtml(s.id) : ''}${s ? skyHeroHtml({ ...h, aw: s.id }) : ''}
    <div class="aw-txt"><p class="aw-day-l">${esc(dayName(S.day))} · ${esc(dayDate(S.day))}${day?.conf && day.conf.level !== 'gut' ? ` · <span class="aw-conf">Prognose ${CONF_WORD[day.conf.level]}</span>` : ''}</p><h2 class="aw-big">${esc(big.t)}</h2>
      ${s && !over ? `<button type="button" class="aw-where" data-act="site" data-id="${esc(s.id)}"><b>${esc(nm(s))}${S.fav.has(s.id) ? '<small>Favorit</small>' : ''}</b><span>${esc(when)}${area && !nm(s).startsWith(area.name) ? ' · ' + esc(area.name) : ''}</span></button>` : `<p class="aw-sub">${esc(over ? 'Das Flugfenster ist vorbei.' : h.text || '')}</p>`}</div>
    ${s && !over ? `<button type="button" class="aw-why" id="awWhy" data-act="site" data-id="${esc(s.id)}" aria-label="Warum: Begründung öffnen"><span class="aw-sc s-${cls(b?.score)}">${b?.score ?? '–'}</span>${awChipsHtml(s)}</button>` : ''}
  </div>`;
  // Nach dem Flugfenster oder an einem schlechten Tag: der nächste gute Tag als Knopf
  let nx = h.next > 0 ? h.next : -1, nsc = h.nextScore;
  if (over || !(b?.score >= 55)) { const i = p.days.findIndex((x, j) => j > S.day && (x.top?.best.score ?? -1) >= 80); if (i > 0) { nx = i; nsc = p.days[i].top.best.score; } }
  const next = nx > 0 ? `<button type="button" class="aw-next" data-act="day" data-i="${nx}">Nächster guter Tag: <b>${esc(dayName(nx))}</b> <span class="mini-pill s-${cls(nsc)}">${nsc ?? '–'}</span></button>` : '';
  // Weitere gute Startplätze: je Gebiet der beste, ohne das Gebiet der Antwort, ab 55, höchstens drei
  const more = [...p.areas].filter(a => (a.days[S.day]?.best?.score ?? -1) >= 55 && !(s && a.sites.includes(s.id) && a.days[S.day].siteId === s.id))
    .sort((a, c) => (c.days[S.day].best.score) - (a.days[S.day].best.score)).slice(0, 3).map(a => siteById(a.days[S.day].siteId)).filter(Boolean);
  const list = S.awAll ? `<div class="sec-row"><h2 class="sec-h">Gebiete ${isToday() ? 'heute' : esc(awDayWord())}</h2>
      <div class="sec-tools">${clipBtn}<div class="seg seg-sm" role="group" aria-label="Sortierung"><button type="button" data-act="sort" data-v="best" aria-pressed="${!near}">Beste</button><button type="button" data-act="sort" data-v="near" aria-pressed="${!!near}" ${S.locating ? 'disabled' : ''}>${S.locating ? 'Suche …' : 'Nähe'}</button></div>${WEEK_CMP_BTNS}</div></div>
    ${favSites.length ? `<h3 class="aw-h aw-h-s">Meine Startplätze</h3><div class="aw-list">${favSites.slice().sort((a, c) => (c.days[S.day]?.best?.score ?? -1) - (a.days[S.day]?.best?.score ?? -1)).map(x => awRow(x, p.areas.find(a => a.sites.includes(x.id))?.name)).join('')}</div>` : ''}
    ${tops.length ? `<div class="tops">${tops.map(x => areaRow(x, true)).join('')}</div>` : ''}
    ${rest.length || shown.length < areas.length ? `<div class="card alist${tops.length ? ' compact' : ''}">${rest.map(x => areaRow(x)).join('')}${shown.length < areas.length ? `<button type="button" class="alist-more" data-act="allareas">Alle ${areas.length} Gebiete zeigen</button>` : ''}</div>` : ''}
    <div class="folds lage-in">${fold('lage', 'Lage der Region', 'Stunde für Stunde: Föhn, Bise, Front, Wind, Basis', '<div id="lageBox"></div>')}</div>` : '';
  return `${watchLineHtml()}${stormHomeHtml(h)}${surveyCard()}
    <section class="aw ${big.tone}">${hero}${gwHtml(h.gw)}${fehlerLine('hl-fehler')}</section>
    ${awDaysHtml()}
    ${next}
    ${myAskHtml()}${feedbackHtml() || flownAskHtml()}${gearAlertHtml(gearAlerts().filter(x => x.level === 'due'))}
    ${more.length ? `<h2 class="aw-h">${isToday() ? 'Auch gut heute' : dayName(S.day) === 'Morgen' ? 'Auch gut morgen' : `Auch gut am ${esc(dayName(S.day))}`}</h2><div class="aw-list">${more.map(x => awRow(x, p.areas.find(a => a.sites.includes(x.id))?.name)).join('')}</div>` : ''}
    <button type="button" class="aw-all" data-act="awall" aria-expanded="${!!S.awAll}">${S.awAll ? 'Weniger zeigen' : `Alle Gebiete${okN ? ` (${okN} in Frage)` : ''}`}</button>
    ${list}
    ${dabsHtml()}
    <p class="fine">Der Score ist eine Einschätzung, keine Freigabe. Den Startentscheid triffst immer du vor Ort. <a href="/nutzung" target="_blank" rel="noopener">Nutzungsbedingungen</a></p>`;
}

/* ---- «Ruhig» (Dezember 2026): die Karte ist die Startseite. Oben schwebt ein Glas-Panel mit Score und Wetter,
   unten liegt die Liste als Blatt mit drei Stufen (klein, halb, ganz). Auf breiten Bildschirmen steht beides links als Spalte. */
const RUHIG = () => store.get('layout') === 'pilot';
const onMap = () => (RUHIG() ? S.tab === 'decide' : S.tab === 'map');
/**
 * Ansicht umsetzen (Einstellungen › Darstellung): «Listenansicht» wie bisher, «Pilotenansicht» mit der Karte als Startseite.
 * Die Tagesleiste, die Liste und die Wind-Reihen wandern dafür an ihren Platz; alles andere steuert html.ruhig im CSS.
 */
let LAYOUT_ON = null;
function layoutApply() {
  const on = RUHIG(), key = on + '|' + ANTWORT(); if (key === LAYOUT_ON) return; LAYOUT_ON = key;
  document.documentElement.classList.toggle('pilotv', on);   // nicht «ruhig»: das ist schon der ruhige Bewegungsmodus
  const main = $('#main'), vmap = $('#v-map');
  if (on) { $('#homeTop').insertBefore($('#daybar'), $('#homePanel')); $('#homeSheet').appendChild($('#v-decide')); $('.lp-wind').append(...$$('#barBody > .wind-row')); }
  else { main.insertBefore($('#daybar'), vmap); main.insertBefore($('#v-decide'), vmap); $('#barBody').append(...$$('.lp-wind > .wind-row')); $('#homeTop').classList.remove('compact'); }
  const lbl = $('.tabs [data-tab="decide"] span'); if (lbl) lbl.textContent = on || ANTWORT() ? 'Heute' : 'Entscheid';
  const t = $$('#v-map .tseg')[0]?.closest('.wind-row')?.querySelector('.wind-t'); if (t) t.textContent = on ? 'Aufwind' : 'Ebenen';
  if (M.map) setTimeout(() => M.map.invalidateSize(), 60);
}
/** Wetter im besten Fenster in einer Zeile: Himmel, Wind auf 2000 m, Basis, Thermik bis. Nur Anzeige. */
function panelWx(h, sky) {
  const s = h.site ? siteById(h.site) : null, peak = s?.days[S.day]?.best?.peak ?? 13;
  const rh = (S.plan.region?.days?.[S.day]?.hours || []).find(x => x.h === peak);
  const out = [];
  const st = typeof sky === 'string' ? null : sky?.t;
  if (st) out.push(`<span class="wx-i">${skyIcon(sky, 18, true)}${esc(st)}</span>`);
  if (rh?.up800 && num(rh.up800[0])) out.push(`<span class="wx-i"><i class="wx-ar" style="--d:${(rh.up800[1] ?? 0) + 180}deg" aria-hidden="true"></i>${Math.round(rh.up800[0])} km/h ${dirLabel(rh.up800[1])}<small>2000 m</small></span>`);
  if (num(rh?.cb)) out.push(`<span class="wx-i">Basis ${basisTxt(rh.cb)}</span>`);
  return out.length ? `<p class="wx" aria-label="Wetter um ${peak} Uhr">${out.join('')}</p>` : '';
}
function homePanelHtml(h, conf, sky) {
  const s = h.site ? siteById(h.site) : null, area = s ? S.plan.areas.find(a => a.sites.includes(s.id)) : null;
  const keep = (h.notes || []).filter(n => /^(Regional|Der Flugtag)/.test(n));
  setTimeout(gwKick, 0);
  const best = s ? `<button type="button" class="hp-best" data-act="site" data-id="${esc(s.id)}">${scoreRing(h.score, 'hl')}<span class="hp-bt"><b>${esc(nm(s))}</b><span>${h.win[0]}–${h.win[1]} Uhr${area && area.name !== nm(s) ? ' · ' + esc(area.name) : ''}</span></span><svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M9 5l7 7-7 7" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg></button>` : '';
  const warn = conf && conf.level !== 'gut' ? `<span class="hp-conf c-${conf.level}">Prognose ${CONF_WORD[conf.level]}</span>` : '';
  const mini = `<button type="button" class="hp-mini" data-act="topopen" aria-label="${esc(h.title)}: aufklappen">${s ? `<span class="mini-pill s-${cls(h.score)}">${h.score}</span><span class="hp-mini-t"><b>${esc(nm(s))}</b> ${h.win[0]}–${h.win[1]} Uhr · ${esc(dayName(S.day))}</span>` : `<span class="hp-mini-t"><b>${esc(h.title)}</b> · ${esc(dayName(S.day))}</span>`}<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M6 9l6 6 6-6" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg></button>`;
  return `${mini}<div class="hp ${h.tone}">
    <h2 class="hp-t">${esc(h.title)}</h2>${warn}
    ${gwHtml(h.gw)}${best}
    ${s ? panelWx(h, sky) : `<p class="hp-txt">${esc(h.text)}</p>`}
    ${keep.length ? `<p class="hp-note">${esc(keep[0].charAt(0).toUpperCase() + keep[0].slice(1).replace(/\.$/, ''))}</p>` : ''}
    ${isToday() ? liveAllHtml() : ''}
    ${h.next > 0 ? `<button type="button" class="hp-next" data-act="day" data-i="${h.next}">${h.nextScore ? `${h.nextScore >= 80 ? 'Nächster guter Tag' : 'Besser'}: ${esc(dayName(h.next))} <span class="mini-pill s-${cls(h.nextScore)}">${h.nextScore}</span>` : `${esc(dayName(h.next))} ansehen`}</button>` : ''}
    ${fehlerLine('hp-fehler')}
  </div>`;
}

/* Blatt: Stufe 0 ausgeblendet (nur Griff und Titel, Karte frei; Lars 13.12.), 1 halb, 2 ganz. Ziehen am Griff oder Antippen wechselt; die Stufe bleibt gespeichert. */
const SHEET = { i: store.get('sheet', 0), drag: null };
const wide = () => matchMedia('(min-width: 900px)').matches;
function sheetHeights() {
  const tabs = $('.tabs')?.getBoundingClientRect(), bottom = tabs && tabs.top > innerHeight / 2 ? Math.round(innerHeight - tabs.top + 6) : 8;
  const avail = innerHeight - bottom, topH = $('#homeTop')?.getBoundingClientRect().bottom || 200;
  return { bottom, full: innerHeight - 60, hs: [58, Math.max(240, Math.round(avail - topH - 10)), Math.round(avail - 60)] };
}
/** Das Blatt reicht bis zum unteren Rand (die Reiter schweben darüber); px ist die sichtbare Höhe über den Reitern. */
function sheetApply(px, animate) {
  const sh = $('#homeSheet'); if (!sh) return;
  const { bottom, full, hs } = sheetHeights(), R = document.documentElement.style;
  R.setProperty('--sheet-b', bottom + 'px');
  R.setProperty('--sheet-full', full + 'px');
  R.setProperty('--home-top-end', Math.round($('#homeTop').getBoundingClientRect().bottom) + 'px');
  if (wide()) { sh.style.transform = ''; R.setProperty('--sheet-vis', '0px'); return; }
  const h = Math.max(hs[0] - 20, Math.min(hs[2], px ?? hs[SHEET.i]));
  sh.classList.toggle('anim', !!animate && !noMotion());
  sh.style.transform = `translate3d(0, ${full - h - bottom}px, 0)`;
  sh.dataset.i = SHEET.i;
  R.setProperty('--sheet-vis', h + 'px');
}
/** Nie oben und unten gleichzeitig gross: oben schrumpft zur schmalen Zeile, sobald die Liste offen ist
    oder die Karte verschoben wird. Antippen der Zeile klappt oben wieder auf und blendet die Liste aus. */
function topCompact(on) {
  const t = $('#homeTop'); if (!t || wide()) { t?.classList.remove('compact'); return; }
  if (t.classList.contains('compact') === !!on) return;
  t.classList.toggle('compact', !!on);
  requestAnimationFrame(() => sheetApply(null, true));
}
function sheetSnap(i, quiet) {
  const was = SHEET.i;
  SHEET.i = Math.max(0, Math.min(2, i)); store.set('sheet', SHEET.i);
  topCompact(SHEET.i > 0);
  if (!quiet) { sheetApply(null, true); if (was !== SHEET.i) haptic('snap'); }
  const g = $('#sheetGrip'); if (g) g.setAttribute('aria-label', ['Liste zeigen', 'Liste ganz zeigen', 'Liste ausblenden, Karte frei'][SHEET.i]);
}
addEventListener('resize', () => sheetApply());
if (window.ResizeObserver) new ResizeObserver(() => { if (onMap()) sheetApply(); }).observe($('#homeTop'));
// Ziehen: am Griff immer; bei kleinem und halbem Blatt überall (die Liste scrollt erst im ganzen Blatt),
// im ganzen Blatt im Inhalt nur, wenn er oben ist und nach unten gezogen wird.
document.addEventListener('pointerdown', e => {
  const sh = $('#homeSheet'); if (!sh || wide() || !onMap() || !sh.contains(e.target) || e.button > 0) return;
  const grip = !!e.target.closest('.sheet-grip');
  if (!grip && SHEET.i === 2 && $('#v-decide').scrollTop > 0) return;
  if (e.target.closest('input[type="range"], [data-noswipe]')) return;
  const { hs } = sheetHeights();
  SHEET.drag = { y0: e.clientY, h0: hs[SHEET.i], last: e.clientY, t: performance.now(), v: 0, moved: false, id: e.pointerId, grip };
}, { passive: true });
document.addEventListener('pointermove', e => {
  const d = SHEET.drag; if (!d || e.pointerId !== d.id) return;
  const dy = e.clientY - d.y0;
  if (!d.moved) { if (Math.abs(dy) < 8) return; if (!d.grip && SHEET.i === 2 && dy < 0) { SHEET.drag = null; return; } d.moved = true; }
  const now = performance.now(); d.v = (e.clientY - d.last) / Math.max(1, now - d.t); d.last = e.clientY; d.t = now;
  sheetApply(d.h0 - dy, false);
}, { passive: true });
const sheetEnd = e => {
  const d = SHEET.drag; SHEET.drag = null; if (!d || !d.moved) return;
  const { hs } = sheetHeights(), h = d.h0 - (e.clientY - d.y0) - d.v * 180;   // Schwung zählt mit
  let best = 0; hs.forEach((x, k) => { if (Math.abs(x - h) < Math.abs(hs[best] - h)) best = k; });
  sheetSnap(best); sheetApply(null, true);
  const stop = ev => { ev.stopPropagation(); ev.preventDefault(); }; document.addEventListener('click', stop, { capture: true, once: true }); setTimeout(() => document.removeEventListener('click', stop, { capture: true }), 60);
};
document.addEventListener('pointerup', sheetEnd); document.addEventListener('pointercancel', sheetEnd);

/* Haptik: ein feines Tippen bei Knöpfen, Stufen und Reglern. Android über vibrate, iPhone (iOS 18+) über den
   Systemschalter, den Safari bei jedem Umschalten fühlbar macht. Im Profil abschaltbar. */
const haptic = (() => {
  const ios = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const pat = { tap: 6, select: 10, snap: 12, ok: [10, 60, 14], warn: [24, 50, 24] };
  let last = 0;
  return (kind = 'tap') => {
    if (store.get('haptic', RUHIG()) === false) return;
    const now = performance.now(); if (now - last < 45) return; last = now;
    try {
      if (ios) { const l = document.createElement('label'), i = document.createElement('input'); i.type = 'checkbox'; i.setAttribute('switch', ''); l.ariaHidden = 'true'; l.style.display = 'none'; l.appendChild(i); document.head.appendChild(l); l.click(); l.remove(); }
      else navigator.vibrate?.(pat[kind] ?? 6);
    } catch {}
  };
})();
document.addEventListener('click', e => {
  const b = e.target.closest('button, [role="tab"], summary, .stars label, .chk');
  if (b && !b.disabled) haptic(b.closest('.tabs, .daybar') ? 'select' : 'tap');
}, true);
document.addEventListener('input', e => { if (e.target.type === 'range') haptic('tap'); }, true);

// Lage zeichnen, sobald sie aufgeklappt wird
document.addEventListener('toggle', e => { if (e.target.dataset?.fold === 'lage' && e.target.open) renderLage(); }, true);

/* ---- Wochenblick: bestes Fenster je Favorit und Gebiet für alle Prognosetage */
function weekHtml() {
  const p = S.plan, nd = p.dates.length;
  const favs = [...S.fav].map(siteById).filter(Boolean);
  const cell = (b, d, act, id) => `<td><button type="button" class="wk-c s-${cls(b?.score)}" data-act="${act}" data-id="${esc(id)}" data-d="${d}" aria-label="${esc(dayName(d))}: ${b ? b.score + ', ' + winText(b) : 'kein Fenster'}"><b>${b ? b.score : '–'}</b><small>${b ? b.from + '–' + b.to : ''}</small></button></td>`;
  const head = `<tr><th></th>${p.dates.map((_, d) => `<th scope="col" class="${d === S.day ? 'sel' : ''}">${esc(dayName(d))}<small>${dayDate(d)}</small>${p.days[d]?.conf && p.days[d].conf.level !== 'gut' ? `<small class="day-c c-${p.days[d].conf.level}">${CONF_WORD[p.days[d].conf.level]}</small>` : ''}</th>`).join('')}</tr>`;
  const favRows = favs.map(x => `<tr><th scope="row">${esc(x.name)}</th>${x.days.slice(0, nd).map((dd, d) => cell(dd.best, d, 'wksite', x.id)).join('')}</tr>`).join('');
  const areas = [...p.areas].sort((a, b) => {
    const sum = z => z.days.reduce((t, x) => t + (x?.best.score ?? 0), 0);
    return sum(b) - sum(a);
  });
  const areaRows = areas.map(a => `<tr><th scope="row">${esc(a.name)}</th>${a.days.slice(0, nd).map((x, d) => cell(x?.best, d, x ? 'wksite' : 'wkday', x?.siteId || '')).join('')}</tr>`).join('');
  // Bester Tag der Woche (nach dem besten Gebiet)
  let top = null;
  p.dates.forEach((_, d) => { const t = p.days[d]?.top; if (t && (!top || t.best.score > top.t.best.score)) top = { d, t }; });
  return `<div class="dlg-in"><div class="dlg-h"><div><h2 id="siteDlgT">Wochenblick</h2><p class="fine" style="margin:2px 0 0">Bester Score und bestes Fenster je Tag. Antippen öffnet den Startplatz an diesem Tag.</p></div><button class="x-btn" type="button" data-act="closesite" aria-label="Schliessen">×</button></div>
    ${top ? `<div class="wk-top t-${cls(top.t.best.score)}"><b>${esc(dayName(top.d))} ${dayDate(top.d)}</b> sieht am besten aus: ${esc(areaById(top.t.areaId)?.name || '')}, ${esc(siteById(top.t.siteId)?.name || '')} ${top.t.best.score}, ${winText(top.t.best)}.</div>` : ''}
    <div class="wk-wrap"><table class="wk"><thead>${head}</thead>
      ${favRows ? `<tbody><tr class="wk-sec"><th colspan="${nd + 1}">Meine Startplätze</th></tr>${favRows}</tbody>` : ''}
      <tbody><tr class="wk-sec"><th colspan="${nd + 1}">Gebiete (bester Startplatz)</th></tr>${areaRows}</tbody></table></div>
    <p class="fine">Je weiter voraus, desto unsicherer. «Eher unsicher» und «unsicher» kommen aus dem Vorlauf und daraus, wie stark ICON und ECMWF bei Wind, Regen und Wolken auseinanderliegen.</p></div>`;
}

/* ---- Startplätze vergleichen: bis zu drei Plätze Stunde für Stunde */
function cmpIds() {
  const p = S.plan, ok = id => siteById(id) && !siteById(id).blocked;
  let ids = store.get('cmp', []).filter(ok);
  if (ids.length < 2) {
    const fav = [...S.fav].filter(ok);
    // sonst die besten Plätze aus verschiedenen Gebieten
    const top = p.areas.map(a => a.days[S.day]).filter(Boolean).sort((a, b) => b.best.score - a.best.score).map(x => x.siteId);
    ids = [...new Set([...ids, ...fav, ...top])].slice(0, 3);
  }
  return ids.slice(0, 3);
}
/* Tagesverlauf im Vergleich: die gewählten Plätze nebeneinander, Stunde für Stunde (Ring, Wind, Basis, Thermik und Score-Kurve) */
const CMP = { j: 0, timer: 0, playing: false, key: '', det: {}, ids: [], hours: [], settle: null };
const CMP_COL = ['#2f93c9', '#e58a1f', '#9b74e0'];
const duelX = (i, hours) => 14 + (i - hours[0]) / Math.max(1, hours.at(-1) - hours[0]) * 290, duelY = v => 62 - v / 100 * 56;
function duelHtml(sites, hours) {
  if (sites.length < 2 || hours.length < 2) return '';
  const p = S.plan;
  const path = x => { let d = '', pen = false; for (let i = hours[0]; i <= hours.at(-1); i++) { const v = x.days[S.day]?.scores?.[i]; if (num(v)) { d += `${pen ? 'L' : 'M'}${duelX(i, hours).toFixed(1)} ${duelY(v).toFixed(1)}`; pen = true; } else pen = false; } return d; };
  return `<section class="duel" id="duel" aria-label="Tagesverlauf im Vergleich">
    <div class="duel-ctl"><button type="button" class="film-btn" id="duelPlay" data-act="duelplay" aria-pressed="false" aria-label="Tagesverlauf abspielen oder anhalten" title="Tagesverlauf abspielen oder anhalten">${PLAY_SVG}</button><b id="duelH">–</b><input type="range" id="duelScrub" min="0" max="${hours.length - 1}" step="1" value="0" aria-label="Stunde im Vergleich"></div>
    <svg class="duel-chart" viewBox="0 0 320 78" aria-hidden="true">
      ${[55, 70, 85].map(v => `<line class="duel-grid" x1="14" x2="304" y1="${duelY(v)}" y2="${duelY(v)}"/><text class="duel-gl" x="319" y="${duelY(v) + 3.5}" text-anchor="end">${v}</text>`).join('')}
      ${sites.map((x, k) => `<path class="duel-line" d="${path(x)}" style="stroke:${CMP_COL[k]}" pathLength="1"/>`).join('')}
      <g class="duel-ph"><line x1="0" x2="0" y1="3" y2="65"/></g>
      ${sites.map((x, k) => `<circle class="duel-dot" r="4.6" style="fill:${CMP_COL[k]}"/>`).join('')}
      ${hours.filter(i => (p.h0 + i) % 3 === 0).map(i => `<text class="duel-hl" x="${duelX(i, hours).toFixed(1)}" y="76" text-anchor="middle">${p.h0 + i}</text>`).join('')}
    </svg>
    <div class="duel-cols n${sites.length}">${sites.map((x, k) => `<div class="duel-col" data-k="${k}" style="--c:${CMP_COL[k]}">
      <button type="button" class="duel-name" data-act="site" data-id="${esc(x.id)}">${esc(x.name)}</button>
      <div class="duel-top"><div class="duel-ring"><svg viewBox="0 0 80 80" aria-hidden="true"><circle class="ring-bg" cx="40" cy="40" r="34"/><circle class="duel-fg" cx="40" cy="40" r="34" pathLength="100"/></svg><b>–</b></div><span class="duel-lead" aria-hidden="true">vorne</span></div>
      <div class="duel-dec">–</div>
      <div class="duel-f"><small>Wind</small><b><span data-f="speed">–</span><i class="duel-arr" hidden>${arrow(0)}</i><span data-f="dir"></span></b></div>
      <div class="duel-f"><small>Böen</small><b data-f="gust">–</b></div>
      <div class="duel-f"><small>Basis</small><b data-f="base">–</b></div>
      <div class="duel-f"><small>Thermik bis</small><b data-f="top">–</b></div>
    </div>`).join('')}</div>
    <p class="duel-say" id="duelSay" aria-live="polite"></p>
  </section>`;
}
/** Stunde j (Position in CMP.hours) zeigen: alles gleitet vom alten zum neuen Wert. */
function duelShow(j) {
  const el = $('#duel'), hours = CMP.hours;
  if (!el || !S.plan || !hours.length) return;
  CMP.j = j = Math.min(hours.length - 1, Math.max(0, Math.round(j)));
  const i = hours[j], h = S.plan.h0 + i, sites = CMP.ids.map(siteById);
  if (sites.some(x => !x)) return;
  const vals = sites.map(x => x.days[S.day]?.scores?.[i]), have = vals.filter(num), best = have.length ? Math.max(...have) : null;
  const lead = best != null && vals.filter(v => v === best).length === 1 ? vals.indexOf(best) : -1;
  el.querySelectorAll('.duel-col').forEach((c, k) => {
    const v = vals[k], cl = cls(v), hr = CMP.det[sites[k].id]?.days?.[S.day]?.hours?.find(q => q.h === h) || null;
    const ring = c.querySelector('.duel-ring'), b = ring.querySelector('b'), old = b.textContent === '–' ? null : Number(b.dataset.v);
    ring.className = 'duel-ring r-' + cl; ring.style.setProperty('--p', num(v) ? Math.min(100, Math.max(0, v)) : 0);
    b.textContent = num(v) ? v : '–'; b.dataset.v = num(v) ? v : '';
    if (num(v) && num(old)) countUp(b, old, v, 420);
    const dec = c.querySelector('.duel-dec'); dec.textContent = cl === 'none' ? 'keine Bewertung' : DECISION[cl]; dec.className = 'duel-dec d-' + cl;
    c.classList.toggle('lead', k === lead);
    const set = (f, t) => { const e = c.querySelector(`[data-f="${f}"]`); if (e && e.textContent !== t) e.textContent = t; };
    set('speed', hr && num(hr.speed) ? hr.speed + ' km/h' : hr ? '–' : '…');
    set('dir', hr && num(hr.dir) ? dirLabel(hr.dir) : '');
    const ar = c.querySelector('.duel-arr');
    ar.hidden = !(hr && num(hr.dir));
    if (hr && num(hr.dir)) { const to = hr.dir, cur = c._rot ?? to; c._rot = cur + ((to - cur) % 360 + 540) % 360 - 180; ar.firstElementChild.style.transform = `rotate(${Math.round(c._rot)}deg)`; }
    set('gust', hr && num(hr.gust) ? hr.gust + ' km/h' : hr ? '–' : '…');
    set('base', hr ? basisTxt(hr.cloudBase, hr.cloud) : '…');
    set('top', hr && num(hr.thermalTop) ? hr.thermalTop + ' m' : hr ? '–' : '…');
  });
  const x = duelX(i, hours);
  el.querySelector('.duel-ph').style.transform = `translateX(${x.toFixed(1)}px)`;
  el.querySelectorAll('.duel-dot').forEach((d, k) => { d.style.opacity = num(vals[k]) ? 1 : 0; if (num(vals[k])) d.style.transform = `translate(${x.toFixed(1)}px, ${duelY(vals[k]).toFixed(1)}px)`; });
  $('#duelH').textContent = h + ' Uhr';
  const sc = $('#duelScrub'); if (Number(sc.value) !== j) sc.value = j;
  sc.setAttribute('aria-valuetext', h + ' Uhr');
  $$('#siteDlg table.cmp tbody tr[data-i]').forEach(r => r.classList.toggle('cur', Number(r.dataset.i) === i));
  const names = sites.map(x => x.name), second = have.slice().sort((a, b) => b - a)[1];
  $('#duelSay').innerHTML = best == null ? `Um ${h} Uhr gibt es für keinen der Plätze eine Bewertung.`
    : best < 55 ? `Um ${h} Uhr überzeugt keiner der Plätze: höchstens ${best}.`
    : lead < 0 ? `Um ${h} Uhr liegen ${vals.map((v, k) => (v === best ? names[k] : null)).filter(Boolean).map(esc).join(' und ')} gleichauf: ${best}.`
    : `Um ${h} Uhr liegt <b>${esc(names[lead])}</b> vorne: ${best}${num(second) ? ` gegen ${second}` : ''}.`;
}
function duelPlay(on, auto = false) {
  clearInterval(CMP.timer); CMP.timer = 0; CMP.playing = on;
  if (!auto) CMP.settle = null;
  $('#duelPlay')?.setAttribute('aria-pressed', String(on));
  $('#duelSay')?.setAttribute('aria-live', on ? 'off' : 'polite');   // beim Abspielen nicht jede Stunde vorlesen
  if (!on || !$('#duel')) { CMP.playing = false; return; }
  if (CMP.j >= CMP.hours.length - 1) duelShow(0);
  CMP.timer = setInterval(() => {
    if (!$('#duel') || !isOpen($('#siteDlg'))) return duelPlay(false);
    if (CMP.j < CMP.hours.length - 1) return duelShow(CMP.j + 1);
    const back = CMP.settle;
    duelPlay(false);
    if (back != null) duelShow(back);            // nach dem ersten Durchlauf zurück zur besten Stunde
  }, 820);
}
/** Nach dem Zeichnen des Vergleichs: Startstunde wählen, Einzelheiten nachladen, beim ersten Mal einmal durch den Tag laufen. */
function duelInit() {
  duelPlay(false);
  if (!$('#duel')) return;
  const p = S.plan, ids = CMP.ids, sites = ids.map(siteById), hours = CMP.hours, key = ids.join() + '|' + S.day + '|' + p.fetchedAt;
  const nowI = nowHourToday() != null ? hours.indexOf(nowHourToday() - p.h0) : -1;
  const win = sites.reduce((w, x) => (x.days[S.day]?.best && (!w || x.days[S.day].best.score > w.days[S.day].best.score) ? x : w), null);
  const peakI = win ? hours.indexOf(win.days[S.day].best.peak - p.h0) : -1;
  const start = nowI >= 0 ? nowI : peakI >= 0 ? peakI : 0;
  duelShow(start);
  Promise.all(ids.map(id => loadDetail(id, { quiet: true }).then(d => { CMP.det[id] = d; }).catch(() => {}))).then(() => { if ($('#duel') && CMP.key === key) duelShow(CMP.j); });
  if (key !== CMP.key && !noMotion()) setTimeout(() => { if ($('#duel') && CMP.key === key && !CMP.playing && CMP.j === start) { duelShow(0); duelPlay(true, true); CMP.settle = start; } }, 700);
  CMP.key = key;
}
function compareHtml() {
  const p = S.plan, ids = cmpIds(), sites = ids.map(siteById);
  const opts = sel => p.areas.map(a => `<optgroup label="${esc(a.name)}">${a.sites.map(siteById).filter(x => x && !x.blocked).map(x => `<option value="${esc(x.id)}" ${x.id === sel ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</optgroup>`).join('');
  const hours = [];
  for (let i = 0; i < 16; i++) if (sites.some(x => num(x.days[S.day]?.scores?.[i]))) hours.push(i);
  CMP.ids = ids; CMP.hours = hours;
  const nowH = nowHourToday();
  const bestOf = x => x.days[S.day]?.best;
  const winner = sites.reduce((w, x) => (bestOf(x) && (!w || bestOf(x).score > bestOf(w).score) ? x : w), null);
  return `<div class="dlg-in"><div class="dlg-h"><div><h2 id="siteDlgT">Vergleichen</h2></div><button class="x-btn" type="button" data-act="closesite" aria-label="Schliessen">×</button></div>
    <div class="seg seg-sm cmp-days" role="group" aria-label="Tag">${p.dates.map((_, d) => `<button type="button" data-act="cmpday" data-d="${d}" aria-pressed="${d === S.day}">${esc(dayName(d))}</button>`).join('')}</div>
    <div class="cmp-sel">${[0, 1, 2].map(i => `<label><span class="fine">Platz ${i + 1}</span><select data-cmp="${i}">${i === 2 ? `<option value="">– keiner –</option>` : ''}${opts(ids[i])}</select></label>`).join('')}</div>
    ${winner ? `<div class="wk-top t-${cls(bestOf(winner).score)}"><b>${esc(winner.name)}</b> ist ${esc(dayName(S.day).toLowerCase() === 'heute' ? 'heute' : 'an diesem Tag')} am besten: ${bestOf(winner).score}, ${winText(bestOf(winner))}.</div>` : ''}
    ${duelHtml(sites, hours)}
    <div class="wk-wrap"><table class="cmp"><thead><tr><th>Uhr</th>${sites.map(x => `<th scope="col"><button type="button" class="linkish" data-act="site" data-id="${esc(x.id)}">${esc(x.name)}</button><small>${x.alt} m</small></th>`).join('')}</tr></thead>
      <tbody><tr class="cmp-best"><th scope="row">Fenster</th>${sites.map(x => `<td>${bestOf(x) ? winText(bestOf(x)).replace(' Uhr', '') : '–'}</td>`).join('')}</tr>
      ${hours.map(i => { const h = p.h0 + i; return `<tr class="${h === nowH ? 'now' : ''}" data-i="${i}"><th scope="row">${h === nowH ? 'jetzt' : h}</th>${sites.map(x => { const v = x.days[S.day]?.scores?.[i]; return `<td><span class="mini-pill s-${cls(v)}">${num(v) ? v : '–'}</span></td>`; }).join('')}</tr>`; }).join('')}</tbody></table></div>
    <p class="fine">Name antippen für Details und Gründe. Der Tagesverlauf oben läuft Stunde für Stunde durch, die Tabelle zeigt alle Stunden auf einen Blick.</p></div>`;
}
function openCompare() { S.panel = 'compare'; dlg('#siteDlg', compareHtml()); duelInit(); }
function openWeek() { S.panel = 'week'; dlg('#siteDlg', weekHtml()); }

/* ---- Lage */
function regionSummary(d) {
  const hours = S.plan.region.days[d]?.hours || [];
  const day = hours.filter(h => h.h >= 8 && h.h <= 18);
  const parts = [];
  for (const [k, name] of [['front', 'Kaltfront'], ['storm', 'Gewitterrisiko'], ['foehn', 'Föhn'], ['bise', 'Bise']]) {
    const hit = day.find(h => h[k] === 'danger') || day.find(h => h[k] === 'warn' && !h.biseWeak) || day.find(h => h[k] === 'warn');
    if (hit) parts.push(k === 'bise' ? `Bise ab ${hit.h} Uhr (${hit.bise === 'danger' ? 'stark: Lee-Hänge am Thuner- und Brienzersee meiden' : hit.biseWeak ? 'schwach, im Oberland noch nicht gemessen' : 'Vorsicht'})` : `${name} ab ${hit.h} Uhr (${hit[k] === 'danger' ? 'K.-o.' : 'Vorsicht'})`);
  }
  const up = day.filter(h => h.up800 && h.up800[0] >= 40);
  if (up.length) parts.push(`Höhenwind bis ${Math.max(...up.map(h => h.up800[0]))} km/h auf 2000 m`);
  if (!parts.length) return 'Keine K.-o.-Faktoren in der Region. Kaltfront, Gewitter, Föhn und Bise sind unauffällig.';
  return parts.join('. ') + '.';
}
const LVL_SYM = { ok: '✓', warn: '!', danger: '✕' };
const LVL_TXT = { ok: 'unauffällig', warn: 'Vorsicht', danger: 'K.-o.' };
/** «Lage» als Tageskurve: Regionsurteil über den Tag (Farbe nach Score), die Sonne läuft mit, mit dem Finger durch
    die Stunden ziehen. Basis und Thermik darunter gehören zur gewählten Stunde. Die genaue Tabelle bleibt unter «Für Profis». */
const LC = { h: null, day: null, x: null, raf: 0 };
const LC_W = 320, LC_H = 120, LC_T = 18, LC_B = 104;
function lcHours(hours) { return hours.filter(h => h.h >= 7 && h.h <= 20 && num(h.v)); }
function lcHtml(hours, nowH) {
  const hs = lcHours(hours);
  if (hs.length < 3) return '';
  const n = hs.length, x = i => 14 + i * (LC_W - 28) / (n - 1), y = v => LC_B - v / 100 * (LC_B - LC_T - 14);
  const pts = hs.map((h, i) => [x(i), y(h.v)]);
  let d = `M${pts[0][0].toFixed(1)} ${pts[0][1].toFixed(1)}`;
  for (let i = 1; i < n; i++) {
    const p0 = pts[Math.max(0, i - 2)], p1 = pts[i - 1], p2 = pts[i], p3 = pts[Math.min(n - 1, i + 1)];
    d += `C${(p1[0] + (p2[0] - p0[0]) / 6).toFixed(1)} ${(p1[1] + (p2[1] - p0[1]) / 6).toFixed(1)} ${(p2[0] - (p3[0] - p1[0]) / 6).toFixed(1)} ${(p2[1] - (p3[1] - p1[1]) / 6).toFixed(1)} ${p2[0].toFixed(1)} ${p2[1].toFixed(1)}`;
  }
  const stops = hs.map((h, i) => `<stop offset="${(i / (n - 1)).toFixed(3)}" style="stop-color:var(--${cls(h.v) === 'none' ? 'line' : cls(h.v)})"/>`).join('');
  const best = hs.reduce((b, h) => (h.v > b.v ? h : b), hs[0]);
  if (LC.day !== S.day || !hs.some(h => h.h === LC.h)) { LC.day = S.day; LC.h = nowH != null && hs.some(h => h.h === nowH) ? nowH : best.h; LC.x = null; }
  const ticks = hs.filter(h => h.h % 3 === 1).map(h => `<text x="${x(hs.indexOf(h)).toFixed(1)}" y="${LC_H - 2}">${h.h === nowH ? 'jetzt' : h.h}</text>`).join('');
  return `<div class="panel lc" data-noswipe>
    <svg class="lc-svg" viewBox="0 0 ${LC_W} ${LC_H}" role="slider" tabindex="0" aria-label="Stunde wählen" aria-valuemin="${hs[0].h}" aria-valuemax="${hs[n - 1].h}" aria-valuenow="${LC.h}">
      <defs><linearGradient id="lcG" x1="0" x2="1" y1="0" y2="0">${stops}</linearGradient>
      <linearGradient id="lcF" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".9"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient>
      <mask id="lcM"><rect width="${LC_W}" height="${LC_H}" fill="url(#lcF)"/></mask></defs>
      <path class="lc-sky" d="M14 ${LC_T + 4}Q${LC_W / 2} ${LC_T - 20} ${LC_W - 14} ${LC_T + 4}"/>
      <path class="lc-a" d="${d}L${pts[n - 1][0].toFixed(1)} ${LC_B}L${pts[0][0].toFixed(1)} ${LC_B}Z" fill="url(#lcG)" mask="url(#lcM)"/>
      <path class="lc-l" d="${d}" stroke="url(#lcG)" pathLength="1"/>
      <line class="lc-base" x1="14" x2="${LC_W - 14}" y1="${LC_B}" y2="${LC_B}"/>
      <line class="lc-cur" y1="${LC_T}" y2="${LC_B}"/>
      <circle class="lc-sun" r="7"/>
      <circle class="lc-dot" r="5.5"/>
      <g class="lc-x">${ticks}</g>
    </svg>
    <div class="lc-read"><div><small>Uhr</small><b class="lc-rh"></b></div><div><small>Urteil</small><b class="lc-rv"></b></div><div><small>Basis</small><b class="lc-rb"></b></div><div><small>Thermik</small><b class="lc-rt"></b></div></div>
    <p class="fine lc-hint">Zum Ablesen mit dem Finger durch die Stunden ziehen.</p>
  </div>`;
}
function lcBind() {
  const box = $('#lageBox .lc'), svg = box?.querySelector('.lc-svg');
  cancelAnimationFrame(LC.raf);
  if (!svg) return;
  const hs = lcHours(S.plan.region.days[S.day]?.hours || []), n = hs.length;
  const xOf = i => 14 + i * (LC_W - 28) / (n - 1), yOf = v => LC_B - v / 100 * (LC_B - LC_T - 14);
  const idx = h => Math.max(0, hs.findIndex(x => x.h === h));
  const q = s => box.querySelector(s), [cur, sun, dot] = ['.lc-cur', '.lc-sun', '.lc-dot'].map(q);
  const vAt = f => { const lo = Math.floor(f), hi = Math.min(n - 1, lo + 1), t = f - lo; return hs[lo].v + (hs[hi].v - hs[lo].v) * t; };
  let shownH = null;
  const draw = f => {
    const x = xOf(f), v = vAt(f), u = f / (n - 1);
    cur.setAttribute('x1', x); cur.setAttribute('x2', x);
    dot.setAttribute('cx', x); dot.setAttribute('cy', yOf(v)); dot.dataset.s = cls(Math.round(v));
    sun.setAttribute('cx', x); sun.setAttribute('cy', LC_T + 4 - 4 * u * (1 - u) * 12);
    const h = hs[Math.round(f)];
    if (h.h === shownH) return;
    shownH = h.h; LC.h = h.h; svg.setAttribute('aria-valuenow', h.h);
    q('.lc-rh').textContent = h.h + ' Uhr';
    const rv = q('.lc-rv'); rv.textContent = h.v; rv.dataset.s = cls(h.v);
    q('.lc-rb').textContent = basisTxt(h.cb);
    q('.lc-rt').textContent = num(h.top) ? (h.top / 1000).toFixed(1) + ' km' : (h.therm >= 60 ? 'gut' : h.therm >= 30 ? 'mittel' : h.therm > 8 ? 'schwach' : 'kaum');
  };
  let target = idx(LC.h), f = box.closest('.view.live') && !noMotion() ? 0 : LC.x ?? target;
  const step = () => {
    f += (target - f) * 0.16;
    if (Math.abs(target - f) < 0.002) f = target;
    LC.x = f; draw(f);
    if (f !== target) LC.raf = requestAnimationFrame(step);
  };
  const go = t => { target = Math.max(0, Math.min(n - 1, t)); cancelAnimationFrame(LC.raf); if (noMotion()) { f = target; LC.x = f; draw(f); } else LC.raf = requestAnimationFrame(step); };
  draw(f); if (f !== target) setTimeout(() => go(target), 350);
  const fromEv = e => { const r = svg.getBoundingClientRect(); return ((e.clientX - r.left) / r.width * LC_W - 14) / ((LC_W - 28) / (n - 1)); };
  let drag = null;
  svg.addEventListener('pointerdown', e => { if (e.pointerType === 'mouse') e.preventDefault(); drag = { id: e.pointerId, x0: e.clientX, y0: e.clientY, on: e.pointerType === 'mouse' }; if (drag.on) { svg.setPointerCapture(e.pointerId); go(fromEv(e)); } });
  svg.addEventListener('pointermove', e => {
    if (!drag || drag.id !== e.pointerId) return;
    if (!drag.on) {   // Touch: erst seitlich ziehen übernimmt, senkrecht bleibt Scrollen
      const dx = Math.abs(e.clientX - drag.x0), dy = Math.abs(e.clientY - drag.y0);
      if (dy > 10 && dy > dx) { drag = null; return; }
      if (dx > 6) { drag.on = true; svg.setPointerCapture(e.pointerId); }
    }
    if (drag.on) go(fromEv(e));
  });
  const end = e => { if (drag && !drag.on && e.type === 'pointerup') go(Math.round(fromEv(e))); else if (drag?.on) go(Math.round(fromEv(e))); drag = null; };
  svg.addEventListener('pointerup', end); svg.addEventListener('pointercancel', () => { drag = null; go(Math.round(f)); });
  svg.addEventListener('keydown', e => { if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') { e.preventDefault(); go(Math.round(target) + (e.key === 'ArrowRight' ? 1 : -1)); } });
}

/** Lage der Region (früher eigener Reiter): aufklappbar im Entscheid, gezeichnet erst beim Aufklappen. */
function renderLage() {
  const el = $('#lageBox');
  if (!el || !S.plan || !el.closest('details')?.open) return;
  const p = S.plan, day = p.region.days[S.day];
  // Breiter Bildschirm: jede Stunde. Tablet: alle 2 Stunden. Handy: alle 3 Stunden, damit die Tabelle ohne Wischen passt.
  const phone = !matchMedia('(min-width: 560px)').matches;
  const step = matchMedia('(min-width: 900px)').matches ? 1 : phone ? 3 : 2;
  const hrs = (day?.hours || []).filter(h => h.h >= 7 && h.h <= 20 && (h.h - 7) % step === 0);
  const nowH = nowHourToday();
  const lc = (lvl, tip) => `<div class="bc ${lvl}" title="${esc(tip || LVL_TXT[lvl])}" aria-label="${LVL_TXT[lvl]}${tip ? ': ' + esc(tip) : ''}">${LVL_SYM[lvl]}</div>`;
  const wc = (w, lim) => (w ? `<div class="bc ${w[0] >= lim ? 'warn' : 'ok'}" aria-label="${w[0]} km/h aus ${dirLabel(w[1])}">${w[0]}<span style="margin-left:2px">${arrow(w[1])}</span></div>` : '<div class="bc mut">–</div>');
  // [Name, Zelle, auffällig?(Stunde), immer zeigen]: in der Übersicht nur, was heute zählt; alles unter «Für Profis»
  const rows = [
    ['Urteil', h => `<div class="bc v s-${cls(h.v)}" aria-label="Regionsurteil ${h.v}">${h.v}</div>`, null, true],
    ['Kaltfront', h => lc(h.front, h.frontWhy?.[0]), h => h.front !== 'ok'],
    ['Gewitter', h => lc(h.storm, `CAPE ${h.cape} J/kg, Regen ${h.pop} %`), h => h.storm !== 'ok'],
    ['Föhn', h => lc(h.foehn), h => h.foehn !== 'ok'],
    ['Bise', h => lc(h.bise || 'ok', h.biseWhy?.[0]), h => h.bise && h.bise !== 'ok'],
    [phone ? 'Föhn hPa' : 'Föhndruck hPa', h => (num(h.dp) ? `<div class="bc ${h.dp >= 8 ? 'danger' : h.dp >= 4 ? 'warn' : 'mut'}" aria-label="Druck Lugano minus Zürich ${h.dp} hPa">${h.dp > 0 ? '+' : ''}${h.dp.toFixed(1)}</div>` : '<div class="bc mut">–</div>'), h => h.dp >= 4],
    [phone ? 'Bise hPa' : 'Bisedruck hPa', h => (num(h.bdp) ? `<div class="bc ${h.bdp >= 4 ? 'danger' : h.bdp >= 2 ? 'warn' : 'mut'}" aria-label="Druck Zürich minus Genf ${h.bdp} hPa">${h.bdp > 0 ? '+' : ''}${h.bdp.toFixed(1)}</div>` : '<div class="bc mut">–</div>'), h => h.bdp >= 2],
    [phone ? 'Wind 2000' : 'Wind 2000 m', h => wc(h.up800, 40), h => h.up800?.[0] >= 40],
    [phone ? 'Wind 3000' : 'Wind 3000 m', h => wc(h.up700, 60), h => h.up700?.[0] >= 60],
    [phone ? 'Basis m' : 'Basis in m', h => (num(h.cb) ? `<div class="bc mut" aria-label="Basis ${basisTxt(h.cb)}">${basisTxt(h.cb, null, true)}</div>` : '<div class="bc mut">–</div>'), null, true],
    [phone ? 'Thermik km' : 'Thermik bis km', h => (num(h.top) ? `<div class="bc mut" aria-label="Thermik bis ${h.top} m${h.inv ? ', Inversion ab ' + h.inv + ' m' : ''}">${(h.top / 1000).toFixed(1)}</div>` : '<div class="bc mut">–</div>'), null, true],
    ['Thermik', h => `<div class="bc mut" aria-label="Thermikindex ${h.therm}">${h.therm >= 60 ? '●●●' : h.therm >= 30 ? '●●○' : h.therm > 8 ? '●○○' : '○○○'}</div>`, null, true]
  ];
  const short = rows.filter(([, , flag, always]) => always || hrs.some(flag));
  const quiet = [...new Set(rows.filter(r => !short.includes(r) && !/hPa$/.test(r[0])).map(r => r[0].replace(/^Wind (\d+).*/, 'Höhenwind $1 m')))];
  const table = list => `<div class="gridwrap" tabindex="0" role="region" aria-label="Briefing-Raster, seitlich scrollbar"><table class="brief">
      <thead><tr><th class="rl" scope="col">Uhr</th>${hrs.map(h => `<th scope="col">${h.h === nowH ? 'jetzt' : h.h}</th>`).join('')}</tr></thead>
      <tbody>${list.map(([name, f]) => `<tr><th class="rl" scope="row">${name}</th>${hrs.map(h => `<td>${f(h)}</td>`).join('')}</tr>`).join('')}</tbody>
    </table></div>`;
  const whyAll = [];
  for (const h of day?.hours || []) for (const w of h.frontWhy || []) if (!whyAll.includes(w)) whyAll.push(w);
  const nowS = p.region.now;
  el.innerHTML = `
    <div class="headline ${p.days[S.day].regionStatus === 'danger' ? 'danger' : p.days[S.day].regionStatus === 'warn' ? 'warn' : 'ok'}">
      <p>${esc(regionSummary(S.day))}</p>
      ${gwHtml(gwOf(S.day))}
    </div>
    ${(setTimeout(gwKick, 0), '')}<div class="sec-row lage-film"><span class="fine">Sonne, Wolken, Wind und Thermik im Gelände, Stunde für Stunde.</span><button type="button" class="btn sec brief-btn" data-act="region3d">${PLAY_SVG} Tagesfilm in 3D</button></div>
    ${lcHtml(day?.hours || [], nowH)}
    ${short.length > 4 ? table(short.filter(r => !r[3])) : ''}
    ${quiet.length ? `<p class="fine lage-quiet">Unauffällig: ${esc(quiet.join(', '))}.</p>` : ''}
    <div class="folds lage-folds">
    ${fold('lagepro', 'Für Profis', 'alle Werte Stunde für Stunde', `    ${table(rows)}
    <div class="legend"><span><i style="background:var(--wait)"></i>Vorsicht</span><span><i style="background:var(--no)"></i>K.-o. (Kaltfront, Gewitter, Föhn; starke Bise an Lee-Hängen)</span><span>Höhenwind färbt nur leicht: er verschlechtert, verbietet aber nichts.</span></div>
    <p class="fine" style="margin:4px 0 0">Föhndruck = Luftdruck Lugano minus Zürich (Prognose): ab +4 hPa Föhn möglich, ab +8 hPa Föhn. Bisedruck = Zürich minus Genf: ab +2 hPa Bise, ab +4 hPa starke Bise.</p>`, { open: !!store.get('lageOpen') })}
    ${whyAll.length ? fold('lagefront', 'Warum die Frontwarnung?', `${whyAll.length} ${whyAll.length === 1 ? 'Signal' : 'Signale'} aus Druck, Wind, Temperatur, Schauer`, `<ul class="why-list">${whyAll.map(w => `<li>${esc(w)}</li>`).join('')}</ul><p class="fine" style="margin:0">Eine Warnung braucht mindestens zwei Signale (Druck, Windsprung, Temperatursturz, Schauer).</p>`) : ''}
    </div>
    ${isToday() && nowS ? `<div class="panel" style="margin-top:12px"><h3>Jetzt gemessen</h3><div class="kv">
      <div><b>${nowS.foehnScore}</b><span>Föhn-Signal${nowS.foehn !== 'ok' ? ' (' + LVL_TXT[nowS.foehn] + ')' : ''}</span></div>
      <div><b>${nowS.bise}</b><span>Bise im Vorland</span></div>
      ${num(nowS.dpFoehn) ? `<div class="${nowS.dpFoehn >= 8 ? 'kv-bad' : nowS.dpFoehn >= 4 ? 'kv-warn' : ''}"><b>${nowS.dpFoehn > 0 ? '+' : ''}${nowS.dpFoehn.toFixed(1)} hPa</b><span>Föhndruck Lugano–Kloten</span></div>` : ''}
      ${num(nowS.dpBise) ? `<div class="${nowS.dpBise >= 4 ? 'kv-bad' : nowS.dpBise >= 2 ? 'kv-warn' : ''}"><b>${nowS.dpBise > 0 ? '+' : ''}${nowS.dpBise.toFixed(1)} hPa</b><span>Bisedruck Kloten–Genf</span></div>` : ''}
      <div><b>${nowS.talwind}</b><span>Talwind Richtung Alpen</span></div></div>
      ${nowS.reasons?.length ? `<ul class="why">${nowS.reasons.map(r => `<li>${esc(r)}</li>`).join('')}</ul>` : ''}
      ${fogHtml(nowS.fog)}
      <p class="fine">Messwerte zählen nur für die nächsten Stunden. Für spätere Stunden und andere Tage gilt allein die Modellprognose.</p></div>` : ''}`;
  lcBind();
}

/** Nebelmeer, gemessen an den Stationen: Schicht, wer drin und wer darüber ist, bis wann es laut Prognose hält. */
function fogHtml(f) {
  if (!f || f.none) return '';
  const st = [f.inn?.length ? `${f.inn.map(x => `${x.name} (${x.alt} m)`).join(', ')} im Nebel` : '', f.under?.length ? `${f.under.map(x => `${x.name} (${x.alt} m)`).join(', ')} grau darunter` : '', f.above?.length ? `${f.above.map(x => `${x.name} (${x.alt} m)`).join(', ')} in der Sonne` : ''].filter(Boolean).join('; ');
  const when = f.allDay ? 'Laut Prognose hält er den ganzen Tag.' : f.lift != null ? `Laut Prognose löst er sich gegen ${f.lift} Uhr auf (mit einer Stunde Reserve).` : 'Die Prognose sieht diesen Nebel nicht: wann er sich auflöst, ist unsicher. AFC rechnet 3 Stunden sicher mit ihm, danach mit Vorsicht.';
  return `<div class="fogbox"><h3>${f.ground ? 'Nebel' : 'Hochnebel'} gemessen</h3>
    <div class="fog-fig" aria-hidden="true"><span class="fog-sky"></span><span class="fog-layer" style="--b:${Math.max(0, Math.min(1, (f.base - 400) / 2400))};--t:${Math.max(0, Math.min(1, (f.top - 400) / 2400))}"></span></div>
    <p><b>${f.ground ? 'Vom Boden' : `Von ca. ${f.base} m`} bis ca. ${f.top} m.</b> ${esc(when)}</p>
    <p class="fine">${esc(st)}. Stand ${timeOf(f.at)} Uhr. Startplätze und Landeplätze in der Schicht sind bis dann K.-o., und niemand fliegt durch die Decke hinunter.</p></div>`;
}

/* ---- Flugtag */
const CHECKS = [
  'Luftraum und Einschränkungen geprüft (Skybriefing, Karte)',
  'Hindernisse und Seilbahnen auf der Karte kontrolliert',
  'Landeplatz und Ausweichlandeplatz festgelegt',
  'Wind am Start vor Ort bestätigt (Windsack, Wolken, Bäume)',
  'Ausrüstung, Rettung und Funk kontrolliert',
  'Jemand weiss, wo ich fliege und wann ich zurück bin'
];
/** Messwerte als Karten: nahe deinen Favoriten (sonst bei dir, sonst die hohen Stationen) zuerst, starker Wind farbig. */
const WIND_LIM = { careful: [22, 30], normal: [25, 35], expert: [30, 40] };
/** Lebender Windpfeil: zeigt die gemessene Richtung, pendelt sanft (stärker bei mehr Wind) und zuckt kurz bei Böen
    (je grösser der Unterschied Wind/Böen, desto öfter und stärker). Die Stellung hängt an der Uhrzeit, damit beim Neuzeichnen nichts springt. */
function windArrow(dir, w, g) {
  const v = w ?? 0, spread = Math.max(0, (g ?? v) - v), now = Date.now() / 1000;
  if (v < 3 && spread < 4) return `<span class="wa">${arrow(dir)}</span>`;
  const amp = Math.min(9, 2 + v * 0.18 + spread * 0.25).toFixed(1), sd = Math.max(1.4, 3.4 - v * 0.05).toFixed(2);
  const kick = Math.min(26, 6 + spread * 1.1).toFixed(0), kd = Math.max(3.5, 11 - spread * 0.4).toFixed(1);
  return `<span class="wa live" style="--amp:${amp}deg;--sd:${sd}s;--del:${(-(now % (2 * sd))).toFixed(2)}s;--kick:${kick}deg;--kd:${kd}s;--kdel:${(-((now + dir) % kd)).toFixed(2)}s"><span class="wa-k">${arrow(dir)}</span></span>`;
}

/** SLF-Bergstationen messen nur alle 30 Minuten: ihr Wert gilt länger als aktuell. */
const stOld = st => ageMin(st.time, st.age) > (st.maxAge ?? 40);
const SLF_LINK = '<a href="https://www.slf.ch/" target="_blank" rel="noopener">WSL-Institut SLF</a> (<a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener">CC BY 4.0</a>)';
function stationCards(list) {
  if (!list.length) return '<div class="empty">Keine aktuellen Messwerte. Wetterstationen liefern derzeit keine Daten.</div>';
  const favs = [...S.fav].map(siteById).filter(Boolean);
  const ref = favs.length ? favs : S.pos ? [{ lat: S.pos[0], lon: S.pos[1], name: 'dir' }] : null;
  const near = x => {
    if (!ref || !num(x.lat)) return null;
    let best = null;
    for (const r of ref) { const d = haversineKm(x.lat, x.lon, r.lat, r.lon); if (!best || d < best.d) best = { d, r }; }
    return best;
  };
  const rows = list.map(x => ({ x, n: near(x) }));
  rows.sort((a, b) => (a.n && b.n ? a.n.d - b.n.d : (b.x.alt ?? 0) - (a.x.alt ?? 0)));
  const [warn, bad] = WIND_LIM[S.level] || WIND_LIM.normal;
  const how = favs.length ? 'Nächste zu deinen Favoriten zuerst' : S.pos ? 'Nächste zu dir zuerst' : 'Hohe Stationen zuerst';
  const card = ({ x, n }) => {
      const g = num(x.gust) ? Math.round(x.gust) : null, w = num(x.wind) ? Math.round(x.wind) : null, top = Math.max(g ?? 0, w ?? 0);
      const age = ageMin(x.time, x.age), lvl = top >= bad ? 'bad' : top >= warn ? 'warn' : 'ok', old = stOld(x);
      return `<div class="stc stc-${lvl}${old ? ' old' : ''}"><div class="stc-h"><b>${esc(x.name)}</b><span>${x.alt ?? '–'} m${n && n.r.name !== 'dir' ? ` · ${Math.round(n.d)} km zu ${esc(n.r.name.split(' ')[0])}` : n ? ` · ${Math.round(n.d)} km` : ''}</span></div>
        <div class="stc-v"><span class="stc-w"><b>${w ?? '–'}</b><small>Wind</small></span><span class="stc-w"><b>${g ?? '–'}</b><small>Böen</small></span><span class="stc-d">${num(x.dir) ? windArrow(x.dir, w, g) + ' ' + dirLabel(x.dir) : '–'}</span></div>
        <div class="stc-f">${num(x.temp) ? x.temp.toFixed(1) + '° · ' : ''}${old ? '<b>' + ageTxt(age) + '</b>' : ageTxt(age)}${x.src ? ' · SLF' : ''}</div></div>`;
  };
  const first = rows.slice(0, 6), rest = rows.slice(6);
  return `<p class="fine" style="margin:0 0 8px">${how}. Farbig ab Böen ${warn} km/h, rot ab ${bad} km/h.</p>
    <div class="stc-grid">${first.map(card).join('')}</div>
    ${rest.length ? `<details class="stc-more"><summary>Alle ${rows.length} Stationen zeigen</summary><div class="stc-grid">${rest.map(card).join('')}</div></details>` : ''}
    <p class="fine">Wind in km/h, 10-Minuten-Mittel der MeteoSchweiz (SwissMetNet).${list.some(x => x.src) ? ` Mit «SLF»: 30-Minuten-Mittel vom ${SLF_LINK}, nur zur Anzeige, zählt nicht zum Score.` : ''}</p>`;
}
