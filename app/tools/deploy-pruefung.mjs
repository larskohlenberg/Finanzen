// app/tools/deploy-pruefung.mjs
// Helfer fuer ops/aktualisieren.sh (geprueftes Release-Deploy, Review 1.0).
// Rein lesend bis auf die Sperrdatei.
//
//   node deploy-pruefung.mjs sperre <datenroot> --pid=<pid> [--warten=<sek>]
//     Nimmt die Schreibsperre fuer die Lebenszeit von <pid> (das Deploy-Skript)
//     und gibt die Kennung auf stdout aus. Wartet bis zu <sek> Sekunden auf
//     laufende Schreibvorgaenge. Belegt: Meldung, Exitcode 3.
//   node deploy-pruefung.mjs freigeben <datenroot> <kennung>
//     Gibt genau diese Sperre frei; eine fremde bleibt liegen.
//   node deploy-pruefung.mjs rauchtest <datenroot>
//     Laedt den Bestand, validiert und rechnet die Kennzahlen der Uebersicht
//     (wie das MCP-Tool kennzahlen) und die Logos, die der Mandant aus der
//     zentralen Bibliothek bekaeme (fehlt sie: 0). Ausgabe nur Mengen, keine Betraege.
//     Absturz: Exitcode 1.
//   node deploy-pruefung.mjs http-stand
//     Prueft das Zugangsregister und den HTTP-Stand fuer FINANZEN_MANDANT.
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { get } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { kennzahlenText } from "../mcp/kennzahlen.mjs";
import { localTodayIso } from "../liquiditaet.mjs";
import { cliFehler, pflichtDatenroot } from "./data-root.mjs";
import { zugangOrdner } from "./lib/datenort.mjs";
import { findeBasis } from "./lib/generationen.mjs";
import { mitLesestand } from "./lib/lesestand.mjs";
import { bibliothekOrdner, leseBibliothek } from "./lib/logo-bibliothek.mjs";
import { genutzteLogos, wirksameLogos } from "../logos.mjs";
import { gibSperreFrei, nimmSperre, SperreBelegt } from "./lib/schreibsperre.mjs";
import { loadMasterData, validateMasterData } from "./validator.mjs";
import { validateLogoBibliothek } from "./validate-core.mjs";
import { istMandantenKennung } from "../zugang/kennung.mjs";
import { erstelleZugangsAblage } from "../zugang/zugang-ablage.mjs";

function option(args, name) {
  const treffer = args.find((a) => a.startsWith(`--${name}=`));
  return treffer?.slice(name.length + 3);
}

function ganzzahl(wert, name) {
  if (!/^[1-9][0-9]*$/.test(wert ?? "")) throw new Error(`--${name} muss eine positive ganze Zahl sein.`);
  return Number(wert);
}

export async function rauchtest(root, stichtag = localTodayIso(), env = process.env) {
  // Aus einer Lease: bei Generationen genau die aktuelle Generation.
  const daten = await mitLesestand(root, (leser) => loadMasterData(leser.url));
  // Wie die Grunddaten des Mandanten (stand.mjs); ohne Bibliothek eine leere
  // Liste. Ist sie unlesbar oder ungueltig, laeuft der Dienst mit leerer Liste
  // weiter: hier nur eine deutliche Warnung, kein Abbruch des Deploys.
  let zentral = [];
  let logoWarnung = null;
  try {
    zentral = await leseBibliothek(bibliothekOrdner(env));
    const { errors } = validateLogoBibliothek(zentral);
    if (errors.length) logoWarnung = `zentrale Logo-Bibliothek ungueltig (${errors.length} Fehler, erster: ${errors[0]})`;
  } catch (fehler) {
    logoWarnung = `zentrale Logo-Bibliothek unlesbar, der Dienst zeigt keine Logos: ${fehler.message}`;
  }
  const logos = genutzteLogos(wirksameLogos(zentral.filter((l) => l && typeof l === "object"), daten.logos), daten).length;
  const validation = validateMasterData(daten);
  Object.assign(daten, { validation, checks: [], importfehler: [] });
  const text = kennzahlenText(daten, stichtag);
  if (!text.includes("Nettovermoegen")) throw new Error("Kennzahlen ohne Nettovermoegen");
  return {
    buchungen: daten.transaktionen.length,
    konten: daten.konten.length,
    logos,
    ...(logoWarnung ? { logoWarnung } : {}),
    fehler: validation.errors.length,
  };
}

async function httpStand(mandant) {
  if (!istMandantenKennung(mandant)) throw new Error("FINANZEN_MANDANT fehlt oder ist ungueltig");
  const appDir = fileURLToPath(new URL("../", import.meta.url));
  const zugang = await erstelleZugangsAblage(zugangOrdner(appDir)).lies();
  if ("fehler" in zugang) throw new Error(zugang.fehler);
  if (!zugang.daten.mandanten.mandanten.some(({ id }) => id === mandant)) {
    throw new Error(`Mandant ${mandant} fehlt im Register`);
  }

  const { createAppServer } = await import("../server.mjs");
  const pfad = `/m/${mandant}/api/v1/stand`;
  const host = "localhost";
  const server = createAppServer({ appDir, lokal: true, origins: [`http://${host}`], log: () => {} });
  // Unix-Socket-Pfade duerfen auf macOS nur 103 Bytes lang sein.
  const temp = tmpdir();
  const kurz = Buffer.byteLength(join(temp, "fh-123456", "s")) <= 103 ? temp : "/tmp";
  const ordner = await mkdtemp(join(kurz, "fh-"));
  const socketPath = join(ordner, "s");
  try {
    server.listen(socketPath);
    await once(server, "listening");
    const r = await new Promise((resolve, reject) => {
      get({ socketPath, path: pfad, headers: { Host: host }, agent: false, signal: AbortSignal.timeout(5000) }, resolve)
        .once("error", reject);
    });
    let text = "";
    r.setEncoding("utf8");
    for await (const teil of r) text += teil;
    const body = JSON.parse(text);
    if (r.statusCode !== 200 || typeof body.stand !== "string" || !body.stand) throw new Error(`HTTP-Rauchtest fuer ${pfad} gescheitert`);
    console.log(`HTTP-Rauchtest ok: ${pfad}`);
  } finally {
    if (server.listening) await new Promise((resolve) => server.close(resolve));
    await rm(ordner, { recursive: true, force: true });
  }
}

async function main(argv) {
  const [befehl, rootArg, ...rest] = argv;
  if (befehl === "http-stand") return httpStand(process.env.FINANZEN_MANDANT);
  const root = pflichtDatenroot(rootArg);
  // Die Sperre gilt dem Bestand: bei Generationen liegt sie im Basisordner
  // (data/master ist dann ein Symlink auf <basis>/aktuell), wie bei jedem Schreiber.
  const pfad = await findeBasis(fileURLToPath(root));
  if (befehl === "sperre") {
    const pid = ganzzahl(option(rest, "pid"), "pid");
    const wartenMs = ganzzahl(option(rest, "warten") ?? "120", "warten") * 1000;
    try {
      const sperre = await nimmSperre(pfad, { wer: "deploy", pid, wartenMs });
      console.log(sperre.kennung);
    } catch (error) {
      if (!(error instanceof SperreBelegt)) throw error;
      console.error(error.message);
      process.exitCode = 3;
    }
    return;
  }
  if (befehl === "freigeben") {
    if (!(await gibSperreFrei(pfad, rest[0]))) console.error("Sperre war nicht (mehr) die eigene; nichts freigegeben.");
    return;
  }
  if (befehl === "rauchtest") {
    const r = await rauchtest(root);
    if (r.logoWarnung) console.error(`WARNUNG: ${r.logoWarnung}`);
    console.log(`Daten-Rauchtest ok: ${r.buchungen} Buchungen, ${r.konten} Konten, ${r.logos} Logos, Validator ${r.fehler} Fehler`);
    return;
  }
  throw new Error(`Unbekannter Befehl: ${befehl ?? "(keiner)"} (sperre, freigeben, rauchtest, http-stand)`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch((error) => cliFehler(error, (e) => e?.stack ?? String(e)));
}
