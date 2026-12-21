/* AFC – App. Der Server rechnet, die App zeigt an und merkt sich Favoriten, Erfahrungsstufe und Flugbuch. */
'use strict';

/* ---------------------------------------------------------------- Helfer */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const num = v => typeof v === 'number' && Number.isFinite(v);
// Persönliche Einstellungen, die mit dem Konto auf dem Mac gespeichert werden (gleich auf jedem Gerät)
const SYNC_KEYS = new Set(['fav', 'level', 'levelManual', 'pilot']);
const store = {
  get(k, d) { try { const v = localStorage.getItem('afc.' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem('afc.' + k, JSON.stringify(v)); } catch { /* privat/voll */ } if (SYNC_KEYS.has(k)) store.changed?.(); },
  del(k) { try { localStorage.removeItem('afc.' + k); } catch { /* egal */ } if (SYNC_KEYS.has(k)) store.changed?.(); },
  changed: null
};
const APP_VER = '13.1';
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
const todayKey = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Zurich' });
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
async function loadPlan(manual) {
  clearTimeout(loadTimer);
  panoLoad();
  if (!LIVE.timer) liveLoad();
  $('.stamp-btn')?.classList.add('spin');
  // Beim Öffnen sofort den letzten Stand zeigen (schlechter Empfang am Startplatz), deutlich als alt markiert
  if (!S.plan) {
    const c = store.get('plan');
    if (c?.plan && c.level === S.level) { S.plan = c.plan; S.cachedAt = c.at; S.refreshing = true; S.day = defaultDay(c.plan); render(); }
  }
  const ctl = new AbortController(), to = setTimeout(() => ctl.abort(), 15000);
  try {
    const r = await fetch(`/api/plan?level=${S.level}`, { cache: 'no-cache', signal: ctl.signal }).catch(e => { throw e.name === 'AbortError' ? new Error('keine Antwort nach 15 s, schlechter Empfang?') : e; });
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
    clearTimeout(to); S.refreshing = false;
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
const nowHourToday = () => (isToday() ? Number(new Date().toLocaleString('en-GB', { hour: '2-digit', hour12: false, timeZone: 'Europe/Zurich' })) : null);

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

/* ---------------------------------------------------------------- Rendern */
function render() {
  applyTheme();
  renderStamp();
  renderBanner();
  layoutApply();
  if (RUHIG() && S.tab === 'map') S.tab = 'decide';     // Pilotenansicht: die Karte ist die Startseite, ohne eigenen Reiter
  document.body.dataset.tab = S.tab;
  document.body.classList.toggle('col-off', RUHIG() && !!store.get('colOff', false));
  $('#daybar').hidden = !S.plan || (RUHIG() ? !onMap() : !['decide', 'map'].includes(S.tab));
  if (S.plan) renderDaybar();
  for (const t of ['decide', 'learn', 'go', 'book', 'group', 'profile']) $('#v-' + t).hidden = S.tab !== t;
  $('#v-map').hidden = !onMap(); $('#homeTop').hidden = $('#homeSheet').hidden = !(RUHIG() && onMap());
  $$('.tabs button').forEach(b => b.setAttribute('aria-selected', String(b.dataset.tab === S.tab)));
  tabMark();
  if (S.tab === 'decide') { renderDecide(); if (RUHIG()) { renderMap(); requestAnimationFrame(() => { if (SHEET.i > 0) topCompact(true); sheetApply(); }); } }
  else if (S.tab === 'map') renderMap();
  else if (S.tab === 'learn') window.AFCLearnUI?.render($('#v-learn'));
  else if (S.tab === 'go') renderGo();
  else if (S.tab === 'profile') renderProfile();
  else if (S.tab === 'book') renderBook();
  else if (S.tab === 'group') renderGroup();
  if (S.plan && !S.shown) { S.shown = true; lively(0, null, true); }   // erster Stand nach dem Öffnen: Karten gleiten herein, Scores zählen hoch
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
  if (S.refreshing && S.plan) msg = `Zeige letzten Stand von ${when}, neue Daten werden geladen …`;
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
    return `<div class="srow${inGroup ? ' in-grp' : ''}"><button type="button" class="srow-main" data-act="site" data-id="${esc(s.id)}" aria-label="${esc(nmFull(s))} öffnen"><span class="srow-name">${esc(inGroup ? shortName(nm(s), inGroup) : nm(s))}${skyIcon(s.days[S.day].sky, 18)}</span><span class="srow-sub">${s.alt} m · ${esc(aspectText(s))} · ${b ? winText(b) : 'kein Fenster'}${s.blocked ? ' · gesperrt' : ''}${bahnTag(s.id)}</span>${ribbon(s.days[S.day].scores, b, { now: nowH })}</button><div style="display:grid;justify-items:center">${starBtn(s.id)}<div class="mini-pill s-${s.blocked ? 'none' : cls(b?.score)}" data-cu="s:${esc(s.id)}">${s.blocked ? '✕' : b ? b.score : '–'}</div></div></div>`;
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
      <span class="arow-txt"><span class="arow-name">${esc(a.name)}${skyIcon(a.sky?.[S.day], 20, top)}${hasFav ? ' <span class="arow-fav" aria-label="Favorit">★</span>' : ''}${km !== null ? ` <span class="arow-km">${km} km</span>` : ''}</span><span class="arow-sub">${sub}</span>${d ? (top ? dayCurve(best.days[S.day].scores, d.best, nowH) : ribbon(best.days[S.day].scores, d.best, { now: nowH })) : ''}</span>
      ${top && d ? '' : `<span class="mini-pill s-${d ? cls(d.best.score) : 'none'}" data-cu="a:${esc(a.id)}">${d ? d.best.score : '–'}</span>`}</button>
    <button type="button" class="arow-exp" data-act="toggle" data-id="${esc(a.id)}" aria-expanded="${open}" aria-label="${sites.length} ${sites.length === 1 ? 'Startplatz' : 'Startplätze'} ${open ? 'zuklappen' : 'zeigen'}"><span>${sites.length}</span><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 9l7 7 7-7" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg></button>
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
function renderDecide() {
  const el = $('#v-decide');
  if (!S.plan) { el.innerHTML = stateBox(); return; }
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
  el.innerHTML = `
    ${watchLineHtml()}
    ${surveyCard()}
    ${RUHIG() ? '' : headlineHtml(h, p.days[S.day]?.conf, p.days[S.day]?.sky)}
    ${myAskHtml()}
    ${feedbackHtml() || flownAskHtml()}
    ${gearAlertHtml(gearAlerts().filter(x => x.level === 'due'))}
    ${favSites.length ? `<div class="sec-row"><h2 class="sec-h">Meine Startplätze</h2><button type="button" class="btn sec brief-btn" data-act="briefall">${PLAY_SVG} Briefing ${esc(dayName(S.day))}</button>${clipBtn}</div><div class="cards"><article class="card"><div class="rows" style="border-top:0">${favSites.map(s => {
      const b = s.days[S.day].best;
      return `<div class="srow"><button type="button" class="srow-main" data-act="site" data-id="${esc(s.id)}"><span class="srow-name">${esc(nmFull(s))}${skyIcon(s.days[S.day].sky, 18, true)}</span><span class="srow-sub">${s.alt} m · ${b ? winText(b) : 'kein Fenster'}${bahnTag(s.id)}</span>${ribbon(s.days[S.day].scores, b, { now: nowH })}</button><div style="display:grid;justify-items:center">${starBtn(s.id)}<div class="mini-pill s-${cls(b?.score)}" data-cu="f:${esc(s.id)}">${b ? b.score : '–'}</div></div></div>`;
    }).join('')}</div></article></div>` : ''}
    <div class="sec-row"><h2 class="sec-h">Gebiete ${isToday() ? 'heute' : dayName(S.day) === 'Morgen' ? 'morgen' : 'am ' + dayName(S.day)}</h2>
      <div class="sec-tools">${favSites.length ? '' : clipBtn}<div class="seg seg-sm" role="group" aria-label="Sortierung"><button type="button" data-act="sort" data-v="best" aria-pressed="${!near}">Beste</button><button type="button" data-act="sort" data-v="near" aria-pressed="${!!near}" ${S.locating ? 'disabled' : ''}>${S.locating ? 'Suche …' : 'Nähe'}</button></div>
      <button type="button" class="ico-btn" data-act="week" aria-label="Wochenblick" title="Wochenblick"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="18" height="16" rx="2" fill="none" stroke="currentColor" stroke-width="2"/><path d="M3 10h18M8 3v4M16 3v4" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg></button><button type="button" class="ico-btn" data-act="compare" aria-label="Startplätze vergleichen" title="Vergleichen"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 20V10M12 20V4M19 20v-7" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/></svg></button></div></div>
    ${tops.length ? `<div class="tops">${tops.map(x => areaRow(x, true)).join('')}</div>` : ''}
    ${rest.length || shown.length < areas.length ? `<div class="card alist${tops.length ? ' compact' : ''}">${rest.map(x => areaRow(x)).join('')}${shown.length < areas.length ? `<button type="button" class="alist-more" data-act="allareas">Alle ${areas.length} Gebiete zeigen</button>` : ''}</div>` : ''}
    <div class="folds lage-in">${fold('lage', 'Lage der Region', 'Stunde für Stunde: Föhn, Bise, Front, Wind, Basis', '<div id="lageBox"></div>')}</div>
    <p class="fine">Der Score ist eine Einschätzung, keine Freigabe, und AFC kann Fehler machen. K.-o.-Kriterien (Kaltfront, Gewitter, Föhn, zu starker Wind, Regen, Wolke am Start, Rückenwind) deckeln den Score. Den Startentscheid triffst immer du vor Ort. <a href="/nutzung" target="_blank" rel="noopener">Nutzungsbedingungen</a></p>`;
  renderLage();
  skyMount(h);
}
/* ---- «Ruhig» (Dezember 2026): die Karte ist die Startseite. Oben schwebt ein Glas-Panel mit Score und Wetter,
   unten liegt die Liste als Blatt mit drei Stufen (klein, halb, ganz). Auf breiten Bildschirmen steht beides links als Spalte. */
const RUHIG = () => store.get('layout') === 'pilot';
const onMap = () => (RUHIG() ? S.tab === 'decide' : S.tab === 'map');
/**
 * Ansicht umsetzen (Profil › Darstellung): «Listenansicht» wie bisher, «Pilotenansicht» mit der Karte als Startseite.
 * Die Tagesleiste, die Liste und die Wind-Reihen wandern dafür an ihren Platz; alles andere steuert html.ruhig im CSS.
 */
let LAYOUT_ON = null;
function layoutApply() {
  const on = RUHIG(); if (on === LAYOUT_ON) return; LAYOUT_ON = on;
  document.documentElement.classList.toggle('pilotv', on);   // nicht «ruhig»: das ist schon der ruhige Bewegungsmodus
  const main = $('#main'), vmap = $('#v-map');
  if (on) { $('#homeTop').insertBefore($('#daybar'), $('#homePanel')); $('#homeSheet').appendChild($('#v-decide')); $('.lp-wind').append(...$$('#barBody > .wind-row')); }
  else { main.insertBefore($('#daybar'), vmap); main.insertBefore($('#v-decide'), vmap); $('#barBody').append(...$$('.lp-wind > .wind-row')); $('#homeTop').classList.remove('compact'); }
  const lbl = $('.tabs [data-tab="decide"] span'); if (lbl) lbl.textContent = on ? 'Heute' : 'Entscheid';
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
  if (num(rh?.cb)) out.push(`<span class="wx-i">Basis ${Math.round(rh.cb / 50) * 50} m</span>`);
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
    set('base', hr && num(hr.cloudBase) ? hr.cloudBase + ' m' : hr ? '–' : '…');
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
    q('.lc-rb').textContent = num(h.cb) ? (h.cb / 1000).toFixed(1) + ' km' : '–';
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
    [phone ? 'Basis km' : 'Basis in km', h => (num(h.cb) ? `<div class="bc mut" aria-label="Basis ${h.cb} m">${(h.cb / 1000).toFixed(1)}</div>` : '<div class="bc mut">–</div>'), null, true],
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
/* ---- AFC Go: Vorbereiten. Startplatz in der Nähe mit Wind jetzt, «Flug aufzeichnen» (iPhone-App) oder «Flugkarte öffnen»
   (Browser, nur Anzeige), Startcheck und Messwerte. Die Flugkarte (go.js, go.css) lädt erst beim Öffnen. */
const GO_OK_VER = '2026-12';   // Fassung des Hinweises «AFC Go ist kein Fluginstrument», wie auf dem Server
const GO = { mod: null, pending: null, busy: false, rec: false };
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
      <div class="go-hero-h">${GO_SVG}<div><h2>AFC Go</h2><p class="fine">${P ? 'Zeichnet deinen Flug auf, auch mit dunklem Bildschirm. Nach der Landung ist er im Flugbuch.' : 'Die Karte für den Flug: Spur, Steigen, Landeplätze mit Gleitzahl, Lufträume und Kabel.'}</p></div></div>
      ${goSiteHtml(goNear())}
      <button type="button" class="btn go-big" data-act="goopen">${P ? 'Flug aufzeichnen' : 'Flugkarte öffnen'}</button>
      <p class="fine go-sub">${P ? '' : 'Aufzeichnen geht in der iPhone-App, auch mit dunklem Bildschirm. Im Browser zeigt die Karte nur, wo du bist. '}<button type="button" class="linkbtn" data-act="godemo">So sieht es im Flug aus</button></p>
    </div>
    <div id="goPending">${goPendingHtml()}</div>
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
/** Was die Flugkarte (go.js) von der App braucht. */
function goHost() {
  return {
    plan: () => S.plan,
    sites: () => [...(S.plan?.sites || []), ...(S.plan?.unrated || [])],
    landings: () => S.plan?.landings || [],
    perf: () => gliderPerf(),
    pilot: () => { const g = LB.data?.gear?.find(x => x.id === LB.data?.settings?.defaults?.glider); return { name: ME.user?.name || '', glider: g ? [g.brand, g.model].filter(Boolean).join(' ') : '' }; },
    canSave: goCanSave, account: goAccount, plugin: goPlugin, grid: thermalGrid, near: () => goNear()?.s || null,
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
  const items = [
    ['Prognose (MeteoSchweiz ICON über Open-Meteo)', s.forecast, s.forecast?.model],
    ['Höhenwind auf Druckflächen (DWD ICON)', s.pressure],
    ['Zweites Modell (ECMWF) für den Modellvergleich', s.ecmwf],
    ['Wettervarianten (Ensemble) für «wie sicher»', s.ensemble, s.ensemble?.members ? `${s.ensemble.members} Varianten, ${String(s.ensemble.model || '').replace(/_/g, ' ')}` : ''],
    ['Messwerte (SwissMetNet)', s.observations, s.observations?.source],
    ['Wind in der Höhe (WSL-Institut SLF)', s.slf, s.slf?.note],
    ['Föhnindex (MeteoSchweiz)', s.foehn],
    ['Stationsliste', s.stations, s.stations?.note]
  ];
  return `<div class="srcs">${items.map(([n, x, d]) => `<div><span class="dot ${x?.ok ? (x.error ? 'warn' : 'ok') : 'bad'}"></span><span>${esc(n)}<small>${x?.at ? 'Stand ' + timeOf(x.at) + ' Uhr' : 'noch nie geladen'}${d ? ' · ' + esc(d) : ''}${x?.error ? ' · ' + esc(x.error) : ''}</small></span></div>`).join('')}</div>`;
}
/* ---- Status: Open-Meteo-Verbrauch und Update-Hinweis (/api/status) */
const ST = { data: null, busy: false };
async function loadStatus() {
  try { const r = await fetch('/api/status', { cache: 'no-store' }); if (r.ok) ST.data = await r.json(); } catch {}
  renderUpdBanner();
  if (S.tab === 'profile') refreshStatus();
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
  return `<div style="margin-top:12px"><b>MeteoSchweiz direkt (Test)</b> <span class="fine">Läuft parallel, der Score rechnet weiter mit Open-Meteo. Fehler gegen die Messung, zuerst MeteoSchweiz direkt, dann Open-Meteo (kleiner ist besser). ${state}.</span>
    ${m.n ? `<ul class="fine" style="margin:4px 0 0;padding-left:18px">${row(3)}${row(24)}</ul><p class="fine" style="margin:4px 0 0"><b>${verdict}</b>${m.ratio != null ? ` · Fehler im Verhältnis ${f(Math.round(m.ratio * 100))} %` : ''}${days ? `<br>${days}` : ''}</p>` : '<p class="fine" style="margin:4px 0 0">Noch keine Messungen zum Vergleichen.</p>'}</div>`;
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
  const log = store.get('log', []);
  const favs = [...S.fav].map(id => S.plan && siteById(id)).filter(Boolean);
  el.innerHTML = `
    ${pilotCard()}
    ${surveyCard()}
    ${testCard()}
    ${refCard()}
    ${testPanel()}
    <h2 class="prof-h">Mein Fliegen</h2>
    ${pilotPanel()}
    ${ME.user ? `<div class="panel" id="persPanel">${persHtml()}</div>` : ''}
    <div class="panel"><h3>Favoriten</h3>
      ${favs.length ? favs.map(s => `<div class="srow" style="padding-left:0;padding-right:0"><button type="button" class="srow-main" data-act="site" data-id="${esc(s.id)}"><span class="srow-name">${esc(s.name)}</span><span class="srow-sub">${s.alt} m · ${esc(aspectText(s))}</span></button>${starBtn(s.id)}</div>`).join('') : '<p class="fine" style="margin:0">Noch keine Favoriten. Tippe in der Startplatz-Ansicht auf den Stern.</p>'}</div>
    <h2 class="prof-h">App</h2>
    <div class="panel"><h3>Benachrichtigungen</h3><div id="pushPanel">${pushHtml()}</div></div>
    ${ME.user ? `<div class="panel"><h3>iPhone-Widget</h3><div id="wgPanel">${widgetHtml()}</div></div>` : ''}
    <div class="panel"><h3>AFC und Updates</h3><div id="statusPanel">${statusHtml()}</div></div>
    <div class="panel"><h3>Darstellung</h3>
      <div class="seg" role="group" aria-label="Ansicht">${[['list', 'Listenansicht'], ['pilot', 'Pilotenansicht']].map(([k, n]) => `<button type="button" data-act="layoutset" data-v="${k}" aria-pressed="${(k === 'pilot') === RUHIG()}">${n}</button>`).join('')}</div>
      <p class="fine" style="margin-bottom:10px">«Listenansicht»: Gebiete als Liste, Karte im eigenen Reiter. «Pilotenansicht»: die Karte ist die Startseite, Score und Wetter schweben oben, die Liste lässt sich hochziehen. Mit eigener Schrift und ruhigeren Farben.</p>
      <div class="seg" role="group" aria-label="Darstellung">${[['auto', 'Automatisch'], ['light', 'Hell'], ['dark', 'Dunkel'], ['sun', 'Sonne']].map(([k, n]) => `<button type="button" data-act="theme" data-v="${k}" aria-pressed="${S.theme === k}">${n}</button>`).join('')}</div>
      <p class="fine">«Sonne»: grössere Schrift und starker Kontrast, gut lesbar draussen am Startplatz. Schnell ein- und ausschalten mit dem Sonnen-Knopf oben.</p>
      <div class="seg" role="group" aria-label="Bewegung" style="margin-top:10px">${[['full', 'Volle Bewegung'], ['calm', 'Ruhig']].map(([k, n]) => `<button type="button" data-act="motion" data-v="${k}" aria-pressed="${(k === 'calm') === MO.calm}">${n}</button>`).join('')}</div>
      <p class="fine">«Ruhig»: weniger leuchtende Teilchen in 3D, kein Schein, langsamer und ohne Anflug ins Tal beim Öffnen. Die Daten bleiben gleich.</p>
      <div class="seg" role="group" aria-label="Himmel live" style="margin-top:10px">${[['on', 'Himmel live'], ['off', 'Einfaches Bild']].map(([k, n]) => `<button type="button" data-act="skyset3d" data-v="${k}" aria-pressed="${(k === 'on') === (store.get('skyLive', SKY_DEFAULT) !== false)}">${n}</button>`).join('')}</div>
      <p class="fine">«Himmel live»: oben in der Listenansicht dein Lieblingsstartplatz in echtem 3D, mit Licht, Wolken und Wind von jetzt. «Einfaches Bild» zeigt nur die gezeichnete Bergkette (spart Akku). Ist ein Gerät zu langsam, bleibt das Bild von selbst stehen.</p>
      <div class="seg" role="group" aria-label="Haptik" style="margin-top:10px">${[['on', 'Haptik an'], ['off', 'Haptik aus']].map(([k, n]) => `<button type="button" data-act="hapticset" data-v="${k}" aria-pressed="${(k === 'on') === (store.get('haptic', RUHIG()) !== false)}">${n}</button>`).join('')}</div>
      <p class="fine">Ein feines Tippen beim Antippen, beim Ziehen der Liste und am Zeitregler. Auf dem iPhone ab iOS 18, auf Android überall.</p>
      <div class="seg" role="group" aria-label="3D-Look" style="margin-top:10px">${[['glow', 'Hell mit Leuchten'], ['dark', 'Nacht-Look'], ['day', 'Ohne Leuchten']].map(([k, n]) => `<button type="button" data-act="glowset" data-v="${k}" aria-pressed="${k === (!MO.glow ? 'day' : MO.dark ? 'dark' : 'glow')}">${n}</button>`).join('')}</div>
      <p class="fine">Look: «Hell mit Leuchten» lässt die Karte fast wie am Tag, Wind und Thermik leuchten trotzdem. «Nacht-Look» dunkelt alles stark ab. «Ohne Leuchten» zeigt die Karte in normalen Farben.</p>
      <div class="seg" role="group" aria-label="3D-Grafik" style="margin-top:10px">${[['old', 'Bewährt'], ['new', 'Neue 3D-Welt (Test)']].map(([k, n]) => `<button type="button" data-act="w3set" data-v="${k}" aria-pressed="${(k === 'new') === w3On()}">${n}</button>`).join('')}</div>
      <p class="fine">«Neue 3D-Welt»: echte Bäume, Häuser, Wolken und Licht (Three.js). Noch im Test: wenn es auf deinem Gerät ruckelt, wieder «Bewährt» wählen.</p></div>
    <div class="panel"><h3>Hilfe</h3><div class="btn-row" style="justify-content:flex-start;flex-wrap:wrap"><button class="btn sec" type="button" data-act="intro">Einführung nochmals ansehen</button>${ME.user ? '<button class="btn sec" type="button" data-act="feedback">Rückmeldung an Lars</button>' : ''}</div></div>
    ${accountPanel()}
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
  if (ME.user && !WG.data && !WG.req) WG.req = jsonPost('/api/me/widget', undefined, 'GET').then(j => { WG.data = j; const x = $('#wgPanel'); if (x) x.innerHTML = widgetHtml(); }).catch(() => {}).finally(() => { WG.req = null; });
  if (ME.user && (!PERS.data || PERS.level !== S.level) && !PERS.req) persLoad().then(() => { const x = $('#persPanel'); if (x) x.innerHTML = persHtml(); }).catch(() => {});
  if (isAdminMe() && !ADM.data && !ADM.req) ADM.req = adminLoad().then(() => { if (S.tab === 'profile') renderProfile(); }).catch(() => {}).finally(() => { ADM.req = null; });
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
  if (!site || d < 0) return null;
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
  else parts.push('iCloud Drive ist auf diesem Mac nicht eingeschaltet, die Sicherung liegt nur auf dem Mac (AFC/data/backups/flugbuch).');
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
    if (r.dup) { dup++; continue; }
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
  const startPl = [...(S.plan?.sites || []), ...(S.plan?.unrated || [])], landPl = S.plan?.landings || [];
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
const INTRO_VER = 2;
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
  test: `<svg viewBox="0 0 240 120" aria-hidden="true"><g class="ia-pop" style="--d:.1s"><path d="M40 20h110a10 10 0 0 1 10 10v34a10 10 0 0 1-10 10H78l-18 16V74H40a10 10 0 0 1-10-10V30a10 10 0 0 1 10-10z" class="ia-card"/><rect x="46" y="34" width="70" height="6" rx="3" class="ia-l1"/><rect x="46" y="48" width="98" height="5" rx="2.5" class="ia-l2"/></g>
    <g class="ia-pop" style="--d:.55s"><path d="M200 46h-78a10 10 0 0 0-10 10v30a10 10 0 0 0 10 10h56l16 14V96h6a10 10 0 0 0 10-10V56a10 10 0 0 0-10-10z" class="ia-go"/><path d="M146 71l8 8 16-17" class="ia-ico"/></g></svg>`
};
const INTRO = [
  ['Willkommen bei AFC', 'AFC rechnet für jeden Startplatz im Berner Oberland stündlich aus, wie gut und wie sicher ein Start ist. Ab 80 Punkten sieht es gut aus, von 55 bis 79 nur mit Vorsicht, darunter besser am Boden bleiben.', 'score'],
  ['Immer mit Begründung', 'Tippe auf einen Startplatz: Unter «Kurz erklärt» steht, warum es passt oder nicht, zum Beispiel Rückenwind, Böen, Wolke am Start oder Gewitter am Nachmittag. Fahr mit dem Finger über die Stundenleiste, dann folgen Ring, Wind und Gründe sofort. Seitlich wischen wechselt den Tag, ganz oben herunterziehen holt die neuste Prognose.', 'why'],
  ['Die Karte lebt', 'Auf der Karte lässt der Play-Knopf den ganzen Tag ablaufen: Sonne und Schatten wandern, die Thermik baut auf, der Wind fliesst dem Gelände entlang. Tippe irgendwo hin, dann erklärt AFC, warum es dort steigt oder nicht. «3D» zeigt denselben Tag als Überflug mit Wolken und Nebelmeer, mit «Route» planst du eine Strecke von A nach B.', 'film'],
  ['Startplatz und Flug in 3D', 'Bei jedem Startplatz zeigt «In 3D ansehen» den Berg mit Kabeln, Lee, Wind und der Landevolte. Im Flugbuch fliegst du einen Flug mit IGC-Datei nochmals ab und siehst, wo die Prognose gestimmt hat. Mit «+ Flug» fliegen weitere eigene Flüge oder die IGC-Dateien deiner Kollegen gleichzeitig mit.', 'd3'],
  ['Briefing in 15 Sekunden', 'Merke dir deine Startplätze mit dem Stern. «Briefing» zeigt für jeden einen kurzen Film mit Score, bestem Fenster und den wichtigsten Gründen. Du kannst ihn als Video sichern oder in der Gruppe teilen. Im Flugbuch macht «Rückblick» aus deinem Flugjahr einen Film, und «Vergleichen» lässt zwei Startplätze Stunde für Stunde gegeneinander laufen.', 'brief'],
  ['Testphase: deine Rückmeldung zählt', 'Unter «Profil» trägst du Erfahrung und Schirm ein, daraus wählt AFC deine Grenzen. Beim Sprechblasen-Knopf oben rechts schickst du Lars jederzeit eine Idee oder einen Fehler, und nach jedem Flug fragt AFC kurz, ob die Prognose gestimmt hat. AFC ersetzt nie deine eigene Beurteilung am Startplatz.', 'test']
];
// Erster Start: nur das Wichtigste in drei kurzen Schritten. Die ganze Tour bleibt unter Profil › Hilfe.
const INTRO_FIRST = [
  ['Willkommen bei AFC', 'Jeder Startplatz bekommt stündlich einen Score. Ab 80 sieht es gut aus, ab 55 nur mit Vorsicht, darunter besser am Boden bleiben.', 'score'],
  ['Immer mit Begründung', 'Tippe auf einen Startplatz. Unter «Kurz erklärt» steht, warum es passt oder nicht.', 'why'],
  ['Deine Rückmeldung zählt', 'Nach jedem Flug fragt AFC kurz, ob die Prognose gestimmt hat. AFC ersetzt nie deine eigene Beurteilung am Startplatz.', 'test']
];
function showIntro(i = 0, list = INTRO) {
  if (ME.gate === 'terms') { setTimeout(() => showIntro(i, list), 1500); return; }   // erst nach Annahme der Nutzungsbedingungen
  const L = list, last = i === L.length - 1, [t, x, art] = L[i];
  if (L === INTRO_FIRST) useAdd('flow', 'intro' + (i + 1));
  const needProfile = store.get('pilot')?.flights == null;
  const d = dlg('#msgDlg', `<div class="dlg-in intro"><div class="dlg-h"><h2 id="msgDlgT">${esc(t)}</h2><button class="x-btn" type="button" data-intro="end" aria-label="Schliessen">×</button></div>
    <div class="intro-art">${INTRO_ART[art] || ''}</div>
    <p>${esc(x)}</p>
    <div class="intro-dots" aria-label="Schritt ${i + 1} von ${L.length}">${L.map((_, k) => `<span class="${k === i ? 'on' : ''}"></span>`).join('')}</div>
    <div class="btn-row">${i ? `<button class="btn sec" type="button" data-intro="${i - 1}">Zurück</button>` : `<button class="btn sec" type="button" data-intro="end">Überspringen</button>`}<button class="btn" type="button" data-intro="${last ? (needProfile ? 'profile' : 'end') : i + 1}" autofocus>${last ? (needProfile ? 'Kurz einrichten' : 'Los gehts') : 'Weiter'}</button></div></div>`);
  d.onclick = e => {
    const b = e.target.closest('[data-intro]'); if (!b) return;
    const v = b.dataset.intro;
    if (/^\d+$/.test(v)) return showIntro(Number(v), L);
    d.onclick = null; store.set('intro', INTRO_VER); closeDlg(d);
    if (L === INTRO_FIRST) useAdd('flow', last ? 'intro-done' : 'intro-skip');
    if (INTRO3D.after && v !== 'profile') { INTRO3D.after = false; INTRO3D.want = true; setTimeout(introFlight, 450); }   // nach der Einführung einmal ins Tal fliegen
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
const SIDE4 = ['Nordseite', 'Ostseite', 'Südseite', 'Westseite'], LIE8 = ['nördlich', 'nordöstlich', 'östlich', 'südöstlich', 'südlich', 'südwestlich', 'westlich', 'nordwestlich'];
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
  return `<p class="fine" style="margin:4px 0 0">${where}. ${v.mine ? 'Deine Volte bleibt davon weg.' : `Volte auf der ${sd}, weg vom Kabel${v.turn ? ', Endanflug darum etwas schräg zum Wind' : ''}.`}</p>`;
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
      ${h != null ? volteCabText(vf) : ''}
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
    toast(!on ? 'Wächter beendet' : j.devices ? 'Wächter aktiv. AFC meldet sich, wenn es kippt.' : 'Wächter aktiv, aber noch kein Gerät für Benachrichtigungen angemeldet (Profil › Benachrichtigungen).');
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
  try { const r = await fetch('/api/live', { headers: { 'X-AFC-Client': clientId } }); const j = r.ok ? await r.json() : null; LIVE.data = j?.ok ? j : null; } catch { LIVE.data = null; }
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
  return `<p class="bahn-note${x.k === 'zu' ? ' zu' : ''}" role="note">${BAHN_SVG}<span>${esc(x.txt)}${x.k === 'zu' ? ' Der Score bleibt gleich, er bewertet nur das Wetter.' : ''}${weg}<small>${src}${link}</small></span></p>`;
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
        <span><b>${hr.cloudMargin != null ? (hr.cloudMargin >= 0 ? '+' : '') + hr.cloudMargin : '–'}</b><small>Basis m</small></span>
        <span><b>${hr.pop ?? '–'}%</b><small>Regen</small></span>
      </div>
      ${S.day === 0 ? liveSiteHtml(s.id) : ''}
      ${camFigHtml(s)}
      ${actionsHtml}
    </div>` : `<div class="empty">Für diesen Tag gibt es keine Bewertung.</div>${actionsHtml}`;
  const whyHtml = whyList.length ? `<ul class="why">${whyList.map(f => `<li class="why-${f.lvl}"><span class="why-i" aria-label="${f.lvl === 'ok' ? 'in Ordnung' : f.lvl === 'warn' ? 'beachten' : 'nicht fliegbar'}">${f.lvl === 'ok' ? '✓' : f.lvl === 'warn' ? '!' : '✕'}</span><b>${esc(f.k)}</b><span>${esc(f.t)}</span></li>`).join('')}</ul>` : '';
  const reasonsFold = hr ? fold('reasons', 'Warum dieser Score', hr.hard.length ? `${hr.hard.length} K.-o.-${hr.hard.length === 1 ? 'Kriterium' : 'Kriterien'}` : nWarn ? `${nWarn} ${nWarn === 1 ? 'Punkt' : 'Punkte'} beachten` : `${whyList.length || 'alle'} Punkte geprüft, alles gut`,
    `${whyHtml}${hr.hard.length ? `<ul class="ko">${hr.hard.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}${hr.reasons.filter(x => !x.startsWith('Für dich: ')).length ? `<ul class="rs">${hr.reasons.filter(x => !x.startsWith('Für dich: ')).map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}`) : '';
  const windFold = hr ? fold('windkv', 'Wind und Wolken', `${hr.speed ?? '–'} km/h aus ${dirLabel(hr.dir)}, Böen ${hr.gust ?? '–'}${hr.sky ? ', ' + SKY_T[hr.sky].toLowerCase() : ''}`, `<div class="kv">
        <div class="kv-wind"><b>${hr.speed ?? '–'} ${arrow(hr.dir)}</b><span>Wind km/h aus ${dirLabel(hr.dir)} (${hr.dir ?? '–'}°)</span>${sockHtml(hr.speed, hr.gust)}</div>
        <div><b>${hr.gust ?? '–'}</b><span>Böen km/h</span></div>
        <div><b>${hr.cloudMargin ?? '–'} m</b><span>Wolkenbasis über Start${hr.cloudBase ? ' (Basis ' + hr.cloudBase + ' m)' : ''}</span></div>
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
  const table = hrs.length ? `<div class="hours-tbl"><table><thead><tr><th>Uhr</th><th><span class="sr">Wetter</span></th><th>Score</th><th>Wind</th><th>Böen</th><th>Dir.</th><th>Basis</th><th>Regen</th></tr></thead><tbody>${hrs.map(h => `<tr class="${h.h === hr?.h ? 'sel' : ''}" data-act="hour" data-h="${h.h}" tabindex="0"><td>${h.h}</td><td>${skyIcon(h.sky ? { k: h.sky, cloud: h.cloud } : null, 22)}</td><td><b class="mini-pill s-${cls(h.score)}" style="display:inline-block">${h.score}</b></td><td>${h.speed ?? '–'}</td><td>${h.gust ?? '–'}</td><td>${arrow(h.dir)} ${dirLabel(h.dir)}</td><td>${h.cloudBase ?? '–'}</td><td>${h.pop ?? '–'} %</td></tr>`).join('')}</tbody></table></div>` : '';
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
    ${S.day === 0 && !d._savedAt && ME.src?.radar !== false ? fold('radar', 'Regen jetzt', 'wird geprüft …', '<div id="radarNear"><p class="fine" style="margin:0">Regenradar wird geprüft …</p></div>', { sumId: 'radarSum' }) : ''}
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

/* ---------------------------------------------------------------- Karte */
const SWT = (layer, ext = 'jpeg') => `https://wmts.geo.admin.ch/1.0.0/${layer}/default/current/3857/{z}/{x}/{y}.${ext}`;
const BASES = {
  color: { url: SWT('ch.swisstopo.pixelkarte-farbe'), attr: '© <a href="https://www.swisstopo.admin.ch/">swisstopo</a>', max: 18 },
  grey: { url: SWT('ch.swisstopo.pixelkarte-grau'), attr: '© <a href="https://www.swisstopo.admin.ch/">swisstopo</a>', max: 18 },
  photo: { url: SWT('ch.swisstopo.swissimage'), attr: '© <a href="https://www.swisstopo.admin.ch/">swisstopo</a>', max: 18 },
  osm: { url: 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', attr: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>-Mitwirkende', max: 18, subdomains: 'abc' }
};
const KK7 = layer => `https://thermal.kk7.ch/tiles/${layer}/{z}/{x}/{y}.png?src=${encodeURIComponent(location.hostname || 'afc')}`;
const KK7_ATTR = '<a href="https://thermal.kk7.ch">thermal.kk7.ch</a> (<a href="https://creativecommons.org/licenses/by-nc-sa/4.0/">CC BY-NC-SA</a>)';
const OVERLAYS = {
  slope: { url: SWT('ch.swisstopo.hangneigung-ueber_30', 'png'), name: 'Hangneigung', opacity: 0.55 },
  // kk7: Auswertung von rund 3,8 Mio. Flügen (XContest, DHV-XC, Leonardo u. a.), CC BY-NC-SA 4.0, nur nicht-kommerziell
  kk7thermal: { url: KK7('thermals_all_all'), name: 'Thermik aus Flügen (kk7)', opacity: 0.6, tms: true, maxNative: 12, attr: KK7_ATTR },
  kk7sky: { url: KK7('skyways_all_all'), name: 'Skyways aus Flügen (kk7)', opacity: 0.6, tms: true, maxNative: 13, attr: KK7_ATTR }
};
const M = { map: null, base: null, baseKey: null, ov: {}, group: null, me: null, errs: {}, loaded: 0 };

/** Quellen, die nur nicht-kommerziell erlaubt sind, blendet die bezahlte Version aus (Server: AFC_KOMMERZIELL=1). */
function applySrc(src) {
  if (!src) return;
  ME.src = src;
  if (!src.kk7) { delete OVERLAYS.kk7thermal; delete OVERLAYS.kk7sky; }
  for (const [k, on] of [['kk7thermal', src.kk7], ['kk7sky', src.kk7], ['radar', src.radar]]) { if (!on) $(`#layerPanel input[value="${k}"]`)?.closest('label')?.remove(); }
}
/* ---- Regenradar von MeteoSchweiz (1 km, alle 5 Minuten, Open Data) über den eigenen Server, /api/radar. */
const RAD = { frames: [], at: 0, layer: null, timer: null, near: new Map() };
async function radarFrames(force) {
  if (!force && RAD.frames.length && Date.now() - RAD.at < 5 * 60000) return RAD.frames;
  const r = await fetch('/api/radar', { cache: 'no-store' });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.frames?.length) throw new Error(j.error || 'Radar nicht verfügbar');
  RAD.frames = j.frames; RAD.at = Date.now();
  return RAD.frames;
}
const radarUrl = ts => `/api/radar/${ts}/{z}/{x}/{y}.png`;
async function setRadar(on) {
  if (on && ME.src?.radar === false) return;
  const keep = store.get('ov', {}); keep.radar = on; store.set('ov', keep);
  clearInterval(RAD.timer); RAD.timer = null;
  if (RAD.layer) { M.map?.removeLayer(RAD.layer); RAD.layer = null; }
  const chip = $('#radarChip');
  if (!on || !M.map) { if (chip) chip.hidden = true; return; }
  const draw = async force => {
    try {
      const f = await radarFrames(force), ts = f.at(-1);
      if (!RAD.layer) RAD.layer = L.tileLayer(radarUrl(ts), { opacity: 0.75, maxNativeZoom: 10, maxZoom: 18, zIndex: 450, attribution: 'Radar: Quelle <a href="https://www.meteoschweiz.admin.ch/" target="_blank" rel="noopener">MeteoSchweiz</a>' }).addTo(M.map);
      else RAD.layer.setUrl(radarUrl(ts));
      chip.textContent = `Regenradar ${timeOf(new Date(ts * 1000).toISOString())} Uhr`; chip.hidden = false;
    } catch (e) { chip.textContent = 'Regenradar: ' + errTxt(e); chip.hidden = false; }
  };
  await draw(false);
  RAD.timer = setInterval(() => { if (onMap()) draw(true); }, 10 * 60000);
}
/* ---- Wolken jetzt (EUMETSAT, /api/sat): sichtbares Bild 500 m, nur wo die Wolkenmaske Wolken sieht (Schnee bleibt weg).
   Gleicher Ausschnitt wie das Geländeraster: Karte und 3D legen das Bild direkt über das Gelände. */
const SAT = { info: null, at: 0, cv: null, key: '', layer: null, timer: null, film: null, filmReq: null, raf: 0, playing: false };
const satStamp = iso => iso.slice(0, 16).replace(/[-:T]/g, '');
const loadImg = url => new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => no(new Error('Satellitenbild nicht geladen')); i.src = url; });
/** Rohdaten eines Satellitenbilds: Wolkenanteil (0–1 je Pixel, aus dem Snow RGB oder der Maske), Helligkeit und Streckung. */
function satPrep(g, vis, snow, clm) {
  if (!snow && !clm) throw new Error('Wolkenmaske nicht verfügbar');
  const w = g.nx * 2, h = g.ny * 2, cv = document.createElement('canvas'); cv.width = w; cv.height = h;
  const ctx = cv.getContext('2d', { willReadFrequently: true });
  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(snow || clm, 0, 0, w, h); const m = ctx.getImageData(0, 0, w, h).data;
  const n = w * h, cloud = new Uint8Array(n), bri = new Uint8Array(n);
  for (let j = 0, i = 0; j < n; j++, i += 4) {
    // Snow RGB: Blau hoch und mindestens so stark wie Rot = Wolke; Schnee ist rot-orange, Wald und Wiese grün-braun (Blau tief).
    // Maske (Ersatz): Rot 40 = klar, 220 = Wolke
    const r = m[i], b = m[i + 2];
    cloud[j] = Math.round(255 * (snow ? Math.max(0, Math.min(1, (b - 175) / 60)) * Math.max(0, Math.min(1, (b - r + 25) / 40)) : Math.max(0, Math.min(1, (r - 40) / 180))));
  }
  ctx.clearRect(0, 0, w, h); ctx.drawImage(vis, 0, 0, w, h);
  const px = ctx.getImageData(0, 0, w, h).data;
  for (let j = 0, i = 0; j < n; j++, i += 4) bri[j] = px[i];
  // Helligkeit strecken: bei tiefer Sonne (Winter, Abend) ist das ganze Bild dunkel; Mass = helle Wolken im Ausschnitt
  const hist = new Uint32Array(256); let nc = 0;
  for (let j = 0; j < n; j += 4) if (cloud[j] > 170) { hist[bri[j]]++; nc++; }
  let p95 = 255; for (let v = 255, acc = 0; v > 0; v--) { acc += hist[v]; if (acc >= nc * 0.05) { p95 = v; break; } }
  return { w, h, cloud, bri, gain: 255 / Math.max(60, p95), cv };
}
/** Wolkenbild malen: nur wo Wolken sind, hell nach dem sichtbaren Bild (Alpha bis 235). */
function satPaint(p, gain = p.gain) {
  const cv = p.cv, ctx = cv.getContext('2d', { willReadFrequently: true }), im = ctx.createImageData(p.w, p.h), px = im.data;
  for (let j = 0, i = 0; j < p.cloud.length; j++, i += 4) {
    const cl = p.cloud[j] / 255, b = Math.min(1, p.bri[j] * gain / 255);
    const a = cl * Math.max(0, Math.min(1, (b - 0.12) / 0.45)), c = Math.round(170 + 85 * b);
    px[i] = c; px[i + 1] = c; px[i + 2] = Math.min(255, c + 6); px[i + 3] = Math.round(235 * a);
  }
  ctx.putImageData(im, 0, 0);
  return cv;
}
const satImgs = f => Promise.all([loadImg(`/api/sat/vis/${satStamp(f.vis)}.png`), loadImg(`/api/sat/snow/${satStamp(f.vis)}.png`).catch(() => null), loadImg(`/api/sat/clm/${satStamp(f.clm)}.png`).catch(() => null)]);
/** Zusammengesetztes Wolkenbild (Canvas) und Zeiten, höchstens alle 5 Minuten neu. */
async function satClouds(force) {
  if (!force && SAT.cv && Date.now() - SAT.at < 5 * 60000) return SAT;
  const r = await fetch('/api/sat', { cache: 'no-store' }), j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || 'Satellit nicht verfügbar');
  const key = j.vis + j.clm;
  if (key !== SAT.key) {
    const g = await thermalGrid(), [vis, snow, clm] = await satImgs(j);
    SAT.cv = satPaint(satPrep(g, vis, snow, clm)); SAT.key = key;
  }
  SAT.info = j; SAT.at = Date.now();
  return SAT;
}
/** Film der letzten zwei Stunden: [{ t (ms), iso, cv, key }], älteste zuerst. Helligkeit über drei Bilder geglättet, damit nichts flackert.
    onStep(geladen, alle) meldet den Fortschritt. */
async function satFilm(onStep) {
  const s = await satClouds(false), fr = s.info?.frames || [];
  if (fr.length < 2) throw new Error('zu wenig Bilder bei Tag für einen Film');
  const key = fr[0].vis + fr.at(-1).vis;
  if (SAT.film?.key === key) return SAT.film;
  SAT.filmReq ||= (async () => {
    const g = await thermalGrid(); let done = 0;
    onStep?.(0, fr.length);
    // je 3 Bilder gleichzeitig: schnell, ohne den Server mit 39 Anfragen auf einmal zu überfahren
    const preps = new Array(fr.length); let next = 0;
    await Promise.all([0, 1, 2].map(async () => {
      while (next < fr.length) {
        const k = next++;
        try { const [v, sn, cm] = await satImgs(fr[k]); preps[k] = satPrep(g, v, sn, cm); } catch { preps[k] = null; }
        onStep?.(++done, fr.length);
      }
    }));
    const ok = fr.map((f, k) => ({ f, p: preps[k] })).filter(x => x.p);
    if (ok.length < 2) throw new Error('Satellitenbilder nicht geladen');
    const frames = ok.map((x, k) => {
      const nb = ok.slice(Math.max(0, k - 1), k + 2).map(y => y.p.gain).sort((a, b) => a - b);
      const cv = satPaint(x.p, nb[nb.length >> 1]);
      return { t: Date.parse(x.f.vis), iso: x.f.vis, cv, key: 'film' + x.f.vis };
    });
    SAT.film = { key, frames };
    return SAT.film;
  })().finally(() => { SAT.filmReq = null; });
  return SAT.filmReq;
}
/** Abspielen: u läuft von 0 bis zum letzten Bild (1 Bild = FILM_MS), danach kurz stehen und von vorn. Zwischen zwei Bildern weich überblendet. */
const SAT_FILM_MS = 650, SAT_FILM_HOLD = 1400;
function satFilmPos(n, ms) { const run = (n - 1) * SAT_FILM_MS, ph = Math.max(0, ms) % (run + SAT_FILM_HOLD); return Math.min(n - 1, ph / SAT_FILM_MS); }
const satClock = ms => { const d = new Date(ms), day = d.toLocaleDateString('sv-SE', { timeZone: 'Europe/Zurich' }) === todayKey() ? '' : d.toLocaleDateString('de-CH', { day: 'numeric', month: 'numeric', timeZone: 'Europe/Zurich' }) + ' '; return day + d.toLocaleTimeString('de-CH', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Zurich' }); };
async function satFilmMap(on) {
  cancelAnimationFrame(SAT.raf); SAT.raf = 0; SAT.playing = false;
  const chip = $('#satChip'), btn = chip?.querySelector('.sat-play');
  if (!on) {
    btn?.setAttribute('aria-pressed', 'false');
    if (SAT.layer && SAT.cv) SAT.layer.blend(SAT.cv);
    if (SAT.info) satChipText(satLabel(SAT.info));
    return;
  }
  if (!SAT.layer) return;
  btn?.classList.add('busy');
  let film;
  try { film = await satFilm((k, n) => satChipText(`Film lädt ${k} von ${n} Bildern`)); }
  catch (e) { btn?.classList.remove('busy'); satChipText('Satellitenfilm: ' + errTxt(e)); return; }
  finally { btn?.classList.remove('busy'); }
  if (!SAT.layer || !store.get('ov', {}).sat) return;
  const fr = film.frames, t0 = performance.now();
  SAT.playing = true; btn?.setAttribute('aria-pressed', 'true');
  let lastLbl = '';
  const step = ts => {
    if (!SAT.playing || !SAT.layer) return;
    if (!onMap()) return satFilmMap(false);
    const u = noMotion() ? Math.floor(satFilmPos(fr.length, ts - t0)) : satFilmPos(fr.length, ts - t0), i = Math.floor(u), f = u - i;
    SAT.layer.blend(fr[i].cv, fr[i + 1]?.cv, fr[i + 1] ? f : 0);
    const lbl = `Wolken (Satellit) ${satClock(fr[i].t + f * ((fr[i + 1]?.t ?? fr[i].t) - fr[i].t))} Uhr · letzte 2 h`;
    if (lbl !== lastLbl) { satChipText(lbl); lastLbl = lbl; }
    SAT.raf = requestAnimationFrame(step);
  };
  SAT.raf = requestAnimationFrame(step);
}
function satChipText(t) { const el = $('#satChip .sat-txt'); if (el) el.textContent = t; }
function satLabel(j) {
  const t = new Date(j.vis), today = t.toLocaleDateString('sv-SE', { timeZone: 'Europe/Zurich' }) === todayKey();
  return `Wolken (Satellit) ${today ? '' : t.toLocaleDateString('de-CH', { day: 'numeric', month: 'numeric', timeZone: 'Europe/Zurich' }) + ' '}${timeOf(j.vis)} Uhr${j.day ? '' : ', letztes Bild bei Tag'}`;
}
async function setSat(on) {
  const keep = store.get('ov', {}); keep.sat = on; store.set('ov', keep);
  clearInterval(SAT.timer); SAT.timer = null;
  if (SAT.layer) { M.map?.removeLayer(SAT.layer); SAT.layer = null; }
  const chip = $('#satChip');
  satFilmMap(false);
  if (!on || !M.map) { if (chip) chip.hidden = true; return; }
  if (!chip.querySelector('.sat-txt')) chip.innerHTML = `<button type="button" class="sat-play film-btn" data-act="satfilm" aria-pressed="false" aria-label="Wolken der letzten 2 Stunden abspielen" title="Letzte 2 Stunden abspielen">${PLAY_SVG}</button><span class="sat-txt"></span>`;
  const draw = async force => {
    try {
      const s = await satClouds(force), g = await thermalGrid();
      if (SAT.playing) return;
      if (!store.get('ov', {}).sat) return;
      if (!SAT.layer) {
        if (!M.map.getPane('sat')) M.map.createPane('sat').style.zIndex = 430;
        SAT.layer = new CanvasOverlay('', thermalBounds(g), { pane: 'sat', opacity: 1, className: 'sat-img', interactive: false, w: s.cv.width, h: s.cv.height, attribution: 'Wolken: <a href="https://www.eumetsat.int" target="_blank" rel="noopener">EUMETSAT</a>' }).addTo(M.map);
      }
      SAT.layer.blend(s.cv);
      satChipText(satLabel(s.info)); chip.hidden = false;
      chip.querySelector('.sat-play').hidden = (s.info.frames || []).length < 2;
    } catch (e) { satChipText('Satellit: ' + errTxt(e)); chip.hidden = false; }
  };
  await draw(false);
  SAT.timer = setInterval(() => { if (onMap()) draw(true); }, 10 * 60000);
}
/** Regen auf dem Radar in der Nähe eines Ortes: nächster Regen (km, Richtung) jetzt und vor 20 Minuten.
    Der Server rechnet direkt im 1-km-Raster von MeteoSchweiz (genauer und viel weniger Daten als über Kacheln). */
async function radarNear(lat, lon, radiusKm = 30) {
  const key = `${lat.toFixed(3)},${lon.toFixed(3)}`, hit = RAD.near.get(key);
  if (hit && Date.now() - hit.at < 5 * 60000) return hit.v;
  const r = await fetch(`/api/radar/near?lat=${lat.toFixed(4)}&lon=${lon.toFixed(4)}&r=${radiusKm}`, { cache: 'no-store' });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || 'Radar nicht verfügbar');
  const v = { ts: j.ts, radiusKm: j.radiusKm, now: j.now, before: j.before };
  RAD.near.set(key, { at: Date.now(), v });
  return v;
}
const DIR8 = ['Norden', 'Nordosten', 'Osten', 'Südosten', 'Süden', 'Südwesten', 'Westen', 'Nordwesten'];
const dir8 = deg => DIR8[Math.round(deg / 45) % 8];
const DIR8_ADJ = ['nördlich', 'nordöstlich', 'östlich', 'südöstlich', 'südlich', 'südwestlich', 'westlich', 'nordwestlich'];
function radarNearHtml(v) {
  const when = timeOf(new Date(v.ts * 1000).toISOString());
  if (!v.now) return `<div class="rad-near ok"><b>Kein Regen</b> im Umkreis von ${v.radiusKm} km <span class="fine">(Radar ${when} Uhr)</span></div>`;
  const d = Math.max(1, Math.round(v.now.d)), b = v.before ? Math.round(v.before.d) : null;
  const trend = b === null ? '' : !v.before ? '' : b - d >= 3 ? `, kommt näher (vor 20 min ${b} km)` : d - b >= 3 ? `, zieht weg (vor 20 min ${b} km)` : ', bleibt etwa gleich';
  const newRain = !v.before && v.now ? ', neu entstanden (Schauer?)' : '';
  const lvl = d <= 10 || (b !== null && b - d >= 3 && d <= 20) || newRain ? 'warn' : 'ok';
  return `<div class="rad-near ${lvl}"><b>Regen ${d <= 2 ? 'hier' : d + ' km ' + DIR8_ADJ[Math.round(v.now.deg / 45) % 8]}</b>${trend}${newRain} <span class="fine">(Radar ${when} Uhr)</span></div>`;
}
const NEAR = { radar: null, obst: null };                 // zuletzt gezeigter Stand je Startplatz: { id, html, sum, lvl, at }
function nearShow(kind, st) {
  const el = $(kind === 'radar' ? '#radarNear' : '#obstNear'), sm = $(kind === 'radar' ? '#radarSum' : '#obstSum');
  if (el) el.innerHTML = st.html;
  if (sm) { sm.textContent = st.sum; sm.closest('details')?.classList.toggle('fold-warn', st.lvl === 'warn'); }
}
async function fillRadarNear(s) {
  const el = $('#radarNear');
  if (!el) return;
  const old = NEAR.radar?.id === s.id ? NEAR.radar : null;
  if (old) { nearShow('radar', old); if (Date.now() - old.at < 120000) return; }
  let st;
  try {
    const v = await radarNear(s.lat, s.lon), d = v.now ? Math.max(1, Math.round(v.now.d)) : null, html = radarNearHtml(v);
    st = { id: s.id, at: Date.now(), html, lvl: /rad-near warn/.test(html) ? 'warn' : '', sum: d == null ? `kein Regen im Umkreis von ${v.radiusKm} km` : d <= 2 ? 'Regen hier' : `Regen ${d} km ${DIR8_ADJ[Math.round(v.now.deg / 45) % 8]}` };
  } catch (e) { st = { id: s.id, at: 0, lvl: '', sum: 'Regenradar nicht verfügbar', html: `<p class="fine" style="margin:0">Regenradar nicht verfügbar (${esc(errTxt(e))}).</p>` }; }
  NEAR.radar = st;
  if ($('#radarNear') === el) nearShow('radar', st);
}
function mapMsg(t) { const m = $('#mapMsg'); m.hidden = !t; m.textContent = t || ''; }
function setBase(key) {
  if (!M.map || !BASES[key]) return;
  if (M.base) M.map.removeLayer(M.base);
  const b = BASES[key];
  M.baseKey = key; store.set('base', key);
  M.errs.base = 0; M.loaded = 0;
  M.base = L.tileLayer(b.url, { attribution: b.attr, maxZoom: b.max, subdomains: b.subdomains || 'abc' });
  M.base.on('tileload', () => { M.loaded++; });
  M.base.on('tileerror', () => {
    M.errs.base = (M.errs.base || 0) + 1;
    if (key !== 'osm' && M.errs.base >= 6 && !M.loaded) { toast('swisstopo-Karte nicht erreichbar, wechsle zu OpenStreetMap'); setBase('osm'); syncLayerPanel(); }
  });
  M.base.addTo(M.map);
  if (M.base.bringToBack) M.base.bringToBack();
}
function setOverlay(key, on) {
  if (!M.map) return;
  if (M.ov[key]) { M.map.removeLayer(M.ov[key]); delete M.ov[key]; }
  const keep = store.get('ov', {}); keep[key] = on; store.set('ov', keep);
  if (!on || !OVERLAYS[key]) return;
  const o = OVERLAYS[key];
  let errs = 0, ok = 0;
  const l = L.tileLayer(o.url, { opacity: o.opacity, maxZoom: 18, attribution: o.attr || '© swisstopo, BAZL', tms: !!o.tms, maxNativeZoom: o.maxNative || 18 });
  l.on('tileload', () => { ok++; });
  l.on('tileerror', () => { errs++; if (errs === 8 && !ok) { mapMsg(`Ebene «${o.name}» liefert keine Kacheln. Sie ist möglicherweise nicht verfügbar.`); setTimeout(() => mapMsg(''), 7000); } });
  l.addTo(M.map); M.ov[key] = l;
}
function syncLayerPanel() {
  $$('#layerPanel input[name="base"]').forEach(i => { i.checked = i.value === M.baseKey; });
  const ov = store.get('ov', {});
  $$('#layerPanel input[name="ov"]').forEach(i => { if (i.value in ov) i.checked = !!ov[i.value]; });
}
/* ---- Lufträume (SHV/FSVL, /api/airspace) auf der Karte und im Routenplaner (lib/airspace.js) */
const AIR = { list: null, at: null, req: null, layer: null, n: 0, raster: null, rasterKey: '' };
const AIR_STYLE = { block: { color: '#c62828', fillOpacity: 0.1, weight: 2 }, warn: { color: '#ef6c00', fillOpacity: 0.06, weight: 2, dashArray: '6 4' }, wild: { color: '#2e7d32', fillOpacity: 0.08, weight: 1.5, dashArray: '3 4' } };
const AIR_RULE = { block: 'für Gleitschirme gesperrt (ohne Bewilligung)', warn: 'Gefahrengebiet: Aktivzeiten im DABS prüfen', wild: 'Wildschutz: nicht tief überfliegen, Abstand halten' };
const airOn = kind => !!store.get('ov', {})[kind === 'wild' ? 'wild' : 'air'];   // standardmässig aus, damit die Karte übersichtlich bleibt
const AIR_MAX_LO = 3000;   // höher beginnende Lufträume (CTA, obere TMA) nur antippen, nicht zeichnen
async function airData() {
  if (AIR.list) return AIR.list;
  AIR.req ??= fetch('/api/airspace').then(r => (r.status === 200 ? r.json() : null)).then(j => {
    AIR.req = null;
    if (!j?.items) return null;
    AIR.at = j.at;
    AIR.list = j.items.map(a => ({ name: a.n, cls: a.c, type: a.t, kind: a.k, freq: a.f, lo: a.lo, hi: a.hi, bbox: a.b, poly: a.p }));
    return AIR.list;
  }).catch(() => (AIR.req = null));
  return AIR.req;
}
async function updateAir() {
  if (!M.map) return;
  const n = ++AIR.n;
  const list = airOn('air') || airOn('wild') ? await airData() : null;
  if (n !== AIR.n) return;
  const btn = $('[data-act="airtoggle"]'); if (btn) btn.setAttribute('aria-pressed', String(airOn('air') || airOn('wild')));
  if (AIR.layer) { M.map.removeLayer(AIR.layer); AIR.layer = null; }
  if (!list) return;
  if (!M.map.getPane('air')) { const pn = M.map.createPane('air'); pn.style.zIndex = 430; pn.style.pointerEvents = 'none'; }
  const g = L.layerGroup();
  for (const a of list) {
    if (!AIR_STYLE[a.kind] || !airOn(a.kind)) continue;
    if (a.lo.ref === 'MSL' && a.lo.m >= AIR_MAX_LO) continue;
    // nur Lufträume ab Boden flächig, die übrigen als Umriss
    const ground = a.lo.ref === 'AGL' && a.lo.m === 0;
    L.polygon(a.poly, { pane: 'air', interactive: false, ...AIR_STYLE[a.kind], fillOpacity: ground ? AIR_STYLE[a.kind].fillOpacity : 0, weight: ground ? AIR_STYLE[a.kind].weight : 1.2 }).addTo(g);
  }
  AIR.layer = g.addTo(M.map);
}
/** Lufträume an einem Punkt als Liste für das Info-Blatt ('' = keine). */
function airHere(lat, lon) {
  if (!AIR.list || !window.AFCAir) return '';
  const g = T.grid, ground = g ? g.elev[Math.round((lat - g.la0) / g.dla) * g.nx + Math.round((lon - g.lo0) / g.dlo)] || 0 : 0;
  const here = window.AFCAir.airspaceAt(AIR.list, lat, lon, ground).filter(a => AIR_STYLE[a.kind] && airOn(a.kind));
  if (!here.length) return '';
  return `<h3 class="why-h">Luftraum hier</h3><ul class="air-list">${here.map(a => `<li style="--c:${AIR_STYLE[a.kind].color}"><b>${esc(a.name)}</b>${a.type || a.cls ? ` <span class="fine">(${esc(a.type || a.cls)})</span>` : ''}<br><span class="fine">${esc(a.lo.text)} bis ${esc(a.hi.text)} · ${AIR_RULE[a.kind]}${/\bHX\b/.test(a.name) ? ' · nur zeitweise aktiv (HX), Zeiten im DABS' : ''}${a.freq ? ' · ' + esc(a.freq) : ''}</span></li>`).join('')}</ul>`;
}
/** Raster der gesperrten Lufträume für den Routenplaner (gleiches Raster wie das Routenfeld). */
async function airRaster(F) {
  const list = await airData();
  if (!list || !window.AFCAir) return null;
  const key = `${F.nx}x${F.ny}:${AIR.at}`;
  if (AIR.rasterKey !== key) { AIR.raster = window.AFCAir.airspaceRaster(list, F); AIR.rasterKey = key; }
  return AIR.raster;
}

/* ---- Luftfahrthindernisse des BAZL (Kabel, Seilbahnen, Masten …) über den eigenen Mac (/api/obstacles, täglich neu) */
const OB = { layer: null, n: 0, at: null, key: '', rend: null, sel: null };
const OB_MINZOOM = 11, OB_PTZOOM = 12;
const OB_KIND = { rope: 'Seilbahn oder Skilift', wire: 'Kabel oder Leitung', pt: 'Hindernis' };
const OB_NOTE = 'Erfasst sind nur meldepflichtige Hindernisse (in der Regel ab 25 m über Grund, in Siedlungen ab 60 m). Tiefere Kabel, Heuseile und viele Materialseilbahnen fehlen: vor Ort schauen.';
const obstOn = () => !!store.get('ov', {}).obst;
const obstTitle = it => it.t ? it.t.charAt(0).toUpperCase() + it.t.slice(1) : OB_KIND[it.k];
async function updateObst() {
  if (!M.map) return;
  const n = ++OB.n;
  $('[data-act="obsttoggle"]')?.setAttribute('aria-pressed', String(obstOn()));
  if (!obstOn()) { if (OB.layer) { M.map.removeLayer(OB.layer); OB.layer = null; } OB.key = ''; if ($('#obstChip')) $('#obstChip').hidden = true; return; }
  const chip = $('#obstChip'), z = M.map.getZoom();
  const say = t => { if (chip) { chip.textContent = t; chip.hidden = !t; } };
  if (z < OB_MINZOOM) { if (OB.layer) { M.map.removeLayer(OB.layer); OB.layer = null; } OB.key = ''; say('Kabel und Hindernisse: näher heranzoomen'); return; }
  // Ausschnitt mit Rand, auf 0,05° gerundet (gleiche Abfrage beim leichten Verschieben)
  const bb = M.map.getBounds(), q = v => Math.round(v * 20) / 20;
  const b = [Math.floor(bb.getSouth() * 20) / 20 - 0.05, Math.floor(bb.getWest() * 20) / 20 - 0.05, Math.ceil(bb.getNorth() * 20) / 20 + 0.05, Math.ceil(bb.getEast() * 20) / 20 + 0.05].map(q);
  if (b[2] - b[0] > 1 || b[3] - b[1] > 1.5) { say('Kabel und Hindernisse: näher heranzoomen'); return; }
  const key = b.join(',') + ':' + (z >= OB_PTZOOM ? 'p' : 'l');
  if (key === OB.key && OB.layer) return;
  let j;
  try {
    const r = await fetch('/api/obstacles?b=' + b.map(v => v.toFixed(2)).join(','));
    j = await r.json().catch(() => ({}));
    if (r.status === 202) { say('Kabel und Hindernisse werden geladen …'); setTimeout(() => { if (n === OB.n) { OB.key = ''; updateObst(); } }, 8000); return; }
    if (!r.ok) throw new Error(j.error || 'HTTP ' + r.status);
  } catch (e) { if (n === OB.n) say('Kabel und Hindernisse nicht verfügbar: ' + errTxt(e)); return; }
  if (n !== OB.n || !obstOn()) return;
  OB.at = j.at; OB.key = key;
  if (!M.map.getPane('obst')) { const pn = M.map.createPane('obst'); pn.style.zIndex = 440; }
  OB.rend ||= L.canvas ? L.canvas({ pane: 'obst', tolerance: 10 }) : undefined;
  const g = L.layerGroup();
  const tap = it => e => { if (e && L.DomEvent) L.DomEvent.stopPropagation(e); if (RT.active) return routeClick(e.latlng); OB.sel = it; mapSheet('obst', it); };
  for (const it of j.items) {
    const title = `${obstTitle(it)}${it.h != null ? ', ' + it.h + ' m über Grund' : ''}`;
    if (it.k === 'pt') {
      if (z < OB_PTZOOM) continue;
      L.circleMarker(it.g[0][0], { pane: 'obst', renderer: OB.rend, radius: 4.5, color: '#fff', weight: 1.5, fillColor: '#c62828', fillOpacity: 1 }).bindTooltip?.(title).on('click', tap(it)).addTo(g);
      continue;
    }
    // weisser Rand, damit das Kabel auf Landeskarte und Luftbild sichtbar ist
    L.polyline(it.g, { pane: 'obst', renderer: OB.rend, color: '#fff', weight: it.k === 'rope' ? 6 : 5, opacity: 0.85, interactive: false }).addTo(g);
    L.polyline(it.g, { pane: 'obst', renderer: OB.rend, color: it.k === 'rope' ? '#7b1fa2' : '#d50000', weight: it.k === 'rope' ? 3.5 : 2.5, dashArray: it.k === 'rope' ? null : '9 5' }).bindTooltip?.(title).on('click', tap(it)).addTo(g);
  }
  if (OB.layer) M.map.removeLayer(OB.layer);
  OB.layer = g.addTo(M.map);
  say(j.more ? 'Sehr viele Hindernisse hier: näher heranzoomen für alle' : '');
}
function obstSheetHtml(it) {
  const row = (k, v) => (v == null || v === '' ? '' : `<div><b>${esc(String(v))}</b><span>${k}</span></div>`);
  return `<div class="sheet-top"><div><h3>${esc(obstTitle(it))}</h3><p class="fine" style="margin:0">Luftfahrthindernis · Quelle BAZL${OB.at ? ', Stand ' + new Date(OB.at).toLocaleDateString('de-CH') : ''}</p></div></div>
    <div class="kv">${row('m über Grund (höchster Punkt)', it.h)}${row('m ü. M. (höchster Punkt)', it.top)}${row('m lang', it.len)}${row('Markierung', it.m)}${row('Befeuerung', it.l)}${row('Nummer BAZL', it.id)}</div>
    <p class="fine">${OB_NOTE}</p>
    <div class="sheet-act"><button class="btn sec" type="button" data-act="closesheet">Schliessen</button></div>`;
}
/** Kabel und Hindernisse um Start- und Landeplatz in der Startplatz-Ansicht. */
const fmtM = d => (d >= 1000 ? (d / 1000).toFixed(1).replace('.', ',') + ' km' : Math.round(d / 10) * 10 + ' m');
function obstNearList(items, what) {
  if (!items.length) return `<p class="fine" style="margin:0 0 6px">${what}: keine erfassten Kabel oder Hindernisse.</p>`;
  return `<p style="margin:0 0 4px"><b>${what}</b></p><ul class="obst-list">${items.map(it => `<li class="ob-${it.k}"><b>${esc(obstTitle(it))}</b> ${it.d < 30 ? 'direkt hier' : fmtM(it.d) + ' ' + DIR8_ADJ[Math.round(it.deg / 45) % 8]}${it.h != null ? ` <span class="fine">· ${it.h} m über Grund</span>` : ''}</li>`).join('')}</ul>`;
}
/* Thermiksäule aus ICON-CH1 (MeteoSchweiz, 1 km, 80 Schichten). Nur zum Anschauen, zählt (noch) nicht zum Score. */
const ICH = new Map();
const zDay = ms => new Date(ms).toLocaleDateString('sv-SE', { timeZone: 'Europe/Zurich' });
const zHour = ms => Number(new Date(ms).toLocaleString('en-GB', { hour: '2-digit', hour12: false, timeZone: 'Europe/Zurich' }));
async function ichData(id) {
  const c = ICH.get(id);
  if (c && Date.now() - c.at < 10 * 60000) return c.d;
  const r = await fetch('/api/thermiksaeule?site=' + encodeURIComponent(id));
  const j = await r.json().catch(() => ({}));
  if (r.status === 202) throw new Error('Daten von MeteoSchweiz werden noch geladen');
  if (!r.ok) throw new Error(j.error || 'HTTP ' + r.status);
  ICH.set(id, { at: Date.now(), d: j });
  return j;
}
/* Thermiksäule für alle Startplätze einer Stunde (Karte und 3D). Fehlt sie, zeigen Karte und 3D einfach nichts davon. */
const ICHH = new Map();
async function ichHour(iso) {
  if (!iso || iso === 'now') iso = new Date(Math.round(Date.now() / 3600000) * 3600000).toISOString();
  const k = iso.slice(0, 13), c = ICHH.get(k);
  if (c && Date.now() - c.at < 10 * 60000) return c.d;
  try {
    const r = await fetch('/api/thermiksaeule?t=' + encodeURIComponent(iso));
    const d = r.ok ? await r.json() : null;
    ICHH.set(k, { at: Date.now(), d });
    if (ICHH.size > 40) ICHH.delete(ICHH.keys().next().value);
    return d;
  } catch { return null; }
}
/** Nutzbare Säule über dem Start: { top (bis Wolke/Obergrenze), capped, wstar } oder null. */
function ichUse(x, alt) {
  if (!x || !(x.wstar > 0.2) || !num(x.top)) return null;
  const capped = num(x.base) && x.base < x.top, top = capped ? x.base : x.top;
  return top > alt + 50 ? { top, capped, wstar: x.wstar } : null;
}
function ichSum(x, alt) {
  if (!x || !(x.wstar > 0.2) || x.top < alt + 50) return x?.base && x.base <= alt ? 'Start in den Wolken' : x?.base && x.base < alt + 300 ? 'Wolken knapp über dem Start, keine Thermik darüber' : x?.wstar > 0.2 && x.top > (x.zs ?? alt) + 50 ? 'Thermik nur unter dem Start' : 'keine Thermik über dem Start';
  const top = x.base ? Math.min(x.top, x.base) : x.top;
  return `bis ${Math.round(top / 50) * 50} m (${top - alt >= 0 ? '+' : ''}${Math.round((top - alt) / 50) * 50}), Steigen ca. ${x.wstar.toFixed(1)} m/s`;
}
/** Säule als Bild: Höhe nach oben, warme Säule bis zur Obergrenze, Wolke an der Basis, Sperrschicht gestrichelt. */
function ichSvg(x, pr, alt, oldTop, anaTop = null) {
  const W = 320, H = 230, L = 46, R = 12, T = 10, B = 22;
  const top = x.base ? Math.min(x.top, x.base) : x.top;
  const zMin = Math.max(0, Math.floor((Math.min(alt, x.zs ?? alt, top) - 500) / 500) * 500);
  const zMax = Math.ceil((Math.max(alt + 1200, top + 900, x.inv ? x.inv + 400 : 0, x.base ? x.base + 600 : 0)) / 500) * 500;
  const Y = z => T + (H - T - B) * (1 - (z - zMin) / (zMax - zMin));
  const ts = pr.z.map((z, i) => [z, pr.tc[i], pr.td[i]]).filter(([z]) => z >= zMin && z <= zMax);
  const tMin = Math.floor(Math.min(...ts.map(r => r[2])) / 5) * 5, tMax = Math.ceil(Math.max(...ts.map(r => r[1])) / 5) * 5 + 2;
  const X = t => L + (W - L - R) * ((t - tMin) / (tMax - tMin || 1));
  const line = k => ts.map(r => `${X(r[k]).toFixed(1)},${Y(r[0]).toFixed(1)}`).join(' ');
  const grid = []; for (let z = zMin; z <= zMax; z += 500) grid.push(`<line x1="${L}" x2="${W - R}" y1="${Y(z)}" y2="${Y(z)}" class="ich-g"/><text x="${L - 6}" y="${Y(z) + 4}" class="ich-ax" text-anchor="end">${z}</text>`);
  const thermal = x.wstar > 0.2 && top > (x.zs ?? alt) + 50;
  const colTop = Y(top), colBot = Y(Math.max(zMin, x.zs ?? alt));
  return `<svg class="ich-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="Thermiksäule: ${esc(ichSum(x, alt))}">
    <defs><linearGradient id="ichCol" x1="0" y1="1" x2="0" y2="0"><stop offset="0" stop-color="var(--wait)" stop-opacity=".55"/><stop offset="1" stop-color="var(--wait)" stop-opacity=".08"/></linearGradient></defs>
    ${grid.join('')}
    ${thermal ? `<rect class="ich-col" x="${L + 4}" y="${colTop}" width="${W - L - R - 8}" height="${Math.max(0, colBot - colTop)}" rx="8" fill="url(#ichCol)" style="transform-origin: 0 ${colBot}px"/>` : ''}
    ${x.base && x.base <= zMax ? `<g class="ich-cloud" transform="translate(${L + 92},${Y(x.base) - 17})"><path d="M10 16h46a9 9 0 0 0-2-17.8A13 13 0 0 0 29 0a11 11 0 0 0-20 5A8 8 0 0 0 10 16z"/></g>` : ''}
    ${x.inv ? `<line x1="${L}" x2="${W - R}" y1="${Y(x.inv)}" y2="${Y(x.inv)}" class="ich-inv"/>` : ''}
    ${oldTop && oldTop >= zMin && oldTop <= zMax ? `<line x1="${L}" x2="${L + 24}" y1="${Y(oldTop)}" y2="${Y(oldTop)}" class="ich-old"/><text x="${L + 30}" y="${Y(oldTop) + 4}" class="ich-lb ich-lb-old">bisher</text>` : ''}
    ${num(anaTop) && anaTop >= zMin && anaTop <= zMax ? `<line x1="${W - R - 70}" x2="${W - R}" y1="${Y(anaTop)}" y2="${Y(anaTop)}" class="ich-ana"/><text x="${W - R - 74}" y="${Y(anaTop) + 4}" class="ich-lb ich-lb-ana" text-anchor="end">so war es</text>` : ''}
    <polyline points="${line(2)}" class="ich-td"/><polyline points="${line(1)}" class="ich-t"/>
    ${x.base && x.base <= zMax ? `<text x="${L + 8}" y="${Y(x.base) - 4}" class="ich-lb">Basis ${Math.round(x.base / 50) * 50} m</text>` : ''}
    ${x.inv ? `<text x="${W - R - 2}" y="${Y(x.inv) - 4}" class="ich-lb" text-anchor="end">Sperrschicht${x.invDt ? ' +' + x.invDt.toFixed(1) + '°' : ''}</text>` : ''}
    <line x1="${L}" x2="${W - R}" y1="${Y(alt)}" y2="${Y(alt)}" class="ich-alt"/><text x="${L + 8}" y="${Y(alt) + 14}" class="ich-lb ich-lb-alt">Start ${alt} m</text>
    ${thermal ? `<text x="${W - R - 8}" y="${colBot - colTop >= 22 && Math.abs(colTop + 14 - Y(alt)) > 10 ? colTop + 14 : colBot + 14}" class="ich-lb ich-lb-top" text-anchor="end">Thermik bis ${Math.round(top / 50) * 50} m</text>` : ''}
  </svg>`;
}
/* Analyse (KENDA-CH1): wie hoch die Thermik heute wirklich ging, gegen die Prognose vom Morgen. Nur für heute. */
function anaNote(rows, hour, date, alt) {
  if (!rows?.length || date !== zDay(Date.now())) return null;
  // ohne Steigen (w* klein) ist «top» nur der Modellboden: dann keine Thermik und kein Vergleich
  const r50 = v => Math.round(v / 50) * 50, ok = r => r.wstar > 0.2 && num(r.top) && r.top > alt + 50;
  const cmp = r => (r.wstar > 0.2 && num(r.etop) && num(r.top) ? r.top - r.etop : null);
  const say = d => (Math.abs(d) < 150 ? 'wie am Morgen vorhergesagt' : `${r50(Math.abs(d))} m ${d > 0 ? 'höher' : 'tiefer'} als am Morgen vorhergesagt`);
  const here = rows.find(r => r.hour === hour);
  if (here) {
    const d = cmp(here);
    return { here, html: `<b>So war es um ${hour} Uhr</b> (Analyse mit allen Messungen): ${ok(here) ? `Thermik bis ${r50(here.top)} m` : 'keine Thermik über dem Start'}${d != null ? `, ${say(d)}` : ''}.` };
  }
  const last = [...rows].reverse().find(r => r.hour < hour && cmp(r) != null);
  if (!last) return null;
  const d = cmp(last);
  return { here: null, html: `<b>Heute bisher:</b> um ${last.hour} Uhr ging die Thermik ${say(d)}${Math.abs(d) >= 150 ? '. Für später eher ' + (d > 0 ? 'etwas mehr' : 'etwas weniger') + ' erwarten' : ''} (Analyse von MeteoSchweiz mit allen Messungen).` };
}
async function fillIch(s, date, hour, hr) {
  const el = $('#ichNear'), sum = t => { const e = $('#ichSum'); if (e) e.textContent = t; };
  if (!el) return;
  try {
    const j = await ichData(s.id);
    if ($('#ichNear') !== el) return;
    const i = j.hours.findIndex(x => zDay(x.t) === date && zHour(x.t) === hour);
    const past = i < 0 ? anaNote(j.ana, hour, date, s.alt) : null;
    if (past?.here) {
      const a = past.here;
      sum(a.wstar > 0.2 && num(a.top) && a.top > s.alt + 50 ? `so war es: bis ${Math.round(a.top / 50) * 50} m` : 'so war es: keine Thermik über dem Start');
      el.innerHTML = `<p class="ich-ana-note"><span class="ich-key ich-key-ana"></span>${past.html}</p><div class="kv">${num(a.wind) ? `<div class="ich-wind"><b>${Math.round(a.wind)} km/h ${arrow(a.dir)}</b><span>Wind auf Starthöhe ${dirLabel(a.dir)} (Analyse)</span></div>` : ''}${a.wstar > 0.2 ? `<div><b>${a.wstar.toFixed(1)} m/s</b><span>Steigen in der Thermik (Mittel, Analyse)</span></div>` : ''}${num(a.base) ? `<div><b>${Math.round(a.base / 50) * 50} m</b><span>Wolkenbasis (Analyse)</span></div>` : ''}</div><p class="fine" style="margin:4px 0 0">Quelle: MeteoSchweiz, Analyse KENDA-CH1 (1 km): das Modell mit allen Messungen von Stationen, Ballonen, Flugzeugen, Radar und Satellit zusammengeführt.</p>`;
      return;
    }
    if (i < 0) { sum('für diese Stunde noch nicht gerechnet'); el.innerHTML = '<p class="fine" style="margin:0">MeteoSchweiz rechnet dieses Modell 33 Stunden voraus, von 7 bis 20 Uhr. Für diese Stunde gibt es noch keine Säule.</p>'; return; }
    const x = j.hours[i], pr = j.profiles[i], alt = s.alt, top = x.base ? Math.min(x.top, x.base) : x.top;
    sum(ichSum(x, alt));
    const ana = anaNote(j.ana, hour, date, alt);
    const facts = [
      x.wstar > 0.2 && top > alt + 50 ? `<div><b>${Math.round(top / 50) * 50} m</b><span>Thermik bis (${top - alt >= 0 ? '+' : ''}${Math.round((top - alt) / 50) * 50} m über Start)</span></div>` : `<div><b>–</b><span>${x.shf != null && x.shf <= 15 ? 'Der Boden heizt kaum (' + (x.snow >= 50 ? 'Schnee' : 'zu wenig Sonne') + ')' : 'Keine Thermik über dem Start'}</span></div>`,
      `<div><b>${x.wstar ? x.wstar.toFixed(1) : '0'} m/s</b><span>${x.wstar > 0.2 && top <= alt + 50 ? 'Steigen unter dem Start (Mittel)' : 'Steigen in der Thermik (Mittel)'}</span></div>`,
      `<div><b>${x.base ? Math.round(x.base / 50) * 50 + ' m' : 'blau'}</b><span>${x.base ? 'Wolkenbasis' : 'keine Quellwolken (Blauthermik)'}</span></div>`,
      x.inv ? `<div><b>${Math.round(x.inv / 50) * 50} m</b><span>Sperrschicht (Inversion)${x.invDt ? ', ' + x.invDt.toFixed(1) + '° wärmer' : ''}</span></div>` : '',
      x.snow != null && x.snow >= 30 ? `<div><b>${x.snow} %</b><span>Schnee am Boden um den Start</span></div>` : '',
      x.wl ? `<div class="ich-wind"><b>${Math.round(x.wl.wind)} km/h ${arrow(x.wl.dir)}</b><span>Wind auf Starthöhe ${dirLabel(x.wl.dir)}${x.w2000 ? ` · 2000 m: ${Math.round(x.w2000.wind)} ${dirLabel(x.w2000.dir)}` : ''}${x.w3000 ? ` · 3000 m: ${Math.round(x.w3000.wind)} ${dirLabel(x.w3000.dir)}` : ''}</span></div>` : ''
    ].join('');
    const old = hr?.thermalTop != null ? `<p class="fine ich-cmp"><span class="ich-key ich-key-old"></span>Bisherige Rechnung: Thermik bis ${Math.round(hr.thermalTop / 50) * 50} m. Die Säule ist neu und wird jetzt an Flügen und am Wetterballon Payerne geprüft; der Score rechnet noch wie bisher.</p>` : '<p class="fine ich-cmp">Die Säule ist neu und wird jetzt an Flügen und am Wetterballon Payerne geprüft; der Score rechnet noch wie bisher.</p>';
    el.innerHTML = `${ichSvg(x, pr, alt, hr?.thermalTop, ana?.here?.top)}${ana ? `<p class="ich-ana-note"><span class="ich-key ich-key-ana"></span>${ana.html}</p>` : ''}<p class="fine ich-legend"><span class="ich-key ich-key-t"></span>Temperatur <span class="ich-key ich-key-td"></span>Taupunkt <span class="ich-key ich-key-col"></span>Thermik</p><div class="kv">${facts}</div>${old}<p class="fine" style="margin:4px 0 0">Quelle: MeteoSchweiz, Modell ICON-CH1 (1 km), Lauf ${new Date(j.run).toLocaleString('de-CH', { hour: '2-digit', minute: '2-digit', day: 'numeric', month: 'numeric', timeZone: 'Europe/Zurich' })} Uhr.</p>`;
    requestAnimationFrame(() => el.querySelector('.ich-col')?.classList.add('in'));
  } catch (e) { sum('nicht verfügbar'); el.innerHTML = `<p class="fine" style="margin:0">Thermiksäule nicht verfügbar (${esc(errTxt(e))}).</p>`; }
}

/* Wie sicher: dieselbe Stunde in 11 Wettervarianten von MeteoSchweiz (ICON-CH1-EPS). Jede Variante wird mit den
   Grenzen der eigenen Erfahrungsstufe geprüft: startbar (Wind, Böen, Rückenwind, Regen) und Thermik über dem Start. */
const ENS_LV = { careful: { w: 30, g: 34 }, normal: { w: 35, g: 40 }, expert: { w: 40, g: 46 } };
function ensVerdict(m, s, lv = ENS_LV[S.level] || ENS_LV.normal) {
  const [top, wind, dir, gust, rain, , base] = m, why = [];
  if (num(wind) && wind >= lv.w) why.push('wind');
  else if (num(gust) && gust >= lv.g) why.push('gust');
  if (num(wind) && num(dir) && wind >= 5 && s.aspects?.length) {
    const d = Math.min(...s.aspects.map(a => { const x = Math.abs(((dir - a) % 360 + 540) % 360 - 180); return x; }));
    if (-wind * Math.cos(d * Math.PI / 180) >= 8) why.push('tail');
  }
  if (num(rain) && rain >= 0.3) why.push('rain');
  if (num(base) && base <= s.alt + 50) why.push('cloud');
  return { ok: !why.length, therm: num(top) && top >= s.alt + 300, why };
}
function ensSummary(e, s) {
  const v = e.m.map(m => ensVerdict(m, s)), ok = v.filter(x => x.ok), th = ok.filter(x => x.therm);
  const cnt = k => v.filter(x => x.why.includes(k)).length;
  const why = [['wind', 'zu viel Wind'], ['gust', 'zu starke Böen'], ['tail', 'Rückenwind'], ['rain', 'Regen'], ['cloud', 'Start in den Wolken']].map(([k, t]) => [cnt(k), t]).filter(([c]) => c).map(([c, t]) => `${c} × ${t}`);
  const tops = e.m.map(m => m[0]).filter(num).sort((a, b) => a - b), q = f => tops[Math.min(tops.length - 1, Math.max(0, Math.round(f * (tops.length - 1))))];
  const r50 = x => Math.round(x / 50) * 50;
  return { v, n: e.n, ok: ok.length, th: th.length, why, top: tops.length ? { lo: r50(q(0.1)), mid: r50(q(0.5)), hi: r50(q(0.9)) } : null };
}
function ensDots(sm) {
  return `<div class="ens-dots" role="img" aria-label="${sm.ok} von ${sm.n} Varianten startbar, ${sm.th} mit Thermik">${sm.v.map((x, k) =>
    `<i class="ens-d ${x.ok ? (x.therm ? 'th' : 'ok') : 'no'}" style="--k:${k}" title="Variante ${k + 1}${k ? '' : ' (Hauptlauf)'}: ${x.ok ? (x.therm ? 'startbar, Thermik' : 'startbar') : 'nicht startbar'}"></i>`).join('')}</div>`;
}
async function fillEns(s, date, hour, planHours = null) {
  const el = $('#ensNear'), sum = t => { const e = $('#ensSum'); if (e) e.textContent = t; };
  if (!el) return;
  try {
    const j = await ichData(s.id);
    if ($('#ensNear') !== el) return;
    const day = j.hours.filter(x => zDay(x.t) === date && x.ens?.m?.length && (!planHours?.length || planHours.includes(zHour(x.t))));
    const x = day.find(x => zHour(x.t) === hour);
    if (!x) { sum('für diese Stunde noch nicht gerechnet'); el.innerHTML = '<p class="fine" style="margin:0">Die Varianten von MeteoSchweiz reichen 33 Stunden voraus, von 7 bis 20 Uhr. Für diese Stunde gibt es sie noch nicht.</p>'; return; }
    const sm = ensSummary(x.ens, s), word = sm.ok >= sm.n - 1 ? 'sicher' : sm.ok >= sm.n * 0.6 ? 'eher sicher' : sm.ok > sm.n * 0.3 ? 'unsicher' : sm.ok ? 'eher nicht' : 'nicht startbar';
    sum(`${sm.ok} von ${sm.n} Varianten startbar`);
    const strip = day.map(h => { const m = ensSummary(h.ens, s), f = m.ok / m.n, sel = zHour(h.t) === hour;
      return `<button type="button" class="ens-h${sel ? ' sel' : ''}" data-act="hour" data-h="${zHour(h.t)}" aria-label="${zHour(h.t)} Uhr: ${m.ok} von ${m.n} startbar"><i style="--f:${f.toFixed(2)};--t:${(m.th / m.n).toFixed(2)}"></i><span>${zHour(h.t)}</span></button>`; }).join('');
    el.innerHTML = `<p class="ens-big"><b>${sm.ok}</b> von ${sm.n} Varianten startbar <span class="ens-w ens-${word.replace(/ /g, '-')}">${word}</span></p>
      ${ensDots(sm)}
      <p class="fine ens-legend"><span class="ens-d th"></span>startbar mit Thermik <span class="ens-d ok"></span>startbar <span class="ens-d no"></span>nicht startbar</p>
      <div class="kv">
        ${sm.why.length ? `<div><b>${sm.n - sm.ok}</b><span>nicht startbar: ${esc(sm.why.join(', '))}</span></div>` : ''}
        <div><b>${sm.th} von ${sm.n}</b><span>mit Thermik über dem Start (mind. 300 m)</span></div>
        ${sm.top && sm.top.hi > s.alt ? `<div><b>${sm.top.lo === sm.top.hi ? sm.top.mid : sm.top.lo + '–' + sm.top.hi} m</b><span>Thermik bis (in 8 von 10 Varianten), Mitte ${sm.top.mid} m</span></div>` : ''}
      </div>
      ${day.length > 1 ? `<p class="fine" style="margin:8px 0 2px">Über den Tag (Balken: Anteil startbar, dunkler mit Thermik):</p><div class="ens-strip">${strip}</div>` : ''}
      <p class="fine" style="margin:6px 0 0">Gleiche Stunde, 11-mal gerechnet: der Hauptlauf und 10 leicht veränderte Läufe von MeteoSchweiz (ICON-CH1-EPS, 1 km). Je einiger sie sind, desto sicherer die Prognose. Geprüft mit deinen Grenzen (${esc(LEVEL_INFO[S.level]?.[0] || 'Normal')}). Der Score rechnet noch wie bisher.</p>`;
    requestAnimationFrame(() => el.querySelector('.ens-dots')?.classList.add('in'));
  } catch (e) { sum('nicht verfügbar'); el.innerHTML = `<p class="fine" style="margin:0">Wettervarianten nicht verfügbar (${esc(errTxt(e))}).</p>`; }
}

async function fillObstNear(s) {
  const el = $('#obstNear');
  if (!el) return;
  const l = nearestLanding(s)?.l;
  if (NEAR.obst?.id === s.id) { nearShow('obst', NEAR.obst); if (NEAR.obst.at) return; }
  let st;
  try {
    const get = async (lat, lon, r) => { const x = await fetch(`/api/obstacles?near=${lat.toFixed(5)},${lon.toFixed(5)}&r=${r}`); const j = await x.json().catch(() => ({})); if (x.status === 202) throw new Error('Daten werden noch geladen'); if (!x.ok) throw new Error(j.error || 'HTTP ' + x.status); return j; };
    const a = await get(s.lat, s.lon, 1500), b = l ? await get(l.lat, l.lon, 1000) : null;
    const ka = a.items.filter(x => x.k !== 'pt').length + (b ? b.items.filter(x => x.k !== 'pt').length : 0);
    const near = [...a.items, ...(b ? b.items : [])].filter(x => x.k !== 'pt').reduce((m, x) => Math.min(m, x.d), Infinity);
    st = { id: s.id, at: Date.now(), lvl: ka ? 'warn' : '', sum: ka ? `${ka === 1 ? 'ein Kabel' : ka + ' Kabel oder Seilbahnen'} in der Nähe, das nächste ${near < 30 ? 'direkt hier' : fmtM(near)}` : 'keine erfassten Kabel in der Nähe',
      html: `${obstNearList(a.items.slice(0, 5), 'Um den Start (1,5 km)')}${b ? obstNearList(b.items.slice(0, 5), 'Um den Landeplatz ' + l.name + ' (1 km)') : ''}
      ${ka ? `<p class="volte-warn" style="margin:6px 0">${ka === 1 ? 'Ein Kabel' : ka + ' Kabel oder Seilbahnen'} in der Nähe: Lage vor dem Start auf der Karte anschauen.</p>` : ''}
      <p class="fine" style="margin:4px 0">${OB_NOTE}</p>
      <button class="btn sec" type="button" data-act="obstmap" data-id="${esc(s.id)}">Kabel auf der Karte zeigen</button>` };
  } catch (e) { st = { id: s.id, at: 0, lvl: '', sum: 'Hindernisdaten nicht verfügbar', html: `<p class="fine" style="margin:0">Hindernisdaten nicht verfügbar (${esc(errTxt(e))}).</p>` }; }
  NEAR.obst = st;
  if ($('#obstNear') === el) nearShow('obst', st);
}

function initMap() {
  if (M.map) return true;
  if (typeof L === 'undefined') { mapMsg('Die Kartenbibliothek konnte nicht geladen werden. Prüfe die Verbindung und tippe auf «Aktualisieren».'); return false; }
  mapMsg('');
  M.map = L.map('map', { zoomControl: true, attributionControl: true }).setView([46.62, 7.85], 10);
  if (RUHIG() && wide()) M.map.panBy([-210, 0], { animate: false });   // links liegt die Spalte mit Panel und Liste
  M.group = L.layerGroup().addTo(M.map);
  M.sites = L.layerGroup().addTo(M.map);
  M.map.on('zoomend', () => { if (S.plan) { drawSites(); drawStations(); } });
  M.map.on('dragstart', () => { if (onMap()) topCompact(true); });
  M.map.on('zoomstart', e => { if (onMap() && !M.flying) topCompact(true); });
  setBase(BASES[store.get('base')] ? store.get('base') : 'color');
  const ov = store.get('ov', {});
  for (const k of Object.keys(OVERLAYS)) if (ov[k]) setOverlay(k, true);
  if (ov.radar) setRadar(true);
  if (ov.sat) setSat(true);
  syncLayerPanel();
  M.map.on('moveend', () => { if (obstOn()) updateObst(); });
  if (ov.obst) updateObst();
  M.map.on('click', e => { if (RT.active) routeClick(e.latlng); else if (T.modes.size && T.data) mapSheet('thermal', e.latlng); else if (airHere(e.latlng.lat, e.latlng.lng)) mapSheet('air', e.latlng); else $('#mapSheet').hidden = true; });
  updateAir();
  return true;
}
/** Im Modus «Wind jetzt» bekommen Stationen, an denen die Prognose deutlich daneben liegt, einen Ring; Antippen zeigt beide Werte. */
function stationNow(st) { return W.meas?.stations.find(x => x.name === st.name) || null; }
function drawStationsNow() { if (M.map && S.plan && onMap()) renderMap(); }
/* Messstationen wie bei Burnair (12.36): farbige Scheibe mit Pfeil (wohin der Wind weht, Farbe = Mittelwind),
   daneben Mittelwind und Böen je mit eigener Farbe (gleiche Skala wie die Windkarte). Weit herausgezoomt
   oder wenn sich Stationen drängen, nur die Scheibe; Antippen zeigt immer alles samt Verlauf. */
const DARK_ON = new Set(['#d9b300', '#ef8a1f']);
const wChip = (v, cls) => { if (!num(v)) return ''; const c = windColor(v); return `<b class="${cls}${DARK_ON.has(c) ? ' dk' : ''}" style="--c:${c}">${Math.round(v)}</b>`; };
function stationIcon(st, compact) {
  const w = num(st.wind) ? st.wind : 0, g = num(st.gust) ? st.gust : null;
  const m = stationNow(st), off = m && (Math.abs(m.wind - m.fcWind) >= 10 || (Math.max(m.wind, m.fcWind) >= 12 && Math.abs(((m.dir - m.fcDir + 540) % 360) - 180) >= 60));
  const cls = (stOld(st) ? ' old' : '') + (m ? ' meas' : '') + (off ? ' off' : '') + (compact ? ' cp' : '') + (DARK_ON.has(windColor(w)) ? ' dk' : '');
  const disc = `<i class="mk-wd" style="--c:${windColor(w)}">${w < 2 || !num(st.dir) ? '<i class="mk-calm"></i>' : windArrow(st.dir, w, g)}</i>`;
  const html = `<div class="mk-w${cls}">${disc}${compact ? '' : `<span class="mk-wn">${wChip(w, 'mk-wm')}${g != null ? wChip(g, 'mk-wg') : ''}</span>`}</div>`;
  return L.divIcon({ className: '', iconSize: [24, 24], iconAnchor: [12, 12], html });
}
/** Zeichnet die Stationen neu (nach Daten, Zoom oder Ebenen). Stationen ohne Platz rücken als kleine Scheibe nach. */
function drawStations() {
  if (!M.map || !S.plan) return;
  if (!M.st) M.st = L.layerGroup().addTo(M.map);
  if (!M.slfAttr && (S.plan.stations || []).some(x => x.src)) { M.map.attributionControl?.addAttribution('Wind oben: <a href="https://www.slf.ch/" target="_blank" rel="noopener">WSL-Institut SLF</a>'); M.slfAttr = true; }
  M.st.clearLayers();
  const i = $('#layerPanel input[value="stations"]');
  if (i && !i.checked) return;
  const z = M.map.getZoom(), list = (S.plan.stations || []).filter(st => num(st.wind) && num(st.lat));
  // Wichtig zuerst: frische, windige Stationen; Modellstationen vor reinen Kartenstationen
  list.sort((a, b) => stOld(a) - stOld(b) || !!a.map - !!b.map || (b.gust ?? b.wind) - (a.gust ?? a.wind));
  const placed = [], sites = S.plan.sites.map(s => M.map.project([s.lat, s.lon], z));
  for (const st of list) {
    const p = M.map.project([st.lat, st.lon], z);
    // volles Schild braucht etwa 80 x 26 Pixel rechts der Scheibe; sonst nur die Scheibe
    const full = z >= 10 && !placed.some(q => q.full && Math.abs(q.p.x - p.x) < 84 && Math.abs(q.p.y - p.y) < 28) && !sites.some(q => q.x - p.x > -14 && q.x - p.x < 74 && Math.abs(q.y - p.y) < 24);
    if (!full && placed.some(q => q.p.distanceTo(p) < 18)) continue;
    placed.push({ p, full });
    const title = `${st.name}${st.alt != null ? ` (${Math.round(st.alt)} m)` : ''}: ${Math.round(st.wind)} km/h aus ${dirLabel(st.dir)}${num(st.gust) ? `, Böen ${Math.round(st.gust)}` : ''}`;
    L.marker([st.lat, st.lon], { icon: stationIcon(st, !full), title, keyboard: true, zIndexOffset: full ? -500 : -900 })
      .on('click', () => (RT.active ? routeClick({ lat: st.lat, lng: st.lon }) : mapSheet('station', st.code))).addTo(M.st);
  }
}
function renderMap() {
  syncWindBar();
  if (!initMap()) return;
  updateWind();
  updateThermal();
  setTimeout(() => M.map.invalidateSize(), 50);
  if (!S.plan) { mapMsg('Wetterdaten werden geladen …'); return; }
  if ($('#mapMsg').textContent.startsWith('Wetterdaten werden')) mapMsg('');
  M.group.clearLayers();
  liveDraw();
  const showOv = k => { const i = $(`#layerPanel input[value="${k}"]`); return i ? i.checked : true; };
  drawSites();
  if (showOv('landings')) for (const l of S.plan.landings || []) {
    L.marker([l.lat, l.lon], { icon: L.divIcon({ className: '', iconSize: [14, 14], iconAnchor: [7, 7], html: '<div class="mk-l"></div>' }), title: 'Landeplatz ' + l.name, keyboard: true }).on('click', () => (RT.active ? routeClick({ lat: l.lat, lng: l.lon }, l.alt) : mapSheet('landing', l.id))).addTo(M.group);
  }
  drawStations();
}
/**
 * Startplätze auf der Karte. Liegen Punkte näher als 38 Pixel beieinander (z.B. fünf Starts am Amisbühl),
 * werden sie zu einem Punkt mit dem besten Score und der Anzahl zusammengefasst. Antippen zeigt alle in einer Liste.
 */
function drawSites() {
  M.sites.clearLayers();
  const z = M.map.getZoom(), list = S.plan.sites.map(s => ({ s, b: s.days[S.day]?.best, p: M.map.project([s.lat, s.lon], z) }))
    .sort((x, y) => (y.s.blocked ? -1 : y.b?.score ?? -1) - (x.s.blocked ? -1 : x.b?.score ?? -1));
  const groups = [];
  for (const it of list) {
    const g = groups.find(g => g.p.distanceTo(it.p) < 38);
    if (g) g.m.push(it); else groups.push({ p: it.p, m: [it] });
  }
  for (const g of groups) {
    const top = g.m[0], s = top.s, b = top.b, c = s.blocked ? 'none' : cls(b?.score);
    const n = g.m.length;
    // ohne Bewertung (z.B. am Abend) nur ein kleiner grauer Punkt statt einer Kugel mit «–»
    const icon = !b && !s.blocked
      ? L.divIcon({ className: '', iconSize: [14, 14], iconAnchor: [7, 7], html: '<div class="mk-e"></div>' })
      : L.divIcon({ className: '', iconSize: [34, 34], iconAnchor: [17, 17], html: `<div class="mk s-${c}${s.blocked ? ' blocked' : ''}">${!s.blocked ? `<i class="mk-ring" style="--f:${Math.max(4, Math.min(100, b.score))}" aria-hidden="true"></i>` : ''}${s.blocked ? '✕' : b.score}${n > 1 ? `<span class="mk-n">${n}</span>` : ''}</div>` });   // Messring von oben (Stil C): farbiger Bogen wächst mit dem Score
    const at = n > 1 ? M.map.unproject(g.p, z) : [s.lat, s.lon];
    const ich = !s.blocked && T.modes.has('thermal') && ICHM.d?.sites ? ichUse(ICHM.d.sites[s.id], s.alt) : null;
    if (ich) L.marker(at, { icon: L.divIcon({ className: '', iconSize: [64, 18], iconAnchor: [32, -19], html: `<div class="mk-ich${ich.capped ? ' cap' : ''}" title="Thermik bis ${Math.round(ich.top / 50) * 50} m${ich.capped ? ' (Wolkenbasis)' : ''}, MeteoSchweiz ICON-CH1">${ich.capped ? '<i aria-hidden="true"></i>' : '↑'}${Math.round(ich.top / 50) * 50}</div>` }), interactive: false, keyboard: false, zIndexOffset: -1000 }).addTo(M.sites);
    L.marker(at, { icon, title: n > 1 ? `${n} Startplätze, bester ${s.name}: ${b ? b.score : 'keine Bewertung'}` : `${s.name}: ${b ? b.score : 'keine Bewertung'}`, keyboard: true, zIndexOffset: b ? b.score : 0 })
      .on('click', () => (RT.active ? routeClick({ lat: s.lat, lng: s.lon }, s.alt) : n > 1 ? mapSheet('group', g.m.map(x => x.s.id)) : mapSheet('site', s.id))).addTo(M.sites);
  }
}
/* ---- Windkarte: Partikel strömen mit dem Prognosewind (eigene Canvas-Ebene, ohne Zusatzbibliothek) */
const WIND_COLORS = [[10, '#2a7fd4'], [20, '#2fa84f'], [30, '#d9b300'], [40, '#ef8a1f'], [Infinity, '#d93a32']];
const windColor = kmh => WIND_COLORS.find(c => kmh < c[0])[1];
const WIND_WIDTH = { '#2a7fd4': 1.5, '#2fa84f': 1.8, '#d9b300': 2.1, '#ef8a1f': 2.4, '#d93a32': 2.7 };   // stärkerer Wind, kräftigere Spur
const W = { level: 'off', hour: 12, data: null, cache: new Map(), layer: null, req: 0, now: false, meas: null };
/* «Wind jetzt» (12.17): die Karte der laufenden Stunde, vom Server an die Messwerte der Stationen angepasst (lib/windnow.js).
   Gilt nur für heute und nicht im Tagesfilm; alle fünf Minuten neu. */
const nowMode = () => W.now && S.day === 0 && isToday() && !FILM.playing;
const nowKey = () => 'now|' + Math.floor(Date.now() / 300000);
const mapIso = () => (nowMode() ? 'now' : windTimeIso());

/** Bodenwind dem Gelände entlang: an Hängen steiler als 8° strömt die Luft dem Hang entlang statt durch den Berg (Schätzung). */
function terrainFlow(w, g, lat, lon) {
  if (!w || !g) return w;
  const x = Math.round((lon - g.lo0) / g.dlo), y = Math.round((lat - g.la0) / g.dla);
  if (x < 0 || y < 0 || x >= g.nx || y >= g.ny) return w;
  const k = y * g.nx + x, slope = g.slope[k];
  if (slope <= 8) return w;
  const a = g.aspect[k] * 360 / 256 * D2R, ax = Math.sin(a), ay = Math.cos(a), sp = Math.hypot(w[0], w[1]);
  if (sp < 0.5) return w;
  const f = Math.min(0.8, (slope - 8) / 22), c = (w[0] * ax + w[1] * ay) * f;
  let u = w[0] - c * ax, v = w[1] - c * ay;
  const n = Math.hypot(u, v);
  if (n < 0.2 * sp) return [u, v];
  const keep = sp * (1 - 0.25 * f) / n;                        // Betrag bleibt fast erhalten, am Hang etwas gebremst
  return [u * keep, v * keep];
}
function windSample(d, lat, lon) {
  if (d.fine) { const f = fineAt(d.fine, lat, lon); if (f) return f; }   // ICON-CH1, rund 1 km
  const g = d.grid, fx = (lon - g.lo0) / g.dlo, fy = (lat - g.la0) / g.dla;
  if (fx < 0 || fy < 0 || fx > g.nx - 1 || fy > g.ny - 1) return null;
  const x0 = Math.min(Math.floor(fx), g.nx - 2), y0 = Math.min(Math.floor(fy), g.ny - 2), tx = fx - x0, ty = fy - y0;
  const i = y0 * g.nx + x0, j = i + g.nx;
  const at = (arr) => {
    const a = arr[i], b = arr[i + 1], c = arr[j], e = arr[j + 1];
    if (a == null || b == null || c == null || e == null) return null;
    return (a * (1 - tx) + b * tx) * (1 - ty) + (c * (1 - tx) + e * tx) * ty;
  };
  const u = at(d.u), v = at(d.v);
  return u == null || v == null ? null : [u, v];
}

const WindLayer = typeof L === 'undefined' ? null : L.Layer.extend({
  onAdd(map) {
    this._map = map;
    if (!map.getPane('wind')) { const p = map.createPane('wind'); p.style.zIndex = 450; p.classList.add('leaflet-wind-pane'); }
    this._c = L.DomUtil.create('canvas', '', map.getPane('wind'));
    this._ctx = this._c.getContext('2d');
    this._still = matchMedia('(prefers-reduced-motion: reduce)').matches;
    map.on('movestart zoomstart', this._moveStart, this);
    map.on('moveend zoomend resize', this._moveEnd, this);
    this._reset();
  },
  _moveStart() { this._moving = true; this._stop(); },
  _moveEnd() { this._moving = false; this._reset(); },
  onRemove(map) {
    this._stop();
    map.off('movestart zoomstart', this._moveStart, this);
    map.off('moveend zoomend resize', this._moveEnd, this);
    this._c.remove();
  },
  setData(d) { this._d = d; this._reset(); },
  /** Neues Windfeld, ohne die Teilchen neu zu streuen (Tagesfilm: das Feld ändert sich laufend). */
  setField(d) {
    const had = this._d; this._d = d;
    if (this._moving) return;                                   // nach dem Verschieben baut sich die Ebene selbst neu auf
    if (!had || (!this._raf && !this._still)) return this._reset();
    if (this._sim) { const t = performance.now(); if (t - (this._fieldAt || 0) > 180) { this._fieldAt = t; this._sim.setField(this._sample); } return; }
    if (this._still && performance.now() - (this._stillAt || 0) > 400) { this._stillAt = performance.now(); this._ctx.clearRect(0, 0, this._w, this._h); this._drawArrows(); }
  },
  /** Geländeraster für den Bodenwind: an steilen Hängen strömt die Luft dem Hang entlang statt durch den Berg. */
  setTerrain(g) { this._g = g || null; },
  _flow(lat, lon) { return terrainFlow(windSample(this._d, lat, lon), this._g, lat, lon); },
  _stop() { cancelAnimationFrame(this._raf); this._raf = 0; if (this._ctx) this._ctx.clearRect(0, 0, this._c.width, this._c.height); },
  _reset() {
    this._stop();
    const map = this._map, size = map.getSize(), dpr = Math.min(2, window.devicePixelRatio || 1);
    L.DomUtil.setPosition(this._c, map.containerPointToLayerPoint([0, 0]));
    this._c.width = size.x * dpr; this._c.height = size.y * dpr;
    this._c.style.width = size.x + 'px'; this._c.style.height = size.y + 'px';
    this._ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this._w = size.x; this._h = size.y;
    // Bildschirm -> Geo linear (bei dieser Kartengrösse genau genug)
    const nw = map.containerPointToLatLng([0, 0]), se = map.containerPointToLatLng([size.x, size.y]);
    this._geo = (x, y) => [nw.lat + (se.lat - nw.lat) * y / size.y, nw.lng + (se.lng - nw.lng) * x / size.x];
    this._sim = null; this._c.classList.remove('wind-glow');
    if (!this._d) return;
    if (this._still) return this._drawArrows();
    if (window.AFCMotion) return this._motion(size, nw, se);
    const n = Math.round(Math.min(2200, size.x * size.y / 260));
    this._p = Array.from({ length: n }, () => this._spawn({}));
    this._last = 0;
    this._raf = requestAnimationFrame(t => this._frame(t));
  },
  /* Motion wie im Prototyp: einzelne leuchtende Punkte, die mit dem Wind fliessen und einen weichen Schweif hinter sich
     herziehen (das Bild klingt Bild für Bild aus), dazu ein Schein (Bloom). Über Graten schneller, hinter Graten (Lee)
     verwirbelt und magenta. Die Karte darunter wird leicht abgedunkelt, damit die Punkte leuchten, bleibt aber erkennbar.
     Eine kleine Szene über dem sichtbaren Ausschnitt: Meter um die Mitte, Höhe aus dem Geländeraster. */
  _motion(size, nw, se) {
    const cLat = (nw.lat + se.lat) / 2, cLon = (nw.lng + se.lng) / 2, mLat = 111320, mLon = 111320 * Math.cos(cLat * D2R);
    const hw = (se.lng - nw.lng) / 2 * mLon, hh = (nw.lat - se.lat) / 2 * mLat, g = T.grid;
    if (!g && !this._gridAsked) { this._gridAsked = true; thermalGrid().then(() => this._map && this._reset()).catch(() => {}); }
    const toGeo = (x, z) => [cLat - z / mLat, cLon + x / mLon];
    const flat = W.level === '700' || !g;                         // auf 3000 m strömt die Luft frei über die Berge
    const hAt = (x, z) => { if (flat) return 0; const [la, lo] = toGeo(x, z), i = Math.round((lo - g.lo0) / g.dlo), j = Math.round((la - g.la0) / g.dla); return i < 0 || j < 0 || i >= g.nx || j >= g.ny ? 0 : g.elev[j * g.nx + i] || 0; };
    const sc = { R: Math.max(hw, hh) * 1.02, ex: 1, toGeo, _meshH: hAt };
    this._sample = (lat, lon) => { const w = windSample(this._d, lat, lon); if (!w) return null; return { g: this._g ? terrainFlow(w, this._g, lat, lon) || w : w, a: w }; };
    const n = Math.round(Math.min(innerWidth < 700 ? 2600 : 4200, size.x * size.y / 115));
    this._sim = AFCMotion.wind(sc, this._sample, { n, calm: calmOn(), glow: true, box: [hw, hh], speed: Math.min(6, Math.max(0.35, sc.R / 4200)) });
    this._kx = size.x / (2 * hw); this._kz = size.y / (2 * hh);
    const dpr = Math.min(2, window.devicePixelRatio || 1), mk = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };
    this._tr = mk(this._c.width, this._c.height); this._trx = this._tr.getContext('2d'); this._trx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this._bl = mk(Math.max(2, this._c.width >> 2), Math.max(2, this._c.height >> 2)); this._blx = this._bl.getContext('2d');
    this._c.classList.add('wind-glow'); this._c.classList.toggle('dark', MO.dark);
    this._last = 0;
    this._raf = requestAnimationFrame(t => this._mframe(t));
  },
  _mframe(t) {
    this._raf = requestAnimationFrame(tt => this._mframe(tt));
    if (document.hidden) { this._last = 0; return; }
    const dt = this._last ? Math.min(0.05, (t - this._last) / 1000) : 0.016; this._last = t;
    const tx = this._trx, w2 = this._w / 2, h2 = this._h / 2, kx = this._kx, kz = this._kz, B = new Map(), calm = calmOn();
    this._sim.calm = calm;
    this._sim.step(dt, (i, h, tl, r, g, b, a, wd) => {
      // nach Farbe und Helligkeit bündeln: wenige Zeichenaufrufe pro Bild, auch auf dem Handy flüssig
      const qa = Math.min(3, (a * 6) | 0), key = ((r * 7 + 0.5) | 0) * 64 + ((g * 7 + 0.5) | 0) * 8 + ((b * 7 + 0.5) | 0) + qa * 512;
      let q = B.get(key); if (!q) B.set(key, q = { c: `rgba(${(r * 255) | 0},${(g * 255) | 0},${(b * 255) | 0},${(0.3 + qa * 0.19).toFixed(2)})`, s: [] });
      const hx = w2 + h[0] * kx, hy = h2 + h[2] * kz;
      q.s.push(hx - (h[0] - tl[0]) * kx * 0.18, hy - (h[2] - tl[2]) * kz * 0.18, hx, hy);
    });
    // Schweif: das alte Bild klingt aus (im Ruhig-Modus schneller, also kürzer)
    tx.globalCompositeOperation = 'destination-out'; tx.fillStyle = `rgba(0,0,0,${calm ? 0.32 : 0.16})`; tx.fillRect(0, 0, this._w, this._h);
    tx.globalCompositeOperation = 'lighter'; tx.lineCap = 'round'; tx.lineWidth = calm ? 1.7 : 2.1;
    for (const q of B.values()) {
      tx.strokeStyle = q.c; tx.beginPath();
      for (let k = 0; k < q.s.length; k += 4) { tx.moveTo(q.s[k], q.s[k + 1]); tx.lineTo(q.s[k + 2], q.s[k + 3]); }
      tx.stroke();
    }
    // sichtbares Bild: Spuren, dazu ein weicher Schein aus dem verkleinerten Bild (Bloom)
    const ctx = this._ctx, W = this._c.width, H = this._c.height;
    ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, W, H);
    ctx.drawImage(this._tr, 0, 0);
    if (!calm) {
      const bx = this._blx, bw = this._bl.width, bh = this._bl.height;
      bx.clearRect(0, 0, bw, bh); bx.drawImage(this._tr, 0, 0, bw, bh);
      ctx.globalCompositeOperation = 'lighter'; ctx.globalAlpha = 0.75; ctx.drawImage(this._bl, 0, 0, W, H);
      ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
    }
  },
  _spawn(p) { p.x = Math.random() * this._w; p.y = Math.random() * this._h; p.age = Math.floor(Math.random() * 80); return p; },
  _frame(t) {
    this._raf = requestAnimationFrame(tt => this._frame(tt));
    if (t - this._last < 33 || document.hidden) return;   // ca. 30 Bilder pro Sekunde
    this._last = t;
    const ctx = this._ctx;
    ctx.globalCompositeOperation = 'destination-in';
    ctx.fillStyle = 'rgba(0,0,0,0.945)';                       // lange, weich auslaufende Spuren
    ctx.fillRect(0, 0, this._w, this._h);
    ctx.globalCompositeOperation = 'source-over';
    ctx.lineCap = 'round';
    const groups = new Map();
    for (const p of this._p) {
      const [lat, lon] = this._geo(p.x, p.y);
      const w = this._flow(lat, lon);
      if (!w || p.age++ > 110) { this._spawn(p); p.age = 0; continue; }
      const sp = Math.hypot(w[0], w[1]);
      if (sp < 1.5) { if (p.age > 30) { this._spawn(p); p.age = 0; } continue; }   // Windstille: keine stehenden Punkte
      const k = 0.3 / sp + 0.052;                             // km/h -> Pixel je Bild, unabhängig vom Zoom; schwacher Wind bleibt als Spur sichtbar
      const nx = p.x + w[0] * k, ny = p.y - w[1] * k;
      const col = windColor(sp);
      if (!groups.has(col)) groups.set(col, []);
      groups.get(col).push(p.x, p.y, nx, ny);
      p.x = nx; p.y = ny;
      if (nx < 0 || ny < 0 || nx > this._w || ny > this._h) this._spawn(p);
    }
    // zuerst ein heller Saum, damit die Spuren auf Wald, Fels und Schnee gleich gut lesbar sind, dann die Farbe
    ctx.strokeStyle = 'rgba(255,255,255,0.4)'; ctx.lineWidth = 3; ctx.beginPath();
    for (const seg of groups.values()) for (let i = 0; i < seg.length; i += 4) { ctx.moveTo(seg[i], seg[i + 1]); ctx.lineTo(seg[i + 2], seg[i + 3]); }
    ctx.stroke();
    for (const [col, seg] of groups) {
      ctx.strokeStyle = col; ctx.lineWidth = WIND_WIDTH[col] || 1.8; ctx.beginPath();
      for (let i = 0; i < seg.length; i += 4) { ctx.moveTo(seg[i], seg[i + 1]); ctx.lineTo(seg[i + 2], seg[i + 3]); }
      ctx.stroke();
    }
  },
  _drawArrows() {
    // Ruhige Darstellung bei «Bewegung reduzieren»: Pfeile im Raster
    const ctx = this._ctx, step = 46;
    ctx.lineWidth = 2;
    for (let y = step / 2; y < this._h; y += step) for (let x = step / 2; x < this._w; x += step) {
      const [lat, lon] = this._geo(x, y), w = this._flow(lat, lon);
      if (!w) continue;
      const sp = Math.hypot(w[0], w[1]); if (sp < 1) continue;
      const len = Math.min(20, 6 + sp / 2), dx = w[0] / sp * len, dy = -w[1] / sp * len;
      ctx.strokeStyle = windColor(sp); ctx.beginPath();
      ctx.moveTo(x - dx / 2, y - dy / 2); ctx.lineTo(x + dx / 2, y + dy / 2);
      const a = Math.atan2(dy, dx);
      ctx.lineTo(x + dx / 2 - 6 * Math.cos(a - 0.5), y + dy / 2 - 6 * Math.sin(a - 0.5));
      ctx.moveTo(x + dx / 2, y + dy / 2);
      ctx.lineTo(x + dx / 2 - 6 * Math.cos(a + 0.5), y + dy / 2 - 6 * Math.sin(a + 0.5));
      ctx.stroke();
    }
  }
});

function windTimeIso() {
  const date = S.plan?.dates?.[S.day];
  if (!date) return new Date().toISOString();
  return new Date(`${date}T${String(W.hour).padStart(2, '0')}:00:00`).toISOString();
}
function syncWindBar() {
  $$('#v-map .wseg[data-act="wind"]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.lvl === W.level)));
  $$('#v-map .tseg').forEach(b => b.setAttribute('aria-pressed', String(T.modes.has(b.dataset.mode))));
  { const cur = mapViewNow(); $$('#windBar [data-act="view"]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.v === cur))); }
  const on = W.level !== 'off';
  $('#windBar .wind-legend').hidden = !on;
  $('#windBar .wind-legend .fine').hidden = W.level !== '10m';
  $('#windBar .thermal-legend.sun-legend').hidden = !T.modes.has('sun');
  $('#windBar .thermal-legend.th-legend').hidden = !T.modes.has('thermal'); $('#windBar .soar-legend').hidden = !T.modes.has('soar'); $('#windBar .lee-legend').hidden = !T.modes.has('lee');
  const nw = nowMode();
  if (nw && nowHourToday() != null) W.hour = Math.min(20, Math.max(6, nowHourToday()));
  if (!FILM.playing && !mapBetween()) { $('#windHour').step = 'any'; $('#windHour').value = W.hour; $('#windHourT').textContent = nw ? 'Jetzt' : `${W.hour} Uhr`; sunArc(T.data?.sunPos); }
  const nb = $('#windNowBtn'); nb.setAttribute('aria-pressed', String(nw)); nb.hidden = !(S.day === 0 && isToday());
  $('#windHour').disabled = nw;
  const nt = $('#windNowT'), ms = nw ? W.meas || T.data?.measured : null;
  nt.hidden = !nw; if (nw) nt.textContent = ms ? `Gemessen an ${ms.stations.length} Stationen, Stand ${whenTxt(ms.at)}. Zwischen den Stationen geschätzt.` : 'Messwerte werden geladen …';
  const fb = $('#filmBtn');
  fb.setAttribute('aria-pressed', String(FILM.playing)); fb.classList.toggle('busy', FILM.busy);
  fb.setAttribute('aria-label', FILM.playing ? 'Tagesfilm anhalten' : 'Tagesfilm abspielen: Wind, Sonne und Thermik von 6 bis 20 Uhr');
  fb.title = FILM.playing ? 'Anhalten' : 'Tagesfilm abspielen';
  // Zusammengeklappt: nur Zusammenfassung und Uhrzeit, damit die Karte auf dem Handy frei bleibt
  $('#windBar').classList.toggle('multi', T.modes.size > 1);
  if (!RUHIG()) {
    const folded = store.get('barFold', innerWidth < 600);
    $('#windBar').classList.toggle('folded', folded);
    $('#windBar .bar-fold').setAttribute('aria-expanded', String(!folded));
  }
  $('#windBar').classList.toggle('any', W.level !== 'off' || T.modes.size > 0 || FILM.playing);
  const parts = [W.level === 'off' ? null : (nw ? 'Wind jetzt ' : 'Wind ') + ({ '10m': 'Boden', 800: '2000 m', 700: '3000 m' })[W.level], T_MODES.filter(m => T.modes.has(m)).map(m => T_NAMES[m]).join(', ')].filter(Boolean);
  $('#barSum').textContent = parts.length ? parts.join(' · ') : 'Wind und Aufwind: aus';
  const lb = $('.map-tools [data-act="layers"]'); if (lb) lb.classList.toggle('on', parts.length > 0);
}
async function updateWind() {
  W.ft = null;
  syncWindBar();
  if (!M.map || !WindLayer) return;
  if (W.level === 'off') { if (W.layer) { M.map.removeLayer(W.layer); W.layer = null; } return; }
  if (FILM.playing) { if (!W.layer) W.layer = new WindLayer().addTo(M.map); windTerrain(); return filmDraw(); }
  const now = nowMode(), key = now ? `${W.level}|${nowKey()}` : `${W.level}|${windTimeIso()}`, req = ++W.req;
  let d = W.cache.get(key);
  if (!d) {
    try {
      const r = await fetch(now ? `/api/wind?level=${W.level}&now=1` : `/api/wind?level=${W.level}&t=${encodeURIComponent(windTimeIso())}`);
      if (r.status === 202) { mapMsg('Windkarte wird noch geladen, bitte in einer Minute nochmals versuchen.'); setTimeout(() => mapMsg(''), 6000); return; }
      if (!r.ok) throw new Error(r.status === 404 ? 'keine Daten für diese Zeit' : 'Fehler ' + r.status);
      d = await r.json();
      W.cache.set(key, d);
      if (W.cache.size > 60) W.cache.delete(W.cache.keys().next().value);
    } catch (err) { if (req === W.req) { mapMsg('Windkarte: ' + errTxt(err)); setTimeout(() => mapMsg(''), 6000); } return; }
  }
  if (req !== W.req || W.level === 'off') return;
  if (!W.layer) W.layer = new WindLayer().addTo(M.map);
  windTerrain();
  W.layer.setData(d);
  W.meas = now ? d.measured || null : null;
  syncWindBar();
  const stamp = W.meas?.at || null;
  if (stamp !== W.measAt) { W.measAt = stamp; drawStationsNow(); }   // Ringe an den Stationen nur neu zeichnen, wenn sich der Stand ändert
}
/** Am Boden folgt die Strömung dem Gelände; in der Höhe strömt sie frei darüber. */
function windTerrain() {
  if (!W.layer) return;
  if (W.level !== '10m') return W.layer.setTerrain(null);
  if (T.grid) return W.layer.setTerrain(T.grid);
  thermalGrid().then(g => { if (W.layer && W.level === '10m') W.layer.setTerrain(g); }).catch(() => {});
}

/* ---- Thermik-Wärmekarte: Schätzung aus Sonne auf dem Hang, Thermikhöhe, Geländeform und Wolken.
   Soaring-Ansicht: wo der Wind frontal auf einen steilen Hang trifft (Hangaufwind, auch ohne Thermik).
   Das Geländeraster (ca. 250 m) kommt einmal vom Server, die Wetterwerte je Stunde aus /api/thermal. */
const T_MODES = ['sun', 'thermal', 'soar', 'lee'], T_NAMES = { sun: 'Sonne', thermal: 'Thermik', soar: 'Soaring', lee: 'Lee' };
const T = { modes: new Set(), layers: {}, grid: null, gridReq: null, cache: new Map(), layer: null, data: null, req: 0 };
const D2R = Math.PI / 180;

async function thermalGrid() {
  if (T.grid) return T.grid;
  T.gridReq ??= (async () => {
    const r = await fetch('/terrain-grid.bin');
    if (!r.ok) throw new Error('Geländeraster fehlt (' + r.status + ')');
    const buf = await r.arrayBuffer(), dv = new DataView(buf), hl = dv.getUint32(0, true);
    const g = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, hl)));
    const o = 4 + hl + ((4 + hl) % 2), N = g.ny * g.nx;
    const copy = (Ctor, off, n) => new Ctor(buf.slice(off, off + n * Ctor.BYTES_PER_ELEMENT));
    // Optional: Thermik aus Flügen (kk7), auf diesem Mac mit tools/calibrate-kk7.js erzeugt
    let kk7 = null;
    try {
      const rk = await fetch('/kk7-grid.bin');
      if (rk.ok) {
        const kb = await rk.arrayBuffer(), kl = new DataView(kb).getUint32(0, true), km = JSON.parse(new TextDecoder().decode(new Uint8Array(kb, 4, kl)));
        if (km.nx === g.nx && km.ny === g.ny) kk7 = new Uint8Array(kb, 4 + kl, N);
      }
    } catch {}
    // Bodenbedeckung (BFS Arealstatistik, tools/landcover.js): Thermikfaktor je Zelle × 100, 0 = keine Daten
    let land = null;
    try {
      const rl = await fetch('/landcover-grid.bin');
      if (rl.ok) { const lb = await rl.arrayBuffer(), ll = new DataView(lb).getUint32(0, true), lm = JSON.parse(new TextDecoder().decode(new Uint8Array(lb, 4, ll))); if (lm.nx === g.nx && lm.ny === g.ny) land = new Uint8Array(lb, 4 + ll, N); }
    } catch {}
    // Bodenfaktor im Verhältnis zum Mittel seiner Umgebung (rund 1 km wie ICON-CH1): ICON kennt den Boden grob schon,
    // die feine Verteilung darin kommt aus der Arealstatistik
    let landRel = null;
    if (land) {
      landRel = new Float32Array(N); const R = 2;
      for (let y = 0; y < g.ny; y++) for (let x = 0; x < g.nx; x++) {
        let sm = 0, n = 0;
        for (let yy = Math.max(0, y - R); yy <= Math.min(g.ny - 1, y + R); yy++) for (let xx = Math.max(0, x - R); xx <= Math.min(g.nx - 1, x + R); xx++) { const v = land[yy * g.nx + xx]; if (v) { sm += v; n++; } }
        const v = land[y * g.nx + x]; landRel[y * g.nx + x] = v && n ? v / (sm / n) : 1;
      }
    }
    T.grid = { ...g, kk7, land, landRel, elev: copy(Uint16Array, o, N), slope: new Uint8Array(buf, o + 2 * N, N), aspect: new Uint8Array(buf, o + 3 * N, N), form: new Int8Array(buf, o + 4 * N, N) };
    return T.grid;
  })().catch(e => { T.gridReq = null; throw e; });
  return T.gridReq;
}

/** Schneekarte aus ICON-CH1 (MeteoSchweiz) auf dem Geländeraster: 0-100 % je Zelle, 255 = keine Daten. Alle 30 Minuten neu gefragt. */
const SNOW = { at: 0, data: null, t: null, req: null };
async function snowGrid() {
  if (SNOW.data && Date.now() - SNOW.at < 30 * 60000) return SNOW.data;
  SNOW.req ??= (async () => {
    try {
      const r = await fetch('/api/schnee');
      if (r.status === 200) { const g = await thermalGrid(), b = new Uint8Array(await r.arrayBuffer()); if (b.length === g.nx * g.ny) { SNOW.data = b; SNOW.t = r.headers.get('X-AFC-Time'); } }
    } catch {}
    SNOW.at = Date.now(); SNOW.req = null;
    return SNOW.data;
  })();
  return SNOW.req;
}
/** Wetterwert am Ort (bilinear, fehlende Rasterpunkte werden übersprungen). */
function fieldAt(d, arr, lat, lon) {
  const g = d.grid, fx = Math.min(Math.max((lon - g.lo0) / g.dlo, 0), g.nx - 1), fy = Math.min(Math.max((lat - g.la0) / g.dla, 0), g.ny - 1);
  const x0 = Math.min(Math.floor(fx), g.nx - 2), y0 = Math.min(Math.floor(fy), g.ny - 2), tx = fx - x0, ty = fy - y0;
  // ohne Zwischenlisten: diese Funktion läuft für den Tagesfilm millionenfach
  const i = y0 * g.nx + x0, j = i + g.nx, a = arr[i], b = arr[i + 1], c = arr[j], e = arr[j + 1];
  let s = 0, w = 0, k;
  if (a != null) { k = (1 - tx) * (1 - ty); s += a * k; w += k; }
  if (b != null) { k = tx * (1 - ty); s += b * k; w += k; }
  if (c != null) { k = (1 - tx) * ty; s += c * k; w += k; }
  if (e != null) { k = tx * ty; s += e * k; w += k; }
  return w > 0 ? s / w : null;
}

/** Sonnenenergie auf dem Hang im Verhältnis zur Ebene (direkter Anteil nach Einfallswinkel, diffuser Anteil gleichmässig). */
function slopeSun(sw, pos, slopeDeg, aspectDeg) {
  if (!(sw > 0) || !(pos.elev > 0)) return 0;
  const s = slopeDeg * D2R, e = pos.elev * D2R;
  const cosi = Math.cos(s) * Math.sin(e) + Math.sin(s) * Math.cos(e) * Math.cos((pos.az - aspectDeg) * D2R);
  return sw * (0.28 + 0.72 * Math.min(3, Math.max(0, cosi) / Math.max(Math.sin(e), 0.15)));
}

/** Thermikwert 0–1 einer Rasterzelle mit Begründung. */
function thermalCell(d, g, k, lat, lon) {
  const elev = g.elev[k], slope = g.slope[k], aspect = g.aspect[k] * 360 / 256, form = g.form[k] * 2;
  const top = fieldAt(d, d.top, lat, lon), wstar = fieldAt(d, d.wstar, lat, lon) ?? 0;
  const low = fieldAt(d, d.low, lat, lon) ?? 0, rain = fieldAt(d, d.rain, lat, lon) ?? 0;
  // Der Boden braucht Zeit zum Aufheizen: diese und die vorherige Stunde zählen
  const swNow = fieldAt(d, d.sun, lat, lon), swBefore = fieldAt(d, d.sunBefore, lat, lon);
  const heatNow = slopeSun(swNow, d.sunPos, slope, aspect);
  const heatBefore = slopeSun(swBefore, d.sunPrev, slope, aspect);
  // Wärmestrom aus ICON-CH1 (1 km): wie viel Wärme der Boden wirklich an die Luft gibt, mit Wolken, Schnee, Boden und
  // Feuchte. Hangneigung und Ausrichtung verteilen ihn fein (Sonne auf dem Hang im Verhältnis zur Ebene).
  const shf = d.fine?.shf ? fieldAt({ grid: d.fine.grid }, d.fine.shf, lat, lon) : null;
  const flat = slopeSun(swNow, d.sunPos, 0, 0) * 0.6 + slopeSun(swBefore, d.sunPrev, 0, 0) * 0.4;
  const gain = flat > 20 ? Math.min(2.2, (0.6 * heatNow + 0.4 * heatBefore) / flat) : 1;
  const heat = shf != null ? Math.min(1.2, Math.max(0, shf) * gain / SHF_REF) : Math.min(1.2, (0.6 * heatNow + 0.4 * heatBefore) / 750);
  const reach = top == null ? 0 : top - elev;
  const fReach = Math.min(1, Math.max(0, (reach - 100) / 900));
  // Gewichtung abgeglichen mit kk7 (rund 3,8 Mio. Flüge, tools/calibrate-kk7.js, 30.10.2026):
  // Geländeform und Steilheit zählen weniger als angenommen, auch flaches Gelände liefert Thermik
  const fForm = Math.min(1.3, Math.max(0.25, 0.62 + form / 230));      // Kreten und Kuppen lösen etwas besser aus
  const fSlope = slope < 2 ? 0.6 : 0.84 + 0.16 * Math.min(1, slope / 40);
  // Wo Piloten tatsächlich Thermik gefunden haben (kk7), falls auf diesem Mac abgeglichen; sonst neutral
  const flights = g.kk7 ? g.kk7[k] / 255 : null;
  const fFlights = flights == null ? 1 : 0.4 + 0.9 * flights;
  const fStrength = Math.min(1.2, Math.max(0.2, wstar / 2));
  // Wolkenschatten, Schnee und Boden stecken im ICON-Wärmestrom schon drin: dann nur Regen und die feine Bodenverteilung
  const fRain = rain >= 0.3 ? 0 : rain >= 0.1 ? 0.5 : 1;
  const fCloud = shf != null ? fRain : (1 - 0.7 * Math.min(100, low) / 100) * fRain;
  // Boden (BFS Arealstatistik): Fels und Geröll heizen schneller, Wald träger, Wasser und Gletscher kaum
  const land = g.land && g.land[k] ? g.land[k] / 100 : null, fLand = shf != null ? Math.min(1.6, Math.max(0.2, g.landRel?.[k] ?? 1)) : land ?? 1;
  // Schnee (ICON-CH1): weisser Boden wirft die Sonne zurück und heizt kaum
  const sn = SNOW.data && SNOW.data.length === g.elev.length && SNOW.data[k] <= 100 ? SNOW.data[k] : null, fSnow = sn == null || shf != null ? 1 : 1 - 0.85 * sn / 100;
  let v = heat * fReach * fForm * fSlope * fStrength * fCloud * fFlights * fLand * fSnow;
  // Lee: hinter Kreten zerreisst oder unterdrückt absinkende Luft die Thermik (nur rechnen, wo es überhaupt Thermik gibt)
  let lee = 0;
  if (v > 0.05) { lee = leeCell(d, g, k, lat, lon).v || 0; v *= 1 - 0.6 * lee; }
  v = Math.min(1, v ** 1.4);   // nur die besten Stellen leuchten
  return { v, elev, slope, aspect, form, top, reach, wstar, low, rain, flights, land, snow: sn, lee, heat: Math.round(0.6 * heatNow + 0.4 * heatBefore), shf: shf == null ? null : Math.round(Math.max(0, shf) * gain) };
}
const SHF_REF = 250;   // W/m² Wärmestrom, der einem kräftigen Thermiktag in der Ebene entspricht (Wert 1)

const THERMAL_RAMP = [[0.2, [255, 230, 90, 0]], [0.3, [255, 210, 60, 110]], [0.5, [255, 140, 30, 170]], [0.7, [235, 60, 30, 200]], [1, [180, 0, 60, 220]]];
const SOAR_RAMP = [[0.2, [80, 200, 220, 0]], [0.35, [80, 200, 220, 110]], [0.6, [30, 150, 230, 170]], [1, [20, 70, 200, 215]]];
const SOAR_STRONG = [200, 40, 200, 190];
function rampRgba(ramp, v) {
  if (v <= ramp[0][0]) return null;
  for (let i = 1; i < ramp.length; i++) {
    const [b, cb] = ramp[i], [a, ca] = ramp[i - 1];
    if (v <= b) { const t = (v - a) / (b - a); return ca.map((c, j) => Math.round(c + (cb[j] - c) * t)); }
  }
  return ramp[ramp.length - 1][1];
}

/** Wind auf Geländehöhe: Bodenwind in tiefen Lagen, darüber zwischen 2000 m und 3000 m interpoliert. */
function windAtAlt(d, lat, lon, elev) { return windMix(windLevels(d, lat, lon), elev); }
/** Wind der drei Höhen an einem Ort: [Boden, ca. 2000 m, ca. 3000 m], je [u, v] oder null. */
/** Wind in drei Höhen [Boden, ca. 2000 m, ca. 3000 m] (u, v km/h). Boden aus ICON-CH1 (rund 1 km), wenn vorhanden; coarse = nur das grobe Raster. */
function windLevels(d, lat, lon, coarse = false) {
  const at = k => { const w = d.wind?.[k]; if (!w) return null; const u = fieldAt(d, w.u, lat, lon), v = fieldAt(d, w.v, lat, lon); return u == null || v == null ? null : [u, v]; };
  const f = !coarse && d.fine ? fineAt(d.fine, lat, lon) : null;
  return [f || at('10m'), at('800'), at('700')];
}
function fineAt(f, lat, lon) {
  const g = f.grid, fx = (lon - g.lo0) / g.dlo, fy = (lat - g.la0) / g.dla;
  if (fx < 0 || fy < 0 || fx > g.nx - 1 || fy > g.ny - 1) return null;
  const u = fieldAt({ grid: g }, f.u, lat, lon), v = fieldAt({ grid: g }, f.v, lat, lon);
  return u == null || v == null ? null : [u, v];
}
function windMix(lv, elev) {
  const mix = (a, b, t) => (!a ? b : !b ? a : [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
  if (elev <= 1200) return lv[0];
  if (elev <= 1950) return mix(lv[0], lv[1], (elev - 1200) / 750);
  return mix(lv[1], lv[2], Math.min(1, (elev - 1950) / 1060));
}

/** Soaringwert 0–1 einer Rasterzelle: Wind frontal auf steilen Hang, Kreten verstärken. */
function soarCell(d, g, k, lat, lon) {
  const elev = g.elev[k], slope = g.slope[k], aspect = g.aspect[k] * 360 / 256, form = g.form[k] * 2;
  const w = windAtAlt(d, lat, lon, elev);
  if (!w) return { v: 0, elev, slope, aspect, form, speed: null };
  const speed = Math.hypot(w[0], w[1]);
  // Anteil, der frontal auf den Hang strömt (der Hang schaut nach «aspect», der Wind muss von dort kommen)
  const into = -(w[0] * Math.sin(aspect * D2R) + w[1] * Math.cos(aspect * D2R));
  const from = (Math.atan2(-w[0], -w[1]) / D2R + 360) % 360;
  const fWind = into < 8 ? 0 : into < 15 ? (into - 8) / 7 : into <= 28 ? 1 : Math.max(0.6, 1 - (into - 28) / 17);
  const fSlope = Math.min(1, Math.max(0, (slope - 10) / 15));
  const fForm = Math.min(1.3, Math.max(0.3, 0.6 + form / 100));
  const strong = speed > 35 && into > 20 && slope >= 10;
  return { v: Math.min(1, fWind * fSlope * fForm), strong, elev, slope, aspect, form, speed, into, from };
}

/**
 * Lee einer Rasterzelle: Gibt es gegen den Wind (bis 6 km) eine Krete, die deutlich höher liegt, sinkt die Luft dahinter
 * ab und kann Rotoren bilden. Je höher die Krete, desto weiter reicht das Lee (etwa 8-mal ihre Höhe über der Zelle).
 * Zählt erst ab 12 km/h Wind auf Kretenhöhe, voll ab 30 km/h.
 */
const LEE_RAMP = [[0.12, [125, 90, 200, 0]], [0.25, [125, 90, 200, 90]], [0.55, [95, 55, 175, 150]], [1, [60, 25, 120, 205]]];
function leeCell(d, g, k, lat, lon) {
  const x = k % g.nx, y = (k - x) / g.nx, e = g.elev[k];
  const lv = windLevels(d, lat, lon), w0 = windMix(lv, e + 600);
  if (!w0) return { v: 0, elev: e, speed: null };
  const from = (Math.atan2(-w0[0], -w0[1]) / D2R + 360) % 360, sp0 = Math.hypot(w0[0], w0[1]);
  if (sp0 < 8) return { v: 0, elev: e, speed: sp0, from };
  const kx = g.dlo * 111.32 * Math.cos(lat * D2R), ky = g.dla * 111.32, sx = Math.sin(from * D2R), sy = Math.cos(from * D2R);
  let best = { v: 0 };
  for (let s = 1; s <= 24; s++) {
    const dist = s * 0.25, px = Math.round(x + sx * dist / kx), py = Math.round(y + sy * dist / ky);
    if (px < 0 || py < 0 || px >= g.nx || py >= g.ny) break;
    const h = g.elev[py * g.nx + px], dh = h - e;
    if (dh < 120 || dh / (dist * 1000) < 0.1) continue;
    const reach = dh / 1000 * 8;
    if (dist > reach) continue;
    const w = windMix(lv, h), sp = w ? Math.hypot(w[0], w[1]) : sp0;
    const fWind = Math.min(1, Math.max(0, (sp - 12) / 18));
    const v = fWind * Math.min(1, dh / 500) * Math.sqrt(1 - dist / reach);
    if (v > best.v) best = { v, dh, dist, sp };
  }
  return { ...best, v: Math.min(1, best.v), elev: e, speed: sp0, from };
}
function leeWhy(c) {
  const level = c.v >= 0.55 ? 'stark' : c.v >= 0.25 ? 'deutlich' : c.v > 0.12 ? 'leicht' : 'kaum';
  const why = [];
  if (c.speed == null) return { title: 'Lee', elev: c.elev, why: ['keine Winddaten'] };
  why.push(`Wind ${Math.round(c.speed)} km/h aus ${dirLabel(c.from)}`);
  if (c.dh) {
    why.push(`${dirLabel(c.from)} von hier liegt in ${c.dist.toFixed(1).replace('.0', '')} km eine Krete, rund ${Math.round(c.dh / 50) * 50} m höher`);
    why.push(`Wind auf Kretenhöhe ${Math.round(c.sp)} km/h: ${c.v >= 0.25 ? 'absinkende Luft, Turbulenz und Rotor möglich, hier nicht tief fliegen und nicht landen' : 'schwaches Lee, Turbulenz möglich'}`);
  } else why.push(c.speed < 8 ? 'wenig Wind: kaum Lee' : 'gegen den Wind keine höhere Krete in der Nähe');
  why.push('Grobe Schätzung aus Gelände und Modellwind, Talwind und Thermik sind nicht eingerechnet');
  return { title: 'Lee ' + level, elev: c.elev, why };
}

/**
 * Sonne und Schatten einer Rasterzelle: Steht die Sonne über dem Horizont, wirft eine Krete in Sonnenrichtung (bis 9 km)
 * Schatten, wenn sie höher liegt als der Sonnenstrahl; sonst zählt, wie steil die Sonne auf den Hang fällt.
 */
function sunCell(d, g, k, lat, lon) {
  const pos = d.sunPos, e = g.elev[k], slope = g.slope[k], aspect = g.aspect[k] * 360 / 256;
  if (!(pos.elev > 0.5)) return { night: true, elev: e, slope, aspect };
  const x = k % g.nx, y = (k - x) / g.nx;
  const kx = g.dlo * 111.32 * Math.cos(lat * D2R), ky = g.dla * 111.32, sx = Math.sin(pos.az * D2R), sy = Math.cos(pos.az * D2R), tan = Math.tan(pos.elev * D2R);
  for (let s = 1; s <= 30; s++) {
    const dist = s <= 12 ? s * 0.25 : 3 + (s - 12) * 0.34, px = Math.round(x + sx * dist / kx), py = Math.round(y + sy * dist / ky);
    if (px < 0 || py < 0 || px >= g.nx || py >= g.ny) break;
    const dh = g.elev[py * g.nx + px] - e;
    if (dh > dist * 1000 * tan + 25) return { cast: true, dh, dist, elev: e, slope, aspect };
  }
  const sl = slope * D2R, el = pos.elev * D2R;
  const cosi = Math.cos(sl) * Math.sin(el) + Math.sin(sl) * Math.cos(el) * Math.cos((pos.az - aspect) * D2R);
  const sw = fieldAt(d, d.sun, lat, lon) ?? 0, clear = 990 * Math.sin(el) - 30;
  return { cosi, self: cosi <= 0.02, sky: Math.min(1, Math.max(0, sw / Math.max(60, clear))), sw, elev: e, slope, aspect };
}
/** Helligkeit einer Zelle: -1 Schatten oder Nacht, 0 flaches Licht, bis 1 voll besonnter Hang (unter Wolken blasser). */
function sunLight(c) {
  if (c.night) return -1.15;
  if (c.cast || c.self) return -1;
  return Math.min(1, Math.max(0, (c.cosi - 0.18) / 0.6)) * (0.3 + 0.7 * c.sky);
}
/** Sonnenbild: Lichtfeld rechnen, weichzeichnen (Halbschatten statt Treppenkanten), dann einfärben. */
function sunImage(d, g, ctx, img, step = 1) {
  const W2 = img.width, H2 = img.height, N = W2 * H2;
  let f = new Float32Array(N), t = new Float32Array(N);
  for (let y = 0; y < H2; y++) { const gy = y * step, lat = g.la0 + gy * g.dla; for (let x = 0; x < W2; x++) f[y * W2 + x] = sunLight(sunCell(d, g, gy * g.nx + x * step, lat, g.lo0 + x * step * g.dlo)); }
  for (let pass = 0; pass < (step > 1 ? 1 : 2); pass++) {
    for (let y = 0; y < H2; y++) for (let x = 0; x < W2; x++) { const k = y * W2 + x; t[k] = (f[x > 0 ? k - 1 : k] + f[k] + f[x < W2 - 1 ? k + 1 : k]) / 3; }
    for (let y = 0; y < H2; y++) for (let x = 0; x < W2; x++) { const k = y * W2 + x; f[k] = (t[y > 0 ? k - W2 : k] + t[k] + t[y < H2 - 1 ? k + W2 : k]) / 3; }
  }
  const px = img.data;
  for (let y = 0; y < H2; y++) for (let x = 0; x < W2; x++) {
    const v = f[y * W2 + x], o = ((H2 - 1 - y) * W2 + x) * 4;
    if (v < 0) { px[o] = 20; px[o + 1] = 32; px[o + 2] = 78; px[o + 3] = Math.round(Math.min(1.15, -v) * 92); }
    else { px[o] = 255; px[o + 1] = 190; px[o + 2] = 56; px[o + 3] = Math.round(v * 96); }
  }
  ctx.putImageData(img, 0, 0);
}
function sunWhy(d, c) {
  const pos = d.sunPos, why = [];
  if (c.night) return { title: 'Sonne: noch nicht aufgegangen oder schon unter', elev: c.elev, why: ['Die Sonne steht unter dem Horizont'] };
  why.push(`Sonne ${Math.round(pos.elev)}° hoch im ${dirLabel(pos.az)}`);
  if (c.cast) why.push(`Schatten: ${dirLabel(pos.az)} von hier liegt in ${c.dist.toFixed(1).replace('.0', '')} km Gelände, das rund ${Math.round(c.dh / 50) * 50} m höher ist`);
  else if (c.self) why.push(`${dirLabel(c.aspect)}-Hang: von der Sonne abgewandt`);
  else {
    why.push(c.slope >= 8 ? `${dirLabel(c.aspect)}-Hang, ${c.slope}° steil: ${c.cosi >= 0.6 ? 'die Sonne trifft fast senkrecht auf' : c.cosi >= 0.3 ? 'die Sonne trifft schräg auf' : 'die Sonne streift nur flach'}` : 'flaches Gelände in der Sonne');
    if (c.sky < 0.45) why.push('Wolken dämpfen die Sonne deutlich');
    else if (c.sky < 0.8) why.push('Etwas Bewölkung, die Sonne kommt nur teilweise durch');
  }
  why.push('Schattenwurf aus dem Geländemodell (250 m): schmale Felsbänder und Wald fehlen');
  return { title: c.cast || c.self ? 'Schatten' : 'Sonne', elev: c.elev, why };
}

/** Bild einer Ebene. step 2 rechnet nur jede zweite Zelle (viermal schneller, für den Tagesfilm; beim Anhalten kommt das genaue Bild). */
function thermalImage(d, g, mode, step = 1) {
  const W2 = Math.floor((g.nx - 1) / step) + 1, H2 = Math.floor((g.ny - 1) / step) + 1;
  const c = document.createElement('canvas'); c.width = W2; c.height = H2;
  const ctx = c.getContext('2d'), img = ctx.createImageData(W2, H2);
  if (mode === 'sun') { sunImage(d, g, ctx, img, step); return c; }
  for (let y = 0; y < H2; y++) {
    const gy = y * step, lat = g.la0 + gy * g.dla, row = (H2 - 1 - y) * W2;      // Bild beginnt im Norden
    for (let x = 0; x < W2; x++) {
      const k = gy * g.nx + x * step, lon = g.lo0 + x * step * g.dlo;
      let col;
      if (mode === 'lee') col = rampRgba(LEE_RAMP, leeCell(d, g, k, lat, lon).v);
      else if (mode === 'soar') { const c = soarCell(d, g, k, lat, lon); col = c.strong ? SOAR_STRONG : rampRgba(SOAR_RAMP, c.v); }
      else col = rampRgba(THERMAL_RAMP, thermalCell(d, g, k, lat, lon).v);
      if (col) img.data.set(col, (row + x) * 4);
    }
  }
  ctx.putImageData(img, 0, 0);
  return c;
}

/** Bild-Ebene, die direkt aus einer Zeichenfläche kommt: zwei Stunden lassen sich stufenlos überblenden. */
const CanvasOverlay = typeof L === 'undefined' ? null : L.ImageOverlay.extend({
  _initImage() {
    const c = this._image = L.DomUtil.create('canvas', 'leaflet-image-layer ' + (this._zoomAnimated ? 'leaflet-zoom-animated ' : '') + (this.options.className || ''));
    c.width = this.options.w; c.height = this.options.h;
    c.onselectstart = L.Util.falseFn; c.onmousemove = L.Util.falseFn;
    this._ctx2 = c.getContext('2d');
  },
  /** Bild a, oder Mischung aus a und b (f = Anteil von b, 0–1). */
  blend(a, b, f = 0) {
    const ctx = this._ctx2; if (!ctx || !a) return;
    const w = ctx.canvas.width, h = ctx.canvas.height;
    ctx.imageSmoothingEnabled = true;
    ctx.globalCompositeOperation = 'copy'; ctx.globalAlpha = b ? 1 - f : 1; ctx.drawImage(a, 0, 0, w, h);
    if (b && f > 0) { ctx.globalCompositeOperation = 'lighter'; ctx.globalAlpha = f; ctx.drawImage(b, 0, 0, w, h); }
    ctx.globalCompositeOperation = 'source-over'; ctx.globalAlpha = 1;
  }
});

/** Kurze Begründung beim Antippen der Karte. */
function thermalWhy(lat, lon) {
  const g = T.grid, d = T.data;
  if (!g || !d) return null;
  const x = Math.round((lon - g.lo0) / g.dlo), y = Math.round((lat - g.la0) / g.dla);
  if (x < 0 || y < 0 || x >= g.nx || y >= g.ny) return null;
  const k = y * g.nx + x, parts = [];
  if (T.modes.has('sun')) parts.push(sunWhy(d, sunCell(d, g, k, lat, lon)));
  if (T.modes.has('thermal')) parts.push(thermikWhy(d, g, k, lat, lon));
  if (T.modes.has('soar')) parts.push(soarWhy(soarCell(d, g, k, lat, lon)));
  if (T.modes.has('lee')) parts.push(leeWhy(leeCell(d, g, k, lat, lon)));
  if (!parts.length) return null;
  if (parts.length === 1) return parts[0];
  return { title: parts.map(x => x.title).join(' · '), elev: parts[0].elev, why: parts.flatMap(x => x.why.map((w, i) => (i === 0 ? `${x.title.split(' ')[0]}: ${w}` : w))) };
}
function thermikWhy(d, g, k, lat, lon) {
  const c = thermalCell(d, g, k, lat, lon);
  const level = c.v >= 0.6 ? 'stark' : c.v >= 0.35 ? 'mittel' : c.v > 0.2 ? 'schwach' : 'kaum';
  const why = [];
  why.push(c.slope >= 8 ? `${dirLabel(c.aspect)}-Hang, ${c.slope}° steil, ${c.heat} W/m² Sonne auf dem Hang` : `flaches Gelände, ${c.heat} W/m² Sonne`);
  if (c.shf != null) why.push(c.shf < 30 ? `Der Boden gibt kaum Wärme an die Luft ab (${c.shf} W/m², MeteoSchweiz ICON-CH1)` : `Der Boden gibt ${c.shf} W/m² Wärme an die Luft ab (MeteoSchweiz ICON-CH1, mit Wolken, Schnee und Bodenfeuchte)`);
  if (c.top == null) why.push('keine Daten zur Thermikhöhe');
  else if (c.reach <= 100) why.push(`Thermik endet bei ca. ${Math.round(c.top / 100) * 100} m, also unter diesem Gelände`);
  else why.push(`Thermik bis ca. ${Math.round(c.top / 100) * 100} m (${Math.round(c.reach / 100) * 100} m über Gelände), Steigen um ${c.wstar.toFixed(1)} m/s`);
  if (c.form >= 25) why.push('Krete oder Kuppe: hier lösen Thermikblasen ab');
  else if (c.form <= -25) why.push('Mulde oder Tal: Thermik löst eher weiter oben ab');
  if (c.flights != null && c.flights !== 0.5) {
    if (c.flights >= 0.9) why.push('Bekannter Thermikspot: hier fanden Piloten besonders oft Thermik (kk7, 3,8 Mio. Flüge)');
    else if (c.flights >= 0.7) why.push('In Flügen häufig Thermik an dieser Stelle (kk7)');
    else if (c.flights <= 0.15) why.push('In Flügen selten Thermik an dieser Stelle (kk7)');
  }
  if (c.land != null && c.land <= 0.3) why.push('Wasser oder Gletscher: der Boden heizt kaum');
  else if (c.land != null && c.land >= 1.15) why.push('Fels oder Geröll: heizt schnell auf');
  else if (c.land != null && c.land <= 0.85) why.push('Wald: heizt langsamer auf als Wiese oder Fels');
  if (c.snow != null && c.snow >= 50) why.push(`Schnee (${c.snow} %): der Boden heizt kaum (MeteoSchweiz ICON-CH1)`);
  if (c.lee >= 0.25) why.push('Im Lee einer Krete: Thermik zerrissen oder unterdrückt');
  if (c.rain >= 0.1) why.push('Regen dämpft die Thermik');
  else if (c.low >= 40) why.push(`tiefe Wolken (${Math.round(c.low)} %) beschatten den Hang`);
  return { title: 'Thermik ' + level, elev: c.elev, why };
}
function soarWhy(c) {
  const why = [];
  if (c.speed == null) return { title: 'Soaring', elev: c.elev, why: ['keine Winddaten'] };
  const level = c.strong ? 'zu starker Wind' : c.v >= 0.6 ? 'gut' : c.v >= 0.35 ? 'möglich' : c.v > 0.2 ? 'schwach' : 'kaum';
  why.push(`Wind ${Math.round(c.speed)} km/h aus ${dirLabel(c.from)} auf ca. ${Math.round(c.elev / 100) * 100} m`);
  why.push(c.slope >= 8 ? `${dirLabel(c.aspect)}-Hang, ${c.slope}° steil` : 'flaches Gelände: kein Hangaufwind');
  if (c.slope >= 8) {
    if (c.into < 8) why.push(c.into < -5 ? 'Wind kommt von hinten über den Hang: Lee, Turbulenz' : 'Wind streicht seitlich oder zu schwach auf den Hang');
    else why.push(`${Math.round(c.into)} km/h strömen frontal auf den Hang${c.into > 28 ? ': kräftig' : ''}`);
  }
  if (c.form >= 25 && c.into >= 8) why.push('Krete: der Aufwind ist hier am stärksten');
  if (c.strong) why.push('Über 35 km/h: für Gleitschirme zu stark');
  return { title: 'Soaring ' + level, elev: c.elev, why };
}

/** Thermik- und Winddaten einer Stunde (zwischengespeichert); null, solange der Server noch lädt. */
async function thermalData(iso) {
  const key = iso === 'now' ? nowKey() : iso;
  let d = T.cache.get(key);
  if (d) return d;
  const [r] = await Promise.all([fetch(iso === 'now' ? '/api/thermal?now=1' : `/api/thermal?t=${encodeURIComponent(iso)}`), snowGrid()]);   // Schnee vor dem ersten Bild
  if (r.status === 202) return null;
  if (!r.ok) throw new Error(r.status === 404 ? 'keine Daten für diese Zeit' : 'Fehler ' + r.status);
  d = await r.json();
  d.img = {};
  T.cache.set(key, d);
  if (T.cache.size > 40) T.cache.delete(T.cache.keys().next().value);
  return d;
}

/* ---- XC-Routenplaner (lib/route.js): A und B auf der Karte antippen */
const RT = { active: false, a: null, b: null, mode: 'safe', layer: null, res: null, req: 0, fields: new Map() };
const LAND_RESERVE = 300;   // Reserve über dem Landeplatz
// vorsichtige Gleitzahl und Trimmgeschwindigkeit je Schirmklasse (eher tiefer als Herstellerangaben, mit Kurbeln und Sinken)
const GLIDER_PERF = { A: { glide: 6.5, airspeed: 34 }, B: { glide: 7, airspeed: 36 }, C: { glide: 7.5, airspeed: 38 }, D: { glide: 8, airspeed: 40 } };
function gliderPerf() { const k = store.get('pilot')?.glider; return { key: GLIDER_PERF[k] ? k : 'B', ...(GLIDER_PERF[k] || GLIDER_PERF.B) }; }

/** Raster ca. 500 m für die Routensuche aus Gelände- und Wetterdaten. */
function routeField(g, d, glide) {
  const B = 2, nx = Math.floor(g.nx / B), ny = Math.floor(g.ny / B), N = nx * ny;
  const F = { la0: g.la0 + (B - 1) * g.dla / 2, lo0: g.lo0 + (B - 1) * g.dlo / 2, dla: g.dla * B, dlo: g.dlo * B, nx, ny,
    q: new Float32Array(N), top: new Float32Array(N), ground: new Float32Array(N), u: new Float32Array(N), v: new Float32Array(N), wstar: new Float32Array(N), needH: new Float32Array(N) };
  const lands = (S.plan?.landings || []).filter(l => num(l.lat) && num(l.alt));
  for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) {
    const k = y * nx + x, lat = F.la0 + y * F.dla, lon = F.lo0 + x * F.dlo;
    let qs = [], gmax = 0, gsum = 0;
    for (let yy = 0; yy < B; yy++) for (let xx = 0; xx < B; xx++) {
      const gy = y * B + yy, gx = x * B + xx, gk = gy * g.nx + gx;
      gmax = Math.max(gmax, g.elev[gk]); gsum += g.elev[gk];
      qs.push(thermalCell(d, g, gk, g.la0 + gy * g.dla, g.lo0 + gx * g.dlo).v);
    }
    qs.sort((a, b) => b - a);
    F.q[k] = (qs[0] + qs[1]) / 2;                                // die besten Stellen der Zelle zählen
    F.ground[k] = (gmax + gsum / (B * B)) / 2;                  // zwischen höchstem und mittlerem Gelände der Zelle
    F.top[k] = fieldAt(d, d.top, lat, lon) ?? NaN;
    F.wstar[k] = fieldAt(d, d.wstar, lat, lon) ?? 0;
    const w = windAtAlt(d, lat, lon, Math.max(gmax, (F.top[k] || 2500) - 500));   // Wind auf Flughöhe
    F.u[k] = w ? w[0] : 0; F.v[k] = w ? w[1] : 0;
    // Mindesthöhe, um den nächsten Landeplatz mit Reserve zu erreichen
    F.needH[k] = lands.reduce((m, l) => Math.min(m, l.alt + LAND_RESERVE + haversineKm(lat, lon, l.lat, l.lon) * 1000 / glide), Infinity);
  }
  return F;
}
function haversineKm(a, b, c, e) {
  const r = Math.PI / 180, x = Math.sin((c - a) * r / 2) ** 2 + Math.cos(a * r) * Math.cos(c * r) * Math.sin((e - b) * r / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(x));
}
function nearName(p) {
  let best = null, bd = 2.5;
  for (const s of [...(S.plan?.sites || []), ...(S.plan?.landings || [])]) { const dd = haversineKm(p[0], p[1], s.lat, s.lon); if (dd < bd) { bd = dd; best = s.name; } }
  return best;
}
function routeStart() {
  RT.active = true; RT.a = RT.b = RT.res = null; clearRoute();
  $('#mapSheet').hidden = true;
  mapMsg('Route: tippe auf den Startpunkt A');
}
function clearRoute() { if (RT.layer) { M.map.removeLayer(RT.layer); RT.layer = null; } }
function routeClick(ll, alt) {
  if (!RT.a) { RT.a = [ll.lat, ll.lng]; RT.alt = num(alt) ? alt : null; drawRoute(); mapMsg('Route: tippe auf das Ziel B'); return; }
  RT.b = [ll.lat, ll.lng]; RT.active = false; mapMsg(''); computeRoute();
}
async function computeRoute() {
  if (!RT.a || !RT.b) return;
  const req = ++RT.req, iso = windTimeIso();
  mapMsg('Route wird berechnet …');
  try {
    const g = await thermalGrid(), d = await thermalData(iso);
    if (!d) throw new Error('Wetterdaten werden noch geladen, bitte in ein paar Minuten nochmals versuchen');
    const perf = gliderPerf();
    const field = (key, dd) => {
      let F = RT.fields.get(key);
      if (!F) { F = routeField(g, dd, perf.glide); RT.fields.set(key, F); if (RT.fields.size > 12) RT.fields.delete(RT.fields.keys().next().value); }
      return F;
    };
    const F = field(iso + perf.key, d);
    // folgende Stunden (bis 20 Uhr), damit sich das Wetter während des Flugs mitverändert
    const date = S.plan?.dates?.[S.day], later = [];
    for (let h = W.hour + 1; date && h <= Math.min(20, W.hour + 4); h++) {
      const iso2 = new Date(`${date}T${String(h).padStart(2, '0')}:00:00`).toISOString();
      const d2 = await thermalData(iso2).catch(() => null);
      if (!d2) break;
      later.push(field(iso2 + perf.key, d2));
    }
    if (req !== RT.req) return;
    // Starthöhe: Startplatz oder Gelände am Punkt A
    const ga = Math.round((RT.a[0] - g.la0) / g.dla) * g.nx + Math.round((RT.a[1] - g.lo0) / g.dlo);
    const air = await airRaster(F);
    if (req !== RT.req) return;
    const res = window.AFCRoute.planRoute(F, RT.a, RT.b, { mode: RT.mode, startAlt: RT.alt ?? g.elev[ga] ?? null, glide: perf.glide, airspeed: perf.airspeed, later, air });
    res.perf = perf; res.laterHours = later.length; res.airOk = !!air;
    if (req !== RT.req) return;
    RT.res = res; mapMsg(''); drawRoute(); mapSheet('route'); syncWindBar();
    if (res.ok) M.map.fitBounds(L.latLngBounds(res.path), { paddingTopLeft: [40, 40], paddingBottomRight: [40, Math.min(360, $('#mapSheet').offsetHeight + 40)] });
  } catch (err) { if (req === RT.req) { mapMsg('Route: ' + errTxt(err)); setTimeout(() => mapMsg(''), 7000); } }
}
const ISSUE_COL = { weak: '#d97706', low: '#dc2626', head: '#7c3aed', land: '#b45309', air: '#c2185b' };
function drawRoute() {
  clearRoute();
  const grp = L.layerGroup();
  const pin = (p, t) => L.marker(p, { icon: L.divIcon({ className: '', iconSize: [28, 28], iconAnchor: [14, 14], html: `<div class="rt-pin">${t}</div>` }), keyboard: false }).addTo(grp);
  if (RT.res?.ok) {
    L.polyline(RT.res.path, { color: '#ffffff', weight: 8, opacity: 0.8 }).addTo(grp);
    L.polyline(RT.res.path, { color: '#0b6e99', weight: 4 }).addTo(grp);
    RT.res.issues.forEach((it, i) => L.marker(it.at, { icon: L.divIcon({ className: '', iconSize: [22, 22], iconAnchor: [11, 11], html: `<div class="rt-issue" style="--c:${ISSUE_COL[it.kind]}">${i + 1}</div>` }), title: it.text }).addTo(grp));
  }
  if (RT.a) pin(RT.a, 'A');
  if (RT.b) pin(RT.b, 'B');
  RT.layer = grp.addTo(M.map);
}
function routeSheetHtml() {
  const r = RT.res;
  const seg = `<div><div class="seg" role="group" aria-label="Routenart">${Object.entries(window.AFCRoute.ROUTE_MODES).map(([k, m]) => `<button type="button" data-act="rtmode" data-v="${k}" aria-pressed="${RT.mode === k}">${m.label}</button>`).join('')}</div></div>`;
  const from = nearName(RT.a), to = nearName(RT.b);
  const head = `<div class="sheet-top"><div><h3>Route ${esc(from || 'A')} → ${esc(to || 'B')}</h3><p class="fine" style="margin:0">${dayName(S.day)}, ${W.hour} Uhr · Uhrzeit mit dem Regler unten ändern</p></div></div>`;
  if (!r?.ok) return `${head}<p>${esc(r?.reason || 'Keine Route gefunden')}</p>${seg}`;
  const t = r.hours >= 1 ? `${Math.floor(r.hours)} h ${Math.round((r.hours % 1) * 60)} min` : `${Math.round(r.hours * 60)} min`;
  return `${head}
    <div class="kv"><div><b>${r.distKm} km</b><span>Strecke</span></div><div><b>${t}</b><span>Flugzeit (Schätzung)</span></div><div><b>${r.climbs ? r.climbs + '×' : 'Gleitflug'}</b><span>${r.climbs ? 'Thermik nötig' : 'ohne Thermik möglich'}</span></div><div><b>${r.arriveAgl} m</b><span>Ankunft über Grund</span></div></div>
    ${seg}
    ${r.issues.length ? `<h3 class="why-h">Kritische Stellen</h3><ol class="rt-issues">${r.issues.map(i => `<li style="--c:${ISSUE_COL[i.kind]}">${esc(i.text)}</li>`).join('')}</ol>` : '<p>Keine kritischen Stellen gefunden: Thermik, Arbeitshöhe, Wind und Landeplätze passen auf der ganzen Strecke.</p>'}
    <p class="fine">${RT.mode === 'safe' ? 'Sicher: bleibt bei Thermik, genug Abstand zum Gelände und Landeplätzen im Gleitbereich (300 m Reserve).' : 'Schnell: kürzeste Flugzeit, nimmt schwächere Abschnitte in Kauf.'} Gerechnet mit ${esc(window.AFCPilot?.GLIDERS?.[r.perf.key] || 'EN-B')} (Gleitzahl ${r.perf.glide}, ${r.perf.airspeed} km/h)${store.get('pilot')?.glider ? '' : ', Schirm im Profil ändern'}. ${r.laterHours ? `Wetter ab Start bis ${W.hour + r.laterHours} Uhr berücksichtigt.` : 'Schätzung für eine Uhrzeit.'} ${r.airOk ? 'Lufträume (SHV) sind berücksichtigt: Aktivzeiten und NOTAM im DABS selbst prüfen.' : '<b>Lufträume konnten nicht geladen werden</b>, vor dem Flug selbst prüfen.'}</p>`;
}

const thermalBounds = g => [[g.la0 - g.dla / 2, g.lo0 - g.dlo / 2], [g.la0 + (g.ny - 0.5) * g.dla, g.lo0 + (g.nx - 0.5) * g.dlo]];
/** Ebenen anlegen oder entfernen, passend zu den gewählten Karten (Sonne zuunterst, Lee zuoberst). */
function thermalLayers(g) {
  for (const m of Object.keys(T.layers)) if (!T.modes.has(m)) { M.map.removeLayer(T.layers[m]); delete T.layers[m]; }
  // mehrere Ebenen zusammen etwas durchsichtiger
  const n = T.modes.size - (T.modes.has('sun') ? 1 : 0), op = n > 1 ? 0.62 : 0.75;
  for (const [i, mode] of T_MODES.entries()) {
    if (!T.modes.has(mode) || !g) continue;
    const pane = 'aw-' + mode, o = mode === 'sun' ? 0.9 : op;
    if (!M.map.getPane(pane)) M.map.createPane(pane).style.zIndex = 416 + i;
    if (T.layers[mode]) T.layers[mode].setOpacity(o);
    else T.layers[mode] = new CanvasOverlay('', thermalBounds(g), { pane, opacity: o, className: 'thermal-img', interactive: false, w: g.nx, h: g.ny }).addTo(M.map);
  }
}
/* Karte: unter jedem Startplatz die Thermik-Obergrenze aus der Säule (nur mit Ebene «Thermik»). */
const ICHM = { k: '', d: null };
async function ichMap(iso) {
  if (!T.modes.has('thermal')) return;
  const d = await ichHour(iso), k = iso + '|' + (d?.run || '');
  if (!T.modes.has('thermal') || k === ICHM.k) return;
  ICHM.k = k; ICHM.d = d;
  if (S.plan && M.map) drawSites();
}
async function updateThermal() {
  syncWindBar();
  if (!M.map || !CanvasOverlay) return;
  if (!T.modes.has('thermal') && ICHM.d) { ICHM.d = null; ICHM.k = ''; if (S.plan) drawSites(); }
  if (!T.modes.size) { thermalLayers(null); T.data = null; sunArc(null); return; }
  if (FILM.playing) {
    try { thermalLayers(await thermalGrid()); if (await filmPrepare()) filmDraw(); }
    catch (err) { mapMsg('Thermikkarte: ' + errTxt(err)); setTimeout(() => mapMsg(''), 6000); }
    return;
  }
  const iso = mapIso(), req = ++T.req;
  ichMap(iso);
  try {
    const g = await thermalGrid();
    const d = await thermalData(iso);
    if (!d) { mapMsg('Thermikkarte wird noch geladen, bitte in ein paar Minuten nochmals versuchen.'); setTimeout(() => mapMsg(''), 6000); return; }
    if (req !== T.req || FILM.playing) return;
    T.data = d;
    thermalLayers(g);
    for (const mode of T_MODES) {
      if (!T.modes.has(mode)) continue;
      d.img[mode] ??= thermalImage(d, g, mode);
      if (req !== T.req || FILM.playing) return;
      T.layers[mode]?.blend(d.img[mode]);
    }
    sunArc(d.sunPos);
  } catch (err) { if (req === T.req) { mapMsg('Thermikkarte: ' + errTxt(err)); setTimeout(() => mapMsg(''), 6000); } }
}

/* ---- Tagesfilm: der ganze Tag läuft auf der Karte ab. Wind, Sonne und Schatten, Thermik, Soaring und Lee
   werden zwischen den Prognosestunden stufenlos überblendet. Alle Stunden kommen in einem Abruf (/api/film). */
const FILM = { playing: false, busy: false, starting: false, tok: 0, loadedAt: 0, t: 12, date: null, frames: null, raf: 0, last: 0, req: 0, H0: 6, H1: 20, perHour: 1300 };
const filmIso = (date, h) => new Date(`${date}T${String(h).padStart(2, '0')}:00:00`).toISOString();
const filmClock = t => { const m = Math.round(t * 6) * 10, h = Math.floor(m / 60); return `${h}:${String(m - h * 60).padStart(2, '0')}`; };
const lerpArr = (a, b, f) => (!b || f <= 0 ? a : a.map((x, i) => (x == null || b[i] == null ? x : x + (b[i] - x) * f)));
const lerpDeg = (a, b, f) => a + ((((b - a) % 360) + 540) % 360 - 180) * f;

/** Alle Stunden des gewählten Tages laden (einmal je Tag und Datenstand). */
/** Zeitregler der Karte zwischen zwei Stunden: nur wenn der Tag als Film geladen ist (und nicht «Wind jetzt»). */
function mapBetween() { return W.ft != null && !FILM.playing && !nowMode() && !!FILM.frames && FILM.date === S.plan?.dates?.[S.day] && (W.level !== 'off' || T.modes.size > 0); }
/** Den Tag im Hintergrund laden, damit der Zeitregler stufenlos gleitet. */
function filmPreload() { if (FILM.pre || (FILM.frames && FILM.date === S.plan?.dates?.[S.day])) return; FILM.pre = filmLoad().catch(() => {}).finally(() => { FILM.pre = null; }); }
async function filmLoad() {
  const date = S.plan?.dates?.[S.day];
  if (!date) throw new Error('noch keine Wetterdaten');
  if (FILM.frames && FILM.date === date && Date.now() - FILM.loadedAt < 30 * 60000) return FILM.frames;   // nach 30 Minuten frisch holen (neue Prognose)
  const r = await fetch(`/api/film?t=${encodeURIComponent(filmIso(date, FILM.H0))}&n=${FILM.H1 - FILM.H0 + 1}`);
  if (r.status === 202) throw new Error('die Daten werden noch geladen, bitte in einer Minute nochmals versuchen');
  if (!r.ok) throw new Error(r.status === 404 ? 'für diesen Tag gibt es keine Stundenwerte' : 'Fehler ' + r.status);
  const j = await r.json();
  const frames = new Array(FILM.H1 - FILM.H0 + 1).fill(null);
  for (const h of j.hours) {
    const i = Math.round((Date.parse(h.t) - Date.parse(filmIso(date, FILM.H0))) / 3600000);
    if (i < 0 || i >= frames.length) continue;
    const iso = filmIso(date, FILM.H0 + i);
    // gleiche Daten wie die Einzelstunde: was schon gerechnet ist, wird wiederverwendet
    const d = T.cache.get(iso) || { ...h, grid: j.grid, fetchedAt: j.fetchedAt, img: {} };
    d.film ??= {};
    if (!T.cache.has(iso)) T.cache.set(iso, d);
    frames[i] = d;
  }
  if (frames.filter(Boolean).length < 2) throw new Error('für diesen Tag gibt es zu wenig Stundenwerte');
  // Lücken am Rand (z.B. letzter Prognosetag) mit der nächsten vorhandenen Stunde füllen
  for (let i = 1; i < frames.length; i++) frames[i] ??= frames[i - 1];
  for (let i = frames.length - 2; i >= 0; i--) frames[i] ??= frames[i + 1];
  Object.assign(FILM, { frames, date, loadedAt: Date.now() });
  return frames;
}
/** Bilder aller Stunden für die gewählten Ebenen rechnen, mit Fortschritt; false = abgebrochen. */
async function filmPrepare() {
  const req = ++FILM.req, modes = T_MODES.filter(m => T.modes.has(m));
  const done = () => { if (req !== FILM.req) return false; if (FILM.busy) { FILM.busy = false; syncWindBar(); } if (/^Tagesfilm wird/.test($('#mapMsg').textContent)) mapMsg(''); return true; };
  if (!modes.length || !FILM.frames) return done();
  let g;
  try { g = await thermalGrid(); await snowGrid(); } catch (err) { done(); throw err; }
  if (req !== FILM.req) return false;
  const todo = [];
  for (const d of new Set(FILM.frames)) for (const m of modes) if (!d.film[m]) todo.push([d, m]);
  if (!todo.length) return done();
  FILM.busy = true; syncWindBar();
  let last = performance.now();
  for (const [n, [d, m]] of todo.entries()) {
    d.film[m] ??= d.img[m] || thermalImage(d, g, m, 2);
    if (performance.now() - last > 40) {
      mapMsg(`Tagesfilm wird vorbereitet … ${Math.round((n + 1) / todo.length * 100)} %`);
      await new Promise(r => setTimeout(r, 0)); last = performance.now();
      if (req !== FILM.req) return false;
    }
  }
  return done();
}
/** Den Film am Zeitpunkt FILM.t zeichnen. */
function filmDraw() {
  const fr = FILM.frames; if (!fr || !M.map) return;
  const x = Math.min(FILM.H1, Math.max(FILM.H0, FILM.t)) - FILM.H0, i = Math.min(fr.length - 1, Math.floor(x)), f = x - i, a = fr[i], b = fr[Math.min(fr.length - 1, i + 1)];
  for (const m of T_MODES) if (T.layers[m] && a.film[m]) T.layers[m].blend(a.film[m], b.film[m] && b !== a ? b.film[m] : null, f);
  if (W.layer && W.level !== 'off' && a.wind?.[W.level]) {
    const wa = a.wind[W.level], wb = b.wind?.[W.level] || wa;
    W.layer.setField({ grid: a.grid, u: lerpArr(wa.u, wb.u, f), v: lerpArr(wa.v, wb.v, f) });
  }
  T.data = f < 0.5 ? a : b;                                       // Antippen der Karte erklärt die nächstgelegene Stunde
  const pos = { elev: a.sunPos.elev + (b.sunPos.elev - a.sunPos.elev) * f, az: lerpDeg(a.sunPos.az, b.sunPos.az, f) };
  sunArc(pos);
  const sl = $('#windHour'), clock = filmClock(FILM.t), lbl = $('#windHourT');
  if (sl.step !== 'any') sl.step = 'any';
  sl.value = FILM.t;
  if (lbl.textContent !== clock) lbl.textContent = clock;
}
function filmTick(ts) {
  if (!FILM.playing) return;
  FILM.raf = requestAnimationFrame(filmTick);
  // Tag gewechselt oder Karte verlassen: Film beenden statt Falsches zu zeigen
  if (S.plan?.dates?.[S.day] !== FILM.date || !$('#map')?.offsetParent) return filmStop();
  if (document.hidden || FILM.busy) { FILM.last = ts; return; }
  const dt = Math.min(100, ts - (FILM.last || ts)); FILM.last = ts;
  if (FILM.hold > 0) { FILM.hold -= dt; return; }
  FILM.t += dt / FILM.perHour;
  if (FILM.t >= FILM.H1) { FILM.t = FILM.H1; filmDraw(); FILM.t = FILM.H0; FILM.hold = 1400; return; }   // am Abend kurz stehen bleiben, dann von vorn
  // die Bilder ändern sich langsam: 20 Schritte pro Sekunde reichen und schonen Akku und schwächere Handys
  if (ts - (FILM.drawn || 0) < 48) return;
  FILM.drawn = ts;
  filmDraw();
}
async function filmStart() {
  if (FILM.playing || FILM.starting) return;
  const tok = ++FILM.tok;
  FILM.starting = true;
  try {
    // ohne gewählte Karte zeigt der Film das, was den Tag am besten erklärt
    if (W.level === 'off' && !T.modes.size) { W.level = '10m'; T.modes.add('sun'); T.modes.add('thermal'); store.set('wind', W.level); store.set('thermal', [...T.modes]); }
    FILM.busy = true; syncWindBar();
    await filmLoad();
    const g = await thermalGrid();
    if (tok !== FILM.tok) return;                                 // inzwischen angehalten
    Object.assign(FILM, { playing: true, t: W.hour >= FILM.H1 - 1 ? FILM.H0 : W.hour, last: 0, hold: 0, drawn: 0 });
    // die Schleife läuft ab jetzt; solange Bilder gerechnet werden (busy), wartet sie
    cancelAnimationFrame(FILM.raf); FILM.raf = requestAnimationFrame(filmTick);
    await updateWind();
    thermalLayers(g);
    if (await filmPrepare()) filmDraw();
  } catch (err) {
    if (tok !== FILM.tok) return;
    cancelAnimationFrame(FILM.raf); FILM.raf = 0;
    FILM.playing = false; FILM.busy = false; FILM.req++;
    mapMsg('Tagesfilm: ' + errTxt(err)); setTimeout(() => { if (/^Tagesfilm: /.test($('#mapMsg').textContent)) mapMsg(''); }, 6000);
    syncWindBar(); updateWind(); updateThermal();
  } finally { FILM.starting = false; }
}
/** Film anhalten: die Karte bleibt auf der nächsten vollen Stunde stehen und verhält sich wieder wie gewohnt. */
function filmStop() {
  if (!FILM.playing && !FILM.busy && !FILM.starting) return;
  cancelAnimationFrame(FILM.raf); FILM.raf = 0; FILM.req++; FILM.tok++;
  const was = FILM.playing;
  FILM.playing = false; FILM.busy = false;
  if (was) W.hour = Math.min(FILM.H1, Math.max(FILM.H0, Math.round(FILM.t)));
  if (/^Tagesfilm wird/.test($('#mapMsg').textContent)) mapMsg('');
  syncWindBar(); updateWind(); updateThermal();
}
/** Kleiner Sonnenbogen neben der Uhrzeit: wo die Sonne gerade steht (Ost links, West rechts). */
function sunArc(pos) {
  const el = $('#sunArc'); if (!el) return;
  el.toggleAttribute('hidden', !pos);
  if (!pos) return;
  const x = 4 + 36 * Math.min(1, Math.max(0, (pos.az - 60) / 240)), up = pos.elev > 0;
  const y = up ? 19 - 15 * Math.min(1, pos.elev / 66) : 19 + Math.min(3, -pos.elev / 4);
  const dot = el.querySelector('circle');
  dot.setAttribute('cx', x.toFixed(1)); dot.setAttribute('cy', y.toFixed(1));
  el.classList.toggle('down', !up);
  el.setAttribute('aria-label', up ? `Sonne ${Math.round(pos.elev)}° hoch im ${dirLabel(pos.az)}` : 'Sonne unter dem Horizont');
}

function mapSheet(kind, id) {
  const el = $('#mapSheet');
  let h = '';
  if (kind === 'obst') {
    h = obstSheetHtml(id);
  } else if (kind === 'site') {
    const s = siteById(id), b = s.days[S.day]?.best;
    h = `<div class="sheet-top"><div><h3>${esc(nmFull(s))}</h3><p class="fine" style="margin:0">${s.alt} m · ${esc(aspectText(s))} · ${b ? winText(b) : 'kein Fenster'}</p></div>${pill(s.blocked ? null : b?.score)}</div><div class="sheet-act"><button class="btn" type="button" data-act="site" data-id="${esc(id)}">Details</button>${starBtn(id)}<button class="btn sec" type="button" data-act="closesheet">Schliessen</button></div>`;
  } else if (kind === 'group') {
    const ss = id.map(siteById).filter(Boolean);
    const pts = ss.map(x => [x.lat, x.lon]);
    M.groupBounds = pts;
    h = `<div class="sheet-top"><div><h3>${ss.length} Startplätze hier</h3><p class="fine" style="margin:0">Bester zuerst. Antippen für Details.</p></div></div>
      <div class="sheet-list">${ss.map(x => { const b = x.days[S.day]?.best; return `<button type="button" class="sheet-row" data-act="site" data-id="${esc(x.id)}"><span><b>${esc(x.name)}</b><small>${x.alt} m · ${esc(aspectText(x))} · ${b ? winText(b) : 'kein Fenster'}</small></span><span class="mini-pill s-${x.blocked ? 'none' : cls(b?.score)}">${x.blocked ? '✕' : b ? b.score : '–'}</span></button>`; }).join('')}</div>
      <div class="sheet-act"><button class="btn sec" type="button" data-act="groupzoom">Hineinzoomen</button><button class="btn sec" type="button" data-act="closesheet">Schliessen</button></div>`;
  } else if (kind === 'landing') {
    const l = S.plan.landings.find(x => x.id === id);
    h = `<div class="sheet-top"><div><h3>Landeplatz ${esc(l.name)}</h3><p class="fine" style="margin:0">${l.alt ?? '–'} m${l.status ? ' · ' + esc(l.status) : ''}</p></div></div><div class="sheet-act"><button class="btn sec" type="button" data-act="closesheet">Schliessen</button></div>`;
  } else if (kind === 'route') {
    h = routeSheetHtml() + `<div class="sheet-act"><button class="btn sec" type="button" data-act="route">Neue Route</button><button class="btn sec" type="button" data-act="routeoff">Schliessen</button></div>`;
  } else if (kind === 'air') {
    h = `<div class="sheet-top"><div><h3>Luftraum</h3><p class="fine" style="margin:0">Quelle SHV/FSVL${AIR.at ? ', geladen ' + new Date(AIR.at).toLocaleDateString('de-CH') : ''}</p></div></div>${airHere(id.lat, id.lng)}<p class="fine">Aktivzeiten (z.B. Militär) und NOTAM vor dem Flug im DABS prüfen.</p><div class="sheet-act"><button class="btn sec" type="button" data-act="closesheet">Schliessen</button></div>`;
  } else if (kind === 'thermal') {
    const t = thermalWhy(id.lat, id.lng);
    if (!t) { el.hidden = true; return; }
    h = `<div class="sheet-top"><div><h3>${esc(t.title)}</h3><p class="fine" style="margin:0">${t.elev} m · ${T.data?.t ? new Date(T.data.t).getHours() : W.hour} Uhr · Schätzung</p></div></div><ul class="why-list">${t.why.map(x => `<li>${esc(x)}</li>`).join('')}</ul>${airHere(id.lat, id.lng)}<div class="sheet-act"><button class="btn sec" type="button" data-act="closesheet">Schliessen</button></div>`;
  } else {
    const st = S.plan.stations.find(x => x.code === id);
    h = `<div class="sheet-top"><div><h3>${esc(st.name)}</h3><p class="fine" style="margin:0">${st.alt ?? '–'} m · ${ageTxt(ageMin(st.time, st.age))} · ${st.src ? SLF_LINK : 'MeteoSchweiz'}</p>${st.src ? '<p class="fine" style="margin:2px 0 0">30-Minuten-Mittel, zählt nicht zum Score.</p>' : ''}</div></div><div class="kv st-kv"><div><b>${wChip(st.wind, 'mk-wm')} ${arrow(st.dir)}</b><span>Wind km/h aus ${dirLabel(st.dir)}</span></div><div><b>${num(st.gust) ? wChip(st.gust, 'mk-wg') : '–'}</b><span>Böen km/h</span></div><div><b>${num(st.temp) ? st.temp.toFixed(1) + '°' : '–'}</b><span>Temperatur</span></div></div>${(m => m ? `<p class="fine" style="margin:8px 0 0">Prognose für jetzt: ${m.fcWind} km/h aus ${dirLabel(m.fcDir)}. Gemessen: ${m.wind} km/h aus ${dirLabel(m.dir)}${Math.abs(m.wind - m.fcWind) >= 10 ? `, also ${m.wind > m.fcWind ? 'deutlich mehr' : 'deutlich weniger'} als vorhergesagt` : ''}.</p>` : '')(stationNow(st))}<div class="st-hist" data-code="${esc(st.code)}"><p class="fine" style="margin:0">Verlauf wird geladen …</p></div><div class="sheet-act"><button class="btn sec" type="button" data-act="closesheet">Schliessen</button></div>`;
  }
  el.innerHTML = h; el.hidden = false;
  if (kind === 'station') stationHist(id);
}
/** Letzte 3 Stunden einer Station: Fläche = Mittelwind, Linie = Böen, Pfeile = Richtung, Farben wie auf der Karte. */
async function stationHist(code) {
  const box = () => $(`#mapSheet .st-hist[data-code="${code}"]`);
  let j = null;
  try { const r = await fetch('/api/station?code=' + encodeURIComponent(code), { cache: 'no-cache' }); if (r.ok) j = await r.json(); } catch { /* offline */ }
  const el = box();
  if (!el) return;
  const hs = (j?.hist || []).filter(x => num(x.w));
  if (hs.length < 3) { el.innerHTML = ''; return; }
  el.innerHTML = stationHistSvg(hs);
}
function stationHistSvg(hs) {
  const W0 = 320, H0 = 96, padL = 4, padR = 26, top = 14, bot = 18, t0 = Date.parse(hs[0].t), t1 = Date.parse(hs.at(-1).t);
  const max = Math.max(20, ...hs.map(x => x.g ?? x.w)) * 1.1, span = Math.max(1, t1 - t0);
  const X = t => padL + (Date.parse(t) - t0) / span * (W0 - padL - padR), Y = v => top + (1 - v / max) * (H0 - top - bot);
  const id = 'sh' + Math.random().toString(36).slice(2, 7);
  const stops = WIND_COLORS.flatMap(([lim, c], i) => { const lo = i ? WIND_COLORS[i - 1][0] : 0; if (lo >= max) return []; const hi = Math.min(max, lim); return [[1 - hi / max, c], [1 - lo / max, c]]; })
    .sort((a, b) => a[0] - b[0]).map(([o, c]) => `<stop offset="${o.toFixed(3)}" stop-color="${c}"/>`).join('');
  const area = `M${X(hs[0].t).toFixed(1)},${Y(0)} ` + hs.map(x => `L${X(x.t).toFixed(1)},${Y(x.w).toFixed(1)}`).join(' ') + ` L${X(hs.at(-1).t).toFixed(1)},${Y(0)} Z`;
  const gl = hs.filter(x => num(x.g)), gust = gl.length > 1 ? `<path d="${gl.map((x, i) => `${i ? 'L' : 'M'}${X(x.t).toFixed(1)},${Y(x.g).toFixed(1)}`).join(' ')}" fill="none" stroke="url(#${id})" stroke-width="2" stroke-dasharray="3 2.5" stroke-linecap="round"/>` : '';
  const every = Math.max(1, Math.round(hs.length / 6)), arrows = hs.filter((x, i) => num(x.d) && x.w >= 2 && (i % every === 0 || i === hs.length - 1)).map(x => `<g transform="translate(${X(x.t).toFixed(1)},7) rotate(${Math.round(x.d)})"><path d="M0,-5 L0,5 M-3.2,1.8 L0,5 L3.2,1.8" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></g>`).join('');
  const hrs = []; for (let t = Math.ceil(t0 / 3600000) * 3600000; t <= t1; t += 3600000) hrs.push(t);
  const ax = hrs.map(t => { const x = X(new Date(t).toISOString()); return `<line x1="${x.toFixed(1)}" x2="${x.toFixed(1)}" y1="${top}" y2="${H0 - bot}" class="sh-grid"/><text x="${x.toFixed(1)}" y="${H0 - 4}" text-anchor="middle">${new Date(t).toLocaleTimeString('de-CH', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Zurich' })}</text>`; }).join('');
  const last = hs.at(-1), lab = v => `<text x="${W0 - padR + 4}" y="${(Y(v) + 4).toFixed(1)}" class="sh-v">${Math.round(v)}</text>`;
  const avg = a => a.reduce((x, y) => x + y, 0) / a.length;
  const trend = (() => { const a = hs.slice(0, Math.min(3, hs.length)), b = hs.slice(-3), d = avg(b.map(x => x.w)) - avg(a.map(x => x.w)); return Math.abs(d) < 4 ? 'gleichbleibend' : d > 0 ? `zunehmend (+${Math.round(d)} km/h)` : `abnehmend (${Math.round(d)} km/h)`; })();
  return `<p class="st-hist-h"><b>Letzte ${Math.round(span / 3600000)} Stunden</b> <span>Wind ${trend}</span></p><svg class="st-hist-svg" viewBox="0 0 ${W0} ${H0}" role="img" aria-label="Wind und Böen der letzten Stunden, ${trend}"><defs><linearGradient id="${id}" x1="0" y1="${top}" x2="0" y2="${H0 - bot}" gradientUnits="userSpaceOnUse">${stops}</linearGradient></defs>${ax}<path d="${area}" fill="url(#${id})" opacity=".42"/><path d="${hs.map((x, i) => `${i ? 'L' : 'M'}${X(x.t).toFixed(1)},${Y(x.w).toFixed(1)}`).join(' ')}" fill="none" stroke="url(#${id})" stroke-width="2.4" stroke-linejoin="round"/>${gust}${arrows}${lab(last.w)}${num(last.g) && last.g - last.w >= 3 ? lab(last.g) : ''}</svg><p class="fine sh-key"><span><span class="sh-k a"></span> Mittelwind</span><span><span class="sh-k g"></span> Böen</span><span>Pfeil: wohin der Wind weht</span></p>`;
}
function locate() {
  if (!navigator.geolocation) return toast('Standort wird von diesem Gerät nicht unterstützt');
  navigator.geolocation.getCurrentPosition(pos => {
    if (!initMap()) return;
    const ll = [pos.coords.latitude, pos.coords.longitude];
    if (M.me) M.group.removeLayer(M.me);
    M.me = L.marker(ll, { icon: L.divIcon({ className: '', iconSize: [16, 16], iconAnchor: [8, 8], html: '<div class="mk-me"></div>' }), title: 'Mein Standort' }).addTo(M.map);
    M.map.setView(ll, 12);
  }, err => toast(err.code === 1 ? 'Standortfreigabe verweigert' : 'Standort nicht verfügbar'), { enableHighAccuracy: true, timeout: 10000 });
}

/* ---------------------------------------------------------------- Nutzung messen */
// Nur Zähler (welcher Reiter wie lange, welche Funktion wie oft), nur an den eigenen AFC-Server,
// keine Inhalte, keine Klickspur, keine Fremdanbieter. Lars sieht sie unter Testphase › Nutzung.
const FEATS = {
  site: 'Startplatz geöffnet', compare: 'Vergleichen', week: 'Wochenblick', film: 'Tagesfilm', windnow: 'Wind jetzt', site3d: '3D-Startplatz', region3d: '3D-Region',
  replay: '3D-Flug-Replay', v3dpov: 'Pilotensicht', duelplay: 'Vergleich animiert', brief: 'Briefing-Clip', briefall: 'Briefing Favoriten', dayclip: 'Tagesclip', recap: 'Saison-Rückblick',
  layers: 'Kartenebenen', wind: 'Wind-Ebene', thermal: 'Thermik-Ebene', obsttoggle: 'Kabel-Ebene', airtoggle: 'Luftraum', route: 'Route', locate: 'Mein Standort',
  showmap: 'Auf Karte zeigen', day: 'Anderer Tag', hour: 'Stunde gewählt', sort: 'Sortieren', fav: 'Favorit', watch: 'Flugtag-Wächter', cambig: 'Webcam gross',
  landpick: 'Landeplatz gewählt', check: 'Checkliste', lbflight: 'Flug eintragen', fb: 'Flug bewertet', nofly: 'Nicht gestartet', report: 'Flugbericht',
  lbcsv: 'Flugbuch-Export', lbprint: 'Flugbuch drucken', lbgear: 'Ausrüstung', feedback: 'Rückmeldung', myafc: 'MyAFC', grplike: 'Gruppe: Like', grpshare: 'Gruppe: Beitrag',
  refshare: 'Freund eingeladen', wgnew: 'iPhone-Widget', pushon: 'Push eingeschaltet', sun: 'Sonnenmodus', photo: 'Profilbild',
  goopen: 'AFC Go Flugkarte', godemo: 'AFC Go Demo', goupload: 'AFC Go hochladen', igcdl: 'IGC-Datei geladen'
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
  useAdd('speed', `${view}:${ms < 1000 ? 'u1' : ms < 3000 ? 'u3' : 'o3'}`, 1);
}
const SPEED_NAMES = { flugfilm: 'Flugfilm', '3d-flight': '3D-Flug', '3d-site': '3D-Startplatz', '3d-region': '3D-Region und Tagesfilm', '3d-brief': 'Briefing-Clip' };
/** 3D-Ansicht: Zeit vom Öffnen bis die Ladeanzeige verschwindet (echte Welt geladen). */
function speedWatch3d(d) {
  const t0 = performance.now(), el = d.querySelector('#v3dLoad');
  if (!el) return;
  const done = () => { mo.disconnect(); if (d.contains(el)) useSpeed('3d-' + (V3.mode || (V3.reg ? 'region' : 'site')), performance.now() - t0); };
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
  if (t === 'profile') loadStatus();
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
    case 'admtab': ADM.tab = b.dataset.v; if (ADM.tab === 'use' && !ADM.use) admUseLoad(); if (ADM.tab === 'wl' && !ADM.wl) admWlLoad(); dlg('#siteDlg', adminHtml()); $('#siteDlg .adm-tabs [aria-pressed="true"]')?.scrollIntoView({ block: 'nearest', inline: 'center' }); break;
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
    case 'sources': setTab('profile'); setTimeout(() => $$('#v-profile .panel h3').find(h => h.textContent === 'Datenquellen')?.scrollIntoView({ behavior: 'smooth' }), 80); break;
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
    case 'layoutset': store.set('layout', b.dataset.v); haptic('ok'); render(); break;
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
    case 'igcdl': {
      try {
        const r = await lbFetch('/api/logbook/igc/' + encodeURIComponent(id));
        if (!r.ok) throw new Error('Zu diesem Flug gibt es keine IGC-Datei');
        await saveFile(`AFC-${LB.data?.flights.find(x => x.id === id)?.date || 'Flug'}-${id}.igc`, await r.blob());
      } catch (err) { toast(errTxt(err)); }
      break;
    }
    case 'report': closeDlg($('#siteDlg')); reportForm(id); break;
    case 'showmap': closeDlg($('#siteDlg')); setTab('map'); setTimeout(() => { const s = siteById(id); if (M.map && s) { M.map.setView([s.lat, s.lon], 14); mapSheet('site', id); } }, 200); break;
    case 'obsttoggle': { const on = !obstOn(); store.set('ov', { ...store.get('ov', {}), obst: on }); syncLayerPanel(); updateObst(); if (on) { mapMsg('Kabel: rot gestrichelt, Seilbahnen violett, Masten und Krane als roter Punkt. Antippen für die Höhe.'); setTimeout(() => mapMsg(''), 6000); } else $('#mapSheet').hidden = true; break; }
    case 'obstmap': store.set('ov', { ...store.get('ov', {}), obst: true }); syncLayerPanel(); closeDlg($('#siteDlg')); setTab('map'); setTimeout(() => { const s = siteById(id); if (M.map && s) { M.map.setView([s.lat, s.lon], 14); updateObst(); } }, 200); break;
    case 'layers': { const p = $('#layerPanel'); p.hidden = !p.hidden; b.setAttribute('aria-expanded', String(!p.hidden)); break; }
    case 'locate': locate(); break;
    case 'wind': W.level = b.dataset.lvl; store.set('wind', W.level); updateWind(); if (W.level !== 'off') setTimeout(filmPreload, 1500); break;
    case 'windnow': W.now = !nowMode(); store.set('windNow', W.now); if (W.now && FILM.playing) filmStop(); if (W.now && W.level === 'off') { W.level = '10m'; store.set('wind', W.level); } if (!W.now) { W.meas = null; W.measAt = null; drawStationsNow(); } updateWind(); updateThermal(); break;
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
    case 'skyset3d': store.set('skyLive', b.dataset.v === 'on'); if (b.dataset.v !== 'on') skyEnd(); renderProfile(); break;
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
    case 'routeoff': RT.active = false; RT.a = RT.b = RT.res = null; RT.req++; clearRoute(); mapMsg(''); $('#mapSheet').hidden = true; break;
    case 'rtmode': RT.mode = b.dataset.v; computeRoute(); break;
    case 'thermal': { const m = b.dataset.mode; T.modes.has(m) ? T.modes.delete(m) : T.modes.add(m); if (m === 'thermal') { if (T.modes.has('thermal')) T.modes.add('sun'); else T.modes.delete('sun'); }   // Sonne und Schatten gehören zur Thermik und folgen der Tageszeit (Lars 2026-11-26)
      store.set('thermal', [...T.modes]); updateThermal(); break; }
    case 'logdel': { const log = store.get('log', []); log.splice(Number(b.dataset.i), 1); store.set('log', log); renderProfile(); break; }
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
        store.del('log'); toast('Daten gelöscht'); renderProfile();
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
  ME.goOk = j.goOk || null; ME.go = !!j.go;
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
const prefsLocal = () => ({ fav: [...S.fav], level: S.level, levelManual: !!store.get('levelManual'), pilot: store.get('pilot', null) });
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
}
/** Beim Start: angemeldet? Einladung im Link? Ohne Verbindung mit dem gespeicherten Stand weiter. */
async function authInit() {
  const q = new URLSearchParams(location.search), code = q.get('invite') || q.get('reset'), klasse = q.get('klasse');
  const ctl = new AbortController(), to = setTimeout(() => ctl.abort(), 5000);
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
    const j = await rawFetch('/api/me', { cache: 'no-store' }).then(x => x.json());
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
        <p class="fine lb-wide" style="margin:0">Nur für dich und Lars sichtbar, falls nach einem Flug etwas ist.</p>
        ${f('emergName', 'Kontaktperson', p.emergName, 'text', 'maxlength="60" autocomplete="off"')}
        ${f('emergPhone', 'Telefon der Kontaktperson', p.emergPhone, 'tel', 'maxlength="30" autocomplete="off"')}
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
  for (const k of ['license', 'since', 'birthYear', 'club', 'wing', 'wingSize', 'wingArea', 'wingMin', 'wingMax', 'weight', 'harness', 'reserve', 'maxWind', 'maxGust', 'emergName', 'emergPhone', 'phone', 'bio']) o[k] = (fd.get(k) ?? '').toString().trim() || null;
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
const TAB_NAMES = { decide: 'Entscheid', map: 'Karte', learn: 'Lernen', lage: 'Lage', day: 'Flugtag', get go() { return goOn() ? 'AFC Go' : 'Flugtag'; }, book: 'Flugbuch', profile: 'Profil' };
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
/* ------------------------------------------------------------------ 3D-Ansicht (view3d.js): Startplatz im Gelände und Flug-Replay */
const V3 = { scene: null, mode: null, tok: 0, site: null, land: null, hour: 12, t: 12, layer: null, wind: true, cables: true, clouds: store.get('v3dClouds', true), tour: true, reg: null, volte: null, playing: false, base: store.get('v3dBase', true), fl: null, obst: null, d: null, hr: null, home: null, shT: 0 };
const noMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
/* Motion-Grafik (motion.js): Glow-Look in 3D und Ruhig-Modus (weniger Teilchen, kein Schein, langsamer, kein Intro-Flug). */
const MO = { calm: !!store.get('ruhig', false), glow: store.get('v3dGlow3', true) !== false, dark: !!store.get('v3dDunkel', false) };   // dark: Nacht-Look (stark abgedunkelt); sonst hell, nur leicht gedämpft (Lars 2026-11-26: «wirkt wie Nacht»)
const duskK = () => MO.dark ? 1 : 0.5;   // Glow wie im ersten Video, aber mit erkennbarer Karte (Farben gedämpft statt einfarbig)
const calmOn = () => MO.calm || noMotion();
function motionSync() {
  document.documentElement.classList.toggle('ruhig', MO.calm);
  const sc = V3.scene; if (!sc) return;
  sc.glow = MO.glow ? 1 : 0; sc.dusk = duskK(); sc.calm = calmOn();
  for (const sim of [V3.wsim, V3.tsim]) if (sim) { sim.glow = MO.glow; sim.calm = calmOn(); }
  sc.invalidate();
}
const V3_LAYERS = {
  thermal: ['Thermik', 'Thermik: Schätzung aus Sonne auf dem Hang, Thermikhöhe und Geländeform. Schläuche: die stärksten Stellen, vom Wind geneigt, bis zur Obergrenze oder (weisser Ring) zur Wolkenbasis.'],
  soar: ['Soaring', 'Soaring: wo der Wind frontal auf einen steilen Hang trifft.'],
  lee: ['Lee', 'Lee: absinkende Luft und Rotoren hinter höheren Kreten, gegen den Wind gesehen.'],
  sat: ['Satellit', 'Satellit: echte Wolken vom letzten Bild bei Tag (EUMETSAT, alle 10 Minuten, 500 m), Schnee ausgeblendet. Die Wolken schweben auf ihrer Höhe (MeteoSchweiz, Analyse KENDA-CH1 oder ICON-CH1) und werfen Schatten mit dem Sonnenstand der Aufnahme. Mit ▶ ziehen die Wolken der letzten 2 Stunden vorbei. Gilt für jetzt, nicht für die gewählte Stunde.']
};
const PLAY_SVG = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path class="i-play" d="M8 5.2v13.6a.8.8 0 0 0 1.2.7l11-6.8a.8.8 0 0 0 0-1.4l-11-6.8A.8.8 0 0 0 8 5.2z"/><path class="i-pause" d="M7 5h3.5v14H7zM13.5 5H17v14h-3.5z"/></svg>';
/** Position im 3D-Flug: ein klarer Punkt wie in anderen Flug-Apps (ein kleiner Schirm zeigt die Richtung nicht verlässlich). */
const GLIDER_DOT = (c = '#ff5a36') => `<span class="v3d-dot" style="--c:${c}" aria-hidden="true"></span>`;
/* ---- Drei Ansichten statt vieler Schalter (Lars 2026-11-26): man wählt, was man wissen will, nicht welche Ebene.
   Luft: der Wind fliesst übers Gelände, grün wo er am Hang hochsteigt (Soaring), magenta wo er hinter Kreten wirbelt (Lee).
   Thermik: Thermik-Karte und Thermik-Säulen; Sonne und Schatten folgen immer der Tageszeit (keine eigene Wahl mehr). Sicherheit: Lee, Wind und Kabel.
   Einzelne Ebenen gibt es weiter unter «Einzeln wählen». Gleiche Ansichten auf der Karte (mapView) und in 3D (v3dView). */
const VIEW_3D = { luft: { wind: true, layer: null }, sonne: { wind: false, layer: 'thermal' }, sicher: { wind: true, layer: 'lee', cables: true } };
const view3dStart = () => ({ ...(VIEW_3D[store.get('view', 'luft')] || VIEW_3D.luft) });
const VIEWS = { luft: 'Luft', sonne: 'Thermik', sicher: 'Sicherheit' };   // Schlüssel «sonne» bleibt, damit gespeicherte Wahl gilt
const VIEW_TIP = { luft: 'Wind fliesst übers Gelände: grün steigt er am Hang (Soaring), magenta wirbelt er hinter Kreten (Lee).', sonne: 'Wo die Thermik am besten steigt. Sonne und Schatten folgen der Tageszeit.', sicher: 'Lee hinter den Kreten, Wind und Kabel.' };
function v3dViewNow() { return V3.wind && !V3.layer ? 'luft' : !V3.wind && V3.layer === 'thermal' ? 'sonne' : V3.wind && V3.layer === 'lee' ? 'sicher' : ''; }
function v3dViewSync() { const cur = v3dViewNow(); $$('#v3dBar [data-act="v3dview"]').forEach(x => x.setAttribute('aria-pressed', String(x.dataset.v === cur))); }
function v3dViews(extra = '') { const cur = v3dViewNow(); return `<div class="v3d-chips v3d-views" role="group" aria-label="Ansicht">${Object.entries(VIEWS).map(([k, n]) => `<button type="button" class="v3d-chip view" data-act="v3dview" data-v="${k}" aria-pressed="${cur === k}" title="${esc(VIEW_TIP[k])}">${n}</button>`).join('')}${extra}</div>`; }
function v3dView(v) {
  const want = VIEW_3D[v]; if (!want) return;
  const cab = want.cables && !V3.cables;
  Object.assign(V3, want); store.set('view', v);
  v3dViewSync();
  $$('#v3dBar [data-act="v3dlayer"]').forEach(x => x.setAttribute('aria-pressed', String(x.dataset.v === V3.layer)));
  $$('#v3dBar [data-act="v3dtog"]').forEach(x => x.setAttribute('aria-pressed', String(!!V3[x.dataset.v])));
  if (cab) v3dCables();
  v3dApply();
}
/** Dieselben drei Ansichten auf der Karte. */
function mapViewNow() { const m = [...T.modes].sort().join(); return W.level === '10m' && !m ? 'luft' : W.level === 'off' && m === 'sun,thermal' ? 'sonne' : W.level === '10m' && m === 'lee' ? 'sicher' : ''; }
function mapView(v) {
  const want = { luft: ['10m', []], sonne: ['off', ['sun', 'thermal']], sicher: ['10m', ['lee']] }[v]; if (!want) return;
  W.level = want[0]; T.modes = new Set(want[1]); store.set('wind', W.level); store.set('thermal', want[1]); store.set('view', v);
  updateWind(); updateThermal();
  if (W.level !== 'off') setTimeout(filmPreload, 1500);
}
/* Auswahl wie vor den drei Ansichten (Lars 2026-11-26: «mach es wieder so wie es war»): einzelne Schalter, Lee und Soaring bleiben. */
const v3dLayerChips = () => Object.entries(V3_LAYERS).map(([k, v]) => v3dChip('v3dlayer', k, v[0], V3.layer === k)).join('');
const v3dChip = (act, v, label, on) => `<button type="button" class="v3d-chip" data-act="${act}" data-v="${v}" aria-pressed="${!!on}">${label}</button>`;

function v3dShell(title, sub, bar) {
  return `<div class="v3d">
    <div class="v3d-top"><div><h2 id="v3dT">${esc(title)}</h2><p class="fine" id="v3dSub">${esc(sub)}</p></div><button class="x-btn" type="button" data-act="v3dclose" aria-label="Schliessen">×</button></div>
    <div class="v3d-stage" id="v3dStage">
      <div class="v3d-load" id="v3dLoad"><div class="spinner"></div><span>3D-Gelände wird aufgebaut …</span></div>
      <div class="v3d-hud" id="v3dHud" aria-live="off"></div>
      <div class="v3d-tools">
        <button type="button" data-act="v3dzoom" data-v="0.7" aria-label="Näher heran" title="Näher heran">+</button>
        <button type="button" data-act="v3dzoom" data-v="1.43" aria-label="Weiter weg" title="Weiter weg">−</button>
        <button type="button" data-act="v3drot" data-v="-45" aria-label="Nach links drehen" title="Nach links drehen">⟲</button>
        <button type="button" data-act="v3drot" data-v="45" aria-label="Nach rechts drehen" title="Nach rechts drehen">⟳</button>
        <button type="button" data-act="v3dnorth" aria-label="Nach Norden ausrichten" title="Nach Norden ausrichten"><svg id="v3dNorth" viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><path d="M12 2.5l4.6 9.5H7.4z" fill="#e0453c"/><path d="M12 21.5L7.4 12h9.2z" fill="currentColor" opacity=".5"/></svg></button>
        <button type="button" data-act="v3dbase" id="v3dBaseBtn" aria-pressed="${!!V3.base}" aria-label="Luftbild ein oder aus" title="Luftbild ein oder aus" hidden><svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M3 18l6-9 4 6 2.5-3.5L21 18z" fill="currentColor"/><circle cx="17" cy="6.5" r="2.2" fill="currentColor"/></svg></button>
      </div>
      <p class="v3d-attr" id="v3dAttr" hidden>Luftbild © swisstopo</p>
    </div>
    <div class="v3d-card" id="v3dCard" hidden></div>
    <div class="v3d-bar" id="v3dBar">${bar}</div>
  </div>`;
}
/** 3D beenden: Zeichenfläche freigeben, laufende Abläufe abbrechen. */
function v3dEnd() {
  V3.tok++;
  if (typeof briefStop === 'function') briefStop();
  V3.scene?.destroy();
  Object.assign(V3, { scene: null, mode: null, playing: false, fl: null, volte: null, obst: null, d: null, hr: null, home: null, reg: null, tilt: false, flat: null, wsim: null, tsim: null });
}
function v3dFail(msg) { const el = $('#v3dLoad'); if (el) { el.hidden = false; el.innerHTML = `<span>${esc(msg)}</span>`; } }
/** Feines Gelände: eigene Kacheln aus swissALTI3D (© swisstopo), sonst offene Höhenkacheln (Terrain Tiles, Mapzen/AWS Open Data, rund 30 m). */
const DEM_AWS = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png';
/** swissALTI3D von swisstopo (auf rund 13 m gemittelt, tools/swisstopo-dem.py); ausserhalb des Berner Oberlands die offenen 30-m-Daten. */
const DEM_URL = '/dem/{z}/{x}/{y}.png', DEM_O = { maxZ: 13, fallback: DEM_AWS };
const RELIEF_NOTE = dem => (V3.scene?.W ? 'Gelände swissALTI3D, Luftbild SWISSIMAGE (swisstopo).' : dem ? (dem.z >= 13 ? 'Relief aus swissALTI3D von swisstopo (rund 13 m).' : 'Relief aus swissALTI3D von swisstopo.') : 'Relief aus dem 250-m-Geländemodell: zeigt die Lage, nicht jede Kante.');
/** Feines Höhenmodell für den Ausschnitt; null bei grossem Ausschnitt, ohne Netz oder wenn es zu lange dauert (dann grobes Relief). */
async function v3dDem(g, area, timeout = 7000) {
  const el = $('#v3dLoad span'); if (el && !$('#v3dLoad').hidden) el.textContent = 'Feines Gelände wird geladen …';
  const eng = v3dEngine();
  // Gebiet mit echter Welt (swisstopo-Kacheln): das alte Höhenmodell braucht es nicht, die Welt-Kacheln schon jetzt vorladen
  const AW = window.AFCWelt, w = AW?.shared('/welt');
  if (w && area && w.covers(area.lat, area.lon)) { w.prefetch(area.lat, area.lon, Math.min(area.radius || 4000, 4000), 6, 5000).catch(() => {}); await eng; return null; }
  try { return await AFC3D.loadDem(DEM_URL, area, { ...DEM_O, grid: g, timeout }); } catch { return null; } finally { await eng; }
}
/* ---- Neue 3D-Ansicht (Three.js + WebGPU, sonst WebGL2) für die echte Welt, wo swisstopo-Kacheln das Gebiet abdecken.
   Vorerst nur zum Testen: einmal mit ?w3=1 öffnen schaltet sie auf diesem Gerät ein (bleibt gemerkt), ?w3=0 wieder aus.
   Sonst die bewährte Ansicht aus view3d.js. */
const W3 = { mod: null, p: null };
function w3On() {
  const f = new URLSearchParams(location.search).get('w3');
  try { if (f === '1') localStorage.setItem('afc-w3', '1'); else if (f === '0') localStorage.removeItem('afc-w3'); return localStorage.getItem('afc-w3') === '1'; } catch { return f === '1'; }
}
function v3dEngine() {
  if (!w3On()) return Promise.resolve(null);
  return (W3.p ||= import('/welt3-scene.js').then(m => (W3.mod = m), () => null));
}
/** Neue 3D-Welt: auf Handys und Tablets den bewährten WebGL2-Weg (schneller, mit gespeichertem Landschaftsbild), WebGPU nur am Computer. */
const w3Gl = () => !navigator.gpu || !!matchMedia?.('(pointer: coarse)').matches || /iPhone|iPad|Android/.test(navigator.userAgent);
function v3dUseNew(area) {
  const S3 = W3.mod?.Scene3, AW = window.AFCWelt;
  return !!(S3 && AW && AW.shared('/welt').covers(area.lat, area.lon));
}
/** Wolken und Nebelmeer einer Stunde für die Szene: Bedeckung aus dem Raster, Basis am Ort (wenn bekannt) oder aus der Region. */
function cloudsFor(d, lat, lon, base) {
  if (!d || (!d.cloud?.base && !num(base))) return null;
  const fog = d.cloud?.fog?.top ?? null, low = { grid: d.grid, v: d.low }, lv = windLevels(d, lat, lon);
  return { cover: fog != null ? (d.cloud.up ?? 0) / 100 : low, base: num(base) && !(fog != null && base < fog + 50) ? base : d.cloud?.base ?? null, fog, wind: lv[1] || lv[0] || [0, 0] };
}
/* Echte Wolken aus ICON-CH1: unterste Wolkenschicht je km mit Basis, Obergrenze und Bedeckung (aus den Modellflächen). */
const ICHC = new Map();
async function ichClouds(iso) {
  if (!iso || iso === 'now') iso = new Date(Math.round(Date.now() / 3600000) * 3600000).toISOString();
  const k = iso.slice(0, 13), c = ICHC.get(k);
  if (c && Date.now() - c.at < 10 * 60000) return c.d;
  try {
    const r = await fetch('/api/wolken3d?t=' + encodeURIComponent(iso));
    let d = r.ok ? await r.json() : null;
    if (!Array.isArray(d?.base)) { d = null; return d; }   // {warming: true}: der Server rechnet noch, nicht merken
    ICHC.set(k, { at: Date.now(), d });
    if (ICHC.size > 30) ICHC.delete(ICHC.keys().next().value);
    return d;
  } catch { return null; }
}
function cloudsIch(c3, d, lat, lon) {
  const fog = d?.cloud?.fog?.top ?? null, n = c3.base.length, cov = new Array(n), base = new Array(n), thick = new Array(n);
  for (let k = 0; k < n; k++) {
    const b = c3.base[k], t = c3.top[k], c = c3.cov[k];
    // dieselbe Schicht wie das gemessene Nebelmeer zeigt schon die Nebeldecke
    if (b == null || !(c > 0) || (fog != null && t <= fog + 150)) { cov[k] = 0; base[k] = null; thick[k] = 0; continue; }
    cov[k] = c; base[k] = b; thick[k] = Math.max(0, t - b);
  }
  const lv = d ? windLevels(d, lat, lon) : [];
  return { cover: { grid: c3.grid, v: cov }, base, thick, fog, wind: lv[1] || lv[0] || [0, 0], ich: true };
}
/* Wolken jetzt in 3D: Bedeckung aus dem Satellitenbild (EUMETSAT, alle 10 min), Höhe und Dicke aus ICON-CH1, wo es dort
   Wolken hat, sonst aus der Wolkenbasis im Bild. So schweben die echten Wolken über dem Gelände und werfen Schatten. */
function cloudsSat(sat, c3, d, lat, lon) {
  const g = T.grid;
  if (!g || !sat?.cv) return null;
  if (!sat.alpha || sat.alphaKey !== sat.key) {
    const cv = sat.cv; sat.alpha = cv.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, cv.width, cv.height).data; sat.alphaKey = sat.key; sat.aw = cv.width; sat.ah = cv.height;
  }
  const G = c3?.grid || { la0: g.la0, lo0: g.lo0, dla: g.dla * 4, dlo: g.dlo * 4, nx: Math.floor((g.nx - 1) / 4) + 1, ny: Math.floor((g.ny - 1) / 4) + 1 };
  const n = G.nx * G.ny, cov = new Array(n), base = new Array(n), thick = new Array(n);
  const W = g.lo0 - g.dlo / 2, N = g.la0 + (g.ny - 0.5) * g.dla, sx = sat.aw / (g.nx * g.dlo), sy = sat.ah / (g.ny * g.dla);
  const bases = c3 ? c3.base.filter(num).sort((a, b) => a - b) : [];
  const b0 = bases.length ? bases[bases.length >> 1] : 2000;
  for (let y = 0; y < G.ny; y++) for (let x = 0; x < G.nx; x++) {
    const k = y * G.nx + x, la = G.la0 + y * G.dla, lo = G.lo0 + x * G.dlo;
    const cx = Math.round((lo - W) * sx), cy = Math.round((N - la) * sy), r = Math.max(1, Math.round(G.dlo * sx / 2));
    let a = 0, m = 0;
    for (let yy = cy - r; yy <= cy + r; yy++) for (let xx = cx - r; xx <= cx + r; xx++) if (xx >= 0 && yy >= 0 && xx < sat.aw && yy < sat.ah) { a += sat.alpha[(yy * sat.aw + xx) * 4 + 3]; m++; }
    cov[k] = m ? Math.min(100, a / m / 235 * 100) : 0;
    const ib = c3 && num(c3.base[k]);
    base[k] = ib ? c3.base[k] : b0; thick[k] = ib ? Math.max(120, c3.top[k] - c3.base[k]) : 300;
  }
  const lv = d ? windLevels(d, lat, lon) : [];
  return { cover: { grid: G, v: cov }, base, thick, fog: null, wind: lv[1] || lv[0] || [0, 0] };
}
function v3dScene(g, area) {
  skyPark();                                               // nur eine grosse 3D-Welt im Grafikspeicher
  const avoid = () => [$('#v3dHud'), $('#v3dStage .v3d-tools')];
  const sc = V3.scene = v3dUseNew(area) ? new W3.mod.Scene3($('#v3dStage'), g, { avoid, webgl: w3Gl() })
    : new AFC3D.Scene($('#v3dStage'), g, { mesh: innerWidth >= 700 ? 513 : 301, avoid });   // Handy: bewährte Netzgrösse, bis es auf dem iPhone geprüft ist
  sc.still = noMotion(); sc.cloudsOn = !!V3.clouds;
  sc.glow = sc._glow = MO.glow ? 1 : 0; sc.dusk = duskK(); sc.calm = calmOn();
  sc.setArea(area);
  sc.canvas.setAttribute('aria-label', 'Gelände in 3D. Ziehen verschiebt, zwei Finger zoomen, drehen und neigen (Maus: rechte Taste dreht). Mit der Tastatur: Pfeiltasten drehen, Plus und Minus zoomen.');
  { const k = store.get('v3dHint', 0) || 0; if (k < 2) { store.set('v3dHint', k + 1); setTimeout(() => toast(matchMedia('(pointer: coarse)').matches ? 'Ein Finger verschiebt, zwei Finger zoomen, drehen und neigen.' : 'Ziehen verschiebt, ⟲ ⟳ oder rechte Maustaste dreht, Mausrad zoomt.'), 900); } }
  sc.onDraw = () => { const n = $('#v3dNorth'); if (n) n.style.transform = `rotate(${(-sc.heading).toFixed(1)}deg)`; };
  // Luftbild von swisstopo über das Relief; ohne Netz bleibt das gezeichnete Relief stehen
  sc.drapeOn = !!V3.base;
  sc.setDrape(BASES.photo.url).then(ok => { if (V3.scene !== sc || !ok) return; $('#v3dBaseBtn').hidden = false; $('#v3dAttr').hidden = !V3.base; });
  // Echte Welt (swisstopo-Kacheln): Schnee aus der Schneekarte bzw. nach Jahreszeit des gewählten Tags
  sc.setSnow(SNOW.data, v3dMonth());
  sc.onWelt = ok => { if (V3.scene !== sc || !ok) return; $('#v3dBaseBtn').hidden = false; v3dAttr(); if (V3.reg) { V3.reg.mk = null; v3dRegionMarkers(); } };
  // Echte Welt kommt gleich: nicht zuerst das alte Relief zeigen und dann umspringen, sondern kurz warten und weich einblenden
  if (sc.W && !sc.welt) {
    const els = () => document.querySelectorAll('#v3dStage > .v3d-c, #v3dStage > .v3d-labels');
    els().forEach(e => { e.style.opacity = '0'; });
    { const el = $('#v3dLoad span'); if (el) el.textContent = 'Echte Welt wird geladen …'; }
    let done = false;
    const show = () => { if (done || V3.scene !== sc) return; done = true; els().forEach(e => { e.style.transition = 'opacity .35s'; e.style.opacity = ''; }); $('#v3dLoad').hidden = true; };
    const t = setTimeout(show, 5500), prev = sc.onWelt;
    sc.onWelt = ok => { clearTimeout(t); show(); prev?.(ok); };
  } else $('#v3dLoad').hidden = true;
  return sc;
}
/** Quellenhinweis unten im 3D-Bild: mit der echten Welt immer sichtbar (Gelände, Häuser, Namen sind swisstopo-Daten). */
function v3dAttr() {
  const el = $('#v3dAttr'), sc = V3.scene; if (!el) return;
  const w = !!sc?.welt;
  el.hidden = !(w || V3.base);
  el.textContent = w ? 'Gelände, Luftbild, Häuser, Bäume, Namen © swisstopo' : 'Luftbild © swisstopo';
}
function v3dMonth() { const d = S.plan?.dates?.[S.day]; const t = d ? Date.parse(d) : NaN; return new Date(Number.isFinite(t) ? t : Date.now()).getMonth(); }
function v3dCam(to, ms) { V3.scene?.flyTo(to, noMotion() ? 0 : ms); }

/* ---- Jeder Startplatz als kleines 3D-Modell: oben im Startplatz-Fenster dreht sich der Berg langsam, das Licht folgt der gewählten Stunde.
   Der Dialog wird bei jedem Stundenwechsel neu aufgebaut; die Zeichenfläche bleibt darum hier erhalten und wird nur wieder eingehängt. */
const MINI = { ok: null, id: null, host: null, sc: null, tok: 0, t: 0, io: null, sleep: false, seen: true };
const MINI_SPIN = 5.5;                                     // Grad je Sekunde
const miniOk = () => (MINI.ok ??= !!window.AFC3D?.supported());
function miniHtml(s) {
  return miniOk() && num(s?.lat) ? `<div class="mini3d" id="siteMini"><button type="button" class="mini3d-open" data-act="site3d" data-id="${esc(s.id)}" title="Startplatz gross in 3D ansehen"><svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M9 4H4v5M15 4h5v5M9 20H4v-5M15 20h5v-5" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>Gross in 3D</button></div>` : '';
}
function miniEnd() {
  MINI.tok++; clearTimeout(MINI.t); MINI.io?.disconnect();
  MINI.sc?.destroy(); MINI.host?.remove();
  Object.assign(MINI, { id: null, host: null, sc: null, io: null, sleep: false, seen: true });
}
/** Drehen anhalten, solange niemand hinschaut (anderes Fenster darüber, weggescrollt, App im Hintergrund). */
function miniWake() {
  const sc = MINI.sc;
  if (!sc) return;
  const quiet = !MINI.seen || document.hidden || $('#v3dDlg')?.open || $('#pvDlg')?.open || noMotion();
  if (quiet) { if (sc.orbit) { sc.orbit = 0; MINI.sleep = true; } return; }
  if (MINI.sleep) { MINI.sleep = false; sc.orbit = MINI_SPIN; sc.invalidate(); }
}
/** Licht der gewählten Stunde und Farbe des Punkts nachführen. */
function miniLight(hr) {
  const sc = MINI.sc, s = siteById(MINI.id);
  if (!sc || !s) return;
  const sun = AFC3D.sunAt(Date.parse(filmIso(S.plan.dates[S.day], hr?.h ?? S.hour ?? 12)), s.lat, s.lon);
  sc.setSun({ az: sun.az, elev: Math.max(15, sun.elev) });     // ein Modell zum Anschauen: nie ganz im Dunkeln
  if (hr) sc.moveMarker('s', s.lat, s.lon, sc.ground(s.lat, s.lon), `<span class="v3d-dot s-${cls(hr.score)}"></span>`);
  sc.invalidate();
}
async function miniMount(hr = null) {
  const slot = $('#siteMini'), s = siteById(S.site);
  if (!slot || !s) { if (!slot) miniEnd(); return; }
  if (MINI.id === s.id && MINI.host) { slot.prepend(MINI.host); miniLight(hr); return; }
  miniEnd();
  const tok = MINI.tok;
  MINI.id = s.id;
  const host = MINI.host = document.createElement('div');
  host.className = 'mini3d-stage'; slot.prepend(host);
  try {
    const g = await thermalGrid();
    if (tok !== MINI.tok) return;
    const R = 2400, area = { lat: s.lat, lon: s.lon, radius: R };
    const dem = await AFC3D.loadDem(DEM_URL, area, { ...DEM_O, grid: g, timeout: 3500 }).catch(() => null);
    if (tok !== MINI.tok) return;
    const bg = (getComputedStyle($('#siteDlg')).backgroundColor.match(/[\d.]+/g) || [255, 255, 255]).slice(0, 3).map(v => v / 255);
    const sc = MINI.sc = new AFC3D.Scene(host, g, { spin: true, bg });
    sc.still = noMotion(); sc.cloudsOn = false;
    sc.setArea({ ...area, dem, n: 121 });
    sc.canvas.setAttribute('aria-label', `Gelände um ${s.name} als kleines 3D-Modell. Seitlich ziehen dreht es, antippen öffnet die grosse 3D-Ansicht.`);
    // das ganze Modell soll ins Bild: Blick auf die mittlere Höhe, Abstand nach Breite und Höhe des Ausschnitts
    const face = num(s.aspects?.[0]) ? s.aspects[0] : 180, az = (face + 150) % 360, alt = (sc.hMin + sc.hMax) / 2, el = 27 * D2R;
    const fit = Math.min(3.3, Math.max(1.7, (R * Math.sin(el) + (sc.hMax - sc.hMin) * sc.ex / 2 * Math.cos(el)) / (Math.tan(19 * D2R) * 0.78) / R));
    sc.setMarkers([{ id: 's', lat: s.lat, lon: s.lon, cls: 'top', html: '<span class="v3d-dot"></span>' }]);
    sc.flyTo({ lat: s.lat, lon: s.lon, alt, az, el: 27, dist: R * fit * (noMotion() ? 1 : 1.03) }, 0);
    if (!noMotion()) { sc.flyTo({ dist: R * fit }, 1300); sc.orbit = MINI_SPIN; }
    sc.onUser = () => { clearTimeout(MINI.t); MINI.t = setTimeout(() => { if (MINI.sc === sc) { MINI.sleep = true; miniWake(); } }, 2600); };
    sc.onTap = () => open3dSite(s.id);
    if (typeof IntersectionObserver !== 'undefined') { MINI.io = new IntersectionObserver(es => { MINI.seen = es[es.length - 1].isIntersecting; if (MINI.seen) MINI.sleep = MINI.sleep || !sc.orbit; miniWake(); }); MINI.io.observe(host); }
    miniLight(hr || S.detailData?.days?.[S.day]?.hours?.find(h => h.h === S.hour) || null);
    requestAnimationFrame(() => host.classList.add('on'));
  } catch { if (tok === MINI.tok) { miniEnd(); $('#siteMini')?.classList.add('off'); } }
}

/* ---- Himmel live (Dezember 2026, Idee 10 von Lars): oben auf der Startseite ein ruhiges, echtes 3D-Panorama vom
   Lieblingsstartplatz. Der Blick geht vom Start hinaus in die Startrichtung; das Licht folgt dem Sonnenstand genau jetzt,
   die Wolken kommen aus dem Satellitenbild (Höhe und Dicke aus ICON-CH1), der Wind aus Messstationen und Modell.
   Score und Wind schweben dezent darüber. Für einen anderen Tag zeigt das Bild die beste Stunde dieses Tages (Prognose).
   Bewährte 3D (view3d.js, WebGL1), höchstens 30 Bilder je Sekunde, schläft, wenn niemand hinschaut. Damit es sofort da
   ist, zeigt die Seite zuerst das letzte Bild (gespeichert) und blendet weich ins lebende Bild über. Reine Anzeige. */
const SKY = { sc: null, host: null, id: null, tok: 0, io: null, seen: true, ready: false, key: '', t: 0, sunT: 0, d: null, wsim: null, snapT: 0, eye: null, applying: false, act: Date.now(), idle: false, idleT: 0, lvl: 0, perf: null };
const SKY_R = 12000;                                       // Ausschnitt (m): so weit liegen Wolken und Wind um den Start
const SKY_IDLE = 3 * 60000;                                // so lange ohne Berührung, dann steht das Bild still (Akku)
/** Jede Berührung, jedes Scrollen: das Bild lebt weiter (nach einer Ruhepause wacht es sofort auf). */
function skyTouch() { SKY.act = Date.now(); if (SKY.idle) { SKY.idle = false; skyWake(); } }
for (const e of ['pointerdown', 'keydown', 'wheel', 'scroll']) addEventListener(e, skyTouch, { passive: true, capture: true });
const SKY_DEFAULT = true;                                 // für alle an (Lars 16.12.2026), im Profil abschaltbar
const skyOk = () => S.theme !== 'sun' && store.get('skyLive', SKY_DEFAULT) !== false && miniOk();
/** Welcher Startplatz: selbst gewählt, sonst der erste Favorit, sonst der meistgeflogene, sonst der beste heute. */
function skySite(h) {
  const ok = id => { const s = id && siteById(id); return s && num(s.lat) && num(s.lon) ? s : null; };
  const n = new Map(); for (const f of LB.data?.flights || []) if (f.siteId) n.set(f.siteId, (n.get(f.siteId) || 0) + 1);
  const most = [...n].sort((a, b) => b[1] - a[1])[0]?.[0];
  return ok(store.get('skySite')) || [...S.fav].map(ok).find(Boolean) || ok(most) || ok(h?.site) || null;
}
/** Zeigt das Himmelsbild den Himmel von jetzt? Heute ja; und auch, wenn der Entscheid von selbst auf morgen gesprungen ist
    (abends ist heute vorbei): dann sieht man Abendrot, Sterne und Mond. Wer einen Tag selbst wählt, sieht dessen beste Stunde. */
const skyLive = () => isToday() || (!S.dayPicked && !!S.plan?.dates?.includes(todayKey()));
/** Wann: jetzt (di: Index von heute), sonst die beste Stunde des gewählten Tags. */
function skyWhen(s) {
  const ds = S.plan?.dates || [];
  if (skyLive()) { const di = ds.indexOf(todayKey()); return { live: true, iso: 'now', h: zHour(Date.now()), t: Date.now(), date: ds[di], di }; }
  const date = ds[S.day], h = s.days?.[S.day]?.best?.peak ?? 13, iso = filmIso(date, h);
  return { live: false, iso, h, t: Date.parse(iso), date, di: S.day };
}
/** Nächste Messstation (Wind jetzt), wenn sie nah und frisch genug ist; Höhenunterschied zählt mit. */
function skyStation(s) {
  let best = null, bk = 1e9;
  for (const st of S.plan?.stations || []) {
    if (!num(st.wind) || !num(st.lat) || (st.age ?? 0) > 70) continue;
    const km = haversineKm(s.lat, s.lon, st.lat, st.lon), k = km + Math.abs((st.alt ?? s.alt) - s.alt) / 180;
    if (km < 14 && k < bk) { bk = k; best = st; }
  }
  return best;
}
/** Die Zahlen über dem Bild: Score der Stunde, Wind (gemessen oder Prognose am Start), Wolkenbasis. */
function skyHudHtml(s, w) {
  const di = w.di ?? S.day, day = s.days?.[di], i = num(w.h) ? w.h - S.plan.h0 : -1, sc = day?.scores?.[i];
  const score = num(sc) && !(w.live && AFC3D.sunAt(Date.now(), s.lat, s.lon).elev < -3) ? sc : null;   // nach der Dämmerung keine Flugzahl
  const st = w.live ? skyStation(s) : null, d = SKY.id === s.id && SKY.d && SKY.key.endsWith(w.iso) ? SKY.d : null;
  let wind = '';
  if (st) wind = `<span class="sky-n" title="Gemessen ${esc(st.name)}, vor ${st.age ?? 0} min"><i class="sky-ar" style="--d:${(st.dir ?? 0) + 180}deg" aria-hidden="true"></i><b>${Math.round(st.wind)}</b> km/h ${dirLabel(st.dir)}${num(st.gust) && st.gust >= st.wind + 4 ? `<small>Böen ${Math.round(st.gust)}</small>` : ''}</span>`;
  else if (d) { const v = windAtAlt(d, s.lat, s.lon, s.alt); if (v) { const kmh = Math.hypot(v[0], v[1]), from = (Math.atan2(-v[0], -v[1]) / D2R + 360) % 360; wind = `<span class="sky-n" title="Wind am Start laut Prognose"><i class="sky-ar" style="--d:${from + 180}deg" aria-hidden="true"></i><b>${Math.round(kmh)}</b> km/h ${dirLabel(from)}</span>`; } }
  const cb = (S.plan.region?.days?.[di]?.hours || []).find(x => x.h === w.h)?.cb;
  const base = num(cb) && (!day?.sky || day.sky.cloud > 5) ? `<span class="sky-n">Basis <b>${Math.round(cb / 50) * 50}</b> m</span>` : '';
  const when = w.live ? '<i class="sky-live-dot" aria-hidden="true"></i>jetzt' : `${esc(dayName(S.day))} ${w.h} Uhr`;
  return `<button type="button" class="sky-where" data-act="skypick" aria-label="Startplatz fürs Himmelsbild wählen (jetzt ${esc(nm(s))})"><b>${esc(nm(s))}</b><span>${when}</span><svg viewBox="0 0 24 24" width="13" height="13" aria-hidden="true"><path d="M6 9l6 6 6-6" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg></button>
    <button type="button" class="sky-nums" data-act="site" data-id="${esc(s.id)}" aria-label="${esc(nm(s))} öffnen">${score != null ? `<span class="sky-sc s-${cls(score)}">${score}</span>` : ''}${wind}${base}</button>`;
}
/** Bühne für das lebende Bild im Kopf der Tagesaussage (die Zeichenfläche selbst hängt skyMount ein). */
function skyHeroHtml(h) {
  if (!skyOk() || !S.plan) return '';
  const s = skySite(h);
  if (!s) return '';
  const w = skyWhen(s), snap = store.get('skySnap'), useSnap = snap?.id === s.id && snap.url && !(SKY.ready && SKY.id === s.id);
  return `<div class="sky-slot" id="skySlot" data-id="${esc(s.id)}">${useSnap ? `<img class="sky-snap" src="${snap.url}" alt="" aria-hidden="true">` : ''}</div><div class="sky-hud">${skyHudHtml(s, w)}</div>`;
}
/** Tempo prüfen (die ersten Sekunden): schafft das Gerät das lebende Bild nicht flüssig, wird es zuerst ruhiger (weniger
    Windkörner, 20 Bilder je Sekunde), sonst ein stehendes Bild (echtes Licht und echte Wolken, nur ohne Bewegung).
    Das Ergebnis gilt zwei Wochen für dieses Gerät. store 'skyPerf' = { v: 'ok' | 'calm' | 'still' | 'off', at }. */
function skyPerfLvl() {
  const p = store.get('skyPerf');
  if (p?.v === 'off') return -1;
  return p && Date.now() - (p.at || 0) < 14 * 864e5 ? ({ calm: 1, still: 2 })[p.v] || 0 : 0;
}
function skyPerf(sc, ts) {
  const P = SKY.perf;
  if (!P || P.done || !SKY.ready || SKY.sc !== sc) return;
  const dt = P.last ? ts - P.last : 0; P.last = ts;
  if (dt <= 0 || dt > 400) return;                         // Pause (Schlaf, Hintergrund) zählt nicht
  P.n++; P.t += dt;
  if (P.t < 4000) return;
  const fps = P.n * 1000 / P.t; P.n = 0; P.t = 0;
  if (fps >= 20) { P.done = true; if (!SKY.lvl) store.set('skyPerf', { v: 'ok', at: Date.now() }); return; }
  SKY.lvl++;
  store.set('skyPerf', { v: SKY.lvl >= 2 ? 'still' : 'calm', at: Date.now() });
  skyLevel(sc);
  if (SKY.lvl >= 2) P.done = true;
}
/** Stufe anwenden: 1 = ruhiger, 2 = stehendes Bild. */
function skyLevel(sc) {
  if (SKY.lvl >= 1) { sc.o.fps = Math.min(sc.o.fps || 30, 20); if (SKY.wsim) SKY.wsim.calm = true; }
  if (SKY.lvl >= 2) sc.still = true;
  sc.invalidate();
}
/** Platz machen für die grosse 3D-Ansicht (Grafikspeicher auf dem iPhone): das Bild bleibt als Foto stehen, die Szene geht.
    Ist das Fenster wieder zu, baut skyMount sie neu auf (die Kacheln liegen dann schon im Speicher des Browsers). */
function skyPark() {
  if (!SKY.sc) return;
  const slot = $('#skySlot'), snap = store.get('skySnap');
  skyEnd();
  if (!slot) return;
  slot.classList.remove('on');
  if (snap?.id === slot.dataset.id && snap.url && !slot.querySelector('.sky-snap')) slot.insertAdjacentHTML('beforeend', `<img class="sky-snap" src="${snap.url}" alt="" aria-hidden="true">`);
}
function skyEnd() {
  SKY.tok++; clearTimeout(SKY.t); clearTimeout(SKY.idleT); clearTimeout(SKY.snapT); SKY.io?.disconnect();
  SKY.sc?.destroy(); SKY.host?.remove();
  Object.assign(SKY, { sc: null, host: null, id: null, io: null, ready: false, key: '', d: null, wsim: null, eye: null, applying: false, perf: null });
}
/** Schlafen, solange niemand hinschaut: anderer Reiter, weggescrollt, App im Hintergrund, ein Fenster darüber,
    oder drei Minuten lang keine Berührung (dann bleibt das letzte Bild stehen, bis der Finger wieder kommt). */
function skyWake() {
  const sc = SKY.sc;
  clearTimeout(SKY.idleT);
  if (!sc) return;
  const rest = SKY_IDLE - (Date.now() - SKY.act);
  SKY.idle = rest <= 0 && !sc.pov?.held;
  const quiet = SKY.idle || !SKY.seen || document.hidden || S.tab !== 'decide' || RUHIG() || !SKY.host?.isConnected || [...document.querySelectorAll('dialog')].some(d => d.open);
  if (quiet) { sc.sleep = true; return; }
  if (sc.sleep) { sc.sleep = false; sc.invalidate(); }
  SKY.idleT = setTimeout(skyWake, Math.max(1000, rest + 50));
  if (Date.now() - SKY.sunT > 60000) skyApply();       // das Licht wandert mit: jede Minute nachführen
}
/** Startrichtung: Mitte aller Richtungen, in die der Startplatz schaut (Kreismittel), sonst Süden. */
function skyFace(s) {
  const as = (s.aspects || []).filter(num);
  if (!as.length) return 180;
  const x = as.reduce((a, d) => a + Math.sin(d * D2R), 0), y = as.reduce((a, d) => a + Math.cos(d * D2R), 0);
  return Math.hypot(x, y) < 0.3 ? as[0] : (Math.atan2(x, y) / D2R + 360) % 360;
}
/** Blick vom Start hinaus: etwas hinter und über dem Startplatz, in Startrichtung. Die Neigung richtet sich nach dem Gelände:
    die Bergkette am Horizont steht auf gut einem Drittel der Bildhöhe, darunter liegt das Tal. */
function skyEye(sc, s) {
  const face = skyFace(s), a = face * D2R, back = 70, kLo = 111320 * Math.cos(s.lat * D2R);
  const lat = s.lat - Math.cos(a) * back / 111320, lon = s.lon - Math.sin(a) * back / kLo;
  const alt = Math.max(sc.ground(lat, lon) ?? 0, sc.ground(s.lat, s.lon) ?? 0) + 90, fov = 50;
  let top = -30;
  for (let d = 500; d <= 32000; d *= 1.15) for (const dy of [-14, 0, 14]) {
    const b = (face + dy) * D2R, gh = sc.ground(lat + Math.cos(b) * d / 111320, lon + Math.sin(b) * d / kLo);
    if (num(gh)) top = Math.max(top, Math.atan2(gh - alt, d) / D2R);
  }
  // Tag: die Berge füllen das Bild bis gut zur Hälfte. Nacht: der Blick hebt sich, gut die Hälfte Himmel (da sind die Sterne)
  // pMax: so weit darf sich der Blick nachts für den Mond heben, dass die Bergkette noch über den Zahlen steht (bei 70 % der Höhe)
  const tf = Math.tan(fov / 2 * D2R), pDay = Math.min(6, Math.max(-14, top - Math.atan(0.28 * tf) / D2R)), pNight = Math.min(22, Math.max(-6, top + Math.atan(0.12 * tf) / D2R));
  const E = { lat, lon, alt, yaw: face, face, pitch: pDay, pDay, pNight, pMax: Math.min(26, Math.max(pNight, top + Math.atan(0.4 * tf) / D2R)), fov, fog: 26000 };
  const A = skyNightAim(sc, E); E.yaw = A.yaw; E.pitch = A.pitch;
  return E;
}
/** Nachts sucht das Himmelsbild den Mond: es dreht sich höchstens 70° zur Seite und hebt sich höchstens bis pMax (die
    Bergkette bleibt über den Zahlen). Der Mond kommt ins obere Bild, nie hinter die Schlagzeile, gern etwas rechts der
    Mitte; geht das nicht, bleibt der Blick in Startrichtung. Zurück kommen Richtung und Neigung, in der Dämmerung gleitend
    zwischen Tag- und Nachtblick. */
function skyNightAim(sc, E) {
  const n = lookNight(sc), base = { yaw: E.face, pitch: E.pDay + (E.pNight - E.pDay) * n }, m = sc.moon?.();
  if (!m || n <= 0 || m.alt < 0.5) return base;
  const tv = Math.tan(E.fov / 2 * D2R), th = tv * (sc.w || 1) / Math.max(1, sc.h || 1), d = ((m.az - E.face + 540) % 360) - 180;
  const rects = skyTextRects(), rm = 0.045, ca = Math.cos(m.alt * D2R), sa = Math.sin(m.alt * D2R), pMax = Math.max(E.pNight, E.pMax ?? E.pNight);
  let best = null;
  for (let p = E.pNight; p <= pMax + 0.01; p += 0.5) {
    const cp = Math.cos(p * D2R), sp = Math.sin(p * D2R);
    for (let t = -70; t <= 70; t += 1) {
      // Lage des Monds im Bild (0 links/oben, 1 rechts/unten) bei Drehung t und Neigung p, wie die Kamera der Szene rechnet
      const f = (d - t) * D2R, z = Math.cos(f) * ca * cp + sa * sp;
      if (z < 0.2) continue;
      const x = 0.5 + Math.sin(f) * ca / z / th / 2, y = 0.5 - (sa * cp - Math.cos(f) * ca * sp) / z / tv / 2;
      if (x < 0.12 || x > 0.85 || y < 0.08 || y > 0.6) continue;
      if (rects.some(q => x > q.x0 - rm && x < q.x1 + rm && y > q.y0 - rm && y < q.y1 + rm)) continue;
      const k = Math.abs(t) + 1.5 * (p - E.pNight) + 10 * Math.abs(x - 0.62) + 4 * Math.max(0, y - 0.4);   // wenig drehen und heben
      if (!best || k < best.k) best = { k, t, p };
    }
  }
  return best ? { yaw: E.face + best.t * n, pitch: E.pDay + (best.p - E.pDay) * n } : base;
}
/** Zeilen der Schlagzeile über dem Himmelsbild als Anteile der Bildfläche (x0, x1, y0, y1; 0 links und oben). */
function skyTextRects() {
  const st = SKY.host?.getBoundingClientRect(), h2 = SKY.host?.closest('.hl-hero')?.querySelector('h2');
  if (!st?.width || !st.height || !h2) return [];
  const r = document.createRange(); r.selectNodeContents(h2);
  return [...r.getClientRects()].filter(q => q.width > 2).map(q => ({ x0: (q.left - st.left) / st.width, x1: (q.right - st.left) / st.width, y0: (q.top - st.top) / st.height, y1: (q.bottom - st.top) / st.height }));
}
/** Wie sehr es Nacht ist: 0 bis 3° Sonne unter dem Horizont, 1 ab 9° darunter. */
function lookNight(sc) { const e = sc?.sun?.elev ?? 30; return Math.min(1, Math.max(0, (-e - 3) / 6)); }
async function skyMount(h) {
  const slot = $('#skySlot');
  if (!slot) { if (!skyOk() || RUHIG()) skyEnd(); else skyWake(); return; }   // Pilotenansicht: die Karte ist die Startseite
  const s = siteById(slot.dataset.id);
  if (!s) return;
  if (SKY.host && SKY.id === s.id) {
    slot.prepend(SKY.host);
    if (SKY.ready) { slot.classList.add('on'); slot.querySelector('.sky-snap')?.remove(); }
    skyObserve(); skyWake(); skyApply(); return;
  }
  skyEnd();
  const tok = SKY.tok;
  SKY.id = s.id; SKY.act = Date.now(); SKY.gl = null; SKY.glT = null;
  const host = SKY.host = document.createElement('div');
  host.className = 'sky-stage'; slot.prepend(host);
  try {
    const g = await thermalGrid();
    if (tok !== SKY.tok) return;
    const phone = innerWidth < 700;
    const sc = SKY.sc = new AFC3D.Scene(host, g, { look: true, twilight: true, fps: phone ? 30 : 40, weltWait: 4500, weltCap: phone ? 220 : 420 });
    const lvl = skyPerfLvl(); SKY.lvl = Math.max(0, lvl); SKY.perf = lvl < 0 || noMotion() || SKY.lvl >= 2 ? null : { n: 0, t: 0, last: 0, done: false };
    sc.still = noMotion(); sc.calm = calmOn(); sc.cloudsOn = true; sc.glow = sc._glow = 0;
    if (SKY.lvl) skyLevel(sc);
    sc.namesOn = false;                                    // ruhig: keine Ortsnamen im Panorama
    sc.sky = { top: [0.19, 0.40, 0.74], bot: [0.70, 0.81, 0.92] };   // etwas tieferes Blau als in der Karte: ein Himmel zum Anschauen
    // Mitte der Szene etwas vor dem Start (in Startrichtung): Wind und Wolken liegen dort, wohin der Blick geht
    const fa = skyFace(s) * D2R, ahead = 2500;
    sc.setArea({ lat: s.lat + Math.cos(fa) * ahead / 111320, lon: s.lon + Math.sin(fa) * ahead / (111320 * Math.cos(s.lat * D2R)), radius: SKY_R, n: 121 });
    sc.setSnow(SNOW.data, new Date(skyWhen(s).t).getMonth());
    sc.canvas.setAttribute('aria-label', `Himmel über ${s.name} als 3D-Bild: Licht, Wolken und Wind ${skyLive() ? 'jetzt' : 'zur besten Stunde'}. Seitlich ziehen schaut dich um, antippen zeigt den Blick vom Start.`);
    SKY.eye = skyEye(sc, s); sc.setPov(SKY.eye);
    sc.onTap = () => pvOpen(s.id);                         // antippen: am Start stehen und hinausschauen
    // ganz sachtes Atmen des Blicks (ein paar Grad hin und her), damit das Bild lebt, ohne zu unterhalten
    sc.onFrame = ts => {
      skyPerf(sc, ts);
      const lv = lv3Frame(sc, ts, liveOn() && skyLive()), E = SKY.eye;   // Live-Piloten fliegen mit
      if (!E || sc.still || !sc.pov || sc.pov.held) return lv;
      const k = Math.min(1, Math.max(0, ts - (SKY.glT ?? ts)) / 2500); SKY.glT = ts;   // neue Richtung (Mond, Nacht): weich hingleiten, nicht springen
      SKY.gl = SKY.gl ? { y: SKY.gl.y + (((E.yaw - SKY.gl.y + 540) % 360) - 180) * k, p: SKY.gl.p + (E.pitch - SKY.gl.p) * k } : { y: E.yaw, p: E.pitch };
      sc.pov.yaw = SKY.gl.y + Math.sin(ts / 21000) * 3.2; sc.pov.pitch = SKY.gl.p + Math.sin(ts / 33000) * 0.8; return true;
    };
    lv3Data(sc);
    const show = () => {
      if (SKY.sc !== sc || SKY.ready) return;
      SKY.eye = skyEye(sc, s); sc.setPov({ ...SKY.eye, yaw: sc.pov?.yaw ?? SKY.eye.yaw });   // jetzt mit den genauen Höhen der echten Welt
      SKY.ready = true;
      const sl = SKY.host?.parentElement;
      sl?.classList.add('on');
      setTimeout(() => sl?.querySelector('.sky-snap')?.remove(), 900);
      setTimeout(() => skySnap(sc, s.id), 2500);
    };
    sc.onWelt = ok => { if (ok) setTimeout(show, 250); };
    if (!sc.W) setTimeout(show, 400);                      // ausserhalb der echten Welt: gleich das Relief zeigen
    setTimeout(show, 6000);                                // nie ewig auf Kacheln warten
    skyObserve();
    await skyApply();
    skyWake();
  } catch { if (tok === SKY.tok) { skyEnd(); $('#skySlot')?.classList.add('off'); } }
}
function skyObserve() {
  if (typeof IntersectionObserver === 'undefined' || !SKY.host) return;
  SKY.io?.disconnect();
  SKY.io = new IntersectionObserver(es => { SKY.seen = es[es.length - 1].isIntersecting; skyWake(); });
  SKY.io.observe(SKY.host);
}
/** Licht, Wolken und Wind für den Moment setzen (heute jetzt, sonst beste Stunde). Wolken und Wind nur bei neuer Stunde neu. */
async function skyApply() {
  const sc = SKY.sc, s = siteById(SKY.id);
  if (!sc || !s || SKY.applying) return;
  const w = skyWhen(s), tok = SKY.tok;
  SKY.sunT = Date.now();
  sc.setSun(AFC3D.sunAt(w.live ? Date.now() : w.t, s.lat, s.lon));
  const E = SKY.eye;
  if (E?.pNight != null) {                                  // in der Dämmerung hebt sich der Blick langsam zum Sternenhimmel (und dreht sich zum Mond)
    const A = skyNightAim(sc, E), p = A.pitch, y = A.yaw;
    if (Math.abs(p - E.pitch) > 0.05 || Math.abs(y - E.yaw) > 0.05) { E.pitch = p; E.yaw = y; if (sc.pov && !sc.pov.held && sc.still) sc.setPov({ ...E }); }
  }
  const key = s.id + '|' + (w.live ? nowKey() : '') + '|' + w.iso;
  if (key === SKY.key && Date.now() - SKY.at < 10 * 60000) return;
  SKY.applying = true;
  try {
    let d = null; try { d = await thermalData(w.iso); } catch { d = null; }
    if (tok !== SKY.tok || SKY.sc !== sc) return;
    SKY.d = d; SKY.key = key; SKY.at = Date.now();
    const c = await lookClouds(w, d, s);                    // jetzt aus dem Satelliten, sonst die Prognose
    if (tok !== SKY.tok || SKY.sc !== sc) return;
    sc.setClouds(c, noMotion() || !SKY.ready ? 1 : 1500);
    SKY.fog = c?.fog ?? 0;
    // Wind: feine Fäden am Gelände, wie in der 3D-Ansicht, nur weniger und ruhiger (nachts nicht: im Dunkeln sähen sie aus wie Lichter)
    if (d && window.AFCMotion && sc.sun.elev > -5) {
      if (SKY.wsim && sc.streaks.get('wind')?.sim === SKY.wsim) SKY.wsim.setField(windSampler(d));
      else { SKY.wsim = AFCMotion.wind(sc, windSampler(d), { n: innerWidth < 700 ? 3500 : 5000, calm: calmOn() || SKY.lvl >= 1, glow: false, R: 4500, plain: true }); sc.setStreaks('wind', SKY.wsim); }
      SKY.wsim.under = SKY.fog || 0;
      if (!wnCovers(sc.c.lat, sc.c.lon, sc.R * 0.5)) wnEnsure(sc.c.lat, sc.c.lon, sc.R * 0.5).then(ok => { if (ok && SKY.sc === sc && SKY.wsim && SKY.d) SKY.wsim.setField(windSampler(SKY.d)); });
    } else { sc.setStreaks('wind', null); SKY.wsim = null; }
    // Zahlen nachführen (Wind aus der Prognose braucht die Daten)
    const hud = $('.sky-hud'); if (hud && $('#skySlot')?.dataset.id === s.id) hud.innerHTML = skyHudHtml(s, w);
    sc.invalidate();
  } finally { SKY.applying = false; }
}
/** Letztes Bild klein merken: beim nächsten Öffnen ist der Himmel sofort da, bis das lebende Bild übernimmt. */
function skySnap(sc, id) {
  if (SKY.sc !== sc || !sc.welt && sc.W) return;
  const prev = sc.onDraw;
  sc.onDraw = () => {
    sc.onDraw = prev; prev?.();
    try {
      const cv = sc.canvas, k = Math.min(1, 520 / cv.width), c2 = document.createElement('canvas');
      c2.width = Math.round(cv.width * k); c2.height = Math.round(cv.height * k);
      c2.getContext('2d').drawImage(cv, 0, 0, c2.width, c2.height);
      store.set('skySnap', { id, at: Date.now(), url: c2.toDataURL('image/jpeg', 0.72) });
    } catch { /* voll oder nicht lesbar: egal */ }
  };
  sc.invalidate();
  clearTimeout(SKY.snapT); SKY.snapT = setTimeout(() => skySnap(sc, id), 10 * 60000);
}
/** Startplatz fürs Himmelsbild wählen: Favoriten, der beste heute, oder automatisch. */
function skyPick() {
  const cur = store.get('skySite') || '', h = headlineFor(S.day), seen = new Set();
  const opts = [...S.fav, h.site].map(siteById).filter(s => s && num(s.lat) && !seen.has(s.id) && seen.add(s.id));
  const row = (id, t, sub) => `<button type="button" class="sky-opt" data-act="skyset" data-id="${esc(id)}" aria-pressed="${cur === id}"><b>${esc(t)}</b>${sub ? `<span>${esc(sub)}</span>` : ''}</button>`;
  dlg('#msgDlg', `<div class="dlg-in"><div class="dlg-h"><h2 id="msgDlgT">Himmel über …</h2><button class="x-btn" type="button" data-act="closemsg" aria-label="Schliessen">×</button></div>
    <p class="fine" style="margin-top:0">Welcher Startplatz oben auf der Startseite zu sehen ist.</p>
    <div class="sky-opts">${row('', 'Automatisch', S.fav.size ? 'dein erster Favorit' : 'dein meistgeflogener oder der beste Start')}${opts.map(s => row(s.id, nm(s), `${s.alt} m${S.fav.has(s.id) ? ' · Favorit' : ' · bester Start ' + dayName(S.day).toLowerCase()}`)).join('')}</div>
    <p class="fine">Weitere Startplätze mit dem Stern als Favorit merken. Das Bild lässt sich unter Profil › Darstellung ausschalten.</p></div>`);
}
function skySet(id) {
  if (id) store.set('skySite', id); else store.del('skySite');
  closeDlg($('#msgDlg'));
  if (S.tab === 'decide') renderDecide();
}

/** Wolken für einen Moment: jetzt aus dem Satelliten (Höhe und Dicke aus ICON-CH1), sonst die Prognose. */
async function lookClouds(w, d, s) {
  let c = null;
  if (w.live) { try { const st = await satClouds(false), c3 = await ichClouds(st.info?.vis || 'now'); c = cloudsSat(st, c3, d, s.lat, s.lon); } catch { c = null; } }
  if (!c) { const c3 = await ichClouds(w.iso).catch(() => null); c = c3 ? cloudsIch(c3, d, s.lat, s.lon) : cloudsFor(d, s.lat, s.lon, null); }
  return c;
}

/* ---- Blick vom Start (Dezember 2026, Lars: «man klickt auf den Startplatz und sieht, wie es aussieht, wenn man gleich starten
   will, wie eine Webcam aus der Sicht des Piloten»). Bildschirmfüllend, wie eine Webcam auf einem Mast knapp hinter dem Start:
   Blick in Startrichtung, echte 3D-Welt ohne Überhöhung. Licht, Wolken und Wind von jetzt (oder der gewählten Stunde), ein
   Windsack am Start und in Worten, ob der Wind von vorne, seitlich oder von hinten kommt. Umschauen mit dem Finger, zoomen mit
   zwei Fingern, die Zeit mit dem Regler. Reine Anzeige: entscheiden tut die Pilotin oder der Pilot vor Ort. */
const PV = { sc: null, id: null, tok: 0, h: null, d: null, act: 0, sockAt: null, key: '', applying: false, again: false, eye: null, ready: false, clock: 0, wind: null, sockT: 0, arT: 0, fovT: 0, ar: null, t: 0 };
// Kamera wie eine Webcam auf einem Mast am Start: 6 m hinter dem Startpunkt, 12 m über Boden; so liegt der Starthang im Bild,
// ohne das Bild zu füllen. Nicht weiter hinten: dort stehen oft Bergstation, Beizli oder Hotel, und die Kamera stünde im Dach.
const PV_EYE = { back: 6, up: 12, hfov: 64 }, PV_IDLE = 120000;
/** Blickwinkel wie eine Webcam: rund 64° in der Breite. Hochkant (Handy) wird es enger (gut 40°, umschauen mit dem Finger),
    quer breiter (bis gut 80°). Zurück kommt der Winkel in der Höhe, den die Szene braucht. */
function pvFov(sc) {
  const c = sc?.canvas, r = c && c.clientHeight ? c.clientWidth / c.clientHeight : 0.6;
  return Math.min(80, Math.max(48, 2 * Math.atan(Math.tan(PV_EYE.hfov / 2 * D2R) / r) / D2R));
}
/** Welche Zeit: heute ohne Regler jetzt (live), sonst die Stunde vom Regler, aus dem Startplatz-Fenster oder die beste. */
function pvWhen(s) {
  const date = S.plan?.dates?.[S.day];
  if (PV.h == null && isToday()) return { live: true, iso: 'now', h: nowHourToday(), x: null, t: Date.now(), date };
  const x = PV.h ?? (S.site === s.id && num(S.hour) ? S.hour : s.days?.[S.day]?.best?.peak ?? 13), h = Math.min(20, Math.max(6, Math.round(x)));
  return { live: false, iso: filmIso(date, h), h, x, t: Date.parse(filmIso(date, Math.floor(x))) + (x % 1) * 3600e3, date };
}
/** Stundenwerte des Startplatzes (Details, falls geladen). */
function pvHour(s, h) {
  const det = S.detailData?.site?.id === s.id ? S.detailData : S.detail.get(`${S.level}:${s.id}`)?.data;
  return det?.days?.[S.day]?.hours?.find(x => x.h === h) || null;
}
/** Wo unten die Zahlen beginnen, als Anteil der Bildhöhe (mit Luft). Solange die Quelle des Winds noch fehlt, etwas
    mehr Luft: dann kommt noch eine Zeile dazu. */
function pvFloor(sc) {
  const c = sc?.canvas, u = $('#pvDlg .pv-ui');
  if (!c || !u || !c.clientHeight) return 0.74;
  const r = c.getBoundingClientRect(), top = u.getBoundingClientRect().top - r.top - (u.querySelector('.pv-src') ? 12 : 34);
  return Math.min(0.86, Math.max(0.58, top / r.height));
}
/** Kamera wie eine Webcam hinter dem Start; geneigt so, dass die Bergkette auf gut einem Drittel der Bildhöhe steht.
    Dazu der Platz für den Windsack: links im Bild, so nah wie möglich und ganz über den Zahlen. Auf steilen Starts neigt
    sich die Kamera dafür etwas mehr nach unten (höchstens 9°), sonst stünde der Windsack hinter den Zahlen. */
function pvEye(sc, s) {
  const face = skyFace(s), a = face * D2R, kLo = 111320 * Math.cos(s.lat * D2R), fov = pvFov(sc);
  const lat = s.lat - Math.cos(a) * PV_EYE.back / 111320, lon = s.lon - Math.sin(a) * PV_EYE.back / kLo;
  const g0 = sc.ground(lat, lon), g1 = sc.ground(s.lat, s.lon), gm = Math.max(num(g0) ? g0 : -1e9, num(g1) ? g1 : -1e9, -1e8) + PV_EYE.up;
  const alt = gm > -1e7 ? gm : s.alt + PV_EYE.up;
  let top = -40;
  for (let d = 250; d <= 32000; d *= 1.15) for (const dy of [-18, 0, 18]) {
    const b = (face + dy) * D2R, gh = sc.ground(lat + Math.cos(b) * d / 111320, lon + Math.sin(b) * d / kLo);
    if (num(gh)) top = Math.max(top, Math.atan2(gh - alt, d) / D2R);
  }
  const tv = Math.tan(fov / 2 * D2R), p0 = Math.min(4, Math.max(-24, top - Math.atan(0.3 * tv) / D2R));
  const c = sc.canvas, r = c?.clientHeight ? c.clientWidth / c.clientHeight : 0.6, hf = 2 * Math.atan(tv * r) / D2R, side = hf * 0.28;
  const sa = (face - side) * D2R, th = Math.atan((pvFloor(sc) - 0.5) * 2 * tv) / D2R;
  let sock = null;
  for (let d = 14; d <= 46; d += 4) {
    const la = lat + Math.cos(sa) * d / 111320, lo = lon + Math.sin(sa) * d / kLo, g = sc.ground(la, lo);
    if (!num(g)) continue;
    // Fuss des Windsacks genau auf der Kante über den Zahlen: so weit darf die Kamera höchstens nach oben schauen
    const need = th - Math.atan2(alt - g, d * Math.cos(side * D2R)) / D2R, extra = Math.max(0, p0 - need);
    const k = Math.min(extra, 9) + Math.max(0, extra - 9) * 4 + d * 0.12;   // lieber nah und gross, aber nicht um jeden Preis geneigt
    if (!sock || k < sock.k) sock = { la, lo, g, k, extra };
  }
  const pitch = sock ? Math.max(-28, p0 - Math.min(9, sock.extra)) : p0;
  return { lat, lon, alt, yaw: face, pitch, fov, fog: 26000, sock };
}
/** Station für den Wind am Start: frisch, nah und auf ähnlicher Höhe (eine Talstation misst den Talwind, nicht den am Start). */
function pvStation(s) {
  let best = null, bk = 1e9;
  for (const st of S.plan?.stations || []) {
    if (!num(st.wind) || !num(st.lat) || (st.age ?? 0) > 70 || Math.abs((st.alt ?? s.alt) - s.alt) > 600) continue;
    const km = haversineKm(s.lat, s.lon, st.lat, st.lon), k = km + Math.abs((st.alt ?? s.alt) - s.alt) / 180;
    if (km < 12 && k < bk) { bk = k; best = st; }
  }
  return best;
}
/** Wind am Start: jetzt gemessen (passende frische Station), sonst Prognose der Stunde, sonst Modell. */
function pvWind(s, w) {
  const hr = pvHour(s, w.h), st = w.live ? pvStation(s) : null;
  if (st) return { kmh: st.wind, gust: num(st.gust) ? st.gust : st.wind, from: st.dir ?? 0, src: `gemessen ${st.name}, vor ${st.age ?? 0} min`, hr: null };
  if (hr && num(hr.speed) && num(hr.dir)) return { kmh: hr.speed, gust: num(hr.gust) ? hr.gust : hr.speed, from: hr.dir, src: 'Prognose am Start', hr };
  const v = PV.d ? windAtAlt(PV.d, s.lat, s.lon, s.alt) : null;
  if (v) { const kmh = Math.hypot(v[0], v[1]); return { kmh, gust: kmh, from: (Math.atan2(-v[0], -v[1]) / D2R + 360) % 360, src: 'Modell am Start', hr: null }; }
  return null;
}
/** Wie der Wind zum Start steht (gleiche Regel wie im Unterricht): von vorne, Seitenwind links/rechts, Rückenwind, fast still. */
function pvRel(s, W) {
  const face = skyFace(s), as = (s.aspects || []).filter(num), rel = ((W.from - face + 540) % 360) - 180;
  const wd = W.hr && num(W.hr.wd) ? W.hr.wd : Math.min(...(as.length ? as : [face]).map(a => Math.abs(((W.from - a + 540) % 360) - 180)));
  const tail = (W.hr && (W.hr.tail || 0) > 3) || wd > 100, side = !tail && wd > 45, calm = W.kmh < 4;
  return { rel, calm, tail, side, t: calm ? 'Fast windstill' : tail ? 'Rückenwind' : side ? `Seitenwind von ${rel > 0 ? 'rechts' : 'links'}` : 'Wind von vorne', tone: calm || (!tail && !side) ? 'ok' : tail ? 'bad' : 'warn' };
}
function pvHudHtml(s, w) {
  const W = PV.wind = pvWind(s, w), hr = pvHour(s, w.h), i = num(w.h) ? w.h - S.plan.h0 : -1;
  const score = num(hr?.score) ? hr.score : s.days?.[S.day]?.scores?.[i] ?? null;
  const R = W ? pvRel(s, W) : null;
  const wind = W ? `<div class="pv-w ${R.tone}"><i class="pv-ar" id="pvAr" aria-hidden="true"><svg viewBox="0 0 24 24" width="22" height="22"><path d="M12 20.5V4.5M5.8 10.4 12 4.2l6.2 6.2" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"/></svg></i><b>${R.t}</b><span>${Math.round(W.kmh)} km/h aus ${dirLabel(W.from)}${W.gust >= W.kmh + 4 ? `, Böen ${Math.round(W.gust)}` : ''}</span></div>` : '<div class="pv-w"><b>Wind wird geladen …</b></div>';
  const base = num(hr?.cloudBase) ? `<span class="sky-n">Basis <b>${Math.round(hr.cloudBase / 50) * 50}</b> m${num(hr.cloudMargin) ? ` <small>${hr.cloudMargin >= 0 ? '+' : ''}${hr.cloudMargin} über Start</small>` : ''}</span>` : '';
  const th = num(hr?.thermalTop) && hr.thermalTop > s.alt + 100 ? `<span class="sky-n">Thermik bis <b>${Math.round(hr.thermalTop / 50) * 50}</b> m</span>` : '';
  return `${wind}<div class="pv-nums">${score != null ? `<span class="sky-sc s-${cls(score)}">${score}</span>` : ''}${base}${th}</div>${W ? `<p class="pv-src">${esc(W.src)}${R.tail ? '. Mit Rückenwind wird nicht gestartet.' : ''}</p>` : ''}`;
}
function pvStamp(s, w) {
  const el = $('#pvStamp');
  if (!el) return;
  const d = new Date(w.live ? Date.now() : w.t), day = d.toLocaleDateString('de-CH', { weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'Europe/Zurich' }), tm = d.toLocaleTimeString('de-CH', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Zurich' });
  el.innerHTML = `<b>${w.live ? '<i class="pv-dot" aria-hidden="true"></i>LIVE' : 'PROGNOSE'}</b><span>${esc(nmFull(s))} · ${s.alt} m</span><span>${esc(day)} · ${tm}</span>`;
}
function pvHud() {
  const s = siteById(PV.id), el = $('#pvHud');
  if (!s || !el) return;
  const w = pvWhen(s);
  el.innerHTML = pvHudHtml(s, w); pvStamp(s, w); PV.ar = null; pvArrow();
  const now = $('#pvNow'), sl = $('#pvHour'), t = $('#pvHourT'), x = w.live ? nowHourToday() + new Date().getMinutes() / 60 : w.x;
  if (now) { now.hidden = !isToday(); now.setAttribute('aria-pressed', String(w.live)); }
  if (sl && document.activeElement !== sl) sl.value = Math.min(20, Math.max(6, x));
  if (t) t.textContent = w.live ? new Date().toLocaleTimeString('de-CH', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Zurich' }) : filmClock(x);
}
/** Pfeil im Wind-Kärtchen: zeigt, wohin der Wind weht, so wie man gerade schaut (von vorne = auf einen zu). */
function pvArrow() {
  const sc = PV.sc, el = $('#pvAr');
  if (!sc || !el || !PV.wind) return;
  const d = Math.round(((PV.wind.from + 180 - sc.heading) % 360 + 360) % 360);
  if (PV.ar == null) PV.ar = d;
  const n = PV.ar + ((d - PV.ar % 360 + 540) % 360 - 180);  // stetig weiterdrehen, nie den langen Weg rundum
  if (n !== PV.ar || !el.style.getPropertyValue('--d')) { PV.ar = n; el.style.setProperty('--d', n + 'deg'); }
}
/** Windsack am Start (Dreiecke): Stange 5 m, Sack 3 m rot-weiss. Zeigt, wohin der Wind weht, hängt bei Flaute, flattert bei Böen. */
function pvSockTris(sc, base, W, t) {
  const out = [], ex = sc.ex, e = sc.sun?.elev ?? 30, day = Math.min(1, Math.max(0.07, (e + 6) / 16)), sunK = e > 0 ? 0.62 * Math.min(1, e / 8) : 0;
  const sd = sc._skyU?.d || [0, 1, 0], push = (p, c, k) => out.push(p[0], p[1], p[2], c[0] * k, c[1] * k, c[2] * k, 1);
  const ml = (sc._ml || 0) * 0.45, ld = sc._lightD || sd;   // nachts: Mondlicht
  const lit = n => 0.3 * day + 0.08 + sunK * Math.max(0, n[0] * sd[0] + n[1] * sd[1] + n[2] * sd[2]) + ml * Math.max(0, n[0] * ld[0] + n[1] * ld[1] + n[2] * ld[2]);
  const [bx, by, bz] = base, H = 5 * ex, grey = [0.62, 0.64, 0.66];
  for (const [dx, dz] of [[0.07, 0], [0, 0.07]]) {   // Stange: zwei gekreuzte schmale Flächen
    const a = [bx - dx, by, bz - dz], b = [bx + dx, by, bz + dz], c = [bx + dx, by + H, bz + dz], d = [bx - dx, by + H, bz - dz], k = lit([dz ? 1 : 0, 0, dx ? 1 : 0]) + 0.1;
    push(a, grey, k); push(b, grey, k); push(c, grey, k); push(a, grey, k); push(c, grey, k); push(d, grey, k);
  }
  const kmh = W ? W.kmh : 0, gust = W ? W.gust : 0, from = W ? W.from : 0, fill = Math.min(1, Math.max(0, (kmh - 2) / 16));
  const fl = noMotion() ? 0 : Math.sin(t * (2.1 + fill * 3.4)) * (1.5 + Math.min(10, gust - kmh) * 0.6) * D2R;
  const az = (from + 180) * D2R + fl, dr = (1 - fill) * 70 * D2R + (noMotion() ? 0 : Math.sin(t * 1.3) * (1 - fill) * 3 * D2R);
  const dir = [Math.sin(az) * Math.cos(dr), -Math.sin(dr), -Math.cos(az) * Math.cos(dr)];
  let u = [-dir[2], 0, dir[0]]; const ul = Math.hypot(u[0], u[2]) || 1; u = [u[0] / ul, 0, u[2] / ul];
  const v = [u[1] * dir[2] - u[2] * dir[1], u[2] * dir[0] - u[0] * dir[2], u[0] * dir[1] - u[1] * dir[0]];
  const top = [bx, by + H - 0.25 * ex, bz], L = 3, N = 10, rings = [];
  for (let i = 0; i <= 5; i++) {
    const f = i / 5, r = 0.38 - 0.24 * f, sag = (1 - fill) * f * f * 0.5, c = [top[0] + dir[0] * L * f, top[1] + (dir[1] * L * f - sag) * ex, top[2] + dir[2] * L * f], ring = [];
    for (let j = 0; j <= N; j++) { const q = j / N * 6.2832, n = [u[0] * Math.cos(q) + v[0] * Math.sin(q), u[1] * Math.cos(q) + v[1] * Math.sin(q), u[2] * Math.cos(q) + v[2] * Math.sin(q)]; ring.push({ p: [c[0] + n[0] * r, c[1] + n[1] * r * ex, c[2] + n[2] * r], n }); }
    rings.push(ring);
  }
  for (let i = 0; i < 5; i++) {
    const col = i % 2 ? [0.95, 0.94, 0.92] : [0.88, 0.2, 0.12];
    for (let j = 0; j < N; j++) {
      const a = rings[i][j], b = rings[i][j + 1], c = rings[i + 1][j + 1], d = rings[i + 1][j], k = lit(a.n) + 0.06;
      push(a.p, col, k); push(b.p, col, k); push(c.p, col, k); push(a.p, col, k); push(c.p, col, k); push(d.p, col, k);
    }
  }
  return out;
}
/** Wo der Windsack steht: den Platz sucht pvEye mit der Kamera aus. Der Fuss folgt dem Gelände, falls feinere Kacheln
    nachladen. */
function pvSockAt(sc, s) {
  const E = PV.eye;
  if (!E) return null;
  if (PV.sockAt?.eye !== E) PV.sockAt = E.sock ? { la: E.sock.la, lo: E.sock.lo, g: E.sock.g, eye: E } : { la: s.lat, lo: s.lon, g: s.alt, eye: E };
  const g = sc.ground(PV.sockAt.la, PV.sockAt.lo);
  if (num(g)) PV.sockAt.g = g;
  return PV.sockAt;
}
function pvSock(ts) {
  const sc = PV.sc, s = siteById(PV.id), at = sc && s ? pvSockAt(sc, s) : null;
  if (!at) return;
  sc.setTris('sock', pvSockTris(sc, sc.toLocal(at.la, at.lo, at.g), PV.wind, (ts || performance.now()) / 1000));
}
function pvShell(s) {
  const cam = '<path d="M4 8.5h3l1.6-2.2h6.8L17 8.5h3v10H4z" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round"/><circle cx="12" cy="13.3" r="3.2" fill="none" stroke="currentColor" stroke-width="1.9"/>';
  return `<div class="pv-wrap" tabindex="-1" autofocus><div class="pv-stage" id="pvStage"></div>
    <div class="pv-stamp" id="pvStamp" aria-live="off"></div>
    <div class="ff-top"><h2 id="pvT">Am Start: ${esc(nmFull(s))}</h2><button type="button" class="wc-chip pv-up" data-act="pvtop" data-id="${esc(s.id)}" title="Startplatz von oben in 3D">Von oben</button><button class="x-btn" type="button" data-act="pvclose" aria-label="Schliessen">×</button></div>
    <div class="ff-load" id="pvLoad"><svg viewBox="0 0 24 24" width="34" height="34" aria-hidden="true">${cam}</svg><p>Blick vom Start wird geladen …</p></div>
    <p class="pv-hint" id="pvHint" hidden>Ziehen schaut dich um</p>
    <div class="pv-ui"><div class="pv-hud" id="pvHud"></div>
      <div class="pv-time"><button type="button" class="wc-chip" data-act="pvnow" id="pvNow" aria-pressed="true">Jetzt</button><input id="pvHour" type="range" min="6" max="20" step="any" aria-label="Uhrzeit"><b id="pvHourT"></b></div></div></div>`;
}
async function pvOpen(id) {
  const s = siteById(id);
  if (!s || !S.plan || !num(s.lat)) return;
  if (!miniOk()) { toast('Dieses Gerät kann die 3D-Ansicht nicht darstellen.'); return; }
  pvEnd(); skyPark();                                      // nur eine grosse 3D-Welt im Grafikspeicher
  const tok = PV.tok; PV.id = s.id; PV.h = null; PV.ready = false;
  dlg('#pvDlg', pvShell(s)); setTimeout(miniWake, 0);
  pvHud();
  if (!pvHour(s, pvWhen(s).h)) loadDetail(s.id, { quiet: true }).then(() => { if (tok === PV.tok) pvHud(); }).catch(() => {});
  try {
    const g = await thermalGrid();
    if (tok !== PV.tok) return;
    const phone = innerWidth < 700, fa = skyFace(s) * D2R, ahead = 2000;
    const sc = PV.sc = new AFC3D.Scene($('#pvStage'), g, { look: true, lookFree: true, lookHold: 9000, twilight: true, ex: 1, fps: phone ? 30 : 45, weltWait: 4500, weltCap: phone ? 240 : 460 });
    sc.still = noMotion(); sc.calm = calmOn(); sc.cloudsOn = true; sc.glow = sc._glow = 0; sc.namesOn = false;
    sc.sky = { top: [0.19, 0.40, 0.74], bot: [0.70, 0.81, 0.92] };
    sc.setArea({ lat: s.lat + Math.cos(fa) * ahead / 111320, lon: s.lon + Math.sin(fa) * ahead / (111320 * Math.cos(s.lat * D2R)), radius: 10000, n: 161 });
    sc.setSnow(SNOW.data, new Date(pvWhen(s).t).getMonth());
    sc.clearing = { lat: s.lat, lon: s.lon, r: 55 };          // am Start selbst stehen keine Bäume (offene Startwiese, Windsack frei)
    sc.canvas.setAttribute('aria-label', `Blick vom Startplatz ${s.name} wie eine Webcam: Gelände, Licht, Wolken und Wind. Ziehen schaut dich um, zwei Finger zoomen.`);
    PV.eye = pvEye(sc, s); sc.setPov(PV.eye);
    const l = nearestLanding(s)?.l;
    sc._lvKeep = l && num(l.lat) ? [{ id: 'land', lat: l.lat, lon: l.lon, cls: 'top', yield: true, html: `<span class="v3d-pin land">L</span><span class="v3d-name">${esc(l.name)}</span>` }] : [];
    sc.setMarkers(sc._lvKeep);
    lv3Data(sc);                                              // Live-Piloten in der Luft
    sc.onFrame = ts => {
      if (ts - PV.fovT > 500) {                                 // Handy gedreht: Blickwinkel anpassen
        PV.fovT = ts; const fov = pvFov(sc);
        if (sc.pov && PV.eye && Math.abs(fov - PV.eye.fov) > 0.5) { PV.eye = pvEye(sc, s); sc.setPov(PV.eye); }
      }
      if (ts - PV.sockT > (noMotion() ? 1e9 : 66)) { PV.sockT = ts; pvSock(ts); }
      if (ts - PV.arT > 120) { PV.arT = ts; pvArrow(); }
      const lv = lv3Frame(sc, ts, liveOn() && !!pvWhen(s).live);
      return (!noMotion() || lv) && performance.now() - PV.act < PV_IDLE;   // zwei Minuten ohne Berührung: Bild steht still (spart Akku)
    };
    PV.act = performance.now();
    $('#pvDlg .pv-wrap')?.addEventListener('pointerdown', () => { PV.act = performance.now(); sc.invalidate(); }, { passive: true });
    const show = () => {
      if (PV.sc !== sc || PV.ready) return;
      PV.ready = true;
      PV.eye = pvEye(sc, s); sc.setPov(PV.eye);              // jetzt mit den genauen Höhen der echten Welt
      pvSock(); $('#pvLoad')?.classList.add('done');
      const nh = store.get('pvHint') || 0, hint = $('#pvHint');
      if (hint && nh < 3 && !noMotion()) { hint.hidden = false; store.set('pvHint', nh + 1); }
    };
    sc.onWelt = ok => { if (ok) setTimeout(show, 250); };
    if (!sc.W) setTimeout(show, 400);
    setTimeout(show, 6000);
    PV.clock = setInterval(() => { if (PV.sc !== sc) return; const w = pvWhen(s); pvStamp(s, w); if (w.live) pvApply(); }, 30000);
    await pvApply();
  } catch (e) { if (tok === PV.tok) { const el = $('#pvLoad'); if (el) el.innerHTML = `<p>Der Blick vom Start konnte nicht aufgebaut werden: ${esc(errTxt(e))}</p>`; } }
}
/** Licht, Wolken und Wind für die Zeit setzen. Das Licht sofort, Wolken und Wind bei neuer Stunde. */
async function pvApply() {
  const sc = PV.sc, s = siteById(PV.id);
  if (!sc || !s) return;
  const w = pvWhen(s), tok = PV.tok;
  sc.setSun(AFC3D.sunAt(w.live ? Date.now() : w.t, s.lat, s.lon));
  pvHud(); pvSock();
  const key = s.id + '|' + (w.live ? nowKey() : '') + '|' + w.iso;
  if (key === PV.key) return;
  if (PV.applying) { PV.again = true; return; }
  PV.applying = true;
  try {
    let d = null; try { d = await thermalData(w.iso); } catch { d = null; }
    if (tok !== PV.tok) return;
    PV.d = d; PV.key = key;
    const c = await lookClouds(w, d, s);
    if (tok !== PV.tok) return;
    sc.setClouds(c, noMotion() || !PV.ready ? 1 : 900);
    pvHud(); pvSock();
    sc.invalidate();
  } finally { PV.applying = false; if (PV.again && tok === PV.tok) { PV.again = false; pvApply(); } }
}
function pvScrub(v) {
  const s = siteById(PV.id);
  if (!PV.sc || !s) return;
  PV.h = Math.min(20, Math.max(6, v)); PV.act = performance.now();
  const w = pvWhen(s);
  PV.sc.setSun(AFC3D.sunAt(w.t, s.lat, s.lon));                     // Licht gleitet sofort mit
  const t = $('#pvHourT'); if (t) t.textContent = filmClock(PV.h);
  $('#pvNow')?.setAttribute('aria-pressed', 'false');
  clearTimeout(PV.t); PV.t = setTimeout(pvApply, 180);
}
function pvEnd() {
  PV.tok++; clearInterval(PV.clock); clearTimeout(PV.t);
  PV.sc?.destroy();
  Object.assign(PV, { sc: null, d: null, sockAt: null, key: '', applying: false, again: false, eye: null, ready: false, wind: null, ar: null });
}

/* ---- Live-Piloten in der 3D-Welt (Dezember 2026, Lars: «die Live-Piloten im Panorama»). Im Himmelsbild und im Blick vom
   Start fliegt jeder Pilot, den das OGN gerade meldet, als kleiner Schirm in seiner Farbe. Wer steigt, kreist (Thermik), wer
   gleitet, zieht geradeaus weiter; zwischen den Meldungen (alle 20 bis 30 s) rechnet AFC weich weiter und gleitet dann sanft
   zur neuen Meldung. Dahinter eine feine Spur, daneben das Steigen. Nur «jetzt», nie in einer Prognose-Stunde.
   Weit weg wird der Schirm grösser gezeichnet, als er ist (sonst wäre er unsichtbar klein); antippen zeigt Höhe und Steigen. */
const LV3_COL = [[0.97, 0.45, 0.12], [0.98, 0.80, 0.16], [0.88, 0.17, 0.24], [0.18, 0.56, 0.95], [0.52, 0.84, 0.24], [0.62, 0.32, 0.86]];
const LV3_R = 45, LV3_W = 2 * Math.PI / 24, LV3_TRAIL = 22;     // Kreis beim Thermikfliegen: 45 m, eine Runde in 24 s; Spur 22 s
/** Zustand je Szene: neue Meldungen übernehmen (weich von der gezeichneten Lage aus). */
function lv3Data(sc) {
  const st = sc._lv || (sc._lv = { m: new Map(), sig: '', drawT: 0, trT: 0 });
  const d = LIVE.data, now = Date.now(), seen = new Set();
  for (const p of d?.pilots || []) {
    if (!num(p.lat) || !num(p.alt)) continue;
    seen.add(p.k);
    let q = st.m.get(p.k);
    if (q && q.lat === p.lat && q.lon === p.lon && q.alt === p.alt) { q.p = p; continue; }   // dieselbe Meldung
    const t = now - (p.age || 0) * 1000;
    const from = q ? lv3Pos(q, now) : null, h = (p.k.charCodeAt(0) * 31 + p.k.charCodeAt(1) * 7 + p.k.charCodeAt(2)) | 0;
    const gs = num(p.gs) ? p.gs / 3.6 : 9, tr = (num(p.track) ? p.track : 0) * D2R, climb = num(p.climb) ? Math.max(-4, Math.min(6, p.climb)) : 0;
    q = { k: p.k, p, lat: p.lat, lon: p.lon, alt: p.alt, t, ve: Math.sin(tr) * gs, vn: Math.cos(tr) * gs, climb, circ: climb >= 0.4 && gs < 14,
      dir: h & 1 ? 1 : -1, ph: (h % 628) / 100, col: LV3_COL[Math.abs(h) % LV3_COL.length], from, fromT: now, ...lv3Drift(p) };
    st.m.set(p.k, q);
  }
  for (const k of [...st.m.keys()]) if (!seen.has(k)) st.m.delete(k);
  const sig = [...st.m.keys()].sort().join(',') + '|' + [...st.m.values()].map(q => q.p.climb).join(',');
  if (sig !== st.sig) { st.sig = sig; lv3Marks(sc); }
  sc.invalidate();
}
/** Abdrift beim Kreisen (m/s Ost, Nord): der Weg der echten Spur über die letzten gut zwei Minuten durch die Zeit.
    Wer im Wind kreist, wandert mit dem Wind; so bleibt der gerechnete Kreis nahe bei der nächsten Meldung. */
function lv3Drift(p) {
  const tp = Array.isArray(p.tr) ? p.tr : [], b = tp.at(-1), a = b && tp.find(x => x[3] - b[3] <= 150);
  if (!a || a[3] - b[3] < 50) return { de: 0, dn: 0 };
  const sec = a[3] - b[3], de = (b[1] - a[1]) * 111320 * Math.cos(b[0] * D2R) / sec, dn = (b[0] - a[0]) * 111320 / sec, v = Math.hypot(de, dn), k = v > 12 ? 12 / v : 1;
  return { de: de * k, dn: dn * k };
}
/** Lage eines Piloten zur Zeit now (ms): kreisend um die gemeldete Stelle (die mit dem Wind wandert) oder geradeaus weiter, höchstens 40 s weit gerechnet. */
function lv3Model(q, now) {
  const dt = Math.min(40, Math.max(-30, (now - q.t) / 1000)), kLo = 111320 * Math.cos(q.lat * D2R), alt = q.alt + q.climb * dt;   // vor der Meldung: zurückgerechnet (Spur)
  if (q.circ) {
    const a = q.ph + q.dir * LV3_W * (now / 1000), e = Math.cos(a) * LV3_R + q.de * dt, n = Math.sin(a) * LV3_R + q.dn * dt;
    return { lat: q.lat + n / 111320, lon: q.lon + e / kLo, alt, hd: (Math.atan2(-Math.sin(a) * q.dir, Math.cos(a) * q.dir) / D2R + 360) % 360, roll: 24 * q.dir };
  }
  return { lat: q.lat + q.vn * dt / 111320, lon: q.lon + q.ve * dt / kLo, alt, hd: (Math.atan2(q.ve, q.vn) / D2R + 360) % 360, roll: 0 };
}
function lv3Pos(q, now) {
  const m = lv3Model(q, now), f = q.from ? Math.min(1, (now - q.fromT) / 2600) : 1;
  if (f >= 1) { q.from = null; return m; }
  const e = f * f * (3 - 2 * f), F = q.from;
  return { lat: F.lat + (m.lat - F.lat) * e, lon: F.lon + (m.lon - F.lon) * e, alt: F.alt + (m.alt - F.alt) * e, hd: m.hd, roll: m.roll * e };
}
/** Beschriftung eines Piloten an die Lage setzen oder ausblenden (g null). */
function lv3Mark(sc, k, g, lift) {
  const m = sc.markers.find(x => x.id === 'lv:' + k);
  if (!m) return;
  if (!g) { if (!m.hide) { m.hide = true; sc.invalidate(); } return; }
  m.hide = false;
  sc.moveMarker(m.id, g.lat, g.lon, g.alt + lift);
}
/** Beschriftung je Pilot: das Steigen (antippen: mehr dazu). */
function lv3Marks(sc) {
  const st = sc._lv;
  if (!st) return;
  sc.setMarkers([...(sc._lvKeep || []), ...[...st.m.values()].map(q => ({ id: 'lv:' + q.k, lat: q.lat, lon: q.lon, alt: q.alt + 40, hide: true, cls: 'lv3', act: 'lv3', title: liveTip(q.p),
    html: `<span class="lv3-c lv-${liveCls(q.p.climb)}">${q.p.climb != null ? liveNum(q.p.climb) : q.p.kind === 'hg' ? 'Delta' : 'Schirm'}</span>` }))]);
}
/** Text zu einem Piloten (Karte und 3D). */
function liveTip(p) {
  return `${p.kind === 'hg' ? 'Delta' : 'Gleitschirm'} auf ${p.alt} m${p.agl != null ? ` (${p.agl} m über Grund)` : ''}${p.climb != null ? `, ${p.climb >= 0.3 ? 'steigt' : p.climb <= -0.3 ? 'sinkt' : 'hält die Höhe'} ${liveNum(p.climb)} m/s` : ''}, gemeldet vor ${p.age} s.`;
}
/** Schirm als Dreiecke: Kappe als Bogen, Leinen zu den Flügelenden, darunter der Pilot. span in m, px: Meter je Bildpunkt. */
function lv3Glider(out, sc, P, hd, roll, span, col, px) {
  const ex = sc.ex, e = sc.sun?.elev ?? 30, day = Math.min(1, Math.max(0.12, (e + 6) / 16)), sd = sc._skyU?.d || [0, 1, 0];
  const h = hd * D2R, f = [Math.sin(h), 0, -Math.cos(h)], r0 = [Math.cos(h), 0, Math.sin(h)], rl = roll * D2R;
  const u = [-r0[0] * Math.sin(rl), Math.cos(rl), -r0[2] * Math.sin(rl)], r = [r0[0] * Math.cos(rl), Math.sin(rl), r0[2] * Math.cos(rl)];
  const L = span * 0.58, R = span * 0.6, ch = span * 0.27, N = 9, A = 68 * D2R;
  // Punkt im Schirm (x quer, y hoch, z vorwärts, in m) in die Szene: nur die Höhe wird überhöht
  const w = (x, y, z) => [P[0] + r[0] * x + u[0] * y + f[0] * z, P[1] + (r[1] * x + u[1] * y) * ex, P[2] + r[2] * x + u[2] * y + f[2] * z];
  const at = (a, k) => w(R * Math.sin(a), L - R * 0.62 * (1 - Math.cos(a)), ch * (1 - 0.35 * (a / A) ** 2) * k);
  const lit = a => { const s0 = 0.62 * Math.sin(a), c0 = Math.cos(a), n = [r[0] * s0 + u[0] * c0, r[1] * s0 + u[1] * c0, r[2] * s0 + u[2] * c0], l = Math.max(0, (n[0] * sd[0] + n[1] * sd[1] + n[2] * sd[2]) / Math.hypot(...n)); return 0.34 + 0.12 * day + (e > 0 ? 0.62 * Math.min(1, e / 8) : 0) * l; };
  const push = (p, k) => out.push(p[0], p[1], p[2], Math.min(1, col[0] * k), Math.min(1, col[1] * k), Math.min(1, col[2] * k), 1);
  for (let i = 0; i < N; i++) {
    const a0 = -A + 2 * A * i / N, a1 = -A + 2 * A * (i + 1) / N, k = lit((a0 + a1) / 2) * (i % 2 ? 0.93 : 1);
    const p0 = at(a0, 0.65), p1 = at(a1, 0.65), p2 = at(a1, -0.35), p3 = at(a0, -0.35);
    push(p0, k); push(p1, k); push(p2, k); push(p0, k); push(p2, k); push(p3, k);
  }
  // Leinen: von den Flügelenden und der Mitte zum Piloten, fein und hell (von weitem sieht man sie kaum; dunkel wirken sie wie ein Fächer)
  const d = [0.16, 0.17, 0.2], ln = [0.42 + 0.3 * day, 0.44 + 0.3 * day, 0.5 + 0.3 * day], lw = Math.max(span * 0.0025, px * 0.42);
  for (const a of [-A * 0.97, -A * 0.4, A * 0.4, A * 0.97]) {
    const x = R * Math.sin(a), y = L - R * 0.62 * (1 - Math.cos(a)), t = w(x, y, 0), b0 = w(-lw, 0, 0), b1 = w(lw, 0, 0), t1 = w(x + lw * 2, y, 0);
    for (const p of [b0, b1, t1, b0, t1, t]) out.push(p[0], p[1], p[2], ln[0], ln[1], ln[2], 0.42);
  }
  // Pilot: kleiner dunkler Körper unter der Kappe
  const b = span * 0.075;
  const a1 = w(-b, -b * 1.2, 0), a2 = w(b, -b * 1.2, 0), a3 = w(b, b * 1.4, 0), a4 = w(-b, b * 1.4, 0);
  for (const p of [a1, a2, a3, a1, a3, a4]) out.push(p[0], p[1], p[2], d[0], d[1], d[2], 1);
}
/** Je Bild: Schirme weiterbewegen, Spur und Beschriftung nachführen. Gibt true zurück, solange sich etwas bewegt. */
function lv3Frame(sc, ts, on) {
  const st = sc._lv;
  if (!st || !on || !st.m.size) { if (st?.drawn) { sc.setTris('lv', null); sc.setLines('lvtr', null); for (const q of st.m.values()) lv3Mark(sc, q.k, null); st.drawn = false; st.lines = false; } return false; }
  const now = Date.now(), eye = sc._eye || sc.pov?.eye || [0, 0, 0], fov = (sc.pov?.fov || 50) * (sc.pov?.fz || 1), kpx = Math.tan(fov / 2 * D2R) / Math.max(100, sc.h / 2);
  const out = [], lines = [], trail = !sc.still && ts - st.trT > 140;
  if (trail) st.trT = ts;
  for (const q of st.m.values()) {
    const g = lv3Pos(q, now), P = sc.toLocal(g.lat, g.lon, g.alt), dist = Math.hypot(P[0] - eye[0], P[1] - eye[1], P[2] - eye[2]);
    if (Math.hypot(P[0], P[2]) > sc.R * 1.6 || dist > 30000) { lv3Mark(sc, q.k, null); continue; }
    const span = Math.max(11, 34 * dist * kpx);                    // mindestens 34 Bildpunkte breit
    lv3Glider(out, sc, P, g.hd, g.roll, span, q.col, dist * kpx);
    lv3Mark(sc, q.k, g, span * 0.8);                                 // Zahl knapp über der Kappe
    if (trail || !st.lines) {
      const pts = [], cols = [];
      for (let i = 0; i <= 20; i++) {
        const tt = now - i * LV3_TRAIL * 50, m = i ? lv3Model(q, tt) : g;
        pts.push([m.lat, m.lon, m.alt]); cols.push([1, 1, 1, 0.75 * (1 - i / 20) ** 1.3]);
      }
      lines.push({ pts, colors: cols, width: Math.max(2.2, Math.min(4, 2400 / dist)) });
    }
  }
  sc.setTris('lv', out.length ? out : null);
  if (trail || !st.lines) { sc.setLines('lvtr', lines.length ? lines : null); st.lines = true; }
  st.drawn = true;
  return !sc.still;
}

/* ---- Startplatz in 3D */
function v3dSiteBar() {
  return `<div class="v3d-chips" role="group" aria-label="Was im Gelände gezeigt wird">${v3dChip('v3dtog', 'wind', 'Wind', V3.wind)}${v3dChip('v3dtog', 'clouds', 'Wolken', V3.clouds)}${v3dChip('v3dtog', 'cables', 'Kabel', V3.cables)}${v3dLayerChips()}${V3.land ? v3dChip('v3dvolte', '', 'Landevolte', V3.volte) : ''}</div>
    <div class="v3d-time"><button type="button" class="film-btn" id="v3dPlay" data-act="v3dplay" aria-pressed="false" aria-label="Tag abspielen" title="Tag abspielen">${PLAY_SVG}</button><b id="v3dHourT">${V3.hour} Uhr</b><input id="v3dHour" type="range" min="6" max="20" step="any" value="${V3.hour}" aria-label="Uhrzeit in der 3D-Ansicht"></div>
    <p class="fine v3d-note" id="v3dNote"></p>`;
}
async function open3dSite(id) {
  const s = siteById(id);
  if (!s || !S.plan) return;
  if (!window.AFC3D?.supported()) { toast('Dieses Gerät kann die 3D-Ansicht nicht darstellen.'); return; }
  v3dEnd(); setTimeout(miniWake, 0);
  const tok = V3.tok, l = nearestLanding(s)?.l || null;
  const hour = Math.min(20, Math.max(6, S.site === id && num(S.hour) ? S.hour : W.hour));
  Object.assign(V3, { mode: 'site', site: s, land: l, hour, t: hour, layer: null });
  dlg('#v3dDlg', v3dShell(`${s.name} in 3D`, `${s.alt} m · ${dayName(S.day)} ${dayDate(S.day)}`, v3dSiteBar()));
  try {
    const g = await thermalGrid();
    if (tok !== V3.tok) return;
    const dL = l ? haversineKm(s.lat, s.lon, l.lat, l.lon) * 1000 : 0, R = Math.min(9000, Math.max(4500, dL + 1800));
    const dem = await v3dDem(g, { lat: s.lat, lon: s.lon, radius: R });
    if (tok !== V3.tok) return;
    const sc = v3dScene(g, { lat: s.lat, lon: s.lon, radius: R, dem });
    // Blick von vorne auf den Hang: Kamera steht dort, wohin der Startplatz schaut
    const face = num(s.aspects?.[0]) ? s.aspects[0] : 180, az = (face + 162) % 360;
    V3.home = { lat: s.lat, lon: s.lon, alt: sc.ground(s.lat, s.lon) - 250, az, el: 27, dist: R * 1.75 };
    sc.flyTo({ ...V3.home, az: az - 80, el: 60, dist: R * 2.5 }, 0);
    v3dCam(V3.home, 2600);
    sc.onFrame = v3dSiteFrame;
    v3dSiteMarkers(); v3dApply(); v3dCables();
  } catch (e) { if (tok === V3.tok) v3dFail('Die 3D-Ansicht konnte nicht aufgebaut werden: ' + errTxt(e)); }
}
/** Bewertung der Stunde aus den Details (wenn geladen), sonst der Score aus dem Plan. */
function v3dHourData() {
  const s = V3.site, det = S.detailData?.site?.id === s.id ? S.detailData : S.detail.get(`${S.level}:${s.id}`)?.data;
  const hr = det?.days?.[S.day]?.hours?.find(h => h.h === V3.hour) || null;
  V3.hr = hr;
  return { hr, score: hr?.score ?? siteById(s.id)?.days?.[S.day]?.scores?.[V3.hour - S.plan.h0] ?? null };
}
function v3dSiteMarkers() {
  const sc = V3.scene, s = V3.site, l = V3.land;
  if (!sc) return;
  const { score } = v3dHourData();
  const ms = [{ id: 'start', lat: s.lat, lon: s.lon, cls: 'top', html: `<span class="v3d-pin s-${cls(score)}">${num(score) ? score : ''}</span><span class="v3d-name">${esc(s.name)}</span>` }];
  if (l) ms.push({ id: 'land', lat: l.lat, lon: l.lon, cls: 'top', yield: true, html: `<span class="v3d-pin land">L</span><span class="v3d-name">${esc(l.name)}</span>` });
  for (const o of S.plan.sites) {
    if (o.id === s.id || o.blocked || !num(o.lat) || haversineKm(s.lat, s.lon, o.lat, o.lon) * 1000 > sc.R * 0.88) continue;
    ms.push({ id: o.id, lat: o.lat, lon: o.lon, act: 'site3d', cls: 'other', yield: true, title: o.name + ' in 3D ansehen', html: `<span class="v3d-dot s-${cls(o.days?.[S.day]?.best?.score)}"></span><span class="v3d-name sm">${esc(o.name)}</span>` });
  }
  if (V3.volte) { const p = V3.volte.pts[0]; ms.push({ id: 'gl', lat: p[0], lon: p[1], alt: p[2], air: true, center: true, cls: 'glider', html: GLIDER_DOT() }); }
  sc.setMarkers(ms);
  v3dPillars(S.plan.sites.filter(o => num(o.lat) && haversineKm(s.lat, s.lon, o.lat, o.lon) * 1000 < sc.R * 0.88));
}
/** Satellitenfilm in 3D: Knopf und Uhrzeit, nur mit der Ebene Satellit. */
function v3dSatBox() {
  if (V3.layer !== 'sat' || !(SAT.info?.frames?.length >= 2)) return '';
  return `<div class="v3d-box v3d-sat"><button type="button" class="film-btn" id="v3dSatBtn" data-act="v3dsat" aria-pressed="${!!V3.satPlay}" aria-label="Wolken der letzten 2 Stunden abspielen" title="Letzte 2 Stunden abspielen">${PLAY_SVG}</button><span id="v3dSatT">${V3.satPlay ? '' : `Satellit ${satClock(Date.parse(SAT.info.vis))} Uhr · letzte 2 h abspielen`}</span></div>`;
}
/** Die Wolken der letzten zwei Stunden ziehen über das Gelände, Sonne und Schatten mit der Zeit der Aufnahme. */
async function v3dSatFilm(on) {
  const sc = V3.scene, tok = V3.tok, setT = t => { const el = $('#v3dSatT'); if (el) el.textContent = t; };
  cancelAnimationFrame(V3.satRaf); V3.satRaf = 0;
  const was = V3.satPlay; V3.satPlay = false;
  if (!on || !sc) { $('#v3dSatBtn')?.setAttribute('aria-pressed', 'false'); if (was && sc && V3.layer === 'sat') v3dApply(); return; }
  if (V3.playing) await v3dPlay(false);
  $('#v3dSatBtn')?.classList.add('busy');
  let film;
  try { film = await satFilm((k, n) => setT(`Film lädt ${k} von ${n} Bildern`)); }
  catch (e) { $('#v3dSatBtn')?.classList.remove('busy'); setT('Satellitenfilm: ' + errTxt(e)); return; }
  const s = V3.mode === 'region' ? V3.reg : V3.site;
  if (tok !== V3.tok || V3.scene !== sc || V3.layer !== 'sat' || !s) return;
  // Höhe der Wolken je Stunde der Aufnahme (Analyse KENDA-CH1, sonst ICON-CH1)
  const c3 = new Map();
  for (const h of new Set(film.frames.map(f => f.iso.slice(0, 13)))) c3.set(h, await ichClouds(h + ':00:00Z'));
  const cs = [];
  let last = performance.now();
  for (const f of film.frames) {
    cs.push(cloudsSat({ cv: f.cv, key: f.key }, c3.get(f.iso.slice(0, 13)), V3.d, s.lat, s.lon));
    if (performance.now() - last > 40) { await new Promise(r => setTimeout(r, 0)); last = performance.now(); }
  }
  $('#v3dSatBtn')?.classList.remove('busy');
  if (tok !== V3.tok || V3.scene !== sc || V3.layer !== 'sat' || cs.some(c => !c)) return;
  const fr = film.frames, t0 = performance.now();
  V3.satPlay = true; V3.satC = true; sc.cloudsOn = true;
  $('#v3dSatBtn')?.setAttribute('aria-pressed', 'true');
  let cur = -1, sunT = 0, lbl = '';
  sc.setClouds(cs[0], noMotion() ? 1 : 900);
  const step = ts => {
    if (!V3.satPlay) return;
    if (tok !== V3.tok || V3.scene !== sc || V3.layer !== 'sat') { V3.satPlay = false; return; }
    const u = satFilmPos(fr.length, ts - t0), i = Math.floor(u), f = u - i, b = fr[i + 1] || fr[i];
    // jedes Bild gleitet in SAT_FILM_MS zum nächsten: die Wolken ziehen, statt zu springen
    if (i !== cur) { cur = i; sc.setClouds(cs[i + 1] || cs[i], noMotion() ? 1 : i + 1 < cs.length ? SAT_FILM_MS : 600); }
    const t = fr[i].t + f * (b.t - fr[i].t);
    if (ts - sunT > 130) { sunT = ts; sc.setSun(AFC3D.sunAt(t, s.lat, s.lon)); }
    const l = `Satellit ${satClock(t)} Uhr`;
    if (l !== lbl) { lbl = l; setT(l); }
    sc.invalidate();
    V3.satRaf = requestAnimationFrame(step);
  };
  V3.satRaf = requestAnimationFrame(step);
}
function v3dSiteHud(err = '') {
  const { hr, score } = v3dHourData(), el = $('#v3dHud');
  if (!el) return;
  el.innerHTML = `<div class="v3d-box">${num(score) ? `<span class="mini-pill s-${cls(score)}">${score}</span>` : ''}${hr ? `<span>Wind <b>${hr.speed ?? '–'}</b> km/h ${arrow(hr.dir)} ${dirLabel(hr.dir)}${num(hr.gust) ? ` · Böen <b>${hr.gust}</b>` : ''}</span>` : `<span>${V3.hour} Uhr</span>`}</div>${v3dSatBox()}${err ? `<div class="v3d-box warn" role="status">${esc(err)}</div>` : ''}`;
  const cab = V3.cables && V3.obstN != null ? (V3.obstN ? `${V3.obstN} Kabel und Seilbahnen im Ausschnitt (BAZL, nur meldepflichtige). ` : 'Keine erfassten Kabel im Ausschnitt (BAZL, nur meldepflichtige). ') : '';
  const cw = V3.clouds ? V3.scene?.clouds : null;
  const cld = cw ? `${cw.fog != null ? `Nebelmeer bis etwa ${Math.round(cw.fog / 50) * 50} m. ` : ''}${cw.deck ? `Wolkenbasis etwa ${Math.round(cw.base / 50) * 50} m. ` : ''}${V3.satC ? '' : V3.c3 ? 'Wolken aus MeteoSchweiz ICON-CH1: Basis, Dicke und Menge je Kilometer, die einzelnen Wolken sind angedeutet. ' : 'Höhe und Menge aus der Prognose, die einzelnen Wolken sind nur angedeutet. '}` : '';
  $('#v3dNote').textContent = `${V3.layer ? V3_LAYERS[V3.layer][1] + ' ' : ''}${V3.wind ? (V3.d?.measured ? `Wind jetzt: an ${V3.d.measured.stations.length} Messstationen angepasst, dazwischen geschätzt. ` : `${WN_NOTE()} `) : ''}${cld}${cab}${RELIEF_NOTE(V3.scene?.dem)}`;
  const m = V3.scene?.markers.find(x => x.id === 'start');
  if (m) V3.scene.moveMarker('start', V3.site.lat, V3.site.lon, null, `<span class="v3d-pin s-${cls(score)}">${num(score) ? score : ''}</span><span class="v3d-name">${esc(V3.site.name)}</span>`);
}
/** Sonne, Ebene und Wind für die gewählte Stunde. */
async function v3dApply() {
  const sc = V3.scene, tok = V3.tok, reg = V3.mode === 'region', s = reg ? V3.reg : V3.site, iso = nowMode() && V3.hour === nowHourToday() ? 'now' : filmIso(S.plan.dates[S.day], V3.hour);
  if (!sc || (V3.mode !== 'site' && !reg)) return;
  let d = null, err = '';
  const c3p = ichClouds(iso);
  try { d = await thermalData(iso); if (!d) err = 'Die Wetterdaten werden noch geladen, gleich nochmals versuchen.'; } catch (e) { err = 'Wind und Thermik für diese Stunde fehlen (' + errTxt(e) + ').'; }
  if (tok !== V3.tok || V3.scene !== sc) return;
  V3.d = d;
  if (!V3.playing && !V3.satPlay && !v3dBetween()) sc.setSun(d?.sunPos || AFC3D.sunAt(Date.parse(iso), s.lat, s.lon));
  let satC = null;
  if (V3.layer === 'sat') {
    // die Wolken schweben auf ihrer Höhe und werfen Schatten, statt flach auf dem Gelände zu liegen
    try { const st = await satClouds(false), c3n = await ichClouds(st.info?.vis || 'now'); satC = cloudsSat(st, c3n, d, s.lat, s.lon); if (satC && st.info?.vis && !V3.playing && !V3.satPlay) sc.setSun(AFC3D.sunAt(Date.parse(st.info.vis), s.lat, s.lon)); } catch (e) { err = 'Satellit: ' + errTxt(e); }
    if (tok !== V3.tok || V3.scene !== sc) return;
    sc.setOverlay(null);
  } else sc.setOverlay(d && V3.layer ? (d.img[V3.layer] ??= thermalImage(d, T.grid, V3.layer)) : null, noMotion() ? 1 : 450);
  sc.ovA = V3.wind && V3.layer === 'lee' ? 0.5 : 1;   // Lee-Fläche zarter, damit die Wirbel darauf sichtbar bleiben
  if (!reg) v3dHourData();
  const c3 = await c3p;
  if (tok !== V3.tok || V3.scene !== sc) return;
  V3.c3 = !!c3; V3.satC = !!satC;
  sc.cloudsOn = satC ? true : !!V3.clouds;
  if (!(V3.satPlay && satC)) sc.setClouds(satC || (c3 ? cloudsIch(c3, d, s.lat, s.lon) : cloudsFor(d, s.lat, s.lon, reg ? null : V3.hr?.cloudBase)), noMotion() ? 1 : V3.playing ? 1400 : 700);
  v3dWind(d);
  v3dThermals(d);
  v3dIch(iso, tok);
  if (reg) { v3dRegionMarkers(); v3dRegionHud(err); } else v3dSiteHud(err);
}
/* ---- Thermik zum Sehen: über den stärksten Stellen steigt ein Schlauch auf, vom Wind geneigt, bis zur Thermikobergrenze
   oder zur Wolkenbasis. Mit der Stunde wachsen und schrumpfen die Schläuche. Alles Schätzung, wie die Thermik-Ebene. */
function thermalSpots(sc, d) {
  const g = T.grid, R = sc.R, c = sc.c, dLa = R / 111320, dLo = R / sc.mLon;
  const x0 = Math.max(1, Math.floor((c.lon - dLo - g.lo0) / g.dlo)), x1 = Math.min(g.nx - 2, Math.ceil((c.lon + dLo - g.lo0) / g.dlo));
  const y0 = Math.max(1, Math.floor((c.lat - dLa - g.la0) / g.dla)), y1 = Math.min(g.ny - 2, Math.ceil((c.lat + dLa - g.la0) / g.dla));
  const st = Math.max(1, Math.ceil(Math.max(x1 - x0, y1 - y0) / 64)), cand = [];
  for (let y = y0; y <= y1; y += st) for (let x = x0; x <= x1; x += st) {
    const lat = g.la0 + y * g.dla, lon = g.lo0 + x * g.dlo;
    if (haversineKm(c.lat, c.lon, lat, lon) * 1000 > R * 0.86) continue;
    const t = thermalCell(d, g, y * g.nx + x, lat, lon);
    if (t.v >= 0.1 && num(t.top) && t.reach > 250) cand.push({ lat, lon, v: t.v, top: t.top, wstar: t.wstar });
  }
  cand.sort((a, b) => b.v - a.v);
  // nur was neben der besten Stelle besteht: an schwachen Tagen wenige, an starken viele Schläuche
  const out = [], sep = Math.max(650, R * 0.13), max = R > 12000 ? 14 : 10, vMin = (cand[0]?.v || 0) * 0.45;
  for (const p of cand) { if (out.length >= max || p.v < vMin) break; if (out.every(q => haversineKm(p.lat, p.lon, q.lat, q.lon) * 1000 > sep)) out.push(p); }
  return out;
}
function v3dThermals(d) {
  const sc = V3.scene;
  if (!sc) return;
  if (!d || V3.layer !== 'thermal') { sc.setTris('therm', null); sc.setLines('thermL', null); sc.setLines('thermC', null); sc.setStreaks('therm', null); V3.tsim = null; V3.thN = null; return; }
  const glowSpots = [];
  const spots = thermalSpots(sc, d), base = sc.clouds?.deck ? sc.clouds.base : null;
  const tris = [], lines = [], caps = [], col = [1, 0.66, 0.2];
  for (const [i, p] of spots.entries()) {
    const g0 = sc.ground(p.lat, p.lon), capped = num(base) && base < p.top, top = Math.max(g0 + 200, capped ? base : p.top), H = top - g0;
    const lv = windLevels(d, p.lat, p.lon), w = lv[1] || lv[0] || [0, 0], kmh = Math.hypot(w[0], w[1]);
    // der Wind neigt den Schlauch: je schwächer das Steigen, desto flacher
    const lean = Math.min(H * 0.7, kmh / 3.6 / Math.max(1.2, p.wstar || 1.5) * H * 0.55), lx = kmh > 0.5 ? w[0] / kmh * lean : 0, lz = kmh > 0.5 ? -w[1] / kmh * lean : 0;
    const r0 = Math.max(40, Math.min(300, sc.R * 0.011)) * (0.7 + 0.6 * p.v), r1 = r0 * 1.9;
    const A = sc.toLocal(p.lat, p.lon, g0), B = [A[0] + lx, top * sc.ex, A[2] + lz], a = 0.14 + 0.22 * p.v, n = 16;
    glowSpots.push({ A, lean: [lx, lz], H, climb: p.wstar || 1.5, v: p.v });
    if (window.AFCMotion) { const cp = []; for (let k = 0; k <= 20; k++) { const [la, lo] = sc.toGeo(B[0] + Math.cos(k / 20 * 2 * Math.PI) * r1, B[2] + Math.sin(k / 20 * 2 * Math.PI) * r1); cp.push([la, lo, top]); } caps.push({ pts: cp, color: capped ? [1, 1, 1, 0.9] : [1, 0.74, 0.3, 0.55], width: 1.8 }); continue; }
    const ring = (C, r, k) => [C[0] + Math.cos(k / n * 2 * Math.PI) * r, C[1], C[2] + Math.sin(k / n * 2 * Math.PI) * r];
    for (let k = 0; k < n; k++) {
      const a0 = ring(A, r0, k), a1 = ring(A, r0, k + 1), b0 = ring(B, r1, k), b1 = ring(B, r1, k + 1);
      tris.push(...b0, ...col, a, ...a0, ...col, a * 0.2, ...b1, ...col, a, ...b1, ...col, a, ...a0, ...col, a * 0.2, ...a1, ...col, a * 0.2);
    }
    // aufsteigende Fäden: zwei Wendeln im Schlauch, die nach oben fliessen
    const geo = (x, z) => sc.toGeo(x, z), turns = Math.max(1.2, H / 520), N = Math.round(18 * turns);
    for (let h = 0; h < 2; h++) {
      const pts = [], cols = [];
      for (let k = 0; k <= N; k++) {
        const t = k / N, ang = t * turns * 2 * Math.PI + h * Math.PI + i, r = (r0 + (r1 - r0) * t) * 0.72;
        const [la, lo] = geo(A[0] + lx * t + Math.cos(ang) * r, A[2] + lz * t + Math.sin(ang) * r);
        pts.push([la, lo, g0 + H * t]); cols.push([1, 0.82 - 0.1 * t, 0.42, (0.35 + 0.5 * p.v) * Math.min(1, t * 5) * Math.min(1, (1 - t) * 4 + 0.25)]);
      }
      lines.push({ pts, colors: cols, width: 2.6, speed: 0.3 + 0.16 * (p.wstar || 1.5), phase: i * 311 + h * 170 });
    }
    // Deckel: wo der Schlauch endet (weiss an der Wolkenbasis, sonst in der Farbe des Schlauchs)
    const cp = []; for (let k = 0; k <= 20; k++) { const [la, lo] = geo(B[0] + Math.cos(k / 20 * 2 * Math.PI) * r1, B[2] + Math.sin(k / 20 * 2 * Math.PI) * r1); cp.push([la, lo, top]); }
    caps.push({ pts: cp, color: capped ? [1, 1, 1, 0.9] : [1, 0.74, 0.3, 0.75], width: 2.2 });
  }
  V3.thN = spots.length;
  if (window.AFCMotion) {
    // Thermik als Glow-Säule: Teilchen kreisen nach oben, je stärker, desto heller und schneller
    V3.tsim = glowSpots.length ? AFCMotion.thermals(sc, glowSpots, { n: motionBudget(0.55), calm: calmOn(), glow: MO.glow }) : null;
    sc.setStreaks('therm', V3.tsim);
    sc.setTris('therm', null); sc.setLines('thermL', null); sc.setLines('thermC', caps, { bias: 0.001 });
    return;
  }
  sc.setTris('therm', tris);
  sc.setLines('thermL', lines, { flow: 520, alpha: 1, bias: 0.001 });
  sc.setLines('thermC', caps, { bias: 0.001 });
}
/* 3D: die Thermiksäule aus ICON-CH1 über jedem Startplatz im Bild (mit Ebene «Thermik»): warmer, nach oben
   verblassender Zylinder vom Start bis zur Obergrenze, an der Wolkenbasis ein weisser Ring mit Wolkendeckel. */
/* ---- Atmende Thermiksäulen: über jedem Startplatz wächst die Säule (MeteoSchweiz ICON-CH1) am Vormittag stufenlos in die Höhe
   und sinkt am Abend wieder zusammen; Lichtfäden steigen darin auf, schneller bei stärkerem Steigen. Zwischen den Stunden gemischt. */
const ICHD = new Map();
async function ichSeries(date) {
  const c = ICHD.get(date);
  if (c && Date.now() - c.at < 10 * 60000) return c.d;
  try {
    const r = await fetch(`/api/thermiksaeule?from=${encodeURIComponent(filmIso(date, 5))}&to=${encodeURIComponent(filmIso(date, 21))}`);
    const d = r.ok ? await r.json() : null;
    if (d?.series) { ICHD.set(date, { at: Date.now(), d }); if (ICHD.size > 4) ICHD.delete(ICHD.keys().next().value); }
    return d;
  } catch { return null; }
}
/** Säule eines Startplatzes zur Zeit t (ms) aus der Stundenreihe [[t, top, base, wstar]]: { top, capped, wstar } oder null.
    Fehlt die Thermik in einer der beiden Stunden, wächst die Säule vom Boden aus (oder sinkt dorthin zurück). */
function ichAt(rows, t, alt, g0) {
  if (!rows?.length) return null;
  let i = rows.findIndex(r => r[0] > t);
  if (i === 0) return null;
  if (i < 0) i = rows.length;
  const A = rows[i - 1], B = rows[i];
  const use = r => (r ? ichUse({ top: r[1], base: r[2], wstar: r[3] }, alt) : null);
  const ua = use(A), ub = B && B[0] - A[0] <= 2 * 3600000 ? use(B) : null;
  const f = ub || ua ? (B ? Math.max(0, Math.min(1, (t - A[0]) / (B[0] - A[0]))) : 0) : 0;
  if (!B && t - A[0] > 30 * 60000) return null;
  if (!ua && !ub) return null;
  // weich: Ein- und Ausschwingen statt linearer Knicke zur vollen Stunde
  const e = f * f * (3 - 2 * f), ga = Math.max(alt, g0);
  const top = (ua ? ua.top : ga) + ((ub ? ub.top : ga) - (ua ? ua.top : ga)) * e;
  const wstar = (ua?.wstar || 0) + ((ub?.wstar || 0) - (ua?.wstar || 0)) * e;
  return { top, wstar, capped: e < 0.5 ? !!ua?.capped : !!ub?.capped, fade: ua && ub ? 1 : ua ? 1 - e : e };
}
async function v3dIch(iso, tok) {
  const sc = V3.scene;
  if (!sc) return;
  if (V3.layer !== 'thermal') return v3dIchClear();
  const date = S.plan?.dates?.[S.day];
  const ser = date ? await ichSeries(date) : null;
  if (tok !== V3.tok || V3.scene !== sc || V3.layer !== 'thermal') return;
  if (ser?.series) { V3.ichSer = { date, s: ser.series }; return v3dIchT(); }
  // ohne Reihe: wie bisher je volle Stunde
  V3.ichSer = null;
  const d = await ichHour(iso);
  if (tok !== V3.tok || V3.scene !== sc) return;
  if (!d?.sites || V3.layer !== 'thermal') return v3dIchClear();
  ichDraw(sc, S.plan.sites.map(o => ({ o, u: ichUse(d.sites[o.id], o.alt) })));
}
function v3dIchClear() { const sc = V3.scene; sc?.setTris('ich', null); sc?.setLines('ichC', null); sc?.setLines('ichF', null); V3.ichN = 0; V3.ichSer = null; }
/** Säulen zur Zeit des Zeitreglers (V3.t, stufenlos), höchstens etwa zehnmal pro Sekunde neu gebaut. */
function v3dIchT(force = true) {
  const sc = V3.scene, ser = V3.ichSer;
  if (!sc || !ser || V3.layer !== 'thermal' || ser.date !== S.plan?.dates?.[S.day]) return;
  const now = performance.now();
  if (!force && now - (V3.ichT0 || 0) < 90) return;
  V3.ichT0 = now;
  const t = nowMode() && V3.hour === nowHourToday() && !V3.playing && Math.abs((V3.t ?? V3.hour) - V3.hour) < 0.02 ? Date.now() : Date.parse(filmIso(ser.date, Math.floor(V3.t ?? V3.hour))) + ((V3.t ?? V3.hour) % 1) * 3600000;
  ichDraw(sc, S.plan.sites.map(o => ({ o, u: num(o.lat) ? ichAt(ser.s[o.id], t, o.alt, sc.ground(o.lat, o.lon)) : null })));
}
function ichDraw(sc, list) {
  const c = sc.c, tris = [], rings = [], threads = [], col = [1, 0.62, 0.22], n = 24;
  for (const { o, u } of list) {
    if (!u || o.blocked || !num(o.lat) || haversineKm(c.lat, c.lon, o.lat, o.lon) * 1000 > sc.R * 0.88) continue;
    const g0 = Math.max(o.alt, sc.ground(o.lat, o.lon)), H = u.top - g0, fade = u.fade ?? 1;
    if (H < 25) continue;
    // die Säule wird mit dem Steigen etwas dicker und kräftiger: so «atmet» sie über den Tag
    const r = Math.max(70, Math.min(260, sc.R * 0.012)) * (0.8 + Math.min(0.6, u.wstar / 4)) * (0.6 + 0.4 * fade), A = sc.toLocal(o.lat, o.lon, g0), yT = u.top * sc.ex;
    const a0 = (0.24 + Math.min(0.22, u.wstar * 0.08)) * fade;
    const P = (k, y) => [A[0] + Math.cos(k / n * 2 * Math.PI) * r, y, A[2] + Math.sin(k / n * 2 * Math.PI) * r];
    for (let k = 0; k < n; k++) {
      const b0 = P(k, A[1]), b1 = P(k + 1, A[1]), t0 = P(k, yT), t1 = P(k + 1, yT);
      tris.push(...b0, ...col, a0, ...t0, ...col, a0 * 0.35, ...b1, ...col, a0, ...b1, ...col, a0, ...t0, ...col, a0 * 0.35, ...t1, ...col, a0 * 0.35);
      if (u.capped) { const m = [A[0], yT, A[2]]; tris.push(...m, 1, 1, 1, 0.55 * fade, ...t0, 1, 1, 1, 0.42 * fade, ...t1, 1, 1, 1, 0.42 * fade); }
    }
    const ring = []; for (let k = 0; k <= n; k++) { const q = P(k, yT), [la, lo] = sc.toGeo(q[0], q[2]); ring.push([la, lo, u.top]); }
    rings.push({ pts: ring, color: u.capped ? [1, 1, 1, 0.95 * fade] : [1, 0.7, 0.3, 0.85 * fade], width: 2.4 });
    // aufsteigende Lichtfäden: drei je Säule, Tempo nach dem Steigen (w*)
    for (let k = 0; k < 3; k++) {
      const q = P(k * 8 + 3, 0), qx = A[0] + (q[0] - A[0]) * 0.45, qz = A[2] + (q[2] - A[2]) * 0.45, [la, lo] = sc.toGeo(qx, qz);
      threads.push({ pts: [[la, lo, g0 + 10], [la, lo, g0 + H * 0.5], [la, lo, u.top - 10]], color: [1, 0.86, 0.6, 0.9 * fade], width: 2, speed: 0.35 + Math.min(1.2, u.wstar * 0.45), phase: k * 97 + (o.alt % 300) });
    }
  }
  V3.ichN = rings.length;
  sc.setTris('ich', tris.length ? tris : null);
  sc.setLines('ichC', rings.length ? rings : null, { bias: 0.001 });
  sc.setLines('ichF', threads.length ? threads : null, { bias: 0.001, flow: Math.max(160, sc.R * 0.02) });
  const nt = $('#v3dNote');
  if (nt && rings.length && !nt.textContent.includes('ICON-CH1')) nt.textContent += ' Säulen über den Startplätzen: Thermik bis zur Obergrenze oder Wolkenbasis (MeteoSchweiz ICON-CH1), stufenlos über den Tag.';
}
/** Windfäden: Stromlinien des Bodenwinds, dem Gelände entlang, als fliessende Linien 45 m über Grund. */
function windLines3d(sc, d) {
  const g = T.grid, R = sc.R, n = 12, lines = [], step = Math.max(170, R * 0.03), agl = Math.max(45, R * 0.004);
  let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    let x = (-1 + (i + 0.15 + 0.7 * rnd()) * 2 / n) * R, z = (-1 + (j + 0.15 + 0.7 * rnd()) * 2 / n) * R;
    const ph = rnd(), pts = []; let sum = 0;
    for (let k = 0; k < 15 && Math.hypot(x, z) < R * 0.93; k++) {
      const [lat, lon] = sc.toGeo(x, z), w = terrainFlow(windLevels(d, lat, lon)[0], g, lat, lon), v = w ? Math.hypot(w[0], w[1]) : 0;
      if (v < 1.5) break;
      pts.push([lat, lon, null]); sum += v;
      x += w[0] / v * step; z -= w[1] / v * step;
    }
    if (pts.length < 4) continue;
    const kmh = sum / pts.length;
    lines.push({ pts, agl, color: windColor(kmh), width: 2.4, speed: 0.1 + kmh * 0.0095, phase: ph * 2400 });
  }
  return lines;
}
/* ---- WindNinja (US Forest Service): Bodenwind im Gelände, für 16 Richtungen im Voraus gerechnet (tools/windninja.py, lib/wn.js).
   Je Zelle und Richtung ein Faktor und eine Ablenkung; zwischen den Richtungen weich gemischt, linear im Tempo der Prognose. */
const WN = { f: null, key: '', p: null };
const WN_NOTE = () => (WN.f && V3.scene && wnCovers(V3.scene.c.lat, V3.scene.c.lon, V3.scene.R * 0.5) ? 'Wind am Boden mit WindNinja im Gelände gerechnet (100 m).' : 'Wind am Boden folgt dem Gelände (Schätzung).');
function wnCovers(lat, lon, R) {
  const F = WN.f; if (!F) return false;
  const dLa = R / 111320, dLo = R / (111320 * Math.cos(lat * D2R));
  return lat - dLa >= F.la0 && lat + dLa <= F.la0 + (F.ny - 1) * F.dla && lon - dLo >= F.lo0 && lon + dLo <= F.lo0 + (F.nx - 1) * F.dlo;
}
function wnEnsure(lat, lon, R) {
  if (wnCovers(lat, lon, R)) return Promise.resolve(true);
  const dLa = R / 111320, dLo = R / (111320 * Math.cos(lat * D2R)), b = [lat - dLa, lon - dLo, lat + dLa, lon + dLo].map(v => v.toFixed(3)).join(',');
  if (WN.key === b && WN.p) return WN.p;
  WN.key = b;
  return (WN.p = fetch(`/api/wn?b=${b}&n=${R > 15000 ? 280 : 200}`).then(r => (r.ok ? r.arrayBuffer() : null)).then(buf => {
    if (!buf) return false;
    const hl = new DataView(buf).getUint32(0, true), h = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, hl)));
    h.u8 = new Uint8Array(buf, 4 + hl); h.i8 = new Int8Array(buf, 4 + hl); WN.f = h;
    return true;
  }).catch(() => false));
}
/** Bodenwind w = [u, v] km/h an einem Punkt nach WindNinja; null ausserhalb des gerechneten Gebiets. */
function wnFlow(w, lat, lon) {
  const F = WN.f;
  if (!F || !w) return null;
  const fx = (lon - F.lo0) / F.dlo, fy = (lat - F.la0) / F.dla;
  if (fx < 0 || fy < 0 || fx > F.nx - 1 || fy > F.ny - 1) return null;
  const s = Math.hypot(w[0], w[1]);
  if (s < 0.05) return w;
  const from = (Math.atan2(-w[0], -w[1]) / D2R + 360) % 360, dr = from / (360 / F.dirs), d0 = Math.floor(dr) % F.dirs, d1 = (d0 + 1) % F.dirs, t = dr - Math.floor(dr);
  const N = F.nx * F.ny, x0 = Math.min(F.nx - 2, Math.floor(fx)), y0 = Math.min(F.ny - 2, Math.floor(fy)), tx = fx - x0, ty = fy - y0, k = y0 * F.nx + x0;
  const bil = (A, o) => (A[o + k] * (1 - tx) + A[o + k + 1] * tx) * (1 - ty) + (A[o + k + F.nx] * (1 - tx) + A[o + k + F.nx + 1] * tx) * ty;
  const fA = bil(F.u8, d0 * 2 * N), fB = bil(F.u8, d1 * 2 * N), aA = bil(F.i8, d0 * 2 * N + N), aB = bil(F.i8, d1 * 2 * N + N);
  const sp = s * (fA + (fB - fA) * t) / F.fScale, to = (from + aA + (aB - aA) * t + 180) * D2R;
  return [Math.sin(to) * sp, Math.cos(to) * sp];
}
/** Wind für die Teilchen: Bodenwind im Gelände (WindNinja, sonst Schätzung) und Höhenwind (ca. 2000 m) an einem Punkt, in km/h. */
// WindNinja rechnet aus dem grossräumigen Wind (grobes Raster); ausserhalb seiner Gebiete fliesst der feine ICON-CH1-Wind dem Gelände entlang
const windSampler = d => (lat, lon) => { const lv = windLevels(d, lat, lon), g = wnFlow(windLevels(d, lat, lon, true)[0], lat, lon) || terrainFlow(lv[0], T.grid, lat, lon); return g ? { g, a: lv[1] || lv[0] } : null; };
/** Zwei Stunden weich gemischt (Zeitregler zwischen den vollen Stunden). */
const windSamplerMix = (a, b, f) => { const A = windSampler(a), B = windSampler(b); return (lat, lon) => { const p = A(lat, lon), q = B(lat, lon); if (!p || !q) return p || q; const m = (x, y) => [x[0] + (y[0] - x[0]) * f, x[1] + (y[1] - x[1]) * f]; return { g: m(p.g, q.g), a: m(p.a, q.a) }; }; };
/** 3D-Wind als feine Lichtfäden: viele Teilchen wie im Tunnel-Vorbild (ein Faden kostet wenig) */
const windBudget = (k = 1) => Math.round((innerWidth < 700 ? 26000 : 60000) * k);   // wird automatisch weniger, wenn das Gerät ruckelt
const motionBudget = (k = 1) => Math.round((innerWidth < 700 ? 4200 : 6500) * k);   // so viel, dass der Wind lebt, so wenig, dass die Karte erkennbar bleibt
/** Wind in 3D als leuchtender Partikelstrom (motion.js): Tempo und Farbe aus dem Modell, Lee-Wirbel hinter den Graten. */
function v3dWind(d) {
  const sc = V3.scene;
  if (!sc) return;
  sc.setLines('wind', null);
  if (!V3.wind || !d || !window.AFCMotion) { sc.setStreaks('wind', null); V3.wsim = null; return; }
  if (V3.wsim && sc.streaks.get('wind')?.sim === V3.wsim) { V3.wsim.leeLight = V3.layer === 'lee'; if (!v3dBetween()) V3.wsim.setField(windSampler(d)); sc.invalidate(); return; }
  V3.wsim = AFCMotion.wind(sc, windSampler(d), { n: windBudget(), calm: calmOn(), glow: MO.glow });
  V3.wsim.leeLight = V3.layer === 'lee';
  sc.setStreaks('wind', V3.wsim);
  // WindNinja-Feld nachladen; sobald es da ist, fliessen die Teilchen im gerechneten Geländewind
  if (!wnCovers(sc.c.lat, sc.c.lon, sc.R)) wnEnsure(sc.c.lat, sc.c.lon, sc.R).then(ok => { if (ok && V3.scene === sc && V3.wsim && V3.d) { V3.wsim.setField(windSampler(V3.d)); sc.invalidate(); } });
}
/** Kabel, Seilbahnen und hohe Hindernisse des BAZL im Ausschnitt. */
async function v3dCables() {
  const sc = V3.scene, tok = V3.tok;
  if (!sc) return;
  const clear = () => { for (const k of ['cabH', 'cab', 'rope', 'obpt']) sc.setLines(k, null); };
  if (!V3.cables) return clear();
  if (!V3.obst) {
    const dLa = sc.R / 111320, dLo = sc.R / sc.mLon, c = sc.c;
    try {
      const r = await fetch('/api/obstacles?b=' + [c.lat - dLa, c.lon - dLo, c.lat + dLa, c.lon + dLo].map(v => v.toFixed(3)).join(','));
      const j = await r.json().catch(() => ({}));
      if (tok !== V3.tok) return;
      if (r.status === 202) { setTimeout(() => { if (tok === V3.tok) v3dCables(); }, 8000); return; }
      if (!r.ok) throw new Error(j.error || 'HTTP ' + r.status);
      V3.obst = j.items || [];
    } catch { V3.obstN = null; return; }
  }
  const inside = p => haversineKm(sc.c.lat, sc.c.lon, p[0], p[1]) * 1000 < sc.R * 0.96;
  const wire = [], rope = [], halo = [], pole = [];
  let n = 0;
  for (const it of V3.obst) {
    if (it.k === 'pt') { const p = it.g?.[0]?.[0]; if (p && inside(p) && num(it.h)) { const h0 = sc.ground(p[0], p[1]); pole.push({ pts: [[p[0], p[1], h0], [p[0], p[1], h0 + Math.max(25, it.h)]], color: '#ff453a', width: 3 }); } continue; }
    let any = false;
    for (const ln of it.g || []) {
      // nur Abschnitte ganz im Ausschnitt, sonst hingen Linien neben der Reliefscheibe in der Luft
      let run = [];
      const flush = () => { if (run.length > 1) { any = true; halo.push({ pts: run, agl: 14, color: [1, 1, 1, 0.85], width: it.k === 'rope' ? 5.5 : 4.5 }); (it.k === 'rope' ? rope : wire).push({ pts: run, agl: 14, color: it.k === 'rope' ? '#b36bff' : '#ff453a', width: it.k === 'rope' ? 3 : 2.4 }); } run = []; };
      for (const p of ln) { if (inside(p)) run.push([p[0], p[1], null]); else flush(); }
      flush();
    }
    if (any) n++;
  }
  V3.obstN = n;
  sc.setLines('cabH', halo, { xray: true, bias: 0.0008 });
  sc.setLines('cab', wire, { xray: true, dash: 70, bias: 0.001 });
  sc.setLines('rope', rope, { xray: true, bias: 0.001 });
  sc.setLines('obpt', pole, { xray: true });
  if (V3.mode === 'site') v3dSiteHud();
}
/** Landevolte am Landeplatz im Gelände: Gegenanflug, Queranflug, Endanflug, mit Wind und einem Schirm, der sie abfliegt. */
async function v3dVolte(on) {
  const sc = V3.scene, l = V3.land, tok = V3.tok;
  if (!sc || !l) return;
  if (on && !landObst(l) && LAND_OB.get(l.id) instanceof Promise) { await LAND_OB.get(l.id); if (tok !== V3.tok || V3.scene !== sc) return; }
  const card = $('#v3dCard');
  if (!on) {
    V3.volte = null; sc.setPov(null); sc.canvas.classList.remove('cut'); $('#v3dStage')?.classList.remove('pov');
    for (const k of ['volte', 'volteF', 'volteW']) sc.setLines(k, null);
    sc.setTris('volteC', null); card.hidden = true;
    v3dSiteMarkers(); v3dCam(V3.home, 1500);
    return;
  }
  const wind = landWind(l, V3.hr), v = volteFor(l, wind);
  if (v.h == null) { toast('Für die Volte fehlt eine Windangabe. Du kannst sie beim Landeplatz selbst eintragen.'); return; }
  const mLo = 111320 * Math.cos(l.lat * D2R), go = (p, deg, m) => [p[0] + Math.cos(deg * D2R) * m / 111320, p[1] + Math.sin(deg * D2R) * m / mLo];
  const T0 = [l.lat, l.lon], P2 = go(T0, v.h + 180, 200), P1 = go(P2, v.side === 'R' ? v.h + 90 : v.h - 90, 160), P0 = go(P1, v.h, 280);
  const g0 = sc.ground(l.lat, l.lon), at = (p, agl) => [p[0], p[1], Math.max(sc.ground(p[0], p[1]), g0) + agl];
  const pts = [at(P0, 170), at(P1, 105), at(P2, 55), at(T0, 3)];
  sc.setLines('volte', [{ pts: pts.slice(0, 3), color: '#ffffff', width: 5 }], { dash: 34, xray: true });
  sc.setLines('volteF', [{ pts: pts.slice(2), color: '#35d07f', width: 6 }], { xray: true });
  sc.setTris('volteC', V3.volte?.pov ? null : sc.curtain(pts, '#ffffff', 0.2, 0.02));
  if (wind) {
    // drei Windfäden über dem Platz: zeigen, wohin der Wind weht
    const side = d => go(T0, wind.dir + 90, d);
    sc.setLines('volteW', [-130, 0, 130].map((d, i) => ({ pts: [go(side(d), wind.dir, 330), side(d), go(side(d), wind.dir + 180, 330)].map(p => at(p, 30)), color: '#4aa8ff', width: 3, speed: 0.55, phase: i * 220 })), { flow: 660, xray: true });
  } else sc.setLines('volteW', null);
  const len = [0]; for (let i = 1; i < pts.length; i++) len.push(len[i - 1] + haversineKm(pts[i - 1][0], pts[i - 1][1], pts[i][0], pts[i][1]) * 1000);
  V3.volte = { pts, len, t0: performance.now(), pov: !!V3.volte?.pov, yaw: null };
  const off = v.mine && wind ? Math.abs(((wind.dir - v.mine.dir) % 360 + 540) % 360 - 180) : null;
  card.innerHTML = `<b>Volte ${v.side === 'R' ? 'rechts' : 'links'}, Endanflug nach ${dirLabel(v.h)}</b>
    <p class="fine">${v.mine ? 'Deine Angabe.' : `Vorschlag gegen den Wind${v.R ? `, Seite nach Platzregel bei ${v.tal ? 'Talwind' : 'Bergwind'}` : v.ob ? ', Seite nach den Kabeln, Platzregeln vor Ort prüfen' : ', Seite und Hindernisse vor Ort klären'}.`}${wind ? ` Blau: Wind aus ${dirLabel(wind.dir)} (${esc(wind.src)}).` : ''} Grün ist der Endanflug.</p>
    ${noMotion() ? '' : `<button type="button" class="v3d-chip v3d-vpov" data-act="v3dvpov" aria-pressed="${!!V3.volte.pov}">Aus Pilotensicht anfliegen</button>`}
    ${volteCabText(v)}
    ${off != null && off > 100 ? '<p class="volte-warn" role="alert">Rückenwind auf deinem Endanflug. Anders einteilen.</p>' : ''}${(l.notes || []).slice(0, 1).map(n => `<p class="volte-warn">${esc(n)}</p>`).join('')}`;
  card.hidden = false;
  v3dSiteMarkers();
  v3dCam({ lat: (P1[0] + T0[0]) / 2, lon: (P1[1] + T0[1]) / 2, alt: g0 + 60, az: (v.h + (v.side === 'R' ? -38 : 38) + 360) % 360, el: 40, dist: Math.max(1150, sc.R * 0.125) }, 1700);
}
function v3dSiteFrame(ts, dt) {
  const sc = V3.scene;
  let busy = false;
  const reg = V3.mode === 'region';
  if (V3.playing) {
    V3.t = Math.min(20, V3.t + dt / (reg ? 2600 : 1500));
    if (reg && V3.tour && !sc.flying) {
      // Überflug: die Kamera wandert mit der Sonne von Südosten nach Südwesten, so liegen die besonnten Hänge im Blick
      const u = (V3.t - 6) / 14, c = sc.cam, q = Math.min(1, dt / 900);
      c.az = lerpDeg(c.az, -62 + 124 * u, q); c.el += (36 - 7 * Math.sin(Math.PI * u) - c.el) * q; c.dist *= Math.pow(sc.R * (1.85 - 0.3 * Math.sin(Math.PI * u)) / c.dist, q);
    }
    const h = Math.min(19, Math.floor(V3.t)), f = V3.t - h, a = FILM.frames?.[h - FILM.H0], b = FILM.frames?.[h + 1 - FILM.H0];
    if (a && b && ts - V3.shT > 130) { V3.shT = ts; sc.setSun({ elev: a.sunPos.elev + (b.sunPos.elev - a.sunPos.elev) * f, az: lerpDeg(a.sunPos.az, b.sunPos.az, f) }); }
    $('#v3dHourT').textContent = filmClock(V3.t) + ' Uhr'; $('#v3dHour').value = V3.t;
    v3dIchT(false);
    const hh = Math.round(V3.t);
    if (hh !== V3.hour) { V3.hour = hh; v3dApply(); }
    if (V3.t >= 20) v3dPlay(false); else busy = true;
  }
  const vo = V3.volte;
  if (vo && !noMotion()) {
    // Schirm fliegt die Volte in 9 s ab, hält kurz am Boden und beginnt neu
    const T = vo.pov ? 16000 : 9000, ph = (performance.now() - vo.t0) % (T + 1500), u = Math.min(1, ph / T) * vo.len[3];
    let i = 1; while (i < 3 && vo.len[i] < u) i++;
    const k = (u - vo.len[i - 1]) / Math.max(1, vo.len[i] - vo.len[i - 1]), a = vo.pts[i - 1], b = vo.pts[i];
    const p = [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k + (vo.pov ? 2 : 0)];
    if (vo.pov) {
      // Blick entlang des Schenkels, in den Kurven weich mitgedreht; vor dem Neubeginn kurz abblenden
      const brg = (Math.atan2((b[1] - a[1]) * sc.mLon, (b[0] - a[0]) * 111320) / D2R + 360) % 360;
      vo.yaw = vo.yaw == null || ph < (vo.ph ?? 0) ? brg : lerpDeg(vo.yaw, brg, 1 - Math.exp(-dt / 420));
      sc.setPov({ lat: p[0], lon: p[1], alt: p[2], yaw: vo.yaw, pitch: -4 - 8 * Math.min(1, (p[2] - vo.pts[3][2]) / 60) });   // kurz vor dem Boden hebt sich der Blick
      sc.canvas.classList.toggle('cut', ph > T + 1180);
    }
    vo.ph = ph;
    sc.moveMarker('gl', p[0], p[1], p[2]);
    busy = true;
  }
  return busy;
}
/** Zeitregler stufenlos (Scroll = Zeit): Sonne, Schatten und Windströmung gleiten zwischen den Stunden, Thermik und Wolken je volle Stunde. */
/** Steht der Zeitregler zwischen zwei vollen Stunden (und der Tagesfilm ist geladen), mischt v3dScrub Sonne und Wind; v3dApply springt dann nicht zurück. */
function v3dBetween() { const date = S.plan?.dates?.[S.day]; return Math.abs((V3.t ?? V3.hour) - V3.hour) > 0.02 && !!FILM.frames && FILM.date === date; }
function v3dScrub(t) {
  const sc = V3.scene;
  if (!sc || (V3.mode !== 'site' && V3.mode !== 'region')) return;
  V3.t = Math.min(20, Math.max(6, t));
  const sl = $('#v3dHour'); if (sl && Math.abs(Number(sl.value) - V3.t) > 0.01) sl.value = V3.t;
  $('#v3dHourT').textContent = filmClock(V3.t) + ' Uhr';
  const date = S.plan?.dates?.[S.day], fr = FILM.frames && FILM.date === date ? FILM.frames : null;
  if (!fr) { if (!V3.filmReq && date) V3.filmReq = filmLoad().catch(() => {}).finally(() => { V3.filmReq = null; }); }
  else {
    const h = Math.min(19, Math.floor(V3.t)), f = V3.t - h, a = fr[h - FILM.H0], b = fr[h + 1 - FILM.H0];
    if (a && b) {
      sc.setSun({ elev: a.sunPos.elev + (b.sunPos.elev - a.sunPos.elev) * f, az: lerpDeg(a.sunPos.az, b.sunPos.az, f) });
      const now = performance.now();
      if (V3.wsim && now - (V3.wT || 0) > 110) { V3.wT = now; V3.wsim.setField(windSamplerMix(a, b, f)); }
    }
  }
  v3dIchT(false);
  const hh = Math.round(V3.t);
  if (hh !== V3.hour) { V3.hour = hh; clearTimeout(V3.scrubT); V3.scrubT = setTimeout(v3dApply, 90); }
  sc.invalidate();
}
async function v3dPlay(on) {
  const sc = V3.scene, btn = $('#v3dPlay'), sl = $('#v3dHour');
  if (!sc || (V3.mode !== 'site' && V3.mode !== 'region') || !btn) return;
  if (!on) {
    V3.playing = false; V3.hour = Math.min(20, Math.max(6, Math.round(V3.t))); V3.t = V3.hour;
    btn.setAttribute('aria-pressed', 'false'); btn.classList.remove('busy'); sl.step = 'any'; sl.value = V3.hour; $('#v3dHourT').textContent = V3.hour + ' Uhr';
    return v3dApply();
  }
  if (V3.satPlay) v3dSatFilm(false);
  const tok = V3.tok;
  btn.classList.add('busy');
  try { await filmLoad(); } catch (e) { if (tok === V3.tok) { btn.classList.remove('busy'); toast('Tag abspielen: ' + errTxt(e)); } return; }
  if (tok !== V3.tok) return;
  // Bilder der gewählten Ebene für alle Stunden vorab rechnen, damit der Tag ohne Ruckeln läuft
  if (V3.layer && FILM.frames) {
    let last = performance.now();
    for (const d of new Set(FILM.frames)) {
      d.img[V3.layer] ??= thermalImage(d, T.grid, V3.layer);
      if (performance.now() - last > 40) { await new Promise(r => setTimeout(r, 0)); last = performance.now(); if (tok !== V3.tok) return; }
    }
  }
  btn.classList.remove('busy'); btn.setAttribute('aria-pressed', 'true'); sl.step = 'any';
  if (V3.t >= 19.9) V3.t = FILM.H0;
  V3.playing = true; V3.shT = 0; sc.invalidate();
}

/* ---- Tagesfilm in 3D: Überflug über die Region; Sonne und Schatten, Wolken, Wind und Thermik laufen durch den Tag */
function v3dRegionBar() {
  return `<div class="v3d-chips" role="group" aria-label="Was im Gelände gezeigt wird">${v3dChip('v3dtog', 'wind', 'Wind', V3.wind)}${v3dChip('v3dtog', 'clouds', 'Wolken', V3.clouds)}${v3dLayerChips()}${v3dChip('v3dtour', '', 'Überflug', V3.tour)}</div>
    <div class="v3d-time"><button type="button" class="film-btn" id="v3dPlay" data-act="v3dplay" aria-pressed="false" aria-label="Tag abspielen" title="Tag abspielen">${PLAY_SVG}</button><b id="v3dHourT">${V3.hour} Uhr</b><input id="v3dHour" type="range" min="6" max="20" step="any" value="${V3.hour}" aria-label="Uhrzeit im Tagesfilm"></div>
    <p class="fine v3d-note" id="v3dNote"></p>`;
}
async function open3dRegion() {
  if (!S.plan) return;
  if (!window.AFC3D?.supported()) { toast('Dieses Gerät kann die 3D-Ansicht nicht darstellen.'); return; }
  if (FILM.playing || FILM.busy) filmStop();
  v3dEnd();
  const tok = V3.tok, all = S.plan.sites.filter(x => !x.blocked && num(x.lat) && num(x.lon)), fav = all.filter(x => S.fav.has(x.id)), pts = fav.length ? fav : all;
  if (!pts.length) { toast('Für den Tagesfilm fehlen Startplätze.'); return; }
  Object.assign(V3, { mode: 'region', site: null, land: null, hour: 9, t: 9, layer: 'thermal', tour: true });
  dlg('#v3dDlg', v3dShell('Tagesfilm in 3D', `${dayName(S.day)} ${dayDate(S.day)} · ${fav.length ? 'rund um deine Startplätze' : 'Berner Oberland'}`, v3dRegionBar()));
  try {
    const g = await thermalGrid();
    if (tok !== V3.tok) return;
    // Ausschnitt um die gewählten Startplätze: mindestens 13 km, höchstens so weit das Geländeraster reicht
    const la = pts.map(x => x.lat), lo = pts.map(x => x.lon), kLo = 111.32 * Math.cos(46.6 * D2R);
    const n0 = g.la0 + 0.03, n1 = g.la0 + (g.ny - 1) * g.dla - 0.03, e0 = g.lo0 + 0.04, e1 = g.lo0 + (g.nx - 1) * g.dlo - 0.04;
    let lat = (Math.min(...la) + Math.max(...la)) / 2, lon = (Math.min(...lo) + Math.max(...lo)) / 2;
    lat = Math.min(n1 - 13 / 111.32, Math.max(n0 + 13 / 111.32, lat)); lon = Math.min(e1 - 13 / kLo, Math.max(e0 + 13 / kLo, lon));
    const ext = Math.max(...pts.map(x => haversineKm(lat, lon, x.lat, x.lon))), room = Math.min((lat - n0) * 111.32, (n1 - lat) * 111.32, (lon - e0) * kLo, (e1 - lon) * kLo);
    const R = Math.round(Math.min(room, 38, Math.max(13, ext * 1.25 + 5)) * 1000);
    V3.reg = { lat, lon, sites: all.filter(x => haversineKm(lat, lon, x.lat, x.lon) * 1000 < R * 0.9) };
    const dem = await v3dDem(g, { lat, lon, radius: R });
    if (tok !== V3.tok) return;
    const sc = v3dScene(g, { lat, lon, radius: R, dem, n: dem ? undefined : 281 });
    V3.home = { lat, lon, alt: sc.ground(lat, lon), az: -62 + 124 * (V3.t - 6) / 14, el: 34, dist: R * 1.8 };
    sc.flyTo({ ...V3.home, el: 62, dist: R * 2.7 }, 0);
    v3dCam(V3.home, 2400);
    sc.onFrame = v3dSiteFrame;
    // selber drehen oder zoomen beendet den Überflug; der Film läuft weiter
    sc.onUser = () => { if (!V3.tour) return; V3.tour = false; $('#v3dBar [data-act="v3dtour"]')?.setAttribute('aria-pressed', 'false'); };
    await v3dApply();
    if (tok === V3.tok && !noMotion()) v3dPlay(true);
  } catch (e) { if (tok === V3.tok) v3dFail('Der Tagesfilm konnte nicht aufgebaut werden: ' + errTxt(e)); }
}
/* ---- Karte kippt in 3D: derselbe Ort, derselbe Ausschnitt. Die Karte neigt sich, das Gelände übernimmt aus demselben
   Blickwinkel und dreht dann weich in die Schrägsicht; beim Schliessen geht es denselben Weg zurück. */
function mapTilt(on) {
  const el = M.map?.getContainer();
  if (el) el.classList.toggle('tilted', !!on && !noMotion());
  if (!on) { mapMsg(''); $('#v3dDlg')?.classList.remove('tilt-in', 'tilt-show'); }
}
async function open3dMap() {
  if (!S.plan || !M.map) return open3dRegion();
  if (!window.AFC3D?.supported()) { toast('Dieses Gerät kann die 3D-Ansicht nicht darstellen.'); return; }
  if (FILM.playing || FILM.busy) filmStop();
  v3dEnd();
  const tok = V3.tok, dl = $('#v3dDlg'), still = noMotion(), t0 = performance.now();
  const c = M.map.getCenter(), b = M.map.getBounds(), kLo = 111320 * Math.cos(c.lat * D2R);
  const Wm = Math.abs(b.getEast() - b.getWest()) * kLo, Hm = Math.abs(b.getNorth() - b.getSouth()) * 111320;
  const hour = Math.min(20, Math.max(6, Math.round(W.hour))), layer = ['thermal', 'soar', 'lee'].find(k => T.modes.has(k)) || null;
  Object.assign(V3, { mode: 'region', site: null, land: null, hour, t: hour, layer, tour: false, tilt: true, flat: null });
  dl.classList.remove('tilt-show');
  dl.classList.toggle('tilt-in', !still);
  if (!still) { mapTilt(true); mapMsg('3D-Gelände wird aufgebaut …'); }
  dlg('#v3dDlg', v3dShell('Karte in 3D', `${dayName(S.day)} ${dayDate(S.day)} · derselbe Ausschnitt wie auf der Karte`, v3dRegionBar()));
  const show = () => { mapMsg(''); dl.classList.add('tilt-show'); };
  try {
    const g = await thermalGrid();
    if (tok !== V3.tok) return;
    const n0 = g.la0 + 0.03, n1 = g.la0 + (g.ny - 1) * g.dla - 0.03, e0 = g.lo0 + 0.04, e1 = g.lo0 + (g.nx - 1) * g.dlo - 0.04, m = 5000;
    const lat = Math.min(n1 - m / 111320, Math.max(n0 + m / 111320, c.lat)), lon = Math.min(e1 - m / kLo, Math.max(e0 + m / kLo, c.lng));
    if (haversineKm(lat, lon, c.lat, c.lng) > 12) { show(); v3dFail('Für diese Gegend hat AFC kein Geländemodell. Schiebe die Karte ins Berner Oberland und tippe nochmals auf 3D.'); return; }
    const room = Math.min((lat - n0) * 111320, (n1 - lat) * 111320, (lon - e0) * kLo, (e1 - lon) * kLo);
    const R = Math.round(Math.min(38000, room, Math.max(4500, Math.max(Wm, Hm) / 2 * 1.05)));
    const all = S.plan.sites.filter(x => !x.blocked && num(x.lat) && num(x.lon));
    V3.reg = { lat, lon, sites: all.filter(x => haversineKm(lat, lon, x.lat, x.lon) * 1000 < R * 0.9) };
    const dem = await v3dDem(g, { lat, lon, radius: R });
    if (tok !== V3.tok) return;
    const sc = v3dScene(g, { lat, lon, radius: R, dem, n: dem ? undefined : 281 });
    // Kamera so, dass sie zuerst etwa dasselbe zeigt wie die geneigte Karte: Norden oben, gleiche Breite
    const st = $('#v3dStage'), asp = st.clientWidth / Math.max(1, st.clientHeight);
    const dist = Math.min(R * 3.3, Math.max(R * 0.6, Math.min(Wm, 2 * R) / (0.6886 * asp)));
    V3.flat = { lat, lon, alt: sc.ground(lat, lon), az: 0, el: 46, dist };
    V3.home = { ...V3.flat, az: -24, el: 31, dist: dist * 0.86 };
    sc.flyTo(V3.flat, 0);
    sc.onFrame = v3dSiteFrame;
    sc.onUser = () => { if (!V3.tour) return; V3.tour = false; $('#v3dBar [data-act="v3dtour"]')?.setAttribute('aria-pressed', 'false'); };
    await v3dApply();
    // ist alles schon geladen, soll die Karte trotzdem erst sichtbar kippen, bevor das Gelände übernimmt
    if (!still) await new Promise(r => setTimeout(r, Math.max(0, 560 - (performance.now() - t0))));
    if (tok !== V3.tok) return;
    show();
    v3dCam(V3.home, 1900);
  } catch (e) { if (tok === V3.tok) { show(); v3dFail('Die 3D-Ansicht konnte nicht aufgebaut werden: ' + errTxt(e)); } }
}
/** Zurück zur Karte: Kamera dreht in den Blick der geneigten Karte, 3D blendet aus, die Karte richtet sich auf. */
function tiltClose() {
  const dl = $('#v3dDlg'), sc = V3.scene;
  if (!V3.tilt || noMotion() || !sc || !V3.flat || !dl.classList.contains('tilt-show')) { closeDlg(dl); return; }
  if (dl._closing) return;
  if (V3.playing) v3dPlay(false);
  sc.flyTo(V3.flat, 650);
  dl._closing = setTimeout(() => {
    dl.classList.remove('tilt-show');
    M.map?.getContainer().classList.remove('tilted');
    dl._closing = setTimeout(() => { dl._closing = 0; if (dl.open) dl.close(); }, 440);
  }, 640);
}
/** Bewertung der Startplätze zur Stunde: Favoriten gross mit Zahl, die übrigen als Punkt. */
function v3dRegionMarkers() {
  const sc = V3.scene, reg = V3.reg;
  if (!sc || !reg) return;
  const at = o => o.days?.[S.day]?.scores?.[V3.hour - S.plan.h0] ?? null, key = V3.hour + ':' + S.day + ':' + [...S.fav].join();
  if (reg.mk === key) return;
  reg.mk = key;
  v3dPillars(reg.sites);
  const fav = reg.sites.filter(o => S.fav.has(o.id)), rest = reg.sites.filter(o => !S.fav.has(o.id));
  // ohne Favoriten: die fünf Besten des Tages gross
  const big = fav.length ? fav : rest.slice().sort((a, b) => (b.days?.[S.day]?.best?.score ?? -1) - (a.days?.[S.day]?.best?.score ?? -1)).slice(0, 5);
  sc.setMarkers([
    ...big.sort((a, b) => (at(b) ?? -1) - (at(a) ?? -1)).map((o, i) => ({ id: o.id, lat: o.lat, lon: o.lon, agl: num(at(o)) && !o.blocked ? pilH(sc, at(o)) : 0, act: 'site3d', cls: 'top', yield: i > 0, title: o.name + ' in 3D ansehen', html: `<span class="v3d-pin s-${cls(at(o))}">${num(at(o)) ? at(o) : ''}</span><span class="v3d-name">${esc(o.name)}</span>` })),
    ...rest.filter(o => !big.includes(o)).map(o => ({ id: o.id, lat: o.lat, lon: o.lon, agl: num(at(o)) && !o.blocked ? pilH(sc, at(o)) : 0, act: 'site3d', cls: 'other', yield: true, title: o.name + ' in 3D ansehen', html: `${num(at(o)) && !o.blocked ? `<span class="v3d-pin sm s-${cls(at(o))}">${at(o)}</span>` : `<span class="v3d-dot s-${cls(at(o))}"></span>`}<span class="v3d-name sm">${esc(o.name)}</span>` }))
  ]);
}
/* ---- Score-Farben für Nadel und Ring: grün sehr gut, gelb prüfen, orange/rot schwach. */
const PIL_COL = s => (s >= 85 ? [0.25, 1, 0.55] : s >= 80 ? [0.5, 1, 0.35] : s >= 70 ? [1, 0.85, 0.25] : s >= 55 ? [1, 0.55, 0.2] : [1, 0.3, 0.28]);
/** Score als Messnadel mit Bodenring (Lars 2026-11-27, Stil C): der Ring liegt im Gelände, sein farbiger Teil und die
    Nadel wachsen mit dem Score, die Zahl steht darüber. Klar technisch, damit es nicht wie Thermik aussieht. */
const pilF = s => Math.min(1, Math.max(0.04, s / 100));
/** Höhe der Nadel über Grund (m): dort steht die Zahl. */
// In der echten Welt (Lars 2026-12-12: «viel zu gross und störend») klein und nah am Boden: die Landschaft steht im Vordergrund.
const pilH = (sc, s, big = 1) => (sc.welt ? Math.min(sc.R * 0.12, 220) : sc.R * 0.12) * (big > 1 ? 1.2 : 1) * (0.25 + 0.75 * pilF(s));
function pilSet(sc, items, big = 1) {
  const R = sc.R, f = pilF;
  const wl = sc.welt, rr = wl ? Math.min(R * 0.035, 90) : R * 0.035;
  sc.setPillars(items.map(p => ({ lat: p.o.lat, lon: p.o.lon, h: pilH(sc, p.s, big), color: PIL_COL(p.s), w: (wl ? 4 : 13) * big, f: f(p.s) })), 2);
  const kLo = Math.cos(46.7 * D2R) * 111320, ring = (o, r) => Array.from({ length: 41 }, (_, i) => [o.lat + Math.sin(i / 40 * 2 * Math.PI) * r / 111320, o.lon + Math.cos(i / 40 * 2 * Math.PI) * r / kLo, null]);
  const col = s => [...PIL_COL(s), 0.95];
  sc.setLines('pilRing', items.flatMap(p => { const r = rr * f(p.s); return [{ pts: ring(p.o, r), color: col(p.s), width: (wl ? 1.6 : 2.6) * big, agl: wl ? 3 : 12 }, { pts: ring(p.o, rr), color: [1, 1, 1, 0.35], width: (wl ? 0.8 : 1.2) * big, agl: wl ? 3 : 12, dash: wl ? 20 : 60 }]; }), { bias: 0.002 });
}
function v3dPillars(sites) {
  const sc = V3.scene; if (!sc) return;
  const at = o => o.days?.[S.day]?.scores?.[V3.hour - S.plan.h0] ?? null;
  pilSet(sc, sites.filter(o => num(at(o)) && !o.blocked).map(o => ({ o, s: at(o) })));
}
function v3dRegionHud(err = '') {
  const el = $('#v3dHud'), reg = V3.reg;
  if (!el || !reg) return;
  const at = o => o.days?.[S.day]?.scores?.[V3.hour - S.plan.h0] ?? null;
  const pool = reg.sites.some(o => S.fav.has(o.id)) ? reg.sites.filter(o => S.fav.has(o.id)) : reg.sites;
  const top = pool.filter(o => num(at(o))).sort((a, b) => at(b) - at(a))[0];
  el.innerHTML = `<div class="v3d-box">${top ? `<span class="mini-pill s-${cls(at(top))}">${at(top)}</span><span>${V3.hour} Uhr: am besten <b>${esc(top.name)}</b></span>` : `<span>${V3.hour} Uhr: keine Bewertung</span>`}</div>${v3dSatBox()}${err ? `<div class="v3d-box warn" role="status">${esc(err)}</div>` : ''}`;
  const cw = V3.clouds ? V3.scene?.clouds : null;
  const cld = cw ? `${cw.fog != null ? `Nebelmeer bis etwa ${Math.round(cw.fog / 50) * 50} m. ` : ''}${cw.deck ? `Wolkenbasis etwa ${Math.round(cw.base / 50) * 50} m. ` : ''}${V3.satC ? '' : 'Die einzelnen Wolken sind nur angedeutet. '}` : '';
  $('#v3dNote').textContent = `${V3.layer ? V3_LAYERS[V3.layer][1] + ' ' : ''}${V3.wind ? WN_NOTE() + ' ' : ''}${cld}Zahlen: Bewertung der Startplätze zur gezeigten Stunde. ${RELIEF_NOTE(V3.scene?.dem)}`;
}

/* ---- Flug-Replay in 3D: Spur aus dem Flugbuch im Gelände, daneben was AFC vorhergesagt hat */
const VARIO_RAMP = [[-3, [0.16, 0.5, 0.83]], [-1, [0.47, 0.7, 0.92]], [0, [0.96, 0.96, 0.94]], [1, [0.96, 0.76, 0.29]], [3, [0.91, 0.27, 0.17]]];
function varioCol(v) {
  const R = VARIO_RAMP;
  if (v <= R[0][0]) return [...R[0][1], 1];
  for (let i = 1; i < R.length; i++) if (v <= R[i][0]) { const f = (v - R[i - 1][0]) / (R[i][0] - R[i - 1][0]); return [...R[i - 1][1].map((c, k) => c + (R[i][1][k] - c) * f), 1]; }
  return [...R[R.length - 1][1], 1];
}
function v3dFlightBar() {
  const F = V3.fl;
  return `<div class="v3d-time"><button type="button" class="film-btn" id="v3dPlay" data-act="v3dfplay" aria-pressed="false" aria-label="Flug abspielen" title="Flug abspielen">${PLAY_SVG}</button><b id="v3dHourT">${esc(F.f.start || '')}</b><input id="v3dScrub" type="range" min="0" max="1000" step="1" value="0" aria-label="Zeitpunkt im Flug"></div>
    <div class="v3d-chips" role="group" aria-label="Wiedergabe">${[10, 30, 60, 150].map(v => v3dChip('v3dspeed', v, v + '×', F.speed === v)).join('')}${v3dChip('v3dfollow', '', 'Schirm folgen', F.follow)}${v3dChip('v3dpov', '', 'Pilotensicht', F.pov)}${v3dChip('v3dcmp', '', 'Prognose', F.card === 'cmp')}${v3dChip('v3dfadd', '', F.others.length ? `Flüge (${F.others.length + 1})` : '+ Flug', F.card === 'add')}</div>
    <p class="fine v3d-note">Spur: rot steigt, blau sinkt. <span id="v3dPovNote"></span>Orange Säulen sind deine Thermiken${num(F.f.afcFc?.top) ? ', der blaue Ring zeigt, bis wohin AFC die Thermik vorhergesagt hat' : ''}. ${F.others.length ? `Die anderen Flüge haben je eine Farbe und laufen nach der Uhrzeit mit${F.others.some(o => o.date !== F.f.date) ? ', Flüge von anderen Tagen zur selben Tageszeit' : ''}. ` : ''}<span id="v3dRelief"></span></p>`;
}
/* ---- Mehrere Flüge gleichzeitig: eigene Flüge und IGC-Dateien von Kollegen laufen nach der Uhrzeit mit */
const FLX = new Map();                                     // Flug-ID -> weitere Flüge dieser Ansicht (nur im Speicher, nichts wird gespeichert)
const FL_COLS = ['#b98cff', '#5fe0a0', '#ffd24a', '#ff8fb8', '#63d2ff'], FL_ME = '#ff5a36';
/** Karte unter dem Gelände: Prognose gegen Flug ('cmp'), Flüge dazunehmen ('add') oder zu (null). */
function v3dFlightCard(kind) {
  const F = V3.fl, card = $('#v3dCard');
  if (!F || !card) return;
  F.card = kind;
  card.hidden = !kind;
  if (kind === 'cmp') card.innerHTML = v3dCmpHtml(F.f);
  if (kind === 'add') {
    const L = LG(), used = new Set(F.others.map(o => o.own).filter(Boolean)), full = F.others.length >= FL_COLS.length;
    const own = (LB.data?.flights || []).filter(x => x.id !== F.f.id && !used.has(x.id) && x.track?.line?.length > 2);
    const same = own.filter(x => x.date === F.f.date), site = own.filter(x => x.date !== F.f.date && F.f.siteId && x.siteId === F.f.siteId).slice(0, 4);
    const row = (col, name, sub, del) => `<div class="v3d-fl"><i style="background:${col}"></i><span><b>${esc(name)}</b> <small>${esc(sub)}</small></span>${del != null ? `<button type="button" class="v3d-fx" data-act="v3dfdel" data-v="${del}" aria-label="${esc(name)} entfernen">×</button>` : ''}</div>`;
    const sub = o => [o.date !== F.f.date ? ddmm(o.date) + o.date.slice(0, 4) : '', o.start && o.start + ' Uhr', o.durMin && L.fmtDur(o.durMin) + ' h'].filter(Boolean).join(' · ');
    const cand = x => `<button type="button" class="v3d-chip" data-act="v3dfown" data-id="${esc(x.id)}">+ ${esc(x.date !== F.f.date ? ddmm(x.date) + ' ' : '')}${esc(x.start || '')}${x.durMin ? ' · ' + L.fmtDur(x.durMin) + ' h' : ''}</button>`;
    card.innerHTML = `<div class="v3d-flh"><b>Flüge zusammen ansehen</b>${full ? '' : '<label class="v3d-chip lb-file v3d-igc">+ IGC von Kollegen<input type="file" id="v3dIgc" accept=".igc,.IGC,application/octet-stream,text/plain" multiple></label>'}</div>
      <div class="v3d-fls">${row(FL_ME, 'Dein Flug', sub(F.f), null)}${F.others.map((o, k) => row(o.col, o.name, sub(o), k)).join('')}</div>
      ${full ? `<p class="fine">Mehr als ${FL_COLS.length + 1} Flüge zusammen werden unübersichtlich. Entferne zuerst einen.</p>` : `
      ${same.length ? `<p class="fine">Deine weiteren Flüge an diesem Tag:</p><div class="v3d-chips">${same.map(cand).join('')}</div>` : ''}
      ${site.length ? `<p class="fine">Frühere Flüge vom selben Startplatz:</p><div class="v3d-chips">${site.map(cand).join('')}</div>` : ''}`}
      <p class="fine">Lass dir die IGC-Datei deiner Kollegen schicken, zum Beispiel per WhatsApp oder AirDrop. Sie wird nur hier gezeigt und nirgends gespeichert.</p>`;
  }
  $$('#v3dBar [data-act="v3dcmp"]').forEach(b => b.setAttribute('aria-pressed', String(kind === 'cmp')));
  $$('#v3dBar [data-act="v3dfadd"]').forEach(b => b.setAttribute('aria-pressed', String(kind === 'add')));
}
/** Flüge der Ansicht ändern und neu aufbauen (der Ausschnitt muss alle Spuren fassen). */
function v3dFlightSet(list, card = 'add') {
  const F = V3.fl;
  if (!F) return;
  FLX.set(F.f.id, list.slice(0, FL_COLS.length));
  open3dFlight(F.f.id, { now: F.now, card, speed: F.speed });
}
async function v3dAddIgc(files) {
  const F = V3.fl, I = window.AFCIgc;
  if (!F || !I || !files?.length) return;
  const list = (FLX.get(F.f.id) || []).slice(), c = F.pts?.[0] || F.f.track.line[0];
  let bad = 0, far = 0, over = 0;
  for (const file of files) {
    if (list.length >= FL_COLS.length) { over++; continue; }
    let a = null;
    try { a = file.size < 20e6 ? I.analyzeIgc(await file.text(), file.name) : null; } catch { /* nicht lesbar */ }
    const line = a?.track?.line;
    if (!line || line.length < 3) { bad++; continue; }
    if (haversineKm(c[0], c[1], line[0][0], line[0][1]) > 40) { far++; continue; }
    const base = String(a.pilot || '').replace(/[_]+/g, ' ').trim() || file.name.replace(/\.igc$/i, '');
    list.push({ key: 'igc' + Date.now().toString(36) + list.length, own: null, name: base.slice(0, 22), date: a.date, start: a.start, durMin: a.durMin, line });
  }
  if (V3.fl !== F) return;
  const msg = [bad && `${bad} ${bad === 1 ? 'Datei' : 'Dateien'} nicht lesbar`, far && `${far === 1 ? 'ein Flug liegt' : far + ' Flüge liegen'} zu weit weg von deinem`, over && `höchstens ${FL_COLS.length + 1} Flüge zusammen`].filter(Boolean).join(', ');
  if (msg) toast(msg[0].toUpperCase() + msg.slice(1) + '.');
  if (list.length !== (FLX.get(F.f.id) || []).length) v3dFlightSet(list);
}
function v3dCmpHtml(f) {
  const fc = f.afcFc, L = LG(), sym = { ok: '✓', more: '↑', less: '↓' };
  if (!fc) return '<b>Prognose gegen Flug</b><p class="fine">Für diesen Flug hat AFC keine Prognose festgehalten. Das geht bei Flügen, die du einträgst, solange der Tag noch in der Prognose steht.</p>';
  const rv = L.flightReview(f);
  return `<b>AFC sagte für ${fc.h}–${fc.h + 1} Uhr</b>
    <p class="fine">Score ${fc.score ?? '–'} · Wind ${fc.speed ?? '–'} km/h${num(fc.dir) ? ' aus ' + dirLabel(fc.dir) : ''} · Böen ${fc.gust ?? '–'}${num(fc.top) ? ' · Thermik bis ' + fc.top + ' m' : ''}</p>
    ${rv.length ? `<div class="v3d-rv">${rv.map(x => `<div class="rv-${x.lvl}"><i aria-hidden="true">${sym[x.lvl]}</i><span><b>${esc(x.k)}:</b> ${esc(x.note)}<small>Prognose ${esc(x.fc)} · Flug ${esc(x.real)}</small></span></div>`).join('')}</div>` : ''}
    ${f.afcVerdict ? `<p class="fine">Dein Urteil: ${esc(L.VERDICTS[f.afcVerdict])}.</p>` : ''}`;
}
async function open3dFlight(id, keep = null) {
  const f = LB.data?.flights.find(x => x.id === id), line = f?.track?.line;
  if (!f || !Array.isArray(line) || line.length < 3) { toast('Zu diesem Flug gibt es keine Spur. Mit einer IGC-Datei zeigt AFC den Flug in 3D.'); return; }
  if (!window.AFC3D?.supported()) { toast('Dieses Gerät kann die 3D-Ansicht nicht darstellen.'); return; }
  v3dEnd();
  const tok = V3.tok, n = line.length, dur = Math.max(60, (f.durMin || 0) * 60 || n * 10), dtp = dur / (n - 1);
  const t0 = Date.parse(`${f.date}T${f.start || '12:00'}:00`);
  // weitere Flüge dieser Ansicht: eigene aus dem Flugbuch (frisch gelesen) und geladene IGC-Dateien; alle am Tag des Hauptflugs
  const others = (FLX.get(id) || []).map(o => (o.own ? (x => x && x.track?.line?.length > 2 && { ...o, name: 'Dein Flug' + (x.start ? ' ' + x.start : ''), tag: x.date !== f.date ? ddmm(x.date) : x.start || 'Flug', date: x.date, start: x.start, durMin: x.durMin, line: x.track.line })(LB.data.flights.find(x => x.id === o.own)) : o)).filter(Boolean)
    .map((o, k) => { const on = o.line.length, od = Math.max(60, (o.durMin || 0) * 60 || on * 10); const ot = Date.parse(`${f.date}T${o.start || f.start || '12:00'}:00`); return { ...o, tag: o.tag || o.name.split(' ')[0].slice(0, 12), col: FL_COLS[k], n: on, dtp: od / (on - 1), t0: ot, t1: ot + od * 1000 }; });
  const allPts = [...line, ...others.flatMap(o => o.line)];
  const la = allPts.map(p => p[0]), lo = allPts.map(p => p[1]), cLat = (Math.min(...la) + Math.max(...la)) / 2, cLon = (Math.min(...lo) + Math.max(...lo)) / 2;
  const ext = Math.max(...allPts.map(p => haversineKm(cLat, cLon, p[0], p[1]))) * 1000, R = Math.min(32000, Math.max(3500, ext * 1.35 + 1500));
  const vario = line.map((p, i) => (line[Math.min(n - 1, i + 1)][2] - line[Math.max(0, i - 1)][2]) / ((Math.min(n - 1, i + 1) - Math.max(0, i - 1)) * dtp));
  const t1 = t0 + dur * 1000, tA = Math.min(t0, ...others.map(o => o.t0)), tB = Math.max(t1, ...others.map(o => o.t1));
  const F = V3.fl = { f, n, dtp, t0, t1, i: 0, tA, tB, now: Math.min(tB, Math.max(tA, keep?.now ?? tA)), others, card: keep?.card ?? 'cmp', speed: keep?.speed || 60, playing: false, follow: true, vario, shown: -1, hud: -1, hudT: 0, sunT: 0, drag: false };
  V3.mode = 'flight';
  dlg('#v3dDlg', v3dShell(`${f.siteName || 'Flug'} · ${ddmm(f.date)}${f.date.slice(0, 4)}`, [f.start && f.start + ' Uhr', f.durMin && LG().fmtDur(f.durMin) + ' h', num(f.km) && f.km + ' km', num(f.maxAlt) && 'max. ' + Math.round(f.maxAlt) + ' m'].filter(Boolean).join(' · '), v3dFlightBar()));
  try {
    const g = await thermalGrid();
    if (tok !== V3.tok) return;
    const dem = await v3dDem(g, { lat: cLat, lon: cLon, radius: R });
    if (tok !== V3.tok) return;
    const sc = v3dScene(g, { lat: cLat, lon: cLon, radius: R, dem });
    // Spur nie unter das (weichgezeichnete) Relief: am Start und bei der Landung liegt sie sonst im Berg
    const pts = F.pts = line.map(p => [p[0], p[1], Math.max(p[2], sc.ground(p[0], p[1]) + 4)]);
    sc.setLines('trackH', [{ pts, color: [0, 0, 0, 0.45], width: 6.5 }], { xray: false });
    sc.setLines('track', [{ pts, colors: vario.map(varioCol), width: 3.6 }], { xray: true });
    sc.setTris('curt', sc.curtain(pts, '#ffffff', 0.2, 0.02));
    for (const o of others) o.pts = o.line.map(q => [q[0], q[1], Math.max(q[2], sc.ground(q[0], q[1]) + 4)]);
    sc.setLines('othH', others.map(o => ({ pts: o.pts, color: [0, 0, 0, 0.4], width: 5.5 })), { xray: false });
    sc.setLines('oth', others.map(o => ({ pts: o.pts, color: o.col, width: 3.1 })), { xray: true });
    const th = (f.track.thermals || []).filter(x => num(x.lat) && num(x.alt) && num(x.base));
    F.thTris = th.flatMap(x => sc.column(x.lat, x.lon, x.base, x.alt, Math.max(55, R * 0.012), [1, 0.55, 0.12]));
    sc.setTris('therm', F.thTris);
    const ms = [
      { id: 'st', lat: pts[0][0], lon: pts[0][1], cls: 'top', html: `<span class="v3d-pin st">S</span><span class="v3d-name">${esc(f.siteName || 'Start')}</span>` },
      { id: 'ld', lat: pts[n - 1][0], lon: pts[n - 1][1], cls: 'top', yield: true, html: `<span class="v3d-pin land">L</span><span class="v3d-name">${esc(f.landingName || 'Landung')}</span>` },
      ...th.slice().sort((a, b) => b.gain - a.gain).slice(0, 5).map((x, i) => ({ id: 'th' + i, lat: x.lat, lon: x.lon, alt: x.alt, air: true, yield: true, cls: 'tag th', html: `+${x.rate} m/s<small>${esc(x.at || '')} · bis ${x.alt} m</small>` })),
      ...others.map((o, k) => ({ id: 'gl' + k, lat: o.pts[0][0], lon: o.pts[0][1], alt: o.pts[0][2], air: true, center: true, cls: 'glider sub', html: GLIDER_DOT(o.col) + `<span class="v3d-gn">${esc(o.tag)}</span>` })),
      { id: 'gl', lat: pts[0][0], lon: pts[0][1], alt: pts[0][2], air: true, center: true, cls: 'glider', html: GLIDER_DOT() }
    ];
    const fc = f.afcFc, rr = Math.min(R * 0.8, Math.max(700, ext * 0.8));
    const ring = (alt, key, color, label) => {
      const c = Array.from({ length: 49 }, (_, i) => { const a = i / 48 * 2 * Math.PI; return [cLat + Math.cos(a) * rr / 111320, cLon + Math.sin(a) * rr / sc.mLon, alt]; });
      sc.setLines(key, [{ pts: c, color, width: 2.6 }], { dash: Math.max(90, rr / 14), xray: true });
      ms.push({ id: key, lat: c[0][0], lon: c[0][1], alt, air: true, yield: true, cls: 'tag fc', html: label });
    };
    if (num(fc?.top)) ring(fc.top, 'fcTop', '#6cc3e2', `AFC: Thermik bis ${Math.round(fc.top)} m`);
    if (num(fc?.base) && (!num(fc?.top) || Math.abs(fc.base - fc.top) > 150)) ring(fc.base, 'fcBase', '#ffffff', `AFC: Wolkenbasis ${Math.round(fc.base)} m`);
    sc.setMarkers(ms);
    { const rn = $('#v3dRelief'); if (rn) rn.textContent = RELIEF_NOTE(sc.dem); }
    sc.setSun(AFC3D.sunAt(t0 + dur * 500, cLat, cLon)); F.sunT = t0 + dur * 500;
    $('#v3dHud').innerHTML = '<div class="v3d-box v3d-stats"><span><b id="fAlt">–</b><small>m ü. M.</small></span><span><b id="fVar">–</b><small>m/s</small></span><span><b id="fAgl">–</b><small>m über Grund</small></span><span><b id="fDist">–</b><small>km vom Start</small></span></div>'
      + (others.length ? `<div class="v3d-box v3d-pil"><span><i style="background:${FL_ME}"></i>Du<b id="fP">–</b></span>${others.map((o, k) => `<span><i style="background:${o.col}"></i>${esc(o.tag)}<b id="fP${k}">–</b></span>`).join('')}</div>` : '');
    v3dFlightCard(F.card);
    // erst der Überblick über den ganzen Flug, dann zum Start und los
    const brg = (Math.atan2((pts[n - 1][1] - pts[0][1]) * sc.mLon, (pts[n - 1][0] - pts[0][0]) * 111320) / D2R + 360) % 360;
    V3.home = { lat: cLat, lon: cLon, alt: (Math.min(...pts.map(p => p[2])) + Math.max(...pts.map(p => p[2]))) / 2, az: (brg + 300) % 360, el: 38, dist: Math.max(R * 1.25, 3000) };
    sc.flyTo(V3.home, 0);
    sc.onFrame = v3dFlightFrame; sc.onUser = () => {};
    v3dWarmTrack(F, tok);
    v3dFlightPose();
    if (!noMotion() && !keep) setTimeout(() => { if (tok === V3.tok && V3.fl === F && !F.playing && F.now === F.tA) v3dFlightPlay(true); }, 1400);
  } catch (e) { if (tok === V3.tok) v3dFail('Der Flug konnte nicht in 3D gezeigt werden: ' + errTxt(e)); }
}
/**
 * Gelände entlang der ganzen Spur vorladen (echte Welt, swisstopo-Kacheln), damit beim Abspielen und Drehen nichts erst
 * unscharf nachlädt: zuerst grob für die Übersicht, dann fein, beginnend beim Start. Läuft im Hintergrund.
 */
async function v3dWarmTrack(F, tok) {
  const w = window.AFCWelt?.shared('/welt'), pts = F.pts;
  if (!w || !pts || !w.covers(pts[0][0], pts[0][1])) return;
  const step = Math.max(1, Math.floor(pts.length / 40)), sample = pts.filter((_, i) => i % step === 0).concat([pts[pts.length - 1]]);
  for (const [z, r] of [[7, 2500], [9, 900]]) {
    for (const p of sample) {
      if (tok !== V3.tok || V3.fl !== F) return;
      await w.prefetch(p[0], p[1], r, z, 4000).catch(() => {});
    }
  }
  V3.scene?.invalidate();
}
/** In der Pilotensicht das Gelände kurz vor dem Schirm fein nachladen (15 s Flugzeit voraus). */
function v3dWarmAhead(F, at) {
  const w = window.AFCWelt?.shared('/welt'), t = performance.now();
  if (!w || (F.warmT && t - F.warmT < 700)) return;
  F.warmT = t;
  const q = at(F.pts, F.t0, F.dtp, F.n, F.now + 15000);
  if (w.covers(q[0], q[1])) w.prefetch(q[0], q[1], 700, 10, 3000).catch(() => {});
}
/* ---- Pilotensicht: die Kamera sitzt im Gurtzeug. Ort und Blickrichtung sind geglättet, damit beim Kreisen nichts schwindlig macht. */
/** Weicher Schnitt statt eines Sprungs: Bild kurz abblenden, umstellen, aufblenden. */
function povCut(fn) {
  const cv = V3.scene?.canvas, tok = V3.tok;
  if (!cv || noMotion()) { fn(); return; }
  cv.classList.add('cut');
  setTimeout(() => { if (tok !== V3.tok) return; fn(); requestAnimationFrame(() => cv.classList.remove('cut')); }, 240);
}
function v3dPov(on) {
  const F = V3.fl, sc = V3.scene;
  if (!F || !sc || !F.pts || !!F.pov === on) return;
  povCut(() => {
    F.pov = on; F.yaw = null; F.roll = 0; F.povT = null; F.shown = -1;
    if (on) { F.follow = true; F.spd0 = F.speed; F.speed = Math.min(F.speed, 10); sc.setTris('curt', null); sc.setTris('therm', null); }      // Vorhang und Säulen würden von innen nur die Sicht färben
    else {
      F.speed = F.spd0 || F.speed; sc.setPov(null);
      sc.setTris('curt', sc.curtain(F.pts, '#ffffff', 0.2, 0.02)); sc.setTris('therm', F.thTris);
      v3dCam({ dist: Math.max(2600, sc.R * 0.45), el: 30 }, 1100);
    }
    $('#v3dStage')?.classList.toggle('pov', on);
    $$('#v3dBar [data-act="v3dpov"]').forEach(x => x.setAttribute('aria-pressed', String(on)));
    $$('#v3dBar [data-act="v3dfollow"]').forEach(x => x.setAttribute('aria-pressed', String(F.follow)));
    $$('#v3dBar [data-act="v3dspeed"]').forEach(x => x.setAttribute('aria-pressed', String(Number(x.dataset.v) === F.speed)));
    const nt = $('#v3dPovNote'); if (nt) nt.textContent = on ? 'Pilotensicht: Ziehen schaut dich um, der Blick kehrt von selbst nach vorn zurück. Die Säulen sind hier ausgeblendet. ' : '';
    v3dFlightPose(); sc.invalidate();
  });
}
function v3dVoltePov(on) {
  const vo = V3.volte, sc = V3.scene;
  if (!vo || !sc || !!vo.pov === on) return;
  povCut(() => {
    if (V3.volte !== vo) return;
    vo.pov = on; vo.yaw = null; vo.t0 = performance.now();
    if (!on) sc.setPov(null);
    sc.setTris('volteC', on ? null : sc.curtain(vo.pts, '#ffffff', 0.2, 0.02));     // der Vorhang stünde von innen nur im Weg
    $('#v3dStage')?.classList.toggle('pov', on);
    $$('#v3dCard [data-act="v3dvpov"]').forEach(x => x.setAttribute('aria-pressed', String(on)));
    sc.invalidate();
  });
}
function v3dFlightPlay(on) {
  const F = V3.fl, btn = $('#v3dPlay');
  if (!F || !btn) return;
  if (on && F.now >= F.tB) F.now = F.tA;
  F.playing = on; btn.setAttribute('aria-pressed', String(on));
  if (on && F.follow && !F.pov) v3dCam({ dist: Math.min(V3.scene.cam.dist, Math.max(2600, V3.scene.R * 0.45)), el: 30 }, 1600);
  V3.scene?.invalidate();
}
function v3dFlightFrame(ts, dt) {
  const F = V3.fl;
  if (!F) return false;
  if (F.playing) {
    F.now = Math.min(F.tB, F.now + dt * F.speed);
    // Pause zwischen zwei Flügen (niemand in der Luft): direkt zum nächsten Start
    const spans = [[F.t0, F.t1], ...F.others.map(o => [o.t0, o.t1])];
    if (!spans.some(q => F.now >= q[0] && F.now <= q[1] + 20000)) { const nx = spans.map(q => q[0]).filter(q => q > F.now); if (nx.length) F.now = Math.min(...nx); }
    if (F.now >= F.tB) v3dFlightPlay(false);
  }
  if (F.now !== F.shown || F.now !== F.hud || F.follow) v3dFlightPose(ts);
  return F.playing || !!(F.pov && F.povBusy);
}
/** Schirm an die Stelle F.i setzen, Anzeige nachführen, Kamera folgt weich. */
function v3dFlightPose(ts = performance.now()) {
  const F = V3.fl, sc = V3.scene;
  if (!F || !sc || !F.pts) return;
  // Stelle auf einer Spur zur Zeit F.now: vor dem Start am Startpunkt, nach der Landung am Landepunkt
  const at = (pts, t0, dtp, n, now = F.now) => { const j = Math.min(n - 1, Math.max(0, (now - t0) / (dtp * 1000))), j0 = Math.min(n - 2, Math.floor(j)), q = j - j0, a = pts[j0], b = pts[j0 + 1]; return [a[0] + (b[0] - a[0]) * q, a[1] + (b[1] - a[1]) * q, a[2] + (b[2] - a[2]) * q, j]; };
  const state = (t0, t1, alt) => (F.now < t0 ? 'am Start' : F.now >= t1 ? 'gelandet' : Math.round(alt) + ' m');
  const [lat, lon, alt, fi] = at(F.pts, F.t0, F.dtp, F.n), gr = sc.ground(lat, lon);
  F.i = fi;
  const i0 = Math.min(F.n - 2, Math.floor(F.i)), k = F.i - i0;
  if (F.pov) {
    // Auge und Blick über ein Zeitfenster gemittelt: ein Kreis in der Thermik wird zu einem ruhigen Steigen, der Blick geht dorthin, wo der Flug hinführt
    // Blick dorthin, wohin der Schirm gerade fliegt (wenige Sekunden Flugzeit voraus), damit man in der Kurve sieht, wohin man dreht.
    // Das Auge selbst ist nur leicht geglättet (GPS-Zittern), die Richtung folgt der Kurve fast ohne Verzug.
    const win = 4000;
    const avg = c => { const o = [0, 0, 0]; for (let j = -2; j <= 2; j++) { const q = at(F.pts, F.t0, F.dtp, F.n, c + j * win / 8); o[0] += q[0] / 5; o[1] += q[1] / 5; o[2] += q[2] / 5; } return o; };
    const e = avg(F.now), a = avg(F.now + win), dx = (a[1] - e[1]) * sc.mLon, dy = (a[0] - e[0]) * 111320;
    const dts = Math.min(120, Math.max(0, ts - (F.povT ?? ts))); F.povT = ts;
    const prev = F.yaw, goal = Math.hypot(dx, dy) > 6 || prev == null ? (Math.atan2(dx, dy) / D2R + 360) % 360 : prev;
    F.yaw = prev == null || noMotion() || F.drag ? goal : lerpDeg(prev, goal, 1 - Math.exp(-dts / 160));
    const rate = prev == null || !dts ? 0 : (((F.yaw - prev) % 360 + 540) % 360 - 180) / dts * 1000;
    F.roll += (Math.max(-13, Math.min(13, -rate * 0.22)) - F.roll) * Math.min(1, dts / 320 || 1);
    sc.setPov({ lat: e[0], lon: e[1], alt: e[2] + 2, yaw: F.yaw, pitch: -9, roll: noMotion() ? 0 : F.roll });
    v3dWarmAhead(F, at);
    F.povBusy = Math.abs(((goal - F.yaw) % 360 + 540) % 360 - 180) > 0.3 || Math.abs(F.roll) > 0.2;
    if (F.now !== F.shown) sc.moveMarker('gl', e[0], e[1], e[2] + 2);        // der eigene Schirm sitzt in der Kamera und ist darum nicht zu sehen
  }
  if (F.now !== F.shown) {
    if (!F.pov) sc.moveMarker('gl', lat, lon, alt);
    F.others.forEach((o, j) => { const q = o.pos = at(o.pts, o.t0, o.dtp, o.n); sc.moveMarker('gl' + j, q[0], q[1], q[2]); });
    sc.setLines('drop', [{ pts: [[lat, lon, alt], [lat, lon, Math.min(alt, gr)]], color: [1, 1, 1, 0.85], width: 1.6 }], { bias: 0.001 });
  }
  if (F.follow && !sc.flying) {
    // ist dein Flug noch nicht gestartet oder schon gelandet, folgt die Kamera dem, der gerade fliegt
    const lead = F.now >= F.t0 && F.now <= F.t1 ? null : F.others.find(o => o.pos && F.now >= o.t0 && F.now <= o.t1);
    const p = lead ? sc.toLocal(lead.pos[0], lead.pos[1], lead.pos[2]) : sc.toLocal(lat, lon, alt), t = sc.cam.t, q = F.playing ? 0.09 : 0.25;
    if (Math.hypot(p[0] - t[0], p[1] - t[1], p[2] - t[2]) > 2) { for (let j = 0; j < 3; j++) t[j] += (p[j] - t[j]) * q; sc.invalidate(); }
  }
  const now = F.now;
  if (Math.abs(now - F.sunT) > 15 * 60000) { F.sunT = now; sc.setSun(AFC3D.sunAt(now, lat, lon)); }
  if (F.now !== F.hud && (ts - F.hudT > 110 || !F.playing)) {   // Anzeige höchstens neunmal je Sekunde, aber nie auf einem alten Stand stehen lassen
    F.hudT = ts; F.hud = F.now;
    const v = F.vario[i0] + (F.vario[i0 + 1] - F.vario[i0]) * k, set = (id, t) => { const el = $('#' + id); if (el) el.textContent = t; };
    set('fAlt', Math.round(alt)); set('fVar', (v >= 0 ? '+' : '') + v.toFixed(1)); set('fAgl', Math.max(0, Math.round((alt - gr) / 10) * 10)); set('fDist', haversineKm(F.pts[0][0], F.pts[0][1], lat, lon).toFixed(1));
    set('v3dHourT', new Date(now).toLocaleTimeString('de-CH', { hour: '2-digit', minute: '2-digit' }));
    const fv = $('#fVar'); if (fv) fv.className = v > 0.5 ? 'up' : v < -1.5 ? 'down' : '';
    if (!F.drag && $('#v3dScrub')) $('#v3dScrub').value = Math.round((F.now - F.tA) / (F.tB - F.tA) * 1000);
    if (F.others.length) { set('fP', state(F.t0, F.t1, alt)); F.others.forEach((o, j) => set('fP' + j, state(o.t0, o.t1, o.pos?.[2]))); }
  }
  F.shown = F.now;
}

/* ------------------------------------------------------------------ Briefing: 15-Sekunden-Film je Startplatz (Zeichenfläche 720 × 1280), als Video speicherbar */
const BR = { ids: [], k: 0, t: 0, last: 0, raf: 0, scene: null, data: null, playing: false, rec: null, file: null, tok: 0, len: 15 };
const BR_LEN = 15, BR_W = 720, BR_H = 1280;
const cssVar = n => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
const WHY_ORDER = { danger: 0, bad: 0, warn: 1, ok: 2 };

function briefShell(recap = null) {
  return `<div class="v3d brief">
    <div class="v3d-top"><div><h2 id="v3dT">${recap ? 'Rückblick' : 'Briefing'}</h2><p class="fine" id="v3dSub"></p></div><button class="x-btn" type="button" data-act="v3dclose" aria-label="Schliessen">×</button></div>
    <div class="v3d-stage brief-stage"><canvas id="briefC" width="${BR_W}" height="${BR_H}" role="img" aria-label="${recap ? 'Rückblick auf dein Flugjahr' : 'Briefing'} als kurzer Film. Der Inhalt steht als Text unter dem Film."></canvas>
      <div class="v3d-load" id="v3dLoad"><div class="spinner"></div><span>${recap ? 'Rückblick' : 'Briefing'} wird vorbereitet …</span></div></div>
    <div class="v3d-bar">
      <div class="brief-prog" id="briefProg" aria-hidden="true"></div>
      <div class="brief-acts">
        <button type="button" class="film-btn" id="briefPlay" data-act="briefplay" aria-pressed="false" aria-label="Film abspielen oder anhalten" title="Abspielen oder anhalten">${PLAY_SVG}</button>
        ${recap && recap.years.length > 1 ? recap.years.slice(0, 4).map(y => v3dChip('recapyear', y, y, y === recap.y)).join('') : ''}
        ${BR.ids.length > 1 ? '<button type="button" class="v3d-chip" data-act="briefnav" data-v="-1" aria-label="Vorheriger Startplatz">‹</button><button type="button" class="v3d-chip" data-act="briefnav" data-v="1" aria-label="Nächster Startplatz">›</button>' : ''}
        <button type="button" class="v3d-chip" id="briefRec" data-act="briefrec" ${typeof MediaRecorder === 'undefined' || !HTMLCanvasElement.prototype.captureStream ? 'hidden' : ''}>Als Video speichern</button>
        <button type="button" class="v3d-chip" id="briefShare" data-act="briefshare">In der Gruppe teilen</button>
      </div>
      <p class="fine v3d-note" id="briefNote" aria-live="polite"></p>
    </div>
  </div>`;
}
function briefOpen(ids) {
  ids = (ids || []).filter(id => siteById(id) && !siteById(id).blocked);
  if (!ids.length || !S.plan) { toast('Für das Briefing fehlt ein Startplatz. Markiere Startplätze mit dem Stern.'); return; }
  v3dEnd();
  V3.mode = 'brief';
  Object.assign(BR, { ids, k: 0, file: null });
  dlg('#v3dDlg', briefShell());
  briefLoad(0);
}
/** Aufnahme und Wiedergabe anhalten, 3D-Hintergrund freigeben. */
function briefStop() {
  BR.tok++; cancelAnimationFrame(BR.raf); BR.raf = 0; BR.playing = false;
  if (BR.rec) { try { BR.rec.onstop = null; BR.rec.stop(); } catch { /* lief nicht */ } BR.rec = null; }
  BR.scene?.destroy(); BR.scene = null; BR.data = null;
}
/** Text zum Briefing: steht unter dem Film, im Beitrag für die Gruppe und beim Teilen des Videos. */
function briefText(D) {
  const hr = D.hr, c = cls(D.score);
  return `${D.s.name}, ${dayName(D.day)} ${dayDate(D.day)}: Score ${num(D.score) ? D.score : '–'} (${DECISION[c]}), ${D.best ? 'bestes Fenster ' + winText(D.best) : 'kein Fenster'}${hr ? `. Um ${hr.h} Uhr Wind ${hr.speed ?? '–'} km/h aus ${dirLabel(hr.dir)}, Böen ${hr.gust ?? '–'}${num(hr.cloudBase) ? ', Basis ' + hr.cloudBase + ' m' : ''}` : ''}.`;
}
async function briefLoad(k) {
  briefStop();
  const tok = BR.tok, s = siteById(BR.ids[k]), day = S.day;
  Object.assign(BR, { k, t: 0, last: 0, file: null, len: BR_LEN });
  $('#v3dSub').textContent = `${s.name} · ${dayName(day)} ${dayDate(day)}${BR.ids.length > 1 ? ` · ${k + 1} von ${BR.ids.length}` : ''}`;
  $('#briefProg').innerHTML = BR.ids.map((_, i) => `<i class="${i < k ? 'done' : ''}"><b></b></i>`).join('');
  $('#briefRec').textContent = 'Als Video speichern'; $('#briefRec').disabled = false;
  $('#v3dLoad').hidden = false;
  try {
    const [det, g] = await Promise.all([loadDetail(s.id), thermalGrid().catch(() => null), document.fonts?.load?.('700 60px "Barlow Condensed"').catch(() => {})]);
    if (tok !== BR.tok || V3.mode !== 'brief') return;
    const dem = g && window.AFC3D?.supported() ? await AFC3D.loadDem(DEM_URL, { lat: s.lat, lon: s.lon, radius: 5200 }, { ...DEM_O, grid: g, timeout: 4000 }).catch(() => null) : null;
    if (tok !== BR.tok || V3.mode !== 'brief') return;
    const dd = det.days[day], best = dd?.best || null, hours = dd?.hours || [];
    const hr = hours.find(h => h.h === best?.peak) || hours.slice().sort((a, b) => (b.score ?? -1) - (a.score ?? -1))[0] || null;
    const scores = Array(16).fill(null);
    for (const h of hours) scores[h.h - S.plan.h0] = h.score;
    const face = num(s.aspects?.[0]) ? s.aspects[0] : 180;
    const D = BR.data = { s, day, date: S.plan.dates[day], best, hr, scores, score: best?.score ?? hr?.score ?? null, az0: face + 135, why: (hr?.why || []).slice().sort((a, b) => (WHY_ORDER[a.lvl] ?? 3) - (WHY_ORDER[b.lvl] ?? 3)).slice(0, 3), saved: det._savedAt || null };
    $('#briefNote').textContent = briefText(D) + (D.saved ? ' Gespeicherter Stand ohne Empfang, nicht für den Startentscheid verwenden.' : '') + ' AFC kann Fehler machen, der Entscheid fällt vor Ort.';
    // 3D-Hintergrund: der Startplatz dreht sich langsam, Sonne und Wind zur besten Stunde
    let sc = null;
    if (g && window.AFC3D?.supported()) {
      try {
        sc = new AFC3D.Scene(null, g, { size: [BR_W, BR_H], interactive: false, manual: true, fov: 42 });
        sc.setArea({ lat: s.lat, lon: s.lon, radius: 5200, n: dem ? 221 : 121, dem });
        sc.flyTo({ lat: s.lat, lon: s.lon, alt: sc.ground(s.lat, s.lon) - 200, az: D.az0, el: 23, dist: 8200 }, 0);
        const iso = filmIso(D.date, hr?.h ?? 12);
        // Licht der besten Stunde, aber nie tiefer als 20°: der Hintergrund soll auch früh und spät erkennbar sein
        const light = p => ({ az: p.az, elev: Math.max(20, p.elev) });
        sc.setSun(light(AFC3D.sunAt(Date.parse(iso), s.lat, s.lon)));
        thermalData(iso).then(d => { if (d && BR.scene === sc) { sc.setSun(light(d.sunPos)); sc.setLines('wind', windLines3d(sc, d), { flow: 2400, alpha: 0.9, bias: 0.001 }); sc.setClouds(cloudsFor(d, s.lat, s.lon, hr?.cloudBase), 1); } }).catch(() => {});
        sc.setDrape(BASES.photo.url);
      } catch { sc?.destroy(); sc = null; }
    }
    BR.scene = sc;
    $('#v3dLoad').hidden = true;
    if (noMotion()) { BR.t = 13; briefDraw(0); briefSync(); } else briefPlay(true);
  } catch (e) { if (tok === BR.tok) v3dFail('Das Briefing konnte nicht geladen werden: ' + errTxt(e)); }
}
function briefSync() {
  const b = $('#briefPlay'); if (b) b.setAttribute('aria-pressed', String(BR.playing));
  const p = $('#briefProg')?.children[BR.k]?.firstElementChild; if (p) p.style.width = Math.min(100, BR.t / BR.len * 100).toFixed(1) + '%';
}
function briefPlay(on) {
  if (!BR.data) return;
  if (on && BR.t >= BR.len) BR.t = 0;
  BR.playing = on; BR.last = 0; briefSync();
  if (on && !BR.raf) BR.raf = requestAnimationFrame(briefTick);
}
function briefTick(ts) {
  BR.raf = 0;
  if (V3.mode !== 'brief' || !BR.data || !BR.playing) return;
  const dt = Math.min(0.1, (ts - (BR.last || ts)) / 1000); BR.last = ts;
  BR.t += dt;
  briefDraw(dt); briefSync();
  if (BR.t >= BR.len + (BR.rec ? 0.15 : 1.3)) {
    if (BR.rec) return briefRecEnd();
    if (BR.k < BR.ids.length - 1) return briefLoad(BR.k + 1);     // nächster Favorit
    BR.playing = false; BR.t = BR.len; return briefSync();
  }
  BR.raf = requestAnimationFrame(briefTick);
}
/** Ein Bild des Briefings zum Zeitpunkt BR.t zeichnen. */
function briefDraw(dt) {
  const cv = $('#briefC'), D = BR.data;
  if (!cv || !D) return;
  if (D.recap) return recapDraw(dt);
  if (D.dayclip) return dayClipDraw(dt);
  const x = cv.getContext('2d'), t = BR.t, W = BR_W, H = BR_H, sc = BR.scene;
  const ph = (a, b) => Math.min(1, Math.max(0, (t - a) / (b - a))), eo = v => 1 - Math.pow(1 - v, 3);
  const NUM = '"Barlow Condensed", "Barlow", system-ui, sans-serif', TXT = '"Barlow", system-ui, -apple-system, sans-serif';
  const col = { go: cssVar('--go'), ready: cssVar('--ready'), check: cssVar('--check'), wait: cssVar('--wait'), no: cssVar('--no'), none: '#6b7a70' };
  const text = (s, px, py, font, fill, align = 'left', a = 1) => { x.globalAlpha = a; x.font = font; x.fillStyle = fill; x.textAlign = align; x.fillText(s, px, py); x.globalAlpha = 1; };
  const fit = (s, max) => { if (x.measureText(s).width <= max) return s; let n = s.length; while (n > 3 && x.measureText(s.slice(0, n) + '…').width > max) n--; return s.slice(0, n).trimEnd() + '…'; };
  const box = (px, py, w, h, r, fill) => { x.beginPath(); if (x.roundRect) x.roundRect(px, py, w, h, r); else x.rect(px, py, w, h); x.fillStyle = fill; x.fill(); };
  x.setTransform(1, 0, 0, 1, 0, 0); x.globalAlpha = 1; x.textBaseline = 'alphabetic';
  // Hintergrund: 3D-Gelände, sonst ein ruhiger Verlauf
  let pin = null;
  if (sc) {
    sc.cam.az = D.az0 + t * 5.2; sc.renderNow(dt); x.drawImage(sc.canvas, 0, 0, W, H);
    pin = sc.project(sc.toLocal(D.s.lat, D.s.lon, null));
  } else { const g = x.createLinearGradient(0, 0, 0, H); g.addColorStop(0, '#34526f'); g.addColorStop(1, '#16241c'); x.fillStyle = g; x.fillRect(0, 0, W, H); }
  let g = x.createLinearGradient(0, 0, 0, 470); g.addColorStop(0, 'rgba(6,14,10,.9)'); g.addColorStop(0.55, 'rgba(6,14,10,.55)'); g.addColorStop(1, 'rgba(6,14,10,0)'); x.fillStyle = g; x.fillRect(0, 0, W, 470);
  g = x.createLinearGradient(0, 640, 0, H); g.addColorStop(0, 'rgba(6,14,10,0)'); g.addColorStop(0.36, 'rgba(6,14,10,.9)'); g.addColorStop(1, 'rgba(6,14,10,.97)'); x.fillStyle = g; x.fillRect(0, 640, W, H - 640);
  // Startplatz im Gelände
  if (pin && pin.y > 430 && pin.y < 800) {
    const pu = (t % 1.7) / 1.7;
    x.beginPath(); x.arc(pin.x, pin.y, 10 + pu * 30, 0, 7); x.strokeStyle = `rgba(255,255,255,${(0.75 * (1 - pu)).toFixed(3)})`; x.lineWidth = 3; x.stroke();
    x.beginPath(); x.arc(pin.x, pin.y, 9, 0, 7); x.fillStyle = col[cls(D.score)]; x.fill(); x.lineWidth = 3; x.strokeStyle = '#fff'; x.stroke();
  }
  // Kopf
  let a = eo(ph(0.15, 0.9)), dy = (1 - a) * -18;
  x.save(); if ('letterSpacing' in x) x.letterSpacing = '5px';
  text('AFC BRIEFING', 40, 92 + dy, `600 26px ${TXT}`, '#6cc3e2', 'left', a); x.restore();
  let px = 78; x.font = `700 ${px}px ${NUM}`;
  while (px > 50 && x.measureText(D.s.name).width > 640) { px -= 4; x.font = `700 ${px}px ${NUM}`; }
  text(fit(D.s.name, 640), 40, 176 + dy, `700 ${px}px ${NUM}`, '#fff', 'left', a);
  a = eo(ph(0.45, 1.2));
  text(`${dayName(D.day)} · ${new Date(D.date + 'T12:00').toLocaleDateString('de-CH', { weekday: 'long', day: 'numeric', month: 'long' })}`, 40, 226, `500 30px ${TXT}`, '#d5e2d8', 'left', a);
  // Score-Ring füllt sich, Zahl zählt hoch
  const c = cls(D.score), sv = num(D.score) ? D.score : 0, k = eo(ph(1.1, 2.9)), cx = 150, cy = 880, R = 92;
  a = eo(ph(0.8, 1.4));
  x.globalAlpha = a; x.lineWidth = 20; x.lineCap = 'round';
  x.beginPath(); x.arc(cx, cy, R, 0, 7); x.strokeStyle = 'rgba(255,255,255,.14)'; x.stroke();
  if (sv * k > 0.5) { x.beginPath(); x.arc(cx, cy, R, -Math.PI / 2, -Math.PI / 2 + sv / 100 * k * 2 * Math.PI); x.strokeStyle = col[c]; x.stroke(); }
  x.globalAlpha = 1;
  text(num(D.score) ? String(Math.round(sv * k)) : '–', cx, cy + 30, `700 88px ${NUM}`, '#fff', 'center', a);
  a = eo(ph(2.8, 3.4));
  text(DECISION[c] === '–' ? 'Keine Bewertung' : DECISION[c], 285 + (1 - a) * 24, 858, `700 58px ${NUM}`, c === 'none' ? '#d5e2d8' : col[c], 'left', a);
  a = eo(ph(3.2, 3.8));
  text('Bestes Fenster', 285, 906, `500 26px ${TXT}`, '#a9b9ad', 'left', a);
  text(D.best ? winText(D.best) : 'kein Fenster', 285 + (1 - a) * 24, 966, `700 60px ${NUM}`, '#fff', 'left', a);
  // Stundenband 6 bis 21 Uhr
  for (let i = 0; i < 16; i++) {
    const s = D.scores[i], u = eo(ph(4.3 + i * 0.06, 4.8 + i * 0.06)), h = (num(s) ? 16 + 54 * s / 100 : 8) * u, bx = 40 + i * 40;
    if (u <= 0) continue;
    box(bx, 1100 - h, 37, h, 5, num(s) ? col[cls(s)] : 'rgba(255,255,255,.18)');
    if (i % 3 === 0) text(String(S.plan.h0 + i), bx + 18, 1130, `500 21px ${TXT}`, '#a9b9ad', 'center', u);
  }
  if (D.best) {
    const u = eo(ph(5.3, 5.9)), x0 = 40 + (D.best.from - S.plan.h0) * 40, x1 = 40 + (D.best.to - S.plan.h0) * 40 - 3;
    if (u > 0 && x1 > x0) { x.globalAlpha = u; x.fillStyle = '#fff'; x.fillRect(x0, 1016, (x1 - x0) * u, 4); x.globalAlpha = 1; }
  }
  // Kennzahlen zur besten Stunde
  const hr = D.hr;
  if (hr) {
    const facts = [[`${hr.speed ?? '–'} km/h`, `Wind ${dirLabel(hr.dir)}`], [`${hr.gust ?? '–'} km/h`, 'Böen'], [num(hr.cloudBase) ? `${hr.cloudBase} m` : '–', 'Wolkenbasis'], [num(hr.thermalTop) ? `${hr.thermalTop} m` : '–', 'Thermik bis']];
    facts.forEach(([v, l], i) => {
      const u = eo(ph(6.4 + i * 0.22, 7 + i * 0.22)), fx = 40 + i * 163;
      text(v, fx, 1190 + (1 - u) * 14, `700 38px ${NUM}`, '#fff', 'left', u); text(l, fx, 1218, `500 20px ${TXT}`, '#a9b9ad', 'left', u);
    });
    if (num(hr.dir)) {
      const u = eo(ph(6.4, 7.2));
      x.save(); x.globalAlpha = u; x.font = `700 38px ${NUM}`; x.translate(40 + x.measureText(facts[0][0]).width + 24, 1177); x.rotate((hr.dir + 180 + (1 - u) * 160) * Math.PI / 180);
      x.strokeStyle = '#6cc3e2'; x.lineWidth = 4; x.lineCap = 'round'; x.lineJoin = 'round'; x.beginPath(); x.moveTo(0, 12); x.lineTo(0, -12); x.moveTo(-7, -4); x.lineTo(0, -12); x.lineTo(7, -4); x.stroke(); x.restore();
    }
  }
  // Kurz erklärt: die drei wichtigsten Gründe
  const out = 1 - ph(13.2, 13.6);
  D.why.forEach((w, i) => {
    const u = eo(ph(9 + i * 0.75, 9.6 + i * 0.75)) * out, y = 462 + i * 96, bx = 40 - (1 - u) * 46;
    if (u <= 0) return;
    x.globalAlpha = u; box(bx, y, 640, 82, 16, 'rgba(8,16,12,.8)');
    x.beginPath(); x.arc(bx + 42, y + 41, 22, 0, 7); x.fillStyle = w.lvl === 'ok' ? col.go : w.lvl === 'warn' ? col.check : col.no; x.fill();
    x.globalAlpha = 1;
    text(w.lvl === 'ok' ? '✓' : w.lvl === 'warn' ? '!' : '✕', bx + 42, y + 51, `700 28px ${TXT}`, '#0a140e', 'center', u);
    x.font = `700 26px ${TXT}`; text(fit(String(w.k || ''), 540), bx + 80, y + 35, `700 26px ${TXT}`, '#fff', 'left', u);
    x.font = `400 22px ${TXT}`; text(fit(String(w.t || ''), 540), bx + 80, y + 65, `400 22px ${TXT}`, '#c9d6cc', 'left', u);
  });
  // Schluss
  a = eo(ph(13.6, 14.2));
  if (a > 0) {
    x.globalAlpha = a * 0.82; box(40, 520, 640, 150, 20, 'rgba(8,16,12,.86)'); x.globalAlpha = 1;
    text('Der Entscheid fällt vor Ort', W / 2, 588 + (1 - a) * 12, `700 50px ${NUM}`, '#fff', 'center', a);
    text('Wind, Wolken und Schirme am Start anschauen', W / 2, 636, `500 25px ${TXT}`, '#c9d6cc', 'center', a);
  }
  text(`AFC · Prognose von ${whenTxt(D.saved || S.plan.fetchedAt)}${sc?.draped ? ' · Luftbild © swisstopo' : ''} · AFC kann Fehler machen`, W / 2, 1262, `500 18px ${TXT}`, '#8fa095', 'center', 1);
}
/* ---- Video aufnehmen (so lange wie der Film) und danach teilen oder sichern */
function briefRecord() {
  const cv = $('#briefC'), btn = $('#briefRec');
  if (!BR.data || !cv || BR.rec) return;
  if (BR.file) return briefSend();
  const mime = ['video/mp4;codecs=avc1.42E01E', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm'].find(m => { try { return MediaRecorder.isTypeSupported(m); } catch { return false; } });
  if (!mime) { toast('Dieses Gerät kann hier kein Video aufnehmen.'); return; }
  let rec;
  try { rec = new MediaRecorder(cv.captureStream(30), { mimeType: mime, videoBitsPerSecond: 5000000 }); } catch (e) { toast('Die Aufnahme liess sich nicht starten: ' + errTxt(e)); return; }
  const parts = [], D = BR.data, tok = BR.tok;
  rec.ondataavailable = e => { if (e.data?.size) parts.push(e.data); };
  rec.onstop = () => {
    if (tok !== BR.tok) return;
    BR.rec = null;
    const ext = mime.startsWith('video/mp4') ? 'mp4' : 'webm';
    BR.file = new File(parts, `${D.file || `AFC-Briefing-${D.s.id}-${D.date}`}.${ext}`, { type: mime.split(';')[0] });
    btn.disabled = false; btn.textContent = navigator.canShare?.({ files: [BR.file] }) ? 'Video teilen' : 'Video sichern';
    toast('Das Video ist bereit.');
  };
  BR.rec = rec; BR.t = 0; btn.disabled = true; btn.textContent = 'Aufnahme läuft …';
  rec.start(); briefPlay(true);
}
function briefRecEnd() { BR.playing = false; BR.t = BR.len; briefSync(); try { BR.rec?.stop(); } catch { BR.rec = null; } }
async function briefSend() {
  const f = BR.file, D = BR.data;
  if (!f || !D) return;
  if (navigator.canShare?.({ files: [f] })) {
    try { await navigator.share({ files: [f], title: D.title || 'AFC Briefing ' + D.s.name, text: D.text || briefText(D) }); } catch (e) { if (e.name !== 'AbortError') toast('Teilen nicht möglich: ' + errTxt(e)); }
    return;
  }
  const u = URL.createObjectURL(f), a = document.createElement('a');
  a.href = u; a.download = f.name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 4000);
}
/** Briefing als Beitrag in die Gruppe: die anderen sehen den Film mit ihrem aktuellen Stand der Prognose. */
async function briefShare() {
  const D = BR.data;
  if (!D) return;
  if (!ME.user) { toast('Zum Teilen in der Gruppe brauchst du ein Konto.'); return; }
  const btn = $('#briefShare'); btn.disabled = true;
  try {
    groupSet(await jsonPost('/api/community', D.recap || D.dayclip ? { kind: 'report', text: D.text } : { kind: 'brief', siteId: D.s.id, siteName: D.s.name, date: D.date, text: briefText(D) }));
    toast('In der Gruppe geteilt'); btn.textContent = 'Geteilt ✓';
  } catch (e) { btn.disabled = false; toast('Nicht geteilt: ' + errTxt(e)); }
}

/* ------------------------------------------------------------------ Tagesclip (Lars 2026-11-26): der Tag als kurzer Film zum Teilen.
   Die Sonne zieht von 9 bis 17 Uhr über das Gelände, der Wind fliesst als Lichtstrom, jeder Startplatz leuchtet als Säule
   so hoch und hell wie sein Score zur Stunde. Läuft im Rahmen des Briefings (Aufnahme, Teilen, Gruppe). */
const DC_LEN = 17, DC_H0 = 9, DC_H1 = 17;
const dcHour = t => DC_H0 + (DC_H1 - DC_H0) * Math.min(1, Math.max(0, (t - 2.4) / 10.6));
const DC_SAY = { go: 'Guter Flugtag', ready: 'Guter Flugtag', check: 'Flugtag mit Fragezeichen', wait: 'Eher schwacher Tag', no: 'Kein Flugtag', none: 'Ohne Bewertung' };
/** Score eines Startplatzes zur Stunde h (auch zwischen vollen Stunden, weich gemischt). */
function dcScore(o, day, h) {
  const a = o.days?.[day]?.scores || [], i = Math.floor(h) - S.plan.h0, f = h - Math.floor(h), p = a[i], q = a[i + 1];
  if (!num(p)) return num(q) && f > 0.5 ? q : null;
  return num(q) ? p + (q - p) * f : p;
}
function dayClipOpen() {
  if (!S.plan) return;
  if (!window.AFC3D?.supported()) { toast('Dieses Gerät kann den Tagesclip nicht darstellen.'); return; }
  v3dEnd();
  V3.mode = 'brief';
  Object.assign(BR, { ids: [], k: 0, file: null });
  dlg('#v3dDlg', briefShell());
  $('#v3dT').textContent = 'Tagesclip';
  const l = $('#v3dLoad span'); if (l) l.textContent = 'Tagesclip wird vorbereitet …';
  dayClipLoad();
}
function dayClipText(D) {
  const b = D.top[0], rest = D.top.slice(1);
  return `AFC ${dayName(D.day)} ${dayDate(D.day)}: ${DC_SAY[cls(D.score)]}.${b ? ` Am besten ${nmFull(b.o)} (${b.s}, ${winText(b.best)})` : ''}${rest.length ? `, danach ${rest.map(r => `${nmFull(r.o)} ${r.s}`).join(', ')}` : ''}.${D.gw ? ` ${D.gw.k === 'foehn' ? 'Föhn' : 'Bise'}-${D.gw.lvl === 'danger' ? 'Gefahr' : 'Warnung'} ab ${D.gw.h} Uhr.` : ''} Der Entscheid fällt vor Ort.`;
}
async function dayClipLoad() {
  briefStop();
  const tok = BR.tok, day = S.day, date = S.plan.dates[day];
  Object.assign(BR, { k: 0, t: 0, last: 0, file: null, len: DC_LEN });
  $('#briefProg').innerHTML = '<i><b></b></i>';
  $('#briefRec').textContent = 'Als Video speichern'; $('#briefRec').disabled = false;
  $('#v3dLoad').hidden = false;
  try {
    const all = S.plan.sites.filter(o => !o.blocked && num(o.lat) && num(o.lon)), fav = all.filter(o => S.fav.has(o.id));
    const pool = fav.length >= 2 ? fav : all, best = o => o.days?.[day]?.best;
    const top = pool.filter(o => num(best(o)?.score)).sort((a, b) => best(b).score - best(a).score).slice(0, 3).map(o => ({ o, s: best(o).score, best: best(o) }));
    const c = top[0]?.o || pool[0];
    if (!c) throw new Error('keine Startplätze');
    $('#v3dSub').textContent = `${dayName(day)} ${dayDate(day)} · ${fav.length >= 2 ? 'deine Startplätze' : 'Berner Oberland'}`;
    const hrs = []; for (let h = DC_H0; h <= DC_H1; h++) hrs.push(h);
    const [g, ds] = await Promise.all([thermalGrid().catch(() => null), Promise.all(hrs.map(h => thermalData(filmIso(date, h)).catch(() => null))), document.fonts?.load?.('700 60px "Barlow Condensed"').catch(() => {})]);
    if (tok !== BR.tok || V3.mode !== 'brief') return;
    const R = 14000, lat = c.lat, lon = c.lon;
    const dem = g ? await AFC3D.loadDem(DEM_URL, { lat, lon, radius: R }, { ...DEM_O, grid: g, timeout: 5000 }).catch(() => null) : null;
    if (tok !== BR.tok || V3.mode !== 'brief') return;
    await Promise.race([wnEnsure(lat, lon, R), new Promise(r => setTimeout(r, 4000))]);
    if (tok !== BR.tok || V3.mode !== 'brief') return;
    const sites = all.filter(o => haversineKm(lat, lon, o.lat, o.lon) * 1000 < R * 0.9);
    const face = num(c.aspects?.[0]) ? c.aspects[0] : 180;
    const D = BR.data = { dayclip: true, day, date, top, sites, ds, score: top[0]?.s ?? null, gw: gwOf(day), az0: face + 150, h: -1, sunAt: -9,
      file: `AFC-Tag-${date}`, title: `AFC ${dayName(day)} ${dayDate(day)}` };
    D.text = dayClipText(D);
    let sc = null;
    if (g) {
      try {
        sc = new AFC3D.Scene(null, g, { size: [BR_W, BR_H], interactive: false, manual: true, fov: 42 });
        sc.still = false; sc.cloudsOn = false; sc.glow = sc._glow = 1; sc.dusk = duskK();
        sc.setArea({ lat, lon, radius: R, n: dem ? 221 : 121, dem });
        sc.flyTo({ lat, lon, alt: sc.ground(lat, lon) - 300, az: D.az0, el: 33, dist: R * 2.1 }, 0);
        const d0 = ds.find(Boolean);
        if (d0 && window.AFCMotion) { D.sim = AFCMotion.wind(sc, windSampler(d0), { n: innerWidth < 700 ? 9000 : 16000, glow: true }); sc.setStreaks('wind', D.sim); }
      } catch { sc?.destroy(); sc = null; }
    }
    BR.scene = sc;
    $('#briefNote').textContent = D.text;
    $('#v3dLoad').hidden = true;
    if (noMotion()) { BR.t = 14.6; briefDraw(0); briefSync(); } else briefPlay(true);
  } catch (e) { if (tok === BR.tok) v3dFail('Der Tagesclip konnte nicht geladen werden: ' + errTxt(e)); }
}
/** Ein Bild des Tagesclips: Titel, die Stunden laufen durch (Sonne, Wind, Lichtsäulen), Schlusskarte mit den Besten. */
function dayClipDraw(dt) {
  const cv = $('#briefC'), D = BR.data, x = cv.getContext('2d'), t = BR.t, W = BR_W, H = BR_H, sc = BR.scene, day = D.day;
  const ph = (a, b) => Math.min(1, Math.max(0, (t - a) / (b - a))), eo = v => 1 - Math.pow(1 - v, 3);
  const NUM = '"Barlow Condensed", "Barlow", system-ui, sans-serif', TXT = '"Barlow", system-ui, -apple-system, sans-serif', SKY = '#6cc3e2', SOFT = '#c9d6cc';
  const col = { go: cssVar('--go'), ready: cssVar('--ready'), check: cssVar('--check'), wait: cssVar('--wait'), no: cssVar('--no'), none: '#6b7a70' };
  const text = (s, px, py, font, fill, align = 'left', a = 1) => { if (a <= 0) return; x.globalAlpha = Math.min(1, a); x.font = font; x.fillStyle = fill; x.textAlign = align; x.fillText(s, px, py); x.globalAlpha = 1; };
  const fit = (s, max, font) => { x.font = font; if (x.measureText(s).width <= max) return s; let n = s.length; while (n > 3 && x.measureText(s.slice(0, n) + '…').width > max) n--; return s.slice(0, n).trimEnd() + '…'; };
  const box = (px, py, w, h, r, fill) => { x.beginPath(); if (x.roundRect) x.roundRect(px, py, w, h, r); else x.rect(px, py, w, h); x.fillStyle = fill; x.fill(); };
  const hh = dcHour(t), hi = Math.round(hh);
  x.setTransform(1, 0, 0, 1, 0, 0); x.globalAlpha = 1; x.textBaseline = 'alphabetic';
  // Gelände: Sonne wandert, Wind wechselt zur vollen Stunde, Säulen wachsen und schrumpfen mit dem Score
  if (sc) {
    if (Math.abs(hh - D.sunAt) > 0.12 || (t < 0.05 && D.sunAt < 0)) {
      D.sunAt = hh;
      const p = AFC3D.sunAt(Date.parse(filmIso(D.date, Math.floor(hh))) + (hh % 1) * 3600000, D.sites[0]?.lat ?? 46.65, D.sites[0]?.lon ?? 7.9);
      sc.setSun({ az: p.az, elev: Math.max(9, p.elev) });
    }
    const dH = D.ds[hi - DC_H0];
    if (hi !== D.h && dH && D.sim) { D.h = hi; D.sim.setField(windSampler(dH)); }
    if (Math.abs(hh - (D.pilAt ?? -9)) > 0.04) { D.pilAt = hh; pilSet(sc, D.sites.map(o => ({ o, s: dcScore(o, day, hh) })).filter(p => num(p.s)), 1.6); }
    sc.cam.az = D.az0 + t * 4.2; sc.cam.dist = sc.R * (2.1 - 0.45 * eo(Math.min(1, t / DC_LEN)));
    sc.renderNow(dt); x.drawImage(sc.canvas, 0, 0, W, H);
  } else { const g = x.createLinearGradient(0, 0, 0, H); g.addColorStop(0, '#34526f'); g.addColorStop(1, '#16241c'); x.fillStyle = g; x.fillRect(0, 0, W, H); }
  let g = x.createLinearGradient(0, 0, 0, 420); g.addColorStop(0, 'rgba(4,10,14,.88)'); g.addColorStop(1, 'rgba(4,10,14,0)'); x.fillStyle = g; x.fillRect(0, 0, W, 420);
  g = x.createLinearGradient(0, 860, 0, H); g.addColorStop(0, 'rgba(4,10,14,0)'); g.addColorStop(0.5, 'rgba(4,10,14,.82)'); g.addColorStop(1, 'rgba(4,10,14,.95)'); x.fillStyle = g; x.fillRect(0, 860, W, H - 860);
  // Namen der Besten über ihren Säulen (zur laufenden Stunde)
  const mid = 1 - ph(13.1, 13.6);
  if (sc && mid > 0) D.top.forEach((r, i) => {
    const p = sc.project(sc.toLocal(r.o.lat, r.o.lon, null)), s = dcScore(r.o, day, hh), a = eo(ph(2.2 + i * 0.25, 2.9 + i * 0.25)) * mid;
    if (!p || p.y < 330 || p.y > 900 || p.x < 30 || p.x > W - 30 || a <= 0) return;
    const lbl = `${nmFull(r.o)}${num(s) ? ' ' + Math.round(s) : ''}`, f = `600 24px ${TXT}`; x.font = f; const w = x.measureText(lbl).width + 26;
    const bx = Math.min(W - w - 16, Math.max(16, p.x - w / 2)), by = p.y + 18;
    x.globalAlpha = a * 0.85; box(bx, by, w, 38, 19, 'rgba(4,10,14,.78)'); x.globalAlpha = 1;
    text(lbl, bx + w / 2, by + 27, f, num(s) ? col[cls(s)] : SOFT, 'center', a);
  });
  // Kopf: Tag und Aussage
  let a = eo(ph(0.15, 0.9));
  x.save(); if ('letterSpacing' in x) x.letterSpacing = '5px';
  text('AFC TAGESCLIP', 40, 92 - (1 - a) * 18, `600 26px ${TXT}`, SKY, 'left', a); x.restore();
  const dl = new Date(D.date + 'T12:00').toLocaleDateString('de-CH', { weekday: 'long', day: 'numeric', month: 'long' });
  let fs = 70; x.font = `700 ${fs}px ${NUM}`; while (fs > 46 && x.measureText(dl).width > 640) { fs -= 2; x.font = `700 ${fs}px ${NUM}`; }
  text(fit(dl, 640, `700 ${fs}px ${NUM}`), 40, 172, `700 ${fs}px ${NUM}`, '#fff', 'left', eo(ph(0.3, 1.1)));
  const c = cls(D.score);
  text(DC_SAY[c], 40, 224, `600 36px ${TXT}`, c === 'none' ? SOFT : col[c], 'left', eo(ph(0.8, 1.5)));
  // Föhn/Bise: Warnstreifen mit pulsierendem Rand
  if (D.gw) {
    const u = eo(ph(1.6, 2.2)) * mid, pu = 0.55 + 0.45 * Math.sin(t * 4);
    if (u > 0) {
      x.globalAlpha = u; box(40, 252, 640, 60, 14, 'rgba(60,8,8,.72)');
      x.lineWidth = 3; x.strokeStyle = `rgba(255,${D.gw.lvl === 'danger' ? 70 : 150},70,${(0.5 + 0.5 * pu).toFixed(3)})`; x.stroke(); x.globalAlpha = 1;
      text(`${D.gw.k === 'foehn' ? 'Föhn' : 'Bise'}: ${D.gw.lvl === 'danger' ? 'Gefahr' : 'Vorsicht'} ab ${D.gw.h} Uhr`, 64, 292, `700 28px ${TXT}`, '#ffd2c4', 'left', u);
    }
  }
  // Mitte: die Uhr läuft, darunter das Band der Stunden (Farbe = bester Score der Gegend zur Stunde)
  a = eo(ph(2, 2.7)) * mid;
  if (a > 0) {
    const hr = Math.floor(hh), mi = Math.floor((hh % 1) * 60 / 15) * 15;
    text(`${hr}:${String(mi).padStart(2, '0')}`, 40, 1060, `700 120px ${NUM}`, '#fff', 'left', a);
    const now = D.sites.map(o => ({ o, s: dcScore(o, day, hh) })).filter(p => num(p.s)).sort((p, q) => q.s - p.s)[0];
    if (now) {
      text('Jetzt am besten', 300, 990, `500 26px ${TXT}`, '#a9b9ad', 'left', a);
      text(fit(nmFull(now.o), 380, `700 46px ${NUM}`), 300, 1042, `700 46px ${NUM}`, '#fff', 'left', a);
      const sv = Math.round(now.s), sc2 = cls(sv); x.font = `700 46px ${NUM}`;
      text(String(sv), 680, 1042, `700 46px ${NUM}`, col[sc2], 'right', a);
    }
    const n = DC_H1 - DC_H0 + 1, bw = 640 / n;
    for (let i = 0; i < n; i++) {
      const h = DC_H0 + i, s = Math.max(-1, ...D.sites.map(o => o.days?.[day]?.scores?.[h - S.plan.h0] ?? -1)), on = h <= hh + 0.5;
      x.globalAlpha = a * (on ? 1 : 0.35); box(40 + i * bw, 1100, bw - 4, 14, 5, s >= 0 ? col[cls(s)] : 'rgba(255,255,255,.2)'); x.globalAlpha = 1;
      if (i % 2 === 0) text(String(h), 40 + i * bw + (bw - 4) / 2, 1146, `500 21px ${TXT}`, '#a9b9ad', 'center', a);
    }
    const px = 40 + (hh - DC_H0 + 0.5) * bw - 2;
    x.globalAlpha = a; x.beginPath(); x.arc(px, 1107, 11, 0, 7); x.fillStyle = '#fff'; x.fill(); x.globalAlpha = 1;
  }
  // Schluss: die drei Besten des Tages
  a = eo(ph(13.4, 14.1));
  if (a > 0) {
    x.fillStyle = `rgba(4,10,14,${(0.5 * a).toFixed(3)})`; x.fillRect(0, 0, W, H);
    text('Die Besten heute', 40, 420 + (1 - a) * 16, `700 58px ${NUM}`, '#fff', 'left', a);
    D.top.forEach((r, i) => {
      const u = eo(ph(13.7 + i * 0.3, 14.4 + i * 0.3)), y = 470 + i * 150, bx = 40 + (1 - u) * 40, k = cls(r.s);
      if (u <= 0) return;
      x.globalAlpha = u * 0.88; box(bx, y, 640, 128, 20, 'rgba(8,16,20,.86)'); x.globalAlpha = 1;
      x.globalAlpha = u; x.beginPath(); x.arc(bx + 66, y + 64, 40, 0, 7); x.fillStyle = col[k]; x.fill(); x.globalAlpha = 1;
      text(String(r.s), bx + 66, y + 80, `700 44px ${NUM}`, '#0a140e', 'center', u);
      text(fit(nmFull(r.o), 500, `700 42px ${NUM}`), bx + 128, y + 58, `700 42px ${NUM}`, '#fff', 'left', u);
      text(`${winText(r.best)} · ${DECISION[k]}`, bx + 128, y + 98, `500 26px ${TXT}`, SOFT, 'left', u);
    });
    if (!D.top.length) text('Heute ohne Fenster', 40, 520, `500 32px ${TXT}`, SOFT, 'left', a);
    const u = eo(ph(15, 15.6));
    text('Der Entscheid fällt vor Ort', W / 2, 1060, `700 44px ${NUM}`, '#fff', 'center', u);
    text('Wind, Wolken und Schirme am Start anschauen', W / 2, 1104, `500 24px ${TXT}`, SOFT, 'center', u);
  }
  text(`AFC · Prognose von ${whenTxt(S.plan.fetchedAt)}${sc?.dem ? ' · Gelände © swisstopo' : ''} · AFC kann Fehler machen`, W / 2, 1262, `500 18px ${TXT}`, '#8fa095', 'center', 1);
}

/* ------------------------------------------------------------------ Saison-Rückblick: das Flugjahr als kurzer Film (läuft im Rahmen des Briefings) */
const RC_LEN = 22;
const recapYears = () => [...new Set((LB.data?.flights || []).map(f => f.date.slice(0, 4)))].sort().reverse();
const recapYear = () => { const ys = recapYears(); return LB.year !== 'all' && ys.includes(LB.year) ? LB.year : ys[0] || null; };
function recapText(st) {
  const L = LG(), fl = n => `${n} ${n === 1 ? 'Flug' : 'Flüge'}`;
  return `Mein Flugjahr ${st.year}: ${fl(st.n)}${st.min ? `, ${L.fmtDur(st.min)} h in der Luft` : ''} an ${st.days} ${st.days === 1 ? 'Tag' : 'Tagen'}${st.sites.length > 1 ? `, ${st.sites.length} Startplätze` : ''}.${st.longest ? ` Längster Flug ${L.fmtDur(st.longest.durMin)} h${st.longest.siteName ? ` (${st.longest.siteName})` : ''}.` : ''}${st.highest ? ` Höchster Punkt ${Math.round(st.highest.maxAlt)} m.` : ''}`;
}
function recapOpen(y = recapYear()) {
  if (!y || !LG()) { toast('Für den Rückblick braucht es mindestens einen Flug im Flugbuch.'); return; }
  v3dEnd();
  V3.mode = 'brief';
  Object.assign(BR, { ids: [], k: 0, file: null });
  dlg('#v3dDlg', briefShell({ y, years: recapYears() }));
  recapLoad(y);
}
async function recapLoad(y) {
  briefStop();
  const tok = BR.tok, st = LG().seasonStats(LB.data.flights, y);
  Object.assign(BR, { k: 0, t: 0, last: 0, file: null, len: RC_LEN });
  $('#v3dSub').textContent = `Flugjahr ${y} · ${st.n} ${st.n === 1 ? 'Flug' : 'Flüge'}`;
  $('#briefProg').innerHTML = '<i><b></b></i>';
  $('#briefRec').textContent = 'Als Video speichern'; $('#briefRec').disabled = false;
  $$('#v3dDlg [data-act="recapyear"]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.v === y)));
  $('#v3dLoad').hidden = false;
  try {
    const [g] = await Promise.all([thermalGrid().catch(() => null), document.fonts?.load?.('700 60px "Barlow Condensed"').catch(() => {})]);
    if (tok !== BR.tok || V3.mode !== 'brief') return;
    // Schauplatz: der meistbesuchte Startplatz mit bekannter Lage, sonst der Start der ersten Spur. Darüber die Spuren des Jahres.
    const home = S.plan ? st.sites.map(x => x.id && siteById(x.id)).find(x => x && num(x.lat)) || null : null;
    const tr = st.flights.filter(f => f.track?.line?.length > 2);
    const c = home ? { lat: home.lat, lon: home.lon } : tr[0] ? { lat: tr[0].track.line[0][0], lon: tr[0].track.line[0][1] } : null;
    const az0 = (num(home?.aspects?.[0]) ? home.aspects[0] : 180) + 135;
    let sc = null, shown = 0;
    if (c && g && window.AFC3D?.supported() && g.la0 < c.lat && c.lat < g.la0 + g.ny * g.dla && g.lo0 < c.lon && c.lon < g.lo0 + g.nx * g.dlo) {
      const near = tr.filter(f => haversineKm(c.lat, c.lon, f.track.line[0][0], f.track.line[0][1]) < 5).slice(-40);
      const ext = Math.max(0, ...near.flatMap(f => f.track.line.map(p => haversineKm(c.lat, c.lon, p[0], p[1])))) * 1000;
      const R = Math.round(Math.min(11000, Math.max(5200, ext * 1.1 + 600)));
      const dem = await AFC3D.loadDem(DEM_URL, { ...c, radius: R }, { ...DEM_O, grid: g, timeout: 4000 }).catch(() => null);
      if (tok !== BR.tok || V3.mode !== 'brief') return;
      try {
        sc = new AFC3D.Scene(null, g, { size: [BR_W, BR_H], interactive: false, manual: true, fov: 42 });
        sc.setArea({ ...c, radius: R, n: dem ? 221 : 121, dem });
        sc.flyTo({ ...c, alt: sc.ground(c.lat, c.lon) - R * 0.04, az: az0, el: 25, dist: R * 1.6 }, 0);
        sc.setSun({ az: 215, elev: 38 });
        const kLon = Math.cos(c.lat * D2R) * 111320, inside = p => Math.abs(p[0] - c.lat) * 111320 < R * 0.97 && Math.abs(p[1] - c.lon) * kLon < R * 0.97;
        const lines = near.map(f => { const l = f.track.line, n = l.findIndex(p => !inside(p)); return (n < 0 ? l : l.slice(0, n)).map(p => [p[0], p[1], Math.max(p[2], sc.ground(p[0], p[1]) + 4)]); }).filter(l => l.length > 1);
        shown = lines.length;
        sc.setLines('trkH', lines.map(pts => ({ pts, color: [0, 0, 0, 0.4], width: 5.5 })), { xray: false });
        sc.setLines('trk', lines.map(pts => ({ pts, color: [1, 0.8, 0.32, 0.95], width: 2.8 })), { xray: true });
        sc.setDrape(BASES.photo.url);
      } catch { sc?.destroy(); sc = null; }
    }
    const D = BR.data = { recap: true, st, az0, name: ME.user?.name?.split(' ')[0] || '', file: `AFC-Rueckblick-${y}`, title: `Mein Flugjahr ${y}`, text: recapText(st) };
    $('#briefNote').textContent = D.text + (shown ? ` Im Hintergrund: ${home ? home.name : 'dein Fluggebiet'} mit ${shown === 1 ? 'deiner Spur' : `${shown} deiner Spuren`}.` : '');
    BR.scene = sc;
    $('#v3dLoad').hidden = true;
    if (noMotion()) { BR.t = 7.6; briefDraw(0); briefSync(); } else briefPlay(true);
  } catch (e) { if (tok === BR.tok) v3dFail('Der Rückblick konnte nicht geladen werden: ' + errTxt(e)); }
}
/** Ein Bild des Rückblicks zum Zeitpunkt BR.t: Titel, Zahlen, Monate, Höhepunkte, Startplätze, Schluss. */
function recapDraw(dt) {
  const cv = $('#briefC'), D = BR.data, st = D.st, L = LG();
  const x = cv.getContext('2d'), t = BR.t, W = BR_W, H = BR_H, sc = BR.scene;
  const ph = (a, b) => Math.min(1, Math.max(0, (t - a) / (b - a))), eo = v => 1 - Math.pow(1 - v, 3);
  const win = (a, b) => eo(ph(a, a + 0.6)) * (1 - ph(b - 0.45, b));
  const NUM = '"Barlow Condensed", "Barlow", system-ui, sans-serif', TXT = '"Barlow", system-ui, -apple-system, sans-serif', SKY = '#6cc3e2', SOFT = '#c9d6cc', GOLD = '#ffcc52';
  const text = (s, px, py, font, fill, align = 'left', a = 1) => { if (a <= 0) return; x.globalAlpha = Math.min(1, a); x.font = font; x.fillStyle = fill; x.textAlign = align; x.fillText(s, px, py); x.globalAlpha = 1; };
  const fit = (s, max, font) => { x.font = font; if (x.measureText(s).width <= max) return s; let n = s.length; while (n > 3 && x.measureText(s.slice(0, n) + '…').width > max) n--; return s.slice(0, n).trimEnd() + '…'; };
  const box = (px, py, w, h, r, fill) => { x.beginPath(); if (x.roundRect) x.roundRect(px, py, w, h, r); else x.rect(px, py, w, h); x.fillStyle = fill; x.fill(); };
  const fl = n => (n === 1 ? 'Flug' : 'Flüge'), dateLong = d => new Date(d + 'T12:00').toLocaleDateString('de-CH', { weekday: 'long', day: 'numeric', month: 'long' });
  const where = f => [f.siteName, ddmm(f.date)].filter(Boolean).join(' · ');
  x.setTransform(1, 0, 0, 1, 0, 0); x.globalAlpha = 1; x.textBaseline = 'alphabetic';
  if (sc) { sc.cam.az = D.az0 + t * 4.4; sc.renderNow(dt); x.drawImage(sc.canvas, 0, 0, W, H); }
  else { const g = x.createLinearGradient(0, 0, 0, H); g.addColorStop(0, '#34526f'); g.addColorStop(1, '#16241c'); x.fillStyle = g; x.fillRect(0, 0, W, H); }
  // Abdunkeln: am Anfang und am Schluss bleibt das Gelände heller
  const dim = 0.3 + 0.3 * ph(2.6, 3.6) - 0.22 * ph(20.4, 21.2);
  x.fillStyle = `rgba(6,14,10,${dim.toFixed(3)})`; x.fillRect(0, 0, W, H);
  let g = x.createLinearGradient(0, 0, 0, 380); g.addColorStop(0, 'rgba(6,14,10,.9)'); g.addColorStop(1, 'rgba(6,14,10,0)'); x.fillStyle = g; x.fillRect(0, 0, W, 380);
  g = x.createLinearGradient(0, 900, 0, H); g.addColorStop(0, 'rgba(6,14,10,0)'); g.addColorStop(1, 'rgba(6,14,10,.94)'); x.fillStyle = g; x.fillRect(0, 900, W, H - 900);
  // Kopf
  let a = eo(ph(0.15, 0.9));
  x.save(); if ('letterSpacing' in x) x.letterSpacing = '5px';
  text('AFC RÜCKBLICK', 40, 92 - (1 - a) * 18, `600 26px ${TXT}`, SKY, 'left', a); x.restore();
  text(st.year, W - 40, 96, `700 44px ${NUM}`, '#fff', 'right', eo(ph(3.2, 3.9)) * (1 - ph(20.3, 20.7)));
  const head = (s, a2) => text(s, 40, 232 + (1 - Math.min(1, a2)) * 14, `700 62px ${NUM}`, '#fff', 'left', a2);
  // 1 Titel
  a = win(0.3, 3.3);
  if (a > 0) {
    text(D.name ? `${D.name}, dein Flugjahr` : 'Dein Flugjahr', W / 2, 560, `500 44px ${TXT}`, SOFT, 'center', a);
    x.save(); x.translate(W / 2, 800); const z = 0.86 + 0.14 * eo(ph(0.3, 1.5)); x.scale(z, z);
    text(st.year, 0, 0, `700 290px ${NUM}`, '#fff', 'center', a); x.restore();
    x.globalAlpha = a; x.fillStyle = GOLD; x.fillRect(W / 2 - 120 * eo(ph(0.9, 1.8)), 850, 240 * eo(ph(0.9, 1.8)), 6); x.globalAlpha = 1;
  }
  // 2 Die grossen Zahlen
  if (t > 3 && t < 8.5) {
    head('Das war deine Saison', win(3.2, 8.4));
    const rows = [[k => String(Math.round(st.n * k)), fl(st.n)], st.min ? [k => L.fmtDur(Math.round(st.min * k)), 'Stunden in der Luft'] : null, [k => String(Math.round(st.days * k)), st.days === 1 ? 'Flugtag' : 'Flugtage'], st.km >= 1 ? [k => String(Math.round(st.km * k)), 'Kilometer vom Start zur Landung'] : null].filter(Boolean);
    rows.forEach(([val, label], i) => {
      const t0 = 3.5 + i * 0.5, u = eo(ph(t0, t0 + 0.7)) * (1 - ph(7.95, 8.4)), y = 430 + i * 205;
      text(val(eo(ph(t0, t0 + 1.9))), 40 - (1 - Math.min(1, u)) * 30, y, `700 150px ${NUM}`, i === 0 ? GOLD : '#fff', 'left', u);
      text(label, 44, y + 46, `500 32px ${TXT}`, SOFT, 'left', u);
    });
  }
  // 3 Monate
  if (t > 8 && t < 13) {
    const out = 1 - ph(12.35, 12.8), byMin = st.min > 0, v = m => (byMin ? m.min : m.n), mx = Math.max(1, ...st.per.map(v)), topI = st.per.reduce((b, m, i) => (v(m) > v(st.per[b]) ? i : b), 0);
    head(byMin ? 'Flugstunden je Monat' : 'Flüge je Monat', win(8.4, 12.8));
    st.per.forEach((m, i) => {
      const u = eo(ph(8.6 + i * 0.07, 9.5 + i * 0.07)), h = (v(m) ? 14 + 420 * v(m) / mx : 5) * u, bx = 48 + i * 52;
      x.globalAlpha = out * (u > 0 ? 1 : 0); box(bx, 880 - h, 44, h, 8, i === topI && v(m) ? GOLD : v(m) ? 'rgba(255,255,255,.86)' : 'rgba(255,255,255,.22)'); x.globalAlpha = 1;
      text(MONTHS[i].slice(0, 1), bx + 22, 922, `600 26px ${TXT}`, i === topI ? '#fff' : '#a9b9ad', 'center', out * eo(ph(8.4, 9)));
    });
    const tm = st.per[topI], u = eo(ph(10.2, 10.9)) * out;
    if (v(tm)) {
      text('Stärkster Monat', 40, 1010, `500 28px ${TXT}`, SKY, 'left', u);
      text(MONTHS[topI], 40 - (1 - Math.min(1, u)) * 24, 1086, `700 84px ${NUM}`, '#fff', 'left', u);
      text(`${tm.n} ${fl(tm.n)}${tm.min ? ' · ' + L.fmtDur(tm.min) + ' h' : ''}`, 40, 1134, `500 30px ${TXT}`, SOFT, 'left', u);
    }
  }
  // 4 Höhepunkte
  if (t > 12.4 && t < 17.7) {
    const out = 1 - ph(17.15, 17.6), bd = st.bestDay;
    head('Deine Höhepunkte', win(12.8, 17.6));
    const cards = [
      bd && st.days > 1 ? ['Bester Tag', dateLong(bd.date), `${bd.n} ${fl(bd.n)}${bd.min ? ' · ' + L.fmtDur(bd.min) + ' h in der Luft' : ''}`] : null,
      st.longest ? ['Längster Flug', L.fmtDur(st.longest.durMin) + ' h', where(st.longest)] : null,
      st.highest ? ['Höchster Punkt', Math.round(st.highest.maxAlt) + ' m', where(st.highest)] : null,
      st.farthest && st.farthest.km >= 1 ? ['Weitester Flug', String(st.farthest.km).replace('.', ',') + ' km', where(st.farthest)] : null,
      st.climb ? ['Stärkstes Steigen', '+' + st.climb.track.climbMax.toFixed(1).replace('.', ',') + ' m/s', where(st.climb)] : null
    ].filter(Boolean).slice(0, 4);
    cards.forEach(([k, val, sub], i) => {
      const u = eo(ph(12.9 + i * 0.55, 13.6 + i * 0.55)) * out, y = 300 + i * 212, bx = 40 - (1 - Math.min(1, u)) * 60;
      if (u <= 0) return;
      x.globalAlpha = u; box(bx, y, 640, 188, 22, 'rgba(8,16,12,.8)'); box(bx, y + 24, 6, 140, 3, GOLD); x.globalAlpha = 1;
      text(k, bx + 34, y + 50, `500 27px ${TXT}`, SKY, 'left', u);
      const f = k === 'Bester Tag' ? `700 58px ${NUM}` : `700 78px ${NUM}`;
      text(fit(val, 580, f), bx + 34, y + (k === 'Bester Tag' ? 118 : 124), f, '#fff', 'left', u);
      text(fit(sub, 580, `500 25px ${TXT}`), bx + 34, y + 162, `500 25px ${TXT}`, SOFT, 'left', u);
    });
    if (!cards.length) text('Trage Dauer und Höhe ein oder lade IGC-Dateien: dann stehen hier deine Höhepunkte.', W / 2, 640, `500 26px ${TXT}`, SOFT, 'center', win(12.9, 17.6));
  }
  // 5 Startplätze
  if (t > 17.2 && t < 20.9) {
    const out = 1 - ph(20.35, 20.8), top = st.sites.slice(0, 4), mx = Math.max(1, ...top.map(s => s.n));
    head(st.sites.length === 1 ? 'Dein Startplatz' : 'Deine Startplätze', win(17.6, 20.8));
    top.forEach((s, i) => {
      const u = eo(ph(17.7 + i * 0.3, 18.4 + i * 0.3)) * out, k = eo(ph(17.9 + i * 0.3, 19.2 + i * 0.3)), y = 380 + i * 168;
      let px = 54; x.font = `700 ${px}px ${NUM}`;
      while (px > 40 && x.measureText(s.name).width > 470) { px -= 2; x.font = `700 ${px}px ${NUM}`; }
      text(fit(s.name, 470, `700 ${px}px ${NUM}`), 40, y, `700 ${px}px ${NUM}`, '#fff', 'left', u);
      text(`${s.n}×${s.min ? ' · ' + L.fmtDur(s.min) + ' h' : ''}`, W - 40, y, `600 32px ${NUM}`, SOFT, 'right', u);
      x.globalAlpha = Math.min(1, u); box(40, y + 22, 640, 14, 7, 'rgba(255,255,255,.16)'); if (k > 0.01) box(40, y + 22, Math.max(14, 640 * s.n / mx * k), 14, 7, i === 0 ? GOLD : 'rgba(255,255,255,.86)'); x.globalAlpha = 1;
    });
    if (st.sites.length > 4) text(`und ${st.sites.length - 4} ${st.sites.length - 4 === 1 ? 'weiterer' : 'weitere'}`, 40, 380 + 4 * 168 - 30, `500 28px ${TXT}`, SOFT, 'left', eo(ph(19.1, 19.7)) * out);
  }
  // 6 Schluss
  a = eo(ph(20.7, 21.4));
  if (a > 0) {
    x.globalAlpha = a * 0.84; box(40, 500, 640, 250, 24, 'rgba(8,16,12,.86)'); x.globalAlpha = 1;
    text(`Flugjahr ${st.year}`, W / 2, 596 + (1 - a) * 14, `700 84px ${NUM}`, '#fff', 'center', a);
    text(`${st.n} ${fl(st.n)}${st.min ? ' · ' + L.fmtDur(st.min) + ' h' : ''} · ${st.days} ${st.days === 1 ? 'Flugtag' : 'Flugtage'}`, W / 2, 652, `600 32px ${TXT}`, GOLD, 'center', a);
    text('Auf viele weitere schöne Flüge', W / 2, 706, `500 27px ${TXT}`, SOFT, 'center', a);
  }
  text(`AFC · aus deinem Flugbuch${sc?.draped ? ' · Luftbild © swisstopo' : ''}`, W / 2, 1262, `500 18px ${TXT}`, '#8fa095', 'center', 1);
}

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
/** Punkt am Reiter, wenn andere etwas Neues geschrieben haben. */
function groupDot() {
  const b = $('.tabs [data-tab="group"]');
  if (!b) return;
  const seen = store.get('grpSeen', '') || '';
  const fresh = (G.data?.posts || []).some(p => !p.mine && (p.at > seen || p.replies.some(r => !r.mine && r.at > seen)));
  b.classList.toggle('has-new', (fresh || schoolUnseen().length > 0) && S.tab !== 'group');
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
  el.innerHTML = `${grpSwitchHtml()}${top}
    ${plans.length ? `<div class="panel"><h3>Wer geht fliegen?</h3>${plans.map(groupPostHtml).join('')}</div>` : ''}
    <div class="panel"><h3>Teilen ${esc(where)}</h3>${groupFormHtml()}</div>
    <div class="grp-feed">${feed.length ? feed.map(groupPostHtml).join('') : `<div class="panel"><p class="fine" style="margin:0">${c ? `Noch keine Beiträge ${esc(where)}. Was hier steht, sehen nur die ${c.students + c.teachers.length} Mitglieder.` : 'Noch keine Beiträge. Schreib, wie dein Flug war, wo die Thermik ging oder wann du fliegen gehst.'}</p></div>`}</div>
    <p class="fine" style="text-align:center">${c ? `Nur für Mitglieder von «${esc(c.name)}». ` : 'Für alle Piloten mit einem AFC-Konto. '}Beiträge bleiben 14 Tage sichtbar.</p>`;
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
  num(r?.cloudMargin) ? ['Wolkenbasis', `${Math.round(r.cloudMargin / 50) * 50} m über Start`] : null,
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
    closeDlg($('#msgDlg')); toast('Danke! Das hilft AFC, solche Tage besser einzuschätzen.');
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
  if (h < 9) return '';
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
      ${rest ? `<p class="fine">An ${rest} weiteren ${rest === 1 ? 'Platz' : 'Plätzen'} sammelt AFC noch Rückmeldungen (ab 3 pro Platz).</p>` : ''}`;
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
    ${(u.speed || []).length ? `<h3 class="adm-h">Ladezeit auf den Geräten</h3><div class="adm-fb">${u.speed.map(x => { const n = x.u1 + x.u3 + x.o3; return `<div class="adm-f"><div class="adm-f-h"><b>${esc(SPEED_NAMES[x.view] || x.view)}</b><small>${n}× geöffnet</small></div><small>${Math.round(x.u1 / n * 100)} % unter 1 s · ${Math.round(x.u3 / n * 100)} % 1–3 s · ${Math.round(x.o3 / n * 100)} % über 3 s</small></div>`; }).join('')}</div><p class="fine" style="margin:4px 0 0">Ziel: alles, was man öffnet, unter 1 Sekunde.</p>` : ''}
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
  if (['decide', 'map', 'learn', 'go', 'book', 'group', 'profile'].includes(t)) { S.tab = t === 'map' && RUHIG() ? 'decide' : t; if (t === 'map' && RUHIG()) sheetSnap(0, true); }   // «lage» gibt es nicht mehr: dann Entscheid
  applyTheme();
  renderMe();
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
  loadPlan();
  document.documentElement.classList.toggle('ruhig', MO.calm);
  if (INTRO3D.want) setTimeout(introFlight, Math.max(0, openerUntil - performance.now() - 450));
  lbLoad().then(async () => { if (await lbAlignBefore()) toast('Deine Flüge aus dem Profil stehen jetzt auch im Flugbuch.'); lbSyncProfile(); if (S.tab === 'decide') renderDecide(); }).catch(() => {});
  loadStatus(); setInterval(() => { if (!document.hidden) loadStatus(); }, 15 * 60000);
  myLoad(); useInit();
  if (goPlugin()) { setTimeout(goAutoUpload, 2500); document.addEventListener('visibilitychange', () => { if (!document.hidden) goAutoUpload(); }); }   // AFC Go: Flüge vom iPhone ins Flugbuch
  if (new URLSearchParams(location.search).has('anflug')) INTRO3D.want = true;   // zum Ansehen: /?anflug=1 zeigt den Anflug jedes Mal
  if ((store.get('intro') ?? 0) < INTRO_VER) { INTRO3D.after = INTRO3D.want; INTRO3D.want = false; setTimeout(() => { if (!$('#msgDlg').open && !$('#siteDlg').open) showIntro(0, INTRO_FIRST); }, Math.max(600, openerUntil - performance.now() + 150)); }
  setInterval(() => { if (!document.hidden) { loadPlan(); loadWatch(); } }, 5 * 60000);
  setTimeout(() => groupLoad().catch(() => {}), 2500); setInterval(() => { if (!document.hidden && ME.user) groupLoad().catch(() => {}); }, 10 * 60000);
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
    navigator.serviceWorker.addEventListener('message', e => { if (e.data?.type === 'open') applyDeepLink(e.data.url); });
  }
  pushInit().then(() => { renderPush(); pushSync(); });
  loadWatch().then(() => { if (S.tab === 'decide') renderDecide(); });
  if (store.get('sort') === 'near') locateNear();
  if (/[?&](tab|site|quick|brief|grp)=/.test(location.search)) { applyDeepLink(location.href); history.replaceState(null, '', '/'); }
  // Klassen-Link (oder nach Anmeldung/Konto noch offen): beitreten
  { const k = new URLSearchParams(location.search).get('klasse') || store.get('klasse'); if (k && ME.user) { store.del('klasse'); history.replaceState(null, '', '/'); rawFetch('/api/auth/state?klasse=' + encodeURIComponent(k)).then(r => r.json()).then(st => schoolJoinAsk(k, st.klasse)).catch(() => {}); } }
  welcomeToast();
  // Alter Betrieb ohne Konten: einmal auf die Testphase hinweisen
  if (ME.state && !ME.state.auth && !store.get('setupAsked') && store.get('intro')) setTimeout(async () => {
    if ($('#msgDlg').open || $('#siteDlg').open) return;
    store.set('setupAsked', true);
    if (await ask({ title: 'Neu: Konten für die Testphase', text: 'Damit deine Freunde AFC testen können, bekommt jeder ein eigenes Konto mit eigenem Flugbuch und Profil. Richte zuerst dein Konto ein, deine Daten werden übernommen.', ok: 'Konto einrichten', cancel: 'Später' })) showGate('setup');
  }, 1500);
})();

/* ------------------------------------------------------------------ Flugfilm (Lars 2026-12-12): nach dem Flug läuft die eigene Spur
   als 15-Sekunden-Film durch die echte 3D-Welt (welt3.js), mit den Bärten des Flugs und Wolken an der prognostizierten Basis.
   Bild für Bild gezeichnet (flugfilm.js, Regie in flugfilm-regie.js), als MP4 speicher- und teilbar. Nach einem IGC-Import startet er von selbst. */
const FFM = { film: null, tok: 0, blob: null, busy: false };
const ffAutoOn = () => store.get('ffAuto') !== false;
/** Kann dieses Gerät die echte Welt zeichnen? WebGPU, sonst WebGL2. */
const ffCan = () => !!window.AFCWelt && (!!navigator.gpu || (() => { try { return !!document.createElement('canvas').getContext('webgl2'); } catch { return false; } })());
const ffHasTrack = f => Array.isArray(f?.track?.line) && f.track.line.length > 2;
function ffHtml(f) {
  return `<div class="ff-wrap">
    <div class="ff-film" id="ffFilm" aria-hidden="true"></div>
    <div class="ff-load" id="ffLoad"><div class="ff-bar"><i id="ffBar"></i></div><p id="ffLoadT">Die Welt um deinen Flug wird geladen …</p></div>
    <div class="ff-top"><h2 id="ffT">Flugfilm</h2><button class="x-btn" type="button" data-act="ffclose" aria-label="Schliessen">×</button></div>
    <div class="ff-ctl" id="ffCtl" hidden>
      <button class="btn sec" type="button" data-act="ffplay">${PLAY_SVG} Nochmals</button>
      <button class="btn" type="button" data-act="ffsave" id="ffSave">Als Video speichern</button>
      <label class="ff-auto fine"><input type="checkbox" id="ffAuto"${ffAutoOn() ? ' checked' : ''}> Nach jedem IGC-Import zeigen</label>
    </div>
    <div class="ff-exp" id="ffExp" hidden><div class="ff-bar"><i id="ffExpBar"></i></div><p id="ffExpT">Video wird erstellt …</p><button class="btn sec btn-sm" type="button" data-act="ffstop">Abbrechen</button></div>
  </div>`;
}
/** Film zu einem Flug zeigen. auto: nach dem Import (spielt sofort); then: danach (zum Beispiel das Flugformular). */
async function ffOpen(id, { auto = false, then = null } = {}) {
  const f = LB.data?.flights.find(x => x.id === id);
  if (!ffHasTrack(f)) { toast('Zu diesem Flug gibt es keine Spur. Mit einer IGC-Datei macht AFC daraus einen Flugfilm.'); then?.(); return; }
  if (!ffCan()) { toast('Dieses Gerät kann die 3D-Welt nicht darstellen.'); then?.(); return; }
  const d = $('#ffDlg'); if (!d) return;
  ffEnd();
  const tok = ++FFM.tok;
  FFM.then = then; FFM.id = id;
  d.innerHTML = ffHtml(f);
  if (!d.open) d.showModal();
  try {
    const tFilm = performance.now();
    const { FlugFilm } = await import('/flugfilm.js');
    if (tok !== FFM.tok) return;
    const film = FFM.film = new FlugFilm($('#ffFilm'), f, {
      webgl: !navigator.gpu, aspect: 9 / 16,
      onProgress: (_, k) => { const b = $('#ffBar'); if (b) b.style.width = Math.round(k * 100) + '%'; },
      onEnd: () => { const c = $('#ffCtl'); if (c) c.hidden = false; }
    });
    await film.ready;
    if (tok !== FFM.tok) return;
    useSpeed('flugfilm', performance.now() - tFilm);
    $('#ffLoad').classList.add('done');
    if (noMotion()) { film.seek(film.plan.T); await film.renderFrame(); $('#ffCtl').hidden = false; }
    else film.play();
    if (!auto) $('#ffCtl').hidden = false;
  } catch (e) {
    if (tok !== FFM.tok) return;
    console.error(e);
    toast('Flugfilm nicht möglich: ' + errTxt(e));
    closeDlg(d);
  }
}
function ffEnd() {
  FFM.tok++;
  try { FFM.film?.destroy(); } catch { /* schon weg */ }
  FFM.film = null; FFM.blob = null; FFM.busy = false;
}
async function ffSave() {
  const film = FFM.film, f = LB.data?.flights.find(x => x.id === FFM.id);
  if (!film || FFM.busy) return;
  if (FFM.blob) { ffShare(); return; }
  FFM.busy = true; film._abort = false;
  const ex = $('#ffExp'), bar = $('#ffExpBar'), tx = $('#ffExpT'), ctl = $('#ffCtl');
  ex.hidden = false; ctl.hidden = true;
  try {
    const small = (navigator.deviceMemory || 4) < 4 || /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && /Mac/.test(navigator.platform)) || innerWidth < 700;
    FFM.blob = await film.exportVideo({ width: small ? 720 : 1080, height: small ? 1280 : 1920, onProgress: k => { bar.style.width = Math.round(k * 100) + '%'; tx.textContent = `Video wird erstellt … ${Math.round(k * 100)} %`; } });
    FFM.name = `AFC-Flugfilm-${f?.date || 'flug'}${f?.start ? '-' + f.start.replace(':', '') : ''}.${FFM.blob.type.includes('mp4') ? 'mp4' : 'webm'}`;
    const b = $('#ffSave'); if (b) b.textContent = navigator.canShare ? 'Video teilen' : 'Video sichern';
    toast('Video fertig');
  } catch (e) {
    if (e?.name !== 'AbortError') toast('Video nicht erstellt: ' + errTxt(e));
  } finally { FFM.busy = false; ex.hidden = true; ctl.hidden = false; }
}
/** Teilen braucht ein frisches Antippen (iPhone), darum ein eigener Schritt nach dem Erstellen. */
async function ffShare() {
  const blob = FFM.blob; if (!blob) return;
  const file = new File([blob], FFM.name, { type: blob.type });
  if (navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file], title: 'Mein Flug' }); return; } catch (e) { if (e?.name === 'AbortError') return; }
  }
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = FFM.name; document.body.appendChild(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 4000);
}

/* ------------------------------------------------------------------ Webcam in 3D (Lars 2026-12-12): die gemeinsame Webcam eines Startplatzes
   steht an ihrem Ort in der echten Welt. Hineinfliegen legt ihr Foto deckungsgleich über die 3D-Welt. Wer sie hinterlegt hat, richtet sie aus
   (Standort antippen, Bild zur Deckung ziehen oder «Automatisch angleichen»). Gespeichert wird nur die Ausrichtung (geo), das Bild bleibt beim Betreiber. */
const WC = { view: null, tok: 0 };
async function wcOpen(id) {
  const s = siteById(id), c = camOf(id), d = $('#wcDlg');
  if (!s || !c || !d) return;
  if (!ffCan()) { toast('Dieses Gerät kann die 3D-Welt nicht darstellen.'); return; }
  wcEnd(); const tok = ++WC.tok;
  d.innerHTML = `<div class="wc-wrap"><div class="ff-top"><h2 id="wcT">Webcam ${esc(nmFull(s))}</h2><button class="x-btn" type="button" data-act="wcclose" aria-label="Schliessen">×</button></div><div class="wc-area" id="wcArea"><p class="wc-wait fine">Webcam-Bild und 3D-Welt werden geladen …</p></div></div>`;
  if (!d.open) d.showModal();
  try {
    const r = await fetch('/api/camimg?u=' + encodeURIComponent(c.u), { cache: 'no-store' });
    if (!r.ok) throw new Error('Die Adresse liefert kein Bild. Für 3D braucht es die Bildadresse der Webcam.');
    const at = r.headers.get('X-AFC-Image-Time'), img = URL.createObjectURL(await r.blob());
    if (tok !== WC.tok) { URL.revokeObjectURL(img); return; }
    WC.img = img;
    const { openCamView } = await import('/webcam3d.js');
    if (tok !== WC.tok) return;
    const area = $('#wcArea'); area.innerHTML = '';
    WC.view = openCamView(area, {
      site: { lat: s.lat, lon: s.lon, name: nmFull(s) }, webgl: !navigator.gpu, toast, focus: id,
      cams: [{ id, name: nmFull(s), img, geo: c.geo || null, at: at ? whenTxt(at) : '' }],
      canEdit: () => !!c.own,
      onSave: async (cid, geo) => { const j = await jsonPost('/api/cams', { id: cid, geo }, 'PUT'); CAMS.map = j.cams || CAMS.map; CAMS.at = Date.now(); }
    });
    await WC.view.ready;
  } catch (e) {
    if (tok !== WC.tok) return;
    console.error(e); toast('Webcam in 3D nicht möglich: ' + errTxt(e)); closeDlg(d);
  }
}
function wcEnd() { WC.tok++; try { WC.view?.destroy(); } catch { /* weg */ } WC.view = null; if (WC.img) { URL.revokeObjectURL(WC.img); WC.img = null; } }

/* ------------------------------------------------------------------ Am Start stehen (Gaussian Splat): ein Startplatz fotoecht zum Umschauen,
   eingebettet in die echte Welt. Liste /splats/index.json ({ sites: { <id>: true } }), je Startplatz /splats/<id>.json und die .spz-Datei. */
const SPL = { ids: new Set(), view: null, tok: 0 };
fetch('/splats/index.json').then(r => (r.ok ? r.json() : null)).then(j => { if (j?.sites) { SPL.ids = new Set(Object.keys(j.sites)); if ($('#siteDlg')?.open && S.detailData) renderSite(); } }).catch(() => {});
async function splOpen(id) {
  const s = siteById(id), d = $('#splDlg');
  if (!s || !d) return;
  splEnd(); const tok = ++SPL.tok;
  d.innerHTML = `<div class="wc-wrap"><div class="ff-top"><h2 id="splT">Am Start: ${esc(nmFull(s))}</h2><button class="x-btn" type="button" data-act="splclose" aria-label="Schliessen">×</button></div><div class="wc-area spl-area" id="splArea"></div><div class="ff-load" id="splLoad"><div class="ff-bar"><i id="splBar"></i></div><p>Der Startplatz wird geladen …</p></div><p class="spl-hint fine">Ziehen zum Umschauen, zwei Finger zum Zoomen</p></div>`;
  if (!d.open) d.showModal();
  try {
    const info = await (await fetch('/splats/' + encodeURIComponent(id) + '.json')).json();
    const { openSplatView } = await import('/startplatz-splat.js');
    if (tok !== SPL.tok) return;
    SPL.view = await openSplatView($('#splArea'), { info, base: '/splats/', webgl: !navigator.gpu, onProgress: k => { const b = $('#splBar'); if (b) b.style.width = Math.round(k * 100) + '%'; } });
    await SPL.view.ready;
    if (tok !== SPL.tok) return;
    $('#splLoad')?.classList.add('done');
    if (info.by) $('#splArea').insertAdjacentHTML('beforeend', `<p class="spl-by fine">Aufnahme ${esc(info.by)}${info.date ? ', ' + esc(info.date) : ''} · Gelände © swisstopo</p>`);
  } catch (e) {
    if (tok !== SPL.tok) return;
    console.error(e); toast('Startplatz nicht geladen: ' + errTxt(e)); closeDlg(d);
  }
}
function splEnd() { SPL.tok++; try { SPL.view?.destroy(); } catch { /* weg */ } SPL.view = null; }
