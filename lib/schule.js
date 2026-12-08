// Flugschul-Modus (12.24): Morgenblick für den Fluglehrer, Briefing an die Klasse und ein kurzes Tagesquiz.
// Reine Funktionen, laufen auf dem Server (und in den Tests). Gerechnet wird immer mit der Stufe «Vorsichtig»,
// so wie AFC Schüler mit Schülerausweis rechnet. AFC ersetzt nie die Beurteilung durch den Fluglehrer vor Ort.
import { quizItems } from './lernen.js';

export const CLASS_MAX = 60;          // Schüler je Klasse
export const NOTE_MAX = 500;
export const QUIZ_N = 4;
const ID = /^[a-z0-9-]{1,60}$/;
const clean = (s, n) => String(s ?? '').replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, ' ').replace(/\n{3,}/g, '\n\n').trim().slice(0, n);
const isNum = v => typeof v === 'number' && Number.isFinite(v);
const R = Math.round;

/* ---------------------------------------------------------------- Eingaben */
export function cleanClass(b = {}) {
  const name = clean(b.name, 60), school = clean(b.school, 80);
  const sites = Array.isArray(b.sites) ? [...new Set(b.sites.map(String).filter(x => ID.test(x)))].slice(0, 40) : undefined;
  return { name: name || null, school: school || null, ...(sites ? { sites } : {}) };
}

/** Briefing des Fluglehrers: Startplatz, Tag (heute bis 6 Tage voraus), Treffpunkt und Text. */
export function cleanBrief(b = {}, today) {
  const siteId = ID.test(b.siteId || '') ? b.siteId : null;
  if (!siteId) return null;
  const max = new Date(Date.parse(today) + 6 * 86400000).toISOString().slice(0, 10);
  const d = /^\d{4}-\d{2}-\d{2}$/.test(b.date || '') && b.date >= today && b.date <= max ? b.date : today;
  return { siteId, date: d, note: clean(b.note, NOTE_MAX), meet: clean(b.meet, 80) || null, classId: Number.isInteger(b.classId) && b.classId > 0 ? b.classId : null };
}

/* ---------------------------------------------------------------- Für Schüler geeignet? */
// Kategorien aus explainHour, die die Sicherheit betreffen (Thermik ist Flugqualität, nicht Sicherheit)
const SAFETY = new Set(['Start', 'Wolken', 'Wetterlage', 'Landung', 'Wie sicher']);
export const VERDICT = {
  go: { k: 'go', label: 'Für Schüler geeignet', short: 'Geeignet', cls: 'ok' },
  check: { k: 'check', label: 'Nur mit Fluglehrer prüfen', short: 'Prüfen', cls: 'warn' },
  no: { k: 'no', label: 'Nicht für Schüler', short: 'Nicht für Schüler', cls: 'danger' }
};

/** Stunden, um die es geht: das beste Startfenster, sonst 11–15 Uhr. */
export function windowHours(day) {
  const b = day?.best, hs = day?.hours || [];
  return b ? hs.filter(h => h.h >= b.from && h.h < b.to) : hs.filter(h => h.h >= 11 && h.h <= 15);
}

/**
 * Ampel für Schüler aus einem Tag der Startplatz-Ansicht (Stufe «Vorsichtig»).
 * Rot: kein Startfenster, Score unter 55 oder ein K.-o.-Grund bzw. eine Gefahr im Fenster.
 * Gelb: Score unter 70, eine Warnung zu Start, Wolken, Wetterlage, Landung oder Varianten, oder unsichere Prognose.
 * Grün sonst. Die Gründe sind dieselben Sätze wie in der Startplatz-Ansicht, die wichtigsten zuerst.
 * Bewusst an der Sicherheit festgemacht und nicht am Score allein: ein ruhiger Wintertag mit Score 76 ist ein
 * guter Schulungstag, ein Thermiktag mit 82 und Böen ist es nicht.
 */
export function studentVerdict(day, conf = null) {
  const b = day?.best, hs = windowHours(day);
  if (!b || !hs.length) return { ...VERDICT.no, score: b?.score ?? null, why: [{ lvl: 'danger', t: day?.hours?.length ? 'Kein brauchbares Startfenster' : 'Der Flugtag ist vorbei oder es fehlen Daten' }] };
  const seen = new Map();
  for (const h of hs) for (const x of h.why || []) {
    if (!SAFETY.has(x.k) || x.lvl === 'ok') continue;
    const key = x.k + ':' + x.lvl, old = seen.get(key);
    if (!old) seen.set(key, { ...x, h: h.h });
  }
  const hard = hs.some(h => (h.hard || []).length);
  const items = [...seen.values()].sort((p, q) => (p.lvl === 'danger' ? 0 : 1) - (q.lvl === 'danger' ? 0 : 1));
  const why = items.slice(0, 3).map(x => ({ lvl: x.lvl, t: x.t, h: x.h }));
  let v;
  if (b.score < 55 || hard || items.some(x => x.lvl === 'danger')) v = VERDICT.no;
  else if (b.score < 70 || items.length || conf?.level === 'unsicher') v = VERDICT.check;
  else v = VERDICT.go;
  if (b.score < 55 && !why.length) why.push({ lvl: 'danger', t: `Score nur ${b.score} von 100` });
  if (v === VERDICT.check && !why.length) why.push({ lvl: 'warn', t: conf?.level === 'unsicher' ? 'Prognose unsicher: ' + (conf.why?.[0] || 'Modelle uneinig') : `Score ${b.score}: kein klares Startsignal` });
  if (v === VERDICT.go) {
    const ok = hs.flatMap(h => (h.why || []).filter(x => x.k === 'Start' || x.k === 'Wetterlage'));
    why.push(...ok.slice(0, 2).map(x => ({ lvl: 'ok', t: x.t })));
  }
  return { ...v, score: b.score, why };
}

/* ---------------------------------------------------------------- Schnappschuss beim Senden */
const pickHour = h => (h ? {
  h: h.h, score: h.score, speed: h.speed, gust: h.gust, dir: h.dir, wd: h.wd, tail: h.tail, cloudMargin: h.cloudMargin,
  topMargin: h.topMargin, thermalTop: h.thermalTop, sun: h.sun, pop: h.pop, cape: h.cape, valley: h.valley, hard: h.hard || [],
  why: (h.why || []).map(x => ({ k: x.k, lvl: x.lvl, t: x.t }))
} : null);

/** Lage in der Region (Föhn, Bise, Front, Gewitter) im Fenster: das Schlimmste je Thema. */
export function regionSummary(regionDay, from = 10, to = 17) {
  const hs = (regionDay?.hours || []).filter(h => h.h >= from && h.h < to);
  const worst = key => (hs.some(h => h[key] === 'danger') ? 'danger' : hs.some(h => h[key] === 'warn') ? 'warn' : 'ok');
  return { foehn: worst('foehn'), bise: hs.some(h => h.bise === 'danger' || (h.bise === 'warn' && !h.biseWeak)) ? (hs.some(h => h.bise === 'danger') ? 'danger' : 'warn') : 'ok', front: worst('front'), storm: hs.some(h => (h.cape || 0) >= 800 || h.storm === 'danger') ? 'danger' : hs.some(h => (h.cape || 0) >= 500 || h.storm === 'warn') ? 'warn' : 'ok' };
}

/**
 * Was der Fluglehrer gesendet hat, eingefroren: so bleibt das Quiz gleich, auch wenn die Prognose später neu
 * rechnet. detail: siteDetail(…, 'careful'), d: Tagesindex, conf: Prognosesicherheit des Tages, regionDay: Lage.
 */
export function briefSnapshot(detail, d, conf = null, regionDay = null) {
  const day = detail?.days?.[d];
  if (!day) return null;
  const v = studentVerdict(day, conf), b = day.best;
  const ref = b ? b.peak ?? b.from : 13;
  const hs = windowHours(day);
  const s = detail.site;
  return {
    v: 2, level: 'careful', date: day.date,
    site: { id: s.id, name: s.name, short: s.short || null, alt: s.alt, aspects: s.aspects || [] },
    best: b ? { score: b.score, from: b.from, to: b.to, peak: b.peak ?? null, label: b.decision?.label || null } : null,
    verdict: { k: v.k, label: v.label, cls: v.cls, score: v.score, why: v.why },
    conf: conf ? { level: conf.level, why: (conf.why || []).slice(0, 2) } : null,
    region: regionSummary(regionDay, b ? b.from : 10, b ? b.to : 17),
    ref: pickHour(day.hours.find(h => h.h === ref) || hs[Math.floor(hs.length / 2)] || null),
    hours: hs.map(h => ({ h: h.h, score: h.score, speed: h.speed, gust: h.gust, dir: h.dir }))
  };
}

/* ---------------------------------------------------------------- Tagesquiz */
const DIR8 = ['Norden', 'Nordosten', 'Osten', 'Südosten', 'Süden', 'Südwesten', 'Westen', 'Nordwesten'];
export const dir8 = deg => DIR8[R((((deg % 360) + 360) % 360) / 45) % 8];
const aspectsTxt = a => [...new Set((a || []).map(dir8))].join(' und ') || 'unbekannt';

/** Ein Fragebaustein: Frage, Antworten (die richtige zuerst, gemischt wird später), Erklärung. */
const Q = (id, topic, q, right, wrong, why) => ({ id, topic, q, opts: [right, ...wrong], why });

/** Fragen aus den Zahlen des Tages. Nur Fragen, deren Antwort eindeutig aus den Daten folgt. */
export function dataQuestions(snap) {
  const out = [], r = snap?.ref, site = snap?.site?.short || snap?.site?.name || 'Startplatz', at = r ? `um ${r.h} Uhr` : '';
  if (!snap) return out;
  // Ampel für Schüler: immer dabei
  const others = Object.values(VERDICT).filter(x => x.k !== snap.verdict.k).map(x => x.label);
  out.push(Q('verdict', 'verdict', `Ist der Startplatz ${site} an diesem Tag laut AFC für Schüler geeignet?`, snap.verdict.label, others,
    `AFC sagt «${snap.verdict.label}»${snap.verdict.why?.length ? ': ' + snap.verdict.why.map(x => x.t).join('; ') : ''}. Den Entscheid trifft immer der Fluglehrer vor Ort.`));
  if (r && isNum(r.dir) && isNum(r.speed) && r.speed >= 5) {
    out.push(Q('dir', 'wind', `Aus welcher Richtung weht der Wind ${at} am Startplatz ${site}?`, `Aus ${dir8(r.dir)}`, [`Aus ${dir8(r.dir + 180)}`, `Aus ${dir8(r.dir + 90)}`],
      `Prognose ${at}: ${r.speed} km/h aus ${dir8(r.dir)}. Der Startplatz schaut nach ${aspectsTxt(snap.site.aspects)}.`));
    if (isNum(r.wd)) {
      const tail = (r.tail || 0) > 3 || r.wd > 100, side = !tail && r.wd > 45;
      const right = tail ? 'Von hinten (Rückenwind)' : side ? 'Schräg von der Seite' : 'Von vorn';
      out.push(Q('face', 'wind', `Wie kommt der Wind ${at} am Startplatz ${site} an?`, right, ['Von vorn', 'Schräg von der Seite', 'Von hinten (Rückenwind)'].filter(x => x !== right),
        `Der Hang schaut nach ${aspectsTxt(snap.site.aspects)}, der Wind kommt aus ${dir8(r.dir)} (${r.wd}° neben der Hangrichtung). ${tail ? 'Mit Rückenwind wird nicht gestartet.' : side ? 'Seitenwind macht den Start und das Aufziehen schwieriger.' : 'Wind von vorn ist ideal für den Start.'}`));
    }
  }
  if (r && isNum(r.speed) && isNum(r.gust)) {
    const d = Math.max(0, r.gust - r.speed);
    const B = ['Ruhig: Böen weniger als 6 km/h über dem Wind', 'Böig: Böen 6 bis 10 km/h über dem Wind', 'Sehr böig: Böen mehr als 10 km/h über dem Wind'];
    const i = d < 6 ? 0 : d <= 10 ? 1 : 2;
    out.push(Q('gust', 'gust', `Wind ${r.speed} km/h, Böen ${r.gust} km/h ${at}: Wie ist die Luft?`, B[i], B.filter((_, k) => k !== i),
      `Der Unterschied zwischen Böen und Wind beträgt ${d} km/h. Für Schüler rechnet AFC ab 6 km/h mit böiger und ab 10 km/h mit sehr unruhiger Luft.`));
  }
  if (r && isNum(r.cloudMargin)) {
    const B = ['Weniger als 400 m über dem Start', '400 bis 1500 m über dem Start', 'Mehr als 1500 m über dem Start'];
    const i = r.cloudMargin < 400 ? 0 : r.cloudMargin <= 1500 ? 1 : 2;
    out.push(Q('base', 'cloud', `Wie hoch liegt die Wolkenbasis ${at} über dem Startplatz ${site}?`, B[i], B.filter((_, k) => k !== i),
      `Die Basis liegt ${at} rund ${R(r.cloudMargin / 50) * 50} m über dem Start. ${r.cloudMargin < 400 ? 'Knapp: Gefahr, in die Wolke zu geraten.' : 'Genug Abstand für einen Flug ohne Wolkenkontakt.'}`));
  }
  if (r && isNum(r.topMargin) && (r.sun ?? 100) >= 80) {
    const B = ['Kaum über den Start (weniger als 300 m)', '300 bis 1000 m über den Start', 'Mehr als 1000 m über den Start'];
    const i = r.topMargin < 300 ? 0 : r.topMargin <= 1000 ? 1 : 2;
    out.push(Q('therm', 'thermal', `Wie hoch reicht die Thermik ${at} am Startplatz ${site} ungefähr?`, B[i], B.filter((_, k) => k !== i),
      `Die Thermik reicht ${at} bis etwa ${isNum(r.thermalTop) ? R(r.thermalTop / 100) * 100 + ' m' : 'knapp ' + r.topMargin + ' m über den Start'}${isNum(r.thermalTop) ? `, also rund ${R(r.topMargin / 50) * 50} m über den Start` : ''}. ${r.topMargin < 300 ? 'Das wird eher ein Abgleiter.' : 'Damit ist Steigen möglich.'}`));
  }
  if (snap.best) {
    const b = snap.best, len = b.to - b.from, fmt = (f, t) => `${f} bis ${t} Uhr`;
    const alt = [[b.from - 3, b.to - 3], [b.from + 3, b.to + 3], [b.from - 2, b.from - 2 + len], [b.to + 1, b.to + 1 + len]]
      .filter(([f, t]) => f >= 7 && t <= 20 && t > f && !(f === b.from && t === b.to)).map(([f, t]) => fmt(f, t));
    const wrong = [...new Set(alt)].filter(x => x !== fmt(b.from, b.to)).slice(0, 2);
    if (wrong.length === 2) out.push(Q('window', 'window', `Wann ist laut AFC das beste Startfenster am Startplatz ${site}?`, fmt(b.from, b.to), wrong,
      `AFC rechnet das beste Fenster von ${b.from} bis ${b.to} Uhr (Score ${b.score}). Davor oder danach ist es schwächer oder unruhiger.`));
  }
  if (r?.valley && isNum(r.valley[0])) {
    const v = Math.max(r.valley[0], 0.75 * (r.valley[1] || 0));
    const B = ['Schwach (unter 15 km/h)', 'Mässig (15 bis 22 km/h)', 'Stark (über 22 km/h), Landung anspruchsvoll'];
    const i = v < 15 ? 0 : v < 22 ? 1 : 2;
    out.push(Q('valley', 'valley', `Wie stark ist der Talwind ${at} am Landeplatz?`, B[i], B.filter((_, k) => k !== i),
      `Talwind ${r.valley[0]} km/h mit Böen bis ${r.valley[1] ?? r.valley[0]} km/h. Ab etwa 22 km/h wird die Landung für Schüler anspruchsvoll.`));
  }
  // Wetterlage nur, wenn genau ein Thema oder gar keins zutrifft (sonst wäre die Antwort nicht eindeutig)
  const g = snap.region || {};
  const on = [['foehn', 'Föhn'], ['bise', 'Bise'], ['storm', 'Schauer oder Gewitter'], ['front', 'Eine Kaltfront']].filter(([k]) => g[k] && g[k] !== 'ok');
  if (on.length <= 1) {
    const calm = 'Ruhige Lage ohne Föhn, Bise, Front oder Gewitter';
    const right = on.length ? on[0][1] : calm;
    const pool = ['Föhn', 'Bise', 'Schauer oder Gewitter', calm].filter(x => x !== right);
    out.push(Q('lage', on.length ? on[0][0] : 'calm', 'Welche Wetterlage spielt an diesem Tag im Berner Oberland die grösste Rolle?', right, pool.slice(0, 2),
      on.length ? `AFC sieht im Startfenster ${right === 'Eine Kaltfront' ? 'eine Kaltfront' : right}${g[on[0][0]] === 'danger' ? ' mit Gefahr (K.-o.)' : ' (Vorsicht)'}.` : 'Im Startfenster sieht AFC weder Föhn noch Bise, keine Front und kein Gewitter.'));
  }
  return out;
}

/** Theoriefragen je Thema. Fachlich bewusst einfach und eindeutig, passend zum Schulungsstoff Meteo. */
export const THEORY = {
  foehn: [
    Q('t-foehn-1', 'foehn', 'Woran erkennst du eine Föhnlage?', 'Druckunterschied Süd–Nord, Föhnfenster und linsenförmige Wolken', ['Nebelmeer im Mittelland und kalter Nordostwind', 'Viele kleine Quellwolken schon am Morgen'], 'Föhn entsteht, wenn auf der Alpensüdseite höherer Druck herrscht. Typisch sind ein blaues Föhnfenster, Lenticularis-Wolken und ein stürmischer Wind auf den Kreten.'),
    Q('t-foehn-2', 'foehn', 'Warum ist Föhn für Gleitschirme gefährlich?', 'Turbulenz und plötzlicher Starkwind, auch wenn es am Start noch ruhig ist', ['Er bringt immer Regen auf die Alpennordseite', 'Er macht die Thermik zu schwach zum Fliegen'], 'Föhn kann jederzeit in die Täler durchbrechen. Dann wird es innert Minuten stark und sehr turbulent.')
  ],
  bise: [
    Q('t-bise-1', 'bise', 'Aus welcher Richtung kommt die Bise?', 'Aus Nordosten', ['Aus Südwesten', 'Aus Süden'], 'Die Bise ist ein kalter Wind aus Nordosten, der zwischen Jura und Alpen kanalisiert wird.'),
    Q('t-bise-2', 'bise', 'Wo ist es bei Bise besonders turbulent?', 'Im Lee: auf Süd- und Westseiten hinter Kreten', ['Im Luv auf den Nordosthängen', 'Direkt über dem See'], 'Hinter Kreten und Hügeln entstehen bei Bise Rotoren. Am Thuner- und Brienzersee liegen viele Süd- und Westhänge im Lee.')
  ],
  front: [
    Q('t-front-1', 'front', 'Was passiert, wenn eine Kaltfront durchzieht?', 'Der Wind dreht, starke Böen und oft Schauer oder Gewitter', ['Es wird ruhig und warm', 'Die Thermik wird gleichmässig und schwach'], 'Vor und mit der Kaltfront kommen Winddrehung, Böen und Niederschlag. Danach ist es oft böig und kalt.')
  ],
  storm: [
    Q('t-storm-1', 'storm', 'Woran erkennst du ein aufkommendes Gewitter?', 'Quellwolken wachsen schnell in die Höhe, werden dunkel und breit', ['Der Himmel ist wolkenlos und dunstig', 'Am Morgen liegt Nebel im Tal'], 'Schnell wachsende, dunkle Quellwolken sind das Zeichen, sofort zu landen. Gewitter saugen Luft an und machen Böen weit voraus.')
  ],
  wind: [
    Q('t-wind-1', 'wind', 'Warum startest du nie mit Rückenwind?', 'Du brauchst viel mehr Tempo und der Start wird gefährlich', ['Weil der Schirm dabei nass wird', 'Weil die Thermik dann zu stark ist'], 'Mit Rückenwind musst du die Windgeschwindigkeit zusätzlich erlaufen. Der Startlauf wird lang und ein Abbruch schwierig.'),
    Q('t-wind-2', 'wind', 'Was bedeutet Seitenwind am Startplatz?', 'Der Schirm steigt schief auf und will zur Seite wegziehen', ['Der Start wird einfacher', 'Es gibt dann nie Thermik'], 'Bei Seitenwind steigt der Schirm einseitig auf. Startrichtung prüfen und nur innerhalb der Grenzen des Startplatzes starten.')
  ],
  gust: [
    Q('t-gust-1', 'gust', 'Was sagt ein grosser Unterschied zwischen Wind und Böen?', 'Die Luft ist unruhig und turbulent', ['Die Thermik ist schwach', 'Der Wind kommt sicher von vorn'], 'Je grösser der Abstand zwischen mittlerem Wind und Böen, desto ruppiger ist die Luft. Für Schüler ist das schnell zu viel.')
  ],
  cloud: [
    Q('t-cloud-1', 'cloud', 'Was bedeutet eine Wolkenbasis knapp über dem Startplatz?', 'Gefahr, in die Wolke zu geraten und die Sicht zu verlieren', ['Ideale Thermik bis in grosse Höhe', 'Keinen Einfluss auf den Flug'], 'In der Wolke fehlt die Sicht und die Orientierung. Mit tiefer Basis genug Abstand halten oder nicht starten.')
  ],
  thermal: [
    Q('t-therm-1', 'thermal', 'Wann ist die Thermik an einem Sommertag meist am stärksten?', 'Am frühen Nachmittag', ['Am frühen Morgen', 'Am Abend nach Sonnenuntergang'], 'Die Sonne heizt den Boden bis in den Nachmittag auf. Am stärksten und ruppigsten ist die Thermik meist zwischen 13 und 16 Uhr.'),
    Q('t-therm-2', 'thermal', 'Welcher Hang bekommt am Vormittag zuerst Sonne und Thermik?', 'Ein Osthang', ['Ein Westhang', 'Ein Nordhang'], 'Die Sonne steht am Vormittag im Osten und Südosten. Westhänge kommen erst am Nachmittag dran.')
  ],
  valley: [
    Q('t-valley-1', 'valley', 'Warum ist der Talwind am Landeplatz am Nachmittag oft stärker?', 'Die Sonne erwärmt die Hänge und Luft strömt talaufwärts nach', ['Weil am Nachmittag immer Föhn kommt', 'Weil es am Nachmittag kühler wird'], 'Warme Luft steigt an den Hängen auf, kühlere Luft fliesst vom Flachland ins Tal nach. Der Talwind legt bis am Nachmittag zu.')
  ],
  calm: [
    Q('t-calm-1', 'calm', 'Was bedeutet eine Inversion für deinen Flug?', 'Die Thermik endet an der Inversion, darüber ist die Luft stabil', ['Es gibt sicher Gewitter', 'Der Wind dreht auf Nord'], 'In der Inversion wird es nach oben wärmer. Aufsteigende Luft bremst dort ab: die Thermik endet, die Luft darüber ist ruhig.'),
    Q('t-calm-2', 'calm', 'Ruhige, stabile Tage mit wenig Thermik: Was erwartet dich?', 'Ruhige Luft und eher ein Abgleiter, gut für Schulungsflüge', ['Starke Thermik bis 4000 m', 'Viel Turbulenz am Start'], 'Stabile Luft heisst wenig Thermik, aber auch wenig Turbulenz. Gute Tage zum Üben von Start, Flug und Landung.')
  ]
};

/** Welche Theoriethemen zum Tag passen, das wichtigste zuerst. */
export function topicsFor(snap) {
  const g = snap?.region || {}, r = snap?.ref || {}, t = [];
  if (g.foehn !== 'ok' && g.foehn) t.push('foehn');
  if (g.bise !== 'ok' && g.bise) t.push('bise');
  if (g.front !== 'ok' && g.front) t.push('front');
  if (g.storm !== 'ok' && g.storm) t.push('storm');
  if ((r.tail || 0) > 3 || (r.wd || 0) > 45) t.push('wind');
  if (isNum(r.gust) && isNum(r.speed) && r.gust - r.speed >= 6) t.push('gust');
  if (isNum(r.cloudMargin) && r.cloudMargin < 600) t.push('cloud');
  if (r.valley && Math.max(r.valley[0] || 0, 0.75 * (r.valley[1] || 0)) >= 15) t.push('valley');
  if (isNum(r.topMargin) && r.topMargin >= 600 && (r.sun ?? 100) >= 80) t.push('thermal');
  if (!t.length || (isNum(r.topMargin) && r.topMargin < 300)) t.push('calm');
  return [...new Set(t)];
}

/** Zufall mit Startwert (gleiche Fragen beim Bewerten wie beim Anzeigen). */
export function seeded(str) {
  let h = 2166136261;
  for (const c of String(str)) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); }
  return () => { h += 0x6d2b79f5; let x = h; x = Math.imul(x ^ (x >>> 15), x | 1); x ^= x + Math.imul(x ^ (x >>> 7), x | 61); return ((x ^ (x >>> 14)) >>> 0) / 4294967296; };
}
const shuffle = (a, rnd) => { const b = [...a]; for (let i = b.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [b[i], b[j]] = [b[j], b[i]]; } return b; };

/**
 * Das Quiz eines Schülers für ein Briefing: immer die Ampelfrage, dazu zwei Fragen aus den Zahlen des Tages und
 * eine Theoriefrage zum wichtigsten Thema. Startwert = Briefing und Schüler: jeder bekommt seine eigene Auswahl
 * und Reihenfolge, beim Bewerten dieselbe. Antwort a = Index der richtigen Antwort nach dem Mischen.
 */
export function quizFor(snap, seed, n = QUIZ_N) {
  const rnd = seeded(seed);
  const data = dataQuestions(snap), first = data.find(q => q.id === 'verdict');
  const rest = shuffle(data.filter(q => q !== first), rnd);
  const topics = topicsFor(snap);
  // Ab Briefing-Version 2 kommen die Fragen der Lernseiten (Stufe Anfänger und Intermediate) dazu: eine Quelle für alle Theoriefragen.
  // Ältere Briefings behalten genau ihre Fragen (gleicher Startwert, gleicher Pool beim Anzeigen und Bewerten).
  const pool = t => [...(THEORY[t] || []), ...((snap?.v || 1) >= 2 ? quizItems(t).filter(q => q.lv <= 2) : [])];
  const theoryPool = topics.flatMap(pool);
  const main = pool(topics[0]);
  const theory = main.length ? main[Math.floor(rnd() * main.length)] : theoryPool[0];
  const pick = [first, ...rest.slice(0, n - 2)].filter(Boolean);
  if (theory) pick.push(theory);
  for (const q of shuffle(theoryPool, rnd)) { if (pick.length >= n) break; if (!pick.includes(q)) pick.push(q); }
  for (const q of rest.slice(n - 2)) { if (pick.length >= n) break; pick.push(q); }
  return pick.slice(0, n).map(q => {
    const order = shuffle(q.opts.map((_, i) => i), rnd);
    return { id: q.id, topic: q.topic, q: q.q, opts: order.map(i => q.opts[i]), a: order.indexOf(0), why: q.why };
  });
}

/** Ohne Lösungen, für den Schüler vor dem Abschicken. */
export const quizPublic = qs => qs.map(({ id, q, opts }) => ({ id, q, opts }));

/** Antworten bewerten: { answers: [i…], right, total, items: [{ ok, a, pick, why }] }. */
export function gradeQuiz(qs, answers) {
  const ans = qs.map((_, i) => (Number.isInteger(answers?.[i]) && answers[i] >= 0 && answers[i] < qs[i].opts.length ? answers[i] : null));
  if (ans.some(x => x === null)) return null;
  const items = qs.map((q, i) => ({ ok: ans[i] === q.a, a: q.a, pick: ans[i], why: q.why }));
  return { answers: ans, right: items.filter(x => x.ok).length, total: qs.length, items };
}

/* ---------------------------------------------------------------- Wer hat es gesehen? */
/** Übersicht für den Fluglehrer: wer hat das Briefing geöffnet, wer das Quiz gelöst. */
export function readStatus(students = [], views = []) {
  const by = new Map(views.map(v => [v.uid, v]));
  const list = students.map(s => {
    const v = by.get(s.uid);
    const q = v?.quiz ? JSON.parse(v.quiz) : null;
    return { uid: s.uid, name: s.name, photo: s.photo || null, seen: v?.first_at || null, quiz: q ? { right: q.right, total: q.total, at: q.at } : null };
  }).sort((a, b) => (a.seen ? 1 : 0) - (b.seen ? 1 : 0) || a.name.localeCompare(b.name, 'de'));
  const seen = list.filter(x => x.seen).length, done = list.filter(x => x.quiz);
  const avg = done.length ? Math.round(done.reduce((t, x) => t + x.quiz.right / x.quiz.total, 0) / done.length * 100) : null;
  return { list, seen, total: list.length, quiz: done.length, avg };
}

/** Briefing-Mitteilung an einen Schüler (nachts 22–6 Uhr nicht; die App zeigt es trotzdem). */
export function briefNotice(brief, teacher, hour = 12, remind = false) {
  if (hour >= 22 || hour < 6) return null;
  const v = brief.snap?.verdict;
  const day = brief.dayWord || '';
  return {
    key: `brief:${brief.id}${remind ? ':r' + brief.remindN : ''}`, tag: `brief-${brief.id}`,
    title: remind ? `Erinnerung: Briefing ${brief.snap?.site?.short || brief.snap?.site?.name || ''}` : `Briefing von ${teacher}: ${brief.snap?.site?.short || brief.snap?.site?.name || ''}${day ? ' ' + day : ''}`,
    body: `${v ? v.label + '. ' : ''}${brief.meet ? 'Treffpunkt: ' + brief.meet + '. ' : ''}Kurz anschauen und das Tagesquiz lösen.`,
    url: '/?brief=' + brief.id
  };
}
