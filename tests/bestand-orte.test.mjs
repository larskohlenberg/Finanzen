// Orte eines Datenbestands (Inbox, Importprofile, Papierkorb, Belege) ergeben
// sich aus seiner Lage: Ein Mandantenbestand <...>/mandanten/MND-xxx/master hat
// sie als Geschwister, jeder andere Bestand im eigenen Ordner ohne Belegablage.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import path, { join } from "node:path";
import test from "node:test";
import { bestandOrte } from "../app/tools/lib/bestand-orte.mjs";
import { BESTAND_UMGEBUNG, ENTWURF_UMGEBUNG } from "../app/tools/lib/schreiblauf.mjs";

const app = "/x/app";

test("Orte eines Mandantenbestands sind seine Geschwister", () => {
  const o = bestandOrte(app, "/srv/fin/mandanten/MND-002/master", {});
  assert.deepEqual(o, { inbox: "/srv/fin/mandanten/MND-002/inbox", profile: "/srv/fin/mandanten/MND-002/import-profile", papierkorb: "/srv/fin/mandanten/MND-002/papierkorb", belege: "/srv/fin/mandanten/MND-002/Belege" });
});

test("Demo und Fixtures behalten eigene Orte ohne Belegablage", () => {
  assert.equal(bestandOrte(app, path.join(app, "data/demo")).belege, null);
  assert.deepEqual(bestandOrte(app, "/x/app/data/demo", {}), {
    inbox: "/x/app/data/demo/inbox", profile: "/x/app/data/demo/import-profile", papierkorb: "/x/app/data/demo/papierkorb", belege: null,
  });
});

test("nur eine gueltige Kennung unter mandanten/ macht einen Mandantenbestand", () => {
  for (const pfad of ["/srv/fin/mandanten/mnd-2/master", "/srv/fin/mandanten/MND-02/master", "/srv/fin/mandanten/MND-002/demo", "/srv/fin/andere/MND-002/master", "/srv/fin/master"]) {
    assert.equal(bestandOrte(app, pfad, {}).belege, null, pfad);
    assert.equal(bestandOrte(app, pfad, {}).inbox, path.join(pfad, "inbox"), pfad);
  }
});

test("die Lage entscheidet, nicht FINANZEN_MANDANT", () => {
  const orte = bestandOrte(app, "/srv/fin/mandanten/MND-002/master", { FINANZEN_MANDANT: "MND-001", FINANZEN_DATEN: "/anderswo" });
  assert.equal(orte.inbox, "/srv/fin/mandanten/MND-002/inbox");
  assert.equal(bestandOrte(app, "/x/app/data/demo", { FINANZEN_MANDANT: "MND-001" }).belege, null);
});

test("ein Symlink auf den Mandantenbestand fuehrt zu dessen Orten", () => {
  const wurzel = mkdtempSync(join(tmpdir(), "finanzen-orte-"));
  try {
    const mandant = join(wurzel, "mandanten", "MND-003");
    mkdirSync(join(mandant, "master"), { recursive: true });
    symlinkSync(join(mandant, "master"), join(wurzel, "verweis"));
    assert.equal(bestandOrte(app, join(wurzel, "verweis"), {}).inbox, join(realpathSync(mandant), "inbox"));
    assert.equal(bestandOrte(app, join(mandant, "master"), {}).belege, join(mandant, "Belege"));
  } finally {
    rmSync(wurzel, { recursive: true, force: true });
  }
});

test("im Entwurf: Mandantenbestand behaelt seine Orte, andere Bestaende nutzen den Entwurf", () => {
  const vorher = { entwurf: process.env[ENTWURF_UMGEBUNG], bestand: process.env[BESTAND_UMGEBUNG] };
  const zuruecksetzen = (name, wert) => { if (wert === undefined) delete process.env[name]; else process.env[name] = wert; };
  try {
    process.env[ENTWURF_UMGEBUNG] = "/tmp/entwurf-x";
    process.env[BESTAND_UMGEBUNG] = "/srv/fin/mandanten/MND-002/master";
    assert.equal(bestandOrte(app, "/tmp/entwurf-x", {}).inbox, "/srv/fin/mandanten/MND-002/inbox");
    process.env[BESTAND_UMGEBUNG] = "/x/app/data/demo";
    assert.deepEqual(bestandOrte(app, "/tmp/entwurf-x", {}), {
      inbox: "/tmp/entwurf-x/inbox", profile: "/tmp/entwurf-x/import-profile", papierkorb: "/tmp/entwurf-x/papierkorb", belege: null,
    });
  } finally {
    zuruecksetzen(ENTWURF_UMGEBUNG, vorher.entwurf);
    zuruecksetzen(BESTAND_UMGEBUNG, vorher.bestand);
  }
});
