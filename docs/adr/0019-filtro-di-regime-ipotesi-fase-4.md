# ADR-0019: Filtro di regime con ingressi bloccati nel ribasso, come ipotesi da verificare in Fase 4

- **Data:** 2026-11-17
- **Stato:** Accettata (come ipotesi: il verdetto spetta ai dati futuri)
- **Task collegato:** §5.1 · 3.0b (ricerca fuori repository), Fase 4 (verifica)

## Contesto

La strategia di partenza non entra mai (task 3.0, Q9). La ricerca su Bybit globale (ADR-0018, 312 combinazioni, taratura
12 gennaio 2022 – 31 dicembre 2023, verifica dal 1 gennaio 2024, costo 0,3% per lato) indica come migliore il filtro di
regime con ingressi bloccati nel ribasso: +72,0% in verifica contro −1,4% del buy and hold, 80 operazioni, t 1,69, maxDD
31,6%. È il migliore di 312 candidati e la verifica è stata guardata quattro volte: il risultato è un'ipotesi, non una
prova.

**Non soddisfa il criterio dei regimi dell'ADR-0018** (positivo in almeno due regimi su tre con slippage 0,3%): in
verifica rende +99,2% nelle ore di rialzo, −10,1% in quelle di ribasso e −3,6% nel laterale, cioè un regime su tre.
L'autore la tiene ugualmente come ipotesi da mettere alla prova, sapendo che guadagna quasi solo nei rialzi: in un
mercato che non sale è attesa una resa vicina a zero o negativa, con poche operazioni.

## Decisione

La strategia da mettere alla prova in Fase 4 è un **filtro di regime di tendenza**, per ciascuna coin (BTC, ETH, SOL) su
candele orarie chiuse:

- **Entra** se la chiusura è almeno il 2% sopra la EMA a 720 candele **e** il regime di BTC non è "ribasso" (regola
  dell'ADR-0018: sotto la media a 4.800 candele e in calo sulle ultime 8.760).
- **Esce** se la chiusura è almeno il 2% sotto la EMA a 720 candele, oppure se perde il 15% dal prezzo di ingresso
  (stop di protezione). **Niente** presa di profitto e **niente** uscita a tempo.
- Un comparto per coin con un terzo del capitale, una sola posizione per coin, esecuzione sulla chiusura della candela.
- Costi: commissione 0,25% per lato e slippage 0,1% di riferimento; la verifica deve reggere anche con 0,3%.

Lo stop al 15% è una rete di sicurezza scelta per ragioni di rischio, non ottimizzata: sulla taratura, da 6% a 25% il
risultato è identico (+100,7%, 48 operazioni), perché l'uscita sotto la EMA scatta sempre prima; uno stop stretto
(2–3%) lo peggiora (+90,9%).

## Alternative considerate

- **Forza relativa, ogni 168 candele con finestra 336** (+34,4%, maxDD 25,0%, 49 operazioni) — tenuta come seconda
  candidata per le "due strategie in parallelo" del task 7.1.
- **Rottura Donchian 336/96 con contanti nel ribasso** (+36,0%) — meno robusta: t 1,38 e griglia in gran parte negativa.
- **Tenere la strategia di partenza** — scartata: non dà mai "compra" (Q9).
- **Continuare a cercare sullo storico** — scartata: la verifica non è più indipendente; una prova pulita richiede dati
  nuovi.

## Conseguenze

- Il verdetto arriva solo da dati che non abbiamo ancora visto. Si parte dal ciclo della Fase 4, con il portafoglio
  simulato e i costi a 0,3%.
- **Il criterio della Fase 7 va rivisto.** La strategia fa circa 28 operazioni l'anno su tre coin: 30 operazioni
  chiuse richiedono circa un anno, non tre mesi. Da decidere se allungare il criterio o accettare un campione più
  piccolo con la sua etichetta di affidabilità (task 5.3).
- `config/strategia.json` e il valutatore esprimono oggi solo RSI, incrocio di medie e volume (ADR-0015, ADR-0016):
  per eseguire questa strategia vanno estesi, con un task nuovo e test.
- La perdita massima giornaliera del 3% (regola di rischio) non è stata provata su questa strategia: va controllata
  nella simulazione.
- Nel ribasso la strategia perde ancora (circa −10% nelle ore di ribasso in verifica): il blocco vale solo per i nuovi
  ingressi, le posizioni aperte escono con la regola sotto la EMA.
- Dati e script della ricerca sono in `~/Progetti/traderAI-ricerca/`, fuori dal repository.
