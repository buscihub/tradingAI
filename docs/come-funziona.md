# Come funziona

Questa pagina spiega il sistema senza entrare nel codice. Per i dettagli tecnici: [architettura.md](architettura.md).

## In una frase

Un programma che quattro volte al giorno guarda un conto di investimento **finto**, chiede a un'intelligenza
artificiale cosa fare, controlla che la proposta rispetti regole fisse e, se le rispetta, compra o vende.
Poi lascia un appunto per la volta dopo e manda un messaggio sul telefono.

L'obiettivo non è guadagnare. È avere un sistema che **non sbaglia due volte la stessa cosa** e che
**dice sempre la verità** su cosa ha fatto e su cosa si è rotto.

## Il portafoglio

Pensato per chi mette da parte i primi risparmi: si parte da 500 $ finti, con un versamento simulato di 150 $ al mese.

- **Nucleo**: fondi molto diversificati (mondo, S&P 500, obbligazioni, dividendi, oro). Accumulo lento,
  non si vende da soli. Ognuno può pesare al massimo il 35% del conto.
- **Tattica**: una piccola parte (15% al massimo, 5% per titolo) per scelte più attive: tecnologia,
  piccole imprese, titoli di Stato lunghi. Se un titolo perde il 4% dal prezzo d'acquisto, viene venduto in automatico.

## Una giornata

| Ora (Roma) | Sveglia | Cosa fa |
|---|---|---|
| 09:00 | briefing | legge il conto e scrive il piano del giorno. Non compra niente. |
| 15:40 | apertura | la borsa USA ha appena aperto: entra o aggiusta |
| 18:30 | metà seduta | controlla, applica lo stop |
| 21:40 | chiusura | chiude la giornata e manda il resoconto |

Nel weekend gira solo il briefing.

## Cosa succede a ogni sveglia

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

## Quando qualcosa si rompe

| Cosa succede | Come reagisce |
|---|---|
| Il programma muore a metà | La sveglia dopo se ne accorge, chiede al broker quali ordini erano partiti davvero e non li ricompra |
| Viene lanciato due volte | Ne passa uno solo; gli ordini hanno un nome fisso e non partono due volte |
| Il computer era spento | Ti dice quali sveglie ha saltato e riparte dalla prima utile, senza recuperare ordini vecchi |
| Il broker non risponde | Riprova tre volte, poi si ferma in modo pulito e ti dice perché |
| L'AI non risponde o risponde male | Nessun ordine nuovo, ma lo stop automatico funziona lo stesso |
| L'appunto è rovinato | Lo ignora e riparte da quello che dice il broker |
| Il nucleo perde più del 10% | Nessuna vendita automatica: solo un avviso, decidi tu |

## Provarlo senza niente

C'è una versione finta di tutto: broker, AI e messaggi. Si prova senza account, senza chiavi e senza rete,
con cinque demo già pronte (una giornata intera, un doppio ordine, una sveglia interrotta, il computer spento,
la gabbia e lo stop).

## Cosa sta arrivando: il laboratorio cripto

La parte nuova, ancora in costruzione, segue la guida TradingLab: un banco di prova che risponde a una domanda sola,
**"quello che sto facendo batte il non fare niente?"**. Per ora il sistema scarica e conserva i dati di prezzo
di Bitcoin, Ethereum e Solana (una "candela" per ogni ora) da un exchange, senza account. Sa anche calcolare i segnali di base che
usano i trader (medie mobili, RSI, volume) e, dalle regole della strategia, sa dire per ogni moneta se conviene comprare o vendere, spiegando il motivo; ma non lo fa ancora da solo, né mette in pratica la decisione. Le regole della strategia (quando comprare, quando vendere, quanto rischiare,
quanto costano le operazioni) stanno in un file di numeri, `config/strategia.json`, che si può modificare senza toccare il
codice; se un valore è sbagliato il programma lo dice e non parte. Il confronto con chi compra e basta sono le tappe successive.
