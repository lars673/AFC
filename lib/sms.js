// Notfall-SMS über ASPSMS (Schweizer Anbieter, JSON-Schnittstelle https://json.aspsms.com).
// Nur für AFC Go: Alarm und Entwarnung an die Notfallkontakte aus dem Profil, nie an andere Nummern.
// Schlüssel in der Umgebung: AFC_SMS_USER (Userkey), AFC_SMS_PASS (Passwort), AFC_SMS_FROM (Absender, höchstens 11 Zeichen).
// Ohne Schlüssel ist der Versand aus, alles andere läuft gleich weiter (Live-Seite, Mitteilung, SMS-Knopf auf dem Handy).

export const SMS = {
  url: 'https://json.aspsms.com',
  from: 'AFC Notfall',
  timeoutMs: 15000,
  perUserDay: 3,     // höchstens 3 Alarme pro Pilot und 24 h (Entwarnungen zählen nicht)
  perHour: 40,       // höchstens 40 SMS pro Stunde für alle zusammen (schützt das Guthaben)
  maxTo: 2           // zwei Notfallkontakte
};

/** Telefonnummer im Format +41791234567. Schweizer Nummern ohne Vorwahl werden ergänzt. Sonst null. */
export function e164(s) {
  let d = String(s ?? '').trim().replace(/[\s().\/-]/g, '');
  if (!/^\+?\d+$/.test(d)) return null;
  if (d.startsWith('+')) d = d.slice(1);
  else if (d.startsWith('00')) d = d.slice(2);
  else if (d.startsWith('0')) d = '41' + d.slice(1);
  else return null;
  if (d.startsWith('41') && d.length !== 11) return null;   // Schweiz: 41 + 9 Ziffern
  if (d.length < 8 || d.length > 15) return null;
  return '+' + d;
}

/** Absender: Buchstaben, Ziffern und Leerzeichen, höchstens 11 Zeichen (sonst der Standard). */
export function cleanFrom(s) {
  const f = String(s ?? '').replace(/[^A-Za-z0-9 ]/g, '').trim().slice(0, 11).trim();
  return f || SMS.from;
}

/** Zeichen, die es im SMS-Standardzeichensatz nicht gibt, durch ähnliche ersetzen (sonst kostet die SMS das Dreifache). */
export function gsmText(s) {
  return String(s ?? '')
    .replace(/[«»„“”]/g, '"').replace(/[‘’‚]/g, "'").replace(/[–—]/g, '-').replace(/[·•]/g, '-')
    .replace(/[\u00a0\u202f]/g, ' ').replace(/…/g, '...').replace(/[âà]/g, 'a').replace(/[êë]/g, 'e').replace(/[îï]/g, 'i').replace(/[ôó]/g, 'o').replace(/[ûú]/g, 'u').replace(/ç/g, 'c')
    .replace(/[^\n\r -~£¥èéùìòÇØøÅåÄÖÑÜ§¿äöñüà¡ÆæßÉ¥$@_]/g, '');
}

/** Alarm-SMS: der Text der Notfallmeldung plus ein Satz, dass Antworten nicht ankommen. */
export function alarmSms(text) {
  return gsmText(`${String(text || '').trim()}\nGesendet von AFC Go. Antworten auf diese SMS kommen nicht an.`);
}
export function clearSms(name) {
  return gsmText(`Entwarnung von AFC Go: ${name || 'Der Pilot'} hat gemeldet, dass alles in Ordnung ist.`);
}

/** Zugang aus der Umgebung, oder null (dann ist der Versand aus). */
export function smsConfig(env = process.env) {
  if (!env.AFC_SMS_USER || !env.AFC_SMS_PASS) return null;
  return { user: env.AFC_SMS_USER, pass: env.AFC_SMS_PASS, from: cleanFrom(env.AFC_SMS_FROM), url: (env.AFC_SMS_URL || SMS.url).replace(/\/$/, '') };
}

/**
 * Sendet eine SMS an bis zu SMS.maxTo Nummern. -> { ok, sent: [Nummern], error }
 * ASPSMS antwortet mit { StatusCode: "1", StatusInfo: "OK" }, alles andere ist ein Fehler.
 */
export async function sendSms(cfg, to, text, { fetchFn = fetch } = {}) {
  const nums = [...new Set((to || []).map(e164).filter(Boolean))].slice(0, SMS.maxTo);
  if (!cfg) return { ok: false, sent: [], error: 'aus' };
  if (!nums.length) return { ok: false, sent: [], error: 'keine Nummer' };
  try {
    const r = await fetchFn(`${cfg.url}/SendSimpleTextSMS`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(SMS.timeoutMs),
      body: JSON.stringify({ UserName: cfg.user, Password: cfg.pass, Originator: cfg.from, Recipients: nums, MessageText: String(text).slice(0, 1377), ForceGSM7bit: true })
    });
    const j = await r.json().catch(() => ({}));
    if (r.ok && String(j.StatusCode) === '1') return { ok: true, sent: nums, error: null };
    return { ok: false, sent: [], error: `ASPSMS ${r.status} ${j.StatusCode ?? ''} ${j.StatusInfo ?? ''}`.trim() };
  } catch (e) {
    return { ok: false, sent: [], error: e?.name === 'TimeoutError' ? 'Zeitüberschreitung' : String(e?.message || e) };
  }
}

/** Guthaben prüfen (für die Statusseite). -> Zahl der Credits oder null. */
export async function smsCredits(cfg, { fetchFn = fetch } = {}) {
  if (!cfg) return null;
  try {
    const r = await fetchFn(`${cfg.url}/CheckCredits`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(SMS.timeoutMs), body: JSON.stringify({ UserName: cfg.user, Password: cfg.pass }) });
    const j = await r.json();
    const n = Number(j.Credits);
    return String(j.StatusCode) === '1' && Number.isFinite(n) ? n : null;
  } catch { return null; }
}

/**
 * Schutz gegen Missbrauch und leeres Guthaben. log: Liste { uid, at, n, kind }, wird hier gekürzt.
 * -> null (erlaubt) oder ein Grund.
 */
export function smsBlocked(log, uid, kind, n, now = Date.now(), lim = SMS) {
  const hour = log.filter(x => x.at > now - 3600000).reduce((a, x) => a + x.n, 0);
  if (hour + n > lim.perHour) return 'zu viele SMS in der letzten Stunde';
  if (kind === 'alarm' && log.filter(x => x.uid === uid && x.kind === 'alarm' && x.at > now - 86400000).length >= lim.perUserDay) return 'schon drei Alarme in 24 Stunden';
  return null;
}
