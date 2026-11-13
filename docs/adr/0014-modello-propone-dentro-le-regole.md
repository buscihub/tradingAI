# ADR-0014: Il modello può proporre operazioni, ma solo dentro le regole

- **Data:** 2026-11-13
- **Stato:** Accettata (rivede in parte ADR-0009)
- **Task collegato:** §5.1 · 5.4, 6.2

## Contesto

L'ADR-0009 limitava il modello al commento. L'autore (risposta a Q4) vuole che il modello possa anche proporre
operazioni e cercare di migliorare la strategia, a patto che le regole imposte dall'autore restino il binario.

## Decisione

Il segnale resta una funzione pura e deterministica (`valuta`, Fase 2): è la base del verdetto e del backtest.
Il modello può proporre operazioni o modifiche alla strategia solo **dentro** le regole (§2, gabbia, leva ≤ 2x).
Ogni proposta che esce dalle regole (operazione non prevista dalla strategia, parametro nuovo, deroga a una regola)
**non ha effetto finché l'autore non la approva esplicitamente**. Il modello non cambia mai parametri da solo.

## Alternative considerate

- **Solo commento (ADR-0009)** — sicura e riproducibile, ma non permette al modello di migliorare la strategia.
- **Modello libero con la gabbia come unico filtro** — non riproducibile; scartata.
- **Riscrittura automatica dei parametri** — insegue il passato recente; scartata come in ADR-0009.

## Conseguenze

Le proposte del modello vanno tenute separate dal segnale delle regole e marcate come "dentro" o "fuori" dalle regole,
così il verdetto del laboratorio resta misurabile. Serve un passaggio di approvazione (Telegram o CLI) da definire nei
task 5.4 e 6.2. Non cambia nulla per la Fase 2: `valuta` (2.3) resta pura.
