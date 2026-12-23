// Französisch, Italienisch und Englisch: Wörterbücher, Übersetzer (lib/i18n.js), Sprache im Konto und in den Push-Meldungen.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { uebersetzer, muster, serverT, spracheAus, istSprache } from '../lib/i18n.js';
import { cleanUserPrefs } from '../lib/auth.js';

const DIR = path.join(import.meta.dirname, '..', 'i18n');
const read = f => JSON.parse(fs.readFileSync(path.join(DIR, f), 'utf8'));
const ph = s => (s.match(/\{\d+\}/g) || []).sort().join(',');

for (const lang of ['fr', 'it', 'en']) {
  test(`i18n ${lang}: Wörterbücher gültig, Platzhalter gleich, keine leeren Werte`, () => {
    for (const f of [`${lang}.json`, `${lang}-lernen.json`]) {
      const d = read(f);
      const keys = Object.keys(d).filter(k => !k.startsWith('_'));
      assert.ok(keys.length > (f.includes('lernen') ? 2500 : 3500), `${f}: zu wenige Einträge (${keys.length})`);
      for (const k of keys) {
        assert.equal(typeof d[k], 'string', `${f}: ${k}`);
        assert.ok(d[k].trim(), `${f}: leerer Wert für «${k}»`);
        assert.equal(ph(d[k]), ph(k), `${f}: Platzhalter in «${k}»`);
        assert.ok(!/ß/.test(d[k]), `${f}: ß in «${k}»`);
      }
    }
    assert.ok(read(`${lang}.json`)._keep.includes('Niesen'), 'Namen der Startplätze bleiben stehen');
  });
}

test('i18n: Windrichtungen (deutsch O = Ost, französisch und italienisch O = West)', () => {
  const fr = uebersetzer(read('fr.json')), it = uebersetzer(read('it.json'));
  for (const [de, f, i] of [['SO', 'SE', 'SE'], ['SW', 'SO', 'SO'], ['O', 'E', 'E'], ['W', 'O', 'O'], ['NO', 'NE', 'NE'], ['NW', 'NO', 'NO'], ['WSW', 'OSO', 'OSO'], ['OSO', 'ESE', 'ESE']]) {
    assert.equal(fr(de), f, `fr ${de}`); assert.equal(it(de), i, `it ${de}`);
  }
  assert.equal(fr('SO/SSO/S'), 'SE/SSE/S', 'Listen von Richtungen');
  assert.equal(fr('km/h SSW'), 'km/h SSO', 'Messwert mit Richtung');
  assert.equal(it('12 km/h SO'), '12 km/h SE');
  assert.equal(fr('Wind 12 km/h aus SO'), 'Vent 12 km/h du SE');
  const en = uebersetzer(read('en.json'));
  for (const [de, e] of [['SO', 'SE'], ['SW', 'SW'], ['O', 'E'], ['W', 'W'], ['NO', 'NE'], ['NNO', 'NNE'], ['OSO', 'ESE'], ['WSW', 'WSW']]) assert.equal(en(de), e, `en ${de}`);
  assert.equal(en('SO/SSO/S'), 'SE/SSE/S');
  assert.equal(en('12 km/h SO'), '12 km/h SE');
  assert.equal(en('Wind 12 km/h aus SO'), 'Wind 12 km/h from SE');
});

test('i18n: Muster, Satzteile, Namen und Unbekanntes', () => {
  const fr = uebersetzer(read('fr.json'), read('fr-lernen.json'));
  assert.equal(fr('6 Min. Lesen'), '6 min de lecture');
  assert.equal(fr('3 von 5'), '3 sur 5');
  assert.equal(fr('Niesen'), 'Niesen', 'Startplatz bleibt');
  assert.equal(fr('Grindelwald First'), 'Grindelwald First');
  assert.equal(fr('xyz Unbekanntes 123'), 'xyz Unbekanntes 123', 'Unbekanntes bleibt, wie es ist');
  assert.equal(fr('Vorwärtsstart'), fr('Vorwärtsstart'));
  assert.match(fr('Vorwärtsstart'), /dos voile/, 'Vorwärtsstart = décollage dos voile');
  assert.match(fr('Rückwärtsstart'), /face voile/, 'Rückwärtsstart = décollage face voile');
  // Ein Muster schluckt keinen deutschen Rest
  const t = uebersetzer({ 'Wind {0}': 'Vent {0}' });
  assert.equal(t('Wind 20 km/h'), 'Vent 20 km/h');
  assert.equal(t('Wind und Regen'), 'Wind und Regen');
  const m = muster('{0} Min. Lesen');
  assert.ok(m.re.test('6 Min. Lesen'));
});

test('i18n: fast alle Texte der App, des Servers und von Lernen sind übersetzt', () => {
  const de = read('de.json');
  for (const lang of ['fr', 'it', 'en']) {
    const t = uebersetzer(read(`${lang}.json`), read(`${lang}-lernen.json`));
    // Übrig bleiben Namen, Fachwörter, die gleich heissen, und technische Texte (Kopfzeilen, SQL)
    // Englisch: viele Wörter heissen gleich (April, Tandem, Lee, Wind), darum zählt der Server dort ab 85 %
    for (const [g, min] of [['app', 95], ['server', lang === 'en' ? 85 : 88], ['lernen', 97]]) {
      const ks = Object.keys(de[g]).filter(k => !/\{\d\}/.test(k));
      const ok = ks.filter(k => t(k) !== k).length;
      assert.ok(100 * ok / ks.length >= min, `${lang} ${g}: nur ${(100 * ok / ks.length).toFixed(1)} % übersetzt`);
    }
  }
});

test('i18n: Sprache aus dem Browser, im Konto gespeichert, für Push-Meldungen', async () => {
  assert.equal(spracheAus('fr-CH,fr;q=0.9,de;q=0.8'), 'fr');
  assert.equal(spracheAus('it-IT'), 'it');
  assert.equal(spracheAus('en-US,en'), 'en');
  assert.equal(spracheAus('es-ES,es'), 'de');
  assert.ok(istSprache('it')); assert.ok(istSprache('en')); assert.ok(!istSprache('es'));
  assert.equal(cleanUserPrefs({ lang: 'fr' }).lang, 'fr');
  assert.equal(cleanUserPrefs({ lang: 'xx' }).lang, null);
  const t = await serverT('it', DIR);
  assert.notEqual(t('Benachrichtigungen funktionieren. So meldet sich AFC bei einem guten Flugtag, bei Föhn und wenn der Retter gepackt werden muss.'), 'Benachrichtigungen funktionieren. So meldet sich AFC bei einem guten Flugtag, bei Föhn und wenn der Retter gepackt werden muss.');
  assert.equal((await serverT('de', DIR))('Föhn'), 'Föhn');
});
