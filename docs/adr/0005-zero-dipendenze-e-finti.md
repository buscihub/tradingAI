# ADR-0005: Zero dipendenze e un finto per ogni servizio esterno

- **Data:** 2026-10-27
- **Stato:** Accettata
- **Task collegato:** §5.1 · 0.4, 1.1

## Contesto

Il sistema parla con un broker, un modello, Telegram e un exchange. Testarlo contro questi servizi è lento, richiede
chiavi e non permette di simulare i guasti.

## Decisione

Nessuna dipendenza oltre a `bun-types`. Broker, cervello e notifiche stanno dietro interfacce piccole con una versione
finta; `mercato.ts` accetta un `fetch` iniettato. L'opzione `--fake` usa i finti anche da riga di comando.

## Alternative considerate

- **Librerie client e test contro i servizi veri** — scartata: meno codice proprio, ma test fragili, lenti e senza guasti simulabili.

## Conseguenze

Tutti i test girano senza rete e simulano timeout, crash, risposte troncate; le demo funzionano senza account. Il client
Alpaca è scritto sulla documentazione e non è ancora provato contro il servizio vero (task 0.8).
