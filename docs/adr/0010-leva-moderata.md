# ADR-0010: Leva moderata, solo dopo il verdetto

- **Data:** 2026-11-01
- **Stato:** Accettata
- **Task collegato:** §5.1 · 2.2, 8.1

## Contesto

La guida TradingLab (Parte 5.2) non mette leva: nel suo esempio la leva 3x ha trasformato circa 5 € in 16,76 €, senza
migliorare nessuna decisione, e ha moltiplicato le perdite allo stesso modo. L'autore vuole poter usare un minimo di leva,
purché moderata.

## Decisione

Leva come parametro della configurazione, **1x di default**, **massimo 2x** fissato nella gabbia. Si alza solo nella
Fase 8, dopo un verdetto positivo a 1x (Fase 7), e prima solo nel simulato, con interesse/funding e prezzo di
liquidazione. Lo stop deve sempre scattare prima della liquidazione.

## Alternative considerate

- **Nessuna leva, come nella guida** — più semplice, ma l'autore la vuole come opzione; resta il default.
- **Leva libera o 3x come nel video della guida** — una strategia che perde a 1x perde il triplo; scartata.
- **Leva subito dalla Fase 3** — moltiplicherebbe il rumore proprio mentre si misura la strategia.

## Conseguenze

Con 2x uno stop al −6/−8% costa il −12/−16% sul capitale impegnato. Se il conto Bybit UE non permette margine o derivati
(Q7) la leva resta solo simulata e il Live parte spot.
