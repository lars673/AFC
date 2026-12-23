/* ---- Flugtag-Planer (Routen 2.0): der ganze Tag als Drehbuch, von zuhause bis wieder zuhause.
   Wann (bestes Fenster), von wo (Startplatz nach Score und Anreise, Bahn fährt?), welche Route, wo landen, wie heim
   (ÖV-Verbindung, letzte Verbindung). ÖV kommt vom Reiseplaner OJP über /api/oev (lib/oev.js); ohne Schlüssel schätzt
   AFC und verlinkt den SBB-Fahrplan. Das Zuhause bleibt nur auf diesem Gerät (store 'home'). Zählt nie zum Score. */
const FT = { req: 0, plans: null, pick: null, mode: store.get('ftMode', 'oev'), search: null, heim: new Map() };
const ftHome = () => store.get('home', null);
const ftIso = (date, h) => new Date(`${date}T${String(Math.floor(h)).padStart(2, '0')}:${String(Math.round((h % 1) * 60)).padStart(2, '0')}:00`).toISOString().replace(/\.\d+Z$/, 'Z');
const ftHour = iso => { const d = new Date(iso); return d.getHours() + d.getMinutes() / 60; };
const ftKm = (a, b) => AT().dist(a, b) / 1000;
const sbbLink = (from, to, date, h, arrive) => `https://www.sbb.ch/de?von=${encodeURIComponent(from.name || `${from.lat.toFixed(4)},${from.lon.toFixed(4)}`)}&nach=${encodeURIComponent(to.name || `${to.lat.toFixed(4)},${to.lon.toFixed(4)}`)}&datum=${encodeURIComponent(date)}&zeit=${encodeURIComponent(hhmm(h))}${arrive ? '&an=true' : ''}`;

/** Karte in «Heute»: führt in den Planer. */
function flugtagCardHtml() {
  if (!S.plan) return '';
  return `<button type="button" class="card ft-card" data-act="flugtag"><span class="ft-card-i" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M4 18c3-6 6-9 8-9s3 2 5 2 2-3 3-5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><circle cx="4" cy="18" r="2" fill="currentColor"/><circle cx="20" cy="6" r="2" fill="currentColor"/></svg></span>
    <span><b>Flugtag ${isToday() ? 'heute' : dayName(S.day) === 'Morgen' ? 'morgen' : 'am ' + esc(dayName(S.day))} planen</b><small>Wo und wann fliegen, Route, Landung und wie du heimkommst</small></span><span class="ft-card-go" aria-hidden="true">›</span></button>`;
}

async function ftOev(from, to, date, h, arrive) {
  try {
    const r = await fetch(`/api/oev?von=${from.lat.toFixed(5)},${from.lon.toFixed(5)}&nach=${to.lat.toFixed(5)},${to.lon.toFixed(5)}&t=${encodeURIComponent(ftIso(date, h))}${arrive ? '&ankunft=1' : ''}&vonName=${encodeURIComponent(from.name || '')}&nachName=${encodeURIComponent(to.name || '')}`);
    const j = await r.json();
    if (!j.ok) FT.oevWhy = j.reason || null;
    return j.ok ? j.trips : null;
  } catch { return null; }
}
/** Hauptlandeplatz des Gebiets (sonst der nächste Landeplatz). */
function ftLanding(site) {
  // nächster Landeplatz unterhalb des Starts (mindestens 300 m tiefer, bis 15 km); Lars: «immer den nächsten Landeplatz»
  const ls = (S.plan?.landings || []).filter(l => num(l.lat) && l.id !== site.id);
  const pick = store.get('landPick', {})[site.id], picked = pick && ls.find(l => l.id === pick);
  if (picked) return picked;   // selbst gewählter Landeplatz (Platz-Details) geht vor
  const below = ls.filter(l => (!num(l.alt) || !num(site.alt) || l.alt <= site.alt - 300) && ftKm(l, site) <= 15);
  const rank = l => ftKm(l, site);
  return below.sort((a, b) => rank(a) - rank(b))[0] || ls.sort((a, b) => ftKm(a, site) - ftKm(b, site))[0] || null;
}

/** Drehbuch für einen Startplatz rechnen. */
async function ftPlanFor(site, home, date) {
  const best = site.days[S.day]?.best, from = Math.max(best.from, 9), to = best.to;
  const nowH = isToday() ? zhNow().hour + new Date().getMinutes() / 60 : null;
  const land = ftLanding(site), bahn = typeof bahnDay === 'function' ? bahnDay(site.id) : null;
  const lastUp = bahn?.last ? +bahn.last.slice(0, 2) + +bahn.last.slice(3, 5) / 60 : null;
  const p = { site, best, land, bahn, startH: from + 0.5, flyFrom: from + 0.5, flyTo: to, travel: null, home: null, last: null, est: false };
  const site0 = { lat: site.lat, lon: site.lon, name: site.name }, land0 = land && { lat: land.lat, lon: land.lon, name: land.name };
  if (FT.mode === 'oev') {
    // hin: so ankommen, dass man zum Fensterbeginn (plus 30 min zum Auslegen) startbereit ist
    const tr = await ftOev(home, site0, date, p.startH, true);
    const t = tr?.filter(x => ftHour(x.arr) <= p.startH + 0.01).pop() || tr?.[0];
    if (t) { p.travel = { dep: ftHour(t.dep), arr: ftHour(t.arr), min: t.min, legs: t.legs, transfers: t.transfers }; p.flyFrom = Math.max(p.flyFrom, p.travel.arr + 0.5); }
    if (land0) {
      const back = await ftOev(land0, home, date, p.flyTo + 0.5, false);
      if (back?.[0]) p.home = { dep: ftHour(back[0].dep), arr: ftHour(back[0].arr), min: back[0].min, legs: back[0].legs };
      const last = await ftOev(land0, home, date, 23.5, true);
      const l = last?.filter(x => ftHour(x.dep) > 12).pop();
      if (l) p.last = { dep: ftHour(l.dep), arr: ftHour(l.arr) };
    }
    if (!t) p.est = true;
    // heute: die vorgeschlagene Verbindung ist schon weg -> nächste ab jetzt
    if (t && nowH != null && p.travel.dep < nowH) {
      const nx = (await ftOev(home, site0, date, nowH + 0.08, false))?.[0];
      if (nx) p.travel = { dep: ftHour(nx.dep), arr: ftHour(nx.arr), min: nx.min, legs: nx.legs, transfers: nx.transfers };
      else p.travel = null;
    }
  }
  if (!p.travel) {
    const m = autoMinC(home, site0) + (FT.mode === 'oev' ? 25 : 30);   // plus Bahn hinauf
    const dep = Math.max(p.startH - m / 60, nowH != null ? nowH + 0.08 : -1);
    p.travel = { dep, arr: dep + m / 60, min: m, est: true };
    p.est = true;
  }
  p.flyFrom = Math.max(p.flyFrom, p.travel.arr + (p.travel.arr > p.startH + 0.01 ? 0.25 : 0));
  if (p.flyFrom > p.flyTo - 0.5) p.tooLate = true;   // weniger als 30 min Flugzeit
  if (!p.home && land0) { const m = autoMinC(land0, home) + (FT.mode === 'oev' ? 20 : 15); p.home = { dep: p.flyTo + 0.5, arr: p.flyTo + 0.5 + m / 60, min: m, est: true }; }
  if (lastUp != null && p.travel.arr > lastUp - 0.1) p.bahnLate = true;
  if (bahn?.k === 'zu') p.bahnZu = true;
  p.value = best.score - Math.max(0, (p.travel.min - 60)) / 8 - (p.bahnZu ? 40 : 0) - (p.bahnLate ? 30 : 0) - (p.tooLate ? 60 : 0) - Math.max(0, p.flyFrom - from - 0.5) * 6;
  return p;
}
function autoMinC(a, b) { return Math.round(ftKm(a, b) * 1.35 / 55 * 60 + 5); }

async function flugtagOpen() {
  const home = ftHome();
  if (!home) return ftHomeDlg(true);
  const req = ++FT.req, date = S.plan?.dates?.[S.day];
  dlg('#msgDlg', `<div class="dlg-in ft">${dlgHead(`Flugtag ${esc(dayName(S.day))}`)}${ftHeadRow(home)}<div class="ft-load" aria-live="polite"><span class="spin" aria-hidden="true"></span> AFC sucht den besten Plan: Wetter, Bahnen, Anreise und Heimweg …</div></div>`);
  // je Gebiet der beste Startplatz, der heute in Frage kommt
  const byArea = new Map(), nowH = isToday() ? zhNow().hour + new Date().getMinutes() / 60 : null;
  for (const s of S.plan?.sites || []) {
    const b = s.days[S.day]?.best;
    if (!b || s.blocked || b.score < 55 || !num(s.lat)) continue;
    if (nowH != null && nowH + 0.08 + (autoMinC(home, s) + 25) / 60 + 0.25 > b.to - 0.5) continue;   // heute: weniger als 30 min Flugzeit übrig
    const cur = byArea.get(s.area);
    if (!cur || b.score > cur.days[S.day].best.score) byArea.set(s.area, s);
  }
  const picked = FT.pick ? siteById(FT.pick) : null;
  const pre = [...byArea.values()].filter(s => !picked || (s.id !== picked.id && s.area !== picked.area)).map(s => ({ s, v: s.days[S.day].best.score - Math.max(0, autoMinC(home, s) - 60) / 8 })).sort((a, b) => b.v - a.v).slice(0, picked ? 3 : 4);
  if (picked) {
    // der Pilot hat gewählt: zuerst sein Plan, dann zwei Alternativen
    const mine = picked.days[S.day]?.best && !picked.blocked ? await ftPlanFor(picked, home, date) : null;
    if (req !== FT.req || !$('#msgDlg').open) return;
    const alt = [];
    for (const { s } of pre) { if (req !== FT.req) return; alt.push(await ftPlanFor(s, home, date)); }
    if (req !== FT.req || !$('#msgDlg').open) return;
    alt.sort((a, b) => b.value - a.value);
    FT.plans = [...(mine ? [mine] : []), ...alt.slice(0, 2)];
    const none = mine ? '' : `<p class="ft-none">${esc(nmFull(picked))}: ${picked.blocked ? 'heute gesperrt' : `${esc(dayName(S.day))} kein Flugfenster`}. Hier sind die besten Alternativen.</p>`;
    const el = $('#msgDlg .ft-load');
    if (el) el.outerHTML = none + FT.plans.map((p, i) => (i === (mine ? 1 : 0) && alt.length ? '<h3 class="ft-alt-h">Andere Möglichkeiten</h3>' : '') + ftPlanHtml(p, i, home, date, mine && i === 0 ? 'mine' : 'alt')).join('') + ftFine();
    return;
  }
  if (!pre.length) {
    $('#msgDlg .ft-load').outerHTML = nowH != null
      ? `<p>Heute reicht es nirgends mehr rechtzeitig ins Flugfenster.</p><div class="sheet-act"><button type="button" class="btn" data-act="ftmorgen">Morgen planen</button></div>`
      : `<p>${esc(dayName(S.day))} kommt kein Startplatz in Frage (Score unter 55 oder gesperrt). Schau in den Wochenblick oder plane einen anderen Tag.</p>`;
    return;
  }
  const plans = [];
  for (const { s } of pre) { if (req !== FT.req) return; plans.push(await ftPlanFor(s, home, date)); }
  if (req !== FT.req || !$('#msgDlg').open) return;
  plans.sort((a, b) => b.value - a.value);
  FT.plans = plans.slice(0, 3);
  const el = $('#msgDlg .ft-load');
  if (el) el.outerHTML = FT.plans.map((p, i) => ftPlanHtml(p, i, home, date)).join('') + ftFine();
}
function ftFine() {
  return `<p class="fine">Plan aus Score, Zeitfenster, Bahnbetrieb${FT.mode === 'oev' ? ' und Fahrplan (opentransportdata.swiss)' : ' und geschätzter Autofahrt'}. ${FT.plans.some(p => p.est) ? 'Mit «geschätzt» markierte Zeiten sind grob: vor der Abfahrt im Fahrplan prüfen. ' : ''}${FT.mode === 'oev' && FT.oevWhy && FT.plans.some(p => p.est) ? `Fahrplan gerade nicht abrufbar (${esc(FT.oevWhy)}). ` : ''}Der Plan ist eine Hilfe, keine Freigabe: am Start selbst entscheiden.</p>`;
}
function ftWoOptions() {
  const sites = (S.plan?.sites || []).filter(x => num(x.lat)), sc = x => (x.blocked ? -1 : x.days[S.day]?.best?.score ?? -1);
  const opt = x => `<option value="${esc(x.id)}"${FT.pick === x.id ? ' selected' : ''}>${esc(nmFull(x))}${sc(x) >= 0 ? ' · ' + sc(x) : ' · kein Fenster'}</option>`;
  const fav = sites.filter(x => S.fav?.has(x.id)).sort((a, b) => sc(b) - sc(a));
  const rest = sites.filter(x => !S.fav?.has(x.id)).sort((a, b) => sc(b) - sc(a) || a.name.localeCompare(b.name));
  return `<option value=""${FT.pick ? '' : ' selected'}>AFC wählt den besten Platz</option>${fav.length ? `<optgroup label="Favoriten">${fav.map(opt).join('')}</optgroup>` : ''}<optgroup label="Alle Startplätze (nach Score)">${rest.map(opt).join('')}</optgroup>`;
}
function ftHeadRow(home) {
  return `<label class="ft-wo"><span>Wo willst du fliegen?</span><select id="ftWo">${ftWoOptions()}</select></label>
    <div class="ft-head"><span>ab <b>${esc(home.name)}</b> <button type="button" class="linkish" data-act="fthome">ändern</button></span>
    <div class="seg seg-sm" role="group" aria-label="Unterwegs mit"><button type="button" data-act="ftmode" data-v="oev" aria-pressed="${FT.mode === 'oev'}">Zug und Bahn</button><button type="button" data-act="ftmode" data-v="auto" aria-pressed="${FT.mode === 'auto'}">Auto</button></div></div>`;
}
function ftLegsTxt(legs) {
  return (legs || []).filter(l => l.kind === 'pt').map(l => `${esc(l.line || l.mode)}${l.from ? ' ab ' + esc(l.from) : ''}`).join(' · ');
}
function ftPlanHtml(p, i, home, date, kind = i === 0 ? 'best' : 'alt') {
  const s = p.site, b = p.best, est = x => (x?.est ? ' <small class="ft-est">geschätzt</small>' : '');
  const steps = [
    { t: p.travel.dep, ic: 'go', h: `Abfahrt ${FT.mode === 'oev' ? '' : 'mit dem Auto '}ab ${esc(home.name)}${est(p.travel)}`, s: p.travel.legs ? ftLegsTxt(p.travel.legs) : `${Math.round(p.travel.min)} min${FT.mode === 'oev' ? ' inkl. Bahn hinauf' : ''}` },
    { t: p.travel.arr, ic: 'site', h: `Am Startplatz ${esc(nmFull(s))}`, s: `${s.alt} m${p.bahn?.txt ? ' · ' + esc(p.bahn.txt) : ''}` },
    { t: p.flyFrom, ic: 'fly', h: `Fliegen bis etwa ${hhmm(p.flyTo)}`, s: `Score ${b.score} · Fenster ${b.from}–${b.to} Uhr${b.decision?.detail ? ' · ' + esc(b.decision.detail) : ''}`, act: `<button type="button" class="btn sec sm" data-act="ftroute" data-i="${i}">Route ab hier planen</button>` },
    p.land && { t: p.flyTo, ic: 'land', h: `Landung ${esc(p.land.name)}`, s: `${p.land.alt ?? '–'} m${p.land.main ? ' · Hauptlandeplatz' : ''}` },
    p.home && { t: p.home.dep, ic: 'home', h: `Heimweg${est(p.home)}`, s: `${p.home.legs ? ftLegsTxt(p.home.legs) + ' · ' : ''}zuhause um ${hhmm(p.home.arr)}${p.last ? ` · letzte Verbindung ${hhmm(p.last.dep)}` : ''}` }
  ].filter(Boolean);
  const warn = [p.bahnZu && 'Die Bahn fährt an diesem Tag nicht: nur zu Fuss oder mit Shuttle.', p.bahnLate && `Du kommst nach der letzten Bergfahrt (${esc(p.bahn.last)}) an.`, p.tooLate ? 'Es reicht nicht mehr gut ins Flugfenster: weniger als 30 Minuten Flugzeit.' : p.flyFrom > b.from + 1.5 && (isToday() && p.travel.dep <= (zhNow().hour + new Date().getMinutes() / 60) + 0.2 ? 'Das Fenster läuft schon: mit der nächsten Verbindung bleibt nur noch wenig Flugzeit.' : 'Du kommst erst spät im Fenster an. Früher fahren lohnt sich.')].filter(Boolean);
  const oevQ = FT.mode === 'oev' && p.est ? `<a class="btn sec sm" href="${esc(sbbLink(home, { name: s.name, lat: s.lat, lon: s.lon }, date, p.startH, true))}" target="_blank" rel="noopener">SBB-Fahrplan</a>` : '';
  return `<article class="ft-plan${kind !== 'alt' ? ' is-best' : ''}"><header><h3>${kind === 'best' ? 'Bester Plan: ' : kind === 'mine' ? 'Dein Plan: ' : ''}${esc(nmFull(s))}</h3>${pill(b.score)}</header>
    ${warn.length ? `<ul class="ft-warn">${warn.map(w => `<li>${w}</li>`).join('')}</ul>` : ''}
    <ol class="ft-steps">${steps.map(x => `<li data-ic="${x.ic}"><span class="ft-t">${hhmm(x.t)}</span><span class="ft-x"><b>${x.h}</b><small>${x.s}</small>${x.act || ''}</span></li>`).join('')}</ol>
    <div class="btn-row ft-row">${oevQ}<button type="button" class="btn sec sm" data-act="ftics" data-i="${i}">In den Kalender</button><button type="button" class="btn sec sm" data-act="ftshare" data-i="${i}">Teilen</button></div></article>`;
}

/* ---- Zuhause festlegen (nur auf diesem Gerät) */
function ftHomeDlg(thenPlan = false) {
  FT.afterHome = thenPlan;
  dlg('#msgDlg', `<div class="dlg-in">${dlgHead('Von wo fährst du los?')}
    <p>Für Anreise und Heimweg braucht AFC deinen Wohnort oder Abfahrtsort. Er bleibt nur auf diesem Gerät.</p>
    <form id="ftHomeForm" class="prof-form" autocomplete="off"><label class="fld"><span>Ort oder Adresse</span><input name="q" type="search" placeholder="z. B. Thun" required></label>
      <div class="ft-hits" role="listbox" aria-label="Treffer"></div>
      <div class="btn-row"><button type="button" class="btn sec" data-act="fthere">Mein Standort</button><button class="btn" type="submit">Suchen</button></div></form></div>`);
  const f = $('#ftHomeForm'), inp = f.querySelector('input');
  inp.focus();
  let tm = 0;
  inp.addEventListener('input', () => { clearTimeout(tm); tm = setTimeout(() => ftSearch(inp.value), 250); });
  f.addEventListener('submit', e => { e.preventDefault(); ftSearch(inp.value); });
}
async function ftSearch(q) {
  q = String(q || '').trim();
  const box = $('#msgDlg .ft-hits');
  if (!box || q.length < 2) { if (box) box.innerHTML = ''; return; }
  try {
    const r = await fetch(`https://api3.geo.admin.ch/rest/services/api/SearchServer?searchText=${encodeURIComponent(q)}&type=locations&origins=gg25,zipcode,address&limit=6&sr=4326`);
    const j = await r.json();
    FT.search = (j.results || []).map(x => ({ name: String(x.attrs?.label || '').replace(/<[^>]+>/g, '').replace(/\s*\(\w{2}\)\s*$/, '').trim(), lat: +x.attrs?.lat, lon: +x.attrs?.lon })).filter(x => num(x.lat) && num(x.lon) && x.name);
    box.innerHTML = FT.search.length ? FT.search.map((h, i) => `<button type="button" class="sheet-row" data-act="ftpick" data-i="${i}" role="option"><span><b>${esc(h.name)}</b></span></button>`).join('') : '<p class="fine">Nichts gefunden.</p>';
  } catch { box.innerHTML = '<p class="fine">Suche geht gerade nicht. «Mein Standort» verwenden.</p>'; }
}
function ftSetHome(h) {
  store.set('home', { name: h.name.slice(0, 50), lat: Math.round(h.lat * 1e4) / 1e4, lon: Math.round(h.lon * 1e4) / 1e4 });
  FT.heim.clear();
  if (FT.afterHome) flugtagOpen(); else { closeDlg($('#msgDlg')); toast('Zuhause gespeichert'); }
}

/* ---- Kalender (.ics) und Teilen */
function ftIcs(p) {
  const date = S.plan.dates[S.day].replace(/-/g, ''), t = h => { const m = Math.round(h * 60); return `${date}T${String(Math.floor(m / 60)).padStart(2, '0')}${String(m % 60).padStart(2, '0')}00`; };
  const ev = (a, b, sum, desc) => ['BEGIN:VEVENT', `UID:${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}@afc`, `DTSTAMP:${new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '')}`, `DTSTART;TZID=Europe/Zurich:${t(a)}`, `DTEND;TZID=Europe/Zurich:${t(b)}`, `SUMMARY:${sum.replace(/[,;]/g, ' ')}`, `DESCRIPTION:${desc.replace(/[,;\n]/g, ' ')}`, 'END:VEVENT'];
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//AFC//Flugtag//DE',
    ...ev(p.travel.dep, p.travel.arr, `Anreise ${p.site.name}`, `AFC Flugtag: Abfahrt ${hhmm(p.travel.dep)}`),
    ...ev(p.flyFrom, p.flyTo, `Fliegen ${p.site.name} (Score ${p.best.score})`, `Fenster ${p.best.from}-${p.best.to} Uhr. Landung ${p.land?.name || ''}. Vor dem Start selbst entscheiden.`),
    ...(p.home ? ev(p.home.dep, p.home.arr, 'Heimweg', p.last ? `Letzte Verbindung ${hhmm(p.last.dep)}` : '') : []), 'END:VCALENDAR'];
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([lines.join('\r\n')], { type: 'text/calendar' })); a.download = `flugtag-${S.plan.dates[S.day]}.ics`;
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 3000);
}
async function ftShare(p) {
  const text = `Flugtag ${dayName(S.day)}: ${p.site.name} (Score ${p.best.score}), Abfahrt ${hhmm(p.travel.dep)}, fliegen ab ${hhmm(p.flyFrom)}, Landung ${p.land?.name || ''}, heim um ${hhmm(p.home?.arr)}. Kommst du mit? (AFC)`;
  try { if (navigator.share) await navigator.share({ title: 'Flugtag', text, url: location.origin + '/' }); else { await navigator.clipboard.writeText(text); toast('Text kopiert'); } } catch { /* abgebrochen */ }
}

/* ---- Rückweg-Garantie in der Route: nach der Landung, wie heim und bis wann? */
async function rtHeimweg(res) {
  const home = ftHome(), date = S.plan?.dates?.[S.day];
  if (!home || !res?.ok || !date || !num(res.landHour)) return null;
  const end = { lat: res.end[0], lon: res.end[1], name: nearName(res.end) || 'Landung' };
  const key = [end.lat.toFixed(3), end.lon.toFixed(3), date, Math.round(res.landHour * 4)].join('|');
  if (FT.heim.has(key)) return FT.heim.get(key);
  const [next, last] = await Promise.all([ftOev(end, home, date, res.landHour + 0.4, false), ftOev(end, home, date, 23.5, true)]);
  const l = last?.filter(x => ftHour(x.dep) > 12).pop() || null;
  const out = next ? { next: next[0] ? { dep: ftHour(next[0].dep), arr: ftHour(next[0].arr), legs: next[0].legs } : null, last: l ? { dep: ftHour(l.dep), arr: ftHour(l.arr) } : null } : { est: true, min: autoMinC(end, home) + 20 };
  FT.heim.set(key, out);
  return out;
}
function rtHeimHtml(h, res) {
  const home = ftHome();
  if (!home) return `<p class="fine rt-heim"><button type="button" class="linkish" data-act="fthome">Zuhause festlegen</button>, dann zeigt AFC hier den Heimweg ab dem Ziel und die letzte Verbindung.</p>`;
  if (!h) return '<p class="fine rt-heim">Heimweg wird gesucht …</p>';
  if (h.est) return `<p class="rt-heim"><b>Heimweg nach ${esc(home.name)}:</b> etwa ${Math.round(h.min)} min (geschätzt, ohne Fahrplan).</p>`;
  const late = h.last && res.landHour > h.last.dep - 0.5;
  return `<div class="rt-heim${late ? ' is-late' : ''}"><b>Heimweg nach ${esc(home.name)}</b>
    ${h.next ? `<p>Nächste Verbindung ab ${hhmm(h.next.dep)} (${ftLegsTxt(h.next.legs)}), zuhause ${hhmm(h.next.arr)}.</p>` : '<p>Keine Verbindung gefunden.</p>'}
    ${h.last ? `<p>${late ? '<b>Knapp:</b> ' : ''}Letzte Verbindung ab ${hhmm(h.last.dep)}. ${late ? 'Früher starten oder kürzere Route wählen.' : `Bis dahin bleiben dir ${durTxt(Math.max(0, h.last.dep - res.landHour))} Reserve.`}</p>` : ''}</div>`;
}

function ftAction(a, b) {
  switch (a) {
    case 'flugtag': return flugtagOpen();
    case 'ftmorgen': goDay(1); return flugtagOpen();
    case 'fthome': return ftHomeDlg(!!$('#msgDlg .ft') || !RT.task);
    case 'ftpick': { const h = FT.search?.[+b.dataset.i]; if (h) ftSetHome(h); return; }
    case 'fthere':
      if (!navigator.geolocation) { toast('Standort ist auf diesem Gerät nicht verfügbar'); return; }
      navigator.geolocation.getCurrentPosition(pos => ftSetHome({ name: 'Mein Standort', lat: pos.coords.latitude, lon: pos.coords.longitude }), () => toast('Standort nicht freigegeben'), { timeout: 8000, maximumAge: 600000 });
      return;
    case 'ftmode': FT.mode = b.dataset.v; store.set('ftMode', FT.mode); return flugtagOpen();
    case 'ftics': return ftIcs(FT.plans[+b.dataset.i]);
    case 'ftshare': return ftShare(FT.plans[+b.dataset.i]);
    case 'ftroute': {
      const p = FT.plans[+b.dataset.i];
      closeDlg($('#msgDlg'));
      W.hour = Math.max(9, Math.min(16, Math.floor(p.flyFrom)));
      const inp = $('#windHour'); if (inp) { inp.value = W.hour; inp.dispatchEvent(new Event('input', { bubbles: true })); }
      setTab(RUHIG() ? 'decide' : 'map');
      setTimeout(() => { routeStart('fai'); routeClick({ lat: p.site.lat, lng: p.site.lon }, p.site.alt); rtSuggest(); }, 400);
      return;
    }
  }
}

document.addEventListener('change', e => {
  if (e.target.id !== 'ftWo') return;
  FT.pick = e.target.value || null;
  flugtagOpen();
});
