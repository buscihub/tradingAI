import { describe, expect, test } from "bun:test";
import { calcolaBenchmark, puntoPartenza } from "../src/benchmark.ts";
import type { Candle, Costi } from "../src/types.ts";

const H = 3600;
const T0 = 1_700_000_000;
const costi: Costi = { commissionePct: 0.25, slippagePct: 0.1 };
const senzaCosti: Costi = { commissionePct: 0, slippagePct: 0 };
const cand = (time: number, close: number): Candle => ({ time, open: close, high: close, low: close, close, volume: 1 });

// Tre coin con prezzi di partenza diversi; il giorno dopo ognuna si muove in modo diverso.
function mercato(): Record<string, Candle[]> {
  return {
    BTC: [cand(T0, 100), cand(T0 + 24 * H, 110)],
    ETH: [cand(T0, 50), cand(T0 + 24 * H, 40)],
    SOL: [cand(T0, 10), cand(T0 + 24 * H, 20)],
  };
}
const partenza = puntoPartenza(mercato(), T0, ["BTC", "ETH", "SOL"])!;

describe("benchmark buy and hold", () => {
  test("al punto di partenza i tre valori coincidono, pari al capitale meno i costi d'ingresso", () => {
    const b = calcolaBenchmark(mercato(), partenza, 120, costi);
    const v = [b.soloETH, b.soloBTC, b.unTerzo].map((c) => c![0]!.valore);
    expect(v[0]).toBeCloseTo(v[1]!, 9);
    expect(v[1]).toBeCloseTo(v[2]!, 9);
    // capitale / (1+commissione) / (1+slippage)
    expect(v[0]).toBeCloseTo(120 / 1.0025 / 1.001, 9);
    expect(b.soloBTC![0]!.time).toBe(T0);
  });

  test("senza costi il valore iniziale è esattamente il capitale", () => {
    const b = calcolaBenchmark(mercato(), partenza, 120, senzaCosti);
    expect(b.unTerzo![0]!.valore).toBeCloseTo(120, 9);
  });

  test("il giorno dopo i tre valori divergono e seguono le coin giuste", () => {
    const b = calcolaBenchmark(mercato(), partenza, 120, senzaCosti);
    expect(b.soloBTC![1]!.valore).toBeCloseTo(132, 9); // +10%
    expect(b.soloETH![1]!.valore).toBeCloseTo(96, 9); // -20%
    expect(b.unTerzo![1]!.valore).toBeCloseTo(40 * 1.1 + 40 * 0.8 + 40 * 2, 9);
  });

  test("i costi d'ingresso si applicano una volta sola, non a ogni punto", () => {
    const con = calcolaBenchmark(mercato(), partenza, 120, costi).soloBTC!;
    const senza = calcolaBenchmark(mercato(), partenza, 120, senzaCosti).soloBTC!;
    const rapporto0 = con[0]!.valore / senza[0]!.valore;
    expect(con[1]!.valore / senza[1]!.valore).toBeCloseTo(rapporto0, 12);
    // Valore assoluto: 120 / 1,0025 / 1,001 spesi in BTC, poi +10%.
    expect(con[1]!.valore).toBeCloseTo((120 / 1.0025 / 1.001) * 1.1, 9);
  });

  test("la partenza non si sposta aggiungendo candele", () => {
    const corto = calcolaBenchmark(mercato(), partenza, 120, costi);
    const m = mercato();
    m.BTC!.push(cand(T0 + 48 * H, 500));
    m.ETH!.push(cand(T0 + 48 * H, 5));
    m.SOL!.push(cand(T0 + 48 * H, 1));
    const lungo = calcolaBenchmark(m, partenza, 120, costi);
    for (const n of ["soloETH", "soloBTC", "unTerzo"] as const) {
      expect(lungo[n]!.slice(0, 2)).toEqual(corto[n]!);
      expect(lungo[n]!.length).toBe(3);
    }
  });

  test("le candele precedenti alla partenza non entrano nella curva", () => {
    const m = mercato();
    m.BTC!.unshift(cand(T0 - H, 1));
    const b = calcolaBenchmark(m, partenza, 120, costi);
    expect(b.soloBTC![0]!.time).toBe(T0);
    expect(b.soloBTC!.length).toBe(2);
  });

  test("dati mancanti: senza il prezzo di partenza di una coin quel benchmark è null, gli altri restano", () => {
    const parz = { time: T0, prezzi: { BTC: 100, ETH: 50 } };
    const b = calcolaBenchmark(mercato(), parz, 120, costi);
    expect(b.unTerzo).toBeNull();
    expect(b.soloBTC).not.toBeNull();
    expect(b.soloETH).not.toBeNull();
  });

  test("dati mancanti: se una coin non ha la candela a un istante, il punto di un terzo manca (nessun riporto)", () => {
    const m = mercato();
    m.SOL = [cand(T0, 10)]; // manca il giorno dopo
    const b = calcolaBenchmark(m, partenza, 120, senzaCosti);
    expect(b.unTerzo!.length).toBe(1);
    expect(b.soloBTC!.length).toBe(2); // BTC è completo: non risente di SOL
  });

  test("puntoPartenza: null se una coin non ha la candela, mai un prezzo inventato", () => {
    const m = mercato();
    m.ETH = [];
    expect(puntoPartenza(m, T0, ["BTC", "ETH"])).toBeNull();
    expect(puntoPartenza(mercato(), T0 + 5, ["BTC"])).toBeNull();
    expect(puntoPartenza(mercato(), T0, ["BTC", "SOL"])).toEqual({ time: T0, prezzi: { BTC: 100, SOL: 10 } });
  });

  test("capitale non valido: errore", () => {
    expect(() => calcolaBenchmark(mercato(), partenza, 0, costi)).toThrow();
  });

  test("buco a metà serie per una sola coin: unTerzo perde quel punto, le altre curve no (lunghezze diverse, unione per time)", () => {
    const m = mercato();
    m.BTC = [cand(T0, 100), cand(T0 + 12 * H, 105), cand(T0 + 24 * H, 110)];
    m.ETH = [cand(T0, 50), cand(T0 + 12 * H, 45), cand(T0 + 24 * H, 40)];
    m.SOL = [cand(T0, 10), cand(T0 + 24 * H, 20)]; // manca a metà
    const b = calcolaBenchmark(m, partenza, 120, senzaCosti);
    expect(b.soloBTC!.map((p) => p.time)).toEqual([T0, T0 + 12 * H, T0 + 24 * H]);
    expect(b.unTerzo!.map((p) => p.time)).toEqual([T0, T0 + 24 * H]);
  });

  test("prezzo di partenza 0, negativo o NaN: quel benchmark è null", () => {
    for (const cattivo of [0, -5, NaN]) {
      const b = calcolaBenchmark(mercato(), { time: T0, prezzi: { BTC: 100, ETH: cattivo, SOL: 10 } }, 120, costi);
      expect(b.soloETH).toBeNull();
      expect(b.unTerzo).toBeNull();
      expect(b.soloBTC).not.toBeNull();
    }
  });

  test("candela con close NaN dopo la partenza: scartata, niente NaN nella curva", () => {
    const m = mercato();
    m.BTC!.push(cand(T0 + 48 * H, NaN));
    const c = calcolaBenchmark(m, partenza, 120, costi).soloBTC!;
    expect(c.length).toBe(2);
    expect(c.every((p) => Number.isFinite(p.valore))).toBe(true);
  });

  test("due candele con lo stesso time nella stessa coin: errore, in qualsiasi ordine", () => {
    const m = mercato();
    m.BTC!.push(cand(T0 + 24 * H, 999));
    expect(() => calcolaBenchmark(m, partenza, 120, costi)).toThrow(/stesso time/);
    m.BTC!.reverse();
    expect(() => calcolaBenchmark(m, partenza, 120, costi)).toThrow(/stesso time/);
  });

  test("capitale NaN o negativo: errore; time di partenza non finito: errore", () => {
    expect(() => calcolaBenchmark(mercato(), partenza, NaN, costi)).toThrow();
    expect(() => calcolaBenchmark(mercato(), partenza, -1, costi)).toThrow();
    expect(() => calcolaBenchmark(mercato(), { ...partenza, time: NaN }, 120, costi)).toThrow();
  });
});
