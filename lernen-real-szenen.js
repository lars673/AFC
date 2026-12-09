/**
 * Szenen für lernen-real.js. Jede Szene: { dur, steps[{t,h,p}], sun, setup(E) -> { wall, labels[], at(t), cam(t, st) } }.
 * at(t) liefert den Zustand (Wolkenwachstum grow, Linsen lens[], Windfäden show[4], local, cloudTime, Schirm),
 * cam(t, st) die Kamera { pos, look, near, fov }. E: Gelände (ll, hAt, gAt, crestAt, windAt), Helfer (ss, s5, V3), flow(), glider().
 */


// ---------- gemeinsame Helfer ----------
// Kamera-Schlüsselbilder [[t, {pos, look}], ...] weich verbinden
function keyCam(S, t, s5) {
  let i = 0; while (i < S.length - 2 && t > S[i + 1][0]) i++;
  const [ta, A] = S[i], [tb, B] = S[i + 1], k = s5(ta, tb, t);
  return { pos: A.pos.clone().lerp(B.pos, k), look: A.look.clone().lerp(B.look, k) };
}
// Schirm entlang einer Bahn P(t) ausrichten: Kurs aus der Bewegung, Schräglage aus der Kurvenrate (Pendel)
function fly(g, P, t, o = {}) {
  const p = P(t), a = P(t - .25), b = P(t + .25), c = P(t + .5);
  const yaw = Math.atan2(b.x - a.x, b.z - a.z), yaw2 = Math.atan2(c.x - p.x, c.z - p.z);
  let dy = yaw2 - yaw; dy = Math.atan2(Math.sin(dy), Math.cos(dy));
  const roll = Math.max(-.6, Math.min(.6, dy * (o.bank ?? 2.2)));
  g.position.copy(p); g.rotation.set(0, yaw, 0, 'YXZ'); g.rotateZ(roll + Math.sin(t * 1.7) * (o.wob ?? .03));
  g.userData.wing.rotation.set(-.04 + Math.sin(t * 2.3) * (o.pitch ?? .02), 0, 0);
  g.userData.update({ brakeL: (o.brake ?? .12) + Math.max(0, roll) * .5, brakeR: (o.brake ?? .12) + Math.max(0, -roll) * .5, flutter: o.flutter ?? .3, time: t });
  return p;
}
const lcg = seed => { let s = seed; return () => (s = (s * 16807) % 2147483647) / 2147483647; };


// Wind über eine Krete (Querschnitte entlang x): Luv folgt dem Hang, hohe Schichten ziehen glatt darüber, die unterste Schicht
// löst sich hinter der Krete ab und dreht im Rotor. dir = +1: Wind nach Osten, -1: nach Westen. Liefert { lines, crest(z) }.
function ridgeFlow(E, o) {
  const { ll, hAt, gAt, W, THREE } = E, rnd = lcg(o.seed || 3), lines = [], dir = o.dir || 1;
  const crestAt = z => { let bx = 0, bh = -1; const c = ll(46.6, o.lon).x; for (let x = c - 900; x <= c + 900; x += 20) { const h = hAt(x, z); if (h > bh) { bh = h; bx = x; } } return [bx, bh]; };
  for (let la = o.lat0; la <= o.lat1; la += o.dLat) for (const agl of o.agls) {
    const z = ll(la + (rnd() - .5) * o.dLat * .6, o.lon).z, [xc, hc] = crestAt(z), up = [], lee = [];
    let y = 0, first = true;
    for (let d = -o.len; d <= o.len; d += 30) {
      const x = xc + d * dir, ht = hAt(x, z), gs = gAt(W.HS1, x, z);
      let yt;
      if (d <= 0) yt = Math.max(ht + agl * (.55 + .45 * Math.min(1, -d / 2500)), gs + agl);
      else if (agl >= o.split) yt = Math.max(ht + 60, hc + agl * .85 - 110 * (1 - Math.exp(-d / 700)) + 70 * Math.sin(d / 2500 * 6.283) * Math.exp(-d / 4000));
      else yt = Math.max(ht + 20, hc + agl - d * .5);
      y = first ? yt : y + (yt - y) * .3; first = false;
      if (d <= 0 || agl >= o.split) up.push(x, y, z); else lee.push(x, y, z);
      if (d > 0 && agl < o.split && y <= ht + 25) break;
    }
    lines.push({ pts: up, kind: 1 });
    if (lee.length > 6) {   // abgelöste Luft: weiter in den Rotor
      const cx = xc + dir * (o.rotX || 380), cy = hc - (o.rotY || 260), r = 120 + agl * .6 + rnd() * 60; let a0 = Math.atan2(lee[lee.length - 2] - cy, (lee[lee.length - 3] - cx) * dir);
      for (let i = 1; i < 90; i++) { const a = a0 - i * .11, x = cx + Math.cos(a) * r * 1.3 * dir, yy = Math.max(hAt(x, z) + 10, cy + Math.sin(a) * r); lee.push(x, yy, z + i * 2); }
      lines.push({ pts: lee, kind: 2 });
    }
  }
  return { lines, crestAt };
}


// wie ridgeFlow, aber für eine beliebige Windrichtung: to = Richtung, in die der Wind weht (Grad, 0 = Nord, 90 = Ost)
function crossFlow(E, o) {
  const { ll, hAt, gAt, W } = E, rnd = lcg(o.seed || 4), lines = [];
  const a = o.to * Math.PI / 180, dx = Math.sin(a), dz = -Math.cos(a), nx = -dz, nz = dx, C = ll(o.lat, o.lon);
  const P = (s, w) => [C.x + dx * s + nx * w, C.z + dz * s + nz * w];
  const crest = w => { let bs = 0, bh = -1; for (let s = -900; s <= 900; s += 20) { const [x, z] = P(s, w), h = hAt(x, z); if (h > bh) { bh = h; bs = s; } } return [bs, bh]; };
  for (let w = -o.span; w <= o.span; w += o.dw) for (const agl of o.agls) {
    const ww = w + (rnd() - .5) * o.dw * .6, [sc, hc] = crest(ww), up = [], lee = []; let y = 0, first = true;
    for (let d = -o.len; d <= o.len; d += 30) {
      const [x, z] = P(sc + d, ww), ht = hAt(x, z), gs = gAt(W.HS1, x, z);
      let yt;
      if (d <= 0) yt = Math.max(ht + agl * (.55 + .45 * Math.min(1, -d / 2500)), gs + agl);
      else if (agl >= o.split) yt = Math.max(ht + 60, hc + agl * .85 - 110 * (1 - Math.exp(-d / 700)));
      else yt = Math.max(ht + 20, hc + agl - d * .5);
      y = first ? yt : y + (yt - y) * .3; first = false;
      (d <= 0 || agl >= o.split ? up : lee).push(x, y, z);
      if (d > 0 && agl < o.split && y <= ht + 25) break;
    }
    lines.push({ pts: up, kind: 1 });
    if (lee.length > 6) {
      const r = 110 + agl * .6 + rnd() * 50, cs = sc + (o.rotX || 360), cy = hc - (o.rotY || 240);
      const lx = lee[lee.length - 3], lz = lee[lee.length - 1], ls = (lx - C.x) * dx + (lz - C.z) * dz; let a0 = Math.atan2(lee[lee.length - 2] - cy, ls - cs);
      for (let i = 1; i < 90; i++) { const aa = a0 - i * .11, [x, z] = P(cs + Math.cos(aa) * r * 1.3, ww + i * 2), yy = Math.max(hAt(x, z) + 10, cy + Math.sin(aa) * r); lee.push(x, yy, z); }
      lines.push({ pts: lee, kind: 2 });
    }
  }
  return { lines, P, crest };
}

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

  // Bise: kalter Nordostwind. Strömung aus dem Geländemodell, Hochnebel im Winter, Startplatz am Südwesthang im Lee
  bise: {
    dur: 24, still: 15, snow: 1100, exposure: .72, sun: { az: 165, el: 22 }, wind: 'nordost', fog: [.6, .7, .86],
    steps: [
      { t: 0, h: 'Was die Bise ist', p: 'Ein kalter Wind aus Nordost. Hoch im Norden, tieferer Druck im Süden. Die Fäden zeigen, wie die Bise hier über das Gelände fliesst.' },
      { t: 5, h: 'Der Trichter', p: 'Zwischen Jura und Alpen wird die Luft eingeengt und schneller, darum bläst sie in der Westschweiz am stärksten. Auch Seen und Täler lenken und beschleunigen sie.' },
      { t: 9.5, h: 'Hochnebel im Winter', p: 'Oft liegt unter der Bise eine kalte, feuchte Schicht mit flacher Obergrenze. An ihrem Rand ist es turbulent.' },
      { t: 13.5, h: 'Startplatz im Lee', p: 'Hier kommt die Bise über den Kamm hinter dem Start. Südwesthänge liegen so im Lee: ruppig, auch wenn es am Startplatz windstill wirkt.' },
      { t: 19, h: 'Wann du nicht fliegst', p: 'Windsack dreht und hängt immer wieder schlaff, oben bläst es kräftig: Lee. Nicht starten, einen Hang im Luv suchen oder warten.' }
    ],
    setup(E) {
      const { THREE, ll, hAt, gAt, W, windAt, V3, ss, s5 } = E;
      const rnd = lcg(23);
      // Geländewind (Anströmung Nordost) in Bodennähe und gleichmässige Strömung darüber
      const low = [], high = [];
      const vLine = (x, z, agl) => { const pts = []; for (let i = 0; i < 500; i++) { const ht = hAt(x, z); pts.push(x, Math.max(ht + agl, gAt(W.HS1, x, z) + agl * .6), z); const [u, v] = windAt(x, z), l = Math.hypot(u, v); if (l < .05) break; x += u / l * 40; z -= v / l * 40; } return pts; };
      for (let k = 0; k < 110; k++) { const p = ll(46.66 + rnd() * .12, 7.74 + rnd() * .3); low.push({ pts: vLine(p.x, p.z, 60 + rnd() * 160), kind: 0 }); }
      for (let k = 0; k < 40; k++) { const p = ll(46.72 + rnd() * .06, 7.80 + rnd() * .3), pts = [], y = 2300 + rnd() * 700; for (let i = 0; i < 260; i++) pts.push(p.x - i * 45 * .707, y, p.z + i * 45 * .707); high.push({ pts, kind: 1 }); }
      E.flow(low); E.flow(high);
      // Lee am Südwesthang unter dem Kamm (Faulhornkette)
      const XF = crossFlow(E, { lat: 46.654, lon: 7.981, to: 225, span: 900, dw: 160, agls: [30, 100, 300, 520], split: 250, len: 2200, seed: 31, rotX: 330, rotY: 220 });
      const leeMesh = E.flow(XF.lines.map(l => ({ ...l, kind: l.kind === 2 ? 2 : 3 })));
      const LS = ll(46.6515, 7.979), LY = hAt(LS.x, LS.z);
      const sock = new THREE.Group(); sock.position.set(LS.x, LY, LS.z);
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(.06, .08, 6, 8), new THREE.MeshStandardMaterial({ color: 0xdddddd, roughness: .5 })); pole.position.y = 3; sock.add(pole);
      const cone = new THREE.Group(); cone.position.y = 5.9; sock.add(cone);
      for (let i = 0; i < 5; i++) { const m = new THREE.Mesh(new THREE.CylinderGeometry(.3 - i * .045, .3 - (i + 1) * .045, .55, 14, 1, true), new THREE.MeshStandardMaterial({ color: i % 2 ? 0xffffff : 0xe8541e, roughness: .7, side: THREE.DoubleSide })); m.rotation.x = Math.PI / 2; m.position.z = .3 + i * .55; cone.add(m); }
      E.scene.add(sock);
      const LUV = ll(46.664, 7.995);
      return {
        labels: [
          { txt: 'Bise aus Nordost: kalt', at: () => V3(46.73, 7.95, 2800), t0: .8, t1: 5, cls: 'info' },
          { txt: 'Über dem See schneller', at: () => V3(46.71, 7.77, 900), t0: 5.5, t1: 9.4, cls: 'info' },
          { txt: 'Hochnebel mit flacher Obergrenze', at: () => V3(46.72, 7.78, 1350), t0: 10, t1: 13.4 },
          { txt: 'Am Rand turbulent', at: () => V3(46.705, 7.86, 1350), t0: 11, t1: 13.4, cls: 'warn' },
          { txt: 'Bise über dem Kamm', at: () => { const [x, z] = XF.P(-400, 0); return new THREE.Vector3(x, hAt(x, z) + 450, z); }, t0: 14, t1: 18.8, cls: 'info' },
          { txt: 'Lee am Startplatz: Rotor', at: () => new THREE.Vector3(LS.x, LY + 160, LS.z), t0: 14.6, t1: 18.8, cls: 'warn' },
          { txt: 'Windsack dreht und hängt schlaff', at: () => new THREE.Vector3(LS.x, LY + 8, LS.z), t0: 19.3, t1: 22, cls: 'warn' },
          { txt: 'Besser: Hang im Luv suchen oder warten', at: () => new THREE.Vector3(LUV.x, hAt(LUV.x, LUV.z) + 150, LUV.z), t0: 21.5, t1: 24 }
        ],
        at(t) {
          const base = ss(9.5, 11.5, t) * (1 - ss(13.5, 15, t));
          const gusty = Math.max(0, Math.sin(t * 1.3) * Math.sin(t * .47 + 1));
          sock.rotation.y = Math.sin(t * .9) * 1.6 + Math.sin(t * 2.1) * .5; cone.rotation.x = 1.1 - gusty * .9 + Math.sin(t * 7) * .05 * gusty;
          return { layers: base > .01 ? [{ base: 750, top: 1250 + 15 * Math.sin(t * .5), cover: base, kind: 0 }] : [], dim: { top: 750, k: .5 * base }, cloudTime: t * 6,
            show: [(1 - ss(13, 14, t)) * .9, (1 - ss(13, 14, t)) * .8 * ss(.5, 2, t), ss(13.5, 15, t) * .95, ss(13.5, 15, t) * .8], local: 0 };
        },
        cam(t) {
          const S = [
            [0, { pos: V3(46.80, 7.93, 6200), look: V3(46.70, 7.86, 900) }],
            [5, { pos: V3(46.79, 7.88, 5200), look: V3(46.70, 7.80, 800) }],
            [9.5, { pos: V3(46.745, 7.82, 2300), look: V3(46.705, 7.83, 1100) }],
            [13.5, { pos: V3(46.74, 7.88, 2600), look: V3(46.705, 7.86, 1100) }],
            [15.5, { pos: new THREE.Vector3(LS.x - 1700, LY + 450, LS.z + 700), look: new THREE.Vector3(LS.x + 200, LY + 150, LS.z - 200) }],
            [19, { pos: new THREE.Vector3(LS.x - 1500, LY + 380, LS.z + 600), look: new THREE.Vector3(LS.x + 200, LY + 120, LS.z - 200) }],
            [20.5, { pos: new THREE.Vector3(LS.x + 11, LY + 13, LS.z - 9), look: new THREE.Vector3(LS.x - 4, LY + 3, LS.z + 3) }],
            [22, { pos: new THREE.Vector3(LS.x + 16, LY + 16, LS.z - 13), look: new THREE.Vector3(LS.x - 5, LY + 2, LS.z + 4) }],
            [24, { pos: new THREE.Vector3(LS.x - 900, LY + 500, LS.z + 1300), look: new THREE.Vector3(LUV.x, hAt(LUV.x, LUV.z), LUV.z) }]
          ];
          const c = keyCam(S, t, s5);
          return { ...c, near: c.pos.distanceTo(new THREE.Vector3(LS.x, LY, LS.z)) < 200 ? .5 : 4 };
        }
      };
    }
  },

  // Luv und Lee: Westwind über die Krete Männlichen–Lauberhorn. Luv über Wengen, Lee über Grindelwald
  lee: {
    dur: 25, still: 11, summer: true, snow: 2900, exposure: .68, sun: { az: 200, el: 50 },
    steps: [
      { t: 0, h: 'Luv und Lee', p: 'Der Wind kommt von rechts über die Krete. Die Seite gegen den Wind heisst Luv, die abgewandte Seite Lee.' },
      { t: 3, h: 'Luv: ruhiger Aufwind', p: 'Im Luv steigt die Luft gleichmässig am Hang auf. Hier soart der grüne Schirm ruhig.' },
      { t: 7, h: 'Über die Krete', p: 'Der andere Pilot fliegt zu tief und mit dem Wind über die Krete.' },
      { t: 10, h: 'Lee: Sinken und Rotor', p: 'Hinter der Krete fällt die Luft ab und dreht sich in Walzen. Starkes Sinken und Steigen wechseln, der Schirm klappt.' },
      { t: 15.5, h: 'Raus aus dem Lee', p: 'Aktiv fliegen, Richtung halten, weg von der Krete ins Freie. Besser: gar nie tief ins Lee.' },
      { t: 20, h: 'Faustregel', p: 'Um über der Turbulenz zu sein: Wind in km/h mal 10 ergibt die Höhe in Metern über der Krete. Bei 40 km/h etwa 400 m.' }
    ],
    setup(E) {
      const { THREE, ll, hAt, V3, ss, s5 } = E;
      const RF = ridgeFlow(E, { lat0: 46.594, lat1: 46.621, dLat: .0022, lon: 7.945, agls: [35, 110, 320, 560], split: 250, len: 3200, dir: 1, seed: 8 });
      E.flow(RF.lines);
      const Z0 = ll(46.606, 7.945).z, [XC, HC] = RF.crestAt(Z0);
      // grüner Schirm: Achten im Luv vor dem Hang
      const g1 = E.glider({ top: '#2f9e57', accent: '#f2f2f2' });
      const P1 = t => { const a = t * .32, z = Z0 + Math.sin(a) * 420, [xc, hc] = RF.crestAt(z), x = xc - 230 - 60 * Math.cos(a * 2); return new THREE.Vector3(x, Math.max(hc + 40, hAt(x, z) + 70) + Math.sin(t * .4) * 8, z); };
      // roter Schirm: zu tief mit dem Wind über die Krete, Klapper im Lee, dann weg ins Freie (nach Nordosten)
      const g2 = E.glider({ top: '#d03a2c', accent: '#1d1d1d' });
      const Z2 = Z0 + 150, [X2, H2] = RF.crestAt(Z2);
      const P2r = t => {
        const u = t - 6.5, XC = X2, HC = H2, Z0 = Z2 - 150;
        if (u < 3) return new THREE.Vector3(XC - 700 + u * 230, HC - 40 + u * 20, Z0 + 150);
        if (u < 9) { const k = u - 3, shake = Math.sin(k * 4.1) * 8 + Math.sin(k * 6.7) * 5; return new THREE.Vector3(XC - 10 + k * 120, HC + 20 - k * 55 + shake, Z0 + 150 - k * 25 + Math.sin(k * 3) * 10); }
        const k = u - 9; return new THREE.Vector3(XC + 710 + k * 130, HC - 310 - k * 12, Z0 - 75 - k * 70);
      };
      const P2 = t => { const p = P2r(t); p.y = Math.max(p.y, hAt(p.x, p.z) + 45); return p; };
      { // Turbulenz um den Weg des roten Schirms im Lee: kleine, wirre Walzen
        const r2 = lcg(51), loc = [];
        for (let k = 0; k < 70; k++) { const c = P2(9.6 + r2() * 6.5), cx = c.x + (r2() - .5) * 120, cy = c.y + (r2() - .5) * 50, cz = c.z + (r2() - .5) * 120, R = 8 + r2() * 22, pts = [];
          for (let i = 0; i < 60; i++) { const a = i * .17 + k; pts.push(cx + i * 1.6, cy + Math.sin(a) * R, cz + Math.cos(a) * R * .7 + Math.sin(i * .3) * 3); }
          loc.push({ pts, kind: 5 }); }
        E.flow(loc);
      }
      const rule = new THREE.Mesh(new THREE.CylinderGeometry(4, 4, 400, 6), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0, depthWrite: false }));
      rule.position.set(XC, HC + 200, Z0); E.scene.add(rule);
      const band = new THREE.Mesh(new THREE.PlaneGeometry(3600, 400), new THREE.MeshBasicMaterial({ color: 0xff5a6a, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide }));
      band.position.set(XC + 1200, HC + 200, Z0); band.renderOrder = 4; E.scene.add(band);
      return {
        labels: [
          { txt: 'Wind', at: () => new THREE.Vector3(XC - 2400, HC + 600, Z0), t0: .5, t1: 3, cls: 'info' },
          { txt: 'Luv', at: () => new THREE.Vector3(XC - 1100, HC - 250, Z0), t0: .8, t1: 7 },
          { txt: 'Lee', at: () => new THREE.Vector3(XC + 1000, HC - 350, Z0), t0: 1.2, t1: 7, cls: 'warn' },
          { txt: 'Ruhiger Aufwind im Luv', at: st => st.p1.clone().add(new THREE.Vector3(0, 14, 0)), t0: 3.5, t1: 7 },
          { txt: 'Zu tief über die Krete', at: st => st.p2.clone().add(new THREE.Vector3(0, 14, 0)), t0: 7.5, t1: 10 },
          { txt: 'Sinken, Rotor, Klapper', at: st => st.p2.clone().add(new THREE.Vector3(0, 14, 0)), t0: 10.5, t1: 15, cls: 'warn' },
          { txt: 'Weg von der Krete ins Freie', at: st => st.p2.clone().add(new THREE.Vector3(0, 14, 0)), t0: 16, t1: 19.5 },
          { txt: '40 km/h: etwa 400 m über der Krete', at: () => new THREE.Vector3(XC, HC + 430, Z0), t0: 20.5, t1: 25 },
          { txt: 'Darunter: Turbulenz im Lee', at: () => new THREE.Vector3(XC + 1300, HC + 120, Z0), t0: 21.3, t1: 25, cls: 'warn' }
        ],
        at(t) {
          const p1 = fly(g1, P1, t, { bank: 2 });
          const v2 = t > 6.2 && t < 21; g2.visible = v2;
          let p2 = P2(6.5);
          if (v2) {
            p2 = fly(g2, P2, t, { bank: 1, wob: .1 * ss(9, 10, t) * (1 - ss(15, 17, t)), pitch: .09 * ss(9, 10, t) * (1 - ss(15, 17, t)) });
            const fold = ss(11.2, 11.6, t) * (1 - ss(12.8, 14, t)) * .75;
            if (fold > .01) { g2.rotateZ(fold * .35); g2.userData.update({ fold, foldSide: 1, brakeL: .5, brakeR: .2, flutter: 1.4, time: t }); }
          }
          const r = ss(20, 21, t); rule.material.opacity = r * .9; band.material.opacity = r * .16;
          return { p1, p2, cu: [], cloudTime: t * 4, local: .9 * ss(9.8, 10.8, t) * (1 - ss(15.5, 16.5, t)), show: [0, .85, ss(9.5, 11, t) * .95 + (1 - ss(2, 3, t)) * .0 + ss(.5, 1.5, t) * (1 - ss(9, 9.5, t)) * .6, 0] };
        },
        cam(t, st) {
          const g = st.p2, h = st.p1;
          const S = [
            [0, { pos: new THREE.Vector3(XC + 150, HC + 380, Z0 - 5200), look: new THREE.Vector3(XC, HC - 100, Z0) }],
            [3, { pos: new THREE.Vector3(XC - 300, HC + 300, Z0 - 4200), look: new THREE.Vector3(XC - 300, HC, Z0) }],
            [5.5, { pos: new THREE.Vector3(h.x - 110, h.y + 30, h.z - 60), look: h.clone() }],
            [7.5, { pos: new THREE.Vector3(X2 + 260, H2 + 120, Z2 - 260), look: new THREE.Vector3(X2 - 250, H2, Z2) }],
            [10.5, { pos: new THREE.Vector3(g.x + 90, g.y + 25, g.z - 45), look: g.clone() }],
            [14.5, { pos: new THREE.Vector3(g.x + 100, g.y + 30, g.z - 55), look: g.clone() }],
            [17.5, { pos: new THREE.Vector3(g.x + 140, g.y + 60, g.z - 150), look: g.clone() }],
            [20.5, { pos: new THREE.Vector3(XC + 300, HC + 450, Z0 - 5000), look: new THREE.Vector3(XC + 300, HC + 100, Z0) }],
            [25, { pos: new THREE.Vector3(XC + 300, HC + 500, Z0 - 5300), look: new THREE.Vector3(XC + 300, HC + 120, Z0) }]
          ];
          const c = keyCam(S, t, s5);
          return { ...c, near: Math.min(c.pos.distanceTo(g), c.pos.distanceTo(h)) < 500 ? .5 : 4 };
        }
      };
    }
  },

  // Wolken lesen: Berner Oberland von Interlaken aus. Gute Cumulus, Wolkenstrassen, Warnwolken, Linsen und Kappe, Schleier, Abstand
  wolken: {
    dur: 25, still: 10, summer: true, snow: 2900, exposure: .68, sun: { az: 150, el: 55 },
    steps: [
      { t: 0, h: 'Gute Zeichen', p: 'Flache Cumulus mit klarer, flacher Basis über Kreten und sonnigen Hängen: Dort lösen die Bärte aus.' },
      { t: 4.5, h: 'Wolkenstrassen', p: 'Cumulus in Reihen, in Windrichtung: gute Linien für Strecken, aber auch ein Zeichen für Wind.' },
      { t: 8.5, h: 'Warnwolken', p: 'Hohe Türme mit harten Rändern: Gewitter möglich. Kleine Türmchen am Morgen in mittlerer Höhe: Gewitter am Nachmittag wahrscheinlich.' },
      { t: 12.5, h: 'Linsen und Wolke am Start', p: 'Glatte Linsen über den Bergen zeigen starken Höhenwind, oft Föhn. Hängt eine Wolke am Startplatz: keine Sicht, nicht starten.' },
      { t: 16.5, h: 'Wenn die Sonne fehlt', p: 'Hohe Schleier schirmen die Sonne ab. Die Thermik wird schwächer, oft kommt eine Warmfront.' },
      { t: 20.5, h: 'Abstand halten', p: 'In Wolken fliegen ist verboten. Nahe der Basis kann es dich hineinsaugen: rechtzeitig wegfliegen oder abbauen.' }
    ],
    setup(E) {
      const { THREE, ll, hAt, V3, ss, s5 } = E;
      const P = (la, lo) => ll(la, lo);
      const GOOD = [[46.675, 7.97, 700], [46.652, 7.912, 600], [46.613, 7.945, 750], [46.705, 7.862, 550], [46.66, 8.05, 800], [46.63, 7.88, 600]].map(([a, b, r]) => ({ ...P(a, b), r }));
      const ROWS = []; for (const la of [46.752, 46.722]) for (let k = 0; k < 8; k++) ROWS.push({ ...P(la + Math.sin(k * 1.7) * .003, 7.84 + k * .048 + (la > 46.74 ? .02 : 0)), r: 520 + (k * 37 % 5) * 50 });
      const TOW = [[46.676, 7.985, 1600, 7000], [46.66, 8.06, 1300, 6200]].map(([a, b, r, top]) => ({ ...P(a, b), r, top }));
      const CAS = [[46.64, 7.90], [46.645, 7.93], [46.637, 7.96], [46.65, 7.99]].map(([a, b]) => P(a, b));
      const CAP = P(46.612, 7.942), JF = P(46.548, 7.965), EI = P(46.575, 8.01);
      const glider = E.glider({ top: '#3a8f6a', accent: '#f4d03f' });
      const SP = P(46.652, 7.912), GY = 2450;
      const GP = t => { const u = Math.max(0, t - 20.5), ex = ss(1.5, 4.5, u); return new THREE.Vector3(SP.x + 40 - u * 14 * ex - 30 * (1 - ex) * Math.sin(u), GY + 40 * (1 - ex) * u * .5 - u * 6 * ex, SP.z + Math.cos(u * .8) * 50 * (1 - ex) + u * 18 * ex); };
      return {
        labels: [
          { txt: 'Flache Basis über den Kreten', at: () => new THREE.Vector3(GOOD[0].x, 2650, GOOD[0].z), t0: .8, t1: 4.4 },
          { txt: 'Wolkenstrasse in Windrichtung', at: () => new THREE.Vector3(ROWS[3].x, 3500, ROWS[3].z), t0: 5.2, t1: 8.4 },
          { txt: 'Hoher Turm, harte Ränder', at: () => new THREE.Vector3(TOW[0].x, 7100, TOW[0].z), t0: 9.2, t1: 12.4, cls: 'warn' },
          { txt: 'Türmchen in mittlerer Höhe', at: () => new THREE.Vector3(CAS[1].x, 5200, CAS[1].z), t0: 10, t1: 12.4, cls: 'warn' },
          { txt: 'Linsen: starker Höhenwind', at: () => new THREE.Vector3(JF.x, 6100, JF.z), t0: 13, t1: 16.4, cls: 'warn' },
          { txt: 'Wolke am Startplatz: keine Sicht', at: () => new THREE.Vector3(CAP.x, 2650, CAP.z), t0: 13.6, t1: 16.4, cls: 'warn' },
          { txt: 'Hohe Schleier: Sonne abgeschirmt', at: () => V3(46.62, 7.97, 5200), t0: 17.2, t1: 20.4 },
          { txt: 'Zu nah an der Basis: wegfliegen', at: st => st.gp.clone().add(new THREE.Vector3(0, 14, 0)), t0: 21, t1: 25, cls: 'warn' }
        ],
        at(t) {
          const good = (1 - ss(4.2, 5.2, t)) + ss(20, 21, t), rows = ss(4.5, 5.6, t) * (1 - ss(8.2, 9, t)), warn = ss(8.5, 10, t) * (1 - ss(12.2, 13, t)), cap = ss(12.6, 13.6, t) * (1 - ss(16.2, 17, t)), veil = ss(16.5, 18, t) * (1 - ss(20.2, 21, t));
          const cu = [];
          if (good > .01) GOOD.forEach((c, i) => cu.push({ x: c.x, z: c.z, base: 2700, r: c.r, top: 3250 + (i % 3) * 120, a: good * .95 }));
          if (rows > .01) ROWS.forEach(c => cu.push({ x: c.x, z: c.z, base: 2600, r: c.r, top: 3150, a: rows }));
          if (warn > .01) { TOW.forEach(c => cu.push({ x: c.x, z: c.z, base: 2700, r: c.r, top: c.top, a: warn })); CAS.forEach(c => cu.push({ x: c.x, z: c.z, base: 4300, r: 280, top: 5100, a: warn * .9 })); }
          if (cap > .01) { cu.push({ x: CAP.x, z: CAP.z, base: 1980, r: 1000, top: 2750, a: cap }); }
          if (veil > .01) GOOD.slice(0, 3).forEach(c => cu.push({ x: c.x, z: c.z, base: 2750, r: c.r * .7, top: 3000, a: .45 * veil }));
          const gv = t > 20.3; glider.visible = gv;
          const gp = gv ? fly(glider, GP, t, { bank: 1.5 }) : GP(20.5);
          return {
            gp, cu, cloudTime: t * 6, sunK: 1 - .55 * veil,
            lens: cap > .01 ? [{ x: JF.x, y: 5600, z: JF.z, rx: 5000, ry: 70, rz: 1300, a: cap }, { x: EI.x + 4000, y: 6100, z: EI.z, rx: 4200, ry: 60, rz: 1100, a: cap * .85 }] : [],
            layers: veil > .01 ? [{ base: 8200, top: 9400, cover: veil, kind: 1 }] : [],
            show: [0, 0, 0, 0], local: 0
          };
        },
        cam(t, st) {
          const g = st.gp;
          const S = [
            [0, { pos: V3(46.735, 7.79, 3600), look: V3(46.652, 7.955, 2500) }],
            [4.5, { pos: V3(46.733, 7.785, 3750), look: V3(46.652, 7.955, 2600) }],
            [6.5, { pos: V3(46.69, 7.835, 3500), look: V3(46.74, 8.0, 2900) }],
            [8.5, { pos: V3(46.688, 7.84, 3500), look: V3(46.742, 8.02, 2900) }],
            [10.5, { pos: V3(46.712, 7.82, 2600), look: V3(46.66, 7.97, 4200) }],
            [13.5, { pos: V3(46.68, 7.86, 2700), look: V3(46.585, 7.95, 3300) }],
            [16.5, { pos: V3(46.678, 7.865, 2800), look: V3(46.585, 7.95, 3400) }],
            [18.5, { pos: V3(46.712, 7.81, 2600), look: V3(46.62, 7.96, 3600) }],
            [21, { pos: new THREE.Vector3(g.x - 160, g.y - 30, g.z + 150), look: new THREE.Vector3(g.x, g.y + 75, g.z) }],
            [25, { pos: new THREE.Vector3(g.x - 140, g.y - 10, g.z + 190), look: new THREE.Vector3(g.x, g.y + 60, g.z) }]
          ];
          const c = keyCam(S, t, s5);
          return { ...c, near: c.pos.distanceTo(g) < 500 ? .5 : 4, fov: 50 + 12 * E.win(t, 20.6, 25.5, 1) };
        }
      };
    }
  },

  // Gewitter: Quellwolke über dem Brienzersee wächst zum Cumulonimbus, Landung auf der Höhematte, Böenfront
  gewitter: {
    dur: 27, still: 13, summer: true, snow: 2950, exposure: .7, sun: { az: 212, el: 44 }, turbidity: 2.2,
    steps: [
      { t: 0, h: 'Flacher Cumulus', p: 'Kleine, flache Wolken über den Hängen: gutes Thermikwetter.' },
      { t: 4, h: 'Cumulus congestus', p: 'Die Wolke wird höher als breit, mit harten, blumenkohlartigen Rändern. Jetzt wird es kritisch.' },
      { t: 7, h: 'Früh landen', p: 'Beim ersten Warnzeichen landen: seitlich weg von der Wolke, Ohren anlegen, ein grosses Feld wählen.' },
      { t: 12, h: 'Cumulonimbus', p: 'Oben vereist der Turm und bildet einen Amboss. Es blitzt, regnet und hagelt. Unter der Wolke saugt es dich hinein.' },
      { t: 17, h: 'Böenfront', p: 'Kalte Luft fällt aus der Wolke und breitet sich am Boden aus, viele Kilometer weit. Auch dort, wo der Himmel noch blau ist.' },
      { t: 22, h: 'Nach der Landung', p: 'Schirm sofort sichern und zusammenpacken. Die Böen können ihn wegreissen.' }
    ],
    setup(E) {
      const { THREE, ll, hAt, V3, ss, s5 } = E;
      const CB = ll(46.728, 7.985), LP = ll(46.6866, 7.8606), LY = hAt(LP.x, LP.z);
      const rnd = lcg(19);
      // Böenfront: Kaltluft fliesst unter der Wolke strahlenförmig über den See und das Bödeli
      const gust = [];
      for (let k = 0; k < 90; k++) {
        const a = Math.PI * (.62 + rnd() * .9), agl = 15 + rnd() * 70, pts = []; let r = 900 + rnd() * 600;
        for (let i = 0; i < 400; i++) { const x = CB.x + Math.cos(a) * r, z = CB.z - Math.sin(a) * r, h = hAt(x, z); if (h > 760) break; pts.push(x, Math.max(h, 558) + agl, z); r += 40; }
        if (pts.length > 30) gust.push({ pts, kind: 0 });
      }
      E.flow(gust);
      // Einsaugen unter der Basis
      const suck = [];
      for (let k = 0; k < 26; k++) { const a = rnd() * 6.28, r0 = 1800 + rnd() * 1500, pts = []; for (let i = 0; i < 120; i++) { const f = i / 119, r = r0 * (1 - .75 * f), y = 1500 + f * f * 1500; pts.push(CB.x - 1800 + Math.cos(a + f * 1.2) * r, y, CB.z + 900 + Math.sin(a + f * 1.2) * r); } suck.push({ pts, kind: 2 }); }
      E.flow(suck);
      // Blitz: gezackte Röhre von der Basis zum Boden
      const bolts = [[46.722, 7.968], [46.733, 7.99], [46.716, 7.995]].map(([la, lo], j) => {
        const g = ll(la, lo), pts = []; let x = g.x, z = g.z; const r2 = lcg(5 + j);
        for (let y = 3050; y > Math.max(558, hAt(g.x, g.z)); y -= 110) { pts.push(new THREE.Vector3(x, y, z)); x += (r2() - .5) * 160; z += (r2() - .5) * 160; }
        const m = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 64, 9, 5), new THREE.MeshBasicMaterial({ color: 0xf2f4ff, transparent: true, opacity: 0, toneMapped: false, depthWrite: false, fog: false }));
        m.renderOrder = 7; E.scene.add(m); return m;
      });
      const FL = [[12.6, 0], [13.9, 1], [14.25, 1], [15.9, 2], [17.5, 0], [18.9, 1], [20.4, 2], [21.1, 0], [23.5, 1], [25.6, 2]];
      // Windsack auf der Höhematte
      const sock = new THREE.Group(); sock.position.set(LP.x + 18, LY, LP.z - 25);
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(.06, .08, 6, 8), new THREE.MeshStandardMaterial({ color: 0xdddddd, roughness: .5 })); pole.position.y = 3; sock.add(pole);
      const cone = new THREE.Group(); cone.position.y = 5.9; sock.add(cone);
      for (let i = 0; i < 5; i++) { const m = new THREE.Mesh(new THREE.CylinderGeometry(.3 - i * .045, .3 - (i + 1) * .045, .55, 14, 1, true), new THREE.MeshStandardMaterial({ color: i % 2 ? 0xffffff : 0xe8541e, roughness: .7, side: THREE.DoubleSide })); m.rotation.x = Math.PI / 2; m.position.z = .3 + i * .55; cone.add(m); }
      E.scene.add(sock);
      E.trees(46.686, 7.86, 1400, 1500, [[LP.x, LP.z, 160]]);
      const glider = E.glider({ top: '#e0a020', accent: '#2a2a2a' });
      // Abstieg vom Harder Richtung Höhematte, seitlich weg von der Wolke
      const A = ll(46.700, 7.875), B = ll(46.692, 7.866);
      const GP = t => {
        const u = Math.max(0, t - 6.5);
        if (u < 3.5) { const k = u / 3.5; return new THREE.Vector3(A.x + (B.x - A.x) * k + Math.sin(k * 3) * 60, 1450 - 520 * k, A.z + (B.z - A.z) * k); }
        const k = Math.min(1, (u - 3.5) / 5), e = 1 - Math.pow(1 - k, 1.4);
        return new THREE.Vector3(B.x + (LP.x - B.x) * e, 930 + (LY + 1.2 - 930) * Math.pow(k, 1.2), B.z + (LP.z - B.z) * e);
      };
      const FLAT = [[46.70, 7.93, 700], [46.69, 7.80, 650], [46.66, 7.92, 750], [46.745, 8.04, 700], [46.71, 7.86, 550], [46.675, 7.99, 700]].map(([a, b, r]) => ({ ...ll(a, b), r }));
      return {
        labels: [
          { txt: 'Flache Quellwolken: gutes Thermikwetter', at: () => V3(46.70, 7.93, 3500), t0: .8, t1: 4 },
          { txt: 'Höher als breit, harte Ränder', at: st => new THREE.Vector3(CB.x, st.cbTop + 200, CB.z), t0: 4.6, t1: 7.6, cls: 'warn' },
          { txt: 'Ohren anlegen, früh landen', at: st => st.gp.clone().add(new THREE.Vector3(0, 14, 0)), t0: 7.6, t1: 11.5 },
          { txt: 'Amboss', at: st => new THREE.Vector3(CB.x + 5000, st.cbTop, CB.z), t0: 12.8, t1: 17 },
          { txt: 'Regen, Hagel, Blitz', at: () => V3(46.722, 7.975, 1400), t0: 13.3, t1: 17, cls: 'warn' },
          { txt: 'Unter der Basis saugt es', at: () => V3(46.735, 7.965, 2500), t0: 14, t1: 17, cls: 'warn' },
          { txt: 'Böenfront: kilometerweit', at: () => V3(46.705, 7.905, 700), t0: 17.4, t1: 21.8, cls: 'warn' },
          { txt: 'Auch unter blauem Himmel', at: () => V3(46.692, 7.835, 900), t0: 18.6, t1: 21.8, cls: 'warn' },
          { txt: 'Schirm sofort sichern und einpacken', at: () => new THREE.Vector3(LP.x, LY + 9, LP.z), t0: 22.4, t1: 27 }
        ],
        at(t) {
          const grow = ss(3.5, 7, t), cb = ss(9, 15, t);
          const cbTop = 3700 + grow * 2600 + cb * 4800;
          const cu = [{ ...CB, base: 2850, r: 1300 + grow * 600 + cb * 2100, top: cbTop, a: Math.min(1, .55 + grow * .6), anvil: ss(11, 16, t), rain: ss(12, 14, t), shade: 1 }];
          FLAT.forEach((c, i) => cu.push({ x: c.x, z: c.z, base: 2900, r: c.r, top: 3500 + (i % 2) * 200, a: (1 - .7 * cb) * .9 }));
          let fl = 0, fj = 0; for (const [ft, j] of FL) { const d = t - ft; if (d >= 0 && d < .45) { const v = Math.exp(-d * 14) + (d > .12 ? .6 * Math.exp(-(d - .12) * 18) : 0); if (v > fl) { fl = v; fj = j; } } }
          bolts.forEach((b, j) => { b.material.opacity = j === fj ? Math.min(1, fl * 1.6) : 0; });
          const flash = fl > .01 ? { x: bolts[fj].geometry.parameters.path.points[2].x, y: 4200, z: bolts[fj].geometry.parameters.path.points[2].z, a: fl } : null;
          const gustA = ss(16.5, 19.5, t);
          sock.rotation.y = Math.PI * .75 + Math.sin(t * 2.3) * .15 * gustA + (1 - gustA) * Math.sin(t * .4) * .6;
          cone.rotation.x = (1 - Math.max(.25, gustA)) * 1.25 + Math.sin(t * 9.1) * .07 * gustA;
          const gv = t > 6.3 && t < 25.5; glider.visible = gv;
          const k = Math.min(1, Math.max(0, (t - 10) / 5));
          const gp = gv ? fly(glider, GP, t, { bank: 1.6, brake: .15 + ss(.8, .97, k) * .7 }) : GP(6.5);
          if (gv && t > 14.6) { glider.rotation.set(0, glider.rotation.y, 0, 'YXZ'); glider.userData.update({ fold: ss(22.6, 24.5, t) * .95, foldSide: 1, brakeL: .9, brakeR: .9, flutter: 1.2 * gustA, time: t }); }
          return { gp, cbTop, cu, flash, cloudTime: t * 7, show: [gustA * (1 - ss(25, 27, t)) * .9, 0, ss(13.5, 14.5, t) * (1 - ss(16.5, 17.5, t)), 0], local: 0 };
        },
        cam(t, st) {
          const g = st.gp;
          const S = [
            [0, { pos: V3(46.672, 7.735, 1900), look: V3(46.715, 7.95, 2700) }],
            [4, { pos: V3(46.668, 7.745, 1800), look: V3(46.725, 7.975, 3600) }],
            [7.5, { pos: new THREE.Vector3(g.x - 80, g.y + 18, g.z + 110), look: g.clone() }],
            [10.5, { pos: new THREE.Vector3(g.x - 100, g.y + 30, g.z + 80), look: g.clone() }],
            [12.5, { pos: V3(46.655, 7.70, 1500), look: V3(46.725, 7.98, 4800) }],
            [16.5, { pos: V3(46.652, 7.69, 1600), look: V3(46.725, 7.98, 5500) }],
            [18.5, { pos: V3(46.672, 7.825, 1250), look: V3(46.705, 7.90, 700) }],
            [21.5, { pos: V3(46.675, 7.84, 1000), look: V3(46.692, 7.88, 650) }],
            [23.5, { pos: new THREE.Vector3(LP.x - 30, LY + 9, LP.z + 30), look: new THREE.Vector3(LP.x + 6, LY + 3, LP.z - 8) }],
            [27, { pos: new THREE.Vector3(LP.x - 25, LY + 6, LP.z + 25), look: new THREE.Vector3(LP.x + 1530, LY + 420, LP.z - 740) }]
          ];
          const c = keyCam(S, t, s5);
          return { ...c, near: c.pos.distanceTo(g) < 500 ? .5 : 4, fov: 50 + 10 * E.win(t, 11.5, 18, 1.5) };
        }
      };
    }
  },

  // Thermik entsteht: Grindelwald, Sonnenhang unter First. Wärmebild, Blase löst sich an der Felskante, Basis, Tageszeit
  'thermik-entsteht': {
    dur: 28, still: 12, summer: true, snow: 2900, exposure: .68, sun: { az: 135, el: 50 },
    steps: [
      { t: 0, h: 'Die Sonne wärmt den Boden', p: 'Nicht die Luft. Fels, Geröll und Äcker werden schnell warm, Wald, Wiese und See bleiben kühler. Hier als Wärmebild.' },
      { t: 5, h: 'Ablösung an der Kante', p: 'Die warme Luft am Boden ist leichter. Sie sammelt sich, fliesst den Hang hinauf und löst sich an einer Kante, hier am Felsband.' },
      { t: 9.5, h: 'Steigen und abkühlen', p: 'Die Blase kühlt beim Steigen um etwa 1 °C pro 100 m ab. Solange sie wärmer bleibt als die Luft rundherum, steigt sie weiter.' },
      { t: 14.5, h: 'Die Basis', p: 'Beim Taupunkt wird der Wasserdampf sichtbar: ein Cumulus. Basis ungefähr 125 m mal Abstand von Temperatur und Taupunkt am Boden.' },
      { t: 20.5, h: 'Die Tageszeit', p: 'Morgens wärmt die Sonne zuerst die Osthänge, mittags die Südhänge, am Nachmittag die Westhänge. Im Zeitraffer.' }
    ],
    setup(E) {
      const { THREE, ll, hAt, V3, ss, s5 } = E;
      const P0 = ll(46.6505, 8.0315), K = ll(46.6565, 8.0295), BASE = 2980;
      const y0 = hAt(P0.x, P0.z), yK = hAt(K.x, K.z);
      // Warmluftblase: weiche, leuchtende Kugel mit wabernder Form
      const bMat = new THREE.ShaderMaterial({ uniforms: { uA: { value: 0 }, uT: { value: 0 } }, transparent: true, depthWrite: false,
        vertexShader: `uniform float uT; varying vec3 vN, vV; void main(){ vec3 p = position; float w = sin(p.x*3.1+uT*1.3)*sin(p.y*2.7+uT*1.1)*sin(p.z*2.9+uT*.9); p *= 1. + .12*w; p.y *= .78; vec4 mv = modelViewMatrix*vec4(p,1.); vN = normalize(normalMatrix*normal); vV = normalize(-mv.xyz); gl_Position = projectionMatrix*mv; }`,
        fragmentShader: `uniform float uA; varying vec3 vN, vV; void main(){ float f = abs(dot(normalize(vN), normalize(vV))); float a = (pow(1.-f, 1.6)*.75 + .18) * uA; gl_FragColor = vec4(mix(vec3(1.,.45,.12), vec3(1.,.8,.4), f), a); }` });
      const bubbles = [0, 1].map(() => { const m = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 32), bMat.clone()); m.renderOrder = 6; E.scene.add(m); return m; });
      // Blasenweg: sammelt sich im Hang, fliesst zur Kante, löst sich und steigt (Zeitraffer)
      const bub = (u) => {
        if (u < 0) return null;
        const a = ss(0, 1.2, u);
        if (u < 3) { const k = ss(0, 3, u); const x = P0.x + (K.x - P0.x) * k, z = P0.z + (K.z - P0.z) * k; const r = 40 + 50 * ss(0, 2, u); return { p: new THREE.Vector3(x, hAt(x, z) + r * .55, z), r, a }; }
        const k = u - 3, y = yK + 60 + k * 95 + k * k * 6, r = 90 + k * 14;
        return { p: new THREE.Vector3(K.x + Math.sin(k * .5) * 15 + k * 8, Math.min(y, BASE + 60), K.z - k * 6), r, a: a * (1 - ss(BASE - 250, BASE + 50, y)) };
      };
      // Aufwindfäden in der Säule über der Kante
      const rnd = lcg(77), col = [];
      for (let k = 0; k < 22; k++) { const pts = [], r0 = 30 + rnd() * 70, ph = rnd() * 6.28; for (let i = 0; i < 260; i++) { const y = yK + 30 + i * 3.4, a = ph + i * .09; pts.push(K.x + 20 + Math.cos(a) * r0 * (1 + i / 400) + i * .5, y, K.z - 10 + Math.sin(a) * r0 * (1 + i / 400)); if (y > BASE - 20) break; } col.push({ pts, kind: 3 }); }
      E.flow(col);
      const glider = E.glider({ top: '#1f5fbf', accent: '#f2f2f2' });
      const GP = t => { const u = t - 15.5, a = u * .55; return new THREE.Vector3(K.x + 30 + Math.cos(a) * 70, Math.min(BASE - 110, 2690 + u * 30), K.z - 20 + Math.sin(a) * 70); };
      const SUN = [[0, 135, 50], [20.5, 135, 50], [22, 95, 28], [24.5, 175, 62], [27, 255, 34], [28, 262, 30]];
      const sunAt = t => { let i = 0; while (i < SUN.length - 2 && t > SUN[i + 1][0]) i++; const [t0, a0, e0] = SUN[i], [t1, a1, e1] = SUN[i + 1], k = s5(t0, t1, t); return { az: a0 + (a1 - a0) * k, el: e0 + (e1 - e0) * k }; };
      const T0 = 5.2;
      return {
        labels: [
          { txt: 'Fels und Geröll: warm', at: () => new THREE.Vector3(K.x, yK + 40, K.z + 60), t0: 1.2, t1: 5, cls: 'warn' },
          { txt: 'Wald: kühler', at: () => V3(46.641, 8.052, 1500), t0: 1.8, t1: 5, cls: 'info' },
          { txt: 'Eiger-Nordwand im Schatten: kalt', at: () => V3(46.585, 8.005, 3000), t0: 2.4, t1: 5, cls: 'info' },
          { txt: 'Warme Luft sammelt sich', at: st => st.B0 ? st.B0.p.clone().add(new THREE.Vector3(0, st.B0.r + 15, 0)) : new THREE.Vector3(), t0: 5.8, t1: 8 },
          { txt: 'Löst sich an der Felskante', at: st => st.B0 ? st.B0.p.clone().add(new THREE.Vector3(0, st.B0.r + 15, 0)) : new THREE.Vector3(), t0: 8.2, t1: 10.2 },
          { txt: '+2 °C wärmer als die Umgebung', at: st => st.B0 ? st.B0.p.clone().add(new THREE.Vector3(0, st.B0.r + 20, 0)) : new THREE.Vector3(), t0: 10.4, t1: 12.4, cls: 'warn' },
          { txt: 'kühlt 1 °C pro 100 m ab', at: st => st.B0 ? st.B0.p.clone().add(new THREE.Vector3(0, st.B0.r + 20, 0)) : new THREE.Vector3(), t0: 12.5, t1: 14.6 },
          { txt: 'Taupunkt erreicht: Basis', at: () => new THREE.Vector3(K.x + 60, BASE - 30, K.z - 40), t0: 15, t1: 20 },
          { txt: 'Osthänge zuerst warm', at: () => V3(46.66, 8.08, 2200), t0: 21.2, t1: 23.3, cls: 'warn' },
          { txt: 'Mittags die Südhänge', at: () => V3(46.656, 8.03, 2300), t0: 23.6, t1: 25.4, cls: 'warn' },
          { txt: 'Nachmittags die Westhänge', at: () => V3(46.64, 8.0, 2000), t0: 25.7, t1: 28, cls: 'warn' }
        ],
        at(t) {
          const B0 = bub(t - T0), B1 = bub(t - T0 - 6.5);
          [B0, B1].forEach((B, i) => { const m = bubbles[i]; m.visible = !!B && B.a > .01; if (m.visible) { m.position.copy(B.p); m.scale.setScalar(B.r); m.material.uniforms.uA.value = B.a * (1 - ss(19.5, 20.5, t)) * (i ? 1 - ss(14.5, 15.5, t) : 1); m.material.uniforms.uT.value = t; } });
          const gv = t > 15.3 && t < 20.6; glider.visible = gv;
          const gp = gv ? fly(glider, GP, t, { bank: 1.2 }) : GP(15.5);
          const cuA = ss(13.2, 17.5, t), cu = [{ ...K, x: K.x + 60, z: K.z - 60, base: BASE, r: 700, top: BASE + 1300, a: cuA }];
          cu.push({ x: K.x + 2600, z: K.z - 900, base: BASE + 40, r: 650, top: BASE + 1000, a: cuA * .8 * ss(15, 19, t) }, { x: K.x - 2400, z: K.z - 300, base: BASE + 20, r: 600, top: BASE + 900, a: cuA * .75 * ss(16, 20, t) });
          const heat = (1 - ss(4.2, 6, t)) * .95 + ss(20, 21.5, t) * .95;
          return { B0, gp, sun: sunAt(t), heat, cu, cloudTime: t * 5, show: [0, 0, 0, ss(9, 11, t) * (1 - ss(19.5, 20.5, t))], local: 0 };
        },
        cam(t, st) {
          const g = st.gp, b = st.B0 ? st.B0.p : new THREE.Vector3(K.x, yK, K.z);
          const S = [
            [0, { pos: V3(46.603, 7.995, 2900), look: V3(46.645, 8.035, 1700) }],
            [4.5, { pos: V3(46.622, 8.012, 2500), look: V3(46.652, 8.031, 2000) }],
            [8, { pos: new THREE.Vector3(K.x - 650, yK + 120, K.z + 900), look: new THREE.Vector3(K.x, yK + 40, K.z) }],
            [10, { pos: new THREE.Vector3(b.x - 700, b.y + 60, b.z + 1000), look: b.clone() }],
            [14, { pos: new THREE.Vector3(b.x - 1100, b.y + 120, b.z + 1700), look: b.clone() }],
            [16.5, { pos: new THREE.Vector3(K.x - 80, g.y - 22, K.z + 105), look: new THREE.Vector3(K.x + 30, g.y + 95, K.z - 20) }],
            [20, { pos: new THREE.Vector3(K.x - 100, g.y - 18, K.z + 125), look: new THREE.Vector3(K.x + 30, g.y + 100, K.z - 20) }],
            [22, { pos: V3(46.592, 8.03, 4200), look: V3(46.648, 8.04, 1800) }],
            [28, { pos: V3(46.592, 8.02, 4300), look: V3(46.648, 8.035, 1800) }]
          ];
          const c = keyCam(S, t, s5);
          return { ...c, near: c.pos.distanceTo(g) < 600 ? .5 : 4, fov: 50 + 18 * E.win(t, 15.2, 21, 1.2) };
        }
      };
    }
  },

  // Inversion und Nebelmeer: Thunersee und Bödeli unter Hochnebel, Niederhorn in der Sonne
  inversion: {
    dur: 26, still: 7, snow: 950, exposure: .8, sun: { az: 168, el: 24 }, fog: [.62, .72, .88],
    steps: [
      { t: 0, h: 'Was eine Inversion ist', p: 'Normalerweise wird es nach oben kälter. In einer Inversion wird es nach oben wärmer: Sie wirkt wie ein Deckel.' },
      { t: 5, h: 'Nebelmeer', p: 'Im Winter liegt unter einem Hoch kalte, feuchte Luft im Tal. Darunter Hochnebel, darüber Sonne. Von oben sieht das aus wie ein Meer.' },
      { t: 9.5, h: 'Deckel für die Thermik', p: 'Aufsteigende Luft kommt nicht durch. An der Inversion ist sie nicht mehr wärmer als ihre Umgebung und breitet sich darunter aus.' },
      { t: 14, h: 'Ruhige Luft darüber', p: 'Über dem Nebelmeer ist die Luft meist ruhig: schöne, gemütliche Abgleiter.' },
      { t: 19.5, h: 'Nie durch den Nebel', p: 'Liegt der Landeplatz im Nebel, ist er für dich nicht erreichbar. Nur starten, wenn du sicher über dem Nebel landen kannst.' }
    ],
    setup(E) {
      const { THREE, ll, hAt, V3, ss, s5 } = E;
      const FB = 820, FT = 1080, CAP = 1820;          // Hochnebel 820–1080 m, Deckel der Thermik bei gut 1800 m
      const rnd = lcg(41);
      // Thermik am sonnigen Südhang des Niederhorns: steigt bis zum Deckel und fliesst darunter seitlich weg
      const th = [];
      for (let k = 0; k < 16; k++) {
        const c = ll(46.704 + (rnd() - .5) * .006, 7.79 + (rnd() - .5) * .02), pts = []; let y = Math.max(hAt(c.x, c.z), FT) + 20, x = c.x, z = c.z;
        const dir = rnd() * 6.28, r0 = 25 + rnd() * 30;
        for (let i = 0; i < 220; i++) {
          const a = i * .16 + k, flat = ss(CAP - 160, CAP - 10, y);
          x += Math.cos(a) * r0 * .16 * (1 - flat) + Math.cos(dir) * 9 * flat; z += Math.sin(a) * r0 * .16 * (1 - flat) + Math.sin(dir) * 9 * flat;
          y += 7 * (1 - flat) + (CAP - 40 - y) * .05 * flat; pts.push(x, y, z);
        }
        th.push({ pts, kind: 3 });
      }
      E.flow(th);
      // Deckel: zarte, warme Scheibe auf der Höhe der Inversion (nur als Schema eingeblendet)
      const capMat = new THREE.ShaderMaterial({ uniforms: { uA: { value: 0 } }, transparent: true, depthWrite: false, side: THREE.DoubleSide,
        vertexShader: 'varying vec2 vP; void main(){ vP = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
        fragmentShader: 'uniform float uA; varying vec2 vP; void main(){ float r = length(vP) / 2600.; float a = (1. - smoothstep(.55, 1., r)) * (.55 + .45 * smoothstep(.3, 1., r)) * uA * .2; gl_FragColor = vec4(1., .78, .52, a); }' });
      const cap = new THREE.Mesh(new THREE.CircleGeometry(2600, 64), capMat); cap.rotation.x = -Math.PI / 2; const cc = ll(46.703, 7.795); cap.position.set(cc.x, CAP, cc.z); cap.renderOrder = 4; E.scene.add(cap);
      const glider = E.glider({ top: '#c23b2a', accent: '#f4f1e8' });
      const A = ll(46.7075, 7.7795), C = ll(46.680, 7.832), D = ll(46.6955, 7.8185), DY = hAt(D.x, D.z) + 1.2;
      // Abgleiter vom Niederhorn übers Nebelmeer, Kehrtwende vor dem Nebel über Interlaken, Landung über dem Nebel bei Beatenberg
      const P = t => {
        const u = Math.max(0, t - 13);
        if (u < 7.5) { const k = u / 7.5; return new THREE.Vector3(A.x + (C.x - A.x) * k, 1880 - 470 * k, A.z + (C.z - A.z) * k); }
        // Kehrtwende nach links (Norden), dann Endanflug zum Landeplatz über dem Nebel
        const k = Math.min(1, (u - 7.5) / 5.5), turn = ss(0, .45, k), fin = ss(.35, 1, k);
        const dx = C.x - A.x, dz = C.z - A.z, L = Math.hypot(dx, dz), fx = dx / L, fz = dz / L;
        const a = Math.PI * turn, R = 230;
        const tx = C.x + fx * Math.sin(a) * R + fz * (1 - Math.cos(a)) * R, tz = C.z + fz * Math.sin(a) * R - fx * (1 - Math.cos(a)) * R;
        const e = 1 - Math.pow(1 - fin, 1.3);
        return new THREE.Vector3(tx + (D.x - tx) * e, 1400 + (DY - 1400) * Math.pow(fin, 1.15), tz + (D.z - tz) * e);
      };
      return {
        labels: [
          { txt: 'Unten kalt: −3 °C, grau', at: () => V3(46.692, 7.83, 700), t0: .6, t1: 3, cls: 'info' },
          { txt: 'Über dem Nebel: +5 °C, Sonne', at: () => V3(46.70, 7.80, 1400), t0: 4.6, t1: 7.4 },
          { txt: 'Nebelmeer', at: () => V3(46.70, 7.74, FT + 40), t0: 7.6, t1: 10 },
          { txt: 'Thermik kommt nicht durch den Deckel', at: () => V3(46.704, 7.79, CAP + 40), t0: 10.3, t1: 14, cls: 'warn' },
          { txt: 'Ruhige Luft, gemütlicher Abgleiter', at: st => st.gp.clone().add(new THREE.Vector3(0, 14, 0)), t0: 15, t1: 19.3 },
          { txt: 'Landeplatz im Nebel: nicht erreichbar', at: () => V3(46.688, 7.85, FT + 30), t0: 19.8, t1: 22.6, cls: 'warn' },
          { txt: 'Umkehren, über dem Nebel landen', at: st => st.gp.clone().add(new THREE.Vector3(0, 12, 0)), t0: 22.8, t1: 26 }
        ],
        at(t) {
          const vis = t > 12.6; capMat.uniforms.uA.value = ss(9.6, 11, t) * (1 - ss(13.5, 15, t));
          glider.visible = vis;
          const gp = vis ? fly(glider, P, t, { bank: 3 }) : P(13);
          return { gp, layers: [{ base: FB, top: FT + 12 * Math.sin(t * .2), cover: 1, kind: 0 }, { base: CAP - 120, top: CAP + 60, cover: .55 * ss(9, 11, t) * (1 - ss(14, 16, t)), kind: 1 }],
            dim: { top: FB, k: .55 }, cloudTime: t * 3, show: [0, 0, 0, ss(9.5, 11, t) * (1 - ss(14, 15.5, t))], local: 0 };
        },
        cam(t, st) {
          const g = st.gp;
          const S = [
            [0, { pos: V3(46.684, 7.858, 640), look: V3(46.70, 7.78, 700) }],
            [2.4, { pos: V3(46.685, 7.855, 720), look: V3(46.70, 7.78, 800) }],
            [5.5, { pos: V3(46.680, 7.850, 1500), look: V3(46.705, 7.77, 1250) }],
            [9.5, { pos: V3(46.690, 7.758, 1760), look: V3(46.704, 7.792, 1700) }],
            [13, { pos: V3(46.694, 7.765, 1840), look: V3(46.706, 7.788, 1760) }],
            [15, { pos: new THREE.Vector3(g.x + 70, g.y + 25, g.z - 60), look: g.clone() }],
            [19, { pos: new THREE.Vector3(g.x + 50, g.y + 35, g.z + 110), look: g.clone() }],
            [21.5, { pos: V3(46.672, 7.84, 1650), look: V3(46.686, 7.845, 1150) }],
            [24, { pos: new THREE.Vector3(D.x - 110, DY + 50, D.z + 170), look: new THREE.Vector3(D.x, DY + 15, D.z + 30) }],
            [26, { pos: new THREE.Vector3(D.x - 45, DY + 14, D.z + 60), look: new THREE.Vector3(D.x, DY + 3, D.z) }]
          ];
          const c = keyCam(S, t, s5);
          return { ...c, near: c.pos.distanceTo(g) < 400 ? .5 : 4 };
        }
      };
    }
  },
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
