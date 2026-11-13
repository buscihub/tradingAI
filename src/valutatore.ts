import { emaSerie, incrocio, rapportoVolume, rsi, smaSerie } from "./indicatori.ts";
import type { Strategia } from "./strategia.ts";
import type { Candle } from "./types.ts";

// Il valutatore (guida Parte 5.3, A10; ADR-0016): candele chiuse + posizione + strategia → segnale o null.
// Puro: niente file, rete, orologio, numeri casuali; non modifica gli argomenti. Mille chiamate uguali, mille risultati
// uguali. Si fida che le candele siano chiuse, in ordine e senza buchi (mercato.ts): l'ultima è quella su cui si decide.
// `time` è in secondi UTC, come in types.ts: anche `tempoIngresso` deve esserlo (Bybit dà millisecondi, mercato.ts
// li converte; un valore in millisecondi qui farebbe slittare in silenzio l'uscita per tempo).
// I costi non toccano i prezzi né le soglie: li applica il portafoglio (3.1). Qui compaiono solo come netto stimato.
// Gli import da strategia.ts e types.ts sono solo tipi: a runtime l'unico modulo usato è indicatori.ts.

// Posizione aperta: `tempoIngresso` è il `time` della candela che ha generato il segnale di ingresso.
export type PosizioneAperta = { mercato: string; prezzoIngresso: number; tempoIngresso: number };

// Un valore misurato al momento della decisione. Soglia e ok sono null per i valori solo informativi (il netto stimato).
export type Condizione = { nome: string; valore: number; soglia: number | null; ok: boolean | null };

export type Segnale = {
  azione: "compra" | "vendi";
  mercato: string;
  prezzo: number; // chiusura dell'ultima candela: riferimento, non prezzo di esecuzione
  motivo: string;
  condizioni: Condizione[];
};

// Numeri all'italiana senza Intl: il risultato non dipende dalla localizzazione della macchina.
// Al massimo `decimali` cifre, senza zeri finali: 32 → "32", 29.44 → "29,4".
export function fmt(x: number, decimali = 1): string {
  return String(Number(x.toFixed(decimali))).replace(".", ",");
}
// Il segno si decide sul valore già arrotondato: +0,04 si scrive "0", non "+0".
const fmtSegno = (x: number) => {
  const testo = fmt(x);
  return testo !== "0" && x > 0 ? `+${testo}` : testo;
};
const fmtPrezzo = (x: number) => fmt(x, 4);

// I confronti alle soglie si fanno sul movimento arrotondato a 6 decimali: (6,58/7 − 1)·100 in virgola mobile dà
// −5,999999999999995 e lo stop a −6% non scatterebbe. Un milionesimo di punto è sotto ogni prezzo quotato.
const arrotonda6 = (x: number) => Math.round(x * 1e6) / 1e6;

export function valuta(
  mercato: string,
  candele: readonly Candle[],
  posizione: PosizioneAperta | null,
  strategia: Strategia,
): Segnale | null {
  if (posizione !== null && posizione.mercato !== mercato) {
    // Errore di chi chiama, non un caso di mercato: un null qui nasconderebbe una posizione mai chiusa.
    throw new Error(`valuta: posizione su ${posizione.mercato} passata per ${mercato}`);
  }
  if (candele.length === 0) return null;
  return posizione ? valutaUscita(mercato, candele, posizione, strategia) : valutaIngresso(mercato, candele, strategia);
}

// Tutte e tre le condizioni, sull'ultima candela chiusa. Un indicatore incalcolabile → null: mai su dati parziali.
function valutaIngresso(mercato: string, candele: readonly Candle[], s: Strategia): Segnale | null {
  const { rsi: confRsi, medie, volume } = s.ingresso;
  const chiusure = candele.map((c) => c.close);

  const valoreRsi = rsi(chiusure, confRsi.periodo);
  const serie = medie.tipo === "ema" ? emaSerie : smaSerie;
  const breve = serie(chiusure, medie.breve);
  const lunga = serie(chiusure, medie.lunga);
  const rapporto = rapportoVolume(candele, volume.periodo);

  // incrocio() dà null sia per "nessun incrocio" sia per "dati mancanti": qui serve distinguerli.
  const [b0, b1] = breve.slice(-2);
  const [l0, l1] = lunga.slice(-2);
  if (valoreRsi === null || rapporto === null || breve.length < 2) return null;
  if (b0 === null || b1 === null || l0 === null || l1 === null) return null;

  const condizioni: Condizione[] = [
    { nome: "rsi", valore: valoreRsi, soglia: confRsi.sotto, ok: valoreRsi < confRsi.sotto },
    // valore e soglia sono le due medie sull'ultima candela; ok vale solo se la breve è passata sopra proprio ora.
    { nome: "incrocioMedie", valore: b1, soglia: l1, ok: incrocio(breve, lunga) === "su" },
    { nome: "rapportoVolume", valore: rapporto, soglia: volume.minimoRapporto, ok: rapporto >= volume.minimoRapporto },
  ];
  if (!condizioni.every((c) => c.ok)) return null;

  const nomeMedia = medie.tipo.toUpperCase();
  const motivo =
    `RSI a ${fmt(valoreRsi)} sotto la soglia di ${fmt(confRsi.sotto)}, ` +
    `${nomeMedia} ${medie.breve} sopra la ${medie.lunga} da questa candela, ` +
    `volume ${fmt(rapporto)} volte la media delle ${volume.periodo} precedenti`;
  return { azione: "compra", mercato, prezzo: chiusure[chiusure.length - 1], motivo, condizioni };
}

// Uscite sulla chiusura dell'ultima candela, in ordine: stop, presa di profitto, tempo (ADR-0016).
// Massimo e minimo della candela arrivano con il task 3.2 (A12).
function valutaUscita(mercato: string, candele: readonly Candle[], p: PosizioneAperta, s: Strategia): Segnale | null {
  // Prezzo d'ingresso non valido: la posizione è corrotta e nessuna candela futura la sistema. Un null la terrebbe
  // aperta per sempre, anche oltre l'uscita per tempo: meglio fermarsi e dirlo (ADR-0016).
  if (!(p.prezzoIngresso > 0) || !Number.isFinite(p.prezzoIngresso)) {
    throw new Error(`valuta: prezzo d'ingresso non valido per ${p.mercato}: ${p.prezzoIngresso}`);
  }
  // Chiusura non valida: è un dato di mercato, si aspetta la candela successiva.
  const chiusura = candele[candele.length - 1].close;
  if (!Number.isFinite(chiusura)) return null;

  const { presaProfittoPct, stopPct, maxCandele } = s.uscita;
  const lordoPct = arrotonda6((chiusura / p.prezzoIngresso - 1) * 100);
  // Stima: due commissioni e due slippage, uno per lato. Il conto esatto lo fa il portafoglio (3.1).
  const nettoPct = lordoPct - 2 * (s.costi.commissionePct + s.costi.slippagePct);
  const trascorse = candele.filter((c) => c.time > p.tempoIngresso).length;

  const stop = lordoPct <= -stopPct;
  const presa = lordoPct >= presaProfittoPct;
  const tempo = trascorse >= maxCandele;
  if (!stop && !presa && !tempo) return null;

  const condizioni: Condizione[] = [
    { nome: "stopPct", valore: lordoPct, soglia: -stopPct, ok: stop },
    { nome: "presaProfittoPct", valore: lordoPct, soglia: presaProfittoPct, ok: presa },
    { nome: "candeleTrascorse", valore: trascorse, soglia: maxCandele, ok: tempo },
    { nome: "nettoStimatoPct", valore: nettoPct, soglia: null, ok: null },
  ];

  const daIngresso = `chiusura a ${fmtPrezzo(chiusura)}, ${fmtSegno(lordoPct)}% dall'ingresso a ${fmtPrezzo(p.prezzoIngresso)}`;
  const netto = `netto stimato dopo i costi ${fmtSegno(nettoPct)}%`;
  let causa: string;
  if (stop) causa = `stop di perdita: ${daIngresso}, oltre la soglia di -${fmt(stopPct)}%`;
  else if (presa) causa = `presa di profitto: ${daIngresso}, oltre la soglia di +${fmt(presaProfittoPct)}%`;
  else causa = `uscita per tempo: ${trascorse} candele dall'ingresso, limite ${maxCandele}; ${daIngresso}`;

  return { azione: "vendi", mercato, prezzo: chiusura, motivo: `${causa}; ${netto}`, condizioni };
}
