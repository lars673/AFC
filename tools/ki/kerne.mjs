// Bäume auf allen Kernen lernen: je Auftrag ein Kern, das Ergebnis ist genau gleich wie nacheinander. Die Daten liegen
// in gemeinsamem Speicher (geteilt), damit sie nicht kopiert werden.
import os from 'node:os';
import { Worker } from 'node:worker_threads';

export const KERNE = Math.max(1, Math.min(8, os.availableParallelism()));
export const geteilt = (Typ, laenge) => new Typ(new SharedArrayBuffer(laenge * Typ.BYTES_PER_ELEMENT));
const frei = [], wartend = [];
let laufend = 0;
function weiter() {
  while (wartend.length && laufend < KERNE) {
    const w = frei.pop() || new Worker(new URL('./arbeiter.mjs', import.meta.url)), { auftrag, ja, nein } = wartend.shift();
    laufend++;
    const ende = () => { w.off('message', gut); w.off('error', schlecht); w.unref(); laufend--; };
    const gut = m => { ende(); frei.push(w); ja(m); weiter(); }, schlecht = e => { ende(); nein(e); weiter(); };
    w.ref(); w.on('message', gut); w.on('error', schlecht); w.postMessage(auftrag);
  }
}
/** Wie lerneBaeume in lib/ki.js, aber in einem anderen Kern. */
export const lerneBaeume = (X, y, n, opt) => new Promise((ja, nein) => { wartend.push({ auftrag: { X, y, n, opt }, ja, nein }); weiter(); });
