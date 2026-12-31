// 13.3: Startplätze der ganzen Schweiz (SHV) und ECMWF direkt. Alle Plätze hier sind erfunden.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { parsePlaetze, zuordnen, windLage, platzListe, lageKey, landefelder, volteRichtung, vereinfachen } from '../lib/shvplaetze.js';
import { platzRegion } from '../lib/regionen.js';
import { gelaendeVon } from '../lib/gelaende.js';
import { ecHead, ecValues, ecCell, ccsdsDecode } from '../lib/ecmwf.js';
import { waehleRaw } from '../lib/quelle.js';
import { MOCK_SHV_PLAETZE } from './mock-upstream.js';

test('SHV-Plätze: Angaben kommen unverändert an, Fehlendes bleibt leer statt erfunden', () => {
  const { items, ausgelassen } = parsePlaetze(MOCK_SHV_PLAETZE), by = Object.fromEntries(items.map(x => [x.id, x]));
  assert.equal(ausgelassen, 1);                       // reiner Delta-Startplatz
  assert.deepEqual(by.s1.asp, [180, 225]);
  assert.equal(by.s1.gefahr, 'Starker Talwind');
  assert.equal(by.s1.zu, false); assert.equal(by.s2.zu, true);
  assert.equal(by.s2.alt, null); assert.deepEqual(by.s2.asp, []); assert.equal(by.s2.web, null);   // javascript: ist keine Webseite
  assert.equal(items.find(x => x.sid === 's1').y, 'launcharea');
  assert.throws(() => parsePlaetze({ error: 'kaputt' }), /GeoJSON/);
  const l = platzListe(items, new Set(['s1']), { s2: { demAlt: 1234 } });
  assert.deepEqual(l.starts.map(x => x.id), ['s2']); assert.equal(l.starts[0].alt, 1234); assert.equal(l.starts[0].zu, 1);
  assert.equal(l.landungen.length, 1);
  assert.notEqual(lageKey(by.s1), lageKey({ ...by.s1, lat: by.s1.lat + 0.001 }));
});
test('Landefelder für die Karte: Fläche und Volte mit Richtung des Endanflugs, keine Volte nur für Delta', () => {
  const f = landefelder(parsePlaetze(MOCK_SHV_PLAETZE).items);
  assert.deepEqual(f.map(x => x.y).sort(), ['landingarea', 'landingpattern']);   // Startfläche, Parkplatz und Delta-Volte nicht
  const v = f.find(x => x.y === 'landingpattern');
  assert.equal(v.sid, 'l1'); assert.equal(v.d, 'Talwindvolte'); assert.ok(Math.abs(v.h - 270) <= 1, String(v.h));   // Endanflug nach Westen
  assert.deepEqual(v.g[0].at(-4), [46.19, 8.81]);                                 // Pfeilspitze bleibt
  assert.equal(f.find(x => x.y === 'landingarea').f, 1);
  assert.equal(volteRichtung([[46, 8], [46.001, 8]]), 0); assert.equal(volteRichtung([[46, 8]]), null);
  // Kreis mit 72 Punkten: vereinfacht bleiben deutlich weniger, keiner weicht mehr als 1,5 m ab
  const kreis = Array.from({ length: 73 }, (_, i) => [46 + 0.0005 * Math.cos(i * 5 * Math.PI / 180), 8 + 0.0007 * Math.sin(i * 5 * Math.PI / 180)]), k = vereinfachen(kreis);
  assert.ok(k.length < 30 && k.length > 8, String(k.length)); assert.deepEqual(k[0], kreis[0]); assert.deepEqual(k.at(-1), kreis.at(-1));
});
test('Bestehende Startplätze: zuerst der SHV-Platz mit passender Richtung, sonst der nächste, nie weit weg', () => {
  const s = [{ id: 'nord', name: 'Muster Nord', lat: 46.6, lon: 8, aspects: [0] }, { id: 'weit', name: 'Anders', lat: 46.7, lon: 8, aspects: [90] }];
  const x = (id, lat, asp, n = 'Muster') => ({ id, n, lat, lon: 8, asp });
  const r = zuordnen(s, [x('west', 46.6003, [270]), x('nordStart', 46.6015, [0, 45]), x('egal', 46.71, [90])]);
  assert.deepEqual(r.bySite, { nord: 'nordStart' }); assert.ok(r.belegt.has('nordStart'));
  assert.equal(zuordnen(s.slice(0, 1), [x('fremd', 46.603, [0], 'Andere')]).belegt.size, 0);
});
test('Wind zum Start: passt, quer, Rückenwind; ohne Angabe keine Aussage', () => {
  assert.equal(windLage(200, [180]), 'passt'); assert.equal(windLage(350, [45]), 'quer');
  assert.equal(windLage(10, [180]), 'rueckenwind'); assert.equal(windLage(10, []), null); assert.equal(windLage(null, [180]), null);
});
test('Region eines Platzes: südlich des Alpenkamms ist Wallis, auch wenn das Kartenfenster Berner Oberland heisst', () => {
  for (const [la, lo, r] of [[46.41, 8.11, 'vs'], [46.49, 7.67, 'be'], [46.6, 8.33, 'be'], [46.53, 8.35, 'vs'], [46.68, 7.86, 'be'], [46.23, 7.36, 'vs'], [46.17, 8.8, 'ti'], [46.63, 8.59, 'zentral']]) assert.equal(platzRegion(la, lo), r, `${la},${lo}`);
});
test('Gelände: ein gleichmässiger Südhang ergibt Neigung und Richtung', async () => {
  const g = await gelaendeVon(async lat => 1500 + (lat - 46.6) * 111320 * 0.5, { lat: 46.6, lon: 8, alt: 1500 });
  assert.ok(Math.abs(g.slopeDeg - 26.6) < 1.5, String(g.slopeDeg)); assert.ok(Math.abs(g.terrainAspect - 180) < 3);
  assert.ok(g.horizonAngles['0'] > 20); assert.equal(g.horizonAngles['180'], 0);
});

test('ECMWF: entpackt genau wie ecCodes (Wind, viele Nullen, Rauschen), angeschnitten nie falsche Werte', () => {
  const soll = JSON.parse(fs.readFileSync(new URL('./fixtures/ecmwf.json', import.meta.url)));
  for (const [f, w] of Object.entries(soll)) {
    const b = fs.readFileSync(new URL('./fixtures/' + f, import.meta.url)), h = ecHead(b), n = h.nx * h.ny;
    const v = ccsdsDecode(b.subarray(h.data), h, n - 1);
    w.forEach((x, i) => assert.ok(Math.abs((h.ref + v[(i * 977) % n] * 2 ** h.e) * 10 ** -h.d - x) < 1e-9, `${f} ${i}`));
    const p = { lat: h.la0 - 10 * h.dla, lon: h.lo0 + 5 * h.dlo };
    assert.equal(ecCell(h, p.lat, p.lon), 10 * h.nx + 5);
    assert.equal(ecValues(b.subarray(0, Math.round(b.length * 0.6)), [p])[0], ecValues(b, [p])[0]);
    assert.throws(() => ccsdsDecode(b.subarray(h.data, h.data + 500), h, n - 1), RangeError);
  }
});
test('ECMWF direkt geht vor Open-Meteo, aber nur mit frischem Lauf', () => {
  const H = 3600000, now = 100 * H, ms = { ms: { ch1: now - 2 * H }, areas: { a: { sea: { t: [H, 2 * H] } } } }, om = { fetchedAt: now, areas: { a: { ecmwf: { t: [H, 2 * H], wind_gusts_10m: [1, 1] } } } };
  const ec = { ref: now - 10 * H, byId: { a: { t: [H, 2 * H], wind_gusts_10m: [7, 8] } } }, g = o => waehleRaw({ om, ms, modus: 'ms', now, ...o }).areas.a.ecmwf?.wind_gusts_10m;
  assert.deepEqual(g({ ec }), [7, 8]); assert.deepEqual(g({ ec, om: null }), [7, 8]);
  assert.deepEqual(g({ ec: { ...ec, ref: now - 19 * H } }), [1, 1]);
  assert.equal(waehleRaw({ om, ms, ec, now }), om);   // Standard: der Score bleibt, wie er ist
});
