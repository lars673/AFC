// Fotoechte Startplätze (Gaussian Splats): Liste splats/index.json und je Startplatz <id>.json (Lage, Drehung, Massstab) + <id>.spz.
// Quelle: Ordner data/splats (Mac) oder das öffentliche Daten-Repo lars673/afc-welt unter splats/. Kleiner Speicher für die letzten Dateien.
import fs from 'node:fs/promises';
import path from 'node:path';

const NAME = /^(index\.json|[a-z0-9][a-z0-9-]{0,60}\.(json|spz))$/;
const TYP = { json: 'application/json; charset=utf-8', spz: 'application/octet-stream' };

/** o: { dir, remote (get(name) -> Buffer|null), mem }. */
export function createSplats(o = {}) {
  const mem = new Map(), MAX = o.mem ?? 80 * 1024 * 1024, miss = new Map();
  let size = 0;
  return {
    async get(name) {
      if (!NAME.test(name)) return null;
      if (mem.has(name)) { const b = mem.get(name); mem.delete(name); mem.set(name, b); return b; }
      if (miss.has(name) && Date.now() - miss.get(name) < 10 * 60000) return null;
      let b = null;
      if (o.dir) { try { b = await fs.readFile(path.join(o.dir, name)); } catch { b = null; } }
      if (!b && o.remote) b = await o.remote.get(name);
      if (!b) { miss.set(name, Date.now()); return null; }
      if (b.length < MAX / 2) { mem.set(name, b); size += b.length; while (size > MAX) { const [k, v] = mem.entries().next().value; mem.delete(k); size -= v.length; } }
      return b;
    }
  };
}

/** /splats/<name> beantworten; false, wenn der Pfad nicht passt. */
export async function serveSplat(SP, req, res, p, extra = {}) {
  const m = /^\/splats\/([^/]+)$/.exec(p);
  if (!m) return false;
  const name = m[1];
  if (!NAME.test(name)) { res.writeHead(404, extra); res.end(); return true; }
  let b = null;
  try { b = await SP.get(name); } catch { res.writeHead(503, { 'Retry-After': '10', ...extra }); res.end(); return true; }
  if (!b && name === 'index.json') b = Buffer.from('{"sites":{}}');   // noch keine Aufnahmen: leere Liste statt Fehler
  if (!b) { res.writeHead(404, { 'Cache-Control': 'public, max-age=600', ...extra }); res.end(); return true; }
  const ext = name.split('.').pop();
  res.writeHead(200, { 'Content-Type': TYP[ext], 'Cache-Control': ext === 'spz' ? 'public, max-age=604800' : 'public, max-age=600', 'Content-Length': b.length, ...extra });
  res.end(req.method === 'HEAD' ? undefined : b);
  return true;
}
