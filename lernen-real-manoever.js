/**
 * Manöver, Start und Landung, Sicherheit, Acro, Thermik, Strecke und Regeln in der realistischen 3D-Technik.
 * Gleicher Aufbau wie lernen-real-szenen.js: { dur, steps, setup(E) -> { labels, at(t), cam(t, st) } }.
 */
import { keyCam, fly, lcg, pose, chase, windsock, track, cables, treeRow, house, flag, flight, boat } from './lernen-real-helfer.js';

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


// Landeplatz Höhematte Interlaken: Westwind, Endanflug nach Westen
function landevolte(E) {
  const { THREE, ll, hAt, V3, ss, s5 } = E;
  const LP = ll(46.6866, 7.8606), LY = hAt(LP.x, LP.z) + 1.02;
  const W = (u, v, h) => [LP.x + u, LY + h, LP.z - v];
  const keys = [];
  for (let i = 0; i <= 8; i++) { const a = i / 8 * Math.PI * 2, r = 55; keys.push([i, ...W(-90 + Math.sin(a) * r * 1.3, 120 + Math.sin(2 * a) * r * .45, 190 - i * 5)]); }
  keys.push([12, ...W(10, 92, 125)], [17, ...W(100, 90, 95)], [19.5, ...W(130, 58, 76)], [22, ...W(108, 4, 56)], [28, ...W(60, 0, 28)], [33.5, ...W(14, 0, 2.2)], [35.5, ...W(-2, 0, 0)], [40, ...W(-4, 0, 0)]);
  const P = track(THREE, keys);
  const trail = []; for (let t = 0; t < 35.5; t += .1) { const p = P(t); trail.push(p.x, p.y + .5, p.z); }
  E.flow([{ pts: trail, kind: 1 }]);
  const g = E.glider({ top: '#0f8a6a', accent: '#f4f1e8' });
  const ws = windsock(E, LP.x + 20, LP.z - 40);
  { const m1 = new THREE.MeshStandardMaterial({ color: 0xf2f2ee, roughness: .8 }), m2 = new THREE.MeshStandardMaterial({ color: 0xe8541e, roughness: .8 });
    const a = new THREE.Mesh(new THREE.BoxGeometry(12, .1, 2), m1), b = new THREE.Mesh(new THREE.BoxGeometry(2, .1, 12), m2); for (const m of [a, b]) { m.position.set(LP.x, LY - 1.0, LP.z); E.scene.add(m); } }
  E.trees(46.686, 7.86, 1300, 1400, [[LP.x, LP.z, 230]]);
  { const loc = [], r = lcg(9); for (let k = 0; k < 40; k++) { const z = LP.z + (r() - .5) * 160, y = LY + r() * 25, x0 = LP.x - 200 + r() * 80, pts = []; for (let x = x0; x < x0 + 300; x += 4) pts.push(x, y + Math.sin(x * .03 + k) * 1.2, z); loc.push({ pts, kind: 5 }); } E.flow(loc); }
  return {
    labels: [
      { txt: 'Positionsraum: Höhe abbauen', at: st => st.p.clone().add(new THREE.Vector3(0, 12, 0)), t0: 1, t1: 7.6 },
      { txt: 'Gegenanflug: mit dem Wind', at: st => st.p.clone().add(new THREE.Vector3(0, 12, 0)), t0: 8.6, t1: 16.6 },
      { txt: 'Queranflug', at: st => st.p.clone().add(new THREE.Vector3(0, 12, 0)), t0: 17.4, t1: 21.6 },
      { txt: 'Endanflug: gegen den Wind', at: st => st.p.clone().add(new THREE.Vector3(0, 12, 0)), t0: 22.4, t1: 30 },
      { txt: 'Wind', at: () => new THREE.Vector3(LP.x - 120, LY + 30, LP.z), t0: 22.5, t1: 30, cls: 'info' },
      { txt: 'Abfangen: beide Bremsen durch', at: st => st.p.clone().add(new THREE.Vector3(0, 10, 0)), t0: 33.2, t1: 37 }
    ],
    at(t) {
      const fl = ss(32.6, 34.6, t), land = ss(35.2, 35.8, t);
      const p = fly(g, P, Math.min(t, 35.3), { bank: 2.4 });
      if (t > 35.3) g.position.copy(P(t));
      g.userData.wing.rotation.x = -.04 - fl * .18 * (1 - land) + land * .1;
      g.userData.update({ brakeL: .12 + fl * .85, brakeR: .12 + fl * .85, flutter: .25, time: t, stand: ss(33.8, 34.4, t) > .5 ? 1 : 0, run: land * (1 - ss(36.2, 37.5, t)) * .6 + (1 - land) * ss(33.8, 34.4, t) * .2, lean: 0 });
      ws.set(Math.PI / 2, .6, t);
      return { p, cu: [{ ...ll(46.70, 7.92), base: 2400, r: 700, top: 2950, a: .8 }, { ...ll(46.66, 7.83), base: 2500, r: 600, top: 3000, a: .7 }], cloudTime: t * 4, show: [0, .65 * (1 - ss(34, 36, t)), 0, 0], local: ss(21, 23, t) * .5 };
    },
    cam(t, st) {
      const p = st.p;
      const S = [
        [0, { pos: new THREE.Vector3(p.x + 35, p.y + 14, p.z - 70), look: new THREE.Vector3(p.x, p.y - 8, p.z + 10) }],
        [8, { pos: new THREE.Vector3(p.x + 10, p.y + 16, p.z - 75), look: new THREE.Vector3(p.x, p.y - 10, p.z + 10) }],
        [15, { pos: new THREE.Vector3(p.x - 60, p.y + 18, p.z + 70), look: p.clone() }],
        [21, { pos: new THREE.Vector3(p.x + 40, p.y + 22, p.z + 80), look: p.clone() }],
        [27, { pos: new THREE.Vector3(p.x + 45, p.y + 8, p.z + 35), look: new THREE.Vector3(p.x - 30, p.y - 6, p.z) }],
        [33, { pos: new THREE.Vector3(p.x - 22, p.y + 3, p.z + 26), look: new THREE.Vector3(p.x, p.y + 2, p.z) }],
        [40, { pos: new THREE.Vector3(LP.x - 18, LY + 3, LP.z + 24), look: new THREE.Vector3(LP.x - 4, LY + 2, LP.z) }]
      ];
      const c = keyCam(S, t, s5);
      return { ...c, near: .3 };
    }
  };
}

// Aussenlandung auf einem Feld bei Matten: Westwind, Masten am Südrand, Baumreihe im Westen (Lee)
function aussenlandung(E) {
  const { THREE, ll, hAt, V3, ss, s5 } = E;
  const LP = ll(46.6800, 7.8760), LY = hAt(LP.x, LP.z) + 1.02, GY = LY - 1.02;
  const Wp = (u, v, h) => [LP.x + u, LY + h, LP.z - v], at = (u, v, h) => new THREE.Vector3(LP.x + u, GY + h, LP.z - v);
  const P = track(THREE, [[0, ...Wp(520, -40, 300)], [5, ...Wp(330, 0, 275)], [10, ...Wp(120, 50, 235)], [14, ...Wp(-80, 80, 195)], [16.5, ...Wp(-150, 130, 165)], [19, ...Wp(-80, 104, 132)],
    [25, ...Wp(170, 100, 88)], [28, ...Wp(232, 56, 62)], [30.5, ...Wp(200, 5, 42)], [33, ...Wp(112, 0, 22)], [37.5, ...Wp(30, 0, 3)], [39, ...Wp(8, 0, .3)], [40, ...Wp(0, 0, 0)], [44, ...Wp(-3, 0, 0)]]);
  const g = E.glider({ top: '#d8452b', accent: '#f4f1e8' });
  // Baumreihe im Westen und Hof im Südwesten: dahinter (östlich) Lee
  const rowPts = []; { const r = lcg(3); for (let v = -40; v <= 130; v += 7 + r() * 4) rowPts.push([LP.x - 205 + (r() - .5) * 6, LP.z - v, 17 + r() * 6]); } treeRow(E, rowPts, { seed: 4 });
  house(E, LP.x - 175, LP.z + 78, 12, 18, 6, .1); house(E, LP.x - 150, LP.z + 96, 9, 14, 7, .1, { wall: 0x9b7b56, roof: 0x5c5c5c });
  const fl = flag(E, LP.x - 120, LP.z + 40);
  // Masten mit Leitung am Südrand und quer im Osten
  const m1 = []; for (let u = -520; u <= 640; u += 115) m1.push([LP.x + u, LP.z + 122]); cables(E, m1, 16, { r: .09 });
  cables(E, [[LP.x + 330, LP.z + 122], [LP.x + 365, LP.z], [LP.x + 400, LP.z - 125], [LP.x + 435, LP.z - 250]], 14, { sag: 3 });
  E.trees(46.680, 7.876, 1100, 900, [[LP.x, LP.z, 330], [LP.x + 380, LP.z, 60]]);
  // Lee-Rotor hinter der Baumreihe, Grasströmung über dem Feld
  const rot = []; for (let k = 0; k < 6; k++) { const v = -20 + k * 26, pts = []; for (let a = 0; a <= 6.6; a += .12) pts.push(LP.x - 192 + 22 + Math.cos(a) * (14 + a * 2.6), GY + 13 + Math.sin(a) * (9 + a * 1.4), LP.z - v); rot.push({ pts, kind: 2 }); } E.flow(rot);
  { const loc = [], r = lcg(11); for (let k = 0; k < 34; k++) { const z = LP.z + (r() - .5) * 200, y = LY + r() * 18, x0 = LP.x - 160 + r() * 120, pts = []; for (let x = x0; x < x0 + 330; x += 4) pts.push(x, y + Math.sin(x * .03 + k) * 1.1, z); loc.push({ pts, kind: 5 }); } E.flow(loc); }
  const yawW = -Math.PI / 2;
  return {
    labels: [
      { txt: 'Grosses, freies Feld', at: () => at(0, 20, 12), t0: 1, t1: 5.4 },
      { txt: 'Masten = Kabel dazwischen', at: () => at(115 * 2 - 520 + 520 - 175, -122, 22), t0: 5.4, t1: 10, cls: 'warn' },
      { txt: 'Fahne: Wind von Westen', at: () => at(-120, -40, 11.5), t0: 11, t1: 15.4, cls: 'info' },
      { txt: 'Gegenanflug', at: st => st.p.clone().add(new THREE.Vector3(0, 11, 0)), t0: 19.5, t1: 26 },
      { txt: 'Endanflug gegen den Wind', at: st => st.p.clone().add(new THREE.Vector3(0, 10, 0)), t0: 30.5, t1: 36 },
      { txt: 'Lee hinter Bäumen: nicht hier', at: () => at(-165, 40, 30), t0: 36.5, t1: 44, cls: 'warn' }
    ],
    at(t) {
      let p;
      if (t < 40) {
        const flr = ss(37.6, 39.2, t);
        p = fly(g, P, Math.min(t, 39.7), { bank: 2.3 });
        g.userData.wing.rotation.x = -.04 - flr * .2;
        g.userData.update({ brakeL: .12 + flr * .85, brakeR: .12 + flr * .85, flutter: .25, time: t, stand: ss(35.6, 36.2, t) > .5 ? 1 : 0, run: ss(38.6, 39.4, t) * .3, lean: 0 });
      } else {
        p = P(t); const lay = ss(40.6, 42.8, t);
        pose(g, { p, yaw: yawW, t, lay, ground: lay > 0 ? (lx, lz) => GY - p.y + 0 * lx * lz : null, groundY: -1.02, stand: 1, run: .35 * (1 - ss(40, 41, t)), wingPitch: -ss(40, 40.8, t) * .5 * (1 - lay), brakeL: .9, brakeR: .9, pilotYaw: Math.PI * ss(41.4, 42.8, t), flutter: .2 });
      }
      fl.set(Math.PI / 2, .65, t);
      return { p, cu: [{ ...ll(46.70, 7.92), base: 2400, r: 700, top: 2950, a: .8 }, { ...ll(46.66, 7.83), base: 2500, r: 600, top: 3000, a: .7 }], cloudTime: t * 4,
        show: [0, 0, ss(35, 37, t) * .9, 0], local: ss(10, 12, t) * .5 };
    },
    cam(t, st) {
      const p = st.p, F = at(-120, -40, 0);
      const S = [
        [0, { pos: new THREE.Vector3(p.x + 30, p.y + 10, p.z - 14), look: new THREE.Vector3(p.x - 22, p.y - 9, p.z - 5) }],
        [5, { pos: new THREE.Vector3(p.x + 5, p.y + 18, p.z - 12), look: new THREE.Vector3(LP.x + 60, GY, LP.z + 122) }],
        [9.6, { pos: new THREE.Vector3(p.x + 5, p.y + 18, p.z - 12), look: new THREE.Vector3(LP.x - 40, GY, LP.z + 122) }],
        [11.4, { pos: new THREE.Vector3(F.x + 14, F.y + 5, F.z - 16), look: new THREE.Vector3(F.x, F.y + 7.5, F.z) }],
        [15, { pos: new THREE.Vector3(F.x + 18, F.y + 3, F.z - 10), look: new THREE.Vector3(F.x - 2, F.y + 8, F.z) }],
        [17, { pos: new THREE.Vector3(p.x + 40, p.y + 14, p.z + 70), look: p.clone() }],
        [25, { pos: new THREE.Vector3(p.x - 50, p.y + 18, p.z + 75), look: p.clone() }],
        [30, { pos: new THREE.Vector3(p.x + 30, p.y + 10, p.z + 55), look: new THREE.Vector3(p.x - 15, p.y - 4, p.z) }],
        [34.5, { pos: new THREE.Vector3(p.x + 22, p.y + 4, p.z + 22), look: new THREE.Vector3(p.x - 4, p.y, p.z) }],
        [37.6, { pos: new THREE.Vector3(p.x + 16, p.y + 3, p.z + 18), look: new THREE.Vector3(p.x - 2, p.y + 1.5, p.z) }],
        [39.5, { pos: new THREE.Vector3(LP.x + 18, LY + 3, LP.z + 20), look: new THREE.Vector3(LP.x + 3, LY + 1.5, LP.z) }],
        [44, { pos: new THREE.Vector3(LP.x + 40, LY + 8, LP.z + 12), look: new THREE.Vector3(LP.x - 100, GY + 6, LP.z - 20) }]
      ];
      return { ...keyCam(S, t, s5), near: .3 };
    }
  };
}

// Toplanding am Niederhorn: Wind aus Nordwest gegen die Felskante, Landung knapp hinter der Kante
function toplanding(E) {
  const { THREE, ll, hAt, ss, s5 } = E;
  const O = ll(46.71252, 7.77920), ex = .90, ez = -.44, bx = .44, bz = .90;   // a entlang der Kante (ONO), b hinter die Kante (SSO, mit dem Wind)
  const HE = hAt(O.x, O.z);
  const wx = (a, b) => O.x + a * ex + b * bx, wz = (a, b) => O.z + a * ez + b * bz;
  const Wv = (a, b, h) => new THREE.Vector3(wx(a, b), HE + h, wz(a, b));
  const G = (a, b, h) => new THREE.Vector3(wx(a, b), hAt(wx(a, b), wz(a, b)) + h, wz(a, b));
  const D = (p, a, b, h) => new THREE.Vector3(p.x + a * ex + b * bx, p.y + h, p.z + a * ez + b * bz);
  const K = [[0, -60, -45, 40], [4, -20, -45, 42], [6.5, 5, -25, 40], [9, 20, 10, 34], [11, 20, 40, 30], [12.5, 12, 50, 28], [17, 2, 25, 28], [21, -4, -5, 30], [24, -8, -35, 34],
    [27, -35, -50, 38], [31, -75, -48, 38], [33.5, -95, -35, 36], [36.5, -72, -15, 28], [39, -48, 4, 16], [41, -31, 18, 8], [43, -33, 19, 2.6], [44.5, -35, 16.5, 0]];
  const LPa = -35, LPb = 16.5, GL = () => hAt(wx(LPa, LPb), wz(LPa, LPb)) + 1.02;
  const P = track(THREE, K.map(([t, a, b, h]) => { const y = t >= 44.5 ? GL() : Math.max(HE + h, hAt(wx(a, b), wz(a, b)) + 1.02 + (t > 43 ? 0 : 2)); return [t, wx(a, b), y, wz(a, b)]; }));
  const g = E.glider({ top: '#f2b51d', accent: '#1d4f91' });
  const wind = [5.2 * bx, 5.2 * bz], yawUp = Math.atan2(-bx, -bz);
  // Strömung: aus Nordwest den Hang hinauf, über die Kante, dahinter Lee-Rotor
  const lines = [], r = lcg(21);
  for (let a = -150; a <= 110; a += 13) for (const agl of [8, 22, 40]) { const pts = [], aa = a + (r() - .5) * 8;
    for (let b = -300; b <= 45; b += 6) { const gh = hAt(wx(aa, b), wz(aa, b)), sq = 1 - .45 * Math.exp(-((b / 45) ** 2)); pts.push(wx(aa, b), Math.max(gh + agl * sq, gh + 3), wz(aa, b)); }
    for (let k = 0; k < 3; k++) for (let i = 4; i < pts.length - 3; i += 3) pts[i] = (pts[i - 3] + pts[i] * 2 + pts[i + 3]) / 4;
    lines.push({ pts, kind: 0 }); }
  const rot = []; for (let k = 0; k < 7; k++) { const a = -110 + k * 30, pts = []; for (let q = 0; q <= 6.6; q += .12) { const b = 95 + Math.cos(q) * (12 + q * 2.4), gh = hAt(wx(a, b), wz(a, b)); pts.push(wx(a, b), gh + 14 + Math.sin(-q) * (8 + q * 1.2), wz(a, b)); } rot.push({ pts, kind: 2 }); }
  E.flow(lines); E.flow(rot);
  return {
    labels: [
      { txt: 'Landeplatz oben anschauen', at: () => G(LPa, LPb, 8), t0: .5, t1: 6 },
      { txt: 'Aufwind vor der Kante', at: () => Wv(-40, -70, 0), t0: 1, t1: 6.5, cls: 'info' },
      { txt: 'Zu hoch, zu weit hinten', at: st => st.p.clone().add(new THREE.Vector3(0, 11, 0)), t0: 9.4, t1: 12.6, cls: 'warn' },
      { txt: 'Lee: Rotor hinter der Kante', at: () => G(-20, 95, 30), t0: 10, t1: 16, cls: 'warn' },
      { txt: 'Abbruch: zurück ins Freie', at: st => st.p.clone().add(new THREE.Vector3(0, 11, 0)), t0: 13, t1: 21.5 },
      { txt: 'Knapp hinter der Kante, gegen den Wind', at: st => st.p.clone().add(new THREE.Vector3(0, 10, 0)), t0: 37, t1: 42.5 },
      { txt: 'Schirm sofort herunterholen', at: st => st.p.clone().add(new THREE.Vector3(0, 7, 0)), t0: 45, t1: 49 }
    ],
    at(t) {
      let p;
      if (t < 44.5) {
        const flr = ss(42.6, 44.3, t);
        p = fly(g, P, t, { bank: 2.2, wind });
        if (t > 41.5) { const k = ss(41.5, 43, t), y0 = g.rotation.y; let d = yawUp - y0; d = Math.atan2(Math.sin(d), Math.cos(d)); g.rotation.set(0, y0 + d * k, 0, 'YXZ'); }
        g.userData.wing.rotation.x = -.04 - flr * .16;
        g.userData.update({ brakeL: .14 + flr * .7, brakeR: .14 + flr * .7, flutter: .35, time: t, stand: ss(40, 40.6, t) > .5 ? 1 : 0, lean: 0 });
      } else {
        p = P(t); const lay = ss(45.6, 47.6, t), gy = p.y - 1.02;
        pose(g, { p, yaw: yawUp, t, lay, ground: lay > 0 ? (lx, lz) => { const v = g.localToWorld(new THREE.Vector3(lx, 0, lz)); return hAt(v.x, v.z) - p.y; } : null, groundY: -1.02, stand: 1, run: .25 * (1 - ss(44.5, 45.4, t)),
          wingPitch: -ss(44.8, 45.6, t) * .45 * (1 - lay), brakeL: .95, brakeR: .95, pilotYaw: Math.PI * ss(44.8, 46.2, t), flutter: .45 * (1 - lay) });
        void gy;
      }
      return { p, cu: [{ ...ll(46.74, 7.70), base: 2600, r: 700, top: 3100, a: .75 }, { ...ll(46.69, 7.83), base: 2700, r: 600, top: 3100, a: .7 }], cloudTime: t * 4, show: [.75 * (1 - ss(40, 43, t)), 0, ss(9, 10.5, t) * (1 - ss(17, 19, t)) * .9 + ss(42, 44, t) * 0, 0] };
    },
    cam(t, st) {
      const p = st.p;
      const S = [
        [0, { pos: D(p, -30, -60, 8), look: D(p, 10, 15, -8) }],
        [8.5, { pos: D(p, -60, -5, 14), look: D(p, 0, 12, -4) }],
        [12.5, { pos: D(p, -55, -20, 12), look: D(p, 0, 12, -3) }],
        [21, { pos: D(p, -35, -45, 6), look: p.clone() }],
        [27, { pos: D(p, 40, -55, 10), look: p.clone() }],
        [33, { pos: D(p, 30, -60, 12), look: p.clone() }],
        [37, { pos: D(p, -30, -40, 8), look: D(p, 8, 8, -5) }],
        [41.5, { pos: D(p, -22, -14, 4), look: D(p, 0, 3, -1) }],
        [44.5, { pos: G(-18, 6, 4), look: G(-35, 17, 1.5) }],
        [49, { pos: G(-14, 2, 6), look: G(-36, 19, 1.2) }]
      ];
      return { ...keyCam(S, t, s5), near: .3 };
    }
  };
}

// Gemeinsame Wolken für Szenen in freier Luft
const SKY = (ll, t) => ({ cu: [{ ...ll(46.74, 7.86), base: 2500, r: 650, top: 3100, a: .8 }, { ...ll(46.66, 7.76), base: 2600, r: 550, top: 3000, a: .7 }, { ...ll(46.70, 7.95), base: 2550, r: 600, top: 3050, a: .75 }], cloudTime: t * 4 });
const lab = (THREE, h = 8) => st => st.p.clone().add(new THREE.Vector3(0, h, 0));

// Klapper: aktiv fliegen, kleiner Klapper, grosser Seitenklapper, Öffnen, Frontklapper (vor dem Hang oberhalb des Thunersees)
function klapper(E) {
  const { THREE, ll, ss, s5 } = E;
  const g = E.glider({ top: '#2a7bd6', accent: '#f2c230' });
  const pulse = (a, b, t) => ss(a, a + (b - a) * .25, t) * (1 - ss(b - (b - a) * .3, b, t));
  const F = t => ({ fold: .2 * pulse(4.9, 6.5, t) + .72 * ss(8.1, 8.5, t) * (1 - ss(12.6, 14.4, t)), front: ss(16.6, 16.95, t) * (1 - ss(17.7, 18.7, t)) });
  const rate = t => { const f = F(t).fold; return f * .55 - ss(8.5, 9.5, t) * (1 - ss(12.6, 14.4, t)) * .3; };   // Wert > 0 = Linkskurve
  const p0 = ll(46.690, 7.785), Y0 = 1420;
  const path = t => flight(THREE, t, { p0: new THREE.Vector3(p0.x, Y0, p0.z), yaw0: Math.PI / 2 - .15, rate, speed: t => 10 - F(t).front * 4 - F(t).fold * 1.2, sink: t => 1.2 + F(t).front * 2.5 + F(t).fold * 1.5 });
  return {
    labels: [
      { txt: 'Druck spüren, aktiv bremsen', at: lab(THREE, 4.5), t0: .5, t1: 4.3 },
      { txt: 'Druck lässt nach: nachbremsen', at: lab(THREE, 4.5), t0: 4.7, t1: 7.6 },
      { txt: 'Gewicht zur offenen Seite, Richtung halten', at: lab(THREE, 4.5), t0: 8.6, t1: 12.2, cls: 'warn' },
      { txt: 'Geklappte Seite: lang und ruhig pumpen', at: lab(THREE, 4.5), t0: 12.5, t1: 15.8 },
      { txt: 'Frontklapper', at: lab(THREE, 4.5), t0: 16.7, t1: 18.6, cls: 'warn' },
      { txt: 'Vorschiessen: kurz anbremsen', at: lab(THREE, 4.5), t0: 18.9, t1: 21.5 }
    ],
    at(t) {
      const { p, yaw } = path(t), f = F(t);
      const nod = Math.sin(t * 2.1) * .11 * (1 - ss(4, 4.6, t)) + Math.sin(t * 1.7 + 1) * .03;
      const shoot = Math.sin(Math.max(0, t - 18.2) * 2.4) * Math.exp(-Math.max(0, t - 18.2) * .8) * .5 * ss(18, 18.4, t);
      const active = .14 + Math.max(0, nod) * 1.4;
      const bL = active + .45 * pulse(5.2, 6.4, t) + (ss(12.8, 13, t) * (1 - ss(14.2, 14.6, t))) * .45 * Math.max(0, Math.sin((t - 12.8) * 4.2)) + ss(18.7, 19, t) * (1 - ss(19.8, 20.4, t)) * .45;
      const bR = active + ss(8.4, 8.9, t) * (1 - ss(12.6, 13.6, t)) * .28 + ss(18.7, 19, t) * (1 - ss(19.8, 20.4, t)) * .45;
      const roll = f.fold * .3 + Math.sin(t * 1.3) * .03, wp = nod - f.front * .12 + shoot;
      pose(g, { p, yaw, roll, t, wingPitch: wp, fold: f.fold, foldSide: -1, front: f.front, brakeL: bL, brakeR: bR, flutter: .3 + f.fold * .6, pilotRoll: -f.fold * .35 });
      return { p, ...SKY(ll, t) };
    },
    cam(t, st) {
      const p = st.p, yaw = path(t).yaw;
      const S = [[0, chase(THREE, p, yaw, -9, 2.5, -13, 3.5)], [8, chase(THREE, p, yaw, -12, 4, -10, 3.5)], [12.5, chase(THREE, p, yaw, -7, 5, -14, 3.5)],
        [16.3, chase(THREE, p, yaw, -15, 2.5, -3, 3.5)], [22, chase(THREE, p, yaw, -11, 3, 9, 3.5)], [26, chase(THREE, p, yaw, -14, 4, -8, 3.5)]];
      return { ...keyCam(S, t, s5), near: .3 };
    }
  };
}

// Sackflug, Trudeln, Full Stall über dem Brienzersee (Sicherheitstraining mit Boot)
const LAKE = { lat: 46.7215, lon: 7.9490, y: 564 };
function stall(E) {
  const { THREE, ll, ss, s5 } = E;
  const g = E.glider({ top: '#c23b6a', accent: '#f4f1e8' });
  const L0 = ll(LAKE.lat, LAKE.lon), Y0 = LAKE.y + 950;
  const bt = boat(E, L0.x + 60, L0.z + 40, LAKE.y, 2.0);
  const S = t => {
    const d = ss(3.4, 5, t) * (1 - ss(8.6, 9.4, t)), sp = ss(11.8, 13, t) * (1 - ss(14.6, 15.4, t)), fs = ss(19.6, 20.6, t) * (1 - ss(24.8, 25.8, t));
    return { d, sp, fs };
  };
  const path = t => flight(THREE, t, { p0: new THREE.Vector3(L0.x - 120, Y0, L0.z + 60), yaw0: 2.0,
    rate: t => -S(t).sp * 2.6 - ss(15.4, 16.2, t) * (1 - ss(16.2, 17.4, t)) * .5, speed: t => { const q = S(t); return 10 * (1 - q.d * .85) * (1 - q.fs) * (1 - q.sp * .7); }, sink: t => { const q = S(t); return 1.2 + q.d * 3.4 + q.sp * 5 + q.fs * 7; } });
  return {
    labels: [
      { txt: 'Über dem See: Boot und Funk bereit', at: lab(THREE, 4.5), t0: .4, t1: 3, cls: 'info' },
      { txt: 'Sackflug: leise, sinkt senkrecht', at: lab(THREE, 4.5), t0: 4.6, t1: 8.4, cls: 'warn' },
      { txt: 'Hände ganz hoch', at: lab(THREE, 4.5), t0: 8.5, t1: 10.6 },
      { txt: 'Trudeln: sofort freigeben', at: lab(THREE, 4.5), t0: 12.2, t1: 15.6, cls: 'warn' },
      { txt: 'Full Stall: Kappe fällt zurück', at: lab(THREE, 4.5), t0: 20.2, t1: 24.6, cls: 'warn' },
      { txt: 'Vorschiessen dosiert abfangen', at: lab(THREE, 4.5), t0: 26, t1: 29.5 }
    ],
    at(t) {
      const { p, yaw } = path(t), q = S(t);
      const shoot = (a, k) => Math.sin(Math.max(0, t - a) * 2.3) * Math.exp(-Math.max(0, t - a) * .9) * k * ss(a - .2, a + .2, t);
      const wp = -q.d * .28 - q.fs * .35 + shoot(9, .45) + shoot(15.2, .3) + shoot(25.6, .6) + Math.sin(t * 2) * .02;
      const hands = .12 + ss(3, 4.2, t) * (1 - ss(8.4, 8.8, t)) * .45 + ss(19, 20, t) * (1 - ss(24.6, 25.4, t)) * .88;
      const catchB = ss(26, 26.3, t) * (1 - ss(27, 27.6, t)) * .4 + ss(9.5, 9.7, t) * (1 - ss(10.2, 10.6, t)) * .3;
      const bR = hands + catchB + ss(11.4, 12, t) * (1 - ss(14.4, 14.7, t)) * .85, bL = hands + catchB;
      pose(g, { p, yaw, cy: q.sp ? 3.5 * q.sp : 0, roll: -q.sp * .25 + Math.sin(t * 1.3) * .03, t, wingPitch: wp, stall: q.fs * .95 + q.sp * .25, brakeL: Math.min(1, bL), brakeR: Math.min(1, bR), flutter: .3 + q.d * .9 + q.fs * 1.2, pilotPitch: q.fs * .25 });
      return { p, ...SKY(ll, t) };
    },
    cam(t, st) {
      const p = st.p, yaw = path(t).yaw;
      const K = [[0, chase(THREE, p, yaw, -24, 6, 6, 0)], [3, chase(THREE, p, yaw, -14, 3, -12, 3)], [8.6, chase(THREE, p, yaw, -16, 2, -2, 3)],
        [11.4, chase(THREE, p, yaw, -12, 10, -10, 2)], [16, { pos: new THREE.Vector3(p.x + 14, p.y + 9, p.z + 12), look: new THREE.Vector3(p.x, p.y + 2, p.z) }], [19, chase(THREE, p, yaw, -15, 3, -6, 2)],
        [25, chase(THREE, p, yaw, -16, 2, 2, 3)], [30, chase(THREE, p, yaw, -13, 4, -10, 3)]];
      return { ...keyCam(K, t, s5), near: .3 };
    }
  };
}

// Abstiegshilfen: Ohren, B-Stall, Steilspirale (über dem Thunersee)
function abstieg(E) {
  const { THREE, ll, ss, s5 } = E;
  const g = E.glider({ top: '#2f9e5a', accent: '#f4f1e8' });
  const p0 = ll(46.684, 7.775);
  const ears = t => ss(.6, 1.8, t) * (1 - ss(7.8, 8.8, t)), bst = t => ss(9.6, 10.8, t) * (1 - ss(15.6, 16.3, t));
  const rate = t => .6 * ss(17, 19.5, t) + 1.8 * ss(19.5, 23.5, t) - 2.4 * ss(28, 34.5, t);
  const path = t => flight(THREE, t, { p0: new THREE.Vector3(p0.x, 1650, p0.z), yaw0: 1.2, rate, speed: t => 10 - 1 * ears(t) - 9.4 * bst(t) + rate(t) * 5, sink: t => 1.2 + 2.2 * ears(t) + 6.3 * bst(t) + rate(t) * 5.2 });
  return {
    labels: [
      { txt: 'Ohren: sinkt mehr, fliegt vorwärts', at: lab(THREE, 4.5), t0: 2, t1: 8 },
      { txt: 'B-Stall: senkrecht sinken', at: lab(THREE, 4.5), t0: 11, t1: 15.5 },
      { txt: 'Spirale langsam einleiten', at: lab(THREE, 4.5), t0: 17.3, t1: 22.5 },
      { txt: 'Über 10 m/s Sinken, hohe Fliehkraft', at: lab(THREE, 4.5), t0: 24, t1: 28, cls: 'warn' },
      { txt: 'Über mehrere Runden ausleiten', at: lab(THREE, 4.5), t0: 28.6, t1: 34 }
    ],
    at(t) {
      const { p, yaw } = path(t), r = rate(t), e = ears(t), b = bst(t);
      const shoot = Math.sin(Math.max(0, t - 16.2) * 2.4) * Math.exp(-Math.max(0, t - 16.2) * .9) * .3 * ss(16, 16.4, t);
      const inner = .12 + Math.min(1, r / 1.2) * .35 * (1 - ss(28, 34, t) * .7);
      pose(g, { p, yaw, roll: Math.min(1.15, r * .5) + Math.sin(t * 1.3) * .02, pitch: r * .08, t, wingPitch: -b * .16 + shoot + Math.sin(t * 2.1) * .02, ears: e, bst: b, brakeL: inner, brakeR: .12, flutter: .3 + b * 1.1 + e * .4, pilotRoll: -Math.min(.5, r * .2) });
      return { p, ...SKY(ll, t) };
    },
    cam(t, st) {
      const p = st.p, yaw = path(t).yaw;
      const K = [[0, chase(THREE, p, yaw, -10, 2.5, -14, 3.5)], [8.5, chase(THREE, p, yaw, -14, 3, -6, 3)], [12, chase(THREE, p, yaw, -12, 6, 8, 3)], [17, chase(THREE, p, yaw, 9, 3, -13, 3)],
        [23, chase(THREE, p, yaw, 10, 1, -9, 3)], [29, chase(THREE, p, yaw, 13, 6, -6, 2)], [36, chase(THREE, p, yaw, -10, 3, -14, 3)]];
      return { ...keyCam(K, t, s5), near: .3 };
    }
  };
}

// Notschirm: unkontrollierbarer Schirm, Griff, werfen, Hauptschirm einholen, landen mit Abrollen (Feld bei Matten)
function notschirm(E) {
  const { THREE, ll, hAt, ss, s5 } = E;
  const g = E.glider({ top: '#3b5bd6', accent: '#f2c230' }), rs = E.reserve({});
  const C = ll(46.6815, 7.8705), GY = hAt(C.x, C.z), sp = t => 1 - ss(5, 7, t);
  const raw = t => flight(THREE, t, { p0: new THREE.Vector3(C.x, GY + 125, C.z), yaw0: .4, rate: t => 2.1 * sp(t), speed: t => 8 * sp(t) + .9, sink: t => 7.5 * sp(t) + 5.3 * ss(6.5, 8.5, t) + 1.5 * (1 - ss(6.5, 8.5, t)) * (1 - sp(t)) });
  let tL = 28; for (let u = 9; u < 28; u += .05) { const q = raw(u); if (q.p.y <= hAt(q.p.x, q.p.z) + 1.02) { tL = u; break; } }
  const path = t => { const q = raw(Math.min(t, tL)); q.p.y = Math.max(q.p.y, hAt(q.p.x, q.p.z) + 1.02); return q; };
  E.trees(46.6815, 7.8705, 900, 500, [[C.x, C.z, 160]]);
  return {
    labels: [
      { txt: 'Nicht mehr kontrollierbar', at: lab(THREE, 4.5), t0: .5, t1: 3, cls: 'warn' },
      { txt: 'Zum Griff schauen', at: lab(THREE, 1.2), t0: 3, t1: 4.5 },
      { txt: 'Kräftig in den freien Raum werfen', at: lab(THREE, 4.5), t0: 4.6, t1: 8 },
      { txt: 'Hauptschirm einholen', at: lab(THREE, 3), t0: 8.6, t1: 13.5 },
      { txt: 'Füsse zusammen, abrollen', at: lab(THREE, 3), t0: tL - 4, t1: tL + 3 }
    ],
    at(t) {
      const { p, yaw } = path(t), throwK = ss(4.5, 5.6, t), op = ss(5.6, 7.2, t), inn = ss(8.6, 11.5, t), land = ss(tL, tL + .7, t), down = ss(tL + 1, tL + 4, t);
      const spin = sp(t);
      // Hauptschirm: Klapper und Drehen, dann eingeholt (Stall, hängt hinten), am Boden ausgelegt
      const lay = ss(tL + .5, tL + 3, t);
      pose(g, { p, yaw, roll: .9 * spin, t, cy: 0, fold: .8 * spin + .3 * (1 - spin) * (1 - inn), foldSide: -1, stall: .55 * (1 - spin) + .4 * inn, wingPitch: (-.5 * (1 - spin) - 1.0 * inn) * (1 - lay), wingRoll: .3 * (1 - spin) * (1 - inn),
        brakeL: .3 + .6 * inn, brakeR: .3 + .6 * inn, flutter: 1.2, stand: t > 6.5 ? 1 : 0, sit: 0, pilotPitch: -1.35 * land, pilotRoll: -.3 * spin, lay, ground: lay > 0 ? (lx, lz) => GY - p.y : null, groundY: -1.02 });
      if (t > tL) g.position.y -= land * .6;
      // Retter: aus dem Container seitlich weg, öffnet, zieht nach oben; nach der Landung fällt er um
      const side = new THREE.Vector3(Math.cos(yaw), 0, -Math.sin(yaw)), up = new THREE.Vector3(0, 1, 0);
      rs.visible = t > 4.5;
      const out = side.clone().multiplyScalar(throwK * 5 * (1 - op * .9)).add(up.clone().multiplyScalar(1.1 + throwK * 1.5 * (1 - op)));
      rs.position.copy(p).add(out); rs.position.y -= land * .6;
      rs.rotation.set(0, 0, 0); rs.rotateOnWorldAxis(new THREE.Vector3(-side.z, 0, side.x), (1 - op) * 1.3 * (1 - throwK * .3) + down * 1.45);
      rs.userData.set(Math.max(.02, op * (1 - down * .85)), t);
      return { p, ...SKY(ll, t) };
    },
    cam(t, st) {
      const p = st.p, yaw = path(t).yaw;
      const K = [[0, chase(THREE, p, yaw, -9, 2, -11, 3)], [4.3, chase(THREE, p, yaw, -8, 1, -9, 1.5)], [5.6, { pos: new THREE.Vector3(p.x + 16, p.y + 1, p.z + 14), look: new THREE.Vector3(p.x, p.y + 3, p.z) }],
        [9, { pos: new THREE.Vector3(p.x + 15, p.y + 3, p.z + 12), look: new THREE.Vector3(p.x, p.y + 4, p.z) }], [Math.max(14, tL - 5), { pos: new THREE.Vector3(p.x + 14, p.y - 4, p.z + 10), look: new THREE.Vector3(p.x, p.y + 3, p.z) }],
        [tL, { pos: new THREE.Vector3(p.x + 12, p.y + 1, p.z + 10), look: new THREE.Vector3(p.x, p.y + 1.5, p.z) }], [28, { pos: new THREE.Vector3(p.x + 13, p.y + 3, p.z + 11), look: new THREE.Vector3(p.x, p.y, p.z) }]];
      return { ...keyCam(K, t, s5), near: .3 };
    }
  };
}

// Sicherheitstraining (SIV) über dem Brienzersee: Boot, Funk, Pendeln, Klapper und Abstiegshilfen
function siv(E) {
  const { THREE, ll, ss, s5 } = E;
  const g = E.glider({ top: '#e0662a', accent: '#1d3f7a' });
  const L0 = ll(LAKE.lat, LAKE.lon);
  const wo = t => ss(6, 7, t) * (1 - ss(13.2, 14, t)), fr = t => ss(14.3, 14.6, t) * (1 - ss(15.2, 15.9, t)), ea = t => ss(16.2, 16.9, t) * (1 - ss(17.6, 18.2, t)), spi = t => ss(18.4, 19.4, t) * (1 - ss(20.4, 22, t));
  const rate = t => wo(t) * 1.05 * Math.sin((t - 6) * Math.PI * 2 / 3.3) + spi(t) * 1.4 + .05;
  const path = t => flight(THREE, t, { p0: new THREE.Vector3(L0.x - 260, LAKE.y + 200, L0.z + 120), yaw0: 2.0, rate, speed: t => 10.5 + wo(t) * 1.5 * Math.cos((t - 6) * Math.PI * 4 / 3.3) - fr(t) * 4 + spi(t) * 5, sink: t => 1.3 + wo(t) * .8 + fr(t) * 2.5 + ea(t) * 2 + spi(t) * 6 });
  const pb = path(0).p, bt = boat(E, pb.x + Math.sin(2) * 330 + Math.cos(2) * 40, pb.z + Math.cos(2) * 330 - Math.sin(2) * 40, LAKE.y, 2.4);
  return {
    labels: [
      { txt: 'Rettungsboot, Sicherheitstrainer am Funk', at: () => new THREE.Vector3(bt.position.x, LAKE.y + 5, bt.position.z), t0: .4, t1: 3.4, cls: 'info' },
      { txt: 'Pendeln kennenlernen', at: lab(THREE, 4.5), t0: 6.5, t1: 13.5 },
      { txt: 'Frontklapper', at: lab(THREE, 4.5), t0: 14.3, t1: 15.9, cls: 'warn' },
      { txt: 'Ohren', at: lab(THREE, 4.5), t0: 16.3, t1: 18 },
      { txt: 'Steilspirale', at: lab(THREE, 4.5), t0: 18.6, t1: 20.6 },
      { txt: 'Über Land nicht allein üben', at: lab(THREE, 4.5), t0: 21.5, t1: 26, cls: 'warn' }
    ],
    at(t) {
      const { p, yaw } = path(t), r = rate(t), w = wo(t), f = fr(t), e = ea(t);
      const swing = w * .3 * Math.cos((t - 6) * Math.PI * 4 / 3.3);
      const shoot = Math.sin(Math.max(0, t - 15.6) * 2.4) * Math.exp(-Math.max(0, t - 15.6) * .9) * .4 * ss(15.4, 15.8, t);
      pose(g, { p, yaw, roll: Math.max(-1, Math.min(1.1, r * .62)), t, wingPitch: swing - f * .12 + shoot + Math.sin(t * 2) * .02, front: f, ears: e, brakeL: .12 + Math.max(0, r) * .4, brakeR: .12 + Math.max(0, -r) * .4, flutter: .3 + f + e * .4, pilotRoll: r * .15 });
      return { p, ...SKY(ll, t) };
    },
    cam(t, st) {
      const p = st.p, yaw = path(t).yaw, B = bt.position;
      const K = [[0, { ...chase(THREE, p, yaw, 3, 12, 20, 0), look: p.clone().add(B.clone().sub(p).normalize().multiplyScalar(40)) }], [3.4, { ...chase(THREE, p, yaw, 6, 11, 18, 0), look: p.clone().add(B.clone().sub(p).normalize().multiplyScalar(30)) }],
        [5.5, chase(THREE, p, yaw, -18, 4, -10, 3)], [10, chase(THREE, p, yaw, -20, 2, 4, 3)], [14, chase(THREE, p, yaw, -12, 3, -12, 3)], [18.2, chase(THREE, p, yaw, -14, 4, 10, 3)],
        [21.5, chase(THREE, p, yaw, -14, 12, 22, -10)], [26, chase(THREE, p, yaw, -15, 4, -8, 3)]];
      return { ...keyCam(K, t, s5), near: .3 };
    }
  };
}

// Baum- und Wasserlandung: in die Krone gegen den Wind, festhalten; Wasser: weg vom Schirm
function baumWasser(E) {
  const { THREE, ll, hAt, ss, s5 } = E;
  const g = E.glider({ top: '#7a3fb0', accent: '#f2c230' }), sw = E.glider({ top: '#7a3fb0' }); sw.userData.wing.visible = false; sw.visible = false;
  const T = ll(46.6840, 7.8680), TY = hAt(T.x, T.z);
  const pts = [[T.x, T.z, 27], [T.x - 7, T.z + 6, 24], [T.x - 4, T.z - 8, 25], [T.x + 3, T.z + 11, 22], [T.x - 12, T.z - 2, 23]]; treeRow(E, pts, { seed: 8 });
  const crowns = []; { const r = lcg(8); for (const [x, z, h0] of pts) { const h = h0 * (.85 + r() * .3); r(); crowns.push([x, z, hAt(x, z) + h * .62, h * .3, h * .38]); } }
  const crownY = (x, z) => { let y = -1e9; for (const [cx, cz, cy, rx, ry] of crowns) { const d = Math.hypot(x - cx, z - cz) / rx; if (d < 1) y = Math.max(y, cy + ry * Math.sqrt(1 - d * d)); } return y; };
  E.trees(46.684, 7.868, 1000, 700, [[T.x, T.z, 120]]);
  const W = ll(46.6745, 7.8080), WY = 558;
  // Teil 1: Anflug gegen Westwind in die Krone
  const P1 = track(THREE, [[0, T.x + 150, TY + 48, T.z + 4], [3, T.x + 85, TY + 36, T.z + 2], [6, T.x + 22, TY + 21, T.z], [6.8, T.x + 12, TY + 17, T.z], [7.5, T.x + 10.5, TY + 15.5, T.z], [15, T.x + 10.5, TY + 15.5, T.z]]);
  // Teil 2: Wasser
  const P2 = track(THREE, [[15, W.x + 240, WY + 40, W.z + 10], [18, W.x + 110, WY + 14, W.z + 4], [20.4, W.x + 18, WY + 2.4, W.z], [21.2, W.x + 8, WY + .4, W.z], [22, W.x + 5, WY - .2, W.z], [30, W.x + 5, WY - .2, W.z]]);
  const yawW = -Math.PI / 2;
  return {
    labels: [
      { txt: 'Gegen den Wind, langsam in die Krone', at: lab(THREE, 4.5), t0: 1, t1: 6.5 },
      { txt: 'Beine zusammen, Gesicht schützen', at: lab(THREE, 3), t0: 5.4, t1: 7.6, cls: 'warn' },
      { txt: 'Festhalten, warten: Rega 1414 oder 112', at: lab(THREE, 3), t0: 8, t1: 14.8, cls: 'info' },
      { txt: 'Zu wenig Höhe über dem See', at: lab(THREE, 4.5), t0: 15.5, t1: 20, cls: 'warn' },
      { txt: 'Sofort weg vom Schirm und den Leinen', at: st => st.q.clone().add(new THREE.Vector3(0, 2.5, 0)), t0: 22.4, t1: 30, cls: 'warn' }
    ],
    at(t) {
      let p, q;
      if (t < 15) {
        p = t < 7 ? fly(g, P1, t, { bank: 2 }) : P1(t);
        const fl = ss(5, 6.3, t), lay = ss(6.6, 8.2, t), flip = t > 6.6;
        pose(g, { p, yaw: flip ? -yawW : yawW, t, wingPitch: -fl * .15 * (1 - lay), brakeL: .12 + fl * .6, brakeR: .12 + fl * .6, flutter: .3 * (1 - lay), stand: t > 5.2 ? 1 : 0, sit: 0, pilotYaw: flip ? Math.PI : 0,
          lay, ground: lay > 0 ? (lx, lz) => { const v = g.localToWorld(new THREE.Vector3(lx, 0, lz)); const c = crownY(v.x, v.z); return (c > -1e8 ? c : hAt(v.x, v.z)) - p.y - .2; } : null, groundY: -1.02, pilotRoll: Math.sin(t * 1.4) * .05 * lay });
        q = p; sw.visible = false; g.userData.pilot.visible = true;
      } else {
        const tt = Math.min(t, 21.6), lay = ss(21.2, 23.5, t);
        p = t < 21.6 ? fly(g, P2, tt, { bank: 2 }) : P2(t);
        const fl = ss(19.6, 20.8, t);
        pose(g, { p, yaw: yawW, t, wingPitch: (-fl * .15) * (1 - lay), brakeL: .12 + fl * .8, brakeR: .12 + fl * .8, flutter: .3 * (1 - lay), stand: t > 19.6 ? 1 : 0, lay, ground: lay > 0 ? () => WY + .05 - p.y : null, groundY: -1.02 });
        // Pilot schwimmt seitlich weg, Schirm bleibt liegen
        const away = ss(22.6, 29, t);
        g.userData.pilot.visible = t < 22.4; sw.visible = t >= 22.4;
        q = new THREE.Vector3(p.x + away * 2, WY - .2, p.z - away * 9);
        pose(sw, { p: q, yaw: Math.PI, t, stand: 1, lean: .9, run: .5, pilotPitch: .2 });
      }
      return { p, q, ...SKY(ll, t) };
    },
    cam(t, st) {
      const p = st.p, q = st.q || p;
      const K = [[0, { pos: new THREE.Vector3(p.x + 18, p.y + 4, p.z + 20), look: p.clone() }], [3.8, { pos: new THREE.Vector3(p.x + 16, p.y + 3, p.z + 20), look: p.clone() }], [6, { pos: new THREE.Vector3(T.x + 30, TY + 14, T.z + 26), look: new THREE.Vector3(T.x + 4, TY + 16, T.z) }],
        [9, { pos: new THREE.Vector3(T.x + 22, TY + 10, T.z + 16), look: new THREE.Vector3(T.x + 4, TY + 15, T.z) }], [14.95, { pos: new THREE.Vector3(T.x + 26, TY + 8, T.z + 12), look: new THREE.Vector3(T.x + 4, TY + 15, T.z) }],
        [15, { pos: new THREE.Vector3(p.x + 25, p.y + 6, p.z + 25), look: p.clone() }], [19.5, { pos: new THREE.Vector3(p.x + 16, p.y + 3, p.z + 18), look: p.clone() }],
        [22.4, { pos: new THREE.Vector3(W.x + 22, WY + 6, W.z + 14), look: new THREE.Vector3(W.x + 2, WY + .5, W.z - 2) }], [30, { pos: new THREE.Vector3(W.x + 24, WY + 9, W.z + 10), look: new THREE.Vector3(q.x - 3, WY, q.z + 2) }]];
      return { ...keyCam(K, t, s5), near: .3 };
    }
  };
}

// ---------- Acro über dem Brienzersee (kleiner Acro-Schirm, Boot) ----------
const COURSE = 'Nur im Kurs über Wasser, mit Fluglehrer am Funk, Rettungsboot und Schwimmweste.';
function acroBase(E, color, o = {}) {
  const { THREE, ll } = E, L0 = ll(LAKE.lat + (o.dLat || 0), LAKE.lon + (o.dLon || 0));
  const g = E.glider({ top: color, accent: o.accent || '#f4f1e8', span: 9.2, chord: 2.45 });
  const p0 = new THREE.Vector3(L0.x, LAKE.y + (o.h || 900), L0.z);
  const bt = boat(E, L0.x + 90, L0.z + 160, LAKE.y, 1.2);
  return { g, p0, bt };
}
const decay = (a, k, t) => Math.sin(Math.max(0, t - a) * 2.4) * Math.exp(-Math.max(0, t - a) * .9) * k * (t > a - .2 ? 1 : 0);

function wingover(E) {
  const { THREE, ll, ss, s5 } = E, { g, p0 } = acroBase(E, '#e23c3c');
  const A = t => .35 + .45 * ss(6, 11, t) + .35 * ss(10, 12, t) - 1.1 * ss(18, 25, t) + .05;
  const ph = t => (t * Math.PI * 2) / 3.4;
  const rate = t => Math.max(0, A(t)) * Math.sin(ph(t));
  const path = t => flight(THREE, t, { p0, yaw0: 2.0, rate, speed: t => 10.5 + A(t) * 2.5 * Math.cos(2 * ph(t)), sink: t => 1.6 - A(t) * 2.8 * Math.cos(2 * ph(t) + .6) });
  return {
    labels: [
      { txt: 'Pendeln, Rhythmus spüren', at: lab(THREE, 4.2), t0: .5, t1: 5.5 },
      { txt: 'Jede Seite etwas stärker', at: lab(THREE, 4.2), t0: 6.5, t1: 10.5 },
      { txt: 'Oben: äusseren Flügel stützen', at: lab(THREE, 4.2), t0: 11.5, t1: 17.5, cls: 'warn' },
      { txt: 'Langsam auspendeln', at: lab(THREE, 4.2), t0: 18.5, t1: 25 }
    ],
    at(t) {
      const { p, yaw } = path(t), r = rate(t), a = Math.max(0, A(t)), c = Math.cos(ph(t));
      const roll = Math.max(-1.35, Math.min(1.35, r * 1.25)), top = Math.abs(Math.sin(ph(t))) > .85 ? 1 : 0;
      pose(g, { p, yaw, roll, cy: 2, t, wingPitch: a * .18 * Math.cos(2 * ph(t)), brakeL: .12 + Math.max(0, r) * .35 + (r < -.6 ? .25 * top : 0), brakeR: .12 + Math.max(0, -r) * .35 + (r > .6 ? .25 * top : 0), flutter: .3, pilotRoll: r * .5 });
      void c;
      return { p, ...SKY(ll, t) };
    },
    cam(t, st) {
      const p = st.p, yaw = path(t).yaw * .0 + 2.0 + (path(t).yaw - 2.0) * .35;
      const K = [[0, chase(THREE, p, yaw, -14, 3, 14, 3)], [6, chase(THREE, p, yaw, -18, 2, 16, 3)], [11, chase(THREE, p, yaw, -4, 4, 22, 3)], [18, chase(THREE, p, yaw, -16, 3, -12, 3)], [26, chase(THREE, p, yaw, -14, 4, -14, 3)]];
      return { ...keyCam(K, t, s5), near: .3 };
    }
  };
}

function fullstall(E) {
  const { THREE, ll, ss, s5 } = E, { g, p0 } = acroBase(E, '#1f8f8f', { dLon: .01 });
  const st = t => ss(3.4, 5, t) * (1 - ss(14, 15, t));
  const path = t => flight(THREE, t, { p0, yaw0: 2.0, rate: () => 0, speed: t => 10 * (1 - st(t)) - st(t) * 1.2, sink: t => 1.3 + st(t) * 6 });
  return {
    labels: [
      { txt: 'Beide Bremsen ganz durch, halten', at: lab(THREE, 4.2), t0: 3.2, t1: 7.3 },
      { txt: 'Kappe fliegt rückwärts über dir', at: lab(THREE, 4.2), t0: 7.6, t1: 13.8 },
      { txt: 'Symmetrisch freigeben', at: lab(THREE, 4.2), t0: 14, t1: 15.4 },
      { txt: 'Vorschiessen abfangen', at: lab(THREE, 4.2), t0: 15.5, t1: 19, cls: 'warn' }
    ],
    at(t) {
      const { p, yaw } = path(t), s0 = st(t);
      const back = -ss(3.4, 4.6, t) * (1 - ss(4.6, 7, t) * .7) * .9 - s0 * .15;
      const wp = back + decay(14.9, .65, t) + Math.sin(t * 1.9) * .02 + Math.sin(t * 3.1) * .04 * s0;
      const brake = .12 + ss(3, 3.6, t) * (1 - ss(14, 14.8, t)) * .88 + ss(15.6, 15.9, t) * (1 - ss(16.5, 17.2, t)) * .45;
      pose(g, { p, yaw, cy: 1, t, wingPitch: wp, stall: s0 * .95, brakeL: brake, brakeR: brake, flutter: .3 + s0, pilotPitch: s0 * .2 });
      return { p, ...SKY(ll, t) };
    },
    cam(t, st0) {
      const p = st0.p, yaw = 2.0;
      const K = [[0, chase(THREE, p, yaw, -14, 3, -10, 3)], [3, chase(THREE, p, yaw, -16, 2, -2, 3)], [8, chase(THREE, p, yaw, -13, 1, 9, 3)], [14, chase(THREE, p, yaw, -17, 2, 0, 3)], [20, chase(THREE, p, yaw, -14, 3, -12, 3)], [26, chase(THREE, p, yaw, -12, 4, -14, 3)]];
      return { ...keyCam(K, t, s5), near: .3 };
    }
  };
}

function heli(E) {
  const { THREE, ll, ss, s5 } = E, { g, p0 } = acroBase(E, '#f2a516', { dLon: -.01, accent: '#1d3f7a' });
  const st = t => ss(1.2, 2.8, t) * (1 - ss(17.2, 18.2, t)), sp = t => ss(5, 8.5, t) * (1 - ss(17, 18, t));
  const rate = t => sp(t) * 1.7;
  const path = t => flight(THREE, t, { p0, yaw0: 2.0, rate, speed: t => 10 * (1 - st(t)) - st(t) * (1 - sp(t)) * 1.2 + sp(t) * .3, sink: t => 1.3 + st(t) * (6 - sp(t) * 2.2) });
  return {
    labels: [
      { txt: 'Full Stall, ruhig rückwärts', at: lab(THREE, 4.2), t0: 1.5, t1: 4.8 },
      { txt: 'Einseitig etwas mehr Bremse', at: lab(THREE, 4.2), t0: 5.2, t1: 8.8 },
      { txt: 'Flache Drehung fein halten', at: lab(THREE, 4.2), t0: 9.2, t1: 16.6 },
      { txt: 'Freigeben, Vorschiessen abfangen', at: lab(THREE, 4.2), t0: 17.2, t1: 21, cls: 'warn' }
    ],
    at(t) {
      const { p, yaw } = path(t), s0 = st(t), q = sp(t);
      const wp = -ss(1.2, 2.4, t) * (1 - ss(2.4, 4.5, t) * .7) * .8 - s0 * .12 + q * .12 + decay(18, .6, t);
      const br = .12 + s0 * .8 + ss(18.6, 18.9, t) * (1 - ss(19.5, 20, t)) * .45;
      pose(g, { p, yaw, cy: 3.2 * q, t, wingPitch: wp, stall: s0 * (.9 - q * .45), brakeL: Math.min(1, br + q * .12), brakeR: br - q * .2, flutter: .3 + s0 * .6, pilotPitch: s0 * .12, pilotRoll: -q * .12 });
      return { p, ...SKY(ll, t) };
    },
    cam(t, st0) {
      const p = st0.p;
      const K = [[0, chase(THREE, p, 2.0, -14, 3, -10, 3)], [4.5, { pos: new THREE.Vector3(p.x + 13, p.y + 6, p.z + 10), look: new THREE.Vector3(p.x, p.y + 3, p.z) }], [12, { pos: new THREE.Vector3(p.x - 9, p.y + 13, p.z + 9), look: new THREE.Vector3(p.x, p.y + 2.5, p.z) }],
        [17, { pos: new THREE.Vector3(p.x + 14, p.y + 4, p.z + 8), look: new THREE.Vector3(p.x, p.y + 3, p.z) }], [24, chase(THREE, p, path(t).yaw, -14, 3, -12, 3)]];
      return { ...keyCam(K, t, s5), near: .3 };
    }
  };
}

function sat(E) {
  const { THREE, ll, ss, s5 } = E, { g, p0 } = acroBase(E, '#7a2ad6', { dLat: .004 });
  const spi = t => ss(.5, 4, t) * (1 - ss(16.5, 20, t)), sa = t => ss(6, 9, t) * (1 - ss(16.5, 18.5, t));
  const rate = t => spi(t) * (1.5 + sa(t) * 1.4);
  const path = t => flight(THREE, t, { p0, yaw0: 2.0, rate, speed: t => 10 + spi(t) * 6 - sa(t) * 14, sink: t => 1.3 + spi(t) * 6 + sa(t) * 1 });
  return {
    labels: [
      { txt: 'Saubere Spirale', at: lab(THREE, 4.2), t0: 1, t1: 5.8 },
      { txt: 'Drehachse wandert zwischen dich und die Kappe', at: lab(THREE, 4.2), t0: 6.2, t1: 9 },
      { txt: 'Ein Flügel vorwärts, einer rückwärts', at: lab(THREE, 4.2), t0: 9.4, t1: 16, cls: 'warn' },
      { txt: 'Kontrolliert ausleiten', at: lab(THREE, 4.2), t0: 16.7, t1: 21 }
    ],
    at(t) {
      const { p, yaw } = path(t), r = rate(t), a = sa(t);
      pose(g, { p, yaw: yaw + a * .9, cy: 3.4 * a, roll: Math.min(1.1, r * .45) * (1 - a * .45) + a * .2, t, wingPitch: decay(18.4, .4, t) + a * .05, wingRoll: a * .25, brakeL: .12 + Math.min(1, r) * .3 + a * .3, brakeR: .12, flutter: .4 + a * .4, pilotRoll: -Math.min(.5, r * .2) - a * .55 });
      return { p, ...SKY(ll, t) };
    },
    cam(t, st0) {
      const p = st0.p, yaw = path(t).yaw;
      const K = [[0, chase(THREE, p, yaw, -12, 3, -12, 3)], [5, chase(THREE, p, yaw, 10, 3, -12, 3)], [9, { pos: new THREE.Vector3(p.x + 19, p.y + 13, p.z + 17), look: new THREE.Vector3(p.x, p.y + 2.5, p.z) }],
        [16.5, { pos: new THREE.Vector3(p.x + 14, p.y + 6, p.z + 9), look: new THREE.Vector3(p.x, p.y + 3, p.z) }], [22, chase(THREE, p, yaw, -13, 3, -12, 3)]];
      return { ...keyCam(K, t, s5), near: .3 };
    }
  };
}

function asySpirale(E) {
  const { THREE, ll, ss, s5 } = E, { g, p0 } = acroBase(E, '#e8541e', { dLat: -.004 });
  const k = t => ss(.5, 5, t) * (1 - ss(14.5, 18.5, t));
  const rate = t => k(t) * 2.5;
  const path = t => flight(THREE, t, { p0, yaw0: 2.0, rate, speed: t => 10 + k(t) * 8, sink: t => 1.3 + k(t) * 10 });
  return {
    labels: [
      { txt: 'Schirm pendelt weit über dich hinaus', at: lab(THREE, 4.2), t0: 2, t1: 5.8 },
      { txt: 'Sehr hohe Fliehkraft, Schwindel', at: lab(THREE, 4.2), t0: 6.3, t1: 13.5, cls: 'warn' },
      { txt: 'Acro-Material, zwei Retter, viel Höhe', at: lab(THREE, 4.2), t0: 14.3, t1: 19.5, cls: 'info' }
    ],
    at(t) {
      const { p, yaw } = path(t), q = k(t), sw = Math.sin(t * Math.PI * 2 / 2.5);
      const roll = q * (1.05 + .55 * Math.max(0, sw));
      pose(g, { p, yaw, cy: 2.5 * q, roll, t, wingPitch: q * .15 * sw, brakeL: .12 + q * .45, brakeR: .12 + q * .1 * Math.max(0, -sw), flutter: .4, pilotRoll: -q * (.45 + .4 * Math.max(0, sw)) });
      return { p, ...SKY(ll, t) };
    },
    cam(t, st0) {
      const p = st0.p, yaw = path(t).yaw;
      const K = [[0, chase(THREE, p, yaw, -12, 3, -12, 3)], [5, chase(THREE, p, yaw, 13, 2, -10, 3)], [12, chase(THREE, p, yaw, 9, 10, -8, 2)], [16, chase(THREE, p, yaw, 14, 3, -8, 3)], [20, chase(THREE, p, yaw, -12, 3, -13, 3)]];
      return { ...keyCam(K, t, s5), near: .3 };
    }
  };
}

function tumbling(E) {
  const { THREE, ll, ss, s5 } = E, { g, p0 } = acroBase(E, '#232a36', { dLon: .015, accent: '#f2c230' });
  const k = t => ss(.5, 4, t) * (1 - ss(5, 6, t)), tu = t => ss(5, 5.6, t) * (1 - ss(11, 11.8, t));
  // Überschläge: Winkel über die Zeit (rund 1.6 s pro Umdrehung), danach weich auslaufen
  const ang = t => { const a = Math.max(0, Math.min(t, 11.4) - 5.2); return a * Math.PI * 2 / 1.6 * (1 - Math.max(0, Math.min(t, 11.4) - 10.6) / 1.6); };
  const rate = t => k(t) * 2.3;
  const path = t => flight(THREE, t, { p0, yaw0: 2.0, rate, speed: t => 10 + k(t) * 7 - tu(t) * 9, sink: t => 1.3 + k(t) * 8 + tu(t) * 7 });
  return {
    labels: [
      { txt: 'Nur für Profis', at: lab(THREE, 4.2), t0: .5, t1: 4.8, cls: 'warn' },
      { txt: 'Schirm dreht ganz über dich hinweg', at: lab(THREE, 4.2), t0: 5.4, t1: 11.5 },
      { txt: 'In die Leinen fallen: nur noch Notschirm', at: lab(THREE, 4.2), t0: 12, t1: 15.8, cls: 'warn' },
      { txt: 'Trickmap Stufe für Stufe, über Jahre', at: lab(THREE, 4.2), t0: 16, t1: 19.8, cls: 'info' }
    ],
    at(t) {
      const { p, yaw } = path(t), q = k(t), u = tu(t), a = ang(t);
      const pitchA = u > 0 ? a : 0;
      pose(g, { p, yaw, cy: 3.8 * u, roll: Math.min(1.2, rate(t) * .5) * (1 - u), pitch: pitchA, t, wingPitch: decay(11.6, .4, t), brakeL: .12 + q * .4 + u * .2 * (1 + Math.sin(a)), brakeR: .12 + u * .2 * (1 + Math.sin(a)), flutter: .4 + u * .8, pilotRoll: -q * .4, pilotPitch: u * .3 * Math.sin(a) });
      return { p, ...SKY(ll, t) };
    },
    cam(t, st0) {
      const p = st0.p, yaw = path(t).yaw;
      const K = [[0, chase(THREE, p, yaw, -12, 3, -12, 3)], [4.8, chase(THREE, p, yaw, -20, 2, 0, 3)], [11.5, chase(THREE, p, yaw, -20, 3, 2, 3)], [20, chase(THREE, p, yaw, -13, 3, -12, 3)]];
      return { ...keyCam(K, t, s5), near: .3 };
    }
  };
}

// ---------- Thermik ----------
// Aufwindsäule als orange Spiralfäden (kind 3), mit dem Wind geneigt
function column(E, x, z, y0, y1, o = {}) {
  const r = lcg(o.seed || 31), lines = [], drift = o.drift || [0, 0];
  for (let k = 0; k < (o.n || 16); k++) { const pts = [], r0 = (o.r || 45) * (.35 + r() * .75), ph = r() * 6.28, n = Math.round((y1 - y0) / 4);
    for (let i = 0; i <= n; i++) { const y = y0 + i * 4, u = i / n, a = ph + i * .2; pts.push(x + Math.cos(a) * r0 * (1 + u * .5) + drift[0] * u, y, z + Math.sin(a) * r0 * (1 + u * .5) + drift[1] * u); }
    lines.push({ pts, kind: 3 }); }
  E.flow(lines);
}
function thermik1(E) {
  const { THREE, ll, hAt, ss, s5 } = E;
  const g = E.glider({ top: '#1f6fd1', accent: '#f2c230' });
  const C = ll(46.7080, 7.7800), CY = hAt(C.x, C.z), core = new THREE.Vector3(C.x, 0, C.z + 35), wind = [0, -1.6];
  column(E, core.x, core.z, CY + 20, 2750, { r: 50, drift: [0, -260], seed: 5 });
  const w = .29, rate = t => (t > 6.2 ? w : 0) * (1 - .75 * ss(14.6, 15, t) * (1 - ss(17, 17.4, t)));
  const path = t => flight(THREE, t, { p0: new THREE.Vector3(C.x - 75, CY + 70, C.z + 55), yaw0: Math.PI / 2, rate, speed: () => 10, sink: t => t < 3 ? 1.1 : -(.8 + 1.6 * ss(5, 8, t) + .8 * ss(16, 19, t)), wind: t > 6 ? wind : null });
  return {
    labels: [
      { txt: 'Warme Luft löst sich an der Felskante', at: () => new THREE.Vector3(C.x, CY + 30, C.z + 30), t0: .4, t1: 3.3, cls: 'warn' },
      { txt: 'Linker Flügel hebt sich, Vario piepst', at: lab(THREE, 4.5), t0: 3.4, t1: 6, cls: 'info' },
      { txt: 'Zur angehobenen Seite eindrehen', at: lab(THREE, 4.5), t0: 6.3, t1: 10 },
      { txt: 'Stärkere Seite: kurz flacher, dann wieder eindrehen', at: lab(THREE, 4.5), t0: 14.6, t1: 19 },
      { txt: 'Wind versetzt die Thermik', at: lab(THREE, 4.5), t0: 19.6, t1: 24, cls: 'info' },
      { txt: 'Hinter der Krete: Lee', at: () => new THREE.Vector3(C.x + 40, CY + 260, C.z - 380), t0: 21, t1: 28, cls: 'warn' }
    ],
    at(t) {
      const { p, yaw } = path(t), r = rate(t), lift = ss(3.2, 3.6, t) * (1 - ss(5, 5.6, t));
      pose(g, { p, yaw, roll: r * 1.25 - lift * .14 + Math.sin(t * 1.4) * .02, t, wingPitch: -lift * .1 + Math.sin(t * 2.1) * .02, brakeL: .12 + r * .9, brakeR: .14 + r * .25, flutter: .3, pilotRoll: r * .4 });
      return { p, cu: [{ x: core.x + 10, z: core.z - 300, base: 2800, r: 620, top: 3500, a: ss(0, 4, t) * .85 + .1 }, { ...ll(46.68, 7.86), base: 2850, r: 520, top: 3300, a: .7 }], cloudTime: t * 4, show: [0, 0, 0, .9], local: 0 };
    },
    cam(t, st) {
      const p = st.p, yaw = path(t).yaw;
      const K = [[0, { pos: new THREE.Vector3(C.x - 150, CY + 110, C.z + 160), look: new THREE.Vector3(C.x - 20, CY + 60, C.z + 20) }], [3.2, chase(THREE, p, yaw, -10, 2, -13, 3)], [6.2, chase(THREE, p, yaw, -13, 4, 12, 3)],
        [13, { pos: new THREE.Vector3(core.x - 20, p.y + 18, core.z + 85), look: new THREE.Vector3(core.x, p.y, core.z) }], [19, { pos: new THREE.Vector3(core.x - 40, p.y + 25, core.z + 100), look: new THREE.Vector3(core.x, p.y, core.z - 40) }],
        [28, { pos: new THREE.Vector3(core.x + 160, p.y + 120, core.z + 330), look: new THREE.Vector3(core.x, p.y, core.z - 160) }]];
      return { ...keyCam(K, t, s5), near: .3 };
    }
  };
}
function thermik2(E) {
  const { THREE, ll, hAt, ss, s5 } = E;
  const C = ll(46.7120, 7.8130), CY = hAt(C.x, C.z), Y = CY + 260;
  column(E, C.x, C.z, CY + 30, 2900, { r: 55, drift: [120, 0], seed: 9 });
  const g = E.glider({ top: '#d8452b', accent: '#f4f1e8' }), o1 = E.glider({ top: '#2f9e5a' }), o2 = E.glider({ top: '#e8b21d' });
  const w = .3, R = 10 / w;
  const circ = (a0, y0, cl) => t => { const a = a0 + w * t; return { p: new THREE.Vector3(C.x + Math.cos(a) * R, y0 + cl * t, C.z - Math.sin(a) * R), yaw: a + Math.PI }; };
  const O1 = circ(.5, Y + 30, 1.8), O2 = circ(2.6, Y + 90, 1.8);
  // eigener Schirm: tangential in den Kreis (gleiche Drehrichtung), enger, aktiv, später Bart verloren und gegen den Wind zurück
  const rate = t => t < 3 ? 0 : t < 20.5 ? w * (1 + .3 * ss(5.5, 7, t)) : ss(20.5, 21, t) * (t < 22 ? -.5 : 0) + (t > 25.5 ? w * ss(25.5, 26.5, t) : 0);
  const a0 = O1(0).p;
  const path = t => flight(THREE, t, { p0: new THREE.Vector3(C.x + R + 30 * 0 - 30 * 0, Y - 10, C.z + 30 * 10 / 10 + 30), yaw0: Math.PI, rate, speed: t => 10 - .8 * ss(5.5, 7, t), sink: t => t < 20.5 ? -1.6 : t < 25.5 ? 1.5 : -1, wind: t > 20.5 ? [2, 0] : null });
  void a0;
  return {
    labels: [
      { txt: 'Tangential einfliegen, gleiche Richtung', at: lab(THREE, 4.5), t0: .5, t1: 5.4 },
      { txt: 'Enger: Gewicht innen, äussere stützt', at: lab(THREE, 4.5), t0: 5.6, t1: 10 },
      { txt: 'Im Kern nickt er zurück: freigeben', at: lab(THREE, 4.5), t0: 10.2, t1: 15.8 },
      { txt: 'Abstand und Blickkontakt', at: st => st.q1.clone().add(new THREE.Vector3(0, 4.5, 0)), t0: 16, t1: 20.3, cls: 'info' },
      { txt: 'Bart verloren: gegen den Wind zurück', at: lab(THREE, 4.5), t0: 20.8, t1: 27 }
    ],
    at(t) {
      const { p, yaw } = path(t), r = rate(t), q1 = O1(t), q2 = O2(t);
      const nod = ss(10, 10.5, t) * (1 - ss(15.5, 16, t)) * Math.sin(t * 2.6) * .12;
      pose(g, { p, yaw, roll: r * 1.6, t, wingPitch: nod + Math.sin(t * 2.1) * .02, brakeL: .12 + Math.max(0, r) * 1.2 + Math.max(0, nod) * 1.2, brakeR: .14 + Math.max(0, r) * .3 + Math.max(0, nod) * 1.2, flutter: .3, pilotRoll: Math.max(0, r) * .5 });
      pose(o1, { p: q1.p, yaw: q1.yaw, roll: .45, t: t + 1, brakeL: .4, brakeR: .16 }); pose(o2, { p: q2.p, yaw: q2.yaw, roll: .45, t: t + 2, brakeL: .4, brakeR: .16 });
      return { p, q1: q1.p, cu: [{ x: C.x + 200, z: C.z - 150, base: 3000, r: 650, top: 3700, a: .85 }, { ...ll(46.68, 7.86), base: 3050, r: 520, top: 3500, a: .7 }], cloudTime: t * 4, show: [0, 0, 0, .85], local: 0 };
    },
    cam(t, st) {
      const p = st.p, yaw = path(t).yaw;
      const K = [[0, chase(THREE, p, yaw, -12, 6, 22, 0)], [5.5, chase(THREE, p, yaw, 14, 4, -12, 3)], [10, chase(THREE, p, yaw, 10, 2, -11, 3.5)],
        [16, { pos: new THREE.Vector3(C.x + 150, Y + 80, C.z + 160), look: new THREE.Vector3(C.x, st.q1.y + 20, C.z) }], [20.5, { pos: new THREE.Vector3(C.x + 160, p.y + 50, C.z + 170), look: new THREE.Vector3(C.x, p.y + 10, C.z) }],
        [28, chase(THREE, p, yaw, -18, 6, 20, 0)]];
      return { ...keyCam(K, t, s5), near: .3 };
    }
  };
}
function thermik3(E) {
  const { THREE, ll, hAt, ss, s5 } = E;
  const C = ll(46.7000, 7.8000), CY = hAt(C.x, C.z), BASE = 2450, D = ll(46.688, 7.840), N = ll(46.712, 7.860);
  column(E, C.x, C.z, CY + 30, BASE, { r: 45, n: 20, seed: 13 });
  const g = E.glider({ top: '#7a2ad6', accent: '#f2c230' }), w = .34;
  const rate = t => t > 6 && t < 19.5 ? w : 0;
  const path = t => flight(THREE, t, { p0: new THREE.Vector3(C.x - 57, 1980, C.z + 28), yaw0: Math.PI / 2, rate, speed: t => t > 19.5 ? 11 : 9.5, sink: t => t < 6 ? 1 : t < 19.5 ? -(3.6 + 1.2 * ss(13, 16, t)) * (1 - ss(17.5, 19.5, t)) : 1.3 });
  return {
    labels: [
      { txt: 'Junger Cumulus, scharfe Ränder: trägt', at: () => new THREE.Vector3(C.x, BASE + 350, C.z - 100), t0: .5, t1: 6, cls: 'info' },
      { txt: 'Franst aus: zerfällt, Schatten kühlt', at: () => new THREE.Vector3(D.x, BASE + 250, D.z), t0: 1.5, t1: 6, cls: 'warn' },
      { txt: 'Über 4 m/s: eng und gleichmässig', at: lab(THREE, 4.5), t0: 6.5, t1: 13.5 },
      { txt: 'Nahe der Basis: rechtzeitig abfliegen', at: lab(THREE, 4.5), t0: 14.2, t1: 19.3, cls: 'warn' },
      { txt: 'Zur wachsenden Wolke', at: () => new THREE.Vector3(N.x, BASE + 200, N.z), t0: 19.8, t1: 26 }
    ],
    at(t) {
      const { p, yaw } = path(t), r = rate(t), rough = ss(6, 7, t) * (1 - ss(19, 20, t));
      pose(g, { p, yaw, roll: r * 1.5 + Math.sin(t * 3.7) * .04 * rough, t, wingPitch: Math.sin(t * 2.9) * .07 * rough + Math.sin(t * 2.1) * .02, brakeL: .14 + r * 1.3, brakeR: .2 + r * .4, flutter: .3 + rough * .4, pilotRoll: r * .45 });
      return { p, cu: [{ x: C.x + 30, z: C.z - 120, base: BASE, r: 520, top: BASE + 1100, a: .95 }, { x: D.x, z: D.z, base: BASE + 30, r: 600, top: BASE + 700, a: .35, shade: 1 }, { x: N.x, z: N.z, base: BASE + 10, r: 420 + 120 * ss(10, 26, t), top: BASE + 500 + 400 * ss(10, 26, t), a: .5 + .4 * ss(8, 22, t) }],
        cloudTime: t * 5, show: [0, 0, 0, .85], local: 0 };
    },
    cam(t, st) {
      const p = st.p, yaw = path(t).yaw;
      const K = [[0, { pos: new THREE.Vector3(p.x - 50, p.y - 15, p.z + 80), look: new THREE.Vector3(p.x + 30, p.y + 60, p.z - 50) }], [5.5, chase(THREE, p, yaw, -12, 3, -13, 3)], [13, { pos: new THREE.Vector3(C.x + 30, p.y - 25, C.z + 75), look: new THREE.Vector3(C.x, p.y + 25, C.z - 20) }],
        [19, { pos: new THREE.Vector3(C.x + 35, p.y - 20, C.z + 80), look: new THREE.Vector3(C.x, p.y + 25, C.z - 30) }], [21, chase(THREE, p, yaw, -10, 4, 20, 2)], [26, chase(THREE, p, yaw, -12, 8, 26, 0)]];
      return { ...keyCam(K, t, s5), near: .3 };
    }
  };
}

// ---------- Streckenfliegen ----------
function strecke1(E) {
  const { THREE, ll, hAt, V3, ss, s5 } = E;
  const g = E.glider({ top: '#1f6fd1', accent: '#f2c230' });
  const A = ll(46.6450, 7.8250), B = ll(46.6620, 7.8090), Cc = ll(46.6830, 7.7980), D = ll(46.7005, 7.7930), F = ll(46.6555, 7.7790);
  const P = track(THREE, [[0, A.x, 2470, A.z], [5, B.x, 2330, B.z], [11, (B.x + Cc.x) / 2, 2080, (B.z + Cc.z) / 2], [19, D.x, 1560, D.z], [26, D.x + 60, 1600, D.z - 120]]);
  column(E, D.x + 60, D.z - 90, hAt(D.x, D.z) + 20, 2600, { r: 45, seed: 17 });
  return {
    labels: [
      { txt: 'Hoch abfliegen, nahe der Basis', at: lab(THREE, 4.5), t0: .5, t1: 4.8 },
      { txt: 'Landefeld im Gleitbereich', at: () => new THREE.Vector3(F.x, hAt(F.x, F.z) + 25, F.z), t0: 5.2, t1: 10.8, cls: 'info' },
      { txt: 'Talquerung mit viel Höhe', at: lab(THREE, 4.5), t0: 11.2, t1: 18.5 },
      { txt: 'Sonnenseite: nächste Thermik', at: () => new THREE.Vector3(D.x + 60, hAt(D.x, D.z) + 260, D.z - 90), t0: 13, t1: 19.5, cls: 'warn' },
      { txt: 'Hoch genug angekommen', at: lab(THREE, 4.5), t0: 19.6, t1: 26 }
    ],
    at(t) {
      const p = fly(g, P, t, { bank: 1.6 });
      return { p, cu: [{ x: A.x - 100, z: A.z - 150, base: 2620, r: 650, top: 3400, a: .85 * (1 - ss(10, 20, t)) + .3 }, { x: D.x + 80, z: D.z - 260, base: 2650, r: 600, top: 3300, a: .9 }, { ...ll(46.72, 7.86), base: 2680, r: 550, top: 3200, a: .75 }],
        cloudTime: t * 6, show: [0, 0, 0, .8 * ss(12, 15, t)], local: 0 };
    },
    cam(t, st) {
      const p = st.p, a = P(Math.max(0, t - .5)), yaw = Math.atan2(p.x - a.x, p.z - a.z);
      const K = [[0, chase(THREE, p, yaw, -12, 3, -14, 3)], [4.5, chase(THREE, p, yaw, -14, 5, 18, 0)], [10.5, chase(THREE, p, yaw, -20, 9, 30, -3)], [13.5, chase(THREE, p, yaw, -30, 8, 40, -5)], [19, chase(THREE, p, yaw, -16, 5, 20, 0)], [26, chase(THREE, p, yaw, -14, 4, -14, 3)]];
      return { ...keyCam(K, t, s5), near: .3 };
    }
  };
}
function strecke2(E) {
  const { THREE, ll, ss, s5 } = E;
  const g = E.glider({ top: '#e0662a', accent: '#1d3f7a' });
  const S0 = ll(46.715, 7.875), S1 = ll(46.755, 7.985), dx = S1.x - S0.x, dz = S1.z - S0.z;
  const cu = [0, .2, .55, .78, 1].map((u, i) => ({ x: S0.x + dx * u, z: S0.z + dz * u, base: 2760, r: 820 - (i % 2) * 120, top: 3800, a: 1 }));
  const gap = t => ss(4, 5, t) * (1 - ss(9.5, 10.5, t));
  const P = track(THREE, [[0, S0.x + dx * .02, 2560, S0.z + dz * .02], [4, S0.x + dx * .22, 2550, S0.z + dz * .22], [10, S0.x + dx * .52, 2380, S0.z + dz * .52], [16, S0.x + dx * .74, 2420, S0.z + dz * .74], [24, S0.x + dx * .98, 2400, S0.z + dz * .98]]);
  return {
    labels: [
      { txt: 'Unter der Wolkenstrasse trägt es', at: lab(THREE, 4.5), t0: .5, t1: 3.8 },
      { txt: 'Sinken: Beschleuniger treten', at: lab(THREE, 4.5), t0: 4.3, t1: 9.8, cls: 'warn' },
      { txt: 'Steigen: langsamer gleiten', at: lab(THREE, 4.5), t0: 10.3, t1: 15.8 },
      { txt: 'Turbulenz: Fuss weg, aktiv fliegen', at: lab(THREE, 4.5), t0: 16.2, t1: 23.5, cls: 'warn' }
    ],
    at(t) {
      const p = fly(g, P, t, { bank: 1.4 }), k = gap(t), turb = ss(16.5, 17, t) * (1 - ss(19, 19.5, t));
      g.userData.wing.rotation.x = -.04 + k * .09 + Math.sin(t * 3.1) * .05 * turb;
      g.userData.pilot.rotation.x = -k * .12;
      g.userData.update({ brakeL: .08 + turb * .2 * (1 + Math.sin(t * 3.1)), brakeR: .08 + turb * .2 * (1 + Math.sin(t * 3.1)), flutter: .3 + turb * .5, time: t });
      return { p, cu, cloudTime: t * 6, show: [0, 0, 0, 0], local: 0 };
    },
    cam(t, st) {
      const p = st.p, a = P(Math.max(0, t - .5)), yaw = Math.atan2(p.x - a.x, p.z - a.z);
      const side = (c, k) => ({ pos: new THREE.Vector3(p.x - 300, p.y, p.z + 200), look: new THREE.Vector3(c.x, 3000 - k, c.z) });
      const K = [[0, side(cu[1], 140)], [3.6, chase(THREE, p, yaw, -14, 3, -12, 3)], [9.6, chase(THREE, p, yaw, -14, 3, -12, 3)], [10.6, side(cu[3], 140)], [14.5, side(cu[3], 220)], [16, chase(THREE, p, yaw, -12, 3, -12, 3)], [24, chase(THREE, p, yaw, -12, 4, 22, 2)]];
      return { ...keyCam(K, t, s5), near: .3 };
    }
  };
}
function strecke3(E) {
  const { THREE, ll, ss, s5 } = E;
  const A = ll(46.7110, 7.7760), B = ll(46.7550, 8.0450), C = ll(46.6150, 7.9750), H = 3300;
  const tri = [];
  for (const [p, q] of [[A, B], [B, C], [C, A]]) { const pts = []; for (let u = 0; u <= 1.0001; u += .01) pts.push(p.x + (q.x - p.x) * u, H, p.z + (q.z - p.z) * u); tri.push({ pts, kind: 1 }); }
  E.flow(tri);
  const SUN = [[0, 160, 50], [5, 160, 50], [7, 100, 26], [11.5, 110, 32], [13, 180, 60], [18, 185, 58], [20, 255, 36], [26, 262, 30]];
  const sunAt = t => { let i = 0; while (i < SUN.length - 2 && t > SUN[i + 1][0]) i++; const [t0, a0, e0] = SUN[i], [t1, a1, e1] = SUN[i + 1], k = s5(t0, t1, t); return { az: a0 + (a1 - a0) * k, el: e0 + (e1 - e0) * k }; };
  const mid = (p, q, h) => new THREE.Vector3((p.x + q.x) / 2, h, (p.z + q.z) / 2);
  return {
    labels: [
      { txt: 'Jeder Schenkel mindestens 28 %', at: () => mid(A, B, H + 400), t0: .8, t1: 5.8 },
      { txt: 'Start', at: () => new THREE.Vector3(A.x, H + 300, A.z), t0: .8, t1: 26, cls: 'info' },
      { txt: 'Morgens: Osthänge warm', at: () => mid(A, B, H + 400), t0: 6.2, t1: 11.8, cls: 'warn' },
      { txt: 'Mittags gegen den Wind', at: () => mid(B, C, H + 400), t0: 12.2, t1: 18.8 },
      { txt: 'Nachmittags mit Rückenwind heim', at: () => mid(C, A, H + 400), t0: 19.2, t1: 26 }
    ],
    at(t) {
      return { p: new THREE.Vector3(A.x, H, A.z), sun: sunAt(t), heat: ss(6, 7, t) * (1 - ss(24, 25.5, t)) * .55, cu: [{ ...ll(46.70, 7.92), base: 2900, r: 900, top: 3600, a: .6 }, { ...ll(46.66, 7.85), base: 2900, r: 800, top: 3500, a: .5 }], cloudTime: t * 10, show: [0, 1, 0, 0], local: 0 };
    },
    cam(t) {
      const c = new THREE.Vector3((A.x + B.x + C.x) / 3, 0, (A.z + B.z + C.z) / 3), a = -.5 + t * .02;
      return { pos: new THREE.Vector3(c.x + Math.sin(a) * 9000, 13500, c.z + Math.cos(a) * 9000 + 6000), look: new THREE.Vector3(c.x, 1500, c.z), near: 4 };
    }
  };
}

// ---------- Regeln und Material ----------
function ausweichen(E) {
  const { THREE, ll, hAt, ss, s5 } = E;
  const a = E.glider({ top: '#1f6fd1', accent: '#f2c230' }), b = E.glider({ top: '#d8452b', accent: '#f4f1e8' }), c = E.glider({ top: '#2f9e5a', accent: '#f4f1e8' });
  const C = ll(46.7080, 7.7800), CY = hAt(C.x, C.z), V = ll(46.6950, 7.7900);
  const LP = ll(46.6866, 7.8606), LY = hAt(LP.x, LP.z) + 1.02;
  // 1 Gegenverkehr über dem Tal: beide nach rechts
  const A1 = track(THREE, [[0, V.x - 200, 1500, V.z], [3.5, V.x - 60, 1495, V.z], [5.5, V.x + 10, 1492, V.z + 22], [7.5, V.x + 90, 1489, V.z + 4]]);
  const B1 = track(THREE, [[0, V.x + 200, 1500, V.z], [3.5, V.x + 60, 1495, V.z], [5.5, V.x - 10, 1492, V.z - 22], [7.5, V.x - 90, 1489, V.z - 4]]);
  // 2 Am Hang (Hang im Norden): a fliegt nach Osten (Hang links) weicht aus, b nach Westen (Hang rechts) hält Kurs
  const z0 = C.z + 70, y2 = CY + 40;
  const A2 = track(THREE, [[7.5, C.x - 100, y2, z0], [10, C.x - 35, y2 - 2, z0], [11.6, C.x + 5, y2 - 4, z0 + 32], [13.5, C.x + 65, y2 - 6, z0 + 26]]);
  const B2 = track(THREE, [[7.5, C.x + 100, y2, z0], [13.5, C.x - 65, y2 - 6, z0]]);
  // 3 Thermik: b und c kreisen links, a fliegt tangential ein
  const w = .3, R = 33, Tc = new THREE.Vector3(C.x, CY + 160, C.z + 40);
  const circ = (a0, dy) => t => { const an = a0 + w * (t - 13.5); return { p: new THREE.Vector3(Tc.x + Math.cos(an) * R, Tc.y + dy + (t - 13.5) * 1.5, Tc.z - Math.sin(an) * R), yaw: an + Math.PI }; };
  // 4 Landung: b tiefer landet zuerst, a höher dreht eine weitere Achte
  const W = (u, v, h) => [LP.x + u, LY + h, LP.z - v];
  const B4 = track(THREE, [[19.5, ...W(120, 60, 70)], [22, ...W(110, 2, 45)], [25.5, ...W(30, 0, 6)], [26.5, ...W(8, 0, .3)], [27, ...W(2, 0, 0)]]);
  const A4 = track(THREE, [[19.5, ...W(60, 110, 120)], [22, ...W(160, 120, 105)], [24, ...W(200, 70, 95)], [27, ...W(140, 130, 85)]]);
  const seg = t => t < 7.5 ? 1 : t < 13.5 ? 2 : t < 19.5 ? 3 : 4;
  return {
    labels: [
      { txt: 'Beide weichen nach rechts aus', at: st => st.pa.clone().lerp(st.pb, .5).add(new THREE.Vector3(0, 10, 0)), t0: .8, t1: 7.2 },
      { txt: 'Hang links: ausweichen', at: st => st.pa.clone().add(new THREE.Vector3(0, 4.5, 0)), t0: 8, t1: 13.2, cls: 'warn' },
      { txt: 'Hang rechts: Kurs halten', at: st => st.pb.clone().add(new THREE.Vector3(0, 4.5, 0)), t0: 8, t1: 13.2, cls: 'info' },
      { txt: 'Gleiche Drehrichtung wie die anderen', at: st => st.pa.clone().add(new THREE.Vector3(0, 4.5, 0)), t0: 14, t1: 19.2 },
      { txt: 'Tiefer hat Vortritt', at: st => st.pb.clone().add(new THREE.Vector3(0, 4.5, 0)), t0: 20, t1: 26.8, cls: 'info' },
      { txt: 'Höher wartet', at: st => st.pa.clone().add(new THREE.Vector3(0, 4.5, 0)), t0: 20.5, t1: 26.8 }
    ],
    at(t) {
      const sg = seg(t); let pa, pb;
      c.visible = sg === 3;
      if (sg === 1) { pa = fly(a, A1, t, { bank: 2 }); pb = fly(b, B1, t, { bank: 2 }); }
      else if (sg === 2) { pa = fly(a, A2, t, { bank: 2 }); pb = fly(b, B2, t, { bank: 2 }); }
      else if (sg === 3) {
        const q1 = circ(0, 0)(t), q2 = circ(Math.PI, 25)(t);
        pose(b, { p: q1.p, yaw: q1.yaw, roll: .42, t, brakeL: .4, brakeR: .16 }); pose(c, { p: q2.p, yaw: q2.yaw, roll: .42, t: t + 1, brakeL: .4, brakeR: .16 }); pb = q1.p;
        const A3 = t2 => { const k = t2 - 13.5; if (k < 2.2) { const q = circ(-1.2, -14)(15.7); const dir = new THREE.Vector3(Math.sin(q.yaw), 0, Math.cos(q.yaw)); return q.p.clone().add(dir.multiplyScalar(-(2.2 - k) * 10)); } return circ(-1.2, -14)(t2).p; };
        pa = fly(a, A3, t, { bank: 2.2 });
      } else {
        const fl = ss(25.6, 26.6, t);
        pb = B4(t); if (t < 26.8) fly(b, B4, Math.min(t, 26.6), { bank: 2 }); b.position.copy(pb);
        b.userData.update({ brakeL: .12 + fl * .85, brakeR: .12 + fl * .85, time: t, stand: t > 25.4 ? 1 : 0, flutter: .25 });
        pa = fly(a, A4, t, { bank: 2 });
      }
      return { pa, pb, p: pa, cu: [{ ...ll(46.74, 7.86), base: 2700, r: 650, top: 3300, a: .8 }], cloudTime: t * 4, show: [0, 0, 0, sg === 3 ? .7 : 0], local: 0 };
    },
    cam(t, st) {
      const m = st.pa.clone().lerp(st.pb, .5);
      const K = [[0, { pos: new THREE.Vector3(V.x, 1515, V.z + 130), look: new THREE.Vector3(V.x, 1495, V.z) }], [7.45, { pos: new THREE.Vector3(V.x + 15, 1505, V.z + 100), look: new THREE.Vector3(V.x, 1490, V.z) }],
        [7.5, { pos: new THREE.Vector3(C.x + 105, y2 + 28, z0 + 125), look: new THREE.Vector3(C.x - 5, y2, z0 + 8) }], [13.45, { pos: new THREE.Vector3(C.x + 110, y2 + 24, z0 + 125), look: new THREE.Vector3(C.x + 12, y2, z0 + 12) }],
        [13.5, { pos: new THREE.Vector3(Tc.x + 60, Tc.y + 40, Tc.z + 150), look: Tc.clone().add(new THREE.Vector3(0, 10, 0)) }], [19.45, { pos: new THREE.Vector3(Tc.x + 80, Tc.y + 50, Tc.z + 140), look: Tc.clone().add(new THREE.Vector3(0, 15, 0)) }],
        [19.5, { pos: new THREE.Vector3(LP.x + 40, LY + 40, LP.z + 230), look: new THREE.Vector3(LP.x + 110, LY + 60, LP.z - 50) }], [27, { pos: new THREE.Vector3(LP.x + 20, LY + 20, LP.z + 170), look: new THREE.Vector3(LP.x + 70, LY + 40, LP.z - 40) }]];
      void m;
      return { ...keyCam(K, t, s5), near: .5 };
    }
  };
}
// Lufträume (Beispiel, keine Navigationskarte): Klasse G, CTR um Meiringen, TMA, gesperrtes Gebiet
function airVol(E, o) {
  const { THREE } = E, g = new THREE.Group();
  const geo = o.r ? new THREE.CylinderGeometry(o.r, o.r, o.y1 - o.y0, 64, 1, true) : new THREE.BoxGeometry(o.w, o.y1 - o.y0, o.d);
  const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: o.color, transparent: true, opacity: o.op ?? .16, side: THREE.DoubleSide, depthWrite: false }));
  const e = new THREE.LineSegments(new THREE.EdgesGeometry(o.r ? new THREE.CylinderGeometry(o.r, o.r, o.y1 - o.y0, 64, 1, false) : geo, 30), new THREE.LineBasicMaterial({ color: o.color, transparent: true, opacity: .7 }));
  g.add(m, e); g.position.set(o.x, (o.y0 + o.y1) / 2, o.z); m.renderOrder = 7; E.scene.add(g); return g;
}
function luftraum(E) {
  const { THREE, ll, hAt, ss, s5 } = E;
  const M = ll(46.7430, 8.1100), R = ll(46.6650, 7.9600), G0 = ll(46.7000, 7.9300);
  airVol(E, { x: M.x, z: M.z, r: 4200, y0: 500, y1: 2300, color: 0x2a7bd6 });             // CTR (bis zum Boden)
  airVol(E, { x: M.x - 2500, z: M.z + 1500, w: 16000, d: 12000, y0: 2900, y1: 4200, color: 0x7a2ad6, op: .1 });   // TMA (erst in der Höhe)
  airVol(E, { x: R.x, z: R.z, w: 3000, d: 2400, y0: 500, y1: 3200, color: 0xe23c3c, op: .2 });  // LS-R
  const g = E.glider({ top: '#f2c230', accent: '#1d3f7a' }); g.scale.setScalar(30);
  const P = track(THREE, [[0, G0.x - 3000, 2100, G0.z + 1500], [6, G0.x, 2250, G0.z], [10.5, R.x + 300, 2300, R.z - 2600], [13, R.x + 2600, 2200, R.z - 1800], [17, G0.x + 3500, 2400, G0.z - 500], [25, G0.x + 6000, 2500, G0.z - 1800]]);
  return {
    labels: [
      { txt: 'Klasse G: bis 600 m über Grund frei', at: () => new THREE.Vector3(G0.x - 2500, hAt(G0.x - 2500, G0.z + 2000) + 300, G0.z + 2000), t0: .5, t1: 5, cls: 'info' },
      { txt: 'CTR: bis zum Boden', at: () => new THREE.Vector3(M.x, 2500, M.z), t0: 5.2, t1: 10.3 },
      { txt: 'TMA: erst ab der Untergrenze', at: () => new THREE.Vector3(M.x - 6000, 4400, M.z), t0: 6, t1: 10.3 },
      { txt: 'Gesperrt, solange aktiv: abdrehen', at: () => new THREE.Vector3(R.x, 3400, R.z), t0: 10.6, t1: 15.3, cls: 'warn' },
      { txt: 'Abstand zu Wolken: 1500 m seitlich, 300 m vertikal', at: () => new THREE.Vector3(G0.x + 5200, 3050, G0.z - 1800), t0: 15.6, t1: 19.8, cls: 'info' },
      { txt: 'Beispiel, keine Luftraumkarte. Vor jedem Flug: Karte und DABS', at: () => new THREE.Vector3(G0.x + 3000, 3600, G0.z - 600), t0: 20, t1: 25 }
    ],
    at(t) {
      const p = fly(g, P, t, { bank: .9 });
      return { p, cu: [{ x: G0.x + 7000, z: G0.z - 2500, base: 2900, r: 900, top: 3700, a: .9 }, { ...ll(46.62, 7.86), base: 2950, r: 800, top: 3600, a: .7 }], cloudTime: t * 8, show: [0, 0, 0, 0], local: 0 };
    },
    cam(t, st) {
      const c = new THREE.Vector3((M.x + R.x + G0.x) / 3, 1200, (M.z + R.z + G0.z) / 3), a = .35 - t * .01;
      return { pos: new THREE.Vector3(c.x + Math.sin(a) * 19000, 15000, c.z + Math.cos(a) * 19000), look: new THREE.Vector3(c.x, 1600, c.z - 1500), near: 4 };
    }
  };
}
// Gämsen als einfache Tiere: Körper, Kopf, Beine (zum Bewegen als Gruppe)
function animals(E, pts) {
  const { THREE, hAt } = E, mat = new THREE.MeshStandardMaterial({ color: 0x5a4330, roughness: .9 }), list = [];
  for (const [x, z] of pts) { const g = new THREE.Group(); const body = new THREE.Mesh(new THREE.SphereGeometry(.5, 10, 8), mat); body.scale.set(.55, .55, 1.15); body.position.y = .95; g.add(body);
    const head = new THREE.Mesh(new THREE.SphereGeometry(.2, 8, 6), mat); head.position.set(0, 1.35, .62); g.add(head);
    for (const [lx, lz] of [[-.18, .4], [.18, .4], [-.18, -.4], [.18, -.4]]) { const l = new THREE.Mesh(new THREE.CylinderGeometry(.05, .04, .8, 5), mat); l.position.set(lx, .4, lz); g.add(l); }
    g.traverse(m => { m.castShadow = true; }); g.position.set(x, hAt(x, z), z); E.scene.add(g); list.push({ g, x, z }); }
  return list;
}
function wildKabel(E) {
  const { THREE, ll, hAt, ss, s5 } = E;
  const Z = ll(46.7180, 7.8200), ZY = hAt(Z.x, Z.z);
  const zone = airVol(E, { x: Z.x, z: Z.z, r: 380, y0: ZY - 150, y1: ZY + 260, color: 0xf08a24, op: .07 });
  const herd = animals(E, [[Z.x - 8, Z.z + 5], [Z.x + 4, Z.z - 6], [Z.x + 12, Z.z + 9], [Z.x - 3, Z.z + 16], [Z.x + 9, Z.z - 15]]);
  const g = E.glider({ top: '#1f6fd1', accent: '#f2c230' });
  const P = track(THREE, [[0, Z.x - 400, ZY + 230, Z.z + 300], [4, Z.x - 160, ZY + 120, Z.z + 120], [7.5, Z.x - 30, ZY + 90, Z.z + 40], [10.5, Z.x - 160, ZY + 80, Z.z + 220]]);
  // Kabel: Materialseilbahn über eine Schneise, Heuseil quer über den Hang, Masten am Landefeld
  const K1 = ll(46.6990, 7.8100), K2 = ll(46.7060, 7.8160);
  cables(E, [[K1.x, K1.z], [K2.x, K2.z]], 10, { sag: 14, r: .09, mast: 0x8a8a84 });
  const LF = ll(46.6866, 7.8606), LY = hAt(LF.x, LF.z);
  const m1 = []; for (let u = -300; u <= 300; u += 100) m1.push([LF.x + u, LF.z - 120]); cables(E, m1, 14);
  const P2 = track(THREE, [[10.5, K1.x - 120, hAt(K1.x, K1.z) + 70, K1.z + 160], [16, (K1.x + K2.x) / 2 + 40, hAt((K1.x + K2.x) / 2, (K1.z + K2.z) / 2) + 50, (K1.z + K2.z) / 2 + 60]]);
  const P3 = track(THREE, [[16, LF.x + 260, LY + 70, LF.z - 40], [21, LF.x + 120, LY + 30, LF.z + 20], [25, LF.x + 10, LY + 4, LF.z + 30]]);
  return {
    labels: [
      { txt: 'Wildruhezone: verbindlich', at: () => new THREE.Vector3(Z.x, ZY + 290, Z.z), t0: .5, t1: 6, cls: 'warn' },
      { txt: 'Tiere flüchten: sofort abdrehen', at: () => new THREE.Vector3(Z.x, ZY + 8, Z.z), t0: 6.5, t1: 10.5, cls: 'warn' },
      { txt: 'Materialseilbahn: auf keiner Karte', at: () => new THREE.Vector3((K1.x + K2.x) / 2, (hAt(K1.x, K1.z) + hAt(K2.x, K2.z)) / 2 + 10, (K1.z + K2.z) / 2), t0: 11, t1: 16, cls: 'warn' },
      { txt: 'Masten am Feldrand = Kabel', at: () => new THREE.Vector3(LF.x, LY + 22, LF.z - 120), t0: 16.3, t1: 25, cls: 'warn' }
    ],
    at(t) {
      let p;
      if (t < 10.5) p = fly(g, P, t, { bank: 2 }); else if (t < 16) p = fly(g, P2, t, { bank: 2 }); else p = fly(g, P3, t, { bank: 2 });
      const run = ss(6.2, 7, t);
      herd.forEach((h, i) => { const d = run * Math.max(0, t - 6.2) * (4 + i * .6); h.g.position.set(h.x + d * .7, hAt(h.x + d * .7, h.z - d * .7), h.z - d * .7); h.g.rotation.y = run ? 2.36 : i; h.g.position.y += run * Math.abs(Math.sin(t * 9 + i)) * .25; });
      zone.visible = t < 11;
      return { p, cu: [{ ...ll(46.74, 7.86), base: 2700, r: 650, top: 3300, a: .8 }], cloudTime: t * 4, show: [0, 0, 0, 0], local: 0 };
    },
    cam(t, st) {
      const p = st.p;
      const K = [[0, { pos: new THREE.Vector3(Z.x - 500, ZY + 420, Z.z + 700), look: new THREE.Vector3(Z.x, ZY + 60, Z.z) }], [5.5, { pos: new THREE.Vector3(Z.x - 22, hAt(Z.x - 22, Z.z + 28) + 9, Z.z + 28), look: new THREE.Vector3(Z.x, ZY + 1, Z.z) }],
        [10.45, { pos: new THREE.Vector3(Z.x - 30, hAt(Z.x - 30, Z.z + 40) + 14, Z.z + 40), look: new THREE.Vector3(p.x, p.y, p.z) }],
        [10.5, { pos: new THREE.Vector3(p.x - 20, p.y + 8, p.z + 40), look: new THREE.Vector3((K1.x + K2.x) / 2, (hAt(K1.x, K1.z) + hAt(K2.x, K2.z)) / 2, (K1.z + K2.z) / 2) }], [15.95, { pos: new THREE.Vector3(p.x - 25, p.y + 10, p.z + 45), look: new THREE.Vector3((K1.x + K2.x) / 2, (hAt(K1.x, K1.z) + hAt(K2.x, K2.z)) / 2, (K1.z + K2.z) / 2) }],
        [16, { pos: new THREE.Vector3(LF.x + 70, LY + 18, LF.z - 20), look: new THREE.Vector3(LF.x, LY + 8, LF.z - 120) }], [25, { pos: new THREE.Vector3(LF.x + 50, LY + 12, LF.z - 40), look: new THREE.Vector3(LF.x, LY + 8, LF.z - 120) }]];
      return { ...keyCam(K, t, s5), near: .5 };
    }
  };
}
// Schirmwahl: vier Klassen nebeneinander, gleiche Böe
function schirmwahl(E) {
  const { THREE, ll, ss, s5 } = E;
  const K = [{ n: 'EN-A', span: 10.4, chord: 2.85, top: '#2f9e5a' }, { n: 'EN-B', span: 11.0, chord: 2.62, top: '#1f6fd1' }, { n: 'EN-C', span: 11.7, chord: 2.38, top: '#e8b21d' }, { n: 'EN-D', span: 12.4, chord: 2.12, top: '#d8452b' }];
  const gl = K.map(k => E.glider({ span: k.span, chord: k.chord, top: k.top, accent: '#f4f1e8' }));
  const p0 = ll(46.690, 7.785), Y = 1500, yaw = Math.PI / 2;
  const base = (i, t) => new THREE.Vector3(p0.x + t * 10, Y - t * 1.2, p0.z + (i - 1.5) * 22);
  const fold = [.5, .5, .55, .6], open = [12.2, 13, 14, 15.6], turn = [0, .08, .25, .6];
  return {
    labels: K.map((k, i) => ({ txt: k.n, at: st => st.ps[i].clone().add(new THREE.Vector3(0, 9.5, 0)), t0: .5, t1: 22, cls: i === 3 ? 'warn' : i === 0 ? 'info' : '' })),
    at(t) {
      const ps = [];
      gl.forEach((g, i) => {
        const f = fold[i] * ss(10, 10.4, t) * (1 - ss(open[i] - .8, open[i], t));
        const yawOff = turn[i] * ss(10.2, 11.5, t) * (1 - ss(open[i] + .3, open[i] + 2.5, t)), shoot = decay(open[i], .15 + i * .1, t);
        const p = base(i, t); p.x += Math.sin(yawOff) * 0; ps.push(p);
        pose(g, { p, yaw: yaw + yawOff, roll: f * (.2 + i * .1), t: t + i, wingPitch: shoot + Math.sin(t * 2 + i) * .02, fold: f, foldSide: -1, brakeL: .12, brakeR: .12 + f * .3, flutter: .3 + f });
      });
      return { ps, p: ps[1], ...SKY(ll, t) };
    },
    cam(t, st) {
      const c = st.ps[1].clone().lerp(st.ps[2], .5);
      const Kc = [[0, { pos: new THREE.Vector3(c.x + 75, c.y + 6, c.z + 14), look: new THREE.Vector3(c.x, c.y + 4, c.z) }], [5.5, { pos: new THREE.Vector3(c.x + 80, c.y + 30, c.z + 8), look: new THREE.Vector3(c.x, c.y + 3, c.z) }],
        [9.5, { pos: new THREE.Vector3(c.x + 82, c.y + 8, c.z + 12), look: new THREE.Vector3(c.x, c.y + 4, c.z) }], [16, { pos: new THREE.Vector3(c.x + 80, c.y + 10, c.z + 14), look: new THREE.Vector3(c.x, c.y + 4, c.z) }], [22, { pos: new THREE.Vector3(c.x + 85, c.y + 12, c.z - 10), look: new THREE.Vector3(c.x, c.y + 4, c.z) }]];
      return { ...keyCam(Kc, t, s5), near: .5 };
    }
  };
}
// Gurtzeug, Retter, Schirm: Check am Startplatz
function gurtzeugRetter(E) {
  const { THREE, ll, hAt, ss, s5 } = E;
  const L = ll(46.7121, 7.7795), GY = hAt(L.x, L.z) + 1.02;   // flacher Platz oben am Niederhorn
  const g = E.glider({ top: '#1d6fd1', accent: '#f2c230' });
  const p = new THREE.Vector3(L.x, GY, L.z), P = (x, y, z) => p.clone().add(new THREE.Vector3(x, y, z));
  return {
    labels: [
      { txt: 'Beingurte und Brustgurt', at: () => P(0, -.1, .25), t0: .6, t1: 4.8 },
      { txt: 'Sitzposition, Rückenlehne', at: () => P(0, .6, -.35), t0: 1.6, t1: 4.8, cls: 'info' },
      { txt: 'Protektor: darf nicht zerdrückt sein', at: () => P(0, -.6, -.3), t0: 5, t1: 8.3 },
      { txt: 'Retter-Griff erreichbar, Splint sitzt', at: () => P(.25, -.3, 0), t0: 8.6, t1: 12.3, cls: 'warn' },
      { txt: 'Leinen und Tuch prüfen', at: () => new THREE.Vector3(L.x, hAt(L.x, L.z - 8.5) + 1.5, L.z - 8.5), t0: 12.6, t1: 16.8 },
      { txt: 'Vor jedem Flug: der ganze Check', at: () => P(0, 2.2, 0), t0: 17.2, t1: 22, cls: 'info' }
    ],
    at(t) {
      pose(g, { p, yaw: 0, t, lay: 1, ground: (lx, lz) => hAt(p.x + lx, p.z + lz) - p.y, groundY: -1.02, stand: 1, run: 0, lean: .08 + .1 * Math.sin(t * .8), brakeL: .1, brakeR: .1, flutter: 0, pilotYaw: Math.PI * ss(12, 13, t) * (1 - ss(16.5, 17.5, t)) });
      return { p, cu: [{ ...ll(46.67, 7.86), base: 2500, r: 600, top: 3000, a: .8 }], cloudTime: t * 4, show: [0, 0, 0, 0] };
    },
    cam(t) {
      const Wg = new THREE.Vector3(L.x, hAt(L.x, L.z - 8.5) + .4, L.z - 8.5);
      const K = [[0, { pos: P(3.3, 1.1, 4.2), look: P(0, .1, 0) }], [4.8, { pos: P(-3.3, .9, -3), look: P(0, 0, -.2) }], [8.4, { pos: P(4, 1, 1.5), look: P(0, 0, 0) }],
        [12.5, { pos: new THREE.Vector3(L.x + 6, Wg.y + 3, L.z - 3), look: Wg }], [17, { pos: P(7, 2.5, 7), look: P(0, .5, -3) }], [22, { pos: P(9, 3.5, 9), look: P(0, .5, -4) }]];
      return { ...keyCam(K, t, s5), near: .1 };
    }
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
  landevolte: { dur: 40, still: 25, summer: true, snow: 2900, exposure: .7, sun: { az: 170, el: 52 },
    steps: [
      { t: 0, h: 'Positionsraum', p: 'Am Rand des Landeplatzes Höhe abbauen, mit Achten statt Kreisen. Windsack und andere Piloten anschauen. (Zeitraffer)' },
      { t: 8, h: 'Gegenanflug', p: 'Mit dem Wind am Feld entlang. Hier entscheidest du, wann du eindrehst.' },
      { t: 17, h: 'Queranflug', p: 'Quer zum Wind. Höhe korrigieren: früher oder später eindrehen.' },
      { t: 22, h: 'Endanflug', p: 'Gegen den Wind, gerade und mit Fahrt. Hände eher oben. Aufrichten, Beine bereit.' },
      { t: 33.5, h: 'Abfangen', p: 'Kurz über dem Boden die Bremsen zügig ganz durchziehen, auf den Füssen landen, weiterlaufen.' },
    ],
    setup: landevolte },
  aussenlandung: { dur: 44, still: 30, summer: true, snow: 2900, exposure: .7, sun: { az: 165, el: 52 },
    steps: [
      { t: 0, h: 'Früh wählen', p: 'In guter Höhe ein grosses, ebenes, freies Feld aussuchen. Lieber gross und etwas weiter weg als klein und nah. (Zeitraffer)' },
      { t: 5, h: 'Masten suchen', p: 'Wo Masten stehen, hängen Kabel, auch wenn du sie nicht siehst. Viele sind auf keiner Karte.' },
      { t: 10, h: 'Wind lesen', p: 'Rauch, Fahnen, Wellen, Gras, Bäume und die Drift deines Schirms zeigen den Wind.' },
      { t: 16, h: 'Volte fliegen', p: 'Auch ohne Tafel eine normale Volte. Endanflug gegen den Wind, gerade, mit Fahrt.' },
      { t: 33, h: 'Nicht ins Lee', p: 'Nicht direkt hinter Bäumen oder Häusern landen: dort drehen Rotoren. Danach den Schirm ohne Schaden zusammenlegen.' },
    ],
    setup: aussenlandung },
  toplanding: { dur: 49, still: 38, summer: true, snow: 2900, exposure: .7, sun: { az: 160, el: 50 },
    steps: [
      { t: 0, h: 'Anschauen', p: 'Vor der Kante im Aufwind fliegen und den Platz oben anschauen: Hindernisse, Leute, Schirme am Boden.' },
      { t: 3, h: 'Anflug gegen den Wind', p: 'Mit genug Höhe und Fahrt über die Kante. Je weiter hinter der Kante, desto eher kommt Lee.' },
      { t: 10, h: 'Abbruch, wenn es nicht passt', p: 'Zu hoch oder zu weit hinten? Rechtzeitig zurück über die Kante ins Freie und neu anfliegen.' },
      { t: 31, h: 'Zweiter Anflug', p: 'Knapp hinter der Kante, gegen den Wind, mit Fahrt.' },
      { t: 44, h: 'Landen und sichern', p: 'Kurz abfangen, Schirm sofort herunterholen, damit er dich nicht zurück in die Luft zieht.' },
    ],
    setup: toplanding },
  klapper: { dur: 26, still: 9.5, summer: true, snow: 2900, exposure: .7, sun: { az: 165, el: 52 },
    steps: [
      { t: 0, h: 'Aktiv fliegen', p: 'Bremsen leicht angezogen, den Druck spüren. Nickt der Schirm vor: anbremsen, nickt er zurück: freigeben.' },
      { t: 4.5, h: 'Druck lässt nach', p: 'Links wird der Druck weniger: dort kurz und entschlossen nachbremsen, dann wieder freigeben.' },
      { t: 8, h: 'Seitenklapper: Richtung halten', p: 'Gewicht auf die offene Seite, offene Seite dosiert anbremsen, nicht überbremsen. Weg vom Hang.' },
      { t: 12, h: 'Öffnen', p: 'Meist öffnet er von selbst. Sonst auf der geklappten Seite mit einem langen, ruhigen Zug pumpen.' },
      { t: 16.5, h: 'Frontklapper', p: 'Die Vorderkante klappt unter. Der Schirm öffnet meist von selbst und schiesst vor: kurz und symmetrisch anbremsen.' },
    ],
    setup: klapper },
  stall: { dur: 30, still: 21, summer: true, snow: 2900, exposure: .7, sun: { az: 165, el: 52 },
    steps: [
      { t: 0, h: 'Nur im Sicherheitstraining', p: 'Über Wasser, mit Fluglehrer am Funk und Rettungsboot. Hier lernst du die Anzeichen zu erkennen.' },
      { t: 3, h: 'Sackflug', p: 'Schirm offen, fliegt kaum vorwärts, sinkt senkrecht. Es wird leise. Hände ganz hoch, nie in Bodennähe anbremsen.' },
      { t: 11, h: 'Trudeln', p: 'Eine Seite zu stark gebremst: Sie reisst ab und fliegt rückwärts, der Schirm dreht schnell. Sofort freigeben.' },
      { t: 19, h: 'Full Stall', p: 'Beide Bremsen ganz gezogen: die Kappe fällt hinter dich. Das Ausleiten ist anspruchsvoll und wird nur im Kurs geübt.' },
      { t: 26, h: 'Vorschiessen abfangen', p: 'Nach jedem Abriss schiesst der Schirm vor: dosiert abfangen. Klappt nichts mehr und die Höhe wird knapp: Notschirm.' },
    ],
    setup: stall },
  abstieg: { dur: 36, still: 25, summer: true, snow: 2900, exposure: .7, sun: { az: 165, el: 52 },
    steps: [
      { t: 0, h: 'Ohren anlegen', p: 'Die äusseren A-Leinen einklappen. Er sinkt mehr und fliegt weiter vorwärts. Mit Beschleuniger auch gegen Wind.' },
      { t: 9, h: 'B-Stall', p: 'Beide B-Gurte herunterziehen: senkrecht sinken ohne Vorwärtsfahrt. Zügig und symmetrisch freigeben. Handbuch lesen.' },
      { t: 17, h: 'Steilspirale einleiten', p: 'Innere Bremse schrittweise, Gewicht nach innen. Nicht zu schnell steiler werden.' },
      { t: 24, h: 'Kontrolliert drehen', p: 'Sinken über 10 m/s, hohe Fliehkraft. Schwindel nimmt schnell zu.' },
      { t: 28, h: 'Ausleiten', p: 'Gewicht zur Mitte, innere Bremse langsam freigeben, über mehrere Runden. Nicht abrupt, sonst schiesst er hoch.' },
    ],
    setup: abstieg },
  notschirm: { dur: 28, still: 7.5, summer: true, snow: 2900, exposure: .7, sun: { az: 165, el: 52 },
    steps: [
      { t: 0, h: 'Wann ziehen', p: 'Nach einer Kollision, bei einem Schirm, der sich nicht kontrollieren lässt, oder tief in Not. Nicht zu lange warten.' },
      { t: 3, h: 'Schauen', p: 'Zum Griff schauen. Im Stress findet die Hand ihn sonst nicht.' },
      { t: 4.4, h: 'Greifen, ziehen, werfen', p: 'Griff fest packen, Container mit einer klaren Bewegung öffnen, kräftig in den freien Luftraum werfen, loslassen.' },
      { t: 8.5, h: 'Hauptschirm einholen', p: 'Hintere Gurte kräftig und tief ziehen, damit die beiden Schirme nicht gegeneinander arbeiten.' },
      { t: 15, h: 'Landen', p: 'Aufrecht hängen, Füsse und Beine zusammen, Knie leicht gebeugt. Nie stehend landen, immer abrollen.' },
    ],
    setup: notschirm },
  siv: { dur: 26, still: 9, summer: true, snow: 2900, exposure: .7, sun: { az: 165, el: 52 },
    steps: [
      { t: 0, h: 'Über dem See', p: 'Ein Sicherheitstrainer SHV führt dich am Funk, das Rettungsboot ist bereit, du trägst eine Schwimmweste.' },
      { t: 6, h: 'Pendeln kennenlernen', p: 'Hohe Wingover und starkes Vorschiessen: du lernst, wie dein Schirm um Längs- und Querachse pendelt.' },
      { t: 14, h: 'Klapper und Abstiegshilfen', p: 'Front- und Seitenklapper, Ohren, B-Stall, Steilspirale: vom Einfachen zum Schwierigen.' },
      { t: 20, h: 'Kein Freipass', p: 'Was du über Wasser fliegst, übst du nicht allein über Land. Fähigkeiten regelmässig auffrischen.' },
    ],
    setup: siv },
  'baum-wasser': { dur: 30, still: 10, summer: true, snow: 2900, exposure: .7, sun: { az: 165, el: 52 },
    steps: [
      { t: 0, h: 'Baum unvermeidlich?', p: 'Gegen den Wind und langsam in die Krone fliegen, nicht seitlich an den Stamm. Beine zusammen, Gesicht schützen.' },
      { t: 7.5, h: 'Festhalten und warten', p: 'Sofort sicheren Halt am Stamm oder an einem dicken Ast. Nicht ungesichert hinunterklettern. Rega 1414 oder 112.' },
      { t: 15, h: 'Wasserlandung', p: 'Früh einen Landeplatz an Land suchen. Für eine Seeüberquerung genug Höhe einplanen.' },
      { t: 22, h: 'Weg vom Schirm', p: 'Im Wasser sofort weg vom Schirm und von den Leinen. Sie können dich unter Wasser ziehen.' },
    ],
    setup: baumWasser },
  wingover: { dur: 26, still: 14, summer: true, snow: 2900, exposure: .7, sun: { az: 165, el: 52 },
    steps: [
      { t: 0, h: 'Pendeln', p: 'Mit Gewicht und Bremse leicht hin und her pendeln, den Rhythmus spüren. Hohe Wingover nur im Sicherheitstraining.' },
      { t: 6, h: 'Steigern', p: 'Jede Seite etwas stärker, immer im Takt des Schirms.' },
      { t: 11, h: 'Äusseren Flügel stützen', p: 'Oben im Pendel den äusseren Flügel mit der äusseren Bremse stützen, sonst entlastet er und klappt gross ein.' },
      { t: 18, h: 'Auspendeln', p: 'Langsam kleiner werden lassen, nicht abrupt stoppen. Nie in Geländenähe üben.' },
    ],
    setup: wingover },
  fullstall: { dur: 26, still: 9, summer: true, snow: 2900, exposure: .7, sun: { az: 165, el: 52 },
    steps: [
      { t: 0, h: 'Nur im Kurs', p: COURSE },
      { t: 3, h: 'Einleiten', p: 'Beide Bremsen zügig und symmetrisch ganz durchziehen und halten. Die Kappe fällt hinter dich.' },
      { t: 7.5, h: 'Stabilisieren', p: 'Ruhig sitzen, Bremsen ruhig halten, bis die Kappe über dir rückwärts fliegt.' },
      { t: 14, h: 'Ausleiten', p: 'Symmetrisch und kontrolliert freigeben, wenn die Kappe über dir ist.' },
      { t: 15.5, h: 'Vorschiessen abfangen', p: 'Der Schirm schiesst vor: mit der richtigen Bremsmenge abfangen, nicht zu früh, nicht zu spät.' },
    ],
    setup: fullstall },
  heli: { dur: 24, still: 12, summer: true, snow: 2900, exposure: .7, sun: { az: 165, el: 52 },
    steps: [
      { t: 0, h: 'Grundlage', p: 'Full Stall und ruhiges Rückwärtsfliegen. ' + COURSE },
      { t: 5, h: 'Einleiten', p: 'Aus dem Rückwärtsflug wird die flache Drehung mit einseitig etwas mehr Bremse eingeleitet.' },
      { t: 9, h: 'Halten', p: 'Mit sehr feinem Bremsen die flache Drehung halten. Körper ruhig und zentral.' },
      { t: 17, h: 'Ausleiten', p: 'Im richtigen Moment beide Bremsen kontrolliert freigeben und das Vorschiessen abfangen.' },
    ],
    setup: heli },
  sat: { dur: 22, still: 12, summer: true, snow: 2900, exposure: .7, sun: { az: 165, el: 52 },
    steps: [
      { t: 0, h: 'Grundlage: Spirale', p: 'Eine saubere, kontrollierte Spirale. ' + COURSE },
      { t: 6, h: 'Übergang', p: 'Unter Anleitung wird die Drehachse zwischen dich und die Kappe verschoben.' },
      { t: 9, h: 'Halten', p: 'Ein Flügel fliegt vorwärts, der andere rückwärts, du schwingst seitlich mit. Mit Gewicht und Bremse stabil halten.' },
      { t: 16.5, h: 'Ausleiten', p: 'Kontrolliert ausleiten und das Vorschiessen abfangen.' },
    ],
    setup: sat },
  'asy-spirale': { dur: 20, still: 8, summer: true, snow: 2900, exposure: .7, sun: { az: 165, el: 52 },
    steps: [
      { t: 0, h: 'Was sie ist', p: 'Eine Spirale, in der der Schirm stark über dich hinaus pendelt. ' + COURSE },
      { t: 6, h: 'Sehr viel Energie', p: 'Grosse Fliehkräfte, Schwindel und Orientierungsverlust sind möglich. Der Schirm kann in die Leinen fallen.' },
      { t: 14, h: 'Material und Weg', p: 'Acro-Schirm, Acro-Gurtzeug mit meist zwei Rettern, SAT und Spirale sicher beherrschen, viel Höhe über Wasser.' },
    ],
    setup: asySpirale },
  tumbling: { dur: 20, still: 7, summer: true, snow: 2900, exposure: .7, sun: { az: 165, el: 52 },
    steps: [
      { t: 0, h: 'Nur für Profis', p: 'Eines der anspruchsvollsten und gefährlichsten Manöver. ' + COURSE },
      { t: 5, h: 'Überschlag', p: 'Der Schirm dreht ganz über dich hinweg, die Leinen werden kurz schlaff.' },
      { t: 12, h: 'Warum so gefährlich', p: 'Fällst du in Leinen oder Kappe, fliegt der Schirm nicht mehr: dann bleibt nur der Notschirm. Lasten beim Einfangen sind sehr hoch.' },
      { t: 16, h: 'Der Weg dahin', p: 'Die Trickmap der Swiss Acro League Stufe für Stufe, über Jahre, mit spezialisierten Acro-Trainern.' },
    ],
    setup: tumbling },
  'thermik-1': { dur: 28, still: 8, summer: true, snow: 2900, exposure: .7, sun: { az: 165, el: 52 },
    steps: [
      { t: 0, h: 'Erkennen', p: 'Warme Luft löst sich an der Felskante. Hinweise von weitem: ein Cumulus darüber, kreisende Piloten, Vögel.' },
      { t: 3.4, h: 'Der Schirm meldet sich', p: 'Er nickt zurück, der linke Flügel hebt sich, das Vario piepst.' },
      { t: 5, h: 'Hineinfliegen', p: 'Kurz geradeaus weiter, bis das Steigen spürbar ist.' },
      { t: 6.2, h: 'Zur angehobenen Seite drehen', p: 'Links hob es an, also links eindrehen. Gewicht nach innen, innere Bremse dosiert, äussere leicht mitführen.' },
      { t: 14.6, h: 'Kreis verschieben', p: 'Auf der stärkeren Seite 2 bis 3 Sekunden flacher fliegen, dann wieder eindrehen. So rutscht der Kreis in den Kern.' },
      { t: 19.5, h: 'Wind beachten', p: 'Die Thermik wird mit dem Wind versetzt. Nicht hinter die Krete ins Lee treiben lassen.' },
    ],
    setup: thermik1 },
  'thermik-2': { dur: 28, still: 8, summer: true, snow: 2900, exposure: .7, sun: { az: 165, el: 52 },
    steps: [
      { t: 0, h: 'Tangential einfliegen', p: 'Zwei Piloten kreisen schon links. Du fliegst tangential in ihren Kreis, nicht quer durch, und drehst gleich.' },
      { t: 5.5, h: 'Enger kreisen', p: 'Mehr Gewicht nach innen, innere Bremse etwas mehr, äussere stützt. Schräglage halten.' },
      { t: 10, h: 'Aktiv bleiben', p: 'Im starken Kern nickt der Schirm zurück: freigeben. Beim Ausflug nickt er vor: anbremsen.' },
      { t: 16, h: 'Mit den anderen', p: 'Gleiche Drehrichtung, Abstand halten, immer Blickkontakt. Wer tiefer ist, steigt dir entgegen.' },
      { t: 20.5, h: 'Verlieren und wiederfinden', p: 'Bart verloren? Zuerst gegen den Wind zurückfliegen. Dort hat er angefangen.' },
    ],
    setup: thermik2 },
  'thermik-3': { dur: 26, still: 10, summer: true, snow: 2900, exposure: .7, sun: { az: 165, el: 52 },
    steps: [
      { t: 0, h: 'Wolken lesen', p: 'Ein junger Cumulus mit scharfen Rändern trägt. Ein ausfransender zerfällt, sein Schatten kühlt den Boden.' },
      { t: 6, h: 'Starker Kern', p: 'Über 4 m/s, ruppiger Rand. Eng und gleichmässig kreisen, Druck in den Bremsen halten.' },
      { t: 14, h: 'Nahe der Basis', p: 'Unter der Wolke zieht es stärker. Rechtzeitig abfliegen, bevor dich die Wolke einsaugt.' },
      { t: 19.5, h: 'Zum nächsten Bart', p: 'Weg von der Basis, hin zur wachsenden Wolke. Ruhig bleiben und Reserven behalten.' },
    ],
    setup: thermik3 },
  'strecke-1': { dur: 26, still: 13, summer: true, snow: 2900, exposure: .7, sun: { az: 165, el: 52 },
    steps: [
      { t: 0, h: 'Hoch abfliegen', p: 'Erst mit guter Höhe weg, möglichst nahe an der Basis. (Zeitraffer)' },
      { t: 5, h: 'Landefeld im Gleitbereich', p: 'Immer eines erreichbar haben. Rechne vorsichtig: Gegenwind und Sinken kosten Gleitweg.' },
      { t: 11, h: 'Talquerung', p: 'An der breitesten Stelle mit viel Höhe, dorthin, wo drüben die nächste Thermik zu erwarten ist.' },
      { t: 19, h: 'Drüben ankommen', p: 'Hoch genug an der Sonnenseite ankommen. Sonst lieber früh und sicher landen.' },
    ],
    setup: strecke1 },
  'strecke-2': { dur: 24, still: 12, summer: true, snow: 2900, exposure: .7, sun: { az: 165, el: 52 },
    steps: [
      { t: 0, h: 'Auf Linien fliegen', p: 'Unter einer Wolkenstrasse trägt es auch im Gleiten. (Zeitraffer)' },
      { t: 4, h: 'Im Sinken schneller', p: 'Zwischen den Wolken sinkt es: Beschleuniger treten, kürzer in schlechter Luft bleiben.' },
      { t: 10, h: 'Im Steigen langsamer', p: 'Unter der nächsten Wolke Fuss vom Beschleuniger und langsamer gleiten. Nur gute Bärte kreisen, wenn du hoch bist.' },
      { t: 16, h: 'Beschleuniger sicher nutzen', p: 'Beschleunigt reagiert der Schirm heftiger. Bei Turbulenz Fuss weg und aktiv fliegen. Nie beschleunigt in Bodennähe.' },
    ],
    setup: strecke2 },
  'strecke-3': { dur: 26, still: 14, summer: true, snow: 2900, exposure: .7, sun: { az: 165, el: 52 },
    steps: [
      { t: 0, h: 'FAI-Dreieck', p: 'Jeder Schenkel ist mindestens 28 % der ganzen Strecke. So musst du auch gegen den Wind fliegen.' },
      { t: 6, h: 'Morgens an den Osthängen', p: 'Die Sonne wärmt zuerst die Osthänge. Starte, wenn das Thermikfenster aufgeht.' },
      { t: 12, h: 'Gegen den Wind in den besten Stunden', p: 'Die schwierigen Schenkel mittags fliegen, wenn es am stärksten trägt.' },
      { t: 19, h: 'Mit dem Wind nach Hause', p: 'Am Nachmittag die Westseiten, der letzte Schenkel mit Rückenwind. Müde? Die Landung zählt.' },
    ],
    setup: strecke3 },
  ausweichen: { dur: 27, still: 10, summer: true, snow: 2900, exposure: .7, sun: { az: 165, el: 52 },
    steps: [
      { t: 0, h: 'Gegenverkehr', p: 'Zwei Schirme fliegen aufeinander zu: Beide weichen nach rechts aus. Vorher über die Schulter schauen.' },
      { t: 7.5, h: 'Am Hang', p: 'Wer den Hang rechts hat, hält seinen Kurs. Wer den Hang links hat, weicht nach rechts aus, weg vom Hang.' },
      { t: 13.5, h: 'In der Thermik', p: 'Wer zuerst kreist, bestimmt die Drehrichtung. Tangential einfliegen und gleich drehen wie die anderen.' },
      { t: 19.5, h: 'Bei der Landung', p: 'Wer tiefer ist, hat Vortritt. Der Höhere wartet und fliegt seine Volte etwas weiter.' },
    ],
    setup: ausweichen },
  luftraum: { dur: 25, still: 12, summer: true, snow: 2900, exposure: .7, sun: { az: 165, el: 52 },
    steps: [
      { t: 0, h: 'Klasse G', p: 'Vom Boden bis 600 m über Grund ist der Luftraum unkontrolliert: Hier fliegst du ohne Freigabe. Im Zeitraffer, als Beispiel.' },
      { t: 5, h: 'CTR und TMA', p: 'Eine Kontrollzone (CTR) reicht bis zum Boden. Eine TMA beginnt erst in der Höhe. Ohne Funk ist Klasse C und D für dich verboten: Unter der TMA-Untergrenze bleiben.' },
      { t: 10.5, h: 'Gesperrte Gebiete', p: 'Ein rotes Gebiet (LS-R) ist verboten, solange es aktiv ist. Also früh abdrehen.' },
      { t: 15.5, h: 'Sichtflugregeln', p: 'Über 300 m über Grund: 1,5 km Sicht, 1500 m seitlich und 300 m vertikal Abstand zu Wolken.' },
      { t: 20, h: 'Vor jedem Flug', p: 'Luftraumkarte und das tägliche Bulletin DABS anschauen. Die Zeiten und Höhen ändern sich von Tag zu Tag.' },
    ],
    setup: luftraum },
  'wild-kabel': { dur: 25, still: 7, summer: true, snow: 2900, exposure: .7, sun: { az: 165, el: 52 },
    steps: [
      { t: 0, h: 'Schutzgebiete', p: 'Wildruhezonen und Schutzgebiete sind verbindlich, oft im Winter und Frühling. Du findest sie auf map.geo.admin.ch und in der AFC-Karte.' },
      { t: 3.5, h: 'Rücksicht auf Tiere', p: 'Nicht tief über Tiere fliegen und nicht über ihnen kreisen. Werden sie unruhig oder flüchten sie: sofort abdrehen.' },
      { t: 11, h: 'Kabel sind oft unsichtbar', p: 'Achte auf Masten, Schneisen und Seilbahnstationen. Heuseile und Materialseilbahnen fehlen oft auf jeder Karte.' },
      { t: 16, h: 'Am Landeplatz zuerst Kabel suchen', p: 'Masten am Feldrand heissen: Dort hängen Kabel. Mit Abstand anfliegen, nur auf gemähten Wiesen landen.' },
    ],
    setup: wildKabel },
  schirmwahl: { dur: 22, still: 11, summer: true, snow: 2900, exposure: .7, sun: { az: 165, el: 52 },
    steps: [
      { t: 0, h: 'Vier Klassen', p: 'Von EN-A bis EN-D. Wichtig ist, wie viele Stunden du in den letzten zwei Jahren wirklich geflogen bist.' },
      { t: 5.5, h: 'Schlanker heisst anspruchsvoller', p: 'Mehr Zellen und eine schlankere Form bringen Leistung. Dafür reagiert der Schirm schneller und verlangt mehr von dir.' },
      { t: 10, h: 'Gleiche Böe, andere Reaktion', p: 'Alle vier klappen in derselben Böe ein. Der A-Schirm öffnet ruhig, der D-Schirm dreht weg und schiesst vor.' },
      { t: 16, h: 'Ehrlich wählen', p: 'Startgewicht in der Mitte bis im oberen Teil des Bereichs. Probefliegen, wenn möglich in Thermik. Fähigkeiten kann man nicht kaufen.' },
    ],
    setup: schirmwahl },
  'gurtzeug-retter': { dur: 22, still: 9, summer: true, snow: 2900, exposure: .7, sun: { az: 165, el: 52 },
    steps: [
      { t: 0, h: 'Gurtzeug einstellen', p: 'Lass es von einer Fachperson auf dich einstellen: Sitzposition, Rückenlehne, Beingurte. Den Brustgurt nach Handbuch.' },
      { t: 5, h: 'Protektor', p: 'Ein Airbag muss sich füllen können, ein Schaumprotektor darf nicht zerdrückt sein.' },
      { t: 8.5, h: 'Retter', p: 'Lüften und neu packen alle 6, spätestens alle 12 Monate. Der Griff muss im Sitzen gut erreichbar sein, Retter und Gurtzeug müssen zusammenpassen.' },
      { t: 12.5, h: 'Schirm', p: 'Nachprüfung nach Herstellerangabe: Leinen, Tuch und Trimmung. Nach Baum- oder Wasserlandung sofort prüfen lassen. Trocken und dunkel lagern.' },
      { t: 17, h: 'Vor jedem Flug', p: 'Beingurte, Retter-Griff und Splint, Leinen und Tragegurte: jedes Mal, ohne Ausnahme.' },
    ],
    setup: gurtzeugRetter },
};
