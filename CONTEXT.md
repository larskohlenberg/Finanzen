# Context

Glossar der fachlichen Begriffe. Keine Implementierungsdetails, keine Schemas, keine Entscheidungen — nur die Sprache.

## Pfadkonvention

Produktive App-Daten und Belege liegen je Mandant unter `<Datenort>/mandanten/<Kennung>/`. Fachliche Pfade sind logisch. `data/master/…` und `Belege/…` beziehen sich auf den ausdrücklich gewählten Mandanten. Schemas und Werkzeuge liegen im App-Raum.

- **Mandant** – ein eigenständiges Finanzmodell mit eigener neutraler Kennung, eigenem Bestand und eigenen Ablagen.
- **Benutzer** – eine über die Anmeldung identifizierte Person. Der Authelia-Benutzername verbindet Anmeldung und App-Eintrag.
- **Recht** – `lesen` oder `schreiben` für einen bestimmten Mandanten. Schreiben schließt Lesen ein.
- **Admin** – darf Benutzer und Rechte verwalten. Mandantenrechte werden separat vergeben.
- **Sicherheitsprotokoll** – Ereignisse über Zugriff und Rechteänderungen. Die Protokolldatei gehört zum Zugriffsbereich.

## Person

Eine natuerliche Person mit eindeutiger Identitaet (`person_id`). Reine Identitaetsentitaet: keine Rollen wie "Kind", "Erwachsen" oder "Haushalt". Lebensphasen werden ueber Ereignisse und Erwerbsstatus abgebildet, nicht ueber ein Rollenfeld.

## Konto

Bankkonto oder Depot. Hat eine **Inhaberliste** (`inhaber_person_ids`) — alle Inhaber sind **gleichberechtigt**, ohne Quoten. Begruendung: die Bank kennt keine wirtschaftlichen Quoten an einem Konto; ein Gemeinschaftskonto ist gemeinschaftlich.

## Kontoreferenz

Eine externe, vom Anbieter vergebene Kennung eines Kontos oder Depots — vorzugsweise die **vollstaendige** IBAN bzw. Depotnummer, damit die Referenz eindeutig und vollstaendig ist. Sie dient der Wiedererkennung durch Nutzer und Agenten, nicht der Berechnung (die fachliche Identitaet im Modell traegt `konto_id`). Eine maskierte Form (z. B. nur Endziffern) ist zulaessig, wo die volle Kennung nicht vorliegt; sie ist aber nicht mehr die bevorzugte Form. Hintergrund: Die produktiven Daten unter `data/` sind nicht versioniert und liegen nur lokal bzw. auf dem zugriffsgeschuetzten Webserver — eine vollstaendige IBAN im Masterdatensatz ist in diesem privaten Kontext akzeptiert.

## Immobilie

Hat **Eigentumsanteile** mit Quoten als **exakten Bruch** (`eigentumsanteile: [{person_id, zaehler, nenner}]`, Summe = 1). Anders als beim Konto, weil hier reale, ungleiche Eigentumsverhaeltnisse existieren (Beispiel: 2/3 zu 1/3 im Grundbuch). Bruch statt Dezimalzahl, weil Grundbuch-Quoten Brueche sind und die Summenpruefung so exakt als Integer-Arithmetik laeuft (keine Float-/Rundungsunschaerfe, passt zur Cent-Integer-Philosophie). Anzeige als "2/3" oder "66,7 %" ist reine Darstellung.

**Anschaffung vs. Marktwert** sind verschiedene Dinge. *Anschaffungskosten* (Kaufpreis laut Kaufvertrag, ohne Nebenkosten — die ggf. in `bemerkung`) und *Anschaffungsdatum* sind eine **fixe historische Tatsache** (normales Feld, kein Zeitwert). Das **Anschaffungsdatum** ist das Datum des **notariellen Kaufvertrags** (Beurkundungstag), bewusst nicht Uebergabe/Nutzen-Lasten-Wechsel und nicht Grundbucheintragung (steuerlich massgeblich, z. B. 10-Jahres-Frist §23 EStG). Der *Marktwert* ist dagegen ein zeitveraenderlicher **Zeitwert** (`feld = marktwert`, fortschreibbar). Die Differenz ist die Wertentwicklung.

Die Quoten sind primaer **Darstellung/Metadaten**; das Nettovermoegen ist eine Gesamt-/Haushaltssicht und wird **anteilsgewichtet** ueber Haushaltspersonen gerechnet (heute faktisch 100 %, solange alle Miteigentuemer zum Haushalt gehoeren). Ein **externer Miteigentuemer** (ausserhalb des Haushalts) wird **nicht** als Person modelliert — das wuerde ueber ein Rollen-/Haushalts-Flag den als Nicht-Entitaet verworfenen Haushalt durch die Hintertuer einfuehren. Stattdessen als expliziter Anteilseintrag **ohne** `person_id`, z. B. `{zaehler, nenner, extern: true, bezeichnung}`. Das Nettovermoegen zaehlt nur Anteile **mit** `person_id`. Dieser externe Fall wird erst bei Bedarf gebaut (YAGNI); die anteilsgewichtete Rechnung greift dann sofort.

## Weiterer Vermoegenswert

Bewerteter Besitz, der weder Konto/Depot noch Immobilie ist — z. B. Edelmetall (Gold/Silber) oder eine Firmenbeteiligung. **Eine** erweiterbare Entitaet (`vermoegenswerte.json`) mit `typ` (`edelmetall | beteiligung | sonstiges`), nicht je Klasse eine eigene Datei — analog zur parametrisierten Regelzahlung/Darlehen statt Subtyp-Duplikaten. Hat Eigentumsanteile mit Quoten wie die Immobilie (inkl. externem-Miteigentuemer-Muster). Der Wert ist **nicht** aus Transaktionen berechenbar und lebt als Zeitwert (`feld = marktwert`, `qualitaet = belegt | geschaetzt`). Geht anteilsgewichtet ins Nettovermoegen ein. Nicht zu verwechseln mit der als Nicht-Entitaet verworfenen `vermoegen.json` (das war die *aggregierte* Vermoegenssicht, die berechnet entsteht).

## Darlehen

Eine verzinste Verbindlichkeit mit Tilgung (privat: Annuitaetendarlehen). Stammdaten: Anfangsbetrag, Anfangsdatum, Nominalzins, Sollrate, Rhythmus (`{einheit, intervall}` wie bei der Regelzahlung), optional Bezug zu Immobilie und zum belastenden Konto. Optionale Vertragsdaten wie `zinsbindung_bis`, `laufzeit_bis` und `restschuld_laufzeitende` duerfen dokumentiert werden; sie ersetzen keinen Restschuld-Anker. Die **Restschuld** ist kein gepflegter laufender Wert, sondern wird aus einem belegten Anker + Tilgung berechnet (siehe ADR 0013). Endfaelliges und 0%-Darlehen sind Sonderwerte derselben Struktur (kein eigenes Typ-Feld). Geht mit der Restschuld als Passivum ins Nettovermoegen ein. Status: `aktiv | abgeloest`.

## Nettovermoegen

Berechnete Gesamt-/Haushaltssicht: Aktiva (liquide Konten + Depotwerte + anteilsgewichtete Immobilien/Vermoegenswerte) minus Passiva (Darlehen-Restschulden). **Nie** ein gepflegter oder gespeicherter Wert — immer beim Laden berechnet, mit sichtbarer Datenqualitaet (belegt/geschaetzt/fehlend). Keine Aufteilung pro Person (siehe ADR 0014). Bargeld zaehlt nicht (bewusster blinder Fleck).

## Haushalt

**Kein Konzept im Modell.** Aggregation "Familie/Haushalt" entsteht ausschliesslich als View (alle Konten zusammen, gefiltert nach Kategorie), nicht als Entitaet. Begruendung: ein Ehepaar + Kinder braucht keine zusaetzliche Aggregationsentitaet; Gemeinschaftskonten erledigen das durch ihre Inhaberliste.

## Stammdaten

Relativ stabile Bezugsdaten des Finanzmodells, z. B. Personen, Konten und Kategorien. Sie werden selten geaendert und geben **Bewegungsdaten** ihren fachlichen Rahmen.

## Bewegungsdaten

Regelmaessig hinzukommende kontobezogene Ereignisdaten, z. B. **Transaktionen** und **Transfers**. Sie werden gegen **Stammdaten** referenziert und sind der primaere Gegenstand von Review und Import.

## Cashflow-Traeger

Wirtschaftlicher Traeger einer Transaktion folgt dem **Konto**, nicht der Person. Keine fiktive Quotenverteilung pro Buchung. "Wer hat das bezahlt" beantwortet sich ueber die Inhaberliste des Kontos.

## Fuer Person

Wem eine Buchung zugutekommt (`fuer_person_id`), z. B. der Vereinsbeitrag eines Kindes. **Orthogonal zum Cashflow-Traeger:** wer bezahlt hat, folgt weiter dem Konto; die Person sagt nur, fuer wen. Hoechstens eine Person je Buchung, keine Aufteilung; ohne Person heisst fuer die Familie oder gemeinsam. Eine Person braucht dafuer kein Konto. Gesetzt wird sie aus der **Regelzahlung** der Buchung oder aus einer **Kategorisierungsregel** mit `fuer_person_id`, oder von Hand; die Handentscheidung (`fuer_person_herkunft: manuell`) hat Vorrang und kann auch bewusst „keine Person" sein. Die Kategorie bleibt davon unberuehrt: Sport eines Kindes ist Sport, das Kind steht in der Person (ADR 0039).

## Transaktions-ID und Deduplikation

`transaktion_id` ist ein **opaker** Identifier ohne Informationsgehalt: `TXN-<uuid>` (UUID v4). Bewusst **kein** Datum und **keine** laufende Nummer im Identifier — er ist eindeutig, gibt aber nichts ueber Zeitpunkt oder Reihenfolge der Buchung preis (auch nicht in Deep-Link-URLs). `transfer_id` analog: `TRF-<uuid>`. Das Praefix bleibt nur als Typ-Kennung. Zusaetzlich traegt jede Transaktion einen `dedupe_hash`. Beim Import prueft die Import-Pipeline, ob der Hash bereits existiert; wenn ja, wird der Datensatz uebersprungen.

Der Hash wird **zweistufig** gebildet (siehe ADR 0007):
- Liefert die Bank eine eindeutige Buchungsnummer (`bank_referenz`, z. B. Ende-zu-Ende-ID), basiert der Hash **nur** auf `(konto_id, bank_referenz)`. Das ist die staerkste Eindeutigkeit und ueberlebt Umformatierungen des Verwendungszwecks zwischen zwei Exports.
- Fehlt `bank_referenz`, basiert der Hash auf `(konto_id, buchungsdatum, betrag, gegenpartei, verwendungszweck)`.

Die Freitextfelder `gegenpartei` und `verwendungszweck` werden vor dem Hash **leicht normalisiert** (trim, Mehrfach-Whitespace kollabieren) — aber **nicht** lowercased oder von Sonderzeichen befreit. Begruendung: zu starke Normalisierung wuerde knapp verschiedene Buchungen verschmelzen und damit echte Buchungen still verschlucken — der schlimmste Fehlerfall.

Wenn eine Bank `bank_referenz` nicht stabil ueber Re-Exports vergibt, laesst der Agent das Feld bewusst weg, damit der Freitext-Hash greift. Das ist ein Pruefpunkt beim ersten Import einer neuen Bank.

Zwei Praezisierungen (siehe ADR 0007, Stand 2026-06-09): (1) Eine `bank_referenz` wird nur als Schluessel genutzt, wenn sie im Importlauf **dateiweit eindeutig** ist — manche Banken vergeben dieselbe Referenz auf verschiedenen Buchungen; nicht-eindeutige Referenzen fallen auf den Freitext-Hash zurueck. (2) Der Hash-Abgleich prueft gegen den **Bestand**, nicht innerhalb desselben Auszugs: zwei gleich aussehende Zeilen eines amtlichen Auszugs sind reale Buchungen, keine Importdublette. Sind sie in allen Quellfeldern identisch, erhaelt das zweite Vorkommen einen deterministisch disambiguierten `dedupe_hash` (Inhalte unveraendert), weil der Validator eindeutige Hashes verlangt.

Banken liefern Auszuege in unterschiedlichen Formaten — die Normalisierung in die Standardform ist Aufgabe des Import-Agenten, nicht des Datenmodells.

## Transaktion

 Buchung auf einem Konto. Hat immer einen `kategorisierung_status` (`offen | vorgeschlagen | bestaetigt | abgelehnt`). Die `kategorie_id` ist **optional**: nur wenn der Status `bestaetigt` ist, muss eine Kategorie gesetzt sein. Transaktionen mit offener Kategorie werden nicht ueber eine Pseudo-Kategorie versteckt — sie sind als **Kategorie offen** sichtbar.

Kein separates Feld `cashflow_wirkung` an der Transaktion. Die Wirkung ergibt sich aus dem Vorzeichen des `betrag`-Feldes plus dem Flag `ist_transfer` (Transfers sind cashflow-neutral). Die Kategorie steuert die fachliche Klassifikation, nicht das Vorzeichen.

Eine Transaktion kann ueber `regelzahlung_id` genau **eine** erwartete **Regelzahlung** erfuellen; eine Regelzahlung kann ueber die Zeit von vielen Transaktionen erfuellt werden. Die Zuordnung ist explizit: ein Tool folgt von einer **Ankerbuchung** (die Buchung, die die Regelzahlung an ihrem Ankerdatum erfuellt) ueber deren Mandatsreferenz oder Gegenpartei durch die Termine; aus Betrag, Gegenpartei oder Rhythmus allein wird nichts geraten. Verglichen wird je Termin mit dem Betrag, der damals galt: aendert sich nur der Betrag desselben Vertrags, fuehrt die Regelzahlung die frueheren Betraege im **Betragsverlauf** (`betrag_verlauf`, je Eintrag letzter gueltiger Tag und Betrag) statt einer Nachfolgerin. Bei einem Vorsorgebeitrag ergibt sich der Vertrag mittelbar aus `Transaktion → Regelzahlung → Vorsorge`; die Transaktion traegt deshalb keine zusaetzliche `vorsorge_id`. Eine einzelne Kontobuchung darf hoechstens einem Vorsorgevertrag zugeordnet sein.

**Plan & Ist** — fuer einen Zeitraum der **Plan** (die Termine der bestaetigten Regelzahlungen, die damals galten: ab ihrer ersten zugeordneten Buchung, Konsumplaene immer, bis `aktiv_bis`) gegen das **Ist** (die Buchungen nach denselben Regeln wie die Monatskacheln der Uebersicht: ohne Transfers, Investitionen und Startzustand, Steuererstattungen als Sondereffekt). Beides je Kategorie, als Ø je Monat oder Summe. **Einzelposten** sind Ausgaben ab 400 Euro ohne Regelzahlung (Urlaub, Anschaffungen); sie stehen bewusst nicht im Plan und werden je Kategorie ausgewiesen, ausser die Kategorie traegt `ohne_einzelposten` (Bargeld). Der **Bestand** fuer Plan & Ist beginnt mit dem Monat, ab dem alle mitten in ihrer Geschichte importierten Konten ihren Startzustand haben.

Die **Gegenpartei** einer Transaktion kann ueber ein Muster einem Eintrag der **Logo-Bibliothek** zugeordnet sein; die App zeigt dann das Logo, sonst ein Kuerzel in fester Farbe. Die Logo-Bibliothek liegt zentral fuer alle Mandanten; `logos.json` im Datenbestand nennt nur die Abweichungen des Mandanten (**Zusatzmuster**, **Ausblendung**). Regelzahlungen und Vorsorgevertraege erben das Logo ueber ihre gebuchten Transaktionen (ADR 0030, 0043).

Eine Transaktion kann ueber `immobilie_id` optional genau **einer** **Immobilie** zugeordnet sein; eine Immobilie kann viele Transaktionen haben. Der Immobilienbezug ist explizit, unabhaengig von der Kategorie und wird nicht aus Gegenpartei, Buchungstext oder einer Immobilienkategorie geraten.

## Kategorisierung

Zustand einer Transaktion bezueglich ihrer Kategorie. Agent schreibt seinen Tipp direkt in `kategorie_id` und setzt `kategorisierung_status = vorgeschlagen`. Im Review-Flow geht der Nutzer Buchung fuer Buchung durch — bestaetigt (`status = bestaetigt`) oder korrigiert die Kategorie. Es gibt **keine** separate `vorschlaege.jsonl`-Datei und keine zweite Kategorie-Spalte fuer Vorschlaege. Ein Feld, ein Status.

Die **Erst-Kategorisierung** geschieht beim Import (deterministischer Categorizer ueber die zu dem Zeitpunkt bestehenden Regeln). Werden Regeln erst *nach* dem Import angelegt oder geaendert, wirkt die **Nach-Kategorisierung**: derselbe deterministische Lauf, aber ueber den Bestand statt ueber den Import-Stream, angestossen ueber die Kategorisierungsregel-Pflege. Beide rufen dieselbe `categorize()`-Funktion — gleiche Eingabe, gleiches Ergebnis. Der Agent raet nie eine Kategorie und legt nie still eine Regel an; beides ist eigener Pflegeprozess.

Orthogonal zum Status steht die **Herkunft** einer Kategorie (`kategorie_herkunft`): `regel` (vom Categorizer abgeleitet), `agent` (Einzelvorschlag des Agenten ohne Regel, ohne Beleg eine Schaetzung) oder `manuell` (ausdrueckliche Nutzerentscheidung — es gibt keine UI-Bearbeitung, siehe ADR 0006). Die Herkunft bleibt bei Bestaetigung erhalten; nur eine Korrektur auf eine andere Kategorie wird `manuell`. Die Herkunft entscheidet, ob die Nach-Kategorisierung einen Eintrag anfassen darf: `regel`-Eintraege werden neu bewertet, `agent`-Einzelvorschlaege, `manuell`-Eintraege und `abgelehnt` bleiben von Regellaeufen unangetastet.

Korrekturen sind in-place Updates — eine Kategorie aendern heisst: ueberschreiben. Die Git-History ist Spur genug; kein Audit-Log für Finanzdaten, keine fachliche Versionierung.

## Daten und Zeitstempel

Reine Datumswerte (`buchungsdatum`, `standdatum`, `aktiv_bis`): ISO 8601 Date-only, `YYYY-MM-DD`. Keine Zeit, keine Zeitzone.

Zeitstempel (z. B. `zeitpunkt` im Agent-Lauf-Log): ISO 8601 mit lokalem Offset, z. B. `2026-05-27T03:15:00+02:00`. Lokale Zeit, weil im privaten Setup nur eine Zeitzone relevant ist und Lesbarkeit vor UTC-Sauberkeit geht.

## Betraege

Auf der Platte: Decimal-String mit exakt zwei Nachkommastellen, z. B. `"betrag": "-123.45"`. Schema-Pattern `^-?\d+\.\d{2}$`.

Intern in Code: Cent-Integer. Konvertierung an genau zwei Stellen (Reader, Writer); im Rest des Codes nur Integer-Arithmetik. Damit keine Float-Precision-Bugs in Summen oder Paarungs-Checks.

## Geladener Saldo und Kontostand

**Geladener Saldo** ist die Summe der aktuell geladenen Transaktionen fuer ein Konto oder eine Kontenauswahl. Er ist eine Review-Kennzahl und kein bankbestaetigter Kontostand.

**Kontostand** bezeichnet einen belegten Stand eines Kontos zu einem bestimmten Datum, typischerweise aus Bank- oder Depotunterlagen. In M2 wird der Begriff in der UI vermieden, solange nur Demo- oder Teildaten geladen sind.

Ab M5 ist der belegte Kontostand ein **Zeitwert** (`entitaet = konto`, `feld = kontostand`, `qualitaet = belegt`); pro Konto duerfen mehrere existieren (Auszug fuer Auszug). Er ist **belegt, nicht abgeleitet** — der Saldo steht auf dem Auszug selbst ("alter/neuer Saldo"). Bewusst nicht "Endstand minus alle Buchungen" rechnen: das wuerde fehlende Buchungen in den Anker hineinrechnen und den Reconciliation-Check (s. u.) wirkungslos machen. Der **angezeigte Stand** eines Kontos ist dagegen das Datum der letzten eingerechneten Buchung (mindestens das Ankerdatum): importierte Buchungen stammen selbst aus Belegen (Export, Auszug, Screenshot) und gelten als belegt.

**Live-Saldo eines Kontos** = juengster belegter Kontostand **+** Summe der Buchungen *nach* dessen Standdatum. So sammeln sich keine alten Buchungsfehler an. Liegt fuer ein liquiditaetsrelevantes Konto kein belegter Kontostand vor → sichtbarer Check.

Beim Initialimport eines neuen Kontos muss der Import-Agent einen moeglichen belegten Start-/Stichtagssaldo aus der Rohquelle erkennen, wenn die Rohquelle ihn enthaelt (z. B. "Kontostand vom ..."), und dem Nutzer konkrete Umgangsoptionen vorschlagen. Nach Bestaetigung wird der Wert als Zeitwert `entitaet = konto`, `feld = kontostand`, `qualitaet = belegt` erfasst. Fehlt ein belegter Anker in der Rohquelle, fragt der Agent den Nutzer, ob ein belegter Ankerwert manuell nachgetragen werden kann oder der Import ohne Liquiditaetsanker fortgesetzt werden soll. Ohne solchen Anker darf Liquiditaet nicht aus Bewegungen allein geraten werden.

**Reconciliation-Check** (ab M5, Ist-gegen-Ist): ueber je zwei aufeinanderfolgende belegte Kontostaende muss die belegte Differenz der gebuchten Differenz entsprechen. Weicht sie ab → Check "Buchungen passen nicht zum Kontoauszug" (vergessene oder doppelte Buchungen). Abzugrenzen vom **Plan-Ist-Abgleich** (M8), der Zukunftsplan gegen Realitaet prueft.

## Liquiditaet

Die fuehrende Sicht fuer kurzfristig verfuegbares Geld ist **Liquiditaet**, nicht Cashflow. Sie zeigt den aufgelaufenen Saldo aller liquiditaetsrelevanten Konten: belegter Kontostand als Anker plus Buchungen seit diesem Standdatum. Die Zukunft wird als Saldo-Fortschreibung aus erwarteten Regelzahlungen berechnet. Cashflow bleibt die Bewegungs-Summe eines Zeitraums, ist aber nicht die fuehrende Kennzahl dieser Sicht.

Im Hauptbereich zeigt die Liquiditaetsseite nur den laufenden Kalendermonat. Innerhalb dieses Monats besteht der Verlauf aus gebuchten Ist-Transaktionen bis heute und den noch erwarteten Regelzahlungen nach heute. Historische Monate gehoeren nicht in diese kompakte laufende Sicht. Der spaetere Plan-Ist-Abgleich klaert separat, ob eine konkrete Ist-Zahlung eine erwartete Regelzahlung erfuellt hat.

## Cashflow-Ist

Der **tatsaechliche** Cashflow, vollstaendig aus Transaktionen der Vergangenheit berechnet (Cent-Integer-Summe, gruppiert z. B. nach Monat und/oder Kategorie). Transfers zaehlen nicht (cashflow-neutral). Kein gespeicherter Wert — beim Laden berechnet, wie Nettovermoegen. Reicht bis „heute".

In aktuellen App-Sichten ist Cashflow eine Auswertungs-/Analysegroesse. Die fuehrende kurzfristige Seite ist **Liquiditaet** (siehe oben); historische Cashflow-Monate gehoeren in eine separate Auswertung, nicht in die kompakte laufende Liquiditaetssicht.

## Cashflow-Prognose

Der **erwartete** Cashflow der Zukunft, ausschliesslich aus **bestaetigten Regelzahlungen** projiziert (`status = bestaetigt`, ab Ankerdatum, begrenzt durch `aktiv_bis`). Vorschlaege wirken nicht. Beginnt nach „heute" — keine zeitliche Ueberlappung mit dem Cashflow-Ist, daher keine Doppelzaehlung.

Der **Horizont** ist konfigurierbar; Untergrenze ist das spaeteste `aktiv_bis` aller bestaetigten Regelzahlungen, damit langfristig bekannte Fakten (z. B. Gehalt bis Renteneintritt) nicht abgeschnitten werden. Unbefristete Regelzahlungen werden bis zum konfigurierten Horizont-Ende projiziert und als unbefristet markiert.

Die regelzahlungsbasierte Zukunftsrechnung bleibt **nachvollziehbar**: eine eigene Regelzahlungs-Liste zeigt die Eingangsdaten, und die Liquiditaetsseite schreibt den heutigen Saldo mit den einzelnen bestaetigten Faelligkeiten bis zu einem waehlbaren **Bis-Datum** fort. Eine separate aggregierte Cashflow-Auswertung nach Monat/Quartal/Jahr kann spaeter darauf aufbauen, ist aber nicht mehr die fuehrende App-Sicht.

Der **Trend von Einnahmen und Ausgaben** ist das **gleitende 12-Monats-Mittel**: je voll abgeschlossenem Monat der Durchschnitt der zwoelf Monate bis dahin, mit denselben Regeln wie die Kacheln der Uebersicht (der letzte Punkt ist ihr Wert). Anders als beim Saldo (gleitende Regression) bleibt so jede Jahreszahlung in jedem Fenster genau einmal drin. Der **Trendpfeil** vergleicht die letzten zwoelf Monate mit den zwoelf davor; unter 5 Prozent oder 20 Euro je Monat gilt er als seitwaerts, die Sparquote ab einem Prozentpunkt.

Die M4-Prognose ist **regelzahlungsbasiert und bewusst unvollstaendig**: bekannte Einmaleffekte (z. B. Kapitalleistung einer Lebensversicherung → M7) und hypothetische Szenarien (→ M6) sind nicht enthalten. Diese Unvollstaendigkeit wird in der Ansicht **explizit gekennzeichnet**, damit keine Entscheidung auf einer scheinbar vollstaendigen Zahl getroffen wird. Eine bekannte **Stufenaenderung** einer wiederkehrenden Zahlung (z. B. Gehalt ab 60 halbiert) wird als zwei aufeinanderfolgende Regelzahlungen abgebildet, nicht als Szenario.

Die Berechnung (Ist wie Prognose) ist eine **geteilte, reine Funktion**, die die App beim Laden aufruft und Node testen/ausfuehren kann — eine getestete Funktion an zwei Aufrufstellen, kein App-eigener Sonderweg.

## Szenario

Ein **Szenario** ist ein benanntes Buendel expliziter **Annahmen** ueber die Zukunft (M6), das auf dem validierten Datenbestand eine Was-waere-wenn-Rechnung erlaubt (Liquiditaet, Restschuld, Nettovermoegen ueber die Zeit). Es ist eine eigene Entitaet, getrennt vom Ist-Bestand — der Bestand bleibt unberuehrt, das Szenario rechnet nur darauf. In der Nettovermoegens-Projektion werden **Sachwerte** (Immobilien-Marktwert, Edelmetall, Beteiligungen, Rueckkaufswerte) ueber den Horizont **auf dem Stichtags-Zeitwert eingefroren** — keine Wertentwicklung unterstellt (das waere geraten; flach ist die ehrliche Annahme). Dieser eingefrorene Zustand wird in der Ansicht sichtbar gemacht. Eine kuenftige Wertentwicklung waere eine eigene Annahme-Art (YAGNI bis dahin). Welche Positionen ueber die Zeit **existieren**, kann eine Annahme dagegen aendern (Kauf/Erbschaft laesst eine Position entstehen, Verkauf/Schenkung entfallen — siehe *Annahme*).

Ein Szenario ist meist ein **Lebensverlauf** und gliedert sich in **Phasen** (z. B. Arbeit, Arbeitslosigkeit, Ueberbrueckung, Rente). Eine Phase ist ein benannter Zeitabschnitt mit Startdatum; sie laeuft bis zum Start der naechsten, die letzte bis zum Horizont. Phasen sind reine Beschriftung des Zeitstrahls — sie aendern die Rechnung nicht, sondern gliedern die Auswertung (Einnahmen, Ausgaben und Saldo je Phase). Was in einer Phase anders ist, druecken weiterhin die Annahmen aus. Ohne Phasen ist das ganze Szenario eine Phase.

Status: `entwurf | bestaetigt | verworfen`. `verworfen` ist ein Lebenszyklus-Zustand (bewusst beiseitegelegtes Szenario, zur Doku behalten), **kein** Archiv-/Versionsmechanismus. Das M6-Exit-Kriterium „Annahmen versioniert **oder** mit Gueltigkeit" wird ueber den **Gueltigkeits-Arm** erfuellt: jedes Szenario traegt einen `stand` (Stichtag seiner Annahmen) und eine `reichweite_bis` (Rechenhorizont). Aendert sich die Realitaet, wird das Szenario **in-place** editiert und `stand` hochgezogen (ADR 0002) — es wird **nicht** automatisch archiviert und geklont, es gibt keine Versionsketten. Einen bewussten Vorher-/Nachher-Vergleich legt der Nutzer als zweites, eigenstaendig benanntes Szenario an.

## Annahme

Ein einzelner expliziter Zukunfts-Baustein **innerhalb** eines Szenarios (z. B. eine geplante Sondertilgung, eine Erbschaft, ein Hausverkauf). Eine Annahme ist **immer szenario-gebunden** und wirkt **nie** auf den Ist-Bestand oder die annahmenfreie Basis-Rechnung — alles Zukunftsgerichtete lebt ausschliesslich im Szenario. Jede Annahme traegt eine `qualitaet` (`belegt | geschaetzt | offen`) und moeglichst eine `begruendung` (die menschenlesbare Erklaerung/Notiz des Agenten, in der Annahmen-Tabelle gezeigt — ein Freitextfeld, nicht zwei); die Gesamtqualitaet eines Szenarios ist worst-of ueber seine Annahmen und Eingangsdaten.

M6 kennt **drei Arten** plus einen parametrisierten Gegenbuchungs-Mechanismus statt enumerierter Sonderfaelle: **Einmalzahlung** (einmalig), **neue Regelzahlung** (wiederkehrend) und **Aenderung einer Regelzahlung** (beenden / Betrag aendern). Jede Annahme hat **zwei unabhaengige Beine**: ein **Cash-Bein** (`betrag`, vorzeichenbehaftet, darf 0 sein) und optional ein **Bilanz-Bein** (`gegenbuchung`). Der Nettovermoegens-Effekt ist die **Summe beider Beine**: heben sie sich auf, ist es eine **Umschichtung** (neutral — Kauf, Verkauf, Sondertilgung); ist ein Bein null, ist es ein **echter Zu-/Abgang** (Bar-Erbschaft = nur Cash; Sachwert-Erbschaft/-Schenkung = nur Bilanz-Bein; Konsum = nur Cash negativ).

Die **`gegenbuchung`** referenziert entweder eine **bestehende** Bilanzposition (`ziel_id`, `ziel_typ ∈ darlehen | depot | immobilie | vermoegenswert`) oder deklariert eine **neue** (`neue_position = {bezeichnung, wert}`, fuer Kauf/Erbschaft/Schenkung). Der Gegeneffekt (Restschuld −, Depotwert ∓, Sachwert-Position entsteht/entfaellt), die Ueberzahl-Klemmung und der `depot-vorbehalt` haengen an `ziel_typ` — die Engine hat dahinter typisierte Handler. Diese parametrisierte Form folgt demselben Prinzip wie der *Weitere Vermoegenswert* (erweiterbare Entitaet via `typ` statt Subtyp-Duplikate). Wiederkehrende Gegenbuchungen gibt es nur fuer `darlehen`/`depot` (wiederkehrende Sondertilgung, Sparplan); eine Sachwert-Position entsteht/entfaellt nicht monatlich.

Auch eine als sicher empfundene Sondertilgung ist eine **Annahme**, kein Top-Level-Faktum: die normale Restschuldsicht rechnet weiter nur mit der Sollrate (Basis), eine fest eingeplante Sondertilgung lebt in einem `bestaetigt`-Szenario. Es gibt **keine** zweite, objektgebundene Planwert-Entitaet neben dem Szenario (ein Mechanismus, YAGNI); die Darlehenssicht darf bestehende Sondertilgungs-Annahmen rein informativ ausweisen. Die Grenze zum Faktum: eine **bekannte** Aenderung (z. B. Gehalt ab 60 halbiert) bleibt ein Top-Level-Faktum (zwei aufeinanderfolgende Regelzahlungen, siehe Cashflow-Prognose), die Annahmen sind fuer das **Hypothetische**. Ein rein dokumentarischer Lebensereignis-Marker ohne Geldwirkung gehoert **nicht** dazu (YAGNI); der davon zu unterscheidende **Top-Level-`Ereignis`** (Lebensphasen, personengebunden — siehe *Person*) ist kein M6-Gegenstand, sondern Teil des Lebensphasen-/Vorsorge-Clusters in M7.

## Cash-Realismus-Guardrail

Eine M6-Pruefregel gegen die „zu rosige Zukunft": sie warnt, wenn ein **geschaetzter** Kategorie-Konsumplan (`geschaetzt`-Regelzahlung mit `kategorie_id`) deutlich unter dem **historischen Ist derselben Kategorie** liegt — gerechnet wie **Plan & Ist**: die letzten zwoelf vollen Monate, netto je Kategorie, ohne Einzelposten ab 400 Euro; der Plan sind alle Regelzahlungen der Kategorie, Investitionen und neutrale Kategorien zaehlen nicht. **Nur Kategorien mit `geschaetzt`-Regelzahlung** werden geprueft; eine Kategorie nur mit `belegt`-Verpflichtungen (Miete, Versicherung) besteht aus Fakten und wird nicht plausibilisiert. Daneben meldet sie materielles laufendes Ist ohne jede Regelzahlung („Kategorie ohne geplante Regelzahlung“). Abzugrenzen vom **Plan-Ist-Abgleich** (M8), der die tatsaechliche Buchung gegen *alle* Planwerte prueft. Der Bar-Anteil bleibt der bewusst akzeptierte blinde Fleck: bar bezahlter, als reine Abhebung abgeflossener Kategorie-Konsum untererfasst das Kategorie-Ist, solange er nicht kategorisiert oder als geschaetzte Bar-Transaktion erfasst wird.

## Vorsorge

Oberbegriff und **eine** Stammdaten-Entitaet (M7) fuer Versicherungen *und* Renten — bewusst **nicht** zwei getrennte Entitaeten, weil ein einzelner realer Vertrag (z. B. private Rentenversicherung, Riester) gleichzeitig beides sein kann und sonst doppelt gepflegt werden muesste. Eine `art` (`lebensversicherung | rentenversicherung | gesetzliche-rente | betriebsrente | riester | ruerup | schutzversicherung | sonstig`) diskriminiert das Verhalten. Jeder Eintrag hat bis zu **zwei unabhaengige Beine** (gleiche Logik wie die M6-**Annahme**):

- **Bilanz-Bein** — ein heutiger **Rueckkaufswert** (als **Zeitwert** `feld = rueckkaufswert`), der als Aktivum ins **Nettovermoegen** zaehlt. Nur **kapitalbildende** Vertraege haben es. `kapitalbildend` (Klassifikations-Bool) heisst: **es gibt einen heute realisierbaren, dem Halter gehoerenden Kapitalwert** (Rueckkaufswert, per Kuendigung zugaenglich) — *nicht* bloss „es gibt einen bekannten Wert". Treiber der Nettovermoegens-Aufnahme ist dieses Merkmal, **nicht** die `art`: `kapitalbildend` ohne Zeitwert ⇒ sichtbare Luecke (`null`/`offen`); `!kapitalbildend` ⇒ nie eine Position. Loest die bAV-Kante (Direktversicherung mit RKW vs. Direktzusage ohne). Bei **Auszahlung** (Faelligkeit oder Tod) im Szenario wird der eingefrorene Rueckkaufswert ueber eine **Gegenbuchung `ziel_typ: vorsorge`** abgebaut (gleicher Mechanismus wie Immobilien-/Depot-Abbau) — sonst Doppelzaehlung (Aktivum *und* ausgezahltes Cash).
- **Income-Bein** — eine **erwartete Leistung**, die **nie** ins Nettovermoegen zaehlt (eine Anwartschaft ist kein heutiges Vermoegen) und nur in **Szenarien** als kuenftige Regelzahlung oder Einmalzahlung wirkt. Bei **Kapitalwahlrecht** kann ein Vertrag beide Auszahlungsformen anbieten; die Wahl ist ein `kapitalwahl`-Status (`offen | monatsrente | kapital`) und wird — solange relevant — erst im Szenario realisiert (Kapital → `einmalzahlung`-Annahme, Verrentung → unbefristete `regelzahlung-neu`-Annahme).

Drei getrennte **Zeitwert-`feld`er** halten die drei nicht-vermischbaren Werte: `rueckkaufswert` (heute, Aktivum), `erwartete_kapitalleistung` (einmalig bei Faelligkeit, bei Weiterzahlung der Beitraege bis zum Ablauf) und `erwartete_rente` (monatlich, lebenslang ab Faelligkeit). Dazu kommt die **beitragsfreie Kapitalleistung** (`beitragsfreie_kapitalleistung`): was bei Ablauf garantiert ist, wenn ab ihrem Standdatum keine Beitraege mehr fliessen. Sie ist der vorsichtige Wert: In Summen und im Zeitstrahl zaehlt sie, die erwartete Kapitalleistung steht nur als Hinweis "bei Weiterzahlung" daneben. Daneben steht der **Vertragswert** (`feld = vertragswert`): das Guthaben, das Versicherer oder Vermittlerportal ausweisen, auch bei nicht kuendbaren Vertraegen. Er ist reine Anzeige und zaehlt **nie** ins **Nettovermoegen**, auch nicht bei kapitalbildenden Vertraegen; dort bleibt der **Rueckkaufswert** (Kuendigungsbetrag) massgeblich. **Erwartete Leistungen werden als Netto-Cash geschaetzt** (was real aufs Konto kommt — konsistent mit dem Netto-Gehalt als Regelzahlung); die Bruttozahl der Renteninformation und der KV/PV/Steuer-Abschlag stehen in der Bemerkung. Kein Steuer-Engine (YAGNI). Solche Netto-Schaetzungen veralten (z. B. Gesetzesaenderung) und brauchen periodische **Wiedervorlage** (siehe `geprueft`/`standdatum`). Eine reine **Schutzversicherung** (KFZ, Haftpflicht) hat **kein** Bein — nur einen verknuepften **Beitrag** (normale Regelzahlung). Die gesetzliche Rente hat **nur** das Income-Bein (`erwartete_rente`).

**Absicherung** — was bei Berufsunfaehigkeit (BU) oder Tod der **versicherten Person** fliesst; versicherte Person ist die `person_id` am Vertrag, wer das Geld bekommt, ist nicht modelliert. Fuenf **Absicherungswerte** als Zeitwert-`feld`er, brutto wie im Beleg: `bu_rente` (je Monat, Fall BU) und `erwerbsminderungsrente` (je Monat, nur bei **voller Erwerbsminderung**, einem eigenen, schwereren Risiko als BU; zaehlt nicht in die BU-Summe), `todesfallleistung` (einmalig), `hinterbliebenenrente` (je Monat, Witwen-/Witwerrente, lebenslang) und `waisenrente` (je Monat, alle Waisenrenten zusammen, befristet; Fall Tod). Die gesetzliche Witwen-/Witwerrente steht vor der **Einkommensanrechnung** (eigenes Einkommen des Hinterbliebenen kuerzt sie) und wird mit diesem Vorbehalt angezeigt. Sie sind reine Auflistung ohne Bedarf und ohne Luecke: nie **Nettovermoegen**, nie Altersrente, nicht in Szenarien.

**Zwei Verweis-Pfade in Szenarien** (Status `laufend`/`geplant` ist die Grenze):
- **Beitrag und *laufende* Leistung sind Regelzahlungen** und stecken damit schon in der Szenario-**Basis**. Verknuepfung **einseitig**: die **Regelzahlung traegt `vorsorge_id`** (wie `darlehen_id`), die Vorsorge fuehrt **keine** Rueckliste — die Rueckrichtung ist per Filter ableitbar. Ein Vertrag hat ueber die Jahre mehrere Beitrags-Regelzahlungen (Zwei-RZ-Muster pro Jahreswechsel); die aktuelle Praemie ist die RZ mit offenem/spaetestem `aktiv_bis`.
- **Geplante Anwartschaften** (noch nicht laufend; Renteneintritt ist eine Lebensentscheidung) fliessen **nur** ueber ein Szenario ein — als Annahme-Art `vorsorge-leistung`, die `vorsorge_id` + Arm referenziert; die Engine loest den `erwartete_*`-Zeitwert zur Rechenzeit auf und deckelt die Qualitaet nach `geprueft`.

**Auszahlungs-Anlass (Erlebensfall/Todesfall) lebt im Szenario, nicht in der Entitaet.** Ein Szenario „Todesfall am …" realisiert die todesbedingten Leistungen, ein „Ruhestand"-Szenario die erlebensbedingten — der Agent schreibt die passenden Annahmen, es gibt **keinen** Event-/Beneficiary-Engine. Einzige Ausnahme ist das Szenario-**Ereignis** BU, volle Erwerbsminderung oder Arbeitslosigkeit (ADR 0033): Es stellt die Beitraege der Vertraege mit **Beitragsbefreiung** ab und bucht bei BU die erfassten BU-Renten ein, bei voller Erwerbsminderung zusaetzlich die Erwerbsminderungsrenten; Gehalt und Lohnersatz schreibt weiter der Agent. **Hinterbliebenenrenten** (Witwen-/Waisenrente) sind gesetzliche Derivat-Ansprueche der Hinterbliebenen und werden im Szenario als **`regelzahlung-neu`** modelliert (Waisenrente mit `aktiv_bis` = Altersgrenze); der Absicherungswert `hinterbliebenenrente` am Vertrag ist nur Auflistung. Eine **Risikolebensversicherung** ist `!kapitalbildend` (kein Rueckkaufswert); ihre Todesfallsumme steht als `todesfallleistung`. Soll ein Todesfall-Szenario sie als Kapital realisieren, braucht sie bislang zusaetzlich `erwartete_kapitalleistung`, denn der Szenario-Arm `kapital` liest nur dieses Feld.

**Nachfolge / Wechsel:** ein Versicherungswechsel wird ueber `ersetzt_vorsorge_id` auf der **neuen** Vorsorge ausgedrueckt (einseitig, Rueckrichtung per Filter). Der **Wechsel-Check** (ein schaerferer Verwandter der **Cash-Realismus-Guardrail**) feuert nur fuer Beitraege, deren `aktiv_bis` in der **Zukunft innerhalb des Horizonts** liegt: kein/spaeterer Nachfolger ⇒ Warnung „Wegfall/Deckungsluecke". Vergangene Kuendigungen warnen nie (ihr Wegfall ist schon Realitaet). Versicherung-Lebenszyklus: `aktiv | gekuendigt | ruhend`; Renten-Anwartschaft: `geplant | laufend | beendet`.

**Versichertes Objekt:** eine Sachversicherung (Kfz, Wohngebaeude, Hausrat, Photovoltaik ...) verweist auf das Objekt, das sie versichert: `immobilie_id` **oder** `vermoegenswert_id`, hoechstens eines (Muster des Objektbezugs einer **Frist**). Einseitig an der Vorsorge; die Immobilie bzw. der Vermoegenswert zeigt seine Versicherungen per Filter. Daneben leitet die App einen Bezug aus den gebuchten Beitraegen ab (deren `immobilie_id`); das ausdrueckliche Feld steht vorn.

**Beitragsdynamik:** viele Vertraege erhoehen Beitrag und Leistung jaehrlich zu einem festen **Erhoehungstermin**, wenn der Halter nicht widerspricht. Nach einer vertraglichen Zahl von **Widerspruechen in Folge** (meist drei) **erlischt** das Dynamikrecht. Haushaltsregel: **nur jede dritte Dynamik annehmen** — wurden die beiden vorherigen abgelehnt, wird angenommen, sonst abgelehnt. Am Vertrag stehen Termin, Schwelle und je Jahr die **Entscheidung** (`angenommen | abgelehnt | offen`, offen = Angebot liegt vor); der Vorschlag nach der Regel wird gerechnet, nicht gespeichert. Bis wann widersprochen werden muss, ist eine **Frist** in der Fristenliste, nicht Teil der Dynamik.

## Frist

Ein Tag, bis zu dem gehandelt werden muss: einer Beitragsdynamik widersprechen, einen Vertrag kuendigen, eine Kapitalwahl treffen, etwas wieder vorlegen. **Eigene Liste** (`fristen.json`) nach dem Muster der Regelzahlung, nicht Feld oder Fliesstext am Objekt (ADR 0032): `datum` ist der **letzte Handlungstag**, optional mit Rhythmus fuer jaehrlich wiederkehrende Fristen, und **hoechstens ein** Bezug (Vorsorge, Darlehen, Immobilie, Konto, Vermoegenswert oder Regelzahlung). Fristen **ohne Bezug** sind erlaubt (Steuererklaerung). Abgehakt wird ueber `erledigt_bis` (alle Termine bis einschliesslich diesem Tag sind erledigt), nicht ueber einen Status. Daneben gibt es **abgeleitete Termine**, die aus vorhandenen Feldern folgen (Zinsbindungsende, Laufzeitende, Leistungsbeginn, Vertrags- und Zahlungsende) und nicht zusaetzlich erfasst werden. Ein vorbeigegangener, nicht abgehakter Termin ist **ueberfaellig** und erscheint als Check.

## Waehrung

Alle Betraege in EUR. Kein `waehrung`-Feld an Konto oder Transaktion. Sollte spaeter ein Fremdwaehrungskonto auftauchen, wird das gezielt nachgeruestet — bis dahin: YAGNI.

## Status und Lebenszyklus

Statuswerte sind **pro Entitaet** spezifisch — kein einheitliches Vokabular ueber alle Entitaeten. Beispiele:
- Person: `aktiv | inaktiv`
- Konto: `aktiv | geschlossen`
- Kategorie: `aktiv | inaktiv`
- Immobilie: `aktiv | verkauft`
- Versicherung: `aktiv | gekuendigt | ruhend`
- Darlehen: `aktiv | abgeloest`
- Rente: `geplant | laufend | beendet`
- Regelzahlung: `vorgeschlagen | bestaetigt | abgelehnt`

Statuswechsel mit Zeitbezug: Feld `aktiv_bis` (optional, Datum). Wenn gesetzt und in der Vergangenheit, gilt die Entitaet fuer **neue** Zuordnungen als inaktiv; **bestehende** Verweise (z. B. Altbuchungen auf eine inaktive Kategorie) bleiben gueltig.

Im **Bewertungsstand** (Vermoegen, Verlauf, Liquiditaet) zaehlt ein Objekt mit Endstatus (geschlossen, verkauft, veraeussert, gekuendigt, beendet, abgeloest) bis einschliesslich `aktiv_bis`. Fehlt `aktiv_bis`, zaehlt es bis zu seinem **letzten bekannten Stand** (juengster Zeitwert, bei Konten auch letzte Buchung) und der Check „Enddatum fehlt“ meldet sich; ohne jeden Stand zaehlt es gar nicht. Laufende und ruhende Objekte zaehlen immer.

## Zeitwerte

Werte mit zeitlichem Bezug, die **nicht aus Transaktionen berechenbar** sind, leben in einer zentralen `data/master/zeitwerte.jsonl`:

```
{entitaet, entitaet_id, feld, wert, standdatum, qualitaet, quelle_hinweis}
```

Anwendungsfaelle: Immobilien-Marktwert, Depotwert, erwartete Rente, Rueckkaufswert Versicherung. Aktueller Wert = neuester Eintrag pro `(entitaet_id, feld)`. Verlauf entsteht durch Anhaengen, nicht durch Ueberschreiben — weil **git als Audit-Spur nicht zaehlt**: die App soll spaeter standalone ohne Git laufen.

Werte, die aus den Bewegungsdaten **vollstaendig** berechenbar sind (Nettovermoegen als Aggregat, sowie laufende Veraenderungen), gehoeren **nicht** in `zeitwerte.jsonl` — sie werden in der App berechnet.

Praezisierung (M5): Konto-Saldo und Darlehen-Restschuld sind nur dann rein berechenbar, wenn die Historie **vollstaendig** vorliegt. Da das in der Praxis nicht garantiert ist, braucht beides einen belegten **Ankerpunkt** als Zeitwert (`feld = kontostand` bzw. `feld = restschuld`, `qualitaet = belegt`); der laufende Wert wird daraus + Bewegungen berechnet, und weitere belegte Staende dienen dem Reconciliation-Check. Das Nettovermoegen selbst bleibt rein berechnet (Aggregat) und nie ein Zeitwert.

`qualitaet`: `belegt | geschaetzt`. Datenqualitaet sitzt **bei dem Wert, den sie qualifiziert** — beim Zeitwert die einzelne Zeile, bei der Regelzahlung deren eigener `betrag`. Eine Entitaet, die **keinen** eigenen Wert traegt (z. B. **Vorsorge** — alle Werte liegen in Zeitwerten), traegt darum auch **keine** `qualitaet`. Sie wird nie zu einer Entitaet aggregiert.

## Validierung

**Das Tool prueft, der Agent schreibt.** Validierung ist deterministischer Bibliothekscode (JSON Schema + Cross-Field-Regeln), kein Agent-Verhalten. Dieselbe Bibliothek laeuft in den Werkzeugen und im App-Server. Agenten rufen sie **vor** jedem Schreiben auf; der App-Server rechnet sie fuer jeden Datenstand und liefert den Befund mit dem Snapshot, die App zeigt ihn an. Defense-in-depth.

Konsequenz: Validator-Bibliothek ist Voraussetzung fuer M1 und vor M3 unabdingbar.

## Agent-Lauf-Log

Eine `data/master/agent_log.jsonl`. Pro Lauf ein strukturierter Eintrag plus Freitext-Notiz:

```
{zeitpunkt, anlass, inputs[], anzahl_importiert, anzahl_offen, anzahl_fehler, notiz, betroffene_ids[]}
```

Zweck: dem **naechsten Nutzer der App** (Mensch oder Agent in neuer Session) eine Uebergabe geben. Kein Compliance-Log. Strukturierte Zaehler fuer Dashboard und spaetere Qualitaetsauswertungen, Freitext fuer Kontext. Fruehere Vorschlaege werden nicht als Historie an der Transaktion gespeichert.

## Inbox-Konvention

Cron-Agent verarbeitet Dateien aus `data/inbox/`. Erst nachdem der Bestand geschrieben und validiert ist: vollstaendig gelesen nach `data/inbox/processed/`, abgebrochen oder mit Zeilenfehlern nach `data/inbox/error/` plus Begleitdatei mit allen Fehlern. Dateisystem ist die Wahrheit darueber, was schon verarbeitet wurde — keine zweite "Schon-gelesen"-Liste.

## Quelle

Keine eigene Entitaet. Quellen leben als Felder direkt am Datensatz:
- **Transaktion**: `rohquelle` (Pfad zur Import-Datei) ist Pflicht — fuer Deduplikation und Nachvollziehbarkeit beim Import.
- **Transaktion**: `importiert_am` (Zeitpunkt in UTC) setzt der Import. Es ist optional, weil aeltere Buchungen es nicht tragen und ihr Importzeitpunkt nicht bekannt ist.
- **Stammdaten** (Immobilie, Darlehen, Versicherung, Rente, Sozialleistung, **Regelzahlung**): optionales `quelle_hinweis` (Pfad oder Freitext) plus optionales `quelle_standdatum`. Bei einer `belegt`-Regelzahlung verweist `quelle_hinweis` auf den Vertrag bzw. die Jahres-Beitragsinfo.

Keine `quellen.json`. Wenn dasselbe PDF an mehreren Stellen referenziert wird, steht der Pfad mehrfach — das ist akzeptiert, weil es keinen echten Pflegeaufwand erzeugt.

## Dokument

Eine Datei unter `Belege/` (Kontoauszug, Police, Bescheid, Vertrag, Export), die als **Quelle** eines Datensatzes dient; in der App erscheint sie unter „Dokumente". In der Oberflaeche heisst die Datei „Dokument" bzw. am Datensatz „Quelldokument", nicht „Beleg" — „Beleg" meint fuer den Nutzer den Datensatz selbst. Der Ordnername `Belege/` ist historisch.

## Kategorisierungsregel

Stammdatensatz in `data/master/kategorisierungsregeln.json`. Ordnet eingehenden Transaktionen anhand von Mustern (z. B. Substring in `gegenpartei` oder `verwendungszweck`, optional gefiltert auf `konto_id`) eine `kategorie_id` zu. Wird beim Import (Erst-Kategorisierung) und bei Regelaenderungen ueber den Bestand (Nach-Kategorisierung, siehe ADR 0017) von einem deterministischen Tool ausgewertet — der Agent ruft das Tool, das Tool matcht, der Agent uebernimmt das Ergebnis.

Bei Treffer setzt der Importer `kategorisierung_status = vorgeschlagen` und die `kategorie_id`. Bei Konflikt (zwei Regeln, unterschiedliche Kategorien) bleibt die Transaktion `offen` — Mehrdeutigkeit wird sichtbar gemacht, nicht stillschweigend per Reihenfolge entschieden.

## Standardisiertes Importformat

Zwischenformat zwischen Rohdatei (CSV, PDF, MT940 …) und dem finalen Transaktionseintrag. Liegt unter `data/inbox/` und enthaelt die normalisierten Felder einer Buchung in einer JSONL-Form, gegen die der Validator laeuft. Die Normalisierung aus dem Bank-Rohformat ist Aufgabe des Agenten, nicht des Modells — **es gibt keine bankspezifischen Parser im Code**, weil Bankformate sich ohne Vorwarnung aendern und der Agent gut im Normalisieren ist.

## Regelzahlung

Eine wiederkehrend erwartete Zahlung mit Rhythmus und erwarteter Hoehe (z. B. Miete monatlich, Gehalt monatlich, Versicherungsbeitrag jaehrlich). Eigener Stammdatensatz, **orthogonal zur Kategorie**: eine Regelzahlung kann in jeder Kategorie vorkommen, und eine Kategorie enthaelt sowohl Regelzahlungen als auch einmalige Betraege.

Abgrenzung zur **Kategorisierungsregel**: Die Kategorisierungsregel beantwortet „wie klassifiziere ich eine Buchung" (Muster → `kategorie_id`, zeitlos). Die Regelzahlung beantwortet „welche Zahlung erwarte ich wiederkehrend, mit welchem Rhythmus und welcher Hoehe" und ist die Grundlage der **Liquiditaetsprognose**. Eine Regelzahlung kann eine Kategorie referenzieren, ersetzt die Kategorisierungsregel aber nicht.

Vorschlag und Bestaetigung werden ueber **ein Status-Feld** an *einem* Datensatz getrennt (`status`), analog zur Kategorisierung — **keine** separate Vorschlags-Datei. Nur eine Regelzahlung mit `status = bestaetigt` wirkt auf die **Liquiditaetsprognose**; Vorschlaege sind sichtbar, wirken aber nicht still.

Regelzahlungen entstehen **ausschliesslich ueber den Agent-Dialog** in Claude Code (ADR 0006); die App zeigt sie nur an und editiert nie. Der `status` spiegelt die Quelle: ein vom Agenten aus Transaktionen erkanntes Muster ist `vorgeschlagen`, ein vom Nutzer diktiertes Faktum schreibt der Agent direkt als `bestaetigt`. Es gibt kein Hand-Editieren der Datei und kein App-CRUD.

Zeitlich ist eine Regelzahlung ein **begrenztes Intervall**: Ankerdatum (Start) + Rhythmus + optional `aktiv_bis` (bekanntes Ende, z. B. 24-Monate-Handyvertrag). Der Rhythmus wird als `{einheit, intervall}` ausgedrueckt (`einheit ∈ tag | woche | monat | jahr`), nicht als festes Enum: monatlich = `(monat, 1)`, quartalsweise = `(monat, 3)`, 14-taegig = `(woche, 2)`, jaehrlich = `(jahr, 1)`. Die erwartete Hoehe ist **ein vorzeichenbehafteter Punktbetrag** (negativ = Ausgabe, positiv = Eingang) — die Richtung ergibt sich aus dem Vorzeichen, kein eigenes Richtungsfeld (wie bei der Transaktion). Bandbreiten und Werktagslogik sind in M4 bewusst nicht modelliert (YAGNI).

Eine Regelzahlung traegt eine `qualitaet` (`belegt | geschaetzt`), **orthogonal zum `status`** (Status = Herkunft/Bestaetigung, Qualitaet = Sicherheit des Betrags). `belegt` = eine **vertragliche Verpflichtung** mit exaktem Betrag (Miete, Mobilfunk, Leasing), meist mit `aktiv_bis` und einem `quelle_hinweis` (Pfad zum Vertrag / zur Jahres-Beitragsinfo). `geschaetzt` = ein **Kategorie-Konsumplan** ohne Vertrag, der die Zukunft auf **Kategorie-Granularitaet** plant (z. B. „Lebensmittel monatlich −500", `kategorie_id` gesetzt, keine `gegenpartei`) — welche Gegenpartei real bucht (MusterladenB/Lidl/MusterladenC) ist zukuenftig offen und irrelevant. Eine bekannte jaehrliche Aenderung (z. B. Versicherungsbeitrag) bleibt eine **Folge zweier Regelzahlungen** (je eigenes `aktiv_bis` + `quelle_hinweis`), kein eigener Mechanismus. Diese Felder machen Planwerte **abgleich-faehig** fuer den Plan-Ist-Abgleich (M8); M6 legt nur die Naht, nicht die Maschine.

## Transfer

Geldbewegung zwischen zwei Stellen, die im Cashflow **nicht** als Ausgabe/Einnahme zaehlt. Modelliert als eigener Datensatz in `transfers.json`, der eine Bank-Transaktion mit ihrer Gegenseite verbindet.

Zwei Auspraegungen:
- **Interner Transfer**: beide Seiten sind Transaktionen im Modell (z. B. Giro → Immobilienkonto). Der Transfer-Datensatz verweist auf beide `transaktion_id`s. Betraege gegenlaeufig.
- **Externer Transfer**: nur eine Seite ist eine Transaktion (z. B. Bargeldabhebung, die einer Person ausserhalb des Modells gegeben wird). Der Transfer-Datensatz hat genau eine `transaktion_id` plus `gegenseite_typ` (z. B. `bar`, `extern_familie`) und eine **Pflicht-Begruendung**.

Pruefregel: jede Transaktion mit `ist_transfer = true` referenziert einen Transfer-Datensatz; der Transfer ist entweder paarweise vollstaendig ODER explizit als extern markiert. Bargeld-Ausgaben werden bewusst nicht als interne Transfers verfolgt — sie sind ein akzeptierter blinder Fleck.

`ist_transfer` und `kategorie_id` sind **orthogonal**: ein Transfer darf zusaetzlich eine Kategorie tragen (z. B. ein Uebertrag aufs Sparkonto als `Sparen/Investieren`), und Kategorisierungsregeln duerfen Transfers treffen. Die Cashflow-Neutralitaet kommt allein aus `ist_transfer`, nicht daraus, eine Kategorie wegzulassen. Es gibt also keinen Grund, das Verregeln von Transfers zu unterlassen.
