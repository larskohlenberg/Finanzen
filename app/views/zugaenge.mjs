import { erstelleApiCache } from "../api-daten.mjs";
import { klappKachel } from "../komponenten.mjs";
import { escapeHtml, t } from "../runtime.mjs";

const cache = erstelleApiCache();

export function protokollTabelle(zeilen, { mandant = "", ereignis = "" } = {}) {
  const passend = zeilen.filter((z) => (!mandant || z.mandant === mandant) && (!ereignis || z.ereignis === ereignis));
  if (!passend.length) return `<p class="muted">${escapeHtml(t("zugang.leer"))}</p>`;
  const felder = ["zeit", "ereignis", "benutzer", "mandant", "weg", "ergebnis", "grund"];
  return `<div class="table-wrap"><table>
    <thead><tr>${felder.map((f) => `<th scope="col">${escapeHtml(t(`zugang.${f}`))}</th>`).join("")}</tr></thead>
    <tbody>${passend.slice().reverse().map((z) => `<tr>${felder.map((f) => `<td>${escapeHtml(z[f] ?? "—")}</td>`).join("")}</tr>`).join("")}</tbody>
  </table></div>`;
}

export function protokollAntwort() {
  return cache.hole("./api/protokoll?tage=30");
}

export function ladeProtokollNeu() {
  cache.verwerfe();
}

export function renderZugaenge() {
  const { antwort, fehler } = protokollAntwort();
  const inhalt = fehler ? `<p role="alert">${escapeHtml(t("zugang.fehler"))}</p>`
    : antwort ? protokollTabelle(antwort.zeilen) : `<p role="status">${escapeHtml(t("zugang.laden"))}</p>`;
  return `<h1 class="page-title" tabindex="-1">${escapeHtml(t("zugang.zugaenge"))}</h1>
    ${klappKachel({ id: "zugang-protokoll", titel: t("zugang.protokoll"), inhalt })}`;
}
