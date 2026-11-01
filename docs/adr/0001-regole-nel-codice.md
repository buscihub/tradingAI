# ADR-0001: Le regole di rischio stanno nel codice, non nel prompt

- **Data:** 2026-10-27
- **Stato:** Accettata
- **Task collegato:** §5.1 · 0.2

## Contesto

Il cervello è un modello linguistico che propone ordini in base a un prompt. Un prompt può essere ignorato, frainteso
o produrre numeri sbagliati, e un ordine sbagliato non si annulla.

## Decisione

Il modello propone, il codice dispone: `applyCage` (`src/cage.ts`) è una funzione pura che riceve proposte, posizioni,
conto e prezzi e restituisce ordini ammessi e rifiutati con il motivo.

## Alternative considerate

- **Regole solo nel prompt** — scartata: la sicurezza dipenderebbe dal modello e nessuna regola sarebbe verificabile con un test.

## Conseguenze

Universo, tetti, niente margine e stop loss tattico valgono qualsiasi cosa risponda il modello, e lo stop loss gira anche
con il cervello giù. Essendo pura, la gabbia si testa senza broker né rete. Il prompt descrive le regole solo per ridurre i rifiuti.
