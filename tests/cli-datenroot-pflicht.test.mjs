// Schreibgrenzen der Kommandozeile (Review 0A.9, CLI-Teil): Der Datenbestand
// ist immer ausdruecklich benannt (kein stiller Default data/master), und
// geschrieben wird nur mit --schreiben, sonst ist der Lauf eine Vorschau.
// recategorize.mjs hat Vorschau und --schreiben schon seit den MCP-Schreibgrenzen.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, readFileSync, readdirSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { legeAbzugAn } from "./mcp-hilfe.mjs";

function cli(abzug, skript, ...args) {
  return cliMit(abzug, abzug.umgebung, skript, ...args);
}

function cliMit(abzug, umgebung, skript, ...args) {
  const r = spawnSync(process.execPath, [join(realpathSync(abzug.app), "tools", skript), ...args], { cwd: abzug.wurzel, encoding: "utf8", env: { ...process.env, ...umgebung } });
  return { status: r.status, stdout: r.stdout, stderr: r.stderr };
}

function stand(ordner) {
  return Object.fromEntries(readdirSync(ordner).sort().map((n) => [n, readFileSync(join(ordner, n), "utf8")]));
}

const OHNE_DEFAULT = [
  ["import.mjs", (datei) => [datei]],
  ["recategorize.mjs", () => []],
  ["confirm.mjs", () => ["--aktion=bestaetigen", "--gegenpartei=Niemand"]],
  ["transfer-matcher.mjs", () => []],
  ["agent-vorschlag.mjs", () => ["--ids=TXN-1", "--kategorie=KAT-001"]],
  ["regel-vorschlag.mjs", () => []],
  ["regel-probelauf.mjs", () => []],
  ["regelzahlung-matcher.mjs", () => []],
  ["inbox.mjs", () => []],
  ["validator.mjs", () => []],
  ["transaktion-immobilie.mjs", () => []],
  ["migrate-ids-uuid.mjs", () => []],
];

test("ohne Datenbestand bricht jede CLI ab, statt data/master anzunehmen", async (t) => {
  const abzug = legeAbzugAn();
  try {
    const datei = join(abzug.wurzel, "lauf.jsonl");
    writeFileSync(datei, "");
    const alt = join(abzug.app, "data", "master");
    cpSync(abzug.master, alt, { recursive: true });
    const vorher = stand(abzug.master);
    const vorherAlt = stand(alt);
    for (const [skript, args] of OHNE_DEFAULT) {
      await t.test(skript, () => {
        const r = cli(abzug, skript, ...args(datei));
        assert.notEqual(r.status, 0, r.stdout);
        assert.match(r.stderr, /Datenbestand|Datenroot/);
        assert.deepEqual(stand(abzug.master), vorher);
        assert.deepEqual(stand(alt), vorherAlt);
      });
    }
  } finally {
    abzug.aufraeumen();
  }
});

test("CLI mit data/master ohne Mandant bricht mit Exitcode 2 ab", () => {
  const r = spawnSync(process.execPath, ["app/tools/validator.mjs", "data/master"], { env: { ...process.env, FINANZEN_MANDANT: "" } });
  assert.equal(r.status, 2);
  assert.match(String(r.stderr), /FINANZEN_MANDANT=MND-001/);
});

test("ohne Mandant bricht jede CLI mit data/master ab und schreibt nichts", () => {
  const abzug = legeAbzugAn();
  try {
    const datei = join(abzug.wurzel, "lauf.jsonl");
    writeFileSync(datei, "");
    const vorher = stand(abzug.master);
    const ohneMandant = { ...abzug.umgebung, FINANZEN_MANDANT: "" };
    for (const [skript, args] of OHNE_DEFAULT) {
      const r = cliMit(abzug, ohneMandant, skript, ...args(datei), "data/master");
      assert.equal(r.status, 2, `${skript}: ${r.stdout}${r.stderr}`);
      assert.match(r.stderr, /Mandant fehlt: FINANZEN_MANDANT=MND-001 setzen \(Datenbestand data\/master\)\./, `${skript}: ${r.stderr}`);
    }
    assert.deepEqual(stand(abzug.master), vorher);
  } finally {
    abzug.aufraeumen();
  }
});

test("physische Bestandsordner im Checkout und am externen Datenort verlangen den passenden Mandanten", (t) => {
  const abzug = legeAbzugAn();
  t.after(abzug.aufraeumen);
  for (const datenort of [join(abzug.app, "data"), join(abzug.wurzel, "extern")]) {
    const master = join(datenort, "mandanten", "MND-002", "master");
    cpSync(abzug.master, master, { recursive: true });
    const alias = join(abzug.wurzel, datenort === join(abzug.app, "data") ? "alias-lokal" : "alias-extern");
    symlinkSync(master, alias);
    const env = { FINANZEN_DATEN: datenort === join(abzug.app, "data") ? "" : datenort };
    for (const pfad of [master, alias]) {
      for (const [mandant, code] of [[undefined, 2], ["", 2], ["MND-001", 2], ["MND-002", 0]]) {
        const r = cliMit(abzug, { ...env, FINANZEN_MANDANT: mandant }, "validator.mjs", pfad);
        assert.equal(r.status, code, `${pfad} / ${mandant}: ${r.stdout}${r.stderr}`);
        if (code === 2) assert.match(r.stderr, /FINANZEN_MANDANT/);
      }
    }
    const fehlt = cliMit(abzug, { ...env, FINANZEN_MANDANT: "MND-001" }, "validator.mjs", join(alias, "fehlt"));
    assert.equal(fehlt.status, 2, fehlt.stderr);
    assert.match(fehlt.stderr, /FINANZEN_MANDANT/);
  }
});

test("UUID-Migration zeigt eine Vorschau und schreibt erst mit --schreiben", (t) => {
  const abzug = legeAbzugAn();
  t.after(abzug.aufraeumen);
  const txn = join(abzug.master, "transaktionen.jsonl");
  const trf = join(abzug.master, "transfers.json");
  const transfers = JSON.parse(readFileSync(trf, "utf8"));
  const alt = transfers[0];
  const ersetzungen = [
    [alt.transfer_id, "TRF-20260101-001"],
    [alt.abgang_transaktion_id, "TXN-20260101-000001"],
    [alt.zugang_transaktion_id, "TXN-20260101-000002"],
  ];
  for (const datei of [txn, trf]) {
    const inhalt = ersetzungen.reduce((text, [von, nach]) => text.replaceAll(von, nach), readFileSync(datei, "utf8"));
    writeFileSync(datei, inhalt);
  }
  const vorher = stand(abzug.master);

  const vorschau = cli(abzug, "migrate-ids-uuid.mjs", "data/master");
  assert.equal(vorschau.status, 0, vorschau.stderr);
  assert.match(vorschau.stdout, /Vorschau.*4 Referenz-Updates/);
  assert.deepEqual(stand(abzug.master), vorher);

  const schreiben = cli(abzug, "migrate-ids-uuid.mjs", "data/master", "--schreiben");
  assert.equal(schreiben.status, 0, schreiben.stderr);
  const nachher = stand(abzug.master);
  assert.equal(nachher["transaktionen.jsonl.pre-uuid.bak"], vorher["transaktionen.jsonl"]);
  assert.equal(nachher["transfers.json.pre-uuid.bak"], vorher["transfers.json"]);
  const ersterTransfer = JSON.parse(nachher["transfers.json"])[0];
  const buchungen = nachher["transaktionen.jsonl"].trim().split("\n").map((zeile) => JSON.parse(zeile));
  assert.match(ersterTransfer.transfer_id, /^TRF-[a-f0-9-]{36}$/);
  for (const feld of ["abgang_transaktion_id", "zugang_transaktion_id"]) {
    assert.match(ersterTransfer[feld], /^TXN-[a-f0-9-]{36}$/);
    assert.equal(buchungen.find((tx) => tx.transaktion_id === ersterTransfer[feld])?.transfer_id, ersterTransfer.transfer_id);
  }
  const validierung = cli(abzug, "validator.mjs", "data/master");
  assert.equal(validierung.status, 0, validierung.stderr);
});

test("import.mjs: ohne --schreiben eine Vorschau, mit --schreiben geschrieben und geprueft", () => {
  const abzug = legeAbzugAn();
  try {
    const konto = JSON.parse(readFileSync(join(abzug.master, "konten.json"), "utf8"))[0].konto_id;
    const datei = join(abzug.wurzel, "lauf.jsonl");
    writeFileSync(datei, `${JSON.stringify({ konto_id: konto, buchungsdatum: "2026-09-30", betrag: "-7.77", gegenpartei: "Testladen Vorschau", verwendungszweck: "CLI-Test", rohquelle: "data/inbox/lauf.jsonl" })}\n`);
    const vorher = stand(abzug.master);

    const vorschau = cli(abzug, "import.mjs", datei, abzug.master);
    assert.equal(vorschau.status, 0, vorschau.stderr);
    assert.match(vorschau.stdout, /Vorschau/);
    assert.match(vorschau.stdout, /"written"/);
    assert.deepEqual(stand(abzug.master), vorher, "Vorschau schreibt nichts");

    const schreiben = cli(abzug, "import.mjs", datei, abzug.master, "--schreiben");
    assert.equal(schreiben.status, 0, schreiben.stderr);
    assert.match(readFileSync(join(abzug.master, "transaktionen.jsonl"), "utf8"), /Testladen Vorschau/);
  } finally {
    abzug.aufraeumen();
  }
});
