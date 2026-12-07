# App

Ziel: Eine geschuetzte Web-App, die ueber einen Webserver aus dem Verzeichnis `app/` ausgeliefert wird und ihre fuehrenden Daten zur Laufzeit aus `data/master/` laedt (ueber den App-Server, siehe „Datenstand“).

## Grundregeln

- Keine Build-Pipeline.
- Keine externen Runtime-Abhaengigkeiten.
- Fuehrende Daten liegen je Mandant unter `<Datenort>/mandanten/<Kennung>/master/`; der Browser holt per `fetch()` die Grunddaten (ohne Buchungen und Transfers) und je Ansicht die schmalen Lese-APIs vom App-Server.
- Inhalte unter `data/` und `Belege/` bleiben lokal und werden nicht versioniert; im Repository liegt nur die Ordnerstruktur.
- Die App schreibt keine Masterdaten; Agenten und Betriebstools schreiben gegen Schemas und Validator. Einziger Schreibweg der App ist **Hochladen** in `data/inbox/` (ADR 0028).
- Persistenz fuer Finanzdaten erfolgt nicht ueber versteckte Browser-Speicher.
- UI-Praeferenzen wie Sprache und Darstellung duerfen lokal gespeichert werden.

## Wichtige Dateien

```text
app/server.mjs
app/index.html
app/styles.css
app/main.js
app/data-loader.mjs
app/stand.mjs
app/stand-wechsel.mjs
app/i18n.js
app/data/mandanten/<Kennung>/master/
app/tools/
app/schemas/
```

## Betriebsmodus

Die App läuft **nur über einen Webserver**, nicht per `file://`-Doppelklick: `main.js` ist ein ES-Modul und lädt Masterdaten per `fetch()`. Browser blockieren diese Betriebsart unter `file://`.

Der App-Server liefert die Oberfläche und Bestands-APIs unter `/m/<Kennung>/` aus. Uploads gehen in die Inbox dieses Mandanten. Die Verwaltung liegt unter `/admin/`.

```bash
node app/server.mjs --lokal
```

Die Demo lässt sich unter `http://127.0.0.1:8000/demo/` öffnen. Im Serverbetrieb liefert der Reverse Proxy die Anmeldung, die App prüft die Rechte je Anfrage. Der SSH-Einstieg für Agenten bindet jede Sitzung an einen Benutzer und Mandanten. Die Versionsanzeige in der Seitenleiste liest den beim Deploy geschriebenen Stand. [Betrieb und Umzug](../docs/betrieb.md)

### Sitzungsschutz

Weil die App alle Daten in den Browser laedt, schuetzt `app/sitzung.mjs` die offene Seite:

- **Inaktivitaetssperre:** Nach `sperre_minuten` (Standard 5) ohne Maus-, Tastatur-, Touch- oder Scroll-Ereignis verwirft die App den geladenen Bestand, ersetzt die Oberflaeche und meldet beim Auth-Dienst ab. Ein verborgener Tab zaehlt als inaktiv; gemessen wird per Uhrzeit-Differenz, weil Browser Timer im Hintergrund drosseln.
- **Anmeldepruefung:** Jede Minute und bei Rueckkehr in den Tab fragt die App `version.json` ohne Weiterleitung ab. Eine Weiterleitung zur Anmeldeseite oder 401/403 heisst: Anmeldung abgelaufen, Bestand verwerfen und neu laden. 404 (lokal ohne `version.json`) und Netzwerkfehler sperren nicht.
- **Abmelden:** Knopf unten in der Sidebar (mobil im Mehr-Menue), nur mit konfigurierter Logout-URL.

Die Werte stehen in `app/sitzung.json` (gitignored, `{"abmelden_url": "...", "sperre_minuten": 5}`). Auf der VM schreibt sie `finanzen-aktualisieren` aus `FINANZEN_ABMELDEN_URL` und `FINANZEN_SPERRE_MINUTEN` in `/etc/finanzen/app.env` (Vorlage `ops/systemd/app.env.beispiel`). Die Logout-URL hat die Form `https://auth.<domain>/logout?rd=<url-kodierte App-URL>`; der Auth-Dienst folgt `rd` nur innerhalb seiner geschuetzten Domain. Lokal fehlt die Datei: Die App sperrt dann nur und laedt neu, ohne Abmelden-Knopf.

### Datenstand

Der Browser laedt den Bestand nicht als einzelne Dateien, sondern als Grunddaten vom App-Server (`app/stand.mjs`); Buchungen und Transfers bleiben auf dem Server:

- `GET /api/v1/stand[?quelle=demo]` liefert eine Kennung des aktuellen Datenstands: im Generationsbestand (ADR 0035) `g<Generations-Id>-f<Format>`, im einfachen Ordner ein Hash ueber Inode, Groesse und Aenderungszeit der Bestandsdateien.
- `GET /api/v1/grunddaten[?quelle=demo]` liefert die Bestandsdateien (`BESTAND_TEILE` in `app/data-loader.mjs`) ohne Buchungen, Transfers und Importauftraege (`NUR_SERVER` in `app/stand.mjs`), als `logos` nur die Logo-Eintraege, die Daten des Mandanten treffen (zentrale Bibliothek plus Abweichungen, ADR 0043), dazu je Regelzahlung das von ihren Buchungen geerbte Logo (`regelzahlung_logos`) und den Validator-Befund, mit `ETag` = Stand. Fragt der Browser mit `If-None-Match` und der Stand ist gleich, kommt `304`. Die Antwort bleibt `no-store`.
- Die Bestandsdateien selbst liefert der Server nicht statisch aus; nur die Logos unter `data/<bestand>/logos/`: beim Mandanten aus der zentralen Bibliothek und nur fuer die Domains seiner Grunddaten, in der Demo aus deren Bestand.
- Grunddaten, Lese-APIs, Logos und `/api/export` lesen je Anfrage aus einer Lease auf eine Generation (`app/tools/lib/lesestand.mjs`), ebenso Validator-CLI, Pruefbericht und die MCP-Lesewerkzeuge. `data/master` darf dafuer ein Symlink auf `<basis>/aktuell` sein (Layout nach der Migration); ein einfacher Ordner wird direkt gelesen. Der Datenexport packt genau eine Generation samt `MANIFEST.json`.

Bei jedem Klick, bei Navigation und bei Rueckkehr in den Tab fragt die App den Stand ab (hoechstens alle 1,5 Sekunden, `app/stand-wechsel.mjs`). Ist er neu, laedt sie die Grunddaten und ersetzt sie ohne Seiten-Reload: Ansicht, Filter und Auswahl bleiben, abgeleitete Zwischenspeicher rechnen neu. Den Validator-Befund fuer Status-Chip und Fehlerbanner rechnet der Server, mit derselben Logik wie das CLI. Einen eigenen Knopf zum Neuladen gibt es deshalb nicht mehr; nur der Fehler-Chip „Status nicht geladen“ holt Grunddaten und Lese-APIs erneut, ebenfalls ohne Reload.

Schmale Lese-APIs je Ansicht (E1 Schritt 8, `app/lese-api.mjs`): `GET /api/v1/<ansicht>[?quelle=demo&...]` rechnet aus dem geparsten Bestand des aktuellen Stands genau das, was eine Ansicht zeigt, mit denselben reinen Rechenmodulen wie bisher der Browser. Umgestellt sind die Transaktionen (`/api/v1/transaktionen`: Filter, Sortierung, Seite, Sprung zu einer Buchung per `zeige`, Detail der Auswahl; Logik in `app/transaktionen-abfrage.mjs`) die Regelwirkung der Stammdaten (`/api/v1/regelwirkung`), die Kennzahlen der Uebersicht (`/api/v1/uebersicht`, `app/uebersicht-modell.mjs`), die Liquiditaet (`/api/v1/liquiditaet`, `app/liquiditaet-modell.mjs`), Plan & Ist (`/api/v1/plan-ist`, `app/plan-ist-modell.mjs`), die Vermoegensseite (`/api/v1/vermoegen`, `app/vermoegen-modell.mjs`: Nettovermoegen, offene Punkte, Verlauf, Monate und Investitionen der Immobilien), die Werte der Konten fuer Vermoegen und Stammdaten (`/api/v1/konten`, `app/konten-modell.mjs`), die Vorsorge (`/api/v1/vorsorge`, `app/vorsorge-modell.mjs`), Startbestand und Prognose-Hinweise der Szenarien (`/api/v1/szenarien`, `app/szenarien-modell.mjs`; die Szenariorechnung selbst laeuft im Browser), die Pruefungen (`/api/v1/checks`, `app/checks-modell.mjs`), die Buchungen je Dokument (`/api/v1/belegverweise`), der Importbericht (`/api/v1/importe`: Importauftraege aus dem Stand und wartende Inbox-Dateien mit Status, `app/tools/lib/importstand.mjs`; Auftraege bleiben wie Buchungen nur auf dem Server) und die Zaehler samt naechster Agentenaktion der Kopfleiste (`/api/v1/kopfleiste`, `app/kopfleiste.mjs`). Im Browser haelt `app/api-daten.mjs` die Antworten je Ansicht; bei neuem Stand werden sie verworfen und nur fuer die aktive Ansicht neu geholt, bei der Sitzungssperre geleert. Termine, Fristen, Darlehen, Wertstaende und die Stammdatenlisten brauchen keine Buchungen und rechnen aus den Grunddaten.
