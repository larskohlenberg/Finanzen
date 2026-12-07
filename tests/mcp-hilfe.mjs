// Gemeinsame Hilfen fuer die MCP-Tests: ein vollstaendig isolierter Repo-Abzug
// in einem Temp-Verzeichnis (Code + Demodaten als data/master des Mandanten
// MND-001 unter app/data/mandanten/MND-001/, ohne FINANZEN_DATEN) und ein kleiner
// stdio-Client. Der Server bestimmt App-Raum und Repo-Root relativ zu seinem
// Skript — der Abzug beruehrt den Worktree darum nie.
import { spawn } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const repo = fileURLToPath(new URL("..", import.meta.url));

// Buchungen des Demobestands: Tests suchen darin Ids und Anzahlen, statt sie
// fest einzutragen (der Demobestand wird erzeugt, app/tools/demo-erzeugen.mjs).
export function demoTransaktionen() {
  return readFileSync(join(repo, "app", "data", "demo", "transaktionen.jsonl"), "utf8").split("\n").filter(Boolean).map((z) => JSON.parse(z));
}
export const offeneDemoBuchung = (gegenpartei) => demoTransaktionen().find((t) => t.gegenpartei === gegenpartei && t.kategorisierung_status === "offen").transaktion_id;

export const MANDANT = "MND-001";

export function legeAbzugAn() {
  const wurzel = realpathSync(mkdtempSync(join(tmpdir(), "finanzen-mcp-test-")));
  for (const teil of ["tools", "mcp", "docs", "schemas", "zugang"]) {
    cpSync(join(repo, "app", teil), join(wurzel, "app", teil), { recursive: true });
  }
  // Gemeinsame Rechenmodule der App (kennzahlen rechnet wie die Uebersicht).
  for (const datei of readdirSync(join(repo, "app")).filter((n) => n.endsWith(".mjs"))) {
    cpSync(join(repo, "app", datei), join(wurzel, "app", datei));
  }
  const mandantenpfad = join(wurzel, "app", "data", "mandanten", MANDANT);
  cpSync(join(repo, "app", "data", "demo"), join(mandantenpfad, "master"), { recursive: true });
  mkdirSync(join(mandantenpfad, "inbox"), { recursive: true });
  mkdirSync(join(mandantenpfad, "Belege"), { recursive: true });
  cpSync(join(repo, ".claude", "skills"), join(wurzel, ".claude", "skills"), { recursive: true });
  mkdirSync(join(wurzel, "docs", "adr"), { recursive: true });
  writeFileSync(join(wurzel, "docs", "adr", "0001-beispiel.md"), "# Beispiel-ADR\n\nText.\n");
  writeFileSync(join(wurzel, "CONTEXT.md"), "# Glossar\n\nBegriffe.\n");
  return {
    wurzel,
    app: join(wurzel, "app"),
    mandantenpfad,
    master: join(mandantenpfad, "master"),
    inbox: join(mandantenpfad, "inbox"),
    belege: join(mandantenpfad, "Belege"),
    profile: join(mandantenpfad, "import-profile"),
    papierkorb: join(mandantenpfad, "papierkorb"),
    // Umgebung fuer CLIs und den MCP-Server: Mandant gesetzt, kein externer Datenort.
    umgebung: { FINANZEN_MANDANT: MANDANT, FINANZEN_DATEN: "" },
    aufraeumen: () => rmSync(wurzel, { recursive: true, force: true }),
  };
}

export function starteServer(abzug, recht = "lesen", datenroot = "data/master", umgebung = {}, optionen = datenroot === "data/demo" ? [] : [`--mandant=${MANDANT}`, "--betrieb"]) {
  const kind = spawn(process.execPath, [join(abzug.app, "mcp", "server.mjs"), datenroot, `--recht=${recht}`, ...optionen], {
    cwd: abzug.wurzel,
    env: { ...process.env, ...abzug.umgebung, ...umgebung },
    stdio: ["pipe", "pipe", "pipe"],
  });
  const offen = new Map();
  const zeilen = [];
  let puffer = "";
  let stderr = "";
  let naechsteId = 1;
  let abbruch;
  const beendet = new Promise((resolve) => {
    kind.once("close", (code) => {
      abbruch = new Error(`MCP beendet (${code}): ${stderr.trim()}`);
      for (const { reject } of offen.values()) reject(abbruch);
      offen.clear();
      resolve(code);
    });
  });
  kind.stdin.on("error", () => { /* close meldet den Grund an laufende Anfragen */ });
  kind.stderr.on("data", (d) => { stderr += d; });
  kind.stdout.on("data", (d) => {
    puffer += d;
    let i;
    while ((i = puffer.indexOf("\n")) >= 0) {
      const zeile = puffer.slice(0, i);
      puffer = puffer.slice(i + 1);
      if (!zeile.trim()) continue;
      zeilen.push(zeile);
      const nachricht = JSON.parse(zeile);
      const warter = offen.get(JSON.stringify(nachricht.id ?? null));
      if (warter) { offen.delete(JSON.stringify(nachricht.id ?? null)); warter.resolve(nachricht); }
    }
  });

  function roh(text, id) {
    if (abbruch) return Promise.reject(abbruch);
    return new Promise((resolve, reject) => {
      offen.set(JSON.stringify(id ?? null), { resolve, reject });
      kind.stdin.write(text.endsWith("\n") ? text : `${text}\n`);
    });
  }

  return {
    zeilen,
    stderr: () => stderr,
    roh,
    anfrage(method, params) {
      const id = naechsteId++;
      return roh(JSON.stringify({ jsonrpc: "2.0", id, method, params }), id);
    },
    benachrichtigung(method, params) {
      kind.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method, params })}\n`);
    },
    async werkzeug(name, args = {}) {
      const antwort = await this.anfrage("tools/call", { name, arguments: args });
      if (antwort.error) throw new Error(`Protokollfehler: ${antwort.error.message}`);
      return { ...antwort.result, text: antwort.result.content.map((c) => c.text ?? "").join("\n") };
    },
    beenden() {
      kind.stdin.end();
      return beendet;
    },
  };
}
