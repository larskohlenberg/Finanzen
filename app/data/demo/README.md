# Demo-Daten

Ein erfundener Vier-Personen-Haushalt (zwei Erwachsene, zwei Kinder) mit
Eigentumswohnung, Januar 2022 bis Juni 2026: zwei Gehaelter auf eigenen
Girokonten, ein Gemeinschaftskonto fuer die festen Kosten, Tagesgeld, ein
abgelaufenes Festgeld, Kreditkarte, ETF-Depot und Kinder-Sparkonto; dazu
Wohnungs- und Autokredit, uebliche Versicherungen und Vorsorge, Abos,
Sparplaene, Urlaube und gelegentliche groessere Anschaffungen. Alle Namen,
Betraege und Kennungen sind erfunden.

## Erzeugt, nicht von Hand gepflegt

Die Dateien entstehen aus dem Drehbuch in `app/tools/demo-erzeugen.mjs`
(fester Zufallssamen, jeder Lauf gleich). Wer die Demo aendert, aendert das
Drehbuch und erzeugt neu:

    node app/tools/demo-erzeugen.mjs data/demo            # Vorschau
    node app/tools/demo-erzeugen.mjs data/demo --schreiben

Kategorien kommen dabei aus den Kategorisierungsregeln, die Zuordnung zu den
Regelzahlungen aus dem `regelzahlung-matcher`, die Kontostaende aus den
Buchungen. `tests/demo-erzeugen.test.mjs` prueft, dass die eingecheckten
Dateien genau dem Drehbuch entsprechen.

Betragsaenderungen ueber die Zeit (Tarif- und Preiserhoehungen,
Beitragsdynamiken, Kindergeld, Deutschlandticket) stehen als `betrag_verlauf`
an den Regelzahlungen; die alten Betraege sind mit zugeordnet.

## Kategorisierungsregeln

Patterns sind lose normalisierte Substrings. Enthaelt ein Pattern `|`, gilt es als
schlichte Alternation: irgendein durch `|` getrennter Teil muss als Substring
passen. Das ist kein regulaerer Ausdruck.

## Stichtag und Schaufenster

Die Demo rechnet mit dem festen Stichtag `DEMO_STICHTAG` (`app/demo-modus.mjs`,
30.06.2026), dem Ende der Demo-Buchungen; die App zeigt ihn am Chip "Demodaten".
So bleiben Kennzahlen, Faelligkeiten und Checks stimmig, egal wann man die Demo
oeffnet. Die Kontostaende (Zeitwerte) passen zu den Buchungen, der letzte
Kontoauszug ist vom 22.06.2026.

## Bewusste Checks

Nur wenige, erklaerte Faelle (ein Test prueft genau diese, `tests/demo-schaufenster.test.mjs`):

- `reconciliation-drift` fuer `KTO-003` (Kreditkarte) im Jahr 2026: Die
  Abrechnung zum 22.06.2026 enthaelt eine Gutschrift ueber 8,99 Euro, die im
  Import fehlt.
- `vorsorge-ungeprueft` fuer `VS-006`: Der Vertrag ist noch nicht geprueft.
- Ein Hinweis zum Prognose-Realismus (`kategorie-ungeplant`): Kleidung hat
  Buchungen, aber keinen Planwert.
- Im Juni 2026 zeigen zwei offene und zwei vorgeschlagene Buchungen den Pruefweg.

Absichtlich fehlerhafte Faelle fuer Tests gehoeren nach `tests/fixtures/`, nicht
in die Demo.

## Demo-Dokumente

`../demo-belege/` enthaelt ein paar erfundene Beispieldokumente (Kontoauszug,
Standmitteilung, Grundsteuerbescheid, Quittungsfoto). Im Demo-Modus zeigt die App
nur diese; echte Dokumente, die echte Inbox und der Upload bleiben dem echten
Bestand vorbehalten. Sie liegen neben dem Bestand, damit dieser flach bleibt. Die
Objektordner (`KTO-001_…`, `VS-003_…`, `IMM-001_…`) verknuepfen die Dateien mit
den Demodatensaetzen.
