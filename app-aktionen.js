/* AFC – App, Teil «aktionen» (aus app.js aufgeteilt am 22.12.2026; Ladereihenfolge in index.html). */
'use strict';

/* ---------------------------------------------------------------- Nutzung messen */
// Nur Zähler (welcher Reiter wie lange, welche Funktion wie oft), nur an den eigenen AFC-Server,
// keine Inhalte, keine Klickspur, keine Fremdanbieter. Lars sieht sie unter Testphase › Nutzung.
const FEATS = {
  'ansicht-antwort': 'Ansicht «Eine Antwort» (Besuche)', 'ansicht-pilot': 'Pilotenansicht (Besuche)',
  site: 'Startplatz geöffnet', compare: 'Vergleichen', week: 'Wochenblick', film: 'Tagesfilm', windnow: 'Wind jetzt', site3d: '3D-Startplatz', region3d: '3D-Region',
  replay: '3D-Flug-Replay', v3dpov: 'Pilotensicht', duelplay: 'Vergleich animiert', brief: 'Briefing-Clip', briefall: 'Briefing Favoriten', dayclip: 'Tagesclip', recap: 'Saison-Rückblick',
  layers: 'Kartenebenen', wind: 'Wind-Ebene', thermal: 'Thermik-Ebene', obsttoggle: 'Kabel-Ebene', airtoggle: 'Luftraum', route: 'Route', locate: 'Mein Standort',
  showmap: 'Auf Karte zeigen', day: 'Anderer Tag', hour: 'Stunde gewählt', sort: 'Sortieren', fav: 'Favorit', watch: 'Flugtag-Wächter', cambig: 'Webcam gross',
  landpick: 'Landeplatz gewählt', check: 'Checkliste', lbflight: 'Flug eintragen', fb: 'Flug bewertet', nofly: 'Nicht gestartet', report: 'Flugbericht',
  lbcsv: 'Flugbuch-Export', lbprint: 'Flugbuch drucken', lbgear: 'Ausrüstung', feedback: 'Rückmeldung', myafc: 'MyAFC', grplike: 'Gruppe: Like', grpshare: 'Gruppe: Beitrag',
  refshare: 'Freund eingeladen', wgnew: 'iPhone-Widget', pushon: 'Push eingeschaltet', sun: 'Sonnenmodus', photo: 'Profilbild',
  goopen: 'AFC Go Flugkarte', godemo: 'AFC Go Demo', goupload: 'AFC Go hochladen', igcdl: 'IGC-Datei geladen',
  // seit 30.12.2026: damit sich später entscheiden lässt, was Piloten an Routen, Flugtag, Klassen und 3D wirklich brauchen
  rtdraw: 'Route: zeichnen', rtsuggest: 'Route: «Was liegt drin?»', rtcalc: 'Route: rechnen', rtschnitt: 'Route: Seitenansicht', rtsave: 'Route: speichern',
  rtexport: 'Route: XCTrack/Export', rtshare: 'Route: teilen', rtload: 'Route: laden',
  flugtag: 'Flugtag-Planer', ftroute: 'Flugtag: Zugverbindung', ftshare: 'Flugtag: teilen', ftics: 'Flugtag: Kalender', ftmorgen: 'Flugtag: morgen planen',
  schbrief: 'Klasse: Briefing', schsend: 'Klasse: Briefing senden', schnew: 'Klasse: neu', schday: 'Klasse: Tag', schpreview: 'Klasse: Vorschau',
  v3dview: '3D: Ansicht', v3dzoom: '3D: Zoom', v3drot: '3D: drehen', v3dtour: '3D: Rundflug', v3dplay: '3D: Tagesablauf', v3dlayer: '3D: Ebene', v3dspeed: '3D: Tempo',
  v3dvpov: '3D: Blick vom Start', v3dsat: '3D: Luftbild', v3dnorth: '3D: Norden', v3dfollow: '3D: Pilot folgen', v3dcmp: '3D: Vergleich', v3dbase: '3D: Basis', v3dcalm: '3D: ruhig',
  pview: 'Am Start (Blick)'
};
const USE = { ev: new Map(), tab: null, at: 0, secs: 0, hidAt: 0 };
function useAdd(k, key, n = 1, s = 0) {
  if (!key) return;
  const id = k + '|' + key, o = USE.ev.get(id) || { k, key, n: 0, s: 0 };
  o.n += n; o.s += s; USE.ev.set(id, o);
}
/** Beendet das laufende sichtbare Stück: Zeit geht an den Reiter und an den Besuch. */
function useClose() {
  if (!USE.at) return;
  const s = (Date.now() - USE.at) / 1000; USE.at = 0;
  if (s > 0 && s < 4 * 3600) { useAdd('tab', USE.tab, 0, s); USE.secs += s; }
}
const useOpen = () => { if (!document.hidden) USE.at = Date.now(); };
function useTab(t) { if (!t || t === USE.tab) return; useClose(); USE.tab = t; useAdd('tab', t, 1); useOpen(); }
/** Wo man gerade ist (für «hier schliessen sie die App»). */
function useWhere() {
  if ($('#siteDlg')?.open) return 'dlg:' + (S.panel || 'site');
  if ($('#msgDlg')?.open) return 'dlg:msg';
  return 'tab:' + (S.tab || 'decide');
}
/**
 * Ladezeit auf den echten Geräten (Ziel: alles, was man öffnet, unter 1 Sekunde). Nur Zähler in drei Stufen je Ansicht,
 * keine Zeiten einzeln: «speed», Schlüssel <ansicht>:u1 (unter 1 s), :u3 (1–3 s), :o3 (über 3 s).
 */
function useSpeed(view, ms) {
  if (!view || !(ms >= 0) || ms > 120000) return;
  const [a, b] = SPEED_TAP(view) ? [100, 300] : [1000, 3000];   // Fingertipps: unter 0,1 s / 0,1–0,3 s / darüber
  useAdd('speed', `${view}:${ms < a ? 'u1' : ms < b ? 'u3' : 'o3'}`, 1);
}
const SPEED_TAP = v => v.startsWith('tap-');
const SPEED_NAMES = { flugfilm: 'Flugfilm', '3d-flight': '3D-Flug', '3d-site': '3D-Startplatz', '3d-region': '3D-Region und Tagesfilm', '3d-brief': 'Briefing-Clip',
  start: 'Startseite steht', himmel: 'Startbild lebt', 'tap-tab': 'Reiter wechseln', 'tap-day': 'Tag wechseln', 'tap-site': 'Startplatz öffnen', 'tap-hour': 'Stunde wählen',
  'ruck-himmel': 'Startbild flüssig?', 'ruck-3d-site': '3D-Startplatz flüssig?', 'ruck-3d-region': '3D-Region flüssig?', 'ruck-3d-flight': '3D-Flug flüssig?', 'ruck-3d-brief': 'Briefing-Clip flüssig?' };
/** Wie schnell die App auf einen Fingertipp antwortet: Zeit bis das nächste Bild gezeichnet ist (zwei Bildwechsel). */
const SPEED_ACTS = { day: 'tap-day', site: 'tap-site', hour: 'tap-hour' };
function speedTap(kind, t0) { requestAnimationFrame(() => requestAnimationFrame(() => useSpeed(kind, performance.now() - t0))); }
document.addEventListener('click', e => {
  const t = e.target.closest?.('.tabs [data-tab], [data-act]');
  const k = t && (t.dataset.tab ? 'tap-tab' : SPEED_ACTS[t.dataset.act]);
  if (k) speedTap(k, e.timeStamp || performance.now());
}, true);
/** Ruckelt es? Die ersten 5 Sekunden nach dem Laden jedes Bild messen: Anteil Bilder, die länger als 50 ms brauchten
    (sichtbares Stocken). Unter 5 % flüssig, bis 15 % leicht ruckelig, darüber ruckelt es. Nur im Vordergrund. */
function useRuck(view, still = () => true) {
  if (document.hidden) return;
  let last = performance.now(), n = 0, slow = 0;
  const end = last + 5000;
  const f = t => {
    if (document.hidden || !still()) return;
    n++; if (t - last > 50) slow++;
    last = t;
    if (t < end) requestAnimationFrame(f);
    else { const q = n < 20 ? 1 : slow / n; useAdd('speed', `ruck-${view}:${q < 0.05 ? 'u1' : q < 0.15 ? 'u3' : 'o3'}`, 1); }   // weniger als 4 Bilder pro Sekunde: ruckelt sicher
  };
  requestAnimationFrame(f);
}
const SPEED_RUCK = v => v.startsWith('ruck-');
/** 3D-Ansicht: Zeit vom Öffnen bis die Ladeanzeige verschwindet (echte Welt geladen). */
function speedWatch3d(d) {
  const t0 = performance.now(), el = d.querySelector('#v3dLoad');
  if (!el) return;
  const done = () => { mo.disconnect(); if (!d.contains(el)) return; const v = '3d-' + (V3.mode || (V3.reg ? 'region' : 'site')); useSpeed(v, performance.now() - t0); useRuck(v, () => d.open); };
  const mo = new MutationObserver(() => { if (el.hidden) done(); });
  mo.observe(el, { attributes: true, attributeFilter: ['hidden'] });
}
function useFlush(beacon) {
  if (USE.at) { useClose(); useOpen(); }
  if (USE.secs) { useAdd('sess', 'all', 0, USE.secs); USE.secs = 0; }
  if (!USE.ev.size || !ME.user) return;
  const body = JSON.stringify({ ev: [...USE.ev.values()].map(o => ({ k: o.k, key: o.key, n: o.n, s: Math.round(o.s) })) });
  USE.ev.clear();
  if (beacon && navigator.sendBeacon) { try { if (navigator.sendBeacon('/api/usage', new Blob([body], { type: 'application/json' }))) return; } catch {} }
  rawFetch('/api/usage', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body, keepalive: true }).catch(() => {});
}
/** Ein Besuch beginnt beim Öffnen oder nach mehr als 5 Minuten weg. Der Ort beim Weggehen zählt erst, wenn man wirklich länger weg war. */
function useStart() {
  const ex = store.get('useExit');
  if (ex?.w) { useAdd('exit', ex.w); store.del('useExit'); }
  useAdd('sess', 'all', 1);
  if (RUHIG() || ANTWORT()) useAdd('feat', RUHIG() ? 'ansicht-pilot' : 'ansicht-antwort');   // welche Ansicht gewählt ist, einmal pro Besuch
}
function useInit() {
  useStart(); useTab(S.tab || 'decide');
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { USE.hidAt = Date.now(); store.set('useExit', { w: useWhere(), at: USE.hidAt }); useClose(); useFlush(true); }
    else {
      if (USE.hidAt && Date.now() - USE.hidAt > 5 * 60000) useStart(); else store.del('useExit');
      useOpen();
    }
  });
  window.addEventListener('pagehide', () => useFlush(true));
  setInterval(() => { if (!document.hidden) useFlush(false); }, 60000);
}

/* ---------------------------------------------------------------- Aktionen */
/** Jeder Reiter merkt sich für zehn Minuten, wo man war: zurück im Flugbuch steht man wieder bei demselben Flug statt ganz oben. */
const TABY = new Map();
function setTab(t) {
  if (t === 'map' && RUHIG()) { t = 'decide'; sheetSnap(0); }      // «Karte zeigen»: Startseite mit kleinem Blatt
  const was = S.tab;
  if (was !== t) TABY.set(was, { y: window.scrollY, at: Date.now() });
  S.tab = t; store.set('tab', t); useTab(t);
  render();
  if (was !== t) lively();
  skyWake();
  if (t === (RUHIG() ? 'decide' : 'map')) setTimeout(() => M.map?.invalidateSize(), 120);
  liveLoad();
  if (t === 'settings') loadStatus();
  if (t === 'group') groupLoad().catch(() => {});
  const back = was !== t && TABY.get(t);
  window.scrollTo({ top: back && Date.now() - back.at < 600000 ? back.y : 0, behavior: was === t && !noMotion() ? 'smooth' : 'auto' });   // gleicher Reiter nochmals: weich nach oben
}
// Der Kopf hebt sich mit einem feinen Schatten ab, sobald Inhalt darunter durchläuft
{ let q = 0; const f = () => { q = 0; $('.top')?.classList.toggle('scrolled', window.scrollY > 6); }; window.addEventListener('scroll', () => { if (!q) q = requestAnimationFrame(f); }, { passive: true }); }
// «Für Profis» merkt sich, ob es offen war
document.addEventListener('toggle', e => { if (e.target.classList?.contains('pro-more')) store.set(e.target.dataset.k || 'proOpen', e.target.open); else if (e.target.dataset?.fold === 'pro') store.set('proOpen', e.target.open); else if (e.target.dataset?.fold === 'lagepro') store.set('lageOpen', e.target.open); }, true);
document.addEventListener('click', async e => {
  const dlgEl = e.target.closest('dialog');
  if (e.target.tagName === 'DIALOG') { closeDlg(e.target); return; }
  const tab = e.target.closest('.tabs [data-tab]');
  if (tab) return setTab(tab.dataset.tab);
  const b = e.target.closest('[data-act]');
  if (!b) return;
  const a = b.dataset.act, id = b.dataset.id;
  if (FEATS[a] && a !== 'site') useAdd('feat', a);
  if (b.closest('#v-learn') && window.AFCLearnUI?.act(a, b, $('#v-learn'))) return;
  switch (a) {
    case 'setup': showGate('setup'); break;
    case 'gate': showGate(b.dataset.v); break;
    case 'gateclose': closeGate(); break;
    case 'gatelogout': jsonPost('/api/auth/logout').catch(() => {}).then(() => { for (const k of PERSONAL) store.del(k); location.replace('/'); }); break;
    case 'pweye': { const i = b.parentElement.querySelector('input'); i.type = i.type === 'password' ? 'text' : 'password'; b.setAttribute('aria-label', i.type === 'password' ? 'Passwort zeigen' : 'Passwort verbergen'); break; }
    case 'photo': photoMenu(); break;
    case 'profedit': profileEdit(); break;
    case 'logout': logout(); break;
    case 'pwchange': pwChange(); break;
    case 'twofa': twofaDlg(); break;
    case 'sessions': sessionsDlg(); break;
    case 'sessdel': try { await jsonPost('/api/me/sessions/' + b.dataset.id, undefined, 'DELETE'); toast(b.dataset.id === 'andere' ? 'Alle anderen Geräte abgemeldet' : 'Gerät abgemeldet'); sessionsDlg(); } catch (err) { toast(errTxt(err)); } break;
    case 'tfcopy': try { await navigator.clipboard.writeText(ME.recoveryTxt); toast('Notfall-Codes kopiert'); } catch { prompt('Kopieren:', ME.recoveryTxt); } break;
    case 'tfprint': { const w = window.open('', '_blank'); if (w) { w.document.write(`<pre style="font:16px monospace">${esc(ME.recoveryTxt)}</pre>`); w.document.close(); w.print(); } break; }
    case 'tfdone': ME.recoveryTxt = null; closeDlg($('#msgDlg')); renderProfile(); if (isAdminMe()) { ADM.data = null; } break;
    case 'adm2fa': {
      if (!(await ask({ title: `Zweiten Schritt von ${b.dataset.v} zurücksetzen?`, text: 'Nur wenn die Person Handy und Notfall-Codes verloren hat und du sicher bist, dass sie es ist (z. B. am Telefon). Sie wird überall abgemeldet und kann sich danach nur mit dem Passwort anmelden.', ok: 'Zurücksetzen', danger: true }))) break;
      try { await jsonPost(`/api/admin/user/${id}/2fa`, undefined, 'DELETE'); await adminLoad(); dlg('#siteDlg', adminHtml()); toast('Zurückgesetzt'); } catch (err) { toast(errTxt(err)); }
      break;
    }
    case 'delacc': deleteAccount(); break;
    case 'schnew': schoolNewDlg(b.dataset.v || 'school'); break;
    case 'grpview': grpGo(b.dataset.v); break;
    case 'grpnew': if (SC.data?.teacher) grpNewChoose(); else schoolNewDlg('group'); break;
    case 'schset': schoolSetDlg(id, b.dataset.v); break;
    case 'schday': SC.day[id] = b.dataset.v; renderGroup(); break;
    case 'schsend': schoolSendDlg(b.dataset.c, id, b.dataset.d); break;
    case 'schbrief': schoolBrief(id); break;
    case 'schpreview': { const p = $('#schPrev'); if (p) { p.hidden = !p.hidden; b.textContent = p.hidden ? 'Beispiel-Quiz ansehen' : 'Beispiel-Quiz ausblenden'; } break; }
    case 'schremind': try { b.disabled = true; const j = await jsonPost(`/api/schule/brief/${id}/remind`, {}); toast(j.sent ? `Erinnerung an ${j.sent} ${j.sent === 1 ? 'Gerät' : 'Geräte'} gesendet` : j.open ? 'Erinnert. Wer keine Mitteilungen eingeschaltet hat, sieht es beim nächsten Öffnen von AFC.' : 'Alle haben es schon gesehen'); } catch (err) { toast(errTxt(err)); b.disabled = false; } break;
    case 'schbdel': if (await ask({ title: 'Briefing löschen?', text: 'Es verschwindet bei allen Schülern, samt den Quiz-Antworten.', ok: 'Löschen', danger: true })) { try { schoolSet(await jsonPost('/api/schule/brief/' + id, undefined, 'DELETE')); SC.morning = {}; closeDlg($('#siteDlg')); renderGroup(); toast('Briefing gelöscht'); } catch (err) { toast(errTxt(err)); } } break;
    case 'schlink': schoolLinkDlg(id); break;
    case 'schcode': if (await ask({ title: 'Neuen Klassen-Link erstellen?', text: 'Der bisherige Link funktioniert dann nicht mehr. Wer schon in der Klasse ist, bleibt drin.', ok: 'Neuer Link' })) { try { schoolSet(await jsonPost(`/api/schule/class/${id}/code`, {})); schoolLinkDlg(id); } catch (err) { toast(errTxt(err)); } } break;
    case 'schshare': navigator.share?.({ title: 'AFC Klasse', text: SC.share }).catch(() => {}); break;
    case 'schcopy': try { await navigator.clipboard.writeText(SC.share); toast('Text kopiert'); } catch { prompt('Kopieren:', SC.share); } break;
    case 'schkick': if (await ask({ title: `${b.dataset.v} aus der Klasse entfernen?`, text: 'Die Person sieht deine Briefings dann nicht mehr. Ihr Konto bleibt.', ok: 'Entfernen', danger: true })) { try { const j = await jsonPost(`/api/schule/class/${b.dataset.c}/member/${id}`, undefined, 'DELETE'); schoolSet(j); schoolSetDlg(b.dataset.c); } catch (err) { toast(errTxt(err)); } } break;
    case 'schdel': if (await ask(SC.data?.classes.find(x => x.id === Number(id))?.kind === 'group' ? { title: 'Gruppe löschen?', text: 'Alle Beiträge dieser Gruppe werden gelöscht. Die Konten der Mitglieder bleiben.', ok: 'Gruppe löschen', danger: true } : { title: 'Klasse löschen?', text: 'Alle Briefings, Quiz-Antworten und Beiträge dieser Klasse werden gelöscht. Die Konten der Schüler bleiben.', ok: 'Klasse löschen', danger: true })) { try { schoolSet(await jsonPost('/api/schule/class/' + id, undefined, 'DELETE')); closeDlg($('#siteDlg')); grpGo('pub'); toast('Gelöscht'); } catch (err) { toast(errTxt(err)); } } break;
    case 'schleave': if (await ask({ title: 'Verlassen?', text: 'Du siehst die Beiträge und Briefings dann nicht mehr. Mit dem Link kommst du wieder hinein.', ok: 'Verlassen', danger: true })) { try { schoolSet(await jsonPost('/api/schule/leave', { classId: Number(id) })); closeDlg($('#siteDlg')); grpGo('pub'); } catch (err) { toast(errTxt(err)); } } break;
    case 'admteach': try { await jsonPost('/api/admin/teacher', { uid: id, on: b.dataset.v === '1' }); await adminLoad(); dlg('#siteDlg', adminHtml()); toast(b.dataset.v === '1' ? 'Freigeschaltet: kann jetzt in «Gruppe» eine Klasse einrichten' : 'Fluglehrer-Recht entzogen'); } catch (err) { toast(errTxt(err)); } break;
    case 'feedback': closeDlg($('#siteDlg')); feedbackForm(b.dataset.v || 'idea'); break;
    case 'nofly': closeDlg($('#siteDlg')); noflyForm(id || [...S.fav][0]); break;
    case 'survey': surveyForm(); break;
    case 'refshare': refShare(); break;
    case 'wgnew': case 'wgdel': case 'wgcopy': widgetAct(a); break;
    case 'invite': inviteCreate(); break;
    case 'invgroup': groupInviteCreate(); break;
    case 'admin': openAdmin(); break;
    case 'bakkey': backupKey(); break;
    case 'bakkeydel': if (await ask({ title: 'Mac-Sicherung beenden?', text: 'Der Mac kann danach nichts mehr abholen, bis du einen neuen Schlüssel erstellst.', ok: 'Beenden', danger: true })) { try { await jsonPost('/api/admin/backup/key', undefined, 'DELETE'); await openAdmin('bak'); } catch (e) { toast(errTxt(e)); } } break;
    case 'admusedays': ADM.useDays = Number(b.dataset.v); ADM.use = null; dlg('#siteDlg', adminHtml()); admUseLoad(); break;
    case 'admuseme': ADM.useMe = b.checked; ADM.use = null; dlg('#siteDlg', adminHtml()); admUseLoad(); break;
    case 'admtab': ADM.tab = b.dataset.v; if (ADM.tab === 'use' && !ADM.use) admUseLoad(); if (ADM.tab === 'learn' && !ADM.zonen) admZonenLoad(); if (ADM.tab === 'wl' && !ADM.wl) admWlLoad(); dlg('#siteDlg', adminHtml()); $('#siteDlg .adm-tabs [aria-pressed="true"]')?.scrollIntoView({ block: 'nearest', inline: 'center' }); break;
    case 'admreset': try { const j = await jsonPost('/api/admin/invite', { kind: 'reset', uid: id }); inviteShow(j.code, 'reset'); } catch (err) { toast(errTxt(err)); } break;
    case 'admdel': {
      if (!(await ask({ title: `${b.dataset.v} entfernen?`, text: 'Konto, Flugbuch, Profil und Rückmeldungen werden gelöscht (vorher legt AFC eine Sicherung an).', ok: 'Entfernen', danger: true }))) break;
      try { await jsonPost('/api/admin/user/' + id, undefined, 'DELETE'); await adminLoad(); dlg('#siteDlg', adminHtml()); toast('Entfernt'); } catch (err) { toast(errTxt(err)); }
      break;
    }
    case 'admsurvey': try { await jsonPost('/api/admin/survey', { on: b.dataset.v === '1' }, 'PUT'); await adminLoad(); dlg('#siteDlg', adminHtml()); toast(b.dataset.v === '1' ? 'Umfrage eingeschaltet' : 'Umfrage ausgeschaltet'); } catch (err) { toast(errTxt(err)); } break;
    case 'admdone': try { await jsonPost('/api/admin/feedback/' + id, { done: b.dataset.v === '1' }, 'PUT'); await adminLoad(); dlg('#siteDlg', adminHtml()); } catch (err) { toast(errTxt(err)); } break;
    case 'admshot': try { const j = await rawFetch(`/api/admin/feedback/${id}/shot`).then(r => r.json()); if (j.shot) dlg('#msgDlg', `<div class="dlg-in"><img src="${esc(j.shot)}" alt="Bildschirmfoto" style="max-width:100%;border-radius:8px"><div class="btn-row"><button class="btn sec" type="button" data-act="closemsg">Schliessen</button></div></div>`); } catch (err) { toast(errTxt(err)); } break;
    case 'admerrclear': try { await jsonPost('/api/admin/errors', undefined, 'DELETE'); await adminLoad(); dlg('#siteDlg', adminHtml()); } catch (err) { toast(errTxt(err)); } break;
    case 'invshow': { const i = ADM.data?.invites?.find(x => x.code === id); inviteShow(id, b.dataset.v, i?.note || '', i?.max || 0, i?.expires || ''); break; }
    case 'invdel': try { await jsonPost('/api/admin/invite/' + id, undefined, 'DELETE'); await adminLoad(); dlg('#siteDlg', adminHtml()); } catch (err) { toast(errTxt(err)); } break;
    case 'invshare': navigator.share?.({ title: 'AFC-Testphase', text: ADM.share.text }).catch(() => {}); break;
    case 'invcopy': try { await navigator.clipboard.writeText(ADM.share.text); toast(ADM.share.toast || 'Kopiert. Jetzt in WhatsApp einfügen.'); } catch { prompt('Kopieren:', ADM.share.text); } break;
    case 'day': goDay(Number(b.dataset.i)); if (b.classList.contains('hl-next')) window.scrollTo({ top: 0, behavior: noMotion() ? 'auto' : 'smooth' }); break;
    case 'reload': loadPlan(true); break;
    case 'sources': S.techOpen = true; setTab('settings'); setTimeout(() => $$('#v-settings .panel h3').find(h => h.textContent === tl('Datenquellen'))?.scrollIntoView({ behavior: 'smooth' }), 80); break;
    case 'toggle': S.open.has(id) ? S.open.delete(id) : S.open.add(id); store.set('open', [...S.open]); S.justOpen = S.open.has(id) ? id : null; renderDecide(); S.justOpen = null; break;
    case 'site': $('#mapSheet').hidden = true; openSite(id); break;
    case 'closesite': closeDlg($('#siteDlg')); break;
    case 'groupzoom': if (M.groupBounds) { M.map.fitBounds(M.groupBounds, { padding: [60, 60], maxZoom: 16 }); $('#mapSheet').hidden = true; } break;
    case 'week': openWeek(); break;
    case 'compare': openCompare(); break;
    case 'duelplay': duelPlay(!CMP.playing); break;
    case 'cmpday': S.day = Number(b.dataset.d); S.dayPicked = true; render(); openCompare(); break;
    case 'wksite': S.day = Number(b.dataset.d); S.dayPicked = true; render(); openSite(b.dataset.id); break;
    case 'wkday': S.day = Number(b.dataset.d); S.dayPicked = true; closeDlg($('#siteDlg')); render(); break;
    case 'closemsg': closeDlg($('#msgDlg')); break;
    case 'allareas': S.allAreas = true; renderDecide(); break;
    case 'myafc': openMy(b.dataset.q); break;
    case 'myq': mySend(b.dataset.q); break;
    case 'mynew': myNew(); break;
    case 'closemy': closeDlg($('#myDlg')); break;
    case 'closesheet': $('#mapSheet').hidden = true; break;
    case 'lfzoom': lfZoom(Number(b.dataset.lat), Number(b.dataset.lon)); break;
    case 'fav': {
      S.fav.has(id) ? S.fav.delete(id) : S.fav.add(id); store.set('fav', [...S.fav]); pushSync();
      b.setAttribute('aria-pressed', String(S.fav.has(id)));
      if (!dlgEl) { if (S.tab === 'decide') renderDecide(); else if (S.tab === 'profile') renderProfile(); }
      else if (S.detailData) renderSite();
      if (S.fav.has(id)) $$('.star[aria-pressed="true"]').filter(x => x.dataset.id === id).forEach(x => x.classList.add('pop'));   // kleiner Hüpfer als Bestätigung
      break;
    }
    case 'hour': S.hour = Number(b.dataset.h); if (S.detailData) renderSite(); break;
    case 'level': if (S.level !== b.dataset.v) { S.level = b.dataset.v; store.set('level', S.level); store.set('levelManual', true); S.detail.clear(); render(); loadPlan(); } break;
    case 'theme': S.theme = b.dataset.v; store.set('theme', S.theme); render(); break;
    case 'langset': {   // Sprache: merken (auch im Konto, für Push-Meldungen), dann neu laden
      const l = b.dataset.v;
      if (!window.AFCI18N || l === AFCI18N.lang) break;
      store.set('lang', l); store.set('langAsked', true); haptic('ok');
      const done = () => AFCI18N.setLang(l);
      if (ME.user) { clearTimeout(prefT); jsonPost('/api/me', { prefs: prefsLocal() }, 'PUT').catch(() => {}).finally(done); } else done();
      break;
    }
    case 'layoutset': { const v = b.dataset.v; store.set('layout', v === 'antwort' ? 'list' : v); if (v === 'antwort') store.set('start', 'antwort'); else store.del('start'); haptic('ok'); render(); break; }
    case 'awall': S.awAll = !S.awAll; renderDecide(); if (S.awAll) requestAnimationFrame(() => $('.aw-all')?.scrollIntoView({ behavior: noMotion() ? 'auto' : 'smooth', block: 'start' })); break;
    case 'awgo': setTab(b.dataset.v); break;
    case 'hapticset': store.set('haptic', b.dataset.v === 'on'); if (b.dataset.v === 'on') haptic('ok'); render(); break;
    case 'persset': {
      const on = b.dataset.v === '1';
      fetch('/api/me/personal', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ on }) }).then(r => { if (!r.ok) throw new Error(); if (PERS.data) PERS.data.on = on; S.detail.clear(); loadPlan(); const x = $('#persPanel'); if (x) x.innerHTML = persHtml(); toast(on ? 'AFC rechnet wieder für dich persönlich' : 'AFC rechnet jetzt nur nach deiner Stufe'); }).catch(() => toast('Hat nicht geklappt, bitte nochmals versuchen'));
      break;
    }
    case 'persinfo': closeDlg($('#siteDlg')); setTab('profile'); setTimeout(() => $('#persPanel')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 250); break;
    case 'sun': {
      // Umschalten zwischen Sonnenmodus und der vorherigen Darstellung
      if (S.theme === 'sun') S.theme = store.get('themeBeforeSun', 'auto');
      else { store.set('themeBeforeSun', S.theme); S.theme = 'sun'; }
      store.set('theme', S.theme); render(); toast(S.theme === 'sun' ? 'Sonnenmodus: grosse Schrift, starker Kontrast' : 'Sonnenmodus aus');
      break;
    }
    case 'check': {
      const key = 'check.' + todayKey(), cur = new Set(store.get(key, [])), i = Number(b.dataset.i);
      b.checked ? cur.add(i) : cur.delete(i); store.set(key, [...cur]);
      // Fortschritt nachführen, ohne die Liste neu zu zeichnen (sonst springt der Fokus)
      const box = b.closest('.chk-box'), all = cur.size >= CHECKS.length;
      if (box) { const t = box.querySelector('.chk-n'); t.textContent = all ? '✓ alles erledigt' : `${cur.size} von ${CHECKS.length}`; t.classList.toggle('ok', all); box.querySelector('.chk-bar i').style.width = Math.round(cur.size / CHECKS.length * 100) + '%'; }
      break;
    }
    case 'goopen': goOpen('fly'); break;
    case 'godemo': goOpen('demo'); break;
    case 'goupload': goUpload(); break;
    case 'golocate': goLocate(); break;
    // Für den Flug (13.6): Gebiet ohne Empfang, Live-Link, Wetterstation
    case 'gooff': goOffSave(); break;
    case 'gooffstop': GO.offAbort?.abort(); break;
    case 'golive': case 'gostation': {
      const on = b.checked;
      try {
        await goLiveStart(a === 'golive' ? { share: on } : { obs: on });
        toast(a === 'golive' ? (on ? 'Live-Link an. Teile ihn mit deinem Partner oder Rückholer.' : 'Live-Link aus') : (on ? 'Danke! Deine Kreise helfen anderen Piloten.' : 'Wetterstation aus'));
      } catch (err) { b.checked = !on; toast(errTxt(err)); }
      const box = $('#goPrep'); if (box) box.innerHTML = goPrepHtml();
      break;
    }
    case 'golivesend': {
      const c = goLiveCfg(); if (!c) break;
      try { if (navigator.share) { await navigator.share({ title: 'AFC Live', text: 'Ich gehe fliegen. Hier siehst du live, wo ich bin:', url: c.url }); break; } } catch (err) { if (err?.name === 'AbortError') break; }
      try { await navigator.clipboard.writeText(c.url); toast('Link kopiert'); } catch { toast(c.url); }
      break;
    }
    case 'igcdl': {
      try {
        const r = await lbFetch('/api/logbook/igc/' + encodeURIComponent(id));
        if (!r.ok) throw new Error('Zu diesem Flug gibt es keine IGC-Datei');
        await saveFile(`AFC-${LB.data?.flights.find(x => x.id === id)?.date || 'Flug'}-${id}.igc`, await r.blob());
      } catch (err) { toast(errTxt(err)); }
      break;
    }
    case 'report': closeDlg($('#siteDlg')); quickRate(id); break;
    case 'showmap': closeDlg($('#siteDlg')); setTab('map'); setTimeout(() => { const s = siteById(id); if (M.map && s) { M.map.setView([s.lat, s.lon], 14); mapSheet('site', id); } }, 200); break;
    case 'obsttoggle': { const on = !obstOn(); store.set('ov', { ...store.get('ov', {}), obst: on }); syncLayerPanel(); updateObst(); if (on) { mapMsg('Kabel: rot gestrichelt, Seilbahnen violett, Masten und Krane als roter Punkt. Antippen für die Höhe.'); setTimeout(() => mapMsg(''), 6000); } else $('#mapSheet').hidden = true; break; }
    case 'obstmap': store.set('ov', { ...store.get('ov', {}), obst: true }); syncLayerPanel(); closeDlg($('#siteDlg')); setTab('map'); setTimeout(() => { const s = siteById(id); if (M.map && s) { M.map.setView([s.lat, s.lon], 14); updateObst(); } }, 200); break;
    case 'layers': { const p = $('#layerPanel'); p.hidden = !p.hidden; b.setAttribute('aria-expanded', String(!p.hidden)); break; }
    case 'locate': locate(); break;
    case 'platz': openPlatz(id); break;
    case 'platzstd': { PL.h = Number(b.dataset.h); const c = PL.det.get(PL.id); if (c) plRender(c.j); break; }
    case 'platztag': { PL.date = b.dataset.d; PL.h = null; const c = PL.det.get(PL.id); if (c) plRender(c.j); break; }
    case 'platzkarte': plKarte(id).catch(e => toast(errTxt(e))); break;
    case 'regionen': regSheet(); break;
    case 'reggo': $('#mapSheet').hidden = true; regGo(id); break;
    case 'regheim': store.set('heim', id); $('#mapSheet').hidden = true; regGo(id); toast(`${regName(id)} ist jetzt deine Region`); break;
    case 'wind': W.level = b.dataset.lvl; store.set('wind', W.level); updateWind(); if (W.level !== 'off') setTimeout(filmPreload, 1500); break;
    case 'windnow': W.now = !nowMode(); store.set('windNow', W.now); if (W.now && FILM.playing) filmStop(); if (W.now && W.level === 'off') { W.level = '10m'; store.set('wind', W.level); } if (!W.now) { W.meas = null; W.measAt = null; drawStationsNow(); } updateWind(); updateThermal(); lfDraw(); break;
    case 'brief': briefOpen([id]); break;
    case 'briefall': briefOpen([...S.fav]); break;
    case 'dayclip': dayClipOpen(); break;
    case 'briefpost': { const i = S.plan?.dates.indexOf(b.dataset.d) ?? -1; if (i < 0) { toast('Dieser Tag ist nicht mehr in der Prognose.'); break; } if (i !== S.day) { S.day = i; render(); } briefOpen([id]); break; }
    case 'briefplay': briefPlay(!BR.playing); break;
    case 'briefnav': if (!BR.rec && BR.ids.length > 1) briefLoad((BR.k + Number(b.dataset.v) + BR.ids.length) % BR.ids.length); break;
    case 'briefrec': briefRecord(); break;
    case 'briefshare': briefShare(); break;
    case 'recap': recapOpen(); break;
    case 'recapyear': if (!BR.rec && BR.data?.recap && b.dataset.v !== BR.data.st.year) recapLoad(b.dataset.v); break;
    case 'site3d': open3dSite(id); break;
    case 'skypick': skyPick(); break;
    case 'skyset': skySet(id); break;
    case 'skyset3d': store.set('skyLive', b.dataset.v === 'on'); if (b.dataset.v !== 'on') skyEnd(); renderSettings(); break;
    case 'replay': lbLoad().then(() => open3dFlight(id)).catch(err => toast(errTxt(err))); break;
    case 'ffopen': lbLoad().then(() => ffOpen(id)).catch(err => toast(errTxt(err))); break;
    case 'ffplay': if (FFM.film && !FFM.busy) { FFM.film.seek(0); FFM.film.play(); } break;
    case 'ffsave': ffSave(); break;
    case 'ffstop': if (FFM.film) FFM.film._abort = true; break;
    case 'ffclose': closeDlg($('#ffDlg')); break;
    case 'cam3d': wcOpen(id); break;
    case 'wcclose': closeDlg($('#wcDlg')); break;
    case 'splat': splOpen(id); break;
    case 'pview': pvOpen(id); break;
    case 'pvclose': closeDlg($('#pvDlg')); break;
    case 'pvnow': PV.h = null; pvApply(); break;
    case 'pvtop': pvEnd(); closeDlg($('#pvDlg')); open3dSite(id); break;
    case 'lv3': { const p = LIVE.data?.pilots?.find(x => 'lv:' + x.k === id); if (p) toast(liveTip(p)); break; }
    case 'splclose': closeDlg($('#splDlg')); break;
    case 'v3dclose': tiltClose(); break;
    case 'v3dzoom': V3.scene?.zoom(Number(b.dataset.v)); break;
    case 'v3drot': if (V3.scene && !V3.scene.pov) { V3.scene.orbit = 0; v3dCam({ az: V3.scene.cam.az + Number(b.dataset.v) }, 450); } break;
    case 'v3dnorth': if (V3.scene?.pov) { V3.scene.pov.look = [0, 0]; V3.scene.invalidate(); } else v3dCam({ az: 0 }, 600); break;
    case 'v3dbase': V3.base = !V3.base; store.set('v3dBase', V3.base); b.setAttribute('aria-pressed', String(V3.base)); v3dAttr(); if (V3.scene) { V3.scene.drapeOn = V3.base; V3.scene.invalidate(); } break;
    case 'glowset': MO.glow = b.dataset.v !== 'day'; MO.dark = b.dataset.v === 'dark'; store.set('v3dGlow3', MO.glow); store.set('v3dDunkel', MO.dark); WindLayer._c?.classList.toggle('dark', MO.dark); motionSync(); render(); break;
    case 'v3dview': v3dView(b.dataset.v); break;
    case 'view': mapView(b.dataset.v); break;
    case 'v3dglow': MO.glow = !MO.glow; store.set('v3dGlow3', MO.glow); b.setAttribute('aria-pressed', String(MO.glow)); motionSync(); if (V3.mode === 'site') v3dSiteHud(); else if (V3.mode === 'region') v3dRegionHud(); break;
    case 'w3set': { const on = b.dataset.v === 'new'; try { if (on) localStorage.setItem('afc-w3', '1'); else localStorage.removeItem('afc-w3'); } catch { /* privat */ } $$('[data-act="w3set"]').forEach(x => x.setAttribute('aria-pressed', String((x.dataset.v === 'new') === on))); if (on) v3dEngine(); toast(on ? 'Neue 3D-Welt ist an. Öffne eine 3D-Ansicht.' : 'Wieder die bewährte 3D-Ansicht.'); break; }
    case 'v3dcalm': case 'motion': MO.calm = a === 'motion' ? b.dataset.v === 'calm' : !MO.calm; store.set('ruhig', MO.calm); $$('[data-act="v3dcalm"]').forEach(x => x.setAttribute('aria-pressed', String(MO.calm))); motionSync(); if (a === 'motion') render(); break;
    case 'v3dtog': {
      const k = ['wind', 'clouds'].includes(b.dataset.v) ? b.dataset.v : 'cables'; V3[k] = !V3[k]; b.setAttribute('aria-pressed', String(V3[k]));
      v3dViewSync();
      if (k === 'wind') v3dWind(V3.d); else if (k === 'clouds') { store.set('v3dClouds', V3.clouds); if (V3.scene) { V3.scene.cloudsOn = V3.clouds; V3.scene.invalidate(); } } else v3dCables();
      if (V3.mode === 'site') v3dSiteHud(); else if (V3.mode === 'region') v3dRegionHud();
      break;
    }
    case 'v3dlayer': V3.layer = V3.layer === b.dataset.v ? null : b.dataset.v; if (V3.satPlay && V3.layer !== 'sat') v3dSatFilm(false); $$('#v3dBar [data-act="v3dlayer"]').forEach(x => x.setAttribute('aria-pressed', String(x.dataset.v === V3.layer))); v3dViewSync(); v3dApply(); break;
    case 'region3d': if (onMap() && M.map) open3dMap(); else open3dRegion(); break;
    case 'v3dtour': V3.tour = !V3.tour; b.setAttribute('aria-pressed', String(V3.tour)); if (V3.tour && !V3.playing) v3dPlay(true); break;
    case 'v3dvolte': v3dVolte(!V3.volte).then(() => b.setAttribute('aria-pressed', String(!!V3.volte))); break;
    case 'satfilm': if (!b.classList.contains('busy')) satFilmMap(!SAT.playing); break;
    case 'v3dsat': if (!b.classList.contains('busy')) v3dSatFilm(!V3.satPlay); break;
    case 'v3dplay': if (!b.classList.contains('busy')) v3dPlay(!V3.playing); break;
    case 'v3dfplay': v3dFlightPlay(!V3.fl?.playing); break;
    case 'v3dspeed': if (V3.fl) { V3.fl.speed = Number(b.dataset.v) || 60; $$('#v3dBar [data-act="v3dspeed"]').forEach(x => x.setAttribute('aria-pressed', String(x === b))); } break;
    case 'v3dfollow': if (V3.fl) { V3.fl.follow = !V3.fl.follow; b.setAttribute('aria-pressed', String(V3.fl.follow)); if (V3.fl.pov && !V3.fl.follow) v3dPov(false); V3.scene?.invalidate(); } break;
    case 'v3dpov': v3dPov(!V3.fl?.pov); break;
    case 'v3dvpov': v3dVoltePov(!V3.volte?.pov); break;
    case 'v3dcmp': if (V3.fl) v3dFlightCard(V3.fl.card === 'cmp' ? null : 'cmp'); break;
    case 'v3dfadd': if (V3.fl) v3dFlightCard(V3.fl.card === 'add' ? null : 'add'); break;
    case 'v3dfown': { const F = V3.fl, x = F && LB.data?.flights.find(q => q.id === id); if (x) v3dFlightSet([...(FLX.get(F.f.id) || []), { key: 'own' + x.id, own: x.id }]); break; }
    case 'v3dfdel': { const F = V3.fl; if (F) v3dFlightSet((FLX.get(F.f.id) || []).filter(o => o.key !== F.others[Number(b.dataset.v)]?.key)); break; }
    case 'film': FILM.playing || FILM.busy || FILM.starting ? filmStop() : filmStart(); break;
    case 'tab': if (dlgEl) closeDlg(dlgEl); setTab(b.dataset.tab); break;
    case 'grpday': G.date = b.dataset.v || null; G.data = null; renderGroup(); break;
    case 'grplike': try { groupSet(await jsonPost(`/api/community/${id}/like${G.date ? '?date=' + G.date : ''}`)); } catch (err) { toast(errTxt(err)); } break;
    case 'grpdel': if (await ask({ title: 'Beitrag löschen?', text: 'Antworten darauf werden auch gelöscht.', ok: 'Löschen', danger: true })) { try { groupSet(await jsonPost(`/api/community/${id}${G.date ? '?date=' + G.date : ''}`, undefined, 'DELETE')); } catch (err) { toast(errTxt(err)); } } break;
    case 'grpshare': try { await jsonPost('/api/me', { prefs: { shareName: b.checked } }, 'PUT'); await groupLoad(); toast(b.checked ? 'Dein Name erscheint bei deinen Flügen' : 'Deine Flüge zählen ohne Namen'); } catch (err) { toast(errTxt(err)); } break;
    case 'barfold': store.set('barFold', !$('#windBar').classList.contains('folded')); syncWindBar(); break;
    case 'sheetsnap': sheetSnap(SHEET.i >= 2 ? 0 : SHEET.i + 1); break;
    case 'colfold': { const off = !document.body.classList.contains('col-off'); document.body.classList.toggle('col-off', off); store.set('colOff', off); break; }
    case 'topopen': if (SHEET.i > 0) sheetSnap(0); topCompact(false); break;
    case 'route': routeStart(); break;
    case 'intro': showIntro(); break;
    case 'lbflight': lbLoad().then(() => flightForm(id)).catch(err => toast(errTxt(err))); break;
    case 'lbgear': lbLoad().then(() => gearForm(id)).catch(err => toast(errTxt(err))); break;
    case 'lbyear': LB.year = b.dataset.v; LB.all = false; renderBook(); break;
    case 'lball': LB.all = true; renderBook(); break;
    case 'fb': {
      const f = LB.data?.flights.find(x => x.id === id);
      if (!f) break;
      try {
        await lbSave('flight', { ...f, afcVerdict: b.dataset.v }, true);
        const fb = LG().siteFeedback(LB.data.flights)[f.siteId];
        toast(b.dataset.v === 'richtig' ? 'Danke! Gut zu wissen.' : fb?.adj ? `Danke! AFC passt die Bewertung für ${f.siteName} an (${fb.adj > 0 ? '+' : ''}${fb.adj}).` : `Danke! Ab ${LG().FEEDBACK_MIN_N} Rückmeldungen passt AFC die Bewertung für ${f.siteName} an.`);
        rerender(); if (b.dataset.v !== 'richtig') loadPlan();
        rawFetch('/api/me', { cache: 'no-store' }).then(x => x.json()).then(j => { if (j.test) { ME.test = j.test; rerender(); } }).catch(() => {});
      } catch (err) { toast('Nicht gespeichert: ' + errTxt(err)); }
      break;
    }
    case 'camset': camSet(id); break;
    case 'cambig': { const f = $('#camImg'); if (f) store.set('camBig', f.classList.toggle('big')); break; }
    case 'volteset': volteSet(id, b); break;
    case 'landpick': { const m = { ...store.get('landPick', {}) }; m[id] = b.dataset.v; store.set('landPick', m); FOLD.set('land', true); if (S.detailData?.site) renderSite(); break; }
    case 'sort': if (b.dataset.v === 'near') { if (S.pos) { S.sort = 'near'; store.set('sort', 'near'); renderDecide(); } else locateNear(); } else { S.sort = 'best'; store.set('sort', 'best'); renderDecide(); } break;
    case 'watch': toggleWatch(id); break;
    case 'pushon': pushEnable(); break;
    case 'pushoff': pushDisable(); break;
    case 'pushtest': pushTest(); break;
    case 'quickrate': quickRate(id); break;
    case 'qr1': quickOne(b); break;
    case 'flownno': store.set('flownAsk', todayKey()); noflyForm([...S.fav][0]); rerender(); break;
    case 'flownskip': store.set('flownAsk', todayKey()); rerender(); break;
    case 'wlshare': wlShare(); break;
    case 'admwl': ADM.wl = null; admWlLoad(); break;
    case 'admnotice': admNoticeSave(false); break;
    case 'admnoticedel': admNoticeSave(true); break;
    case 'fbskip': store.set('fbSkip', [...store.get('fbSkip', []), id].slice(-50)); rerender(); break;
    case 'lbcsv': lbExport('csv'); break;
    case 'lbjson': lbExport('json'); break;
    case 'lbprint': lbLoad().then(lbPrint).catch(err => toast(errTxt(err))); break;
    case 'lbbackup': {
      try {
        const r = await lbFetch('/api/logbook/backup', { method: 'POST' });
        const j = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(j.error || 'Fehler ' + r.status);
        LB.data.backup = j.backup; renderBook();
        toast(!j.backup.at ? 'Das Flugbuch ist noch leer' : j.backup.cloudError ? 'Auf dem Mac gesichert, iCloud hat nicht geklappt' : 'Flugbuch gesichert');
      } catch (err) { toast('Sicherung fehlgeschlagen: ' + errTxt(err)); }
      break;
    }
    case 'lbcopyflight': { const fid = b.closest('form')?.dataset.id; if (fid) flightForm(null, fid); break; }
    case 'lbdelflight': case 'lbdelgear': {
      const fid = b.closest('form')?.dataset.id, kind = a === 'lbdelflight' ? 'flight' : 'gear';
      if (!fid || !(await ask({ title: kind === 'flight' ? 'Flug löschen?' : 'Ausrüstung löschen?', text: kind === 'flight' ? 'Der Flug wird aus dem Flugbuch entfernt.' : 'Flüge mit diesem Teil bleiben erhalten. Tipp: «Ausgemustert» behält die Stunden.', ok: 'Löschen', danger: true }))) break;
      try { await lbDelete(kind, fid); toast('Gelöscht'); renderBook(); } catch (err) { toast('Nicht gelöscht: ' + errTxt(err)); }
      break;
    }
    case 'airtoggle': { const on = !(airOn('air') || airOn('wild')); store.set('ov', { ...store.get('ov', {}), air: on, wild: on }); syncLayerPanel(); updateAir(); if (on) { mapMsg('Lufträume: rot gesperrt, orange Gefahrengebiet, grün Wildschutz. Antippen für Details.'); setTimeout(() => mapMsg(''), 5000); } else $('#mapSheet').hidden = true; break; }
    case 'update': applyUpdate(); break;
    case 'updskip': store.set('updSkip', ST.data?.update?.latest?.date); renderUpdBanner(); break;
    case 'updcheck': {
      b.disabled = true; b.textContent = 'Suche …';
      try { const r = await fetch('/api/update/check', { method: 'POST', headers: { 'X-AFC-Client': clientId } }); const j = await r.json(); if (ST.data && j.update) ST.data.update = j.update; } catch {}
      store.del('updSkip'); renderUpdBanner(); refreshStatus();
      break;
    }
    case 'btrun': {
      b.disabled = true;
      try { const r = await fetch('/api/backtest', { method: 'POST', headers: { 'X-AFC-Client': clientId } }); const j = await r.json(); if (!r.ok) throw new Error(j.error); if (ST.data) ST.data.backtest = j; toast('Rückblick-Test läuft, dauert einige Minuten'); }
      catch (err) { toast('Nicht gestartet: ' + errTxt(err)); }
      refreshStatus();
      setTimeout(loadStatus, 180000);
      break;
    }
    case 'routeoff': routeOff(); break;
    case 'rtschnitt': openSchnitt(); break;
    case 'snclose': closeDlg($('#snDlg')); break;
    case 'rtmode': case 'rtkind': case 'rtdraw': case 'rtcalc': case 'rtadd': case 'rtdel': case 'rtring': case 'rtgo': case 'rtsave': case 'rtshare': case 'rtexport': case 'rtdl': case 'rtcopy': case 'rtmine': case 'rtload': case 'rtrm': case 'rtsuggest': case 'rtpick': rtAction(a, b); break;
    case 'flugtag': case 'fthome': case 'ftpick': case 'fthere': case 'ftmode': case 'ftics': case 'ftshare': case 'ftroute': case 'ftmorgen': ftAction(a, b); break;
    case 'thermal': { const m = b.dataset.mode; T.modes.has(m) ? T.modes.delete(m) : T.modes.add(m); if (m === 'thermal') { if (T.modes.has('thermal')) T.modes.add('sun'); else T.modes.delete('sun'); }   // Sonne und Schatten gehören zur Thermik und folgen der Tageszeit (Lars 2026-11-26)
      store.set('thermal', [...T.modes]); updateThermal(); break; }
    case 'logdel': { const log = store.get('log', []); log.splice(Number(b.dataset.i), 1); store.set('log', log); renderSettings(); break; }
    case 'export': {
      try {
        const r = await fetch('/api/privacy/export', { headers: { 'X-AFC-Client': clientId } });
        const j = await r.json();
        const blob = new Blob([JSON.stringify({ server: j, lokal: { flugbuch: store.get('log', []), favoriten: [...S.fav] } }, null, 2)], { type: 'application/json' });
        const a2 = document.createElement('a'); a2.href = URL.createObjectURL(blob); a2.download = 'afc-meine-daten.json'; a2.click(); setTimeout(() => URL.revokeObjectURL(a2.href), 2000);
      } catch (err) { toast('Export fehlgeschlagen: ' + errTxt(err)); }
      break;
    }
    case 'wipe': {
      if (!(await ask({ title: 'Daten löschen?', text: 'Gemeldete Flüge («Flug melden») werden gelöscht. Dein Flugbuch, Favoriten und Einstellungen bleiben.', ok: 'Löschen', danger: true }))) break;
      try {
        const r = await fetch('/api/privacy/delete', { method: 'DELETE', headers: { 'X-AFC-Client': clientId } });
        if (!r.ok) throw new Error('Fehler ' + r.status);
        store.del('log'); toast('Daten gelöscht'); renderSettings();
      } catch (err) { toast('Löschen fehlgeschlagen: ' + errTxt(err)); }
      break;
    }
    default: break;
  }
});
document.addEventListener('submit', e => {
  const fid = e.target.id;
  if (['tfStart', 'tfEnable', 'tfRec', 'tfOff'].includes(fid)) { e.preventDefault(); twofaForm(e.target); }
  if (['schSendForm', 'schQuiz', 'schNewForm', 'schSitesForm', 'schClassForm'].includes(fid)) {
    e.preventDefault();
    if (fid === 'schSendForm') schoolSend(e.target);
    if (fid === 'schQuiz') schoolQuiz(e.target);
    if (fid === 'schNewForm') schoolNew(e.target);
    if (fid === 'schSitesForm') schoolSave(e.target, 'sites');
    if (fid === 'schClassForm') schoolSave(e.target, 'name');
    return;
  }
  if (['gateForm', 'profForm', 'quickForm', 'pwForm', 'fbForm', 'noflyForm', 'surveyForm', 'grpForm'].includes(fid) || e.target.classList?.contains('grp-reply')) e.preventDefault();
  if (fid === 'gateForm') gateSubmit(e.target);
  if (fid === 'profForm') saveProfile(e.target);
  if (fid === 'quickForm') saveQuick(e.target);
  if (fid === 'fbForm') sendFeedback(e.target);
  if (fid === 'noflyForm') sendNofly(e.target);
  if (fid === 'grpForm' || e.target.classList?.contains('grp-reply')) groupPost(e.target);
  if (fid === 'surveyForm') sendSurvey(e.target);
  if (fid === 'pwForm') {
    const f = Object.fromEntries(new FormData(e.target)), err = e.target.querySelector('.gate-err');
    jsonPost('/api/me/password', f).then(() => { closeDlg($('#msgDlg')); toast('Passwort geändert'); }).catch(x => { err.textContent = errTxt(x); });
  }
  if (e.target.id === 'pilotForm') { e.preventDefault(); savePilot(e.target); }
  if (e.target.id === 'lbSettings') {
    e.preventDefault();
    const x = Object.fromEntries(new FormData(e.target));
    lbSave('settings', { ...LB.data.settings, flightsBefore: x.flightsBefore, hoursBefore: x.hoursBefore }).then(() => { toast('Gespeichert'); renderBook(); }).catch(err => toast(errTxt(err)));
  }
});
document.addEventListener('change', e => {
  const t = e.target;
  if (t.matches('select[data-cmp]')) {
    const ids = [...document.querySelectorAll('select[data-cmp]')].map(x => x.value).filter(Boolean);
    store.set('cmp', [...new Set(ids)]); openCompare(); return;
  }
  if (t.id === 'lbIgc') { importIgc([...t.files]); t.value = ''; return; }
  if (t.id === 'v3dIgc') { v3dAddIgc([...t.files]); t.value = ''; return; }
  if (t.id === 'photoIn') { setPhoto(t.files[0]); t.value = ''; return; }
  if (t.closest('#fbForm') && t.name === 'kind') { const ta = $('#fbForm textarea'); if (ta) ta.placeholder = FB_KINDS[t.value][1]; return; }
  if (t.closest('#fbForm') && t.name === 'shot') { const l = t.closest('label'); if (l && t.files[0]) l.firstChild.textContent = 'Bild angehängt ✓ '; return; }
  if (t.id === 'lbRestore') { lbRestore(t.files[0]); t.value = ''; return; }
  if (t.closest('#grpForm')) {
    const f = new FormData($('#grpForm'));
    G.form = { kind: f.get('kind'), siteId: f.get('siteId'), date: f.get('date'), text: f.get('text') }; store.set('grpForm', G.form);
    if (t.name === 'kind') { const d = $('#grpForm .grp-date'); if (d) d.hidden = t.value !== 'plan'; }
    return;
  }
  if (t.closest('#pushForm')) {
    const f = new FormData($('#pushForm'));
    store.set('pushPrefs', { good: f.has('good'), foehn: f.has('foehn'), gear: f.has('gear'), health: f.has('health'), review: f.has('review'), group: f.has('group'), replies: f.has('replies'), threshold: Number(f.get('threshold')) || 75 });
    pushSync(); return;
  }
  if (t.matches('#layerPanel input[name="base"]')) setBase(t.value);
  else if (t.matches('#layerPanel input[name="ov"]')) { if (t.value === 'radar') setRadar(t.checked); else if (t.value === 'sat') setSat(t.checked); else if (t.value in OVERLAYS) setOverlay(t.value, t.checked); else { store.set('ov', { ...store.get('ov', {}), [t.value]: t.checked }); if (t.value === 'air' || t.value === 'wild') updateAir(); else if (t.value === 'obst') { updateObst(); if (t.checked && M.map && M.map.getZoom() < OB_MINZOOM) { mapMsg('Kabel und Hindernisse erscheinen ab einer näheren Zoomstufe. Antippen für Höhe und Art.'); setTimeout(() => mapMsg(''), 6000); } } else renderMap(); } }
});
// IGC-Dateien aufs Flugbuch ziehen
document.addEventListener('dragover', e => { if (S.tab === 'book' && e.dataTransfer?.types?.includes('Files')) e.preventDefault(); });
document.addEventListener('drop', e => {
  if (S.tab !== 'book' || !e.dataTransfer?.files?.length) return;
  e.preventDefault();
  importIgc([...e.dataTransfer.files].filter(f => /\.igc$/i.test(f.name)));
});
document.addEventListener('input', e => {
  if (e.target.closest?.('#profForm')) profHint();
  if (e.target.id === 'v3dHour') {
    const v = Number(e.target.value);
    if (V3.playing) { V3.t = v; v3dPlay(false); } else v3dScrub(v);
  }
  if (e.target.id === 'duelScrub') { duelPlay(false); duelShow(Number(e.target.value)); }
  if (e.target.id === 'pvHour') pvScrub(Number(e.target.value));
  if (e.target.id === 'v3dScrub' && V3.fl) { const F = V3.fl; F.drag = true; F.now = F.tA + Number(e.target.value) / 1000 * (F.tB - F.tA); v3dFlightPose(); V3.scene?.invalidate(); }
  if (e.target.id === 'windHour') {
    const v = Number(e.target.value);
    if (FILM.playing || FILM.busy || FILM.starting) { FILM.t = v; filmStop(); }
    const was = W.hour; W.hour = Math.round(v); W.ft = v;
    // stufenlos: ist der Tag geladen, gleiten Wind, Sonne und Ebenen zwischen den Stunden; sonst springt es auf die volle Stunde
    if (W.hour !== was) { clearTimeout(W.lf); W.lf = setTimeout(lfDraw, 200); }   // Volte am Landeplatz nach dem Wind der neuen Stunde
    if (mapBetween()) { FILM.t = v; filmDraw(); if (W.hour !== was && RT.res) { clearTimeout(W.t); W.t = setTimeout(computeRoute, 250); } return; }
    filmPreload();
    $('#windHourT').textContent = `${W.hour} Uhr`; clearTimeout(W.t); W.t = setTimeout(() => { updateWind(); updateThermal(); if (RT.res) computeRoute(); }, 150);
  }
});
document.addEventListener('change', e => { if (e.target.id === 'v3dScrub' && V3.fl) V3.fl.drag = false; });
document.addEventListener('pointerdown', e => { if (e.target.id === 'windHour') filmPreload(); }, { passive: true });
// Scroll = Zeit: Mausrad oder Wischen (hoch/runter) über der Zeitleiste gleitet durch den Tag
document.addEventListener('wheel', e => {
  if (!e.target.closest?.('#v3dBar .v3d-time') || !$('#v3dHour') || V3.fl) return;
  e.preventDefault(); if (V3.playing) v3dPlay(false);
  v3dScrub(V3.t + (Math.abs(e.deltaY) > Math.abs(e.deltaX) ? e.deltaY : e.deltaX) * 0.004);
}, { passive: false });
{ let sw = null;
  document.addEventListener('touchstart', e => { const t = e.target.closest?.('#v3dBar .v3d-time'); sw = t && !e.target.closest('input') && $('#v3dHour') && !V3.fl ? { y: e.touches[0].clientY, x: e.touches[0].clientX, t: V3.t } : null; }, { passive: true });
  document.addEventListener('touchmove', e => { if (!sw) return; const dy = sw.y - e.touches[0].clientY, dx = e.touches[0].clientX - sw.x; if (V3.playing) v3dPlay(false); v3dScrub(sw.t + (Math.abs(dy) > Math.abs(dx) ? dy : dx) / 28); }, { passive: true });
  document.addEventListener('touchend', () => { sw = null; }, { passive: true });
}
$('#v3dDlg')?.addEventListener('close', () => { v3dEnd(); mapTilt(false); miniWake(); });
$('#wcDlg')?.addEventListener('close', () => { wcEnd(); $('#wcDlg').innerHTML = ''; });
$('#splDlg')?.addEventListener('close', () => { splEnd(); $('#splDlg').innerHTML = ''; });
$('#pvDlg')?.addEventListener('close', () => { pvEnd(); $('#pvDlg').innerHTML = ''; miniWake(); });
$('#ffDlg')?.addEventListener('close', () => { const then = FFM.then; FFM.then = null; ffEnd(); $('#ffDlg').innerHTML = ''; then?.(); });
$('#ffDlg')?.addEventListener('change', e => { if (e.target.id === 'ffAuto') { store.set('ffAuto', e.target.checked); toast(e.target.checked ? 'Flugfilm kommt nach jedem IGC-Import' : 'Flugfilm nur noch auf Wunsch (im Flug: «Flugfilm»)'); } });
document.addEventListener('visibilitychange', () => { if (!document.hidden) { miniWake(); SKY.act = Date.now(); } skyWake(); });
// ein Fenster ist zu: das Himmelsbild wacht wieder auf (oder kommt zurück, wenn es der grossen 3D-Ansicht Platz gemacht hat)
document.addEventListener('close', () => setTimeout(() => { if (!SKY.sc && $('#skySlot') && skyOk() && S.tab === 'decide' && ![...document.querySelectorAll('dialog')].some(d => d.open)) skyMount(); else skyWake(); }, 0), true);
$('#siteDlg')?.addEventListener('close', () => { miniEnd(); flowEnd(); $('#siteDlg').classList.remove('flow'); if (FLOW.back) { FLOW.back.cancel(); FLOW.back = null; } });
window.addEventListener('resize', tabMark);
document.addEventListener('keydown', e => {
  if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('tr[data-act="hour"]')) { e.preventDefault(); e.target.click(); }
});
document.addEventListener('visibilitychange', () => { if (!document.hidden && Date.now() - S.loadedAt > 3 * 60000) loadPlan(); });
matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', () => { if (S.theme === 'auto') applyTheme(); });
matchMedia('(min-width: 900px)').addEventListener?.('change', () => { if (S.tab === 'decide') renderLage(); });
