# ADR-0006: Nel nucleo nessuna vendita automatica, solo un allarme

- **Data:** 2026-10-27
- **Stato:** Accettata
- **Task collegato:** §5.1 · 0.2

## Contesto

Il portafoglio ha due parti con obiettivi diversi: il nucleo accumula a lungo termine, la tattica fa scelte attive.

## Decisione

Stop automatico del −4% solo sulla tattica. Sul nucleo, oltre il −10% dal prezzo di carico parte un ⚠ su Telegram e
nessuna vendita (`coreDrawdowns`, `config.cage.coreAlertPct`).

## Alternative considerate

- **Stop loss su tutto il portafoglio** — scartata: venderebbe i risparmi proprio nei ribassi, contro l'idea di accumulo.

## Conseguenze

Niente vendite forzate nei momenti peggiori. Un crollo del nucleo pesa sul conto finché non decide l'utente.
