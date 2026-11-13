# ADR-0009: Nel laboratorio le regole decidono, il modello commenta

- **Data:** 2026-11-01
- **Stato:** Accettata (rivista in parte da ADR-0014)
- **Task collegato:** §5.1 · 2.3, 5.4, 6.2

## Contesto

Nella Fase 0 un modello (`claude -p`) propone gli ordini e una gabbia li filtra (ADR-0001, ADR-0004). Il laboratorio
cripto deve invece *misurare* una strategia: la guida TradingLab (Parte 1.6) spiega che una decisione presa da un modello
non è riproducibile, non si può provare sul passato, costa a ogni giro ed è lenta. Sulle cripto, dove il rumore è alto,
non si distinguerebbe una strategia buona da una fortunata.

## Decisione

Il segnale nasce da una funzione pura e deterministica (`valuta`) su candele chiuse e configurazione. Il modello entra
solo per commentare: i risultati su richiesta (5.4) e la candidata dello scout (6.2). Non propone ordini né parametri.

## Alternative considerate

- **Il modello decide, come nella Fase 0** — non riproducibile: un mese di risultati non direbbe se la strategia vale.
- **Il modello come secondo parere su ogni segnale** — possibile più avanti (guida, Parte 11 voce 9); non serve per il verdetto.
- **Il modello riscrive i parametri ogni settimana** — insegue il passato recente; scartata.

## Conseguenze

Il ciclo non dipende da rete, abbonamento o latenza del modello; il backtest (7.3) è possibile. Ogni cambio di
parametri lo decide l'autore, sapendo che il conto delle operazioni riparte da zero.
