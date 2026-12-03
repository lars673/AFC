// Baut /nutzung, /privacy und /impressum aus den Rechtstexten (Markdown, Quelle für Anwalt und App).
// Aufruf: node tools/rechtstexte.mjs <ordner-mit-md>   (braucht pandoc)
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
const src = process.argv[2] || '/mnt/project-files/rechtstexte';
const root = path.resolve(import.meta.dirname, '..');
const pages = [
  ['01-nutzungsbedingungen.md', 'nutzung.html', 'AFC Nutzungsbedingungen'],
  ['03-datenschutzerklaerung.md', 'privacy.html', 'AFC Datenschutz'],
  ['04-impressum-und-sicherheitshinweis.md', 'impressum.html', 'AFC Impressum']
];
const links = '<p class="top-links"><a href="/">Zur App</a><a href="/nutzung">Nutzungsbedingungen</a><a href="/privacy">Datenschutz</a><a href="/impressum">Impressum</a><a href="/quellen">Datenquellen</a></p>';
for (const [md, out, title] of pages) {
  let text = fs.readFileSync(path.join(src, md), 'utf8');
  if (out === 'impressum.html') text = text.split(/\n---\n/)[0];   // Sicherheitshinweise sind App-Texte, nicht Teil der Seite
  let html = execFileSync('pandoc', ['-f', 'markdown-auto_identifiers', '-t', 'html5', '--wrap=none'], { input: text }).toString();
  html = html.replace(/<h1>(.*?)<\/h1>/, (m, h) => `<h1>${h.replace(/ AFC – Advanced Flight Check$/, '')}</h1>\n${links}`)
    .replace(/<p><em>(.*?)<\/em>( <em>.*?<\/em>)*<\/p>/, (m, first) => `<p class="doc-meta"><em>${first}</em></p>`);   // nur Fassung und Stand, Arbeitsnotizen bleiben im Entwurf
  fs.writeFileSync(path.join(root, out), `<!doctype html>
<html lang="de-CH">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<meta name="theme-color" content="#0f1a14"><link rel="icon" href="/icon-192.png"><link rel="stylesheet" href="/vendor/fonts/fonts.css"><link rel="stylesheet" href="/seite.css">
</head>
<body><main class="page">
<a class="brand" href="/">AFC · ADVANCED FLIGHT CHECK</a>
${html}</main></body>
</html>
`);
  console.log(out);
}
