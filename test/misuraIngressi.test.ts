import { describe, expect, test } from "bun:test";
import { formattaMisura, misuraIngressi } from "../src/misuraIngressi.ts";
import { caricaStrategia, parseStrategia } from "../src/strategia.ts";
import type { Candle } from "../src/types.ts";

// Stessa strategia corta di valutatore.test.ts: le serie si verificano a mano.
const strategia = parseStrategia({
  ingresso: {
    tipo: "rsiIncrocio",
    rsi: { periodo: 14, sotto: 32 },
    medie: { tipo: "sma", breve: 2, lunga: 3 },
    volume: { periodo: 2, minimoRapporto: 1.25 },
    regimeBtc: null,
  },
  uscita: { presaProfittoPct: 8, stopPct: 6, maxCandele: 48, sottoEma: null },
  rischio: { quotaCapitalePct: 33, maxPosizioni: 3, perditaMaxGiornalieraPct: 3 },
  costi: { commissionePct: 0.25, slippagePct: 0.1 },
});

const ORA = 3600;
const candele = (chiusure: number[], volumi: number[] = chiusure.map(() => 100)): Candle[] =>
  chiusure.map((close, i) => ({ open: close, high: close, low: close, close, volume: volumi[i]!, time: i * ORA }));

// Venti candele in discesa da 30 a 11, poi un rimbalzo a 14 con volume doppio: l'unico "compra" è sull'ultima
// (RSI 18,75, SMA 2 sopra la 3 da quella candela, volume 2 volte la media). Vedi valutatore.test.ts.
const discesa = Array.from({ length: 20 }, (_, i) => 30 - i);
const conIngresso = candele([...discesa, 14], [...discesa.map(() => 100), 200]);

// Serie pseudo-casuale ma fissa (generatore congruenziale): niente Math.random nei test.
function casuali(n: number, seme = 7): Candle[] {
  let x = seme;
  const prossimo = () => (x = (x * 1103515245 + 12345) % 2147483648) / 2147483648;
  let prezzo = 100;
  return Array.from({ length: n }, (_, i) => {
    prezzo *= 1 + (prossimo() - 0.5) * 0.06;
    return { open: prezzo, high: prezzo, low: prezzo, close: prezzo, volume: prossimo() * 100, time: i * ORA };
  });
}

describe("misuraIngressi (Q9)", () => {
  test("una serie costruita per entrare una volta: un compra, sull'ultima candela", () => {
    const m = misuraIngressi("BTCUSDC", conIngresso, strategia, 500);
    expect(m.compra).toBe(1);
    expect(m.ingressi).toHaveLength(1);
    expect(m.ingressi[0]!.time).toBe(20 * ORA);
    expect(m.ingressi[0]!.prezzo).toBe(14);
    expect(m.tutteETre).toBe(1);
    expect(m.candele).toBe(21);
    expect(m.valutabili).toBe(7); // l'RSI a 14 periodi esiste dalla quindicesima candela
    expect(m.rsiOk).toBe(7); // serie tutta in discesa: RSI 0, poi 18,75
    expect(m.incrocioSu).toBe(1);
    expect(m.rsiAgliIncroci.minimo).toBeCloseTo(18.75, 10);
    expect(m.rsiAgliIncroci.sottoSoglia).toBe(1);
  });

  test("serie piatta: nessun compra, nessun incrocio", () => {
    const m = misuraIngressi("ETHUSDC", candele(Array(60).fill(50)), strategia, 500);
    expect(m.compra).toBe(0);
    expect(m.incrocioSu).toBe(0);
    expect(m.rsiOk).toBe(0); // RSI 50 per convenzione
    expect(m.rsiAgliIncroci.minimo).toBeNull();
    expect(m.valutabili).toBe(60 - 14);
  });

  test("la diagnostica è coerente con valuta: tutte e tre le condizioni = compra", () => {
    const larga = parseStrategia({ ...strategia, ingresso: { ...strategia.ingresso, rsi: { periodo: 14, sotto: 60 } } });
    const m = misuraIngressi("SOLUSDC", casuali(800), larga, 100);
    expect(m.compra).toBeGreaterThan(0); // altrimenti il confronto non proverebbe niente
    expect(m.tutteETre).toBe(m.compra);
    expect(m.rsiEIncrocio).toBeGreaterThanOrEqual(m.tutteETre);
    expect(m.incrocioSu).toBeGreaterThanOrEqual(m.rsiEIncrocio);
  });

  test("deterministica, e non tocca le candele", () => {
    const dati = casuali(400);
    const copia = structuredClone(dati);
    const s = caricaStrategia("config/strategia-partenza.json");
    expect(misuraIngressi("BTCUSDC", dati, s, 200)).toEqual(misuraIngressi("BTCUSDC", dati, s, 200));
    expect(dati).toEqual(copia);
  });

  test("la finestra limita la vista: con finestra corta gli indicatori non sono calcolabili", () => {
    const m = misuraIngressi("BTCUSDC", conIngresso, strategia, 10); // l'RSI a 14 vuole 15 candele
    expect(m.valutabili).toBe(0);
    expect(m.compra).toBe(0);
    expect(() => misuraIngressi("BTCUSDC", conIngresso, strategia, 1)).toThrow(/finestra/);
  });

  test("serie vuota e candele senza scambi", () => {
    const vuota = misuraIngressi("BTCUSDC", [], strategia, 500);
    expect(vuota.candele).toBe(0);
    expect(vuota.da).toBeNull();
    const m = misuraIngressi("BTCUSDC", candele([1, 1, 1], [0, 5, 0]), strategia, 500);
    expect(m.volumeZero).toBe(2);
  });

  test("il testo riporta il conteggio e gli ingressi", () => {
    const testo = formattaMisura(misuraIngressi("BTCUSDC", conIngresso, strategia, 500), strategia);
    expect(testo).toContain('"compra" da valuta: 1');
    expect(testo).toContain("ingresso 1970-01-01 20:00 a 14");
    expect(formattaMisura(misuraIngressi("BTCUSDC", [], strategia, 500), strategia)).toContain("nessun incrocio");
  });

  test("misura solo la strategia di partenza: il filtro di regime → errore", () => {
    const filtro = caricaStrategia("config/strategia.json");
    expect(() => misuraIngressi("BTCUSDC", conIngresso, filtro, 500)).toThrow('variante "rsiIncrocio"');
    const conRegime = parseStrategia({
      ...strategia,
      ingresso: { ...strategia.ingresso, regimeBtc: { mediaPeriodo: 4800, variazionePeriodo: 8760 } },
    });
    expect(() => misuraIngressi("BTCUSDC", conIngresso, conRegime, 500)).toThrow("senza regime");
  });
});
