# ADR-0016: Valutatore sulla chiusura, costi nel portafoglio

- **Data:** 2026-11-13
- **Stato:** Accettata
- **Task collegato:** §5.1 · 2.3

## Contesto

La guida (A10) vuole una funzione pura `valuta(candele, posizione, configurazione)`, ma lascia aperti tre punti. A9
dice che i costi li applica `valuta()`, mentre A11 li applica nel portafoglio all'esecuzione: fatti tutti e due, si
contano due volte. La guida non dice com'è fatta la posizione, che serve per l'uscita per tempo. E A12 (uscite su
massimo e minimo) è un task a sé, il 3.2.

## Decisione

1. **I costi li applica solo il portafoglio** (3.1). `valuta` misura presa di profitto e stop sul movimento lordo
   della chiusura rispetto al prezzo d'ingresso. Nelle uscite riporta però il **risultato netto stimato** (lordo meno
   due commissioni e due slippage), nelle condizioni e nel motivo, così il costo si vede già nel segnale.
2. **La posizione è `{ mercato, prezzoIngresso, tempoIngresso }`**, dove `tempoIngresso` è il `time` della candela del
   segnale d'ingresso. Le candele trascorse sono quelle con `time` maggiore: si contano sulle candele ricevute, senza
   orologio né contatori.
3. **Nel 2.3 le uscite guardano solo la chiusura dell'ultima candela**, con priorità stop → presa di profitto → tempo.
   Il 3.2 estende la stessa funzione a massimo e minimo. Il movimento si arrotonda a 6 decimali prima del confronto,
   così una chiusura esattamente alla soglia la fa scattare (in virgola mobile −6% può diventare −5,999999999999995).
4. **Dati sbagliati: chi chiama sbaglia → errore; il mercato sbaglia → null.** Una posizione su un'altra coin o con un
   prezzo d'ingresso non valido lancia un errore, perché un null la terrebbe aperta per sempre. Una chiusura non
   valida dà null: si aspetta la candela successiva.

## Alternative considerate

- **Soglie sul netto** (+8% dopo i costi) — cambia il significato dei numeri nel file e anticipa il lavoro del 3.1;
  scartata.
- **Prezzo del segnale già peggiorato dallo slippage** — si somma allo slippage di A11, doppio conteggio; scartata.
- **Contatore di candele nella posizione** — è uno stato da aggiornare a ogni giro e da salvare, e dopo un kill può
  sbagliare (ADR-0002); scartata.
- **Massimo e minimo subito** — mescola due task e due serie di test; rimandata al 3.2.
- **Confronto sui prezzi** (`chiusura <= ingresso·(1 − stop/100)`) al posto dell'arrotondamento — corregge lo stesso
  caso ma lascia il confronto in un'unità diversa dal resto del codice, che ragiona in percentuali; scartata.
- **Null anche per il prezzo d'ingresso non valido** — nasconde una posizione che non si chiuderebbe mai; scartata.

## Conseguenze

`valuta` resta senza dipendenze dal portafoglio e i costi stanno in un posto solo. La firma aggiunge `mercato` come
primo argomento, perché le candele non dicono di che coin sono. Il segnale ha come prezzo la chiusura dell'ultima
candela: è il riferimento, non il prezzo di esecuzione, che decide il portafoglio con lo slippage. Il valutatore sta in
`src/valutatore.ts`, separato da `src/strategia.ts` che legge il file: così la purezza si controlla anche dagli import.

Il valutatore non controlla l'unità di `tempoIngresso`: se arrivasse in millisecondi invece che in secondi, l'uscita per
tempo non scatterebbe mai. Validarla è responsabilità del portafoglio (task 3.1), che crea la posizione.
