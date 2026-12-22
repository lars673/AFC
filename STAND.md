# Stand (22.12.2026)

- Live: 13.1 (main und feature gleich). Auf `claude/project-thread-4nv2uo`: 13.1.1, noch nicht live, braucht Lars' OK.
- 13.1.1 Luftfahrtdaten Stufe 1: Lufträume und Wildschutz der ganzen Schweiz (SHV-Schnittstelle, `lib/shvluft.js`), Hindernisse mit Enddatum aus der AIXM-Datei des BAZL (`lib/obstacles.js`), Prüfung und Alter (`lib/luftstatus.js`), Protokoll in `luft_log`, Übersicht unter `/api/luft` und Profil › Datenquellen.
- Regel: Ein schlechter Abruf ersetzt nie den letzten guten Stand. Fehlende oder alte Daten heissen in der App nie «frei». Der Score bleibt davon unberührt.
- Nicht enthalten: DABS (Stufe 2, erst nach OK von Skyguide), NOTAM (Stufe 3, Zugang und Preis offen), Kabel von Rega und SHA (Stufe 4, kein Zugang). Darum noch nicht «schweizweit vollständig».
- Offen vor dem Verkaufsstart im März 2027: schriftliche Zustimmung des SHV für die Lufträume.
