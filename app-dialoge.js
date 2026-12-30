/* AFC – App, Teil «dialoge» (aus app.js aufgeteilt am 22.12.2026; Ladereihenfolge in index.html). */
'use strict';

/* ---------------------------------------------------------------- Dialoge */
function dlg(id, html) {
  const d = $(id);
  if (d._closing) { clearTimeout(d._closing); d._closing = 0; d.classList.remove('closing'); if (FLOW.back) { FLOW.back.cancel(); FLOW.back = null; } }   // wird gleich wieder gebraucht: Schliessen abbrechen
  d.innerHTML = html;
  // Auf dem Handy: «Schliessen» unten in Daumenreichweite (oben rechts ist mit einer Hand schwer erreichbar)
  if (id === '#siteDlg') d.querySelector('.dlg-in')?.insertAdjacentHTML('beforeend', '<div class="dlg-foot"><button class="btn sec" type="button" data-act="closesite">Schliessen</button></div>');
  if (!d.open) d.showModal();
  if (id === '#v3dDlg') speedWatch3d(d);
  skyWake();
  return d;
}
/** Dialog schliessen, mit kurzem Ausblenden. Solange er ausblendet, gilt er für isOpen() schon als zu. */
function closeDlg(d) {
  if (!d?.open || d._closing) return;
  if (noMotion()) { d.close(); return; }
  const back = d.id === 'siteDlg' ? flowBack(d) : 0;
  if (!back) d.classList.remove('flow');
  flowEnd();
  d.classList.add('closing');
  d._closing = setTimeout(() => { d._closing = 0; if (d.open) d.close(); d.classList.remove('closing', 'flow'); if (FLOW.back) { FLOW.back.cancel(); FLOW.back = null; } }, back || 170);
}
const isOpen = d => !!d?.open && !d._closing;
function ask({ title, text, ok = 'OK', danger = false, cancel = 'Abbrechen' }) {
  return new Promise(res => {
    const d = dlg('#msgDlg', `<div class="dlg-in"><h2 id="msgDlgT" style="font:700 24px var(--f-num)">${esc(title)}</h2><p>${esc(text)}</p><div class="btn-row">${cancel ? `<button class="btn sec" type="button" data-r="0">${esc(cancel)}</button>` : ''}<button class="btn ${danger ? 'danger' : ''}" type="button" data-r="1" autofocus>${esc(ok)}</button></div></div>`);
    const done = v => { d.removeEventListener('click', on); d.removeEventListener('close', onc); closeDlg(d); res(v); };
    const on = e => { const b = e.target.closest('[data-r]'); if (b) done(b.dataset.r === '1'); };
    const onc = () => { d.removeEventListener('click', on); res(false); };
    d.addEventListener('click', on); d.addEventListener('close', onc, { once: true });
  });
}
/* ---- Kurze Einführung beim ersten Öffnen (später unter Profil nochmals aufrufbar) */
const INTRO_VER = 3;
const INTRO_ART = {
  score: `<svg viewBox="0 0 240 120" aria-hidden="true"><g class="ia-ring"><circle cx="60" cy="60" r="38" class="ia-bg"/><circle cx="60" cy="60" r="38" pathLength="100" class="ia-fg"/></g><text x="60" y="71" class="ia-num">84</text>
    <g class="ia-pop" style="--d:.5s"><rect x="124" y="20" width="100" height="22" rx="6" class="ia-go"/><text x="174" y="36" class="ia-t">ab 80 gut</text></g>
    <g class="ia-pop" style="--d:.75s"><rect x="124" y="49" width="100" height="22" rx="6" class="ia-wait"/><text x="174" y="65" class="ia-t">55–79 Vorsicht</text></g>
    <g class="ia-pop" style="--d:1s"><rect x="124" y="78" width="100" height="22" rx="6" class="ia-no"/><text x="174" y="94" class="ia-t ia-tw">darunter Boden</text></g></svg>`,
  why: `<svg viewBox="0 0 240 120" aria-hidden="true">${[['ia-go', 'M-5 0l4 4 7-8', 150], ['ia-wait', 'M0-6v7M0 5v.5', 120], ['ia-no', 'M-5-5l10 10M5-5l-10 10', 136]].map(([c, d, w], i) => `<g class="ia-pop" style="--d:${0.15 + i * 0.3}s"><rect x="24" y="${12 + i * 34}" width="192" height="28" rx="8" class="ia-card"/><circle cx="42" cy="${26 + i * 34}" r="10" class="${c}"/><path d="${d}" transform="translate(42 ${26 + i * 34})" class="ia-ico"/><rect x="60" y="${19 + i * 34}" width="${w * 0.45}" height="5" rx="2.5" class="ia-l1"/><rect x="60" y="${29 + i * 34}" width="${w}" height="4" rx="2" class="ia-l2"/></g>`).join('')}</svg>`,
  film: `<svg viewBox="0 0 240 120" aria-hidden="true"><path d="M30 92a90 78 0 0 1 180 0" class="ia-arc"/><g class="ia-sun"><circle cx="120" cy="14" r="9"/></g>
    <path d="M0 120V92l34-30 26 20 38-44 34 40 30-22 42 34 36-20v50z" class="ia-hill"/><path d="M98 38l-38 44-26-20L0 92v28h120z" class="ia-shade"/>
    ${[70, 84, 98].map((y, i) => `<path d="M${10 + i * 14} ${y}q50 -14 100 0t110 -4" class="ia-wind" style="--d:${i * 0.35}s"/>`).join('')}</svg>`,
  d3: `<svg viewBox="0 0 240 120" aria-hidden="true"><ellipse cx="120" cy="98" rx="104" ry="16" class="ia-disc"/><path d="M26 98l44-52 22 22 30-48 34 44 20-16 40 50z" class="ia-hill"/><path d="M122 20l-30 48-22-22-44 52h96z" class="ia-shade"/>
    <path d="M124 24c40 4 62 22 44 36s-58 2-70 20 24 22 78 14" class="ia-track"/><circle r="5" class="ia-glider"><animateMotion dur="4.5s" repeatCount="indefinite" path="M124 24c40 4 62 22 44 36s-58 2-70 20 24 22 78 14"/></circle>
    <path d="M60 58l36 22M150 46l40 26" class="ia-cable"/></svg>`,
  brief: `<svg viewBox="0 0 240 120" aria-hidden="true"><rect x="88" y="6" width="64" height="108" rx="10" class="ia-phone"/><g class="ia-ring ia-small"><circle cx="120" cy="46" r="18" class="ia-bg"/><circle cx="120" cy="46" r="18" pathLength="100" class="ia-fg"/></g>
    ${[0, 1, 2, 3, 4, 5].map(i => `<rect x="${98 + i * 8}" y="${86 - [10, 16, 20, 14, 8, 5][i]}" width="6" height="${[10, 16, 20, 14, 8, 5][i]}" rx="1.5" class="ia-bar ${i < 4 ? 'ia-go' : 'ia-wait'}" style="--d:${0.5 + i * 0.1}s"/>`).join('')}
    <rect x="98" y="98" width="44" height="4" rx="2" class="ia-l2"/><rect x="98" y="98" width="44" height="4" rx="2" class="ia-prog"/>
    <g class="ia-pop" style="--d:1.2s"><circle cx="190" cy="40" r="15" class="ia-card"/><path d="M185 40h10M191 35l5 5-5 5" class="ia-ico ia-ink"/></g><g class="ia-pop" style="--d:1.45s"><circle cx="50" cy="74" r="15" class="ia-card"/><path d="M45 69v10l9-5z" class="ia-ink-f"/></g></svg>`,
  set: `<svg viewBox="0 0 240 120" aria-hidden="true">${[['ia-l1', 74], ['ia-l1', 52], ['ia-l1', 64]].map(([c, w], i) => `<g class="ia-pop" style="--d:${0.1 + i * 0.2}s"><rect x="40" y="${6 + i * 28}" width="160" height="23" rx="8" class="ia-card"/><rect x="52" y="${14.5 + i * 28}" width="${w}" height="6" rx="3" class="${c}"/><rect x="164" y="${10.5 + i * 28}" width="26" height="14" rx="7" class="ia-sw${i === 1 ? ' off' : ''}" style="--d:${0.7 + i * 0.25}s"/><circle cx="${i === 1 ? 171 : 183}" cy="${17.5 + i * 28}" r="5" class="ia-knob${i === 1 ? '' : ' on'}" style="--d:${0.7 + i * 0.25}s"/></g>`).join('')}
    <g class="ia-pop" style="--d:.8s"><rect x="40" y="92" width="160" height="24" rx="12" class="ia-card"/>${[60, 88, 116, 144].map(x => `<circle cx="${x}" cy="104" r="3.5" class="ia-l2"/>`).join('')}<circle cx="178" cy="104" r="10" class="ia-ink-f"/><path d="M173 101h4M182 101h1M173 107h1M179 107h4" class="ia-ico" style="stroke-width:1.6"/><circle cx="179.5" cy="101" r="1.9" class="ia-ico" style="stroke-width:1.5"/><circle cx="176.5" cy="107" r="1.9" class="ia-ico" style="stroke-width:1.5"/></g></svg>`,
  test: `<svg viewBox="0 0 240 120" aria-hidden="true"><g class="ia-pop" style="--d:.1s"><path d="M40 20h110a10 10 0 0 1 10 10v34a10 10 0 0 1-10 10H78l-18 16V74H40a10 10 0 0 1-10-10V30a10 10 0 0 1 10-10z" class="ia-card"/><rect x="46" y="34" width="70" height="6" rx="3" class="ia-l1"/><rect x="46" y="48" width="98" height="5" rx="2.5" class="ia-l2"/></g>
    <g class="ia-pop" style="--d:.55s"><path d="M200 46h-78a10 10 0 0 0-10 10v30a10 10 0 0 0 10 10h56l16 14V96h6a10 10 0 0 0 10-10V56a10 10 0 0 0-10-10z" class="ia-go"/><path d="M146 71l8 8 16-17" class="ia-ico"/></g></svg>`
};
const INTRO = [
  ['Willkommen bei AFC', 'AFC rechnet für jeden Startplatz im Berner Oberland stündlich aus, wie gut und wie sicher ein Start ist. Ab 80 Punkten sieht es gut aus, von 55 bis 79 nur mit Vorsicht, darunter besser am Boden bleiben.', 'score'],
  ['Immer mit Begründung', 'Tippe auf einen Startplatz: Unter «Kurz erklärt» steht, warum es passt oder nicht, zum Beispiel Rückenwind, Böen, Wolke am Start oder Gewitter am Nachmittag. Fahr mit dem Finger über die Stundenleiste, dann folgen Ring, Wind und Gründe sofort. Seitlich wischen wechselt den Tag, ganz oben herunterziehen holt die neuste Prognose.', 'why'],
  ['Die Karte lebt', 'Auf der Karte lässt der Play-Knopf den ganzen Tag ablaufen: Sonne und Schatten wandern, die Thermik baut auf, der Wind fliesst dem Gelände entlang. Tippe irgendwo hin, dann erklärt AFC, warum es dort steigt oder nicht. «3D» zeigt denselben Tag als Überflug mit Wolken und Nebelmeer, mit «Route» planst du eine Strecke von A nach B.', 'film'],
  ['Startplatz und Flug in 3D', 'Bei jedem Startplatz zeigt «In 3D ansehen» den Berg mit Kabeln, Lee, Wind und der Landevolte. Im Flugbuch fliegst du einen Flug mit IGC-Datei nochmals ab und siehst, wo die Prognose gestimmt hat. Mit «+ Flug» fliegen weitere eigene Flüge oder die IGC-Dateien deiner Kollegen gleichzeitig mit.', 'd3'],
  ['Briefing in 15 Sekunden', 'Merke dir deine Startplätze mit dem Stern. «Briefing» zeigt für jeden einen kurzen Film mit Score, bestem Fenster und den wichtigsten Gründen. Du kannst ihn als Video sichern oder in der Gruppe teilen. Im Flugbuch macht «Rückblick» aus deinem Flugjahr einen Film, und «Vergleichen» lässt zwei Startplätze Stunde für Stunde gegeneinander laufen.', 'brief'],
  ['Stell AFC auf dich ein', 'Unter «Einstellungen» in der Leiste wählst du die Ansicht der Startseite, hell oder dunkel, die Sprache und worüber AFC dich benachrichtigt. Unter «Für Profis» kommen Bewegung, 3D und Haptik dazu.', 'set'],
  ['Testphase: deine Rückmeldung zählt', 'Unter «Profil» trägst du Erfahrung und Schirm ein, daraus wählt AFC deine Grenzen. Beim Sprechblasen-Knopf oben rechts schickst du Lars jederzeit eine Idee oder einen Fehler, und nach jedem Flug fragt AFC kurz, ob die Prognose gestimmt hat. AFC ersetzt nie deine eigene Beurteilung am Startplatz.', 'test']
];
// Erster Start: nur das Wichtigste in vier kurzen Schritten. Die ganze Tour bleibt unter Einstellungen › Hilfe.
const INTRO_FIRST = [
  ['Willkommen bei AFC', 'Jeder Startplatz bekommt stündlich einen Score. Ab 80 sieht es gut aus, ab 55 nur mit Vorsicht, darunter besser am Boden bleiben.', 'score'],
  ['Immer mit Begründung', 'Tippe auf einen Startplatz. Unter «Kurz erklärt» steht, warum es passt oder nicht.', 'why'],
  ['Stell AFC auf dich ein', 'Unter «Einstellungen» in der Leiste wählst du Ansicht, hell oder dunkel, Sprache und Benachrichtigungen. Du kannst alles jederzeit wieder ändern.', 'set'],
  ['Deine Rückmeldung zählt', 'Nach jedem Flug fragt AFC kurz, ob die Prognose gestimmt hat. AFC ersetzt nie deine eigene Beurteilung am Startplatz.', 'test']
];
// Wer die Einführung schon kennt, sieht nach dem Umbau der Leiste einmal nur, was neu ist.
const INTRO_NEU = [
  ['Neu: Einstellungen in der Leiste', 'Ansicht, hell oder dunkel, Sprache und Benachrichtigungen findest du jetzt unter «Einstellungen» in der Leiste. Gruppe und Flugtag sind neu im Profil, oben rechts.', 'set']
];
/** Einmal beim ersten Öffnen: in welcher Sprache? Später unter Einstellungen › Sprache änderbar.
 * Der Dialog steht in allen Sprachen (wer kein Deutsch kann, soll ihn verstehen) und wird nicht übersetzt. */
function askLang(then) {
  if (ME.gate) { setTimeout(() => askLang(then), 1500); return; }   // erst nach Anmeldung und Nutzungsbedingungen
  if (!window.AFCI18N || store.get('lang') || store.get('langAsked')) { then?.(); return; }
  const cur = AFCI18N.lang;
  const d = dlg('#msgDlg', `<div class="dlg-in lang-ask" translate="no"><div class="dlg-h"><h2 id="msgDlgT">Sprache · Langue · Lingua · Language</h2></div>
    <p class="fine" style="margin:0 0 14px">Du kannst sie später in den Einstellungen ändern. · Modifiable plus tard dans les réglages. · Modificabile più tardi nelle impostazioni. · You can change it later in the settings.</p>
    <div class="lang-ask-list">${Object.entries(AFCI18N.sprachen).map(([k, n]) => `<button type="button" class="btn${k === cur ? '' : ' sec'}" data-lang="${k}" lang="${k}">${n}</button>`).join('')}</div></div>`);
  d.querySelector(`[data-lang="${cur}"]`)?.focus({ preventScroll: true });   // Fokus auf der erkannten Sprache, nicht auf «Deutsch»
  d.onclick = e => {
    const b = e.target.closest('[data-lang]'); if (!b) return;
    const l = b.dataset.lang;
    d.onclick = null; d.onclose = null; store.set('langAsked', true); store.set('lang', l); haptic('ok');
    if (ME.user) jsonPost('/api/me', { prefs: prefsLocal() }, 'PUT').catch(() => {});
    if (l !== cur) { setTimeout(() => AFCI18N.setLang(l), ME.user ? 400 : 0); return; }   // neu laden in der gewählten Sprache
    closeDlg(d); then?.();
  };
  d.onclose = () => { store.set('langAsked', true); then?.(); };   // weggewischt: bleibt die erkannte Sprache
}
function showIntro(i = 0, list = INTRO) {
  if (ME.gate === 'terms') { setTimeout(() => showIntro(i, list), 1500); return; }   // erst nach Annahme der Nutzungsbedingungen
  const L = list, last = i === L.length - 1, [t, x, art] = L[i];
  if (L === INTRO_FIRST) useAdd('flow', 'intro' + (i + 1));
  const needProfile = L !== INTRO_NEU && store.get('pilot')?.flights == null;
  const d = dlg('#msgDlg', `<div class="dlg-in intro"><div class="dlg-h"><h2 id="msgDlgT">${esc(t)}</h2><button class="x-btn" type="button" data-intro="end" aria-label="Schliessen">×</button></div>
    <div class="intro-art">${INTRO_ART[art] || ''}</div>
    <p>${esc(x)}</p>
    ${L.length > 1 ? `<div class="intro-dots" aria-label="Schritt ${i + 1} von ${L.length}">${L.map((_, k) => `<span class="${k === i ? 'on' : ''}"></span>`).join('')}</div>` : ''}
    <div class="btn-row">${L === INTRO_NEU ? '<button class="btn sec" type="button" data-intro="settings">Einstellungen öffnen</button>' : i ? `<button class="btn sec" type="button" data-intro="${i - 1}">Zurück</button>` : `<button class="btn sec" type="button" data-intro="end">Überspringen</button>`}<button class="btn" type="button" data-intro="${last ? (needProfile ? 'profile' : 'end') : i + 1}" autofocus>${last ? (needProfile ? 'Kurz einrichten' : 'Los gehts') : 'Weiter'}</button></div></div>`);
  d.onclick = e => {
    const b = e.target.closest('[data-intro]'); if (!b) return;
    const v = b.dataset.intro;
    if (/^\d+$/.test(v)) return showIntro(Number(v), L);
    d.onclick = null; store.set('intro', INTRO_VER); closeDlg(d);
    if (L === INTRO_FIRST) useAdd('flow', last ? 'intro-done' : 'intro-skip');
    if (INTRO3D.after && v !== 'profile' && v !== 'settings') { INTRO3D.after = false; INTRO3D.want = true; setTimeout(introFlight, 450); }   // nach der Einführung einmal ins Tal fliegen
    if (v === 'settings') setTab('settings');
    if (v === 'profile') { if (ME.user) setTimeout(quickStart, 300); else setTab('profile'); }
  };
  d.onclose = () => store.set('intro', INTRO_VER);
}
let toastT;
function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.hidden = false;
  // Offene Dialoge liegen in der obersten Ebene des Browsers und würden den Hinweis verdecken:
  // als Popover wird er dort jedes Mal zuoberst eingereiht (ältere Browser zeigen ihn wie bisher).
  if (typeof t.showPopover === 'function') {
    try { if (t.popover !== 'manual') t.popover = 'manual'; if (t.matches(':popover-open')) t.hidePopover(); t.showPopover(); } catch { /* bleibt ein gewöhnlicher Hinweis */ }
  }
  const gone = () => { t.classList.remove('out'); t.hidden = true; try { if (t.matches(':popover-open')) t.hidePopover(); } catch { /* ohne Popover */ } };
  t.classList.remove('out');
  clearTimeout(toastT); toastT = setTimeout(() => { if (noMotion()) return gone(); t.classList.add('out'); toastT = setTimeout(gone, 200); }, Math.max(3200, msg.length * 70));
}

/* ---- Gesten (nur mit dem Finger): seitlich wischen wechselt den Tag, ein Fenster lässt sich nach unten wegziehen,
   ganz oben herunterziehen aktualisiert die Prognose (der Windsack füllt sich Ring um Ring). Alle Knöpfe bleiben gleichwertig. */
function goDay(i) {
  const was = S.day, prev = numSnap($('#v-' + S.tab));
  S.day = i; S.dayPicked = true; render();
  if (S.day !== was) lively(Math.sign(S.day - was), prev);
  // der gewählte Tag bleibt in der Tagesleiste sichtbar (nach Wischen kann er sonst ausserhalb liegen)
  const bar = $('#daybar'), c = bar?.querySelector('[aria-pressed="true"]');
  if (c && bar.scrollWidth > bar.clientWidth + 4) { const br = bar.getBoundingClientRect(), cr = c.getBoundingClientRect(); if (cr.left < br.left || cr.right > br.right) bar.scrollTo({ left: bar.scrollLeft + cr.left - br.left - (bar.clientWidth - cr.width) / 2, behavior: noMotion() ? 'auto' : 'smooth' }); }
}

/* ---- Stunden zum Durchfahren: Finger (oder Maus) über die Stundenleiste ziehen, Ring, Windsack und Werte folgen sofort */
const SCRUB = { on: false, id: null, x: 0, moved: false };
function scrubHour(x) {
  let best = null, bd = Infinity;
  for (const c of $$('#siteDlg .ribbon.big .rc[class*=" s-"]')) { const r = c.getBoundingClientRect(), d = Math.abs(x - (r.left + r.width / 2)); if (d < bd) { bd = d; best = c; } }
  return best ? Number(best.dataset.h) : null;
}
function scrubEnd(e) {
  if (!SCRUB.on || (e && e.pointerId !== SCRUB.id)) return;
  SCRUB.on = false;
  if (SCRUB.moved) $('#siteDlg').classList.remove('scrubbing');
}
document.addEventListener('pointerdown', e => {
  if (!e.target.closest?.('#siteDlg .ribbon.big') || (e.pointerType === 'mouse' && e.button !== 0) || !S.detailData) return;
  SCRUB.on = true; SCRUB.id = e.pointerId; SCRUB.x = e.clientX; SCRUB.moved = false;
});
document.addEventListener('pointermove', e => {
  if (!SCRUB.on || e.pointerId !== SCRUB.id) return;
  if (e.pointerType === 'mouse' && !(e.buttons & 1)) { scrubEnd(e); return; }
  if (!SCRUB.moved) { if (Math.abs(e.clientX - SCRUB.x) < 6) return; SCRUB.moved = true; $('#siteDlg').classList.add('scrubbing'); }
  const h = scrubHour(e.clientX);
  if (h != null && h !== S.hour && isOpen($('#siteDlg')) && $('#siteDlg .ribbon.big')) { S.hour = h; renderSite(); try { navigator.vibrate?.(4); } catch { /* ohne Vibration */ } }
});
document.addEventListener('pointerup', scrubEnd);
document.addEventListener('pointercancel', scrubEnd);
const GS = { on: false, x: 0, y: 0, t: 0, mode: null, can: null, dlg: null, view: null, dx: 0, dy: 0, sock: -1, busy: false };
const GS_NO = 'input, textarea, select, canvas, [type="range"], .hours-tbl, .wk-wrap, .leaflet-container, .ribbon.big, .daybar, .duel, [data-noswipe]';
const PULL_MAX = 96, PULL_GO = 64;
function pullShow(px, load = false) {
  const el = $('#pull');
  if (!el) return;
  const k = Math.min(1, px / PULL_GO), sp = load ? 30 : Math.round(k * 27 / 5.5) * 5.5;
  const key = sp + (load ? 100 : k >= 1 ? 50 : 0);
  if (key !== GS.sock || el.hidden) { GS.sock = key; el.innerHTML = sockHtml(sp, load ? 46 : sp) + `<span>${load ? 'Prognose wird geholt …' : k >= 1 ? 'Loslassen zum Aktualisieren' : 'Zum Aktualisieren ziehen'}</span>`; }
  if (el.hidden) el.style.top = Math.round(($('.top')?.getBoundingClientRect().bottom ?? 66) - 46) + 'px';
  el.hidden = false;
  el.classList.toggle('load', load);
  el.style.transform = `translate(-50%, ${Math.round(px)}px)`;
  el.style.opacity = String(Math.min(1, px / 28));
}
function pullHide() {
  const el = $('#pull');
  if (!el || el.hidden) return;
  el.classList.add('out');
  el.style.transform = 'translate(-50%, 0px)'; el.style.opacity = '0';
  setTimeout(() => { el.hidden = true; el.classList.remove('out', 'load'); GS.sock = -1; }, 300);
}
function gsReset() {
  if (GS.mode === 'day' && GS.view) { GS.view.style.transition = 'transform var(--t2) var(--ease)'; GS.view.style.transform = ''; const v = GS.view; setTimeout(() => { v.style.transition = ''; }, 300); }
  if (GS.mode === 'sheet' && GS.dlg && !GS.dlg._closing) { const d = GS.dlg; d.style.transition = 'transform var(--t2) var(--ease)'; d.style.transform = ''; d.classList.remove('dragging'); setTimeout(() => { if (!d._closing) d.style.transition = ''; }, 300); }
  if (GS.mode === 'pull' && !GS.busy) pullHide();
  GS.on = false; GS.mode = null;
}
/** Fenster ist weit genug gezogen: nach unten hinaus und schliessen. */
function dragClose(d) {
  if (d._closing) return;
  flowEnd();
  d.style.transition = 'transform .24s cubic-bezier(.4,0,.9,.6)';
  d.style.transform = 'translateY(105%)';
  d._closing = setTimeout(() => { d._closing = 0; if (d.open) d.close(); d.style.transition = d.style.transform = ''; d.classList.remove('dragging', 'flow'); }, 240);
}
document.addEventListener('touchstart', e => {
  GS.on = false; GS.mode = null;
  if (e.touches.length !== 1 || (e.target.closest?.(GS_NO) && !e.target.closest('.mini3d'))) return;   // das kleine 3D-Modell dreht nur seitlich: nach unten ziehen schliesst auch dort
  const t = e.touches[0], d = e.target.closest('dialog');
  GS.can = null;
  if (d) {
    // Fenster wegziehen: nur Startplatz- und Hinweisfenster auf dem Handy, und nur wenn der Inhalt ganz oben steht
    const sc = d.querySelector('.dlg-in');
    if ((d.id === 'siteDlg' || d.id === 'msgDlg') && isOpen(d) && innerWidth <= 640 && !d.querySelector('form') && (sc?.scrollTop ?? 0) <= 0) { GS.can = 'sheet'; GS.dlg = d; }
  } else if (!document.querySelector('dialog[open]') && e.target.closest('main') && !onMap()) GS.can = 'page';
  if (!GS.can) return;
  GS.on = true; GS.x = t.clientX; GS.y = t.clientY; GS.t = performance.now(); GS.dx = GS.dy = 0;
}, { passive: true });
document.addEventListener('touchmove', e => {
  if (!GS.on) return;
  if (e.touches.length !== 1) { gsReset(); return; }
  const t = e.touches[0], dx = GS.dx = t.clientX - GS.x, dy = GS.dy = t.clientY - GS.y;
  if (!GS.mode) {
    if (Math.abs(dx) < 10 && Math.abs(dy) < 10) return;
    if (GS.can === 'sheet') GS.mode = dy > 0 && dy > Math.abs(dx) * 1.4 ? 'sheet' : 'none';
    else if (Math.abs(dx) > Math.abs(dy) * 1.7 && S.plan && !$('#daybar').hidden) { GS.mode = 'day'; GS.view = $('#v-' + S.tab); }
    else if (dy > 0 && dy > Math.abs(dx) * 1.4 && window.scrollY <= 0 && S.plan && !GS.busy) GS.mode = 'pull';
    else GS.mode = 'none';
    if (GS.mode === 'sheet') GS.dlg.classList.add('dragging');
  }
  if (GS.mode === 'none') { GS.on = false; return; }
  if (noMotion()) return;
  if (GS.mode === 'sheet') { GS.dlg.style.transition = 'none'; GS.dlg.style.transform = `translateY(${Math.max(0, dy - 10)}px)`; }
  else if (GS.mode === 'day') { const end = (dx < 0 && S.day >= S.plan.dates.length - 1) || (dx > 0 && S.day <= 0); GS.view.style.transition = 'none'; GS.view.style.transform = `translateX(${Math.max(-12, Math.min(12, dx * (end ? .06 : .16)))}px)`; }
  else if (GS.mode === 'pull') pullShow(Math.min(PULL_MAX, Math.max(0, dy - 10) * .55));
}, { passive: true });
document.addEventListener('touchend', () => {
  if (!GS.on || !GS.mode || GS.mode === 'none') { GS.on = false; return; }
  const { mode, dx, dy } = GS, fast = (performance.now() - GS.t) < 320;
  if (mode === 'sheet' && (dy > 130 || (fast && dy > 60))) { const d = GS.dlg; GS.on = false; GS.mode = null; if (noMotion()) { d.classList.remove('dragging'); d.close(); } else dragClose(d); return; }
  if (mode === 'pull' && Math.max(0, dy - 10) * .55 >= PULL_GO) {
    GS.on = false; GS.mode = null; GS.busy = true;
    pullShow(PULL_GO - 8, true);
    const t0 = Date.now();
    Promise.resolve(loadPlan(true)).catch(() => {}).then(() => new Promise(r => setTimeout(r, Math.max(0, 700 - (Date.now() - t0))))).then(() => { GS.busy = false; pullHide(); });
    return;
  }
  gsReset();
  if (mode === 'day' && Math.abs(dx) > 56) { const i = S.day + (dx < 0 ? 1 : -1); if (i >= 0 && i < S.plan.dates.length) goDay(i); }
}, { passive: true });
document.addEventListener('touchcancel', () => { if (GS.on) gsReset(); }, { passive: true });

/* ---- Fliessende Übergänge: das Fenster wächst aus der angetippten Zeile auf, ihre Score-Zahl fliegt in den Ring.
   Zurück geht es denselben Weg. Ohne angetippte Zeile (oder mit «Bewegung reduzieren») bleibt es beim schlichten Einblenden. */
const FLOW = { el: null, at: 0, key: null, src: null, ghost: null, base: null, font: 20, score: null, back: null };
const FLOW_EASE = 'cubic-bezier(.2,.7,.2,1)';
document.addEventListener('click', e => { FLOW.el = e.target.closest?.('.srow, .hl-best, .leaflet-marker-icon, [data-act]') || null; FLOW.at = performance.now(); }, true);
const flowInset = (r, dr) => `inset(${[r.top - dr.top, dr.right - r.right, dr.bottom - r.bottom, r.left - dr.left].map(v => Math.max(0, Math.round(v)) + 'px').join(' ')} round 14px)`;
function flowEnd() {
  const L = $('#flowLayer');
  FLOW.ghost = null;
  if (!L) return;
  L.replaceChildren();
  try { if (L.matches(':popover-open')) L.hidePopover(); } catch { /* ohne Popover */ }
}
/** Vor dem Öffnen: Gibt es eine angetippte Zeile, aus der das Fenster wachsen kann? */
function flowStart(id) {
  flowEnd();
  const d = $('#siteDlg');
  FLOW.src = null; FLOW.key = id;
  if (noMotion() || isOpen(d) || typeof d.animate !== 'function' || !FLOW.el?.isConnected || performance.now() - FLOW.at > 600) return null;
  const box = FLOW.el.closest('.srow') || FLOW.el, r = box.getBoundingClientRect();
  if (r.width < 8 || r.height < 8 || r.bottom < 0 || r.top > innerHeight) return null;
  FLOW.src = box;
  const pill = box.querySelector('.mini-pill'), n = pill ? Number(pill.textContent) : NaN;
  d.classList.add('flow');
  return { r, pill: pill && Number.isFinite(n) ? { r: pill.getBoundingClientRect(), n, cls: pill.className, font: parseFloat(getComputedStyle(pill).fontSize) || 20 } : null };
}
function flowGrow(d, f) {
  const dr = d.getBoundingClientRect();
  d.animate([{ clipPath: flowInset(f.r, dr), opacity: .55 }, { opacity: 1, offset: .4 }, { clipPath: 'inset(0px 0px 0px 0px round 0px)', opacity: 1 }], { duration: 500, easing: FLOW_EASE });
  const L = $('#flowLayer'), to = d.querySelector('.skel-c')?.getBoundingClientRect();
  if (!f.pill || !to || !L || typeof L.showPopover !== 'function') return;
  const g = document.createElement('div');
  g.className = 'flow-ghost ' + f.pill.cls;
  g.textContent = f.pill.n;
  g.style.cssText = `left:${f.pill.r.left}px;top:${f.pill.r.top}px;width:${f.pill.r.width}px;height:${f.pill.r.height}px`;
  L.replaceChildren(g);
  try { L.showPopover(); } catch { L.replaceChildren(); return; }
  FLOW.ghost = g; FLOW.base = f.pill.r; FLOW.font = f.pill.font; FLOW.score = f.pill.n;
  flowFly(g, to, 500);
}
/** Die fliegende Zahl von dort, wo sie gerade ist, weich zum Ziel schicken (auch wenn das Ziel sich inzwischen verschoben hat). */
function flowFly(g, to, ms) {
  const b = FLOW.base, cur = g.getBoundingClientRect(), cs = getComputedStyle(g), mid = r => [r.left + r.width / 2, r.top + r.height / 2];
  const [bx, by] = mid(b), [cx, cy] = mid(cur), [tx, ty] = mid(to);
  const from = { transform: `translate(${cx - bx}px, ${cy - by}px) scale(${cur.width / b.width || 1})`, backgroundColor: cs.backgroundColor, color: cs.color };
  for (const a of g.getAnimations()) a.cancel();
  return g.animate([from, { transform: `translate(${tx - bx}px, ${ty - by}px) scale(${32 / FLOW.font})`, backgroundColor: 'rgba(0,0,0,0)', color: getComputedStyle(document.documentElement).getPropertyValue('--ink').trim() || '#101c15' }], { duration: ms, easing: FLOW_EASE, fill: 'forwards' });
}
/** Die Zahl landet im Ring: erst dann erscheint die echte Zahl und zählt auf den Wert der Stunde. */
function flowLand(b, score) {
  const g = FLOW.ghost;
  if (!g?.isConnected || !b) { flowEnd(); return false; }
  b.style.visibility = 'hidden';
  const a = flowFly(g, b.getBoundingClientRect(), 320), from = FLOW.score;
  const done = () => { b.style.visibility = ''; if (FLOW.ghost === g) flowEnd(); countUp(b, from, score, 450); };
  a.onfinish = done; a.oncancel = done;
  return true;
}
/** Beim Schliessen zurück in die Zeile, wenn sie noch zu sehen ist. Gibt die Dauer zurück, sonst 0. */
function flowBack(d) {
  if (!d.classList.contains('flow') || typeof d.animate !== 'function') return 0;
  const el = FLOW.src?.isConnected ? FLOW.src : FLOW.key ? $(`main > .view:not([hidden]) .srow-main[data-id="${CSS.escape(FLOW.key)}"]`)?.closest('.srow') || $(`main > .view:not([hidden]) [data-act="site"][data-id="${CSS.escape(FLOW.key)}"]`) : null;
  const r = el?.getBoundingClientRect();
  if (!r || r.width < 8 || r.bottom < 70 || r.top > innerHeight - 70) return 0;
  const dr = d.getBoundingClientRect(), small = flowInset(r, dr);
  FLOW.back = d.animate([{ clipPath: 'inset(0px 0px 0px 0px round 0px)', opacity: 1 }, { clipPath: small, opacity: .9, offset: .75 }, { clipPath: small, opacity: 0 }], { duration: 360, easing: FLOW_EASE, fill: 'forwards' });
  return 350;
}

/* ---- Startplatz-Ansicht */
async function openSite(id) {
  if (!S.plan || !siteById(id)) return;
  const base = siteById(id);
  S.site = id; S.hour = null; S.panel = null; useAdd('feat', 'site');
  for (const k of [...FOLD.keys()]) if (!/^(lb|lage)/.test(k)) FOLD.delete(k);   // jedes Öffnen beginnt ruhig: nur das Wichtige ist aufgeklappt
  const flow = flowStart(id);
  const dl = dlg('#siteDlg', `<div class="dlg-in"><div class="dlg-h"><h2 id="siteDlgT">${esc(nm(base))}</h2><button class="x-btn" type="button" data-act="closesite" aria-label="Schliessen">×</button></div>${miniHtml(base)}<div class="skel" role="status"><div class="skel-b skel-rib"></div><div class="skel-ring"><div class="skel-b skel-c"></div><div><div class="skel-b skel-l1"></div><div class="skel-b skel-l2"></div></div></div>${'<div class="skel-b skel-row"></div>'.repeat(3)}<span class="sr">Lade Details …</span></div></div>`);
  if (flow) flowGrow(dl, flow);
  miniMount();
  try {
    const d = await loadDetail(id);
    if (S.site !== id) return;
    S.detailData = d;
    const best = d.days[S.day]?.best;
    S.hour = best?.peak ?? d.days[S.day]?.hours.find(h => num(h.score))?.h ?? null;
    renderSite(true);
  } catch (e) {
    flowEnd(); miniEnd();
    dlg('#siteDlg', `<div class="dlg-in"><div class="dlg-h"><h2 id="siteDlgT">${esc(nm(base))}</h2><button class="x-btn" type="button" data-act="closesite" aria-label="Schliessen">×</button></div>${siteFallbackHtml(base, e)}</div>`);
  }
}
/** Ohne Verbindung und ohne gespeicherte Details: das Wichtigste aus dem Plan zeigen statt einer Fehlermeldung. */
function siteFallbackHtml(base, e) {
  const d = base.days?.[S.day], b = d?.best;
  const why = !navigator.onLine || /fetch|Empfang|Network/i.test(e?.message || '') ? 'Keine Verbindung' : esc(e?.message || 'Fehler');
  return `<div class="site-fb"><div class="hl-best" style="cursor:default"><span class="mini-pill s-${cls(b?.score)}">${b ? b.score : '–'}</span><span class="hl-bt"><small>${esc(dayName(S.day))}, Stand ${esc(new Date(S.plan.now).toLocaleTimeString('de-CH', { hour: '2-digit', minute: '2-digit' }))} Uhr</small><b>${b ? esc(winText(b)) : 'Kein Flugfenster'}</b><span>${base.alt} m</span></span></div>
    ${d ? ribbon(d.scores, b, {}) : ''}
    <p class="fine" style="margin:12px 0 0"><b>${why}.</b> Die Stunden-Details für diesen Startplatz sind auf diesem Gerät noch nicht gespeichert. Favoriten und die besten Startplätze speichert AFC von selbst, solange du Empfang hast.</p>
    <div class="btn-row" style="justify-content:flex-start;margin-top:10px"><button class="btn" type="button" data-act="site" data-id="${esc(base.id)}">Nochmals versuchen</button></div></div>`;
}
/** Landeplatz: nächster offizieller Landeplatz im Gebiet, Prognose zur gewählten Stunde und Messung in der Nähe. */
/** Landeplatz zum Startplatz: Landeplätze des Gebiets, sonst der nächste im Umkreis von 5 km (z.B. Lehn für Amisbühl). */
function landingsFor(s) {
  const cand = (S.plan?.landings || []).filter(l => num(l.lat)).map(l => ({ l, d: haversineKm(s.lat, s.lon, l.lat, l.lon) }));
  // Hauptlandeplatz des Gebiets zuerst (z.B. Grund für First), dann nach Entfernung
  return (cand.some(x => x.l.area === s.area) ? cand.filter(x => x.l.area === s.area) : cand.filter(x => x.d <= 5)).sort((a, b) => (b.l.main ? 1 : 0) - (a.l.main ? 1 : 0) || a.d - b.d);
}
function nearestLanding(s) {
  const all = landingsFor(s), pick = store.get('landPick', {})[s.id];
  return all.find(x => x.l.id === pick) || all[0];
}
/** Nächste Messstation zum Landeplatz (nur heute): höchstens 12 km und 400 m Höhenunterschied. */
function landStation(l) {
  let st = null;
  if (l && S.day === 0) {
    for (const x of S.plan.stations || []) {
      if (!num(x.lat) || !num(x.wind)) continue;
      const d = haversineKm(l.lat, l.lon, x.lat, x.lon);
      if (d <= 12 && Math.abs((x.alt ?? 0) - (l.alt ?? 0)) <= 400 && (!st || d < st.d)) st = { x, d };
    }
  }
  return st;
}
/** Wind am Landeplatz für die Volte: gemessen, sonst Talwind-Prognose, sonst Prognose am Start. */
function landWind(l, hr) {
  const sx = landStation(l)?.x;
  return sx && num(sx.dir) && sx.wind >= 4 ? { dir: sx.dir, src: 'gemessen' } : hr?.valleyDir != null ? { dir: hr.valleyDir, src: 'Prognose' } : num(hr?.dir) ? { dir: hr.dir, src: 'Prognose am Start' } : null;
}
/* ---- Kabel um den Landeplatz (BAZL): die vorgeschlagene Volte soll nie über ein Kabel führen */
const LAND_OB = new Map();                                 // Landeplatz-ID -> { lines: [[[x, y] m Ost/Nord vom Landepunkt]], items } oder Promise
function landObst(l) {
  if (!l) return null;
  const c = LAND_OB.get(l.id);
  if (c && !(c instanceof Promise)) return c;
  if (!c) {
    const dLa = 900 / 111320, dLo = 900 / (111320 * Math.cos(l.lat * D2R));
    const job = fetch('/api/obstacles?b=' + [l.lat - dLa, l.lon - dLo, l.lat + dLa, l.lon + dLo].map(v => v.toFixed(3)).join(','))
      .then(async r => { if (r.status === 202 || !r.ok) throw new Error('noch nicht da'); return r.json(); })
      .then(j => {
        const mLo = 111320 * Math.cos(l.lat * D2R), m = p => [(p[1] - l.lon) * mLo, (p[0] - l.lat) * 111320];
        const items = (j.items || []).filter(x => x.k !== 'pt').map(x => ({ t: x.t, k: x.k, lines: (x.g || []).map(ln => ln.map(m)) }));
        const v = { items }; LAND_OB.set(l.id, v); return v;
      })
      .catch(() => { LAND_OB.delete(l.id); return null; });
    LAND_OB.set(l.id, job);
    return null;
  }
  return null;
}
/** Volte in Metern vom Landepunkt (x Ost, y Nord): Beginn Gegenanflug, Queranflug, Endanflug, Landepunkt. Wie in 3D. */
function volteGeo(h, side) {
  const v = (d, L) => [Math.sin(d * D2R) * L, Math.cos(d * D2R) * L], T = [0, 0];
  const f = v(h, 200), P2 = [T[0] - f[0], T[1] - f[1]], b = v(side === 'R' ? h + 90 : h - 90, 160), P1 = [P2[0] + b[0], P2[1] + b[1]], g = v(h, 280), P0 = [P1[0] + g[0], P1[1] + g[1]];
  return [P0, P1, P2, T];
}
function segDist(a, b, c, d) {
  const cr = (p, q, r) => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
  if (Math.sign(cr(a, b, c)) !== Math.sign(cr(a, b, d)) && Math.sign(cr(c, d, a)) !== Math.sign(cr(c, d, b))) return 0;
  const pd = (p, q, r) => { const dx = r[0] - q[0], dy = r[1] - q[1], L = dx * dx + dy * dy, t = L ? Math.max(0, Math.min(1, ((p[0] - q[0]) * dx + (p[1] - q[1]) * dy) / L)) : 0; return Math.hypot(p[0] - q[0] - t * dx, p[1] - q[1] - t * dy); };
  return Math.min(pd(a, c, d), pd(b, c, d), pd(c, a, b), pd(d, a, b));
}
/** Kleinster Abstand der Volte zu einem Kabel in Metern (Infinity ohne Kabel). Der letzte Meter vor dem Aufsetzen zählt nicht. */
function volteClear(pts, ob) {
  let best = Infinity;
  for (const it of ob?.items || []) for (const ln of it.lines) for (let i = 1; i < ln.length; i++) for (let j = 1; j < pts.length; j++) {
    const b = j === pts.length - 1 ? [pts[j - 1][0] + (pts[j][0] - pts[j - 1][0]) * 0.9, pts[j - 1][1] + (pts[j][1] - pts[j - 1][1]) * 0.9] : pts[j];
    best = Math.min(best, segDist(pts[j - 1], b, ln[i - 1], ln[i]));
  }
  return best;
}
const VOLTE_CLEAR = 40;                                    // so viel Abstand (m) soll die Volte von einem Kabel halten
const SIDE4 = ['auf der Nordseite', 'auf der Ostseite', 'auf der Südseite', 'auf der Westseite'], LIE8 = ['nördlich', 'nordöstlich', 'östlich', 'südöstlich', 'südlich', 'südwestlich', 'westlich', 'nordwestlich'];
/** Volte für einen Landeplatz: eigene Angabe, sonst Vorschlag gegen den Wind; Seite nach Platzregel, sonst die Seite ohne Kabel. */
function volteFor(l, wind) {
  const mine = LB.data?.settings?.lands?.[l.id], ob = landObst(l);
  let h = mine ? mine.dir : wind ? Math.round(wind.dir / 45) * 45 % 360 : null;
  const R = l.volte, tal = R && wind ? wind.dir >= R.talFrom[0] && wind.dir < R.talFrom[1] : null;
  let side = mine?.side || (R && tal != null ? (tal ? R.tal : R.berg) : 'L'), turn = 0, moved = false;
  if (h != null && ob?.items.length && !mine) {
    // ohne Platzregel: zuerst die andere Seite, dann den Endanflug um 45° drehen, damit die Volte frei von Kabeln bleibt
    // gedreht wird höchstens so weit, dass der Endanflug nicht mehr als 50° neben dem Wind liegt
    const off = x => Math.abs((((h + x) - wind.dir) % 360 + 540) % 360 - 180);
    const sides = R ? [side] : [side, side === 'L' ? 'R' : 'L'], heads = [0, -45, 45].filter(x => !x || (wind && off(x) <= 50));
    let best = null;
    for (const dh of heads) for (const sd of sides) {
      const c = volteClear(volteGeo((h + dh + 360) % 360, sd), ob);
      const k = { dh, sd, c, ok: c >= VOLTE_CLEAR };
      if (!best || (k.ok && !best.ok) || (k.ok === best.ok && (k.ok ? Math.abs(k.dh) < Math.abs(best.dh) || (Math.abs(k.dh) === Math.abs(best.dh) && k.c > best.c + 30) : k.c > best.c))) best = k;
      if (best.ok && dh === 0 && sd === side) break;
    }
    if (best.ok || best.c > volteClear(volteGeo(h, side), ob)) { moved = best.sd !== side; turn = best.dh; side = best.sd; h = (h + best.dh + 360) % 360; }
  }
  // nächstes Kabel vom Landepunkt aus, für den Hinweis
  let cab = null;
  for (const it of ob?.items || []) for (const ln of it.lines) for (const p of ln) { const d = Math.hypot(p[0], p[1]); if (!cab || d < cab.d) cab = { d, t: it.t, deg: (Math.atan2(p[0], p[1]) / D2R + 360) % 360 }; }
  const clear = h != null && ob ? volteClear(volteGeo(h, side), ob) : Infinity;
  return { mine, h, R, tal, side, ob, cab: cab && cab.d < 700 ? cab : null, clear, moved, turn };
}
/** Satz zum Kabel am Landeplatz und zur Einteilung der Volte. */
function volteCabText(v) {
  if (!v.cab) return '';
  const where = `${esc(v.cab.t || 'Kabel')} ${v.cab.d < 40 ? 'direkt beim Landepunkt' : `${fmtM(v.cab.d)} ${LIE8[Math.round(v.cab.deg / 45) % 8]} vom Landepunkt`} (BAZL)`;
  const sideDeg = (v.h + (v.side === 'R' ? 90 : -90) + 360) % 360, sd = SIDE4[Math.round(sideDeg / 90) % 4];
  if (v.clear < VOLTE_CLEAR) return `<p class="volte-warn">${where}. ${v.mine ? 'Deine Volte' : 'Die Volte'} führt ${v.clear < 15 ? 'über das Kabel' : `nur ${fmtM(v.clear)} daran vorbei`}: Einteilung vor Ort klären.</p>`;
  return `<p class="fine" style="margin:4px 0 0">${where}. ${v.mine ? 'Deine Volte bleibt davon weg.' : `Volte ${sd}, weg vom Kabel${v.turn ? ', Endanflug darum etwas schräg zum Wind' : ''}.`}</p>`;
}
function landingHtml(s, hr) {
  const L = nearestLanding(s);
  if (!L && !hr?.valley) return '';
  const l = L?.l, [warn, bad] = [22, 28];
  const fc = hr?.valley, fv = fc ? Math.max(fc[0], 0.75 * (fc[1] ?? 0)) : null;
  const fl = fv == null ? 'none' : fv >= bad ? 'bad' : fv >= warn ? 'warn' : 'ok';
  const st = landStation(l);
  const sx = st?.x, sv = sx ? Math.max(sx.wind, 0.75 * (sx.gust ?? 0)) : null, sl = sv == null ? 'none' : sv >= bad ? 'bad' : sv >= warn ? 'warn' : 'ok';
  const worst = [fl, sl].includes('bad') ? 'danger' : [fl, sl].includes('warn') ? 'warn' : '';
  const sum = `${l ? esc(l.name) : 'Wind im Tal'}${fc ? ` · Wind ${fc[0]} / ${fc[1] ?? '–'} km/h` : ''}${worst ? (worst === 'danger' ? ' · stark' : ' · anspruchsvoll') : ''}`;
  return fold('land', 'Landeplatz', sum, `<div class="land">
    ${l ? `<p style="margin:0 0 8px"><b>${esc(l.name)}</b> <span class="fine">${l.alt ?? '–'} m · ${L.d.toFixed(1)} km vom Start · ${num(l.alt) ? (s.alt - l.alt) + ' m tiefer' : ''}${l.main ? ' · Hauptlandeplatz' : ''}</span></p>` : ''}
    ${(() => { const all = landingsFor(s); return all.length > 1 ? `<div class="land-pick" role="group" aria-label="Landeplatz wählen">${all.map(x => `<button type="button" class="lp" data-act="landpick" data-id="${esc(s.id)}" data-v="${esc(x.l.id)}" aria-pressed="${x.l.id === l?.id}">${esc(x.l.name.replace(/^.*?Landeplatz\s+/, '').replace(/\s*\(.*\)$/, ''))}</button>`).join('')}</div>` : ''; })()}
    <div class="land-g">
      <div class="land-c stc-${fl}"><small>Prognose ${hr ? hr.h + '–' + (hr.h + 1) + ' Uhr' : ''}</small><b>${fc ? fc[0] + ' / ' + (fc[1] ?? '–') : '–'}</b><small>Wind / Böen km/h</small></div>
      ${S.day === 0 ? `<div class="land-c stc-${sl}"><small>Gemessen jetzt</small><b>${sx ? Math.round(sx.wind) + ' / ' + (num(sx.gust) ? Math.round(sx.gust) : '–') : '–'}</b><small>${sx ? `${esc(sx.name)}, ${st.d.toFixed(0)} km · ${ageTxt(ageMin(sx.time, sx.age))}${num(sx.dir) ? ' · aus ' + dirLabel(sx.dir) : ''}` : 'keine Station in der Nähe'}</small></div>` : ''}
    </div>
    <p class="fine" style="margin:8px 0 0">Ab etwa ${warn} km/h (Böen zu drei Vierteln gezählt) wird die Landung anspruchsvoll, ab ${bad} km/h stark. Windsack am Landeplatz vor dem Start ansehen, wenn möglich.</p>
    ${l ? volteHtml(l, landWind(l, hr)) : ''}</div>`, { lvl: worst, open: !!worst }) + (l ? volteLater(l, hr) : '');
}
/** Kabeldaten kommen kurz nach dem Öffnen: dann die Volte im offenen Fenster neu zeichnen. */
function volteLater(l, hr) {
  const c = LAND_OB.get(l.id);
  if (c instanceof Promise) c.then(v => { const box = $(`#siteDlg .volte-box[data-land="${l.id}"]`); if (v && box && !box.querySelector('.volte-ed[open]')) box.outerHTML = volteHtml(l, landWind(l, hr)); });
  return '';
}

/* ---- Landevolte: eigene Angabe je Landeplatz (Endanflug und Seite), sonst Vorschlag gegen den Wind */
const VOLTE_DIRS = [['N', 0], ['NO', 45], ['O', 90], ['SO', 135], ['S', 180], ['SW', 225], ['W', 270], ['NW', 315]];
function volteSvg(h, side, wind, ob = null) {
  const rad = d => d * Math.PI / 180, v = (d, L) => [Math.sin(rad(d)) * L, -Math.cos(rad(d)) * L];
  // rückwärts vom Aufsetzpunkt: Endanflug, Queranflug, Gegenanflug (Linksvolte = Linkskurven)
  const T = [0, 0], f = v(h, 46), P2 = [T[0] - f[0], T[1] - f[1]];
  const b = v(side === 'R' ? h - 90 : h + 90, 34), P1 = [P2[0] - b[0], P2[1] - b[1]];
  const dv = v(h + 180, 58), P0 = [P1[0] - dv[0], P1[1] - dv[1]];
  const pts = [P0, P1, P2, T], xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
  const ox = 70 - (Math.min(...xs) + Math.max(...xs)) / 2, oy = 66 - (Math.min(...ys) + Math.max(...ys)) / 2;
  const q = p => `${(p[0] + ox).toFixed(1)},${(p[1] + oy).toFixed(1)}`;
  const seg = (a, c, cl) => `<line x1="${q(a).split(',')[0]}" y1="${q(a).split(',')[1]}" x2="${q(c).split(',')[0]}" y2="${q(c).split(',')[1]}" class="${cl}" marker-end="url(#va)"/>`;
  // Kabel in der Skizze: gleicher Massstab wie die Volte (Endanflug 200 m = 46 Einheiten)
  const k = 46 / 200, cab = (ob?.items || []).flatMap(it => it.lines.map(ln => `<polyline points="${ln.map(p => `${(p[0] * k + ox).toFixed(1)},${(-p[1] * k + oy).toFixed(1)}`).join(' ')}" class="vc"/>`)).join('');
  const w = wind ? `<g transform="translate(128 14) rotate(${Math.round(wind.dir)})"><line x1="0" y1="-9" x2="0" y2="8" class="vw"/><path d="M-4 3 L0 9 L4 3" class="vw"/></g><text x="128" y="34" class="vt" text-anchor="middle">Wind</text>` : '';
  return `<svg class="volte" viewBox="0 0 140 132" role="img" aria-label="Volte: Gegenanflug, Queranflug, Endanflug Richtung ${dirLabel(h)}">
    <defs><marker id="va" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="6" markerHeight="6" orient="auto"><path d="M0 0 L8 4 L0 8 z" class="vm"/></marker></defs>
    <clipPath id="vclip"><rect x="0" y="0" width="140" height="132" rx="10"/></clipPath><g clip-path="url(#vclip)">${cab}</g>
    <text x="10" y="14" class="vt">N ↑</text>${w}
    ${seg(P0, P1, 'vl')}${seg(P1, P2, 'vl')}${seg(P2, T, 'vf')}
    <circle cx="${q(T).split(',')[0]}" cy="${q(T).split(',')[1]}" r="5" class="vp"/></svg>`;
}
function volteHtml(l, wind) {
  // Regel des Landeplatzes (z.B. Lehn: Rechtsvolte bei Talwind, Linksvolte bei Bergwind)
  const vf = volteFor(l, wind), { mine, h, R, tal, side } = vf;
  // Rückenwind auf dem eigenen Endanflug? (Wind kommt von hinten, wenn er mehr als 100° neben der Anflugrichtung liegt)
  const off = mine && wind ? Math.abs(((wind.dir - mine.dir) % 360 + 540) % 360 - 180) : null;
  const tail = off != null && off > 100;
  const opt = (sel) => VOLTE_DIRS.map(([n, d]) => `<option value="${d}" ${sel === d ? 'selected' : ''}>nach ${n}</option>`).join('');
  return `<div class="volte-box" data-land="${esc(l.id)}">
    ${h != null ? volteSvg(h, side, wind, vf.ob) : ''}
    <div class="volte-t">
      <p style="margin:0"><b>Volte</b> ${h != null ? `${side === 'R' ? 'rechts' : 'links'}, Endanflug nach ${dirLabel(h)}` : ''}
      <span class="fine">${mine ? '(deine Angabe)' : h != null ? `(Vorschlag gegen den Wind, ${esc(wind.src)}${R ? `; Seite nach Platzregel bei ${tal ? 'Talwind' : 'Bergwind'}` : vf.ob ? '; Seite nach den Kabeln, Platzregeln vor Ort prüfen' : '; Seite und Hindernisse vor Ort klären'})` : 'Keine Windangabe für einen Vorschlag.'}</span></p>
      ${h != null ? volteCabText(vf) : ''}${vf.ob ? '' : '<p class="fine" style="margin:4px 0 0">Kabel rund um den Landeplatz sind noch nicht geladen: nicht als frei verstehen.</p>'}
      ${R ? `<p class="fine" style="margin:4px 0 0">Platzregel: ${R.tal === 'R' ? 'Rechtsvolte' : 'Linksvolte'} bei Talwind, ${R.berg === 'R' ? 'Rechtsvolte' : 'Linksvolte'} bei Bergwind${R.src ? ' (' + esc(R.src) + ')' : ''}. Vor Ort an der Tafel prüfen.</p>` : ''}
      ${(l.notes || []).map((n, i) => i ? `<p class="fine" style="margin:4px 0 0">${esc(n)}</p>` : `<p class="volte-warn">${esc(n)}</p>`).join('')}
      ${h != null ? `<p class="fine" style="margin:4px 0 0">Gestrichelt: Gegenanflug und Queranflug, grün: Endanflug zum Landepunkt. Der blaue Pfeil zeigt, wohin der Wind weht.${vf.ob?.items.length ? ' Rot: Kabel und Seilbahnen.' : ''}</p>` : ''}
      ${tail ? `<p class="volte-warn" role="alert">Wind heute aus ${dirLabel(wind.dir)} (${esc(wind.src)}): Rückenwind auf deinem Endanflug. Anders einteilen.</p>` : ''}
      <details class="volte-ed"><summary>${mine ? 'Volte ändern' : 'Volte für diesen Landeplatz eintragen'}</summary>
        <div class="volte-f"><label>Endanflug <select data-volte="dir">${opt(mine?.dir ?? h)}</select></label>
        <label>Volte <select data-volte="side"><option value="L" ${side === 'L' ? 'selected' : ''}>links</option><option value="R" ${side === 'R' ? 'selected' : ''}>rechts</option></select></label>
        <button class="btn sec" type="button" data-act="volteset" data-id="${esc(l.id)}">Speichern</button>${mine ? `<button class="linkbtn" type="button" data-act="volteset" data-id="${esc(l.id)}" data-clear="1">Entfernen</button>` : ''}</div>
        <p class="fine" style="margin:4px 0 0">Wird in deinem Flugbuch gespeichert und mitgesichert.</p></details>
    </div></div>`;
}
async function volteSet(id, btn) {
  const d = LB.data;
  if (!d) { toast('Flugbuch ist noch nicht geladen.'); return; }
  const box = btn.closest('.volte-f'), lands = { ...(d.settings.lands || {}) };
  if (btn.dataset.clear) delete lands[id];
  else lands[id] = { dir: Number(box.querySelector('[data-volte=dir]').value), side: box.querySelector('[data-volte=side]').value };
  try { await lbSave('settings', { ...d.settings, lands }); toast(btn.dataset.clear ? 'Volte entfernt' : 'Volte gespeichert'); if (S.detailData?.site) renderSite(); }
  catch (e) { toast('Speichern fehlgeschlagen: ' + errTxt(e)); }
}
function profileHtml(prof) {
  if (!prof?.length) return '<p class="fine">Kein Windprofil verfügbar (Höhenmodell fehlt).</p>';
  const max = Math.max(40, ...prof.map(p => p[1]));
  return `<div class="profile" role="table" aria-label="Windprofil">${[...prof].reverse().map(p => `<div class="pr" role="row"><span>+${p[0]} m</span><span class="bar"><i class="${p[1] >= 40 ? 'hi' : ''}" style="width:${Math.round(p[1] / max * 100)}%"></i></span><b>${p[1]} ${arrow(p[2])} ${dirLabel(p[2])}</b></div>`).join('')}</div>`;
}
/* ---- Aufklappbare Bereiche: Titel und eine Zeile mit dem Wichtigsten, der Rest erst auf Wunsch.
   Was der Pilot auf- oder zugeklappt hat, bleibt beim Neuzeichnen (Stundenwechsel) und für den nächsten Startplatz so. */
const FOLD = new Map();
function fold(key, title, sum, body, o = {}) {
  const k = key + (o.lvl ? ':' + o.lvl : ''), open = FOLD.has(k) ? FOLD.get(k) : !!o.open;
  return `<details class="fold${o.lvl ? ' fold-' + o.lvl : ''}" data-fold="${k}" ${open ? 'open' : ''}><summary><span class="fold-t">${title}</span><span class="fold-s"${o.sumId ? ` id="${o.sumId}"` : ''}>${sum}</span></summary><div class="fold-b">${body}</div></details>`;
}
/** Eine Zeile, deren Daten gerade fehlen, verschwindet ganz statt «nicht verfügbar» zu zeigen. Der Grund bleibt in der Konsole. */
function foldWeg(el, was, e) {
  const d = el?.closest?.('details.fold');
  if (d) d.hidden = true;
  else if (el) el.innerHTML = '';
  console.warn(`${was} fehlt:`, errTxt(e));
}
document.addEventListener('toggle', e => { const d = e.target; if (d.dataset?.fold) FOLD.set(d.dataset.fold, d.open); }, true);
// weiches Aufklappen nur nach einem Tipp, nicht bei jedem Neuzeichnen
document.addEventListener('click', e => {
  const d = e.target.closest?.('details > summary')?.parentElement;
  if (!d || e.defaultPrevented || e.target.closest('a, button, input, select, textarea, label')) return;
  const opening = !d.open || !!d._closing;
  d.classList.toggle('fold-anim', opening && d.classList.contains('fold'));
  if (noMotion() || typeof d.animate !== 'function') return;          // dann klappt der Browser wie gewohnt
  // Die Höhe gleitet statt zu springen, auf und zu; ein zweiter Tipp unterwegs kehrt einfach um.
  e.preventDefault();
  const from = d.offsetHeight;
  d._fa?.cancel();
  let to;
  if (opening) { d.open = true; to = d.offsetHeight; }
  else { d.open = false; to = d.offsetHeight; d.open = true; }
  d._closing = !opening; d.style.overflow = 'hidden';
  const a = d._fa = d.animate({ height: [from + 'px', to + 'px'] }, { duration: Math.min(360, 200 + Math.abs(to - from) * .25), easing: 'cubic-bezier(.2,.7,.2,1)' });
  const end = fin => { if (d._fa !== a) return; d._fa = null; d._closing = false; d.style.overflow = ''; if (fin && !opening) d.open = false; };
  a.onfinish = () => end(true); a.oncancel = () => end(false);
});

/* ---- Flugtag-Wächter: «Heute fliege ich hier» (lib/watch.js) */
const WT = { list: [], devices: 0, to: 20 };
async function loadWatch() {
  try { const j = await (await fetch('/api/watch', { headers: { 'X-AFC-Client': clientId } })).json(); if (j.ok) Object.assign(WT, { list: j.watches, devices: j.devices, to: j.to ?? 20 }); } catch { /* offline */ }
}
const watching = id => WT.list.some(w => w.siteId === id);
function watchBtnHtml(id) {
  const on = watching(id);
  return `<div class="watch-row${on ? ' on' : ''}"><button class="btn ${on ? '' : 'sec'}" type="button" data-act="watch" data-id="${esc(id)}" aria-pressed="${on}">${on ? '✓ Wächter aktiv' : 'Heute fliege ich hier'}</button><span class="fine">${on ? `AFC meldet sich bis ${WT.to} Uhr sofort, wenn Böen, Föhn oder die Bewertung kippen. Nochmals tippen beendet den Wächter.` : 'AFC behält den Startplatz heute im Auge und meldet sich, wenn es kippt.'}</span></div>`;
}
function watchLineHtml() {
  const names = WT.list.map(w => siteById(w.siteId)).filter(Boolean);
  if (!names.length) return '';
  return `<div class="watch-line" role="status">Wächter aktiv: ${names.map(s => `<button type="button" class="linkbtn" data-act="site" data-id="${esc(s.id)}">${esc(s.name)}</button>`).join(', ')} <span class="fine">bis ${WT.to} Uhr</span></div>`;
}
async function toggleWatch(id) {
  const on = !watching(id);
  try {
    const r = await fetch('/api/watch', { method: 'POST', headers: { 'X-AFC-Client': clientId, 'Content-Type': 'application/json' }, body: JSON.stringify({ siteId: id, on, level: S.level }) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || 'Fehler ' + r.status);
    WT.list = j.watches; WT.devices = j.devices;
    toast(!on ? 'Wächter beendet' : j.devices ? 'Wächter aktiv. AFC meldet sich, wenn es kippt.' : 'Wächter aktiv, aber noch kein Gerät für Benachrichtigungen angemeldet (Einstellungen › Benachrichtigungen).');
    if (S.detailData?.site?.id === id) renderSite();
    if (S.tab === 'decide') renderDecide();
  } catch (err) { toast('Nicht geklappt: ' + errTxt(err)); }
}
/* ---- Webcams je Startplatz: Windfinder listet alle Webcams im Umkreis mit Entfernung und letzter Aufnahme */
const WF = slug => 'https://www.windfinder.com/webcams/' + slug;
const WEBCAMS = {
  area: {
    amisbuhl: ['Beatenberg', 'beatenberg_bern_switzerland'], niederhorn: ['Niederhorn', 'niederhorn_1920'], luegibruggli: ['Luegibrüggli', 'luegibrueggli'],
    'schynige-platte': ['Schynige Platte', 'schynige_platte_kamel_interlaken'], 'grindelwald-first': ['Grindelwald First', 'grindelwald_first'],
    grindelwald: ['Grindelwald First', 'grindelwald_first'], mannlichen: ['Wengernalp', 'wengernalp'], schilthorn: ['Schilthorn', 'schilthorn_2940_muerren'],
    niesen: ['Niesen', 'niesen_2280'], stockhorn: ['Stockhorn', 'stockhorn'], kandersteg: ['Allmenalp', 'allmenalp_kandersteg'],
    adelboden: ['Tschentenalp', 'tschentenalp'], frutigen: ['Frutigen', 'frutigen'], haslital: ['Planplatten', 'meiringen_planplatten_2240'],
    gstaad: ['Wispile', 'wispile_1900_saanen_gstaad']
  },
  site: { 'engstligen-1': ['Engstligenalp', 'engstligenalp'], 'engstligen-2': ['Engstligenalp', 'engstligenalp'], kuonisbergli: ['Adelboden', 'adelboden_boden'] }
};
/* ---- Live-Piloten (12.16): wer jetzt fliegt und wie es dort steigt (Server: lib/live.js, Quelle OGN).
   Geholt wird alle 30 s und nur, solange die App sichtbar ist und der Entscheid, die Karte oder ein Startplatz offen ist. */
const LIVE = { data: null, timer: null, layer: null, mk: new Map(), attr: false };
const liveOn = () => store.get('ov', {}).live !== false;
const liveWanted = () => !document.hidden && liveOn() && (S.tab === 'map' || S.tab === 'decide' || !!$('#siteDlg')?.open);
async function liveLoad() {
  clearTimeout(LIVE.timer);
  if (!liveWanted()) { liveDraw(); return; }
  try { const r = await fetch('/api/live?r=' + windReg(), { headers: { 'X-AFC-Client': clientId } }); const j = r.ok ? await r.json() : null; LIVE.data = j?.ok ? j : null; } catch { LIVE.data = null; }
  liveDraw(); liveText();
  for (const sc of [SKY.sc, PV.sc]) if (sc) lv3Data(sc);          // Live-Piloten im Himmelsbild und im Blick vom Start
  LIVE.timer = setTimeout(liveLoad, 30000);
}
const liveNum = v => (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v).toFixed(1).replace('.', ',');
const liveCls = c => (c == null ? 'flat' : c >= 0.5 ? 'up' : c <= -1.5 ? 'down' : 'flat');
const livePl = n => `${n} ${n === 1 ? 'Pilot' : 'Piloten'}`;
/** Eine Zeile zum Startplatz: wer in 5 km Umkreis fliegt und wie es zuletzt gestiegen ist. Leer, wenn niemand da ist. */
function liveSiteTxt(id) {
  const d = LIVE.data?.sites?.[id];
  if (!d) return '';
  const cl = d.climb != null ? `Steigen bis ${liveNum(d.climb)} m/s${d.climbMin > 3 ? ` (vor ${d.climbMin} min)` : ''}` : '';
  return d.n ? `<i class="live-dot"></i><b>Jetzt in der Luft:</b> ${livePl(d.n)} bis ${d.top} m${cl ? ' · ' + cl : ''}` : cl ? `<i class="live-dot old"></i>Vor ${d.climbMin} min stieg es hier mit ${liveNum(d.climb)} m/s` : '';
}
function liveAllTxt() {
  const d = LIVE.data, n = d?.pilots?.length || 0;
  if (!n) return '';
  const best = d.spots.filter(q => q.min <= 15).reduce((a, q) => (!a || q.climb > a.climb ? q : a), null);
  return `<i class="live-dot"></i><b>${livePl(n)}</b> jetzt in der Luft${best ? ` · bestes Steigen ${liveNum(best.climb)} m/s` : ''}`;
}
const liveSiteHtml = id => `<p class="live-line" data-live="${esc(id)}"${liveSiteTxt(id) ? '' : ' hidden'}>${liveSiteTxt(id)}</p>`;
const liveAllHtml = () => `<button type="button" class="live-line live-all" data-act="tab" data-tab="map" data-live="*"${liveAllTxt() ? '' : ' hidden'}>${liveAllTxt()}</button>`;
function liveText() {
  $$('[data-live]').forEach(el => { const t = el.dataset.live === '*' ? (isToday() ? liveAllTxt() : '') : liveSiteTxt(el.dataset.live); el.innerHTML = t; el.hidden = !t; });
}
/** Karte: jeder Pilot als kleiner Schirm in Flugrichtung mit seinem Steigen, dazu die Steigpunkte der letzten 40 Minuten. */
function liveDraw() {
  if (!M.map || typeof L === 'undefined') return;
  const d = liveOn() && onMap() ? LIVE.data : null;
  if (!d) { if (LIVE.layer) M.map.removeLayer(LIVE.layer); LIVE.layer = null; LIVE.mk.clear(); return; }
  if (!LIVE.layer) { LIVE.layer = L.layerGroup().addTo(M.map); LIVE.mk.clear(); }
  if (!LIVE.attr) { M.map.attributionControl?.addAttribution('Live-Piloten: <a href="https://www.glidernet.org" target="_blank" rel="noopener">OGN</a>'); LIVE.attr = true; }
  const seen = new Set();
  const put = (key, ll, icon, z, tip) => {
    seen.add(key);
    let m = LIVE.mk.get(key);
    if (m) { m.setLatLng(ll); m.setIcon(icon); } else { m = L.marker(ll, { icon, zIndexOffset: z, keyboard: false }).addTo(LIVE.layer); LIVE.mk.set(key, m); }
    m.off('click').on('click', () => { mapMsg(tip); clearTimeout(LIVE.msgT); LIVE.msgT = setTimeout(() => mapMsg(''), 6000); });
  };
  for (const q of d.spots) put('s' + q.lat + q.lon, [q.lat, q.lon], L.divIcon({ className: '', iconSize: [46, 46], iconAnchor: [23, 23], html: `<div class="lv-spot${q.min > 15 ? ' old' : ''}" style="--o:${Math.max(.3, 1 - q.min / 45).toFixed(2)}"><b>${liveNum(q.climb).replace('+', '')}</b></div>` }), 300,
    `Hier stieg es ${q.min <= 1 ? 'gerade' : 'vor ' + q.min + ' min'} mit ${liveNum(q.climb)} m/s bis ${q.top} m${q.n > 1 ? ` (${q.n} Piloten)` : ''}.`);
  for (const p of d.pilots) put('p' + p.k, [p.lat, p.lon], L.divIcon({ className: '', iconSize: [54, 30], iconAnchor: [15, 15], html: `<div class="lv lv-${liveCls(p.climb)}"><svg viewBox="0 0 24 24" style="transform:rotate(${Math.round(p.track ?? 0)}deg)" aria-hidden="true"><path d="M12 3l7 17-7-4-7 4z"/></svg>${p.climb != null ? `<b>${liveNum(p.climb)}</b>` : ''}</div>` }), 900,
    liveTip(p));
  for (const [k, m] of LIVE.mk) if (!seen.has(k)) { LIVE.layer.removeLayer(m); LIVE.mk.delete(k); }
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) liveLoad(); });

/* Bahn-Hinweis (12.23): fährt die Bahn zum Startplatz? Nur eine Bemerkung, zählt nie zum Score (Lars, 8.12.2026).
   Quelle: Fahrpläne der Betreiber, Jungfraubahnen live (lib/bahnen.js). */
const BAHN = { sites: store.get('bahn')?.sites || {}, at: 0, checked: store.get('bahn')?.checked || null };
async function bahnLoad(force) {
  if (!force && Date.now() - BAHN.at < 20 * 60000) return;
  BAHN.at = Date.now();
  try {
    const r = await fetch('/api/bahnen', { cache: 'no-cache' });
    if (!r.ok) return;
    const j = await r.json();
    if (!j.ok) return;
    BAHN.sites = j.sites || {}; BAHN.checked = j.checked || null;
    store.set('bahn', { sites: BAHN.sites, checked: BAHN.checked, at: Date.now() });
    render();
    if ($('#siteDlg')?.open && S.detailData) renderSite();
  } catch { /* ohne Empfang bleibt der letzte Stand */ }
}
/** Bahn-Zustand eines Startplatzes am gewählten Tag: { k: 'offen' | 'zu' | 'unbekannt', txt, ... } oder null. */
const bahnDay = (id, d = S.day) => BAHN.sites[id]?.days?.[S.plan?.dates?.[d]] || null;
const BAHN_SVG = '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M3 4l18-2M12 3v4" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><rect x="6" y="7" width="12" height="11" rx="2.5" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M6 12h12M9 18v2M15 18v2" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>';
/** Kleines Zeichen in Listen, nur wenn die Bahn zu ist. */
const bahnTag = id => (bahnDay(id)?.k === 'zu' ? ' · <span class="bahn-tag">Bahn zu</span>' : '');
/** Bemerkung im Startplatz: geschlossen gut sichtbar, offen und unbekannt ruhig. */
function bahnNoteHtml(id) {
  const b = BAHN.sites[id], x = bahnDay(id);
  if (!b || !x) return '';
  const op = b.b?.[0]?.betreiber || 'Betreiber';
  const link = b.b?.[0]?.url ? ` <a href="${esc(b.b[0].url)}" target="_blank" rel="noopener">${x.k === 'unbekannt' ? 'Auf der Seite der Bahn prüfen' : 'Seite der Bahn'}</a>` : '';
  const src = x.live ? `${isToday() ? 'Live' : 'Fahrplan'} von den ${esc(op)}.` : x.k === 'unbekannt' ? '' : BAHN.checked ? `Fahrplan ${esc(op)}, Stand ${BAHN.checked.slice(8)}.${BAHN.checked.slice(5, 7)}.` : '';
  const weg = b.weg && x.k !== 'zu' ? ` Danach ${esc(b.weg)}.` : '';
  return `<p class="bahn-note${x.k === 'zu' ? ' zu' : ''}" role="note">${BAHN_SVG}<span>${esc(x.txt)}${/[.!?]$/.test(x.txt) || !(x.k === 'zu' || weg) ? '' : '.'}${x.k === 'zu' ? ' Der Score bleibt gleich, er bewertet nur das Wetter.' : ''}${weg}<small>${src}${link}</small></span></p>`;
}

/* Webcam-Check (12.14): eine Webcam je Startplatz für alle. Das Bild steht direkt unter den Zahlen, antippen vergrössert es. */
const CAMS = { map: {}, at: 0 };
async function camsLoad(force) {
  if (!force && Date.now() - CAMS.at < 10 * 60000) return;
  CAMS.at = Date.now();
  try { const r = await fetch('/api/cams', { headers: { 'X-AFC-Client': clientId } }); if (r.ok) { CAMS.map = (await r.json()).cams || {}; if ($('#siteDlg')?.open && S.detailData && !$('#camImg')) renderSite(); } } catch { /* ohne Empfang bleibt der letzte Stand */ }
}
const camOf = id => { const mine = LB.data?.settings?.cams?.[id], sh = CAMS.map[id]; return mine ? { u: mine, mine: true } : sh ? sh : null; };
function camFigHtml(s) {
  const c = camOf(s.id);
  return c ? `<figure class="cam-img${store.get('camBig') ? ' big' : ''}" id="camImg" data-u="${esc(c.u)}" data-by="${esc(c.mine ? '' : c.by || '')}" hidden><button type="button" data-act="cambig" aria-label="Webcam-Bild grösser oder kleiner"><img alt="Webcam ${esc(nmFull(s))}"></button><figcaption class="fine"></figcaption></figure>` : '';
}
function webcamHtml(s) {
  const w = WEBCAMS.site[s.id] || WEBCAMS.area[s.area], c = camOf(s.id), can = !c || c.mine || c.own;
  const links = [c && `<a href="${esc(c.u)}" target="_blank" rel="noopener">Webcam öffnen</a>`, w && `<a href="${WF(w[1])}" target="_blank" rel="noopener">Webcams ${esc(w[0])}</a>`].filter(Boolean);
  return `<p class="cam-row"><b>Webcam:</b> ${links.length ? links.join(' · ') : '<span class="fine">noch keine hinterlegt</span>'} ${can ? `<button type="button" class="linkbtn fine" data-act="camset" data-id="${esc(s.id)}">${c ? 'ändern' : 'für alle hinterlegen'}</button>` : ''}${c && !c.mine && (c.geo || can) && ffCan() ? ` <button type="button" class="linkbtn fine" data-act="cam3d" data-id="${esc(s.id)}">${c.geo ? 'In 3D ansehen' : 'In 3D ausrichten'}</button>` : ''}</p>`;
}
/** Webcam als Bild zeigen, wenn die Adresse ein Bild liefert (über den eigenen Server, mit Uhrzeit). Zwei Minuten gemerkt, damit das Bild beim Stundenwechsel nicht flackert. */
const CAMURL = new Map();
function camShow(fig, hit) {
  fig.querySelector('img').src = hit.obj;
  const age = hit.at ? ageMin(hit.at) : null, by = fig.dataset.by;
  fig.querySelector('figcaption').innerHTML = [hit.at ? `Webcam ${esc(whenTxt(hit.at))}${age > 30 ? ' · <b>' + ageTxt(age) + ', eventuell veraltet</b>' : ''}` : 'Webcam', by ? 'von ' + esc(by) : ''].filter(Boolean).join(' · ');
  fig.hidden = false;
}
async function fillCam(s) {
  camsLoad();
  const fig = $('#camImg');
  if (!fig) return;
  const u = fig.dataset.u, hit = CAMURL.get(u);
  if (hit) camShow(fig, hit);
  if (hit && Date.now() - hit.t < 2 * 60000) return;
  try {
    const r = await fetch('/api/camimg?u=' + encodeURIComponent(u), { cache: 'no-store' });
    if (!r.ok) return;   // keine Bildadresse: es bleibt beim Link
    const blob = await r.blob(), at = r.headers.get('X-AFC-Image-Time');
    if (hit) URL.revokeObjectURL(hit.obj);
    const now = { obj: URL.createObjectURL(blob), at, t: Date.now() }; CAMURL.set(u, now);
    const f2 = $('#camImg');
    if (f2 && f2.dataset.u === u) camShow(f2, now);
  } catch { /* Link bleibt */ }
}
async function camSet(id) {
  const c = camOf(id);
  const v = prompt('Adresse der Webcam für diesen Startplatz (beginnt mit https://). Alle in der Gruppe sehen sie dann. Am besten die Adresse des Bildes: im Browser lange auf das Webcam-Bild drücken und «Bildadresse kopieren» wählen. Dann zeigt AFC das Bild direkt an. Leer lassen zum Entfernen.', c?.u || '');
  if (v === null) return;
  const u = v.trim() ? LG().httpsUrl(v) : '';
  if (v.trim() && !u) { toast('Bitte eine Adresse mit https:// eingeben.'); return; }
  try {
    const j = await jsonPost('/api/cams', { id, u }, 'PUT');
    CAMS.map = j.cams || {}; CAMS.at = Date.now();
    // eine früher nur für sich gespeicherte Adresse würde die gemeinsame verdecken
    const d = LB.data;
    if (d?.settings?.cams?.[id]) { const cams = { ...d.settings.cams }; delete cams[id]; await lbSave('settings', { ...d.settings, cams }).catch(() => {}); }
    toast(u ? 'Webcam für alle gespeichert' : 'Webcam entfernt');
    if (S.detailData?.site?.id === id) renderSite();
  } catch (err) { toast('Nicht gespeichert: ' + errTxt(err)); }
}
function renderSite(fresh = false) {
  const d = S.detailData, day = d.days[S.day];
  const s = d.site, hrs = day?.hours || [];
  const hr = hrs.find(h => h.h === S.hour) || hrs[0];
  const scores = Array(16).fill(null);
  for (const h of hrs) scores[h.h - S.plan.h0] = h.score;
  const fav = S.fav.has(s.id);
  const c = hr ? cls(hr.score) : 'none';
  const nc = d.nowcast;
  const ringFrom = fresh ? 0 : S.ringPrev ?? 0;
  const kvPrev = fresh ? null : numSnap($('#siteDlg'));
  S.ringPrev = num(hr?.score) ? hr.score : 0;
  const tile = (act, label, icon, title) => `<button class="act-tile" type="button" data-act="${act}" data-id="${esc(s.id)}"${title ? ` title="${title}"` : ''}><svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">${icon}</svg><span>${label}</span></button>`;
  const actionsHtml = `<div class="site-acts">
      <div class="act-tiles">
        ${miniOk() ? '' : tile('site3d', '3D', '<path d="M2 19l6.5-11 4 6.5 2.5-3.5L22 19z" fill="currentColor"/>', 'Startplatz in 3D ansehen')}
        ${miniOk() ? tile('pview', 'Am Start', '<path d="M4 8.5h3l1.6-2.2h6.8L17 8.5h3v10H4z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><circle cx="12" cy="13.3" r="3.2" fill="none" stroke="currentColor" stroke-width="2"/>', 'Blick vom Startplatz wie eine Webcam, jetzt oder zur gewählten Stunde') : ''}
        ${SPL.ids.has(s.id) && ffCan() ? tile('splat', 'Fotoecht', '<circle cx="12" cy="6" r="2.6" fill="currentColor"/><path d="M12 9.5v6M8 21l4-5.5 4 5.5M7.5 12.5h9" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>', 'Fotoecht am Startplatz stehen') : ''}
        ${tile('brief', 'Briefing', '<path d="M8 5.2v13.6a.8.8 0 0 0 1.2.7l11-6.8a.8.8 0 0 0 0-1.4l-11-6.8A.8.8 0 0 0 8 5.2z" fill="currentColor"/>', 'Briefing als kurzer Film')}
        ${tile('showmap', 'Karte', '<path d="M12 21s-6.5-6.2-6.5-11a6.5 6.5 0 0 1 13 0c0 4.8-6.5 11-6.5 11z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><circle cx="12" cy="10" r="2.3" fill="currentColor"/>', 'Auf der Karte zeigen')}
        ${tile('report', 'Flug melden', '<path d="M12 5v14M5 12h14" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/>', 'Flug an diesem Startplatz melden')}
        <span class="act-tile act-fav">${starBtn(s.id)}<span aria-hidden="true">${fav ? 'Gemerkt' : 'Merken'}</span></span>
      </div>
      ${S.day === 0 ? watchBtnHtml(s.id) : ''}
      ${(siteById(s.id)?.notes || []).length ? `<ul class="site-notes">${siteById(s.id).notes.map(n => `<li>${esc(n)}</li>`).join('')}</ul>` : ''}
      ${groupLineFor(s.id)}
      ${ME.user && isToday() ? `<p class="nofly-l"><button class="linkbtn" type="button" data-act="nofly" data-id="${esc(s.id)}">Heute hier nicht gestartet?</button> <button class="linkbtn" type="button" data-act="feedback" data-v="forecast">Prognose stimmte nicht?</button></p>` : ''}
      ${webcamHtml(s)}
    </div>`;
  // Nur das Nötigste zuerst (Lars, 15.11.2026): Ring, Entscheid, eine Zeile, die wichtigsten Zahlen; Gründe und Details in Falten
  // Persönlicher Score (lib/personal.js): Sätze «Für dich: …» als eigener Punkt oben in «Warum dieser Score»
  const persWhy = (hr?.reasons || []).filter(x => x.startsWith('Für dich: ')).map(x => ({ k: 'Für dich', lvl: /ohne Abzug|kleinem Abzug|noch kein K\.-o\.|zählt mehr/.test(x) ? 'ok' : 'warn', t: x.slice(10, 11).toUpperCase() + x.slice(11) }));
  const persHard = (hr?.hard || []).filter(x => /persönlichen Grenze/.test(x)).map(x => ({ k: 'Für dich', lvl: 'danger', t: x.replace(/^K\.-o\.: /, '') }));
  const whyList = hr?.why?.length ? [...persHard, ...persWhy, ...hr.why, (h => (h && d.personal ? { ...h, t: h.t.replace(/\((vorsichtige|normale|erfahrene) Grenzen\)/, '(deine persönlichen Grenzen)') } : h))(P()?.pilotHint({ ...store.get('pilot', {}), maxWind: ME.profile?.maxWind, maxGust: ME.profile?.maxGust }, hr))].filter(Boolean).map((f, i) => [f, i]).sort((a, b) => (WHY_ORDER[a[0].lvl] ?? 3) - (WHY_ORDER[b[0].lvl] ?? 3) || a[1] - b[1]).map(([f]) => f) : [];
  const worst = whyList.find(f => f.lvl !== 'ok'), nWarn = whyList.filter(f => f.lvl !== 'ok').length;
  const headLine = hr ? (hr.cap != null ? `Gedeckelt auf ${hr.cap}: ${worst ? esc(worst.k) : 'K.-o.-Kriterium'}` : worst ? `Beachten: ${esc(worst.k)}${nWarn > 1 ? ` und ${nWarn - 1} weitere${nWarn > 2 ? '' : 's'}` : ''}` : 'Alles im grünen Bereich') : '';
  const detailHtml = hr ? `
    <div class="hr-detail">
      <div class="hr-head">${ringHtml(hr.score, ringFrom)}<div><h3>${hr.h}–${hr.h + 1} Uhr: ${DECISION[c]}</h3><p class="fine hr-line${worst ? ' warn' : ''}" style="margin:0">${headLine}</p>${persLine(d, hr)}${fehlerLine()}</div></div>
      <div class="kv-mini">
        <span><b><span data-cu="k:speed">${hr.speed ?? '–'}</span> ${arrow(hr.dir)}</b><small>Wind ${dirLabel(hr.dir)}</small></span>
        <span><b data-cu="k:gust">${hr.gust ?? '–'}</b><small>Böen</small></span>
        <span><b>${basisTxt(hr.cloudBase, hr.cloud, true)}</b><small>${num(hr.cloud) && hr.cloud <= 10 ? "Basis" : "Basis m"}</small></span>
        <span><b>${hr.pop ?? '–'}%</b><small>Regen</small></span>
      </div>
      ${S.day === 0 ? liveSiteHtml(s.id) : ''}
      ${camFigHtml(s)}
      ${actionsHtml}
    </div>` : `<div class="empty">Für diesen Tag gibt es keine Bewertung.</div>${actionsHtml}`;
  const whyHtml = whyList.length ? `<ul class="why">${whyList.map(f => `<li class="why-${f.lvl}"><span class="why-i" aria-label="${f.lvl === 'ok' ? 'in Ordnung' : f.lvl === 'warn' ? 'beachten' : 'nicht fliegbar'}">${f.lvl === 'ok' ? '✓' : f.lvl === 'warn' ? '!' : '✕'}</span><b>${esc(f.k)}</b><span>${esc(f.t)}</span></li>`).join('')}</ul>` : '';
  const reasonsFold = hr ? fold('reasons', 'Warum dieser Score', hr.hard.length ? (hr.hard.length === 1 ? '1 K.-o.-Kriterium' : `${hr.hard.length} K.-o.-Kriterien`) : nWarn ? (nWarn === 1 ? '1 Punkt beachten' : `${nWarn} Punkte beachten`) : `${whyList.length || 'alle'} Punkte geprüft, alles gut`,
    `${whyHtml}${hr.hard.length ? `<ul class="ko">${hr.hard.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}${hr.reasons.filter(x => !x.startsWith('Für dich: ')).length ? `<ul class="rs">${hr.reasons.filter(x => !x.startsWith('Für dich: ')).map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}`) : '';
  const windFold = hr ? fold('windkv', 'Wind und Wolken', `${hr.speed ?? '–'} km/h aus ${dirLabel(hr.dir)}, Böen ${hr.gust ?? '–'}${hr.sky ? ', ' + SKY_T[hr.sky].toLowerCase() : ''}`, `<div class="kv">
        <div class="kv-wind"><b>${hr.speed ?? '–'} ${arrow(hr.dir)}</b><span>Wind km/h aus ${dirLabel(hr.dir)} (${hr.dir ?? '–'}°)</span>${sockHtml(hr.speed, hr.gust)}</div>
        <div><b>${hr.gust ?? '–'}</b><span>Böen km/h</span></div>
        <div><b>${basisTxt(hr.cloudBase, hr.cloud)}</b><span>Wolkenbasis${ueberStart(hr.cloudMargin, hr.cloud) ? ', ' + ueberStart(hr.cloudMargin, hr.cloud) : ''}</span></div>
        <div><b>${hr.pop ?? '–'} %</b><span>Regenrisiko</span></div>
        ${hr.sky ? `<div class="kv-sky"><b>${skyIcon({ k: hr.sky, cloud: hr.cloud }, 30, true)}</b><span>${SKY_T[hr.sky]}${hr.cloud != null ? ', Bewölkung ' + hr.cloud + ' %' : ''}. Nur zur Info, zählt nicht zum Score</span></div>` : ''}
      </div>`) : '';
  const proFold = hr ? fold('pro', 'Für Profis', 'Windprofil, Thermik, Scherung, Modelle', `
      <div class="kv">
        <div><b>${hr.head ?? '–'} / ${hr.tail ?? '–'}</b><span>Gegenwind / Rückenwind${hr.wd != null ? ', ' + hr.wd + '° neben dem Hang' : ''}</span></div>
        <div><b>${hr.cape ?? '–'}</b><span>CAPE J/kg (Gewitterenergie)</span></div>
        <div><b>${hr.thermal}</b><span>Thermikindex (0–100)</span></div>
        ${hr.thermalTop != null ? `<div><b>${hr.thermalTop} m</b><span>Thermik bis${hr.topMargin != null ? ' (' + (hr.topMargin >= 0 ? '+' : '') + hr.topMargin + ' m über Start)' : ''}${hr.wstar ? ', Steigen ca. ' + hr.wstar.toFixed(1) + ' m/s' : ''}${hr.inversion ? ', Inversion ab ' + hr.inversion + ' m' : ''}</span></div>` : ''}
        <div><b>${hr.valley ? hr.valley[0] + ' / ' + hr.valley[1] : '–'}</b><span>Landewind Wind / Böen km/h</span></div>
        <div><b>${hr.shear ?? '–'}</b><span>Scherung 500 m über Start km/h</span></div>
        ${hr.spread != null ? `<div><b>${hr.spread}</b><span>Modell-Unterschied km/h (ICON gegen ECMWF${hr.spread >= 10 ? ', unsicher' : ''})</span></div>` : ''}
        ${hr.ens ? `<div><b>${hr.ens.g[0]}–${hr.ens.g[1]}</b><span>Böen km/h in 8 von 10 der ${hr.ens.n} Wettervarianten</span></div>` : ''}
      </div>
      <h3 style="font:700 18px var(--f-num);margin:10px 0 4px">Wind über dem Startplatz</h3>
      ${profileHtml(hr.prof)}`, { open: !!store.get('proOpen') }) : '';
  const table = hrs.length ? `<div class="hours-tbl"><table><thead><tr><th>Uhr</th><th><span class="sr">Wetter</span></th><th>Score</th><th>Wind</th><th>Böen</th><th>Dir.</th><th>Basis</th><th>Regen</th></tr></thead><tbody>${hrs.map(h => `<tr class="${h.h === hr?.h ? 'sel' : ''}" data-act="hour" data-h="${h.h}" tabindex="0"><td>${h.h}</td><td>${skyIcon(h.sky ? { k: h.sky, cloud: h.cloud } : null, 22)}</td><td><b class="mini-pill s-${cls(h.score)}" style="display:inline-block">${h.score}</b></td><td>${h.speed ?? '–'}</td><td>${h.gust ?? '–'}</td><td>${arrow(h.dir)} ${dirLabel(h.dir)}</td><td>${basisTxt(h.cloudBase, h.cloud, true)}</td><td>${h.pop ?? '–'} %</td></tr>`).join('')}</tbody></table></div>` : '';
  dlg('#siteDlg', `<div class="dlg-in">
    <div class="dlg-h"><div><h2 id="siteDlgT">${esc(nm(s))}</h2><p class="fine" style="margin:2px 0 0">${siteArea(s) && siteArea(s).name !== nm(s) ? esc(siteArea(s).name) + ' · ' : ''}${s.alt} m · Ausrichtung ${esc(aspectText(s))}${s.status ? ' · ' + esc(s.status) : ''}</p></div><button class="x-btn" type="button" data-act="closesite" aria-label="Schliessen">×</button></div>
    ${bahnNoteHtml(s.id)}
    ${d._savedAt ? `<div class="saved-note" role="status"><b>Kein Empfang: gespeicherter Stand von ${esc(whenTxt(d._savedAt))}.</b> Nicht für den Startentscheid verwenden, Wind vor Ort prüfen.</div>` : ''}
    ${miniHtml(s)}
    <div><strong>${dayName(S.day)}</strong>${(() => { const sk = siteById(s.id)?.days?.[S.day]?.sky; return sk ? ` ${skyIcon(sk, 20, true)} <span class="fine-i">${esc(sk.t)}</span>` : ''; })()} · <strong>${winText(day?.best)}</strong></div>
    ${ribbon(scores, day?.best, { big: true, btn: true, sel: hr?.h, axis: true, now: nowHourToday() })}
    ${detailHtml}
    <div class="folds">
    ${reasonsFold}
    ${windFold}
    ${hr ? fold('ens', 'Wie sicher', 'wird geladen …', '<div id="ensNear"><p class="fine" style="margin:0">Wettervarianten werden geladen …</p></div>', { sumId: 'ensSum' }) : ''}
    ${hr ? fold('ich', 'Thermiksäule', 'wird geladen …', '<div id="ichNear"><p class="fine" style="margin:0">Thermiksäule von MeteoSchweiz wird geladen …</p></div>', { sumId: 'ichSum' }) : ''}
    ${landingHtml(s, hr)}
    ${fold('obst', 'Kabel und Hindernisse', 'wird geprüft …', '<div id="obstNear"><p class="fine" style="margin:0">Hindernisdaten werden geprüft …</p></div>', { sumId: 'obstSum' })}
    ${S.day === 0 && !d._savedAt && ME.src?.radar !== false ? fold('radar', 'Regen und Gewitter jetzt', 'wird geprüft …', '<div id="radarNear"><p class="fine" style="margin:0">Regenradar wird geprüft …</p></div>', { sumId: 'radarSum' }) : ''}
    ${plSiteFold(s.id)}
    ${table ? fold('hours', 'Alle Stunden', `${hrs[0].h} bis ${hrs.at(-1).h + 1} Uhr: Score, Wind, Böen, Basis, Regen`, table) : ''}
    ${fold('nowcast', 'Messung gegen Prognose', nc ? `${esc(nc.name)}: ${nc.obs} km/h gemessen, ${nc.fc} vorhergesagt` : 'keine passende Station in der Nähe', nc ? `<p style="margin:0">${esc(nc.name)} (${nc.dist} km, ${nc.altDiff >= 0 ? '+' : ''}${nc.altDiff} m Höhe) misst <b>${nc.obs} km/h</b> aus ${dirLabel(nc.obsDir)}; die Prognose sagte <b>${nc.fc} km/h</b> aus ${dirLabel(nc.fcDir)}. Abweichung ${nc.bias >= 0 ? '+' : ''}${nc.bias} km/h, in den nächsten 2 bis 3 Stunden eingerechnet. Messung ${ageTxt(ageMin(nc.at, nc.ageMin)).replace('vor ', '')} alt.</p>` : '<p class="fine" style="margin:0">Keine passende Station in der Nähe (höchstens 15 km und 600 m Höhenunterschied). Es gilt die reine Prognose.</p>')}
    ${proFold}
    </div>
  </div>`);
  $('#siteDlg .dlg-in')?.classList.toggle('fresh', fresh);
  miniMount(hr);
  if (!(fresh && flowLand($('#siteDlg .ring b'), hr?.score))) countUp($('#siteDlg .ring b'), ringFrom, hr?.score, SCRUB.on && SCRUB.moved ? 160 : 600);
  if (kvPrev) morphNums($('#siteDlg'), kvPrev, SCRUB.moved && SCRUB.on ? 140 : 380);
  if (S.day === 0 && !d._savedAt) fillRadarNear(s);
  fillObstNear(s);
  plFillSite(s.id);
  if (hr && day?.date) { fillIch(s, day.date, hr.h, hr); fillEns(s, day.date, hr.h, hrs.map(h => h.h)); }
  fillCam(s);
  if (fresh) liveLoad();
}
/** Persönlicher Score: «Für dich 76, nach Stufe 68» (tippen öffnet die Erklärung im Profil). */
function persLine(d, hr) {
  if (!d?.personal || !hr) return '';
  const diff = num(hr.base) && hr.base !== hr.score;
  return `<p class="pers-line"><button type="button" class="pers-chip" data-act="persinfo">für dich angepasst</button>${diff ? `<span class="fine"> nach Stufe allein wären es ${hr.base}${d.personal.newSite ? ', hier noch nie gestartet' : ''}</span>` : `<span class="fine"> gleich wie nach Stufe allein${d.personal.newSite ? ', hier noch nie gestartet' : ''}</span>`}</p>`;
}
function reportForm(id) {
  const s = siteById(id);
  const best = s?.days[0]?.best;
  dlg('#msgDlg', `<form class="dlg-in" id="repForm"><div class="dlg-h"><h2 id="msgDlgT">Flug melden</h2><button class="x-btn" type="button" data-act="closemsg" aria-label="Schliessen">×</button></div>
    <p>${esc(s.name)}</p>
    <label class="chk"><input type="checkbox" name="launched" checked><span>Ich bin gestartet</span></label>
    <div class="fld"><span id="qL">Wie war der Flug?</span><div class="stars" role="radiogroup" aria-labelledby="qL">${[1, 2, 3, 4, 5].map(n => `<label><input type="radio" name="quality" value="${n}" ${n === 3 ? 'checked' : ''}><span>${n}</span></label>`).join('')}</div><span class="fine">1 = schlecht, 5 = ausgezeichnet</span></div>
    <label class="fld"><span>Notiz (optional, höchstens 280 Zeichen)</span><textarea name="note" maxlength="280" rows="3"></textarea></label>
    <div id="repErr" class="fine" role="alert"></div>
    <div class="btn-row"><button class="btn sec" type="button" data-act="closemsg">Abbrechen</button><button class="btn" type="submit">Melden</button></div></form>`);
  $('#repForm').addEventListener('submit', async e => {
    e.preventDefault();
    const f = new FormData(e.target);
    const body = { siteId: id, launchTime: new Date().toISOString(), launched: f.get('launched') === 'on', quality: Number(f.get('quality')), afcScore: best?.score ?? null, afcDecision: best?.decision?.label || '', note: f.get('note') || '' };
    try {
      const r = await fetch('/api/flight-report', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-AFC-Client': clientId }, body: JSON.stringify(body) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || `Fehler ${r.status}`);
      const log = store.get('log', []); log.push({ siteId: id, name: s.name, launchTime: body.launchTime, launched: body.launched, quality: body.quality, afcScore: body.afcScore, note: body.note }); store.set('log', log.slice(-200));
      closeDlg($('#msgDlg')); toast('Danke, Flug gemeldet');
    } catch (err) { $('#repErr').textContent = 'Nicht gemeldet: ' + errTxt(err); }
  });
}
