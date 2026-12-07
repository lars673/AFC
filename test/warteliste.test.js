import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanEmail, cleanEntry, parseForm, startHtml, founderLeft, FOUNDER_MAX } from '../lib/warteliste.js';

test('Warteliste: E-Mail, Formular, Honigtopf, Gebiet nur aus der Liste', () => {
  assert.equal(cleanEmail(' Pilot@Example.CH '), 'pilot@example.ch');
  for (const bad of ['', 'a@b', 'a b@c.ch', '<x>@y.ch', 'x'.repeat(120) + '@a.ch']) assert.equal(cleanEmail(bad), null, bad);
  const f = parseForm('email=thierry%40test.ch&name=Thierry&area=niederhorn&school=on&von=Ab12cd&website=');
  const r = cleanEntry(f, new Set(['niederhorn']));
  assert.deepEqual(r.entry, { email: 'thierry@test.ch', name: 'Thierry', area: 'niederhorn', ref: 'ab12cd', school: true });
  assert.equal(cleanEntry({ ...f, area: 'mond' }, new Set(['niederhorn'])).entry.area, null);
  assert.equal(cleanEntry({ ...f, von: '../x' }).entry.ref, null);
  assert.ok(cleanEntry({ email: 'x' }).error);
  assert.equal(cleanEntry({ email: 'a@b.ch', website: 'spam' }).bot, true);
});

test('Warteliste: Seite ohne Skript, Gründerplätze, Danke-Seite, kein Preis genannt', () => {
  const h = startHtml({ count: 12, areas: [{ id: 'a', name: 'Beatenberg <x>' }], von: 'ab12cd' });
  assert.match(h, /action="\/start"/); assert.match(h, /Noch <b>288<\/b> frei/); assert.match(h, /value="ab12cd"/);
  assert.ok(!/<script/i.test(h)); assert.ok(h.includes('Beatenberg &lt;x&gt;')); assert.ok(!/CHF/.test(h), 'Preis entscheidet Lars noch');
  assert.equal(founderLeft(FOUNDER_MAX + 5), 0);
  assert.ok(!/Gründerplatz<\/b> mit/.test(startHtml({ count: 400 })));
  assert.match(startHtml({ done: { place: 7, founder: true } }), /Platz <b>7<\/b>.*Gründerplatz/s);
  assert.match(startHtml({ msg: 'Bitte <b>' }), /Bitte &lt;b&gt;/);
});
