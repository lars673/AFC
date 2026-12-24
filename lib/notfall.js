// AFC Go Notfall: Schweizer Koordinaten für die Rega und die automatische Erkennung «Alles ok?».
// Dieselben Regeln laufen auf dem iPhone in Swift (app-ios/AFCGoCore/Sources/AFCGoCore/EmergencyWatch.swift,
// gleiche Zahlen, gleiche Testfälle). Läuft im Browser (als /notfall.js) und in den Tests.
//
// Erkannt wird nur, was nach einem Unfall aussieht, und immer erst am Boden (Spiralen und B-Stall in der Luft lösen nichts aus):
//   aufprall  Stillstand direkt nach starkem Sinken (Retter, Klapper bis zum Boden, Absturz) oder hartem Schlag (Beschleunigung)
//   still     Aussenlandung (weit weg von jedem Landeplatz) und danach lange keine Bewegung
// Dann fragt AFC Go «Alles ok?». Antwortet niemand, geht nach Ablauf der Zeit die Notfallmeldung raus.

const D2R = Math.PI / 180;
const num = Number.isFinite;

/** Zahlen der Erkennung. Gleich in EmergencyWatch.swift. */
export const NOTFALL = {
  armMs: 180000,        // so lange nach dem letzten «fliegt» gilt ein Stillstand noch als Landung
  stillGs: 1.5,         // m/s: darunter steht man
  stillMs: 20000,       // so lange still, dann zählt es als Stillstand
  impactWin: 6000,      // ms vor dem Stillstand, in denen das Sinken gemessen wird
  impactVz: -3.0,       // m/s: mittleres Sinken davor (normal: gut −1 bis 0 nach dem Abfangen)
  impactDrop: 18,       // m Höhenverlust in impactWin (für Quellen ohne Vario)
  impactG: 5,           // g: harter Schlag rund um den Stillstand
  outM: 400,            // m: weiter weg von jedem Landeplatz heisst Aussenlandung
  outStillMs: 25 * 60000, // so lange ohne Bewegung nach einer Aussenlandung (Zusammenpacken dauert oft 15 Minuten)
  moveM: 30,            // m: mehr Bewegung heisst «unterwegs», die Uhr beginnt neu
  askImpactMs: 90000,   // Zeit zum Antworten nach einem Aufprall
  askStillMs: 180000    // Zeit zum Antworten nach langer Stille
};

export const REASON_TEXT = {
  aufprall: 'Harte Landung erkannt',
  still: 'Lange keine Bewegung nach einer Aussenlandung',
  knopf: 'Notfallknopf gedrückt'
};

/** Abstand in Metern (Kugel, genügt auf wenige Kilometer). */
export function distM(a, b) {
  const dLat = (b.lat - a.lat) * D2R, dLon = (b.lon - a.lon) * D2R;
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * D2R) * Math.cos(b.lat * D2R) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371000 * Math.asin(Math.min(1, Math.sqrt(s)));
}

/**
 * WGS84 → Schweizer Landeskoordinaten LV95 (Näherung von swisstopo, auf etwa 1 m genau).
 * -> { E, N } in Metern, ausserhalb der Schweiz und Umgebung null.
 */
export function lv95(lat, lon) {
  if (!num(lat) || !num(lon) || lat < 45.3 || lat > 48.3 || lon < 5.4 || lon > 11.0) return null;
  const p = (lat * 3600 - 169028.66) / 10000, l = (lon * 3600 - 26782.5) / 10000;
  const E = 2600072.37 + 211455.93 * l - 10938.51 * l * p - 0.36 * l * p * p - 44.54 * l ** 3;
  const N = 1200147.07 + 308807.95 * p + 3745.25 * l * l + 76.63 * p * p - 194.56 * l * l * p + 119.79 * p ** 3;
  return { E: Math.round(E), N: Math.round(N) };
}
/** «2'632'451 / 1'168'120» (so liest man sie der Rega vor) */
export function fmtLv95(c) {
  if (!c) return '–';
  const g = n => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, '\'');
  return `${g(c.E)} / ${g(c.N)}`;
}
/** «46,68123° N, 7,85432° O» */
export function fmtWgs(lat, lon) {
  if (!num(lat) || !num(lon)) return '–';
  const f = v => Math.abs(v).toFixed(5).replace('.', ',');
  return `${f(lat)}° ${lat >= 0 ? 'N' : 'S'}, ${f(lon)}° ${lon >= 0 ? 'O' : 'W'}`;
}

/** Text der Notfallmeldung (SMS und Live-Seite). */
export function sosText({ name, reason, lat, lon, alt, t, link } = {}) {
  const c = lv95(lat, lon), when = num(t) ? new Date(t).toLocaleTimeString('de-CH', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Zurich' }) : '';
  return [
    `NOTFALL Gleitschirm${name ? ': ' + name : ''}. ${REASON_TEXT[reason] || 'Hilfe nötig'}${when ? ' um ' + when : ''}.`,
    c ? `Koordinaten LV95 ${fmtLv95(c)}` : '',
    num(lat) ? `GPS ${fmtWgs(lat, lon)}${num(alt) ? `, ${Math.round(alt)} m ü. M.` : ''}` : '',
    num(lat) ? `Karte: https://map.geo.admin.ch/?swisssearch=${lat.toFixed(5)},${lon.toFixed(5)}` : '',
    link ? `Live: ${link}` : '',
    'Bitte versuche mich zu erreichen. Rega 1414.'
  ].filter(Boolean).join('\n');
}

/**
 * Die Erkennung. update(s) mit jedem Fix (1 pro Sekunde):
 *   s = { t ms, lat, lon, alt m, vz m/s|null, gs m/s|null, g Spitze in g|null, flying: bool }
 *   flying kommt von der Start- und Landeerkennung (FlightDetector auf dem iPhone, detect() im Browser).
 * -> Liste von Ereignissen: { kind: 'ask', reason, at, deadline } | { kind: 'send', reason, at, pos } | { kind: 'clear' }
 * answer(true) = «Mir geht es gut», answer(false) = «Hilfe holen» (sofort senden). sos() = Notfallknopf.
 * Nach einer Frage (beantwortet oder gesendet) prüft die Erkennung erst nach dem nächsten Flug wieder.
 */
export class EmergencyWatch {
  constructor(landings = [], cfg = NOTFALL) {
    this.cfg = cfg;
    this.landings = (landings || []).filter(l => num(l?.lat) && num(l?.lon));
    this.buf = [];            // die letzten 2 Minuten
    this.flyAt = null;        // letzter Fix mit flying
    this.still = null;        // { t, lat, lon } Beginn des Stillstands
    this.checked = false;     // Stillstand dieses Flugs schon auf Aufprall geprüft
    this.out = null;          // Aussenlandung: { t, lat, lon }
    this.ask = null;          // offene Frage { reason, at, deadline }
    this.done = false;        // für diesen Flug erledigt (beantwortet oder gesendet)
    this.sent = null;
  }
  setLandings(list) { this.landings = (list || []).filter(l => num(l?.lat) && num(l?.lon)); }
  get state() { return this.sent ? 'sent' : this.ask ? 'ask' : 'watch'; }

  update(s) {
    const c = this.cfg, ev = [];
    if (!s || !num(s.t) || !num(s.lat) || !num(s.lon)) return ev;
    if (s.flying) {
      if (this.flyAt == null || s.t - this.flyAt > c.armMs) { this.checked = false; this.out = null; this.done = false; }   // neuer Flug
      this.flyAt = s.t;
    }
    this.buf.push(s);
    while (this.buf.length && this.buf[0].t < s.t - 120000) this.buf.shift();

    // offene Frage: Zeit abgelaufen?
    if (this.ask) {
      if (s.t >= this.ask.deadline) ev.push(this.fire(this.ask.reason, s));
      return ev;
    }
    const armed = this.flyAt != null && s.t - this.flyAt <= c.armMs;
    // nach einer Aussenlandung zählt nur echtes Weggehen (GPS-Rauschen und Zusammenpacken am Ort nicht)
    if (this.out && distM(this.out, s) > c.moveM) this.out = null;
    const isStill = num(s.gs) ? s.gs < c.stillGs : false;
    if (!isStill) { this.still = null; return ev; }
    if (!this.still) this.still = { t: s.t, lat: s.lat, lon: s.lon };
    if (this.done) return ev;

    // 1) Aufprall: einmal je Flug, sobald der Stillstand 20 s dauert
    if (armed && !this.checked && s.t - this.still.t >= c.stillMs) {
      this.checked = true;
      const t0 = this.still.t, before = this.buf.filter(x => x.t >= t0 - c.impactWin && x.t <= t0);
      const vzs = before.map(x => x.vz).filter(num);
      const alts = before.map(x => x.alt).filter(num);
      const vzMean = vzs.length >= 3 ? vzs.reduce((a, b) => a + b, 0) / vzs.length : null;
      const drop = alts.length >= 2 ? alts[0] - alts[alts.length - 1] : null;
      const gMax = Math.max(0, ...this.buf.filter(x => x.t >= t0 - 3000 && x.t <= t0 + 3000).map(x => x.g).filter(num));
      const hard = (vzMean != null && vzMean <= c.impactVz) || (vzMean == null && drop != null && drop >= c.impactDrop) || gMax >= c.impactG;
      if (hard) { ev.push(this.open('aufprall', s, c.askImpactMs)); return ev; }
      // weit weg von jedem Landeplatz? Dann ab jetzt auf lange Stille achten
      const near = this.landings.some(l => distM(l, this.still) <= c.outM);
      if (!near && this.landings.length) this.out = { t: this.still.t, lat: this.still.lat, lon: this.still.lon };
    }
    // 2) lange keine Bewegung nach der Aussenlandung
    if (this.out && s.t - this.out.t >= c.outStillMs) {
      const o = this.out; this.out = null;
      ev.push(this.open('still', { ...s, lat: o.lat, lon: o.lon }, c.askStillMs));
    }
    return ev;
  }
  open(reason, s, ms) {
    this.ask = { reason, at: s.t, deadline: s.t + ms, pos: { lat: s.lat, lon: s.lon, alt: num(s.alt) ? s.alt : null } };
    return { kind: 'ask', reason, at: s.t, deadline: this.ask.deadline };
  }
  fire(reason, s) {
    const pos = this.ask?.pos || { lat: s.lat, lon: s.lon, alt: num(s.alt) ? s.alt : null };
    this.ask = null; this.done = true;
    this.sent = { reason, at: s.t, pos };
    return { kind: 'send', reason, at: s.t, pos };
  }
  /** Antwort auf «Alles ok?»: true = gut (nichts senden), false = Hilfe holen (sofort). */
  answer(ok, t = Date.now(), pos = null) {
    if (ok) {
      const had = !!(this.ask || this.sent);
      this.ask = null; this.done = true; this.sent = null; this.out = null;
      return had ? [{ kind: 'clear' }] : [];
    }
    const last = this.buf.at(-1);
    const reason = this.ask?.reason || 'knopf';
    if (!this.ask) this.ask = { reason, at: t, deadline: t, pos: pos || (last ? { lat: last.lat, lon: last.lon, alt: last.alt ?? null } : null) };
    return [this.fire(reason, { t, ...(pos || last || {}) })];
  }
  /** Notfallknopf: sofort senden, mit der letzten Position. */
  sos(t = Date.now(), pos = null) {
    const last = this.buf.at(-1);
    this.ask = { reason: 'knopf', at: t, deadline: t, pos: pos || (last ? { lat: last.lat, lon: last.lon, alt: last.alt ?? null } : null) };
    return this.fire('knopf', { t, ...(pos || last || {}) });
  }
}
