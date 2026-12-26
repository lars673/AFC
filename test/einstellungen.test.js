import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { appQuelle } from './app-quelle.js';

const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const css = fs.readFileSync(new URL('../app.css', import.meta.url), 'utf8');
const app = appQuelle();
const fn = name => { const i = app.indexOf(`function ${name}(`); assert.ok(i > 0, name); return app.slice(i, app.indexOf('\n}\n', i)); };

test('Einstellungen: eigener Reiter in der Leiste, Gruppe und Flugtag oben im Profil', () => {
  const tabs = [...html.matchAll(/<button role="tab" data-tab="(\w+)"/g)].map(m => m[1]);
  assert.deepEqual(tabs, ['decide', 'map', 'book', 'learn', 'go', 'settings']);
  assert.match(html, /id="v-settings"/);
  assert.match(css, /\.tabs \[data-tab="go"\] \{ display: none; \}\nhtml\.has-go \.tabs \[data-tab="go"\] \{ display: flex; \}/);   // AFC Go nur in der iPhone-App
  const profil = fn('renderProfile');
  for (const v of ['group', 'go', 'settings']) assert.ok(profil.includes(`data-act="awgo" data-v="${v}"`), v);
});

test('Einstellungen: alles, was man ändern kann, steht dort und nicht mehr doppelt im Profil', () => {
  const s = fn('renderSettings'), p = fn('renderProfile');
  for (const x of ['data-act="layoutset"', 'data-act="theme"', 'data-act="langset"', 'data-act="motion"', 'data-act="skyset3d"', 'data-act="hapticset"', 'data-act="glowset"', 'data-act="w3set"', 'id="pushPanel"', 'id="wgPanel"', 'id="statusPanel"', 'id="techPanel"', 'data-act="intro"', 'data-act="wipe"']) {
    assert.ok(s.includes(x), 'fehlt in den Einstellungen: ' + x);
    assert.ok(!p.includes(x), 'doppelt im Profil: ' + x);
  }
  for (const x of ['pilotPanel()', 'persPanel', 'accountPanel()']) assert.ok(p.includes(x), 'fehlt im Profil: ' + x);
  assert.doesNotMatch(app, /Profil › (Darstellung|Sprache|Hilfe|Benachrichtigungen|iPhone-Widget)/);
});

test('Einführung: zeigt beim ersten Start und einmal für alle bisherigen Piloten, wo die Einstellungen sind', () => {
  const list = n => app.slice(app.indexOf(`const ${n} = [`), app.indexOf('\n];', app.indexOf(`const ${n} = [`)));
  for (const n of ['INTRO', 'INTRO_FIRST', 'INTRO_NEU']) assert.match(list(n), /«Einstellungen» in der Leiste.*'set'\]/s, n);
  assert.match(app, /const INTRO_VER = 3;/);
  assert.match(app, /store\.get\('intro'\) === 2 \? INTRO_NEU : INTRO_FIRST/);
});
