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
    c.uscita.stopPct = 1;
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

  test("limite stretto (500) per gli indicatori della strategia di partenza, largo solo per il filtro", () => {
    const casi: [(c: Record<string, any>) => void, string][] = [
      [(c) => (c.ingresso.rsi.periodo = 1400), "ingresso.rsi.periodo"],
      [(c) => (c.ingresso.medie.lunga = 720), "ingresso.medie.lunga"],
      [(c) => (c.ingresso.volume.periodo = 501), "ingresso.volume.periodo"],
    ];
    for (const [rompi, campo] of casi) {
      const c = valida() as Record<string, any>;
      rompi(c);
      expect(errore(() => parseStrategia(c))).toContain(campo);
    }
    const c = valida() as Record<string, any>;
    c.ingresso.rsi.periodo = 500;
    expect(() => parseStrategia(c)).not.toThrow();
    const f = filtro() as Record<string, any>;
    f.ingresso.emaPeriodo = 20_000;
    f.uscita.sottoEma.periodo = 20_000;
    expect(() => parseStrategia(f)).not.toThrow();
  });

  test("valori scritti come frazione invece che in punti → errore (margine ≥ 0,1, stop ≥ 1)", () => {
    const casi: [(c: Record<string, any>) => void, string][] = [
      [(c) => (c.ingresso.marginePct = 0.02), "ingresso.marginePct"],
      [(c) => (c.ingresso.marginePct = 0), "ingresso.marginePct"],
      [(c) => (c.uscita.sottoEma.marginePct = 0.02), "uscita.sottoEma.marginePct"],
      [(c) => (c.uscita.stopPct = 0.15), "uscita.stopPct"],
      [(c) => (c.uscita.stopPct = 0.99), "uscita.stopPct"],
    ];
    for (const [rompi, campo] of casi) {
      const c = filtro() as Record<string, any>;
      rompi(c);
      expect(errore(() => parseStrategia(c))).toContain(campo);
    }
    const c = filtro() as Record<string, any>;
    c.ingresso.marginePct = 0.1;
    c.uscita.sottoEma.marginePct = 0.1;
    c.uscita.stopPct = 1;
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

// Rompilo (task 3.0d): guasti realistici nella lettura del file. Un test rosso si corregge nel codice, mai qui.
describe("rompilo: lettura del file della strategia", () => {
  const scrivi = (contenuto: string) => {
    const p = join(tmp(), "s.json");
    writeFileSync(p, contenuto);
    return p;
  };

  test("file scritto a metà o vuoto → JSON non valido, con il percorso", () => {
    const intero = JSON.stringify(filtro());
    for (const testo of [intero.slice(0, intero.length / 2), "", "   \n"]) {
      const p = scrivi(testo);
      const msg = errore(() => caricaStrategia(p));
      expect(msg).toContain(p);
      expect(msg).toContain("JSON non valido");
    }
  });

  test("varianti miste: il tipo dice una cosa, i campi un'altra → errore sul campo che manca", () => {
    const sopraConRsi = { ...valida(), ingresso: { ...valida().ingresso, tipo: "sopraEma" } };
    expect(errore(() => parseStrategia(sopraConRsi))).toContain("ingresso.emaPeriodo");
    const rsiConEma = { ...filtro(), ingresso: { ...filtro().ingresso, tipo: "rsiIncrocio" } };
    expect(errore(() => parseStrategia(rsiConEma))).toContain("ingresso.rsi");
    const maiuscolo = { ...filtro(), ingresso: { ...filtro().ingresso, tipo: "SopraEma" } };
    expect(errore(() => parseStrategia(maiuscolo))).toContain('"SopraEma"');
  });

  test("null dove non è ammesso → errore che nomina il campo", () => {
    const casi: [(c: Record<string, any>) => void, string][] = [
      [(c) => (c.ingresso = null), "ingresso"],
      [(c) => (c.ingresso.tipo = null), "ingresso.tipo"],
      [(c) => (c.ingresso.emaPeriodo = null), "ingresso.emaPeriodo"],
      [(c) => (c.ingresso.marginePct = null), "ingresso.marginePct"],
      [(c) => (c.ingresso.regimeBtc.mediaPeriodo = null), "ingresso.regimeBtc.mediaPeriodo"],
      [(c) => (c.uscita.stopPct = null), "uscita.stopPct"],
      [(c) => (c.uscita.sottoEma.marginePct = null), "uscita.sottoEma.marginePct"],
      [(c) => (c.rischio = null), "rischio"],
      [(c) => (c.costi.slippagePct = null), "costi.slippagePct"],
    ];
    for (const [rompi, campo] of casi) {
      const c = filtro() as Record<string, any>;
      rompi(c);
      expect(errore(() => parseStrategia(c))).toContain(campo);
    }
  });

  test("tipo sbagliato nei campi nuovi (array, booleano, stringa) → errore", () => {
    const casi: [(c: Record<string, any>) => void, string][] = [
      [(c) => (c.ingresso.regimeBtc = [4800, 8760]), "ingresso.regimeBtc"],
      [(c) => (c.uscita.sottoEma = true), "uscita.sottoEma"],
      [(c) => (c.ingresso.marginePct = "2"), "ingresso.marginePct"],
      [(c) => (c.ingresso.emaPeriodo = true), "ingresso.emaPeriodo"],
      [(c) => (c.uscita.presaProfittoPct = "null"), "uscita.presaProfittoPct"],
      [(c) => (c.uscita.maxCandele = false), "uscita.maxCandele"],
    ];
    for (const [rompi, campo] of casi) {
      const c = filtro() as Record<string, any>;
      rompi(c);
      expect(errore(() => parseStrategia(c))).toContain(campo);
    }
  });

  test("oggetto vuoto non vale null: regimeBtc {} → errore sui suoi campi", () => {
    const c = filtro() as Record<string, any>;
    c.ingresso.regimeBtc = {};
    expect(errore(() => parseStrategia(c))).toContain("ingresso.regimeBtc.mediaPeriodo");
    c.ingresso.regimeBtc = { mediaPeriodo: 4800, variazionePeriodo: 8760 };
    c.uscita.sottoEma = {};
    expect(errore(() => parseStrategia(c))).toContain("uscita.sottoEma.periodo");
  });

  test("numeri assurdi da errore di battitura: uno zero in più nel regime, periodo zero", () => {
    const casi: [(c: Record<string, any>) => void, string][] = [
      [(c) => (c.ingresso.regimeBtc.variazionePeriodo = 87_600), "ingresso.regimeBtc.variazionePeriodo"],
      [(c) => (c.ingresso.emaPeriodo = 0), "ingresso.emaPeriodo"],
      [(c) => (c.uscita.sottoEma.periodo = -720), "uscita.sottoEma.periodo"],
      [(c) => (c.uscita.stopPct = 150), "uscita.stopPct"],
    ];
    for (const [rompi, campo] of casi) {
      const c = filtro() as Record<string, any>;
      rompi(c);
      expect(errore(() => parseStrategia(c))).toContain(campo);
    }
  });

  test("una chiave __proto__ nel file non fornisce i campi che mancano", () => {
    const c = filtro() as Record<string, any>;
    delete c.uscita.presaProfittoPct;
    delete c.uscita.stopPct;
    const testo = JSON.stringify(c).replace('"uscita":{', '"uscita":{"__proto__":{"stopPct":6,"presaProfittoPct":null},');
    const p = scrivi(testo);
    expect(errore(() => caricaStrategia(p))).toContain("uscita.stopPct");
  });

  test("chiave ripetuta nello stesso oggetto → errore che la nomina (JSON terrebbe l'ultima)", () => {
    const intero = JSON.stringify(filtro());
    const casi: [string, string][] = [
      [intero.replace('"stopPct":15', '"stopPct":15,"stopPct":60'), '"uscita.stopPct"'],
      [intero.replace('"variazionePeriodo":8760', '"variazionePeriodo":8760,"variazionePeriodo":876'), '"ingresso.regimeBtc.variazionePeriodo"'],
      [intero.replace('"costi":', '"costi":{"commissionePct":1},"costi":'), '"costi"'],
      // Stessa chiave scritta con un escape: è la stessa chiave.
      [intero.replace('"stopPct":15', '"stopPct":15,"stop\\u0050ct":60'), '"uscita.stopPct"'],
    ];
    for (const [testo, attesa] of casi) {
      expect(() => JSON.parse(testo)).not.toThrow(); // il JSON è valido: lo ferma solo il controllo
      const p = scrivi(testo);
      const msg = errore(() => caricaStrategia(p));
      expect(msg).toContain(p);
      expect(msg).toContain(`chiave ripetuta ${attesa}`);
    }
  });

  test("chiavi uguali in oggetti diversi, e chiavi dentro le stringhe, restano valide", () => {
    // marginePct e periodo compaiono sia nell'ingresso sia in sottoEma; "tipo" anche dentro una stringa di commento.
    const c = { ...filtro(), nota: 'un "tipo": e un "stopPct": dentro un testo, con \\" e {[', lista: [{ a: 1 }, { a: 2 }] };
    const p = scrivi(JSON.stringify(c, null, 2));
    expect(caricaStrategia(p)).toEqual(filtro() as never);
  });

  test("un campo annullabile ereditato dal prototipo non conta come scritto", () => {
    const c = filtro() as Record<string, any>;
    const { presaProfittoPct: _, ...resto } = c.uscita;
    c.uscita = Object.assign(Object.create({ presaProfittoPct: null }), resto);
    expect(errore(() => parseStrategia(c))).toContain("uscita.presaProfittoPct");
  });
});
