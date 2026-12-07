// Externer Datenort (Review 1.4, ADR 0036): Mit FINANZEN_DATEN liegen Bestand,
// Inbox, Importprofile, Papierkorb und Belege ausserhalb des Code-Checkouts;
// logische Pfade (data/master, data/inbox, Belege/) bleiben gleich.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path, { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { parseArgs } from "../app/server.mjs";
import { dataRootFromArg } from "../app/tools/data-root.mjs";
import { bestandOrte } from "../app/tools/lib/bestand-orte.mjs";
import { DatenortFehler, MandantFehler, datenortWurzel, logisch, mandantenOrdner, physisch, physischeWurzeln, pruefeDatenort, zugangOrdner } from "../app/tools/lib/datenort.mjs";
import { legeAbzugAn, starteServer } from "./mcp-hilfe.mjs";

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

test("altes Layout wird erkannt", async () => {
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

test("physischeWurzeln: data umfasst nur die Orte des gewaehlten Mandanten und Demo", () => {
  const demo = ["/x/app/data/demo", "/x/app/data/demo-belege"];
  for (const [e, wurzel] of [[env, "/var/lib/finanzen"], [{}, "/x/app/data"]]) {
    const mandantenpfad = join(wurzel, "mandanten", "MND-002");
    assert.deepEqual(physischeWurzeln(app, "data", e, "MND-002"), [
      join(mandantenpfad, "master"), join(mandantenpfad, "inbox"),
      join(mandantenpfad, "import-profile"), join(mandantenpfad, "papierkorb"),
      ...demo,
    ]);
    assert.deepEqual(physischeWurzeln(app, "data", e), demo);
    assert.deepEqual(physischeWurzeln(app, "Belege", e), []);
    assert.deepEqual(physischeWurzeln(app, "Belege/Haus", e), []);
    assert.deepEqual(physischeWurzeln(app, "data/inbox", e), []);
    assert.deepEqual(physischeWurzeln(app, "data/inbox", e, "mnd-1"), []);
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
  assert.deepEqual(bestandOrte(app, "/var/lib/finanzen/master", env), {
    inbox: "/var/lib/finanzen/inbox", profile: "/var/lib/finanzen/import-profile", papierkorb: "/var/lib/finanzen/papierkorb", belege: "/var/lib/finanzen/Belege",
  });
  assert.equal(bestandOrte(app, "/x/app/data/demo", env).inbox, "/x/app/data/demo/inbox");
  const vorher = process.env.FINANZEN_DATEN;
  process.env.FINANZEN_DATEN = "/var/lib/finanzen";
  try {
    assert.equal(fileURLToPath(dataRootFromArg("data/master", undefined, new URL("file:///x/app/"))), "/var/lib/finanzen/master/");
    assert.equal(fileURLToPath(dataRootFromArg("data/demo", undefined, new URL("file:///x/app/"))), "/x/app/data/demo/");
    // Auch ein Pfad in den Checkout (npm-Skripte: app/data/master, alter
    // Forced Command: absolut) meint den Echtbestand am Datenort.
    assert.equal(fileURLToPath(dataRootFromArg("/x/app/data/master", undefined, new URL("file:///x/app/"))), "/var/lib/finanzen/master/");
    assert.equal(fileURLToPath(dataRootFromArg("/x/app/data/demo", undefined, new URL("file:///x/app/"))), "/x/app/data/demo/");
    assert.equal(fileURLToPath(dataRootFromArg("/anderswo/bestand", undefined, new URL("file:///x/app/"))), "/anderswo/bestand/");
  } finally {
    if (vorher === undefined) delete process.env.FINANZEN_DATEN; else process.env.FINANZEN_DATEN = vorher;
  }
});

test("App-Server: Inbox, Belege und Bestand standardmaessig am Datenort", () => {
  const opt = parseArgs([], { appDir: app, env: { ...env, FINANZEN_MANDANT: "MND-001" } });
  assert.equal(opt.inbox, "/var/lib/finanzen/mandanten/MND-001/inbox");
  assert.equal(opt.belege, "/var/lib/finanzen/mandanten/MND-001/Belege");
  assert.equal(opt.daten, "/var/lib/finanzen/mandanten/MND-001/master");
  const ohne = parseArgs([], { appDir: app, env: { FINANZEN_MANDANT: "MND-001" } });
  assert.equal(ohne.inbox, "/x/app/data/mandanten/MND-001/inbox");
  assert.equal(ohne.daten, "/x/app/data/mandanten/MND-001/master");
});

// Abzug wie fuer die MCP-Tests, mit den Echtdaten-Orten eines Mandanten.
function abzugMitDatenort(extern = true) {
  const abzug = legeAbzugAn();
  const datenort = extern ? join(abzug.wurzel, "var-lib-finanzen") : join(abzug.app, "data");
  const mandant = "MND-001";
  const mandantenpfad = join(datenort, "mandanten", mandant);
  cpSync(fileURLToPath(new URL("../app/zugang/kennung.mjs", import.meta.url)), join(abzug.app, "zugang", "kennung.mjs"));
  mkdirSync(mandantenpfad, { recursive: true });
  renameSync(abzug.master, join(mandantenpfad, "master"));
  renameSync(join(abzug.app, "data", "inbox"), join(mandantenpfad, "inbox"));
  renameSync(join(abzug.app, "Belege"), join(mandantenpfad, "Belege"));
  const e = { FINANZEN_DATEN: extern ? datenort : "", FINANZEN_MANDANT: mandant };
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
    const r = spawnSync(process.execPath, [join(abzug.app, "mcp", "server.mjs"), "data/master"], {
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
    const r = spawnSync(process.execPath, [join(abzug.app, "mcp", "server.mjs"), "data/master"], {
      input: "", encoding: "utf8", env: { ...process.env, ...abzug.e },
    });
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stderr, /Daten im Checkout/);
  } finally {
    abzug.aufraeumen();
  }
});
