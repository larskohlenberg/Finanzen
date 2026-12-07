# Mandanten und Zugriffsrechte (Etappe 1 und 2) – Umsetzungsplan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Die App fuehrt beliebig viele, strikt getrennte Mandanten. Jede Anfrage laeuft durch einen zentralen Eingang, der Benutzer und Recht prueft. Admins pflegen Benutzer und Rechte in einem Admin-Bereich, ein Sicherheitsprotokoll haelt Zugriffe und Aenderungen fest.

**Architecture:**
- **Ablage:** Je Mandant ein Ordner `<Datenort>/mandanten/MND-xxx/` mit `master`, `inbox`, `import-profile`, `papierkorb` und `Belege`. Logische Pfade (`data/master`, `Belege/…`) bleiben, der Mandant ist ein Kontext.
- **App-Server:** Er wird zum Router mit Eingang (`/m/<ID>/…`, `/demo/…`, `/admin/…`, `/`). Dahinter liegt je Bestand ein „Bestandsdienst“ mit dem bisherigen Verhalten.
- **Werkzeuge und stdio-MCP:** Sie bekommen den Mandanten ueber `FINANZEN_MANDANT`. Unterprozesse erben die Angabe, wie schon den Datenort (ADR 0036).

**Tech Stack:** Node.js 22+ ohne Laufzeitabhaengigkeiten, `node --test`, Playwright (`playwright-core`) fuer Browsertests, Vanilla-JS-Module im Browser.

**Spec:** `docs/superpowers/specs/2026-12-07-mandanten-design.md` (Etappen 1 und 2; MCP uebers Netz, Schluessel und OAuth sind nicht Teil dieses Plans).

## Global Constraints

- **Keine neuen Abhaengigkeiten.** Nur Node-Bordmittel, Browser ohne neue Bibliothek (AGENTS.md).
- **Mandantenkennung:** genau `/^MND-\d{3}$/`. Fortlaufend, nie neu vergeben. Anzeigename frei, 1–60 Zeichen.
- **Zwei Rechtestufen:** `lesen`, `schreiben`. `schreiben` schliesst `lesen` ein. Admin ist eine eigene Eigenschaft und gibt keinen Mandantenzugriff.
- **Standard ist „nein“.** Wer nicht in `zugang.json` steht oder kein Recht auf den Mandanten hat, bekommt dieselbe Antwort wie bei einem nicht vorhandenen Mandanten: HTTP 404 `{"status":"abgelehnt","grund":"nicht-gefunden"}` bzw. die Seite „Kein Zugang“.
- **Kein stiller Rueckfall:**
  - Ein Mandantenpfad ohne Mandant bricht mit `MandantFehler` ab.
  - Der Server startet ohne `--proxy-ip` nur mit `--lokal`.
  - Ein altes Layout (`<Datenort>/master` ohne `mandanten/`) bricht mit Hinweis auf `mandanten-umzug.mjs` ab.
- **Schreib-Ausnahmen der Web-App sind genau drei:** Inbox-Upload (Recht `schreiben`), Admin-API (nur `zugang/zugang.json` und `zugang/mandanten.json`, nur fuer Admins) und das Sicherheitsprotokoll. Jeder Schreibzugriff kommt per POST/PUT mit Origin-Pruefung und der Kopfzeile `X-Finanzen-Schreiben: 1` (Upload weiter mit `X-Finanzen-Upload: 1`).
- **Sicherheitsprotokoll:** `zugang/sicherheit.jsonl`. Felder genau `zeit, ereignis, benutzer, mandant, weg, ergebnis, grund`, nie Finanzinhalte, Betraege, Belegnamen oder Schluessel. Aufbewahrung 12 Monate (365 Tage).
- **Betraege und Daten:** Betraege bleiben Decimal-Strings. Testdaten sind erfunden, keine echten Namen, IBANs oder Betraege. Benutzernamen in Tests: `eigentuemer`, `mitglied`, `eltern`, `verwalter`, `fremd`.
- **Commits und Pfade:** Commit-Texte auf Deutsch ohne Umlaute. Neuer Code, der Daten-Orte braucht, geht ueber `datenort.mjs` und `bestandOrte`, nie ueber `path.join(app, "data", …)`.
- **Abschluss jeder Aufgabe:** `npm test` gruen und `npm run typen` gruen.

## Review Focus

- **Belegdatei per direkter Adresse eines fremden Mandanten** (`/m/MND-002/Belege/x.pdf` als `mitglied`): Erwartet wird 404, wie bei einer nicht vorhandenen Datei, und eine Protokollzeile `abgewiesen`. Abgedeckt in Aufgabe 9 (Matrix).
- **Pfad-Tricks im Praefix** (`/m/MND-001/../MND-002/api/v1/stand`, `/m/mnd-002/`, `/m/MND-002%2F..`, doppelte Schraegstriche): Erwartet wird nie ein Zugriff auf einen anderen Mandanten als den geprueften, sondern 404. Abgedeckt in Aufgabe 6 (`zerlegeAdresse`-Tests).
- **`zugang.json` kaputt oder halb geschrieben** (ungueltiges JSON, unbekanntes Recht, kein Admin): Der Server weist alles ab (ausser `lokal`), protokolliert `zugang-unlesbar` und stuerzt nicht ab. Abgedeckt in Aufgabe 4 (Ablage) und Aufgabe 9 (Server).
- **Gleichzeitige Admin-Aenderungen** (zwei Tabs speichern auf demselben Stand): Der zweite bekommt 409 `stand-veraltet`, nichts geht verloren. Abgedeckt in Aufgabe 11.
- **Recht waehrend einer offenen Seite entzogen:** Die naechste Anfrage dieser Seite wird abgewiesen, ohne Neustart und ohne Cache-Rest. Abgedeckt in Aufgabe 9.

---

## Dateistruktur

| Datei | Verantwortung |
|---|---|
| `app/tools/lib/datenort.mjs` (aendern) | logisch ↔ physisch mit Mandant, Layout-Pruefung, `zugangOrdner` |
| `app/tools/lib/bestand-orte.mjs` (aendern) | Orte eines Bestands aus seiner Lage ableiten |
| `app/tools/data-root.mjs` (aendern) | CLI-Datenroot mit Mandantenpflicht |
| `app/zugang/kennung.mjs` (neu) | Mandantenkennung pruefen und hochzaehlen |
| `app/zugang/zugang.mjs` (neu) | reines Rechtemodell: pruefen, `pruefe`, Admin-Operationen, Kontext |
| `app/zugang/zugang-ablage.mjs` (neu) | `zugang.json` und `mandanten.json` lesen, cachen und atomar schreiben |
| `app/zugang/sicherheit.mjs` (neu) | Sicherheitsprotokoll schreiben, lesen und kuerzen |
| `app/zugang/eingang.mjs` (neu) | Identitaet aus der Anfrage, Adresse zerlegen |
| `app/bestand-dienst.mjs` (neu) | bisheriges Bestandsverhalten des Servers (APIs, Upload, Export, Statik) fuer genau einen Bestand |
| `app/admin-api.mjs` (neu) | Admin-Routen |
| `app/server.mjs` (aendern) | Router, Eingang, Start mit `--lokal` und `--proxy-ip` |
| `app/tools/neuer-mandant.mjs` (neu) | Mandant anlegen, bei Neuinstallation auch `zugang.json` |
| `app/tools/mandanten-umzug.mjs` (neu) | altes Layout nach MND-001 umziehen |
| `app/mcp/server.mjs`, `app/mcp/protokoll.mjs` (aendern) | `--mandant`, `--benutzer`, Pruefung je Werkzeugaufruf |
| `app/tools/lib/schreiblauf.mjs` (aendern) | Protokollzeile `schreiben` nach jedem erfolgreichen Schreiblauf |
| `app/data-loader.mjs`, `app/demo-modus.mjs`, `app/runtime.mjs`, `app/rahmen.mjs`, `app/aktionen/rahmen.mjs`, `app/i18n.js` (aendern) | Modus und Mandant aus der Adresse, Mandantenschalter |
| `app/views/admin.mjs`, `app/views/zugaenge.mjs` (neu) | Admin-Bereich, Protokoll je Mandant |
| `ops/aktualisieren.sh`, `ops/systemd/*` (aendern) | Pruefung je Mandant, Schreibrechte per Drop-in |
| Doku | ADR 0041, ADR 0042, AGENTS.md/AGENTS.en.md, CONTEXT.md, `app/docs/agent-context.md`, `app/mcp/vertrag.mjs`, `docs/betrieb.md` |

---

### Task 1: Mandantenkennung und Datenort mit Mandant

**Files:**
- Create: `app/zugang/kennung.mjs`
- Modify: `app/tools/lib/datenort.mjs`
- Test: `tests/datenort.test.mjs` (erweitern), `tests/kennung.test.mjs` (neu)

**Interfaces:**
- Produces:
  - `kennung.mjs`:
    - `MANDANT_MUSTER: RegExp`
    - `istMandantenKennung(s: string): boolean`
    - `naechsteKennung(vorhandene: string[]): string` (`[] → "MND-001"`, `["MND-001","MND-003"] → "MND-004"`, ab `MND-999` wirft sie einen Fehler)
  - `datenort.mjs`:
    - `class MandantFehler extends DatenortFehler`
    - `datenortWurzel(app: string, env?): string` (`FINANZEN_DATEN` oder `<app>/data`)
    - `mandantenOrdner(app, mandant, env?): string`
    - `zugangOrdner(app, env?): string` (`<Wurzel>/zugang`)
    - `physisch(app, relativ, env = process.env, mandant = env.FINANZEN_MANDANT): string`
    - `logisch(app, absolut, env?): string`
    - `physischeWurzeln(app, relativ, env?, mandant?)`
    - `pruefeDatenort(app, env?): string`

- [ ] **Step 1: Write the failing tests**

```js
// tests/kennung.test.mjs
test("naechsteKennung zaehlt ueber die hoechste hinaus", () => {
  assert.equal(naechsteKennung([]), "MND-001");
  assert.equal(naechsteKennung(["MND-001", "MND-003"]), "MND-004");
  assert.throws(() => naechsteKennung(["MND-999"]));
  assert.equal(istMandantenKennung("MND-012"), true);
  for (const s of ["mnd-012", "MND-12", "MND-0123", "MND-012/", ""]) assert.equal(istMandantenKennung(s), false);
});

// tests/datenort.test.mjs (neu dazu)
const env = { FINANZEN_DATEN: "/srv/fin" };
test("Mandantenpfade liegen im Mandantenordner", () => {
  assert.equal(physisch(app, "data/master/konten.json", env, "MND-002"), "/srv/fin/mandanten/MND-002/master/konten.json");
  assert.equal(physisch(app, "data/inbox/a.pdf", env, "MND-002"), "/srv/fin/mandanten/MND-002/inbox/a.pdf");
  assert.equal(physisch(app, "Belege/Haus/x.pdf", env, "MND-002"), "/srv/fin/mandanten/MND-002/Belege/Haus/x.pdf");
  assert.equal(physisch(app, "data/logs/mcp.log", env, "MND-002"), "/srv/fin/logs/mcp.log");
  assert.equal(physisch(app, "data/demo/konten.json", env), path.join(app, "data/demo/konten.json"));
});
test("ohne Mandant bricht ein Mandantenpfad ab", () => {
  assert.throws(() => physisch(app, "data/master", env), MandantFehler);
  assert.throws(() => physisch(app, "Belege/x.pdf", env, "mnd-1"), MandantFehler);
});
test("Mandant aus FINANZEN_MANDANT, ohne FINANZEN_DATEN im Checkout", () => {
  assert.equal(physisch(app, "data/master", { FINANZEN_MANDANT: "MND-001" }), path.join(app, "data/mandanten/MND-001/master"));
});
test("logisch kehrt physisch um", () => {
  assert.equal(logisch(app, "/srv/fin/mandanten/MND-002/Belege/x.pdf", env), "Belege/x.pdf");
  assert.equal(logisch(app, "/srv/fin/mandanten/MND-002/master/konten.json", env), "data/master/konten.json");
});
test("altes Layout wird erkannt", async () => {
  // tmp-Datenort mit master/ ohne mandanten/
  assert.throws(() => pruefeDatenort(app, { FINANZEN_DATEN: altOrt }), /mandanten-umzug/);
});
```

- [ ] **Step 2: Run the tests to verify they fail.**
  Run: `node --test tests/kennung.test.mjs tests/datenort.test.mjs`. Expected: FAIL, weil `kennung.mjs` und `MandantFehler` fehlen.

- [ ] **Step 3: Implement.**
  - **Mandantenpfade** sind `data/master`, `data/inbox`, `data/import-profile`, `data/papierkorb` (je mit allem darunter) und `Belege`. `data/demo` und `data/demo-belege` bleiben im Checkout. Alles andere unter `data/` liegt an `<Wurzel>/<rest>`.
  - **`pruefeDatenort`:**
    - Hat die Wurzel `master/`, aber kein `mandanten/`, wirft sie `DatenortFehler("Altes Layout … erst node app/tools/mandanten-umzug.mjs ausfuehren")`.
    - Ist `FINANZEN_DATEN` gesetzt und liegt im Checkout ein eigenes `app/data/master` oder `app/data/mandanten`, wirft sie den Fehler „Doppelter Bestand“ wie bisher.
    - Die Rueckgabe nennt die Wurzel.
  - **Bisherige Faelle:** Die vorhandenen Tests in `datenort.test.mjs`, die `data/master` ohne Mandant erwarten, werden auf den Mandantenfall umgestellt, nicht geloescht.

- [ ] **Step 4: Run the tests to verify they pass.**
  Run: `node --test tests/kennung.test.mjs tests/datenort.test.mjs`. Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add app/zugang/kennung.mjs app/tools/lib/datenort.mjs tests/kennung.test.mjs tests/datenort.test.mjs
git commit -m "feat(mandanten): Datenort bildet logische Pfade je Mandant ab"
```

### Task 2: Bestandsorte aus der Lage und Mandantenpflicht der CLIs

**Files:**
- Modify: `app/tools/lib/bestand-orte.mjs`, `app/tools/data-root.mjs`, `package.json` (Skripte), `app/mcp/pfade.mjs` (nur Aufrufe von `physisch`/`physischeWurzeln`)
- Test: `tests/bestand-orte.test.mjs` (neu), `tests/cli-datenroot-pflicht.test.mjs` (erweitern)

**Interfaces:**
- Consumes: aus Task 1 `physisch`, `MandantFehler`, `MANDANT_MUSTER`.
- Produces:
  - `bestandOrte(app, datenroot, env?) -> { inbox, profile, papierkorb, belege: string|null }`. Liegt `datenroot` (bzw. das Original eines Entwurfs) unter `…/mandanten/MND-xxx/master`, sind die Orte die Geschwisterordner: `…/MND-xxx/{inbox,import-profile,papierkorb,Belege}`. Sonst liegen sie im eigenen Ordner, und `belege` ist `null`. Der Sonderfall fuer `data/master` entfaellt.
  - `pflichtDatenroot("data/master")` wirft ohne `FINANZEN_MANDANT` einen `MandantFehler` mit dem Text `Mandant fehlt: FINANZEN_MANDANT=MND-001 setzen (Datenbestand data/master).`.

- [ ] **Step 1: Write the failing tests**

```js
test("Orte eines Mandantenbestands sind seine Geschwister", () => {
  const o = bestandOrte(app, "/srv/fin/mandanten/MND-002/master", {});
  assert.deepEqual(o, { inbox: "/srv/fin/mandanten/MND-002/inbox", profile: "/srv/fin/mandanten/MND-002/import-profile", papierkorb: "/srv/fin/mandanten/MND-002/papierkorb", belege: "/srv/fin/mandanten/MND-002/Belege" });
});
test("Demo und Fixtures behalten eigene Orte ohne Belegablage", () => {
  assert.equal(bestandOrte(app, path.join(app, "data/demo")).belege, null);
});
test("CLI mit data/master ohne Mandant bricht mit Exitcode 2 ab", () => {
  const r = spawnSync(process.execPath, ["app/tools/validator.mjs", "data/master"], { env: { ...process.env, FINANZEN_MANDANT: "" } });
  assert.equal(r.status, 2);
  assert.match(String(r.stderr), /FINANZEN_MANDANT=MND-001/);
});
```

- [ ] **Step 2: Run** `node --test tests/bestand-orte.test.mjs tests/cli-datenroot-pflicht.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement.**
  - **`bestandOrte`:** neu ueber das Muster der Lage. Der Entwurfsfall bleibt ueber `bestandZumEntwurf` wie heute.
  - **`dataRootFromArg`:** reicht `MandantFehler` durch. Die CLI-Einstiege, die heute `DatenortFehler` mit Exitcode 2 melden, erfassen das ueber die Vererbung mit.
  - **`package.json`:** Die Skripte mit `app/data/master` werden auf `data/master` umgestellt. `npm run validate:master` braucht damit `FINANZEN_MANDANT`, das steht in der Doku (Task 15).
- [ ] **Step 4: Run** `npm test`. Expected: PASS. Faellt ein Test um, weil er `data/master` ohne Mandant nutzt, wird er auf einen tmp-Datenort mit `FINANZEN_MANDANT` umgestellt.
- [ ] **Step 5: Commit** `feat(mandanten): Bestandsorte je Mandant, CLIs verlangen FINANZEN_MANDANT`

### Task 3: Rechtemodell (rein)

**Files:**
- Create: `app/zugang/zugang.mjs`
- Test: `tests/zugang.test.mjs`

**Interfaces:**
- Consumes: `istMandantenKennung` (Task 1).
- Produces:
  - **Formate:**
    - `zugang.json`: `{ format: 1, benutzer: [{ name, anzeigename, admin: boolean, rechte: { [MND-xxx]: "lesen"|"schreiben" } }] }`
    - `mandanten.json`: `{ format: 1, mandanten: [{ id, name, angelegt: "YYYY-MM-DD" }] }`
  - **Typen:**
    - `Identitaet = { weg: "web"|"mcp-ssh"|"lokal"|"betrieb", benutzer: string|null }`
    - `Daten = { zugang, mandanten }`
  - **Funktionen:**
    - `pruefeZugangsdaten(daten): string[]`: Fehlertexte bei Format ≠ 1, doppelten Benutzernamen, Recht auf unbekannten Mandanten, unbekannter Rechtestufe, keinem Admin, ungueltiger Kennung oder Anzeigename ausserhalb 1–60 Zeichen.
    - `pruefe({ identitaet, mandant, recht }, daten): { ok: true, kontext } | { ok: false, grund: "nicht-gefunden", detail: "unbekannter-benutzer"|"unbekannter-mandant"|"kein-recht"|"nur-lesen" }`
    - `erlaubteMandanten(identitaet, daten): { id, name, recht }[]`, sortiert nach `id`
    - `istAdmin(identitaet, daten): boolean`
    - `istKontext(x): boolean`
    - `setzeBenutzer(daten, { name, anzeigename, admin, rechte }): Daten`
    - `entferneBenutzer(daten, name): Daten`
    - `benenneMandant(daten, id, name): Daten`
    - `class ZugangFehler extends Error`
  - **Kontext:** `kontext = Object.freeze({ mandant, recht, identitaet })`, markiert mit einem modul-privaten Symbol. `istKontext` prueft dieses Symbol, nichts sonst erzeugt einen gueltigen Kontext.
  - **Lokal und Betrieb:** `lokal` und `betrieb` duerfen jeden vorhandenen Mandanten schreiben, und `istAdmin` ist fuer `lokal` wahr. Ein unbekannter Mandant bleibt auch fuer sie `nicht-gefunden`.

- [ ] **Step 1: Write the failing tests**

```js
const daten = {
  zugang: { format: 1, benutzer: [
    { name: "eigentuemer", anzeigename: "E", admin: true, rechte: { "MND-001": "schreiben", "MND-002": "schreiben" } },
    { name: "mitglied", anzeigename: "M", admin: false, rechte: { "MND-001": "schreiben" } },
    { name: "eltern", anzeigename: "P", admin: false, rechte: { "MND-002": "lesen" } },
    { name: "verwalter", anzeigename: "V", admin: true, rechte: {} },
  ] },
  mandanten: { format: 1, mandanten: [{ id: "MND-001", name: "Haushalt", angelegt: "2026-12-07" }, { id: "MND-002", name: "Eltern", angelegt: "2026-12-07" }] },
};
const web = (benutzer) => ({ weg: "web", benutzer });
test("Matrix pruefe", () => {
  const f = (b, m, r) => pruefe({ identitaet: web(b), mandant: m, recht: r }, daten);
  assert.equal(f("eigentuemer", "MND-002", "schreiben").ok, true);
  assert.deepEqual(f("mitglied", "MND-002", "lesen"), { ok: false, grund: "nicht-gefunden", detail: "kein-recht" });
  assert.deepEqual(f("eltern", "MND-002", "schreiben"), { ok: false, grund: "nicht-gefunden", detail: "nur-lesen" });
  assert.equal(f("verwalter", "MND-001", "lesen").ok, false);
  assert.deepEqual(f("fremd", "MND-001", "lesen"), { ok: false, grund: "nicht-gefunden", detail: "unbekannter-benutzer" });
  assert.deepEqual(f("eigentuemer", "MND-009", "lesen"), { ok: false, grund: "nicht-gefunden", detail: "unbekannter-mandant" });
});
test("Kontext ist nicht faelschbar", () => {
  const { kontext } = pruefe({ identitaet: web("mitglied"), mandant: "MND-001", recht: "lesen" }, daten);
  assert.equal(istKontext(kontext), true);
  assert.equal(istKontext({ ...kontext }), false);
  assert.equal(Object.isFrozen(kontext), true);
});
test("letzter Admin bleibt", () => {
  const ohneV = entferneBenutzer(daten, "verwalter");
  assert.throws(() => setzeBenutzer(ohneV, { name: "eigentuemer", anzeigename: "E", admin: false, rechte: {} }), ZugangFehler);
});
test("pruefeZugangsdaten findet Fehler", () => {
  const kaputt = structuredClone(daten);
  kaputt.zugang.benutzer[1].rechte["MND-007"] = "lesen";
  kaputt.zugang.benutzer[2].rechte["MND-002"] = "alles";
  assert.equal(pruefeZugangsdaten(kaputt).length, 2);
});
test("erlaubteMandanten", () => {
  assert.deepEqual(erlaubteMandanten(web("mitglied"), daten).map((m) => m.id), ["MND-001"]);
  assert.deepEqual(erlaubteMandanten({ weg: "lokal", benutzer: null }, daten).map((m) => m.id), ["MND-001", "MND-002"]);
});
```

- [ ] **Step 2: Run** `node --test tests/zugang.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** reine Funktionen ohne I/O. `setzeBenutzer`, `entferneBenutzer` und `benenneMandant` geben neue Objekte zurueck und rufen am Ende `pruefeZugangsdaten`. Bei Fehlern werfen sie `ZugangFehler` mit dem ersten Fehlertext.
- [ ] **Step 4: Run** `node --test tests/zugang.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(zugang): reines Rechtemodell mit nicht faelschbarem Mandantenkontext`

### Task 4: Ablage der Zugangsdaten

**Files:**
- Create: `app/zugang/zugang-ablage.mjs`
- Test: `tests/zugang-ablage.test.mjs`

**Interfaces:**
- Consumes: `pruefeZugangsdaten` (Task 3), `ersetzeDatei` (`app/tools/lib/datei.mjs`).
- Produces:
  - `erstelleZugangsAblage(ordner: string) -> { lies(): Promise<{ daten: Daten, stand: string } | { fehler: string }>, aendere(fn: (Daten) => Daten, { stand }): Promise<{ daten, stand }> }`
  - `class StandVeraltet extends Error`
  - `stand` ist der SHA-256 ueber den Inhalt beider Dateien, gekuerzt auf 16 Hexzeichen.
  - `lies` cacht ueber `mtimeMs` und Groesse beider Dateien. Bei ungueltigem Inhalt liefert es `{ fehler }`, und der Aufrufer sperrt dann.
  - `aendere`:
    - laeuft in einer In-Prozess-Warteschlange;
    - liest frisch und vergleicht mit dem uebergebenen `stand` (sonst `StandVeraltet`);
    - wendet `fn` an, prueft und schreibt beide Dateien mit `ersetzeDatei` (zuerst `mandanten.json`, dann `zugang.json`).

- [ ] **Step 1: Write the failing tests**

```js
test("aendere schreibt atomar und erkennt veralteten Stand", async () => {
  const ablage = erstelleZugangsAblage(await tmpZugang(daten));
  const { stand } = await ablage.lies();
  await ablage.aendere((d) => benenneMandant(d, "MND-002", "Eltern Nord"), { stand });
  await assert.rejects(ablage.aendere((d) => d, { stand }), StandVeraltet);
  assert.equal((await ablage.lies()).daten.mandanten.mandanten[1].name, "Eltern Nord");
});
test("kaputte Datei liefert fehler statt Daten", async () => {
  const ordner = await tmpZugang(daten);
  await writeFile(path.join(ordner, "zugang.json"), "{ halb");
  assert.ok((await erstelleZugangsAblage(ordner).lies()).fehler);
});
test("Aenderung von aussen wird ohne Neustart gesehen", async () => { /* Datei ersetzen, mtime aendern, lies() liefert neuen Inhalt */ });
```

- [ ] **Step 2: Run** `node --test tests/zugang-ablage.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** mit Dateimodus 0640.
- [ ] **Step 4: Run** `node --test tests/zugang-ablage.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(zugang): Zugangsdaten atomar lesen und schreiben`

### Task 5: Sicherheitsprotokoll

**Files:**
- Create: `app/zugang/sicherheit.mjs`
- Test: `tests/sicherheit.test.mjs`

**Interfaces:**
- Produces:
  - `EREIGNISSE = ["mandant-geoeffnet", "abgewiesen", "rechte-geaendert", "admin-geaendert", "benutzer-entfernt", "mandant-umbenannt", "mandant-angelegt", "schreiben", "zugang-unlesbar", "umzug"]`
  - `erstelleSicherheitsprotokoll(datei: string, { jetzt = () => new Date() } = {}) -> { melde(e): Promise<void>, lies({ seitTagen = 30, mandant = null } = {}): Promise<Zeile[]> }`
  - `Zeile = { zeit, ereignis, benutzer, mandant, weg, ergebnis: "ok"|"abgewiesen", grund }`. Fehlende Felder sind `null`, andere Schluessel werden verworfen.
- **Regeln:**
  - `mandant-geoeffnet` wird je `(benutzer, mandant, Kalendertag)` nur einmal geschrieben (In-Speicher-Menge, neu je Tag).
  - Beim ersten `melde` eines Kalendertags werden Zeilen aelter als 365 Tage entfernt, atomar per `ersetzeDatei`. Sonst wird mit `haengeAn` angehaengt.
  - Ein Schreibfehler wird ins Serverlog geschrieben und nicht geworfen, das Protokoll darf keinen Zugriff verhindern. Ausnahme: Admin-Aenderungen. Dort wirft die Admin-API vor dem Speichern, wenn das Protokoll nicht schreibbar ist (Task 11).

- [ ] **Step 1: Write the failing tests**

```js
test("nur erlaubte Felder, keine Inhalte", async () => {
  const p = erstelleSicherheitsprotokoll(datei);
  await p.melde({ ereignis: "abgewiesen", benutzer: "fremd", mandant: "MND-002", weg: "web", ergebnis: "abgewiesen", grund: "kein-recht", betrag: "-12.34" });
  const [z] = await p.lies();
  assert.deepEqual(Object.keys(z).sort(), ["benutzer", "ereignis", "ergebnis", "grund", "mandant", "weg", "zeit"]);
});
test("mandant-geoeffnet einmal je Tag", async () => { /* zweimal melden, eine Zeile; jetzt +1 Tag, zweite Zeile */ });
test("aelter als 365 Tage wird gekuerzt", async () => { /* Zeile mit zeit vor 400 Tagen vorbelegen, melden, lies(seitTagen: 1000) ohne sie */ });
test("unbekanntes Ereignis wirft", async () => { await assert.rejects(p.melde({ ereignis: "egal" })); });
```

- [ ] **Step 2: Run** `node --test tests/sicherheit.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `node --test tests/sicherheit.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(zugang): Sicherheitsprotokoll mit Feldliste und 12 Monaten Aufbewahrung`

### Task 6: Eingang: Identitaet und Adresse

**Files:**
- Create: `app/zugang/eingang.mjs`
- Test: `tests/eingang.test.mjs`

**Interfaces:**
- Consumes: `istMandantenKennung` (Task 1).
- Produces:
  - `ermittleIdentitaet(req, { proxyIp, lokal }) -> Identitaet | null`
    - Mit `lokal`: `{ weg: "lokal", benutzer: null }`.
    - Mit `proxyIp`: nur von dieser Adresse und mit nicht-leerem `Remote-User` (getrimmt, 1–100 Zeichen, `^[A-Za-z0-9._@-]+$`) ergibt sich `{ weg: "web", benutzer }`, sonst `null`.
    - Die bisherige `pruefeZugang`-Logik geht hierher.
  - `zerlegeAdresse(rohPfad) -> { bereich: "mandant", mandant, rest } | { bereich: "demo", rest } | { bereich: "admin", rest } | { bereich: "wurzel" } | { bereich: "ungueltig" }`
    - Dekodiert genau einmal.
    - `ungueltig` bei `..`-Segmenten, leeren Segmenten, `%2F` nach dem Dekodieren, Backslash oder NUL, und bei einem Mandantensegment, das nicht `MND-\d{3}` ist.
    - `rest` beginnt immer mit `/`. `/m/MND-001` ohne Schraegstrich ergibt `rest: "/"`.

- [ ] **Step 1: Write the failing tests**

```js
test("zerlegeAdresse", () => {
  assert.deepEqual(zerlegeAdresse("/m/MND-002/api/v1/stand"), { bereich: "mandant", mandant: "MND-002", rest: "/api/v1/stand" });
  assert.deepEqual(zerlegeAdresse("/demo/Belege/a.pdf"), { bereich: "demo", rest: "/Belege/a.pdf" });
  assert.deepEqual(zerlegeAdresse("/admin/api/zugang"), { bereich: "admin", rest: "/api/zugang" });
  assert.deepEqual(zerlegeAdresse("/"), { bereich: "wurzel" });
  for (const p of ["/m/MND-001/../MND-002/api/v1/stand", "/m/mnd-002/", "/m/MND-002%2F..%2FMND-001/", "/m//MND-001/", "/m/MND-001/a%00b", "/x/MND-001/"])
    assert.equal(zerlegeAdresse(p).bereich, "ungueltig", p);
});
test("Remote-User nur vom Proxy", () => {
  const req = (ip, user) => ({ socket: { remoteAddress: ip }, headers: user === undefined ? {} : { "remote-user": user } });
  assert.deepEqual(ermittleIdentitaet(req("10.0.0.2", "mitglied"), { proxyIp: "10.0.0.2" }), { weg: "web", benutzer: "mitglied" });
  assert.equal(ermittleIdentitaet(req("10.0.0.9", "mitglied"), { proxyIp: "10.0.0.2" }), null);
  assert.equal(ermittleIdentitaet(req("10.0.0.2", " "), { proxyIp: "10.0.0.2" }), null);
  assert.equal(ermittleIdentitaet(req("10.0.0.2", "a b"), { proxyIp: "10.0.0.2" }), null);
});
```

- [ ] **Step 2: Run** `node --test tests/eingang.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `node --test tests/eingang.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(zugang): Eingang ermittelt Identitaet und zerlegt Adressen`

### Task 7: Bestandsdienst aus dem Server loesen

Reiner Umbau ohne Verhaltensaenderung fuer genau einen Bestand. Er macht Task 8 klein.

**Files:**
- Create: `app/bestand-dienst.mjs`
- Modify: `app/server.mjs`
- Test: vorhandene `tests/app-server*.test.mjs`, `tests/belege-api.test.mjs`, `tests/export.test.mjs` (sie muessen unveraendert gruen bleiben)

**Interfaces:**
- Produces: `erstelleBestandsDienst({ art: "mandant"|"demo", mandant: string|null, datenDir, inboxDir, profileDir, belegeDir, origins, port: () => number, maxBytes, heicKonverter, log }) -> { behandle(req, res, rest: string, { schreiben: boolean, module, appWurzel }): Promise<void>, snapshotQuelle }`. Es gibt einen Dienst je Mandant, je Anfrage kommt das Recht mit.
  - **Was hineingehoert:** Alles, was heute in `createAppServer` an einem Bestand haengt: `nimmUpload`, `liefereExport`, `sendeExport`, `liefereStand`, `liefereGrunddaten`, `liefereAnsicht`, die Inbox- und Belege-Listen und der Bestandsteil von `liefereStatik`.
  - **`rest`:** Pfad und Query ohne Praefix, etwa `/api/v1/stand?x=1`.
  - **`art: "demo"`:** ersetzt jede Pruefung `quelleAus(req) === "demo"`. Belege kommen dann aus `data/demo-belege`, die Inbox ist leer, und der Upload antwortet 409 `demo-modus`.
  - **`schreiben: false`:** Der Upload antwortet 404 `nicht-gefunden`. Lesende Anfragen bleiben unberuehrt.
- Server-Teil, der bleibt: `BASIS_KOPFZEILEN`, Host-Pruefung, Modulgraph, App-Shell-Statik, Fehlerbehandlung.

- [ ] **Step 1:** Run `npm test` and note the green baseline.
- [ ] **Step 2:** Move the code into `app/bestand-dienst.mjs`. `createAppServer` builds two services (`mandant` from today's options, `demo`) and dispatches as before, still via `?quelle=demo`.
- [ ] **Step 3:** Run `npm test`. Expected: same result as Step 1.
- [ ] **Step 4: Commit** `refactor(server): Bestandsdienst aus dem App-Server geloest`

### Task 8: Router mit Praefix-Adressen und `--lokal`

**Files:**
- Modify: `app/server.mjs`, `package.json` (`start` mit `--lokal`), `tests/hilfe-*.mjs` und Server-Tests (Praefix), `tests/browser-*.test.mjs` (Startadresse)
- Create: `tests/hilfe-datenort.mjs`
- Test: `tests/server-router.test.mjs` (neu)

**Interfaces:**
- Consumes:
  - Task 1: `datenortWurzel`, `mandantenOrdner`, `zugangOrdner`
  - Task 2: `bestandOrte`
  - Task 4: `erstelleZugangsAblage`
  - Task 6: `zerlegeAdresse`, `ermittleIdentitaet`
  - Task 7: `erstelleBestandsDienst`
- Produces:
  - `createAppServer({ appDir, env = process.env, proxyIp = null, lokal = false, origins = null, maxBytes, heicKonverter, log, jetzt }) -> http.Server`. `inboxDir`, `belegeDir`, `profileDir` und `datenDirs` entfallen als Optionen und kommen aus Datenort und Mandant.
  - Test-Hilfe `tests/hilfe-datenort.mjs`: `legeDatenortAn({ mandanten = ["MND-001"], zugang = null, mitDemoKopie = true }) -> { wurzel, env }`, `starte(server) -> Promise<server>` (Port 0 auf 127.0.0.1), `hole(server, pfad, { methode = "GET", als, rumpf, kopf = {}, redirect = "follow" }) -> Promise<Response>`. `als` setzt `Remote-User`, und schreibende Methoden setzen Origin und Schreib-Kopfzeile passend. Sie legt `mandanten/<id>/master` aus einer Kopie von `app/data/demo` an, mit leerer Inbox und Belegen aus `app/data/demo-belege`, dazu `zugang/` mit `zugang`/`mandanten` (Standard: `eigentuemer` als Admin mit `schreiben` auf alle).
- **Routing:**
  - `bereich: "mandant"`: Bestandsdienst des Mandanten. Er wird erst bei der ersten Anfrage angelegt und dann je Kennung in einer `Map` gehalten. Dabei gilt `datenDir = mandantenOrdner/master` und Orte per `bestandOrte`. Gibt es den Ordner nicht, ist die Antwort 404.
  - `bereich: "demo"`: Demo-Dienst.
  - App-Shell-Dateien (`index.html`, Module, Styles, Vendor, `version.json`, `sitzung.json`) werden unter jedem Praefix ausgeliefert, also `/m/MND-001/main.js` gleich `/main.js`. Relative Adressen der Oberflaeche treffen dadurch den richtigen Mandanten.
  - `bereich: "wurzel"`: 302 auf `/m/<erster erlaubter>/`, ohne erlaubten Mandanten 403 mit der Seite „Kein Zugang“.
  - `bereich: "admin"`: in dieser Aufgabe 404 (Task 11).
  - `bereich: "ungueltig"`: 404.
  - Das bisherige `?quelle=demo` wird ignoriert.
- **CLI:** `node app/server.mjs (--proxy-ip <ip> | --lokal) [--host] [--port] [--origin]`. Ohne eins von beiden folgt Exitcode 2 mit `Ohne --proxy-ip nur mit --lokal starten.`. `--inbox` und `--belege` entfallen. `--lokal` und `--proxy-ip` zusammen ergeben Exitcode 2.

- [ ] **Step 1: Write the failing tests**

```js
test("Mandanten sind getrennt erreichbar", async () => {
  const { env } = await legeDatenortAn({ mandanten: ["MND-001", "MND-002"] });
  // MND-002 bekommt eine eigene Datei in Belege/
  const s = await starte(createAppServer({ appDir, env, lokal: true }));
  assert.equal((await hole(s, "/m/MND-002/Belege/nur-zwei.pdf")).status, 200);
  assert.equal((await hole(s, "/m/MND-001/Belege/nur-zwei.pdf")).status, 404);
  assert.equal((await hole(s, "/m/MND-003/api/v1/stand")).status, 404);
  assert.equal((await hole(s, "/m/MND-001/main.js")).status, 200);
  assert.equal((await hole(s, "/demo/api/v1/stand")).status, 200);
});
test("Upload landet in der Inbox des Mandanten aus der Adresse", async () => {
  // PUT /m/MND-002/api/inbox/a.csv -> Datei unter mandanten/MND-002/inbox, nicht unter MND-001
});
test("Wurzel leitet auf den ersten erlaubten Mandanten", async () => {
  assert.equal((await hole(s, "/", { redirect: "manual" })).headers.get("location"), "/m/MND-001/");
});
test("Start ohne --proxy-ip und ohne --lokal scheitert", () => {
  const r = spawnSync(process.execPath, ["app/server.mjs", "--port", "0"], { env: { ...process.env, ...env } });
  assert.equal(r.status, 2);
});
```

- [ ] **Step 2: Run** `node --test tests/server-router.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** the router.
- [ ] **Step 4: Move the existing server, export and belege API tests to `legeDatenortAn` and prefix addresses.** Replace `"/api/…"` with `"/m/MND-001/api/…"` and `"?quelle=demo"` with the `/demo` prefix. Browser tests open `/m/MND-001/`.
- [ ] **Step 5: Run** `npm test`. Expected: PASS.
- [ ] **Step 6: Commit** `feat(server): Mandanten per Adresspraefix, Start nur mit --proxy-ip oder --lokal`

### Task 9: Zugriffspruefung im Eingang und Testmatrix

**Files:**
- Modify: `app/server.mjs`, `app/bestand-dienst.mjs` (Ereignis bei Upload)
- Test: `tests/zugang-matrix.test.mjs` (neu)

**Interfaces:**
- Consumes:
  - Task 3: `pruefe`, `erlaubteMandanten`, `istAdmin`
  - Task 4: `erstelleZugangsAblage`
  - Task 5: `erstelleSicherheitsprotokoll`
  - Task 6: `ermittleIdentitaet`
- Produces:
  - **Je Anfrage:**
    1. Identitaet ermitteln (sonst 403 wie heute).
    2. Zugangsdaten lesen (bei `fehler`: alles ausser `lokal` abweisen und `zugang-unlesbar` melden, einmal je Minute).
    3. Bei `mandant`: `pruefe` mit `recht = (PUT|POST) ? "schreiben" : "lesen"`. Nicht ok: 404 `nicht-gefunden`, App-Shell-Seite „Kein Zugang“ bei `rest === "/"`, und eine Meldung `abgewiesen` mit `grund = detail`. Ok: `mandant-geoeffnet` melden, Dienst mit `schreiben = kontext.recht === "schreiben"`.
  - **Demo:** fuer jede gueltige Identitaet lesbar.
  - **`GET <praefix>/api/ich`** (unter jedem Praefix, auch `/demo` und `/admin`) liefert `{ benutzer, anzeigename, admin, mandanten: erlaubteMandanten(...) }`, immer `Cache-Control: no-store`.
  - **`GET /m/<ID>/api/protokoll?tage=30`** (Recht `lesen`) liefert die Zeilen dieses Mandanten (Task 12 zeigt sie an).
  - **Upload:** Ein erfolgreicher Upload meldet `schreiben` mit `grund: "upload"`, ohne Dateinamen.
  - **Erreichbarkeit nur ueber den Kontext:** `behandle(req, res, rest, { kontext, module, appWurzel })` ersetzt `{ schreiben }`. Ein Mandantendienst wirft, wenn `istKontext(kontext)` falsch ist oder `kontext.mandant` nicht sein eigener Mandant ist. `schreiben` ergibt sich aus `kontext.recht`. Der Demo-Dienst braucht keinen Kontext.

- [ ] **Step 1: Write the failing matrix test**

```js
const benutzer = ["eigentuemer", "mitglied", "eltern", "verwalter", "fremd"];
const ziele = ["MND-001", "MND-002", "MND-009"];
const wege = [
  ["GET", "/api/v1/stand"], ["GET", "/api/v1/grunddaten"], ["GET", "/api/v1/transaktionen"], ["GET", "/api/belege"],
  ["GET", "/Belege/beleg.pdf"], ["GET", "/api/inbox"], ["GET", "/api/export/daten"], ["PUT", "/api/inbox/a.csv"], ["GET", "/"],
];
const erwartet = { // [lesen, schreiben]
  eigentuemer: { "MND-001": [1, 1], "MND-002": [1, 1] },
  mitglied: { "MND-001": [1, 1] },
  eltern: { "MND-002": [1, 0] },
};
for (const b of benutzer) for (const m of ziele) for (const [methode, rest] of wege) {
  test(`${b} ${methode} /m/${m}${rest}`, async () => {
    const [lesen, schreiben] = erwartet[b]?.[m] ?? [0, 0];
    const darf = methode === "PUT" ? schreiben : lesen;
    const r = await hole(s, `/m/${m}${rest}`, { methode, als: b });
    if (darf) assert.notEqual(r.status, 404);
    else {
      assert.equal(r.status, 404);
      assert.doesNotMatch(await r.text(), /MND-00[12]|Haushalt|Eltern/);
    }
  });
}
test("Abweisung erscheint im Protokoll", async () => { /* mitglied GET /m/MND-002/api/v1/stand -> Zeile abgewiesen, grund kein-recht, weg web */ });
test("Recht entzogen wirkt bei der naechsten Anfrage", async () => { /* eltern 200, zugang.json ohne MND-002 schreiben, eltern 404 */ });
test("kaputte zugang.json sperrt alle Web-Benutzer", async () => { /* eigentuemer 404, Protokoll zugang-unlesbar */ });
test("/api/ich nennt nur erlaubte Mandanten", async () => { /* mitglied -> ["MND-001"], admin false */ });
```

  `hole(..., { als })` setzt `Remote-User` und kommt von der `proxyIp` des Testservers (`127.0.0.1`).
- [ ] **Step 2: Run** `node --test tests/zugang-matrix.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npm test`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(zugang): Eingang prueft jede Anfrage, Testmatrix fuer alle Zugangswege`

### Task 10: Oberflaeche: Modus und Mandant aus der Adresse, Mandantenschalter

**Files:**
- Modify: `app/data-loader.mjs`, `app/demo-modus.mjs`, `app/runtime.mjs`, `app/rahmen.mjs`, `app/aktionen/rahmen.mjs`, `app/i18n.js`
- Test: `tests/data-loader.test.mjs`, `tests/demo-isolation.test.mjs` (anpassen), `tests/mandantenschalter.test.mjs` (neu), `tests/browser-ablaeufe.test.mjs` (ein Ablauf dazu)

**Interfaces:**
- Consumes: `GET ./api/ich` (Task 9).
- Produces:
  - `modusAusAdresse(pathname: string) -> { dataMode: "live"|"demo"|"admin", mandant: string|null }` in `app/data-loader.mjs`.
  - `standUrl`, `grunddatenUrl`, `belegeApiUrl`, `exportUrl`: ohne `?quelle`.
  - `belegDateiUrl(pfad)`: immer `kodierePfad(pfad)`. Der Demo-Dienst bildet `Belege/` auf `demo-belege` ab.
  - `runtime.mjs` liest den Modus nicht mehr aus `localStorage`.
- **Verhalten:**
  - Die Kopfleiste zeigt eine Gruppe „Mandant“ mit den Anzeigenamen aus `ich.mandanten`, nur bei mehr als einem Eintrag.
  - Echt/Demo bleibt. „Echt“ fuehrt zum zuletzt genutzten erlaubten Mandanten (`localStorage["finance-mandant"]`), sonst zum ersten.
  - Ein Wechsel navigiert zu `/<praefix>/` mit `hashNachModuswechsel(hash)`, wie heute mit vollem Neuladen.
  - Admins sehen einen Link „Verwaltung“ nach `/admin/`.
  - Der aktive Mandant steht sichtbar neben dem Release-Stand (`chrome.mandant`).
- **Neue i18n-Schluessel (de/en):**
  - `chrome.mandant`: „Mandant“ / „Client“
  - `chrome.verwaltung`: „Verwaltung“ / „Administration“
  - `chrome.keinZugang`: „Kein Zugang. Bitte an die Verwaltung wenden.“ / „No access. Please contact your administrator.“

- [ ] **Step 1: Write the failing tests**

```js
test("modusAusAdresse", () => {
  assert.deepEqual(modusAusAdresse("/m/MND-002/"), { dataMode: "live", mandant: "MND-002" });
  assert.deepEqual(modusAusAdresse("/demo/"), { dataMode: "demo", mandant: null });
  assert.deepEqual(modusAusAdresse("/admin/"), { dataMode: "admin", mandant: null });
});
test("Mandantenschalter nur bei mehreren Mandanten", () => { /* rahmen mit ich.mandanten Laenge 1 -> keine Gruppe "mandant"; Laenge 2 -> Gruppe mit beiden Namen */ });
test("Wechsel navigiert mit Praefix und behaelt Seite", () => { /* applySetting("mandant","MND-002") bei hash #/vermoegen?id=x -> location /m/MND-002/#/vermoegen */ });
// Browser: als eigentuemer /m/MND-001/ oeffnen, auf MND-002 schalten, Kopfleiste zeigt "Eltern", Vermoegen-Seite bleibt offen.
```

- [ ] **Step 2: Run** `node --test tests/data-loader.test.mjs tests/mandantenschalter.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement.** Die Schalter-Gruppe baut auf `gruppe(...)` in `app/rahmen.mjs` auf, keine neue Komponente.
- [ ] **Step 4: Run** `npm test`. Expected: PASS, i18n-Abdeckungstests inklusive.
- [ ] **Step 5: Commit** `feat(oberflaeche): Mandantenschalter, Modus aus der Adresse`

### Task 11: Admin-API

**Files:**
- Create: `app/admin-api.mjs`
- Modify: `app/server.mjs` (Bereich `admin`)
- Test: `tests/admin-api.test.mjs`

**Interfaces:**
- Consumes:
  - Task 3: `setzeBenutzer`, `entferneBenutzer`, `benenneMandant`, `istAdmin`, `ZugangFehler`
  - Task 4: `aendere`, `StandVeraltet`
  - Task 5: `melde`, `lies`
- Produces: `behandleAdmin(req, res, rest, { identitaet, ablage, protokoll, origins, port })`. Der Zugang setzt immer `istAdmin(identitaet)` voraus, sonst 404. Die Routen:

| Methode, Pfad unter `/admin` | Rumpf | Antwort |
|---|---|---|
| `GET /api/zugang` | – | `{ stand, benutzer, mandanten }` |
| `POST /api/benutzer` | `{ stand, aktion: "setzen", name, anzeigename, admin, rechte }` oder `{ stand, aktion: "entfernen", name }` | 200 `{ stand }`; 409 `stand-veraltet`; 422 `{ grund: "ungueltig", meldung }` |
| `POST /api/mandant` | `{ stand, aktion: "umbenennen", id, name }` | wie oben |
| `GET /api/protokoll?tage=30` | – | `{ zeilen }` (alle Mandanten), dazu je Benutzer `zuletzt_gesehen` aus `mandant-geoeffnet` |

- **POST-Regeln:**
  - Ohne `X-Finanzen-Schreiben: 1` oder mit Origin ausserhalb `erlaubteOrigins` folgt 403.
  - Content-Type `application/json`, hoechstens 64 KiB.
  - Vor dem Schreiben wird ein Probe-Anhaengen ans Protokoll versucht. Scheitert es, folgt 503 `protokoll-nicht-schreibbar`, und es wird nichts gespeichert.
- **Ereignisse:**
  - `rechte-geaendert` bzw. `admin-geaendert`: je geaendertem Benutzer, `grund` = `<name>:<alt>-><neu>`, etwa `eltern:MND-002 lesen->schreiben`.
  - `benutzer-entfernt`.
  - `mandant-umbenannt` ohne den alten oder neuen Namen im `grund`, nur die Kennung.

- [ ] **Step 1: Write the failing tests**

```js
test("nur Admins", async () => { assert.equal((await hole(s, "/admin/api/zugang", { als: "mitglied" })).status, 404); });
test("reiner Admin verwaltet, sieht aber keine Daten", async () => {
  assert.equal((await hole(s, "/admin/api/zugang", { als: "verwalter" })).status, 200);
  assert.equal((await hole(s, "/m/MND-001/api/v1/stand", { als: "verwalter" })).status, 404);
});
test("Rechte setzen protokolliert und wirkt", async () => { /* verwalter gibt eltern MND-002 schreiben -> 200, Protokoll rechte-geaendert, eltern PUT Upload 201 */ });
test("veralteter Stand ergibt 409", async () => {});
test("ohne Schreib-Kopfzeile oder fremde Origin 403", async () => {});
test("letzter Admin nicht entfernbar ergibt 422", async () => {});
```

- [ ] **Step 2: Run** `node --test tests/admin-api.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `node --test tests/admin-api.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(admin): Admin-API fuer Benutzer, Rechte und Mandantennamen`

### Task 12: Ansichten Verwaltung und Protokoll je Mandant

**Files:**
- Create: `app/views/admin.mjs`, `app/views/zugaenge.mjs`
- Modify: `app/navigation.mjs`, `app/routing.mjs`, `app/main.js`, `app/i18n.js`, `docs/ui-regeln.md` (Eintrag fuer die neuen Kacheln)
- Test: `tests/admin-view.test.mjs`, `tests/browser-ablaeufe.test.mjs` (Ablauf Verwaltung)

**Interfaces:**
- Consumes: Admin-API (Task 11), `GET ./api/protokoll` (Task 9), `klappKachel` (`app/komponenten.mjs`).
- **Verwaltung** (`/admin/`, Modus `admin`, ohne Bestandsdaten):
  - Kachel „Benutzer“: Tabelle Benutzer × Mandanten, je Zelle eine Auswahl `—`/`lesen`/`schreiben`, dazu Admin-Haken und Anzeigename. Darunter ein Formular „Benutzer eintragen“ (Authelia-Name, Anzeigename) und je Zeile „Entfernen“ mit Rueckfrage. Benutzer, deren letztes `mandant-geoeffnet` mehr als 90 Tage zurueckliegt oder fehlt, tragen den Vermerk „seit 90 Tagen nicht angemeldet“.
  - Kachel „Mandanten“: Kennung, Anzeigename (umbenennbar), angelegt am. Dazu der Hinweis, dass neue Mandanten per Werkzeug angelegt werden (`neuer-mandant`).
  - Kachel „Sicherheitsprotokoll“, standardmaessig zu: die letzten 30 Tage, filterbar nach Mandant und Ereignis.
  - Speichern mit `stand`. Bei 409 erscheint die Meldung „Inzwischen geaendert, neu geladen“ und die Daten werden neu geholt.
- **Zugaenge** (neuer Menuepunkt je Mandant): das Protokoll dieses Mandanten der letzten 30 Tage. Etappe 3a ergaenzt hier spaeter die Schluessel.

- [ ] **Step 1: Write the failing tests.** Fuer die View: Die Tabelle rendert die Rechte aus einer Attrappe der API-Antwort, eine Aenderung ruft POST mit `stand` und der vollstaendigen `rechte`-Map des Benutzers. Fuer den Browser: Als `verwalter` wird `eltern` auf MND-002 `schreiben` gesetzt, danach zeigt die Protokollkachel eine Zeile `rechte-geaendert`.
- [ ] **Step 2: Run** `node --test tests/admin-view.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** aus den vorhandenen Bausteinen (`klappKachel`, Tabellenkopf, Formular-Muster der Upload-Seite).
- [ ] **Step 4: Run** `npm test`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(admin): Verwaltung und Zugaenge in der Oberflaeche`

### Task 13: Werkzeuge: Mandant anlegen, Umzug, Protokollzeile beim Schreiben

**Files:**
- Create: `app/tools/neuer-mandant.mjs`, `app/tools/mandanten-umzug.mjs`
- Modify: `app/tools/lib/schreiblauf.mjs`
- Test: `tests/neuer-mandant.test.mjs`, `tests/mandanten-umzug.test.mjs`, `tests/schreiblauf-protokoll.test.mjs`

**Interfaces:**
- Consumes:
  - Task 1: `naechsteKennung`, `datenortWurzel`, `mandantenOrdner`, `zugangOrdner`
  - Task 3: `pruefeZugangsdaten`
  - Task 4: `erstelleZugangsAblage`
  - Task 5: `erstelleSicherheitsprotokoll`
  - `planNeuerBestand` (`app/tools/neuer-bestand.mjs`)
- **`node app/tools/neuer-mandant.mjs --name=<Anzeigename> [--admin=<benutzer>] [--schreiben]`** (Datenort aus `FINANZEN_DATEN` oder Checkout):
  - Ohne `--schreiben` zeigt er nur eine Vorschau: Kennung, Ordner, Dateien.
  - Mit `--schreiben` legt er an: `mandanten/<neu>/{master,inbox,import-profile,papierkorb,Belege}`, den Bestand wie `neuer-bestand` und einen Eintrag in `mandanten.json`. Danach meldet er `mandant-angelegt` mit `weg: "betrieb"` und laesst den Validator laufen.
  - Fehlt `zugang.json`, ist `--admin` Pflicht. Er legt dann `zugang.json` mit diesem Admin (`schreiben` auf den neuen Mandanten) und `mandanten.json` an.
  - Am Ende gibt er aus: `Danach auf dem Server: sudo finanzen-aktualisieren (Schreibrecht fuer die neue Inbox).`.
- **`node app/tools/mandanten-umzug.mjs --admin=<benutzer> [--mitglieder=<a,b>] [--name=<Anzeigename>] [--schreiben]`:**
  - Er verschiebt `master` (samt Generationen), `inbox`, `import-profile`, `papierkorb` und `Belege` per `rename` nach `mandanten/MND-001/`.
  - Er legt `zugang/` an: Admin mit `schreiben` auf MND-001, Mitglieder ebenfalls mit `schreiben` auf MND-001, Anzeigename Standard „Haushalt“.
  - Danach meldet er `umzug` und laesst den Validator mit `FINANZEN_MANDANT=MND-001` laufen. Bei Validatorfehler verschiebt er alles zurueck und endet mit Exitcode 1.
  - Ohne altes Layout oder mit vorhandenem `mandanten/` bricht er mit Exitcode 2 ab.
- **`schreibeImEntwurf`:** Nach erfolgreicher Uebernahme meldet es `schreiben`, wenn `zugangOrdner` existiert, mit `benutzer` aus `FINANZEN_BENUTZER` (sonst `null`), `weg` aus `FINANZEN_ZUGANGSWEG` (sonst `"betrieb"`), `mandant` aus `FINANZEN_MANDANT` und `grund` = Werkzeugname (Basename von `argv[1]`).

- [ ] **Step 1: Write the failing tests**

```js
test("Umzug erhaelt Generationen und Hardlinks", async () => {
  // tmp-Datenort im alten Layout mit generationen/000001..2, aktuell -> generationen/000002, je ein Hardlink
  const r = lauf("mandanten-umzug.mjs", ["--admin=eigentuemer", "--mitglieder=mitglied", "--schreiben"], { FINANZEN_DATEN: ort });
  assert.equal(r.status, 0);
  assert.equal(await readlink(path.join(ort, "mandanten/MND-001/master/aktuell")), "generationen/000002");
  assert.equal((await stat(path.join(ort, "mandanten/MND-001/master/generationen/000002/konten.json"))).nlink, 2);
  assert.deepEqual(JSON.parse(await readFile(path.join(ort, "zugang/zugang.json"), "utf8")).benutzer.map((b) => [b.name, b.admin, b.rechte["MND-001"]]),
    [["eigentuemer", true, "schreiben"], ["mitglied", false, "schreiben"]]);
});
test("Umzug ohne --schreiben aendert nichts", async () => {});
test("neuer-mandant zaehlt hoch und legt bei Neuinstallation zugang an", async () => {});
test("Schreiblauf hinterlaesst eine Protokollzeile ohne Inhalt", async () => {});
```

- [ ] **Step 2: Run** `node --test tests/neuer-mandant.test.mjs tests/mandanten-umzug.test.mjs tests/schreiblauf-protokoll.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npm test`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(mandanten): Werkzeuge neuer-mandant und mandanten-umzug, Schreiblaeufe im Protokoll`

### Task 14: MCP per SSH mit Mandant und Benutzer

**Files:**
- Modify: `app/mcp/server.mjs`, `app/mcp/protokoll.mjs`, `app/mcp/werkzeuge.mjs` (nur `status`: Mandant nennen)
- Test: `tests/mcp-server.test.mjs`, `tests/mcp-mandant.test.mjs` (neu)

**Interfaces:**
- Consumes:
  - Task 3: `pruefe`
  - Task 4: `erstelleZugangsAblage`
  - Task 5: `melde`
- **Aufruf:** `node app/mcp/server.mjs data/master --mandant=MND-001 (--benutzer=<name> | --betrieb) [--recht=lesen|schreiben]`.
  - Im Mandanten-Layout fehlen `--mandant` oder (`--benutzer`/`--betrieb`): Abbruch mit Exitcode 2.
  - `data/demo` braucht beides nicht.
- **Start:** Der Server setzt `process.env.FINANZEN_MANDANT`, `FINANZEN_BENUTZER` und `FINANZEN_ZUGANGSWEG` (`mcp-ssh` bzw. `betrieb`), bevor er Pfade aufloest. Unterprozesse erben sie dadurch.
- **Je `tools/call`:** `pruefe({ identitaet: { weg: "mcp-ssh", benutzer }, mandant, recht: werkzeugSchreibt ? "schreiben" : "lesen" })` gegen die aktuelle `zugang.json`.
  - `werkzeugSchreibt` = `schreiben: true` im Argument oder ein reines Schreibwerkzeug.
  - Wirksames Recht ist das Minimum aus `--recht` und dem Benutzerrecht.
  - Bei Abweisung: JSON-RPC-Fehler `-32001` mit `message: "Kein Zugriff auf diesen Mandanten"` und Meldung `abgewiesen` mit `weg: "mcp-ssh"`.
- **Antworten:** `structuredContent` jeder Werkzeugantwort traegt `mandant`. `status` nennt Kennung und Anzeigename.

- [ ] **Step 1: Write the failing tests.**
  - Ohne `--mandant` im Mandanten-Layout ergibt sich Exitcode 2.
  - `eltern` mit `--recht=schreiben` auf MND-002 (nur `lesen` in `zugang.json`): Ein Schreibwerkzeug mit `schreiben: true` wird abgewiesen, `status` geht.
  - Nach Entzug des Rechts in `zugang.json` wird der naechste Aufruf derselben Sitzung abgewiesen.
  - `structuredContent.mandant === "MND-002"`.
- [ ] **Step 2: Run** `node --test tests/mcp-mandant.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npm test`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(mcp): SSH-Zugang je Mandant und Benutzer, Pruefung je Werkzeugaufruf`

### Task 15: Betrieb, Umzug auf der VM und Doku

**Files:**
- Modify:
  - Betrieb: `ops/aktualisieren.sh`, `ops/systemd/finanzen-app.service`, `ops/systemd/app.env.beispiel`, `docs/betrieb.md`
  - Agentenvertrag und Doku: `AGENTS.md`, `AGENTS.en.md`, `CONTEXT.md`, `app/docs/agent-context.md`, `app/mcp/vertrag.mjs` (dann `node app/mcp/vertrag.mjs --schreiben`), `.mcp.json.beispiel`, `README.md`/`README.en.md` (Startbefehl `--lokal`)
- Create: `docs/adr/0041-mandanten-ablage-und-adressen.md`, `docs/adr/0042-zugriffsrechte-und-sicherheitsprotokoll.md`
- Test: `tests/aktualisieren.test.mjs`, `tests/agent-docs.test.mjs`, `tests/agentenvertrag.test.mjs`, `tests/mcp-anleitung.test.mjs`

**Inhalt:**
- **`aktualisieren.sh`:**
  - `DATENROOT` wird zur Schleife ueber `<Datenort>/mandanten/MND-*`. Validator, Sperre und Rauchtest laufen je Mandant mit `FINANZEN_MANDANT` (`als_nutzer` gibt die Variable mit).
  - Ein altes Layout bricht mit Hinweis auf den Umzug ab.
  - Das Skript schreibt das Drop-in `/etc/systemd/system/finanzen-app.service.d/schreibrechte.conf` mit `ReadWritePaths=<Datenort>/zugang` und einer Zeile je `<Datenort>/mandanten/<ID>/inbox`, danach `systemctl daemon-reload`.
  - Der Rauchtest ruft `/m/MND-001/api/v1/stand` mit dem lokalen Rauchtest-Zugang auf.
- **Unit:** `ExecStart` unveraendert mit `--proxy-ip`. Die feste `ReadWritePaths=` fuer die Inbox im Checkout entfaellt zugunsten des Drop-ins.
- **`docs/betrieb.md`, Abschnitt „Umzug auf Mandanten“:**
  1. Sicherung.
  2. Stillstand (Dienst stoppen, MCP-Zeile auskommentieren, laufende Instanzen beenden).
  3. `mandanten-umzug.mjs` zuerst als Vorschau, dann mit `--schreiben`.
  4. Forced Command umstellen auf `… server.mjs data/master --mandant=MND-001 --benutzer=<name> --recht=schreiben`.
  5. `sudo finanzen-aktualisieren`.
  6. Abnahme:
     - Mitglied sieht nur MND-001.
     - Ein Test-Mandant MND-002 ist fuer das Mitglied unter `/m/MND-002/` und unter `/m/MND-002/Belege/…` 404.
     - Das Protokoll zeigt die Abweisung.
     - Danach wird der Test-Mandant wieder entfernt.
  7. Rueckweg: Ordner zurueckverschieben, alten Forced Command und alten Stand wiederherstellen.
- **ADR 0041:** Ablage je Mandant, logische Pfade mit Mandantenkontext, `FINANZEN_MANDANT` fuer CLIs (Begruendung: 42 CLIs mit strenger Argumentpruefung, Unterprozesse erben die Variable), Adresspraefix `/m/<ID>/` statt Mandant im Sitzungszustand.
  - Verworfen: zwei Instanzen; gemeinsamer Bestand mit Filter; Mandant im Cookie; `--mandant` an jeder CLI.
- **ADR 0042:** Rechte in der App, Authelia nur fuer die Anmeldung; Standard „nein“; Kontext nur aus dem Zugriffsmodul; Admin-API als zweite Schreib-Ausnahme; Sicherheitsprotokoll.
  - Ausdrueckliche Aenderung der Regel „keine Audit-Logs“: gilt weiter fuer Finanzdaten, nicht fuer den Zugriffsbereich.
  - Teilweise Ergaenzung von ADR 0028 (Heimnetz bleibt, VPN fuer Dritte).
  - Verworfen: Authelia-Gruppen.
- **AGENTS.md (und .en):**
  - Regel 4 lautet neu: „Mandant und Datenbestand sind immer ausdruecklich benannt (`FINANZEN_MANDANT=MND-001`, `data/master`) …“.
  - Fahrplan Etappe 2: `neuer-mandant.mjs --name=… --admin=… --schreiben` statt `neuer-bestand.mjs data/master`, Server mit `--lokal`.
  - Neuer Absatz „Wissen trennen“ mit dem Text aus der Spec (Abschnitt 4).
  - Die Regel „keine Audit-Logs“ unter „Am Code arbeiten“ bekommt den Zusatz „ausser dem Sicherheitsprotokoll des Zugriffsbereichs (ADR 0042)“.
  - Landkarte um `app/zugang/` ergaenzen.
- **CONTEXT.md:** Glossar „Mandant“, „Benutzer“, „Recht“, „Admin“, „Sicherheitsprotokoll“. Der Satz „kein Audit-Log“ wird auf Finanzdaten eingegrenzt.
- **`agent-context.md` und `vertrag.mjs`:** Mandant nennen, Wissen je Mandant ins `agent_log.jsonl`, nie ins globale Gedaechtnis.

- [ ] **Step 1:** Extend `tests/aktualisieren.test.mjs`: two tenants, the validator runs twice with `FINANZEN_MANDANT`, the drop-in holds both inboxes and `zugang`, and an old layout aborts. Run it. Expected: FAIL.
- [ ] **Step 2:** Implement the script and unit changes. Run `node --test tests/aktualisieren.test.mjs`. Expected: PASS.
- [ ] **Step 3:** Write the docs and ADRs, run `node app/mcp/vertrag.mjs --schreiben`, then `npm test` and `npm run typen`. Expected: PASS.
- [ ] **Step 4:** Run `node app/tools/pii-scan.mjs origin/main`. Expected: no errors. Check every warning for real names, amounts or bank names.
- [ ] **Step 5: Commit** `docs(mandanten): Betrieb, Umzug, ADR 0041/0042, Agentenregeln`

---

## Auslieferung

- **Ein PR fuer Etappe 1 und 2.** Erst nach gruener CI mergen.
- **Danach der Umzug auf der VM** nach `docs/betrieb.md`. Das ist ein Betriebsschritt mit Stillstand und wird vorher angesagt. Das automatische Server-Update nach dem Merge geschieht **nicht** von selbst, weil das Deploy-Skript das alte Layout ablehnt.
- **MND-002 (Eltern)** wird erst nach erfolgreicher Abnahme mit `neuer-mandant.mjs` angelegt.
