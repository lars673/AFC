import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { LESSONS, SECTIONS, checkLessons, quizItems, isReady, lessonById } from '../lib/lernen.js';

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
  const app = fs.readFileSync(new URL('../app.js', import.meta.url), 'utf8');
  assert.match(html, /data-tab="learn"/);
  assert.doesNotMatch(html, /data-tab="lage"/);
  assert.match(html, /src="\/lernen\.js"/);
  assert.match(app, /fold\('lage', 'Lage der Region'/);
  assert.match(app, /'learn', 'day', 'book', 'group', 'profile'\]\.includes\(t\)/);
});

test('Lernen 3D: Vorwärtsstart als eigene Szene, Ablauf fest (Spulen, Zeitlupe), Seite und Auslieferung', async () => {
  const src = fs.readFileSync(new URL('../lernen-3d.js', import.meta.url), 'utf8');
  const win = {};
  new Function('window', 'document', src)(win, undefined);
  const A = win.AFCLearn3D;
  assert.deepEqual(A.scenes, ['start']);
  const { STEPS, T_END, buildTimeline } = A._test;
  assert.ok(STEPS.every((s, i) => i === 0 || s.t > STEPS[i - 1].t) && STEPS.at(-1).t < T_END);
  const { hz, tl: a } = buildTimeline(), b = buildTimeline().tl;
  assert.deepEqual(a.at(-1), b.at(-1));
  const at = t => a[Math.round(t * hz)];
  assert.ok(at(1).theta > 80, 'Schirm liegt zu Beginn am Boden');
  assert.ok(Math.abs(at(7.5).theta) < 15, 'Schirm steht beim Entscheid über dem Piloten');
  assert.ok(!at(10).airborne && at(16).airborne, 'Abheben erst nach dem Beschleunigen');
  const l = lessonById('start-vorwaerts');
  assert.ok(l.blocks.some(b => b.anim3d === 'start'));
  assert.ok(checkLessons([{ ...l, blocks: [...l.blocks, { anim3d: 'gibtsnicht' }] }]).some(e => /3D-Szene/.test(e)));
  const sw = fs.readFileSync(new URL('../sw.js', import.meta.url), 'utf8');
  const server = fs.readFileSync(new URL('../server.js', import.meta.url), 'utf8');
  assert.match(sw, /'\/lernen-3d\.js'/);
  assert.match(server, /\['\/lernen-3d\.js', \['lernen-3d\.js'/);
});
