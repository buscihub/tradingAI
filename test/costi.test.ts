import { describe, expect, test } from "bun:test";
import { acquista, costoGiroPct, prezzoEseguito, validaCosti, vendi } from "../src/costi.ts";
import type { Costi } from "../src/types.ts";

// Costi del conto dell'autore (config/strategia.json) e lo slippage prudente della ricerca (ADR-0018).
const base: Costi = { commissionePct: 0.25, slippagePct: 0.1 };
const prudente: Costi = { commissionePct: 0.25, slippagePct: 0.3 };

describe("prezzoEseguito", () => {
  test("lo slippage alza l'acquisto e abbassa la vendita", () => {
    expect(prezzoEseguito(100, "buy", base)).toBeCloseTo(100.1, 10);
    expect(prezzoEseguito(100, "sell", base)).toBeCloseTo(99.9, 10);
  });

  test("con slippage zero il prezzo non cambia", () => {
    const c = { commissionePct: 0.25, slippagePct: 0 };
    expect(prezzoEseguito(100, "buy", c)).toBe(100);
    expect(prezzoEseguito(100, "sell", c)).toBe(100);
  });
});

describe("acquista e vendi", () => {
  test("la commissione si applica sul controvalore e la quantità usa il prezzo peggiorato (A11)", () => {
    const a = acquista(40, 2000, base);
    const controvalore = a.quantita * a.prezzoEseguito;
    expect(a.speso).toBe(40);
    expect(a.prezzoEseguito).toBeCloseTo(2002, 10);
    expect(a.commissione).toBeCloseTo(controvalore * 0.0025, 12);
    expect(controvalore + a.commissione).toBeCloseTo(40, 12);
  });

  test("la vendita toglie lo slippage dal prezzo e la commissione dal controvalore", () => {
    const v = vendi(0.02, 2000, base);
    expect(v.lordo).toBeCloseTo(0.02 * 1998, 10);
    expect(v.commissione).toBeCloseTo(0.02 * 1998 * 0.0025, 12);
    expect(v.incasso).toBeCloseTo(v.lordo - v.commissione, 12);
  });

  // La verifica di A11: aprire e chiudere allo stesso prezzo dà un risultato negativo pari ai costi.
  for (const [nome, c] of [["slippage 0,1%", base], ["slippage 0,3%", prudente]] as const) {
    test(`giro allo stesso prezzo con ${nome}: perdita = costoGiroPct ≈ due commissioni più due slippage`, () => {
      const a = acquista(40, 2000, c);
      const v = vendi(a.quantita, 2000, c);
      const perditaPct = (1 - v.incasso / a.speso) * 100;
      expect(perditaPct).toBeGreaterThan(0);
      expect(perditaPct).toBeCloseTo(costoGiroPct(c), 10);
      // Lo scarto da 2f + 2s è del secondo ordine: meno di un centesimo di punto con questi costi.
      expect(Math.abs(perditaPct - 2 * (c.commissionePct + c.slippagePct))).toBeLessThan(0.01);
    });
  }

  test("costi zero: nessuna perdita", () => {
    const zero = { commissionePct: 0, slippagePct: 0 };
    const a = acquista(40, 2000, zero);
    expect(vendi(a.quantita, 2000, zero).incasso).toBeCloseTo(40, 10);
    expect(costoGiroPct(zero)).toBe(0);
  });

  test("quantità e incasso non sono mai negativi", () => {
    const caro = { commissionePct: 99, slippagePct: 99 };
    const a = acquista(10, 1, caro);
    expect(a.quantita).toBeGreaterThanOrEqual(0);
    expect(vendi(a.quantita, 1, caro).incasso).toBeGreaterThanOrEqual(0);
  });
});

describe("dati non validi → errore", () => {
  test("costi negativi, non finiti o dal 100% in su", () => {
    for (const c of [
      { commissionePct: -0.1, slippagePct: 0.1 },
      { commissionePct: 0.25, slippagePct: Number.NaN },
      { commissionePct: Number.POSITIVE_INFINITY, slippagePct: 0.1 },
      { commissionePct: 0.25, slippagePct: 100 },
    ]) {
      expect(() => validaCosti(c)).toThrow();
      expect(() => costoGiroPct(c)).toThrow();
    }
  });

  test("prezzo, importo o quantità non positivi", () => {
    expect(() => prezzoEseguito(0, "buy", base)).toThrow();
    expect(() => acquista(0, 2000, base)).toThrow();
    expect(() => acquista(40, -1, base)).toThrow();
    expect(() => vendi(0, 2000, base)).toThrow();
    expect(() => vendi(0.01, Number.NaN, base)).toThrow();
  });
});
