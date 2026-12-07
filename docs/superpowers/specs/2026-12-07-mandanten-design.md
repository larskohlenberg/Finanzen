# Mandanten, Benutzer und Zugriffsrechte – Entwurf

Stand: 2026-12-07, Entwurf zur Freigabe. Gilt fuer App-Server, MCP-Server, Werkzeuge und Betrieb.

## Absicht

Die App bildet heute genau einen Haushalt ab. Kuenftig soll sie mehrere, voneinander getrennte **Mandanten** fuehren: zuerst den heutigen Haushalt und einen Mandanten fuer die Eltern, spaeter weitere Familienmitglieder, Verwandte oder Freunde. Jeder Mandant ist ein vollstaendiges, eigenes Finanzmodell mit eigener Ablage.

Wer welchen Mandanten sieht, entscheidet ein **Berechtigungskonzept**: Der Eigentuemer sieht alle Mandanten und schaltet um. Weitere Haushaltsmitglieder sehen schon heute nur ihren eigenen Haushalt. Die Eltern sehen spaeter nur ihren Mandanten. Die Trennung gilt fuer jeden Zugangsweg, also auch fuer den KI-Zugang per MCP. Jeder Benutzer kann sich dort mit einem eigenen Schluessel oder per Anmeldung verbinden.

Massstab ist ein moegliches spaeteres **Produkt**: Die Trennung muss in Architektur, Zugriffen und Code sauber sein und nachvollziehbar bleiben, auch fuer Dritte.

## Ziele

1. Beliebig viele Mandanten mit neutraler, fortlaufender Kennung (`MND-001`, `MND-002`, …) und frei waehlbarem Anzeigenamen. Im Code steht nirgends ein bestimmter Mandant oder Haushalt.
2. Jeder Mandant hat seine vollstaendige eigene Ablage: Bestand (mit Generationen), Inbox, Importprofile, Papierkorb, Belege. Nichts davon wird zwischen Mandanten geteilt.
3. Ein Mandantenschalter in der Kopfleiste, wie heute Echt/Demo. Er zeigt nur die Mandanten, die der Benutzer sehen darf.
4. Authelia macht nur die Anmeldung (wer ist das?). Rechte (Admin ja/nein, welcher Mandant mit welchem Recht) stehen in der App.
5. Ein Admin-Bereich in der App. Admins legen dort Benutzer an, vergeben das Admin-Recht und ordnen Mandanten zu. Es kann mehrere Admins geben. Ein Admin kann auch ganz ohne Mandantenzugriff sein, also nur verwalten.
6. Selbstbedienung je Mandant: Jeder Benutzer erzeugt und widerruft dort seine MCP-Schluessel und sieht und trennt seine verbundenen KI-Programme.
7. Ein MCP-Zugang uebers Netz nach der Spezifikation 2026-07-28 (Streamable HTTP, zustandslos), getrennt nach Mandant. Zuerst mit persoenlichem Schluessel, danach mit Anmeldung per OAuth 2.1.
8. Ein Sicherheitsprotokoll, das Zugriffe, Abweisungen und Rechteaenderungen nachvollziehbar macht.

## Nicht-Ziele

- Keine Benutzer- und Passwortverwaltung in der App: Konten, Passwoerter und Passkeys bleiben bei Authelia.
- Keine mandantenuebergreifenden Auswertungen (etwa „Familie gesamt“). Eigene Entscheidung, siehe „Entscheidungen beim Schreiben“.
- Kein Abrechnungs-, Registrierungs- oder Mehrinstanzbetrieb fuer ein Produkt. Der Entwurf haelt nur den Weg dorthin offen.
- Kein Umbau der Persistenz (Dateien und Generationen bleiben, ADR 0035).

## Anti-Ziele (das waere ein Fehlschlag, auch wenn es laeuft)

- Ein Benutzer sieht oder laedt irgendetwas aus einem Mandanten ohne Recht darauf, auf irgendeinem Weg: Ansicht, Belegdatei per direkter Adresse, Export, Stand, Inbox, MCP-Werkzeug oder Fehlermeldung.
- Die Mandantenpruefung steckt nur in der Oberflaeche oder ist in jeder Route einzeln nachgebaut.
- Ein vergessenes Argument faellt still auf einen Mandanten zurueck.
- Ein Agent mischt Wissen ueber zwei Mandanten, etwa in seinem Gedaechtnis oder in einer Regel.
- Ein Schluessel kann mehr als sein Benutzer gerade darf.

## Ausgangslage

- **Speicherung in Dateien**: Ein Bestand ist ein Ordner mit JSON- und JSONL-Dateien, gesichert ueber Dateigenerationen (ADR 0035). Inbox, Importprofile, Papierkorb und Belege liegen daneben.
- **Datenort**: `FINANZEN_DATEN` legt fest, wo die Echtdaten liegen (ADR 0036). Werkzeuge und Agenten sprechen nur logische Pfade (`data/master`, `data/inbox/…`, `Belege/…`). Einzig `app/tools/lib/datenort.mjs` bildet sie auf die Platte ab. `app/tools/lib/bestand-orte.mjs` ordnet einem Bestand Inbox, Profile, Papierkorb und Belege zu. Nur `data/master` hat dabei eine Belegablage.
- **App-Server** (`app/server.mjs`): Er kennt fest zwei Quellen, `live` und `demo` (`datenDirs`, `?quelle=demo`). Belege, Inbox und Profile gibt es nur einmal. Die Web-App schreibt nichts ausser dem Inbox-Upload. Der Dienst laeuft mit `ProtectSystem=strict` und darf nur die Inbox schreiben.
- **Anmeldung**: Caddy mit Authelia davor. Der Server nimmt nur Anfragen vom Proxy mit `Remote-User` an und prueft dabei nur, *dass* jemand angemeldet ist, nicht *wer*.
- **MCP-Server** (`app/mcp/`): stdio, Protokoll bis 2025-06-18, je Prozess an genau einen Datenroot gebunden. Auf der VM ist er per SSH-Forced-Command mit `data/master --recht=schreiben` erreichbar, nur fuer den Eigentuemer.
- **Projektregel** „keine Audit-Logs“ (AGENTS.md, CONTEXT.md). Sie wird fuer den Zugriffsbereich bewusst geaendert, siehe Sicherheitsprotokoll.

## Architektur

Jede Anfrage laeuft durch einen zentralen **Eingang**. Er ist die erste Schicht im App-Server bzw. im MCP-Dienst, kein eigener Prozess. Erst er gibt einen **Mandantenkontext** heraus. Dahinter arbeitet der Code nur mit diesem Kontext.

```
Browser ─► Caddy + Authelia ─► App-Server
                                 │
                                 ▼
                     ┌──────────────────────────┐
                     │ Eingang (Zugriffsmodul)  │
                     │ 1. Wer?   Remote-User    │
                     │ 2. Wohin? Mandant aus URL│
                     │ 3. Darf er? zugang.json  │
                     └────────────┬─────────────┘
                     nein: 404 + Protokollzeile
                                  │ ja
                                  ▼
                  Mandantenkontext MND-002
                  data/master → …/mandanten/MND-002/master
                  Belege/     → …/mandanten/MND-002/Belege
                  data/inbox  → …/mandanten/MND-002/inbox
                                  │
                                  ▼
          Ansichten, Belege, Export, Upload (unveraendert)
```

- **Der Mandant steht als Praefix in der Adresse:** `/m/MND-002/…`. Hinter dem Praefix sind alle Adressen in jedem Mandanten gleich, zum Beispiel:
  - `/m/MND-002/#/vermoegen` (Ansicht)
  - `/m/MND-002/api/v1/…` (Lese-API)
  - `/m/MND-002/Belege/…` (Belegdateien)
  - `/m/MND-002/api/inbox/<datei>` (Upload)
  - `/m/MND-002/api/export/…` (Export)

  Es gibt keinen Mandanten im Sitzungs- oder Cookie-Zustand. Zwei Tabs mit zwei Mandanten arbeiten gefahrlos nebeneinander, Lesezeichen und Links sind eindeutig, und der Eingang prueft genau das, was in der Adresse steht.
- **Ausserhalb eines Mandanten** liegen nur:
  - die Startseite `/` mit Weiterleitung auf den zuletzt genutzten oder einzigen erlaubten Mandanten, sonst „Kein Zugang“;
  - der Admin-Bereich `/admin/…`, nur fuer Admins;
  - die Demo (`/demo/…`);
  - die statischen App-Dateien (Module, Styles, Vendor).
- **Upload und Export bleiben, wie sie sind, nur je Mandant:**
  - Der Upload braucht `schreiben` und landet in der Inbox genau dieses Mandanten.
  - Der Export braucht `lesen` und enthaelt Bestand und Belege genau dieses Mandanten, nie `zugang/` oder das Sicherheitsprotokoll. Diese sichert der Betrieb auf der VM.
- **MCP laeuft durch denselben Eingang.** Die Identitaet kommt dort aus Schluessel oder OAuth-Marke statt aus `Remote-User`, der Mandant aus der Adresse `/mcp/MND-002`. Beim SSH-Zugang kommen beide aus dem Forced Command. Danach ist alles gleich.
- **Die Ansichten im Browser** kennen den Mandanten nur als Praefix der Basisadresse. Ihr Code bleibt sonst unveraendert.

## Entwurf

### 1. Datenablage

```
<FINANZEN_DATEN>/
  zugang/
    zugang.json          Benutzer, Admin-Recht, Mandantenrechte, Schluessel (nur Hashes)
    mandanten.json       Kennung, Anzeigename, angelegt am
    sicherheit.jsonl     Sicherheitsprotokoll
  mandanten/
    MND-001/
      master/            Bestand samt Generationen (wie heute)
      inbox/  import-profile/  papierkorb/  Belege/
    MND-002/ …
  logs/
```

- **Logische Pfade bleiben, wie sie sind.** Innerhalb eines Mandanten heissen sie weiter `data/master`, `data/inbox/…` und `Belege/…`. Der Mandant ist ein ausdruecklicher Kontext, kein Teil des Pfads. `physisch()` und `bestandOrte()` bekommen den Mandanten als Pflichtangabe. Gespeicherte Belegverweise in den Daten bleiben dadurch gueltig, Werkzeugbeschreibungen und Agentenanleitungen bleiben weitgehend gleich, und der heutige Bestand wird nur verschoben, nicht umgeschrieben.
- **Demo** bleibt der versionierte Beispielbestand im Checkout. Sie ist kein Mandant, sondern ein eigener Schalter, und jeder angemeldete Benutzer darf sie sehen.
- **Kennung:** Neue Mandanten werden fortlaufend nummeriert. Eine Kennung wird nie neu vergeben, auch nicht nach dem Entfernen eines Mandanten.

### 2. Zugriffsmodul: die eine Pruefstelle

Ein neues Modul (Vorschlag `app/zugang/`, reine Funktionen plus duenne Ein- und Ausgabe) beantwortet fuer alle Zugangswege dieselbe Frage:

```
pruefe({ identitaet, mandant, recht }) -> { ok: true, kontext } | { ok: false, grund }
```

- **Identitaet** kommt aus `Remote-User`. Den Kopf akzeptiert der Server nur von der Proxy-IP, das gibt es schon. Beim MCP kommt sie aus Schluessel oder OAuth-Marke.
- **Rechte je Mandant:** `lesen` (alles ansehen, exportieren) oder `schreiben` (zusaetzlich Inbox-Upload in der Web-App und Schreibwerkzeuge im MCP). Dazu das Admin-Recht. Es gilt nur fuer den Admin-Bereich und gibt keinen Mandantenzugriff.
- **Standard ist „nein“.** Wer nicht in `zugang.json` steht, sieht nichts ausser einer Seite „Kein Zugang“.
- **Strukturell erzwungen:** Ein Mandantenkontext entsteht nur in diesem Modul. Datenzugriff (Snapshot-Quelle, `bestandOrte`, Belegablage, Inbox, Export) nimmt nur einen solchen Kontext an, keinen freien Pfad und keine freie Kennung. Neuer Code kommt dadurch nicht an Mandantendaten vorbei.
- **Antworten verraten nichts:** Fremde und nicht vorhandene Mandanten bekommen dieselbe Antwort. Fehlermeldungen enthalten keine fremden Kennungen oder Namen.
- **Rechte gelten sofort.** Jede Anfrage liest den aktuellen Stand von `zugang.json`, gecacht nur bis zur naechsten Aenderung der Datei. Ein entzogenes Recht wirkt also bei der naechsten Anfrage, auch fuer bestehende Schluessel.

### 3. Web-App

- **Mandant je Anfrage:** Jede Daten-API, jede Belegdatei, Export, Stand, Grunddaten und die Inbox tragen den Mandanten als Adresspraefix (siehe Architektur) und laufen durch das Zugriffsmodul.
- **Kopfleiste:** Die Mandantenauswahl zeigt nur erlaubte Mandanten. Bei genau einem erlaubten Mandanten ist sie ausgeblendet. Ein Wechsel behaelt Seite und Reiter und verwirft die Auswahl, wie heute beim Moduswechsel (`hashNachModuswechsel`). Der Echt/Demo-Schalter bleibt daneben.
- **Admin-Bereich** (eigene Ansicht, nur fuer Admins):
  - Benutzer eintragen, mit dem Authelia-Benutzernamen und einem Anzeigenamen.
  - Admin-Recht vergeben und entziehen. Der letzte Admin laesst sich nicht entfernen.
  - Mandantenrechte setzen (`lesen`, `schreiben`, keins).
  - Mandanten anzeigen und umbenennen.
  - Das Sicherheitsprotokoll ansehen.
- **Selbstbedienung „Zugaenge“** (je Mandant, fuer jeden Benutzer mit Recht darauf):
  - eigene MCP-Schluessel erzeugen, auflisten und widerrufen;
  - verbundene OAuth-Programme sehen und trennen (ab Etappe 3b);
  - die eigenen Ereignisse dieses Mandanten im Sicherheitsprotokoll sehen.
- **Schreib-Ausnahmen der Web-App:** Es bleiben genau drei. (1) Upload in die Inbox des Mandanten. (2) Admin-Bereich, nur `zugang.json` und `mandanten.json`. (3) Selbstbedienung, nur die eigenen Schluessel in `zugang.json`. Geschrieben wird nur per POST mit Origin-Pruefung (gibt es schon fuer den Upload), atomar ueber Temp-Datei und Umbenennen, unter einer Sperre. Der Dienst bekommt Schreibrecht nur auf `zugang/` und die Inboxen. An Bestand und Belege kommt er weiter nicht heran.

### 4. Agenten und Werkzeuge (CLI und stdio-MCP)

- **Regel 4 aus AGENTS.md wird erweitert:** Mandant und Bestand sind immer ausdruecklich benannt, nie geraten, nie ein Standardwert. Die CLIs bekommen eine Pflichtangabe `--mandant=MND-00x`. Fehlt sie bei einem Echtbestand, brechen sie ab. `data/demo` braucht keine.
- **stdio-MCP per SSH** bleibt fuer Betreuung und Betrieb. Der Forced Command nennt den Mandanten (`--mandant=MND-001`). Je Mandant gibt es eine eigene Zeile, also einen eigenen MCP-Eintrag beim Agenten. Ein Agent arbeitet so je Verbindung in genau einem Mandanten.
- **Wissen trennen:** Was ein Agent ueber einen Mandanten lernt, gehoert in dessen `agent_log.jsonl`. Ins globale Gedaechtnis und in `AGENTS.local.md` gehoeren nur Arbeitsweise und Betrieb, keine Fakten ueber Personen eines Mandanten. Die Agentenanleitungen (`app/docs/agent-context.md`, `app/mcp/vertrag.mjs`) sagen das ausdruecklich, und die Werkzeuge nennen den Mandanten in jeder Antwort.
- **Regeln entstehen je Mandant** aus dessen eigenem Bestand. Die bestehende Regel 6 („nie aus einem anderen Bestand uebernehmen“) gilt damit auch zwischen Mandanten.

### 5. MCP uebers Netz

**Etappe 3a, persoenlicher Schluessel**

- **Eigener Dienst** `finanzen-mcp` (eigene systemd-Unit, eigener Port), getrennt vom Webdienst, der weiter nur liest. Nur dieser Dienst darf Mandantenbestaende schreiben, und nur ueber die Fachwerkzeuge wie heute.
- **Protokoll 2026-07-28:**
  - Streamable HTTP, zustandslos, ohne `initialize`-Handshake und ohne Sitzungskennung.
  - Pflicht-Koepfe `Mcp-Method` und `Mcp-Name`. Der Server prueft sie vor dem Werkzeugaufruf gegen den Rumpf und protokolliert sie.
  - Die heutige stdio-Fassung bleibt daneben lauffaehig (`app/mcp/protokoll.mjs` kennt dann beide Versionen).
- **Ein Endpunkt je Mandant:** `https://<host>/mcp/MND-001`. Eine Verbindung ist damit genau ein Mandant, und ein Agent kann nicht innerhalb einer Verbindung Mandanten mischen.
- **Erreichbarkeit:** Der Endpunkt laeuft hinter Caddy, aber nicht hinter dem Authelia-Browser-Login, denn KI-Programme sind keine Browser. Er nimmt nur `Authorization: Bearer …` an, nie eine Marke in der Adresse.
- **Schluessel:**
  - Format: Praefix plus mindestens 32 Zufallsbytes.
  - Gespeichert wird nur der SHA-256-Hash. Wegen der hohen Entropie reicht ein schneller Hash, Vergleich in konstanter Zeit.
  - Gebunden an Benutzer, Mandant, Recht (hoechstens das eigene) und Ablaufdatum.
  - Angezeigt wird er genau einmal, zusammen mit einem fertigen Konfigurationsschnipsel fuer Claude Code oder Claude Desktop.
- **Jede Anfrage:** Hash nachschlagen, dann Ablauf, Widerruf und aktuelles Recht des Benutzers auf genau diesen Mandanten pruefen, erst dann das Werkzeug. Schreibwerkzeuge nur mit `schreiben`. Ein Schluessel kann nie mehr als sein Benutzer im Moment der Anfrage.
- **Mehrere Mandanten je Prozess:** Die Werkzeuge bekommen den Mandantenkontext je Anfrage, statt beim Start einen Datenroot festzulegen. Pfadschutz (`app/mcp/pfade.mjs`), Schreibsperre und Fingerabdruck gelten je Mandant.

**Etappe 3b, Anmeldung per OAuth 2.1**

- Der MCP-Dienst ist der geschuetzte Dienst (Resource Server) nach der Spezifikation:
  - Er veroeffentlicht Protected Resource Metadata (RFC 9728) je Mandanten-Endpunkt.
  - Er antwortet ohne gueltige Marke mit 401 und `WWW-Authenticate` samt `resource_metadata`.
  - Er nimmt nur Marken an, die fuer genau diesen Endpunkt ausgestellt sind (Zielangabe nach RFC 8707).
- **Aussteller der Marken:** Bevorzugt ist der OpenID-Connect-Anbieter von Authelia, dann gibt es eine einzige Anmeldung. Vor dem Bau ist zu klaeren, ob Authelia alles Noetige kann:
  - PKCE,
  - Zielangabe nach RFC 8707,
  - `iss` in der Antwort nach RFC 9207,
  - Client ID Metadata Documents oder dynamische Registrierung.

  Kann es das nicht, wird zwischen einem schlanken eigenen Aussteller in der App und einem anderen Anbieter neu entschieden, mit eigener ADR.
- Die Marke liefert die Identitaet. Das Recht entscheidet weiter allein das Zugriffsmodul. Verbundene Programme erscheinen in der Selbstbedienung und lassen sich dort trennen.

### 6. Sicherheitsprotokoll

- **Eine Datei** `zugang/sicherheit.jsonl`, ausserhalb aller Mandanten. Je Zeile: Zeit, Ereignis, Benutzer, Mandant, Zugangsweg (Web, MCP-Schluessel, OAuth, SSH), Ergebnis, Grund.
- **Ereignisse:**
  - erstes Oeffnen eines Mandanten je Benutzer und Tag;
  - jede Abweisung;
  - jede Rechte- und Adminaenderung;
  - Schluessel erzeugt, widerrufen oder abgelaufen;
  - erste Nutzung eines Schluessels je Tag und jeder schreibende MCP-Aufruf;
  - OAuth-Verbindung hergestellt oder getrennt.
- **Nie im Protokoll:** Finanzinhalte, Betraege, Dateinamen von Belegen oder Schluessel.
- **Einsicht:** Admins sehen alles. Andere Benutzer sehen in der Selbstbedienung nur ihre eigenen Ereignisse des Mandanten.
- **Aufbewahrung** 12 Monate, aeltere Zeilen werden beim Schreiben abgeschnitten.
- **AGENTS.md und CONTEXT.md:** „Keine Audit-Logs“ gilt weiter fuer Finanzdaten. Der Zugriffsbereich hat bewusst ein Sicherheitsprotokoll (eigene ADR).

### 7. Betrieb und Umzug

- **Umzug auf der VM** nach dem Muster von `docs/betrieb.md` (Sicherung, Stillstand, Kopie, Vergleich, Rueckweg):
  - `master/`, `inbox/`, `import-profile/`, `papierkorb/` und `Belege/` ziehen nach `mandanten/MND-001/`.
  - Danach wird `zugang.json` angelegt:
    - Eigentuemer: Admin und `schreiben` auf MND-001.
    - Die anderen heutigen Authelia-Benutzer: `schreiben` auf MND-001, wie heute (Upload).
  - Generationszeiger und Hardlinks muessen den Umzug ueberstehen. Der Vergleich prueft das.
- **Deploy-Skript** (`ops/aktualisieren.sh`): Validator und Rauchtest je Mandant, beide Units neu starten. Sicherung und Export je Mandant plus `zugang/`.
- **Systemd:** Der Webdienst darf schreiben in `zugang/` und die Inboxen. Der MCP-Dienst darf schreiben in `mandanten/` und in das Sicherheitsprotokoll.
- **Authelia-Benutzernamen sind der Schluessel der Zuordnung.** Wird ein Benutzer in Authelia umbenannt, muss der Admin die Zuordnung nachziehen. Der Admin-Bereich zeigt eingetragene Benutzer, die sich seit 90 Tagen nicht angemeldet haben.

### 8. Erreichbarkeit (gestuft)

- **Bis Etappe 3b:** Alles bleibt nur aus dem Heimnetz erreichbar, wie in ADR 0028. Web-App und MCP-Endpunkt sind keine Ausnahme.
- **Dritte ausserhalb des Heimnetzes** (zuerst die Eltern) kommen per VPN (WireGuard oder Tailscale) ins Heimnetz, mit eigenem Zugang je Person und nur zum Proxy, nicht ins ganze Netz. Programme, die aus der Cloud zugreifen (claude.ai, mobile Clients), erreichen den MCP-Endpunkt in dieser Stufe nicht. Das ist bewusst so.
- **Oeffentliche Oeffnung ist Etappe 4**, eine eigene, spaetere Etappe mit eigener Haertung:
  - Begrenzung der Anfragen je Quelle und je Schluessel;
  - Sperre nach Fehlversuchen;
  - Benachrichtigung bei auffaelligen Abweisungen;
  - Schutz beim Abruf fremder Client-Metadaten (keine Abrufe ins eigene Netz);
  - oeffentlich erreichbare OAuth-Adressen.

  Sie ersetzt ADR 0028 in diesem Punkt durch eine neue ADR.
- **Gebaut wird von Anfang an so**, dass die Oeffnung danach nur noch Konfiguration ist: Proxy-Regeln und Adressen kommen aus der Konfiguration, nichts im Code setzt das Heimnetz voraus.

### 9. Etappen

| Etappe | Inhalt | Nutzbar danach |
|---|---|---|
| 1 | Mandantenkontext in `datenort`, `bestandOrte`, Server (N Mandanten statt `live`), Werkzeuge (`--mandant`), stdio-MCP, Deploy, Sicherung; Umzug auf MND-001 | Bestand liegt als MND-001, alles laeuft wie bisher |
| 2 | Zugriffsmodul, Auswertung von `Remote-User`, Mandantenschalter, Admin-Bereich, Sicherheitsprotokoll, Testmatrix | Rechte je Benutzer; zweiter Mandant kann angelegt werden |
| 3a | MCP-Dienst uebers Netz (Protokoll 2026-07-28), Schluessel, Selbstbedienung | Jeder Benutzer verbindet sein KI-Programm mit seinem Mandanten |
| 3b | OAuth 2.1 (nach Klaerung des Ausstellers) | Verbinden per Anmeldung statt Schluessel |
| 4 | Oeffentliche Erreichbarkeit mit Haertung (Abschnitt 8) | Zugriff ohne VPN, auch fuer Cloud-Programme |

- **Etappe 1 und 2** gehen zusammen live. MND-002 wird erst danach angelegt. So sieht niemand zwischendurch einen Mandanten, der ihm nicht gehoert.
- **Je Etappe** eine ADR in `docs/adr/` mit verworfenen Alternativen.
- **Testmatrix** (Etappe 2, ausgebaut in 3a): Benutzer (Eigentuemer, Haushaltsmitglied, Eltern, reiner Admin, Unbekannter) × Mandant (eigener, fremder, nicht vorhandener, Demo) × jeder Zugangsweg. Erwartet wird je Zelle Erlaubnis oder Abweisung samt Protokollzeile. Die Matrix laeuft in der CI. Testdaten bleiben erfunden.

## Dem Bauenden ueberlassen

- Wie sich die Schreibrechte des Webdienstes in systemd ausdruecken lassen. Bedingung: nur `zugang/` und die Inboxen. Notfalls liegen die Inboxen dafuer an einem gemeinsamen Ort je Mandant ausserhalb von `mandanten/`.
- Die Ablage bei lokaler Entwicklung ohne `FINANZEN_DATEN`. Bedingung: gitignored, nie im versionierten Baum.
- Die Caddy-Route fuer `/mcp/*`, also vorbei am Authelia-Browser-Login, mit TLS und Groessenbegrenzung. Bis Etappe 4 bleibt sie wie alles andere auf Heimnetz und VPN beschraenkt.
- Die Wahl zwischen WireGuard und Tailscale.
- Cache je Mandant und seine Grenzen im Speicher.

## Entscheidungen beim Schreiben (bitte pruefen)

- **Keine Gesamtsicht ueber Mandanten.** Eine Auswertung „Familie gesamt“ ist nicht Teil dieses Vorhabens.
- **Demo ist kein Mandant**, sondern bleibt ein eigener Schalter, sichtbar fuer alle Angemeldeten.
- **Nur zwei Rechtestufen:** `lesen` und `schreiben`. In der Web-App bedeutet `schreiben` heute nur den Inbox-Upload.
- **Neue Mandanten anlegen per Werkzeug**, durch einen Admin mit Agent oder CLI, nicht per Klick im Admin-Bereich. Der Webdienst bekommt so kein Schreibrecht auf Mandantenordner. Der Admin-Bereich zeigt und benennt Mandanten nur.
- **Die heutigen weiteren Benutzer** bekommen beim Umzug `schreiben` auf MND-001, so wie sie heute hochladen koennen.
- **Schluessel laufen standardmaessig nach 90 Tagen ab**, hoechstens nach 365.
- **Ein MCP-Endpunkt je Mandant** statt eines Endpunkts mit Mandant als Werkzeugargument.
- **Sicherheitsprotokoll:** 12 Monate Aufbewahrung. „Mandant geoeffnet“ wird nur einmal je Tag protokolliert.
- **Betriebszugaenge ohne angemeldeten Benutzer.** Der SSH-Forced-Command nennt neben dem Mandanten auch den Benutzer (`--benutzer=<Authelia-Name>`) und laeuft durch `pruefe()`. Ein SSH-Schluessel kann damit nie mehr als sein Benutzer. CLIs, die ein Betreiber direkt auf der VM aufruft, und die Skripte fuer Deploy, Sicherung und Restore-Probe laufen mit der ausdruecklichen Identitaet `betrieb` und werden protokolliert. Die Regel „Kontext nur aus dem Zugriffsmodul“ gilt an den Grenzen (Web, MCP uebers Netz, MCP per SSH). Werkzeuge und Tests nehmen intern weiter einen Datenroot, muessen fuer Echtbestaende aber den Mandanten nennen.
- **Protokollversionen am Netz-Endpunkt.** Er spricht 2026-07-28 und zusaetzlich den vorigen Streamable-HTTP-Ablauf (mit `initialize` und Sitzungskennung) fuer Programme, die die neue Fassung noch nicht koennen. Welche das sind, wird zu Beginn von Etappe 3a mit Claude Code, Claude Desktop und Codex ausprobiert. Die verbindliche Fassung der Spezifikation wird mit Versionsdatum und Link in der ADR festgehalten.
- **Neuinstallation und lokaler Betrieb.** `neuer-bestand` legt bei einer neuen Installation MND-001 und `zugang.json` mit einem ersten Admin an, der Einrichtungsweg in AGENTS.md wird entsprechend angepasst. Ohne Proxy startet der Server nur mit der ausdruecklichen Option `--lokal`. Er laeuft dann mit der Identitaet `lokal` (Admin, alle Mandanten) und schreibt das ins Startprotokoll. Ohne die Option und ohne Proxy-Angabe startet er nicht. Es gibt also keinen stillen Rueckfall.

## Bewusst nicht so bauen

Leitplanken, damit die Umsetzung nicht zu verworfenen Wegen zurueckkehrt. Die Begruendungen kommen in die ADRs der Etappen.

- Keine zweite App-Instanz je Mandant. Es gibt eine Instanz mit Mandantenschalter.
- Kein gemeinsamer Bestand mit Mandantenfeld und Filter. Jeder Mandant hat seinen eigenen Ordner.
- Keine Rechte ueber Authelia-Gruppen. Authelia meldet nur an, die Rechte stehen in der App.
