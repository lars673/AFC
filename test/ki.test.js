import test from 'node:test';
import assert from 'node:assert/strict';
import { merkmale, IDX, NM, lageVon, lerneBaeume, baeumeWert, lerneLinear, linearWert, vorhersage, anwenden, begruendung, sdiff } from '../lib/ki.js';

const ort = { alt: 2000, ueberTal: 1200, tpi: 150, schutz: [0, 1, 2, 3, 4, 5, 6, 7], hang: { neigung: 30, richtung: 180 } };

test('Merkmale: Richtung, Schutz im Sektor der Windrichtung, Hang im Wind', () => {
  const x = merkmale({ w: 20, g: 35, d: 180, t2: 10 }, { foehn: 5, bise: -1, t700: -2 }, ort, { stunde: 14, tagImJahr: 100 });
  assert.equal(x.length, NM);
  assert.equal(x[IDX.gw], 15);
  assert.equal(x[IDX.schutz], 4);                 // Süd = Sektor 4
  assert.ok(Math.abs(x[IDX.luv] - 1) < 1e-9);     // Südwind auf Südhang: weht hinauf
  assert.equal(x[IDX.stab], -12);
  assert.ok(Number.isNaN(merkmale({}, {}, {}, {})[IDX.w]));
});

test('Lage: Föhn und Bise vor Starkwind, Westwind, Thermik', () => {
  assert.equal(lageVon({ foehn: 4.5, w: 30 }), 'foehn');
  assert.equal(lageVon({ bise: 2, w: 5 }), 'bise');
  assert.equal(lageVon({ w: 10, g: 42 }), 'stark');
  assert.equal(lageVon({ w: 14, d: 260 }), 'west');
  assert.equal(lageVon({ w: 5, sonne: 600 }), 'thermik');
  assert.equal(lageVon({ w: 5 }), 'ruhig');
});

// Künstliche Welt: bei Föhn misst die Station 6 km/h mehr Böen, am Nachmittag 2 mehr, sonst nichts; dazu Rauschen
function welt(n, seed = 7) {
  let s = seed;
  const rnd = () => { s = (s * 1103515245 + 12345) % 2147483648; return s / 2147483648; };
  const X = new Float64Array(n * NM), y = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const foehn = rnd() * 10 - 3, stunde = Math.floor(rnd() * 12) + 8;
    const x = merkmale({ w: rnd() * 30, g: rnd() * 50, d: rnd() * 360, t2: 10 }, { foehn: i % 50 === 0 ? NaN : foehn, bise: 0 }, ort, { stunde, tagImJahr: 100 });
    X.set(x, i * NM);
    y[i] = (foehn >= 4 ? 6 : 0) + (stunde >= 13 ? 2 : 0) + (rnd() - 0.5) * 2;
  }
  return { X, y, n };
}

test('Bäume lernen die Föhn-Stufe und hören beim Prüfteil rechtzeitig auf', () => {
  const tr = welt(6000), va = welt(2000, 99);
  const m = lerneBaeume(tr.X, tr.y, tr.n, { valX: va.X, valY: va.y, valN: va.n, baeume: 200 });
  assert.ok(m.baeume.length > 10 && m.baeume.length <= 200);
  const at = (foehn, stunde) => baeumeWert(m, merkmale({ w: 15, g: 25, d: 200, t2: 10 }, { foehn, bise: 0 }, ort, { stunde, tagImJahr: 100 }));
  assert.ok(Math.abs(at(7, 10) - 6) < 1, `Föhn Vormittag ${at(7, 10)}`);
  assert.ok(Math.abs(at(0, 10)) < 1, `ruhig ${at(0, 10)}`);
  assert.ok(Math.abs(at(0, 15) - 2) < 1, `Nachmittag ${at(0, 15)}`);
  assert.ok(Number.isFinite(at(NaN, 15)));            // fehlender Wert geht einen festen Weg
  // Begründung: Föhnlage ist der grösste Beitrag, Summe stimmt
  const r = baeumeWert(m, merkmale({ w: 15, g: 25, d: 200, t2: 10 }, { foehn: 7, bise: 0 }, ort, { stunde: 10, tagImJahr: 100 }), true);
  assert.equal(begruendung(r.grund)[0].name, 'Föhnlage');
});

test('Quantil-Bäume: rund 80 % der Fälle unter dem oberen Wert', () => {
  const tr = welt(6000), te = welt(3000, 5);
  const m = lerneBaeume(tr.X, tr.y, tr.n, { loss: 'quantil', tau: 0.8, baeume: 150 });
  let unter = 0;
  for (let i = 0; i < te.n; i++) if (te.y[i] <= baeumeWert(m, te.X.subarray(i * NM, (i + 1) * NM))) unter++;
  const q = unter / te.n;
  assert.ok(q > 0.72 && q < 0.88, `Anteil ${q}`);
});

test('Lineare Statistik je Lage findet den Zusammenhang', () => {
  const tr = welt(5000);
  const lagen = Array.from({ length: tr.n }, (_, i) => (tr.X[i * NM + IDX.foehn] >= 4 ? 'foehn' : 'ruhig'));
  const m = lerneLinear(tr.X, tr.y, tr.n, lagen);
  assert.ok(m.foehn && m.ruhig && m.alle);
  const x = merkmale({ w: 15, g: 25, d: 200, t2: 10 }, { foehn: 7, bise: 0 }, ort, { stunde: 10, tagImJahr: 100 });
  assert.ok(Math.abs(linearWert(m, x, 'foehn') - 6) < 1.2, String(linearWert(m, x, 'foehn')));
});

test('Sicher anwenden: höher immer, tiefer nur belegt, nie bei Föhn, Bise, Starkwind oder Warnung', () => {
  const b = { w: 20, g: 30, d: 270 };
  const hoch = anwenden(b, { dw: 4, dg: 30, dg80: 10, dd: 60 }, { lage: 'west' });
  assert.equal(hoch.w, 24); assert.equal(hoch.g, 45);   // Böen höchstens +15
  assert.equal(hoch.d, 310);                              // Richtung höchstens ±40°
  const tief = { dw: -6, dg: -8, dg80: -2, dd: 0 };
  assert.deepEqual([anwenden(b, tief, { lage: 'west' }).w, anwenden(b, tief, { lage: 'west' }).g], [20, 30]);       // nicht belegt
  const ok = anwenden(b, tief, { lage: 'west', tieferErlaubt: { west: true } });
  assert.equal(ok.w, 17); assert.equal(ok.g, 27); assert.equal(ok.tiefer, true);
  assert.equal(ok.gWarn, 30);                             // Warnungen rechnen nie mit weniger als der Prognose
  for (const lage of ['foehn', 'bise', 'stark']) assert.equal(anwenden(b, tief, { lage, tieferErlaubt: { [lage]: true } }).g, 30);
  assert.equal(anwenden(b, tief, { lage: 'west', warnung: true, tieferErlaubt: { west: true } }).g, 30);
  assert.equal(anwenden({ w: 5, g: 10, d: 90 }, { dd: 30 }, {}).d, 90);   // Richtung erst ab 8 km/h
  assert.equal(anwenden(b, { dg: 2, dg80: 9 }, {}).gWarn, 39);
  assert.equal(anwenden(b, null, {}).g, 30);
});

test('Vorhersage mit Gründen und Richtungsdifferenz', () => {
  const tr = welt(4000);
  const m = { art: 'baeume', ziele: { dg: lerneBaeume(tr.X, tr.y, tr.n, { baeume: 60 }) } };
  const x = merkmale({ w: 15, g: 25, d: 200, t2: 10 }, { foehn: 7, bise: 0 }, ort, { stunde: 10, tagImJahr: 100 });
  const v = vorhersage(m, x, 'foehn', true);
  assert.ok(v.dg > 4 && v.gruende.dg);
  assert.match(begruendung(v.gruende.dg)[0].text, /^Föhnlage \+\d+ km\/h$/);
  assert.equal(sdiff(10, 350), 20); assert.equal(sdiff(350, 10), -20);
});

import { pruefe, urteil, tieferBelegen, lernenNachspielen, heuteAnwenden, jahreszeit, ortsart, gemessen } from '../lib/ki-pruefung.js';

const probe = (obs, v, extra = {}) => ({ ort: 'X', ortsart: 'Kamm', jahreszeit: 'Winter', lage: gemessen({ w: obs.w, g: obs.g }), obs, v, ...extra });

test('Prüfstand: Fehler, verpasste Gefahrenstunden und Urteil', () => {
  const p = [
    probe({ w: 20, g: 45, d: 270 }, { heute: { w: 15, g: 35, d: 250 }, ki: { w: 19, g: 42, d: 265, gWarn: 44 } }),
    probe({ w: 10, g: 20, d: 90 }, { heute: { w: 12, g: 25, d: 80 }, ki: { w: 10, g: 21, d: 85, gWarn: 24 } })
  ];
  const e = pruefe(p);
  assert.equal(e.alle.heute.verpasst, 1); assert.equal(e.alle.ki.verpasst, 0); assert.equal(e.alle.ki.gefahr, 1);
  assert.equal(e.alle.heute.boeen, 7.5); assert.equal(e.alle.ki.boeen, 2);
  assert.equal(e.alle.ki.richtung, 5);
  assert.ok(e['Lage|Starkwind gemessen']);
  assert.equal(urteil(e).urteil, 'besser');
  // Verpasst die KI in einer Gruppe mehr, ist sie gefährlicher, auch wenn sie im Mittel besser trifft
  p[0].v.ki.gWarn = 39; p[0].v.ki.g = 39; p[0].v.heute.g = 41;
  const u = urteil(pruefe(p));
  assert.equal(u.urteil, 'gefährlicher'); assert.ok(u.schlimmer.some(s => s.startsWith('alle')));
});

test('Senken nur in Lagen, in denen es belegt ist, nie bei Föhn', () => {
  const ps = [];
  for (let i = 0; i < 600; i++) ps.push({ ...probe({ w: 10, g: 20 }, { heute: { w: 10, g: 26 }, 'ki-frei': { w: 10, g: 21 } }), lageKi: 'thermik' });
  for (let i = 0; i < 600; i++) ps.push({ ...probe({ w: 10, g: 20 }, { heute: { w: 10, g: 26 }, 'ki-frei': { w: 10, g: 21 } }), lageKi: 'foehn' });
  for (let i = 0; i < 600; i++) ps.push({ ...probe({ w: 10, g: 42 }, { heute: { w: 10, g: 44 }, 'ki-frei': { w: 10, g: 38 } }), lageKi: 'west' });
  const t = tieferBelegen(ps);
  assert.equal(t.thermik, true); assert.equal(t.foehn, false); assert.equal(t.west, false);
});

test('Heute nachgespielt: Bergstation hebt Böen nach 30 Tagen Lernen, Talstation Wind', () => {
  const T0 = Date.parse('2026-06-01T00:00:00Z'), rows = [];
  for (let d = 0; d < 20; d++) for (const h of [9, 10, 11, 12, 13, 14, 15, 16, 17]) {
    const ms = T0 + d * 86400000 + (h - 2) * 3600000;
    rows.push({ code: 'BERG', ms, hour: h, pw: 15, pg: 25, pd: 270, ow: 16, og: 35 });
  }
  const l = lernenNachspielen(rows, T0 + 15 * 86400000, T0 + 16 * 86400000);
  const lb = l.get(`BERG|${(T0 + 16 * 86400000) / 86400000}`);
  assert.ok(lb && lb.mode !== 'none');
  const r = heuteAnwenden({ w: 15, g: 25, d: 270 }, lb, { alt: 2000, hour: 14 });
  assert.ok(r.g > 29 && r.g <= 35, String(r.g));
  assert.equal(heuteAnwenden({ w: 15, g: 25, d: 270 }, lb, { alt: 1300, hour: 14 }).g, 25);
  assert.equal(jahreszeit(Date.parse('2026-01-10T12:00:00Z')), 'Winter');
  assert.equal(ortsart({ tpi: 120, ueberTal: 900 }), 'Kamm'); assert.equal(ortsart({ tpi: -20, ueberTal: 50 }), 'Tal');
});

import { archivZeilen, kiStunde, kiVergleich, druckBei, KI_MIN_TAGE } from '../lib/ki-betrieb.js';

test('Archiv: Prognosen 3 und 24 Stunden voraus mit Föhn- und Bisedruck', () => {
  const now = Date.parse('2026-12-24T07:20:00Z'), t = Array.from({ length: 40 }, (_, k) => Date.parse('2026-12-24T00:00:00Z') + k * 3600000);
  const reihe = v => t.map(() => v);
  const st = { INT: { t, wind_speed_10m: reihe(10), wind_gusts_10m: reihe(20), wind_direction_10m: reihe(250), temperature_2m: reihe(2), shortwave_radiation: reihe(100), cloud_cover: reihe(30) } };
  const grad = { LUG: { t, pressure_msl: reihe(1020) }, KLO: { t, pressure_msl: reihe(1014) }, GVE: { t, pressure_msl: reihe(1013) } };
  const rows = archivZeilen(st, grad, () => ({ t, temperature_700hPa: reihe(-6), wind_speed_850hPa: reihe(30) }), now);
  assert.equal(rows.filter(r => r[2] === 3).length, 5);       // 1 bis 6 h voraus (volle Stunden)
  assert.equal(rows.filter(r => r[2] === 24).length, 8);      // 18 bis 30 h voraus, nur 7 bis 20 Uhr Ortszeit
  const r = rows[0];
  assert.deepEqual([r[0], r[4], r[5], r[6], r[10], r[11], r[12], r[13]], ['INT', 10, 20, 250, 6, 1, -6, 30]);
  assert.equal(druckBei(grad, t[3]).foehn, 6);
});

test('Betrieb: KI je Stunde und täglicher Vergleich, erst nach 14 Tagen ein Urteil', () => {
  const tr = welt(3000);
  const modell = { art: 'baeume', tieferErlaubt: {}, ziele: { dg: lerneBaeume(tr.X, tr.y, tr.n, { baeume: 40 }) } };
  const t = [Date.parse('2026-12-24T12:00:00Z')];
  const s = { t, wind_speed_10m: [15], wind_gusts_10m: [25], wind_direction_10m: [200], temperature_2m: [10] };
  const r = kiStunde(modell, s, 0, ort, { foehn: 7, bise: 0 }, t[0]);
  assert.equal(r.lage, 'foehn'); assert.ok(r.ki.g > 29, String(r.ki.g));
  assert.equal(kiStunde(null, s, 0, ort, {}, t[0]), null);
  const rows = [];
  for (let d = 0; d < 16; d++) rows.push({ code: 'INT', target: new Date(Date.parse('2026-12-01T12:00:00Z') + d * 86400000).toISOString(), w: 10, g: 20, d: 200, hw: 10, hg: 22, kw: 11, kg: 24, kd: 210, kgw: 26, ow: 11, og: 25, od: 215 });
  assert.equal(kiVergleich(rows.slice(0, KI_MIN_TAGE - 1)).urteil, 'sammelt');
  const v = kiVergleich(rows);
  assert.equal(v.tage, 16); assert.equal(v.urteil, 'besser'); assert.equal(v.alle.ki.boeen, 1);
});

import { nieTieferAlsHeute } from '../lib/ki-pruefung.js';

test('Nie weniger als heute: nur belegtes Senken zählt, und nie unter eine Grenze, die heute gilt', () => {
  const heute = { w: 18, g: 33, d: 200, gWarn: 33 };
  assert.deepEqual(nieTieferAlsHeute({ w: 15, g: 28, d: 210, gWarn: 30, dw: 0, dg: 0 }, heute), { w: 18, g: 33, d: 210, gWarn: 33 });
  assert.equal(nieTieferAlsHeute({ w: 20, g: 36, d: 210, gWarn: 40, dw: 5, dg: 8 }, heute).g, 36);
  const tief = nieTieferAlsHeute({ w: 15, g: 28, d: 210, gWarn: 31, dw: 0, dg: -3 }, heute);
  assert.deepEqual([tief.w, tief.g, tief.gWarn], [18, 28, 33]);                    // Böen belegt tiefer, Wind und Warnwert nicht
  for (const g of [34, 40, 46]) {                                                    // Grenze jeder Stufe bleibt stehen
    const h = { ...heute, g, gWarn: g }, ki = { w: 18, g: g - 3, d: 210, gWarn: g, dw: 0, dg: -3 };
    assert.equal(nieTieferAlsHeute(ki, h).g, g);
    assert.equal(nieTieferAlsHeute(ki, h, { ohneGrenze: true }).g, g - 3);
  }
  assert.equal(nieTieferAlsHeute({ w: 27, g: 40, d: 1, gWarn: 40, dw: -3, dg: 0 }, { w: 30, g: 33, gWarn: 33 }).w, 27);   // Böen warnen weiter
  assert.equal(nieTieferAlsHeute({ w: 27, g: 32, d: 1, gWarn: 33, dw: -3, dg: 0 }, { w: 30, g: 33, gWarn: 33 }).w, 30);
});

test('Prüfung zählt angezeigte Werte, Windgrenzen und alle drei Stufen', () => {
  const e = pruefe([
    probe({ w: 36, g: 38 }, { heute: { w: 36, g: 37 }, ki: { w: 33, g: 37, gWarn: 50 } }),          // nur der Wind ist über der Grenze
    probe({ w: 10, g: 35 }, { heute: { w: 10, g: 34 }, ki: { w: 10, g: 33, gWarn: 45 } })           // nur Vorsichtig betroffen
  ]);
  assert.equal(e.alle.heute.verpasst, 0); assert.equal(e.alle.ki.verpasst, 1); assert.equal(e.alle.ki.verpasstWarn, 0);
  assert.deepEqual(e.alle.ki.verpasstStufen, [1, 1, 0]);
  assert.equal(urteil(e).urteil, 'gefährlicher');
  // Viel mehr Fehlalarme sind kein Gewinn, auch wenn die Böen im Mittel besser passen
  const ps = Array.from({ length: 100 }, (_, i) => probe({ w: 10, g: i < 5 ? 39 : 30 }, { heute: { w: 10, g: 25 }, ki: { w: 10, g: i < 5 ? 41 : 30 } }));
  assert.equal(urteil(pruefe(ps)).urteil, 'strenger');
});

test('Senken gilt nicht als belegt, wenn Böen öfter stark unterschätzt werden', () => {
  const ps = Array.from({ length: 600 }, (_, i) => ({ ...probe({ w: 10, g: i % 20 ? 20 : 33 }, { heute: { w: 10, g: 26 }, 'ki-frei': { w: 10, g: 22 } }), lageKi: 'thermik' }));
  assert.equal(tieferBelegen(ps).thermik, false);
});

test('KI: Lernen auf mehreren Kernen gibt dasselbe wie nacheinander, auch bei mehr Aufträgen als Kernen', async () => {
  const { lerneBaeume: verteilt, geteilt, KERNE } = await import('../tools/ki/kerne.mjs');
  const { lerneBaeume, NM } = await import('../lib/ki.js');
  const n = 600, X = geteilt(Float32Array, n * NM), y = geteilt(Float64Array, n);
  for (let i = 0; i < n * NM; i++) X[i] = i % 17 ? (i * 7919) % 101 : NaN;
  for (let i = 0; i < n; i++) y[i] = (X[i * NM + 1] || 0) / 5 + (i % 7);
  const auftraege = Array.from({ length: KERNE * 2 + 1 }, (_, k) => ({ baeume: 5, minBlatt: 20, seed: k + 1, loss: k % 2 ? 'quantil' : 'l2' }));
  const r = await Promise.all(auftraege.map(o => verteilt(X, y, n, o)));
  assert.ok(r[0].baeume.length);
  auftraege.forEach((o, k) => assert.deepEqual(r[k], structuredClone(lerneBaeume(X, y, n, o))));
});

test('Ähnliche Tage: findet die nächsten Tage, nur vor dem Stichtag, und braucht genug Messungen', async () => {
  const { aehnlicheTage, medianVon, tagMerkmale, TAG_NF } = await import('../lib/ki-aehnlich.js');
  const tage = 100, F = new Float32Array(tage * TAG_NF).fill(NaN);
  for (let t = 0; t < tage; t++) if (t !== 50) F.fill(t, t * TAG_NF, (t + 1) * TAG_NF);
  const x = new Array(TAG_NF).fill(49.9);
  assert.deepEqual(aehnlicheTage(F, x, tage, 3), [49, 51, 48], 'Tag 50 fehlt');
  assert.deepEqual(aehnlicheTage(F, x, 45, 3), [44, 43, 42], 'nie Tage ab dem Stichtag');
  assert.equal(medianVon(Array(19).fill(10)), null);
  assert.equal(medianVon([...Array(20).fill(10), null, NaN]), 10);
  const m = { lug: 1020, klo: 1015, gve: 1014, lug6: 1019, klo6: 1016, gve6: 1015, klo12: 1017, jun: { w: 40, d: 180 }, gue: { w: 30, d: 170 }, g: 12 };
  assert.equal(tagMerkmale(m, 0).length, TAG_NF);
  assert.equal(tagMerkmale(m, 0)[0], 10, 'Föhndruck 5 hPa, doppelt gewichtet');
  assert.equal(tagMerkmale({ ...m, klo: null }, 0), null);
  assert.equal(tagMerkmale({ ...m, jun: { w: 40, d: null } }, 0), null);
});

test('Ähnliche Tage: Mischung senkt bei Föhn, Bise und Starkwind nie unter heute', async () => {
  const { mischeBoeen } = await import('../lib/ki-aehnlich.js');
  const p = { ki: 50, aehnlich: 30, heute: 48, w: 20 };
  assert.equal(mischeBoeen(p, { anteil: 0.5, zuschlag: 2 }), 42);
  assert.equal(mischeBoeen(p, { anteil: 0.5, zuschlag: 2, nieTiefer: true }), 48);
  assert.equal(mischeBoeen({ ...p, aehnlich: null }, { anteil: 0.5 }), 48, 'ohne ähnliche Tage gilt heute');
  assert.equal(mischeBoeen({ ...p, w: 60 }, { anteil: 0.5 }), 60, 'nie unter dem Mittelwind');
});
