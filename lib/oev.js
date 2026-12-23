// Heimweg und Anreise mit dem öffentlichen Verkehr: Reiseplaner OJP 2.0 von opentransportdata.swiss (offizielle Daten
// des Schweizer ÖV, Nutzung mit kostenlosem Schlüssel erlaubt, auch kommerziell; Quellenangabe auf /quellen).
// Aufbau der Anfrage wie im offiziellen ojp-sdk (Reihenfolge laut Schema, auch Bergbahnen = «restricted lines»).
// Fragt von Koordinate zu Koordinate (der Reiseplaner sucht selbst die Haltestellen samt Bergbahnen und Fussweg).
// Ohne Schlüssel (AFC_OJP_KEY) gibt es keine Verbindungen; die App schätzt dann und verlinkt den SBB-Fahrplan.

const NS_OJP = 'http://www.vdv.de/ojp', NS_SIRI = 'http://www.siri.org.uk/siri';
const xmlEsc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[c]);
const isNum = v => typeof v === 'number' && Number.isFinite(v);

/** Anfrage-XML für eine Verbindung. at: ISO-Zeit; arrive: true = Ankunft bis at (sonst Abfahrt ab at). */
export function tripRequestXml({ from, to, at, arrive = false, results = 4, now = new Date().toISOString(), requestor = 'AFC' }) {
  const place = p => p.ref ? `<PlaceRef><StopPlaceRef>${xmlEsc(p.ref)}</StopPlaceRef><Name><Text>${xmlEsc(p.name || 'Halt')}</Text></Name></PlaceRef>` : `<PlaceRef><GeoPosition><siri:Longitude>${(+p.lon).toFixed(6)}</siri:Longitude><siri:Latitude>${(+p.lat).toFixed(6)}</siri:Latitude></GeoPosition><Name><Text>${xmlEsc(p.name || 'Ort')}</Text></Name></PlaceRef>`;
  const t = `<DepArrTime>${xmlEsc(at)}</DepArrTime>`;
  return `<?xml version="1.0" encoding="UTF-8"?>
<OJP xmlns="${NS_OJP}" xmlns:siri="${NS_SIRI}" version="2.0"><OJPRequest><siri:ServiceRequest><siri:ServiceRequestContext><siri:Language>de</siri:Language></siri:ServiceRequestContext><siri:RequestTimestamp>${now}</siri:RequestTimestamp><siri:RequestorRef>${xmlEsc(requestor)}</siri:RequestorRef>
<OJPTripRequest><siri:RequestTimestamp>${now}</siri:RequestTimestamp>
<Origin>${place(from)}${arrive ? '' : t}</Origin><Destination>${place(to)}${arrive ? t : ''}</Destination>
<Params><NumberOfResults>${Math.min(8, Math.max(1, results | 0))}</NumberOfResults><UseRealtimeData>explanatory</UseRealtimeData><IncludeAllRestrictedLines>true</IncludeAllRestrictedLines><IncludeTrackSections>false</IncludeTrackSections><IncludeLegProjection>false</IncludeLegProjection><IncludeIntermediateStops>false</IncludeIntermediateStops></Params>
</OJPTripRequest></siri:ServiceRequest></OJPRequest></OJP>`;
}

/* Kleiner XML-Leser ohne Bibliothek: Namensraum-Präfixe werden ignoriert. Reicht für die festen OJP-Antworten. */
const strip = x => x.replace(/<(\/?)[\w.-]+:/g, '<$1').replace(/\s+xmlns(:\w+)?="[^"]*"/g, '');
function all(x, tag) {
  const out = [], re = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, 'g');
  let m; while ((m = re.exec(x))) out.push(m[1]);
  return out;
}
const one = (x, ...path) => { let cur = x; for (const t of path) { if (cur == null) return null; cur = all(cur, t)[0] ?? null; } return cur; };
const txt = v => (v == null ? null : v.replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&').trim() || null);
/** ISO-Dauer (PT1H23M) in Minuten. */
export function durMin(s) {
  const m = /^P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?$/.exec(String(s || '').trim());
  if (!m) return null;
  return (+m[1] || 0) * 1440 + (+m[2] || 0) * 60 + (+m[3] || 0) + Math.round((+m[4] || 0) / 60);
}
const MODE = { rail: 'Zug', bus: 'Bus', tram: 'Tram', water: 'Schiff', telecabin: 'Seilbahn', funicular: 'Standseilbahn', metro: 'Metro', coach: 'Bus', cableway: 'Seilbahn' };

/**
 * OJP-Antwort lesen. -> { trips:[{ dep, arr, min, transfers, legs:[{ kind: 'pt'|'walk', mode, line, from, to, dep, arr, min }] }], error }
 * Zeiten als ISO (Fahrplan, bei Verspätung die erwartete Zeit zusätzlich in depRt/arrRt).
 */
export function parseTrips(xml) {
  const x = strip(String(xml || ''));
  const err = txt(one(x, 'ErrorCondition', 'Description')) || txt(one(x, 'ErrorCondition', 'ErrorText')) || txt(one(x, 'OtherError', 'ErrorText')) || txt(one(x, 'ErrorCondition', 'TripProblemType')) || txt(one(x, 'ErrorCondition', 'Text'));
  const trips = [];
  for (const tr of all(x, 'TripResult')) {
    const t = one(tr, 'Trip');
    if (!t) continue;
    const legs = [];
    for (const lg of all(t, 'Leg')) {
      const tl = one(lg, 'TimedLeg');
      if (tl) {
        const b = one(tl, 'LegBoard'), a = one(tl, 'LegAlight'), sv = one(tl, 'Service');
        const pm = txt(one(sv, 'Mode', 'PtMode')), name = txt(one(sv, 'PublishedServiceName', 'Text')) || txt(one(sv, 'Mode', 'Name', 'Text'));
        legs.push({
          kind: 'pt', mode: MODE[pm] || txt(one(sv, 'Mode', 'Name', 'Text')) || 'ÖV', line: name, dir: txt(one(sv, 'DestinationText', 'Text')),
          from: txt(one(b, 'StopPointName', 'Text')), to: txt(one(a, 'StopPointName', 'Text')),
          dep: txt(one(b, 'ServiceDeparture', 'TimetabledTime')), depRt: txt(one(b, 'ServiceDeparture', 'EstimatedTime')),
          arr: txt(one(a, 'ServiceArrival', 'TimetabledTime')), arrRt: txt(one(a, 'ServiceArrival', 'EstimatedTime')),
          platform: txt(one(b, 'PlannedQuay', 'Text')) || txt(one(b, 'EstimatedQuay', 'Text'))
        });
        continue;
      }
      const wl = one(lg, 'TransferLeg') || one(lg, 'ContinuousLeg');
      if (wl) {
        const min = durMin(txt(one(wl, 'Duration')) || txt(one(lg, 'Duration')));
        legs.push({ kind: 'walk', mode: 'zu Fuss', from: txt(one(wl, 'LegStart', 'Name', 'Text')), to: txt(one(wl, 'LegEnd', 'Name', 'Text')), min });
      }
    }
    const pt = legs.filter(l => l.kind === 'pt');
    let dep = txt(one(t, 'StartTime')), arr = txt(one(t, 'EndTime'));
    dep ||= pt[0]?.dep || null; arr ||= pt[pt.length - 1]?.arr || null;
    const min = durMin(txt(one(t, 'Duration'))) ?? (dep && arr ? Math.round((Date.parse(arr) - Date.parse(dep)) / 60000) : null);
    const tt = txt(one(t, 'Transfers')), transfers = tt != null && isNum(+tt) ? +tt : Math.max(0, pt.length - 1);
    trips.push({ dep, arr, min, transfers, legs });
  }
  trips.sort((a, b) => Date.parse(a.dep) - Date.parse(b.dep));
  return { trips, error: trips.length ? null : err };
}

/**
 * Reiseplaner mit kleinem Zwischenspeicher (10 Minuten) und Tageslimit, damit der Schlüssel nicht überzogen wird.
 * fetchImpl: fetch (Tests: eigener). -> { trips(from, to, at, arrive) -> Promise<{ trips, error, src }> }
 */
export function createOev({ key = '', url = 'https://api.opentransportdata.swiss/ojp20', fetchImpl = fetch, perDay = 15000, now = () => Date.now() } = {}) {
  const cache = new Map();
  let day = '', used = 0, last = null, okN = 0, leerN = 0, selbst = null;
  const note = (v, status) => { if (v.trips?.length) okN++; else leerN++; last = { at: new Date(now()).toISOString(), ok: !v.error, error: v.error || null, status: status ?? null, trips: v.trips?.length ?? 0 }; return v; };
  return {
    on: !!key,
    used: () => used,
    /** Selbsttest mit festen Orten (Bahnhöfe), ohne Daten von Piloten: zeigt, ob Haltestellen-Nummern und Koordinaten gehen. */
    async selfTest() {
      if (!key) return null;
      const at = new Date(now() + 86400000).toISOString().slice(0, 10) + 'T09:00:00Z';
      const cases = {
        bernThunNummer: [{ ref: '8507000', name: 'Bern' }, { ref: '8507100', name: 'Thun' }, false],
        bernThunKoordinaten: [{ lat: 46.94883, lon: 7.43913, name: 'Bern' }, { lat: 46.75477, lon: 7.62961, name: 'Thun' }, false],
        bernThunAnkunft: [{ ref: '8507000', name: 'Bern' }, { ref: '8507100', name: 'Thun' }, true]
      };
      const out = { at: new Date(now()).toISOString() };
      for (const [k, [a, b, arr]] of Object.entries(cases)) {
        try {
          const r = await fetchImpl(url, { method: 'POST', headers: { 'Content-Type': 'application/xml', Authorization: 'Bearer ' + key, 'User-Agent': 'AFC' }, body: tripRequestXml({ from: a, to: b, at, arrive: arr }) });
          const body = await r.text(), v = parseTrips(body);
          out[k] = { status: r.status, trips: v.trips.length, error: v.error || null, ...(v.trips.length ? {} : { form: xmlForm(body) }) };
        } catch (e) { out[k] = { error: String(e.message || e).slice(0, 120) }; }
      }
      selbst = out;
      return out;
    },
    selbsttest: () => selbst,
    /** Letzte Antwort (ohne Schlüssel und Orte), für /status.json. */
    last: () => last && { ...last, mitVerbindung: okN, ohne: leerN },
    async trips(from, to, at, arrive = false) {
      if (!key) return { trips: [], error: 'kein Schlüssel', src: null };
      const k = [from.lat, from.lon, to.lat, to.lon].map(v => (+v).toFixed(3)).join(',') + '|' + String(at).slice(0, 16) + '|' + (arrive ? 'a' : 'd');
      const hit = cache.get(k);
      if (hit && now() - hit.at < 600000) return hit.v;
      const d = new Date(now()).toISOString().slice(0, 10);
      if (d !== day) { day = d; used = 0; }
      if (used >= perDay) return { trips: [], error: 'Tageslimit des Reiseplaners erreicht', src: 'ojp' };
      used++;
      const ctl = new AbortController(), tm = setTimeout(() => ctl.abort(), 9000);
      try {
        const r = await fetchImpl(url, { method: 'POST', headers: { 'Content-Type': 'application/xml', Authorization: 'Bearer ' + key, 'User-Agent': 'AFC' }, body: tripRequestXml({ from, to, at, arrive }), signal: ctl.signal });
        if (!r.ok) return note({ trips: [], error: 'Reiseplaner antwortet nicht (' + r.status + ')', src: 'ojp' }, r.status);
        const body = await r.text(), v = note({ ...parseTrips(body), src: 'ojp' }, r.status);
        if (!v.trips.length && last) last.form = xmlForm(body);
        cache.set(k, { at: now(), v }); if (cache.size > 2000) cache.delete(cache.keys().next().value);
        return v;
      } catch (e) { return note({ trips: [], error: e.name === 'AbortError' ? 'Reiseplaner zu langsam' : 'Reiseplaner nicht erreichbar', src: 'ojp' }); }
      finally { clearTimeout(tm); }
    }
  };
}

/** Aufbau einer Antwort ohne Inhalte (nur Elementnamen und Fehlertexte), um leere Antworten zu verstehen. Keine Orte, keine Zeiten. */
export function xmlForm(xml) {
  const x = strip(String(xml || '')), names = new Map();
  for (const m of x.matchAll(/<([A-Za-z][\w.-]*)[\s>\/]/g)) names.set(m[1], (names.get(m[1]) || 0) + 1);
  const codes = [...x.matchAll(/<(?:ErrorText|Description|Status|TripProblemType|Text)>([^<]{0,120})</g)].map(m => m[1]).slice(0, 5);
  return { len: x.length, tags: [...names].slice(0, 60).map(([k, n]) => k + (n > 1 ? '×' + n : '')), codes };
}

/** Grobe Fahrzeit mit dem Auto (Luftlinie × 1,35 auf Bergstrassen, 55 km/h im Schnitt), für die Schätzung ohne Reiseplaner. */
export function autoMin(a, b) {
  const R = Math.PI / 180, x = Math.sin((b.lat - a.lat) * R / 2) ** 2 + Math.cos(a.lat * R) * Math.cos(b.lat * R) * Math.sin((b.lon - a.lon) * R / 2) ** 2;
  const km = 12742 * Math.asin(Math.sqrt(x));
  return Math.round(km * 1.35 / 55 * 60 + 5);
}
