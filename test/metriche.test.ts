import { describe, expect, test } from "bun:test";
import * as m from "../src/metriche.ts";
import type { Curva, NomeBenchmark, OperazioneChiusa } from "../src/types.ts";

const H = 3600;
function op(p: Partial<OperazioneChiusa> & { risultato: number }): OperazioneChiusa {
  return {
    id: "x", mercato: "BTC/USDC", quantita: 1, prezzoIngresso: 100, prezzoUscita: 100,
    tempoIngresso: 0, tempoUscita: H, durataSecondi: H, risultatoPct: p.risultato, commissioni: 0.5,
    motivoIngresso: "", motivoUscita: "", ...p,
  };
}
const curva = (...valori: number[]): Curva => valori.map((valore, i) => ({ time: i * H, valore }));

describe("senza operazioni chiuse", () => {
  test("tutto ciò che riguarda le operazioni è null, mai 0", () => {
    const c = curva(120, 130);
    for (const v of [
      m.operazioniChiuse([]), m.vincenti([]), m.perdenti([]), m.winRate([]), m.miglioreOperazionePct([]),
      m.peggioreOperazionePct([]), m.risultatoMedioVincenti([]), m.risultatoMedioPerdenti([]),
      m.commissioniTotali([]), m.durataMediaSecondi([]), m.tempoInPosizionePct([], c),
    ]) expect(v).toBeNull();
  });
});

describe("capitale e variazione", () => {
  test("ultimo valore e variazione dal primo", () => {
    expect(m.capitaleAttuale(curva(120, 90, 132))).toBe(132);
    expect(m.variazionePct(curva(120, 90, 132))).toBeCloseTo(10, 10);
  });
  test("curva vuota o con un solo punto: null", () => {
    expect(m.capitaleAttuale([])).toBeNull();
    expect(m.variazionePct([])).toBeNull();
    expect(m.variazionePct(curva(120))).toBeNull();
  });
  test("punti non finiti: null, mai NaN", () => {
    expect(m.capitaleAttuale(curva(120, NaN))).toBeNull();
    expect(m.capitaleAttuale(curva(120, Infinity))).toBeNull();
    expect(m.variazionePct(curva(120, NaN, 130))).toBeNull();
    expect(m.variazionePct(curva(120, Infinity))).toBeNull();
  });
  test("variazione con valori non tondi", () => {
    expect(m.variazionePct(curva(119.37, 124.81))).toBeCloseTo((124.81 / 119.37 - 1) * 100, 10);
  });
  test("valore iniziale zero: null, non infinito", () => {
    expect(m.variazionePct(curva(0, 10))).toBeNull();
  });
});

describe("benchmark", () => {
  const bench: Record<NomeBenchmark, Curva> = {
    soloETH: curva(120, 150), soloBTC: curva(120, 108), unTerzo: curva(120),
  };
  test("variazione e differenza strategia meno benchmark", () => {
    const r = m.confrontoBenchmark(curva(120, 132), bench);
    expect(r.soloETH.variazionePct).toBeCloseTo(25, 10);
    expect(r.soloETH.differenzaPct).toBeCloseTo(-15, 10);
    expect(r.soloBTC.differenzaPct).toBeCloseTo(20, 10);
  });
  test("benchmark non calcolabile: entrambi null", () => {
    expect(m.confrontoBenchmark(curva(120, 132), bench).unTerzo).toEqual({ variazionePct: null, differenzaPct: null });
  });
  test("strategia non calcolabile: differenza null, benchmark sì", () => {
    const r = m.confrontoBenchmark([], bench);
    expect(r.soloETH.differenzaPct).toBeNull();
    expect(r.soloETH.variazionePct).toBeCloseTo(25, 10);
  });
});

describe("operazioni", () => {
  const ops = [
    op({ risultato: 10, risultatoPct: 8, commissioni: 1, durataSecondi: 2 * H }),
    op({ risultato: -4, risultatoPct: -3, commissioni: 2, durataSecondi: 4 * H }),
    op({ risultato: 6, risultatoPct: 5, commissioni: 1.5, durataSecondi: 3 * H }),
    op({ risultato: 0, risultatoPct: 0, commissioni: 0.5, durataSecondi: 3 * H }),
  ];
  test("conteggi e win rate (il pareggio non è né vincente né perdente)", () => {
    expect(m.operazioniChiuse(ops)).toBe(4);
    expect(m.vincenti(ops)).toBe(2);
    expect(m.perdenti(ops)).toBe(1);
    expect(m.winRate(ops)).toBe(50);
  });
  test("miglior e peggior operazione in percentuale", () => {
    expect(m.miglioreOperazionePct(ops)).toBe(8);
    expect(m.peggioreOperazionePct(ops)).toBe(-3);
  });
  test("risultato medio di vincenti e perdenti", () => {
    expect(m.risultatoMedioVincenti(ops)).toBe(8);
    expect(m.risultatoMedioPerdenti(ops)).toBe(-4);
  });
  test("solo vincenti: la media delle perdenti è null", () => {
    expect(m.risultatoMedioPerdenti([op({ risultato: 3 })])).toBeNull();
    expect(m.risultatoMedioVincenti([op({ risultato: -3 })])).toBeNull();
  });
  test("miglior e peggior operazione su un array enorme (niente overflow dello stack)", () => {
    const tante = Array.from({ length: 300_000 }, (_, i) => op({ risultato: 1, risultatoPct: i - 1000 }));
    expect(m.miglioreOperazionePct(tante)).toBe(298_999);
    expect(m.peggioreOperazionePct(tante)).toBe(-1000);
  });
  test("commissioni totali e durata media", () => {
    expect(m.commissioniTotali(ops)).toBeCloseTo(5, 10);
    expect(m.durataMediaSecondi(ops)).toBe(3 * H);
  });
});

describe("drawdown massimo", () => {
  test("discesa dal picco, non dal primo valore", () => {
    // picco 150, minimo successivo 90 → -40%
    expect(m.drawdownMassimoPct(curva(100, 150, 120, 90, 130))).toBeCloseTo(40, 10);
  });
  test("sceglie la discesa più profonda tra più discese", () => {
    // 100→90 (10%) poi 200→150 (25%)
    expect(m.drawdownMassimoPct(curva(100, 90, 200, 150, 210))).toBeCloseTo(25, 10);
  });
  test("il minimo prima del picco non conta", () => {
    expect(m.drawdownMassimoPct(curva(100, 50, 200, 190))).toBeCloseTo(50, 10);
    expect(m.drawdownMassimoPct(curva(50, 100, 200, 190))).toBeCloseTo(5, 10);
  });
  test("curva sempre in salita: 0; vuota: null", () => {
    expect(m.drawdownMassimoPct(curva(100, 110, 120))).toBe(0);
    expect(m.drawdownMassimoPct([])).toBeNull();
  });
  test("un solo punto: 0", () => {
    expect(m.drawdownMassimoPct(curva(100))).toBe(0);
  });
  test("curva piatta: 0", () => {
    expect(m.drawdownMassimoPct(curva(100, 100, 100))).toBe(0);
  });
  test("picco a zero o negativo: niente divisione, drawdown 0", () => {
    expect(m.drawdownMassimoPct(curva(0, 0, 0))).toBe(0);
    expect(m.drawdownMassimoPct(curva(-5, -10, -2))).toBe(0);
  });
  test("valori non tondi", () => {
    // picco 123,45 → minimo 98,76: (1 - 98,76/123,45) * 100
    expect(m.drawdownMassimoPct(curva(100.1, 123.45, 110.3, 98.76, 120))).toBeCloseTo(20, 1);
    expect(m.drawdownMassimoPct(curva(100.1, 123.45, 110.3, 98.76, 120))).toBeCloseTo((1 - 98.76 / 123.45) * 100, 10);
  });
  test("punti non finiti: null, mai NaN", () => {
    expect(m.drawdownMassimoPct(curva(100, NaN, 90))).toBeNull();
    expect(m.drawdownMassimoPct(curva(100, Infinity, 90))).toBeNull();
  });
});

describe("tempo con una posizione aperta", () => {
  const c = curva(1, 1, 1, 1, 1); // finestra 0 .. 4H
  test("un'operazione su metà della finestra", () => {
    expect(m.tempoInPosizionePct([op({ risultato: 1, tempoIngresso: 0, tempoUscita: 2 * H })], c)).toBe(50);
  });
  test("operazioni sovrapposte su coin diverse contano una volta sola", () => {
    const o = [
      op({ risultato: 1, tempoIngresso: 0, tempoUscita: 2 * H }),
      op({ risultato: 1, tempoIngresso: H, tempoUscita: 3 * H }),
    ];
    expect(m.tempoInPosizionePct(o, c)).toBe(75);
  });
  test("operazioni disgiunte si sommano; fuori finestra si ritagliano", () => {
    const o = [
      op({ risultato: 1, tempoIngresso: -2 * H, tempoUscita: H }),
      op({ risultato: 1, tempoIngresso: 3 * H, tempoUscita: 9 * H }),
    ];
    expect(m.tempoInPosizionePct(o, c)).toBe(50);
  });
  test("finestra nulla: null", () => {
    expect(m.tempoInPosizionePct([op({ risultato: 1 })], curva(1))).toBeNull();
  });
  test("curva vuota con operazioni: null", () => {
    expect(m.tempoInPosizionePct([op({ risultato: 1 })], [])).toBeNull();
  });
  test("due punti con lo stesso time: finestra nulla, null", () => {
    const stessa: Curva = [{ time: H, valore: 1 }, { time: H, valore: 2 }];
    expect(m.tempoInPosizionePct([op({ risultato: 1 })], stessa)).toBeNull();
  });
  test("operazione tutta fuori finestra: 0", () => {
    expect(m.tempoInPosizionePct([op({ risultato: 1, tempoIngresso: 10 * H, tempoUscita: 12 * H })], c)).toBe(0);
  });
  test("operazione contenuta in un'altra: conta una volta sola", () => {
    const o = [
      op({ risultato: 1, tempoIngresso: 0, tempoUscita: 3 * H }),
      op({ risultato: 1, tempoIngresso: H, tempoUscita: 2 * H }),
    ];
    expect(m.tempoInPosizionePct(o, c)).toBe(75);
  });
  test("tempoUscita prima di tempoIngresso: dato incoerente, ignorata", () => {
    expect(m.tempoInPosizionePct([op({ risultato: 1, tempoIngresso: 3 * H, tempoUscita: H })], c)).toBe(0);
  });
  test("frazione non tonda", () => {
    expect(m.tempoInPosizionePct([op({ risultato: 1, tempoIngresso: 0, tempoUscita: H })], curva(1, 1, 1)))
      .toBeCloseTo(50, 10);
    expect(m.tempoInPosizionePct([op({ risultato: 1, tempoIngresso: 0, tempoUscita: H })], c.slice(0, 4)))
      .toBeCloseTo(100 / 3, 10);
  });
});
