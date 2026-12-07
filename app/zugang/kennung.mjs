// @ts-check

/** @type {RegExp} */
export const MANDANT_MUSTER = /^MND-\d{3}$/;

/**
 * @param {string} s
 * @returns {boolean}
 */
export function istMandantenKennung(s) {
  return typeof s === "string" && MANDANT_MUSTER.test(s);
}

/**
 * @param {string[]} vorhandene
 * @returns {string}
 */
export function naechsteKennung(vorhandene) {
  let hoechste = 0;
  for (const kennung of vorhandene) {
    if (!istMandantenKennung(kennung)) throw new Error("Ungueltige Mandantenkennung");
    hoechste = Math.max(hoechste, Number(kennung.slice(4)));
  }
  if (hoechste === 999) throw new Error("Keine weitere Mandantenkennung verfuegbar");
  return `MND-${String(hoechste + 1).padStart(3, "0")}`;
}
