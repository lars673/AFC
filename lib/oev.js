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

/** Anfrage «Haltestellen um eine Koordinate» (OJP LocationInformationRequest mit Rechteck, wie im ojp-sdk). */
export function nearStopsXml({ lat, lon, n = 30, km = 5, now = new Date().toISOString(), requestor = 'AFC' }) {
  // Rechteck um den Ort (wie initWithBBOX im ojp-sdk); eine PlaceRef mit Koordinate liefert nur die Adresse
  const dLat = km / 111, dLon = km / (111 * Math.cos(lat * Math.PI / 180));
  return `<?xml version="1.0" encoding="UTF-8"?>
<OJP xmlns="${NS_OJP}" xmlns:siri="${NS_SIRI}" version="2.0"><OJPRequest><siri:ServiceRequest><siri:ServiceRequestContext><siri:Language>de</siri:Language></siri:ServiceRequestContext><siri:RequestTimestamp>${now}</siri:RequestTimestamp><siri:RequestorRef>${xmlEsc(requestor)}</siri:RequestorRef>
<OJPLocationInformationRequest><siri:RequestTimestamp>${now}</siri:RequestTimestamp><InitialInput><GeoRestriction><Rectangle><UpperLeft><siri:Longitude>${(+lon - dLon).toFixed(6)}</siri:Longitude><siri:Latitude>${(+lat + dLat).toFixed(6)}</siri:Latitude></UpperLeft><LowerRight><siri:Longitude>${(+lon + dLon).toFixed(6)}</siri:Longitude><siri:Latitude>${(+lat - dLat).toFixed(6)}</siri:Latitude></LowerRight></Rectangle></GeoRestriction></InitialInput>
<Restrictions><Type>stop</Type><NumberOfResults>${n}</NumberOfResults><IncludePtModes>true</IncludePtModes></Restrictions></OJPLocationInformationRequest></siri:ServiceRequest></OJPRequest></OJP>`;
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
  let day = '', used = 0, last = null, okN = 0, leerN = 0, selbst = null, lirForm = null;
  const note = (v, status) => { if (v.trips?.length) okN++; else leerN++; last = { at: new Date(now()).toISOString(), ok: !v.error, error: v.error || null, status: status ?? null, trips: v.trips?.length ?? 0 }; return v; };
  const stops = new Map();
  async function post(body) {
    const ctl = new AbortController(), tm = setTimeout(() => ctl.abort(), 9000);
    try { return await fetchImpl(url, { method: 'POST', headers: { 'Content-Type': 'application/xml', Authorization: 'Bearer ' + key, 'User-Agent': 'AFC' }, body, signal: ctl.signal }); }
    finally { clearTimeout(tm); }
  }
  /** Nächste Haltestelle (bis 6 km) mit geschätztem Fussweg in Minuten (4 km/h, Umweg 1,3), gemerkt je Ort. */
  async function stopNear(p) {
    if (p.ref) return null;
    const k = (+p.lat).toFixed(3) + ',' + (+p.lon).toFixed(3);
    if (stops.has(k)) return stops.get(k);
    let best = null;
    try {
      used++;
      const r = await post(nearStopsXml({ lat: p.lat, lon: p.lon }));
      if (!r.ok) lirForm = { status: r.status };
      if (r.ok) {
        const body = await r.text();
        lirForm = { status: r.status, form: xmlForm(body), n: parseStops(body).length };
        const list = parseStops(body).map(s => ({ ...s, km: isNum(s.lat) ? kmAb(p, s) : 9 })).sort((a, b) => a.km - b.km);
        if (list[0] && list[0].km <= 6) best = { ref: list[0].ref, name: list[0].name, lat: list[0].lat, lon: list[0].lon, km: Math.round(list[0].km * 100) / 100, walk: Math.round(list[0].km * 1.3 / 4 * 60) };
      }
    } catch { /* ohne Haltestelle weiter */ }
    stops.set(k, best); if (stops.size > 3000) stops.delete(stops.keys().next().value);
    return best;
  }
  const shift = (iso, min) => new Date(Date.parse(iso) + min * 60000).toISOString().replace(/\.\d+Z$/, 'Z');
  /** Fusswege zur und von der Haltestelle in die Verbindung einrechnen. */
  function addWalk(t, a, b) {
    const legs = [...t.legs];
    let dep = t.dep, arr = t.arr, min = t.min ?? 0;
    if (a?.walk) { legs.unshift({ kind: 'walk', mode: 'zu Fuss', to: a.name, min: a.walk, est: true }); dep = dep && shift(dep, -a.walk); min += a.walk; }
    if (b?.walk) { legs.push({ kind: 'walk', mode: 'zu Fuss', from: b.name, min: b.walk, est: true }); arr = arr && shift(arr, b.walk); min += b.walk; }
    return { ...t, dep, arr, min, legs, viaStops: true };
  }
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
      try { const st = await stopNear({ lat: 46.94883, lon: 7.43913 }); out.naechsteHaltestelleBern = st ? { ref: st.ref, name: st.name, km: st.km } : { leer: lirForm }; stops.clear(); } catch (e) { out.naechsteHaltestelleBern = { error: String(e.message || e).slice(0, 80) }; }
      try { const t = await this.trips({ lat: 46.7009, lon: 7.8196, name: 'Amisbühl' }, { lat: 46.6907, lon: 7.8692, name: 'Interlaken Ost' }, at, false); out.startplatzInterlaken = { trips: t.trips.length, error: t.error || null, viaStops: !!t.trips[0]?.viaStops }; } catch (e) { out.startplatzInterlaken = { error: String(e.message || e).slice(0, 80) }; }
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
      let halt = null;
      try {
        let r = await post(tripRequestXml({ from, to, at, arrive }));
        if (!r.ok) return note({ trips: [], error: 'Reiseplaner antwortet nicht (' + r.status + ')', src: 'ojp' }, r.status);
        let body = await r.text(), v = parseTrips(body);
        // Startplätze, Landeplätze und Gemeinde-Mittelpunkte liegen oft weit weg von jeder Haltestelle:
        // dann auf die nächste Haltestelle legen (Fussweg dazu schätzen) und nochmals fragen
        if (!v.trips.length && used < perDay - 4) {
          const [a, b] = await Promise.all([stopNear(from), stopNear(to)]);
          halt = { von: a ? a.km : null, nach: b ? b.km : null };
          if (a || b) {
            used++;
            r = await post(tripRequestXml({ from: a || from, to: b || to, at: arrive && b ? shift(at, -(b.walk || 0)) : !arrive && a ? shift(at, a.walk || 0) : at, arrive }));
            if (r.ok) {
              body = await r.text();
              const v2 = parseTrips(body);
              if (v2.trips.length) v = { ...v2, trips: v2.trips.map(t => addWalk(t, a, b)) };
            }
          }
        }
        v = note({ ...v, src: 'ojp' }, r.status);
        if (last && halt) last.haltestelleKm = halt;
        if (!v.trips.length && last) last.form = xmlForm(body);
        cache.set(k, { at: now(), v }); if (cache.size > 2000) cache.delete(cache.keys().next().value);
        return v;
      } catch (e) { return note({ trips: [], error: e.name === 'AbortError' ? 'Reiseplaner zu langsam' : 'Reiseplaner nicht erreichbar', src: 'ojp' }); }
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

/** Antwort auf nearStopsXml: Haltestellen mit Nummer, Name und Lage. */
export function parseStops(xml) {
  const x = strip(String(xml || ''));
  return all(x, 'PlaceResult').map(r => {
    const sp = one(r, 'Place', 'StopPlace') || one(r, 'StopPlace'), g = one(r, 'Place', 'GeoPosition') || one(r, 'GeoPosition');
    const ref = txt(one(sp, 'StopPlaceRef')), name = txt(one(sp, 'StopPlaceName', 'Text')) || txt(one(r, 'Place', 'Name', 'Text'));
    const lat = +txt(one(g, 'Latitude')), lon = +txt(one(g, 'Longitude'));
    return ref ? { ref, name, lat: isNum(lat) ? lat : null, lon: isNum(lon) ? lon : null } : null;
  }).filter(Boolean);
}
const kmAb = (a, b) => { const R = Math.PI / 180, x = Math.sin((b.lat - a.lat) * R / 2) ** 2 + Math.cos(a.lat * R) * Math.cos(b.lat * R) * Math.sin((b.lon - a.lon) * R / 2) ** 2; return 12742 * Math.asin(Math.sqrt(x)); };

/** Grobe Fahrzeit mit dem Auto (Luftlinie × 1,35 auf Bergstrassen, 55 km/h im Schnitt), für die Schätzung ohne Reiseplaner. */
export function autoMin(a, b) {
  const R = Math.PI / 180, x = Math.sin((b.lat - a.lat) * R / 2) ** 2 + Math.cos(a.lat * R) * Math.cos(b.lat * R) * Math.sin((b.lon - a.lon) * R / 2) ** 2;
  const km = 12742 * Math.asin(Math.sqrt(x));
  return Math.round(km * 1.35 / 55 * 60 + 5);
}
