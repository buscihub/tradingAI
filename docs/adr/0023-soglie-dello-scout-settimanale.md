# ADR-0023: Soglie dello scout settimanale

- **Data:** 2026-11-18 (bozza); decisione dell'autore del 2026-11-20
- **Stato:** Accettata
- **Task collegato:** §5.1 · 6.1 (e 6.2 per l'uso della candidata)

## Contesto

Il §5 prevede che una volta a settimana uno scout proponga una coin in più da tenere d'occhio, scelta da un filtro
deterministico: le regole decidono, il modello al massimo commenta (ADR-0009). Il task 6.1 chiede turnover 24h, niente
stablecoin né coppie poco liquide, ordinamento per momentum e volume. Mancano i numeri e le regole di dettaglio, e sono
scelte dell'autore (una decisione che la specifica non prende, quindi prima l'ADR e poi il codice).

Vincoli: dati solo da Bybit EU, endpoint pubblici, nessuna chiave (ADR-0007, ADR-0008, ADR-0013); Bybit EU è poco
liquido (BTC/USDC circa 8,3 milioni di USDC al giorno, ETH circa 1,2 milioni); commissione 0,25% per lato (ADR-0013);
al massimo una richiesta al secondo (`config.market.minRequestGapMs`); capitale simulato di circa 120 €, quindi ordini
da poche decine di euro.

**Misura del 2026-11-18** (chiamate pubbliche a `api.bybit.eu`, fatte per scrivere questo ADR; non entrano nel codice):
`instruments-info?category=spot` restituisce 129 strumenti, di cui **108 con quota USDC, tutti `status: "Trading"`**;
`tickers?category=spot` li ha tutti. Coppie USDC per turnover24h minimo: ≥ 5.000 → 54; ≥ 10.000 → 49; ≥ 25.000 → 31;
≥ 50.000 → 19; ≥ 100.000 → 11. Tra le prime 40 per turnover lo spread (ask meno bid, in punti base) va da 1 a 294:
molte coppie sotto i 50.000 USDC hanno spread tra 20 e 150 punti base, cioè un costo di ingresso e uscita che si somma
allo 0,25% per lato. Tra le coppie USDC compare **EURC** (stablecoin in euro), che una regola "solo USD" non
riconoscerebbe. Nessuna USDT, nessuna coppia non in trading al momento della misura.

I nomi degli endpoint e dei campi qui sotto sono quelli osservati nelle risposte reali di quel giorno, non solo ricordati
dalla documentazione: `symbol`, `baseCoin`, `quoteCoin`, `status`, `innovation`, `stTag` in instruments-info;
`lastPrice`, `bid1Price`, `ask1Price`, `price24hPcnt`, `highPrice24h`, `lowPrice24h`, `turnover24h` in tickers, tutti
stringhe. Da riverificare nei test con il finto e una volta a mano prima della Fase 6 (il formato può cambiare).

## Decisione

**L'autore (2026-11-20) accetta tutte le proposte qui sotto, senza modifiche**: universo, esclusioni (lista fissa delle
stablecoin più regola di sicurezza, `stTag`, `innovation`, coin già osservate), turnover24h >= 25.000 USDC, spread <= 50
punti base, momentum7 > 0, punteggio a media dei ranghi con lo spareggio indicato, una candidata più due riserve
informative, esito "nessuna" con il conteggio per stadio. Nessun tetto al rialzo. Sui guasti l'autore decide in modo
diverso dalla bozza (2026-11-20): una coppia con candele giornaliere anomale **si scarta e si conta** (stadio
`dati_candele`); lo scout **si ferma solo** per guasti di rete, limite di frequenza (429), elenco incompleto o paginato. Per ognuna restano sotto il valore e le alternative scartate.

### (a) Universo

Due chiamate pubbliche, con il `get` e il fetch iniettato di `src/mercato.ts` (nessun nuovo modo di parlare con la rete,
e un solo contatore di frequenza condiviso con il resto del programma: scout e mercato nello stesso processo non superano
insieme una richiesta al secondo):

1. `GET /v5/market/instruments-info?category=spot&limit=1000`: elenco degli strumenti. Si tengono quelli con
   `quoteCoin === config.market.quote` (USDC). Oggi 129 strumenti in tutto, quindi una pagina basta; se la risposta
   avesse `nextPageCursor` non vuoto lo scout si ferma con errore invece di decidere su un elenco parziale.
2. `GET /v5/market/tickers?category=spot`: un'unica chiamata, tutti i ticker spot; si uniscono per `symbol`. Una coppia
   senza ticker, o con campi non numerici, viene scartata con motivo "dati mancanti" (non si indovina).

Per l'ordinamento (d), solo per le sopravvissute al filtro, `GET /v5/market/kline?category=spot&symbol=X&interval=D&limit=N`
(candele giornaliere). Le righe arrivano dalla più recente alla più vecchia e la prima è quella in corso: va scartata
(si tengono solo le candele con `apertura + 86400 s <= adesso`, come `closedOnly` per le orarie).

### (b) Esclusioni

Ogni coppia scartata porta con sé il **motivo** (serve al log e al messaggio del 6.2).

1. **Già nel portafoglio:** `baseCoin` in `config.market.coins` (BTC, ETH, SOL). Si legge dalla configurazione, non è
   scritto nello scout.
2. **Non in trading:** `status !== "Trading"`. Dato che i 108 strumenti USDC lo sono tutti, è una sicurezza contro
   sospensioni future. Proposta in più: scartare `stTag === "1"` (coppia con etichetta di rischio) e `innovation === "1"`
   (zona innovazione, coin nuove e molto volatili). Oggi nessuna coppia USDC ha l'etichetta, quindi non cambia nulla,
   ma una coin appena quotata con quel marchio non entra nel portafoglio senza che l'autore l'abbia scelto.
3. **Stablecoin:** **lista fissa** dei `baseCoin` (USDT, USDC, DAI, FDUSD, USDE, USD1, PYUSD, RLUSD, TUSD, USDP, USDD, FRAX,
   EURC, EURI, EURT) **più una rete di sicurezza a regola**: scartata anche una coppia il cui range 24h
   `(highPrice24h - lowPrice24h) / lastPrice` è sotto l'1%, con `lastPrice` tra 0,90 e 1,15 (dollaro o euro). La lista fissa
   riconosce a prima vista, e ha il pregio di essere leggibile e testabile; la regola prende quelle nuove (EURC è
   comparsa tra le USDC e una regola solo-dollaro l'avrebbe lasciata passare).

### (c) Soglia di liquidità

Turnover 24h (`turnover24h`, già espresso in USDC) minimo, da scegliere tra:

| Valore | Coppie USDC che passano (2026-11-18) | Note |
| --- | --- | --- |
| **25.000 USDC** (proposta) | 31 | Circa 200 volte un ordine da 120 €; esclude i libri sottili (spread 100-300 punti base), lascia coin di fascia media |
| 50.000 USDC | 19 | Più prudente, ma con soli 19 candidati e il mercato in calo il filtro può restare vuoto |
| 10.000 USDC | 49 | Passano anche coppie con spread sopra i 50 punti base: il costo reale supera l'1% a giro |

Con un solo giorno di turnover si rischia un picco isolato; alternativa più robusta ma più costosa: media di 7 candele
giornaliere (`turnover` è la settima colonna della riga kline), che richiede le stesse chiamate già previste per
l'ordinamento. Proposta: usare il turnover 24h dei ticker come filtro (una chiamata sola) e riportare il turnover medio
7 giorni nel messaggio per il solo confronto.

**Spread massimo** (da `bid1Price`, `ask1Price`): `(ask - bid) / media` sotto una soglia. Valori: **50 punti base**
(0,5%, proposta; scarta LIT 71, KOR 294, AERO 149, BILL 121, GROVE 108 e ICNT 50,4), 30 punti base (più stretta, scarta anche MNT, XLM, TRUMP, UNI...), oppure nessuno (si fida del turnover).
È un'istantanea che cambia di minuto in minuto: se decide si registra il valore misurato, e va messo un margine.
Si scarta anche una coppia con `bid` o `ask` pari a zero o con `ask < bid` (stadio `dati_mancanti`). Lo spread si arrotonda a
6 decimali prima del confronto con la soglia: 10,025 meno 9,975 in virgola mobile fa 0,05000000000000071 e una coppia
esattamente a 50 punti base verrebbe scartata per un errore di calcolo. Il bordo è incluso (spread = 50 passa).

### (d) Ordinamento

Sulle coppie sopravvissute:

- **momentum7** = `chiusura(ultima candela giornaliera chiusa) / chiusura(7 candele giornaliere prima) - 1`, da candele
  `interval=D`, `limit=40` (tolta quella in corso, ne servono almeno 8 per il calcolo). Con meno di **30 candele
  giornaliere** chiuse la coppia è "storia troppo breve": le quotazioni nuove hanno rialzi a tre cifre che non dicono
  niente. Costo: una richiesta a candidata, a un secondo di distanza, quindi circa 30
  secondi con 31 candidate: accettabile una volta a settimana.
- **volume** = `turnover24h` dai ticker (in USDC, confrontabile tra coppie, a differenza di `volume24h` che è in unità
  della coin).
- **Punteggio** = media dei due piazzamenti (1 = migliore): `(rango_momentum7 + rango_turnover) / 2`, il più basso vince.
  Il rango evita di sommare grandezze incomparabili (percentuali e USDC) e non è dominato dai valori estremi. Valori
  uguali hanno lo stesso rango, **di gara** (1, 1, 3, non 1, 1, 2), e lo spareggio sotto scioglie i pareggi di punteggio.
- **Spareggio deterministico**, in quest'ordine: punteggio più basso; poi turnover24h più alto; poi momentum7 più alto;
  infine `symbol` in ordine alfabetico. I momentum si arrotondano a 4 decimali prima di confrontarli, per non far decidere
  l'ultima cifra di un numero in virgola mobile. Stessi dati → stessa candidata, sempre (serve ai test e alla difesa
  del filtro come "regole che decidono").

Alternative sull'indicatore:

- **momentum solo da `price24hPcnt`** (nessuna chiamata in più, uno strumento solo): un giorno è rumore e premia i picchi
  (oggi ICNT +43% in 24 ore) che di solito rientrano; adatto solo se si vuole zero chiamate in più. Scartato come proposta.
- **momentum a 30 giorni**: più stabile, ma lontano dal ritmo della strategia (candele da 1 ora, posizioni di giorni).
- **solo momentum, senza volume**: sceglie le più speculative; il volume lo tiene vincolato alla liquidità, già garantita
  dalla soglia di (c).
- **peso 2:1 per il momentum**: complica senza una misura che lo giustifichi (si può rivalutare dopo qualche settimana).

Due sottoscelte aperte: (i) **richiedere momentum7 > 0**? Oggi quasi tutte le coppie sono in calo a 24 ore; una candidata
in calo è comunque "la migliore" ma non è un buon candidato. Proposta: sì, richiesto > 0, altrimenti vedi (e). (ii) **tetto
al rialzo** (es. escludere momentum7 > +100%)? Proposta: no, ma il valore va nel messaggio perché l'autore giudichi.

### (e) Nessuna coppia passa, e quante candidate

- **Una sola candidata a settimana** (come nel §5), più le **due successive** nel log e nel messaggio come riserve
  informative (non entrano nel simulato). Alternativa: una e basta; alternativa: le prime tre da scegliere a mano,
  che però sposta la scelta sull'autore e svuota il filtro deterministico.
- **Se nessuna passa** (filtro vuoto, tutte con momentum ≤ 0): **nessuna candidata**, esito `nessuna` salvato con il motivo
  (quante coppie sono cadute a ogni stadio) e messaggio Telegram "nessuna candidata questa settimana". Alternative:
  rilassare le soglie in automatico (scartata: rende il risultato dipendente da numeri che l'autore non ha scelto);
  riproporre la candidata della settimana prima (scartata: la tiene in osservazione senza una ragione nuova).
- **Guasti**: lo scout **si ferma** (errore con messaggio, nessuna candidata) per rete o timeout, HTTP 429 o codice 10006,
  risposta non leggibile o HTTP 5xx, elenco strumenti o ticker assente, duplicato o su più pagine (`nextPageCursor`): non
  decide su metà dei dati. **Non si ferma**, e scarta la coppia contandola, per: ticker mancante o con campi non
  utilizzabili (`dati_mancanti`); candele giornaliere malformate, lista assente, giorno doppio, giorno mancante nella
  finestra del momentum o errore dell'exchange su quella sola coppia con risposta 200 (`dati_candele`).
- **Stadi del conteggio** (nell'ordine in cui si controllano): `gia_nel_portafoglio`, `gia_osservata`, `non_in_trading`,
  `etichetta_rischio`, `stablecoin`, `dati_mancanti`, `turnover_basso`, `spread_largo`, `dati_candele`, `storia_breve`,
  `momentum_non_positivo`. Una coppia cade nel primo stadio che la scarta, quindi la somma degli stadi più le candidate
  è l'universo USDC.
- **Coin già osservate**: una coin già scelta nelle settimane precedenti viene scartata ("già osservata"), altrimenti il
  filtro riproporrebbe ogni settimana la stessa. Quante coin tenere in osservazione insieme e per quanto tempo si decide
  nel 6.2 (il budget è fuori dallo scout: ADR-0009).
- **Quando gira**: una volta a settimana, di lunedì dopo la chiusura della candela giornaliera (00:00 UTC), così
  "ultima candela chiusa" è sempre la domenica; l'orario preciso si fissa nel 6.2.

## Alternative considerate

- **Lista fissa di coin scelta a mano dall'autore** — scartata: è l'opposto di uno scout; non scopre niente.
- **Universo dal mercato globale (`api.bybit.com`)** — scartata: coppie, volumi e liquidità non sono quelli che
  l'autore incontra (ADR-0013, ADR-0018 vale solo per la ricerca).
- **Universo anche con quota EUR** — scartata: il simulato lavora in USDC (ADR-0007, Q2) e i confronti sarebbero in due valute.
- **Modello che sceglie la candidata** — scartata: le regole decidono, il modello commenta (ADR-0009).
- **Soglie lasciate nel codice senza ADR** — scartata: sono scelte che cambiano il risultato del laboratorio (regola del
  progetto: prima la decisione, poi il codice). I valori vanno in `src/config.ts`.

## Conseguenze

- Due chiamate pubbliche per tutto l'universo più una richiesta di candele per ogni coppia sopravvissuta al filtro, a un
  secondo di distanza una dall'altra; nessuna chiave. Tutti i test usano fetch iniettato con risposte finte (formato osservato il 2026-11-18).
- Le soglie (turnover, spread, finestra del momentum, storia minima, riserve, lista stablecoin) stanno in `src/config.ts`,
  non nello scout.
- Su un mercato piccolo e in calo come Bybit EU l'esito "nessuna candidata" può essere frequente: è una risposta valida,
  da mostrare, non un guasto.
- Resta aperto per il 6.2: cosa significa "osservata" (limiti, assenza di budget), come si salva la candidata e il formato
  del messaggio Telegram con il motivo.
- Le soglie si riesaminano dopo qualche settimana di esiti veri; se cambiano si scrive un nuovo ADR che sostituisce
  questo.
