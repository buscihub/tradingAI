import type { Costi, Side } from "./types.ts";

// Costi di un'operazione simulata: commissione e slippage per lato (A11, regola 13 del §2). Funzioni pure.
// Solo il portafoglio le usa (ADR-0016): il valutatore decide sul lordo, così i costi non si contano due volte.
// Come chiede A11: lo slippage peggiora il prezzo (più alto in acquisto, più basso in vendita) e la commissione si
// applica sul controvalore, in acquisto e in vendita. Le percentuali arrivano in punti (0,25 = 0,25%), come in
// config/strategia.json.
// Chi chiama sbaglia (costi negativi, prezzi non positivi) → errore: un numero sbagliato qui falserebbe ogni risultato.

const frazione = (pct: number) => pct / 100;

export function validaCosti(c: Costi): void {
  for (const [nome, valore] of [["commissionePct", c.commissionePct], ["slippagePct", c.slippagePct]] as const) {
    // Sopra il 100% una vendita darebbe un incasso negativo: non è un costo, è un dato sbagliato.
    if (!Number.isFinite(valore) || valore < 0 || valore >= 100) {
      throw new Error(`costi: ${nome} non valido: ${valore}`);
    }
  }
}

function validaPositivo(nome: string, x: number): void {
  if (!Number.isFinite(x) || x <= 0) throw new Error(`costi: ${nome} non valido: ${x}`);
}

// Prezzo a cui si esegue davvero: più alto in acquisto, più basso in vendita.
export function prezzoEseguito(riferimento: number, lato: Side, c: Costi): number {
  validaCosti(c);
  validaPositivo("prezzo di riferimento", riferimento);
  const s = frazione(c.slippagePct);
  return lato === "buy" ? riferimento * (1 + s) : riferimento * (1 - s);
}

export type Acquisto = { quantita: number; prezzoEseguito: number; commissione: number; speso: number };

// Si spende `importo` in tutto, commissione compresa: controvalore + commissione sul controvalore = importo.
// Così la cassa non va mai sotto zero: chi chiama sa esattamente quanto esce.
export function acquista(importo: number, riferimento: number, c: Costi): Acquisto {
  validaPositivo("importo", importo);
  const prezzo = prezzoEseguito(riferimento, "buy", c);
  const controvalore = importo / (1 + frazione(c.commissionePct));
  const commissione = importo - controvalore;
  return { quantita: controvalore / prezzo, prezzoEseguito: prezzo, commissione, speso: importo };
}

export type Vendita = { incasso: number; prezzoEseguito: number; commissione: number; lordo: number };

export function vendi(quantita: number, riferimento: number, c: Costi): Vendita {
  validaPositivo("quantità", quantita);
  const prezzo = prezzoEseguito(riferimento, "sell", c);
  const lordo = quantita * prezzo;
  const commissione = lordo * frazione(c.commissionePct);
  return { incasso: lordo - commissione, prezzoEseguito: prezzo, commissione, lordo };
}

// Perdita esatta, in punti percentuali, di un acquisto e una vendita allo stesso prezzo:
// (1 − (1−f)·(1−s) / ((1+f)·(1+s)))·100.
// Vale circa 2f + 2s (due commissioni più due slippage, la verifica di A11); lo scarto è del secondo ordine.
export function costoGiroPct(c: Costi): number {
  validaCosti(c);
  const f = frazione(c.commissionePct);
  const s = frazione(c.slippagePct);
  return (1 - ((1 - f) * (1 - s)) / ((1 + f) * (1 + s))) * 100;
}
