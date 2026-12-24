// Sprachen: Deutsch (Quelle), Französisch, Italienisch.
// Die App ist auf Deutsch geschrieben. Für fr/it übersetzt AFC die Texte, die Piloten sehen, mit einem Wörterbuch
// (i18n/fr.json, i18n/it.json, für «Lernen» zusätzlich i18n/fr-lernen.json …): Schlüssel ist der deutsche Text,
// Wert die Übersetzung. Texte mit Zahlen oder Namen sind Muster: «vor {0} min» -> «il y a {0} min».
// Läuft im Server (Push-Meldungen, Seiten) und im Browser (als /i18n.js: übersetzt die Anzeige laufend, siehe startBrowser).
// Deutsch bleibt genau wie vorher: ohne andere Sprache tut diese Datei nichts.

export const SPRACHEN = { de: 'Deutsch', fr: 'Français', it: 'Italiano', en: 'English' };
export const LOCALE = { de: 'de-CH', fr: 'fr-CH', it: 'it-CH', en: 'en-GB' };   // en-GB: Kilometer, 24 Stunden, Tag vor Monat
export const istSprache = l => Object.hasOwn(SPRACHEN, l);
/** Sprache aus einem Browser-Wunsch («fr-CH,fr;q=0.9,de;q=0.8»): fr oder it, sonst Deutsch. */
export function spracheAus(wunsch) {
  for (const part of String(wunsch || '').toLowerCase().split(',')) {
    const l = part.trim().slice(0, 2);
    if (istSprache(l)) return l;
  }
  return 'de';
}

const LEER = /^[\s\d.,:;!?%+\-–—/()[\]°'"«»·…×=<>|*#@&↑↓←→↗↘↙↖▲▼●○✓✗]*$/;   // nur Zahlen, Zeichen: nichts zu übersetzen
const reEsc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Muster aus einem Schlüssel mit {0}, {1} …: Regex und Reihenfolge der Platzhalter. */
export function muster(key) {
  const slots = [], lits = [];
  let re = '^', rest = key, m;
  const rx = /\{(\d)\}/g;
  let last = 0;
  while ((m = rx.exec(key))) {
    const lit = key.slice(last, m.index), end = m.index + m[0].length;
    lits.push(lit); slots.push(Number(m[1]));
    // Platzhalter ganz vorn oder hinten ist oft ein Bild (Symbol), dann fehlt er im Textknoten: darf leer sein
    if (m.index === 0 && key[end] === ' ') { re += '(?:(.+?) )?'; last = end + 1; continue; }
    if (end === key.length && lit.endsWith(' ')) { re += reEsc(lit.slice(0, -1)) + '(?: (.+?))?'; last = end; continue; }
    re += reEsc(lit) + '(.*?)'; last = end;   // auch leer: oft «${bedingung ? … : ''}»
  }
  rest = key.slice(last); lits.push(rest); re += reEsc(rest) + '$';
  return { re: new RegExp(re, 's'), slots, lits, len: lits.join('').length, head: lits[0] };
}
const erstesWort = s => (s.match(/^[^\s{]+/) || [''])[0].slice(0, 12);
const TRENNER = [' · ', '. ', ' – ', '; ', ': ', ', ', ' / '];

/** Übersetzer für ein Wörterbuch { deutsch: übersetzt }. t(s) gibt die Übersetzung oder s selbst zurück. */
const KLEINWORT = /(^|\s)(der|die|das|den|dem|und|oder|auf|mit|über|unter|nicht|nur|bis|von|vom|zum|zur|im|am|ist|wird|sind|grob|noch|kein|keine|für|bei|nach)(\s|$)/;
export function uebersetzer(...dicts) {
  const exact = new Map(), byHead = new Map(), anyHead = [];
  const cache = new Map();
  const keep = new Set();   // Namen (Startplätze, Orte): nie übersetzen, auch wenn sie wie ein deutsches Wort aussehen
  function add(d) {
    if (Array.isArray(d?._keep)) for (const n of d._keep) keep.add(String(n).replace(/\s+/g, ' ').trim());
    for (const [k, v] of Object.entries(d || {})) {
      if (typeof v !== 'string' || !v || k.startsWith('_')) continue;
      const key = k.replace(/\s+/g, ' ').trim();
      if (/\{\d\}/.test(key)) {
        const p = muster(key); p.to = v;
        if (p.head.trim()) { const w = erstesWort(p.head); if (!byHead.has(w)) byHead.set(w, []); byHead.get(w).push(p); }
        else anyHead.push(p);
      } else exact.set(key, v);
    }
    for (const l of byHead.values()) l.sort((a, b) => b.len - a.len);
    anyHead.sort((a, b) => b.len - a.len);
    cache.clear();
  }
  for (const d of dicts) add(d);
  function viaMuster(s) {
    const cands = [...(byHead.get(erstesWort(s)) || []), ...anyHead];
    for (const p of cands) {
      if (p.len < 2) continue;
      const m = p.re.exec(s);
      if (!m) continue;
      const vals = m.slice(1).map(v => v ?? '');
      // Ein kurzes Muster («nur {0}») darf keinen ganzen deutschen Satzteil schlucken, den es nicht übersetzen kann
      if (vals.some(v => { if (v.length <= p.len || !KLEINWORT.test(v)) return false; const q = core(v.trim(), 1); return q == null || KLEINWORT.test(q); })) continue;
      if (vals.some(v => (v.match(/\(/g) || []).length !== (v.match(/\)/g) || []).length)) continue;   // halbe Klammer: falsch zerlegt
      // Ein Platzhalter reicht nie über einen Trenner hinweg, den das Muster selbst nicht kennt («{0} Uhr» ≠ «Name · 9–17 Uhr»)
      if (vals.some(v => v.includes(' · ') && !p.lits.some(l => l.includes(' · ')))) continue;
      let ok = p.len, all = p.len;
      const tv = v => { const a = v.match(/^\s*/)[0], b = v.slice(a.length).match(/\s*$/)[0], m = v.slice(a.length, v.length - b.length); const q = core(m, 1); return q == null ? v : a + q + b; };
      for (const v of vals) { const m = v.trim(); all += m.length; ok += !/[A-Za-zÄÖÜäöü]{2}/.test(m) ? m.length : core(m, 1) != null ? anteil(m) * m.length : 0; }
      lastCov = all ? ok / all : 1;
      // «{0}:00» (englisch für «{0} Uhr»): steht schon eine Uhrzeit mit Minuten da («16:45»), kein zweites «:00»
      return p.to.replace(/\{(\d)\}(:00\b)?/g, (_, d, z) => { const i = p.slots.indexOf(Number(d)); if (i < 0) return ''; const t = tv(vals[i]); return z && /\d:\d\d$/.test(t) ? t : t + (z || ''); }).replace(/^ +| +$/g, '');
    }
    return null;
  }
  /** mehrere Stücke zusammen: nur als ganzer Schlüssel */
  function ganz(s) { return exact.get(s) ?? null; }
  const cov = new Map();
  let lastCov = 1;
  /** Anteil des Textes, der wirklich übersetzt ist (0 bis 1) */
  const anteil = s => exact.has(s) ? 1 : (cov.get(s) ?? 0);   // Muster würden über die Trenner hinweg schlucken
  /** null = keine Übersetzung bekannt */
  function core(s, depth = 0) {
    if (!s || LEER.test(s) || keep.has(s)) return null;
    const hit = exact.get(s);
    if (hit !== undefined) return hit;
    if (cache.has(s)) return cache.get(s);
    // Himmelsrichtungen als Liste «SO/SSO/S»: jede einzeln (deutsch O = Ost, französisch/italienisch O = Westen)
    if (/^[NOSW]{1,3}(\/[NOSW]{1,3})+$/.test(s)) { const r = s.split('/').map(x => exact.get(x) ?? x).join('/'); cache.set(s, r); cov.set(s, 1); return r; }
    // Messwert mit Richtung («12 km/h SSW», «SW 20»): nur die Richtung tauschen, wenn sonst nichts Deutsches dasteht
    if (/\b[NOSW]{1,3}\b/.test(s) && !/[A-Za-zÄÖÜäöü]/.test(s.replace(/\b[NOSW]{1,3}\b/g, '').replace(/\b(km\/h|m\/s|kt|hPa|m)\b/g, ''))) {
      const r = s.replace(/\b[NOSW]{1,3}\b/g, x => exact.get(x) ?? x); cache.set(s, r); cov.set(s, 1); return r;
    }
    let r = viaMuster(s), c = r == null ? 0 : lastCov;
    // Satzzeichen am Rand (Stück eines längeren Satzes): ohne sie suchen
    if (r == null) {
      const m = /^([\s,;:·.–(]*)(.*?)([\s,;:·–).]*)$/s.exec(s);
      if (m && (m[1] || m[3]) && m[2].length > 1) {
        const e = exact.get(m[2]), q = e ?? viaMuster(m[2]);
        if (q != null) { r = m[1] + q + m[3]; c = e != null ? 1 : lastCov; }
      }
    }
    // Satzweise: zusammengesetzte Begründungen («Föhn möglich · Böen 30 km/h»); der Trenner, mit dem am meisten übersetzt wird
    if (c < 1 && depth < 3) {
      let best = c * s.length;
      for (const sep of TRENNER) {
        if (!s.includes(sep)) continue;
        const parts = s.split(sep), dots = sep === '. ', n = parts.length;
        let got = 0;
        const tr = [];
        for (let i = 0; i < n;) {   // längste übersetzbare Folge von Stücken zuerst («Satz. Satz.» kann ein Schlüssel sein)
          let done = false;
          for (let j = n; j > i; j--) {
            if (j - i === n) continue;   // das Ganze wurde oben schon versucht
            const seg = parts.slice(i, j).join(sep), multi = j - i > 1;
            if (dots && j < n) {   // der Punkt gehört zum Satz davor
              const a = multi ? ganz(seg + '.') : core(seg + '.', depth + 1);
              if (a != null) { tr.push(a.replace(/\.$/, '')); got += (multi ? 1 : anteil(seg + '.')) * seg.length; i = j; done = true; break; }
            }
            const q = multi ? ganz(seg) : core(seg, depth + 1);
            if (q != null) { tr.push(q); got += (multi ? 1 : anteil(seg)) * seg.length; i = j; done = true; break; }
          }
          if (!done) { tr.push(parts[i]); i++; }
        }
        if (got > best + 0.5) { best = got; r = tr.join(sep); c = got / s.length; }
      }
    }
    if (cache.size > 20000) { cache.clear(); cov.clear(); }
    cache.set(s, r); cov.set(s, r == null ? 0 : c);
    return r;
  }
  const t = s => {
    if (s == null) return s;
    const str = String(s);
    const lead = str.match(/^\s*/)[0], trail = str.slice(lead.length).match(/\s*$/)[0];
    const mid = str.slice(lead.length, str.length - trail.length).replace(/\s+/g, ' ');
    const r = core(mid);
    return r == null ? str : lead + r + trail;
  };
  t.has = s => core(String(s ?? '').replace(/\s+/g, ' ').trim()) != null;
  t.add = add;
  t.keep = list => { for (const n of list || []) if (n) keep.add(String(n).replace(/\s+/g, ' ').trim()); cache.clear(); cov.clear(); };
  t.size = () => exact.size + anyHead.length + [...byHead.values()].reduce((a, l) => a + l.length, 0);
  return t;
}

/* ------------------------------------------------------------ Server */
const SERVER = new Map();
/** Übersetzer für den Server (Push-Meldungen, Seiten): liest i18n/<lang>.json einmal. Deutsch: gibt den Text unverändert zurück. */
export async function serverT(lang, dir) {
  if (!istSprache(lang) || lang === 'de') return s => s;
  if (SERVER.has(lang)) return SERVER.get(lang);
  const fs = await import('node:fs/promises'), path = await import('node:path');
  const read = async f => { try { return JSON.parse(await fs.readFile(path.join(dir, f), 'utf8')); } catch { return {}; } };
  const t = uebersetzer(await read(`${lang}.json`), await read(`${lang}-lernen.json`));
  SERVER.set(lang, t);
  return t;
}

/* ------------------------------------------------------------ Browser */
/**
 * Übersetzt die Anzeige laufend: Textknoten und die Attribute title, aria-label, placeholder, alt.
 * Ausgenommen: Elemente mit translate="no" (Namen, Beiträge der Piloten), Eingabefelder, Skripte.
 * Die App selbst bleibt deutsch geschrieben; so müssen die anderen Teile der App nichts davon wissen.
 */
export function startBrowser(win = globalThis) {
  const doc = win.document;
  const readLang = () => { try { const v = JSON.parse(win.localStorage.getItem('afc.lang') || 'null'); if (istSprache(v)) return v; } catch { /* leer */ } return spracheAus(win.navigator?.languages?.join(',') || win.navigator?.language); };
  const lang = readLang();
  let t = s => s;
  const api = {
    lang, locale: LOCALE[lang], sprachen: SPRACHEN,
    T: s => t(s),
    /** Sprache wechseln: merken und neu laden (die App zeichnet alles neu) */
    setLang(l) { if (!istSprache(l)) return; try { win.localStorage.setItem('afc.lang', JSON.stringify(l)); } catch { /* privat */ } win.dispatchEvent(new CustomEvent('afc-lang', { detail: l })); if (l !== lang) win.location.reload(); },
    ready: Promise.resolve(), extra: () => Promise.resolve()
  };
  win.AFCI18N = api;
  if (lang === 'de') return api;

  doc.documentElement.lang = LOCALE[lang];
  // Datum und Zahlen: «de-CH» wird zur gewählten Sprache (Monate, Wochentage)
  const loc = LOCALE[lang], swap = l => (typeof l === 'string' && /^de\b/i.test(l) ? loc : Array.isArray(l) ? l.map(swap) : l);
  for (const [proto, names] of [[win.Date.prototype, ['toLocaleDateString', 'toLocaleTimeString', 'toLocaleString']], [win.Number.prototype, ['toLocaleString']]]) {
    for (const n of names) { const orig = proto[n]; proto[n] = function (l, o) { return orig.call(this, swap(l), o); }; }
  }
  for (const n of ['DateTimeFormat', 'NumberFormat', 'RelativeTimeFormat', 'PluralRules', 'ListFormat']) {
    const Orig = win.Intl[n]; if (!Orig) continue;
    const W = function (l, o) { return new Orig(swap(l), o); }; W.prototype = Orig.prototype; W.supportedLocalesOf = Orig.supportedLocalesOf;
    win.Intl[n] = W;
  }
  // Rückfragen, Teilen, Sprachausgabe (AFC Go)
  for (const n of ['alert', 'confirm', 'prompt']) { const o = win[n]; if (o) win[n] = (m, ...r) => o.call(win, t(m), ...r); }
  if (win.navigator?.share) { const o = win.navigator.share.bind(win.navigator); win.navigator.share = d => o(d ? { ...d, title: d.title && tLines(d.title), text: d.text && tLines(d.text) } : d); }
  if (win.speechSynthesis) { const o = win.speechSynthesis.speak.bind(win.speechSynthesis); win.speechSynthesis.speak = u => { try { u.text = tLines(u.text); u.lang = loc; } catch { /* egal */ } return o(u); }; }
  function tLines(s) { return String(s).split('\n').map(x => t(x)).join('\n'); }

  const ATTRS = ['title', 'aria-label', 'placeholder', 'alt'];
  const SKIP = new Set(['SCRIPT', 'STYLE', 'TEXTAREA', 'CODE', 'PRE', 'NOSCRIPT']);
  // Knoten -> zuletzt gesetzter Text (gegen Endlosschleifen). g: Stand der Wörterbücher, als der Text unübersetzt blieb;
  // nach einem nachgeladenen Wörterbuch (extra) kommt er noch einmal dran. Übersetzte Texte (g = -1) nie wieder.
  const done = new WeakMap();
  let gen = 0;
  const frei = el => { for (let e = el; e && e.nodeType === 1; e = e.parentElement) { if (SKIP.has(e.tagName) || e.getAttribute('translate') === 'no' || e.isContentEditable) return false; } return true; };
  function textNode(n) {
    const v = n.data;
    const e = done.get(n);
    if ((e && e.r === v && (e.g === -1 || e.g === gen)) || !/[A-Za-zÄÖÜäöü]{2}/.test(v)) return;
    if (!n.parentElement || !frei(n.parentElement)) return;
    const r = t(v);
    done.set(n, { r, g: r !== v ? -1 : gen });
    if (r !== v) n.data = r;
  }
  function attrs(el) {
    for (const a of ATTRS) {
      const v = el.getAttribute(a);
      if (!v || !/[A-Za-zÄÖÜäöü]{2}/.test(v)) continue;
      const key = 'a:' + a, e = el[key];
      if (e && e.r === v && (e.g === -1 || e.g === gen)) continue;
      const r = t(v); el[key] = { r, g: r !== v ? -1 : gen };
      if (r !== v) el.setAttribute(a, r);
    }
    if (el.tagName === 'INPUT' && (el.type === 'button' || el.type === 'submit') && el.value) { const r = t(el.value); if (r !== el.value) el.value = r; }
  }
  function walk(root) {
    if (root.nodeType === 3) return textNode(root);
    if (root.nodeType !== 1 && root.nodeType !== 9 && root.nodeType !== 11) return;
    if (root.nodeType === 1 && !frei(root)) return;
    if (root.nodeType === 1) attrs(root);
    const w = doc.createTreeWalker(root, 5, { acceptNode: n => (n.nodeType === 1 && (SKIP.has(n.tagName) || n.getAttribute('translate') === 'no') ? 2 : 1) });
    for (let n = w.nextNode(); n; n = w.nextNode()) { if (n.nodeType === 3) textNode(n); else attrs(n); }
  }
  let ready = false;
  const mo = new win.MutationObserver(list => {
    if (!ready) return;
    for (const m of list) {
      if (m.type === 'characterData') textNode(m.target);
      else if (m.type === 'attributes') { if (m.target.nodeType === 1 && frei(m.target)) attrs(m.target); }
      else for (const n of m.addedNodes) walk(n);
    }
  });
  const titleT = () => { const v = doc.title; const r = t(v); if (r !== v) doc.title = r; };
  const go = () => { ready = true; walk(doc.body || doc.documentElement); titleT(); mo.observe(doc.documentElement, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ATTRS }); };
  const get = f => win.fetch(`/i18n/${f}.json`, { cache: 'no-cache' }).then(r => (r.ok ? r.json() : {})).catch(() => ({}));
  const loaded = new Set();
  api.extra = async name => {
    if (loaded.has(name)) return;
    loaded.add(name);
    const [d] = await Promise.all([get(`${lang}-${name}`), api.ready]);
    t.add?.(d); gen++;
    if (ready) walk(doc.body);
  };
  api.ready = get(lang).then(d => {
    t = uebersetzer(d);
    if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', go, { once: true }); else go();
  });
  return api;
}

if (typeof window !== 'undefined' && typeof document !== 'undefined' && !window.AFCI18N) startBrowser(window);
