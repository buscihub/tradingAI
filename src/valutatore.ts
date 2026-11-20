import { emaSerie, incrocio, rapportoVolume, rsi, sma, smaSerie } from "./indicatori.ts";
import type { IngressoRsiIncrocio, IngressoSopraEma, RegimeBtcConf, Strategia } from "./strategia.ts";
import type { Candle } from "./types.ts";

// Il valutatore (guida Parte 5.3, A10; ADR-0016, ADR-0021): candele chiuse + posizione + strategia → segnale o null.
// Puro: niente file, rete, orologio, numeri casuali; non modifica gli argomenti. Mille chiamate uguali, mille risultati
// uguali. Si fida che le candele siano chiuse, in ordine e senza buchi (mercato.ts): l'ultima è quella su cui si decide.
// `time` è in secondi UTC, come in types.ts: anche `tempoIngresso` deve esserlo (Bybit dà millisecondi, mercato.ts
// li converte; un valore in millisecondi qui farebbe slittare in silenzio l'uscita per tempo).
// I costi non toccano i prezzi né le soglie: li applica il portafoglio (3.1). Qui compaiono solo come netto stimato.
// Gli import da strategia.ts e types.ts sono solo tipi: a runtime l'unico modulo usato è indicatori.ts.

// Posizione aperta: `tempoIngresso` è il `time` della candela che ha generato il segnale di ingresso.
export type PosizioneAperta = { mercato: string; prezzoIngresso: number; tempoIngresso: number };

// Le candele degli altri mercati che la strategia può guardare. Oggi solo BTC, per il regime (ADR-0021).
export type ContestoMercato = { candeleBtc: readonly Candle[] };

// Un valore misurato al momento della decisione. Soglia e ok sono null per i valori solo informativi (il netto stimato).
export type Condizione = { nome: string; valore: number; soglia: number | null; ok: boolean | null };

export type Segnale = {
  azione: "compra" | "vendi";
  mercato: string;
  prezzo: number; // chiusura dell'ultima candela: riferimento, non prezzo di esecuzione
  motivo: string;
  condizioni: Condizione[];
};

export type Regime = "rialzo" | "laterale" | "ribasso";
export type StatoRegime = { regime: Regime; distanzaMediaPct: number; variazionePct: number };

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
// Interi con il punto delle migliaia: 4800 → "4.800".
const fmtIntero = (n: number) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ".");

// I confronti alle soglie si fanno sul movimento arrotondato a 6 decimali: (6,58/7 − 1)·100 in virgola mobile dà
// −5,999999999999995 e lo stop a −6% non scatterebbe. Un milionesimo di punto è sotto ogni prezzo quotato.
const arrotonda6 = (x: number) => Math.round(x * 1e6) / 1e6;
// Distanza in punti percentuali di `x` da `riferimento`, già arrotondata.
const distanzaPct = (x: number, riferimento: number) => arrotonda6((x / riferimento - 1) * 100);

// Ultimo valore della EMA sulle chiusure, o null se non calcolabile (poche candele, un valore non finito).
const ultimaEma = (chiusure: number[], periodo: number): number | null => emaSerie(chiusure, periodo).at(-1) ?? null;

// Regime di BTC sull'ultima candela ricevuta (ADR-0018): rialzo se la chiusura è sopra la media semplice e la
// variazione è positiva, ribasso se è sotto e la variazione è negativa, laterale negli altri casi (pareggi compresi).
// I confronti si fanno sui valori arrotondati a 6 decimali, come le soglie del valutatore: una distanza dalla media
// sotto il milionesimo di punto vale zero, quindi laterale.
// Null se non calcolabile: servono max(mediaPeriodo, variazionePeriodo + 1) candele con chiusure valide.
// La media si calcola solo sull'ultima finestra: smaSerie sull'intera serie costerebbe n·mediaPeriodo.
// Le candele si contano, non le ore: con un buco nello storico la variazione copre un po' più di tempo.
export function regimeBtc(candeleBtc: readonly Candle[], conf: RegimeBtcConf): StatoRegime | null {
  const serve = Math.max(conf.mediaPeriodo, conf.variazionePeriodo + 1);
  if (candeleBtc.length < serve) return null;
  const chiusure = candeleBtc.slice(-serve).map((c) => c.close);
  const ultima = chiusure[chiusure.length - 1];
  const passata = chiusure[chiusure.length - 1 - conf.variazionePeriodo];
  const media = sma(chiusure.slice(-conf.mediaPeriodo), conf.mediaPeriodo);
  if (media === null || !(media > 0) || !(passata > 0) || !Number.isFinite(passata)) return null;
  if (!(ultima > 0) || !Number.isFinite(ultima)) return null;

  const distanzaMediaPct = distanzaPct(ultima, media);
  const variazionePct = distanzaPct(ultima, passata);
  let regime: Regime = "laterale";
  if (distanzaMediaPct > 0 && variazionePct > 0) regime = "rialzo";
  else if (distanzaMediaPct < 0 && variazionePct < 0) regime = "ribasso";
  return { regime, distanzaMediaPct, variazionePct };
}

export function valuta(
  mercato: string,
  candele: readonly Candle[],
  posizione: PosizioneAperta | null,
  strategia: Strategia,
  contesto: ContestoMercato | null = null,
): Segnale | null {
  if (posizione !== null && posizione.mercato !== mercato) {
    // Errore di chi chiama, non un caso di mercato: un null qui nasconderebbe una posizione mai chiusa.
    throw new Error(`valuta: posizione su ${posizione.mercato} passata per ${mercato}`);
  }
  if (posizione === null && strategia.ingresso.regimeBtc !== null && contesto === null) {
    // Errore di chi chiama (ADR-0021): un null terrebbe la strategia ferma senza dire perché.
    throw new Error(`valuta: la strategia vuole il regime di BTC ma mancano le sue candele (contesto) per ${mercato}`);
  }
  if (candele.length === 0) return null;
  if (posizione) return valutaUscita(mercato, candele, posizione, strategia);

  const base =
    strategia.ingresso.tipo === "sopraEma"
      ? ingressoSopraEma(mercato, candele, strategia.ingresso)
      : ingressoRsiIncrocio(mercato, candele, strategia.ingresso);
  // Il regime si calcola solo se la variante vuole entrare: è il conto più caro, e l'esito non cambia.
  if (base === null || strategia.ingresso.regimeBtc === null) return base;
  return filtraRegime(base, candele, strategia.ingresso.regimeBtc, contesto!);
}

// Tutte e tre le condizioni, sull'ultima candela chiusa. Un indicatore incalcolabile → null: mai su dati parziali.
function ingressoRsiIncrocio(mercato: string, candele: readonly Candle[], ing: IngressoRsiIncrocio): Segnale | null {
  const { rsi: confRsi, medie, volume } = ing;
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

// Filtro di tendenza (ADR-0019): la chiusura almeno `marginePct` sopra la EMA. "Almeno" vuol dire ≥, sul movimento
// arrotondato a 6 decimali come le uscite (ADR-0016).
// L'ingresso guarda un livello, non un incrocio: dopo uno stop, se la chiusura è ancora sopra la EMA del margine, la
// candela successiva rientra. È il comportamento della ricerca e di ADR-0019 (ADR-0021), non una svista.
// Con meno candele del periodo la EMA non esiste e non si entra. Per una EMA stabile servono però diverse volte il
// periodo: la serie parte dalla media semplice delle prime candele ricevute, e quel seme pesa ancora circa il 13,5%
// dopo un altro periodo (e^−2). Il ciclo ne passa almeno 8.761, quante ne vuole il regime (ADR-0021).
function ingressoSopraEma(mercato: string, candele: readonly Candle[], ing: IngressoSopraEma): Segnale | null {
  const chiusure = candele.map((c) => c.close);
  const chiusura = chiusure[chiusure.length - 1];
  const ema = ultimaEma(chiusure, ing.emaPeriodo);
  if (ema === null || !(ema > 0) || !Number.isFinite(chiusura)) return null;

  const distanza = distanzaPct(chiusura, ema);
  if (distanza < ing.marginePct) return null;
  const condizioni: Condizione[] = [{ nome: "distanzaEmaPct", valore: distanza, soglia: ing.marginePct, ok: true }];
  const motivo =
    `chiusura a ${fmtPrezzo(chiusura)}, ${fmtSegno(distanza)}% dalla EMA ${fmtIntero(ing.emaPeriodo)} ` +
    `a ${fmtPrezzo(ema)}, almeno +${fmt(ing.marginePct)}%`;
  return { azione: "compra", mercato, prezzo: chiusura, motivo, condizioni };
}

// Blocco degli ingressi (ADR-0019, ADR-0021): null se il regime di BTC è "ribasso" o non è calcolabile, e se l'ultima
// candela di BTC non è quella della coin (un dato in ritardo: si aspetta la candela successiva).
function filtraRegime(
  base: Segnale,
  candele: readonly Candle[],
  conf: RegimeBtcConf,
  contesto: ContestoMercato,
): Segnale | null {
  const btc = contesto.candeleBtc;
  if (btc.length === 0 || btc[btc.length - 1].time !== candele[candele.length - 1].time) return null;
  const stato = regimeBtc(btc, conf);
  if (stato === null || stato.regime === "ribasso") return null;

  const codice = stato.regime === "rialzo" ? 1 : 0;
  const condizioni: Condizione[] = [
    ...base.condizioni,
    { nome: "btcDistanzaMediaPct", valore: stato.distanzaMediaPct, soglia: null, ok: null },
    { nome: "btcVariazionePct", valore: stato.variazionePct, soglia: null, ok: null },
    // 1 rialzo, 0 laterale, −1 ribasso: entra tutto tranne il ribasso.
    { nome: "regimeBtc", valore: codice, soglia: -1, ok: true },
  ];
  // "sulla media" quando la distanza, già arrotondata per la stampa, è zero: "0% sopra" non vuol dire niente.
  const distanza = fmt(Math.abs(stato.distanzaMediaPct));
  const rispetto =
    distanza === "0"
      ? "sulla media"
      : `${distanza}% ${stato.distanzaMediaPct > 0 ? "sopra" : "sotto"} la media`;
  const motivo =
    `${base.motivo}; regime di BTC ${stato.regime}: ${rispetto} a ${fmtIntero(conf.mediaPeriodo)}, ` +
    `${fmtSegno(stato.variazionePct)}% in ${fmtIntero(conf.variazionePeriodo)} candele`;
  return { ...base, motivo, condizioni };
}

// Uscite sulla chiusura dell'ultima candela, in ordine: stop, presa di profitto, sotto la EMA, tempo (ADR-0016,
// ADR-0021). Quelle a null nel file non esistono e non compaiono fra le condizioni.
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

  const { presaProfittoPct, stopPct, maxCandele, sottoEma } = s.uscita;
  const lordoPct = distanzaPct(chiusura, p.prezzoIngresso);
  // Stima: due commissioni e due slippage, uno per lato. Il conto esatto lo fa il portafoglio (3.1).
  const nettoPct = lordoPct - 2 * (s.costi.commissionePct + s.costi.slippagePct);

  const condizioni: Condizione[] = [];
  const stop = lordoPct <= -stopPct;
  condizioni.push({ nome: "stopPct", valore: lordoPct, soglia: -stopPct, ok: stop });

  let presa = false;
  if (presaProfittoPct !== null) {
    presa = lordoPct >= presaProfittoPct;
    condizioni.push({ nome: "presaProfittoPct", valore: lordoPct, soglia: presaProfittoPct, ok: presa });
  }

  // EMA non calcolabile con una posizione aperta (meno candele del periodo, o una chiusura non valida nella finestra):
  // errore, non null. Un null terrebbe la posizione senza la sua uscita principale, e il ciclo non se ne accorgerebbe;
  // meglio fermarsi e dirlo. Vale anche se lo stop scatterebbe: la finestra sbagliata va corretta comunque.
  // Come per l'ingresso, una EMA stabile vuole diverse volte il periodo di candele (vedi ingressoSopraEma).
  let sotto = false;
  let ema = 0;
  let distanzaEma = 0;
  if (sottoEma !== null) {
    const valore = ultimaEma(candele.map((c) => c.close), sottoEma.periodo);
    if (valore === null || !(valore > 0)) {
      throw new Error(
        `valuta: EMA ${sottoEma.periodo} non calcolabile per l'uscita di ${mercato}: ricevute ${candele.length} ` +
          `candele, ne servono almeno ${sottoEma.periodo} con chiusure valide`,
      );
    }
    ema = valore;
    distanzaEma = distanzaPct(chiusura, ema);
    sotto = distanzaEma <= -sottoEma.marginePct;
    condizioni.push({ nome: "sottoEmaPct", valore: distanzaEma, soglia: -sottoEma.marginePct, ok: sotto });
  }

  let tempo = false;
  let trascorse = 0;
  if (maxCandele !== null) {
    trascorse = candele.filter((c) => c.time > p.tempoIngresso).length;
    tempo = trascorse >= maxCandele;
    condizioni.push({ nome: "candeleTrascorse", valore: trascorse, soglia: maxCandele, ok: tempo });
  }

  if (!stop && !presa && !sotto && !tempo) return null;
  condizioni.push({ nome: "nettoStimatoPct", valore: nettoPct, soglia: null, ok: null });

  const daIngresso = `chiusura a ${fmtPrezzo(chiusura)}, ${fmtSegno(lordoPct)}% dall'ingresso a ${fmtPrezzo(p.prezzoIngresso)}`;
  const netto = `netto stimato dopo i costi ${fmtSegno(nettoPct)}%`;
  let causa: string;
  if (stop) causa = `stop di perdita: ${daIngresso}, oltre la soglia di -${fmt(stopPct)}%`;
  else if (presa) causa = `presa di profitto: ${daIngresso}, oltre la soglia di +${fmt(presaProfittoPct!)}%`;
  else if (sotto) {
    causa =
      `uscita sotto la EMA: ${fmtSegno(distanzaEma)}% dalla EMA ${fmtIntero(sottoEma!.periodo)} a ${fmtPrezzo(ema)}, ` +
      `oltre la soglia di -${fmt(sottoEma!.marginePct)}%; ${daIngresso}`;
  } else causa = `uscita per tempo: ${trascorse} candele dall'ingresso, limite ${maxCandele}; ${daIngresso}`;

  return { azione: "vendi", mercato, prezzo: chiusura, motivo: `${causa}; ${netto}`, condizioni };
}
