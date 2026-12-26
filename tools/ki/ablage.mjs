// Gemeinsame Ablage der Wetter-KI auf dem Mac: data/ki/ (nicht im Repository).
//   messungen/<quelle>-<CODE>.f32   stündliche Messungen ab T0: Wind, Böe, Richtung, Druck (QFF), je N Werte
//   prognosen/<modell>/<punkt>/<von>.json   Stücke aus dem Prognose-Archiv (so wie Open-Meteo sie liefert)
//   orte.json                       Ortsmerkmale aller Stationen und Startplätze (tools/ki/merkmale.mjs)
//   kontingent.json                 Open-Meteo-Abrufe je UTC-Tag (tools/ki/prognosen.mjs)
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const KI = process.env.AFC_KI_DIR ? path.resolve(process.env.AFC_KI_DIR) : path.join(process.env.AFC_DATA_DIR ? path.resolve(process.env.AFC_DATA_DIR) : path.join(ROOT, 'data'), 'ki');
export const H = 3600000, DAY = 86400000;
/** Erste Stunde der Reihen: 1.1.2020 (sieben Jahre Messungen und ECMWF; ICON-D2 beginnt am 24.11.2022). */
export const T0 = Date.UTC(2020, 0, 1);
export const nStunden = (bis = Date.now()) => Math.ceil((bis - T0) / H);
export const FELDER = ['w', 'g', 'd', 'q'];

export async function schreibeReihe(datei, reihen, n) {
  const buf = new Float32Array(FELDER.length * n).fill(NaN);
  FELDER.forEach((f, k) => { const a = reihen[f]; if (a) buf.set(a.subarray(0, n), k * n); });
  await fs.mkdir(path.dirname(datei), { recursive: true });
  await fs.writeFile(datei + '.tmp', Buffer.from(buf.buffer));
  await fs.rename(datei + '.tmp', datei);
}
export async function leseReihe(datei) {
  const b = await fs.readFile(datei), all = new Float32Array(b.buffer, b.byteOffset, b.byteLength / 4), n = all.length / FELDER.length;
  return Object.fromEntries(FELDER.map((f, k) => [f, all.subarray(k * n, (k + 1) * n)]).concat([['n', n]]));
}
export async function jsonLesen(datei, sonst = null) { try { return JSON.parse(await fs.readFile(datei, 'utf8')); } catch { return sonst; } }
export async function jsonSchreiben(datei, wert) {
  await fs.mkdir(path.dirname(datei), { recursive: true });
  await fs.writeFile(datei + '.tmp', JSON.stringify(wert));
  await fs.rename(datei + '.tmp', datei);
}
