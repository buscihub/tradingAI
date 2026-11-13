import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { rsi } from "../src/indicatori.ts";
import { caricaStrategia, parseStrategia, type Strategia } from "../src/strategia.ts";
import type { Candle } from "../src/types.ts";
import { fmt, valuta, type PosizioneAperta } from "../src/valutatore.ts";

// Strategia di prova con medie corte, così le serie si costruiscono e si verificano a mano.
// I numeri veri stanno in config/strategia.json: c'è un test anche su quelli, in fondo.
const strategia = parseStrategia({
  ingresso: {
    rsi: { periodo: 14, sotto: 32 },
    medie: { tipo: "sma", breve: 2, lunga: 3 },
    volume: { periodo: 2, minimoRapporto: 1.25 },
  },
  uscita: { presaProfittoPct: 8, stopPct: 6, maxCandele: 48 },
  rischio: { quotaCapitalePct: 33, maxPosizioni: 3, perditaMaxGiornalieraPct: 3 },
  costi: { commissionePct: 0.25, slippagePct: 0.1 },
});

const ORA = 3600;
const candele = (chiusure: number[], volumi: number[] = chiusure.map(() => 100)): Candle[] =>
  chiusure.map((close, i) => ({ open: close, high: close, low: close, close, volume: volumi[i], time: i * ORA }));

// Venti candele in discesa da 30 a 11, poi un rimbalzo a 14.
// RSI(14) di Wilder: perdita media 13/14, guadagno medio 3/14 → RS = 3/13 → RSI = 18,75 (sotto 32).
// SMA2 11,5 → 12,5 e SMA3 12 → 12,33: la breve passa sopra la lunga sull'ultima candela.
const discesa = Array.from({ length: 20 }, (_, i) => 30 - i);
const chiusureIngresso = [...discesa, 14];
const volumiIngresso = [...discesa.map(() => 100), 200]; // ultima 200 contro la media 100 delle due precedenti: 2

describe("ingresso", () => {
  test("tutte e tre le condizioni sulla stessa candela → compra, con motivo e valori", () => {
    const s = valuta("BTCUSDC", candele(chiusureIngresso, volumiIngresso), null, strategia);
    expect(s).not.toBeNull();
    expect(s!.azione).toBe("compra");
    expect(s!.mercato).toBe("BTCUSDC");
    expect(s!.prezzo).toBe(14);
    expect(s!.motivo).toBe(
      "RSI a 18,8 sotto la soglia di 32, SMA 2 sopra la 3 da questa candela, volume 2 volte la media delle 2 precedenti",
    );
    expect(s!.condizioni.map((c) => c.nome)).toEqual(["rsi", "incrocioMedie", "rapportoVolume"]);
    expect(s!.condizioni[0].valore).toBeCloseTo(18.75, 9);
    expect(s!.condizioni.every((c) => c.ok)).toBe(true);
  });

  test("con le medie esponenziali la stessa serie incrocia lo stesso", () => {
    const ema = { ...strategia, ingresso: { ...strategia.ingresso, medie: { tipo: "ema" as const, breve: 2, lunga: 3 } } };
    const s = valuta("BTCUSDC", candele(chiusureIngresso, volumiIngresso), null, ema);
    expect(s?.motivo).toContain("EMA 2 sopra la 3");
  });

  test("ne vale una sola (RSI basso, nessun incrocio, volume piatto) → null", () => {
    expect(valuta("BTCUSDC", candele(discesa), null, strategia)).toBeNull();
  });

  test("due su tre: RSI e incrocio sì, volume no → null", () => {
    expect(valuta("BTCUSDC", candele(chiusureIngresso), null, strategia)).toBeNull();
  });

  test("valide ma su candele diverse: volume alto sulla penultima, incrocio sull'ultima → null", () => {
    const volumi = [...discesa.slice(0, -1).map(() => 100), 200, 100];
    const serie = candele(chiusureIngresso, volumi);
    // Sulla penultima il volume c'è (200 su 100) ma l'incrocio no; sull'ultima l'incrocio c'è ma il volume è 100/150.
    expect(valuta("BTCUSDC", serie.slice(0, -1), null, strategia)).toBeNull();
    expect(valuta("BTCUSDC", serie, null, strategia)).toBeNull();
  });

  // Variante della strategia con un solo campo di ingresso cambiato.
  const conIngresso = (ingresso: Partial<Strategia["ingresso"]>): Strategia => ({
    ...strategia,
    ingresso: { ...strategia.ingresso, ...ingresso },
  });

  test("RSI alto, incrocio e volume sì → null", () => {
    const s = conIngresso({ rsi: { periodo: 14, sotto: 10 } });
    expect(valuta("BTCUSDC", candele(chiusureIngresso, volumiIngresso), null, s)).toBeNull();
  });

  test("RSI e volume sì, nessun incrocio → null", () => {
    expect(valuta("BTCUSDC", candele(discesa, [...discesa.slice(1).map(() => 100), 200]), null, strategia)).toBeNull();
  });

  test("RSI esattamente alla soglia → non scatta (sotto vuol dire strettamente sotto)", () => {
    const soglia = rsi(chiusureIngresso, 14)!;
    const s = conIngresso({ rsi: { periodo: 14, sotto: soglia } });
    expect(valuta("BTCUSDC", candele(chiusureIngresso, volumiIngresso), null, s)).toBeNull();
  });

  test("volume esattamente al minimo → scatta (almeno vuol dire maggiore o uguale)", () => {
    const s = conIngresso({ volume: { periodo: 2, minimoRapporto: 2 } });
    expect(valuta("BTCUSDC", candele(chiusureIngresso, volumiIngresso), null, s)?.azione).toBe("compra");
  });

  test("medie uguali sulla penultima e breve sopra sull'ultima → è un incrocio", () => {
    // Su 13: SMA2 = SMA3 = 12. Su 15: SMA2 14, SMA3 13. RSI(14) ≈ 24,3.
    const serie = candele([...discesa, 13, 15], [...discesa.map(() => 100), 100, 200]);
    expect(valuta("BTCUSDC", serie, null, strategia)?.azione).toBe("compra");
  });

  test("dati insufficienti per l'RSI a 14 → null, mai una decisione su dati parziali", () => {
    const corte = candele(chiusureIngresso.slice(-10), volumiIngresso.slice(-10));
    expect(valuta("BTCUSDC", corte, null, strategia)).toBeNull();
  });

  test("nessuna candela → null", () => {
    expect(valuta("BTCUSDC", [], null, strategia)).toBeNull();
  });
});

describe("uscita", () => {
  const posizione: PosizioneAperta = { mercato: "ETHUSDC", prezzoIngresso: 100, tempoIngresso: 0 };
  // n candele dopo quella di ingresso (time 0), l'ultima con la chiusura data.
  const dopo = (n: number, ultima: number) => candele([100, ...Array.from({ length: n - 1 }, () => 100), ultima]);

  test("presa di profitto: +8,5% → vendi, con il netto stimato dopo due commissioni e due slippage", () => {
    const s = valuta("ETHUSDC", dopo(5, 108.5), posizione, strategia);
    expect(s?.azione).toBe("vendi");
    expect(s!.prezzo).toBe(108.5);
    expect(s!.motivo).toBe(
      "presa di profitto: chiusura a 108,5, +8,5% dall'ingresso a 100, oltre la soglia di +8%; netto stimato dopo i costi +7,8%",
    );
    const netto = s!.condizioni.find((c) => c.nome === "nettoStimatoPct")!;
    expect(netto.valore).toBeCloseTo(8.5 - 2 * (0.25 + 0.1), 9);
    expect(netto.soglia).toBeNull();
  });

  test("stop: -7% → vendi", () => {
    const s = valuta("ETHUSDC", dopo(5, 93), posizione, strategia);
    expect(s?.azione).toBe("vendi");
    expect(s!.motivo).toStartWith("stop di perdita: chiusura a 93, -7% dall'ingresso a 100, oltre la soglia di -6%");
  });

  test("stop esattamente alla soglia (-6%) → scatta", () => {
    expect(valuta("ETHUSDC", dopo(5, 94), posizione, strategia)?.motivo).toStartWith("stop di perdita");
  });

  test("stop esattamente alla soglia anche quando la virgola mobile sbaglia (7 → 6,58)", () => {
    // (6,58/7 − 1)·100 = −5,999999999999995 senza arrotondamento.
    const da7: PosizioneAperta = { ...posizione, prezzoIngresso: 7 };
    const serie = candele([7, 7, 6.58]);
    expect(valuta("ETHUSDC", serie, da7, strategia)?.motivo).toStartWith("stop di perdita: chiusura a 6,58, -6%");
  });

  test("presa di profitto esattamente alla soglia (+8%) → scatta", () => {
    const da7: PosizioneAperta = { ...posizione, prezzoIngresso: 7 };
    expect(valuta("ETHUSDC", candele([7, 7, 7.56]), da7, strategia)?.motivo).toStartWith("presa di profitto");
  });

  test("uscita per tempo: 48 candele dopo l'ingresso senza stop né presa → vendi", () => {
    const s = valuta("ETHUSDC", dopo(48, 101), posizione, strategia);
    expect(s?.motivo).toStartWith("uscita per tempo: 48 candele dall'ingresso, limite 48");
    expect(valuta("ETHUSDC", dopo(47, 101), posizione, strategia)).toBeNull();
  });

  test("presa di profitto e tempo insieme → vince la presa", () => {
    expect(valuta("ETHUSDC", dopo(60, 110), posizione, strategia)?.motivo).toStartWith("presa di profitto");
  });

  test("uscita per tempo in leggera perdita: esce lo stesso, e lo dice", () => {
    const s = valuta("ETHUSDC", dopo(48, 97), posizione, strategia);
    expect(s?.motivo).toBe(
      "uscita per tempo: 48 candele dall'ingresso, limite 48; chiusura a 97, -3% dall'ingresso a 100; " +
        "netto stimato dopo i costi -3,7%",
    );
  });

  test("un movimento che si arrotonda a zero non ha segno: 0%, non +0%", () => {
    expect(valuta("ETHUSDC", dopo(48, 100.04), posizione, strategia)?.motivo).toContain("chiusura a 100,04, 0% dall'ingresso");
  });

  test("ingresso dopo l'ultima candela ricevuta → zero candele trascorse, nessuna uscita per tempo", () => {
    const futura: PosizioneAperta = { ...posizione, tempoIngresso: 1000 * ORA };
    expect(valuta("ETHUSDC", dopo(60, 100), futura, strategia)).toBeNull();
  });

  test("stop e tempo insieme → vince lo stop", () => {
    const s = valuta("ETHUSDC", dopo(60, 90), posizione, strategia);
    expect(s?.motivo).toStartWith("stop di perdita");
    expect(s!.condizioni.find((c) => c.nome === "candeleTrascorse")!.ok).toBe(true);
  });

  test("le candele prima dell'ingresso non contano per il tempo", () => {
    const serie = candele(Array.from({ length: 100 }, () => 100));
    const tardi: PosizioneAperta = { ...posizione, tempoIngresso: 90 * ORA }; // 9 candele dopo
    expect(valuta("ETHUSDC", serie, tardi, strategia)).toBeNull();
  });

  test("posizione aperta senza uscite → null, anche se le condizioni di ingresso valgono", () => {
    const serie = candele(chiusureIngresso, volumiIngresso);
    const aperta: PosizioneAperta = { mercato: "BTCUSDC", prezzoIngresso: 14, tempoIngresso: 19 * ORA };
    expect(valuta("BTCUSDC", serie, aperta, strategia)).toBeNull();
  });

  test("prezzo di ingresso non valido → errore: un null terrebbe aperta la posizione per sempre", () => {
    for (const prezzoIngresso of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => valuta("ETHUSDC", dopo(60, 50), { ...posizione, prezzoIngresso }, strategia)).toThrow(
        "prezzo d'ingresso non valido",
      );
    }
  });

  test("chiusura non valida → null, si aspetta la candela successiva", () => {
    expect(valuta("ETHUSDC", dopo(60, Number.NaN), posizione, strategia)).toBeNull();
  });

  test("posizione di un'altra coin → errore, non un null che la nasconde", () => {
    expect(() => valuta("BTCUSDC", dopo(5, 100), posizione, strategia)).toThrow("posizione su ETHUSDC");
  });
});

describe("purezza", () => {
  test("due chiamate identiche → risultati identici, argomenti intatti", () => {
    const casi: [Candle[], PosizioneAperta | null][] = [
      [candele(chiusureIngresso, volumiIngresso), null],
      [candele([100, 100, 93]), { mercato: "BTCUSDC", prezzoIngresso: 100, tempoIngresso: 0 }],
      [candele(discesa), null],
    ];
    for (const [serie, pos] of casi) {
      const prima = structuredClone({ serie, pos, strategia });
      const a = valuta("BTCUSDC", serie, pos, strategia);
      const b = valuta("BTCUSDC", serie, pos, strategia);
      expect(a).toEqual(b);
      expect({ serie, pos, strategia }).toEqual(prima);
    }
  });

  test("mille chiamate, un solo risultato", () => {
    const serie = candele(chiusureIngresso, volumiIngresso);
    const atteso = JSON.stringify(valuta("BTCUSDC", serie, null, strategia));
    for (let i = 0; i < 1000; i++) expect(JSON.stringify(valuta("BTCUSDC", serie, null, strategia))).toBe(atteso);
  });

  test("il modulo non importa file, rete né orologio", () => {
    const sorgente = readFileSync(new URL("../src/valutatore.ts", import.meta.url), "utf8");
    const importi = sorgente.split("\n").filter((r) => r.startsWith("import "));
    for (const riga of importi) expect(riga.startsWith("import type ") || riga.includes('"./indicatori.ts"')).toBe(true);
    expect(sorgente).not.toMatch(/Date|Math\.random|performance\.now|fetch\(|Bun\.|process\./);
  });

  test("con la configurazione vera le uscite scattano ai valori del file", () => {
    const vera = caricaStrategia(new URL("../config/strategia.json", import.meta.url).pathname);
    const { presaProfittoPct, stopPct, maxCandele } = vera.uscita;
    const pos: PosizioneAperta = { mercato: "SOLUSDC", prezzoIngresso: 100, tempoIngresso: 0 };
    const serie = (n: number, ultima: number) => candele([...Array.from({ length: n }, () => 100), ultima]);
    expect(valuta("SOLUSDC", serie(3, 100 + presaProfittoPct), pos, vera)?.motivo).toStartWith("presa di profitto");
    expect(valuta("SOLUSDC", serie(3, 100 - stopPct), pos, vera)?.motivo).toStartWith("stop di perdita");
    expect(valuta("SOLUSDC", serie(3, 100 - stopPct / 2), pos, vera)).toBeNull();
    expect(valuta("SOLUSDC", serie(maxCandele, 100), pos, vera)?.motivo).toStartWith("uscita per tempo");
    expect(valuta("SOLUSDC", serie(maxCandele - 1, 100), pos, vera)).toBeNull();
    // Ingresso: con meno candele della media lunga non si decide.
    const corte = candele(Array.from({ length: vera.ingresso.medie.lunga }, (_, i) => 100 - i));
    expect(valuta("SOLUSDC", corte, null, vera)).toBeNull();
  });
});

describe("numeri all'italiana", () => {
  test("virgola, al massimo i decimali chiesti, niente zeri finali", () => {
    expect(fmt(29.44)).toBe("29,4");
    expect(fmt(32)).toBe("32");
    expect(fmt(1.25, 2)).toBe("1,25");
    expect(fmt(-0.04)).toBe("0"); // niente "-0"
  });
});
