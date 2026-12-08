---
name: import-durchlauf
description: Belege importieren und den Bestand in einem Lauf bis zur Freigabe bringen — normalisieren, verregeln, freigeben, pruefen. Nutzen bei "importier den Auszug", "arbeite die Inbox ab", "die offenen Buchungen abarbeiten" oder wenn neue Kontoauszuege eingespielt werden sollen.
---

# Import-Durchlauf

Die vollstaendige Betriebsanweisung steht in `app/docs/skills/import-durchlauf.md`
(auch als MCP-Prompt `import-durchlauf`). **Lies sie zuerst und folge ihr** — dieses Dokument ist nur der Einstieg, damit
der Durchlauf per Name auffindbar ist.

Ebenfalls lesen, bevor Daten angefasst werden: `app/docs/agent-context.md`
(Resource `finanzen://docs/agent-context`).

## Der Lauf in Kurzform

Jeder Schritt laeuft ueber die Tools des
MCP-Servers `finanzen` (`mcp__finanzen__*`). Ohne `schreiben: true` ist jeder
Lauf eine Vorschau.

0. Unteragent oder selbst? Kleiner Lauf (eine Datei, bekanntes Format, bis
   etwa 30 Buchungen; bis etwa 5 unbekannte Gegenparteien): selbst erledigen.
   Unteragenten laufen auf Sonnet; bei neuer Bank, neuem Format oder erstem
   Import eines Kontos `import-normalisierung` mit `model: "opus"` aufrufen.
   Details im Abschnitt „Unteragenten und Modell“ der Betriebsanweisung.
1. `lernen` — Metriken vor den Lauf stellen.
2. Je Rohdatei den Subagenten **`import-normalisierung`** beauftragen. Der
   Inbox-Lauf legt fuer PDFs und Fotos den Textvorlauf an (Scans und Fotos per
   OCR); Bild oder Scan selbst ansehen nur, wenn OCR nichts taugt. Erkannte
   Duplikate per `inbox_verwerfen` (mit `grund`) in den Papierkorb schieben.
3. Den Subagenten **`regel-recherche`** auf den Offen-Stapel ansetzen. Er
   verregelt, was belegt ist, und schaetzt den Rest als Einzelvorschlag.
4. `freigabe` mit `schreiben: true`, danach `regelzahlungen_zuordnen` und
   `personenbezug` (beide mit `schreiben: true`).
5. `pruefbericht` — **ungekuerzt zeigen**. Er umfasst nur diesen Lauf und offene
   Bestandsprobleme; Gesamtsicht mit `umfang: "bestand"` nur auf Nachfrage.
6. `logos` — Bericht lesen, neue Gegenparteien ohne Logo melden, fuer die
   wiederkehrenden die Domain bestimmen und Logos nachziehen (Vorschau, dann
   `schreiben: true`). Liefert der Dienst nur ein winziges Bild, eine bessere
   Datei aus der Inbox ueber `datei` je Eintrag uebernehmen.
7. `belege_text` mit `schreiben: true` — raeumt `processed/` und
   `standardized/` per Inhalts-Hash ab. Ohne Nachweis bleibt die Datei liegen
   und steht unter `offen`. `error/` bleibt unangetastet.
8. Zaehler protokollieren (`protokoll_eintrag` mit `anlass: "import-durchlauf"`,
   `schreiben: true`). Der Eintrag schliesst den Lauf ab.

## Die drei Regeln, die den Unterschied machen

- **Keine Vorab-Zustimmung einholen.** Das Gate entscheidet, der Pruefbericht
  ist die Kontrolle. Bucket-Dialoge waren der Engpass, den dieser Lauf abschafft.
- **Der Lauf haelt nie an.** Was ohne Beleg bleibt, schaetzt der Agent
  (Herkunft `agent`, keine Regel); der Nutzer korrigiert spaeter. Erfunden
  wird trotzdem nichts: unbekanntes Konto wird angelegt, unlesbare Zeilen gehen
  nach `error/`, ein nicht reconcilierender Kontostand wird **nicht**
  geschrieben.
- **Textvorschlaege fuer Skill-Dokumente nie selbst uebernehmen.** Sie aendern
  kuenftiges Verhalten und brauchen ein Wort des Nutzers.
