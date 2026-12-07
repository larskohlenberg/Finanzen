# ADR 0043 – Zentrale Logo-Bibliothek fuer alle Mandanten

Status: beschlossen am 2026-12-07. Loest ADR 0030 im Punkt Ablage ab; Quelle
(Logodienst), Pruefung der Bilder, Zuordnung ueber Muster und Rueckfall auf das
Kuerzel gelten weiter.

## Kontext

Seit den Mandanten (ADR 0041) hat jeder Bestand sein eigenes `logos.json` und
`logos/`. Viele Gegenparteien kommen in mehreren Mandanten vor (Banken,
Versicherer, Haendler); jedes Logo muesste je Mandant gesucht, abgerufen und
gepflegt werden. Zugleich verraet ein Logo, bei wem ein Haushalt Kunde ist:
Was ein Mandant sieht, darf nichts ueber andere Mandanten preisgeben.

## Entscheidung

- **Eine Bibliothek fuer alle:** `<Datenort>/logos/logos.json` (Eintraege wie
  bisher: `logo_id`, `name`, `domain`, `gegenpartei_pattern`,
  `datei: "logos/<domain>.png"`, `quelle`, `abgerufen_am`) und
  `<Datenort>/logos/<domain>.png`. Ohne `FINANZEN_DATEN` liegt sie unter
  `app/data/logos/` (gitignored). Auch private Gegenparteien (etwa eine
  Arztpraxis) stehen dort. Geschrieben wird atomar je Datei unter einer
  eigenen Schreibsperre; Generationen braucht die Bibliothek nicht.
- **Welches Logo ein Mandant zeigt, ergibt sich aus seinen Daten.** Im Bestand
  steht nur, wo er abweicht, meist nichts: Zusatzmuster
  `{ domain, gegenpartei_pattern }` (die Gegenpartei heisst dort anders; geht
  bei Gleichstand vor) und Ausblendungen `{ domain, ausblenden: true }` (ein
  allgemeines Muster greift dort falsch). Die wirksame Liste rechnet
  `wirksameLogos` in `app/logos.mjs`.
- **Ausgeliefert wird nur, was der Mandant nutzt.** Grunddaten und Bilder
  enthalten nur die Eintraege der wirksamen Liste, deren Muster einen Text
  seiner Daten trifft (Gegenparteien, Regelzahlungen, Vorsorgevertraege,
  Kontonamen), und davon nur `domain`, `name`, `datei` und die treffenden
  Musterteile (`ausgelieferteLogos`); keine `logo_id`, `quelle` oder
  Namensvarianten anderer Mandanten. Ein anderes Bild ist 404 wie ein
  fehlendes; zentrale Bilder nur fuer Domains mit zentralem Eintrag. Die
  Standkennung haengt an einem Hash dieses Ausschnitts samt Bildstand, nicht an
  der ganzen Bibliothek. Eine unlesbare Bibliothek gilt als leer (Warnung im
  Log), damit sie nicht alle Mandanten lahmlegt.
- **Rechte:** Zentrale Eintraege schreibt nur ein Admin aus `zugang.json` oder
  der Betrieb. Andere Benutzer schreiben Zuordnungen in ihrem Mandanten, und
  nur fuer Logos, die sie dort schon angezeigt bekommen; fuer jede andere
  Domain kommt dieselbe Meldung, ob es sie zentral gibt oder nicht. Der
  Bericht nennt ihnen weder die Zahl der zentralen Eintraege noch unbekannte
  Domains. Sonst waere das Werkzeug ein Orakel ueber andere Mandanten.
- **Die Demo nutzt die Bibliothek nicht.** Sie sieht jeder Angemeldete; sie
  behaelt ihr eigenes `logos.json` (leer).
- **Schreibwege:** `logos.json` des Mandanten ist Kerndatei; nur das Werkzeug
  `logos` (mit der Rechtepruefung) und der Umzug schreiben sie, kein Datei-Edit.
- **Umzug:** `app/tools/logos-zentralisieren.mjs` uebernimmt die bisherigen
  Eintraege und Bilder eines Mandanten (gleiche Domain schon zentral: zentraler
  Eintrag bleibt, Muster werden vereinigt) und leert danach sein `logos.json`;
  `master/logos/` faellt aus dem Bestand. Bis dahin wirken die alten
  Vollform-Eintraege samt Bildern aus dem Bestand weiter (sie gehen dem
  zentralen Eintrag derselben Domain vor).

## Verworfene Alternativen

- **Logos je Mandant (wie bisher):** dieselben Logos mehrfach suchen, abrufen
  und pflegen; Verbesserungen an einem Logo erreichen die anderen Mandanten
  nicht.
- **Zwei Ebenen, private Logos im Mandanten:** zentral nur allgemeine Marken,
  Praxen und Handwerker im Bestand. Die Grenze zwischen privat und allgemein
  ist unscharf, und es gaebe zwei Ablagen, zwei Schreibwege und zwei
  Auslieferungen. Die Auslieferung nur genutzter Eintraege schuetzt private
  Logos ebenso.
- **Die ganze Bibliothek an den Browser:** einfacher, aber jeder Mandant saehe,
  bei wem die anderen Kunde sind.
