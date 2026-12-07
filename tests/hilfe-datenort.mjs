import { once } from "node:events";
import { appendFile, cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const app = fileURLToPath(new URL("../app/", import.meta.url));

export async function legeDatenortAn({ mandanten = ["MND-001"], zugang = null, mitDemoKopie = true } = {}) {
  const wurzel = await mkdtemp(join(tmpdir(), "finanzen-datenort-"));
  const aufraeumen = () => rm(wurzel, { recursive: true, force: true });
  const orte = Object.fromEntries(mandanten.map((id) => {
    const ordner = join(wurzel, "mandanten", id);
    return [id, {
      master: join(ordner, "master"), inbox: join(ordner, "inbox"),
      profile: join(ordner, "import-profile"), belege: join(ordner, "Belege"),
    }];
  }));
  try {
    for (const [id, ort] of Object.entries(orte)) {
      for (const pfad of Object.values(ort)) await mkdir(pfad, { recursive: true });
      if (mitDemoKopie) {
        await cp(join(app, "data", "demo"), ort.master, { recursive: true });
        await cp(join(app, "data", "demo-belege"), ort.belege, { recursive: true });
        const quelle = join(ort.master, "transaktionen.jsonl");
        const muster = JSON.parse((await readFile(quelle, "utf8")).split("\n", 1)[0]);
        await appendFile(quelle, JSON.stringify({
          ...muster,
          transaktion_id: `TXN-00000000-0000-4000-8000-00000000a${id.slice(-3)}`,
          dedupe_hash: `matrix-testbuchung-${id}`,
          verwendungszweck: `Matrix-Testbuchung ${id}`,
        }) + "\n");
        await writeFile(join(ort.belege, "beleg.pdf"), `%PDF-1.4 Testbeleg ${id}\n`);
        await writeFile(join(ort.belege, `${id}.pdf`), `%PDF-1.4 Zweiter Testbeleg ${id}\n`);
        await writeFile(join(ort.inbox, `probe-${id}.csv`), `probe\n${id}\n`);
      }
    }
    const zugangDir = join(wurzel, "zugang");
    await mkdir(zugangDir);
    const benutzer = zugang?.benutzer ?? [{
      name: "eigentuemer", anzeigename: "Eigentuemer", admin: true,
      rechte: Object.fromEntries(mandanten.map((id) => [id, "schreiben"])),
    }];
    const eintraege = mandanten.map((id) => ({
      id, name: id === "MND-001" ? "Haushalt" : "Eltern", angelegt: "2026-12-07",
    }));
    await writeFile(join(zugangDir, "zugang.json"), JSON.stringify({ format: 1, benutzer }));
    await writeFile(join(zugangDir, "mandanten.json"), JSON.stringify({ format: 1, mandanten: eintraege }));
    return { wurzel, env: { FINANZEN_DATEN: wurzel }, orte, zugangDir, aufraeumen };
  } catch (fehler) {
    await aufraeumen();
    throw fehler;
  }
}

export async function starte(server) {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return server;
}

export function hole(server, pfad, { methode = "GET", als, rumpf, kopf = {}, redirect = "follow" } = {}) {
  const origin = `http://127.0.0.1:${server.address().port}`;
  const schreibend = methode === "PUT" || methode === "POST";
  return fetch(origin + pfad, {
    method: methode,
    redirect,
    headers: {
      ...(als && { "Remote-User": als }),
      ...(schreibend && { Origin: origin, "X-Finanzen-Schreiben": "1", "X-Finanzen-Upload": "1" }),
      ...kopf,
    },
    body: rumpf,
  });
}
