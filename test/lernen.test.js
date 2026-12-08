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
