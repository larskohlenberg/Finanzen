// Ablauftests im echten Browser (ADR 0038, Playwright): Filter -> Drilldown, Fokus,
// Demo/Echt-Wechsel, Sitzungssperre und Abmelden. Der App-Server laeuft im
// Testprozess; "Echt" ist eine Kopie der Demodaten, "Demo" die
// versionierten Demodaten. Ohne lokales Chrome oder Playwright werden die Tests uebersprungen,
// in der CI (CI=true) schlagen sie fehl.
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { after, before, describe, test } from "node:test";
import { createAppServer } from "../app/server.mjs";
import { legeDatenortAn } from "./hilfe-datenort.mjs";
import { browserFehlt, starteBrowser } from "./hilfe-browser.mjs";

const fehlt = await browserFehlt();

const appDir = fileURLToPath(new URL("../app", import.meta.url));
// "Echt" ist im Test eine Kopie der Demodaten (vollstaendiger Bestand).

describe("Ablaeufe im Browser", { skip: fehlt ?? false, timeout: 120000 }, () => {
  let server;
  let browser;
  let seite;
  let basis;
  let tmp;

  before(async () => {
    tmp = await legeDatenortAn({ mandanten: ["MND-001", "MND-002"] });
    server = createAppServer({
      appDir, env: tmp.env, lokal: true,
      log: () => {},
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    basis = `http://127.0.0.1:${server.address().port}`;
    browser = await starteBrowser();
    seite = browser.seite;
  });

  after(async () => {
    await browser?.beende();
    await new Promise((resolve) => server?.close(resolve) ?? resolve());
    await tmp?.aufraeumen();
  });

  // App im gewuenschten Modus frisch laden und warten, bis gezeichnet ist.
  async function oeffne(hash = "#/uebersicht", modus = "demo") {
    const praefix = modus === "demo" ? "demo" : "m/MND-001";
    await seite.geheZu(`${basis}/${praefix}/?laden=${Date.now()}${hash}`);
    await seite.warteAuf(`document.querySelector("#app .page-title")`, { text: "App gezeichnet" });
  }

  const chips = () => seite.werte(`[...document.querySelectorAll(".filter-chip")].map((c) => c.textContent.replace(/\\s+/g, " ").trim())`);

  test("Uebersicht -> Kategorie: Buchungen mit gleichem Zeitraum, Filter in URL und als Chips", async () => {
    await oeffne();
    await seite.klicke(`[data-action="kategorie-transactions"][data-kategorie]`);
    await seite.warteAuf(`location.hash.startsWith("#/transaktionen?")`);
    const hash = await seite.werte("location.hash");
    assert.match(hash, /kategorie=KAT-/);
    assert.match(hash, /zeit=range&von=\d{4}-\d{2}-\d{2}&bis=\d{4}-\d{2}-\d{2}/);
    await seite.warteAuf(`document.querySelectorAll(".transaction-row").length > 0`, { text: "Buchungen da" });
    const liste = await chips();
    assert.ok(liste.some((c) => c.startsWith("Kategorie:")), liste.join(" | "));
    assert.ok(liste.some((c) => c.startsWith("Zeitraum:")), liste.join(" | "));
    assert.equal(await seite.werte("document.title"), "Transaktionen · Finanzmodell");

    // Chip entfernen: Filter weg, URL ersetzt (kein neuer Verlaufseintrag).
    const laenge = await seite.werte("history.length");
    await seite.klicke(`.filter-chip-clear[data-filter-name="category"]`);
    await seite.warteAuf(`!location.hash.includes("kategorie=")`);
    assert.equal(await seite.werte("history.length"), laenge);
  });

  test("Sprung aus der Kopfzeile setzt alle Filter zurueck (F20), Detail ist ein neuer Verlaufseintrag", async () => {
    await oeffne("#/transaktionen?herkunft=agent");
    await seite.klicke(`input[data-filter="search"]`);
    await seite.tippe("xyz");
    await seite.warteAuf(`document.querySelector('input[data-filter="search"]').value === "xyz"`);
    // Gleich klicken, waehrend die entprellte Suche noch aussteht: der Klick
    // darf nicht verloren gehen.
    await seite.klicke(`[data-action="filter-open-category"]`);
    await seite.warteAuf(`location.hash === "#/transaktionen?status=offen"`);
    assert.deepEqual(await chips(), ["Status: Kategorie offen"]);
    assert.equal(await seite.werte(`document.querySelector('input[data-filter="search"]').value`), "");

    // Erst wenn die Liste zum neuen Filter da ist (nicht mehr die alte, veraltete).
    await seite.warteAuf(`document.querySelector('section.panel[aria-busy="false"] [data-action="select-transaction"]')`, { text: "Liste zum Filter geladen" });
    await seite.klicke(`[data-action="select-transaction"]`);
    await seite.warteAuf(`document.querySelector(".detail-panel")`, { text: "Detail offen" });
    assert.match(await seite.werte("location.hash"), /^#\/transaktionen\/[^?]+\?status=offen$/);
    await seite.werte("history.back(); true");
    await seite.warteAuf(`location.hash === "#/transaktionen?status=offen" && !document.querySelector(".detail-panel")`, { text: "Zurueck schliesst das Detail" });
  });

  test("Fokus: Tippen in die Suche behaelt Fokus und Text, Esc im Einstellungsmenue fuehrt zum Zahnrad", async () => {
    await oeffne("#/transaktionen");
    await seite.klicke(`input[data-filter="search"]`);
    await seite.tippe("Miete");
    await seite.warteAuf(`document.querySelector(".filter-result-sum strong")`);
    await new Promise((r) => setTimeout(r, 600));
    assert.deepEqual(await seite.werte(`({ filter: document.activeElement?.dataset.filter, wert: document.activeElement?.value })`), { filter: "search", wert: "Miete" });

    await seite.klicke(`[data-action="toggle-settings-menu"]`);
    await seite.warteAuf(`document.querySelector(".settings-menu")`);
    await seite.page.keyboard.press("Escape");
    await seite.warteAuf(`!document.querySelector(".settings-menu")`);
    assert.equal(await seite.werte(`document.activeElement?.classList.contains("settings-toggle")`), true);
  });

  test("Fokus: Seitenwechsel ueber die Navigation setzt ihn auf die Ueberschrift; Buchungszeile per Tastatur oeffnen", async () => {
    await oeffne("#/uebersicht");
    await seite.klicke(`.sidebar [data-view="transactions"]`);
    await seite.warteAuf(`document.activeElement?.matches("main h1.page-title") && document.activeElement.textContent.includes("Transaktionen")`, { text: "Fokus auf der Ueberschrift" });
    await seite.warteAuf(`document.querySelector("section.panel[aria-busy='false'] a.zeilen-link[data-action='select-transaction']")`, { text: "Liste geladen" });
    await seite.werte(`document.querySelector("section.panel[aria-busy='false'] a.zeilen-link[data-action='select-transaction']").focus(); true`);
    await seite.page.keyboard.press("Enter");
    await seite.warteAuf(`document.querySelector(".detail-panel") && location.hash.startsWith("#/transaktionen/TXN-")`, { text: "Detail per Enter" });
  });

  test("Schnellsuche: Suchleiste steht in der Kopfzeile, Strg+K springt hinein, Enter oeffnet das Objekt", async () => {
    await oeffne("#/uebersicht");
    assert.equal(await seite.werte(`Boolean(document.querySelector(".topbar #schnellsuche-eingabe")) && !document.querySelector("[role='dialog']")`), true, "Suchfeld sichtbar, kein Dialog");
    await seite.page.keyboard.press("Control+k");
    await seite.warteAuf(`document.activeElement?.id === "schnellsuche-eingabe"`, { text: "Suchfeld fokussiert" });
    await seite.tippe("KTO-001");
    await seite.warteAuf(`document.querySelector("#suchtreffer li.aktiv")`);
    await seite.page.keyboard.press("Enter");
    await seite.warteAuf(`location.hash === "#/vermoegen/konten/KTO-001" && !document.querySelector("#suchtreffer")`, { text: "Konto geoeffnet" });
    assert.equal(await seite.werte(`document.getElementById("schnellsuche-eingabe").value`), "", "Suchtext nach dem Sprung leer");
  });

  test("Schnellsuche: Esc schliesst die Trefferliste, Klick daneben ebenso", async () => {
    await oeffne("#/uebersicht");
    await seite.klicke("#schnellsuche-eingabe");
    await seite.tippe("KTO");
    await seite.warteAuf(`document.querySelector("#suchtreffer li")`, { text: "Treffer da" });
    await seite.page.keyboard.press("Escape");
    await seite.warteAuf(`!document.querySelector("#suchtreffer") && document.getElementById("schnellsuche-eingabe").value === ""`, { text: "Esc leert und schliesst" });
    await seite.tippe("KTO");
    await seite.warteAuf(`document.querySelector("#suchtreffer li")`, { text: "Treffer wieder da" });
    await seite.klicke("main h1.page-title");
    await seite.warteAuf(`!document.querySelector("#suchtreffer")`, { text: "Klick daneben schliesst" });
  });

  test("Demo/Echt-Wechsel: neu geladen, anderer Bestand, Auswahl des alten Bestands faellt weg", async () => {
    await oeffne("#/transaktionen?status=offen");
    assert.equal(await seite.werte(`Boolean(document.querySelector(".chip.demo"))`), true);
    await seite.klicke(`[data-action="toggle-settings-menu"]`);
    await seite.klicke(`[data-action="set-setting"][data-setting="data-mode"][data-value="live"]`);
    await seite.warteAuf(`location.pathname === "/m/MND-001/" && document.querySelector("#app .page-title") && !document.querySelector(".chip.demo")`, { text: "Echtbestand geladen" });
    const abrufe = await seite.werte(`performance.getEntriesByType("resource").map((e) => e.name).filter((n) => n.includes("/api/v1/grunddaten"))`);
    assert.ok(abrufe.length > 0 && abrufe.every((n) => new URL(n).pathname.startsWith("/m/MND-001/")), abrufe.join(" "));
  });

  test("Mandantenwechsel behaelt die Vermoegensseite und zeigt den neuen Namen", async () => {
    await oeffne("#/vermoegen", "live");
    await seite.page.locator('.sidebar select[data-setting="mandant"]').selectOption("MND-002");
    await seite.warteAuf(`location.pathname === "/m/MND-002/" && location.hash.startsWith("#/vermoegen") && document.querySelector('.sidebar select[data-setting="mandant"]')?.value === "MND-002"`);
  });

  test("Verwaltung setzt das Recht und zeigt das Ereignis", async (t) => {
    const datenort = await legeDatenortAn({ mandanten: ["MND-001", "MND-002"], zugang: { benutzer: [
      { name: "verwalter", anzeigename: "Verwaltung", admin: true, rechte: {} },
      { name: "eltern", anzeigename: "Eltern", admin: false, rechte: { "MND-002": "lesen" } },
    ] } });
    t.after(() => datenort.aufraeumen());
    const verwaltung = createAppServer({ appDir, env: datenort.env, proxyIp: "127.0.0.1", log: () => {} });
    await new Promise((resolve) => verwaltung.listen(0, "127.0.0.1", resolve));
    t.after(() => new Promise((resolve) => verwaltung.close(resolve)));
    const kontext = seite.page.context();
    await kontext.setExtraHTTPHeaders({ "Remote-User": "verwalter" });
    t.after(() => kontext.setExtraHTTPHeaders({}));
    await seite.geheZu(`http://127.0.0.1:${verwaltung.address().port}/admin/`);
    // Mandant MND-002 oeffnen und dort das Recht von eltern auf schreiben setzen.
    await seite.page.locator('[data-admin-oeffne="mandant"][data-admin-id="MND-002"]').click();
    await seite.warteAuf('location.hash === "#/admin?mandant=MND-002"');
    const fach = seite.page.locator('select[data-admin-benutzer="eltern"][data-admin-recht="MND-002"]');
    assert.equal(await fach.inputValue(), "lesen");
    const gespeichert = seite.page.waitForResponse((r) => new URL(r.url()).pathname === "/admin/api/benutzer" && r.request().method() === "POST");
    await fach.selectOption("schreiben");
    assert.equal((await gespeichert).status(), 200);
    // In der Detailansicht des Benutzers steht das Recht.
    await seite.klicke("[data-admin-zurueck]");
    await seite.klicke('[data-admin-oeffne="benutzer"][data-admin-id="eltern"]');
    await seite.warteAuf('location.hash === "#/admin?benutzer=eltern"');
    assert.equal(await seite.page.locator('select[data-admin-benutzer="eltern"][data-admin-recht="MND-002"]').inputValue(), "schreiben");
    await seite.klicke("[data-admin-zurueck]");
    await seite.klicke('[data-kachel="admin-protokoll"]');
    await seite.warteAuf('document.body.textContent.includes("rechte-geaendert")');
    // Rueckweg: ein reiner Admin ohne Mandantenrecht landet in der Demo.
    await seite.page.getByRole("link", { name: "Zurück zur App" }).click();
    await seite.warteAuf(`location.pathname === "/demo/"`, { text: "Zurueck aus der Verwaltung" });
  });

  test("Sitzungssperre: nach Inaktivitaet sind die Daten weg und die Seite laedt neu", async () => {
    await seite.ersetze("/demo/sitzung.json", { body: JSON.stringify({ sperre_minuten: 0.02 }) });
    await oeffne("#/uebersicht");
    await seite.werte("window.__vorDerSperre = true; true");
    // Kein Ereignis mehr: nach gut einer Sekunde sperrt die App und laedt neu.
    await seite.warteAuf(`!window.__vorDerSperre`, { ms: 8000, text: "Neu geladen nach Sperre" });
  });

  test("Abmelden: mit konfigurierter Logout-URL fuehrt der Knopf dorthin", async () => {
    await seite.ersetze("/demo/sitzung.json", { body: JSON.stringify({ sperre_minuten: 5, abmelden_url: `${basis}/abgemeldet` }) });
    await oeffne("#/uebersicht");
    await seite.klicke(`.sidebar [data-action="abmelden"]`);
    await seite.warteAuf(`location.pathname === "/abgemeldet"`, { text: "Zur Logout-URL" });
  });

  test("Dokument-Link: der Browser oeffnet ihn selbst, andere Aktions-Links nicht", async () => {
    await oeffne();
    // Klick auf einen Link in #app und melden, ob die App die Standardaktion verhindert hat.
    const verhindert = (action) => seite.werte(`(() => {
      const a = document.createElement("a");
      a.href = "#/test-ziel";
      a.dataset.action = ${JSON.stringify(action)};
      document.querySelector("#app").append(a);
      let ergebnis = null;
      window.addEventListener("click", (e) => { ergebnis = e.defaultPrevented; e.preventDefault(); }, { once: true });
      a.click();
      a.remove();
      return ergebnis;
    })()`);
    assert.equal(await verhindert("dokument-link"), false);
    assert.equal(await verhindert("select-beleg"), true);
  });

  test("keine Skriptfehler im Verlauf", () => {
    assert.deepEqual(seite.fehler, []);
  });
});
