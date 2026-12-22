// 13.1 «Sicher laufen»: öffentliche Statusseite /status und Statusmeldung des Admins an alle Piloten.
// Die Seite braucht kein JavaScript und kein Konto, damit sie auch geht, wenn die App selbst Probleme hat.

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const NOTICE_MAX = 200;
export const NOTICE_LEVELS = ['info', 'warn'];

/** Statusmeldung prüfen. Leerer Text heisst: Meldung entfernen (null). */
export function cleanNotice(b = {}, now = Date.now()) {
  const text = String(b.text ?? '').replace(/\s+/g, ' ').trim();
  if (!text) return { notice: null };
  if (text.length > NOTICE_MAX) return { error: `Höchstens ${NOTICE_MAX} Zeichen` };
  const level = NOTICE_LEVELS.includes(b.level) ? b.level : 'info';
  let until = null;
  if (b.hours != null && b.hours !== '') {
    const h = Number(b.hours);
    if (!Number.isFinite(h) || h <= 0 || h > 24 * 14) return { error: 'Dauer zwischen 1 Stunde und 14 Tagen' };
    until = new Date(now + h * 3600000).toISOString();
  }
  return { notice: { text, level, until, at: new Date(now).toISOString() } };
}

/** Meldung nur zurückgeben, solange sie gilt. */
export function activeNotice(n, now = Date.now()) {
  if (!n?.text) return null;
  if (n.until && Date.parse(n.until) <= now) return null;
  return { text: n.text, level: n.level === 'warn' ? 'warn' : 'info', until: n.until || null };
}

/** Zusammenfassung für /status und /api/health. Probleme kommen aus healthProblems() im Server. */
export function statusSummary(o = {}) {
  const problems = (o.problems || []).map(p => ({ id: p.id, title: String(p.title || '').replace(/^AFC:\s*/, '') }));
  const serious = problems.some(p => p.id === 'forecast' || p.id === 'storage');
  return {
    state: serious ? 'gestoert' : problems.length ? 'eingeschraenkt' : 'ok',
    problems, version: o.version || null, staging: !!o.staging,
    forecastAgeMinutes: o.fcAgeMin ?? null, observationAgeMinutes: o.obsAgeMin ?? null,
    notice: activeNotice(o.notice, o.now), at: new Date(o.now ?? Date.now()).toISOString()
  };
}

const STATE_TXT = {
  ok: ['AFC läuft normal', 'Prognose und Messwerte sind aktuell.'],
  eingeschraenkt: ['AFC läuft, aber eingeschränkt', 'Ein Teil fehlt gerade. Die Bewertungen vorsichtiger lesen.'],
  gestoert: ['AFC hat eine Störung', 'Die Bewertungen sind gerade nicht aktuell. Bitte nicht für den Startentscheid verwenden.']
};
const plural = (n, one, many) => `${n} ${n === 1 ? one : many} alt`;
const ageTxt = m => (m == null ? 'unbekannt' : m < 60 ? plural(Math.max(1, Math.round(m)), 'Minute', 'Minuten') : m < 2880 ? plural(Math.round(m / 60), 'Stunde', 'Stunden') : plural(Math.round(m / 1440), 'Tag', 'Tage'));

export function statusHtml(s) {
  const [h, sub] = STATE_TXT[s.state] || STATE_TXT.ok;
  const n = s.notice;
  return `<!doctype html><html lang="de-CH"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>AFC Status</title><meta name="robots" content="noindex"><meta name="theme-color" content="#0f1a14"><link rel="icon" href="/icon-192.png"><link rel="stylesheet" href="/vendor/fonts/fonts.css"><link rel="stylesheet" href="/seite.css"></head>
<body><main class="page status">
<a class="brand" href="/start">AFC · ADVANCED FLIGHT CHECK</a>
${s.staging ? '<p class="st-test">Testserver: hier probiert Lars neue Versionen aus. Die echte App läuft separat.</p>' : ''}
<h1><span class="st-dot st-${esc(s.state)}" aria-hidden="true"></span>${esc(h)}</h1>
<p class="lead">${esc(sub)}</p>
${n ? `<div class="card st-notice st-${esc(n.level)}"><p style="margin:0"><b>Mitteilung:</b> ${esc(n.text)}</p></div>` : ''}
<div class="card"><ul class="st-list">
<li>Wetterprognose: ${esc(ageTxt(s.forecastAgeMinutes))}</li>
<li>Messwerte der Stationen: ${esc(ageTxt(s.observationAgeMinutes))}</li>
${s.problems.map(p => `<li class="st-prob">${esc(p.title)}</li>`).join('')}
</ul></div>
<p class="fine">Stand ${esc(new Date(s.at).toLocaleString('de-CH', { timeZone: 'Europe/Zurich', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }))} Uhr${s.version ? ` · AFC ${esc(s.version)}` : ''}. Diese Seite wird alle 10 Minuten automatisch geprüft. · <a href="/">Zur App</a> · <a href="/quellen">Datenquellen</a></p>
</main></body></html>`;
}
