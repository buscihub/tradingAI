# ADR-0022: Portafoglio simulato: prezzo del segnale al valutatore, id dalla candela, file che non si azzera

- **Data:** 2026-11-18
- **Stato:** Accettata
- **Task collegato:** §5.1 · 3.1

## Contesto

Il task 3.1 costruisce il portafoglio simulato (A11): apre e chiude posizioni con slippage e commissione (`src/costi.ts`)
su 120 USDC, al massimo una posizione per coin, circa un terzo del capitale ciascuna. I tipi sono già fissati in
`src/types.ts` (`PosizioneSimulata`, `OperazioneChiusa`, `StatoPortafoglio`), ma la guida e i tipi lasciano aperti sette
punti. La posizione tiene due prezzi (del segnale ed eseguito) e non dice quale dei due va a `valuta` come
`prezzoIngresso`. Il `Segnale` non ha un id né un tempo, mentre ADR-0003 vuole id deterministici. A11 chiede il
risultato "in percentuale" senza dire su quale base. Nel simulato il file del portafoglio è la verità sui soldi
(regola 5), quindi un file rotto non si può trattare come il testimone. Il tipo non dice se la posizione deve salvare
quanto è uscito dalla cassa. `quotaCapitalePct: 33` non dice "33% di cosa". E il capitale iniziale non ha ancora un
posto. In revisione l'autore ha aggiunto due limiti all'apertura (punto 8).

## Decisione

1. **A `valuta` va il prezzo del segnale.** La posizione si passa al valutatore come
   `{ mercato, prezzoIngresso: prezzoSegnale, tempoIngresso }`. Stop e presa di profitto misurano così il movimento del
   mercato dalla chiusura della candela d'ingresso, come prevede ADR-0016 (soglie sul lordo, costi solo nel
   portafoglio) e come ha fatto la ricerca che ha portato ad ADR-0019 (ingresso e stop misurati sulla chiusura).
   `prezzoEseguito` serve solo ai conti del portafoglio e allo storico (`OperazioneChiusa.prezzoIngresso` resta
   l'eseguito, come dice il tipo).
2. **L'id nasce dalla candela, nel formato di ADR-0003.** Il segnale non ha un tempo: chi chiama passa al portafoglio
   anche il `time` dell'ultima candela, quella su cui `valuta` ha deciso. Da lì
   `idSegnale = AAAA-MM-GG-HHMM-MERCATO-lato`, con data e ora **UTC** dell'apertura della candela (come `Candle.time`),
   `MERCATO` come in `Segnale.mercato` e `lato` `buy`/`sell` come `Side`: per esempio `2026-11-18-1400-BTCUSDC-buy`.
   Il mercato deve rispettare `/^[A-Z0-9]+$/` (solo maiuscole e cifre), altrimenti è un errore: l'id resta adatto
   all'`orderLinkId` di Bybit. La stessa regola vale per le chiavi e i mercati letti dal file.
   La posizione eredita l'id del segnale che l'ha aperta (`id = idSegnale`), e l'operazione chiusa l'id della posizione.
   Lo stesso `time` diventa `tempoIngresso`, che il portafoglio valida in secondi (intero positivo sotto 10¹¹: un valore
   in millisecondi vale circa 1,7·10¹² e viene respinto), come ADR-0016 gli aveva affidato.
   Ripetere un'operazione non cambia niente:
   - apertura con un id già presente nelle posizioni o nelle operazioni → "già eseguita", stato invariato;
   - chiusura con lo stesso mercato e lo stesso tempo di un'operazione già nello storico → "già eseguita". Lo storico si
     guarda prima della posizione aperta: dopo una chiusura e una riapertura, la chiusura vecchia ripetuta non tocca la
     posizione nuova;
   - apertura su un mercato con una posizione aperta (id diverso) → rifiutata;
   - apertura su un mercato dove un'operazione si è chiusa sulla stessa candela o dopo → rifiutata. Senza questa regola,
     una sveglia rilanciata sulla stessa candela dopo una chiusura vedrebbe "nessuna posizione", otterrebbe un "compra"
     con un id nuovo e riaprirebbe: un ordine che la prima sveglia non aveva dato.
3. **Il risultato percentuale è sul capitale speso.** `risultato = incasso − speso` e
   `risultatoPct = risultato / speso · 100`, dove `speso` è quanto è uscito dalla cassa all'apertura (controvalore più
   commissione d'ingresso, l'`importo` di `acquista`). Aprendo e chiudendo allo stesso prezzo `risultatoPct` vale
   esattamente `−costoGiroPct` (−0,6976% con i costi di oggi): è la verifica di A11, e la stessa base della ricerca
   (resa = incasso / capitale del comparto − 1).
4. **Il file sta in `<stateDir>/portafoglio.json`** (`state/` di norma, `state-fake/` con `--fake`, entrambe ignorate da
   git) e si scrive in modo atomico come il testimone: file temporaneo `portafoglio.json.tmp-<pid>` e `rename`
   (regola 11), dopo ogni apertura o chiusura e prima di qualsiasi notifica. Le funzioni che aprono e chiudono sono pure
   (stato vecchio → stato nuovo, nessun file); lettura e scrittura sono due funzioni a parte che prendono la cartella,
   così il backtest del 3.5 usa il portafoglio in memoria e i test usano una cartella temporanea. Il lucchetto resta
   di chi chiama (ADR-0003): il portafoglio non ne prende uno suo.
   - **File assente** → portafoglio nuovo, con il capitale iniziale e nessuna posizione. Chi chiama lo dice nel log.
   - **File corrotto** (JSON non valido, `versione` diversa da 1, un numero non finito, cassa negativa, quantità non
     positiva, una chiave che non coincide con `mercato` o non è un mercato valido, `idSegnale` diverso dall'`id`, id
     ripetuti, un'uscita prima dell'ingresso, `durataSecondi` diversa da uscita meno ingresso) → errore e ciclo fermo; il file non si tocca,
     così si può aprire e capire cosa è successo. A differenza del testimone (ADR-0002), qui "corrotto = assente"
     vorrebbe dire azzerare in silenzio soldi, posizioni e storico.
   - I file `portafoglio.json.tmp-*` rimasti da una scrittura interrotta si ignorano in lettura; la scrittura riuscita
     successiva toglie quelli di processi morti (quelli di un processo vivo restano: potrebbe essere a metà della sua
     scrittura). Se una scrittura fallisce, il suo temporaneo si cancella e il file vecchio resta.
   - Prima del `rename` il temporaneo riceve un `fsync`. Protegge dal processo ucciso a metà (provato con `SIGKILL`),
     non del tutto da uno spegnimento improvviso della macchina: su macOS `fsync` non svuota la cache del disco (servirebbe
     `F_FULLFSYNC`) e manca l'`fsync` della cartella dopo il `rename`.
5. **Tipi condivisi, chiarimenti senza modifiche a `src/types.ts`.**
   - La chiave di `StatoPortafoglio.posizioni` è il **mercato**, la stessa stringa di `Segnale.mercato` e del primo
     argomento di `valuta` (per esempio `BTCUSDC`), e deve coincidere con `posizione.mercato`: lo controlla la lettura
     del file.
   - **`speso` non si salva**: si ricava come `quantita · prezzoEseguito + commissioneIngresso`. Per come `acquista` lo
     calcola il prodotto ridà il controvalore, a meno di un errore di arrotondamento dell'ordine di 10⁻¹⁴ USDC, che non
     sposta nessun risultato.
6. **La quota si calcola sul valore attuale del portafoglio, al massimo la cassa.**
   `importo = min(cassa, quotaCapitalePct/100 · valore)`, dove `valore` è la cassa più le posizioni aperte alla chiusura
   della stessa candela su cui si apre (chi chiama passa quei prezzi; un prezzo mancante per una posizione aperta è un
   errore). A portafoglio vuoto ogni coin riceve un terzo, come il benchmark "un terzo ciascuna" (ADR-0011); guadagni e
   perdite si reinvestono, come succede nei benchmark buy and hold, così il confronto è alla pari. Un importo non
   positivo → apertura rifiutata.
7. **Il capitale iniziale (120 USDC) è un argomento**, non un numero scritto in `src/portafoglio.ts`: la funzione che
   crea il portafoglio nuovo lo riceve da chi chiama. Il numero sta in `src/config.ts`
   (`portafoglio: { capitaleIniziale: 120 }`), perché non è un parametro della strategia e serve solo alla creazione: poi
   vive nel file del portafoglio.
8. **Due limiti all'apertura li controlla il portafoglio** (decisione dell'autore in revisione):
   - **numero massimo di posizioni**: se le posizioni aperte sono già `rischio.maxPosizioni` (3 in
     `config/strategia.json`), l'apertura è rifiutata. Lo fa il portafoglio perché è lui a sapere quante ce ne sono;
   - **importo minimo d'ordine**: `config.portafoglio.importoMinimo` in `src/config.ts`, 5 USDC, da verificare sul conto
     Bybit EU. Vale sul controvalore (il valore dell'ordine che vedrebbe l'exchange, commissione esclusa): sotto il
     minimo l'apertura è rifiutata con il motivo.

## Alternative considerate

- **Prezzo eseguito al valutatore** — lo stop scatterebbe a −5,91% dal mercato invece che a −6% e la presa di profitto
  a +8,11%: soglie spostate dello slippage d'ingresso, cioè lo slippage contato due volte, proprio quello che ADR-0016
  aveva scartato. Il netto stimato del valutatore (lordo meno due commissioni e due slippage) conterebbe lo slippage
  d'ingresso una seconda volta. E le soglie non sarebbero più quelle provate nella ricerca. Scartata.
- **Id casuale o contatore** — non si ritrova dopo un kill, quindi una sveglia rilanciata riaprirebbe (ADR-0003). Scartata.
- **Id dal contenuto del segnale** (hash di mercato, azione, prezzo, motivo) — due candele diverse con la stessa
  chiusura e lo stesso motivo darebbero lo stesso id, e un id illeggibile non si cerca nei log. Scartata.
- **Ora di Roma nell'id**, come gli slot della Fase 0 — le candele sono in UTC e il passaggio all'ora legale darebbe
  ore ripetute. Scartata.
- **Aggiungere un id al tipo `Segnale`** — toccherebbe il valutatore puro (ADR-0016) per un dato che solo il
  portafoglio usa. Scartata.
- **Risultato percentuale sul controvalore** (quantità × prezzo eseguito) — esclude la commissione d'ingresso dalla
  base: sullo stesso prezzo dà −0,6993% invece di −0,6976%, che non è più `costoGiroPct` e non risponde a "quanto ho
  perso di quello che ho tirato fuori". Scartata.
- **Risultato percentuale sul prezzo del segnale** — misura il mercato, non i soldi; è già nel motivo dell'uscita.
  Scartata.
- **File corrotto = file assente**, come il testimone — ripartirebbe da 120 USDC cancellando posizioni e storico senza
  che nessuno lo veda. Scartata.
- **Backup automatico del file a ogni scrittura** — utile, ma il `rename` atomico già esclude il file a metà; si può
  aggiungere dopo se serve. Rimandata.
- **Salvare `speso` nella posizione** — dà conti esatti al centesimo di centesimo senza ricalcolo, ma richiede un campo
  nuovo in `src/types.ts`, condiviso con i task 3.3 e 3.4. Scartata finché l'arrotondamento resta sotto 10⁻⁹ USDC;
  è l'alternativa da scegliere se l'autore vuole che la somma dei risultati coincida bit per bit con la cassa.
- **Quota sul capitale iniziale** (39,6 USDC fissi) — niente reinvestimento: dopo un anno buono la strategia
  impegnerebbe una frazione sempre più piccola mentre i benchmark crescono, e dopo perdite la cassa potrebbe non bastare.
  Scartata.
- **Quota sulla cassa disponibile** — 33% di 120, poi di 80,4, poi di 53,9: le tre coin ricevono 39,6, 26,5 e 17,8 USDC,
  e chi entra per prima pesa più del doppio dell'ultima. Il risultato dipenderebbe dall'ordine in cui si valutano le coin.
  Scartata.
- **Un comparto di cassa per coin**, come il motore della ricerca (`lab-global.ts`) — riproduce esattamente i numeri di
  ADR-0019, ma `StatoPortafoglio` ha una sola cassa (servirebbe una modifica a `src/types.ts`) e non regge le coin che lo
  scout della Fase 6 aggiungerà. È l'alternativa più seria: la differenza è che qui i guadagni di una coin finanziano gli
  ingressi delle altre. Scartata, da riconsiderare se il 3.5 si allontana troppo da ADR-0019.
- **Capitale iniziale in `config/strategia.json`** — non è un parametro della strategia, e il file si rilegge a ogni
  giro mentre il capitale si usa una volta sola. Scartata.

## Conseguenze

- Uno stop a −6% costa in realtà circa −6,66% e una presa di profitto a +8% rende circa +7,25% (costi di oggi, 0,25% e
  0,1% per lato): le soglie del file sono sul mercato, il netto lo dicono il motivo dell'uscita e lo storico. Nello
  storico i prezzi d'ingresso e d'uscita sono gli eseguiti, quindi la loro distanza non è esattamente la soglia.
- Nella Fase 9 l'id è già adatto all'`orderLinkId` di Bybit (lettere, cifre e trattini, sotto i 36 caratteri). Lo
  stop sull'exchange invece si mette sul prezzo eseguito vero: lì il riferimento cambierà, con un ADR suo.
- Al massimo un'operazione per mercato e per candela. Con candele orarie non toglie niente: il valutatore decide una
  volta per candela.
- Il valutatore resta com'è; `src/types.ts` e `src/costi.ts` restano come sono.
- `src/config.ts` guadagna la sezione `portafoglio` con `capitaleIniziale` (punto 7) e `importoMinimo` (punto 8).
- Il numero massimo di posizioni passa dal ciclo al portafoglio (punto 8): rivede la ripartizione di ADR-0015 su questo
  punto. Al ciclo resta la perdita massima giornaliera. Il portafoglio garantisce anche una sola posizione per mercato e
  cassa mai negativa.
- L'importo minimo di 5 USDC è una stima: va verificato sul conto Bybit EU prima della Fase 9.
- Gli errori di `src/costi.ts` arrivano a chi chiama come `ErrorePortafoglio`, con il messaggio originale dentro.
