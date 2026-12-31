import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { appQuelle } from './app-quelle.js';
import { LESSONS, SECTIONS, ANIM_3D, checkLessons, quizItems, isReady, lessonById } from '../lib/lernen.js';

test('Lernen: alle Lektionen vollständig und eindeutig (Stufe, Gefahr, Warnkasten, Quellen, Quiz)', () => {
  assert.deepEqual(checkLessons(), []);
  assert.ok(LESSONS.filter(isReady).length >= 2);
  for (const s of SECTIONS) assert.ok(LESSONS.some(l => l.sec === s.id), `Sparte ${s.id} ist leer`);
});

test('Lernen: Prüfung findet Fehler (fehlender Warnkasten, doppelte Quiz-id, Acro ohne Warnung zuoberst)', () => {
  const ok = lessonById('heli');
  const bad = { ...ok, id: 'x', blocks: ok.blocks.filter(b => !b.warn), quiz: ok.quiz };
  const err = checkLessons([ok, bad]);
  assert.ok(err.some(e => /Sicherheitskasten/.test(e)));
  assert.ok(err.some(e => /Quiz-id doppelt/.test(e)));
  assert.ok(err.some(e => /Warnkasten zuoberst/.test(e)));
});

test('Lernen: Quizfragen je Thema für den Flugschul-Modus, richtige Antwort zuerst', () => {
  const th = quizItems('thermal');
  assert.ok(th.length >= 2 && th.every(q => q.topic === 'thermal' && q.lesson && q.opts.length >= 2));
  assert.ok(quizItems().length >= th.length);
});

test('Lernen: Reiter ersetzt Lage, Lage-Tabelle steckt aufklappbar im Entscheid', () => {
  const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const app = appQuelle();
  assert.match(html, /data-tab="learn"/);
  assert.doesNotMatch(html, /data-tab="lage"/);
  assert.doesNotMatch(html, /src="\/lernen\.js"/);                          // Inhalte laden erst beim Öffnen (schnellerer Start)
  assert.match(fs.readFileSync(new URL('../lernen-ui.js', import.meta.url), 'utf8'), /import\('\/lernen\.js'\)/);
  assert.match(app, /fold\('lage', 'Lage der Region'/);
  assert.match(app, /'learn', 'go', 'book', 'group', 'profile'\]\.includes\(t\)/);   // «Flugtag» heisst seit AFC Go «go»
});

test('Lernen 3D: jede Szene gehört zu einer Seite, Abläufe fest, Vorwärtsstart wie geprüft, Auslieferung', async () => {
  const src = fs.readFileSync(new URL('../lernen-3d.js', import.meta.url), 'utf8') + fs.readFileSync(new URL('../lernen-3d-szenen.js', import.meta.url), 'utf8');
  const win = {};
  new Function('window', 'document', src)(win, undefined);
  const A = win.AFCLearn3D;
  assert.deepEqual([...A.scenes].sort(), [...ANIM_3D].sort(), 'Szenen und Liste in lib/lernen.js stimmen überein');
  for (const l of LESSONS) {
    const ids = l.blocks.filter(b => b.anim3d).map(b => b.anim3d);
    assert.ok(ids.length <= 1, `${l.id}: höchstens eine 3D-Szene`);
  }
  // Jede Szene: Schritte geordnet, alles endlich und bei gleicher Zeit gleich (deterministisch)
  const env = () => ({ glider: () => 0, wingType: o => ({ ...o }), G: A.U.G, FLOOR: A.U.FLOOR, FIELD: A.U.FIELD, CABLE: A.U.CABLE, LAKE: A.U.LAKE });
  const finite = v => (Array.isArray(v) ? v.every(finite) : typeof v === 'number' ? Number.isFinite(v) : true);
  for (const id of A.scenes) {
    const S = A.scene(id);
    assert.ok(S.steps.length >= 2 && S.steps.every((s, i) => i === 0 || s.t > S.steps[i - 1].t) && S.steps.at(-1).t < S.dur, `${id}: Schritte`);
    const a = S.setup(env()), b = S.setup(env());
    for (const t of [0, S.dur * 0.31, S.dur * 0.62, S.dur - 0.01]) {
      const pa = a.pose(t), pb = b.pose(t);
      assert.deepEqual(JSON.stringify(pa), JSON.stringify(pb), `${id}: gleiche Zeit, gleiche Lage`);
      for (const st of pa) if (st) assert.ok(finite(st.X.o) && finite(st.X.f) && finite(st.X.u), `${id} @${t}: Lage endlich`);
    }
  }
  const st = A.scene('start').setup(env()), a = st.timeline, hz = st.hz;
  const at = t => a[Math.round(t * hz)];
  assert.ok(at(1).theta > 80, 'Schirm liegt zu Beginn am Boden');
  assert.ok(Math.abs(at(7.5).theta) < 15, 'Schirm steht beim Entscheid über dem Piloten');
  assert.ok(!at(10).airborne && at(16).airborne, 'Abheben erst nach dem Beschleunigen');
  for (const id of ANIM_3D) assert.ok(LESSONS.some(l => l.blocks.some(b => b.anim3d === id)), `Szene ${id} wird auf keiner Seite gezeigt`);
  const l = lessonById('start-vorwaerts');
  assert.ok(l.blocks.some(b => b.anim3d === 'start'));
  assert.ok(checkLessons([{ ...l, blocks: [...l.blocks, { anim3d: 'gibtsnicht' }] }]).some(e => /3D-Szene/.test(e)));
  const sw = fs.readFileSync(new URL('../sw.js', import.meta.url), 'utf8');
  const server = fs.readFileSync(new URL('../server.js', import.meta.url), 'utf8');
  const ui = fs.readFileSync(new URL('../lernen-ui.js', import.meta.url), 'utf8');
  // Ersatztechnik für Geräte ohne WebGL 2: nicht vorab im Speicher, sondern erst bei Bedarf (danach offline wie alles andere)
  assert.doesNotMatch(sw, /'\/lernen-3d\.js'/); assert.doesNotMatch(sw, /'\/lernen-3d-szenen\.js'/);
  assert.match(server, /\['\/lernen-3d\.js', \['lernen-3d\.js'/); assert.match(server, /\['\/lernen-3d-szenen\.js', \['lernen-3d-szenen\.js'/);
  assert.match(ui, /lernen-3d-szenen\.js/);
});

test('Lernen Fotos: nur freie Lizenzen mit Urheber, Dateien vorhanden (gross und klein), Wetterseiten zeigen zuerst ein Foto', async () => {
  const { PHOTO_LIC } = await import('../lib/lernen.js');
  for (const ok of ['CC BY-SA 4.0', 'CC BY 2.0', 'CC0', 'Public domain']) assert.ok(PHOTO_LIC.test(ok), ok);
  for (const bad of ['CC BY-NC 4.0', 'CC BY-ND 3.0', 'CC BY-NC-SA 2.0', 'Fair use', '']) assert.ok(!PHOTO_LIC.test(bad), bad);
  const bad = structuredClone(LESSONS.find(l => l.blocks.some(b => b.photos)));
  bad.blocks.find(b => b.photos).photos[0].lic = 'CC BY-NC 2.0';
  assert.ok(checkLessons([bad]).some(e => /Lizenz/.test(e)));
  let n = 0;
  for (const l of LESSONS) for (const b of l.blocks) for (const f of b.photos || []) {
    n++;
    for (const v of [f.file, f.file.replace(/\.jpg$/, '-640.jpg')]) assert.ok(fs.existsSync(new URL(`../lernen-fotos/${v}`, import.meta.url)), v);
  }
  assert.ok(n >= 6, 'mindestens 6 Fotos');
  for (const id of ['foehn', 'gewitter', 'wolken', 'inversion']) {
    const l = lessonById(id), iP = l.blocks.findIndex(b => b.photos), i3 = l.blocks.findIndex(b => b.anim3d);
    assert.ok(iP >= 0 && iP < i3, `${id}: Foto vor dem 3D-Schema`);
  }
});

test('Lernen Theorie: Schemabilder vorhanden und genutzt, neue Bereiche gefüllt, Theorie-Seiten ohne 3D mit echtem Foto', async () => {
  const { FIGS } = await import('../lib/lernen.js');
  const src = fs.readFileSync(new URL('../lernen-ui.js', import.meta.url), 'utf8');
  const win = {};
  new Function('window', 'matchMedia', 'localStorage', src)(win, () => ({ matches: false }), { getItem: () => null, setItem() {} });
  assert.deepEqual([...win.AFCLearnUI.figs].sort(), [...FIGS].sort(), 'lernen-ui.js zeichnet genau die Schemabilder aus lib/lernen.js');
  for (const f of FIGS) assert.ok(LESSONS.some(l => l.blocks.some(b => b.fig === f)), `Schemabild ${f} wird nirgends gezeigt`);
  assert.ok(checkLessons([{ ...lessonById('polare'), id: 'x', quiz: [] , blocks: [...lessonById('polare').blocks, { fig: 'gibtsnicht' }] }]).some(e => /Schemabild/.test(e)));
  for (const s of ['fliegen', 'mensch']) assert.ok(LESSONS.filter(l => l.sec === s && isReady(l)).length >= 3, `Bereich ${s}`);
  for (const l of LESSONS.filter(isReady)) {
    if (l.blocks.some(b => b.anim3d)) continue;
    assert.ok(l.blocks.some(b => b.photos), `${l.id}: Theorie-Seite ohne echtes Foto`);
  }
  for (const id of ['talwind', 'talwind-beo', 'luftschichtung', 'fronten', 'wind-lesen']) assert.ok(lessonById(id).blocks.some(b => b.photos), `${id}: Foto`);
  assert.ok(LESSONS.filter(isReady).length >= 54);
});

test('Lernen realistische 3D-Szenen: Liste in lernen-ui passt zu den Szenen, Daten und Routen vorhanden', async () => {
  const src = fs.readFileSync(new URL('../lernen-ui.js', import.meta.url), 'utf8');
  const win = {};
  new Function('window', 'matchMedia', 'localStorage', src)(win, () => ({ matches: false }), { getItem: () => null, setItem() {} });
  const { SCENES } = await import('../lernen-real-szenen.js');
  assert.ok(win.AFCLearnUI.real.length >= 1);
  for (const id of win.AFCLearnUI.real) {
    assert.ok(SCENES[id], `realistische Szene ${id} fehlt`);
    assert.ok(ANIM_3D.includes(id), `${id}: bisherige Szene als Rückfall fehlt`);
    const S = SCENES[id];
    assert.ok(S.dur > 0 && S.steps.length >= 2 && S.steps[0].t === 0 && typeof S.setup === 'function', `${id}: Aufbau`);
    for (let i = 1; i < S.steps.length; i++) assert.ok(S.steps[i].t > S.steps[i - 1].t && S.steps[i].t < S.dur, `${id}: Schritte in Reihenfolge`);
  }
  const meta = JSON.parse(fs.readFileSync(new URL('../lernen-3d/gelaende.json', import.meta.url), 'utf8'));
  const server = fs.readFileSync(new URL('../server.js', import.meta.url), 'utf8');
  assert.equal(fs.statSync(new URL('../lernen-3d/gelaende.bin', import.meta.url)).size, meta.nx * meta.ny * 2, 'Geländedatei passt zur Beschreibung');
  for (const w of new Set(['sued', ...Object.values(SCENES).map(s => s.wind).filter(Boolean)])) {
    assert.equal(fs.statSync(new URL(`../lernen-3d/wind-${w}.bin`, import.meta.url)).size, meta.wind.nx * meta.wind.ny * 2, `Winddatei ${w} passt zur Beschreibung`);
    assert.ok(server.includes(`'/lernen-3d/wind-${w}.bin'`), `Route für Wind ${w}`);
  }
  for (const r of ['/lernen-real.js', '/lernen-real-szenen.js', '/lernen-schirm.js', '/vendor/three/three.module.js', '/vendor/three/three.core.js', '/vendor/three/addons/objects/Sky.js', '/lernen-3d/gelaende.bin', '/lernen-3d/wind-sued.bin', '/lernen-3d/gelaende.json'])
    assert.ok(server.includes(`'${r}'`), `Route ${r}`);
  // Module importieren nur eigene Dateien (CSP: script-src 'self', keine Import-Map)
  for (const f of ['lernen-real.js', 'lernen-schirm.js', 'vendor/three/addons/objects/Sky.js']) {
    const t = fs.readFileSync(new URL('../' + f, import.meta.url), 'utf8');
    for (const m of t.matchAll(/^(?:import|\}).*from\s+'([^']+)'/gm)) assert.ok(/^(\/|\.\.?\/)/.test(m[1]), `${f}: Import ${m[1]} ohne Pfad`);
  }
});
