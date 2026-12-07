// Startseite mit Warteliste (12.22, Update-Plan): öffentlich, ohne Anmeldung, ohne JavaScript.
// Die ersten FOUNDER_MAX Einträge bekommen einen Gründerplatz (Vorzugspreis, Betrag entscheidet Lars vor dem Launch).
// Tester bekommen einen eigenen Code (/start?von=CODE): so sieht man, wer wie viele Piloten gebracht hat.

export const FOUNDER_MAX = 300;
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/** E-Mail prüfen: klein geschrieben, ein @, Punkt in der Domain, höchstens 120 Zeichen. */
export function cleanEmail(v) {
  const e = String(v ?? '').trim().toLowerCase();
  return e.length <= 120 && /^[^\s@<>"',;]+@[^\s@<>"',;]+\.[a-z]{2,}$/.test(e) ? e : null;
}
export const cleanCode = v => (/^[a-z0-9]{4,12}$/i.test(String(v ?? '').trim()) ? String(v).trim().toLowerCase() : null);
const txt = (v, n) => String(v ?? '').replace(/[\u0000-\u001f\u007f<>]/g, ' ').trim().slice(0, n) || null;

/** Formular bereinigen. Gibt {error} oder {entry}. Honigtopf-Feld «website» = Bot. */
export function cleanEntry(b = {}, areaIds = null) {
  if (b.website) return { bot: true };
  const email = cleanEmail(b.email);
  if (!email) return { error: 'Bitte eine gültige E-Mail-Adresse eingeben.' };
  const area = txt(b.area, 40);
  return { entry: { email, name: txt(b.name, 60), area: area && (!areaIds || areaIds.has(area)) ? area : null, ref: cleanCode(b.von), school: b.school === 'on' || b.school === true } };
}

/** application/x-www-form-urlencoded lesen (das Formular kommt ohne JavaScript). */
export function parseForm(s) {
  const o = {};
  for (const [k, v] of new URLSearchParams(String(s || ''))) o[k] = v;
  return o;
}

export function founderLeft(count) { return Math.max(0, FOUNDER_MAX - count); }

/** Die Seite. o: {count, areas:[{id,name}], von, msg, done:{place,founder}, version} */
export function startHtml(o = {}) {
  const left = founderLeft(o.count || 0);
  const head = `<!doctype html><html lang="de-CH"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>AFC – Wetter-Check fürs Gleitschirmfliegen</title><meta name="description" content="AFC rechnet für jeden Startplatz stündlich aus, wie gut und wie sicher ein Start ist, und sagt immer warum.">
<meta name="theme-color" content="#0f1a14"><link rel="icon" href="/icon-192.png"><link rel="stylesheet" href="/vendor/fonts/fonts.css"><link rel="stylesheet" href="/seite.css"></head>
<body><main class="page start">
<a class="brand" href="/start">AFC · ADVANCED FLIGHT CHECK</a>`;
  const foot = `<p class="fine">AFC ist eine Entscheidungshilfe. Der Startentscheid liegt immer bei der Pilotin oder beim Piloten.${o.version ? ` · AFC ${esc(o.version)}` : ''} · <a href="/genau">So genau war AFC</a> · <a href="/quellen">Datenquellen</a> · <a href="/privacy">Datenschutz</a> · <a href="/">Anmelden</a></p></main></body></html>`;
  if (o.done) {
    return `${head}
<h1>Du bist dabei.</h1>
<div class="card"><p style="margin:0">Platz <b>${o.done.place}</b> auf der Warteliste.${o.done.founder ? ' Du hast einen <b>Gründerplatz</b>: Zum Launch bekommst du AFC Plus zum Vorzugspreis.' : ''}</p>
<p class="fine">Wir schreiben dir, sobald AFC im App Store ist (geplant Frühling 2027). Sonst bekommst du keine Mails.</p></div>
<p><a href="/start">Zurück zur Startseite</a></p>
${foot}`;
  }
  const areas = (o.areas || []).map(a => `<option value="${esc(a.id)}">${esc(a.name)}</option>`).join('');
  return `${head}
<h1>Wetter-Check für jeden Startplatz. Mit Begründung.</h1>
<p class="lead">AFC rechnet für jeden Startplatz im Berner Oberland stündlich aus, wie gut und wie sicher ein Start ist. Und sagt immer warum: Rückenwind, Böen, Föhn, Wolke am Start oder Gewitter am Nachmittag.</p>
<div class="card feats">
<p><b>Score und Begründung.</b> Ab 80 sieht es gut aus, ab 55 nur mit Vorsicht. Unter «Kurz erklärt» steht in einem Satz, warum.</p>
<p><b>Die Schweizer Modelle.</b> MeteoSchweiz ICON-CH1 mit 1 km, echte Messwerte der Stationen und Föhn- und Bise-Regeln, gegen echte Flugtage geprüft.</p>
<p><b>Der Tag als Film, der Berg in 3D.</b> Thermik, Wind und Lee über den Tag, jeder Startplatz mit Kabeln und Landevolte.</p>
<p><b>Lernt mit dir.</b> Nach jedem Flug zwei Tipps: Lag AFC richtig? So wird es mit jedem Flug genauer.</p>
</div>
<div class="card" id="liste">
<h2>Auf die Warteliste</h2>
<p style="margin:0 0 10px">AFC kommt im Frühling 2027 in den App Store.${left ? ` Die ersten ${FOUNDER_MAX} bekommen einen <b>Gründerplatz</b> mit Vorzugspreis. Noch <b>${left}</b> frei.` : ''}</p>
${o.msg ? `<p class="err" role="alert">${esc(o.msg)}</p>` : ''}
<form method="post" action="/start" class="wl">
<label><span>E-Mail</span><input type="email" name="email" required maxlength="120" autocomplete="email" inputmode="email"></label>
<label><span>Vorname (freiwillig)</span><input type="text" name="name" maxlength="60" autocomplete="given-name"></label>
${areas ? `<label><span>Wo fliegst du meistens? (freiwillig)</span><select name="area"><option value="">–</option>${areas}<option value="andere">Anderswo in der Schweiz</option></select></label>` : ''}
<label class="chk"><input type="checkbox" name="school"><span>Ich bin Fluglehrer/in oder in Ausbildung</span></label>
<input type="hidden" name="von" value="${esc(cleanCode(o.von) || '')}">
<label class="hp" aria-hidden="true">Website <input type="text" name="website" tabindex="-1" autocomplete="off"></label>
<button type="submit">Eintragen</button>
</form>
<p class="fine">Nur für die Nachricht zum Launch. Kein Newsletter, keine Weitergabe.</p>
</div>
${foot}`;
}
