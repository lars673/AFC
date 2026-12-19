// AFC Go: Flüge, die auf dem iPhone warten, ins Flugbuch bringen (lib/go-upload.js). Ohne Empfang, ohne Anmeldung
// oder bei einem Fehler bleibt der Flug auf dem iPhone und wartet; doppelt hochladen gibt keinen doppelten Flug.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { uploadPending, mine } from '../lib/go-upload.js';

const IGC = n => `AFCIGC ${n}`;   // für die Tests genügt: lesbar, wenn es so anfängt

/** Das iPhone: aufgezeichnete Flüge mit IGC-Datei, «hochgeladen» merkt sich die Flugbuch-Nummer. */
function phone(list) {
  const files = new Map(list.map(f => [f.id, { uploaded: false, flightId: null, ...f }]));
  return {
    files,
    async flights() { return { flights: [...files.values()].map(({ id, name, uploaded, flightId }) => ({ id, name, uploaded, flightId })) }; },
    async igc({ id }) { const f = files.get(id); if (!f) throw new Error('nicht da'); return { text: f.text, name: f.name }; },
    async markUploaded({ id, flightId }) { const f = files.get(id); f.uploaded = true; f.flightId = flightId; }
  };
}
/** Der Server mit Flugbuch und IGC-Ablage; online = false heisst kein Empfang. */
function server({ online = true, canSave = true, igcOk = true, failSaveAfter = Infinity } = {}) {
  const S = {
    flights: [], igc: new Map(), online, igcOk, saves: 0,
    canSave: () => canSave,
    async lbLoad() {
      if (!S.online) throw new Error('kein Empfang');
      await null;
      return { flights: S.flights.map(f => ({ ...f, igc: S.igc.has(f.id) })) };
    },
    async flightFromIgc(text, name, d) {
      if (!String(text).startsWith('AFCIGC')) return null;
      const dup = d.flights.find(f => f.track?.file === name) || S.flights.find(f => f.track?.file === name);
      if (dup) return { dup: { ...dup, igc: S.igc.has(dup.id) } };
      return { item: { id: 'neu' + Math.random().toString(36).slice(2, 8), date: '2026-07-12', track: { file: name } } };
    },
    async lbSave(kind, item) {
      assert.equal(kind, 'flight');
      if (!S.online || S.saves >= failSaveAfter) throw new Error('Server weg');
      await null;
      S.saves++;
      S.flights.push(item);
      return item;
    },
    async igcKeep(id, text) { if (!S.online || !S.igcOk) return false; S.igc.set(id, text); return true; }
  };
  return S;
}
const twoFlights = () => phone([{ id: 'a', name: 'AFC-2026-07-12-093000-a.igc', text: IGC('a') }, { id: 'b', name: 'AFC-2026-07-12-141500-b.igc', text: IGC('b') }]);

test('uploadPending: wartende Flüge kommen ins Flugbuch, mit Original-IGC, und gelten auf dem iPhone als hochgeladen', async () => {
  const P = twoFlights(), H = server();
  const r = await uploadPending(P, H);
  assert.deepEqual(r, { done: 2, dup: 0, bad: 0, failed: 0, pending: 0 });
  assert.equal(H.flights.length, 2);
  for (const f of P.files.values()) {
    assert.equal(f.uploaded, true);
    const saved = H.flights.find(x => x.id === f.flightId);
    assert.ok(saved, 'Flugbuch-Nummer gemerkt');
    assert.equal(H.igc.get(saved.id), f.text, 'Original-IGC liegt beim Flug');
  }
});

test('uploadPending: ohne Empfang bleibt alles auf dem iPhone und wartet', async () => {
  const P = twoFlights(), H = server({ online: false });
  const r = await uploadPending(P, H);
  assert.deepEqual(r, { done: 0, dup: 0, bad: 0, failed: 2, pending: 2 });
  for (const f of P.files.values()) assert.equal(f.uploaded, false);
  H.online = true;   // später mit Empfang
  assert.deepEqual(await uploadPending(P, H), { done: 2, dup: 0, bad: 0, failed: 0, pending: 0 });
});

test('uploadPending: fällt der Server mitten drin aus, wartet der Rest', async () => {
  const P = twoFlights(), H = server({ failSaveAfter: 1 });
  const r = await uploadPending(P, H);
  assert.deepEqual(r, { done: 1, dup: 0, bad: 0, failed: 1, pending: 1 });
  assert.equal(H.flights.length, 1);
  assert.equal([...P.files.values()].filter(f => !f.uploaded).length, 1);
});

test('uploadPending: nicht angemeldet: nichts wird gespeichert, alles wartet auf dem iPhone', async () => {
  const P = twoFlights(), H = server({ canSave: false });
  const r = await uploadPending(P, H);
  assert.deepEqual(r, { done: 0, dup: 0, bad: 0, failed: 0, pending: 2 });
  assert.equal(H.flights.length, 0);
  for (const f of P.files.values()) assert.equal(f.uploaded, false);
});

test('uploadPending: zweimal (nacheinander und gleichzeitig) gibt keinen doppelten Flug', async () => {
  const P = twoFlights(), H = server();
  const [r1, r2] = await Promise.all([uploadPending(P, H), uploadPending(P, H)]);
  assert.equal(r1.done + r2.done, 2);
  assert.equal(H.flights.length, 2);
  assert.deepEqual(await uploadPending(P, H), { done: 0, dup: 0, bad: 0, failed: 0, pending: 0 });
  assert.equal(H.flights.length, 2);
});

test('uploadPending: Flug schon im Flugbuch (z. B. Markieren ging verloren): kein zweiter Eintrag, IGC wird nachgereicht', async () => {
  const P = phone([{ id: 'a', name: 'AFC-a.igc', text: IGC('a') }]), H = server();
  H.flights.push({ id: 'alt1', track: { file: 'AFC-a.igc' } });
  const r = await uploadPending(P, H);
  assert.deepEqual(r, { done: 0, dup: 1, bad: 0, failed: 0, pending: 0 });
  assert.equal(H.flights.length, 1);
  assert.equal(P.files.get('a').flightId, 'alt1');
  assert.equal(H.igc.get('alt1'), IGC('a'));
});

test('uploadPending: klappt die IGC-Ablage nicht, wartet der Flug und kommt beim nächsten Mal ohne Doppel nach', async () => {
  const P = phone([{ id: 'a', name: 'AFC-a.igc', text: IGC('a') }]), H = server({ igcOk: false });
  assert.deepEqual(await uploadPending(P, H), { done: 1, dup: 0, bad: 0, failed: 1, pending: 1 });
  assert.equal(P.files.get('a').uploaded, false);
  H.igcOk = true;
  assert.deepEqual(await uploadPending(P, H), { done: 0, dup: 1, bad: 0, failed: 0, pending: 0 });
  assert.equal(H.flights.length, 1);
  assert.equal(H.igc.get(H.flights[0].id), IGC('a'));
});

test('uploadPending: unlesbare Aufzeichnung wird nicht endlos versucht und bleibt auf dem iPhone', async () => {
  const P = phone([{ id: 'x', name: 'AFC-x.igc', text: 'kaputt' }, { id: 'a', name: 'AFC-a.igc', text: IGC('a') }]), H = server();
  const r = await uploadPending(P, H);
  assert.deepEqual(r, { done: 1, dup: 0, bad: 1, failed: 0, pending: 0 });
  assert.equal(P.files.get('x').uploaded, true);
  assert.equal(P.files.get('x').flightId, '');
  assert.ok(P.files.has('x'), 'Datei bleibt auf dem iPhone');
});

test('uploadPending: ohne iPhone-App (Browser) passiert nichts', async () => {
  assert.deepEqual(await uploadPending(null, server()), { done: 0, dup: 0, bad: 0, failed: 0, pending: 0 });
});

test('uploadPending: Flüge eines anderen Kontos auf diesem iPhone bleiben dort und zählen nicht als wartend', async () => {
  const P = phone([
    { id: 'a', name: 'AFC-2026-07-12-093000-a.igc', text: IGC('a'), account: 'u1' },
    { id: 'b', name: 'AFC-2026-07-12-141500-b.igc', text: IGC('b'), account: 'u2' },
    { id: 'c', name: 'AFC-2026-07-12-161500-c.igc', text: IGC('c') }   // ohne Konto aufgezeichnet (AFC ohne Anmeldung)
  ]);
  const flights = P.flights;
  P.flights = async () => ({ flights: (await flights()).flights.map(f => ({ ...f, account: P.files.get(f.id).account })) });
  const H = server();
  H.account = () => 'u1';
  const r = await uploadPending(P, H);
  assert.deepEqual(r, { done: 2, dup: 0, bad: 0, failed: 0, pending: 0 });
  assert.equal(P.files.get('a').uploaded, true);
  assert.equal(P.files.get('b').uploaded, false, 'gehört u2: bleibt auf dem iPhone');
  assert.equal(P.files.get('c').uploaded, true);
  assert.deepEqual(H.flights.map(f => f.track.file).sort(), ['AFC-2026-07-12-093000-a.igc', 'AFC-2026-07-12-161500-c.igc']);
  // ohne Konten (AFC auf dem eigenen Mac): alles gehört dem einen Piloten
  const P2 = phone([{ id: 'b', name: 'AFC-2026-07-12-141500-b.igc', text: IGC('b'), account: 'u2' }]);
  const f2 = P2.flights;
  P2.flights = async () => ({ flights: (await f2()).flights.map(f => ({ ...f, account: 'u2' })) });
  const H2 = server();
  H2.account = () => null;
  assert.equal((await uploadPending(P2, H2)).done, 1);
});

test('mine: welcher Flug auf dem iPhone zum angemeldeten Konto gehört', () => {
  assert.equal(mine({ account: 'u1' }, 'u1'), true);
  assert.equal(mine({ account: 'u2' }, 'u1'), false);
  assert.equal(mine({}, 'u1'), true);
  assert.equal(mine({ account: 'u2' }, null), true);
  assert.equal(mine({ account: '' }, 'u1'), true);
});
