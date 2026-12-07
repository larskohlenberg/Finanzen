# ADR 0042 – Zugriffsrechte und Sicherheitsprotokoll

Status: beschlossen

Authelia authentifiziert Benutzer. Die App akzeptiert die so übermittelte Identität nur von der konfigurierten Proxy-IP. Sie prüft bei jeder Anfrage die eigenen Zugangsdateien. Ohne gewährtes Recht gilt dieselbe Antwort wie bei einem fehlenden Mandanten. `schreiben` enthält `lesen`. Admins verwalten Zugangsrechte, der Zugriff auf einzelne Bestände folgt aus eigenen Mandantenrechten.

Nur das Zugriffsmodul erzeugt einen Mandantenkontext. Ein Bestandsdienst lässt sich mit einem Kontext für genau seinen Mandanten ansprechen. Beim personenbezogenen SSH-Einstieg greifen dieselben Rechte bei jedem Werkzeugaufruf. Der ausdrücklich lokale Webmodus ist auf Loopback beschränkt.

Der Webdienst schreibt Uploads in die passende Inbox. Die Admin-API ist die zweite fachliche Schreibausnahme. Sie ändert ausschließlich Zugangsregister und Mandantenmetadaten, mit Origin-Prüfung, Schreibkopfzeile und Abgleich des gelesenen Stands. Das dienstübergreifende Sicherheitsprotokoll hält Zugriffe, Abweisungen und relevante Änderungen für zwölf Monate fest. Es enthält keine Finanzinhalte, Belegdateinamen oder Zugangsschlüssel. Die Regel gegen Audit-Logs gilt weiter für Finanzdaten.

ADR 0028 gilt für die Erreichbarkeit weiter. Zugänge für Dritte bleiben im privaten Netz oder sind per VPN auf den Proxy begrenzt.

Eine Admin-Änderung speichert die wirksamen Rechte oder Mandantenmetadaten und den zugehörigen Protokollauftrag durch einen atomaren Tausch derselben Registerdatei. Erst nach der synchronisierten Übernahme in das Sicherheitsprotokoll wird der Auftrag entfernt. Ausstehende Ereignisse werden beim nächsten Protokollabruf oder vor der nächsten Registeränderung nachgeholt. Stabile Ereigniskennungen verhindern doppelte Einträge, der für Clients sichtbare Registerstand bleibt bei der Zustellung gleich.

## Verworfene Möglichkeit

Authelia-Gruppen würden Mandantenrechte an die Proxy-Konfiguration koppeln. Die App müsste für Verwaltung, SSH und spätere Zugangswege trotzdem jeweils die Zuordnung zum Bestand kennen. Rechte und Mandantenkontexte werden deshalb in der App gepflegt.
