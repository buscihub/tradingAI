# ADR-0021: Il filtro di regime nel file della strategia e nel valutatore

- **Data:** 2026-11-18
- **Stato:** Proposta (i punti 3 e 4 della decisione sono scelte dell'autore, ancora aperte)
- **Task collegato:** §5.1 · 3.0d

## Contesto

ADR-0019 sceglie come ipotesi per la Fase 4 un filtro di regime: per ogni coin, su candele orarie chiuse, entra se la
chiusura è almeno il 2% sopra la EMA 720 e il regime di BTC non è "ribasso" (ADR-0018: chiusura sotto la media semplice
a 4.800 candele e variazione negativa sulle ultime 8.760); esce se la chiusura è almeno il 2% sotto la EMA 720 o se
perde il 15% dall'ingresso; niente presa di profitto né uscita a tempo. Oggi `config/strategia.json` (ADR-0015) e
`valuta` (ADR-0016) sanno esprimere solo RSI, incrocio di medie e volume, con le tre uscite tutte obbligatorie, e
`valuta` vede le candele di una sola coin. La strategia di partenza deve restare esprimibile: è quella misurata nel
task 3.0 (Q9) e il suo numero deve restare riproducibile.

Vincoli: ADR-0015 (nessun valore di default, un campo sbagliato ferma il ciclo, campi in più ignorati), ADR-0016
(valutatore puro, chi chiama sbaglia → errore, il mercato sbaglia → null), regola 12 (solo candele chiuse), e il
perimetro del task: i tipi `Segnale` e `PosizioneAperta` e le sezioni `rischio` e `costi` non cambiano.

Un fatto della ricerca pesa sulle scelte: lo storico Bybit EU parte da agosto 2025, quindi su EU il regime (che vuole
8.761 candele di BTC) è calcolabile solo da agosto 2026 in poi. Nella ricerca (`lab-global4.ts`, `gateEntry`) le ore
senza regime **non** bloccavano gli ingressi; nella verifica 2024–2026, però, il regime era sempre definito.

## Decisione

### 1. Forma del file

L'ingresso diventa a **varianti**, scelte da un campo `tipo` obbligatorio. Le uscite hanno tutte un campo
**obbligatorio ma annullabile**: `null` vuol dire "questa uscita non c'è", un campo assente è un errore. Il blocco di
regime è un campo dell'ingresso, valido per entrambe le varianti, anch'esso obbligatorio e annullabile.

Il filtro di ADR-0019:

```json
{
  "ingresso": {
    "tipo": "sopraEma",
    "emaPeriodo": 720,
    "marginePct": 2,
    "regimeBtc": { "mediaPeriodo": 4800, "variazionePeriodo": 8760 }
  },
  "uscita": {
    "stopPct": 15,
    "presaProfittoPct": null,
    "maxCandele": null,
    "sottoEma": { "periodo": 720, "marginePct": 2 }
  },
  "rischio": { "quotaCapitalePct": 33, "maxPosizioni": 3, "perditaMaxGiornalieraPct": 3 },
  "costi": { "commissionePct": 0.25, "slippagePct": 0.1 }
}
```

La strategia di partenza, con gli stessi numeri di oggi:

```json
"ingresso": {
  "tipo": "rsiIncrocio",
  "rsi": { "periodo": 14, "sotto": 32 },
  "medie": { "tipo": "ema", "breve": 9, "lunga": 21 },
  "volume": { "periodo": 6, "minimoRapporto": 1.25 },
  "regimeBtc": null
},
"uscita": { "stopPct": 6, "presaProfittoPct": 8, "maxCandele": 48, "sottoEma": null }
```

Il tipo `Strategia` diventa un'unione discriminata su `ingresso.tipo`
(`{ tipo: "rsiIncrocio"; rsi; medie; volume; regimeBtc }` oppure `{ tipo: "sopraEma"; emaPeriodo; marginePct; regimeBtc }`,
con `regimeBtc: { mediaPeriodo; variazionePeriodo } | null`); `uscita` diventa
`{ stopPct: number; presaProfittoPct: number | null; maxCandele: number | null; sottoEma: { periodo; marginePct } | null }`.

**Validazione** (`parseStrategia`, stessi principi di ADR-0015):

- `ingresso.tipo` deve essere `"rsiIncrocio"` o `"sopraEma"`; un tipo assente o diverso è un errore che lo nomina.
  Si validano solo i campi della variante scelta; quelli dell'altra variante, se presenti, si ignorano.
- `uscita.stopPct` resta un numero obbligatorio (regola 8: lo stop non si spegne). Gli altri campi d'uscita e
  `ingresso.regimeBtc` devono esserci: un numero (o un oggetto) valido, oppure `null`.
- **Limite dei periodi:** `periodoMax` passa da 500 a 20.000 candele. Il legame con `maxCandles` del mercato (500)
  si rompe: il limite resta un controllo contro gli errori di battitura (un 87.600 al posto di 8.760), mentre che il
  ciclo tenga abbastanza candele è compito di chi chiama (vedi Conseguenze).
- Margini (`marginePct` in ingresso e in `sottoEma`) tra 0 e 50; `emaPeriodo` e `sottoEma.periodo` interi tra 2 e
  `periodoMax`; `regimeBtc.mediaPeriodo` intero tra 2 e `periodoMax`, `regimeBtc.variazionePeriodo` intero tra 1 e
  `periodoMax`. Lo stop resta tra 0,01 e 99.
- Nessun vincolo fra il periodo della EMA d'ingresso e quello dell'uscita: sono due campi indipendenti, così l'uscita
  sotto la EMA si può usare anche con la variante `rsiIncrocio`.

Le soglie, come in ADR-0016, si confrontano sul movimento in percentuale arrotondato a 6 decimali:
`distanza = (chiusura / ema − 1) · 100`; entra se `distanza ≥ marginePct`, esce se `distanza ≤ −marginePct` ("almeno il
2%" di ADR-0019; la ricerca usava `>` e `<`, differenza solo sul valore esatto della soglia). Ordine delle uscite:
stop → presa di profitto → sotto la EMA → tempo, saltando quelle a `null`.

### 2. Come `valuta` riceve le candele di BTC

Un quinto argomento facoltativo:

```ts
export type ContestoMercato = { candeleBtc: readonly Candle[] };

export function valuta(
  mercato: string,
  candele: readonly Candle[],
  posizione: PosizioneAperta | null,
  strategia: Strategia,
  contesto: ContestoMercato | null = null,
): Segnale | null
```

- Il regime si calcola in una funzione pura esportata da `src/valutatore.ts`,
  `regimeBtc(candeleBtc, conf) → { regime: "rialzo" | "laterale" | "ribasso"; distanzaMediaPct; variazionePct } | null`,
  con la regola di ADR-0018 (disuguaglianze strette; i pareggi sono "laterale"). La media a 4.800 si calcola solo
  sull'ultima finestra (`sma(ultime 4.800, 4.800)`), non con `smaSerie` sull'intera serie, che costerebbe n·4.800.
  La variazione è `chiusura[t] / chiusura[t − 8.760] − 1`: servono 8.761 candele, contate come candele e non come
  ore, come nella ricerca.
- Il regime conta **solo per l'ingresso**. Le uscite non lo leggono, quindi una posizione aperta si valuta anche senza
  contesto: le posizioni aperte nel ribasso escono con la regola sotto la EMA (ADR-0019).
- Strategia con `regimeBtc` non nullo, nessuna posizione, `contesto` assente → **errore** (chi chiama sbaglia,
  ADR-0016): un null terrebbe la strategia ferma senza dire perché.
- L'ultima candela di BTC deve avere lo stesso `time` dell'ultima candela della coin; se no `valuta` dà **null**
  sull'ingresso (dato di mercato in ritardo, si aspetta la candela successiva). Per BTC stesso chi chiama passa lo
  stesso array due volte.
- Nel segnale il regime compare con le `Condizione` esistenti, senza cambiare il tipo: `btcDistanzaMediaPct` e
  `btcVariazionePct` informative (`soglia` e `ok` null), più `regimeBtc` decisiva con `valore` 1/0/−1
  (rialzo/laterale/ribasso), `soglia` −1, `ok = valore !== −1`. Il motivo lo scrive per esteso ("regime di BTC
  laterale: 3,1% sopra la media a 4.800, −4,2% in 8.760 candele").
- La EMA 720 della coin si calcola con `emaSerie` sulle candele ricevute: con meno di 720 candele l'ingresso dà null
  (come oggi per un indicatore incalcolabile); in uscita la sola condizione `sottoEma` non scatta, mentre lo stop
  continua a funzionare.

### 3. Regime non calcolabile — **da decidere dall'autore**

Quando le candele di BTC sono meno di 8.761 (storico EU prima di agosto 2026, ciclo con una finestra troppo corta,
ripartenza da zero dopo una lunga pausa di `updateCandles`) il regime non esiste. Alternative:

- **A. Blocca gli ingressi** (`valuta` dà null, come per ogni indicatore incalcolabile). Pro: mai un ingresso senza la
  condizione che ADR-0019 considera essenziale; una finestra sbagliata nel ciclo (oggi `maxCandles` è 500) si vede
  subito, perché la strategia non entra mai, invece di perdere il filtro in silenzio; con la EMA calcolata su almeno
  8.761 candele il seme iniziale non pesa più. Contro: sullo storico EU la curva del task 3.5 avrebbe ingressi solo
  da agosto 2026, circa tre mesi e poche operazioni.
- **B. Non blocca** (il filtro si spegne, la condizione `regimeBtc` diventa informativa e il motivo dice "regime non
  calcolabile"). Pro: come la ricerca (`gateEntry` bloccava solo le ore con regime "ribasso"); la curva del 3.5 copre
  tutto lo storico EU. Contro: il primo anno di EU è in discesa (ADR-0018) e lì la strategia girerebbe senza il blocco
  che la protegge; un errore di configurazione del ciclo spegnerebbe il filtro per sempre senza che nessuno se ne
  accorga; con poche candele la EMA 720 si allontana da quella della ricerca (con 720 candele è la media semplice,
  con 1.440 il seme pesa ancora circa il 13,5%).
- **C. Campo nel file**, `regimeBtc.seNonCalcolabile: "blocca" | "consenti"`, obbligatorio. Pro: la scelta è
  dichiarata e il 3.5 può tracciare entrambe le curve cambiando una parola. Contro: un campo in più da validare, e
  resta da scegliere il valore del file del ciclo.
- *Scartate:* riempire il buco con lo storico globale (ADR-0018 vieta che entri nel ciclo operativo; servirebbe una
  deroga e un ADR); un regime ridotto con la sola media a 4.800 quando mancano le 8.760 (inventa una regola che la
  ricerca non ha provato).

Proposta di chi scrive, da confermare: **A**, eventualmente con **C** se il 3.5 deve mostrare anche la curva senza
blocco.

### 4. Quale strategia sta in `config/strategia.json` — **da decidere dall'autore**

- **D1. Resta la strategia di partenza fino alla Fase 4** (solo nella nuova forma: `tipo`, campi `null`). Il filtro
  vive nei test come configurazione di prova; il passaggio è un task della Fase 4 (o del 3.5) insieme a `maxCandles`.
  Pro: il comando di misura del 3.0 (`misuraIngressi`) e il suo test, che chiamano `valuta` senza contesto, continuano
  a funzionare e il numero di Q9 resta riproducibile; nessun file fuori dal perimetro cambia comportamento. Contro: per
  qualche settimana il file descrive una strategia che non entra mai.
- **D2. Passa subito al filtro**, e la strategia di partenza si conserva in un file a parte (per esempio
  `config/strategia-partenza.json`) per la misura del 3.0. Pro: il file dice quello che il progetto ha scelto
  (ADR-0019) e il 3.5 lo legge direttamente. Contro: tocca file fuori dal perimetro del 3.0d (`misuraIngressi`, il suo
  test, `cli.ts`, un file di configurazione nuovo), e il ciclo con `maxCandles` 500 non potrebbe comunque eseguirla.

Proposta di chi scrive, da confermare: **D1**.

## Alternative considerate

- **Ingresso senza `tipo`, variante riconosciuta dai campi presenti** (o `tipo` assente = `rsiIncrocio`) — non tocca
  la forma di oggi, ma è un valore di default implicito, quello che ADR-0015 vieta; scartata.
- **Uscite facoltative (campo assente = uscita spenta)** — più corto da scrivere, ma i campi in più si ignorano
  (ADR-0015), quindi un errore di battitura (`"presaProfitoPct"`) spegnerebbe un'uscita in silenzio; con `null`
  obbligatorio lo stesso errore ferma il ciclo; scartata.
- **Uscita sotto la EMA che rimanda alla EMA dell'ingresso** (`"sottoEmaIngressoPct": 2`) — evita di scrivere 720 due
  volte, ma lega l'uscita a una sola variante d'ingresso e la validazione diventa incrociata; scartata.
- **Una sezione `filtri` separata dall'ingresso, o un file nuovo per il filtro** — il blocco di regime agisce solo
  sugli ingressi, quindi sta nell'ingresso; un secondo file divide la strategia in due posti; scartate.
- **Regime già calcolato da chi chiama** (`valuta(..., regime: "ribasso")`) — evita di ripetere il calcolo per tre coin,
  ma i parametri del regime sono nel file della strategia e chi chiama dovrebbe saperli; con il contesto la catena
  candele → segnale resta tutta in `valuta` e il costo (circa 13.000 operazioni per chiamata) è trascurabile; scartata.
- **Tutte le candele di tutti i mercati** (`Record<string, Candle[]>`) — più generale, ma oggi serve solo BTC e una
  mappa sposta su chi chiama la scelta della chiave; rimandata a quando servirà davvero (per esempio ADR-0020).
- **Leggere le candele di BTC dentro `valuta`** — file o rete in una funzione pura, contro ADR-0016; scartata.
- **Un campo di riscaldamento della EMA nel file** (minimo di candele oltre il periodo) — risolve un problema che il
  punto 3A risolve già: con almeno 8.761 candele il seme è irrilevante; rimandata.

## Conseguenze

- `parseStrategia`, il tipo `Strategia` e `valuta` cambiano; `Segnale`, `PosizioneAperta`, `rischio` e `costi` no.
  Le chiamate esistenti a `valuta` con quattro argomenti restano valide per le strategie senza regime.
- **File fuori dal perimetro del 3.0d che vanno toccati comunque:** `src/misuraIngressi.ts` (legge
  `s.ingresso.rsi`, `medie`, `volume`: con l'unione discriminata deve controllare `tipo === "rsiIncrocio"` e rifiutare
  le altre varianti, perché misura solo la strategia di partenza) e `test/misuraIngressi.test.ts` (l'oggetto di prova
  deve avere `tipo` e i campi `null`). Senza queste modifiche il test si rompe e `tsc` segnala errori.
- **Il ciclo (Fase 4) deve tenere almeno 8.761 candele per coin**: oggi `config.market.maxCandles` è 500 e
  `updateCandles` scarica al più 1.000 candele per richiesta e riparte da zero dopo una lunga pausa. Va deciso nel
  task 4.1 (o nel passaggio di `config/strategia.json` al filtro), non qui.
- Il costo per chiamata cresce da poche centinaia a circa 13.000 operazioni (EMA su 8.761 chiusure più una media a
  4.800); per la curva del 3.5 (circa 11.000 candele × 3 coin) restano pochi secondi.
- Il regime si calcola su BTC/USDC di Bybit EU, non su BTC/USDT del globale come nella ricerca: sulle stesse ore le
  due serie possono dare regimi diversi vicino alle soglie.
- Le candele si contano, non le ore: se lo storico EU ha buchi (`trovaBuchi` in `storico.ts`), 8.760 candele coprono
  un po' più di un anno. È la stessa convenzione della ricerca.
- Restano aperti, oltre ai punti 3 e 4: il criterio della Fase 7 da rivedere (ADR-0019) e quale prezzo d'ingresso
  entra nello stop del 15% (ADR-0022, task 3.1).
