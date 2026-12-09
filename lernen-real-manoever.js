/**
 * Manöver, Start und Landung, Sicherheit, Acro, Thermik, Strecke und Regeln in der realistischen 3D-Technik.
 * Gleicher Aufbau wie lernen-real-szenen.js: { dur, steps, setup(E) -> { labels, at(t), cam(t, st) } }.
 */
import { keyCam, fly, lcg, pose, chase, windsock } from './lernen-real-helfer.js';

// Startplatz oberhalb Beatenberg (Südhang, Blick auf den Thunersee)
const START = [46.7105, 7.7987];

function startScene(reverse) {
  return function setup(E) {
    const { THREE, ll, hAt, V3, ss, s5 } = E;
    const L = ll(...START), GY = hAt(L.x, L.z) + 1.02, SLOPE = (hAt(L.x, L.z - 11) - hAt(L.x, L.z)) / 11;
    const g = E.glider({ top: reverse ? '#7a2a9e' : '#1d6fd1', accent: '#f2c230' });
    const ws = windsock(E, L.x + 25, L.z - 6);
    E.trees(46.708, 7.80, 900, 700, [[L.x, L.z + 60, 140], [L.x, L.z - 25, 60]]);
    const T = reverse ? { lay0: 2.4, lay1: 5.6, turn0: 8.6, turn1: 10, run0: 10.4, lift: 13.6, sit: 15.2 } : { lay0: 2.6, lay1: 5.3, turn0: 99, turn1: 99, run0: 8.5, lift: 11.6, sit: 13 };
    // Weg bergab (nach Süden): langsam beim Aufziehen, dann kräftig laufen, abheben, gleiten
    const dist = t => { const w = Math.max(0, Math.min(t, T.lay1 + 2.4) - T.lay0) * (reverse ? .45 : 1.1), r = Math.max(0, t - T.run0); return w + r * r * .9 * (r < 3 ? 1 : 1) + Math.max(0, t - T.run0 - 3) * 0; };
    const P = t => {
      const d = dist(t), z = L.z + d, x = L.x + Math.sin(d * .01) * 2, gy = hAt(x, z) + 1.02;
      const k = Math.max(0, t - T.lift), y = k > 0 ? Math.max(gy, hAt(L.x, L.z + dist(T.lift)) + 1.02 - k * 1.2 + Math.min(k, 1.5) * .8) : gy;
      return new THREE.Vector3(x, y, z);
    };
    return {
      labels: [
        { txt: 'Kappe ausgelegt, Leinen frei', at: () => new THREE.Vector3(L.x, GY + 1.5, L.z - 9), t0: .5, t1: T.lay0 },
        { txt: 'Windsack: Wind von vorne', at: () => new THREE.Vector3(L.x + 25, hAt(L.x + 25, L.z - 6) + 7.5, L.z - 6), t0: .9, t1: T.lay0 + .3, cls: 'info' },
        { txt: 'Kontrollblick: Kappe offen?', at: st => st.p.clone().add(new THREE.Vector3(0, 9, 0)), t0: T.lay1 + .2, t1: T.lay1 + 2.4 },
        { txt: reverse ? 'Ausdrehen zur offenen Seite' : 'Stimmt alles? Sonst abbrechen', at: st => st.p.clone().add(new THREE.Vector3(0, 9, 0)), t0: reverse ? T.turn0 : 7.7, t1: reverse ? T.turn1 + .3 : 8.5, cls: 'warn' },
        { txt: 'Laufen bis die Füsse abheben', at: st => st.p.clone().add(new THREE.Vector3(0, 9, 0)), t0: T.run0 + .3, t1: T.lift + .5 }
      ],
      at(t) {
        const p = P(t), lay = 1 - ss(T.lay0, T.lay1, t);
        const run = t < T.lay0 ? 0 : t < T.run0 ? (reverse ? .25 : .45) * (1 - ss(T.lay1 + 2, T.lay1 + 2.4, t) * .6) : Math.min(1, .5 + (t - T.run0) * .3);
        const air = ss(T.lift, T.lift + .5, t), sit = ss(T.sit, T.sit + 1.2, t);
        const surge = Math.sin(Math.max(0, t - T.lay1) * 2.2) * Math.exp(-Math.max(0, t - T.lay1) * 1.2) * .25 * ss(T.lay1 - .3, T.lay1, t);
        const pYaw = reverse ? Math.PI * (1 - ss(T.turn0, T.turn1, t)) : 0;
        pose(g, { p, yaw: 0, t, lay, ground: lay > 0 ? (lx, lz) => hAt(p.x + lx, p.z + lz) - p.y : null, groundY: -1.02, stand: sit < .5 ? 1 : 0, run: run * (1 - air), sit: air * .4 * (1 - sit), lean: (1 - lay) * .25 * (t < T.run0 + 3 ? 1 : 0), wingPitch: (surge - .05) * (1 - lay),
          brakeL: .12 + ss(T.lay1 - .2, T.lay1 + .4, t) * (1 - ss(T.lay1 + .8, T.lay1 + 1.6, t)) * .35, brakeR: .12 + ss(T.lay1 - .2, T.lay1 + .4, t) * (1 - ss(T.lay1 + .8, T.lay1 + 1.6, t)) * .35, flutter: .25, pilotYaw: pYaw });
        ws.set(Math.PI, .55, t);
        return { p, cu: [{ ...ll(46.67, 7.86), base: 2500, r: 600, top: 3000, a: .8 }, { ...ll(46.65, 7.80), base: 2600, r: 500, top: 3000, a: .7 }], cloudTime: t * 4, show: [0, 0, 0, 0] };
      },
      cam(t, st) {
        const p = st.p, D = s5(T.lift, (reverse ? T.sit : T.sit) + 3, t);
        const S = [
          [0, { pos: new THREE.Vector3(L.x + 13, GY + 16, L.z + 9), look: new THREE.Vector3(L.x, GY - 1, L.z - 6) }],
          [T.lay0, { pos: new THREE.Vector3(L.x + 14, GY + 4, L.z + 12), look: new THREE.Vector3(L.x, GY + 2, L.z - 5) }],
          [T.lay1, { pos: new THREE.Vector3(p.x + 9, p.y + 1.5, p.z + 9), look: new THREE.Vector3(p.x, p.y + 4.5, p.z) }],
          [T.run0, { pos: new THREE.Vector3(p.x + 11, p.y + 2.5, p.z + 6), look: new THREE.Vector3(p.x, p.y + 3, p.z) }],
          [T.lift + 1, { pos: new THREE.Vector3(p.x + 16, p.y + 4, p.z + 10), look: new THREE.Vector3(p.x, p.y + 3, p.z) }],
          [17 + (reverse ? 2 : 0), { pos: new THREE.Vector3(p.x + 18 + 10 * D, p.y + 8 + 6 * D, p.z - 22 - 12 * D), look: new THREE.Vector3(p.x, p.y + 1, p.z + 12) }]
        ];
        const c = keyCam(S, t, s5);
        return { ...c, near: .3 };
      }
    };
  };
}

export const MANOEUVRES = {
  start: { dur: 17, still: 6, summer: true, snow: 2900, exposure: .7, sun: { az: 150, el: 50 },
    steps: [
      { t: 0, h: 'Startcheck', p: 'Gurte zu, Retter, Kappe und Leinen frei, Wind und Luftraum prüfen.' },
      { t: 2.6, h: 'Aufziehen', p: 'A-Gurte in der Hand, Oberkörper vor, gleichmässig losgehen. Die Arme folgen dem Schirm.' },
      { t: 5.3, h: 'Kontrollieren', p: 'Kontrollblick nach oben: Kappe offen, über dir, Leinen frei. Vorschiessen kurz bremsen.' },
      { t: 7.7, h: 'Entscheiden', p: 'Stimmt alles? Nur dann weiter. Sonst abbrechen.' },
      { t: 8.5, h: 'Beschleunigen', p: 'Kräftig laufen, bis du abhebst. Erst in der Luft ins Gurtzeug setzen.' },
      { t: 12.6, h: 'In der Luft', p: 'Sitzen, Bremsen leicht, vom Hang weg fliegen.' },
    ],
    setup: startScene(false) },
  'start-rueckwaerts': { dur: 19, still: 7, summer: true, snow: 2900, exposure: .7, sun: { az: 150, el: 50 },
    steps: [
      { t: 0, h: 'Einhängen', p: 'Gesicht zum Schirm, Tragegurte gekreuzt. Wie du kreuzt, bestimmt die Seite, auf die du ausdrehst.' },
      { t: 2.4, h: 'Aufziehen', p: 'Mit den A-Gurten und einem Schritt zum Schirm hin aufziehen. Bei Wind dosiert, damit er dich nicht mitzieht.' },
      { t: 5.6, h: 'Kontrollieren', p: 'Schirm über dir stabilisieren, Kappe und Leinen prüfen. Du siehst ihn die ganze Zeit.' },
      { t: 8.6, h: 'Ausdrehen', p: 'Auf die richtige Seite ausdrehen, die Bremsen bleiben in der Hand.' },
      { t: 10.4, h: 'Loslaufen', p: 'Kräftig laufen und abheben. Falsch ausgedreht, Gurte verdreht? Dann abbrechen.' },
    ],
    setup: startScene(true) },
};
