import { acquista } from "./costi.ts";
import type { Candle, Costi, Curva, NomeBenchmark } from "./types.ts";

// Tre benchmark buy and hold (A13, ADR-0011): quanto varrebbe oggi lo stesso capitale iniziale della strategia se
// fosse stato investito tutto nel punto di partenza e poi lasciato fermo. Funzioni pure: il salvataggio del punto di
// partenza nel ciclo è del task 4.1.
//
// Scelte:
// - Il punto di partenza lo passa chi chiama e non si ricalcola mai qui: se dipendesse dalle candele ricevute, ogni
//   giro lo sposterebbe e il benchmark resterebbe incollato al portafoglio (il difetto che A13 chiede di verificare).
// - I costi di ingresso si applicano una volta sola, con acquista() di costi.ts, come per il portafoglio. Alla fine
//   non si vende: il benchmark non paga l'uscita. Scartata l'alternativa "benchmark senza costi": farebbe sembrare
//   la strategia peggiore di quanto è.
// - Dati mancanti: niente riporto del vecchio prezzo e niente interpolazione. Un punto della curva esiste solo se
//   ogni coin del benchmark ha la sua chiusura a quell'istante; se manca il prezzo di partenza di una coin, quel
//   benchmark è `null`. Per lo stesso motivo le tre curve possono avere lunghezze diverse (un buco in una coin di
//   unTerzo toglie punti solo a unTerzo): chi le confronta le deve unire per `time`, mai per indice.
// - Input incoerenti: capitale o `time` di partenza non finiti, o capitale <= 0 → errore. Prezzo di partenza non
//   valido (0, negativo, NaN) → benchmark `null`. Candela con close non finito dopo la partenza → scartata. Due
//   candele con lo stesso `time` nella stessa coin → errore: scegliere quale vale dipenderebbe dall'ordine e
//   falserebbe il valore in silenzio.

// Prezzo di ingresso fisso per coin (chiusura al momento di partenza) e istante di partenza, secondi UTC.
export interface PuntoPartenza {
  time: number;
  prezzi: Record<string, number>;
}

// Composizione di ogni benchmark: quota del capitale per coin (la somma fa 1).
export const COMPOSIZIONE: Record<NomeBenchmark, Record<string, number>> = {
  soloETH: { ETH: 1 },
  soloBTC: { BTC: 1 },
  unTerzo: { BTC: 1 / 3, ETH: 1 / 3, SOL: 1 / 3 },
};

export const NOMI_BENCHMARK = Object.keys(COMPOSIZIONE) as NomeBenchmark[];

// Ricava il punto di partenza dalle candele alla `time` indicata; null se una coin non ha la candela (mai inventata).
// Serve a chi chiama la prima volta in assoluto: poi lo salva e non lo chiede più.
export function puntoPartenza(candele: Record<string, Candle[]>, time: number, coins: string[]): PuntoPartenza | null {
  const prezzi: Record<string, number> = {};
  for (const coin of coins) {
    const c = candele[coin]?.find((x) => x.time === time);
    if (!c) return null;
    prezzi[coin] = c.close;
  }
  return { time, prezzi };
}

function curvaBuyAndHold(
  quote: Record<string, number>,
  candele: Record<string, Candle[]>,
  partenza: PuntoPartenza,
  capitale: number,
  costi: Costi,
): Curva | null {
  const coins = Object.keys(quote);
  // Quantità comprate una volta sola, al prezzo di partenza.
  const quantita: Record<string, number> = {};
  for (const coin of coins) {
    const prezzo = partenza.prezzi[coin];
    if (prezzo === undefined || !Number.isFinite(prezzo) || prezzo <= 0) return null;
    quantita[coin] = acquista(capitale * quote[coin]!, prezzo, costi).quantita;
  }
  const valoreA = (chiusure: Record<string, number>) => coins.reduce((s, c) => s + quantita[c]! * chiusure[c]!, 0);

  const curva: Curva = [{ time: partenza.time, valore: valoreA(partenza.prezzi) }];
  // Chiusure per istante, solo dopo la partenza (le candele precedenti non cambiano il benchmark).
  const perTempo = new Map<number, Record<string, number>>();
  for (const coin of coins) {
    for (const c of candele[coin] ?? []) {
      if (c.time <= partenza.time || !Number.isFinite(c.close)) continue;
      const riga = perTempo.get(c.time) ?? {};
      if (riga[coin] !== undefined) throw new Error(`benchmark: due candele di ${coin} con lo stesso time ${c.time}`);
      riga[coin] = c.close;
      perTempo.set(c.time, riga);
    }
  }
  for (const t of [...perTempo.keys()].sort((a, b) => a - b)) {
    const riga = perTempo.get(t)!;
    if (coins.every((c) => riga[c] !== undefined)) curva.push({ time: t, valore: valoreA(riga) });
  }
  return curva;
}

// Le tre curve, nello stesso capitale iniziale della strategia. `null` = benchmark non calcolabile (dato mancante).
export function calcolaBenchmark(
  candele: Record<string, Candle[]>,
  partenza: PuntoPartenza,
  capitaleIniziale: number,
  costi: Costi,
): Record<NomeBenchmark, Curva | null> {
  if (!Number.isFinite(capitaleIniziale) || capitaleIniziale <= 0) {
    throw new Error(`benchmark: capitale iniziale non valido: ${capitaleIniziale}`);
  }
  if (!Number.isFinite(partenza.time)) throw new Error(`benchmark: time di partenza non valido: ${partenza.time}`);
  // I prezzi di partenza invalidi non danno errore: curvaBuyAndHold restituisce null per quel benchmark.
  const risultato = {} as Record<NomeBenchmark, Curva | null>;
  for (const nome of NOMI_BENCHMARK) {
    risultato[nome] = curvaBuyAndHold(COMPOSIZIONE[nome], candele, partenza, capitaleIniziale, costi);
  }
  return risultato;
}
