/** Gemeinsame Helfer für die Szenen der realistischen 3D-Technik (Kamera, Schirm stellen, Windsack). */
// ---------- gemeinsame Helfer ----------
// Kamera-Schlüsselbilder [[t, {pos, look}], ...] weich verbinden
export function keyCam(S, t, s5) {
  let i = 0; while (i < S.length - 2 && t > S[i + 1][0]) i++;
  const [ta, A] = S[i], [tb, B] = S[i + 1], k = s5(ta, tb, t);
  return { pos: A.pos.clone().lerp(B.pos, k), look: A.look.clone().lerp(B.look, k) };
}
// Schirm entlang einer Bahn P(t) ausrichten: Kurs aus der Bewegung, Schräglage aus der Kurvenrate (Pendel)
export function fly(g, P, t, o = {}) {
  const p = P(t), a = P(t - .25), b = P(t + .25), c = P(t + .5);
  const wx = o.wind ? o.wind[0] * .5 : 0, wz = o.wind ? o.wind[1] * .5 : 0;   // Wind (m/s): Kurs = Luftweg, nicht Bodenweg (Vorhalten)
  const yaw = Math.atan2(b.x - a.x - wx, b.z - a.z - wz), yaw2 = Math.atan2(c.x - p.x - wx, c.z - p.z - wz);
  let dy = yaw2 - yaw; dy = Math.atan2(Math.sin(dy), Math.cos(dy));
  const roll = Math.max(-.6, Math.min(.6, dy * (o.bank ?? 2.2)));   // > 0 = Linkskurve, Schräglage nach links
  g.position.copy(p); g.rotation.set(0, yaw, 0, 'YXZ'); g.rotateZ(-roll + Math.sin(t * 1.7) * (o.wob ?? .03));
  g.userData.wing.rotation.set(-.04 + Math.sin(t * 2.3) * (o.pitch ?? .02), 0, 0);
  g.userData.update({ brakeL: (o.brake ?? .12) + Math.max(0, roll) * .5, brakeR: (o.brake ?? .12) + Math.max(0, -roll) * .5, flutter: o.flutter ?? .3, time: t });
  return p;
}
export const lcg = seed => { let s = seed; return () => (s = (s * 16807) % 2147483647) / 2147483647; };


// Schirm direkt stellen: Lage (yaw, pitch, roll) um einen Drehpunkt cy Meter über dem Karabiner (0 = Karabiner, ~4 = Kappe), dazu Verformung
export function pose(g, o) {
  const cy = o.cy || 0;
  g.rotation.set(0, o.yaw || 0, 0, 'YXZ'); g.rotateX(o.pitch || 0); g.rotateZ(-(o.roll || 0));   // roll > 0 = nach links geneigt
  const v = new g.position.constructor(0, cy, 0).applyQuaternion(g.quaternion);
  g.position.set(o.p.x - v.x, o.p.y - v.y, o.p.z - v.z);   // o.p ist der Drehpunkt (bei cy = 0 der Karabiner)
  g.userData.wing.rotation.set(o.wingPitch || 0, 0, -(o.wingRoll || 0));
  g.userData.pilot.rotation.set(o.pilotPitch || 0, o.pilotYaw || 0, -(o.pilotRoll || 0));   // pilotRoll > 0 = Gewicht links
  g.userData.update({ time: o.t || 0, brakeL: o.brakeL ?? .1, brakeR: o.brakeR ?? .1, flutter: o.flutter ?? .3, fold: o.fold || 0, foldSide: o.foldSide || -1, ears: o.ears || 0, front: o.front || 0, stall: o.stall || 0, bst: o.bst || 0, lay: o.lay || 0, laySlope: o.laySlope || 0, ground: o.ground, groundY: o.groundY, stand: o.stand || 0, run: o.run || 0, lean: o.lean || 0, sit: o.sit || 0 });
}
// Kamera relativ zum Kurs des Schirms: (seitlich rechts, hoch, nach hinten)
export function chase(THREE, p, yaw, dx, dy, dz, lookUp = 3) {
  const fx = Math.sin(yaw), fz = Math.cos(yaw), rx = -fz, rz = fx;
  return { pos: new THREE.Vector3(p.x + rx * dx - fx * dz, p.y + dy, p.z + rz * dx - fz * dz), look: new THREE.Vector3(p.x, p.y + lookUp, p.z) };
}
export function windsock(E, x, z, yOff = 0) {
  const { THREE, hAt } = E, g = new THREE.Group(); g.position.set(x, hAt(x, z) + yOff, z);
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(.06, .08, 6, 8), new THREE.MeshStandardMaterial({ color: 0xdddddd, roughness: .5 })); pole.position.y = 3; pole.castShadow = true; g.add(pole);
  const cone = new THREE.Group(); cone.position.y = 5.9; g.add(cone);
  for (let i = 0; i < 5; i++) { const m = new THREE.Mesh(new THREE.CylinderGeometry(.3 - i * .045, .3 - (i + 1) * .045, .55, 14, 1, true), new THREE.MeshStandardMaterial({ color: i % 2 ? 0xffffff : 0xe8541e, roughness: .7, side: THREE.DoubleSide })); m.rotation.x = Math.PI / 2; m.position.z = .3 + i * .55; m.castShadow = true; cone.add(m); }
  E.scene.add(g);
  return { g, set(to, strength, t) { g.rotation.y = to + Math.sin(t * 1.7) * .08 * strength; cone.rotation.x = (1 - strength) * 1.25 + Math.sin(t * 6.1) * .05 * strength; } };
}
// Flugbahn aus Schlüsselpunkten [[t, x, y, z], ...] (Weltkoordinaten), weich verbunden (Catmull-Rom, gleichmässig je Abschnitt)
export function track(THREE, keys) {
  const n = keys.length;
  const cr = (a, b, c, d, u) => { const u2 = u * u, u3 = u2 * u; return .5 * ((2 * b) + (-a + c) * u + (2 * a - 5 * b + 4 * c - d) * u2 + (-a + 3 * b - 3 * c + d) * u3); };
  return t => {
    if (t <= keys[0][0]) return new THREE.Vector3(keys[0][1], keys[0][2], keys[0][3]);
    if (t >= keys[n - 1][0]) return new THREE.Vector3(keys[n - 1][1], keys[n - 1][2], keys[n - 1][3]);
    let i = 0; while (i < n - 2 && t > keys[i + 1][0]) i++;
    const A = keys[Math.max(0, i - 1)], B = keys[i], C = keys[i + 1], D = keys[Math.min(n - 1, i + 2)], u = (t - B[0]) / (C[0] - B[0]);
    return new THREE.Vector3(cr(A[1], B[1], C[1], D[1], u), cr(A[2], B[2], C[2], D[2], u), cr(A[3], B[3], C[3], D[3], u));
  };
}
// Masten mit durchhängenden Leitungen (Kabel), pts: [[x, z], ...], Masthöhe h
export function cables(E, pts, h = 18, o = {}) {
  const { THREE, hAt } = E, grp = new THREE.Group(), mm = new THREE.MeshStandardMaterial({ color: o.mast || 0x7a7a74, roughness: .6, metalness: .3 }), wm = new THREE.MeshBasicMaterial({ color: 0x2a2a2a });
  const tops = pts.map(([x, z]) => { const y = hAt(x, z); const m = new THREE.Mesh(new THREE.CylinderGeometry(.18, .3, h, 6), mm); m.position.set(x, y + h / 2, z); m.castShadow = true; grp.add(m);
    const arm = new THREE.Mesh(new THREE.BoxGeometry(3.2, .2, .2), mm); arm.position.set(x, y + h - .4, z); grp.add(arm); return [x, y + h - .4, z]; });
  for (let i = 0; i < tops.length - 1; i++) for (const off of [-1.4, 0, 1.4]) {
    const a = tops[i], b = tops[i + 1], P = [];
    for (let k = 0; k <= 24; k++) { const u = k / 24; P.push(new THREE.Vector3(a[0] + (b[0] - a[0]) * u + off, a[1] + (b[1] - a[1]) * u - Math.sin(Math.PI * u) * (o.sag || 4), a[2] + (b[2] - a[2]) * u)); }
    grp.add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(P), 24, o.r || .06, 4), wm));
  }
  E.scene.add(grp); return grp;
}
// Baumreihe oder Gruppe an festen Orten: pts [[x, z, Höhe], ...], Laub (Kugelkrone) oder Nadel
export function treeRow(E, pts, o = {}) {
  const { THREE, hAt } = E, rnd = lcg(o.seed || 5), m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3(), ps = new THREE.Vector3();
  const leaf = o.leaf ?? true, trunk = [], crown = [];
  for (const [x, z, h0] of pts) { const h = h0 * (.85 + rnd() * .3), y = hAt(x, z);
    ps.set(x, y, z); sc.set(.35, h * .45, .35); m4.compose(ps, q.identity(), sc); trunk.push(m4.clone());
    if (leaf) { ps.set(x, y + h * .62, z); sc.set(h * .3, h * .38, h * .3); } else { ps.set(x, y + h * .15, z); sc.set(h * .2, h * .85, h * .2); }
    m4.compose(ps, q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), rnd() * 6), sc); crown.push(m4.clone()); }
  const tg = new THREE.CylinderGeometry(1, 1, 1, 6); tg.translate(0, .5, 0);
  const cg = leaf ? new THREE.IcosahedronGeometry(1, 1) : (() => { const g = new THREE.ConeGeometry(1, 1, 7); g.translate(0, .5, 0); return g; })();
  for (const [geo, M, col] of [[tg, trunk, 0x4a3a2a], [cg, crown, leaf ? 0x3b6a2a : 0x1d3420]]) {
    const mesh = new THREE.InstancedMesh(geo, new THREE.MeshStandardMaterial({ color: col, roughness: .95, flatShading: leaf }), M.length);
    M.forEach((m, i) => mesh.setMatrixAt(i, m)); mesh.receiveShadow = true; E.scene.add(mesh); }
}
// Einfaches Haus mit Satteldach: Mitte x, z, Breite w (quer zum First), Länge d, Wandhöhe h, Drehung yaw
export function house(E, x, z, w, d, h, yaw = 0, o = {}) {
  const { THREE, hAt } = E, g = new THREE.Group(), y = hAt(x, z);
  const wall = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), new THREE.MeshStandardMaterial({ color: o.wall || 0xe9e2d2, roughness: .9 })); wall.position.y = h / 2; wall.castShadow = wall.receiveShadow = true; g.add(wall);
  const rh = w * .42, sh = new THREE.Shape(); sh.moveTo(-w / 2 - .6, 0); sh.lineTo(0, rh); sh.lineTo(w / 2 + .6, 0); sh.lineTo(-w / 2 - .6, 0);
  const rg = new THREE.ExtrudeGeometry(sh, { depth: d + 1.2, bevelEnabled: false }); rg.translate(0, h, -d / 2 - .6);
  const roof = new THREE.Mesh(rg, new THREE.MeshStandardMaterial({ color: o.roof || 0x7a3b2a, roughness: .85 })); roof.castShadow = true; g.add(roof);
  g.position.set(x, y - .2, z); g.rotation.y = yaw; E.scene.add(g); return g;
}
// Fahne am Mast, weht nach Richtung to (Radiant, wie windsock)
export function flag(E, x, z, o = {}) {
  const { THREE, hAt } = E, g = new THREE.Group(); g.position.set(x, hAt(x, z), z);
  const H = o.h || 9, pole = new THREE.Mesh(new THREE.CylinderGeometry(.06, .09, H, 8), new THREE.MeshStandardMaterial({ color: 0xeeeeee, roughness: .4 })); pole.position.y = H / 2; pole.castShadow = true; g.add(pole);
  const c = document.createElement('canvas'); c.width = 64; c.height = 64; const x2 = c.getContext('2d'); x2.fillStyle = '#d52b1e'; x2.fillRect(0, 0, 64, 64); x2.fillStyle = '#fff'; x2.fillRect(26, 12, 12, 40); x2.fillRect(12, 26, 40, 12);
  const geo = new THREE.PlaneGeometry(2, 2, 12, 4); geo.translate(1, 0, 0); const base = geo.attributes.position.array.slice();
  const cloth = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ map: new THREE.CanvasTexture(c), side: THREE.DoubleSide, roughness: .8 })); cloth.position.y = H - 1.1; cloth.castShadow = true;
  const arm = new THREE.Group(); arm.position.y = 0; arm.add(cloth); g.add(arm); E.scene.add(g);
  return { g, set(to, strength, t) {
    arm.rotation.y = to - Math.PI / 2; const p = geo.attributes.position.array;
    for (let i = 0; i < p.length; i += 3) { const u = base[i] / 2; p[i] = base[i] * (.75 + .25 * strength); p[i + 2] = Math.sin(base[i] * 2.2 - t * 7 * strength) * .28 * u * (.3 + strength); p[i + 1] = base[i + 1] - (1 - strength) * u * 1.6; }
    geo.attributes.position.needsUpdate = true; geo.computeVertexNormals(); } };
}

// Freier Flug durch Integration (deterministisch ab t = 0): o.p0, o.yaw0, rate(t) rad/s, speed(t) m/s, sink(t) m/s
export function flight(THREE, t, o) {
  const dt = .04; let x = o.p0.x, y = o.p0.y, z = o.p0.z, yaw = o.yaw0 || 0;
  for (let u = 0; u < t; u += dt) { const h = Math.min(dt, t - u), m = u + h / 2, v = o.speed(m); yaw += o.rate(m) * h; x += Math.sin(yaw) * v * h + (o.wind ? o.wind[0] * h : 0); z += Math.cos(yaw) * v * h + (o.wind ? o.wind[1] * h : 0); y -= o.sink(m) * h; }
  return { p: new THREE.Vector3(x, y, z), yaw };
}
// Boot (Rettungsboot über Wasser)
export function boat(E, x, z, y, yaw = 0) {
  const { THREE } = E, g = new THREE.Group();
  const hull = new THREE.Mesh(new THREE.BoxGeometry(2.2, .7, 6), new THREE.MeshStandardMaterial({ color: 0xd8452b, roughness: .6 })); hull.position.y = .25; g.add(hull);
  const bow = new THREE.Mesh(new THREE.ConeGeometry(1.1, 1.8, 4, 1), new THREE.MeshStandardMaterial({ color: 0xd8452b, roughness: .6 })); bow.rotation.set(Math.PI / 2, Math.PI / 4, 0); bow.scale.set(1, 1, .32); bow.position.set(0, .25, 3.85); g.add(bow);
  const cab = new THREE.Mesh(new THREE.BoxGeometry(1.6, 1.1, 1.8), new THREE.MeshStandardMaterial({ color: 0xf2f2ee, roughness: .5 })); cab.position.set(0, 1.1, -.6); g.add(cab);
  const wake = new THREE.Mesh(new THREE.PlaneGeometry(3, 14), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: .18, depthWrite: false })); wake.rotation.x = -Math.PI / 2; wake.position.set(0, .05, -9.5); g.add(wake);
  g.traverse(m => { m.castShadow = true; }); g.position.set(x, y, z); g.rotation.y = yaw; E.scene.add(g); return g;
}
