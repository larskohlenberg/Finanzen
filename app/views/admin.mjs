// Ansicht und Bedienung der Verwaltung. Alle Rechte prueft die Admin-API.
import { ablauf } from "../ablauf.mjs";
import { klappKachel } from "../komponenten.mjs";
import { beiDatenwechsel } from "../lebenszyklus.mjs";
import { escapeHtml, state, t } from "../runtime.mjs";
import { ladeProtokollNeu, protokollAntwort, protokollTabelle } from "./zugaenge.mjs";

let verwaltung = null;
let laedt = false;
let speichert = false;
let meldung = "";
const filter = { mandant: "", ereignis: "" };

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
  if (speichert || !verwaltung) return;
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

function benutzerTabelle(benutzer, mandanten) {
  const grenze = Date.now() - 90 * 86_400_000;
  return `<div class="table-wrap"><table>
    <thead><tr>
      <th scope="col">${escapeHtml(t("zugang.benutzer"))}</th>
      <th scope="col">${escapeHtml(t("zugang.anzeigename"))}</th>
      <th scope="col">Admin</th>
      ${mandanten.map((m) => `<th scope="col">${escapeHtml(m.name)}</th>`).join("")}
      <th scope="col">${escapeHtml(t("zugang.aktion"))}</th>
    </tr></thead>
    <tbody>${benutzer.map((b) => {
      const name = escapeHtml(b.name);
      return `<tr>
        <th scope="row">${name}${!b.zuletzt_gesehen || Date.parse(b.zuletzt_gesehen) < grenze ? `<br><small>${escapeHtml(t("zugang.inaktiv"))}</small>` : ""}</th>
        <td><input data-admin-benutzer="${name}" data-admin-feld="anzeigename" value="${escapeHtml(b.anzeigename)}" maxlength="60" aria-label="${escapeHtml(t("zugang.anzeigename"))} · ${name}"></td>
        <td><input type="checkbox" data-admin-benutzer="${name}" data-admin-feld="admin" aria-label="Admin · ${name}"${b.admin ? " checked" : ""}></td>
        ${mandanten.map((m) => `<td><select data-admin-benutzer="${name}" data-admin-recht="${escapeHtml(m.id)}" aria-label="${name} · ${escapeHtml(m.name)}">
          ${["", "lesen", "schreiben"].map((r) => option(r, r ? t(`zugang.${r}`) : "—", b.rechte[m.id] ?? "")).join("")}
        </select></td>`).join("")}
        <td><button type="button" class="chip neutral linkish" data-admin-entfernen="${name}">${escapeHtml(t("zugang.entfernen"))}</button></td>
      </tr>`;
    }).join("")}</tbody>
  </table></div>
  <form data-admin-eintragen>
    <h3>${escapeHtml(t("zugang.eintragen"))}</h3>
    <label>${escapeHtml(t("zugang.authelia"))} <input name="name" required maxlength="100" autocomplete="off"></label>
    <label>${escapeHtml(t("zugang.anzeigename"))} <input name="anzeigename" required maxlength="60"></label>
    <button class="chip neutral" type="submit">${escapeHtml(t("zugang.eintragen"))}</button>
  </form>`;
}

function mandantenTabelle(mandanten) {
  return `<div class="table-wrap"><table>
    <thead><tr>${["kennung", "anzeigename", "angelegt"].map((f) => `<th scope="col">${escapeHtml(t(`zugang.${f}`))}</th>`).join("")}</tr></thead>
    <tbody>${mandanten.map((m) => `<tr>
      <th scope="row">${escapeHtml(m.id)}</th>
      <td><input maxlength="60" data-admin-mandant="${escapeHtml(m.id)}" value="${escapeHtml(m.name)}" aria-label="${escapeHtml(t("zugang.anzeigename"))} · ${escapeHtml(m.id)}"></td>
      <td>${escapeHtml(m.angelegt ?? "")}</td></tr>`).join("")}</tbody>
  </table></div><p class="muted">${escapeHtml(t("zugang.neuerMandant"))}</p>`;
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
  return titel + hinweis
    + klappKachel({ id: "admin-benutzer", titel: t("zugang.benutzer"), inhalt: benutzerTabelle(benutzer, mandanten) })
    + klappKachel({ id: "admin-mandanten", titel: t("zugang.mandanten"), inhalt: mandantenTabelle(mandanten) })
    + klappKachel({ id: "admin-protokoll", titel: t("zugang.protokoll"), inhalt: protokollInhalt(mandanten), offen: false });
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

export function verwaltungEntfernen(name) {
  if (window.confirm(t("zugang.entfernenFrage"))) return speichere("benutzer", { aktion: "entfernen", name });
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
