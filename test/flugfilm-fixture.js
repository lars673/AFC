// Künstlicher, aber realistischer Thermikflug ab Grindelwald First (für Flugfilm-Tests und Vorschau):
// Start, Gleiten, starker Bart (2,6 m/s) mit Versatz, Talquerung, schwächerer Bart, Abgleiten mit Achten, Landung in Grund.
const pad = (n, w) => String(Math.round(n)).padStart(w, '0');
function coord(v, degW, pos, neg) {
  const a = Math.abs(v), d = Math.floor(a), m = (a - d) * 60000;
  return pad(d, degW) + pad(m, 5) + (v >= 0 ? pos : neg);
}
const D2R = Math.PI / 180, M_LAT = 111320;
export function makeFirstIgc({ date = '140726', startUtc = 10 * 3600 + 5 * 60 } = {}) {
  const lines = ['AXXX AFC Test', `HFDTEDATE:${date},01`, 'HFPLTPILOTINCHARGE: Test Pilot', 'HFGTYGLIDERTYPE: Advance Pi 3'];
  const lat0 = 46.65745, lon0 = 8.0551333, mLon = M_LAT * Math.cos(lat0 * D2R);
  let x = 0, z = 0, alt = 2123, s = startUtc, hd = 215;
  const fix = () => {
    const t = s % 86400, lat = lat0 - z / M_LAT, lon = lon0 + x / mLon;
    lines.push(`B${pad(t / 3600 | 0, 2)}${pad((t % 3600) / 60 | 0, 2)}${pad(t % 60, 2)}${coord(lat, 2, 'N', 'S')}${coord(lon, 3, 'E', 'W')}A${pad(alt - 25, 5)}${pad(alt, 5)}`);
    s++;
  };
  const fly = (secs, { v = 10, sink = 1.1, turn = 0, wx = 0, wz = 0, to = null } = {}) => {
    for (let i = 0; i < secs; i++) {
      if (to) { const want = Math.atan2(to[0] - x, -(to[1] - z)) / D2R; let d = want - hd; while (d > 180) d -= 360; while (d < -180) d += 360; hd += Math.max(-6, Math.min(6, d)); }
      hd += turn;
      x += Math.sin(hd * D2R) * v + wx; z += -Math.cos(hd * D2R) * v + wz; alt -= sink; fix();
    }
  };
  for (let i = 0; i < 60; i++) fix();                                    // am Start
  fly(8, { v: 4, sink: 0 });                                             // Anlauf
  fly(110, { v: 10.5, sink: 1.2, to: [-700, 900] });                     // weg vom Hang
  fly(300, { v: 8, sink: -2.6, turn: 18, wx: 0.6, wz: -0.5 });          // starker Bart, Versatz nach Nordosten
  fly(260, { v: 11, sink: 1.25, to: [-3600, 2300] });                    // Querung Richtung Männlichen
  fly(220, { v: 8, sink: -1.4, turn: -17, wx: 0.5, wz: -0.4 });         // schwächerer Bart
  fly(330, { v: 11.5, sink: 1.35, to: [-1700, 3900] });                  // zurück über Grindelwald
  for (let k = 0; k < 4; k++) fly(70, { v: 9.5, sink: 1.6, turn: k % 2 ? -5 : 5 });   // Achten über dem Landeplatz
  fly(90, { v: 9, sink: 1.5, to: [-1980, 4140] });                       // Landeanflug Grund
  while (alt > 955) fly(1, { v: 8, sink: 1.4, to: [-1980, 4180] });
  alt = 950;
  for (let i = 0; i < 60; i++) fix();                                    // gelandet
  return lines.join('\r\n') + '\r\n';
}
