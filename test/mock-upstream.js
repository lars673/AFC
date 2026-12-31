// Simulierte Datenquellen (Open-Meteo, MeteoSchweiz) für Tests ohne Internet.
import http from 'node:http';
import { SLF_STATIONS } from '../lib/slf.js';
import zlib from 'node:zlib';

const PL = [950, 925, 900, 850, 800, 700, 600];
const ZH = { 950: 540, 925: 770, 900: 990, 850: 1460, 800: 1950, 700: 3010, 600: 4200 };

// Erfundene Lufträume im OpenAir-Format (nur für Tests, nicht für die Navigation)
export const MOCK_AIR = `* Testdatei
AC CTR
AN TEST CTR Meiringen
AL GND
AH 2300m AMSL
V X=46:44:30 N 008:06:30 E
DC 3
AC D
AY TMA
AN TEST TMA Thun
AL 1700m AMSL
AH FL130
DP 46:40:00 N 007:30:00 E
DP 46:46:00 N 007:30:00 E
DP 46:46:00 N 007:42:00 E
DP 46:40:00 N 007:42:00 E
AC Q
AN TEST Gefahrengebiet Axalp
AL GND
AH 3000m AMSL
V D=-
V X=46:42:00 N 008:02:00 E
DB 46:43:00 N 008:02:00 E, 46:41:00 N 008:02:00 E
DP 46:42:00 N 008:01:00 E
AC E
AN TEST Klasse E Zürich
AL 1950m AMSL
AH FL130
DP 47:20:00 N 008:20:00 E
DP 47:30:00 N 008:20:00 E
DP 47:30:00 N 008:40:00 E
`;

// Erfundene Hindernisse im KML-Stil des BAZL (nur für Tests): Seilbahn, Stromleitung, Antenne, Kabel per Beschreibungstabelle
export const MOCK_OBST_KML = `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2"><Document><Folder>
<Placemark><name>TEST-1</name><ExtendedData><SchemaData schemaUrl="#s"><SimpleData name="registrationnumber">TEST-1</SimpleData><SimpleData name="obstacletype">Seilbahn</SimpleData><SimpleData name="maxheightagl">42</SimpleData><SimpleData name="topelevationamsl">1890.5</SimpleData><SimpleData name="marking">Kugeln</SimpleData></SchemaData></ExtendedData>
<MultiGeometry><Point><coordinates>7.8,46.7,1890</coordinates></Point><LineString><coordinates>7.8,46.7,1890 7.81,46.705,1600 7.82,46.71,1300</coordinates></LineString></MultiGeometry></Placemark>
<Placemark><name>TEST-2</name><ExtendedData><Data name="obstacletype"><value>Hochspannungsleitung</value></Data><Data name="maxheightagl"><value>35 m</value></Data></ExtendedData>
<LineString><coordinates>7.85,46.68 7.86,46.69</coordinates></LineString></Placemark>
<Placemark><name>TEST-3</name><description><![CDATA[<table><tr><td>Obstacle type</td><td>Antenne</td></tr><tr><td>Max height AGL</td><td>80</td></tr></table>]]></description>
<Point><coordinates>7.802,46.701,0</coordinates></Point></Placemark>
<Placemark><name>WEIT-WEG</name><Point><coordinates>2.35,48.85,0</coordinates></Point></Placemark>
</Folder></Document></kml>`;
// Erfundene AIXM-Datei im Aufbau des BAZL: Enddaten, ein inaktives Hindernis (ohne Teile) und ein Baum, der in der KMZ fehlt
const aixmObst = (id, type, { ende, inaktiv, pos } = {}) => `<aixm:VerticalStructure gml:id="g${id}"><aixm:timeSlice><gml:beginPosition>2025-05-01T00:00:00.000Z</gml:beginPosition>
<aixm:name>${id}</aixm:name>
<aixm:type>${type}</aixm:type><aixm:lighted>NO</aixm:lighted>
${inaktiv ? '<aixm:part xsi:nil="true"/>' : `<aixm:part><aixm:VerticalStructurePart gml:id="p${id}"><aixm:verticalExtent uom="M">17.4</aixm:verticalExtent><gml:pos>${pos || '7.8 46.7'}</gml:pos><aixm:elevation uom="M">620.6</aixm:elevation></aixm:VerticalStructurePart></aixm:part>`}
${ende ? `<aixm:purpose>OTHER:SG_ESTENDDATE</aixm:purpose><aixm:translatedNote><aixm:LinguisticNote gml:id="n${id}"><aixm:note lang="en">${ende}T00:00:00Z</aixm:note></aixm:LinguisticNote></aixm:translatedNote>` : ''}
</aixm:timeSlice></aixm:VerticalStructure>`;
export const MOCK_AIXM = `<message><gco:DateTime>2026-12-22T00:17:56</gco:DateTime>
${aixmObst('TEST-1', 'CABLE_CAR')}
${aixmObst('TEST-2', 'TRANSMISSION_LINE', { ende: '2099-06-30' })}
${aixmObst('TEST-3', 'ANTENNA', { ende: '2020-01-31' })}
${aixmObst('TEST-WEG', 'CRANE', { inaktiv: true, ende: '2025-12-16' })}
${aixmObst('TEST-BAUM', 'VEGETATION', { pos: '7.95 46.65' })}
</message>`;

// Erfundene Start- und Landeplätze im Aufbau der SHV-Schnittstelle
const shvPlatz = (SiteId, Type, c, p = {}) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: c }, properties: { SiteId, Type, SiteName: 'Muster ' + SiteId, Paraglider: true, ...p } });
export const MOCK_SHV_PLAETZE = { type: 'FeatureCollection', features: [
  shvPlatz('s1', 'launch', [8.8, 46.2], { Elevation: 1400, LaunchDirections: ['S', 'SW'], Hazards: 'Starker Talwind', OpeningStatus: 'open', ClubLink: 'https://example.org/' }),
  shvPlatz('s2', 'launch', [9.8, 46.8], { OpeningStatus: 'closed', OpeningInfo: 'Wildruhe', ClubLink: 'javascript:alert(1)' }),
  shvPlatz('l1', 'landing', [8.81, 46.19], { Elevation: 220 }),
  shvPlatz('d1', 'launch', [8.9, 46.3], { Paraglider: false }),
  { type: 'Feature', geometry: { type: 'Polygon', coordinates: [[[8.8, 46.2], [8.801, 46.2], [8.801, 46.201], [8.8, 46.2]]] }, properties: { SiteId: 's1', Type: 'launcharea', FeatureIndex: 1 } },
  // Landeplatz l1: Fläche und Volte wie beim SHV (Gegenanflug nach Osten, Queranflug nach Süden, Endanflug nach Westen, Pfeilspitze)
  { type: 'Feature', geometry: { type: 'Polygon', coordinates: [[[8.8095, 46.1895], [8.8105, 46.1895], [8.8105, 46.1905], [8.8095, 46.1905], [8.8095, 46.1895]]] }, properties: { SiteId: 'l1', Type: 'landingarea', Description: 'Landeplatz' } },
  { type: 'Feature', geometry: { type: 'LineString', coordinates: [[8.806, 46.191], [8.812, 46.191], [8.812, 46.19], [8.81, 46.19], [8.8103, 46.1902], [8.81, 46.19], [8.8103, 46.1898]] }, properties: { SiteId: 'l1', Type: 'landingpattern', Description: 'Talwindvolte' } },
  { type: 'Feature', geometry: { type: 'LineString', coordinates: [[8.81, 46.192], [8.81, 46.19], [8.8102, 46.1903], [8.81, 46.19], [8.8098, 46.1903]] }, properties: { SiteId: 'l1', Type: 'landingpattern', FeatureIndex: 2, Description: 'Volte Delta' } },
  { type: 'Feature', geometry: { type: 'Point', coordinates: [8.81, 46.2] }, properties: { SiteId: 's1', Type: 'parking' } }
] };
// Erfundene Lufträume im Aufbau der SHV-Schnittstelle (api/v2/geojson)
const viereck = (la, lo, d = 0.05) => ({ type: 'Polygon', coordinates: [[[lo - d, la - d], [lo + d, la - d], [lo + d, la + d], [lo - d, la + d], [lo - d, la - d]]] });
const hoehe = (Type, Altitude) => ({ Metric: { Alt: { Type, Altitude } } });
const raum = (ID, ASType, la, lo, lower, upper, x = {}) => ({ type: 'Feature', geometry: viereck(la, lo), properties: { ID, Name: 'TEST ' + ID, ASType, HX: false, DABS: false, InactiveByAgreement: false, Informational: false, Lower: lower, Upper: upper, ...x } });
export const MOCK_SHV = { type: 'FeatureCollection', features: [
  raum('ctr', 'CTR', 46.74, 8.11, hoehe('m AGL', 0), hoehe('m QNH', 2300), { ASClass: 'D', HX: true }),
  raum('tma', 'TMA', 46.7, 7.6, hoehe('m QNH', 1700), { Metric: { Alt: { Type: 'm STD', Altitude: 3950 } }, Imperial: { Alt: { Type: 'FL', Altitude: 130 } } }, { ASClass: 'D' }),
  raum('gefahr', 'Q', 46.7, 8.02, hoehe('m AGL', 0), hoehe('m QNH', 3000), { DABS: true }),
  raum('alt', 'R', 46.6, 7.9, hoehe('m AGL', 0), hoehe('m QNH', 3000), { Validity: [{ ValidFrom: null, ValidTo: '2021-03-24' }] }),
  raum('info', 'W', 46.5, 7.9, hoehe('m AGL', 0), hoehe('m QNH', 3000), { Informational: true })
] };
export const MOCK_SHV_WILD = { type: 'FeatureCollection', features: [raum('wild', 'Wildschutzvereinbarung', 46.76, 7.88, hoehe('m AGL', 0), hoehe('m AGL', 300))] };
/** Minimales ZIP mit einer Datei (Deflate), ohne Zusatzpakete. */
export function makeZip(name, content) {
  const data = Buffer.from(content), comp = zlib.deflateRawSync(data), nm = Buffer.from(name);
  let c = 0xffffffff; for (const v of data) { c ^= v; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; } const crc = (c ^ 0xffffffff) >>> 0;
  const lh = Buffer.alloc(30); lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(8, 8); lh.writeUInt32LE(crc, 14); lh.writeUInt32LE(comp.length, 18); lh.writeUInt32LE(data.length, 22); lh.writeUInt16LE(nm.length, 26);
  const cd = Buffer.alloc(46); cd.writeUInt32LE(0x02014b50, 0); cd.writeUInt16LE(20, 4); cd.writeUInt16LE(20, 6); cd.writeUInt16LE(8, 10); cd.writeUInt32LE(crc, 16); cd.writeUInt32LE(comp.length, 20); cd.writeUInt32LE(data.length, 24); cd.writeUInt16LE(nm.length, 28); cd.writeUInt32LE(0, 42);
  const off = lh.length + nm.length + comp.length;
  const end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(1, 8); end.writeUInt16LE(1, 10); end.writeUInt32LE(cd.length + nm.length, 12); end.writeUInt32LE(off, 16);
  return Buffer.concat([lh, nm, comp, cd, nm, end]);
}

/** Unechte RZC-Datei von MeteoSchweiz: etwas «HDF5-Kopf» und der zlib-Block mit 640 × 710 Float64-Werten (mm/h).
    Ausserhalb der Reichweite NaN (linker Rand), eine Regenzelle (5 mm/h) rund 25 km nordwestlich von Interlaken. */
let rzcBuf = null;
export function mockRzc() {
  if (rzcBuf) return rzcBuf;
  const nx = 710, ny = 640, raw = Buffer.alloc(nx * ny * 8);
  for (let r = 0; r < ny; r++) for (let c = 0; c < nx; c++) {
    const v = c < 20 ? NaN : (r >= 290 && r < 296 && c >= 358 && c < 365 ? 5 : 0);
    raw.writeDoubleBE(v, (r * nx + c) * 8);
  }
  return (rzcBuf = Buffer.concat([Buffer.from('\x89HDF\r\n\x1a\n' + 'x'.repeat(300)), zlib.deflateSync(raw, { level: 6 }), Buffer.alloc(64)]));
}
/** Dateiname wie bei MeteoSchweiz: rzc + Jahr (2) + Tag im Jahr (3) + Stunde + Minute. */
export function rzcName(ms) {
  const d = new Date(ms), doy = Math.floor((ms - Date.UTC(d.getUTCFullYear(), 0, 1)) / 86400000) + 1;
  const p = (v, n) => String(v).padStart(n, '0');
  return `rzc${p(d.getUTCFullYear() % 100, 2)}${p(doy, 3)}${p(d.getUTCHours(), 2)}${p(d.getUTCMinutes(), 2)}vl.001.h5`;
}

export function startMock(scenario = 'good', port = 0) {
  const state = { scenario, hits: [], shv: MOCK_SHV, shvAnzahl: null, obstKml: MOCK_OBST_KML, luftAus: false, aixmAus: false };
  const day0 = Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), new Date().getUTCDate());
  const N = 120;
  const times = Array.from({ length: N }, (_, i) => new Date(day0 + i * 3600000).toISOString().slice(0, 16));
  const lh = i => (new Date(day0 + i * 3600000).getUTCHours() + 2) % 24;
  const sun = i => Math.max(0, Math.sin(((lh(i) - 6) / 14) * Math.PI)) * 650;

  function series(v, lat, i) {
    const sc = state.scenario, d = Math.floor(i / 24);
    // Front am heutigen Tag in Zürich (kurz vor Mitternacht UTC ist das schon der nächste UTC-Tag)
    const front = sc === 'front' && (d === 0 || (new Date().getUTCHours() >= 20 && d === 1));
    const hour = lh(i);
    switch (v) {
      case 'wind_speed_10m': return +(front ? 28 + (hour > 12 ? 12 : 0) : 13 + 3 * Math.sin(i / 5)).toFixed(1);
      case 'wind_gusts_10m': return +(front ? 48 : 18 + 3 * Math.sin(i / 5)).toFixed(1);
      case 'wind_direction_10m': return sc === 'foehn' ? 165 : 190 + 10 * Math.sin(i / 9);
      case 'temperature_2m': return +(12 + 8 * Math.max(0, Math.sin(((hour - 6) / 14) * Math.PI)) - (front && hour > 13 ? 6 : 0)).toFixed(1);
      case 'relative_humidity_2m': return 55;
      case 'pressure_msl': return +(front ? 1016 - i * 0.6 : 1015 + Math.sin(i / 30)).toFixed(1);
      case 'cloud_cover': return front ? 90 : 20;
      case 'cloud_cover_low': return front ? 60 : 8;
      case 'precipitation': return front && hour > 12 ? 1.2 : 0;
      case 'precipitation_probability': return front && hour > 12 ? 85 : 5;
      case 'cape': return front ? 700 : 120;
      case 'shortwave_radiation': return Math.round(front ? sun(i) * 0.3 : sun(i));
      default: break;
    }
    const m = v.match(/^(wind_speed|wind_direction|geopotential_height|temperature)_(\d+)hPa$/);
    if (m) {
      const l = Number(m[2]);
      if (m[1] === 'geopotential_height') return ZH[l];
      if (m[1] === 'temperature') return +(sc === 'inversion' && ZH[l] >= 1460 && ZH[l] <= 1950 ? 14 : 18 - 0.0072 * (ZH[l] - 500)).toFixed(1);
      if (m[1] === 'wind_speed') return sc === 'foehn' && l <= 700 ? 55 : (front && hour > 10 && l === 800 ? 40 : 14 + (ZH[l] - 500) / 250);
      return sc === 'foehn' ? 185 : (front && hour > 10 ? 285 : 200 + (ZH[l] - 500) / 100);
    }
    return null;
  }

  const server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    state.hits.push(u.pathname);
    const json = o => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
    // Regenradar MeteoSchweiz (STAC): drei Bilder im 10-Minuten-Abstand, das neuste vor 5 bis 10 Minuten
    if (/^\/api\/stac\/v1\/collections\/ch\.meteoschweiz\.ogd-radar-precip\/items\/\d{8}-ch$/.test(u.pathname)) {
      const last = Math.floor((Date.now() - 300000) / 300000) * 300000, base = `http://127.0.0.1:${server.address().port}/radar/`;
      const assets = {};
      for (let k = 0; k < 3; k++) { const n = rzcName(last - k * 600000); assets[n] = { href: base + n }; }
      assets['cpc2600000000_00060.001.h5'] = { href: base + 'cpc.h5' };
      return json({ id: 'x', assets });
    }
    if (/^\/radar\/rzc\d{9}vl\.001\.h5$/.test(u.pathname)) {
      res.writeHead(200, { 'Content-Type': 'application/x-hdf5' });
      return res.end(mockRzc());
    }
    // Jungfraubahnen (Bahn-Hinweis 12.23): Männlichen heute wegen Revision zu, Firstbahn offen
    if (u.pathname === '/api/live-data/pois/batch') {
      return json({ '10pZYHVeNk8mR2raBz3F72': { state: 'CLOSED', operatingLabel: 'Geschlossen', availabilityLabel: 'öffnet Samstag um 08:00 Uhr', messages: [{ periodTitle: { text: 'Eingestellt aufgrund von Revisionsarbeiten.' }, type: 'PeriodInformation' }] },
        '6KkxnSwVmTX84vz56Vgcbs': { state: 'OPEN', operatingLabel: 'Geöffnet', availabilityLabel: 'schliesst um 16:15 Uhr', messages: [] } });
    }
    const jf = u.pathname.match(/^\/api\/live-data\/pois\/([A-Za-z0-9]+)\/operatingData$/);
    if (jf) {
      const day = ms => new Date(ms).toISOString().slice(0, 10), t = Date.now();
      const open = ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY', 'SUNDAY'].map(d => ({ day: d, operatingState: 'OPEN', firstAscentTime: '08:00', lastAscentTime: '16:00' }));
      return json({ operatingData: [
        { periodTitle: { text: 'Eingestellt aufgrund von Revisionsarbeiten.' }, isSpecialPeriod: false, range: { startDate: day(t - 30 * 864e5), endDate: day(t + 3 * 864e5) }, availability: { type: 'ALWAYS_CLOSED' } },
        { isSpecialPeriod: false, range: { startDate: day(t + 4 * 864e5), endDate: day(t + 60 * 864e5) }, availability: { type: 'SCHEDULED_RAILWAY', schedules: open } }
      ] });
    }
    if (state.luftAus && /^\/api\/v2\/|luftfahrthindernis/.test(u.pathname)) { res.writeHead(500); return res.end('aus'); }
    if (u.pathname === '/api/v2/geojson/airspaces') return json(state.shv);
    if (u.pathname === '/api/v2/geojson/flyingsites') return json(MOCK_SHV_PLAETZE);
    if (u.pathname === '/api/v2/geojson/wildlife') return json(MOCK_SHV_WILD);
    if (u.pathname === '/api/v2/native/airspaces') return json({ ApiVersion: 'v2', LastUpdate: '2026-12-18T10:09:10', Airspaces: Array(state.shvAnzahl ?? state.shv.features.length).fill({}) });
    if (u.pathname.endsWith('/luftfahrthindernis_4326.aixm.zip')) {
      if (state.aixmAus) { res.writeHead(503); return res.end('aus'); }
      res.writeHead(200, { 'Content-Type': 'application/zip' });
      return res.end(makeZip('daten.xml', MOCK_AIXM));
    }
    if (u.pathname === '/ch.bazl.luftfahrthindernis/luftfahrthindernis/luftfahrthindernis_4326.kmz') {
      res.writeHead(200, { 'Content-Type': 'application/vnd.google-earth.kmz' });
      return res.end(makeZip('doc.kml', state.obstKml));
    }
    if (u.pathname === '/v1/forecast' || u.pathname === '/v1/dwd-icon') {
      const lats = u.searchParams.get('latitude').split(',').map(Number);
      const vars = u.searchParams.get('hourly').split(',');
      const model = u.searchParams.get('models');
      if (state.failVars && vars.includes(state.failVars)) { res.writeHead(400); return res.end('{"error":true,"reason":"bad var"}'); }
      // Archiv-Abfrage (start_date/end_date): Zeitreihe über den verlangten Zeitraum
      const sd = u.searchParams.get('start_date'), ed = u.searchParams.get('end_date');
      const tt = sd && ed ? Array.from({ length: (Date.parse(ed) - Date.parse(sd)) / 3600000 + 24 }, (_, i) => new Date(Date.parse(sd) + i * 3600000).toISOString().slice(0, 16)) : times;
      const out = lats.map(lat => {
        const hourly = { time: tt };
        for (const v of vars) hourly[v] = tt.map((_, i) => series(v, lat, i) + (model === 'ecmwf_ifs025' && v.startsWith('wind_speed') ? 3 : 0));
        return { latitude: lat, elevation: 1000, hourly };
      });
      return json(out.length === 1 ? out[0] : out);
    }
    // SLF-Bergstationen (IMIS): alle 30 Minuten, m/s; GUT1 vereist (immer 0), MAN1 fällt aus
    if (u.pathname.endsWith('/public/api/imis/stations')) {
      const st = (code, label, lat, lon, elevation, type = 'WIND') => ({ code, label, lat, lon, elevation, country_code: 'CH', canton_code: 'BE', type });
      return json([...Object.values(SLF_STATIONS).map(s => st(s.code, s.name, s.lat, s.lon, s.alt)), st('VSC1', 'Piz San Jon Dadaint', 46.7533, 10.3391, 3092), st('DAV2', 'Bärentälli', 46.6989, 9.8194, 2558, 'SNOW_FLAT')]);
    }
    if (u.pathname.endsWith('/public/api/imis/measurements')) {
      const t0 = Math.floor((Date.now() - 10 * 60000) / 1800000) * 1800000;
      return json([...Object.keys(SLF_STATIONS).filter(c => c !== 'MAN1'), 'VSC1', 'DAV2'].flatMap(c => { const v = c === 'GUT1' ? 0 : 5; return Array.from({ length: 12 }, (_, i) => ({ station_code: c, measure_date: new Date(t0 - (11 - i) * 1800000).toISOString().slice(0, 19) + 'Z', TA_30MIN_MEAN: -2.5, VW_30MIN_MEAN: v, VW_30MIN_MAX: v * 2, DW_30MIN_MEAN: 225 })); }));
    }
    if (u.pathname.endsWith('VQHA80.csv')) {
      const wind = state.scenario === 'foehn' ? 38 : 12, dir = state.scenario === 'foehn' ? 185 : 200;
      const d = new Date(); d.setUTCMinutes(Math.floor(d.getUTCMinutes() / 10) * 10, 0, 0);
      const ts = d.toISOString().replace(/[-:T]/g, '').slice(0, 12);
      const rows = ['GRH', 'THU', 'INT', 'ABO', 'MER', 'FRU', 'BRZ', 'BER', 'GUE', 'SCM', 'PIX'].map(c => `${c};${ts};${wind};${wind * 1.4};${dir};14.0;60;900;6;300;0`);
      res.writeHead(200, { 'Content-Type': 'text/csv' });
      return res.end(['station_abbr;reference_timestamp;fu3010z0;fu3010z1;dkl010z0;tre200s0;ure200s0;prestas0;tde200s0;gre000z0;rre150z0', ...rows].join('\n'));
    }
    if (/ogd-smn_[a-z]+_h_recent\.csv$/.test(u.pathname)) {
      const rows = [];
      for (let i = 0; i < 24 * 60; i++) {
        const d = new Date(day0 - 50 * 86400000 + i * 3600000);
        const ts = `${String(d.getUTCDate()).padStart(2, '0')}.${String(d.getUTCMonth() + 1).padStart(2, '0')}.${d.getUTCFullYear()} ${String(d.getUTCHours()).padStart(2, '0')}:00`;
        const bad = d.getUTCDate() % 7 === 0;   // jeder 7. Tag: Starkwind und Regen
        const code = u.pathname.match(/smn_([a-z]+)_h/)[1].toUpperCase();
        const qff = code === 'KLO' ? (bad ? 1022 : 1017) : code === 'GVE' ? 1016 : 1015;   // an schlechten Tagen Bisedruck +6 hPa
        rows.push(`${code};${ts};${bad ? 35 : 8};${bad ? 60 : 15};200;${bad ? 1.2 : 0};${qff}`);
      }
      res.writeHead(200, { 'Content-Type': 'text/csv' });
      return res.end(['station_abbr;reference_timestamp;fu3010h0;fu3010h1;dkl010h0;rre150h0;pp0qffh0', ...rows].join('\n'));
    }
    if (u.pathname.includes('foehn')) return json({ features: [{ id: 'ABO', properties: { value: state.scenario === 'foehn' ? 2 : 0 } }] });
    if (u.pathname.endsWith('meta_stations.csv')) {
      res.writeHead(200, { 'Content-Type': 'text/csv' });
      return res.end('station_abbr;station_name;station_coordinates_wgs84_lat;station_coordinates_wgs84_lon;station_height_masl\nSCM;Schmitten Test;46.62;7.75;1500\nPIX;Pilatus Test;47.02;8.3;2105\nZZZ;Weit weg;40;5;100\n');
    }
    res.writeHead(404); res.end('nope');
  });
  return new Promise(r => server.listen(port, '127.0.0.1', () => r({
    url: `http://127.0.0.1:${server.address().port}`, state, close: () => new Promise(c => server.close(c))
  })));
}
