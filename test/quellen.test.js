// 13.0 Saubere Daten: jede mitgelieferte Software und Schrift steht mit Lizenz auf /quellen.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const html = readFileSync(new URL('../quellen.html', import.meta.url), 'utf8');
const NAME = { leaflet: 'Leaflet', three: 'three.js', 'mp4-muxer': 'mp4-muxer', qrcode: 'qrcode', fonts: 'Open Font License', sterne: 'd3-celestial' };

test('Quellenseite nennt jede Bibliothek aus vendor/', () => {
  for (const d of readdirSync(new URL('../vendor/', import.meta.url))) {
    assert.ok(NAME[d], 'neue Bibliothek vendor/' + d + ': bitte in quellen.html und hier eintragen');
    assert.ok(html.includes(NAME[d]), d + ' fehlt auf /quellen');
  }
});

test('Quellenseite nennt das SLF mit Link und Lizenz', () => {
  const li = html.split('<li>').find(x => x.includes('WSL-Institut SLF'));
  assert.ok(li && li.includes('https://www.slf.ch/') && li.includes('CC BY 4.0'));
});

test('Quellenseite nennt jede Schriftfamilie', () => {
  const css = readFileSync(new URL('../vendor/fonts/fonts.css', import.meta.url), 'utf8');
  const fams = new Set([...css.matchAll(/font-family:\s*['"]?([^;'"]+)/g)].map(m => m[1].trim()));
  assert.ok(fams.size > 0);
  for (const f of fams) assert.ok(html.includes(f), 'Schrift ' + f + ' fehlt auf /quellen');
});
