import { readFileSync } from "node:fs";

// Configurazione della strategia (ADR-0015, guida Parte 5.1). I numeri stanno solo in config/strategia.json:
// qui ci sono la forma e i limiti, mai i valori. Un campo mancante o fuori intervallo è un errore, mai un default:
// meglio un ciclo fermo che un numero inventato.
//
// Chi applica cosa: valuta() (src/valutatore.ts) ingresso e uscita, e dei costi mostra solo il netto stimato; il
// portafoglio (task 3.1) applica i costi (ADR-0016); il ciclo (Fase 4) perdita massima giornaliera e posizioni massime,
// perché il valutatore resta puro e non vede la giornata.
// Le percentuali sono in punti percentuali (8 = 8%), come si leggono sul sito dell'exchange.

export type Strategia = {
  ingresso: {
    rsi: { periodo: number; sotto: number };
    medie: { tipo: "sma" | "ema"; breve: number; lunga: number };
    volume: { periodo: number; minimoRapporto: number };
  };
  uscita: { presaProfittoPct: number; stopPct: number; maxCandele: number };
  rischio: { quotaCapitalePct: number; maxPosizioni: number; perditaMaxGiornalieraPct: number };
  costi: { commissionePct: number; slippagePct: number };
};

export class ErroreStrategia extends Error {
  override name = "ErroreStrategia";
}

// Limiti di validazione: respingono errori di battitura (un 60 al posto di 6, una virgola spostata), non giudicano la
// strategia. Sono larghi apposta: dentro questi intervalli la scelta è dell'autore.
const LIMITI = {
  periodoMax: 500, // come maxCandles del mercato: un periodo più lungo non sarebbe mai calcolabile
  rapportoVolumeMax: 100,
  presaProfittoMaxPct: 1000,
  stopMaxPct: 99, // a 100% lo stop non scatterebbe mai; il tetto legato alla leva arriva con la Fase 8 (ADR-0010)
  maxCandeleUscita: 10_000,
  maxPosizioni: 10,
  costoMaxPct: 5, // nessun exchange spot chiede più del 5% per lato: oltre è un errore di unità
};

type Oggetto = Record<string, unknown>;

const isOggetto = (v: unknown): v is Oggetto => typeof v === "object" && v !== null && !Array.isArray(v);

function sezione(padre: Oggetto, chiave: string, percorso: string): Oggetto {
  const v = padre[chiave];
  if (!isOggetto(v)) throw new ErroreStrategia(`${percorso}${chiave}: manca o non è un oggetto`);
  return v;
}

// Numero finito in [min, max]; con intero, anche senza decimali. Gli estremi sono inclusi.
function numero(o: Oggetto, chiave: string, percorso: string, min: number, max: number, intero = false): number {
  const v = o[chiave];
  const nome = `${percorso}${chiave}`;
  if (typeof v !== "number" || !Number.isFinite(v)) throw new ErroreStrategia(`${nome}: manca o non è un numero`);
  if (intero && !Number.isInteger(v)) throw new ErroreStrategia(`${nome}: atteso un intero, trovato ${v}`);
  if (v < min || v > max) throw new ErroreStrategia(`${nome}: atteso tra ${min} e ${max}, trovato ${v}`);
  return v;
}

// Pura: nessun file, nessun orologio. Restituisce un oggetto nuovo con i soli campi noti (quelli in più si ignorano).
export function parseStrategia(grezzo: unknown): Strategia {
  if (!isOggetto(grezzo)) throw new ErroreStrategia("strategia: attesa un oggetto JSON");

  const ing = sezione(grezzo, "ingresso", "");
  const rsi = sezione(ing, "rsi", "ingresso.");
  const medie = sezione(ing, "medie", "ingresso.");
  const vol = sezione(ing, "volume", "ingresso.");
  const usc = sezione(grezzo, "uscita", "");
  const ris = sezione(grezzo, "rischio", "");
  const cos = sezione(grezzo, "costi", "");

  const tipo = medie.tipo;
  if (tipo !== "sma" && tipo !== "ema") {
    throw new ErroreStrategia(`ingresso.medie.tipo: atteso "sma" o "ema", trovato ${JSON.stringify(tipo) ?? "niente"}`);
  }
  const breve = numero(medie, "breve", "ingresso.medie.", 1, LIMITI.periodoMax, true);
  const lunga = numero(medie, "lunga", "ingresso.medie.", 1, LIMITI.periodoMax, true);
  if (breve >= lunga) throw new ErroreStrategia(`ingresso.medie: la breve (${breve}) deve essere minore della lunga (${lunga})`);

  const quotaCapitalePct = numero(ris, "quotaCapitalePct", "rischio.", 0.01, 100);
  const maxPosizioni = numero(ris, "maxPosizioni", "rischio.", 1, LIMITI.maxPosizioni, true);
  // Tutte le posizioni aperte insieme non possono impegnare più del capitale: senza leva non c'è altro da spendere.
  if (quotaCapitalePct * maxPosizioni > 100) {
    throw new ErroreStrategia(
      `rischio: quotaCapitalePct × maxPosizioni = ${quotaCapitalePct * maxPosizioni}%, oltre il 100% del capitale`,
    );
  }

  return {
    ingresso: {
      rsi: {
        periodo: numero(rsi, "periodo", "ingresso.rsi.", 2, LIMITI.periodoMax, true),
        sotto: numero(rsi, "sotto", "ingresso.rsi.", 0, 100),
      },
      medie: { tipo, breve, lunga },
      volume: {
        periodo: numero(vol, "periodo", "ingresso.volume.", 1, LIMITI.periodoMax, true),
        minimoRapporto: numero(vol, "minimoRapporto", "ingresso.volume.", 0, LIMITI.rapportoVolumeMax),
      },
    },
    uscita: {
      // Lo stop è una distanza positiva: 6 vuol dire −6%.
      presaProfittoPct: numero(usc, "presaProfittoPct", "uscita.", 0.01, LIMITI.presaProfittoMaxPct),
      stopPct: numero(usc, "stopPct", "uscita.", 0.01, LIMITI.stopMaxPct),
      maxCandele: numero(usc, "maxCandele", "uscita.", 1, LIMITI.maxCandeleUscita, true),
    },
    rischio: {
      quotaCapitalePct,
      maxPosizioni,
      perditaMaxGiornalieraPct: numero(ris, "perditaMaxGiornalieraPct", "rischio.", 0.01, 100),
    },
    costi: {
      commissionePct: numero(cos, "commissionePct", "costi.", 0, LIMITI.costoMaxPct),
      slippagePct: numero(cos, "slippagePct", "costi.", 0, LIMITI.costoMaxPct),
    },
  };
}

// Legge il file a ogni chiamata: il ciclo la chiama a ogni giro, così una modifica vale senza riavviare.
export function caricaStrategia(percorso: string): Strategia {
  let testo: string;
  try {
    testo = readFileSync(percorso, "utf8");
  } catch (e) {
    throw new ErroreStrategia(`${percorso}: file non leggibile (${(e as NodeJS.ErrnoException).code ?? "errore"})`);
  }
  let grezzo: unknown;
  try {
    grezzo = JSON.parse(testo);
  } catch (e) {
    throw new ErroreStrategia(`${percorso}: JSON non valido (${(e as Error).message})`);
  }
  try {
    return parseStrategia(grezzo);
  } catch (e) {
    if (e instanceof ErroreStrategia) throw new ErroreStrategia(`${percorso}: ${e.message}`);
    throw e;
  }
}
