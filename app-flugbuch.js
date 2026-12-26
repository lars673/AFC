/* AFC – App, Teil «flugbuch» (aus app.js aufgeteilt am 22.12.2026; Ladereihenfolge in index.html). */
'use strict';

/* ---- AFC Go: Vorbereiten. Startplatz in der Nähe mit Wind jetzt, «Flug aufzeichnen» (iPhone-App) oder «Flugkarte öffnen»
   (Browser, nur Anzeige), Startcheck und Messwerte. Die Flugkarte (go.js, go.css) lädt erst beim Öffnen. */
const GO_OK_VER = '2026-12';   // Fassung des Hinweises «AFC Go ist kein Fluginstrument», wie auf dem Server
const GO = { mod: null, pending: null, busy: false, rec: false, live: null, off: null, offBusy: null };
const GO_SVG = '<svg class="go-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 9.5C5.6 6.2 8.6 4.6 12 4.6s6.4 1.6 9 4.9" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><path d="M4.6 9.6L12 17.4l7.4-7.8" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/><circle cx="12" cy="19.3" r="1.7" fill="currentColor"/></svg>';
/** Das Aufzeichnungs-Plugin der iPhone-App (Capacitor), im Browser null. */
const goPlugin = () => (window.Capacitor?.isNativePlatform?.() && window.Capacitor.Plugins?.AFCGo) || null;
const goCanSave = () => ME.state?.auth === false || !!ME.user;
/** Konto, dem ein Flug auf dem iPhone gehört (null: AFC ohne Konten). Flüge eines anderen Kontos bleiben auf dem iPhone. */
const goAccount = () => ME.user?.id || null;
// Wer sieht AFC Go (Flugkarte, Aufzeichnen)? Zuerst nur Admins und die iPhone-App, bis der erste echte Testflug geklappt hat
// (Lars, 19.12.2026); der Server sagt es mit «go» in /api/me (AFC_GO=1: alle). Alle anderen sehen wie bisher «Flugtag»: gleicher Inhalt ohne Flugkarte.
const goOn = () => !!goPlugin() || !!ME.go || isAdminMe();
const GO_TAB = {
  true: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 9.5C5.6 6.2 8.6 4.6 12 4.6s6.4 1.6 9 4.9" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><path d="M4.6 9.6L12 17.4l7.4-7.8" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/><circle cx="12" cy="19.3" r="1.8" fill="currentColor"/></svg><span>AFC Go</span>',
  false: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12l4 4 10-10M4 20h16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg><span>Flugtag</span>'
};
function goTab() {
  const b = document.querySelector('[role="tab"][data-tab="go"]'); if (!b) return;
  const on = String(goOn()), was = b.dataset.on;
  if (was === on) return;
  b.dataset.on = on; b.innerHTML = GO_TAB[on];
  if (was !== undefined && S.tab === 'go') renderGo();   // erst nach dem Anmelden klar: Ansicht neu
}
const goOk = () => ME.goOk?.v === GO_OK_VER || store.get('goOk')?.v === GO_OK_VER;
async function setGoOk() {
  store.set('goOk', { v: GO_OK_VER, at: new Date().toISOString() });
  if (ME.user) { try { ME.goOk = (await jsonPost('/api/me/go-ok', { v: GO_OK_VER })).goOk; } catch { /* ohne Empfang: auf dem Gerät gemerkt, geht beim nächsten Start an den Server */ } }
}
/** Vor der ersten Nutzung im Flug (fixer Wortlaut, abgestimmt mit den Nutzungsbedingungen 4.5). true = «Verstanden». */
function goNotice() {
  return new Promise(res => {
    const d = dlg('#msgDlg', `<div class="dlg-in go-notice"><h2 id="msgDlgT" style="font:700 24px var(--f-num)">AFC Go ist kein Fluginstrument</h2>
      <p>Position, Lufträume, Kabel und Gleitzahl können ungenau oder veraltet sein. Verbindlich sind die amtlichen Karten. Du bist im Flug allein verantwortlich: Schau nach draussen, nicht aufs Handy. Deine Live-Position sehen nur die Gruppen, die du auswählst.</p>
      <div class="btn-row"><a class="btn sec" href="/nutzung" target="_blank" rel="noopener">Nutzungsbedingungen</a><button class="btn" type="button" data-r="1" autofocus>Verstanden</button></div></div>`);
    const done = v => { d.removeEventListener('click', on); d.removeEventListener('close', onc); if (v) closeDlg(d); res(v); };
    const on = e => { if (e.target.closest('[data-r="1"]')) { setGoOk(); done(true); } };
    const onc = () => done(false);
    d.addEventListener('click', on); d.addEventListener('close', onc, { once: true });
  });
}
/** Startplatz in der Nähe (nach Standort, sonst der erste Favorit), dazu die nächste Messstation bis 15 km. */
function goNear() {
  if (!S.plan) return null;
  const sites = S.plan.sites || [];
  let s = null, d = null;
  if (S.pos) for (const x of sites) { const k = haversineKm(S.pos[0], S.pos[1], x.lat, x.lon); if (d == null || k < d) { d = k; s = x; } }
  if (!s) { s = [...S.fav].map(siteById).find(Boolean) || null; d = null; }
  if (!s) return null;
  let st = null, sd = 15;
  for (const x of S.plan.stations || []) { if (!num(x.lat) || (x.src && stOld(x))) continue; const k = haversineKm(s.lat, s.lon, x.lat, x.lon); if (k < sd) { sd = k; st = x; } }
  const ti = S.plan.dates.indexOf(todayKey());
  return { s, d, st, best: ti >= 0 ? s.days?.[ti]?.best || null : null };
}
const GO_PLAY = '<svg class="go-play" viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.5v13l10.5-6.5z" fill="currentColor"/></svg>';
/** Vorname des Piloten als Schild (wie am Punkt auf der Flugkarte). */
function goPilotTag() { const n = String(ME.user?.name || '').trim().split(/\s+/)[0]; return n ? `<span class="go-tag">${esc(n.slice(0, 16))}</span>` : ''; }
/** Die Leiste der Flugkarte: mit dem letzten Flug aus dem Flugbuch, sonst leer und bereit. */
function goInstrHtml() {
  const f = (LB.data?.flights || []).filter(x => x.durMin > 0).sort((a, b) => (b.date + (b.start || '')).localeCompare(a.date + (a.start || '')))[0];
  const c = (k, v, u, big) => `<div class="go-i${big ? ' go-i-big' : ''}"><small>${k}</small><span><b>${v}</b><u>${u}</u></span></div>`;
  const hm = m => `${Math.floor(m / 60)}:${String(Math.round(m % 60)).padStart(2, '0')}`;
  const cells = f
    ? c('Flugzeit', hm(f.durMin), 'h', true) + c('Distanz', num(f.km) ? String(f.km).replace('.', ',') : '–', 'km', true) + c('Max. Höhe', num(f.maxAlt) ? Math.round(f.maxAlt) : '–', 'm', true)
    : c('Flugzeit', '0:00', 'h') + c('Distanz', '0,0', 'km') + c('Höhe', '–', 'm', true) + c('Tempo', '–', 'km/h') + c('Steigen', '–', 'm/s', true);
  return `<div class="go-instr${f ? ' is-last' : ''}" id="goInstr"><div class="go-instr-n">${cells}</div>
    <small class="go-instr-c">${f ? `Letzter Flug: ${f.siteName ? esc(f.siteName) + ', ' : ''}${ddmm(f.date)}` : 'Im Flug siehst du diese Werte live'}</small></div>`;
}
function goSiteHtml(n) {
  if (!n) return `<button type="button" class="go-site go-site-empty" data-act="golocate"${S.locating ? ' disabled' : ''}><span>${S.locating ? 'Standort wird gesucht …' : 'Startplatz in der Nähe zeigen'}</span></button>`;
  const { s, d, st, best } = n, w = num(st?.wind) ? Math.round(st.wind) : null, g = num(st?.gust) ? Math.round(st.gust) : null, age = st ? ageTxt(ageMin(st.time, st.age)) : '';
  const wind = st ? `<span class="go-site-w"><span class="go-site-wv">${num(st.dir) ? windArrow(st.dir, w, g) : ''}<b>${w ?? '–'}${g != null ? `<i>|</i>${g}` : ''}</b></span><small>km/h · ${esc(st.name)}${st.src ? ' (SLF)' : ''}${age ? ', ' + age : ''}</small></span>` : '';
  return `<button type="button" class="go-site" data-act="site" data-id="${esc(s.id)}" aria-label="${esc(nmFull(s))} öffnen">
    <span class="go-site-n"><b>${esc(nmFull(s))}</b><small>${d != null ? (d < 1 ? 'hier' : Math.round(d) + ' km') : 'Favorit'} · ${s.alt} m · ${best ? winText(best) : 'heute kein Fenster'}</small></span>
    ${wind}<span class="mini-pill s-${cls(best?.score)}">${best?.score ?? '–'}</span></button>`;
}
function goPendingHtml() {
  const n = GO.pending;
  if (!goPlugin() || !n) return '';
  const can = goCanSave();
  return `<div class="panel go-pend"><b>${n === 1 ? 'Ein Flug wartet' : n + ' Flüge warten'} auf dem iPhone</b>
    <p class="fine">${can ? 'Sie kommen ins Flugbuch, sobald du Empfang hast.' : 'Melde dich an, dann kommen sie ins Flugbuch. Auf dem iPhone geht nichts verloren.'}</p>
    ${can ? `<button type="button" class="btn sec" data-act="goupload"${GO.busy ? ' disabled' : ''}>${GO.busy ? 'Lädt hoch …' : 'Jetzt hochladen'}</button>` : ''}</div>`;
}
async function goPendingLoad() {
  const P = goPlugin();
  if (!P) return;
  try { const [r, { mine }] = await Promise.all([P.flights(), import('/go-upload.js')]); GO.pending = (r?.flights || []).filter(f => !f.uploaded && mine(f, goAccount())).length; } catch { GO.pending = null; }
  try { GO.rec = !!(await P.status())?.recording; } catch { GO.rec = false; }
  const box = $('#goPending');
  if (box) box.innerHTML = goPendingHtml();
  const b = $('#v-go [data-act="goopen"]');
  if (b) b.textContent = GO.rec ? 'Aufnahme läuft: Karte öffnen' : 'Flug aufzeichnen';
}
function renderGo() {
  const el = $('#v-go'), P = goPlugin(), on = goOn();
  const key = 'check.' + todayKey(), done = store.get(key, []), n = done.length, all = n >= CHECKS.length;
  const st = S.plan?.stations || [], q = S.plan?.quality?.stations || [];
  const qTab = `${q.length ? `<div class="tw"><table class="plain"><thead><tr><th>Station</th><th>Wind Ø-Fehler</th><th>Böen</th><th>Richtung</th><th>Messungen</th></tr></thead><tbody>${q.map(r => `<tr><td>${esc(r.name)}</td><td>${num(r.windMae) ? r.windMae.toFixed(1) + ' km/h' : '–'}${num(r.windBias) && Math.abs(r.windBias) >= 2 ? ` <span class="srow-sub">(${r.windBias > 0 ? 'zu schwach' : 'zu stark'} prognostiziert)</span>` : ''}</td><td>${num(r.gustMae) ? r.gustMae.toFixed(1) : '–'}</td><td>${num(r.dirMae) ? Math.round(r.dirMae) + '°' : '–'}</td><td>${r.n}</td></tr>`).join('')}</tbody></table></div><p class="fine">Prognose 3 Stunden im Voraus gegen die spätere Messung, letzte 7 Tage. Je kleiner der Fehler, desto verlässlicher die Prognose an dieser Station.</p>` : '<div class="empty">Die Auswertung braucht etwa einen Tag Laufzeit, bis genug Vergleiche vorliegen.</div>'}`;
  const chk = `
    <details class="panel chk-box" ${all ? '' : 'open'}><summary><span class="chk-h"><b>Vor dem Start</b><span class="chk-n${all ? ' ok' : ''}">${all ? '✓ alles erledigt' : `${n} von ${CHECKS.length}`}</span></span><span class="chk-bar" aria-hidden="true"><i style="width:${Math.round(n / CHECKS.length * 100)}%"></i></span></summary>
      ${CHECKS.map((c, i) => `<label class="chk"><input type="checkbox" data-act="check" data-i="${i}" ${done.includes(i) ? 'checked' : ''}><span>${esc(c)}</span></label>`).join('')}
      <p class="fine">Die Liste gilt für heute und wird morgen zurückgesetzt. <a href="https://www.skybriefing.com/" target="_blank" rel="noopener">Skybriefing</a> · <a href="https://map.geo.admin.ch/" target="_blank" rel="noopener">Karte des Bundes</a></p>
    </details>
`;
  const mess = `
    <div class="panel"><h3>Messwerte jetzt</h3>
      ${stationCards(st)}
    </div>`;
  // ohne AFC Go: wie bisher «Flugtag» (Messwerte, Startcheck, Prognose-Güte), ohne Flugkarte und ohne Standort
  el.innerHTML = on ? `
    <div class="panel go-hero">
      <div class="go-hero-h">${GO_SVG}<div><small class="go-kick">Deine Flug-App</small><h2>AFC Go</h2></div>${goPilotTag()}</div>
      ${goInstrHtml()}
      <p class="go-hero-t">${P ? 'AFC Go zeichnet deinen Flug auf, auch mit dunklem Bildschirm. Nach der Landung ist er im Flugbuch.' : 'Die Karte für den Flug: Spur mit Steigen, Landeplätze mit Gleitzahl, Lufträume, Kabel und Notfallknopf.'}</p>
      <ul class="go-feat" aria-label="Im Flug">${['Vario', 'Lufträume', 'Kabel', 'Landeplätze', 'Notfall', 'Live-Link'].map(x => `<li>${x}</li>`).join('')}</ul>
      ${goSiteHtml(goNear())}
      <button type="button" class="btn go-big" data-act="goopen">${GO_PLAY}${P ? 'Flug starten' : 'Flugkarte öffnen'}</button>
      <p class="fine go-sub">${P ? '' : 'Aufzeichnen geht in der iPhone-App, auch mit dunklem Bildschirm. Im Browser zeigt die Karte nur, wo du bist. '}<button type="button" class="linkbtn" data-act="godemo">So sieht es im Flug aus</button></p>
    </div>
    <div id="goPending">${goPendingHtml()}</div>
    <div id="goPrep">${goPrepHtml()}</div>
    ${dayAskHtml()}${chk}${mess}
    <details class="panel go-q"><summary><b>Wie gut war die Prognose?</b></summary>
      ${qTab}
    </details>`
    : `
    ${dayAskHtml()}${mess}${chk}
    <div class="panel"><h3>Wie gut war die Prognose?</h3>
      ${qTab}
    </div>`;
  if (P) goPendingLoad();
  if (on) goOffInit();
  if (on && !LB.data && ME.user) lbLoad().then(() => { const el = $('#goInstr'); if (el && S.tab === 'go') el.outerHTML = goInstrHtml(); }).catch(() => {});
}
function goLocate() {
  if (!navigator.geolocation) { toast('Dieses Gerät gibt keinen Standort an.'); return; }
  S.locating = true; if (S.tab === 'go') renderGo();
  navigator.geolocation.getCurrentPosition(p => { S.pos = [p.coords.latitude, p.coords.longitude]; S.locating = false; if (S.tab === 'go') renderGo(); },
    () => { S.locating = false; if (S.tab === 'go') renderGo(); toast('Standort nicht freigegeben.'); }, { enableHighAccuracy: false, timeout: 10000, maximumAge: 15 * 60000 });
}
const goCss = () => new Promise(res => {
  if (document.querySelector('link[data-go]')) return res();
  const l = Object.assign(document.createElement('link'), { rel: 'stylesheet', href: '/go.css' });
  l.dataset.go = '1'; l.onload = l.onerror = () => res(); document.head.append(l);
});
const goMod = async () => (GO.mod ??= await import('/go.js'));
/* ---- Live-Link, Wetterstation, Notfallkontakte, Gebiet ohne Empfang (13.6) */
/** Notfallkontakte aus dem Profil: [{ name, phone }] */
const goContacts = () => { const p = ME.profile || {}; return [[p.emergName, p.emergPhone], [p.emerg2Name, p.emerg2Phone]].filter(c => c[1]).map(([name, phone]) => ({ name: name || '', phone })); };
/** Wetterstation: true, false oder null (noch nicht gefragt) */
const goStation = () => ME.prefs?.station ?? null;
/** Der Live-Link von heute (mit Schlüssel, nur auf diesem Gerät, auch ohne Empfang da) */
function goLiveCfg() {
  const c = GO.live || store.get('goLive');
  return c && c.day === todayKey() && c.uid === (ME.user?.id || '') ? (GO.live = c) : null;
}
/** Link anlegen oder ändern. o = { share, obs } (fehlt einer, bleibt er, wie er ist). */
async function goLiveStart(o = {}) {
  const cur = goLiveCfg();
  const share = o.share ?? cur?.share ?? store.get('goShare') === true, obs = o.obs ?? cur?.obs ?? goStation() === true;
  const j = await jsonPost('/api/go/live', { share, obs });
  if (o.share !== undefined) store.set('goShare', !!o.share);
  if (ME.prefs && o.obs !== undefined) ME.prefs.station = !!o.obs;
  GO.live = { ...j, day: todayKey(), uid: ME.user?.id || '' };
  store.set('goLive', GO.live);
  return GO.live;
}
function goPrepHtml() {
  if (!goOn()) return '';
  const off = GO.off ?? null, info = GO.offInfo, near = goNear()?.s, c = goLiveCfg(), st = goStation(), cs = goContacts();
  const offRow = GO.offBusy
    ? `<div class="go-prep-r"><b>Gebiet wird gespeichert</b><span class="go-bar"><i style="width:${Math.round(GO.offBusy.done / Math.max(1, GO.offBusy.total) * 100)}%"></i></span><small>${GO.offBusy.done} von ${GO.offBusy.total} Teilen</small><button type="button" class="linkbtn" data-act="gooffstop">Abbrechen</button></div>`
    : info ? `<div class="go-prep-r"><b>✓ Ohne Empfang bereit</b><small>${esc(info.name || 'Gebiet')} · ${info.mb} MB · gespeichert ${new Date(info.at).toLocaleString('de-CH', { weekday: 'short', hour: '2-digit', minute: '2-digit' })}${info.route ? ' · mit Route' : ''}${info.failed ? ` · ${info.failed} Teile fehlen` : ''}</small><button type="button" class="linkbtn" data-act="gooff">Neu laden${near && near.name !== info.name ? ' für ' + esc(nm(near)) : ''}</button></div>`
      : `<div class="go-prep-r"><b>Ohne Empfang fliegen</b><small>Karte, Lufträume, Kabel und Gelände rund um ${near ? esc(nm(near)) : 'deinen Standort'} aufs Handy laden${goRoutePts().length ? ', dazu entlang deiner Route' : ''}${off ? ` (etwa ${off.mb} MB, am besten im WLAN)` : ''}.</small><button type="button" class="btn sec" data-act="gooff"${near || S.pos ? '' : ' disabled'}>Gebiet speichern</button></div>`;
  const liveRow = !ME.user ? '' : `<label class="go-prep-r go-tg"><input type="checkbox" data-act="golive"${c?.share ? ' checked' : ''}><span><b>Live-Link für zuhause</b><small>Partner oder Rückholer sehen ohne App, wo du bist und wo du landest.</small></span></label>
    ${c?.share ? `<div class="go-prep-r go-lnk"><code>${esc(c.url)}</code><button type="button" class="btn sec" data-act="golivesend">Link teilen</button></div>` : ''}`;
  const stRow = !ME.user ? '' : `<label class="go-prep-r go-tg"><input type="checkbox" data-act="gostation"${st ? ' checked' : ''}><span><b>Wetterstation sein</b><small>${st == null ? 'Neu: ' : ''}Deine Kreise zeigen anderen AFC-Piloten ohne Namen, wo es steigt und wie der Wind oben weht.</small></span></label>`;
  const sosRow = `<div class="go-prep-r"><b>Notfall</b><small>${cs.length ? `Bei einem Unfall fragt AFC Go «Alles ok?» und meldet sonst ${esc(cs.map(x => x.name || x.phone).join(' und '))} deine Position.` : ME.user ? 'Trag Notfallkontakte ein: dann meldet AFC Go ihnen nach einem Unfall deine Position.' : 'Melde dich an und trag Notfallkontakte ein, dann meldet AFC Go ihnen nach einem Unfall deine Position.'}</small>${ME.user ? `<button type="button" class="linkbtn" data-act="profedit">${cs.length ? 'Kontakte ändern' : 'Kontakte eintragen'}</button>` : ''}</div>`;
  return `<div class="panel go-prep"><h3>Für den Flug</h3>${offRow}${liveRow}${stRow}${sosRow}</div>`;
}
async function goOffInit() {
  try {
    const m = await import('/go-offline.js'), near = goNear()?.s, p = near || (S.pos ? { lat: S.pos[0], lon: S.pos[1] } : null);
    GO.offInfo = m.savedInfo(); GO.off = p ? m.estimate(p, goRoutePts()) : null;
    const box = $('#goPrep'); if (box && !GO.offBusy) box.innerHTML = goPrepHtml();
  } catch { /* alter Browser */ }
}
/** Punkte entlang der Route für AFC Go (alle 3 km), damit die Karte auch unterwegs ohne Empfang da ist. */
function goRoutePts() {
  const t = window.AFCTask?.normTask?.(store.get('goTask', null));
  if (!t) return [];
  const out = [];
  for (let i = 0; i < t.pts.length; i++) {
    const a = t.pts[i], b = t.pts[i + 1];
    out.push({ lat: a.lat, lon: a.lon });
    if (!b) break;
    const n = Math.min(40, Math.floor(window.AFCTask.dist(a, b) / 3000));
    for (let k = 1; k < n; k++) out.push({ lat: a.lat + (b.lat - a.lat) * k / n, lon: a.lon + (b.lon - a.lon) * k / n });
  }
  return out;
}
async function goOffSave() {
  if (GO.offBusy) return;
  const m = await import('/go-offline.js'), near = goNear()?.s, p = near ? { lat: near.lat, lon: near.lon } : S.pos ? { lat: S.pos[0], lon: S.pos[1] } : null;
  if (!p) { toast('Zuerst Standort zeigen'); return; }
  const ac = new AbortController(); GO.offAbort = ac;
  const pts = goRoutePts();
  GO.offBusy = { done: 0, total: m.estimate(p, pts).tiles + 2 };
  const draw = () => { const box = $('#goPrep'); if (box) box.innerHTML = goPrepHtml(); };
  draw();
  const reg = regFor(p.lat, p.lon) || REG.id;
  try {
    GO.offInfo = await m.saveArea({ center: p, pts, name: near ? nm(near) : 'Standort', data: [['/terrain-grid.bin' + regQ(reg, true), '/terrain-grid.bin' + regQ(reg, true)]], signal: ac.signal, onProgress: x => { GO.offBusy = x; draw(); } });
    toast(GO.offInfo.failed ? `Gespeichert, ${GO.offInfo.failed} Teile fehlen. Nochmals versuchen, wenn der Empfang besser ist.` : 'Gebiet gespeichert: AFC Go geht jetzt auch ohne Empfang');
  } catch (e) { if (e.name !== 'AbortError') toast(errTxt(e)); }
  GO.offBusy = null; GO.offAbort = null;
  draw();
}
/** Was die Flugkarte (go.js) von der App braucht. */
function goHost() {
  return {
    plan: () => S.plan,
    sites: () => [...(S.plan?.sites || []), ...(S.plan?.unrated || [])],
    landings: () => S.plan?.landings || [],
    perf: () => gliderPerf(),
    pilot: () => { const g = LB.data?.gear?.find(x => x.id === LB.data?.settings?.defaults?.glider); return { name: ME.user?.name || '', glider: g ? [g.brand, g.model].filter(Boolean).join(' ') : '' }; },
    canSave: goCanSave, account: goAccount, plugin: goPlugin,
    live: () => goLiveCfg(), liveWanted: () => !!ME.user && (store.get('goShare') === true || goStation() === true), liveStart: o => goLiveStart(o),
    station: () => goStation() === true, contacts: () => goContacts(), grid: (lat, lon) => thermalGrid(num(lat) && num(lon) ? regFor(lat, lon) || REG.id : REG.id), near: () => goNear()?.s || null,
    api: lbFetch, lbLoad, lbSave, flightFromIgc, igcKeep, toast, errTxt,
    haptic: k => haptic(k),
    openFlight: (id, how) => { if (how === 'film' && ffCan()) { ffOpen(id); return; } setTab('book'); lbLoad().then(() => flightForm(id)).catch(() => {}); },
    done: () => { if (S.tab === 'go') renderGo(); if (S.tab === 'book') renderBook(); }
  };
}
async function goOpen(mode) {
  if (mode !== 'demo' && !goOk() && !(await goNotice())) return;
  try {
    const [m] = await Promise.all([goMod(), goCss()]);
    m.openGo(goHost(), { mode: mode === 'demo' ? 'demo' : goPlugin() ? 'native' : 'web' });
  } catch (e) { toast(errTxt(e)); }
}
/** Flüge, die auf dem iPhone warten, ins Flugbuch laden (beim Start der App, beim Zurückkommen und per Knopf). */
async function goUpload(quiet = false) {
  if (GO.busy || !goPlugin()) return;
  GO.busy = true;
  { const box = $('#goPending'); if (box) box.innerHTML = goPendingHtml(); }
  try {
    const r = await (await import('/go-upload.js')).uploadPending(goPlugin(), goHost());
    if (r.done || !quiet) toast(r.done ? `${r.done === 1 ? 'Ein Flug' : r.done + ' Flüge'} jetzt im Flugbuch` : r.failed ? 'Hochladen hat nicht geklappt. AFC versucht es später nochmals.' : 'Alles schon im Flugbuch');
    if (r.done && S.tab === 'book') renderBook();
  } catch (e) { if (!quiet) toast(errTxt(e)); }
  GO.busy = false;
  await goPendingLoad();
}
async function goAutoUpload() {
  const P = goPlugin();
  if (!P || GO.busy || !goCanSave()) return;
  try { const [r, { mine }] = await Promise.all([P.flights(), import('/go-upload.js')]); if ((r?.flights || []).some(f => !f.uploaded && mine(f, goAccount()))) goUpload(true); } catch { /* Plugin noch nicht bereit */ }
}
/** Die Original-IGC zum Flug auf dem Server ablegen (Download im Flugbuch). false = hat nicht geklappt. */
async function igcKeep(id, text, name) {
  try {
    const r = await lbFetch(`/api/logbook/igc/${encodeURIComponent(id)}?name=${encodeURIComponent(name || '')}`, { method: 'PUT', body: text, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
    if (r.ok) { const f = LB.data?.flights.find(x => x.id === id); if (f) f.igc = true; }
    return r.ok;
  } catch { return false; }
}

/* ---- MyAFC: die kleine KI in AFC (lib/myafc.js). Fragen wie «Soll ich morgen fliegen?»; sie schaut in Prognose,
   Lage, Messwerte und dein Flugbuch und antwortet kurz mit Begründung. */
const MY = { loaded: false, on: false, admin: false, left: null, daily: 40, turns: [], busy: false };
async function myLoad() {
  try {
    const j = await (await fetch('/api/myafc', { headers: { 'X-AFC-Client': clientId } })).json();
    if (j.ok) Object.assign(MY, { loaded: true, on: j.enabled, admin: j.admin, left: j.left, daily: j.daily, turns: j.turns || [] });
  } catch { /* offline */ }
  if (S.tab === 'decide' && S.plan) renderDecide();
}
const MY_SPARK = '<svg class="my-spark" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.5l2.1 6.2 6.4 2.3-6.4 2.3L12 19.5l-2.1-6.2L3.5 11l6.4-2.3z" fill="currentColor"/><path d="M19 15.5l.8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8z" fill="currentColor" opacity=".6"/></svg>';
const myQ = () => `Soll ich ${dayName(S.day) === 'Heute' ? 'heute' : dayName(S.day) === 'Morgen' ? 'morgen' : 'am ' + dayName(S.day)} fliegen gehen?`;
function myAskHtml() {
  if (!MY.loaded || !MY.on) return '';   // pausiert bis nach der Testphase: nur sichtbar, wenn der Server es einschaltet
  return `<button type="button" class="my-ask" data-act="myafc" data-q="${esc(myQ())}">${MY_SPARK}<span class="my-ask-t"><b>MyAFC fragen</b><small>«${esc(myQ())}»</small></span><svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M9 5l7 7-7 7" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg></button>`;
}
/** Antwort als ruhiger Text: Absätze, **fett** und Aufzählungen mit «-» */
function myText(t) {
  return esc(t).split(/\n{2,}/).map(par => {
    const lines = par.split('\n');
    if (lines.every(l => /^\s*[-•]\s/.test(l))) return `<ul>${lines.map(l => `<li>${l.replace(/^\s*[-•]\s/, '')}</li>`).join('')}</ul>`;
    return `<p>${lines.join('<br>')}</p>`;
  }).join('').replace(/\*\*(.+?)\*\*/g, '<b>$1</b>');
}
function myLogHtml() {
  const sugg = [myQ(), 'Wo ist es morgen am besten?', 'Passt das zu meinen bisherigen Flügen?', 'Was ist heute unsicher?'];
  if (!MY.turns.length) return `<div class="my-hello">${MY_SPARK}<p><b>Hoi, ich bin MyAFC.</b> Frag mich, ob sich ein Flug lohnt. Ich schaue in die Prognose, die Lage, die Messwerte und in dein Flugbuch. Je mehr Flüge du einträgst, desto persönlicher wird meine Antwort.</p></div>
    <div class="my-sugg">${sugg.map(q => `<button type="button" class="my-chip" data-act="myq" data-q="${esc(q)}" ${MY.on ? '' : 'disabled'}>${esc(q)}</button>`).join('')}</div>`;
  return MY.turns.map((t, i) => `<div class="my-q">${esc(t.q)}</div>${t.a != null ? `<div class="my-a${i === MY.turns.length - 1 && t.fresh ? ' new' : ''}">${myText(t.a)}</div>` : t.err ? `<div class="my-a my-err" role="alert">${esc(t.err)}</div>` : '<div class="my-a my-typing" aria-label="MyAFC schaut nach"><i></i><i></i><i></i><span>schaut in die Daten …</span></div>'}`).join('');
}
function myHtml() {
  const off = !MY.on ? `<p class="my-off">${MY.admin ? 'MyAFC ist noch nicht eingeschaltet. Dafür braucht es einen Schlüssel von Anthropic als Variable <b>ANTHROPIC_API_KEY</b> bei Railway (die Anleitung hast du von Claude). Danach AFC neu starten.' : 'MyAFC ist noch nicht eingeschaltet.'}</p>` : '';
  return `<div class="dlg-in my-in"><div class="dlg-h"><h2 id="myDlgT">${MY_SPARK} MyAFC</h2><div class="my-h-act">${MY.turns.length ? '<button type="button" class="btn sec btn-sm" data-act="mynew">Neues Gespräch</button>' : ''}<button class="x-btn" type="button" data-act="closemy" aria-label="Schliessen">×</button></div></div>
    <div class="my-log" id="myLog" aria-live="polite">${myLogHtml()}</div>
    ${off}
    <form class="my-form" id="myForm"><input id="myIn" type="text" maxlength="800" autocomplete="off" enterkeyhint="send" placeholder="${MY.on ? 'Frag MyAFC …' : 'Noch nicht eingeschaltet'}" aria-label="Frage an MyAFC" ${MY.on ? '' : 'disabled'}><button class="btn my-send" type="submit" aria-label="Senden" ${MY.on ? '' : 'disabled'}><svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M4 12l16-8-6 16-2.5-6.5z" fill="currentColor"/></svg></button></form>
    <p class="fine my-fine">${MY.left != null && MY.on ? `Noch ${MY.left} von ${MY.daily} Fragen heute. ` : ''}MyAFC ist eine KI und kann sich irren. Entscheide vor Ort.</p></div>`;
}
function myRenderLog() {
  const log = $('#myLog');
  if (!log) return;
  log.innerHTML = myLogHtml();
  log.scrollTo({ top: log.scrollHeight, behavior: noMotion() ? 'auto' : 'smooth' });
  const f = $('#myDlg .my-fine');
  if (f && MY.left != null && MY.on) f.firstChild.textContent = `Noch ${MY.left} von ${MY.daily} Fragen heute. `;
}
function openMy(q) {
  const d = dlg('#myDlg', myHtml());
  $('#myForm').addEventListener('submit', e => { e.preventDefault(); const v = $('#myIn').value.trim(); if (v) { $('#myIn').value = ''; mySend(v); } });
  const log = $('#myLog'); log.scrollTop = log.scrollHeight;
  if (q && MY.on && !MY.busy && !MY.turns.length) mySend(q);
  else if (matchMedia('(hover: hover)').matches) setTimeout(() => $('#myIn')?.focus(), 200);
  return d;
}
async function mySend(q) {
  if (MY.busy || !MY.on || !q) return;
  MY.busy = true;
  const t = { q, a: null };
  MY.turns.push(t);
  if (!$('#myDlg').open) openMy(); else { myRenderLog(); $('#myDlg .my-h-act')?.insertAdjacentHTML('afterbegin', $('#myDlg [data-act="mynew"]') ? '' : '<button type="button" class="btn sec btn-sm" data-act="mynew">Neues Gespräch</button>'); }
  try {
    const r = await fetch('/api/myafc', { method: 'POST', headers: { 'X-AFC-Client': clientId, 'Content-Type': 'application/json' }, body: JSON.stringify({ text: q }) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || 'MyAFC antwortet gerade nicht.');
    t.a = j.reply; t.fresh = true; MY.left = j.left;
  } catch (e) { t.err = navigator.onLine === false ? 'Keine Verbindung. MyAFC braucht Internet.' : errTxt(e); }
  MY.busy = false;
  myRenderLog();
  t.fresh = false;
}
async function myNew() {
  MY.turns = [];
  try { await fetch('/api/myafc', { method: 'POST', headers: { 'X-AFC-Client': clientId, 'Content-Type': 'application/json' }, body: JSON.stringify({ neu: true }) }); } catch {}
  if ($('#myDlg').open) { $('#myDlg [data-act="mynew"]')?.remove(); myRenderLog(); }
}

/* ---- Profil */
function sourcesHtml() {
  const s = S.plan?.sources;
  if (!s) return '<div class="empty">Keine Angaben.</div>';
  const direkt = / direkt$/.test(s.forecast?.model || '');
  const items = [
    [`Prognose (MeteoSchweiz ICON${direkt ? '' : ' über Open-Meteo'})`, s.forecast, s.forecast?.model],
    [`Höhenwind auf Druckflächen (${direkt ? 'MeteoSchweiz ICON' : 'DWD ICON'})`, s.pressure],
    ['Wind, Thermik und Wolken der Karte (ICON-CH1 und CH2)', s.windgrid],
    ['Zweites Modell (ECMWF) für den Modellvergleich', s.ecmwf],
    ['Wettervarianten (Ensemble) für «wie sicher»', s.ensemble, s.ensemble?.members ? `${s.ensemble.members} Varianten, ${String(s.ensemble.model || '').replace(/_/g, ' ')}` : ''],
    ['Messwerte (SwissMetNet)', s.observations, s.observations?.source],
    ['Wind in der Höhe (WSL-Institut SLF)', s.slf, s.slf?.note],
    ['Föhnindex (MeteoSchweiz)', s.foehn],
    ['Stationsliste', s.stations, s.stations?.note]
  ];
  const luft = [['Kabel und Hindernisse (BAZL)', s.obstacles, true], ['Lufträume und Wildschutz (SHV)', s.airspace, false], ...(PL.data?.starts.length ? [['Start- und Landeplätze (SHV)', s.plaetze, false]] : [])];
  const offen = [['DABS und NOTAM (Skyguide)', 'verlinkt (DABS heute und morgen), nicht in Karte und Score: NOTAM auf skybriefing.com prüfen'], ['Zusätzliche Kabel von Rega und Helikopterverband (SHA)', 'nicht angebunden: kein Zugang zu diesen Daten']];
  return `<div class="srcs">${items.map(([n, x, d]) => `<div><span class="dot ${x?.ok ? (x.error ? 'warn' : 'ok') : 'bad'}"></span><span>${esc(n)}<small>${x?.at ? 'Stand ' + timeOf(x.at) + ' Uhr' : 'noch nie geladen'}${d ? ' · ' + esc(d) : ''}${x?.error ? ' · ' + esc(x.error) : ''}</small></span></div>`).join('')}${luft.map(luftRow).join('')}${offen.map(([n, t]) => `<div><span class="dot"></span><span>${n}<small>${t}</small></span></div>`).join('')}</div>${regionenHtml()}`;
}
/** Abdeckung je Region: was da ist und was noch fehlt. Eine Lücke steht immer in Worten da. */
function regionenHtml() {
  const rs = (S.plan?.regionen || []).filter(r => r.stand);
  if (!rs.length) return '';
  const zeile = ({ id, name, stand: x }) => {
    const neu = PL.data?.starts.filter(p => p.r === id).length || 0;   // leer, solange der Server die SHV-Plätze nicht freigibt
    const teile = [x.wind ? `Wind und Thermik von ${esc(x.wind.src)}, Lauf ${timeOf(x.wind.at)} Uhr${x.fein ? ', fein auf 1 km' : ', nur grob auf 9 km'}` : 'Windkarte und Thermik fehlen', x.stationen ? `${x.stationen} ${x.stationen === 1 ? 'Messstation' : 'Messstationen'}` : 'keine Messstation', x.score ? `${x.startplaetze} Startplätze mit Score${neu ? `, ${neu} in Prüfung` : ''}` : neu ? `${neu} Startplätze, Score in Prüfung` : 'Score in Prüfung, noch keine Startplätze'];
    return `<div><span class="dot ${!x.wind ? 'bad' : x.score && x.stationen ? 'ok' : 'warn'}"></span><span>${esc(name)}<small>${teile.join(' · ')}</small></span></div>`;
  };
  return `<h4 class="srcs-h">Abdeckung je Region</h4><div class="srcs">${rs.map(zeile).join('')}</div>`;
}
/** Zeile für eine Quelle der Luftfahrtdaten: Datenstand des Anbieters, letzter Abruf, Anzahl, letzte Änderung. */
function luftRow([name, x, daily]) {
  const z = window.AFCLuft?.luftZustand({ ...x, daily }) || { state: 'fehlt', text: 'Daten fehlen' }, c = x?.change;
  const de = t => new Date(t).toLocaleDateString('de-CH', { day: '2-digit', month: '2-digit' });
  return `<div><span class="dot ${z.state === 'ok' ? (x.error ? 'warn' : 'ok') : 'bad'}"></span><span>${name}<small>${esc(z.text)}${x?.at ? ` · geladen ${de(x.at)} ${timeOf(x.at)} Uhr · ${x.count.toLocaleString('de-CH')} Einträge` : ''}${c ? ` · letzte Änderung ${de(c.at)}: ${c.neu} neu, ${c.geaendert} geändert, ${c.entfernt} entfernt` : ''}${x?.error ? ' · ' + esc(x.error) : ''}</small></span></div>`;
}
/* ---- Status: Open-Meteo-Verbrauch und Update-Hinweis (/api/status) */
const ST = { data: null, busy: false };
async function loadStatus() {
  try { const r = await fetch('/api/status', { cache: 'no-store' }); if (r.ok) ST.data = await r.json(); } catch {}
  renderUpdBanner();
  if (S.tab === 'settings') refreshStatus();
}
function updText(u) {
  const when = u.latest?.date ? new Date(u.latest.date).toLocaleDateString('de-CH') : '';
  return `${u.behind === 1 ? 'Eine Änderung' : u.behind + ' Änderungen'}${when ? ' vom ' + when : ''}${u.latest?.msg ? ': ' + u.latest.msg : ''}`;
}
function renderUpdBanner() {
  const u = ST.data?.update, b = $('#updBanner');
  if (!u?.available || store.get('updSkip') === u.latest?.date) { b.hidden = true; return; }
  b.hidden = false;
  b.innerHTML = `<span><b>Neue AFC-Version verfügbar.</b> ${esc(updText(u))}</span><span class="btn-row">${u.canApply
    ? `<button class="btn" type="button" data-act="update" ${ST.busy ? 'disabled' : ''}>${ST.busy ? 'Wird aktualisiert …' : 'Jetzt aktualisieren'}</button>`
    : '<span class="fine">Auf dem Mac «AFC aktualisieren» doppelklicken.</span>'}<button class="btn sec" type="button" data-act="updskip">Später</button></span>`;
}
async function applyUpdate() {
  ST.busy = true; renderUpdBanner();
  try {
    const r = await fetch('/api/update', { method: 'POST', headers: { 'X-AFC-Client': clientId } });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || 'Fehler ' + r.status);
    toast('Update geladen, AFC startet neu …');
    // warten, bis der Dienst mit der neuen Version wieder antwortet
    await new Promise(res => setTimeout(res, 2500));
    for (let i = 0; i < 40; i++) {
      try { if ((await fetch('/healthz', { cache: 'no-store' })).ok) { location.reload(); return; } } catch {}
      await new Promise(res => setTimeout(res, 1000));
    }
    throw new Error('AFC antwortet nicht. Auf dem Mac «AFC neu starten» doppelklicken.');
  } catch (err) { ST.busy = false; renderUpdBanner(); toast('Update fehlgeschlagen: ' + errTxt(err)); }
}
/** Was AFC an den Bergstationen selbst gelernt hat (Böenfehler der letzten 14 Tage). */
const LEARN_WHEN = k => { const [b, sec] = k.split('|'); return `${{ am: 'Vormittag', mid: 'Mittag', pm: 'Nachmittag' }[b] || ''}${sec === 'ruhig' ? ', wenig Wind' : sec ? ', ' + sec + '-Wind' : ''}`; };
const sgn = v => (v > 0 ? '+' : '') + v;
function thermalHtml(t) {
  const list = Object.entries(t || {});
  const areaName = id => S.plan?.areas?.find(a => a.id === id)?.name || id;
  const climb = c => (c && c.factor !== 1 ? `, Steigen <b>×${c.factor.toFixed(2)}</b> (${c.n} Flüge)` : c?.n ? `, Steigen: ${c.n} Flüge, noch keine sichere Korrektur` : '');
  return `<div style="margin-top:12px"><b>Aus IGC-Flügen gelernt</b> <span class="fine">Thermik-Obergrenze und Steigen gegen die Prognose zur Flugzeit, je Gebiet ab 3 Flügen. Übernommen wird nur, was die bisherigen Flüge besser erklärt hätte.</span>
    ${list.length ? `<ul class="fine" style="margin:4px 0 0;padding-left:18px">${list.map(([a, x]) => `<li>${esc(areaName(a))}: ${x.add ? `<b>${x.add > 0 ? '+' : ''}${x.add} m</b>, ` : ''}${esc(x.why)}${climb(x.climb)}</li>`).join('')}</ul>` : '<p class="fine" style="margin:4px 0 0">Noch keine IGC-Flüge mit Thermik, für die AFC die Prognose kennt. Ab jetzt merkt sich AFC die Prognose jeder Stunde, damit neue Flüge verglichen werden können.</p>'}</div>`;
}
function pressureHtml(p, models, bf) {
  if (!p) return '';
  const dd = d => { const [, m, t] = d.split('-'); return `${+t}.${+m}.`; };
  const ev = (xs, w) => xs?.length ? `${w} an ${xs.length} ${xs.length === 1 ? 'Tag' : 'Tagen'} (${xs.slice(-6).map(x => dd(x.day)).join(', ')}${xs.length > 6 ? ' …' : ''})` : `kein ${w}`;
  const back = bf?.ok ? `<p class="fine" style="margin:6px 0 0">Nachgelernt aus den letzten ${bf.days} Tagen (Messungen der MeteoSchweiz und Prognose-Archiv, Stand ${new Date(bf.at).toLocaleDateString('de-CH')}): ${ev(bf.bise, 'Bise')}, ${ev(bf.foehn, 'Föhn')}.</p>` : '';
  const row = (name, x) => x ? `<li><b>${name}</b>: ${x.n ? `${x.days} Tage verglichen` : 'noch keine Daten'}${x.bias ? ` · Druckunterschied ${sgn(x.bias)} hPa korrigiert` : ''} · Warngrenze ${x.warn} hPa${x.warn < x.defaultWarn ? ` (statt ${x.defaultWarn}, ${esc(x.why)})` : ''}</li>` : '';
  const ms = (models || []).filter(m => m.n);
  return `<div style="margin-top:12px"><b>Föhn, Bise und Wettermodell</b> <span class="fine">Jede Stunde vergleicht AFC den prognostizierten Druckunterschied mit dem gemessenen und prüft, ob Föhn oder Bise unter der Warngrenze kam. Grenzen werden nur gesenkt, nie automatisch angehoben.</span>
    <ul class="fine" style="margin:4px 0 0;padding-left:18px">${row('Föhn (Lugano–Kloten)', p.foehn)}${row('Bise (Kloten–Genf)', p.bise)}</ul>${back}
    ${ms.length ? `<p class="fine" style="margin:6px 0 0">ICON gegen ECMWF (Böen, Fehler in km/h): ${ms.map(m => `${esc(m.name)} ${m.maeIcon} / ${m.maeEc}${m.weight ? ` → ECMWF zählt ${Math.round(m.weight * 100)} %` : ''}`).join(' · ')}</p>` : '<p class="fine" style="margin:6px 0 0">Modellvergleich: sammelt noch Daten.</p>'}</div>`;
}
/** MeteoSchweiz direkt gegen Open-Meteo, beide gegen die Messung an denselben Stationen und Stunden. */
function msDirectHtml(m) {
  if (!m || !m.on) return '';
  const ig = m.ingest || {}, f = x => (x == null ? '–' : String(x).replace('.', ','));
  const run = x => (x ? new Date(x).toLocaleString('de-CH', { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' }) : '–');
  const state = ig.error && !ig.ok ? `Fehler: ${esc(ig.error)}` : ig.ok ? `Läufe ICON-CH1 ${run(ig.ch1)}, ICON-CH2 ${run(ig.ch2)}${ig.secs != null ? `, ${ig.secs} s` : ''}` : 'startet …';
  const row = lc => { const b = m.byLead?.[lc]; if (!b?.n) return ''; return `<li><b>${lc} h voraus</b> (${b.n} Vergleiche): Wind ${f(b.ms.wind)} / ${f(b.om.wind)} km/h · Böen ${f(b.ms.gust)} / ${f(b.om.gust)} km/h · Temperatur ${f(b.ms.temp)} / ${f(b.om.temp)} °C${b.ms.dir != null ? ` · Richtung ${f(b.ms.dir)}° / ${f(b.om.dir)}°` : ''}</li>`; };
  const verdict = { sammelt: `sammelt noch (${m.days} von mindestens ${m.minDays} Tagen)`, besser: 'MeteoSchweiz direkt trifft besser', gleich: 'beide gleich gut', schlechter: 'Open-Meteo trifft noch besser' }[m.verdict] || '';
  const days = (m.daily || []).filter(x => x.n).slice(-7).map(x => `${+x.day.slice(8)}.${+x.day.slice(5, 7)}.: Böen ${f(x.ms.gust)} / ${f(x.om.gust)}`).join(' · ');
  const v = m.score, istMs = v?.quelle === 'ms';
  const scoreTxt = !v ? '' : `<p class="fine" style="margin:4px 0 0"><b>Score mit beiden Quellen, geprüft an der Messung:</b> ${v.n ? `${v.days} Tage, ${v.n} Vergleiche. Gefährliche Fälle ${v.ms.gefaehrlich} / ${v.om.gefaehrlich}, zu streng ${v.ms.zuStreng} / ${v.om.zuStreng}, zusätzliche gefährliche Fälle mit MeteoSchweiz direkt: ${v.neuGefaehrlich.length}. ` : ''}${{ sammelt: `Sammelt noch (${v.days} von mindestens ${v.minDays} Tagen).`, bereit: 'Kein zusätzlicher gefährlicher Fall: Umstellen ist möglich.', nein: 'Noch nicht umstellen.' }[v.verdict]}${v.neuGefaehrlich.slice(-3).map(x => `<br>${+x.date.slice(8)}.${+x.date.slice(5, 7)}. ${esc(x.area)}: ${x.ms} statt ${x.om}, ${esc(x.why.join(', '))}`).join('')}</p>`;
  return `<div style="margin-top:12px"><b>MeteoSchweiz direkt${istMs ? '' : ' (Test)'}</b> <span class="fine">${istMs ? 'Der Score rechnet mit MeteoSchweiz direkt, Open-Meteo ist die Reserve.' : 'Läuft parallel, der Score rechnet weiter mit Open-Meteo.'} Fehler gegen die Messung, zuerst MeteoSchweiz direkt, dann Open-Meteo (kleiner ist besser). ${state}.</span>
    ${m.n ? `<ul class="fine" style="margin:4px 0 0;padding-left:18px">${row(3)}${row(24)}</ul><p class="fine" style="margin:4px 0 0"><b>${verdict}</b>${m.ratio != null ? ` · Fehler im Verhältnis ${f(Math.round(m.ratio * 100))} %` : ''}${days ? `<br>${days}` : ''}</p>` : '<p class="fine" style="margin:4px 0 0">Noch keine Messungen zum Vergleichen.</p>'}${scoreTxt}</div>`;
}
/** Morgen-Abgleich (eine gegen drei Stationen) und Startplatz-Lernen aus der Analyse: Prüfung an den Stationen. */
function nowcastHtml(nc, sl) {
  if (!nc && !sl) return '';
  const f = x => (x == null ? '–' : String(x).replace('.', ','));
  const vt = (v, m) => ({ sammelt: `sammelt noch (${m.days} von mindestens ${m.minDays} Tagen)`, besser: 'neu trifft besser', gleich: 'beide gleich gut', schlechter: 'bisher trifft besser' }[v] || '');
  const a = nc?.all;
  const ncTxt = nc?.n ? `<p class="fine" style="margin:4px 0 0">Fehler 1 bis 3 h voraus (${nc.n} Vergleiche): ohne Abgleich Wind ${f(a.fc.wind)}, Böen ${f(a.fc.gust)}, Richtung ${f(a.fc.dir)}° · bisher ${f(a.old.wind)}, ${f(a.old.gust)}, ${f(a.old.dir)}° · neu ${f(a.neu.wind)}, ${f(a.neu.gust)}, ${f(a.neu.dir)}°<br><b>${vt(nc.verdict, nc)}</b>${nc.on ? ' · neu zählt im Score' : ''}</p>` : '<p class="fine" style="margin:4px 0 0">Noch keine Messungen zum Vergleichen.</p>';
  const c = sl?.check;
  const slTxt = c?.n ? `<p class="fine" style="margin:4px 0 0">Geprüft an Stationen (${c.n} Stunden): Wind ${f(c.wind.mae0)} → ${f(c.wind.mae)} km/h, Richtung ${f(c.dir.mae0)}° → ${f(c.dir.mae)}° · <b>${vt(c.verdict, c)}</b>${sl.on ? ' · zählt im Score' : ''}</p>` : '<p class="fine" style="margin:4px 0 0">Prüfung an Stationen: sammelt noch.</p>';
  const top = (sl?.top || []).map(x => `${esc(x.name)}${x.wind != null ? ` ${x.wind > 0 ? '+' : ''}${f(x.wind)} km/h` : ''}${x.dir != null ? ` ${x.dir > 0 ? '+' : ''}${Math.round(x.dir)}°` : ''}`).join(' · ');
  return `<div style="margin-top:12px"><b>Morgen-Abgleich (Test)</b> <span class="fine">Jede Station wird aus den anderen vorhergesagt: bisher mit der einen nächsten Station, neu mit bis zu drei samt Windrichtung. Kleiner ist besser.</span>${ncTxt}</div>
    <div style="margin-top:12px"><b>Jeder Startplatz lernt selber (Test)</b> <span class="fine">Analyse von MeteoSchweiz auf Starthöhe gegen die Prognose, je Tageszeit und Windrichtung. ${sl ? `${sl.sites} Startplätze mit Daten, ${sl.active} mit bestätigter Korrektur.` : ''}</span>${slTxt}${top ? `<p class="fine" style="margin:4px 0 0">${top}</p>` : ''}</div>`;
}
function siteFbHtml(f) {
  if (!f) return '';
  return `<div style="margin-top:12px"><b>Aus Rückmeldungen gelernt</b> <span class="fine">Urteile nach Flügen, Flüge ohne Urteil (halb) und «nicht gestartet» je Startplatz, jüngere zählen mehr. «Zu streng» gilt nur für die eigene und erfahrenere Stufen.</span>
    ${f.sites.length ? `<ul class="fine" style="margin:4px 0 0;padding-left:18px">${f.sites.map(x => `<li>${esc(x.name)}: <b>${sgn(x.adj)} Punkte</b> · ${x.n} Rückmeldungen${x.implicit ? ` (${x.implicit} ohne Urteil)` : ''}</li>`).join('')}</ul>`
      : `<p class="fine" style="margin:4px 0 0">${f.records ? `${f.records} Rückmeldungen an ${f.collecting} Startplätzen, noch keine Anpassung (ab 3 je Platz).` : 'Noch keine Rückmeldungen nach Flügen.'}</p>`}</div>`;
}
function learnedHtml(list, guard) {
  if (!list) return '';
  const r = guard?.runs, pc = x => (x?.n ? Math.round(x.passt / x.n * 100) + ' %' : '–');
  const runs = r ? `<p class="fine" style="margin:4px 0 0">Rückblick-Test vom ${new Date(guard.at).toLocaleDateString('de-CH')}: ohne Lernen ${pc(r.ohne)} passt, ${r.ohne?.gefaehrlich ?? '–'} gefährlich · nur Einfaches ${pc(r.einfach)}, ${r.einfach?.gefaehrlich ?? '–'} · alles ${pc(r.voll)}, ${r.voll?.gefaehrlich ?? '–'}.</p>` : '';
  const head = guard?.off || guard?.mode === 'off'
    ? `<b>Selbst gelernt: pausiert</b><p class="fine" style="margin:4px 0 0">Der Rückblick-Test war ohne das Gelernte besser (${esc(guard.reason || '')}). AFC rechnet vorerst ohne und prüft nächste Woche wieder.</p>`
    : guard?.mode === 'simple' ? `<b>Selbst gelernt: nur das Einfache aktiv</b><p class="fine" style="margin:4px 0 0">Die Details nach Tageszeit und Wind hat der Rückblick-Test nicht bestätigt. AFC nutzt nur das Mittel je Station und hebt Böen nur an.</p>`
    : `<b>Selbst gelernt aus Messwerten</b> <span class="fine">Jede Stunde vergleicht AFC die Prognose mit den Messstationen. Je Station lernt es, wie stark die Böen danebenliegen, auch nach Tageszeit und Windrichtung. Übernommen wird nur, was Tag für Tag besser getroffen hätte.</span>`;
  const used = list.filter(x => x.used), wait = list.filter(x => !x.used);
  const maxN = list.length ? Math.max(...list.map(x => x.n)) : 0;
  return `<div style="margin-top:12px">${head}
    ${used.length ? `<ul class="fine" style="margin:4px 0 0;padding-left:18px">${used.map(x => `<li><b>${esc(x.name)}</b>${num(x.alt) ? ` (${x.alt} m)` : ''}: ${x.mode !== 'none' ? `Böenfehler ${x.mae0} → ${x.mae} km/h, im Mittel ${sgn(x.gust)}` : 'Böen ohne Korrektur'}${x.top?.length ? ' · ' + x.top.map(t => `${esc(LEARN_WHEN(t.k))} ${sgn(t.gust)}`).join(', ') : ''}${x.windMode !== 'none' ? ` · Grundwind ${x.windMae0} → ${x.windMae} km/h, im Mittel ${sgn(x.wind)}` : ''}</li>`).join('')}</ul>` : ''}
    <p class="fine" style="margin:4px 0 0">${used.length ? `${used.length} Stationen mit Korrektur, ${wait.length} ohne (zu wenig Daten oder Prognose dort schon gut).` : `Sammelt noch Daten (${maxN} von 30 Stunden je Station). Wird mit jedem Tag genauer.`} Bergstationen korrigieren Böen und Grundwind am Start, Talstationen den Talwind an der Landung. Mehr Grundwind zählt nur, wenn es die Bewertung verschlechtert.</p>
    ${runs}</div>`;
}

/** Ergebnis des automatischen Rückblick-Tests (wöchentlich nachts, letzte 14 Tage). */
function backtestHtml(b) {
  if (!b) return '';
  const L = b.last, P = b.prev;
  const pc = x => (x?.n ? Math.round(x.passt / x.n * 100) : null);
  const dd = d => d.split('-').reverse().join('.');
  const trend = L && P && pc(P) !== null ? ` <span class="fine">(vorher ${pc(P)} %, ${P.gefaehrlich} gefährlich)</span>` : '';
  const body = L ? `<b>${dd(L.from)} bis ${dd(L.to)}: ${pc(L)} % passt · ${L.gefaehrlich} gefährlich · ${L.zuStreng} zu streng</b>${trend}
      ${L.berg ? `<p class="fine" style="margin:4px 0 0">Am Berg: ${L.berg.gefaehrlich} gefährlich, ${L.berg.zuMild} zu mild, ${L.berg.zuStreng} zu streng${num(L.berg.gustBias) ? ` · Böen-Prognose im Schnitt ${L.berg.gustBias > 0 ? '+' : ''}${L.berg.gustBias} km/h` : ''}</p>` : ''}
      ${L.faelle?.length ? `<p class="fine" style="margin:4px 0 0"><b>Gefährliche Fälle:</b> ${L.faelle.map(esc).join(' · ')}</p>` : ''}
      <p class="fine" style="margin:4px 0 0">Gerechnet am ${new Date(L.at).toLocaleDateString('de-CH')}. Details in data/${esc(L.datei || '')}.</p>`
    : '<p class="fine" style="margin:0">Noch kein Lauf.</p>';
  return `<div style="margin-top:12px"><b>Rückblick-Test</b> <span class="fine">${b.auto ? 'läuft jede Woche nachts automatisch (letzte 14 Tage)' : 'automatischer Lauf aus'}</span>
    <div style="margin-top:4px">${b.running ? '<p class="fine" style="margin:0">Läuft gerade …</p>' : body}${b.error ? `<p class="fine" style="margin:4px 0 0">Letzter Versuch: ${esc(b.error)}</p>` : ''}</div>
    ${b.running ? '' : '<div class="btn-row" style="justify-content:flex-start;margin-top:6px"><button class="btn sec" type="button" data-act="btrun">Jetzt prüfen</button></div>'}</div>`;
}

function statusHtml() {
  const d = ST.data;
  if (!d) return '<p class="fine" style="margin:0">Wird geladen …</p>';
  if (d.admin === false) return `<div><b>AFC ${esc(d.version)}</b> <span class="fine">App ${APP_VER}. ${d.hosted ? 'Neue Versionen kommen automatisch, die App lädt sie von selbst.' : 'Updates spielt Lars auf seinem Mac ein, die App lädt sie danach von selbst.'}</span></div>`;
  const u = d.update;
  const upd = u?.hosted ? 'Läuft im Internet: Jede neue Version auf GitHub wird nach bestandenen Tests automatisch eingespielt.'
    : !u?.enabled ? 'Keine Git-Kopie: Update-Prüfung aus.'
    : u.error ? `Letzte Prüfung fehlgeschlagen (${esc(u.error)}).`
    : u.available ? `Neue Version verfügbar, automatische Tests bestanden. ${esc(updText(u))}`
    : u.waiting ? `${esc(updText(u))}. ${esc(u.waiting)}`
    : u.checkedAt ? `Aktuell (geprüft ${timeOf(u.checkedAt)} Uhr).` : 'Noch nicht geprüft.';
  const probs = d.problems?.length ? `<div class="lb-alert due" role="status" style="margin-bottom:12px">${d.problems.map(x => `<div><b>${esc(x.title.replace(/^AFC: /, ''))}:</b> ${esc(x.body)}</div>`).join('')}</div>` : '';
  const aw = d.awake?.enabled ? `<p class="fine" style="margin:6px 0 0">Mac wach halten: ${d.awake.active ? `aktiv bis ${timeOf(d.awake.until)} Uhr` : d.awake.error ? 'hat nicht geklappt (' + esc(d.awake.error) + ')' : 'nachts aus, ab 6 Uhr wieder aktiv'}. Zugeklappt schläft ein MacBook trotzdem.</p>` : '';
  return `${probs}<div><b>AFC ${esc(d.version)}</b> <span class="fine">${upd}</span>
      ${aw}
      <div class="btn-row" style="justify-content:flex-start;margin-top:6px">${u?.available && u.canApply ? `<button class="btn" type="button" data-act="update" ${ST.busy ? 'disabled' : ''}>Jetzt aktualisieren</button>` : ''}${u?.enabled ? '<button class="btn sec" type="button" data-act="updcheck">Nach Updates suchen</button>' : ''}</div></div>`;
}
/** Technischer Teil: Open-Meteo-Verbrauch, was AFC gelernt hat, Rückblick-Test. */
function techHtml() {
  const d = ST.data;
  if (!d) return '<p class="fine" style="margin:0">Wird geladen …</p>';
  const o = d.openMeteo;
  if (!o) return `${learnedHtml(d.learned, d.learnGuard)}${pressureHtml(d.pressure, d.models, d.backfill)}${msDirectHtml(d.msDirect)}${nowcastHtml(d.nowcast, d.siteLearn)}${siteFbHtml(d.siteFeedback)}${thermalHtml(d.thermal)}`;
  const pct = Math.min(100, Math.round(o.calls / o.limitDay * 100)), pl = o.plan, n = x => Math.round(x).toLocaleString('de-CH');
  const hm = ms => new Date(ms).toLocaleTimeString('de-CH', { hour: '2-digit', minute: '2-digit' });
  const ev = m => (m >= 120 && m % 60 === 0 ? `${m / 60} Std.` : m >= 90 ? `${Math.round(m / 6) / 10} Std.` : `${m} Min.`);
  const planTxt = pl ? `Hochrechnung bis ${hm(pl.resetAt)} Uhr: rund ${n(Math.min(pl.forecastToEnd, Math.max(o.calls, pl.budget)))}. Prognose alle ${ev(pl.jobs.fc?.everyMin || 60)}, Windkarte alle ${ev(pl.jobs.wind?.everyMin || 180)}${pl.jobs.ens ? `, Varianten alle ${ev(pl.jobs.ens.everyMin)}` : ''}; nachts seltener, weil dann niemand fliegt.` : '';
  const warn = o.blockedUntil ? ` <b>Open-Meteo sperrt bis ${hm(o.blockedUntil)} Uhr, AFC zeigt so lange den letzten Stand.</b>`
    : pl?.factor == null ? ' <b>Tagesplan aufgebraucht: AFC holt die Prognose nur noch alle 3 Stunden bis zum Neubeginn.</b>'
    : pl.factor > 1 ? ` Sparmodus: Abstände leicht gestreckt, damit es bis ${hm(pl.resetAt)} Uhr reicht.` : '';
  return `<div><b>Open-Meteo heute: ${n(o.calls)} von ${n(o.limitDay)} Gratis-Aufrufen</b> <span class="fine">(${pct} %, letzte Stunde ${n(o.lastHour)})</span>
      <div class="usage-bar" aria-hidden="true"><span style="width:${pct}%;${o.blockedUntil ? 'background:var(--no)' : ''}"></span>${pl ? `<i style="left:${Math.min(100, Math.round(pl.budget / o.limitDay * 100))}%"></i>` : ''}</div>
      <p class="fine" style="margin:6px 0 0">AFC teilt das Kontingent selber über den Tag ein (Plan: ${n(pl?.budget || o.limitDay)}, Rest ist Reserve). Wie viele Leute AFC brauchen, spielt keine Rolle: die Prognose wird einmal für alle geholt. ${planTxt} Der Zähler beginnt um ${hm(Date.parse(o.day + 'T00:00:00Z'))} Uhr neu.${warn}</p></div>
    ${myUsageHtml(d.myafc)}
    ${learnedHtml(d.learned, d.learnGuard)}
    ${pressureHtml(d.pressure, d.models, d.backfill)}
    ${msDirectHtml(d.msDirect)}
    ${nowcastHtml(d.nowcast, d.siteLearn)}
    ${siteFbHtml(d.siteFeedback)}
    ${thermalHtml(d.thermal)}
    ${backtestHtml(d.backtest)}`;
}
function myUsageHtml(m) {
  if (!m) return '';
  if (!m.on) return '<div><b>MyAFC: pausiert bis nach der Testphase</b></div>';
  const err = m.lastErr ? `<p class="fine" style="margin:4px 0 0">Letzter Fehler ${esc(new Date(m.lastErr.at).toLocaleString('de-CH', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }))}: ${esc((m.lastErr.status ? 'HTTP ' + m.lastErr.status + ', ' : '') + m.lastErr.msg)}</p>` : '';
  return `<div><b>MyAFC heute: ${m.q} Fragen, ca. ${m.chf.toFixed(2)} Fr.</b> <span class="fine">(${esc(m.model)}, höchstens ${m.daily} Fragen pro Pilot und Tag)</span>${err}</div>`;
}
function refreshStatus() {
  const a = $('#statusPanel'), b = $('#techPanel');
  if (a) a.innerHTML = statusHtml();
  if (b) b.innerHTML = techHtml();
}
function renderProfile() {
  const el = $('#v-profile');
  const favs = [...S.fav].map(id => S.plan && siteById(id)).filter(Boolean);
  const goName = $('.tabs [data-tab="go"] span')?.textContent || 'Flugtag';
  el.innerHTML = `
    ${pilotCard()}
    <div class="aw-more-tabs"><button type="button" class="aw-row" id="grpRow" data-act="awgo" data-v="group"><span class="aw-ico" aria-hidden="true"><svg viewBox="0 0 24 24" width="20" height="20"><circle cx="9" cy="8" r="3.2" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="17" cy="9.5" r="2.5" fill="none" stroke="currentColor" stroke-width="2"/><path d="M3 20c.8-3.4 3-5 6-5s5.2 1.6 6 5M15.5 14.6c2.6-.3 4.6 1.2 5.5 4.4" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg></span><span class="aw-row-t"><b>Gruppe</b><span>Wer wo fliegen will, Flugschule</span></span></button>${goPlugin() ? '' : `<button type="button" class="aw-row" data-act="awgo" data-v="go"><span class="aw-ico" aria-hidden="true"><svg viewBox="0 0 24 24" width="20" height="20"><path d="M5 12l4 4 10-10M4 20h16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg></span><span class="aw-row-t"><b>${esc(goName)}</b><span>Flugtag planen mit Zug und Heimweg</span></span></button>`}<button type="button" class="aw-row" data-act="awgo" data-v="settings"><span class="aw-ico" aria-hidden="true"><svg viewBox="0 0 24 24" width="20" height="20"><path d="M4 7h9M19 7h1M4 17h1M11 17h9" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><circle cx="16" cy="7" r="2.8" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="8" cy="17" r="2.8" fill="none" stroke="currentColor" stroke-width="2"/></svg></span><span class="aw-row-t"><b>Einstellungen</b><span>Ansicht, Sprache, Benachrichtigungen</span></span></button></div>
    ${surveyCard()}
    ${testCard()}
    ${refCard()}
    ${testPanel()}
    <h2 class="prof-h">Mein Fliegen</h2>
    ${pilotPanel()}
    ${ME.user ? `<div class="panel" id="persPanel">${persHtml()}</div>` : ''}
    <div class="panel"><h3>Favoriten</h3>
      ${favs.length ? favs.map(s => `<div class="srow" style="padding-left:0;padding-right:0"><button type="button" class="srow-main" data-act="site" data-id="${esc(s.id)}"><span class="srow-name">${esc(s.name)}</span><span class="srow-sub">${s.alt} m · ${esc(aspectText(s))}</span></button>${starBtn(s.id)}</div>`).join('') : '<p class="fine" style="margin:0">Noch keine Favoriten. Tippe in der Startplatz-Ansicht auf den Stern.</p>'}</div>
    ${accountPanel()}`;
  groupDot();
  if (ME.user && (!PERS.data || PERS.level !== S.level) && !PERS.req) persLoad().then(() => { const x = $('#persPanel'); if (x) x.innerHTML = persHtml(); }).catch(() => {});
  if (isAdminMe() && !ADM.data && !ADM.req) ADM.req = adminLoad().then(() => { if (S.tab === 'profile') renderProfile(); }).catch(() => {}).finally(() => { ADM.req = null; });
}

/* ---- Einstellungen: eigener Reiter (Lars 26.12.2026), damit man sieht, was sich alles ändern lässt. Das Persönliche bleibt im Profil. */
const LAYOUTS = [
  ['list', 'Listenansicht', 'Alle Gebiete als Liste, die Karte im eigenen Reiter.'],
  ['antwort', 'Eine Antwort', 'Beim Öffnen steht gross, ob, wo, ab wann und warum. Alles andere kommt erst beim Antippen.'],
  ['pilot', 'Pilotenansicht', 'Die Karte ist die Startseite, Score und Wetter schweben oben, die Liste lässt sich hochziehen. Mit eigener Schrift und ruhigeren Farben.']
];
/** Kleine Bilder der drei Ansichten: so sieht man vor dem Antippen, was man bekommt. */
const LAY_ART = {
  list: `<svg viewBox="0 0 60 84" aria-hidden="true"><rect width="60" height="84" rx="9" class="la-bg"/><path d="M0 9a9 9 0 0 1 9-9h42a9 9 0 0 1 9 9v17H0z" class="la-sky"/><path d="M0 26l12-9 9 6 13-12 11 10 7-4 8 6v3z" class="la-hill"/>${[33, 46, 59].map((y, i) => `<rect x="5" y="${y}" width="50" height="10" rx="3" class="la-card"/><rect x="9" y="${y + 3.7}" width="${[22, 16, 19][i]}" height="2.6" rx="1.3" class="la-t"/><rect x="43" y="${y + 2.4}" width="8" height="5.2" rx="2" class="la-s${i}"/>`).join('')}<rect x="8" y="75" width="44" height="5" rx="2.5" class="la-card"/></svg>`,
  antwort: `<svg viewBox="0 0 60 84" aria-hidden="true"><rect width="60" height="84" rx="9" class="la-bg"/><path d="M0 9a9 9 0 0 1 9-9h42a9 9 0 0 1 9 9v47H0z" class="la-sky"/><path d="M0 50l12-13 9 8 13-16 11 13 7-6 8 9v11H0z" class="la-hill"/><rect x="6" y="9" width="40" height="6" rx="3" class="la-w"/><rect x="6" y="18" width="28" height="6" rx="3" class="la-w"/><rect x="6" y="28" width="20" height="2.6" rx="1.3" class="la-w"/><rect x="5" y="61" width="50" height="9" rx="3" class="la-card"/><rect x="8" y="75" width="44" height="5" rx="2.5" class="la-card"/></svg>`,
  pilot: `<svg viewBox="0 0 60 84" aria-hidden="true"><rect width="60" height="84" rx="9" class="la-map"/><path d="M-1 58c14-10 18 4 30-8s18-6 32-18M-1 40c12-8 20 2 28-8s20-8 34-14" class="la-iso"/><circle cx="18" cy="42" r="3" class="la-s0"/><circle cx="41" cy="36" r="3" class="la-s1"/><circle cx="31" cy="53" r="3" class="la-s0"/><rect x="5" y="6" width="50" height="15" rx="5" class="la-card"/><rect x="9" y="10" width="9" height="7" rx="2.4" class="la-s0"/><rect x="22" y="12" width="24" height="2.6" rx="1.3" class="la-t"/><path d="M0 68a6 6 0 0 1 6-6h48a6 6 0 0 1 6 6v7a9 9 0 0 1-9 9H9a9 9 0 0 1-9-9z" class="la-card"/><rect x="24" y="65" width="12" height="1.8" rx=".9" class="la-t"/></svg>`
};
function renderSettings() {
  const el = $('#v-settings'), log = store.get('log', []);
  const lay = RUHIG() ? 'pilot' : ANTWORT() ? 'antwort' : 'list';
  el.innerHTML = `
    <div class="panel"><h3>Darstellung</h3>
      <div class="lay-pick" role="group" aria-label="Ansicht">${LAYOUTS.map(([k, n]) => `<button type="button" data-act="layoutset" data-v="${k}" aria-pressed="${k === lay}">${LAY_ART[k]}<span>${n}</span></button>`).join('')}</div>
      <p class="fine" style="margin-bottom:14px">${LAYOUTS.find(x => x[0] === lay)[2]}</p>
      <div class="seg seg-fit" role="group" aria-label="Darstellung">${[['auto', 'Automatisch'], ['light', 'Hell'], ['dark', 'Dunkel'], ['sun', 'Sonne']].map(([k, n]) => `<button type="button" data-act="theme" data-v="${k}" aria-pressed="${S.theme === k}">${n}</button>`).join('')}</div>
      <p class="fine">«Sonne»: grössere Schrift und starker Kontrast, gut lesbar draussen am Startplatz. Schnell ein- und ausschalten mit dem Sonnen-Knopf oben.</p>
      <details class="prof-more"${S.moreOpen ? ' open' : ''}><summary>Für Profis: Bewegung, 3D und Haptik</summary>
      <div class="seg" role="group" aria-label="Bewegung" style="margin-top:10px">${[['full', 'Volle Bewegung'], ['calm', 'Ruhig']].map(([k, n]) => `<button type="button" data-act="motion" data-v="${k}" aria-pressed="${(k === 'calm') === MO.calm}">${n}</button>`).join('')}</div>
      <p class="fine">«Ruhig»: weniger leuchtende Teilchen in 3D, kein Schein, langsamer und ohne Anflug ins Tal beim Öffnen. Die Daten bleiben gleich.</p>
      <div class="seg" role="group" aria-label="Himmel live" style="margin-top:10px">${[['on', 'Himmel live'], ['off', 'Einfaches Bild']].map(([k, n]) => `<button type="button" data-act="skyset3d" data-v="${k}" aria-pressed="${(k === 'on') === (store.get('skyLive', SKY_DEFAULT) !== false)}">${n}</button>`).join('')}</div>
      <p class="fine">«Himmel live»: oben in der Listenansicht dein Lieblingsstartplatz in echtem 3D, mit Licht, Wolken und Wind von jetzt. «Einfaches Bild» zeigt nur die gezeichnete Bergkette (spart Akku). Ist ein Gerät zu langsam, bleibt das Bild von selbst stehen.</p>
      <div class="seg" role="group" aria-label="Haptik" style="margin-top:10px">${[['on', 'Haptik an'], ['off', 'Haptik aus']].map(([k, n]) => `<button type="button" data-act="hapticset" data-v="${k}" aria-pressed="${(k === 'on') === (store.get('haptic', RUHIG()) !== false)}">${n}</button>`).join('')}</div>
      <p class="fine">Ein feines Tippen beim Antippen, beim Ziehen der Liste und am Zeitregler. Auf dem iPhone ab iOS 18, auf Android überall.</p>
      <div class="seg" role="group" aria-label="3D-Look" style="margin-top:10px">${[['glow', 'Hell mit Leuchten'], ['dark', 'Nacht-Look'], ['day', 'Ohne Leuchten']].map(([k, n]) => `<button type="button" data-act="glowset" data-v="${k}" aria-pressed="${k === (!MO.glow ? 'day' : MO.dark ? 'dark' : 'glow')}">${n}</button>`).join('')}</div>
      <p class="fine">Look: «Hell mit Leuchten» lässt die Karte fast wie am Tag, Wind und Thermik leuchten trotzdem. «Nacht-Look» dunkelt alles stark ab. «Ohne Leuchten» zeigt die Karte in normalen Farben.</p>
      <div class="seg" role="group" aria-label="3D-Grafik" style="margin-top:10px">${[['old', 'Bewährt'], ['new', 'Neue 3D-Welt (Test)']].map(([k, n]) => `<button type="button" data-act="w3set" data-v="${k}" aria-pressed="${(k === 'new') === w3On()}">${n}</button>`).join('')}</div>
      <p class="fine">«Neue 3D-Welt»: echte Bäume, Häuser, Wolken und Licht (Three.js). Noch im Test: wenn es auf deinem Gerät ruckelt, wieder «Bewährt» wählen.</p></details></div>
    <div class="panel"><h3>Sprache</h3>
      <div class="seg seg-lang" role="group" aria-label="Sprache">${Object.entries(window.AFCI18N?.sprachen || { de: 'Deutsch' }).map(([k, n]) => `<button type="button" translate="no" data-act="langset" data-v="${k}" lang="${k}" aria-pressed="${(window.AFCI18N?.lang || 'de') === k}">${n}</button>`).join('')}</div>
      <p class="fine">Texte der App in Deutsch, Französisch, Italienisch oder Englisch. Namen von Orten und Startplätzen bleiben, wie sie sind.</p></div>
    <div class="panel"><h3>Benachrichtigungen</h3><div id="pushPanel">${pushHtml()}</div></div>
    ${ME.user ? `<div class="panel"><h3>iPhone-Widget</h3><div id="wgPanel">${widgetHtml()}</div></div>` : ''}
    <div class="panel"><h3>Hilfe</h3><div class="btn-row" style="justify-content:flex-start;flex-wrap:wrap"><button class="btn sec" type="button" data-act="intro">Einführung nochmals ansehen</button>${ME.user ? '<button class="btn sec" type="button" data-act="feedback">Rückmeldung an Lars</button>' : ''}</div></div>
    <div class="panel"><h3>AFC und Updates</h3><div id="statusPanel">${statusHtml()}</div></div>
    <details class="prof-tech" ${S.techOpen ? 'open' : ''}><summary><span class="prof-h">Technik und Daten</span><span class="fine">Verbrauch, was AFC gelernt hat, Datenquellen, Datenschutz</span></summary>
    <div class="panel"><h3>Verbrauch und Lernen</h3><div id="techPanel">${techHtml()}</div></div>
    <div class="panel"><h3>Datenquellen</h3>${sourcesHtml()}</div>
    <div class="panel"><h3>Gemeldete Flüge und AFC-Score</h3>
      ${flightCheck(log)}
      ${log.length ? `<div class="tw"><table class="plain"><thead><tr><th>Datum</th><th>Startplatz</th><th>Flug</th><th>Score</th><th></th></tr></thead><tbody>${log.slice().reverse().map((r, i) => `<tr><td>${new Date(r.launchTime).toLocaleDateString('de-CH')}</td><td>${esc(r.name)}</td><td>${r.launched ? '★'.repeat(r.quality) : 'nicht geflogen'}</td><td>${num(r.afcScore) ? r.afcScore : '–'}${flightMatch(r) && flightMatch(r) !== 'passt' ? ` <span class="fine" title="${flightMatch(r)}">(${flightMatch(r)})</span>` : ''}</td><td><button type="button" class="star" data-act="logdel" data-i="${log.length - 1 - i}" aria-label="Eintrag entfernen">✕</button></td></tr>`).join('')}</tbody></table></div>` : '<p class="fine" style="margin:0">Noch keine Einträge. Nach einem Flug über die Startplatz-Ansicht melden.</p>'}
      <p class="fine">Gemeldete Flüge werden anonym gespeichert (ohne Namen, mit zufälliger Gerätekennung).</p></div>
    <div class="panel"><h3>Datenschutz</h3>
      <div class="btn-row" style="justify-content:flex-start"><button class="btn sec" type="button" data-act="export">Meine Daten exportieren</button><button class="btn sec" type="button" data-act="wipe">Meine Daten löschen</button><a class="btn sec" href="/privacy">Datenschutzerklärung</a><a class="btn sec" href="/nutzung">Nutzungsbedingungen</a><a class="btn sec" href="/impressum">Impressum</a></div></div>
    </details>
    <p class="fine">AFC ${esc(S.plan?.version || APP_VER)} · ${S.plan?.siteCount ?? ''} Startplätze (DHV-Geländedatenbank) · Prognose: MeteoSchweiz, DWD, ECMWF über Open-Meteo · Messwerte: MeteoSchweiz · Karte: swisstopo. Keine Gewähr. Der Startentscheid liegt immer bei der Pilotin oder beim Piloten. <a href="/genau" target="_blank" rel="noopener">So genau war AFC</a> · <a href="/quellen" target="_blank" rel="noopener">Alle Datenquellen</a></p>`;
  el.querySelector('.prof-tech')?.addEventListener('toggle', e => { S.techOpen = e.target.open; });
  el.querySelector('.prof-more')?.addEventListener('toggle', e => { S.moreOpen = e.target.open; });
  if (ME.user && !WG.data && !WG.req) WG.req = jsonPost('/api/me/widget', undefined, 'GET').then(j => { WG.data = j; const x = $('#wgPanel'); if (x) x.innerHTML = widgetHtml(); }).catch(() => {}).finally(() => { WG.req = null; });
}

/* ---- iPhone-Widget (lib/widget.js): bis zur App im App Store über die Gratis-App Scriptable */
const WG = { data: null, req: null, script: null };
const SCRIPTABLE_URL = 'https://apps.apple.com/app/scriptable/id1405459188';
function widgetHtml() {
  const d = WG.data;
  const intro = '<p class="fine" style="margin-top:0">Bester Startplatz mit Score direkt auf dem Homescreen und dem Sperrbildschirm, ohne AFC zu öffnen. Tagsüber für heute, ab 17 Uhr für morgen, mit deinen Favoriten und deiner Stufe. Bis AFC im App Store ist, zeigt die Gratis-App Scriptable das Widget an.</p>';
  if (WG.script) return intro + `<ol class="wg-steps">
      <li><a href="${SCRIPTABLE_URL}" target="_blank" rel="noopener">Scriptable</a> aus dem App Store laden (gratis).</li>
      <li><button class="btn" type="button" data-act="wgcopy">Skript kopieren</button></li>
      <li>In Scriptable oben rechts auf <b>+</b> tippen, einfügen, oben den Namen <b>AFC</b> geben und auf <b>Fertig</b> tippen. Mit ▶︎ siehst du schon die Vorschau.</li>
      <li>Homescreen lange drücken › <b>Bearbeiten</b> › <b>Widget hinzufügen</b> › Scriptable, klein oder mittel. Danach das Widget lange drücken › <b>Widget bearbeiten</b> › Script: <b>AFC</b>.</li>
      <li>Sperrbildschirm: lange drücken › <b>Anpassen</b> › Sperrbildschirm › Widgets › Scriptable, dann ebenso Script <b>AFC</b> wählen.</li>
    </ol>
    <p class="fine">Der Link im Skript ist persönlich: Wer ihn hat, sieht nur deinen besten Startplatz, sonst nichts. Ein neuer Link sperrt den alten.</p>`;
  if (!d) return intro + '<p class="fine">wird geladen …</p>';
  return intro + `<div class="btn-row" style="justify-content:flex-start;flex-wrap:wrap"><button class="btn" type="button" data-act="wgnew">${d.has ? 'Skript neu erstellen' : 'Widget einrichten'}</button>${d.has ? '<button class="btn sec" type="button" data-act="wgdel">Widget-Link löschen</button>' : ''}</div>
    ${d.has ? `<p class="fine">Eingerichtet ${esc(whenTxt(d.created))}${d.lastUsed ? ', zuletzt abgerufen ' + esc(whenTxt(d.lastUsed)) : ', noch nie abgerufen'}.</p>` : ''}`;
}
async function widgetAct(act) {
  const box = () => $('#wgPanel');
  if (act === 'wgcopy') {
    try { await navigator.clipboard.writeText(WG.script); toast('Skript kopiert. Jetzt in Scriptable einfügen.'); } catch { prompt('Kopieren:', WG.script); }
    return;
  }
  if (act === 'wgnew' && WG.data?.has && !(await ask({ title: 'Neues Widget-Skript?', text: 'Der bisherige Link hört auf zu funktionieren. Danach das neue Skript in Scriptable einfügen.', ok: 'Neu erstellen' }))) return;
  if (act === 'wgdel' && !(await ask({ title: 'Widget-Link löschen?', text: 'Das Widget auf deinem iPhone zeigt dann nichts mehr an.', ok: 'Löschen', danger: true }))) return;
  try {
    const j = await jsonPost('/api/me/widget', act === 'wgdel' ? undefined : {}, act === 'wgdel' ? 'DELETE' : 'POST');
    WG.data = { ...WG.data, ...j };
    WG.script = act === 'wgdel' ? null : j.script;
    if (box()) box().innerHTML = widgetHtml();
    if (act === 'wgdel') toast('Widget-Link gelöscht');
  } catch (err) { toast(errTxt(err)); }
}

/* ---- Flugbuch (lib/logbook.js, /api/logbook): Flüge, Ausrüstung, fällige Checks. Bleibt auf diesem Rechner. */
const LB = { data: null, req: null, year: 'all' };
const LG = () => window.AFCLog;
const lbFetch = (url, opt = {}) => fetch(url, { ...opt, headers: { 'X-AFC-Client': clientId, ...(opt.body ? { 'Content-Type': 'application/json' } : {}), ...(opt.headers || {}) } });
async function lbLoad(force = false) {
  if (LB.data && !force) return LB.data;
  LB.req ??= (async () => {
    const r = await lbFetch('/api/logbook');
    if (!r.ok) throw new Error('Flugbuch nicht erreichbar (' + r.status + ')');
    LB.data = await r.json();
    await lbMigrate();
    return LB.data;
  })().finally(() => { LB.req = null; });
  return LB.req;
}
// Einmalig: alte «Flug melden»-Einträge aus dem Browser ins Flugbuch übernehmen
async function lbMigrate() {
  if (store.get('logMigrated') || !LG()) return;
  for (const r of store.get('log', []).filter(x => x.launched)) {
    const f = LG().cleanFlight({ date: String(r.launchTime || '').slice(0, 10), siteId: r.siteId, siteName: r.name, rating: r.quality, note: r.note, afcScore: r.afcScore, start: new Date(r.launchTime).toTimeString().slice(0, 5) });
    if (f) await lbSave('flight', f, true).catch(() => {});
  }
  store.set('logMigrated', true);
}
async function lbSave(kind, item, quiet = false) {
  const r = await lbFetch(`/api/logbook/${kind}/${kind === 'settings' ? 'main' : item.id}`, { method: 'PUT', body: JSON.stringify(item) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || 'Fehler ' + r.status);
  const d = LB.data;
  if (kind === 'settings') d.settings = j.item;
  else { const list = kind === 'flight' ? d.flights : d.gear, i = list.findIndex(x => x.id === j.item.id); if (i >= 0) list[i] = j.item; else list.push(j.item); }
  d.flights.sort((a, b) => (b.date + b.start).localeCompare(a.date + a.start));
  if (!quiet) lbSyncProfile();
  return j.item;
}
async function lbDelete(kind, id) {
  const r = await lbFetch(`/api/logbook/${kind}/${id}`, { method: 'DELETE' });
  if (!r.ok) throw new Error('Fehler ' + r.status);
  if (kind === 'flight') LB.data.flights = LB.data.flights.filter(x => x.id !== id);
  else LB.data.gear = LB.data.gear.filter(x => x.id !== id);
  lbSyncProfile();
}
/**
 * Flüge aus dem Pilotenprofil ins Flugbuch übernehmen: Wer im Profil mehr Flüge angibt, als das Flugbuch kennt,
 * hat die übrigen vor dem Flugbuch gemacht. Sonst zeigt das Flugbuch «0 Flüge», obwohl im Profil 150 stehen.
 */
async function lbAlignBefore(quiet = true) {
  const d = LB.data, pr = store.get('pilot', {});
  if (!d || !num(pr.flights)) return false;
  const total = (d.settings.flightsBefore || 0) + d.flights.length;
  if (pr.flights <= total) return false;
  try { await lbSave('settings', { ...d.settings, flightsBefore: pr.flights - d.flights.length }, quiet); return true; } catch { return false; }
}
/** Pilotenprofil aus dem Flugbuch nachführen (Flüge, Stunden, letzter Flug, Schirmklasse). */
function lbSyncProfile() {
  const d = LB.data, p = d && LG()?.profileFromLog(d.flights, d.settings);
  if (!p) return;
  // Ein noch unvollständiges Flugbuch darf die Erfahrung nicht senken (3 importierte Flüge ≠ 3 Flüge im Jahr)
  const prev = store.get('pilot', {});
  const pr = { ...prev, ...p, flights: Math.max(p.flights, prev.flights || 0), hours12: Math.max(p.hours12, prev.hours12 || 0) };
  if (prev.lastFlight && (!p.lastFlight || prev.lastFlight > p.lastFlight)) pr.lastFlight = prev.lastFlight;
  const g = d.gear.find(x => x.id === d.settings.defaults?.glider);
  const cls = g?.cert?.toUpperCase().match(/\b(?:EN[- ]?)?([A-D])\b|CCC/);
  if (cls) pr.glider = cls[1] || 'D';
  store.set('pilot', pr);
  const pl = P()?.pilotLevel(pr);
  if (pl && !store.get('levelManual') && pl.level !== S.level) {
    S.level = pl.level; store.set('level', S.level); S.detail.clear(); loadPlan();
    // nicht still umstellen: sagen, warum (änderbar unter Profil)
    toast(`Erfahrung jetzt «${LEVEL_INFO[S.level][0]}»: ${pl.why.at(-1)}. Änderbar unter Profil.`);
  }
}
const ddmm = d => d.slice(8, 10) + '.' + d.slice(5, 7) + '.';
const MONTHS = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];
/** AFC-Wert eines Startplatzes an einem Tag zur Startzeit (oder bestes Fenster), solange der Plan den Tag kennt. */
function afcScoreAt(siteId, date, start) {
  const p = S.plan, d = p?.dates?.indexOf(date) ?? -1, site = siteId && p?.sites?.find(x => x.id === siteId);
  if (!site) return siteId && date === todayKey() ? PL.sc?.s?.[siteId]?.[PL.sc.dates.indexOf(date)]?.s ?? null : null;
  if (d < 0) return null;
  const day = site.days?.[d], h = start ? Number(start.slice(0, 2)) : NaN;
  const at = Number.isFinite(h) ? day?.scores?.[h - (p.h0 ?? 6)] : null;
  return num(at) ? at : day?.best?.score ?? null;
}
/** Prognose zur Startzeit festhalten (Wind, Thermik, Basis, Fenster), solange AFC den Tag kennt. Für den Rückblick. */
async function afcFcAt(siteId, date, start) {
  if (!siteId || !S.plan?.dates?.includes(date) || !siteById(siteId)) return null;
  try {
    const d = await loadDetail(siteId), day = d.days.find(x => x.date === date);
    if (!day || d._savedAt) return null;
    const h = start ? Number(start.slice(0, 2)) : day.best?.peak;
    const hr = day.hours.find(x => x.h === h) || day.hours.find(x => x.h === day.best?.peak);
    if (!hr) return null;
    return { h: hr.h, score: hr.score, speed: hr.speed, gust: hr.gust, dir: hr.dir, top: hr.thermalTop, base: hr.cloudBase, wstar: hr.wstar, valley: hr.valley?.[0] ?? null, from: day.best ? Number(String(day.best.from).slice(0, 2)) : null, to: day.best ? Number(String(day.best.to).slice(0, 2)) : null };
  } catch { return null; }
}
/** Rückblick-Karte im Flug: was AFC sagte und wie es war. */
function reviewHtml(f) {
  const fc = f.afcFc;
  if (!fc) return '';
  const rv = LG().flightReview(f);
  const sym = { ok: '✓', more: '↑', less: '↓' };
  return `<div class="fld lb-wide rv"><span>Rückblick: Prognose gegen Flug</span>
    <p class="fine" style="margin:0 0 6px">AFC sagte für ${fc.h}–${fc.h + 1} Uhr: Score ${fc.score ?? '–'}, Wind ${fc.speed ?? '–'} km/h${num(fc.dir) ? ' aus ' + dirLabel(fc.dir) : ''}, Böen ${fc.gust ?? '–'}${num(fc.top) ? ', Thermik bis ' + fc.top + ' m' : ''}${num(fc.base) ? ', Basis ' + fc.base + ' m' : ''}.</p>
    ${rv.length ? `<div class="rv-list">${rv.map(x => `<div class="rv-row rv-${x.lvl}"><span class="rv-i" aria-hidden="true">${sym[x.lvl]}</span><span><b>${esc(x.k)}</b><small>Prognose ${esc(x.fc)} · Flug ${esc(x.real)}</small></span><span class="rv-n">${esc(x.note)}</span></div>`).join('')}</div>` : '<p class="fine" style="margin:0">Mit einer IGC-Datei (z.B. aus FlySkyHy) vergleicht AFC auch Thermikhöhe und Steigen.</p>'}
    <p class="fine" style="margin:6px 0 0">Stimmt das mit deinem Gefühl? Gleich darunter bei «AFC-Bewertung» sagen, ob AFC richtig, zu streng oder zu mild war.</p></div>`;
}
/** Neuester Flug der letzten 14 Tage an einem bekannten Startplatz ohne Rückmeldung. */
function feedbackDue() {
  const d = LB.data;
  if (!d) return null;
  const from = new Date(Date.now() - 14 * 86400000).toLocaleDateString('sv-SE'), skip = store.get('fbSkip', []);
  return d.flights.find(f => f.siteId && f.date >= from && !f.afcVerdict && !skip.includes(f.id)) || null;
}
const rerender = () => { if (S.tab === 'book') renderBook(); else if (S.tab === 'decide') renderDecide(); };
function feedbackHtml() {
  const f = feedbackDue(), L = LG();
  if (!f || !L) return '';
  const when = f.date === todayKey() ? 'heute' : f.date === new Date(Date.now() - 86400000).toLocaleDateString('sv-SE') ? 'gestern' : 'am ' + ddmm(f.date);
  return `<div class="lb-ask" role="region" aria-label="Rückmeldung zum Flug">
    <div><b>Wie lag AFC bei deinem Flug?</b> <span class="fine">${esc(f.siteName || '')}, ${when}${f.start ? ' ' + f.start : ''}${num(f.afcScore) ? ` · AFC sagte ${f.afcScore}` : ''}</span></div>
    <div class="lb-ask-btns">${Object.entries(L.VERDICTS).map(([k, n]) => `<button type="button" class="btn sec" data-act="fb" data-id="${esc(f.id)}" data-v="${k}">${n}</button>`).join('')}</div>
    <button type="button" class="linkbtn fine" data-act="fbskip" data-id="${esc(f.id)}">Diesen Flug nicht bewerten</button></div>`;
}
/* «Bist du heute geflogen?»: Kurzbewertung ohne Flugbuch-Eintrag (Thierry, 24.11.: erfahrene Piloten erfassen keine Flüge).
 * Speichert einen Flug mit quick:true (nur Datum, Startplatz, Urteil). Zählt für Testphase und Lernen wie jede Rückmeldung. */
function flownAskHtml() {
  if (!ME.user || !LB.data || !S.plan?.dates.includes(todayKey())) return '';   // abends zeigt Entscheid schon morgen: trotzdem nach heute fragen
  const h = Number(new Date().toLocaleString('en-GB', { hour: '2-digit', hour12: false, timeZone: 'Europe/Zurich' }));
  if (h < 15 || store.get('flownAsk') === todayKey() || LB.data.flights.some(f => f.date === todayKey())) return '';
  const L = LG(), sid = flownGuess(), site = siteById(sid);
  if (!L || !site) return `<div class="lb-ask" role="region" aria-label="Heute geflogen?">
    <div><b>Bist du heute geflogen?</b> <span class="fine">Zwei Tipps, kein Flugbuch nötig. So wird AFC genauer.</span></div>
    <div class="lb-ask-btns"><button type="button" class="btn" data-act="quickrate">Ja, kurz bewerten</button><button type="button" class="btn sec" data-act="flownno">Nein</button></div>
    <button type="button" class="linkbtn fine" data-act="flownskip">Heute nicht mehr fragen</button></div>`;
  // Ein Tipp genügt: Startplatz ist schon gewählt (dein häufigster Favorit), nur noch sagen, wie AFC lag
  return `<div class="lb-ask" role="region" aria-label="Heute geflogen?">
    <div><b>Heute geflogen? Wie lag AFC am ${esc(site.name)}?</b> <span class="fine">Ein Tipp genügt. Daraus entsteht die Trefferquote auf <a href="/genau" target="_blank" rel="noopener">So genau war AFC</a>.</span></div>
    <div class="lb-ask-btns">${Object.entries(L.VERDICTS).map(([k, n]) => `<button type="button" class="btn${k === 'richtig' ? '' : ' sec'}" data-act="qr1" data-id="${esc(sid)}" data-v="${k}">${n}</button>`).join('')}</div>
    <p class="fine lb-ask-more"><button type="button" class="linkbtn" data-act="quickrate">Anderer Startplatz</button><button type="button" class="linkbtn" data-act="flownno">Nicht geflogen</button><button type="button" class="linkbtn" data-act="flownskip">Heute nicht fragen</button></p></div>`;
}
/** Wo bist du heute wohl geflogen? Der Favorit, an dem du am meisten fliegst, sonst der beste Favorit von heute, sonst der beste Startplatz. */
function flownGuess() {
  const d = S.plan?.dates.indexOf(todayKey()) ?? -1, sc = x => x?.days?.[d]?.best?.score ?? -1;
  const n = {}; for (const f of LB.data?.flights || []) if (f.siteId) n[f.siteId] = (n[f.siteId] || 0) + 1;
  const favs = [...S.fav].map(siteById).filter(x => x && !x.blocked);
  const pool = favs.length ? favs : (S.plan?.sites || []).filter(x => !x.blocked);
  return pool.slice().sort((a, b) => (n[b.id] || 0) - (n[a.id] || 0) || sc(b) - sc(a))[0]?.id || '';
}
/** Kurzbewertung speichern (ein Flug mit quick:true). Wirft bei Fehlern. */
async function quickSave(sid, v) {
  const L = LG(), today = todayKey(), site = siteById(sid);
  await lbLoad();
  // schon eine Kurzbewertung für diesen Startplatz heute? Dann nur das Urteil ändern
  const old = LB.data.flights.find(f => f.quick && f.date === today && f.siteId === sid);
  const item = old ? { ...old, afcVerdict: v } : { id: L.newId(), date: today, start: '', durMin: 0, siteId: sid, siteName: site?.name || '', startAlt: num(site?.alt) ? Math.round(site.alt) : null, afcVerdict: v, quick: true, afcScore: afcScoreAt(sid, today, ''), afcFc: await afcFcAt(sid, today, '') };
  await lbSave('flight', item, true);
  store.set('flownAsk', today);
  const left = ME.test && !ME.test.done ? Math.max(0, (ME.test.left ?? 1) - 1) : 0;
  toast(`Danke! ${v === 'richtig' ? 'Gut zu wissen.' : 'AFC lernt daraus.'}${left ? ` Noch ${left} bis zum Ende der Testphase.` : ''}`);
  haptic('ok');
  rerender(); if (v !== 'richtig') loadPlan();
  rawFetch('/api/me', { cache: 'no-store' }).then(x => x.json()).then(j => { if (j.test) { ME.test = j.test; rerender(); } }).catch(() => {});
}
async function quickOne(b) {
  if (!ME.user || !LG() || b.disabled) return;
  b.closest('.lb-ask')?.querySelectorAll('button').forEach(x => (x.disabled = true));
  try { await quickSave(b.dataset.id, b.dataset.v); }
  catch (err) { b.closest('.lb-ask')?.querySelectorAll('button').forEach(x => (x.disabled = false)); toast('Nicht gespeichert: ' + errTxt(err)); }
}
function quickRate(siteId) {
  const L = LG();
  if (!ME.user || !L) return;
  const all = (S.plan?.sites || []).filter(x => !x.blocked);
  const favs = [...S.fav].map(siteById).filter(Boolean);
  const today = todayKey(), d = S.plan?.dates.indexOf(today) ?? -1;
  const sc = x => x.days?.[d]?.best?.score ?? -1;
  const pick = siteId || flownGuess();
  const opts = [...favs, ...all.filter(x => !S.fav.has(x.id)).sort((a, b) => a.name.localeCompare(b.name))];
  const dd = dlg('#msgDlg', `<div class="dlg-in"><div class="dlg-h"><h2 id="msgDlgT">Bist du heute geflogen?</h2><button class="x-btn" type="button" data-act="closemsg" aria-label="Schliessen">×</button></div>
    <div class="prof-form">
      <label class="fld"><span>Wo bist du gestartet?</span><select id="qrSite">${pick ? '' : '<option value="">– bitte wählen –</option>'}${opts.map(x => `<option value="${esc(x.id)}" ${x.id === pick ? 'selected' : ''}>${esc(x.name)}${sc(x) >= 0 ? ' · AFC ' + sc(x) : ''}</option>`).join('')}</select></label>
      <p style="margin:6px 0 2px"><b>Wie lag AFC heute?</b></p>
      <div class="qr-btns">${Object.entries(L.VERDICTS).map(([k, n]) => `<button type="button" class="btn${k === 'richtig' ? '' : ' sec'}" data-qr="${k}">${n}</button>`).join('')}</div>
      <p class="gate-err" id="qrErr" role="alert"></p>
      <p class="fine" style="margin:4px 0 0"><button type="button" class="linkbtn" data-qr="nofly">Doch nicht gestartet</button> · <button type="button" class="linkbtn" data-qr="full">Ganzen Flug eintragen</button></p>
    </div></div>`);
  dd.onclick = async e => {
    const b = e.target.closest('[data-qr]'); if (!b) return;
    const v = b.dataset.qr, sid = $('#qrSite')?.value;
    if (v === 'nofly') { dd.onclick = null; closeDlg(dd); store.set('flownAsk', today); noflyForm(sid || pick); return; }
    if (v === 'full') { dd.onclick = null; closeDlg(dd); lbLoad().then(() => flightForm()).catch(err => toast(errTxt(err))); return; }
    if (!sid) { $('#qrErr').textContent = 'Bitte den Startplatz wählen.'; return; }
    b.disabled = true;
    try { await quickSave(sid, v); dd.onclick = null; closeDlg(dd); }
    catch (err) { b.disabled = false; $('#qrErr').textContent = 'Nicht gespeichert: ' + errTxt(err); }
  };
}
const stars = n => (num(n) ? '★'.repeat(n) + '<span class="lb-off">' + '★'.repeat(5 - n) + '</span>' : '');
/** Fällige Checks und Packtermine (für Flugbuch und Entscheid). */
function gearAlerts() {
  const d = LB.data;
  if (!d || !LG()) return [];
  return d.gear.filter(g => !g.retired).flatMap(g => LG().gearStatus(g, d.flights).items.filter(x => x.level !== 'ok').map(x => ({ ...x, gear: LG().gearName(g) })));
}
function gearAlertHtml(list = gearAlerts()) {
  if (!list.length) return '';
  const due = list.some(x => x.level === 'due');
  return `<div class="lb-alert ${due ? 'due' : 'warn'}" role="status">${list.map(x => `<div><b>${esc(x.gear)}:</b> ${esc(x.text)}</div>`).join('')}</div>`;
}

/** Kleine Szene für leere Seiten: Tal mit Bergen, ein bis drei Schirme kreisen ruhig (Zierde, ohne Bewegung bei «weniger Bewegung»). */
function sceneSvg(n = 1) {
  const g = [[170, 58, 7, 0], [112, 44, 9, -3], [214, 76, 11, -6]].slice(0, n).map(([x, y, d, dl], i) => `<g class="es-c" style="transform-origin:${x}px ${y}px;animation-duration:${d}s;animation-delay:${dl}s"><g class="es-b" style="animation-delay:${-i * .7}s"><path class="es-w" d="M${x - 14} ${y}Q${x} ${y - 11} ${x + 14} ${y}"/><path class="es-l" d="M${x - 6} ${y}L${x} ${y + 11}L${x + 6} ${y}"/><circle class="es-p" cx="${x}" cy="${y + 12.5}" r="2"/></g></g>`).join('');
  return `<svg class="es-svg" viewBox="0 0 280 140" aria-hidden="true"><circle class="es-sun" cx="236" cy="30" r="14"/><path class="es-m1" d="M0 140L0 96L46 70L84 90L132 46L178 82L226 62L280 86L280 140Z"/><path class="es-snow" d="M120 57L132 46L144 57L137 55L131 60Z"/><path class="es-m2" d="M0 140L0 118L90 106L170 118L280 104L280 140Z"/>${g}</svg>`;
}

function renderBook() {
  const el = $('#v-book');
  if (!LB.data) {
    el.innerHTML = '<div class="warm"><div class="spinner"></div>Flugbuch wird geladen …</div>';
    lbLoad().then(() => { if (S.tab === 'book') renderBook(); }).catch(err => { el.innerHTML = `<div class="empty">${esc(errTxt(err))}</div>`; });
    return;
  }
  const L = LG(), d = LB.data, st = L.logStats(d.flights, d.settings);
  const years = [...new Set(d.flights.map(f => f.date.slice(0, 4)))].sort().reverse();
  const shown = LB.year === 'all' ? d.flights : d.flights.filter(f => f.date.startsWith(LB.year));
  const gearById = Object.fromEntries(d.gear.map(g => [g.id, g]));
  let lastMonth = '';
  const LB_FIRST = 8, cut = !LB.all && shown.length > LB_FIRST + 2;      // ruhig: zuerst die letzten Flüge, der Rest auf einen Tipp
  const rows = (cut ? shown.slice(0, LB_FIRST) : shown).map(f => {
    const m = f.date.slice(0, 7), head = m !== lastMonth ? `<div class="lb-month">${MONTHS[Number(m.slice(5)) - 1]} ${m.slice(0, 4)}</div>` : '';
    lastMonth = m;
    const route = [f.siteName || 'Start ?', f.landingName].filter(Boolean).join(' → ');
    const sub = [f.kind && L.FLIGHT_KINDS[f.kind], gearById[f.gliderId] && L.gearName(gearById[f.gliderId]), num(f.km) ? f.km + ' km' : '', L.altDiff(f) != null ? (L.altDiff(f) >= 0 ? L.altDiff(f) + ' m Höhendiff.' : 'Landung ' + -L.altDiff(f) + ' m höher') : '', f.quick ? 'Kurzbewertung' : '', f.track ? 'IGC' : '', f.afcVerdict && f.afcVerdict !== 'richtig' ? 'AFC ' + L.VERDICTS[f.afcVerdict].toLowerCase() : ''].filter(Boolean).join(' · ');
    return `${head}<button type="button" class="lb-row" data-act="lbflight" data-id="${esc(f.id)}"><span class="lb-date">${ddmm(f.date)}${f.start ? `<small>${f.start}</small>` : ''}</span><span class="lb-main"><b>${esc(route)}</b><small>${esc(sub)}${f.rating ? ' ' + stars(f.rating) : ''}</small></span><span class="lb-dur">${f.durMin ? L.fmtDur(f.durMin) : '–'}</span></button>`;
  }).join('');
  const gear = d.gear.slice().sort((a, b) => a.retired - b.retired || Object.keys(L.GEAR_TYPES).indexOf(a.type) - Object.keys(L.GEAR_TYPES).indexOf(b.type));
  const empty = !d.flights.length && !d.settings.flightsBefore && !d.gear.length;
  el.innerHTML = empty ? `
    ${testCard()}
    <div class="panel lb-start empty-scene">
      ${sceneSvg(1)}
      <h3>Noch keine Flüge</h3>
      <p>Lade einen Flug aus deinem Vario oder Handy. Start, Landung, Dauer und Thermik füllt AFC selbst aus.</p>
      <div class="btn-row es-btns"><label class="btn lb-file">IGC-Datei laden<input type="file" id="lbIgc" accept=".igc,.IGC,application/octet-stream,text/plain" multiple></label><button class="btn sec" type="button" data-act="lbflight">Von Hand eintragen</button></div>
      <div class="folds es-folds">${fold('lbbefore', 'Flüge von früher', 'nur die Anzahl, damit dein Total stimmt', `<form id="lbSettings" class="lb-inline"><label class="fld"><span>Flüge</span><input type="number" inputmode="numeric" min="0" name="flightsBefore" placeholder="z.B. 120"></label><label class="fld"><span>Stunden</span><input type="number" inputmode="decimal" min="0" step="0.5" name="hoursBefore" placeholder="z.B. 80"></label><button class="btn sec" type="submit">Speichern</button></form><p class="fine" style="margin:8px 0 0">Schirm, Gurtzeug und Retter erfasst du unter <button class="linkbtn" type="button" data-act="lbgear">Ausrüstung</button>.</p>`)}</div>
      <p class="fine">Nach jedem Flug fragt AFC kurz, ob die Prognose gestimmt hat. Genau diese Rückmeldungen machen AFC besser.</p>
    </div>` : `
    ${feedbackHtml()}
    ${testCard()}
    ${gearAlertHtml()}
    <div class="panel">
      <div class="lb-head"><h3>Flugbuch</h3><span class="btn-row"><label class="btn sec lb-file" title="IGC-Dateien vom Vario oder Handy (auch mehrere, oder hierher ziehen)">IGC laden<input type="file" id="lbIgc" accept=".igc,.IGC,application/octet-stream,text/plain" multiple></label><button class="btn" type="button" data-act="lbflight">+ Flug</button></span></div>
      <div class="kv lb-kv">
        <div><b>${st.total}</b><span>Flüge total</span></div>
        <div><b>${L.fmtDur(st.totalMin)} h</b><span>Flugzeit total</span></div>
        <div><b>${st.yearFlights} · ${L.fmtDur(st.yearMin)}</b><span>${st.year}: Flüge · Std.</span></div>
        <div><b>${st.last ? Math.max(0, Math.round((Date.now() - Date.parse(st.last.date)) / 86400000)) + ' Tg.' : '–'}</b><span>seit dem letzten Flug</span></div>
      </div>
      ${years.length > 1 ? `<div class="seg" role="group" aria-label="Jahr">${['all', ...years].map(y => `<button type="button" data-act="lbyear" data-v="${y}" aria-pressed="${LB.year === y}">${y === 'all' ? 'Alle' : y}</button>`).join('')}</div>` : ''}
      <div class="lb-list">${rows || `<p class="fine" style="margin:8px 0 0">${d.settings.flightsBefore ? `Noch keine Flüge einzeln erfasst. Deine ${d.settings.flightsBefore} Flüge von vorher zählen im Total. Neue Flüge mit «+ Flug» oder «IGC laden».` : 'Noch keine Flüge. Tippe auf «+ Flug» oder lade IGC-Dateien.'}</p>`}</div>
      ${cut ? `<button type="button" class="btn sec lb-more" data-act="lball">Alle ${shown.length} Flüge zeigen</button>` : ''}
      ${st.longest?.durMin ? `<p class="fine">Längster Flug: ${L.fmtDur(st.longest.durMin)} h am ${ddmm(st.longest.date)}${st.longest.date.slice(0, 4)} (${esc(st.longest.siteName || '–')})${st.farthest ? ` · weitester: ${st.farthest.km} km` : ''}</p>` : ''}
    </div>
    ${lbStatsHtml(d.flights)}
    <div class="panel">
      <div class="lb-head"><h3>Ausrüstung</h3><button class="btn sec" type="button" data-act="lbgear">+ Ausrüstung</button></div>
      ${gear.length ? `<div class="lb-gear">${gear.map(g => {
        const s = L.gearStatus(g, d.flights), def = Object.values(d.settings.defaults || {}).includes(g.id);
        return `<button type="button" class="lb-card ${g.retired ? 'off' : s.level}" data-act="lbgear" data-id="${esc(g.id)}"><span class="lb-type">${L.GEAR_TYPES[g.type]}${def ? ' · Standard' : ''}${g.retired ? ' · ausgemustert' : ''}</span><b>${esc(L.gearName(g))}</b>${g.cert ? `<small>${esc(g.cert)}</small>` : ''}<small>${g.type === 'reserve' ? '' : `${s.hours} h · ${s.flights} Flüge`}</small>${s.items.map(x => `<small class="lb-${x.level}">${esc(x.text)}</small>`).join('')}</button>`;
      }).join('')}</div>` : '<p class="fine" style="margin:0">Erfasse Schirm, Gurtzeug und Retter. AFC zählt dann die Stunden und erinnert an Schirm-Check und Retter-Packen.</p>'}
    </div>
    <div class="panel panel-folds"><div class="folds">
      ${fold('lbbefore', 'Flüge vor dem Flugbuch', d.settings.flightsBefore || d.settings.hoursBefore ? `${d.settings.flightsBefore || 0} Flüge, ${d.settings.hoursBefore || 0} Stunden eingetragen` : 'noch nichts eingetragen', `
      <p class="fine" style="margin:0 0 8px">Damit Total und Pilotenprofil stimmen: was du vorher geflogen bist.</p>
      <form id="lbSettings" class="pilot-form">
        <label class="fld"><span>Flüge</span><input type="number" inputmode="numeric" min="0" name="flightsBefore" value="${d.settings.flightsBefore || ''}"></label>
        <label class="fld"><span>Stunden</span><input type="number" inputmode="decimal" min="0" step="0.5" name="hoursBefore" value="${d.settings.hoursBefore || ''}"></label>
        <div class="btn-row" style="justify-content:flex-start"><button class="btn sec" type="submit">Speichern</button></div>
      </form>
      <p class="fine">Das Flugbuch liegt in deinem Konto und füllt dein Pilotenprofil automatisch.</p>`)}
      ${fold('lbsave', 'Sichern und exportieren', d.backup?.cloudError ? 'Kopie in iCloud hat nicht geklappt' : d.backup?.at ? `letzte Sicherung ${dayKey(d.backup.at) === todayKey() ? 'heute' : 'am ' + ddmm(dayKey(d.backup.at))} ${timeOf(d.backup.at)} Uhr` : 'Tabelle, PDF, Sicherungsdatei', `
      ${lbBackupHtml(d.backup)}
      <div class="btn-row lb-exp">
        <button class="btn" type="button" data-act="lbbackup">Jetzt sichern</button>
        <button class="btn sec" type="button" data-act="lbcsv">Tabelle (Excel)</button>
        <button class="btn sec" type="button" data-act="lbprint">Drucken / PDF</button>
        <button class="btn sec" type="button" data-act="lbjson">Sicherungsdatei</button>
        <label class="btn sec lb-file">Sicherung laden<input type="file" id="lbRestore" accept=".json,application/json"></label>
      </div>
      <p class="fine">«Drucken / PDF» nimmt die Flüge der gewählten Jahres-Ansicht; im Druckfenster «Als PDF sichern» wählen. «Sicherung laden» ergänzt und aktualisiert Flüge, löscht aber nichts.</p>`, { lvl: d.backup?.cloudError ? 'warn' : '' })}
    </div></div>`;
}

/* ---- Flugbuch-Statistik: Flugstunden je Monat, Flugarten, meine Plätze */
function lbStatsHtml(flights) {
  const L = LG();
  if (!flights.length) return '';
  // Monate: gewähltes Jahr, sonst die letzten 12 Monate
  const months = [];
  if (LB.year === 'all') { const d = new Date(); d.setDate(1); for (let i = 11; i >= 0; i--) { const x = new Date(d.getFullYear(), d.getMonth() - i, 1); months.push(`${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}`); } }
  else for (let m = 1; m <= 12; m++) months.push(`${LB.year}-${String(m).padStart(2, '0')}`);
  const per = months.map(m => { const l = flights.filter(f => f.date.startsWith(m)); return { m, n: l.length, min: l.reduce((t, f) => t + (f.durMin || 0), 0) }; });
  const maxMin = Math.max(60, ...per.map(x => x.min)), top = per.reduce((a, b) => (b.min > a.min ? b : a), per[0]);
  const pool = LB.year === 'all' ? flights.filter(f => f.date >= months[0]) : flights.filter(f => f.date.startsWith(LB.year));
  const sumMin = pool.reduce((t, f) => t + (f.durMin || 0), 0);
  const bars = per.map(x => `<div class="st-col" title="${MONTHS[Number(x.m.slice(5)) - 1]} ${x.m.slice(0, 4)}: ${x.n} Flüge, ${L.fmtDur(x.min)} h" role="listitem" aria-label="${MONTHS[Number(x.m.slice(5)) - 1]}: ${x.n} Flüge, ${L.fmtDur(x.min)} Stunden">
      <span class="st-v">${x === top && x.min ? L.fmtDur(x.min) : ''}</span>
      <span class="st-bar" style="height:${x.min ? Math.max(4, Math.round(x.min / maxMin * 100)) : 0}%"></span>
      <span class="st-m">${MONTHS[Number(x.m.slice(5)) - 1].slice(0, 1)}</span></div>`).join('');
  const kinds = Object.entries(pool.reduce((m, f) => { const k = f.kind || 'andere'; m[k] = (m[k] || 0) + 1; return m; }, {})).sort((a, b) => b[1] - a[1]);
  const sites = Object.values(pool.reduce((m, f) => {
    const k = f.siteId || f.siteName || '–';
    (m[k] ||= { id: f.siteId, name: f.siteName || '–', n: 0, min: 0, rs: [] });
    m[k].n++; m[k].min += f.durMin || 0; if (f.rating) m[k].rs.push(f.rating);
    return m;
  }, {})).sort((a, b) => b.n - a.n || b.min - a.min).slice(0, 6);
  const maxN = Math.max(1, ...sites.map(x => x.n));
  return `<div class="panel"><div class="lb-head"><h3>Statistik ${LB.year === 'all' ? 'letzte 12 Monate' : LB.year}</h3>${recapYear() ? `<button type="button" class="btn sec brief-btn" data-act="recap" title="Dein Flugjahr als kurzer Film, auch als Video zum Teilen">${PLAY_SVG} Rückblick ${recapYear()}</button>` : ''}</div>
    <p class="fine" style="margin:0 0 6px">${pool.length} Flüge · ${L.fmtDur(sumMin)} h${pool.length ? ' · im Schnitt ' + L.fmtDur(Math.round(sumMin / pool.length)) + ' h pro Flug' : ''}. Flugstunden je Monat:</p>
    <div class="st-chart" role="list" aria-label="Flugstunden je Monat">${bars}</div>
    ${kinds.length ? `<div class="st-kinds">${kinds.map(([k, n]) => `<span class="st-chip">${esc(L.FLIGHT_KINDS[k] || 'Andere')} <b>${n}</b></span>`).join('')}</div>` : ''}
    ${sites.length ? `<h3 class="st-h">Meine Plätze</h3><div class="st-sites">${sites.map(x => `<${x.id && S.plan && siteById(x.id) ? `button type="button" data-act="site" data-id="${esc(x.id)}"` : 'div'} class="st-site"><span class="st-sn">${esc(x.name)}</span><span class="st-track"><i style="width:${Math.round(x.n / maxN * 100)}%"></i></span><span class="st-sv">${x.n}× · ${L.fmtDur(x.min)} h${x.rs.length ? ' · ' + (x.rs.reduce((a, b) => a + b, 0) / x.rs.length).toFixed(1) + '★' : ''}</span></${x.id && S.plan && siteById(x.id) ? 'button' : 'div'}>`).join('')}</div>` : ''}
  </div>`;
}

/* ---- Benachrichtigungen (Web Push über den eigenen Mac, gratis) */
const PU = { state: null, sub: null, reg: null, key: null, serverOff: false, busy: false };
const isStandalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const isIOS = () => /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
function pushPrefs() {
  const p = store.get('pushPrefs', {});
  return { good: p.good !== false, foehn: p.foehn !== false, gear: p.gear !== false, health: p.health !== false, review: p.review !== false, group: p.group !== false, replies: p.replies !== false, threshold: p.threshold || 75, favs: [...S.fav], level: S.level };
}
async function pushInit() {
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) { PU.state = isIOS() && !isStandalone() ? 'install' : 'unsupported'; return; }
  try {
    PU.reg = await Promise.race([navigator.serviceWorker.ready, new Promise((_, no) => setTimeout(() => no(new Error('kein Service Worker')), 8000))]);
    PU.sub = await PU.reg.pushManager.getSubscription();
    const k = await (await fetch('/api/push/key', { headers: { 'X-AFC-Client': clientId } })).json();
    PU.key = k.publicKey; PU.serverOff = !k.enabled;
  } catch { /* offline: später nochmals */ }
  PU.state = Notification.permission === 'denied' ? 'denied' : PU.sub ? 'on' : 'off';
}
const pushPost = (u, b) => fetch(u, { method: 'POST', headers: { 'X-AFC-Client': clientId, 'Content-Type': 'application/json' }, body: JSON.stringify(b) });
/** Einstellungen, Favoriten und Erfahrungsstufe an den Mac melden, wenn sie sich geändert haben. */
async function pushSync(force = false) {
  if (!PU.sub) return;
  const prefs = pushPrefs(), sig = JSON.stringify([PU.sub.endpoint, prefs]);
  if (!force && store.get('pushSig') === sig) return;
  try { const r = await pushPost('/api/push/subscribe', { subscription: PU.sub.toJSON(), prefs }); if (r.ok) store.set('pushSig', sig); } catch { /* nächstes Mal */ }
}
async function pushEnable() {
  if (!PU.reg || !PU.key) { toast(PU.serverOff ? 'Benachrichtigungen sind auf dem AFC-Server ausgeschaltet.' : 'Der AFC-Server ist gerade nicht erreichbar.'); return; }
  PU.busy = true;
  try {
    // direkt im Tipp, sonst lässt iOS die Abfrage nicht zu
    PU.sub = await PU.reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: Uint8Array.from(atob(PU.key.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0)) });
    await pushSync(true);
    PU.state = 'on';
    toast('Benachrichtigungen eingeschaltet. Tippe auf «Test senden».');
  } catch (err) {
    PU.state = Notification.permission === 'denied' ? 'denied' : 'off';
    toast(PU.state === 'denied' ? 'Benachrichtigungen wurden nicht erlaubt.' : 'Einschalten hat nicht geklappt: ' + errTxt(err));
  } finally { PU.busy = false; renderPush(); }
}
async function pushDisable() {
  const ep = PU.sub?.endpoint;
  try { await PU.sub?.unsubscribe(); } catch { /* egal */ }
  if (ep) await pushPost('/api/push/unsubscribe', { endpoint: ep }).catch(() => {});
  PU.sub = null; PU.state = 'off'; store.del('pushSig');
  toast('Benachrichtigungen ausgeschaltet'); renderPush();
}
async function pushTest() {
  try {
    await pushSync(true);
    const r = await pushPost('/api/push/test', { endpoint: PU.sub?.endpoint });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || 'Fehler ' + r.status);
    toast('Test gesendet. Er sollte in wenigen Sekunden ankommen.');
  } catch (err) { toast('Test fehlgeschlagen: ' + errTxt(err)); if (/abgelaufen/.test(errTxt(err))) { PU.sub = null; PU.state = 'off'; renderPush(); } }
}
const renderPush = () => { const el = $('#pushPanel'); if (el) el.innerHTML = pushHtml(); };
function pushHtml() {
  const what = 'Abends um 19 Uhr, wenn morgen ein guter Flugtag wird (an deinen Favoriten, sonst überall) und bei Föhn. Morgens um 7 Uhr bei Föhn und wenn Retter packen oder Schirm-Check fällig ist. Tagsüber sofort bei neuen Beiträgen in der Gruppe (nicht nachts zwischen 22 und 7 Uhr) und wenn bei AFC etwas nicht stimmt.';
  switch (PU.state) {
    case null: return '<p class="fine" style="margin:0">Wird geprüft …</p>';
    case 'install': return `<p class="fine" style="margin:0">${what}</p><p class="fine"><b>So geht es auf dem iPhone:</b> AFC in Safari öffnen, unten auf Teilen tippen, «Zum Home-Bildschirm» wählen und AFC dann von dort öffnen. Hier erscheint danach «Einschalten».</p>`;
    case 'unsupported': return `<p class="fine" style="margin:0">Dieser Browser kann keine Benachrichtigungen. Auf dem iPhone (ab iOS 16.4) geht es, wenn AFC vom Home-Bildschirm aus geöffnet ist.</p>`;
    case 'denied': return `<p class="fine" style="margin:0">Benachrichtigungen sind für AFC blockiert. Auf dem iPhone: Einstellungen › Mitteilungen › AFC › «Mitteilungen erlauben». Danach AFC neu öffnen.</p>`;
    case 'off': return `<p class="fine" style="margin:0 0 8px">${what}</p><div class="btn-row" style="justify-content:flex-start"><button class="btn" type="button" data-act="pushon" ${PU.busy ? 'disabled' : ''}>Einschalten</button></div>`;
    default: {
      const p = pushPrefs();
      return `<form id="pushForm" class="push-form">
        <label class="chk"><input type="checkbox" name="good" ${p.good ? 'checked' : ''}><span>Guter Flugtag morgen, ab <select name="threshold" aria-label="ab welchem AFC-Wert">${[65, 70, 75, 80, 85].map(v => `<option ${v === p.threshold ? 'selected' : ''}>${v}</option>`).join('')}</select></span></label>
        <label class="chk"><input type="checkbox" name="foehn" ${p.foehn ? 'checked' : ''}><span>Föhn- und Bisewarnung</span></label>
        <label class="chk"><input type="checkbox" name="gear" ${p.gear ? 'checked' : ''}><span>Retter packen und Schirm-Check fällig</span></label>
        <label class="chk"><input type="checkbox" name="review" ${p.review ? 'checked' : ''}><span>Abends: Rückblick auf deinen Flug von heute</span></label>
        <label class="chk"><input type="checkbox" name="group" ${p.group ? 'checked' : ''}><span>Gruppe: neue Beiträge (wer geht fliegen, Warnungen, Berichte)</span></label>
        <label class="chk"><input type="checkbox" name="replies" ${p.replies ? 'checked' : ''}><span>Gruppe: Antworten in Gesprächen, bei denen du dabei bist</span></label>
        <label class="chk"><input type="checkbox" name="health" ${p.health ? 'checked' : ''}><span>Störungen von AFC (Wetterdaten veraltet, Sicherung fehlgeschlagen)</span></label>
      </form>
      <p class="fine">${what}</p>
      <div class="btn-row" style="justify-content:flex-start"><button class="btn sec" type="button" data-act="pushtest">Test senden</button><button class="btn sec" type="button" data-act="pushoff">Ausschalten</button></div>`;
    }
  }
}
/** Aus einer Benachrichtigung öffnen: /?tab=… oder /?site=… */
function applyDeepLink(url) {
  let q;
  try { q = new URL(url, location.href).searchParams; } catch { return; }
  const tab = q.get('tab') === 'day' ? 'go' : q.get('tab'), site = q.get('site'), flight = q.get('flight'), brief = q.get('brief');
  if (/^\d{1,12}$/.test(brief || '')) { setTab('group'); schoolBrief(brief); }
  if (/^\d{1,9}$/.test(q.get('grp') || '')) grpGo(q.get('grp'));
  if (q.get('quick')) { const go = (n = 0) => (S.plan && LB.data ? quickRate() : n < 30 && setTimeout(() => go(n + 1), 400)); go(); }
  if (tab && $('#v-' + tab)) setTab(tab);
  if (flight) lbLoad().then(d => { if (d.flights.some(x => x.id === flight)) flightForm(flight); }).catch(() => {});
  if (site) {
    const open = () => { if (siteById(site)) { if (S.tab !== 'decide') setTab('decide'); openSite(site); } };
    S.plan ? open() : loadPlan().then(open);
  }
}

/* ---- Sicherung und Export */
const dayKey = v => new Date(v).toLocaleDateString('sv-SE', { timeZone: 'Europe/Zurich' });
function lbBackupHtml(b) {
  if (!b) return '';
  const parts = [];
  if (b.at) parts.push(`<b>Letzte Sicherung:</b> ${dayKey(b.at) === todayKey() ? 'heute' : 'am ' + ddmm(dayKey(b.at))} ${timeOf(b.at)} Uhr, ${b.flights} ${b.flights === 1 ? 'Flug' : 'Flüge'}.`);
  else parts.push('<b>Noch keine Sicherung.</b> Sie läuft täglich und kurz nach jeder Änderung.');
  if (b.cloudError) parts.push(`<span class="lb-warn">Die Kopie in ${esc(b.cloudDir || 'iCloud Drive')} hat nicht geklappt (${esc(b.cloudError)}).</span> Die Sicherung auf dem Mac (AFC/data/backups/flugbuch) läuft trotzdem.`);
  else if (b.cloudDir) parts.push(`Kopie in <b>${esc(b.cloudDir)}</b>${b.cloud ? '' : ' (ab der nächsten Sicherung)'}, also auch auf dem iPhone in der Dateien-App.`);
  else if (b.mac) parts.push('iCloud Drive ist auf diesem Mac nicht eingeschaltet, die Sicherung liegt nur auf dem Mac (AFC/data/backups/flugbuch).');
  else parts.push('Die Sicherung liegt auf dem Server und ist Teil der täglichen Datenbank-Sicherung. Mit «Sicherungsdatei» hast du zusätzlich eine eigene Kopie.');
  return `<p class="fine" style="margin:0 0 12px">${parts.join(' ')}</p>`;
}
/** Datei speichern: auf dem Handy über «Teilen» (In Dateien sichern), sonst als Download. */
async function saveFile(name, blob) {
  const file = new File([blob], name, { type: blob.type });
  if (matchMedia('(pointer: coarse)').matches && navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file], title: name }); return; }
    catch (e) { if (e.name === 'AbortError') return; }
  }
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
  document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
async function lbExport(kind) {
  try {
    const r = await lbFetch('/api/logbook/export.' + kind);
    if (!r.ok) throw new Error('Fehler ' + r.status);
    await saveFile(`AFC-Flugbuch-${todayKey()}.${kind}`, await r.blob());
  } catch (err) { toast('Export fehlgeschlagen: ' + errTxt(err)); }
}
async function lbRestore(file) {
  if (!file) return;
  let b;
  try { b = JSON.parse(await file.text()); } catch { toast('Die Datei ist keine AFC-Sicherung.'); return; }
  if (b?.type !== 'flugbuch' || !Array.isArray(b.flights)) { toast('Die Datei ist keine AFC-Flugbuch-Sicherung.'); return; }
  const stand = b.exportedAt ? ` vom ${new Date(b.exportedAt).toLocaleDateString('de-CH')}` : '';
  if (!(await ask({ title: 'Sicherung einspielen?', text: `Die Sicherung${stand} enthält ${b.flights.length} Flüge und ${b.gear?.length || 0} Ausrüstungsteile. Gleiche Flüge werden durch den Stand aus der Sicherung ersetzt, fehlende kommen dazu, nichts wird gelöscht. Vorher macht AFC eine Sicherheitskopie.`, ok: 'Einspielen' }))) return;
  try {
    const r = await lbFetch('/api/logbook/import', { method: 'POST', body: JSON.stringify(b) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || 'Fehler ' + r.status);
    await lbLoad(true);
    toast(`Eingespielt: ${j.added} neue und ${j.updated} aktualisierte Flüge, ${j.gear} Ausrüstungsteile`);
    renderBook(); setTimeout(lbSyncProfile, 2500);
  } catch (err) { toast('Einspielen fehlgeschlagen: ' + errTxt(err)); }
}
/** Druckansicht (auch für «Als PDF sichern»): Zusammenfassung, Flugliste, Ausrüstung. */
function lbPrint() {
  const L = LG(), d = LB.data;
  const flights = (LB.year === 'all' ? d.flights : d.flights.filter(f => f.date.startsWith(LB.year))).slice().sort((a, b) => (a.date + a.start).localeCompare(b.date + b.start));
  const st = L.logStats(d.flights, d.settings), gn = Object.fromEntries(d.gear.map(g => [g.id, L.gearName(g)]));
  const sum = flights.reduce((m, f) => m + (f.durMin || 0), 0);
  const rows = flights.map((f, i) => `<tr><td class="n">${i + 1}</td><td>${f.date.split('-').reverse().join('.')}</td><td>${f.start || ''}</td><td class="n">${f.durMin ? L.fmtDur(f.durMin) : ''}</td><td>${esc([f.siteName, f.landingName].filter(Boolean).join(' → '))}</td><td>${esc(L.FLIGHT_KINDS[f.kind] || '')}</td><td>${esc(gn[f.gliderId] || '')}</td><td class="n">${num(f.km) ? f.km : ''}</td><td class="n">${num(f.maxAlt) ? f.maxAlt : ''}</td><td>${esc(f.note || '')}</td></tr>`).join('');
  const gear = d.gear.filter(g => !g.retired).map(g => { const s = L.gearStatus(g, d.flights); return `<li><b>${esc(L.GEAR_TYPES[g.type])}:</b> ${esc(L.gearName(g))}${g.cert ? ' (' + esc(g.cert) + ')' : ''}${g.serial ? ', Nr. ' + esc(g.serial) : ''}${g.type === 'reserve' ? '' : `, ${s.hours} h, ${s.flights} Flüge`}${s.items.map(x => ' · ' + esc(x.text)).join('')}</li>`; }).join('');
  let el = $('#printArea');
  if (!el) { el = document.createElement('div'); el.id = 'printArea'; document.body.append(el); }
  el.innerHTML = `<h1>Flugbuch</h1>
    <p>${LB.year === 'all' ? 'Alle erfassten Flüge' : 'Jahr ' + esc(LB.year)}: ${flights.length} ${flights.length === 1 ? 'Flug' : 'Flüge'}, ${L.fmtDur(sum)} h. Total inklusive Flüge vor dem Flugbuch: ${st.total} Flüge, ${L.fmtDur(st.totalMin)} h.</p>
    <table><thead><tr><th>Nr.</th><th>Datum</th><th>Start</th><th>Dauer</th><th>Startplatz → Landeplatz</th><th>Art</th><th>Schirm</th><th>km</th><th>max. m</th><th>Notiz</th></tr></thead><tbody>${rows || '<tr><td colspan="10">Keine Flüge</td></tr>'}</tbody></table>
    ${gear ? `<h2>Ausrüstung</h2><ul>${gear}</ul>` : ''}
    <p class="foot">Erstellt mit AFC am ${new Date().toLocaleDateString('de-CH')}</p>`;
  setTimeout(() => window.print(), 50);
}

/* ---- IGC-Import (lib/igc.js): Spur lesen, Start- und Landeplatz zuordnen, als Flug speichern */
const toMin = hm => (hm ? Number(hm.slice(0, 2)) * 60 + Number(hm.slice(3, 5)) : NaN);
/**
 * Eine IGC-Datei zu einem Flugbuch-Eintrag, gleich für den Import und für AFC Go: Start- und Landeplatz in der Nähe,
 * Höhen, Art des Flugs, Ausrüstung, AFC-Wert und Prognose von damals. null = nicht lesbar, { dup } = schon im Flugbuch.
 */
async function flightFromIgc(text, file, d) {
  const I = window.AFCIgc, L = LG();
  const a = I && L ? I.analyzeIgc(text, file) : null;
  if (!a) return null;
  const dup = d.flights.find(f => f.track?.file === file && f.date === a.date || (f.date === a.date && Math.abs(toMin(f.start) - toMin(a.start)) <= 5));
  if (dup) return { dup };
  const starts = [...(S.plan?.sites || []), ...(S.plan?.unrated || [])], lands = S.plan?.landings || [];
  const def = d.settings.defaults || {};
  const site = I.nearestPlace(starts, a.takeoff, 800), land = I.nearestPlace(lands, a.landing, 1000);
  const item = {
    id: L.newId(), date: a.date, start: a.start, durMin: a.durMin, maxAlt: a.maxAlt, km: a.km,
    siteId: site?.id || null, siteName: site?.name || '', landingId: land?.id || null, landingName: land?.name || '',
    startAlt: num(site?.alt) ? Math.round(site.alt) : num(a.track?.line?.[0]?.[2]) ? a.track.line[0][2] : null,
    landAlt: num(land?.alt) ? Math.round(land.alt) : num(a.track?.line?.at(-1)?.[2]) ? a.track.line.at(-1)[2] : null,
    kind: a.km >= 15 ? 'xc' : a.track.thermals.length ? 'thermik' : a.durMin <= 20 ? 'abgleiter' : '',
    gliderId: def.glider || null, harnessId: def.harness || null, reserveId: def.reserve || null,
    track: { ...a.track, takeoff: a.takeoff, landing: a.landing }
  };
  item.afcScore = afcScoreAt(item.siteId, a.date, a.start);
  item.afcFc = await afcFcAt(item.siteId, a.date, a.start);
  return { item };
}
async function importIgc(files) {
  if (!window.AFCIgc || !LG() || !files?.length) return;
  const d = await lbLoad().catch(err => { toast(errTxt(err)); return null; });
  if (!d) return;
  let added = 0, dup = 0, bad = 0, lastId = null;
  for (const file of files) {
    let r = null, text = null;
    try { if (file.size < 20e6) { text = await file.text(); r = await flightFromIgc(text, file.name, d); } } catch {}
    if (!r) { bad++; continue; }
    // schon im Flugbuch, aber noch ohne Original: nachreichen (daraus kommt das Tempo im Flugfilm)
    if (r.dup) { dup++; if (!r.dup.igc && r.dup.track?.file === file.name) await igcKeep(r.dup.id, text, file.name); continue; }
    try { lastId = (await lbSave('flight', r.item, true)).id; added++; } catch { bad++; continue; }
    await igcKeep(lastId, text, file.name);   // Original dazu (Download im Flugbuch); klappt es nicht, bleibt der Flug trotzdem
  }
  if (S.tab === 'book') renderBook();
  toast([added && `${added} ${added === 1 ? 'Flug' : 'Flüge'} importiert`, dup && `${dup} schon im Flugbuch`, bad && `${bad} nicht lesbar`].filter(Boolean).join(', ') || 'Nichts importiert');
  setTimeout(lbSyncProfile, 2500);   // nach der Import-Meldung, damit eine geänderte Erfahrungsstufe lesbar bleibt
  if (added === 1 && files.length === 1) {
    // erst der Flugfilm (wenn gewünscht und möglich), danach gleich ergänzen: Bewertung, Notiz
    const f = d.flights.find(x => x.id === lastId) || LB.data?.flights.find(x => x.id === lastId);
    if (ffAutoOn() && ffCan() && ffHasTrack(f)) ffOpen(lastId, { auto: true, then: () => flightForm(lastId) });
    else flightForm(lastId);
  }
}

/** Spur als kleine Karte und Höhenprofil, darunter die Thermiken. */
function trackHtml(t, id) {
  const line = t.line || [];
  let svg = '', prof = '';
  if (line.length > 1) {
    const la = line.map(p => p[0]), lo = line.map(p => p[1]), k = Math.cos(la[0] * Math.PI / 180);
    const s0 = Math.min(...la), s1 = Math.max(...la), w0 = Math.min(...lo), w1 = Math.max(...lo);
    const sc = Math.min(280 / Math.max(1e-6, (w1 - w0) * k), 150 / Math.max(1e-6, s1 - s0));
    const X = q => (10 + ((q - w0) * k * sc) + (280 - (w1 - w0) * k * sc) / 2).toFixed(1), Y = q => (10 + (s1 - q) * sc + (150 - (s1 - s0) * sc) / 2).toFixed(1);
    svg = `<svg class="lb-map" viewBox="0 0 300 170" role="img" aria-label="Flugspur"><polyline points="${line.map(p => X(p[1]) + ',' + Y(p[0])).join(' ')}"/>${(t.thermals || []).map(h => `<circle class="th" cx="${X(h.lon)}" cy="${Y(h.lat)}" r="${Math.min(9, 3 + h.gain / 150).toFixed(1)}"><title>${h.at} Uhr: ${h.base}–${h.alt} m, ${h.rate} m/s</title></circle>`).join('')}<circle class="st" cx="${X(line[0][1])}" cy="${Y(line[0][0])}" r="4"/><circle class="ld" cx="${X(line.at(-1)[1])}" cy="${Y(line.at(-1)[0])}" r="4"/></svg>`;
    const al = line.map(p => p[2]), a0 = Math.min(...al), a1 = Math.max(a0 + 1, ...al);
    prof = `<svg class="lb-prof" viewBox="0 0 300 50" preserveAspectRatio="none" role="img" aria-label="Höhenprofil ${Math.round(a0)} bis ${Math.round(a1)} m"><polyline points="${al.map((v, i) => (i / (al.length - 1) * 300).toFixed(1) + ',' + (46 - (v - a0) / (a1 - a0) * 42).toFixed(1)).join(' ')}"/></svg>`;
  }
  const th = (t.thermals || []).slice().sort((a, b) => b.gain - a.gain).slice(0, 4);
  return `<div class="lb-wide lb-track"><span class="lb-type">Spur${t.file ? ' · ' + esc(t.file) : ''}</span>${svg}${prof}
    ${id && line.length > 2 ? `<div class="btn-row">${ffCan() ? `<button class="btn replay-btn" type="button" data-act="ffopen" data-id="${esc(id)}">${PLAY_SVG} Flugfilm</button>` : ''}<button class="btn ${ffCan() ? 'sec ' : ''}replay-btn" type="button" data-act="replay" data-id="${esc(id)}">${PLAY_SVG} Flug in 3D ansehen</button>${LB.data?.flights.find(x => x.id === id)?.igc ? `<button class="btn sec" type="button" data-act="igcdl" data-id="${esc(id)}">IGC-Datei</button>` : ''}</div>` : ''}
    <p class="fine" style="margin:4px 0 0">${(t.thermals || []).length} Thermiken · bestes Steigen ${t.climbMax ?? '–'} m/s${num(t.maxDistKm) ? ` · bis ${t.maxDistKm} km vom Start` : ''}</p>
    ${th.length ? `<p class="fine" style="margin:2px 0 0">${th.map(h => `${h.at}: ${h.base} → ${h.alt} m (${h.rate} m/s)`).join(' · ')}</p>` : ''}
    ${id && (t.thermals || []).length ? `<div class="fcvs" id="fcVs" aria-live="polite"></div>` : ''}</div>`;
}
/* ---- Prognose gegen den eigenen Flug: die Bärte aus der IGC-Spur neben der Thermikprognose (MeteoSchweiz ICON-CH1), die AFC
   für diesen Startplatz und Tag gespeichert hat, und der Analyse danach (KENDA-CH1). Ändert die Bewertung nicht. */
async function fcVsFill(f) {
  const el = $('#fcVs');
  if (!el || !f?.track?.thermals?.length || !f.date || !f.start) return;
  const p0 = f.track.takeoff || (f.track.line?.[0] && { lat: f.track.line[0][0], lon: f.track.line[0][1] });
  const site = (f.siteId && siteById(f.siteId)) || (p0 && S.plan?.sites.filter(o => num(o.lat)).map(o => [o, haversineKm(p0.lat, p0.lon, o.lat, o.lon)]).filter(x => x[1] < 3).sort((a, b) => a[1] - b[1])[0]?.[0]);
  const head = '<span class="lb-type">Prognose gegen deinen Flug</span>';
  if (!site) { el.innerHTML = `${head}<p class="fine">Für den Vergleich braucht es einen Startplatz aus AFC.</p>`; return; }
  el.innerHTML = `${head}<p class="fine">Prognose wird geladen …</p>`;
  let j;
  try { const r = await fetch(`/api/flugvergleich?site=${encodeURIComponent(site.id)}&date=${f.date}`); j = await r.json(); if (!r.ok) throw new Error(j.error || 'nicht verfügbar'); }
  catch (e) { el.innerHTML = `${head}<p class="fine">Prognose nicht geladen (${esc(errTxt(e))}).</p>`; return; }
  if (!el.isConnected) return;
  const v = LG().flightVsForecast(f, j.fc, j.ana);
  if (!j.fc.length || !v || v.fcTop == null) { el.innerHTML = `${head}<p class="fine">Für ${esc(site.name)} am ${ddmm(f.date)} ist keine Thermikprognose von MeteoSchweiz gespeichert. AFC speichert sie seit dem 27.11.2026, für jeden Startplatz und jede Stunde.</p>`; return; }
  const r50 = x => Math.round(x / 50) * 50, b = v.best;
  const say = v.verdict === 'gut' ? `Die Prognose traf: dein höchster Bart ging um ${b.at} Uhr bis ${r50(b.alt)} m, vorhergesagt waren ${r50(v.fcTop)} m.`
    : v.verdict === 'höher' ? `Du bist ${r50(v.diff)} m höher gestiegen als vorhergesagt: um ${b.at} Uhr bis ${r50(b.alt)} m statt ${r50(v.fcTop)} m.`
    : `Du bist ${r50(-v.diff)} m weniger hoch gekommen als vorhergesagt (${r50(b.alt)} statt ${r50(v.fcTop)} m um ${b.at} Uhr). Oft verlässt man den Bart früher, die Prognose zeigt, was möglich gewesen wäre.`;
  const cl = v.climb ? ` Steigen im Mittel ${String(v.rate).replace('.', ',')} m/s, vorhergesagt bis ${String(v.w).replace('.', ',')} m/s: ${v.climb === 'wie erwartet' ? 'wie erwartet' : v.climb + ' als erwartet'}.` : '';
  const an = v.anaTop != null ? ` Die Analyse mit allen Messungen danach zeigt ${r50(v.anaTop)} m.` : '';
  el.innerHTML = `${head}${fcVsSvg(f, j, v)}<p class="fine fcvs-say"><b class="fcvs-${v.verdict}">${v.verdict === 'gut' ? 'Traf' : v.verdict === 'höher' ? 'Höher' : 'Tiefer'}</b> ${say}${cl}${an}</p><p class="fine fcvs-src">${esc(j.source)} für ${esc(site.name)}, gerechnet vor dem Flug${j.ana.length ? `; Analyse ${esc(j.anaSource)}` : ''}. Ändert die Bewertung nicht.</p>`;
}
/** Höhe über der Tageszeit: Spur (grau, Zeit geschätzt), Bärte (Balken), Prognose der nutzbaren Obergrenze (orange), Analyse (türkis). */
function fcVsSvg(f, j, v) {
  const W = 320, H = 170, L = 40, R = 10, T = 10, B = 20, th = f.track.thermals.filter(t => num(t.alt) && /^\d\d:\d\d$/.test(t.at || ''));
  const hm = t => Number(t.slice(0, 2)) + Number(t.slice(3, 5)) / 60, s0 = hm(f.start), s1 = s0 + (f.durMin || 0) / 60;
  const useTop = r => (num(r.top) ? (num(r.base) && r.base < r.top ? r.base : r.top) : null);
  const x0 = Math.floor(Math.min(s0, ...th.map(t => hm(t.at))) - 0.5), x1 = Math.ceil(Math.max(s1, ...th.map(t => hm(t.at))) + 0.5);
  const fc = j.fc.filter(r => r.hour >= x0 - 1 && r.hour <= x1 + 1 && num(useTop(r))), an = j.ana.filter(r => r.hour >= x0 - 1 && r.hour <= x1 + 1 && num(useTop(r)) && r.wstar > 0.2);
  const line = f.track.line || [], alts = [...line.map(p => p[2]), ...th.map(t => t.base), ...th.map(t => t.alt), ...fc.map(useTop), ...an.map(useTop)].filter(num);
  const z0 = Math.floor((Math.min(...alts) - 100) / 250) * 250, z1 = Math.ceil((Math.max(...alts) + 150) / 250) * 250;
  const X = x => L + (W - L - R) * (x - x0) / (x1 - x0), Y = z => T + (H - T - B) * (1 - (z - z0) / (z1 - z0));
  const grid = [], step = z1 - z0 > 1500 ? 500 : 250;
  for (let z = Math.ceil(z0 / step) * step; z <= z1; z += step) grid.push(`<line x1="${L}" x2="${W - R}" y1="${Y(z).toFixed(1)}" y2="${Y(z).toFixed(1)}" class="ich-g"/><text x="${L - 5}" y="${(Y(z) + 4).toFixed(1)}" class="ich-ax" text-anchor="end">${z}</text>`);
  for (let h = x0; h <= x1; h++) grid.push(`<text x="${X(h).toFixed(1)}" y="${H - 5}" class="ich-ax" text-anchor="middle">${h}</text>`);
  const pl = rows => rows.map(r => `${X(r.hour).toFixed(1)},${Y(Math.min(z1, useTop(r))).toFixed(1)}`).join(' ');
  const trace = line.length > 1 ? line.map((p, i) => `${X(s0 + (s1 - s0) * i / (line.length - 1)).toFixed(1)},${Y(p[2]).toFixed(1)}`).join(' ') : '';
  const bars = th.map(t => { const x = X(hm(t.at)).toFixed(1), k = Math.min(1, Math.max(0, (t.rate || 0) / 3)); return `<line x1="${x}" x2="${x}" y1="${Y(t.base ?? t.alt).toFixed(1)}" y2="${Y(t.alt).toFixed(1)}" class="fcvs-bar" style="stroke-opacity:${(0.45 + 0.55 * k).toFixed(2)}"><title>${t.at} Uhr: ${t.base}–${t.alt} m, ${t.rate} m/s</title></line>`; }).join('');
  const bx = X(hm(v.best.at)), by = Y(v.best.alt), fy = Y(v.fcTop);
  return `<svg class="fcvs-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="Höhe deines Flugs über der Zeit, mit der Prognose der Thermikobergrenze">
    <defs><clipPath id="fcvsClip"><rect x="${L}" y="0" width="${W - L - R}" height="${H}"/></clipPath></defs>
    ${grid.join('')}
    <g clip-path="url(#fcvsClip)">${fc.length > 1 ? `<polyline points="${pl(fc)}" class="fcvs-fc"/>` : ''}
    ${an.length > 1 ? `<polyline points="${pl(an)}" class="fcvs-ana"/>` : ''}</g>
    ${trace ? `<polyline points="${trace}" class="fcvs-trace"/>` : ''}
    ${bars}
    <line x1="${bx.toFixed(1)}" x2="${bx.toFixed(1)}" y1="${by.toFixed(1)}" y2="${fy.toFixed(1)}" class="fcvs-gap"/>
    <circle cx="${bx.toFixed(1)}" cy="${by.toFixed(1)}" r="3.6" class="fcvs-best"/><circle cx="${bx.toFixed(1)}" cy="${fy.toFixed(1)}" r="3.2" class="fcvs-fcpt"/>
    <g class="fcvs-key"><line x1="${L + 6}" x2="${L + 20}" y1="${T + 6}" y2="${T + 6}" class="fcvs-fc"/><text x="${L + 24}" y="${T + 10}" class="ich-lb">Prognose</text>${an.length > 1 ? `<line x1="${L + 82}" x2="${L + 96}" y1="${T + 6}" y2="${T + 6}" class="fcvs-ana"/><text x="${L + 100}" y="${T + 10}" class="ich-lb">so war es</text>` : ''}<line x1="${L + (an.length > 1 ? 162 : 82)}" x2="${L + (an.length > 1 ? 162 : 82)}" y1="${T + 1}" y2="${T + 11}" class="fcvs-bar"/><text x="${L + (an.length > 1 ? 168 : 88)}" y="${T + 10}" class="ich-lb">deine Bärte</text></g>
  </svg>`;
}

/**
 * Flug erfassen oder bearbeiten. Mit copyId: neuer Flug, vorausgefüllt mit einem bestehenden (gleicher Platz,
 * Landeplatz, Art, Ausrüstung, Dauer, Strecke, Notiz). Spur, Bewertungen und AFC-Score gehören zum Original
 * und werden nicht mitkopiert, die Startzeit bleibt leer, damit man sie für den neuen Flug einträgt.
 */
function flightForm(id, copyId) {
  const L = LG(), d = LB.data, f = d.flights.find(x => x.id === id) || null;
  const src = !f && copyId ? d.flights.find(x => x.id === copyId) : null;
  const def = d.settings.defaults || {};
  const v = (f && { ...f }) || (src ? { ...src, id: undefined, start: '', rating: null, afcVerdict: '', afcScore: null, afcFc: null, track: null, pilot: null } : null) || { date: todayKey(), start: '', durMin: 0, gliderId: def.glider, harnessId: def.harness, reserveId: def.reserve, rating: null };
  const opts = (type, sel) => `<option value="">–</option>` + d.gear.filter(g => g.type === type && (!g.retired || g.id === sel)).map(g => `<option value="${esc(g.id)}" ${g.id === sel ? 'selected' : ''}>${esc(L.gearName(g))}</option>`).join('');
  // Start- und Landeplätze mit Höhe: die Höhe wird beim Eintragen automatisch übernommen
  // dazu die Plätze der ganzen Schweiz (app-plaetze.js), damit auch dort das Urteil zum Startplatz zählt
  const shv = l => (l || []).map(x => ({ id: x.id, name: x.n, alt: x.alt }));
  const startPl = [...(S.plan?.sites || []), ...(S.plan?.unrated || []), ...shv(PL.data?.starts)], landPl = [...(S.plan?.landings || []), ...shv(PL.data?.landungen)];
  const byName = list => { const m = new Map(); for (const s of list) if (!m.has(s.name)) m.set(s.name, s); return m; };
  const siteMap = byName(startPl), landMap = byName(landPl);
  const sites = [...siteMap.keys()].sort((a, b) => a.localeCompare(b, 'de'));
  const lands = [...landMap.keys()].sort((a, b) => a.localeCompare(b, 'de'));
  const altOf = (map, list, id, name) => { const p = (id && list.find(s => s.id === id)) || map.get(name); return num(p?.alt) ? Math.round(p.alt) : null; };
  if (!num(v.startAlt)) v.startAlt = altOf(siteMap, startPl, v.siteId, v.siteName) ?? v.startAlt;
  if (!num(v.landAlt)) v.landAlt = altOf(landMap, landPl, v.landingId, v.landingName) ?? v.landAlt;
  dlg('#msgDlg', `<form class="dlg-in lb-form" id="lbFlightForm"><div class="dlg-h"><h2 id="msgDlgT">${f ? 'Flug bearbeiten' : src ? 'Flug kopieren' : 'Flug erfassen'}</h2><button class="x-btn" type="button" data-act="closemsg" aria-label="Schliessen">×</button></div>
    ${src ? `<p class="fine" style="margin:0 0 8px">Kopie vom Flug am ${ddmm(src.date)}${src.siteName ? ' ab ' + esc(src.siteName) : ''}. Datum und Startzeit anpassen, dann speichern.</p>` : ''}
    <div class="lb-grid">
      <label class="fld"><span>Datum</span><input type="date" name="date" required value="${esc(v.date)}" max="${todayKey()}"></label>
      <label class="fld"><span>Startzeit</span><input type="time" name="start" value="${esc(v.start)}"></label>
      <label class="fld"><span>Dauer (Std. : Min.)</span><span class="lb-dur-in"><input type="number" inputmode="numeric" min="0" max="23" name="durH" value="${v.durMin ? Math.floor(v.durMin / 60) : ''}" aria-label="Stunden"> : <input type="number" inputmode="numeric" min="0" max="59" name="durM" value="${v.durMin ? v.durMin % 60 : ''}" aria-label="Minuten"></span></label>
      <label class="fld"><span>Art</span><select name="kind"><option value="">–</option>${Object.entries(L.FLIGHT_KINDS).map(([k, t]) => `<option value="${k}" ${v.kind === k ? 'selected' : ''}>${t}</option>`).join('')}</select></label>
      <label class="fld lb-wide"><span>Startplatz</span><input name="siteName" list="lbSites" autocomplete="off" value="${esc(v.siteName || '')}"></label>
      <label class="fld lb-wide"><span>Landeplatz</span><input name="landingName" list="lbLands" autocomplete="off" value="${esc(v.landingName || '')}"></label>
      <label class="fld"><span>Höhe Start m</span><input type="number" inputmode="numeric" min="0" max="9000" name="startAlt" value="${num(v.startAlt) ? v.startAlt : ''}"></label>
      <label class="fld"><span>Höhe Landung m</span><input type="number" inputmode="numeric" min="0" max="9000" name="landAlt" value="${num(v.landAlt) ? v.landAlt : ''}"></label>
      <p class="fine lb-wide lb-hdiff" id="lbHdiff" style="margin:0" aria-live="polite"></p>
      <label class="fld"><span>Strecke km</span><input type="number" inputmode="decimal" min="0" step="0.1" name="km" value="${num(v.km) ? v.km : ''}"></label>
      <label class="fld"><span>Max. Höhe m</span><input type="number" inputmode="numeric" min="0" name="maxAlt" value="${num(v.maxAlt) ? v.maxAlt : ''}"></label>
      <label class="fld"><span>Schirm</span><select name="gliderId">${opts('glider', v.gliderId)}</select></label>
      <label class="fld"><span>Gurtzeug</span><select name="harnessId">${opts('harness', v.harnessId)}</select></label>
      <label class="fld"><span>Retter</span><select name="reserveId">${opts('reserve', v.reserveId)}</select></label>
      ${f ? reviewHtml(f) : ''}
      <div class="fld lb-wide"><span id="lbVerdL">AFC-Bewertung${num(v.afcScore) ? ` (AFC sagte ${v.afcScore})` : ''}</span><div class="stars lb-verd" role="radiogroup" aria-labelledby="lbVerdL">${Object.entries(L.VERDICTS).map(([k, n]) => `<label><input type="radio" name="afcVerdict" value="${k}" ${v.afcVerdict === k ? 'checked' : ''}><span>${n}</span></label>`).join('')}</div></div>
      <div class="fld lb-wide"><span id="lbRateL">Bewertung</span><div class="stars" role="radiogroup" aria-labelledby="lbRateL">${[1, 2, 3, 4, 5].map(n => `<label><input type="radio" name="rating" value="${n}" ${v.rating === n ? 'checked' : ''}><span>${n}</span></label>`).join('')}</div></div>
      ${v.track ? trackHtml(v.track, f?.id) : ''}
      <label class="fld lb-wide"><span>Notiz (Bedingungen, Lernpunkte)</span><textarea name="note" maxlength="500" rows="3">${esc(v.note || '')}</textarea></label>
    </div>
    <datalist id="lbSites">${sites.map(n => `<option value="${esc(n)}"${num(siteMap.get(n).alt) ? ` label="${Math.round(siteMap.get(n).alt)} m"` : ''}>`).join('')}</datalist><datalist id="lbLands">${lands.map(n => `<option value="${esc(n)}"${num(landMap.get(n).alt) ? ` label="${Math.round(landMap.get(n).alt)} m"` : ''}>`).join('')}</datalist>
    <div id="lbErr" class="fine" role="alert"></div>
    <div class="btn-row">${f ? '<button class="btn danger sec" type="button" data-act="lbdelflight">Löschen</button><button class="btn sec" type="button" data-act="lbcopyflight" title="Neuen Flug mit denselben Angaben erfassen">Kopieren</button>' : ''}<button class="btn sec" type="button" data-act="closemsg">Abbrechen</button><button class="btn" type="submit">Speichern</button></div></form>`);
  const form = $('#lbFlightForm');
  form.dataset.id = f?.id || '';
  if (f?.track) fcVsFill(f);
  // Höhe automatisch: bekannter Start- oder Landeplatz gewählt → Höhe übernehmen; Differenz laufend anzeigen
  const hdiff = () => {
    const a = Number(form.startAlt.value), b = Number(form.landAlt.value);
    $('#lbHdiff').textContent = form.startAlt.value !== '' && form.landAlt.value !== '' ? (a >= b ? `Höhendifferenz ${Math.round(a - b)} m (Start ${Math.round(a)} m, Landung ${Math.round(b)} m)` : `Landung ${Math.round(b - a)} m höher als der Start`) : '';
  };
  form.siteName.addEventListener('input', () => { const p = siteMap.get(form.siteName.value); if (num(p?.alt)) { form.startAlt.value = Math.round(p.alt); hdiff(); } });
  form.landingName.addEventListener('input', () => { const p = landMap.get(form.landingName.value); if (num(p?.alt)) { form.landAlt.value = Math.round(p.alt); hdiff(); } });
  form.startAlt.addEventListener('input', hdiff); form.landAlt.addEventListener('input', hdiff); hdiff();
  form.addEventListener('submit', async e => {
    e.preventDefault();
    const x = Object.fromEntries(new FormData(form));
    const site = siteMap.get(x.siteName), land = landMap.get(x.landingName);
    const item = { ...(f || {}), id: f?.id || L.newId(), date: x.date, start: x.start, durMin: (Number(x.durH) || 0) * 60 + (Number(x.durM) || 0), kind: x.kind, siteName: x.siteName, siteId: site?.id || null, landingName: x.landingName, landingId: land?.id || null, km: x.km, maxAlt: x.maxAlt, startAlt: x.startAlt === '' ? null : Number(x.startAlt), landAlt: x.landAlt === '' ? null : Number(x.landAlt), gliderId: x.gliderId || null, harnessId: x.harnessId || null, reserveId: x.reserveId || null, rating: x.rating ? Number(x.rating) : null, afcVerdict: x.afcVerdict || '', note: x.note };
    // AFC-Score des Startplatzes zur Startzeit festhalten (zum späteren Abgleich), solange der Plan diesen Tag noch kennt
    if (!num(item.afcScore) || (f && (f.siteId !== item.siteId || f.date !== item.date || f.start !== item.start))) item.afcScore = afcScoreAt(item.siteId, item.date, item.start) ?? (f && f.siteId === item.siteId && f.date === item.date ? f.afcScore : null);
    if (!item.afcFc || (f && (f.siteId !== item.siteId || f.date !== item.date || f.start !== item.start))) item.afcFc = (await afcFcAt(item.siteId, item.date, item.start)) ?? (f && f.siteId === item.siteId && f.date === item.date ? f.afcFc : null);
    try { await lbSave('flight', item); closeDlg($('#msgDlg')); toast('Flug gespeichert'); renderBook(); }
    catch (err) { $('#lbErr').textContent = 'Nicht gespeichert: ' + errTxt(err); }
  });
}

function gearForm(id) {
  const L = LG(), d = LB.data, g = d.gear.find(x => x.id === id) || null;
  const v = g || { type: 'glider', checkMonths: 24, checkHours: 100, packMonths: 6 };
  const isDef = g && Object.values(d.settings.defaults || {}).includes(g.id);
  const t = (n, l, val, type = 'text', extra = '') => `<label class="fld" data-for="${extra}"><span>${l}</span><input type="${type}" name="${n}" value="${esc(val ?? '')}" ${type === 'number' ? 'inputmode="decimal" min="0"' : ''}></label>`;
  dlg('#msgDlg', `<form class="dlg-in lb-form" id="lbGearForm"><div class="dlg-h"><h2 id="msgDlgT">${g ? 'Ausrüstung bearbeiten' : 'Ausrüstung erfassen'}</h2><button class="x-btn" type="button" data-act="closemsg" aria-label="Schliessen">×</button></div>
    <div class="lb-grid">
      <label class="fld lb-wide"><span>Art</span><select name="type">${Object.entries(L.GEAR_TYPES).map(([k, n]) => `<option value="${k}" ${v.type === k ? 'selected' : ''}>${n}</option>`).join('')}</select></label>
      ${t('brand', 'Marke', v.brand)}${t('model', 'Modell', v.model)}${t('size', 'Grösse', v.size)}
      ${t('cert', 'Klasse / Zulassung', v.cert, 'text', 'glider harness reserve')}
      ${t('serial', 'Seriennummer', v.serial)}${t('bought', 'Gekauft', v.bought, 'date')}
      ${t('hoursBefore', 'Stunden vor dem Flugbuch', v.hoursBefore || '', 'number', 'glider harness')}
      ${t('checkLast', 'Letzter Check', v.checkLast, 'date', 'glider harness')}
      ${t('checkMonths', 'Check alle … Monate', v.checkMonths ?? '', 'number', 'glider harness')}
      ${t('checkHours', 'oder alle … Stunden', v.checkHours ?? '', 'number', 'glider')}
      ${t('packedLast', 'Zuletzt gepackt', v.packedLast, 'date', 'reserve')}
      ${t('packMonths', 'Packen alle … Monate', v.packMonths ?? '', 'number', 'reserve')}
      <label class="chk lb-wide"><input type="checkbox" name="isDefault" ${isDef || (!g && !d.gear.some(x => x.type === v.type && !x.retired)) ? 'checked' : ''}><span>Standard für neue Flüge</span></label>
      <label class="chk lb-wide"><input type="checkbox" name="retired" ${v.retired ? 'checked' : ''}><span>Ausgemustert (verkauft, ersetzt)</span></label>
      <label class="fld lb-wide"><span>Notiz</span><textarea name="note" maxlength="300" rows="2">${esc(v.note || '')}</textarea></label>
    </div>
    <p class="fine">Fristen laut Hersteller eintragen. Üblich sind beim Schirm ein Check alle 1 bis 3 Jahre oder nach 100 bis 150 Stunden, beim Retter Packen alle 6 bis 12 Monate.</p>
    <div id="lbErr" class="fine" role="alert"></div>
    <div class="btn-row">${g ? '<button class="btn danger sec" type="button" data-act="lbdelgear">Löschen</button>' : ''}<button class="btn sec" type="button" data-act="closemsg">Abbrechen</button><button class="btn" type="submit">Speichern</button></div></form>`);
  const form = $('#lbGearForm');
  form.dataset.id = g?.id || '';
  // Nur die Felder zeigen, die zur Art passen
  const show = () => { const ty = form.type.value; form.querySelectorAll('[data-for]').forEach(l => { l.hidden = !!l.dataset.for && !l.dataset.for.split(' ').includes(ty); }); };
  form.type.addEventListener('change', show); show();
  form.addEventListener('submit', async e => {
    e.preventDefault();
    const x = Object.fromEntries(new FormData(form));
    const item = { ...(g || {}), ...x, id: g?.id || L.newId(), retired: x.retired === 'on' };
    try {
      const saved = await lbSave('gear', item);
      const defs = { ...(d.settings.defaults || {}) }, slot = saved.type;
      if (slot !== 'other') {
        if (x.isDefault === 'on' && !saved.retired) defs[slot] = saved.id; else if (defs[slot] === saved.id) defs[slot] = null;
        await lbSave('settings', { ...d.settings, defaults: defs });
      }
      closeDlg($('#msgDlg')); toast('Gespeichert'); renderBook();
    } catch (err) { $('#lbErr').textContent = 'Nicht gespeichert: ' + errTxt(err); }
  });
}

/* ---- Pilotenprofil: Erfahrung und Übung bestimmen die Grenzen (lib/pilot.js) */
const P = () => window.AFCPilot;
function pilotPanel() {
  const pr = store.get('pilot', {}), pl = P()?.pilotLevel(pr);
  const n = (name, label, v, extra = '') => `<label class="fld"><span>${label}</span><input type="number" inputmode="numeric" min="0" max="20000" name="${name}" value="${num(v) ? v : ''}" ${extra}></label>`;
  return `<div class="panel"><h3>Ich als Pilot</h3>
    <form id="pilotForm" class="pilot-form">
      ${LB.data?.flights.length ? '<p class="fine lb-wide" style="margin:0;grid-column:1/-1">Flüge, Stunden und letzter Flug kommen aus deinem <a href="#" data-act="tab" data-tab="book">Flugbuch</a>.</p>' : ''}
      ${n('flights', 'Flüge total', pr.flights)}
      ${n('hours12', 'Flugstunden letzte 12 Monate', pr.hours12)}
      <label class="fld"><span>Schirm</span><select name="glider">${Object.entries(P()?.GLIDERS || {}).map(([k, t]) => `<option value="${k}" ${(pr.glider || 'B') === k ? 'selected' : ''}>${t}</option>`).join('')}</select></label>
      <label class="fld"><span>Letzter Flug</span><input type="date" name="lastFlight" value="${esc(pr.lastFlight || '')}" max="${todayKey()}"></label>
      <label class="chk"><input type="checkbox" name="student" ${pr.student ? 'checked' : ''}><span>Ich bin in Ausbildung (noch kein Brevet)</span></label>
      <div class="btn-row" style="justify-content:flex-start"><button class="btn" type="submit">Speichern</button></div>
    </form>
    ${pl ? `<p>AFC rechnet für dich mit <b>${LEVEL_INFO[pl.level][0]}</b>${S.level !== pl.level ? ` (du hast gerade «${LEVEL_INFO[S.level][0]}» gewählt)` : ''}:</p><ul class="why-list">${pl.why.map(x => `<li>${esc(x)}</li>`).join('')}</ul><p class="fine">${esc(LEVEL_INFO[pl.level][1])} Bei jedem Startplatz zeigt «Kurz erklärt» unter «Du», was für dich persönlich zu beachten ist.</p>`
      : `<p class="fine">Trag deine Erfahrung ein, dann passt AFC Wind- und Böengrenzen an dich an. Bis dahin gilt «${LEVEL_INFO[S.level][0]}».</p>`}
    <div class="seg" role="group" aria-label="Erfahrungsstufe selbst wählen">${['careful', 'normal', 'expert'].map(k => `<button type="button" data-act="level" data-v="${k}" aria-pressed="${S.level === k}">${LEVEL_INFO[k][0]}</button>`).join('')}</div>
    <p class="fine">Stufe selbst wählen, z.B. für einen unbekannten Platz. Speichern des Profils setzt sie wieder automatisch.</p></div>`;
}
function savePilot(form) {
  const f = new FormData(form), int = k => { const v = f.get(k); return v === '' || v == null ? null : Math.max(0, Math.round(Number(v))); };
  const pr = { flights: int('flights'), hours12: int('hours12'), glider: f.get('glider') || 'B', lastFlight: f.get('lastFlight') || null, student: f.get('student') === 'on' };
  store.set('pilot', pr); store.del('levelManual');
  lbAlignBefore().then(ok => { if (ok && S.tab === 'book') renderBook(); });
  const pl = P()?.pilotLevel(pr);
  if (pl && pl.level !== S.level) { S.level = pl.level; store.set('level', S.level); S.detail.clear(); loadPlan(); }
  toast(pl ? `Gespeichert: Stufe «${LEVEL_INFO[pl.level][0]}»` : 'Gespeichert');
  render();
}

/* ---- Persönlicher Score (lib/personal.js, /api/me/personal): was AFC aus deinen Flügen gelernt hat */
const PERS = { data: null, level: null, req: null };
async function persLoad() {
  PERS.req ??= (async () => {
    const r = await fetch(`/api/me/personal?level=${S.level}`, { cache: 'no-cache' });
    if (!r.ok) throw new Error('Profil nicht erreichbar');
    PERS.data = await r.json(); PERS.level = S.level;
    return PERS.data;
  })().finally(() => { PERS.req = null; });
  return PERS.req;
}
function persHtml() {
  const d = PERS.data;
  const head = '<h3>Dein persönlicher Score</h3>';
  if (!d) return `${head}<p class="fine" style="margin:0">Wird geladen …</p>`;
  if (!d.ok) return `${head}<p class="fine" style="margin:0">Nicht verfügbar.</p>`;
  const sw = `<div class="seg" role="group" aria-label="Persönlicher Score" style="margin:8px 0 4px">${[[true, 'Für mich rechnen'], [false, 'Nur nach Stufe']].map(([v, t]) => `<button type="button" data-act="persset" data-v="${v ? 1 : 0}" aria-pressed="${d.on === v}">${t}</button>`).join('')}</div>`;
  const cnt = `<div class="kv pers-kv"><div><b>${d.n.flights}</b><span>Flüge im Flugbuch</span></div><div><b>${d.n.wx}</b><span>davon mit Wetter zur Startzeit</span></div><div><b>${d.n.rated}</b><span>mit Sternen oder Urteil</span></div><div><b>${d.sites}</b><span>Startplätze geflogen</span></div></div>`;
  const km = k => (/gustEx/.test(k) ? ' km/h über dem Mittelwind' : ' km/h');
  const ch = d.changes.length ? `<ul class="pers-list">${d.changes.map(c => `<li class="pers-${c.dir}"><b>${esc(c.label)} ${c.to}${km(c.k)}</b><span class="fine">statt ${c.from} nach Stufe «${esc(LEVEL_INFO[d.level][0])}», weil ${esc(c.why)}</span></li>`).join('')}</ul>` : '';
  const st = d.style ? `<div class="pers-style">${d.style.text.map(x => `<div><span>${esc(x.t)}</span><i style="--w:${Math.round(x.share * 100)}%"></i><b>${Math.round(x.share * 100)} %</b></div>`).join('')}</div>
    <p class="fine" style="margin:4px 0 0">${d.pref.calm > 0 ? 'Du fliegst meist Abgleiter: ruhige Luft zählt für dich mehr (nur an ruhigen Wetterlagen, höchstens «Gut»).' : d.pref.calm < 0 ? 'Du fliegst meist Thermik: ruhige Luft ohne Thermik zählt für dich etwas weniger.' : 'Dein Flugstil ist gemischt: AFC wertet Thermik und ruhige Luft wie für alle.'}${d.pref.soar > 0 ? ' Hangwind zum Soaren zählt für dich mehr.' : ''}</p>` : '';
  const cl = d.climb ? `<p class="fine" style="margin:6px 0 0">Thermik: in deinen ${d.climb.n} Flügen mit IGC-Thermiken bist du bis ${d.climb.exp.toFixed(1)} m/s gestiegen (zweitbester Flug). Ist deutlich kräftigere Thermik angesagt, sagt AFC es dir.</p>` : '';
  const paused = d.paused ? `<p class="pers-note">${esc(d.paused)}.</p>` : '';
  const next = d.next?.length ? `<ul class="fine pers-next">${d.next.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : '';
  const body = !d.on ? '<p class="fine" style="margin:0">Ausgeschaltet: AFC rechnet nur nach deiner Stufe.</p>'
    : d.active ? `<p style="margin:0 0 6px">AFC rechnet mit deinen eigenen Grenzen. Bei jedem Startplatz steht unter «Warum dieser Score», was für dich anders ist.</p>${ch}${st}${cl}`
      : `<p style="margin:0 0 6px">AFC kennt dich noch zu wenig, um den Score anzupassen. Es rechnet nach deiner Stufe «${esc(LEVEL_INFO[d.level][0])}».</p>${st}${cl}`;
  return `${head}${sw}${cnt}${paused}${body}${next}
    <details class="pers-safe"><summary>Was nie angepasst wird</summary><p class="fine">Front, Gewitter, Föhn, Bise, Regen, Nebel, Wolke am Start und Rückenwind bleiben für alle gleich. Lockerer wird es nur nach vielen guten Flügen an mehreren Tagen, nie über «Erfahren» hinaus, nie für Schüler und nicht, wenn du länger als 6 Wochen nicht geflogen bist. An Startplätzen, wo du noch nie warst, zählt Gelockertes nur halb. «Gut» zeigt AFC nur, wenn es auch nach deiner Stufe allein «Gut» wäre: Persönliches hebt sonst höchstens bis 79 («Prüfen»), weil Prognosen den Wind manchmal unterschätzen. Deine eigenen Grenzen im Profil sind harte Grenzen. Gelernt wird aus dem Wetter, das AFC zur Startzeit gerechnet hat, für ältere Flüge aus dem Prognose-Archiv.</p></details>`;
}

/** Vergleich AFC-Score mit der eigenen Bewertung: lag AFC richtig? */
function flightMatch(r) {
  if (!num(r.afcScore)) return null;
  const mine = !r.launched || r.quality <= 2 ? 'bad' : r.quality >= 4 ? 'good' : 'mid';
  const afc = r.afcScore >= 80 ? 'good' : r.afcScore < 55 ? 'bad' : 'mid';
  if (afc === 'good' && mine === 'bad') return 'zu optimistisch';
  if (afc === 'bad' && mine === 'good') return 'zu streng';
  return 'passt';
}
function flightCheck(log) {
  const rated = log.filter(r => flightMatch(r));
  if (rated.length < 3) return rated.length ? '<p class="fine" style="margin:0 0 8px">Ab drei gemeldeten Flügen zeigt AFC hier, wie gut der Score zu deinen Bewertungen passt.</p>' : '';
  const ok = rated.filter(r => flightMatch(r) === 'passt').length;
  const opt = rated.filter(r => flightMatch(r) === 'zu optimistisch').length, str = rated.filter(r => flightMatch(r) === 'zu streng').length;
  return `<div class="kv" style="margin-bottom:10px"><div><b>${ok} / ${rated.length}</b><span>Score passte zu deiner Bewertung</span></div><div><b>${opt}</b><span>AFC zu optimistisch (80+, Flug schlecht)</span></div><div><b>${str}</b><span>AFC zu streng (unter 55, Flug gut)</span></div></div>`;
}
