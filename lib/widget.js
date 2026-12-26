// iPhone-Widget (13.x): bester Startplatz des Tages mit Score, Fenster und Föhn/Bise-Hinweis.
// Reine Funktionen: der Server liefert damit /api/widget (persönlicher Link, nur lesen),
// das Scriptable-Skript (Übergang bis zur App-Hülle) und später das native WidgetKit-Widget lesen dasselbe.
import { foehnNotice, biseNotice } from './notify.js';

export const WIDGET_VERSION = 1;
/** Ab dieser Stunde (Zürich) zeigt das Widget morgen: abends interessiert der nächste Flugtag. */
export const EVENING_HOUR = 17;

const cls = s => (s >= 80 ? 'ok' : s >= 55 ? 'warn' : 'danger');
const dayLabel = (d, date) => (d === 0 ? 'Heute' : d === 1 ? 'Morgen' : `${date.slice(8)}.${date.slice(5, 7)}.`);
const shortName = s => s.short || s.name;

/**
 * plan: planPayload (Stufe des Piloten, persönlich wenn aktiv), favs: Favoriten-Ids,
 * now: { date: 'YYYY-MM-DD', hour } in Zürcher Zeit, scope: 'fav' (Favoriten, sonst alle) oder 'all'.
 */
export function widgetData(plan, { favs = [], now, scope = 'fav', fetchedAt = null, nowMs = Date.now() } = {}) {
  if (!plan?.ok || !Array.isArray(plan.dates)) return { ok: false, v: WIDGET_VERSION, error: 'Noch keine Prognose' };
  const t = Math.max(0, plan.dates.indexOf(now?.date));
  const hasDay = d => (plan.sites || []).some(s => !s.blocked && s.days?.[d]?.best);
  let d = t;
  if ((now?.hour ?? 0) >= EVENING_HOUR || !hasDay(t)) d = t + 1 < plan.dates.length ? t + 1 : t;
  const favSet = new Set(favs);
  const all = (plan.sites || []).filter(s => !s.blocked && s.days?.[d]?.best);
  const favPool = all.filter(s => favSet.has(s.id));
  const useFav = scope !== 'all' && favPool.length > 0;
  const ranked = (useFav ? favPool : all).map(s => ({ s, b: s.days[d].best })).sort((a, b) => b.b.score - a.b.score || a.s.name.localeCompare(b.s.name));
  const date = plan.dates[d];
  const age = fetchedAt ? Math.round((nowMs - Date.parse(fetchedAt)) / 60000) : null;
  const base = { ok: true, v: WIDGET_VERSION, day: d - t, dayLabel: dayLabel(d - t, date), date, fav: useFav, favCount: favSet.size, at: new Date(nowMs).toISOString(), ageMin: age, stale: age != null && age > 180 };
  // Föhn/Bise gelten für die ganze Region: die stärkere Warnung, kurz für den Sperrbildschirm
  const fo = foehnNotice(plan, d), bi = biseNotice(plan, d);
  const pick = [fo, bi].filter(Boolean).sort((a, b) => /danger$/.test(b.key) - /danger$/.test(a.key))[0];
  const warn = pick ? { text: pick.title.replace(/ (heute|morgen)$/, ''), level: /danger$/.test(pick.key) ? 'danger' : 'warn' } : null;
  if (!ranked.length) return { ...base, best: null, more: [], warn, url: '/' };
  const top = ranked[0];
  return {
    ...base,
    best: {
      id: top.s.id, name: top.s.name, short: shortName(top.s), area: top.s.area,
      score: top.b.score, label: top.b.decision?.label || '', cls: cls(top.b.score), from: top.b.from, to: top.b.to
    },
    more: ranked.slice(1, 3).map(x => ({ id: x.s.id, short: shortName(x.s), score: x.b.score, cls: cls(x.b.score) })),
    warn,
    url: '/?site=' + encodeURIComponent(top.s.id)
  };
}

/** Kurze Zeile, z. B. für den Sperrbildschirm (eine Zeile) oder zum Testen. */
export function widgetLine(w) {
  if (!w?.ok) return 'AFC: keine Prognose';
  if (!w.best) return `AFC ${w.dayLabel}: kein Fenster`;
  return `${w.dayLabel} ${w.best.score} ${w.best.short}${w.warn ? ' · ' + w.warn.text : ''}`;
}

/**
 * Scriptable-Skript (https://scriptable.app): fertiger Text zum Einfügen. Holt /api/widget mit dem persönlichen
 * Schlüssel und zeichnet Homescreen- (klein, mittel) und Sperrbildschirm-Widgets (rund, rechteckig, Zeile).
 */
export function scriptableScript({ base, key }) {
  const url = `${String(base).replace(/\/$/, '')}/api/widget?k=${encodeURIComponent(key)}`;
  return `// AFC Widget · bester Startplatz (Scriptable)
// Persönlicher Link: nicht weitergeben. In AFC unter Einstellungen › iPhone-Widget kannst du ihn jederzeit erneuern.
const URL_ = ${JSON.stringify(url)};
const APP = ${JSON.stringify(String(base).replace(/\/$/, ''))};
const C = { ok: new Color('#34c77b'), warn: new Color('#f2b33d'), danger: new Color('#ef5a5a'), bg: new Color('#0f1b2b'), bg2: new Color('#1a2d45'), fg: Color.white(), dim: new Color('#ffffff', 0.62) };
const fam = config.widgetFamily || 'medium';
const fm = FileManager.local();
const cache = fm.joinPath(fm.cacheDirectory(), 'afc-widget.json');

async function load() {
  try {
    const r = new Request(URL_); r.timeoutInterval = 12;
    const j = await r.loadJSON();
    if (j && j.ok) { fm.writeString(cache, JSON.stringify(j)); return j; }
    if (j && j.error) return { ok: false, error: j.error };
  } catch (e) {}
  if (fm.fileExists(cache)) { const j = JSON.parse(fm.readString(cache)); j.offline = true; return j; }
  return { ok: false, error: 'Keine Verbindung' };
}
function hm(iso) { const d = new Date(iso); return ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2); }
function txt(st, s, size, color, weight) {
  const t = st.addText(String(s)); t.textColor = color || C.fg;
  t.font = weight === 'bold' ? Font.boldRoundedSystemFont(size) : weight === 'heavy' ? Font.heavyRoundedSystemFont(size) : Font.mediumRoundedSystemFont(size);
  t.lineLimit = 1; t.minimumScaleFactor = 0.6; return t;
}

const w = await load();
const wd = new ListWidget();
wd.url = APP + (w.url || '/');
wd.refreshAfterDate = new Date(Date.now() + 30 * 60000);

if (fam.startsWith('accessory')) {
  // Sperrbildschirm: iOS färbt selbst ein, darum ohne Farben
  if (!w.ok || !w.best) {
    txt(wd, fam === 'accessoryCircular' ? '–' : 'AFC: ' + (w.error || 'kein Fenster'), 12, null, 'bold');
  } else if (fam === 'accessoryCircular') {
    wd.addAccessoryWidgetBackground = true;
    const s = wd.addStack(); s.layoutVertically(); s.centerAlignContent();
    const a = s.addStack(); a.addSpacer(); txt(a, w.best.score, 20, null, 'heavy'); a.addSpacer();
    const b = s.addStack(); b.addSpacer(); txt(b, w.warn ? '⚠︎' : 'AFC', 10, null, 'bold'); b.addSpacer();
  } else if (fam === 'accessoryInline') {
    txt(wd, w.dayLabel + ' ' + w.best.score + ' ' + w.best.short + (w.warn ? ' ⚠︎' : ''), 12, null, 'bold');
  } else {
    txt(wd, 'AFC ' + w.dayLabel, 11, null, 'bold');
    txt(wd, w.best.score + ' ' + w.best.short, 17, null, 'heavy');
    txt(wd, w.warn ? '⚠︎ ' + w.warn.text : w.best.from + '–' + w.best.to + ' Uhr · ' + w.best.label, 11);
  }
} else {
  const g = new LinearGradient(); g.colors = [C.bg2, C.bg]; g.locations = [0, 1]; wd.backgroundGradient = g;
  wd.setPadding(14, 14, 12, 14);
  const head = wd.addStack(); head.centerAlignContent();
  txt(head, 'AFC · ' + (w.ok ? w.dayLabel : ''), 12, C.dim, 'bold');
  head.addSpacer();
  if (w.ok && w.fav) txt(head, '★', 11, C.dim);
  wd.addSpacer(6);
  if (!w.ok) {
    txt(wd, w.error || 'Keine Daten', 14, C.fg, 'bold');
  } else if (!w.best) {
    txt(wd, 'Kein Flugfenster', 16, C.fg, 'bold');
  } else {
    const row = wd.addStack(); row.centerAlignContent();
    const left = row.addStack(); left.layoutVertically();
    txt(left, w.best.score, fam === 'small' ? 40 : 44, C[w.best.cls], 'heavy');
    txt(left, w.best.label, 12, C[w.best.cls], 'bold');
    if (fam !== 'small') {
      row.addSpacer(14);
      const r = row.addStack(); r.layoutVertically();
      txt(r, w.best.name, 17, C.fg, 'bold');
      txt(r, w.best.from + '–' + w.best.to + ' Uhr', 13, C.dim);
      for (const m of w.more) { const mm = r.addStack(); txt(mm, m.short, 12, C.dim); mm.addSpacer(5); txt(mm, m.score, 12, C[m.cls], 'bold'); }
      row.addSpacer();
    }
    if (fam === 'small') { wd.addSpacer(2); txt(wd, w.best.short, 14, C.fg, 'bold'); txt(wd, w.best.from + '–' + w.best.to + ' Uhr', 11, C.dim); }
  }
  wd.addSpacer();
  const foot = wd.addStack(); foot.centerAlignContent();
  if (w.ok && w.warn) txt(foot, '⚠︎ ' + w.warn.text, 11, C[w.warn.level], 'bold');
  else txt(foot, w.offline ? 'offline · Stand ' + hm(w.at) : w.stale ? 'Prognose älter als 3 h' : 'Stand ' + hm(w.at), 10, C.dim);
}

if (config.runsInWidget) Script.setWidget(wd);
else if (fam === 'small') await wd.presentSmall(); else await wd.presentMedium();
Script.complete();
`;
}
