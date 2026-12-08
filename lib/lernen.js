// Lernen: Theorie-Seiten für Pilotinnen und Piloten, nach Sparte und Stufe.
// Reine Daten (kein HTML): der Browser zeichnet sie (lernen-ui.js), der Server kann die Quizfragen nutzen (Flugschul-Modus).
// Läuft im Server und im Browser (als /lernen.js).
//
// Lektion: { id, sec, t, lv 1-4, diff 1-5, risk 1-5, min, sum, pre, blocks, quiz, src }
//   blocks: { h, p:[…] } | { anim:'thermal'|'heli'|… , cap } | { h, steps:[[fett, text], …], note } | { h, list:[…] }
//           | { warn:{ h, list } } | { tip:{ h, list } }
//   quiz:   { id (stabil, nie ändern), topic, q, opts (richtige Antwort zuerst, die App mischt), why }
//   topic:  foehn, bise, front, storm, wind, gust, cloud, thermal, valley, calm, launch, landing, safety, rules, gear, acro, xc
// Ohne blocks ist eine Lektion geplant, aber noch nicht geschrieben (die App zeigt sie als «kommt bald»).
//
// Grundsatz: genau und sicher. Bei Manövern mit hoher Gefahr erklären wir, was es ist, was es voraussetzt,
// wie es im Kurs aufgebaut wird und welche Fehler typisch sind. Genaue Steuerwege zeigt der Fluglehrer (sie hängen vom Schirm ab).

export const LEVELS = { 1: 'Anfänger', 2: 'Intermediate', 3: 'Fortgeschritten', 4: 'Profi' };

export const SECTIONS = [
  { id: 'wetter', t: 'Wetter verstehen', d: 'Was die Luft macht und was das fürs Fliegen heisst' },
  { id: 'thermik', t: 'Thermikfliegen', d: 'Vom ersten Bart bis zur starken Sommerthermik' },
  { id: 'strecke', t: 'Streckenfliegen', d: 'Vom Hausberg weg, Schritt für Schritt' },
  { id: 'startlandung', t: 'Start und Landung', d: 'Die zwei Momente, in denen am meisten passiert' },
  { id: 'sicherheit', t: 'Sicherheit und Notfälle', d: 'Was tun, wenn es eng wird' },
  { id: 'acro', t: 'Acro und Manöver', d: 'Nur mit Sicherheitstraining und über Wasser lernen' },
  { id: 'regeln', t: 'Regeln in der Schweiz', d: 'Was du wissen musst, bevor du abhebst' },
  { id: 'material', t: 'Material', d: 'Schirm, Gurtzeug, Retter' }
];

const SRC = {
  skills: ['SHV: Der Skills-Check (Swiss Glider 2018)', 'https://www.shv-fsvl.ch/fileadmin/files/redakteure/Allgemein/Sicherheit/Sicherheit/2018_DerSkillsCheck.pdf'],
  dhvBasics: ['DHV Lehrmaterial: Gleitschirm Safety Basics', 'https://www.dhv.de/media/jahre/2024/02_fliegen/Lehrmaterial/Artikel/Flugtechnik/FlugpraxisFlugtechnik/4_2023_239_Gleitschirm_Safety_Basics.pdf'],
  siku: ['SHV: Sicherheitstraining', 'https://www.shv-fsvl.ch/fileadmin/files/redakteure/Allgemein/Sicherheit/Sicherheit/SichrheitstrainingSHV_DE.pdf'],
  sikuWeisung: ['SHV: Weisung Sicherheitstraining', 'https://www.shv-fsvl.ch/fileadmin/files/redakteure/Allgemein/Ausbildung/Weisungen/Weisung_SIKU_DE.pdf'],
  trickmap: ['Swiss Acro League: Trickmap (Stufen)', 'https://www.swissleague.ch/files/v260128094208/upload/Acro_Trickmap.pdf']
};

const ACRO_WARN = { h: 'Zuerst ein Sicherheitstraining, dann ein Acro-Kurs', list: [
  'Acro lernst du nur in einem Kurs über Wasser: mit Fluglehrer am Funk, Rettungsboot und Schwimmweste.',
  'Nie über Land üben und nie allein ausprobieren. Ein Fehler endet schnell in einem Twist, einem Verhänger oder einem Notschirmwurf.'
] };

export const LESSONS = [
  /* ---------------------------------------------------------------- Wetter */
  { id: 'thermik-entsteht', sec: 'wetter', t: 'Wie Thermik entsteht', lv: 1, diff: 1, risk: 1, sum: 'Sonne, Boden, Ablösung, Tageszeit' },
  { id: 'talwind', sec: 'wetter', t: 'Talwind und Bergwind', lv: 1, diff: 2, risk: 2, sum: 'Warum es am Nachmittag am Landeplatz bläst' },
  { id: 'foehn', sec: 'wetter', t: 'Föhn erkennen', lv: 2, diff: 3, risk: 4, sum: 'Druckdifferenz, Föhnmauer, Lenticularis, wann nicht fliegen' },
  { id: 'bise', sec: 'wetter', t: 'Bise', lv: 2, diff: 3, risk: 4, sum: 'Nordostlage, Kanalisierung, Bödeli-Effekt' },
  { id: 'lee', sec: 'wetter', t: 'Lee und Rotor', lv: 2, diff: 3, risk: 4, sum: 'Hinter Kreten, Gefahr in Bodennähe' },
  { id: 'gewitter', sec: 'wetter', t: 'Gewitter und Überentwicklung', lv: 1, diff: 2, risk: 5, sum: 'Cumulus wächst, früh landen' },
  { id: 'wolken', sec: 'wetter', t: 'Wolken lesen', lv: 2, diff: 2, risk: 2, sum: 'Cumulus, Basis, Abschirmung' },
  { id: 'inversion', sec: 'wetter', t: 'Inversion und Nebelmeer', lv: 2, diff: 2, risk: 1, sum: 'Sperrschichten, ruhige Wintertage' },

  /* ---------------------------------------------------------------- Thermik */
  {
    id: 'thermik-1', sec: 'thermik', t: 'Thermikfliegen Anfänger', lv: 1, diff: 2, risk: 2, min: 8,
    sum: 'Erkennen, einfliegen, zentrieren, Regeln im Bart',
    pre: 'Du fliegst sicher vom Hausberg, startest und landest sauber und kennst deinen Schirm (EN-A oder EN-B, passend zu dir).',
    blocks: [
      { h: 'Was ist Thermik?', p: [
        'Die Sonne wärmt den Boden, der Boden wärmt die Luft darüber. Wird diese Luft wärmer als die Umgebung, löst sie sich als Blase oder Schlauch und steigt. Ablösungen gibt es dort, wo sich warme Luft sammelt und an einer Kante abreisst: Felsen, Geröll, Waldränder, Kreten, Dörfer.',
        'Morgens tragen zuerst die Osthänge, mittags die Südhänge, am Nachmittag die Westhänge. Im Frühling ist die Thermik oft am kräftigsten, weil die Luft oben noch kalt ist.'] },
      { anim: 'thermal', h: 'So zentrierst du (von oben gesehen)', cap: 'Orange = Thermikkern, er wandert mit dem Wind.' },
      { h: 'Schritt für Schritt', steps: [
        ['Erkennen.', 'Der Schirm nickt zurück oder ein Flügel wird angehoben, das Vario piepst. Hinweise von weitem: Vögel, kreisende Piloten, ein entstehender Cumulus über einer Kante.'],
        ['Hineinfliegen.', 'Wenn der Schirm zurücknickt, kurz geradeaus weiterfliegen, bis das Steigen spürbar ist. Dann eindrehen.'],
        ['Zur richtigen Seite drehen.', 'Hebt es dir den linken Flügel an, liegt die Thermik links: Drehe nach links, also zur angehobenen Seite.'],
        ['Gleichmässig kreisen.', 'Gewicht nach innen, innere Bremse dosiert, äussere leicht mitführen. Konstante Schräglage und konstanter Druck sind wichtiger als ein enger Kreis.'],
        ['Kreis verschieben.', 'Wird das Steigen auf einer Seite stärker, dort 2 bis 3 Sekunden flacher fliegen und dann wieder eindrehen. So rutscht dein Kreis in den Kern.'],
        ['Wind beachten.', 'Die Thermik wird mit dem Wind versetzt. Kreist du mit, driftest du hinter die Krete, ins Lee. Darum: Abstand zum Gelände und genug Höhe über der Kante.']] },
      { h: 'Regeln im Bart', list: [
        'Wer zuerst in der Thermik kreist, bestimmt die Drehrichtung. Alle anderen drehen gleich.',
        'In Hangnähe keine ganzen Kreise zum Hang hin: Achten fliegen und immer vom Hang weg wenden.',
        'Andere Piloten immer sehen können. Wer niemanden sieht, kann auch niemandem ausweichen.',
        'Abstand zu Wolken halten. In die Wolke fliegen ist verboten und gefährlich (Wolkensaugen nahe der Basis).'] },
      { warn: { h: 'Wann du besser landest oder gar nicht startest', list: [
        'Cumulus türmen sich schnell auf, die Basis wird dunkel, Schauer in der Nähe: Gewitter möglich, sofort landen.',
        'Die Thermik wird so ruppig, dass du dich nicht mehr wohl fühlst. Das ist kein Versagen, sondern gutes Urteil.',
        'Föhn oder Bise im Anzug, starker Wind in der Höhe. AFC zeigt dir das im Entscheid.',
        'Am Landeplatz kann am Nachmittag starker Talwind blasen, und über heissen Feldern bilden sich Staubteufel.'] } },
      { tip: { h: 'Tipps für den Anfang', list: [
        'Beginne am Vormittag oder späten Nachmittag. Die starke Mittagsthermik kommt später.',
        'Fliege einen Schirm, der zu dir passt, nicht einen, der gut aussieht. Fähigkeiten kann man nicht kaufen.',
        'Fliege mit erfahrenen Piloten, folge ihnen in die Thermik und frage nach dem Flug nach.',
        'Besuche ein Sicherheitstraining. Wer Klapper kennt, fliegt in Thermik entspannter.'] } }
    ],
    quiz: [
      { id: 'th1-seite', topic: 'thermal', q: 'Beim Einflug hebt es dir den rechten Flügel an. Wohin drehst du?', opts: ['Nach rechts, zur angehobenen Seite', 'Nach links, weg von der Thermik', 'Geradeaus weiter'], why: 'Der angehobene Flügel liegt im Steigen. Die Thermik ist auf dieser Seite.' },
      { id: 'th1-richtung', topic: 'thermal', q: 'Zwei Piloten kreisen schon in einer Thermik nach links. Wie fliegst du ein?', opts: ['Auch nach links', 'Nach rechts, dann sieht man sich besser', 'Egal, wenn genug Abstand ist'], why: 'Der Erste bestimmt die Drehrichtung, alle anderen drehen gleich.' },
      { id: 'th1-turm', topic: 'storm', q: 'Über dir türmt sich ein Cumulus schnell zu einem Turm auf. Was tust du?', opts: ['Landen, Gewitter möglich', 'Höher steigen, der Turm trägt gut', 'Unter der Wolke warten'], why: 'Schnelles Wachsen ist ein Zeichen für Überentwicklung. Früh landen.' }
    ],
    src: [SRC.skills, SRC.dhvBasics]
  },
  { id: 'thermik-2', sec: 'thermik', t: 'Thermikfliegen Intermediate', lv: 2, diff: 3, risk: 3, sum: 'Zerrissene Thermik, Windversatz, mit anderen kreisen, aktiv fliegen' },
  { id: 'thermik-3', sec: 'thermik', t: 'Thermikfliegen Fortgeschritten', lv: 3, diff: 3, risk: 3, sum: 'Starke Sommerthermik, Lee-Thermik, Wolkenbasis, mentale Stärke' },

  /* ---------------------------------------------------------------- Strecke */
  { id: 'strecke-1', sec: 'strecke', t: 'Strecke Einstieg', lv: 2, diff: 3, risk: 3, sum: 'Erste Talquerung, Landeplätze unterwegs, Planung mit AFC' },
  { id: 'strecke-2', sec: 'strecke', t: 'Strecke Intermediate', lv: 3, diff: 3, risk: 3, sum: 'Gleitpfade, Sollfahrt, Beschleuniger, Luftraum' },
  { id: 'strecke-3', sec: 'strecke', t: 'Strecke Profi', lv: 4, diff: 4, risk: 4, sum: 'FAI-Dreiecke, Taktik, Entscheidungen unter Druck' },

  /* ---------------------------------------------------------------- Start und Landung */
  { id: 'start-vorwaerts', sec: 'startlandung', t: 'Vorwärtsstart', lv: 1, diff: 2, risk: 2, sum: 'Aufziehen, Kontrollblick, Abbruch' },
  { id: 'start-rueckwaerts', sec: 'startlandung', t: 'Rückwärtsstart', lv: 1, diff: 2, risk: 2, sum: 'Ab wann, Kreuzen, Ausdrehen' },
  { id: 'landevolte', sec: 'startlandung', t: 'Landevolte', lv: 1, diff: 2, risk: 3, sum: 'Position, Gegenanflug, Queranflug, Endanflug' },
  { id: 'aussenlandung', sec: 'startlandung', t: 'Aussenlandung', lv: 2, diff: 3, risk: 3, sum: 'Feld wählen, Hindernisse, Wind lesen' },
  { id: 'toplanding', sec: 'startlandung', t: 'Toplanding', lv: 2, diff: 3, risk: 3, sum: 'Anflug, Lee hinter der Kante, Abbruch planen' },

  /* ---------------------------------------------------------------- Sicherheit */
  { id: 'klapper', sec: 'sicherheit', t: 'Klapper und aktives Fliegen', lv: 1, diff: 2, risk: 3, sum: 'Früh erkennen, Richtung halten' },
  { id: 'stall', sec: 'sicherheit', t: 'Strömungsabriss und Trudeln', lv: 2, diff: 4, risk: 5, sum: 'Grenzen spüren, nie üben ohne Kurs' },
  { id: 'abstieg', sec: 'sicherheit', t: 'Abstiegshilfen', lv: 2, diff: 3, risk: 3, sum: 'Ohren, B-Stall, Steilspirale sauber ausleiten' },
  { id: 'notschirm', sec: 'sicherheit', t: 'Notschirm', lv: 1, diff: 2, risk: 4, sum: 'Griff finden, werfen, landen' },
  { id: 'siv', sec: 'sicherheit', t: 'Sicherheitstraining', lv: 2, diff: 3, risk: 3, sum: 'Was dich erwartet, wann es sich lohnt' },
  { id: 'baum-wasser', sec: 'sicherheit', t: 'Baum- und Wasserlandung', lv: 1, diff: 3, risk: 4, sum: 'Ruhig bleiben, richtig sichern' },

  /* ---------------------------------------------------------------- Acro */
  { id: 'wingover', sec: 'acro', t: 'Wingover', lv: 2, diff: 3, risk: 3, sum: 'Rollen, Pendel, Rhythmus' },
  { id: 'fullstall', sec: 'acro', t: 'Full Stall und Rückwärtsfliegen', lv: 3, diff: 4, risk: 5, sum: 'Die Grundlage für jedes Acro' },
  {
    id: 'heli', sec: 'acro', t: 'Helikopter', lv: 3, diff: 4, risk: 5, min: 6,
    sum: 'Flache Drehung um die Hochachse',
    pre: 'Brevet, viele Flüge und Stunden, abgeschlossenes Sicherheitstraining. Full Stall, Rückwärtsfliegen und das Ausleiten einer Negativdrehung beherrschst du sicher. Notschirmwurf geübt.',
    blocks: [
      { warn: ACRO_WARN },
      { h: 'Was ist der Helikopter?', p: [
        'Der Schirm dreht sich flach über dir um die Hochachse, wie ein Rotor. Dabei fliegt er langsam rückwärts, du sitzt ruhig darunter. Es sieht sanft aus, aber der Schirm ist dabei ganz an der Grenze zum Strömungsabriss. Darum braucht es feines Gefühl in den Bremsen.'] },
      { anim: 'heli', cap: 'Von oben gesehen. Der Pfeil zeigt die Drehrichtung.' },
      { h: 'Wie er im Kurs aufgebaut wird', note: 'Die genauen Bremswege und den richtigen Moment zeigt dir der Fluglehrer. Sie hängen stark vom Schirm ab.', steps: [
        ['Grundlage.', 'Full Stall und stabiles Rückwärtsfliegen, bis es ruhig und kontrolliert geht.'],
        ['Einleiten.', 'Aus dem Rückwärtsflug oder einer flachen Drehung wird die Drehung mit einseitig mehr Bremse eingeleitet.'],
        ['Halten.', 'Mit sehr feinem Bremsen die flache Drehung halten. Körper ruhig und zentral, nicht zappeln.'],
        ['Ausleiten.', 'Im richtigen Moment beide Bremsen kontrolliert freigeben und das Vorschiessen des Schirms abfangen.']] },
      { h: 'Typische Fehler und was dann passiert', list: [
        'Zu viel Bremse auf einer Seite: Der Schirm geht in eine schnelle Negativdrehung, oft mit Twist der Tragegurte.',
        'Zu früh oder einseitig ausgeleitet: Der Schirm schiesst weit vor, Klapper oder Frontstall sind möglich.',
        'Unruhiger Körper: Die Drehung wird unrund und kippt in einen Spin.',
        'Zu wenig Höhe: kein Spielraum mehr für den Notschirm. Darum nur mit viel Höhe über Wasser.'] },
      { tip: { h: 'Bevor du dich anmeldest', list: [
        'Frage den Hersteller und deinen Fluglehrer, ob dein Schirm für Helikopter-Training geeignet ist.',
        'Für die ersten Helikopter reicht oft ein ruhiger EN-B, später wird ein Acro-Schirm empfohlen.',
        'Rechne mit mehreren Kurstagen. Es ist normal, dass es nicht beim ersten Mal klappt.'] } }
    ],
    quiz: [
      { id: 'heli-wo', topic: 'acro', q: 'Wo lernst du den Helikopter?', opts: ['In einem Kurs über Wasser mit Fluglehrer und Rettungsboot', 'Am Hausberg, mit viel Höhe', 'Mit einem Video, Schritt für Schritt'], why: 'Nur im Kurs über Wasser, mit Funkbetreuung und Rettungsboot.' },
      { id: 'heli-vor', topic: 'acro', q: 'Was muss vorher sicher sitzen?', opts: ['Full Stall und Rückwärtsfliegen', 'Steilspirale', 'Ohren anlegen'], why: 'Der Helikopter baut auf dem stabilen Rückwärtsflug auf.' },
      { id: 'heli-fehler', topic: 'acro', q: 'Was passiert oft bei zu viel Bremse auf einer Seite?', opts: ['Eine schnelle Negativdrehung mit Twist', 'Der Schirm steigt', 'Nichts, er dreht nur schneller flach'], why: 'Zu viel Bremse kippt den Helikopter in eine Negativdrehung.' }
    ],
    src: [SRC.siku, SRC.sikuWeisung, SRC.trickmap]
  },
  { id: 'sat', sec: 'acro', t: 'SAT', lv: 3, diff: 4, risk: 5, sum: 'Spirale um die eigene Achse' },
  { id: 'asy-spirale', sec: 'acro', t: 'Asymmetrische Spirale', lv: 4, diff: 5, risk: 5, sum: 'Grosse Energie, hohe Lasten' },
  { id: 'tumbling', sec: 'acro', t: 'Tumbling', lv: 4, diff: 5, risk: 5, sum: 'Überschlag: nur für Profis' },

  /* ---------------------------------------------------------------- Regeln */
  { id: 'ausweichen', sec: 'regeln', t: 'Ausweichregeln', lv: 1, diff: 1, risk: 3, sum: 'Hang rechts, Gegenverkehr, Thermik' },
  { id: 'luftraum', sec: 'regeln', t: 'Lufträume', lv: 2, diff: 3, risk: 3, sum: 'Karte lesen, Grenzen, Ausnahmen' },
  { id: 'wild-kabel', sec: 'regeln', t: 'Wildschutz und Kabel', lv: 1, diff: 1, risk: 3, sum: 'Schutzgebiete, Seilbahnen, Hindernisse' },

  /* ---------------------------------------------------------------- Material */
  { id: 'schirmwahl', sec: 'material', t: 'Welcher Schirm passt zu mir?', lv: 1, diff: 1, risk: 2, sum: 'EN-A bis D ehrlich gewählt' },
  { id: 'gurtzeug-retter', sec: 'material', t: 'Gurtzeug und Retter', lv: 1, diff: 1, risk: 2, sum: 'Einstellung, Packintervall, Check' }
];

export const lessonById = id => LESSONS.find(l => l.id === id) || null;
export const isReady = l => Array.isArray(l?.blocks) && l.blocks.length > 0;

/** Alle Quizfragen fertiger Lektionen, optional nach Thema (für den Flugschul-Modus: eine Quelle für alle Fragen). */
export function quizItems(topic) {
  const out = [];
  for (const l of LESSONS) for (const q of l.quiz || []) if (!topic || q.topic === topic) out.push({ ...q, lesson: l.id, lv: l.lv });
  return out;
}

/** Prüft die Daten: wird von den Tests aufgerufen, damit kein Tippfehler eine Seite leer lässt. */
export function checkLessons(list = LESSONS) {
  const err = [], ids = new Set(), qids = new Set(), secs = new Set(SECTIONS.map(s => s.id));
  const isUrl = u => /^https:\/\/[^\s"<>]+$/.test(u);
  for (const l of list) {
    if (!/^[a-z0-9-]+$/.test(l.id || '')) err.push(`Lektion ohne gültige id: ${l.t}`);
    if (ids.has(l.id)) err.push(`id doppelt: ${l.id}`); ids.add(l.id);
    if (!secs.has(l.sec)) err.push(`${l.id}: Sparte ${l.sec} gibt es nicht`);
    if (!LEVELS[l.lv]) err.push(`${l.id}: Stufe ${l.lv}`);
    for (const k of ['diff', 'risk']) if (!(l[k] >= 1 && l[k] <= 5)) err.push(`${l.id}: ${k} muss 1 bis 5 sein`);
    if (!l.t || !l.sum) err.push(`${l.id}: Titel oder Kurztext fehlt`);
    if (!isReady(l)) continue;
    if (!l.pre) err.push(`${l.id}: Voraussetzung fehlt`);
    if (!(l.min > 0)) err.push(`${l.id}: Lesedauer fehlt`);
    if (!l.blocks.some(b => b.warn)) err.push(`${l.id}: Sicherheitskasten (warn) fehlt`);
    if (!(l.src?.length) || !l.src.every(s => s[0] && isUrl(s[1]))) err.push(`${l.id}: Quellen fehlen oder sind ungültig`);
    if (!(l.quiz?.length >= 3)) err.push(`${l.id}: mindestens 3 Quizfragen`);
    for (const q of l.quiz || []) {
      if (!/^[a-z0-9-]+$/.test(q.id || '')) err.push(`${l.id}: Quizfrage ohne id`);
      if (qids.has(q.id)) err.push(`Quiz-id doppelt: ${q.id}`); qids.add(q.id);
      if (!q.topic || !q.q || !q.why || !(q.opts?.length >= 2) || new Set(q.opts).size !== q.opts.length) err.push(`${l.id}/${q.id}: Frage unvollständig`);
    }
    if (l.risk >= 4 && l.sec === 'acro' && !l.blocks[0]?.warn) err.push(`${l.id}: gefährliches Manöver braucht den Warnkasten zuoberst`);
  }
  return err;
}

if (typeof window !== 'undefined') window.AFCLernen = { LEVELS, SECTIONS, LESSONS, lessonById, isReady, quizItems };
