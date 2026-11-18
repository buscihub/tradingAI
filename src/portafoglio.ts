import { closeSync, fsyncSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { acquista, vendi } from "./costi.ts";
import type { Strategia } from "./strategia.ts";
import type { OperazioneChiusa, PosizioneSimulata, Side, StatoPortafoglio } from "./types.ts";
import type { PosizioneAperta, Segnale } from "./valutatore.ts";

// Il portafoglio simulato (guida A11, ADR-0022). Due metà separate:
// - apri e chiudi sono pure: stato vecchio → stato nuovo, niente file né orologio, l'argomento non si modifica.
//   Così il backtest del 3.5 le usa in memoria e i test non toccano il disco.
// - leggiPortafoglio e scriviPortafoglio sono le sole che toccano il file, scritto in modo atomico (regola 11).
// I costi passano solo da src/costi.ts (ADR-0016): qui non c'è nessuna formula di commissione o slippage.
// Chi chiama sbaglia (segnale dell'azione sbagliata, tempo in millisecondi, prezzo mancante) → errore.
// La situazione non lo permette (posizione già aperta, troppe posizioni, cassa finita, ordine sotto il minimo) → esito
// "rifiutata" con il motivo, stato invariato.
// L'operazione c'è già (stesso id, ADR-0003) → esito "già eseguita", stato invariato: ripetere non cambia niente.

export class ErrorePortafoglio extends Error {
  override name = "ErrorePortafoglio";
}

export type Esito<T> =
  | { esito: "eseguita"; stato: StatoPortafoglio; motivo: string; dettaglio: T }
  | { esito: "già eseguita" | "rifiutata"; stato: StatoPortafoglio; motivo: string };

// Della strategia servono quota, numero massimo di posizioni e costi; l'importo minimo d'ordine viene da src/config.ts
// (`config.portafoglio.importoMinimo`): non è un parametro della strategia ma un limite dell'exchange.
export type RegolePortafoglio = Pick<Strategia, "rischio" | "costi"> & { importoMinimo: number };

// Gli errori di costi.ts (costi negativi, prezzi non validi) diventano errori del portafoglio: chi chiama ne gestisce
// uno solo, ErrorePortafoglio, e il messaggio originale resta dentro.
function conCosti<T>(dove: string, calcolo: () => T): T {
  try {
    return calcolo();
  } catch (e: any) {
    if (e instanceof ErrorePortafoglio) throw e;
    throw new ErrorePortafoglio(`${dove}: ${e?.message ?? e}`);
  }
}

// Un tempo in secondi UTC, come Candle.time. Sotto 10¹¹ (anno 5138): un tempo in millisecondi (circa 1,7·10¹²) non
// passa. ADR-0016 ha affidato questo controllo al portafoglio, che crea la posizione: il valutatore non lo fa.
const TEMPO_MAX = 1e11;
export function validaTempo(t: number, nome = "tempo"): void {
  if (!Number.isInteger(t) || t <= 0 || t >= TEMPO_MAX) {
    throw new ErrorePortafoglio(`${nome} non valido: ${t} (attesi secondi UTC, come Candle.time)`);
  }
}

// Solo lettere maiuscole e cifre: l'id deve poter diventare un orderLinkId di Bybit nella Fase 9.
// La stessa regola vale per le chiavi e i mercati del file (validaStato).
const MERCATO = /^[A-Z0-9]+$/;
const mercatoOk = (m: unknown): m is string => typeof m === "string" && MERCATO.test(m);
function validaMercato(m: string): void {
  if (!mercatoOk(m)) throw new ErrorePortafoglio(`mercato non valido: ${JSON.stringify(m)}`);
}

const due = (n: number) => String(n).padStart(2, "0");

// AAAA-MM-GG-HHMM-MERCATO-lato, in UTC dall'apertura della candela (ADR-0003, ADR-0022).
// Esempio: 2026-11-18-1400-BTCUSDC-buy. Stessa candela, stesso mercato, stesso lato → stesso id, anche dopo un kill.
export function idSegnale(mercato: string, tempo: number, lato: Side): string {
  validaMercato(mercato);
  validaTempo(tempo);
  const d = new Date(tempo * 1000);
  const data = `${d.getUTCFullYear()}-${due(d.getUTCMonth() + 1)}-${due(d.getUTCDate())}`;
  return `${data}-${due(d.getUTCHours())}${due(d.getUTCMinutes())}-${mercato}-${lato}`;
}

export function nuovoPortafoglio(capitaleIniziale: number): StatoPortafoglio {
  if (!Number.isFinite(capitaleIniziale) || capitaleIniziale <= 0) {
    throw new ErrorePortafoglio(`capitale iniziale non valido: ${capitaleIniziale}`);
  }
  return { versione: 1, capitaleIniziale, cassa: capitaleIniziale, posizioni: {}, operazioni: [] };
}

// Quello che il valutatore vede: il prezzo del segnale, non l'eseguito (ADR-0022, punto 1). Stop e presa di profitto
// misurano il movimento del mercato; lo slippage d'ingresso lo conta già il portafoglio.
export function posizioneAperta(p: PosizioneSimulata): PosizioneAperta {
  return { mercato: p.mercato, prezzoIngresso: p.prezzoSegnale, tempoIngresso: p.tempoIngresso };
}

// Quanto è uscito dalla cassa all'apertura: controvalore più commissione d'ingresso. Non si salva, si ricava
// (ADR-0022, punto 5): per come acquista() lo calcola, quantità × prezzo eseguito ridà il controvalore.
export const spesoPosizione = (p: PosizioneSimulata) => p.quantita * p.prezzoEseguito + p.commissioneIngresso;

function prezzoValido(nome: string, x: number | undefined): number {
  if (typeof x !== "number" || !Number.isFinite(x) || x <= 0) throw new ErrorePortafoglio(`${nome} non valido: ${x}`);
  return x;
}

// Cassa più posizioni aperte ai prezzi dati (di solito le chiusure dell'ultima candela). Un prezzo mancante per una
// posizione aperta è un errore: valutarla a zero farebbe sembrare il portafoglio più povero e falserebbe la quota.
export function valorePortafoglio(stato: StatoPortafoglio, prezzi: Readonly<Record<string, number>>): number {
  let valore = stato.cassa;
  for (const p of Object.values(stato.posizioni)) valore += p.quantita * prezzoValido(`prezzo di ${p.mercato}`, prezzi[p.mercato]);
  return valore;
}

const rifiuta = (stato: StatoPortafoglio, motivo: string) => ({ esito: "rifiutata" as const, stato, motivo });
const giaEseguita = (stato: StatoPortafoglio, motivo: string) => ({ esito: "già eseguita" as const, stato, motivo });

// Apertura (A11). `tempo` è il `time` dell'ultima candela, quella su cui valuta() ha deciso: il segnale non lo porta.
// `prezzi` sono le chiusure della stessa candela per i mercati con una posizione aperta: servono alla quota.
export function apri(
  stato: StatoPortafoglio,
  segnale: Segnale,
  tempo: number,
  prezzi: Readonly<Record<string, number>>,
  regole: RegolePortafoglio,
): Esito<PosizioneSimulata> {
  if (segnale.azione !== "compra") throw new ErrorePortafoglio(`apri: atteso un segnale "compra", trovato "${segnale.azione}"`);
  if (!Number.isFinite(regole.importoMinimo) || regole.importoMinimo < 0) {
    throw new ErrorePortafoglio(`apri: importo minimo non valido: ${regole.importoMinimo}`);
  }
  const { mercato } = segnale;
  const id = idSegnale(mercato, tempo, "buy");
  prezzoValido(`prezzo del segnale su ${mercato}`, segnale.prezzo);

  // Prima l'idempotenza: una sveglia rilanciata sulla stessa candela ritrova l'id e non riapre (ADR-0003).
  if (stato.posizioni[mercato]?.id === id || stato.operazioni.some((o) => o.id === id)) {
    return giaEseguita(stato, `${id}: apertura già eseguita`);
  }
  const aperta = stato.posizioni[mercato];
  if (aperta) return rifiuta(stato, `${id}: su ${mercato} c'è già la posizione ${aperta.id}`);
  // Senza questa regola una sveglia rilanciata dopo una chiusura vedrebbe "nessuna posizione", riceverebbe un "compra"
  // con un id nuovo e riaprirebbe: un ordine che la prima sveglia non aveva dato (ADR-0022, punto 2).
  const recente = stato.operazioni.find((o) => o.mercato === mercato && o.tempoUscita >= tempo);
  if (recente) return rifiuta(stato, `${id}: ${recente.id} si è chiusa su questa candela o dopo`);
  // Il numero massimo di posizioni lo controlla il portafoglio, che sa quante ce ne sono (ADR-0022, punto 8).
  const aperte = Object.keys(stato.posizioni).length;
  if (aperte >= regole.rischio.maxPosizioni) {
    return rifiuta(stato, `${id}: già ${aperte} posizioni aperte, il massimo è ${regole.rischio.maxPosizioni}`);
  }

  // La quota è sul valore attuale, al massimo la cassa (ADR-0022, punto 6).
  const valore = valorePortafoglio(stato, prezzi);
  const importo = Math.min(stato.cassa, (regole.rischio.quotaCapitalePct / 100) * valore);
  if (!(importo > 0)) return rifiuta(stato, `${id}: cassa esaurita (${stato.cassa} USDC)`);

  const a = conCosti(`apri ${id}`, () => acquista(importo, segnale.prezzo, regole.costi));
  // L'importo minimo vale sul controvalore, cioè sul valore dell'ordine che vedrebbe l'exchange (ADR-0022, punto 8).
  const controvalore = a.quantita * a.prezzoEseguito;
  if (controvalore < regole.importoMinimo) {
    return rifiuta(stato, `${id}: ordine da ${controvalore} USDC, sotto l'importo minimo di ${regole.importoMinimo} USDC`);
  }
  const cassa = stato.cassa - a.speso;
  // Non dovrebbe mai succedere (importo ≤ cassa), ma se un calcolo desse un numero impossibile non si esegue (A11).
  if (!(a.quantita > 0) || !Number.isFinite(a.quantita) || !(cassa >= 0)) {
    return rifiuta(stato, `${id}: calcolo impossibile (quantità ${a.quantita}, cassa ${cassa})`);
  }

  const posizione: PosizioneSimulata = {
    id,
    idSegnale: id,
    mercato,
    quantita: a.quantita,
    prezzoSegnale: segnale.prezzo,
    prezzoEseguito: a.prezzoEseguito,
    tempoIngresso: tempo,
    commissioneIngresso: a.commissione,
    motivoIngresso: segnale.motivo,
  };
  return {
    esito: "eseguita",
    stato: { ...stato, cassa, posizioni: { ...stato.posizioni, [mercato]: posizione } },
    motivo: `${id}: comprati ${a.quantita} ${mercato} a ${a.prezzoEseguito} per ${importo} USDC`,
    dettaglio: posizione,
  };
}

// Chiusura (A11): stesso trattamento dell'apertura, slippage e commissione di nuovo.
// `tempo` è il `time` della candela del segnale d'uscita.
export function chiudi(
  stato: StatoPortafoglio,
  segnale: Segnale,
  tempo: number,
  regole: Pick<RegolePortafoglio, "costi">,
): Esito<OperazioneChiusa> {
  if (segnale.azione !== "vendi") throw new ErrorePortafoglio(`chiudi: atteso un segnale "vendi", trovato "${segnale.azione}"`);
  const { mercato } = segnale;
  const idUscita = idSegnale(mercato, tempo, "sell");
  prezzoValido(`prezzo del segnale su ${mercato}`, segnale.prezzo);

  // Prima lo storico, poi la posizione: se dopo la chiusura se n'è aperta un'altra sullo stesso mercato, la chiusura
  // vecchia ripetuta deve risultare "già eseguita", non chiudere la posizione nuova né sembrare un errore.
  const fatta = stato.operazioni.find((o) => o.mercato === mercato && o.tempoUscita === tempo);
  if (fatta) return giaEseguita(stato, `${idUscita}: chiusura di ${fatta.id} già eseguita`);
  const p = stato.posizioni[mercato];
  if (!p) return rifiuta(stato, `${idUscita}: nessuna posizione aperta su ${mercato}`);
  if (tempo < p.tempoIngresso) {
    throw new ErrorePortafoglio(`chiudi: uscita (${tempo}) prima dell'ingresso (${p.tempoIngresso}) su ${mercato}`);
  }

  const v = conCosti(`chiudi ${idUscita}`, () => vendi(p.quantita, segnale.prezzo, regole.costi));
  const speso = spesoPosizione(p);
  const risultato = v.incasso - speso;
  // Sul capitale speso: aprendo e chiudendo allo stesso prezzo vale esattamente −costoGiroPct (ADR-0022, punto 3).
  const risultatoPct = (risultato / speso) * 100;
  const cassa = stato.cassa + v.incasso;
  if (!Number.isFinite(risultatoPct) || !(cassa >= 0)) {
    return rifiuta(stato, `${idUscita}: calcolo impossibile (risultato ${risultato}, cassa ${cassa})`);
  }

  const operazione: OperazioneChiusa = {
    id: p.id,
    mercato,
    quantita: p.quantita,
    prezzoIngresso: p.prezzoEseguito,
    prezzoUscita: v.prezzoEseguito,
    tempoIngresso: p.tempoIngresso,
    tempoUscita: tempo,
    durataSecondi: tempo - p.tempoIngresso,
    risultato,
    risultatoPct,
    commissioni: p.commissioneIngresso + v.commissione,
    motivoIngresso: p.motivoIngresso,
    motivoUscita: segnale.motivo,
  };
  const { [mercato]: _chiusa, ...posizioni } = stato.posizioni;
  return {
    esito: "eseguita",
    stato: { ...stato, cassa, posizioni, operazioni: [...stato.operazioni, operazione] },
    motivo: `${idUscita}: venduti ${p.quantita} ${mercato} a ${v.prezzoEseguito}, risultato ${risultato} USDC`,
    dettaglio: operazione,
  };
}

// --- Il file del portafoglio ----------------------------------------------------------------------------------------

type Oggetto = Record<string, unknown>;
const isOggetto = (v: unknown): v is Oggetto => typeof v === "object" && v !== null && !Array.isArray(v);

function controlla(cond: boolean, messaggio: string): asserts cond {
  if (!cond) throw new ErrorePortafoglio(`portafoglio non valido: ${messaggio}`);
}
const finito = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const positivo = (v: unknown) => finito(v) && v > 0;
const nonNegativo = (v: unknown) => finito(v) && v >= 0;
const testo = (v: unknown) => typeof v === "string";
const tempoOk = (v: unknown) => Number.isInteger(v) && (v as number) > 0 && (v as number) < TEMPO_MAX;

// Il file è la verità sui soldi (regola 5): ogni numero si controlla. JSON trasforma NaN e Infinity in null, quindi
// anche un numero impossibile scritto per sbaglio si riconosce qui.
export function validaStato(x: unknown): StatoPortafoglio {
  controlla(isOggetto(x), "atteso un oggetto");
  controlla(x.versione === 1, `versione ${JSON.stringify(x.versione)}, attesa 1`);
  controlla(positivo(x.capitaleIniziale), `capitaleIniziale ${x.capitaleIniziale}`);
  controlla(nonNegativo(x.cassa), `cassa ${x.cassa}`);
  controlla(isOggetto(x.posizioni), "posizioni non è un oggetto");
  controlla(Array.isArray(x.operazioni), "operazioni non è un elenco");

  const ids = new Set<string>();
  const nuovoId = (id: unknown, dove: string) => {
    controlla(testo(id) && id !== "", `${dove}: id mancante`);
    controlla(!ids.has(id as string), `${dove}: id ripetuto ${id}`);
    ids.add(id as string);
  };

  for (const [chiave, p] of Object.entries(x.posizioni)) {
    const dove = `posizioni.${chiave}`;
    controlla(isOggetto(p), `${dove}: non è un oggetto`);
    controlla(mercatoOk(chiave), `${dove}: chiave non valida come mercato`);
    controlla(p.mercato === chiave, `${dove}: mercato ${JSON.stringify(p.mercato)} diverso dalla chiave`);
    nuovoId(p.id, dove);
    controlla(p.idSegnale === p.id, `${dove}: idSegnale ${JSON.stringify(p.idSegnale)} diverso dall'id`);
    controlla(positivo(p.quantita), `${dove}: quantita ${p.quantita}`);
    controlla(positivo(p.prezzoSegnale), `${dove}: prezzoSegnale ${p.prezzoSegnale}`);
    controlla(positivo(p.prezzoEseguito), `${dove}: prezzoEseguito ${p.prezzoEseguito}`);
    controlla(tempoOk(p.tempoIngresso), `${dove}: tempoIngresso ${p.tempoIngresso}`);
    controlla(nonNegativo(p.commissioneIngresso), `${dove}: commissioneIngresso ${p.commissioneIngresso}`);
    controlla(testo(p.motivoIngresso), `${dove}: motivoIngresso`);
  }

  x.operazioni.forEach((o: unknown, i) => {
    const dove = `operazioni[${i}]`;
    controlla(isOggetto(o), `${dove}: non è un oggetto`);
    nuovoId(o.id, dove);
    controlla(mercatoOk(o.mercato), `${dove}: mercato ${JSON.stringify(o.mercato)}`);
    controlla(positivo(o.quantita), `${dove}: quantita ${o.quantita}`);
    controlla(positivo(o.prezzoIngresso), `${dove}: prezzoIngresso ${o.prezzoIngresso}`);
    controlla(positivo(o.prezzoUscita), `${dove}: prezzoUscita ${o.prezzoUscita}`);
    controlla(tempoOk(o.tempoIngresso), `${dove}: tempoIngresso ${o.tempoIngresso}`);
    controlla(tempoOk(o.tempoUscita), `${dove}: tempoUscita ${o.tempoUscita}`);
    const tIn = o.tempoIngresso as number;
    const tOut = o.tempoUscita as number;
    controlla(tOut >= tIn, `${dove}: tempoUscita ${tOut} prima di tempoIngresso ${tIn}`);
    controlla(o.durataSecondi === tOut - tIn, `${dove}: durataSecondi ${o.durataSecondi}, attesa ${tOut - tIn}`);
    controlla(finito(o.risultato), `${dove}: risultato ${o.risultato}`);
    controlla(finito(o.risultatoPct), `${dove}: risultatoPct ${o.risultatoPct}`);
    controlla(nonNegativo(o.commissioni), `${dove}: commissioni ${o.commissioni}`);
    controlla(testo(o.motivoIngresso) && testo(o.motivoUscita), `${dove}: motivi`);
  });

  return x as unknown as StatoPortafoglio;
}

export const portafoglioPath = (dir: string) => join(dir, "portafoglio.json");

// File assente → portafoglio nuovo (`nuovo: true`, chi chiama lo scrive nel log). Il file non si crea qui.
// File illeggibile o corrotto → errore, e il file resta com'è per poterlo aprire: a differenza del testimone
// (ADR-0002), "corrotto = assente" azzererebbe in silenzio soldi, posizioni e storico (ADR-0022, punto 4).
// I file .tmp-* di una scrittura interrotta non si guardano (li toglie la scrittura riuscita successiva).
export function leggiPortafoglio(dir: string, capitaleIniziale: number): { stato: StatoPortafoglio; nuovo: boolean } {
  const f = portafoglioPath(dir);
  let grezzo: string;
  try {
    grezzo = readFileSync(f, "utf8");
  } catch (e: any) {
    if (e?.code === "ENOENT") return { stato: nuovoPortafoglio(capitaleIniziale), nuovo: true };
    throw new ErrorePortafoglio(`${f} non leggibile: ${e?.message ?? e}`);
  }
  let dati: unknown;
  try {
    dati = JSON.parse(grezzo);
  } catch (e: any) {
    throw new ErrorePortafoglio(`${f} corrotto (JSON non valido): ${e?.message ?? e}`);
  }
  try {
    return { stato: validaStato(dati), nuovo: false };
  } catch (e: any) {
    throw new ErrorePortafoglio(`${f}: ${e?.message ?? e}`);
  }
}

const PREFISSO_TMP = "portafoglio.json.tmp-";

// Vivo anche se appartiene a un altro utente (EPERM): solo ESRCH dice che il processo non c'è più.
function processoVivo(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e: any) {
    return e?.code !== "ESRCH";
  }
}

// I temporanei del portafoglio lasciati da un processo morto a metà scrittura. Quelli di un processo ancora vivo
// restano: potrebbe essere a metà della sua scrittura, e togliergli il file farebbe fallire il suo rename.
// Gli altri file della cartella (il testimone, i suoi temporanei) non si toccano.
function pulisciTemporanei(dir: string): void {
  for (const nome of readdirSync(dir)) {
    if (!nome.startsWith(PREFISSO_TMP)) continue;
    const pid = Number(nome.slice(PREFISSO_TMP.length));
    if (!Number.isInteger(pid) || pid <= 0 || pid === process.pid || processoVivo(pid)) continue;
    rmSync(join(dir, nome), { force: true });
  }
}

// Atomica (regola 11): file temporaneo, fsync, rename. Se il processo muore a metà scrittura (anche con SIGKILL), chi
// legge vede il file vecchio o quello nuovo, mai uno a metà: lo provano i test del rompilo.
// Contro lo spegnimento improvviso della macchina la protezione è parziale: l'fsync del file aiuta, ma su macOS
// fsync non svuota la cache del disco (servirebbe F_FULLFSYNC) e manca l'fsync della cartella dopo il rename, quindi
// dopo un blackout il rename potrebbe non esserci. Uno stato non valido non si scrive: il file precedente resta intatto.
// Il lucchetto contro due scritture insieme è di chi chiama (ADR-0003).
export function scriviPortafoglio(dir: string, stato: StatoPortafoglio): void {
  validaStato(stato);
  mkdirSync(dir, { recursive: true });
  const f = portafoglioPath(dir);
  const tmp = join(dir, `${PREFISSO_TMP}${process.pid}`);
  try {
    const fd = openSync(tmp, "w");
    try {
      // writeFileSync su un descrittore ripete la scrittura finché è completa; writeSync potrebbe scriverne solo una parte.
      writeFileSync(fd, JSON.stringify(stato, null, 2));
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    renameSync(tmp, f);
  } catch (e) {
    // Disco pieno, permessi, percorso occupato: il file vecchio resta com'è, e il temporaneo non resta in giro.
    rmSync(tmp, { force: true });
    throw e;
  }
  // Dopo una scrittura riuscita il file buono c'è: i temporanei orfani non servono più a niente.
  pulisciTemporanei(dir);
}
