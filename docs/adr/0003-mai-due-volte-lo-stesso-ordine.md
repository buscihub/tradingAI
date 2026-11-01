# ADR-0003: Id ordine deterministici e lucchetto atomico

- **Data:** 2026-10-27
- **Stato:** Accettata
- **Task collegato:** §5.1 · 0.3, 0.4, 0.6

## Contesto

Una sveglia può essere lanciata due volte o morire dopo aver inviato metà degli ordini. Dopo un timeout di rete non si
sa se l'ordine è arrivato.

## Decisione

Id `AAAA-MM-GG-HHMM-SIMBOLO-lato`, cercato sul broker prima dell'invio e ricontrollato dopo un errore. Un lucchetto creato
in modo esclusivo impedisce due sveglie insieme; il lucchetto di una sveglia morta si prende con un `rename`, così ci riesce
una sola, che poi riconcilia con il broker.

## Alternative considerate

- **Id casuali e nuovo tentativo dopo un errore** — scartata: ogni tentativo è un ordine nuovo, quindi doppioni.

## Conseguenze

Doppio lancio e crash non producono ordini doppi (test del contratto e rompilo con `SIGKILL` reale). Al massimo un ordine
per titolo e lato per sveglia, come limite voluto. Gli esiti incerti diventano "esito sconosciuto" con avviso, invece di
un ritentativo alla cieca.
