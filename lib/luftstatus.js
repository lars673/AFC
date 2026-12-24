// Luftfahrtdaten (Hindernisse BAZL, Lufträume SHV): Alter, Qualitätsprüfung und Änderungen gegenüber dem letzten guten Stand.
// Läuft im Server und im Browser (als /luftstatus.js). Grundsatz: Fehlende oder alte Daten heissen nie «frei».

export const LUFT_MAX_H = 48;          // so lange nach dem letzten erfolgreichen Abruf gelten die Daten als aktuell
export const LUFT_DATA_MAX_H = 120;    // das BAZL liefert täglich: ist die Datei selbst älter, steht der Anbieter still
export const NICHT_ENTHALTEN = 'Tagesaktuelle Sperren (DABS, NOTAM) sind in AFC nicht enthalten: vor dem Flug auf skybriefing.com prüfen.';


// DABS (Tagesbulletin der Sperren): Skyguide bietet keine API, nur diese zwei amtlichen Ausgaben (Antwort vom 24.12.2026).
// AFC verlinkt sie, nennt die Quelle und weist auf die NOTAM hin. Nichts daraus fliesst in Karte oder Score.
export const DABS = { heute: 'https://www.skybriefing.com/o/dabs?today', morgen: 'https://www.skybriefing.com/o/dabs?tomorrow', seite: 'https://www.skybriefing.com/' };
const ext = (url, text, c = '') => `<a${c ? ` class="${c}"` : ''} href="${url}" target="_blank" rel="noopener">${text}</a>`;
/** Karte «DABS» für die Startseite. heute = 'JJJJ-MM-TT' (Schweizer Zeit). */
export function dabsKarte(heute) {
  const kurz = plus => new Date(Date.parse(heute + 'T12:00:00Z') + plus * 86400000).toISOString().slice(5, 10).split('-').reverse().join('.') + '.';
  return `<section class="panel dabs" aria-label="DABS"><h3>Sperren im Luftraum (DABS)</h3>
    <div class="sheet-act">${ext(DABS.heute, `<span>DABS heute</span> <span>${kurz(0)}</span>`, 'btn sec')}${ext(DABS.morgen, `<span>DABS morgen</span> <span>${kurz(1)}</span>`, 'btn sec')}</div>
    <p class="fine"><span>Quelle: Skyguide,</span> ${ext(DABS.seite, 'skybriefing.com')}. <span>Das DABS ersetzt die NOTAM nicht: prüfe auch die NOTAM auf skybriefing.</span> <span>Das DABS für morgen erscheint am Nachmittag. In Karte und Score ist es nicht eingerechnet.</span></p></section>`;
}
/** Dieselben Links als eine Zeile für Kartenblatt und Route. */
export const dabsZeile = () => `<span class="dabs-links">${ext(DABS.heute, 'DABS heute')} · ${ext(DABS.morgen, 'DABS morgen')} · ${ext(DABS.seite, 'NOTAM auf skybriefing')}</span> <span>(Quelle: Skyguide)</span>`;

const tag = t => new Date(t).toLocaleDateString('de-CH', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'Europe/Zurich' });

/** Zustand eines Datensatzes: { state: 'ok' | 'veraltet' | 'fehlt', text }. at = letzter erfolgreicher Abruf, dataAt = Datenstand des Anbieters. */
export function luftZustand({ at, dataAt = null, daily = false } = {}, now = Date.now()) {
  const t = Date.parse(at || '');
  if (!Number.isFinite(t)) return { state: 'fehlt', text: 'Daten fehlen' };
  if (now - t > LUFT_MAX_H * 3600000) return { state: 'veraltet', text: `veraltet, zuletzt geladen am ${tag(t)}` };
  const d = Date.parse(dataAt || '');
  if (daily && Number.isFinite(d) && now - d > LUFT_DATA_MAX_H * 3600000) return { state: 'veraltet', text: `veraltet, Datenstand ${tag(d)}` };
  return { state: 'ok', text: `Stand ${tag(Number.isFinite(d) ? d : t)}` };
}

/** Gilt ein Eintrag mit Gültigkeiten v = [[von, bis], …] (JJJJ-MM-TT, null = offen) irgendwann zwischen den Tagen a und b? Ohne v: immer. */
export const giltZwischen = (v, a, b = a) => !v?.length || v.some(([von, bis]) => (!von || von <= b) && (!bis || bis >= a));

// Regionen für die Abdeckung [süd, west, nord, ost], grob, sie überlappen sich
export const REGIONEN = {
  'Genf und Waadt': [46.1, 5.9, 46.9, 7.1], Wallis: [45.85, 7.0, 46.5, 8.3], Bern: [46.5, 7.1, 47.2, 8.1], 'Jura und Nordwestschweiz': [47.0, 6.8, 47.6, 8.1],
  Zentralschweiz: [46.7, 8.1, 47.3, 8.9], 'Zürich und Ostschweiz': [47.1, 8.3, 47.8, 9.7], Graubünden: [46.3, 8.9, 47.05, 10.5], Tessin: [45.8, 8.4, 46.6, 9.2]
};
export function regionen(items) {
  const out = {};
  for (const [name, [s, w, n, e]] of Object.entries(REGIONEN)) out[name] = items.filter(({ b }) => b[0] <= n && b[2] >= s && b[1] <= e && b[3] >= w).length;
  return out;
}

const gueltig = (p, [s, w, n, e]) => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]) && p[0] >= s && p[0] <= n && p[1] >= w && p[1] <= e;
const RAUM = [44, 4, 49.5, 12.5];      // Schweiz mit reichlich Rand: ausserhalb ist eine Koordinate falsch

/**
 * Einträge prüfen. Unbrauchbar (weg) ist nur, was sich nicht zeichnen lässt oder doppelt ist. Eine unmögliche Höhe
 * versteckt nie etwas: Beim Hindernis wird sie unbekannt, der Luftraum gilt vom Boden bis unbegrenzt.
 */
export function pruefeEintraege(items) {
  const maengel = { geometrie: 0, koordinaten: 0, hoehe: 0, doppelt: 0 }, seen = new Set(), out = [];
  for (const it of items) {
    const pts = it.p || (it.g || []).flat();
    if (pts.length < (it.p ? 3 : 1)) { maengel.geometrie++; continue; }
    if (!pts.every(p => gueltig(p, RAUM))) { maengel.koordinaten++; continue; }
    const key = JSON.stringify(it);
    if (seen.has(key)) { maengel.doppelt++; continue; }
    seen.add(key);
    let x = it;
    if (it.p) {
      const { lo, hi } = it;
      if (!Number.isFinite(lo?.m) || !Number.isFinite(hi?.m) || lo.m < 0 || (lo.ref === hi.ref && hi.m <= lo.m)) {
        maengel.hoehe++;
        x = { ...it, lo: { m: 0, ref: 'AGL', text: 'Boden (Höhe unklar)' }, hi: { m: 99999, ref: 'MSL', text: 'unbegrenzt (Höhe unklar)' } };
      }
    } else if ((it.h != null && !(it.h > 0 && it.h < 1000)) || (it.top != null && !(it.top > 0 && it.top < 5500))) {
      maengel.hoehe++;
      x = { ...it, h: it.h > 0 && it.h < 1000 ? it.h : null, top: it.top > 0 && it.top < 5500 ? it.top : null };
    }
    out.push(x);
  }
  return { items: out, maengel };
}

/**
 * Darf der neue Stand den alten ersetzen? Gibt den Grund zurück, warum nicht (null = in Ordnung).
 * prev: { count, regions } des letzten guten Stands; min: Mindestzahl für den ersten Abruf.
 */
export function ablehnung({ items, maengel }, prev = null, { min = 1 } = {}) {
  const n = items.length, weg = maengel.geometrie + maengel.koordinaten;
  if (n < min) return `nur ${n} Einträge, erwartet mindestens ${min}`;
  if (weg > Math.max(3, n * 0.02)) return `${weg} Einträge ohne brauchbare Koordinaten`;
  const reg = regionen(items);
  if (prev?.count) {
    if (n < prev.count * 0.8) return `nur noch ${n} statt ${prev.count} Einträge`;
    for (const [name, alt] of Object.entries(prev.regions || {})) if (alt >= 10 && (reg[name] || 0) < alt * 0.5) return `${name}: nur noch ${reg[name] || 0} statt ${alt} Einträge`;
  } else if (min > 1) {
    const leer = Object.keys(reg).filter(k => !reg[k]);
    if (leer.length) return 'keine Einträge in: ' + leer.join(', ');
  }
  return null;
}

/** Unterschied zweier Stände nach Kennung: Listen der Kennungen { neu, geaendert, entfernt }. */
export function unterschied(alt, neu) {
  const m = l => { const r = new Map(); for (const it of l) r.set(it.id, (r.get(it.id) || '') + JSON.stringify(it)); return r; };
  const a = m(alt || []), b = m(neu), d = { neu: [], geaendert: [], entfernt: [] };
  for (const [id, s] of b) if (!a.has(id)) d.neu.push(id); else if (a.get(id) !== s) d.geaendert.push(id);
  for (const id of a.keys()) if (!b.has(id)) d.entfernt.push(id);
  return d;
}

if (typeof window !== 'undefined') window.AFCLuft = { luftZustand, giltZwischen, NICHT_ENTHALTEN, dabsKarte, dabsZeile };
