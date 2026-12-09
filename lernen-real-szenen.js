/**
 * Szenen für lernen-real.js. Jede Szene: { dur, steps[{t,h,p}], sun, setup(E) -> { wall, labels[], at(t), cam(t, st) } }.
 * at(t) liefert den Zustand (Wolkenwachstum grow, Linsen lens[], Windfäden show[4], local, cloudTime, Schirm),
 * cam(t, st) die Kamera { pos, look, near, fov }. E: Gelände (ll, hAt, gAt, crestAt, windAt), Helfer (ss, s5, V3), flow(), glider().
 */

// ---------- Föhn: Stromlinien ----------
// Oben gleichmässige Südströmung; über dem Kamm folgt die Luft dem geglätteten Gelände, im Lee stürzt die unterste
// Schicht als Fallwind ins Tal, höhere Schichten schwingen als Leewellen. Am Talboden lenkt das Geländemodell
// (WindNinja/OpenFOAM, Südanströmung) die Luft durch die Täler.
function foehnLines(E) {
  const { W, ll, hAt, gAt, crestAt, windAt, WM, HM } = E;
  const LAM = 6500, D0 = 6700;
  function flowLine(x0, agl0, kind) {
    const pts = []; let x = x0, z = crestAt(x0)[0] + 9000, y = 0; const hc0 = crestAt(x0)[1];
    for (let i = 0; i < 1400; i++) {
      const [zc, hc] = crestAt(x), d = zc - z, g1 = gAt(W.HS1, x, z), g2 = gAt(W.HS2, x, z), ht = hAt(x, z);
      let yt;
      if (kind === 0) yt = d < 0 ? Math.max(g2 + agl0, Math.min(hc + agl0, g1 + agl0 + 600 * Math.max(0, 1 + d / 6000))) : Math.max(g1 + 90 + agl0 * Math.exp(-d / 1500), ht + 60);
      else {
        const fade = Math.min(1, Math.max(0, d / 2000)) * Math.exp(-Math.max(0, d - 16000) / 8000);
        yt = (d < 0 ? Math.max(g2 + agl0, hc0 * (1 + d / 30000) + agl0) : hc0 + agl0 - 250 * fade) + (d > 0 ? 380 * Math.cos(2 * Math.PI * (d - D0) / LAM) * fade : 0);
        yt = Math.max(yt, ht + 150);
      }
      y = i === 0 ? yt : y + (yt - y) * (kind === 0 && d > 0 ? .35 : .18);
      pts.push(x, y, z);
      z -= 45;
      if (z < -HM / 2 + 600 || x < -WM / 2 + 500 || x > WM / 2 - 500 || d > (kind ? 15000 : 11000)) break;
    }
    return pts;
  }
  function valleyLine(x, z, agl) {
    const pts = [];
    for (let i = 0; i < 700; i++) {
      pts.push(x, Math.max(gAt(W.HS1, x, z), hAt(x, z) + 25) + agl, z);
      const [u, v] = windAt(x, z), l = Math.hypot(u, v); if (l < .05) break;
      x += u / l * 40; z += -v / l * 40;
      if (z < -HM / 2 + 600) break;
    }
    return pts;
  }
  function rotorLine(cx, cy, cz, r, turns) { const pts = []; for (let i = 0; i <= 64 * turns; i++) { const a = i / 64 * Math.PI * 2; pts.push(cx + i * 1.2, cy - Math.cos(a) * r * .75, cz - Math.sin(a) * r); } return pts; }
  let s = 99; const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
  const lines = [], xs = ll(46.55, 7.80).x, xe = ll(46.55, 8.20).x;
  for (let x = xs; x <= xe; x += 820) {
    lines.push({ pts: flowLine(x + rnd() * 250, 120 + rnd() * 160, 0), kind: 0 });
    if (rnd() < .45) lines.push({ pts: flowLine(x + 300 + rnd() * 200, 800 + rnd() * 250, 1), kind: 1 });
  }
  for (const [la, lo] of [[46.615, 8.07], [46.625, 8.04], [46.63, 8.0], [46.608, 8.10], [46.58, 7.91], [46.56, 7.905], [46.60, 7.91], [46.54, 7.90]])
    for (let k = 0; k < 3; k++) { const p = ll(la + (rnd() - .5) * .006, lo + (rnd() - .5) * .008); lines.push({ pts: valleyLine(p.x, p.z, 50 + rnd() * 90), kind: 3 }); }
  for (let k = 0; k < 6; k++) { const p = ll(46.612 + (rnd() - .5) * .006, 7.99 + k * .017 + rnd() * .006), ht = gAt(W.HS2, p.x, p.z); lines.push({ pts: rotorLine(p.x, ht + 420 + rnd() * 150, p.z, 200 + rnd() * 80, 2), kind: 2 }); }
  return lines;
}

export const SCENES = {
  foehn: {
    dur: 36, still: 9, sun: { az: 205, el: 18 },
    steps: [
      { t: 0, h: 'Südwind staut sich am Alpenkamm', p: 'Auf der Südseite steigt die Luft auf und wird zur Wolke. Über dem Kamm steht die Föhnmauer.' },
      { t: 7.5, h: 'Fallwind auf der Nordseite', p: 'Die Luft stürzt warm und trocken in die Täler. Unter den Wellen drehen Rotoren.' },
      { t: 15, h: 'Mitten im Föhn', p: 'Der Schirm fliegt gegen den Wind und wird trotzdem rückwärts versetzt. Die Turbulenz klappt ihn ein.' },
      { t: 28.5, h: 'Darum: nicht fliegen', p: 'Föhnmauer, Linsenwolken und starker Wind im Tal sind klare Zeichen.' }
    ],
    setup(E) {
      const { THREE, ll, V3, ss, s5 } = E;
      E.flow(foehnLines(E));
      const GP = ll(46.632, 8.03), GY = 2050;
      { // Windfäden um den Schirm
        const loc = []; let s = 7; const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
        for (let k = 0; k < 70; k++) { const x = GP.x + (rnd() - .5) * 120, y = GY + (rnd() - .4) * 60, z0 = GP.z + 120, pts = []; for (let z = z0; z > GP.z - 260; z -= 6) pts.push(x + Math.sin(z * .02 + k) * 1.5, y + Math.sin(z * .013 + k * 2) * 2 - (z0 - z) * .04, z); loc.push({ pts, kind: 4 }); }
        E.flow(loc);
      }
      const glider = E.glider();
      const L0 = ll(46.615, 8.03), L1 = ll(46.60, 7.84), L2 = ll(46.64, 8.22);
      const gState = t => {
        const tt = Math.max(0, t - 12);
        const pos = new THREE.Vector3(GP.x + Math.sin(tt * .21) * 4, GY - 2.4 * tt + Math.sin(tt * 1.3) * 1.2, GP.z - 4.2 * tt);
        const fold = ss(21.9, 22.25, t) * (1 - ss(23.3, 24.6, t)) * .78;
        const turb = Math.sin(t * 2.3) * .5 + Math.sin(t * 3.7 + 1) * .3 + Math.sin(t * 5.9 + 2) * .2;
        return { pos, fold, turb, roll: turb * .13 + fold * .32 + Math.sin(t * 1.1) * .04,
          yaw: Math.sin(t * .7) * .07 + fold * .45 * ss(22, 23.5, t) - ss(23.5, 26, t) * .2 * (1 - ss(26, 28, t)),
          pitchW: Math.sin(t * 2.9 + .5) * .09 + Math.sin(t * 4.3) * .05 - fold * .12 };
      };
      const orbit = (G, a, d, h) => ({ pos: new THREE.Vector3(G.pos.x + Math.sin(a) * d, G.pos.y + h, G.pos.z + Math.cos(a) * d), look: new THREE.Vector3(G.pos.x, G.pos.y + 3.2, G.pos.z) });
      return {
        wall: true,
        labels: [
          { txt: 'Föhnmauer', at: () => V3(46.552, 7.985, 4420), t0: 4.2, t1: 14.5 },
          { txt: 'Linsenwolken', at: () => V3(46.615, 8.03, 5700), t0: 6.2, t1: 14.5 },
          { txt: 'Fallwind stürzt ins Tal', at: () => V3(46.598, 8.035, 2150), t0: 9.6, t1: 15.5, cls: 'info' },
          { txt: 'Rotor: harte Turbulenz', at: () => V3(46.612, 8.0, 1750), t0: 11.3, t1: 16, cls: 'warn' },
          { txt: 'Fliegt vorwärts, wird rückwärts versetzt', at: st => st.G.pos.clone().add(new THREE.Vector3(0, 9.2, 0)), t0: 17.6, t1: 21.6 },
          { txt: 'Klapper in der Turbulenz', at: st => st.G.pos.clone().add(new THREE.Vector3(0, 9.2, 0)), t0: 22.3, t1: 26, cls: 'warn' }
        ],
        at(t) {
          const near = ss(15, 17, t) * (1 - ss(27.5, 30, t)), nearL = ss(16.4, 17.4, t) * (1 - ss(27.6, 28.6, t));
          const G = gState(t);
          glider.position.copy(G.pos); glider.rotation.set(0, G.yaw, 0, 'YXZ'); glider.rotateZ(G.roll);
          glider.userData.wing.rotation.set(G.pitchW, 0, 0);
          glider.userData.update({ fold: G.fold, foldSide: -1, brakeL: .12 + Math.max(0, G.turb) * .1 + ss(22.4, 22.9, t) * (1 - ss(24, 25, t)) * .35, brakeR: .12 + Math.max(0, -G.turb) * .1, flutter: .6 + Math.abs(G.turb), time: t });
          return {
            G, grow: .58 + .42 * ss(0, 9, t), cloudTime: t * 4,
            lens: [{ x: L0.x, y: 5600, z: L0.z, rx: 8000, ry: 75, rz: 1700, a: ss(1.5, 8, t) }, { x: L1.x, y: 6000, z: L1.z, rx: 5500, ry: 65, rz: 1300, a: .9 * ss(3, 10, t) }, { x: L2.x, y: 6300, z: L2.z, rx: 6500, ry: 70, rz: 1500, a: .8 * ss(4, 11, t) }],
            show: [ss(7.5, 9.5, t) * (1 - .6 * near) * .75, ss(8.5, 10.5, t) * (1 - .6 * near) * .75, ss(10, 11.5, t) * (1 - near), ss(9, 11, t)], local: nearL * .8
          };
        },
        cam(t, st) {
          const G = st.G;
          const S = [
            [0, { pos: V3(46.713, 7.868, 3450), look: V3(46.585, 7.985, 3250) }],
            [7.5, { pos: V3(46.685, 7.89, 3450), look: V3(46.58, 7.995, 3150) }],
            [10.5, { pos: V3(46.652, 7.935, 3050), look: V3(46.585, 8.0, 2550) }],
            [13.5, { pos: V3(46.645, 7.99, 2650), look: V3(46.605, 8.025, 2150) }],
            [17, orbit(G, 2.15, 30, 7)], [21.5, orbit(G, 2.55, 21, 5)], [26.5, orbit(G, 3.05, 19, 4)], [28.5, orbit(G, 3.2, 40, 12)],
            [33, { pos: V3(46.672, 8.085, 3550), look: V3(46.585, 7.99, 3000) }],
            [36, { pos: V3(46.678, 8.094, 3700), look: V3(46.585, 7.99, 3100) }]
          ];
          let i = 0; while (i < S.length - 2 && t > S[i + 1][0]) i++;
          const [ta, A] = S[i], [tb, B] = S[i + 1], k = s5(ta, tb, t);
          const pos = A.pos.clone().lerp(B.pos, k), look = A.look.clone().lerp(B.look, Math.min(1, k * 1.08));
          return { pos, look, near: pos.distanceTo(G.pos) < 400 ? .5 : 4 };
        }
      };
    }
  }
};
