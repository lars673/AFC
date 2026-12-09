// Lernen: Theorie-Seiten für Pilotinnen und Piloten, nach Sparte und Stufe.
// Reine Daten (kein HTML): der Browser zeichnet sie (lernen-ui.js), der Server kann die Quizfragen nutzen (Flugschul-Modus).
// Läuft im Server und im Browser (als /lernen.js).
//
// Lektion: { id, sec, t, lv 1-4, diff 1-5, risk 1-5, min, sum, pre, blocks, quiz, src }
//   blocks: { h, p:[…] } | { h, photos:[{ file, alt, cap, by, lic, licUrl, src, mod }] } (echte Fotos, freie Lizenz, Datei in lernen-fotos/) | { anim:'thermal'|'heli'|… , cap } | { anim3d:'<szene>', h, cap } (3D-Szene aus lernen-3d-szenen.js, höchstens eine pro Seite) | { fig:'<schema>', h, cap, legend } (eigenes Schemabild) | { h, steps:[[fett, text], …], note } | { h, list:[…] }
//           | { warn:{ h, list } } | { tip:{ h, list } }
//   quiz:   { id (stabil, nie ändern), topic, q, opts (richtige Antwort zuerst, die App mischt), why }
//   topic:  foehn, bise, front, storm, wind, gust, cloud, thermal, valley, calm, launch, landing, safety, rules, gear, acro, xc
// Ohne blocks ist eine Lektion geplant, aber noch nicht geschrieben (die App zeigt sie als «kommt bald»).
//
// Grundsatz: genau und sicher. Bei Manövern mit hoher Gefahr erklären wir, was es ist, was es voraussetzt,
// wie es im Kurs aufgebaut wird und welche Fehler typisch sind. Genaue Steuerwege zeigt der Fluglehrer (sie hängen vom Schirm ab).

/** Animationen, die lernen-ui.js (2D) und lernen-3d.js (3D) zeichnen können. */
/** Schemabilder ({ fig }), die lernen-ui.js als SVG zeichnet. */
export const FIGS = ['gradient', 'emagramm', 'polare', 'kegel45', 'soaren', 'volte', 'front', 'talwind', 'druck', 'aero', 'vortritt'];
export const ANIM_2D = ['thermal', 'heli', 'lee'], ANIM_3D = [
  'start', 'start-rueckwaerts', 'landevolte', 'aussenlandung', 'toplanding', 'klapper', 'stall', 'abstieg', 'notschirm', 'siv', 'baum-wasser', 'wingover', 'fullstall', 'heli', 'sat', 'asy-spirale', 'tumbling', 'thermik-1', 'thermik-2', 'thermik-3', 'strecke-1', 'strecke-2', 'strecke-3', 'thermik-entsteht', 'talwind', 'foehn', 'bise', 'lee', 'gewitter', 'wolken', 'inversion', 'ausweichen', 'luftraum', 'wild-kabel', 'schirmwahl', 'gurtzeug-retter'
];

export const LEVELS = { 1: 'Anfänger', 2: 'Intermediate', 3: 'Fortgeschritten', 4: 'Profi' };

export const SECTIONS = [
  { id: 'wetter', t: 'Wetter verstehen', d: 'Was die Luft macht und was das fürs Fliegen heisst' },
  { id: 'fliegen', t: 'Fliegen verstehen', d: 'Profil, Polare und wie du den Schirm führst' },
  { id: 'thermik', t: 'Thermikfliegen', d: 'Vom ersten Bart bis zur starken Sommerthermik' },
  { id: 'strecke', t: 'Streckenfliegen', d: 'Vom Hausberg weg, Schritt für Schritt' },
  { id: 'startlandung', t: 'Start und Landung', d: 'Die zwei Momente, in denen am meisten passiert' },
  { id: 'sicherheit', t: 'Sicherheit und Notfälle', d: 'Was tun, wenn es eng wird' },
  { id: 'mensch', t: 'Mensch und Entscheidung', d: 'Wettercheck, Denkfallen, Angst: der wichtigste Teil sitzt im Gurtzeug' },
  { id: 'acro', t: 'Acro und Manöver', d: 'Nur mit Sicherheitstraining und über Wasser lernen' },
  { id: 'regeln', t: 'Regeln in der Schweiz', d: 'Was du wissen musst, bevor du abhebst' },
  { id: 'material', t: 'Material', d: 'Schirm, Gurtzeug, Retter' }
];

const SRC = {
  skills: ['SHV: Der Skills-Check (Swiss Glider 2018)', 'https://www.shv-fsvl.ch/fileadmin/files/redakteure/Allgemein/Sicherheit/Sicherheit/2018_DerSkillsCheck.pdf'],
  dhvBasics: ['DHV Lehrmaterial: Gleitschirm Safety Basics', 'https://www.dhv.de/media/jahre/2024/02_fliegen/Lehrmaterial/Artikel/Flugtechnik/FlugpraxisFlugtechnik/4_2023_239_Gleitschirm_Safety_Basics.pdf'],
  siku: ['SHV: Sicherheitstraining', 'https://www.shv-fsvl.ch/fileadmin/files/redakteure/Allgemein/Sicherheit/Sicherheit/SichrheitstrainingSHV_DE.pdf'],
  sikuWeisung: ['SHV: Weisung Sicherheitstraining', 'https://www.shv-fsvl.ch/fileadmin/files/redakteure/Allgemein/Ausbildung/Weisungen/Weisung_SIKU_DE.pdf'],
  trickmap: ['Swiss Acro League: Trickmap (Stufen)', 'https://www.swissleague.ch/files/v260128094208/upload/Acro_Trickmap.pdf'],
  chill: ['Chill Out Paragliding: Kursunterlagen Theorie', 'https://www.chilloutparagliding.com'],
  shv3x3: ['SHV: Meteo-Entscheidungsstrategie 3x3', 'https://www.shv-fsvl.ch/fileadmin/files/redakteure/Allgemein/Sicherheit/Sicherheit/Strategie_de_decision_meteo_V10.pdf'],
  unfall: ['SHV: Unfallanalyse 2024', 'https://www.shv-fsvl.ch/fileadmin/files/redakteure/Allgemein/Sicherheit/Unfallmeldungen/Unfallanalysen/2024.pdf'],
  jes: ['J+S: Faktor Mensch, Wahrnehmungsfallen', 'https://www.mobilesport.ch/assets/lbwp-cdn/mobilesport/files/1599050354/jes_faktor_mensch_wahrnehmungsfalle.pdf'],
  angst: ['SHV: Wenn die Angst mitfliegt (Yvonne Dathe)', 'https://www.shv-fsvl.ch/fileadmin/files/redakteure/Allgemein/Sicherheit/Human_Factors/Wenn_die_Angst_mitfliegt_YvonneDathe.pdf'],
  dhvAngst: ['DHV: Umgang mit der Angst', 'https://dhv.de/fileadmin/user_upload/files/2023/07/DHVmagazin/DHVmagazin242_Umgang_mit_der_Angst.pdf'],
  speed: ['DHV: Die richtige Fluggeschwindigkeit', 'https://www.dhv.de/media/jahre/2024/02_fliegen/Lehrmaterial/Artikel/Flugtechnik/FlugpraxisFlugtechnik/35_2011_174_richtige_fluggeschwindigkeit.pdf'],
  peilung: ['DHV: Landeeinteilung und Peilung', 'https://www.dhv.de/media/jahre/2024/02_fliegen/Lehrmaterial/Artikel/Flugtechnik/StartLandetechnik/9_2018_208_landeeinteilung_peilung.pdf'],
  ausweich: ['DHV: Ausweichregeln', 'https://www.dhv.de/media/seiten/02_fliegen/Rechtsgrundlagen_Ausbildung/DHV-Ausweichregeln-A2-2022.pdf'],
  heli: ['SHV und Rega: Best Practice Helikopter und Hängegleiter', 'https://www.shv-fsvl.ch/fileadmin/files/redakteure/Allgemein/Sicherheit/Luftraum/Best_Practice_Heli_Haengegleiter_08022018_DE.pdf'],
  notfunk: ['Rega: Merkblatt Notfunk', 'https://www.rega.ch/fileadmin/seiteninhalt/2_Im_Einsatz/2_Standorte_und_Infrasruktur/18_Funknetz_der_Rega/Merkblatt_Notfunk_de.pdf'],
  pruefung: ['SHV: Weisung Gleitschirm Pilot (Juli 2025)', 'https://www.shv-fsvl.ch/fileadmin/files/redakteure/Allgemein/Ausbildung/Weisungen/Gleitschirm_Pilot_Juli2025_DE.pdf']
};

const ACRO_WARN = { h: 'Zuerst ein Sicherheitstraining, dann ein Acro-Kurs', list: [
  'Acro lernst du nur in einem Kurs über Wasser: mit Fluglehrer am Funk, Rettungsboot und Schwimmweste.',
  'Nie über Land üben und nie allein ausprobieren. Ein Fehler endet schnell in einem Twist, einem Verhänger oder einem Notschirmwurf.'
] };

export const LESSONS = [
  /* ---------------------------------------------------------------- Wetter */
  {
    id: 'thermik-entsteht', sec: 'wetter', t: 'Wie Thermik entsteht', lv: 1, diff: 1, risk: 1, min: 6,
    sum: 'Sonne, Boden, Ablösung, Basis, Tageszeit',
    pre: 'Keine. Diese Seite ist der Einstieg für alle Wetterthemen.',
    blocks: [
      { h: 'Vom Boden in die Höhe', p: [
        'Die Sonne wärmt nicht die Luft, sondern den Boden. Der Boden gibt die Wärme an die unterste Luftschicht ab. Trockene, dunkle und zur Sonne geneigte Flächen werden am schnellsten warm: Fels, Geröll, Äcker, Dörfer. Nasse Wiesen, Wald und Schnee bleiben kühler.',
        'Ist die warme Luft leichter als die Luft rundherum, löst sie sich und steigt. Sie löst sich bevorzugt an Kanten: an einer Krete, einem Waldrand oder einem Felsband. Dort kannst du Thermik am ehesten erwarten.'] },
      { h: 'Thermik am echten Himmel', photos: [
        { file: 'thermik-ebenalp.jpg', alt: 'Zwei Gleitschirme über der Ebenalp, darunter Cumulus', cap: 'Gleitschirme an der Ebenalp: Die Cumulus zeigen, wo die Thermik oben ankommt.', by: 'Daniel Kraft', lic: 'CC BY-SA 3.0', licUrl: 'https://creativecommons.org/licenses/by-sa/3.0', src: 'https://commons.wikimedia.org/wiki/File:Ebenalp_paraglider_20210528_03.jpg' },
        { file: 'thermik-cumulus.jpg', alt: 'Gleitschirm neben einer kleinen Cumuluswolke', cap: 'Unter einer jungen Cumulus steigt es meistens. Zerfällt sie, ist die Thermik vorbei.', by: 'Berenice', lic: 'CC BY-SA 3.0', licUrl: 'https://creativecommons.org/licenses/by-sa/3.0', src: 'https://commons.wikimedia.org/wiki/File:In_The_Clouds_(128681753).jpeg' }] },
      { anim3d: 'thermik-entsteht', h: 'So entsteht eine Thermik (Schema)', cap: 'Schema zum Verstehen, nicht massstäblich. Drehen mit dem Finger, Zeitlupe für heikle Momente. Im Zeitraffer, die Blase ist sichtbar gemacht.' },
      { h: 'Warum die Thermik oben aufhört', p: [
        'Steigende Luft kühlt sich ab, ohne Wolke um etwa 1 °C pro 100 m. Solange sie wärmer bleibt als die Umgebung, steigt sie weiter. Wird es oben nicht schnell genug kälter, zum Beispiel unter einer Inversion, ist die Thermik dort zu Ende.',
        'Kühlt die Luft bis zum Taupunkt ab, wird der Wasserdampf sichtbar: Es entsteht ein Cumulus. Seine Unterseite ist die Basis. Faustregel: Die Basis liegt etwa 125 m über dem Boden für jedes Grad, um das Temperatur und Taupunkt am Boden auseinanderliegen.'] },
      { h: 'Was die Thermik stärker oder schwächer macht', list: [
        'Sonnenstand: Im Frühling und Frühsommer steht die Sonne hoch, und die Luft oben ist noch kalt. Das gibt oft die kräftigste Thermik des Jahres.',
        'Tageszeit: Morgens zuerst an Osthängen, mittags an Südhängen, am Nachmittag an Westhängen.',
        'Abschirmung: Hohe Schleierwolken oder Hochnebel nehmen der Sonne die Kraft. Die Thermik wird schwach oder bleibt ganz aus.',
        'Wind: Wenig Wind lässt die Thermik ruhig aufsteigen. Starker Wind zerreisst sie und versetzt sie ins Lee.'] },
      { warn: { h: 'Thermik ist nicht nur Steigen', list: [
        'Wo Luft steigt, sinkt daneben Luft. Zwischen den Bärten ist es oft ruppig und sinkend.',
        'Je stärker die Thermik, desto turbulenter ist die Luft. Für den Anfang sind der Vormittag und der späte Nachmittag ruhiger als die Mittagszeit.',
        'Sehr kräftige Thermik mit schnell wachsenden Wolken kann in Gewitter übergehen.'] } },
      { tip: { h: 'So nutzt du AFC dafür', list: [
        'Die Thermik-Ebene auf der Karte zeigt, wo die Sonne auf den Hang scheint und wie hoch die Thermik reicht.',
        'Im Entscheid siehst du für jeden Startplatz Basis und Thermikstärke über den Tag.'] } }
    ],
    quiz: [
      { id: 'te-basis', topic: 'thermal', q: 'Am Boden sind es 20 °C, der Taupunkt liegt bei 12 °C. Wo liegt die Basis ungefähr?', opts: ['Etwa 1000 m über dem Boden', 'Etwa 300 m über dem Boden', 'Etwa 2500 m über dem Boden'], why: '8 Grad Abstand mal 125 m ergibt rund 1000 m über dem Boden.' },
      { id: 'te-flaeche', topic: 'thermal', q: 'Welche Fläche gibt eher Thermik?', opts: ['Ein sonniger Geröllhang', 'Eine nasse Wiese im Schatten', 'Ein Schneefeld'], why: 'Trockene, dunkle Flächen in der Sonne werden schnell warm.' },
      { id: 'te-schleier', topic: 'calm', q: 'Hohe Schleierwolken ziehen auf. Was passiert mit der Thermik?', opts: ['Sie wird schwächer', 'Sie wird stärker', 'Nichts'], why: 'Schleierwolken schirmen die Sonne ab. Der Boden wird weniger warm.' }
    ],
    src: [['DHV Wetterwissen: Wetter-Grundlagen', 'https://www.dhv.de/media/jahre/2024/07_wetter/Wetterwissen/DHVmagazin_Artikel/Grundlagen/04_2009_158_wetter_grundlagen.pdf'], ['J+S: Typische Wetterlagen im Alpenraum', 'https://www.jugendundsport.ch/dam/de/sd-web/CDqz8wWdSbeI/broschuere_meteo_typische_wetterlagen_im_alpenraum_DE.pdf']]
  },
  {
    id: 'talwind', sec: 'wetter', t: 'Talwind und Bergwind', lv: 1, diff: 2, risk: 2, min: 6,
    sum: 'Warum es am Nachmittag am Landeplatz bläst',
    pre: 'Du kennst die Grundlagen der Thermik (Seite «Wie Thermik entsteht»).',
    blocks: [
      { h: 'Das Tal atmet', p: [
        'Die Berge werden tagsüber schneller warm als das Flachland. Die warme Luft steigt an den Hängen auf, und von unten strömt Luft nach: Der Talwind bläst talaufwärts, Richtung Alpen. In der Nacht kehrt sich das um. Die Hänge kühlen ab, die kalte Luft fliesst als Bergwind talabwärts.'] },
      { h: 'So sieht Talwind am Landeplatz aus', photos: [
        { file: 'talwind-windsack.jpg', alt: 'Gestreckter rot-weisser Windsack vor blauem Himmel', cap: 'Ein gestreckter Windsack zeigt kräftigen Wind. Am Nachmittag ist das am Landeplatz häufig.', by: 'Olaf Oliviero Riemer', lic: 'CC BY-SA 3.0', licUrl: 'https://creativecommons.org/licenses/by-sa/3.0', src: 'https://commons.wikimedia.org/wiki/File:Windsock_Hodenhagen_Aerodrome_2013.jpg' }] },
      { anim3d: 'talwind', h: 'Ein Sommertag im Tal', cap: 'Drehen mit dem Finger, Zeitlupe für heikle Momente. Ein ganzer Tag im Zeitraffer, die Striche zeigen den Wind.' },
      { h: 'Der Ablauf eines Sommertags', steps: [
        ['Morgen.', 'Noch Bergwind oder Windstille. Erste Thermik an Osthängen.'],
        ['Später Vormittag.', 'Der Talwind setzt ein, zuerst in engen, hohen Tälern, später in den grossen Haupttälern.'],
        ['Mittag.', 'Mit dem Talwind kommt kühlere Luft ins Tal. Die Thermik kann dann für eine Weile einbrechen, manchmal bis zu einer Stunde.'],
        ['Nachmittag.', 'Der Talwind ist am stärksten. In grossen Tälern wie dem Wallis oder dem Engadin kann er sehr kräftig sein.'],
        ['Abend.', 'Der Talwind lässt nach. Nach Sonnenuntergang setzt der Bergwind ein.']] },
      { fig: 'talwind', h: 'Talwind und Bergwind über den Tag', cap: 'Grobes Beispiel. Wann der Wind wechselt und wie stark er wird, hängt vom Tal und vom Tag ab.' },
      { h: 'Bergwind: dünn, aber nicht harmlos', list: [
        'Der Bergwind ist eine nur 10 bis 50 m dicke Schicht kalter Luft, die den Hang hinunterfliesst. Darüber ist es oft still.',
        'Er setzt ein, sobald der Hang im Schatten liegt, manchmal schon vor Sonnenuntergang. Meist bläst er 5 bis 15 km/h, in Bächen und engen Tälern gesammelt auch deutlich mehr.',
        'Im Winter kann über Schneehängen den ganzen Tag Abwind herrschen.',
        'Bei Abwind sind Startplätze nahe der Krete besser als Gräben oder lange Hänge. Der Abwind pulsiert: Mit Geduld kommt oft ein ruhiger Moment.',
        'Am Abend schiebt sich der Bergwind unter den Talwind. Dann bläst es am Landeplatz talabwärts, während du 50 bis 100 m darüber noch Talwind hast.'] },
      { h: 'Was das für die Landung heisst', list: [
        'Plane am Nachmittag mit Wind am Landeplatz. Lande immer gegen den Wind und schau vor dem Anflug auf Windsack, Fahnen, Rauch oder Wellen auf dem See.',
        'Hinter Bäumen, Häusern und Hecken entsteht bei Wind ein kleines Lee mit Turbulenzen. Halte Abstand und lande nicht knapp dahinter.',
        'Wenn zwei Talwinde zusammentreffen, zum Beispiel an einer Talgabelung, kann es am Boden ruppig sein.',
        'Über heissen Feldern bilden sich bei wenig Wind Staubteufel. Sie können den Schirm beim Landen einklappen.'] },
      { warn: { h: 'Wann der Talwind gefährlich wird', list: [
        'Wenn er so stark wird, dass du am Landeplatz kaum noch vorwärts kommst. Dann früher landen, solange es noch ruhiger ist.',
        'Wenn du zu tief ins Tal hinaus fliegst und gegen den Talwind nicht mehr zum Landeplatz zurückkommst. Halte immer einen Ausweichlandeplatz im Kopf.'] } },
      { tip: { h: 'Tipps', list: [
        'Mehr zu Düsen, Leefallen und überspülten Pässen steht auf der Seite «Talwind im Berner Oberland».',
        'Fliege an einem neuen Ort zuerst am Morgen oder frage Einheimische, wann der Talwind am Landeplatz einsetzt.',
        'Im Entscheid siehst du bei jedem Startplatz den Wind am Landeplatz über den Tag.'] } }
    ],
    quiz: [
      { id: 'tw-wann', topic: 'valley', q: 'Wann ist der Talwind normalerweise am stärksten?', opts: ['Am Nachmittag', 'Am frühen Morgen', 'In der Nacht'], why: 'Der Talwind wird mit der Erwärmung der Berge stärker und erreicht am Nachmittag sein Maximum.' },
      { id: 'tw-richtung', topic: 'valley', q: 'In welche Richtung bläst der Talwind?', opts: ['Talaufwärts, Richtung Berge', 'Talabwärts, Richtung Flachland', 'Immer von Westen'], why: 'Am Tag strömt Luft talaufwärts nach. In der Nacht fliesst der Bergwind talabwärts.' },
      { id: 'tw-hecke', topic: 'valley', q: 'Am Landeplatz bläst kräftiger Talwind, eine Baumreihe steht am Feldrand im Wind. Wo landest du?', opts: ['Mit Abstand zur Baumreihe, nicht direkt dahinter', 'Direkt hinter der Baumreihe, dort ist es ruhig', 'Neben der Baumreihe mit Rückenwind'], why: 'Hinter Hindernissen entsteht ein Lee mit Turbulenzen.' }
    ],
    src: [['DHV Wetterwissen: Talwind', 'https://www.dhv.de/media/jahre/2024/07_wetter/Wetterwissen/DHVmagazin_Artikel/Wind/10_2015_192_talwind.pdf'], ['DHV Wetterwissen: Windsysteme', 'https://www.dhv.de/media/jahre/2024/07_wetter/Wetterwissen/DHVmagazin_Artikel/Wind/9_2013_184_windsysteme.pdf']]
  },
  {
    id: 'foehn', sec: 'wetter', t: 'Föhn erkennen', lv: 2, diff: 3, risk: 5, min: 8,
    sum: 'Druckdifferenz, Föhnmauer, Lenticularis, wann nicht fliegen',
    pre: 'Du kennst Talwind und Lee (Seiten «Talwind und Bergwind» und «Lee und Rotor»).',
    blocks: [
      { warn: { h: 'Föhn ist eine der häufigsten Unfallursachen in den Alpen', list: [
        'Föhn kann plötzlich in Täler durchbrechen, die eben noch ruhig waren. Dann gibt es starke Böen, Lee und Rotoren bis in Bodennähe.',
        'Im Zweifel fliegst du nicht. Das ist auch die Empfehlung des SHV.'] } },
      { h: 'So sieht Föhn aus', photos: [
        { file: 'foehn-foehnmauer.jpg', alt: 'Matterhorn mit Föhnmauer: Wolkenbänke quellen über den Grenzkamm und lösen sich dahinter auf.', cap: 'Föhnmauer: Die Wolkenwand liegt auf dem Kamm und hört scharf auf.', by: 'JoJo Eumerus mobile', lic: 'CC BY-SA 4.0', licUrl: 'https://creativecommons.org/licenses/by-sa/4.0', src: 'https://commons.wikimedia.org/wiki/File:Matterhorn_mit_F%C3%B6hnmauer.jpeg' },
        { file: 'foehn-linsenwolken.jpg', alt: 'Schreckhorn mit Linsenwolken', cap: 'Linsenwolken (Lenticularis) über dem Gipfel: starker Wind in der Höhe, typisch bei Föhn.', by: 'Arkelin', lic: 'CC BY 4.0', licUrl: 'https://creativecommons.org/licenses/by/4.0', src: 'https://commons.wikimedia.org/wiki/File:Schreckhorn_von_Nordwesten_mit_Linsenwolken_(2023-07-27).jpg' },
        { file: 'foehn-bodensee.jpg', alt: 'Hohe Wellen am Bodensee bei Föhnsturm', cap: 'Föhnsturm im Flachland: Schaumkronen auf dem See. Dann ist am Berg nicht an Fliegen zu denken.', by: 'Olsine', lic: 'Public domain', licUrl: 'https://commons.wikimedia.org/wiki/File:Foehnwind_am_Bodensee.jpg', src: 'https://commons.wikimedia.org/wiki/File:Foehnwind_am_Bodensee.jpg' }] },
      { anim3d: 'foehn', h: 'So funktioniert Föhn (Schema)', cap: 'Schema zum Verstehen, nicht massstäblich. Drehen mit dem Finger, Zeitlupe für heikle Momente. Die Striche zeigen den Wind über den Kamm ins Tal.' },
      { h: 'Wie Föhn entsteht', p: [
        'Beim Südföhn strömt Luft von Süden gegen die Alpen. Auf der Südseite steigt sie auf, regnet sich aus und fliesst auf der Nordseite trocken und warm in die Täler hinunter. Typisch ist ein Tief im Nordwesten der Schweiz. Beim Nordföhn ist es umgekehrt: Dann regnet es auf der Alpennordseite, und im Tessin wird es föhnig.'] },
      { h: 'Daran erkennst du ihn', list: [
        'Föhnmauer: Eine Wolkenwand liegt auf dem Alpenkamm und hört scharf auf.',
        'Lenticularis: Linsenförmige, glatte Wolken stehen still über den Bergen. Sie zeigen starken Wind in der Höhe und sind oft schon vor dem Föhn zu sehen.',
        'Sehr klare Fernsicht, warme und trockene Luft, im Norden ein wolkenloses «Föhnfenster».',
        'Starker Südwind auf Gipfeln und Pässen, auch wenn es im Tal noch ruhig ist.',
        'Luftdruck: Im Süden (Lugano) deutlich höher als im Norden (Zürich). AFC warnt ab etwa 4 hPa und zeigt ab etwa 8 hPa Föhn.'] },
      { h: 'Die schwierigen Fälle', p: [
        'Föhn ist nicht immer gut zu erkennen. Es gab Unfälle bei einer prognostizierten Druckdifferenz unter 4 hPa, und es gibt geschützte Orte, an denen man bei mehr als 4 hPa noch fliegen kann. Die Zahl allein reicht also nicht.',
        'Besonders heikel sind flacher Föhn, der nur durch Pässe und Quertäler fliesst, und Föhn mit Ostkomponente. Er bringt wirre Winde in Gebiete, die sonst geschützt sind, zum Beispiel ins Wallis, in die Jungfrauregion oder ins Engelbergertal. Auch feine Wettermodelle bilden diese Lagen oft schlecht ab.',
        'Ein Warnzeichen ist, wenn die Luft auf 1000 bis 3000 m im Süden deutlich kälter ist als im Norden.'] },
      { h: 'Was erfahrene Piloten zusätzlich beachten', list: [
        'Ab etwa 2 hPa Druckdifferenz zwischen Süd und Nord: genau beobachten. Ab etwa 4 hPa: in den typischen Föhntälern nicht fliegen.',
        'Seichter Föhn: Auf der Südseite liegt ein Kaltluftsee knapp über Passhöhe. Er schwappt über die Pässe, auch wenn der Höhenwind schwach ist.',
        'Kaltluftseen im Norden werden zuerst überströmt. Der Föhn bricht dann plötzlich bis zum Boden durch, im Frühling und Sommer schneller, weil die Sonne den Kaltluftsee wegheizt.',
        'Im Winter liegen viele Bodenstationen im Kaltluftsee und zeigen keinen Föhn. Vergleiche Temperatur und Druck auf etwa 1500 m.',
        'Am Landeplatz spürst du Föhn oft zuletzt. Oben kann er schon blasen, während unten noch alles ruhig ist.',
        'Ausweichen: Bei Föhn ist der Jura oder die andere Alpenseite oft die bessere Wahl.'] },
      { h: 'So prüfst du einen Föhntag', steps: [
        ['Planung.', 'Druckdifferenz, Wind auf Passhöhe (etwa 2000 m) und die Föhnwarnung in AFC anschauen.'],
        ['Messwerte.', 'Live-Wind auf Gipfeln und Pässen prüfen. Starker Süd auf der Höhe ist ein klares Zeichen.'],
        ['Fragen.', 'Mit Einheimischen und erfahrenen Piloten am Startplatz reden.'],
        ['Vor Ort.', 'Wolken, Windsack und Böen am Start selbst beurteilen. Prognosen und Apps sind nur eine Planungshilfe.']] },
      { tip: { h: 'Gut zu wissen', list: [
        'Auch ein schwacher Föhn macht die Thermik oft zerrissen und unberechenbar.',
        'Bricht der Föhn zusammen, folgt oft eine Kaltfront mit Gewittern oder starkem Westwind.'] } }
    ],
    quiz: [
      { id: 'fo-linse', topic: 'foehn', q: 'Über den Bergen stehen glatte, linsenförmige Wolken still. Was zeigen sie?', opts: ['Starken Wind in der Höhe, oft Föhn', 'Gute Thermik', 'Ein Hoch mit Windstille'], why: 'Lenticularis entstehen in Wellen bei starkem Wind in der Höhe.' },
      { id: 'fo-druck', topic: 'foehn', q: 'Die Prognose zeigt 3 hPa Druckdifferenz, auf den Pässen bläst aber starker Südwind. Was gilt?', opts: ['Föhn ist trotzdem möglich: im Zweifel nicht fliegen', 'Unter 4 hPa gibt es nie Föhn', 'Nur am Nachmittag aufpassen'], why: 'Die Druckdifferenz ist nur ein Hinweis. Es gab Föhnunfälle unter 4 hPa.' },
      { id: 'fo-mauer', topic: 'foehn', q: 'Was ist eine Föhnmauer?', opts: ['Eine Wolkenwand auf dem Alpenkamm, die scharf aufhört', 'Ein Felsband, an dem Föhn abprallt', 'Eine Nebelschicht im Mittelland'], why: 'Auf der Luvseite staut sich die Bewölkung, auf der Leeseite löst sie sich auf.' }
    ],
    src: [['SHV: Schwer erkennbare Föhnlagen', 'https://shv-fsvl.ch/fileadmin/files/redakteure/Allgemein/Sicherheit/Sicherheit/Schwer_erkennbare_Foehnlagen.pdf'], ['J+S: Typische Wetterlagen im Alpenraum', 'https://www.jugendundsport.ch/dam/de/sd-web/CDqz8wWdSbeI/broschuere_meteo_typische_wetterlagen_im_alpenraum_DE.pdf'], ['MeteoSchweiz: Föhn', 'https://www.meteoswiss.admin.ch/weather/weather-and-climate-from-a-to-z/foehn.html']]
  },
  {
    id: 'bise', sec: 'wetter', t: 'Bise', lv: 2, diff: 3, risk: 4, min: 6,
    sum: 'Nordostwind zwischen Jura und Alpen, Lee an Südwesthängen',
    pre: 'Du kennst Lee und Rotor (Seite «Lee und Rotor»).',
    blocks: [
      { h: 'Was die Bise ist', p: [
        'Die Bise ist ein kalter Wind aus Nordost bis Ost über dem Mittelland. Sie entsteht, wenn ein Hoch im Norden oder Nordwesten der Schweiz liegt und tieferer Druck im Süden. Zwischen Jura und Alpen wird die Luft wie in einem Trichter eingeengt. Darum ist die Bise in der Westschweiz und am Genfersee am stärksten.',
        'Im Sommer bringt sie trockene Luft und schönes Wetter. Im Winter liegt oft eine feuchte, kalte Schicht unter einer Inversion, mit Hochnebel darunter.'] },
      { h: 'Bise am Genfersee', photos: [
        { file: 'bise-genfersee.jpg', alt: 'Vereistes Ufer und hohe Wellen am Genfersee bei Bise', cap: 'Bise im Winter: Gischt gefriert am Ufer von Versoix. Kalte, böige Luft aus Nordosten.', by: 'Janusz.dominik', lic: 'CC BY-SA 3.0', licUrl: 'https://creativecommons.org/licenses/by-sa/3.0', src: 'https://commons.wikimedia.org/wiki/File:Lake_Geneva_-_La_bise_en_hiver.JPG' }] },
      { anim3d: 'bise', h: 'So bläst die Bise (Schema)', cap: 'Schema zum Verstehen, nicht massstäblich. Drehen mit dem Finger, Zeitlupe für heikle Momente. Von oben und am Startplatz. Die Striche zeigen den Wind.' },
      { h: 'Daran erkennst du sie', list: [
        'Luftdruck: Zürich höher als Genf. AFC warnt ab etwa 2 hPa und zeigt ab etwa 4 hPa starke Bise.',
        'Wind aus Nordost an den Stationen im Mittelland, oft böig.',
        'Sehr klare, kalte Luft, im Winter Hochnebel mit flacher Obergrenze.'] },
      { h: 'Warum sie für Gleitschirme heikel ist', p: [
        'An Hängen, die nach Südwesten schauen, liegt man bei Bise im Lee. Dort ist es auch dann ruppig, wenn am Startplatz scheinbar kein Wind weht. Die Bise kann ausserdem über Pässe und Seen in die Voralpentäler drücken und dort am Landeplatz kräftig und böig blasen.'] },
      { warn: { h: 'Wann du nicht fliegst', list: [
        'Starke Bise und ein Startplatz, der nach Südwesten oder Westen schaut: Lee, Rotoren in Bodennähe.',
        'Bise am Landeplatz stärker als das, was du sicher beherrschst.',
        'Unter einer Inversion mit Bise kann es an der Obergrenze der Schicht starke Scherung geben.'] } },
      { tip: { h: 'Tipps', list: [
        'Bei schwacher Bise können Hänge, die nach Nordost schauen, gutes Soaring bieten. Prüfe aber immer, ob der Wind nicht zu stark ist.',
        'Schau im Entscheid und auf der Karte unter «Lee», welche Hänge bei der aktuellen Windrichtung im Lee liegen.'] } }
    ],
    quiz: [
      { id: 'bi-richtung', topic: 'bise', q: 'Aus welcher Richtung kommt die Bise?', opts: ['Aus Nordost bis Ost', 'Aus Süden', 'Aus Westen'], why: 'Die Bise ist ein Nordostwind über dem Mittelland.' },
      { id: 'bi-stark', topic: 'bise', q: 'Wo ist die Bise meistens am stärksten?', opts: ['In der Westschweiz und am Genfersee', 'Im Tessin', 'Im Engadin'], why: 'Zwischen Jura und Alpen wird die Luft eingeengt und beschleunigt Richtung Westen.' },
      { id: 'bi-lee', topic: 'bise', q: 'Starke Bise. Dein Startplatz schaut nach Südwesten. Was erwartest du?', opts: ['Lee mit Turbulenzen', 'Ruhiges Soaring', 'Starke Thermik ohne Wind'], why: 'Bei Nordostwind liegen Südwesthänge im Lee.' }
    ],
    src: [['J+S: Typische Wetterlagen im Alpenraum', 'https://www.jugendundsport.ch/dam/de/sd-web/CDqz8wWdSbeI/broschuere_meteo_typische_wetterlagen_im_alpenraum_DE.pdf'], ['MeteoSchweiz: Bise', 'https://www.meteoswiss.admin.ch/weather/weather-and-climate-from-a-to-z/bise.html'], ['MeteoSchweiz-Blog: Bisensturm', 'https://www.meteoschweiz.admin.ch/ueber-uns/meteoschweiz-blog/de/2023/02/bisensturm.html']]
  },
  {
    id: 'lee', sec: 'wetter', t: 'Lee und Rotor', lv: 2, diff: 3, risk: 5, min: 7,
    sum: 'Hinter Kreten, Gefahr in Bodennähe',
    pre: 'Du fliegst selbständig und kennst die Grundlagen von Wind und Thermik.',
    blocks: [
      { h: 'Was Lee ist', p: [
        'Wind, der über eine Krete oder einen Berg strömt, fällt auf der anderen Seite ab. Diese Seite heisst Lee, die Seite gegen den Wind Luv. Im Lee sinkt die Luft, und sie wird verwirbelt. Bei starkem Wind entstehen Walzen, die sich drehen: Rotoren. Darin wechseln starkes Steigen und starkes Sinken auf kurzer Strecke.'] },
      { h: 'Lee sichtbar gemacht', photos: [
        { file: 'lee-fahnenwolke.jpg', alt: 'Matterhorn mit Fahnenwolke auf der Leeseite', cap: 'Fahnenwolke am Matterhorn: Die Wolke bildet sich im Lee des Gipfels, wo die Luft verwirbelt. Dort ist es turbulent.', by: 'Alps', lic: 'Public domain', licUrl: 'https://commons.wikimedia.org/wiki/File:Peak_of_the_Matterhorn,_seen_from_Zermatt,_Switzerland.jpg', src: 'https://commons.wikimedia.org/wiki/File:Peak_of_the_Matterhorn,_seen_from_Zermatt,_Switzerland.jpg' }] },
      { anim3d: 'lee', h: 'Wind über eine Krete (Schema)', cap: 'Schema zum Verstehen, nicht massstäblich. Drehen mit dem Finger, Zeitlupe für heikle Momente. Querschnitt, die Schirme sind vergrössert gezeichnet.' },
      { anim: 'lee', h: 'So strömt der Wind über eine Krete (von der Seite)', cap: 'Links Luv mit ruhigem Aufwind, rechts Lee mit Sinken und Walze.' },
      { h: 'Wie weit das Lee reicht', p: [
        'Je stärker der Wind und je labiler die Luft, desto dicker und weiter reicht die turbulente Schicht ins Lee. Eine Faustregel aus dem DHV: Um über der turbulenten Schicht zu sein, braucht es etwa das Zehnfache der Windgeschwindigkeit in km/h als Höhe in Metern. Bei 50 km/h sind das rund 500 m.',
        'Auch Hindernisse wie Häuser, Bäume und Hecken erzeugen ein kleines Lee, besonders am Landeplatz.'] },
      { h: 'Daran erkennst du Lee', list: [
        'Der Windsack am Start zeigt mal hin, mal weg, oder er hängt schlaff, obwohl der Wind in der Höhe kräftig ist.',
        'Bäume und Gras bewegen sich in verschiedene Richtungen. Wolken werden zerrissen.',
        'Rauch oder Staub steigt nicht sauber auf, sondern wird verwirbelt.',
        'Die Prognose zeigt Wind aus der Richtung, in die dein Startplatz nicht schaut.'] },
      { warn: { h: 'Lee meidest du immer', list: [
        'Nie im Lee starten, nie tief ins Lee fliegen. Rotoren in Bodennähe können den Schirm zum Einklappen bringen, und es bleibt keine Höhe zum Reagieren.',
        'Achtung beim Kreisen: Wer mit der Thermik versetzt, landet schnell hinter der Krete im Lee.',
        'Auch die Grenze einer Inversion mit starkem Windunterschied ist turbulent. Ein Einflug ist für Gleitschirme immer riskant.'] } },
      { tip: { h: 'So hilft dir AFC', list: [
        'Die Karte zeigt unter «Lee», wo bei der Prognose absinkende und verwirbelte Luft zu erwarten ist.',
        'Im 3D-Startplatz siehst du, wie der Wind über das Gelände strömt.'] } }
    ],
    quiz: [
      { id: 'le-wo', topic: 'wind', q: 'Wo liegt das Lee?', opts: ['Auf der dem Wind abgewandten Seite', 'Auf der Seite gegen den Wind', 'Direkt über dem Gipfel'], why: 'Der Wind fällt hinter der Krete ab: Das ist das Lee.' },
      { id: 'le-hoehe', topic: 'wind', q: 'Es bläst mit 40 km/h über eine Krete. Wie viel Höhe solltest du laut Faustregel mindestens über der Krete haben, um über der Turbulenz zu sein?', opts: ['Etwa 400 m', 'Etwa 40 m', 'Etwa 4000 m'], why: 'Zehnmal die Windgeschwindigkeit in km/h ergibt die Höhe in Metern: 40 × 10 = 400 m.' },
      { id: 'le-sack', topic: 'gust', q: 'Der Windsack am Start dreht immer wieder und hängt dann schlaff, oben bläst es kräftig. Was bedeutet das?', opts: ['Wahrscheinlich Lee: nicht starten', 'Ideale Startbedingungen', 'Gleich kommt Thermik'], why: 'Wechselnde Richtung bei kräftigem Höhenwind ist ein typisches Lee-Zeichen.' }
    ],
    src: [['DHV Wetterwissen: Luftströmungen erkennen', 'https://www.dhv.de/media/jahre/2024/07_wetter/Wetterwissen/DHVmagazin_Artikel/Grundlagen/10_2013_179_luftroemungen_erkennen.pdf'], ['DHV Wetterwissen: Turbulenzen an der Sperrschicht', 'https://www.dhv.de/media/jahre/2025/07_wetter/Wetterwissen/DHVmagazin_Artikel/254_Turbulenzen_an_der_Sperrschicht.pdf'], SRC.skills]
  },
  {
    id: 'gewitter', sec: 'wetter', t: 'Gewitter und Überentwicklung', lv: 1, diff: 2, risk: 5, min: 7,
    sum: 'Cumulus wächst, früh landen',
    pre: 'Keine. Diese Seite ist für alle Pilotinnen und Piloten Pflicht.',
    blocks: [
      { warn: { h: 'Bei Gewittergefahr landest du früh', list: [
        'Ein Gewitter saugt unter der Wolke Luft an (Wolkensaugen) und schickt am Boden starke Böen voraus. Beides kann ein Gleitschirm nicht überstehen.',
        'Die Böenfront kann viele Kilometer vor dem Gewitter ankommen, auch bei noch blauem Himmel über dir.'] } },
      { h: 'So sieht ein Gewitter aus', photos: [
        { file: 'gewitter-amboss-alpen.jpg', alt: 'Gewitterwolke mit Amboss über den Bergamasker Alpen, Blick über den Lago di Poschiavo', cap: 'Cumulonimbus mit Amboss über den Alpen: Ist der Amboss da, ist es für Gleitschirme längst zu spät.', by: 'Martingarten', lic: 'CC BY-SA 3.0', licUrl: 'https://creativecommons.org/licenses/by-sa/3.0', src: 'https://commons.wikimedia.org/wiki/File:Lago_di_Poschiavo_Gewitterwolken.jpg' },
        { file: 'gewitter-cb-wachsend.jpg', alt: 'Cumulonimbus mit Amboss über einer Stadt', cap: 'Der Amboss breitet sich oben aus, darunter Böen, Regen und Blitz.', by: 'Jakub Hałun', lic: 'CC BY-SA 4.0', licUrl: 'https://creativecommons.org/licenses/by-sa/4.0', src: 'https://commons.wikimedia.org/wiki/File:20200607_Chmura_cumulonimbus_incus_nad_Krakowem_1407_0252.jpg' },
        { file: 'gewitter-cumulonimbus.jpg', alt: 'Cumulonimbus mit ausgeprägtem Amboss', cap: 'Ausgewachsene Gewitterwolke. Ihre Böenfront reicht viele Kilometer weit.', by: 'Kamil Nowacki', lic: 'CC BY-SA 4.0', licUrl: 'https://creativecommons.org/licenses/by-sa/4.0', src: 'https://commons.wikimedia.org/wiki/File:Cumulonimbus_incus_over_Warsaw,_Poland.jpg' }] },
      { anim3d: 'gewitter', h: 'Wie ein Gewitter wächst (Schema)', cap: 'Schema zum Verstehen, nicht massstäblich. Drehen mit dem Finger, Zeitlupe für heikle Momente. Im Zeitraffer, der Schirm ist weit weg vergrössert gezeichnet.' },
      { h: 'Wie ein Gewitter wächst', steps: [
        ['Flacher Cumulus.', 'Kleine, flache Wolken: gutes Thermikwetter.'],
        ['Mittlerer Cumulus.', 'Die Wolken werden höher als breit.'],
        ['Cumulus congestus.', 'Hohe Türme mit scharfen, blumenkohlartigen Rändern. Jetzt wird es kritisch.'],
        ['Cumulonimbus.', 'Der Turm vereist oben, der Rand franst aus und bildet einen Amboss. Es blitzt, regnet, hagelt, und die Böen fallen herab.']] },
      { fig: 'kegel45', h: 'Die 45-Grad-Regel unter einer Wolke', cap: 'Schätze die Breite der Wolkenbasis. Ein umgekehrter Kegel reicht bis zur halben Breite unter die Basis. Bleib ausserhalb.' },
      { h: 'Zwei verschiedene Gefahren', list: [
        'Wolkensaugen wirkt nur nahe und unter der Wolke. Aus 10 km Entfernung zieht dich keine Wolke an. Ausserhalb des 45-Grad-Kegels kannst du im Gleitflug wegfliegen, auch wenn es stark steigt.',
        'Die Böenfront ist die grössere Gefahr in den Alpen. Kalte Luft fällt aus dem Gewitter, breitet sich am Talboden aus und wird von den Tälern kanalisiert. Sie kann Dutzende Kilometer weit reichen.',
        'Kalte Luft fliesst nicht bergauf. Steht das Gewitter hinter einer hohen Bergkette in einem anderen Talsystem, ist es weniger gefährlich. Steht es über deinem eigenen Talsystem, sofort landen.',
        'Ist die Böenfront schon am Talboden, kann es sicherer sein, weit oben auf einem flachen Stück zu landen als im Tal.',
        'Grossflächiges, sanftes Steigen ohne Wolke darüber kommt oft von fallendem Druck. Nutze es für den Heimweg und lande.'] },
      { h: 'Abstand nach Entwicklung', steps: [
        ['Erste Cumulus.', 'Perfektes Thermikwetter.'],
        ['Kräftige Haufenwolken früh am Tag.', 'Noch fliegbar, aber Überentwicklung am Nachmittag erwarten.'],
        ['Cumulus congestus.', 'Die Wolke saugt und wächst selbständig. Viele erfahrene Piloten landen, wenn ein Congestus in 5 km Nähe steht.'],
        ['Hoher Turm.', 'Steigen bis 20 m/s in der Wolke, eine Böenfront ist möglich. Landen. Kommt Regen dazu: sofort landen.'],
        ['Cumulonimbus.', 'Vereist mit Amboss, Hagel und Blitz. Grossen Abstand halten, im Flachland 20 km und mehr.']] },
      { h: 'Warnzeichen', list: [
        'Türmchenwolken (Altocumulus castellanus) am Morgen: hohe Gewitterwahrscheinlichkeit am Nachmittag.',
        'Wolken wachsen schnell in die Höhe, die Basis wird dunkel und breit.',
        'Das Steigen wird immer stärker und grossflächiger, auch weit unter der Wolke.',
        'Schauer, Donner oder Blitze in der Umgebung. Wind dreht plötzlich und wird kühl und böig.',
        'Am häufigsten sind Hitzegewitter am späten Nachmittag über Jura und Voralpen. Kaltfronten bringen im Sommer fast immer Gewitter.'] },
      { h: 'So verhältst du dich', steps: [
        ['Früh entscheiden.', 'Beim ersten Warnzeichen landen, nicht erst wenn es regnet.'],
        ['Weg von der Wolke.', 'Seitlich von der Wolke wegfliegen, Ohren anlegen oder eine andere Abstiegshilfe nutzen, die du sicher beherrschst.'],
        ['Landeplatz mit Platz.', 'Ein grosses Feld wählen, weit weg von Hindernissen. Mit drehendem Wind rechnen.'],
        ['Nach der Landung.', 'Schirm sofort sichern und zusammenpacken. Böen können ihn wegreissen.']] },
      { tip: { h: 'So hilft dir AFC', list: [
        'AFC deckelt den Score bei Gewittergefahr. Im Entscheid steht dann der Grund.',
        'Das Regenradar auf der Karte zeigt, wo Schauer und Gewitter gerade sind.'] } }
    ],
    quiz: [
      { id: 'gw-frueh', topic: 'storm', q: 'Wann landest du bei Gewittergefahr?', opts: ['Beim ersten Warnzeichen', 'Wenn es zu regnen beginnt', 'Wenn es blitzt'], why: 'Die Böenfront kommt oft vor dem Regen. Früh landen ist die einzige sichere Wahl.' },
      { id: 'gw-castellanus', topic: 'storm', q: 'Am Morgen siehst du kleine Türmchenwolken in mittlerer Höhe. Was heisst das?', opts: ['Hohe Gewitterwahrscheinlichkeit am Nachmittag', 'Ein ruhiger Tag ohne Thermik', 'Föhn'], why: 'Altocumulus castellanus zeigt labile Luft in der Höhe.' },
      { id: 'gw-boe', topic: 'storm', q: 'Über dir ist noch blauer Himmel, 15 km entfernt steht ein Gewitter. Bist du sicher?', opts: ['Nein, die Böenfront kann weit voraus ankommen', 'Ja, solange es über mir blau ist', 'Ja, Gewitter ziehen nie weiter'], why: 'Böen aus dem Gewitter breiten sich am Boden weit aus.' }
    ],
    src: [['J+S: Typische Wetterlagen im Alpenraum', 'https://www.jugendundsport.ch/dam/de/sd-web/CDqz8wWdSbeI/broschuere_meteo_typische_wetterlagen_im_alpenraum_DE.pdf'], ['DHV Wetterwissen: Fronten', 'https://www.dhv.de/media/jahre/2024/07_wetter/Wetterwissen/DHVmagazin_Artikel/Grundlagen/06_2011_170_fronten.pdf'], SRC.skills]
  },
  {
    id: 'wolken', sec: 'wetter', t: 'Wolken lesen', lv: 2, diff: 2, risk: 2, min: 6,
    sum: 'Cumulus, Basis, Abschirmung, Warnwolken',
    pre: 'Du kennst die Grundlagen der Thermik (Seite «Wie Thermik entsteht»).',
    blocks: [
      { h: 'Wolken sind sichtbare Luftbewegung', p: [
        'Jede Wolke erzählt, was die Luft gerade macht. Wer sie lesen kann, erkennt Thermik, starken Wind und Gefahren schon von weitem.'] },
      { h: 'Wolken am echten Himmel', photos: [
        { file: 'wolken-cumulus-berge.jpg', alt: 'Cumulus über einem Bergkamm in Südtirol', cap: 'Flache, scharf begrenzte Cumulus über dem Kamm: gute Thermik, ruhiger Flugtag.', by: 'Norbert Nagel', lic: 'CC BY-SA 4.0', licUrl: 'https://creativecommons.org/licenses/by-sa/4.0', src: 'https://commons.wikimedia.org/wiki/File:Rocky_ridge_and_cumulus_clouds_above_wooded_slopes_in_South_Tyrol_-_2026-09-17_-_DSC09961.jpg' },
        { file: 'wolken-cumulus-congestus.jpg', alt: 'Hoch aufquellende Cumulus über Bergen', cap: 'Cumulus wachsen in die Höhe: Achtung, daraus können Schauer und Gewitter werden.', by: 'Lucia Condac', lic: 'CC BY 3.0', licUrl: 'https://creativecommons.org/licenses/by/3.0', src: 'https://commons.wikimedia.org/wiki/File:Clouds_Over_The_Mountains_(160679207).jpeg' },
        { file: 'wolken-lenticularis.jpg', alt: 'Linsenwolken über dem Titlis', cap: 'Linsenwolken (Lenticularis): Wind in der Höhe, oft Föhn. Nicht fliegen.', by: 'Jan Remund', lic: 'CC BY 2.0', licUrl: 'https://creativecommons.org/licenses/by/2.0', src: 'https://commons.wikimedia.org/wiki/File:Lenticular_clouds_over_Titlis,_Switzerland.jpg' },
        { file: 'wolken-cirrus.jpg', alt: 'Cirrus-Front am Abendhimmel', cap: 'Cirrus zieht auf: oft Vorbote einer Front, die Thermik wird schwächer.', by: 'Ximonic (Simo Räsänen)', lic: 'CC BY-SA 3.0', licUrl: 'https://creativecommons.org/licenses/by-sa/3.0', src: 'https://commons.wikimedia.org/wiki/File:Cirrus_front_over_Austnesfjorden,_Austv%C3%A5g%C3%B8ya,_Lofoten,_Norway,_2015_April.jpg' }] },
      { anim3d: 'wolken', h: 'Wolken lesen (Schema)', cap: 'Schema zum Verstehen, nicht massstäblich. Drehen mit dem Finger, Zeitlupe für heikle Momente. Ein Rundblick vom Berg aus.' },
      { h: 'Gute Zeichen', list: [
        'Flache Cumulus mit klarer, flacher Basis: Thermik bis zur Basis, ruhiger Tag.',
        'Cumulus über Kreten und sonnigen Hängen: Dort lösen die Bärte aus.',
        'Wolkenstrassen in Windrichtung: gute Linien für Streckenflüge, aber auch ein Zeichen für Wind.'] },
      { h: 'Warnwolken', list: [
        'Cumulus congestus, hohe Türme mit harten Rändern: Überentwicklung, Gewitter möglich.',
        'Altocumulus castellanus am Morgen: Gewitter am Nachmittag wahrscheinlich.',
        'Lenticularis, glatte Linsen über den Bergen: starker Höhenwind, oft Föhn.',
        'Zerrissene, schnell ziehende Wolkenfetzen: Wind und Turbulenz in dieser Höhe.',
        'Eine Wolke, die am Startplatz hängt oder darunter wächst: Keine Sicht, nicht starten.'] },
      { h: 'Wenn die Sonne fehlt', list: [
        'Hohe Schleierwolken (Cirrus, Cirrostratus) schirmen die Sonne ab. Die Thermik wird schwächer, oft kündigen sie eine Warmfront an.',
        'Wenn sich Cumulus ausbreiten und zu einer geschlossenen Decke werden, bricht die Thermik darunter ein.'] },
      { h: 'Was hohe Wolken über das Wetter verraten', list: [
        'Cirren aus Westsüdwest, die sich zu einem Schleier verdichten, dazu fallender Druck: Eine Warmfront kommt in ein bis zwei Tagen.',
        'Ein Ring um die Sonne (Halo) in einem milchigen Schleier: Regen ist in 8 bis 24 Stunden wahrscheinlich.',
        'Cirren mit Haken: starker Wind in der Höhe, oft kommt schlechteres Wetter innert eines Tages.',
        'Lange stehende Kondensstreifen: Die Luft oben ist feucht, eine Wetteränderung ist möglich.',
        'Unregelmässige Cirren am ganzen Himmel ohne Verdichtung: oft einfach Hochdruckwetter.',
        'Kleine Flocken oder Türmchen in mittlerer Höhe am Morgen (Altocumulus floccus oder castellanus): Gewitter am Nachmittag sehr wahrscheinlich.'] },
      { warn: { h: 'Abstand halten', list: [
        'In Wolken fliegen ist verboten. Unter Sichtflugregeln brauchst du Sicht auf den Boden und Abstand zu den Wolken.',
        'Nahe der Basis kann das Steigen so stark werden, dass du in die Wolke gesaugt wirst. Rechtzeitig wegfliegen oder abbauen.'] } },
      { tip: { h: 'Tipps', list: [
        'Schau dir die Wolken schon am Morgen auf der Fahrt zum Berg an und vergleiche mit der Prognose.',
        'AFC zeigt im Entscheid die Basis und auf der Karte die Wolken jetzt (Satellit).'] } }
    ],
    quiz: [
      { id: 'wo-flach', topic: 'cloud', q: 'Was zeigen flache Cumulus mit klarer Basis?', opts: ['Gute, eher ruhige Thermik', 'Föhn', 'Gewitter in Kürze'], why: 'Flache Cumulus sind das typische Bild eines guten Thermiktages.' },
      { id: 'wo-cirrus', topic: 'cloud', q: 'Hohe Schleier ziehen am Vormittag auf. Was erwartest du?', opts: ['Schwächere Thermik, oft kommt eine Warmfront', 'Stärkere Thermik', 'Bise'], why: 'Schleierwolken schirmen die Sonne ab und kündigen oft eine Front an.' },
      { id: 'wo-saugen', topic: 'cloud', q: 'Du steigst nahe der Basis immer stärker. Was tust du?', opts: ['Rechtzeitig wegfliegen oder abbauen', 'Weiter steigen, bis du in der Wolke bist', 'Kreise enger ziehen'], why: 'Wolkenflug ist verboten und gefährlich. Nahe der Basis droht Wolkensaugen.' }
    ],
    src: [['DHV Wetterwissen: Wolkenbilder', 'https://www.dhv.de/media/jahre/2024/07_wetter/Wetterwissen/DHVmagazin_Artikel/Wolken/4_2010_165_wolkenbilder_teil_3.pdf'], ['J+S: Typische Wetterlagen im Alpenraum', 'https://www.jugendundsport.ch/dam/de/sd-web/CDqz8wWdSbeI/broschuere_meteo_typische_wetterlagen_im_alpenraum_DE.pdf'], ['SHV: Luftraumbroschüre 2026', 'https://www.shv-fsvl.ch/fileadmin/files/redakteure/0_Bilder/Sicherheit/Luftraum/Luftraumbroschu__re_DE-FR_2026_web.pdf']]
  },
  {
    id: 'inversion', sec: 'wetter', t: 'Inversion und Nebelmeer', lv: 2, diff: 2, risk: 2, min: 5,
    sum: 'Sperrschichten, ruhige Wintertage',
    pre: 'Du kennst die Grundlagen der Thermik (Seite «Wie Thermik entsteht»).',
    blocks: [
      { h: 'Was eine Inversion ist', p: [
        'Normalerweise wird es nach oben kälter. In einer Inversion ist es umgekehrt: Eine Schicht wird nach oben wärmer. Sie wirkt wie ein Deckel. Aufsteigende Luft kommt nicht durch, und die Thermik hört an der Inversion auf.',
        'Im Winter liegt unter einem Hoch oft kalte, feuchte Luft im Mittelland. Darunter bildet sich Hochnebel, darüber ist es sonnig und mild. Von oben sieht das aus wie ein Meer: das Nebelmeer. Die Nebelschicht ist im Mittel etwa 200 m dick.'] },
      { h: 'So sieht eine Inversion aus', photos: [
        { file: 'inversion-nebelmeer.jpg', alt: 'Nebelmeer in der Schweiz, darüber klare Sicht auf die Berge', cap: 'Nebelmeer: Unten kalt und feucht, darüber warm und klar. Die Obergrenze ist die Inversion.', by: 'Christoph Strässler from Oberdorf BL, Schweiz', lic: 'CC BY-SA 2.0', licUrl: 'https://creativecommons.org/licenses/by-sa/2.0', src: 'https://commons.wikimedia.org/wiki/File:Nebelmeer_(16298758540).jpg' },
        { file: 'inversion-nebeltal.jpg', alt: 'Nebel füllt ein Alpental im Herbst', cap: 'Nebel im Tal: Hier steigt keine Thermik durch, oben kann es trotzdem fliegbar sein.', by: 'Jörg Braukmann', lic: 'CC BY-SA 4.0', licUrl: 'https://creativecommons.org/licenses/by-sa/4.0', src: 'https://commons.wikimedia.org/wiki/File:Herbstlicher_Blick_vom_Marchkopf_nach_Osten.jpg' },
        { file: 'inversion-dunst.jpg', alt: 'Dunstschicht über Tälern und Hügeln', cap: 'Dunst liegt wie ein Deckel auf gleicher Höhe: Dort endet die Thermik meistens.', by: 'Jörg Braukmann', lic: 'CC BY-SA 4.0', licUrl: 'https://creativecommons.org/licenses/by-sa/4.0', src: 'https://commons.wikimedia.org/wiki/File:Blick_von_der_Wasserkuppe_nach_S%C3%BCden.jpg' }] },
      { anim3d: 'inversion', h: 'Nebelmeer und Inversion (Schema)', cap: 'Schema zum Verstehen, nicht massstäblich. Drehen mit dem Finger, Zeitlupe für heikle Momente. Die orange Linie zeigt die Temperatur nach oben. Flug im Zeitraffer.' },
      { h: 'Was das fürs Fliegen heisst', list: [
        'Über dem Nebelmeer ist die Luft oft sehr ruhig: schöne Abgleiter und gemütliche Flüge im Winter.',
        'Die Thermik endet an der Inversion. Im Sommer begrenzt eine tiefe Inversion die Flughöhe.',
        'An der Obergrenze der Inversion kann der Wind plötzlich ändern. Diese Scherung ist turbulent.'] },
      { warn: { h: 'Nie durch den Nebel hinunter', list: [
        'Liegt der Landeplatz im Nebel oder unter Hochnebel, ist er für dich nicht erreichbar. Durch die Wolke zu fliegen ist verboten und gefährlich.',
        'Starte nur, wenn du sicher über dem Nebel landen kannst oder der Landeplatz frei ist. Nebel kann sich ausbreiten oder steigen, während du fliegst.'] } },
      { tip: { h: 'So hilft dir AFC', list: [
        'AFC misst das Nebelmeer an den Stationen und zeigt im Entscheid, wo die Schicht liegt und bis wann sie hält.',
        'Startplätze und Landeplätze im Nebel bekommen ein K.-o.'] } }
    ],
    quiz: [
      { id: 'in-deckel', topic: 'calm', q: 'Was passiert mit der Thermik an einer Inversion?', opts: ['Sie hört dort auf', 'Sie wird dort am stärksten', 'Nichts'], why: 'In der Inversion wird es nach oben wärmer. Die aufsteigende Luft ist dort nicht mehr wärmer als die Umgebung.' },
      { id: 'in-landen', topic: 'calm', q: 'Der Landeplatz liegt unter dem Nebelmeer. Darfst du durch den Nebel hinunterfliegen?', opts: ['Nein, nie', 'Ja, wenn er dünn ist', 'Ja, mit GPS'], why: 'Wolkenflug ist verboten. Ohne Sicht kannst du weder Hindernissen noch anderen ausweichen.' },
      { id: 'in-ruhig', topic: 'calm', q: 'Wie ist die Luft über einem winterlichen Nebelmeer meistens?', opts: ['Ruhig', 'Sehr turbulent', 'Voller starker Thermik'], why: 'Unter einem Hoch mit Inversion ist die Luft darüber meist ruhig.' }
    ],
    src: [['J+S: Typische Wetterlagen im Alpenraum', 'https://www.jugendundsport.ch/dam/de/sd-web/CDqz8wWdSbeI/broschuere_meteo_typische_wetterlagen_im_alpenraum_DE.pdf'], ['DHV Wetterwissen: Turbulenzen an der Sperrschicht', 'https://www.dhv.de/media/jahre/2025/07_wetter/Wetterwissen/DHVmagazin_Artikel/254_Turbulenzen_an_der_Sperrschicht.pdf']]
  },

  /* ---------------------------------------------------------------- Wetter (Theorie aus der Ausbildung) */
  {
    id: 'luftschichtung', sec: 'wetter', t: 'Stabil oder labil?', lv: 2, diff: 3, risk: 3, min: 7,
    sum: 'Temperaturgradient, Inversion, was ein Tag verspricht',
    pre: 'Wie Thermik entsteht.',
    blocks: [
      { h: 'Stabil und labil am echten Himmel', photos: [
        { file: 'luftschichtung-dunst.jpg', alt: 'Blick vom Bürgenstock über den Vierwaldstättersee unter einer Dunstschicht', cap: 'Stabil: Dunst liegt wie ein Deckel über dem Land, die Fernsicht ist schlecht. Die Thermik bleibt darunter stecken.', by: 'SchmalspurDVZO', lic: 'CC BY-SA 4.0', licUrl: 'https://creativecommons.org/licenses/by-sa/4.0', src: 'https://commons.wikimedia.org/wiki/File:B%C3%BCrgenstock_from_Galtigen_under_layer.jpg' },
        { file: 'wolken-cumulus-congestus.jpg', alt: 'Cumulus, die hoch in den Himmel wachsen', cap: 'Labil: Die Wolken schiessen in die Höhe. Kräftige Thermik, aber auch Gewittergefahr.', by: 'Lucia Condac', lic: 'CC BY 3.0', licUrl: 'https://creativecommons.org/licenses/by/3.0', src: 'https://commons.wikimedia.org/wiki/File:Clouds_Over_The_Mountains_(160679207).jpeg' }] },
      { h: 'Die Frage hinter jeder Thermikprognose', p: [
        'Eine Thermikblase ist wie ein kleiner Heissluftballon. Beim Steigen kühlt sie sich um etwa 1 °C pro 100 m ab. Sie steigt nur so lange, wie sie wärmer ist als die Luft rundherum.',
        'Entscheidend ist darum, wie schnell es mit der Höhe kälter wird. Das nennt man Temperaturgradient. Wird es nach oben schnell kälter, bleibt die Blase lange wärmer als ihre Umgebung und steigt weit: Die Luft ist labil. Wird es nur langsam kälter, holt die Umgebung die Blase schnell ein: Die Luft ist stabil.'] },
      { fig: 'gradient', h: 'Drei Tage, drei Gradienten', cap: 'Die Thermik kühlt sich um etwa 1 °C pro 100 m ab. Je flacher die Linie der Umgebung, desto länger bleibt sie wärmer und steigt.' },
      { h: 'Was die Zahlen bedeuten', list: [
        'Unter 0,5 °C pro 100 m: stabil. Die Thermik ist schwach oder bleibt nach wenigen Dutzend Metern stecken.',
        '0,6 bis 0,8 °C pro 100 m: gute bis sehr gute Thermik. Das ist der Bereich, den du dir wünschst.',
        'Um 1 °C pro 100 m und mehr: sehr labil. Kräftige, enge und ruppige Thermik, oft Überentwicklung am Nachmittag.',
        'Inversion: Es wird mit der Höhe wärmer statt kälter. Dort endet jede Thermik, wie unter einem Deckel.',
        'Faustregel mit der Wetter-App: Zeigt die Prognose auf 2000 m 7 °C mehr als auf 3000 m, sind das 0,7 °C pro 100 m.'] },
      { h: 'Zeichen für stabile Luft', list: [
        'Dunstschichten und schlechte Fernsicht, oft mit einer scharfen Obergrenze.',
        'Hochnebel oder Nebelmeer, keine oder erst späte, flache Cumulus.',
        'Am Startplatz ist es wärmer als am Landeplatz.',
        'Hoher Luftdruck und ein Hoch, das sich gerade aufbaut (die Luft sinkt und erwärmt sich dabei).'] },
      { h: 'Zeichen für labile Luft', list: [
        'Klare, stahlblaue Luft und sehr gute Fernsicht.',
        'Cumulus schon am Vormittag. Für die Jahreszeit ist es eher kalt, oben besonders.',
        'Der erste Tag nach einer Kaltfront: oft zu labil, mit enger Thermik, tiefer Basis und kräftigem Talwind.',
        'Am Ende einer Schönwetterperiode: Die ersten Gewitter zeigen, dass die Luft labil geworden ist.'] },
      { h: 'Beides hat Vor- und Nachteile', p: [
        'Stabile Tage sind ruhig: wenig Talwind, kaum Gewitter, die Prognose trifft eher zu. Dafür ist die Thermik schwach, und Soaren am Hang funktioniert schlecht, weil die Luft um die Berge herum strömt statt darüber.',
        'Labile Tage tragen früh und hoch, sogar im Schatten. Dafür sind sie turbulent, und der Weg zum Gewitter ist kurz. Für den Anfang sind leicht stabile Tage oft die besseren Lehrmeister.'] },
      { warn: { h: 'Wo stabil und labil gefährlich werden', list: [
        'Eine starke Thermik, die gegen eine Inversion stösst, wird an der Grenze besonders ruppig.',
        'Bei einem Gradienten um 1 °C pro 100 m: Abstand zum Gelände, aktiv fliegen und eine Abstiegshilfe bereit haben.',
        'Bei stabiler Luft und Wind strömt die Luft um die Berge herum. In Lücken zwischen Gipfeln kann es dann unerwartet stark blasen.'] } },
      { tip: { h: 'So nutzt du AFC dafür', list: [
        'Im Entscheid zeigt AFC pro Startplatz Thermikstärke, Basis und die Höhe der Inversion über den Tag.'] } }
    ],
    quiz: [
      { id: 'ls-gradient', topic: 'thermal', q: 'Die Prognose zeigt auf 2000 m 9 °C und auf 3000 m 2 °C. Wie ist die Luft geschichtet?', opts: ['Gut thermisch, etwa 0,7 °C pro 100 m', 'Stabil, unter 0,5 °C pro 100 m', 'Inversion'], why: '7 Grad auf 1000 m ergeben 0,7 °C pro 100 m.' },
      { id: 'ls-dunst', topic: 'calm', q: 'Dunstschichten, schlechte Fernsicht, oben scharf begrenzt. Was erwartest du?', opts: ['Stabile Luft mit schwacher Thermik', 'Sehr labile Luft mit starker Thermik', 'Föhn'], why: 'Dunst sammelt sich unter einer Inversion. Das ist ein Zeichen stabiler Luft.' },
      { id: 'ls-kaltfront', topic: 'thermal', q: 'Wie ist die Luft oft am ersten Tag nach einer Kaltfront?', opts: ['Sehr labil, eng und ruppig, mit kräftigem Talwind', 'Stabil und ruhig', 'Windstill mit Nebel'], why: 'Hinter der Front liegt kalte Luft über einem warmen Boden. Das macht die Luft sehr labil.' }
    ],
    src: [['MeteoSchweiz: Radiosondierung', 'https://www.meteoschweiz.admin.ch/wetter/messsysteme/atmosphaere/radiosondierung.html'], ['DHV: Alpine Meteorologie', 'https://www.dhv.de/media/seiten/07_wetter/Wetterwissen/Artikel/420566_Alpine_Meteorologie-1.pdf'], SRC.chill]
  },
  {
    id: 'emagramm', sec: 'wetter', t: 'Emagramm lesen', lv: 3, diff: 4, risk: 2, min: 9,
    sum: 'Temperatur, Taupunkt, Basis und Obergrenze aus dem Ballonaufstieg',
    pre: 'Stabil oder labil? und Wolken lesen.',
    blocks: [
      { h: 'Woher die Daten kommen', photos: [
        { file: 'emagramm-radiosonde.jpg', alt: 'Menschen lassen einen grossen weissen Wetterballon steigen, daneben der Ballon hoch am Himmel', cap: 'Ein Wetterballon mit Messsonde steigt auf. Seine Messungen von Temperatur, Feuchte und Wind ergeben das Emagramm.', by: 'Tsaud', lic: 'CC BY-SA 4.0', licUrl: 'https://creativecommons.org/licenses/by-sa/4.0', src: 'https://commons.wikimedia.org/wiki/File:Rdaiosonde_launch.jpg' }] },
      { h: 'Was ein Emagramm zeigt', p: [
        'Zweimal am Tag steigt in Payerne ein Wetterballon auf und misst bis in grosse Höhen Temperatur, Feuchte und Wind. Das Emagramm zeichnet diese Werte über der Höhe auf. Modelle rechnen solche Kurven auch für jeden Ort und jede Stunde voraus.',
        'Links steht der Luftdruck, rechts die Höhe. Die dicke Linie ist die Temperatur, eine zweite Linie der Taupunkt. Dazu kommen Hilfslinien: Trockenadiabaten (Abkühlung um 1 °C pro 100 m), Feuchtadiabaten (etwa 0,6 °C pro 100 m in der Wolke) und Linien für gleich viel Wasserdampf.'] },
      { fig: 'emagramm', h: 'Ein guter Thermiktag im Emagramm', cap: 'Unter der Basis kühlt die Thermik trocken ab, in der Wolke langsamer. An der Inversion ist Schluss.' },
      { h: 'In fünf Schritten lesen', steps: [
        ['Neigung der Temperaturlinie.', 'Steht sie steil, ist die Luft stabil. Neigt sie sich stark nach links, wird es nach oben schnell kälter: gute bis sehr kräftige Thermik.'],
        ['Inversionen suchen.', 'Knickt die Linie nach rechts ab, wird es dort wärmer. Dort hört die Thermik auf. Schau dir besonders die Höhen 500 m unter und über dem Startplatz an.'],
        ['Abstand von Temperatur und Taupunkt.', 'Liegen die Linien weit auseinander, ist die Luft trocken. Liegen sie eng beieinander, ist sie feucht: Wolken oder Nebel sind dort wahrscheinlich.'],
        ['Basis schätzen.', 'Faustregel: Abstand von Temperatur und Taupunkt am Boden mal 125 m ergibt die Basis über Grund. 12 Grad Abstand heissen etwa 1500 m über dem Boden.'],
        ['Wind ablesen.', 'Die Windfahnen am Rand zeigen Richtung und Stärke. Ein Richtungssprung in einer Höhe zeigt eine Windscherung. Knoten mal 2, minus 10 Prozent, ergibt ungefähr km/h.']] },
      { h: 'Blauthermik oder Wolken?', list: [
        'Erreicht die Thermik den Taupunkt, bevor sie an eine Inversion stösst, bilden sich Cumulus.',
        'Stösst sie vorher an eine Inversion, bleibt sie blau: Thermik ohne Wolken, schwerer zu finden.',
        'Steigt die Wolke weit über die Basis, weil darüber keine Inversion bremst und die Luft feucht ist, droht Überentwicklung bis zum Gewitter.',
        'Die Temperatur, ab der die Thermik richtig einsetzt, heisst Auslösetemperatur. Sie zeigt, ab welcher Tageszeit es trägt.'] },
      { h: 'Welche Station, welcher Tag', list: [
        'Payerne gilt für die Alpennordseite und das Mittelland. Für Ostlagen, Südlagen oder einen Blick voraus lohnen sich Stationen wie München, Stuttgart, Mailand oder Udine.',
        'Der Aufstieg zeigt den Zustand zu einer bestimmten Zeit an einem Ort. Die Berge heizen oft anders als das Mittelland: Vergleiche mit Messungen vor Ort.'] },
      { warn: { h: 'Grenzen des Emagramms', list: [
        'Ein Emagramm ist eine Momentaufnahme oder eine Prognose. Der Himmel und die Messstationen haben am Tag selbst immer das letzte Wort.',
        'Ein Gradient um 0,8 °C pro 100 m und mehr mit feuchter Luft oben ist ein Gewittertag. Plane eine frühe Landung ein.'] } },
      { tip: { h: 'So nutzt du AFC dafür', list: [
        'AFC rechnet Basis, Thermikhöhe und Inversion pro Startplatz und Stunde aus den Modellen. Das Emagramm hilft dir zu verstehen, woher diese Werte kommen.'] } }
    ],
    quiz: [
      { id: 'em-basis', topic: 'cloud', q: 'Am Landeplatz misst du 24 °C, der Taupunkt liegt bei 12 °C. Wo liegt die Basis ungefähr?', opts: ['Etwa 1500 m über Grund', 'Etwa 500 m über Grund', 'Etwa 3000 m über Grund'], why: '12 Grad mal 125 m ergeben rund 1500 m.' },
      { id: 'em-knick', topic: 'thermal', q: 'Die Temperaturlinie knickt auf 2500 m nach rechts ab. Was bedeutet das?', opts: ['Inversion: Die Thermik endet dort', 'Sehr starke Thermik ab 2500 m', 'Föhn auf 2500 m'], why: 'Nach rechts heisst wärmer. Dort ist die Thermik nicht mehr wärmer als die Umgebung.' },
      { id: 'em-feucht', topic: 'cloud', q: 'Temperatur und Taupunkt liegen in einer Höhe fast aufeinander. Was erwartest du dort?', opts: ['Wolken oder Nebel', 'Klare, trockene Luft', 'Starken Wind'], why: 'Liegt die Temperatur nahe am Taupunkt, ist die Luft fast gesättigt.' }
    ],
    src: [['MeteoSchweiz: Radiosondierung', 'https://www.meteoschweiz.admin.ch/wetter/messsysteme/atmosphaere/radiosondierung.html'], ['DHV: Alpine Meteorologie', 'https://www.dhv.de/media/seiten/07_wetter/Wetterwissen/Artikel/420566_Alpine_Meteorologie-1.pdf'], SRC.chill]
  },
  {
    id: 'wetterlagen', sec: 'wetter', t: 'Wetterlagen der Schweiz', lv: 2, diff: 3, risk: 3, min: 8,
    sum: 'Hoch, Tief, Westwind, Bise, Föhn und flache Lage aufs Fliegen übersetzt',
    pre: 'Wie Thermik entsteht.',
    blocks: [
      { h: 'Drei Lagen, drei Bilder', photos: [
        { file: 'inversion-nebelmeer.jpg', alt: 'Nebelmeer unter klarem Himmel', cap: 'Hochdrucklage im Winter: Nebel im Flachland, darüber ruhige, klare Luft.', by: 'Christoph Strässler from Oberdorf BL, Schweiz', lic: 'CC BY-SA 2.0', licUrl: 'https://creativecommons.org/licenses/by-sa/2.0', src: 'https://commons.wikimedia.org/wiki/File:Nebelmeer_(16298758540).jpg' },
        { file: 'bise-genfersee.jpg', alt: 'Vereistes Ufer am Genfersee nach Bise', cap: 'Bise: kalter Nordostwind, am Genfersee besonders stark.', by: 'Janusz.dominik', lic: 'CC BY-SA 3.0', licUrl: 'https://creativecommons.org/licenses/by-sa/3.0', src: 'https://commons.wikimedia.org/wiki/File:Lake_Geneva_-_La_bise_en_hiver.JPG' },
        { file: 'foehn-foehnmauer.jpg', alt: 'Föhnmauer auf dem Alpenkamm', cap: 'Südföhn: Auf dem Kamm staut sich die Wolkenwand, im Norden fällt der Wind trocken und böig in die Täler.', by: 'JoJo Eumerus mobile', lic: 'CC BY-SA 4.0', licUrl: 'https://creativecommons.org/licenses/by-sa/4.0', src: 'https://commons.wikimedia.org/wiki/File:Matterhorn_mit_F%C3%B6hnmauer.jpeg' }] },
      { h: 'Fünf Grundsätze', list: [
        'Warme Luft ist leichter als kalte und steigt.',
        'Der Luftdruck nimmt nach oben ab. Steigende Luft dehnt sich aus und kühlt ab, sinkende Luft wird zusammengedrückt und erwärmt sich.',
        'Warme Luft kann mehr Wasserdampf tragen. Kühlt sie unter den Taupunkt ab, entstehen Wolken.',
        'Wind weht vom hohen zum tiefen Druck. Je enger die Linien gleichen Drucks (Isobaren) auf der Karte liegen, desto stärker der Wind.',
        'Auf der Nordhalbkugel dreht der Wind um ein Hoch im Uhrzeigersinn, um ein Tief dagegen.'] },
      { fig: 'druck', h: 'Wo Hoch und Tief liegen, bestimmt den Wind', cap: 'Bise und Südföhn sind die zwei Lagen, die in der Schweiz am häufigsten zu gefährlichem Wind führen.' },
      { h: 'Die typischen Lagen und was sie fürs Fliegen heissen', steps: [
        ['Hochdrucklage.', 'Die Luft sinkt, Wolken lösen sich auf. Im Sommer schöne, eher stabile Tage. Im Winter Nebel im Flachland, darüber ruhige Luft. Lässt das Hoch nach, wachsen am Nachmittag Gewitter über den Bergen.'],
        ['Flache Druckverteilung.', 'Kaum Wind, im Sommer viel Thermik und Quellwolken. Typischer Gewittertag: Wolkentürmchen am Morgen sind ein Warnzeichen.'],
        ['Westwindlage.', 'Von Herbst bis Frühling ziehen Fronten im Abstand von ein bis zwei Tagen durch. Kaltfronten bringen Böen, im Sommer fast immer mit Gewittern. Dazwischen sind kurze Flugfenster möglich, oft mit Höhenwind.'],
        ['Bise.', 'Hoch im Norden, Tief im Mittelmeer. Kalter Nordostwind, zwischen Jura und Alpen verstärkt. Im Sommer trocken und klar, im Winter oft mit Hochnebel. Nur geschützte Gebiete fliegen.'],
        ['Südföhn.', 'Tief im Westen (zum Beispiel über Frankreich), höherer Druck im Süden. Stau mit Regen im Tessin, auf der Nordseite trockener, böiger Fallwind. Nicht fliegen in Föhntälern.'],
        ['Nordföhn.', 'Hoch westlich der Schweiz, Stau auf der Alpennordseite. Im Tessin trocken und stürmisch, mit Wellen und Rotoren. Am häufigsten im Frühling.']] },
      { h: 'Die Wetterkarte lesen', list: [
        'Isobaren im Abstand von 5 hPa: Liegen sie über der Schweiz eng, bläst es. Liegen sie weit auseinander, ist es ruhig.',
        'Fronten: Blaue Zacken sind Kaltfronten, rote Halbkreise Warmfronten, beides zusammen ist eine Okklusion.',
        'Schau nicht nur den Flugtag an, sondern die Entwicklung: Kommt ein Tief näher oder zieht es ab?'] },
      { warn: { h: 'Wetterlage zuerst, Startplatz danach', list: [
        'Föhn, Bise und Fronten sind Gründe, gar nicht erst hinzufahren. Die Wetterlage entscheidet, welche Gebiete überhaupt in Frage kommen.',
        'Lokale Effekte sind am Startplatz oft stärker als die Karte vermuten lässt. Messwerte am Tag selbst immer prüfen.'] } },
      { tip: { h: 'So nutzt du AFC dafür', list: [
        'AFC erkennt Föhn und Bise aus Druckdifferenzen und Messstationen und warnt im Entscheid.'] } }
    ],
    quiz: [
      { id: 'wl-isobaren', topic: 'wind', q: 'Auf der Bodenkarte liegen die Isobaren über der Schweiz sehr eng. Was heisst das?', opts: ['Starker Wind', 'Windstille', 'Gute Thermik'], why: 'Enge Isobaren bedeuten einen grossen Druckunterschied auf kurzer Strecke.' },
      { id: 'wl-bise', topic: 'bise', q: 'Hoch über der Nordsee, Tief über dem Mittelmeer. Welcher Wind weht im Mittelland?', opts: ['Bise aus Nordost', 'Südföhn', 'Westwind'], why: 'Die Luft strömt vom Hoch im Norden zum Tief im Süden und wird zwischen Jura und Alpen kanalisiert.' },
      { id: 'wl-flach', topic: 'storm', q: 'Flache Druckverteilung im Juli. Worauf achtest du besonders?', opts: ['Gewitter am Nachmittag', 'Starke Bise', 'Föhn'], why: 'Ohne Wind und mit viel Sonne entwickeln sich Quellwolken leicht zu Gewittern.' }
    ],
    src: [['MeteoSchweiz: Typische Wetterlagen im Alpenraum (J+S)', 'https://www.jugendundsport.ch/dam/de/sd-web/CDqz8wWdSbeI/broschuere_meteo_typische_wetterlagen_im_alpenraum_DE.pdf'], ['MeteoSchweiz: Wetterlage', 'https://www.meteoschweiz.admin.ch/wetter/wetter-und-klima-von-a-bis-z/wetterlage.html'], SRC.chill]
  },
  {
    id: 'fronten', sec: 'wetter', t: 'Fronten erkennen', lv: 2, diff: 3, risk: 4, min: 7,
    sum: 'Warmfront, Kaltfront, Rückseite und die Zeichen am Himmel',
    pre: 'Wetterlagen der Schweiz.',
    blocks: [
      { h: 'Fronten am echten Himmel', photos: [
        { file: 'fronten-halo.jpg', alt: 'Milchiger Schleier mit einem Ring um die Sonne', cap: 'Halo in einem Schleier aus Cirrostratus: Oft kommt eine Warmfront, Regen in 8 bis 24 Stunden.', by: 'Ebanotux', lic: 'CC BY-SA 4.0', licUrl: 'https://creativecommons.org/licenses/by-sa/4.0', src: 'https://commons.wikimedia.org/wiki/File:Cloudy_22-degree_solar_halo_over_the_Adriatic_coast,_near_Punta_Aderci,_Italy.jpg' },
        { file: 'fronten-arcus.jpg', alt: 'Dunkle, tiefe Wolkenwalze über Feldern kurz vor einem Schauer', cap: 'Böenkragen (Arcus) vor einem Schauer: Darunter kommen Böen, Kälte und Regen. Jetzt muss man längst gelandet sein.', by: 'GerritR', lic: 'CC BY-SA 4.0', licUrl: 'https://creativecommons.org/licenses/by-sa/4.0', src: 'https://commons.wikimedia.org/wiki/File:Schauer_mit_Arcus_bei_Wolferts_kurz_vor_dem_Eintreffen_II.jpg' },
        { file: 'wolken-cirrus.jpg', alt: 'Cirrus zieht auf', cap: 'Cirrus zieht auf: oft der erste Vorbote einer Front.', by: 'Ximonic (Simo Räsänen)', lic: 'CC BY-SA 3.0', licUrl: 'https://creativecommons.org/licenses/by-sa/3.0', src: 'https://commons.wikimedia.org/wiki/File:Cirrus_front_over_Austnesfjorden,_Austv%C3%A5g%C3%B8ya,_Lofoten,_Norway,_2015_April.jpg' }] },
      { h: 'Was eine Front ist', p: [
        'Eine Front ist die Grenze zwischen warmer und kalter Luft. Bei einer Warmfront gleitet warme Luft langsam auf kalte Luft auf. Bei einer Kaltfront schiebt sich kalte Luft wie ein Keil unter die warme und hebt sie schnell an.',
        'In unseren Breiten kommen Fronten meist mit einem Tief von Westen. Nacheinander ziehen dann Aufzug, Warmfront, Warmsektor, Kaltfront und Rückseite vorbei.'] },
      { fig: 'front', h: 'Ein Tief zieht durch', cap: 'Schnitt durch die Luft, nicht massstäblich: Die Warmfront ist mehrere hundert Kilometer breit, die Kaltfront viel steiler.' },
      { h: 'Warmfront', list: [
        'Sie kündigt sich ein bis zwei Tage vorher an: Cirren verdichten sich zu einem milchigen Schleier, oft mit einem Ring um die Sonne (Halo). Der Druck fällt.',
        'Danach wird die Bewölkung dichter und tiefer, bis langer, gleichmässiger Regen einsetzt.',
        'Sie zieht langsam, etwa 15 bis 25 km/h. Die Thermik wird schon mit dem Schleier schwächer.'] },
      { h: 'Kaltfront', list: [
        'Sie ist steil und schnell, oft 40 bis 70 km/h. Mit ihr kommen Schauer, Gewitter, Böen und ein Temperatursturz.',
        'Böen und grossflächiges Steigen können weit vor der Front ankommen, je nach Lage Dutzende Kilometer.',
        'Vorboten: Wind nimmt zu oder dreht auf West, Wolken ziehen schnell auf, Niederschlag zieht heran, die Temperatur sinkt.'] },
      { h: 'Rückseite', list: [
        'Hinter der Kaltfront wird es klar und kalt. Die Luft ist labil: gute, aber ruppige Thermik, tiefe Basis, oft Schauer.',
        'Der Wind dreht und kann stark bleiben. Am ersten Tag danach ist das Fliegen oft anspruchsvoll.'] },
      { warn: { h: 'Nie vor einer Kaltfront fliegen', list: [
        'Halte mindestens 50 bis 100 km Abstand zur Niederschlagszone einer Kaltfront und lande früh.',
        'Grossflächiges, leichtes Steigen vor einer Front fühlt sich gut an, ist aber ein Warnzeichen: Der Druck fällt, die Front kommt.',
        'Kondensstreifen, die lange stehen bleiben, und dichter werdende Schleier zeigen Feuchte in der Höhe: Eine Wetteränderung ist unterwegs.'] } },
      { tip: { h: 'So nutzt du AFC dafür', list: [
        'AFC erkennt kommende Fronten in den Modellen und senkt den Score, wenn eine Front in der Flugzeit ankommt.'] } }
    ],
    quiz: [
      { id: 'fr-halo', topic: 'front', q: 'Am Morgen verdichten sich Cirren aus Westen zu einem Schleier mit Ring um die Sonne. Was kommt?', opts: ['Wahrscheinlich eine Warmfront in ein bis zwei Tagen', 'Bise', 'Ein stabiles Hoch'], why: 'Verdichtende Schleier und ein Halo sind der typische Aufzug einer Warmfront.' },
      { id: 'fr-kalt', topic: 'front', q: 'Was bringt eine Kaltfront typischerweise?', opts: ['Böen, Schauer oder Gewitter und einen Temperatursturz', 'Langen, ruhigen Landregen', 'Windstille'], why: 'Die kalte Luft hebt die warme schnell an. Das gibt heftiges Wetter.' },
      { id: 'fr-steigen', topic: 'front', q: 'Weit vor einer Kaltfront steigt es überall leicht. Was tust du?', opts: ['Landen: Das ist ein Zeichen der Front', 'Die Höhe für eine Strecke nutzen', 'Unter die dunklen Wolken fliegen'], why: 'Grossflächiges Steigen vor einer Front kommt vom fallenden Druck. Böen folgen bald.' }
    ],
    src: [['MeteoSchweiz: Typische Wetterlagen im Alpenraum (J+S)', 'https://www.jugendundsport.ch/dam/de/sd-web/CDqz8wWdSbeI/broschuere_meteo_typische_wetterlagen_im_alpenraum_DE.pdf'], SRC.shv3x3, SRC.chill]
  },
  {
    id: 'talwind-beo', sec: 'wetter', t: 'Talwind im Berner Oberland', lv: 2, diff: 3, risk: 4, min: 9,
    sum: 'Alpines Pumpen, Düsen, Leefallen, überspülte Pässe, Jahreslauf',
    pre: 'Talwind und Bergwind.',
    blocks: [
      { h: 'Das Bödeli von oben', photos: [
        { file: 'talwind-interlaken.jpg', alt: 'Luftbild von Interlaken zwischen Thunersee und Brienzersee', cap: 'Interlaken zwischen zwei Seen: Hier treffen sich Täler, und der Talwind wird kanalisiert.', by: 'Michael Walz (Jaberocky at de.wikipedia)', lic: 'Public domain', licUrl: 'https://creativecommons.org/publicdomain/mark/1.0/', src: 'https://commons.wikimedia.org/wiki/File:Interlaken_aer.jpg' }] },
      { h: 'Warum der Talwind so stark werden kann', p: [
        'Der Talwind ist eine der häufigsten windbedingten Unfallursachen, häufiger als Föhn. An sonnigen Tagen heizen sich die Alpentäler stärker auf als das Mittelland. Im Gebirge wird ein kleineres Luftvolumen erwärmt, die Luft dehnt sich aus und strömt nach oben ab. Vom Mittelland fliesst Luft nach: Man spricht vom alpinen Pumpen.',
        'Je stärker die Thermik, desto stärker der Talwind. Am stärksten ist er von April bis Juni, wenn die Sonne hoch steht und die Luft oben noch kalt ist.'] },
      { fig: 'talwind', h: 'Ein Tag am Landeplatz', cap: 'Grobes Beispiel. Wann der Wind wechselt und wie stark er wird, hängt vom Tal und vom Tag ab.' },
      { h: 'Wie hoch und wie stark', list: [
        'Schwacher Talwind bis etwa 15 km/h reicht rund 500 m über den Talboden, mässiger bis etwa 25 km/h rund 1000 m, starker bis 1500 m.',
        'Am Taleingang und am Talende ist er schwächer. In Verengungen (Düsen) wird er massiv stärker.',
        'Im Frühsommer erreicht er am Nachmittag oft 25 bis 35 km/h. Sicher ist, im Frühling vor Mittag zu landen.',
        'Am Abend legt sich unten zuerst der Bergwind unter den Talwind: Am Landeplatz weht es talabwärts, 50 bis 100 m darüber noch talaufwärts.'] },
      { h: 'Wenn der grosse Wind mitschiebt', list: [
        'Überregionaler Wind kann den Talwind am Nachmittag auf über 35 km/h verstärken.',
        'West- und Nordwestwind drücken in die Täler bei Interlaken, ins Kandertal, Lauterbrunnental und Kiental.',
        'Bise verstärkt den Wind im Haslital, Simmental, Kandertal, Lauterbrunnental und Kiental.',
        'Talwind lässt sich nicht zuverlässig voraussagen. Schaumkronen auf dem Thunersee heissen: landen.'] },
      { h: 'Düsen: dort lieber nicht landen', list: [
        'Wo sich ein Tal verengt, wird der Wind schneller. Bekannte Beispiele sind der Raum Flugplatz Interlaken und Höhematte, der Eingang ins Lütschinental, der Eingang nach Grindelwald, die Talverengung bei Frutigen, der Eingang ins Simmental und Innertkirchen.',
        'Landeplätze in solchen Düsen sind bei starkem Talwind heikel. Weiche aus, bevor der Wind zu stark ist.'] },
      { h: 'Leefallen im Talwind', list: [
        'An Talknicken und Kanten wird der Talwind umgelenkt. Dahinter entsteht ein Lee, auch an Stellen, die am Vormittag gute Thermik geben.',
        'Startplätze können bei starkem Talwind im Lee liegen. Achte auf wechselnde Richtung und Stärke am Windsack.'] },
      { h: 'Überspülte Pässe', p: [
        'Liegt kalte Luft auf der einen Seite eines Passes, kann sie über den Pass in das wärmere Nachbartal schwappen, wie Wasser über einen Damm. Auf der anderen Seite sinkt die Luft grossflächig und weht kräftig talabwärts. Bekannte Beispiele sind die Grimselschlange ins Goms und der Wind am Brünig.',
        'Überfliege solche Pässe deutlich, mindestens 500 m hoch, oder meide sie am Nachmittag.'] },
      { h: 'Der Jahreslauf', steps: [
        ['November bis Januar.', 'Kaum Talwind, Thermik nur kurz um Mittag an Südhängen oder über der Inversion.'],
        ['Februar und März.', 'Schwacher bis mässiger Talwind, gute Zeit für Einsteiger, aber kalte Finger.'],
        ['April bis Juni.', 'Die anspruchsvollsten Monate: stärkster Talwind, kräftige Thermik, Föhnsaison.'],
        ['Juli und August.', 'Gedämpfter, Thermik ab etwa 1500 bis 2000 m gut, Gewitter beachten.'],
        ['September und Oktober.', 'Schwacher Talwind, Thermik eher über 2000 m, schöne Zeit für Hike and Fly.']] },
      { warn: { h: 'Wenn es dich rückwärts trägt', list: [
        'Keine Panik: Der Schirm fliegt gegen die Luft, nicht gegen den Boden. Ruhig weiterfliegen, Ohren oder Beschleuniger nur, wenn du sie sicher beherrschst.',
        'Weit weg von Hindernissen im Lee landen. Lieber das längste freie Feld mit etwas Rückenwind als ein kurzes hinter Bäumen.',
        'Kommt Niederschlag talaufwärts, wird der Wind davor stärker und böig. Vor dem Regen landen.'] } },
      { tip: { h: 'So nutzt du AFC dafür', list: [
        'AFC zeigt den gemessenen und erwarteten Talwind an den Landeplätzen und warnt, wenn er am Nachmittag stark wird.'] } }
    ],
    quiz: [
      { id: 'tb-monat', topic: 'valley', q: 'In welchen Monaten ist der Talwind im Berner Oberland am stärksten?', opts: ['April bis Juni', 'November bis Januar', 'September und Oktober'], why: 'Hoher Sonnenstand und kalte Höhenluft geben die kräftigste Thermik und darum den stärksten Talwind.' },
      { id: 'tb-duese', topic: 'valley', q: 'Wo wird der Talwind besonders stark?', opts: ['In Talverengungen (Düsen)', 'Am Talende', 'Über breiten Talböden'], why: 'In einer Verengung muss die gleiche Luft schneller fliessen.' },
      { id: 'tb-pass', topic: 'valley', q: 'Wie überfliegst du einen Pass, über den kalte Luft ins Nachbartal schwappt?', opts: ['Deutlich höher, mindestens etwa 500 m', 'Knapp über dem Boden, dort ist es ruhig', 'Mit Rückenwind im Sinkflug'], why: 'Auf der Leeseite sinkt die Luft grossflächig. Nur mit viel Höhe kommst du sicher darüber.' }
    ],
    src: [['DHV: Alpine Meteorologie', 'https://www.dhv.de/media/seiten/07_wetter/Wetterwissen/Artikel/420566_Alpine_Meteorologie-1.pdf'], SRC.shv3x3, SRC.chill]
  },
  {
    id: 'wind-lesen', sec: 'wetter', t: 'Wind und Böen richtig lesen', lv: 2, diff: 3, risk: 4, min: 7,
    sum: 'Messstationen, Höhenwind, Böen und eigene Windlimiten',
    pre: 'Talwind und Bergwind, Lee und Rotor.',
    blocks: [
      { h: 'Wind sichtbar machen', photos: [
        { file: 'wind-windsack-berg.jpg', alt: 'Windsack an einem Mast vor einer Bergflanke', cap: 'Der Windsack zeigt nur den Wind an seinem Ort. Wechselt er oft Richtung und Stärke, ist es böig.', by: 'Ka23 13', lic: 'CC BY-SA 4.0', licUrl: 'https://creativecommons.org/licenses/by-sa/4.0', src: 'https://commons.wikimedia.org/wiki/File:Windsock_20191005_143750.jpg' },
        { file: 'wind-station-saentis.jpg', alt: 'Vereiste alte Wetterstation auf dem Säntis', cap: 'Wetterstation auf dem Säntis: Hohe Stationen zeigen den Höhenwind, aber nur an ihrem Gipfel.', by: 'JoachimKohler-HB', lic: 'CC BY-SA 4.0', licUrl: 'https://creativecommons.org/licenses/by-sa/4.0', src: 'https://commons.wikimedia.org/wiki/File:Alte_Wetterstation_auf_dem_S%C3%A4ntis_(2013).jpg' },
        { file: 'foehn-bodensee.jpg', alt: 'Schaumkronen auf einem See bei Sturm', cap: 'Schaumkronen auf dem See: Der Wind ist für Gleitschirme zu stark.', by: 'Olsine', lic: 'Public domain', licUrl: 'https://commons.wikimedia.org/wiki/File:Foehnwind_am_Bodensee.jpg', src: 'https://commons.wikimedia.org/wiki/File:Foehnwind_am_Bodensee.jpg' }] },
      { h: 'Drei Luftschichten', p: [
        'Beim Fliegen in den Alpen hast du es mit drei Schichten zu tun: ganz oben der Höhenwind, darunter die thermische Schicht und am Boden der Tal- und Bergwind. Jede kann an einem Tag die entscheidende sein.',
        'Eine Messung zeigt immer nur einen Ort in einer Höhe. Erst mehrere Stationen zusammen ergeben ein Bild.'] },
      { h: 'Messstationen richtig deuten', list: [
        'Prüfe immer Datum und Uhrzeit der Messung. Ein Wert von vor drei Stunden sagt wenig.',
        'Wichtig ist der Unterschied zwischen Mittelwind und Böen. Ein grosser Abstand zeigt Turbulenz, auch wenn der Mittelwind harmlos aussieht.',
        'Stationen stehen unterschiedlich: Manche liegen geschützt und zeigen zu wenig, andere stehen erhöht oder in einer Düse und zeigen zu viel. Lerne deine Stationen kennen.',
        'Entfernte Stationen in Windrichtung zeigen, was kommt: Bei Westwind lohnt der Blick nach Westen, bei Bise nach Nordosten.'] },
      { h: 'Höhenwind', list: [
        'Über etwa 30 km/h auf 2000 m wird es hinter Kreten turbulent, und du kommst gegen den Wind kaum vorwärts.',
        'Auf 3000 m sollte der Wind für einen ruhigen Tag unter 30 km/h liegen und nicht zunehmen.',
        'Nimmt der Wind im Tagesverlauf zu, wird es am Nachmittag schwierig. Plane dann nur kurz.'] },
      { h: 'Starken Wind ohne Messung erkennen', list: [
        'Bäume biegen sich und rauschen, Tannen besonders.',
        'Schaumkronen auf den Seen.',
        'Vögel und andere Schirme kommen kaum vorwärts, Wolken ziehen schnell.'] },
      { h: 'Eigene Windlimiten pro Startplatz', p: [
        'Erfahrene Fluglehrer führen für ihre Gebiete eine Tabelle: Für jeden Startplatz und jede Windrichtung steht, bis zu welchen Böen an welchen Referenzstationen ein Flug noch vernünftig ist. Das ist sehr wertvoll, weil es Erfahrung in Zahlen fasst.',
        'Mach dir für deine Hausberge eine eigene Liste: Notiere nach jedem Flug die Werte der umliegenden Stationen und wie es sich angefühlt hat. Nach einer Saison kennst du deine Grenzen. Und: Nein sagen ist eine Stärke.'] },
      { h: 'Übung: Prognose gegen Messung', p: [
        'Schreib am Morgen für 9, 12, 15 und 18 Uhr auf, was du an drei Stationen erwartest: einer hohen, einer mittleren und einer am Landeplatz. Richtung, Mittelwind, Böen. Vergleiche am Abend mit den Messungen. So lernst du schnell, wie sich dein Gebiet verhält.'] },
      { warn: { h: 'Wann der Wind zu stark ist', list: [
        'Für Einsteiger: Bodenwind am Landeplatz über 30 km/h, Höhenwind auf 2000 m über 40 km/h, Schaumkronen oder Rauschen in den Tannen sind klare Gründe, nicht zu fliegen.',
        'Bei mehr als etwa 25 km/h an einer Bergstation Düsen und Kreten meiden.',
        'Ist der Wind stärker als prognostiziert, stimmt die ganze Prognose nicht. Neu beurteilen.'] } },
      { tip: { h: 'So nutzt du AFC dafür', list: [
        'AFC zeigt für jeden Startplatz die nächsten Messstationen mit Mittelwind und Böen und vergleicht sie mit der Prognose.',
        'Das Flugbuch speichert zu jedem Flug das Wetter. So entsteht deine persönliche Windlimite.'] } }
    ],
    quiz: [
      { id: 'wi-boe', topic: 'gust', q: 'Eine Station zeigt 12 km/h Mittelwind und 35 km/h Böen. Was heisst das?', opts: ['Starke Turbulenz, Vorsicht', 'Ruhige Luft, ideal', 'Die Station ist defekt'], why: 'Ein grosser Abstand zwischen Mittelwind und Böen zeigt böige, turbulente Luft.' },
      { id: 'wi-alt', topic: 'wind', q: 'Was prüfst du bei jeder Messung zuerst?', opts: ['Datum und Uhrzeit', 'Die Farbe der Grafik', 'Den Namen der Station'], why: 'Eine alte Messung kann ein völlig falsches Bild geben.' },
      { id: 'wi-hoehe', topic: 'wind', q: 'Auf 2000 m werden 35 km/h Westwind erwartet. Was bedeutet das?', opts: ['Turbulenz hinter Kreten, kaum Vorwärtskommen gegen den Wind', 'Perfekter Soaringtag für alle', 'Keine Auswirkung auf den Flug'], why: 'Über etwa 30 km/h auf 2000 m wird es im Lee gefährlich.' }
    ],
    src: [SRC.shv3x3, ['DHV: Alpine Meteorologie', 'https://www.dhv.de/media/seiten/07_wetter/Wetterwissen/Artikel/420566_Alpine_Meteorologie-1.pdf'], SRC.chill]
  },
  /* ---------------------------------------------------------------- Fliegen verstehen */
  {
    id: 'aerodynamik', sec: 'fliegen', t: 'Warum ein Gleitschirm fliegt', lv: 1, diff: 2, risk: 2, min: 7,
    sum: 'Profil, Anstellwinkel, Flächenbelastung, Kurvenlast',
    pre: 'Keine.',
    blocks: [
      { h: 'Ein Flügel aus Stoff', photos: [
        { file: 'aero-schirm-kappe.jpg', alt: 'Roter Gleitschirm steht aufgeblasen über einem Piloten am Hang, die Zellöffnungen sind gut zu sehen', cap: 'Vorne strömt die Luft durch die Öffnungen in die Zellen. Nur dieser Staudruck gibt dem Schirm seine Form.', by: 'Bernard Spragg', lic: 'CC0', licUrl: 'https://creativecommons.org/publicdomain/zero/1.0/', src: 'https://commons.wikimedia.org/wiki/File:The_Paraglider._(15676235624).jpg' }] },
      { h: 'Ein Flügel aus Stoff', p: [
        'Der Gleitschirm ist ein Flügel ohne feste Teile. Er bekommt seine Form nur durch den Staudruck: Die Luft strömt vorne durch die Öffnungen in die Zellen und bläst den Schirm auf. Fehlt dieser Druck, fällt der Schirm zusammen.',
        'Der Schirm gleitet immer leicht nach unten. Die Schwerkraft zieht dich vorwärts durch die Luft, ähnlich wie ein Velo, das einen Hang hinunterrollt. Steigen kannst du nur, wenn die Luft schneller steigt als du sinkst.'] },
      { fig: 'aero', h: 'Kräfte am Profil', cap: 'Auftrieb wirkt quer zur Anströmung, Widerstand in ihrer Richtung. Im ruhigen Gleitflug halten sie zusammen dem Gewicht die Waage.' },
      { h: 'Auftrieb und Anstellwinkel', list: [
        'Das Profil lenkt die Luft nach unten. Über dem Flügel entsteht Unterdruck, darunter Überdruck: Das ergibt den Auftrieb.',
        'Der Anstellwinkel ist der Winkel zwischen Profil und anströmender Luft. Bremsen vergrössert ihn, Beschleunigen verkleinert ihn.',
        'Wird der Anstellwinkel zu gross, reisst die Strömung ab: Strömungsabriss (Stall). Der Schirm hört auf zu fliegen.',
        'Wird er negativ, etwa weil eine Böe den Schirm von oben trifft, klappt die Vorderkante ein. Darum klappt ein Schirm nie durch horizontalen Wind allein, sondern durch Luft, die von oben kommt.'] },
      { h: 'Flächenbelastung', list: [
        'Mehr Gewicht am gleichen Schirm heisst: Er fliegt schneller, sinkt etwas mehr, die Gleitzahl bleibt fast gleich.',
        'Ein höher belasteter Schirm hat mehr Innendruck und ist stabiler gegen Klapper. Er reagiert aber auch dynamischer, wenn etwas passiert.',
        'Darum: Startgewicht im mittleren bis oberen Gewichtsbereich des Schirms.'] },
      { h: 'Kurvenlast', list: [
        'In einer Kurve drückt dich die Fliehkraft in den Sitz. Bei 60 Grad Schräglage wirkt das Doppelte deines Gewichts (2 g).',
        'Mit der Last steigen Sinken und Abrissgeschwindigkeit. Eine steile, langsame Kurve nahe am Boden kann darum gefährlich werden.',
        'In einer Steilspirale wirken schnell 3 g und mehr. Das kann bis zum Sichtverlust gehen.'] },
      { warn: { h: 'Was du daraus mitnimmst', list: [
        'Beim Start und vor der Landung nie zu stark bremsen: Zu langsam fliegen ist der direkte Weg zum Strömungsabriss.',
        'In Turbulenz den Innendruck halten: leicht angebremst und aktiv fliegen. Das verhindert die meisten Klapper.',
        'Steile Kurven brauchen Höhe. Nahe am Boden nur flach kurven.'] } },
      { tip: { h: 'Weiterlesen', list: [
        'Wie schnell du am besten fliegst, zeigt die Seite «Polare und Gleitzahl».'] } }
    ],
    quiz: [
      { id: 'ae-klapper', topic: 'gear', q: 'Wodurch klappt ein Gleitschirm ein?', opts: ['Durch einen negativen Anstellwinkel, zum Beispiel Luft von oben', 'Durch starken horizontalen Wind', 'Durch zu viel Gewicht'], why: 'Kommt die Luft von oben, trifft sie die Vorderkante von der falschen Seite. Horizontaler Wind allein klappt keinen Schirm.' },
      { id: 'ae-gewicht', topic: 'gear', q: 'Was passiert mit mehr Gewicht am gleichen Schirm?', opts: ['Er fliegt schneller, die Gleitzahl bleibt fast gleich', 'Er gleitet viel schlechter', 'Er fliegt langsamer'], why: 'Mehr Flächenbelastung verschiebt die Polare zu höheren Geschwindigkeiten.' },
      { id: 'ae-kurve', topic: 'safety', q: 'Warum ist eine steile, langsame Kurve knapp über dem Boden gefährlich?', opts: ['Last und Abrissgeschwindigkeit steigen, du sinkst schneller', 'Weil der Schirm dabei steigt', 'Sie ist nicht gefährlich'], why: 'In der Kurve wirkt mehr Last. Damit steigt die Geschwindigkeit, bei der die Strömung abreisst.' }
    ],
    src: [SRC.dhvBasics, SRC.speed, SRC.chill]
  },
  {
    id: 'polare', sec: 'fliegen', t: 'Polare und Gleitzahl', lv: 1, diff: 3, risk: 2, min: 8,
    sum: 'Wie schnell fliegen bei Gegenwind, Rückenwind, Steigen und Sinken',
    pre: 'Warum ein Gleitschirm fliegt.',
    blocks: [
      { h: 'Gleiten am echten Himmel', photos: [
        { file: 'polare-ebenalp.jpg', alt: 'Roter Gleitschirm gleitet über grüne Hügel ins Tal', cap: 'Abgleiter von der Ebenalp: Wie weit du kommst, bestimmen Geschwindigkeit, Sinken und Wind.', by: 'Daniel Kraft', lic: 'CC BY-SA 3.0', licUrl: 'https://creativecommons.org/licenses/by-sa/3.0', src: 'https://commons.wikimedia.org/wiki/File:Ebenalp_paraglider_20210528_02.jpg' }] },
      { h: 'Die Geschwindigkeitspolare', p: [
        'Die Polare zeigt für jede Geschwindigkeit, wie schnell dein Schirm sinkt. Ganz langsam, kurz vor dem Abriss, sinkt er stark. Leicht angebremst sinkt er am wenigsten. Ungebremst gleitet er am weitesten. Beschleunigt fliegt er schneller, sinkt aber deutlich mehr.',
        'Ein typischer Schirm der Klasse A oder B fliegt ungebremst etwa 36 bis 38 km/h und sinkt dabei etwa 1,1 bis 1,3 m/s.'] },
      { fig: 'polare', h: 'Polare eines typischen Schirms', cap: 'Die Tangente vom Nullpunkt an die Kurve zeigt das beste Gleiten. Bei Gegenwind verschiebt sich der Nullpunkt: Du gleitest weiter, wenn du schneller fliegst.' },
      { h: 'Die Gleitzahl', p: [
        'Die Gleitzahl sagt, wie viele Meter du pro Meter Höhe vorwärtskommst. Rechnung: Geschwindigkeit in m/s geteilt durch Sinken in m/s. 36 km/h sind 10 m/s. Bei 1,25 m/s Sinken ergibt das eine Gleitzahl von 8.',
        'Diese Zahl gilt nur in ruhiger Luft. Wind, Steigen und Sinken verändern sie stark, wie die Beispiele zeigen.'] },
      { h: 'Gleitzahl 8 in bewegter Luft', steps: [
        ['18 km/h Rückenwind.', 'Du bist 15 m/s schnell über Grund: Gleitzahl 12.'],
        ['18 km/h Gegenwind.', 'Nur noch 5 m/s über Grund: Gleitzahl 4. Du kommst halb so weit.'],
        ['0,6 m/s Steigen.', 'Du sinkst nur noch 0,65 m/s: Gleitzahl über 15.'],
        ['1,25 m/s Sinken.', 'Du sinkst 2,5 m/s: Gleitzahl 4.'],
        ['Gegenwind und Sinken zusammen.', 'Gleitzahl 2. Das ist der Grund, warum Landeplätze plötzlich unerreichbar werden.']] },
      { h: 'Wie schnell soll ich fliegen?', list: [
        'Ruhige Luft, möglichst weit: ungebremst.',
        'Im Steigen oder beim Soaren: leicht angebremst, etwa 30 Prozent, für geringstes Sinken.',
        'Leichter bis mässiger Gegenwind oder Sinken: schneller fliegen, zum Beispiel erste Stufe Beschleuniger, aber nur in ruhiger Luft.',
        'Rückenwind: ungebremst.',
        'Seitenwind: etwas schneller fliegen und vorhalten.'] },
      { h: 'Reicht es über das Hindernis?', p: [
        'Schau über die Spitze des Hindernisses. Wächst der Hintergrund darüber in die Höhe, das heisst du siehst mehr vom Gelände dahinter, kommst du darüber. Verschwindet der Hintergrund hinter der Spitze, reicht es nicht: Sofort umdrehen oder einen anderen Weg wählen.'] },
      { warn: { h: 'Die Gleitzahl auf dem Datenblatt ist ein Laborwert', list: [
        'Plane in den Bergen mit viel weniger, als der Hersteller angibt. Der Landeplatz muss jederzeit im Gleitbereich liegen, ohne dass du auf Thermik angewiesen bist.',
        'Nie beschleunigt in Turbulenz und nie tief am Gelände: Ein beschleunigter Klapper ist heftiger.',
        'Langsamer als im geringsten Sinken bringt nichts, nur Abrissgefahr.'] } },
      { tip: { h: 'Übung', list: [
        'Miss deine Gleitzahl selbst: Höhe von Start und Landeplatz und die Distanz aus der Karte, an einem windstillen Tag ohne Thermik. Vergleiche mit dem Wert des Herstellers.'] } }
    ],
    quiz: [
      { id: 'po-rechnen', topic: 'xc', q: 'Du fliegst 36 km/h und sinkst 1,25 m/s. Welche Gleitzahl ist das?', opts: ['8', '29', '4'], why: '36 km/h sind 10 m/s. 10 geteilt durch 1,25 ergibt 8.' },
      { id: 'po-gegenwind', topic: 'wind', q: 'Wie fliegst du bei mässigem Gegenwind zum Landeplatz?', opts: ['Schneller, zum Beispiel leicht beschleunigt in ruhiger Luft', 'Stark angebremst', 'Ganz langsam im geringsten Sinken'], why: 'Bei Gegenwind verschiebt sich die beste Geschwindigkeit nach oben. Langsam fliegen verlängert die Zeit im Gegenwind.' },
      { id: 'po-hindernis', topic: 'safety', q: 'Du fliegst auf eine Krete zu. Das Gelände dahinter verschwindet langsam hinter der Spitze. Was heisst das?', opts: ['Es reicht nicht: umdrehen', 'Es reicht locker', 'Gleich kommt Thermik'], why: 'Verschwindet der Hintergrund hinter der Spitze, liegt die Krete über deinem Gleitpfad.' }
    ],
    src: [SRC.speed, SRC.dhvBasics, SRC.chill]
  },
  {
    id: 'aktiv-fliegen', sec: 'fliegen', t: 'Steuern und aktiv fliegen', lv: 1, diff: 3, risk: 3, min: 8,
    sum: 'Gewicht zuerst, Bremsdruck halten, Vorschiessen stoppen',
    pre: 'Warum ein Gleitschirm fliegt.',
    blocks: [
      { h: 'Aus der Sicht des Piloten', photos: [
        { file: 'aktiv-pilot-bremsen.jpg', alt: 'Blick aus dem Gurtzeug: Hände an den Bremsen, Leinen nach oben, darunter eine Stadt', cap: 'Hände an den Bremsen, Blick nach vorne: Den Schirm spürst du über Bremsdruck und Sitzbrett, nicht durch ständiges Hochschauen.', by: 'Paraglider.shahsavar', lic: 'CC BY-SA 4.0', licUrl: 'https://creativecommons.org/licenses/by-sa/4.0', src: 'https://commons.wikimedia.org/wiki/File:%D9%BE%D8%B1%D9%88%D8%A7%D8%B2_%D8%AF%D8%B1_%D8%B3%D8%A7%DB%8C%D8%AA_%D8%AA%D9%86%DA%A9%D8%A7%D8%A8%D9%86.jpg' }] },
      { h: 'Steuern: lieber zu viel als zu wenig', list: [
        'Zu wenig steuern ist oft gefährlicher als zu viel, besonders beim Laufen und Abheben. Die Richtung gibt der Schirm vor, nicht deine Beine.',
        'Zuerst mit dem Gewicht steuern, dann mit der Bremse. Oberkörper lehnen, Hüfte kippen, Beine überkreuzen. Das braucht weniger Bremse und senkt die Gefahr eines einseitigen Abrisses.',
        'Die Bremsgriffe halten wie in der Ausbildung gezeigt, eingeschlauft oder mit einer halben Wicklung. Nicht nur mit zwei Fingern.',
        'Die hinteren Tragegurte steuern nur, wenn eine Bremsleine reisst. Sie reagieren auf kurzem Weg, der Abriss kommt schnell: sanft und mit Gewicht.'] },
      { h: 'Aktiv fliegen heisst: den Schirm über dir halten', p: [
        'Die allermeisten Klapper lassen sich verhindern, wenn du merkst, was der Schirm macht, und früh reagierst. Je gestreckter ein Schirm, desto aktiver musst du fliegen. Ein Schirm der Klasse A klappt kaum. Ein Schirm der Klasse B solltest du erst fliegen, wenn du aktives Fliegen geübt hast.',
        'Die Grundhaltung ist leicht angebremst (etwa 30 Prozent) mit gutem Kontakt zum Schirm.'] },
      { h: 'Woran du merkst, was der Schirm macht', list: [
        'Druck im Sitzbrett: Lässt er nach, fühlt es sich an wie Fallen.',
        'Druck in den Bremsen: Wird er weich, verliert der Schirm Innendruck.',
        'Position des Schirms über dir, Fahrtwind und Geräusche.'] },
      { h: 'Die drei Grundreaktionen', steps: [
        ['Vorschiessen stoppen.', 'Schiesst der Schirm vor, mit einem kurzen Impuls bremsen, einseitig nur auf der betroffenen Seite. Beim Einflug in eine Thermik bäumt er sich zuerst auf: dann nicht bremsen, sondern lösen und erst das folgende Vorschiessen stoppen.'],
        ['Fallgefühl abfangen.', 'Lässt der Druck im Sitzbrett nach, mit einem Impuls bremsen. Einseitig: Gewicht auf die stabile Seite und einen Impuls auf der weichen Seite.'],
        ['Bremsdruck konstant halten.', 'Will der Schirm die Bremsen hochziehen, nachgeben. Wird der Druck weich, nachziehen, bis er wieder da ist.']] },
      { h: 'Typische Fehler', list: [
        'Sich an den Tragegurten festhalten statt die Bremsen zu benutzen.',
        'Ständig nach oben schauen statt zu fühlen.',
        'Beim Aufbäumen bremsen: Das verstärkt das Pendeln.',
        'Zu grosse oder zu späte Reaktionen. Im Zweifel ist für Einsteiger ruhig und leicht angebremst mit klarer Richtung besser als hektisch.'] },
      { warn: { h: 'Üben, wo es sicher ist', list: [
        'Aktives Fliegen lernst du am Boden beim Groundhandling und in ruhiger Luft mit einem Fluglehrer, zum Beispiel mit kontrolliertem Nicken.',
        'Am meisten lernst du in einem Sicherheitstraining über Wasser.',
        'Reagiere nie mit vollem Bremsweg auf einen Klapper. Überreaktionen führen zu Abriss und Trudeln.'] } },
      { tip: { h: 'Weiterlesen', list: [
        'Was bei einem Klapper passiert, zeigt die Seite «Klapper und aktives Fliegen» mit 3D-Animation.'] } }
    ],
    quiz: [
      { id: 'ak-gewicht', topic: 'safety', q: 'Womit steuerst du zuerst?', opts: ['Mit dem Gewicht, dann mit der Bremse', 'Nur mit der Bremse', 'Mit den hinteren Tragegurten'], why: 'Gewichtsverlagerung braucht weniger Bremse und senkt die Gefahr eines einseitigen Abrisses.' },
      { id: 'ak-aufbaeumen', topic: 'thermal', q: 'Beim Einflug in die Thermik bäumt sich der Schirm hinter dir auf. Was tust du?', opts: ['Lösen und das folgende Vorschiessen stoppen', 'Sofort stark bremsen', 'Die Tragegurte festhalten'], why: 'Bremsen beim Aufbäumen verstärkt das Pendeln. Gestoppt wird erst das Vorschiessen.' },
      { id: 'ak-weich', topic: 'safety', q: 'Der Bremsdruck wird plötzlich weich. Was bedeutet das?', opts: ['Der Schirm verliert Innendruck: nachziehen, bis der Druck wieder da ist', 'Alles in Ordnung, Hände hoch', 'Der Schirm steigt gleich stark'], why: 'Weicher Druck kündigt oft einen Klapper an. Mit dosiertem Nachziehen hältst du den Schirm offen.' }
    ],
    src: [SRC.dhvBasics, SRC.siku, SRC.chill]
  },

  /* ---------------------------------------------------------------- Thermik */
  {
    id: 'thermik-1', sec: 'thermik', t: 'Thermikfliegen Anfänger', lv: 1, diff: 2, risk: 2, min: 8,
    sum: 'Erkennen, einfliegen, zentrieren, Regeln im Bart',
    pre: 'Du fliegst sicher vom Hausberg, startest und landest sauber und kennst deinen Schirm (EN-A oder EN-B, passend zu dir).',
    blocks: [
      { h: 'Was ist Thermik?', p: [
        'Die Sonne wärmt den Boden, der Boden wärmt die Luft darüber. Wird diese Luft wärmer als die Umgebung, löst sie sich als Blase oder Schlauch und steigt. Ablösungen gibt es dort, wo sich warme Luft sammelt und an einer Kante abreisst: Felsen, Geröll, Waldränder, Kreten, Dörfer.',
        'Morgens tragen zuerst die Osthänge, mittags die Südhänge, am Nachmittag die Westhänge. Im Frühling ist die Thermik oft am kräftigsten, weil die Luft oben noch kalt ist.'] },
      { anim3d: 'thermik-1', h: 'So zentrierst du in 3D', cap: 'Drehen mit dem Finger, Zeitlupe für heikle Momente. Die warme Luft ist sichtbar gemacht, Werte am Schirm sind das Steigen.' },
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
        'Abstand zu Wolken halten. In die Wolke fliegen ist verboten und gefährlich (Wolkensaugen nahe der Basis).',
        'Fifty-Fifty-Regel: Wenn es eng wird, mindestens 50 m Abstand zum Gelände und zu anderen Piloten, seitlich und in der Höhe. Das sind etwa drei hohe Tannen.',
        'Der Landeplatz muss immer im Gleitbereich liegen. Fliege nie so, dass du auf die nächste Thermik angewiesen bist.'] },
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
  {
    id: 'thermik-2', sec: 'thermik', t: 'Thermikfliegen Intermediate', lv: 2, diff: 3, risk: 3, min: 7,
    sum: 'Zerrissene Thermik, Windversatz, mit anderen kreisen, Höhe halten',
    pre: 'Du zentrierst ruhige Thermik sicher (Seite «Thermikfliegen Anfänger») und hast ein Sicherheitstraining besucht oder geplant.',
    blocks: [
      { h: 'Wenn die Thermik nicht mehr schön rund ist', p: [
        'Mit mehr Wind und kräftigerer Sonne wird die Thermik schmal, zerrissen und schief. Sie hat oft einen starken, engen Kern und ruppige Ränder. Jetzt kommt es darauf an, eng und gleichmässig zu kreisen, ohne den Schirm zu überbremsen.'] },
      { anim3d: 'thermik-2', h: 'Kreisen mit anderen', cap: 'Drehen mit dem Finger, Zeitlupe für heikle Momente. Das Nicken des Schirms ist leicht übertrieben gezeichnet.' },
      { h: 'Technik', steps: [
        ['Enger kreisen.', 'Mehr Gewicht nach innen, innere Bremse etwas mehr, äussere stützt. Schräglage halten, auch wenn es ruppig wird.'],
        ['Aktiv bleiben.', 'Druck in den Bremsen konstant halten. Beim Einflug in einen starken Kern nickt der Schirm zurück: freigeben. Beim Ausflug nickt er vor: anbremsen.'],
        ['Mit dem Wind mitgehen.', 'Bei Wind ist die Thermik schief. Kreise etwas gegen den Wind, damit du im Kern bleibst, und schau, wohin du versetzt wirst.'],
        ['Verlieren und wiederfinden.', 'Verlierst du den Bart, fliege zuerst gegen den Wind zurück. Dort hat er angefangen.']] },
      { h: 'Mit anderen in der Thermik', list: [
        'Gleiche Drehrichtung wie die anderen, Abstand halten, immer Blickkontakt.',
        'Einfliegen so, dass niemand ausweichen muss: tangential in den Kreis, nicht quer durch.',
        'Wer tiefer ist, steigt dir entgegen. Schau auch nach unten.',
        'Wenn es zu eng wird: Bart verlassen und einen eigenen suchen.'] },
      { warn: { h: 'Wann es zu viel ist', list: [
        'Wenn du nur noch mit dem Schirm kämpfst und nicht mehr fliegst: wegfliegen in ruhigere Luft oder landen.',
        'Starker Wind in der Höhe plus kräftige Thermik ergibt Lee hinter jeder Krete. Bleib auf der Luvseite.',
        'Grosse Klapper in Bodennähe sind das Gefährlichste. Kreise tief am Hang nur mit Abstand und Achten.'] } },
      { tip: { h: 'So hilft dir AFC', list: [
        'Die Thermik-Ebene zeigt, wo die Sonne gerade wirkt. Der Wind auf 2000 und 3000 m zeigt, wie stark der Versatz wird.',
        'Nach dem Flug: Im 3D-Replay siehst du, wo du gestiegen bist und wo nicht.'] } }
    ],
    quiz: [
      { id: 'th2-verloren', topic: 'thermal', q: 'Du hast den Bart verloren. Wo suchst du zuerst?', opts: ['Gegen den Wind', 'Mit dem Wind', 'Direkt über dem Landeplatz'], why: 'Die Thermik wird mit dem Wind versetzt. Gegen den Wind ist sie meistens noch dort, wo sie angefangen hat.' },
      { id: 'th2-einflug', topic: 'thermal', q: 'Wie fliegst du in eine Thermik ein, in der schon andere kreisen?', opts: ['Tangential, in gleicher Drehrichtung', 'Quer durch die Mitte', 'Gegen die Drehrichtung, damit man sich sieht'], why: 'So muss niemand ausweichen.' },
      { id: 'th2-kampf', topic: 'gust', q: 'Die Thermik ist so ruppig, dass du nur noch mit dem Schirm kämpfst. Was tust du?', opts: ['In ruhigere Luft wegfliegen oder landen', 'Noch enger kreisen', 'Die Hände ganz hochnehmen'], why: 'Gutes Urteil ist wichtiger als Höhe.' }
    ],
    src: [SRC.skills, ['DHV Wetterwissen: Thermik und Turbulenzen', 'https://www.dhv.de/media/jahre/2024/07_wetter/Wetterwissen/DHVmagazin_Artikel/Thermik/17_2011_174_thermik_turbulenzen.pdf']]
  },
  {
    id: 'thermik-3', sec: 'thermik', t: 'Thermikfliegen Fortgeschritten', lv: 3, diff: 3, risk: 4, min: 7,
    sum: 'Starke Sommerthermik, Basis, Konvergenzen, mentale Stärke',
    pre: 'Viele Thermikflüge, Sicherheitstraining, ein Schirm passend zu deinen Flugstunden.',
    blocks: [
      { h: 'Starke Sommerthermik', p: [
        'An guten Sommertagen steigt es mit 4 m/s und mehr, die Basis liegt hoch, und die Luft ist sehr bewegt. Wer hier entspannt fliegt, kann die Thermik lesen, bevor er hineinfliegt, und hat genug Reserven, um auf einen Klapper ruhig zu reagieren.'] },
      { anim3d: 'thermik-3', h: 'Wolken, Kern und Basis', cap: 'Drehen mit dem Finger, Zeitlupe für heikle Momente.' },
      { h: 'Thermik lesen auf hohem Niveau', list: [
        'Wolken: Ein junger Cumulus mit scharfen Rändern trägt, ein ausfransender zerfällt. Fliege zu den wachsenden.',
        'Hausbärte: An vielen Orten lösen die Bärte immer an den gleichen Stellen aus. Frag Einheimische.',
        'Konvergenzen: Wo zwei Winde zusammentreffen, zum Beispiel Talwind und Hangwind, steigt die Luft auf einer Linie. Das ergibt lange Steiglinien.',
        'Schattenwurf: Wolkenschatten kühlen den Boden ab. Die Thermik dort lässt nach einigen Minuten nach.'] },
      { h: 'Mentale Seite', list: [
        'Plane Pausen und trinke genug. Konzentration lässt nach etwa zwei Stunden spürbar nach.',
        'Entscheide vor dem Start, wann du landest: bei welchem Wind, welcher Wolkenentwicklung, welcher Uhrzeit.',
        'Fliege nicht, wenn du gestresst, müde oder in Eile bist.'] },
      { warn: { h: 'Gefahren an starken Tagen', list: [
        'Überentwicklung: An starken Tagen kann es schon am frühen Nachmittag Gewitter geben.',
        'Wolkensaugen nahe der Basis: rechtzeitig abfliegen oder abbauen.',
        'Staubteufel und starker Talwind am Landeplatz am Nachmittag.'] } },
      { tip: { h: 'So hilft dir AFC', list: [
        'Die Thermiksäulen in 3D und die Satellitenwolken zeigen dir, wo es heute arbeitet.',
        'Vergleiche nach dem Flug Prognose und eigenes Steigen im Flugbuch.'] } }
    ],
    quiz: [
      { id: 'th3-cumulus', topic: 'cloud', q: 'Welcher Cumulus trägt eher?', opts: ['Ein junger mit scharfen Rändern', 'Ein ausfransender', 'Einer im Zerfall mit Schatten darunter'], why: 'Junge, wachsende Wolken haben aktive Thermik darunter.' },
      { id: 'th3-konvergenz', topic: 'thermal', q: 'Was ist eine Konvergenz?', opts: ['Eine Linie, wo zwei Winde zusammentreffen und die Luft steigt', 'Ein Gebiet mit absinkender Luft', 'Eine Föhnwolke'], why: 'Zusammentreffende Luftmassen weichen nach oben aus.' },
      { id: 'th3-pause', topic: 'safety', q: 'Ab wann lässt die Konzentration im Flug spürbar nach?', opts: ['Nach etwa zwei Stunden', 'Nach zehn Minuten', 'Nie'], why: 'Darum Pausen planen und genug trinken.' }
    ],
    src: [SRC.skills, ['DHV Wetterwissen: Talwind', 'https://www.dhv.de/media/jahre/2024/07_wetter/Wetterwissen/DHVmagazin_Artikel/Wind/10_2015_192_talwind.pdf']]
  },

  /* Thermik: Soaren */
  {
    id: 'soaren', sec: 'thermik', t: 'Soaren am Hang', lv: 1, diff: 2, risk: 3, min: 7,
    sum: 'Hangaufwind nutzen: Zonen, Achten, Vortritt, Lee',
    pre: 'Vorwärtsstart, Lee und Rotor.',
    blocks: [
      { h: 'Soaren am echten Hang', photos: [
        { file: 'soaren-torrey-pines.jpg', alt: 'Oranger Gleitschirm über einer Steilküste', cap: 'Soaren an einer Steilküste: Der Meerwind trifft auf die Klippe und wird nach oben gelenkt.', by: 'Pastelitodepapa', lic: 'CC BY-SA 3.0', licUrl: 'https://creativecommons.org/licenses/by-sa/3.0', src: 'https://commons.wikimedia.org/wiki/File:Paraglider_ridge_soaring_at_Torrey_Pines.jpg' },
        { file: 'soaren-gaash.jpg', alt: 'Mehrere Gleitschirme über einer roten Klippe am Meer', cap: 'Mehrere Piloten im gleichen Aufwindband: Hier gelten die Vortrittsregeln am Hang.', by: 'Alon', lic: 'CC BY 3.0', licUrl: 'https://creativecommons.org/licenses/by/3.0', src: 'https://commons.wikimedia.org/wiki/File:Ridge_Soaring_in_Ga%27ash.JPG' }] },
      { h: 'Fliegen im Hangaufwind', p: [
        'Bläst Wind gegen einen Hang, muss die Luft darüber ausweichen und steigt. Dieses dynamische Steigen funktioniert auch ohne Sonne, sogar abends. Du kannst darin aber höchstens wenig über die Hangkante steigen.',
        'Es trägt, wenn das Steigen grösser ist als dein geringstes Sinken, also etwa 1 bis 1,2 m/s. Ein flacher Hang braucht mehr Wind als ein steiler.'] },
      { fig: 'soaren', h: 'Fünf Zonen am Hang', cap: 'Schema bei gleichmässigem Wind von links.', legend: [
        'Stau am Hangfuss: schwaches Steigen, wenig Platz.',
        'Kurz vor der Krete auf der Luvseite: hier steigt es am besten. Hier wird gesoart.',
        'Über und neben der Krete: die Luft wird beschleunigt (Düse). Du kommst schwer gegen den Wind zurück.',
        'Hinter der Krete: Lee mit Rotor. Nicht hineinfliegen.',
        'Weiter hinten: sinkende Luft.'] },
      { h: 'So soarst du', list: [
        'Immer vom Hang weg drehen. Am Hang fliegst du Achten, keine Kreise.',
        'Leicht angebremst fliegen und so lange in einer Richtung bleiben, wie es steigt.',
        'Oft trägt es 30 m vom Hang entfernt besser als ganz nahe.',
        'Vor jeder Wende schauen: Ist frei, wohin ich drehe?'] },
      { h: 'Vortritt am Hang', list: [
        'Wer den Hang rechts von sich hat, hat Vortritt. Der andere weicht aus.',
        'Wer überholt, hat keinen Vortritt. Überholt wird rechts, mit genug Abstand.',
        'Am Hang nur kreisen, wenn du allein bist.',
        'Begegnung: Beide weichen nach rechts aus.'] },
      { h: 'Typische Fehler', list: [
        'Gegen den Hang drehen.',
        'Das Steigband seitlich verlassen und in die Düse oder das Lee geraten.',
        'Umdrehen ohne zu schauen.',
        'Weitersoaren, obwohl es langweilig wird. Dann sinkt die Aufmerksamkeit: Hör auf, solange es Spass macht.'] },
      { warn: { h: 'Soaren mit Wind hat Grenzen', list: [
        'Nur so viel Wind, dass du jederzeit gut vorwärtskommst. Nimmt er zu, frühzeitig vom Hang weg und landen.',
        'Nie über die Krete ins Lee abtreiben. Ist das Lee zu überfliegen, dann nur mit viel Höhe.',
        'Nie an einer Krete soaren ohne funktionierenden Beschleuniger.',
        'Start im Lee nur, wenn auf der Krete weniger als etwa 15 km/h wehen.'] } },
      { tip: { h: 'So nutzt du AFC dafür', list: [
        'Der Score pro Startplatz unterscheidet Thermik- und Soaringtage. Bei Wind zeigt die Karte, auf welcher Seite das Lee liegt.'] } }
    ],
    quiz: [
      { id: 'so-drehen', topic: 'launch', q: 'In welche Richtung drehst du beim Soaren?', opts: ['Immer vom Hang weg', 'Immer zum Hang hin', 'Egal'], why: 'Wer zum Hang dreht, wird vom Wind gegen den Hang versetzt.' },
      { id: 'so-vortritt', topic: 'rules', q: 'Zwei Piloten begegnen sich am Hang. Wer hat Vortritt?', opts: ['Wer den Hang rechts hat', 'Wer schneller fliegt', 'Wer höher ist'], why: 'Der Pilot mit dem Hang rechts kann nicht nach rechts ausweichen. Darum hat er Vortritt.' },
      { id: 'so-zone', topic: 'wind', q: 'Wo steigt es beim Soaren meistens am besten?', opts: ['Auf der Luvseite kurz vor der Krete', 'Direkt hinter der Krete', 'Am Hangfuss'], why: 'Dort wird die Luft am stärksten nach oben gelenkt. Hinter der Krete liegt das Lee.' }
    ],
    src: [SRC.ausweich, SRC.dhvBasics, SRC.chill]
  },

  /* ---------------------------------------------------------------- Strecke */
  {
    id: 'strecke-1', sec: 'strecke', t: 'Strecke Einstieg', lv: 2, diff: 3, risk: 3, min: 7,
    sum: 'Erste Talquerung, Landeplätze unterwegs, Planung mit AFC',
    pre: 'Du zentrierst Thermik sicher, landest präzise auch auf unbekannten Feldern und kennst die Lufträume deiner Region.',
    blocks: [
      { h: 'Der erste Schritt weg vom Hausberg', p: [
        'Streckenfliegen beginnt nicht mit 100 km, sondern mit dem ersten Sprung zum Nachbarberg. Wichtig ist, dass du jederzeit einen sicheren Landeplatz im Gleitbereich hast. Dann ist jeder Kilometer ein Gewinn und kein Risiko.'] },
      { anim3d: 'strecke-1', h: 'Eine Talquerung', cap: 'Drehen mit dem Finger, Zeitlupe für heikle Momente. Im Zeitraffer, der Schirm ist vergrössert gezeichnet.' },
      { h: 'Planung am Vortag', steps: [
        ['Wetter.', 'Thermik, Basis, Wind in der Höhe, Gewitterrisiko. Ein guter Einsteigertag hat wenig Wind und eine hohe Basis.'],
        ['Route.', 'Eine einfache Linie entlang von Kreten, mit Landefeldern unterwegs. Erst später Talquerungen.'],
        ['Luftraum.', 'Wo beginnen die Lufträume über der Route? DABS am Flugtag prüfen.'],
        ['Rückweg.', 'Wie kommst du mit Zug, Bus oder Autostopp zurück? Fahrplan im Handy.']] },
      { h: 'Im Flug', list: [
        'Abfliegen erst mit guter Höhe, möglichst nahe an der Basis.',
        'Immer ein Landefeld im Gleitbereich. Rechne vorsichtig: mit Gegenwind und Sinken kommst du weniger weit.',
        'Talquerung: an der breitesten Stelle mit viel Höhe, dort, wo drüben die nächste Thermik zu erwarten ist.',
        'Lieber früh und sicher landen als tief über ungeeignetem Gelände kämpfen.'] },
      { warn: { h: 'Typische Fallen', list: [
        'Zu tief über einen Wald oder ein Tal ohne Landemöglichkeit fliegen.',
        'Gegenwind unterschätzen: Der Rückweg zum Landeplatz geht dann nicht mehr.',
        'Lufträume und Wildschutzgebiete übersehen.'] } },
      { tip: { h: 'So hilft dir AFC', list: [
        'Die Route auf der Karte zeigt Höhenprofil und Lufträume zwischen A und B.',
        'Der Wochenblick zeigt, welcher Tag sich für einen ersten Streckenflug eignet.'] } }
    ],
    quiz: [
      { id: 'xc1-landefeld', topic: 'xc', q: 'Was brauchst du auf einer Strecke jederzeit?', opts: ['Ein Landefeld im Gleitbereich', 'Mindestens 3000 m Höhe', 'Funkkontakt zum Startplatz'], why: 'Dann ist jeder Kilometer ein Gewinn und kein Risiko.' },
      { id: 'xc1-tal', topic: 'xc', q: 'Wo querst du ein Tal am besten?', opts: ['Mit viel Höhe, dort wo drüben Thermik zu erwarten ist', 'Tief, damit du schneller bist', 'Mit Rückenwind über den See'], why: 'Mit Höhe kommst du sicher an und findest drüben Anschluss.' },
      { id: 'xc1-gegenwind', topic: 'wind', q: 'Warum ist Gegenwind auf der Strecke heikel?', opts: ['Du kommst weniger weit und der Landeplatz kann unerreichbar werden', 'Er macht die Thermik stärker', 'Er ist nicht heikel'], why: 'Gegenwind verkürzt deinen Gleitweg.' }
    ],
    src: [SRC.skills, ['SHV: Luftraumbroschüre 2026', 'https://www.shv-fsvl.ch/fileadmin/files/redakteure/0_Bilder/Sicherheit/Luftraum/Luftraumbroschu__re_DE-FR_2026_web.pdf']]
  },
  {
    id: 'strecke-2', sec: 'strecke', t: 'Strecke Intermediate', lv: 3, diff: 3, risk: 3, min: 7,
    sum: 'Gleiten, Beschleuniger, Sollfahrt, Entscheidungen',
    pre: 'Erste Streckenflüge, sicher mit dem Beschleuniger, Sicherheitstraining.',
    blocks: [
      { h: 'Gleiten ist die halbe Strecke', p: [
        'Auf langen Strecken verbringst du mehr Zeit im Gleiten als im Steigen. Wie weit du kommst, hängt davon ab, wo du gleitest und wie schnell.'] },
      { anim3d: 'strecke-2', h: 'Gleiten unter der Wolkenstrasse', cap: 'Drehen mit dem Finger, Zeitlupe für heikle Momente. Im Zeitraffer, der Schirm ist vergrössert gezeichnet.' },
      { h: 'Die wichtigsten Regeln', list: [
        'Im Sinken und im Gegenwind schneller fliegen, mit Beschleuniger. So bleibst du kürzer in schlechter Luft.',
        'In steigender Luft und im Rückenwind langsamer fliegen.',
        'Nur Bärte annehmen, die besser sind als dein Durchschnitt, wenn du hoch bist. Tief nimmst du alles, was trägt.',
        'Auf Linien fliegen: Kreten, Wolkenstrassen, Konvergenzen. Dort trägt es auch im Gleiten.'] },
      { h: 'Beschleuniger sicher nutzen', list: [
        'Beschleunigt reagiert der Schirm heftiger auf Klapper. Bei Turbulenz Fuss vom Beschleuniger nehmen und aktiv fliegen.',
        'Nie beschleunigt nahe am Gelände oder tief in Bodennähe.',
        'Den Beschleuniger zuerst in ruhiger Luft üben.'] },
      { warn: { h: 'Die gefährlichste Entscheidung', list: [
        'Weiterfliegen, obwohl das Wetter kippt: wachsende Wolken, zunehmender Wind, Föhnzeichen. Auf Strecke merkt man es oft spät.',
        'Aufgeben ist eine Entscheidung, kein Versagen.'] } },
      { tip: { h: 'So hilft dir AFC', list: [
        'Die Skyways und die Thermik aus vielen Flügen auf der Karte zeigen bewährte Linien.',
        'Im 3D-Replay vergleichst du deine Flüge mit denen deiner Kollegen.'] } }
    ],
    quiz: [
      { id: 'xc2-sinken', topic: 'xc', q: 'Du gleitest durch starkes Sinken. Was tust du?', opts: ['Schneller fliegen, beschleunigen', 'Langsamer fliegen', 'Kreisen'], why: 'So bleibst du kürzer in der sinkenden Luft.' },
      { id: 'xc2-turbulenz', topic: 'gust', q: 'Beschleunigt in Turbulenz: Was ist richtig?', opts: ['Fuss vom Beschleuniger, aktiv fliegen', 'Voll beschleunigen', 'Hände ganz hoch'], why: 'Beschleunigt klappt der Schirm heftiger.' },
      { id: 'xc2-aufgeben', topic: 'xc', q: 'Unterwegs wachsen die Wolken stark. Was ist die beste Entscheidung?', opts: ['Landen', 'Schnell weiter zum Ziel', 'Unter die Wolke fliegen'], why: 'Kippt das Wetter, ist Landen die einzige sichere Wahl.' }
    ],
    src: [SRC.skills, SRC.dhvBasics]
  },
  {
    id: 'strecke-3', sec: 'strecke', t: 'Strecke Profi', lv: 4, diff: 4, risk: 4, min: 6,
    sum: 'Dreiecke, Taktik, lange Tage, Entscheidungen unter Druck',
    pre: 'Viele Streckenflüge über mehrere Saisons, ein Schirm passend zu deinen Flugstunden, regelmässiges Sicherheitstraining.',
    blocks: [
      { h: 'Grosse Flüge planen', list: [
        'FAI-Dreieck: Jeder Schenkel ist mindestens 28 % der ganzen Strecke lang. Das zwingt dich, auch gegen den Wind zu fliegen.',
        'Startzeit nach dem Wetter, nicht nach Gewohnheit: an den besten Tagen früh los, um das ganze Thermikfenster zu nutzen.',
        'Schlüsselstellen der Route kennen: Talquerungen, Lufträume, Orte ohne Landemöglichkeit.'] },
      { anim3d: 'strecke-3', h: 'Ein FAI-Dreieck von oben', cap: 'Drehen mit dem Finger, Zeitlupe für heikle Momente. Im Zeitraffer, der Schirm ist stark vergrössert gezeichnet.' },
      { h: 'Taktik', list: [
        'Die Route an den Tagesverlauf anpassen: morgens an den Osthängen, nachmittags auf der Westseite.',
        'Gegen den Wind in den stärksten Stunden fliegen, mit dem Wind am Abend nach Hause.',
        'Mit anderen fliegen: Mehrere Piloten finden die Thermik schneller als einer.'] },
      { warn: { h: 'Druck macht Fehler', list: [
        'Wettkampf, Rekordjagd und Ranglisten verleiten zu Entscheidungen, die du sonst nicht treffen würdest.',
        'Müdigkeit nach vielen Stunden: Die meisten Fehler passieren am Ende des Tages, bei der Landung.',
        'Entscheide vor dem Start, was dich zum Abbrechen bringt, und halte dich daran.'] } },
      { tip: { h: 'So hilft dir AFC', list: [
        'Der Wochenblick und die Ensemble-Varianten zeigen, wie sicher die Prognose für einen grossen Tag ist.'] } }
    ],
    quiz: [
      { id: 'xc3-fai', topic: 'xc', q: 'Was gilt beim FAI-Dreieck?', opts: ['Jeder Schenkel mindestens 28 % der Strecke', 'Alle Schenkel gleich lang', 'Nur zwei Wendepunkte'], why: 'Das ist die Definition des FAI-Dreiecks.' },
      { id: 'xc3-abend', topic: 'xc', q: 'Wann passieren auf langen Flügen viele Fehler?', opts: ['Am Ende des Tages, bei der Landung', 'Beim ersten Bart', 'In der Mittagspause'], why: 'Müdigkeit wirkt sich am Ende am stärksten aus.' },
      { id: 'xc3-druck', topic: 'xc', q: 'Wie gehst du mit Rekorddruck um?', opts: ['Abbruchkriterien vor dem Start festlegen und einhalten', 'Immer weiterfliegen', 'Nur auf die Rangliste schauen'], why: 'Klare Kriterien schützen vor Entscheidungen unter Druck.' }
    ],
    src: [SRC.skills]
  },


  {
    id: 'hike-fly', sec: 'strecke', t: 'Hike and Fly im Hochgebirge', lv: 3, diff: 4, risk: 4, min: 7,
    sum: 'Dünne Luft, Schneestart, Wind, Gelände und Wildruhe',
    pre: 'Strecke Einstieg, Föhn erkennen, Wind und Böen richtig lesen.',
    blocks: [
      { h: 'Start im Hochgebirge', photos: [
        { file: 'hike-eigertour.jpg', alt: 'Piloten starten von einer steilen Bergwiese in Wolkenfetzen', cap: 'Start an einem Hike-and-Fly-Wettkampf im Berner Oberland: steiles Gelände, Wolken, schnell wechselnde Bedingungen.', by: 'Isabellamori1510', lic: 'CC BY-SA 4.0', licUrl: 'https://creativecommons.org/licenses/by-sa/4.0', src: 'https://commons.wikimedia.org/wiki/File:Eigertour_2020_last_flight.jpg' }] },
      { h: 'Was oben anders ist', list: [
        'Die Luft ist dünner. Der Schirm braucht mehr Geschwindigkeit, um zu fliegen: Auf 4000 m etwa 10 Prozent mehr als auf Meereshöhe. Du musst beim Start länger und schneller laufen.',
        'Es ist kälter und windiger. Der Höhenwind ist oben voll zu spüren, ohne den Schutz der Täler.',
        'Startplätze sind oft steil, klein, felsig oder verschneit. Ein Fehlstart hat schwere Folgen.',
        'Thermik ist im Hochgebirge oft stark und ruppig, besonders in der Nähe von Felswänden.'] },
      { h: 'Planen', steps: [
        ['Wetter.', 'Sehr wenig Wind auf Gipfelhöhe, keine Föhntendenz, keine Gewitter. Im Hochgebirge kippt das Wetter schneller.'],
        ['Gleitweg.', 'Rechne vorsichtig mit einer Gleitzahl von etwa 5 und plane Landemöglichkeiten im Voraus.'],
        ['Zeit.', 'Früh starten. Am Mittag werden Wind und Thermik am Gipfel oft zu stark. Plane Reserve für Aufstieg und Wartezeit.'],
        ['Gelände.', 'Lufträume, Wildruhezonen und Schutzgebiete prüfen. Im Winter und Frühling sind viele Gebiete geschützt.'],
        ['Alpine Gefahren.', 'Der Aufstieg ist Bergsteigen: Lawinen, Gletscherspalten, Steinschlag, Wetter. Das Können dafür braucht es zusätzlich zum Fliegen.']] },
      { h: 'Start auf Schnee', list: [
        'Ausrüstung so auslegen, dass nichts wegrutschen kann. Leinen frei von Schnee und Eis.',
        'Gute Schuhe und, je nach Gelände, Steigeisen und Pickel für den Weg zum Start.',
        'Auf hartem Schnee oder Eis kann man beim Anlaufen ausrutschen. Im Zweifel einen anderen Startplatz suchen.'] },
      { warn: { h: 'Ehrlich mit sich sein', list: [
        'Hochalpine Flüge sind nichts für frische Piloten. Sie verlangen sicheres Starten auf schwierigem Gelände, gute Wetterkenntnis und alpine Erfahrung.',
        'Nach einem anstrengenden Aufstieg bist du müde. Müdigkeit ist eine der häufigsten Ursachen für schlechte Entscheide und Startfehler.',
        'Kein Start ist auch ein Abstieg zu Fuss. Plane diesen Fall mit ein.'] } },
      { tip: { h: 'So nutzt du AFC dafür', list: [
        'Die Karte zeigt Wildschutzgebiete und Lufträume. Der Höhenwind im Entscheid zeigt, ob der Gipfel heute ruhig ist.'] } }
    ],
    quiz: [
      { id: 'hf-luft', topic: 'launch', q: 'Was ist beim Start auf 4000 m anders?', opts: ['Du musst schneller und länger laufen', 'Der Schirm hebt viel früher ab', 'Nichts'], why: 'In dünner Luft braucht der Schirm mehr Geschwindigkeit für den gleichen Auftrieb.' },
      { id: 'hf-zeit', topic: 'xc', q: 'Wann startest du im Hochgebirge am besten?', opts: ['Früh, bevor Wind und Thermik zu stark werden', 'Am frühen Nachmittag', 'Wenn die ersten Gewitter da sind'], why: 'Am Gipfel nehmen Wind und Thermik im Lauf des Tages zu.' },
      { id: 'hf-gleit', topic: 'xc', q: 'Mit welcher Gleitzahl planst du im Hochgebirge vorsichtig?', opts: ['Etwa 5', 'Etwa 12', 'Die Zahl auf dem Datenblatt'], why: 'Wind, Sinken und Turbulenz verschlechtern die Gleitzahl stark.' }
    ],
    src: [['SHV: Handout Hängegleiter und Wildtiere', 'https://www.shv-fsvl.ch/fileadmin/files/redakteure/Allgemein/Umwelt/Wildschutz/Handout_HGundWildtiere_D.pdf'], SRC.dhvBasics, SRC.chill]
  },

  /* ---------------------------------------------------------------- Start und Landung */
  {
    id: 'start-vorwaerts', sec: 'startlandung', t: 'Vorwärtsstart', lv: 1, diff: 2, risk: 3, min: 6,
    sum: 'Startcheck, Aufziehen, Kontrollblick, Abbruch',
    pre: 'Du bist in der Ausbildung oder hast sie abgeschlossen. Neue Startplätze zuerst mit Fluglehrer oder Einheimischen.',
    blocks: [
      { h: 'Vor jedem Start: der Startcheck', steps: [
        ['Ausrüstung.', 'Helm zu, alle Gurte geschlossen, besonders die Beingurte. Retter-Griff sitzt, Splint drin.'],
        ['Kappe.', 'Schirm offen und bogenförmig ausgelegt, Eintrittskante frei.'],
        ['Leinen.', 'Alle Leinen frei, keine Leine unter der Kappe oder um einen Stein.'],
        ['Wind.', 'Richtung und Stärke passen, keine Böen, kein Rückenwind.'],
        ['Luftraum.', 'Vor dir und über dir frei, niemand im Startbereich.']] },
      { h: 'Der Start in vier Phasen', steps: [
        ['Aufziehen.', 'A-Gurte in der Hand, Oberkörper nach vorne, gleichmässig losgehen. Die Arme folgen dem Schirm, nicht reissen.'],
        ['Kontrollieren.', 'Wenn der Schirm über dir ist: Kontrollblick nach oben. Ist er ganz offen, über dir und sind die Leinen frei? Hängt er auf eine Seite, unter ihn laufen.'],
        ['Entscheiden.', 'Nur wenn alles stimmt, geht es weiter. Sonst abbrechen.'],
        ['Beschleunigen.', 'Kräftig weiterlaufen, bis du abhebst. Erst danach ins Gurtzeug setzen.']] },
      { anim3d: 'start', h: 'So sieht der Vorwärtsstart aus', cap: 'Drehen mit dem Finger, Zeitlupe für das Aufziehen. Schirm und Pilot sind ein eigenes Modell, kein Foto.' },
      { warn: { h: 'Abbrechen ist immer erlaubt', list: [
        'Abbrechen, wenn der Schirm nicht sauber offen ist, eine Leine hängt oder du nicht unter dem Schirm bist.',
        'Offene Beingurte gehören zu den gefährlichsten Fehlern. Darum vor jedem Start der Check, auch wenn es eilt.',
        'Nie im Lee starten und nie mit Rückenwind.'] } },
      { tip: { h: 'Tipps', list: [
        'Übe Aufziehen und Kontrollieren am Übungshang oder auf einer Wiese. Bodenhandling macht jeden Start sicherer.',
        'Lass dich von anderen nicht drängen. Wer hinter dir wartet, kann warten.'] } }
    ],
    quiz: [
      { id: 'sv-beingurte', topic: 'launch', q: 'Was gehört zum Startcheck bei der Ausrüstung unbedingt dazu?', opts: ['Beingurte geschlossen', 'Vario eingeschaltet', 'Handy auf lautlos'], why: 'Offene Beingurte gehören zu den gefährlichsten Fehlern beim Start.' },
      { id: 'sv-kontrolle', topic: 'launch', q: 'Beim Kontrollblick siehst du eine verhängte Leine. Was tust du?', opts: ['Abbrechen', 'Weiterlaufen, sie löst sich in der Luft', 'Schneller laufen'], why: 'Nur starten, wenn der Schirm ganz offen und frei ist.' },
      { id: 'sv-hinsetzen', topic: 'launch', q: 'Wann setzt du dich ins Gurtzeug?', opts: ['Erst wenn du abgehoben hast', 'Sobald der Schirm über dir ist', 'Schon beim Aufziehen'], why: 'Wer zu früh absitzt, kann zurück auf den Boden fallen.' }
    ],
    src: [SRC.skills, SRC.dhvBasics]
  },
  {
    id: 'start-rueckwaerts', sec: 'startlandung', t: 'Rückwärtsstart', lv: 1, diff: 3, risk: 3, min: 6,
    sum: 'Wann, Kreuzen, Ausdrehen',
    pre: 'Du beherrschst den Vorwärtsstart und hast den Rückwärtsstart mit einem Fluglehrer geübt.',
    blocks: [
      { h: 'Wann rückwärts?', p: [
        'Bei etwas Wind ist der Rückwärtsstart meist die bessere Wahl. Du siehst den Schirm beim Aufziehen die ganze Zeit, kannst ihn kontrollieren und hast mehr Zeit für den Abbruch. Bei Nullwind ist der Vorwärtsstart einfacher.'] },
      { anim3d: 'start-rueckwaerts', h: 'So sieht der Rückwärtsstart aus', cap: 'Drehen mit dem Finger, Zeitlupe für heikle Momente.' },
      { h: 'So geht er', steps: [
        ['Einhängen.', 'Gesicht zum Schirm, die Tragegurte gekreuzt. Wie du kreuzt, bestimmt, auf welche Seite du später ausdrehst. Das lernst du in der Schule, und du machst es immer gleich.'],
        ['Aufziehen.', 'Mit den A-Gurten und einem Schritt Richtung Schirm aufziehen. Bei mehr Wind dosiert, damit er dich nicht mitzieht.'],
        ['Kontrollieren.', 'Schirm über dir stabilisieren, Kappe und Leinen prüfen.'],
        ['Ausdrehen.', 'Auf die richtige Seite ausdrehen, die Bremsen bleiben in der Hand, und loslaufen.']] },
      { warn: { h: 'Typische Gefahren', list: [
        'Auf die falsche Seite ausdrehen: Die Tragegurte bleiben verdreht, und du kannst nicht richtig steuern. Dann abbrechen.',
        'Bei starkem Wind hebt dich der Schirm schon beim Aufziehen aus. Starte nur in Wind, den du sicher beherrschst.',
        'Nach dem Ausdrehen den Schirm nicht aus den Augen verlieren und nicht zu früh hinsetzen.'] } },
      { tip: { h: 'Tipps', list: [
        'Bodenhandling bei leichtem Wind ist das beste Training für den Rückwärtsstart.',
        'Lege dir eine feste Reihenfolge zurecht und sprich sie dir am Start im Kopf vor.'] } }
    ],
    quiz: [
      { id: 'sr-wann', topic: 'launch', q: 'Wann ist der Rückwärtsstart meist die bessere Wahl?', opts: ['Bei etwas Wind', 'Bei Nullwind', 'Bei Rückenwind'], why: 'Bei Wind siehst und kontrollierst du den Schirm beim Aufziehen besser.' },
      { id: 'sr-falsch', topic: 'launch', q: 'Du hast auf die falsche Seite ausgedreht, die Gurte sind verdreht. Was tust du?', opts: ['Abbrechen', 'Trotzdem starten', 'In der Luft korrigieren'], why: 'Mit verdrehten Tragegurten kannst du nicht richtig steuern.' },
      { id: 'sr-wind', topic: 'gust', q: 'Starker, böiger Wind am Start. Was ist richtig?', opts: ['Nur starten, wenn du solchen Wind sicher beherrschst, sonst warten', 'Rückwärts starten geht immer', 'Mit Schwung aufziehen'], why: 'Starker Wind kann dich schon beim Aufziehen aushebeln oder mitziehen.' }
    ],
    src: [SRC.skills, SRC.dhvBasics]
  },
  {
    id: 'landevolte', sec: 'startlandung', t: 'Landevolte', lv: 1, diff: 2, risk: 3, min: 7,
    sum: 'Positionsraum, Gegenanflug, Queranflug, Endanflug',
    pre: 'Du bist in der Ausbildung oder hast sie abgeschlossen.',
    blocks: [
      { h: 'Warum eine Volte?', p: [
        'Die Volte ist ein fester Ablauf für die Landung. Alle fliegen gleich, darum weiss jeder, was der andere als Nächstes tut. Und du kannst Höhe und Wind sauber einteilen. Viele Landeplätze haben eine Tafel mit der vorgeschriebenen Volte: Halte dich daran.'] },
      { anim3d: 'landevolte', h: 'Die Volte von oben bis zum Aufsetzen', cap: 'Drehen mit dem Finger, Zeitlupe für heikle Momente. Weit weg ist der Schirm vergrössert gezeichnet.' },
      { h: 'Die Teile der Volte', steps: [
        ['Positionsraum.', 'Über dem Rand des Landeplatzes, auf der Seite, die in der Tafel steht, baust du Höhe ab: mit Achten, nicht mit engen Kreisen über dem Feld. Hier schaust du auf Windsack und andere Piloten.'],
        ['Gegenanflug.', 'Mit dem Wind am Landefeld entlang. Hier entscheidest du, wann du eindrehst.'],
        ['Queranflug.', 'Quer zum Wind. Hier korrigierst du die Höhe: früher oder später eindrehen.'],
        ['Endanflug.', 'Gegen den Wind, gerade und mit Fahrt. Hände eher oben, nicht in die Bremsen hängen.'],
        ['Abfangen.', 'Kurz über dem Boden die Bremsen zügig und ganz durchziehen und auf den Füssen landen. Weiterlaufen, wenn nötig.']] },
      { fig: 'volte', h: 'Der richtige Moment zum Eindrehen', cap: 'Liegt der Landepunkt im Gegenanflug etwa 45 Grad schräg hinter dir, drehst du in den Queranflug.' },
      { h: 'Grobeinteilung nach Wind', list: [
        'Wenig Wind: Volte ohne Achten, die Grösse anpassen. Der typische Fehler ist Überschiessen.',
        'Mässiger bis starker Wind: Achten auf der Linie des Queranflugs, je mehr Wind, desto näher am Landepunkt. Der typische Fehler ist zu kurz.',
        'Sehr starker Wind: Wenige Meter vor dem Landepunkt auf der Windseite stehen bleiben und gerade hinunter. Die letzten 10 m über Boden bläst es meist schwächer.',
        'Den Wind schätzt du an deiner Vorwärtsfahrt über einem Punkt am Boden, nicht nur am Windsack.'] },
      { h: 'Feineinteilung: peilen', list: [
        'Schau auf den Landepunkt. Wandert er in deinem Blickfeld nach unten, bist du zu hoch: mehr Höhe abbauen. Wandert er nach oben, bist du zu tief: weniger bremsen, Weg abkürzen.',
        'Aufrecht sitzen bringt mehr Widerstand und etwas mehr Sinken. Du fliegst dorthin, wo du hinschaust.',
        'Im Zweifel lieber zu hoch und eine Acht mehr als ein tiefer Abbaukreis.'] },
      { h: 'Wenn es Rückenwind sein muss', list: [
        'Im Notfall, etwa bei starkem Talwind hinter einem Hindernis, ist ein langes freies Feld mit Rückenwind besser als ein kurzes im Lee.',
        'Ohne Pendeln anfliegen, schnell, und erst etwa einen Meter über dem Boden ganz durchziehen. Bei viel Rückenwind Beine hoch und auf den Protektor.'] },
      { warn: { h: 'Die häufigsten Landefehler', list: [
        'Tiefe Kurven kurz vor dem Boden. Der Schirm pendelt, und du schlägst seitlich auf.',
        'Zu langsam im Endanflug, mit halb gezogenen Bremsen. Der Schirm kann abreissen.',
        'Landen mit Rückenwind oder hinter Hindernissen im Lee.',
        'Sitzend landen: Steh im Endanflug rechtzeitig auf und lande auf den Füssen.'] } },
      { tip: { h: 'Regeln und Tipps', list: [
        'Wer tiefer ist, hat Vortritt. Mach den Landeplatz nach der Landung sofort frei.',
        'Bei viel Wind am Nachmittag: Endanflug kürzer und mit mehr Höhe planen, nicht zu weit nach hinten fliegen.'] } }
    ],
    quiz: [
      { id: 'lv-reihe', topic: 'landing', q: 'In welcher Reihenfolge fliegst du die Volte?', opts: ['Positionsraum, Gegenanflug, Queranflug, Endanflug', 'Endanflug, Queranflug, Gegenanflug', 'Queranflug, Positionsraum, Endanflug'], why: 'So teilst du Höhe und Wind sauber ein, und alle fliegen gleich.' },
      { id: 'lv-vortritt', topic: 'landing', q: 'Zwei Piloten im Anflug. Wer hat Vortritt?', opts: ['Wer tiefer ist', 'Wer schneller ist', 'Wer zuerst gestartet ist'], why: 'Beim Landen hat der Tiefere Vortritt.' },
      { id: 'lv-kurve', topic: 'landing', q: 'Was ist kurz vor dem Boden gefährlich?', opts: ['Eine tiefe Kurve', 'Ein gerader Endanflug gegen den Wind', 'Hände oben mit Fahrt'], why: 'In tiefen Kurven pendelt der Schirm, und du schlägst seitlich auf.' }
    ],
    src: [SRC.peilung, SRC.skills, SRC.dhvBasics, ['DHV: Ausweichregeln', 'https://www.dhv.de/media/seiten/02_fliegen/Rechtsgrundlagen_Ausbildung/DHV-Ausweichregeln-A2-2022.pdf']]
  },
  {
    id: 'aussenlandung', sec: 'startlandung', t: 'Aussenlandung', lv: 2, diff: 3, risk: 3, min: 6,
    sum: 'Feld früh wählen, Kabel suchen, Wind lesen',
    pre: 'Du landest auf dem offiziellen Landeplatz sicher und fliegst die Volte sauber.',
    blocks: [
      { h: 'Früh entscheiden', p: [
        'Eine Aussenlandung ist kein Notfall, wenn du sie früh planst. Gefährlich wird sie, wenn du zu lange hoffst und dann tief über unbekanntem Gelände ein Feld suchst. Lege dir schon in guter Höhe ein Feld zurecht und eine Höhe, bei der du dich festlegst.'] },
      { anim3d: 'aussenlandung', h: 'Ein Feld wählen und landen', cap: 'Drehen mit dem Finger, Zeitlupe für heikle Momente. Weit weg ist der Schirm vergrössert gezeichnet.' },
      { h: 'So wählst du das Feld', list: [
        'Gross, eben und frei. Lieber ein grosses Feld etwas weiter weg als ein kleines nahe.',
        'Suche nach Masten. Wo Masten stehen, hängen Kabel, auch wenn du sie nicht siehst. Viele Kabel sind auf keiner Karte.',
        'Nur auf gemähten Wiesen landen, nicht im hohen Gras, im Getreide oder bei Tieren.',
        'Wind lesen: Rauch, Fahnen, Wellen auf Wasser, Bewegung im Gras oder in den Bäumen, die Drift deines Schirms.'] },
      { h: 'So landest du', steps: [
        ['Anschauen.', 'Mit Höhe einmal über das Feld fliegen und Hindernisse suchen.'],
        ['Volte.', 'Eine normale Volte fliegen, auch ohne Tafel.'],
        ['Endanflug.', 'Gegen den Wind, gerade, mit Fahrt. Nicht hinter Bäumen oder Häusern im Lee.'],
        ['Danach.', 'Schirm zusammenlegen, ohne die Wiese zu zertrampeln. Bei Schaden oder Fragen den Bauern ansprechen.']] },
      { warn: { h: 'Gefahren', list: [
        'Kabel und Seile: die grösste Gefahr bei Aussenlandungen.',
        'Zu tief zu lange warten: Dann bleibt keine Wahl mehr.',
        'Rotoren hinter Waldrändern und Hecken bei Wind.'] } },
      { tip: { h: 'So hilft dir AFC', list: [
        'Die Karte zeigt Kabel und Seilbahnen des BAZL. Das sind aber nur meldepflichtige Hindernisse ab etwa 25 m über Grund: kleine Seile fehlen.',
        'Schau dir vor einem Streckenflug die möglichen Landefelder auf dem Luftbild an.'] } }
    ],
    quiz: [
      { id: 'al-mast', topic: 'landing', q: 'Am Rand des Feldes stehen Masten. Was bedeutet das?', opts: ['Dort hängen wahrscheinlich Kabel', 'Nichts, Masten sind harmlos', 'Gute Thermik'], why: 'Wo Masten stehen, hängen Kabel. Viele sind auf keiner Karte.' },
      { id: 'al-feld', topic: 'landing', q: 'Welches Feld wählst du?', opts: ['Eine grosse, gemähte Wiese', 'Ein Getreidefeld nahe der Strasse', 'Eine kleine Wiese zwischen Bäumen'], why: 'Gross, eben, frei und gemäht ist sicher und schont die Bauern.' },
      { id: 'al-wann', topic: 'landing', q: 'Wann legst du dich auf ein Landefeld fest?', opts: ['Früh, in guter Höhe', 'Erst knapp über dem Boden', 'Erst wenn das Vario sinkt'], why: 'Früh planen lässt dir Zeit, Hindernisse zu erkennen.' }
    ],
    src: [['SHV: Handout Hängegleiter und Wildtiere', 'https://www.shv-fsvl.ch/fileadmin/files/redakteure/Allgemein/Umwelt/Wildschutz/Handout_HGundWildtiere_D.pdf'], SRC.skills]
  },
  {
    id: 'toplanding', sec: 'startlandung', t: 'Toplanding', lv: 2, diff: 3, risk: 3, min: 5,
    sum: 'Anflug, Lee hinter der Kante, Abbruch planen',
    pre: 'Du landest sicher, fliegst präzise und kennst Lee und Rotor.',
    blocks: [
      { h: 'Worum es geht', p: [
        'Beim Toplanding landest du oben am Startplatz oder auf einer Krete. Das spart den Abstieg, ist aber anspruchsvoll: Der Wind ist an der Kante stärker und wird dahinter schnell turbulent.'] },
      { anim3d: 'toplanding', h: 'So sieht ein Toplanding aus', cap: 'Drehen mit dem Finger, Zeitlupe für heikle Momente.' },
      { h: 'So gehst du vor', steps: [
        ['Anschauen.', 'Vorher den Landeplatz oben anschauen: Hindernisse, Leute, Schirme am Boden.'],
        ['Anflug gegen den Wind.', 'Mit genug Höhe und Fahrt über die Kante. Je weiter hinter der Kante, desto eher kommt Lee.'],
        ['Landen.', 'Kurz abfangen, sofort den Schirm kontrollieren und herunterholen, damit er dich nicht zurück in die Luft zieht.'],
        ['Abbruch.', 'Passt der Anflug nicht, rechtzeitig wieder über die Kante hinaus ins Freie fliegen und neu anfliegen oder unten landen.']] },
      { warn: { h: 'Wann du nicht toplandest', list: [
        'Bei starkem oder böigem Wind. Hinter der Kante bilden sich Rotoren.',
        'Wenn viele Leute oder Schirme am Startplatz sind. Nimm Rücksicht auf die Startenden.',
        'Wenn du nicht sicher bist. Unten landen ist nie falsch.'] } },
      { tip: { h: 'Tipps', list: [
        'Übe Toplandungen zuerst an einem breiten, flachen Rücken bei schwachem Wind.',
        'Sprich dich mit den Startenden ab.'] } }
    ],
    quiz: [
      { id: 'tl-lee', topic: 'landing', q: 'Wo wird es beim Toplanding turbulent?', opts: ['Weiter hinter der Kante', 'Vor der Kante im Aufwind', 'Nirgends'], why: 'Hinter der Kante fällt der Wind ab, dort bilden sich Lee und Rotoren.' },
      { id: 'tl-wind', topic: 'gust', q: 'Starker, böiger Wind. Toplanden?', opts: ['Nein, unten landen', 'Ja, das geht dann besonders gut', 'Ja, aber rückwärts'], why: 'Bei starkem Wind bilden sich Rotoren hinter der Kante.' },
      { id: 'tl-abbruch', topic: 'landing', q: 'Der Anflug passt nicht. Was tust du?', opts: ['Über die Kante hinaus ins Freie fliegen und neu planen', 'Trotzdem landen', 'Eine enge Kurve über dem Gelände fliegen'], why: 'Ein geplanter Abbruch ist Teil jedes Toplandings.' }
    ],
    src: [['DHV Wetterwissen: Luftströmungen erkennen', 'https://www.dhv.de/media/jahre/2024/07_wetter/Wetterwissen/DHVmagazin_Artikel/Grundlagen/10_2013_179_luftroemungen_erkennen.pdf'], SRC.skills]
  },

  /* ---------------------------------------------------------------- Sicherheit */
  {
    id: 'klapper', sec: 'sicherheit', t: 'Klapper und aktives Fliegen', lv: 1, diff: 3, risk: 4, min: 7,
    sum: 'Früh erkennen, Richtung halten, öffnen',
    pre: 'Du fliegst selbständig. Klapper selbst auslösen übst du nur im Sicherheitstraining über Wasser.',
    blocks: [
      { h: 'Aktiv fliegen heisst vorbeugen', p: [
        'Die meisten Klapper kündigen sich an: Der Druck in einer Bremse wird plötzlich weniger. Wer den Druck in beiden Bremsen ruhig und gleichmässig hält, spürt das und kann früh reagieren. Das nennt man aktives Fliegen.'] },
      { anim3d: 'klapper', h: 'Klapper und Reaktion', cap: 'Drehen mit dem Finger, Zeitlupe für heikle Momente. Zum Verstehen. Wie du genau reagierst, übst du im Sicherheitstraining.' },
      { h: 'So fliegst du aktiv', list: [
        'Bremsen leicht angezogen, etwa so, dass du den Schirm spürst. Nicht mit ganz oben gestreckten Armen durch Turbulenz fliegen.',
        'Wird der Druck auf einer Seite weniger: auf dieser Seite kurz und entschlossen nachbremsen, dann wieder freigeben.',
        'Nickt der Schirm vor: anbremsen. Nickt er zurück: freigeben. So bleibt er über dir.',
        'Nicht übertreiben: Zu viel Bremse macht den Schirm langsam, und er kann abreissen.'] },
      { h: 'Wenn es trotzdem klappt', steps: [
        ['Richtung halten.', 'Gewicht auf die offene Seite verlagern und die offene Seite dosiert anbremsen. Weg vom Hang und von anderen Piloten.'],
        ['Nicht überbremsen.', 'Die offene Seite trägt jetzt allein. Zu viel Bremse kann sie zum Abreissen bringen.'],
        ['Öffnen.', 'Meist öffnet der Schirm von selbst. Sonst auf der geklappten Seite mit einem langen, ruhigen Zug pumpen.'],
        ['Frontklapper.', 'Der Schirm öffnet meist von selbst. Beim Wiederöffnen schiesst er vor: kurz und symmetrisch anbremsen.']] },
      { warn: { h: 'Wann du den Notschirm ziehst', list: [
        'Wenn der Schirm sich nicht kontrollieren lässt und du rasch an Höhe verlierst, zum Beispiel bei einem Verhänger, der eine schnelle Drehung auslöst.',
        'Wenn du tief über dem Gelände bist und keine Zeit mehr zum Lösen hast. Nicht zu lange warten.'] } },
      { tip: { h: 'Tipps', list: [
        'Im Sicherheitstraining lernst du, wie dein Schirm auf Klapper reagiert. Danach fliegst du in Thermik viel ruhiger.',
        'Fliege einen Schirm, der zu deinen Flugstunden passt. Höhere Klassen klappen dynamischer.'] } }
    ],
    quiz: [
      { id: 'kl-druck', topic: 'safety', q: 'Der Druck in der rechten Bremse wird plötzlich weniger. Was tust du?', opts: ['Rechts kurz und entschlossen nachbremsen', 'Beide Hände ganz hochnehmen', 'Links stark bremsen'], why: 'Druckverlust kündigt einen Klapper an. Nachbremsen auf dieser Seite hält den Schirm offen.' },
      { id: 'kl-richtung', topic: 'safety', q: 'Der linke Flügel klappt ein. Was ist das Wichtigste?', opts: ['Richtung halten: Gewicht nach rechts, rechts dosiert bremsen', 'Sofort links pumpen, egal wohin der Schirm dreht', 'Beide Bremsen voll durchziehen'], why: 'Zuerst Richtung halten, weg vom Hang. Öffnen kommt danach.' },
      { id: 'kl-ueber', topic: 'safety', q: 'Was passiert, wenn du die offene Seite zu stark bremst?', opts: ['Sie kann abreissen', 'Der Schirm steigt', 'Der Klapper öffnet schneller'], why: 'Die offene Seite trägt allein. Zu viel Bremse führt zum Strömungsabriss.' }
    ],
    src: [SRC.skills, SRC.dhvBasics, SRC.siku]
  },
  {
    id: 'stall', sec: 'sicherheit', t: 'Strömungsabriss und Trudeln', lv: 2, diff: 4, risk: 5, min: 7,
    sum: 'Grenzen spüren, Sackflug erkennen, nie ohne Kurs üben',
    pre: 'Du fliegst selbständig. Den Strömungsabriss selbst übst du nur im Sicherheitstraining über Wasser.',
    blocks: [
      { warn: { h: 'Nicht selbst ausprobieren', list: [
        'Strömungsabriss, Trudeln und Full Stall gehören ins Sicherheitstraining über Wasser, mit Fluglehrer, Funk und Rettungsboot.',
        'Hier lernst du, die Anzeichen zu erkennen, damit es dir gar nicht erst passiert.'] } },
      { anim3d: 'stall', h: 'Sackflug und Trudeln', cap: 'Drehen mit dem Finger, Zeitlupe für heikle Momente. Zum Verstehen, nicht zum Nachmachen.' },
      { h: 'Was dabei passiert', p: [
        'Ein Schirm fliegt nur, solange Luft sauber über das Profil strömt. Wird er zu langsam, reisst die Strömung ab. Je nachdem, wie das passiert, fällt der Schirm in einen Sackflug, er trudelt auf einer Seite weg oder er reisst ganz ab.'] },
      { h: 'Die drei Formen', list: [
        'Sackflug: Der Schirm ist offen, fliegt aber kaum vorwärts und sinkt senkrecht. Es wird leise, der Fahrtwind fehlt. Gefahr besteht bei nassem oder altem Schirm, nach einem B-Stall oder bei zu viel Bremse.',
        'Trudeln (Negativdrehung): Eine Seite wird zu stark gebremst, sie reisst ab und fliegt rückwärts, der Schirm dreht schnell um die eigene Achse.',
        'Full Stall: Beide Bremsen ganz gezogen. Die Kappe reisst ab und fällt hinter dich. Das Ausleiten ist anspruchsvoll.'] },
      { h: 'Was du im Notfall tust', steps: [
        ['Sackflug.', 'Hände ganz hoch. Hilft das nicht, die A-Gurte leicht nach vorne drücken oder den Beschleuniger treten. Nie in Bodennähe anbremsen.'],
        ['Trudeln.', 'Sofort die Bremsen freigeben. Der Schirm schiesst danach vor: dieses Vorschiessen dosiert abfangen.'],
        ['Kein Erfolg.', 'Wenn der Schirm nicht wieder fliegt und die Höhe knapp wird: Notschirm.']] },
      { tip: { h: 'So beugst du vor', list: [
        'Nicht bei Regen fliegen. Ein nasser Schirm fällt leichter in den Sackflug.',
        'Langsam fliegen nur mit Gefühl. Wer den Bremsdruck spürt, merkt, wenn er an die Grenze kommt.',
        'Schirm regelmässig prüfen lassen. Ein poröses Tuch macht den Sackflug wahrscheinlicher.'] } }
    ],
    quiz: [
      { id: 'st-sack', topic: 'safety', q: 'Es wird plötzlich leise, du sinkst senkrecht, der Schirm ist offen. Was ist das?', opts: ['Ein Sackflug', 'Gute Thermik', 'Ein Frontklapper'], why: 'Im Sackflug fehlt die Vorwärtsfahrt. Erste Massnahme: Hände hoch.' },
      { id: 'st-trudeln', topic: 'safety', q: 'Der Schirm beginnt nach zu viel Bremse auf einer Seite schnell zu drehen. Was tust du sofort?', opts: ['Bremsen freigeben', 'Noch mehr bremsen', 'Ohren anlegen'], why: 'Trudeln endet, wenn die Strömung wieder anliegt. Darum sofort freigeben und das Vorschiessen abfangen.' },
      { id: 'st-regen', topic: 'safety', q: 'Warum soll man nicht bei Regen fliegen?', opts: ['Ein nasser Schirm fällt leichter in den Sackflug', 'Weil das Vario nass wird', 'Weil es verboten ist'], why: 'Nässe verändert das Profil und das Gewicht der Kappe.' }
    ],
    src: [SRC.siku, SRC.sikuWeisung, SRC.dhvBasics]
  },
  {
    id: 'abstieg', sec: 'sicherheit', t: 'Abstiegshilfen', lv: 2, diff: 3, risk: 4, min: 7,
    sum: 'Ohren, B-Stall, Steilspirale sauber ausleiten',
    pre: 'Du fliegst selbständig. Abstiegshilfen lernst du zuerst mit Fluglehrer, die Steilspirale im Sicherheitstraining.',
    blocks: [
      { h: 'Wozu?', p: [
        'Manchmal musst du schnell hinunter: Ein Gewitter wächst, du wirst in eine Wolke gesaugt, oder der Wind nimmt zu. Dann braucht es eine Abstiegshilfe, die du sicher beherrschst. Übe sie vorher in ruhiger Luft mit genug Höhe, nicht erst im Notfall.'] },
      { anim3d: 'abstieg', h: 'Ohren, B-Stall und Spirale', cap: 'Drehen mit dem Finger, Zeitlupe für heikle Momente.' },
      { h: 'Die drei Abstiegshilfen', list: [
        'Ohren anlegen: Die äusseren A-Leinen einklappen. Der Schirm sinkt mehr und fliegt weiter vorwärts. Mit Beschleuniger kombiniert kommst du auch gegen Wind weg. Die einfachste und ruhigste Abstiegshilfe.',
        'B-Stall: Beide B-Gurte herunterziehen. Der Schirm sinkt senkrecht ohne Vorwärtsfahrt. Bei manchen Schirmen nicht empfohlen, und beim Ausleiten droht ein Sackflug. Lies das Handbuch deines Schirms.',
        'Steilspirale: Die stärkste Abstiegshilfe, Sinken über 10 m/s möglich, mit hohen Fliehkräften. Manche Schirme bleiben in der Spirale, bis du sie aktiv ausleitest.'] },
      { h: 'Steilspirale sauber ausleiten', note: 'Die Steilspirale lernst du im Sicherheitstraining. Hier das Prinzip.', steps: [
        ['Langsam einleiten.', 'Innere Bremse schrittweise und Gewicht nach innen.'],
        ['Kontrolliert drehen.', 'Nicht zu schnell steiler werden. Fliehkraft und Schwindel nehmen schnell zu.'],
        ['Ausleiten.', 'Gewicht zur Mitte oder nach aussen, innere Bremse langsam freigeben, mehrere Runden lang. Nicht abrupt, sonst schiesst der Schirm hoch und klappt.'],
        ['Bleibt er drin.', 'Gewicht nach aussen und die äussere Bremse dosiert ziehen, bis er ausleitet.']] },
      { warn: { h: 'Gefahren', list: [
        'In der Steilspirale können Schwindel bis zur Bewusstlosigkeit und ein stabiler Spiralsturz auftreten. Darum nur nach Training und mit viel Höhe.',
        'Nach dem B-Stall die Gurte zügig und symmetrisch freigeben. Fliegt der Schirm danach nicht vorwärts: Sackflug, Hände hoch.',
        'Mit angelegten Ohren nicht stark anbremsen: Der Schirm ist dabei langsamer und näher an der Grenze.'] } },
      { tip: { h: 'Tipps', list: [
        'Übe die Ohren bei jedem zweiten Flug für ein paar Sekunden, dann sitzen sie im Notfall.',
        'Die beste Abstiegshilfe ist eine frühe Entscheidung: Wer früh landet, braucht keine.'] } }
    ],
    quiz: [
      { id: 'ab-ohren', topic: 'safety', q: 'Welche Abstiegshilfe ist die einfachste und ruhigste?', opts: ['Ohren anlegen', 'Steilspirale', 'B-Stall'], why: 'Mit Ohren bleibt der Schirm stabil und fliegt weiter vorwärts.' },
      { id: 'ab-spirale', topic: 'safety', q: 'Wie leitest du eine Steilspirale aus?', opts: ['Langsam, über mehrere Runden', 'Mit einem Ruck alle Bremsen los', 'Mit beiden Bremsen voll gezogen'], why: 'Abruptes Ausleiten lässt den Schirm hochschiessen und klappen.' },
      { id: 'ab-bstall', topic: 'safety', q: 'Nach dem B-Stall fliegt der Schirm nicht vorwärts. Was ist es und was tust du?', opts: ['Sackflug: Hände hoch', 'Gute Thermik: weiterfliegen', 'Frontklapper: pumpen'], why: 'Beim Ausleiten des B-Stalls droht ein Sackflug.' }
    ],
    src: [SRC.sikuWeisung, SRC.siku, SRC.dhvBasics]
  },
  {
    id: 'notschirm', sec: 'sicherheit', t: 'Notschirm', lv: 1, diff: 2, risk: 5, min: 7,
    sum: 'Wann ziehen, wie werfen, wie landen, wie pflegen',
    pre: 'Keine. Jede Pilotin und jeder Pilot muss das können.',
    blocks: [
      { warn: { h: 'Lieber einmal zu früh als zu spät', list: [
        'Der Notschirm braucht Höhe, bis er offen ist. Wer zu lange wartet, verliert diese Höhe.',
        'Ziehe ihn bei einer Kollision, bei einem Schirm, der sich nicht kontrollieren lässt, oder wenn du tief über dem Gelände in Not bist.'] } },
      { anim3d: 'notschirm', h: 'Der Retterwurf', cap: 'Drehen mit dem Finger, Zeitlupe für heikle Momente. Vom Griff bis zur Landung.' },
      { h: 'So geht der Wurf', steps: [
        ['Schauen.', 'Zum Griff schauen. Im Stress findet die Hand ihn sonst nicht.'],
        ['Greifen und ziehen.', 'Griff fest packen und den Container mit einer klaren Bewegung öffnen.'],
        ['Werfen.', 'Kräftig in den freien Luftraum werfen, weg vom Schirm, und loslassen. Was dich rettet, musst du loslassen.'],
        ['Hauptschirm einholen.', 'Wenn der Retter offen ist: hintere Gurte kräftig und tief ziehen, damit der Hauptschirm nicht wieder fliegt und die beiden Schirme nicht gegeneinander arbeiten.'],
        ['Landen.', 'Aufrecht hängen, Füsse und Beine zusammen, Knie leicht gebeugt. Nie stehend landen, immer abrollen.']] },
      { h: 'Pflege und Übung', list: [
        'Lüften und neu packen: alle 6 Monate, spätestens alle 12 Monate, oder wie der Hersteller es vorschreibt.',
        'Den Retter von einer Fachperson auf dich und dein Gurtzeug abstimmen lassen: Der Griff muss gut erreichbar sein.',
        'Werfen üben: in der Turnhalle, beim Packkurs oder im Sicherheitstraining.',
        'Vor jedem Start den Griff und den Splint kontrollieren.'] },
      { tip: { h: 'So hilft dir AFC', list: [
        'Trage Retter und Packdatum im Flugbuch unter Ausrüstung ein. AFC erinnert dich, wenn das Packen fällig ist.'] } }
    ],
    quiz: [
      { id: 'ns-schauen', topic: 'safety', q: 'Was ist der erste Schritt beim Retterwurf?', opts: ['Zum Griff schauen', 'Schreien', 'Den Hauptschirm einholen'], why: 'Im Stress findet die Hand den Griff ohne Blick oft nicht.' },
      { id: 'ns-landen', topic: 'safety', q: 'Wie landest du am Notschirm?', opts: ['Füsse zusammen und abrollen', 'Stehend auf beiden Beinen', 'Sitzend im Gurtzeug'], why: 'Auch wenn das Sinken langsam scheint: immer abrollen.' },
      { id: 'ns-packen', topic: 'gear', q: 'Wie oft wird der Retter gelüftet und neu gepackt?', opts: ['Alle 6 Monate, spätestens alle 12 Monate', 'Alle 5 Jahre', 'Nur wenn er gebraucht wurde'], why: 'Das ist die verbreitete Empfehlung. Massgebend ist das Handbuch des Herstellers.' }
    ],
    src: [['DHV: Rettungsgerät', 'https://www.dhv.de/media/jahre/2024/02_fliegen/Lehrmaterial/Artikel/Geraetetechnik/Rettungsger%C3%A4te/2_2015_192_rettungsgeraet.pdf'], SRC.skills, SRC.siku]
  },
  {
    id: 'siv', sec: 'sicherheit', t: 'Sicherheitstraining', lv: 2, diff: 3, risk: 3, min: 5,
    sum: 'Was dich erwartet, wann es sich lohnt',
    pre: 'Du fliegst selbständig. Nicht brevetierte Piloten dürfen nur teilnehmen, wenn der Trainer auch Fluglehrer ist.',
    blocks: [
      { h: 'Was ein Sicherheitstraining ist', p: [
        'Im Sicherheitstraining fliegst du über einem See und lernst, wie dein Schirm in extremen Lagen reagiert. Ein Sicherheitstrainer SHV führt dich am Funk, ein Rettungsboot ist bereit, du trägst eine Schwimmweste. Die Übungen werden deinem Können angepasst und gehen vom Einfachen zum Schwierigen.'] },
      { anim3d: 'siv', h: 'So läuft ein Sicherheitstraining ab', cap: 'Drehen mit dem Finger, Zeitlupe für heikle Momente. Über Wasser, mit Boot und Funk.' },
      { h: 'Was du lernst', list: [
        'Die Steuergrenzen deines Schirms: wo der Strömungsabriss beginnt und wo das Trudeln.',
        'Kontrolliertes Ein- und Ausleiten des Full Stalls.',
        'Abstiegshilfen: Ohren, B-Stall, Steilspirale.',
        'Front- und Seitenklapper, auch beschleunigt.',
        'Starkes Pendeln um Längs- und Querachse: hohe Wingover und starkes Vorschiessen.',
        'In der Theorie: Verhänger, stabile Steilspirale, Retterwurf, Sitzposition, Funk und Wasserlandung.'] },
      { warn: { h: 'Was ein Training nicht ist', list: [
        'Ein Freipass für Manöver zu Hause. Was du im Training über Wasser fliegst, übst du nicht allein über Land.',
        'Eine einmalige Sache. Fähigkeiten gehen verloren, wenn du sie nicht auffrischst.'] } },
      { tip: { h: 'Gut zu wissen', list: [
        'Für den Biplace ist ein Sicherheitstraining Voraussetzung.',
        'Nimm deinen eigenen Schirm mit. Du lernst ja, wie genau dieser reagiert.',
        'Viele Trainer filmen die Flüge. Das Video zeigt dir mehr als jedes Gefühl.'] } }
    ],
    quiz: [
      { id: 'si-wo', topic: 'safety', q: 'Wo findet ein Sicherheitstraining statt?', opts: ['Über Wasser, mit Rettungsboot und Funk', 'Am Hausberg über der Wiese', 'Im Windkanal'], why: 'So ist es in der Weisung des SHV vorgeschrieben.' },
      { id: 'si-zuhause', topic: 'safety', q: 'Du hast im Training Full Stalls geflogen. Darfst du sie jetzt am Hausberg üben?', opts: ['Nein, nur über Wasser im Kurs', 'Ja, mit genug Höhe', 'Ja, wenn niemand zuschaut'], why: 'Extreme Manöver gehören über Wasser, mit Betreuung.' },
      { id: 'si-schirm', topic: 'gear', q: 'Welchen Schirm nimmst du ins Training mit?', opts: ['Deinen eigenen', 'Einen geliehenen EN-D', 'Egal'], why: 'Du willst lernen, wie dein eigener Schirm reagiert.' }
    ],
    src: [SRC.siku, SRC.sikuWeisung]
  },
  {
    id: 'baum-wasser', sec: 'sicherheit', t: 'Baum- und Wasserlandung', lv: 1, diff: 3, risk: 4, min: 5,
    sum: 'Ruhig bleiben, richtig sichern, Hilfe holen',
    pre: 'Keine. Hoffentlich brauchst du diese Seite nie.',
    blocks: [
      { h: 'Baumlandung', steps: [
        ['Anfliegen.', 'Wenn ein Baum unvermeidlich ist: gegen den Wind und langsam in die Krone fliegen, nicht seitlich an den Stamm.'],
        ['Schützen.', 'Beine zusammen, Gesicht mit den Armen schützen.'],
        ['Festhalten.', 'Im Baum sofort einen sicheren Halt suchen, am Stamm oder an einem dicken Ast.'],
        ['Warten.', 'Nicht ohne Sicherung hinunterklettern. Äste und Leinen können brechen. Hilfe rufen und warten.']] },
      { anim3d: 'baum-wasser', h: 'Baum- und Wasserlandung', cap: 'Drehen mit dem Finger, Zeitlupe für heikle Momente.' },
      { h: 'Wasserlandung', list: [
        'Früh einen Landeplatz an Land suchen. Fliegst du über einen See, plane genug Höhe für die Überquerung.',
        'Kommst du doch ins Wasser: weg vom Schirm und von den Leinen. Sie können dich unter Wasser ziehen und umwickeln.',
        'Wie du dich bei der Wasserlandung mit deinem Gurtzeug verhältst, gehört zur Theorie im Sicherheitstraining. Frage dort konkret nach.'] },
      { warn: { h: 'Hilfe holen', list: [
        'Rega: 1414. Europäischer Notruf: 112.',
        'Sag, wo du bist (Koordinaten aus dem Handy), ob du verletzt bist und dass du ein Gleitschirmpilot im Baum oder im Wasser bist.',
        'Halte dein Handy beim Fliegen griffbereit und geladen.'] } },
      { tip: { h: 'Tipps', list: [
        'Lass jemanden wissen, wo du fliegst und wann du zurück bist. Das steht auch in der Checkliste im Flugtag.',
        'Eine Rettungsschnur im Gurtzeug hilft beim Abseilen, wenn die Rettungskräfte es anleiten.'] } }
    ],
    quiz: [
      { id: 'bw-rega', topic: 'safety', q: 'Welche Nummer hat die Rega?', opts: ['1414', '117', '144'], why: 'Die Rega erreichst du unter 1414. Der europäische Notruf ist 112.' },
      { id: 'bw-baum', topic: 'safety', q: 'Du hängst im Baum. Was tust du?', opts: ['Sicheren Halt suchen, Hilfe rufen und warten', 'Sofort hinunterklettern', 'Den Schirm herunterreissen'], why: 'Äste und Leinen können brechen. Ohne Sicherung nicht klettern.' },
      { id: 'bw-wasser', topic: 'safety', q: 'Du bist im Wasser gelandet. Was ist am wichtigsten?', opts: ['Weg vom Schirm und von den Leinen', 'Den Schirm retten', 'Auf dem Schirm liegen bleiben'], why: 'Schirm und Leinen können dich umwickeln und unter Wasser ziehen.' }
    ],
    src: [SRC.sikuWeisung, SRC.skills]
  },

  /* ---------------------------------------------------------------- Mensch und Entscheidung */
  {
    id: 'wetter-check', sec: 'mensch', t: 'Wettercheck vor jedem Flug', lv: 1, diff: 2, risk: 4, min: 7,
    sum: '3-2-1-GO, drei Zeitpunkte, I’M SAFE und die klaren Nein-Gründe',
    pre: 'Keine. Diese Seite gehört vor jeden Flugtag.',
    blocks: [
      { h: 'Am Startplatz entscheidet sich der Tag', photos: [
        { file: 'check-startvorbereitung.jpg', alt: 'Piloten legen auf einer Wiese am Waldrand ihre Schirme aus', cap: 'Startvorbereitung: Der letzte Wettercheck passiert hier, mit Blick auf Windsack, Himmel und dich selbst.', by: 'Goodbye', lic: 'Public domain', licUrl: 'https://creativecommons.org/publicdomain/mark/1.0/', src: 'https://commons.wikimedia.org/wiki/File:Paragliding_launch_preparations.jpg' }] },
      { h: 'Die Grundfrage', p: [
        'Kann ich mit meinen Fähigkeiten bei diesen Verhältnissen mit Freude fliegen? Wenn du diese Frage nicht klar mit Ja beantworten kannst, ist die Antwort Nein.',
        'Ein guter Wettercheck ist kurz und immer gleich. So vergisst du nichts, auch wenn du dich auf den Flug freust.'] },
      { h: '3-2-1-GO: der Mindestcheck', steps: [
        ['3 Gefahren.', 'Gewitter: Bericht und Radar, keine Zellen in 50 km. Föhn: Druckdifferenz, Wind auf 2000 m in den Alpen, Messungen auf hohen Stationen. Kaltfront: Frontenkarte, kommt eine in der Flugzeit?'],
        ['2 Winde.', 'Höhenwind: Auf 2000 m und 3000 m nicht zu stark und nicht zunehmend. Talwind am Landeplatz: starke Thermik und mitschiebender Höhenwind sind die zwei Motoren, die ihn gefährlich machen.'],
        ['1 Luftraum.', 'DABS für den Tag, lokale Vereinbarungen und Infotafeln, Kabel und Hindernisse.'],
        ['GO.', 'Erst wenn alle Punkte geprüft sind und passen.']] },
      { h: 'Drei Zeitpunkte statt einem', list: [
        'Planung am Vorabend oder am Morgen: Wetterlage, Prognosen, Plan B und Plan C.',
        'Anreise und Bergfahrt: Stimmen Himmel und Messungen mit der Prognose überein?',
        'Vor Ort und im Flug: Wind am Start, Wolken, andere Piloten. Entspricht alles der Erwartung?',
        'An jedem Zeitpunkt entscheidest du neu: ausführen, Alternative oder abbrechen.'] },
      { h: 'Der Mensch gehört zum Wetter', p: [
        'Prüfe dich selbst mit I’M SAFE: Illness (krank?), Medication (Medikamente?), Stress, Alcohol, Fatigue (müde?), Emotion. Passt etwas nicht, ist ein kurzer, ruhiger Flug oder gar keiner die richtige Wahl.'] },
      { h: 'Klare Nein-Gründe für Einsteiger', list: [
        'Schlechtes Bauchgefühl, das nach 20 Minuten Warten nicht verschwindet.',
        'Schaumkronen auf den Seen, Rauschen in den Tannen, Bodenwind am Landeplatz über 30 km/h.',
        'Höhenwind auf 2000 m über 40 km/h, oder über 20 km/h, wenn der Start nahe an einer Krete im Lee liegen könnte.',
        'Gewitter im Umkreis von 50 km, eine Kaltfront im Anzug, Föhn.',
        'Talwind, der stark zunimmt. Staubteufel. Regen oder Schnee.',
        'Start im Nebel oder ein Flug, der durch eine Wolken- oder Nebeldecke führen würde.',
        'Starker Abwind am Start oder ein Schirm, der von hinten oder der Seite verweht wird.'] },
      { warn: { h: 'Je näher am Startplatz, desto schwieriger das Nein', list: [
        'Nach Anreise, Bergbahn und Aufstieg willst du fliegen. Darum: Abbruchkriterien vor der Abfahrt festlegen und Alternativen bereithalten.',
        'Zwei feste Entscheidungspunkte helfen: an der Talstation und am Startplatz. Frage jedes Mal: Entsprechen die Bedingungen meiner Erwartung?',
        'Mit der Bahn wieder hinunterfahren ist keine Niederlage, sondern gute Fliegerei.'] } },
      { tip: { h: 'So nutzt du AFC dafür', list: [
        'Der Entscheid fasst Föhn, Gewitter, Fronten, Höhenwind und Talwind für jeden Startplatz zusammen. Den Blick zum Himmel und auf dich selbst ersetzt er nicht.'] } }
    ],
    quiz: [
      { id: 'wc-321', topic: 'safety', q: 'Wofür stehen die 3 in «3-2-1-GO»?', opts: ['Gewitter, Föhn und Kaltfront', 'Drei Startversuche', 'Drei Stunden Flugzeit'], why: 'Die drei grossen Gefahren werden zuerst geprüft.' },
      { id: 'wc-bauch', topic: 'safety', q: 'Am Start hast du ein ungutes Gefühl, das nach 20 Minuten nicht weggeht. Was tust du?', opts: ['Nicht fliegen', 'Trotzdem starten, das Gefühl vergeht', 'Die anderen fragen und mitfliegen'], why: 'Ein anhaltend schlechtes Bauchgefühl ist ein klarer Nein-Grund.' },
      { id: 'wc-schaum', topic: 'wind', q: 'Auf dem See unten siehst du Schaumkronen. Was heisst das?', opts: ['Zu viel Wind: nicht fliegen oder bald landen', 'Gute Soaringbedingungen', 'Thermik am See'], why: 'Schaumkronen zeigen Wind, der für Gleitschirme zu stark ist.' }
    ],
    src: [SRC.shv3x3, SRC.unfall, SRC.chill]
  },
  {
    id: 'entscheiden', sec: 'mensch', t: 'Gut entscheiden', lv: 2, diff: 3, risk: 4, min: 7,
    sum: 'Ausführen, Alternative, Abbruch: strukturiert statt aus dem Bauch',
    pre: 'Wettercheck vor jedem Flug.',
    blocks: [
      { h: 'Der Moment vor dem Start', photos: [
        { file: 'entscheiden-aufziehen.jpg', alt: 'Pilot zieht einen roten Schirm auf einer Wiese auf', cap: 'Auch beim Aufziehen kannst du noch abbrechen. Ein Abbruch ist eine Entscheidung, kein Fehler.', by: 'Ahunt', lic: 'CC0', licUrl: 'https://creativecommons.org/publicdomain/zero/1.0/', src: 'https://commons.wikimedia.org/wiki/File:Wills_Wing_AT_123_paraglider.jpg' }] },
      { h: 'Unfälle beginnen oft am Boden', p: [
        'Viele Unfälle sind nicht die Folge eines Flugfehlers, sondern einer Entscheidung: an diesem Tag, an diesem Ort, zu dieser Zeit zu fliegen. Gute Entscheide kann man lernen wie eine Flugtechnik.'] },
      { h: 'Drei Möglichkeiten, immer', steps: [
        ['Ausführen.', 'Die Bedingungen passen zu Plan und Können.'],
        ['Alternative.', 'Anderer Startplatz, andere Tageszeit, ein kurzer Abgleiter statt Strecke.'],
        ['Abbruch.', 'Heute nicht. Die Berge stehen morgen auch noch.']] },
      { h: 'Ein Ablauf für schwierige Entscheide', list: [
        'Fakten sammeln: Was weiss ich sicher? Was nehme ich nur an?',
        'Möglichkeiten auflisten, auch die unbequemen.',
        'Risiken und Nutzen jeder Möglichkeit abwägen.',
        'Entscheiden und ausführen.',
        'Prüfen: Läuft es wie erwartet? Wenn nicht, neu entscheiden.',
        'Solche Abläufe gibt es in der Luftfahrt unter Namen wie FOR-DEC oder DECIDE. Wichtig ist nicht der Name, sondern dass du innehältst.'] },
      { h: 'Was hilft', list: [
        'Abbruchkriterien vor dem Start festlegen und einhalten, zum Beispiel: «Wenn die Böen am Start über 25 km/h liegen, fahre ich hinunter.»',
        'Bewusst Gegenargumente suchen: Was spricht gegen meinen Plan?',
        'Das Bauchgefühl ernst nehmen. Ein schlechtes Gefühl ist ein Warnsignal. Ein gutes Gefühl darfst du hinterfragen.',
        'Entscheide dürfen angepasst werden. Wer einmal Ja gesagt hat, darf später Nein sagen.',
        'Nach dem Flug kurz zurückschauen: Was hat mich überrascht? Was mache ich nächstes Mal gleich, was anders? Und über Beinahe-Unfälle reden.'] },
      { warn: { h: 'Typische Entscheidungsfehler', list: [
        'Ein fester Plan blendet alles aus, was nicht dazu passt.',
        '«Es ist ja letztes Mal auch gut gegangen.» Ein glücklicher Ausgang beweist nicht, dass der Entscheid gut war.',
        'Zeitdruck: die letzte Bahn, ein Termin, das Licht. Unter Druck werden Entscheide schlechter.'] } },
      { tip: { h: 'So nutzt du AFC dafür', list: [
        'Im Flugbuch kannst du nach jedem Flug festhalten, wie es war. Mit der Zeit siehst du, welche Entscheide gut waren.'] } }
    ],
    quiz: [
      { id: 'en-3a', topic: 'safety', q: 'Welche drei Möglichkeiten hast du bei jedem Entscheid?', opts: ['Ausführen, Alternative, Abbruch', 'Starten, warten, starten', 'Fliegen, fliegen, fliegen'], why: 'Wer die Alternative und den Abbruch immer mitdenkt, entscheidet freier.' },
      { id: 'en-kriterien', topic: 'safety', q: 'Wann legst du Abbruchkriterien fest?', opts: ['Vor dem Start, am besten schon zu Hause', 'Erst wenn es kritisch wird', 'Gar nicht, das hemmt'], why: 'Am Startplatz ist der Druck, zu fliegen, am grössten. Vorher entscheidest du klarer.' },
      { id: 'en-gluck', topic: 'safety', q: 'Ein Flug bei grenzwertigem Wind ist gut gegangen. Was heisst das?', opts: ['Nicht viel: Ein guter Ausgang beweist keinen guten Entscheid', 'Der Entscheid war sicher richtig', 'Nächstes Mal geht noch mehr'], why: 'Auch schlechte Entscheide gehen oft gut. Das macht sie gefährlich.' }
    ],
    src: [SRC.shv3x3, SRC.jes, SRC.chill]
  },
  {
    id: 'wahrnehmungsfallen', sec: 'mensch', t: 'Denkfallen und die Gruppe', lv: 2, diff: 3, risk: 4, min: 7,
    sum: 'Warum kluge Leute an schlechten Tagen fliegen',
    pre: 'Gut entscheiden.',
    blocks: [
      { h: 'Viele Schirme, ein Himmel', photos: [
        { file: 'fallen-viele-schirme.jpg', alt: 'Drei Gleitschirme über einem Alpental', cap: 'Wenn andere fliegen, fühlt es sich sicher an. Über deine Fähigkeiten und den Tag sagt das wenig.', by: 'Dietmar Rabich', lic: 'CC BY-SA 4.0', licUrl: 'https://creativecommons.org/licenses/by-sa/4.0', src: 'https://commons.wikimedia.org/wiki/File:Schenna_(IT),_Paraglider_am_Hirzer_--_2026_--_3679.jpg' }] },
      { h: 'Fallen, die jeder kennt', list: [
        'Vertrautheit: «Am Hausberg ist noch nie etwas passiert.» Bekanntes Gelände wirkt sicherer, als es ist.',
        'Festlegung: Der Plan steht, jede neue Information wird passend gemacht.',
        'Soziale Beeinflussung: «Die anderen starten auch.»',
        'Expertenaura: Ein erfahrener Pilot startet, also wird es schon gehen.',
        'Anerkennung: Fotos, Videos, Social Media, die Gruppe schaut zu.',
        'Seltene Gelegenheit: «Endlich ein freier Tag, das muss jetzt klappen.»',
        'Wunschdenken: Die Prognose wird so gelesen, wie man sie gerne hätte.',
        'Konkurrenz und Zeitdruck.'] },
      { h: 'Die Gruppe macht mutiger', p: [
        'In einer Gruppe entscheiden Menschen oft riskanter als allein. Jeder verlässt sich darauf, dass ein anderer schon Bedenken äussern würde. Niemand will der Erste sein, der Nein sagt. Und wenn einer startet, folgen die anderen, manchmal in die gleiche Gefahr.',
        'Hilfreich ist die Frage: Was würde ich tun, wenn ich allein hier stünde? Und eine Gruppenkultur, in der ein Nein willkommen ist.'] },
      { h: 'Fünf riskante Haltungen und ihr Gegenmittel', steps: [
        ['«Mir sagt niemand, was ich tun soll.»', 'Regeln und Ratschläge haben meistens einen guten Grund.'],
        ['«Schnell, jetzt!»', 'Nicht so schnell. Erst denken.'],
        ['«Mir passiert das nicht.»', 'Doch, es kann jedem passieren.'],
        ['«Ich schaff das.»', 'Unnötige Risiken sind dumm, nicht mutig.'],
        ['«Es nützt eh nichts.»', 'Ich kann etwas tun. Ich habe Einfluss.']] },
      { h: 'Wenn Zweifel aufkommen', list: [
        'Kurz anhalten und laut sagen, was dich stört. Oft denken andere dasselbe.',
        'Fähigkeiten aller ehrlich einschätzen: Passt der Tag zum Schwächsten in der Gruppe?',
        'Klare Rollen: Wer startet zuerst, wer entscheidet, wie wird kommuniziert?',
        'Druck abbauen: Ein Nein ist in der Gruppe immer erlaubt.'] },
      { warn: { h: 'Der Lemming-Effekt', list: [
        'Andere Piloten in der Luft sind kein Beweis für gute Bedingungen. Sie haben vielleicht andere Fähigkeiten, einen anderen Schirm oder einfach Glück.',
        'Je mehr Schirme am Himmel, desto sicherer fühlt es sich an. Das Wetter interessiert das nicht.'] } },
      { tip: { h: 'So nutzt du AFC dafür', list: [
        'In der Gruppe kannst du Pläne teilen und lesen, wie andere den Tag einschätzen. Den eigenen Entscheid ersetzt das nicht.'] } }
    ],
    quiz: [
      { id: 'wf-allein', topic: 'safety', q: 'Alle in deiner Gruppe wollen starten, du zweifelst. Welche Frage hilft?', opts: ['Was würde ich tun, wenn ich allein wäre?', 'Wer ist am erfahrensten?', 'Wer hat die beste Kamera dabei?'], why: 'In der Gruppe entscheiden wir oft riskanter als allein.' },
      { id: 'wf-andere', topic: 'safety', q: 'Viele Schirme sind in der Luft. Heisst das, die Bedingungen sind gut?', opts: ['Nein, das ist kein Beweis', 'Ja, sonst wären sie nicht oben', 'Ja, wenn es mehr als zehn sind'], why: 'Andere Piloten können andere Fähigkeiten haben oder einfach Glück.' },
      { id: 'wf-haltung', topic: 'safety', q: 'Was ist das Gegenmittel zu «Mir passiert das nicht»?', opts: ['Es kann jedem passieren', 'Schnell handeln', 'Regeln ignorieren'], why: 'Das Gefühl der Unverwundbarkeit ist eine der gefährlichsten Haltungen.' }
    ],
    src: [SRC.jes, SRC.shv3x3, SRC.chill]
  },
  {
    id: 'angst-stress', sec: 'mensch', t: 'Angst und Stress', lv: 2, diff: 2, risk: 3, min: 7,
    sum: 'Angst als Warnschild, das Stressfass, was im Flug hilft',
    pre: 'Keine.',
    blocks: [
      { h: 'Ruhige Tage geben Vertrauen', photos: [
        { file: 'angst-ruhiger-flug.jpg', alt: 'Oranger Gleitschirm vor tiefblauem Himmel', cap: 'Ein ruhiger Flug bei guten Bedingungen ist das beste Mittel nach einer Pause oder einem Schreck.', by: 'Dietmar Rabich', lic: 'CC BY-SA 4.0', licUrl: 'https://creativecommons.org/licenses/by-sa/4.0', src: 'https://commons.wikimedia.org/wiki/File:Schenna_(IT),_Paraglider_am_Hirzer_--_2026_--_3663.jpg' }] },
      { h: 'Angst ist ein Warnschild', p: [
        'Angst gehört zum Fliegen. Sie warnt vor echten Gefahren und macht vorsichtig. Ziel ist nicht, sie ganz loszuwerden, sondern mit ihr umgehen zu können.',
        'Schwierig wird Angst, wenn sie nach einem schlechten Erlebnis auch ohne reale Gefahr kommt. Wer dann das Fliegen meidet, verliert Übung, und mit weniger Übung wächst die Angst: ein Teufelskreis.'] },
      { h: 'Wie Angst wirkt', list: [
        'Im Körper: schneller Puls, verspannte Muskeln, flache Atmung.',
        'In den Gedanken: Katastrophenbilder, oft genährt von Unfallvideos.',
        'Im Verhalten: Vermeiden, verkrampftes Fliegen, Festhalten an den Tragegurten.',
        'Sehr hohe Anspannung führt zum Tunnelblick: Man sieht nur noch einen Teil der Lage und reagiert schlechter.'] },
      { h: 'Was im Moment hilft', steps: [
        ['Sehr angespannt.', 'Tief und langsam ausatmen. Den Blick bewusst lenken: Horizont, Landeplatz, nächstes Ziel. Muskeln kurz an- und entspannen. Das funktioniert nur, wenn du es vorher am Boden geübt hast.'],
        ['Mittel angespannt.', 'Gedanken stoppen und neu bewerten: Was ist wirklich gefährlich? Was ist nur ungewohnt?'],
        ['Wenig angespannt.', 'Jetzt kannst du analysieren und planen.']] },
      { h: 'Das Stressfass', p: [
        'Stell dir ein Fass vor. Alltag, Beruf, Familie und Freizeit füllen es schon ein Stück. Am Flugtag kommen dazu: Föhntendenz, ein neuer Schirm, Zuschauer, die letzte Bahn. Irgendwann reicht ein kleines Ereignis in der Luft, und das Fass läuft über. Dann macht auch ein guter Pilot Fehler, die ihm sonst nie passieren würden.',
        'Stress entsteht, wenn die Anforderungen grösser sind als deine Möglichkeiten. Darum: Ist das Fass schon voll, die Anforderungen klein halten.'] },
      { h: 'Langfristig weniger Angst', list: [
        'Wissen gibt Sicherheit: Wer Wetter, Gelände und Taktik versteht, erlebt weniger Überraschungen. Ungewissheit ist Daueralarm.',
        'Positive Erlebnisse sammeln statt Grenzerfahrungen. Schritt für Schritt steigern.',
        'Ein Sicherheitstraining kann helfen. Es kann Angst aber auch verstärken, wenn es zu früh oder zu viel ist. Sprich mit dem Fluglehrer darüber.',
        'Über Angst reden ist normal. Viele erfahrene Piloten kennen sie.'] },
      { warn: { h: 'Nie mit Mitteln gegen Angst fliegen', list: [
        'Alkohol und beruhigende Medikamente verlangsamen deine Reaktionen. Am Flugtag sind sie tabu.',
        'Wenn Angst den Flug dauerhaft verdirbt, eine Pause machen und mit einem Fluglehrer neu aufbauen.'] } },
      { tip: { h: 'So nutzt du AFC dafür', list: [
        'Der Score zeigt dir ruhige Tage. Wähle nach einer Pause oder einem schlechten Erlebnis bewusst solche Tage für den Wiedereinstieg.'] } }
    ],
    quiz: [
      { id: 'as-fass', topic: 'safety', q: 'Ein stressiger Tag im Büro, neuer Schirm, Föhntendenz. Was ist klug?', opts: ['Die Anforderungen klein halten oder nicht fliegen', 'Jetzt erst recht einen langen Flug', 'Mit einem Medikament beruhigen'], why: 'Das Stressfass ist schon voll. Ein kleines Ereignis kann es überlaufen lassen.' },
      { id: 'as-atem', topic: 'safety', q: 'Du bist in der Luft sehr angespannt. Was hilft zuerst?', opts: ['Langsam ausatmen und den Blick bewusst lenken', 'Die Tragegurte festhalten', 'Die Augen schliessen'], why: 'Atmung und Blick lösen den Tunnelblick. Analysieren kannst du erst danach.' },
      { id: 'as-meiden', topic: 'safety', q: 'Warum ist Vermeiden nach einem Schreck keine gute Lösung?', opts: ['Weil die Übung fehlt und die Angst wächst', 'Weil der Schirm sonst altert', 'Vermeiden ist immer gut'], why: 'Weniger Übung macht unsicherer. Besser in kleinen Schritten an ruhigen Tagen wieder einsteigen.' }
    ],
    src: [SRC.angst, SRC.dhvAngst, SRC.chill]
  },

  /* ---------------------------------------------------------------- Acro */
  {
    id: 'wingover', sec: 'acro', t: 'Wingover', lv: 2, diff: 3, risk: 4, min: 6,
    sum: 'Rollen, Pendel, Rhythmus',
    pre: 'Sicher in Thermik, Sicherheitstraining besucht. Hohe Wingover nur im Sicherheitstraining über Wasser.',
    blocks: [
      { warn: { h: 'Klein beginnen, hohe Wingover nur über Wasser', list: [
        'Kleine Wingover gehören zu den Fähigkeiten eines sicheren Thermikpiloten. Hohe Wingover mit grosser Schräglage lernst du im Sicherheitstraining über Wasser.',
        'Bei hohen Wingovern kann der äussere Flügel entlasten und gross einklappen. Darum nie in Gelände- oder Pilotennähe.'] } },
      { anim3d: 'wingover', h: 'Wingover über Wasser', cap: 'Drehen mit dem Finger, Zeitlupe für heikle Momente. Zum Verstehen. Gelernt wird nur im Kurs über Wasser.' },
      { h: 'Was ein Wingover ist', p: [
        'Der Schirm pendelt von einer Kurve in die Gegenkurve, immer etwas höher. Du baust Energie auf und nutzt sie im Rhythmus. Ein sauberer Wingover zeigt, dass du die Rollbewegung des Schirms im Griff hast.'] },
      { h: 'Wie er aufgebaut wird', note: 'Die Feinheiten zeigt dir der Fluglehrer.', steps: [
        ['Pendeln.', 'Mit Gewicht und Bremse leicht hin und her pendeln. Gefühl für den Rhythmus bekommen.'],
        ['Steigern.', 'Jede Seite etwas stärker, immer im Takt des Schirms.'],
        ['Äusseren Flügel stützen.', 'Oben im Pendel den äusseren Flügel mit der äusseren Bremse stützen, damit er nicht entlastet.'],
        ['Auspendeln.', 'Langsam kleiner werden lassen, nicht abrupt stoppen.']] },
      { h: 'Typische Fehler', list: [
        'Aus dem Takt geraten: Der Schirm schiesst vor oder kippt weg.',
        'Den äusseren Flügel nicht stützen: grosser Klapper oben im Pendel.',
        'Zu nah am Gelände üben.'] },
      { tip: { h: 'Tipps', list: [
        'Klein und sauber ist besser als hoch und unsauber.',
        'Lass dich filmen. Auf dem Video siehst du, wo der Rhythmus nicht stimmt.'] } }
    ],
    quiz: [
      { id: 'wo-hoch', topic: 'acro', q: 'Wo lernst du hohe Wingover?', opts: ['Im Sicherheitstraining über Wasser', 'Am Hausberg über der Landewiese', 'Über dem Startplatz'], why: 'Hohe Wingover können grosse Klapper auslösen.' },
      { id: 'wo-aussen', topic: 'acro', q: 'Was verhindert einen Klapper oben im Pendel?', opts: ['Den äusseren Flügel mit der Bremse stützen', 'Beide Hände hoch', 'Beschleuniger treten'], why: 'Oben entlastet der äussere Flügel. Stützen hält ihn offen.' },
      { id: 'wo-stopp', topic: 'acro', q: 'Wie beendest du die Wingover?', opts: ['Langsam auspendeln', 'Mit einem Ruck stoppen', 'In eine Steilspirale übergehen'], why: 'Abruptes Stoppen bringt den Schirm aus dem Gleichgewicht.' }
    ],
    src: [SRC.sikuWeisung, SRC.skills, SRC.trickmap]
  },
  {
    id: 'fullstall', sec: 'acro', t: 'Full Stall und Rückwärtsfliegen', lv: 3, diff: 4, risk: 5, min: 6,
    sum: 'Die Grundlage für jedes Acro',
    pre: 'Brevet, Sicherheitstraining mit Grundmanövern. Nur im Kurs über Wasser.',
    blocks: [
      { warn: ACRO_WARN },
      { anim3d: 'fullstall', h: 'Full Stall über Wasser', cap: 'Drehen mit dem Finger, Zeitlupe für heikle Momente. Zum Verstehen. Gelernt wird nur im Kurs über Wasser.' },
      { h: 'Was dabei passiert', p: [
        'Beim Full Stall ziehst du beide Bremsen ganz durch. Die Strömung reisst ab, die Kappe fällt hinter dich und bildet einen Ball. Hältst du die Bremsen ruhig, stabilisiert sie sich und fliegt langsam rückwärts: Das ist das Rückwärtsfliegen. Fast alle Acro-Manöver beginnen oder enden hier.'] },
      { h: 'Wie er im Kurs aufgebaut wird', note: 'Die genauen Bremswege und den Moment zum Ausleiten zeigt dir der Fluglehrer. Sie hängen vom Schirm ab.', steps: [
        ['Einleiten.', 'Beide Bremsen zügig und symmetrisch ganz durchziehen und halten.'],
        ['Stabilisieren.', 'Ruhig sitzen und die Bremsen ruhig halten, bis die Kappe über dir rückwärts fliegt.'],
        ['Ausleiten.', 'Symmetrisch und kontrolliert freigeben, wenn die Kappe über dir ist.'],
        ['Vorschiessen abfangen.', 'Der Schirm schiesst vor. Mit der richtigen Bremsmenge abfangen, nicht zu früh, nicht zu spät.']] },
      { h: 'Typische Fehler', list: [
        'Zu früh oder asymmetrisch ausleiten: Der Schirm schiesst weit vor, Frontklapper oder Verhänger sind möglich.',
        'Vorschiessen nicht abfangen: Die Kappe kann unter dich kommen.',
        'Halbherzig einleiten: Der Schirm fällt in einen unruhigen Zwischenzustand oder trudelt.'] },
      { tip: { h: 'Gut zu wissen', list: [
        'Wenn der Full Stall sauber sitzt, kann er dir auch helfen, einen schwierigen Verhänger zu lösen. Das gehört zum Kurs.'] } }
    ],
    quiz: [
      { id: 'fs-wo', topic: 'acro', q: 'Wo übst du den Full Stall?', opts: ['Nur im Kurs über Wasser', 'Am Hausberg mit viel Höhe', 'In ruhiger Abendluft über der Landewiese'], why: 'Fehler beim Ausleiten können zu Verhängern führen.' },
      { id: 'fs-aus', topic: 'acro', q: 'Wie wird der Full Stall ausgeleitet?', opts: ['Symmetrisch, wenn die Kappe über dir ist, dann Vorschiessen abfangen', 'Eine Seite zuerst', 'Mit einem Ruck beide Bremsen los, sonst nichts'], why: 'Symmetrisch ausleiten und das Vorschiessen abfangen sind die Schlüssel.' },
      { id: 'fs-basis', topic: 'acro', q: 'Warum ist der Full Stall so wichtig für Acro?', opts: ['Viele Manöver beginnen oder enden im Rückwärtsflug', 'Er macht den Schirm schneller', 'Er ist das einfachste Manöver'], why: 'Rückwärtsfliegen ist die Grundlage für Helikopter und mehr.' }
    ],
    src: [SRC.sikuWeisung, SRC.siku, SRC.trickmap]
  },
  {
    id: 'heli', sec: 'acro', t: 'Helikopter', lv: 3, diff: 4, risk: 5, min: 6,
    sum: 'Flache Drehung um die Hochachse',
    pre: 'Brevet, viele Flüge und Stunden, abgeschlossenes Sicherheitstraining. Full Stall, Rückwärtsfliegen und das Ausleiten einer Negativdrehung beherrschst du sicher. Notschirmwurf geübt.',
    blocks: [
      { warn: ACRO_WARN },
      { anim3d: 'heli', h: 'Der Helikopter in 3D', cap: 'Drehen mit dem Finger, Zeitlupe für heikle Momente. Zum Verstehen. Gelernt wird nur im Kurs über Wasser.' },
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
  {
    id: 'sat', sec: 'acro', t: 'SAT', lv: 3, diff: 4, risk: 5, min: 5,
    sum: 'Spirale um die eigene Achse',
    pre: 'Sicherheitstraining, sichere Steilspirale, Acro-Kurs mit Grundmanövern. Nur im Kurs über Wasser.',
    blocks: [
      { warn: ACRO_WARN },
      { anim3d: 'sat', h: 'Die SAT in 3D', cap: 'Drehen mit dem Finger, Zeitlupe für heikle Momente. Zum Verstehen. Gelernt wird nur im Kurs über Wasser.' },
      { h: 'Was die SAT ist', p: [
        'Bei der SAT dreht sich der Schirm um eine Achse zwischen dir und der Kappe. Ein Flügel fliegt dabei vorwärts, der andere rückwärts, und du schwingst seitlich mit. Sie ist der Einstieg in die rhythmischen Acro-Manöver und wird oft aus einer Spirale eingeleitet.'] },
      { h: 'Wie sie im Kurs aufgebaut wird', note: 'Die Steuerwege hängen stark vom Schirm ab und kommen vom Fluglehrer.', steps: [
        ['Grundlage.', 'Eine saubere, kontrollierte Spirale.'],
        ['Übergang.', 'Aus der Spirale wird die Drehachse unter Anleitung in die SAT verschoben.'],
        ['Halten.', 'Die Drehung mit Gewicht und Bremse stabil halten.'],
        ['Ausleiten.', 'Kontrolliert ausleiten und das Vorschiessen abfangen.']] },
      { h: 'Typische Fehler', list: [
        'Zu viel Bremse innen: Der Schirm kippt in eine Negativdrehung mit Twist.',
        'Unsauber ausgeleitet: starkes Vorschiessen, Klapper.',
        'Hohe Drehgeschwindigkeit und Fliehkräfte: Orientierung geht verloren.'] },
      { tip: { h: 'Gut zu wissen', list: [
        'Die Trickmap der Swiss Acro League zeigt, welche Manöver in welcher Reihenfolge sinnvoll sind.', 'Frage Hersteller und Fluglehrer, ob dein Schirm für die SAT geeignet ist.'] } }
    ],
    quiz: [
      { id: 'sat-was', topic: 'acro', q: 'Was macht der Schirm bei der SAT?', opts: ['Er dreht um eine Achse zwischen Pilot und Kappe', 'Er fliegt gerade rückwärts', 'Er klappt ganz ein'], why: 'Ein Flügel fliegt vorwärts, der andere rückwärts.' },
      { id: 'sat-vor', topic: 'acro', q: 'Was sollte vor der SAT sicher sitzen?', opts: ['Eine kontrollierte Spirale', 'Ein Toplanding', 'Ohren mit Beschleuniger'], why: 'Die SAT wird oft aus einer Spirale eingeleitet.' },
      { id: 'sat-fehler', topic: 'acro', q: 'Was droht bei zu viel innerer Bremse?', opts: ['Eine Negativdrehung mit Twist', 'Mehr Steigen', 'Nichts'], why: 'Zu viel Bremse lässt die innere Seite abreissen.' }
    ],
    src: [SRC.trickmap, SRC.siku]
  },
  {
    id: 'asy-spirale', sec: 'acro', t: 'Asymmetrische Spirale', lv: 4, diff: 5, risk: 5, min: 4,
    sum: 'Grosse Energie, hohe Lasten',
    pre: 'Sichere SAT und Helikopter, viele Acro-Kurstage. Nur im Kurs über Wasser.',
    blocks: [
      { warn: ACRO_WARN },
      { anim3d: 'asy-spirale', h: 'Die asymmetrische Spirale', cap: 'Drehen mit dem Finger, Zeitlupe für heikle Momente. Zum Verstehen. Nur für Profis im Kurs über Wasser.' },
      { h: 'Was sie ist', p: [
        'Die asymmetrische Spirale ist eine Spirale, in der der Schirm stark über dich hinaus pendelt. Sie baut sehr viel Energie auf und dient als Einstieg in Manöver wie das Tumbling. Die Lasten auf Körper und Material sind sehr hoch.'] },
      { h: 'Was du wissen musst', list: [
        'Grosse Fliehkräfte: Schwindel und Orientierungsverlust sind möglich.',
        'Der Schirm kann über dich hinaus kippen und in die Leinen fallen.',
        'Sie gehört zu den fortgeschrittenen Manövern der Trickmap und braucht einen Acro-Schirm und ein Acro-Gurtzeug, meist mit zwei Rettern.'] },
      { h: 'Typische Fehler', list: [
        'Zu wenig Erfahrung mit SAT und Spirale.',
        'Falsches Material.',
        'Zu wenig Höhe über dem Wasser.'] },
      { tip: { h: 'Der Weg dahin', list: [
        'Zuerst die Stufen der Trickmap der Reihe nach meistern: Sicherheitstraining, Helikopter-Grundlagen, Stylish, dann die höheren Stufen.'] } }
    ],
    quiz: [
      { id: 'asy-was', topic: 'acro', q: 'Wofür ist die asymmetrische Spirale typisch?', opts: ['Sie baut viel Energie auf, Einstieg ins Tumbling', 'Sie ist eine Abstiegshilfe für Anfänger', 'Sie ist eine Landetechnik'], why: 'Sie ist ein Profi-Manöver mit sehr hohen Lasten.' },
      { id: 'asy-material', topic: 'gear', q: 'Welches Material braucht es dafür?', opts: ['Acro-Schirm und Acro-Gurtzeug, meist mit zwei Rettern', 'Einen EN-A', 'Ein Leichtgurtzeug'], why: 'Die Lasten und das Risiko verlangen spezielles Material.' },
      { id: 'asy-wo', topic: 'acro', q: 'Wo wird sie geübt?', opts: ['Nur im Kurs über Wasser', 'Am Hausberg', 'In der Thermik'], why: 'Wie alle Acro-Manöver.' }
    ],
    src: [SRC.trickmap, SRC.siku]
  },
  {
    id: 'tumbling', sec: 'acro', t: 'Tumbling', lv: 4, diff: 5, risk: 5, min: 4,
    sum: 'Überschlag: nur für Profis',
    pre: 'Viele Jahre Acro, sichere asymmetrische Spirale und SAT. Nur im Kurs über Wasser.',
    blocks: [
      { warn: ACRO_WARN },
      { anim3d: 'tumbling', h: 'Tumbling', cap: 'Drehen mit dem Finger, Zeitlupe für heikle Momente. Zum Verstehen. Nur für Profis im Kurs über Wasser.' },
      { h: 'Was es ist', p: [
        'Beim Tumbling überschlägst du dich mit dem Schirm: Er dreht ganz über dich hinweg, die Leinen werden kurz schlaff. Es ist eines der anspruchsvollsten und gefährlichsten Manöver im Gleitschirmsport.'] },
      { h: 'Warum es so gefährlich ist', list: [
        'Fällst du in die Leinen oder in die Kappe, kann der Schirm nicht mehr fliegen. Dann bleibt nur der Notschirm.',
        'Die Lasten beim Wiedereinfangen sind sehr hoch.',
        'Schon kleine Timingfehler haben grosse Folgen.'] },
      { h: 'Der Weg dahin', list: [
        'Die Stufen der Trickmap der Swiss Acro League der Reihe nach meistern.',
        'Jahrelange Erfahrung und viele Kurstage mit spezialisierten Acro-Trainern.'] },
      { tip: { h: 'Gut zu wissen', list: [
        'Diese Seite erklärt, was Tumbling ist. Sie ist keine Anleitung. Wer so weit ist, lernt es nur mit spezialisierten Trainern.'] } }
    ],
    quiz: [
      { id: 'tu-was', topic: 'acro', q: 'Was passiert beim Tumbling?', opts: ['Pilot und Schirm überschlagen sich', 'Der Schirm fliegt rückwärts', 'Der Schirm dreht flach'], why: 'Der Schirm dreht ganz über den Piloten hinweg.' },
      { id: 'tu-gefahr', topic: 'acro', q: 'Was ist eine Hauptgefahr beim Tumbling?', opts: ['In die Leinen oder in die Kappe fallen', 'Zu langsam steigen', 'Luftraumverletzung'], why: 'Dann kann der Schirm nicht mehr fliegen.' },
      { id: 'tu-weg', topic: 'acro', q: 'Wie lernt man Tumbling?', opts: ['Nach Jahren Acro, mit spezialisierten Trainern über Wasser', 'Mit einem Video', 'Nach dem ersten Sicherheitstraining'], why: 'Es ist ein Profi-Manöver.' }
    ],
    src: [SRC.trickmap, SRC.siku]
  },

  /* ---------------------------------------------------------------- Regeln */
  {
    id: 'ausweichen', sec: 'regeln', t: 'Ausweichregeln', lv: 1, diff: 1, risk: 3, min: 5,
    sum: 'Gegenverkehr, Hang, Thermik, Landung',
    pre: 'Keine. Diese Regeln musst du vor dem ersten Höhenflug kennen.',
    blocks: [
      { h: 'Die Grundregeln', list: [
        'Gegenverkehr: Beide weichen nach rechts aus.',
        'Kreuzende Kurse: Wer von links kommt, weicht aus.',
        'Überholen: rechts mit sicherem Abstand. Links nur, wenn rechts nicht geht.',
        'Am Hang: Wer den Hang links hat, weicht nach rechts aus. Wer den Hang rechts hat, darf seinen Kurs halten.',
        'In der Thermik: Wer zuerst kreist, bestimmt die Drehrichtung. Thermikkreisen am Hang darf den Hangverkehr nicht gefährden.',
        'Landung: Wer tiefer ist, hat Vortritt. Halte dich an die Volte des Landeplatzes.',
        'Start: nur, wenn keine Kollisionsgefahr besteht.'] },
      { anim3d: 'ausweichen', h: 'Die Regeln in der Luft', cap: 'Drehen mit dem Finger, Zeitlupe für heikle Momente. Vier Begegnungen nacheinander.' },
      { h: 'Vor jeder Kurve', p: [
        'Schau über die Schulter in die Richtung, in die du drehen willst. Viele Zusammenstösse passieren, weil jemand eine Kurve fliegt, ohne vorher zu schauen.'] },
      { warn: { h: 'Regeln ersetzen keine Vorsicht', list: [
        'Die Regeln helfen nur, wenn beide sie kennen und sich daran halten. Rechne damit, dass andere Fehler machen, und weiche früh aus.',
        'Bei einer Kollision mit Verhänger: sofort den Notschirm ziehen.'] } },
      { tip: { h: 'Gut zu wissen', list: [
        'Diese Regeln sind europaweit abgestimmt. Die Regeln für Hang und Thermik sind in manchen Ländern nur Empfehlungen der Verbände.',
        'Im Ausland die Regeln des dortigen Verbands anschauen.'] } }
    ],
    quiz: [
      { id: 'aw-gegen', topic: 'rules', q: 'Ein Pilot kommt dir frontal entgegen. Wohin weichst du aus?', opts: ['Nach rechts', 'Nach links', 'Nach oben'], why: 'Bei Gegenverkehr weichen beide nach rechts aus.' },
      { id: 'aw-hang', topic: 'rules', q: 'Du fliegst am Hang, der Hang ist links von dir. Ein Pilot kommt entgegen. Wer weicht aus?', opts: ['Du, nach rechts', 'Der andere', 'Niemand'], why: 'Wer den Hang links hat, weicht nach rechts aus.' },
      { id: 'aw-schulter', topic: 'rules', q: 'Was tust du vor jeder Kurve?', opts: ['Über die Schulter schauen', 'Funken', 'Beschleunigen'], why: 'Viele Kollisionen passieren, weil vor der Kurve nicht geschaut wird.' }
    ],
    src: [['DHV: Ausweichregeln', 'https://www.dhv.de/media/seiten/02_fliegen/Rechtsgrundlagen_Ausbildung/DHV-Ausweichregeln-A2-2022.pdf']]
  },
  {
    id: 'luftraum', sec: 'regeln', t: 'Lufträume', lv: 2, diff: 3, risk: 3, min: 7,
    sum: 'Klassen, Sichtflugregeln, DABS',
    pre: 'Du hast die Theorieprüfung bestanden oder bist in der Ausbildung.',
    blocks: [
      { h: 'Die Lufträume in der Schweiz', list: [
        'Klasse G (unkontrolliert): vom Boden bis 600 m über Grund. Ausnahmen sind Kontrollzonen (CTR), die bis zum Boden reichen, und tiefe Nahkontrollbezirke (TMA).',
        'Klasse E: keine Freigabe nötig.',
        'Klassen C und D: ohne Funkverbindung mit der Flugsicherung für Gleitschirme verboten. TMA Zürich und Genf sind Klasse C, die meisten anderen TMA und CTR Klasse D.',
        'Gesperrte Gebiete (rot, LSR): verboten, solange sie aktiv sind. Gefahrengebiete (LSD): besser meiden, wenn aktiv.',
        'Militärische Zeiten: Montag bis Freitag (ohne Feiertage) etwa 07:30 bis 12:05 und 13:15 bis 17:05 Uhr. Davon hängen manche Obergrenzen ab.'] },
      { anim3d: 'luftraum', h: 'Lufträume über dem Tal', cap: 'Drehen mit dem Finger, Zeitlupe für heikle Momente. Im Zeitraffer, Schirm und Flugzeug sind vergrössert gezeichnet.' },
      { h: 'Sichtflugregeln', list: [
        'Klasse G bis 300 m über Grund: 1,5 km Flugsicht, frei von Wolken, mit Sicht auf Boden oder Wasser.',
        'Klasse G über 300 m über Grund: 1,5 km Flugsicht, 1500 m seitlich und 300 m vertikal Abstand zu Wolken.',
        'Klassen C, D, E: 5 km Flugsicht unter 3050 m, darüber 8 km, dazu die Wolkenabstände wie oben.'] },
      { h: 'Vor jedem Flug', steps: [
        ['Karte.', 'Luftraumkarte für dein Fluggebiet anschauen. Wo beginnen die Grenzen über dir?'],
        ['DABS.', 'Das tägliche Luftraumbulletin erscheint um 16 Uhr für den nächsten Tag und wird um 9, 13 und 16 Uhr nachgeführt. Die aktuelle Version direkt vor dem Flug prüfen.'],
        ['Unterwegs.', 'Höhe und Position im Blick behalten. Ein Vario mit Luftraumwarnung hilft.']] },
      { warn: { h: 'Luftraumverletzungen sind gefährlich', list: [
        'In kontrollierten Lufträumen fliegen Flugzeuge schnell und rechnen nicht mit dir.',
        'Eine Verletzung kann gebüsst werden und gefährdet die Fluggebiete aller Piloten.'] } },
      { tip: { h: 'So hilft dir AFC', list: [
        'Die Karte zeigt die Lufträume des SHV als Ebene. Prüfe trotzdem DABS und die offizielle Karte.'] } }
    ],
    quiz: [
      { id: 'lr-g', topic: 'rules', q: 'Bis wohin reicht der Luftraum G in der Schweiz normalerweise?', opts: ['Bis 600 m über Grund', 'Bis 3000 m über Meer', 'Bis 150 m über Grund'], why: 'Klasse G reicht vom Boden bis 600 m über Grund, mit Ausnahmen bei CTR und tiefen TMA.' },
      { id: 'lr-dabs', topic: 'rules', q: 'Wann prüfst du das DABS?', opts: ['Direkt vor dem Flug, in der aktuellen Version', 'Einmal pro Saison', 'Nur bei Streckenflügen'], why: 'Das DABS wird während des Tages nachgeführt.' },
      { id: 'lr-wolke', topic: 'rules', q: 'Du bist 800 m über Grund im Luftraum G. Wie viel Abstand brauchst du vertikal zu den Wolken?', opts: ['300 m', 'Keinen', '50 m'], why: 'Über 300 m über Grund gelten 1500 m seitlich und 300 m vertikal (ausser in den Gebieten mit Erleichterung für Segelflug).' }
    ],
    src: [['SHV: Luftraumbroschüre 2026', 'https://www.shv-fsvl.ch/fileadmin/files/redakteure/0_Bilder/Sicherheit/Luftraum/Luftraumbroschu__re_DE-FR_2026_web.pdf']]
  },
  {
    id: 'wild-kabel', sec: 'regeln', t: 'Wildschutz und Kabel', lv: 1, diff: 1, risk: 3, min: 5,
    sum: 'Schutzgebiete, Rücksicht auf Tiere, Seile und Hindernisse',
    pre: 'Keine.',
    blocks: [
      { h: 'Schutzgebiete', list: [
        'Eidgenössische Schutzgebiete und kantonale Wildruhezonen sind rechtlich verbindlich. Wer sich nicht daran hält, kann gebüsst werden.',
        'Viele Einschränkungen gelten im Winter und Frühling. Manche verbieten auch Start und Landung.',
        'Die genauen Gebiete findest du auf map.geo.admin.ch und als Ebene in der AFC-Karte.'] },
      { anim3d: 'wild-kabel', h: 'Tiere und Kabel', cap: 'Drehen mit dem Finger, Zeitlupe für heikle Momente. Tiere sind etwas vergrössert gezeichnet.' },
      { h: 'Rücksicht auf Tiere', list: [
        'Nicht über Tieren kreisen. Wenn Tiere unruhig werden oder flüchten: sofort abdrehen.',
        'Möglichst viel Abstand zu Hängen mit Tieren. Knappe Überflüge über schneefreie Kreten erschrecken sie besonders.',
        'Bevorzugt dort fliegen, wo ohnehin geflogen wird. In der Dämmerung und bei Vollmond sind Tiere besonders empfindlich.',
        'Im Frühling bis Anfang Juli frühe, sonnige Stellen ohne Schnee meiden: Dort sind Tiere mit Jungen.',
        'Nur auf gemähten Wiesen landen.'] },
      { warn: { h: 'Kabel und Seile', list: [
        'Kabel sind aus der Luft oft unsichtbar. Achte auf Masten, Schneisen im Wald und Seilbahnstationen.',
        'Die BAZL-Karte zeigt nur meldepflichtige Hindernisse ab etwa 25 m über Grund. Heuseile, Materialseilbahnen und kleine Leitungen fehlen oft.',
        'Am Landeplatz und bei Aussenlandungen immer zuerst nach Kabeln suchen.'] } },
      { tip: { h: 'So hilft dir AFC', list: [
        'Die Karte zeigt Wildschutzgebiete sowie Kabel, Seilbahnen und Hindernisse des BAZL als Ebenen.',
        'Bei jedem Startplatz warnt AFC, wenn Kabel in der Nähe des Landeplatzes liegen.'] } }
    ],
    quiz: [
      { id: 'wk-tiere', topic: 'rules', q: 'Unter dir flüchten Gämsen. Was tust du?', opts: ['Sofort abdrehen und Abstand gewinnen', 'Kreisen, um sie zu beobachten', 'Tiefer fliegen'], why: 'Flucht kostet die Tiere viel Energie, besonders im Winter.' },
      { id: 'wk-kabel', topic: 'landing', q: 'Zeigt die BAZL-Karte alle Kabel?', opts: ['Nein, nur meldepflichtige ab etwa 25 m über Grund', 'Ja, alle', 'Nur die in Städten'], why: 'Kleine Seile und Leitungen fehlen oft. Darum immer selbst schauen.' },
      { id: 'wk-zone', topic: 'rules', q: 'Sind Wildruhezonen verbindlich?', opts: ['Ja, Verstösse können gebüsst werden', 'Nein, das sind nur Empfehlungen', 'Nur für Wanderer'], why: 'Eidgenössische Schutzgebiete und kantonale Wildruhezonen sind rechtlich verbindlich.' }
    ],
    src: [['SHV: Handout Hängegleiter und Wildtiere', 'https://www.shv-fsvl.ch/fileadmin/files/redakteure/Allgemein/Umwelt/Wildschutz/Handout_HGundWildtiere_D.pdf']]
  },


  {
    id: 'vortritt', sec: 'regeln', t: 'Ausweichen und Vortritt', lv: 1, diff: 1, risk: 4, min: 5,
    sum: 'Wer weicht wem aus: Begegnung, Kreuzen, Hang, Thermik, Landung',
    pre: 'Keine.',
    blocks: [
      { h: 'Mehrere Schirme im gleichen Aufwind', photos: [
        { file: 'thermik-ebenalp.jpg', alt: 'Zwei Gleitschirme über der Ebenalp', cap: 'Zwei Schirme im gleichen Gebiet: Wer die Regeln kennt, fliegt entspannter.', by: 'Daniel Kraft', lic: 'CC BY-SA 3.0', licUrl: 'https://creativecommons.org/licenses/by-sa/3.0', src: 'https://commons.wikimedia.org/wiki/File:Ebenalp_paraglider_20210528_03.jpg' }] },
      { fig: 'vortritt', h: 'Die drei wichtigsten Fälle', cap: 'Von oben gesehen. Das Dreieck zeigt die Flugrichtung.' },
      { h: 'Die Regeln', list: [
        'Begegnung auf Gegenkurs: Beide weichen nach rechts aus.',
        'Kreuzende Kurse: Wer von rechts kommt, hat Vortritt.',
        'Überholen: Rechts überholen, mit genügend Abstand. Wer überholt wird, hat Vortritt.',
        'Am Hang: Wer den Hang rechts hat, hat Vortritt. Der andere weicht nach rechts, also vom Hang weg, aus.',
        'Thermik: Wer zuerst kreist, bestimmt die Drehrichtung. Alle anderen drehen gleich und fliegen tangential ein, ohne jemanden zu behindern.',
        'Landung: Wer tiefer ist, hat Vortritt. Die Landevolte gilt für alle.'] },
      { h: 'Abstand und Sichtbarkeit', list: [
        'Abstand halten: seitlich mindestens eine Spannweite, in der Höhe etwa eine Leinenlänge. Am Hang und in der Thermik eher mehr.',
        'In der Thermik gilt als Faustregel 50 m Abstand zu Gelände und anderen, wenn es eng wird: etwa drei hohe Tannen.',
        'Vor jeder Kurve schauen. Kopf drehen kann ungewollt eine Kurve einleiten: bewusst ruhig sitzen.',
        'Über dem Landeplatz in der Höhe staffeln. Steil abbauen darf nur, wer zuunterst ist.'] },
      { h: 'Am Start', list: [
        'Erst starten, wenn der Vordere abgehoben hat und weg ist. Hinter einem startenden Schirm ist die Luft verwirbelt.',
        'Die Startreihenfolge vorher absprechen, besonders in Gruppen.'] },
      { warn: { h: 'Kollisionen sind selten, aber schwer', list: [
        'Zwei Gleitschirme, die sich verhängen, sind kaum zu trennen. Oft bleibt nur der Notschirm.',
        'Am häufigsten passieren Beinahe-Kollisionen in voller Thermik und am Hang. Dort lieber einmal mehr ausweichen als auf dem Recht bestehen.'] } },
      { tip: { h: 'So nutzt du AFC dafür', list: [
        'Die Seiten «Soaren am Hang» und «Thermikfliegen Anfänger» zeigen die Regeln in der Praxis.'] } }
    ],
    quiz: [
      { id: 'vo-gegen', topic: 'rules', q: 'Zwei Schirme fliegen auf Gegenkurs aufeinander zu. Was gilt?', opts: ['Beide weichen nach rechts aus', 'Beide weichen nach links aus', 'Der Höhere weicht aus'], why: 'Auf Gegenkurs weichen beide nach rechts aus.' },
      { id: 'vo-kreuz', topic: 'rules', q: 'Ein Schirm kommt von rechts auf kreuzendem Kurs. Wer hat Vortritt?', opts: ['Der von rechts', 'Du', 'Wer schneller ist'], why: 'Bei kreuzenden Kursen hat Vortritt, wer von rechts kommt.' },
      { id: 'vo-landen', topic: 'landing', q: 'Zwei Piloten sind im Landeanflug. Wer hat Vortritt?', opts: ['Der Tiefere', 'Der Höhere', 'Wer zuerst gestartet ist'], why: 'Der Tiefere kann nicht mehr warten. Darum hat er Vortritt.' }
    ],
    src: [SRC.ausweich, SRC.chill]
  },
  {
    id: 'notfall-alarm', sec: 'regeln', t: 'Unfall, Alarm und Helikopter', lv: 1, diff: 1, risk: 4, min: 6,
    sum: 'Richtig alarmieren, Rettungshelikopter, was in die Tasche gehört',
    pre: 'Keine.',
    blocks: [
      { h: 'Die Rettung kommt aus der Luft', photos: [
        { file: 'notfall-rega-aletsch.jpg', alt: 'Rot-weisser Rettungshelikopter steht auf Felsen vor dem Aletschgletscher', cap: 'Ein Rettungshelikopter im Gebirge. Damit er dich schnell findet, braucht die Einsatzzentrale einen genauen Standort.', by: 'Jo Simon', lic: 'CC BY 2.0', licUrl: 'https://creativecommons.org/licenses/by/2.0', src: 'https://commons.wikimedia.org/wiki/File:Rega_helicopter_on_Aletsch_Glacier.jpg' }] },
      { h: 'Alarmieren', steps: [
        ['Selbstschutz.', 'Zuerst die eigene Sicherheit: nicht selbst abstürzen, wenn du zu einem Unfall absteigst.'],
        ['Notruf.', 'Rega 1414. Im Wallis 144. Europaweit 112. Mit der Rega-App wird auch dein Standort übermittelt.'],
        ['Melden.', 'Wer ruft an, was ist passiert, wo genau (Koordinaten aus Handy oder Vario), wie viele Verletzte, Wetter und Wind am Ort, Hindernisse wie Kabel.'],
        ['Ohne Handynetz.', 'Der Rega-Notfunk auf 161,300 MHz (E-Kanal) kann von allen benutzt werden, wenn das Telefon nicht geht. Er erreicht aber nicht jeden Ort.'],
        ['Erste Hilfe und Wärme.', 'Verletzte nicht unnötig bewegen, warm halten, beruhigen.']] },
      { h: 'Rettungshelikopter in der Nähe', list: [
        'Grosszügig Abstand halten, als Richtwert 500 m. Den Flugweg des Helikopters nicht kreuzen: Hinter ihm ist starke Turbulenz.',
        'Sichtbar sein: leuchtende Farben, bei Bedarf schaukeln oder kreisen, damit die Crew dich sieht.',
        'Ist viel Betrieb am Himmel, fliegt der Helikopter langsam und vorsichtig. Wenn möglich landen und Platz machen.',
        'Landet ein Helikopter, alles sichern, was wegfliegen kann, vor allem Schirme.'] },
      { h: 'Was in die Tasche gehört', list: [
        'Das Handy griffbereit in der Jackentasche, nicht tief im Gurtzeug.',
        'Eine dünne, lange Schnur: Nach einer Baumlandung kann die Rettung damit ein Seil hochziehen.',
        'Bei Streckenflügen: Live-Tracking oder ein persönlicher Notsender, und jemand, der weiss, wo du fliegst.',
        'Etwas Warmes, Wasser, eine kleine Apotheke.'] },
      { warn: { h: 'Nach einer Baumlandung', list: [
        'Sich sofort sichern und warten. Nie ohne Sicherung abklettern: Viele schwere Verletzungen passieren erst beim Abstieg aus dem Baum.',
        'Alarmieren und genau sagen, wo du bist.'] } },
      { tip: { h: 'So nutzt du AFC dafür', list: [
        'Teile im Flugtag deine Pläne mit der Gruppe. So weiss jemand, wo du fliegst.'] } }
    ],
    quiz: [
      { id: 'nf-nummer', topic: 'safety', q: 'Welche Nummer wählst du für die Rega?', opts: ['1414', '117', '1818'], why: 'Die Rega erreichst du über 1414, im Wallis gilt 144.' },
      { id: 'nf-funk', topic: 'safety', q: 'Kein Handynetz nach einem Unfall. Was kannst du versuchen?', opts: ['Den Rega-Notfunk auf 161,300 MHz', 'Eine SMS an Freunde', 'Warten bis morgen'], why: 'Der E-Kanal ist für Notfälle da, wenn das Telefon nicht funktioniert.' },
      { id: 'nf-heli', topic: 'safety', q: 'Ein Rettungshelikopter fliegt in deiner Nähe. Was tust du?', opts: ['Viel Abstand halten und seinen Flugweg nicht kreuzen', 'Näher fliegen, um zu helfen', 'Direkt dahinter fliegen'], why: 'Hinter einem Helikopter ist starke Turbulenz, und die Crew braucht Platz.' }
    ],
    src: [SRC.heli, SRC.notfunk, SRC.chill]
  },
  {
    id: 'pruefung', sec: 'regeln', t: 'Prüfungen zum Brevet', lv: 1, diff: 2, risk: 1, min: 6,
    sum: 'Theorie, Alleinflug und praktische Prüfung beim SHV',
    pre: 'Keine.',
    blocks: [
      { h: 'Anflug zur Landung', photos: [
        { file: 'pruefung-landeanflug.jpg', alt: 'Pilot mit rotem Schirm im Anflug über einer Wiese', cap: 'Im Endanflug zählt an der Prüfung, was du im ganzen Training geübt hast: Planung, Ruhe und Präzision.', by: 'Dennis G. Jarvis', lic: 'CC BY-SA 2.0', licUrl: 'https://creativecommons.org/licenses/by-sa/2.0', src: 'https://commons.wikimedia.org/wiki/File:Slovakia-01932_-_Paraglider_(32286169745).jpg' }] },
      { h: 'Der Weg zum Brevet', p: [
        'In der Schweiz wird das Gleitschirmbrevet in zwei Teilen geprüft: zuerst die Theorie, dann die Praxis. Für die praktische Prüfung meldest du dich erst an, wenn die Theorie bestanden ist. Beide Teile müssen innerhalb von 36 Monaten abgeschlossen sein.',
        'Die genauen Regeln stehen in der Weisung des SHV. Sie wird ab und zu angepasst: Frag deine Flugschule nach dem aktuellen Stand.'] },
      { h: 'Theorieprüfung', list: [
        'Fünf Fächer: Fluglehre (Aerodynamik), Wetterkunde, Gesetzgebung und Vorschriften, Materialkunde und Flugpraxis.',
        'Schriftlich mit Fragen des SHV, 90 Minuten.',
        'Bestanden ist ein Fach mit mindestens 80 Prozent richtigen Antworten. Nicht bestandene Fächer können wiederholt werden. Wer mehr als die Hälfte der Fächer nicht besteht, wiederholt alle.',
        'Tipp: Fragen nicht auswendig lernen, sondern verstehen. Diese Seiten im Reiter Lernen decken viel davon ab.'] },
      { h: 'Vor der praktischen Prüfung', list: [
        'Mindestens 50 Höhenflüge an mindestens 5 verschiedenen Start- und Landeplätzen, von Fluglehrern bestätigt.',
        'Mindestens ein überwachter selbständiger Höhenflug: Du fliegst nach einem Briefing ohne direkte Begleitung, mit Kontakt zum Fluglehrer.',
        'Der Fluglehrer bestätigt, dass du bereit bist. Eine Haftpflichtversicherung ist Pflicht.'] },
      { fig: 'volte', h: 'An der Prüfung zählt die saubere Volte', cap: 'Gegenanflug, Queranflug, Endanflug: Die Prüfer wollen sehen, dass du planst und nicht improvisierst.' },
      { h: 'Praktische Prüfung', list: [
        'Zwei Aufträge, jeder mit Vorbereitung, Start, einer Figur, Anflug und Landung.',
        'Figuren aus Auftrag 1: Doppelkreis oder Acht. Aus Auftrag 2 zum Beispiel Ohren beschleunigt, Ohren mit Richtungswechsel, stabilisierter Seitenklapper, Nicken oder Rollen.',
        'Landung in einem markierten Feld, zum Beispiel einem Kreis von 34 m Durchmesser. Wer mehr als 120 m vom Zentrum entfernt landet, hat den Flug nicht bestanden.',
        'Bewertet wird mit Punkten. Pro Auftrag ein sauber erledigter Flug gibt 2 Punkte.'] },
      { warn: { h: 'Nach dem Brevet fängt das Lernen an', list: [
        'Das Brevet heisst: Du darfst selbständig fliegen. Die Erfahrung kommt erst danach. Bleib anfangs bei einfachen Bedingungen und bekannten Gebieten.',
        'Ein Sicherheitstraining in den ersten ein bis zwei Jahren nach dem Brevet ist sehr zu empfehlen.'] } },
      { tip: { h: 'So nutzt du AFC dafür', list: [
        'Das Flugbuch zählt deine Flüge und Startplätze. So siehst du jederzeit, wie weit du für die Prüfung bist.'] } }
    ],
    quiz: [
      { id: 'pr-faecher', topic: 'rules', q: 'Wie viele Fächer hat die Theorieprüfung?', opts: ['Fünf', 'Zwei', 'Zehn'], why: 'Aerodynamik, Wetterkunde, Gesetzgebung, Materialkunde und Flugpraxis.' },
      { id: 'pr-fluege', topic: 'rules', q: 'Wie viele Höhenflüge brauchst du mindestens für die praktische Prüfung?', opts: ['50, an mindestens 5 verschiedenen Plätzen', '10 am gleichen Platz', '100 an einem Platz'], why: 'So steht es in der Weisung des SHV.' },
      { id: 'pr-reihenfolge', topic: 'rules', q: 'Wann kannst du dich für die praktische Prüfung anmelden?', opts: ['Erst nach bestandener Theorie', 'Jederzeit', 'Erst nach 100 Flügen'], why: 'Die Theorie kommt zuerst.' }
    ],
    src: [SRC.pruefung, ['SHV: Kommentar zum Kontrollblatt', 'https://www.shv-fsvl.ch/fileadmin/files/redakteure/Allgemein/Ausbildung/Flugschulen_SHV/Kommentar_Kontrollblatt_DE.pdf'], SRC.chill]
  },

  /* ---------------------------------------------------------------- Material */
  {
    id: 'schirmwahl', sec: 'material', t: 'Welcher Schirm passt zu mir?', lv: 1, diff: 1, risk: 3, min: 5,
    sum: 'EN-A bis D ehrlich gewählt',
    pre: 'Keine. Lies die Seite vor jedem Schirmkauf.',
    blocks: [
      { h: 'Die Klassen nach Flugstunden pro Jahr', list: [
        'EN-A: für alle, von der Ausbildung bis zum Streckenflug. Wer weniger als etwa 15 bis 20 Stunden im Jahr fliegt, bleibt laut DHV am besten bei A.',
        'Tiefe EN-B: für regelmässige Thermik- und Streckenpiloten mit mindestens etwa 20 bis 30 Stunden im Jahr.',
        'Hohe EN-B: nicht unter etwa 50 Stunden im Jahr. Für Gelegenheitspiloten nicht zu empfehlen.',
        'EN-C: für Streckenpiloten mit mehr als 50 Stunden im Jahr über mehrere Jahre, mit intensivem Sicherheitstraining.',
        'EN-D: für Leistungspiloten mit mindestens etwa 100 Stunden im Jahr und vielen Jahren Erfahrung.'] },
      { anim3d: 'schirmwahl', h: 'Vier Klassen in derselben Böe', cap: 'Drehen mit dem Finger, Zeitlupe für heikle Momente. Vereinfacht gezeichnet: Jeder Schirm reagiert etwas anders.' },
      { h: 'Worauf es sonst ankommt', list: [
        'Gewichtsbereich: Startgewicht mit allem (du, Kleider, Gurtzeug, Retter, Schirm) in der Mitte oder im oberen Teil des Bereichs.',
        'Probefliegen, wenn möglich in Thermik, nicht nur ein Abgleiter.',
        'Ehrlich sein: Die Stunden der letzten zwei Jahre zählen, nicht die Stunden, die du gerne hättest.'] },
      { h: 'Was die EN-Klasse wirklich sagt', list: [
        'Die Norm prüft, wie heftig ein Schirm auf einen Klapper oder Abriss reagiert und ob er von selbst wieder fliegt. Sie sagt nicht, wie leicht er klappt.',
        'Je gestreckter ein Schirm, desto anspruchsvoller fliegt er sich, auch innerhalb derselben Klasse.',
        'Klasse A: grösste passive Sicherheit. Klasse B: gute passive Sicherheit, aber viele B-Schirme sind nicht für Einsteiger gedacht: Lies die Angaben des Herstellers.',
        'Klasse C und D: dynamische Reaktionen, die präzise und regelmässig geübte Eingaben verlangen.',
        'Keine Klassen überspringen, und vor dem Wechsel ein Sicherheitstraining machen.'] },
      { warn: { h: 'Der häufigste Fehler', list: [
        'Ein zu anspruchsvoller Schirm. Er klappt dynamischer und verzeiht weniger. Das führt zu schlechten Erfahrungen und Unfällen.',
        'Fähigkeiten kann man nicht kaufen. Ein Schirm, dem du vertraust, bringt dich weiter als einer, vor dem du Respekt hast.'] } },
      { tip: { h: 'So hilft dir AFC', list: [
        'Das Flugbuch zählt deine Stunden pro Jahr. Schau dort nach, bevor du einen neuen Schirm kaufst.'] } }
    ],
    quiz: [
      { id: 'sw-stunden', topic: 'gear', q: 'Du fliegst etwa 12 Stunden im Jahr. Welche Klasse empfiehlt der DHV?', opts: ['EN-A', 'Hohe EN-B', 'EN-C'], why: 'Unter etwa 15 bis 20 Stunden im Jahr ist EN-A empfohlen.' },
      { id: 'sw-gewicht', topic: 'gear', q: 'Was zählt zum Startgewicht?', opts: ['Alles: du, Kleider, Gurtzeug, Retter und Schirm', 'Nur dein Körpergewicht', 'Nur der Schirm'], why: 'Der Gewichtsbereich bezieht sich auf das gesamte Startgewicht.' },
      { id: 'sw-fehler', topic: 'gear', q: 'Was ist der häufigste Fehler beim Schirmkauf?', opts: ['Ein zu anspruchsvoller Schirm', 'Ein zu einfacher Schirm', 'Die falsche Farbe'], why: 'Ein zu anspruchsvoller Schirm verzeiht weniger und führt zu schlechten Erfahrungen.' }
    ],
    src: [['DHV: Empfehlungen zur Auswahl der Gleitschirmklasse', 'https://www.dhv.de/media/seiten/02_fliegen/Sicherheit/EmpfehlungenAuswahlGleitschirmklasse.pdf'], SRC.skills]
  },
  {
    id: 'gurtzeug-retter', sec: 'material', t: 'Gurtzeug, Retter und Checks', lv: 1, diff: 1, risk: 3, min: 5,
    sum: 'Einstellung, Packintervall, Nachprüfung',
    pre: 'Keine.',
    blocks: [
      { h: 'Gurtzeug', list: [
        'Lass es von einer Fachperson auf dich einstellen: Sitzposition, Rückenlehne, Beingurte.',
        'Brustgurt nach Handbuch einstellen. Er beeinflusst, wie stark du die Bewegungen des Schirms spürst und wie stabil das Gurtzeug ist.',
        'Protektor prüfen: Ein Airbag muss sich füllen können, ein Schaumprotektor darf nicht zerdrückt sein.'] },
      { anim3d: 'gurtzeug-retter', h: 'Gurtzeug und Vorflugcheck', cap: 'Drehen mit dem Finger, Zeitlupe für heikle Momente.' },
      { h: 'Retter', list: [
        'Lüften und neu packen alle 6 Monate, spätestens alle 12 Monate, oder nach Herstellerangabe.',
        'Retter und Gurtzeug müssen zusammenpassen. Der Griff muss im Sitzen gut erreichbar sein.',
        'Lebensdauer: Viele Hersteller geben etwa 10 Jahre an. Danach ersetzen oder prüfen lassen, wie das Handbuch es sagt.'] },
      { h: 'Schirm', list: [
        'Nachprüfung (Check) nach Herstellerangabe. Dabei werden Leinen, Tuch und Trimmung geprüft.',
        'Nach einer Baum- oder Wasserlandung oder bei Schäden sofort prüfen lassen.',
        'Trocken, dunkel und locker lagern. Sonne und Nässe altern das Tuch.'] },
      { warn: { h: 'Vor jedem Flug', list: [
        'Beingurte, Retter-Griff und Splint kontrollieren.',
        'Leinen und Tragegurte auf Schäden und Knoten prüfen.'] } },
      { tip: { h: 'So hilft dir AFC', list: [
        'Im Flugbuch unter Ausrüstung trägst du Schirm, Gurtzeug und Retter ein. AFC erinnert dich, wenn Packen oder Check fällig sind.'] } }
    ],
    quiz: [
      { id: 'gr-retter', topic: 'gear', q: 'Wie oft packst du den Retter neu?', opts: ['Alle 6 bis 12 Monate nach Herstellerangabe', 'Alle 3 Jahre', 'Nie, wenn er nicht gebraucht wurde'], why: 'Das Tuch muss gelüftet werden, damit der Retter schnell öffnet.' },
      { id: 'gr-baum', topic: 'gear', q: 'Dein Schirm war im Baum. Was tust du?', opts: ['Ihn prüfen lassen, bevor du wieder fliegst', 'Weiterfliegen, wenn er gut aussieht', 'Nur die Leinen waschen'], why: 'Schäden an Leinen und Tuch sieht man oft nicht.' },
      { id: 'gr-griff', topic: 'gear', q: 'Was muss beim Retter-Griff stimmen?', opts: ['Er muss im Sitzen gut erreichbar sein', 'Er muss möglichst versteckt sein', 'Er muss hinten am Rücken sein'], why: 'Im Notfall zählt jede Sekunde.' }
    ],
    src: [['DHV: Rettungsgerät', 'https://www.dhv.de/media/jahre/2024/02_fliegen/Lehrmaterial/Artikel/Geraetetechnik/Rettungsger%C3%A4te/2_2015_192_rettungsgeraet.pdf'], SRC.skills]
  }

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
/** Erlaubte Fotolizenzen: frei nutzbar, auch kommerziell, mit Namensnennung (keine NC/ND). */
export const PHOTO_LIC = /^(CC0( 1\.0)?|Public domain|CC BY( \d\.\d)?|CC BY-SA( \d\.\d)?)$/;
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
    for (const b of l.blocks) {
      if (b.anim && !ANIM_2D.includes(b.anim)) err.push(`${l.id}: Animation ${b.anim} gibt es nicht`);
      if (b.anim3d && !ANIM_3D.includes(b.anim3d)) err.push(`${l.id}: 3D-Szene ${b.anim3d} gibt es nicht`);
      if (b.fig && !FIGS.includes(b.fig)) err.push(`${l.id}: Schemabild ${b.fig} gibt es nicht`);
      for (const f of b.photos || []) {                                        // nur Fotos mit freier Lizenz und Namensnennung
        if (!/^[a-z0-9-]+\.jpg$/.test(f.file || '')) err.push(`${l.id}: Foto-Datei ${f.file}`);
        if (!f.alt || !f.by) err.push(`${l.id}: Foto ${f.file} ohne Beschreibung oder Urheber`);
        if (!PHOTO_LIC.test(f.lic || '')) err.push(`${l.id}: Foto ${f.file} Lizenz ${f.lic} nicht erlaubt`);
        if (!isUrl(f.licUrl || '') || !/^https:\/\/commons\.wikimedia\.org\//.test(f.src || '')) err.push(`${l.id}: Foto ${f.file} Quelle oder Lizenzlink fehlt`);
      }
    }
    if (l.risk >= 4 && l.sec === 'acro' && !l.blocks[0]?.warn) err.push(`${l.id}: gefährliches Manöver braucht den Warnkasten zuoberst`);
  }
  return err;
}

if (typeof window !== 'undefined') window.AFCLernen = { LEVELS, SECTIONS, LESSONS, lessonById, isReady, quizItems };
