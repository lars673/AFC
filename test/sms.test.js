// Notfall-SMS (lib/sms.js): Nummern, Text, Versand über ASPSMS, Schutz gegen Missbrauch.
import test from 'node:test';
import assert from 'node:assert/strict';
import { e164, cleanFrom, gsmText, alarmSms, clearSms, smsConfig, sendSms, smsBlocked, smsCredits, SMS } from '../lib/sms.js';

test('Nummern: Schweizer Schreibweisen, Ausland, Unsinn', () => {
  assert.equal(e164('079 123 45 67'), '+41791234567');
  assert.equal(e164('+41 (0)79'), null);
  assert.equal(e164('+41 79 123 45 67'), '+41791234567');
  assert.equal(e164('0041 79 123 45 67'), '+41791234567');
  assert.equal(e164('078/111.22.33'), '+41781112233');
  assert.equal(e164('+49 151 2345 6789'), '+4915123456789');
  assert.equal(e164('079 123 45'), null, 'zu kurz für die Schweiz');
  assert.equal(e164('791234567'), null, 'ohne 0 oder + unklar');
  assert.equal(e164('Mia'), null);
  assert.equal(e164(''), null);
});

test('Absender und Text im SMS-Zeichensatz', () => {
  assert.equal(cleanFrom(''), 'AFC Notfall');
  assert.equal(cleanFrom('AFC-Notfall-Dienst!'), 'AFCNotfallD');
  assert.equal(gsmText('«Hilfe» – 1 234 m · ok…'), '"Hilfe" - 1 234 m - ok...');
  assert.equal(gsmText('Grüsse aus Zürich, Zweisimmen über 1500 m ü. M.'), 'Grüsse aus Zürich, Zweisimmen über 1500 m ü. M.');
  const a = alarmSms('NOTFALL Gleitschirm: Lars.\nKoordinaten LV95 2’631’000 / 1’171’000');
  assert.match(a, /^NOTFALL Gleitschirm: Lars\./);
  assert.match(a, /2'631'000/);
  assert.match(a, /Antworten auf diese SMS kommen nicht an\.$/);
  assert.match(clearSms('Lars'), /^Entwarnung von AFC Go: Lars hat gemeldet/);
});

test('Zugang nur mit Benutzer und Passwort', () => {
  assert.equal(smsConfig({}), null);
  assert.equal(smsConfig({ AFC_SMS_USER: 'u' }), null);
  assert.deepEqual(smsConfig({ AFC_SMS_USER: 'u', AFC_SMS_PASS: 'p', AFC_SMS_URL: 'http://x/' }), { user: 'u', pass: 'p', from: 'AFC Notfall', url: 'http://x' });
});

test('Versand: Anfrage wie ASPSMS sie will, Fehler werden gemeldet', async () => {
  const cfg = { user: 'u', pass: 'p', from: 'AFC Notfall', url: 'http://sms' };
  let got;
  const ok = async (url, o) => { got = { url, body: JSON.parse(o.body) }; return { ok: true, status: 200, json: async () => ({ StatusCode: '1', StatusInfo: 'OK' }) }; };
  const r = await sendSms(cfg, ['079 555 12 34', '+41795551234', '078 111 22 33', '076 000 00 00'], 'Hallo', { fetchFn: ok });
  assert.deepEqual(r, { ok: true, sent: ['+41795551234', '+41781112233'], error: null }, 'doppelte Nummer nur einmal, höchstens zwei');
  assert.equal(got.url, 'http://sms/SendSimpleTextSMS');
  assert.deepEqual(got.body, { UserName: 'u', Password: 'p', Originator: 'AFC Notfall', Recipients: ['+41795551234', '+41781112233'], MessageText: 'Hallo', ForceGSM7bit: true });
  const bad = async () => ({ ok: true, status: 200, json: async () => ({ StatusCode: '4', StatusInfo: 'Not enough Credits' }) });
  const b = await sendSms(cfg, ['079 555 12 34'], 'x', { fetchFn: bad });
  assert.equal(b.ok, false); assert.match(b.error, /Credits/);
  const down = async () => { throw new Error('ECONNREFUSED'); };
  assert.equal((await sendSms(cfg, ['079 555 12 34'], 'x', { fetchFn: down })).ok, false);
  assert.equal((await sendSms(null, ['079 555 12 34'], 'x', { fetchFn: ok })).error, 'aus');
  assert.equal((await sendSms(cfg, ['Mia'], 'x', { fetchFn: ok })).error, 'keine Nummer');
  assert.equal(await smsCredits(cfg, { fetchFn: async () => ({ json: async () => ({ StatusCode: '1', Credits: '412.5' }) }) }), 412.5);
  assert.equal(await smsCredits(cfg, { fetchFn: down }), null);
});

test('Schutz: drei Alarme pro Pilot und Tag, Obergrenze pro Stunde, Entwarnung geht immer', () => {
  const now = Date.UTC(2026, 6, 12, 12), h = 3600000;
  const log = [{ uid: 'a', at: now - 2 * h, n: 2, kind: 'alarm' }, { uid: 'a', at: now - 5 * h, n: 2, kind: 'alarm' }];
  assert.equal(smsBlocked(log, 'a', 'alarm', 2, now), null);
  log.push({ uid: 'a', at: now - 20 * h, n: 2, kind: 'alarm' });
  assert.match(smsBlocked(log, 'a', 'alarm', 2, now), /drei Alarme/);
  assert.equal(smsBlocked(log, 'a', 'clear', 2, now), null, 'Entwarnung trotzdem');
  assert.equal(smsBlocked(log, 'b', 'alarm', 2, now), null, 'anderer Pilot');
  assert.equal(smsBlocked([{ uid: 'a', at: now - 25 * h, n: 2, kind: 'alarm' }, ...log.slice(0, 2)], 'a', 'alarm', 2, now), null, 'älter als 24 h zählt nicht');
  const busy = Array.from({ length: SMS.perHour / 2 }, (_, i) => ({ uid: 'u' + i, at: now - 60000, n: 2, kind: 'alarm' }));
  assert.match(smsBlocked(busy, 'x', 'alarm', 1, now), /Stunde/);
});
