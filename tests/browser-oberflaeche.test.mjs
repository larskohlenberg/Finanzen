// Verhalten der Oberflaeche im echten Browser (Massnahme 4.13): loest die
// Quelltext-Regex-Vertraege aus ui-layout-contract.test.mjs ab. Geprueft wird,
// was der Nutzer sieht und tut (Filterleiste, Blaettern, Zeitraum, Detail,
// Einstellungen, mobile Navigation, Liquiditaet), nicht wie der Code heisst.
// Demodaten; ohne lokales Chrome oder Playwright uebersprungen, in der CI (CI=true) Pflicht.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { after, before, describe, test } from "node:test";
import { createAppServer } from "../app/server.mjs";
import { browserFehlt, starteBrowser } from "./hilfe-browser.mjs";

const fehlt = await browserFehlt();

const appDir = fileURLToPath(new URL("../app", import.meta.url));
const demo = join(appDir, "data", "demo");

describe("Oberflaeche im Browser", { skip: fehlt ?? false, timeout: 120000 }, () => {
  let server;
  let browser;
  let seite;
  let basis;
  let tmp;

  before(async () => {
    tmp = mkdtempSync(join(tmpdir(), "finanzen-oberflaeche-"));
    server = createAppServer({
      appDir,
      inboxDir: join(tmp, "inbox"),
      belegeDir: join(tmp, "Belege"),
      datenDirs: { live: demo, demo },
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
    if (tmp) rmSync(tmp, { recursive: true, force: true });
  });

  async function oeffne(hash) {
    await seite.geheZu(`${basis}/`);
    await seite.werte(`localStorage.clear(); localStorage.setItem("finance-m2-data-mode", "demo"); true`);
    await seite.geheZu(`${basis}/?laden=${Date.now()}${hash}`);
    await seite.warteAuf(`document.querySelector("#app .page-title")`, { text: "App gezeichnet" });
  }
  const listeGeladen = () => seite.warteAuf(`document.querySelector('section.panel[aria-busy="false"] .transaction-row')`, { text: "Liste geladen" });
  // Auswahl wie ein Nutzer aendern: Wert setzen und change ausloesen.
  const waehle = (selektor, wert) => seite.werte(`(() => { const el = document.querySelector(${JSON.stringify(selektor)}); el.value = ${JSON.stringify(wert)}; el.dispatchEvent(new Event("change", { bubbles: true })); return true; })()`);
  const ersteZeile = () => seite.werte(`document.querySelector('section.panel[aria-busy="false"] .transaction-row .zeilen-link')?.getAttribute("href")`);
  // Erst wenn die Liste zur neuen Seite da ist; der Blaetterer zeigt sie schon vorher.
  const warteAufZeile = (nicht) => seite.warteAuf(`(() => { const h = document.querySelector('section.panel[aria-busy="false"] .transaction-row .zeilen-link')?.getAttribute("href"); return h && h !== ${JSON.stringify(nicht)}; })()`, { text: "neue Seite geladen" });
  const seitenText = () => seite.werte(`document.querySelector(".pagination > span").textContent.replace(/\\s+/g, " ").trim()`);

  test("Buchungsliste: Zeilen je Seite waehlen, erste/letzte Seite und direkter Sprung", async () => {
    await oeffne("#/transaktionen");
    await listeGeladen();
    assert.deepEqual(await seite.werte(`[...document.querySelectorAll('select[data-filter="pageSize"] option')].map((o) => o.value)`), ["10", "20", "50", "100"]);
    await waehle(`select[data-filter="pageSize"]`, "10");
    await seite.warteAuf(`document.querySelectorAll(".transaction-row").length === 10`, { text: "10 Zeilen" });
    assert.match(await seitenText(), /^Seite 1 \/ (\d+) · 1-10 von \d+$/);
    const seiten = Number((await seitenText()).match(/\/ (\d+)/)[1]);
    assert.ok(seiten > 2, "Demodaten fuellen mehr als zwei Seiten");

    const seite1 = await ersteZeile();
    await seite.klicke(`[data-action="page-jump"][data-page="2"]`);
    await seite.warteAuf(`document.querySelector('.page-number.active')?.dataset.page === "2"`, { text: "Seite 2" });
    await warteAufZeile(seite1);
    assert.match(await seitenText(), /^Seite 2 \/ \d+ · 11-20 /);
    await seite.klicke(`[data-action="page-last"]`);
    await seite.warteAuf(`document.querySelector('.page-number.active')?.dataset.page === "${seiten}"`, { text: "letzte Seite" });
    assert.equal(await seite.werte(`document.querySelector('[data-action="page-last"]').disabled`), true);
    await seite.klicke(`[data-action="page-first"]`);
    await seite.warteAuf(`document.querySelector('.page-number.active')?.dataset.page === "1"`, { text: "erste Seite" });
    await seite.warteAuf(`document.querySelector('section.panel[aria-busy="false"] .transaction-row .zeilen-link')?.getAttribute("href") === ${JSON.stringify(seite1)}`, { text: "wieder Seite 1" });
    assert.equal(await seite.werte(`document.querySelector('[data-action="page-first"]').disabled`), true);
  });

  test("Filterleiste: Suche ueber die ganze Breite, nur sie hat ein Loeschkreuz, Zuruecksetzen mit Zaehler in der Fusszeile", async () => {
    await oeffne("#/transaktionen");
    await listeGeladen();
    const breiten = await seite.werte(`(() => { const feld = document.querySelector(".filter-field-search"); const zeile = feld.closest(".filter-grid"); return { feld: feld.getBoundingClientRect().width, zeile: zeile.getBoundingClientRect().width }; })()`);
    assert.ok(Math.abs(breiten.feld - breiten.zeile) < 2, JSON.stringify(breiten));
    // Ohne aktiven Filter: Platz fuer den Reset bleibt reserviert, aber unsichtbar und gesperrt.
    assert.deepEqual(await seite.werte(`(() => { const g = document.querySelector(".filter-reset-group"); return { sichtbar: getComputedStyle(g).visibility, gesperrt: g.querySelector(".filter-reset").disabled }; })()`), { sichtbar: "hidden", gesperrt: true });
    assert.equal(await seite.werte(`document.querySelectorAll(".filter-clear").length`), 0);

    await waehle(`select[data-filter="account"]`, await seite.werte(`document.querySelector('select[data-filter="account"] option:nth-child(2)').value`));
    await seite.warteAuf(`document.querySelector(".filter-active-count")?.textContent.trim() === "1 Filter aktiv"`, { text: "Zaehler 1" });
    assert.equal(await seite.werte(`document.querySelectorAll(".filter-clear").length`), 0, "Auswahlfelder leert man ueber ihre Alle-Option");

    // Suchbegriff: Gegenpartei der ersten Zeile; danach enthaelt jede Zeile ihn.
    await listeGeladen();
    const treffer = () => seite.werte(`Number(document.querySelector(".filter-result-count").textContent.trim().split(" ")[0])`);
    const vorSuche = await treffer();
    const begriff = await seite.werte(`(() => { const zelle = document.querySelector(".transaction-row td:nth-child(3)"); return (zelle.querySelector(".mit-logo > span:last-child") ?? zelle).textContent.trim(); })()`);
    await seite.klicke(`input[data-filter="search"]`);
    await seite.tippe(begriff);
    await seite.warteAuf(`document.querySelector(".filter-active-count")?.textContent.trim() === "2 Filter aktiv"`, { text: "Zaehler 2" });
    const kreuz = await seite.werte(`(() => { const k = [...document.querySelectorAll(".filter-clear")]; const feld = document.querySelector('input[data-filter="search"]').getBoundingClientRect(); const r = k[0].getBoundingClientRect(); return { anzahl: k.length, imFeld: r.left >= feld.left && r.right <= feld.right && r.top >= feld.top - 1 && r.bottom <= feld.bottom + 1 }; })()`);
    assert.deepEqual(kreuz, { anzahl: 1, imFeld: true });
    await seite.warteAuf(`document.querySelector('section.panel[aria-busy="false"]') && Number(document.querySelector(".filter-result-count").textContent.trim().split(" ")[0]) < ${vorSuche}`, { text: "Suche filtert" });
    const zeilen = await seite.werte(`[...document.querySelectorAll(".transaction-row")].map((r) => r.textContent.toLowerCase())`);
    assert.ok(zeilen.length > 0 && zeilen.every((z) => z.includes(begriff.toLowerCase())), begriff);
    // Gleiche Schriftgroesse fuer Trefferzahl und Blaetterleiste.
    assert.equal(await seite.werte(`getComputedStyle(document.querySelector(".filter-result-count")).fontSize`), await seite.werte(`getComputedStyle(document.querySelector(".pagination")).fontSize`));

    await seite.klicke(`.filter-reset`);
    await seite.warteAuf(`document.querySelector(".filter-reset")?.disabled && document.querySelector('input[data-filter="search"]').value === ""`, { text: "alles zurueckgesetzt" });
    await listeGeladen();
    assert.equal(await seite.werte(`document.querySelector('select[data-filter="account"]').value`), "");
    assert.equal(await seite.werte(`document.querySelector(".filter-active-count").textContent.trim()`), "");
    await seite.warteAuf(`Number(document.querySelector(".filter-result-count").textContent.trim().split(" ")[0]) === Number(document.querySelector(".filter-result-count").textContent.trim().split(" ")[2])`, { text: "alle Treffer" });
  });

  test("Filteranordnung: Suche oben, Zeitraum darunter, zwei Gruppen ohne sichtbare Titel, aktive Filter ueber der Trefferzeile", async () => {
    await oeffne("#/transaktionen");
    await listeGeladen();
    const kopf = await seite.werte(`[...document.querySelectorAll(".filter-kopf [data-filter]")].map((el) => el.dataset.filter)`);
    assert.deepEqual(kopf, ["search", "timeMode"]);
    const gruppen = await seite.werte(`[...document.querySelectorAll(".filter-gruppe")].map((g) => [g.getAttribute("aria-label"), [...g.querySelectorAll("[data-filter]")].map((el) => el.dataset.filter)])`);
    assert.deepEqual(gruppen.map(([, f]) => f), [["account", "category", "person", "regelzahlung", "transfer"], ["richtung", "betragVon", "betragBis", "status", "origin"]]);
    assert.ok(gruppen.every(([titel]) => titel?.length > 0), "jede Gruppe ist fuer Screenreader benannt");
    // Der Zeitraum steht unter der Suche, die Suche behaelt die volle Breite, auch mit Quartal.
    await waehle(`select[data-filter="timeMode"]`, "quarter");
    await seite.warteAuf(`document.querySelector('select[data-filter="quarter"]') && document.querySelector(".filter-chips")`, { text: "Quartal und Chip" });
    const [suche, zeit, leiste] = await seite.werte(`[document.querySelector('input[data-filter="search"]'), document.querySelector('select[data-filter="timeMode"]'), document.querySelector(".filter-bar")].map((el) => { const r = el.getBoundingClientRect(); return { oben: Math.round(r.top), unten: Math.round(r.bottom), breite: Math.round(r.width) }; })`);
    assert.ok(zeit.oben >= suche.unten, "Zeitraum unter der Suche");
    assert.ok(suche.breite > leiste.breite * 0.9, "Suche ueber die ganze Breite");
    // Aktive Filter erscheinen als Chips unter den Feldern, direkt vor der Trefferzeile.
    const reihenfolge = await seite.werte(`[...document.querySelector(".filter-bar").children].map((el) => el.className.split(" ")[0])`);
    assert.deepEqual(reihenfolge.slice(-2), ["filter-chips", "filter-actions"]);
    // Am Desktop je Gruppe eine Zeile; Richtung und Betraege schmaler als Status.
    const zeilen = await seite.werte(`[...document.querySelectorAll(".filter-gruppe")].map((g) => new Set([...g.querySelectorAll("[data-filter]")].map((el) => Math.round(el.getBoundingClientRect().top))).size)`);
    assert.deepEqual(zeilen, [1, 1]);
    const breiten = await seite.werte(`["betragVon", "status"].map((n) => Math.round(document.querySelector('[data-filter="' + n + '"]').getBoundingClientRect().width))`);
    assert.ok(breiten[0] < breiten[1], breiten.join(" < "));
    // Betragsfelder so hoch wie die Auswahlfelder.
    const hoehen = await seite.werte(`[document.querySelector('input[data-filter="betragVon"]'), document.querySelector('select[data-filter="richtung"]')].map((el) => Math.round(el.getBoundingClientRect().height))`);
    assert.equal(hoehen[0], hoehen[1]);
    await waehle(`select[data-filter="timeMode"]`, "none");
  });

  test("Zeitraumfilter: Monat, Quartal und Von-Bis blenden ihre Felder ein und belegen sie mit dem juengsten Zeitraum", async () => {
    await oeffne("#/transaktionen");
    await listeGeladen();
    const modi = await seite.werte(`[...document.querySelectorAll('select[data-filter="timeMode"] option')].map((o) => o.value)`);
    assert.deepEqual(modi, ["none", "range", "month", "quarter", "year"]);
    const felder = () => seite.werte(`[...document.querySelectorAll(".filter-time-row [data-filter], .filter-time-row [data-datum-feld]")].map((el) => el.dataset.filter ?? el.dataset.datumFeld.replace("filter:", ""))`);
    assert.deepEqual(await felder(), ["timeMode"]);

    await waehle(`select[data-filter="timeMode"]`, "month");
    await seite.warteAuf(`document.querySelector('select[data-filter="month"]')`, { text: "Monatsauswahl" });
    const monat = await seite.werte(`document.querySelector('select[data-filter="month"]').value`);
    const ersterMonat = await seite.werte(`document.querySelector('select[data-filter="month"] option').value`);
    assert.match(monat, /^\d{4}-\d{2}$/);
    assert.equal(monat, ersterMonat, "juengster Monat vorbelegt, keine Alle-Monate-Option");
    await seite.warteAuf(`location.hash.includes("zeit=month")`);
    await listeGeladen();
    // Buchungsdatum steht als T.M.JJJJ in der ersten Spalte.
    const daten = await seite.werte(`[...document.querySelectorAll(".transaction-row .zeilen-link")].map((a) => a.textContent.trim())`);
    const [jahr, mm] = monat.split("-");
    assert.ok(daten.length > 0 && daten.every((d) => d.endsWith(`.${Number(mm)}.${jahr}`)), daten.join(","));

    await waehle(`select[data-filter="timeMode"]`, "quarter");
    await seite.warteAuf(`document.querySelector('select[data-filter="quarter"]')`, { text: "Quartalsauswahl" });
    assert.deepEqual(await felder(), ["timeMode", "quarterYear", "quarter"]);
    assert.equal(await seite.werte(`document.querySelector('select[data-filter="quarterYear"]').value`), monat.slice(0, 4));
    assert.equal(await seite.werte(`document.querySelector('select[data-filter="quarter"]').value`), String(Math.ceil(Number(monat.slice(5, 7)) / 3)));

    await waehle(`select[data-filter="timeMode"]`, "range");
    await seite.warteAuf(`document.getElementById("filter-dateFrom")`, { text: "Von-Bis" });
    assert.deepEqual(await felder(), ["timeMode", "dateFrom", "dateTo"]);
  });

  test("Detail einer Buchung laesst sich ueber das Kreuz schliessen", async () => {
    await oeffne("#/transaktionen");
    await listeGeladen();
    await seite.klicke(`[data-action="select-transaction"]`);
    await seite.warteAuf(`document.querySelector(".detail-panel")`, { text: "Detail offen" });
    assert.equal(await seite.werte(`document.querySelector('[data-action="close-detail-rail"]').getAttribute("aria-label")`), "Details schließen");
    await seite.klicke(`[data-action="close-detail-rail"]`);
    await seite.warteAuf(`!document.querySelector(".detail-panel")`, { text: "Detail zu" });
  });

  test("Kopfzeile: Datenbestand, Sprache und Darstellung liegen in einem Einstellungsmenue", async () => {
    await oeffne("#/uebersicht");
    assert.equal(await seite.werte(`document.querySelectorAll(".topbar select").length`), 0, "keine eigenen Auswahlfelder in der Kopfzeile");
    assert.equal(await seite.werte(`Boolean(document.querySelector(".chip.demo"))`), true, "Demodaten sichtbar markiert");
    await seite.klicke(`[data-action="toggle-settings-menu"]`);
    await seite.warteAuf(`document.querySelector(".settings-menu")`);
    const gruppen = await seite.werte(`[...new Set([...document.querySelectorAll('.settings-menu [data-action="set-setting"]')].map((b) => b.dataset.setting))]`);
    assert.deepEqual(gruppen, ["data-mode", "lang", "theme"]);
    await seite.klicke(`[data-action="set-setting"][data-setting="lang"][data-value="en"]`);
    await seite.warteAuf(`document.documentElement.lang === "en" && document.querySelector("#app .page-title")?.textContent.includes("Overview")`, { text: "Englisch" });
    // Am Desktop: Seitenleiste statt Tab-Leiste.
    assert.deepEqual(await seite.werte(`({ tabbar: getComputedStyle(document.querySelector(".tabbar")).display, nav: getComputedStyle(document.querySelector(".sidebar .nav")).display !== "none" })`), { tabbar: "none", nav: true });
  });

  test("Mobil: feste Tab-Leiste mit Mehr-Menue in der Reihenfolge der Seitenleiste, kein waagrechtes Scrollen der Seite", async () => {
    await seite.viewport(375, 812, true);
    try {
      await oeffne("#/transaktionen");
      await listeGeladen();
      const lage = await seite.werte(`(() => { const t = document.querySelector(".tabbar"); const r = t.getBoundingClientRect(); return { position: getComputedStyle(t).position, unten: Math.round(r.bottom) === innerHeight, seitenleiste: getComputedStyle(document.querySelector(".sidebar .nav")).display }; })()`);
      assert.deepEqual(lage, { position: "fixed", unten: true, seitenleiste: "none" });
      assert.ok(await seite.werte(`document.documentElement.scrollWidth <= innerWidth`), "Seite scrollt nicht waagrecht");
      const tabelle = await seite.werte(`(() => { const w = document.querySelector(".table-wrap"); return { overflow: getComputedStyle(w).overflowX, breiter: w.scrollWidth > w.clientWidth }; })()`);
      assert.deepEqual(tabelle, { overflow: "auto", breiter: true }, "die Tabelle scrollt in ihrem Rahmen");

      await seite.klicke(`.tabbar [data-action="toggle-more-menu"]`);
      await seite.warteAuf(`document.querySelector(".tabbar-more-menu")`, { text: "Mehr-Menue" });
      const mobil = await seite.werte(`[...document.querySelectorAll(".tabbar-row [data-view]"), ...document.querySelectorAll(".tabbar-more-menu [data-view]")].map((b) => b.dataset.view)`);
      const seitenleiste = await seite.werte(`[...document.querySelectorAll(".sidebar [data-view]")].map((b) => b.dataset.view)`);
      assert.deepEqual(new Set(mobil), new Set(seitenleiste));
      const tabs = await seite.werte(`[...document.querySelectorAll(".tabbar-row [data-view]")].map((b) => b.dataset.view)`);
      assert.deepEqual(tabs, ["overview", "transactions", "liquiditaet", "vermoegen"], "Tabs in eigener Reihenfolge");
      assert.deepEqual(mobil, [...tabs, ...seitenleiste.filter((v) => !tabs.includes(v))], "Mehr-Menue in Seitenleisten-Reihenfolge");
      assert.deepEqual(seitenleiste, ["overview", "liquiditaet", "vermoegen", "vorsorge", "planIst", "termine", "szenarien", "transactions", "belege", "upload", "masterdata"]);
    } finally {
      await seite.viewport(1280, 900);
    }
  });

  test("Prognosehorizont: Schnellauswahl setzt das Datum, Kalender waehlt ein eigenes und schliesst mit Esc", async () => {
    await oeffne("#/liquiditaet");
    const datum = () => seite.werte(`document.getElementById("liquiditaet-bis").value`);
    // "2 Jahre" ab dem Stichtag der Demo (30.6.2026).
    await seite.klicke(`[data-liquiditaet-horizont="2028-06-30"]`);
    await seite.warteAuf(`document.getElementById("liquiditaet-bis")?.value === "30.6.2028"`, { text: "2 Jahre gesetzt" });
    assert.equal(await seite.werte(`document.querySelector('[data-liquiditaet-horizont="2028-06-30"]').getAttribute("aria-pressed")`), "true");

    // Kalender: oeffnen, einen Monat weiter, Tag waehlen -> auf das Monatsende
    // gerundet uebernommen (die Prognose rechnet volle Monate) und zu.
    await seite.klicke(`[data-datum-kalender="liquiditaet-bis"]`);
    await seite.warteAuf(`document.querySelector('.kalender-popover [data-vc-date="2028-06-15"]')`, { text: "Kalender offen" });
    await seite.klicke(`.kalender-popover [data-vc-arrow="next"]`);
    await seite.klicke(`.kalender-popover [data-vc-date="2028-07-14"] button`);
    await seite.warteAuf(`!document.querySelector(".kalender-popover") && document.getElementById("liquiditaet-bis").value === "31.7.2028"`, { text: "Monatsende uebernommen" });

    // Esc schliesst ohne Aenderung und gibt den Fokus an den Knopf zurueck.
    await seite.klicke(`[data-datum-kalender="liquiditaet-bis"]`);
    await seite.warteAuf(`document.querySelector(".kalender-popover [data-vc-date]")`, { text: "Kalender wieder offen" });
    await seite.page.keyboard.press("Escape");
    await seite.warteAuf(`!document.querySelector(".kalender-popover")`, { text: "Esc schliesst" });
    assert.equal(await datum(), "31.7.2028");
    assert.equal(await seite.werte(`document.activeElement?.dataset.datumKalender`), "liquiditaet-bis");

    // Tippen: Enter uebernimmt, Unlesbares wird markiert und aendert nichts.
    await seite.page.locator("#liquiditaet-bis").fill("1.3.29");
    await seite.page.keyboard.press("Enter");
    await seite.warteAuf(`document.getElementById("liquiditaet-bis")?.value === "31.3.2029"`, { text: "getipptes Datum auf Monatsende uebernommen" });
    await seite.page.locator("#liquiditaet-bis").fill("31.2.2029");
    await seite.page.keyboard.press("Enter");
    await seite.warteAuf(`document.getElementById("liquiditaet-bis").hasAttribute("aria-invalid")`, { text: "ungueltig markiert" });
    assert.match(await seite.werte(`document.querySelector(".liquiditaet-bis")?.closest("section, .panel, article")?.textContent ?? ""`), /31\.3\.2029/);
  });

  test("Buchungen Von-Bis: Datum tippen oder im Kalender waehlen, beides landet im Filter", async () => {
    await oeffne("#/transaktionen");
    await listeGeladen();
    await waehle(`select[data-filter="timeMode"]`, "range");
    await seite.warteAuf(`document.getElementById("filter-dateFrom")`, { text: "Von-Feld" });
    await seite.page.locator("#filter-dateFrom").fill("1.1.2026");
    await seite.page.keyboard.press("Enter");
    await seite.warteAuf(`location.hash.includes("von=2026-01-01")`, { text: "Von getippt" });
    await seite.klicke(`[data-datum-kalender="filter:dateTo"]`);
    // Bis ohne Wert oeffnet im Monat von Von (Januar 2026).
    await seite.warteAuf(`document.querySelector('.kalender-popover [data-vc-date="2026-01-20"]')`, { text: "Kalender Bis im Januar offen" });
    await seite.klicke(`.kalender-popover [data-vc-date="2026-01-20"] button`);
    await seite.warteAuf(`location.hash.includes("bis=2026-01-20") && !document.querySelector(".kalender-popover")`, { text: "Bis im Kalender gewaehlt" });
    assert.equal(await seite.werte(`document.getElementById("filter-dateTo").value`), "20.1.2026");
  });

  test("Liquiditaetsprognose: Granularitaet umschalten, Zeilen aufklappen", async () => {
    await oeffne("#/liquiditaet");
    // Die Prognosetabelle ist eine zugeklappte Kachel; ihr Kopf traegt die Granularitaet.
    await seite.klicke(`[data-action="klapp-kachel"][data-kachel="liquiditaet.prognose"]`);
    await seite.warteAuf(`document.querySelector("[data-liquiditaet-gran]")`, { text: "Granularitaet" });
    assert.equal(await seite.werte(`document.querySelector("[data-liquiditaet-gran].success")?.dataset.liquiditaetGran`), "monat");
    await seite.klicke(`[data-liquiditaet-gran="quartal"]`);
    // Erst wenn die Perioden zur neuen Antwort passen (vorher stehen noch die Monate da).
    const quartale = `(() => { const k = [...document.querySelectorAll("[data-liquiditaet-toggle]")].map((b) => b.dataset.liquiditaetToggle); return k.length > 0 && k.every((p) => /^\\d{4}-Q[1-4]$/.test(p)); })()`;
    await seite.warteAuf(quartale, { text: "Quartale geladen" });
    assert.equal(await seite.werte(`document.querySelector("[data-liquiditaet-gran].success")?.dataset.liquiditaetGran`), "quartal");
    const zeilen = () => seite.werte(`document.querySelectorAll("#app tr").length`);
    const zu = await zeilen();
    await seite.klicke(`[data-liquiditaet-toggle]`);
    await seite.warteAuf(`document.querySelectorAll("#app tr").length > ${zu}`, { text: "aufgeklappt" });
  });

  test("Diffusor: Knopf verdeckt Betraege und Namen auf allen Hauptseiten, Diagramme bleiben, Ausschalten zeigt sie wieder", async () => {
    const lies = (datei) => JSON.parse(readFileSync(join(demo, datei), "utf8"));
    const kategorien = new Set(lies("kategorien.json").map((k) => k.name.toLowerCase()));
    const geheim = [
      ...lies("personen.json").map((p) => p.name),
      ...lies("konten.json").map((k) => k.name),
      ...lies("vorsorge.json").map((v) => v.name),
      ...lies("immobilien.json").map((i) => i.bezeichnung),
      ...lies("darlehen.json").map((d) => d.bezeichnung),
      ...lies("regelzahlungen.json").map((r) => r.bezeichnung),
    ].filter((name) => !kategorien.has(name.toLowerCase()));
    // Sichtbarer Text samt Hover-Texten und Beschriftungen.
    const sichtbar = `[document.body.innerText, document.title, ...[...document.querySelectorAll("[title],[aria-label],[alt]")].flatMap((e) => ["title", "aria-label", "alt"].map((a) => e.getAttribute(a) ?? ""))].join("\\n")`;
    const lesbarerBetrag = /\d(?:[\d.]*\d)?,\d{2}\s?€/u;

    await oeffne("#/uebersicht");
    await seite.klicke(`[data-action="toggle-diffusor"]`);
    await seite.warteAuf(`document.documentElement.classList.contains("diffusor") && document.querySelector('[data-action="toggle-diffusor"]').getAttribute("aria-pressed") === "true"`, { text: "Diffusor an" });
    for (const [hash, fertig] of [
      ["#/uebersicht", `document.querySelector(".page-title") && !document.querySelector('[aria-busy="true"]')`],
      ["#/transaktionen", `document.querySelector('section.panel[aria-busy="false"] .transaction-row')`],
      ["#/vermoegen", `document.querySelector(".page-title") && !document.querySelector('[aria-busy="true"]')`],
      ["#/vorsorge", `document.querySelector(".page-title") && !document.querySelector('[aria-busy="true"]')`],
    ]) {
      await seite.werte(`location.hash = ${JSON.stringify(hash)}; true`);
      await seite.warteAuf(fertig, { text: `${hash} geladen` });
      await seite.page.waitForTimeout(300);
      const text = await seite.werte(sichtbar);
      const gefunden = geheim.filter((name) => text.includes(name));
      assert.deepEqual(gefunden, [], `${hash}: Namen sichtbar`);
      assert.doesNotMatch(text, lesbarerBetrag, `${hash}: lesbarer Betrag`);
      assert.ok(await seite.werte(`document.querySelectorAll(".diffus").length > 0`), `${hash}: verdeckte Stellen markiert`);
    }
    assert.ok(await seite.werte(`document.querySelectorAll("svg polyline, svg path").length > 0`), "Diagramme bleiben");
    assert.equal(await seite.werte(`document.querySelectorAll(".logo-marke img").length`), 0, "keine Logos");
    // Eingaben: Suche und Betrag erscheinen als Zeichen, der Filter wirkt, die
    // Adresszeile traegt keinen Betrag.
    await seite.werte(`location.hash = "#/transaktionen"; true`);
    await seite.warteAuf(`document.querySelector('section.panel[aria-busy="false"] .transaction-row')`, { text: "Liste geladen" });
    await seite.klicke(`input[data-filter="search"]`);
    await seite.tippe("Muster");
    await seite.klicke(`input[data-filter="betragVon"]`);
    await seite.tippe("10");
    await seite.warteAuf(`location.hash.startsWith("#/transaktionen") && document.querySelector(".filter-chip") && document.querySelector('section.panel[aria-busy="false"]')`, { text: "gefiltert" });
    const eingaben = await seite.werte(`[...document.querySelectorAll("input.diffus-eingabe")].map((f) => ({ wert: f.value, decke: f.nextElementSibling?.textContent ?? "", farbe: getComputedStyle(f).webkitTextFillColor }))`);
    const suche = eingaben.find((e) => e.wert === "Muster");
    assert.ok(suche, "Suchfeld verdeckt");
    assert.doesNotMatch(suche.decke, /[A-Za-z]/, "Suchtext als Zeichen");
    assert.equal(suche.farbe, "rgba(0, 0, 0, 0)", "echter Text durchsichtig");
    assert.doesNotMatch((eingaben.find((e) => e.wert === "10") ?? {}).decke ?? "1", /\d/, "Betrag als Zeichen");
    assert.doesNotMatch(await seite.werte(`location.hash`), /betrag/, "kein Betrag in der Adresszeile");
    assert.doesNotMatch(await seite.werte(`document.querySelector(".filter-chips").textContent`), /\d/, "Chip ohne lesbaren Betrag");
    // Gemerkt: auch nach dem Neuladen verdeckt.
    await seite.geheZu(`${basis}/?laden=${Date.now()}#/vorsorge`);
    await seite.warteAuf(`document.querySelector("#app .page-title") && document.documentElement.classList.contains("diffusor")`, { text: "Diffusor gemerkt" });
    await seite.page.keyboard.press("Alt+Shift+KeyD");
    await seite.warteAuf(`!document.documentElement.classList.contains("diffusor")`, { text: "Diffusor aus" });
    await seite.warteAuf(`/\\d,\\d{2}\\s?€/.test(document.body.innerText)`, { text: "Betraege wieder lesbar" });
  });

  test("Liste und Detail: eine Karte in der gescrollten Liste bleibt beim Klick stehen", async () => {
    // Niedriges Fenster, damit die Vertragsliste scrollt.
    await seite.viewport(1300, 650);
    try {
      await oeffne("#/vorsorge/VS-001");
      const karte = (id) => `.liste-detail-liste .objekt-karte[data-vorsorge="${id}"]`;
      await seite.warteAuf(`document.querySelector('${karte("VS-001")}.active')`, { text: "Liste gezeichnet" });
      // Liste so weit scrollen, dass VS-003 ganz sichtbar, aber nicht oben ist.
      const vorher = await seite.werte(`(() => {
        const liste = document.querySelector(".liste-detail-liste");
        const k = document.querySelector('${karte("VS-003")}');
        liste.scrollTop = k.offsetTop - liste.offsetTop - 60;
        const r = k.getBoundingClientRect(), b = liste.getBoundingClientRect();
        return { scroll: liste.scrollTop, oben: Math.round(r.top), sichtbar: r.top >= b.top && r.bottom <= b.bottom };
      })()`);
      assert.ok(vorher.scroll > 0 && vorher.sichtbar, `Ausgangslage: ${JSON.stringify(vorher)}`);
      await seite.klicke(karte("VS-003"));
      await seite.warteAuf(`document.querySelector('${karte("VS-003")}.active')`, { text: "Karte gewaehlt" });
      const nachher = await seite.werte(`({ scroll: document.querySelector(".liste-detail-liste").scrollTop, oben: Math.round(document.querySelector('${karte("VS-003")}').getBoundingClientRect().top) })`);
      assert.deepEqual(nachher, { scroll: vorher.scroll, oben: vorher.oben });
    } finally {
      await seite.viewport(1280, 900);
    }
  });

  test("Liste und Detail: jeder Tab behaelt seine Auswahl und Scrollposition", async () => {
    await seite.viewport(1300, 650);
    try {
      await oeffne("#/vorsorge/renten");
      const karte = (id) => `.liste-detail-liste .objekt-karte[data-vorsorge="${id}"]`;
      const tab = (name) => `.vermoegen-tab[data-action="vorsorge-tab"][data-tab="${name}"]`;
      const stand = () => seite.werte(`({ aktiv: document.querySelector(".liste-detail-liste .objekt-karte.active")?.dataset.vorsorge, scroll: document.querySelector(".liste-detail-liste").scrollTop })`);
      await seite.warteAuf(`document.querySelector(".liste-detail-liste .objekt-karte.active")`, { text: "Renten gezeichnet" });
      // Renten: weit unten waehlen.
      await seite.werte(`(() => { const l = document.querySelector(".liste-detail-liste"); l.scrollTop = l.scrollHeight; return true; })()`);
      const letzte = await seite.werte(`[...document.querySelectorAll(".liste-detail-liste .objekt-karte")].at(-1).dataset.vorsorge`);
      await seite.klicke(karte(letzte));
      await seite.warteAuf(`document.querySelector('${karte(letzte)}.active')`, { text: "letzte Rente gewaehlt" });
      const renten = await stand();
      assert.ok(renten.scroll > 0, `Renten gescrollt: ${JSON.stringify(renten)}`);
      // Versicherungen: neuer Tab beginnt oben, dort die zweite Karte waehlen.
      await seite.klicke(tab("versicherungen"));
      await seite.warteAuf(`document.querySelector('${tab("versicherungen")}.active')`, { text: "Versicherungen offen" });
      assert.equal((await stand()).scroll, 0, "neuer Tab beginnt oben");
      const zweite = await seite.werte(`document.querySelectorAll(".liste-detail-liste .objekt-karte")[1].dataset.vorsorge`);
      await seite.klicke(karte(zweite));
      await seite.warteAuf(`document.querySelector('${karte(zweite)}.active')`, { text: "Versicherung gewaehlt" });
      const versicherungen = await stand();
      // Zurueck: beide Tabs stehen wie verlassen.
      await seite.klicke(tab("renten"));
      await seite.warteAuf(`document.querySelector('${tab("renten")}.active')`, { text: "Renten wieder offen" });
      assert.deepEqual(await stand(), renten);
      await seite.klicke(tab("versicherungen"));
      await seite.warteAuf(`document.querySelector('${tab("versicherungen")}.active')`, { text: "Versicherungen wieder offen" });
      assert.deepEqual(await stand(), versicherungen);
    } finally {
      await seite.viewport(1280, 900);
    }
  });

  test("Liste und Detail: ein Querverweis auf einen Vertrag zeigt dessen Karte in der Liste", async () => {
    await seite.viewport(1300, 650);
    try {
      // Die Rentenliste der Demodaten ist lang genug, um im niedrigen Fenster zu scrollen.
      await oeffne("#/vorsorge/renten");
      await seite.warteAuf(`document.querySelector(".liste-detail-liste .objekt-karte")`, { text: "Renten gezeichnet" });
      const letzte = await seite.werte(`[...document.querySelectorAll(".liste-detail-liste .objekt-karte")].at(-1).dataset.vorsorge`);
      // Von einer anderen Seite aus wie der Link im Vermoegenswert auf den untersten Vertrag springen.
      await oeffne("#/vermoegen");
      await seite.werte(`(() => {
        const a = document.createElement("a");
        a.className = "linkish querverweis-test";
        a.href = "#";
        a.dataset.action = "open-vorsorge";
        a.dataset.vorsorge = "${letzte}";
        a.textContent = "Vertrag";
        // Anlegen und klicken in einem Schritt: die Seite zeichnet nach dem Laden neu.
        document.querySelector("main").prepend(a);
        a.click();
        return true;
      })()`);
      const karte = `.liste-detail-liste .objekt-karte[data-vorsorge="${letzte}"].active`;
      await seite.warteAuf(`document.querySelector('${karte}')`, { text: "Vertrag gewaehlt" });
      const lage = await seite.werte(`(() => {
        const liste = document.querySelector(".liste-detail-liste");
        const r = document.querySelector('${karte}').getBoundingClientRect(), b = liste.getBoundingClientRect();
        return { scroll: liste.scrollTop, sichtbar: r.top >= b.top && r.bottom <= b.bottom + 1, scrollt: liste.scrollHeight > liste.clientHeight };
      })()`);
      assert.ok(lage.scrollt && lage.scroll > 0 && lage.sichtbar, `Karte sichtbar: ${JSON.stringify(lage)}`);
    } finally {
      await seite.viewport(1280, 900);
    }
  });

  test("keine Skriptfehler", () => {
    assert.deepEqual(seite.fehler, []);
  });
});
