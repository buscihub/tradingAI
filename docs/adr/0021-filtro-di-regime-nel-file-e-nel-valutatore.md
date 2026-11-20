# ADR-0021: Il filtro di regime nel file della strategia e nel valutatore

- **Data:** 2026-11-18
- **Stato:** Accettata (2026-11-18; i punti 3 e 4 sono scelte dell'autore)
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
- **Due limiti per i periodi.** Gli indicatori della variante `rsiIncrocio` (RSI, medie, volume) restano entro 500
  candele, come prima: un RSI a 1.400 è un errore di battitura. Il regime (`regimeBtc`), `emaPeriodo` e
  `sottoEma.periodo` sono lunghi per costruzione e arrivano a 20.000 candele, un limite che ferma solo gli zeri in più
  (87.600 al posto di 8.760). Che il ciclo tenga abbastanza candele è compito di chi chiama (vedi Conseguenze).
- **Minimi in punti percentuali**, così un valore scritto come frazione è un errore di validazione: margini
  (`marginePct` in ingresso e in `sottoEma`) tra 0,1 e 50 (0,02 per dire 2% si ferma); stop tra 1 e 99 (0,15 per dire
  15% si ferma). `emaPeriodo` e `sottoEma.periodo` interi da 2, `regimeBtc.mediaPeriodo` intero da 2,
  `regimeBtc.variazionePeriodo` intero da 1.
- **Chiavi ripetute.** `caricaStrategia` controlla il testo del file prima di validarlo: una chiave ripetuta nello
  stesso oggetto (`"stopPct": 6, … "stopPct": 60`, che `JSON.parse` risolverebbe tenendo l'ultima in silenzio) è un
  errore che nomina la chiave. Il controllo è scritto a mano (regola 9); chiavi uguali in oggetti diversi vanno bene.
- Nessun vincolo fra il periodo della EMA d'ingresso e quello dell'uscita: sono due campi indipendenti, così l'uscita
  sotto la EMA si può usare anche con la variante `rsiIncrocio`.

Le soglie, come in ADR-0016, si confrontano sul movimento in percentuale arrotondato a 6 decimali:
`distanza = (chiusura / ema − 1) · 100`; entra se `distanza ≥ marginePct`, esce se `distanza ≤ −marginePct` ("almeno il
2%" di ADR-0019; la ricerca usava `>` e `<`, differenza solo sul valore esatto della soglia). Ordine delle uscite:
stop → presa di profitto → sotto la EMA → tempo, saltando quelle a `null`.

L'ingresso `sopraEma` guarda un **livello**, non un incrocio: dopo uno stop, se la chiusura è ancora almeno il 2% sopra
la EMA, la candela successiva rientra. È il comportamento della ricerca e di ADR-0019 (la regola d'ingresso è "chiusura
sopra la EMA del margine"), non una svista; un periodo di attesa dopo lo stop sarebbe una regola nuova da provare.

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
  con la regola di ADR-0018 (disuguaglianze strette; i pareggi sono "laterale"). Il regime confronta i valori
  arrotondati a 6 decimali, come le soglie del valutatore: una distanza dalla media sotto il milionesimo di punto vale
  zero, quindi "laterale". La media a 4.800 si calcola solo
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
  laterale: 3,1% sopra la media a 4.800, -4,2% in 8.760 candele"; "sulla media" quando la distanza stampata è zero).
- La EMA 720 della coin si calcola con `emaSerie` sulle candele ricevute. Con meno di 720 candele l'ingresso dà null
  (come per ogni indicatore incalcolabile). **In uscita, con una posizione aperta e `sottoEma` nel file, una EMA non
  calcolabile è un errore**: un null terrebbe la posizione senza la sua uscita principale e il ciclo non se ne
  accorgerebbe; meglio fermarsi e dirlo, anche se lo stop scatterebbe. Per una EMA stabile servono comunque diverse
  volte il periodo: la serie parte dalla media semplice delle prime candele ricevute, e quel seme pesa ancora circa il
  13,5% dopo un altro periodo. Il ciclo ne passa almeno 8.761, quante ne vuole il regime.

### 3. Regime non calcolabile: gli ingressi si bloccano (scelta dell'autore)

Quando le candele di BTC sono meno di 8.761 (storico EU prima di agosto 2026, ciclo con una finestra troppo corta,
ripartenza da zero dopo una lunga pausa di `updateCandles`) il regime non esiste e **`valuta` non dà ingressi**
(null, come per ogni indicatore incalcolabile). Nessun campo nel file: il comportamento è uno solo.

Perché: mai un ingresso senza la condizione che ADR-0019 considera essenziale; una finestra sbagliata nel ciclo (oggi
`maxCandles` è 500) si vede subito, perché la strategia non entra mai, invece di perdere il filtro in silenzio; e con
la EMA calcolata su almeno 8.761 candele il seme iniziale non pesa più. Il prezzo: sullo storico EU la curva del task
3.5 ha ingressi solo da agosto 2026, circa tre mesi e poche operazioni. Le uscite non dipendono dal regime e
funzionano sempre.

Alternative scartate:

- **Non bloccare** (il filtro si spegne e il motivo dice "regime non calcolabile") — è quello che faceva la ricerca
  (`gateEntry` bloccava solo le ore in "ribasso") e la curva del 3.5 coprirebbe tutto lo storico EU; ma il primo anno
  di EU è in discesa (ADR-0018) e lì la strategia girerebbe senza il blocco che la protegge, un errore di
  configurazione del ciclo spegnerebbe il filtro per sempre senza che nessuno se ne accorga, e con poche candele la EMA
  720 si allontana da quella della ricerca (con 720 candele è la media semplice, con 1.440 il seme pesa ancora circa il
  13,5%).
- **Campo nel file** (`regimeBtc.seNonCalcolabile: "blocca" | "consenti"`) — dichiara la scelta e permetterebbe al 3.5
  di tracciare due curve, ma è un campo in più da validare per un comportamento che l'autore vuole unico.
- **Riempire il buco con lo storico globale** — ADR-0018 vieta che entri nel ciclo operativo; servirebbe una deroga.
- **Regime ridotto alla sola media a 4.800** quando mancano le 8.760 — inventa una regola che la ricerca non ha
  provato.

### 4. `config/strategia.json` passa subito al filtro (scelta dell'autore)

`config/strategia.json` contiene da subito il filtro di ADR-0019 (il primo esempio del punto 1). La strategia di
partenza, nella forma nuova e con gli stessi numeri, si conserva in **`config/strategia-partenza.json`**: la legge il
comando `misura-q9` (`misuraIngressi`), così il numero di Q9 resta riproducibile. `misuraIngressi` accetta solo la
variante `rsiIncrocio`, perché misura quella; con un'altra variante lancia un errore.

Perché: il file della strategia dice quello che il progetto ha scelto (ADR-0019), e il task 3.5 lo legge
direttamente. Il ciclo con `maxCandles` 500 non potrebbe comunque eseguirla, ma il ciclo arriva con la Fase 4.

Alternativa scartata:

- **Tenere la strategia di partenza fino alla Fase 4**, con il filtro solo nei test — nessun file fuori da strategia e
  valutatore sarebbe cambiato, ma per settimane il file avrebbe descritto una strategia che non entra mai (Q9).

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
- **EMA d'uscita non calcolabile → si valuta solo lo stop** — la posizione resterebbe aperta senza l'uscita che la
  strategia usa davvero (lo stop al 15% è una rete di sicurezza), e una finestra troppo corta nel ciclo passerebbe
  inosservata; scartata a favore dell'errore.
- **Un solo limite largo (20.000) per tutti i periodi** — più semplice, ma lascerebbe passare un RSI a 1.400 scritto
  per sbaglio; scartato a favore di due limiti.
- **Minimi a zero per margini e stop** — un margine 0 sarebbe lecito, ma un 0,02 scritto come frazione (per dire 2%)
  passerebbe come 0,02%; scartati a favore di minimi in punti (0,1 e 1).
- **Accettare le chiavi ripetute** (comportamento di `JSON.parse`) — lo stop vero sarebbe un numero che l'autore non
  vede nel punto in cui guarda; scartato.
- **Un campo di riscaldamento della EMA nel file** (minimo di candele oltre il periodo) — risolve un problema che il
  punto 3 risolve già: senza regime non si entra, e con almeno 8.761 candele il seme è irrilevante; rimandata.

## Conseguenze

- `parseStrategia`, il tipo `Strategia` e `valuta` cambiano; `Segnale`, `PosizioneAperta`, `rischio` e `costi` no.
  Le chiamate esistenti a `valuta` con quattro argomenti restano valide per le strategie senza regime.
- Fuori da strategia e valutatore cambiano solo: `src/misuraIngressi.ts` (accetta solo la variante `rsiIncrocio`),
  il suo test (oggetto di prova nella forma nuova, file `config/strategia-partenza.json`) e in `src/cli.ts` il percorso
  del file letto da `misura-q9`.
- **Il ciclo (task 4.1) deve tenere almeno 8.761 candele per coin**, BTC compreso: con meno il regime non è
  calcolabile e il filtro non entra mai (punto 3). Oggi `config.market.maxCandles` è 500 e `updateCandles` scarica al
  più 1.000 candele per richiesta e riparte da zero dopo una lunga pausa: va sistemato nel 4.1.
- **Il regime su Bybit EU si calcola su BTC/USDC**, non su BTC/USDT del globale come nella ricerca: sulle stesse ore
  le due serie possono dare regimi diversi vicino alle soglie.
- Il costo per chiamata cresce da poche centinaia a circa 13.000 operazioni (EMA su 8.761 chiusure più una media a
  4.800); per la curva del 3.5 (circa 11.000 candele × 3 coin) restano pochi secondi.
- Le candele si contano, non le ore: se lo storico EU ha buchi (`trovaBuchi` in `storico.ts`), 8.760 candele coprono
  un po' più di un anno. È la stessa convenzione della ricerca.
- Sullo storico EU il filtro entra solo da agosto 2026 (punto 3): la curva del 3.5 avrà poche operazioni.
- Restano aperti il criterio della Fase 7 da rivedere (ADR-0019) e quale prezzo d'ingresso entra nello stop del 15%
  (ADR-0022, task 3.1).
