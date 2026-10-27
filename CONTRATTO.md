# CONTRATTO — Trader paper per i primi risparmi

Adattamento del contratto P-01 di "Il mio trader in quattro passi" (Giuseppe Castagna, docs/claude-trader.pdf)
per uno studente / neo lavoratore che parte da un capitale basso. Solo paper trading, soldi finti.
Non è consulenza finanziaria.

## Obiettivo

Un programma che si sveglia 4 volte al giorno, guarda il conto, decide se comprare o vendere,
esegue, lascia un appunto alla sveglia dopo e avvisa su Telegram.
Non conta che guadagni. Conta che **non sbagli mai due volte la stessa cosa**
e che **dica sempre la verità** su cosa ha fatto e su cosa si è rotto.

Portafoglio a due parti:
- **Nucleo (core)**: ETF diversificati, accumulo lento, niente fretta. È dove vanno i risparmi.
- **Tattica (leggera)**: una piccola quota per scelte più attive, con stop loss.

Reddito extra: gli ETF a dividendo del nucleo producono un extra; il testimone e il resoconto
tengono il conto dei **versamenti** (soldi messi dallo studente) separati dalla **performance**.

## Vincoli che non si discutono

1. **Solo paper trading.** Endpoint `https://paper-api.alpaca.markets`, scritto nel codice.
   Se qualcuno configura l'endpoint vero, il programma si rifiuta di partire.
2. **Ogni sveglia parte senza memoria.** Contesto da due fonti sole:
   - **Alpaca** = verità sui soldi (conto, posizioni, ordini ultime 48 ore, orologio mercato)
   - **il testimone** `state/baton.json` = verità sulle intenzioni della sveglia prima
3. **Mai due volte lo stesso ordine**, anche se la sveglia muore a metà o la lancio due volte.
4. **Le chiavi non si vedono mai**: stanno in `secrets.ts` (ignorato da git), mai nei log,
   mai nei messaggi. `secrets.example.ts` con i campi vuoti.

## Strumenti

- Bun + TypeScript, **zero dipendenze** esterne (solo `fetch` e le API di Bun).
- Cervello: **Claude Code headless** (`claude -p`, abbonamento), senza strumenti, risposta
  **JSON a schema fisso**. Niente chat, niente sessioni.
- Broker: API REST v2 di Alpaca. Canale: bot Telegram.

## Parametri (tutti in `src/config.ts`, cambiabili)

- `startCapital` = 500 (dollari finti; il conto paper si imposta a questa cifra col reset)
- `monthlyDeposit` = 150 (versamento mensile simulato, registrato nel testimone come "versato")
- **Azioni frazionarie**: con cifre piccole si compra per quantità decimale.
- Ordine minimo 1 $.

## Il giro di una sveglia, in quest'ordine

1. Se esiste `state/run.lock`, la sveglia prima è morta a metà: **riconcilia con Alpaca**
   (quali dei suoi ordini sono partiti davvero) e avvisa su Telegram. Poi crea il tuo lock.
   Prendere il lucchetto di una sveglia morta è un'operazione **atomica**: passa una sola.
2. Leggi il testimone. Se l'ultima sveglia è troppo vecchia, **dimmi quali sveglie sono saltate**
   (macchina spenta o offline). Non recuperarle oltre i 60 minuti.
3. Chiedi ad Alpaca conto, posizioni, ordini recenti, orologio. Con 3 tentativi sul broker.
4. Chiedi al cervello una decisione. Riceve testimone + stato conto, risponde con:
   `orders` (simbolo, lato, quantità o importo, perché in una frase), `reasoning` (3-5 frasi),
   `planNext` (cosa controllare alla prossima sveglia). Tutto in italiano.
5. Passa la decisione nella **gabbia**. Il modello propone, il codice dispone.
6. Invia gli ordini ammessi, ognuno con un **id deterministico**:
   `AAAA-MM-GG-HHMM-SIMBOLO-lato` (es. `2026-09-24-1540-VOO-buy`). Prima di inviare, se Alpaca
   ha già un ordine con quell'id, non rimandarlo e scrivilo nel log. Prima di OGNI invio,
   ricontrolla che il mercato sia aperto (l'orologio può essere cambiato durante un cervello lento).
   Dopo un errore di rete, l'ordine si ricontrolla sul broker per id: arrivato, non partito,
   oppure «esito sconosciuto» con avviso su Telegram.
7. Scrivi il testimone nuovo in modo **atomico** (file temporaneo + rename), in italiano semplice,
   e tienine una copia in `state/history/`.
8. Manda su Telegram il resoconto e togli il lock.

## Le sveglie (ora di Roma, borsa USA 15:30–22:00)

| Ora   | Nome          | Cosa fa                                                   |
|-------|---------------|-----------------------------------------------------------|
| 09:00 | briefing      | legge il conto e fissa il piano. **Nessun ordine.**       |
| 15:40 | apertura      | entra o aggiusta                                          |
| 18:30 | metà seduta   | controlla, stop loss                                      |
| 21:40 | chiusura      | chiude la giornata e scrive il resoconto                  |

Weekend e festivi: solo il briefing delle 09:00.
Il primo giorno del mese (primo giorno di mercato) il briefing annuncia il **versamento mensile**
e il piano per investirlo nel nucleo alla sveglia delle 15:40.

`bun run schedule` controlla l'ora ogni 30 secondi e lancia la sveglia dovuta, solo se è più nuova
dell'ultimo testimone. `bun run once` lancia subito la sveglia più recente di oggi
(`--slot 15:40` per sceglierla, `--force` per rifarla). `bun run status` stampa lock,
ultimo testimone, conto.

## La gabbia (regole nel codice, non nel prompt del modello)

Universo fisso. Il resto si rifiuta.

- **Nucleo** (ETF, peso massimo 35% del conto per titolo): `VT` (mondo), `VOO` (S&P 500),
  `BND` (obbligazioni USA), `SCHD` (dividendi), `GLD` (oro)
- **Tattica** (ETF, peso massimo 5% del conto per titolo): `QQQ` (tecnologia), `IWM` (piccole imprese),
  `TLT` (titoli di Stato lunghi)
- **Tetto tattica totale**: 15% del conto
- Massimo 6 titoli in portafoglio
- **Stop loss tattica: −4%** dal prezzo di carico: vende **anche se il modello non lo chiede**
- **Nucleo: nessuno stop automatico** (è accumulo a lungo termine; ma ogni ribasso oltre −10% dal
  carico genera un ⚠ su Telegram, nessuna vendita automatica)
- Niente short, niente leva, niente opzioni, solo ETF dell'universo, quantità frazionarie ammesse
- Nessun ordine nel briefing o a mercato chiuso
- Nessun riacquisto di un titolo venduto per stop lo stesso giorno
- Il saldo disponibile non può andare sotto zero (niente margine): un acquisto più grande del contante
  viene ridotto al contante, oppure rifiutato se sotto 1 $

Ogni ordine rifiutato va nel log e nel messaggio, con il motivo.

## Telegram

Ogni messaggio porta l'id della sveglia (`run 2026-09-24-1540`), lo stesso del file di log.
- **Inizio sveglia**: ▶️ Sveglia AAAA-MM-GG HH:MM · nome · run id
- **Fine sveglia**: ✅ Fatto · nome / Ordini / Rifiutati dalla gabbia / Perché / Prossima mossa /
  P&L giorno · conto · versato totale · run id
- **Allarmi** (messaggio a parte, con ⚠): sveglia precedente interrotta, sveglie saltate,
  errore del broker o del cervello (❌ con la causa), ribasso del nucleo oltre −10%
- Se Telegram non risponde, la sveglia non si ferma: lo scrive nel log.

## Guasti gestiti da solo

| Guasto | Comportamento |
|---|---|
| Sveglia interrotta | il lucchetto resta; la sveglia dopo riconcilia col broker e avvisa |
| Doppio ordine | id fisso: se esiste già non si rimanda; una sveglia già conclusa non riparte |
| Macchina spenta/offline | sveglie perse oltre 60 minuti: elencate su Telegram, si riprende dalla prima buona |
| Broker non risponde | 3 tentativi, poi sveglia fallita pulita: testimone di errore, ❌ con causa, lock rilasciato |
| Cervello non risponde | nessun ordine nuovo ma lo stop loss gira lo stesso; lo dice nel testimone e su Telegram: «Cervello non disponibile: applico solo lo stop loss» |
| Testimone corrotto | letto come assente: si riparte dalla verità del broker |

## Pagina di stato

Lo stesso processo di `schedule` serve una pagina web **in sola lettura** sulla porta 8787:
conto, versato, curva, posizioni, prossime sveglie, ultima decisione con la prossima mossa,
storico di ogni sveglia col suo perché. Maschera le chiavi.

## Per provarlo senza soldi e senza rete

- Un **broker finto** persistito su file, con la stessa interfaccia di quello vero
  (conto da `startCapital`, prezzi deterministici, versamento mensile, quantità frazionarie).
- Un **cervello finto** che risponde sempre la stessa cosa.
- Opzione `--fake` su ogni comando per usarli entrambi.
- Demo senza chiavi: `bun run demo:1 … demo:5` (giornata intera, doppio ordine, sveglia interrotta,
  macchina spenta, gabbia e stop).

## Test che devono passare (con broker e cervello finti)

1. Stessa sveglia lanciata due volte → un solo ordine per titolo.
2. Processo ucciso dopo il primo ordine → la sveglia dopo trova il lock, riconcilia, non ricompra.
3. Testimone delle 09:00 e poi niente fino alle 21:40 → segnala 15:40 e 18:30 come saltate.
4. Il modello propone un titolo fuori universo, o il 40% del conto su un titolo → rifiutati.
5. Posizione tattica a −5% → la gabbia la vende anche se il modello dice di tenere.
6. Testimone corrotto → vale come "nessun testimone", la sveglia va avanti col broker.
7. Quantità frazionarie, ordine minimo 1 $, mai contante negativo.
8. Il broker rifiuta un `client_order_id` già usato (idempotenza).
9. Endpoint non paper → il programma si rifiuta di partire.
10. Nessuna chiave compare in log o messaggi.

Poi il **rompilo** (P-02): i 6 guasti del PDF (kill del PID dopo il primo ordine, doppio lancio a 0,5 s,
timeout del broker 30 s, JSON troncato / campo mancante / quantità negativa, testimone scritto a metà,
sveglia delle 21:40 che parte alle 22:05 a mercato chiuso), ognuno con un test; se un test fallisce si
corregge il CODICE, non il test.

## Come si lavora

- File piccoli, uno per responsabilità. Commenti solo dove il perché non è ovvio.
- `bun test` verde alla fine di ogni tappa.
- Si versiona con git (un commit per tappa); `secrets.ts`, `state/`, `logs/` mai nel repo.
- Alla fine un **resoconto**: cosa è costruito, come si lancia, i **limiti che conosco**, scritti chiari.
