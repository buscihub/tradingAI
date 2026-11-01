# ADR-0011: Tre benchmark buy and hold

- **Data:** 2026-11-01
- **Stato:** Accettata
- **Task collegato:** §5.1 · 3.3, 5.2, 7

## Contesto

Un risultato verde non dice niente da solo: +10% in un mese in cui il mercato ha fatto +20% è una perdita. La guida
(Parte 7.3) usa due benchmark per una strategia su un mercato solo. Qui le coin seguite sono tre, e l'autore oggi tiene
tutto in ETH.

## Decisione

Dal primo avvio si registrano i prezzi e si calcolano tre portafogli comprati il primo giorno, con la commissione di
ingresso, e mai più toccati: **solo ETH** (la scelta attuale dell'autore), **solo BTC** (il mercato cripto in generale),
**un terzo ciascuna di BTC/ETH/SOL** (le stesse coin del bot, senza trading). Il verdetto della Fase 7 si misura contro
l'ultimo.

## Alternative considerate

- **Solo BTC** — dice come va il mercato, non se il trading sulle tre coin aggiunge qualcosa.
- **Un benchmark per coin** — tre curve che non confrontano il portafoglio intero.

## Conseguenze

La dashboard mostra quattro curve: la strategia piena, i benchmark tratteggiati. I benchmark vanno registrati dal primo
giorno: non si possono ricostruire esattamente dopo.
