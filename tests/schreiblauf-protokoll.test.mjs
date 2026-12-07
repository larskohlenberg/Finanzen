import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";
import { legeDatenortAn } from "./hilfe-datenort.mjs";

test("Schreiblauf hinterlaesst eine Protokollzeile ohne Inhalt", async (t) => {
  const ort = await legeDatenortAn();
  t.after(() => ort.aufraeumen());
  const master = ort.orte["MND-001"].master;
  const [konto] = JSON.parse(await readFile(join(master, "konten.json"), "utf8"));
  const datei = join(ort.wurzel, "buchung.jsonl");
  await writeFile(datei, JSON.stringify({
    konto_id: konto.konto_id, buchungsdatum: "2026-01-03", betrag: "-1.99",
    gegenpartei: "Inhalt bleibt im Bestand", verwendungszweck: "Test", rohquelle: "data/inbox/quelldatei.csv",
  }) + "\n");
  const r = spawnSync(process.execPath, ["app/tools/import.mjs", datei, "data/master", "--schreiben"], {
    env: { ...process.env, ...ort.env, FINANZEN_MANDANT: "MND-001", FINANZEN_BENUTZER: "mitglied", FINANZEN_ZUGANGSWEG: "mcp-ssh" },
    encoding: "utf8",
  });
  assert.equal(r.status, 0, r.stderr);
  const text = await readFile(join(ort.zugangDir, "sicherheit.jsonl"), "utf8");
  const { zeit, ...zeile } = JSON.parse(text);
  assert.ok(Number.isFinite(Date.parse(zeit)));
  assert.deepEqual(zeile, {
    ereignis: "schreiben", benutzer: "mitglied", mandant: "MND-001", weg: "mcp-ssh", ergebnis: "ok", grund: "import.mjs",
  });
});
