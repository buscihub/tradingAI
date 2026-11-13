# ADR-0015: I numeri della strategia stanno in un file JSON riletto a ogni giro

- **Data:** 2026-11-13
- **Stato:** Accettata
- **Task collegato:** §5.1 · 2.2

## Contesto

La guida (Parte 5.1, A9) vuole tutti i parametri della strategia in un solo file, letto all'avvio e a ogni giro, con il
ciclo fermo se il file è malformato. Nel progetto i numeri stanno in `src/config.ts`, caricato una volta all'avvio.

## Decisione

I parametri della strategia (ingresso, uscita, rischio, costi) stanno in `config/strategia.json`, validato a mano da
`src/strategia.ts`. In `src/config.ts` resta solo il percorso. Un campo mancante o fuori intervallo ferma il ciclo con un
errore che nomina il campo.

## Alternative considerate

- **Sezione `strategia` in `src/config.ts`** — tipata gratis, ma una modifica richiede il riavvio e mescola i numeri della
  strategia con quelli dell'infrastruttura; scartata.
- **Validazione con una libreria (zod)** — viola la regola 9 (zero dipendenze); scartata.
- **Valori di default per i campi mancanti** — un numero inventato in silenzio è peggio di un ciclo fermo; scartata.

## Conseguenze

Si cambia un parametro senza riavviare, e il file è l'unico posto in cui compaiono i numeri della strategia. Chi applica
cosa: `valuta()` (2.3) ingresso e uscita, il portafoglio (3.1) i costi (ADR-0016); il ciclo (Fase 4) perdita massima giornaliera e posizioni massime.
La leva non è nel file: lo spot è 1x per costruzione, entrerà nella Fase 8 insieme al tetto a 2x nel codice (ADR-0010).

Scelte diverse dalla guida o non coperte da essa:

- **`maxPosizioni: 3` e `quotaCapitalePct: 33`** invece di 1 e 100%: il laboratorio tiene al massimo una posizione per
  coin su BTC/ETH/SOL, circa un terzo del capitale ciascuna (§5.1 · 3.1).
- **Slippage 0,10%**: il doppio dello 0,05% della guida, perché il libro di Bybit EU è più sottile del globale
  (ADR-0013). È una stima da sostituire con lo slippage misurato sulle prime operazioni.
- **Limiti di validazione** (`src/strategia.ts`): servono a respingere errori di battitura, non a giudicare la strategia
  (per esempio stop sotto il 100%, commissione al massimo 5%, media breve minore della lunga). I campi in più nel file
  si ignorano, così un commento o un campo futuro non blocca il ciclo.
