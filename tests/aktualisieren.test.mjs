// Geprueftes Release-Deploy (Review 1.0): ops/aktualisieren.sh laeuft gegen
// einen Wegwerf-Checkout mit echtem Git und echter Schreibsperre. Attrappen im
// PATH ersetzen id (root), sudo (fuehrt einfach aus), systemctl, journalctl,
// curl und sleep. Der Validator des Wegwerf-Repos liest seine Fehler aus
// app/fehler.txt des jeweiligen Commits; der Sperr-/Rauchtest-Helfer ist der
// echte (app/tools/deploy-pruefung.mjs) auf einer Kopie der Demodaten.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { appendFileSync, chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { hostname, tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { legeDatenortAn } from "./hilfe-datenort.mjs";

const skript = fileURLToPath(new URL("../ops/aktualisieren.sh", import.meta.url));
const echterHelfer = fileURLToPath(new URL("../app/tools/deploy-pruefung.mjs", import.meta.url));
const demo = fileURLToPath(new URL("../app/data/demo/", import.meta.url));
const ohneBash = process.platform === "win32";

const ATTRAPPEN = {
  id: '#!/bin/sh\necho 0\n',
  // sudo -u <nutzer> -H cmd ... -> cmd ...
  sudo: '#!/bin/sh\nwhile [ "$#" -gt 0 ]; do case "$1" in -u) shift 2;; -H) shift;; *) break;; esac; done\nexec "$@"\n',
  systemctl: '#!/bin/sh\necho "$*" >> "$W/systemctl.log"\nexit 0\n',
  journalctl: '#!/bin/sh\necho "(journal)"\n',
  sleep: '#!/bin/sh\nexit 0\n',
  // HTTP kaputt, wenn der laufende Stand (version.json) in $W/kaputt steht.
  curl: '#!/bin/sh\nkurz=$(sed -n \'s/.*"kurz": "\\([0-9a-f]*\\)".*/\\1/p\' "$FINANZEN_VERZ/app/version.json" 2>/dev/null)\nif [ -n "$kurz" ] && grep -q "$kurz" "$W/kaputt" 2>/dev/null; then printf 000; exit 7; fi\nprintf 403\n',
};

const VALIDATOR = `import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
appendFileSync(process.env.W + "/validator.log", (process.env.FINANZEN_MANDANT ?? "") + "\\n");
if (process.env.FINANZEN_DATEN) writeFileSync(process.env.W + "/datenort.txt", process.env.FINANZEN_DATEN);
const datei = new URL("../fehler.txt", import.meta.url);
const fehler = existsSync(datei) ? readFileSync(datei, "utf8").split("\\n").filter(Boolean) : [];
if (fehler.length === 0) console.log("Master data validation passed");
else { console.error("Master data validation failed"); for (const f of fehler) console.error("- " + f); process.exitCode = 1; }
`;

const HELFER = `import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
if (process.argv[2] === "rauchtest" && existsSync(new URL("../rauchtest-kaputt", import.meta.url))) {
  console.error("Rauchtest: Absturz (Attrappe)"); process.exit(1);
}
try { process.stdout.write(execFileSync(process.execPath, [${JSON.stringify(echterHelfer)}, ...process.argv.slice(2)])); }
catch (e) { process.exit(e.status ?? 1); }
`;

function git(cwd, env, ...args) {
  const r = spawnSync("git", args, { cwd, env, encoding: "utf8" });
  if (r.status !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr}`);
  return r.stdout.trim();
}

function umgebung({ mandanten = ["MND-001"], altesLayout = false } = {}) {
  const w = realpathSync(mkdtempSync(join(tmpdir(), "finanzen-deploy-")));
  const bin = join(w, "bin");
  mkdirSync(bin);
  for (const [name, inhalt] of Object.entries(ATTRAPPEN)) {
    writeFileSync(join(bin, name), inhalt);
    chmodSync(join(bin, name), 0o755);
  }
  mkdirSync(join(w, "tmp"));
  const env = {
    ...process.env,
    PATH: `${bin}:${process.env.PATH}`,
    W: w,
    TMPDIR: join(w, "tmp"),
    GIT_AUTHOR_NAME: "Test", GIT_AUTHOR_EMAIL: "test@example.org",
    GIT_COMMITTER_NAME: "Test", GIT_COMMITTER_EMAIL: "test@example.org",
    GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: join(w, "gitconfig"),
    FINANZEN_VERZ: join(w, "opt"),
    FINANZEN_SYSTEMD_DIR: join(w, "systemd"),
    FINANZEN_ENV_DATEI: join(w, "app.env"),
    FINANZEN_NUTZER: "finanzen",
    FINANZEN_SPERRE_WARTEN: "1",
  };
  writeFileSync(env.GIT_CONFIG_GLOBAL, "[init]\n\tdefaultBranch = main\n");
  writeFileSync(env.FINANZEN_ENV_DATEI, "FINANZEN_HOST=0.0.0.0\nFINANZEN_PORT=8080\nFINANZEN_SPERRE_MINUTEN=5\n");

  const quelle = join(w, "quelle");
  mkdirSync(join(quelle, "app", "tools"), { recursive: true });
  const g = (...a) => spawnSync("git", a, { cwd: quelle, encoding: "utf8", env });
  g("init", "-q");
  writeFileSync(join(quelle, "app", "tools", "validator.mjs"), VALIDATOR);
  writeFileSync(join(quelle, "app", "tools", "deploy-pruefung.mjs"), HELFER);
  writeFileSync(join(quelle, "app", "fehler.txt"), "Altfehler A\n");
  const commit = (nachricht, aendern = () => {}) => {
    aendern(quelle);
    g("add", "-A");
    const r = g("commit", "-q", "-m", nachricht);
    if (r.status !== 0) throw new Error(r.stderr);
    return g("rev-parse", "HEAD").stdout.trim();
  };
  const c1 = commit("eins");
  spawnSync("git", ["clone", "-q", "--bare", quelle, join(w, "origin.git")], { env });
  spawnSync("git", ["clone", "-q", join(w, "origin.git"), env.FINANZEN_VERZ], { env });
  const daten = join(env.FINANZEN_VERZ, "app", "data");
  if (altesLayout) cpSync(demo, join(daten, "master"), { recursive: true });
  else {
    mkdirSync(join(daten, "zugang"), { recursive: true });
    writeFileSync(join(daten, "zugang", "zugang.json"), JSON.stringify({
      format: 1, benutzer: [{ name: "eigentuemer", anzeigename: "Eigentuemer", admin: true, rechte: {} }],
    }));
    writeFileSync(join(daten, "zugang", "mandanten.json"), JSON.stringify({
      format: 1, mandanten: mandanten.map((id) => ({ id, name: id, angelegt: "2026-12-07" })),
    }));
    for (const id of mandanten) {
      const mandant = join(daten, "mandanten", id);
      cpSync(demo, join(mandant, "master"), { recursive: true });
      mkdirSync(join(mandant, "inbox"));
    }
  }
  const veroeffentliche = (nachricht, aendern) => {
    const c = commit(nachricht, aendern);
    const r = g("push", "-q", join(w, "origin.git"), "HEAD:main");
    if (r.status !== 0) throw new Error(r.stderr);
    return c;
  };
  const lauf = (...args) => spawnSync("bash", [skript, ...args], { env, encoding: "utf8" });
  const opt = env.FINANZEN_VERZ;
  return {
    w, opt, c1, veroeffentliche, lauf,
    git: (...a) => git(opt, env, ...a),
    kopf: () => git(opt, env, "rev-parse", "HEAD"),
    neustarts: () => (existsSync(join(w, "systemctl.log")) ? readFileSync(join(w, "systemctl.log"), "utf8").split("\n").filter((z) => z.startsWith("restart")).length : 0),
    version: () => JSON.parse(readFileSync(join(opt, "app", "version.json"), "utf8")),
    dropin: join(env.FINANZEN_SYSTEMD_DIR, "finanzen-app.service.d", "schreibrechte.conf"),
    sperrdatei: join(opt, "app", "data", "mandanten", "MND-001", "master", ".schreibsperre"),
    pruefkopien: () => readdirSync(join(w, "tmp")),
    kaputt: (...commits) => writeFileSync(join(w, "kaputt"), commits.map((c) => c.slice(0, 7)).join("\n")),
    weg: () => rmSync(w, { recursive: true, force: true }),
  };
}

test("Gutfall: geprueft, umgeschaltet, Rauchtests ok, Sperre und Pruefkopie weg", { skip: ohneBash }, () => {
  const u = umgebung();
  try {
    const c2 = u.veroeffentliche("zwei", (q) => writeFileSync(join(q, "app", "neu.txt"), "x"));
    const r = u.lauf("main");
    assert.equal(r.status, 0, r.stderr + r.stdout);
    assert.equal(u.kopf(), c2);
    assert.equal(u.version().commit, c2);
    assert.equal(u.neustarts(), 1);
    assert.match(r.stdout, /keine neuen Fehler \(bestehende: 1\)/);
    assert.match(r.stdout, /HTTP-Rauchtest ok \(HTTP 403\)/);
    assert.match(r.stdout, /Daten-Rauchtest ok: \d+ Buchungen/);
    assert.match(r.stdout, /Rauchtests ok/);
    assert.equal(existsSync(u.sperrdatei), false);
    assert.deepEqual(u.pruefkopien(), []);
  } finally {
    u.weg();
  }
});

test("externer Datenort (FINANZEN_DATEN in der Env-Datei): Bestand dort, Werkzeuge sehen ihn", { skip: ohneBash }, () => {
  const u = umgebung();
  try {
    const daten = join(u.w, "var-lib-finanzen");
    renameSync(join(u.opt, "app", "data"), daten);
    appendFileSync(join(u.w, "app.env"), `FINANZEN_DATEN=${daten}\n`);
    const c2 = u.veroeffentliche("zwei", (q) => writeFileSync(join(q, "app", "neu.txt"), "x"));
    const r = u.lauf("main");
    assert.equal(r.status, 0, r.stderr + r.stdout);
    assert.equal(u.kopf(), c2);
    assert.match(r.stdout, new RegExp(`gegen ${daten}/mandanten/MND-001/master`));
    assert.match(r.stdout, /Daten-Rauchtest ok: \d+ Buchungen/);
    assert.equal(readFileSync(join(u.w, "datenort.txt"), "utf8"), daten);
    assert.equal(existsSync(join(daten, "mandanten", "MND-001", "master", ".schreibsperre")), false);
  } finally {
    u.weg();
  }
});

test("externer Datenort muss ein absoluter Pfad sein", { skip: ohneBash }, () => {
  const u = umgebung();
  try {
    appendFileSync(join(u.w, "app.env"), "FINANZEN_DATEN=relativ/daten\n");
    const r = u.lauf("main");
    assert.equal(r.status, 1);
    assert.match(r.stderr, /FINANZEN_DATEN/);
    assert.equal(u.kopf(), u.c1);
  } finally {
    u.weg();
  }
});

test("neuer Validatorfehler: Abbruch vor dem Umschalten, kein Neustart", { skip: ohneBash }, () => {
  const u = umgebung();
  try {
    u.veroeffentliche("zwei", (q) => writeFileSync(join(q, "app", "fehler.txt"), "Altfehler A\nNeufehler B\n"));
    const r = u.lauf("main");
    assert.equal(r.status, 1);
    assert.match(r.stderr, /1 neue\(n\) Validatorfehler; nichts umgeschaltet/);
    assert.match(r.stderr, /- Neufehler B/);
    assert.doesNotMatch(r.stderr, /Altfehler A/);
    assert.equal(u.kopf(), u.c1);
    assert.equal(u.neustarts(), 0);
    assert.equal(existsSync(u.sperrdatei), false);
    assert.deepEqual(u.pruefkopien(), []);
  } finally {
    u.weg();
  }
});

test("behobener Altfehler ist kein Hindernis", { skip: ohneBash }, () => {
  const u = umgebung();
  try {
    const c2 = u.veroeffentliche("zwei", (q) => writeFileSync(join(q, "app", "fehler.txt"), ""));
    const r = u.lauf("main");
    assert.equal(r.status, 0, r.stderr);
    assert.equal(u.kopf(), c2);
  } finally {
    u.weg();
  }
});

test("Daten-Rauchtest des neuen Codes scheitert: nichts umgeschaltet", { skip: ohneBash }, () => {
  const u = umgebung();
  try {
    u.veroeffentliche("zwei", (q) => writeFileSync(join(q, "app", "rauchtest-kaputt"), ""));
    const r = u.lauf("main");
    assert.equal(r.status, 1);
    assert.match(r.stderr, /Daten-Rauchtest mit dem neuen Stand gescheitert; nichts umgeschaltet/);
    assert.equal(u.kopf(), u.c1);
    assert.equal(u.neustarts(), 0);
  } finally {
    u.weg();
  }
});

test("HTTP-Rauchtest scheitert: Ruecksprung auf den alten Commit und Neustart", { skip: ohneBash }, () => {
  const u = umgebung();
  try {
    const c2 = u.veroeffentliche("zwei", (q) => writeFileSync(join(q, "app", "neu.txt"), "x"));
    u.kaputt(c2);
    const r = u.lauf("main");
    assert.equal(r.status, 1, r.stderr);
    assert.match(r.stderr, /HTTP-Rauchtest gescheitert/);
    assert.match(r.stderr, /Ruecksprung ok: wieder auf .* Das Update ist NICHT eingespielt/);
    assert.equal(u.kopf(), u.c1);
    assert.equal(u.version().commit, u.c1);
    assert.equal(u.git("rev-parse", "--abbrev-ref", "HEAD"), "main");
    assert.equal(u.neustarts(), 2);
    assert.equal(existsSync(u.sperrdatei), false);
    assert.equal(existsSync(u.dropin), false);
    assert.deepEqual(readFileSync(join(u.w, "systemctl.log"), "utf8").trim().split("\n"), [
      "daemon-reload", "restart finanzen-app", "is-active --quiet finanzen-app",
      "daemon-reload", "restart finanzen-app", "is-active --quiet finanzen-app",
    ]);
    // Spaeterer, reparierter Stand spult wieder vor.
    const c3 = u.veroeffentliche("drei", (q) => writeFileSync(join(q, "app", "neu.txt"), "y"));
    const r2 = u.lauf("main");
    assert.equal(r2.status, 0, r2.stderr);
    assert.equal(u.kopf(), c3);
  } finally {
    u.weg();
  }
});

test("Ruecksprung laedt das vorherige Drop-in vor dem alten Dienststart", { skip: ohneBash }, () => {
  const u = umgebung();
  try {
    mkdirSync(join(u.dropin, ".."), { recursive: true });
    const alt = "[Service]\nReadWritePaths=/bisheriger/pfad\n";
    writeFileSync(u.dropin, alt);
    writeFileSync(join(u.w, "bin", "systemctl"), `#!/bin/sh
echo "$*" >> "$W/systemctl.log"
if [ "$1" = restart ]; then cat "${u.dropin}" > "$W/dropin-beim-neustart"; fi
exit 0
`);
    const c2 = u.veroeffentliche("zwei", (q) => writeFileSync(join(q, "app", "neu.txt"), "x"));
    u.kaputt(c2);
    const r = u.lauf("main");
    assert.equal(r.status, 1, r.stderr);
    assert.equal(readFileSync(u.dropin, "utf8"), alt);
    assert.equal(readFileSync(join(u.w, "dropin-beim-neustart"), "utf8"), alt);
    assert.deepEqual(readFileSync(join(u.w, "systemctl.log"), "utf8").trim().split("\n"), [
      "daemon-reload", "restart finanzen-app", "is-active --quiet finanzen-app",
      "daemon-reload", "restart finanzen-app", "is-active --quiet finanzen-app",
    ]);
  } finally {
    u.weg();
  }
});

test("Ruecksprung scheitert ebenfalls: Exitcode 2 mit klarer Meldung", { skip: ohneBash }, () => {
  const u = umgebung();
  try {
    const c2 = u.veroeffentliche("zwei", (q) => writeFileSync(join(q, "app", "neu.txt"), "x"));
    u.kaputt(c2, u.c1);
    const r = u.lauf("main");
    assert.equal(r.status, 2);
    assert.match(r.stderr, /RUECKSPRUNG GESCHEITERT/);
    assert.equal(u.kopf(), u.c1);
  } finally {
    u.weg();
  }
});

test("Schreibsperre belegt: Abbruch ohne Umschalten, fremde Sperre bleibt", { skip: ohneBash }, () => {
  const u = umgebung();
  try {
    u.veroeffentliche("zwei", (q) => writeFileSync(join(q, "app", "neu.txt"), "x"));
    const fremd = JSON.stringify({ pid: process.pid, rechner: hostname(), zeit: new Date().toISOString(), wer: "mcp", kennung: "fremd" });
    writeFileSync(u.sperrdatei, `${fremd}\n`);
    const r = u.lauf("main");
    assert.equal(r.status, 1);
    assert.match(r.stderr, /ist gesperrt/);
    assert.match(r.stderr, /Schreibsperre nicht erhalten; nichts umgeschaltet/);
    assert.equal(u.kopf(), u.c1);
    assert.equal(u.neustarts(), 0);
    assert.equal(JSON.parse(readFileSync(u.sperrdatei, "utf8")).kennung, "fremd");
  } finally {
    u.weg();
  }
});

test("Sperre gilt waehrend des Wechsels fuer das Skript und wird danach frei", { skip: ohneBash }, () => {
  const u = umgebung();
  try {
    // systemctl-Attrappe haelt beim Neustart fest, wer die Sperre hat.
    writeFileSync(join(u.w, "bin", "systemctl"), `#!/bin/sh\necho "$*" >> "$W/systemctl.log"\n[ "$1" = restart ] && cat "${u.sperrdatei}" > "$W/sperre-beim-neustart"\nexit 0\n`);
    u.veroeffentliche("zwei", (q) => writeFileSync(join(q, "app", "neu.txt"), "x"));
    const r = u.lauf("main");
    assert.equal(r.status, 0, r.stderr);
    const halter = JSON.parse(readFileSync(join(u.w, "sperre-beim-neustart"), "utf8"));
    assert.equal(halter.wer, "deploy");
    assert.notEqual(halter.pid, process.pid);
    assert.equal(existsSync(u.sperrdatei), false);
  } finally {
    u.weg();
  }
});

test("lokaler Branch nicht vorspulbar oder lokale Aenderung: Abbruch vor allem anderen", { skip: ohneBash }, () => {
  const u = umgebung();
  try {
    u.veroeffentliche("zwei", (q) => writeFileSync(join(q, "app", "neu.txt"), "x"));
    writeFileSync(join(u.opt, "app", "fehler.txt"), "lokal geaendert\n");
    let r = u.lauf("main");
    assert.equal(r.status, 1);
    assert.match(r.stderr, /lokale Aenderungen/);
    u.git("commit", "-q", "-am", "lokal");
    r = u.lauf("main");
    assert.equal(r.status, 1);
    assert.match(r.stderr, /nicht per Fast-Forward/);
    assert.equal(u.neustarts(), 0);
    assert.deepEqual(u.pruefkopien(), []);
  } finally {
    u.weg();
  }
});

test("ungueltiger Branch-Name und fehlender Branch", { skip: ohneBash }, () => {
  const u = umgebung();
  try {
    let r = u.lauf("x;y");
    assert.equal(r.status, 1);
    assert.match(r.stderr, /Ungueltiger Branch-Name/);
    r = u.lauf("gibtsnicht");
    assert.equal(r.status, 1);
    assert.match(r.stderr, /origin\/gibtsnicht gibt es nicht/);
    assert.equal(u.kopf(), u.c1);
  } finally {
    u.weg();
  }
});

test("deploy-pruefung: Sperre mit fremder PID, nur eigene Kennung gibt frei, tote PID verwaist", () => {
  const w = realpathSync(mkdtempSync(join(tmpdir(), "finanzen-deploy-sperre-")));
  const root = join(w, "bestand");
  cpSync(demo, root, { recursive: true });
  const helfer = (...a) => spawnSync(process.execPath, [echterHelfer, ...a], { encoding: "utf8" });
  try {
    const r = helfer("sperre", root, `--pid=${process.pid}`, "--warten=1");
    assert.equal(r.status, 0, r.stderr);
    const kennung = r.stdout.trim();
    const halter = JSON.parse(readFileSync(join(root, ".schreibsperre"), "utf8"));
    assert.equal(halter.pid, process.pid);
    assert.equal(halter.kennung, kennung);
    // Helfer ist beendet, die Sperre gilt weiter (PID lebt).
    assert.equal(helfer("sperre", root, `--pid=${process.pid}`, "--warten=1").status, 3);
    helfer("freigeben", root, "falsch");
    assert.equal(existsSync(join(root, ".schreibsperre")), true);
    helfer("freigeben", root, kennung);
    assert.equal(existsSync(join(root, ".schreibsperre")), false);
    // Tote PID (beendeter Kindprozess): Sperre wird uebernommen.
    const tot = spawnSync(process.execPath, ["-e", "console.log(process.pid)"], { encoding: "utf8" }).stdout.trim();
    assert.equal(helfer("sperre", root, `--pid=${tot}`, "--warten=1").status, 0);
    assert.equal(helfer("sperre", root, `--pid=${process.pid}`, "--warten=1").status, 0);
    assert.equal(helfer("rauchtest", root).status, 0);
    assert.equal(helfer("sperre", root, "--pid=abc").status, 1);
  } finally {
    rmSync(w, { recursive: true, force: true });
  }
});

test("deploy-pruefung: Rauchtest mit und ohne zentrale Logo-Bibliothek", async () => {
  const { rauchtest } = await import("../app/tools/deploy-pruefung.mjs");
  const w = realpathSync(mkdtempSync(join(tmpdir(), "finanzen-deploy-logos-")));
  const root = join(w, "bestand");
  cpSync(demo, root, { recursive: true });
  try {
    const env = { FINANZEN_DATEN: join(w, "daten") };
    const url = pathToFileURL(`${root}/`);
    assert.equal((await rauchtest(url, "2026-12-07", env)).logos, 0);
    const gegenpartei = readFileSync(join(root, "transaktionen.jsonl"), "utf8").split("\n").filter(Boolean).map((z) => JSON.parse(z)).find((t) => t.gegenpartei).gegenpartei;
    mkdirSync(join(w, "daten", "logos"), { recursive: true });
    writeFileSync(join(w, "daten", "logos", "logos.json"), JSON.stringify([
      { logo_id: "LOGO-001", name: "Genutzt", gegenpartei_pattern: gegenpartei, domain: "genutzt.example", datei: "logos/genutzt.example.png", quelle: "https://x.example", abgerufen_am: "2026-12-07" },
      { logo_id: "LOGO-002", name: "Fremd", gegenpartei_pattern: "NIEMAND NUTZT DAS", domain: "fremd.example", datei: "logos/fremd.example.png", quelle: "https://x.example", abgerufen_am: "2026-12-07" },
    ]));
    assert.equal((await rauchtest(url, "2026-12-07", env)).logos, 1);
    // Kaputte Bibliothek: kein Abbruch, aber eine deutliche Warnung.
    writeFileSync(join(w, "daten", "logos", "logos.json"), "[ kaputt");
    const kaputt = await rauchtest(url, "2026-12-07", env);
    assert.equal(kaputt.logos, 0);
    assert.match(kaputt.logoWarnung, /zentrale Logo-Bibliothek unlesbar/);
    writeFileSync(join(w, "daten", "logos", "logos.json"), JSON.stringify([{ domain: "x.example" }]));
    assert.match((await rauchtest(url, "2026-12-07", env)).logoWarnung, /ungueltig/);
  } finally {
    rmSync(w, { recursive: true, force: true });
  }
});

test("Deploy prueft zwei Mandanten und erzeugt Schreibrechte fuer beide Inboxen", { skip: ohneBash }, () => {
  const u = umgebung({ mandanten: ["MND-001", "MND-002"] });
  try {
    u.veroeffentliche("zwei", (q) => writeFileSync(join(q, "app", "neu.txt"), "x"));
    const r = u.lauf("main");
    assert.equal(r.status, 0, r.stderr + r.stdout);
    const aufrufe = readFileSync(join(u.w, "validator.log"), "utf8").trim().split("\n");
    assert.deepEqual(aufrufe, ["MND-001", "MND-001", "MND-002", "MND-002"]);
    const eintraege = readFileSync(join(u.w, "systemd", "finanzen-app.service.d", "schreibrechte.conf"), "utf8");
    for (const ordner of ["zugang", "mandanten/MND-001/inbox", "mandanten/MND-002/inbox"]) {
      assert.ok(eintraege.includes(`ReadWritePaths=-${u.opt}/app/data/${ordner}\n`));
    }
    assert.match(readFileSync(join(u.w, "systemctl.log"), "utf8"), /daemon-reload\nrestart/);
  } finally {
    u.weg();
  }
});

test("HTTP-Standtest verlangt intakte Zugangsdateien und einen Mandanten im Register", async (t) => {
  await t.test("gueltige Ablage", async () => {
    const d = await legeDatenortAn();
    try {
      const r = spawnSync(process.execPath, [echterHelfer, "http-stand"], {
        env: { ...process.env, ...d.env, FINANZEN_MANDANT: "MND-001" }, encoding: "utf8",
      });
      assert.equal(r.status, 0, r.stderr);
      assert.match(r.stdout, /HTTP-Rauchtest ok/);
    } finally {
      await d.aufraeumen();
    }
  });
  for (const [datei, inhalt, erwartung] of [
    ["zugang.json", "{", /zugang\.json.*ungueltiges JSON/],
    ["mandanten.json", "{", /mandanten\.json.*ungueltiges JSON/],
    ["mandanten.json", JSON.stringify({ format: 1, mandanten: [] }), /MND-001.*Register/],
  ]) {
    await t.test(`${datei} (${erwartung.source})`, async () => {
      const d = await legeDatenortAn({
        zugang: { benutzer: [{ name: "eigentuemer", anzeigename: "Eigentuemer", admin: true, rechte: {} }] },
      });
      try {
        writeFileSync(join(d.zugangDir, datei), inhalt);
        const r = spawnSync(process.execPath, [echterHelfer, "http-stand"], {
          env: { ...process.env, ...d.env, FINANZEN_MANDANT: "MND-001" }, encoding: "utf8",
        });
        assert.equal(r.status, 1, r.stdout + r.stderr);
        assert.match(r.stderr, erwartung);
      } finally {
        await d.aufraeumen();
      }
    });
  }
});

test("Altes Layout bricht mit Hinweis auf Umzug ab", { skip: ohneBash }, () => {
  const u = umgebung({ altesLayout: true });
  try {
    const r = u.lauf("main");
    assert.equal(r.status, 1, r.stderr + r.stdout);
    assert.match(r.stderr, /mandanten-umzug\.mjs/);
    assert.equal(u.neustarts(), 0);
  } finally {
    u.weg();
  }
});
