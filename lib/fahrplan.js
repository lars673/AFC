// Betriebszeiten der Bergbahnen aus dem offiziellen Schweizer Fahrplan (GTFS von opentransportdata.swiss, freie Nutzung
// mit Quellenangabe), Höhe der Stationen aus dem Haltestellenverzeichnis des BAV. Nur ein Hinweis, zählt NIE zum Score.
//
// Je Bergstation und Tag: fährt eine Bahn hinauf, und wann zuletzt (auch die Sektionen darunter zählen).
// Gerechnet wird in einem eigenen Prozess (tools/fahrplan.mjs), weil der ganze Fahrplan entpackt 2 GB gross ist.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import readline from 'node:readline';
import zlib from 'node:zlib';

const DAY = 86400000;
const BAHNEN = new Set(['1300', '1303', '1400', '116']);   // Seilbahn, Sesselbahn, Standseilbahn, Zahnradbahn
const tagNr = d => Date.parse(d + 'T12:00:00Z') / DAY;
const tagVon = (von, i) => new Date((tagNr(von) + i) * DAY).toISOString().slice(0, 10);
const iso = s => `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`;
const min = t => +t.slice(0, 2) * 60 + +t.slice(3, 5);
const zeit = m => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

/** Fahrplanjahr eines Tages: der neue Fahrplan gilt ab dem zweiten Sonntag im Dezember. */
export function fahrplanJahr(date) {
  const y = +date.slice(0, 4), wt = new Date(`${y}-12-01T12:00:00Z`).getUTCDay();
  return y + (date >= `${y}-12-${String(1 + ((7 - wt) % 7) + 7).padStart(2, '0')}` ? 1 : 0);
}

/** Eine CSV-Zeile in Felder (mit oder ohne Anführungszeichen). */
export function csv(line) {
  const out = [];
  for (let i = 0; i <= line.length;) {
    if (line[i] === '"') {
      let v = '', j = i + 1;
      for (;;) { const k = line.indexOf('"', j); if (k < 0) { v += line.slice(j); j = line.length; break; } v += line.slice(j, k); if (line[k + 1] === '"') { v += '"'; j = k + 2; } else { j = k + 1; break; } }
      out.push(v); i = j + 1;
    } else { const k = line.indexOf(',', i); out.push(line.slice(i, k < 0 ? undefined : k)); if (k < 0) break; i = k + 1; }
  }
  return out;
}

/** Dateien in einem ZIP auf der Platte: { name: { von, gross, methode } }, ohne es ganz zu laden. */
async function zipVerzeichnis(file) {
  const h = await fsp.open(file);
  try {
    const { size } = await h.stat(), lese = async (pos, n) => { const b = Buffer.alloc(n); await h.read(b, 0, n, pos); return b; };
    const ende = await lese(Math.max(0, size - 65557), Math.min(size, 65557)), e = ende.lastIndexOf(Buffer.from('PK\x05\x06', 'latin1'));
    if (e < 0) throw new Error('kein ZIP');
    let dirVon = ende.readUInt32LE(e + 16), dirLang = ende.readUInt32LE(e + 12);
    if (dirVon === 0xffffffff || dirLang === 0xffffffff) {   // ZIP64: die echten Werte stehen im Zusatz davor
      const z = ende.lastIndexOf(Buffer.from('PK\x06\x07', 'latin1'), e);
      if (z < 0) throw new Error('ZIP64 ohne Verzeichnis');
      const k = await lese(Number(ende.readBigUInt64LE(z + 8)), 56);
      dirLang = Number(k.readBigUInt64LE(40)); dirVon = Number(k.readBigUInt64LE(48));
    }
    const dir = await lese(dirVon, dirLang), out = {};
    for (let p = 0; p + 46 <= dir.length && dir.readUInt32LE(p) === 0x02014b50;) {
      const nl = dir.readUInt16LE(p + 28), xl = dir.readUInt16LE(p + 30);
      let gross = dir.readUInt32LE(p + 20), kopf = dir.readUInt32LE(p + 42);
      for (let q = p + 46 + nl; q + 4 <= p + 46 + nl + xl; q += 4 + dir.readUInt16LE(q + 2)) if (dir.readUInt16LE(q) === 1) {
        let r = q + 4 + (dir.readUInt32LE(p + 24) === 0xffffffff ? 8 : 0);
        if (gross === 0xffffffff) { gross = Number(dir.readBigUInt64LE(r)); r += 8; }
        if (kopf === 0xffffffff) kopf = Number(dir.readBigUInt64LE(r));
      }
      const lok = await lese(kopf, 30);
      out[dir.toString('utf8', p + 46, p + 46 + nl)] = { von: kopf + 30 + lok.readUInt16LE(26) + lok.readUInt16LE(28), gross, methode: dir.readUInt16LE(p + 10) };
      p += 46 + nl + xl + dir.readUInt16LE(p + 32);
    }
    return out;
  } finally { await h.close(); }
}
/** Zeilen einer Textdatei aus dem ZIP, als Objektleser: erste Zeile = Spaltennamen. fn(felder, spalte, zeile) */
async function zeilen(zip, verz, re, fn) {
  const name = Object.keys(verz).find(n => re.test(n));
  if (!name) throw new Error(`im ZIP fehlt ${re.source}`);
  const { von, gross, methode } = verz[name];
  let strom = fs.createReadStream(zip, { start: von, end: von + gross - 1, highWaterMark: 1 << 20 });
  if (methode === 8) { const roh = strom; strom = roh.pipe(zlib.createInflateRaw({ chunkSize: 1 << 18 })); roh.on('error', e => strom.destroy(e)); }
  let sp = null;
  for await (const l of readline.createInterface({ input: strom, crlfDelay: Infinity })) {
    if (!sp) { sp = Object.fromEntries(csv(l.replace(/^\ufeff/, '')).map((n, i) => [n, i])); continue; }
    if (l) fn(l, sp);
  }
}

/**
 * Fahrplan auswerten. gtfs, halte: Pfade der beiden ZIP. -> { stand, von, tage, stationen: [{ nr, n, op, lat, lon, h, t, d }] }
 * t: verschiedene letzte Bergfahrten, d: je Tag ein Zeichen (0 = keine Fahrt, sonst Nummer in t, Basis 36).
 */
export async function auswerten({ gtfs, halte }) {
  const [G, B] = await Promise.all([zipVerzeichnis(gtfs), zipVerzeichnis(halte)]);
  const hoehe = new Map();
  await zeilen(halte, B, /Betriebspunkt\.csv$/i, (l, s) => { const c = csv(l), h = +c[s.H]; if (h > 0) hoehe.set(c[s.Nummer], h); });
  const op = new Map(), linien = new Map(), fahrten = new Map(), dienste = new Map(), stops = new Map(), takt = new Map();
  let info = null;
  await zeilen(gtfs, G, /^feed_info\.txt$/, (l, s) => { const c = csv(l); info = { von: iso(c[s.feed_start_date]), bis: iso(c[s.feed_end_date]), stand: iso(c[s.feed_version]) }; });
  if (!info) throw new Error('Fahrplan ohne Gültigkeit');
  const tage = tagNr(info.bis) - tagNr(info.von) + 1;
  if (!(tage > 300 && tage < 400)) throw new Error('Fahrplan mit ungewohnter Dauer: ' + tage + ' Tage');
  await zeilen(gtfs, G, /^agency\.txt$/, (l, s) => { const c = csv(l); op.set(c[s.agency_id], c[s.agency_name]); });
  await zeilen(gtfs, G, /^routes\.txt$/, (l, s) => { const c = csv(l); if (BAHNEN.has(c[s.route_type])) linien.set(c[s.route_id], op.get(c[s.agency_id]) || ''); });
  await zeilen(gtfs, G, /^stops\.txt$/, (l, s) => { const c = csv(l); stops.set(c[s.stop_id], { nr: c[s.didok] || c[s.original_stop_id], n: c[s.stop_name], lat: +c[s.stop_lat], lon: +c[s.stop_lon] }); });
  await zeilen(gtfs, G, /^trips\.txt$/, (l, s) => {
    const c = csv(l); if (!linien.has(c[s.route_id])) return;
    fahrten.set(c[s.trip_id], { dienst: c[s.service_id], op: linien.get(c[s.route_id]), halt: [] }); dienste.set(c[s.service_id], new Uint8Array(tage));
  });
  await zeilen(gtfs, G, /^calendar\.txt$/, (l, s) => {
    const c = csv(l), d = dienste.get(c[s.service_id]); if (!d) return;
    const wt = [s.sunday, s.monday, s.tuesday, s.wednesday, s.thursday, s.friday, s.saturday].map(i => c[i] === '1'), a = tagNr(iso(c[s.start_date])) - tagNr(info.von), b = tagNr(iso(c[s.end_date])) - tagNr(info.von), w0 = new Date(info.von + 'T12:00:00Z').getUTCDay();
    for (let i = Math.max(0, a); i <= Math.min(tage - 1, b); i++) if (wt[(w0 + i) % 7]) d[i] = 1;
  });
  await zeilen(gtfs, G, /^calendar_dates\.txt$/, (l, s) => {
    const c = csv(l), d = dienste.get(c[s.service_id]); if (!d) return;
    const i = tagNr(iso(c[s.date])) - tagNr(info.von); if (i >= 0 && i < tage) d[i] = c[s.exception_type] === '1' ? 1 : 0;
  });
  // Bahnen im Dauerbetrieb stehen als Takt im Fahrplan: dort zählt das Ende des Takts
  if (G['frequencies.txt']) await zeilen(gtfs, G, /^frequencies\.txt$/, (l, s) => { const c = csv(l); if (fahrten.has(c[s.trip_id])) takt.set(c[s.trip_id], Math.max(takt.get(c[s.trip_id]) || 0, min(c[s.end_time]))); });
  await zeilen(gtfs, G, /^stop_times\.txt$/, (l, s) => {
    const f = l[0] === '"' && s.trip_id === 0 ? fahrten.get(l.slice(1, l.indexOf('"', 1))) : fahrten.get(csv(l)[s.trip_id]);
    if (f) { const c = csv(l); f.halt.push({ i: +c[s.stop_sequence], ab: c[s.departure_time], s: stops.get(c[s.stop_id]) }); }
  });
  // Abschnitte aufwärts: unten -> oben, je Tag die letzte Abfahrt (0 = keine)
  const oben = new Map();
  for (const [id, f] of fahrten) {
    f.halt.sort((a, b) => a.i - b.i);
    for (let k = 1; k < f.halt.length; k++) {
      const a = f.halt[k - 1], b = f.halt[k], ha = hoehe.get(a.s?.nr), hb = hoehe.get(b.s?.nr);
      if (!(ha > 0 && hb > ha)) continue;
      let z = oben.get(b.s.nr); if (!z) oben.set(b.s.nr, z = { ...b.s, h: Math.round(hb), op: f.op, unten: new Map() });
      let tab = z.unten.get(a.s.nr); if (!tab) z.unten.set(a.s.nr, tab = new Uint16Array(tage));
      const m = takt.get(id) || min(a.ab), d = dienste.get(f.dienst);
      for (let i = 0; i < tage; i++) if (d[i] && m > tab[i]) tab[i] = m;
    }
  }
  // Mit den Sektionen darunter: Wer die letzte Gondel im Tal verpasst, dem hilft die spätere oberste Sektion nichts
  const letzte = new Map();
  const rechne = nr => {
    if (letzte.has(nr)) return letzte.get(nr);
    const z = oben.get(nr), out = new Uint16Array(tage);
    for (const [u, tab] of z.unten) { const t = oben.has(u) ? rechne(u) : null; for (let i = 0; i < tage; i++) if (tab[i]) out[i] = Math.max(out[i], t?.[i] ? Math.min(tab[i], t[i]) : tab[i]); }
    letzte.set(nr, out); return out;
  };
  const stationen = [];
  for (const [nr, z] of oben) {
    let m = rechne(nr);
    if (new Set(m).size > 35) m = m.map(x => x - (x % 10));   // sehr viele verschiedene Zeiten: auf 10 Minuten abrunden
    const t = [...new Set(m)].filter(Boolean).sort((a, b) => a - b).slice(-35);
    stationen.push({ nr, n: z.n, op: z.op, lat: +z.lat.toFixed(5), lon: +z.lon.toFixed(5), h: z.h, t: t.map(zeit), d: Array.from(m, x => (x ? Math.max(1, t.indexOf(x) + 1) : 0).toString(36)).join('') });
  }
  stationen.sort((a, b) => a.nr.localeCompare(b.nr));
  return { stand: info.stand, von: info.von, tage, stationen };
}

/** Taugt eine Auswertung? Lieber den alten Stand behalten als einen halben übernehmen. */
export const planOk = p => !!(p && /^\d{4}-\d{2}-\d{2}$/.test(p.von || '') && p.tage > 300 && Array.isArray(p.stationen) && p.stationen.length >= 200 && p.stationen.every(s => s.d?.length === p.tage && s.lat && s.h));

/** «Männlichen (Gondelbahn)» -> «Männlichen» */
export const stationsName = n => n.replace(/\s*\([^)]*(bahn|stat|seilb|bergst)[^)]*\)/gi, '').replace(/,\s*Bergstation$/i, '').trim() || n;

/** Zustand am Tag, in der Form von bahnTag (lib/bahnen.js), oder null, wenn der Fahrplan den Tag nicht kennt. */
export function planTag(plan, st, date) {
  const i = tagNr(date) - tagNr(plan.von);
  if (!st || !(i >= 0 && i < plan.tage)) return null;
  const c = parseInt(st.d[i], 36);
  if (c) return { k: 'offen', last: st.t[c - 1] };
  let j = i; while (j < plan.tage && st.d[j] === '0') j++;
  // Bis zum Ende des Fahrplans keine Fahrt mehr: vielleicht ist die nächste Saison nur noch nicht eingetragen
  return j < plan.tage ? { k: 'zu', t: null, bis: tagVon(plan.von, j - 1), ab: tagVon(plan.von, j) } : { k: 'unbekannt', t: 'im Fahrplan sind für diese Zeit keine Fahrten eingetragen' };
}

const RAD = Math.PI / 180;
const meter = (a, b) => 111195 * Math.hypot(a.lat - b.lat, (a.lon - b.lon) * Math.cos(a.lat * RAD));
const BAHNTEXT = /bahn|gondel|lift|t[ée]l[ée](?!phon|fon)|funi|seggio|cabin|cable/i;
/**
 * Bergstationen zu einem Startplatz: bis 500 m entfernt immer, bis 1000 m nur, wenn der Zugang eine Bahn nennt oder der
 * Platz gleich heisst wie die Station (z. B. Chäserrugg).
 * Der Start darf höchstens 150 m über und 350 m unter der Station liegen. Höchstens zwei (z. B. Männlichen). -> [{ s, m }]
 */
export function bahnenBei(plan, { lat, lon, alt, zugang, n }) {
  const wort = x => String(x || '').toLowerCase().split(/[^\p{L}]+/u)[0], bahn = BAHNTEXT.test(zugang || ''), name = wort(n);
  const nah = plan.stationen.map(s => ({ s, m: Math.round(meter({ lat, lon }, s)) })).filter(x => x.m <= (bahn || (name.length > 3 && name === wort(x.s.n)) ? 1000 : 500) && (alt == null || (alt - x.s.h <= 150 && x.s.h - alt <= 350))).sort((a, b) => a.m - b.m);
  return nah.filter(x => x.m <= nah[0].m + 250 && x.s.h >= nah[0].s.h - 100).slice(0, 2);
}

const WT = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'];
/** Bahn-Hinweis für einen Startplatz des SHV: { stand, name, days: { date: { k, last, ab, txt } } } oder null. */
export function platzBahn(plan, platz, dates, today) {
  const nah = planOk(plan) ? bahnenBei(plan, platz) : [];
  if (!nah.length) return null;
  const namen = [...new Set(nah.map(x => stationsName(x.s.n)))].join(' und '), wann = d => (tagNr(d) - tagNr(today) === 1 ? 'morgen' : `${tagNr(d) - tagNr(today) < 21 ? WT[new Date(d + 'T12:00:00Z').getUTCDay()] + ' ' : ''}${+d.slice(8)}.${+d.slice(5, 7)}.`);
  const days = {};
  for (const date of dates) {
    const l = nah.map(x => planTag(plan, x.s, date)).filter(Boolean), offen = l.filter(x => x.k === 'offen');
    if (!l.length) continue;
    const r = offen.length ? { k: 'offen', last: offen.map(x => x.last).sort().at(-1) } : l.every(x => x.k === 'zu') ? { k: 'zu', ab: l.map(x => x.ab).sort()[0] } : { k: 'unbekannt' };
    r.txt = r.k === 'offen' ? `Die Bahn nach ${namen} fährt laut Fahrplan, letzte Bergfahrt ${r.last} Uhr.` : r.k === 'zu' ? `Die Bahn nach ${namen} fährt laut Fahrplan nicht, wieder ab ${wann(r.ab)}` : `Bahn nach ${namen}: im Fahrplan sind für diese Zeit keine Fahrten eingetragen.`;
    days[date] = r;
  }
  return Object.keys(days).length ? { stand: plan.stand, name: namen, betreiber: nah[0].s.op, weg: nah[0].m > 300 ? nah[0].m : null, days } : null;
}
