import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import fs from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { join } from "node:path";
import test from "node:test";
import { rufeWerkzeug } from "../app/mcp/werkzeuge.mjs";
import { SPERRDATEI } from "../app/tools/lib/schreibsperre.mjs";
import { legeAbzugAn } from "./mcp-hilfe.mjs";
import { musterPdf } from "./pdf-muster.mjs";

const quelle = "Belege/Konten/Test/quelle.pdf";
const ziel = "Belege/Konten/Test/ziel.pdf";
const poppler = ["pdfinfo", "pdfseparate", "pdfunite"].every((p) => spawnSync("which", [p]).status === 0);

for (const [werkzeug, argumente] of [
  ["beleg_verwerfen", { pfad: quelle, ersetzt_durch: ziel }],
  ["beleg_ergaenzen", { quelle, ziel }],
]) {
  test(werkzeug + " erhaelt eine parallel gespeicherte Aenderung derselben Datei", {
    skip: werkzeug === "beleg_ergaenzen" && !poppler && "Poppler fehlt",
  }, async (t) => {
    const abzug = legeAbzugAn();
    t.after(() => abzug.aufraeumen());
    // Dieser Testprozess benutzt wie ein MCP-Server nur seinen eigenen Mandanten.
    Object.assign(process.env, abzug.umgebung);
    mkdirSync(join(abzug.belege, "Konten", "Test"), { recursive: true });
    writeFileSync(join(abzug.mandantenpfad, quelle), musterPdf(1));
    writeFileSync(join(abzug.mandantenpfad, ziel), musterPdf(2));

    const datei = join(abzug.master, "fristen.json");
    const fristen = JSON.parse(readFileSync(datei, "utf8"));
    fristen[0].bemerkung = quelle;
    writeFileSync(datei, JSON.stringify(fristen));

    // Deterministischer Zeitpunkt: Ein anderer Schreiber beendet seine Aenderung
    // unmittelbar bevor dieses Werkzeug die echte Bestandssperre bekommt.
    const open = fs.open;
    const haken = t.mock.method(fs, "open", async (pfad, ...optionen) => {
      if (pfad === join(abzug.master, SPERRDATEI) && optionen[0] === "wx") {
        fristen[0].bemerkung = "Parallel aktualisiert: " + quelle;
        writeFileSync(datei, JSON.stringify(fristen));
      }
      return open(pfad, ...optionen);
    });
    syncBuiltinESMExports();
    t.after(() => { haken.mock.restore(); syncBuiltinESMExports(); });

    const antwort = await rufeWerkzeug({ app: abzug.app, datenroot: abzug.master, recht: "schreiben" },
      werkzeug, { ...argumente, schreiben: true });
    assert.ok(!antwort.isError, antwort.structuredContent.text);
    assert.equal(JSON.parse(readFileSync(datei, "utf8"))[0].bemerkung, "Parallel aktualisiert: " + ziel);
  });
}
