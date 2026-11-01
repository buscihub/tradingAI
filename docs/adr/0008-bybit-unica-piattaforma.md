# ADR-0008: Bybit unica piattaforma operativa

- **Data:** 2026-11-01
- **Stato:** Accettata
- **Task collegato:** §5.1 · 0.8 (annullato), Fasi 1-9

## Contesto

Il progetto è nato come trader ETF su Alpaca paper (Fase 0), poi si è aggiunto il laboratorio cripto. L'autore vuole
concentrarsi solo sulle cripto. Ha già un conto Bybit (UE) con circa 120 € in ETH ed è lì che opererà. Due piattaforme
vorrebbero dire due API, due finti e due insiemi di guasti da mantenere, per un capitale piccolo.

## Decisione

Bybit è l'unica piattaforma: dati dagli endpoint pubblici v5 (ADR-0007), ordini dall'API v5 spot quando arriverà il Live
(Fase 9). Quota USDC. La Fase 0 è archiviata e il task 0.8 (giornata vera su Alpaca) è annullato.

## Alternative considerate

- **Tenere Alpaca per gli ETF accanto a Bybit** — due sistemi da far crescere con un budget di 120 €; l'autore ha scelto
  solo cripto.
- **Kraken, come nella guida** — nessun conto dell'autore; la guida stessa dice di provare sui dati dell'exchange dove si
  opera davvero, perché prezzi e liquidità cambiano tra exchange.

## Conseguenze

- Il codice di Fase 0 resta nel repo come base: lucchetto, testimone, id deterministici, riconciliazione, Telegram, finti
  e test del rompilo vengono riusati dal ciclo cripto. `alpaca.ts`, `cage.ts` (universo ETF), `llm.ts` e le sveglie a
  orari di borsa non si usano per operare e verranno tolti quando il ciclo cripto li sostituisce (Fase 4).
- Dal Live servono una chiave Bybit senza permesso di prelievo e un finto dell'exchange con la stessa interfaccia.
- Con un conto UE (MiCA) le coppie sono in USDC; margine e derivati sono da verificare (Q7).
