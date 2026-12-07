// app/logos.mjs
// Logo-Verzeichnis: welche Gegenpartei welches Logo traegt, und der Rueckfall
// ohne Logo (Kuerzel in fester Farbe). Reine Funktionen, im Browser und in
// tools/logos.mjs gleich. Ein Logo-Eintrag passt ueber gegenpartei_pattern
// (wie bei den Kategorisierungsregeln: lose normalisierter Teiltext, "|" trennt
// Alternativen). Regelzahlungen erben das Logo ueber ihre gebuchten
// Transaktionen, Vorsorgevertraege ueber ihre Regelzahlungen. Konten tragen
// kein Gegenpartei-Feld; ihr Name nennt die Bank ("<Bank> Girokonto ...").
// Die Eintraege liegen zentral fuer alle Mandanten (ADR 0043); welche ein
// Mandant sieht, ergeben wirksameLogos und genutzteLogos.
import { normalizeLoose } from "./tools/lib/text.mjs";

export const KUERZEL_FARBEN = 8;

// Woerter, die im Kuerzel nichts sagen: Rechtsformen und Fuellwoerter aus
// Buchungstexten.
const FUELLWOERTER = new Set([
  "gmbh", "ggmbh", "mbh", "ag", "se", "kg", "kgaa", "ohg", "eg", "ev", "ug", "co", "ltd", "inc", "sa", "sarl", "bv", "nv", "plc", "llc",
  "und", "der", "die", "das", "von", "fuer", "für", "the", "markt", "filiale", "sagt", "dankt", "danke",
]);

export function kuerzel(name) {
  const woerter = String(name ?? "").normalize("NFC").split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w && !/^\d+$/.test(w) && !FUELLWOERTER.has(w.toLowerCase()));
  if (woerter.length === 0) return "?";
  if (woerter.length === 1) return woerter[0].slice(0, 2).toUpperCase();
  return `${woerter[0][0]}${woerter[1][0]}`.toUpperCase();
}

// Feste Farbe je Name (FNV-1a ueber den lose normalisierten Namen).
export function kuerzelFarbe(name) {
  let hash = 0x811c9dc5;
  for (const zeichen of normalizeLoose(name)) {
    hash ^= zeichen.codePointAt(0);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash % KUERZEL_FARBEN;
}

// Laenge des laengsten Musterteils, der im Text steckt; 0 = kein Treffer.
function trefferLaenge(text, pattern) {
  let laenge = 0;
  for (const teil of String(pattern ?? "").split("|")) {
    const t = normalizeLoose(teil);
    if (t && text.includes(t)) laenge = Math.max(laenge, t.length);
  }
  return laenge;
}

// Bester Logo-Eintrag fuer einen Text: der mit dem laengsten passenden
// Musterteil, bei Gleichstand der erste in der Liste.
export function logoFuerText(logos, text) {
  const norm = normalizeLoose(text);
  if (!norm) return null;
  let bester = null;
  let besteLaenge = 0;
  for (const logo of logos ?? []) {
    const laenge = trefferLaenge(norm, logo.gegenpartei_pattern);
    if (laenge > besteLaenge) {
      bester = logo;
      besteLaenge = laenge;
    }
  }
  return bester;
}

// Gezaehlt wird je Domain: ein Zusatzmuster und der zentrale Eintrag derselben
// Domain sind zwei Objekte, aber ein Logo.
function haeufigstes(logos) {
  const zaehler = new Map();
  for (const logo of logos) {
    if (!logo) continue;
    const schluessel = logo.domain ?? logo;
    const bisher = zaehler.get(schluessel);
    zaehler.set(schluessel, { logo: bisher?.logo ?? logo, n: (bisher?.n ?? 0) + 1 });
  }
  let bester = null;
  for (const eintrag of zaehler.values()) if (!bester || eintrag.n > bester.n) bester = eintrag;
  return bester?.logo ?? null;
}

// Form eines Eintrags in logos.json eines Bestands (ADR 0043): "vollform"
// (eigener Eintrag mit logo_id, Demo und alter Bestand vor dem Umzug),
// "ausblendung" ({ domain, ausblenden: true }) oder "zusatzmuster"
// ({ domain, gegenpartei_pattern }).
export function logoForm(eintrag) {
  if (eintrag && Object.hasOwn(eintrag, "logo_id")) return "vollform";
  if (eintrag && Object.hasOwn(eintrag, "ausblenden")) return "ausblendung";
  return "zusatzmuster";
}

// Wirksame Liste eines Bestands: die zentralen Eintraege ohne die
// ausgeblendeten Domains, davor je Zusatzmuster ein Eintrag mit Bild und Name
// des zentralen Eintrags (vorn, damit es bei Gleichstand gewinnt; es wirkt auch
// fuer eine ausgeblendete Domain). Vollform-Eintraege des Bestands wirken, wenn
// ihre Domain nicht zentral ist. Ein Zusatzmuster mit unbekannter Domain
// wirkt nicht (der Validator warnt).
export function wirksameLogos(zentral = [], eigene = []) {
  const jeDomain = new Map((zentral ?? []).map((logo) => [logo.domain, logo]));
  const ausgeblendet = new Set();
  const zusatz = [];
  const vollform = [];
  for (const eintrag of eigene ?? []) {
    if (!eintrag || typeof eintrag !== "object") continue;
    const form = logoForm(eintrag);
    if (form === "vollform") {
      if (!jeDomain.has(eintrag.domain)) vollform.push(eintrag);
    } else if (form === "ausblendung") {
      if (eintrag.ausblenden === true) ausgeblendet.add(eintrag.domain);
    } else {
      const logo = jeDomain.get(eintrag.domain);
      if (logo && eintrag.gegenpartei_pattern) zusatz.push({ ...logo, gegenpartei_pattern: eintrag.gegenpartei_pattern });
    }
  }
  return [...zusatz, ...(zentral ?? []).filter((logo) => !ausgeblendet.has(logo.domain)), ...vollform];
}

// Nur die Eintraege, deren Muster irgendeinen Text des Bestands trifft:
// Gegenparteien der Buchungen, Bezeichnungen der Regelzahlungen, Namen der
// Vorsorgevertraege und der Konten. Mehr bekommt der Browser nicht zu sehen
// (Mandantentrennung, ADR 0043). Die Auswahl im Browser (logoFuerText) aendert
// sich dadurch nicht: jeder dort gewinnende Eintrag trifft seinen Text.
export function genutzteLogos(logos, { transaktionen = [], regelzahlungen = [], vorsorge = [], konten = [] } = {}) {
  const texte = new Set();
  const nimm = (text) => {
    const norm = normalizeLoose(text);
    if (norm) texte.add(norm);
  };
  for (const tx of transaktionen ?? []) nimm(tx?.gegenpartei);
  for (const rz of regelzahlungen ?? []) nimm(rz?.bezeichnung);
  for (const vs of vorsorge ?? []) nimm(vs?.name);
  for (const konto of konten ?? []) nimm(konto?.name);
  const liste = [...texte];
  return (logos ?? []).filter((logo) => {
    const teile = String(logo?.gegenpartei_pattern ?? "").split("|").map(normalizeLoose).filter(Boolean);
    return teile.some((teil) => liste.some((text) => text.includes(teil)));
  });
}

// Nachschlagewerk fuer einen Bestand { logos, transaktionen, regelzahlungen }.
// Ergebnisse werden je Text bzw. ID gemerkt; der Bestand aendert sich in der
// App nur mit einem Neuladen.
// regelzahlungLogos: je Regelzahlung die Id des schon ermittelten Logos (oder
// null; Grunddaten des App-Servers, stand.mjs); damit braucht der Browser keine
// Buchungen. Aufgeloest wird gegen logos (haeufigstes zaehlt je Domain).
export function logoVerzeichnis({ logos = [], transaktionen = [], regelzahlungen = [], regelzahlungLogos = null }) {
  const jeText = new Map();
  const jeRz = new Map();
  const jeVs = new Map();
  let buchungenJeRz = null;
  let rzJeVs = null;

  const fuerGegenpartei = (text) => {
    const key = String(text ?? "");
    if (!jeText.has(key)) jeText.set(key, logoFuerText(logos, key));
    return jeText.get(key);
  };

  const fuerRegelzahlung = (rz) => {
    if (!rz) return null;
    if (!jeRz.has(rz.regelzahlung_id) && regelzahlungLogos && Object.hasOwn(regelzahlungLogos, rz.regelzahlung_id)) {
      const id = regelzahlungLogos[rz.regelzahlung_id];
      jeRz.set(rz.regelzahlung_id, id ? (logos.find((l) => l.logo_id === id) ?? null) : null);
    }
    if (!jeRz.has(rz.regelzahlung_id)) {
      if (!buchungenJeRz) {
        buchungenJeRz = new Map();
        for (const tx of transaktionen) {
          if (!tx.regelzahlung_id) continue;
          if (!buchungenJeRz.has(tx.regelzahlung_id)) buchungenJeRz.set(tx.regelzahlung_id, []);
          buchungenJeRz.get(tx.regelzahlung_id).push(tx);
        }
      }
      const geerbt = haeufigstes((buchungenJeRz.get(rz.regelzahlung_id) ?? []).map((tx) => fuerGegenpartei(tx.gegenpartei)));
      jeRz.set(rz.regelzahlung_id, geerbt ?? logoFuerText(logos, rz.bezeichnung));
    }
    return jeRz.get(rz.regelzahlung_id);
  };

  const fuerVorsorge = (vs) => {
    if (!vs) return null;
    if (!jeVs.has(vs.vorsorge_id)) {
      if (!rzJeVs) {
        rzJeVs = new Map();
        for (const rz of regelzahlungen) {
          if (!rz.vorsorge_id) continue;
          if (!rzJeVs.has(rz.vorsorge_id)) rzJeVs.set(rz.vorsorge_id, []);
          rzJeVs.get(rz.vorsorge_id).push(rz);
        }
      }
      const geerbt = haeufigstes((rzJeVs.get(vs.vorsorge_id) ?? []).map(fuerRegelzahlung));
      jeVs.set(vs.vorsorge_id, geerbt ?? logoFuerText(logos, vs.name));
    }
    return jeVs.get(vs.vorsorge_id);
  };

  const fuerKonto = (konto) => (konto ? fuerGegenpartei(konto.name) : null);

  return { fuerGegenpartei, fuerRegelzahlung, fuerVorsorge, fuerKonto };
}
