// ÖV-Reiseplaner (OJP 2.0, lib/oev.js): Anfrage bauen, Antwort lesen, Zwischenspeicher und Limit.
import test from 'node:test';
import assert from 'node:assert/strict';
import { tripRequestXml, parseTrips, durMin, createOev, autoMin } from '../lib/oev.js';

const BERN = { lat: 46.9488, lon: 7.4391, name: 'Bern' }, FIRST = { lat: 46.6597, lon: 8.0545, name: 'First' };
const ANTWORT = `<?xml version="1.0" encoding="UTF-8"?>
<OJP xmlns="http://www.vdv.de/ojp" xmlns:siri="http://www.siri.org.uk/siri" version="2.0"><OJPResponse><siri:ServiceDelivery><OJPTripDelivery>
<TripResult><Id>2</Id><Trip><Id>T2</Id><Duration>PT2H05M</Duration><StartTime>2026-12-24T08:34:00Z</StartTime><EndTime>2026-12-24T10:39:00Z</EndTime><Transfers>2</Transfers>
 <Leg><Id>1</Id><TimedLeg><LegBoard><siri:StopPointRef>8507000</siri:StopPointRef><StopPointName><Text>Bern</Text></StopPointName><PlannedQuay><Text>6</Text></PlannedQuay><ServiceDeparture><TimetabledTime>2026-12-24T08:34:00Z</TimetabledTime><EstimatedTime>2026-12-24T08:36:00Z</EstimatedTime></ServiceDeparture></LegBoard>
 <LegAlight><StopPointName><Text>Interlaken Ost</Text></StopPointName><ServiceArrival><TimetabledTime>2026-12-24T09:28:00Z</TimetabledTime></ServiceArrival></LegAlight>
 <Service><Mode><PtMode>rail</PtMode><Name><Text>Zug</Text></Name></Mode><PublishedServiceName><Text>IC 61</Text></PublishedServiceName><DestinationText><Text>Interlaken Ost</Text></DestinationText></Service></TimedLeg></Leg>
 <Leg><Id>2</Id><TransferLeg><TransferMode>walk</TransferMode><LegStart><Name><Text>Interlaken Ost</Text></Name></LegStart><LegEnd><Name><Text>Interlaken Ost</Text></Name></LegEnd><Duration>PT4M</Duration></TransferLeg></Leg>
 <Leg><Id>3</Id><TimedLeg><LegBoard><StopPointName><Text>Interlaken Ost</Text></StopPointName><ServiceDeparture><TimetabledTime>2026-12-24T09:35:00Z</TimetabledTime></ServiceDeparture></LegBoard>
 <LegAlight><StopPointName><Text>Grindelwald Terminal</Text></StopPointName><ServiceArrival><TimetabledTime>2026-12-24T10:09:00Z</TimetabledTime></ServiceArrival></LegAlight>
 <Service><Mode><PtMode>rail</PtMode></Mode><PublishedServiceName><Text>R 61</Text></PublishedServiceName></Service></TimedLeg></Leg>
 <Leg><Id>4</Id><TimedLeg><LegBoard><StopPointName><Text>Grindelwald</Text></StopPointName><ServiceDeparture><TimetabledTime>2026-12-24T10:14:00Z</TimetabledTime></ServiceDeparture></LegBoard>
 <LegAlight><StopPointName><Text>Grindelwald-First</Text></StopPointName><ServiceArrival><TimetabledTime>2026-12-24T10:39:00Z</TimetabledTime></ServiceArrival></LegAlight>
 <Service><Mode><PtMode>telecabin</PtMode></Mode><PublishedServiceName><Text>GB</Text></PublishedServiceName></Service></TimedLeg></Leg>
</Trip></TripResult>
<TripResult><Id>1</Id><Trip><Id>T1</Id><Duration>PT2H07M</Duration><StartTime>2026-12-24T08:04:00Z</StartTime><EndTime>2026-12-24T10:11:00Z</EndTime><Transfers>2</Transfers>
 <Leg><Id>1</Id><TimedLeg><LegBoard><StopPointName><Text>Bern</Text></StopPointName><ServiceDeparture><TimetabledTime>2026-12-24T08:04:00Z</TimetabledTime></ServiceDeparture></LegBoard><LegAlight><StopPointName><Text>Interlaken Ost</Text></StopPointName><ServiceArrival><TimetabledTime>2026-12-24T08:58:00Z</TimetabledTime></ServiceArrival></LegAlight><Service><Mode><PtMode>rail</PtMode></Mode><PublishedServiceName><Text>IC 61</Text></PublishedServiceName></Service></TimedLeg></Leg>
 <Leg><Id>2</Id><ContinuousLeg><LegStart><Name><Text>Grindelwald-First</Text></Name></LegStart><LegEnd><Name><Text>First</Text></Name></LegEnd><Service><PersonalMode>foot</PersonalMode></Service><Duration>PT6M</Duration></ContinuousLeg></Leg>
</Trip></TripResult>
</OJPTripDelivery></siri:ServiceDelivery></OJPResponse></OJP>`;

test('OJP: Anfrage mit Koordinaten, Abfahrt oder Ankunft', () => {
  const d = tripRequestXml({ from: BERN, to: FIRST, at: '2026-12-24T08:00:00Z', now: '2026-12-23T07:00:00Z' });
  assert.match(d, /xmlns="http:\/\/www\.vdv\.de\/ojp"/);
  assert.match(d, /<Origin><PlaceRef><GeoPosition><siri:Longitude>7\.439100<\/siri:Longitude><siri:Latitude>46\.948800<\/siri:Latitude><\/GeoPosition><Name><Text>Bern<\/Text><\/Name><\/PlaceRef><DepArrTime>2026-12-24T08:00:00Z<\/DepArrTime><\/Origin>/);
  const a = tripRequestXml({ from: BERN, to: { ...FIRST, name: 'A & B <x>' }, at: '2026-12-24T10:00:00Z', arrive: true });
  assert.match(a, /<Destination>.*<Text>A &amp; B &lt;x&gt;<\/Text>.*<DepArrTime>2026-12-24T10:00:00Z<\/DepArrTime><\/Destination>/s);
  assert.doesNotMatch(a, /<\/Name><\/PlaceRef><DepArrTime>[^<]*<\/DepArrTime><\/Origin>/);
});

test('OJP: Antwort lesen (Züge, Seilbahn, Fussweg, Verspätung, Gleis), nach Abfahrt sortiert', () => {
  const { trips, error } = parseTrips(ANTWORT);
  assert.equal(error, null);
  assert.equal(trips.length, 2);
  assert.equal(trips[0].dep, '2026-12-24T08:04:00Z', 'früheste zuerst');
  const t = trips[1];
  assert.equal(t.min, 125); assert.equal(t.transfers, 2);
  assert.deepEqual(t.legs.map(l => l.kind), ['pt', 'walk', 'pt', 'pt']);
  assert.deepEqual(t.legs[0], { kind: 'pt', mode: 'Zug', line: 'IC 61', dir: 'Interlaken Ost', from: 'Bern', to: 'Interlaken Ost', dep: '2026-12-24T08:34:00Z', depRt: '2026-12-24T08:36:00Z', arr: '2026-12-24T09:28:00Z', arrRt: null, platform: '6' });
  assert.equal(t.legs[1].min, 4);
  assert.equal(t.legs[3].mode, 'Seilbahn');
  assert.equal(trips[0].legs[1].min, 6);
  assert.match(parseTrips('<OJP><OJPResponse><ServiceDelivery><OJPTripDelivery><ErrorCondition><OtherError/><Description>TRIP_NOTRIPFOUND</Description></ErrorCondition></OJPTripDelivery></ServiceDelivery></OJPResponse></OJP>').error, /NOTRIPFOUND/);
  assert.deepEqual(parseTrips('kaputt').trips, []);
  assert.equal(durMin('PT1H5M'), 65); assert.equal(durMin('P1DT2H'), 1560); assert.equal(durMin('x'), null);
});

test('OJP: ohne Schlüssel nichts, mit Schlüssel Zwischenspeicher, Fehler und Tageslimit', async () => {
  assert.equal((await createOev({}).trips(BERN, FIRST, '2026-12-24T08:00:00Z')).error, 'kein Schlüssel');
  let calls = 0, seen = null;
  const fetchImpl = async (url, o) => { calls++; seen = o; return { ok: true, status: 200, text: async () => ANTWORT }; };
  const o = createOev({ key: 'geheim', fetchImpl, perDay: 2 });
  const r = await o.trips(BERN, FIRST, '2026-12-24T08:00:00Z');
  assert.equal(r.trips.length, 2); assert.equal(r.src, 'ojp');
  assert.equal(seen.headers.Authorization, 'Bearer geheim');
  await o.trips(BERN, FIRST, '2026-12-24T08:00:00Z');
  assert.equal(calls, 1, 'zweite gleiche Frage aus dem Speicher');
  await o.trips(BERN, FIRST, '2026-12-24T09:00:00Z');
  assert.match((await o.trips(BERN, FIRST, '2026-12-24T10:00:00Z')).error, /Tageslimit/);
  const bad = createOev({ key: 'k', fetchImpl: async () => ({ ok: false, status: 401, text: async () => '' }) });
  assert.match((await bad.trips(BERN, FIRST, '2026-12-24T08:00:00Z')).error, /401/);
  const down = createOev({ key: 'k', fetchImpl: async () => { throw new Error('weg'); } });
  assert.match((await down.trips(BERN, FIRST, '2026-12-24T08:00:00Z')).error, /nicht erreichbar/);
  assert.ok(autoMin(BERN, FIRST) > 60 && autoMin(BERN, FIRST) < 120, String(autoMin(BERN, FIRST)));
});

test('OJP: Haltestellen-Nummer statt Koordinate und Selbsttest ohne Pilotendaten', async () => {
  const { tripRequestXml, createOev } = await import('../lib/oev.js');
  const x = tripRequestXml({ from: { ref: '8507000', name: 'Bern' }, to: { lat: 46.75, lon: 7.63 }, at: '2026-12-24T09:00:00Z' });
  assert.match(x, /<StopPlaceRef>8507000<\/StopPlaceRef>/);
  assert.match(x, /<siri:Latitude>46\.750000<\/siri:Latitude>/);
  assert.ok(x.indexOf('<UseRealtimeData>') < x.indexOf('<IncludeTrackSections>'));
  const bodies = [];
  const oev = createOev({ key: 'k', fetchImpl: async (u, o) => { bodies.push(o.body); return { ok: true, status: 200, text: async () => '<OJP><ErrorCondition><TripProblemType>TRIP_NOTRIPFOUND</TripProblemType></ErrorCondition></OJP>' }; } });
  const r = await oev.selfTest();
  assert.ok(bodies.length >= 3);
  assert.equal(r.bernThunNummer.error, 'TRIP_NOTRIPFOUND');
  assert.deepEqual(oev.selbsttest(), r);
});

test('OJP: ohne Verbindung auf die nächste Haltestelle legen und Fussweg einrechnen', async () => {
  const { createOev } = await import('../lib/oev.js');
  const trip = '<OJP><TripResult><Trip><Duration>PT20M</Duration><StartTime>2026-12-24T09:00:00Z</StartTime><EndTime>2026-12-24T09:20:00Z</EndTime><Leg><TimedLeg><LegBoard><StopPointName><Text>Beatenberg</Text></StopPointName><ServiceDeparture><TimetabledTime>2026-12-24T09:00:00Z</TimetabledTime></ServiceDeparture></LegBoard><LegAlight><StopPointName><Text>Interlaken</Text></StopPointName><ServiceArrival><TimetabledTime>2026-12-24T09:20:00Z</TimetabledTime></ServiceArrival></LegAlight><Service><Mode><PtMode>bus</PtMode></Mode><PublishedServiceName><Text>101</Text></PublishedServiceName></Service></TimedLeg></Leg></Trip></TripResult></OJP>';
  const none = '<OJP><ErrorCondition><TripProblemType>TRIP_NOTRIPFOUND</TripProblemType></ErrorCondition></OJP>';
  const stop = '<OJP><PlaceResult><Place><StopPlace><StopPlaceRef>8571234</StopPlaceRef><StopPlaceName><Text>Beatenberg</Text></StopPlaceName></StopPlace><GeoPosition><Longitude>7.8250</Longitude><Latitude>46.7000</Latitude></GeoPosition></Place></PlaceResult></OJP>';
  const far = '<OJP><PlaceResult><Place><StopPlace><StopPlaceRef>99</StopPlaceRef><StopPlaceName><Text>Weit</Text></StopPlaceName></StopPlace><GeoPosition><Longitude>9.0</Longitude><Latitude>47.5</Latitude></GeoPosition></Place></PlaceResult></OJP>';
  const seen = [];
  const oev = createOev({ key: 'k', fetchImpl: async (u, o) => {
    const b = o.body; seen.push(b.includes('LocationInformation') ? 'lir' : b.includes('StopPlaceRef') ? 'trip-halt' : 'trip-geo');
    const txt = b.includes('LocationInformation') ? (b.includes('<siri:Longitude>7.75') ? stop : far) : b.includes('StopPlaceRef') ? trip : none;
    return { ok: true, status: 200, text: async () => txt };
  } });
  const r = await oev.trips({ lat: 46.7009, lon: 7.8196, name: 'Amisbühl' }, { lat: 46.6907, lon: 7.8692, name: 'Interlaken' }, '2026-12-24T09:00:00Z', false);
  assert.equal(r.trips.length, 1);
  assert.ok(r.trips[0].viaStops);
  assert.equal(r.trips[0].legs[0].kind, 'walk');
  assert.ok(r.trips[0].legs[0].min > 0 && r.trips[0].legs[0].min < 20);
  assert.ok(Date.parse(r.trips[0].dep) < Date.parse('2026-12-24T09:00:00Z'));
  assert.deepEqual(seen, ['trip-geo', 'lir', 'lir', 'trip-halt']);
});
