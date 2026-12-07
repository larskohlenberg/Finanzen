// app/tools/logos-zentralisieren.mjs
// Einmaliger Umzug der Logos eines Mandanten in die zentrale Logo-Bibliothek
// (ADR 0043):
//
//   FINANZEN_MANDANT=MND-001 node app/tools/logos-zentralisieren.mjs [--schreiben]
//
// Uebernimmt die Vollform-Eintraege aus data/master/logos.json samt Bildern aus
// data/master/logos/ in <Datenort>/logos/. Kennt die Bibliothek die Domain
// schon, bleibt ihr Eintrag (Id, Name, Bild) und die Muster werden vereinigt.
// Danach enthaelt logos.json des Mandanten nur noch seine Abweichungen (vor
// dem Umzug: []), und der Ordner logos/ faellt aus dem Bestand (ueber den
// Schreiblauf, also als neue Generation). Idempotent: ein zweiter Lauf findet
// nichts mehr und schreibt nichts. Ohne --schreiben nur Vorschau.
import { readFile, rm, stat } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { cliFehler, dataRootFromArg } from "./data-root.mjs";
import { beginneLauf } from "./lib/fingerabdruck.mjs";
import { ersetzeDatei, haengeAn } from "./lib/datei.mjs";
import { aendereBibliothek, bibliothekOrdner, leseBibliothek } from "./lib/logo-bibliothek.mjs";
import { normalizeLoose } from "./lib/text.mjs";
import { neueFehler } from "./lib/validator-befund.mjs";
import { loadMasterData, validateMasterData } from "./validator.mjs";
import { istDemoBestand, naechsteId } from "./logos.mjs";
import { logoForm } from "../logos.mjs";
import { istMandantenKennung } from "../zugang/kennung.mjs";

// Muster vereinigen: die Teile des zentralen Eintrags in ihrer Reihenfolge,
// dahinter die neuen Teile des Mandanten (lose normalisiert verglichen).
export function vereinigeMuster(zentral, mandant) {
  const teile = String(zentral).split("|");
  const bekannt = new Set(teile.map(normalizeLoose));
  for (const teil of String(mandant).split("|")) {
    if (!normalizeLoose(teil) || bekannt.has(normalizeLoose(teil))) continue;
    bekannt.add(normalizeLoose(teil));
    teile.push(teil);
  }
  return teile.join("|");
}

// Reine Planung: Vollform-Eintraege des Mandanten gegen die zentrale Liste.
// bildVorhanden: Domains, deren Bild im Bestand liegt. Liefert die neue
// zentrale Liste, welche Bilder zu kopieren sind und einen Bericht je Domain.
export function planeUmzug(zentral, vollform, bildVorhanden = new Set()) {
  let logos = [...zentral];
  const bilder = [];
  const bericht = [];
  for (const eintrag of vollform) {
    const index = logos.findIndex((l) => l.domain === eintrag.domain);
    if (index >= 0) {
      const muster = vereinigeMuster(logos[index].gegenpartei_pattern, eintrag.gegenpartei_pattern);
      const geaendert = muster !== logos[index].gegenpartei_pattern;
      if (geaendert) logos[index] = { ...logos[index], gegenpartei_pattern: muster };
      bericht.push({ domain: eintrag.domain, aktion: geaendert ? "muster-vereinigt" : "schon-zentral", logo_id: logos[index].logo_id, ...(geaendert ? { muster } : {}) });
      continue;
    }
    const neu = { ...eintrag, logo_id: naechsteId(logos) };
    logos = [...logos, neu];
    if (bildVorhanden.has(eintrag.domain)) bilder.push(eintrag.domain);
    bericht.push({ domain: eintrag.domain, aktion: "neu", logo_id: neu.logo_id, ...(bildVorhanden.has(eintrag.domain) ? {} : { hinweis: "ohne Bild im Bestand" }) });
  }
  return { logos, bilder, bericht };
}

async function liesOptional(url) {
  try {
    return await readFile(url);
  } catch (fehler) {
    if (fehler.code === "ENOENT") return null;
    throw fehler;
  }
}

async function ordnerDa(url) {
  return stat(url).then((info) => info.isDirectory(), () => false);
}

async function main() {
  const argv = process.argv.slice(2);
  const schreiben = argv.includes("--schreiben");
  // Der Bestand ist immer data/master des Mandanten. Der Schreiblauf startet
  // das Werkzeug im Entwurf neu und reicht dessen Pfad als Argument durch.
  const positionen = argv.filter((a) => !a.startsWith("--"));
  const unbekannt = argv.filter((a) => a.startsWith("--") && a !== "--schreiben" && !a.startsWith("--fingerabdruck="));
  if (unbekannt.length || positionen.length > 1) {
    console.error(`Unbekannte Argumente: ${[...unbekannt, ...positionen.slice(1)].join(" ")}\nAufruf: FINANZEN_MANDANT=MND-001 node app/tools/logos-zentralisieren.mjs [--schreiben]`);
    process.exitCode = 2;
    return;
  }
  if (!istMandantenKennung(process.env.FINANZEN_MANDANT)) {
    console.error("FINANZEN_MANDANT fehlt oder ist ungueltig (z. B. FINANZEN_MANDANT=MND-001).");
    process.exitCode = 2;
    return;
  }
  const rootArg = positionen[0] ?? "data/master";
  const root = dataRootFromArg(rootArg, null, new URL("../", import.meta.url));
  if (istDemoBestand(fileURLToPath(root))) {
    console.error("Die Demo nutzt keine zentrale Logo-Bibliothek; umgezogen wird nur data/master eines Mandanten.");
    process.exitCode = 2;
    return;
  }
  await beginneLauf(fileURLToPath(root), schreiben, positionen.length ? argv : [...argv, rootArg], { aussenWirkung: true });

  const data = await loadMasterData(root);
  const vollform = data.logos.filter((l) => logoForm(l) === "vollform");
  const rest = data.logos.filter((l) => logoForm(l) !== "vollform");
  const bilder = new Map();
  for (const l of vollform) {
    const png = await liesOptional(new URL(`logos/${l.domain}.png`, root));
    if (png) bilder.set(l.domain, png);
  }
  const ordnerAlt = await ordnerDa(new URL("logos/", root));
  const bibliothek = bibliothekOrdner();
  const plan = planeUmzug(await leseBibliothek(bibliothek), vollform, new Set(bilder.keys()));
  const zuTun = vollform.length > 0 || ordnerAlt;
  console.log(JSON.stringify({
    modus: schreiben ? "geschrieben" : "vorschau",
    mandant: process.env.FINANZEN_MANDANT,
    eintraege: plan.bericht,
    logos_json_danach: rest.length,
    ordner_logos_entfernt: ordnerAlt,
    ...(zuTun ? {} : { ergebnis: "nichts zu tun" }),
  }, null, 2));
  if (!zuTun) return;
  if (!schreiben) {
    console.log("\nVorschau — nichts geschrieben. Mit --schreiben umziehen.");
    return;
  }

  // Unter der Sperre der Bibliothek neu planen (sie kann sich seit dem Lesen
  // geaendert haben); erst danach den Bestand anfassen.
  if (vollform.length) {
    const r = await aendereBibliothek(bibliothek, (aktuell) => {
      const neu = planeUmzug(aktuell, vollform, new Set(bilder.keys()));
      return { logos: neu.logos, bilder: neu.bilder.map((domain) => ({ domain, png: bilder.get(domain) })) };
    }, { wer: "logos-zentralisieren" });
    if (!r.geschrieben) {
      for (const f of r.fehler) console.error(`- ${f}`);
      console.error("Zentrale Bibliothek ungueltig; nichts geschrieben.");
      process.exitCode = 1;
      return;
    }
  }
  await ersetzeDatei(new URL("logos.json", root), `${JSON.stringify(rest, null, 2)}\n`);
  await rm(new URL("logos/", root), { recursive: true, force: true });
  await haengeAn(new URL("agent_log.jsonl", root), `${JSON.stringify({
    zeitpunkt: new Date().toISOString(),
    anlass: "logos",
    notiz: `${vollform.length} Logo(s) in die zentrale Bibliothek umgezogen`,
    domains: plan.bericht.map((b) => b.domain),
    neu: plan.bericht.filter((b) => b.aktion === "neu").map((b) => b.domain),
    vereinigt: plan.bericht.filter((b) => b.aktion === "muster-vereinigt").map((b) => b.domain),
  })}\n`);
  const neu = neueFehler(validateMasterData(data).befunde, validateMasterData(await loadMasterData(root)).befunde);
  if (neu.length) {
    for (const f of neu.slice(0, 20)) console.error(`- ${f}`);
    process.exitCode = 1;
    return;
  }
  console.log(`\nUmgezogen: ${vollform.length} Eintrag/Eintraege; logos.json des Mandanten hat noch ${rest.length} Abweichung(en).`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((error) => cliFehler(error));
}
