# ADR-0018: Storico lungo da Bybit globale, solo per la ricerca

- **Data:** 2026-11-17
- **Stato:** Accettata
- **Task collegato:** §5.1 · 3.0, 3.0b (risposta a Q9)

## Contesto

Il task 3.0 ha misurato che la strategia di `config/strategia.json` non dà mai "compra" sullo storico Bybit EU
(BTC/ETH/SOL, 1h, da agosto 2025). Il confronto di 12 famiglie, con taratura su una metà e verifica sull'altra, non
trova niente che batta in modo convincente i contanti: le migliori (filtro di regime +14,6%, rotazione +13,9%) hanno t
sotto 1. Il limite principale è che entrambe le metà dello storico sono in discesa, quindi non si distingue una strategia
buona da una che sta solo fuori dal mercato. Bybit EU ha meno di 17 mesi di storia; il globale arriva al 2021 e copre
anche mercati in salita. ADR-0013 impone `api.bybit.eu` per candele e prezzi.

## Decisione

Per la **sola ricerca** (scegliere la famiglia di strategia e tararne i parametri) si può usare lo storico di Bybit
globale (`api.bybit.com`, coppie USDT, da luglio 2021 per BTC ed ETH e da ottobre 2021 per SOL). Segnali, portafoglio simulato, schede e ordini restano su Bybit EU
(ADR-0013): lo storico globale non entra mai nel ciclo operativo.

## Alternative considerate

- **B. Scegliere ora una famiglia sui soli dati EU** e lasciare il verdetto ai dati futuri — scartata: la scelta sarebbe
  fatta su 17 mesi tutti in discesa, e il verdetto della Fase 7 arriverebbe mesi dopo senza sapere se l'idea regge in un
  mercato in salita.
- **Aspettare che Bybit EU accumuli storia** — scartata: servono anni, e il progetto non può restare fermo.
- **Passare ai dati globali anche per il ciclo operativo** — scartata: è l'alternativa già rifiutata in ADR-0013 (libro
  ordini, volumi e prezzi di ingresso diversi da quelli che l'autore incontra).

## Conseguenze

- Il confronto delle famiglie si rifà su più anni e più regimi. I numeri assoluti (rendimento, costi, slippage) **non**
  si trasferiscono a Bybit EU: USDT contro USDC, liquidità molto maggiore, volumi diversi. Servono solo a ordinare le
  famiglie e a scartare quelle che non funzionano.
- Il globale è molto più liquido di Bybit EU (ADR-0013: stessa candela ETH/USDC con 364 ETH contro 2 ETH di volume), quindi
  lì lo slippage è più basso e i costi sottostimano quelli veri. Ogni confronto sul globale si fa **anche con slippage
  0,3% per lato** (oltre allo 0,1% di riferimento), con la commissione dello 0,25% invariata. Una famiglia entra fra le
  candidate solo se resta in positivo con lo slippage alto; altrimenti il vantaggio è troppo piccolo per reggere su EU.
  Lo 0,3% è una stima prudente, da sostituire con il valore misurato dall'esecuzione vera (Fase 9).
- **Regimi di mercato, definiti prima di vedere i risultati.** Lo storico globale si divide in regimi con una regola
  oggettiva, calcolata sulla candela oraria di BTC/USDT: rialzo se il prezzo chiude sopra la media semplice a 4.800
  candele (200 giorni) e la variazione sulle ultime 8.760 candele (12 mesi) è positiva; ribasso se chiude sotto la stessa
  media e la variazione è negativa; laterale negli altri casi. La regola a 200 settimane è stata scartata: con dati da
  luglio 2021 non è calcolabile prima di marzo 2025. Le candele senza regime (prima di luglio 2022) non generano segnali
  di regime.
- **Divisione dei periodi, fissata prima del test.** Taratura dal 12 gennaio 2022 al 31 dicembre 2023; verifica dal 1
  gennaio 2024 a fine dati, una sola volta.
- **Ogni famiglia si valuta per regime**, non solo sull'intero periodo. Una famiglia è candidata se regge (rendimento
  positivo con slippage 0,3%) in almeno due regimi su tre, e il risultato in ribasso non deve essere il solo a sostenerla.
- **Taratura e verifica anche dentro lo storico lungo**: taratura su una parte, verifica su un'altra mai usata per la
  scelta.
- Le candele globali vanno tenute separate da quelle EU (cartella e nome distinti) per non mescolarle: ADR-0013 chiedeva
  già di riscaricare quelle prese dal globale per errore.
- La scelta finale della famiglia va confermata sui dati EU (verdetto Fase 4 e Fase 7); lo storico globale non sostituisce
  quel verdetto.
- Resta il rischio di sovra-adattamento: le famiglie vanno confrontate con taratura e verifica su periodi separati, e
  la combinazione scelta non si ritocca dopo aver visto la verifica.
- **Il protocollo non è stato rispettato fino in fondo.** La verifica del 2024–2026 è stata guardata più volte mentre
  si provavano varianti (regime, contanti nel ribasso, uscita al cambio di regime, 312 candidati), non una sola volta
  come richiesto. Il vincitore è quindi il migliore di molti e i suoi numeri sono ottimistici. Solo dati nuovi, mai
  visti, possono essere una prova (ADR-0019, Fase 4).
- Dati e script della ricerca restano fuori dal repository (`~/Progetti/traderAI-ricerca/`); i loro sha256 sono in
  `docs/ricerca/MANIFESTO.sha256`, così si può controllare che i numeri citati vengano proprio da quei file.
- Q9 è risposta (la strategia di partenza non entra mai). La famiglia da mettere alla prova è nell'ADR-0019; per
  eseguirla vanno estesi `config/strategia.json` e il valutatore.
