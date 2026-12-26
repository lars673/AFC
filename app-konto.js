/* AFC – App, Teil «konto» (aus app.js aufgeteilt am 22.12.2026; Ladereihenfolge in index.html). */
'use strict';

/* ---------------------------------------------------------------- Konten (Testphase) */
// Der Mac kennt die Piloten. Ohne Konto auf dem Mac (alter Betrieb) läuft alles wie bisher ohne Anmeldung.
const ME = { state: null, user: store.get('me')?.user || null, profile: store.get('me')?.profile || {}, prefs: {}, stats: store.get('me')?.stats || null, go: !!store.get('me')?.go, survey: false, gate: null };
const isAdminMe = () => ME.user?.role === 'admin';
const jsonPost = (url, body, method = 'POST') => rawFetch(url, { method, headers: { 'Content-Type': 'application/json', 'X-AFC-Client': clientId }, body: body === undefined ? undefined : JSON.stringify(body) })
  .then(async r => { const j = await r.json().catch(() => ({})); if (!r.ok) throw Object.assign(new Error(j.error || 'Fehler ' + r.status), { data: j }); return j; });
const PERSONAL = ['fav', 'level', 'levelManual', 'pilot', 'det', 'log', 'fbSkip', 'me', 'cmp', 'pushSig', 'logMigrated', 'open', 'grpForm', 'grpSeen', 'goOk'];
const initials = n => String(n || '').trim().split(/\s+/).map(w => w[0] || '').join('').slice(0, 2).toUpperCase();
const PERSON_SVG = '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><circle cx="12" cy="9" r="4" fill="none" stroke="currentColor" stroke-width="2"/><path d="M5 20c1-3.5 3.7-5 7-5s6 1.5 7 5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';
function avatarHtml(u, cls = '') {
  return `<span class="av ${cls}" aria-hidden="true">${u?.photo ? `<img src="${esc(u.photo)}" alt="" loading="lazy">` : u?.name ? esc(initials(u.name)) : PERSON_SVG}</span>`;
}
function renderMe() {
  const b = $('#meBtn');
  if (b) { b.innerHTML = avatarHtml(ME.user); b.setAttribute('aria-label', ME.user ? `Mein Profil (${ME.user.name})` : 'Mein Profil'); }
  const f = $('#fbBtn'); if (f) f.hidden = !ME.user;
  goTab();
}
function setMe(j) {
  ME.user = j.user; ME.twofa = j.twofa || null; ME.profile = j.profile || {}; ME.prefs = j.prefs || {}; ME.stats = j.stats || null; ME.survey = !!j.survey; ME.test = j.test || null; ME.schule = j.schule || null; applySrc(j.src);
  ME.goOk = j.goOk || null; ME.go = !!j.go; ME.sms = !!j.sms;
  if (!ME.goOk && j.user && store.get('goOk')?.v === GO_OK_VER) setGoOk();   // ohne Empfang bestätigt: jetzt nachtragen
  if (j.terms?.due) termsPrompt(j.terms.v);
  store.set('me', { user: ME.user, profile: ME.profile, stats: ME.stats, go: ME.go });
  renderMe();
}
// Nutzungsbedingungen: wer die aktuelle Fassung noch nicht angenommen hat (bestehende Konten), sieht vor der App einmal diese Seite.
// Ohne «Akzeptieren» geht es nicht weiter; Lesen öffnet die Bedingungen in einem neuen Fenster, Abmelden bleibt möglich.
function termsPrompt(v) {
  if (ME.gate) return;
  for (const d of document.querySelectorAll('dialog[open]')) d.close();   // nichts liegt über der Annahme
  showGate('terms', { v });
}
const prefsLocal = () => ({ fav: [...S.fav], level: S.level, levelManual: !!store.get('levelManual'), pilot: store.get('pilot', null), lang: store.get('lang') || window.AFCI18N?.lang || 'de' });
let prefT = null;
store.changed = () => {
  if (!ME.user || ME.applying) return;
  clearTimeout(prefT);
  prefT = setTimeout(() => jsonPost('/api/me', { prefs: prefsLocal() }, 'PUT').then(j => { ME.stats = j.stats; }).catch(() => {}), 700);
};
/** Einstellungen vom Mac übernehmen; beim ersten Mal die Einstellungen dieses Geräts hochladen. */
function applyServerPrefs(j) {
  if (!j.prefsSet) { store.changed(); return; }
  const p = j.prefs;
  ME.applying = true;
  try {
    S.fav = new Set(p.fav || []); store.set('fav', [...S.fav]);
    if (p.pilot) store.set('pilot', p.pilot); else store.del('pilot');
    if (p.levelManual) store.set('levelManual', true); else store.del('levelManual');
    if (p.level) { S.level = p.level; store.set('level', p.level); }
  } finally { ME.applying = false; }
  // Sprache aus dem Konto (auf einem anderen Gerät gewählt): übernehmen und neu laden
  if (p.lang && window.AFCI18N && p.lang !== AFCI18N.lang && !store.get('lang')) { store.set('lang', p.lang); AFCI18N.setLang(p.lang); }
}
/** Beim Start: angemeldet? Einladung im Link? Ohne Verbindung mit dem gespeicherten Stand weiter. */
async function authInit() {
  const q = new URLSearchParams(location.search), code = q.get('invite') || q.get('reset'), klasse = q.get('klasse');
  const ctl = new AbortController(), to = setTimeout(() => ctl.abort(), 5000);
  // Wer schon angemeldet war: das eigene Konto gleichzeitig anfragen statt nacheinander (spart eine Netzrunde)
  const meP = ME.user && !code && !klasse ? rawFetch('/api/me', { cache: 'no-store' }).then(x => (x.ok ? x.json() : null)).catch(() => null) : null;
  try {
    const r = await rawFetch('/api/auth/state' + (code ? '?invite=' + encodeURIComponent(code) : klasse ? '?klasse=' + encodeURIComponent(klasse) : ''), { cache: 'no-store', signal: ctl.signal });
    const st = await r.json();
    ME.state = st;
    // Klassen-Link ohne Anmeldung: Konto anlegen (oder anmelden und danach beitreten)
    if (klasse && st.auth && !st.user) {
      applySrc(st.src);
      if (st.klasse?.ok && !st.klasse.full) { store.set('klasse', klasse); showGate('register', { klasse, name: st.klasse.teacher, klasseName: st.klasse.name, school: st.klasse.school }); return false; }
      history.replaceState(null, '', '/');
      showGate('login', { msg: st.klasse?.full ? 'Diese Klasse ist voll. Bitte den Fluglehrer fragen.' : 'Dieser Klassen-Link ist nicht mehr gültig. Bitte den Fluglehrer um einen neuen.' }); return false;
    }
    if (code) {
      applySrc(st.src);
      if (st.invite?.ok) { showGate(st.invite.kind === 'reset' ? 'reset' : 'register', { code, name: st.invite.name }); return false; }
      history.replaceState(null, '', '/');
      if (st.auth && !st.user) { showGate('login', { msg: 'Dieser Link ist nicht mehr gültig oder wurde schon benutzt. Hast du schon ein Konto? Dann hier anmelden. Sonst bitte Lars um einen neuen Link.' }); return false; }
    }
    if (st.auth && !st.user) { for (const k of PERSONAL) store.del(k); ME.user = null; showGate('login'); return false; }
    if (!st.auth) { ME.user = null; ME.go = true; store.del('me'); renderMe(); return true; }   // ohne Konten (eigener Server): alles an
    const j = (await meP) || await rawFetch('/api/me', { cache: 'no-store' }).then(x => x.json());
    setMe(j); applyServerPrefs(j);
    return true;
  } catch { renderMe(); return true; }   // kein Empfang: mit dem gespeicherten Stand weiter
  finally { clearTimeout(to); }
}

/* ---- Anmeldung, Einladung, neues Passwort, erstes Konto */
function gateHtml(mode, o) {
  const pw = (name, ac, label = 'Passwort') => `<label class="fld"><span>${label}</span><span class="pw-wrap"><input type="password" name="${name}" autocomplete="${ac}" required minlength="${ac === 'new-password' ? 8 : 1}"><button type="button" class="pw-eye" data-act="pweye" aria-label="Passwort zeigen">👁</button></span></label>`;
  const email = `<label class="fld"><span>E-Mail</span><input type="email" name="email" autocomplete="username" inputmode="email" autocapitalize="off" required></label>`;
  const name = `<label class="fld"><span>Vor- und Nachname</span><input type="text" name="name" autocomplete="name" required minlength="2" maxlength="60"></label>`;
  const T = {
    login: ['Anmelden', 'Willkommen zurück. Melde dich mit deiner E-Mail und deinem Passwort an.', `${email}${pw('password', 'current-password')}`, 'Anmelden',
      '<p class="fine">Passwort vergessen? Schreib Lars kurz, er schickt dir einen Link für ein neues Passwort.</p><p class="fine">Noch kein Konto? AFC ist in der Testphase. <a href="/start">Auf die Warteliste</a></p>'],
    register: ['Willkommen bei AFC', o?.klasse ? `${esc(o.name || 'Dein Fluglehrer')}${o.school ? ' (' + esc(o.school) + ')' : ''} hat dich in die Klasse «${esc(o.klasseName || '')}» eingeladen. Erstelle dein Konto, das dauert eine Minute. Schon ein Konto? Dann unten anmelden, danach bist du in der Klasse.` : `${esc(o?.name || 'Lars')} hat dich zur Testphase eingeladen. Erstelle dein Konto, das dauert eine Minute.`, `${name}${email}${pw('password', 'new-password', 'Passwort (mindestens 8 Zeichen)')}
      ${TERMS_CHK}`, 'Konto erstellen',
      '<p class="fine">Schon ein Konto? <button type="button" class="linkbtn" data-act="gate" data-v="login">Hier anmelden</button></p>'],
    reset: ['Neues Passwort', `${o.name ? esc(o.name) + ', w' : 'W'}ähle ein neues Passwort. Danach bist du gleich angemeldet.`, pw('password', 'new-password', 'Neues Passwort (mindestens 8 Zeichen)'), 'Passwort speichern', ''],
    twofa: ['Zweiter Schritt', 'Gib den 6-stelligen Code aus deiner Authenticator-App ein. Handy verloren? Dann geht auch einer deiner Notfall-Codes.',
      `<label class="fld"><span>Code</span><input type="text" name="code" autocomplete="one-time-code" inputmode="numeric" autocapitalize="off" spellcheck="false" maxlength="12" required></label>`, 'Anmelden',
      '<p class="fine"><button type="button" class="linkbtn" data-act="gate" data-v="login">Zurück zur Anmeldung</button></p>'],
    terms: ['Nutzungsbedingungen', 'Bevor es weitergeht: AFC hat jetzt Nutzungsbedingungen. Kurz gesagt:', `<ul class="gate-terms"><li><b>AFC kann Fehler machen</b> und gibt nur Einschätzungen, keine Freigaben.</li><li><b>Jeden Start entscheidest und verantwortest du selbst.</b></li><li>Für Unfälle aus deinem Startentscheid haftet AFC nicht.</li><li>Deine Daten werden nie verkauft.</li></ul>${TERMS_CHK}`, 'Akzeptieren und weiter',
      '<p class="fine"><a href="/nutzung" target="_blank" rel="noopener">Nutzungsbedingungen ganz lesen</a> · <button type="button" class="linkbtn" data-act="gatelogout">Abmelden</button></p>'],
    setup: ['Dein Konto einrichten', 'Du wirst Admin von AFC. Dein Flugbuch, deine Favoriten und deine Einstellungen gehören danach zu diesem Konto. Erst danach kannst du Freunde einladen.', `${name}${email}${pw('password', 'new-password', 'Passwort (mindestens 8 Zeichen)')}`, 'Konto erstellen',
      '<p class="fine"><button type="button" class="linkbtn" data-act="gateclose">Später</button></p>']
  }[mode];
  return `<div class="gate-in" role="dialog" aria-modal="true" aria-labelledby="gateT">
    <div class="gate-brand"><img src="/icon-192.png" alt="" width="56" height="56"><div><b>AFC</b><span>Flugwetter Berner Oberland · Testphase</span></div></div>
    <h1 id="gateT">${T[0]}</h1><p class="gate-lead">${T[1]}</p>
    ${o.msg ? `<p class="gate-msg">${esc(o.msg)}</p>` : ''}
    <form id="gateForm" data-mode="${mode}" data-code="${esc(o.code || '')}" data-klasse="${esc(o.klasse || '')}" data-ticket="${esc(o.ticket || '')}" data-v="${esc(o.v || '')}" novalidate>${T[2]}
      <p class="gate-err" role="alert"></p>
      <button class="btn gate-go" type="submit">${T[3]}</button></form>
    ${T[4]}
    <p class="fine gate-links"><a href="/genau">So genau war AFC</a> · <a href="/nutzung">Nutzungsbedingungen</a> · <a href="/privacy">Datenschutz</a> · <a href="/impressum">Impressum</a> · <a href="/quellen">Datenquellen</a></p></div>`;
}
function showGate(mode, o = {}) {
  let g = $('#gate');
  if (!g) { g = document.createElement('div'); g.id = 'gate'; g.className = 'gate'; document.body.append(g); }
  ME.gate = mode; document.body.classList.add('gated');
  g.innerHTML = gateHtml(mode, o);
  // Sprache gleich beim Anmelden wählbar (für Piloten aus der Romandie und dem Tessin)
  if (window.AFCI18N) g.insertAdjacentHTML('beforeend', `<div class="gate-lang" translate="no">${Object.entries(AFCI18N.sprachen).map(([k, n]) => `<button type="button" data-act="langset" data-v="${k}" aria-pressed="${AFCI18N.lang === k}">${n}</button>`).join('')}</div>`);
  setTimeout(() => g.querySelector('input')?.focus(), 50);
}
function closeGate() { $('#gate')?.remove(); ME.gate = null; document.body.classList.remove('gated'); }
async function gateSubmit(form) {
  const mode = form.dataset.mode, f = Object.fromEntries(new FormData(form)), err = form.querySelector('.gate-err'), btn = form.querySelector('.gate-go');
  err.textContent = '';
  if ((mode === 'register' || mode === 'setup') && (f.name || '').trim().length < 2) { err.textContent = 'Bitte deinen Namen eingeben.'; return; }
  if (mode === 'twofa') return twofaSubmit(form, f, err, btn);
  if (mode === 'terms') return termsSubmit(form, f, err, btn);
  if (mode !== 'reset' && !/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test((f.email || '').trim())) { err.textContent = 'Bitte eine gültige E-Mail-Adresse eingeben.'; return; }
  if (mode !== 'login' && (f.password || '').length < 8) { err.textContent = 'Das Passwort braucht mindestens 8 Zeichen.'; return; }
  if (mode === 'register' && !f.terms) { err.textContent = 'Bitte setze das Häkchen: Ohne Nutzungsbedingungen kann AFC kein Konto erstellen.'; return; }
  btn.disabled = true; btn.textContent = 'Einen Moment …';
  try {
    const j = await jsonPost({ login: '/api/auth/login', register: '/api/auth/register', reset: '/api/auth/reset', setup: '/api/auth/setup' }[mode], { ...f, email: f.email?.trim(), invite: form.dataset.code || undefined, klasse: mode === 'register' && form.dataset.klasse ? form.dataset.klasse : undefined, prefs: mode === 'setup' ? prefsLocal() : undefined });
    if (j.twofa === true && j.ticket) { ME.gateNext = mode; showGate('twofa', { ticket: j.ticket }); return; }
    if (mode === 'login' || mode === 'register') for (const k of PERSONAL) store.del(k);   // Gerät könnte vorher jemand anderem gehört haben
    store.set('welcome', mode);
    if (mode === 'register' && form.dataset.klasse) { store.del('klasse'); location.replace('/?tab=group'); return; }
    location.replace(mode === 'register' || mode === 'setup' ? '/?tab=profile' : '/');
  } catch (e) { err.textContent = errTxt(e); btn.disabled = false; btn.textContent = { login: 'Anmelden', register: 'Konto erstellen', reset: 'Passwort speichern', setup: 'Konto erstellen' }[mode]; }
}
async function termsSubmit(form, f, err, btn) {
  if (!f.terms) { err.textContent = 'Bitte setze das Häkchen, damit es weitergeht.'; return; }
  btn.disabled = true; btn.textContent = 'Einen Moment …';
  try { const j = await jsonPost('/api/me/terms', { v: form.dataset.v }); closeGate(); setMe(j); toast('Danke, gespeichert'); }
  catch (e) { err.textContent = errTxt(e); btn.disabled = false; btn.textContent = 'Akzeptieren und weiter'; }
}
async function twofaSubmit(form, f, err, btn) {
  const code = String(f.code || '').trim();
  if (!/^\d{6}$/.test(code.replace(/\s/g, '')) && code.replace(/[^a-z0-9]/gi, '').length !== 8) { err.textContent = 'Bitte den 6-stelligen Code aus der App oder einen Notfall-Code eingeben.'; return; }
  btn.disabled = true; btn.textContent = 'Einen Moment …';
  try {
    const j = await jsonPost('/api/auth/2fa', { ticket: form.dataset.ticket, code });
    for (const k of PERSONAL) store.del(k);
    store.set('welcome', ME.gateNext === 'reset' ? 'reset' : 'login');
    if (j.recoveryUsed) store.set('recoveryLeft', j.recoveryLeft);
    location.replace('/');
  } catch (e) {
    if (e.data?.restart) { showGate('login', { msg: e.message }); return; }
    err.textContent = errTxt(e); btn.disabled = false; btn.textContent = 'Anmelden';
    form.querySelector('input[name=code]')?.select();
  }
}
async function logout() {
  if (!(await ask({ title: 'Abmelden?', text: 'Auf diesem Gerät abmelden. Dein Flugbuch und dein Profil bleiben in deinem Konto gespeichert.', ok: 'Abmelden' }))) return;
  if (PU.sub) await pushDisable().catch(() => {});
  await jsonPost('/api/auth/logout').catch(() => {});
  for (const k of PERSONAL) store.del(k);
  location.replace('/');
}
function welcomeToast() {
  const w = store.get('welcome'); if (!w) return;
  store.del('welcome');
  if (w === 'register') {
    toast(`Willkommen, ${ME.user?.name?.split(' ')[0] || ''}!`);
    // die Einführung kommt zuerst und führt am Ende in den Schnellstart; sonst gleich den Schnellstart öffnen
    if ((store.get('intro') ?? 0) >= INTRO_VER) { const go = (n = 0) => (S.plan || n > 20 ? quickStart() : setTimeout(() => go(n + 1), 500)); setTimeout(go, 600); }
  }
  else if (w === 'setup') toast('Konto erstellt. Jetzt kannst du unter «Testphase» Freunde einladen.');
  else if (w === 'reset') toast('Neues Passwort gespeichert');
  else if (store.get('recoveryLeft') != null) { const n = store.get('recoveryLeft'); store.del('recoveryLeft'); toast(`Notfall-Code verwendet. Noch ${n} übrig${n <= 3 ? ', bitte unter Profil › Konto neue erstellen' : ''}.`); }
  else toast(`Hoi ${ME.user?.name?.split(' ')[0] || ''}!`);
}

/* ---- Pilotenprofil (Runde 3): Karte, Bild, ausführliches Profil */
const LICENSES = { student: 'In Ausbildung (Schülerausweis)', brevet: 'Brevet', brevetXc: 'Brevet mit Streckenflug-Erfahrung', tandem: 'Tandem-Brevet', instructor: 'Fluglehrer/in' };
const STYLES = { thermal: 'Thermik', soaring: 'Soaring', xc: 'Strecke', glide: 'Abgleiter und Genussflüge', hike: 'Hike & Fly', acro: 'Akro', tandem: 'Tandem', skiing: 'Speedflying' };
const PROFILE_KEYS = ['license', 'since', 'wing', 'wingArea', 'weight', 'wingMin', 'harness', 'reserve', 'styles', 'homes', 'emergName', 'emergPhone'];
function profileDone(p) {
  const has = k => (Array.isArray(p[k]) ? p[k].length : p[k] != null && p[k] !== '');
  return Math.round((PROFILE_KEYS.filter(has).length + (ME.user?.photo ? 1 : 0)) / (PROFILE_KEYS.length + 1) * 100);
}
function wingLoad(p) {
  const r = {};
  if (num(p.weight) && num(p.wingArea)) r.load = p.weight / p.wingArea;
  if (num(p.weight) && num(p.wingMin) && num(p.wingMax) && p.wingMax > p.wingMin) r.pos = (p.weight - p.wingMin) / (p.wingMax - p.wingMin);
  return r;
}
function myStats() {
  const d = LB.data, L = LG();
  if (d && L) {
    const st = L.logStats(d.flights, d.settings);
    return { flights: st.total, hours: Math.round(st.totalMin / 6) / 10, year: st.yearFlights, yearLbl: st.year, last: st.last?.date || null };
  }
  const s = ME.stats;
  return s ? { flights: s.flights, hours: s.hours, year: s.year, yearLbl: new Date().getFullYear(), last: s.last } : null;
}
function pilotCard() {
  if (!ME.user) {
    if (ME.state && !ME.state.auth) return `<div class="panel setup-card"><h3>Testphase: zuerst dein Konto</h3><p>Damit deine Freunde AFC testen können, braucht jeder ein eigenes Konto. Richte zuerst deines ein: dein Flugbuch, deine Favoriten und deine Einstellungen werden übernommen.</p><div class="btn-row" style="justify-content:flex-start"><button class="btn" type="button" data-act="setup">Mein Konto einrichten</button></div></div>`;
    return '';
  }
  const p = ME.profile || {}, st = myStats(), wl = wingLoad(p), done = profileDone(p);
  const areas = (p.homes || []).map(id => S.plan?.areas.find(a => a.id === id)?.name).filter(Boolean);
  const sub = [p.license && LICENSES[p.license], p.since && `fliegt seit ${p.since}`, p.club].filter(Boolean).join(' · ');
  return `<section class="pcard" aria-label="Pilotenkarte">
    <div class="pcard-top">
      <button type="button" class="pcard-av" data-act="photo" aria-label="Profilbild ${ME.user.photo ? 'ändern' : 'hinzufügen'}">${avatarHtml(ME.user, 'big')}<span class="pcard-cam" aria-hidden="true"><svg viewBox="0 0 24 24" width="16" height="16"><path d="M4 8h3l2-3h6l2 3h3v11H4z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><circle cx="12" cy="13" r="3.5" fill="none" stroke="currentColor" stroke-width="2"/></svg></span></button>
      <div class="pcard-t"><h2>${esc(ME.user.name)}</h2><p>${esc(sub || 'Pilotenprofil noch leer')}</p>
        ${areas.length ? `<p class="pcard-homes">${areas.map(a => `<span>${esc(a)}</span>`).join('')}</p>` : ''}
        ${(p.styles || []).length ? `<p class="pcard-styles">${p.styles.map(s => esc(STYLES[s] || s)).join(' · ')}</p>` : ''}</div>
    </div>
    <div class="pcard-stats">
      <div><b>${st ? st.flights : '–'}</b><span>Flüge</span></div>
      <div><b>${st ? Math.round(st.hours) : '–'}</b><span>Stunden</span></div>
      <div><b>${st ? st.year : '–'}</b><span>Flüge ${st ? st.yearLbl : ''}</span></div>
      <div><b>${num(wl.load) ? wl.load.toFixed(1) : '–'}</b><span>kg/m²${num(wl.pos) ? ` · ${wl.pos < 0 ? 'unter' : wl.pos > 1 ? 'über' : Math.round(wl.pos * 100) + ' % im'} Bereich` : ''}</span></div>
    </div>
    ${p.wing ? `<p class="pcard-gear">${esc([p.wing, p.wingSize].filter(Boolean).join(' '))}${p.harness ? ' · ' + esc(p.harness) : ''}${p.reserve ? ' · Retter ' + esc(p.reserve) : ''}</p>` : ''}
    ${done < 100 ? `<div class="pcard-done"><span>Profil zu ${done} % ausgefüllt</span><span class="chk-bar" aria-hidden="true"><i style="width:${done}%"></i></span></div>` : ''}
    <div class="btn-row" style="justify-content:flex-start"><button class="btn${done < 60 ? '' : ' sec'}" type="button" data-act="profedit">${done < 60 ? 'Profil ausfüllen' : 'Profil bearbeiten'}</button>${ME.user.photo ? '' : '<button class="btn sec" type="button" data-act="photo">Foto hinzufügen</button>'}</div>
    <input type="file" id="photoIn" accept="image/*" hidden>
  </section>`;
}
/** Schnellstart nach der Anmeldung: nur was AFC für deine Grenzen braucht (Ausbildung, Erfahrung, Hausgebiete).
 *  Alles andere kann später im ganzen Profil ergänzt werden. */
function quickStart() {
  if (ME.gate === 'terms') { setTimeout(quickStart, 1500); return; }
  if (!ME.user) return;
  useAdd('flow', 'quick-open');
  const p = ME.profile || {}, pi = store.get('pilot', {});
  const v = x => (x == null ? '' : esc(x));
  const areas = S.plan?.areas || [];
  dlg('#msgDlg', `<div class="dlg-in"><div class="dlg-h"><h2 id="msgDlgT">Kurz einrichten</h2><button class="x-btn" type="button" data-act="closemsg" aria-label="Schliessen">×</button></div>
    <p class="fine" style="margin-top:0">Drei Angaben, dann passt AFC Wind- und Böengrenzen an dich an.</p>
    <form id="quickForm" class="prof-form">
      <label class="fld"><span>Ausbildung</span><select name="license"><option value="">– bitte wählen –</option>${Object.entries(LICENSES).map(([k, t]) => `<option value="${k}" ${p.license === k ? 'selected' : ''}>${t}</option>`).join('')}</select></label>
      <div class="fld-pair"><label class="fld"><span>Flüge total</span><input type="number" name="flights" inputmode="decimal" min="0" max="20000" placeholder="z.B. 150" value="${v(pi.flights)}"></label><label class="fld"><span>Stunden letzte 12 Monate</span><input type="number" name="hours12" inputmode="decimal" min="0" max="2000" placeholder="z.B. 25" value="${v(pi.hours12)}"></label></div>
      ${areas.length ? `<p class="fine lb-wide" style="margin:10px 0 4px">Wo fliegst du meistens? (freiwillig)</p>
      <div class="chips" role="group" aria-label="Hausgebiete">${areas.map(a => `<label class="chip"><input type="checkbox" name="homes" value="${esc(a.id)}" ${(p.homes || []).includes(a.id) ? 'checked' : ''}><span>${esc(a.name)}</span></label>`).join('')}</div>` : ''}
      <p class="gate-err" id="quickErr" role="alert"></p>
      <div class="btn-row"><button class="btn sec" type="button" data-act="closemsg">Später</button><button class="btn" type="submit">Fertig</button></div>
      <p class="fine" style="text-align:center;margin:6px 0 0">Schirm, Gewicht und Notfallkontakt kannst du später unter «Profil» ergänzen.</p>
    </form></div>`);
}
async function saveQuick(form) {
  const fd = new FormData(form), err = $('#quickErr'); err.textContent = '';
  const int = k => { const v = fd.get(k); return v === '' || v == null ? null : Math.max(0, Math.round(Number(v))); };
  const license = (fd.get('license') || '').toString() || null, homes = fd.getAll('homes').slice(0, 6);
  try {
    const pi = { ...store.get('pilot', {}), student: license === 'student', flights: int('flights'), hours12: int('hours12') };
    store.set('pilot', pi); store.del('levelManual');
    const pl = P()?.pilotLevel(pi), lvChanged = pl && pl.level !== S.level;
    if (lvChanged) { S.level = pl.level; store.set('level', S.level); }
    const profile = { ...(ME.profile || {}), license, homes: homes.length ? homes : (ME.profile?.homes || []) };
    const j = await jsonPost('/api/me', { profile, prefs: { ...prefsLocal(), pilot: pi } }, 'PUT');
    setMe(j); closeDlg($('#msgDlg')); S.detail.clear(); useAdd('flow', 'quick-done');
    toast(pl ? `Fertig. Deine Stufe: «${LEVEL_INFO[pl.level][0]}»` : 'Gespeichert');
    lbAlignBefore().catch(() => {});
    if (S.tab !== 'decide') setTab('decide');
    render(); if (lvChanged) loadPlan();
  } catch (e) { err.textContent = 'Nicht gespeichert: ' + errTxt(e); }
}
function profileEdit() {
  if (!ME.user) return;
  const p = ME.profile || {}, pi = store.get('pilot', {});
  const v = x => (x == null ? '' : esc(x));
  const areas = S.plan?.areas || [];
  const f = (name, label, val, type = 'text', extra = '') => `<label class="fld"><span>${label}</span><input type="${type}" name="${name}" value="${v(val)}" ${extra}></label>`;
  const n = (name, label, val, extra = '') => f(name, label, val, 'number', `inputmode="decimal" ${extra}`);
  const y = new Date().getFullYear();
  dlg('#msgDlg', `<div class="dlg-in"><div class="dlg-h"><h2 id="msgDlgT">Mein Pilotenprofil</h2><button class="x-btn" type="button" data-act="closemsg" aria-label="Schliessen">×</button></div>
    <form id="profForm" class="prof-form">
      <fieldset><legend>Über mich</legend>
        ${f('name', 'Name', ME.user.name, 'text', 'autocomplete="name" required maxlength="60"')}
        <label class="fld"><span>Ausbildung</span><select name="license"><option value="">– bitte wählen –</option>${Object.entries(LICENSES).map(([k, t]) => `<option value="${k}" ${p.license === k ? 'selected' : ''}>${t}</option>`).join('')}</select></label>
        ${n('since', 'Fliege seit (Jahr)', p.since, `min="1970" max="${y}" placeholder="z.B. 2018"`)}
        <div class="fld-pair">${n('flights', 'Flüge total', pi.flights, 'min="0" max="20000" placeholder="z.B. 150"')}${n('hours12', 'Flugstunden letzte 12 Monate', pi.hours12, 'min="0" max="2000" placeholder="z.B. 25"')}</div>
        <p class="fine lb-wide" style="margin:0">Daraus rechnet AFC deine Stufe (Vorsichtig, Normal, Erfahren) und damit deine Wind- und Böengrenzen.</p>
        ${n('birthYear', 'Jahrgang (freiwillig)', p.birthYear, `min="1920" max="${y - 10}"`)}
        ${f('club', 'Club (freiwillig)', p.club, 'text', 'maxlength="60" placeholder="z.B. GSC Interlaken"')}
        <label class="chk"><input type="checkbox" name="shv" ${p.shv ? 'checked' : ''}><span>Mitglied beim SHV</span></label>
      </fieldset>
      <fieldset><legend>Ausrüstung</legend>
        ${f('wing', 'Schirm (Marke und Modell)', p.wing, 'text', 'maxlength="60" placeholder="z.B. Advance Iota DLS"')}
        ${f('wingSize', 'Grösse', p.wingSize, 'text', 'maxlength="12" placeholder="z.B. 25"')}
        <label class="fld"><span>Schirmklasse</span><select name="glider">${Object.entries(P()?.GLIDERS || {}).map(([k, t]) => `<option value="${k}" ${(pi.glider || 'B') === k ? 'selected' : ''}>${t}</option>`).join('')}</select></label>
        ${n('wingArea', 'Fläche ausgelegt (m²)', p.wingArea, 'min="10" max="45" step="0.1" placeholder="z.B. 24.5"')}
        <div class="fld-pair">${n('wingMin', 'Gewichtsbereich von (kg)', p.wingMin, 'min="30" max="250"')}${n('wingMax', 'bis (kg)', p.wingMax, 'min="30" max="250"')}</div>
        ${n('weight', 'Startgewicht mit Ausrüstung (kg)', p.weight, 'min="30" max="250"')}
        <p class="fine lb-wide" id="wlHint"></p>
        ${f('harness', 'Gurtzeug', p.harness, 'text', 'maxlength="60"')}
        ${f('reserve', 'Retter', p.reserve, 'text', 'maxlength="60"')}
      </fieldset>
      <fieldset><legend>So fliege ich</legend>
        <div class="chips" role="group" aria-label="Flugstil">${Object.entries(STYLES).map(([k, t]) => `<label class="chip"><input type="checkbox" name="styles" value="${k}" ${(p.styles || []).includes(k) ? 'checked' : ''}><span>${t}</span></label>`).join('')}</div>
        <p class="fine lb-wide" style="margin:10px 0 4px">Meine Hausgebiete (bis 6)</p>
        <div class="chips" role="group" aria-label="Hausgebiete">${areas.map(a => `<label class="chip"><input type="checkbox" name="homes" value="${esc(a.id)}" ${(p.homes || []).includes(a.id) ? 'checked' : ''}><span>${esc(a.name)}</span></label>`).join('')}</div>
        <p class="fine lb-wide" style="margin:10px 0 0">Meine eigenen Grenzen: AFC weist dich darauf hin, wenn es mehr bläst.</p>
        <div class="fld-pair">${n('maxWind', 'Wind höchstens (km/h)', p.maxWind, 'min="5" max="60" placeholder="z.B. 20"')}${n('maxGust', 'Böen höchstens (km/h)', p.maxGust, 'min="5" max="70" placeholder="z.B. 28"')}</div>
      </fieldset>
      <fieldset><legend>Notfall</legend>
        <p class="fine lb-wide" style="margin:0">${ME.sms ? 'Nur für dich und Lars sichtbar. Passiert im Flug etwas, schickt AFC Go diesen Personen eine SMS mit deiner Position und dem Link zu deiner Live-Seite. Hat eine dieser Personen selbst AFC mit dieser Nummer im Profil, bekommt sie zusätzlich eine Mitteilung. Sag ihnen Bescheid, dass sie im Notfall eine SMS von «AFC Notfall» bekommen.' : 'Nur für dich und Lars sichtbar. Passiert im Flug etwas, bereitet AFC Go eine SMS an diese Personen vor, die du selbst abschickst. Hat eine dieser Personen selbst AFC mit dieser Nummer im Profil, bekommt sie sofort eine Mitteilung.'}</p>
        ${f('emergName', 'Kontaktperson', p.emergName, 'text', 'maxlength="60" autocomplete="off"')}
        ${f('emergPhone', 'Telefon der Kontaktperson', p.emergPhone, 'tel', 'maxlength="30" autocomplete="off"')}
        ${f('emerg2Name', 'Zweite Kontaktperson (freiwillig)', p.emerg2Name, 'text', 'maxlength="60" autocomplete="off"')}
        ${f('emerg2Phone', 'Telefon der zweiten Person', p.emerg2Phone, 'tel', 'maxlength="30" autocomplete="off"')}
        ${f('phone', 'Meine Handynummer (freiwillig)', p.phone, 'tel', 'maxlength="30" autocomplete="tel"')}
      </fieldset>
      <fieldset><legend>Kurz über mich (freiwillig)</legend>
        <label class="fld lb-wide"><span class="sr">Über mich</span><textarea name="bio" rows="3" maxlength="300" placeholder="z.B. Fliege meistens am Niederhorn, am liebsten am Abend.">${v(p.bio)}</textarea></label>
      </fieldset>
      <p class="gate-err" id="profErr" role="alert"></p>
      <div class="btn-row"><button class="btn sec" type="button" data-act="closemsg">Abbrechen</button><button class="btn" type="submit">Speichern</button></div>
    </form></div>`);
  $('#msgDlg').classList.add('dlg-big');
  $('#msgDlg').addEventListener('close', () => $('#msgDlg').classList.remove('dlg-big'), { once: true });
  profHint();
}
function profFormData(form) {
  const fd = new FormData(form), o = {};
  for (const k of ['license', 'since', 'birthYear', 'club', 'wing', 'wingSize', 'wingArea', 'wingMin', 'wingMax', 'weight', 'harness', 'reserve', 'maxWind', 'maxGust', 'emergName', 'emergPhone', 'emerg2Name', 'emerg2Phone', 'phone', 'bio']) o[k] = (fd.get(k) ?? '').toString().trim() || null;
  for (const k of ['since', 'birthYear', 'wingArea', 'wingMin', 'wingMax', 'weight', 'maxWind', 'maxGust']) o[k] = o[k] == null ? null : Number(o[k]);
  o.shv = fd.has('shv'); o.styles = fd.getAll('styles'); o.homes = fd.getAll('homes').slice(0, 6);
  return o;
}
function profHint() {
  const form = $('#profForm'), el = $('#wlHint');
  if (!form || !el) return;
  const p = profFormData(form), w = wingLoad(p);
  el.textContent = num(w.load) || num(w.pos) ? `Flächenbelastung ${num(w.load) ? w.load.toFixed(2) + ' kg/m²' : '–'}${num(w.pos) ? `, ${w.pos < 0 ? 'unter dem Gewichtsbereich: Schirm reagiert träger, bei Wind heikel' : w.pos > 1 ? 'über dem Gewichtsbereich: nicht zugelassen' : w.pos < 0.35 ? `im unteren Drittel (${Math.round(w.pos * 100)} %): ruhiger, langsamer, bei Wind weniger Reserve` : w.pos > 0.75 ? `im oberen Viertel (${Math.round(w.pos * 100)} %): schneller und dynamischer` : `in der Mitte des Bereichs (${Math.round(w.pos * 100)} %)`}` : ''}.` : 'Mit Fläche, Gewichtsbereich und Startgewicht rechnet AFC deine Flächenbelastung aus.';
}
async function saveProfile(form) {
  const p = profFormData(form), name = new FormData(form).get('name');
  const err = $('#profErr'); err.textContent = '';
  if (p.homes.length > 6) { err.textContent = 'Höchstens 6 Hausgebiete.'; return; }
  try {
    const fd = new FormData(form), int = k => { const v = fd.get(k); return v === '' || v == null ? null : Math.max(0, Math.round(Number(v))); };
    const pi = { ...store.get('pilot', {}), glider: fd.get('glider') || 'B', student: p.license === 'student', flights: int('flights'), hours12: int('hours12') };
    store.set('pilot', pi); store.del('levelManual');
    // Stufe wie unter «Ich als Pilot» neu rechnen: Schüler sind immer «Vorsichtig»
    const pl = P()?.pilotLevel(pi), lvChanged = pl && pl.level !== S.level;
    if (lvChanged) { S.level = pl.level; store.set('level', S.level); }
    const j = await jsonPost('/api/me', { name, profile: p, prefs: { ...prefsLocal(), pilot: pi } }, 'PUT');
    setMe(j); closeDlg($('#msgDlg')); toast(pl ? `Profil gespeichert, Stufe «${LEVEL_INFO[pl.level][0]}»` : 'Profil gespeichert'); S.detail.clear();
    lbAlignBefore().catch(() => {});
    render(); if (lvChanged) loadPlan();
  } catch (e) { err.textContent = 'Nicht gespeichert: ' + errTxt(e); }
}
/** Profilbild: auf dem Gerät quadratisch zuschneiden und verkleinern (320 px JPEG), dann hochladen. */
async function setPhoto(file) {
  if (!file) return;
  if (!/^image\//.test(file.type) && !/\.(jpe?g|png|heic|webp)$/i.test(file.name)) { toast('Bitte ein Bild wählen.'); return; }
  try {
    const url = URL.createObjectURL(file);
    const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error('Bild nicht lesbar')); i.src = url; });
    const s = Math.min(img.naturalWidth, img.naturalHeight), c = document.createElement('canvas');
    c.width = c.height = 320;
    c.getContext('2d').drawImage(img, (img.naturalWidth - s) / 2, (img.naturalHeight - s) / 2, s, s, 0, 0, 320, 320);
    URL.revokeObjectURL(url);
    const j = await jsonPost('/api/me/photo', { photo: c.toDataURL('image/jpeg', 0.86) }, 'PUT');
    setMe(j); toast('Profilbild gespeichert'); if (S.tab === 'profile') renderProfile();
  } catch (e) { toast('Bild nicht gespeichert: ' + errTxt(e)); }
}
async function photoMenu() {
  if (!ME.user?.photo) { $('#photoIn')?.click(); return; }
  const r = await new Promise(res => {
    const d = dlg('#msgDlg', `<div class="dlg-in"><h2 id="msgDlgT" style="font:700 24px var(--f-num)">Profilbild</h2><div class="btn-row" style="justify-content:flex-start;flex-wrap:wrap"><button class="btn" type="button" data-r="new">Neues Bild wählen</button><button class="btn sec" type="button" data-r="del">Bild entfernen</button><button class="btn sec" type="button" data-r="">Abbrechen</button></div></div>`);
    d.onclick = e => { const b = e.target.closest('[data-r]'); if (b) { d.onclick = null; closeDlg(d); res(b.dataset.r); } };
  });
  if (r === 'new') $('#photoIn')?.click();
  if (r === 'del') { try { setMe(await jsonPost('/api/me/photo', undefined, 'DELETE')); renderProfile(); toast('Bild entfernt'); } catch (e) { toast(errTxt(e)); } }
}
function accountPanel() {
  if (!ME.user) return '';
  return `<div class="panel"><h3>Konto</h3>
    <p style="margin:0 0 8px">${esc(ME.user.email)}${isAdminMe() ? ' · <b>Admin</b>' : ''}</p>
    ${ME.twofa?.required && !ME.twofa?.on ? '<p class="gate-msg">Für das Admin-Konto ist der zweite Schritt Pflicht. Bitte jetzt einschalten, sonst bleibt die Übersicht gesperrt.</p>' : ''}
    <div class="btn-row" style="justify-content:flex-start;flex-wrap:wrap"><button class="btn sec" type="button" data-act="pwchange">Passwort ändern</button><button class="btn sec" type="button" data-act="twofa">Zweiter Schritt: ${ME.twofa?.on ? 'ein' : 'aus'}</button><button class="btn sec" type="button" data-act="sessions">Meine Geräte</button><button class="btn sec" type="button" data-act="logout">Abmelden</button></div>
    <div class="btn-row" style="justify-content:flex-start;flex-wrap:wrap;margin-top:8px"><a class="btn sec" href="/api/me/export" download>Meine Daten herunterladen</a><button class="btn sec danger-t" type="button" data-act="delacc">Konto löschen</button></div>
    <p class="fine">Deine Daten liegen auf dem AFC-Server und werden nie verkauft oder weitergegeben. <a href="/privacy">Datenschutz</a></p></div>`;
}
async function pwChange() {
  const d = dlg('#msgDlg', `<div class="dlg-in"><h2 id="msgDlgT" style="font:700 24px var(--f-num)">Passwort ändern</h2><form id="pwForm" class="prof-form">
    <label class="fld"><span>Bisheriges Passwort</span><input type="password" name="old" autocomplete="current-password" required></label>
    <label class="fld"><span>Neues Passwort (mindestens 8 Zeichen)</span><input type="password" name="password" autocomplete="new-password" minlength="8" required></label>
    <p class="gate-err" role="alert"></p><div class="btn-row"><button class="btn sec" type="button" data-act="closemsg">Abbrechen</button><button class="btn" type="submit">Speichern</button></div></form></div>`);
  d.querySelector('input')?.focus();
}
/* ---- Zweiter Schritt (Authenticator-App) und angemeldete Geräte */
let qrLib = null;
const loadQr = () => (qrLib ||= new Promise((res, rej) => { const sc = document.createElement('script'); sc.src = '/vendor/qrcode/qrcode.js'; sc.onload = () => res(window.qrcode); sc.onerror = rej; document.head.append(sc); }));
const dlgHead = t => `<div class="dlg-h"><h2 id="msgDlgT">${t}</h2><button class="x-btn" type="button" data-act="closemsg" aria-label="Schliessen">×</button></div>`;
const pwField = (label = 'Dein Passwort') => `<label class="fld"><span>${label}</span><input type="password" name="password" autocomplete="current-password" required></label>`;
async function twofaDlg() {
  let st;
  try { st = await rawFetch('/api/me/2fa', { cache: 'no-store' }).then(r => r.json()); } catch (e) { toast(errTxt(e)); return; }
  if (!st.on) {
    dlg('#msgDlg', `<div class="dlg-in">${dlgHead('Zweiter Schritt')}
      <p>Mit dem zweiten Schritt braucht es zum Anmelden neben dem Passwort einen Code aus einer App auf deinem Handy, zum Beispiel Google Authenticator, Microsoft Authenticator, 1Password oder die Passwörter-App auf dem iPhone. Wer dein Passwort errät, kommt so nicht in dein Konto.</p>
      ${st.required ? '<p class="gate-msg">Für das Admin-Konto ist er Pflicht.</p>' : '<p class="fine">Freiwillig. Du kannst ihn jederzeit wieder ausschalten.</p>'}
      <form id="tfStart" class="prof-form">${pwField()}<p class="gate-err" role="alert"></p>
      <div class="btn-row"><button class="btn sec" type="button" data-act="closemsg">Abbrechen</button><button class="btn" type="submit">Weiter</button></div></form></div>`).querySelector('input')?.focus();
    return;
  }
  dlg('#msgDlg', `<div class="dlg-in">${dlgHead('Zweiter Schritt ist eingeschaltet')}
    <p>Beim Anmelden auf einem neuen Gerät fragt AFC nach dem Code aus deiner App. Noch <b>${st.recoveryLeft}</b> von 10 Notfall-Codes übrig.</p>
    <form id="tfRec" class="prof-form"><p style="margin:8px 0 0"><b>Neue Notfall-Codes</b> (die alten gelten dann nicht mehr)</p>${pwField()}<p class="gate-err" role="alert"></p>
      <div class="btn-row" style="justify-content:flex-start"><button class="btn sec" type="submit">Neue Codes erstellen</button></div></form>
    ${st.required ? '<p class="fine">Für das Admin-Konto bleibt der zweite Schritt eingeschaltet.</p>' : `<form id="tfOff" class="prof-form"><p style="margin:12px 0 0"><b>Ausschalten</b></p>${pwField()}
      <label class="fld"><span>Code aus der App oder Notfall-Code</span><input type="text" name="code" autocomplete="one-time-code" inputmode="numeric" maxlength="12" required></label><p class="gate-err" role="alert"></p>
      <div class="btn-row" style="justify-content:flex-start"><button class="btn sec danger-t" type="submit">Zweiter Schritt ausschalten</button></div></form>`}
    <div class="btn-row"><button class="btn" type="button" data-act="closemsg">Fertig</button></div></div>`);
}
async function twofaStart(form) {
  const f = Object.fromEntries(new FormData(form)), err = form.querySelector('.gate-err');
  let j;
  try { j = await jsonPost('/api/me/2fa/start', { password: f.password }); } catch (e) { err.textContent = errTxt(e); return; }
  let qr = '';
  try { const q = (await loadQr())(0, 'M'); q.addData(j.url); q.make(); qr = q.createImgTag(5, 8, 'QR-Code für die Authenticator-App'); } catch { /* ohne QR: Link und Schlüssel reichen */ }
  const mobile = matchMedia('(pointer:coarse)').matches;
  dlg('#msgDlg', `<div class="dlg-in">${dlgHead('App verbinden')}
    <ol class="tf-steps">
      <li>${mobile ? `Tippe auf <a class="btn sec" href="${esc(j.url)}">In Authenticator-App öffnen</a> oder scanne den Code mit einem anderen Gerät.` : 'Scanne den Code mit der Authenticator-App auf deinem Handy.'}</li>
      <li>Klappt beides nicht? Schlüssel von Hand eingeben: <code class="tf-secret">${esc(j.secret.replace(/(.{4})/g, '$1 ').trim())}</code></li>
      <li>Gib den 6-stelligen Code ein, den die App jetzt zeigt.</li></ol>
    ${qr ? `<div class="tf-qr">${qr}</div>` : ''}
    <form id="tfEnable" class="prof-form"><label class="fld"><span>Code aus der App</span><input type="text" name="code" autocomplete="one-time-code" inputmode="numeric" maxlength="7" required></label>
      <p class="gate-err" role="alert"></p><div class="btn-row"><button class="btn sec" type="button" data-act="closemsg">Abbrechen</button><button class="btn" type="submit">Einschalten</button></div></form></div>`);
}
function recoveryShow(codes, fresh) {
  const txt = `AFC Notfall-Codes (${ME.user?.email || ''}), je einmal verwendbar:\n${codes.join('\n')}`;
  ME.recoveryTxt = txt;
  dlg('#msgDlg', `<div class="dlg-in">${dlgHead(fresh ? 'Eingeschaltet' : 'Neue Notfall-Codes')}
    <p>${fresh ? 'Der zweite Schritt ist eingeschaltet. Andere Geräte wurden abgemeldet. ' : ''}Bewahre diese <b>Notfall-Codes</b> sicher auf, zum Beispiel im Passwort-Manager oder ausgedruckt. Jeder Code funktioniert einmal, falls du dein Handy nicht hast. AFC zeigt sie nur jetzt.</p>
    <div class="tf-codes">${codes.map(c => `<code>${esc(c)}</code>`).join('')}</div>
    <div class="btn-row" style="justify-content:flex-start"><button class="btn sec" type="button" data-act="tfcopy">Kopieren</button><button class="btn sec" type="button" data-act="tfprint">Drucken</button></div>
    <div class="btn-row"><button class="btn" type="button" data-act="tfdone">Ich habe sie gespeichert</button></div></div>`);
}
async function twofaForm(form) {
  const f = Object.fromEntries(new FormData(form)), err = form.querySelector('.gate-err');
  err.textContent = '';
  try {
    if (form.id === 'tfStart') return await twofaStart(form);
    if (form.id === 'tfEnable') { const j = await jsonPost('/api/me/2fa/enable', { code: f.code }); ME.twofa = { ...(ME.twofa || {}), on: true }; recoveryShow(j.codes, true); return; }
    if (form.id === 'tfRec') { const j = await jsonPost('/api/me/2fa/recovery', { password: f.password }); recoveryShow(j.codes, false); return; }
    if (form.id === 'tfOff') { await jsonPost('/api/me/2fa/disable', { password: f.password, code: f.code }); ME.twofa = { ...(ME.twofa || {}), on: false }; closeDlg($('#msgDlg')); toast('Zweiter Schritt ausgeschaltet'); renderProfile(); }
  } catch (e) { err.textContent = errTxt(e); }
}
const deviceName = ua => {
  const u = String(ua || '');
  const os = /iPhone/.test(u) ? 'iPhone' : /iPad/.test(u) ? 'iPad' : /Android/.test(u) ? 'Android' : /Mac OS X|Macintosh/.test(u) ? 'Mac' : /Windows/.test(u) ? 'Windows' : /Linux/.test(u) ? 'Linux' : 'Gerät';
  const br = /Edg\//.test(u) ? 'Edge' : /CriOS|Chrome\//.test(u) ? 'Chrome' : /FxiOS|Firefox\//.test(u) ? 'Firefox' : /Safari\//.test(u) ? 'Safari' : '';
  return br ? `${os} · ${br}` : os;
};
async function sessionsDlg() {
  let j;
  try { j = await rawFetch('/api/me/sessions', { cache: 'no-store' }).then(r => r.json()); } catch (e) { toast(errTxt(e)); return; }
  const day = iso => new Date(iso).toLocaleDateString('de-CH', { day: 'numeric', month: 'long', year: 'numeric' });
  dlg('#msgDlg', `<div class="dlg-in">${dlgHead('Meine Geräte')}
    <p class="fine">Hier bist du angemeldet. Kennst du ein Gerät nicht, melde es ab und ändere dein Passwort.</p>
    <div class="tf-dev">${(j.sessions || []).map(x => `<div class="tf-dev-r"><div><b>${esc(deviceName(x.device))}</b>${x.current ? ' <span class="pill">dieses Gerät</span>' : ''}<small>angemeldet seit ${esc(day(x.created))}</small></div>
      ${x.current ? '' : `<button class="linkbtn" type="button" data-act="sessdel" data-id="${esc(x.id)}">Abmelden</button>`}</div>`).join('')}</div>
    <div class="btn-row">${(j.sessions || []).length > 1 ? '<button class="btn sec" type="button" data-act="sessdel" data-id="andere">Alle anderen abmelden</button>' : ''}<button class="btn" type="button" data-act="closemsg">Fertig</button></div></div>`);
}
async function deleteAccount() {
  if (!(await ask({ title: 'Konto löschen?', text: 'Dein Konto, dein Flugbuch, deine Ausrüstung, dein Profil und deine Rückmeldungen werden vom AFC-Server gelöscht. Das lässt sich nicht rückgängig machen. Tipp: vorher «Meine Daten herunterladen».', ok: 'Weiter', danger: true }))) return;
  const pw = prompt('Zur Sicherheit: dein Passwort');
  if (!pw) return;
  try { await jsonPost('/api/me', { password: pw }, 'DELETE'); for (const k of PERSONAL) store.del(k); alert('Dein Konto ist gelöscht. Danke fürs Testen!'); location.replace('/'); }
  catch (e) { toast(errTxt(e)); }
}

/* ---- Testphase: Rückmeldungen, «heute nicht gestartet», Umfrage */
const TAB_NAMES = { decide: 'Entscheid', map: 'Karte', learn: 'Lernen', lage: 'Lage', day: 'Flugtag', get go() { return goOn() ? 'AFC Go' : 'Flugtag'; }, book: 'Flugbuch', profile: 'Profil', settings: 'Einstellungen' };
const FB_KINDS = { idea: ['Idee', 'Was fehlt dir, was würde AFC besser machen?'], bug: ['Fehler', 'Was ist passiert? Was hast du davor angetippt?'], forecast: ['Prognose', 'Wo lag AFC daneben? Startplatz, Tag, Uhrzeit, was war wirklich?'], praise: ['Lob', 'Was gefällt dir?'] };
function feedbackForm(kind = 'idea') {
  const site = S.detailData?.site && $('#siteDlg').open ? S.detailData.site : null;
  dlg('#msgDlg', `<div class="dlg-in"><div class="dlg-h"><h2 id="msgDlgT">Rückmeldung an Lars</h2><button class="x-btn" type="button" data-act="closemsg" aria-label="Schliessen">×</button></div>
    <form id="fbForm" class="prof-form" data-site="${esc(site?.id || '')}">
      <div class="seg seg-sm fb-kinds" role="radiogroup" aria-label="Art">${Object.entries(FB_KINDS).map(([k, [t]]) => `<label><input type="radio" name="kind" value="${k}" ${k === kind ? 'checked' : ''}><span>${t}</span></label>`).join('')}</div>
      <label class="fld"><span class="sr">Text</span><textarea name="text" rows="5" maxlength="2000" required placeholder="${esc(FB_KINDS[kind][1])}"></textarea></label>
      <label class="btn sec lb-file fb-shot">Bildschirmfoto anhängen<input type="file" name="shot" accept="image/*"></label>
      <p class="fine" style="margin:0">Mitgeschickt werden: Ansicht «${esc(TAB_NAMES[S.tab] || S.tab)}»${site ? `, Startplatz ${esc(site.name)}` : ''}, Gerät und App-Version. Tipp für ein Bildschirmfoto auf dem iPhone: Seitentaste und Lauter-Taste gleichzeitig drücken.</p>
      <p class="gate-err" role="alert"></p>
      <div class="btn-row"><button class="btn sec" type="button" data-act="closemsg">Abbrechen</button><button class="btn" type="submit">Senden</button></div>
    </form></div>`);
  setTimeout(() => $('#fbForm textarea')?.focus(), 60);
}
async function shrinkImage(file, max = 1000, q = 0.7) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = url; });
    const k = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight)), c = document.createElement('canvas');
    c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', q);
  } finally { URL.revokeObjectURL(url); }
}
async function sendFeedback(form) {
  const fd = new FormData(form), err = form.querySelector('.gate-err'), btn = form.querySelector('[type=submit]');
  const text = String(fd.get('text') || '').trim();
  if (!text) { err.textContent = 'Bitte kurz beschreiben.'; return; }
  btn.disabled = true; btn.textContent = 'Sende …';
  try {
    const f = fd.get('shot');
    const shot = f && f.size ? await shrinkImage(f).catch(() => null) : null;
    await jsonPost('/api/feedback', { kind: fd.get('kind'), text, page: S.tab, site: form.dataset.site || null, ver: APP_VER, device: navigator.userAgent.slice(0, 160), shot });
    closeDlg($('#msgDlg')); toast('Danke! Lars hat deine Rückmeldung.');
  } catch (e) { err.textContent = 'Nicht gesendet: ' + errTxt(e); btn.disabled = false; btn.textContent = 'Senden'; }
}
const NOFLY = { wind: 'Zu viel Wind oder Böen', thermal: 'Thermik zu stark', weak: 'Zu schwach, nicht lohnend', cloud: 'Wolken oder Nebel am Start', rain: 'Regen oder Gewitter', foehn: 'Föhn oder Bise', time: 'Keine Zeit', feeling: 'Bauchgefühl', other: 'Anderes' };
function noflyForm(siteId) {
  const all = (S.plan?.sites || []).filter(x => !x.blocked);
  const favs = [...S.fav].map(siteById).filter(Boolean);
  const opts = [...favs, ...all.filter(x => !S.fav.has(x.id)).sort((a, b) => a.name.localeCompare(b.name))];
  dlg('#msgDlg', `<div class="dlg-in"><div class="dlg-h"><h2 id="msgDlgT">Heute nicht gestartet</h2><button class="x-btn" type="button" data-act="closemsg" aria-label="Schliessen">×</button></div>
    <p style="margin:0">Warum? Gerade solche Tage zeigen, wo AFC zu optimistisch ist.</p>
    <form id="noflyForm" class="prof-form">
      <label class="fld"><span>Startplatz</span><select name="site">${opts.map(x => `<option value="${esc(x.id)}" ${x.id === siteId ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select></label>
      <div class="chips" role="radiogroup" aria-label="Grund">${Object.entries(NOFLY).map(([k, t]) => `<label class="chip"><input type="radio" name="reason" value="${k}" required><span>${t}</span></label>`).join('')}</div>
      <label class="fld"><span>Was war los? (freiwillig)</span><textarea name="text" rows="3" maxlength="600" placeholder="z.B. am Start 30 km/h aus West, Windsack stand waagrecht"></textarea></label>
      <p class="gate-err" role="alert"></p>
      <div class="btn-row"><button class="btn sec" type="button" data-act="closemsg">Abbrechen</button><button class="btn" type="submit">Senden</button></div>
    </form></div>`);
}
