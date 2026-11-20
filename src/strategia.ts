import { readFileSync } from "node:fs";

// Configurazione della strategia (ADR-0015, guida Parte 5.1). I numeri stanno solo nei file JSON della strategia:
// config/strategia.json (quella del ciclo) e config/strategia-partenza.json (la strategia di partenza, per la misura di
// Q9). Qui ci sono la forma e i limiti, mai i valori. Un campo mancante o fuori intervallo è un errore, mai un default:
// meglio un ciclo fermo che un numero inventato.
//
// Chi applica cosa: valuta() (src/valutatore.ts) ingresso e uscita, e dei costi mostra solo il netto stimato; il
// portafoglio (task 3.1, ADR-0022) applica i costi (ADR-0016) e le posizioni massime; il ciclo (Fase 4) la perdita
// massima giornaliera, perché il valutatore resta puro e non vede la giornata.
// Le percentuali sono in punti percentuali (8 = 8%), come si leggono sul sito dell'exchange.
//
// L'ingresso è a varianti, scelte da `tipo` (ADR-0021): "rsiIncrocio" è la strategia di partenza (Q9, nel file
// config/strategia-partenza.json), "sopraEma" il filtro di regime di ADR-0019. Le uscite diverse dallo stop e il blocco
// di regime sono campi obbligatori ma annullabili: null vuol dire "non c'è", un campo assente è un errore. Così un
// errore di battitura (che come ogni campo in più verrebbe ignorato) non spegne un'uscita in silenzio.

// Regime di BTC (ADR-0018): media semplice a `mediaPeriodo` candele e variazione su `variazionePeriodo` candele.
// Con un regime "ribasso" gli ingressi si bloccano, e anche quando il regime non è calcolabile (ADR-0021).
export type RegimeBtcConf = { mediaPeriodo: number; variazionePeriodo: number };

export type IngressoRsiIncrocio = {
  tipo: "rsiIncrocio";
  rsi: { periodo: number; sotto: number };
  medie: { tipo: "sma" | "ema"; breve: number; lunga: number };
  volume: { periodo: number; minimoRapporto: number };
  regimeBtc: RegimeBtcConf | null;
};

// Entra se la chiusura è almeno `marginePct` sopra la EMA a `emaPeriodo` candele.
export type IngressoSopraEma = {
  tipo: "sopraEma";
  emaPeriodo: number;
  marginePct: number;
  regimeBtc: RegimeBtcConf | null;
};

export type Strategia = {
  ingresso: IngressoRsiIncrocio | IngressoSopraEma;
  // Lo stop c'è sempre (regola 8 del §2); le altre uscite possono mancare (null).
  uscita: {
    stopPct: number;
    presaProfittoPct: number | null;
    maxCandele: number | null;
    // Esce se la chiusura è almeno `marginePct` sotto la EMA a `periodo` candele.
    sottoEma: { periodo: number; marginePct: number } | null;
  };
  rischio: { quotaCapitalePct: number; maxPosizioni: number; perditaMaxGiornalieraPct: number };
  costi: { commissionePct: number; slippagePct: number };
};

export class ErroreStrategia extends Error {
  override name = "ErroreStrategia";
}

// Limiti di validazione: respingono errori di battitura (un 60 al posto di 6, una virgola spostata), non giudicano la
// strategia. Sono larghi apposta: dentro questi intervalli la scelta è dell'autore.
const LIMITI = {
  // Due limiti per i periodi. Gli indicatori della strategia di partenza (RSI, medie, volume) restano entro le 500
  // candele che il ciclo tiene oggi: un RSI a 1.400 è un errore di battitura. Il regime e le EMA del filtro sono lunghi
  // per costruzione (8.760 candele): il limite largo ferma solo gli zeri in più (87.600). Che il ciclo tenga
  // abbastanza candele è compito suo (ADR-0021, task 4.1).
  periodoIndicatoriMax: 500,
  periodoLungoMax: 20_000,
  // Minimi in punti percentuali: un 0,02 scritto come frazione (per dire 2%) è un errore di validazione.
  marginePctMin: 0.1,
  marginePctMax: 50,
  rapportoVolumeMax: 100,
  presaProfittoMaxPct: 1000,
  stopMinPct: 1, // 0,15 per dire 15% sarebbe uno stop a −0,15%: errore di unità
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

// Campo obbligatorio ma annullabile: assente → errore, null → null, altrimenti lo legge `leggi`.
// `Object.hasOwn`: un "presaProfittoPct" ereditato dal prototipo non conta come scritto nel file.
function annullabile<T>(o: Oggetto, chiave: string, percorso: string, leggi: () => T): T | null {
  if (!Object.hasOwn(o, chiave) || o[chiave] === undefined) {
    throw new ErroreStrategia(`${percorso}${chiave}: manca (per non usarlo scrivi null)`);
  }
  return o[chiave] === null ? null : leggi();
}

function leggiRegimeBtc(ing: Oggetto): RegimeBtcConf | null {
  return annullabile(ing, "regimeBtc", "ingresso.", () => {
    const r = sezione(ing, "regimeBtc", "ingresso.");
    return {
      mediaPeriodo: numero(r, "mediaPeriodo", "ingresso.regimeBtc.", 2, LIMITI.periodoLungoMax, true),
      variazionePeriodo: numero(r, "variazionePeriodo", "ingresso.regimeBtc.", 1, LIMITI.periodoLungoMax, true),
    };
  });
}

// Si leggono solo i campi della variante scelta: quelli dell'altra, se ci sono, si ignorano come ogni campo in più.
function leggiIngresso(grezzo: Oggetto): Strategia["ingresso"] {
  const ing = sezione(grezzo, "ingresso", "");
  const tipo = ing.tipo;

  if (tipo === "sopraEma") {
    return {
      tipo,
      emaPeriodo: numero(ing, "emaPeriodo", "ingresso.", 2, LIMITI.periodoLungoMax, true),
      marginePct: numero(ing, "marginePct", "ingresso.", LIMITI.marginePctMin, LIMITI.marginePctMax),
      regimeBtc: leggiRegimeBtc(ing),
    };
  }
  if (tipo !== "rsiIncrocio") {
    throw new ErroreStrategia(
      `ingresso.tipo: atteso "rsiIncrocio" o "sopraEma", trovato ${JSON.stringify(tipo) ?? "niente"}`,
    );
  }

  const rsi = sezione(ing, "rsi", "ingresso.");
  const medie = sezione(ing, "medie", "ingresso.");
  const vol = sezione(ing, "volume", "ingresso.");
  const tipoMedie = medie.tipo;
  if (tipoMedie !== "sma" && tipoMedie !== "ema") {
    throw new ErroreStrategia(
      `ingresso.medie.tipo: atteso "sma" o "ema", trovato ${JSON.stringify(tipoMedie) ?? "niente"}`,
    );
  }
  const breve = numero(medie, "breve", "ingresso.medie.", 1, LIMITI.periodoIndicatoriMax, true);
  const lunga = numero(medie, "lunga", "ingresso.medie.", 1, LIMITI.periodoIndicatoriMax, true);
  if (breve >= lunga) throw new ErroreStrategia(`ingresso.medie: la breve (${breve}) deve essere minore della lunga (${lunga})`);

  return {
    tipo,
    rsi: {
      periodo: numero(rsi, "periodo", "ingresso.rsi.", 2, LIMITI.periodoIndicatoriMax, true),
      sotto: numero(rsi, "sotto", "ingresso.rsi.", 0, 100),
    },
    medie: { tipo: tipoMedie, breve, lunga },
    volume: {
      periodo: numero(vol, "periodo", "ingresso.volume.", 1, LIMITI.periodoIndicatoriMax, true),
      minimoRapporto: numero(vol, "minimoRapporto", "ingresso.volume.", 0, LIMITI.rapportoVolumeMax),
    },
    regimeBtc: leggiRegimeBtc(ing),
  };
}

function leggiUscita(grezzo: Oggetto): Strategia["uscita"] {
  const usc = sezione(grezzo, "uscita", "");
  return {
    // Lo stop è una distanza positiva: 6 vuol dire −6%. Non è annullabile: lo stop non si spegne.
    stopPct: numero(usc, "stopPct", "uscita.", LIMITI.stopMinPct, LIMITI.stopMaxPct),
    presaProfittoPct: annullabile(usc, "presaProfittoPct", "uscita.", () =>
      numero(usc, "presaProfittoPct", "uscita.", 0.01, LIMITI.presaProfittoMaxPct),
    ),
    maxCandele: annullabile(usc, "maxCandele", "uscita.", () =>
      numero(usc, "maxCandele", "uscita.", 1, LIMITI.maxCandeleUscita, true),
    ),
    sottoEma: annullabile(usc, "sottoEma", "uscita.", () => {
      const e = sezione(usc, "sottoEma", "uscita.");
      return {
        periodo: numero(e, "periodo", "uscita.sottoEma.", 2, LIMITI.periodoLungoMax, true),
        marginePct: numero(e, "marginePct", "uscita.sottoEma.", LIMITI.marginePctMin, LIMITI.marginePctMax),
      };
    }),
  };
}

// Pura: nessun file, nessun orologio. Restituisce un oggetto nuovo con i soli campi noti (quelli in più si ignorano).
export function parseStrategia(grezzo: unknown): Strategia {
  if (!isOggetto(grezzo)) throw new ErroreStrategia("strategia: attesa un oggetto JSON");

  const ingresso = leggiIngresso(grezzo);
  const uscita = leggiUscita(grezzo);
  const ris = sezione(grezzo, "rischio", "");
  const cos = sezione(grezzo, "costi", "");

  const quotaCapitalePct = numero(ris, "quotaCapitalePct", "rischio.", 0.01, 100);
  const maxPosizioni = numero(ris, "maxPosizioni", "rischio.", 1, LIMITI.maxPosizioni, true);
  // Tutte le posizioni aperte insieme non possono impegnare più del capitale: senza leva non c'è altro da spendere.
  if (quotaCapitalePct * maxPosizioni > 100) {
    throw new ErroreStrategia(
      `rischio: quotaCapitalePct × maxPosizioni = ${quotaCapitalePct * maxPosizioni}%, oltre il 100% del capitale`,
    );
  }

  return {
    ingresso,
    uscita,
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

// Chiavi ripetute nello stesso oggetto: JSON.parse tiene l'ultima in silenzio ("stopPct": 6, ... "stopPct": 60), e lo
// stop vero sarebbe un numero che l'autore non vede. Si scorre il testo, già valido come JSON, con una pila: per ogni
// oggetto le chiavi già viste e il nome sotto cui è annidato. Le chiavi si confrontano decodificate ("a" e "a"
// sono la stessa). Restituisce il percorso della prima chiave ripetuta, o null. Chiavi uguali in oggetti diversi vanno bene.
export function chiaveRipetuta(testo: string): string | null {
  type Livello = { oggetto: boolean; nome: string; chiavi: Set<string>; attesaChiave: boolean; ultima: string };
  const pila: Livello[] = [];
  for (let i = 0; i < testo.length; i++) {
    const ch = testo[i];
    const cima = pila[pila.length - 1];
    if (ch === '"') {
      let j = i + 1;
      while (testo[j] !== '"') j += testo[j] === "\\" ? 2 : 1;
      if (cima?.oggetto && cima.attesaChiave) {
        const chiave = JSON.parse(testo.slice(i, j + 1)) as string;
        if (cima.chiavi.has(chiave)) return [...pila.map((l) => l.nome).filter((n) => n !== ""), chiave].join(".");
        cima.chiavi.add(chiave);
        cima.attesaChiave = false;
        cima.ultima = chiave;
      }
      i = j;
    } else if (ch === "{" || ch === "[") {
      const nome = cima === undefined ? "" : cima.oggetto ? cima.ultima : "[]";
      pila.push({ oggetto: ch === "{", nome, chiavi: new Set(), attesaChiave: ch === "{", ultima: "" });
    } else if (ch === "}" || ch === "]") {
      pila.pop();
    } else if (ch === "," && cima?.oggetto) {
      cima.attesaChiave = true;
    }
  }
  return null;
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
  const ripetuta = chiaveRipetuta(testo);
  if (ripetuta !== null) {
    throw new ErroreStrategia(`${percorso}: chiave ripetuta "${ripetuta}" (JSON terrebbe solo l'ultima)`);
  }
  try {
    return parseStrategia(grezzo);
  } catch (e) {
    if (e instanceof ErroreStrategia) throw new ErroreStrategia(`${percorso}: ${e.message}`);
    throw e;
  }
}
