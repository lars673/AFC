// AFC Go Live-Link: ein Link, den Partner oder Rückholer ohne App und ohne Konto öffnen (Position, Höhe, Landung,
// Notfall). Reine Hilfen für den Server; die Routen stehen in server.js, die Seite in golive.html.
// Das Handy schickt alle 15 s (am Boden alle 60 s) die neuen Punkte mit einem geheimen Schlüssel, ohne Anmeldung
// (die iPhone-App sendet auch mit dunklem Bildschirm, wenn das Web-Teil schläft).
import crypto from 'node:crypto';

const num = Number.isFinite;
const D2R = Math.PI / 180;

export const LIVE = {
  keepMs: 6 * 3600000,   // so viel Spur hält der Server
  maxFix: 6000,          // höchstens so viele Punkte (alle 2 s gut 3 Stunden)
  stepMs: 2000,          // alle 2 s: so erkennt die Wetterstation noch jeden Kreis (bei 3 s nicht mehr)
  lifeMs: 20 * 3600000,  // ein Link gilt einen Flugtag
  afterMs: 12 * 3600000, // nach dem Ende noch so lange sichtbar, dann gelöscht
  silentMs: 20 * 60000   // so lange ohne Punkt im Flug: «keine Verbindung» auf der Seite
};

/** Neuer Link: öffentlicher Teil (token) und geheimer Schlüssel zum Senden (nur als Hash gespeichert). */
export function newLive() {
  const token = crypto.randomBytes(12).toString('base64url');
  const key = crypto.randomBytes(24).toString('base64url');
  return { token, key, keyHash: hashKey(key) };
}
export const hashKey = k => crypto.createHash('sha256').update(String(k)).digest('base64url');
/** Header «X-AFC-Live: token.schlüssel» -> { token, key } oder null */
export function parseLiveHeader(h) {
  const m = /^([\w-]{16})\.([\w-]{32})$/.exec(String(h || '').trim());
  return m ? { token: m[1], key: m[2] } : null;
}
export function keyOk(row, key) {
  if (!row?.key_hash || !key) return false;
  const a = Buffer.from(row.key_hash), b = Buffer.from(hashKey(key));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/** Punkte vom Handy: [[t ms, lat, lon, alt|null, vz|null, gs|null], …] in der Schweiz und Umgebung, zeitlich sortiert. */
export function cleanFixes(list, now = Date.now()) {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const f of list.slice(0, 2000)) {
    if (!Array.isArray(f)) continue;
    const [t, lat, lon, alt, vz, gs] = f.map(Number);
    if (!num(t) || t > now + 120000 || t < now - LIVE.keepMs || !num(lat) || !num(lon) || lat < 44 || lat > 49 || lon < 4 || lon > 12) continue;
    out.push([Math.round(t), Math.round(lat * 1e6) / 1e6, Math.round(lon * 1e6) / 1e6,
      num(alt) && alt > -500 && alt < 9000 ? Math.round(alt) : null,
      num(vz) && Math.abs(vz) < 40 ? Math.round(vz * 10) / 10 : null,
      num(gs) && gs >= 0 && gs < 100 ? Math.round(gs * 10) / 10 : null]);
  }
  return out.sort((a, b) => a[0] - b[0]);
}
/** Neue Punkte an die Spur hängen: nur neuere, höchstens alle 2 s einer, alte vorne weg. */
export function mergeFixes(have, add, now = Date.now(), cfg = LIVE) {
  const out = Array.isArray(have) ? have.slice() : [];
  for (const f of add) {
    const l = out[out.length - 1];
    if (l && f[0] <= l[0]) continue;
    // höchstens alle 2 s ein Punkt, der letzte ist immer der neuste (er wird ersetzt, bis 2 s seit dem vorletzten vergangen sind)
    const p = out[out.length - 2];
    if (l && f[0] - l[0] < cfg.stepMs && p && l[0] - p[0] < cfg.stepMs) { out[out.length - 1] = f; continue; }
    out.push(f);
  }
  let i = 0;
  while (i < out.length && out[i][0] < now - cfg.keepMs) i++;
  const cut = out.slice(Math.max(i, out.length - cfg.maxFix));
  return cut;
}
/** Punkt als Fix-Objekt (für lib/thermik.js). */
export const asFix = f => ({ t: f[0], lat: f[1], lon: f[2], alt: f[3], vz: f[4], gs: f[5] });

const distM = (a, b) => {
  const dLat = (b.lat - a.lat) * D2R, dLon = (b.lon - a.lon) * D2R;
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * D2R) * Math.cos(b.lat * D2R) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371000 * Math.asin(Math.min(1, Math.sqrt(s)));
};
/** «Landeplatz Wilderswil» (bis 800 m), «bei Niederhorn» (bis 6 km) oder null. list: [{ name, lat, lon, type }] */
export function placeName(list, p) {
  if (!p || !num(p.lat)) return null;
  let best = null, bd = Infinity;
  for (const x of list || []) {
    if (!num(x.lat) || !num(x.lon)) continue;
    const d = distM(x, p) * (x.type === 'landing' ? 1 : 1.6);   // Landeplätze bevorzugen
    if (d < bd) { bd = d; best = x; }
  }
  if (!best) return null;
  if (best.type === 'landing' && bd <= 800) return 'Landeplatz ' + best.name;
  return bd <= 6000 ? 'bei ' + best.name : null;
}
/** Telefonnummer zum Vergleichen: nur Ziffern, Schweizer Vorwahl einheitlich (079 … = +41 79 …). */
export function phoneKey(s) {
  let d = String(s || '').replace(/[^\d+]/g, '');
  if (d.startsWith('+')) d = d.slice(1); else if (d.startsWith('00')) d = d.slice(2); else if (d.startsWith('0')) d = '41' + d.slice(1);
  return d.length >= 9 ? d : null;
}

/**
 * Was die öffentliche Seite sieht. row: Zeile aus go_live mit data (JSON-Objekt), now: jetzt.
 * Spur der letzten 45 Minuten, letzte Position, Zustand: ground | flying | landed | ended | sos | silent
 */
export function publicView(row, data, now = Date.now()) {
  const fx = data.fx || [], last = fx[fx.length - 1] || null;
  const age = last ? Math.max(0, Math.round((now - last[0]) / 1000)) : null;
  let state = row.state || 'ground';
  if (data.sos && !data.sos.cleared) state = 'sos';
  else if (state === 'flying' && last && now - last[0] > LIVE.silentMs) state = 'silent';
  const tr = fx.filter(f => f[0] >= (last ? last[0] : now) - 45 * 60000);
  const step = Math.max(1, Math.ceil(tr.length / 600));
  return {
    ok: true, name: data.name || 'Pilot', state, age, at: row.updated || null,
    last: last ? { t: last[0], lat: last[1], lon: last[2], alt: last[3], vz: last[4], gs: last[5] } : null,
    track: tr.filter((_, i) => i % step === 0 || i === tr.length - 1).map(f => [f[1], f[2], f[3]]),
    takeoffAt: data.takeoffAt ?? null, landedAt: data.landedAt ?? null, place: data.place || null,
    start: (f => (f ? { lat: f[1], lon: f[2] } : null))(num(data.takeoffAt) ? fx.find(f => f[0] >= data.takeoffAt) : null),
    batt: num(data.batt) ? Math.round(data.batt * 100) : null,
    target: data.target && num(data.target.lat) ? { name: String(data.target.name || '').slice(0, 60), lat: data.target.lat, lon: data.target.lon } : null,
    sos: data.sos ? { reason: data.sos.reason, at: data.sos.at, lat: data.sos.lat, lon: data.sos.lon, alt: data.sos.alt, cleared: data.sos.cleared || null } : null,
    ended: row.state === 'ended'
  };
}
