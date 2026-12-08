// Verwaltung der Zugangsdateien. Der Zugang wird bei jeder Anfrage geprueft.
import { abgelehnt, erlaubteOrigins, sendeJson } from "./server-hilfen.mjs";
import { benenneMandant, entferneBenutzer, istAdmin, setzeBenutzer, ZugangFehler } from "./zugang/zugang.mjs";
import { ProtokollAusstehend, StandVeraltet } from "./zugang/zugang-ablage.mjs";

const MAX_JSON = 64 * 1024;
class NichtAdmin extends Error {}
class ProtokollNichtSchreibbar extends Error {}

async function liesRumpf(req) {
  const bloecke = [];
  let groesse = 0;
  // Bei Uebergroesse weiter leeren, damit die Statusantwort zugestellt wird.
  for await (const block of req) {
    groesse += block.length;
    if (groesse <= MAX_JSON) bloecke.push(block);
    else bloecke.length = 0;
  }
  return groesse > MAX_JSON ? null : JSON.parse(Buffer.concat(bloecke).toString("utf8"));
}

function aenderung(pfad, rumpf, daten) {
  if (pfad === "/api/mandant" && rumpf.aktion === "umbenennen") {
    const neu = benenneMandant(daten, rumpf.id, rumpf.name);
    return { neu, meldungen: [{ ereignis: "mandant-umbenannt", mandant: rumpf.id }] };
  }
  if (pfad !== "/api/benutzer") throw new ZugangFehler("Unbekannte Aktion");
  const vorher = daten.zugang.benutzer.find((b) => b.name === rumpf.name);
  if (rumpf.aktion === "entfernen") {
    const neu = entferneBenutzer(daten, rumpf.name);
    const mandanten = Object.keys(vorher.rechte);
    const meldungen = (mandanten.length ? mandanten : [null]).map((mandant) => ({
      ereignis: "benutzer-entfernt", mandant, grund: rumpf.name,
    }));
    return { neu, meldungen };
  }
  if (rumpf.aktion !== "setzen") throw new ZugangFehler("Unbekannte Aktion");
  const { name, anzeigename, admin, rechte } = rumpf;
  if (typeof rechte !== "object" || rechte === null || Array.isArray(rechte)) {
    throw new ZugangFehler("Rechte muessen als Objekt angegeben werden");
  }
  const neu = setzeBenutzer(daten, { name, anzeigename, admin, rechte });
  const meldungen = [];
  const alteRechte = vorher?.rechte ?? {};
  for (const mandant of new Set([...Object.keys(alteRechte), ...Object.keys(rechte)])) {
    const alt = alteRechte[mandant] ?? "keins";
    const neu = rechte[mandant] ?? "keins";
    if (alt !== neu) meldungen.push({ ereignis: "rechte-geaendert", mandant, grund: `${name}:${mandant} ${alt}->${neu}` });
  }
  if (Boolean(vorher?.admin) !== admin) {
    meldungen.push({ ereignis: "admin-geaendert", grund: `${name}:${Boolean(vorher?.admin)}->${admin}` });
  }
  if (!vorher && meldungen.length === 0) meldungen.push({ ereignis: "rechte-geaendert", grund: `${name}:neu` });
  return { neu, meldungen };
}

async function zuletztGesehen(protokoll) {
  const zeilen = await protokoll.lies({ seitTagen: 365 });
  const zeiten = new Map();
  for (const z of zeilen) {
    if (z.ereignis !== "mandant-geoeffnet" || !z.benutzer) continue;
    if (!zeiten.has(z.benutzer) || zeiten.get(z.benutzer) < z.zeit) zeiten.set(z.benutzer, z.zeit);
  }
  return zeiten;
}

export async function behandleAdmin(req, res, rest, { identitaet, ablage, protokoll, origins, port }) {
  const aktuell = await ablage.lies();
  if (!aktuell.daten || !istAdmin(identitaet, aktuell.daten)) return abgelehnt(res, 404, "nicht-gefunden");
  const [pfad, query] = rest.split("?", 2);
  if (req.method === "GET" && pfad === "/api/zugang") {
    const zuletzt = await zuletztGesehen(protokoll).catch(() => new Map());
    const benutzer = aktuell.daten.zugang.benutzer.map((b) => ({ ...b, zuletzt_gesehen: zuletzt.get(b.name) ?? null }));
    return sendeJson(res, 200, { stand: aktuell.stand, benutzer, mandanten: aktuell.daten.mandanten.mandanten });
  }
  if (req.method === "GET" && pfad === "/api/protokoll") {
    const tage = Number(new URLSearchParams(query).get("tage") ?? 30);
    if (!Number.isInteger(tage) || tage < 1 || tage > 365) return abgelehnt(res, 400, "tage-ungueltig");
    await ablage.holeProtokollNach();
    const [zeilen, zuletzt] = await Promise.all([protokoll.lies({ seitTagen: tage }), zuletztGesehen(protokoll)]);
    return sendeJson(res, 200, { zeilen, zuletzt_gesehen: Object.fromEntries(zuletzt) });
  }
  if (!["/api/benutzer", "/api/mandant"].includes(pfad)) return abgelehnt(res, 404, "nicht-gefunden");
  if (req.method !== "POST") return abgelehnt(res, 405, "methode", { Allow: "POST" });
  if (req.headers["x-finanzen-schreiben"] !== "1" || !erlaubteOrigins({ origins, port: port() }).includes(req.headers.origin)) {
    return abgelehnt(res, 403, "schreiben-abgelehnt");
  }
  if (req.headers["content-type"]?.split(";")[0].trim().toLowerCase() !== "application/json") {
    return abgelehnt(res, 415, "content-type");
  }

  try {
    const rumpf = await liesRumpf(req);
    if (rumpf === null) return abgelehnt(res, 413, "zu-gross");
    if (typeof rumpf?.stand !== "string" || !rumpf.stand) throw new ZugangFehler("Stand fehlt");
    const { stand } = await ablage.aendere(async (daten, meldungen) => {
      if (!istAdmin(identitaet, daten)) throw new NichtAdmin();
      const plan = aenderung(pfad, rumpf, daten);
      meldungen.push(...plan.meldungen.map((meldung) => ({ ...identitaet, ...meldung, ergebnis: "ok" })));
      await protokoll.probe().catch(() => { throw new ProtokollNichtSchreibbar(); });
      return plan.neu;
    }, { stand: rumpf.stand });
    return sendeJson(res, 200, { stand });
  } catch (fehler) {
    if (fehler instanceof ProtokollAusstehend) return abgelehnt(res, 503, "protokoll-ausstehend");
    if (fehler instanceof NichtAdmin) return abgelehnt(res, 404, "nicht-gefunden");
    if (fehler instanceof StandVeraltet) return abgelehnt(res, 409, "stand-veraltet");
    if (fehler instanceof ProtokollNichtSchreibbar) return abgelehnt(res, 503, "protokoll-nicht-schreibbar");
    if (fehler instanceof SyntaxError || fehler instanceof ZugangFehler) {
      return sendeJson(res, 422, { grund: "ungueltig", meldung: fehler instanceof SyntaxError ? "Ungueltiges JSON" : fehler.message });
    }
    throw fehler;
  }
}
