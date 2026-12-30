/* AFC – Plan sofort anfragen, noch bevor die übrigen Skripte geladen sind (spart beim ersten Öffnen rund eine Sekunde).
   app.js loadPlan nimmt diese Antwort, wenn Stufe und Alter passen; sonst fragt es wie immer selbst. */
'use strict';
(function () {
  try {
    var l = JSON.parse(localStorage.getItem('afc.level') || '"normal"');
    if (!/^[a-z0-9:_-]{1,40}$/.test(l)) return;
    window.AFC_VORAB = { level: l, at: Date.now(), p: fetch('/api/plan?level=' + encodeURIComponent(l), { cache: 'no-cache' }) };
    window.AFC_VORAB.p.catch(function () {});
  } catch (e) { /* ohne Speicher: app.js fragt selbst */ }
})();
