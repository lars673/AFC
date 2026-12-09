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

// ---------- Talwind: Linien entlang der Täler ----------
function along(E, path, o) {   // path: [[lat, lon], ...]; Linie mit seitlichem Versatz off (m) und Höhe agl über dem Talboden
  const { ll, hAt, gAt, W } = E, P = path.map(([a, b]) => ll(a, b)), pts = [];
  for (let k = 0; k < P.length - 1; k++) {
    const A = P[k], B = P[k + 1], L = Math.hypot(B.x - A.x, B.z - A.z), nx = -(B.z - A.z) / L, nz = (B.x - A.x) / L;
    for (let d = 0; d < L; d += 40) {
      const f = d / L, x = A.x + (B.x - A.x) * f + nx * o.off, z = A.z + (B.z - A.z) * f + nz * o.off;
      pts.push(x, Math.max(hAt(x, z), Math.min(hAt(x, z) + 400, gAt(W.HS1, x, z) * .25 + hAt(x, z) * .75)) + o.agl, z);
    }
  }
  return pts;
}
function rev(pts) { const r = []; for (let i = pts.length - 3; i >= 0; i -= 3) r.push(pts[i], pts[i + 1], pts[i + 2]); return r; }
function slopeLines(E, box, n, seed) {   // Hangaufwind: kurze Linien bergauf an steilen, sonnigen Hängen
  const { ll, hAt } = E; let s = seed; const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
  const a = ll(box[0], box[1]), b = ll(box[2], box[3]), out = [];
  for (let k = 0; k < n * 8 && out.length < n; k++) {
    let x = a.x + (b.x - a.x) * rnd(), z = a.z + (b.z - a.z) * rnd();
    const gx = (hAt(x + 30, z) - hAt(x - 30, z)) / 60, gz = (hAt(x, z + 30) - hAt(x, z - 30)) / 60, g = Math.hypot(gx, gz);
    if (g < .35 || g > 1.4 || gz > -.1 * g) continue;      // steil genug, Hang schaut nach Süden (steigt nach Norden an)
    const pts = [];
    for (let i = 0; i < 28; i++) { pts.push(x, hAt(x, z) + 40, z); const hx = (hAt(x + 30, z) - hAt(x - 30, z)) / 60, hz = (hAt(x, z + 30) - hAt(x, z - 30)) / 60, l = Math.hypot(hx, hz) || 1; x += hx / l * 32; z += hz / l * 32; }
    out.push({ pts, kind: 1 });
  }
  return out;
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
  },
  talwind: {
    dur: 36, still: 20, summer: true, snow: 2850, exposure: .66, sun: { az: 70, el: 5 },
    steps: [
      { t: 0, h: 'Morgen: Bergwind', p: 'Die Hänge sind noch kalt. Kalte Luft fliesst talabwärts hinaus auf den Bödeli und die Seen.' },
      { t: 7, h: 'Vormittag: Hangaufwind', p: 'Die Sonne wärmt die Hänge. Die Luft steigt an ihnen auf, über den Gipfeln entstehen die ersten Quellwolken.' },
      { t: 15, h: 'Nachmittag: Talwind', p: 'Von den Seen strömt Luft talaufwärts nach. Am Landeplatz bläst es jetzt kräftig.' },
      { t: 18, h: 'Landen im Talwind', p: 'Gegen den Wind anfliegen. Der Schirm kommt am Boden kaum noch vorwärts, darum früh und genug hoch ins Endteil.' },
      { t: 27, h: 'Abend: der Wind dreht', p: 'Die Hänge kühlen ab. Unten setzt der Bergwind ein, darüber weht noch Talwind.' }
    ],
    setup(E) {
      const { THREE, ll, hAt, V3, ss, s5 } = E;
      // Lütschentäler: Linien aus dem Geländemodell (fliesst bei Südlage talabwärts), Talwind = umgekehrt.
      // Seen: gerade entlang der Seeachse (Thunersee nach Südosten, Brienzersee nach Nordosten).
      const { windAt, gAt, W } = E;
      const vLine = (x, z, agl) => { const pts = []; for (let i = 0; i < 600; i++) { const ht = hAt(x, z); pts.push(x, Math.max(ht, gAt(W.HS1, x, z) * .2 + ht * .8) + agl, z); const [u, v] = windAt(x, z), l = Math.hypot(u, v); if (l < .05 || ht < 575) break; x += u / l * 35; z -= v / l * 35; } return pts; };
      let sd = 5; const rnd = () => (sd = (sd * 16807) % 2147483647) / 2147483647;
      const tal = [], berg = [];
      for (const [la, lo, n] of [[46.624, 8.03, 6], [46.628, 7.99, 5], [46.585, 7.909, 6], [46.612, 7.906, 4], [46.645, 7.888, 4]]) for (let k = 0; k < n; k++) {
        const p = ll(la + (rnd() - .5) * .004, lo + (rnd() - .5) * .006), down = vLine(p.x, p.z, 40 + rnd() * 140);
        tal.push({ pts: rev(down), kind: 3 });
        if (k % 2 === 0) berg.push({ pts: vLine(p.x, p.z, 12 + rnd() * 25), kind: 0 });
      }
      const lake = (a, b, n, w, kind, back) => { for (let k = 0; k < n; k++) { const A = ll(...a), B = ll(...b), L = Math.hypot(B.x - A.x, B.z - A.z), nx = -(B.z - A.z) / L, nz = (B.x - A.x) / L, off = (rnd() - .5) * w, pts = [];
        for (let d = 0; d < L; d += 40) { const x = A.x + (B.x - A.x) * d / L + nx * off, z = A.z + (B.z - A.z) * d / L + nz * off; pts.push(x, Math.max(hAt(x, z), 558) + 30 + rnd() * 3 + (kind ? 60 : 0), z); }
        (kind === 3 ? tal : berg).push({ pts: back ? rev(pts) : pts, kind }); } };
      lake([46.735, 7.715], [46.688, 7.845], 9, 1600, 3, false); lake([46.735, 7.715], [46.688, 7.845], 4, 1200, 0, true);
      lake([46.693, 7.885], [46.748, 8.02], 8, 1400, 3, false); lake([46.693, 7.885], [46.748, 8.02], 4, 1000, 0, true);
      // Bödeli: vom Thunersee zur Lütschine und zum Brienzersee
      for (let k = 0; k < 8; k++) { const off = (rnd() - .5) * .006; tal.push({ pts: along(E, [[46.69 + off, 7.84], [46.684 + off, 7.858], [46.672, 7.866 + off * .5], [46.662, 7.869]], { off: 0, agl: 50 + rnd() * 100 }), kind: 3 }); }
      E.flow(tal); E.flow(berg);
      E.trees(46.663, 7.869, 2200, 2600, [[ll(46.6632, 7.8688).x, ll(46.6632, 7.8688).z, 180]]);
      E.flow(slopeLines(E, [46.70, 7.82, 46.60, 8.05], 50, 17));
      E.flow(slopeLines(E, [46.73, 7.80, 46.685, 8.06], 70, 23));   // Harder und Brienzer Nordufer: Südhänge über dem See
      { // Windfäden am Landeplatz: Talwind weht nach Süden (talaufwärts)
        const loc = [], P0 = ll(46.6632, 7.8688), y0 = hAt(P0.x, P0.z);
        for (let k = 0; k < 45; k++) { const x = P0.x - 80 + rnd() * 160, y = y0 + 2 + rnd() * 25, z0 = P0.z - 180 + rnd() * 60, pts = [];
          for (let z = z0; z < P0.z + 180; z += 4) pts.push(x + Math.sin(z * .03 + k) * 1.2, Math.max(hAt(x, z) + 1.5, y + Math.sin(z * .02 + k * 2) * 1.5), z); loc.push({ pts, kind: 5 }); }
        E.flow(loc);
      }
      // Landeplatz Wilderswil mit Windsack
      const LP = ll(46.6632, 7.8688), LY = hAt(LP.x, LP.z);
      const sock = new THREE.Group(); sock.position.set(LP.x + 22, LY, LP.z - 8);
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(.06, .08, 6, 8), new THREE.MeshStandardMaterial({ color: 0xdddddd, roughness: .5 })); pole.position.y = 3; pole.castShadow = true; sock.add(pole);
      const cone = new THREE.Group(); cone.position.y = 5.9; sock.add(cone);
      for (let i = 0; i < 5; i++) { const m = new THREE.Mesh(new THREE.CylinderGeometry(.3 - i * .045, .3 - (i + 1) * .045, .55, 14, 1, true), new THREE.MeshStandardMaterial({ color: i % 2 ? 0xffffff : 0xe8541e, roughness: .7, side: THREE.DoubleSide })); m.rotation.x = Math.PI / 2; m.position.z = .3 + i * .55; m.castShadow = true; cone.add(m); }
      E.scene.add(sock);
      const glider = E.glider({ top: '#2a7a4a', accent: '#f2c230' });
      // Uhrzeit und Sonnenstand (Sommertag): Zeitraffer, während der Landung steht die Uhr
      const clock = t => t < 17 ? 6.5 + (t / 17) * 8.5 : t < 27 ? 15 : 15 + (t - 27) / 9 * 5.5;
      const SUN = [[6.5, 70, 5], [9, 100, 30], [12, 145, 60], [13.5, 185, 64], [15, 225, 55], [18, 270, 25], [20.5, 300, 1]];
      const sunAt = h => { let i = 0; while (i < SUN.length - 2 && h > SUN[i + 1][0]) i++; const [h0, a0, e0] = SUN[i], [h1, a1, e1] = SUN[i + 1], k = Math.min(1, Math.max(0, (h - h0) / (h1 - h0))); return { az: a0 + (a1 - a0) * k, el: e0 + (e1 - e0) * k }; };
      const CU = [[46.66, 7.965, 2900, 900], [46.714, 7.95, 2600, 800], [46.615, 7.945, 2850, 800], [46.648, 8.02, 3000, 1000], [46.69, 8.00, 2750, 700], [46.625, 7.86, 2800, 700]].map(([a, b, base, r]) => ({ ...ll(a, b), base, r }));
      // Endanflug gegen den Talwind (Wind weht nach Süden, Schirm fliegt nach Norden)
      const gPos = t => {
        const k = Math.min(1, Math.max(0, (t - 17.5) / 8.5)), e = 1 - Math.pow(1 - k, 1.4);
        return new THREE.Vector3(LP.x - 3 + Math.sin(t * .8) * .6, LY + 1.1 + Math.max(0, 22 * (1 - e)) , LP.z + 70 * (1 - e));
      };
      return {
        labels: [
          { txt: 'Bergwind fliesst talabwärts', at: () => V3(46.662, 7.873, hAt(ll(46.662, 7.873).x, ll(46.662, 7.873).z) + 160), t0: 1.5, t1: 7, cls: 'info' },
          { txt: 'Hangaufwind an sonnigen Hängen', at: () => V3(46.700, 7.875, 1350), t0: 8.5, t1: 15 },
          { txt: 'Erste Quellwolken', at: () => V3(46.714, 7.95, 3350), t0: 11, t1: 15.5 },
          { txt: 'Talwind talaufwärts', at: () => V3(46.676, 7.863, 760), t0: 14.5, t1: 18 },
          { txt: 'Windsack gestreckt: kräftiger Talwind', at: () => new THREE.Vector3(LP.x + 22, LY + 7.5, LP.z - 8), t0: 18.2, t1: 21.8 },
          { txt: 'Gegen den Wind landen', at: st => st.gp.clone().add(new THREE.Vector3(0, 9, 0)), t0: 22, t1: 26.5 },
          { txt: 'Unten Bergwind, darüber Talwind', at: () => V3(46.668, 7.869, 900), t0: 30, t1: 36 }
        ],
        at(t) {
          const h = clock(t), sun = sunAt(h);
          const berg = Math.max(1 - ss(4, 8, t), ss(29, 33, t)), slope = ss(7.5, 10, t) * (1 - ss(26.5, 30, t)), tal = ss(11, 16, t) * (1 - .6 * ss(29, 35, t));
          const grow = ss(9, 20, t) * (1 - ss(28, 34, t));
          const cu = CU.map((c, i) => ({ x: c.x, z: c.z, base: c.base, r: c.r, top: c.base + 900 + i * 120, a: Math.max(0, Math.min(1, grow * 1.25 - i * .06)) }));
          // Windsack: hängt am Morgen, gestreckt im Talwind (zeigt nach Süden = Windrichtung)
          const wsp = Math.max(tal, berg * .35), dirS = tal >= berg * .35 ? 0 : Math.PI;
          sock.rotation.y = dirS + Math.sin(t * 1.7) * .08 * wsp; cone.rotation.x = (1 - wsp) * 1.25 + Math.sin(t * 6.1) * .05 * wsp;
          const gp = gPos(t), vis = t > 16.8 && t < 28.5;
          glider.visible = vis;
          if (vis) {
            const k = Math.min(1, Math.max(0, (t - 17.5) / 8.5));
            glider.position.copy(gp); glider.rotation.set(0, Math.PI + Math.sin(t * 1.3) * .05, 0, 'YXZ'); glider.rotateZ(Math.sin(t * 2.1) * .05);
            const flare = ss(.78, .95, k);
            glider.userData.wing.rotation.set(-.05 - flare * .12, 0, 0);
            glider.userData.update({ brakeL: .15 + flare * .75, brakeR: .15 + flare * .75, flutter: .3, time: t });
          }
          return { gp, sun, cu, grow: 0, cloudTime: t * 6, show: [berg * .9, slope * .8, 0, tal * .9], local: vis ? tal * .7 : 0 };
        },
        cam(t, st) {
          const g = st.gp;
          const S = [
            [0, { pos: V3(46.716, 7.80, 1950), look: V3(46.655, 7.885, 900) }],
            [7, { pos: V3(46.650, 7.852, 1450), look: V3(46.700, 7.885, 1250) }],
            [12, { pos: V3(46.643, 7.848, 2150), look: V3(46.700, 7.892, 1450) }],
            [13.3, { pos: V3(46.672, 7.832, 2800), look: V3(46.668, 7.868, 700) }],
            [14.8, { pos: V3(46.69, 7.855, 2000), look: V3(46.645, 7.90, 1200) }],
            [17.5, { pos: new THREE.Vector3(LP.x - 95, LY + 55, LP.z + 150), look: new THREE.Vector3(LP.x, LY + 12, LP.z + 40) }],
            [22, { pos: new THREE.Vector3(g.x - 55, g.y + 22, g.z + 30), look: new THREE.Vector3(g.x + 5, g.y + 1, g.z - 10) }],
            [26.5, { pos: new THREE.Vector3(LP.x - 45, LY + 18, LP.z - 50), look: new THREE.Vector3(LP.x + 5, LY + 3, LP.z + 5) }],
            [29.5, { pos: V3(46.675, 7.85, 1000), look: V3(46.655, 7.875, 700) }],
            [36, { pos: V3(46.70, 7.83, 1900), look: V3(46.645, 7.895, 1000) }]
          ];
          let i = 0; while (i < S.length - 2 && t > S[i + 1][0]) i++;
          const [ta, A] = S[i], [tb, B] = S[i + 1], k = s5(ta, tb, t);
          const pos = A.pos.clone().lerp(B.pos, k), look = A.look.clone().lerp(B.look, k);
          return { pos, look, near: pos.distanceTo(g) < 300 ? .5 : 4 };
        }
      };
    }
  }
};
