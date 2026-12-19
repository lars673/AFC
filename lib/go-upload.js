// AFC Go: Flüge, die auf dem iPhone warten (Plugin AFCGo der App), ins Flugbuch bringen, mit der Original-IGC.
// Ohne Empfang, ohne Anmeldung oder bei einem Fehler bleibt der Flug auf dem iPhone und wartet aufs nächste Mal;
// schon im Flugbuch (gleiche IGC-Datei) gibt keinen zweiten Eintrag. Läuft im Browser (als /go-upload.js) und in den Tests.

let queue = Promise.resolve();

/** Gehört der Flug auf dem iPhone zum angemeldeten Konto? Flüge eines anderen Kontos bleiben auf dem iPhone, bis es sich
 *  wieder anmeldet. Ohne Konto aufgezeichnet oder AFC ohne Konten (eigener Mac): gehört dem, der da ist. */
export const mine = (f, account) => !f?.account || !account || f.account === account;

/**
 * plugin: { flights() -> { flights: [{ id, name, uploaded, account }] }, igc({ id }) -> { text, name }, markUploaded({ id, flightId }) }
 *         oder null (Browser).
 * host:   { canSave(), account() -> Konto-ID | null, lbLoad(force), flightFromIgc(text, name, data) -> { item } | { dup } | null,
 *           lbSave('flight', item, quiet) -> item, igcKeep(id, text, name) -> true | false }
 * -> { done (neu im Flugbuch), dup (war schon drin), bad (nicht lesbar), failed (klappte nicht, später nochmals), pending (wartet noch) }
 * Gleichzeitige Aufrufe laufen nacheinander, damit kein Flug doppelt gespeichert wird.
 */
export function uploadPending(plugin, host) {
  const run = queue.then(() => pass(plugin, host));
  queue = run.catch(() => {});
  return run;
}

async function pass(plugin, host) {
  const r = { done: 0, dup: 0, bad: 0, failed: 0, pending: 0 };
  if (!plugin) return r;
  const acct = host.account?.() ?? null;
  const list = ((await plugin.flights())?.flights || []).filter(f => !f.uploaded && mine(f, acct));
  r.pending = list.length;
  if (!list.length || !host.canSave()) return r;
  let data;
  try { data = await host.lbLoad(true); } catch { r.failed = list.length; return r; }   // kein Empfang: alles wartet
  for (const f of list) {
    try {
      const { text = '', name = '' } = (await plugin.igc({ id: f.id })) || {};
      const file = name || f.name || `AFC-${f.id}.igc`;
      const x = await host.flightFromIgc(String(text), file, data);
      if (!x) {   // nicht lesbar (z. B. Fehlstart von wenigen Sekunden): nicht endlos versuchen, Datei bleibt auf dem iPhone
        await plugin.markUploaded({ id: f.id, flightId: '' });
        r.bad++; r.pending--;
        continue;
      }
      let id, kept;
      if (x.dup) { id = x.dup.id; kept = !!x.dup.igc; r.dup++; }
      else { id = (await host.lbSave('flight', x.item, true)).id; kept = false; r.done++; }
      if (!kept) kept = await host.igcKeep(id, String(text), file);
      if (!kept) { r.failed++; continue; }   // Flug ist im Flugbuch, die IGC kommt beim nächsten Mal nach (dann als dup)
      await plugin.markUploaded({ id: f.id, flightId: id });
      r.pending--;
    } catch { r.failed++; }
  }
  return r;
}
