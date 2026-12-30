import test from 'node:test';
import assert from 'node:assert/strict';
import { assessHour, offSeasonWeight, LEVELS, pickWindow, frontRiskSeries, foehnFromAloft, windProfile, gustAtLaunch, regionVerdict, decisionFor } from '../lib/scoring.js';
import { regionalFromObs, localForHour } from '../lib/regional.js';
import { dewPoint } from '../lib/plan.js';

const site = { id: 't', name: 'Test', alt: 1500, lat: 46.7, lon: 7.8, aspects: [180], terrain: {} };
const noon = Date.UTC(2026, 5, 21, 10, 0);
const good = (o = {}) => ({ ms: noon, speed: 14, gust: 19, dir: 180, speed10: 14, cloudBase: 3200, cloudCover: 20, cloudCoverLow: 10, pop: 5, precip: 0, cape: 150, sun: 600, valley: { speed: 6, gust: 10 }, up800: 20, up700: 25, ...o });

test('gute Bedingungen ergeben Startsignal', () => {
  const r = assessHour(site, good());
  assert.ok(r.score >= 80, 'Score ' + r.score);
  assert.equal(r.hard.length, 0);
});

test('Kaltfront deckelt den Score auf 30, egal wie gut die Thermik ist', () => {
  const r = assessHour(site, good({ front: { level: 'danger', why: ['Druckfall 4.0 hPa in 6 h'] } }));
  assert.ok(r.score <= 30);
  assert.ok(r.hard.some(h => h.startsWith('K.-o.')));
  assert.equal(r.decision.id, 'nogo');
});

test('Höhenwind ist nur ein leichter Abzug', () => {
  const a = assessHour(site, good());
  const b = assessHour(site, good({ up800: 55, up700: 80 }));
  assert.ok(a.score - b.score <= 16, `Differenz ${a.score - b.score}`);
  assert.ok(b.score >= 60);
});

test('Föhn und Gewitter deckeln auf 35', () => {
  assert.ok(assessHour(site, good({ foehn: 'danger' })).score <= 35);
  assert.ok(assessHour(site, good({ cape: 1500 })).score <= 35);
});

test('Rückenwind ist K.-o.', () => {
  const r = assessHour(site, good({ dir: 0, speed: 14 }));
  assert.ok(r.score <= 45);
  assert.ok(r.hard.length > 0);
});

test('Erfahrungsstufe verschiebt die Windgrenzen', () => {
  const w = good({ speed: 30, gust: 34, speed10: 30 });
  const c = assessHour(site, w, LEVELS.careful).score, e = assessHour(site, w, LEVELS.expert).score;
  assert.ok(e > c, `${e} > ${c}`);
});

test('Scherung senkt den Score, Erfahrung relativiert', () => {
  const base = assessHour(site, good()).score;
  const sh = assessHour(site, good({ shear: { shear500: 35, turn1000: 20 } })).score;
  assert.ok(sh < base);
});

test('Nacht/gesperrter Startplatz', () => {
  assert.equal(assessHour({ ...site, blocked: true }, good()).score, 0);
});

test('Frontserie: nur ein Signal reicht nicht für K.-o., zwei Signale schon', () => {
  const n = 12, P = Array.from({ length: n }, (_, i) => 1015 - i * 0.2);
  const lh = Array.from({ length: n }, (_, i) => 8 + i);
  const one = frontRiskSeries({ P: P.map((p, i) => 1015 - i * 1.0), T: Array(n).fill(15), D800: Array(n).fill(200), S800: Array(n).fill(20), CAPE: Array(n).fill(0), POP: Array(n).fill(0), lh });
  assert.ok(one.every(x => x.level !== 'danger'));
  const two = frontRiskSeries({ P: P.map((p, i) => 1015 - i * 1.0), T: Array(n).fill(15), D800: Array.from({ length: n }, (_, i) => (i < 6 ? 200 : 290)), S800: Array(n).fill(30), CAPE: Array(n).fill(0), POP: Array(n).fill(0), lh });
  assert.ok(two.some(x => x.level === 'danger'));
});

test('Frontrisiko schaut 3 h voraus', () => {
  const n = 14, lh = Array.from({ length: n }, (_, i) => 6 + i);
  const D = Array.from({ length: n }, (_, i) => (i < 8 ? 200 : 290));
  const P = Array.from({ length: n }, (_, i) => (i < 6 ? 1015 : 1015 - (i - 5) * 1.5));
  const s = frontRiskSeries({ P, T: Array(n).fill(15), D800: D, S800: Array(n).fill(30), CAPE: Array(n).fill(0), POP: Array(n).fill(0), lh });
  const first = s.findIndex(x => x.level === 'danger');
  assert.ok(first >= 0);
  const raw = s.map(x => x.level);
  assert.ok(raw[Math.max(0, first - 1)] !== 'ok' || first === 0);
});

test('Föhn aus Höhenwind: 3000 m entscheidet', () => {
  assert.equal(foehnFromAloft({ speed: 20, dir: 200 }, { speed: 50, dir: 190 }), 'danger');
  assert.equal(foehnFromAloft({ speed: 20, dir: 200 }, { speed: 10, dir: 190 }), 'ok');
  assert.equal(foehnFromAloft({ speed: 35, dir: 190 }, { speed: 10, dir: 190 }), 'warn');
});

test('Windprofil und Scherung', () => {
  const lv = [{ z: 1500, speed: 10, dir: 180 }, { z: 2000, speed: 30, dir: 270 }, { z: 3000, speed: 40, dir: 270 }];
  const p = windProfile(lv, 1500);
  assert.ok(p.shear500 > 25);
  assert.ok(p.turn1000 >= 90);
});

test('Böen am Startplatz nicht kleiner als 10-m-Böen', () => {
  assert.ok(gustAtLaunch(30, 12, 20) >= 20);
  assert.ok(gustAtLaunch(30, 12, 20) > 30);
});

test('Modellböen bei schwachem Wind werden begrenzt (Bergstationen: 5/43 prognostiziert, 5/10 gemessen)', () => {
  assert.ok(gustAtLaunch(5, 4, 43) <= 20, String(gustAtLaunch(5, 4, 43)));
  assert.ok(gustAtLaunch(19, 15, 70) <= 38, String(gustAtLaunch(19, 15, 70)));
  assert.ok(gustAtLaunch(30, 25, 55) >= 55, 'bei kräftigem Wind bleiben echte Böen');
});

test('Regionsurteil: Front ist K.-o., Höhenwind nur Abzug', () => {
  assert.equal(regionVerdict({ front: { level: 'danger' }, cape: 0, pop: 0 }).score, 0);
  assert.ok(regionVerdict({ front: { level: 'ok' }, up800: { speed: 55 }, cape: 0, pop: 0 }).score >= 80);
});

test('Startfenster wählt den besten zusammenhängenden Block', () => {
  const h = [50, 60, 85, 88, 84, 60, 40].map(s => ({ score: s, cap: null }));
  const w = pickWindow(h, 0);
  assert.ok(w.from <= 3 && w.to >= 3 && w.score >= 80);
  assert.equal(pickWindow([null, null], 0), null);
});

test('Regionale Messwerte: Süd-Grimsel + Gütsch ergibt Föhn', () => {
  const r = regionalFromObs({ GRH: { wind: 30, gust: 45, dir: 170 }, GUE: { wind: 40, dir: 190 }, MER: { wind: 20, dir: 180, gust: 32 } }, {});
  assert.equal(r.foehn, 'danger');
});

test('Messwerte verlieren mit der Zeit an Gewicht', () => {
  const st = { foehn: 'danger', biseScore: 50, talwindScore: 0 };
  assert.equal(localForHour(st, 0).foehn, 'danger');
  // Föhn hält länger als Bise und Talwind
  assert.equal(localForHour(st, 4).foehn, 'danger');
  assert.equal(localForHour(st, 8).foehn, 'warn');
  assert.ok(localForHour(st, 4).biseScore < 50);
  assert.equal(localForHour(st, 10), null);
});

test('Taupunkt', () => {
  assert.ok(Math.abs(dewPoint(20, 50) - 9.3) < 0.3);
  assert.equal(decisionFor(90).id, 'go');
});

test('Windstille wird nicht bestraft, Richtung ist dann egal', () => {
  const base = assessHour(site, good()).score;
  const calm = assessHour(site, good({ speed: 3, gust: 6, dir: 0 }));
  assert.equal(calm.hard.length, 0);
  assert.ok(base - calm.score <= 6, `Differenz ${base - calm.score}`);
});

test('Schwacher Rückenwind ist Abzug, kein K.-o.', () => {
  const r = assessHour(site, good({ speed: 6, gust: 9, dir: 0 }));
  assert.equal(r.hard.length, 0);
  assert.ok(r.score < assessHour(site, good()).score);
});

test('Seitenwind wird nur einmal abgezogen', () => {
  const diff = assessHour(site, good()).score - assessHour(site, good({ dir: 270 })).score;
  assert.ok(diff > 0 && diff <= 20, `Differenz ${diff}`);
});

test('Starker Gegenwind: Erfahrene bekommen kein K.-o. unter ihrer Windgrenze', () => {
  const w = good({ speed: 34, gust: 40, speed10: 34 });
  assert.equal(assessHour(site, w, LEVELS.expert).hard.length, 0);
  assert.ok(assessHour(site, w, LEVELS.careful).hard.length > 0);
});

test('Bergschatten im Horizont senkt das Thermiksignal', () => {
  const morning = Date.UTC(2026, 5, 21, 6, 0); // Sonne tief im Osten
  const open = { ...site, aspects: [90], terrain: { slopeDeg: 25, horizonAngles: { 75: 2, 90: 2, 105: 2 } } };
  const shaded = { ...site, aspects: [90], terrain: { slopeDeg: 25, horizonAngles: { 75: 40, 90: 40, 105: 40 } } };
  const w = good({ ms: morning, dir: 90, sun: 400 });
  assert.ok(assessHour(open, w).thermal > assessHour(shaded, w).thermal);
});

test('Alle Startplätze haben Geländedaten', async () => {
  const { default: data } = await import('../lib/sites.json', { with: { type: 'json' } });
  const starts = data.sites.filter(s => s.type === 'start');
  for (const s of starts) {
    assert.ok(Number.isFinite(s.terrain?.slopeDeg), s.id + ' ohne Neigung');
    assert.equal(Object.keys(s.terrain.horizonAngles).length, 24, s.id + ' Horizont unvollständig');
    assert.ok(Number.isFinite(s.alt), s.id + ' ohne Höhe');
  }
});

test('Sonnenstand: Mittag, Auf- und Untergang in Bern stimmen', async () => {
  const { solarPosition } = await import('../lib/util.js');
  const noon = solarPosition(Date.UTC(2026, 5, 21, 11, 24), 46.95, 7.45);
  assert.ok(Math.abs(noon.elevationDeg - 66.5) < 1 && Math.abs(noon.azimuthDeg - 180) < 8);
  assert.ok(solarPosition(Date.UTC(2026, 5, 21, 17, 0), 46.95, 7.45).elevationDeg > 15, 'Sommer 19 Uhr: Sonne noch hoch');
  assert.ok(solarPosition(Date.UTC(2026, 11, 21, 17, 0), 46.95, 7.45).elevationDeg < 0, 'Winter 18 Uhr: Nacht');
});

test('Thermikprofil: labile Luft trägt hoch, Inversion deckelt', async () => {
  const { thermalProfile } = await import('../lib/scoring.js');
  const std = [1500, 2000, 2500, 3000, 4000].map(z => ({ z, temp: 18 - 0.0085 * (z - 1000) }));
  const inv = [{ z: 1500, temp: 15 }, { z: 2000, temp: 16 }, { z: 3000, temp: 10 }, { z: 4000, temp: 3 }];
  const a = thermalProfile(std, 18, 1000, 650), b = thermalProfile(inv, 18, 1000, 650);
  assert.ok(a.top > 2500, 'labil ' + a.top);
  assert.ok(b.top < 1700, 'Inversion ' + b.top);
  assert.equal(b.inversion, 1500);
  assert.ok(a.wstar > b.wstar);
  assert.equal(thermalProfile(std, 18, 1000, 0).top, 1000, 'ohne Sonne keine Thermik');
});

test('Ruhiger Tag ohne Thermik: schöner Abgleiter, «Prüfen» statt «Abwarten»', () => {
  // Lars, 31.10.2026: ruhige Abgleiter (vor allem im Winter) sind gute Flugtage, nichts Negatives
  const stable = { top: 1550, inversion: 1500, wstar: 0.4 };
  const r = assessHour(site, good({ speed: 4, gust: 6, thermik: stable }));
  assert.equal(r.hard.length, 0);
  assert.ok(r.score >= 70 && r.score <= 76, 'Score ' + r.score);
  assert.ok(r.reasons.includes('ruhige Luft: schöner Abgleiter'));
  assert.ok(!r.reasons.some(x => /eher Abgleiter/.test(x)));
  // Böig und ohne Thermik bleibt es tiefer
  assert.ok(assessHour(site, good({ speed: 14, gust: 26, thermik: stable })).score < 70);
  const unstable = { top: 3400, inversion: null, wstar: 2.2 };
  assert.ok(assessHour(site, good({ speed: 4, gust: 6, thermik: unstable })).score >= 80);
});

test('Abendliche Abkühlung ist kein Frontsignal', () => {
  const n = 14, lh = Array.from({ length: n }, (_, i) => 8 + i);
  const T = lh.map(h => (h <= 15 ? 20 : 20 - (h - 15) * 1.5));   // ab 15 Uhr 1.5 °C pro Stunde kühler
  const P = Array.from({ length: n }, (_, i) => 1015 - i * 0.3);  // leichter Druckfall
  const s = frontRiskSeries({ P, T, D800: Array(n).fill(200), S800: Array(n).fill(15), CAPE: Array(n).fill(0), POP: Array(n).fill(0), lh });
  assert.ok(s.every(x => x.level === 'ok'), s.map(x => x.level).join(','));
});

test('Ruhiger Tag mit mässiger Thermik: im Sommer «Prüfen», im Spätherbst ein sehr guter Tag', () => {
  // echte Werte Kuonisbergli 30.10.2026, 12 Uhr: kaum Wind, Sonne 500 W/m², trockene Luft
  const w = { speed: 4, gust: 11, dir: 81, cloudBase: 2700, cloudCover: 0, cloudCoverLow: 0, sun: 500, cape: 0 };
  const k = { ...site, alt: 1700, aspects: [90] };
  // Lars, 8.12.2026: ausserhalb der Thermiksaison zieht fehlende Thermik nicht herunter, Thermik gibt Bonus
  const autumn = assessHour(k, good({ ...w, ms: Date.UTC(2026, 9, 30, 11) }));
  assert.ok(autumn.score >= 85, 'Herbst ' + autumn.score);
  assert.ok(autumn.winterBonus);
  // gleiche Werte im Sommer: ruhiger Abgleiter, nicht «Starten» (wie bisher)
  const summer = assessHour(k, good({ ...w, ms: Date.UTC(2026, 6, 15, 10) }));
  assert.ok(summer.score < 80 && summer.score >= 65, 'Sommer ' + summer.score);
  assert.ok(!summer.winterBonus);
});

test('Thermiksaison nach der Mittagssonne: Winter 1, Sommer 0, dazwischen fliessend', () => {
  const at = (m, d) => offSeasonWeight(Date.UTC(2026, m - 1, d, 11), 46.7);
  assert.equal(at(12, 8), 1);
  assert.equal(at(1, 20), 1);
  assert.equal(at(6, 21), 0);
  assert.equal(at(8, 15), 0);
  assert.ok(at(3, 5) > 0 && at(3, 5) < 1, 'März ' + at(3, 5));
  assert.ok(at(10, 10) > 0 && at(10, 10) < 1, 'Oktober ' + at(10, 10));
  assert.equal(offSeasonWeight(null), 0);
});

test('Winter: ruhiger Tag ohne Thermik wird «Starten», Thermik gibt nur Bonus', () => {
  const dec = Date.UTC(2026, 11, 8, 11);
  const stable = { top: 1550, inversion: 1500, wstar: 0.2 };
  const calm = { ms: dec, speed: 4, gust: 7, sun: 300, cloudCover: 10, thermik: stable };
  const r = assessHour(site, good(calm));
  assert.equal(r.hard.length, 0);
  assert.ok(r.score >= 80, 'ruhiger Wintertag ' + r.score);
  assert.ok(r.reasons.some(x => /Winter/.test(x)));
  assert.ok(!r.reasons.some(x => /eher Abgleiter/.test(x)));
  // dieselbe Lage im Sommer bleibt beim Abgleiter-Deckel
  assert.ok(assessHour(site, good({ ...calm, ms: noon })).score <= 76);
  // Thermik im Winter macht aus einem sehr guten einen noch besseren Tag, nie einen schlechteren
  const warm = assessHour(site, good({ ...calm, sun: 520, thermik: { top: 2700, inversion: null, wstar: 1.4 } }));
  assert.ok(warm.score > r.score, `${warm.score} gegen ${r.score}`);
});

test('Winter-Bonus nur an ruhigen Wetterlagen und bei ruhiger Luft', () => {
  const dec = Date.UTC(2026, 11, 8, 11);
  const stable = { top: 1550, inversion: 1500, wstar: 0.2 };
  const calm = { ms: dec, speed: 4, gust: 7, sun: 300, cloudCover: 10, thermik: stable };
  const summerLike = w => assessHour(site, good({ ...calm, ...w, ms: noon })).score;
  const cases = [
    { front: { level: 'warn', why: ['Druckfall'] } },
    { foehn: 'warn' },
    { local: { foehn: 'warn' } },
    { bise: { level: 'warn', weak: true, why: ['Bisedruck'] }, biseExposure: 'half' },
    { later: { precip: 0.6, cape: 0, hour: 15 } },
    { speed: 14, gust: 26, dir: 120 }
  ];
  for (const c of cases) {
    const r = assessHour(site, good({ ...calm, ...c }));
    assert.ok(!r.winterBonus, JSON.stringify(c));
    assert.ok(r.score <= Math.max(76, summerLike(c)), JSON.stringify(c) + ' ' + r.score);
  }
});

test('Kurz erklärt: fünf Punkte, Gefahren rot', async () => {
  const { explainHour } = await import('../lib/scoring.js');
  const w = good();
  const ok = explainHour(assessHour(site, w), w);
  assert.deepEqual(ok.map(f => f.k), ['Start', 'Thermik', 'Wolken', 'Wetterlage', 'Landung']);
  assert.ok(ok.every(f => f.lvl === 'ok'), JSON.stringify(ok));
  const wf = good({ front: { level: 'danger', why: ['Druckfall 4.0 hPa in 6 h'] } });
  const bad = explainHour(assessHour(site, wf), wf);
  assert.equal(bad.find(f => f.k === 'Wetterlage').lvl, 'danger');
  const wt = good({ dir: 0, speed: 14 });
  assert.equal(explainHour(assessHour(site, wt), wt).find(f => f.k === 'Start').lvl, 'danger');
});

test('Schauer am Nachmittag senken das Startfenster am Mittag (Rückblick 3.8.2026)', () => {
  const unstable = { top: 3400, inversion: null, wstar: 2.2 };
  const dry = assessHour(site, good({ thermik: unstable })).score;
  const r = assessHour(site, good({ thermik: unstable, later: { precip: 2.3, cape: 860, hour: 16 } }));
  assert.ok(dry >= 80 && r.score < 80, `${dry} -> ${r.score}`);
  assert.ok(r.reasons.some(x => /ab ca. 16 Uhr/.test(x)), r.reasons.join(' | '));
});

test('Hohe Schleierwolken lösen kein «Wolke am Startplatz» aus', () => {
  const r = assessHour(site, good({ cloudBase: 1600, cloudCover: 90, cloudCoverLow: 0 }));
  assert.ok(!r.hard.some(x => /Wolke/.test(x)), r.hard.join(' | '));
  assert.ok(assessHour(site, good({ cloudBase: 1600, cloudCover: 90, cloudCoverLow: 60 })).hard.some(x => /Wolke/.test(x)));
});

test('Sicherer Tag ohne Thermik fällt nicht auf «Nicht starten»', () => {
  const stable = { top: 1550, inversion: 1500, wstar: 0.4 };
  // deutliche Böen ohne Thermik: früher unter 55 («Nicht starten»), obwohl nichts gefährlich ist
  const r = assessHour(site, good({ speed: 4, gust: 19, thermik: stable }));
  assert.equal(r.hard.length, 0);
  assert.ok(r.score >= 55 && r.score < 80, 'Score ' + r.score);
});

test('Pilotenprofil: Erfahrung, Übung und Pause bestimmen die Stufe', async () => {
  const { pilotLevel, pilotHint } = await import('../lib/pilot.js');
  const now = Date.UTC(2026, 9, 30);
  assert.equal(pilotLevel({}), null);
  assert.equal(pilotLevel({ flights: 20, hours12: 5, glider: 'A' }, now).level, 'careful');
  assert.equal(pilotLevel({ flights: 150, hours12: 35, glider: 'B', lastFlight: '2026-10-20' }, now).level, 'normal');
  assert.equal(pilotLevel({ flights: 600, hours12: 80, glider: 'C', lastFlight: '2026-10-25' }, now).level, 'expert');
  // lange Pause: eine Stufe vorsichtiger, nach 4 Monaten ganz vorsichtig
  assert.equal(pilotLevel({ flights: 600, hours12: 80, glider: 'C', lastFlight: '2026-09-01' }, now).level, 'normal');
  assert.equal(pilotLevel({ flights: 600, hours12: 80, glider: 'C', lastFlight: '2026-05-01' }, now).level, 'careful');
  assert.equal(pilotLevel({ flights: 600, hours12: 80, glider: 'D', student: true }, now).level, 'careful');
  // kräftige Thermik ist für Einsteiger ein Hinweis, für Erfahrene nicht
  assert.equal(pilotHint({ flights: 20, hours12: 5, glider: 'A' }, { wstar: 2.8, speed: 10, gust: 14 }, now).lvl, 'warn');
  assert.equal(pilotHint({ flights: 600, hours12: 80, glider: 'C', lastFlight: '2026-10-25' }, { wstar: 2.8, speed: 10, gust: 14 }, now).lvl, 'ok');
  assert.match(pilotHint({ flights: 600, hours12: 80, glider: 'C', lastFlight: '2026-10-25', maxGust: 25 }, { wstar: 1, speed: 15, gust: 30 }, now).t, /über deiner eigenen Grenze von 25/);
});

test('Routenplaner: umfliegt zu hohes Gelände, nutzt Thermik, meldet Gegenwind', async () => {
  const { planRoute } = await import('../lib/route.js');
  const nx = 40, ny = 30, N = nx * ny;
  const F = { la0: 46.5, lo0: 7.5, dla: 0.009, dlo: 0.013, nx, ny, q: new Float32Array(N).fill(0.5), top: new Float32Array(N).fill(3000), ground: new Float32Array(N).fill(1500), u: new Float32Array(N), v: new Float32Array(N), wstar: new Float32Array(N).fill(2), needH: new Float32Array(N).fill(0) };
  // Bergkette in der Mitte (x = 20) über der Thermik, mit einer Lücke bei y = 25
  for (let y = 0; y < ny; y++) if (y !== 25) F.ground[y * nx + 20] = 3200;
  const at = (x, y) => [F.la0 + y * F.dla, F.lo0 + x * F.dlo];
  const r = planRoute(F, at(5, 5), at(35, 5));
  assert.equal(r.ok, true, r.reason);
  assert.ok(r.cells.some(k => k === 25 * nx + 20), 'Route muss durch die Lücke');
  assert.ok(r.distKm > 30 && r.hours > 0, `${r.distKm} km ${r.hours} h`);
  // ohne Lücke: keine Route
  F.ground[25 * nx + 20] = 3200;
  assert.equal(planRoute(F, at(5, 5), at(35, 5)).ok, false);
  // starker Gegenwind wird gemeldet
  F.ground[25 * nx + 20] = 1500;
  F.u.fill(-20);
  const h = planRoute(F, at(5, 25), at(35, 25));
  assert.ok(h.issues.some(i => i.kind === 'head'), JSON.stringify(h.issues));
  // sicher meidet Strecken ohne Landeplatz stärker als schnell
  F.u.fill(0);
  for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) if (y < 20) F.needH[y * nx + x] = Infinity;
  const safe = planRoute(F, at(5, 22), at(35, 22), { mode: 'safe' });
  assert.ok(safe.ok && safe.issues.every(i => i.kind !== 'land'), JSON.stringify(safe.issues));
});

test('Routenplaner: Gleitflug ohne Thermik geht, solange die Höhe reicht (Niederhorn nach Interlaken)', async () => {
  const { planRoute } = await import('../lib/route.js');
  const nx = 60, ny = 10, N = nx * ny;
  // 500-m-Raster, Talboden 600 m, keine Thermik
  const F = { la0: 46.6, lo0: 7.6, dla: 0.0045, dlo: 0.0065, nx, ny, q: new Float32Array(N), top: new Float32Array(N).fill(600), ground: new Float32Array(N).fill(600), u: new Float32Array(N), v: new Float32Array(N), wstar: new Float32Array(N), needH: new Float32Array(N).fill(800) };
  const at = (x, y) => [F.la0 + y * F.dla, F.lo0 + x * F.dlo];
  const r = planRoute(F, at(2, 5), at(18, 5), { startAlt: 1950 });   // ca. 8 km
  assert.equal(r.ok, true, r.reason);
  assert.ok(r.arriveAgl > 100 && r.climbs === 0, `Ankunft ${r.arriveAgl} m, Thermik ${r.climbs}`);
  assert.equal(planRoute(F, at(2, 5), at(58, 5), { startAlt: 1950 }).ok, false, '28 km reichen ohne Thermik nicht');
});

test('Routenplaner: Wetter ändert sich während des Flugs (Thermik hört nach einer Stunde auf)', async () => {
  const { planRoute } = await import('../lib/route.js');
  const nx = 120, ny = 6, N = nx * ny;
  const mk = (q, top) => ({ la0: 46.6, lo0: 7.0, dla: 0.0045, dlo: 0.0065, nx, ny, q: new Float32Array(N).fill(q), top: new Float32Array(N).fill(top), ground: new Float32Array(N).fill(1000), u: new Float32Array(N), v: new Float32Array(N), wstar: new Float32Array(N).fill(q ? 2 : 0), needH: new Float32Array(N).fill(0) });
  const good = mk(0.6, 3000), dead = mk(0, 1000);
  const at = x => [46.6 + 3 * 0.0045, 7.0 + x * 0.0065];
  const all = planRoute(good, at(2), at(117), { startAlt: 1800, later: [good, good, good] });   // ca. 57 km
  assert.equal(all.ok, true, all.reason);
  assert.ok(all.hours > 1.2, 'Flug dauert ' + all.hours + ' h');
  assert.equal(planRoute(good, at(2), at(117), { startAlt: 1800, later: [dead] }).ok, false, 'ohne Thermik ab der 2. Stunde nicht machbar');
});

test('Lufträume: OpenAir lesen (Kreis, Bogen, Höhen) und Art für Gleitschirme', async () => {
  const { parseOpenAir, parseHeight, airspaceAt, airKind } = await import('../lib/airspace.js');
  const { MOCK_AIR } = await import('./mock-upstream.js');
  const l = parseOpenAir(MOCK_AIR);
  assert.equal(l.length, 4, l.map(a => a.name).join(', '));
  const ctr = l.find(a => /CTR/.test(a.name));
  assert.equal(ctr.kind, 'block');
  assert.deepEqual([ctr.lo.m, ctr.lo.ref, ctr.hi.m], [0, 'AGL', 2300]);
  assert.ok(Math.abs(ctr.poly[0][0] - (46.7417 + 3 * 1.852 / 111.32)) < 0.002, 'Kreis 3 NM um den Mittelpunkt');
  assert.equal(l.find(a => /TMA/.test(a.name)).hi.m, 3962);
  assert.equal(l.find(a => /Gefahren/.test(a.name)).kind, 'warn');
  assert.deepEqual(airspaceAt(l, 46.7417, 8.1083).map(a => a.name), ['TEST CTR Meiringen']);
  assert.deepEqual(airspaceAt(l, 46.70, 8.012).map(a => a.name), ['TEST Gefahrengebiet Axalp'], 'Bogen gegen den Uhrzeigersinn liegt im Westen');
  assert.deepEqual(parseHeight('1000ft AGL'), { m: 305, ref: 'AGL', text: '305 m über Grund' });
  assert.equal(parseHeight('FL 95').m, 2896);
  assert.equal(parseHeight('2900 m AMSL').m, 2900);
  assert.equal(airKind('E', ''), 'info');
  assert.equal(airKind('C', 'TMA'), 'block');
});

test('Routenplaner: bleibt unter einem Luftraum und fliegt um eine Kontrollzone herum', async () => {
  const { planRoute } = await import('../lib/route.js');
  const nx = 60, ny = 30, N = nx * ny;
  const F = { la0: 46.6, lo0: 7.6, dla: 0.0045, dlo: 0.0065, nx, ny, q: new Float32Array(N).fill(0.6), top: new Float32Array(N).fill(3200), ground: new Float32Array(N).fill(800), u: new Float32Array(N), v: new Float32Array(N), wstar: new Float32Array(N).fill(2), needH: new Float32Array(N).fill(0) };
  const at = (x, y) => [F.la0 + y * F.dla, F.lo0 + x * F.dlo];
  const air = { lo: new Float32Array(N).fill(NaN), hi: new Float32Array(N).fill(NaN), name: new Array(N).fill(null) };
  // TMA ab 1700 m über der ganzen rechten Hälfte
  for (let y = 0; y < ny; y++) for (let x = 30; x < nx; x++) { const k = y * nx + x; air.lo[k] = 1700; air.hi[k] = 3962; air.name[k] = 'TMA'; }
  const r = planRoute(F, at(2, 15), at(55, 15), { startAlt: 1800, air });
  assert.equal(r.ok, true, r.reason);
  assert.ok(r.cells.every((k, i) => (k % nx) < 30 || r.heights[i] <= 1650), 'unter der TMA: ' + r.heights.join(','));
  assert.ok(r.issues.some(i => i.kind === 'air' && /TMA/.test(i.text)), JSON.stringify(r.issues));
  // Kontrollzone vom Boden bis 2300 m in der Mitte (x 25–35, y 5–25): die Route geht aussen herum
  air.lo.fill(NaN); air.hi.fill(NaN);
  for (let y = 5; y <= 25; y++) for (let x = 25; x <= 35; x++) { const k = y * nx + x; air.lo[k] = 800; air.hi[k] = 2300; air.name[k] = 'CTR'; }
  F.top.fill(2000);   // Thermik reicht nicht über die CTR
  const c = planRoute(F, at(2, 15), at(55, 15), { startAlt: 1800, air });
  assert.equal(c.ok, true, c.reason);
  assert.ok(c.cells.every(k => { const x = k % nx, y = Math.floor(k / nx); return !(x >= 25 && x <= 35 && y >= 5 && y <= 25); }), 'nicht durch die CTR');
});

test('Föhnregel: Druck Lugano minus Zürich', async () => {
  const { foehnFromGradient, worstLevel } = await import('../lib/scoring.js');
  assert.equal(foehnFromGradient(null), 'ok');
  assert.equal(foehnFromGradient(2.5), 'ok');
  assert.equal(foehnFromGradient(5), 'warn');
  assert.equal(foehnFromGradient(9.2), 'danger');
  assert.equal(worstLevel('ok', 'warn', 'ok'), 'warn');
  assert.equal(worstLevel('warn', 'danger'), 'danger');
  // Föhnsignal: höchstens «Vorsicht» und der Grund nennt den Druckunterschied
  const a = assessHour(site, good({ foehn: 'warn', foehnDp: 5.4 }));
  assert.ok(a.score <= 74, 'Score ' + a.score);
  assert.ok(a.reasons.some(r => /Lugano–Zürich \+5\.4 hPa/.test(r)), a.reasons.join(' | '));
});

test('Bergstation misst mehr Wind: Grund wird genannt', () => {
  const r = assessHour(site, good({ gust: 32, mtnGust: { name: 'Grimsel Hospiz', add: 10 } }));
  assert.ok(r.reasons.some(x => /Grimsel Hospiz misst mehr Wind als prognostiziert: Böen um 10 km\/h angehoben/.test(x)), r.reasons.join(' | '));
  assert.ok(r.score < assessHour(site, good()).score);
});

test('Rückmeldungen nach Flügen: kleine Anpassung mit Begründung, K.-o.-Deckel bleiben', () => {
  const base = assessHour(site, good({ gust: 24 }));
  const mild = assessHour(site, good({ gust: 24, feedback: { n: 4, richtig: 2, streng: 0, mild: 2, adj: -8 } }));
  assert.ok(mild.score < base.score, `${mild.score} < ${base.score}`);
  assert.ok(mild.reasons.some(r => /2 von 4 Rückmeldungen «zu mild», AFC wertet 8 Punkte vorsichtiger/.test(r)));
  const streng = assessHour(site, good({ gust: 24, feedback: { n: 3, richtig: 0, streng: 3, mild: 0, adj: 4 } }));
  assert.ok(streng.score >= base.score && streng.score <= base.score + 4);
  // Gewitter-Deckel wird nicht überschritten
  const ko = assessHour(site, good({ cape: 2500, pop: 80, precip: 3 }));
  const ko2 = assessHour(site, good({ cape: 2500, pop: 80, precip: 3, feedback: { n: 5, richtig: 0, streng: 5, mild: 0, adj: 4 } }));
  assert.ok(ko.cap !== null);
  assert.ok(ko2.score <= ko.cap);
});

test('Gelernte Thermik-Obergrenze: höherer Arbeitsraum mit Begründung', () => {
  const thermik = { top: 2300, wstar: 1.8, inversion: null };
  const base = assessHour(site, good({ thermik, cloudBase: 3200 }));
  const up = assessHour(site, good({ thermik, cloudBase: 3200, thermLearn: { add: 300, n: 4, median: 420 } }));
  assert.equal(up.topMargin, base.topMargin + 300);
  assert.ok(up.reasons.some(r => /Thermik-Obergrenze \+300 m: deine 4 Flüge hier gingen im Mittel 420 m höher/.test(r)));
  // ohne prognostizierte Thermik keine Korrektur
  const none = assessHour(site, good({ thermik: { top: 1500, wstar: 0 }, cloudBase: 3200, thermLearn: { add: 300, n: 4, median: 420 } }));
  assert.ok(!none.reasons.some(r => /Thermik-Obergrenze/.test(r)));
});

test('Druckdifferenzen: Föhn Lugano–Kloten, Bise Kloten–Genf, nur frische Werte', async () => {
  const { pressureDiffs, regionalFromObs } = await import('../lib/regional.js');
  const now = Date.parse('2026-11-01T10:00:00Z'), t = '2026-11-01T09:50:00Z';
  const q = { LUG: { qff: 1016.0, time: t }, KLO: { qff: 1024.6, time: t }, GVE: { qff: 1019.9, time: t } };
  const d = pressureDiffs(q, now);
  assert.equal(d.foehn, -8.6);
  assert.equal(d.bise, 4.7);
  const r = regionalFromObs({}, {}, q, now);
  assert.ok(r.biseScore >= 50, 'starke Bise aus dem Druck allein');
  assert.ok(r.reasons.some(x => /Bisedruck Kloten–Genf \+4\.7 hPa/.test(x)));
  assert.equal(r.foehn, 'ok');
  // alte Werte zählen nicht
  assert.equal(pressureDiffs({ ...q, GVE: { qff: 1010, time: '2026-11-01T07:00:00Z' } }, now).bise, null);
});

test('Bise: Stufe aus Druck, Höhenwind und Messung; Lee-Hang am Thunersee ist K.-o.', async () => {
  const { biseLevel } = await import('../lib/scoring.js');
  assert.equal(biseLevel(1.0, { speed: 15, dir: 50 }).level, 'ok');
  assert.equal(biseLevel(3.0, null).level, 'warn');
  assert.equal(biseLevel(4.6, null).level, 'danger');
  assert.equal(biseLevel(2.2, { speed: 42, dir: 60 }).level, 'danger');
  assert.equal(biseLevel(0, { speed: 30, dir: 230 }).level, 'ok');      // Südwest ist keine Bise
  assert.equal(biseLevel(null, null, 75).level, 'danger');
  // Amisbühl (Süd) bei starker Bise: K.-o.; ein Nordost-Hang nur gedeckelt
  const bise = { level: 'danger', why: ['Bisedruck Zürich–Genf +4.8 hPa (stark)'] };
  const south = assessHour(site, good({ bise, biseExposure: 'full' }));
  assert.ok(south.hard.some(h => /Bise: Startplatz im Lee/.test(h)), south.hard.join(' | '));
  const neSite = { ...site, aspects: [45] };
  const ne = assessHour(neSite, good({ dir: 45, bise, biseExposure: 'full' }));
  assert.ok(!ne.hard.some(h => /Bise/.test(h)));
  assert.ok(ne.score <= 70, 'NE ' + ne.score);
  const calm = assessHour(site, good());
  assert.ok(calm.score > south.score + 25, `${calm.score} gegen ${south.score}`);
  // tiefes Tal (halb ausgesetzt) bei Vorsicht: nur ein Hinweis
  const valley = assessHour(site, good({ bise: { level: 'warn', why: ['Bisedruck Zürich–Genf +2.8 hPa'] }, biseExposure: 'half' }));
  assert.ok(valley.reasons.some(r => /Bise in der Region/.test(r)));
  assert.ok(valley.score >= calm.score - 2);
  // Nordrand, Nordost-Hang, nur Vorsicht (wie 22.4.2026): kein «Start» mehr, höchstens «Prüfen»
  const warnNe = assessHour(neSite, good({ dir: 45, bise: { level: 'warn', why: ['Bisedruck Zürich–Genf +2.1 hPa'] }, biseExposure: 'full' }));
  assert.ok(warnNe.score <= 74 && warnNe.reasons.some(r => /Bise von Nordost/.test(r)), 'warn NE ' + warnNe.score);
  assert.equal(biseLevel(2.1, null).level, 'warn');
  assert.equal(biseLevel(1.9, null).level, 'ok');
});

test('Bise: Mitteilung am Vorabend', async () => {
  const { biseNotice } = await import('../lib/notify.js');
  const hours = [8, 9, 10, 11, 12].map(h => ({ h, bise: h >= 10 ? 'danger' : 'warn' }));
  const n = biseNotice({ dates: ['2026-11-01', '2026-11-02'], region: { days: [{ hours: [] }, { hours }] } }, 1);
  assert.match(n.title, /Starke Bise morgen/);
  assert.match(n.body, /Lee/);
});

test('Bise im Bödeli: Messwerte vom 1.11.2026 ergeben Gefahr, ruhiger Tag nicht', () => {
  // 11:20 Uhr am 1.11.2026 (echte Messwerte von Lars' Mac): Interlaken war praktisch nicht fliegbar.
  const bad = regionalFromObs({
    BER: { wind: 18.4, gust: 43.6, dir: 42 }, THU: { wind: 13.3, gust: 30.6, dir: 55 },
    BRZ: { wind: 14.4, gust: 27.4, dir: 126 }, MER: { wind: 19.4, gust: 35.3, dir: 306 },
    INT: { wind: 15.5, gust: 27, dir: 29 }, PLF: { wind: 11.9, gust: 29.9, dir: 50 },
    GRH: { wind: 4.3, gust: 9.4, dir: 266 }
  });
  assert.ok(bad.biseScore >= 70, `biseScore ${bad.biseScore}`);
  assert.ok(bad.reasons.some(r => r.startsWith('Interlaken: Nordwind')));
  // Morgen 10:20 Uhr: Brienz und Meiringen zeigen die Bise schon, bevor sie Interlaken erreicht.
  const early = regionalFromObs({
    BER: { wind: 14, gust: 38.9, dir: 52 }, BRZ: { wind: 22.7, gust: 36.4, dir: 131 },
    MER: { wind: 25.2, gust: 42.1, dir: 326 }, INT: { wind: 3.6, gust: 7.6, dir: 164 }, GRH: { wind: 20.5, dir: 2 }
  });
  assert.ok(early.biseScore >= 70, `früh ${early.biseScore}`);
  // 31.10.: Ostwind in Brienz allein, ohne Bise im Vorland, ist keine Bise.
  const lake = regionalFromObs({ BER: { wind: 8.3, gust: 15.5, dir: 27 }, BRZ: { wind: 20.5, gust: 31.3, dir: 122 }, MER: { wind: 7.6, gust: 19.1, dir: 359 } });
  assert.equal(lake.biseScore, 0);
  // Meiringen Nordwest bei Föhn am Grimsel zählt nicht als Bise.
  const fo = regionalFromObs({ BER: { wind: 12, gust: 20, dir: 40 }, MER: { wind: 25, gust: 40, dir: 330 }, GRH: { wind: 40, dir: 170 } });
  assert.equal(fo.biseScore, 22);
});

test('Wetterbild: Sonne, Wolken, Regen (nur Anzeige)', async () => {
  const { skyHour, skyOf } = await import('../lib/scoring.js');
  assert.equal(skyHour({ cloud: 5 }), 'sun');
  assert.equal(skyHour({ cloud: 35 }), 'few');
  assert.equal(skyHour({ cloud: 65 }), 'part');
  assert.equal(skyHour({ cloud: 95 }), 'cloud');
  assert.equal(skyHour({ cloud: 90, precip: 1.2 }), 'rain');
  assert.equal(skyHour({ cloud: 90, precip: 2, cape: 1200 }), 'storm');
  const fc = { cloud_cover: [10, 20, 30, 90, 90], precipitation: [0, 0, 0, 0, 0.8], cape: [0, 0, 0, 0, 0] };
  assert.equal(skyOf(fc, [0, 1, 2]).k, 'few');
  assert.equal(skyOf(fc, [0, 1, 2, 3, 4]).k, 'shower');
  assert.equal(skyOf(null, [0]), null);
});

test('Bise: schwach ohne Messung im Oberland, voll mit Messung', async () => {
  const { biseLevel } = await import('../lib/scoring.js');
  const weak = biseLevel(2.4, null, 0, 2, false);
  assert.equal(weak.level, 'warn'); assert.equal(weak.weak, true);
  assert.equal(biseLevel(2.4, null, 0, 2, true).weak, false);
  assert.equal(biseLevel(3.2, null, 0, 2, false).weak, false);
  assert.equal(biseLevel(2.4, { speed: 30, dir: 45 }, 0, 2, false).weak, false);
  assert.equal(biseLevel(1.0, null, 47, 2, false).weak, true);
  assert.equal(biseLevel(4.5, null, 0, 2, false).level, 'danger');
  const s = { ...site, aspects: [45] };
  const strong = assessHour(s, good({ dir: 45, bise: { level: 'warn', why: ['x'] }, biseExposure: 'full' }));
  const light = assessHour(s, good({ dir: 45, bise: { level: 'warn', why: ['x'], weak: true }, biseExposure: 'full' }));
  assert.ok(light.score > strong.score);
  assert.ok(strong.cap <= 74);
  assert.ok(light.cap > 74 && light.cap < 80);
});

test('Bise im Oberland gemessen setzt biseOberland', () => {
  const r = regionalFromObs({ BER: { dir: 45, wind: 20, gust: 30 }, BRZ: { dir: 115, wind: 22, gust: 35 } }, {}, {});
  assert.equal(r.biseOberland, true);
  assert.equal(regionalFromObs({ BER: { dir: 45, wind: 20, gust: 30 } }, {}, {}).biseOberland, false);
});

test('Winterfront ohne Gewitterenergie ist Warnung statt K.-o.; mit CAPE oder ausserhalb des Winters bleibt K.-o.', () => {
  const n = 12, lh = Array.from({ length: n }, (_, i) => 8 + i);
  const base = { P: Array.from({ length: n }, (_, i) => 1015 - i * 1.0), T: Array(n).fill(2), D800: Array.from({ length: n }, (_, i) => (i < 6 ? 200 : 290)), S800: Array(n).fill(30), POP: Array(n).fill(0), lh };
  const run = (month, cape) => frontRiskSeries({ ...base, CAPE: Array(n).fill(cape), month: Array(n).fill(month) });
  assert.ok(run(11, 0).some(x => x.level === 'danger'), 'November: K.-o.');
  assert.ok(run(3, 0).some(x => x.level === 'danger'), 'März: K.-o.');
  for (const m of [12, 1, 2]) {
    const w = run(m, 0);
    assert.ok(w.every(x => x.level !== 'danger') && w.some(x => x.level === 'warn' && x.why.some(t => /Winterfront/.test(t))), 'Monat ' + m);
  }
  assert.ok(run(1, 250).some(x => x.level === 'danger'), 'Winter mit Gewitterenergie: K.-o.');
});

// Wolke am Start: Feuchte auf Starthöhe (Druckflächen) statt nur Bodenfeuchte (Saison-Rückblick 2026: Nebelmeer-Tage am Niesen «zu streng»)
import { airAt, RH_IN_CLOUD } from '../lib/scoring.js';
const lv = (rh850, rh800) => [{ z: 1450, temp: 4, rh: rh850 }, { z: 1950, temp: 2, rh: rh800 }, { z: 3000, temp: -6, rh: 40 }];

test('airAt rechnet Temperatur, Feuchte und Taupunkt auf Starthöhe', () => {
  const a = airAt(lv(100, 60), 1700);
  assert.equal(a.t, 3); assert.equal(a.rh, 80);
  assert.ok(a.td < a.t && a.td > -1);
  assert.equal(airAt(lv(100, 60), 900), null);            // unter der untersten Fläche: keine Verlängerung
  assert.equal(airAt([{ z: 1450, temp: 4 }, { z: 1950, temp: 2 }], 1700), null);   // ohne Feuchte
});

test('Nebelmeer unter dem Start: trockene Luft am Start ist kein «Wolke am Startplatz»', () => {
  const fog = { cloudBase: 1600, cloudCover: 80, cloudCoverLow: 80 };
  assert.ok(assessHour(site, good(fog)).hard.some(x => /Wolke/.test(x)));   // ohne Feuchte auf Starthöhe wie bisher
  const dry = assessHour(site, good({ ...fog, launchAir: airAt(lv(45, 30), 1500) }));
  assert.ok(!dry.hard.some(x => /Wolke/.test(x)), dry.hard.join());
  assert.ok(dry.cloudMargin >= 700);
});

test('gesättigte Luft auf Starthöhe ist «Start in der Wolke», auch wenn die Bodenbasis hoch liegt', () => {
  const r = assessHour(site, good({ cloudBase: 3000, cloudCover: 90, cloudCoverLow: 60, launchAir: airAt(lv(98, 97), 1500) }));
  assert.ok(r.launchRh >= RH_IN_CLOUD);
  assert.ok(r.hard.some(x => /Wolke/.test(x)));
  assert.ok(r.score <= 45);
});

test('feuchte, nicht gesättigte Luft (50-95 %) behält die bisherige Regel aus der Bodenbasis', () => {
  const ko = assessHour(site, good({ cloudBase: 1550, cloudCover: 80, cloudCoverLow: 60, launchAir: airAt(lv(80, 70), 1500) }));
  assert.ok(ko.hard.some(x => /Wolke/.test(x)), 'Bergstationen: Modelle zeigen in Wolken oft nur 80 %');
  const res = assessHour(site, good({ cloudBase: 1800, cloudCover: 80, cloudCoverLow: 60, launchAir: airAt(lv(80, 70), 1500) }));
  assert.ok(!res.hard.some(x => /Wolke/.test(x)));
  assert.ok(res.reasons.some(x => /Reserve/.test(x)));
});

test('Fehlende Wind- oder Böendaten: höchstens 79, mit Begründung (keine Windstille annehmen)', () => {
  const ok = assessHour(site, good());
  assert.ok(ok.score >= 80, 'Ausgangslage ' + ok.score);
  const ohneWind = assessHour(site, good({ speed: null, gust: null }));
  assert.ok(ohneWind.score <= 79, 'ohne Wind ' + ohneWind.score);
  assert.ok(ohneWind.reasons.some(r => r.startsWith('Keine Winddaten')));
  const ohneBoeen = assessHour(site, good({ gust: undefined }));
  assert.ok(ohneBoeen.score <= 79, 'ohne Böen ' + ohneBoeen.score);
  assert.ok(ohneBoeen.reasons.some(r => r.startsWith('Keine Böendaten')));
});

test('Winter-Inversion: trockene Luft auf Starthöhe (unter 70 %) und Hochnebel darunter ergeben kein K.-o. «Wolke am Start» (Rückblick Dezember 2026)', () => {
  const inv = assessHour(site, good({ cloudBase: 900, cloudCover: 70, cloudCoverLow: 70, launchAir: airAt(lv(55, 70), 1500) }));
  assert.ok(!inv.hard.some(x => /Wolke/.test(x)), 'Start über dem Hochnebel: ' + inv.hard.join(', '));
  const nass = assessHour(site, good({ cloudBase: 900, cloudCover: 70, cloudCoverLow: 70, launchAir: airAt(lv(97, 70), 1500) }));
  assert.ok(nass.hard.some(x => /Wolke/.test(x)), 'gesättigt bleibt in der Wolke');
});
