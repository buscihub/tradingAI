import { describe, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { isAbsolute, join } from "node:path";
import { config } from "../src/config.ts";
import { caricaStrategia, ErroreStrategia, parseStrategia } from "../src/strategia.ts";

// Una configurazione valida costruita a mano: i test non dipendono dai valori del file vero.
const valida = () => ({
  ingresso: {
    tipo: "rsiIncrocio",
    rsi: { periodo: 14, sotto: 32 },
    medie: { tipo: "ema", breve: 9, lunga: 21 },
    volume: { periodo: 6, minimoRapporto: 1.25 },
    regimeBtc: null as null | { mediaPeriodo: number; variazionePeriodo: number },
  },
  uscita: {
    presaProfittoPct: 8 as number | null,
    stopPct: 6,
    maxCandele: 48 as number | null,
    sottoEma: null as null | { periodo: number; marginePct: number },
  },
  rischio: { quotaCapitalePct: 33, maxPosizioni: 3, perditaMaxGiornalieraPct: 3 },
  costi: { commissionePct: 0.25, slippagePct: 0.1 },
});

const errore = (f: () => unknown): string => {
  try {
    f();
  } catch (e) {
    expect(e).toBeInstanceOf(ErroreStrategia);
    return (e as Error).message;
  }
  throw new Error("nessun errore lanciato");
};

const tmp = () => mkdtempSync(join(tmpdir(), "strategia-"));

describe("parseStrategia", () => {
  test("una configurazione valida passa identica", () => {
    expect(parseStrategia(valida())).toEqual(valida() as never);
  });

  test("stesso input due volte → stesso risultato, input non toccato", () => {
    const input = valida();
    const copia = structuredClone(input);
    expect(parseStrategia(input)).toEqual(parseStrategia(input));
    expect(input).toEqual(copia);
  });

  test("campo mancante → errore che nomina il campo", () => {
    const c = valida() as Record<string, any>;
    delete c.uscita.stopPct;
    expect(errore(() => parseStrategia(c))).toContain("uscita.stopPct");
  });

  test("sezione mancante → errore che nomina la sezione", () => {
    const c = valida() as Record<string, any>;
    delete c.costi;
    expect(errore(() => parseStrategia(c))).toContain("costi");
  });

  test("tipo sbagliato: stringa al posto di numero", () => {
    const c = valida() as Record<string, any>;
    c.ingresso.rsi.sotto = "32";
    expect(errore(() => parseStrategia(c))).toContain("ingresso.rsi.sotto");
  });

  test("valori fuori intervallo", () => {
    const casi: [(c: Record<string, any>) => void, string][] = [
      [(c) => (c.uscita.stopPct = -6), "uscita.stopPct"],
      [(c) => (c.uscita.stopPct = 100), "uscita.stopPct"],
      [(c) => (c.costi.commissionePct = -0.1), "costi.commissionePct"],
      [(c) => (c.rischio.quotaCapitalePct = 150), "rischio.quotaCapitalePct"],
      [(c) => (c.ingresso.rsi.sotto = 101), "ingresso.rsi.sotto"],
      [(c) => (c.uscita.presaProfittoPct = 0), "uscita.presaProfittoPct"],
    ];
    for (const [rompi, campo] of casi) {
      const c = valida() as Record<string, any>;
      rompi(c);
      expect(errore(() => parseStrategia(c))).toContain(campo);
    }
  });

  test("periodi e conteggi devono essere interi", () => {
    const c = valida() as Record<string, any>;
    c.uscita.maxCandele = 48.5;
    expect(errore(() => parseStrategia(c))).toContain("uscita.maxCandele");
  });

  test("NaN e Infinity non sono numeri validi", () => {
    const c = valida() as Record<string, any>;
    c.costi.slippagePct = Number.NaN;
    expect(errore(() => parseStrategia(c))).toContain("costi.slippagePct");
    c.costi.slippagePct = Number.POSITIVE_INFINITY;
    expect(errore(() => parseStrategia(c))).toContain("costi.slippagePct");
  });

  test("media breve non minore della lunga → errore", () => {
    const c = valida() as Record<string, any>;
    c.ingresso.medie.breve = 21;
    expect(errore(() => parseStrategia(c))).toContain("ingresso.medie");
  });

  test("tipo di media sconosciuto → errore", () => {
    const c = valida() as Record<string, any>;
    c.ingresso.medie.tipo = "wma";
    expect(errore(() => parseStrategia(c))).toContain("ingresso.medie.tipo");
  });

  test("non un oggetto (array, null, numero) → errore", () => {
    for (const x of [[], null, 42, "ciao"]) expect(errore(() => parseStrategia(x))).toContain("oggetto JSON");
  });

  test("sezione a null → errore che nomina la sezione", () => {
    const c = valida() as Record<string, any>;
    c.uscita = null;
    expect(errore(() => parseStrategia(c))).toContain("uscita");
  });

  test("gli estremi degli intervalli sono inclusi", () => {
    const c = valida() as Record<string, any>;
    c.ingresso.rsi.sotto = 0;
    c.uscita.stopPct = 99;
    c.costi.commissionePct = 0;
    c.costi.slippagePct = 5;
    expect(() => parseStrategia(c)).not.toThrow();
    c.ingresso.rsi.sotto = 100;
    c.uscita.stopPct = 0.01;
    expect(() => parseStrategia(c)).not.toThrow();
  });

  test("media breve = lunga − 1 passa, breve = lunga no", () => {
    const c = valida() as Record<string, any>;
    c.ingresso.medie.breve = 20;
    expect(() => parseStrategia(c)).not.toThrow();
    c.ingresso.medie.breve = 21;
    expect(errore(() => parseStrategia(c))).toContain("ingresso.medie");
  });

  test("errore sul tipo di media riporta il valore trovato", () => {
    const c = valida() as Record<string, any>;
    c.ingresso.medie.tipo = "wma";
    expect(errore(() => parseStrategia(c))).toContain('"wma"');
  });

  test("quota × posizioni oltre il 100% → errore; esattamente 100% passa", () => {
    const c = valida() as Record<string, any>;
    c.rischio.quotaCapitalePct = 34;
    expect(errore(() => parseStrategia(c))).toContain("rischio");
    c.rischio.quotaCapitalePct = 25;
    c.rischio.maxPosizioni = 4;
    expect(() => parseStrategia(c)).not.toThrow();
  });

  test("i campi sconosciuti si ignorano e non finiscono nel risultato", () => {
    const c = valida() as Record<string, any>;
    c.nota = "commento";
    c.uscita.trailingPct = 3;
    const s = parseStrategia(c) as Record<string, any>;
    expect(s.nota).toBeUndefined();
    expect(s.uscita.trailingPct).toBeUndefined();
    expect(s).toEqual(valida() as never);
  });
});

// Il filtro di regime di ADR-0019, nella forma di ADR-0021.
const filtro = () => ({
  ingresso: {
    tipo: "sopraEma",
    emaPeriodo: 720,
    marginePct: 2,
    regimeBtc: { mediaPeriodo: 4800, variazionePeriodo: 8760 } as null | { mediaPeriodo: number; variazionePeriodo: number },
  },
  uscita: {
    stopPct: 15,
    presaProfittoPct: null as number | null,
    maxCandele: null as number | null,
    sottoEma: { periodo: 720, marginePct: 2 } as null | { periodo: number; marginePct: number },
  },
  rischio: { quotaCapitalePct: 33, maxPosizioni: 3, perditaMaxGiornalieraPct: 3 },
  costi: { commissionePct: 0.25, slippagePct: 0.1 },
});

describe("parseStrategia: varianti e campi annullabili (ADR-0021)", () => {
  test("il filtro di regime passa identico", () => {
    expect(parseStrategia(filtro())).toEqual(filtro() as never);
  });

  test("tipo dell'ingresso assente o sconosciuto → errore, mai un default", () => {
    const c = valida() as Record<string, any>;
    delete c.ingresso.tipo;
    expect(errore(() => parseStrategia(c))).toContain("ingresso.tipo");
    c.ingresso.tipo = "rsi";
    expect(errore(() => parseStrategia(c))).toContain('"rsi"');
  });

  test("uscite annullabili: null le spegne, un campo assente è un errore", () => {
    for (const campo of ["presaProfittoPct", "maxCandele", "sottoEma"]) {
      const c = valida() as Record<string, any>;
      delete c.uscita[campo];
      expect(errore(() => parseStrategia(c))).toContain(`uscita.${campo}`);
    }
    const c = valida() as Record<string, any>;
    delete c.ingresso.regimeBtc;
    expect(errore(() => parseStrategia(c))).toContain("ingresso.regimeBtc");
  });

  test("lo stop non si spegne: null → errore", () => {
    const c = filtro() as Record<string, any>;
    c.uscita.stopPct = null;
    expect(errore(() => parseStrategia(c))).toContain("uscita.stopPct");
  });

  test("campi del filtro fuori intervallo o del tipo sbagliato", () => {
    const casi: [(c: Record<string, any>) => void, string][] = [
      [(c) => (c.ingresso.emaPeriodo = 1), "ingresso.emaPeriodo"],
      [(c) => (c.ingresso.emaPeriodo = 720.5), "ingresso.emaPeriodo"],
      [(c) => (c.ingresso.marginePct = -1), "ingresso.marginePct"],
      [(c) => (c.ingresso.marginePct = 51), "ingresso.marginePct"],
      [(c) => (c.ingresso.regimeBtc.mediaPeriodo = 48_000), "ingresso.regimeBtc.mediaPeriodo"],
      [(c) => (c.ingresso.regimeBtc.variazionePeriodo = 0), "ingresso.regimeBtc.variazionePeriodo"],
      [(c) => (c.ingresso.regimeBtc = 4800), "ingresso.regimeBtc"],
      [(c) => (c.uscita.sottoEma.periodo = "720"), "uscita.sottoEma.periodo"],
      [(c) => (c.uscita.sottoEma.marginePct = 60), "uscita.sottoEma.marginePct"],
      [(c) => (c.uscita.sottoEma = 2), "uscita.sottoEma"],
    ];
    for (const [rompi, campo] of casi) {
      const c = filtro() as Record<string, any>;
      rompi(c);
      expect(errore(() => parseStrategia(c))).toContain(campo);
    }
  });

  test("i periodi lunghi del regime passano fino a 20.000 candele", () => {
    const c = filtro();
    c.ingresso.regimeBtc = { mediaPeriodo: 20_000, variazionePeriodo: 20_000 };
    expect(() => parseStrategia(c)).not.toThrow();
  });

  test("i campi dell'altra variante si ignorano", () => {
    const c = { ...filtro(), ingresso: { ...filtro().ingresso, rsi: { periodo: 14, sotto: 32 } } };
    expect(parseStrategia(c)).toEqual(filtro() as never);
  });

  test("la strategia di partenza può avere il regime e l'uscita sotto la EMA", () => {
    const c = valida();
    c.ingresso.regimeBtc = { mediaPeriodo: 4800, variazionePeriodo: 8760 };
    c.uscita.sottoEma = { periodo: 720, marginePct: 2 };
    expect(parseStrategia(c)).toEqual(c as never);
  });
});

describe("caricaStrategia", () => {
  test("il file del progetto è valido", () => {
    expect(() => caricaStrategia(config.strategiaFile)).not.toThrow();
  });

  test("anche il file della strategia di partenza (misura di Q9) è valido, con i numeri di sempre", () => {
    const s = caricaStrategia(join(import.meta.dir, "..", "config", "strategia-partenza.json"));
    expect(s.ingresso).toEqual({
      tipo: "rsiIncrocio",
      rsi: { periodo: 14, sotto: 32 },
      medie: { tipo: "ema", breve: 9, lunga: 21 },
      volume: { periodo: 6, minimoRapporto: 1.25 },
      regimeBtc: null,
    });
    expect(s.uscita).toEqual({ stopPct: 6, presaProfittoPct: 8, maxCandele: 48, sottoEma: null });
  });

  test("il percorso del file del progetto non dipende dalla cartella di partenza", () => {
    expect(isAbsolute(config.strategiaFile)).toBe(true);
  });

  test("percorso che è una cartella → errore con il percorso", () => {
    const d = tmp();
    expect(errore(() => caricaStrategia(d))).toContain(d);
  });

  test("file assente → errore con il percorso", () => {
    const p = join(tmp(), "manca.json");
    expect(errore(() => caricaStrategia(p))).toContain(p);
  });

  test("JSON rotto → errore chiaro", () => {
    const p = join(tmp(), "rotto.json");
    writeFileSync(p, '{ "ingresso": ');
    expect(errore(() => caricaStrategia(p))).toContain("JSON non valido");
  });

  test("campo sbagliato nel file → errore con percorso e campo", () => {
    const p = join(tmp(), "s.json");
    const c = valida() as Record<string, any>;
    delete c.rischio.maxPosizioni;
    writeFileSync(p, JSON.stringify(c));
    const msg = errore(() => caricaStrategia(p));
    expect(msg).toContain(p);
    expect(msg).toContain("rischio.maxPosizioni");
  });

  test("una modifica al file vale alla lettura successiva, senza riavvio", () => {
    const p = join(tmp(), "s.json");
    const c = valida();
    writeFileSync(p, JSON.stringify(c));
    expect(caricaStrategia(p).uscita.stopPct).toBe(6);
    c.uscita.stopPct = 8;
    writeFileSync(p, JSON.stringify(c));
    expect(caricaStrategia(p).uscita.stopPct).toBe(8);
  });
});
