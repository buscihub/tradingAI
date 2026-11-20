# Architettura

Bun + TypeScript, **nessuna dipendenza** oltre a `bun-types`: solo `fetch` e le API di Bun/Node.
La specifica è [DESIGN_DOC.md](DESIGN_DOC.md); per il sistema Alpaca (Fase 0, archiviato) vale anche [CONTRATTO.md](../CONTRATTO.md). Le scelte e il loro perché sono in [adr/](adr/).

## Il percorso dei dati cripto (Fasi 1-2)

```mermaid
flowchart LR
    M[mercato.ts: candele Bybit] --> I[indicatori.ts]
    I --> V[valutatore.ts: valuta]
    S[strategia.ts: legge config/strategia.json] --> V
    V --> G[Segnale]
    G -.-> P[portafoglio e ciclo: Fasi 3-4, futuro]
```

Fino al `Segnale` è fatto e testato, ma nessun comando lo lancia ancora. Dal segnale in poi (portafoglio simulato,
costi, ciclo) è futuro.

## Il giro di una sveglia (Fase 0, archiviata)

```mermaid
flowchart TD
    A[cli.ts: once / schedule] --> B[wake.ts: runWake]
    B --> L{lock.ts: lucchetto}
    L -- occupato --> X[esce]
    L -- libero o stantio --> D[Broker: conto, posizioni, ordini 48h, orologio]
    D -- se stantio --> R[riconcilia: quali ordini della sveglia morta sono partiti]
    D --> T[baton.ts: testimone precedente]
    R --> T
    T --> BR[Brain: decisione JSON]
    BR --> C[cage.ts: applyCage]
    C --> O[Broker: submitOrder con id deterministico]
    O --> W[baton.ts: scrive testimone atomico]
    W --> N[Notifier: resoconto Telegram]
```

## Moduli

I moduli `mercato`, `indicatori`, `strategia` e `valutatore` (Fasi 1-2) non sono ancora collegati alla sveglia.
Gli altri sono della Fase 0, archiviata.

| File | Responsabilità |
|---|---|
| `cli.ts` | comandi `once`, `schedule`, `status`, `reconcile`; con `--fake` usa i finti e cartelle separate (`state-fake/`, `logs-fake/`); `misura-q9` (script `bun run misura-q9`). `src/secrets.ts` si carica solo senza `--fake`: sveglia finta e `misura-q9 --fake` girano senza |
| `wake.ts` | il giro della sveglia: lucchetto, letture con 3 tentativi, riconciliazione, cervello, gabbia, invio, testimone, resoconto |
| `cage.ts` | la gabbia: funzione pura, nessun I/O. Universo, tetti per titolo e per la tattica, max titoli, niente margine, stop loss forzato |
| `llm.ts` | il cervello: `claude -p` senza strumenti, risposta con `--json-schema`, validazione con `parseDecision`. `FakeBrain` per le prove |
| `alpaca.ts` | broker reale (API REST v2). `assertPaper` rifiuta qualsiasi endpoint che non sia quello paper |
| `fakeBroker.ts` | broker finto persistito su file: prezzi deterministici, frazioni, versamenti, id doppi rifiutati |
| `baton.ts` | il testimone: validazione, lettura tollerante (corrotto = assente), scrittura atomica + copia in `history/` |
| `lock.ts` | il lucchetto: creazione esclusiva (`wx`), presa atomica di un lucchetto stantio via `rename` |
| `time.ts` | ora di Roma, sveglie dovute, sveglie saltate, id della sveglia |
| `notify.ts` | Telegram, console e memoria (per i test). Non blocca mai la sveglia |
| `log.ts` | log su file per sveglia; `redact` toglie le chiavi registrate da ogni testo |
| `status.ts` | testo di stato e pagina HTML in sola lettura sulla porta 8787 |
| `mercato.ts` | dati cripto da Bybit EU (endpoint pubblici di `api.bybit.eu`, ADR-0013): candele chiuse, aggiornamento incrementale su file, una richiesta al secondo. |
| `indicatori.ts` | indicatori tecnici come funzioni pure sulle candele chiuse: medie mobili semplice ed esponenziale, RSI di Wilder, rapporto di volume, incrocio tra due serie. Dati insufficienti o non finiti danno `null`, mai `NaN`. |
| `strategia.ts` | parametri della strategia (ADR-0015, ADR-0021): tipo `Strategia`, ingresso a varianti (`tipo`), uscite obbligatorie ma annullabili (`null`), `parseStrategia` pura con validazione a mano (l'errore nomina il campo), `caricaStrategia` che rilegge `config/strategia.json` a ogni chiamata. Minimi su `marginePct` e `stopPct`, limiti dei periodi separati (500 per la strategia di partenza, 20.000 per regime ed EMA), chiavi ripetute = errore. La leva non è nel file. Ingresso e uscita li applica `valuta()`, i costi il portafoglio (3.1, ADR-0016); perdita giornaliera e posizioni massime il ciclo (Fase 4). |
| `valutatore.ts` | `valuta(mercato, candele, posizione, strategia, contesto)` pura (ADR-0016, ADR-0021; `contesto` porta le candele di BTC): senza posizione valuta l'ingresso della variante scelta (sopra la EMA con regime di BTC, oppure RSI, incrocio e volume), con posizione le uscite attive sulla chiusura (in ordine: stop, presa di profitto, sotto la EMA, tempo). `regimeBtc` è pura; regime non calcolabile = nessun ingresso; EMA d'uscita non calcolabile con posizione aperta = errore che ferma il ciclo. Dà un `Segnale` con motivo e condizioni misurate, o `null`; il netto stimato dopo i costi è solo informativo. |
| `storico.ts` | scarica tutto lo storico orario di un simbolo da Bybit EU a ritroso, in pagine da 1000 candele, e lo salva su file (`storicoDir`, `scaricaStorico`, `caricaStorico`). |
| `misuraIngressi.ts` | `misuraIngressi` e `formattaMisura`: contano quante volte `valuta` dà "compra" sullo storico con la strategia data. Solo misura (task 3.0, comando `misura-q9`). |
| `costi.ts` | costi del portafoglio simulato come funzioni pure: `prezzoEseguito` (slippage), `acquista`, `vendi`, `costoGiroPct` (costo di un giro completo), `validaCosti`. I tipi condivisi stanno in `types.ts`. |
| `config.ts` | tutti i numeri: capitale, sveglie, gabbia, mercato, timeout |
| `types.ts` | tipi condivisi e interfacce |
| `demo.ts` | le cinque demo senza chiavi |

## Le tre interfacce (Fase 0, archiviata)

Ogni servizio esterno sta dietro un'interfaccia piccola, con una versione vera e una finta.
È quello che permette di testare tutto senza rete.

```ts
interface Broker {            // AlpacaBroker · FakeBroker
  getAccount(); getPositions(); getRecentOrders(hours); getClock();
  getQuotes(symbols); getOrderByClientId(id); submitOrder(o);
  deposit?(amount);           // solo il finto
}
interface Brain { name; decide(ctx): Promise<Decision> }   // ClaudeBrain · FakeBrain
interface Notifier { send(text) }                          // Telegram · Console · Memory
```

`mercato.ts` segue la stessa idea con un `fetch` iniettabile nelle opzioni.

## Stato su disco

| Percorso | Cosa |
|---|---|
| `config/strategia.json` | filtro di regime (ADR-0019), riletto a ogni chiamata, non scritto dal programma |
| `config/strategia-partenza.json` | strategia di partenza (RSI, incrocio, volume), letta solo da `misura-q9` |
| `<cartella dati>/candles/<SIMBOLO>.json` | candele chiuse di una coin (per esempio `BTCUSDC.json`), scritte da `mercato.ts` in modo atomico; la cartella la sceglie chi chiama, finora i test |
| `state/baton.json` | ultimo testimone: riassunto, ragionamento, prossima mossa, ordini, conto, versato |
| `state/history/<runId>.json` | una copia per ogni sveglia (alimenta la pagina di stato) |
| `state/run.lock` | presente solo durante una sveglia; se resta, la sveglia è morta |
| `logs/<runId>.log` | log della sveglia, chiavi oscurate |

Ogni scrittura è atomica: file temporaneo e poi `rename`.

## Garanzie principali

- **Idempotenza**: id ordine `AAAA-MM-GG-HHMM-SIMBOLO-lato`; prima dell'invio si cerca sul broker, dopo un
  errore di rete si ricontrolla per id (arrivato / non partito / esito sconosciuto).
- **Mercato ricontrollato prima di ogni invio**, perché un cervello lento può superare la chiusura.
- **Degrado controllato**: senza cervello gira solo lo stop loss; senza broker la sveglia fallisce pulita
  e rilascia il lucchetto; senza Telegram scrive nel log e va avanti.

## Test

`bun test`: 195 test, tutti con broker, cervello e rete finti.

- `test/trader.test.ts` (27): gabbia, giro della sveglia, i dieci test del contratto, il "rompilo"
  (sei guasti, tra cui un vero `SIGKILL` dopo il primo ordine in `test/helpers/killed-wake.ts`), orari.
- `test/mercato.test.ts` (12): parsing delle candele, solo candele chiuse, aggiornamento incrementale,
  file corrotto, buchi, limite di frequenza, nessuna chiave nelle richieste.
- `test/indicatori.test.ts` (22): medie, RSI, rapporto di volume e incrocio su serie scritte a mano, dati insufficienti.
- `test/strategia.test.ts` (45): lettura e validazione delle due varianti di ingresso, di `config/strategia.json`, errori che nominano il campo, quota × posizioni entro il 100%.
- `test/valutatore.test.ts` (64): ingresso a varianti, regime di BTC, uscite e loro priorità, soglie esatte, dati insufficienti, determinismo, argomenti non modificati.
- `test/misuraIngressi.test.ts` (8): conteggio dei "compra" con la strategia data.
- `test/storico.test.ts` (7): scarico dello storico a ritroso e lettura da file.
- `test/costi.test.ts` (10): prezzo eseguito con slippage, acquisto e vendita, costo del giro, validazione dei costi.

## Aggiungere un pezzo

1. Se parla con l'esterno: un'interfaccia o un `fetch` iniettabile, più un finto.
2. Numeri in `config.ts`, regole di rischio in codice puro (come `cage.ts`), non nel prompt.
3. Un test per ogni comportamento e uno per ogni guasto plausibile.
