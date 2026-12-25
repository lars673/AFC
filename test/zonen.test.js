// Wetterzonen und Score je Startplatz ausserhalb des Berner Oberlands (13.4)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { ZONEN, FREIGEGEBEN, VORSICHTIG, zoneVon, zoneById, foehnFuerZone, regionalFuerZone, zonenPlaetze } from '../lib/wetterzonen.js';
import { createZonen, zoneDruckLernen, talStationen, rasterId } from '../lib/zonenscore.js';
import { assessHour, levelOf } from '../lib/scoring.js';
import { readFileSync } from 'node:fs';
import { REGIONEN, eingetreten, merkmale, chance, lernen, auc, erkannt } from '../lib/wetterkette.js';
import { TALWIND, talwindStation, talwindBei, gleitend, passwindStation, passwindBei } from '../lib/talwind.js';
import { profilReihe } from '../lib/mswind.js';

const H = 3600000;

test('Jeder Ort liegt in der Zone, deren Wetterregeln dort gelten', () => {
  const orte = { be: [46.69, 7.86], oberwallis: [46.30, 7.88], wallis: [46.23, 7.36], chablais: [46.25, 7.00], zentral: [46.88, 8.64], gr: [46.70, 8.85],
    rheintal: [47.14, 9.52], engadin: [46.53, 9.88], tessinnord: [46.46, 8.93], tessin: [46.00, 8.95], ost: [47.33, 9.41], jura: [47.05, 6.85] };
  for (const [z, [lat, lon]] of Object.entries(orte)) assert.equal(zoneVon(lat, lon), z, `${lat}, ${lon}`);
  assert.equal(zoneVon(48.8, 2.3), null);
});

test('Jede Zone ist entweder ganz frei oder auf 79 Punkte begrenzt, keine ist beides', () => {
  assert.deepEqual([...FREIGEGEBEN, ...VORSICHTIG].sort(), ZONEN.map(z => z.id).sort());
  for (const z of ZONEN) for (const g of [z.sued, z.nord]) if (g) assert.ok(g[0] < g[1], z.id);
});

test('Föhn: Südföhn warnt im Wallis, Nordföhn im Tessin, nie umgekehrt', () => {
  const w = zoneById('oberwallis'), t = zoneById('tessinnord'), j = zoneById('jura');
  assert.deepEqual(foehnFuerZone(w, 2.5, null, null), { level: 'warn', art: 'Südföhn', dp: 2.5 });
  assert.equal(foehnFuerZone(w, 6.5, null, null).level, 'danger');
  assert.equal(foehnFuerZone(w, -7, null, null).level, 'ok');
  assert.deepEqual(foehnFuerZone(t, -4, null, null), { level: 'warn', art: 'Nordföhn', dp: 4 });
  assert.equal(foehnFuerZone(t, 7, null, null).level, 'ok');
  assert.equal(foehnFuerZone(j, 9, null, null).level, 'ok');
  // starker Nordwind in der Höhe zählt im Tessin auch ohne Druckunterschied
  assert.notEqual(foehnFuerZone(t, 0, { speed: 60, dir: 0 }, { speed: 75, dir: 0 }).level, 'ok');
  // gelernte Verschiebung senkt die Warngrenze
  assert.equal(foehnFuerZone(zoneById('wallis'), 3.5, null, null).level, 'ok');
  assert.equal(foehnFuerZone(zoneById('wallis'), 3.5, null, null, -1).level, 'warn');
});

test('Gemessener Föhn an den Stationen der Zone ist eine Gefahr, an fremden Stationen nicht', () => {
  const now = Date.parse('2026-05-10T12:00:00Z'), idx = { VIS: { value: 2 } }, obs = { VIS: { wind: 25, gust: 48, dir: 180 } };
  assert.equal(regionalFuerZone(zoneById('oberwallis'), obs, idx, {}, now).foehn, 'danger');
  assert.equal(regionalFuerZone(zoneById('tessin'), obs, idx, {}, now).foehn, 'ok');
  assert.equal(regionalFuerZone(zoneById('oberwallis'), {}, {}, {}, now).foehn, 'ok');
});

const item = (id, y, lat, lon, alt, o = {}) => ({ id, y, n: id, lat, lon, alt, asp: [[135, 225]], zu: false, ...o });
test('Startplätze bekommen das Gebiet ihres Landeplatzes, gesperrte und Berner Oberländer Plätze bleiben weg', () => {
  const p = zonenPlaetze([
    item('start-a', 'start', 46.30, 7.90, 2000), item('start-zu', 'start', 46.31, 7.90, 2000, { zu: true }), item('start-be', 'start', 46.69, 7.86, 1500),
    item('start-weg', 'start', 46.30, 7.91, 2000), item('land-a', 'landung', 46.29, 7.88, 650), item('land-leer', 'landung', 46.55, 8.35, 1300)
  ], {}, new Set(['start-weg']));
  assert.deepEqual(Object.keys(p), ['oberwallis']);
  assert.deepEqual(p.oberwallis.map(x => [x.id, x.type]), [['start-a', 'start'], ['land-a', 'landing']]);
  assert.equal(p.oberwallis[0].area, p.oberwallis[1].area);
});

test('Lernen senkt die Föhngrenze der Zone nach verpassten Tagen und hebt sie nie an', () => {
  const now = Date.parse('2026-05-30T12:00:00Z'), z = zoneById('tessinnord');
  const tage = (foehnObs, fdp) => Array.from({ length: 30 }, (_, d) => Array.from({ length: 8 }, (_, h) => ({ ms: now - (d + 1) * 24 * H + h * H, target: new Date(now - (d + 1) * 24 * H + h * H).toISOString(), fdp, bdp: 0, odp: fdp, obdp: 0, foehnObs, biseObs: 0 }))).flat();
  assert.ok(zoneDruckLernen(z, tage(80, -1.4), now).foehn.warn < 2, 'verpasster Nordföhn bei 1.4 hPa');
  assert.ok(zoneDruckLernen(z, tage(0, -3.5), now).foehn.warn <= 2, 'ohne Föhn bleibt die Grenze höchstens beim Ausgangswert');
});

test('Höhenprofil: Lücken bis drei Stunden werden ergänzt, grössere bleiben leer', () => {
  const p = (u, v) => ({ u: Array(9).fill(u), v: Array(9).fill(v), t: Array(9).fill(0), rh: Array(9).fill(50), q: Array(9).fill(50) });
  const r = profilReihe({ byT: [[0, { p: { r1: p(-5, 0) } }], [3 * H, { p: { r1: p(-10, 0) } }], [9 * H, { p: { r1: p(-10, 0) } }]] }, 'r1', [0, H, 3 * H, 6 * H, 12 * H]);
  const w = r.wind_speed_700hPa;
  assert.ok(w[0] > 0 && w[1] > w[0] && w[2] > w[1], w.join());
  assert.equal(w[3], null); assert.equal(w[4], null);
  assert.equal(Math.round(r.wind_direction_700hPa[0]), 90);
  assert.equal(profilReihe({ byT: [] }, 'r1', [0]), null);
});

const dep = (frei = []) => {
  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE observations (code TEXT, time TEXT, wind REAL, gust REAL, dir REAL, precip REAL, PRIMARY KEY(code,time))');
  return { db, stationen: () => ({ VIS: { lat: 46.303, lon: 7.843, alt: 639, name: 'Visp' } }), obs: () => ({}), foehnIndex: () => ({}), qff: () => ({}), lernen: () => 'simple', frei: new Set(frei) };
};
const plaetze = [item('start-a', 'start', 46.30, 7.90, 2000), item('land-a', 'landung', 46.29, 7.88, 650)];
const wetterFuer = (Z, now) => {
  const h0 = Math.floor(now / H) * H - 24 * H, t = Array.from({ length: 96 }, (_, i) => h0 + i * H), f = v => t.map(() => v), byId = {};
  for (const p of Z.punkte().concat({ id: 'start-a' })) byId[p.id] = { t, temperature_2m: f(12), relative_humidity_2m: f(50), dew_point_2m: f(3), precipitation: f(0), precipitation_probability: f(0), cloud_cover: f(20), cloud_cover_low: f(0), cape: f(0), wind_speed_10m: f(8), wind_gusts_10m: f(14), wind_direction_10m: f(180), pressure_msl: f(1018), shortwave_radiation: f(400), is_day: f(1), weather_code: f(1), freezing_level_height: f(3000), boundary_layer_height: f(1200) };
  const prof = () => ({ u: Array(9).fill(0), v: Array(9).fill(2), t: Array(9).fill(2), rh: Array(9).fill(50), q: Array(9).fill(50) });
  Z.setWetter({ ch1: now - 3 * H, ch2: now - 3 * H, byId });
  Z.setHoehe({ ref: now - 3 * H, byT: t.map(ms => [ms, { p: Object.fromEntries(Z.profile().map(i => [i, prof()])) }]) });
};

test('Ohne Freigabe kommt kein Score nach aussen, gerechnet und festgehalten wird trotzdem', () => {
  const now = Date.parse('2026-05-10T06:00:00Z');   // 8 Uhr in der Schweiz: die Prognose vom Morgen zählt
  const Z = createZonen(dep()); Z.einrichten(plaetze, {}, new Set());
  assert.ok(Z.hoeheFehlt());
  wetterFuer(Z, now);
  assert.equal(Z.hoeheFehlt(), false);
  assert.deepEqual(Z.scores('normal', now), { zonen: [], dates: [], s: {} });
  assert.equal(Z.bewertung('start-a', 'normal', now), null);
  assert.ok(Z.modell('oberwallis', now), 'im Hintergrund gerechnet');
  assert.ok(Z.tagFesthalten(now) > 0);
  assert.equal(Z.tagFesthalten(now), 0, 'nur einmal je Tag');
});

test('Mit Freigabe: Score je Startplatz mit Begründung, bei alter Prognose keiner', () => {
  const now = Date.parse('2026-05-10T06:00:00Z'), Z = createZonen(dep(['oberwallis'])); Z.einrichten(plaetze, {}, new Set());
  wetterFuer(Z, now);
  const s = Z.scores('normal', now), b = Z.bewertung('start-a', 'normal', now);
  assert.deepEqual(s.zonen, ['oberwallis']);
  assert.ok(s.s['start-a'][0].s >= 0 && s.s['start-a'][0].s <= 100);
  assert.equal(b.zone.name, 'Oberwallis');
  assert.ok(b.tage[0].stunden.length && b.tage[0].stunden.every(h => h.why.length && Array.isArray(h.hard)));
  Z.neu();
  assert.deepEqual(Z.scores('normal', now + 12 * H).zonen, [], 'Prognose älter als 12 Stunden');
});

test('Täglicher Vergleich: hoher Score an einem gemessenen Sturmtag gilt als gefährlich', () => {
  const D = dep(), Z = createZonen(D); Z.einrichten(plaetze, {}, new Set());
  const area = Z.modell && D.db && zonenPlaetze(plaetze, {}).oberwallis[0].area, now = Date.parse('2026-05-10T18:00:00Z');
  D.db.prepare("INSERT INTO zone_pred VALUES('area',?,'oberwallis','2026-05-10','morgen','2026-05-10T06:00:00Z',85,'start-a',12)").run(area);
  const ins = D.db.prepare('INSERT INTO observations VALUES(?,?,?,?,?,?)');
  for (let t = Date.parse('2026-05-10T06:00:00Z'); t <= Date.parse('2026-05-10T17:00:00Z'); t += 600000) ins.run('VIS', new Date(t).toISOString(), 38, 62, 200, 0);
  assert.equal(Z.pruefen(now), 1);
  const st = Z.status(now).find(z => z.id === 'oberwallis');
  assert.equal(st.gefaehrlich, 1); assert.equal(st.frei, false);
});

test('Talstation: ähnliche Höhe wie der Landeplatz, nicht der Berggipfel daneben', () => {
  const a = { lat: 46.30, lon: 7.88, landings: [{ alt: 650 }], sites: [] };
  assert.deepEqual(talStationen(a, { TAL: { lat: 46.30, lon: 7.85, alt: 640 }, BERG: { lat: 46.30, lon: 7.88, alt: 2200 }, WEIT: { lat: 46.30, lon: 8.9, alt: 650 } }).map(x => x.code), ['TAL']);
  assert.match(rasterId(46.3, 7.88), /^r\d+$/);
});

test('Talwind: Glarus ist an Frühlingsnachmittagen windig, Interlaken nicht, und im Januar bleibt es still', () => {
  const g = talwindStation(47.03, 9.06, 520), i = talwindStation(46.68, 7.86, 570);
  assert.equal(g.code, 'GLA'); assert.equal(i.code, 'INT');
  const nm = talwindBei(g, 5, 14), fr = talwindBei(g, 5, 9);
  assert.ok(nm.stark && nm.p >= 40); assert.ok(fr && !fr.stark && fr.ab > 9, 'am Morgen: früh landen');
  assert.equal(talwindBei(g, 1, 14), null);
  assert.equal(talwindBei(i, 5, 14), null);
  assert.equal(talwindBei(g, 9, 14), null, 'Mitte September ist die windige Zeit vorbei');
  assert.ok(talwindBei(g, 9, 14, 3)?.tag > g.tag[8], 'Anfang September noch nicht');
  assert.equal(talwindBei(g, 8, 14, 28).tag, g.tag[7], 'gleitend heisst nie weniger als der Monat selbst');
  assert.equal(talwindStation(46.68, 7.86, 2300), null, 'Talstation gilt nicht für den Berg');
  for (const s of Object.values(TALWIND)) assert.equal(s.tag.length, 12);
});

test('Talwindregel macht den Score nur vorsichtiger und sagt warum', () => {
  const site = { id: 'x', name: 'X', alt: 1500, aspects: [[180, 225]], lat: 47, lon: 9 }, w = { ms: Date.parse('2026-05-10T12:00:00Z'), speed: 10, gust: 16, dir: 200, cloudBase: 2800, cloudCover: 20, pop: 0, precip: 0, cape: 0, sun: 600, valley: { speed: 8, gust: 15 }, foehn: 'ok', later: {} };
  const ohne = assessHour(site, w, levelOf('normal')), mit = t => assessHour(site, { ...w, talwind: { name: 'Glarus', tag: 28, p: t ? 55 : 10, ab: 13, stark: t } }, levelOf('normal'));
  assert.ok(mit(false).score <= Math.min(79, ohne.score)); assert.ok(mit(true).score <= Math.min(74, ohne.score));
  assert.ok(mit(true).reasons.some(r => /Talwind.*Glarus/.test(r)));
});

test('Talwindstation: an der Talmündung die windigere, ohne Landeplatz das Tal unter dem Start', () => {
  assert.equal(talwindStation(47.12, 9.09, 424).code, 'GLA');            // zwischen Quinten und Glarus
  assert.equal(talwindStation(46.99, 9.44, null, 1470).code, 'RAG');     // nur Starts am Pizol, kein Landeplatz im Verzeichnis
  assert.equal(talwindStation(46.99, 9.44, null, null), null);
});

test('Föhn, der erst später kommt, steht schon vorher in den Gründen', () => {
  const site = { id: 'x', name: 'X', alt: 1500, aspects: [[180, 225]], lat: 47, lon: 9 }, w = { ms: Date.parse('2026-05-10T09:00:00Z'), speed: 10, gust: 16, dir: 200, cloudBase: 2800, cloudCover: 20, pop: 0, precip: 0, cape: 0, sun: 600, foehn: 'ok', later: {} };
  const a = assessHour(site, { ...w, foehnLater: { hour: 14, art: 'Südföhn' } }, levelOf('normal'));
  assert.ok(a.score <= 79); assert.ok(a.reasons.includes('Südföhn ab ca. 14 Uhr möglich: vorher landen'));
});

test('Föhnsignal vom Vormittag: der Nachmittag bleibt höchstens «Prüfen»', () => {
  const site = { id: 'x', name: 'X', alt: 1500, aspects: [[180, 225]], lat: 46.45, lon: 8.95 }, w = { ms: Date.parse('2026-10-16T12:00:00Z'), speed: 8, gust: 12, dir: 200, cloudBase: 3200, cloudCover: 20, pop: 0, precip: 0, cape: 0, sun: 600, foehn: 'ok', later: {} };
  const ohne = assessHour(site, w, levelOf('normal')), mit = assessHour(site, { ...w, foehnVorher: { hour: 11, art: 'Nordföhn' } }, levelOf('normal'));
  assert.ok(ohne.score >= 80); assert.ok(mit.score <= 79);
  assert.ok(mit.reasons.some(r => r.startsWith('Nordföhnsignal bis 11 Uhr')));
});

test('Tabellenwerte gleiten über den Jahreswechsel und die Monatsmitte', () => {
  const w = [10, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 30];
  assert.equal(gleitend(w, 12, 31), 30); assert.equal(gleitend(w, 1, 1), 19); assert.equal(gleitend(w, 1, 15), 10); assert.equal(gleitend(w, 2, 1), 5);
});

test('Passwind: nur Station auf Starthöhe, nur in windigen Monaten, nur vorsichtiger', () => {
  const s = passwindStation(46.81, 10.28, 2150);
  assert.equal(s.code, 'NAS');
  assert.equal(passwindStation(46.81, 10.28, 1300), null, 'gilt nicht im Tal');
  assert.equal(passwindStation(46.68, 7.86, 2100), null, 'im Berner Oberland keine');
  assert.equal(passwindBei(s, 1), null);
  const p = passwindBei(s, 7);
  assert.ok(p.tag >= 25 && p.ab >= 12);
  const site = { id: 'x', name: 'X', alt: 2150, aspects: [[135, 225]], lat: 46.81, lon: 10.28 }, w = { ms: Date.parse('2026-07-10T09:00:00Z'), speed: 10, gust: 16, dir: 180, cloudBase: 3200, cloudCover: 20, pop: 0, precip: 0, cape: 0, sun: 700, foehn: 'ok', later: {} };
  const ohne = assessHour(site, w, levelOf('normal')), mit = assessHour(site, { ...w, passwind: p }, levelOf('normal'));
  assert.ok(mit.score <= Math.min(79, ohne.score));
  assert.ok(mit.reasons.some(r => r.includes('Naluns')));
});

test('Wetterkette: Modelle passen zu den Merkmalen, Nachbarn liegen ausserhalb der Region', () => {
  const K = JSON.parse(readFileSync(new URL('../lib/wetterkette.json', import.meta.url), 'utf8')), leer = () => null;
  for (const [art, x] of Object.entries(K)) for (const [id, k] of Object.entries(x)) {
    const r = REGIONEN.find(y => y.id === id), f = merkmale(art, r, k.nachbarn, leer, 10);
    assert.equal(f.length, k.mu.length, `${art} ${id}`); assert.equal(k.w.length, f.length + 1);
    assert.ok(k.nachbarn.every(c => !r.orte.includes(c)));
    const c = chance(k, f); assert.ok(c > 0 && c < 0.5, 'ohne Messungen gilt die mittlere Chance');
  }
  // Regen in den Stationen im Westen hebt die Chance im Berner Oberland
  const be = REGIONEN[0], k = K.regen.be, m = nass => (c, a) => (a === 'rain' ? (nass && k.nachbarn.includes(c) ? 2 : 0) : null);
  assert.ok(chance(k, merkmale('regen', be, k.nachbarn, m(true), 10)) > 2 * chance(k, merkmale('regen', be, k.nachbarn, m(false), 10)));
  assert.equal(eingetreten('regen', be, leer, 10), null, 'nicht gemessen ist nicht trocken');
});
test('Wetterkette: lernt einen klaren Zusammenhang', () => {
  const X = Array.from({ length: 400 }, (_, i) => [i % 20, (i * 7) % 5]), y = X.map(x => (x[0] >= 15 ? 1 : 0)), mo = lernen(X, y, 80), p = X.map(x => chance(mo, x));
  assert.ok(auc(p, y) > 0.99); assert.equal(erkannt(p, y, 0.25), 1);
});

test('Region in der Testphase: begrenzte Punkte mit Grund, festgehalten wird der ungekürzte Score', () => {
  const now = Date.parse('2026-05-10T06:00:00Z'), voll = createZonen(dep(['oberwallis'])), D = { ...dep(), vorsicht: new Set(['oberwallis']), hoechstens: 70 }, Z = createZonen(D);
  for (const z of [voll, Z]) { z.einrichten(plaetze, {}, new Set()); wetterFuer(z, now); }
  const roh = voll.bewertung('start-a', 'normal', now), b = Z.bewertung('start-a', 'normal', now), alle = x => x.tage.flatMap(t => t.stunden);
  // das Beispielwetter ergibt höchstens 78, darum hier mit der Grenze 70 statt 79
  assert.ok(alle(roh).some(h => h.score > 70));
  alle(roh).forEach((h, i) => {
    const g = alle(b)[i];
    assert.equal(g.score, Math.min(70, h.score));
    if (h.score > 70) { assert.equal(g.status, 'warn'); assert.match(g.reasons[0], /Testphase/); } else assert.deepEqual(g, h);
  });
  assert.equal(b.zone.hoechstens, 70); assert.equal(roh.zone.hoechstens, undefined);
  assert.deepEqual(Z.scores('normal', now).zonen, ['oberwallis']);
  assert.ok(Object.values(Z.scores('normal', now).s).flat().every(x => !x || x.s <= 70));
  Z.tagFesthalten(now);
  D.db.prepare("UPDATE zone_pred SET score=91 WHERE scope='site'").run();
  assert.equal(Z.scoreVom('start-a', '2026-05-10'), 70, 'im Flugbuch steht, was der Pilot gesehen hat');
  assert.equal(D.db.prepare("SELECT score FROM zone_pred WHERE scope='site' AND date='2026-05-10'").get().score, 91);
  const st = Z.status(now).find(z => z.id === 'oberwallis');
  assert.equal(st.frei, true); assert.equal(st.hoechstens, 70);
});
