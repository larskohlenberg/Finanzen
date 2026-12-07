// app/tools/migrate-ids-uuid.mjs
// Einmal-Migration: sprechende IDs (TXN-YYYYMMDD-NNNNNN / TRF-YYYYMMDD-NNN) ->
// opake UUIDs (TXN-<uuid> / TRF-<uuid>). Referenzen (transfers <-> transaktionen,
// transaktion.transfer_id) werden konsistent umgeschrieben. Idempotent: nur IDs
// im ALTEN Format werden ersetzt, bereits migrierte bleiben unangetastet.
// agent_log.jsonl wird bewusst NICHT angefasst (historische Alt-IDs, informativ).
//
// Aufruf: node app/tools/migrate-ids-uuid.mjs DATENBESTAND [--schreiben] [--fingerabdruck=...]
import { readFile, copyFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { cliFehler, pflichtDatenroot } from "./data-root.mjs";
import { ersetzeDatei } from "./lib/datei.mjs";
import { DatenortFehler } from "./lib/datenort.mjs";
import { beginneLauf } from "./lib/fingerabdruck.mjs";
import { mitLesestand } from "./lib/lesestand.mjs";

const ALT_TXN = /^TXN-\d{8}-\d{6}$/;
const ALT_TRF = /^TRF-\d{8}-\d{3}$/;

function remapper(prefix, altMuster) {
  const map = new Map();
  return (id) => {
    if (typeof id !== "string" || !altMuster.test(id)) return id; // schon opak / leer
    if (!map.has(id)) map.set(id, `${prefix}${randomUUID()}`);
    return map.get(id);
  };
}

async function readJsonl(url) {
  const text = await readFile(url, "utf8");
  return text.split(/\r?\n/).filter((l) => l.trim().length > 0).map((l) => JSON.parse(l));
}

export async function migrate(masterDir, { schreiben = false } = {}) {
  const txnUrl = new URL("transaktionen.jsonl", masterDir);
  const trfUrl = new URL("transfers.json", masterDir);

  const transaktionen = await readJsonl(txnUrl);
  const transfers = JSON.parse(await readFile(trfUrl, "utf8"));

  const mapTxn = remapper("TXN-", ALT_TXN);
  const mapTrf = remapper("TRF-", ALT_TRF);

  // Erst alle neuen TXN-/TRF-IDs vergeben (Maps fuellen), dann Referenzen ziehen.
  for (const tx of transaktionen) tx.transaktion_id = mapTxn(tx.transaktion_id);
  for (const tr of transfers) tr.transfer_id = mapTrf(tr.transfer_id);

  let refUpdates = 0;
  for (const tx of transaktionen) {
    if (tx.transfer_id) { const neu = mapTrf(tx.transfer_id); if (neu !== tx.transfer_id) refUpdates++; tx.transfer_id = neu; }
  }
  for (const tr of transfers) {
    for (const feld of ["abgang_transaktion_id", "zugang_transaktion_id"]) {
      if (tr[feld]) { const neu = mapTxn(tr[feld]); if (neu !== tr[feld]) refUpdates++; tr[feld] = neu; }
    }
  }

  if (schreiben) {
    // Backup im Entwurf, bevor dessen Daten ersetzt werden.
    await copyFile(txnUrl, new URL("transaktionen.jsonl.pre-uuid.bak", masterDir));
    await copyFile(trfUrl, new URL("transfers.json.pre-uuid.bak", masterDir));

    await ersetzeDatei(txnUrl, transaktionen.map((tx) => JSON.stringify(tx)).join("\n") + "\n");
    await ersetzeDatei(trfUrl, JSON.stringify(transfers, null, 2) + "\n");
  }

  return { transaktionen: transaktionen.length, transfers: transfers.length, refUpdates };
}

async function main(argv) {
  const [arg, ...optionen] = argv.filter((part) => !part.startsWith("--"));
  if (!arg) throw new DatenortFehler("Datenbestand fehlt: ausdruecklich angeben, z. B. data/master oder data/demo.");
  if (optionen.length || argv.some((part) => part.startsWith("--") && part !== "--schreiben" && !part.startsWith("--fingerabdruck="))) {
    throw new DatenortFehler("Aufruf: migrate-ids-uuid.mjs DATENBESTAND [--schreiben] [--fingerabdruck=...]");
  }
  const root = pflichtDatenroot(arg);
  const schreiben = argv.includes("--schreiben");
  await beginneLauf(fileURLToPath(root), schreiben, argv);
  const r = schreiben ? await migrate(root, { schreiben }) : await mitLesestand(root, ({ url }) => migrate(url));
  console.log(`${schreiben ? "Migriert" : "Vorschau"}: ${r.transaktionen} Transaktionen, ${r.transfers} Transfers, ${r.refUpdates} Referenz-Updates`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch(cliFehler);
}
