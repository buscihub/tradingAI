# Come funziona

Questa pagina spiega il sistema senza entrare nel codice. Per i dettagli tecnici: [architettura.md](architettura.md).

## In una frase

Un laboratorio che prova una strategia di trading su Bitcoin, Ethereum e Solana (circa 120 € di capitale) con un portafoglio
**simulato**, e risponde a una domanda sola: **"quello che sto facendo batte il non fare niente?"**. Il confronto è con chi
compra e tiene (il "buy and hold"). Solo se la risposta è sì si passa a pochi euro veri. Si opera solo su Bybit.

## Dove siamo

Sono fatte le prime due fasi. Il sistema scarica i prezzi, calcola i segnali e sa dire "compra" o "vendi" con il motivo.
Non esegue ancora niente: manca il portafoglio simulato e il confronto, che sono la prossima fase.

## I prezzi: la candela

I prezzi arrivano da Bybit, senza account, a "candele" di un'ora. Una candela riassume un'ora di mercato in quattro numeri:
**apertura** (il prezzo all'inizio dell'ora), **chiusura** (alla fine), **massimo** e **minimo** toccati nel frattempo.
Si usano solo candele già chiuse: un'ora in corso non è ancora un dato.

## I segnali

- **Media mobile**: la media dei prezzi di chiusura delle ultime N ore. Smussa il rumore. Quando la media corta
  supera la lunga, il prezzo sta salendo da poco.
- **RSI**: un numero da 0 a 100 che misura quanto il prezzo è sceso o salito di recente. Sotto 32 vuol dire "ha perso molto
  in fretta".
- **Volume**: quanta moneta è stata scambiata. Si compra solo se ce n'è più del solito, perché un movimento con pochi scambi
  è poco affidabile.

Per comprare devono valere **tutte e tre** le condizioni insieme. Questa è la **strategia di partenza**: oggi resta nel file
`config/strategia-partenza.json` e serve solo a `misura-q9`.

La strategia in uso (`config/strategia.json`) è il **filtro di regime**: si compra se il prezzo è almeno il 2% sopra la sua media
mobile a 720 ore e Bitcoin non è in un periodo di ribasso; si vende se scende almeno il 2% sotto la media o perde il 15%
dall'acquisto. Niente presa di profitto né uscita a tempo. Se il regime di Bitcoin non si può calcolare per mancanza di storico,
non si compra. È un'ipotesi da verificare su dati futuri.

## Quando si esce

Con una posizione aperta il sistema controlla le uscite attive nel file (la strategia di partenza ne ha tre):

- **Stop**: se il prezzo scende del 6% dal prezzo d'acquisto, si vende per limitare la perdita.
- **Presa di profitto**: se sale dell'8%, si vende e si incassa.
- **Uscita per tempo**: dopo 48 ore si esce comunque, per non restare bloccati.

I numeri sono quelli di partenza. Le uscite guardano **la chiusura** della candela, non il massimo o il minimo toccati
nell'ora: è una scelta semplice e prudente, e il massimo e il minimo si aggiungeranno più avanti.

## Perché i numeri stanno in un file

Tutte le soglie (quando comprare, quando vendere, quanto rischiare, quanto costano le operazioni) stanno in un file di numeri,
`config/strategia.json`. Si cambiano senza toccare il programma e il file si rilegge a ogni giro. Se un valore è sbagliato, il
programma lo dice e non parte.

## Perché il valutatore è una funzione pura

Il pezzo che decide "compra, vendi o aspetta" non ricorda niente e non tocca niente: riceve le candele e la configurazione
e restituisce un segnale. Stesse candele e stessa configurazione danno sempre lo stesso segnale. Così si può provare con
carta e penna e riprodurre qualsiasi decisione. I costi (commissione e slippage, la piccola differenza tra il prezzo
visto e quello ottenuto) li applica solo il portafoglio, in un posto solo.

## Un limite che conosco (Q9)

Con i numeri di partenza, su circa 81.000 prove con prezzi casuali il sistema non ha mai detto "compra": quando le medie
indicano un rialzo, l'RSI è già troppo alto per scendere sotto la soglia. Va verificato sui prezzi veri prima di giudicare, e
i numeri non si toccano prima: altrimenti si sceglierebbero a posteriori quelli che funzionano.

---

# Archivio: Fase 0 (trader ETF su Alpaca)

Questa parte descrive il primo sistema, archiviato: un trader a soldi finti su ETF con il broker Alpaca. Non si sviluppa più,
ma la sua struttura (gabbia, testimone, ordini senza doppioni) è la base da riusare.

### In una frase

Un programma che quattro volte al giorno guarda un conto di investimento **finto**, chiede a un'intelligenza
artificiale cosa fare, controlla che la proposta rispetti regole fisse e, se le rispetta, compra o vende.
Poi lascia un appunto per la volta dopo e manda un messaggio sul telefono.

L'obiettivo non è guadagnare. È avere un sistema che **non sbaglia due volte la stessa cosa** e che
**dice sempre la verità** su cosa ha fatto e su cosa si è rotto.

### Il portafoglio

Pensato per chi mette da parte i primi risparmi: si parte da 500 $ finti, con un versamento simulato di 150 $ al mese.

- **Nucleo**: fondi molto diversificati (mondo, S&P 500, obbligazioni, dividendi, oro). Accumulo lento,
  non si vende da soli. Ognuno può pesare al massimo il 35% del conto.
- **Tattica**: una piccola parte (15% al massimo, 5% per titolo) per scelte più attive: tecnologia,
  piccole imprese, titoli di Stato lunghi. Se un titolo perde il 4% dal prezzo d'acquisto, viene venduto in automatico.

### Una giornata

| Ora (Roma) | Sveglia | Cosa fa |
|---|---|---|
| 09:00 | briefing | legge il conto e scrive il piano del giorno. Non compra niente. |
| 15:40 | apertura | la borsa USA ha appena aperto: entra o aggiusta |
| 18:30 | metà seduta | controlla, applica lo stop |
| 21:40 | chiusura | chiude la giornata e manda il resoconto |

Nel weekend gira solo il briefing.

### Cosa succede a ogni sveglia

1. **Si sveglia senza memoria.** Non ricorda niente delle volte prima. Sa solo due cose: cosa dice il
   broker (quanti soldi e quali titoli ci sono davvero) e cosa ha scritto la sveglia precedente nel suo appunto,
   il **testimone**: "ho comprato questo, alla prossima controlla quello".
2. **Chiede un parere all'AI.** Le passa il conto e il testimone, e riceve una proposta: quali ordini,
   perché in una frase, cosa guardare la prossima volta.
3. **Passa tutto dalla gabbia.** Le regole del portafoglio non le fa rispettare l'AI: le controlla il programma.
   Un titolo fuori lista, una quota troppo grande, un acquisto senza contante: rifiutato, con il motivo.
   L'AI propone, il codice dispone.
4. **Invia gli ordini ammessi**, ognuno con un nome unico (per esempio `2026-09-24-1540-VOO-buy`).
   Se quell'ordine esiste già, non lo rimanda.
5. **Scrive il testimone** per la sveglia dopo e **manda un messaggio su Telegram**: cosa ha fatto,
   cosa ha rifiutato, perché, com'è andata la giornata.

### Quando qualcosa si rompe

| Cosa succede | Come reagisce |
|---|---|
| Il programma muore a metà | La sveglia dopo se ne accorge, chiede al broker quali ordini erano partiti davvero e non li ricompra |
| Viene lanciato due volte | Ne passa uno solo; gli ordini hanno un nome fisso e non partono due volte |
| Il computer era spento | Ti dice quali sveglie ha saltato e riparte dalla prima utile, senza recuperare ordini vecchi |
| Il broker non risponde | Riprova tre volte, poi si ferma in modo pulito e ti dice perché |
| L'AI non risponde o risponde male | Nessun ordine nuovo, ma lo stop automatico funziona lo stesso |
| L'appunto è rovinato | Lo ignora e riparte da quello che dice il broker |
| Il nucleo perde più del 10% | Nessuna vendita automatica: solo un avviso, decidi tu |

### Provarlo senza niente

C'è una versione finta di tutto: broker, AI e messaggi. Si prova senza account, senza chiavi e senza rete,
con cinque demo già pronte (una giornata intera, un doppio ordine, una sveglia interrotta, il computer spento,
la gabbia e lo stop).
