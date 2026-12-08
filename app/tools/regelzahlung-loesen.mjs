// app/tools/regelzahlung-loesen.mjs
//
// Loest eine falsche Zuordnung zu einer Regelzahlung: entfernt regelzahlung_id
// an expliziten Buchungen und setzt regelzahlung_ausgeschlossen, damit der
// Matcher (regelzahlung-matcher.mjs) sie nicht wieder zuordnet. --automatisch
// nimmt den Ausschluss zurueck; der naechste Matcher-Lauf entscheidet neu.
// Nur auf Nutzerentscheidung oder eindeutigen Beleg.
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { cliFehler, pflichtDatenroot } from "./data-root.mjs";
import { meldeNachSchreiben, validatorBefunde } from "./lib/validator-befund.mjs";
import { beginneLauf } from "./lib/fingerabdruck.mjs";
import { ersetzeDatei } from "./lib/datei.mjs";

export function regelzahlungLoesen({ transaktionen, ids, automatisch = false }) {
  if (!Array.isArray(ids) || ids.length === 0) throw new Error("ids angeben: welche Buchungen geloest werden");
  const ziel = new Set(ids);
  const report = { geloest: [], freigegeben: 0, unveraendert: 0, nicht_gefunden: [] };
  report.nicht_gefunden = [...ziel].filter((id) => !transaktionen.some((tx) => tx.transaktion_id === id));
  if (report.nicht_gefunden.length) return { transaktionen, report, blockiert: true };

  const next = transaktionen.map((tx) => {
    if (!ziel.has(tx.transaktion_id)) return tx;
    const { regelzahlung_id, regelzahlung_ausgeschlossen, ...rest } = tx;
    if (automatisch) {
      if (!regelzahlung_ausgeschlossen) {
        report.unveraendert += 1;
        return tx;
      }
      report.freigegeben += 1;
      return regelzahlung_id ? { ...rest, regelzahlung_id } : rest;
    }
    if (regelzahlung_ausgeschlossen && !regelzahlung_id) {
      report.unveraendert += 1;
      return tx;
    }
    report.geloest.push({ transaktion_id: tx.transaktion_id, regelzahlung_id: regelzahlung_id ?? null });
    return { ...rest, regelzahlung_ausgeschlossen: true };
  });
  return { transaktionen: next, report, blockiert: false };
}

async function readJsonl(url) {
  const text = await readFile(url, "utf8");
  return text.split(/\r?\n/).filter((line) => line.trim().length > 0).map((line) => JSON.parse(line));
}

function parseArgs(argv) {
  const args = { ids: [], schreiben: false, automatisch: false };
  for (const arg of argv) {
    if (arg === "--schreiben") args.schreiben = true;
    else if (arg === "--automatisch") args.automatisch = true;
    else if (arg.startsWith("--ids=")) args.ids = arg.slice(6).split(",").map((v) => v.trim()).filter(Boolean);
    else if (arg.startsWith("--fingerabdruck=")) {
      // lib/fingerabdruck.mjs
    } else if (arg.startsWith("--")) throw new Error(`unbekanntes Argument: ${arg}`);
    else if (args.root === undefined) args.root = arg;
    else throw new Error(`mehr als ein Datenroot angegeben: ${arg}`);
  }
  return args;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const root = pflichtDatenroot(args.root);
  await beginneLauf(fileURLToPath(root), args.schreiben, undefined, { okCodes: [0, 2] });
  const transaktionen = await readJsonl(new URL("transaktionen.jsonl", root));
  const out = regelzahlungLoesen({ transaktionen, ids: args.ids, automatisch: args.automatisch });
  const modus = out.blockiert ? "blockiert" : args.schreiben ? "geschrieben" : "vorschau";
  console.log(JSON.stringify({ modus, ...out.report }, null, 2));
  if (out.blockiert) {
    process.exitCode = 2;
    return;
  }
  if (!args.schreiben) {
    console.log("\nVorschau — nichts geschrieben. Mit --schreiben anwenden.");
    return;
  }
  const vorher = await validatorBefunde(root);
  await ersetzeDatei(new URL("transaktionen.jsonl", root), out.transaktionen.map((tx) => JSON.stringify(tx)).join("\n") + "\n");
  await meldeNachSchreiben(root, vorher, "Validierung nach Loesen der Regelzahlung fehlgeschlagen");
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((error) => cliFehler(error));
}
