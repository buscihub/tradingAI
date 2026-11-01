# ADR-0012: Dashboard in Bun puro, niente Next.js

- **Data:** 2026-11-01
- **Stato:** Accettata
- **Task collegato:** §5.1 · 5.1, 5.2, 5.3

## Contesto

La guida TradingLab costruisce la dashboard con Next.js (App Router, componenti React, librerie per i grafici). Il progetto
invece è Bun + TypeScript senza dipendenze npm (ADR-0005), con una pagina di stato già servita dal server Bun. La Fase 5
prevede quattro schede di sola lettura: dashboard, strategia, segnali e storico.

## Decisione

Le schede restano nel progetto Bun. Il server Bun genera HTML e grafici SVG, con CSS scritto nel file. Nessuna dipendenza
npm, nessun framework, nessun processo Next separato. Il mockup della guida (task 5.1) è un solo file HTML, che si adatta
a questa scelta.

## Alternative considerate

- **Next.js per la dashboard, come nella guida** — più vicino ai prompt della guida e con grafici pronti, ma porta React,
  Next e decine di pacchetti, un processo e una build in più, e viola ADR-0005. Non serve per quattro schede di sola lettura.
- **Bun per il ciclo e Next per la dashboard** — due stack da mantenere per lo stesso dato, e lo stesso problema di dipendenze.
- **React compilato dal bundler di Bun, senza Next** — niente framework, ma comunque una dipendenza React e una build da
  gestire. Resta come via d'uscita se la dashboard cresce.

## Perché il laboratorio sta nello stesso progetto

Un solo repo, un solo linguaggio, moduli condivisi (candele, indicatori, valutatore, metriche) e un solo runner di test.
Il laboratorio usa le stesse funzioni pure che usa il ciclo: separarlo le duplicherebbe.

## Conseguenze

- I grafici sono SVG scritti a mano: più codice da testare, ma niente librerie da aggiornare.
- I prompt della guida per la dashboard (Parti 2 e 8, Appendice A) vanno adattati: si toglie Next, si tiene il contenuto.
- Se in futuro la dashboard diventa interattiva o troppo grande, si rivede questa scelta con un nuovo ADR.
