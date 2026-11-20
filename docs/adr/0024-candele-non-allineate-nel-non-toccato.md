# ADR-0024: Candele non allineate all'ora nel periodo non toccato, scartate e dichiarate

- **Data:** 2026-11-20
- **Stato:** Accettata
- **Task collegato:** §5.1 · 3.0c (incarico b, regola di interruzione dell'ADR-0020)

## Contesto

Il 20 novembre 2026 l'esecuzione sul periodo non toccato (ADR-0020) si è fermata al caricamento dei dati: nei file
Binance di BTCUSDT c'è una candela con apertura alle 09:28:14.789 UTC del 9 febbraio 2018, non allineata all'ora, durante
la manutenzione di Binance di quei giorni. Il controllo dei dati la rifiuta (`tempo non orario`). L'interruzione è
avvenuta dopo il lucchetto e prima di qualsiasi calcolo: nessun numero del non toccato è stato visto, nessun rapporto è
stato scritto, 0 riprese usate. Lo stesso codice fallirebbe di nuovo: per l'ADR-0020 serve un ADR che descriva il problema
e la correzione prima del rilancio.

## Decisione

Le candele con apertura non allineata all'ora si **scartano** e si **riportano nei controlli dei dati** (numero e orari),
come i buchi: non si correggono e non si inventano. Cambia solo `dati.ts`. Nel rapporto un rilancio dopo una correzione si
dichiara con il campo `rilancio_dopo_correzione` al posto di `pulito: false`, come vuole l'ADR-0020 ("non puliti" vale
solo se un numero del non toccato è stato visto). Un'anomalia di tipo diverso nei dati porta a un **nuovo arresto**, senza
correggerla.

## Alternative considerate

- **B. Arrotondare l'apertura all'ora e unire la candela con quella della stessa ora** (apertura della prima, massimo e
  minimo di entrambe, chiusura dell'ultima) — scartata: più scelte da fissare (quale ora, come unire i volumi, cosa fare se
  l'ora intera manca) e più codice toccato, per una candela dentro una manutenzione.
- **C. Trattare le candele come una sequenza, senza controllare gli orari** — scartata: regime giornaliero, interesse per
  ora, allineamento fra BTC ed ETH e confini dei periodi dipendono dagli orari; una candela fuori ora li sposterebbe senza
  dirlo.

## Conseguenze

- `congelato.json` resta invariato: stessa regola di elezione, stesso short eletto (contanti), stessa mappa, stessa
  isteresi.
- Lo sha256 del codice cambia, quindi il rilancio si fa con `--adr docs/adr/0024-candele-non-allineate-nel-non-toccato.md`
  e il registro e il rapporto lo dichiarano.
- Strategie, regimi, motore, selettore e metriche restano identici. Lo si verifica con gli sha256 per file salvati in
  `congelato.json → codice_file` (`strategie.ts`, `regimi.ts`, `motore.ts`, `selettore.ts`, `metriche.ts`, `prove.ts`,
  `costi.ts`).
- Le candele scartate compaiono nel rapporto con numero e orari: una manutenzione dell'exchange resta visibile come un
  buco.
- Il periodo non toccato resta usabile una volta sola: questo è l'unico rilancio previsto. Ogni altra anomalia dei dati
  ferma l'esecuzione e torna all'autore.

## Nota dopo l'esecuzione (2026-11-20)

Aggiunta dopo il rilancio, senza cambiare la decisione. Le candele non allineate erano 43 per coin, consecutive, dal
2018-02-09 09:28:14 al 2018-02-11 03:28:14 UTC, tutte nella finestra di riscaldamento prima del periodo misurato (dal
2018-08-28). La correzione ha toccato `dati.ts` e, per il solo campo `rilancio_dopo_correzione` del rapporto,
`esegui-non-toccato.ts`; gli sha256 degli altri 14 file coincidono con `congelato.json`. Il campo `pulito: true` del
rapporto è una dichiarazione dell'autore (nessun numero visto prima), non una garanzia che il codice possa dare.
