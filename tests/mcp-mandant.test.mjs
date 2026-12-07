import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { legeAbzugAn, starteServer } from "./mcp-hilfe.mjs";

test("Mandant und SSH-Identitaet muessen ausdruecklich angegeben werden", (t) => {
  const abzug = legeAbzugAn();
  t.after(abzug.aufraeumen);
  const server = join(abzug.app, "mcp", "server.mjs");
  const env = { ...process.env, ...abzug.umgebung };
  for (const args of [[], ["--mandant=MND-001"], ["--benutzer=eltern"], ["--mandant=MND-001", "--benutzer=eltern", "--betrieb"]]) {
    const r = spawnSync(process.execPath, [server, "data/master", ...args], { env, input: "", encoding: "utf8" });
    assert.equal(r.status, 2, r.stderr);
  }
});

test("SSH-Start weist fehlendes Recht, fehlenden Registereintrag und fehlenden Ordner gleich ab", (t) => {
  const abzug = legeAbzugAn();
  t.after(abzug.aufraeumen);
  const ordner = join(abzug.app, "data", "zugang");
  mkdirSync(ordner);
  const mandant = { id: "MND-001", name: "Haushalt", angelegt: "2026-12-07" };
  const eigentuemer = { name: "eigentuemer", anzeigename: "Eigentuemer", admin: true, rechte: {} };
  const eltern = { name: "eltern", anzeigename: "Eltern", admin: false, rechte: {} };
  const konfiguriere = (mandanten, rechte) => {
    writeFileSync(join(ordner, "mandanten.json"), JSON.stringify({ format: 1, mandanten }));
    writeFileSync(join(ordner, "zugang.json"), JSON.stringify({ format: 1, benutzer: [eigentuemer, { ...eltern, rechte }] }));
  };
  const start = () => {
    const r = spawnSync(process.execPath, [join(abzug.app, "mcp", "server.mjs"), "data/master", "--mandant=MND-001", "--benutzer=eltern"], {
      env: { ...process.env, ...abzug.umgebung },
      input: '{"jsonrpc":"2.0","id":1,"method":"initialize"}\n',
      encoding: "utf8",
    });
    assert.ifError(r.error);
    return { status: r.status, stdout: r.stdout, stderr: r.stderr };
  };
  konfiguriere([mandant], {});
  const ohneRecht = start();
  konfiguriere([], {});
  const ohneEintrag = start();
  konfiguriere([mandant], { "MND-001": "lesen" });
  renameSync(abzug.master, join(abzug.mandantenpfad, "beiseite"));
  const ohneOrdner = start();
  const abweisung = { status: 2, stdout: "", stderr: "[finanzen-mcp] Kein Zugriff auf diesen Mandanten\n" };
  assert.deepEqual([ohneRecht, ohneEintrag, ohneOrdner], [abweisung, abweisung, abweisung]);
  const protokoll = readFileSync(join(ordner, "sicherheit.jsonl"), "utf8").trim().split("\n").map((zeile) => JSON.parse(zeile));
  assert.equal(protokoll.length, 3);
  assert.ok(protokoll.every((z) => z.ereignis === "abgewiesen" && z.benutzer === "eltern" && z.mandant === "MND-001"));
});

test("SSH-Sitzung prueft Recht und Entzug je Werkzeugaufruf", async (t) => {
  const abzug = legeAbzugAn();
  t.after(abzug.aufraeumen);
  const mandant = "MND-002";
  renameSync(abzug.mandantenpfad, join(abzug.app, "data", "mandanten", mandant));
  const ordner = join(abzug.app, "data", "zugang");
  mkdirSync(ordner);
  const zugang = join(ordner, "zugang.json");
  const eigentuemer = { name: "eigentuemer", anzeigename: "Eigentuemer", admin: true, rechte: {} };
  const eltern = { name: "eltern", anzeigename: "Eltern", admin: false, rechte: { [mandant]: "lesen" } };
  writeFileSync(join(ordner, "mandanten.json"), JSON.stringify({ format: 1, mandanten: [{ id: mandant, name: "Eltern", angelegt: "2026-12-07" }] }));
  writeFileSync(zugang, JSON.stringify({ format: 1, benutzer: [eigentuemer, eltern] }));
  const s = starteServer(abzug, "schreiben", "data/master", {}, ["--mandant=MND-002", "--benutzer=eltern"]);
  t.after(() => s.beenden());
  const status = await s.werkzeug("status");
  assert.equal(status.structuredContent.mandant, mandant);
  assert.equal(JSON.parse(status.text).recht, "lesen");
  assert.equal(JSON.parse(status.text).mandantenname, "Eltern");
  const schreiben = await s.anfrage("tools/call", { name: "datei_schreiben", arguments: { pfad: "data/inbox/x.txt", inhalt: "x", schreiben: true } });
  assert.deepEqual(schreiben.error, { code: -32001, message: "Kein Zugriff auf diesen Mandanten" });
  writeFileSync(zugang, JSON.stringify({ format: 1, benutzer: [eigentuemer] }));
  const entzogen = await s.anfrage("tools/call", { name: "status" });
  assert.deepEqual(entzogen.error, schreiben.error);
  const log = readFileSync(join(ordner, "sicherheit.jsonl"), "utf8");
  assert.match(log, /"ereignis":"abgewiesen".*"weg":"mcp-ssh"/);
});

test("logos: zentrale Eintraege nur fuer Admins, Zuordnungen fuer jeden mit Schreibrecht", async (t) => {
  const abzug = legeAbzugAn();
  t.after(abzug.aufraeumen);
  const ordner = join(abzug.app, "data", "zugang");
  mkdirSync(ordner);
  writeFileSync(join(ordner, "mandanten.json"), JSON.stringify({ format: 1, mandanten: [{ id: "MND-001", name: "Haushalt", angelegt: "2026-12-07" }] }));
  writeFileSync(join(ordner, "zugang.json"), JSON.stringify({ format: 1, benutzer: [
    { name: "eigentuemer", anzeigename: "Eigentuemer", admin: true, rechte: { "MND-001": "schreiben" } },
    { name: "eltern", anzeigename: "Eltern", admin: false, rechte: { "MND-001": "schreiben" } },
  ] }));
  const bild = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64").toString("base64");
  const eintrag = { name: "Musterladen", domain: "musterladen.example", muster: "MUSTERLADEN", bild, quelle: "https://musterladen.example/logo.png" };
  const eltern = starteServer(abzug, "schreiben", "data/master", {}, ["--mandant=MND-001", "--benutzer=eltern"]);
  t.after(() => eltern.beenden());
  const abgewiesen = await eltern.werkzeug("logos", { eintraege: [eintrag] });
  assert.equal(abgewiesen.isError, true);
  assert.match(abgewiesen.text, /Abgewiesen: zentrale Logo-Eintraege schreibt nur ein Admin oder der Betrieb/);
  const bericht = await eltern.werkzeug("logos");
  assert.ok(!bericht.isError, bericht.text);
  assert.doesNotMatch(bericht.text, /zentrale_eintraege/);

  const chef = starteServer(abzug, "schreiben", "data/master", {}, ["--mandant=MND-001", "--benutzer=eigentuemer"]);
  t.after(() => chef.beenden());
  const r = await chef.werkzeug("logos", { eintraege: [eintrag], schreiben: true });
  assert.ok(!r.isError, r.text);
  assert.equal(JSON.parse(readFileSync(join(abzug.app, "data", "logos", "logos.json"), "utf8"))[0].domain, "musterladen.example");
});

test("logos: ohne Bibliotheksrecht verraet eine Zuordnung nicht, ob es eine Domain zentral gibt", async (t) => {
  const abzug = legeAbzugAn();
  t.after(abzug.aufraeumen);
  const ordner = join(abzug.app, "data", "zugang");
  mkdirSync(ordner);
  writeFileSync(join(ordner, "mandanten.json"), JSON.stringify({ format: 1, mandanten: [{ id: "MND-001", name: "Haushalt", angelegt: "2026-12-07" }] }));
  writeFileSync(join(ordner, "zugang.json"), JSON.stringify({ format: 1, benutzer: [
    { name: "eigentuemer", anzeigename: "Eigentuemer", admin: true, rechte: {} },
    { name: "eltern", anzeigename: "Eltern", admin: false, rechte: { "MND-001": "schreiben" } },
  ] }));
  const gegenpartei = readFileSync(join(abzug.master, "transaktionen.jsonl"), "utf8").split("\n").filter(Boolean).map((z) => JSON.parse(z)).find((tx) => tx.gegenpartei).gegenpartei;
  const eintrag = (domain, muster, id) => ({ logo_id: id, name: domain, gegenpartei_pattern: muster, domain, datei: `logos/${domain}.png`, quelle: "https://x.example", abgerufen_am: "2026-12-07" });
  mkdirSync(join(abzug.app, "data", "logos"));
  writeFileSync(join(abzug.app, "data", "logos", "logos.json"), JSON.stringify([eintrag("genutzt.example", gegenpartei, "LOGO-001"), eintrag("musterpraxis.example", "MUSTERPRAXIS ZZQ", "LOGO-002")]));
  const eltern = starteServer(abzug, "schreiben", "data/master", {}, ["--mandant=MND-001", "--benutzer=eltern"]);
  t.after(() => eltern.beenden());
  const versuch = async (domain) => {
    const r = await eltern.werkzeug("logos", { zuordnungen: [{ domain, muster: "PRAXIS NORD" }], schreiben: true });
    assert.equal(r.isError, true, r.text);
    // Ohne Domain und ohne die Fingerabdruckzeile des eigenen Bestands.
    return r.text.replaceAll(domain, "D").replace(/^Fingerabdruck: .*$/m, "");
  };
  const ungenutzt = await versuch("musterpraxis.example");
  const unbekannt = await versuch("gibtsnicht.example");
  assert.equal(ungenutzt, unbekannt);
  assert.match(ungenutzt, /Zuordnung nur auf Logos moeglich, die in deinem Mandanten schon angezeigt werden oder die ein Admin freigibt/);
  assert.doesNotMatch(ungenutzt.replace(/Exitcode: \d+/, ""), /\d/);
  assert.deepEqual(JSON.parse(readFileSync(join(abzug.master, "logos.json"), "utf8")), []);
  // Auch der Umweg ueber einen Datei-Edit ist zu.
  const datei = await eltern.werkzeug("datei_schreiben", { pfad: "data/master/logos.json", inhalt: JSON.stringify([{ domain: "musterpraxis.example", gegenpartei_pattern: gegenpartei }]), schreiben: true });
  assert.equal(datei.isError, true);
  assert.deepEqual(JSON.parse(readFileSync(join(abzug.master, "logos.json"), "utf8")), []);
  // Auf ein angezeigtes Logo geht es.
  const ok = await eltern.werkzeug("logos", { zuordnungen: [{ domain: "genutzt.example", muster: "GENUTZT NORD" }], schreiben: true });
  assert.ok(!ok.isError, ok.text);
});
