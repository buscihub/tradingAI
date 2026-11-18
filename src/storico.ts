import { join } from "node:path";
import { config } from "./config.ts";
import { MarketError, fetchKlinePage, loadCandles, saveCandles, type MarketOpts } from "./mercato.ts";
import type { Candle } from "./types.ts";

// Lo storico completo di una coppia: serve a misurare la strategia su tutte le candele che l'exchange ha (task 3.0),
// non solo sulle ultime 500 che tiene il ciclo. Sta in una cartella sua: `updateCandles` taglia a `maxCandles`
// e lo rovinerebbe.

export const storicoDir = (stateDir: string) => join(stateDir, "storico");

export type Buco = { dopo: number; prima: number; mancanti: number };

// Ore mancanti fra una candela e la successiva. Si aspetta candele in ordine di tempo.
export function trovaBuchi(candele: readonly Candle[], intSec: number): Buco[] {
  const buchi: Buco[] = [];
  for (let i = 1; i < candele.length; i++) {
    const salto = candele[i]!.time - candele[i - 1]!.time;
    if (salto > intSec) buchi.push({ dopo: candele[i - 1]!.time, prima: candele[i]!.time, mancanti: salto / intSec - 1 });
  }
  return buchi;
}

export interface Storico {
  candele: Candle[];
  pagine: number;
  buchi: Buco[];
}

// Scarica tutta la storia andando all'indietro, una pagina (1000 candele) alla volta: ogni richiesta chiede le candele
// fino a quella prima della più vecchia già avuta, e ci si ferma alla prima pagina vuota. All'indietro perché l'inizio
// della storia non si conosce in anticipo, la fine sì (adesso).
// Un errore a metà lancia e non scrive niente: uno storico a metà sembrerebbe intero e falserebbe la misura.
export async function scaricaStorico(dir: string, symbol: string, o: MarketOpts = {}, maxPagine = 200): Promise<Storico> {
  const intSec = Number(o.interval ?? config.market.interval) * 60;
  const perTempo = new Map<number, Candle>();
  let endSec: number | undefined;
  let pagine = 0;
  for (;;) {
    if (pagine >= maxPagine) throw new MarketError(`storico di ${symbol}: oltre ${maxPagine} pagine, mi fermo`);
    const pagina = await fetchKlinePage(symbol, o, { endSec, limit: 1000 });
    pagine++;
    if (pagina.length === 0) break;
    const piuVecchia = pagina[0]!.time;
    // Difesa da un exchange che ignora `end`: senza passi indietro il giro non finirebbe mai.
    if (endSec !== undefined && piuVecchia > endSec) throw new MarketError(`storico di ${symbol}: pagina fuori intervallo`);
    for (const c of pagina) perTempo.set(c.time, c); // la mappa toglie i doppioni fra pagine che si toccano
    endSec = piuVecchia - intSec;
  }
  const candele = [...perTempo.values()].sort((a, b) => a.time - b.time);
  if (candele.length === 0) throw new MarketError(`nessuna candela per ${symbol}`);
  saveCandles(dir, symbol, candele);
  return { candele, pagine, buchi: trovaBuchi(candele, intSec) };
}

export const caricaStorico = (dir: string, symbol: string): Candle[] => loadCandles(dir, symbol);
