/* AFC – App, Teil «plaetze» (13.3): Startplätze der ganzen Schweiz aus den Angaben des SHV, Regionswahl und Suche.
   Einen Score zeigt AFC nur in Regionen, deren Regeln den Rückblick-Test bestanden haben (13.4, /api/plaetze/score).
   Sonst stehen Prognose, Messungen und Angaben des Vereins da und klar «Score in Prüfung». */
'use strict';

const PL = { data: null, at: 0, req: null, id: null, det: new Map(), date: null, layer: null, flaechen: null };
const plStart = id => PL.data?.starts.find(x => x.id === id) || null;
const plOn = () => { const i = $('#layerPanel input[value="plaetze"]'); return i ? i.checked : true; };
/** Liste laden, höchstens alle sechs Stunden neu. Ohne Freigabe auf dem Server ist sie leer und nichts ändert sich. */
async function plLoad() {
  const uid = ME.user?.id || '';   // nach An- oder Abmelden neu fragen: Der Server entscheidet, wer die SHV-Plätze sieht
  if (PL.data && PL.uid === uid && Date.now() - PL.at < 6 * 3600000) return PL.data;
  if (PL.uid !== uid) { PL.uid = uid; PL.data = null; PL.det.clear(); }
  PL.req ??= (async () => {
    try {
      const r = await fetch('/api/plaetze', { cache: 'no-cache' });
      if (r.status !== 200) return PL.data;
      const j = await r.json();
      if (Array.isArray(j.starts)) { PL.data = j; PL.at = Date.now(); }
    } catch { /* ohne Empfang bleibt die letzte Liste */ } finally { PL.req = null; }
    return PL.data;
  })();
  return PL.req;
}
/** Scores der freigegebenen Regionen für die gewählte Stufe, alle zehn Minuten neu. */
async function plScores() {
  const k = S.level + '|' + (ME.user?.id || '');
  if (PL.sreq || (PL.sk === k && Date.now() - PL.sat < 10 * 60000)) return;
  PL.sreq = true;
  try {
    const r = await fetch('/api/plaetze/score?level=' + encodeURIComponent(S.level), { cache: 'no-cache' });
    if (r.ok) { const j = await r.json(); if (PL.sk !== k) PL.det.clear(); PL.sc = j; PL.sk = k; PL.sat = Date.now(); if (j.zonen?.length) plDraw(); }
  } catch { /* ohne Empfang bleiben die letzten Scores */ } finally { PL.sreq = false; }
}
/** Score eines Platzes am gewählten Tag: { s, v, b, p }, null ohne Bewertung an diesem Tag, undefined solange die Region in Prüfung ist. */
const plScore = id => { const t = PL.sc?.s?.[id]; if (!t) return undefined; const i = PL.sc.dates.indexOf(S.plan.dates[S.day]); return i < 0 ? null : t[i] ?? null; };
const plTag = x => { const b = x.zu ? undefined : plScore(x.id); return b ? `<span class="mini-pill s-${cls(b.s)}">${b.s}</span>` : `<span class="pl-tag">${x.zu ? 'gesperrt' : b === null ? 'keine Bewertung' : 'in Prüfung'}</span>`; };
const plAsp = x => (x.asp?.length ? x.asp.map(dirLabel).join(', ') : 'Startrichtung nicht angegeben');
/** Mit Score die gleiche Kugel wie bei den bisherigen Plätzen. Sonst Startrichtungen als Sektoren, bewusst ohne Ampelfarbe. */
function plIcon(x, n = 1) {
  const b = x.zu ? null : plScore(x.id);
  if (b) return L.divIcon({ className: '', iconSize: [34, 34], iconAnchor: [17, 17], html: `<div class="mk s-${cls(b.s)}"><i class="mk-ring" style="--f:${Math.max(4, Math.min(100, b.s))}" aria-hidden="true"></i>${b.s}${n > 1 ? `<span class="mk-n">${n}</span>` : ''}</div>` });
  const sek = (x.asp || []).map(a => { const p = w => { const r = (w - 90) * D2R; return `${(14 + 13 * Math.cos(r)).toFixed(1)},${(14 + 13 * Math.sin(r)).toFixed(1)}`; }; return `<path d="M14,14 L${p(a - 22.5)} A13,13 0 0 1 ${p(a + 22.5)} Z"/>`; }).join('');
  return L.divIcon({ className: '', iconSize: [28, 28], iconAnchor: [14, 14], html: `<svg class="mk-pl${x.zu ? ' zu' : ''}" viewBox="0 0 28 28" width="28" height="28" aria-hidden="true">${sek}<circle cx="14" cy="14" r="5"/></svg>` });
}
function plDraw() {
  if (!M.map || !S.plan) return;
  if (!PL.layer) { PL.layer = L.layerGroup().addTo(M.map); M.map.on('moveend', plDraw); }
  if (!PL.data) { plLoad().then(d => { if (d) plDraw(); }); return; }
  plLoad(); plScores();
  $('#plOv').hidden = !PL.data.starts.length;
  PL.layer.clearLayers();
  const z = M.map.getZoom(), b = M.map.getBounds().pad(0.15), sicht = x => b.contains([x.lat, x.lon]);
  if (PL.data.starts.length && !PL.attr) { M.map.attributionControl?.addAttribution('Startplätze: <a href="https://www.shv-fsvl.ch/" target="_blank" rel="noopener">SHV</a>'); PL.attr = true; }
  if (plOn()) {
    const groups = [], nah = z >= 12 ? 16 : 34;
    const wert = x => (x.zu ? -1 : plScore(x.id)?.s ?? -1);
    for (const x of PL.data.starts.filter(sicht).sort((a, b) => wert(b) - wert(a))) {
      const p = M.map.project([x.lat, x.lon], z), g = groups.find(g => g.p.distanceTo(p) < nah);
      if (g) g.m.push(x); else groups.push({ p, m: [x] });
    }
    for (const { m } of groups) {
      const x = m[0], n = m.length, b = x.zu ? null : plScore(x.id), at = [m.reduce((s, y) => s + y.lat, 0) / n, m.reduce((s, y) => s + y.lon, 0) / n];
      const icon = n > 1 && !b ? L.divIcon({ className: '', iconSize: [26, 26], iconAnchor: [13, 13], html: `<div class="mk-pln">${n}</div>` }) : plIcon(x, n);
      L.marker(at, { icon, title: b ? `${x.n}: Score ${b.s}${n > 1 ? `, ${n} Startplätze` : ''}` : n > 1 ? `${n} Startplätze, Score in Prüfung` : `${x.n}: Score in Prüfung`, keyboard: true, zIndexOffset: b ? b.s - 200 : -400 })
        .on('click', () => (RT.active ? routeClick({ lat: x.lat, lng: x.lon }, x.alt) : n > 1 ? plGroup(m, at) : mapSheet('platz', x.id))).addTo(PL.layer);
    }
  }
  const li = $('#layerPanel input[value="landings"]');
  if (z >= 10 && (!li || li.checked)) for (const l of PL.data.landungen.filter(sicht)) {
    if ((S.plan.landings || []).some(q => num(q.lat) && haversineKm(q.lat, q.lon, l.lat, l.lon) < 0.3)) continue;   // diesen Landeplatz zeigt AFC schon
    L.marker([l.lat, l.lon], { icon: L.divIcon({ className: '', iconSize: [14, 14], iconAnchor: [7, 7], html: '<div class="mk-l"></div>' }), title: 'Landeplatz ' + l.n, keyboard: true, zIndexOffset: -450 })
      .on('click', () => (RT.active ? routeClick({ lat: l.lat, lng: l.lon }, l.alt) : mapSheet('platzland', l.id))).addTo(PL.layer);
  }
}
/** Viele Plätze beieinander: weit draussen näher heran, sonst die Liste zeigen. */
function plGroup(m, at) {
  if (m.length > 6 && M.map.getZoom() < 12) return M.map.setView(at, M.map.getZoom() + 2);
  M.groupBounds = m.map(x => [x.lat, x.lon]);
  sheetShow(`<div class="sheet-top"><div><h3>${m.length} Startplätze hier</h3><p class="fine" style="margin:0">${m.some(x => plScore(x.id)) ? 'Der beste zuerst.' : 'Score in Prüfung.'} Antippen für Prognose und Angaben des Vereins.</p></div></div>
    <div class="sheet-list">${m.map(plRow).join('')}</div>
    <div class="sheet-act"><button class="btn sec" type="button" data-act="groupzoom">Hineinzoomen</button><button class="btn sec" type="button" data-act="closesheet">Schliessen</button></div>`);
}
/** Bahn-Hinweis (lib/fahrplan.js) für den gewählten Tag: nur eine Bemerkung, zählt nicht zum Score. */
const plBahnZu = x => (x.bz?.includes(S.plan?.dates?.[S.day]) ? ' · <span class="bahn-tag">Bahn zu</span>' : '');
function plBahn(j) {
  const b = j.bahn, x = b?.days?.[PL.date] || b?.days?.[S.plan?.dates?.[S.day]];
  if (!x) return '';
  const weg = b.weg && x.k !== 'zu' ? ` Der Start liegt rund ${Math.round(b.weg / 50) * 50} m von der Bergstation entfernt.` : '';
  return `<p class="bahn-note${x.k === 'zu' ? ' zu' : ''}" role="note">${BAHN_SVG}<span>${esc(x.txt)}${/[.!?]$/.test(x.txt) || !(x.k === 'zu' || weg) ? '' : '.'}${x.k === 'zu' ? ' Der Score bleibt gleich, er bewertet nur das Wetter.' : ''}${weg}<small>Offizieller Fahrplan${b.betreiber ? ' (' + esc(b.betreiber) + ')' : ''}, Stand ${+b.stand.slice(8)}.${+b.stand.slice(5, 7)}. Bei Wind oder Revision bitte bei der Bahn nachfragen.</small></span></p>`;
}
const plRow = x => `<button type="button" class="sheet-row" data-act="platz" data-id="${esc(x.id)}"><span><b>${esc(x.n)}</b><small>${x.alt ?? '–'} m · ${esc(plAsp(x))} · ${esc(regName(x.r))}${plBahnZu(x)}</small></span>${plTag(x)}</button>`;
function sheetShow(h) { const el = $('#mapSheet'); el.innerHTML = h; el.hidden = false; }
function plSheetHtml(kind, id) {
  const zu = '<button class="btn sec" type="button" data-act="closesheet">Schliessen</button>';
  if (kind === 'platzland') {
    const l = PL.data.landungen.find(x => x.id === id);
    return `<div class="sheet-top"><div><h3>Landeplatz ${esc(l.n)}</h3><p class="fine" style="margin:0">${l.alt ?? '–'} m${l.zu ? ' · gesperrt laut SHV' : ''} · Quelle SHV</p>${lfSheetHtml({ lat: l.lat, lon: l.lon, alt: l.alt, shv: l, plan: null }, ['platzland', id])}</div></div><div class="sheet-act">${lfZoomBtn(l.lat, l.lon)}<button class="btn${lfZoomBtn(l.lat, l.lon) ? ' sec' : ''}" type="button" data-act="platz" data-id="${esc(id)}">Details</button>${zu}</div>`;
  }
  const x = plStart(id);
  return `<div class="sheet-top"><div><h3>${esc(x.n)}</h3><p class="fine" style="margin:0">${x.alt ?? '–'} m · ${esc(plAsp(x))} · ${esc(regName(x.r))}</p></div>${plTag(x)}</div><div class="sheet-act"><button class="btn" type="button" data-act="platz" data-id="${esc(id)}">Details</button>${zu}</div>`;
}

/* ---- Ein Platz im Detail */
async function plDetail(id) {
  const c = PL.det.get(id);
  if (c && Date.now() - c.at < 10 * 60000) return c.j;
  const r = await fetch('/api/platz?id=' + encodeURIComponent(id) + '&level=' + encodeURIComponent(S.level), { cache: 'no-cache' });
  if (!r.ok) throw new Error(r.status === 404 ? 'Dieser Platz ist nicht mehr erfasst.' : 'Server antwortet nicht (' + r.status + ')');
  const j = await r.json();
  PL.det.set(id, { at: Date.now(), j });
  return j;
}
const plHead = (t, sub = '') => `<div class="dlg-h"><div><h2 id="siteDlgT">${esc(t)}</h2>${sub ? `<p class="fine" style="margin:2px 0 0">${sub}</p>` : ''}</div><button class="x-btn" type="button" data-act="closesite" aria-label="Schliessen">×</button></div>`;
async function openPlatz(id) {
  const x = plStart(id) || PL.data?.landungen.find(l => l.id === id);
  S.site = null; PL.id = id; PL.h = null; PL.date = S.plan?.dates?.[S.day] || null; useAdd('feat', 'platz');
  $('#mapSheet').hidden = true;
  dlg('#siteDlg', `<div class="dlg-in">${plHead(x?.n || 'Startplatz')}<p class="fine">Wird geladen …</p></div>`);
  try { const j = await plDetail(id); if (PL.id === id && isOpen($('#siteDlg'))) plRender(j); } catch (e) {
    if (PL.id === id && isOpen($('#siteDlg'))) dlg('#siteDlg', `<div class="dlg-in">${plHead(x?.n || 'Startplatz')}<p><b>Keine Angaben verfügbar.</b> ${esc(errTxt(e))}</p><div class="btn-row"><button class="btn" type="button" data-act="platz" data-id="${esc(id)}">Nochmals versuchen</button></div></div>`);
  }
}
/** Platz des SHV in der Form der eigenen Startplätze, für die 3D-Ansicht. Ohne Landevolte: dort gilt die Volte des Vereins. */
async function plSite3d(id) {
  const x = plStart(id); if (!x) return null;
  let j = null; try { j = await plDetail(id); } catch { /* dann ohne Landeplatz und Wind */ }
  const l = j?.landungen.find(q => !q.zu), tag = L => L?.find(t => t.date === S.plan?.dates?.[S.day])?.stunden;
  return { id, shv: true, name: x.n, alt: x.alt, lat: x.lat, lon: x.lon, aspects: x.asp || [],
    stunde: h => { const w = tag(j?.wetter?.tage)?.find(q => q.h === h); return w ? { speed: w.w, gust: w.g, dir: w.dir } : null; },
    score: h => (x.zu ? null : tag(j?.bewertung?.tage)?.find(q => q.h === h)?.score ?? null),
    land: l && { id: l.id, name: l.n, lat: l.lat, lon: l.lon, alt: l.alt } };
}
const plText = t => `<p class="pl-text">${esc(t)}</p>`;
const plKurz = t => { const s = String(t).split('\n').find(z => z.trim()) || ''; return esc(s.length > 70 ? s.slice(0, 68).trimEnd() + '…' : s); };
const LAGE = { passt: ['zum Start', 'pl-passt'], quer: ['von der Seite', 'pl-quer'], rueckenwind: ['Rückenwind', 'pl-rueck'], schwach: ['schwach', ''] };
/** Angaben des SHV als Falten: Gefahren zuerst. Auch für die 43 Plätze mit Score. */
function plAngaben(j, { gefahr = true } = {}) {
  const p = j.platz, jn = (v, t) => (v === true ? t : null);
  const art = [jn(p.soaring, 'Soaring'), jn(p.strecke, 'Streckenflug'), jn(p.hike, 'Hike and Fly'), jn(p.toplanden, 'Toplanden')].filter(Boolean);
  const weg = [jn(p.auto, 'mit dem Auto erreichbar'), jn(p.oev, 'mit dem öffentlichen Verkehr erreichbar')].filter(Boolean);
  const warn = j.flaechen.filter(f => f.sid === p.id && (f.y === 'restrictedarea' || f.y === 'attention' || f.y === 'obstacle') && f.d);
  return `${gefahr ? fold('plg', 'Gefahren', p.gefahr ? plKurz(p.gefahr) : 'keine Angabe', `${p.gefahr ? plText(p.gefahr) : '<p class="fine" style="margin:0">Der SHV gibt hier keine Gefahren an. Das heisst nicht, dass es keine gibt.</p>'}${warn.length ? `<ul class="why-list">${warn.map(f => `<li>${esc(f.d)}</li>`).join('')}</ul>` : ''}`, { open: true, lvl: p.gefahr ? 'warn' : '' }) : ''}
    ${p.info || p.offen ? fold('pli', 'Regeln und Hinweise', plKurz(p.offen || p.info), (p.offen ? plText(p.offen) : '') + (p.info ? plText(p.info) : '')) : ''}
    ${p.zugang || weg.length || p.gebuehr ? fold('plz', 'Zugang', plKurz(weg.join(', ') || p.zugang || p.gebuehr), `${weg.length ? `<p style="margin:0 0 6px">${esc(weg.join(', '))}</p>` : ''}${p.zugang ? plText(p.zugang) : ''}${p.gebuehr ? `<p style="margin:6px 0 0"><b>Gebühren</b></p>${plText(p.gebuehr)}` : ''}`) : ''}
    ${art.length || p.stufe || p.verein || p.web ? fold('plv', 'Verein und Eignung', esc([p.stufe && 'Schwierigkeit ' + p.stufe, p.verein].filter(Boolean).join(' · ') || art.join(', ')), `${p.stufe ? `<p style="margin:0">Schwierigkeit laut SHV: ${esc(p.stufe)}</p>` : ''}${art.length ? `<p style="margin:0">Geeignet für: ${esc(art.join(', '))}</p>` : ''}${p.verein ? `<p style="margin:0">Zuständig: ${esc(p.verein)}</p>` : ''}${p.web ? `<p style="margin:6px 0 0"><a href="${esc(p.web)}" target="_blank" rel="noopener">Webseite des Vereins</a></p>` : ''}`) : ''}`;
}
const plTagName = d => { const n = Math.round((Date.parse(d + 'T12:00:00Z') - Date.parse(todayKey() + 'T12:00:00Z')) / 86400000); return n === 0 ? 'Heute' : n === 1 ? 'Morgen' : new Date(d + 'T12:00:00').toLocaleDateString('de-CH', { weekday: 'short' }).replace('.', ''); };
const plTage = (t, date) => `<div class="pl-tage" role="group" aria-label="Tag">${t.map(x => `<button type="button" class="wseg" data-act="platztag" data-d="${x.date}" aria-pressed="${x.date === date}">${esc(plTagName(x.date))}</button>`).join('')}</div>`;
function plWetter(j, tabs = true) {
  const t = j.wetter?.tage;
  if (!t?.length) return '<p class="fine">Die Prognose für diesen Platz ist noch nicht da oder älter als 18 Stunden. AFC zeigt darum keine Werte.</p>';
  const tag = t.find(x => x.date === PL.date) || t[0]; PL.date = tag.date;
  const lauf = Math.max(j.wetter.ch1 || 0, j.wetter.ch2 || 0);
  return `${tabs ? plTage(t, tag.date) : ''}<div class="hours-tbl"><table class="pl-tbl"><thead><tr><th>Uhr</th><th>Wind</th><th>Böen</th><th>Richtung</th><th>Am Start</th><th>Regen</th><th>Wolken</th><th>Grad</th></tr></thead><tbody>${tag.stunden.map(h => { const l = LAGE[h.lage] || ['–', '']; return `<tr><td>${h.h}</td><td>${wChip(h.w, 'mk-wm')}</td><td>${num(h.g) ? wChip(h.g, 'mk-wg') : '–'}</td><td>${arrow(h.dir)} ${dirLabel(h.dir)}</td><td class="${l[1]}">${l[0]}</td><td>${num(h.regen) ? (h.regen > 0 ? h.regen.toFixed(1) + ' mm' : '0') : '–'}</td><td>${num(h.wolken) ? h.wolken + ' %' : '–'}</td><td>${num(h.temp) ? Math.round(h.temp) + '°' : '–'}</td></tr>`; }).join('')}</tbody></table></div>
    <p class="fine" style="margin:4px 0 0">Bodenwind in km/h, direkt von MeteoSchweiz (ICON, Lauf ${new Date(lauf).toLocaleTimeString('de-CH', { hour: '2-digit', minute: '2-digit' })} Uhr). Talwind, Lee und Föhn am Platz sind darin nicht geprüft.</p>`;
}
/** Score Stunde für Stunde mit den Gründen, für den gewählten Tag. */
function plBewertung(j) {
  const B = j.bewertung, t = B.tage.find(x => x.date === PL.date) || B.tage[0];
  if (!t) return '';
  const best = t.best, at = h => t.stunden.find(x => x.h === h), hr = at(PL.h) || at(best?.peak) || t.stunden[0];
  if (!hr) return `<div class="pl-note" role="status"><b>Keine Bewertung.</b> Für diesen Tag kommen keine Flugstunden mehr.</div>`;
  const zeichen = { ok: ['✓', 'in Ordnung'], warn: ['!', 'beachten'], danger: ['✕', 'nicht fliegbar'] };
  PL.date = t.date;
  return `<div class="pl-score">${plTage(B.tage, t.date)}
    <div class="hr-head">${ringHtml(hr.score)}<div><h3>${hr.h}–${hr.h + 1} Uhr: ${DECISION[cls(hr.score)]}</h3><p class="fine" style="margin:0">${best ? `Bestes Fenster ${best.from}–${best.to} Uhr, Score ${Math.round(best.score)}` : 'Kein Startfenster an diesem Tag'}</p></div></div>
    <div class="pl-std" role="group" aria-label="Stunde">${t.stunden.map(h => `<button type="button" class="rc s-${cls(h.score)}${h.h === hr.h ? ' sel' : ''}" data-act="platzstd" data-h="${h.h}" aria-pressed="${h.h === hr.h}" aria-label="${h.h} Uhr, Score ${h.score}"><small>${h.h}</small>${h.score}</button>`).join('')}</div>
    <ul class="why">${hr.why.map(f => { const [z, a] = zeichen[f.lvl] || zeichen.warn; return `<li class="why-${f.lvl}"><span class="why-i" aria-label="${a}">${z}</span><b>${esc(f.k)}</b><span>${esc(f.t)}</span></li>`; }).join('')}</ul>
    ${hr.hard.length ? `<ul class="ko">${hr.hard.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}
    ${hr.reasons.length ? fold('plr', 'Alle Punkte', `${hr.reasons.length} ${hr.reasons.length === 1 ? 'Hinweis' : 'Hinweise'} zu dieser Stunde`, `<ul class="rs">${hr.reasons.map(x => `<li>${esc(x)}</li>`).join('')}</ul>`) : ''}
    ${B.zone.hoechstens ? `<p class="fine" style="margin:6px 0 0"><b>Region in der Testphase.</b> Im Rückblick war AFC hier noch nicht streng genug oder ist noch nicht fertig geprüft. Darum zeigt es höchstens ${B.zone.hoechstens} Punkte, also nie mehr als «Prüfen».</p>` : ''}
    <p class="fine" style="margin:6px 0 10px">Regeln für ${esc(B.zone.name)}, Prognose von MeteoSchweiz (Lauf ${new Date(B.stand).toLocaleTimeString('de-CH', { hour: '2-digit', minute: '2-digit' })} Uhr). Entscheiden musst du am Start selbst.</p></div>`;
}
function plRender(j) {
  const p = j.platz, start = p.y === 'start', scroll = $('#siteDlg .dlg-in')?.scrollTop || 0;
  const st = j.stationen, eigen = j.flaechen.some(f => f.sid === p.id);
  dlg('#siteDlg', `<div class="dlg-in">
    ${plHead(p.n, `${p.alt ?? '–'} m${p.altQuelle === 'Höhenmodell' ? ' (aus dem Höhenmodell)' : ''} · ${start ? 'Startrichtung ' + esc(plAsp(p)) : 'Landeplatz'} · ${esc(j.region ? regName(j.region) : 'Schweiz')}`)}
    ${p.zu ? `<div class="pl-note zu" role="status"><b>Gesperrt laut SHV.</b> ${esc(p.offen || 'Hier nicht starten, bis der Verein den Platz wieder freigibt.')}</div>` : ''}
    ${start && j.bewertung && !p.zu ? plBewertung(j) + fold('plw', 'Prognose im Detail', 'Wind, Böen, Regen und Wolken je Stunde', plWetter(j, false)) : start ? `<div class="pl-note" role="status"><b>Score in Prüfung.</b> Für diesen Platz gibt AFC noch keine Empfehlung. Die Regeln für Föhn, Bise und Talwind sind hier erst nach einem Rückblick-Test bereit. Prognose und Messungen sind Fakten, keine Freigabe.</div>${plWetter(j)}` : ''}
    ${start && !p.zu ? plBahn(j) : ''}
    <div class="folds" style="margin-top:12px">
      ${plAngaben(j)}
      ${start ? fold('plm', 'Jetzt gemessen', st.length ? `${esc(st[0].name)}: ${num(st[0].wind) ? Math.round(st[0].wind) + ' km/h' : 'kein Wert'}` : 'keine Station im Umkreis von 20 km', st.length ? `<ul class="pl-list">${st.map(s => `<li><span><b>${esc(s.name)}</b><small>${s.alt ?? '–'} m · ${s.km} km entfernt · ${ageTxt(ageMin(s.time, s.age))}</small></span><span>${wChip(s.wind, 'mk-wm')} ${num(s.gust) ? wChip(s.gust, 'mk-wg') : ''} ${arrow(s.dir)}</span></li>`).join('')}</ul>` : '<p class="fine" style="margin:0">In der Nähe misst keine Station, die AFC kennt. Wind vor Ort prüfen.</p>', { open: true }) : ''}
      ${start ? fold('pll', 'Landeplätze', j.landungen.length ? `${esc(j.landungen[0].n)}, ${j.landungen[0].km} km` : 'keiner im Umkreis von 8 km erfasst', j.landungen.length ? `<ul class="pl-list">${j.landungen.map(l => `<li><span><b>${esc(l.n)}</b><small>${l.alt ?? '–'} m · ${l.km} km Luftlinie${l.zu ? ' · gesperrt' : ''}</small>${l.gefahr ? `<small class="pl-gef">${esc(l.gefahr)}</small>` : ''}</span><button class="btn sec" type="button" data-act="platz" data-id="${esc(l.id)}">Details</button></li>`).join('')}</ul><p class="fine" style="margin:6px 0 0">Entfernung in der Luftlinie. Ob du ihn erreichst, hängt von Wind und Schirm ab.</p>` : '<p class="fine" style="margin:0">Der SHV führt in der Nähe keinen Landeplatz. Beim Verein nachfragen.</p>') : ''}
      ${j.gelaende ? fold('plh', 'Gelände', `Hang ${Math.round(j.gelaende.slopeDeg)}° steil`, `<p style="margin:0">Der Hang am Start ist rund ${Math.round(j.gelaende.slopeDeg)}° steil. Im Umkreis von 500 m beträgt der Höhenunterschied ${Math.round(j.gelaende.relief500m)} m.</p><p class="fine" style="margin:4px 0 0">Gerechnet aus offenen Höhendaten mit rund 30 m Auflösung.</p>`) : ''}
    </div>
    <div class="btn-row" style="justify-content:flex-start;margin-top:12px">${start && miniOk() ? `<button class="btn sec" type="button" data-act="site3d" data-id="${esc(p.id)}">In 3D ansehen</button>` : ''}<button class="btn sec" type="button" data-act="platzkarte" data-id="${esc(p.id)}">${eigen ? 'Flächen und Volte auf der Karte' : 'Auf der Karte zeigen'}</button></div>
    <p class="fine">Angaben: Schweizerischer Hängegleiter-Verband SHV, Stand ${esc(whenTxt(Date.parse(j.stand)))}. Verbindlich sind die Tafeln vor Ort und der Verein.</p>
  </div>`);
  const el = $('#siteDlg .dlg-in'); if (el) el.scrollTop = scroll;
}
/** Angaben des SHV zu einem der 43 Plätze mit Score. */
async function plFillSite(id) {
  const shv = PL.data?.bySite?.[id], el = $('#plNear');
  if (!shv || !el) return;
  try { const j = await plDetail(shv); if ($('#plNear') === el) { el.innerHTML = `${j.platz.zu ? `<p class="volte-warn" style="margin:0 0 6px">Gesperrt laut SHV. ${esc(j.platz.offen || '')}</p>` : ''}${plAngaben(j)}<p class="fine" style="margin:6px 0 0">Quelle: SHV. Fliesst nicht in den Score ein.</p>`; $('#plSum').textContent = j.platz.zu ? 'gesperrt' : j.platz.gefahr ? 'Gefahren und Regeln' : 'Regeln und Zugang'; } } catch (e) { foldWeg(el, 'Angaben des Vereins', e); }
}
const plSiteFold = id => (PL.data?.bySite?.[id] ? fold('plshv', 'Angaben des Vereins', '<span id="plSum">wird geladen …</span>', '<div id="plNear"><p class="fine" style="margin:0">Wird geladen …</p></div>') : '');

/* ---- Flächen am Platz: Start- und Landefläche, Volte, Sperrflächen, Kabel */
const PL_STIL = { launcharea: ['#2e7d32', 'Startfläche'], landingarea: ['#3f51b5', 'Landefläche'], landingpattern: ['#3f51b5', 'Landevolte'], restrictedarea: ['#c62828', 'Sperrfläche'], attention: ['#ef6c00', 'Achtung'], obstacle: ['#c62828', 'Hindernis'], parking: ['#607d8b', 'Parkplatz'], packingarea: ['#8d6e63', 'Packplatz'], access: ['#607d8b', 'Zugang'], roadclosed: ['#c62828', 'Strasse gesperrt'] };
async function plKarte(id) {
  const j = await plDetail(id), p = j.platz;
  closeDlg($('#siteDlg'));
  setTab('map');
  if (!initMap()) return;
  if (PL.flaechen) M.map.removeLayer(PL.flaechen);
  PL.flaechen = L.layerGroup().addTo(M.map);
  for (const f of j.flaechen) {
    const [c, t] = PL_STIL[f.y] || ['#607d8b', f.y], o = { color: c, weight: f.flaeche ? 2 : 3, fillOpacity: 0.18 }, tip = document.createElement('span');
    tip.textContent = f.d ? `${t}: ${f.d}` : t;
    const l = f.g[0]?.length === 1 ? L.circleMarker(f.g[0][0], { ...o, radius: 6 }) : f.flaeche ? L.polygon(f.g, o) : L.polyline(f.g, { ...o, ...(f.y === 'access' ? { dashArray: '4 6' } : {}) });
    l.bindTooltip(tip, { sticky: true }).addTo(PL.flaechen);
  }
  M.map.setView([p.lat, p.lon], 15);
}

/* ---- Region: ein Tipp zeigt die ganze Schweiz, von dort in eine Region oder zu einem Platz */
const heim = () => { const h = store.get('heim', 'be'); return !regList().length || regList().some(r => r.id === h) ? h : 'be'; };
const CH_BOX = [[45.82, 5.96], [47.81, 10.49]];
const regBox = r => [[r.la0, r.lo0], [r.la0 + (r.ny - 1) * r.dla, r.lo0 + (r.nx - 1) * r.dlo]];
function regGo(id) {
  if (!M.map) return;
  if (id === 'be') return M.map.setView([46.62, 7.85], 10);
  const r = regList().find(x => x.id === id);
  if (!r) return M.map.fitBounds(CH_BOX, { paddingTopLeft: [wide() ? 410 : 0, 0], paddingBottomRight: [0, wide() ? 0 : Math.round(M.map.getSize().y * 0.62)] });   // auf dem Handy liegt unten das Blatt
  const [a, b] = regBox(r), at = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  M.map.setView(at, Math.max(9, M.map.getBoundsZoom([a, b])));
}
const regRows = () => regList().map(r => { const L = PL.data?.starts.filter(x => x.r === r.id) || [], n = L.filter(x => PL.sc?.s?.[x.id]).length, mit = S.plan.sites.filter(s => regFor(s.lat, s.lon) === r.id).length + n, neu = L.length - n; return `<div class="reg-row"><button type="button" class="sheet-row" data-act="reggo" data-id="${r.id}"><span><b>${esc(r.name)}</b><small>${[mit && `${mit} mit Score`, neu && `${neu} in Prüfung`].filter(Boolean).join(', ') || 'Wetter und Karte'}</small></span></button><button type="button" class="reg-heim" data-act="regheim" data-id="${r.id}" aria-pressed="${heim() === r.id}" aria-label="${esc(r.name)} als meine Region">${heim() === r.id ? 'Meine Region' : 'Wählen'}</button></div>`; }).join('');
function regSheet() {
  if (!S.plan || !initMap()) return;
  plLoad().then(() => { const l = $('#regList'); if (l && !$('#plSuche')?.value) l.innerHTML = regRows(); });
  regGo('ch');
  sheetShow(`<div class="sheet-top"><div><h3>Ganze Schweiz</h3><p class="fine" style="margin:0">${PL.sc?.zonen?.length ? 'Farbige Punkte haben einen Score, graue sind noch in Prüfung.' : 'Scores gibt es vorerst im Berner Oberland.'} In «Meine Region» öffnet sich die Karte beim nächsten Start.</p></div></div>
    <input type="search" id="plSuche" class="pl-suche" placeholder="Startplatz suchen" aria-label="Startplatz suchen" autocomplete="off" enterkeyhint="search">
    <div class="sheet-list" id="regList">${regRows()}</div><div class="sheet-act"><button class="btn sec" type="button" data-act="closesheet">Schliessen</button></div>`);
}
const norm = t => String(t).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
function plSuche(q) {
  const l = $('#regList'), w = norm(q).split(/\s+/).filter(Boolean);
  if (!l) return;
  if (!w.length) { l.innerHTML = regRows(); return; }
  const passt = t => { const n = norm(t); return w.every(x => n.includes(x)); };
  const alt = S.plan.sites.filter(s => passt(nmFull(s) + ' ' + s.name)).slice(0, 12).map(s => { const b = s.days[S.day]?.best; return `<button type="button" class="sheet-row" data-act="site" data-id="${esc(s.id)}"><span><b>${esc(nmFull(s))}</b><small>${s.alt} m · ${esc(aspectText(s))}</small></span><span class="mini-pill s-${s.blocked ? 'none' : cls(b?.score)}">${s.blocked ? '✕' : b ? b.score : '–'}</span></button>`; });
  // Viele Starts heissen anders als der Ort (Fiesch: «Kühboden»). Darum zählen auch Landeplätze und Stationen in der Nähe.
  const orte = [...(PL.data?.landungen || []), ...(S.plan.stations || []).filter(x => num(x.lat))].filter(o => passt(o.n || o.name));
  const nah = x => orte.some(o => haversineKm(x.lat, x.lon, o.lat, o.lon) < 7), rang = x => (passt(x.n) ? 0 : nah(x) ? 1 : 2);
  const neu = (PL.data?.starts || []).filter(x => passt(x.n + ' ' + regName(x.r)) || nah(x)).sort((a, b) => rang(a) - rang(b)).slice(0, 40).map(plRow);
  l.innerHTML = alt.concat(neu).join('') || `<p class="fine">Kein Startplatz mit diesem Namen gefunden.</p>`;
}
document.addEventListener('input', e => { if (e.target.id === 'plSuche') plSuche(e.target.value); });
