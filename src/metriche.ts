import type { Curva, NomeBenchmark, OperazioneChiusa } from "./types.ts";

// Metriche della scheda (A14, task 3.4). Funzioni pure su operazioni chiuse e curve: niente I/O, niente orologio.
// Regola della guida: senza operazioni chiuse le metriche che le riguardano valgono `null`, mai 0 (la scheda scrive
// "nessuna operazione ancora"). Lo stesso vale quando manca il dato (curva vuota, nessuna vincente...): uno 0 sarebbe
// un numero inventato. Percentuali in punti (5 = 5%), come nel resto del progetto.
// Fuori dal modulo, di proposito: i tre numeri sui segnali (confermati/rifiutati/scaduti) dipendono dal task 4.3.
// `risultatoPct` si usa così com'è: la sua base la fissa il 3.1 (ADR-0022), qui non si ricalcola.

const ultimo = <T>(v: T[]): T | undefined => v[v.length - 1];

// Regola sui dati sporchi: se una qualunque istantanea ha valore o tempo non finito (NaN, Infinity) la metrica sulla
// curva vale null. Meglio nessun numero che un NaN che si propaga in silenzio o un valore che finge di essere vero.
const curvaFinita = (curva: Curva): boolean => curva.every((p) => Number.isFinite(p.valore) && Number.isFinite(p.time));

// Capitale attuale: valore dell'ultima istantanea. Curva vuota o con punti non finiti → null.
export function capitaleAttuale(curva: Curva): number | null {
  if (!curvaFinita(curva)) return null;
  return ultimo(curva)?.valore ?? null;
}

// Variazione percentuale dal primo all'ultimo valore. Servono due istantanee e un valore iniziale positivo.
export function variazionePct(curva: Curva): number | null {
  const prima = curva[0];
  const ultima = ultimo(curva);
  if (!prima || !ultima || curva.length < 2 || !(prima.valore > 0) || !curvaFinita(curva)) return null;
  return (ultima.valore / prima.valore - 1) * 100;
}

export type ConfrontoBenchmark = { variazionePct: number | null; differenzaPct: number | null };

// Per ogni benchmark: la sua variazione e la differenza "strategia meno benchmark", in punti percentuali
// (positiva = la strategia ha battuto il benchmark). Se uno dei due non è calcolabile la differenza è null.
export function confrontoBenchmark(
  strategia: Curva,
  benchmark: Record<NomeBenchmark, Curva>,
): Record<NomeBenchmark, ConfrontoBenchmark> {
  const mia = variazionePct(strategia);
  const esito = {} as Record<NomeBenchmark, ConfrontoBenchmark>;
  for (const nome of Object.keys(benchmark) as NomeBenchmark[]) {
    const loro = variazionePct(benchmark[nome]);
    esito[nome] = { variazionePct: loro, differenzaPct: mia === null || loro === null ? null : mia - loro };
  }
  return esito;
}

export function operazioniChiuse(ops: OperazioneChiusa[]): number | null {
  return ops.length === 0 ? null : ops.length;
}

// Vincente: risultato netto > 0. Perdente: < 0. Un'operazione esattamente a zero non è né l'una né l'altra.
export function vincenti(ops: OperazioneChiusa[]): number | null {
  return ops.length === 0 ? null : ops.filter((o) => o.risultato > 0).length;
}

export function perdenti(ops: OperazioneChiusa[]): number | null {
  return ops.length === 0 ? null : ops.filter((o) => o.risultato < 0).length;
}

// Win rate: vincenti sul totale delle chiuse (pareggi inclusi nel totale), in punti percentuali.
export function winRate(ops: OperazioneChiusa[]): number | null {
  if (ops.length === 0) return null;
  return (ops.filter((o) => o.risultato > 0).length / ops.length) * 100;
}

export function miglioreOperazionePct(ops: OperazioneChiusa[]): number | null {
  // reduce e non Math.max(...spread): lo spread di un array enorme manda in overflow lo stack.
  return ops.length === 0 ? null : ops.reduce((m, o) => Math.max(m, o.risultatoPct), -Infinity);
}

export function peggioreOperazionePct(ops: OperazioneChiusa[]): number | null {
  return ops.length === 0 ? null : ops.reduce((m, o) => Math.min(m, o.risultatoPct), Infinity);
}

const media = (xs: number[]): number | null => (xs.length === 0 ? null : xs.reduce((a, b) => a + b, 0) / xs.length);

// Risultato medio in USDC delle vincenti (e delle perdenti). Nessuna vincente (perdente) → null.
export function risultatoMedioVincenti(ops: OperazioneChiusa[]): number | null {
  return media(ops.filter((o) => o.risultato > 0).map((o) => o.risultato));
}

export function risultatoMedioPerdenti(ops: OperazioneChiusa[]): number | null {
  return media(ops.filter((o) => o.risultato < 0).map((o) => o.risultato));
}

// Drawdown massimo: la discesa più profonda dal massimo precedente, in punti percentuali, come numero positivo
// (20 = -20% dal picco). Si calcola sulla serie delle istantanee nell'ordine dato (cronologico). Curva vuota → null;
// una curva che non scende mai ha drawdown 0, che qui è un dato vero e non un'assenza.
export function drawdownMassimoPct(curva: Curva): number | null {
  if (curva.length === 0 || !curvaFinita(curva)) return null;
  let picco = curva[0]!.valore;
  let peggiore = 0;
  for (const { valore } of curva) {
    if (valore > picco) picco = valore;
    if (picco > 0) peggiore = Math.max(peggiore, (1 - valore / picco) * 100);
  }
  return peggiore;
}

export function commissioniTotali(ops: OperazioneChiusa[]): number | null {
  return ops.length === 0 ? null : ops.reduce((s, o) => s + o.commissioni, 0);
}

// Durata media in secondi.
export function durataMediaSecondi(ops: OperazioneChiusa[]): number | null {
  return media(ops.map((o) => o.durataSecondi));
}

// Percentuale del tempo osservato (dalla prima all'ultima istantanea) con almeno una posizione aperta. Gli intervalli
// di più coin che si sovrappongono contano una volta sola (unione). Si vedono solo le posizioni già chiuse: una
// ancora aperta non è in `ops` e non viene contata. Senza operazioni o con finestra nulla → null.
export function tempoInPosizionePct(ops: OperazioneChiusa[], curva: Curva): number | null {
  if (ops.length === 0 || curva.length < 2) return null;
  const inizio = curva[0]!.time;
  const fine = ultimo(curva)!.time;
  if (!(fine > inizio)) return null;
  const intervalli = ops
    .map((o) => [Math.max(o.tempoIngresso, inizio), Math.min(o.tempoUscita, fine)] as const)
    .filter(([a, b]) => b > a)
    .sort((x, y) => x[0] - y[0]);
  let coperto = 0;
  let fineCorrente = -Infinity;
  for (const [a, b] of intervalli) {
    const da = Math.max(a, fineCorrente);
    if (b > da) coperto += b - da;
    fineCorrente = Math.max(fineCorrente, b);
  }
  return (coperto / (fine - inizio)) * 100;
}
