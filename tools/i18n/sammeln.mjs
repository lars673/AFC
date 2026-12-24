// Sammelt alle deutschen Texte aus App und Server, die Piloten sehen können (für Französisch und Italienisch).
// Aufruf: node tools/i18n/sammeln.mjs            -> schreibt i18n/de.json (Liste der Texte mit Fundort)
//         node tools/i18n/sammeln.mjs --fehlt fr -> zeigt, was in i18n/fr.json noch fehlt
// Texte mit ${…} werden zu Mustern mit {0}, {1} …; HTML wird in Textstücke zerlegt (so wie sie der Browser als Textknoten sieht).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { muster } from '../../lib/i18n.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
export const QUELLEN = {
  // alle app*.js von selbst, damit neue Teile der App nicht vergessen gehen
  app: ['index.html', ...fs.readdirSync(ROOT).filter(f => /^app(-[a-z0-9]+)?\.js$/.test(f)).sort(),
    'go.js', 'lernen-ui.js', 'view3d.js', 'welt.js', 'welt3.js', 'webcam3d.js', 'flugfilm.js', 'flugfilm-regie.js', 'motion.js', 'startplatz-splat.js', 'welt-cams.js',
    'lib/pilot.js', 'lib/route.js', 'lib/schnitt.js', 'lib/task.js', 'lib/airspace.js', 'lib/luftstatus.js', 'lib/logbook.js', 'lib/igc.js', 'lib/go.js', 'lib/gewitter.js', 'lib/go-upload.js', 'lib/go-demo.js'],
  server: ['server.js', ...fs.readdirSync(path.join(ROOT, 'lib')).filter(f => f.endsWith('.js') && !['lernen.js', 'i18n.js'].includes(f)).map(f => 'lib/' + f)],
  lernen: ['lib/lernen.js', 'lernen-3d.js', 'lernen-3d-szenen.js', 'lernen-real.js', 'lernen-real-szenen.js', 'lernen-real-manoever.js', 'lernen-real-helfer.js', 'lernen-schirm.js']
};

/* ------------------------------------------------------------ einfacher JS-Leser: Zeichenketten und Vorlagen */
const REGEX_VOR = new Set(['(', ',', '=', ':', '[', '!', '&', '|', '?', '{', '}', ';', '+', '-', '*', '%', '<', '>', '~', '^', 'return', 'typeof', 'case', 'do', 'else', 'in', 'of', 'new', 'delete', 'void', 'throw', 'yield', 'await', '']);
export function jsTexte(src) {
  const out = [];
  let i = 0, last = '', w1 = '', w2 = '';
  const parens = [];   // je offene Klammer: gehört sie zu console.log(…)? Solche Texte sieht kein Pilot
  const stumm = () => parens.includes(true);
  const n = src.length;
  function str(q) {   // i zeigt auf das Anführungszeichen
    let s = ''; i++;
    while (i < n && src[i] !== q) {
      if (src[i] === '\\') { s += esc(); continue; }
      if (src[i] === '\n') break;
      s += src[i++];
    }
    i++;
    return s;
  }
  function esc() {
    const c = src[i + 1]; i += 2;
    if (c === 'n') return '\n'; if (c === 't') return '\t'; if (c === 'r') return '';
    if (c === 'u') { if (src[i] === '{') { const e = src.indexOf('}', i); const h = src.slice(i + 1, e); i = e + 1; return String.fromCodePoint(parseInt(h, 16)); } const h = src.slice(i, i + 4); i += 4; return String.fromCharCode(parseInt(h, 16)); }
    if (c === 'x') { const h = src.slice(i, i + 2); i += 2; return String.fromCharCode(parseInt(h, 16)); }
    if (c === '\n') return '';
    return c;
  }
  function tpl() {   // i zeigt auf `
    const parts = ['']; i++;
    while (i < n && src[i] !== '`') {
      if (src[i] === '\\') { parts[parts.length - 1] += esc(); continue; }
      if (src[i] === '$' && src[i + 1] === '{') {
        i += 2; const start = out.length; code(1);   // Ausdruck: darin liegende Texte werden mitgesammelt
        const inner = out.slice(start).filter(x => x.kind !== 'tpl-sub');
        parts.push({ expr: true, inner });
        parts.push('');
        continue;
      }
      parts[parts.length - 1] += src[i++];
    }
    i++;
    return parts;
  }
  function code(depth) {
    while (i < n) {
      const c = src[i];
      if (c === '/' && src[i + 1] === '/') { const e = src.indexOf('\n', i); i = e < 0 ? n : e; continue; }
      if (c === '/' && src[i + 1] === '*') { const e = src.indexOf('*/', i + 2); i = e < 0 ? n : e + 2; continue; }
      if (c === "'" || c === '"') { const s = str(c); if (!stumm()) out.push({ kind: 'str', s }); last = 'x'; continue; }
      if (c === '`') { const q = stumm(), parts = tpl(); if (!q) out.push({ kind: 'tpl', parts }); last = 'x'; continue; }
      if (c === '(') { parens.push(w2 === 'console' && /^(log|warn|error|info|debug)$/.test(w1)); w1 = w2 = ''; last = '('; i++; continue; }
      if (c === ')') { parens.pop(); last = 'x'; i++; continue; }
      if (c === '.') { i++; last = '.'; continue; }
      if (c === '/' && REGEX_VOR.has(last)) {   // Regex überspringen
        i++; let cls = false;
        while (i < n) { const d = src[i]; if (d === '\\') { i += 2; continue; } if (d === '[') cls = true; else if (d === ']') cls = false; else if (d === '/' && !cls) break; else if (d === '\n') break; i++; }
        i++; while (/[a-z]/.test(src[i] || '')) i++;
        last = 'x'; continue;
      }
      if (c === '{') { depth && depth++; last = '{'; i++; continue; }
      if (c === '}') { if (depth) { depth--; if (!depth) { i++; return; } } last = '}'; i++; continue; }
      if (/\s/.test(c)) { i++; continue; }
      if (/[A-Za-z_$]/.test(c)) { let w = ''; while (i < n && /[\w$]/.test(src[i])) w += src[i++]; last = REGEX_VOR.has(w) ? w : 'x'; w2 = src[i - w.length - 1] === '.' ? w2 : ''; if (src[i - w.length - 1] === '.') { w1 = w; } else { w2 = w; w1 = ''; } continue; }
      if (/[0-9]/.test(c)) { while (i < n && /[\w.]/.test(src[i])) i++; last = 'x'; continue; }
      last = c === ')' || c === ']' ? 'x' : c; i++;
    }
  }
  code(0);
  return out;
}

/* ------------------------------------------------------------ Texte, die Piloten sehen */
const DE_KLEIN = /\b(mittel|links|rechts|vorbei|leicht|eher|unsicher|eindeutig|sicher|ruhig|böig|frisch|warm|kalt|hoch|tief|offen|geschlossen|beachten|aktiv|ja|nein|mein|meine|dein|deine|als|wie|was|wo|wann|warum|ihr|wir|sich|lädt|läuft|fehlt|fertig|gespeichert|gelöscht|merken|öffnen|schliessen|ändern|wählen|eintragen|laden|teilen|senden|zeigen|ausblenden|einblenden|gross|klein|Ordnung)\b/;
const DE = /[äöüÄÖÜ«»]|\b(der|die|das|den|dem|des|und|oder|nicht|mit|für|ist|bei|ein|eine|einen|kein|keine|noch|auf|zu|im|vom|von|wird|sind|heute|morgen|Wind|Start|Flug|Flüge|Schirm|bitte|Bitte|Uhr|Tag|Tage|Piloten|Pilot|Landeplatz|Startplatz|Thermik|Wolken|Regen|Böen|Föhn|Bise|neu|jetzt|alle|zum|zur|nur|mehr|wenig|kaum|gut|Gut|schwach|stark|ab|bis|aus|nach|über|unter|vor|Jetzt|Neu|Alle|Keine|Kein|Mehr|Speichern|Löschen|Abbrechen|Fertig|Schliessen|Zurück|Weiter|Teilen|Laden|Lade|Fehler|Prüfen|Abwarten|Karte|Flugbuch|Gruppe|Lernen|Profil|Konto|Name|Datum|Höhe|Zeit|Dauer|Strecke|Route|Score|Wetter|Prognose|Messung|Station|Stationen|Region|Gebiet|Schweiz|Oberland|Sonne|Schnee|Nebel|Gewitter|Schauer|Lee|Luv|Hang|Tal|Berg|Gipfel)\b/;
const TAG = /<[^>]*>/g, ATTR = /\b(title|aria-label|placeholder|alt|data-tip|label)\s*=\s*"([^"]*)"/g;
const SENT = '\u0001';

/** Zerlegt einen Text (mit Platzhaltern als \u0001N\u0002) in die Stücke, die im Browser einzeln ankommen. */
export function stuecke(s) {
  const out = [];
  for (const m of s.matchAll(ATTR)) out.push(m[2]);
  // nur Text zwischen Tags; Stücke in Tags (Attribute) oben
  const txt = s.replace(/<[^>]*>/g, SENT + 'T');
  for (const t of txt.split(SENT + 'T')) out.push(t);
  return out.map(x => x.replace(/^[\s,;:·]+/, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/\s+/g, ' ').trim()).filter(Boolean);
}
export function istText(t) {
  const plain = t.replace(/\{\d+\}/g, ' ');
  if (!/[A-Za-zÄÖÜäöü]{2}/.test(plain)) return false;
  const einWort = new RegExp('^(' + DE.source.replace(/^.*?\\b\(/, '').replace(/\)\\b$/, '') + '|' + DE_KLEIN.source.replace(/^\\b\(/, '').replace(/\)\\b$/, '') + ')$');
  if (/^[\w.\/#:-]+$/.test(t) && !/^[A-ZÄÖÜ0-9][A-Za-zäöüß0-9]*(-[A-Za-zÄÖÜäöüß0-9]+)*$/.test(t) && !einWort.test(t)) return false;   // Schlüssel, Pfade, Klassen
  if (/^(https?:|\/api\/|data:|#[0-9a-f]{3,8}$|rgba?\(|[a-z-]+:[^ ]+;)/i.test(t)) return false;
  const ohne = t.replace(/\{\d+\}/g, '');
  if (/[{};]\s*$/.test(ohne) && /[:;{]/.test(ohne) && !/[a-zäöü]{4} [a-zäöü]{3}/.test(plain)) return false;   // CSS
  if (/^(SELECT|INSERT|UPDATE|DELETE|CREATE)\b/.test(t)) return false;
  if (/\b(vec[234]|gl_FragColor|uniform|smoothstep|texture2D|mat[34])\b/.test(t)) return false;   // Shader
  if (/^[a-z][\w-]*(\s[a-z][\w-]*)*$/.test(t) && !DE.test(t) && !(DE_KLEIN.test(t) && !/[-_\d]/.test(t))) return false;   // CSS-Klassen
  // deutsche Nomen sind gross geschrieben: «Mein Standort», «Gross in 3D», «Als Favorit merken»
  // Satz mit Grossschreibung und mehreren Wörtern ohne Code-Zeichen: «Sonnenmodus: grosse Schrift, starker Kontrast»
  if (/^[A-ZÄÖÜ][a-zäöüß]+[ :,]/.test(plain.trim()) && /\s[a-zäöüßA-ZÄÖÜ]{3,}/.test(plain) && !/[=<>{}\[\];`|\\]|=>|\.(js|css|png|json)\b|\b(function|const|let|var|return)\b/.test(ohne)) return true;
  return DE.test(plain) || DE_KLEIN.test(plain) || (/^[A-ZÄÖÜ0-9][A-Za-zäöüß0-9]*(-[A-Za-zÄÖÜäöüß0-9]+)*( [A-Za-zÄÖÜäöüß0-9()-]+)*[?!.:]?$/.test(plain.trim()) && /[a-zäöü]{3}/.test(plain));
}

/** Alle Schlüssel einer Datei: Map(text -> Anzahl) */
export function schluessel(file) {
  const src = fs.readFileSync(path.join(ROOT, file), 'utf8');
  const keys = new Set();
  // lib/oev.js liest XML des Fahrplans: Feldnamen wie «StopPlaceRef» sieht kein Pilot
  const xmlFeld = t => file === 'lib/oev.js' && /^([A-Z][a-z]+){2,}$/.test(t);
  const add = s => { for (const t of stuecke(s)) if (istText(t) && !xmlFeld(t)) keys.add(t); };
  if (file.endsWith('.html')) { for (const m of src.matchAll(ATTR)) if (istText(m[2].trim())) keys.add(m[2].trim()); add(src.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>|<svg[\s\S]*?<\/svg>/g, '<x>')); }
  const tokens = file.endsWith('.html') ? [] : jsTexte(src);
  const walk = list => {
    for (const t of list) {
      if (t.kind === 'str') add(t.s);
      else if (t.kind === 'tpl') {
        let k = 0, s = '';
        for (const p of t.parts) { if (typeof p === 'string') s += p; else { s += SENT + (k++) + '\u0002'; walk(p.inner); } }
        // Platzhalter je Stück neu ab 0 zählen
        for (const piece of stuecke(s)) {
          let j = 0; const m = new Map();
          const t2 = piece.replace(/\u0001(\d+)\u0002/g, (_, d) => { if (!m.has(d)) m.set(d, j++); return `{${m.get(d)}}`; });
          if (istText(t2)) keys.add(t2);
        }
      }
    }
  };
  walk(tokens.filter(t => t.kind !== 'tpl-sub'));
  return keys;
}

export function alle(gruppe) {
  const res = new Map();
  for (const f of QUELLEN[gruppe]) { if (!fs.existsSync(path.join(ROOT, f))) continue; for (const k of schluessel(f)) { if (!res.has(k)) res.set(k, []); res.get(k).push(f); } }
  return res;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const a = process.argv.slice(2);
  const fehlt = a.indexOf('--fehlt');
  const out = {};
  for (const g of Object.keys(QUELLEN)) { const m = alle(g); out[g] = Object.fromEntries([...m].sort((x, y) => x[0].localeCompare(y[0], 'de'))); }
  if (fehlt >= 0) {
    const lang = a[fehlt + 1] || 'fr';
    for (const g of Object.keys(QUELLEN)) {
      const file = path.join(ROOT, 'i18n', `${lang}${g === 'lernen' ? '-lernen' : ''}.json`);
      const d = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
      const miss = Object.keys(out[g]).filter(k => !(k in d));
      console.log(`${g}: ${Object.keys(out[g]).length} Texte, ${miss.length} fehlen in ${path.basename(file)}`);
      if (a.includes('-v')) for (const k of miss) console.log('  ' + JSON.stringify(k) + '  ← ' + out[g][k].join(', '));
    }
  } else {
    fs.writeFileSync(path.join(ROOT, 'i18n', 'de.json'), JSON.stringify(out, null, 1) + '\n');
    for (const g of Object.keys(out)) console.log(g, Object.keys(out[g]).length);
  }
}
