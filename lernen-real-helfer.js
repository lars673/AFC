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
  const yaw = Math.atan2(b.x - a.x, b.z - a.z), yaw2 = Math.atan2(c.x - p.x, c.z - p.z);
  let dy = yaw2 - yaw; dy = Math.atan2(Math.sin(dy), Math.cos(dy));
  const roll = Math.max(-.6, Math.min(.6, dy * (o.bank ?? 2.2)));
  g.position.copy(p); g.rotation.set(0, yaw, 0, 'YXZ'); g.rotateZ(roll + Math.sin(t * 1.7) * (o.wob ?? .03));
  g.userData.wing.rotation.set(-.04 + Math.sin(t * 2.3) * (o.pitch ?? .02), 0, 0);
  g.userData.update({ brakeL: (o.brake ?? .12) + Math.max(0, roll) * .5, brakeR: (o.brake ?? .12) + Math.max(0, -roll) * .5, flutter: o.flutter ?? .3, time: t });
  return p;
}
export const lcg = seed => { let s = seed; return () => (s = (s * 16807) % 2147483647) / 2147483647; };


// Schirm direkt stellen: Lage (yaw, pitch, roll) um einen Drehpunkt cy Meter über dem Karabiner (0 = Karabiner, ~4 = Kappe), dazu Verformung
export function pose(g, o) {
  const cy = o.cy || 0;
  g.rotation.set(0, o.yaw || 0, 0, 'YXZ'); g.rotateX(o.pitch || 0); g.rotateZ(o.roll || 0);
  const v = new g.position.constructor(0, cy, 0).applyQuaternion(g.quaternion);
  g.position.set(o.p.x - v.x, o.p.y - v.y, o.p.z - v.z);   // o.p ist der Drehpunkt (bei cy = 0 der Karabiner)
  g.userData.wing.rotation.set(o.wingPitch || 0, 0, o.wingRoll || 0);
  g.userData.pilot.rotation.set(o.pilotPitch || 0, o.pilotYaw || 0, o.pilotRoll || 0);
  g.userData.update({ time: o.t || 0, brakeL: o.brakeL ?? .1, brakeR: o.brakeR ?? .1, flutter: o.flutter ?? .3, fold: o.fold || 0, foldSide: o.foldSide || -1, ears: o.ears || 0, front: o.front || 0, stall: o.stall || 0, lay: o.lay || 0, laySlope: o.laySlope || 0, ground: o.ground, groundY: o.groundY, stand: o.stand || 0, run: o.run || 0, lean: o.lean || 0, sit: o.sit || 0 });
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
