/* AFC – App. Der Server rechnet, die App zeigt an und merkt sich Favoriten, Erfahrungsstufe und Flugbuch.
   Der App-Code ist nach Themen auf app.js und app-*.js verteilt (Reihenfolge in index.html, app-start.js zuletzt). */
'use strict';

/* ---------------------------------------------------------------- Helfer */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const num = v => typeof v === 'number' && Number.isFinite(v);
/** Wolkenbasis überall gleich: Meter über Meer, auf 50 m gerundet. Bei (fast) wolkenlosem Himmel gibt es keine Basis zu sehen. */
// Über 4500 m ist die gerechnete Basis bei trockener Luft keine Wolke, die ein Pilot sieht: dann nur «über 4500 m».
const basisTxt = (cb, cloud, kurz = false) => (num(cloud) && cloud <= 10 ? (kurz ? 'blau' : 'keine Wolken') : !num(cb) ? '–' : cb > 4500 ? (kurz ? '>4500' : 'über 4500 m') : `${Math.round(cb / 50) * 50}${kurz ? '' : ' m'}`);
/** Abstand der Basis zum Start, nur wo Wolken da sind: «800 m über Start». */
const ueberStart = (margin, cloud) => (num(margin) && margin <= 3000 && !(num(cloud) && cloud <= 10) ? `${Math.abs(Math.round(margin / 50) * 50)} m ${margin >= 0 ? 'über' : 'unter'} Start` : '');
// Persönliche Einstellungen, die mit dem Konto auf dem Mac gespeichert werden (gleich auf jedem Gerät)
const SYNC_KEYS = new Set(['fav', 'level', 'levelManual', 'pilot', 'lang']);
// Übersetzen (lib/i18n.js, als /i18n.js vor der App geladen): tl('deutscher Text') gibt den Text in der gewählten Sprache.
// Nur nötig, wo Text nicht als Text im Bild landet (Zeichnen auf Canvas, Vergleiche); die Anzeige übersetzt sich selbst.
const tl = s => (window.AFCI18N ? AFCI18N.T(s) : s);
const store = {
  get(k, d) { try { const v = localStorage.getItem('afc.' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem('afc.' + k, JSON.stringify(v)); } catch { /* privat/voll */ } if (SYNC_KEYS.has(k)) store.changed?.(); },
  del(k) { try { localStorage.removeItem('afc.' + k); } catch { /* egal */ } if (SYNC_KEYS.has(k)) store.changed?.(); },
  changed: null
};
const APP_VER = '13.13.1';
// Testphase: JavaScript-Fehler an den Mac melden (gleiche Meldung nur einmal, höchstens 8 pro Sitzung)
const rawFetch = window.fetch.bind(window);
const ERR = { n: 0, seen: new Set() };
function reportError(msg, src, line, stack) {
  const sig = `${msg}|${src}|${line}`;
  if (!msg || ERR.n >= 8 || ERR.seen.has(sig) || /ResizeObserver|Script error\.?$/.test(msg)) return;
  ERR.seen.add(sig); ERR.n++;
  rawFetch('/api/client-error', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ msg: String(msg).slice(0, 300), src: String(src || '').replace(location.origin, ''), line, stack: String(stack || '').slice(0, 1500), page: typeof S === 'undefined' ? '' : S.tab, ver: APP_VER, device: navigator.userAgent.slice(0, 160) }) }).catch(() => {});
}
/** Fehler in Worten für Piloten: keine englischen Browser-Meldungen («Failed to fetch», «Load failed») und keine Programmierfehler im Bild.
    Was der Server auf Deutsch sagt, bleibt stehen; Unerwartetes wird still gemeldet und freundlich umschrieben. */
function errTxt(e) {
  const m = String(e?.message ?? e ?? '').trim();
  if (navigator.onLine === false) return 'Keine Verbindung';
  if (/abort|timeout|timed out/i.test(m)) return 'Keine Antwort, schlechter Empfang?';
  if (!m || /failed to fetch|load failed|networkerror|network request failed|fetch failed|network connection|internet connection|err_[a-z_]+/i.test(m)) return 'AFC ist gerade nicht erreichbar';
  if (/unexpected (token|end)|json|not valid|undefined|null\b|cannot read|not a function|not defined|typeerror|syntaxerror|rangeerror|object object|the operation|the string did not match/i.test(m)) { reportError('Anzeige: ' + m, '', 0, e?.stack); return 'Das hat nicht geklappt, bitte nochmals versuchen'; }
  return m;
}
window.addEventListener('error', e => { if (e.message) reportError(e.message, e.filename, e.lineno, e.error?.stack); });
window.addEventListener('unhandledrejection', e => reportError('Promise: ' + (e.reason?.message || e.reason), '', 0, e.reason?.stack));
// Sagt der Mac «Bitte anmelden», erscheint die Anmeldung (z.B. nach 90 Tagen oder wenn Lars das Konto entfernt hat)
window.fetch = async (input, init) => {
  const r = await rawFetch(input, init);
  const url = typeof input === 'string' ? input : input?.url || '';
  if (r.status === 401 && /^\/api\/(?!auth\/)/.test(url) && typeof ME !== 'undefined' && !ME.gate) r.clone().json().then(j => { if (j?.login) showGate('login'); }).catch(() => {});
  return r;
};
/** Alter einer Messung in Minuten, ab dem Messzeitpunkt gerechnet (stimmt auch bei gespeicherten Daten ohne Empfang). */
const ageMin = (time, fallback) => { const t = Date.parse(time || ''); return Number.isFinite(t) ? Math.max(0, Math.round((Date.now() - t) / 60000)) : fallback; };
const ageTxt = m => (!Number.isFinite(m) ? '' : m < 60 ? `vor ${m} min` : m < 1440 ? `vor ${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}` : `vor ${Math.floor(m / 1440)} Tagen`);
/** «07:12 Uhr» heute, sonst «01.11. 07:12 Uhr». */
const whenTxt = t => { const d = new Date(t); return (d.toDateString() === new Date().toDateString() ? '' : d.toLocaleDateString('de-CH', { day: '2-digit', month: '2-digit' }) + ' ') + d.toLocaleTimeString('de-CH', { hour: '2-digit', minute: '2-digit' }) + ' Uhr'; };
const DIR16 = ['N', 'NNO', 'NO', 'ONO', 'O', 'OSO', 'SO', 'SSO', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
const dirLabel = d => (num(d) ? DIR16[Math.round(((d % 360) + 360) % 360 / 22.5) % 16] : '–');
const cls = s => (!num(s) ? 'none' : s >= 85 ? 'go' : s >= 80 ? 'ready' : s >= 70 ? 'check' : s >= 55 ? 'wait' : 'no');
// Häkchen bei Registrierung und bei neuer Fassung (Text wie /nutzung Ziffer 1.3; der Server prüft es ebenfalls)
const TERMS_CHK = '<label class="chk gate-chk"><input type="checkbox" name="terms" required><span>Ich akzeptiere die <a href="/nutzung" target="_blank" rel="noopener">Nutzungsbedingungen</a> und habe die <a href="/privacy" target="_blank" rel="noopener">Datenschutzerklärung</a> gelesen. Mir ist klar: AFC kann Fehler machen, jeden Start entscheide und verantworte ich selbst.</span></label>';
// Immer sichtbar unter jeder Einschätzung (Nutzungsbedingungen Ziffer 2 und 3)
const FEHLER_TXT = 'AFC kann Fehler machen. Den Startentscheid triffst du.';
const fehlerLine = (cls = '') => `<a class="afc-fehler${cls ? ' ' + cls : ''}" href="/nutzung" target="_blank" rel="noopener">${FEHLER_TXT}</a>`;
const DECISION = { go: 'Sehr gut', ready: 'Gut', check: 'Prüfen', wait: 'Abwarten', no: 'Nicht starten', none: '–' };
// Pfeil zeigt, wohin der Wind weht (seit 12.36.1 überall gleich wie Windkarte und Messstationen)
const arrow = dir => (num(dir) ? `<svg class="arr" viewBox="0 0 24 24" style="transform:rotate(${Math.round(dir)}deg)" aria-hidden="true"><path d="M12 3v17M5 13l7 7 7-7" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>` : '');
// Datum und Stunde in Zürich: die Formatierer einmal anlegen und das Ergebnis eine Minute merken (wird beim Zeichnen
// hundertfach gefragt; neu formatieren kostete beim Öffnen auf dem iPhone über 100 ms)
const ZH_DAY = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Zurich' }), ZH_HOUR = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', hour12: false, timeZone: 'Europe/Zurich' });
const ZH = { at: 0, day: '', hour: 0 };
const zhNow = () => { const t = Date.now(); if (t - ZH.at > 30000 || Math.floor(t / 3600000) !== Math.floor(ZH.at / 3600000)) { const d = new Date(t); ZH.day = ZH_DAY.format(d); ZH.hour = Number(ZH_HOUR.format(d)) % 24; ZH.at = t; } return ZH; };
const todayKey = () => zhNow().day;
const timeOf = iso => { try { return new Date(iso).toLocaleTimeString('de-CH', { hour: '2-digit', minute: '2-digit' }); } catch { return '–'; } };

const clientId = (() => {
  let v = store.get('cid');
  if (!v || !/^[\w-]{8,64}$/.test(v)) {
    v = (self.crypto?.randomUUID?.() || (Math.random().toString(36).slice(2) + Date.now().toString(36) + '00000000')).slice(0, 40);
    store.set('cid', v);
  }
  return v;
})();

/* ---------------------------------------------------------------- Zustand */
const S = {
  plan: null, day: 0, tab: 'decide', warming: false, offline: false, err: null, loadedAt: 0, sort: 'best', pos: null, locating: false,
  level: ['careful', 'normal', 'expert'].includes(store.get('level')) ? store.get('level') : 'normal',
  theme: ['auto', 'light', 'dark', 'sun'].includes(store.get('theme')) ? store.get('theme') : 'auto',
  fav: new Set(store.get('fav', [])), open: new Set(store.get('open', [])),
  detail: new Map(), site: null, hour: null, mapReady: false
};
const LEVEL_INFO = {
  careful: ['Vorsichtig', 'Strengere Wind- und Böengrenzen, empfindlicher bei Scherung. Für Einsteiger und unbekannte Plätze.'],
  normal: ['Normal', 'Ausgewogene Grenzwerte für geübte Piloten.'],
  expert: ['Erfahren', 'Höhere Wind- und Böengrenzen. Kaltfront, Föhn und Gewitter bleiben K.-o.-Kriterien.']
};

function applyTheme() {
  document.documentElement.dataset.theme = S.theme;
  const dark = S.theme === 'dark' || (S.theme === 'auto' && matchMedia('(prefers-color-scheme: dark)').matches);
  $('#metaTheme').content = S.theme === 'sun' ? '#000000' : dark ? '#050d1a' : '#6aa6da';
  $('#sunBtn')?.setAttribute('aria-pressed', String(S.theme === 'sun'));
}

/* ---------------------------------------------------------------- Laden */
let loadTimer = null;
/** Letzten gespeicherten Plan sofort zeigen (deutlich als alt markiert), bis der neue da ist. */
function showCachedPlan() {
  if (S.plan) return false;
  const c = store.get('plan');
  if (!(c?.plan && c.level === S.level)) return false;
  S.plan = c.plan; S.cachedAt = c.at; S.refreshing = true; S.cachedShownAt = performance.now(); S.day = defaultDay(c.plan); render();
  setTimeout(() => { if (S.refreshing) renderBanner(); }, 1600);
  return true;
}
async function loadPlan(manual) {
  clearTimeout(loadTimer);
  panoLoad();
  if (!LIVE.timer) liveLoad();
  $('.stamp-btn')?.classList.add('spin');
  // Beim Öffnen sofort den letzten Stand zeigen (schlechter Empfang am Startplatz), deutlich als alt markiert
  showCachedPlan();
  const ctl = new AbortController(), to = setTimeout(() => ctl.abort(), 15000);
  try {
    // beim ersten Laden: die Anfrage aus vorab.js, die schon unterwegs ist (gleiche Stufe, höchstens 30 s alt)
    const V = !manual && window.AFC_VORAB?.level === S.level && Date.now() - window.AFC_VORAB.at < 30000 ? window.AFC_VORAB.p : null;
    window.AFC_VORAB = null;
    const r = await (V ? V.catch(() => fetch(`/api/plan?level=${S.level}`, { cache: 'no-cache', signal: ctl.signal })) : fetch(`/api/plan?level=${S.level}`, { cache: 'no-cache', signal: ctl.signal })).catch(e => { throw e.name === 'AbortError' ? new Error('keine Antwort nach 15 s, schlechter Empfang?') : e; });
    if (r.status === 202) {
      S.warming = true;
      loadTimer = setTimeout(() => loadPlan(), 4000);
    } else if (!r.ok) {
      throw new Error(r.status === 429 ? 'Zu viele Anfragen, bitte kurz warten' : `Server antwortet mit ${r.status}`);
    } else {
      const p = await r.json();
      if (!p.ok) throw new Error('Keine Prognosedaten');
      S.plan = p; S.warming = false; S.offline = false; S.err = null; S.loadedAt = Date.now(); S.cachedAt = null;
      store.set('plan', { level: S.level, at: Date.now(), plan: p });
      if (manual) toast('Aktualisiert');
      setTimeout(prefetchDetails, 1500);
      bahnLoad(manual);
    }
  } catch (e) {
    S.offline = true; S.err = errTxt(e);
    if (!S.plan) {
      const c = store.get('plan');
      if (c?.plan && c.level === S.level) { S.plan = c.plan; S.cachedAt = c.at; }
    }
  } finally {
    clearTimeout(to);
    // Läuft gerade der Auftakt mit dem gespeicherten Stand, den neuen Stand erst danach zeigen (sonst springt die Animation zurück)
    for (let i = 0; i < 20 && document.querySelector('.view.live-first'); i++) await new Promise(r => setTimeout(r, 100));
    S.refreshing = false;
    $('.stamp-btn')?.classList.remove('spin');
    if (S.plan) S.day = S.dayPicked ? Math.min(S.day, S.plan.dates.length - 1) : defaultDay(S.plan);
    render();
    pushSync();
  }
}
/** Welcher Tag beim Öffnen: heute, am Abend (kein Fenster mehr) morgen. Sobald man selbst einen Tag wählt, bleibt er. */
function defaultDay(p) {
  const t = Math.max(0, p.dates.indexOf(todayKey()));
  return !p.days[t]?.top && t + 1 < p.dates.length ? t + 1 : t;
}
// Startplatz-Details bleiben für Favoriten, Wächter-Plätze und zuletzt geöffnete Plätze gespeichert,
// damit sie am Startplatz auch ohne Empfang da sind (deutlich als alter Stand markiert).
const DET_MAX = 12;
function detStoreGet(key) { return store.get('det', {})[key] || null; }
function detStorePut(key, data) {
  const all = store.get('det', {}); all[key] = { at: Date.now(), data };
  const keep = new Set([...S.fav, ...WT.list.map(w => w.siteId)].map(id => `${S.level}:${id}`));
  const keys = Object.keys(all).sort((a, b) => (keep.has(b) - keep.has(a)) || all[b].at - all[a].at);
  for (const k of keys.slice(DET_MAX)) delete all[k];
  store.set('det', all);
  if (localStorage.getItem('afc.det') == null && keys.length > 1) store.set('det', { [key]: all[key] }); // Speicher voll: nur diesen behalten
}
async function loadDetail(id, { quiet = false } = {}) {
  const key = `${S.level}:${id}`;
  const c = S.detail.get(key);
  if (c && Date.now() - c.at < 3 * 60000) return c.data;
  const ctl = new AbortController(), to = setTimeout(() => ctl.abort(), quiet ? 30000 : 10000);
  try {
    const r = await fetch(`/api/site/${encodeURIComponent(id)}?level=${S.level}`, { cache: 'no-cache', signal: ctl.signal });
    if (r.status === 202) throw new Error('Daten werden noch geladen, bitte gleich nochmals versuchen');
    if (!r.ok) throw new Error(`Server antwortet mit ${r.status}`);
    const data = await r.json();
    S.detail.set(key, { at: Date.now(), data });
    detStorePut(key, data);
    return data;
  } catch (e) {
    const old = detStoreGet(key);
    if (old) {
      // Tage an die Daten des Plans anpassen: ein Stand von gestern darf nicht als «heute» erscheinen
      const byDate = new Map(old.data.days.map(d => [d.date, d]));
      const days = (S.plan?.dates || []).map(dt => byDate.get(dt) || { date: dt, hours: [], best: null });
      return { ...old.data, days, _savedAt: old.at };
    }
    throw e.name === 'AbortError' ? new Error('keine Antwort, schlechter Empfang?') : e;
  } finally { clearTimeout(to); }
}
/** Nach dem Laden des Plans: Details der Favoriten und Wächter-Plätze im Hintergrund speichern. */
async function prefetchDetails() {
  if (S.offline || navigator.connection?.saveData) return;
  // dazu der beste Startplatz von heute und morgen: wer am Startplatz ohne Empfang nachschaut, meint meist diesen
  const tops = (S.plan?.days || []).slice(0, 2).map(d => d?.top?.siteId).filter(Boolean);
  const ids = [...new Set([...S.fav, ...WT.list.map(w => w.siteId), ...tops])].filter(id => S.plan && siteById(id)).slice(0, 8);
  for (const id of ids) {
    const k = `${S.level}:${id}`, old = detStoreGet(k);
    if (old && Date.now() - old.at < 20 * 60000) continue;
    S.detail.delete(k);
    try { await loadDetail(id, { quiet: true }); } catch { break; }
  }
}

/* ---------------------------------------------------------------- Bausteine */
const siteById = id => S.plan.sites.find(s => s.id === id);
/** Startplatznamen wie in der Pilotenszene: im Gebiet nur der Name («First»), ausserhalb mit Gebiet («Grindelwald First»). */
const siteArea = s => S.plan?.areas.find(a => a.id === s?.area || a.sites.includes(s?.id));
const nm = s => s?.short || s?.name || '';
const nmFull = s => { const a = siteArea(s)?.name, n = nm(s); return a && s?.short && a !== n && !n.startsWith(a) ? a + ' ' + n : n; };
const areaById = id => S.plan.areas.find(a => a.id === id);
function dayName(i) {
  // nach dem Datum, nicht nach der Position: ein gespeicherter Plan von gestern beginnt mit «Gestern»
  const diff = Math.round((Date.parse(S.plan.dates[i] + 'T12:00:00Z') - Date.parse(todayKey() + 'T12:00:00Z')) / 86400000);
  if (diff === 0) return 'Heute'; if (diff === 1) return 'Morgen'; if (diff === -1) return 'Gestern';
  return new Date(S.plan.dates[i] + 'T12:00:00').toLocaleDateString('de-CH', { weekday: 'short' }).replace('.', '');
}
const dayDate = i => S.plan.dates[i].slice(8) + '.' + S.plan.dates[i].slice(5, 7) + '.';
const winText = b => (b ? `${b.from}–${b.to} Uhr` : 'kein Fenster');

function ribbon(scores, best, o = {}) {
  const h0 = S.plan.h0;
  let h = '';
  for (let i = 0; i < 16; i++) {
    const s = scores[i], hour = h0 + i;
    const c = ['rc'];
    if (num(s)) c.push('s-' + cls(s));
    if (!o.big && best && num(s) && !(hour >= best.from && hour < best.to)) c.push('dim');
    if (o.now === hour) c.push('now');
    if (o.sel === hour) c.push('sel');
    h += o.btn
      ? `<button type="button" class="${c.join(' ')}" style="--i:${i}" data-act="hour" data-h="${hour}" aria-label="${hour} Uhr, ${num(s) ? 'Score ' + s : 'keine Bewertung'}">${num(s) ? s : ''}</button>`
      : `<i class="${c.join(' ')}">${o.big && num(s) ? s : ''}</i>`;
  }
  const label = `Stundenscore 6 bis 21 Uhr${best ? ', bestes Fenster ' + winText(best) : ''}`;
  let out = `<div class="ribbon${o.big ? ' big' : ''}" ${o.btn ? 'role="group"' : 'role="img"'} aria-label="${label}">${h}</div>`;
  if (o.axis) out += `<div class="ribbon-ax" aria-hidden="true">${Array.from({ length: 16 }, (_, i) => `<span>${h0 + i}</span>`).join('')}</div>`;
  return out;
}
const isToday = () => S.plan?.dates[S.day] === todayKey();
const nowHourToday = () => (isToday() ? zhNow().hour : null);

function pill(score, small = true) {
  const c = cls(score);
  return `<div class="pill s-${c}">${num(score) ? score : '–'}${small ? `<small>${DECISION[c]}</small>` : ''}</div>`;
}
/** Score als Ring, der sich füllt (Startplatz-Ansicht). from: Wert davor, damit der Ring beim Stundenwechsel weiterläuft statt neu zu beginnen. */
function ringHtml(score, from = 0) {
  const c = cls(score), v = num(score) ? Math.min(100, Math.max(0, score)) : 0;
  return `<div class="ring r-${c}" role="img" aria-label="Score ${num(score) ? score : 'unbekannt'}, ${DECISION[c]}" style="--p:${v};--from:${Math.min(100, Math.max(0, from))}"><svg viewBox="0 0 80 80" aria-hidden="true"><circle class="ring-bg" cx="40" cy="40" r="34"/><circle class="ring-fg" cx="40" cy="40" r="34" pathLength="100"/></svg><b>${num(score) ? score : '–'}</b></div>`;
}
/** Zahl weich hochzählen (ohne Bewegung bei «Bewegung reduzieren»). */
function countUp(el, from, to, ms = 600) {
  if (!el || !num(to) || !num(from) || from === to || noMotion()) return;
  let t0 = null;
  const step = t => {
    if (!el.isConnected) return;
    if (t0 === null) t0 = t;                       // Zeit des ersten Bildes: dieselbe Uhr wie alle folgenden
    const k = Math.min(1, Math.max(0, (t - t0) / ms));
    el.textContent = Math.round(from + (to - from) * (1 - Math.pow(1 - k, 3)));
    if (k < 1) requestAnimationFrame(step);
  };
  el.textContent = Math.round(from);
  requestAnimationFrame(step);
}
/** Zahlen mit Merker einsammeln (vor dem Neuzeichnen) … */
function numSnap(root) {
  const m = new Map();
  for (const e of root?.querySelectorAll('[data-cu]') || []) m.set(e.dataset.cu, Number(e.textContent));
  return m;
}
/** … und nach dem Neuzeichnen vom alten zum neuen Wert laufen lassen. Ohne alten Wert zählt die Zahl nur, wenn zero gesetzt ist. */
function morphNums(root, prev, ms = 520, zero = false) {
  for (const e of root?.querySelectorAll('[data-cu]') || []) {
    const to = Number(e.textContent), from = prev?.get(e.dataset.cu);
    if (num(from)) countUp(e, from, to, ms); else if (zero) countUp(e, 0, to, ms + 180);
  }
}
/**
 * Kurze Einstiegs-Bewegung nach einem echten Wechsel (Reiter, Tag, erster Stand). Blosses Neuzeichnen bleibt ruhig.
 * dir: -1 früherer Tag, 1 späterer Tag, 0 von unten. prev: Zahlen vor dem Wechsel. first: erster Stand nach dem Öffnen.
 */
let liveT = 0;
function lively(dir = 0, prev = null, first = false) {
  const v = $('#v-' + S.tab), bar = $('#daybar');
  if (!v || noMotion()) return;
  const all = ['live', 'live-l', 'live-r', 'live-first'];
  $$('.view.live').forEach(x => x.classList.remove(...all)); bar.classList.remove('live', 'live-day');
  void v.offsetWidth;                                 // Neustart der Animation erzwingen
  if (S.tab !== 'map') v.classList.add('live', ...(dir ? [dir > 0 ? 'live-r' : 'live-l'] : []), ...(first ? ['live-first'] : []));
  if (first) bar.classList.add('live'); else if (dir) bar.classList.add('live-day');
  morphNums(v, prev, 520, first);
  if (first) morphNums(bar, null, 520, true);
  clearTimeout(liveT);
  liveT = setTimeout(() => { v.classList.remove(...all); bar.classList.remove('live', 'live-day'); }, 1600);
}
/** Gleitende Marke unter dem gewählten Reiter. */
function tabMark() {
  const nav = $('.tabs'), b = nav?.querySelector('[aria-selected="true"]');
  if (!nav) return;
  nav.classList.add('ind');
  nav.style.setProperty('--tx', (b ? b.offsetLeft : 0) + 'px');
  nav.style.setProperty('--tw', (b ? b.offsetWidth : 0) + 'px');
}
/**
 * Windsack: hängt bei Windstille, steht ab etwa 28 km/h waagrecht (wie am Platz: je Ring rund 5 km/h) und flattert
 * mit den Böen. Nur Zierde, die Zahlen stehen daneben.
 */
function sockHtml(speed, gust) {
  if (!num(speed)) return '';
  const v = Math.max(0, speed), g = Math.max(0, (num(gust) ? gust : v) - v);
  const droop = [38, 16, 14, 12, 10], r = [6.2, 5.4, 4.7, 4.1, 3.6, 3.2], L = 8.4;
  const dur = Math.max(0.5, 1.9 - v * 0.05).toFixed(2), d = Math.min(8, 1.2 + v * 0.07 + g * 0.22).toFixed(1);
  let inner = '';
  for (let i = 4; i >= 0; i--) {
    const a = ((1 - Math.min(1, Math.max(0, (v - 5.5 * i) / 5.5))) * droop[i]).toFixed(1);
    inner = `<g class="sock-s" style="--l:${i ? L : 0}px;--a:${a}deg;animation-delay:${(-i * 0.13).toFixed(2)}s"><path class="${i % 2 ? 'sock-w' : 'sock-r'}" d="M0 ${-r[i]}L${L} ${-r[i + 1]}V${r[i + 1]}L0 ${r[i]}z"/>${inner}</g>`;
  }
  return `<svg class="sock" viewBox="0 0 60 50" width="60" height="50" aria-hidden="true" style="--d:${d}deg;--t:${dur}s"><path class="sock-p" d="M9 48V6"/><circle class="sock-p" cx="9" cy="6" r="1.6"/><g transform="translate(10 9)">${inner}</g></svg>`;
}
function starBtn(id) {
  const on = S.fav.has(id);
  return `<button type="button" class="star" data-act="fav" data-id="${esc(id)}" aria-pressed="${on}" aria-label="${on ? 'Favorit entfernen' : 'Als Favorit merken'}"><svg viewBox="0 0 24 24"><path d="M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z" stroke-linejoin="round"/></svg></button>`;
}
const aspectText = s => (s.aspects?.length ? s.aspects.map(dirLabel).join('/') : '');
