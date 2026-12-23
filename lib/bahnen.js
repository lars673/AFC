// Bahn-Hinweis je Startplatz (12.23): fährt die Bahn hinauf an diesem Tag?
// Nur ein Hinweis für den Piloten, zählt NIE zum Score (Lars, 8.12.2026: «soll den Score nicht beeinflussen,
// aber einfach als Bemerkung stehen»).
//
// Quellen: lib/bahnen.json mit den Betriebszeiten von den Seiten der Betreiber (Stand siehe meta.checked).
// Die Jungfraubahnen (Firstbahn, Männlichen, Schynige Platte) veröffentlichen ihre Saison- und Revisionsplanung
// maschinenlesbar auf jungfrau.ch; der Server holt sie live (Zustand heute, z. B. «wegen Wind eingestellt»,
// und die Perioden des ganzen Jahres). Fällt das aus, gelten die Perioden aus bahnen.json.

import { planTag } from './fahrplan.js';

const DAY = 86400000;
const WD = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'];
const WD_EN = { SUNDAY: 0, MONDAY: 1, TUESDAY: 2, WEDNESDAY: 3, THURSDAY: 4, FRIDAY: 5, SATURDAY: 6 };
const MON = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];

const isDate = s => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);
const wday = d => new Date(d + 'T12:00:00Z').getUTCDay();
const addDays = (d, n) => new Date(Date.parse(d + 'T12:00:00Z') + n * DAY).toISOString().slice(0, 10);
/** «Sa 12.12.» oder «5. Mai» (weiter als drei Wochen weg). */
export function dayText(d, from) {
  const diff = from ? Math.round((Date.parse(d + 'T12:00:00Z') - Date.parse(from + 'T12:00:00Z')) / DAY) : 99;
  if (diff === 1) return 'morgen';
  if (diff >= 0 && diff <= 21) return `${WD[wday(d)]} ${+d.slice(8)}.${+d.slice(5, 7)}.`;
  return `${+d.slice(8)}.\u00a0${MON[+d.slice(5, 7) - 1]}`;   // geschütztes Leerzeichen: «6. Mai» bleibt beim Übersetzen ein Stück
}

/** Perioden in eine einheitliche Form: { von, bis, o: true|false, t, last, tage }. */
export function normPerioden(list) {
  return (Array.isArray(list) ? list : []).filter(p => Array.isArray(p) && isDate(p[0]) && isDate(p[1]) && p[0] <= p[1])
    .map(([von, bis, st, x = {}]) => ({ von, bis, o: st === 'o', t: x.t || null, last: x.last || null, tage: Array.isArray(x.tage) ? x.tage : null, spezial: !!x.spezial }));
}

/**
 * Zustand einer Bahn an einem Tag aus ihren Perioden.
 * -> { k: 'offen' | 'zu' | 'unbekannt', t: Grund, last, bis: letzter geschlossener Tag, ab: nächster offener Tag }
 */
export function bahnTag(bahn, perioden, date) {
  // Sonderperioden (Feiertage, Extrafahrten) gehen vor
  const hit = perioden.find(p => p.spezial && p.von <= date && date <= p.bis) || perioden.find(p => !p.spezial && p.von <= date && date <= p.bis);
  const openOn = d => { const p = perioden.find(q => q.spezial && q.von <= d && d <= q.bis) || perioden.find(q => !q.spezial && q.von <= d && d <= q.bis); return p ? (p.o && (!p.tage || p.tage.includes(wday(d)))) : bahn.ganzjaehrig ? true : null; };
  if (!hit) {
    if (bahn.ganzjaehrig) return { k: 'offen' };
    const last = perioden.reduce((m, p) => (p.bis > m ? p.bis : m), '');
    return { k: 'unbekannt', t: last && date > last ? bahn.spaeter || 'Fahrplan für diesen Tag noch nicht veröffentlicht' : 'Betriebszeiten nicht erfasst' };
  }
  if (hit.o && (!hit.tage || hit.tage.includes(wday(date)))) return { k: 'offen', last: hit.last };
  // geschlossen: bis wann und ab wann wieder (höchstens ein Jahr vorausschauen)
  let ab = null, bis = date;
  for (let i = 1; i <= 366; i++) {
    const n = addDays(date, i), st = openOn(n);
    if (st === true) { ab = n; break; }
    if (st === null) break;   // danach unbekannt: kein Datum behaupten
    bis = n;
  }
  const t = hit.o && hit.tage ? `fährt in dieser Zeit nur ${hit.tage.map(x => WD[x]).join(', ')}` : hit.t || 'geschlossen';
  return { k: 'zu', t, bis, ab };
}

/** Perioden aus der Antwort von jungfrau.ch (operatingData). */
export function jungfrauPerioden(json) {
  const out = [];
  for (const x of json?.operatingData || []) {
    const von = x?.range?.startDate, bis = x?.range?.endDate;
    if (!isDate(von) || !isDate(bis)) continue;
    const sc = Array.isArray(x.availability?.schedules) ? x.availability.schedules : [];
    const openDays = sc.filter(s => s.operatingState === 'OPEN').map(s => WD_EN[s.day]).filter(n => n != null);
    const reason = String(x.periodTitle?.text || '').replace(/^Eingestellt aufgrund (von |der )?/i, '').replace(/\.$/, '').replace(/^Revisionsarbeiten$/, 'Revision').trim();
    const lasts = [...new Set(sc.filter(s => s.operatingState === 'OPEN').map(s => s.lastAscentTime).filter(Boolean))];
    if (!openDays.length || x.availability?.type === 'ALWAYS_CLOSED') out.push({ von, bis, o: false, t: reason || 'geschlossen', last: null, tage: null, spezial: !!x.isSpecialPeriod });
    else out.push({ von, bis, o: true, t: null, last: lasts.length === 1 ? lasts[0] : null, tage: openDays.length < 7 ? openDays : null, spezial: !!x.isSpecialPeriod });
  }
  return out;
}

/** Heutiger Zustand aus der Sammelantwort von jungfrau.ch (pois/batch) für eine Bahn. */
export function jungfrauHeute(entry) {
  if (!entry || typeof entry !== 'object') return null;
  const st = String(entry.state || '').toUpperCase();
  const msg = (entry.messages || []).map(m => m?.periodTitle?.text || m?.text || m?.additionalInfo || '').filter(Boolean).join(' ').slice(0, 160);
  if (st === 'OPEN') return { k: 'offen', label: String(entry.availabilityLabel || '').slice(0, 80) };
  if (st === 'CLOSED' || /geschlossen|eingestellt|ausser betrieb/i.test(entry.operatingLabel || '')) return { k: 'zu', t: msg.replace(/^Eingestellt aufgrund (von |der )?/i, '').replace(/\.$/, '').replace(/^Revisionsarbeiten$/, 'Revision') || null, label: String(entry.availabilityLabel || '').slice(0, 80) };
  return null;   // unbekannter Zustand: lieber nichts behaupten
}

/**
 * Das Bahn-Modul. data: Inhalt von bahnen.json. live: { [bahnId]: { perioden, heute, at } } vom Server.
 * forSite(siteId, dates, today) -> null (keine Bahn nötig) oder { bahnen: [...], weg, days: { date: {k,t,...} } }
 */
export function createBahnen(data) {
  const bahnen = data?.bahnen || {}, sites = data?.sites || {}, checked = data?.meta?.checked || null;
  const live = {};
  let plan = null, planSt = {};   // offizieller Fahrplan (lib/fahrplan.js), füllt Tage ohne eigene Angabe
  const periodenOf = id => (live[id]?.perioden?.length ? live[id].perioden : normPerioden(bahnen[id]?.perioden));

  function bahnAm(id, date, today) {
    const b = bahnen[id];
    if (!b) return null;
    const per = periodenOf(id), st = planSt[id];
    let r = bahnTag(b, per, date);
    if (st && !per.some(p => p.von <= date && date <= p.bis)) r = planTag(plan, st, date) || r;
    else if (st && r.k === 'zu' && !r.ab) { const n = planTag(plan, st, addDays(r.bis, 1)), ab = n?.k === 'offen' ? addDays(r.bis, 1) : n?.ab; if (ab) r = { ...r, ab, bis: addDays(ab, -1) }; }
    const L = live[id];
    // heute zählt der Live-Zustand des Betreibers (z. B. wegen Wind eingestellt), wenn er frisch ist (höchstens 3 h)
    if (date === today && L?.heute && L.at && Date.now() - L.at < 3 * 3600000) {
      if (L.heute.k === 'zu') return { ...r, k: 'zu', t: L.heute.t || (r.k === 'zu' ? r.t : 'heute ausser Betrieb'), live: true, label: L.heute.label, ...(r.k === 'zu' ? {} : { bis: null, ab: null }) };
      if (L.heute.k === 'offen') return { ...r, k: 'offen', live: true, label: L.heute.label };
    }
    return { ...r, live: !!(L?.perioden?.length) };
  }

  function forSite(siteId, dates, today) {
    const s = sites[siteId];
    if (!s?.b?.length) return null;
    const list = s.b.filter(id => bahnen[id]);
    if (!list.length) return null;
    const days = {};
    for (const date of dates) {
      const per = list.map(id => ({ id, ...bahnAm(id, date, today) }));
      const open = per.filter(x => x.k === 'offen'), zu = per.filter(x => x.k === 'zu');
      let r;
      // mehrere Bahnen (Männlichen: Grindelwald oder Wengen): zu nur, wenn keine fährt
      if (open.length) {
        const o = open[0];
        r = { k: 'offen', last: open.map(x => x.last).filter(Boolean).sort().at(-1) || null, live: o.live, label: o.label || null, b: open.map(x => x.id),
          ...(zu.length ? { teil: zu.map(x => ({ b: x.id, t: x.t, ab: x.ab || null })) } : {}) };
      } else if (zu.length === per.length) {
        // wieder möglich, sobald die erste der Bahnen fährt
        const ab = zu.map(x => x.ab).filter(Boolean).sort()[0] || null;
        r = { k: 'zu', t: zu[0].t, ab, live: zu.some(x => x.live), label: zu[0].label || null, b: zu.map(x => x.id) };
      } else {
        const u = per.find(x => x.k === 'unbekannt');
        r = { k: 'unbekannt', t: u?.t || null, b: per.map(x => x.id) };
      }
      r.txt = textOf(r, list, today, s.name);
      days[date] = r;
    }
    return { b: list.map(id => ({ id, name: bahnen[id].name, url: bahnen[id].url, betreiber: bahnen[id].betreiber })), weg: s.weg || null, days };
  }

  /** Kurzer Satz für die App. */
  function textOf(r, list, today, group) {
    const name = list.length > 1 ? group || 'Bahnen' : bahnen[list[0]].name;
    if (r.k === 'zu') return `${list.length > 1 ? (group ? name + ' geschlossen' : 'Keine der Bahnen fährt') : name + ' geschlossen'}${r.t && r.t !== 'geschlossen' ? ` (${r.t})` : ''}${r.ab ? `, wieder ab ${dayText(r.ab, today)}` : ''}`;
    if (r.k === 'offen') {
      const teil = r.teil?.length ? ` ${r.teil.map(x => `${bahnen[x.b].name} geschlossen${x.ab ? ' bis ' + dayText(addDays(x.ab, -1), today) : ''}`).join(', ')}.` : '';
      return `${list.length > 1 ? (r.b.length > 1 ? (group || r.b.map(id => bahnen[id].name).join(' und ')) + ' fahren' : bahnen[r.b[0]].name + ' fährt') : name + ' fährt'} laut Fahrplan${r.last ? `, letzte Bergfahrt ${r.last} Uhr` : ''}.${teil}`;
    }
    return `${name}: ${r.t || 'Betriebszeiten unbekannt'}`;
  }

  return {
    checked,
    forSite,
    bahnAm,
    sitesWithBahn: () => Object.keys(sites),
    livePois: () => Object.entries(bahnen).filter(([, b]) => b.live?.src === 'jungfrau' && b.live.poi).map(([id, b]) => ({ id, poi: b.live.poi })),
    setFahrplan(p) { plan = p; planSt = p ? Object.fromEntries(Object.entries(bahnen).filter(([, b]) => b.halt).map(([id, b]) => [id, p.stationen.find(s => s.nr === b.halt)]).filter(([, s]) => s)) : {}; },
    setLive(id, patch) { live[id] = { ...(live[id] || {}), ...patch }; },
    liveState: () => Object.fromEntries(Object.entries(live).map(([id, l]) => [id, { at: l.at ? new Date(l.at).toISOString() : null, perioden: l.perioden?.length || 0, heute: l.heute?.k || null }]))
  };
}

/** Alle Bahn-Hinweise für die App: { checked, sites: { siteId: forSite(...) } }. */
export function bahnPayload(B, dates, today) {
  const out = {};
  for (const id of B.sitesWithBahn()) { const r = B.forSite(id, dates, today); if (r) out[id] = r; }
  return { ok: true, checked: B.checked, at: new Date().toISOString(), sites: out };
}
