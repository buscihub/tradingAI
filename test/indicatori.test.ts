import { describe, expect, test } from "bun:test";
import { ema, emaSerie, incrocio, rapportoVolume, rsi, sma, smaSerie } from "../src/indicatori.ts";
import type { Candle } from "../src/types.ts";

const candela = (volume: number, i = 0): Candle => ({ open: 100, high: 110, low: 90, close: 100, volume, time: i * 3600 });

describe("media semplice", () => {
  test("ultimi 3 di [1..5] → (3+4+5)/3 = 4", () => {
    expect(sma([1, 2, 3, 4, 5], 3)).toBe(4);
    expect(smaSerie([1, 2, 3, 4, 5], 3)).toEqual([null, null, 2, 3, 4]);
  });
  test("finestra più grande dei dati → null", () => {
    expect(sma([1, 2], 3)).toBeNull();
  });
});

describe("media esponenziale", () => {
  test("[2,4,6,8,10] n=3: seme (2+4+6)/3=4, k=0,5 → 6 → 8", () => {
    expect(emaSerie([2, 4, 6, 8, 10], 3)).toEqual([null, null, 4, 6, 8]);
    expect(ema([2, 4, 6, 8, 10], 3)).toBe(8);
  });
  test("dati insufficienti → null", () => {
    expect(ema([1, 2], 3)).toBeNull();
  });
});

describe("RSI di Wilder", () => {
  // Variazioni +1 −1 +2 +1 −1, n=3. Medie iniziali: guadagni 3/3=1, perdite 1/3.
  // Dopo +1: G=(1·2+1)/3=1, P=(1/3·2+0)/3=2/9. Dopo −1: G=(1·2+0)/3=2/3, P=(2/9·2+1)/3=13/27.
  // RS = (2/3)/(13/27) = 18/13 → RSI = 100 − 100·13/31 ≈ 58,065.
  const serie = [10, 11, 10, 12, 13, 12];
  test("valore calcolato a mano", () => {
    expect(rsi(serie, 3)).toBeCloseTo(100 - (100 * 13) / 31, 9);
    expect(rsi(serie, 3)).toBeCloseTo(58.065, 3);
  });
  test("non è la media semplice mobile (che qui darebbe 75)", () => {
    // Ultime 3 variazioni +2 +1 −1: G=1, P=1/3 → RS=3 → RSI=75.
    expect(Math.abs(rsi(serie, 3)! - 75)).toBeGreaterThan(15);
  });
  test("solo rialzi → 100, serie piatta → 50", () => {
    expect(rsi([1, 2, 3, 4, 5], 3)).toBe(100);
    expect(rsi([5, 5, 5, 5, 5], 3)).toBe(50);
  });
  test("servono n+1 valori", () => {
    expect(rsi([1, 2, 3], 3)).toBeNull();
    expect(rsi([1, 2, 3, 4], 3)).not.toBeNull();
  });
});

describe("rapporto di volume", () => {
  test("[10,20,30,60] n=3 → 60 / ((10+20+30)/3) = 3, l'ultima è esclusa dalla media", () => {
    expect(rapportoVolume([10, 20, 30, 60].map(candela), 3)).toBe(3);
  });
  test("usa solo le ultime n+1 candele", () => {
    expect(rapportoVolume([999, 10, 20, 30, 60].map(candela), 3)).toBe(3);
  });
  test("media zero o dati insufficienti → null", () => {
    expect(rapportoVolume([0, 0, 0, 5].map(candela), 3)).toBeNull();
    expect(rapportoVolume([10, 20, 30].map(candela), 3)).toBeNull();
  });
});

describe("incrocio", () => {
  test("verso l'alto partendo da uguali", () => expect(incrocio([1, 2, 3], [2, 2, 2])).toBe("su"));
  test("verso il basso partendo da uguali", () => expect(incrocio([3, 2, 1], [2, 2, 2])).toBe("giu"));
  test("incrocio netto, da sotto a sopra e viceversa", () => {
    expect(incrocio([1, 3], [2, 2])).toBe("su");
    expect(incrocio([3, 1], [2, 2])).toBe("giu");
  });
  test("a sempre sopra → niente", () => expect(incrocio([5, 6, 7], [2, 2, 2])).toBeNull());
  test("uguali su entrambe le candele → niente", () => expect(incrocio([2, 2], [2, 2])).toBeNull());
  test("null negli ultimi due punti → niente", () => {
    expect(incrocio([1, null, 3], [2, 2, 2])).toBeNull();
    expect(incrocio([1, 2, null], [2, 2, 2])).toBeNull();
  });
  test("serie di lunghezza diversa o troppo corte → niente", () => {
    expect(incrocio([1, 3], [2])).toBeNull();
    expect(incrocio([3], [2])).toBeNull();
  });
});

describe("robustezza e purezza", () => {
  test("periodo non valido → null", () => {
    expect(sma([1, 2, 3], 0)).toBeNull();
    expect(ema([1, 2, 3], 2.5)).toBeNull();
    expect(rsi([1, 2, 3, 4], -1)).toBeNull();
    expect(rapportoVolume([1, 2, 3].map(candela), 0)).toBeNull();
  });
  test("input vuoto → null", () => {
    expect(sma([], 3)).toBeNull();
    expect(ema([], 3)).toBeNull();
    expect(rsi([], 3)).toBeNull();
    expect(rapportoVolume([], 3)).toBeNull();
  });
  test("NaN o Infinity nella finestra → null, mai NaN", () => {
    expect(sma([1, NaN, 3], 3)).toBeNull();
    expect(ema([1, 2, Infinity], 3)).toBeNull();
    expect(rsi([1, 2, NaN, 4, 5], 3)).toBeNull();
    expect(rapportoVolume([10, NaN, 30, 40].map(candela), 3)).toBeNull();
    expect(incrocio([1, NaN], [2, 2])).toBeNull();
  });
  test("stessi argomenti, stesso risultato, input intatto", () => {
    const prezzi = [10, 11, 10, 12, 13, 12, 14];
    const copia = structuredClone(prezzi);
    const primo = [sma(prezzi, 3), ema(prezzi, 3), rsi(prezzi, 3), emaSerie(prezzi, 3)];
    const secondo = [sma(prezzi, 3), ema(prezzi, 3), rsi(prezzi, 3), emaSerie(prezzi, 3)];
    expect(secondo).toEqual(primo);
    expect(prezzi).toEqual(copia);
  });
});
