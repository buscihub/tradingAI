import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { rsi } from "../src/indicatori.ts";
import {
  caricaStrategia,
  parseStrategia,
  type IngressoRsiIncrocio,
  type IngressoSopraEma,
  type Strategia,
} from "../src/strategia.ts";
import type { Candle } from "../src/types.ts";
import { fmt, regimeBtc, valuta, type PosizioneAperta } from "../src/valutatore.ts";

// Strategia di prova con medie corte, così le serie si costruiscono e si verificano a mano.
// I numeri veri stanno in config/strategia.json: c'è un test anche su quelli, in fondo.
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
const ingressoPartenza = strategia.ingresso as IngressoRsiIncrocio;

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
    const ema = { ...strategia, ingresso: { ...ingressoPartenza, medie: { tipo: "ema" as const, breve: 2, lunga: 3 } } };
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
  const conIngresso = (ingresso: Partial<IngressoRsiIncrocio>): Strategia => ({
    ...strategia,
    ingresso: { ...ingressoPartenza, ...ingresso },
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

  test("con la strategia di partenza vera le uscite scattano ai valori del file", () => {
    const vera = caricaStrategia(new URL("../config/strategia-partenza.json", import.meta.url).pathname);
    if (vera.ingresso.tipo !== "rsiIncrocio") throw new Error("strategia-partenza.json non è rsiIncrocio");
    const { stopPct } = vera.uscita;
    const presaProfittoPct = vera.uscita.presaProfittoPct!;
    const maxCandele = vera.uscita.maxCandele!;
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

// --- Filtro di regime (ADR-0019, ADR-0021) ------------------------------------------------------------------------
// Periodi corti per fare i conti a mano. EMA a 3: seme = media delle prime 3, poi k = 0,5.
// Regime con media a 3 e variazione su 4: servono 5 candele di BTC.
const filtro = parseStrategia({
  ingresso: {
    tipo: "sopraEma",
    emaPeriodo: 3,
    marginePct: 2,
    regimeBtc: { mediaPeriodo: 3, variazionePeriodo: 4 },
  },
  uscita: { stopPct: 15, presaProfittoPct: null, maxCandele: null, sottoEma: { periodo: 3, marginePct: 2 } },
  rischio: { quotaCapitalePct: 33, maxPosizioni: 3, perditaMaxGiornalieraPct: 3 },
  costi: { commissionePct: 0.25, slippagePct: 0.1 },
});
const confRegime = { mediaPeriodo: 3, variazionePeriodo: 4 };

// Candele la cui ultima apre all'ora `fine`: così BTC e la coin finiscono sulla stessa candela anche se di lunghezza diversa.
const candeleFino = (chiusure: number[], fine: number): Candle[] =>
  chiusure.map((close, i) => {
    const time = (fine - (chiusure.length - 1 - i)) * ORA;
    return { open: close, high: close, low: close, close, volume: 100, time };
  });

// BTC: media delle ultime 3 e variazione rispetto a 4 candele prima.
const btcRialzo = [100, 101, 102, 103, 110]; // 110 sopra la media 105, +10% → rialzo
const btcRibasso = [110, 103, 102, 101, 90]; // 90 sotto la media 97,67, −18,2% → ribasso
const btcLaterale = [120, 100, 100, 100, 110]; // sopra la media 103,33 ma −8,3% → laterale

// Coin: EMA3 = 100 sulle prime tre, poi (110 + 100) / 2 = 105; 110 è +4,76% sopra → vuole entrare.
const coinSopra = candele([100, 100, 100, 110]);
const ingressoFiltro = filtro.ingresso as IngressoSopraEma;
const ctx = (chiusure: number[], fine = 3) => ({ candeleBtc: candeleFino(chiusure, fine) });

describe("regimeBtc", () => {
  test("rialzo, ribasso, laterale con la regola di ADR-0018", () => {
    const r = regimeBtc(candeleFino(btcRialzo, 4), confRegime)!;
    expect(r.regime).toBe("rialzo");
    expect(r.distanzaMediaPct).toBeCloseTo((110 / 105 - 1) * 100, 5);
    expect(r.variazionePct).toBeCloseTo(10, 9);
    expect(regimeBtc(candeleFino(btcRibasso, 4), confRegime)!.regime).toBe("ribasso");
    expect(regimeBtc(candeleFino(btcLaterale, 4), confRegime)!.regime).toBe("laterale");
  });

  test("sotto la media ma in salita sui 12 mesi → laterale", () => {
    expect(regimeBtc(candeleFino([80, 120, 120, 120, 100], 4), confRegime)!.regime).toBe("laterale");
  });

  test("pareggi (sulla media, variazione zero) → laterale", () => {
    expect(regimeBtc(candeleFino([100, 100, 100, 100, 100], 4), confRegime)!.regime).toBe("laterale");
  });

  test("meno candele della variazione + 1 → non calcolabile", () => {
    expect(regimeBtc(candeleFino(btcRialzo.slice(1), 4), confRegime)).toBeNull();
    expect(regimeBtc([], confRegime)).toBeNull();
  });

  test("conta solo le ultime candele: quelle più vecchie non cambiano il regime", () => {
    const lunga = candeleFino([1, 2, 3, ...btcRibasso], 7);
    expect(regimeBtc(lunga, confRegime)!.regime).toBe("ribasso");
  });

  test("distanza dalla media sotto il milionesimo di punto → vale zero, quindi laterale", () => {
    // Ultime tre 100, 100, 100,0000001: la chiusura è sopra la media di circa 0,00000007%, e la variazione è +11,1%.
    // Senza l'arrotondamento a 6 decimali sarebbe rialzo.
    const r = regimeBtc(candeleFino([90, 100, 100, 100, 100.0000001], 4), confRegime)!;
    expect(r.distanzaMediaPct).toBe(0);
    expect(r.regime).toBe("laterale");
  });

  test("media più lunga della variazione: servono mediaPeriodo candele, la variazione guarda solo indietro di 2", () => {
    const conf = { mediaPeriodo: 5, variazionePeriodo: 2 };
    // Media 96, chiusura 110 sopra; variazione rispetto a 120 (due candele prima) −8,3% → laterale.
    // Se la variazione partisse dalla prima candela (50) sarebbe +120% e quindi rialzo.
    const r = regimeBtc(candeleFino([50, 100, 120, 100, 110], 4), conf)!;
    expect(r.regime).toBe("laterale");
    expect(r.variazionePct).toBeCloseTo((110 / 120 - 1) * 100, 5);
    expect(r.distanzaMediaPct).toBeCloseTo((110 / 96 - 1) * 100, 5);
    expect(regimeBtc(candeleFino([100, 120, 100, 110], 4), conf)).toBeNull(); // 4 candele: la media a 5 non c'è
  });

  test("chiusure non valide nella finestra → non calcolabile", () => {
    expect(regimeBtc(candeleFino([100, 101, Number.NaN, 103, 110], 4), confRegime)).toBeNull();
    expect(regimeBtc(candeleFino([0, 101, 102, 103, 110], 4), confRegime)).toBeNull();
  });
});

describe("filtro di regime: ingresso", () => {
  test("sopra la EMA di almeno il 2% e BTC in rialzo → compra, con il regime nel motivo", () => {
    const s = valuta("ETHUSDC", coinSopra, null, filtro, ctx(btcRialzo));
    expect(s?.azione).toBe("compra");
    expect(s!.prezzo).toBe(110);
    expect(s!.motivo).toBe(
      "chiusura a 110, +4,8% dalla EMA 3 a 105, almeno +2%; " +
        "regime di BTC rialzo: 4,8% sopra la media a 3, +10% in 4 candele",
    );
    expect(s!.condizioni.map((c) => c.nome)).toEqual(["distanzaEmaPct", "btcDistanzaMediaPct", "btcVariazionePct", "regimeBtc"]);
    expect(s!.condizioni.find((c) => c.nome === "regimeBtc")).toEqual({ nome: "regimeBtc", valore: 1, soglia: -1, ok: true });
  });

  test("BTC laterale → entra lo stesso (si blocca solo il ribasso)", () => {
    const s = valuta("ETHUSDC", coinSopra, null, filtro, ctx(btcLaterale));
    expect(s?.azione).toBe("compra");
    expect(s!.condizioni.find((c) => c.nome === "regimeBtc")!.valore).toBe(0);
  });

  test("BTC in ribasso → nessun ingresso", () => {
    expect(valuta("ETHUSDC", coinSopra, null, filtro, ctx(btcRibasso))).toBeNull();
  });

  test("regime non calcolabile (poche candele di BTC) → nessun ingresso (ADR-0021)", () => {
    expect(valuta("ETHUSDC", coinSopra, null, filtro, ctx(btcRialzo.slice(1)))).toBeNull();
    expect(valuta("ETHUSDC", coinSopra, null, filtro, { candeleBtc: [] })).toBeNull();
  });

  test("contesto mancante con il regime nel file → errore di chi chiama", () => {
    expect(() => valuta("ETHUSDC", coinSopra, null, filtro)).toThrow("contesto");
    expect(() => valuta("ETHUSDC", [], null, filtro)).toThrow("contesto");
  });

  test("ultima candela di BTC diversa da quella della coin → null, si aspetta", () => {
    expect(valuta("ETHUSDC", coinSopra, null, filtro, ctx(btcRialzo, 2))).toBeNull(); // BTC indietro di un'ora
    expect(valuta("ETHUSDC", coinSopra, null, filtro, ctx(btcRialzo, 4))).toBeNull(); // BTC avanti
  });

  test("sotto il margine → null; esattamente al 2% → entra (almeno vuol dire ≥)", () => {
    // EMA (104 + 100) / 2 = 102: 104 è +1,96%, sotto il 2%.
    expect(valuta("ETHUSDC", candele([100, 100, 100, 104]), null, filtro, ctx(btcRialzo))).toBeNull();
    // Seme 98, EMA (102 + 98) / 2 = 100: 102 è esattamente +2% (in virgola mobile 2,0000000000000018).
    const s = valuta("ETHUSDC", candele([98, 98, 98, 102]), null, filtro, ctx(btcRialzo));
    expect(s?.azione).toBe("compra");
    expect(s!.condizioni[0].valore).toBe(2);
  });

  test("rientro subito dopo uno stop se la chiusura è ancora sopra la EMA: ingresso su livello (ADR-0019)", () => {
    // Ingresso a 130, chiusura 110: −15,4%, stop. Ma 110 è ancora +4,8% sopra la EMA: senza posizione si rientra.
    const pos: PosizioneAperta = { mercato: "ETHUSDC", prezzoIngresso: 130, tempoIngresso: 0 };
    expect(valuta("ETHUSDC", coinSopra, pos, filtro)?.motivo).toStartWith("stop di perdita");
    expect(valuta("ETHUSDC", coinSopra, null, filtro, ctx(btcRialzo))?.azione).toBe("compra");
  });

  test("BTC sulla media: il motivo dice \"sulla media\", non \"0% sopra\"", () => {
    // Media delle ultime tre 100, chiusura 100, +11,1% in 4 candele → laterale.
    const s = valuta("ETHUSDC", coinSopra, null, filtro, ctx([90, 100, 100, 100, 100]));
    expect(s?.motivo).toEndWith("regime di BTC laterale: sulla media a 3, +11,1% in 4 candele");
  });

  test("ultima chiusura di BTC NaN o zero → regime non calcolabile, nessun ingresso", () => {
    for (const ultima of [Number.NaN, 0]) {
      const btc = [100, 101, 102, 103, ultima];
      expect(regimeBtc(candeleFino(btc, 3), confRegime)).toBeNull();
      expect(valuta("ETHUSDC", coinSopra, null, filtro, ctx(btc))).toBeNull();
    }
  });

  test("EMA non calcolabile sulla coin → null", () => {
    expect(valuta("ETHUSDC", candeleFino([100, 110], 3), null, filtro, ctx(btcRialzo))).toBeNull();
  });

  test("senza regime nel file l'ingresso sopra la EMA non vuole contesto", () => {
    const senza = { ...filtro, ingresso: { ...ingressoFiltro, regimeBtc: null } };
    expect(valuta("ETHUSDC", coinSopra, null, senza)?.motivo).toBe("chiusura a 110, +4,8% dalla EMA 3 a 105, almeno +2%");
  });

  test("con il regime anche la strategia di partenza si blocca nel ribasso", () => {
    const partenzaRegime = { ...strategia, ingresso: { ...ingressoPartenza, regimeBtc: confRegime } };
    const serie = candele(chiusureIngresso, volumiIngresso); // compra senza regime, ultima candela alle 20
    expect(valuta("BTCUSDC", serie, null, partenzaRegime, ctx(btcRialzo, 20))?.azione).toBe("compra");
    expect(valuta("BTCUSDC", serie, null, partenzaRegime, ctx(btcRibasso, 20))).toBeNull();
  });
});

describe("filtro di regime: uscita", () => {
  const pos: PosizioneAperta = { mercato: "ETHUSDC", prezzoIngresso: 100, tempoIngresso: 0 };

  test("chiusura almeno il 2% sotto la EMA → vendi, anche senza contesto", () => {
    // EMA (90 + 100) / 2 = 95: 90 è −5,26%; dall'ingresso −10%, lo stop a −15% non scatta.
    const s = valuta("ETHUSDC", candele([100, 100, 100, 90]), pos, filtro);
    expect(s?.azione).toBe("vendi");
    expect(s!.motivo).toBe(
      "uscita sotto la EMA: -5,3% dalla EMA 3 a 95, oltre la soglia di -2%; " +
        "chiusura a 90, -10% dall'ingresso a 100; netto stimato dopo i costi -10,7%",
    );
    expect(s!.condizioni.map((c) => c.nome)).toEqual(["stopPct", "sottoEmaPct", "nettoStimatoPct"]);
  });

  test("sopra la soglia → resta aperta", () => {
    expect(valuta("ETHUSDC", candele([100, 100, 100, 99]), pos, filtro)).toBeNull(); // −0,5% dalla EMA
  });

  test("stop e sotto la EMA insieme → vince lo stop, anche esattamente a −15%", () => {
    const s = valuta("ETHUSDC", candele([100, 100, 100, 85]), pos, filtro);
    expect(s?.motivo).toStartWith("stop di perdita: chiusura a 85, -15%");
    expect(s!.condizioni.find((c) => c.nome === "sottoEmaPct")!.ok).toBe(true);
  });

  test("niente presa di profitto né uscita per tempo: +100% dopo 500 candele resta aperta", () => {
    const serie = candele([...Array.from({ length: 500 }, () => 100), 200]);
    expect(valuta("ETHUSDC", serie, pos, filtro)).toBeNull();
  });

  test("EMA non calcolabile con una posizione aperta → errore che lo dice, anche se lo stop scatterebbe", () => {
    expect(() => valuta("ETHUSDC", candele([100, 95]), pos, filtro)).toThrow("EMA 3 non calcolabile");
    expect(() => valuta("ETHUSDC", candele([100, 80]), pos, filtro)).toThrow("ricevute 2 candele, ne servono almeno 3");
    // Una chiusura non valida dentro la finestra rompe la EMA: stesso errore.
    expect(() => valuta("ETHUSDC", candele([100, 100, 100, Number.NaN, 95]), pos, filtro)).toThrow("non calcolabile");
  });

  test("senza uscita sotto la EMA nel file, poche candele non sono un errore", () => {
    const senzaEma = parseStrategia({ ...filtro, uscita: { ...filtro.uscita, sottoEma: null } });
    expect(valuta("ETHUSDC", candele([100, 80]), pos, senzaEma)?.motivo).toStartWith("stop di perdita");
    expect(valuta("ETHUSDC", candele([100, 95]), pos, senzaEma)).toBeNull();
  });

  test("presa di profitto e sotto la EMA insieme → vince la presa", () => {
    const conPresa = parseStrategia({ ...filtro, uscita: { ...filtro.uscita, presaProfittoPct: 8 } });
    // Ingresso a 50: 90 è +80% dall'ingresso, ma −5,26% dalla EMA 95.
    const s = valuta("ETHUSDC", candele([100, 100, 100, 90]), { ...pos, prezzoIngresso: 50 }, conPresa);
    expect(s?.motivo).toStartWith("presa di profitto: chiusura a 90, +80%");
    expect(s!.condizioni.find((c) => c.nome === "sottoEmaPct")!.ok).toBe(true);
  });

  test("ordine stop → presa → sotto la EMA → tempo con tutte le uscite attive", () => {
    const tutte = parseStrategia({
      ...filtro,
      uscita: { stopPct: 50, presaProfittoPct: 8, maxCandele: 3, sottoEma: { periodo: 3, marginePct: 2 } },
    });
    // 90: sotto la EMA e oltre il tempo (3 candele dopo l'ingresso) → vince la EMA.
    expect(valuta("ETHUSDC", candele([100, 100, 100, 90]), pos, tutte)?.motivo).toStartWith("uscita sotto la EMA");
    // 100 dopo 3 candele: solo il tempo.
    expect(valuta("ETHUSDC", candele([100, 100, 100, 100]), pos, tutte)?.motivo).toStartWith("uscita per tempo");
    // 120: presa di profitto (e niente EMA, che è sotto la chiusura).
    expect(valuta("ETHUSDC", candele([100, 100, 100, 120]), pos, tutte)?.motivo).toStartWith("presa di profitto");
  });
});

describe("il filtro vero (config/strategia.json)", () => {
  const vero = caricaStrategia(new URL("../config/strategia.json", import.meta.url).pathname);
  // 8.761 candele in salita costante: la EMA 720 resta indietro di circa 360 candele, cioè +2,7% a fine serie.
  const salita = candele(Array.from({ length: 8761 }, (_, i) => 100 + i * 0.02));

  test("è il filtro di ADR-0019", () => {
    expect(vero.ingresso).toEqual({
      tipo: "sopraEma",
      emaPeriodo: 720,
      marginePct: 2,
      regimeBtc: { mediaPeriodo: 4800, variazionePeriodo: 8760 },
    });
    expect(vero.uscita).toEqual({ stopPct: 15, presaProfittoPct: null, maxCandele: null, sottoEma: { periodo: 720, marginePct: 2 } });
  });

  test("con 8.761 candele di BTC in salita entra; con 8.760 il regime non è calcolabile e non entra", () => {
    expect(valuta("BTCUSDC", salita, null, vero, { candeleBtc: salita })?.azione).toBe("compra");
    expect(valuta("BTCUSDC", salita, null, vero, { candeleBtc: salita.slice(1) })).toBeNull();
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
