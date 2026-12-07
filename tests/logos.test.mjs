// tests/logos.test.mjs
// Logo-Verzeichnis: PNG lesen/schreiben/verkleinern, Zuordnung ueber Muster
// und Vererbung, Kuerzel, Plan, Abruf (mit Fake-Dienst, ohne Netz), Uebernahme
// aus einer lokalen Bilddatei, Schreiben in einen Wegwerf-Datenbestand,
// Validator. Alle Namen und Domains erfunden.
import assert from "node:assert/strict";
import { test } from "node:test";
import { execFile } from "node:child_process";
import { cp, mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { deflateSync, crc32 } from "node:zlib";
import { dekodierePng, istPng, kodierePng, verkleinere } from "../app/tools/lib/png.mjs";
import { genutzteLogos, kuerzel, kuerzelFarbe, logoForm, logoFuerText, logoVerzeichnis, wirksameLogos, KUERZEL_FARBEN } from "../app/logos.mjs";
import { bibliotheksRecht, eigenesLogo, holeLogo, istDemoBestand, leseLogoDatei, logoBericht, normalisiereDomain, planeLogos, planeZuordnungen, schreibeLogos, wendeZuordnungenAn, dienstUrl } from "../app/tools/logos.mjs";
import { loadMasterData, validateMasterData } from "../app/tools/validator.mjs";

const DEMO = fileURLToPath(new URL("../app/data/demo/", import.meta.url));
const LOGOS_CLI = fileURLToPath(new URL("../app/tools/logos.mjs", import.meta.url));

function einfarbig(breite, hoehe, [r, g, b, a]) {
  const rgba = new Uint8Array(breite * hoehe * 4);
  for (let i = 0; i < breite * hoehe; i += 1) rgba.set([r, g, b, a], i * 4);
  return { breite, hoehe, rgba };
}

function chunk(typ, daten) {
  const kopf = Buffer.alloc(8);
  kopf.writeUInt32BE(daten.length, 0);
  kopf.write(typ, 4, "latin1");
  const pruef = Buffer.alloc(4);
  pruef.writeUInt32BE(crc32(Buffer.concat([kopf.subarray(4), daten])) >>> 0, 0);
  return Buffer.concat([kopf, daten, pruef]);
}

// Palettenbild 2x2 mit 4 Bit je Pixel und tRNS: Index 0 transparent rot, 1 blau.
function palettenPng({ interlace = 0 } = {}) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(2, 0);
  ihdr.writeUInt32BE(2, 4);
  ihdr[8] = 4;
  ihdr[9] = 3;
  ihdr[12] = interlace;
  const roh = Buffer.from([0, 0x01, 0, 0x10]);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("PLTE", Buffer.from([255, 0, 0, 0, 0, 255])),
    chunk("tRNS", Buffer.from([0])),
    chunk("IDAT", deflateSync(roh)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

const JPEG_BLAU = "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAMCAgMCAgMDAwMEAwMEBQgFBQQEBQoHBwYIDAoMDAsKCwsNDhIQDQ4RDgsLEBYQERMUFRUVDA8XGBYUGBIUFRT/2wBDAQMEBAUEBQkFBQkUDQsNFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBT/wAARCAAQABADASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwDz+iiiv7jP46P/2Q==";

const pngAntwort = (bytes, status = 200) => ({ ok: status >= 200 && status < 300, status, arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length) });

// --- PNG ---------------------------------------------------------------------

test("PNG: schreiben und lesen ergibt dieselben Pixel", () => {
  const bild = einfarbig(3, 2, [10, 20, 30, 200]);
  bild.rgba.set([1, 2, 3, 4], 4);
  const png = kodierePng(bild);
  assert.ok(istPng(png));
  const zurueck = dekodierePng(png);
  assert.equal(zurueck.breite, 3);
  assert.equal(zurueck.hoehe, 2);
  assert.deepEqual([...zurueck.rgba], [...bild.rgba]);
});

test("PNG: Palette mit 4 Bit und tRNS wird zu RGBA", () => {
  const bild = dekodierePng(palettenPng());
  assert.deepEqual([...bild.rgba.slice(0, 8)], [255, 0, 0, 0, 0, 0, 255, 255]);
  assert.deepEqual([...bild.rgba.slice(8, 16)], [0, 0, 255, 255, 255, 0, 0, 0]);
});

test("PNG: kein PNG und interlaced werden abgelehnt", () => {
  assert.throws(() => dekodierePng(Buffer.from("<svg></svg>")), /kein PNG/);
  assert.throws(() => dekodierePng(palettenPng({ interlace: 1 })), /interlaced/);
});

test("PNG: verkleinern mittelt Flaechen und laesst kleine Bilder in Ruhe", () => {
  const gross = einfarbig(128, 128, [0, 0, 0, 255]);
  for (let y = 0; y < 128; y += 1) for (let x = 64; x < 128; x += 1) gross.rgba.set([255, 255, 255, 255], (y * 128 + x) * 4);
  const klein = verkleinere(gross, 64);
  assert.equal(klein.breite, 64);
  assert.equal(klein.hoehe, 64);
  assert.deepEqual([...klein.rgba.slice(0, 4)], [0, 0, 0, 255]);
  assert.deepEqual([...klein.rgba.slice(63 * 4, 64 * 4)], [255, 255, 255, 255]);
  const breit = verkleinere(einfarbig(200, 100, [9, 9, 9, 255]), 64);
  assert.deepEqual([breit.breite, breit.hoehe], [64, 32]);
  const winzig = einfarbig(16, 16, [1, 1, 1, 255]);
  assert.equal(verkleinere(winzig, 64), winzig);
});

test("PNG: transparente Pixel faerben beim Verkleinern nicht ab", () => {
  const bild = einfarbig(2, 1, [255, 0, 0, 255]);
  bild.rgba.set([0, 255, 0, 0], 4);
  const klein = verkleinere(bild, 1);
  assert.deepEqual([...klein.rgba], [255, 0, 0, 128]);
});

// --- Kuerzel und Zuordnung -----------------------------------------------------

test("Kuerzel: Rechtsformen und Fuellwoerter zaehlen nicht", () => {
  assert.equal(kuerzel("Musterladen Markt GmbH"), "MU");
  assert.equal(kuerzel("Beispiel Versicherung AG"), "BV");
  assert.equal(kuerzel("Nordstadt Pflege"), "NP");
  assert.equal(kuerzel("123 4711"), "?");
  assert.equal(kuerzel(""), "?");
});

test("Kuerzelfarbe: fest je Name, unabhaengig von Schreibweise und Leerraum", () => {
  const f = kuerzelFarbe("Musterladen A");
  assert.equal(kuerzelFarbe("  MUSTERLADEN   a "), f);
  assert.ok(f >= 0 && f < KUERZEL_FARBEN);
  const farben = new Set(["Alpha", "Beta", "Gamma", "Delta", "Epsilon", "Zeta", "Eta", "Theta"].map(kuerzelFarbe));
  assert.ok(farben.size > 3, "Namen verteilen sich auf mehrere Farben");
});

const LOGOS = [
  { logo_id: "LOGO-001", name: "Musterladen", gegenpartei_pattern: "MUSTERLADEN", domain: "musterladen.example", datei: "logos/musterladen.example.png", quelle: "https://x", abgerufen_am: "2026-10-01" },
  { logo_id: "LOGO-002", name: "Musterladen Reisen", gegenpartei_pattern: "MUSTERLADEN REISEN|ML REISEN", domain: "ml-reisen.example", datei: "logos/ml-reisen.example.png", quelle: "https://x", abgerufen_am: "2026-10-01" },
  { logo_id: "LOGO-003", name: "Beispiel Versicherung", gegenpartei_pattern: "BEISPIEL VERS", domain: "beispiel-vers.example", datei: "logos/beispiel-vers.example.png", quelle: "https://x", abgerufen_am: "2026-10-01" },
];

test("Zuordnung: Teiltext lose normalisiert, laengster passender Teil gewinnt", () => {
  assert.equal(logoFuerText(LOGOS, "musterladen  sagt danke 0815")?.logo_id, "LOGO-001");
  assert.equal(logoFuerText(LOGOS, "MUSTERLADEN REISEN GMBH")?.logo_id, "LOGO-002");
  assert.equal(logoFuerText(LOGOS, "ml reisen buchung")?.logo_id, "LOGO-002");
  assert.equal(logoFuerText(LOGOS, "Unbekannt"), null);
  assert.equal(logoFuerText(LOGOS, ""), null);
});

test("Vererbung: Regelzahlung ueber ihre Buchungen, Vorsorge ueber ihre Regelzahlungen", () => {
  const transaktionen = [
    { regelzahlung_id: "RZ-001", gegenpartei: "Beispiel Versicherung AG" },
    { regelzahlung_id: "RZ-001", gegenpartei: "BEISPIEL VERS. Beitrag" },
    { regelzahlung_id: "RZ-002", gegenpartei: "Unbekannte Kasse" },
    { gegenpartei: "Musterladen" },
  ];
  const regelzahlungen = [
    { regelzahlung_id: "RZ-001", bezeichnung: "Beitrag Leben", vorsorge_id: "VS-001" },
    { regelzahlung_id: "RZ-002", bezeichnung: "Musterladen Abo" },
    { regelzahlung_id: "RZ-003", bezeichnung: "ohne Buchung" },
  ];
  const v = logoVerzeichnis({ logos: LOGOS, transaktionen, regelzahlungen });
  assert.equal(v.fuerRegelzahlung(regelzahlungen[0])?.logo_id, "LOGO-003");
  assert.equal(v.fuerRegelzahlung(regelzahlungen[1])?.logo_id, "LOGO-001", "ohne Treffer in den Buchungen zaehlt die Bezeichnung");
  assert.equal(v.fuerRegelzahlung(regelzahlungen[2]), null);
  assert.equal(v.fuerVorsorge({ vorsorge_id: "VS-001", name: "Leben" })?.logo_id, "LOGO-003");
  assert.equal(v.fuerVorsorge({ vorsorge_id: "VS-009", name: "Riester" }), null);
});

test("Konto: Logo ueber den Kontonamen", () => {
  const v = logoVerzeichnis({ logos: LOGOS });
  assert.equal(v.fuerKonto({ konto_id: "KTO-001", name: "Musterladen Reisen Kreditkarte" })?.logo_id, "LOGO-002");
  assert.equal(v.fuerKonto({ konto_id: "KTO-002", name: "Gemeinschaftsgiro" }), null);
  assert.equal(v.fuerKonto(null), null);
});

test("Wirksame Liste: Ausblendung nimmt den zentralen Eintrag heraus, Zusatzmuster steht vorn", () => {
  const abweichungen = [
    { domain: "musterladen.example", ausblenden: true },
    { domain: "beispiel-vers.example", gegenpartei_pattern: "BSP VERSICHERUNG" },
    { domain: "musterladen.example", gegenpartei_pattern: "ML FILIALE" },
    { domain: "unbekannt.example", gegenpartei_pattern: "IRGENDWAS" },
  ];
  assert.deepEqual(abweichungen.map(logoForm), ["ausblendung", "zusatzmuster", "zusatzmuster", "zusatzmuster"]);
  assert.equal(logoForm(LOGOS[0]), "vollform");
  const wirksam = wirksameLogos(LOGOS, abweichungen);
  assert.deepEqual(wirksam.map((l) => `${l.logo_id}:${l.gegenpartei_pattern}`), [
    "LOGO-003:BSP VERSICHERUNG",
    "LOGO-001:ML FILIALE",
    "LOGO-002:MUSTERLADEN REISEN|ML REISEN",
    "LOGO-003:BEISPIEL VERS",
  ]);
  // Ausgeblendet: das allgemeine Muster greift nicht mehr, das Zusatzmuster schon.
  assert.equal(logoFuerText(wirksam, "MUSTERLADEN 0815"), null);
  assert.equal(logoFuerText(wirksam, "ML FILIALE 12")?.datei, "logos/musterladen.example.png");
  // Gleichstand: das Zusatzmuster gewinnt.
  const gleich = wirksameLogos(LOGOS, [{ domain: "ml-reisen.example", gegenpartei_pattern: "MUSTERLADEN" }]);
  assert.equal(logoFuerText(gleich, "Musterladen")?.domain, "ml-reisen.example");
  // Ohne Abweichungen: die zentrale Liste; Vollform zaehlt nur ohne zentrale Domain.
  assert.deepEqual(wirksameLogos(LOGOS, []), LOGOS);
  const eigen = { ...LOGOS[0], logo_id: "LOGO-009", domain: "eigen.example", datei: "logos/eigen.example.png" };
  assert.deepEqual(wirksameLogos([], [eigen, { ...LOGOS[1] }]).map((l) => l.logo_id), ["LOGO-009", "LOGO-002"]);
  // Vollform (alter Bestand) gewinnt ueber den zentralen Eintrag derselben Domain:
  // ob es die Domain zentral gibt, aendert an ihr nichts.
  assert.deepEqual(wirksameLogos(LOGOS, [{ ...LOGOS[1], name: "alt" }]).map((l) => l.name), ["alt", "Musterladen", "Beispiel Versicherung"]);
});

test("Genutzte Logos: nur Eintraege, deren Muster Buchung, Regelzahlung, Vertrag oder Konto trifft", () => {
  const nur = (daten) => genutzteLogos(LOGOS, daten).map((l) => l.logo_id);
  assert.deepEqual(nur({}), []);
  assert.deepEqual(nur({ transaktionen: [{ gegenpartei: "musterladen sagt danke" }] }), ["LOGO-001"]);
  assert.deepEqual(nur({ regelzahlungen: [{ bezeichnung: "ML Reisen Abo" }] }), ["LOGO-002"]);
  assert.deepEqual(nur({ vorsorge: [{ name: "Beispiel Vers Leben" }] }), ["LOGO-003"]);
  assert.deepEqual(nur({ konten: [{ name: "Musterladen Reisen Karte" }] }), ["LOGO-001", "LOGO-002"]);
});

test("Vererbung zaehlt je Domain: Zusatzmuster und zentrales Muster sind ein Logo", () => {
  const logos = wirksameLogos(LOGOS, [{ domain: "beispiel-vers.example", gegenpartei_pattern: "BV KASSE" }]);
  const transaktionen = [
    { regelzahlung_id: "RZ-001", gegenpartei: "BV Kasse" },
    { regelzahlung_id: "RZ-001", gegenpartei: "Beispiel Vers" },
    { regelzahlung_id: "RZ-001", gegenpartei: "Musterladen" },
    { regelzahlung_id: "RZ-001", gegenpartei: "Musterladen" },
  ];
  const v = logoVerzeichnis({ logos, transaktionen, regelzahlungen: [{ regelzahlung_id: "RZ-001", bezeichnung: "x" }] });
  assert.equal(v.fuerRegelzahlung({ regelzahlung_id: "RZ-001" })?.domain, "beispiel-vers.example");
});

// --- Plan, Abruf, Bericht -----------------------------------------------------------

test("Domain: Schema, www., Pfad und Grossschreibung fallen weg", () => {
  assert.equal(normalisiereDomain("https://www.Musterladen.example/pfad?x=1"), "musterladen.example");
  assert.equal(normalisiereDomain("beispiel-vers.example"), "beispiel-vers.example");
  assert.equal(normalisiereDomain("localhost"), null);
  assert.equal(normalisiereDomain("../etc/passwd"), null);
  assert.equal(normalisiereDomain(""), null);
});

test("Plan: neue IDs fortlaufend, gleiche Domain aktualisiert, Fehler je Eintrag", () => {
  const { plan, fehler } = planeLogos({
    logos: LOGOS,
    eintraege: [
      { name: "Neu", domain: "neu.example", muster: "NEU" },
      { name: "Musterladen Neu", domain: "www.musterladen.example", muster: "MUSTERLADEN|MUSTER LADEN" },
      { name: "Auch neu", domain: "auch-neu.example", muster: "AUCH NEU" },
    ],
  });
  assert.deepEqual(fehler, []);
  assert.deepEqual(plan.map((p) => [p.aktion, p.eintrag.logo_id, p.eintrag.datei]), [
    ["neu", "LOGO-004", "logos/neu.example.png"],
    ["aktualisieren", "LOGO-001", "logos/musterladen.example.png"],
    ["neu", "LOGO-005", "logos/auch-neu.example.png"],
  ]);

  const kaputt = planeLogos({ logos: [], eintraege: [
    { name: "", domain: "x", muster: "A||B" },
    { name: "Doppelt", domain: "a.example", muster: "A" },
    { name: "Doppelt", domain: "a.example", muster: "A" },
  ] });
  assert.equal(kaputt.plan.length, 1);
  assert.ok(kaputt.fehler.some((f) => /eintraege\[0\]\.domain/.test(f)));
  assert.ok(kaputt.fehler.some((f) => /eintraege\[0\]\.name/.test(f)));
  assert.ok(kaputt.fehler.some((f) => /eintraege\[0\]\.muster/.test(f)));
  assert.ok(kaputt.fehler.some((f) => /eintraege\[2\]\.domain: a\.example doppelt/.test(f)));
});

test("Abruf: PNG wird auf 128 px verkleinert, Quelle ist die Dienst-URL", async () => {
  const aufrufe = [];
  const holen = async (url) => {
    aufrufe.push(url);
    return pngAntwort(kodierePng(einfarbig(256, 256, [0, 128, 255, 255])));
  };
  const r = await holeLogo("musterladen.example", { holen });
  assert.equal(r.ok, true);
  assert.equal(r.quelle, dienstUrl("musterladen.example"));
  assert.deepEqual(aufrufe, ["https://www.google.com/s2/favicons?domain=musterladen.example&sz=128"]);
  assert.deepEqual([r.breite, r.hoehe], [128, 128]);
  assert.equal(dekodierePng(r.png).breite, 128);
  assert.equal(r.hinweis, undefined);
});

test("Abruf: JPEG-Antwort wird als PNG abgelegt", async () => {
  // Erfundenes 16x16-JPEG, einfarbig (0, 128, 255), erzeugt mit libjpeg.
  const jpeg = Buffer.from(JPEG_BLAU, "base64");
  const r = await holeLogo("musterladen.example", { holen: async () => pngAntwort(jpeg) });
  assert.equal(r.ok, true);
  assert.ok(istPng(r.png));
  const bild = dekodierePng(r.png);
  assert.deepEqual([bild.breite, bild.hoehe], [16, 16]);
  const [rot, gruen, blau, alpha] = bild.rgba.subarray(8 * 16 * 4 + 8 * 4, 8 * 16 * 4 + 8 * 4 + 4);
  assert.ok(Math.abs(rot - 0) <= 3 && Math.abs(gruen - 128) <= 3 && Math.abs(blau - 255) <= 3 && alpha === 255);
  const kaputt = await holeLogo("a.example", { holen: async () => pngAntwort(jpeg.subarray(0, 30)) });
  assert.match(kaputt.fehler, /JPEG nicht lesbar/);
});

test("Abruf: 404, weder PNG noch JPEG, Netzfehler und winzige Bilder", async () => {
  assert.match((await holeLogo("a.example", { holen: async () => pngAntwort(Buffer.from("x"), 404) })).fehler, /404/);
  assert.match((await holeLogo("a.example", { holen: async () => pngAntwort(Buffer.from("<svg/>")) })).fehler, /weder PNG noch JPEG/);
  assert.match((await holeLogo("a.example", { holen: async () => { throw new Error("offline"); } })).fehler, /offline/);
  const winzig = await holeLogo("a.example", { holen: async () => pngAntwort(kodierePng(einfarbig(16, 16, [1, 2, 3, 255]))) });
  assert.equal(winzig.ok, true);
  assert.match(winzig.hinweis, /16x16/);
});

test("Eigenes Bild: Plan traegt Bild und Quelle, Aufbereitung wie beim Abruf", () => {
  const base64 = kodierePng(einfarbig(256, 256, [0, 70, 102, 255])).toString("base64");
  const { plan, fehler } = planeLogos({ logos: [], eintraege: [{ name: "Musterbank", domain: "musterbank.example", muster: "MUSTERBANK", bild: base64, quelle: "https://www.musterbank.example/favicon.svg" }] });
  assert.deepEqual(fehler, []);
  assert.equal(plan[0].bild.quelle, "https://www.musterbank.example/favicon.svg");
  assert.equal(plan[0].eintrag.bild, undefined);
  const r = eigenesLogo(plan[0].bild);
  assert.equal(r.ok, true);
  assert.equal(r.quelle, "https://www.musterbank.example/favicon.svg");
  assert.deepEqual([r.breite, r.hoehe], [128, 128]);
  assert.match(eigenesLogo({ base64: Buffer.from("<svg/>").toString("base64"), quelle: "https://a.example/x.svg" }).fehler, /weder PNG noch JPEG/);

  const kaputt = planeLogos({ logos: [], eintraege: [
    { name: "A", domain: "a.example", muster: "A", bild: base64 },
    { name: "B", domain: "b.example", muster: "B", bild: base64, quelle: "http://b.example/x.png" },
    { name: "C", domain: "c.example", muster: "C", quelle: "https://c.example/x.png" },
    { name: "D", domain: "d.example", muster: "D", bild: base64, quelle: "https://d.example/x.png", datei: "data/inbox/d.png" },
    { name: "E", domain: "e.example", muster: "E", datei: "data/inbox/e.png", quelle: "http://e.example" },
  ] });
  assert.ok(kaputt.fehler.some((f) => /eintraege\[3\]\.datei: nur bild oder datei/.test(f)));
  assert.ok(kaputt.fehler.some((f) => /eintraege\[4\]\.quelle/.test(f)));
  assert.ok(kaputt.fehler.some((f) => /eintraege\[0\]\.quelle/.test(f)));
  assert.ok(kaputt.fehler.some((f) => /eintraege\[1\]\.quelle/.test(f)));
  assert.ok(kaputt.fehler.some((f) => /eintraege\[2\]\.bild: fehlt/.test(f)));
});

test("Plan: datei je Eintrag wird mitgefuehrt, leere datei ist ein Fehler", () => {
  const { plan, fehler } = planeLogos({ logos: [], eintraege: [
    { name: "Mit Bild", domain: "bild.example", muster: "BILD", datei: " data/inbox/bild-logo.png " },
    { name: "Ohne Bild", domain: "ohne.example", muster: "OHNE" },
    { name: "Mit Quelle", domain: "quelle.example", muster: "QUELLE", datei: "data/inbox/q.png", quelle: "https://quelle.example/presse/logo.png" },
  ] });
  assert.deepEqual(fehler, []);
  assert.deepEqual(plan[2].bilddatei, { pfad: "data/inbox/q.png", quelle: "https://quelle.example/presse/logo.png" });
  assert.deepEqual(plan[0].bilddatei, { pfad: "data/inbox/bild-logo.png" });
  assert.equal("bilddatei" in plan[1], false);
  const leer = planeLogos({ logos: [], eintraege: [{ name: "X", domain: "x.example", muster: "X", datei: "  " }] });
  assert.match(leer.fehler.join(), /eintraege\[0\]\.datei: leer/);
});

test("Datei: PNG wird verkleinert, JPEG als PNG abgelegt, quelle nennt den Dateinamen", async () => {
  const ordner = await mkdtemp(join(tmpdir(), "logos-datei-"));
  try {
    const png = join(ordner, "beispiel-logo.png");
    await writeFile(png, kodierePng(einfarbig(400, 200, [0, 128, 255, 255])));
    const r = await leseLogoDatei(png);
    assert.equal(r.ok, true);
    assert.equal(r.quelle, "datei:beispiel-logo.png");
    assert.deepEqual([r.breite, r.hoehe, r.quell_breite, r.quell_hoehe], [128, 64, 400, 200]);
    assert.equal(r.hinweis, undefined);

    const jpeg = join(ordner, "briefkopf.jpg");
    await writeFile(jpeg, Buffer.from(JPEG_BLAU, "base64"));
    const j = await leseLogoDatei(jpeg);
    assert.equal(j.ok, true);
    assert.ok(istPng(j.png));
    assert.match(j.hinweis, /Datei hat nur 16x16/);
  } finally {
    await rm(ordner, { recursive: true, force: true });
  }
});

test("Datei: SVG, fehlende, kaputte und zu grosse Dateien werden abgelehnt", async () => {
  const lesenMit = (bytes) => ({ lesen: async () => bytes });
  assert.match((await leseLogoDatei("a.svg", lesenMit(Buffer.from("<svg><script/></svg>")))).fehler, /Bild ist weder PNG noch JPEG/);
  assert.match((await leseLogoDatei("a.png", lesenMit(kodierePng(einfarbig(4, 4, [1, 1, 1, 255])).subarray(0, 40)))).fehler, /PNG nicht lesbar/);
  assert.match((await leseLogoDatei("a.png", lesenMit(Buffer.alloc(11 * 1024 * 1024)))).fehler, /zu gross/);
  const fehlt = await leseLogoDatei(join(tmpdir(), "gibt-es-nicht-logo.png"));
  assert.equal(fehlt.ok, false);
  assert.match(fehlt.fehler, /nicht gefunden/);
  assert.equal(fehlt.quelle, "datei:gibt-es-nicht-logo.png");
});

test("Bericht: haeufigste Gegenparteien ohne Logo, fehlende Dateien, Regelzahlungen, Vorsorge und Konten", () => {
  const bericht = logoBericht({
    logos: LOGOS.slice(0, 1),
    transaktionen: [
      { gegenpartei: "Musterladen 1", buchungsdatum: "2026-01-01" },
      { gegenpartei: "Kiosk Nord", buchungsdatum: "2026-01-02", regelzahlung_id: "RZ-001" },
      { gegenpartei: "kiosk  nord", buchungsdatum: "2026-02-02" },
      { gegenpartei: "Baeckerei", buchungsdatum: "2026-01-03" },
      { gegenpartei: "", buchungsdatum: "2026-01-04" },
    ],
    regelzahlungen: [{ regelzahlung_id: "RZ-001", bezeichnung: "Kiosk", status: "bestaetigt", vorsorge_id: "VS-001" }],
    vorsorge: [{ vorsorge_id: "VS-001", name: "Rente" }],
    konten: [
      { konto_id: "KTO-001", name: "Musterladen Karte", kontotyp: "kreditkarte" },
      { konto_id: "KTO-002", name: "Giro Nord", kontotyp: "giro" },
      { konto_id: "KTO-003", name: "Bargeld", kontotyp: "bar" },
    ],
  }, { top: 1, vorhandeneDateien: new Set() });
  assert.equal(bericht.buchungen_mit_gegenpartei, 4);
  assert.equal(bericht.buchungen_mit_logo, 1);
  assert.equal(bericht.gegenparteien_ohne_logo, 2);
  assert.deepEqual(bericht.haeufigste_ohne_logo, [{ gegenpartei: "Kiosk Nord", buchungen: 2, zuletzt: "2026-02-02" }]);
  assert.deepEqual(bericht.dateien_fehlen, ["LOGO-001 logos/musterladen.example.png"]);
  assert.deepEqual(bericht.regelzahlungen_ohne_logo, ["RZ-001 Kiosk"]);
  assert.deepEqual(bericht.vorsorge_ohne_logo, ["VS-001 Rente"]);
  assert.deepEqual(bericht.konten_ohne_logo, ["KTO-002 Giro Nord"]);
});

// --- Schreiben und Validator -----------------------------------------------------

async function wegwerfBestand() {
  const ordner = await mkdtemp(join(tmpdir(), "logos-test-"));
  await cp(DEMO, ordner, { recursive: true });
  return ordner;
}

test("Schreiben: PNG und Eintrag in die zentrale Bibliothek, Protokoll im Bestand; Bestand bleibt gueltig", async () => {
  const ordner = await wegwerfBestand();
  const bibliothek = join(ordner, "..", `${ordner.split("/").at(-1)}-logos`);
  try {
    const root = pathToFileURL(`${ordner}/`);
    const data = await loadMasterData(root);
    const { plan } = planeLogos({ logos: [], eintraege: [{ name: "Musterladen", domain: "musterladen.example", muster: "MusterladenA|MusterladenB" }, { name: "Fehlt", domain: "fehlt.example", muster: "FEHLT" }] });
    const ergebnisse = [
      { ...plan[0], abruf: await holeLogo("musterladen.example", { holen: async () => pngAntwort(kodierePng(einfarbig(32, 32, [5, 5, 5, 255]))) }) },
      { ...plan[1], abruf: { ok: false, quelle: dienstUrl("fehlt.example"), fehler: "404" } },
    ];
    const r = await schreibeLogos({ root, bibliothek, data, ergebnisse, heute: "2026-10-16", jetzt: new Date("2026-10-16T10:00:00Z") });
    assert.deepEqual(r, { ok: true, anzahl: 1, zuordnungen: 0, zentral: 1, fehler: [] });

    const json = JSON.parse(await readFile(join(bibliothek, "logos.json"), "utf8"));
    assert.deepEqual(json, [{ logo_id: "LOGO-001", name: "Musterladen", gegenpartei_pattern: "MusterladenA|MusterladenB", domain: "musterladen.example", datei: "logos/musterladen.example.png", quelle: dienstUrl("musterladen.example"), abgerufen_am: "2026-10-16" }]);
    assert.equal(dekodierePng(await readFile(join(bibliothek, "musterladen.example.png"))).breite, 32);
    // Der Bestand bekommt weder Eintrag noch Bild, nur das Protokoll.
    assert.deepEqual(JSON.parse(await readFile(join(ordner, "logos.json"), "utf8")), []);
    await assert.rejects(stat(join(ordner, "logos")));
    const protokoll = (await readFile(join(ordner, "agent_log.jsonl"), "utf8")).trim().split("\n").map((z) => JSON.parse(z)).at(-1);
    assert.equal(protokoll.anlass, "logos");
    assert.deepEqual(protokoll.betroffene_ids, ["LOGO-001"]);
    assert.deepEqual(protokoll.fehlgeschlagen, ["fehlt.example"]);
    await assert.rejects(stat(join(bibliothek, "fehlt.example.png")));

    // Gleiche Domain spaeter: Eintrag aktualisiert, Id bleibt; neue Domain: naechste Id.
    const zwei = planeLogos({ logos: json, eintraege: [{ name: "Musterladen", domain: "musterladen.example", muster: "MUSTERLADEN" }, { name: "Musterpraxis", domain: "musterpraxis.example", muster: "MUSTERPRAXIS" }] }).plan;
    const bild = await holeLogo("x.example", { holen: async () => pngAntwort(kodierePng(einfarbig(40, 40, [1, 2, 3, 255]))) });
    const r2 = await schreibeLogos({ root, bibliothek, data: await loadMasterData(root), ergebnisse: zwei.map((p) => ({ ...p, abruf: bild })), heute: "2026-10-17", jetzt: new Date() });
    assert.equal(r2.ok, true);
    assert.deepEqual(JSON.parse(await readFile(join(bibliothek, "logos.json"), "utf8")).map((l) => `${l.logo_id} ${l.domain} ${l.gegenpartei_pattern}`), [
      "LOGO-001 musterladen.example MUSTERLADEN",
      "LOGO-002 musterpraxis.example MUSTERPRAXIS",
    ]);
  } finally {
    await rm(ordner, { recursive: true, force: true });
    await rm(bibliothek, { recursive: true, force: true });
  }
});

test("Zuordnungen: Zusatzmuster, Ausblendung und Entfernen im Bestand", () => {
  const { plan, fehler } = planeZuordnungen([
    { domain: "https://www.Musterladen.example", muster: "ML FILIALE" },
    { domain: "beispiel-vers.example", ausblenden: true },
    { domain: "alt.example", entfernen: true },
  ]);
  assert.deepEqual(fehler, []);
  assert.deepEqual(plan, [
    { aktion: "zusatzmuster", domain: "musterladen.example", muster: "ML FILIALE" },
    { aktion: "ausblendung", domain: "beispiel-vers.example" },
    { aktion: "entfernen", domain: "alt.example" },
  ]);
  const ungueltig = planeZuordnungen([
    { domain: "x", muster: "A" },
    { domain: "a.example", muster: "A", ausblenden: true },
    { domain: "b.example", ausblenden: false },
    { domain: "c.example", muster: "A|" },
    { domain: "d.example", muster: "D" },
    { domain: "d.example", entfernen: true },
  ]);
  assert.deepEqual(ungueltig.plan, []);
  assert.equal(ungueltig.fehler.length, 5, ungueltig.fehler.join("\n"));

  const bestand = [LOGOS[2], { domain: "alt.example", gegenpartei_pattern: "ALT" }, { domain: "alt.example", ausblenden: true }, { domain: "musterladen.example", gegenpartei_pattern: "ML" }];
  const r = wendeZuordnungenAn(bestand, plan);
  assert.deepEqual(r.logos, [LOGOS[2], { domain: "musterladen.example", gegenpartei_pattern: "ML FILIALE" }, { domain: "beispiel-vers.example", ausblenden: true }]);
  assert.deepEqual(r.aenderungen.map((a) => a.ergebnis), ["geaendert", "geaendert", "geaendert"]);
  const nochmal = wendeZuordnungenAn(r.logos, plan);
  assert.deepEqual(nochmal.logos, r.logos);
  assert.deepEqual(nochmal.aenderungen.map((a) => a.ergebnis), ["unveraendert", "unveraendert", "unveraendert"]);
});

test("Rechte: zentrale Eintraege nur Betrieb oder Admin", async () => {
  const daten = await mkdtemp(join(tmpdir(), "logos-recht-"));
  try {
    await mkdir(join(daten, "zugang"));
    await writeFile(join(daten, "zugang", "zugang.json"), JSON.stringify({ format: 1, benutzer: [
      { name: "chef", anzeigename: "Chef", admin: true, rechte: { "MND-001": "schreiben" } },
      { name: "gast", anzeigename: "Gast", admin: false, rechte: { "MND-001": "schreiben" } },
    ] }));
    await writeFile(join(daten, "zugang", "mandanten.json"), JSON.stringify({ format: 1, mandanten: [{ id: "MND-001", name: "Haushalt", angelegt: "2026-12-07" }] }));
    const env = { FINANZEN_DATEN: daten };
    assert.deepEqual(await bibliotheksRecht(env), { ok: true });
    assert.deepEqual(await bibliotheksRecht({ ...env, FINANZEN_ZUGANGSWEG: "betrieb" }), { ok: true });
    assert.deepEqual(await bibliotheksRecht({ ...env, FINANZEN_ZUGANGSWEG: "mcp-ssh", FINANZEN_BENUTZER: "chef" }), { ok: true });
    const gast = await bibliotheksRecht({ ...env, FINANZEN_ZUGANGSWEG: "mcp-ssh", FINANZEN_BENUTZER: "gast" });
    assert.equal(gast.ok, false);
    assert.match(gast.grund, /gast ist kein Admin/);
    assert.equal((await bibliotheksRecht({ FINANZEN_DATEN: join(daten, "fehlt"), FINANZEN_ZUGANGSWEG: "mcp-ssh", FINANZEN_BENUTZER: "chef" })).ok, false);
  } finally {
    await rm(daten, { recursive: true, force: true });
  }
});

test("Validator: Datei passt zur Domain, Domain eindeutig, kein leerer Musterteil", () => {
  const basis = LOGOS[0];
  const fehler = (logos) => validateMasterData({ personen: [], konten: [], kategorien: [], transaktionen: [], transfers: [], regelzahlungen: [], logos }).errors.filter((f) => f.startsWith("logos"));
  assert.deepEqual(fehler([basis]), []);
  assert.match(fehler([{ ...basis, datei: "logos/anders.example.png" }]).join(), /muss logos\/musterladen\.example\.png sein/);
  assert.match(fehler([basis, { ...basis, logo_id: "LOGO-002" }]).join(), /doppelt/);
  assert.match(fehler([{ ...basis, gegenpartei_pattern: "A|" }]).join(), /leerer Musterteil/);
  assert.match(fehler([{ ...basis, datei: "logos/../x.png" }]).join(), /datei: (Format ungueltig|muss)/);
  assert.match(fehler([{ ...basis, quelle: "http://unsicher" }]).join(), /quelle: Format ungueltig/);
  assert.deepEqual(fehler([{ ...basis, quelle: "datei:beispiel-logo.png" }]), []);
  assert.match(fehler([{ ...basis, quelle: "datei:../x.png" }]).join(), /quelle: Format ungueltig/);
  assert.match(fehler([{ ...basis, quelle: "datei:" }]).join(), /quelle: Format ungueltig/);
  assert.match(fehler([{ ...basis, farbe: "rot" }]).join(), /unbekanntes Feld/);
});

test("Validator: Abweichungen des Mandanten (Zusatzmuster, Ausblendung) und Warnungen", () => {
  const leer = { personen: [], konten: [], kategorien: [], transaktionen: [], transfers: [], regelzahlungen: [] };
  const pruefe = (logos, optionen) => validateMasterData({ ...leer, logos }, optionen);
  const fehler = (logos) => pruefe(logos).errors.filter((f) => f.startsWith("logos"));
  const zusatz = { domain: "musterladen.example", gegenpartei_pattern: "ML FILIALE" };
  const aus = { domain: "beispiel-vers.example", ausblenden: true };
  assert.deepEqual(fehler([zusatz, aus]), []);
  assert.match(fehler([{ domain: "musterladen.example" }]).join(), /gegenpartei_pattern: Pflichtfeld fehlt/);
  assert.match(fehler([{ gegenpartei_pattern: "X" }]).join(), /domain: Pflichtfeld fehlt/);
  assert.match(fehler([{ ...aus, ausblenden: false }]).join(), /ausblenden: Wert nicht erlaubt/);
  assert.match(fehler([{ ...aus, gegenpartei_pattern: "X" }]).join(), /gehoert nicht zu einer Abweichung/);
  assert.match(fehler([{ ...zusatz, name: "Musterladen" }]).join(), /name: gehoert nicht zu einer Abweichung/);
  assert.match(fehler([zusatz, { ...zusatz, gegenpartei_pattern: "Y" }]).join(), /zusatzmuster fuer musterladen\.example doppelt/);
  assert.match(fehler([{ ...zusatz, gegenpartei_pattern: "|A" }]).join(), /leerer Musterteil/);
  assert.match(fehler([{ ...LOGOS[0], ausblenden: true }]).join(), /ausblenden: passt nicht/);
  // Ohne Bibliothek keine Warnungen; mit ihr: unbekannte Domain, alte Vollform.
  assert.deepEqual(pruefe([zusatz, LOGOS[1]]).warnungen, []);
  const r = pruefe([zusatz, { domain: "fremd.example", ausblenden: true }, LOGOS[1]], { logoBibliothek: [LOGOS[0]] });
  assert.equal(r.valid, true);
  assert.deepEqual(r.warnungen.map((w) => w.code), ["logo-domain-unbekannt", "logo-vollform"]);
  assert.match(r.warnungen[0].meldung, /fremd\.example steht nicht in der zentralen Logo-Bibliothek/);
});

test("Validator: zentrale Bibliothek nur in Vollform, Domain und Id eindeutig", async () => {
  const { validateLogoBibliothek } = await import("../app/tools/validate-core.mjs");
  assert.deepEqual(validateLogoBibliothek(LOGOS).errors, []);
  assert.match(validateLogoBibliothek([{ domain: "a.example", gegenpartei_pattern: "A" }]).errors.join(), /logo_id: Pflichtfeld fehlt/);
  assert.match(validateLogoBibliothek([LOGOS[0], { ...LOGOS[1], logo_id: "LOGO-001" }]).errors.join(), /LOGO-001 doppelt/);
  assert.match(validateLogoBibliothek([LOGOS[0], { ...LOGOS[1], domain: LOGOS[0].domain, datei: LOGOS[0].datei }]).errors.join(), /domain: musterladen\.example doppelt/);
  assert.match(validateLogoBibliothek([{ ...LOGOS[0], ausblenden: true }]).errors.join(), /unbekanntes Feld/);
  assert.match(validateLogoBibliothek({}).errors.join(), /muss eine Liste sein/);
});

// --- CLI ---------------------------------------------------------------------

// Die CLI schreibt zentrale Logos an den Datenort: in Tests immer ein eigener.
function cli(args, env = {}) {
  return new Promise((resolve) => {
    execFile(process.execPath, [LOGOS_CLI, ...args], { env: { ...process.env, FINANZEN_MANDANT: "", FINANZEN_ZUGANGSWEG: "", FINANZEN_BENUTZER: "", ...env } }, (error, stdout, stderr) => resolve({ code: error ? error.code : 0, stdout, stderr }));
  });
}

test("CLI: ohne Datenbestand Abbruch, Bericht schreibt nichts, ungueltiger Plan ruft nichts ab", async () => {
  assert.equal((await cli([])).code, 2);
  const ordner = await wegwerfBestand();
  const daten = await mkdtemp(join(tmpdir(), "logos-datenort-"));
  try {
    const bericht = await cli([ordner, "--top", "3"], { FINANZEN_DATEN: daten });
    assert.equal(bericht.code, 0, bericht.stderr);
    const json = JSON.parse(bericht.stdout.slice(0, bericht.stdout.lastIndexOf("}") + 1));
    assert.equal(json.logos, 0);
    assert.equal(json.haeufigste_ohne_logo.length, 3);
    assert.match(bericht.stdout, /nichts geschrieben/);
    assert.equal(json.zentrale_eintraege, 0);
    const plan = await cli([ordner, "--domain", "nicht gueltig", "--name", "X", "--muster", "X", "--schreiben"], { FINANZEN_DATEN: daten });
    assert.equal(plan.code, 2);
    assert.match(plan.stderr, /keine gueltige Domain/);
    await assert.rejects(stat(join(ordner, "logos")));
    await assert.rejects(stat(join(daten, "logos")));
  } finally {
    await rm(ordner, { recursive: true, force: true });
    await rm(daten, { recursive: true, force: true });
  }
});

test("CLI: --datei uebernimmt das Bild ohne Logodienst und schreibt quelle datei:<name>", async () => {
  const ordner = await wegwerfBestand();
  const daten = await mkdtemp(join(tmpdir(), "logos-datenort-"));
  const cli2 = (args, env = {}) => cli(args, { FINANZEN_DATEN: daten, ...env });
  try {
    const bild = join(ordner, "inbox-beispiel-logo.png");
    await writeFile(bild, kodierePng(einfarbig(300, 300, [20, 40, 60, 255])));
    const args = [ordner, "--domain", "musterladen.example", "--name", "Musterladen", "--muster", "MUSTERLADEN", "--datei", bild];
    const vorschau = await cli2(args);
    assert.equal(vorschau.code, 0, vorschau.stderr);
    assert.match(vorschau.stdout, /"quelle": "datei:inbox-beispiel-logo.png"/);
    assert.match(vorschau.stdout, /"pixel": "128x128"/);
    await assert.rejects(stat(join(daten, "logos")));

    // Ein Benutzer ohne Admin-Recht wird abgewiesen, schon in der Vorschau.
    const gast = await cli2(args, { FINANZEN_ZUGANGSWEG: "mcp-ssh", FINANZEN_BENUTZER: "gast" });
    assert.equal(gast.code, 2);
    assert.match(gast.stderr, /Abgewiesen: zentrale Logo-Eintraege schreibt nur ein Admin oder der Betrieb/);

    const lauf = await cli2([...args, "--schreiben"]);
    assert.equal(lauf.code, 0, lauf.stderr);
    const json = JSON.parse(await readFile(join(daten, "logos", "logos.json"), "utf8"));
    assert.equal(json[0].quelle, "datei:inbox-beispiel-logo.png");
    assert.equal(dekodierePng(await readFile(join(daten, "logos", "musterladen.example.png"))).breite, 128);
    assert.deepEqual(JSON.parse(await readFile(join(ordner, "logos.json"), "utf8")), []);
    const protokoll = (await readFile(join(ordner, "agent_log.jsonl"), "utf8")).trim().split("\n").map((z) => JSON.parse(z)).at(-1);
    assert.deepEqual(protokoll.aus_datei, ["musterladen.example"]);
    assert.equal(validateMasterData(await loadMasterData(pathToFileURL(`${ordner}/`))).valid, true);

    const svg = join(ordner, "logo.svg");
    await writeFile(svg, "<svg xmlns='http://www.w3.org/2000/svg'/>");
    const abgelehnt = await cli2([ordner, "--domain", "svg.example", "--name", "Svg", "--muster", "SVG", "--datei", svg, "--schreiben"]);
    assert.equal(abgelehnt.code, 1);
    assert.match(abgelehnt.stdout, /weder PNG noch JPEG/);
    await assert.rejects(stat(join(daten, "logos", "svg.example.png")));
    assert.equal((await cli2([ordner, "--plan", "x.json", "--datei", svg])).code, 2);

    // Zuordnung im Bestand: Zusatzmuster, dann Bericht gegen die wirksame Liste.
    const zuordnen = await cli2([ordner, "--domain", "musterladen.example", "--muster", "ML MARKT|MUSTERLADEN NORD", "--zuordnen", "--schreiben"]);
    assert.equal(zuordnen.code, 0, zuordnen.stderr);
    assert.deepEqual(JSON.parse(await readFile(join(ordner, "logos.json"), "utf8")), [{ domain: "musterladen.example", gegenpartei_pattern: "ML MARKT|MUSTERLADEN NORD" }]);
    const fremd = await cli2([ordner, "--domain", "fremd.example", "--ausblenden"]);
    assert.equal(fremd.code, 0, fremd.stderr);
    assert.match(fremd.stdout, /fremd\.example steht nicht in der zentralen Logo-Bibliothek/);
    const bericht = JSON.parse((await cli2([ordner])).stdout.split("\n\nBericht")[0]);
    assert.equal(bericht.zentrale_eintraege, 1);
    assert.deepEqual(bericht.abweichungen, { zusatzmuster: 1, ausblendungen: 0, vollform_alt: 0 });
  } finally {
    await rm(ordner, { recursive: true, force: true });
    await rm(daten, { recursive: true, force: true });
  }
});

test("CLI ohne Bibliotheksrecht: Bericht und Zuordnung verraten nichts ueber fremde Logos", async () => {
  const ordner = await wegwerfBestand();
  const daten = await mkdtemp(join(tmpdir(), "logos-datenort-"));
  try {
    // Zentral: ein Logo, das dieser Bestand nutzt, und eines, das er nicht nutzt.
    const gegenpartei = (await loadMasterData(pathToFileURL(`${ordner}/`))).transaktionen.find((t) => t.gegenpartei)?.gegenpartei;
    assert.ok(gegenpartei);
    const eintrag = (domain, muster, id) => ({ logo_id: id, name: domain, gegenpartei_pattern: muster, domain, datei: `logos/${domain}.png`, quelle: "https://x.example", abgerufen_am: "2026-12-07" });
    await mkdir(join(daten, "logos"), { recursive: true });
    await writeFile(join(daten, "logos", "logos.json"), JSON.stringify([eintrag("genutzt.example", gegenpartei, "LOGO-001"), eintrag("musterpraxis.example", "MUSTERPRAXIS ZZQ", "LOGO-002")]));
    await mkdir(join(daten, "zugang"));
    await writeFile(join(daten, "zugang", "zugang.json"), JSON.stringify({ format: 1, benutzer: [
      { name: "chef", anzeigename: "Chef", admin: true, rechte: {} },
      { name: "gast", anzeigename: "Gast", admin: false, rechte: { "MND-001": "schreiben" } },
    ] }));
    await writeFile(join(daten, "zugang", "mandanten.json"), JSON.stringify({ format: 1, mandanten: [{ id: "MND-001", name: "Haushalt", angelegt: "2026-12-07" }] }));
    const gast = (args) => cli([ordner, ...args], { FINANZEN_DATEN: daten, FINANZEN_ZUGANGSWEG: "mcp-ssh", FINANZEN_BENUTZER: "gast" });

    const bericht = await gast([]);
    assert.equal(bericht.code, 0, bericht.stderr);
    const json = JSON.parse(bericht.stdout.split("\n\nBericht")[0]);
    assert.equal(json.zentrale_eintraege, undefined);
    assert.equal(json.logos, 1);
    assert.doesNotMatch(bericht.stdout, /musterpraxis/);

    // Zentral vorhanden, aber hier ungenutzt, und gar nicht vorhanden: dieselbe Meldung, keine Zahl.
    const ungenutzt = await gast(["--domain", "musterpraxis.example", "--muster", "PRAXIS NORD", "--zuordnen"]);
    const unbekannt = await gast(["--domain", "gibtsnicht.example", "--muster", "PRAXIS NORD", "--zuordnen"]);
    for (const r of [ungenutzt, unbekannt]) {
      assert.equal(r.code, 2);
      assert.equal(r.stdout, "");
      // Die Zeile "Fingerabdruck: ..." betrifft den eigenen Bestand.
      assert.doesNotMatch(r.stderr.replace(/^Fingerabdruck: .*\n/m, ""), /\d/);
      assert.doesNotMatch(r.stderr, /Bibliothek/);
    }
    assert.equal(ungenutzt.stderr.replace("musterpraxis.example", "D"), unbekannt.stderr.replace("gibtsnicht.example", "D"));
    assert.match(ungenutzt.stderr, /Zuordnung nur auf Logos moeglich, die in deinem Mandanten schon angezeigt werden oder die ein Admin freigibt/);
    assert.equal((await gast(["--domain", "musterpraxis.example", "--ausblenden"])).stderr.replace("musterpraxis.example", "D"), (await gast(["--domain", "gibtsnicht.example", "--ausblenden"])).stderr.replace("gibtsnicht.example", "D"));

    // Genutzte Domain: Zusatzmuster und Ausblendung gehen; Entfernen immer.
    const ok = await gast(["--domain", "genutzt.example", "--muster", "GENUTZT FILIALE", "--zuordnen"]);
    assert.equal(ok.code, 0, ok.stderr);
    assert.doesNotMatch(ok.stdout, /hinweise/);
    assert.equal((await gast(["--domain", "gibtsnicht.example", "--entfernen"])).code, 0);

    // Mit Bibliotheksrecht (Admin): Gesamtzahl und Zuordnung auf ein ungenutztes Logo.
    const admin = (args) => cli([ordner, ...args], { FINANZEN_DATEN: daten, FINANZEN_ZUGANGSWEG: "mcp-ssh", FINANZEN_BENUTZER: "chef" });
    assert.equal(JSON.parse((await admin([])).stdout.split("\n\nBericht")[0]).zentrale_eintraege, 2);
    assert.equal((await admin(["--domain", "musterpraxis.example", "--muster", "PRAXIS NORD", "--zuordnen"])).code, 0);
  } finally {
    await rm(ordner, { recursive: true, force: true });
    await rm(daten, { recursive: true, force: true });
  }
});

test("CLI: die Demo nutzt keine zentrale Bibliothek", async () => {
  const r = await cli(["data/demo", "--domain", "musterladen.example", "--muster", "X", "--zuordnen"]);
  assert.equal(r.code, 2);
  assert.match(r.stderr, /Demo nutzt keine zentrale Logo-Bibliothek/);
  assert.equal(istDemoBestand(DEMO), true);
  assert.equal(istDemoBestand(tmpdir()), false);
});

test("Schreiben: ein schon vorher vorhandener Validatorfehler macht den Lauf nicht ungueltig", async () => {
  const ordner = await wegwerfBestand();
  try {
    const kontenPfad = join(ordner, "konten.json");
    const konten = JSON.parse(await readFile(kontenPfad, "utf8"));
    konten.at(-1).kontotyp = "quatsch";
    await writeFile(kontenPfad, JSON.stringify(konten, null, 2));
    const root = pathToFileURL(`${ordner}/`);
    const data = await loadMasterData(root);
    const { plan } = planeLogos({ logos: data.logos, eintraege: [{ name: "Musterladen", domain: "musterladen.example", muster: "MusterladenA" }] });
    const ergebnisse = [{ ...plan[0], abruf: await holeLogo("musterladen.example", { holen: async () => pngAntwort(kodierePng(einfarbig(32, 32, [5, 5, 5, 255]))) }) }];
    const bibliothek = join(ordner, "zentral");
    const r = await schreibeLogos({ root, bibliothek, data, ergebnisse, heute: "2026-10-16", jetzt: new Date("2026-10-16T10:00:00Z") });
    assert.deepEqual(r, { ok: true, anzahl: 1, zuordnungen: 0, zentral: 1, fehler: [] });
  } finally {
    await rm(ordner, { recursive: true, force: true });
  }
});

test("Grunddaten: geerbte Logos als Domain, ein Vertrag erbt wie mit Buchungen das haeufigste", async () => {
  const { logoVerzeichnis } = await import("../app/logos.mjs");
  const { grunddatenAus } = await import("../app/stand.mjs");
  const logos = [
    { logo_id: "LOGO-001", name: "Alpha", gegenpartei_pattern: "Alpha Versicherung", domain: "alpha.example", datei: "logos/alpha.example.png" },
    { logo_id: "LOGO-002", name: "Beta", gegenpartei_pattern: "Beta Versicherung", domain: "beta.example", datei: "logos/beta.example.png" },
  ];
  const regelzahlungen = ["RZ-1", "RZ-2", "RZ-3"].map((id) => ({ regelzahlung_id: id, bezeichnung: `Beitrag ${id}`, vorsorge_id: "VS-1" }));
  regelzahlungen.push({ regelzahlung_id: "RZ-4", bezeichnung: "Ohne Buchung" });
  const gp = { "RZ-1": "Beta Versicherung", "RZ-2": "Alpha Versicherung", "RZ-3": "Alpha Versicherung" };
  const transaktionen = Object.entries(gp).map(([rz, g], i) => ({ transaktion_id: `T${i}`, regelzahlung_id: rz, gegenpartei: g }));
  const vs = { vorsorge_id: "VS-1", name: "Vertrag" };
  const vorher = logoVerzeichnis({ logos, transaktionen, regelzahlungen });
  const { daten } = JSON.parse(JSON.stringify(grunddatenAus({ format: 1, stand: "s", validierung: {}, daten: { logos, transaktionen, regelzahlungen } })));
  assert.deepEqual(daten.regelzahlung_logos, { "RZ-1": "beta.example", "RZ-2": "alpha.example", "RZ-3": "alpha.example", "RZ-4": null });
  const nachher = logoVerzeichnis({ logos: daten.logos, regelzahlungen: daten.regelzahlungen, regelzahlungLogos: daten.regelzahlung_logos });
  assert.equal(nachher.fuerVorsorge(vs)?.domain, vorher.fuerVorsorge(vs)?.domain);
  assert.equal(nachher.fuerVorsorge(vs)?.domain, "alpha.example");
  for (const rz of regelzahlungen) assert.equal(nachher.fuerRegelzahlung(rz)?.domain ?? null, vorher.fuerRegelzahlung(rz)?.domain ?? null, rz.regelzahlung_id);
});

test("Auslieferung: nur domain, name, datei und die treffenden Musterteile", async () => {
  const { ausgelieferteLogos } = await import("../app/logos.mjs");
  const daten = { transaktionen: [{ gegenpartei: "ML Reisen Buchung" }], konten: [{ name: "Beispiel Vers Konto" }] };
  assert.deepEqual(ausgelieferteLogos(LOGOS, daten), [
    { domain: "ml-reisen.example", name: "Musterladen Reisen", datei: "logos/ml-reisen.example.png", gegenpartei_pattern: "ML REISEN" },
    { domain: "beispiel-vers.example", name: "Beispiel Versicherung", datei: "logos/beispiel-vers.example.png", gegenpartei_pattern: "BEISPIEL VERS" },
  ]);
  // Die Auswahl bleibt dieselbe wie mit den vollen Mustern.
  for (const text of ["ML Reisen Buchung", "Beispiel Vers Konto"]) {
    assert.equal(logoFuerText(ausgelieferteLogos(LOGOS, daten), text)?.domain, logoFuerText(LOGOS, text)?.domain, text);
  }
});
