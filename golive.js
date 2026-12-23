// AFC Live: Seite des Live-Links (golive.html, /l/<token>) für Partner und Rückholer, ohne App und ohne Konto.
// Holt alle 10 s (im Notfall alle 5 s) den Stand vom Server: Position, Spur der letzten 45 Minuten, Höhe, Landung, Notfall.
import { lv95, fmtLv95, fmtWgs, REASON_TEXT } from '/notfall.js';

const L = window.L;
const token = location.pathname.split('/').pop();
const $ = s => document.querySelector(s);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const num = Number.isFinite;
const clock = t => new Date(t).toLocaleTimeString('de-CH', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Zurich' });
const ago = s => (s == null ? '' : s < 50 ? 'gerade eben' : s < 3600 ? `vor ${Math.round(s / 60)} min` : `seit ${Math.floor(s / 3600)} h ${Math.round((s % 3600) / 60)} min`);
const dur = ms => { const m = Math.max(0, Math.round(ms / 60000)); return m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m} min`; };
const hm = ms => { const m = Math.max(0, Math.floor(ms / 60000)); return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`; };
const distKm = (a, b) => { const r = Math.PI / 180, x = (b.lon - a.lon) * r * Math.cos((a.lat + b.lat) / 2 * r), y = (b.lat - a.lat) * r; return Math.hypot(x, y) * 6371; };
const STATE = { ground: 'Am Boden', flying: 'Fliegt', landed: 'Gelandet', ended: 'Beendet', sos: 'NOTFALL', silent: 'Kein Empfang' };

const map = L.map('map', { zoomControl: false, attributionControl: true, minZoom: 7, maxZoom: 17 });
map.attributionControl.setPrefix(false);
L.tileLayer('https://wmts.geo.admin.ch/1.0.0/ch.swisstopo.pixelkarte-farbe/default/current/3857/{z}/{x}/{y}.jpeg', { maxZoom: 17, attribution: '© <a href="https://www.swisstopo.admin.ch/" target="_blank" rel="noopener">swisstopo</a>' }).addTo(map);
map.setView([46.75, 7.9], 9);
const track = L.polyline([], { color: '#2747c9', weight: 4, opacity: 0.85, lineJoin: 'round' }).addTo(map);
let me = null, meName = null;
const tgt = L.marker([46.75, 7.9], { icon: L.divIcon({ className: '', html: '<div class="tgt"></div>', iconSize: [0, 0] }), keyboard: false, interactive: false });
let first = true, follow = true, timer = 0, lastSos = null;
map.on('dragstart', () => { follow = false; });

/** Wegbeschreibung zum Punkt: Apple Karten auf dem iPhone, sonst Google Maps (beide ohne Anmeldung). */
const routeUrl = (lat, lon) => (/iPhone|iPad|Macintosh/.test(navigator.userAgent)
  ? `https://maps.apple.com/?daddr=${lat},${lon}&dirflg=d` : `https://www.google.com/maps/dir/?api=1&destination=${lat},${lon}`);

function render(d) {
  const card = $('#card'), l = d.last, s = d.state;
  card.hidden = false; $('#msg').hidden = true;
  $('#msg').hidden = true; card.hidden = false;
  card.classList.toggle('is-sos', s === 'sos');
  document.title = s === 'sos' ? `NOTFALL ${d.name} · AFC Live` : `${d.name} · AFC Live`;
  let html = `<div class="h"><h1>${esc(d.name)}${d.ended ? '' : ' live'}</h1><span class="pill" data-s="${s}">${STATE[s] || s}</span></div>`;
  if (s === 'sos' && d.sos) {
    const p = num(d.sos.lat) ? d.sos : l, c = p ? lv95(p.lat, p.lon) : null;
    html += `<div class="sosbox"><h2>${esc(REASON_TEXT[d.sos.reason] || 'Notfall gemeldet')}</h2>
      <p>Gemeldet um ${clock(d.sos.at)}. Versuche ${esc(d.name)} anzurufen. Kommt keine Antwort, alarmiere die Rega und nenne diese Koordinaten:</p>
      ${c ? `<div class="coord">${fmtLv95(c)}</div><p class="fine" style="margin-top:0">LV95 · ${esc(fmtWgs(p.lat, p.lon))}${num(p.alt) ? ` · ${Math.round(p.alt)} m ü. M.` : ''}</p>` : '<p>Keine Position bekannt.</p>'}
      <div class="row"><a class="btn sos" href="tel:1414">Rega 1414 anrufen</a>${p ? `<a class="btn" href="${routeUrl(p.lat, p.lon)}" target="_blank" rel="noopener">Route dorthin</a>` : ''}</div></div>`;
  } else if (l) {
    const end = d.landedAt && s !== 'flying' ? d.landedAt : l.t, km = d.start ? distKm(d.start, l) : 0;
    const cell = (k, v, u, c = '') => `<div class="n${c}"><small>${k}</small><span><b>${v}</b><u>${u}</u></span></div>`;
    html += `<div class="nums" aria-label="Flugdaten">${cell('Flugzeit', d.takeoffAt ? hm(end - d.takeoffAt) : '0:00', 'h')}${cell('Distanz', km.toFixed(km >= 99.95 ? 0 : 1).replace('.', ','), 'km')}${cell('Höhe', num(l.alt) ? Math.round(l.alt) : '–', 'm', ' big')}${cell('Tempo', num(l.gs) ? Math.round(l.gs * 3.6) : '–', 'km/h')}${cell('Steigen', num(l.vz) ? (l.vz > 0 ? '+' : l.vz < 0 ? '−' : '') + Math.abs(l.vz).toFixed(1).replace('.', ',') : '–', 'm/s', ' big vz' + (num(l.vz) && s === 'flying' ? (l.vz >= 0.5 ? ' up' : l.vz <= -2 ? ' dn' : '') : ''))}</div>`;
    const bits = [];
    if (s === 'landed' || (d.landedAt && s !== 'flying')) bits.push(`<b>Gelandet${d.place ? ' ' + esc(d.place) : ''}</b>${d.landedAt ? ' um ' + clock(d.landedAt) : ''}${d.takeoffAt && d.landedAt ? ` nach ${dur(d.landedAt - d.takeoffAt)}` : ''}`);
    else if (d.takeoffAt && s === 'flying') bits.push(`In der Luft seit ${clock(d.takeoffAt)}`);
    if (s === 'silent') bits.push(`<b>Seit ${clock(l.t)} keine Position.</b> In den Bergen fehlt oft der Empfang. Kommt lange nichts, ruf an.`);
    else bits.push(`Letzte Position ${ago(d.age)}${d.batt != null ? ` · Akku ${d.batt} %` : ''}`);
    if (d.target && s === 'flying') bits.push(`Fliegt nach <b>${esc(d.target.name)}</b>`);
    html += `<p class="sub">${bits.join('<br>')}</p>`;
    const go = s === 'landed' || d.landedAt ? l : d.target || l;
    html += `<div class="row"><a class="btn pri" href="${routeUrl(go.lat, go.lon)}" target="_blank" rel="noopener">${s === 'landed' || d.landedAt ? 'Route zum Landeort' : d.target ? 'Route zum Ziel' : 'Route dorthin'}</a><button class="btn" type="button" data-a="ctr">Zur Position</button></div>`;
    if (d.sos?.cleared) html += `<p class="fine">Notfall um ${clock(d.sos.at)} gemeldet, um ${clock(d.sos.cleared)} aufgehoben: alles in Ordnung.</p>`;
  } else html += '<p class="sub">Noch keine Position. Die Seite lädt von selbst neu, sobald AFC Go sendet.</p>';
  html += `<p class="fine">${d.ended ? 'Die Aufnahme ist beendet. Der Link läuft bald ab.' : 'Die Seite aktualisiert sich von selbst.'} Position aus AFC Go, kann ungenau oder verzögert sein.</p>`;
  if (card.innerHTML !== html) card.innerHTML = html;
  const nb = card.querySelector('.nums');   // lange Werte: Einheiten weichen auf kleinen Handys
  nb?.classList.toggle('is-long', [...nb.querySelectorAll('b')].reduce((a, b) => a + b.textContent.length, 0) >= 18);

  // Karte
  const pts = (d.track || []).map(p => [p[0], p[1]]);
  track.setLatLngs(pts);
  const p = s === 'sos' && num(d.sos?.lat) ? d.sos : l;
  if (p) {
    if (!me || meName !== d.name) {   // Punkt mit dem Vornamen darüber
      me?.remove(); meName = d.name;
      me = L.marker([p.lat, p.lon], { icon: L.divIcon({ className: '', html: `<div class="me"></div><div class="me-n">${esc(d.name)}</div>`, iconSize: [0, 0] }), keyboard: false });
    }
    me.setLatLng([p.lat, p.lon]).addTo(map);
    me.getElement()?.firstChild?.classList.toggle('is-sos', s === 'sos');
    if (first) { show(p, s === 'sos' ? 15 : 13, false); first = false; }
    else if (follow) show(p, map.getZoom(), !matchMedia('(prefers-reduced-motion: reduce)').matches);
  }
  if (d.target && s === 'flying') tgt.setLatLng([d.target.lat, d.target.lon]).addTo(map); else tgt.remove();
  // neuer Notfall: Ton und Vibration (wenn der Browser es erlaubt)
  if (s === 'sos' && d.sos && lastSos !== d.sos.at) { lastSos = d.sos.at; alarm(); }
}
/** Punkt in die Mitte der freien Kartenfläche unter der Karte mit den Angaben setzen (nicht dahinter). */
function show(p, zoom, animate) {
  const h = $('#card').hidden ? 0 : $('#card').getBoundingClientRect().bottom;
  const at = map.project([p.lat, p.lon], zoom).subtract([0, h / 2]);
  map.setView(map.unproject(at, zoom), zoom, { animate });
}
function alarm() {
  try { navigator.vibrate?.([400, 200, 400, 200, 800]); } catch { /* ohne Vibration */ }
  try {
    const a = new AudioContext(), o = a.createOscillator(), g = a.createGain();
    o.type = 'square'; o.frequency.value = 880; g.gain.value = 0.08; o.connect(g).connect(a.destination);
    o.start(); for (let i = 0; i < 6; i++) o.frequency.setValueAtTime(i % 2 ? 660 : 880, a.currentTime + i * 0.35);
    o.stop(a.currentTime + 2.1);
  } catch { /* Ton erst nach dem ersten Tippen erlaubt */ }
}
async function load() {
  clearTimeout(timer);
  let wait = 10000;
  try {
    const r = await fetch('/api/l/' + encodeURIComponent(token), { cache: 'no-store' });
    if (r.status === 404 || r.status === 400) {
      $('#card').hidden = true; $('#msg').hidden = false;
      $('#msg').innerHTML = '<div><h1>Dieser Live-Link ist abgelaufen</h1><p>Der Pilot teilt gerade keine Position, oder der Flugtag ist vorbei.</p></div>';
      wait = 60000;
    } else if (r.ok) { const d = await r.json(); render(d); if (d.state === 'sos') wait = 5000; if (d.ended) wait = 60000; }
  } catch { wait = 15000; /* kein Netz: nochmals */ }
  timer = setTimeout(load, document.visibilityState === 'visible' ? wait : Math.max(wait, 30000));
}
document.addEventListener('click', e => { if (e.target.closest('[data-a="ctr"]')) { if (!me) return; follow = true; const ll = me.getLatLng(); show({ lat: ll.lat, lon: ll.lng }, Math.max(map.getZoom(), 13), true); } });
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') load(); });
load();
