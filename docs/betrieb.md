# Betrieb auf einem Server

Fuer eine Installation, bei der die App auf einem eigenen Server (z. B. einer VM) laeuft: Webdienst per systemd (`ops/systemd/`), Agenten per MCP ueber SSH mit Forced Command, Deploy per `ops/aktualisieren.sh`. Namen und Pfade unten sind Beispiele: Checkout `/opt/finanzen`, fachlicher User `finanzen`, Datenort `/var/lib/finanzen`.

**Nach jedem Merge nach `main` wird der Server aktualisiert:** `sudo finanzen-aktualisieren` (auf der VM, bei uns per `ssh finanzen-vm`). Das Skript prueft Validator und Rauchtest und startet den Dienst neu. Der Agent macht das ohne Ansage direkt nach dem Merge.

## Datenort und Mandanten

Ohne Umgebungseinstellung liegen die Daten unter `app/data/`. Auf dem Server gibt `FINANZEN_DATEN` die Datenwurzel vor (ADR 0036 und 0041).

```
<Datenort>/
  zugang/                     zugang.json, mandanten.json, sicherheit.jsonl
  mandanten/
    MND-001/
      master/                 Bestand und Generationen (ggf. master -> master.gen/aktuell)
      inbox/  import-profile/  papierkorb/  Belege/
  logos/                      zentrale Logo-Bibliothek: logos.json und <domain>.png (ADR 0043)
  logs/                       MCP-Metadaten
```

Der Webdienst liest `FINANZEN_DATEN` aus `/etc/finanzen/app.env`. Er bestimmt den Mandanten je Anfrage aus `/m/<Kennung>/`. Die Demo liegt unter `/demo/` und die Verwaltung unter `/admin/`. Bei einem externen Datenort darf keine zweite produktive Ablage im Checkout liegen.

- CLI: `FINANZEN_DATEN=/var/lib/finanzen FINANZEN_MANDANT=MND-001 node app/tools/<werkzeug>.mjs data/master`.
- Personenbezogener SSH-Zugang: ein Schlüssel je Verbindung und Mandant. Beispiel für den Forced Command in `authorized_keys`:
  `restrict,command="/usr/bin/env FINANZEN_DATEN=/var/lib/finanzen /usr/bin/node /opt/finanzen/app/mcp/server.mjs data/master --mandant=MND-001 --benutzer=<name> --recht=schreiben" ssh-ed25519 <schluessel>`.
- `--betrieb` ist der ausdrückliche Betriebszugang für lokale Werkzeuge. Für personenbezogene Schlüssel gilt immer `--benutzer=<Authelia-Name>`.

Das Deploy prüft und sperrt jeden Bestand einzeln. Sein systemd-Drop-in gibt genau `zugang/` und die Mandanten-Inboxen zum Schreiben frei. Das Minuszeichen in `ReadWritePaths=-<Pfad>` erlaubt systemd den Start, wenn einer dieser Ordner fehlt. Der HTTP-Test prüft den laufenden Proxy-Dienst auf Erreichbarkeit und liest das Zugangsregister. Den aktuellen Stand jedes Mandanten ruft er über einen kurzlebigen Unix-Socket in einem privaten temporären Ordner ab. Beim automatischen Rücksprung stellt das Deploy das vorherige Drop-in wieder her und lädt systemd vor dem Neustart neu.

### Logo-Bibliothek

Alle Logos liegen zentral unter `<Datenort>/logos/` (ohne Datenort `app/data/logos/`, von Git ausgeschlossen), fuer alle Mandanten gemeinsam (ADR 0043). `logos.json` im Bestand eines Mandanten nennt nur seine Abweichungen (Zusatzmuster, Ausblendungen). Der Webdienst liest `logos/` nur; das Drop-in gibt dort kein Schreibrecht. Geschrieben wird die Bibliothek ueber das Werkzeug `logos` (CLI oder MCP) als fachlicher Benutzer, atomar und unter der Sperre `logos/.schreibsperre`. Zentrale Eintraege schreibt nur ein Admin aus `zugang.json` oder der Betrieb (`--betrieb` bzw. CLI ohne Benutzer); andere Benutzer nur Zuordnungen in ihrem Mandanten, und nur fuer Logos, die sie dort schon sehen. Einem Mandanten liefert der Server nur die Eintraege und Bilder, deren Muster seine Daten treffen; alles andere ist 404. Ausgeliefert werden davon nur `domain`, `name`, `datei` und die treffenden Musterteile; die Standkennung haengt nur an diesem Ausschnitt. Die Demo nutzt die Bibliothek nicht. Fehlt `logos/`, ist die Liste leer. Ist `logos.json` unlesbar, zeigt der Dienst keine Logos und schreibt `logo-bibliothek ergebnis=warnung` ins Log; der Rauchtest im Deploy meldet `WARNUNG: zentrale Logo-Bibliothek ...`, bricht aber nicht ab.

Einmaliger Umzug der bisherigen Logos eines Mandanten (aus `master/logos.json` und `master/logos/`), nach dem Deploy des neuen Stands, je Mandant:

```sh
sudo -u finanzen env FINANZEN_DATEN=/var/lib/finanzen FINANZEN_MANDANT=MND-001 node app/tools/logos-zentralisieren.mjs
sudo -u finanzen env FINANZEN_DATEN=/var/lib/finanzen FINANZEN_MANDANT=MND-001 node app/tools/logos-zentralisieren.mjs --schreiben
```

Gibt es eine Domain schon zentral, bleibt der zentrale Eintrag samt Bild, und die Muster werden vereinigt (der Bericht nennt das als `muster-vereinigt`). Danach ist `logos.json` des Mandanten `[]` und `master/logos/` faellt aus dem Bestand (neue Generation; die alten behalten ihn). Ein zweiter Lauf meldet „nichts zu tun“. Bis zum Umzug liefert der Server die alten Eintraege samt Bildern aus `master/logos/` weiter aus; danach faellt das von selbst weg.

### Umzug auf Mandanten

1. **Sicherung.** VM-Backup und Datenarchiv mit Generationen, Hardlinks, Belegen und Inbox erstellen. Den aktuellen Checkout-Stand, die Unit und den bisherigen Forced Command für den Rückweg festhalten.
2. **Stillstand.** Webdienst stoppen, personenbezogene MCP-Zeilen auskommentieren und laufende MCP-Sitzungen beenden, sobald ihre Schreibsperren frei sind. Währenddessen keine Deploys auslösen.
3. **Vorschau und Umzug.** Im Checkout des neuen Releases als fachlicher Benutzer ausführen. Die Umgebungsvariable `FINANZEN_DATEN` wie beim Dienst setzen. `--mitglieder` ist optional und akzeptiert eine kommaseparierte Liste der Authelia-Benutzernamen.
   ```sh
   node app/tools/mandanten-umzug.mjs --admin=<name> --mitglieder=<a,b>
   node app/tools/mandanten-umzug.mjs --admin=<name> --mitglieder=<a,b> --schreiben
   ```
   Der Umzug verschiebt die Ordner auf demselben Dateisystem. Prüfe danach, dass der Zeiger auf die bisherige Generation zeigt und die Validator-Befunde stimmen. Bei einem harten Fehler stellt das Werkzeug das alte Layout wieder her.
4. **SSH umstellen.** Die Forced Commands je Person auf `server.mjs data/master --mandant=MND-001 --benutzer=<name> --recht=schreiben` umstellen. Erst nach der Abnahme wieder aktivieren.
5. **Dienst einrichten.** Die neue Unit und die geprüfte, root-eigene Skriptfassung aus dem neuen Stand installieren. `sudo finanzen-aktualisieren` prüft die Bestände und erzeugt das systemd-Drop-in vor dem Neustart.
6. **Abnahme.** Ein Mitglied mit Zugang zu MND-001 sieht in der Auswahl nur seinen Mandanten. Lege für die Probe einen zusätzlichen Mandanten per `neuer-mandant.mjs` an. Für das Mitglied liefern dessen Startseite und die URL eines vorhandenen Testbelegs jeweils 404. Die Verwaltung zeigt die Abweisung im Sicherheitsprotokoll. Archivieren oder entfernen lässt sich anschließend der Testordner nach dem Stillstand. Die Kennung im Register lassen, damit sie nicht erneut vergeben wird. Danach `sudo finanzen-aktualisieren` ausführen, um das Drop-in an die vorhandenen Ordner anzupassen.
7. **Rückweg.** Dienst und SSH-Sitzungen wieder stoppen. Vor späteren Schreibvorgängen lässt sich das gesicherte alte Layout wiederherstellen. Andernfalls zuerst den neuen Stand sichern und die Ordner des ersten Mandanten mit der Generationsbasis zurück an die alten Orte verschieben. Alten Checkout, alte Unit und alte Forced Commands wiederherstellen, das Mandanten-Drop-in entfernen und systemd neu laden. Vor der Wiederfreigabe den alten Dienst und die Daten prüfen.

## Sicherung und Wiederherstellung (Review D.1)

Zwei Ebenen, die sich ergaenzen:

| Ebene | Was | Wie oft |
|---|---|---|
| Ganze VM | Hypervisor-Backup (z. B. Proxmox `vzdump`): System, Code, Daten, Konfiguration | taeglich, automatisch |
| App-Sicherung | Export „komplett“ (App: Export, oder `GET /m/<Kennung>/api/export/komplett`): alles, was fuer einen Wiederanlauf noetig ist | vor jedem groesseren Eingriff (Umzug, Migration), sonst nach Bedarf |

### Was die App-Sicherung enthaelt

Eine ZIP (ohne Kompression) mit:

| In der ZIP | Herkunft | Beim Wiederherstellen |
|---|---|---|
| `Daten/` | genau eine Generation des Bestands (ohne deren `MANIFEST.json`) | `<Datenort>/master/` |
| `Daten/buchungen.csv` | aus den Buchungen erzeugt, zum Lesen in Excel | entfaellt |
| `Belege/` | Belegablage | `<Datenort>/Belege/` |
| `Inbox/` | Inbox samt Originalquellen (`processed/`), Zwischenstaenden und Fehlern | `<Datenort>/inbox/` |
| `Importprofile/` | Importprofile | `<Datenort>/import-profile/` |
| `SICHERUNG.json` | Manifest: Zeitpunkt, Generation (`stand`), Code-Stand, Validator-Ergebnis derselben Generation, Bereiche, jede Datei mit Groesse | – |

Der Bestand stammt aus einer einzigen Generation (konsistenter Stand, ADR 0035); das Pruefergebnis im Manifest gilt fuer genau diese Generation. Belege und Inbox werden waehrend des Downloads gelesen; entsteht in dieser Zeit eine neue Generation (Import, Ablage), bricht der Download ohne gueltige ZIP ab. Dann einfach erneut exportieren. Nicht enthalten: Papierkorb, alte Generationen (Verlauf), zentrale Logo-Bibliothek (`logos/`, gemeinsam fuer alle Mandanten), Zugangsregister und Sicherheitsprotokoll, Server-Konfiguration (`/etc/finanzen`, Unit, SSH-Schluessel). Die stecken im VM-Backup.

### App-Sicherung pruefen und probeweise wiederherstellen

```
node app/tools/sicherung-pruefen.mjs finanzen-backup-<datum>.zip
node app/tools/sicherung-pruefen.mjs finanzen-backup-<datum>.zip --auspacken=/tmp/probe
node app/tools/validator.mjs /tmp/probe/master
```

Die erste Zeile prueft jede Datei gegen ihre CRC und gegen das Manifest. Die zweite packt im Aufbau eines Datenorts aus (nur in einen leeren Ordner). Die dritte prueft den ausgepackten Bestand. Für eine Wiederherstellung nach Sicherung und Stillstand den ausgepackten Bestand und seine Ablagen kontrolliert in den Ordner des gewünschten Mandanten übernehmen. Das getrennte Zugangsregister aus der VM-Sicherung wiederherstellen. Bei Bedarf mit ausdrücklich gesetztem `FINANZEN_MANDANT` erneut Generationen einrichten.

Beim Umzug und bei der Wiederherstellung dürfen Bestände außer dem Generationszeiger `aktuell` keine symbolischen Links enthalten.

### VM-Backup als Restore-Probe

So erprobt, ohne die laufende VM anzufassen (Platzhalter: `<vmid>` laufende VM, `<probe-id>` freie ID, `<archiv>` Backup-Datei):

1. Auf dem Hypervisor: `qmrestore <archiv> <probe-id> --storage <storage> --unique 1` (neue MAC-Adressen).
2. Vor dem Start das Netz der Probe trennen, damit sie nicht mit der echten VM kollidiert: `qm set <probe-id> --net0 <modell>,bridge=<bridge>,link_down=1`.
3. `qm start <probe-id>`, warten, bis der Gast-Agent antwortet (`qm agent <probe-id> ping`).
4. Daten pruefen, ohne Netz, ueber den Gast-Agenten:
   ```
   qm guest exec <probe-id> --timeout 300 -- sudo -u finanzen env FINANZEN_MANDANT=MND-001 node /opt/finanzen/app/tools/validator.mjs data/master
   qm guest exec <probe-id> --timeout 300 -- sudo -u finanzen env FINANZEN_MANDANT=MND-001 node /opt/finanzen/app/tools/deploy-pruefung.mjs rauchtest data/master
   ```
   Mit externem Datenort jeweils zusätzlich `FINANZEN_DATEN=<Datenort>` vor `node` setzen. Erwartet: „validation passed“ und dieselbe Buchungs- und Kontenzahl wie auf der echten VM.
5. Aufraeumen: `qm stop <probe-id> && qm destroy <probe-id> --purge 1`.

## MCP-Protokoll

Beim Start per SSH-Forced-Command geht stderr an den Client, nicht ins Journal. Der MCP-Server schreibt seine Metadaten darum zusaetzlich nach `<Datenort>/logs/mcp-<JJJJ-MM>.log` (ohne Datenort: `app/data/logs/`, von Git ausgeschlossen), eine Zeile je Ereignis:

```
2026-10-20T06:15:02.118Z s=3f9a01c2 pid=4711 tools/call status 126ms
```

Enthalten sind nur Zeit, Sitzungskennung (zufaellig je Start), Prozess, Methode, Werkzeugname, Dauer und Fehlerklasse, nie Argumente oder Inhalte. Namen, die nicht wie ein Name aussehen, erscheinen als `(ungueltig)`. Je Monat eine Datei; alte Monate loescht der Admin bei Bedarf. Kann der Server nicht schreiben (Rechte, Platte voll), laeuft er weiter und meldet das einmal auf stderr.

Nachsehen auf dem Server: `sudo -u finanzen tail -n 50 <Datenort>/logs/mcp-$(date +%Y-%m).log`.

## Caching (Review D.2)

Der App-Server liefert Finanzdaten, Lese-APIs, Belege, Inbox, Logos, `index.html`, `version.json` und `sitzung.json` mit `no-store`. Nur Code-Assets (Modulgraph ab `index.html`, `styles.css`) duerfen in den Browser-Cache:

- `index.html` haengt an ihre Einstiegsdateien `?v=<Inhaltshash>`. Passt der Parameter zum aktuellen Inhalt der Datei: `private, max-age=31536000, immutable`. Weil der Hash am Inhalt haengt, nicht am Commit, kann auch ein Deploy-Ruecksprung keinen falschen Stand festschreiben.
- Alle anderen Code-Assets: `no-cache` mit Inhalts-ETag; der Browser fragt jedes Mal kurz nach und bekommt `304` ohne Inhalt, solange sich die Datei nicht geaendert hat.

Komprimieren uebernimmt der Reverse-Proxy (z. B. Caddy `encode`); der App-Server komprimiert nicht. Haengt der Proxy beim Komprimieren etwas an den ETag, liefert die Revalidierung statt `304` jedes Mal `200`: kein Fehler, nur weniger Ersparnis (pruefen: `curl -sI -H 'Accept-Encoding: gzip' <url>/m/<Kennung>/views/<modul>.mjs`, dann mit `If-None-Match`).
