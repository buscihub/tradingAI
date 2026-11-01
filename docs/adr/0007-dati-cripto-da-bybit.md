# ADR-0007: Dati cripto dagli endpoint pubblici di Bybit

- **Data:** 2026-11-01
- **Stato:** Accettata
- **Task collegato:** §5.1 · 1.1

## Contesto

Il laboratorio cripto (guida TradingLab, Parte 4) ha bisogno di candele di prezzo affidabili, senza account nel Percorso
Simulato. La guida usa Kraken.

## Decisione

Bybit, endpoint pubblici v5 (`/v5/market/kline`, `/v5/market/tickers`), nessuna chiave. BTC, ETH e SOL in USDC, candele da
un'ora, al massimo una richiesta al secondo. Solo candele chiuse; aggiornamento incrementale su file; se il buco con i dati
salvati è troppo grande si riparte da zero invece di unire candele scollegate.

## Alternative considerate

- **Kraken, come nella guida** — l'autore non ci ha un conto; opera su Bybit, e la guida stessa dice di provare sui dati
  dell'exchange dove si opera davvero (Q3, ADR-0008).

## Conseguenze

Nessun account necessario per i dati. Quota **USDC**: il conto UE dell'autore vede solo USDC (Q2, risposta del 2026-11-01).
Verifica a mano del 2026-11-01: la candela ETH/USDC delle 15:00 UTC coincide con il grafico Bybit a meno di centesimi;
il massimo diverso (2270,26 contro 2270,78) fa pensare a un grafico ETH/USDT, da ricontrollare.
Ricontrollato il 2026-11-01: la differenza veniva dal mercato globale; i dati ora vengono da Bybit EU (ADR-0013).
