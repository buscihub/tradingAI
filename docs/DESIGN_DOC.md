# traderAI — Design doc

Specifica di riferimento del progetto, per le persone (revisori, colloqui) e per Claude Code.
Le sezioni **2** e **5** sono vincolanti: se serve deviare, prima si aggiorna questo documento (e l'ADR), poi il codice.
La sezione **7** contiene domande senza risposta: **non inventare risposte**, chiedere all'autore.

## 1. Contesto e obiettivo

Un **trading bot cripto su Bybit**, da affinare nel tempo, costruito seguendo la guida TradingLab v2 (G. Castagna; testo
in `docs/guida/`, indice in `docs/guida/INDICE.md`). Prima risponde a una domanda sola, su un portafoglio simulato:
*quello che sto facendo batte il non fare niente?* Solo se la risposta è sì si passa ai soldi veri.

- **Piattaforma:** solo **Bybit**, per i dati e per le operazioni (ADR-0008). Nessun altro broker o exchange.
- **Capitale:** circa **120 €** che l'autore ha già su Bybit, oggi in ETH. Restano fermi finché il verdetto (Fase 7) non
  è positivo; il portafoglio simulato parte dalla stessa cifra, in USDC.
- **Mercati:** **BTC, ETH, SOL** contro **USDC**, sempre seguiti. Una volta a settimana uno scout propone **una coin in più**
  da tenere d'occhio (Fase 6).
- **Stile:** trading attivo, candele da un'ora, solo spot. I guadagni restano in **stablecoin (USDC)**.
- **Chi decide:** le regole nel codice decidono le operazioni; il modello può proporre, ma solo dentro le regole: ogni uscita dalle regole richiede l'approvazione dell'autore (ADR-0009, ADR-0014).

La **Fase 0** (trader ETF su Alpaca paper, da "Il mio trader in quattro passi", specifica in [CONTRATTO.md](../CONTRATTO.md))
è **archiviata**: il codice resta come base (lucchetto, testimone, id deterministici, riconciliazione, finti, rompilo) e
viene riusato dal ciclo cripto, ma non si opera su Alpaca (ADR-0008).

**Non-obiettivi:** consulenza finanziaria; operare su piattaforme diverse da Bybit; soldi veri prima del verdetto della
Fase 7; leva oltre 2x (ADR-0010).

## 2. Regole non negoziabili

1. **Solo simulato finché il verdetto non è positivo.** Il passaggio ai soldi veri è la Fase 9 e richiede l'uscita della
   Fase 7. Il codice della Fase 0 resta bloccato sull'endpoint paper di Alpaca e non si usa per operare.
2. **Un'unica piattaforma: Bybit** (ADR-0008). Dati dagli endpoint pubblici di Bybit EU (`api.bybit.eu`, ADR-0013;
   uniche eccezioni, per la sola ricerca: lo storico globale, ADR-0018, e lo storico Binance BTC/ETH 2017–2021 come periodo non toccato, ADR-0020), ordini (Fase 9) dall'API v5 spot.
3. **Le regole decidono, il modello propone** (ADR-0009, ADR-0014): il segnale nasce da una funzione pura e
   deterministica; il modello può proporre operazioni o miglioramenti solo dentro le regole, e ogni uscita dalle regole
   richiede l'approvazione esplicita dell'autore. Non cambia parametri da solo.
4. **Il confronto con il non fare niente è sempre visibile**: tre benchmark buy and hold dal primo giorno (ADR-0011).
5. **Ogni ripresa parte senza memoria**: la verità sui soldi è l'exchange (nel simulato, il file del portafoglio), quella
   sulle intenzioni è il testimone (ADR-0002).
6. **Mai due volte lo stesso ordine**: id deterministici, lucchetto atomico, riconciliazione (ADR-0003).
7. **Le chiavi non si vedono mai**: solo in `secrets.ts` (ignorato da git) o variabili d'ambiente; mai in log, messaggi,
   test. La chiave Bybit **non ha mai il permesso di prelievo** ed è limitata a un IP quando possibile.
8. **Regole di rischio nel codice**, numeri in configurazione: stop, tetti, perdita massima giornaliera, leva massima
   (ADR-0001, ADR-0010). **Leva: 1x di default, mai oltre 2x.**
9. **Zero dipendenze npm**: solo `fetch` e le API di Bun/Node (ADR-0005).
10. **Ogni servizio esterno ha un finto** (exchange, cervello, notifiche, `fetch` iniettato): i test non usano mai la rete.
11. **Scritture su file atomiche** (file temporaneo + `rename`).
12. **Si decide solo su candele chiuse** (guida TradingLab, Parte 3).
13. **I costi sono sempre dentro i numeri**: commissione per lato e slippage in ogni operazione simulata.
14. **Se un test del "rompilo" fallisce si corregge il codice, non il test.**

## 3. Architettura

Moduli, flusso, interfacce e stato su disco: [architettura.md](architettura.md).
Il sistema spiegato senza codice: [come-funziona.md](come-funziona.md).

## 4. Qualità e test

- `bun test` con exchange, cervello e rete finti; un test per ogni comportamento della specifica e uno per ogni guasto del "rompilo".
- Durante il lavoro si lancia solo il file di test toccato; a fine task la suite intera più una sveglia finta
  (`bash .claude/skills/verifica/verifica.sh`).
- Ogni modulo che parla con rete, file o processi passa da `/officina:rompilo` prima di chiudere la fase.

## 5. Tabella di marcia

L'ordine delle fasi 2-5 segue l'Appendice A della guida (ordine di costruzione), non l'ordine delle sue parti.
Le fasi 6-9 vanno oltre la guida e sono state decise con l'autore il 2026-11-01.

| Fase | Contenuto | Criterio di uscita |
|---|---|---|
| **0 · Trader ETF** *(archiviata)* | Contratto, gabbia, sveglia, broker e cervello, rompilo, Docker | Archiviata: si opera solo su Bybit (ADR-0008) |
| **1 · Dati di mercato** | Candele cripto Bybit (guida, Parte 4) | Candele chiuse aggiornate senza buchi né doppioni, verificato dai test |
| **2 · Strategia** | Indicatori, configurazione, valutatore (Parte 5) | Stesse candele e stessa configurazione → stesso segnale, sempre |
| **3 · Portafoglio e verdetto** | Portafoglio simulato con costi, uscite, tre benchmark, metriche (Parte 7) | Curva della strategia accanto ai tre buy and hold sugli stessi dati |
| **4 · Ciclo e segnali** | Ciclo continuo 24/7, notifica, segnali (Parte 6) | Il ciclo gira da solo per giorni e sopravvive a un kill |
| **5 · Design e schede** | Design con Claude Design (design system, schede anche da telefono, messaggi Telegram), poi schede sui dati veri (Parti 2 e 8) | Le schede mostrano dati veri e il confronto con i benchmark, fedeli al mockup approvato, anche da telefono |
| **6 · Scout settimanale** | Una coin in più a settimana, scelta da un filtro deterministico | Ogni settimana una candidata su Telegram, con il motivo |
| **7 · Verdetto e affinamento** | Due strategie in parallelo, review settimanale, backtest con periodo tenuto da parte (Parte 11) | Almeno 30 operazioni chiuse e 3 mesi con almeno un mese in discesa; curva sopra il benchmark 1/3 |
| **8 · Leva moderata (simulata)** | Leva fino a 2x nel simulato, con funding e liquidazione | La strategia a 2x simulata regge il drawdown massimo deciso dall'autore |
| **9 · Live su Bybit** | Ordini veri spot, chiave senza prelievo, stop sull'exchange, riconciliazione (Parte 10) | Un mese con circa 20 € veri senza ordini doppi né saldi che non tornano |

**Fase corrente: 3 · Portafoglio e verdetto** *(aggiornare questa riga a ogni cambio di fase)*

### 5.1 Task per fase

Ogni task è una modifica piccola e verificabile, con i suoi test. Tra parentesi il prompt della guida (Appendice A)
da adattare: `lib/*.js` → `src/*.ts`, Next/npm → Bun senza dipendenze, variabili d'ambiente → `src/config.ts`.

**Fase 0 · Trader ETF** *(archiviata)*
- [x] 0.1 Configurazione, tipi e orari delle sveglie (`config.ts`, `types.ts`, `time.ts`)
- [x] 0.2 Gabbia: universo, tetti per titolo e tattica, niente margine, stop loss tattico (`cage.ts`) + test
- [x] 0.3 Testimone atomico e lucchetto con presa atomica del lucchetto stantio (`baton.ts`, `lock.ts`)
- [x] 0.4 Giro della sveglia con broker e cervello finti (`wake.ts`, `fakeBroker.ts`) + i test del contratto
- [x] 0.5 Broker Alpaca paper, cervello `claude -p` a schema fisso, Telegram, chiavi oscurate nei log
- [x] 0.6 Rompilo: i sei guasti del P-02, uno con un vero `SIGKILL`
- [x] 0.7 CLI, pagina di stato su :8787, demo 1-5, Dockerfile
- [x] 0.8 ~~Prima giornata vera su Alpaca paper con Telegram~~ — **annullato** il 2026-11-01: si opera solo su Bybit (ADR-0008)
- **Uscita:** archiviata. I moduli riusabili (lucchetto, testimone, id, riconciliazione, Telegram) passano al ciclo cripto.

**Fase 1 · Dati di mercato**
- [x] 1.1 Candele chiuse pubbliche Bybit BTC/ETH/SOL, aggiornamento incrementale su file, una richiesta al secondo (`mercato.ts`, A6-A7) + test
- **Uscita:** candele chiuse aggiornate senza buchi né doppioni, verificato dai test. Quota **USDC** (Q2).

**Fase 2 · Strategia**
- [x] 2.1 Indicatori calcolati sulle candele chiuse (A8). Convenzioni non nella guida: RSI 50 su serie piatta e 100
  senza perdite; incrocio anche da valori uguali sulla penultima candela (`src/indicatori.ts`)
- [x] 2.2 Configurazione della strategia: ingresso, uscita, gestione del rischio (A9). Valori di partenza da mettere alla
  prova: stop −6/−8% (−4% su cripto scatta di continuo), presa di profitto +8/+12%, uscita per tempo, perdita massima
  giornaliera, leva 1x, commissione spot Bybit del conto dell'autore (0,25% per lato, vista sul sito il 2026-11-01) +
  slippage stimato sul libro sottile di Bybit EU (ADR-0013). Fatto in `config/strategia.json` + `src/strategia.ts`
  (ADR-0015). Convenzioni non nella guida: RSI a periodo 14, medie di tipo EMA (configurabile `sma`/`ema`), percentuali
  in punti percentuali, stop come distanza positiva, leva fuori dal file (spot 1x, Fase 8)
- [x] 2.3 Valutatore: candele + configurazione → segnale, deterministico, una valutazione per coin (A10)
  (`src/valutatore.ts`, ADR-0016): uscite sulla chiusura con priorità stop → presa di profitto → tempo, costi applicati
  solo dal portafoglio (3.1) e mostrati come netto stimato nelle uscite, posizione `{ mercato, prezzoIngresso,
  tempoIngresso }`
- **Uscita:** due valutazioni con gli stessi argomenti danno lo stesso risultato (guida, Parte 5.3).

**Fase 3 · Portafoglio e verdetto**
- [x] 3.0 Verifica di Q9 sulle candele vere: su tutto lo storico Bybit EU disponibile (BTC/ETH/SOL, 1h) quante volte
  `valuta` dà "compra" con `config/strategia.json`. Solo misura: nessun parametro cambia in questo task; i numeri vanno
  all'autore, che risponde a Q9
- [x] 3.0b Ricerca della strategia su storico Bybit globale (ADR-0018): candele orarie BTC/ETH/SOL USDT, cinque famiglie
  più varianti per il ribasso, doppio costo, regimi, taratura e verifica separate. Eseguita fuori dal repository
  (`~/Progetti/traderAI-ricerca/`); esito: ipotesi del filtro di regime, ADR-0019
- [x] 3.0c Ricerca dello short a margine e combinazione long/short/contanti per regime (ADR-0020, da scrivere prima di
  qualsiasi test): famiglie short a lista fissa, elezione sulla sola taratura, selettore a regole fisse, un periodo non
  toccato usato una volta. Fonte e intervallo del periodo non toccato, l'eventuale deroga alla regola 2 e il rapporto con
  ADR-0019 li decide ADR-0020. Eseguita fuori dal repository; uno short eletto non entra nel ciclo operativo senza Q7 e
  un ADR nuovo
- [ ] 3.0d Estendere `config/strategia.json` e il valutatore per il filtro di regime ADR-0019 (ADR-0021), con la strategia
  di partenza ancora esprimibile
- [ ] 3.1 Portafoglio simulato: 120 USDC, al massimo una posizione per coin, circa un terzo del capitale ciascuna, costi dentro (A11)
- [ ] 3.2 Uscite sul massimo e sul minimo della candela (A12)
- [ ] 3.3 Tre benchmark buy and hold: solo ETH, solo BTC, un terzo ciascuna di BTC/ETH/SOL (A13, ADR-0011)
- [ ] 3.4 Metriche (A14)
- [ ] 3.5 Curva della strategia (filtro ADR-0019) sullo storico Bybit EU accanto ai tre benchmark, con le metriche: il
  criterio d'uscita della fase, su dati già scaricati (`storico.ts`)
- **Uscita:** curva della strategia accanto ai tre buy and hold, sugli stessi dati.

**Fase 4 · Ciclo e segnali**
- [ ] 4.1 Il ciclo: processo continuo 24/7, ogni 5 minuti controlla se c'è una candela chiusa nuova; riusa lucchetto, testimone e id deterministici (A15)
- [ ] 4.2 Notifica dei segnali su Telegram, riusando `notify.ts` (A16)
- [ ] 4.3 Segnali eseguiti in automatico sul portafoglio simulato, ognuno registrato col suo motivo (A17, adattato: niente conferma manuale)
- **Uscita:** il ciclo gira da solo per giorni e sopravvive a un kill.

**Fase 5 · Design e schede** (ADR-0017)
- [ ] 5.0 Design system in Claude Design (Parte 2): colori come variabili, tema scuro, verde per il positivo, rosso per il
  negativo, un accento per la curva; tipografia, spaziature e componenti (riquadro, tabella, grafico a linee con
  benchmark tratteggiato, barre), pensati anche per il telefono
- [ ] 5.1 Mockup in Claude Design (A1, adattato): le quattro schede (dashboard, strategia, segnali, storico), anche da
  telefono, e i messaggi Telegram (segnale, proposta da approvare, review settimanale, scout). In Segnali le proposte del
  modello in attesa di approvazione (ADR-0014) e i segnali delle regole già eseguiti (4.3). Esportato nel repository come
  un solo file HTML con CSS dentro, senza Next né librerie (ADR-0012), in `docs/design/`
- [ ] 5.2 Schede sui dati veri, fedeli al mockup: curva piena per la strategia, tratteggiate per i tre benchmark (A4, A18);
  messaggi Telegram allineati al mockup
- [ ] 5.3 Etichetta di affidabilità del campione (A19)
- [ ] 5.4 Commento del modello, solo su richiesta (A20)
- **Uscita:** le schede mostrano dati veri e il confronto con i benchmark, fedeli al mockup approvato, anche da telefono.

**Fase 6 · Scout settimanale**
- [ ] 6.1 Filtro deterministico sulle coppie spot USDC di Bybit: turnover 24h, niente stablecoin né coppie poco liquide, ordinamento per momentum e volume
- [ ] 6.2 La candidata della settimana entra nel simulato come osservata, con gli stessi limiti delle altre e senza budget finché l'autore non lo decide; avviso su Telegram con il motivo
- **Uscita:** ogni settimana una candidata su Telegram, con il motivo.

**Fase 7 · Verdetto e affinamento**
- [ ] 7.1 Due strategie in parallelo sugli stessi dati (Parte 11, voce 4)
- [ ] 7.2 Review settimanale su Telegram: risultato contro i benchmark (Parte 11, voce 3)
- [ ] 7.3 Backtest con un periodo tenuto da parte, provato una volta sola (Parte 11, voce 5)
- **Uscita:** almeno 30 operazioni chiuse e 3 mesi con almeno un mese in discesa; curva sopra il benchmark un terzo ciascuna.

**Fase 8 · Leva moderata (simulata)** (dipende da **Q7**)
- [ ] 8.1 Leva fino a 2x nella gabbia, simulata con interesse/funding e prezzo di liquidazione; stop sempre più vicino della liquidazione
- **Uscita:** la strategia a 2x simulata regge il drawdown massimo deciso dall'autore. Si entra solo se la Fase 7 è positiva a 1x.

**Fase 9 · Live su Bybit** (dipende da **Q8**)
- [ ] 9.1 Exchange Bybit (API v5 spot) con il suo finto: chiave senza prelievo, ordini con id deterministico, errori di rete distinti dai rifiuti (Parte 10)
- [ ] 9.2 Stop registrati sull'exchange e riconciliazione del saldo all'avvio e periodica: se non coincide, ci si ferma e si avvisa
- [ ] 9.3 Primo mese con la cifra più piccola consentita (circa 20 €), profitti in USDC
- **Uscita:** un mese con circa 20 € veri senza ordini doppi né saldi che non tornano.

## 6. Architecture Decision Records

Indice. Ogni riga è un file in `docs/adr/NNNN-titolo.md`, scritto sul modello `docs/adr/TEMPLATE.md`.

| # | Titolo | Decisione in breve |
|---|---|---|
| ADR-0001 | Regole di rischio nel codice | Il modello propone, la gabbia dispone; funzione pura e testata |
| ADR-0002 | Sveglie senza memoria | Verità dal broker e dal testimone, riletti a ogni sveglia |
| ADR-0003 | Mai due volte lo stesso ordine | Id deterministici, lucchetto atomico, riconciliazione |
| ADR-0004 | Cervello `claude -p` senza strumenti | Chiamata secca con schema JSON, validata; il modello non può agire (Fase 0) |
| ADR-0005 | Zero dipendenze e finti | Solo `fetch` e Bun; ogni servizio esterno ha una versione finta |
| ADR-0006 | Nucleo senza stop automatico | Stop solo sulla tattica; sul nucleo un allarme oltre il −10% (Fase 0) |
| ADR-0007 | Dati cripto da Bybit | Endpoint pubblici, nessuna chiave, solo candele chiuse, quota USDC |
| ADR-0008 | Bybit unica piattaforma operativa | Dati e ordini solo su Bybit; Alpaca e la Fase 0 archiviati |
| ADR-0009 | Nel laboratorio le regole decidono | Segnale da funzione pura; il modello commenta, non decide |
| ADR-0010 | Leva moderata | 1x di default, massimo 2x, solo dopo un verdetto positivo a 1x |
| ADR-0011 | Tre benchmark | Solo ETH, solo BTC, un terzo ciascuna di BTC/ETH/SOL |
| ADR-0012 | Dashboard in Bun puro | Schede in HTML e SVG dal server Bun, niente Next.js né dipendenze npm |
| ADR-0013 | Dati da Bybit EU | Candele da `api.bybit.eu`: il conto è su Bybit EU, libro ordini diverso dal globale |
| ADR-0014 | Il modello propone dentro le regole | Può proporre operazioni; ogni uscita dalle regole richiede l'approvazione dell'autore (rivede ADR-0009) |
| ADR-0015 | Strategia in un file | `config/strategia.json` riletto a ogni giro e validato; un campo sbagliato ferma il ciclo |
| ADR-0016 | Valutatore sulla chiusura | `valuta` decide sul lordo della chiusura; i costi li applica solo il portafoglio |
| ADR-0017 | Design con Claude Design nella Fase 5 | Design system, schede anche da telefono e messaggi Telegram in Claude Design; nel repository un solo file HTML |
| ADR-0018 | Storico globale solo per la ricerca | Candele Bybit globale (USDT, da luglio 2021) per scegliere e tarare la famiglia di strategia; il ciclo operativo resta su Bybit EU (deroga limitata a ADR-0013) |
| ADR-0019 | Filtro di regime come ipotesi per la Fase 4 | Tendenza su EMA 720 con ingressi bloccati nel ribasso, stop di protezione −15%, senza presa di profitto; il verdetto spetta ai dati futuri |
| ADR-0020 | Ricerca sullo short e selettore per regime, pre-registrati | Short a margine, selettore per regime a regole fisse e periodo non toccato (Binance BTC/ETH, dati 2017–2021, misurato da agosto 2018; deroga alla regola 2 solo per la ricerca); esito: nessuno short regge, ribasso = contanti, selettore sotto il buy and hold |
| ADR-0021 | Prenotato · task 3.0d | Forma di `strategia.json` e del valutatore per il filtro di regime |
| ADR-0022 | Prenotato · task 3.1 | Prezzo d'ingresso passato al valutatore, id del segnale, file del portafoglio |
| ADR-0023 | Prenotato · task 6.1 | Soglie dello scout settimanale |
| ADR-0024 | Candele non allineate nel non toccato | Le candele Binance non allineate all'ora sono scartate e dichiarate, poi rilancio dopo la correzione (ADR-0020) |

## 7. Domande aperte

Quando una domanda riceve risposta: aggiornare lo stato e scrivere la risposta qui, poi le sezioni che ne dipendono.

| # | Domanda | Perché serve | Blocca | Stato |
|---|---|---|---|---|
| Q1 | Percorso **Simulato** o **Live** della guida? | Cambia account, chiavi, dove vive il sistema | Fase 4 | **Risposta (2026-11-01)**: prima il Simulato (Fasi 1-8); il Live solo su Bybit spot, Fase 9, dopo un verdetto positivo, con circa 20 €. |
| Q2 | Quota **USDC o USDT** su Bybit? | MiCA limita USDT in UE; deve essere una coppia tradabile dall'autore | 1.1 (uscita) | **Risposta (2026-11-01)**: **USDC**. Il conto UE dell'autore vede solo USDC e ne ha già. |
| Q3 | Perché **Bybit** e non Kraken come nella guida? | Motivazione per ADR-0007 | — | **Risposta (2026-11-01)**: è l'exchange dove l'autore ha già il conto e il capitale (circa 120 € in ETH) e dove opererà; la guida stessa dice di provare sui dati dell'exchange dove si opera davvero. ADR-0008. |
| Q4 | Nel laboratorio il modello può **decidere operazioni** o solo commentare? La guida dice mai | Ruolo del modello, task 5.4 | 5.4 | **Risposta (2026-11-13)**: può anche decidere operazioni, sempre guidato dalle regole; ogni uscita dalle regole va approvata dall'autore; deve cercare di migliorare la strategia. ADR-0014 (rivede ADR-0009). |
| Q5 | Le schede: **pagina di stato Bun** esistente o progetto Next come nella guida? E perché il laboratorio sta nel progetto Bun? | Stack della Fase 5, eventuale ADR | 5.1 | **Risposta (2026-11-01)**: **Bun puro**, schede in HTML e SVG servite dal server Bun, nessuna dipendenza npm. Il laboratorio sta nello stesso progetto perché un solo repo, un solo linguaggio, moduli condivisi (candele, indicatori, metriche) e un solo runner di test. ADR-0012. |
| Q6 | Quando fare la **prova vera** con Alpaca paper e Telegram (chiavi, bot)? | Chiude la Fase 0 | 0.8 | **Superata (2026-11-01)**: Alpaca non si usa più (ADR-0008); il task 0.8 è annullato. Il bot Telegram serve comunque dalla Fase 4. |
| Q7 | Il conto **Bybit UE** dell'autore permette margine o derivati, e con che leva? | Senza, la leva resta solo simulata | Fase 8 | **Risposta parziale (2026-11-13)**: per ora spot o leva bassa; gli strumenti si rivedono man mano che la strategia evolve. Resta aperta fino alla Fase 8. |
| Q8 | **Tasse** sulle plusvalenze cripto in Italia (dal 2026 dovrebbe essere il 33%) e obblighi dichiarativi: verificati con un commercialista? | Con tanti trade piccoli è un costo reale | Fase 9 | Aperta |
| Q9 | La strategia di partenza **entra mai**? Con `config/strategia.json` (RSI 14 sotto 32, EMA 9/21, volume 1,25×) su 300 serie casuali (circa 81.000 valutazioni) nessun "compra": quando la EMA 9 incrocia la 21 verso l'alto l'RSI non scende mai sotto 48,8 (con le medie semplici sotto 34,8). L'incrocio richiede rialzi recenti, che alzano l'RSI | Senza ingressi il verdetto contro il buy and hold non misura niente; va verificato sui dati veri di Bybit prima di cambiare parametri | 3.0 | **Risposta (2026-11-17)**: misurata nel 3.0, **non entra mai** (0 "compra" su storico EU) e nessuna delle 12 famiglie provate batte in modo convincente i contanti (entrambe le metà dello storico EU sono in discesa). L'autore sceglie la strada A: ricerca su storico lungo di Bybit globale, ADR-0018. Poi (2026-11-17): la ricerca sul globale (3.0b) porta al filtro di regime come ipotesi per la Fase 4, ADR-0019; per eseguirlo vanno estesi `config/strategia.json` e il valutatore |
