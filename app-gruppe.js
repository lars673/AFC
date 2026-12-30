/* AFC – App, Teil «gruppe» (aus app.js aufgeteilt am 22.12.2026; Ladereihenfolge in index.html). */
'use strict';

/* ------------------------------------------------------------------ Austausch unter den Piloten */
const G = { data: null, date: null, req: null, form: store.get('grpForm', null), view: store.get('grpView', 'pub') || 'pub' };
/** Welche Stufe: 'pub' (alle) oder die Nummer einer eigenen Gruppe/Klasse. */
const grpId = () => (G.view === 'pub' ? null : Number(G.view));
async function groupLoad(date = G.date) {
  if (!ME.user) return null;
  schoolLoad().catch(() => {});
  const q = [date ? 'date=' + date : '', grpId() ? 'grp=' + grpId() : ''].filter(Boolean).join('&');
  const r = await fetch('/api/community' + (q ? '?' + q : ''), { headers: { 'X-AFC-Client': clientId } });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || 'Fehler ' + r.status);
  groupSet(j);
  return j;
}
function groupSet(j) {
  if ((j.grp ?? null) !== grpId()) { if (grpId() && j.grp == null && SC.data && !SC.data.classes.some(c => c.id === grpId())) { G.view = 'pub'; store.set('grpView', 'pub'); } else return; }   // Antwort für eine andere Stufe
  G.data = j; G.date = j.date === j.today ? null : j.date;
  if (S.tab === 'group') { store.set('grpSeen', new Date().toISOString()); renderGroup(); }
  groupDot();
}
/** Punkt am Profil (und dort an der Zeile Gruppe), wenn andere etwas Neues geschrieben haben. */
function groupDot() {
  const seen = store.get('grpSeen', '') || '';
  const fresh = (G.data?.posts || []).some(p => !p.mine && (p.at > seen || p.replies.some(r => !r.mine && r.at > seen)));
  const on = (fresh || schoolUnseen().length > 0) && S.tab !== 'group';
  for (const b of [$('#meBtn'), $('#grpRow')]) b?.classList.toggle('has-new', on);
}
const GRP_ICON = { report: '🪂', plan: '📅', ask: '💬', warn: '⚠️', brief: '🎬' };
/** Bester AFC-Score des Tages für einen Startplatz (aus dem geladenen Plan). */
function afcBestOn(siteId, date) {
  const s = siteById(siteId), i = S.plan?.dates.indexOf(date);
  return s && i >= 0 ? s.days[i]?.best?.score ?? null : null;
}
const dayWord = d => { const t = todayKey(); if (d === t) return 'heute'; const y = new Date(Date.parse(t) - 86400000).toISOString().slice(0, 10), m = new Date(Date.parse(t) + 86400000).toISOString().slice(0, 10); return d === y ? 'gestern' : d === m ? 'morgen' : new Date(d + 'T12:00').toLocaleDateString('de-CH', { weekday: 'long', day: 'numeric', month: 'numeric' }); };
function groupSiteHtml(x, reasons) {
  const afc = afcBestOn(x.siteId, G.data.date);
  const bits = [x.flights ? `${x.flights} ${x.flights === 1 ? 'Flug' : 'Flüge'}` : '', x.rating ? `${stars(Math.round(x.rating))} ${x.rating}` : '', x.km ? `bis ${x.km} km` : '', x.durMin ? `längster ${LG().fmtDur(x.durMin)}` : ''].filter(Boolean).join(' · ');
  const nf = x.noflyN ? `${x.noflyN}× nicht gestartet (${Object.entries(x.nofly).map(([k, n]) => `${esc(reasons[k] || k)}${n > 1 ? ' ' + n + '×' : ''}`).join(', ')})` : '';
  const v = x.verdicts || {}, vt = [v.richtig && `${v.richtig}× passte`, v.streng && `${v.streng}× zu streng`, v.mild && `${v.mild}× zu mild`].filter(Boolean).join(', ');
  return `<button type="button" class="grp-site" data-act="site" data-id="${esc(x.siteId)}">
    <span class="grp-site-main"><b>${esc(x.siteName)}</b><small>${bits || '&nbsp;'}</small>${nf ? `<small class="grp-nf">${nf}</small>` : ''}${vt ? `<small>AFC-Bewertung: ${vt}</small>` : ''}${x.names.length ? `<small>${esc(x.names.join(', '))}${x.pilots > x.names.length ? ` und ${x.pilots - x.names.length} weitere` : ''}</small>` : x.pilots > 1 ? `<small>${x.pilots} Piloten</small>` : ''}</span>
    ${num(afc) ? `<span class="grp-afc"><small>AFC</small>${pill(afc)}</span>` : ''}</button>`;
}
function groupPostHtml(p) {
  const head = `${avatarHtml(p.who, 'grp-av')}<div class="grp-meta"><b>${esc(p.who.name)}</b> <span class="fine">${whenTxt(p.at)}</span>${p.kind ? `<div class="grp-kind">${GRP_ICON[p.kind] || ''} ${esc(G.data.kinds[p.kind] || '')}${p.kind === 'plan' || p.kind === 'brief' ? ` · <b>${esc(dayWord(p.date))}</b>` : p.date && p.date !== p.at.slice(0, 10) ? ` · ${esc(dayWord(p.date))}` : ''}${p.siteId ? ` · <button type="button" class="linkbtn" data-act="site" data-id="${esc(p.siteId)}">${esc(p.siteName || siteById(p.siteId)?.name || p.siteId)}</button>` : p.siteName ? ` · ${esc(p.siteName)}` : ''}</div>` : ''}</div>`;
  const like = p.kind === 'plan' ? (p.liked ? 'Bin dabei ✓' : 'Bin dabei') : (p.liked ? '👍 Gefällt mir' : '👍');
  const reps = p.replies.map(r => `<div class="grp-rep">${avatarHtml(r.who, 'grp-av sm')}<div><b>${esc(r.who.name)}</b> <span class="fine">${whenTxt(r.at)}</span><p>${esc(r.text)}</p>${r.canDel ? `<button type="button" class="linkbtn fine" data-act="grpdel" data-id="${r.id}">löschen</button>` : ''}</div></div>`).join('');
  return `<article class="grp-post grp-${esc(p.kind || 'report')}" id="post-${p.id}"><div class="grp-head">${head}</div><p class="grp-text">${esc(p.text)}</p>
    ${p.kind === 'brief' && p.siteId && siteById(p.siteId) && S.plan?.dates.includes(p.date) ? `<button type="button" class="btn sec brief-btn" data-act="briefpost" data-id="${esc(p.siteId)}" data-d="${esc(p.date)}">${PLAY_SVG} Briefing ansehen</button>` : ''}
    <div class="grp-acts"><button type="button" class="btn sec sm${p.liked ? ' on' : ''}" data-act="grplike" data-id="${p.id}" aria-pressed="${p.liked}">${like}${p.likes ? ` <b>${p.likes}</b>` : ''}</button>${p.canDel ? `<button type="button" class="linkbtn fine" data-act="grpdel" data-id="${p.id}">löschen</button>` : ''}</div>
    ${reps ? `<div class="grp-reps">${reps}</div>` : ''}
    <form class="grp-reply" data-parent="${p.id}"><input type="text" name="text" maxlength="600" placeholder="Antworten …" aria-label="Antwort an ${esc(p.who.name)}"><button class="btn sec sm" type="submit">Senden</button></form></article>`;
}
function groupFormHtml() {
  const f = G.form || {}, kind = f.kind || 'report';
  const all = (S.plan?.sites || []).filter(x => !x.blocked);
  const favs = [...S.fav].map(siteById).filter(Boolean);
  const opts = [...favs, ...all.filter(x => !S.fav.has(x.id)).sort((a, b) => a.name.localeCompare(b.name))];
  const t = todayKey(), dates = Array.from({ length: 7 }, (_, i) => new Date(Date.parse(t) + i * 86400000).toISOString().slice(0, 10));
  return `<form id="grpForm" class="prof-form grp-form">
    <div class="chips" role="radiogroup" aria-label="Art">${Object.entries(G.data.kinds).filter(([k]) => k !== 'brief').map(([k, v]) => `<label class="chip"><input type="radio" name="kind" value="${k}" ${k === kind ? 'checked' : ''}><span>${GRP_ICON[k]} ${esc(v)}</span></label>`).join('')}</div>
    <div class="fld-pair"><label class="fld"><span>Startplatz (freiwillig)</span><select name="siteId"><option value="">–</option>${opts.map(x => `<option value="${esc(x.id)}" ${x.id === f.siteId ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select></label>
    <label class="fld grp-date" ${kind === 'plan' ? '' : 'hidden'}><span>Wann?</span><select name="date">${dates.map(d => `<option value="${d}" ${d === f.date ? 'selected' : ''}>${esc(dayWord(d))}</option>`).join('')}</select></label></div>
    <label class="fld"><span>Text</span><textarea name="text" rows="3" maxlength="600" placeholder="${kind === 'plan' ? 'z.B. Ich gehe morgen um 11 Uhr an den Niesen, wer kommt mit?' : kind === 'warn' ? 'z.B. Am Start Bise mit 35 km/h Böen, wir sind wieder runtergelaufen' : kind === 'ask' ? 'z.B. Wo ging heute Nachmittag die Thermik?' : 'z.B. Super Thermik am Grat bis 2600 m, Landung ruhig'}">${esc(f.text || '')}</textarea></label>
    <p class="gate-err" role="alert"></p>
    <div class="btn-row"><button class="btn" type="submit">Teilen</button></div></form>`;
}
/** In der Startplatz-Ansicht: was die Gruppe heute dort gemeldet hat. */
function groupLineFor(siteId) {
  if (!isToday() || !G.data || G.data.date !== G.data.today) return '';
  const x = G.data.sites.find(v => v.siteId === siteId), n = G.data.posts.filter(p => p.siteId === siteId && (p.date === G.data.today || p.at.slice(0, 10) === G.data.today)).length;
  if (!x && !n) return '';
  const t = [x?.flights ? `${x.flights} ${x.flights === 1 ? 'Flug' : 'Flüge'}${x.rating ? `, ${x.rating} von 5 Sternen` : ''}` : '', x?.noflyN ? `${x.noflyN}× nicht gestartet` : '', n ? `${n} ${n === 1 ? 'Beitrag' : 'Beiträge'}` : ''].filter(Boolean).join(' · ');
  return `<p class="grp-line"><button class="linkbtn" type="button" data-act="tab" data-tab="group">Heute in der Gruppe: ${esc(t)}</button></p>`;
}
/** Oben im Reiter: Öffentlich oder eine eigene Gruppe/Klasse, dazu «+ Gruppe». */
function grpSwitchHtml() {
  const cs = SC.data?.classes || [], unseen = new Set(schoolUnseen().map(b => b.classId));
  return `<nav class="grp-switch" aria-label="Gruppen"><button type="button" class="grp-chip${G.view === 'pub' ? ' on' : ''}" data-act="grpview" data-v="pub" aria-pressed="${G.view === 'pub'}">Alle Piloten</button>
    ${cs.map(c => `<button type="button" class="grp-chip${grpId() === c.id ? ' on' : ''}" data-act="grpview" data-v="${c.id}" aria-pressed="${grpId() === c.id}">${c.kind === 'school' ? '<span class="grp-chip-k" aria-hidden="true">🎓</span>' : ''}${esc(c.name)}${unseen.has(c.id) ? '<i class="grp-chip-dot" aria-label="neues Briefing"></i>' : ''}</button>`).join('')}
    <button type="button" class="grp-chip add" data-act="grpnew" aria-label="Neue Gruppe erstellen">+ Gruppe</button></nav>`;
}
function renderGroup() {
  const el = $('#v-group');
  if (!ME.user) { el.innerHTML = `<div class="panel empty-scene">${sceneSvg(3)}<h3>Fliegt ihr zusammen?</h3><p>Hier siehst du, wer wo fliegen will und wie es am Startplatz war. Dafür braucht es ein Konto: Lars nimmt dich mit einem Einladungslink dazu.</p></div>`; return; }
  const c = grpId() ? SC.data?.classes.find(x => x.id === grpId()) : null;
  if (grpId() && SC.data && !c) { G.view = 'pub'; store.set('grpView', 'pub'); G.data = null; }
  if (!G.data) {
    el.innerHTML = `${SC.data ? grpSwitchHtml() : ''}<div class="warm"><div class="spinner"></div>Austausch wird geladen …</div>`;
    if (!G.req) G.req = groupLoad().catch(err => { el.innerHTML = `<div class="empty">${esc(errTxt(err))}</div>`; }).finally(() => { G.req = null; });
    return;
  }
  const d = G.data, t = d.today, y = new Date(Date.parse(t) - 86400000).toISOString().slice(0, 10);
  const plans = d.posts.filter(p => p.kind === 'plan' && p.date >= t).sort((a, b) => a.date.localeCompare(b.date) || a.at.localeCompare(b.at));
  const feed = d.posts.filter(p => !(p.kind === 'plan' && p.date >= t));
  const top = c ? (c.kind === 'school' ? (c.role === 'teacher' ? schoolTeacherHtml(c) : schoolStudentHtml(c)) : groupOwnHtml(c))
    : `<div class="panel"><div class="grp-top"><h3>${d.date === t ? 'Heute' : d.date === y ? 'Gestern' : esc(dayWord(d.date))} an den Startplätzen</h3>
      <div class="seg" role="group" aria-label="Tag"><button type="button" aria-pressed="${d.date === t}" data-act="grpday" data-v="">Heute</button><button type="button" aria-pressed="${d.date === y}" data-act="grpday" data-v="${y}">Gestern</button></div></div>
      ${d.sites.length ? `<div class="grp-sites">${d.sites.map(x => groupSiteHtml(x, d.reasons)).join('')}</div>` : `<p class="fine" style="margin:0">${d.date === t ? 'Heute hat noch niemand einen Flug oder «nicht gestartet» eingetragen.' : 'An diesem Tag hat niemand etwas eingetragen.'}</p>`}
      <p class="fine" style="margin:8px 0 0">Aus den Flugbüchern und «nicht gestartet» aller ${d.pilots} Piloten. Namen nur von denen, die es erlauben. <label class="grp-share"><input type="checkbox" data-act="grpshare" ${d.shareName ? 'checked' : ''}> Meinen Namen bei meinen Flügen zeigen</label></p></div>`;
  const where = c ? (c.kind === 'school' ? 'in der Klasse' : 'in der Gruppe') : 'mit allen Piloten';
  // Ruhiger (Aufräumen 26.12.): zuerst wer wo fliegen will und wie es an den Startplätzen war, Teilen erst auf Antippen
  el.innerHTML = `${grpSwitchHtml()}
    ${plans.length ? `<div class="panel"><h3>Wer geht fliegen?</h3>${plans.map(groupPostHtml).join('')}</div>` : ''}
    ${top}
    <details class="panel grp-share-box"${G.formOpen || G.form?.text ? ' open' : ''}><summary><h3>Teilen ${esc(where)}</h3></summary>${groupFormHtml()}</details>
    <div class="grp-feed">${feed.length ? feed.map(groupPostHtml).join('') : `<div class="panel"><p class="fine" style="margin:0">${c ? `Noch keine Beiträge ${esc(where)}. Was hier steht, sehen nur die ${c.students + c.teachers.length} Mitglieder.` : 'Noch keine Beiträge. Schreib, wie dein Flug war, wo die Thermik ging oder wann du fliegen gehst.'}</p></div>`}</div>
    <p class="fine" style="text-align:center">${c ? `Nur für Mitglieder von «${esc(c.name)}». ` : 'Für alle Piloten mit einem AFC-Konto. '}Beiträge bleiben 14 Tage sichtbar.</p>`;
  el.querySelector('.grp-share-box')?.addEventListener('toggle', e => { G.formOpen = e.target.open; });
}
/** Kopf einer eigenen Gruppe (Freunde, Verein): wer drin ist, Link zum Einladen. */
function groupOwnHtml(c) {
  const lead = c.role === 'teacher';
  return `<div class="panel sch"><div class="sch-head"><div><span class="sch-kicker">Eigene Gruppe</span><h3>${esc(c.name)}</h3><small>${c.students + c.teachers.length} Mitglieder · erstellt von ${esc(c.teachers.map(x => x.name).join(', '))}</small></div>
    ${lead ? `<button class="btn sec sm" type="button" data-act="schset" data-id="${c.id}" aria-label="Gruppe ${esc(c.name)} verwalten">Gruppe</button>` : `<button class="btn sec sm" type="button" data-act="schleave" data-id="${c.id}">Verlassen</button>`}</div>
    ${lead && !c.students ? `<p class="sch-alert">Noch niemand dabei. <button type="button" class="linkbtn" data-act="schlink" data-id="${c.id}">Gruppen-Link teilen</button></p>` : ''}</div>`;
}
/* ------------------------------------------------------------------ Flugschul-Modus (12.24)
   Fluglehrer: Morgenblick (wo ist es heute für Schüler sicher?), Briefing an die Klasse, sehen wer es gelesen und
   das Quiz gelöst hat. Schüler: Briefing ansehen und ein kurzes Quiz zum Tag. Gerechnet wird mit «Vorsichtig». */
const SC = { data: null, req: null, day: {}, morning: {}, mreq: {}, open: null };
const SCH_V = { go: 'Für Schüler geeignet', check: 'Nur mit Fluglehrer prüfen', no: 'Nicht für Schüler' };
async function schoolLoad() {
  if (!ME.user) return null;
  const j = await rawFetch('/api/schule', { cache: 'no-store' }).then(async r => { const x = await r.json().catch(() => ({})); if (!r.ok) throw new Error(x.error || 'Fehler ' + r.status); return x; });
  schoolSet(j);
  return j;
}
function schoolSet(j) {
  const first = !SC.data;
  SC.data = j;
  // Neues Briefing, noch nicht gesehen: beim Öffnen gleich die Klasse zeigen
  if (first && G.view === 'pub') { const u = schoolUnseen()[0]; if (u) { G.view = String(u.classId); store.set('grpView', G.view); G.data = null; } }
  if (S.tab === 'group' && G.data) renderGroup();
  groupDot();
}
/** Neue Briefings, die ich als Schüler noch nicht geöffnet habe (für den roten Punkt am Reiter). */
const schoolUnseen = () => (SC.data?.classes || []).filter(c => c.role === 'student').flatMap(c => c.briefs).filter(b => !b.seen && b.date >= (SC.data.today || todayKey()));
function grpGo(v) {
  G.view = v == null || v === 'pub' ? 'pub' : String(v); store.set('grpView', G.view);
  G.data = null; G.date = null;
  if (S.tab === 'group') renderGroup(); else setTab('group');
  window.scrollTo({ top: 0, behavior: noMotion() ? 'auto' : 'smooth' });
}
const schDay = date => { const t = todayKey(); return date === t ? 'heute' : dayWord(date); };
const schVcls = k => (k === 'go' ? 'v-go' : k === 'check' ? 'v-check' : 'v-no');
function schHead(c) {
  const who = c.role === 'teacher' ? `${c.students} ${c.students === 1 ? 'Schüler' : 'Schüler'}` : `Fluglehrer: ${c.teachers.map(t => t.name).join(', ')}`;
  return `<div class="sch-head"><div><span class="sch-kicker">${esc(c.school || 'Flugschule')}</span><h3>${esc(c.name)}</h3><small>${esc(who)}</small></div>
    ${c.role === 'teacher' ? `<button class="btn sec sm" type="button" data-act="schset" data-id="${c.id}" aria-label="Klasse ${esc(c.name)} verwalten">Klasse</button>` : ''}</div>`;
}
function schoolStudentHtml(c) {
  const t = todayKey();
  const list = c.briefs.slice().sort((a, b) => (b.date >= t) - (a.date >= t) || (a.date >= t ? a.date.localeCompare(b.date) : b.date.localeCompare(a.date)) || b.at.localeCompare(a.at));
  const card = b => {
    const st = b.quiz ? `<span class="sch-state done">Quiz ${b.quiz.right}/${b.quiz.total}</span>` : b.seen ? '<span class="sch-state">Quiz offen</span>' : '<span class="sch-state new">Neu</span>';
    return `<button type="button" class="sch-brief ${schVcls(b.verdict?.k)}${b.date < t ? ' past' : ''}" data-act="schbrief" data-id="${b.id}">
      <span class="sch-brief-main"><b>${esc(b.siteName)} · ${esc(schDay(b.date))}</b><span class="sch-v">${esc(b.verdict?.label || '')}</span>
      ${b.meet ? `<small>Treffpunkt: ${esc(b.meet)}</small>` : ''}${b.note ? `<small class="sch-note">${esc(b.note)}</small>` : ''}
      <small>Briefing von ${esc(b.teacher.name)} · ${esc(whenTxt(b.at))}</small></span>${st}</button>`;
  };
  return `<div class="panel sch">${schHead(c)}
    ${list.length ? `<div class="sch-briefs">${list.map(card).join('')}</div>` : '<p class="fine" style="margin:0">Noch kein Briefing. Sobald dein Fluglehrer eines schickt, steht es hier und du bekommst eine Mitteilung.</p>'}</div>`;
}
function schoolTeacherHtml(c) {
  const t = todayKey(), dates = S.plan?.dates?.slice(0, 3) || [t];
  const date = SC.day[c.id] && dates.includes(SC.day[c.id]) ? SC.day[c.id] : (new Date().getHours() >= 17 && dates[1] ? dates[1] : dates[0]);
  SC.day[c.id] = date;
  const m = SC.morning[c.id];
  if ((!m || m.date !== date || Date.now() - m.at > 5 * 60000) && !SC.mreq[c.id]) {
    SC.mreq[c.id] = rawFetch(`/api/schule/morgen?class=${c.id}&date=${date}`, { cache: 'no-store' }).then(r => r.json()).then(j => { SC.morning[c.id] = { date, at: Date.now(), data: j }; })
      .catch(() => { SC.morning[c.id] = { date, at: Date.now(), data: { ok: false, error: 'Keine Verbindung' } }; }).finally(() => { SC.mreq[c.id] = null; if (S.tab === 'group') renderGroup(); });
  }
  const md = m?.date === date ? m.data : null;
  const row = s => `<div class="sch-row ${schVcls(s.verdict.k)}"><span class="sch-dot" aria-hidden="true"></span>
      <button type="button" class="sch-row-main" data-act="site" data-id="${esc(s.siteId)}"><b>${esc(s.name)}</b><small><span class="sch-v">${esc(s.verdict.label)}</span>${s.best ? ` · ${s.best.from}–${s.best.to} Uhr` : ''}</small>${s.verdict.why?.[0] && s.verdict.k !== 'go' ? `<small class="sch-why l-${esc(s.verdict.why[0].lvl)}">${esc(s.verdict.why[0].t)}</small>` : ''}</button>
      ${s.sent ? `<button type="button" class="btn sec sm sch-sent" data-act="schbrief" data-id="${s.sent}">Gesendet ✓</button>` : `<button type="button" class="btn sm" data-act="schsend" data-id="${esc(s.siteId)}" data-c="${c.id}" data-d="${esc(date)}">Senden</button>`}</div>`;
  const morning = !md ? '<div class="warm sm"><div class="spinner"></div>Morgenblick wird gerechnet …</div>'
    : !md.ok ? `<p class="fine" style="margin:0">${esc(md.error || 'Gerade nicht verfügbar.')}</p>`
    : `${md.region || md.conf?.level === 'unsicher' ? `<p class="sch-alert">${md.region ? `Lage in der Region: <b>${esc(md.region)}</b>. ` : ''}${md.conf?.level === 'unsicher' ? `Prognose unsicher: ${esc(md.conf.why[0] || '')}.` : ''}</p>` : ''}
      <div class="sch-rows">${md.sites.map(row).join('') || '<p class="fine">Keine Startplätze.</p>'}</div>
      <p class="fine" style="margin:8px 0 0">Gerechnet wie für Schüler (Stufe «Vorsichtig»). ${md.own ? 'Startplätze der Klasse.' : 'Deine Favoriten oder die besten Startplätze.'} <button type="button" class="linkbtn" data-act="schset" data-id="${c.id}" data-v="sites">${md.own ? 'Ändern' : 'Startplätze der Klasse wählen'}</button></p>`;
  const briefs = c.briefs.slice(0, 8).map(b => {
    const st = b.status, pct = st?.total ? Math.round(st.seen / st.total * 100) : 0;
    return `<button type="button" class="sch-sbrief ${schVcls(b.verdict?.k)}" data-act="schbrief" data-id="${b.id}"><span class="sch-sbrief-main"><b>${esc(b.siteName)} · ${esc(schDay(b.date))}</b>
      <small>${st ? `${st.seen} von ${st.total} gesehen · Quiz ${st.quiz}${st.avg != null ? ` (Ø ${st.avg} %)` : ''}` : ''}</small>
      <span class="sch-bar" aria-hidden="true"><i style="width:${pct}%"></i></span></span><span class="sch-go" aria-hidden="true">›</span></button>`;
  }).join('');
  return `<div class="panel sch">${schHead(c)}
    <div class="grp-top sch-mtop"><h4>Wo ist es ${esc(schDay(date))} für Schüler sicher?</h4>
      <div class="seg" role="group" aria-label="Tag">${dates.map(x => `<button type="button" aria-pressed="${x === date}" data-act="schday" data-id="${c.id}" data-v="${x}">${esc(x === t ? 'Heute' : schDay(x).replace(/^./, s => s.toUpperCase()).split(',')[0])}</button>`).join('')}</div></div>
    ${morning}
    ${briefs ? `<h4 class="sch-h4">Gesendete Briefings</h4><div class="sch-sbriefs">${briefs}</div>` : ''}
    ${!c.students ? `<p class="sch-alert">Noch keine Schüler in der Klasse. <button type="button" class="linkbtn" data-act="schlink" data-id="${c.id}">Klassen-Link teilen</button></p>` : ''}</div>`;
}
/* ---- Briefing senden */
function schoolSendDlg(classId, siteId, date) {
  const c = SC.data?.classes.find(x => x.id === Number(classId)), m = SC.morning[classId]?.data, s = m?.sites?.find(x => x.siteId === siteId);
  if (!c || !s) return;
  const sugg = s.verdict.k === 'go' ? 'Wir fliegen. ' : s.verdict.k === 'check' ? 'Wir schauen vor Ort, ob es geht. ' : 'Heute kein Flugtag für euch. ';
  dlg('#msgDlg', `<div class="dlg-in"><div class="dlg-h"><h2 id="msgDlgT">Briefing an ${esc(c.name)}</h2><button class="x-btn" type="button" data-act="closemsg" aria-label="Schliessen">×</button></div>
    <div class="sch-sum ${schVcls(s.verdict.k)}"><b>${esc(s.name)} · ${esc(schDay(date))}</b><span class="sch-v">${esc(s.verdict.label)}</span>${s.best ? `<small>Bestes Fenster ${s.best.from}–${s.best.to} Uhr, Score ${s.best.score} (Vorsichtig)</small>` : ''}
      ${(s.verdict.why || []).map(w => `<small class="sch-why l-${esc(w.lvl)}">${esc(w.t)}</small>`).join('')}</div>
    <form id="schSendForm" class="prof-form" data-c="${c.id}" data-s="${esc(siteId)}" data-d="${esc(date)}">
      <label class="fld"><span>Treffpunkt und Zeit (freiwillig)</span><input type="text" name="meet" maxlength="80" placeholder="z.B. 9:00 Talstation"></label>
      <label class="fld"><span>Nachricht an die Klasse</span><textarea name="note" rows="3" maxlength="500" placeholder="z.B. Material kontrollieren, Funk mitnehmen.">${esc(sugg)}</textarea></label>
      <p class="fine" style="margin:0">${c.students} ${c.students === 1 ? 'Schüler bekommt' : 'Schüler bekommen'} eine Mitteilung und ein kurzes Quiz zum Tag. Du siehst, wer es gelesen hat.</p>
      <p class="gate-err" role="alert"></p>
      <div class="btn-row"><button class="btn sec" type="button" data-act="closemsg">Abbrechen</button><button class="btn" type="submit">An Klasse senden</button></div></form></div>`);
}
async function schoolSend(form) {
  const f = Object.fromEntries(new FormData(form)), err = form.querySelector('.gate-err'), btn = form.querySelector('[type=submit]');
  btn.disabled = true;
  try {
    const j = await jsonPost('/api/schule/brief', { classId: Number(form.dataset.c), siteId: form.dataset.s, date: form.dataset.d, note: f.note, meet: f.meet });
    SC.morning[form.dataset.c] = null; schoolSet(j); closeDlg($('#msgDlg')); toast('Briefing gesendet');
  } catch (e) { err.textContent = 'Nicht gesendet: ' + errTxt(e); btn.disabled = false; }
}
/* ---- Briefing ansehen (Schüler und Fluglehrer) */
const SCH_FACT = r => [
  num(r?.speed) ? ['Wind', `${r.speed} km/h${num(r.dir) ? ' aus ' + dirTxt(r.dir) : ''}`] : null,
  num(r?.gust) ? ['Böen', `${r.gust} km/h`] : null,
  num(r?.cloudBase) || num(r?.cloudMargin) ? ['Wolkenbasis', [num(r.cloudBase) ? basisTxt(r.cloudBase, r.cloud) : '', ueberStart(r.cloudMargin, r.cloud)].filter(Boolean).join(', ')] : null,
  num(r?.thermalTop) && (r.sun ?? 100) >= 80 ? ['Thermik bis', `ca. ${Math.round(r.thermalTop / 100) * 100} m`] : null,
  r?.valley && num(r.valley[0]) ? ['Talwind Landeplatz', `${r.valley[0]} km/h, Böen ${r.valley[1] ?? r.valley[0]}`] : null
].filter(Boolean);
const dirTxt = d => ['Nord', 'Nordost', 'Ost', 'Südost', 'Süd', 'Südwest', 'West', 'Nordwest'][Math.round((((d % 360) + 360) % 360) / 45) % 8];
async function schoolBrief(id) {
  SC.open = Number(id);
  S.panel = 'schbrief';
  dlg('#siteDlg', '<div class="dlg-in"><div class="warm"><div class="spinner"></div>Briefing wird geladen …</div></div>');
  try {
    const j = await rawFetch('/api/schule/brief/' + id, { cache: 'no-store' }).then(async r => { const x = await r.json().catch(() => ({})); if (!r.ok) throw new Error(x.error || 'Fehler ' + r.status); return x; });
    if (SC.open !== Number(id) || !isOpen($('#siteDlg'))) return;
    SC.cur = j;
    dlg('#siteDlg', schoolBriefHtml(j));
    if (j.role === 'student') { const b = SC.data?.classes.flatMap(c => c.briefs).find(x => x.id === Number(id)); if (b && !b.seen) { b.seen = new Date().toISOString(); groupDot(); if (S.tab === 'group') renderGroup(); } }
  } catch (e) { dlg('#siteDlg', `<div class="dlg-in"><div class="dlg-h"><h2>Briefing</h2></div><p>${esc(errTxt(e))}</p></div>`); }
}
function schoolBriefHtml(j) {
  const b = j.brief, s = j.snap, v = s.verdict, r = s.ref;
  const inPlan = S.plan?.dates.includes(b.date) && siteById(b.siteId);
  const changed = j.now?.changed ? `<p class="sch-alert"><b>Die Prognose hat sich seit dem Briefing verändert:</b> jetzt «${esc(j.now.verdict.label)}»${j.now.best ? `, Fenster ${j.now.best.from}–${j.now.best.to} Uhr` : ''}. ${j.role === 'teacher' ? 'Vielleicht ein neues Briefing senden.' : 'Im Zweifel beim Fluglehrer nachfragen.'}</p>` : '';
  const facts = SCH_FACT(r);
  const head = `<div class="dlg-h"><div><span class="sch-kicker">Briefing von ${esc(b.teacher.name)} · ${esc(whenTxt(b.at))}</span><h2 id="siteDlgT">${esc(s.site.name)} · ${esc(schDay(b.date))}</h2></div><button class="x-btn" type="button" data-act="closesite" aria-label="Schliessen">×</button></div>`;
  const verdict = `<div class="sch-verdict ${schVcls(v.k)}"><b>${esc(v.label)}</b>${s.best ? `<span>Bestes Fenster ${s.best.from}–${s.best.to} Uhr · Score ${s.best.score} (Vorsichtig)</span>` : ''}
    <ul>${(v.why || []).map(w => `<li class="l-${esc(w.lvl)}">${esc(w.t)}${num(w.h) ? ` <small>(${w.h} Uhr)</small>` : ''}</li>`).join('')}</ul></div>`;
  const note = b.note || b.meet ? `<div class="sch-msg">${avatarHtml(b.teacher, 'grp-av sm')}<div>${b.meet ? `<p><b>Treffpunkt:</b> ${esc(b.meet)}</p>` : ''}${b.note ? `<p>${esc(b.note)}</p>` : ''}</div></div>` : '';
  const factHtml = facts.length ? `<div class="sch-facts" aria-label="Werte um ${r.h} Uhr">${facts.map(([k, x]) => `<div><span>${esc(k)}</span><b>${esc(x)}</b></div>`).join('')}</div><p class="fine" style="margin:4px 0 0">Werte um ${r.h} Uhr, Stand beim Senden.</p>` : '';
  const acts = inPlan ? `<div class="btn-row" style="justify-content:flex-start;flex-wrap:wrap"><button class="btn sec" type="button" data-act="site" data-id="${esc(b.siteId)}">Startplatz ansehen</button><button type="button" class="btn sec brief-btn" data-act="briefpost" data-id="${esc(b.siteId)}" data-d="${esc(b.date)}">${PLAY_SVG} Briefing-Film</button></div>` : '';
  const foot = '<p class="fine sch-disc">AFC ersetzt nie die Beurteilung durch den Fluglehrer vor Ort. Der Entscheid fällt am Startplatz.</p>';
  return `<div class="dlg-in sch-dlg">${head}${changed}${verdict}${note}${factHtml}${acts}
    ${j.role === 'teacher' ? schoolStatusHtml(j) : schoolQuizHtml(j.quiz, b.id)}${foot}</div>`;
}
function schoolQuizHtml(q, id) {
  if (!q) return '';
  if (q.done) return `<section class="sch-quiz done"><div class="sch-qhead"><h3>Tagesquiz</h3><span class="sch-score">${q.right} von ${q.total} richtig</span></div>
    ${q.qs.map((x, i) => `<div class="sch-q ${x.pick === x.a ? 'ok' : 'bad'}"><p class="sch-qq"><b>${i + 1}.</b> ${esc(x.q)}</p>
      <ul class="sch-res">${x.opts.map((o, k) => `<li class="${k === x.a ? 'right' : k === x.pick ? 'wrong' : ''}">${k === x.a ? '✓' : k === x.pick ? '✗' : ''} ${esc(o)}</li>`).join('')}</ul><p class="sch-qwhy">${esc(x.why)}</p></div>`).join('')}</section>`;
  if (q.preview) return '';
  return `<section class="sch-quiz"><div class="sch-qhead"><h3>Tagesquiz</h3><span class="fine" style="margin:0">${q.qs.length} kurze Fragen zu diesem Tag</span></div>
    <form id="schQuiz" data-id="${id}">${q.qs.map((x, i) => `<fieldset class="sch-q"><legend class="sch-qq"><b>${i + 1}.</b> ${esc(x.q)}</legend>
      ${x.opts.map((o, k) => `<label class="sch-opt"><input type="radio" name="q${i}" value="${k}" required><span>${esc(o)}</span></label>`).join('')}</fieldset>`).join('')}
      <p class="gate-err" role="alert"></p><div class="btn-row"><button class="btn" type="submit">Antworten abschicken</button></div></form></section>`;
}
function schoolStatusHtml(j) {
  const st = j.status, open = st.list.filter(x => !x.seen).length;
  const row = x => `<li class="${x.seen ? 'seen' : 'open'}">${avatarHtml(x, 'grp-av sm')}<span class="sch-sn"><b>${esc(x.name)}</b><small>${x.seen ? 'gesehen ' + esc(whenTxt(x.seen)) : 'noch nicht gesehen'}</small></span>
    <span class="sch-sq">${x.quiz ? `<b>${x.quiz.right}/${x.quiz.total}</b>` : x.seen ? '<small>Quiz offen</small>' : ''}</span></li>`;
  return `<section class="sch-status"><div class="sch-qhead"><h3>Wer hat es gesehen?</h3><span class="sch-score">${st.seen} von ${st.total}</span></div>
    ${st.total ? `<ul class="sch-who">${st.list.map(row).join('')}</ul>` : '<p class="fine">Noch keine Schüler in der Klasse.</p>'}
    ${st.quiz ? `<p class="fine" style="margin:6px 0 0">Quiz gelöst: ${st.quiz} von ${st.total}, im Schnitt ${st.avg} % richtig.</p>` : ''}
    <div class="btn-row" style="justify-content:flex-start;flex-wrap:wrap">${open ? `<button class="btn" type="button" data-act="schremind" data-id="${j.brief.id}">${open === 1 ? 'Eine Person' : open + ' Personen'} erinnern</button>` : ''}
      <button class="btn sec" type="button" data-act="schpreview">Beispiel-Quiz ansehen</button><button class="btn sec danger-t" type="button" data-act="schbdel" data-id="${j.brief.id}">Briefing löschen</button></div>
    <div id="schPrev" hidden>${j.quiz?.qs ? `<p class="fine">So sieht ein Quiz aus. Jeder Schüler bekommt seine eigene Auswahl und Reihenfolge.</p>${j.quiz.qs.map((x, i) => `<div class="sch-q"><p class="sch-qq"><b>${i + 1}.</b> ${esc(x.q)}</p><ul class="sch-res">${x.opts.map((o, k) => `<li class="${k === x.a ? 'right' : ''}">${k === x.a ? '✓' : ''} ${esc(o)}</li>`).join('')}</ul><p class="sch-qwhy">${esc(x.why)}</p></div>`).join('')}` : ''}</div></section>`;
}
async function schoolQuiz(form) {
  const err = form.querySelector('.gate-err'), n = form.querySelectorAll('fieldset').length, f = new FormData(form);
  const answers = Array.from({ length: n }, (_, i) => (f.get('q' + i) == null ? null : Number(f.get('q' + i))));
  if (answers.some(x => x === null)) { err.textContent = 'Bitte alle Fragen beantworten.'; return; }
  form.querySelector('[type=submit]').disabled = true;
  try {
    const j = await jsonPost(`/api/schule/brief/${form.dataset.id}/quiz`, { answers });
    SC.cur.quiz = { done: true, right: j.right, total: j.total, qs: j.qs };
    const sec = form.closest('.sch-quiz');
    sec.outerHTML = schoolQuizHtml(SC.cur.quiz, form.dataset.id);
    const b = SC.data?.classes.flatMap(c => c.briefs).find(x => x.id === Number(form.dataset.id)); if (b) b.quiz = { right: j.right, total: j.total };
    $('#siteDlg .sch-quiz')?.scrollIntoView({ behavior: noMotion() ? 'auto' : 'smooth', block: 'start' });
    toast(j.right === j.total ? 'Alles richtig!' : `${j.right} von ${j.total} richtig. Die Erklärungen stehen bei jeder Frage.`);
    if (S.tab === 'group') renderGroup();
  } catch (e) { err.textContent = errTxt(e); form.querySelector('[type=submit]').disabled = false; }
}
/* ---- Klasse einrichten und verwalten */
function grpNewChoose() {
  dlg('#msgDlg', `<div class="dlg-in"><div class="dlg-h"><h2 id="msgDlgT">Neue Gruppe</h2><button class="x-btn" type="button" data-act="closemsg" aria-label="Schliessen">×</button></div>
    <div class="grp-kinds"><button type="button" class="grp-kind-btn" data-act="schnew" data-v="group"><b>Eigene Gruppe</b><span>Für Freunde, Fluggruppe oder Verein: gemeinsam planen und austauschen, nur unter euch.</span></button>
    <button type="button" class="grp-kind-btn" data-act="schnew" data-v="school"><b>🎓 Flugschul-Klasse</b><span>Morgenblick für Schüler, Briefing an die Klasse, sehen wer es gelesen hat, Tagesquiz.</span></button></div></div>`);
}
function schoolNewDlg(kind = 'school') {
  const g = kind === 'group';
  dlg('#msgDlg', `<div class="dlg-in"><div class="dlg-h"><h2 id="msgDlgT">${g ? 'Eigene Gruppe erstellen' : 'Klasse einrichten'}</h2><button class="x-btn" type="button" data-act="closemsg" aria-label="Schliessen">×</button></div>
    <form id="schNewForm" class="prof-form" data-kind="${kind}"><label class="fld"><span>${g ? 'Name der Gruppe' : 'Name der Klasse'}</span><input type="text" name="name" maxlength="60" required placeholder="${g ? 'z.B. Thermik-Crew Thun' : 'z.B. Grundkurs Frühling 2027'}"></label>
    ${g ? '' : '<label class="fld"><span>Flugschule (freiwillig)</span><input type="text" name="school" maxlength="80" placeholder="z.B. Flugschule Interlaken"></label>'}
    <p class="fine" style="margin:0">${g ? 'Danach bekommst du einen Link für die Gruppe. Wer ein AFC-Konto hat und ihn öffnet, ist dabei. Was ihr hier teilt, sehen nur die Mitglieder.' : 'Danach bekommst du einen Klassen-Link. Wer ihn öffnet, ist in der Klasse. Neue Schüler legen damit gleich ihr Konto an.'}</p>
    <p class="gate-err" role="alert"></p><div class="btn-row"><button class="btn sec" type="button" data-act="closemsg">Abbrechen</button><button class="btn" type="submit">${g ? 'Erstellen' : 'Einrichten'}</button></div></form></div>`);
}
async function schoolNew(form) {
  const f = Object.fromEntries(new FormData(form)), err = form.querySelector('.gate-err');
  try { const j = await jsonPost('/api/schule/class', { ...f, kind: form.dataset.kind }); schoolSet(j); closeDlg($('#msgDlg')); grpGo(j.created); setTimeout(() => schoolLinkDlg(j.created, true), 250); }
  catch (e) { err.textContent = errTxt(e); }
}
const schoolUrl = code => `${location.origin}/?klasse=${code}`;
function schoolLinkDlg(classId, fresh = false) {
  const c = SC.data?.classes.find(x => x.id === Number(classId));
  if (!c?.code) return;
  const g = c.kind === 'group', url = schoolUrl(c.code), text = g ? `Hoi zäme! Hier ist der Link zu unserer Gruppe «${c.name}» in AFC: ${url}` : `Hoi zäme! Hier ist der Link zu unserer Klasse «${c.name}» in AFC. Damit seht ihr meine Briefings und das Tagesquiz: ${url}`;
  SC.share = text;
  dlg('#msgDlg', `<div class="dlg-in"><div class="dlg-h"><h2 id="msgDlgT">${fresh ? (g ? 'Gruppe erstellt' : 'Klasse eingerichtet') : g ? 'Gruppen-Link' : 'Klassen-Link'}</h2><button class="x-btn" type="button" data-act="closemsg" aria-label="Schliessen">×</button></div>
    <p>${g ? `Schick diesen Link deinen Kollegen, zum Beispiel in den WhatsApp-Chat. Wer ein AFC-Konto hat, ist nach einem Tipp dabei (höchstens ${c.max}).` : `Schick diesen Link deinen Schülern, am besten in den Klassenchat. Wer schon ein AFC-Konto hat, ist nach einem Tipp in der Klasse, neue Schüler legen damit ihr Konto an (höchstens ${c.max} Schüler).`}</p>
    <p class="sch-link"><code>${esc(url)}</code></p>
    <div class="btn-row" style="justify-content:flex-start;flex-wrap:wrap">${navigator.share ? '<button class="btn" type="button" data-act="schshare">Teilen …</button>' : ''}<button class="btn ${navigator.share ? 'sec' : ''}" type="button" data-act="schcopy">Text kopieren</button><button class="btn sec" type="button" data-act="closemsg">Fertig</button></div></div>`);
}
function schoolSetHtml(c, focus) {
  const g = c.kind === 'group';
  const sites = new Set(c.sites || []);
  const areas = (S.plan?.areas || []).map(a => ({ a, list: a.sites.map(siteById).filter(s => s && !s.blocked) })).filter(x => x.list.length);
  const members = c.members.map(m => `<li>${avatarHtml(m, 'grp-av sm')}<span class="sch-sn"><b>${esc(m.name)}${m.me ? ' (du)' : ''}</b><small>${m.role === 'teacher' ? (g ? 'Erstellt die Gruppe' : 'Fluglehrer') : g ? 'Mitglied' : 'Schüler'} · zuletzt ${esc(agoTxt(m.lastSeen))}</small></span>${m.role === 'student' ? `<button class="linkbtn" type="button" data-act="schkick" data-id="${esc(m.uid)}" data-c="${c.id}" data-v="${esc(m.name)}">Entfernen</button>` : ''}</li>`).join('');
  return `<div class="dlg-in sch-dlg"><div class="dlg-h"><div><span class="sch-kicker">${g ? 'Eigene Gruppe' : esc(c.school || 'Flugschule')}</span><h2 id="siteDlgT">${esc(c.name)}</h2></div><button class="x-btn" type="button" data-act="closesite" aria-label="Schliessen">×</button></div>
    <section><h3>${g ? 'Kollegen einladen' : 'Schüler einladen'}</h3><p class="fine" style="margin:0 0 8px">${c.students} von höchstens ${c.max} ${g ? 'Mitgliedern' : 'Schülern'}. Neuer Link: der alte gilt dann nicht mehr, wer schon drin ist, bleibt.</p>
      <div class="btn-row" style="justify-content:flex-start;flex-wrap:wrap"><button class="btn" type="button" data-act="schlink" data-id="${c.id}">${g ? 'Gruppen-Link teilen' : 'Klassen-Link teilen'}</button><button class="btn sec" type="button" data-act="schcode" data-id="${c.id}">Neuen Link erstellen</button></div></section>
    ${g ? '' : `<section id="schSites"><h3>Startplätze der Klasse</h3><p class="fine" style="margin:0 0 8px">Diese Startplätze zeigt der Morgenblick. Ohne Auswahl: deine Favoriten, sonst die besten des Tages.</p>
      <form id="schSitesForm" data-c="${c.id}"><div class="sch-sites">${areas.map(x => `<fieldset><legend>${esc(x.a.name)}</legend>${x.list.map(s => `<label class="sch-opt"><input type="checkbox" name="s" value="${esc(s.id)}" ${sites.has(s.id) ? 'checked' : ''}><span>${esc(s.short || s.name)}</span></label>`).join('')}</fieldset>`).join('')}</div>
      <div class="btn-row" style="justify-content:flex-start"><button class="btn" type="submit">Startplätze speichern</button></div></form></section>`}
    <section><h3>Name</h3><form id="schClassForm" class="prof-form" data-c="${c.id}"><div class="fld-pair"><label class="fld"><span>${g ? 'Gruppe' : 'Klasse'}</span><input type="text" name="name" maxlength="60" required value="${esc(c.name)}"></label>${g ? '' : `<label class="fld"><span>Flugschule</span><input type="text" name="school" maxlength="80" value="${esc(c.school || '')}"></label>`}</div>
      <div class="btn-row" style="justify-content:flex-start"><button class="btn sec" type="submit">Speichern</button></div></form></section>
    <section><h3>${g ? 'In der Gruppe' : 'In der Klasse'}</h3><ul class="sch-who">${members}</ul></section>
    <section><div class="btn-row" style="justify-content:flex-start;flex-wrap:wrap">${c.owner ? `<button class="btn sec danger-t" type="button" data-act="schdel" data-id="${c.id}">${g ? 'Gruppe' : 'Klasse'} löschen</button>` : `<button class="btn sec" type="button" data-act="schleave" data-id="${c.id}">${g ? 'Gruppe' : 'Klasse'} verlassen</button>`}</div>
      ${g ? '' : `<p class="fine">Eine zweite Fluglehrerin oder ein zweiter Fluglehrer kommt über denselben Klassen-Link dazu, sobald Lars sie freigeschaltet hat.</p>`}</section></div>`;
}
function schoolSetDlg(id, focus) {
  const c = SC.data?.classes.find(x => x.id === Number(id));
  if (!c) return;
  S.panel = 'schset';
  dlg('#siteDlg', schoolSetHtml(c, focus));
  if (focus === 'sites') setTimeout(() => $('#schSites')?.scrollIntoView({ behavior: noMotion() ? 'auto' : 'smooth', block: 'start' }), 80);
}
async function schoolSave(form, what) {
  const id = form.dataset.c;
  try {
    const body = what === 'sites' ? { sites: [...new FormData(form).getAll('s')] } : Object.fromEntries(new FormData(form));
    const j = await jsonPost('/api/schule/class/' + id, body, 'PUT');
    SC.morning[id] = null; schoolSet(j); toast('Gespeichert');
    if (isOpen($('#siteDlg')) && S.panel === 'schset') dlg('#siteDlg', schoolSetHtml(j.classes.find(x => x.id === Number(id))));
  } catch (e) { toast(errTxt(e)); }
}
/** Klassen-Link geöffnet: angemeldet gleich beitreten (nach einer Rückfrage). */
async function schoolJoinAsk(code, info) {
  if (!ME.user || !info?.ok) return;
  if (info.member) { const c = SC.data?.classes.find(x => x.name === info.name); grpGo(c?.id ?? 'pub'); return; }
  const g = info.kind === 'group';
  const ok = await ask(g ? { title: `Gruppe «${info.name}» beitreten?`, text: `${info.teacher || 'Jemand'} hat dich eingeladen. Beiträge in der Gruppe sehen nur die Mitglieder.`, ok: 'Beitreten', cancel: 'Nein danke' }
    : { title: `Klasse «${info.name}» beitreten?`, text: `${info.teacher ? info.teacher + ' ' : 'Dein Fluglehrer '}${info.school ? '(' + info.school + ') ' : ''}sieht dann, ob du seine Briefings gelesen und das Quiz gelöst hast. Deine Flüge und dein Profil sieht er nicht.`, ok: 'Beitreten', cancel: 'Nein danke' });
  if (!ok) return;
  try { const j = await jsonPost('/api/schule/join', { code }); schoolSet(j); grpGo(j.joined); toast(`Du bist in ${g ? 'der Gruppe' : 'der Klasse'} «${info.name}»`); } catch (e) { toast(errTxt(e)); }
}
async function groupPost(form) {
  const fd = new FormData(form), err = form.querySelector('.gate-err');
  const text = String(fd.get('text') || '').trim();
  if (!text) { if (err) err.textContent = 'Bitte etwas schreiben.'; return; }
  const parent = Number(form.dataset.parent) || undefined, siteId = fd.get('siteId') || null;
  const b = parent ? { text, parent } : { text, kind: fd.get('kind'), siteId, siteName: siteId ? siteById(siteId)?.name : null, date: fd.get('kind') === 'plan' ? fd.get('date') : todayKey() };
  try {
    groupSet(await jsonPost('/api/community', { ...b, grp: parent ? undefined : grpId() || undefined, view: G.date || undefined }));
    if (!parent) { G.form = null; store.set('grpForm', null); toast('Geteilt'); }
  } catch (e) { if (err) err.textContent = 'Nicht gesendet: ' + errTxt(e); else toast('Nicht gesendet: ' + errTxt(e)); }
}
async function sendNofly(form) {
  const fd = new FormData(form), err = form.querySelector('.gate-err');
  if (!fd.get('reason')) { err.textContent = 'Bitte einen Grund antippen.'; return; }
  const site = fd.get('site'), s = siteById(site), h = nowHourToday();
  const score = s && num(h) ? s.days[S.plan.dates.indexOf(todayKey())]?.scores?.[h - S.plan.h0] : null;
  try {
    await jsonPost('/api/feedback', { kind: 'nofly', reason: fd.get('reason'), text: String(fd.get('text') || '').trim(), site, score: num(score) ? score : s?.days[S.plan.dates.indexOf(todayKey())]?.best?.score ?? null, page: S.tab, ver: APP_VER });
    store.set('flownAsk', todayKey()); closeDlg($('#msgDlg')); toast('Danke! Das hilft AFC, solche Tage besser einzuschätzen.'); if (typeof rerender === 'function') rerender();
  } catch (e) { err.textContent = 'Nicht gesendet: ' + errTxt(e); }
}
const SURVEY = [
  ['use', 'Wie oft hast du AFC benutzt?', ['täglich', 'mehrmals pro Woche', 'ab und zu', 'kaum']],
  ['match', 'Wie gut passten die Bewertungen zu deinem Gefühl am Startplatz?', 5],
  ['clear', 'Wie gut verstehst du, warum AFC etwas so bewertet?', 5],
  ['best', 'Was hat dir am meisten geholfen?', 'text'],
  ['miss', 'Was hat gefehlt oder gestört?', 'text'],
  ['keep', 'Würdest du AFC weiter benutzen?', ['ja', 'vielleicht', 'nein']],
  ['nps', 'Wie wahrscheinlich empfiehlst du AFC einem Flugkollegen? (0 = nie, 10 = sicher)', 10]
];
function surveyForm() {
  const scale = (k, n) => `<div class="scale" role="radiogroup">${Array.from({ length: n === 10 ? 11 : n }, (_, i) => n === 10 ? i : i + 1).map(i => `<label><input type="radio" name="${k}" value="${i}"><span>${i}</span></label>`).join('')}</div>`;
  dlg('#msgDlg', `<div class="dlg-in"><div class="dlg-h"><h2 id="msgDlgT">Umfrage zum Testende</h2><button class="x-btn" type="button" data-act="closemsg" aria-label="Schliessen">×</button></div>
    <p style="margin:0">Zwei Minuten, die Lars sehr helfen. Danke!</p>
    <form id="surveyForm" class="prof-form">${SURVEY.map(([k, q, t]) => `<fieldset><legend>${esc(q)}</legend>${t === 'text' ? `<textarea name="${k}" rows="3" maxlength="600"></textarea>` : Array.isArray(t) ? `<div class="chips">${t.map(o => `<label class="chip"><input type="radio" name="${k}" value="${esc(o)}"><span>${esc(o)}</span></label>`).join('')}</div>` : scale(k, t)}</fieldset>`).join('')}
      <p class="gate-err" role="alert"></p>
      <div class="btn-row"><button class="btn sec" type="button" data-act="closemsg">Später</button><button class="btn" type="submit">Senden</button></div></form></div>`);
  $('#msgDlg').classList.add('dlg-big');
  $('#msgDlg').addEventListener('close', () => $('#msgDlg').classList.remove('dlg-big'), { once: true });
}
async function sendSurvey(form) {
  const fd = new FormData(form), answers = {};
  for (const [k, , t] of SURVEY) { const v = fd.get(k); if (v != null && v !== '') answers[k] = typeof t === 'number' ? Number(v) : String(v); }
  if (Object.keys(answers).length < 3) { form.querySelector('.gate-err').textContent = 'Bitte mindestens drei Fragen beantworten.'; return; }
  try { await jsonPost('/api/feedback', { kind: 'survey', answers, ver: APP_VER }); ME.survey = false; closeDlg($('#msgDlg')); toast('Vielen Dank fürs Mitmachen!'); render(); }
  catch (e) { form.querySelector('.gate-err').textContent = errTxt(e); }
}
/** Persönlicher Einladungslink: Kollegen zur Testphase einladen (bis 5, zählt, wer wen gebracht hat). */
const REF = { data: null, busy: false };
function refCard() {
  if (!ME.user || !ME.test) return '';
  if (!REF.data && !REF.busy) { REF.busy = true; rawFetch('/api/me/invite').then(r => r.json()).then(j => { REF.data = j; REF.busy = false; if (S.tab === 'profile') render(); }).catch(() => { REF.busy = false; }); }
  const d = REF.data, i = d?.invite;
  return `<div class="panel ref-card"><h3>Kollegen einladen</h3>
    <p class="fine" style="margin:0 0 8px">Je mehr Piloten testen, desto schneller ist AFC genau. Dein persönlicher Link gilt für ${i ? i.max - i.uses + ' weitere' : 'bis zu 5'} Kollegen.${d?.brought ? ` Du hast schon ${d.brought} gebracht, danke!` : ''}</p>
    <div class="btn-row" style="justify-content:flex-start;flex-wrap:wrap"><button class="btn sec" type="button" data-act="refshare">Link teilen</button><button class="btn sec" type="button" data-act="wlshare">Warteliste teilen</button></div>
    <p class="fine" style="margin:8px 0 0">Die Warteliste ist für alle, die erst zum Launch im Frühling dazukommen. Die ersten 300 bekommen einen Gründerplatz.${WL.data?.brought ? ` Über deinen Link schon ${WL.data.brought} eingetragen.` : ''}</p></div>`;
}
/** Eigener Warteliste-Link (12.22): /start?von=CODE, zählt, wen jemand gebracht hat. */
const WL = { data: null };
async function wlShare() {
  try {
    const j = WL.data = await rawFetch('/api/me/warteliste').then(r => (r.ok ? r.json() : Promise.reject(new Error('Fehler ' + r.status))));
    const url = location.origin + j.path;
    const text = `Hoi! Ich teste AFC, eine App, die für jeden Startplatz zeigt, ob sich ein Flug lohnt und warum. Im Frühling kommt sie in den App Store. Trag dich auf die Warteliste ein, die ersten 300 bekommen einen Gründerplatz: ${url}`;
    if (navigator.share) await navigator.share({ title: 'AFC Warteliste', text }).catch(() => {});
    else { await navigator.clipboard.writeText(text); toast('Link kopiert. Jetzt in WhatsApp einfügen.'); }
    if (S.tab === 'profile') render();
  } catch (err) { toast(errTxt(err)); }
}
async function refShare() {
  try {
    const j = await jsonPost('/api/me/invite', {});
    REF.data = j;
    const url = inviteUrl(j.invite.code, 'invite');
    const text = `Hoi! Ich teste AFC, eine App, die auf einen Blick zeigt, ob sich ein Flugtag lohnt und warum. Mach mit: Link öffnen, Konto anlegen und AFC über Teilen › «Zum Home-Bildschirm» ablegen. ${url}`;
    if (navigator.share) { await navigator.share({ title: 'AFC testen', text }).catch(() => {}); }
    else { await navigator.clipboard.writeText(text); toast('Link kopiert. Jetzt in WhatsApp einfügen.'); }
  } catch (err) { toast(errTxt(err)); }
}
/** Testphase nach Flügen: ruhige Karte mit Fortschritt (Flugbuch und Profil). */
function testCard() {
  const t = ME.test;
  if (!t || !t.parts) return '';
  const part = k => t.parts.find(p => p.k === k) || { have: 0, need: 0 };
  const fl = part('flights'), pi = part('pilots'), dy = part('days');
  const head = t.done ? 'Testphase: Ziel erreicht, vielen Dank!' : `Testphase: ${fl.have} von ${fl.need} bewerteten Flügen`;
  return `<div class="panel test-prog" role="region" aria-label="Fortschritt der Testphase">
    <div class="tp-h"><b>${esc(head)}</b>${t.mine ? `<small>davon ${t.mine} von dir</small>` : ''}</div>
    <div class="tp-bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${t.pct}"><span style="width:${t.pct}%"></span></div>
    <small class="fine">${pi.have} von ${pi.need} Piloten · ${dy.have} von ${dy.need} Flugtagen${t.done ? '' : ' · Nach jedem Flug «richtig», «zu streng» oder «zu mild» antippen'}</small>
  </div>`;
}
const surveyCard = () => (ME.survey ? `<div class="lb-ask survey-card"><div><b>Umfrage zum Testende</b> <span class="fine">Zwei Minuten, sieben Fragen. Damit wird AFC besser.</span></div><div class="lb-ask-btns"><button type="button" class="btn" data-act="survey">Jetzt ausfüllen</button></div></div>` : '');
function dayAskHtml() {
  if (!ME.user || !S.plan?.dates.includes(todayKey())) return '';
  const h = Number(new Date().toLocaleString('en-GB', { hour: '2-digit', hour12: false, timeZone: 'Europe/Zurich' }));
  // schon beantwortet (bewertet, nicht gestartet oder Flug eingetragen): nicht mehr fragen
  if (h < 9 || store.get('flownAsk') === todayKey() || LB.data?.flights?.some(f => f.date === todayKey())) return '';
  return `<div class="panel day-ask"><h3>Warst du heute am Startplatz?</h3>
    <p class="fine" style="margin:0 0 8px">Jeder Tag hilft, auch einer ohne Start.</p>
    <div class="btn-row" style="justify-content:flex-start;flex-wrap:wrap"><button class="btn" type="button" data-act="quickrate">Geflogen: kurz bewerten</button><button class="btn sec" type="button" data-act="nofly">Nicht gestartet</button><button class="btn sec" type="button" data-act="lbflight">Ganzen Flug eintragen</button></div></div>`;
}

/* ---- Admin: Testphase im Überblick */
const ADM = { data: null, tab: 'users' };
async function adminLoad() { ADM.data = await rawFetch('/api/admin/overview').then(r => (r.ok ? r.json() : Promise.reject(new Error('Fehler ' + r.status)))); return ADM.data; }
function testPanel() {
  if (!isAdminMe()) return '';
  const d = ADM.data;
  const open = d ? d.feedback.filter(x => !x.done).length : null;
  return `<div class="panel test-panel"><h3>Testphase</h3>
    ${d ? `<div class="pcard-stats" style="margin-bottom:10px"><div><b>${d.users.length}</b><span>Piloten</span></div><div><b>${open}</b><span>neue Rück­meldungen</span></div><div><b>${d.users.reduce((t, u) => t + u.stats.verdicts, 0)}</b><span>Flüge bewertet</span></div><div><b>${d.errors.reduce((t, x) => t + x.n, 0)}</b><span>App-Fehler</span></div></div>` : '<p class="fine" style="margin:0 0 8px">Lade …</p>'}
    <div class="btn-row" style="justify-content:flex-start;flex-wrap:wrap"><button class="btn" type="button" data-act="invite">Freund einladen</button><button class="btn sec" type="button" data-act="invgroup">Gruppenlink</button><button class="btn sec" type="button" data-act="admin">Übersicht öffnen</button></div></div>`;
}
/** Admin: Testphase nach Flügen, aufgeteilt nach Pilot, Gebiet und Tagestyp. */
function admTestHtml(t) {
  if (!t || !t.parts) return '';
  const tbl = (title, rows) => rows?.length ? `<table class="adm-tp"><tr><th>${title}</th><th>Flüge</th><th>richtig</th><th>zu streng</th><th>zu mild</th></tr>${rows.map(r => `<tr><td>${esc(r.name)}</td><td>${r.n}</td><td>${r.richtig}</td><td>${r.streng}</td><td>${r.mild}</td></tr>`).join('')}</table>` : '';
  return `<h3 class="adm-h">Testphase nach Flügen</h3>
    <div class="pcard-stats" style="margin-bottom:6px">${t.parts.map(p => `<div><b>${p.have}/${p.need}</b><span>${esc(p.label)}${p.ok ? ' ✓' : ''}</span></div>`).join('')}<div><b>${t.nofly}</b><span>nicht gestartet</span></div></div>
    <p class="fine" style="margin:0 0 8px">${t.done ? 'Ziel erreicht. Jetzt kannst du die Abschluss-Umfrage einschalten.' : `Fertig bei ${t.goal.flights} bewerteten Flügen von mindestens ${t.goal.pilots} Piloten an mindestens ${t.goal.days} Tagen. Stand: ${t.pct} %.`}</p>
    ${tbl('Pilot', t.byPilot)}${tbl('Gebiet', t.byArea)}${tbl('Tagestyp', t.byType)}`;
}
const agoTxt = t => (t ? ageTxt(ageMin(t)) || 'gerade eben' : '–');
function adminHtml() {
  const d = ADM.data, t = ADM.tab;
  if (!d) return '<div class="dlg-in"><div class="warm"><div class="spinner"></div>Lade …</div></div>';
  const tabs = [['users', `Piloten ${d.users.length}`], ['use', 'Nutzung'], ['fb', `Meldungen ${d.feedback.filter(x => !x.done).length}`], ['types', 'Typen'], ['learn', 'Gelernt'], ['inv', 'Einladen'], ['wl', 'Warteliste'], ['st', 'Status'], ['bak', 'Sicherung'], ['err', `Fehler ${d.errors.length}`]];
  let body = '';
  const us = d.usage, byUse = d.users.slice().sort((a, b) => (b.days14 ?? 0) - (a.days14 ?? 0) || String(b.lastSeen || '').localeCompare(String(a.lastSeen || '')));
  if (t === 'users') body = `${us ? `<h3 class="adm-h" style="margin-top:0">Wer nutzt AFC?</h3><div class="pcard-stats" style="margin-bottom:6px"><div><b>${us.today}</b><span>heute</span></div><div><b>${us.week}</b><span>letzte 7 Tage</span></div><div><b>${us.month}</b><span>letzte 30 Tage</span></div><div><b>${us.posts7}</b><span>Beiträge in 7 Tagen</span></div></div>
    <p class="fine" style="margin:0 0 10px">Gezählt wird jeder Tag, an dem jemand AFC geöffnet hat${us.since ? ` (seit ${new Date(us.since).toLocaleDateString('de-CH')})` : ''}. Die Liste ist nach Nutzung sortiert.</p>` : ''}
    <div class="adm-users">${byUse.map(u => `<div class="adm-u">${avatarHtml(u)}<div><b>${esc(u.name)}</b>${u.role === 'admin' ? ' <small class="tag">Admin</small>' : u.teacher ? ' <small class="tag">Fluglehrer</small>' : ''}<small>${esc(u.email)} · zuletzt ${esc(agoTxt(u.lastSeen))}${u.days14 != null ? ` · aktiv an ${u.days14} von 14 Tagen` : ''}</small>
      ${u.invitedBy || u.brought ? `<small>${u.invitedBy ? 'Eingeladen von ' + esc(u.invitedBy) : ''}${u.invitedBy && u.brought ? ' · ' : ''}${u.brought ? `hat ${u.brought} ${u.brought === 1 ? 'Kollegen' : 'Kollegen'} gebracht` : ''}</small>` : ''}
      <small>${u.stats.flights} Flüge (${u.stats.logged} im Flugbuch, ${u.stats.igc} IGC) · ${u.stats.verdicts} bewertet · ${u.feedback} Rückmeldungen · ${u.push ? 'Push an' : 'Push aus'}</small>
      ${u.profile.license ? `<small>${esc(LICENSES[u.profile.license] || '')}${u.profile.since ? ', seit ' + u.profile.since : ''}${u.profile.wing ? ' · ' + esc(u.profile.wing) : ''}</small>` : '<small>Profil noch leer</small>'}
      ${u.profile.styles?.length ? `<small>Fliegt: ${esc(u.profile.styles.map(x => d.styles?.[x] || x).join(', '))}</small>` : ''}
      ${u.profile.emergName ? `<small>Notfall: ${esc(u.profile.emergName)} ${esc(u.profile.emergPhone || '')}</small>` : ''}
      ${u.role !== 'admin' ? `<span class="adm-act"><button class="linkbtn" type="button" data-act="admteach" data-id="${esc(u.id)}" data-v="${u.teacher ? '0' : '1'}">${u.teacher ? 'Fluglehrer entziehen' : 'Als Fluglehrer freischalten'}</button>${u.twofa ? `<button class="linkbtn" type="button" data-act="adm2fa" data-id="${esc(u.id)}" data-v="${esc(u.name)}">2FA zurücksetzen</button>` : ''}<button class="linkbtn" type="button" data-act="admreset" data-id="${esc(u.id)}">Passwort-Link</button><button class="linkbtn" type="button" data-act="admdel" data-id="${esc(u.id)}" data-v="${esc(u.name)}">Entfernen</button></span>` : ''}</div></div>`).join('')}</div>
    ${admTestHtml(d.test)}
    <h3 class="adm-h">Wie lag AFC laut den Piloten?</h3><p>${Object.keys(d.verdicts).length ? Object.entries(d.verdicts).map(([k, n]) => `${esc(LG()?.VERDICTS[k] || k)}: <b>${n}</b>`).join(' · ') : 'Noch keine Bewertungen nach Flügen.'}</p>
    <h3 class="adm-h">Abschluss-Umfrage</h3><p class="fine" style="margin:0 0 6px">Eingeschaltet sehen alle Piloten eine kurze Umfrage, bis sie sie ausgefüllt haben.</p>
    <button class="btn sec" type="button" data-act="admsurvey" data-v="${d.survey ? '0' : '1'}">${d.survey ? 'Umfrage ausschalten' : 'Umfrage einschalten'}</button>`;
  if (t === 'fb') body = d.feedback.length ? `<div class="adm-fb">${d.feedback.map(f => `<div class="adm-f${f.done ? ' done' : ''}"><div class="adm-f-h"><span class="tag k-${esc(f.kind)}">${esc(d.kinds[f.kind] || f.kind)}</span><b>${esc(f.who)}</b><small>${esc(whenTxt(f.at))}</small></div>
      ${f.kind === 'nofly' ? `<p><b>${esc(d.reasons[f.reason] || '')}</b>${f.site ? ` am ${esc(siteById(f.site)?.name || f.site)}` : ''}${num(f.score) ? `, AFC sagte ${f.score}` : ''}</p>` : ''}
      ${f.kind === 'survey' ? `<ul class="adm-sv">${Object.entries(f.answers || {}).map(([k, v]) => `<li><small>${esc(SURVEY.find(x => x[0] === k)?.[1] || k)}</small> ${esc(v)}</li>`).join('')}</ul>` : ''}
      ${f.text ? `<p>${esc(f.text)}</p>` : ''}
      <small class="fine">${[f.page && 'Ansicht ' + (TAB_NAMES[f.page] || f.page), f.site && f.kind !== 'nofly' && 'Startplatz ' + (siteById(f.site)?.name || f.site), f.ver && 'Version ' + f.ver, f.device && f.device.replace(/Mozilla\/5\.0 \(|\) AppleWebKit.*$/g, '')].filter(Boolean).map(esc).join(' · ')}</small>
      <span class="adm-act">${f.shot ? `<button class="linkbtn" type="button" data-act="admshot" data-id="${f.id}">Bild ansehen</button>` : ''}<button class="linkbtn" type="button" data-act="admdone" data-id="${f.id}" data-v="${f.done ? 0 : 1}">${f.done ? 'wieder offen' : 'erledigt'}</button></span></div>`).join('')}</div>` : '<p>Noch keine Rückmeldungen.</p>';
  if (t === 'types') {
    const g = d.groups || [], row = x => {
      const v = x.richtig + x.streng + x.mild, nf = Object.entries(x.nofly).sort((a, b) => b[1] - a[1]).slice(0, 3);
      return `<div class="adm-f"><div class="adm-f-h"><b>${esc(x.label)}</b><small>${x.pilots} ${x.pilots === 1 ? 'Pilot' : 'Piloten'} · ${x.flights} Flüge</small></div>
        <p>${v ? `Urteile: richtig <b>${x.richtig}</b> · zu streng <b>${x.streng}</b> · zu mild <b>${x.mild}</b>` : 'Noch keine Urteile nach Flügen.'}</p>
        ${nf.length ? `<small>Nicht gestartet: ${nf.map(([k, n]) => `${esc(d.reasons[k] || k)} ${n}×`).join(', ')}</small>` : ''}
        ${x.feedback ? `<small>${x.feedback} ${x.feedback === 1 ? 'Rückmeldung' : 'Rückmeldungen'}</small>` : ''}</div>`;
    };
    body = `<p class="fine" style="margin:0 0 8px">Was die verschiedenen Pilotentypen sagen. Wer mehrere Flugstile angibt, zählt bei jedem. AFC lernt getrennt nach Stufe: «zu streng» gilt nur für die eigene Stufe und erfahrenere, «zu mild» als Warnung für alle.</p>
      <h3 class="adm-h">Nach Flugstil</h3><div class="adm-fb">${g.filter(x => x.key.startsWith('s:')).map(row).join('') || '<p>Noch keine Angaben.</p>'}</div>
      <h3 class="adm-h">Nach Stufe</h3><div class="adm-fb">${g.filter(x => x.key.startsWith('l:')).map(row).join('') || '<p>Noch keine Angaben.</p>'}</div>`;
  }
  if (t === 'learn') {
    const L = d.learned || [], lvN = { careful: 'Vorsichtig', normal: 'Normal', expert: 'Erfahren' };
    const adjTxt = v => (v > 0 ? `<b style="color:var(--good, #2e9d5b)">+${v}</b>` : v < 0 ? `<b style="color:var(--bad, #d0453b)">${v}</b>` : '<b>0</b>');
    const changed = L.filter(x => Object.values(x.adj).some(v => v)), rest = L.length - changed.length;
    body = `<p class="fine" style="margin:0 0 8px">So passt AFC die Bewertung je Startplatz an, weil Piloten nach dem Flug «lag richtig», «zu streng» oder «zu mild» gesagt oder «nicht gestartet» gemeldet haben. Pro Pilot, Platz und Tag zählt eine Stimme. Ein einzelner Pilot macht höchstens einen Drittel aus, grosszügiger wird ein Platz erst, wenn mindestens 2 Piloten das sagen. Höchstens 4 Punkte grosszügiger oder 8 vorsichtiger.</p>
      ${changed.length ? `<div class="adm-fb">${changed.map(x => `<div class="adm-f"><div class="adm-f-h"><b>${esc(x.name)}</b><small>${x.n} Rückmeldungen von ${x.pilots} ${x.pilots === 1 ? 'Pilot' : 'Piloten'}</small></div>
        <p>${Object.entries(lvN).map(([k, n]) => `${n} ${adjTxt(x.adj[k] ?? 0)}`).join(' · ')}</p>
        <small>richtig ${x.richtig} · zu streng ${x.streng} · zu mild ${x.mild}${x.capped ? ` · ${x.capped} ${x.capped === 1 ? 'Vielflieger' : 'Vielflieger'} auf einen Drittel begrenzt` : ''}</small></div>`).join('')}</div>` : '<p>Die Gruppe hat AFC noch an keinem Platz verändert.</p>'}
      ${rest ? `<p class="fine">An ${rest} weiteren ${rest === 1 ? 'Platz' : 'Plätzen'} sammelt AFC noch Rückmeldungen (ab 3 pro Platz).</p>` : ''}${admZonenHtml()}`;
  }
  if (t === 'bak') {
    const b = d.backup || {};
    body = `<p>Jede Nacht legt AFC auf dem Server eine Kopie der Datenbank ab (die letzten 14). Liegt der Server aber selbst kaputt, wären die weg. Darum zusätzlich eine Kopie bei dir: alle Konten, Flugbücher, die Gruppe und das Gelernte.</p>
      <p class="fine" style="margin:0 0 8px">Letzte Kopie auf dem Server: ${b.nightly ? esc(whenTxt(b.nightly)) : 'noch keine'}<br>Zuletzt heruntergeladen: ${b.last ? `${esc(whenTxt(b.last.at))} ${b.last.by === 'mac' ? 'vom Mac' : 'von dir'} (${b.last.mb} MB)` : 'noch nie'}<br>Mac holt jede Nacht: ${b.hasKey ? (b.mac ? `ja, zuletzt ${esc(whenTxt(b.mac))}` : 'Schlüssel erstellt, aber der Mac hat noch nichts abgeholt') : 'nicht eingerichtet'}</p>
      <div class="btn-row" style="justify-content:flex-start;flex-wrap:wrap"><a class="btn" href="/api/admin/backup" download>Jetzt herunterladen</a><button class="btn sec" type="button" data-act="bakkey">${b.hasKey ? 'Neuer Schlüssel für den Mac' : 'Mac jede Nacht sichern lassen'}</button>${b.hasKey ? '<button class="linkbtn" type="button" data-act="bakkeydel">Mac-Sicherung beenden</button>' : ''}</div>
      <p class="fine">Für den Mac: Schlüssel erstellen, dann im Ordner AFC › tools «AFC Sicherung auf den Mac.command» doppelklicken und Adresse und Schlüssel einfügen. Die Kopien landen in iCloud Drive › AFC-Sicherung › Server (die letzten 30). Zurückspielen geht wie der Umzug.</p>`;
  }
  if (t === 'inv') {
    const now = new Date().toISOString();
    const state = i => i.kind === 'group' || i.kind === 'ref' ? `${i.kind === 'ref' ? 'Persönlicher Link' : 'Gruppenlink'} · ${i.uses} von ${i.max} benutzt · ${i.expires < now ? 'abgelaufen' : i.uses >= i.max ? 'voll' : `offen bis ${new Date(i.expires).toLocaleDateString('de-CH')}`}`
      : `${i.kind === 'reset' ? `Neues Passwort für ${i.forUser || '?'} · ` : ''}${i.usedBy ? `benutzt von ${i.usedBy} ${whenTxt(i.usedAt)}` : i.expires < now ? 'abgelaufen' : `offen bis ${new Date(i.expires).toLocaleDateString('de-CH')}`}`;
    const live = i => i.kind !== 'ref' && i.expires > now && (i.kind === 'group' ? i.uses < i.max : !i.usedBy);
    body = `<p>Jeder Freund bekommt einen eigenen Link (30 Tage, ein Konto). Für mehrere auf einmal: ein Gruppenlink für bis zu 50 Personen (14 Tage).</p><div class="btn-row" style="justify-content:flex-start;flex-wrap:wrap"><button class="btn" type="button" data-act="invite">Neuen Einladungslink erstellen</button><button class="btn sec" type="button" data-act="invgroup">Gruppenlink erstellen</button></div>
    <div class="adm-inv">${d.invites.map(i => `<div class="adm-i"><b>${esc(i.note || (i.kind === 'reset' ? 'Passwort-Link' : i.kind === 'group' ? 'Gruppenlink' : 'Einladung'))}</b><small>${esc(state(i))}</small>
      ${live(i) ? `<span class="adm-act"><button class="linkbtn" type="button" data-act="invshow" data-id="${esc(i.code)}" data-v="${esc(i.kind)}">Link zeigen</button><button class="linkbtn" type="button" data-act="invdel" data-id="${esc(i.code)}">${i.kind === 'group' ? 'Beenden' : 'Löschen'}</button></span>` : ''}</div>`).join('')}</div>`;
  }
  if (t === 'use') body = admUseHtml();
  if (t === 'wl') body = admWlHtml();
  if (t === 'st') body = admStatusHtml(d);
  if (t === 'err') body = d.errors.length ? `<button class="btn sec" type="button" data-act="admerrclear">Liste leeren</button><div class="adm-fb">${d.errors.map(e => `<div class="adm-f"><div class="adm-f-h"><b>${esc(e.msg)}</b><small>${e.n}× · ${esc(e.who)} · ${esc(whenTxt(e.at))}</small></div><small class="fine">${esc([e.src && e.src + ':' + e.line, e.page && 'Ansicht ' + (TAB_NAMES[e.page] || e.page), e.ver && 'Version ' + e.ver].filter(Boolean).join(' · '))}</small>${e.stack ? `<pre class="adm-stack">${esc(e.stack)}</pre>` : ''}</div>`).join('')}</div>` : '<p>Keine App-Fehler gemeldet.</p>';
  return `<div class="dlg-in"><div class="dlg-h"><h2 id="siteDlgT">Testphase</h2><button class="x-btn" type="button" data-act="closesite" aria-label="Schliessen">×</button></div>
    <div class="seg seg-sm adm-tabs" role="tablist">${tabs.map(([k, n]) => `<button type="button" data-act="admtab" data-v="${k}" aria-pressed="${t === k}">${n}</button>`).join('')}</div>
    ${body}</div>`;
}
/* ---- Admin: Status und Mitteilung an alle (13.1) */
function admStatusHtml(d) {
  const n = d.notice;
  return `<p>Öffentliche Statusseite: <a href="/status" target="_blank" rel="noopener">${esc(location.host)}/status</a>. GitHub prüft AFC alle 10 Minuten und schickt dir eine Mail, wenn AFC nicht antwortet.${d.staging ? ' <b>Das hier ist der Testserver.</b>' : ''}</p>
    <h3 class="adm-h">Mitteilung an alle Piloten</h3>
    <p class="fine" style="margin:0 0 8px">Steht oben in der App und auf der Statusseite, zum Beispiel «Heute 20 Uhr kurze Wartung». ${n ? `Jetzt aktiv${n.until ? ' bis ' + esc(whenTxt(n.until)) : ' ohne Ablauf'}.` : 'Gerade keine.'}</p>
    <form id="admNotice" class="adm-notice" style="display:grid;gap:8px">
      <input type="text" name="text" maxlength="200" placeholder="Mitteilung (höchstens 200 Zeichen)" value="${esc(n?.text || '')}">
      <div class="btn-row" style="justify-content:flex-start;flex-wrap:wrap;gap:8px">
        <select name="level" aria-label="Art"><option value="info"${n?.level !== 'warn' ? ' selected' : ''}>Hinweis</option><option value="warn"${n?.level === 'warn' ? ' selected' : ''}>Warnung (rot)</option></select>
        <select name="hours" aria-label="Dauer"><option value="3">3 Stunden</option><option value="12">12 Stunden</option><option value="24" selected>1 Tag</option><option value="72">3 Tage</option><option value="">bis ich sie lösche</option></select>
      </div>
      <div class="btn-row" style="justify-content:flex-start;flex-wrap:wrap"><button class="btn" type="button" data-act="admnotice">Mitteilung zeigen</button>${n ? '<button class="btn sec" type="button" data-act="admnoticedel">Mitteilung löschen</button>' : ''}</div>
    </form>`;
}
async function admNoticeSave(clear) {
  const f = $('#admNotice'), v = clear ? { text: '' } : { text: f.text.value, level: f.level.value, hours: f.hours.value };
  try { await jsonPost('/api/admin/statusmeldung', v, 'PUT'); await adminLoad(); dlg('#siteDlg', adminHtml()); toast(clear || !v.text.trim() ? 'Mitteilung gelöscht' : 'Mitteilung ist jetzt bei allen sichtbar'); loadPlan(); }
  catch (err) { toast(errTxt(err)); }
}
/* ---- Admin: Warteliste (12.22) */
async function admWlLoad() {
  try { ADM.wl = await rawFetch('/api/admin/warteliste').then(r => (r.ok ? r.json() : Promise.reject(new Error('Fehler ' + r.status)))); }
  catch (e) { ADM.wl = { error: errTxt(e) }; }
  if (isOpen($('#siteDlg')) && S.panel === 'admin' && ADM.tab === 'wl') dlg('#siteDlg', adminHtml());
}
function admWlHtml() {
  const w = ADM.wl;
  if (!w) return '<div class="warm"><div class="spinner"></div>Lade …</div>';
  if (w.error) return `<p>${esc(w.error)}</p>`;
  return `<p>Öffentliche Startseite: <a href="/start" target="_blank" rel="noopener">${esc(location.host)}/start</a>. <b>${w.total}</b> eingetragen, davon ${w.schools} Fluglehrer oder Flugschüler. Noch ${w.founderLeft} Gründerplätze frei.</p>
    ${w.byTester.length ? `<p class="fine">Gebracht von: ${w.byTester.map(([n, c]) => `${esc(n)} ${c}`).join(', ')}</p>` : ''}
    <div class="btn-row" style="justify-content:flex-start;flex-wrap:wrap"><a class="btn sec" href="/api/admin/warteliste?csv=1" download>Als Tabelle herunterladen</a><button class="btn sec" type="button" data-act="admwl">Neu laden</button></div>
    <div class="adm-inv">${w.list.slice(0, 100).map(x => `<div class="adm-i"><b>${x.place}. ${esc(x.name || x.email)}</b><small>${esc([x.name ? x.email : '', x.area, x.via && 'über ' + x.via, x.school && 'Schule', whenTxt(x.at)].filter(Boolean).join(' · '))}</small></div>`).join('') || '<p>Noch niemand. Teile den Link oder lass die Tester «Warteliste teilen» nutzen.</p>'}</div>`;
}
/* ---- Admin: Nutzung (welche Reiter und Funktionen wie oft und wie lange) */
const USE_TABS = { ...TAB_NAMES, group: 'Gruppe' };
const USE_DLG = { site: 'Startplatz', compare: 'Vergleichen', week: 'Wochenblick', admin: 'Testphase', msg: 'Hinweis-Fenster' };
const useName = k => (k.startsWith('tab:') ? USE_TABS[k.slice(4)] || k.slice(4) : k.startsWith('dlg:') ? (USE_DLG[k.slice(4)] || k.slice(4)) + ' (Fenster)' : USE_TABS[k] || FEATS[k] || k);
const minTxt = m => (m >= 90 ? `${Math.round(m / 6) / 10} h` : `${Math.round(m)} min`);
/** Admin: Score gegen Messung je Region der Schweiz, auch für Regionen, deren Score noch nicht freigegeben ist. */
function admZonenHtml() {
  const Z = ADM.zonen;
  if (!Z?.length) return '';
  const grenze = z => (z.foehnDefault == null ? '–' : `${z.foehnWarn} hPa${z.foehnWarn < z.foehnDefault ? ` (vorher ${z.foehnDefault})` : ''}`);
  return `<h3 class="adm-h">Score und Messung je Region</h3>
    <p class="fine" style="margin:0 0 8px">AFC hält jeden Morgen und Abend den Score aller Startplätze fest und vergleicht ihn nach dem Flugtag mit den Messstationen und den Urteilen der Piloten, letzte 60 Tage. Verpasste Föhntage senken die Föhngrenze der Region.</p>
    <table class="adm-tp"><tr><th>Region</th><th>Tage</th><th>passt</th><th>gefährlich</th><th>zu streng</th><th>Föhn ab</th></tr>${Z.map(z => `<tr><td>${esc(z.name)}${z.frei ? '' : ' <small>in Prüfung</small>'}</td><td>${z.tage}</td><td>${z.n ? Math.round(z.passt / z.n * 100) + ' %' : '–'}</td><td>${z.gefaehrlich + z.zuMild}</td><td>${z.zuStreng}</td><td>${grenze(z)}</td></tr>`).join('')}</table>`;
}
async function admZonenLoad() {
  try { ADM.zonen = await rawFetch('/api/admin/zonen').then(r => (r.ok ? r.json() : null)).then(j => j?.zonen || []); } catch { ADM.zonen = null; }
  if (isOpen($('#siteDlg')) && S.panel === 'admin' && ADM.tab === 'learn') dlg('#siteDlg', adminHtml());
}
async function admUseLoad() {
  ADM.useDays ??= 7;
  try {
    ADM.use = await rawFetch(`/api/admin/usage?days=${ADM.useDays}${ADM.useMe ? '&admin=1' : ''}`).then(r => (r.ok ? r.json() : Promise.reject(new Error('Fehler ' + r.status))));
  } catch (e) { ADM.use = { error: errTxt(e) }; }
  if (isOpen($('#siteDlg')) && S.panel === 'admin' && ADM.tab === 'use') dlg('#siteDlg', adminHtml());
}
function admUseHtml() {
  const u = ADM.use;
  const ctl = `<div class="use-ctl"><div class="seg seg-sm" role="group" aria-label="Zeitraum">${[[7, '7 Tage'], [30, '30 Tage'], [90, '90 Tage']].map(([n, l]) => `<button type="button" data-act="admusedays" data-v="${n}" aria-pressed="${(ADM.useDays ?? 7) === n}">${l}</button>`).join('')}</div>
    <label class="use-me"><input type="checkbox" data-act="admuseme" ${ADM.useMe ? 'checked' : ''}> mich mitzählen</label></div>`;
  if (!u) return ctl + '<div class="warm"><div class="spinner"></div>Lade …</div>';
  if (u.error) return ctl + `<p>${esc(u.error)}</p>`;
  if (!u.since) return ctl + '<p>Noch keine Messwerte. Sobald die Piloten die neue Version öffnen, füllt sich diese Seite.</p>';
  const bars = (list, val, txt, max = Math.max(1, ...list.map(val))) => `<div class="use-bars">${list.map(x => `<div class="use-row"><span class="use-l">${esc(useName(x.key))}</span><span class="use-b"><i style="width:${Math.max(2, Math.round(val(x) / max * 100))}%"></i></span><span class="use-v">${txt(x)}</span></div>`).join('')}</div>`;
  const pil = n => `${n} ${n === 1 ? 'Pilot' : 'Piloten'}`;
  const allSecs = u.tabs.reduce((t, x) => t + x.secs, 0) || 1;
  const usedFeat = new Set(u.feats.map(x => x.key)), never = Object.keys(FEATS).filter(k => !usedFeat.has(k));
  const maxD = Math.max(1, ...u.daily.map(x => x.pilots));
  const f = u.flow || {}, fl = k => f[k]?.pilots ?? 0;
  const funnel = fl('intro1') ? `<h3 class="adm-h">Erster Start</h3><div class="use-funnel">${[['intro1', 'Einführung gesehen'], ['intro3', 'bis Schritt 3'], ['quick-open', '«Kurz einrichten» geöffnet'], ['quick-done', 'eingerichtet']].map(([k, l]) => `<div><b>${fl(k)}</b><span>${l}</span></div>`).join('')}</div>${fl('intro-skip') ? `<p class="fine" style="margin:4px 0 0">${pil(fl('intro-skip'))} ${fl('intro-skip') === 1 ? 'hat' : 'haben'} die Einführung übersprungen.</p>` : ''}` : '';
  const exits = u.exits.reduce((t, x) => t + x.n, 0);
  return `${ctl}
    <div class="pcard-stats" style="margin:10px 0 6px"><div><b>${u.pilots}</b><span>aktive Piloten</span></div><div><b>${u.sessions}</b><span>Besuche</span></div><div><b>${minTxt(u.avgMin)}</b><span>pro Besuch</span></div><div><b>${minTxt(u.mins)}</b><span>total</span></div></div>
    <div class="use-days" aria-label="Piloten pro Tag">${u.daily.map(x => `<i title="${new Date(x.day).toLocaleDateString('de-CH')}: ${pil(x.pilots)}, ${x.mins} min" style="height:${x.pilots ? Math.max(8, Math.round(x.pilots / maxD * 100)) : 2}%"></i>`).join('')}</div>
    <p class="fine" style="margin:2px 0 10px">Piloten pro Tag${u.daily.length ? `, ${new Date(u.from).toLocaleDateString('de-CH')} bis heute` : ''}. Gemessen seit ${new Date(u.since).toLocaleDateString('de-CH')}.</p>
    <h3 class="adm-h">Wo die Zeit hingeht</h3>
    ${u.tabs.length ? bars(u.tabs, x => x.secs, x => `${Math.round(x.secs / allSecs * 100)} % · ${pil(x.pilots)}`) : '<p>Noch nichts.</p>'}
    <h3 class="adm-h">Welche Funktionen</h3>
    ${u.feats.length ? bars(u.feats, x => x.pilots, x => `${pil(x.pilots)} · ${x.n}×`) : '<p>Noch keine Funktion benutzt.</p>'}
    ${never.length ? `<p class="fine" style="margin:6px 0 0">Von niemandem benutzt:</p><div class="chips use-never">${never.map(k => `<span class="chip">${esc(FEATS[k])}</span>`).join('')}</div>` : ''}
    ${funnel}
    ${(u.speed || []).length ? `<h3 class="adm-h">Ladezeit auf den Geräten</h3><div class="adm-fb">${u.speed.map(x => { const n = x.u1 + x.u3 + x.o3; return `<div class="adm-f"><div class="adm-f-h"><b>${esc(SPEED_NAMES[x.view] || x.view)}</b><small>${n}× geöffnet</small></div><small>${SPEED_RUCK(x.view) ? `${Math.round(x.u1 / n * 100)} % flüssig · ${Math.round(x.u3 / n * 100)} % leicht ruckelig · ${Math.round(x.o3 / n * 100)} % ruckelt` : SPEED_TAP(x.view) ? `${Math.round(x.u1 / n * 100)} % unter 0,1 s · ${Math.round(x.u3 / n * 100)} % 0,1–0,3 s · ${Math.round(x.o3 / n * 100)} % über 0,3 s` : `${Math.round(x.u1 / n * 100)} % unter 1 s · ${Math.round(x.u3 / n * 100)} % 1–3 s · ${Math.round(x.o3 / n * 100)} % über 3 s`}</small></div>`; }).join('')}</div><p class="fine" style="margin:4px 0 0">Ziel: alles, was man öffnet, unter 1 Sekunde, jeder Fingertipp unter 0,1 Sekunden, nichts ruckelt.</p>` : ''}
    ${exits ? `<h3 class="adm-h">Hier schliessen sie die App</h3>${bars(u.exits.slice(0, 6), x => x.n, x => `${Math.round(x.n / exits * 100)} %`)}<p class="fine" style="margin:4px 0 0">Gezählt, wenn jemand mehr als 5 Minuten weg war. Viel «Entscheid» heisst meist: Antwort gefunden. Ein Fenster weit oben kann heissen, dass dort etwas nicht klar ist.</p>` : ''}
    <h3 class="adm-h">Pro Pilot</h3>
    <div class="adm-fb">${u.perPilot.map(p => `<div class="adm-f"><div class="adm-f-h"><b>${esc(p.name)}</b><small>${p.days} ${p.days === 1 ? 'Tag' : 'Tage'} · ${p.sessions} Besuche · ${minTxt(p.mins)}</small></div>
      ${p.tabs.length ? `<small>Meist in: ${p.tabs.map(x => `${esc(useName(x.key))} ${minTxt(x.v / 60)}`).join(', ')}</small>` : ''}
      ${p.feats.length ? `<small>Benutzt: ${p.feats.map(x => `${esc(useName(x.key))} ${x.v}×`).join(', ')}</small>` : ''}</div>`).join('') || '<p>Noch niemand.</p>'}</div>
    ${u.dropped.length ? `<h3 class="adm-h">Seit über 7 Tagen nicht mehr da</h3><div class="adm-fb">${u.dropped.map(p => `<div class="adm-f"><div class="adm-f-h"><b>${esc(p.name)}</b><small>${p.last ? `zuletzt ${new Date(p.last).toLocaleDateString('de-CH')} · vorher an ${p.days} ${p.days === 1 ? 'Tag' : 'Tagen'}` : 'noch nie geöffnet'}</small></div></div>`).join('')}</div><p class="fine" style="margin:4px 0 0">Ein kurzes Nachfragen bringt hier oft mehr als jede neue Funktion.</p>` : ''}
    <p class="fine" style="margin-top:12px">Gemessen werden nur Zähler pro Pilot und Tag (welcher Reiter wie lange, welche Funktion wie oft), auf dem eigenen Server, ohne fremde Dienste. Nach ${120} Tagen wird gelöscht.</p>`;
}
async function openAdmin(tab) {
  if (tab) ADM.tab = tab;
  S.panel = 'admin';
  dlg('#siteDlg', adminHtml());
  if (ADM.tab === 'use') admUseLoad();
  if (ADM.tab === 'learn') admZonenLoad();
  try { await adminLoad(); if (isOpen($('#siteDlg')) && S.panel === 'admin') dlg('#siteDlg', adminHtml()); } catch (e) { toast(errTxt(e)); }
}
const inviteUrl = (code, kind) => `${location.origin}/?${kind === 'reset' ? 'reset' : 'invite'}=${code}`;
function inviteShow(code, kind = 'invite', note = '', max = 0, expires = '') {
  const url = inviteUrl(code, kind);
  // Im Internet gehostet braucht niemand mehr Tailscale
  const hosted = !!(ST.data?.update?.hosted || ST.data?.hosted);
  const how = hosted ? 'Öffne diesen Link auf dem Handy, wähle ein Passwort und lege AFC über Teilen › «Zum Home-Bildschirm» ab' : 'Zuerst Tailscale einrichten (siehe Anleitung), dann diesen Link auf dem Handy öffnen';
  const until = expires ? new Date(expires).toLocaleDateString('de-CH') : '';
  const text = kind === 'reset' ? `Hier kannst du dein AFC-Passwort neu setzen (gilt 3 Tage): ${url}`
    : kind === 'group' ? `Hoi zäme! Hier ist die Einladung zur AFC-Testphase${note ? ' für ' + note : ''}. ${how}: ${url}  (gilt für ${max} Personen${until ? ' bis ' + until : ''})`
    : `Hoi${note ? ' ' + note : ''}! Hier ist deine Einladung zur AFC-Testphase. ${how}: ${url}`;
  const once = kind === 'group' ? `Er gilt für ${max} Personen${until ? ' bis ' + esc(until) : ''}. Jeder legt damit sein eigenes Konto an.` : 'Er funktioniert nur einmal.';
  dlg('#msgDlg', `<div class="dlg-in"><h2 id="msgDlgT" style="font:700 24px var(--f-num)">${kind === 'reset' ? 'Link für ein neues Passwort' : kind === 'group' ? 'Gruppenlink' + (note ? ' für ' + esc(note) : '') : 'Einladung' + (note ? ' für ' + esc(note) : '')}</h2>
    <p>Schick diesen Link ${kind === 'reset' || hosted ? '' : 'zusammen mit der Anleitung '}per WhatsApp oder SMS${kind === 'group' ? ', gern in den Gruppenchat' : ''}. ${once}</p>
    <p class="inv-url"><code>${esc(url)}</code></p>
    <div class="btn-row" style="justify-content:flex-start;flex-wrap:wrap">${navigator.share ? '<button class="btn" type="button" data-act="invshare">Teilen …</button>' : ''}<button class="btn ${navigator.share ? 'sec' : ''}" type="button" data-act="invcopy">Text kopieren</button><button class="btn sec" type="button" data-act="closemsg">Fertig</button></div></div>`);
  ADM.share = { text, url };
}
/** Schlüssel für die nächtliche Sicherung auf dem Mac: wird nur einmal gezeigt. */
async function backupKey() {
  try {
    const j = await jsonPost('/api/admin/backup/key');
    const text = `Adresse: ${location.origin}\nSchlüssel: ${j.key}`;
    dlg('#msgDlg', `<div class="dlg-in"><h2 id="msgDlgT" style="font:700 24px var(--f-num)">Schlüssel für den Mac</h2>
      <p>Auf dem Mac im Ordner AFC › tools «AFC Sicherung auf den Mac.command» doppelklicken und diese zwei Zeilen einfügen. Der Schlüssel wird nur jetzt gezeigt. Ein früherer Schlüssel gilt ab sofort nicht mehr.</p>
      <p class="inv-url"><code>${esc(location.origin)}</code></p><p class="inv-url"><code>${esc(j.key)}</code></p>
      <div class="btn-row" style="justify-content:flex-start;flex-wrap:wrap"><button class="btn" type="button" data-act="invcopy">Kopieren</button><button class="btn sec" type="button" data-act="closemsg">Fertig</button></div></div>`);
    ADM.share = { text, url: location.origin, toast: 'Kopiert. Jetzt im Mac-Fenster einfügen.' };
    adminLoad().then(() => { if (S.panel === 'admin' && isOpen($('#siteDlg'))) dlg('#siteDlg', adminHtml()); }).catch(() => {});
  } catch (e) { toast(errTxt(e)); }
}
async function groupInviteCreate() {
  const n = prompt('Für wie viele Personen soll der Gruppenlink gelten? (2 bis 50)', '13');
  if (n === null) return;
  const max = Math.round(Number(n));
  if (!(max >= 2 && max <= 50)) { toast('Bitte eine Zahl von 2 bis 50 eingeben'); return; }
  const note = prompt('Name der Gruppe (nur für deine Übersicht, z. B. «Fliegerclub»)', '') ?? '';
  try {
    const j = await jsonPost('/api/admin/invite', { kind: 'group', max, note: note.trim() });
    inviteShow(j.code, 'group', note.trim(), j.max, j.expires);
    adminLoad().then(() => { if (S.panel === 'admin' && isOpen($('#siteDlg'))) dlg('#siteDlg', adminHtml()); if (S.tab === 'profile') renderProfile(); }).catch(() => {});
  } catch (e) { toast(errTxt(e)); }
}
async function inviteCreate() {
  const note = prompt('Für wen ist die Einladung? (Vorname, nur für deine Übersicht)');
  if (note === null) return;
  try { const j = await jsonPost('/api/admin/invite', { note: note.trim() }); inviteShow(j.code, 'invite', note.trim()); adminLoad().then(() => { if (S.panel === 'admin' && isOpen($('#siteDlg'))) dlg('#siteDlg', adminHtml()); if (S.tab === 'profile') renderProfile(); }).catch(() => {}); }
  catch (e) { toast(errTxt(e)); }
}
