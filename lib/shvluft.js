// Lufträume und Wildschutzzonen der ganzen Schweiz aus der Schnittstelle des SHV/FSVL
// (airspace.shv-fsvl.ch/api/v2, GeoJSON). Gleiche Auswahl und Klassen wie die OpenAir-Datei des SHV.
import { airKind, bboxOf } from './airspace.js';

const FT = 0.3048, r5 = v => Math.round(v * 1e5) / 1e5;
const GRUND = { m: 0, ref: 'AGL', text: 'Boden' }, OFFEN = { m: 99999, ref: 'MSL', text: 'unbegrenzt' };

/** Eine Höhe { Type, Altitude } in { m, ref, text }; null = nicht lesbar. */
function eineHoehe(a) {
  const v = a?.Altitude, t = String(a?.Type || '').trim();
  if (!Number.isFinite(v)) return null;
  if (t === 'FL') return { m: Math.round(v * 100 * FT), ref: 'MSL', text: 'FL' + v };
  const x = t.match(/^(m|ft) (AGL|QNH|STD)$/);
  if (!x) return null;
  const m = Math.round(v * (x[1] === 'ft' ? FT : 1)), agl = x[2] === 'AGL';
  return agl && m === 0 ? GRUND : { m, ref: agl ? 'AGL' : 'MSL', text: `${m} m ${agl ? 'über Grund' : 'ü. M.'}` };
}
/** Unter- oder Obergrenze. Einige Einträge haben nur ein Masssystem; Flugflächen heissen in der App FL.
 *  Höhe «NOTAM» (steht erst im NOTAM) oder unlesbar: vom Boden bis unbegrenzt. */
export function shvHoehe(limit, oben) {
  const mt = limit?.Metric, im = limit?.Imperial, u = mt?.Alt ? mt : im;
  const h = eineHoehe(u?.Alt);
  if (!h) return oben ? { ...OFFEN, text: 'unbegrenzt (Höhe im NOTAM)' } : { ...GRUND, text: 'Boden (Höhe im NOTAM)' };
  if (im?.Alt?.Type === 'FL') h.text = 'FL' + im.Alt.Altitude;
  const zwei = u.Alt2 && eineHoehe(u.Alt2);
  if (!u.Alt2) return h;
  // Zweite Grenze (z. B. «1700 m ü. M. / 300 m über Grund»): vorsichtig rechnen, beide anzeigen
  const text = zwei ? `${h.text} / ${zwei.text}` : h.text;
  return oben ? { ...OFFEN, text } : { ...h, text };
}

const KLASSE = { Airfield: 'P', Heliport: 'P', FIZ: 'P', RMZ: 'P', CTR: 'CTR', R: 'R', Q: 'Q' };
const ART = { Airfield: 'Flugplatz', Heliport: 'Heliport', FIZ: 'FIZ', RMZ: 'RMZ', AWY: 'Luftstrasse' };

/**
 * GeoJSON des SHV in Einträge wie /api/airspace: { id, n, c, t, k, f, hx, dabs, info, v, lo, hi, b, p }.
 * v = Gültigkeiten [[von, bis]]. Weggelassen sind wie in der Datei des SHV: nur informative Sektoren
 * und Räume, die für Gleitschirme durch Vereinbarung nicht aktiv sind (Anzahl in ausgelassen).
 */
export function parseShv(json, wild = false) {
  const f = json?.features;
  if (json?.type !== 'FeatureCollection' || !Array.isArray(f)) throw new Error('keine GeoJSON-Daten');
  const items = [];
  let ausgelassen = 0;
  for (const { geometry: g, properties: p } of f) {
    if (!p) continue;
    if (p.InactiveByAgreement || p.Informational) { ausgelassen++; continue; }
    const ringe = g?.type === 'Polygon' ? [g.coordinates?.[0]] : g?.type === 'MultiPolygon' ? g.coordinates.map(x => x?.[0]) : [null];
    const c = wild ? 'W' : KLASSE[p.ASType] || p.ASClass || p.ASType || '';
    ringe.forEach((ring, i) => {
      const poly = (Array.isArray(ring) ? ring : []).map(([lo, la]) => [r5(la), r5(lo)]);
      const v = (p.Validity || []).map(x => [x.ValidFrom?.slice(0, 10) ?? null, x.ValidTo?.slice(0, 10) ?? null]);
      items.push({
        id: p.ID + (i ? ':' + i : ''), n: String(p.Name || 'ohne Namen').trim(), c, t: wild ? p.ASType : ART[p.ASType] || (p.ASType === c ? undefined : p.ASType),
        // Unbekannte Art gilt als gesperrt, nicht als frei
        k: wild ? 'wild' : airKind(c) === 'info' ? 'block' : airKind(c),
        f: p.Frequency || undefined, hx: p.HX || undefined, dabs: p.DABS || undefined, info: String(p.AdditionalInfos || '').replace(/\s+/g, ' ').trim().slice(0, 400) || undefined,
        v: v.length ? v : undefined, lo: shvHoehe(p.Lower, false), hi: shvHoehe(p.Upper, true), b: poly.length ? bboxOf(poly) : null, p: poly
      });
    });
  }
  return { items, ausgelassen };
}
