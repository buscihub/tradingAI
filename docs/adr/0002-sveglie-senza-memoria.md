# ADR-0002: Ogni sveglia parte senza memoria: broker + testimone

- **Data:** 2026-10-27
- **Stato:** Accettata
- **Task collegato:** §5.1 · 0.3, 0.4

## Contesto

Il programma gira quattro volte al giorno e può morire, essere riavviato o restare spento. Uno stato tenuto in memoria
si perderebbe, e uno stato duplicato può contraddire il broker.

## Decisione

Ogni sveglia è un processo nuovo con due sole fonti: il broker (conto, posizioni, ordini 48h, orologio) e il testimone
`state/baton.json`, scritto in modo atomico dalla sveglia prima. Un testimone corrotto vale come assente.

## Alternative considerate

- **Processo sempre vivo con stato in memoria** — scartata: semplice finché non si riavvia, poi lo stato è perso o incoerente.

## Conseguenze

Riavvii e crash non lasciano stato incoerente: al peggio si riparte dal broker. Il cervello non ha conversazioni, quindi
il testimone è il suo unico ricordo e va scritto bene. Lo storico in `state/history/` alimenta anche la pagina di stato.
