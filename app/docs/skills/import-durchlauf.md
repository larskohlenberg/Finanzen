# Skill: Import-Durchlauf

Ein Lauf von der Rohdatei bis zum freigegebenen Bestand. Dieser Skill
**orchestriert nur** — die Urteilsarbeit liegt in Subagenten, das Rechnen in
Tools.

Alle Pfade in diesem Skill sind app-relativ: `data/...`, `tools/...` und
`docs/...` liegen unter dem App-Raum. Im Betrieb laeuft jeder Schritt ueber die
Tools des MCP-Servers `finanzen` (siehe `docs/agent-context.md`, „Betrieb ueber
MCP"); lokal auf Demodaten gehen die genannten CLIs.

## Wann diesen Skill nutzen

Nutze ihn, wenn der Nutzer

- neue Belege einspielen will („importier den Auszug", „arbeite die Inbox ab"),
- den Offen-Stapel in einem Zug abgearbeitet haben will.

Nicht nutzen fuer einzelne Korrekturen an bereits freigegebenen Buchungen —
das ist **kategorisierung-review**.

## Kontext, den du kennen musst

- `docs/agent-context.md` — gemeinsame Regeln fuer Status, Herkunft,
  Kategorisierung, Validierung und Agentenprotokoll.
- ADR 0025 (Auto-Freigabe mit Gate) und ADR 0026 (Lernschleife).

## Unteragenten und Modell

Unteragenten halten grosse Rohdateien, Belegtexte und Suchergebnisse aus dem
Hauptkontext heraus. Sie starten aber ohne Vorwissen und lesen erst ihre
Anleitung. Deshalb:

- **Kleiner Lauf: selbst erledigen.** Eine einzelne Rohdatei in einem bekannten
  Format mit bis zu etwa 30 Buchungen normalisierst du selbst, ebenso einen
  Offen-Stapel mit bis zu etwa 5 unbekannten Gegenparteien. Die Anleitungen der
  Unteragenten (`import-agent.md`, `kategorisierungsregel-pflege.md`) gelten
  dann fuer dich.
- **Sonst Unteragenten.** Sie laufen standardmaessig auf dem mittleren Modell.
- **Neues Format: starkes Modell.** Bei einer Bank oder einem Exportformat, das
  im Bestand noch nicht importiert wurde, und beim ersten Import eines Kontos
  rufst du `import-normalisierung` ausdruecklich mit dem starken Modell auf
  (Claude Code: `model: "opus"`). Hier droht die stille Fehlzuordnung von
  Spalten, etwa eine vertauschte Gegenpartei, die keine Pruefung faengt.

## Ablauf

1. **Lernmetriken lesen.** Tool `lernen` (Vorschau) und den Befund vor
   den Lauf stellen: gesperrte Belegstufen und stillzulegende Regeln nennen.
2. **Normalisieren und importieren.** Je Rohdatei den Subagenten
   `import-normalisierung` beauftragen (Ausnahmen siehe „Unteragenten und
   Modell“). Der Lauf haelt nie an. Der Inbox-Lauf
   legt fuer PDFs und Belegfotos den Textvorlauf an, bei Scans und Fotos per
   OCR; Bild oder Scan selbst ansehen nur, wenn OCR nichts taugt. Erkannte
   Duplikate verwirft der Agent per Tool `inbox_verwerfen` (mit `grund`; die
   Datei geht in den Papierkorb, nichts wird geloescht); eine Datei aus
   `error/`, die nach einer Korrektur erneut laufen soll, holt
   `inbox_zurueckholen` in die Inbox-Wurzel.
3. **Verregeln.** Den Subagenten `regel-recherche` auf den Offen-Stapel
   ansetzen. Er legt Regeln mit `belegstufe` an, ruft `recategorize.mjs` und
   schaetzt, was ohne Beleg bleibt, als Agenten-Einzelvorschlag. Er sucht je
   Merchant nur kurz.
4. **Freigeben.** Tool `freigabe` mit `schreiben: true`. Der
   Gate-Grund `anker` heisst nicht „Regel kaputt", sondern: eine bewaehrte
   Regel reicht in ein Konto hinein, auf dem niemand ihre Kategorie je
   entschieden hat. Das ist eine Entscheidung je Paar aus Regel und Konto.
   Grund `abweichung` heisst: der gespeicherte Vorschlag ist aelter als der
   Regelstand. Dann `nachkategorisieren` und erneut freigeben.
   Danach Tool `regelzahlungen_zuordnen` mit `schreiben: true`: die neuen
   Buchungen bekommen ihre `regelzahlung_id`. Regelzahlungen unter
   `uebersprungen` (ausser Konsumplaenen) oder `mehrdeutig` im Bericht nennen.
   Dann Tool `personenbezug` ohne `ids` mit `schreiben: true`: die neuen
   Buchungen bekommen ihre Person aus Regelzahlung oder Regel (ADR 0039).
   `konflikte` im Bericht nennen.
5. **Pruefen.** Tool `pruefbericht` und den Bericht **ungekuerzt** zeigen. Er
   umfasst nur diesen Lauf und offene Bestandsprobleme; die Gesamtsicht
   (`umfang: "bestand"`) gibt es auf Nachfrage und nach einem Erstimport.
   Eigene Kommentare beziehen sich auf diesen Lauf. Eine Auffaelligkeit erst
   ansehen und dann nennen, nie ungeprueft weiterreichen.
6. **Logos nachziehen.** Tool `logos` ohne Argumente: der Bericht nennt die
   haeufigsten Gegenparteien sowie Regelzahlungen und Vorsorgevertraege ohne
   Logo. Neue Gegenparteien ohne Logo dem Nutzer kurz melden. Fuer die
   wiederkehrenden (Versicherer, Arbeitgeber, Haendler mit mehreren Buchungen)
   die Domain bestimmen, das ist Agentenurteil, im Zweifel per Websuche, und
   `logos` mit `eintraege: [{ name, domain, muster }]` erst als Vorschau, dann
   mit `schreiben: true` laufen lassen. Die Logos liegen zentral fuer alle
   Mandanten: das darf nur ein Admin oder der Betrieb; sonst weist das Tool ab,
   dann dem Nutzer die Domain nennen. Das Muster deckt alle allgemeinen
   Schreibweisen der Gegenpartei ab (`|` trennt); was nur in diesem Mandanten
   so heisst, kommt als `zuordnungen: [{ domain, muster }]` dazu. Meldet der Dienst 404, bleibt es beim Kuerzel;
   das ist kein Fehler. Meldet er nur ein sehr kleines Bild (Hinweis im
   Ergebnis), wirkt das Logo gross unscharf: dem Nutzer anbieten, eine bessere
   Datei (PNG oder JPEG, z. B. aus einem Briefkopf oder dem Pressebereich der
   Firma) in die Inbox zu legen. Dann denselben Eintrag mit
   `datei: "data/inbox/<name>.png"` erst als Vorschau, dann mit
   `schreiben: true`; danach die Bilddatei mit `inbox_verwerfen` aus der Inbox
   nehmen. Einmalbuchungen brauchen kein Logo.
7. **Eingang aufraeumen.** Tool `belege_text` mit `schreiben: true`. Das Tool
   entfernt aus `data/inbox/processed/` und `standardized/` jede Datei, deren
   Inhalt nachweislich unter `Belege/` liegt — Abgleich ueber den Inhalts-Hash,
   nie ueber den Dateinamen. Was keinen Nachweis hat, bleibt liegen und steht
   im Bericht unter `offen`; das ist der interessante Fall, kein Fehler.
   `error/` wird nicht angefasst. Ohne `schreiben: true` ist der Lauf eine Vorschau.
   Hineinkopierte Archivexporte liegen in Unterordnern und werden vom Tool
   nicht erfasst — die von Hand abgleichen, wenn welche da sind.
8. **Protokollieren.** Die Zaehler im Agentenprotokoll festhalten
   (`protokoll_eintrag` mit `anlass: "import-durchlauf"`, `notiz`, `zaehler`,
   `schreiben: true`; das Protokoll ist fuer Datei-Edits gesperrt). Dieser
   Eintrag schliesst den Lauf ab: Der naechste Pruefbericht beginnt danach.

## Zentrale Regeln

- **Keine Vorab-Zustimmung einholen.** Das Gate entscheidet, der Pruefbericht
  ist die Kontrolle. Bucket-Dialoge gehoeren nicht in diesen Skill — sie waren
  der Engpass, den er abschafft.
- **Den Pruefbericht vollstaendig zeigen**, nicht zusammenfassen. Er ist der
  einzige Ort, an dem der Nutzer sieht, was in diesem Lauf automatisch geschah.
- **Textvorschlaege aus Station 2 nie selbst uebernehmen.** Sie aendern
  kuenftiges Verhalten und brauchen ein Wort des Nutzers.
- **Bei einem harten Validierungsfehler stoppen.** Der Lauf haelt nicht fuer
  Entscheidungen an, aber sehr wohl fuer kaputte Daten.

## Do's

- Den Bericht mit den groessten Betraegen und der Zahl der Agenten-Schaetzungen
  eroeffnen — dort ist die Aufmerksamkeit am wertvollsten.
- Am Gate gescheiterte Regeln als Arbeitsliste anbieten: das ist Regelarbeit an
  einer Handvoll Muster, nicht an hunderten Buchungen.
- Neue Haendler des Laufs ausdruecklich benennen. Sie hat noch nie jemand
  gesehen.
- Nach einem Erstimport die Gesamtsicht dazuholen und die Sektion „Regeln auf
  Konten ohne menschlichen Anker" mitlesen. Oben stehen die verliehenen
  Belegstufen — dort hat das Gate gehalten und dort liegt die Arbeit. Darunter
  steht, was neu erschlossen wurde: nicht blockiert, aber auch nie geprueft.

## Don'ts

- **Keine Regel aus einer Schaetzung.** Was ohne Beleg bleibt, schaetzt der
  Agent als Einzelvorschlag (Herkunft `agent`); `KAT-012` nur, wenn keine
  Kategorie plausibel ist. Korrigiert wird spaeter ueber den Herkunftsfilter
  der Transaktionsansicht.
- **Keinen Saldo-Anker uebernehmen, der nicht reconciliert.**
- **Keine Regel selbst anlegen** — das ist Station 3.
- **Den Pruefbericht nicht auf „alles in Ordnung" eindampfen.**
- **Keine Bestandsthemen ohne Anlass kommentieren.** Was der Nutzer schon kennt
  und nichts mit diesem Lauf zu tun hat, bleibt ungesagt.
- **Den Eingang nicht voll zuruecklassen.** Ein Eingang, in dem verarbeitete
  Dateien liegen bleiben, zwingt jeden naechsten Lauf zu der Frage, was davon
  schon drin ist — und die beantwortet der Bestand nicht, weil ein importierter
  Beleg im Eingang aussieht wie ein neuer.
