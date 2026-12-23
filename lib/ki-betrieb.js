// Wetter-KI im Betrieb (versteckt, Score unverändert):
//   1. Archiv: AFC speichert die Prognosen von MeteoSchweiz direkt an allen Stationen und Startplätzen dauerhaft, je rund
//      3 und rund 24 Stunden voraus. MeteoSchweiz bewahrt sie nur 24 Stunden auf; so entstehen lizenzfreie Lerndaten.
//   2. Mitlaufen: Mit dem gelernten Modell (lib/ki-modell.json) rechnet AFC zu jeder Prognose an den Stationen auch die
//      KI und das, was AFC heute rechnet, und vergleicht beides Tag für Tag mit der Messung (lib/ki-pruefung.js).
// Rein bis auf die Tabellen-Texte: der Server führt die Zeilen in die Datenbank.
import { isNum } from './util.js';
import { merkmale, lageVon, vorhersage, anwenden } from './ki.js';
import { zeitVon, druckLage, KI_VON, KI_BIS } from './ki-daten.js';
import { pruefe, urteil, jahreszeit, gemessen, nieTieferAlsHeute } from './ki-pruefung.js';
import { LEVELS } from './scoring.js';

export const KI_TABELLEN = `CREATE TABLE IF NOT EXISTS ki_archiv (code TEXT NOT NULL, target TEXT NOT NULL, lc INTEGER NOT NULL, lead REAL, w REAL, g REAL, d REAL, t2 REAL, sw REAL, cl REAL, fdp REAL, bdp REAL, t700 REAL, w850 REAL, PRIMARY KEY(code, target, lc)) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS ki_pred (code TEXT NOT NULL, target TEXT NOT NULL, lead REAL, lage TEXT, w REAL, g REAL, d REAL, hw REAL, hg REAL, kw REAL, kg REAL, kd REAL, kgw REAL, PRIMARY KEY(code, target)) WITHOUT ROWID;`;
export const ARCHIV_LEADS = [{ lc: 3, from: 1, to: 6 }, { lc: 24, from: 18, to: 30 }];
const H = 3600000;
const r1 = v => (isNum(v) ? Math.round(v * 10) / 10 : null);
const at = (s, k, i) => (i >= 0 && isNum(s?.[k]?.[i]) ? s[k][i] : null);
const iVon = (s, ms) => (s?.t ? s.t.indexOf(ms) : -1);

/** Druckunterschiede einer Stunde aus den Reihen für Lugano, Kloten, Genf (pressure_msl). */
export function druckBei(grad, ms) {
  const p = c => at(grad?.[c], 'pressure_msl', iVon(grad?.[c], ms));
  return druckLage(p('LUG'), p('KLO'), p('GVE'));
}

/**
 * Zeilen fürs Archiv: punkte { code: Reihe wie raw.stations }, grad { LUG, KLO, GVE }, hoehe(code) -> Reihe mit
 * temperature_700hPa und wind_speed_850hPa (oder null). -> [[code, target, lc, lead, w, g, d, t2, sw, cl, fdp, bdp, t700, w850]]
 */
export function archivZeilen(punkte, grad, hoehe, now = Date.now()) {
  const out = [], h0 = Math.ceil(now / H) * H;
  for (const L of ARCHIV_LEADS) for (let k = L.from - 1; k <= L.to; k++) {
    const ms = h0 + k * H, lead = (ms - now) / H;
    const { stunde } = zeitVon(ms);
    if (lead < L.from || lead > L.to || stunde < KI_VON || stunde > KI_BIS) continue;   // nur Flugstunden, wie beim Lernen
    const t = new Date(ms).toISOString(), dl = druckBei(grad, ms);
    for (const [code, s] of Object.entries(punkte || {})) {
      const i = iVon(s, ms);
      if (i < 0 || !isNum(s.wind_speed_10m?.[i])) continue;
      const hs = hoehe ? hoehe(code) : null, j = iVon(hs, ms);
      out.push([code, t, L.lc, Math.round(lead * 100) / 100, s.wind_speed_10m[i], at(s, 'wind_gusts_10m', i), at(s, 'wind_direction_10m', i), at(s, 'temperature_2m', i),
        at(s, 'shortwave_radiation', i), at(s, 'cloud_cover', i), r1(dl.foehn), r1(dl.bise), at(hs, 'temperature_700hPa', j), at(hs, 'wind_speed_850hPa', j)]);
    }
  }
  return out;
}

/**
 * KI für eine Stunde an einem Ort: Prognose-Reihe s, Index i, Ortsmerkmale ort, Lage { foehn, bise, t700, w850 }.
 * -> { lage, basis {w,g,d}, ki (lib/ki.js anwenden), gruende } oder null
 */
export function kiStunde(modell, s, i, ort, lage, ms, { stufe = LEVELS.normal, mitGrund = false } = {}) {
  if (!modell || !ort) return null;
  const p = { w: at(s, 'wind_speed_10m', i), g: at(s, 'wind_gusts_10m', i), d: at(s, 'wind_direction_10m', i), t2: at(s, 'temperature_2m', i), sonne: at(s, 'shortwave_radiation', i), wolken: at(s, 'cloud_cover', i) };
  if (!isNum(p.w)) return null;
  const x = merkmale(p, lage, ort, zeitVon(ms)), l = lageVon({ ...p, foehn: lage?.foehn, bise: lage?.bise });
  const k = vorhersage(modell, x, l, mitGrund);
  const warnung = (isNum(p.g) && p.g >= stufe.gustHard) || p.w >= stufe.windHard;
  const ki = anwenden({ w: p.w, g: p.g, d: p.d }, k, { lage: l, warnung, tieferErlaubt: modell.tieferErlaubt || {} });
  return { lage: l, basis: { w: p.w, g: p.g, d: p.d }, ki, gruende: mitGrund ? k.gruende : null };
}

export const KI_MIN_TAGE = 14;
/**
 * Täglicher Vergleich: rows aus ki_pred JOIN observations (ow, og, od) LEFT JOIN reg_obs (odp, obdp).
 * Das Urteil gilt für «sicher» (KI, aber nie weniger als heute, lib/ki-pruefung.js nieTieferAlsHeute).
 * -> { tage, minTage, urteil, alle: { prognose, heute, ki, sicher }, gruppen }
 */
export function kiVergleich(rows, { dayOf, stufe = LEVELS.normal } = {}) {
  const proben = [], tage = new Set();
  for (const r of rows) {
    if (!isNum(r.ow) || !isNum(r.og)) continue;
    const ms = Date.parse(r.target);
    tage.add(dayOf ? dayOf(ms) : new Date(ms).toISOString().slice(0, 10));
    const heute = { w: r.hw ?? r.w, g: r.hg ?? r.g, d: r.d, gWarn: r.hg ?? r.g };
    const ki = { w: r.kw, g: r.kg, d: r.kd, gWarn: r.kgw, dw: isNum(r.kw) && isNum(r.w) ? r.kw - r.w : 0, dg: isNum(r.kg) && isNum(r.g) ? r.kg - r.g : 0 };
    proben.push({
      ort: r.code, ortsart: 'Station', jahreszeit: jahreszeit(ms), lage: gemessen({ foehnObs: r.odp, biseObs: r.obdp, w: r.ow, g: r.og }),
      obs: { w: r.ow, g: r.og, d: r.od ?? null },
      v: { prognose: { w: r.w, g: r.g, d: r.d, gWarn: r.g }, heute, ki, sicher: nieTieferAlsHeute(ki, heute) }
    });
  }
  const erg = pruefe(proben, { stufe });
  const u = tage.size < KI_MIN_TAGE ? { urteil: 'sammelt', schlimmer: [] } : urteil(erg, { ki: 'sicher' });
  return { tage: tage.size, minTage: KI_MIN_TAGE, stunden: proben.length, urteil: u.urteil, schlimmer: u.schlimmer, alle: erg.alle || null, gruppen: Object.fromEntries(Object.entries(erg).filter(([g]) => !g.startsWith('Ort|'))) };
}
