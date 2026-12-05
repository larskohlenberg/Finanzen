// app/aktionen/vorsorge.mjs
// Aktionen (data-action) – Vorsorge: Vertraege, Tabs, Personenfilter.
import { ablauf } from "../ablauf.mjs";
import { data, state } from "../runtime.mjs";
import { commitNavigation } from "../verlauf.mjs";
import { listeDetailAuswahlZeigen } from "../komponenten.mjs";
import { resetVorsorgeFilters } from "../views/vorsorge.mjs";
import { tabFuerVorsorge } from "../vorsorge-rechnung.mjs";

// Gewaehlten Vertrag unter seinem Tab merken (Tabwechsel zeigt ihn wieder).
function merkeAuswahl(id) {
  const vs = (data.vorsorge ?? []).find((v) => v.vorsorge_id === id);
  if (vs) state.vorsorgeAuswahl[tabFuerVorsorge(vs)] = id;
}

export const aktionen = {
  "open-vorsorge": (element) => {
    state.view = "vorsorge";
    resetVorsorgeFilters();
    state.selectedVorsorgeId = element.dataset.vorsorge || "";
    merkeAuswahl(state.selectedVorsorgeId);
    commitNavigation();
    // Querverweis (z. B. aus einem Vermoegenswert): die Karte kann tief in der Liste stehen.
    listeDetailAuswahlZeigen();
  },
  "select-vorsorge": (element) => {
    // Aus einem anderen Tab (z. B. Offene Punkte): Personenfilter nicht mitnehmen.
    const vs = (data.vorsorge ?? []).find((v) => v.vorsorge_id === element.dataset.vorsorge);
    if (!vs || tabFuerVorsorge(vs) !== state.vorsorgeTab) resetVorsorgeFilters();
    state.view = "vorsorge";
    state.selectedVorsorgeId = element.dataset.vorsorge || "";
    merkeAuswahl(state.selectedVorsorgeId);
    commitNavigation();
    listeDetailAuswahlZeigen();
  },
  "vorsorge-tab": (element) => {
    state.view = "vorsorge";
    state.vorsorgeTab = element.dataset.tab || "uebersicht";
    state.selectedVorsorgeId = state.vorsorgeAuswahl[state.vorsorgeTab] ?? "";
    resetVorsorgeFilters();
    commitNavigation();
  },
  "vorsorge-person": (element) => {
    state.vorsorgeFilters.person = element.dataset.person || "";
    ablauf.render();
  },
};
