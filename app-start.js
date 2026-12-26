/* AFC – App, Teil «start» (aus app.js aufgeteilt am 22.12.2026; Ladereihenfolge in index.html). */
'use strict';

/* ---------------------------------------------------------------- Start */
/** Auftakt beim Öffnen: ein Schirm gleitet über den Grat ins AFC-Logo, während die Prognose lädt. Einmal pro Tag in voller
    Länge, sonst blendet der Vorhang sofort weich aus (wie der Startbildschirm einer App). Läuft in CSS, damit er schon vor
    dem Skript zu sehen ist; ohne Skript blendet er nach 6 s von selbst aus. */
let openerUntil = 0;
function opener() {
  const o = $('#opener');
  if (!o) return;
  const day = todayKey(), seen = store.get('openDay') === day;
  store.set('openDay', day);
  const out = wait => { openerUntil = performance.now() + wait + 600; setTimeout(() => { o.classList.add('op-out'); setTimeout(() => o.remove(), 650); }, wait); };
  if (seen || noMotion()) out(0); else { out(Math.max(0, 2700 - performance.now())); INTRO3D.want = true; }
}
/* ---- Anflug ins Tal (Motion): beim ersten Öffnen des Tages fliegt die Kamera nach dem Auftakt in gut zwei Sekunden
   aus der Höhe zum besten Startplatz, der Wind zieht als leuchtender Strom mit, dann landet der Blick auf der Tagesaussage.
   Antippen überspringt. Nicht im Ruhig-Modus und nur, wenn Gelände und Prognose schnell genug da sind. */
const INTRO3D = { want: false, done: false };
async function introFlight() {
  if (!INTRO3D.want || INTRO3D.done || calmOn() || !window.AFC3D?.supported() || !window.AFCMotion) return;
  INTRO3D.done = true;
  const t0 = performance.now();
  while (!S.plan && performance.now() - t0 < 4000) await new Promise(r => setTimeout(r, 120));
  const top = S.plan?.days?.[S.day]?.top, s = top && siteById(top.siteId);
  if (!s || document.hidden || $('#msgDlg')?.open || $('#siteDlg')?.open || S.tab !== 'decide') return;
  let g = null, d = null;
  regTo(s.lat, s.lon);
  try { g = await Promise.race([thermalGrid(), new Promise(r => setTimeout(() => r(null), 6000))]); } catch { g = null; }
  if (!g) return;
  try { d = await Promise.race([thermalData(filmIso(S.plan.dates[S.day], Math.min(17, Math.max(10, top.best.from || 12)))), new Promise(r => setTimeout(() => r(null), 3000))]); } catch { d = null; }
  if ($('#msgDlg')?.open || $('#siteDlg')?.open) return;
  const host = document.createElement('div'); host.className = 'intro3d'; host.setAttribute('aria-hidden', 'true');
  host.innerHTML = '<div class="intro3d-stage"></div><p class="intro3d-t"><small>Bester Start</small><b></b></p>';
  host.querySelector('b').textContent = nm(s) + (num(top.best.score) ? ' · ' + top.best.score : '');
  document.body.appendChild(host);
  let sc;
  try {
    const R = 9000;
    sc = new AFC3D.Scene(host.firstChild, g, { interactive: false });
    sc.still = false; sc.cloudsOn = false; sc.glow = sc._glow = MO.glow ? 1 : 0; sc.dusk = duskK();
    sc.setArea({ lat: s.lat, lon: s.lon, radius: R, n: 121 });
    if (d?.sunPos) sc.setSun(d.sunPos);
    if (d) sc.setStreaks('wind', AFCMotion.wind(sc, windSampler(d), { n: windBudget(0.6), glow: MO.glow }));
    const face = num(s.aspects?.[0]) ? s.aspects[0] : 180, az = (face + 162) % 360, alt = sc.ground(s.lat, s.lon);
    sc.flyTo({ lat: s.lat, lon: s.lon, alt, az: az - 120, el: 72, dist: R * 3.4 }, 0);
    sc.setMarkers([{ id: 's', lat: s.lat, lon: s.lon, cls: 'top', html: `<span class="v3d-pin s-${cls(top.best.score)}">${num(top.best.score) ? top.best.score : ''}</span>` }]);
    requestAnimationFrame(() => host.classList.add('on'));
    sc.flyTo({ lat: s.lat, lon: s.lon, alt: alt - 150, az, el: 24, dist: R * 0.95 }, 3300);
  } catch { host.remove(); return; }
  let gone = false;
  const end = () => { if (gone) return; gone = true; host.classList.add('out'); setTimeout(() => { sc?.destroy(); host.remove(); }, 520); };
  host.addEventListener('pointerdown', end, { once: true });
  setTimeout(() => host.classList.add('label'), 2300);
  setTimeout(end, 4600);
}

(async function init() {
  opener();
  const t = store.get('tab') === 'day' ? 'go' : store.get('tab');   // «Flugtag» heisst jetzt «AFC Go»
  if (['settings', 'decide', 'map', 'learn', 'go', 'book', 'group', 'profile'].includes(t)) { S.tab = t === 'map' && RUHIG() ? 'decide' : t; if (t === 'map' && RUHIG()) sheetSnap(0, true); }   // «lage» gibt es nicht mehr: dann Entscheid
  applyTheme();
  renderMe();
  // Wer schon angemeldet war, sieht den letzten Stand sofort, noch bevor das Netz antwortet (am Startplatz oft langsam).
  // Ist die Anmeldung abgelaufen, legt sich danach die Anmeldung darüber.
  if (ME.user && !/[?&](invite|reset|klasse)=/.test(location.search)) showCachedPlan();
  // Konten: zuerst klären, wer da ist (ohne Empfang mit dem gespeicherten Stand weiter)
  if (!(await authInit())) {
    if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
    return;
  }
  W.level = ['off', '10m', '800', '700'].includes(store.get('wind')) ? store.get('wind') : 'off';
  W.now = !!store.get('windNow');
  W.hour = Math.min(20, Math.max(6, new Date().getHours()));
  const pl = window.AFCPilot?.pilotLevel(store.get('pilot', {}));
  if (pl && !store.get('levelManual')) { S.level = pl.level; store.set('level', S.level); }
  { const t = store.get('thermal'); T.modes = new Set((Array.isArray(t) ? t : t === true ? ['thermal'] : [t]).filter(x => T_MODES.includes(x))); }
  render();
  { const a = new URLSearchParams(location.search).get('antwort'); if (a === '1') { store.set('start', 'antwort'); store.set('layout', 'list'); } else if (a === '0') store.del('start'); }   // Entwurf «Eine Antwort» zum Ansehen
  loadPlan();
  document.documentElement.classList.toggle('ruhig', MO.calm);
  if (INTRO3D.want) setTimeout(introFlight, Math.max(0, openerUntil - performance.now() - 450));
  lbLoad().then(async () => { if (await lbAlignBefore()) toast('Deine Flüge aus dem Profil stehen jetzt auch im Flugbuch.'); lbSyncProfile(); if (S.tab === 'decide') renderDecide(); }).catch(() => {});
  loadStatus(); setInterval(() => { if (!document.hidden) loadStatus(); }, 15 * 60000);
  myLoad(); useInit();
  if (goPlugin()) { setTimeout(goAutoUpload, 2500); document.addEventListener('visibilitychange', () => { if (!document.hidden) goAutoUpload(); }); }   // AFC Go: Flüge vom iPhone ins Flugbuch
  if (new URLSearchParams(location.search).has('anflug')) INTRO3D.want = true;   // zum Ansehen: /?anflug=1 zeigt den Anflug jedes Mal
  // Zuerst einmal die Sprache, dann die Einführung
  const introDue = (store.get('intro') ?? 0) < INTRO_VER;
  if (introDue) { INTRO3D.after = INTRO3D.want; INTRO3D.want = false; }
  setTimeout(() => askLang(() => { if (introDue && !$('#msgDlg').open && !$('#siteDlg').open) showIntro(0, store.get('intro') === 2 ? INTRO_NEU : INTRO_FIRST); }), Math.max(600, openerUntil - performance.now() + 150));
  setInterval(() => { if (!document.hidden) { loadPlan(); loadWatch(); } }, 5 * 60000);
  setTimeout(() => groupLoad().catch(() => {}), 2500); setInterval(() => { if (!document.hidden && ME.user) groupLoad().catch(() => {}); }, 10 * 60000);
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
    navigator.serviceWorker.addEventListener('message', e => { if (e.data?.type === 'open') applyDeepLink(e.data.url); });
    // Neue Version: der Service Worker startet die App aus dem Speicher, holt die neue Fassung im Hintergrund und übernimmt.
    // Dann beim nächsten Zurückkommen in die App neu laden (nie mitten in der Bedienung, nicht beim allerersten Einrichten).
    if (navigator.serviceWorker.controller) {
      let fresh = false;
      const later = () => fresh && document.hidden && S.tab !== 'go' && !document.querySelector('dialog[open]');   // AFC Go und offene Dialoge nie neu laden
      navigator.serviceWorker.addEventListener('controllerchange', () => { fresh = true; if (later()) location.reload(); });
      document.addEventListener('visibilitychange', () => { if (later()) location.reload(); });
    }
  }
  pushInit().then(() => { renderPush(); pushSync(); });
  loadWatch().then(() => { if (S.tab === 'decide') renderDecide(); });
  if (store.get('sort') === 'near') locateNear();
  if (/[?&](tab|site|quick|brief|grp)=/.test(location.search)) { applyDeepLink(location.href); history.replaceState(null, '', '/'); }
  // Klassen-Link (oder nach Anmeldung/Konto noch offen): beitreten
  { const k = new URLSearchParams(location.search).get('klasse') || store.get('klasse'); if (k && ME.user) { store.del('klasse'); history.replaceState(null, '', '/'); rawFetch('/api/auth/state?klasse=' + encodeURIComponent(k)).then(r => r.json()).then(st => schoolJoinAsk(k, st.klasse)).catch(() => {}); } }
  rtFromUrl();   // Link mit Route (?route=...)
  welcomeToast();
  // Alter Betrieb ohne Konten: einmal auf die Testphase hinweisen
  if (ME.state && !ME.state.auth && !store.get('setupAsked') && store.get('intro')) setTimeout(async () => {
    if ($('#msgDlg').open || $('#siteDlg').open) return;
    store.set('setupAsked', true);
    if (await ask({ title: 'Neu: Konten für die Testphase', text: 'Damit deine Freunde AFC testen können, bekommt jeder ein eigenes Konto mit eigenem Flugbuch und Profil. Richte zuerst dein Konto ein, deine Daten werden übernommen.', ok: 'Konto einrichten', cancel: 'Später' })) showGate('setup');
  }, 1500);
})();
