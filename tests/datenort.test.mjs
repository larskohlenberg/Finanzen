// Externer Datenort (Review 1.4, ADR 0036): Mit FINANZEN_DATEN liegen Bestand,
// Inbox, Importprofile, Papierkorb und Belege ausserhalb des Code-Checkouts;
// logische Pfade (data/master, data/inbox, Belege/) bleiben gleich.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path, { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { parseArgs } from "../app/server.mjs";
import { dataRootFromArg } from "../app/tools/data-root.mjs";
import { bestandOrte } from "../app/tools/lib/bestand-orte.mjs";
import { DatenortFehler, MandantFehler, datenortWurzel, logisch, logoBibliothekOrdner, mandantenOrdner, physisch, physischeWurzeln, pruefeDatenort, zugangOrdner } from "../app/tools/lib/datenort.mjs";
import { legeAbzugAn, MANDANT, starteServer } from "./mcp-hilfe.mjs";

const app = "/x/app";
const env = { FINANZEN_DATEN: "/var/lib/finanzen" };

test("physisch/logisch: ohne FINANZEN_DATEN alles im Checkout", () => {
  assert.equal(physisch(app, "data/master/konten.json", {}, "MND-001"), "/x/app/data/mandanten/MND-001/master/konten.json");
  assert.equal(physisch(app, "Belege/Konten/a.pdf", {}, "MND-001"), "/x/app/data/mandanten/MND-001/Belege/Konten/a.pdf");
  assert.equal(logisch(app, "/x/app/data/mandanten/MND-001/inbox/a.csv", {}), "data/inbox/a.csv");
});

test("physisch/logisch: mit FINANZEN_DATEN liegen Echtdaten extern, Demo bleibt im Checkout", () => {
  assert.equal(physisch(app, "data/master/konten.json", env, "MND-001"), "/var/lib/finanzen/mandanten/MND-001/master/konten.json");
  assert.equal(physisch(app, "data/inbox", env, "MND-001"), "/var/lib/finanzen/mandanten/MND-001/inbox");
  assert.equal(physisch(app, "Belege/Konten/a.pdf", env, "MND-001"), "/var/lib/finanzen/mandanten/MND-001/Belege/Konten/a.pdf");
  assert.equal(physisch(app, "data/demo/konten.json", env), "/x/app/data/demo/konten.json");
  assert.equal(physisch(app, "data/demo-belege/a.pdf", env), "/x/app/data/demo-belege/a.pdf");
  assert.equal(physisch(app, "docs/agent-context.md", env), "/x/app/docs/agent-context.md");
  assert.equal(physisch(app, "data/inbox/../../docs/x.md", env), "/x/app/docs/x.md");
  assert.equal(logisch(app, "/var/lib/finanzen/mandanten/MND-001/inbox/a.csv", env), "data/inbox/a.csv");
  assert.equal(logisch(app, "/var/lib/finanzen/mandanten/MND-001/Belege/Konten/a.pdf", env), "Belege/Konten/a.pdf");
  assert.equal(logisch(app, "/var/lib/finanzen/mandanten/MND-001/master", env), "data/master");
  assert.equal(logisch(app, "/x/app/data/demo/a.json", env), "data/demo/a.json");
  assert.deepEqual(physischeWurzeln(app, "data", env), ["/x/app/data/demo", "/x/app/data/demo-belege"]);
  assert.deepEqual(physischeWurzeln(app, "Belege", env, "MND-001"), ["/var/lib/finanzen/mandanten/MND-001/Belege"]);
});

{
  const env = { FINANZEN_DATEN: "/srv/fin" };
  test("Mandantenpfade liegen im Mandantenordner", () => {
    assert.equal(physisch(app, "data/master/konten.json", env, "MND-002"), "/srv/fin/mandanten/MND-002/master/konten.json");
    assert.equal(physisch(app, "data/inbox/a.pdf", env, "MND-002"), "/srv/fin/mandanten/MND-002/inbox/a.pdf");
    assert.equal(physisch(app, "Belege/Haus/x.pdf", env, "MND-002"), "/srv/fin/mandanten/MND-002/Belege/Haus/x.pdf");
    assert.equal(physisch(app, "data/logs/mcp.log", env, "MND-002"), "/srv/fin/logs/mcp.log");
    // Zentrale Logo-Bibliothek: ohne Mandant, nie unter den Suchwurzeln.
    assert.equal(physisch(app, "data/logos/logos.json", env), "/srv/fin/logos/logos.json");
    assert.equal(logoBibliothekOrdner(app, env), "/srv/fin/logos");
    assert.equal(logoBibliothekOrdner(app, {}), path.join(app, "data/logos"));
    assert.ok(!physischeWurzeln(app, "data", env, "MND-002").some((w) => w.includes("logos")));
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
}

test("altes Layout wird erkannt", () => {
  const altOrt = mkdtempSync(join(tmpdir(), "finanzen-datenort-"));
  try {
    mkdirSync(join(altOrt, "master"));
    assert.throws(() => pruefeDatenort(app, { FINANZEN_DATEN: altOrt }), /mandanten-umzug/);
  } finally {
    rmSync(altOrt, { recursive: true, force: true });
  }
});

test("direkte Mandanten- und Zugangspfade sind keine logischen Pfade", () => {
  for (const e of [env, {}]) {
    assert.throws(() => physisch(app, "data/mandanten/MND-002/master", e, "MND-001"), DatenortFehler);
    assert.throws(() => physisch(app, "data/zugang/zugang.json", e, "MND-001"), DatenortFehler);
  }
});

test("Datenorte erfordern die vorgesehene Gross- und Kleinschreibung", () => {
  const pfade = [
    "data/MASTER/k.json", "data/Inbox/x.pdf", "data/Import-Profile/x.json", "data/Papierkorb/x.pdf",
    "data/Demo/konten.json", "data/Demo-Belege/x.pdf", "data/Logs/mcp.log",
    "data/Mandanten/MND-002/master/k.json", "data/ZUGANG/zugang.json", "belege/x.pdf",
    "DATA/mandanten/MND-002/master/k.json",
  ];
  for (const e of [env, {}]) {
    for (const pfad of pfade) {
      assert.throws(() => physisch(app, pfad, e, "MND-001"), {
        constructor: DatenortFehler, message: /Schreibweise .* nicht erlaubt/,
      }, pfad);
      assert.deepEqual(physischeWurzeln(app, pfad, e, "MND-001"), [], pfad);
    }
  }
});

test("unbekannte Datenorte werden abgewiesen", () => {
  assert.throws(() => physisch(app, "data/unbekannt/x.json", env), {
    constructor: DatenortFehler, message: /kein bekannter Datenort/i,
  });
  assert.deepEqual(physischeWurzeln(app, "data/unbekannt/x.json", env), []);
});

test("Pfade ausserhalb von data und Belege duerfen nicht in den externen Datenort fuehren", () => {
  const e = { FINANZEN_DATEN: "/srv/fin" };
  for (const pfad of ["../../srv/fin/mandanten/MND-002/master/k.json", "/srv/fin"]) {
    assert.throws(() => physisch(app, pfad, e, "MND-001"), DatenortFehler, pfad);
    assert.deepEqual(physischeWurzeln(app, pfad, e, "MND-001"), [], pfad);
  }
  assert.equal(physisch(app, "../../srv/fin-doku/x.md", e), "/srv/fin-doku/x.md");
  assert.deepEqual(physischeWurzeln(app, "../../srv/fin-doku/x.md", e), ["/srv/fin-doku/x.md"]);
});

test("normalisierte Mandanten- und Zugangspfade werden abgewiesen", () => {
  for (const pfad of ["data/master/../mandanten/MND-002/master", "data/./zugang/x"]) {
    assert.throws(() => physisch(app, pfad, env, "MND-001"), DatenortFehler, pfad);
    assert.deepEqual(physischeWurzeln(app, pfad, env, "MND-001"), [], pfad);
  }
});

test("physischeWurzeln: data umfasst nur die Orte des gewaehlten Mandanten und Demo", () => {
  const demo = ["/x/app/data/demo", "/x/app/data/demo-belege"];
  for (const [e, wurzel] of [[env, "/var/lib/finanzen"], [{}, "/x/app/data"]]) {
    const mandantenpfad = join(wurzel, "mandanten", "MND-002");
    assert.deepEqual(physischeWurzeln(app, "data", e, "MND-002"), [
      join(mandantenpfad, "master"), join(mandantenpfad, "inbox"),
      join(mandantenpfad, "import-profile"), join(mandantenpfad, "papierkorb"),
      ...demo,
    ]);
    for (const mandant of [undefined, null, ""]) {
      assert.deepEqual(physischeWurzeln(app, "data", e, mandant), demo);
      assert.deepEqual(physischeWurzeln(app, "Belege", e, mandant), []);
      assert.deepEqual(physischeWurzeln(app, "data/inbox", e, mandant), []);
    }
    assert.deepEqual(physischeWurzeln(app, "Belege/Haus", e), []);
  }
});

test("physischeWurzeln weist ungueltige Mandanten fuer jede Wurzel ab", () => {
  for (const pfad of ["data", "data/inbox", "Belege", "data/demo", "."]) {
    assert.throws(() => physischeWurzeln(app, pfad, env, "mnd-1"), MandantFehler, pfad);
  }
});

test("getrennte Ordner fuer Mandanten und Zugang", () => {
  assert.equal(datenortWurzel(app, env), "/var/lib/finanzen");
  assert.equal(datenortWurzel(app, {}), "/x/app/data");
  assert.equal(mandantenOrdner(app, "MND-002", env), "/var/lib/finanzen/mandanten/MND-002");
  assert.throws(() => mandantenOrdner(app, "mnd-1", env), (fehler) =>
    fehler instanceof MandantFehler && fehler.message === 'Ungueltige Mandantenkennung "mnd-1"');
  assert.equal(zugangOrdner(app, env), "/var/lib/finanzen/zugang");
});

test("Mandant fehlt auch bei null oder leerer Kennung", () => {
  for (const mandant of [undefined, null, ""]) {
    assert.throws(
      () => physisch(app, "data/master", env, mandant),
      { message: "Mandant fehlt fuer data/master: FINANZEN_MANDANT setzen (z. B. FINANZEN_MANDANT=MND-001)." },
    );
  }
  assert.equal(physisch(app, "data/logs/mcp.log", env, "mnd-1"), "/var/lib/finanzen/logs/mcp.log");
});

test("pruefeDatenort erkennt ein altes Layout im Checkout", () => {
  const app = mkdtempSync(join(tmpdir(), "finanzen-datenort-"));
  try {
    mkdirSync(join(app, "data", "master"), { recursive: true });
    assert.throws(() => pruefeDatenort(app, {}), /Altes Layout.*mandanten-umzug/);
  } finally {
    rmSync(app, { recursive: true, force: true });
  }
});

test("FINANZEN_DATEN muss absolut sein", () => {
  assert.throws(() => physisch(app, "data/master", { FINANZEN_DATEN: "daten" }), /absoluter Pfad/);
});

test("bestandOrte und dataRootFromArg folgen FINANZEN_DATEN", () => {
  assert.deepEqual(bestandOrte(app, "/var/lib/finanzen/mandanten/MND-001/master", env), {
    inbox: "/var/lib/finanzen/mandanten/MND-001/inbox", profile: "/var/lib/finanzen/mandanten/MND-001/import-profile", papierkorb: "/var/lib/finanzen/mandanten/MND-001/papierkorb", belege: "/var/lib/finanzen/mandanten/MND-001/Belege",
  });
  assert.equal(bestandOrte(app, "/x/app/data/demo", env).inbox, "/x/app/data/demo/inbox");
  const vorher = process.env.FINANZEN_DATEN;
  const mandantVorher = process.env.FINANZEN_MANDANT;
  process.env.FINANZEN_MANDANT = "MND-001";
  process.env.FINANZEN_DATEN = "/var/lib/finanzen";
  try {
    assert.equal(fileURLToPath(dataRootFromArg("data/master", undefined, new URL("file:///x/app/"))), "/var/lib/finanzen/mandanten/MND-001/master/");
    assert.equal(fileURLToPath(dataRootFromArg("data/demo", undefined, new URL("file:///x/app/"))), "/x/app/data/demo/");
    // Auch ein absoluter Pfad in den Checkout meint den Echtbestand am Datenort.
    assert.equal(fileURLToPath(dataRootFromArg("/x/app/data/master", undefined, new URL("file:///x/app/"))), "/var/lib/finanzen/mandanten/MND-001/master/");
    assert.equal(fileURLToPath(dataRootFromArg("/x/app/data/demo", undefined, new URL("file:///x/app/"))), "/x/app/data/demo/");
    assert.equal(fileURLToPath(dataRootFromArg("/anderswo/bestand", undefined, new URL("file:///x/app/"))), "/anderswo/bestand/");
  } finally {
    if (mandantVorher === undefined) delete process.env.FINANZEN_MANDANT; else process.env.FINANZEN_MANDANT = mandantVorher;
    if (vorher === undefined) delete process.env.FINANZEN_DATEN; else process.env.FINANZEN_DATEN = vorher;
  }
});

test("App-Server: expliziter Modus ohne festgelegte Inbox oder Belegablage", () => {
  assert.throws(() => parseArgs([]), /Ohne --proxy-ip nur mit --lokal starten/);
  assert.throws(() => parseArgs(["--lokal", "--proxy-ip=127.0.0.1"]), /schliessen einander aus/);
  assert.throws(() => parseArgs(["--lokal", "--inbox", "/tmp/inbox"]), /Unbekannte Option --inbox/);
  assert.equal(parseArgs(["--lokal"]).lokal, true);
});

// Abzug wie fuer die MCP-Tests, mit den Echtdaten-Orten eines Mandanten.
function abzugMitDatenort(extern = true) {
  const abzug = legeAbzugAn();
  const checkout = join(abzug.app, "data");
  const datenort = extern ? join(abzug.wurzel, "var-lib-finanzen") : checkout;
  if (extern) {
    mkdirSync(datenort);
    renameSync(join(checkout, "mandanten"), join(datenort, "mandanten"));
  }
  const mandantenpfad = join(datenort, "mandanten", MANDANT);
  const e = { FINANZEN_DATEN: extern ? datenort : "", FINANZEN_MANDANT: MANDANT };
  return { ...abzug, datenort, mandantenpfad, e, master: join(mandantenpfad, "master") };
}

test("pruefeDatenort: fehlender Ort und doppelter Bestand werden abgewiesen, Symlink ist erlaubt", () => {
  const abzug = abzugMitDatenort();
  try {
    assert.equal(pruefeDatenort(abzug.app, abzug.e), `Datenort ${abzug.datenort}`);
    assert.throws(() => pruefeDatenort(abzug.app, { FINANZEN_DATEN: join(abzug.datenort, "fehlt") }), /existiert nicht/);
    for (const [teil, ziel] of [["master", abzug.master], ["mandanten", join(abzug.datenort, "mandanten")]]) {
      const alt = join(abzug.app, "data", teil);
      mkdirSync(alt);
      assert.throws(() => pruefeDatenort(abzug.app, abzug.e), /Doppelter Bestand/);
      rmSync(alt, { recursive: true });
      symlinkSync(abzug.app, alt);
      assert.throws(() => pruefeDatenort(abzug.app, abzug.e), /Doppelter Bestand/);
      rmSync(alt);
      symlinkSync(ziel, alt);
      assert.equal(pruefeDatenort(abzug.app, abzug.e), `Datenort ${abzug.datenort}`);
    }
  } finally {
    abzug.aufraeumen();
  }
});

test("MCP mit externem Datenort: lesen, schreiben, ablegen, suchen unter logischen Pfaden", async () => {
  const abzug = abzugMitDatenort();
  const s = starteServer(abzug, "schreiben", "data/master", abzug.e);
  try {
    const status = await s.werkzeug("status");
    assert.ok(!status.isError, status.text);
    assert.match(status.text, /data\/master/);
    const konten = await s.werkzeug("datei_lesen", { pfad: "data/master/konten.json" });
    assert.ok(!konten.isError, konten.text);

    const notiz = await s.werkzeug("datei_schreiben", { pfad: "data/inbox/scan.pdf", inhalt: "%PDF-1.4 Test", schreiben: true });
    assert.ok(!notiz.isError, notiz.text);
    assert.ok(existsSync(join(abzug.mandantenpfad, "inbox", "scan.pdf")));
    assert.ok(!existsSync(join(abzug.app, "data", "inbox", "scan.pdf")));

    const inbox = await s.werkzeug("inbox");
    assert.ok(!inbox.isError, inbox.text);

    const gefunden = await s.werkzeug("dateien_suchen", { muster: "data/inbox/*.pdf" });
    assert.match(gefunden.text, /^data\/inbox\/scan\.pdf$/m);

    const ablage = await s.werkzeug("beleg_ablegen", { quelle: "data/inbox/scan.pdf", ziel: "Belege/Sonstiges/Allgemein/2026/Test_Scan.pdf", schreiben: true });
    assert.ok(!ablage.isError, ablage.text);
    assert.match(ablage.text, /data\/inbox\/scan\.pdf -> Belege\/Sonstiges\/Allgemein\/2026\/Test_Scan\.pdf/);
    assert.equal(readFileSync(join(abzug.mandantenpfad, "Belege", "Sonstiges", "Allgemein", "2026", "Test_Scan.pdf"), "utf8"), "%PDF-1.4 Test");
    // Importbericht: die abgelegte Datei steht mit logischen Pfaden drin.
    const auftrag = JSON.parse(readFileSync(join(abzug.master, "importauftraege.jsonl"), "utf8").trim().split("\n").at(-1));
    assert.deepEqual([auftrag.art, auftrag.status, auftrag.quelle, auftrag.ziele], ["beleg", "abgelegt", "data/inbox/scan.pdf", ["Belege/Sonstiges/Allgemein/2026/Test_Scan.pdf"]]);
    const importe = await s.werkzeug("status");
    assert.match(importe.text, /"art": "beleg"/);

    const verworfen = await s.werkzeug("beleg_verwerfen", { pfad: "Belege/Sonstiges/Allgemein/2026/Test_Scan.pdf", grund: "Test", schreiben: true });
    assert.ok(!verworfen.isError, verworfen.text);
    assert.match(verworfen.text, /data\/papierkorb\/\d{4}-\d{2}-\d{2}\/Belege\/Sonstiges/);
    assert.ok(existsSync(join(abzug.mandantenpfad, "papierkorb")));
    assert.ok(!existsSync(join(abzug.app, "data", "papierkorb")));

    // Ausbruch aus dem Datenort bleibt verboten, auch ueber einen Symlink.
    const raus = await s.werkzeug("datei_lesen", { pfad: "data/../../../etc/hosts" });
    assert.equal(raus.isError, true);
    symlinkSync(join(abzug.app, "tools"), join(abzug.mandantenpfad, "inbox", "link"));
    const ueberLink = await s.werkzeug("datei_lesen", { pfad: "data/inbox/link/data-root.mjs" });
    assert.equal(ueberLink.isError, true, ueberLink.text);
  } finally {
    await s.beenden();
    abzug.aufraeumen();
  }
});

test("MCP-Start: doppelter Bestand bricht ab", () => {
  const abzug = abzugMitDatenort();
  try {
    mkdirSync(join(abzug.app, "data", "master"));
    const r = spawnSync(process.execPath, [join(abzug.app, "mcp", "server.mjs"), "data/master", "--mandant=MND-001", "--betrieb"], {
      input: "", encoding: "utf8", env: { ...process.env, ...abzug.e },
    });
    assert.equal(r.status, 2);
    assert.match(r.stderr, /Doppelter Bestand/);
  } finally {
    abzug.aufraeumen();
  }
});

test("MCP-Start ohne FINANZEN_DATEN bleibt beim Checkout", () => {
  const abzug = abzugMitDatenort(false);
  try {
    writeFileSync(join(abzug.mandantenpfad, "inbox", "x.txt"), "x");
    const r = spawnSync(process.execPath, [join(abzug.app, "mcp", "server.mjs"), "data/master", "--mandant=MND-001", "--betrieb"], {
      input: "", encoding: "utf8", env: { ...process.env, ...abzug.e },
    });
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stderr, /Daten im Checkout/);
  } finally {
    abzug.aufraeumen();
  }
});
