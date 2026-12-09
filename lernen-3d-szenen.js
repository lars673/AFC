// AFC Lernen 3D: die Szenen zu den Lernseiten (eine pro Seite). Braucht lernen-3d.js (window.AFCLearn3D).
// Jede Szene ist eine reine Funktion der Zeit: pose(t) gibt Lage von Schirm und Pilot, cam(t) die Kamera.
// Texte sind kurz und passen zu den Schritten auf der Lernseite. Gefährliche Manöver zeigen wir als Ablauf
// zum Verstehen, nicht als Anleitung: genaue Steuerwege zeigt der Fluglehrer.
(() => {
  'use strict';
  const A = window.AFCLearn3D; if (!A) return;
  const { D2R, clamp, mix, sstep, pulse, hexc, mixc, add, sub, scl, dot, crs, len, nrm, lerp3, rotAx, hash, Gf: G, FLOOR, FIELD, CABLE, LAKE,
    frameOnPath, frameFrom, yawOf, azFor, spline, pathByLength, kOff, legDrop, segM, basis, boxM } = A.U;
  const def = A.def;
  const ID_FRAME = o => ({ o, f: [1, 0, 0], u: [0, 1, 0], r: [0, 0, 1] });
  /** Zeitreihe glätten (vor- und rückwärts), damit nichts ruckt. */
  function smoothKeys(tl, keys, a = 0.06) {
    for (const k of keys) {
      for (let i = 1; i < tl.length; i++) tl[i][k] = mix(tl[i - 1][k], tl[i][k], a);
      for (let i = tl.length - 2; i >= 0; i--) tl[i][k] = mix(tl[i + 1][k], tl[i][k], a);
    }
  }
  function sampler(tl, hz) {
    return tt => {
      const f = clamp(tt * hz, 0, tl.length - 1), i = Math.floor(f), j = Math.min(tl.length - 1, i + 1), k = f - i, a = tl[i], b = tl[j], o = {};
      for (const key in a) o[key] = typeof a[key] === 'number' ? mix(a[key], b[key], k) : a[key];
      return o;
    };
  }
  /** Windsack an p, Wind aus Richtung dirDeg (wohin er weht), Stärke 0..1. */
  function windsock(D, p, dirDeg, str, t) {
    D.cyl(basis([0.04, 0, 0], [0, 2.1, 0], [0, 0, 0.04], add(p, [0, 2.1, 0])), hexc('#d7d7d2'), { spec: 0.3 });
    const d = [Math.cos(dirDeg * D2R), 0, Math.sin(dirDeg * D2R)], fl = Math.sin(t * 7) * 0.08, droop = mix(0.45, 0.04, str);
    for (let k = 0; k < 4; k++) {
      const q = k => add(p, [d[0] * k * 0.33 + fl * k * 0.2 * d[2], 4.05 - k * droop * 0.33 + fl * k * 0.2, d[2] * k * 0.33 - fl * k * 0.2 * d[0]]);
      D.sph(segM(q(k), q(k + 1), 0.2 - k * 0.03, null, [0, 1, 0]), k % 2 ? hexc('#f2f2ee') : hexc('#ff5a1f'), { spec: 0.1 });
    }
  }
  A.helpers = { smoothKeys, sampler, windsock, ID_FRAME };

  /* ---------- Flug rechnen: Kurs, Geschwindigkeit, Steigen; ergibt Bahn über Grund und in der Luft */
  /**
   * o: { dur, start:[x,y,z], yaw (Grad), v(t) Fahrt m/s, turn(t) Kurvenrate Grad/s (rechts +), sink(t) m/s (positiv = sinken),
   *      lift(p, t) m/s, wind:[wx,wz] m/s }
   */
  function simFlight(o) {
    const hz = 60, n = Math.ceil((o.dur + 1) * hz) + 1, dt = 1 / hz, air = [], gnd = [];
    let pa = o.start.slice(), pg = o.start.slice(), psi = (o.yaw || 0) * D2R;
    const wind = o.wind || [0, 0];
    for (let i = 0; i < n; i++) {
      const t = i / hz - 0.5;
      air.push(pa.slice()); gnd.push(pg.slice());
      const v = o.v ? o.v(t) : 10, w = (o.lift ? o.lift(pg, t, pa) : 0) - (o.sink ? o.sink(t) : 1.1);
      psi += (o.turn ? o.turn(t) : 0) * D2R * dt;
      const dx = Math.cos(psi) * v * dt, dz = Math.sin(psi) * v * dt;
      pa = [pa[0] + dx, pa[1] + w * dt, pa[2] + dz];
      pg = [pg[0] + dx + wind[0] * dt, pg[1] + w * dt, pg[2] + dz + wind[1] * dt];
    }
    const at = arr => t => { const f = clamp((t + 0.5) * hz, 0, arr.length - 1), i = Math.floor(f), j = Math.min(arr.length - 1, i + 1), k = f - i; return lerp3(arr[i], arr[j], k); };
    return { P: at(gnd), Pa: at(air) };
  }
  /** Lage in der Luft aus einer gerechneten Flugbahn. extra: { pitch, bankAdd, k } */
  function flightFrame(fl, t, extra = {}) {
    const fr = frameOnPath(fl.Pa, t, { h: 0.25, ...extra });
    fr.o = fl.P(t); return fr;
  }
  /** Kamera, die dem Schirm folgt: off Grad seitlich (0 = hinter, 90 = rechts daneben), el Grad, dist m. */
  function chase(g, f, off, el, dist, up = 4) { return { tgt: add(g.hang, [0, up, 0]), az: azFor(f, off), el, dist, minH: 3 }; }

  /* ---------- Thermik und Wolken */
  /** Thermikschlauch: Fuss b=[x,z], Kern kippt mit dem Wind (tilt m pro m Höhe), steigt bis top. */
  function thermalCol(b, top, o = {}) {
    const yb = G(b[0], b[1]), wd = o.wind || [0, 0], tilt = o.tilt ?? 0.3, w = o.w ?? 2.5, r = o.r ?? 40;
    const wl = Math.hypot(wd[0], wd[1]) || 1, dir = [wd[0] / wl, wd[1] / wl];
    const core = y => [b[0] + dir[0] * (y - yb) * tilt * Math.min(1, wl / 3), y, b[1] + dir[1] * (y - yb) * tilt * Math.min(1, wl / 3)];
    const lift = p => { const c = core(p[1]); const d = Math.hypot(p[0] - c[0], p[2] - c[2]); return p[1] > top ? 0 : w * Math.exp(-((d / r) ** 2)) - (d > r * 1.3 && d < r * 2.2 ? 0.6 : 0); };
    return { b, yb, top, core, lift, w, r, n: o.n ?? 260, col: o.col || [1.0, 0.62, 0.25] };
  }
  /** Thermik sichtbar machen: aufsteigende warme Luftpakete (weiche, warm getönte Blasen und Striche) entlang des Kerns. */
  function drawThermal(D, th, t, alpha = 1) {
    const P = [], Cc = [], B = [], H = th.top - th.yb;
    for (let i = 0; i < th.n; i++) {
      const sp = 0.6 + hash(i, 5) * 0.8, ph = hash(i, 9), a0 = hash(i, 13) * 6.283, rr = th.r * Math.sqrt(hash(i, 17)) * 0.8;
      const f = ((t * th.w * sp / H) + ph) % 1, y = th.yb + 4 + f * H, c = th.core(y, t);
      const ang = a0 + t * 0.8 * sp, p = [c[0] + Math.cos(ang) * rr, y, c[2] + Math.sin(ang) * rr];
      const fade = Math.sin(Math.PI * f) * alpha * 0.9, L = 3 + 3 * sp;
      const q = [p[0] - Math.sin(ang) * 1.5, y - L, p[2] + Math.cos(ang) * 1.5];
      P.push(...q, ...p); Cc.push(0, 0, 0, th.col[0] * fade, th.col[1] * fade * 0.8, th.col[2] * fade * 0.5);
      if (i % 2 === 0) B.push([p[0], p[1], p[2], 1.1 + 1.2 * hash(i, 21), mixc([1.25, 0.8, 0.45], [1.2, 1.05, 0.9], f)]);
    }
    const col = [];                                                            // warmer, flimmernder Schlauch
    for (let y = th.yb + 15; y < Math.min(th.top, th.yb + H); y += 22) { const c = th.core(y, t); col.push([c[0], y, c[2], th.r * 0.75, [1.3, 0.85, 0.55]]); }
    D.cloud(col, { alpha: 0.09 * alpha, flat: 0.7 });
    D.lines(P, Cc, { add: true });
  }
  /** Cumulus aus Ballen: Mitte c (Basis-Mitte), Breite w, Höhe h, Wachstum g 0..1. */
  function cumulus(c, w, h, seed = 1, g = 1) {
    const out = [], n = Math.round(10 + w / 30);
    for (let i = 0; i < n; i++) {
      const a = hash(seed, i) * 6.283, rr = Math.sqrt(hash(seed + 7, i)) * w * 0.42, hy = hash(seed + 3, i);
      const r = (w * 0.18 + hash(seed + 11, i) * w * 0.14) * (0.6 + 0.4 * (1 - hy)) * mix(0.25, 1, g);
      const y = c[1] + r * 0.55 + hy * h * g * (1 - rr / w);
      const shade = mix(0.82, 1, clamp((y - c[1]) / (h + 1), 0, 1));
      out.push([c[0] + Math.cos(a) * rr, y, c[2] + Math.sin(a) * rr, r, [shade, shade, shade * 1.01]]);
    }
    return out;
  }
  /** Pfeil aus Linien (für Wind und Richtungen). */
  function arrowLines(P, Cc, a, b, col, head = 0.25) {
    const d = sub(b, a), l = len(d), u = scl(d, 1 / l), s = nrm(crs(u, [0, 1, 0])), h = l * head;
    const s2 = len(s) > 0.1 ? s : [1, 0, 0];
    const back = add(b, scl(u, -h));
    P.push(...a, ...b, ...b, ...add(back, scl(s2, h * 0.5)), ...b, ...add(back, scl(s2, -h * 0.5)));
    for (let i = 0; i < 6; i++) Cc.push(...col);
  }
  /** Luftströmung: Stromlinien aus Startpunkten durch das Feld vel(p) (m/s), als wandernde Striche. */
  function streamlines(seeds, vel, o = {}) {
    const paths = [], step = o.step ?? 8, maxN = o.maxN ?? 120;
    for (const s of seeds) {
      const pts = [s.slice()]; let p = s.slice();
      for (let i = 0; i < maxN; i++) {
        const v = vel(p), sp = len(v); if (sp < 0.05) break;
        p = add(p, scl(v, step / sp)); const g = G(p[0], p[2]); if (p[1] < g + 2) p[1] = g + 2;
        pts.push(p);
      }
      const L = [0]; for (let i = 1; i < pts.length; i++) L.push(L[i - 1] + len(sub(pts[i], pts[i - 1])));
      paths.push({ pts, L, sp: pts.map(q => len(vel(q))) });
    }
    return paths;
  }
  function drawStreams(D, paths, t, o = {}) {
    const P = [], Cc = [], rate = o.rate ?? 40, tail = o.tail ?? 60, col = o.col || (s => [0.75, 0.88, 1]);
    paths.forEach((pa, i) => {
      const tot = pa.L[pa.L.length - 1]; if (tot < 5) return;
      for (let rep = 0; rep < (o.rep ?? 2); rep++) {
        const head = ((t * rate + hash(i, rep + 3) * (tot + tail)) % (tot + tail));
        let prev = null;
        for (let k = 0; k <= 8; k++) {
          const s = head - tail * (1 - k / 8); if (s < 0 || s > tot) { prev = null; continue; }
          let j = 0; while (j < pa.L.length - 2 && pa.L[j + 1] < s) j++;
          const f = (s - pa.L[j]) / ((pa.L[j + 1] - pa.L[j]) || 1), p = lerp3(pa.pts[j], pa.pts[j + 1], f), c = col(mix(pa.sp[j], pa.sp[j + 1], f)), a = (k / 8) * (o.alpha ?? 1);
          if (prev) { P.push(...prev.p, ...p); Cc.push(...scl(prev.c, prev.a), ...scl(c, a)); }
          prev = { p, c, a };
        }
      }
    });
    D.lines(P, Cc, { add: true });
  }
  /** Gleitbereich am Boden: Ring aller Punkte, die mit Gleitzahl gz von p aus erreichbar sind (mit Wind). */
  function glideRing(p, gz, wind = [0, 0], v = 10, n = 72) {
    const P = [];
    for (let i = 0; i < n; i++) {
      const a = i / n * 6.283;
      let lo = 0, hi = 9000;
      for (let k = 0; k < 22; k++) {
        const m = (lo + hi) / 2, tt = m / v, x = p[0] + Math.cos(a) * m + wind[0] * tt, z = p[2] + Math.sin(a) * m + wind[1] * tt;
        if (p[1] - m / gz > G(x, z) + 30) lo = m; else hi = m;
      }
      const tt = lo / v, x = p[0] + Math.cos(a) * lo + wind[0] * tt, z = p[2] + Math.sin(a) * lo + wind[1] * tt;
      P.push([x, G(x, z) + 6, z]);
    }
    return P;
  }
  function ringLines(pts, col) { const P = [], Cc = []; pts.forEach((p, i) => { P.push(...p, ...pts[(i + 1) % pts.length]); Cc.push(...col, ...col); }); return [P, Cc]; }
  Object.assign(A.helpers, { simFlight, flightFrame, chase, thermalCol, drawThermal, cumulus, arrowLines, streamlines, drawStreams, glideRing, ringLines });

  /** Kreisflug in der Luftmasse um c=[x,z], Radius R, rate Grad/s (negativ = links), Höhe y0 + climb*t, Wind. */
  function circleFlight(o) {
    const w = o.wind || [0, 0];
    const Pa = t => { const a = ((o.phase || 0) + o.rate * t) * D2R; return [o.c[0] + o.R * Math.cos(a), o.y0 + (o.climb || 0) * t, o.c[1] + o.R * Math.sin(a)]; };
    return { Pa, P: t => add(Pa(t), [w[0] * t, 0, w[1] * t]) };
  }
  /** Flache Scheibe auf dem Gelände (Wolkenschatten, Zonen). */
  function groundDisc(cx, cz, r, col, lift = 2, n = 28) {
    const P = [], Cc = [];
    const pt = (a, f) => { const x = cx + Math.cos(a) * r * f, z = cz + Math.sin(a) * r * f; return [x, G(x, z) + lift, z]; };
    for (let i = 0; i < n; i++) for (const [f0, f1] of [[0, 0.5], [0.5, 1]]) {
      const a0 = i / n * 6.283, a1 = (i + 1) / n * 6.283;
      const q = [pt(a0, f0), pt(a1, f0), pt(a1, f1), pt(a0, f1)];
      P.push(...q[0], ...q[1], ...q[2], ...q[0], ...q[2], ...q[3]); for (let k = 0; k < 6; k++) Cc.push(...col);
    }
    return [P, Cc];
  }
  /** Linie über dem Gelände (Route, Strecke), h m über Grund. */
  function terrainLine(pts, h, col, step = 40) {
    const P = [], Cc = [];
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i], b = pts[i + 1], n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / step));
      for (let k = 0; k < n; k++) {
        const p = (f) => { const x = mix(a[0], b[0], f), z = mix(a[1], b[1], f); return [x, G(x, z) + h, z]; };
        P.push(...p(k / n), ...p((k + 1) / n)); Cc.push(...col, ...col);
      }
    }
    return [P, Cc];
  }
  /** Landefeld-Markierung (weisses T) an [x,z]. */
  function landingT(D, x, z, yaw = 0, s = 1) {
    const y = G(x, z) + 0.15, c = [0.97, 0.97, 0.95];
    D.box(boxM([x, y, z], 6 * s, 0.12, 1 * s, yaw), c); D.box(boxM([x + Math.cos(yaw) * 6 * s, y, z - Math.sin(yaw) * 6 * s], 1 * s, 0.12, 5 * s, yaw), c);
  }
  Object.assign(A.helpers, { circleFlight, groundDisc, terrainLine, landingT });

  /** Aufhängepunkt aus der Hüfte, wenn der Pilot in Richtung f schaut. */
  const hangFromHip = (hip, f, lean) => { const k = kOff(lean); return add(hip, add(scl(f, k[0]), [0, k[1], 0])); };
  /** Hüfthöhe am Boden (Füsse stehen). */
  const hipOnGround = (x, z, p) => G(x, z) + 0.04 + legDrop(p.gait || 0, p.amp || 0, p.phase || 0, p.sit || 0) + 0.06;
  /** Strommasten und Leitung von [x0,z] bis [x1,z], h Höhe der Leiterseile. */
  function drawPowerLine(D, x0, x1, z, h, n = 6) {
    const P = [], Cc = [], tops = [];
    for (let i = 0; i <= n; i++) {
      const x = mix(x0, x1, i / n), y = G(x, z);
      D.box(boxM([x, y + h / 2, z], 0.35, h / 2, 0.35), [0.55, 0.56, 0.58], { spec: 0.2 });
      D.box(boxM([x, y + h, z], 0.25, 0.2, 3.2), [0.5, 0.51, 0.53]);
      tops.push([x, y + h - 0.3, z]);
    }
    for (const dz of [-2.8, 0, 2.8]) for (let i = 0; i < n; i++) {
      const a = add(tops[i], [0, 0, dz]), b = add(tops[i + 1], [0, 0, dz]);
      for (let k = 0; k < 8; k++) { const f0 = k / 8, f1 = (k + 1) / 8, p0 = lerp3(a, b, f0), p1 = lerp3(a, b, f1); p0[1] -= 3 * 4 * f0 * (1 - f0); p1[1] -= 3 * 4 * f1 * (1 - f1); P.push(...p0, ...p1); Cc.push(0.12, 0.12, 0.13, 0.12, 0.12, 0.13); }
    }
    D.lines(P, Cc);
    return tops;
  }
  /** Haus mit Satteldach. */
  function drawHouse(D, x, z, w, d, h, yaw = 0, roof = [0.62, 0.28, 0.2]) {
    const y = G(x, z);
    D.box(boxM([x, y + h / 2, z], w, h / 2, d, yaw), [0.92, 0.89, 0.82], { spec: 0.05 });
    const c = Math.cos(yaw), sn = Math.sin(yaw), Lp = (lx, ly, lz) => [x + c * lx + sn * lz, y + ly, z - sn * lx + c * lz];
    const a = Lp(-w - 0.5, h, -d - 0.6), b = Lp(w + 0.5, h, -d - 0.6), c2 = Lp(w + 0.5, h, d + 0.6), d2 = Lp(-w - 0.5, h, d + 0.6), r1 = Lp(-w - 0.5, h + d * 0.8, 0), r2 = Lp(w + 0.5, h + d * 0.8, 0);
    const P = [...a, ...b, ...r2, ...a, ...r2, ...r1, ...d2, ...r1, ...r2, ...d2, ...r2, ...c2, ...a, ...r1, ...d2, ...b, ...c2, ...r2];
    const nA = nrm(crs(sub(b, a), sub(r1, a))), nB = scl(nrm(crs(sub(c2, d2), sub(r1, d2))), -1);
    const N = [...Array(6).fill(nA).flat(), ...Array(6).fill(nB).flat(), ...Array(6).fill([0, 1, 0]).flat()];
    D.tris(P, Array(18).fill(roof).flat(), { mode: 0, nrm: N });
  }
  /** Rauch aus einem Kamin: zeigt den Wind (Richtung wohin [wx,wz]). */
  function drawSmoke(D, p, wind, t) {
    const B = [];
    for (let i = 0; i < 18; i++) { const f = ((t * 0.25 + i / 18) % 1); B.push([p[0] + wind[0] * f * 14, p[1] + f * 9, p[2] + wind[1] * f * 14, 0.6 + f * 2.2, [0.8, 0.8, 0.82]]); }
    D.cloud(B, { alpha: 0.35, flat: 1 });
  }
  /**
   * Landeanflug als Bahn mit Höhen: pts [[x,y,z]...] (y über Meer), Geschwindigkeit über Grund je Abschnitt,
   * danach Aufsetzen und Auslaufen. Gibt pose(t) für den Schirm und Zeitpunkte zurück.
   */
  function landingFlight(o) {
    const path = pathByLength(o.pts, false), L = path.L, hz = 60, sArr = [0];
    // Bogenlänge bei jedem Stützpunkt (für Geschwindigkeit je Abschnitt)
    const sPts = o.pts.map(q => { let best = 0, bd = 1e9; for (let k = 0; k <= 600; k++) { const ss = k / 600 * L, d = len(sub(path(ss), q)); if (d < bd) { bd = d; best = ss; } } return best; });
    const vAt = s => { if (!o.v) return 9; let k = 0; while (k < sPts.length - 2 && sPts[k + 1] < s) k++; return mix(o.v[k], o.v[k + 1], clamp((s - sPts[k]) / ((sPts[k + 1] - sPts[k]) || 1), 0, 1)); };
    if (o.times && o.times.length !== o.pts.length) throw new Error('landingFlight: times und pts ungleich lang');
    if (o.times) {                                                           // Zeit je Stützpunkt vorgegeben
      const T = o.times, tEnd = T[T.length - 1], raw = [];
      for (let k = 0; k <= Math.ceil(tEnd * hz); k++) { const tt = k / hz; let j = 0; while (j < T.length - 2 && T[j + 1] < tt) j++; raw.push(mix(sPts[j], sPts[j + 1], clamp((tt - T[j]) / ((T[j + 1] - T[j]) || 1), 0, 1))); }
      const w = Math.round(hz * 0.6);                                        // weich: gleitender Mittelwert
      for (let k = 1; k < raw.length; k++) { let a = 0, n = 0; for (let q = Math.max(0, k - w); q <= Math.min(raw.length - 1, k + w); q++) { a += raw[q]; n++; } sArr.push(k > raw.length - w - 1 ? raw[k] : a / n); }
      for (let k = 1; k < sArr.length; k++) sArr[k] = Math.max(sArr[k], sArr[k - 1]);
      sArr[sArr.length - 1] = L;
    } else { let s = 0, i = 0; while (s < L && i < 60 * 200) { s += vAt(s) / hz; sArr.push(Math.min(s, L)); i++; } }
    const tTouch = (sArr.length - 1) / hz;
    const sOf = t => { const f = clamp(t * hz, 0, sArr.length - 1), j = Math.floor(f), k = Math.min(sArr.length - 1, j + 1); return mix(sArr[j], sArr[k], f - j); };
    const vReal = o.vReal || 9, Preal = tau => path(clamp(tau * vReal, 0, L));
    const end = path(L), pre = path(L - 3), fEnd = nrm([end[0] - pre[0], 0, end[2] - pre[2]]);
    function pose(t, extra = {}) {
      if (t < tTouch) {
        const sNow = sOf(t), fr = frameOnPath(Preal, sNow / vReal, { h: 0.3 });
        const toGo = (L - sNow) / vReal;                                       // Sekunden bis zum Aufsetzen
        const flare = sstep(2.2, 0.6, toGo), stand = sstep(9, 4, toGo);
        fr.o = path(sNow);
        if (toGo < 3) { const k = sstep(3, 0, toGo); fr.o[1] = Math.max(fr.o[1], G(fr.o[0], fr.o[2]) + 0.98 + 0 * k); }
        return { X: fr, ground: toGo < 2, w: { theta: 2 - 4 * pulse(1.6, 1.2, 0.5, 0.1, toGo) + 10 * flare, brake: mix(o.brake ?? 0.1, 1, flare), ...(extra.w || {}) },
          p: { sit: 1 - stand, lean: mix(-12, 6, stand), head: 4, ...(extra.p || {}) }, toGo };
      }
      const tt = t - tTouch, run = 4.2 * (1 - Math.exp(-tt / 0.8)) * 0.8 + 0.4 * tt * 0;
      const gait = 0.55 * Math.exp(-tt / 0.7), phase = tt * 7;
      const pg = { gait, amp: 0.35 * gait, phase, sit: 0 };
      const hp = add(end, scl(fEnd, run)); const hip = [hp[0], hipOnGround(hp[0], hp[2], pg), hp[2]];
      const lean = 6 - 10 * sstep(0.4, 1.4, tt);
      const fr = frameFrom(hangFromHip(hip, fEnd, lean), yawOf(fEnd));
      const back = o.wingBack ?? 1;
      return { X: fr, ground: true, w: { theta: mix(10, 97 * back, sstep(0.5, 3.2, tt)), lay: sstep(2.6, 3.6, tt) * back, infl: mix(1, 0.3, sstep(1, 3.4, tt)), brake: 1, lag: 6 * sstep(1, 3, tt) },
        p: { ...pg, lean, head: 0, hb: 1 }, toGo: -tt };
    }
    return { path, L, tTouch, pose, sOf, sPts, tAt: ss => { let k = 0; while (k < sArr.length - 1 && sArr[k] < ss) k++; return k / hz; } };
  }
  Object.assign(A.helpers, { hangFromHip, hipOnGround, drawPowerLine, drawHouse, drawSmoke, landingFlight });

  /** Boot auf dem See (Rumpf, Kabine, Kielwasser). */
  function drawBoat(D, x, z, yaw, t, wake = true) {
    const y = FLOOR - 1.6, c = Math.cos(yaw), sn = Math.sin(yaw), L = (lx, lz) => [x + c * lx + sn * lz, y, z - sn * lx + c * lz];
    D.box(boxM(L(0, 0), 3.2, 0.5, 1.1, yaw), [0.92, 0.3, 0.18], { spec: 0.3 });
    D.box(boxM(add(L(3.0, 0), [0, 0.1, 0]), 0.8, 0.4, 0.6, yaw), [0.92, 0.3, 0.18], { spec: 0.3 });
    D.box(boxM(add(L(-0.6, 0), [0, 0.9, 0]), 1.0, 0.45, 0.8, yaw), [0.95, 0.95, 0.93], { spec: 0.4 });
    if (wake) { const P = [], Cc = []; for (let k = 0; k < 12; k++) { const f = k / 12, a = L(-3.5 - f * 40, -1 - f * 9), b = L(-3.5 - f * 40, 1 + f * 9); a[1] = b[1] = FLOOR - 1.9; const w = (1 - f) * 0.5; P.push(...a, ...L(-3.5 - (f + 0.08) * 40, -1 - (f + 0.08) * 9), ...b, ...L(-3.5 - (f + 0.08) * 40, 1 + (f + 0.08) * 9)); for (let q = 0; q < 4; q++) Cc.push(w, w, w); } P.forEach((v, i) => { if (i % 3 === 1) P[i] = FLOOR - 1.9; }); D.lines(P, Cc, { add: true }); }
  }
  /** Ringe auf dem Wasser (Aufsetzen). */
  function drawRipples(D, x, z, t0, t) {
    if (t < t0) return; const P = [], Cc = [];
    for (let r = 0; r < 3; r++) { const rr = (t - t0) * 2.2 - r * 1.5; if (rr <= 0) continue; const a = Math.max(0, 1 - rr / 12) * 0.8; for (let k = 0; k < 36; k++) { const a0 = k / 36 * 6.283, a1 = (k + 1) / 36 * 6.283; P.push(x + Math.cos(a0) * rr, FLOOR - 1.9, z + Math.sin(a0) * rr, x + Math.cos(a1) * rr, FLOOR - 1.9, z + Math.sin(a1) * rr); Cc.push(a, a, a, a, a, a); } }
    D.lines(P, Cc, { add: true });
  }
  /** Turbulenz: weiches Rauschen für Nicken und Rollen. */
  const turb = (t, k = 1) => (Math.sin(t * 2.3) * 0.6 + Math.sin(t * 5.1 + 1.3) * 0.3 + Math.sin(t * 8.7 + 0.4) * 0.15) * k;
  Object.assign(A.helpers, { drawBoat, drawRipples, turb });

  /* ================= Start und Landung ================= */

  // Vorwärtsstart: Ablauf gerechnet mit einer gedämpften Schwingung des Schirms (Aufziehen, Vorschiessen, Bremsen)
  def('start', {
    dur: 17, still: 7,
    steps: [
      { t: 0, h: 'Startcheck', p: 'Gurte zu, Retter, Kappe und Leinen frei, Wind und Luftraum prüfen.' },
      { t: 2.6, h: 'Aufziehen', p: 'A-Gurte in der Hand, Oberkörper vor, gleichmässig losgehen. Die Arme folgen dem Schirm.' },
      { t: 5.3, h: 'Kontrollieren', p: 'Kontrollblick nach oben: Kappe offen, über dir, Leinen frei. Vorschiessen kurz bremsen.' },
      { t: 7.7, h: 'Entscheiden', p: 'Stimmt alles? Nur dann weiter. Sonst abbrechen.' },
      { t: 8.5, h: 'Beschleunigen', p: 'Kräftig laufen, bis du abhebst. Erst in der Luft ins Gurtzeug setzen.' },
      { t: 12.6, h: 'In der Luft', p: 'Sitzen, Bremsen leicht, vom Hang weg fliegen.' },
    ],
    setup(env) {
      env.glider();
      const T_END = 17, hz = 120, n = Math.ceil(T_END * hz) + 1, tl = [], dt = 1 / hz;
      let x = -1.2, y = null, airborne = false, tLift = 0, phase = 0, th = 97, om = 0, vPrev = 0;
      const speed = t => {
        if (t < 2.6) return 0;
        if (t < 6.0) return mix(0, 1.15, sstep(2.6, 3.4, t));
        if (t < 8.5) return mix(1.15, 0.75, sstep(5.9, 6.7, t));
        if (t < 11.6) return mix(0.75, 5.6, sstep(8.4, 11.3, t));
        return mix(5.6, 7.4, sstep(11.6, 13.6, t));
      };
      for (let i = 0; i < n; i++) {
        const t = i / hz, v = speed(t), acc = (v - vPrev) / dt; vPrev = v;
        x += v * dt;
        const gH = G(x, 0) + 0.93;
        if (!airborne && t > 10.4 && v > 4.4) { const yn = (y ?? gH) - 0.11 * v * dt; if (yn > G(x, 0) + 0.96) { airborne = true; tLift = t; } }
        if (airborne) y = Math.max(G(x, 0) + 0.96, y - 0.115 * v * dt * sstep(tLift, tLift + 1.2, t) - 0.02 * v * dt); else y = gH;
        const gait = airborne ? 0 : clamp(v / 5.2, 0, 1), steps = mix(1.7, 2.9, gait);
        phase += dt * (v < 0.05 ? 0 : Math.PI * steps);
        const amp = Math.asin(clamp(v / steps / 2 / 0.86, 0, 0.75));
        let target = 97, wn = 2.0, zeta = 0.5;
        const brake = 0.34 * pulse(5.75, 6.05, 6.7, 7.5, t) + 0.1 * pulse(7.2, 8, 9.2, 10.6, t) + 0.1 * sstep(12.6, 13.6, t);
        if (t >= 2.65) target = airborne ? 2.5 : (t < 8.5 ? 0 : 3.5);
        if (t >= 2.65 && t < 5.2) wn = mix(0.8, 1.6, sstep(2.65, 4.4, t));
        zeta += brake * 1.6;
        let alp = wn * wn * (target - th) - 2 * zeta * wn * om;
        if (th > 84 && t > 2.65) alp -= 4 * om;
        alp += clamp(acc, -3, 3) * 2.4;
        if (airborne && t - tLift < dt * 1.5) om += 9;
        om += alp * dt; th += om * dt; if (th > 97) { th = 97; if (om > 0) om = 0; }
        const pull = sstep(2.6, 3.0, t) * (1 - sstep(5.4, 6.3, t));
        const sit = airborne ? sstep(tLift + 0.7, tLift + 2.6, t) : 0;
        const lean = mix(4 + 22 * pull + 10 * pulse(5.9, 6.3, 7.4, 8.4, t) + 22 * sstep(8.5, 9.8, t) * (airborne ? 1 - sstep(tLift, tLift + 1.4, t) : 1), -12, sit);
        const head = -40 * pulse(5.95, 6.35, 7.1, 7.7, t) + (t < 2.4 ? -14 * Math.sin(t * 1.25) ** 2 : 0) + 8 * sit;
        const kick = airborne ? (1 - sit) * 0.7 : 0;
        tl.push({ t, x, y, theta: th, lay: 1 - sstep(2.75, 4.3, t), infl: mix(0.16, 1, sstep(2.85, 5.0, t)), lag: 17 * Math.sin(Math.PI * clamp((t - 2.7) / 3.5, 0, 1)) ** 1.4,
          brake, sit, lean, head, gait: Math.max(gait, kick), amp: airborne ? 0.5 * (1 - sit) : amp, phase, pull, hb: sstep(5.85, 6.45, t),
          roll: 5 * Math.sin(Math.PI * clamp((t - 3.6) / 3.6, 0, 1)) ** 2 * (t < 7.2 ? 1 : 0), airborne });
      }
      smoothKeys(tl, ['lean', 'head', 'gait', 'amp', 'hb', 'sit', 'brake', 'pull', 'roll']);
      const S = sampler(tl, hz);
      let cur = null;
      return {
        timeline: tl, hz,
        pose(t) {
          const s = cur = S(t);
          const hipG = G(s.x, 0) + 0.04 + legDrop(s.gait, s.amp, s.phase, s.sit) + 0.06;
          const hip = [s.x, s.airborne ? Math.max(s.y, hipG) : hipG, 0];
          return [{ X: ID_FRAME(add(hip, kOff(s.lean))), ground: true,
            w: { theta: s.theta, lay: s.lay, infl: s.infl, brake: s.brake, lag: s.lag, roll: s.roll * D2R },
            p: { lean: s.lean, head: s.head, gait: s.gait, amp: s.amp, phase: s.phase, sit: s.sit, hb: s.hb } }];
        },
        cam(t, c) {
          const s = cur, hip = c.g[0].hip;
          return { az: mix(128, 96, sstep(1, 8, t)) - mix(0, 8, sstep(11, 16, t)), el: mix(8, 14, sstep(3, 9, t)) + 6 * sstep(11.5, 16, t),
            dist: mix(12.5, 16.5, sstep(2.5, 7, t)) + 14 * sstep(11, 16.5, t),
            tgt: add(hip, [1.6 - 1.2 * s.lay - 1.6 * (c.wide - 1) * s.lay + 9 * sstep(11.5, 16, t), mix(2.2, 3.4, 1 - s.lay) - 4 * sstep(11.5, 16, t), 0]),
            minH: 1.6 };
        },
        drawOpaque(D, t) { windsock(D, [-4.5, G(-4.5, -6), -6], 180, 0.35, t); },
      };
    },
  });
  // Rückwärtsstart: Gesicht zum Schirm, aufziehen, kontrollieren, ausdrehen, loslaufen
  def('start-rueckwaerts', {
    dur: 18, still: 7,
    steps: [
      { t: 0, h: 'Einhängen', p: 'Gesicht zum Schirm, Tragegurte gekreuzt. Wie du kreuzt, bestimmt die Seite, auf die du ausdrehst.' },
      { t: 2.4, h: 'Aufziehen', p: 'Mit den A-Gurten und einem Schritt zum Schirm hin aufziehen. Bei Wind dosiert, damit er dich nicht mitzieht.' },
      { t: 5.6, h: 'Kontrollieren', p: 'Schirm über dir stabilisieren, Kappe und Leinen prüfen. Du siehst ihn die ganze Zeit.' },
      { t: 8.6, h: 'Ausdrehen', p: 'Auf die richtige Seite ausdrehen, die Bremsen bleiben in der Hand.' },
      { t: 10.4, h: 'Loslaufen', p: 'Kräftig laufen und abheben. Falsch ausgedreht, Gurte verdreht? Dann abbrechen.' },
    ],
    setup(env) {
      const H = A.helpers;
      env.glider();
      const hz = 120, n = 18 * hz + 1, tl = [], dt = 1 / hz;
      let x = -0.6, th = 97, om = 0, phase = 0, y = null, air = false, tLift = 0;
      const vx = t => (t < 2.4 ? 0 : t < 3.6 ? -0.9 * pulse(2.4, 2.8, 3.2, 3.6, t) : t < 8.6 ? 0.35 * pulse(4.6, 5.2, 6.2, 7, t) : t < 10.4 ? 0 : mix(0, 6.8, sstep(10.4, 13.2, t)));
      for (let i = 0; i < n; i++) {
        const t = i / hz, v = vx(t);
        x += v * dt;
        let target = 97, wn = 2.2, z = 0.55;
        if (t > 2.45) { target = air ? 2.5 : t > 10.4 ? 4 : 0; wn = mix(1.1, 2.1, sstep(2.45, 4.2, t)); }
        const brake = 0.3 * pulse(4.4, 4.8, 5.8, 6.8, t) + 0.12 * pulse(6.8, 7.4, 9.6, 10.4, t);
        z += brake * 1.6;
        let alp = wn * wn * (target - th) - 2 * z * wn * om; if (th > 84 && t > 2.45) alp -= 3 * om;
        om += alp * dt; th += om * dt; if (th > 97) { th = 97; if (om > 0) om = 0; }
        const gH = G(x, 0) + 0.93;
        if (!air && t > 12.6 && v > 4.6) { air = true; tLift = t; y = gH; }
        if (air) y = Math.max(G(x, 0) + 0.96, y - 0.12 * v * dt * sstep(tLift, tLift + 1, t) - 0.02 * v * dt);
        const turned = sstep(8.6, 10.2, t);                                    // 0 Gesicht zum Schirm, 1 Blick ins Tal
        const gait = air ? 0 : clamp(Math.abs(v) / 5.2, 0, 1), steps = mix(1.7, 2.9, gait);
        phase += dt * (Math.abs(v) < 0.05 ? 0 : Math.PI * steps);
        const amp = Math.asin(clamp(Math.abs(v) / steps / 2 / 0.86, 0, 0.75));
        const sit = air ? sstep(tLift + 0.6, tLift + 2.4, t) : 0;
        const lean = mix(mix(-18 * pulse(2.4, 2.8, 4.4, 5.6, t) - 4, 22 * sstep(10.4, 11.4, t) * (air ? 1 - sstep(tLift, tLift + 1.2, t) : 1) + 6, turned), -12, sit);
        tl.push({ t, x, y: y ?? gH, air, theta: th, lay: 1 - sstep(2.55, 4.0, t), infl: mix(0.16, 1, sstep(2.6, 4.6, t)), lag: 14 * Math.sin(Math.PI * clamp((t - 2.5) / 3.2, 0, 1)) ** 1.4,
          brake, turned, gait, amp, phase, sit, lean, head: -26 * (1 - turned) * sstep(2.6, 3.5, t) + 8 * sit, hb: sstep(4.2, 4.8, t) });
      }
      H.smoothKeys(tl, ['lean', 'head', 'gait', 'amp', 'hb', 'sit', 'brake', 'turned']);
      const S = H.sampler(tl, hz);
      let cur;
      return {
        pose(t) {
          const s = cur = S(t);
          const yaw = mix(180, 360, s.turned), f = [Math.cos(yaw * D2R), 0, Math.sin(yaw * D2R)];
          const hipG = H.hipOnGround(s.x, 0, s), hip = [s.x, s.air ? Math.max(s.y, hipG) : hipG, 0];
          const X = frameFrom(H.hangFromHip(hip, f, s.lean), yaw);
          return [{ X, ground: true, w: { theta: s.theta, lay: s.lay, infl: s.infl, brake: s.brake, lag: s.lag, twist: (1 - s.turned) * Math.PI },
            p: { lean: s.lean, head: s.head, gait: s.gait, amp: s.amp, phase: s.phase, sit: s.sit, hb: s.hb } }];
        },
        cam(t, c) {
          const g = c.g[0];
          return { tgt: add(g.hip, [1 + 8 * sstep(12, 17, t), 2.4 - 3 * sstep(12, 17, t), 0]), az: mix(150, 110, sstep(1, 9, t)) - 15 * sstep(11, 17, t), el: mix(9, 13, sstep(3, 9, t)) + 5 * sstep(12, 17, t), dist: mix(13, 15.5, sstep(2, 6, t)) + 13 * sstep(11.5, 17, t), minH: 1.6 };
        },
        drawOpaque(D, t) { H.windsock(D, [-4.5, G(-4.5, -6), -6], 180, 0.7, t); },
        labels(D, t) {
          const g = D.glider(0);
          if (t < 2.4) D.label(add(g.hip, [0, 1.3, 0]), 'Gurte gekreuzt', 'info');
          if (t > 8.7 && t < 10.3) D.label(add(g.hip, [0, 1.4, 0]), 'ausdrehen', 'info');
        },
      };
    },
  });

  // Landevolte: Positionsraum, Gegenanflug, Queranflug, Endanflug, Abfangen (Wind aus Osten = +x)
  def('landevolte', {
    dur: 44, still: 30, focus: [1150, 600],
    steps: [
      { t: 0, h: 'Positionsraum', p: 'Am Rand des Landeplatzes Höhe abbauen, mit Achten statt Kreisen. Windsack und andere Piloten anschauen. (Zeitraffer)' },
      { t: 9, h: 'Gegenanflug', p: 'Mit dem Wind am Feld entlang. Hier entscheidest du, wann du eindrehst.' },
      { t: 20.5, h: 'Queranflug', p: 'Quer zum Wind. Höhe korrigieren: früher oder später eindrehen.' },
      { t: 25, h: 'Endanflug', p: 'Gegen den Wind, gerade und mit Fahrt. Hände eher oben. Aufrichten, Beine bereit.' },
      { t: 38.3, h: 'Abfangen', p: 'Kurz über dem Boden die Bremsen zügig ganz durchziehen, auf den Füssen landen, weiterlaufen.' },
    ],
    trees: [[960, 470, 15, 6, 1], [985, 462, 13, 5, 1], [1400, 640, 14, 6, 1], [880, 760, 16, 7, 1], [1330, 470, 12, 5, 1]],
    setup(env) {
      const H = A.helpers;
      env.glider();
      const F = FIELD, Y = FLOOR, C8 = [1300, 700], a = 55, pts = [];
      for (let k = 0; k <= 16; k++) { const th = k / 16 * 2 * Math.PI; pts.push([C8[0] + a * Math.sin(th) * 0.9, Y + 150 - k * 3.2, C8[1] + a * Math.sin(th) * Math.cos(th)]); }
      const v = pts.map(() => 30);
      pts.push([1330, Y + 92, 690], [1180, Y + 70, 692], [1020, Y + 50, 690], [965, Y + 38, 672], [948, Y + 26, 622], [968, Y + 17, 575], [1010, Y + 11, 560], [1060, Y + 5, 560], [1100, Y + 1.05, 560]);
      const times = pts.slice(0, 17).map((_, k) => k * 9 / 16); times.push(10, 14, 18.5, 20.5, 22.5, 25, 29.5, 35, 40);
      const lf = H.landingFlight({ pts, times, vReal: 9.5, brake: 0.05 });
      const marks = [[[1300, Y + 160, 700], 'Positionsraum', 0, 9], [[1180, Y + 82, 692], 'Gegenanflug', 9, 20.5], [[950, Y + 40, 640], 'Queranflug', 20.5, 25], [[1030, Y + 20, 560], 'Endanflug', 25, 40]];
      return {
        pose(t) { const st = lf.pose(t); st.scale = mix(3, 1, sstep(26, 31, t)); return [st]; },
        cam(t, c) {
          const g = c.g[0];
          const far = { tgt: [1150, Y + 55, 640], az: 72 - t * 0.3, el: 16, dist: 430 };
          const near = { tgt: add(g.hang, [6, 2, 0]), az: azFor([1, 0, 0], 125), el: 9, dist: 32 };
          const k = sstep(27, 32, t);
          return { tgt: lerp3(far.tgt, near.tgt, k), az: mix(far.az, near.az, k), el: mix(far.el, near.el, k), dist: mix(far.dist, near.dist, k), minH: 2 };
        },
        drawOpaque(D, t) { H.windsock(D, [F.x + 40, G(F.x + 40, F.z + 70), F.z + 70], 180, 0.45, t); },
        drawTrans(D, t) {
          const P = [], Cc = []; let prev = null;
          for (let k = 0; k <= 160; k++) { const q = lf.path(k / 160 * lf.L); if (prev && k % 2) { P.push(...prev, ...q); Cc.push(1, 1, 1, 1, 1, 1); } prev = q; }
          D.lines(P, Cc, { alpha: 0.85 });
          for (const [q, txt, a, b] of marks) if (t < 30 || t > a) D.label(q, txt, t >= a && t < b ? 'info' : '');
          const Pw = [], Cw = []; const wa = [1260, Y + 12, 450]; H.arrowLines(Pw, Cw, wa, add(wa, [-60, 0, 0]), [0.5, 0.75, 1]); D.lines(Pw, Cw, { add: true }); D.label(add(wa, [-30, 8, 0]), 'Wind', 'info');
        },
      };
    },
  });

  // Aussenlandung: Feld früh wählen, Masten und Kabel suchen, Wind lesen, Volte, nicht ins Lee
  def('aussenlandung', {
    dur: 44, still: 6, focus: [1150, 600],
    steps: [
      { t: 0, h: 'Früh wählen', p: 'In guter Höhe ein grosses, ebenes, freies Feld aussuchen. Lieber gross und etwas weiter weg als klein und nah.' },
      { t: 5, h: 'Masten suchen', p: 'Wo Masten stehen, hängen Kabel, auch wenn du sie nicht siehst. Viele sind auf keiner Karte.' },
      { t: 10, h: 'Wind lesen', p: 'Rauch, Fahnen, Wellen, Gras, Bäume und die Drift deines Schirms zeigen den Wind.' },
      { t: 16, h: 'Volte fliegen', p: 'Auch ohne Tafel eine normale Volte. Endanflug gegen den Wind, gerade, mit Fahrt.' },
      { t: 33, h: 'Nicht ins Lee', p: 'Nicht direkt hinter Bäumen oder Häusern landen: dort drehen Rotoren. Danach den Schirm ohne Schaden zusammenlegen.' },
    ],
    trees: (() => { const a = []; for (let i = 0; i < 14; i++) a.push([1290 + (i % 2) * 8, 480 + i * 11, 15 + (i % 3) * 2, 6, 1, (i % 4) / 4]); return a; })(),
    setup(env) {
      const H = A.helpers;
      env.glider();
      const Y = FLOOR, pts = [];
      pts.push([800, Y + 190, 300], [950, Y + 170, 420], [1100, Y + 150, 560], [1230, Y + 135, 640], [1250, Y + 120, 720], [1160, Y + 100, 760]);
      pts.push([1060, Y + 80, 700], [1250, Y + 62, 690], [1265, Y + 48, 680], [1230, Y + 40, 690], [1080, Y + 30, 690], [1000, Y + 22, 660], [990, Y + 16, 600], [1010, Y + 9, 565], [1060, Y + 3.5, 560], [1095, Y + 1.05, 560]);
      const times = [0, 3, 6, 9, 11.5, 14, 16.5, 20, 21.5, 23, 26, 28.5, 30.5, 33, 37, 40];
      const lf = H.landingFlight({ pts, times, vReal: 9.5, brake: 0.05 });
      return {
        pose(t) { const st = lf.pose(t); st.scale = mix(3, 1, sstep(28, 33, t)); return [st]; },
        cam(t, c) {
          const g = c.g[0];
          const far = { tgt: [1150, Y + 30, 620], az: 100 - t * 0.5, el: 32, dist: 380 };
          const near = { tgt: add(g.hang, [6, 2, 0]), az: azFor([1, 0, 0], 120), el: 9, dist: 34 };
          const k = sstep(29, 34, t);
          return { tgt: lerp3(far.tgt, near.tgt, k), az: mix(far.az, near.az, k), el: mix(far.el, near.el, k), dist: mix(far.dist, near.dist, k), minH: 2 };
        },
        drawOpaque(D, t) {
          H.drawPowerLine(D, CABLE.x0, CABLE.x1, CABLE.z, CABLE.h);
          H.drawHouse(D, 1420, 520, 9, 6, 6, 0.3); H.drawHouse(D, 1440, 545, 5, 4, 4, 0.3, [0.45, 0.32, 0.25]);
        },
        drawTrans(D, t) {
          H.drawSmoke(D, [1418, G(1420, 520) + 11, 518], [-1, 0], t);
          if (t > 4 && t < 16) { D.label([(CABLE.x0 + CABLE.x1) / 2, G(1200, CABLE.z) + CABLE.h + 8, CABLE.z], 'Masten = Kabel', 'warn'); }
          if (t > 10 && t < 17) D.label([1418, G(1420, 520) + 22, 518], 'Rauch zeigt den Wind', 'info');
          if (t < 7) D.label([FIELD.x, G(FIELD.x, FIELD.z) + 10, FIELD.z], 'gross, eben, gemäht', 'ok');
          if (t > 32) D.label([1300, G(1300, 560) + 22, 560], 'Lee hinter den Bäumen', 'warn');
        },
      };
    },
  });

  // Toplanding: anschauen, Anflug gegen den Wind mit Fahrt, Abbruch, landen und Schirm sofort herunterholen
  def('toplanding', {
    dur: 49, still: 38,
    steps: [
      { t: 0, h: 'Anschauen', p: 'Vor der Kante im Aufwind fliegen und den Platz oben anschauen: Hindernisse, Leute, Schirme am Boden.' },
      { t: 3, h: 'Anflug gegen den Wind', p: 'Mit genug Höhe und Fahrt über die Kante. Je weiter hinter der Kante, desto eher kommt Lee.' },
      { t: 10, h: 'Abbruch, wenn es nicht passt', p: 'Zu hoch oder zu weit hinten? Rechtzeitig zurück über die Kante ins Freie und neu anfliegen.' },
      { t: 31, h: 'Zweiter Anflug', p: 'Knapp hinter der Kante, gegen den Wind, mit Fahrt.' },
      { t: 44, h: 'Landen und sichern', p: 'Kurz abfangen, Schirm sofort herunterholen, damit er dich nicht zurück in die Luft zieht.' },
    ],
    setup(env) {
      const H = A.helpers;
      env.glider(); env.glider({ type: env.wingType({ colors: 'gelb' }) });
      const pts = [[45, 20, 0], [18, 26, -10], [-14, 22, 4], [-32, 18, 18], [-40, 16, 2], [-28, 14, -10], [-8, 13, -6], [20, 8, 0], [50, 5, 25], [70, 8, 0], [50, 14, -25], [20, 17, -14],
        [-6, 14, 4], [-24, 9, 8], [-30, 6, -2], [-20, 4, -3], [-9, 2.4, -1.5], [-2, 2.05, -1]];
      const times = [0, 3.5, 7, 9.5, 12, 14.5, 17, 20, 23.5, 26, 28.5, 31.5, 35, 37.5, 39.5, 41.5, 43.5, 45.5];
      // Höhen: Startplatz liegt bei y ~ 0; über der Kante kurz absenken (Bahn liegt über Grund)
      const ptsA = pts.map(p => [p[0], G(p[0], p[2]) + p[1], p[2]]);
      ptsA[ptsA.length - 1][1] = G(-2, -1) + 1.05;
      const lf = H.landingFlight({ pts: ptsA, times, vReal: 8, brake: 0.15 });
      return {
        pose(t) {
          const st = lf.pose(t);
          // Ein zweiter Schirm liegt am Startplatz bereit (Rücksicht auf Startende)
          const hip2 = [-10, H.hipOnGround(-10, -8, {}), -8];
          const st2 = { X: frameFrom(H.hangFromHip(hip2, [1, 0, 0], 4), 0), ground: true, w: { theta: 97, lay: 1, infl: 0.16 }, p: { sit: 0, lean: 4, head: -10, hb: 0 } };
          return [st, st2];
        },
        cam(t, c) {
          const g = c.g[0];
          return { tgt: lerp3([0, 8, 0], g.hang, 0.6), az: 70 + 12 * Math.sin(t / 9), el: 13, dist: 62 - 30 * sstep(40, 45, t), minH: 2 };
        },
        drawOpaque(D, t) { H.windsock(D, [-4.5, G(-4.5, -6), -6], 180, 0.7, t); },
        drawTrans(D, t) {
          // Wind über die Kante: ruhig davor, schneller an der Kante, verwirbelt weiter hinten
          const P = [], Cc = [];
          for (let i = 0; i < 70; i++) {
            const z = (hash(i, 3) - 0.5) * 60, h0 = 1 + hash(i, 4) * 22, f = (t * 0.45 + hash(i, 6)) % 1, x = mix(90, -60, f);
            const y = G(x, z) + h0 * (x < 10 ? 0.75 : 1) + (x < -22 ? Math.sin(t * 3 + i) * 1.6 : 0);
            const sp = x < 15 && x > -10 ? 1.4 : 1, L = 5 * sp, a = Math.sin(Math.PI * f) * 0.8, c = x < -22 ? [1, 0.55, 0.45] : [0.55, 0.8, 1];
            const y2 = G(x + L, z) + h0 * (x + L < 10 ? 0.75 : 1);
            P.push(x + L, y2, z, x, y, z); Cc.push(0, 0, 0, c[0] * a, c[1] * a, c[2] * a);
          }
          D.lines(P, Cc, { add: true });
          if (t > 3 && t < 31) D.label([-45, G(-45, 0) + 14, 0], 'weiter hinten: Lee', 'warn');
          if (t > 9.5 && t < 16) D.label(add(D.glider(0).hang, [0, 6, 0]), 'zu hoch, zu weit hinten: abbrechen', 'warn');
          if (t < 5) D.label([-10, G(-10, -8) + 3, -8], 'Startende: Rücksicht', 'info');
        },
      };
    },
  });

  /* ================= Sicherheit und Notfälle ================= */
  const AIR_Y = FLOOR + 170;                                                 // Flughöhe über dem Talboden

  // Klapper und aktives Fliegen
  def('klapper', {
    dur: 26, still: 9.5, focus: [1150, 560],
    steps: [
      { t: 0, h: 'Aktiv fliegen', p: 'Bremsen leicht angezogen, den Druck spüren. Nickt der Schirm vor: anbremsen, nickt er zurück: freigeben.' },
      { t: 4.5, h: 'Druck lässt nach', p: 'Links wird der Druck weniger: dort kurz und entschlossen nachbremsen, dann wieder freigeben.' },
      { t: 8, h: 'Seitenklapper: Richtung halten', p: 'Gewicht auf die offene Seite, offene Seite dosiert anbremsen, nicht überbremsen. Weg vom Hang.' },
      { t: 12, h: 'Öffnen', p: 'Meist öffnet er von selbst. Sonst auf der geklappten Seite mit einem langen, ruhigen Zug pumpen.' },
      { t: 16.5, h: 'Frontklapper', p: 'Die Vorderkante klappt unter. Der Schirm öffnet meist von selbst und schiesst vor: kurz und symmetrisch anbremsen.' },
    ],
    setup(env) {
      const H = A.helpers;
      env.glider();
      const fold = t => 0.48 * pulse(8, 8.25, 12.6, 14, t), front = t => 0.85 * pulse(16.6, 16.8, 18.2, 19.2, t);
      const turn = t => -16 * fold(t) / 0.48 * (1 - 0.65 * sstep(8.3, 9.3, t)) + 4 * turb(t * 0.7, 0.3);
      const fl = H.simFlight({ dur: 26, start: [900, AIR_Y, 520], yaw: 0, v: t => 10 - 2 * front(t), turn, sink: t => 1.2 + 1.5 * fold(t) + 4 * front(t) });
      return {
        pose(t) {
          const fr = H.flightFrame(fl, t, { bankAdd: -8 * fold(t) / 0.48 });
          const tb = turb(t) * (1 - sstep(7.5, 8, t)) * 1.0, react = turb(t - 0.35);
          const soft = 0.35 * pulse(4.6, 4.9, 5.6, 6.2, t);                    // links lässt der Druck nach
          const correctL = 0.45 * pulse(5.0, 5.2, 5.8, 6.3, t);
          const pump = 0.75 * Math.max(0, Math.sin((t - 12.2) * 2.4)) * pulse(12.2, 12.4, 14.4, 14.8, t);
          const fr2 = front(t), surge = pulse(19, 19.4, 20.2, 21.2, t);
          const theta = 2 + 3 * tb + 9 * fr2 - 14 * surge;
          return [{ X: fr, w: { theta, roll: 0.02 * tb, fold: fold(t), foldSide: -1, front: fr2, defl: soft, deflSide: -1, flutter: 0.4 * fold(t) + 0.5 * fr2 + 0.2 * soft,
            brakeL: 0.22 + 0.06 * react + correctL + pump, brakeR: 0.22 - 0.05 * react + 0.25 * fold(t) / 0.48 + 0.45 * surge + 0 }, p: { head: 6 - 20 * pulse(8.2, 8.5, 9.5, 10, t) } }];
        },
        cam(t, c) { const g = c.g[0]; return { tgt: add(g.hang, [0, 4, 0]), az: azFor([1, 0, 0], 150 - t * 2), el: 10, dist: 24, minH: 3 }; },
        labels(D, t) {
          const p = D.glider(0).hang;
          if (t > 4.6 && t < 6.4) D.label(add(p, [0, -2.2, 0]), 'links weniger Druck: nachbremsen', 'info');
          if (t > 8.2 && t < 12) D.label(add(p, [0, -2.2, 0]), 'Richtung halten, nicht überbremsen', 'warn');
          if (t > 12.2 && t < 14.8) D.label(add(p, [0, -2.2, 0]), 'langer, ruhiger Pumpzug', 'info');
          if (t > 19 && t < 21.5) D.label(add(p, [0, -2.2, 0]), 'schiesst vor: kurz anbremsen', 'info');
        },
      };
    },
  });

  // Strömungsabriss und Trudeln: erkennen (Ablauf zum Verstehen, geflogen nur im Sicherheitstraining)
  def('stall', {
    dur: 30, still: 4, focus: [1380, -260],
    steps: [
      { t: 0, h: 'Nur im Sicherheitstraining', p: 'Über Wasser, mit Fluglehrer am Funk und Rettungsboot. Hier lernst du die Anzeichen zu erkennen.' },
      { t: 3, h: 'Sackflug', p: 'Schirm offen, fliegt kaum vorwärts, sinkt senkrecht. Es wird leise. Hände ganz hoch, nie in Bodennähe anbremsen.' },
      { t: 11, h: 'Trudeln', p: 'Eine Seite zu stark gebremst: Sie reisst ab und fliegt rückwärts, der Schirm dreht schnell. Sofort freigeben.' },
      { t: 19, h: 'Full Stall', p: 'Beide Bremsen ganz gezogen: die Kappe fällt hinter dich. Das Ausleiten ist anspruchsvoll und wird nur im Kurs geübt.' },
      { t: 26, h: 'Vorschiessen abfangen', p: 'Nach jedem Abriss schiesst der Schirm vor: dosiert abfangen. Klappt nichts mehr und die Höhe wird knapp: Notschirm.' },
    ],
    setup(env) {
      const H = A.helpers;
      env.glider();
      const Y0 = FLOOR + 260;
      const sack = t => pulse(3.5, 4.5, 8.2, 8.8, t), spin = t => pulse(11.4, 12, 15.4, 15.8, t), full = t => pulse(19.4, 20, 24.6, 25.2, t);
      const v = t => 10 - 7.5 * sack(t) - 3 * spin(t) - 9.5 * full(t);
      const turn = t => -150 * spin(t);
      const fl = H.simFlight({ dur: 30, start: [1150, Y0, -300], yaw: 0, v, turn, sink: t => 1.2 + 3.2 * sack(t) + 5 * spin(t) + 7 * full(t) });
      return {
        pose(t) {
          const sk = sack(t), sp = spin(t), fu = full(t);
          const fr = H.flightFrame(fl, t, { k: 1 - 0.85 * Math.max(sp, fu), bankAdd: 25 * sp });
          const surge = pulse(8.8, 9.2, 10, 10.8, t) + pulse(15.8, 16.1, 16.8, 17.6, t) + pulse(25.2, 25.5, 26.4, 27.4, t);
          const theta = 2 + 10 * sk + 6 * sp + 48 * fu * (1 - 0.65 * sstep(21, 22.5, t)) - 18 * surge;
          return [{ X: fr, w: { theta, infl: 1 - 0.55 * fu, squeeze: 0.5 * fu, lag: -18 * fu, flutter: 0.15 * sk + 0.6 * sp + 1 * fu, defl: 0.9 * sp, deflSide: -1,
            brakeL: 0.15 + 0.35 * sk * (t < 4.6 ? 1 : 0) + 0.9 * sp * (t < 12.6 ? 1 : 0.2) + 1 * fu + 0.5 * surge, brakeR: 0.15 + 0.35 * sk * (t < 4.6 ? 1 : 0) + 0.15 * sp + 1 * fu + 0.5 * surge, twist: 0.25 * sp },
            p: { head: 6 + 30 * fu } }];
        },
        cam(t, c) { const g = c.g[0]; return { tgt: add(g.hang, [0, 4, 0]), az: 100 + t * 3, el: 8, dist: 28, minH: 3 }; },
        drawOpaque(D, t) { H.drawBoat(D, 1300 + t * 1.5, -230, 0.3, t); },
        labels(D, t) {
          const p = D.glider(0).hang;
          if (t > 4 && t < 8.5) D.label(add(p, [0, -2.2, 0]), 'leise, sinkt senkrecht', 'warn');
          if (t > 12 && t < 15.6) D.label(add(p, [0, -2.2, 0]), 'dreht schnell: freigeben', 'warn');
          if (t > 20 && t < 25) D.label(add(p, [0, -2.2, 0]), 'Kappe hinter dir: nur im Kurs', 'warn');
          if (t < 4) D.label([1300, FLOOR + 4, -230], 'Rettungsboot', 'info');
        },
      };
    },
  });

  // Abstiegshilfen: Ohren, B-Stall, Steilspirale sauber ausleiten
  def('abstieg', {
    dur: 36, still: 4, focus: [1150, 300],
    steps: [
      { t: 0, h: 'Ohren anlegen', p: 'Die äusseren A-Leinen einklappen. Er sinkt mehr und fliegt weiter vorwärts. Mit Beschleuniger auch gegen Wind.' },
      { t: 9, h: 'B-Stall', p: 'Beide B-Gurte herunterziehen: senkrecht sinken ohne Vorwärtsfahrt. Zügig und symmetrisch freigeben. Handbuch lesen.' },
      { t: 17, h: 'Steilspirale einleiten', p: 'Innere Bremse schrittweise, Gewicht nach innen. Nicht zu schnell steiler werden.' },
      { t: 24, h: 'Kontrolliert drehen', p: 'Sinken über 10 m/s, hohe Fliehkraft. Schwindel nimmt schnell zu.' },
      { t: 28, h: 'Ausleiten', p: 'Gewicht zur Mitte, innere Bremse langsam freigeben, über mehrere Runden. Nicht abrupt, sonst schiesst er hoch.' },
    ],
    setup(env) {
      const H = A.helpers;
      env.glider();
      const Y0 = FLOOR + 520, ears = t => pulse(1, 2, 7, 8, t), bst = t => pulse(10, 10.8, 14.2, 14.8, t);
      const spiral = t => sstep(17.5, 23.5, t) * (1 - sstep(28.5, 34, t));
      const v = t => 10 + 1.5 * ears(t) - 9 * bst(t) + 7 * spiral(t);
      const turn = t => -(20 + 110 * spiral(t)) * sstep(17, 18, t) * (1 - sstep(34, 35.5, t));
      const fl = H.simFlight({ dur: 36, start: [700, Y0, 200], yaw: 10, v, turn, sink: t => 1.2 + 1.8 * ears(t) + 6.5 * bst(t) + 12 * spiral(t) ** 1.5 });
      return {
        pose(t) {
          const fr = H.flightFrame(fl, t);
          const e = ears(t), b = bst(t), sp = spiral(t), surge = pulse(14.8, 15.2, 15.9, 16.6, t) + 0.8 * pulse(33.5, 34, 34.8, 35.6, t);
          const hands = e > 0.05 ? {} : {};
          return [{ X: fr, w: { theta: 2 + 6 * b - 12 * surge, ears: e, bst: b, brakeL: 0.15 + (0.15 + 0.35 * sp) * sstep(17, 18, t) * (1 - sstep(30, 34, t)), brakeR: 0.12 + 0.3 * surge, flutter: 0.4 * b + 0.1 * e },
            p: { speed: 0.6 * e, head: 6 - 15 * sp, ...hands } }];
        },
        cam(t, c) { const g = c.g[0], sp = spiral(t); return { tgt: add(g.hang, [0, 3, 0]), az: 120 + t * 1.5, el: 8 + 14 * sp, dist: 26 + 20 * sp, minH: 3 }; },
        labels(D, t) {
          const g = D.glider(0), p = g.hang, w = (fl.P(t + 0.2)[1] - fl.P(t - 0.2)[1]) / 0.4;
          if (t > 1.5) D.label(add(p, [0, -2.2, 0]), `${w.toFixed(1)} m/s`, w < -8 ? 'warn' : '');
        },
      };
    },
  });

  // Notschirm: schauen, greifen und ziehen, werfen, Hauptschirm einholen, landen und abrollen
  def('notschirm', {
    dur: 28, still: 9, focus: [1150, 560],
    steps: [
      { t: 0, h: 'Wann ziehen', p: 'Nach einer Kollision, bei einem Schirm, der sich nicht kontrollieren lässt, oder tief in Not. Nicht zu lange warten.' },
      { t: 3, h: 'Schauen', p: 'Zum Griff schauen. Im Stress findet die Hand ihn sonst nicht.' },
      { t: 4.4, h: 'Greifen, ziehen, werfen', p: 'Griff fest packen, Container mit einer klaren Bewegung öffnen, kräftig in den freien Luftraum werfen, loslassen.' },
      { t: 8.5, h: 'Hauptschirm einholen', p: 'Hintere Gurte kräftig und tief ziehen, damit die beiden Schirme nicht gegeneinander arbeiten.' },
      { t: 15, h: 'Landen', p: 'Aufrecht hängen, Füsse und Beine zusammen, Knie leicht gebeugt. Nie stehend landen, immer abrollen.' },
    ],
    setup(env) {
      const H = A.helpers;
      env.glider({ reserve: true });
      const Y0 = FLOOR + 112, cx = 1100, cz = 540;
      const tOpen = 6.6;
      // vor dem Wurf: Verhänger, schnelle Drehung; danach senkrecht am Retter
      const spinPos = t => { const a = t * 2.4; return [cx + Math.cos(a) * 6, Y0 - t * 9, cz + Math.sin(a) * 6]; };
      const hangY = t => { const y6 = spinPos(tOpen)[1]; const dt = t - tOpen; return Math.max(FLOOR + 1.0, y6 - (dt < 1.5 ? 9 * dt - 2 * dt * dt : 10.5 + 5.4 * (dt - 1.5))); };
      const tLand = (() => { for (let t = tOpen; t < 60; t += 0.01) if (hangY(t) <= FLOOR + 1.0001) return t; return 40; })();
      return {
        pose(t) {
          const before = t < tOpen + 0.6;
          let st;
          const look = pulse(3, 3.3, 4.4, 4.8, t), grab = sstep(4.4, 4.9, t), throwA = pulse(4.9, 5.2, 5.6, 6, t);
          if (before) {
            const P = spinPos(t), yaw = -t * 2.4 / D2R * 0.9 + 90;
            st = { X: frameFrom(P, yaw, -35, 0), w: { theta: 8, fold: 0.42, foldSide: -1, foldChord: 0.7, flutter: 0.8, brakeL: 0.2, brakeR: 0.2 }, p: { head: 6 + 45 * look } };
          } else {
            const P = spinPos(tOpen), y = hangY(t), sway = Math.sin((t - tOpen) * 1.7) * 6 * Math.exp(-(t - tOpen) / 4);
            const landed = t > tLand, roll = landed ? sstep(tLand, tLand + 0.8, t) : 0;
            const o = [P[0] + (t - tOpen) * 0.6, y, P[2]];
            st = { X: frameFrom(o, 30, sway - 80 * roll, 0), ground: true, w: { theta: 60 + 25 * sstep(8.5, 11, t), infl: mix(0.8, 0.12, sstep(8.5, 10.5, t)), squeeze: 0.65 * sstep(8.5, 11, t), flutter: 1, lag: 25, brake: 0.6 * sstep(8.5, 10, t) },
              p: { head: 0, speed: 0, sit: mix(0.5, 0.1, sstep(12, 15, t)), lean: mix(-12, 0, sstep(12, 15, t)) } };
          }
          // rechte Hand: zum Griff, ziehen, werfen
          const hb = { handR: null };
          if (t > 4.2 && t < 6.4) st.p.handR = lerp3(lerp3([0.3, -0.05, 0.34], [0.12, -0.5, 0.26], grab), [0.6, 0.4, 0.9], throwA);
          if (t > 8.5) { const k = sstep(8.5, 9.5, t); st.p.handL = lerp3([0.0, 0.1, -0.4], [0.1, -0.55, -0.3], k); st.p.handR = lerp3([0.0, 0.1, 0.4], [0.1, -0.55, 0.3], k); }
          // Retter: Paket fliegt, Kappe öffnet sich über dem Piloten
          if (t > 4.9) {
            const shoulders = add(st.X.o, [0, 0.4, 0]);
            const f = sstep(4.9, tOpen, t), side = add(shoulders, [3 * f + 1, 2 + 4 * f, 2 * f + 0.5]);
            const above = add(shoulders, [0.8, 7.6, 0.3]);
            const apex = lerp3(side, above, sstep(5.8, tOpen + 0.6, t));
            const down = t > tLand ? sstep(tLand + 0.3, tLand + 3.5, t) : 0;
            st.res = { apex: add(apex, [3 * down, -6.5 * down, 1 * down]), o: sstep(5.6, tOpen + 0.5, t) * (1 + 0.04 * Math.sin(t * 3)) * (1 - 0.75 * down) };
          }
          return [st];
        },
        cam(t, c) { const g = c.g[0]; return { tgt: add(g.hang, [0, 3, 0]), az: 140 + t * 2, el: 10, dist: 22, minH: 2 }; },
        labels(D, t) {
          const g = D.glider(0);
          if (t > 3 && t < 4.6) D.label(add(g.grip, [0, 0.6, 0]), 'Griff', 'warn');
          if (t > 15 && t < 22) D.label(add(g.hip, [0, -1.6, 0]), 'Beine zusammen, abrollen', 'info');
        },
      };
    },
  });

  // Sicherheitstraining über dem See
  def('siv', {
    dur: 26, still: 9, focus: [1380, -260],
    steps: [
      { t: 0, h: 'Über dem See', p: 'Ein Sicherheitstrainer SHV führt dich am Funk, das Rettungsboot ist bereit, du trägst eine Schwimmweste.' },
      { t: 6, h: 'Pendeln kennenlernen', p: 'Hohe Wingover und starkes Vorschiessen: du lernst, wie dein Schirm um Längs- und Querachse pendelt.' },
      { t: 14, h: 'Klapper und Abstiegshilfen', p: 'Front- und Seitenklapper, Ohren, B-Stall, Steilspirale: vom Einfachen zum Schwierigen.' },
      { t: 20, h: 'Kein Freipass', p: 'Was du über Wasser fliegst, übst du nicht allein über Land. Fähigkeiten regelmässig auffrischen.' },
    ],
    setup(env) {
      const H = A.helpers;
      env.glider({ type: env.wingType({ colors: 'lila' }) });
      const Y0 = FLOOR + 330, wo = t => pulse(6, 7, 13, 14, t), fc = t => 0.6 * pulse(15, 15.2, 16.4, 17.4, t);
      const turn = t => 70 * Math.sin((t - 6) * 1.25) * wo(t) - 10 * pulse(18, 18.5, 26, 27, t);
      const fl = H.simFlight({ dur: 26, start: [1100, Y0, -260], yaw: 0, v: t => 10 + 2 * wo(t) * Math.abs(Math.sin((t - 6) * 1.25)), turn, sink: t => 1.3 + 1.5 * wo(t) + 3 * fc(t) });
      return {
        pose(t) {
          const fr = H.flightFrame(fl, t, { k: 1.4 });
          const s1 = Math.sin((t - 6) * 1.25) * wo(t), surge = pulse(17.4, 17.7, 18.2, 19, t);
          return [{ X: fr, w: { theta: 2 + 6 * fc(t) - 12 * surge, front: fc(t), flutter: 0.6 * fc(t), brakeL: 0.15 + 0.45 * Math.max(0, -s1) + 0.4 * surge, brakeR: 0.15 + 0.45 * Math.max(0, s1) + 0.4 * surge }, p: { head: 6 } }];
        },
        cam(t, c) { const g = c.g[0]; return { tgt: lerp3(g.hang, [1300, FLOOR, -230], 0.15 * (1 - sstep(4, 7, t))), az: 80 + t * 2, el: mix(14, 8, sstep(3, 7, t)), dist: mix(80, 30, sstep(2, 7, t)), minH: 3 }; },
        drawOpaque(D, t) { const bx = 1250 + t * 3, bz = -250; H.drawBoat(D, bx, bz, 0.05, t); },
        labels(D, t) {
          const g = D.glider(0);
          if (t < 6) { D.label([1250 + t * 3, FLOOR + 5, -250], 'Rettungsboot', 'info'); D.label(add(g.hang, [0, -2.2, 0]), 'Funk: Trainer führt dich', 'info'); }
          if (t > 6 && t < 14) D.label(add(g.hang, [0, -2.2, 0]), 'Wingover', '');
          if (t > 15 && t < 18) D.label(add(g.hang, [0, -2.2, 0]), 'Frontklapper', '');
        },
      };
    },
  });

  // Baum- und Wasserlandung
  def('baum-wasser', {
    dur: 30, still: 10, focus: [1150, 560],
    steps: [
      { t: 0, h: 'Baum unvermeidlich?', p: 'Gegen den Wind und langsam in die Krone fliegen, nicht seitlich an den Stamm. Beine zusammen, Gesicht schützen.' },
      { t: 7.5, h: 'Festhalten und warten', p: 'Sofort sicheren Halt am Stamm oder an einem dicken Ast. Nicht ungesichert hinunterklettern. Rega 1414 oder 112.' },
      { t: 15, h: 'Wasserlandung', p: 'Früh einen Landeplatz an Land suchen. Für eine Seeüberquerung genug Höhe einplanen.' },
      { t: 22, h: 'Weg vom Schirm', p: 'Im Wasser sofort weg vom Schirm und von den Leinen. Sie können dich unter Wasser ziehen.' },
    ],
    trees: [[1240, 470, 22, 9, 1, 0.3], [1262, 485, 18, 7, 1, 0.6]],
    setup(env) {
      const H = A.helpers;
      env.glider();
      const tx = 1240, tz = 470, top = G(tx, tz) + 22;
      const tHit = 6.5;
      const appr = H.simFlight({ dur: 8, start: [tx - 60, top + 9, tz], yaw: 0, v: () => 7.5, sink: t => 1.1 + 0.3 * sstep(4, 6, t) });
      const lx = 1380, lz = -230, tW = 21;
      const water = H.simFlight({ dur: 8, start: [lx - 70, FLOOR + 10, lz], yaw: 0, v: () => 8.5, sink: () => 1.25 });
      return {
        pose(t) {
          if (t < 15) {
            if (t < tHit) {
              const fr = H.flightFrame(appr, t), prot = sstep(4.6, 5.6, t);
              const st = { X: fr, w: { theta: 2 + 8 * prot, brake: 0.25 + 0.4 * prot }, p: { sit: 1 - 0.8 * prot, lean: mix(-12, 4, prot), head: 6 } };
              if (prot > 0.3) { st.p.handL = [0.25, 0.95, -0.12]; st.p.handR = [0.25, 0.95, 0.12]; }
              return [st];
            }
            const hit = appr.P(tHit), k = sstep(tHit, tHit + 1.2, t), o = lerp3(hit, [tx - 3.5, top - 6, tz + 0.5], k), sw = Math.sin((t - tHit) * 3) * 6 * Math.exp(-(t - tHit));
            const hold = sstep(7.6, 8.6, t);
            const st = { X: frameFrom(o, 0, sw, 0), noShadow: true, w: { theta: mix(10, 40, k), infl: mix(1, 0.35, k), squeeze: 0.25 * k, lag: 20 * k, flutter: 0.5 * k, brake: 0.3 }, p: { sit: 0.3, lean: 0, head: 10 } };
            st.p.handR = lerp3([0.25, 0.95, 0.12], [0.6, 0.7, 0.6], hold); st.p.handL = lerp3([0.25, 0.95, -0.12], [0.55, 0.6, 0.45], hold);
            return [st];
          }
          const tt = t - 15 + 0.5, w0 = tW - 15 + 0.5;
          if (tt < w0) { const fr = H.flightFrame(water, tt); return [{ X: fr, w: { theta: 2, brake: 0.2 }, p: { sit: 1 - 0.6 * sstep(w0 - 2, w0, tt), lean: -12 } }]; }
          const hit = water.P(w0), dt = tt - w0, sink = Math.min(1, dt / 0.6);
          const o = add([hit[0] + dt * 1.2, FLOOR - 2 + 0.6, hit[2]], [0, 0, 0]);
          const awayZ = sstep(1.5, 5, dt) * 3.5;
          return [{ X: frameFrom(add(o, [-dt * 0.4, 0, awayZ]), 0, 0, 0), noShadow: true, noLines: false, w: { theta: mix(10, 85, sstep(0, 2.5, dt)), lay: sstep(1.6, 3, dt) * 0.85, layY: -0.55, infl: mix(1, 0.2, sstep(0.5, 3, dt)), flutter: 0.3 },
            p: { sit: 0.4, lean: 10, head: 6, handL: [0.5, 0.2, -0.5], handR: [0.5, 0.2, 0.5] } }];
        },
        cam(t, c) {
          const g = c.g[0];
          if (t < 15) return { tgt: add(g.hang, [4 * (1 - sstep(6, 8, t)), 0, 0]), az: 115 - t * 1.5, el: 10, dist: 26 - 6 * sstep(6, 9, t), minH: 2 };
          return { tgt: add(g.hang, [2, 0, 0]), az: 110 + t, el: 12, dist: 26, minH: 2 };
        },
        drawTrans(D, t) {
          if (t > 15) H.drawRipples(D, 1380 - 70 + 8.5 * (tW - 15 + 0.5 - 0.5) * 0 + 8.5 * (tW - 15 + 0.5), -230, tW, t);
        },
        labels(D, t) {
          const g = D.glider(0);
          if (t > 4.8 && t < 6.6) D.label(add(g.hang, [0, 3, 0]), 'Beine zusammen, Gesicht schützen', 'info');
          if (t > 8 && t < 15) D.label(add(g.hang, [0, 3, 0]), 'festhalten, Hilfe rufen: 1414', 'warn');
          if (t > 22) D.label(add(g.hang, [0, 2.5, 0]), 'weg von Schirm und Leinen', 'warn');
        },
      };
    },
  });

  /* ================= Acro und Manöver (Ablauf zum Verstehen; gelernt wird nur im Kurs über Wasser) ================= */
  const ACRO_Y = FLOOR + 380, LK = [1180, -250];
  const acroBoat = (D, t) => A.helpers.drawBoat(D, 1330 + t * 1.2, -215, 2.6, t);
  const COURSE = 'Nur im Kurs über Wasser, mit Fluglehrer am Funk, Rettungsboot und Schwimmweste.';
  /** Lage um einen Drehpunkt C: Pilot auf Radius rp, Leinen um b Grad nach innen geneigt, Drehwinkel phi (Grad). */
  function pivotFrame(C, phiDeg, rp, bDeg, fwdSign = 1) {
    const ph = phiDeg * D2R, rr = [Math.cos(ph), 0, Math.sin(ph)], tt = [-Math.sin(ph) * fwdSign, 0, Math.cos(ph) * fwdSign], b = bDeg * D2R;
    const u = nrm(add(scl(rr, -Math.sin(b)), [0, Math.cos(b), 0])), f = nrm(sub(tt, scl(u, dot(tt, u))));
    return { o: add(C, scl(rr, rp)), f, u, r: crs(f, u) };
  }

  def('wingover', {
    dur: 26, still: 13, focus: [1300, -250],
    steps: [
      { t: 0, h: 'Pendeln', p: 'Mit Gewicht und Bremse leicht hin und her pendeln, den Rhythmus spüren. Hohe Wingover nur im Sicherheitstraining.' },
      { t: 6, h: 'Steigern', p: 'Jede Seite etwas stärker, immer im Takt des Schirms.' },
      { t: 11, h: 'Äusseren Flügel stützen', p: 'Oben im Pendel den äusseren Flügel mit der äusseren Bremse stützen, sonst entlastet er und klappt gross ein.' },
      { t: 18, h: 'Auspendeln', p: 'Langsam kleiner werden lassen, nicht abrupt stoppen. Nie in Geländenähe üben.' },
    ],
    setup(env) {
      const H = A.helpers;
      env.glider();
      const amp = t => mix(18, 95, sstep(1, 13, t)) * (1 - sstep(17, 24, t)) + 8;
      const om = 2 * Math.PI / 3.4, turn = t => amp(t) * Math.sin(om * t);
      const fl = H.simFlight({ dur: 26, start: [1050, ACRO_Y, -260], yaw: 0, v: t => 10.5 + 2 * Math.abs(Math.sin(om * t)) * sstep(4, 12, t), turn, sink: t => 1.2 + 1.8 * sstep(6, 13, t) * Math.cos(om * t * 2) ** 2 });
      return {
        pose(t) {
          const fr = H.flightFrame(fl, t, { h: 0.2 }), sgn = Math.sin(om * t), lead = Math.sin(om * t + 0.6);
          const inner = 0.12 + 0.55 * Math.max(0, lead) * sstep(0, 4, t), outer = 0.12 + 0.55 * Math.max(0, -lead) * sstep(0, 4, t);
          const support = 0.35 * sstep(10, 12, t) * (1 - sstep(17, 20, t)) * Math.max(0, Math.cos(om * t)) ** 2;
          return [{ X: fr, w: { theta: 2 - 6 * Math.cos(om * t * 2) * sstep(6, 13, t) * (1 - sstep(18, 24, t)), brakeL: sgn < 0 ? inner : outer + support, brakeR: sgn > 0 ? inner : outer + support, roll: 0.06 * sgn * sstep(6, 13, t) }, p: {} }];
        },
        cam(t, c) { const g = c.g[0]; return { tgt: add(g.hang, [0, 4, 0]), az: azFor(nrm(sub(c.g[0].hang, add(c.g[0].hang, [-1, 0, 0]))), 180) - 0, el: 6, dist: 34, minH: 3 }; },
        drawOpaque: acroBoat,
        labels(D, t) {
          const p = D.glider(0).hang;
          if (t < 6) D.label(add(p, [0, -2.2, 0]), 'kleine Pendel: Rhythmus', '');
          if (t > 11 && t < 17.5 && Math.cos(2 * Math.PI / 3.4 * t) ** 2 > 0.6) D.label(add(p, [0, -2.2, 0]), 'oben: äusseren Flügel stützen', 'info');
        },
      };
    },
  });

  def('fullstall', {
    dur: 26, still: 11, focus: [1300, -250],
    steps: [
      { t: 0, h: 'Nur im Kurs', p: COURSE },
      { t: 3, h: 'Einleiten', p: 'Beide Bremsen zügig und symmetrisch ganz durchziehen und halten. Die Kappe fällt hinter dich.' },
      { t: 7.5, h: 'Stabilisieren', p: 'Ruhig sitzen, Bremsen ruhig halten, bis die Kappe über dir rückwärts fliegt.' },
      { t: 14, h: 'Ausleiten', p: 'Symmetrisch und kontrolliert freigeben, wenn die Kappe über dir ist.' },
      { t: 15.5, h: 'Vorschiessen abfangen', p: 'Der Schirm schiesst vor: mit der richtigen Bremsmenge abfangen, nicht zu früh, nicht zu spät.' },
    ],
    setup(env) {
      const H = A.helpers;
      env.glider({ type: env.wingType({ colors: 'gelb', cells: 46, span: 10.2, c0: 2.5 }) });
      const fall = t => pulse(3.2, 4.0, 7.2, 8.4, t), back = t => pulse(7.2, 8.6, 14, 14.4, t), surge = t => pulse(14.3, 14.8, 15.6, 16.8, t);
      const fl = H.simFlight({ dur: 26, start: [1050, ACRO_Y, -260], yaw: 0, v: t => 10 - 10 * Math.max(fall(t), back(t)) - 2.5 * back(t) + 3 * surge(t), sink: t => 1.2 + 6 * fall(t) + 3.8 * back(t) - 1 * surge(t) });
      return {
        pose(t) {
          const fa = fall(t), bk = back(t), su = surge(t);
          const fr = H.flightFrame(fl, t, { k: 1 - 0.8 * Math.max(fa, bk) });
          const wob = Math.sin(t * 3.1) * 4 * bk;
          return [{ X: fr, w: { theta: 2 + 62 * fa * (1 - 0.7 * sstep(5.2, 7, t)) + 10 * bk + wob - 34 * su, infl: 1 - 0.5 * fa - 0.12 * bk, squeeze: 0.55 * fa + 0.18 * bk, lag: -22 * fa - 8 * bk, flutter: 1 * fa + 0.35 * bk,
            brake: 0.12 + 0.88 * sstep(3, 3.6, t) * (1 - sstep(14, 14.5, t)) + 0.5 * pulse(15.2, 15.5, 16, 16.8, t) }, p: { head: 6 + 30 * Math.max(fa, bk) } }];
        },
        cam(t, c) { const g = c.g[0]; return { tgt: add(g.hang, [0, 3.5, 0]), az: 115 + t * 1.2, el: 6, dist: 26, minH: 3 }; },
        drawOpaque: acroBoat,
        labels(D, t) {
          const p = D.glider(0).hang;
          if (t > 4 && t < 7.5) D.label(add(p, [0, -2.2, 0]), 'Kappe fällt zurück', 'warn');
          if (t > 8.6 && t < 14) D.label(add(p, [0, -2.2, 0]), 'Rückwärtsflug, Bremsen ruhig', 'info');
          if (t > 15 && t < 17) D.label(add(p, [0, -2.2, 0]), 'schiesst vor: abfangen', 'info');
        },
      };
    },
  });

  def('heli', {
    dur: 24, still: 11, focus: [1300, -250],
    steps: [
      { t: 0, h: 'Grundlage', p: 'Full Stall und ruhiges Rückwärtsfliegen. ' + COURSE },
      { t: 5, h: 'Einleiten', p: 'Aus dem Rückwärtsflug wird die flache Drehung mit einseitig etwas mehr Bremse eingeleitet.' },
      { t: 9, h: 'Halten', p: 'Mit sehr feinem Bremsen die flache Drehung halten. Körper ruhig und zentral.' },
      { t: 17, h: 'Ausleiten', p: 'Im richtigen Moment beide Bremsen kontrolliert freigeben und das Vorschiessen abfangen.' },
    ],
    setup(env) {
      const H = A.helpers;
      env.glider({ type: env.wingType({ colors: 'gelb', cells: 46, span: 10.2, c0: 2.5 }) });
      const back = t => pulse(1, 2.4, 17.2, 17.8, t), spinR = t => sstep(5, 8.5, t) * (1 - sstep(16.8, 17.6, t));
      let yaw = 0; const yawT = []; for (let i = 0; i <= 24 * 60; i++) { yawT.push(yaw); yaw += -150 * spinR(i / 60) / 60; }
      const yawAt = t => yawT[Math.min(yawT.length - 1, Math.max(0, Math.round(t * 60)))];
      const C0 = [1050, ACRO_Y, -260];
      const yc = t => C0[1] - 1.3 * t - 3 * Math.max(0, t - 1) * (back(t) > 0 ? 1 : 0.4);
      return {
        pose(t) {
          const bk = back(t), sp = spinR(t), su = pulse(17.6, 18, 18.8, 19.8, t);
          const fwdV = mix(10, -1.5, bk), dist = t < 1 ? fwdV * t : 10 + (t - 1) * mix(10, -1, bk);
          const X = frameFrom([C0[0] + Math.min(t, 1) * 10 + (t > 17.8 ? (t - 17.8) * 10 : 0), yc(t), C0[2]], yawAt(t), 0, 0);
          return [{ X, w: { theta: 2 + 10 * bk - 32 * su, infl: 1 - 0.1 * bk, squeeze: 0.15 * bk, lag: -6 * bk + 10 * sp, flutter: 0.3 * bk, twist: 0.12 * sp * Math.sin(t * 2),
            brakeL: 0.12 + 0.8 * bk + 0.18 * sp + 0.4 * su, brakeR: 0.12 + 0.8 * bk - 0.1 * sp + 0.4 * su }, p: { head: 10 + 25 * bk } }];
        },
        cam(t, c) { const g = c.g[0]; return { tgt: add(g.hang, [0, 4.5, 0]), az: 110, el: 18, dist: 24, minH: 3 }; },
        drawOpaque: acroBoat,
        labels(D, t) { const p = D.glider(0).hang; if (t > 9 && t < 16.5) D.label(add(p, [0, -2.2, 0]), 'flach drehen, fein bremsen', 'info'); },
      };
    },
  });

  def('sat', {
    dur: 22, still: 11, focus: [1300, -250],
    steps: [
      { t: 0, h: 'Grundlage: Spirale', p: 'Eine saubere, kontrollierte Spirale. ' + COURSE },
      { t: 6, h: 'Übergang', p: 'Unter Anleitung wird die Drehachse zwischen dich und die Kappe verschoben.' },
      { t: 9, h: 'Halten', p: 'Ein Flügel fliegt vorwärts, der andere rückwärts, du schwingst seitlich mit. Mit Gewicht und Bremse stabil halten.' },
      { t: 16.5, h: 'Ausleiten', p: 'Kontrolliert ausleiten und das Vorschiessen abfangen.' },
    ],
    setup(env) {
      const H = A.helpers;
      env.glider({ type: env.wingType({ colors: 'gelb', cells: 46, span: 10.2, c0: 2.5 }) });
      const sat = t => sstep(6, 9, t) * (1 - sstep(16.5, 18.5, t));
      const spiral = H.simFlight({ dur: 22, start: [1050, ACRO_Y, -260], yaw: 0, v: t => 10 + 4 * sstep(1, 5, t), turn: t => -95 * sstep(0.5, 4, t) * (1 - sstep(17.5, 19.5, t)), sink: t => 1.2 + 7 * sstep(1, 5, t) * (1 - sstep(17.5, 20, t)) });
      let phi = 0; const phT = []; for (let i = 0; i <= 22 * 60; i++) { phT.push(phi); phi += -mix(95, 170, sat(i / 60)) / 60; }
      return {
        pose(t) {
          const k = sat(t), fs = H.flightFrame(spiral, t);
          if (k < 0.01) return [{ X: fs, w: { theta: 2, brakeL: 0.15 + 0.5 * sstep(0.5, 4, t) * (1 - sstep(17.5, 19.5, t)), brakeR: 0.12 }, p: {} }];
          const C = add(spiral.P(t), [0, 0, 0]), ph = phT[Math.round(t * 60)];
          const pf = pivotFrame(C, ph, 4.5, 58, -1);
          // weich zwischen Spirale und SAT mischen
          const o = lerp3(fs.o, pf.o, k), u = nrm(lerp3(fs.u, pf.u, k)), f0 = lerp3(fs.f, pf.f, k), f = nrm(sub(f0, scl(u, dot(f0, u))));
          return [{ X: { o, f, u, r: crs(f, u) }, w: { theta: 2 + 6 * k, lag: 14 * k, roll: -0.25 * k, brakeL: 0.15 + 0.55 * k, brakeR: 0.15, flutter: 0.2 * k }, p: { head: 10 } }];
        },
        cam(t, c) { const g = c.g[0]; return { tgt: add(g.hang, [0, 4, 0]), az: 100, el: 10, dist: 32, minH: 3 }; },
        drawOpaque: acroBoat,
        labels(D, t) { const p = D.glider(0).hang; if (t > 9 && t < 16) D.label(add(p, [0, -2.2, 0]), 'Achse zwischen dir und der Kappe', 'info'); },
      };
    },
  });

  def('asy-spirale', {
    dur: 20, still: 10, focus: [1300, -250],
    steps: [
      { t: 0, h: 'Was sie ist', p: 'Eine Spirale, in der der Schirm stark über dich hinaus pendelt. ' + COURSE },
      { t: 6, h: 'Sehr viel Energie', p: 'Grosse Fliehkräfte, Schwindel und Orientierungsverlust sind möglich. Der Schirm kann in die Leinen fallen.' },
      { t: 14, h: 'Material und Weg', p: 'Acro-Schirm, Acro-Gurtzeug mit meist zwei Rettern, SAT und Spirale sicher beherrschen, viel Höhe über Wasser.' },
    ],
    setup(env) {
      const H = A.helpers;
      env.glider({ type: env.wingType({ colors: 'gelb', cells: 46, span: 10.2, c0: 2.5 }) });
      const k = t => sstep(4, 7, t) * (1 - sstep(15, 17.5, t));
      const spiral = H.simFlight({ dur: 20, start: [1050, ACRO_Y, -260], yaw: 0, v: t => 10 + 5 * sstep(1, 4, t), turn: t => -100 * sstep(0.5, 3.5, t) * (1 - sstep(16.5, 18.5, t)), sink: t => 1.2 + 8 * sstep(1, 4, t) * (1 - sstep(16.5, 19, t)) });
      return {
        pose(t) {
          const fs = H.flightFrame(spiral, t), kk = k(t), sw = Math.sin(t * 2 * Math.PI / 3.6);
          const extra = kk * (35 + 40 * Math.max(0, sw));                   // pendelt über den Piloten hinaus
          const u = nrm(rotAx(fs.u, fs.f, -extra * D2R)), f = fs.f;
          return [{ X: { o: fs.o, f, u, r: crs(f, u) }, w: { theta: 2 - 8 * kk * sw, brakeL: 0.15 + 0.5 * sstep(0.5, 3.5, t) + 0.3 * kk * Math.max(0, -sw), brakeR: 0.12, flutter: 0.15 * kk }, p: { head: 10 } }];
        },
        cam(t, c) { const g = c.g[0]; return { tgt: add(g.hang, [0, 3, 0]), az: 95, el: 12, dist: 36, minH: 3 }; },
        drawOpaque: acroBoat,
        labels(D, t) { const p = D.glider(0).hang; if (t > 6 && t < 14) D.label(add(p, [0, -2.2, 0]), 'pendelt über dich hinaus', 'warn'); },
      };
    },
  });

  def('tumbling', {
    dur: 20, still: 10, focus: [1300, -250],
    steps: [
      { t: 0, h: 'Nur für Profis', p: 'Eines der anspruchsvollsten und gefährlichsten Manöver. ' + COURSE },
      { t: 5, h: 'Überschlag', p: 'Der Schirm dreht ganz über dich hinweg, die Leinen werden kurz schlaff.' },
      { t: 12, h: 'Warum so gefährlich', p: 'Fällst du in Leinen oder Kappe, fliegt der Schirm nicht mehr: dann bleibt nur der Notschirm. Lasten beim Einfangen sind sehr hoch.' },
      { t: 16, h: 'Der Weg dahin', p: 'Die Trickmap der Swiss Acro League Stufe für Stufe, über Jahre, mit spezialisierten Acro-Trainern.' },
    ],
    setup(env) {
      const H = A.helpers;
      env.glider({ type: env.wingType({ colors: 'gelb', cells: 46, span: 10.2, c0: 2.5 }) });
      // Vorbereitung als asymmetrische Spirale, dann zwei Überschläge um die Querachse, dann Ausleiten
      const tum = t => sstep(5, 5.6, t) * (1 - sstep(11.4, 12, t));
      let a = 0; const aT = []; for (let i = 0; i <= 20 * 60; i++) { aT.push(a); a += 300 * tum(i / 60) / 60; }
      const C0 = [1050, ACRO_Y, -260];
      const pre = H.simFlight({ dur: 20, start: C0, yaw: 0, v: () => 12, turn: t => -90 * sstep(0.5, 3, t) * (1 - sstep(4.6, 5.2, t)), sink: t => 1.2 + 7 * sstep(0.5, 3, t) });
      return {
        pose(t) {
          const k = tum(t), fs = H.flightFrame(pre, Math.min(t, 5.2));
          if (t < 5.2 || t > 12.5) {
            const tt = t > 12.5 ? t - 12.5 : 0, o = t > 12.5 ? add(pre.P(5.2), [fs.f[0] * 10 * tt, -18 - 1.5 * tt, fs.f[2] * 10 * tt]) : fs.o;
            const su = pulse(12.5, 12.8, 13.4, 14.4, t);
            return [{ X: { ...fs, o }, w: { theta: 2 - 30 * su, brake: 0.12 + 0.5 * pulse(13.2, 13.5, 14, 14.8, t), flutter: 0.4 * su }, p: {} }];
          }
          const ang = aT[Math.round(t * 60)] * D2R, P5 = pre.P(5.2), C = add(P5, [0, 3.8 - (t - 5.2) * 2.6, 0]);
          const fwd0 = nrm([fs.f[0], 0, fs.f[2]]), lat = nrm(crs(fwd0, [0, 1, 0]));
          const u = rotAx([0, 1, 0], lat, -ang), f = rotAx(fwd0, lat, -ang);
          const o = sub(C, scl(u, 3.8));
          return [{ X: { o, f, u, r: crs(f, u) }, noShadow: true, w: { theta: 2 + 14 * Math.sin(ang), infl: 1 - 0.25 * Math.max(0, Math.cos(ang - Math.PI)) * k, flutter: 0.6 * k, brake: 0.25 }, p: { head: 15, sit: 1 } }];
        },
        cam(t, c) { const g = c.g[0]; return { tgt: add(g.hang, [0, 3, 0]), az: 100, el: 6, dist: 34, minH: 3 }; },
        drawOpaque: acroBoat,
        labels(D, t) { const p = D.glider(0).hang; if (t > 5.5 && t < 11.5) D.label(add(p, [0, -2.2, 0]), 'Leinen kurz schlaff', 'warn'); },
      };
    },
  });

  /* ================= Thermikfliegen ================= */

  // Thermik Anfänger: Bart erkennen, hineinfliegen, zur angehobenen Seite drehen, Kreis verschieben, Wind beachten
  const TS = 6.2, SA = 15, SB = 17.2, Z0 = 236;
  def('thermik-1', {
    dur: 28, still: 11, focus: [330, 230],
    steps: [
      { t: 0, h: 'Erkennen', p: 'Warme Luft löst sich an der Felskante. Hinweise von weitem: ein Cumulus darüber, kreisende Piloten, Vögel.' },
      { t: 3.4, h: 'Der Schirm meldet sich', p: 'Er nickt zurück, der linke Flügel hebt sich, das Vario piepst.' },
      { t: 5, h: 'Hineinfliegen', p: 'Kurz geradeaus weiter, bis das Steigen spürbar ist.' },
      { t: 6.2, h: 'Zur angehobenen Seite drehen', p: 'Links hob es an, also links eindrehen. Gewicht nach innen, innere Bremse dosiert, äussere leicht mitführen.' },
      { t: 14.6, h: 'Kreis verschieben', p: 'Auf der stärkeren Seite 2 bis 3 Sekunden flacher fliegen, dann wieder eindrehen. So rutscht der Kreis in den Kern.' },
      { t: 19.5, h: 'Wind beachten', p: 'Die Thermik wird mit dem Wind versetzt. Nicht hinter die Krete ins Lee treiben lassen.' },
    ],
    setup(env) {
      const H = A.helpers;
      env.glider();
      // Thermik in der Luftmasse: der Kern wandert mit dem Wind, der Schlauch steht schräg von der Felskante zum Kern
      const wind = [0, -1.3], ca0 = [340, 222], B = [340, 262], yB = G(B[0], B[1]);
      const caAt = t => [ca0[0] + wind[0] * t, ca0[1] + wind[1] * t];
      const flTmp = { y: t => -140 + Math.max(0, t - 7) * 1.2 };
      const th = H.thermalCol(B, 260, { w: 2.6, r: 38 });
      th.core = (y, t = 0) => { const c = caAt(t), yp = flTmp.y(t), k = (y - yB) / Math.max(30, yp - yB); return [mix(B[0], c[0], k), y, mix(B[1], c[1], k)]; };
      const liftAir = pa => { const d = Math.hypot(pa[0] - ca0[0], pa[2] - ca0[1]); return pa[1] > 260 ? 0 : 3.2 * Math.exp(-((d / 38) ** 2)) - (d > 50 && d < 85 ? 0.6 : 0); };
      th.lift = p => 0;
      const turn = t => -26 * sstep(TS, TS + 1.1, t) * (1 - 0.75 * pulse(SA, SA + 0.5, SB, SB + 0.5, t));
      const fl = H.simFlight({ dur: 28, start: [276, -140, Z0], yaw: 0, v: () => 10, turn, sink: () => 1.1, lift: (pg, t, pa) => liftAir(pa), wind });
      flTmp.y = t => fl.P(t)[1];
      th.liftAt = t => liftAir(fl.Pa(t));
      const cloud = H.cumulus([ca0[0] + wind[0] * 60, 250, ca0[1] + wind[1] * 60], 260, 190, 4, 1);
      let fr0 = null;
      return {
        pose(t) {
          const fr = fr0 = H.flightFrame(fl, t);
          const nod = 7 * pulse(3.4, 3.9, 4.8, 5.8, t), lift = 0.09 * pulse(3.5, 4.0, 5.4, 6.6, t);
          const inner = 0.35 * sstep(TS, TS + 1.1, t) * (1 - 0.6 * pulse(SA, SA + 0.5, SB, SB + 0.5, t));
          return [{ X: fr, w: { theta: 2 + nod, roll: lift, brakeL: 0.12 + inner, brakeR: 0.12 + 0.12 * sstep(TS, TS + 1.1, t) }, p: { lean: -12, head: 6 } }];
        },
        cam(t, c) {
          const g = c.g[0], core = th.core(g.hang[1], t);
          const chase = H.chase(g, fr0.f, 55, 8, 24, 2);
          const orbit = { tgt: add(lerp3(core, g.hang, 0.45), [0, -12, 0]), az: 62 + t * 1.6, el: 24, dist: 78 };
          const k = sstep(6, 11, t);
          return { tgt: lerp3(chase.tgt, orbit.tgt, k), az: mix(chase.az, orbit.az + 360 * Math.round((chase.az - orbit.az) / 360), k), el: mix(chase.el, orbit.el, k), dist: mix(chase.dist, orbit.dist, k), minH: 5 };
        },
        drawTrans(D, t) {
          H.drawThermal(D, th, t);
          D.cloud(cloud, { alpha: 0.92 });
          const g = D.glider(0), p = g.hang, w = th.liftAt(t) - 1.1;
          const P = [], Cc = [];
          const wa = add(p, [12, 18, 0]); H.arrowLines(P, Cc, wa, add(wa, [0, 0, -14]), [0.5, 0.75, 1]);
          D.lines(P, Cc, { add: true });
          D.label(add(p, [0, 10, 0]), (w >= 0 ? '+' : '') + w.toFixed(1) + ' m/s', w > 0.3 ? 'ok' : '');
          D.label(add(wa, [0, 3, -7]), 'Wind', 'info');
          D.label([340, G(340, 262) + 6, 262], 'Felskante: Ablösung', 'info');
          if (t > 19) D.label([300, G(300, 0) + 10, 0], 'Krete: dahinter Lee', 'warn');
        },
      };
    },
  });

  // Thermik Intermediate: enger Kern, aktiv fliegen (Nicken ausgleichen), mit anderen kreisen, Bart wiederfinden
  def('thermik-2', {
    dur: 28, still: 12, focus: [330, 220],
    steps: [
      { t: 0, h: 'Tangential einfliegen', p: 'Zwei Piloten kreisen schon links. Du fliegst tangential in ihren Kreis, nicht quer durch, und drehst gleich.' },
      { t: 5.5, h: 'Enger kreisen', p: 'Mehr Gewicht nach innen, innere Bremse etwas mehr, äussere stützt. Schräglage halten.' },
      { t: 10, h: 'Aktiv bleiben', p: 'Im starken Kern nickt der Schirm zurück: freigeben. Beim Ausflug nickt er vor: anbremsen.' },
      { t: 16, h: 'Mit den anderen', p: 'Gleiche Drehrichtung, Abstand halten, immer Blickkontakt. Wer tiefer ist, steigt dir entgegen.' },
      { t: 20.5, h: 'Verlieren und wiederfinden', p: 'Bart verloren? Zuerst gegen den Wind zurückfliegen. Dort hat er angefangen.' },
    ],
    setup(env) {
      const H = A.helpers;
      const me = env.glider(), o1 = env.glider({ type: env.wingType({ colors: 'rot' }), jacket: '#7a2b2b' }), o2 = env.glider({ type: env.wingType({ colors: 'gruen' }), jacket: '#2b5a3a' });
      const wind = [0, -2.4], ca0 = [345, 225], B = [345, 262], yB = G(B[0], B[1]);
      const liftAir = pa => { const d = Math.hypot(pa[0] - ca0[0], pa[2] - ca0[1]); return 4.2 * Math.exp(-((d / 24) ** 2)) - (d > 30 && d < 60 ? 1.1 : 0); };
      const turn = t => -30 * sstep(4.6, 5.6, t) * (1 - sstep(19.4, 19.9, t)) - 36 * pulse(20.8, 21.2, 25.6, 26, t);
      const fl = H.simFlight({ dur: 28, start: [262, -122, 244], yaw: -8, v: () => 10.5, turn, sink: () => 1.2, lift: (pg, t, pa) => liftAir(pa), wind });
      const c1 = H.circleFlight({ c: ca0, R: 19, rate: -31, y0: -112, climb: 2.4, phase: 70, wind });
      const c2 = H.circleFlight({ c: ca0, R: 20, rate: -30, y0: -138, climb: 2.5, phase: 250, wind });
      const th = H.thermalCol(B, 260, { w: 3.6, r: 24 });
      th.core = (y, t = 0) => { const c = [ca0[0] + wind[0] * t, ca0[1] + wind[1] * t], yp = fl.P(t)[1], k = (y - yB) / Math.max(30, yp - yB); return [mix(B[0], c[0], k), y, mix(B[1], c[1], k)]; };
      let frm = null;
      const liftRate = t => liftAir(fl.Pa(t + 0.35)) - liftAir(fl.Pa(t - 0.35));
      return {
        pose(t) {
          const fr = frm = H.flightFrame(fl, t), dl = liftRate(t);
          const nod = clamp(dl * 3.2, -9, 10), react = clamp(liftRate(t - 0.5) * 0.12, -0.15, 0.15);
          const inner = 0.42 * sstep(4.6, 5.6, t) * (1 - sstep(19.4, 19.9, t)) + 0.45 * pulse(20.6, 21, 25.4, 25.8, t);
          const base = 0.18 - react;
          const others = [c1, c2].map(c => ({ X: H.flightFrame(c, t), w: { theta: 1, brakeL: 0.5, brakeR: 0.22 }, p: {} }));
          return [{ X: fr, w: { theta: 2 + nod, brakeL: base + inner, brakeR: base + 0.1 * sstep(4.6, 5.6, t) }, p: {} }, ...others];
        },
        cam(t, c) {
          const g = c.g[0], core = th.core(g.hang[1], t);
          const ym = (c.g[0].hang[1] + c.g[1].hang[1] + c.g[2].hang[1]) / 3;
          return { tgt: [mix(core[0], g.hang[0], 0.3), ym - 4, mix(core[2], g.hang[2], 0.3)], az: 78 + t * 0.9, el: 10, dist: 78, minH: 5 };
        },
        drawTrans(D, t) {
          H.drawThermal(D, th, t);
          const g = D.glider(0), p = g.hang, w = liftAir(fl.Pa(t)) - 1.2;
          D.label(add(p, [0, 9, 0]), (w >= 0 ? '+' : '') + w.toFixed(1) + ' m/s', w > 0.3 ? 'ok' : '');
          const dl = liftRate(t);
          if (dl > 1.2) D.label(add(p, [0, 15, 0]), 'nickt zurück: freigeben', 'info');
          if (dl < -1.2) D.label(add(p, [0, 15, 0]), 'nickt vor: anbremsen', 'info');
          if (t < 6) D.label(add(D.glider(1).hang, [0, 9, 0]), 'kreist links', '');
          if (t > 16 && t < 20.5) D.label(add(D.glider(2).hang, [0, 9, 0]), 'tiefer: steigt dir entgegen', '');
          const P = [], Cc = [], wa = add(p, [-16, 14, 6]); H.arrowLines(P, Cc, wa, add(wa, [0, 0, -14]), [0.5, 0.75, 1]); D.lines(P, Cc, { add: true });
          D.label(add(wa, [0, 3, -7]), 'Wind', 'info');
        },
      };
    },
  });

  // Thermik Fortgeschritten: Wolken lesen, starker Kern, Wolkensaugen
  def('thermik-3', {
    dur: 26, still: 13, focus: [340, 230], fogD: 1 / 5200,
    steps: [
      { t: 0, h: 'Wolken lesen', p: 'Ein junger Cumulus mit scharfen Rändern trägt. Ein ausfransender zerfällt, sein Schatten kühlt den Boden.' },
      { t: 6, h: 'Starker Kern', p: 'Über 4 m/s, ruppiger Rand. Eng und gleichmässig kreisen, Druck in den Bremsen halten.' },
      { t: 14, h: 'Nahe der Basis', p: 'Unter der Wolke zieht es stärker. Rechtzeitig abfliegen, bevor dich die Wolke einsaugt.' },
      { t: 19.5, h: 'Zum nächsten Bart', p: 'Weg von der Basis, hin zur wachsenden Wolke. Ruhig bleiben und Reserven behalten.' },
    ],
    setup(env) {
      const H = A.helpers;
      env.glider();
      const wind = [0, -1.5], ca0 = [345, 225];
      const BASE = 330;
      const liftAir = pa => { const d = Math.hypot(pa[0] - ca0[0], pa[2] - ca0[1]); const near = sstep(BASE - 120, BASE - 10, pa[1]); return (4.6 + 1.6 * near) * Math.exp(-((d / 34) ** 2)) - (d > 40 && d < 80 ? 1.4 : 0); };
      const turn = t => -32 * sstep(5.2, 6.2, t) * (1 - sstep(18.6, 19.2, t)) + 18 * pulse(19.2, 19.6, 20.6, 21, t);
      const fl = H.simFlight({ dur: 26, start: [292, 228, 250], yaw: 0, v: t => (t > 19 ? 12.5 : 10.5), turn, sink: t => (t > 19 ? 1.6 : 1.25), lift: (pg, t, pa) => liftAir(pa), wind });
      const young = (t) => H.cumulus([ca0[0] + wind[0] * 40, BASE, ca0[1] + wind[1] * 40], 280, 150 + 160 * sstep(0, 26, t), 8, 1);
      const old = t => H.cumulus([-250, BASE + 20, 520], 300 * (1 - 0.25 * sstep(0, 26, t)), 90, 3, mix(0.9, 0.55, sstep(0, 26, t)));
      const next = t => H.cumulus([1150, BASE + 30, 160], 220, 120 + 80 * sstep(8, 26, t), 15, mix(0.6, 1, sstep(8, 26, t)));
      const th = H.thermalCol([345, 262], BASE, { w: 4.5, r: 30 });
      const yB = th.yb; th.core = (y, t = 0) => { const c = [ca0[0] + wind[0] * t, ca0[1] + wind[1] * t], k = clamp((y - yB) / Math.max(30, BASE - yB), 0, 1); return [mix(345, c[0], k), y, mix(262, c[1], k)]; };
      let frm = null;
      return {
        pose(t) {
          const fr = frm = H.flightFrame(fl, t), jit = Math.sin(t * 5.3) * Math.sin(t * 2.1) * 3 * sstep(5, 7, t) * (1 - sstep(19, 20, t));
          const inner = 0.48 * sstep(5.2, 6.2, t) * (1 - sstep(18.6, 19.2, t));
          return [{ X: fr, w: { theta: 2 + jit, roll: jit * 0.008, brakeL: 0.2 + inner, brakeR: 0.18 + 0.1 * sstep(5.2, 6.2, t), flutter: 0.15 * sstep(5, 7, t) }, p: { speed: sstep(19.4, 20.4, t) } }];
        },
        sun: t => [-0.42, 0.78, 0.46],
        cam(t, c) {
          const g = c.g[0];
          const wide = { tgt: [250, 300, 250], az: 75, el: 4, dist: 650 };
          const close = { tgt: add(g.hang, [0, 10, 0]), az: 60 + t * 2, el: 12, dist: 95 };
          const k = sstep(4, 8, t) * (1 - 0.5 * sstep(19.5, 23, t));
          return { tgt: lerp3(wide.tgt, close.tgt, k), az: mix(wide.az, close.az, k), el: mix(wide.el, close.el, k), dist: mix(wide.dist, close.dist, k), minH: 5 };
        },
        drawTrans(D, t) {
          const [sp, sc] = H.groundDisc(-250 + 260, 520 + 300, 170, [0.05, 0.07, 0.1]); D.tris(sp, sc, { alpha: 0.28 });
          H.drawThermal(D, th, t);
          D.cloud(young(t), { alpha: 0.95 }); D.cloud(old(t), { alpha: mix(0.85, 0.5, sstep(0, 26, t)) }); D.cloud(next(t), { alpha: 0.9 });
          const g = D.glider(0), p = g.hang, w = liftAir(fl.Pa(t)) - (t > 19 ? 1.6 : 1.25);
          if (t > 4) D.label(add(p, [0, 10, 0]), (w >= 0 ? '+' : '') + w.toFixed(1) + ' m/s', w > 0.3 ? 'ok' : '');
          if (t < 7) { D.label([ca0[0], BASE + 240, ca0[1] - 50], 'jung, scharfe Ränder: trägt', 'ok'); D.label([-250, BASE + 120, 520], 'franst aus: zerfällt', 'warn'); }
          if (t > 13 && t < 20) D.label([ca0[0] - 20, BASE - 8, ca0[1] - 30], 'Basis: Wolkensaugen', 'warn');
          if (t > 20) D.label([1150, BASE + 180, 160], 'wächst: nächster Bart', 'ok');
        },
      };
    },
  });

  /* ================= Streckenfliegen ================= */

  // Strecke Einstieg: hoch abfliegen, Talquerung, immer ein Landefeld im Gleitbereich (im Zeitraffer)
  def('strecke-1', {
    dur: 26, still: 12, focus: [1400, 300], fogD: 1 / 9000,
    steps: [
      { t: 0, h: 'Hoch abfliegen', p: 'Erst mit guter Höhe weg, möglichst nahe an der Basis. Der Schirm ist hier grösser gezeichnet.' },
      { t: 5, h: 'Landefeld im Gleitbereich', p: 'Immer eines erreichbar haben. Rechne vorsichtig: Gegenwind und Sinken kosten Gleitweg.' },
      { t: 11, h: 'Talquerung', p: 'An der breitesten Stelle mit viel Höhe, dorthin, wo drüben die nächste Thermik zu erwarten ist.' },
      { t: 19, h: 'Drüben ankommen', p: 'Hoch genug an der Sonnenseite ankommen. Sonst lieber früh und sicher landen.' },
    ],
    trees: [[1290, 690, 14, 6, 1], [1320, 700, 12, 5, 1], [1000, 470, 13, 6, 1], [2480, 760, 12, 5, 1]],
    setup(env) {
      const H = A.helpers;
      env.glider();
      const SP = 10;                                                        // Zeitraffer
      const ca0 = [345, 225], wind = [0, -1.2];
      const turn = t => (t < 4.5 ? -32 * SP * 0 - 300 : 0) + (t > 21 ? -260 * sstep(21, 22, t) : 0) + (t >= 4.5 && t < 5.5 ? -300 * (1 - sstep(4.5, 5.5, t)) : 0);
      const pathA = H.circleFlight({ c: ca0, R: 22, rate: -300, y0: 230, climb: 6, phase: 90, wind: [0, 0] });
      // nach dem Abflug: gerade über das Tal nach Osten, dann an der Sonnenseite drüben kreisen
      const P0 = pathA.Pa(4.6), yaw0 = 0;
      const G2 = 17; const glide = t => { const tt = Math.max(0, t - 4.6); return add(P0, [Math.cos(yaw0 * D2R) * 11 * G2 * tt, -1.25 * G2 * tt * 0.9, 300 * Math.sin(tt / 17 * Math.PI) * 0.8]); };
      const P = t => (t < 4.6 ? pathA.Pa(t) : t < 21.5 ? glide(t) : (() => { const e = glide(21.5), a = (t - 21.5) * 1.6; return add(e, [Math.sin(a) * 160, (t - 21.5) * 22, (1 - Math.cos(a)) * 160]); })());
      const fl = { P, Pa: P };
      const cloudA = H.cumulus([ca0[0], 420, ca0[1] - 60], 300, 200, 4, 1), cloudB = H.cumulus([3500, 450, 300], 340, 230, 12, 1);
      const fields = [[FIELD.x, FIELD.z], [2500, 700], [2300, -1000]];
      return {
        pose(t) {
          const fr = frameOnPath(P, t, { h: 0.08, k: 1 / (G2 * G2) });
          return [{ X: fr, scale: 14, noShadow: true, w: { theta: 2, brakeL: t < 4.6 || t > 21.5 ? 0.45 : 0.1, brakeR: 0.12 }, p: { speed: t > 6 && t < 20 ? 0.3 : 0 } }];
        },
        cam(t, c) {
          const g = c.g[0];
          return { tgt: lerp3([1900, -150, 300], g.hang, 0.5), az: 108 - t * 0.8, el: 14, dist: 2600, minH: 40, near: 5 };
        },
        drawOpaque(D, t) { for (const [x, z] of fields) H.landingT(D, x, z, 0, 3); },
        drawTrans(D, t) {
          D.cloud(cloudA, { alpha: 0.95 }); D.cloud(cloudB, { alpha: 0.95 });
          const g = D.glider(0), p = g.hang;
          let best = null;
          for (const [x, z] of fields) { const y = G(x, z), d = Math.hypot(x - p[0], z - p[2]), need = d / Math.max(1, p[1] - y - 50); if (!best || need < best.need) best = { x, y, z, d, need }; }
          const ok = best.need < 4.5, col = ok ? [0.3, 0.9, 0.4] : [1, 0.4, 0.3];
          D.lines([...p, best.x, best.y + 5, best.z], [...col, ...col], { add: true });
          D.label(lerp3(p, [best.x, best.y, best.z], 0.5), ok ? `Landefeld erreichbar (1:${Math.max(1, best.need).toFixed(0)} nötig)` : 'Landefeld knapp', ok ? 'ok' : 'warn');
          D.label(add(p, [0, 70, 0]), `${Math.round(p[1] - FLOOR)} m über Tal`, '');
          if (t < 5) D.label([ca0[0], 400, ca0[1] - 60], 'Basis', 'info');
          if (t > 18) D.label([3500, 640, 300], 'Thermik an der Sonnenseite', 'ok');
        },
      };
    },
  });

  // Strecke Intermediate: Sollfahrt unter der Wolkenstrasse, Beschleuniger im Sinken (im Zeitraffer)
  def('strecke-2', {
    dur: 24, still: 9, focus: [1400, -300], fogD: 1 / 8000,
    steps: [
      { t: 0, h: 'Auf Linien fliegen', p: 'Unter einer Wolkenstrasse trägt es auch im Gleiten. Der Schirm ist grösser gezeichnet.' },
      { t: 4, h: 'Im Sinken schneller', p: 'Zwischen den Wolken sinkt es: Beschleuniger treten, kürzer in schlechter Luft bleiben.' },
      { t: 10, h: 'Im Steigen langsamer', p: 'Unter der nächsten Wolke Fuss vom Beschleuniger und langsamer gleiten. Nur gute Bärte kreisen, wenn du hoch bist.' },
      { t: 16, h: 'Beschleuniger sicher nutzen', p: 'Beschleunigt reagiert der Schirm heftiger. Bei Turbulenz Fuss weg und aktiv fliegen. Nie beschleunigt in Bodennähe.' },
    ],
    setup(env) {
      const H = A.helpers;
      env.glider();
      const SP = 8, zS = -380, clouds = [300, 1250, 2200, 3150].map((x, i) => ({ x, c: H.cumulus([x, 480, zS + (i % 2 ? 40 : -30)], 330, 170, 21 + i, 1) }));
      const liftAt = x => { let w = -1.6; for (const c of clouds) w += 3.4 * Math.exp(-(((x - c.x) / 230) ** 2)); return w; };
      const hz = 30, tl = []; let x = 0, y = 300;
      for (let i = 0; i <= 25 * hz; i++) {
        const t = i / hz, w = liftAt(x), fast = w < -0.3 ? 1 : 0, v = mix(9.5, 13.2, fast);
        tl.push({ x, y, v, fast, w });
        x += v * SP / hz; y += (w - (v > 11 ? 1.9 : 1.1)) * SP / hz;
      }
      H.smoothKeys(tl, ['v', 'fast'], 0.05);
      const S = H.sampler(tl, hz), P = t => { const s = S(t); return [s.x, s.y, zS + 20 * Math.sin(s.x / 500)]; };
      return {
        pose(t) {
          const s = S(t), fr = frameOnPath(P, t, { h: 0.1, k: 1 / (SP * SP), pitch: -3 * s.fast });
          return [{ X: fr, scale: 7, noShadow: true, w: { theta: 2 - 3 * s.fast, brake: 0.12 * (1 - s.fast) }, p: { speed: s.fast, hb: 1 } }];
        },
        cam(t, c) { const g = c.g[0]; return { tgt: add(g.hang, [40, 30, 0]), az: 58, el: 6, dist: 300, minH: 40, near: 2 }; },
        drawTrans(D, t) {
          for (const c of clouds) D.cloud(c.c, { alpha: 0.95 });
          // Sinken zwischen den Wolken: absteigende Striche, Steigen darunter: aufsteigende
          const Pp = [], Cc = [];
          for (let i = 0; i < 260; i++) {
            const x = hash(i, 2) * 3600 - 100, z = zS + (hash(i, 5) - 0.5) * 300, w = liftAt(x), f = (t * 0.5 + hash(i, 7)) % 1, y = 0 + f * 450;
            const L = 18 * Math.abs(w), c = w > 0 ? [0.95, 0.65, 0.3] : [0.35, 0.55, 1], a = Math.sin(Math.PI * f) * 0.8;
            Pp.push(x, y, z, x, y + Math.sign(w) * L, z); Cc.push(0, 0, 0, c[0] * a, c[1] * a, c[2] * a);
          }
          D.lines(Pp, Cc, { add: true });
          const g = D.glider(0), s = S(t);
          D.label(add(g.hang, [0, 60, 0]), `${Math.round(s.v * 3.6)} km/h${s.fast > 0.5 ? ', beschleunigt' : ''}`, s.fast > 0.5 ? 'info' : 'ok');
          D.label(add(g.hang, [0, 30, 0]), `${s.w >= 0 ? '+' : ''}${s.w.toFixed(1)} m/s Luft`, s.w > 0 ? 'ok' : 'warn');
        },
      };
    },
  });

  // Strecke Profi: FAI-Dreieck, Tagesverlauf (Sonne wandert), Taktik
  const TRI = [[300, 0], [3700, -2500], [3500, 2700]];
  def('strecke-3', {
    dur: 26, still: 10, focus: [2500, 0], fogD: 1 / 26000,
    steps: [
      { t: 0, h: 'FAI-Dreieck', p: 'Jeder Schenkel ist mindestens 28 % der ganzen Strecke. So musst du auch gegen den Wind fliegen.' },
      { t: 6, h: 'Morgens an den Osthängen', p: 'Die Sonne wärmt zuerst die Osthänge. Starte, wenn das Thermikfenster aufgeht.' },
      { t: 12, h: 'Gegen den Wind in den besten Stunden', p: 'Die schwierigen Schenkel mittags fliegen, wenn es am stärksten trägt.' },
      { t: 19, h: 'Mit dem Wind nach Hause', p: 'Am Nachmittag die Westseiten, der letzte Schenkel mit Rückenwind. Müde? Die Landung zählt.' },
    ],
    setup(env) {
      const H = A.helpers;
      env.glider();
      const loop = [...TRI, TRI[0]].map(p => [p[0], 0, p[1]]);
      const legs = [0, 1, 2].map(i => Math.hypot(TRI[(i + 1) % 3][0] - TRI[i][0], TRI[(i + 1) % 3][1] - TRI[i][1])), tot = legs.reduce((a, b) => a + b);
      const pts = []; for (let i = 0; i < 3; i++) for (let k = 0; k < 6; k++) { const a = TRI[i], b = TRI[(i + 1) % 3], f = k / 6; pts.push([mix(a[0], b[0], f), 0, mix(a[1], b[1], f) + 150 * Math.sin(f * Math.PI) * (i % 2 ? -1 : 1)]); }
      const path = pathByLength(pts, true);
      const P = t => { const q = path(clamp((t - 1) / 23, 0, 1) * path.L); return [q[0], Math.max(G(q[0], q[2]) + 450, 600), q[2]]; };
      return {
        pose(t) { const fr = frameOnPath(P, t, { h: 0.15, k: 0.001 }); return [{ X: fr, scale: 60, noShadow: true, noLines: true, w: { theta: 2 }, p: {} }]; },
        sun: t => { const a = mix(-60, 60, t / 26) * D2R; return [Math.sin(a) * 0.8, mix(0.55, 0.85, Math.sin(clamp(t / 26, 0, 1) * Math.PI)), -Math.cos(a) * 0.3 + 0.35]; },
        cam(t) { return { tgt: [2500, -400, 67], az: 165 + t * 0.5, el: 68, dist: 9500, minH: 200, near: 20 }; },
        drawTrans(D, t) {
          const [lp, lc] = H.terrainLine([...TRI, TRI[0]], 120, [1, 0.85, 0.3], 80); D.lines(lp, lc, { add: true });
          TRI.forEach((p, i) => {
            const [rp, rc] = H.ringLines(Array.from({ length: 40 }, (_, k) => { const a = k / 40 * 6.283, x = p[0] + Math.cos(a) * 400, z = p[1] + Math.sin(a) * 400; return [x, G(x, z) + 60, z]; }), [1, 0.7, 0.3]);
            D.lines(rp, rc, { add: true });
            D.label([p[0], G(p[0], p[1]) + 500, p[1]], ['Start/Ziel', 'Wende 1', 'Wende 2'][i], 'info');
            const b = TRI[(i + 1) % 3], m = [(p[0] + b[0]) / 2, 0, (p[1] + b[1]) / 2];
            D.label([m[0], G(m[0], m[2]) + 300, m[2]], `${Math.round(legs[i] / tot * 100)} %`, '');
          });
          const tr = [], tc = []; let prv = null;
          for (let q = 1; q <= t; q += 0.1) { const pp = P(q); if (prv) { tr.push(...prv, ...pp); tc.push(1, 0.35, 0.2, 1, 0.35, 0.2); } prv = pp; }
          D.lines(tr, tc);
          const Pw = [], Cw = [], wa = [1200, 1300, -2600]; H.arrowLines(Pw, Cw, wa, add(wa, [0, 0, 1300]), [0.5, 0.75, 1]); D.lines(Pw, Cw, { add: true });
          D.label(add(wa, [0, 200, 650]), 'Wind', 'info');
        },
      };
    },
  });


  /* ================= Wetter verstehen ================= */

  /** Pilot steht mit ausgelegtem Schirm an [x,z], schaut nach yawDeg. */
  function standing(x, z, yawDeg, o = {}) {
    const f = [Math.cos(yawDeg * D2R), 0, Math.sin(yawDeg * D2R)], p = { sit: 0, lean: o.lean ?? 2, head: o.head ?? 0, hb: 1, gait: 0, amp: 0, phase: 0 };
    const hip = [x, A.helpers.hipOnGround(x, z, p), z];
    return { X: frameFrom(A.helpers.hangFromHip(hip, f, p.lean), yawDeg), ground: true, w: { theta: 97, lay: 1, infl: o.infl ?? 0.3, brake: 0.6, lag: 4, flutter: o.flutter || 0 }, p };
  }
  /** Flache Wolkenschicht (Nebel, Hochnebel) aus weichen Ballen über einem Rechteck, Oberkante top. */
  function fogLayer(x0, x1, z0, z1, top, o = {}) {
    const out = [], step = o.step ?? 260, seed = o.seed ?? 3;
    for (let x = x0; x <= x1; x += step) for (let z = z0; z <= z1; z += step) {
      const jx = x + (hash(Math.round(x), seed) - 0.5) * step * 0.7, jz = z + (hash(Math.round(z), seed + 1) - 0.5) * step * 0.7;
      if (o.mask && !o.mask(jx, jz)) continue;
      const r = step * (0.8 + hash(Math.round(jx), Math.round(jz)) * 0.4), sh = mix(0.9, 1, hash(Math.round(jz), 9));
      out.push([jx, top - r * (o.flat ?? 0.28) * 0.7, jz, r, [sh, sh, sh * 1.01]]);
    }
    return out;
  }
  /** Kurze, aufhellende Striche: fn(i) gibt [von, nach, alpha, farbe] oder nichts. */
  function streaks(D, n, fn, o = {}) {
    const P = [], Cc = [];
    for (let i = 0; i < n; i++) { const r = fn(i); if (!r) continue; const c = r[3] || o.col || [0.75, 0.88, 1], a = (r[2] ?? 1) * (o.alpha ?? 0.9); P.push(...r[0], ...r[1]); Cc.push(0, 0, 0, c[0] * a, c[1] * a, c[2] * a); }
    D.lines(P, Cc, { add: true });
  }
  Object.assign(A.helpers, { standing, fogLayer, streaks });

  // Wie Thermik entsteht: Sonne wärmt den Boden, Blase löst sich an der Kante, steigt und kühlt ab, Basis, Tageszeit
  def('thermik-entsteht', {
    dur: 26, still: 13, focus: [380, 250], fogD: 1 / 12000,
    steps: [
      { t: 0, h: 'Die Sonne wärmt den Boden', p: 'Nicht die Luft. Fels, Geröll und Äcker werden schnell warm, Wald, Wiese und See bleiben kühler.' },
      { t: 4, h: 'Ablösung an der Kante', p: 'Die warme Luft am Boden ist leichter. Sie sammelt sich und löst sich an einer Kante, hier am Felsband.' },
      { t: 7.5, h: 'Steigen und abkühlen', p: 'Die Blase kühlt beim Steigen um etwa 1 °C pro 100 m ab. Solange sie wärmer bleibt als die Luft rundherum, steigt sie weiter. Im Zeitraffer.' },
      { t: 13, h: 'Die Basis', p: 'Beim Taupunkt wird der Wasserdampf sichtbar: ein Cumulus. Basis ungefähr 125 m mal Abstand von Temperatur und Taupunkt am Boden.' },
      { t: 19, h: 'Die Tageszeit', p: 'Morgens wärmt die Sonne zuerst die Osthänge, mittags die Südhänge, am Nachmittag die Westhänge.' },
    ],
    setup(env) {
      const H = A.helpers;
      const B = [345, 262], yB = G(B[0], B[1]), BASE = yB + 600, K = 1000 / 600;   // 600 m im Bild = 1000 m echt
      const by = t => (t < 7 ? yB + 6 + 10 * sstep(4.5, 7, t) : Math.min(BASE - 30, yB + 16 + (t - 7) * 62 * (1 - 0.35 * sstep(10, 13, t))));
      const bc = t => { const y = by(t), k = clamp((y - yB) / 600, 0, 1); return [mix(B[0] - 30 * (1 - sstep(4, 7, t)), B[0] + 10, k), y, mix(B[1] + 40 * (1 - sstep(4, 7, t)), B[1] - 25, k)]; };
      const th = H.thermalCol(B, BASE, { w: 4, r: 30, n: 200 });
      th.core = y => { const k = clamp((y - yB) / 600, 0, 1); return [mix(B[0], B[0] + 10, k), y, mix(B[1], B[1] - 25, k)]; };
      const cuG = t => sstep(12.5, 17, t);
      const SUN = [[0.8, 0.42, 0.15], [-0.15, 0.8, 0.55], [-0.82, 0.42, 0.15]];
      const sunAt = t => { if (t < 19) return [-0.25, 0.8, 0.5]; const u = clamp((t - 19.3) / 6, 0, 1) * 2, i = Math.min(1, Math.floor(u)), f = sstep(0, 1, u - i); return nrm(lerp3(SUN[i], SUN[i + 1], f)); };
      const patches = [{ p: [500, 20], at: [19.3, 21.5], txt: 'Morgen: Osthang' }, { p: [340, 270], at: [21.3, 23.4], txt: 'Mittag: Südhang' }, { p: [3300, 150], at: [23.2, 26], txt: 'Nachmittag: Westhang' }];
      return {
        pose: () => [],
        sun: sunAt,
        cam(t) {
          const k = sstep(5.5, 12, t), b = bc(t), tz = sstep(18.6, 20.5, t);
          const near = { tgt: [B[0] + 10, mix(yB + 20, mix(yB + 250, BASE - 40, sstep(11, 15, t)), k), B[1]], az: 72 + t * 1.1, el: mix(14, 6, k), dist: mix(240, mix(1150, 1500, sstep(11, 15, t)), k) };
          const wide = { tgt: [1300, -500, 0], az: 90, el: 50, dist: 4600 };
          return { tgt: lerp3(near.tgt, wide.tgt, tz), az: mix(near.az, wide.az, tz), el: mix(near.el, wide.el, tz), dist: mix(near.dist, wide.dist, tz), minH: 6, near: 1 };
        },
        drawTrans(D, t) {
          const warm = sstep(0.5, 3.5, t) * (1 - sstep(18.5, 19.5, t));
          if (warm > 0) {
            const [wp, wc] = H.groundDisc(B[0] - 20, B[1] + 30, 55, [1, 0.45, 0.12], 1.5); D.tris(wp, wc, { alpha: 0.32 * warm });
            const [cp, cc] = H.groundDisc(LAKE.x - 300, LAKE.z, 160, [0.2, 0.45, 1], 2); D.tris(cp, cc, { alpha: 0.22 * warm });
            const P = [], Cc = []; for (let i = 0; i < 14; i++) { const a = [B[0] - 60 + hash(i, 3) * 80, 0, B[1] + 10 + hash(i, 4) * 50]; a[1] = G(a[0], a[2]) + 1; const s = add(a, scl([-0.25, 0.8, 0.5], 140)), f = ((t * 0.7 + hash(i, 5)) % 1); P.push(...lerp3(s, a, f * 0.7), ...lerp3(s, a, f * 0.7 + 0.3)); Cc.push(0, 0, 0, 1 * warm, 0.85 * warm, 0.4 * warm); }
            D.lines(P, Cc, { add: true });
          }
          if (t > 6.5 && t < 19) H.drawThermal(D, th, t, sstep(6.5, 9, t) * (1 - sstep(17.5, 19, t)) * 0.8);
          if (t < 18.6) {                                                    // die Blase
            const c = bc(t), r = mix(14, 70, clamp((c[1] - yB) / 600, 0, 1)) * mix(0.5, 1, sstep(1, 4.5, t)), fade = (1 - sstep(12.5, 14.5, t)) * sstep(0.8, 2.5, t);
            const balls = []; for (let i = 0; i < 9; i++) { const a = i * 2.4 + t * 0.6, rr = r * 0.45 * (i ? 1 : 0); balls.push([c[0] + Math.cos(a) * rr, c[1] + Math.sin(a * 1.3) * r * 0.2, c[2] + Math.sin(a) * rr, r * 0.7, [1.25, 0.82, 0.55]]); }
            if (fade > 0.01) D.cloud(balls, { alpha: 0.32 * fade, flat: 0.8 });
            const hReal = Math.max(0, (c[1] - yB - 16) * K), Tb = 20 - hReal / 100, Te = 18 - 0.65 * hReal / 100;
            if (t > 1 && t < 4) D.label(add(c, [0, r + 8, 0]), 'warme Luft sammelt sich', 'ok');
            if (t > 4 && t < 13) D.label(add(c, [0, r + 10, 0]), `Blase ${Tb.toFixed(0)} °C · rundherum ${Te.toFixed(0)} °C`, Tb > Te ? 'ok' : '');
            if (t > 4 && t < 7.5) D.label([B[0], yB - 4, B[1] - 6], 'Kante: hier löst sie sich', 'info');
          }
          if (t < 4.5 && t > 0.8) { D.label([B[0] - 20, G(B[0] - 20, B[1] + 30) + 4, B[1] + 30], 'Fels und Geröll: warm', 'warn'); D.label([LAKE.x - 300, FLOOR + 30, LAKE.z], 'See: bleibt kühl', 'info'); }
          const g = cuG(t);
          if (g > 0) {
            D.cloud(H.cumulus([B[0] + 10, BASE, B[1] - 25], 520, 300, 6, g), { alpha: 0.95 * g });
            if (t > 13.5 && t < 18.8) D.label([B[0] + 160, BASE + 5, B[1] - 25], 'Basis: 20 − 12 °C = 8 × 125 m ≈ 1000 m', 'info');
          }
          if (t > 18.8) {
            for (const pa of patches) {
              const on = pulse(pa.at[0], pa.at[0] + 0.8, pa.at[1] - 0.4, pa.at[1] + 0.4, t); if (on < 0.02) continue;
              const [pp, pc] = H.groundDisc(pa.p[0], pa.p[1], pa.p[0] > 2000 ? 380 : 170, [1, 0.5, 0.15], 4); D.tris(pp, pc, { alpha: 0.35 * on });
              D.label([pa.p[0], G(pa.p[0], pa.p[1]) + 60, pa.p[1]], pa.txt, 'ok');
            }
            const s = sunAt(t); D.label(add([1300, -500, 0], scl(s, 2600)), '☀ Sonne', '');
          }
        },
      };
    },
  });

  // Talwind und Bergwind: ein Sommertag im Zeitraffer, Windsack am Landeplatz, Lee hinter Bäumen
  const TW_TREES = Array.from({ length: 9 }, (_, i) => [1040 + i * 26, 470 + (i % 2) * 4, 13 + (i % 3) * 2, 5.5, 1]);
  def('talwind', {
    dur: 26, still: 15, focus: [1150, 500], fogD: 1 / 12000,
    trees: TW_TREES,
    steps: [
      { t: 0, h: 'Morgen', p: 'Noch Bergwind oder Windstille. Die Sonne wärmt zuerst die Osthänge. Ein Tag im Zeitraffer.' },
      { t: 5.5, h: 'Später Vormittag', p: 'Die Hänge sind warm, die Luft steigt an ihnen auf. Von unten strömt Luft nach: Der Talwind setzt ein, talaufwärts.' },
      { t: 9.5, h: 'Mittag', p: 'Mit dem Talwind kommt kühlere Luft ins Tal. Die Thermik kann eine Weile einbrechen.' },
      { t: 13, h: 'Nachmittag', p: 'Der Talwind ist am stärksten. Lande gegen den Wind und halte Abstand zu Bäumen und Häusern: Dahinter ist Lee.' },
      { t: 21, h: 'Abend', p: 'Der Talwind lässt nach. Nach Sonnenuntergang fliesst kalte Luft als Bergwind talabwärts.' },
    ],
    setup(env) {
      const H = A.helpers;
      env.glider();
      const hour = t => 7 + t * 14 / 26;
      const V = t => { const h = hour(t); return -2.2 * (1 - sstep(8, 10, h)) + 7 * sstep(10, 15, h) * (1 - sstep(17.5, 20, h)) - 2.4 * sstep(19.5, 21, h); };
      const Vs = t => { const h = hour(t); return sstep(8.5, 10.5, h) * (1 - sstep(16.5, 19, h)) - 0.8 * sstep(18.5, 20.5, h); };
      const hz = 30, S = [0], Ss = [0];
      for (let i = 1; i <= 27 * hz; i++) { S.push(S[i - 1] + V(i / hz) * 34 / hz); Ss.push(Ss[i - 1] + Vs(i / hz) * 0.05 / hz); }
      const at = (arr, t) => { const f = clamp(t * hz, 0, arr.length - 1), i = Math.floor(f); return mix(arr[i], arr[Math.min(arr.length - 1, i + 1)], f - i); };
      const sunAt = t => { const a = clamp((hour(t) - 6) / 15, 0, 1) * Math.PI; return [Math.cos(a) * 0.85, 0.12 + 0.8 * Math.sin(a), 0.45 * Math.sin(a) + 0.1]; };
      const LF = H.landingFlight({ pts: [[1150, FLOOR + 140, 980], [1150, FLOOR + 75, 790], [1150, FLOOR + 20, 640], [1150, FLOOR + 1, 575]], times: [0, 3.2, 6.6, 8.6], vReal: 9 });
      const T0 = 13.6;
      return {
        pose(t) {
          if (t < T0) return [null];
          const st = LF.pose(t - T0); st.scale = mix(1, 2.2, sstep(4, 60, st.X.o[1] - FLOOR));
          if (st.toGo > 0) st.w.roll = H.turb(t, 0.04 * sstep(0.5, 2, st.toGo));
          return [st];
        },
        sun: sunAt,
        cam(t, c) {
          const wide = { tgt: [1300, -700, -700], az: 88 + t * 0.3, el: 35, dist: 3600 };
          const k = pulse(12.6, 14.4, 20.6, 22.4, t);
          const close = { tgt: [1150, FLOOR + 30, 610], az: 185, el: 9, dist: 380 };
          return { tgt: lerp3(wide.tgt, close.tgt, k), az: mix(wide.az, close.az - 360 * 0, k), el: mix(wide.el, close.el, k), dist: mix(wide.dist, close.dist, k), minH: 4, near: 0.5 };
        },
        drawOpaque(D, t) { H.landingT(D, 1080, 560, Math.PI / 2, 1.3); },
        drawTrans(D, t) {
          const v = V(t), s = at(S, t), up = v >= 0;
          const col = up ? [1, 0.93, 0.75] : [0.45, 0.65, 1];
          H.streaks(D, 520, i => {
            const x = 860 + hash(i, 2) * 1450, y0 = FLOOR + 15 + hash(i, 3) ** 2 * 300, span = 5200;
            const z = ((hash(i, 4) * span + s) % span + span) % span - span / 2, dz = Math.sign(v || 1) * (10 + Math.abs(v) * 12), z0 = z - dz;
            return [[x, Math.max(G(x, z0) + 8, y0), z0], [x, Math.max(G(x, z) + 8, y0), z], Math.sin(Math.PI * (z + span / 2) / span)];
          }, { col, alpha: clamp(Math.abs(v) / 4, 0.12, 0.85) });
          // Hangwind: auf der Ostflanke (Startberg) und am Gegenhang
          const ss = at(Ss, t), vs = Vs(t), sc = vs >= 0 ? [1, 0.7, 0.35] : [0.45, 0.65, 1];
          H.streaks(D, 240, i => {
            const opp = i % 2, f = ((hash(i, 6) + ss) % 1 + 1) % 1, f2 = f - 0.025 * Math.sign(vs || 1);
            const pt = ff => { const x = opp ? mix(2500, 3700, ff) : mix(820, 120, ff), z = (hash(i, 7) - 0.5) * (opp ? 3000 : 260); return [x, G(x, z) + 12 + hash(i, 8) * 25, z]; };
            return [pt(f2), pt(f), Math.sin(Math.PI * f)];
          }, { col: sc, alpha: clamp(Math.abs(vs) * 0.8, 0.05, 0.75) });
          // Lee hinter den Bäumen am Nachmittag
          const lee = sstep(1.5, 5, v);
          if (lee > 0.02) H.streaks(D, 90, i => { const cx = 1045 + hash(i, 11) * 210, p = a => [cx + Math.sin(a * 0.7) * 4, FLOOR + 11 + Math.sin(a) * 5, 509 + Math.cos(a) * 8], a = t * 3 * (0.7 + hash(i, 9)) + hash(i, 10) * 6.28; return [p(a - 0.6), p(a)]; }, { col: [1, 0.75, 0.85], alpha: 0.8 * lee });
          H.windsock(D, [1300, G(1300, 560), 560], up ? 90 : -90, clamp(Math.abs(v) / 7, 0, 1), t);
          const h = hour(t), hh = Math.floor(h), mm = Math.floor((h - hh) * 6) * 10;
          D.label([1300, FLOOR + 45, 560], `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')} Uhr · ${Math.abs(v) < 0.6 ? 'fast windstill' : (up ? 'Talwind ' : 'Bergwind ') + Math.round(Math.abs(v) * 3.6) + ' km/h'}`, up && v > 4 ? 'warn' : '');
          const k = pulse(12.6, 14.4, 20.6, 22.4, t);
          if (k < 0.5) {
            const P = [], Cc = [], a0 = [1750, FLOOR + 520, -1300], d = Math.sign(v || 1) * 900;
            if (Math.abs(v) > 0.6) { H.arrowLines(P, Cc, a0, add(a0, [0, 0, d]), up ? [1, 0.85, 0.5] : [0.45, 0.65, 1]); D.lines(P, Cc, { add: true }); D.label(add(a0, [0, 90, d / 2]), up ? 'talaufwärts, Richtung Alpen' : 'talabwärts', 'info'); }
            if (t > 9.5 && t < 13) D.label([400, -150, 300], 'Thermik bricht kurz ein', 'warn');
            if (t < 5.5) D.label([600, -350, 0], 'Osthang: erste Thermik', 'ok');
          } else {
            if (lee > 0.2) D.label([1150, FLOOR + 30, 492], 'Lee hinter den Bäumen', 'warn');
            const g = D.glider(0); if (g && t < T0 + 8.4) D.label(add(g.hang, [0, -16, 0]), 'gegen den Wind landen', 'ok');
          }
        },
      };
    },
  });

  // Föhn: Föhnmauer, Lenticularis, Durchbruch ins Tal, im Zweifel nicht fliegen
  def('foehn', {
    dur: 26, still: 9, focus: [1800, 0], fogD: 1 / 14000,
    sky: ['#2a66c4', '#7fb6ee', '#e6f0f6'],
    steps: [
      { t: 0, h: 'Wie Föhn entsteht', p: 'Südwind trifft auf die Alpen. Im Süden steigt die Luft auf und regnet sich aus. Im Norden fällt sie trocken und warm in die Täler.' },
      { t: 5, h: 'Föhnmauer', p: 'Eine Wolkenwand liegt auf dem Kamm und hört scharf auf. Dahinter ist es auffällig klar.' },
      { t: 9, h: 'Lenticularis', p: 'Glatte, linsenförmige Wolken stehen still über den Bergen: starker Wind in der Höhe. Oft schon vor dem Föhn zu sehen.' },
      { t: 14, h: 'Durchbruch ins Tal', p: 'Eben war es im Tal noch ruhig. Dann bricht der Föhn durch: starke Böen, Lee und Rotoren bis zum Boden.' },
      { t: 20, h: 'Im Zweifel nicht fliegen', p: 'Druckdifferenz, Wind auf den Pässen und die Föhnwarnung in AFC prüfen. Vor Ort selbst beurteilen. Im Zweifel bleibt der Schirm im Sack.' },
    ],
    setup(env) {
      const H = A.helpers;
      env.glider();
      const crest = x => x;                                                     // Kamm im Osten bei x ≈ 5600..7000
      const brk = t => sstep(14, 17.5, t);
      const ridgeY = z => Math.max(G(5600, z), G(6200, z), G(6800, z));
      const wall = []; for (let i = 0; i < 70; i++) { const z = -4200 + i * 120 + (hash(i, 1) - 0.5) * 80, x = 5650 + hash(i, 2) * 1300, y = ridgeY(z) + 120 + hash(i, 3) * 900; wall.push([x, y, z, 260 + hash(i, 4) * 220, [0.93, 0.94, 0.96]]); }
      const spill = t => { const out = []; for (let i = 0; i < 26; i++) { const f = (t * 0.06 + hash(i, 5)) % 1, z = -3800 + hash(i, 6) * 7600; out.push([5600 - f * 650, ridgeY(z) + 500 - f * 520, z, 200 * (1 - f * 0.7), [0.95, 0.95, 0.97]]); } return out; };
      const lens = []; for (const [cx, cy, cz, n] of [[3600, 1900, -600, 9], [3700, 2150, -500, 8], [3800, 2380, -420, 6], [2900, 1750, 1900, 7]]) for (let i = 0; i < n; i++) { const f = i / (n - 1) - 0.5; lens.push([cx + f * 300, cy, cz + f * 1500, 380 * Math.sqrt(1 - 3.2 * f * f), [0.98, 0.98, 1]]); }
      // Stromlinien über den Kamm ins Tal (von Ost nach West), mit Welle
      const paths = [];
      for (let j = 0; j < 7; j++) for (const z of [-2600, -1300, 0, 1300, 2600]) {
        const lvl = j / 6, pts = [];
        for (let x = 7000; x >= -100; x -= 70) {
          const g = G(x, z), wave = 260 * lvl * Math.sin((5600 - x) / 1700 * Math.PI) * Math.exp(-Math.max(0, 5600 - x) / 3500) * sstep(7000, 5600, x);
          const aloft = mix(400, 1500, lvl) + wave;
          pts.push([x, Math.max(g + 25 + lvl * 200, aloft + (x > 5600 ? 0 : 0)), z]);
        }
        paths.push({ pts, lvl, z });
      }
      const streamAt = (pa, s, t) => { const n = pa.pts.length - 1, f = s * n, i = Math.min(n - 1, Math.floor(f)), p = lerp3(pa.pts[i], pa.pts[i + 1], f - i); const x = p[0], g = G(x, pa.z);
        const drop = brk(t) * sstep(5400, 3800, x), down = mix(p[1], g + 30 + pa.lvl * 260, drop * (1 - pa.lvl * 0.4)); return [x, Math.max(g + 12, down), pa.z]; };
      return {
        pose(t) { const g = brk(t); return [standing(-6, 0, 0, { flutter: 0.4 * g, infl: 0.3 + 0.25 * g * (0.5 + 0.5 * Math.sin(t * 9)) })]; },
        cam(t) {
          const A0 = { tgt: [4500, 900, 0], az: 8, el: 4, dist: 3600 };
          const A1 = { tgt: [2600, -500, -300], az: 20, el: 14, dist: 3000 };
          const A2 = { tgt: [4, 3, 0], az: 26, el: 9, dist: 46 };
          const k1 = sstep(13.5, 15.5, t), k2 = sstep(19.5, 21.5, t);
          const m = (a, b, k) => ({ tgt: lerp3(a.tgt, b.tgt, k), az: mix(a.az, b.az, k), el: mix(a.el, b.el, k), dist: mix(a.dist, b.dist, k) });
          return { ...m(m(A0, A1, k1), A2, k2), minH: 3, near: k2 > 0.5 ? 0.3 : 5 };
        },
        drawTrans(D, t) {
          D.cloud(wall, { alpha: 0.95, flat: 0.75 });
          D.cloud(spill(t), { alpha: 0.6 });
          if (t > 7) D.cloud(lens, { alpha: 0.95 * sstep(7, 9.5, t), flat: 0.22 });
          const g = brk(t), P = [], Cc = [];
          paths.forEach((pa, i) => {
            for (let r = 0; r < 3; r++) {
              const head = (t * 0.045 * (1 + pa.lvl * 0.5) + hash(i, r)) % 1;
              let prev = null;
              for (let k = 0; k <= 6; k++) { const s = head - 0.05 * (1 - k / 6); if (s < 0) { prev = null; continue; } const p = streamAt(pa, s, t); const fast = sstep(5600, 3000, p[0]) * (0.4 + 0.6 * g); const c = mixc([0.65, 0.85, 1], [1, 0.45, 0.35], fast); const a = k / 6 * 0.9; if (prev) { P.push(...prev[0], ...p); Cc.push(...scl(prev[1], prev[2]), ...scl(c, a)); } prev = [p, c, a]; }
            }
          });
          D.lines(P, Cc, { add: true });
          if (g > 0.05) {                                                    // Böen auf dem See und Rotor am Talboden
            const Q = [], Qc = [];
            for (let i = 0; i < 160; i++) { const x = LAKE.x + (hash(i, 1) - 0.5) * LAKE.rx * 1.7, z = LAKE.z + (hash(i, 2) - 0.5) * LAKE.rz * 1.7; if (((x - LAKE.x) / LAKE.rx) ** 2 + ((z - LAKE.z) / LAKE.rz) ** 2 > 0.9) continue; const f = (t * 1.4 + hash(i, 3)) % 1, a = Math.sin(Math.PI * f) * g; Q.push(x - f * 30, FLOOR - 1.5, z, x - f * 30 - 14, FLOOR - 1.5, z); Qc.push(a, a, a, a, a, a); }
            D.lines(Q, Qc, { add: true });
            H.streaks(D, 220, i => { const cx = 2300 + hash(i, 7) * 1300, cz = (hash(i, 8) - 0.5) * 3000, dy = hash(i, 9) * 40, p = a => [cx + Math.cos(a) * 90, FLOOR + 110 + Math.sin(a) * 90 + dy, cz], a = t * 2.2 * (0.6 + hash(i, 5)) + hash(i, 6) * 6.28; return [p(a - 0.8), p(a)]; }, { col: [1, 0.55, 0.8], alpha: 0.75 * g });
          }
          const sockStr = mix(0.12, 0.95 * (0.7 + 0.3 * Math.sin(t * 5.3)), g), sockDir = mix(180 + 70 * Math.sin(t * 0.9), 180 + 25 * Math.sin(t * 3.1), g);
          H.windsock(D, [5, G(5, -14), -14], sockDir, sockStr, t);
          if (t < 5) { D.label([6400, 2500, -1500], 'Süden: Luft staut sich, Regen', 'info'); D.label([2000, 1200, 0], 'Norden: trocken und warm', ''); }
          if (t > 5 && t < 14) D.label([5650, ridgeY(0) + 1150, -400], 'Föhnmauer: hört scharf auf', 'warn');
          if (t > 9.5 && t < 14) D.label([3700, 2600, -500], 'Lenticularis: starker Höhenwind', 'warn');
          if (t > 10 && t < 14) D.label([1200, -480, 0], 'im Tal noch ruhig', '');
          if (t > 15 && t < 20) { D.label([LAKE.x, FLOOR + 120, LAKE.z], 'Böen bis 70 km/h', 'warn'); D.label([2900, FLOOR + 320, 0], 'Rotoren bis zum Boden', 'warn'); }
          if (t > 20.5) { D.label([0, 3.2, 3], 'Im Zweifel nicht fliegen', 'warn'); D.label([5, 5.2, -14], 'Windsack böig, Süd', 'info'); }
        },
      };
    },
  });

  // Bise: Nordostwind im Trichter zwischen Jura und Alpen, Hochnebel, Lee am Südwesthang
  def('bise', {
    dur: 24, still: 15, focus: [600, 250], fogD: 1 / 9000,
    sky: ['#3d78c8', '#9cc4ec', '#eef4f8'],
    light: { sun: [0.95, 0.95, 0.95], sky: [0.46, 0.54, 0.66] },
    steps: [
      { t: 0, h: 'Was die Bise ist', p: 'Ein kalter Wind aus Nordost. Hoch im Norden, tieferer Druck im Süden. Hier von oben, die Pfeile zeigen den Wind.' },
      { t: 5, h: 'Der Trichter', p: 'Zwischen Jura und Alpen wird die Luft eingeengt und schneller. Darum bläst sie in der Westschweiz am stärksten.' },
      { t: 9.5, h: 'Hochnebel im Winter', p: 'Oft liegt unter der Bise eine kalte, feuchte Schicht mit flacher Obergrenze. An ihrem Rand ist es turbulent.' },
      { t: 13.5, h: 'Startplatz im Lee', p: 'Hier kommt die Bise über den Kamm hinter dem Start. Südwesthänge liegen so im Lee: ruppig, auch wenn es am Startplatz windstill wirkt.' },
      { t: 19, h: 'Wann du nicht fliegst', p: 'Windsack dreht und hängt immer wieder schlaff, oben bläst es kräftig: Lee. Nicht starten, einen Hang im Luv suchen oder warten.' },
    ],
    setup(env) {
      const H = A.helpers;
      env.glider();
      const half = z => mix(2400, 650, sstep(-3600, -300, z)), cx = 1500, spd = z => mix(4, 11, sstep(-3600, 0, z));
      const T = 40, hz = 10, zt = [-5200]; for (let i = 1; i <= T * hz; i++) zt.push(zt[i - 1] + spd(zt[i - 1]) * 32 / hz);
      const zAt = tau => { const f = clamp(tau * hz, 0, zt.length - 1), i = Math.floor(f); return mix(zt[i], zt[Math.min(zt.length - 1, i + 1)], f - i); };
      const fog = H.fogLayer(800, 2600, -3600, 3600, FLOOR + 230, { step: 300, seed: 5 });
      const PIL = [-6, 0];
      return {
        pose(t) { return [standing(PIL[0], PIL[1], 0, { flutter: 0.3, infl: 0.32 + 0.12 * Math.max(0, Math.sin(t * 2.7) * Math.sin(t * 1.3)) })]; },
        cam(t) {
          const A0 = { tgt: [1500, -500, 0], az: -80, el: 30, dist: 5500 };
          const A1 = { tgt: [1300, -540, 300], az: -60, el: 14, dist: 3000 };
          const A2 = { tgt: [6, 4, 0], az: 90, el: 8, dist: 44 };
          const k1 = sstep(9, 11, t), k2 = sstep(13.2, 15.2, t);
          const m = (a, b, k) => ({ tgt: lerp3(a.tgt, b.tgt, k), az: mix(a.az, b.az, k), el: mix(a.el, b.el, k), dist: mix(a.dist, b.dist, k) });
          return { ...m(m(A0, A1, k1), A2, k2), minH: 3, near: k2 > 0.5 ? 0.3 : 5 };
        },
        drawTrans(D, t) {
          if (t > 8) D.cloud(fog, { alpha: 0.75 * sstep(8, 10.5, t), flat: 0.28 });
          const P = [], Cc = [];
          for (let i = 0; i < 700; i++) {
            const u = hash(i, 1) * 2 - 1, tau = (t * 0.5 + hash(i, 2) * T) % T, z = zAt(tau), z0 = zAt(Math.max(0, tau - 0.35));
            const x = cx + u * half(z), x0 = cx + u * half(z0), lvl = hash(i, 3);
            const y = Math.max(G(x, z) + 15, FLOOR + 260 + lvl * 700), y0 = Math.max(G(x0, z0) + 15, FLOOR + 260 + lvl * 700);
            const fast = sstep(-3000, 0, z), c = mixc([0.55, 0.75, 1], [0.95, 0.98, 1], fast), a = Math.sin(Math.PI * tau / T) * 0.85;
            P.push(x0, y0, z0, x, y, z); Cc.push(0, 0, 0, c[0] * a, c[1] * a, c[2] * a);
          }
          D.lines(P, Cc, { add: true });
          const lee = sstep(12, 14, t);                                       // Rotor hinter der Krete am Südwesthang
          if (lee > 0.02) {
            H.streaks(D, 260, i => { const r = 3 + hash(i, 6) * 12, zc = (hash(i, 7) - 0.5) * 70, xc = 14 + hash(i, 8) * 40, jz = H.turb(t + i, 1.5), p = a => { const x = xc + Math.cos(a) * r * 1.6, y = G(xc, zc) + 6 + r * 0.6 + Math.sin(a) * r; return [x, Math.max(G(x, zc) + 0.5, y), zc + jz]; }, a = t * 2.4 * (0.6 + hash(i, 4)) + hash(i, 5) * 6.28; return [p(a - 0.7), p(a)]; }, { col: [1, 0.6, 0.85], alpha: 0.75 * lee });
            H.streaks(D, 140, i => { const zc = (hash(i, 9) - 0.5) * 90, h = 8 + hash(i, 10) * 45, f = (t * 0.35 * (0.7 + hash(i, 11)) + hash(i, 12)) % 1, p = ff => { const x = mix(-160, 140, ff); return [x, Math.max(G(x, zc) + 3, G(-160, zc) + h - (G(-160, zc) - G(x, zc)) * 0.55), zc]; }; return [p(f - 0.04), p(f), Math.sin(Math.PI * f)]; }, { col: [0.75, 0.88, 1], alpha: 0.7 * lee });
          }
          const sd = 270 + 120 * Math.sin(t * 1.7) + 60 * Math.sin(t * 4.1), ss = clamp(0.5 + 0.5 * Math.sin(t * 2.3) * Math.sin(t * 0.9), 0, 1) * 0.8;
          H.windsock(D, [PIL[0] + 12, G(PIL[0] + 12, -12), -12], sd, ss, t);
          if (t < 9.5) {
            D.label([1500, 500, -2600], 'Hoch im Norden', 'info'); D.label([1500, 400, 4300], 'tieferer Druck im Süden', 'info');
            if (t > 5) { D.label([4300, 300, -400], 'Jura', ''); D.label([-60, 500, -600], 'Alpen', ''); D.label([1500, -200, 2300], 'eingeengt: schneller', 'warn'); }
          }
          if (t > 10 && t < 13.5) D.label([1900, FLOOR + 320, 900], 'Hochnebel, flache Obergrenze', 'info');
          if (t > 14) { D.label([PIL[0] - 4, G(PIL[0] - 4, PIL[1]) + 12, PIL[1]], 'Startplatz im Lee', 'warn'); D.label([-90, G(-90, 0) + 38, 0], 'Bise über den Kamm', 'info'); }
          if (t > 19) D.label([PIL[0] + 12, G(PIL[0] + 12, -12) + 6.5, -12], 'Windsack dreht: nicht starten', 'warn');
        },
      };
    },
  });

  // Lee und Rotor: Querschnitt über eine Krete, ruhiger Luv-Aufwind, Rotor im Lee, Faustregel
  def('lee', {
    dur: 24, still: 11, focus: [500, 0], fogD: 1 / 4500,
    steps: [
      { t: 0, h: 'Luv und Lee', p: 'Der Wind kommt von rechts über die Krete. Die Seite gegen den Wind heisst Luv, die abgewandte Seite Lee.' },
      { t: 2.5, h: 'Luv: ruhiger Aufwind', p: 'Im Luv steigt die Luft gleichmässig am Hang auf. Hier soart der grüne Schirm ruhig.' },
      { t: 6.5, h: 'Über die Krete', p: 'Der andere Pilot fliegt zu tief und mit dem Wind über die Krete.' },
      { t: 9, h: 'Lee: Sinken und Rotor', p: 'Hinter der Krete fällt die Luft ab und dreht sich in Walzen. Starkes Sinken und Steigen wechseln, der Schirm klappt.' },
      { t: 15, h: 'Raus aus dem Lee', p: 'Aktiv fliegen, Richtung halten, weg von der Krete ins Freie. Besser: gar nie tief ins Lee.' },
      { t: 19, h: 'Faustregel', p: 'Um über der Turbulenz zu sein: Wind in km/h mal 10 ergibt die Höhe in Metern über der Krete. Bei 40 km/h etwa 400 m.' },
    ],
    setup(env) {
      const H = A.helpers;
      const me = env.glider(), good = env.glider({ type: env.wingType({ colors: 'gruen' }), jacket: '#2b5a3a' });
      const X0 = 500, Yc = x => G(x, 0);
      const flow = (x, z, h) => {                                          // Stromlinie in Höhe h über Luv
        const yc = Yc(x);
        if (z > 0) return G(x, z) + h * (0.55 + 0.45 * sstep(0, 420, z));
        return Math.max(G(x, z) + 6, yc + 0.55 * h - (yc - G(x, z)) * sstep(0, -520, z) * mix(0.35, 0.8, sstep(0, 260, h)));
      };
      const ROT = { z: -150, r: 60 };
      // Pilot: von rechts (Luv) mit dem Wind über die Krete ins Lee, Klapper, wieder raus
      const hz = 30, tl = []; let z = 115, y = G(X0, 115) + 52, vy = 0;
      for (let i = 0; i <= 25 * hz; i++) {
        const t = i / hz, inLee = z < 5 && z > -330, rot = inLee ? Math.sin((z + 20) / 38) * 4.5 * sstep(5, -40, z) : 0;
        const w = z > 0 ? 1.0 * sstep(300, 60, z) : (inLee ? -4.2 * sstep(0, -60, z) + rot : -1.1);
        tl.push({ z, y, w });
        z -= (t < 15 ? 15.5 : 13) / hz; y += (w - 1.1) / hz; y = Math.max(y, G(X0, z) + 14);
      }
      H.smoothKeys(tl, ['y', 'w'], 0.08);
      const S = H.sampler(tl, hz), P = t => { const s = S(t); return [X0 + 10 * Math.sin(t * 0.3), s.y, s.z]; };
      const GP = t => [X0 - 40 + 160 * Math.sin(t * 0.42), Yc(X0 - 40) + 70 + 8 * Math.sin(t * 0.6) - 0, 160 + 12 * Math.cos(t * 0.42 * 2)];
      return {
        pose(t) {
          const s = S(t), fr = frameOnPath(P, t, { h: 0.25 });
          const tb = sstep(8, 9.5, t) * (1 - sstep(16, 18, t));
          const fold = pulse(11.6, 11.9, 13.6, 14.8, t);
          const jit = H.turb(t * 1.6, 1) * tb;
          const mine = { X: fr, scale: 2.5, w: { theta: 2 + jit * 9, roll: jit * 0.07 - 0.1 * fold, fold: 0.68 * fold, foldSide: 1, brakeL: 0.25 + 0.3 * tb + 0.25 * fold, brakeR: 0.2 + 0.25 * tb, flutter: 0.5 * tb }, p: { lean: -12 - 6 * fold } };
          const gfr = frameOnPath(GP, t, { h: 0.3 });
          return [mine, { X: gfr, scale: 2.5, w: { theta: 1, brakeL: 0.15, brakeR: 0.15 }, p: {} }];
        },
        cam(t, c) {
          const k = sstep(18.5, 20.5, t), g = c.g[0];
          const tg = [X0, mix(Yc(X0) + 40, g.hang[1], 0.25 * (1 - k)) + 160 * k, mix(-20, 0, k)];
          return { tgt: tg, az: 160 - 6 * k, el: 6 + 3 * k, dist: mix(430, 1050, k), minH: 6, near: 1 };
        },
        drawTrans(D, t) {
          const P = [], Cc = [];
          for (const x of [X0 - 120, X0 - 40, X0 + 40, X0 + 120]) for (let j = 0; j < 7; j++) {
            const h = 25 + j * 38;
            for (let r = 0; r < 3; r++) {
              const head = (t * 0.07 * (1 + j * 0.06) + hash(j * 7 + r, Math.round(x))) % 1; let prev = null;
              for (let k = 0; k <= 7; k++) { const s = head - 0.07 * (1 - k / 7); if (s < 0) { prev = null; continue; } const z = mix(650, -650, s), p = [x, flow(x, z, h), z], lee = z < 0 ? sstep(0, -120, z) * sstep(200, 40, h) : 0; const c = mixc(z > 0 ? [0.55, 1, 0.65] : [0.7, 0.85, 1], [1, 0.45, 0.75], lee), a = k / 7 * 0.85; if (prev) { P.push(...prev[0], ...p); Cc.push(...scl(prev[1], prev[2]), ...scl(c, a)); } prev = [p, c, a]; }
            }
          }
          D.lines(P, Cc, { add: true });
          H.streaks(D, 380, i => { const x = X0 - 170 + hash(i, 1) * 340, r = ROT.r * (0.3 + hash(i, 4) * 0.9), zc = ROT.z + (hash(i, 5) - 0.5) * 70, yc = mix(Yc(x), G(x, zc), 0.55) + 10, jx = H.turb(t * 2 + i, 2);
            const p = a => { const zz = zc - Math.cos(a) * r * 1.5, yy = yc + Math.sin(a) * r * 0.75; return [x + jx, Math.max(G(x, zz) + 2, yy), zz]; }, a = t * 1.9 * (0.6 + hash(i, 2)) + hash(i, 3) * 6.28; return [p(a - 0.6), p(a)]; }, { col: [1, 0.55, 0.82], alpha: 0.8 });
          H.windsock(D, [X0 + 30, G(X0 + 30, 140), 140], -90, 0.65, t);
          H.windsock(D, [X0 + 30, G(X0 + 30, -110), -110], 90 + 140 * Math.sin(t * 1.5), clamp(0.5 + 0.5 * Math.sin(t * 2.9), 0.05, 1), t);
          const wa = [X0, Yc(X0) + 300, 520], Pw = [], Cw = []; H.arrowLines(Pw, Cw, wa, add(wa, [0, 0, -220]), [0.6, 0.8, 1]); D.lines(Pw, Cw, { add: true });
          D.label(add(wa, [0, 25, -110]), 'Wind 40 km/h', 'info');
          if (t < 9) { D.label([X0, G(X0, 230) + 40, 230], 'Luv', 'ok'); D.label([X0, G(X0, -230) + 40, -230], 'Lee', 'warn'); }
          const g0 = D.glider(0), g1 = D.glider(1);
          if (t > 2.5 && t < 9) D.label(add(g1.hang, [0, -22, 0]), 'ruhiger Aufwind', 'ok');
          if (t > 6.5 && t < 18) { const w = S(t).w - 1.1; D.label(add(g0.hang, [0, -22, 0]), t > 11.5 && t < 14.5 ? 'Klapper' : `${w >= 0 ? '+' : ''}${w.toFixed(1)} m/s`, w < -1.5 || (t > 11.5 && t < 14.5) ? 'warn' : ''); }
          if (t > 9 && t < 15) D.label([X0, G(X0, ROT.z) + 120, ROT.z - 40], 'Rotor', 'warn');
          if (t > 19) {
            const yc = Yc(X0), Q = [], Qc = [];
            Q.push(X0, yc, 0, X0, yc + 400, 0); Qc.push(1, 0.85, 0.3, 1, 0.85, 0.3);
            for (let k = 0; k <= 4; k++) { Q.push(X0, yc + k * 100, -25, X0, yc + k * 100, 25); Qc.push(1, 0.85, 0.3, 1, 0.85, 0.3); }
            D.lines(Q, Qc);
            D.label([X0, yc + 420, 0], '40 km/h × 10 = 400 m über der Krete', 'info');
          }
        },
      };
    },
  });

  // Gewitter: Cumulus wächst zum Cumulonimbus, früh landen, Blitz, Regen, Böenfront
  def('gewitter', {
    dur: 27, still: 14, focus: [1150, 300], fogD: 1 / 16000,
    steps: [
      { t: 0, h: 'Flacher Cumulus', p: 'Kleine, flache Wolken über den Hängen: gutes Thermikwetter.' },
      { t: 4, h: 'Cumulus congestus', p: 'Die Wolke wird höher als breit, mit harten, blumenkohlartigen Rändern. Jetzt wird es kritisch.' },
      { t: 6.5, h: 'Früh landen', p: 'Beim ersten Warnzeichen landen: seitlich weg von der Wolke, Ohren anlegen, ein grosses Feld wählen.' },
      { t: 11.5, h: 'Cumulonimbus', p: 'Oben vereist der Turm und bildet einen Amboss. Es blitzt, regnet und hagelt. Unter der Wolke saugt es dich hinein.' },
      { t: 16, h: 'Böenfront', p: 'Kalte Luft fällt aus der Wolke und breitet sich am Boden aus, viele Kilometer weit. Auch dort, wo der Himmel noch blau ist.' },
      { t: 21.5, h: 'Nach der Landung', p: 'Schirm sofort sichern und zusammenpacken. Die Böen können ihn wegreissen.' },
    ],
    setup(env) {
      const H = A.helpers;
      env.glider();
      const C = [2150, -1150], BASE = 260, gC = G(C[0], C[1]);
      const tower = t => {
        const s1 = sstep(3.5, 11.5, t), s2 = sstep(11, 17, t), dark = sstep(8, 14, t);
        const b = H.cumulus([C[0], BASE, C[1]], mix(480, 950, s1), mix(150, 1900, s1) + 500 * s2, 7, sstep(0, 2.5, t));
        if (s2 > 0) for (let i = 0; i < 46; i++) { const a = hash(i, 3) * 6.283, rr = Math.sqrt(hash(i, 4)) * mix(250, 1800, s2); b.push([C[0] + 500 * s2 + Math.cos(a) * rr * 1.2, BASE + 2350 + 250 * s2 + hash(i, 5) * 160, C[1] + Math.sin(a) * rr, 260 + hash(i, 6) * 200, [0.93, 0.94, 0.97]]); }
        for (const q of b) if (q[1] < BASE + 600) q[4] = mixc(q[4] || [1, 1, 1], [0.38, 0.4, 0.46], dark * (1 - (q[1] - BASE) / 600));
        return b;
      };
      const T0 = 5.5, LF = H.landingFlight({ pts: [[1800, -40, -820], [1500, -150, -500], [1300, -350, -150], [1050, -520, 150], [850, -650, 380], [950, -760, 560], [1080, -806, 560], [1200, FLOOR + 1, 560]], times: [0, 5.5, 8.5, 11.5, 14.5, 17, 18.5, 20], vReal: 9 });
      const front = t => 350 + Math.max(0, t - 15.5) * 240, dField = Math.hypot(FIELD.x - C[0], FIELD.z - C[1]);
      const FLASH = [15.2, 17.6, 19.9, 22.3, 25.1];
      return {
        pose(t) {
          const ears = sstep(7, 8, t) * (1 - sstep(15, 16, t));
          const st = LF.pose(t, { w: { ears } });
          st.scale = mix(1, 12, sstep(25, 400, st.X.o[1] - G(st.X.o[0], st.X.o[2])));
          if (t > 21.5) { st.w.infl = mix(st.w.infl, 0.15, sstep(21.5, 23, t)); }
          return [st];
        },
        cam(t, c) {
          const W = { tgt: [1800, 850, -800], az: 68, el: 5, dist: 3900 }, F = { tgt: [1190, FLOOR + 6, 560], az: 160, el: 9, dist: 85 }, M = { tgt: [1300, -400, 0], az: 145, el: 12, dist: 2600 };
          const m = (a, b, k) => ({ tgt: lerp3(a.tgt, b.tgt, k), az: mix(a.az, b.az, k), el: mix(a.el, b.el, k), dist: mix(a.dist, b.dist, k) });
          return { ...m(m(W, F, sstep(18.3, 20.3, t)), M, sstep(22.8, 24.8, t)), minH: 4, near: 0.5 };
        },
        drawTrans(D, t) {
          if (t > 13) {                                                        // Regen unter der Basis
            const P = [], Cc = [], Hh = BASE - gC, a = 0.55 * sstep(13, 15, t);
            for (let i = 0; i < 320; i++) { const r = Math.sqrt(hash(i, 1)) * 420, an = hash(i, 2) * 6.283, x = C[0] + Math.cos(an) * r, z = C[1] + Math.sin(an) * r, y = BASE - ((t * 260 + hash(i, 3) * Hh) % Hh); P.push(x, y, z, x - 4, y - 45, z); Cc.push(0.55 * a, 0.6 * a, 0.68 * a, 0.55 * a, 0.6 * a, 0.68 * a); }
            D.lines(P, Cc, { add: true });
          }
          D.cloud(tower(t), { alpha: 0.96 });
          for (const f of FLASH) if (t > f && t < f + 0.2) {                  // Blitz
            const P = [], Cc = []; let p = [C[0] + (hash(f * 10, 1) - 0.5) * 500, BASE, C[1] + (hash(f * 10, 2) - 0.5) * 500];
            for (let k = 0; k < 14; k++) { const q = [p[0] + (hash(f * 10, k + 5) - 0.5) * 70, p[1] - (BASE - gC) / 14, p[2] + (hash(f * 10, k + 9) - 0.5) * 70]; for (const o of [0, 3]) { P.push(p[0] + o, p[1], p[2], q[0] + o, q[1], q[2]); Cc.push(1, 1, 1, 0.9, 0.95, 1); } p = q; }
            D.lines(P, Cc, { add: true });
            D.label(add(p, [0, 300, 0]), 'Blitz', 'warn');
          }
          const R = front(t);
          if (t > 15.5) {                                                      // Böenfront: Staub läuft am Boden nach aussen
            H.streaks(D, 360, i => { const an = hash(i, 7) * 6.283, rr = R - hash(i, 8) * 160, x = C[0] + Math.cos(an) * rr, z = C[1] + Math.sin(an) * rr, x0 = C[0] + Math.cos(an) * (rr - 40), z0 = C[1] + Math.sin(an) * (rr - 40), h = 4 + hash(i, 9) * 60; return [[x0, G(x0, z0) + h, z0], [x, G(x, z) + h, z], 1 - hash(i, 8)]; }, { col: [0.95, 0.75, 0.5], alpha: 0.85 });
            const P = [], Cc = []; for (let k = 0; k < 10; k++) { const an = k / 10 * 6.283, a = [C[0] + Math.cos(an) * (R - 220), 0, C[1] + Math.sin(an) * (R - 220)], b = [C[0] + Math.cos(an) * R, 0, C[1] + Math.sin(an) * R]; a[1] = G(a[0], a[2]) + 60; b[1] = G(b[0], b[2]) + 60; H.arrowLines(P, Cc, a, b, [1, 0.6, 0.35]); } D.lines(P, Cc, { add: true });
          }
          const hit = sstep(dField - 120, dField + 60, R), away = Math.atan2(FIELD.z - C[1], FIELD.x - C[0]) / D2R;
          H.windsock(D, [1290, G(1290, 600), 600], mix(200, away + 15 * Math.sin(t * 4), hit), mix(0.12, 0.95, hit), t);
          const g = D.glider(0), gp = g.hang;
          if (t < 4) D.label([C[0], BASE + 330, C[1]], 'flach: gutes Thermikwetter', 'ok');
          if (t > 4.5 && t < 11.5) D.label([C[0], BASE + 2300, C[1]], 'wächst in die Höhe: kritisch', 'warn');
          if (t > 6.8 && t < 17) D.label(add(gp, [0, -45, 0]), t < 15 ? 'du: Ohren, weg von der Wolke' : 'Landung im grossen Feld', 'ok');
          if (t > 12 && t < 18) { D.label([C[0] + 900, BASE + 2900, C[1]], 'Amboss', 'warn'); D.label([C[0] - 300, BASE - 120, C[1] + 300], 'Wolkensaugen, Regen, Hagel', 'warn'); }
          if (t > 16.5 && t < 23) D.label([C[0] + Math.cos(2.3) * R, gC + 160, C[1] + Math.sin(2.3) * R], 'Böenfront', 'warn');
          if (t > 21.8) D.label(add(gp, [0, 3.5, 0]), hit > 0.5 ? 'Schirm sichern!' : 'schnell zusammenpacken', 'warn');
        },
      };
    },
  });

  // Wolken lesen: gute Zeichen, Wolkenstrassen, Warnwolken, Abschirmung, Abstand zur Basis
  def('wolken', {
    dur: 26, still: 9.5, focus: [2300, 900], fogD: 1 / 20000,
    steps: [
      { t: 0, h: 'Gute Zeichen', p: 'Flache Cumulus mit klarer, flacher Basis über Kreten und sonnigen Hängen: Dort lösen die Bärte aus.' },
      { t: 4.5, h: 'Wolkenstrassen', p: 'Cumulus in Reihen, in Windrichtung: gute Linien für Strecken, aber auch ein Zeichen für Wind.' },
      { t: 8.5, h: 'Warnwolken', p: 'Hohe Türme mit harten Rändern: Gewitter möglich. Kleine Türmchen am Morgen in mittlerer Höhe: Gewitter am Nachmittag wahrscheinlich.' },
      { t: 12.5, h: 'Linsen und Wolke am Start', p: 'Glatte Linsen über den Bergen zeigen starken Höhenwind, oft Föhn. Hängt eine Wolke am Startplatz: keine Sicht, nicht starten.' },
      { t: 16.5, h: 'Wenn die Sonne fehlt', p: 'Hohe Schleier schirmen die Sonne ab. Die Thermik wird schwächer, oft kommt eine Warmfront.' },
      { t: 20, h: 'Abstand halten', p: 'In Wolken fliegen ist verboten. Nahe der Basis kann es dich hineinsaugen: rechtzeitig wegfliegen oder abbauen.' },
    ],
    setup(env) {
      const H = A.helpers;
      env.glider();
      const E = [900, 650, 1700], BASE = 1000;
      const flat = [[3600, 700, 1], [4300, 1800, 2], [3300, 2700, 3], [2900, -100, 4]].map(([x, z, s]) => H.cumulus([x, BASE + (s % 2) * 30, z], 420, 130, s, 1));
      const street = Array.from({ length: 7 }, (_, i) => H.cumulus([2600 + i * 620, BASE + 20, -1500 - i * 40], 380, 160, 20 + i, 1));
      const cong = H.cumulus([3900, BASE, -3100], 900, 2300, 31, 1);
      const cast = []; for (let i = 0; i < 6; i++) { const c = H.cumulus([1600 + i * 260, 2000, -2700 + i * 60], 130, 150, 40 + i, 1); for (const q of c) q[3] *= 0.8; cast.push(...c); }
      const lens = []; for (const [cy, n] of [[2350, 9], [2560, 7], [2740, 5]]) for (let i = 0; i < n; i++) { const f = i / (n - 1) - 0.5; lens.push([-1500 + f * 260, cy, -2700 + f * 1500, 360 * Math.sqrt(Math.max(0.05, 1 - 3.2 * f * f)), [0.98, 0.98, 1]]); }
      const capFog = []; for (let i = 0; i < 14; i++) capFog.push([-60 + hash(i, 1) * 120, 10 + hash(i, 2) * 50, -60 + hash(i, 3) * 120, 45 + hash(i, 4) * 30, [0.95, 0.95, 0.96]]);
      const cirrus = []; for (let i = 0; i < 40; i++) cirrus.push([1500 + hash(i, 5) * 9000, 4400 + hash(i, 6) * 400, -6000 + hash(i, 7) * 12000, 500 + hash(i, 8) * 600, [1, 1, 1]]);
      const cu6 = H.cumulus([2350, BASE, 950], 520, 260, 51, 1);
      const KEYS = [[0, 20], [4, 22], [5.5, 44], [8.3, 44], [9.8, 66], [12.3, 66], [13.8, 120], [16.2, 120], [17.6, 82], [19.6, 82]];
      const azAt = t => { let k = 0; while (k < KEYS.length - 2 && KEYS[k + 1][0] < t) k++; const [t0, a0] = KEYS[k], [t1, a1] = KEYS[k + 1]; return mix(a0, a1, sstep(t0, t1, t)); };
      const fl = H.circleFlight({ c: [2350, 950], R: 45, rate: -32, y0: BASE - 140, climb: 4.2, phase: 0 });
      const out = t => { const t0 = 22.4; if (t < t0) return fl.Pa(t); const p0 = fl.Pa(t0), a = (-32 * t0) * D2R, d = [-Math.sin(a), 0, Math.cos(a)].map(v => -v); const s = t - t0; return [p0[0] + d[0] * 13 * s + 30 * s * s * 0, p0[1] - 2.8 * s, p0[2] + d[2] * 13 * s]; };
      const P = t => (t < 22.4 ? fl.Pa(t) : out(t));
      return {
        pose(t) { if (t < 19.3) return [null]; const fr = frameOnPath(P, t, { h: 0.25 }); return [{ X: fr, w: { theta: 2, brakeL: t < 22.4 ? 0.45 : 0.05, brakeR: 0.15, ears: sstep(22.6, 23.4, t) }, p: {} }]; },
        cam(t, c) {
          const az = azAt(t), el = -6, d = 900, ca = Math.cos(az * D2R), sa = Math.sin(az * D2R), ce = Math.cos(el * D2R), se = Math.sin(el * D2R);
          const pan = { tgt: [E[0] + ca * ce * d, E[1] - se * d, E[2] - sa * ce * d], az, el, dist: d };
          const k = sstep(19.3, 20.8, t);
          if (k <= 0) return { ...pan, minH: 5, near: 2 };
          const g = c.g[0], ch = { tgt: add(g.hang, [0, 14, 0]), az: 40 + t * 2, el: 4, dist: 115 };
          return { tgt: lerp3(pan.tgt, ch.tgt, k), az: mix(pan.az, ch.az, k), el: mix(pan.el, ch.el, k), dist: mix(pan.dist, ch.dist, k), minH: 5, near: 1 };
        },
        drawTrans(D, t) {
          const shade = sstep(16.6, 18.5, t) * (1 - sstep(19.6, 20.4, t));
          if (shade > 0) { const [sp, sc] = H.groundDisc(2500, 600, 3800, [0.05, 0.06, 0.1], 6, 40); D.tris(sp, sc, { alpha: 0.28 * shade }); D.cloud(cirrus, { alpha: 0.42 * shade, flat: 0.08 }); }
          for (const c of flat) D.cloud(c, { alpha: 0.95 * (1 - 0.3 * shade) });
          for (const c of street) D.cloud(c, { alpha: 0.95 });
          D.cloud(cong, { alpha: 0.97 }); D.cloud(cast, { alpha: 0.9 });
          D.cloud(lens, { alpha: 0.95, flat: 0.22 }); D.cloud(capFog, { alpha: 0.85 });
          D.cloud(cu6, { alpha: 0.95 });
          if (t < 4.6) { D.label([3600, BASE + 230, 700], 'flach, klare Basis: gut', 'ok'); D.label([3300, BASE - 60, 2700], 'über Kreten', ''); }
          if (t > 4.6 && t < 8.6) D.label([4200, BASE + 280, -1620], 'Wolkenstrasse: Linie und Wind', 'ok');
          if (t > 9.4 && t < 12.6) { D.label([3900, BASE + 2400, -3100], 'Turm, harte Ränder: Gewitter', 'warn'); D.label([2250, 2250, -2550], 'Türmchen am Morgen', 'warn'); }
          if (t > 13.5 && t < 16.6) { D.label([-1500, 2900, -2700], 'Linsen: starker Höhenwind', 'warn'); D.label([0, 120, 0], 'Wolke am Start: nicht starten', 'warn'); }
          if (t > 17.2 && t < 19.7) D.label([4500, 3000, -300], 'Schleier: Thermik wird schwach', 'info');
          if (t > 19.6) {
            const g = D.glider(0), dz = BASE - g.hang[1] - 7;
            D.label(add(g.hang, [0, -14, 0]), t < 22.4 ? `${Math.round(dz)} m unter der Basis` : 'wegfliegen, Ohren', t < 22.4 && dz < 60 ? 'warn' : 'ok');
          }
        },
      };
    },
  });

  // Inversion und Nebelmeer: Temperaturprofil, Deckel für die Thermik, ruhige Luft darüber, nie durch den Nebel
  def('inversion', {
    dur: 24, still: 14, focus: [900, 0], fogD: 1 / 15000,
    sky: ['#4f86cc', '#a9cbeb', '#f2f6f9'],
    light: { sun: [1.0, 0.95, 0.86], sky: [0.5, 0.58, 0.7] },
    sun: [-0.55, 0.42, 0.62],
    steps: [
      { t: 0, h: 'Was eine Inversion ist', p: 'Normalerweise wird es nach oben kälter. In einer Inversion wird es nach oben wärmer: Sie wirkt wie ein Deckel.' },
      { t: 4.5, h: 'Nebelmeer', p: 'Im Winter liegt unter einem Hoch kalte, feuchte Luft im Tal. Darunter Hochnebel, darüber Sonne. Von oben sieht das aus wie ein Meer.' },
      { t: 8.5, h: 'Deckel für die Thermik', p: 'Aufsteigende Luft kommt nicht durch. Sie ist an der Inversion nicht mehr wärmer als ihre Umgebung und breitet sich darunter aus.' },
      { t: 12.5, h: 'Ruhige Luft darüber', p: 'Über dem Nebelmeer ist die Luft meist ruhig: schöne, gemütliche Abgleiter. Im Zeitraffer.' },
      { t: 17.5, h: 'Nie durch den Nebel', p: 'Liegt der Landeplatz im Nebel, ist er für dich nicht erreichbar. Nur starten, wenn du sicher über dem Nebel landen kannst.' },
    ],
    setup(env) {
      const H = A.helpers;
      env.glider();
      const TOP = FLOOR + 260;
      const fog = H.fogLayer(700, 6900, -6800, 6800, TOP, { step: 430, seed: 8, mask: (x, z) => G(x, z) < TOP - 30 });
      const sheet = (() => { const P = [], Cc = [], s = 220; for (let x = 640; x < 7000; x += s) for (let z = -7000; z < 7000; z += s) { if (G(x + s / 2, z + s / 2) > TOP - 40) continue; const y = TOP - 30; P.push(x, y, z, x + s, y, z, x + s, y, z + s, x, y, z, x + s, y, z + s, x, y, z + s); for (let k = 0; k < 6; k++) Cc.push(0.92, 0.93, 0.95); } return [P, Cc]; })();
      const yl = G(600, 0) + 1;
      const LF = H.landingFlight({ pts: [[60, -10, 0], [700, -120, -150], [1500, -260, -300], [2300, -360, -150], [2400, -390, 200], [1900, -420, 300], [1300, -440, 150], [850, -462, 20], [600, yl, 0]], times: [0, 2.2, 4.6, 7, 8.4, 10.2, 12.4, 14.6, 16.8], vReal: 9 });
      const T0 = 2;
      const Tof = y => (y < TOP - 80 ? -3 + 0.6 * (y - FLOOR) / 100 : y < TOP + 20 ? mix(-1.9, 6, sstep(TOP - 80, TOP + 20, y)) : 6 - 0.65 * (y - TOP - 20) / 100);
      const GX = 1500, GZ = 1700, gx = T => GX + T * 45;
      const BUB = [1900, -150];
      return {
        pose(t) {
          if (t < T0) return [null];
          const st = LF.pose(t - T0); st.scale = mix(1, 5, sstep(20, 200, st.X.o[1] - G(st.X.o[0], st.X.o[2]))); return [st];
        },
        cam(t, c) {
          const W = { tgt: [1500, -480, 300], az: 96 + t * 0.5, el: 15, dist: 3300 }, L = { tgt: [606, yl + 2, 0], az: 70, el: 9, dist: 46 };
          const k = sstep(17, 19, t);
          return { tgt: lerp3(W.tgt, L.tgt, k), az: mix(W.az, L.az, k), el: mix(W.el, L.el, k), dist: mix(W.dist, L.dist, k), minH: 4, near: 0.5 };
        },
        drawTrans(D, t) {
          const fa = sstep(3.5, 6, t);
          if (fa > 0) { D.tris(sheet[0], sheet[1], { alpha: 0.9 * fa, mode: 1 }); D.cloud(fog, { alpha: 0.9 * fa, flat: 0.25 }); }
          const ga = 1 - sstep(8, 9, t);
          if (ga > 0) {                                                        // Temperaturprofil
            const P = [], Cc = [], w = [0.9 * ga, 0.92 * ga, 0.95 * ga], o = [1 * ga, 0.6 * ga, 0.25 * ga];
            P.push(gx(-6), FLOOR + 10, GZ, gx(-6), 450, GZ, gx(0), FLOOR + 10, GZ, gx(0), 450, GZ); Cc.push(...w, ...w, ...scl(w, 0.4), ...scl(w, 0.4));
            for (let y = FLOOR + 10; y < 440; y += 12) { P.push(gx(Tof(y)), y, GZ, gx(Tof(y + 12)), y + 12, GZ); Cc.push(...o, ...o); P.push(gx(Tof(y)) + 2, y, GZ, gx(Tof(y + 12)) + 2, y + 12, GZ); Cc.push(...o, ...o); }
            D.lines(P, Cc, { add: true });
            if (t < 8.4) { D.label([gx(-3), FLOOR + 90, GZ], '−3 °C unten', 'info'); D.label([gx(6), TOP + 40, GZ], '+6 °C: wärmer!', 'warn'); D.label([gx(2), 300, GZ], 'oben wieder kälter', ''); }
          }
          if (t > 8.5 && t < 13.5) {                                            // Blase unter dem Deckel
            const k = sstep(8.6, 11.2, t), y = mix(FLOOR + 20, TOP - 45, k), spread = sstep(10.6, 12.6, t), fade = 1 - sstep(12.6, 13.5, t);
            const b = []; for (let i = 0; i < 10; i++) { const a = i * 2.4, rr = mix(30, 220, spread) * (i ? 1 : 0); b.push([BUB[0] + Math.cos(a) * rr, y - spread * 10, BUB[1] + Math.sin(a) * rr, mix(45, 70, spread), [1.25, 0.85, 0.6]]); }
            D.cloud(b, { alpha: 0.4 * fade, flat: mix(0.9, 0.35, spread) });
            D.label([BUB[0], TOP + 40, BUB[1]], spread > 0.3 ? 'kommt nicht durch: breitet sich aus' : 'warme Luft steigt', spread > 0.3 ? 'warn' : 'ok');
          }
          if (t > 4.6 && t < 8.5) D.label([2600, TOP + 70, -700], 'Nebelmeer, oben flach', 'info');
          const g = D.glider(0);
          if (g && t > 12.5 && t < 17) D.label(add(g.hang, [0, -40, 0]), 'ruhige Luft über dem Nebel', 'ok');
          if (t > 17.5) { D.label([FIELD.x, TOP + 30, FIELD.z], 'Landeplatz im Nebel: nicht erreichbar', 'warn'); if (g && t > 19) D.label(add(g.hang, [0, 6, 0]), 'gelandet über dem Nebel', 'ok'); }
        },
      };
    },
  });

  /* ================= Regeln in der Schweiz ================= */

  // Ausweichregeln: Gegenverkehr, Hang, Thermik, Landung
  def('ausweichen', {
    dur: 27, still: 10, focus: [900, 300], fogD: 1 / 9000,
    steps: [
      { t: 0, h: 'Gegenverkehr', p: 'Zwei Schirme fliegen aufeinander zu: Beide weichen nach rechts aus. Vorher über die Schulter schauen.' },
      { t: 7.5, h: 'Am Hang', p: 'Wer den Hang rechts hat, hält seinen Kurs. Wer den Hang links hat, weicht nach rechts aus, weg vom Hang.' },
      { t: 13.5, h: 'In der Thermik', p: 'Wer zuerst kreist, bestimmt die Drehrichtung. Tangential einfliegen und gleich drehen wie die anderen.' },
      { t: 19.5, h: 'Bei der Landung', p: 'Wer tiefer ist, hat Vortritt. Der Höhere wartet und fliegt seine Volte etwas weiter.' },
    ],
    setup(env) {
      const H = A.helpers;
      env.glider(); env.glider({ type: env.wingType({ colors: 'rot' }), jacket: '#7a2b2b' }); env.glider({ type: env.wingType({ colors: 'gruen' }), jacket: '#2b5a3a' });
      const turn = t => 42 * pulse(0.6, 1.0, 2.1, 2.5, t) - 42 * pulse(3.3, 3.7, 4.8, 5.2, t);
      const A1 = H.simFlight({ dur: 9, start: [1255, -400, 300], yaw: 0, v: () => 10, turn, sink: () => 0 });
      const B1 = H.simFlight({ dur: 9, start: [1345, -400, 300], yaw: 180, v: () => 10, turn, sink: () => 0 });
      const ZS = 240, yS = x => G(x, 190) + 12, T2 = 7.5;
      const A2 = t => { const x = 572 - 10 * (t - T2); return [x, yS(x), ZS]; };
      const B2 = t => { const x = 428 + 10 * (t - T2); return [x, yS(x), ZS + 48 * pulse(T2 + 1.2, T2 + 3, T2 + 5.2, T2 + 7, t)]; };
      const C3 = [1600, -120], R = 30, W = -20, T3 = 13.5;
      const circ = (ph, y0) => t => { const a = (ph + W * (t - T3)) * D2R; return [C3[0] + R * Math.cos(a), y0 + 1.6 * (t - T3), C3[1] + R * Math.sin(a)]; };
      const A3 = circ(0, -300), B3 = circ(180, -312);
      const a0 = (90 + W * 3) * D2R, vC = [R * W * D2R * -Math.sin(a0), 0, R * W * D2R * Math.cos(a0)];
      const C3p = t => { const tau = t - T3; if (tau >= 3) return circ(90, -324)(t); const p = circ(90, -324)(T3 + 3); return [p[0] + vC[0] * (tau - 3), p[1] + 1.6 * (tau - 3) * 0, p[2] + vC[2] * (tau - 3)]; };
      const T4 = 19.5;
      const LA = H.landingFlight({ pts: [[1150, FLOOR + 85, 900], [1150, FLOOR + 40, 720], [1150, FLOOR + 1, 575]], times: [0, 4, 7], vReal: 9 });
      const LB = H.landingFlight({ pts: [[1260, FLOOR + 150, 1000], [1320, FLOOR + 115, 860], [1210, FLOOR + 82, 790], [1300, FLOOR + 45, 700], [1240, FLOOR + 1, 605]], times: [0, 2.6, 4.6, 7, 9.6], vReal: 9 });
      const ph = t => (t < T2 ? 0 : t < T3 ? 1 : t < T4 ? 2 : 3);
      const fly = (P, t, brk = 0.12) => ({ X: frameOnPath(P, t, { h: 0.25 }), w: { theta: 2, brakeL: brk, brakeR: brk }, p: { head: 6 } });
      return {
        pose(t) {
          const k = ph(t);
          if (k === 0) return [{ X: H.flightFrame(A1, t), w: { theta: 2, brake: 0.12 }, p: {} }, { X: H.flightFrame(B1, t), w: { theta: 2, brake: 0.12 }, p: {} }, null];
          if (k === 1) return [fly(A2, t), fly(B2, t), null];
          if (k === 2) return [fly(A3, t, 0.3), fly(B3, t, 0.3), fly(C3p, t, 0.2)];
          return [LA.pose(t - T4), LB.pose(t - T4), null];
        },
        cam(t, c) {
          const K = [
            { tgt: [1300, -398, 300], az: 92, el: 9, dist: 52 },
            { tgt: [500, yS(500) + 4, ZS + 15], az: 84, el: 7, dist: 62 },
            { tgt: [C3[0], -300 + 1.6 * (t - T3), C3[1]], az: 50 + t * 2, el: 13, dist: 62 },
            { tgt: [1200, FLOOR + 30, 760], az: 270, el: 8, dist: 120 },
          ];
          const k = ph(t), b = [0, T2, T3, T4][k], prev = K[Math.max(0, k - 1)], cur = K[k], f = k ? sstep(b, b + 0.01, t) : 1;
          if (k === 3) { const m = lerp3(c.g[0].hang, c.g[1].hang, 0.5); return { tgt: add(m, [0, 3, 0]), az: 300, el: 10, dist: 40 + 0.5 * len(sub(c.g[0].hang, c.g[1].hang)), minH: 3, near: 0.5 }; }
          return { ...cur, tgt: lerp3(prev.tgt, cur.tgt, f), minH: 4, near: 0.5 };
        },
        drawOpaque(D, t) { if (ph(t) === 3) H.landingT(D, 1150, 600, Math.PI / 2, 1.2); },
        drawTrans(D, t) {
          const k = ph(t), g = [0, 1, 2].map(i => D.glider(i));
          const lb = (i, txt, kind = '', dy = -7) => { if (g[i]) D.label(add(g[i].hang, [0, dy, 0]), txt, kind); };
          if (k === 0) { if (t > 0.6 && t < 6.5) { lb(0, 'nach rechts', 'ok'); lb(1, 'nach rechts', 'ok'); } }
          if (k === 1) { lb(0, 'Hang rechts: Kurs halten', 'ok', -8); if (t > T2 + 0.8) lb(1, 'Hang links: weicht aus', 'info', -8); }
          if (k === 2) { lb(0, 'kreist links', ''); if (t < T3 + 3.2) lb(2, 'tangential, gleiche Richtung', 'ok'); }
          if (k === 3) { const ya = g[0].hang[1], yb = g[1].hang[1]; if (t < T4 + 9) { lb(0, 'tiefer: Vortritt', 'ok', -12); lb(1, 'höher: wartet', 'info', -14); } }
        },
      };
    },
  });

  // Lufträume: Klasse G, CTR, TMA, gesperrtes Gebiet, Sichtflug, DABS
  const BOXES = { ctr: { x0: 1700, x1: 3100, z0: -3300, z1: -1900, y0: FLOOR - 5, y1: 150, col: [0.3, 0.5, 1] }, tma: { x0: 600, x1: 6200, z0: -3600, z1: 900, y0: 380, y1: 1500, col: [0.35, 0.55, 1] }, lsr: { x0: 3300, x1: 4500, z0: 900, z1: 2300, y0: -700, y1: 650, col: [1, 0.25, 0.25] } };
  function boxTris(b, wallsOnly) {
    const P = [], q = (a, b2, c, d) => P.push(...a, ...b2, ...c, ...a, ...c, ...d);
    const v = (x, y, z) => [x, y, z], { x0, x1, z0, z1, y0, y1 } = b;
    q(v(x0, y0, z0), v(x1, y0, z0), v(x1, y1, z0), v(x0, y1, z0)); q(v(x0, y0, z1), v(x1, y0, z1), v(x1, y1, z1), v(x0, y1, z1));
    q(v(x0, y0, z0), v(x0, y0, z1), v(x0, y1, z1), v(x0, y1, z0)); q(v(x1, y0, z0), v(x1, y0, z1), v(x1, y1, z1), v(x1, y1, z0));
    if (!wallsOnly) { q(v(x0, y0, z0), v(x1, y0, z0), v(x1, y0, z1), v(x0, y0, z1)); q(v(x0, y1, z0), v(x1, y1, z0), v(x1, y1, z1), v(x0, y1, z1)); }
    return P;
  }
  function boxEdges(b) {
    const { x0, x1, z0, z1, y0, y1 } = b, P = [], c = [x0, x1], d = [z0, z1];
    for (const x of c) for (const z of d) P.push(x, y0, z, x, y1, z);
    for (const y of [y0, y1]) { P.push(x0, y, z0, x1, y, z0, x0, y, z1, x1, y, z1, x0, y, z0, x0, y, z1, x1, y, z0, x1, y, z1); }
    return P;
  }
  def('luftraum', {
    dur: 25, still: 12, focus: [1800, -400], fogD: 1 / 22000,
    steps: [
      { t: 0, h: 'Klasse G', p: 'Vom Boden bis 600 m über Grund ist der Luftraum unkontrolliert: Hier fliegst du ohne Freigabe. Im Zeitraffer.' },
      { t: 5, h: 'CTR und TMA', p: 'Eine Kontrollzone (CTR) reicht bis zum Boden. Eine TMA beginnt erst in der Höhe. Ohne Funk ist Klasse C und D für dich verboten: Unter der TMA-Untergrenze bleiben.' },
      { t: 10.5, h: 'Gesperrte Gebiete', p: 'Ein rotes Gebiet (LS-R) ist verboten, solange es aktiv ist. Also früh abdrehen.' },
      { t: 15.5, h: 'Sichtflugregeln', p: 'Über 300 m über Grund: 1,5 km Sicht, 1500 m seitlich und 300 m vertikal Abstand zu Wolken.' },
      { t: 20, h: 'Vor jedem Flug', p: 'Luftraumkarte und das tägliche Bulletin DABS anschauen. Die Zeiten und Höhen ändern sich von Tag zu Tag.' },
    ],
    setup(env) {
      const H = A.helpers;
      env.glider();
      const P2 = [[80, 0], [700, 80], [1250, 150], [1450, 250], [1550, 150], [1450, 50], [1350, 150], [1450, 250], [1550, 150], [1450, 50], [1350, 150], [1450, 250], [2100, 620], [2700, 930], [3000, 760], [3060, 420], [2950, -100], [2700, -700]];
      const path = pathByLength(P2.map(p => [p[0], 0, p[1]]), false);
      const yAt = t => (t < 4 ? mix(-15, -260, t / 4) : t < 11.5 ? mix(-260, 260, sstep(4, 11.5, t)) : 260 - 9 * (t - 11.5));
      const P = t => { const q = path(clamp(t / 24, 0, 1) * path.L); return [q[0], yAt(t), q[2]]; };
      const plane = t => [mix(6200, -400, t / 25), 950, mix(-3200, 700, t / 25)];
      const cu = H.cumulus([2300, 650, 1500], 520, 260, 61, 1);
      const gSheet = (() => { const Q = [], Cc = [], s = 260; for (let x = 300; x < 5600; x += s) for (let z = -3600; z < 3200; z += s) { const p = (a, b) => [a, G(a, b) + 600, b]; Q.push(...p(x, z), ...p(x + s, z), ...p(x + s, z + s), ...p(x, z), ...p(x + s, z + s), ...p(x, z + s)); for (let k = 0; k < 6; k++) Cc.push(0.3, 0.85, 0.45); } return [Q, Cc]; })();
      return {
        pose(t) { return [{ X: frameOnPath(P, t, { h: 0.12, k: 1 / 300 }), scale: 9, noShadow: true, w: { theta: 2, brakeL: t > 4 && t < 11.5 ? 0.45 : 0.1, brakeR: 0.12 }, p: {} }]; },
        cam(t, c) { return { tgt: [2600, -80, -400], az: 60 + t * 0.5, el: 21, dist: 6300, minH: 60, near: 10 }; },
        drawTrans(D, t) {
          const gA = 0.13 * (t < 5 ? 1 : 0.55);
          D.tris(gSheet[0], gSheet[1], { alpha: gA });
          const show = (b, a, walls) => { const Cc = []; const T = boxTris(b, walls); for (let i = 0; i < T.length / 3; i++) Cc.push(...b.col); D.tris(T, Cc, { alpha: a }); const E = boxEdges(b), Ec = []; for (let i = 0; i < E.length / 3; i++) Ec.push(...scl(b.col, Math.min(1, a * 5))); D.lines(E, Ec, { add: true }); };
          const ct = sstep(4.6, 6, t), ls = sstep(10, 11.5, t) * (t > 20 ? 0.6 + 0.4 * Math.sin(t * 6) : 1);
          if (ct > 0) { show(BOXES.ctr, 0.16 * ct, false); show(BOXES.tma, 0.1 * ct, false); }
          if (ls > 0) show(BOXES.lsr, 0.2 * ls, false);
          D.cloud(cu, { alpha: 0.95 });
          const pl = plane(t), f = nrm(sub(plane(t + 0.1), pl)), r = nrm(crs(f, [0, 1, 0])), S = 9;
          const M = (o, a, b, c2) => basis(scl(f, a * S), [0, b * S, 0], scl(r, c2 * S), o);
          D.box(M(pl, 6, 0.7, 0.7), [0.95, 0.95, 0.95], { spec: 0.4 }); D.box(M(add(pl, scl(f, 0.5 * S)), 1.1, 0.12, 6.5), [0.92, 0.92, 0.94]); D.box(M(add(pl, add(scl(f, -5.2 * S), [0, 1.2 * S, 0])), 0.8, 1.1, 0.12), [0.85, 0.2, 0.2]); D.box(M(add(pl, scl(f, -5.2 * S)), 0.6, 0.1, 2.2), [0.92, 0.92, 0.94]);
          const g = D.glider(0), gp = g.hang;
          if (t < 5) D.label([900, G(900, -1500) + 600, -1500], 'Klasse G: bis 600 m über Grund', 'ok');
          if (t > 5.5 && t < 10.5) { D.label([2400, 220, -2600], 'CTR: bis zum Boden, Funk nötig', 'info'); D.label([1200, 420, -1200], 'TMA: Untergrenze', 'info'); D.label(add(gp, [0, -90, 0]), yAt(t) > 150 ? `${Math.round(380 - yAt(t))} m unter der TMA` : 'du', 'ok'); }
          if (t > 4 && t < 15) D.label(add(pl, [0, 60, 0]), 'Flugzeug: rechnet nicht mit dir', 'warn');
          if (t > 11 && t < 20) { D.label([3900, 700, 1600], 'LS-R aktiv: verboten', 'warn'); if (t > 13.5 && t < 15.5) D.label(add(gp, [0, -90, 0]), 'früh abdrehen', 'ok'); }
          if (t > 15.5 && t < 20) { const Q = [], Qc = []; Q.push(...gp, 2300, 650, 1500); Qc.push(1, 1, 1, 1, 1, 1); D.lines(Q, Qc, { add: true }); D.label([2300, 980, 1500], '1500 m seitlich, 300 m darunter', 'info'); }
          if (t > 20) { D.label([3900, 700, 1600], 'DABS: heute 09:00 bis 17:00 aktiv', 'warn'); D.label([1200, 420, -1200], 'Karte: Untergrenze 1200 m über Tal', 'info'); }
        },
      };
    },
  });

  /** Gämse aus einfachen Formen. run 0..1, phase für die Beine. */
  function drawChamois(D, x, z, yaw, run, phase, look = 0, S = 1) {
    const f = [Math.cos(yaw), 0, Math.sin(yaw)], r = [-f[2], 0, f[0]], y = G(x, z), c = [0.42, 0.3, 0.2], dk = [0.18, 0.14, 0.1];
    const P = (a, b, h) => [x + (f[0] * a + r[0] * b) * S, y + h * S, z + (f[2] * a + r[2] * b) * S];
    const bob = run * 0.08 * Math.abs(Math.sin(phase));
    D.sph(basis(scl(f, 0.62 * S), [0, 0.32 * S, 0], scl(r, 0.27 * S), P(0, 0, 0.82 + bob)), c, { spec: 0.1 });
    D.sph(segM(P(0.55, 0, 0.95 + bob), P(0.78, 0, 1.25 + bob - 0.3 * look), 0.13 * S), c);
    D.sph(basis(scl(f, 0.2 * S), [0, 0.13 * S, 0], scl(r, 0.11 * S), P(0.85, 0, 1.25 + bob - 0.3 * look)), dk);
    for (const [a, b, ph] of [[0.4, 0.15, 0], [0.4, -0.15, Math.PI], [-0.4, 0.15, Math.PI], [-0.4, -0.15, 0]]) {
      const sw = Math.sin(phase + ph) * 0.35 * run; D.cyl(segM(P(a, b, 0.7 + bob), P(a + sw, b, 0.02), 0.045 * S), dk);
    }
  }
  Object.assign(A.helpers, { drawChamois });

  // Wildschutz und Kabel: Wildruhezone, Tiere flüchten, Kabel und Seile, Landung mit Abstand zu den Masten
  def('wild-kabel', {
    dur: 25, still: 7, focus: [700, 400], fogD: 1 / 6000,
    steps: [
      { t: 0, h: 'Schutzgebiete', p: 'Wildruhezonen und Schutzgebiete sind verbindlich, oft im Winter und Frühling. Du findest sie auf map.geo.admin.ch und in der AFC-Karte.' },
      { t: 3.5, h: 'Rücksicht auf Tiere', p: 'Nicht tief über Tiere fliegen und nicht über ihnen kreisen. Werden sie unruhig oder flüchten sie: sofort abdrehen.' },
      { t: 11, h: 'Kabel sind oft unsichtbar', p: 'Achte auf Masten, Schneisen und Seilbahnstationen. Heuseile und Materialseilbahnen fehlen oft auf jeder Karte.' },
      { t: 16, h: 'Am Landeplatz zuerst Kabel suchen', p: 'Masten am Feldrand heissen: Dort hängen Kabel. Mit Abstand anfliegen, nur auf gemähten Wiesen landen.' },
    ],
    setup(env) {
      const H = A.helpers;
      env.glider(); env.glider({ type: env.wingType({ colors: 'gelb' }), jacket: '#3a3f6b' });
      const ZONE = [[440, 215], [720, 215], [740, 380], [420, 390]];
      const herd = Array.from({ length: 6 }, (_, i) => ({ x: 520 + hash(i, 1) * 80, z: 270 + hash(i, 2) * 70, yaw: hash(i, 3) * 6.28 }));
      const scare = t => sstep(5.4, 6.2, t);
      const bad = t => { const x = 640 - 11 * (t - 2), z = 300 + 70 * sstep(6.4, 9, t) * 1.0; return [x, Math.max(G(x, z), G(x, z - 40)) + 26 + 40 * sstep(6.4, 9, t), z + 0]; };
      const good = t => { const x = 300 + 12 * t; return [x, -150 + 0 * t, 700]; };
      const MC = { a: [880, FLOOR + 3, 430], b: [520, 0, 300] }; MC.b[1] = G(520, 300) + 4;
      const LF = H.landingFlight({ pts: [[700, FLOOR + 90, 545], [880, FLOOR + 45, 555], [1040, FLOOR + 12, 560], [1170, FLOOR + 1, 560]], times: [0, 4, 7, 9.2], vReal: 9 });
      const T4 = 14.5;
      return {
        pose(t) {
          if (t < 11) return [{ X: frameOnPath(bad, t, { h: 0.3 }), w: { theta: 2, brake: 0.15 }, p: {} }, { X: frameOnPath(good, t, { h: 0.3 }), w: { theta: 2, brake: 0.1 }, p: {} }];
          if (t < T4) return [null, null];
          return [LF.pose(t - T4), null];
        },
        cam(t, c) {
          const A0 = { tgt: [580, G(580, 300) + 15, 300], az: 62, el: 16, dist: 200 };
          const A1 = { tgt: [565, G(565, 300) + 13, 300], az: 70 + t * 1.5, el: 9, dist: 34 };
          const B0 = { tgt: [1060, FLOOR + 18, 580], az: 128, el: 12, dist: 190 };
          const m = (a, b, k) => ({ tgt: lerp3(a.tgt, b.tgt, k), az: mix(a.az, b.az, k), el: mix(a.el, b.el, k), dist: mix(a.dist, b.dist, k) });
          return { ...m(m(A0, A1, sstep(3, 4.5, t)), B0, sstep(10.6, 12.4, t)), minH: 3, near: 0.4 };
        },
        drawOpaque(D, t) {
          herd.forEach((a, i) => { const s = scare(t), run = s, x = a.x - 0 * s, z = a.z - 28 * Math.max(0, t - 5.6) * s * (0.8 + 0.4 * hash(i, 4)), yaw = mix(a.yaw, -Math.PI / 2 + 0.3 * (hash(i, 5) - 0.5), s); drawChamois(D, x, Math.max(200, z), yaw, run, t * 9 + i, (1 - s) * (0.5 + 0.5 * Math.sin(t * 0.7 + i)), 2); });
          H.drawPowerLine(D, CABLE.x0, CABLE.x1, CABLE.z, CABLE.h);
          D.box(boxM(MC.a, 0.6, 1.5, 0.6), [0.5, 0.5, 0.52]); D.box(boxM(MC.b, 0.6, 1.5, 0.6), [0.5, 0.5, 0.52]);
          D.lines([...add(MC.a, [0, 1.5, 0]), ...add(MC.b, [0, 1.5, 0])], [0.1, 0.1, 0.1, 0.1, 0.1, 0.1]);
        },
        drawTrans(D, t) {
          const zn = []; ZONE.forEach((p, i) => zn.push(p)); zn.push(ZONE[0]);
          const [zp, zc] = H.terrainLine(zn, 1.5, [1, 0.55, 0.2], 10); D.lines(zp, zc, { add: true });
          const Q = [], Qc = []; for (let k = 0; k < 16; k++) { const f = k / 15, a = [mix(440, 720, f), 0, 215], b = [mix(420, 740, f), 0, 385]; for (let s = 0; s < 8; s++) { const p0 = lerp3(a, b, s / 8), p1 = lerp3(a, b, (s + 1) / 8); p0[1] = G(p0[0], p0[2]) + 1; p1[1] = G(p1[0], p1[2]) + 1; if (s % 2) { Q.push(...p0, ...p1); Qc.push(0.6, 0.35, 0.1, 0.6, 0.35, 0.1); } } } D.lines(Q, Qc, { add: true });
          const hl = pulse(11.2, 11.8, 15.5, 16.5, t) * (0.6 + 0.4 * Math.sin(t * 7));
          if (hl > 0) { const P = [], Cc = []; for (const dz of [-2.8, 0, 2.8]) for (let k = 0; k < 24; k++) { const x0 = mix(CABLE.x0, CABLE.x1, k / 24), x1 = mix(CABLE.x0, CABLE.x1, (k + 1) / 24); P.push(x0, G(x0, CABLE.z) + CABLE.h - 1.5, CABLE.z + dz, x1, G(x1, CABLE.z) + CABLE.h - 1.5, CABLE.z + dz); Cc.push(1 * hl, 0.4 * hl, 0.2 * hl, 1 * hl, 0.4 * hl, 0.2 * hl); } P.push(...add(MC.a, [0, 1.5, 0]), ...add(MC.b, [0, 1.5, 0])); Cc.push(hl, 0.4 * hl, 0.2 * hl, hl, 0.4 * hl, 0.2 * hl); D.lines(P, Cc, { add: true }); }
          if (t < 3.5) D.label([580, G(580, 300) + 30, 300], 'Wildruhezone', 'warn');
          const g0 = D.glider(0), g1 = D.glider(1);
          if (t > 3.5 && t < 11) {
            if (t > 5.6) D.label([560, G(560, 280) + 4, 280], 'Tiere flüchten', 'warn');
            if (g0 && t > 6.4) D.label(add(g0.hang, [0, -6, 0]), 'sofort abdrehen', 'ok');
            if (g1) D.label(add(g1.hang, [0, -6, 0]), 'mit Abstand: gut', 'ok');
          }
          if (t > 11.5 && t < 16.5) { D.label([1200, G(1200, CABLE.z) + 26, CABLE.z], 'Masten = Kabel', 'warn'); D.label(lerp3(MC.a, MC.b, 0.5), 'Materialseil: auf keiner Karte', 'warn'); }
          if (t > 16.5 && g0) D.label(add(g0.hang, [0, -9, 0]), t < T4 + 9 ? 'parallel, mit Abstand zum Kabel' : 'gemähte Wiese', 'ok');
        },
      };
    },
  });

  /* ================= Material ================= */

  // Schirmwahl: EN-A bis D nebeneinander, gleiche Böe, andere Reaktion
  const CLASSES = [
    { id: 'EN-A', o: { cells: 34, span: 10.2, c0: 2.9, colors: 'gruen' }, txt: '', short: 'EN-A · unter 20 h/Jahr', fold: 0.3, dur: 0.9, yaw: 6 },
    { id: 'EN-B', o: { cells: 44, span: 11, c0: 2.72, colors: 'afc' }, txt: '', short: 'EN-B · ab 20 bis 30 h', fold: 0.42, dur: 1.2, yaw: 14 },
    { id: 'EN-C', o: { cells: 58, span: 11.9, c0: 2.42, colors: 'lila' }, txt: '', short: 'EN-C · über 50 h', fold: 0.56, dur: 1.6, yaw: 32 },
    { id: 'EN-D', o: { cells: 72, span: 12.7, c0: 2.12, colors: 'rot' }, txt: '', short: 'EN-D · ab 100 h', fold: 0.74, dur: 2.2, yaw: 70 },
  ];
  def('schirmwahl', {
    dur: 22, still: 3, focus: [900, 300], fogD: 1 / 7000,
    steps: [
      { t: 0, h: 'Vier Klassen', p: 'Von EN-A bis EN-D. Wichtig ist, wie viele Stunden du in den letzten zwei Jahren wirklich geflogen bist.' },
      { t: 5.5, h: 'Schlanker heisst anspruchsvoller', p: 'Mehr Zellen und eine schlankere Form bringen Leistung. Dafür reagiert der Schirm schneller und verlangt mehr von dir.' },
      { t: 10, h: 'Gleiche Böe, andere Reaktion', p: 'Alle vier klappen in derselben Böe ein. Der A-Schirm öffnet ruhig, der D-Schirm dreht weg und schiesst vor.' },
      { t: 16, h: 'Ehrlich wählen', p: 'Startgewicht in der Mitte bis im oberen Teil des Bereichs. Probefliegen, wenn möglich in Thermik. Fähigkeiten kann man nicht kaufen.' },
    ],
    setup(env) {
      const H = A.helpers;
      CLASSES.forEach(c => env.glider({ type: env.wingType(c.o) }));
      const TG = 10.6;
      const fl = CLASSES.map((c, i) => {
        const ft = t => pulse(TG + 0.05 * i, TG + 0.2 + 0.05 * i, TG + c.dur, TG + c.dur + 0.5, t);
        const p1 = t => pulse(TG + 0.1, TG + 0.4, TG + c.dur * 0.8, TG + c.dur * 0.8 + 0.4, t), p2 = t => pulse(TG + c.dur + 0.5, TG + c.dur + 1, TG + c.dur + 2.2, TG + c.dur + 2.8, t);
        let i1 = 0, i2 = 0; for (let q = 0; q < 2200; q++) { i1 += p1(q / 100); i2 += p2(q / 100); }
        const turn = t => -c.yaw * 1.4 * p1(t) + c.yaw * 1.4 * (i1 / i2) * p2(t);       // dreht weg und wieder zurück auf Kurs
        const sim = H.simFlight({ dur: 22, start: [500, -380, 230 + i * 24], yaw: 0, v: () => 10 + i * 0.5, turn, sink: t => 1 + 2.5 * ft(t) * c.fold });
        return { c, ft, sim };
      });
      return {
        pose(t) {
          return fl.map(({ c, ft, sim }, i) => {
            const f = ft(t), dive = pulse(TG + c.dur, TG + c.dur + 0.4, TG + c.dur + 1, TG + c.dur + 1.8, t) * c.fold;
            const fr = H.flightFrame(sim, t, { pitch: -14 * dive });
            return { X: fr, w: { theta: 2 + 8 * f * c.fold - 18 * dive, fold: c.fold * f, foldSide: -1, roll: 0.25 * f * c.fold, brakeR: 0.1 + 0.35 * f, brakeL: 0.1, flutter: 0.3 * f }, p: { lean: -12 + 6 * f } };
          });
        },
        cam(t, c) {
          const cx = c.g.reduce((s, g) => add(s, g.hang), [0, 0, 0]).map(v => v / 4);
          const k = pulse(5.2, 6.4, 9.4, 10.4, t);
          return { tgt: add(cx, [3, 6, 0]), az: mix(168, 200, k), el: mix(4, 55, k), dist: mix(40, 44, k), minH: 4, near: 0.4 };
        },
        drawTrans(D, t) {
          CLASSES.forEach((c, i) => {
            const g = D.glider(i); if (!g) return;
            if (t < 5.4 || (t > 15.6 && (i === 0 || i === 3))) D.label(add(g.hang, [0, 9 + (i % 2) * 5, 0]), t > 15.6 ? [c.id + ' · passt den meisten', c.id + ' · für Regelmässige', c.id + ' · nur mit viel Praxis', c.id + ' · für Profis'][i] : c.short, i > 1 && t > 15.6 ? 'warn' : '');
            if (t > 6.4 && t < 9.4) D.label(add(g.hang, [0, 9 + (i % 2) * 4, 0]), `${c.id} · ${c.o.cells} Zellen`, '');
            if (t > 10.8 && t < 15.4) D.label(add(g.hang, [0, 9 + (i % 2) * 5, 0]), [`A: öffnet ruhig`, `B: kurz unruhig`, `C: dreht weg`, `D: dreht stark, schiesst vor`][i], i > 1 ? 'warn' : 'ok');
          });
          if (t < 10.4) { const P = [], Cc = []; H.arrowLines(P, Cc, [440, -360, 210], [440, -360, 210], [1, 1, 1]); }
          if (t > 10.4 && t < 11.4) { const P = [], Cc = []; for (let i = 0; i < 40; i++) { const g = D.glider(i % 4); const a = add(g.hang, [-20 + hash(i, 1) * 10, 6 + hash(i, 2) * 6, -6 + hash(i, 3) * 12]); P.push(...a, ...add(a, [5, 0, 0])); Cc.push(0, 0, 0, 0.8, 0.9, 1); } D.lines(P, Cc, { add: true }); D.label(add(D.glider(1).hang, [-14, 14, 13]), 'Böe', 'info'); }
        },
      };
    },
  });

  // Gurtzeug, Retter und Checks: Einstellung, Protektor, Retter-Griff, Leinen, Vorflugcheck
  def('gurtzeug-retter', {
    dur: 22, still: 9.5, focus: [0, 0],
    steps: [
      { t: 0, h: 'Gurtzeug einstellen', p: 'Lass es von einer Fachperson auf dich einstellen: Sitzposition, Rückenlehne, Beingurte. Den Brustgurt nach Handbuch.' },
      { t: 5, h: 'Protektor', p: 'Ein Airbag muss sich füllen können, ein Schaumprotektor darf nicht zerdrückt sein.' },
      { t: 8.5, h: 'Retter', p: 'Lüften und neu packen alle 6, spätestens alle 12 Monate. Der Griff muss im Sitzen gut erreichbar sein, Retter und Gurtzeug müssen zusammenpassen.' },
      { t: 12.5, h: 'Schirm', p: 'Nachprüfung nach Herstellerangabe: Leinen, Tuch und Trimmung. Nach Baum- oder Wasserlandung sofort prüfen lassen. Trocken und dunkel lagern.' },
      { t: 17, h: 'Vor jedem Flug', p: 'Beingurte, Retter-Griff und Splint, Leinen und Tragegurte: jedes Mal, ohne Ausnahme.' },
    ],
    setup(env) {
      const H = A.helpers;
      env.glider();
      const st0 = standing(-6, 0, 0), hipP = { sit: 0, lean: 2, gait: 0, amp: 0, phase: 0 }, hip = [-6, H.hipOnGround(-6, 0, hipP), 0];
      const F = [1, 0, 0], R = [0, 0, 1], U = [0, 1, 0], at = (a, b, c) => add(hip, add(scl(F, a), add(scl(U, b), scl(R, c))));
      const parts = { leg: at(0.12, -0.16, 0.13), chest: at(0.12, 0.33, 0), res: at(-0.02, 0.0, 0.26), prot: at(-0.25, -0.2, 0), riser: add(st0.X.o, [0, 0.35, 0.22]), lines: [-11, 3.4, 0] };
      const CHECK = [['Beingurte zu', parts.leg], ['Brustgurt zu', parts.chest], ['Retter-Griff und Splint', parts.res], ['Leinen und Tragegurte frei', parts.riser]];
      return {
        pose(t) { return [standing(-6, 0, 0, { head: t > 17 ? 10 : 0 })]; },
        cam(t, c) {
          const K = [[0, { tgt: at(0.1, 0.1, 0), az: 192, el: 6, dist: 4.2 }], [4.6, { tgt: at(0.1, 0.1, 0), az: 192, el: 6, dist: 4.2 }], [5.6, { tgt: at(-0.2, -0.1, 0), az: 25, el: 4, dist: 4 }], [8.1, { tgt: at(-0.2, -0.1, 0), az: 25, el: 4, dist: 4 }], [9.1, { tgt: at(0, 0, 0.2), az: 100, el: 6, dist: 3.6 }], [12.1, { tgt: at(0, 0, 0.2), az: 100, el: 6, dist: 3.6 }], [13.3, { tgt: [-10, 1.6, 0], az: 180, el: 24, dist: 13 }], [16.6, { tgt: [-10, 1.6, 0], az: 180, el: 24, dist: 13 }], [17.8, { tgt: at(0, 0.1, 0), az: 150, el: 8, dist: 4.8 }], [22, { tgt: at(0, 0.1, 0), az: 215, el: 8, dist: 4.8 }]];
          let k = 0; while (k < K.length - 2 && K[k + 1][0] < t) k++;
          const [t0, a] = K[k], [t1, b] = K[k + 1], f = sstep(t0, t1, t);
          return { tgt: lerp3(a.tgt, b.tgt, f), az: mix(a.az, b.az, f), el: mix(a.el, b.el, f), dist: mix(a.dist, b.dist, f), minH: 0.6, near: 0.1, fov: 46 };
        },
        drawTrans(D, t) {
          const ring = (p, col, r = 0.1) => { const P = [], Cc = [], a = 0.6 + 0.4 * Math.sin(t * 5); for (let k = 0; k < 20; k++) { const a0 = k / 20 * 6.283, a1 = (k + 1) / 20 * 6.283; for (const [u, v] of [[R, U], [F, U]]) { P.push(...add(p, add(scl(u, Math.cos(a0) * r), scl(v, Math.sin(a0) * r))), ...add(p, add(scl(u, Math.cos(a1) * r), scl(v, Math.sin(a1) * r)))); Cc.push(...scl(col, a), ...scl(col, a)); } } D.lines(P, Cc, { add: true }); };
          const L = (p, txt, kind, d = [0, 0.25, 0]) => { ring(p, kind === 'warn' ? [1, 0.4, 0.3] : [0.3, 0.9, 1]); D.label(add(p, d), txt, kind); };
          if (t < 5) { L(parts.leg, 'Beingurte', 'info', [0, -0.05, 0.3]); L(parts.chest, 'Brustgurt', 'info'); }
          else if (t < 8.5) L(parts.prot, 'Protektor', 'info', [0, -0.1, 0]);
          else if (t < 12.5) { L(parts.res, 'Retter-Griff', 'info'); if (t > 10) D.label(add(parts.res, [0, -0.25, 0]), 'packen alle 6 bis 12 Monate', ''); }
          else if (t < 17) { D.label(parts.lines, 'Leinen, Tuch, Trimmung prüfen', 'info'); D.label(add(parts.riser, [0, 0.6, 0]), 'Tragegurte', ''); }
          else CHECK.forEach(([txt, p], i) => { const on = t > 17.4 + i * 1.05; ring(p, on ? [0.3, 1, 0.5] : [1, 1, 1], 0.08); D.label(at(0, 1.6 + 0.34 * (3 - i), 0), (on ? '✓ ' : '') + txt, on ? 'ok' : ''); });
        },
      };
    },
  });

})();
