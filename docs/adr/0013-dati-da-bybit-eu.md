# ADR-0013: Dati dal mercato Bybit EU

- **Data:** 2026-11-01
- **Stato:** Accettata
- **Task collegato:** §5.1 · 1.1, 2.2 (emersa durante la verifica del 2.1)

## Contesto

Il conto dell'autore è su Bybit EU, che ha un libro ordini proprio, separato da quello globale. Il codice scaricava le
candele da `api.bybit.com` (globale). Verifica del 2026-11-01 sulla candela ETH/USDC da 30 minuti delle 20:00 UTC:
sul globale chiusura 2256,78 e volume 364 ETH, su Bybit EU chiusura 2253,79 e volume 2 ETH. Il grafico del sito
(TradingView su bybit.eu, "fonte di dati interna Bybit EU") coincide con `api.bybit.eu` al centesimo: prezzi, EMA 7/14/28
e RSI 14 (35,69).

## Decisione

Le candele e i prezzi vengono dagli endpoint pubblici v5 di Bybit EU (`https://api.bybit.eu`); stessi percorsi e stesso
formato di ADR-0007, cambia solo l'indirizzo in `src/config.ts`.

## Alternative considerate

- **Restare sul globale** (`api.bybit.com`) — più liquido e con più storia, ma è un altro mercato: segnali, prezzi di
  ingresso e volumi non sarebbero quelli che l'autore incontra davvero, e la guida chiede di provare sui dati dell'exchange
  dove si opera.
- **Globale per i segnali, EU per i prezzi** — scartata: due fonti da tenere allineate e un portafoglio simulato che non
  corrisponde a nessun mercato reale.

## Conseguenze

- Spiega la differenza vista nella verifica di ADR-0007 (massimo 2270,26 contro 2270,78): non era ETH/USDT, era il globale.
- Bybit EU è molto meno liquido (circa 660.000 USDC scambiati in 24 ore su ETH/USDC): lo slippage stimato del task 2.2
  va scelto su questo mercato, e una soglia di volume relativa (rapporto con la media) è più rumorosa con pochi ETH a
  candela.
- Commissione spot vista sul sito per il conto dell'autore: 0,25% per lato (da usare nel task 2.2).
- Le candele salvate prima di questa decisione vengono dal globale: se ce ne sono, vanno riscaricate.
- Deroga del 2026-11-17 (ADR-0018): lo storico di Bybit globale si può usare per la sola ricerca; candele, prezzi e ciclo
  operativo restano su Bybit EU.
