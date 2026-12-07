// Ansicht und Bedienung der Verwaltung. Alle Rechte prueft die Admin-API.
import { ablauf } from "../ablauf.mjs";
import { klappKachel } from "../komponenten.mjs";
import { beiDatenwechsel } from "../lebenszyklus.mjs";
import { escapeHtml, state, t, tf } from "../runtime.mjs";
import { ladeProtokollNeu, protokollAntwort, protokollTabelle } from "./zugaenge.mjs";

let verwaltung = null;
let laedt = false;
let speichert = false;
let meldung = "";
const filter = { mandant: "", ereignis: "" };
const listenfilter = { benutzer: "", mandanten: "" };

beiDatenwechsel((grund) => {
  if (grund === "sperre") verwaltung = null;
});

export async function ladeVerwaltung() {
  if (laedt) return;
  laedt = true;
  try {
    const r = await fetch("./api/zugang", { cache: "no-store" });
    if (!r.ok) throw new Error();
    verwaltung = await r.json();
  } catch {
    meldung = t("zugang.fehler");
  } finally {
    laedt = false;
  }
}

async function speichere(route, aenderung) {
  if (speichert || !verwaltung) return false;
  let erfolg = false;
  speichert = true;
  meldung = "";
  try {
    const r = await fetch(`./api/${route}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Finanzen-Schreiben": "1" },
      body: JSON.stringify({ stand: verwaltung.stand, ...aenderung }),
    });
    if (r.status === 409) {
      meldung = t("zugang.standVeraltet");
      await ladeVerwaltung();
    } else if (r.ok) {
      erfolg = true;
      await ladeVerwaltung();
      ladeProtokollNeu();
    } else {
      const antwort = await r.json().catch(() => null);
      meldung = antwort?.meldung ?? t("zugang.fehler");
    }
  } catch {
    meldung = t("zugang.fehler");
  } finally {
    speichert = false;
    ablauf.render?.();
  }
  return erfolg;
}

function aendereBenutzer(name, aenderung) {
  const b = verwaltung?.benutzer.find((eintrag) => eintrag.name === name);
  if (!b) return;
  return speichere("benutzer", { aktion: "setzen", name, anzeigename: b.anzeigename, admin: b.admin, rechte: b.rechte, ...aenderung });
}

export function aendereBenutzerrecht(name, mandant, recht) {
  const benutzer = verwaltung?.benutzer.find((b) => b.name === name);
  if (!benutzer) return;
  const rechte = { ...benutzer.rechte };
  if (recht) rechte[mandant] = recht;
  else delete rechte[mandant];
  return aendereBenutzer(name, { rechte });
}

function option(wert, text, gewaehlt) {
  return `<option value="${escapeHtml(wert)}"${wert === gewaehlt ? " selected" : ""}>${escapeHtml(text)}</option>`;
}

// Listen zeigen hoechstens so viele Zeilen; der Rest ist ueber das Filterfeld erreichbar.
const MAX_ZEILEN = 100;

function passt(filtertext, ...felder) {
  const text = filtertext.trim().toLowerCase();
  return !text || felder.some((feld) => String(feld ?? "").toLowerCase().includes(text));
}

// Tabellenzeilen einer gefilterten Liste; Hinweiszeilen (keine Treffer,
// weitere Eintraege) spannen genau ueber die Spalten der Tabelle.
function begrenzt(eintraege, spalten, zeile) {
  const hinweis = (text) => `<tr><td colspan="${spalten}" class="muted">${escapeHtml(text)}</td></tr>`;
  if (!eintraege.length) return hinweis(t("zugang.keineTreffer"));
  const rest = eintraege.length - MAX_ZEILEN;
  return eintraege.slice(0, MAX_ZEILEN).map(zeile).join("")
    + (rest > 0 ? hinweis(tf("zugang.weitere", { n: rest })) : "");
}

function filterFeld(art, text, beschriftung) {
  return `<div class="filter-field"><label for="admin-filter-${art}">${escapeHtml(beschriftung)}</label>
    <input id="admin-filter-${art}" type="search" data-admin-listenfilter="${art}" value="${escapeHtml(text)}" autocomplete="off"></div>`;
}

function oeffneKnopf(art, id, text) {
  return `<button type="button" class="linkish" data-admin-oeffne="${art}" data-admin-id="${escapeHtml(id)}">${escapeHtml(text)}</button>`;
}

function zurListe() {
  return `<p><button type="button" class="chip neutral linkish" data-admin-zurueck>${escapeHtml(t("zugang.zurListe"))}</button></p>`;
}

function benutzerListe(benutzer) {
  const grenze = Date.now() - 90 * 86_400_000;
  const treffer = benutzer.filter((b) => passt(listenfilter.benutzer, b.name, b.anzeigename));
  return `${filterFeld("benutzer", listenfilter.benutzer, t("zugang.filterBenutzer"))}
  <div class="table-wrap"><table>
    <thead><tr>
      <th scope="col">${escapeHtml(t("zugang.benutzer"))}</th>
      <th scope="col">${escapeHtml(t("zugang.anzeigename"))}</th>
      <th scope="col">Admin</th>
      <th scope="col">${escapeHtml(t("zugang.anzahlMandanten"))}</th>
    </tr></thead>
    <tbody>${begrenzt(treffer, 4, (b) => `<tr>
        <th scope="row">${oeffneKnopf("benutzer", b.name, b.name)}${!b.zuletzt_gesehen || Date.parse(b.zuletzt_gesehen) < grenze ? `<br><small>${escapeHtml(t("zugang.inaktiv"))}</small>` : ""}</th>
        <td>${escapeHtml(b.anzeigename)}</td>
        <td>${escapeHtml(t(b.admin ? "zugang.ja" : "zugang.nein"))}</td>
        <td>${Object.keys(b.rechte ?? {}).length}</td>
      </tr>`)}</tbody>
  </table></div>
  <form data-admin-eintragen>
    <h3>${escapeHtml(t("zugang.eintragen"))}</h3>
    <label>${escapeHtml(t("zugang.authelia"))} <input name="name" required maxlength="100" autocomplete="off"></label>
    <label>${escapeHtml(t("zugang.anzeigename"))} <input name="anzeigename" required maxlength="60"></label>
    <button class="chip neutral" type="submit">${escapeHtml(t("zugang.eintragen"))}</button>
  </form>`;
}

function mandantenListe(mandanten, benutzer) {
  const anzahl = {};
  for (const b of benutzer) for (const id of Object.keys(b.rechte ?? {})) anzahl[id] = (anzahl[id] ?? 0) + 1;
  const treffer = mandanten.filter((m) => passt(listenfilter.mandanten, m.id, m.name));
  return `${filterFeld("mandanten", listenfilter.mandanten, t("zugang.filterMandanten"))}
  <div class="table-wrap"><table>
    <thead><tr>
      <th scope="col">${escapeHtml(t("zugang.kennung"))}</th>
      <th scope="col">${escapeHtml(t("zugang.anzeigename"))}</th>
      <th scope="col">${escapeHtml(t("zugang.anzahlBenutzer"))}</th>
      <th scope="col">${escapeHtml(t("zugang.angelegt"))}</th>
    </tr></thead>
    <tbody>${begrenzt(treffer, 4, (m) => `<tr>
      <th scope="row">${oeffneKnopf("mandant", m.id, m.id)}</th>
      <td>${escapeHtml(m.name)}</td>
      <td>${anzahl[m.id] ?? 0}</td>
      <td>${escapeHtml(m.angelegt ?? "")}</td></tr>`)}</tbody>
  </table></div><p class="muted">${escapeHtml(t("zugang.neuerMandant"))}</p>`;
}

function rechtAuswahl(name, mandant, recht, beschriftung) {
  return `<select data-admin-benutzer="${escapeHtml(name)}" data-admin-recht="${escapeHtml(mandant)}" aria-label="${escapeHtml(beschriftung)}">
    ${["lesen", "schreiben"].map((r) => option(r, t(`zugang.${r}`), recht)).join("")}
  </select>`;
}

function entziehenKnopf(name, mandant) {
  return `<button type="button" class="chip neutral linkish" data-admin-entziehen data-admin-benutzer="${escapeHtml(name)}" data-admin-recht="${escapeHtml(mandant)}">${escapeHtml(t("zugang.entziehen"))}</button>`;
}

// Suchfeld mit Vorschlagsliste: der Wert der Vorschlaege traegt Name und Kennung.
function hinzufuegenFormular({ art, bezug, kandidaten, titel }) {
  const liste = `admin-vorschlaege-${art}`;
  return `<form data-admin-hinzufuegen="${art}" data-admin-bezug="${escapeHtml(bezug)}">
    <h3>${escapeHtml(titel)}</h3>
    <label>${escapeHtml(t("zugang.auswahlSuchen"))} <input name="ziel" list="${liste}" autocomplete="off" required></label>
    <datalist id="${liste}">${kandidaten.map((k) => `<option value="${escapeHtml(k.wert)}"></option>`).join("")}</datalist>
    <label>${escapeHtml(t("zugang.recht"))} <select name="recht">${["lesen", "schreiben"].map((r) => option(r, t(`zugang.${r}`), "lesen")).join("")}</select></label>
    <button class="chip neutral" type="submit">${escapeHtml(t("zugang.hinzufuegen"))}</button>
  </form>`;
}

function benutzerDetail(b, mandanten) {
  const name = escapeHtml(b.name);
  const namen = new Map(mandanten.map((m) => [m.id, m.name]));
  const rechte = Object.entries(b.rechte ?? {}).sort(([x], [y]) => x.localeCompare(y));
  const frei = mandanten.filter((m) => !(m.id in (b.rechte ?? {})))
    .map((m) => ({ id: m.id, name: m.name, wert: `${m.name} (${m.id})` }));
  const stamm = `<label>${escapeHtml(t("zugang.anzeigename"))} <input data-admin-benutzer="${name}" data-admin-feld="anzeigename" value="${escapeHtml(b.anzeigename)}" maxlength="60"></label>
    <label><input type="checkbox" data-admin-benutzer="${name}" data-admin-feld="admin"${b.admin ? " checked" : ""}> Admin</label>
    <button type="button" class="chip neutral linkish" data-admin-entfernen="${name}">${escapeHtml(t("zugang.entfernen"))}</button>`;
  const tabelle = rechte.length ? `<div class="table-wrap"><table>
    <thead><tr><th scope="col">${escapeHtml(t("zugang.mandant"))}</th><th scope="col">${escapeHtml(t("zugang.recht"))}</th><th scope="col">${escapeHtml(t("zugang.aktion"))}</th></tr></thead>
    <tbody>${rechte.map(([id, recht]) => `<tr>
      <th scope="row">${escapeHtml(namen.get(id) ?? id)}<br><small>${escapeHtml(id)}</small></th>
      <td>${rechtAuswahl(b.name, id, recht, `${b.name} · ${namen.get(id) ?? id}`)}</td>
      <td>${entziehenKnopf(b.name, id)}</td></tr>`).join("")}</tbody>
  </table></div>` : `<p class="muted">${escapeHtml(t("zugang.keineRechte"))}</p>`;
  return zurListe()
    + klappKachel({ id: "admin-benutzer-stamm", titel: `${t("zugang.benutzer")} · ${b.name}`, inhalt: stamm })
    + klappKachel({
      id: "admin-benutzer-rechte", titel: t("zugang.mandantenrechte"),
      inhalt: tabelle + hinzufuegenFormular({ art: "mandant", bezug: b.name, kandidaten: frei, titel: t("zugang.mandantHinzufuegen") }),
    });
}

function mandantDetail(m, benutzer) {
  const mitRecht = benutzer.filter((b) => m.id in (b.rechte ?? {}));
  const frei = benutzer.filter((b) => !(m.id in (b.rechte ?? {})))
    .map((b) => ({ id: b.name, name: b.anzeigename, wert: `${b.anzeigename} (${b.name})` }));
  const stamm = `<p><strong>${escapeHtml(m.id)}</strong> · ${escapeHtml(m.angelegt ?? "")}</p>
    <label>${escapeHtml(t("zugang.anzeigename"))} <input maxlength="60" data-admin-mandant="${escapeHtml(m.id)}" value="${escapeHtml(m.name)}"></label>`;
  const tabelle = mitRecht.length ? `<div class="table-wrap"><table>
    <thead><tr><th scope="col">${escapeHtml(t("zugang.benutzer"))}</th><th scope="col">${escapeHtml(t("zugang.recht"))}</th><th scope="col">${escapeHtml(t("zugang.aktion"))}</th></tr></thead>
    <tbody>${mitRecht.map((b) => `<tr>
      <th scope="row">${escapeHtml(b.anzeigename)}<br><small>${escapeHtml(b.name)}</small></th>
      <td>${rechtAuswahl(b.name, m.id, b.rechte[m.id], `${b.name} · ${m.name}`)}</td>
      <td>${entziehenKnopf(b.name, m.id)}</td></tr>`).join("")}</tbody>
  </table></div>` : `<p class="muted">${escapeHtml(t("zugang.keineRechte"))}</p>`;
  return zurListe()
    + klappKachel({ id: "admin-mandant-stamm", titel: `${t("zugang.mandant")} · ${m.id}`, inhalt: stamm })
    + klappKachel({
      id: "admin-mandant-rechte", titel: t("zugang.benutzerrechte"),
      inhalt: tabelle + hinzufuegenFormular({ art: "benutzer", bezug: m.id, kandidaten: frei, titel: t("zugang.benutzerHinzufuegen") }),
    });
}

function protokollInhalt(mandanten) {
  if (!state.klappKacheln?.["admin-protokoll"]) return "";
  const { antwort, fehler } = protokollAntwort();
  if (fehler) return `<p role="alert">${escapeHtml(t("zugang.fehler"))}</p>`;
  if (!antwort) return `<p role="status">${escapeHtml(t("zugang.laden"))}</p>`;
  const ereignisse = [...new Set(antwort.zeilen.map((z) => z.ereignis))].sort();
  return `<label>${escapeHtml(t("zugang.mandant"))} <select data-admin-filter="mandant">${option("", t("zugang.alle"), filter.mandant)}
    ${mandanten.map((m) => option(m.id, m.name, filter.mandant)).join("")}</select></label>
    <label>${escapeHtml(t("zugang.ereignis"))} <select data-admin-filter="ereignis">${option("", t("zugang.alle"), filter.ereignis)}
    ${ereignisse.map((e) => option(e, e, filter.ereignis)).join("")}</select></label>
    ${protokollTabelle(antwort.zeilen, filter)}`;
}

export function renderVerwaltung() {
  const titel = `<h1 class="page-title" tabindex="-1">${escapeHtml(t("chrome.verwaltung"))}</h1>`;
  const hinweis = meldung ? `<p role="status">${escapeHtml(meldung)}</p>` : "";
  if (!verwaltung) return titel + (hinweis || `<p role="status">${escapeHtml(t("zugang.laden"))}</p>`);
  const { benutzer, mandanten } = verwaltung;
  const auswahl = state.adminAuswahl;
  if (auswahl) {
    const b = auswahl.art === "benutzer" ? benutzer.find((eintrag) => eintrag.name === auswahl.id) : null;
    const m = auswahl.art === "mandant" ? mandanten.find((eintrag) => eintrag.id === auswahl.id) : null;
    if (b) return titel + hinweis + `<div class="stack">${benutzerDetail(b, mandanten)}</div>`;
    if (m) return titel + hinweis + `<div class="stack">${mandantDetail(m, benutzer)}</div>`;
    return titel + zurListe() + `<p role="status">${escapeHtml(t("zugang.nichtGefunden"))}</p>`;
  }
  return titel + hinweis + `<div class="stack">${
    klappKachel({ id: "admin-benutzer", titel: t("zugang.benutzer"), inhalt: benutzerListe(benutzer) })
    + klappKachel({ id: "admin-mandanten", titel: t("zugang.mandanten"), inhalt: mandantenListe(mandanten, benutzer) })
    + klappKachel({ id: "admin-protokoll", titel: t("zugang.protokoll"), inhalt: protokollInhalt(mandanten), offen: false })
  }</div>`;
}

export function verwaltungAendern(control) {
  const { adminBenutzer, adminFeld, adminRecht, adminMandant, adminFilter } = control.dataset;
  if (adminRecht) return aendereBenutzerrecht(adminBenutzer, adminRecht, control.value);
  if (adminFeld) return aendereBenutzer(adminBenutzer, { [adminFeld]: adminFeld === "admin" ? control.checked : control.value });
  if (adminMandant) return speichere("mandant", { aktion: "umbenennen", id: adminMandant, name: control.value });
  if (adminFilter) {
    filter[adminFilter] = control.value;
    ablauf.render?.();
  }
}

export async function verwaltungEntfernen(name) {
  if (!window.confirm(t("zugang.entfernenFrage"))) return;
  // Nach dem Entfernen gibt es die Detailansicht nicht mehr: zurueck zur Liste.
  if (await speichere("benutzer", { aktion: "entfernen", name })) oeffneAuswahl(null);
}

// Detailansicht oeffnen (art "benutzer" oder "mandant") oder zur Liste zurueck (null).
export function oeffneAuswahl(art, id) {
  state.adminAuswahl = art && id ? { art, id } : null;
  meldung = "";
  (ablauf.navigiere ?? ablauf.render)?.();
}

export function verwaltungKlick(element) {
  const oeffne = element.closest("[data-admin-oeffne]");
  if (oeffne) return oeffneAuswahl(oeffne.dataset.adminOeffne, oeffne.dataset.adminId);
  if (element.closest("[data-admin-zurueck]")) return oeffneAuswahl(null);
  const entziehen = element.closest("[data-admin-entziehen]");
  if (entziehen) return aendereBenutzerrecht(entziehen.dataset.adminBenutzer, entziehen.dataset.adminRecht, null);
  const entfernen = element.closest("[data-admin-entfernen]");
  if (entfernen) return verwaltungEntfernen(entfernen.dataset.adminEntfernen);
}

export function verwaltungFilter(control) {
  listenfilter[control.dataset.adminListenfilter] = control.value;
  ablauf.render?.();
}

// Hinzufuegen aus der Suche: Eingabe gegen Name und Kennung der noch freien Eintraege
// pruefen; unbekannte Eingabe speichert nichts.
export function verwaltungHinzufuegen(formular) {
  const daten = new FormData(formular);
  const eingabe = String(daten.get("ziel") ?? "").trim().toLowerCase();
  const recht = daten.get("recht") === "schreiben" ? "schreiben" : "lesen";
  const { adminHinzufuegen: art, adminBezug: bezug } = formular.dataset;
  const kandidaten = art === "mandant"
    ? verwaltung?.mandanten.filter((m) => !(m.id in (verwaltung.benutzer.find((b) => b.name === bezug)?.rechte ?? {})))
      .map((m) => ({ id: m.id, felder: [m.id, m.name, `${m.name} (${m.id})`] }))
    : verwaltung?.benutzer.filter((b) => !(bezug in (b.rechte ?? {})))
      .map((b) => ({ id: b.name, felder: [b.name, b.anzeigename, `${b.anzeigename} (${b.name})`] }));
  const treffer = eingabe ? (kandidaten ?? []).filter((k) => k.felder.some((f) => f.toLowerCase() === eingabe)) : [];
  if (treffer.length !== 1) {
    meldung = t("zugang.unbekannt");
    ablauf.render?.();
    return;
  }
  return art === "mandant"
    ? aendereBenutzerrecht(bezug, treffer[0].id, recht)
    : aendereBenutzerrecht(treffer[0].id, bezug, recht);
}

export function verwaltungEintragen(formular) {
  const daten = new FormData(formular);
  const name = String(daten.get("name")).trim();
  if (verwaltung?.benutzer.some((b) => b.name === name)) {
    meldung = t("zugang.bereitsVorhanden");
    ablauf.render?.();
    return;
  }
  return speichere("benutzer", { aktion: "setzen", name, anzeigename: String(daten.get("anzeigename")).trim(), admin: false, rechte: {} });
}
