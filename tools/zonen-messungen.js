#!/usr/bin/env node
// Messungen hinter den Föhn- und Bisegrenzen der Wetterzonen (lib/wetterzonen.js).
//
//   node tools/zonen-messungen.js                 alle Zonen
//   node tools/zonen-messungen.js rheintal gr     nur diese
//   node tools/zonen-messungen.js --talwind       schreibt lib/talwind.json: wie oft der Talwind an jeder Station stark wird
//   node tools/zonen-messungen.js --passwind      schreibt lib/passwind.json: wo nach ruhigem Morgen am Berg oft Starkwind folgt
//
// Lädt die Stundenwerte der MeteoSchweiz ab 2020 für die Stationen der Zonen (data.geo.admin.ch, frei mit Quellenangabe)
// und zählt je Druckunterschied, an welchem Anteil der Tage der Föhn oder die Bise zwischen 8 und 15 Uhr UTC an
// mindestens zwei Stunden wehte. Föhn: Föhnindex 2 mit Böen ab 30 km/h. Bise: Böen ab 35 km/h aus
// Nord bis Ost. Dazu der regelmässige Talwind an schönen Sommernachmittagen.
import { writeFile } from 'node:fs/promises';
import { ZONEN } from '../lib/wetterzonen.js';
import { zurichParts } from '../lib/util.js';

const VARS = { wind: 'fu3010h0', gust: 'fu3010h1', dir: 'dkl010h0', rain: 'rre150h0', qff: 'pp0qffh0', foehn: 'wcc006h0' };
const T0 = Date.UTC(2020, 0, 1), H = 3600000, N = Math.ceil((Date.now() - T0) / H / 24) * 24;
const BE = { id: 'be', name: 'Berner Oberland (Massstab)', foehnSt: ['ABO', 'INT', 'MER'], biseSt: ['INT', 'THU'], sued: [4, 8], nord: null, bise: 'full' };

async function station(code) {
  const c = code.toLowerCase(), out = Object.fromEntries(Object.keys(VARS).map(k => [k, new Float32Array(N).fill(NaN)]));
  let da = false;
  for (const teil of ['historical_2020-2029', 'recent']) {
    const r = await fetch(`https://data.geo.admin.ch/ch.meteoschweiz.ogd-smn/${c}/ogd-smn_${c}_h_${teil}.csv`);
    if (!r.ok) continue;
    const [kopf, ...zeilen] = (await r.text()).split('\n').map(l => l.trim().split(';'));
    const spalte = Object.entries(VARS).map(([k, v]) => [out[k], kopf.indexOf(v)]).filter(([, i]) => i >= 0);
    for (const z of zeilen) {
      const m = /^(\d\d)\.(\d\d)\.(\d{4}) (\d\d)/.exec(z[1] || '');
      const i = m ? (Date.UTC(+m[3], +m[2] - 1, +m[1], +m[4]) - T0) / H : -1;
      if (i < 0 || i >= N) continue;
      for (const [a, j] of spalte) if (z[j]) a[i] = Number(z[j]);
      da = true;
    }
  }
  return da ? out : null;
}
const laden = new Map();
const S = async code => { if (!laden.has(code)) laden.set(code, station(code)); return laden.get(code); };

/** Anteil der Tage mit mindestens zwei Treffern je Klasse des betragsgrössten Druckunterschieds zwischen 8 und 15 UTC. */
function jeKlasse(grenzen, druck, treffer, hatWert) {
  const n = grenzen.slice(1).map(() => 0), k = grenzen.slice(1).map(() => 0);
  for (let d = 0; d + 24 <= N; d += 24) {
    let x = NaN, h2 = 0, ok = false;
    for (let h = d + 8; h <= d + 15; h++) {
      const p = druck(h);
      if (!Number.isNaN(p) && !(Math.abs(p) <= Math.abs(x))) x = p;
      if (hatWert(h)) ok = true;
      if (treffer(h)) h2++;
    }
    if (Number.isNaN(x) || !ok) continue;
    const i = grenzen.findIndex((g, j) => x >= g && x < grenzen[j + 1]);
    n[i]++; if (h2 >= 2) k[i]++;
  }
  return n.map((m, i) => ({ von: grenzen[i], bis: grenzen[i + 1], tage: m, anteil: m ? Math.round(k[i] / m * 100) : null }));
}
const zeile = r => r.filter(x => x.tage).map(x => `${x.von === -99 ? '<' + x.bis : x.bis === 99 ? '≥' + x.von : x.von + '..' + x.bis}: ${x.anteil} % (${x.tage})`).join('  ');

/**
 * Talwind-Tabelle für lib/talwind.js aus 2020 bis 2025 (2026 bleibt draussen, damit der Rückblick-Test unabhängig ist).
 * Gezählt werden trockene Tage ohne Föhn- und Biselage. tag: Anteil Tage je Monat mit Böen ab 45 oder Wind ab 30 km/h
 * zwischen 10 und 16 Uhr (so misst der Rückblick-Test einen schlechten Tag). std: Anteil Tage mit Böen ab 37 km/h je
 * Stunde von 8 bis 20 Uhr. Nachbarmonate zählen halb mit, damit einzelne Tage wenig ausmachen.
 */
async function talwind(lug, klo, gve) {
  const text = await (await fetch('https://data.geo.admin.ch/ch.meteoschweiz.ogd-smn/ogd-smn_meta_stations.csv')).arrayBuffer().then(b => new TextDecoder('latin1').decode(b));
  const meta = text.split('\n').slice(1).filter(Boolean).map(l => l.split(';')).map(r => ({ code: r[0], name: r[1], alt: +r[10], lat: +r[14], lon: +r[15] })).filter(m => m.alt <= 2000);
  const ende = (Date.UTC(2026, 0, 1) - T0) / H, out = {}, teil = [...meta];
  const glatt = a => a.map((_, m) => [[(m + 11) % 12, 1], [m, 2], [(m + 1) % 12, 1]].reduce((t, [k, w]) => [t[0] + w * a[k][0], t[1] + w * a[k][1]], [0, 0])).map(([n, k]) => (n ? Math.round(k / n * 100) : 0));
  await Promise.all(Array.from({ length: 6 }, async () => {
    for (let m; (m = teil.shift());) {
      const s = await station(m.code);
      if (!s) continue;
      const tag = Array.from({ length: 12 }, () => [0, 0]), std = Array.from({ length: 13 }, () => Array.from({ length: 12 }, () => [0, 0]));
      let tage = 0;
      for (let d = 0; d + 24 <= ende; d += 24) {
        const p0 = zurichParts(T0 + (d + 12) * H), o = p0.hour - 12, mo = Number(p0.date.slice(5, 7)) - 1;
        let ok = 0, schlecht = false, regen = 0, lage = 0;
        for (let h = d + 10 - o; h <= d + 16 - o; h++) {
          if (!Number.isNaN(s.gust[h])) ok++;
          if (s.gust[h] >= 45 || s.wind[h] >= 30) schlecht = true;
          regen += s.rain[h] || 0;
          lage = Math.max(lage, Math.abs(lug[h] - klo[h]) / 4 || 0, Math.abs(klo[h] - gve[h]) / 3 || 0);
        }
        if (ok < 6 || regen > 0 || lage >= 1) continue;
        tage++; tag[mo][0]++; if (schlecht) tag[mo][1]++;
        for (let k = 0; k < 13; k++) { const x = s.gust[d + 8 + k - o]; if (!Number.isNaN(x)) { std[k][mo][0]++; if (x >= 37) std[k][mo][1]++; } }
      }
      if (tage < 300) continue;
      const g = std.map(glatt);   // [Stunde][Monat]
      out[m.code] = { name: m.name, lat: m.lat, lon: m.lon, alt: m.alt, tage, tag: glatt(tag), ...(Math.max(...g.flat()) >= 20 ? { std: Array.from({ length: 12 }, (_, mo) => g.map(x => x[mo])) } : {}) };
    }
  }));
  const zeilen = Object.keys(out).sort().map(c => `  ${JSON.stringify(c)}: ${JSON.stringify(out[c])}`);
  await writeFile(new URL('../lib/talwind.json', import.meta.url), `{\n${zeilen.join(',\n')}\n}\n`);
  console.log(`lib/talwind.json: ${zeilen.length} Stationen`);
}

/**
 * Passwind-Tabelle für lib/talwind.js aus 2020 bis 2025: Stationen ab 1000 m. Gezählt werden trockene Tage ohne Föhn-
 * und Biselage mit ruhigem Morgen (Böen unter 25 km/h). tag: an wie vielen davon (Prozent je Monat) wehten zwischen 10 und
 * 17 Uhr Böen ab 40 oder Wind ab 28 km/h, ab: erste Stunde, in der das an jedem fünften dieser Tage so ist. So bleibt
 * der grossräumige Wind draussen, den die Prognose kennt. Nachbarmonate zählen halb mit. Monate mit weniger als rund 20 solchen Tagen zählen nicht.
 */
async function passwind(lug, klo, gve) {
  const text = await (await fetch('https://data.geo.admin.ch/ch.meteoschweiz.ogd-smn/ogd-smn_meta_stations.csv')).arrayBuffer().then(b => new TextDecoder('latin1').decode(b));
  const teil = text.split('\n').slice(1).filter(Boolean).map(l => l.split(';')).map(r => ({ code: r[0], name: r[1], alt: +r[10], lat: +r[14], lon: +r[15] })).filter(m => m.alt >= 1000);
  const ende = (Date.UTC(2026, 0, 1) - T0) / H, out = {};
  await Promise.all(Array.from({ length: 6 }, async () => {
    for (let m; (m = teil.shift());) {
      const s = await station(m.code);
      if (!s) continue;
      const mon = Array.from({ length: 12 }, () => ({ n: 0, k: 0, std: Array(8).fill(0) }));
      for (let d = 0; d + 24 <= ende; d += 24) {
        const p0 = zurichParts(T0 + (d + 12) * H), o = p0.hour - 12, M = mon[Number(p0.date.slice(5, 7)) - 1];
        let ok = 0, regen = 0, lage = 0, frueh = 0, fn = 0;
        const stark = [];
        for (let h = d + 7 - o; h <= d + 9 - o; h++) if (!Number.isNaN(s.gust[h])) { fn++; frueh = Math.max(frueh, s.gust[h]); }
        for (let k = 0; k < 8; k++) {
          const h = d + 10 + k - o;
          if (!Number.isNaN(s.gust[h])) ok++;
          stark.push(s.gust[h] >= 40 || s.wind[h] >= 28);
          regen += s.rain[h] || 0;
          lage = Math.max(lage, Math.abs(lug[h] - klo[h]) / 4 || 0, Math.abs(klo[h] - gve[h]) / 3 || 0);
        }
        if (ok < 7 || fn < 2 || regen > 0 || lage >= 1 || frueh >= 25) continue;
        M.n++; if (stark.some(Boolean)) M.k++; stark.forEach((x, k) => { if (x) M.std[k]++; });
      }
      const glatt = mon.map((_, i) => [[(i + 11) % 12, 1], [i, 2], [(i + 1) % 12, 1]].reduce((t, [j, w]) => ({ n: t.n + w * mon[j].n, k: t.k + w * mon[j].k, std: t.std.map((y, q) => y + w * mon[j].std[q]) }), { n: 0, k: 0, std: Array(8).fill(0) }));
      const tag = glatt.map(x => (x.n >= 80 ? Math.round(x.k / x.n * 100) : 0));
      if (Math.max(...tag) < 25) continue;
      out[m.code] = { name: m.name, lat: m.lat, lon: m.lon, alt: m.alt, tag, ab: glatt.map((x, i) => { const k = tag[i] ? x.std.findIndex(y => y / x.n >= 0.2) : -1; return k < 0 ? null : k + 10; }) };
    }
  }));
  const zeilen = Object.keys(out).sort().map(c => `  ${JSON.stringify(c)}: ${JSON.stringify(out[c])}`);
  await writeFile(new URL('../lib/passwind.json', import.meta.url), `{\n${zeilen.join(',\n')}\n}\n`);
  console.log(`lib/passwind.json: ${zeilen.length} Stationen`);
}

const wahl = process.argv.slice(2), [lug, klo, gve] = (await Promise.all(['LUG', 'KLO', 'GVE'].map(S))).map(s => s.qff);
if (wahl.includes('--passwind')) { await passwind(lug, klo, gve); process.exit(0); }
if (wahl.includes('--talwind')) { await talwind(lug, klo, gve); process.exit(0); }
for (const z of [BE, ...ZONEN].filter(z => !wahl.length || wahl.includes(z.id))) {
  console.log(`\n${z.name}: Föhn ab ${z.sued ? z.sued.join('/') + ' hPa Süd' : z.nord ? z.nord.join('/') + ' hPa Nord' : 'keine Grenze'}, Bise ${z.bise}`);
  const F = (await Promise.all(z.foehnSt.map(S))).filter(Boolean), B = (await Promise.all(z.biseSt.map(S))).filter(Boolean);
  if (F.length) console.log('  Föhn je LUG−KLO  ', zeile(jeKlasse([-99, -8, -6, -4, -3, -2.5, -2, -1.5, -1, 0, 1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 99], h => lug[h] - klo[h], h => F.some(s => s.foehn[h] >= 2 && s.gust[h] >= 30), h => F.some(s => !Number.isNaN(s.foehn[h])))));
  if (B.length) console.log('  Bise je KLO−GVE  ', zeile(jeKlasse([-99, 0, 1, 2, 3, 4, 6, 99], h => klo[h] - gve[h], h => B.some(s => s.gust[h] >= 35 && s.dir[h] >= 0 && s.dir[h] <= 100), h => B.some(s => !Number.isNaN(s.gust[h])))));
  for (const [i, c] of z.foehnSt.entries()) {
    const s = await S(c);
    let n = 0, stark = 0;
    for (let h = 0; s && h < N; h++) {
      const d = new Date(T0 + h * H), mo = d.getUTCMonth(), u = d.getUTCHours();
      if (mo < 3 || mo > 8 || u < 12 || u > 15 || !(Math.abs(lug[h] - klo[h]) < 4 && Math.abs(klo[h] - gve[h]) < 3) || s.rain[h] > 0 || Number.isNaN(s.gust[h])) continue;
      n++; if (s.gust[h] >= 37) stark++;
    }
    if (n > 500) console.log(`  ${i ? '                 ' : 'Talwind April–Sept'} ${c}: an ${Math.round(stark / n * 100)} % der schönen Nachmittagsstunden Böen ab 37 km/h`);
  }
}
