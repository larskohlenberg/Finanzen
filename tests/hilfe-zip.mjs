import assert from "node:assert/strict";
import { crc32 } from "node:zlib";

// Minimaler Leser fuer stored-ZIPs: geht das zentrale Verzeichnis durch und
// prueft lokale Koepfe, Laengen und CRC.
export function leseZip(puffer) {
  const ende = puffer.length - 22;
  assert.equal(puffer.readUInt32LE(ende), 0x06054b50);
  const anzahl = puffer.readUInt16LE(ende + 10);
  let pos = puffer.readUInt32LE(ende + 16);
  const dateien = new Map();
  for (let i = 0; i < anzahl; i += 1) {
    assert.equal(puffer.readUInt32LE(pos), 0x02014b50);
    const pruefsumme = puffer.readUInt32LE(pos + 16);
    const groesse = puffer.readUInt32LE(pos + 24);
    const nameLaenge = puffer.readUInt16LE(pos + 28);
    const offset = puffer.readUInt32LE(pos + 42);
    const name = puffer.subarray(pos + 46, pos + 46 + nameLaenge).toString("utf8");
    assert.equal(puffer.readUInt32LE(offset), 0x04034b50);
    assert.equal(puffer.readUInt16LE(offset + 6) & 0x0800, 0x0800, "UTF-8-Flag");
    const start = offset + 30 + puffer.readUInt16LE(offset + 26);
    const inhalt = puffer.subarray(start, start + groesse);
    assert.equal(crc32(inhalt), pruefsumme, `CRC ${name}`);
    dateien.set(name, inhalt.toString("utf8"));
    pos += 46 + nameLaenge;
  }
  return dateien;
}

