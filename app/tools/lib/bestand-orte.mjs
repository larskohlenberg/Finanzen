// app/tools/lib/bestand-orte.mjs
// Welche Inbox, Importprofile, welcher Papierkorb und welche Belegablage
// gehoeren zu einem Datenbestand. Das entscheidet allein seine Lage: Ein
// Mandantenbestand <Wurzel>/mandanten/MND-xxx/master hat sie als Geschwister
// (MND-xxx/inbox, import-profile, papierkorb, Belege; siehe datenort.mjs).
// Jeder andere Bestand (z. B. data/demo, Testfixtures) hat sie in seinem
// eigenen Ordner und keine Belegablage. So landet nie eine Demo-Datei in der
// echten Inbox und umgekehrt.
import { realpathSync } from "node:fs";
import path from "node:path";
import { istMandantenKennung } from "../../zugang/kennung.mjs";
import { bestandZumEntwurf } from "./schreiblauf.mjs";

// Verglichen wird auch ueber den echten Pfad (Symlinks, z. B. /var -> /private/var).
function echt(pfad) {
  try {
    return realpathSync(pfad);
  } catch {
    return path.resolve(pfad);
  }
}

// Der Mandantenordner <...>/mandanten/MND-xxx, wenn pfad dessen master/ ist; sonst null.
function mandantenOrdnerVon(pfad) {
  const ordner = path.dirname(pfad);
  if (path.basename(pfad) !== "master" || !istMandantenKennung(path.basename(ordner))) return null;
  return path.basename(path.dirname(ordner)) === "mandanten" ? ordner : null;
}

// appPfad und env bleiben Teil der Schnittstelle; die Orte haengen nicht von
// FINANZEN_DATEN oder FINANZEN_MANDANT ab, nur von der Lage des Bestands.
export function bestandOrte(appPfad, datenrootPfad, env = process.env) {
  // Im Entwurf eines Schreiblaufs entscheidet der eigentliche Bestand, ob es
  // ein Mandantenbestand ist (Orte daneben, ausserhalb des Entwurfs). Jeder
  // andere Bestand hat seine Orte im eigenen Ordner, im Entwurf also im
  // Entwurf: sonst naehme das Uebernehmen die Verschiebungen dort wieder zurueck.
  const original = bestandZumEntwurf(datenrootPfad);
  const root = path.resolve(datenrootPfad);
  const mandant = mandantenOrdnerVon(original) ?? mandantenOrdnerVon(echt(original));
  if (mandant) {
    return {
      inbox: path.join(mandant, "inbox"),
      profile: path.join(mandant, "import-profile"),
      papierkorb: path.join(mandant, "papierkorb"),
      belege: path.join(mandant, "Belege"),
    };
  }
  return {
    inbox: path.join(root, "inbox"),
    profile: path.join(root, "import-profile"),
    papierkorb: path.join(root, "papierkorb"),
    belege: null,
  };
}
