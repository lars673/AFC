/**
 * AFC Gleitschirm-Modell (eigenes Modell, prozedural) als Fabrik makeSchirm(THREE): läuft mit three.module.js (Lernen) und three.webgpu.js (Welt, Flugfilm). Kappe mit Profil, Zellen, Bogen und Zellöffnungen,
 * Leinen (A/B/C/D-Ebenen mit Galerien, Bremsleinen), Tragegurte und Pilot im Liegegurtzeug.
 * Lokales System: x = links (Sicht des Piloten), y = oben, z = Flugrichtung; foldSide -1 = linke Seite; Ursprung = Karabiner des Piloten. Masse in Metern.
 * update({ fold, foldSide, brakeL, brakeR, flutter, time, ears, front, stall, bst, lay, groundY, stand, run }) verformt die Kappe
 * (Klapper, Bremsen, Flattern, Ohren, Frontklapper, Strömungsabriss, am Boden ausgelegt / Aufziehen) und stellt den Piloten.
 */
export function makeSchirm(THREE) {

const CELLS = 48, NU = 240, NV = 34;

function smooth(a, b, x) { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); }

function buildGlider(opts = {}) {
  const SPAN = opts.span || 11.0, C0 = opts.chord || 2.65, R = SPAN * 0.61, HC = 7.1;   // Streckung über span/chord (Schirmklassen)
  const colTop = new THREE.Color(opts.top || '#1d3f7a'), colTip = new THREE.Color(opts.tip || '#f4f4f2'), colAcc = new THREE.Color(opts.accent || '#f07a2a');
  const colBot = new THREE.Color(opts.bottom || '#dfe6ef'), colOpen = new THREE.Color('#1a1d24');
  const g = new THREE.Group(); g.name = 'glider';
  const wing = new THREE.Group(); g.add(wing);        // Kappe + Leinen (dreht beim Vor- und Zurückschiessen um den Karabiner)
  const pilot = new THREE.Group(); g.add(pilot);

  // ---------- Kappe ----------
  const half = SPAN / 2;
  const chord = s => Math.max(0.55, C0 * Math.pow(Math.max(0, 1 - (s / half) ** 2), 0.42));
  const zle = s => 0.32 * chord(s) - 0.38 * (C0 - chord(s));          // Vorderkante, Enden nach hinten gepfeilt
  const tProf = x => 5 * 0.155 * (0.2969 * Math.sqrt(x) - 0.126 * x - 0.3516 * x * x + 0.2843 * x ** 3 - 0.1036 * x ** 4);
  const camb = x => 0.035 * (x < 0.4 ? (2 * 0.4 * x - x * x) / 0.16 : ((1 - 0.8) + 2 * 0.4 * x - x * x) / 0.36);
  const AOA = THREE.MathUtils.degToRad(5);

  // Profilpunkte: Oberseite (v 0..1 von Hinterkante über Vorderkante) und Unterseite
  const vTop = [], vBot = [];
  for (let j = 0; j < NV; j++) { const a = j / (NV - 1); vTop.push(0.5 - 0.5 * Math.cos(Math.PI * a)); }
  for (let j = 0; j < NV; j++) vBot.push(vTop[j]);

  const nVert = NU * NV * 2;
  const base = new Float32Array(nVert * 3), pos = new Float32Array(nVert * 3), col = new Float32Array(nVert * 3), sArr = new Float32Array(nVert), xArr = new Float32Array(nVert);
  let q = 0;
  const sOf = i => -half + (i / (NU - 1)) * SPAN;
  for (const side of [0, 1]) for (let i = 0; i < NU; i++) {
    const s = sOf(i), c = chord(s), cellF = ((s + half) / SPAN * CELLS) % 1, rib = Math.abs(cellF - 0.5) * 2;   // 1 an Rippe, 0 Zellmitte
    const bulge = 1 + 0.07 * (1 - rib * rib) * (1 - Math.abs(s) / half * 0.5);
    for (let j = 0; j < NV; j++) {
      const x = side ? vBot[j] : vTop[j];          // 0 = Vorderkante, 1 = Hinterkante
      let yp = camb(x) * c + (side ? -0.48 : 1) * tProf(x) * c * (side ? 1 : bulge);
      if (!side) yp -= 0.012 * rib * c * Math.sin(Math.PI * Math.min(1, x * 1.2));   // Rippen ziehen die Oberseite ein
      const zp = zle(s) - x * c;
      // Anstellwinkel um die Vorderkante
      const zr = zle(s) + (zp - zle(s)) * Math.cos(AOA) - yp * Math.sin(AOA) * -1, yr = yp * Math.cos(AOA) + (zp - zle(s)) * Math.sin(AOA) * -1;
      const phi = s / R;
      const ax = R * Math.sin(phi), ay = HC - R * (1 - Math.cos(phi));
      base[q * 3] = ax + Math.sin(phi) * yr; base[q * 3 + 1] = ay + Math.cos(phi) * yr; base[q * 3 + 2] = zr;
      sArr[q] = s; xArr[q] = x;
      // Farbe
      let cc;
      if (side === 0) {
        const t = Math.abs(s) / half;
        cc = colTop.clone().lerp(colTip, smooth(0.62, 0.66, t));
        if (t > 0.74 && t < 0.78) cc = colAcc.clone();
        if (x < 0.07) cc.lerp(colAcc, 0.85 * smooth(0.07, 0.03, x) * (1 - smooth(0.62, 0.66, t)));
        cc.multiplyScalar(1 - 0.18 * Math.pow(rib, 14));           // Nähte an den Rippen
      } else {
        cc = colBot.clone().multiplyScalar(1 - 0.12 * Math.pow(rib, 14));
        if (x < 0.055 && rib < 0.75) cc = colOpen.clone();          // Zellöffnungen
      }
      col[q * 3] = cc.r; col[q * 3 + 1] = cc.g; col[q * 3 + 2] = cc.b;
      q++;
    }
  }
  const idx = [];
  for (const side of [0, 1]) for (let i = 0; i < NU - 1; i++) for (let j = 0; j < NV - 1; j++) {
    const o = side * NU * NV, a = o + i * NV + j, b = a + NV, c2 = a + 1, d = b + 1;
    if (side === 0) idx.push(a, b, c2, c2, b, d); else idx.push(a, c2, b, c2, d, b);
  }
  // Seitenwände an den Enden
  for (const i of [0, NU - 1]) for (let j = 0; j < NV - 1; j++) { const a = i * NV + j, b = NU * NV + i * NV + j; idx.push(a, b, a + 1, a + 1, b, b + 1); }
  pos.set(base);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3)); geo.setAttribute('color', new THREE.BufferAttribute(col, 3)); geo.setIndex(idx); geo.computeVertexNormals();
  const mat = new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.62, metalness: 0, sheen: 0.5, sheenRoughness: 0.45, sheenColor: new THREE.Color(0.9, 0.92, 1), side: THREE.DoubleSide });
  // Durchscheinendes Tuch: Licht von der anderen Seite schimmert durch
  mat.onBeforeCompile = sh => {
    sh.fragmentShader = sh.fragmentShader.replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
      #if NUM_DIR_LIGHTS > 0
      { float back = max(0., -dot(normal, directionalLights[0].direction));
        reflectedLight.directDiffuse += directionalLights[0].color * diffuseColor.rgb * back * 0.42; }
      #endif`);
  };
  const canopy = new THREE.Mesh(geo, mat); canopy.castShadow = true; canopy.receiveShadow = false; canopy.frustumCulled = false;
  wing.add(canopy);

  // ---------- Leinen ----------
  // Aufhängepunkte an der Unterseite: Ebenen A/B/C/D bei x = 0.1/0.33/0.58/0.8, jede zweite Rippe; Bremse an der Hinterkante
  const rows = [0.1, 0.33, 0.58, 0.8], attach = [];
  const vIdx = (side, i, x) => { let best = 0, bd = 9; for (let j = 0; j < NV; j++) { const d = Math.abs(vBot[j] - x); if (d < bd) { bd = d; best = j; } } return side * NU * NV + i * NV + best; };
  for (let r = 0; r < rows.length; r++) for (let k = 1; k < CELLS; k += 2) {
    const s = -half + k / CELLS * SPAN, i = Math.round((s + half) / SPAN * (NU - 1));
    attach.push({ v: vIdx(1, i, rows[r]), r, s });
  }
  const brakeAtt = []; for (let k = 2; k < CELLS - 1; k += 3) { const s = -half + k / CELLS * SPAN; if (Math.abs(s) < 1.0) continue; const i = Math.round((s + half) / SPAN * (NU - 1)); brakeAtt.push({ v: vIdx(1, i, 0.99), s }); }
  const riser = side => new THREE.Vector3(side * 0.22, 0.42, 0.04);         // obere Enden der Tragegurte
  const hand = side => new THREE.Vector3(side * 0.24, 0.30, -0.02);
  const nSeg = (attach.length * 2 + attach.length / 2 * 2 + brakeAtt.length * 2 + 16) * 2;
  const lpos = new Float32Array(nSeg * 3 * 2);
  const lgeo = new THREE.BufferGeometry(); lgeo.setAttribute('position', new THREE.BufferAttribute(lpos, 3));
  const lines = new THREE.LineSegments(lgeo, new THREE.LineBasicMaterial({ color: 0x4a505c, transparent: true, opacity: 0.45 }));
  lines.frustumCulled = false; wing.add(lines);
  const bLines = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: 0xd9824a, transparent: true, opacity: 0.32 }));
  bLines.frustumCulled = false; wing.add(bLines);
  const bpos = new Float32Array((brakeAtt.length * 2 + 8) * 3 * 2); bLines.geometry.setAttribute('position', new THREE.BufferAttribute(bpos, 3));

  // ---------- Pilot ----------
  const mHarness = new THREE.MeshStandardMaterial({ color: 0x2a2d33, roughness: 0.7 });
  const mJacket = new THREE.MeshStandardMaterial({ color: 0xb8322a, roughness: 0.75 });
  const mHelmet = new THREE.MeshStandardMaterial({ color: 0xf2f2ee, roughness: 0.35, metalness: 0.05 });
  const mVisor = new THREE.MeshStandardMaterial({ color: 0x15181c, roughness: 0.15, metalness: 0.3 });
  const mSkin = new THREE.MeshStandardMaterial({ color: 0x1f1f22, roughness: 0.8 });   // Handschuhe
  const part = (geo, m, x, y, z, rx = 0, ry = 0, rz = 0) => { const o = new THREE.Mesh(geo, m); o.position.set(x, y, z); o.rotation.set(rx, ry, rz); o.castShadow = true; pilot.add(o); return o; };
  // Liegegurtzeug (Pod): vom Rücken bis über die Füsse, leicht nach vorne geneigt
  const pod = part(new THREE.CapsuleGeometry(0.2, 1.05, 6, 14), mHarness, 0, -0.42, 0.28, Math.PI / 2 - 0.22, 0, 0);
  const back = part(new THREE.CapsuleGeometry(0.17, 0.22, 6, 12), mHarness, 0, -0.35, -0.22, 0.5, 0, 0);       // Rückenteil / Protektor
  // Beine zum Stehen und Laufen (am Boden statt Liegegurtzeug)
  const mPants = new THREE.MeshStandardMaterial({ color: 0x23272e, roughness: 0.8 });
  const legs = [-1, 1].map(sd => { const L = new THREE.Group(); L.position.set(sd * 0.11, -0.28, -0.05); const th = new THREE.Mesh(new THREE.CapsuleGeometry(0.075, 0.36, 4, 8), mPants); th.position.y = -0.22; th.castShadow = true; L.add(th);
    const kn = new THREE.Group(); kn.position.y = -0.44; L.add(kn); const sh2 = new THREE.Mesh(new THREE.CapsuleGeometry(0.06, 0.36, 4, 8), mPants); sh2.position.y = -0.2; sh2.castShadow = true; kn.add(sh2);
    const ft = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.07, 0.24), mHarness); ft.position.set(0, -0.42, 0.06); ft.castShadow = true; kn.add(ft); L.userData.kn = kn; L.visible = false; pilot.add(L); return L; });
  part(new THREE.BoxGeometry(0.26, 0.12, 0.18), mHarness, 0, -0.18, 0.18, -0.2, 0, 0);            // Frontcontainer (Retter)
  // Oberkörper leicht zurückgelehnt
  const torso = part(new THREE.CapsuleGeometry(0.16, 0.36, 6, 12), mJacket, 0, -0.05, -0.08, -0.42, 0, 0);
  // Kopf mit Helm
  part(new THREE.SphereGeometry(0.14, 20, 14), mHelmet, 0, 0.27, -0.17);
  part(new THREE.SphereGeometry(0.135, 16, 10, 0, Math.PI * 2, 0, Math.PI / 2.6), mVisor, 0, 0.255, -0.12, 1.25, 0, 0);
  // Arme zu den Bremsgriffen
  const arms = [];
  for (const sd of [-1, 1]) {
    const up = part(new THREE.CapsuleGeometry(0.055, 0.26, 4, 8), mJacket, sd * 0.2, 0.08, -0.1, 0, 0, sd * 0.35);
    const lo = part(new THREE.CapsuleGeometry(0.048, 0.24, 4, 8), mJacket, sd * 0.26, 0.24, -0.04, 0, 0, sd * -0.1);
    const gl = part(new THREE.SphereGeometry(0.055, 10, 8), mSkin, sd * 0.25, 0.36, -0.02);
    arms.push({ up, lo, gl, sd });
  }
  // Tragegurte
  const mStrap = new THREE.MeshStandardMaterial({ color: 0x3a3f48, roughness: 0.6 });
  for (const sd of [-1, 1]) { const st = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.42, 0.012), mStrap); st.position.set(sd * 0.22, 0.21, 0.02); st.castShadow = true; pilot.add(st); }

  // ---------- Verformung ----------
  const tmp = new THREE.Vector3(), isBot = k => k >= NU * NV;
  function deform(st) {
    // Lokales x zeigt zur linken Hand des Piloten (y oben, z vorne, rechtshändig): s < 0 ist die rechte Seite.
    const fold = st.fold || 0, side = -(st.foldSide || -1), bl = st.brakeR || 0, br = st.brakeL || 0, fl = st.flutter || 0, t = st.time || 0;
    const ears = st.ears || 0, front = st.front || 0, stall = st.stall || 0, bst = st.bst || 0, lay = st.lay || 0, gY = st.groundY ?? -1.02;
    const sh = side * half * 0.32;           // Faltlinie
    for (let k = 0; k < nVert; k++) {
      let x = base[k * 3], y = base[k * 3 + 1], z = base[k * 3 + 2];
      const s = sArr[k], xc = xArr[k];
      // Bremse: Hinterkante nach unten
      const b = s < 0 ? bl : br;
      if (b > 0) { const w = smooth(0.45, 1, xc) * (0.4 + 0.6 * Math.abs(s) / half); y -= b * 0.55 * w; z += b * 0.12 * w; }
      // Flattern der Hinterkante
      if (fl > 0) y += fl * 0.05 * smooth(0.6, 1, xc) * Math.sin(t * 9 + s * 1.7);
      // Klapper: Teil jenseits der Faltlinie klappt nach unten und innen, Vorderkante zuerst
      if (fold > 0 && (s - sh) * side > 0) {
        const dd = Math.abs(s - sh) / (half - Math.abs(sh));
        const lead = 1 - 0.35 * xc;                              // Vorderkante weiter eingeklappt
        const ang = fold * Math.PI * 0.92 * smooth(0, 0.35, dd) * lead;
        const phi0 = sh / R, hx = R * Math.sin(phi0), hy = HC - R * (1 - Math.cos(phi0));
        // Drehung um eine Achse durch den Faltpunkt, entlang der Flugrichtung: Spitze nach unten und innen
        const px = x - hx, py = y - hy, th = -side * ang, ca = Math.cos(th), sa = Math.sin(th);
        x = hx + px * ca - py * sa; y = hy + px * sa + py * ca;
        // eingeklapptes Tuch hängt etwas durch und liegt näher an der Kappe
        y -= fold * 0.25 * dd; z -= fold * 0.15 * dd * (1 - xc);
      }
      // Ohren: Flügelenden aussen der Faltlinie klappen nach unten und hängen etwas nach hinten
      if (ears > 0 && Math.abs(s) > half * 0.62) {
        const sd = Math.sign(s), she = sd * half * 0.62, dd = (Math.abs(s) - half * 0.62) / (half * 0.38);
        const ang = ears * Math.PI * 0.88 * smooth(0, 0.3, dd) * (1 - 0.25 * xc);
        const phi0 = she / R, hx = R * Math.sin(phi0), hy = HC - R * (1 - Math.cos(phi0));
        const px = x - hx, py = y - hy, th = -sd * ang, ca = Math.cos(th), sa = Math.sin(th);
        x = hx + px * ca - py * sa; y = hy + px * sa + py * ca; z -= ears * 0.35 * dd; y -= ears * 0.15 * dd;
      }
      // Frontklapper: vordere Profilhälfte klappt über die ganze Spannweite nach unten, die Enden kommen nach vorne (Hufeisen)
      if (front > 0) {
        const xf = 0.68, c = chord(s), pz = zle(s) - xf * c;
        if (xc < xf) { const ang = front * 2.6 * smooth(xf, 0.05, xc) * (0.6 + 0.4 * (1 - Math.abs(s) / half)), dy = y - (HC - R * (1 - Math.cos(s / R))), dz = z - pz, ca = Math.cos(ang), sa = Math.sin(ang);
          const by = HC - R * (1 - Math.cos(s / R)); y = by + dy * ca - dz * sa - front * 0.7 * (1 - xc / xf); z = pz + dz * ca + dy * sa; }
        z += front * 1.3 * (s / half) ** 2; x *= 1 - 0.12 * front;
      }
      // Strömungsabriss (Full Stall): Kappe rafft sich zur Rosette, Enden nach vorne, Mitte sackt, alles flattert
      if (stall > 0) {
        const a2 = (s / half) ** 2;
        x *= 1 - 0.38 * stall; z += stall * (2.2 * a2 - 0.4) + stall * 0.25 * Math.sin(t * 7 + s * 2); y -= stall * (0.9 * (1 - a2) - 0.3) + stall * 0.12 * Math.sin(t * 11 + s * 3 + xc * 4);
      }
      // B-Stall: Profil in der Mitte geknickt (B-Ebene heruntergezogen), Spannweite kürzer, Enden vor, leichtes Rumpeln
      if (bst > 0) {
        const a2 = (s / half) ** 2;
        if (xc > 0.28) { y -= bst * 0.8 * (xc - 0.28); z += bst * 0.3 * (xc - 0.28); }
        x *= 1 - 0.1 * bst; z += bst * 0.55 * a2; y -= bst * (0.25 * a2 - 0.05 * Math.sin(t * 8 + s * 2.3));
      }
      // am Boden ausgelegt (lay 1) bis offen über dem Piloten (lay 0): Polarwinkel um den Karabiner, Vorderkante in der Mitte steigt zuerst
      if (lay > 0) {
        const a2 = (s / half) ** 2, dist = 7.4 + 1.6 * (1 - a2) + xArr[k] * chord(s) * 1.05;
        const fx = s * 1.06, fz = -dist, fy = (st.ground ? st.ground(fx, fz) : gY + (st.laySlope || 0) * dist) + (isBot(k) ? 0.3 : 0.24);
        const delay = 0.2 * Math.abs(s) / half + 0.16 * xc, e = smooth(delay, delay + 0.5, 1 - lay);
        const r0 = Math.hypot(fy, fz), r1 = Math.hypot(y, z), a0 = Math.atan2(fz, fy), a1 = Math.atan2(z, y);
        const r = r0 + (r1 - r0) * e, a = a0 + (a1 - a0) * e;
        x = fx + (x - fx) * e; z = r * Math.sin(a); y = Math.max((st.ground ? st.ground(x, z) : gY + (st.laySlope || 0) * Math.max(0, -z)) + 0.2, r * Math.cos(a));
      }
      pos[k * 3] = x; pos[k * 3 + 1] = y; pos[k * 3 + 2] = z;
    }
    geo.attributes.position.needsUpdate = true; geo.computeVertexNormals();
    // Leinen
    let o = 0;
    const put = (a, b) => { lpos[o++] = a.x; lpos[o++] = a.y; lpos[o++] = a.z; lpos[o++] = b.x; lpos[o++] = b.y; lpos[o++] = b.z; };
    const P = v => tmp.set(pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]).clone();
    // Gruppen von je zwei Aufhängepunkten -> Galerie -> Stammleine -> Tragegurt
    for (let r = 0; r < rows.length; r++) {
      const row = attach.filter(a => a.r === r);
      for (let k = 0; k < row.length; k += 2) {
        const a = P(row[k].v), b = row[k + 1] ? P(row[k + 1].v) : a.clone();
        const sd = row[k].s < 0 ? -1 : 1, rs = riser(sd);
        const mid = a.clone().add(b).multiplyScalar(0.5);
        const cas = mid.clone().lerp(rs, 0.3);                 // Kaskade
        const main = cas.clone().lerp(rs, 0.55);               // Stammleinen-Knoten
        put(a, cas); put(b, cas); put(cas, main); put(main, rs);
      }
    }
    lgeo.setDrawRange(0, o / 3); lgeo.attributes.position.needsUpdate = true;
    // Bremsleinen
    let ob = 0; const putB = (a, b) => { bpos[ob++] = a.x; bpos[ob++] = a.y; bpos[ob++] = a.z; bpos[ob++] = b.x; bpos[ob++] = b.y; bpos[ob++] = b.z; };
    for (const sd of [-1, 1]) {
      const att = brakeAtt.filter(a => (a.s < 0 ? -1 : 1) === sd); if (!att.length) continue;
      const hb = hand(sd).clone(); hb.y -= (sd < 0 ? bl : br) * 0.35;
      const cas = new THREE.Vector3(); for (const a of att) cas.add(P(a.v)); cas.multiplyScalar(1 / att.length); cas.lerp(hb, 0.45);
      for (const a of att) putB(P(a.v), cas);
      putB(cas, hb);
    }
    bLines.geometry.setDrawRange(0, ob / 3); bLines.geometry.attributes.position.needsUpdate = true;
    // Hände folgen der Bremse
    for (const a of arms) { const b = a.sd < 0 ? bl : br; a.gl.position.y = 0.36 - b * 0.35; a.lo.position.y = 0.24 - b * 0.22; a.lo.rotation.z = a.sd * (-0.1 + b * 0.25); }
    // Pilot: stehen/laufen oder im Gurtzeug liegen
    const stand = (st.stand || 0) > 0.5, run = st.run || 0;
    pod.visible = !stand; for (const L of legs) L.visible = stand;
    torso.rotation.x = stand ? -0.05 - (st.lean || 0) : -0.42;
    if (stand) legs.forEach((L, i) => { const ph = t * 9 + i * Math.PI, sw = run * Math.sin(ph); L.rotation.x = sw * 0.75 - (st.sit || 0) * 1.2; L.userData.kn.rotation.x = run * Math.max(0, Math.sin(ph + 1.2)) * 1.1 + (st.sit || 0) * 1.4; });
  }
  deform({});
  g.userData = { wing, pilot, canopy, update: deform, span: SPAN, height: HC };
  return g;
}

// Rettungsschirm: runde Kappe mit Bahnen, Leinen zur Verbindungsleine. open 0..1 (zusammengefaltet bis voll offen)
function buildReserve(opts = {}) {
  const g = new THREE.Group(), N = 20, RR = 3.6, LL = 6.5;
  const geo = new THREE.SphereGeometry(RR, N * 2, 12, 0, Math.PI * 2, 0, Math.PI * 0.42);
  const c = [], pos = geo.attributes.position, c1 = new THREE.Color(opts.color || '#f2f2ee'), c2 = new THREE.Color(opts.color2 || '#d23a2a');
  for (let i = 0; i < pos.count; i++) { const a = Math.atan2(pos.getZ(i), pos.getX(i)), k = Math.floor((a + Math.PI) / (Math.PI * 2) * N) % 2; const cc = k ? c1 : c2; c.push(cc.r, cc.g, cc.b); }
  geo.setAttribute('color', new THREE.Float32BufferAttribute(c, 3));
  const can = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.7, side: THREE.DoubleSide })); can.castShadow = true; g.add(can);
  const lp = new Float32Array(N * 6), lg = new THREE.BufferGeometry(); lg.setAttribute('position', new THREE.BufferAttribute(lp, 3));
  const ln = new THREE.LineSegments(lg, new THREE.LineBasicMaterial({ color: 0x555a63, transparent: true, opacity: 0.6 })); ln.frustumCulled = false; g.add(ln);
  function set(open, t = 0) {
    const o = Math.max(0.02, open), breathe = 1 + 0.03 * Math.sin(t * 3.1);
    can.scale.set(o * breathe, 0.35 + 0.65 * o, o * breathe); can.position.y = LL * (0.4 + 0.6 * Math.min(1, open * 1.5)) - RR * Math.cos(Math.PI * 0.42) * (0.35 + 0.65 * o);
    const rimY = can.position.y + RR * Math.cos(Math.PI * 0.42) * can.scale.y, rimR = RR * Math.sin(Math.PI * 0.42) * o * breathe;
    for (let i = 0; i < N; i++) { const a = i / N * Math.PI * 2; lp.set([Math.cos(a) * rimR, rimY, Math.sin(a) * rimR, 0, 0, 0], i * 6); }
    lg.attributes.position.needsUpdate = true;
  }
  set(1); g.userData = { set }; return g;
}
  return { buildGlider, buildReserve };
}
