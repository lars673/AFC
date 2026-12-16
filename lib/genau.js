// «So genau war AFC»: öffentliche Seite mit dem ehrlichen Rückblick. Quelle sind die wöchentlichen Rückblick-Tests
// (tools/backtest.js: Bewertung je Gebiet und Tag gegen das, was die Stationen danach gemessen haben) und die
// Rückmeldungen der Piloten nach ihren Flügen (nur Summen, nie Namen). Die Seite braucht kein JavaScript.
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const dd = d => String(d || '').split('-').reverse().map((x, i) => (i < 2 ? String(Number(x)) : x)).join('.');
const pct = (a, n) => (n ? Math.round(a / n * 100) : null);

/**
 * Zahlen für die Seite. history: Läufe aus backtest-history.json (älteste zuerst), verdicts: { richtig, streng, mild }.
 * Mehrere Läufe über denselben Zeitraum zählen einmal (der neueste). -> { last, runs, total, verdicts }
 */
export function accuracyData({ history = [], verdicts = {} } = {}) {
  const byRange = new Map();
  for (const h of history) if (h && h.n > 0 && h.from && h.to) byRange.set(h.from + h.to, h);
  const runs = [...byRange.values()].sort((a, b) => a.to.localeCompare(b.to)).slice(-12).map(h => ({
    from: h.from, to: h.to, n: h.n, passt: h.passt, pct: pct(h.passt, h.n), gefaehrlich: h.gefaehrlich || 0, zuStreng: h.zuStreng || 0,
    berg: h.berg ? { n: h.berg.n, gefaehrlich: h.berg.gefaehrlich || 0, zuMild: h.berg.zuMild || 0, gustBias: h.berg.gustBias ?? null } : null,
    bise: h.bise || null, faelle: Array.isArray(h.faelle) ? h.faelle.slice(0, 10) : []
  }));
  // Summe ohne doppelte Tage: Läufe überlappen sich (14 Tage, jede Woche), darum nur jeder zweite von hinten
  const pick = [];
  for (let i = runs.length - 1, until = null; i >= 0; i--) if (!until || runs[i].to < until) { pick.push(runs[i]); until = runs[i].from; }
  const sum = k => pick.reduce((t, r) => t + (r[k] || 0), 0);
  const total = pick.length ? { from: pick.at(-1).from, to: pick[0].to, n: sum('n'), pct: pct(sum('passt'), sum('n')), gefaehrlich: sum('gefaehrlich'), zuStreng: sum('zuStreng') } : null;
  const v = { richtig: verdicts.richtig || 0, streng: verdicts.streng || 0, mild: verdicts.mild || 0 };
  v.n = v.richtig + v.streng + v.mild;
  return { last: runs.at(-1) || null, runs, total, verdicts: v, daily: null };
}


/** Die ganze Seite als HTML. d: accuracyData(), o: { version } */
export function accuracyHtml(d, o = {}) {
  const L = d.last, T = d.total;
  const head = `<!doctype html><html lang="de-CH"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>So genau war AFC</title><meta name="description" content="AFC prüft jeden Tag die eigene Prognose gegen Messwerte, Live-Flüge und Piloten und zeigt das Ergebnis offen.">
<meta name="theme-color" content="#0f1a14"><link rel="icon" href="/icon-192.png"><link rel="stylesheet" href="/vendor/fonts/fonts.css"><link rel="stylesheet" href="/seite.css"></head><body><main>
<a class="brand" href="/">AFC · ADVANCED FLIGHT CHECK</a>
<h1>So genau war AFC</h1>
<p class="lead">AFC prüft jeden Tag die eigene Prognose gegen das, was danach wirklich war: Messungen, Live-Flüge und das Urteil der Piloten. Hier steht das Ergebnis, auch wenn es einmal schlecht ist.</p>`;
  const foot = `<p class="fine">AFC ist eine Entscheidungshilfe. Keine Gewähr: Der Startentscheid liegt immer bei der Pilotin oder beim Piloten.${o.version ? ` · AFC ${esc(o.version)}` : ''} · <a href="/">Zur App</a> · <a href="/privacy">Datenschutz</a></p></main></body></html>`;
  const daily = dailyHtml(d.daily);
  if (!L) return `${head}${daily}<div class="card"><h2>Noch keine Zahlen</h2><p style="margin:0">Der erste Rückblick läuft automatisch in einer der nächsten Nächte. Danach kommt jede Woche einer dazu.</p></div>${how()}${foot}`;
  const nums = x => `<div class="nums">
<div><b class="${x.pct >= 85 ? 'go' : x.pct >= 70 ? 'check' : 'no'}">${x.pct}&nbsp;%</b><span>der Tage passte die Bewertung</span></div>
<div><b class="${x.gefaehrlich ? 'no' : 'go'}">${x.gefaehrlich}</b><span>gefährlich: «Start» gesagt, Wetter war schlecht</span></div>
<div><b class="check">${x.zuStreng}</b><span>zu streng: «Nein» gesagt, Wetter war gut</span></div></div>`;
  const last = `<div class="card"><h2>Rückblick: letzte zwei Wochen</h2>${nums(L)}
<p class="fine">${dd(L.from)} bis ${dd(L.to)} · ${L.n} Bewertungen (jedes Fluggebiet an jedem Tag einmal).</p>
${L.faelle.length ? `<p class="fine" style="color:var(--no)"><b>Die gefährlichen Fälle:</b></p><ul class="plain">${L.faelle.map(f => `<li>${esc(f)}</li>`).join('')}</ul>` : ''}</div>`;
  const all = T && d.runs.length > 1 ? `<div class="card"><h2>Seit ${dd(T.from)}</h2>${nums(T)}
<p class="fine">${T.n} Bewertungen bis ${dd(T.to)}.</p></div>` : '';
  const runs = d.runs.length > 1 ? `<div class="card"><h2>Verlauf</h2><ul class="runs">${d.runs.slice().reverse().map(r => `<li class="${r.gefaehrlich ? 'bad' : ''}"><span>bis ${dd(r.to)}</span><span class="bar"><i style="width:${r.pct}%"></i></span><b>${r.pct} %</b>${r.gefaehrlich ? `<small>${r.gefaehrlich} gefährlich</small>` : ''}</li>`).join('')}</ul>
<p class="fine">Jede Zeile ist ein Rückblick über 14 Tage. Rot heisst: In diesem Zeitraum gab es mindestens einen gefährlichen Fall.</p></div>` : '';
  const extra = [];
  if (L.berg?.n) extra.push(`<li><b>Wind am Berg:</b> ${L.berg.n} Vergleiche mit Bergstationen zur besten Stunde. ${L.berg.gefaehrlich} gefährlich, ${L.berg.zuMild} zu mild.${L.berg.gustBias != null ? ` Die Böen-Prognose lag im Schnitt ${String(Math.abs(L.berg.gustBias)).replace('.', ',')} km/h ${L.berg.gustBias > 0 ? 'zu hoch' : L.berg.gustBias < 0 ? 'zu tief' : 'daneben'}.` : ''}</li>`);
  if (L.bise?.tage != null) extra.push(`<li><b>Bise:</b> an ${L.bise.tage} Tagen gemessen, davon ${L.bise.verpasst} nicht vorhergesagt. ${L.bise.umsonst} Mal umsonst gewarnt.</li>`);
  const V = d.verdicts;
  if (V.n >= 5) extra.push(`<li><b>Urteil der Piloten nach dem Flug:</b> ${V.n} Rückmeldungen. ${pct(V.richtig, V.n)} % «lag richtig», ${pct(V.streng, V.n)} % «zu streng», ${pct(V.mild, V.n)} % «zu mild».</li>`);
  const more = extra.length ? `<div class="card"><h2>Genauer hingeschaut</h2><ul class="plain">${extra.join('')}</ul></div>` : '';
  return `${head}${daily}${last}${all}${runs}${more}${how()}${foot}`;
}

/* «Jeden Tag geprüft»: die echte Prognose (wie sie am Morgen in der App stand) gegen Stationen, Live-Flüge und Piloten. */
// Punkt je Tag: rot bei einem gefährlichen Fall, grün wenn mindestens 80 % der Gebiete richtig lagen, sonst gelb
const dot = x => (x.worst === 'gefaehrlich' ? 'no' : x.passt >= 0.8 * x.n ? 'go' : 'check');
function dailyHtml(daily) {
  const M = daily?.morgen;
  if (!M || M.n < 5) return '';   // erst ab ein paar Vergleichen: eine Zahl aus zwei Tagen wäre Zufall
  const V = daily.vorabend, s = M.src, num = n => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, "'");
  const days = M.days.slice(-30);
  const src = [s.station && `Messstationen (${num(s.station)})`, s.ogn && `Live-Flüge aus dem Open Glider Network (${num(s.ogn)})`, s.urteile && `${num(s.urteile)} Urteile von Piloten`].filter(Boolean).join(', ');
  return `<div class="card daily"><h2>Jeden Tag geprüft</h2>
<div class="hit"><b class="${M.pct >= 85 ? 'go' : M.pct >= 70 ? 'check' : 'no'}">${M.pct}&nbsp;%</b><span>Trefferquote: So oft lag die Prognose richtig, die am Morgen in der App stand.${V?.n >= 5 ? ` Am Vorabend für den nächsten Tag: ${V.pct}&nbsp;%.` : ''}</span></div>
<ol class="dots" aria-label="Tag für Tag">${days.map(x => `<li class="${dot(x)}" title="${dd(x.date)}: ${x.passt} von ${x.n} Gebieten richtig"><i></i><span>${Number(x.date.slice(8))}</span></li>`).join('')}</ol>
<p class="legend"><span class="go">● fast alles richtig</span> <span class="check">● teils daneben</span> <span class="no">● gefährlich</span></p>
<div class="nums">
<div><b class="${M.gefaehrlich ? 'no' : 'go'}">${M.gefaehrlich}</b><span>gefährlich</span></div>
<div><b class="check">${M.zuStreng}</b><span>zu streng</span></div>
<div><b class="mild">${M.zuMild}</b><span>zu mild (Urteil der Piloten)</span></div></div>
<p class="fine">${dd(M.from)} bis ${dd(M.to)} · ${num(M.n)} Mal ein Fluggebiet an einem Tag verglichen.${src ? ` Quellen: ${src}.` : ''}</p>
${M.faelle.length ? `<p class="fine" style="color:var(--no)"><b>Daneben gelegen:</b></p><ul class="plain">${M.faelle.map(f => `<li>${esc(f)}</li>`).join('')}</ul>` : ''}</div>`;
}

function how() {
  return `<div class="card"><h2>So wird geprüft</h2>
<ul class="plain">
<li>Für jedes Fluggebiet und jeden Tag nimmt AFC die beste Bewertung, die es für diesen Tag gegeben hat: «Start» (ab 80), «Prüfen» (55 bis 79) oder «Nein».</li>
<li>Danach zählt, was die nächste Station von MeteoSchweiz gemessen hat: Föhn, Bise, Wind ab 30 km/h, Böen ab 45 km/h oder Regen gelten als schlecht.</li>
<li><b>Gefährlich</b> ist der Fehler, der nie passieren darf: AFC sagt «Start» und das Wetter war schlecht. <b>Zu streng</b> ist der harmlose Fehler: AFC sagt «Nein» und es wäre gut gewesen.</li>
<li><b>Jeden Tag:</b> AFC hält fest, was es am Morgen und am Vorabend wirklich gesagt hat. Am Abend wird das mit den Stationen, den Live-Flügen aus dem Open Glider Network (wer wie lange geflogen ist und wie gut es stieg) und dem Urteil der Piloten verglichen. Sagen Piloten, die dort waren, etwas anderes als die Station im Tal, zählt ihr Urteil. Nur beim gefährlichen Fehler zählt immer die Messung.</li>
<li>Der Rückblick über 14 Tage rechnet zusätzlich mit archivierten Prognosen nach und prüft so die Regeln von AFC.</li>
<li>AFC ist lieber einmal zu streng als einmal gefährlich. Aus jedem Rückblick lernt es dazu.</li>
</ul></div>`;
}
