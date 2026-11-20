# ADR-0020: Ricerca dello short a margine e selettore per regime, pre-registrata con un periodo non toccato

- **Data:** 2026-11-18
- **Stato:** Accettata come pre-registrazione: scritta, committata e pushata prima di qualsiasi test
- **Task collegato:** §5.1 · 3.0c (ricerca fuori repository, `~/Progetti/traderAI-ricerca/`)

## Contesto

ADR-0019 ha scelto il filtro EMA 720 long come ipotesi per la Fase 4: guadagna quasi solo nel rialzo (in verifica +99,2%
nelle ore di rialzo, −10,1% in quelle di ribasso). Nel ribasso nessuna famiglia long sullo spot guadagna in modo
affidabile (3.0b, secondo giro). Resta da capire se uno short a margine guadagna nel ribasso e se una combinazione per
regime (long nel rialzo, short nel ribasso, contanti nel laterale) regge.

La verifica 2024–2026 è già stata guardata quattro volte (ADR-0018, ADR-0019) e non è più indipendente: per questo
ADR-0019 aveva scartato "continuare a cercare sullo storico". Una ricerca nuova ha senso solo se la prova finale arriva
da dati mai visti, usati una volta, con tutte le regole fissate prima di guardare un numero.

## Decisione

La ricerca dello short e del selettore segue un protocollo **pre-registrato**: costi, dati, periodi, famiglie a lista
fissa, regola di elezione, selettore, criterio di credibilità e regole di interruzione sono fissati in questo ADR, prima
di qualsiasi test. L'elezione dello short guarda la taratura; il selettore si congela prima di aprire un **periodo non
toccato** (Binance, BTC/ETH 1h, agosto 2017 – giugno 2021), usato una volta sola. È solo ricerca: uno short eletto non
entra nel ciclo operativo.

### Rapporto con ADR-0019 e con la regola 2 del §2

- **Rivede l'alternativa "continuare a cercare sullo storico" scartata in ADR-0019.** Il motivo dello scarto resta vero
  (la verifica 2024–2026 non è indipendente); la risposta è il periodo non toccato: la ricerca può continuare perché la
  prova finale non usa più quella verifica. Il resto di ADR-0019 resta valido: il filtro EMA 720 long è congelato ed è
  ancora l'ipotesi della Fase 4.
- **La fonte Binance è una deroga alla regola 2 del §2 limitata alla ricerca**, come quella di ADR-0018 per lo storico
  globale: file pubblici di `data.binance.vision` (spot, BTCUSDT ed ETHUSDT, candele 1h, file mensili da agosto 2017 a
  giugno 2021). Non entra mai nel ciclo operativo, che resta su Bybit EU (ADR-0013). Bybit non ha spot prima del luglio
  2021: un periodo più vecchio richiede un altro exchange. La regola 2 del DESIGN_DOC va aggiornata con questa
  eccezione alla chiusura del task.
- **Uno short eletto non entra nel ciclo operativo**: richiede margine sul conto Bybit EU (Q7, aperta in parte) e un
  ADR nuovo.

### Costi (Bybit EU, margin, nessuna leva oltre il collaterale)

- Commissione f = 0,25% per lato. Slippage s = 0,1% e 0,3% per lato, **sempre entrambi**. Scenario di uscita: slippage
  di uscita 0,5% e 1% (quello d'ingresso resta 0,3%).
- Convenzione moltiplicativa. Long: unità = cassa·(1−f)/(p·(1+s)); uscita = unità·q·(1−s)·(1−f). Short: si prendono in
  prestito C/p unità, vendute a p·(1−s)·(1−f), ricomprate a q·(1+s)·(1+f).
- Giro a prezzo invariato ≈ −(2f+2s) = −1,1% con s = 0,3% (esatto: long −1,095%, short −1,1%). Lo scarto del secondo
  ordine è dichiarato e testato.
- Interesse dello short: 0,0002265% per ora sul controvalore preso in prestito (unità × prezzo all'apertura di ogni
  ora), addebitato all'equity ogni ora. Scenari ×1 (base), ×5, ×10. Misurato su ETH il 2026-11-18, stimato uguale per
  tutte le coin. Niente rendimento sulla cassa; cassa e long non pagano interessi.
- Stop 15%, non ottimizzato: short sopra l'ingresso, controllato sul **massimo** della candela; long sotto l'ingresso,
  sul **minimo**. Riempimento al livello di stop, o all'apertura se la candela apre già oltre (gap), più lo slippage di
  uscita e la commissione. Dopo uno stop si rientra solo quando il segnale è tornato a zero.

### Dati e periodi

- **Taratura**: 12 gennaio 2022 – 31 dicembre 2023. **Verifica**: dal 1 gennaio 2024 a fine dati. Fonte: storico Bybit
  globale USDT di ADR-0018 (`dati-globali/`, BTC/ETH/SOL 1h, sha256 in `docs/ricerca/MANIFESTO.sha256`).
- **Non toccato**: BTC/ETH Binance agosto 2017 → giugno 2021, una volta sola, senza SOL (su Binance da agosto 2020:
  troppo corto per il regime). Il regime è calcolabile da circa agosto 2018.
- **Regime** come ADR-0018 su BTC (sopra la media semplice a 4.800 candele e variazione su 8.760 candele positiva →
  rialzo; sotto e negativa → ribasso; altrimenti laterale), **rivalutato alle 00:00 UTC** con l'ultima candela oraria
  chiusa del giorno prima (quella che chiude alle 00:00). L'etichetta vale per tutte le ore del giorno.
- **Rendimento per regime** = composizione dei rendimenti orari del portafoglio nelle ore di quel regime.
- Il regime esiste dal luglio 2022: in taratura copre solo 18 mesi (limite).

### Motore

- Capitale diviso in parti uguali, una per coin, comparti indipendenti, al massimo una posizione per coin.
- Segnale sulla chiusura della candela i → ordine all'**apertura della candela i+1**.
- Stop intrabar (short al massimo, long al minimo), come nei costi.
- Costi sul **solo scostamento** di posizione: si paga solo la parte che cambia.

### Famiglie short (solo short, lista fissa, nessuna ottimizzazione: 11 prove)

1. **Filtro EMA simmetrico**, L ∈ {360, 720, 1440}, margine 2%: entra se la chiusura è almeno il 2% sotto la EMA **e**
   BTC è in ribasso; esce se la chiusura è almeno il 2% sopra la EMA (3 prove).
2. **Rottura Donchian al ribasso**, (N, M) ∈ {(96, 24), (168, 48), (336, 96)}: entra se la chiusura rompe il minimo
   delle N candele precedenti, esce se rompe il massimo delle M precedenti (3 prove).
3. **Momentum negativo** su {720, 2160, 4320, 8760} ore: short se la variazione sul periodo è < 0, esce a ≥ 0 (4 prove).
4. **Insieme di velocità**, EMA 336/720/1440 a pesi uguali: peso short = quota di EMA con la chiusura sotto,
   ∈ {0, ⅓, ⅔, 1}; stop 15% sul prezzo medio della posizione (1 prova).

In più: **riproduzione del filtro ADR-0019** (long, EMA 720, margine 2%, ingressi bloccati nel ribasso, stop 15%) con il
nuovo motore = 1 prova. I +72,0% non torneranno uguali (esecuzione all'apertura successiva, stop intrabar, regime
giornaliero con isteresi) e va detto. **Selettore** = 1 prova. Totale **13 prove nuove**, contatore 312 + 13 = **325**.

### Elezione dello short

- Candidati: gli short con rendimento **positivo nel regime ribasso sia in taratura sia in verifica**, costo base
  (slippage 0,3%, interesse ×1).
- Vince quello con il rendimento di **taratura** più alto nel ribasso (mai la verifica).
- Se nessuno è positivo in entrambi → **ribasso = contanti**.
- Per l'eletto: rendimento netto, operazioni, t, maxDD, stress del tasso ×5 e ×10, slippage di uscita 0,5% e 1%,
  Deflated Sharpe con K = 325 (sensibilità con le sole 13 nuove).

### Selettore

- Rialzo → filtro ADR-0019 long; ribasso → short eletto (o contanti); laterale → contanti.
- Cambio di regime confermato dopo **N = 7 giorni consecutivi** con la stessa etichetta. Al cambio chiude le posizioni
  (prezzi e costi del motore) e apre con la nuova strategia.
- Confronto con il filtro ADR-0019 da solo e con il buy and hold.
- Il modello non sceglie: scelgono le regole. Regola di elezione applicata, short eletto, mappa regime → strategia, N e
  sha256 del codice si congelano in `congelato.json` **prima di aprire il non toccato**.

### Criterio di credibilità

Lo short eletto è credibile fuori dal rialzo solo se è **positivo anche nel non toccato** (netto, nel regime ribasso,
slippage 0,3%, interesse base). Altrimenti ribasso = contanti, e lo si dichiara.

### Registro delle prove

`registro-prove.jsonl`, append-only: data, id, parametri, scenari di costo, sha256 del codice. Riga iniziale "312 prove
precedenti" (3.0b, contate ma non elencate); una riga per ogni prova nuova, scritta prima di calcolarla. Gli eventi
(riprese, rilanci) sono righe a parte e non contano come prove.

### Prova generale

Prima del dato vero, `esegui-non-toccato.ts` gira per intero su serie sintetiche (stessa forma e lunghezza di BTC/ETH
2017–2021, prezzi generati con seme fisso), in una cartella e con un lucchetto separati: controlla caricamento, regimi,
selettore, formato del rapporto, lucchetto e ripresa. Non conta come prova e non apre `dati-non-toccati/`. Sulle stesse
serie sintetiche il runner passa da `officina:rompilo` (lucchetto presente o corrotto, esecuzione uccisa a metà con
`SIGKILL` su un processo figlio, seconda esecuzione, file di dati mancante o con sha256 diverso, rapporto scritto a metà):
test rosso → si corregge il runner, mai il test.

### Interruzione a metà sul non toccato

Il runner scrive il lucchetto (con sha256 del codice e dei dati) **prima** di aprire i dati; durante l'esecuzione non
stampa né salva nessun numero intermedio, solo l'avanzamento; il rapporto si scrive alla fine in modo atomico. Se
l'esecuzione si interrompe:

- senza rapporto scritto e con codice identico (stesso sha256) → si può rilanciare **una volta**; il registro annota
  "ripresa dopo interruzione, nessun risultato visto";
- se per ripartire serve cambiare il codice (bug) → prima un ADR che descrive il bug e la correzione, poi il rilancio,
  dichiarato nei risultati;
- se un qualsiasi numero del non toccato è stato visto → il periodo è consumato: i risultati si riportano come "non
  puliti" e non si rilancia per migliorarli.

### Precisazioni di esecuzione (fissate qui, prima dei test)

Dettagli che il piano non fissava; scritti ora perché anche loro vengano prima di qualsiasi numero.

- **Ripartizione nel non toccato**: capitale diviso fra le coin presenti, un terzo ciascuna in taratura e verifica
  (BTC/ETH/SOL), metà ciascuna nel non toccato (BTC/ETH). Il buy and hold usa la stessa ripartizione.
- **Periodi**: taratura = candele con apertura in [2022-01-12 00:00, 2024-01-01 00:00) UTC; verifica = da
  2024-01-01 00:00 UTC all'ultima candela di `dati-globali/`; non toccato = dal primo giorno con regime confermato alle
  00:00 UTC fino all'ultima candela di giugno 2021. I dati precedenti servono solo a scaldare indicatori e regime.
  Ogni periodo parte senza posizioni; se all'inizio il segnale di una strategia è già diverso da zero, entra alla prima
  apertura. Le posizioni aperte a fine periodo si chiudono alla chiusura dell'ultima candela, con i costi di uscita.
- **Indicatori**: calcolati sulla serie intera di ogni coin, in candele (non in ore di calendario); la EMA parte dalla
  media semplice delle prime L chiusure (come `src/indicatori.ts`); Donchian e momentum sulle chiusure. Un indicatore
  non ancora calcolabile dà segnale zero.
- **Regime con isteresi**: nessun regime finché non ci sono 7 giorni consecutivi con la stessa etichetta grezza; poi il
  regime cambia solo dopo 7 giorni consecutivi con una stessa etichetta diversa. Il regime confermato è quello usato
  ovunque: rendimento per regime, condizione "BTC in ribasso" del filtro short, blocco degli ingressi del filtro
  ADR-0019 e selettore. Sulla chiusura della candela i vale il regime del giorno in cui la candela chiude. Senza regime:
  il filtro short non entra, il filtro long non è bloccato (come in ADR-0018), il selettore sta in contanti.
- **Segnale**: ogni strategia produce sulla chiusura una posizione desiderata per coin (−1, 0, +1; per l'insieme
  0, −⅓, −⅔, −1), calcolata sulla serie intera e indipendente dai riempimenti. Il motore la esegue all'apertura
  successiva: dimensione = peso × equity del comparto all'apertura / prezzo d'apertura; si ribilancia solo quando il
  peso cambia; costi sul solo scostamento. Il selettore prende la posizione desiderata della strategia del regime.
- **Stop**: riferito al prezzo di riferimento d'ingresso (l'apertura, prima dello slippage), per l'insieme al prezzo
  medio delle unità aperte. Ordine nella candela: gap oltre lo stop all'apertura → stop all'apertura; poi l'ordine
  pendente; poi lo stop sul massimo o sul minimo. Dopo uno stop il ri-ingresso dallo stesso lato è bloccato finché la
  posizione desiderata non torna a zero o cambia segno (un lato opposto non è un rientro).
- **Interesse**: per ogni candela in cui lo short è aperto dopo l'apertura, tasso × unità × apertura × ore trascorse
  dalla candela precedente (più di 1 solo dopo un buco nei dati).
- **Dati**: serie ordinate, senza doppioni, con massimo ≥ apertura, chiusura ≥ minimo > 0, altrimenti si rifiutano; i
  buchi non si riempiono, si riportano (numero, ore, buco più lungo); le coin si allineano sui tempi comuni, il regime
  usa la serie intera di BTC. I file Binance restano gli zip originali, verificati con il CHECKSUM pubblicato da Binance
  e sigillati in `dati-non-toccati/SIGILLO.sha256`; si estraggono in memoria solo durante l'esecuzione sul non toccato.
- **Operazioni**: un'operazione va da posizione zero a posizione zero (un cambio di segno ne chiude una e ne apre
  un'altra); risultato = cassa del comparto dopo l'uscita / cassa prima dell'ingresso − 1. t = media / (deviazione
  standard / √n).
- **Metriche**: maxDD sull'equity alle chiusure orarie; Sharpe giornaliero sui rendimenti fra due 00:00 UTC
  consecutive (nelle tabelle annualizzato ×√365); esposizione = quota di candele con posizione aperta, media sulle coin.
- **Deflated Sharpe** (Bailey e López de Prado, 2014) sullo Sharpe giornaliero non annualizzato:
  DSR = Φ((SR − SR₀)·√(T−1) / √(1 − γ₃·SR + (γ₄−1)/4·SR²)), SR₀ = √V·((1−γ)·Φ⁻¹(1−1/K) + γ·Φ⁻¹(1−1/(K·e))),
  γ = 0,5772. K = 325 (sensibilità K = 13). V = varianza degli Sharpe giornalieri delle 13 prove sugli stessi giorni e
  con lo stesso costo: le 312 precedenti non sono elencate, quindi è un'approssimazione. Per lo short eletto si usano i
  giorni di ribasso del periodo, per il selettore tutti i giorni.
- **Elezione**: a parità di rendimento vince la prima nell'ordine della lista. L'elezione e `congelato.json` li produce
  lo script, non una scelta a mano.
- **sha256 del codice**: sha256 dell'elenco "sha256 percorso" di tutti i file di `script/ric/`, in ordine di nome.
  Lo stesso valore va nel registro, in `congelato.json` e nel lucchetto; il runner del non toccato si rifiuta di partire
  se il codice non coincide con `congelato.json`.
- **Lucchetto**: creato in modo esclusivo (file completo scritto a parte e poi collegato: se esiste già, la creazione
  fallisce). Il runner rifiuta se: il rapporto esiste, completo o a metà (periodo consumato); il lucchetto è
  "completato"; il lucchetto è illeggibile (serve un intervento a mano); il processo che l'ha scritto è ancora vivo; lo
  sha256 dei dati è diverso; lo sha256 del codice è diverso senza un ADR indicato al rilancio; c'è già stata una
  ripresa. Gli sha256 dei dati si controllano prima di scrivere il lucchetto, la lettura dei dati viene dopo.
- **Rapporto del non toccato**: tutte le 13 prove con slippage 0,1% e 0,3%, rendimenti per regime, stress dell'eletto,
  Deflated Sharpe, esito del criterio di credibilità, selettore contro filtro ADR-0019 e buy and hold, controlli sui dati.

## Alternative considerate

- **Continuare sulla verifica 2024–2026** — scartata: è stata guardata quattro volte, non è più indipendente
  (ADR-0019).
- **Aspettare i dati futuri del ciclo anche per lo short** — scartata: lo short non è nel ciclo (Q7) e un ribasso vero
  può richiedere anni.
- **Ottimizzare i parametri dello short su una griglia** — scartata: con 18 mesi di regime in taratura, e pochi di
  ribasso, una griglia trova il caso. Lista fissa di 11 prove.
- **Eleggere sulla verifica, o su taratura e verifica insieme** — scartata: la verifica serve solo come controllo del
  segno.
- **Periodo non toccato da Bybit EU o globale** — impossibile: Bybit EU parte nel 2025, lo spot globale nel luglio
  2021, e quei dati sono già stati usati.
- **Includere SOL nel non toccato** — scartata: su Binance da agosto 2020, il regime a 8.760 candele non sarebbe
  calcolabile per quasi tutto il periodo.

## Conseguenze

- Si costruisce in `~/Progetti/traderAI-ricerca/script/ric/` un motore nuovo con test (`test/`): costi, regimi senza
  lookahead, stop intrabar, esecuzione all'apertura successiva, selettore, registro, lucchetto.
- La ricerca si divide in due incarichi: (a) taratura, verifica, elezione e selettore, poi regola e mappa congelate;
  (b) solo dopo il "procedi" dell'autore, il non toccato una volta. Tra (a) e (b) il codice non cambia.
- Risultati e tabelle vanno in `study/extra-confronto-famiglie-di-strategie.md` ("Quarto giro"); gli sha256 di codice,
  dati sigillati, registro e `congelato.json` in `docs/ricerca/MANIFESTO.sha256`.
- **Limiti** (da riportare con i risultati): ribassi poco numerosi (regime da luglio 2022, in taratura 18 mesi); costo
  del margin EU incerto (tasso variabile, misurato su ETH); campione ridotto (poche operazioni per regime, t instabili);
  regimi riconosciuti in ritardo (media a 200 giorni più isteresi); dati globali USDT più liquidi di EU; non toccato con
  exchange e coppie diversi, solo BTC/ETH; le 312 prove precedenti sono contate ma non elencate, quindi il DSR è
  approssimato; il long (ADR-0019) è già stato guardato più volte, quindi la sua parte nel selettore non è un test
  pulito.
- Ribasso = contanti è un risultato valido. Anche uno short credibile resta fuori dal ciclo operativo finché Q7 non ha
  risposta e un ADR nuovo non lo decide.
- La regola 2 del §2 del DESIGN_DOC va aggiornata con la deroga Binance (fuori dal perimetro del ramo di ricerca).
