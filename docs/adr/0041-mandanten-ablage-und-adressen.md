# ADR 0041 – Mandantenablage und Adressen

Status: beschlossen

Jeder Mandant hat eine neutrale, fortlaufende Kennung `MND-xxx`. Unter `<Datenort>/mandanten/<Kennung>/` liegen sein Bestand und seine Generationen neben Inbox, Importprofilen, Papierkorb und Belegen. Der Datenort bleibt über `FINANZEN_DATEN` konfigurierbar (ADR 0036). Der Umzug erhält vorhandene Generationszeiger und Hardlinks.

Gespeicherte Verweise bleiben logisch, etwa `data/master` und `Belege/…`. Werkzeuge lösen sie mit der ausdrücklich übergebenen Mandantenkennung auf. CLIs lesen `FINANZEN_MANDANT`: Dadurch bleiben die strengen Argumentprüfungen der vielen einzelnen Werkzeuge erhalten und Unterprozesse erben denselben Mandanten. Der SSH-Einstieg setzt die Variable aus dem Pflichtargument `--mandant`.

Im Browser führt der Adresspräfix `/m/<Kennung>/` zu einem Mandanten. Relative API- und Belegpfade bleiben in diesem Präfix. Zwei Tabs können verschiedene Mandanten öffnen. Die Demo hat einen eigenen Präfix und einen versionierten, erfundenen Bestand.

## Verworfene Möglichkeiten

- Zwei App-Instanzen erhöhen den Betriebsaufwand bei jedem zusätzlichen Mandanten.
- Ein gemeinsamer Bestand mit Filtern würde jede Abfrage und jeden Export von einem korrekt gesetzten Filter abhängig machen.
- Eine Mandantenwahl per Cookie würde zwischen offenen Tabs geteilt und wäre in Lesezeichen nicht sichtbar.
- Ein eigenes `--mandant`-Argument in jeder CLI würde die Argumentprüfung in vielen Werkzeugen vervielfachen.
