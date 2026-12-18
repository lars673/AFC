// Wetter zu vergangenen Flügen (für den persönlichen Score, lib/personal.js): Wind, Böen und Richtung am Startplatz
// zur Startstunde. Quellen in dieser Reihenfolge:
//   1. was AFC damals für den Startplatz gerechnet hat (Tabelle site_pred, rund 60 Tage zurück),
//   2. das Prognose-Archiv von Open-Meteo (dieselben Modelle wie live: MeteoSchweiz ICON, sonst ICON, sonst best_match).
// Gelernt wird in Prognose-Werten, weil der Score auch mit Prognose-Werten rechnet.
import { zurichParts } from './util.js';

const isNum = v => typeof v === 'number' && Number.isFinite(v);
export const WX_MODELS = ['meteoswiss_icon_seamless', 'icon_seamless', 'best_match'];
export const WX_FROM = '2022-01-01';   // ältere Flüge: Archiv zu dünn

/** Startstunde (Ortszeit) eines Fluges: aus «HH:MM», sonst 13 Uhr (typische Flugzeit, als ungefähr markiert). */
export function flightHour(f) {
  const m = /^(\d{2}):(\d{2})$/.exec(f?.start || '');
  return m ? { h: Math.min(23, Number(m[1]) + (Number(m[2]) >= 45 ? 1 : 0)), approx: false } : { h: 13, approx: true };
}
/** Schlüssel: ändert sich Datum, Startplatz oder Startzeit, wird das Wetter neu geholt. */
export const wxKey = f => `${f.date}|${f.siteId}|${f.start || ''}`;

/** UTC-Zeitpunkt (ms) einer Ortszeit-Stunde in Zürich. */
export function zurichHourMs(date, h) {
  const base = Date.parse(date + 'T00:00:00Z');
  for (let ms = base + (h - 3) * 3600000; ms <= base + (h + 1) * 3600000; ms += 3600000) {
    const z = zurichParts(ms);
    if (z.date === date && z.hour === h) return ms;
  }
  return null;
}

/** Flüge, die noch kein Wetter haben: mit Startplatz, ab 2022, vor heute, ohne afcFc. */
export function needsWx(f, sites, have, today) {
  return !!(f?.siteId && sites[f.siteId] && f.date >= WX_FROM && f.date < today && !(f.afcFc && isNum(f.afcFc.speed)) && have.get(f.id) !== wxKey(f));
}

/** Aus site_pred (Map site|isoTarget -> Zeile): Wetter zur Startstunde, oder null. */
export function wxFromSitePred(f, get) {
  const { h, approx } = flightHour(f);
  const ms = zurichHourMs(f.date, h);
  if (ms === null) return null;
  const r = get(f.siteId, new Date(ms).toISOString());
  return r && isNum(r.wind) ? { speed: Math.round(r.wind), gust: isNum(r.gust) ? Math.round(r.gust) : null, dir: isNum(r.dir) ? Math.round(r.dir) : null, h, approx, src: 'afc-archiv' } : null;
}

/**
 * Archiv-Abrufe planen: je Startplatz die Tage zu Blöcken von höchstens 14 Tagen bündeln (ein Abruf je Block).
 * jobs: [{ f, site: { id, lat, lon } }] -> [{ site, start, end, jobs }]
 */
export function planWxCalls(jobs) {
  const bySite = new Map();
  for (const j of jobs) { if (!bySite.has(j.site.id)) bySite.set(j.site.id, []); bySite.get(j.site.id).push(j); }
  const calls = [];
  for (const list of bySite.values()) {
    list.sort((a, b) => a.f.date.localeCompare(b.f.date));
    let cur = null;
    for (const j of list) {
      if (cur && (Date.parse(j.f.date) - Date.parse(cur.start)) / 86400000 < 14) { cur.end = j.f.date; cur.jobs.push(j); }
      else { cur = { site: j.site, start: j.f.date, end: j.f.date, jobs: [j] }; calls.push(cur); }
    }
  }
  return calls;
}

/** Antwort des Archivs (timezone=Europe/Zurich) -> Wetter je Flug des Blocks. */
export function wxFromArchive(call, data, model) {
  const h = data?.hourly;
  const out = new Map();
  if (!h?.time?.length) return out;
  const idx = new Map(h.time.map((t, i) => [t, i]));
  const pick = k => h[k] || h[`${k}_${model}`];
  const sp = pick('wind_speed_10m'), gu = pick('wind_gusts_10m'), di = pick('wind_direction_10m');
  for (const j of call.jobs) {
    const { h: hr, approx } = flightHour(j.f);
    const i = idx.get(`${j.f.date}T${String(hr).padStart(2, '0')}:00`);
    if (i === undefined || !isNum(sp?.[i])) continue;
    out.set(j.f.id, { speed: Math.round(sp[i]), gust: isNum(gu?.[i]) && !(gu[i] === 0 && sp[i] > 0) ? Math.round(Math.max(gu[i], sp[i])) : null, dir: isNum(di?.[i]) ? Math.round(di[i]) : null, h: hr, approx, src: 'archiv', model });
  }
  return out;
}

/** URL eines Archiv-Abrufs. */
export const wxUrl = (hist, call, model) => `${hist}/v1/forecast?latitude=${call.site.lat.toFixed(4)}&longitude=${call.site.lon.toFixed(4)}`
  + `&hourly=wind_speed_10m,wind_gusts_10m,wind_direction_10m&models=${model}&start_date=${call.start}&end_date=${call.end}&timezone=Europe%2FZurich&wind_speed_unit=kmh`;

/**
 * Abrufe ausführen. getJson(url) -> Objekt (wirft bei Fehler). Höchstens maxCalls Abrufe; pro Block das erste Modell,
 * das Werte liefert. -> { wx: Map(flightId -> wx), calls, errors }
 */
export async function fetchFlightWx(calls, { hist, getJson, maxCalls = 30, pause = 1200 } = {}) {
  const wx = new Map();
  let n = 0;
  const errors = [];
  for (const call of calls) {
    if (n >= maxCalls) break;
    for (const model of WX_MODELS) {
      if (n >= maxCalls) break;
      n++;
      try {
        const got = wxFromArchive(call, await getJson(wxUrl(hist, call, model)), model);
        for (const [id, v] of got) wx.set(id, v);
        if (got.size) break;
      } catch (e) {
        errors.push(e.message);
        if (/429|Kontingent/.test(e.message)) return { wx, calls: n, errors };
      }
      if (pause) await new Promise(r => setTimeout(r, pause));
    }
  }
  return { wx, calls: n, errors };
}
