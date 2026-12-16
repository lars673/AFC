# Sterne für den Nachthimmel in 3D

`sterne.json`: 7235 Sterne bis Grösse 6.5 (so viele sieht man in einer klaren Bergnacht), die man von der Schweiz aus sehen kann (Deklination ab −44°), nach Helligkeit
sortiert. Je Stern vier ganze Zahlen: Rektaszension und Deklination in Grad ·100 (Epoche J2000), Helligkeit (mag) ·100,
Farbindex B−V ·100.

Quelle: `data/stars.8.json` aus dem npm-Paket [d3-celestial](https://github.com/ofrohn/d3-celestial) 0.7.35
(© Olaf Frohn, BSD-3-Clause, siehe `LICENSE-d3-celestial`). Die Sterne dort stammen aus XHIP, An Extended Hipparcos
Compilation (Anderson & Francis 2012, VizieR V/137D), nach dem Hipparcos-Katalog der ESA.

Neu bauen: `node tools/build-sterne.mjs <pfad/zu/stars.8.json> 6.5`
