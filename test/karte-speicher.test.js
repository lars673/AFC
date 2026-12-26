import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

// Karte ohne Warten (13.12.1): swisstopo-Kacheln bleiben auf dem Handy (sw.js), die erste Ansicht wird still vorgeladen (app-karte.js).
const sw = fs.readFileSync(new URL('../sw.js', import.meta.url), 'utf8');
const rx = new RegExp(sw.match(/const KARTE_RX = \/(.+)\/;/)[1]);

test('Kartenspeicher: nur die festen swisstopo-Grundkarten, nichts, was sich stündlich ändert', () => {
  for (const l of ['pixelkarte-farbe', 'pixelkarte-grau', 'swissimage']) assert.ok(rx.test(`/1.0.0/ch.swisstopo.${l}/default/current/3857/10/534/361.jpeg`), l);
  assert.ok(!rx.test('/1.0.0/ch.meteoschweiz.messwerte/default/current/3857/10/534/361.png'), 'Wetterebenen nie');
  assert.ok(!rx.test('/1.0.0/ch.swisstopo.pixelkarte-farbe/default/20200101/3857/10/534/361.jpeg'), 'nur «current»');
  assert.ok(!rx.test('/1.0.0/ch.bazl.luftfahrthindernis/default/current/3857/10/534/361.png'), 'Hindernisse nie (ändern sich)');
});

test('Kartenspeicher bleibt beim Update erhalten, ist begrenzt und wird nach 30 Tagen erneuert', () => {
  assert.match(sw, /k !== KARTE &&/);
  const max = Number(sw.match(/KARTE_MAX = (\d+)/)[1]);
  assert.ok(max > 200 && max <= 2000, 'höchstens rund 60 MB');
  assert.match(sw, /KARTE_ALT = 30 \* 864e5/);
  assert.match(sw, /'X-AFC-At'/, 'eigener Zeitstempel, «Date» ist von anderen Seiten nicht lesbar');
});

test('Vorladen: gleiche Kachelrechnung wie Leaflet (Web-Mercator, 256 px)', () => {
  const src = fs.readFileSync(new URL('../app-karte.js', import.meta.url), 'utf8');
  const px = eval(src.match(/const px = (\(lat, lon, z\) => \{.+?\});/)[1]);
  // Vergleich mit der bekannten Kachelformel (OpenStreetMap «slippy map»), unabhängig geschrieben
  const ref = (lat, lon, z) => { const n = 2 ** z, r = lat * Math.PI / 180; return [Math.floor((lon + 180) / 360 * n), Math.floor((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * n)]; };
  for (const [lat, lon, z] of [[46.948, 7.447, 10], [46.686, 7.863, 10], [46.62, 7.85, 12], [46.0, 9.0, 9]]) assert.deepEqual(px(lat, lon, z).map(v => Math.floor(v / 256)), ref(lat, lon, z), `${lat}/${lon}/${z}`);
  assert.deepEqual(ref(46.948, 7.447, 10), [533, 360]);   // Bern
  assert.match(src, /navigator\.connection\?\.saveData/, 'nicht bei «Daten sparen»');
});
