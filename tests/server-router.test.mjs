import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import test, { after, before } from "node:test";
import { fileURLToPath } from "node:url";
import { createAppServer } from "../app/server.mjs";
import { hole, legeDatenortAn, starte } from "./hilfe-datenort.mjs";

const appDir = fileURLToPath(new URL("../app/", import.meta.url));
let datenort;
let server;
before(async () => {
  datenort = await legeDatenortAn({ mandanten: ["MND-001", "MND-002"] });
  await writeFile(join(datenort.orte["MND-002"].belege, "nur-zwei.pdf"), "%PDF-1.4");
  server = await starte(createAppServer({ appDir, env: datenort.env, lokal: true, log: () => {} }));
});
after(async () => {
  if (server?.listening) await new Promise((resolve) => server.close(resolve));
  await datenort?.aufraeumen();
});

test("Mandanten und Demo haben getrennte Adressen", async () => {
  for (const [adresse, status] of [
    ["/m/MND-002/Belege/nur-zwei.pdf", 200],
    ["/m/MND-001/Belege/nur-zwei.pdf", 404],
    ["/m/MND-003/api/v1/stand", 404],
    ["/m/MND-001/main.js", 200],
    ["/demo/api/v1/stand", 200],
    ["/api/v1/stand", 404],
    ["/admin/", 200],
  ]) assert.equal((await hole(server, adresse)).status, status, adresse);
});

test("Upload landet in der Inbox des Mandanten aus der Adresse", async () => {
  const rumpf = "a;b\n1;2\n";
  const r = await hole(server, "/m/MND-002/api/inbox/a.csv", { methode: "PUT", rumpf });
  assert.equal(r.status, 201);
  assert.equal(await readFile(join(datenort.orte["MND-002"].inbox, "a.csv"), "utf8"), rumpf);
  await assert.rejects(readFile(join(datenort.orte["MND-001"].inbox, "a.csv")), { code: "ENOENT" });
});

test("Wurzel leitet auf den ersten erlaubten Mandanten", async () => {
  const r = await hole(server, "/", { redirect: "manual" });
  assert.equal(r.status, 302);
  assert.equal(r.headers.get("location"), "/m/MND-001/");
});

test("Start ohne --proxy-ip und ohne --lokal scheitert", () => {
  const r = spawnSync(process.execPath, ["app/server.mjs", "--port", "0"], {
    env: { ...process.env, ...datenort.env, FINANZEN_MANDANT: "" }, encoding: "utf8", timeout: 5000,
  });
  assert.equal(r.status, 2, r.stderr);
  assert.match(r.stderr, /Ohne --proxy-ip nur mit --lokal starten\./);
});

test("Bestandsdienst laesst mit Lesekontext Abrufe zu und weist Upload ab", async () => {
  const { erstelleBestandsDienst } = await import("../app/bestand-dienst.mjs");
  const { pruefe } = await import("../app/zugang/zugang.mjs");
  const mandant = "MND-001";
  const { master: datenDir, inbox: inboxDir } = datenort.orte[mandant];
  const dienst = erstelleBestandsDienst({ art: "mandant", mandant, datenDir, inboxDir });
  const erlaubnis = pruefe({ identitaet: { weg: "web", benutzer: "eltern" }, mandant, recht: "lesen" }, {
    zugang: { benutzer: [{ name: "eltern", rechte: { [mandant]: "lesen" } }] },
    mandanten: { mandanten: [{ id: mandant }] },
  });
  assert.equal(erlaubnis.ok, true);
  const codes = [];
  const res = { writeHead: (code) => codes.push(code), end() {} };
  await dienst.behandle({ method: "PUT" }, res, "/api/inbox/lesend.csv", { kontext: erlaubnis.kontext });
  await dienst.behandle({ method: "GET" }, res, "/api/inbox", { kontext: erlaubnis.kontext });
  await assert.rejects(dienst.behandle({ method: "GET" }, res, "/api/inbox", { kontext: { ...erlaubnis.kontext } }), /Mandantenkontext/);
  assert.deepEqual(codes, [404, 200]);
});
