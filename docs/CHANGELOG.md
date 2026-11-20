# Changelog — traderAI

Diario di cosa è stato fatto, in ordine cronologico (più recente in cima). **Non spiega il perché** delle scelte
tecniche — quello sta negli ADR (`docs/adr/`) — registra **cosa è cambiato e quando**.

Una voce per task chiuso (§5.1 di `DESIGN_DOC.md`): data, task, cosa è cambiato.

---

## Fase 3 · Portafoglio e verdetto

### 2026-11-18 — Task 3.0d: filtro di regime nel file della strategia e nel valutatore

- `config/strategia.json` passa al filtro di ADR-0019: ingresso `sopraEma` (EMA 720, margine 2%, regime BTC su 4.800/8.760 candele), stop 15%, uscita sotto la EMA 720 con margine 2%, presa di profitto e uscita a tempo a `null`. Nuovo `config/strategia-partenza.json` con la strategia di partenza (RSI, incrocio, volume, 6%/8%/48 ore).
- `src/strategia.ts`: ingresso a varianti scelte dal campo `tipo`; uscite tutte obbligatorie ma annullabili (`null`), campo assente = errore. Minimi `marginePct` ≥ 0,1 e `stopPct` ≥ 1; due limiti per i periodi (500 per gli indicatori della strategia di partenza, 20.000 per regime ed EMA); chiave ripetuta nello stesso oggetto del file = errore.
- `src/valutatore.ts`: `valuta` ha un quinto argomento `contesto` con le candele di BTC; nuova funzione pura `regimeBtc`; regime non calcolabile = nessun ingresso. Con posizione aperta, EMA d'uscita non calcolabile = errore che ferma il ciclo. Ordine delle uscite: stop, presa di profitto, sotto la EMA, tempo. Il rientro dopo uno stop (chiusura ancora sopra la EMA) è documentato nel codice.
- `src/misuraIngressi.ts` e `src/cli.ts` (solo `misura-q9`): leggono `config/strategia-partenza.json`. `src/cli.ts` carica `src/secrets.ts` solo senza `--fake`: la sveglia finta e `misura-q9 --fake` girano senza secrets. Script `misura-q9` in `package.json`.
- Test: `test/strategia.test.ts` (45), `test/valutatore.test.ts` (64), `test/misuraIngressi.test.ts` (8); suite intera a 195 test.

### 2026-11-18 — Manutenzione: prenotazione dei task e dei tipi della Fase 3

- `docs/DESIGN_DOC.md`: nuove righe 3.0c, 3.0d e 3.5 nel §5.1 (nessuna spuntata); ADR-0020…0023 prenotati nel §6.
- `src/types.ts`: tipi condivisi `Costi`, `PosizioneSimulata`, `OperazioneChiusa`, `StatoPortafoglio`, `Istantanea`, `Curva`, `NomeBenchmark`, fissati prima dei rami paralleli.
- `src/costi.ts`: `prezzoEseguito`, `acquista`, `vendi`, `costoGiroPct`, `validaCosti`.
- `test/costi.test.ts`: 10 test; suite intera a 142 test.

### 2026-11-17 — Task 3.0b: ricerca su storico Bybit globale

- Eseguita fuori dal repository, in `~/Progetti/traderAI-ricerca/`: nessun file di `src/` o `test/` cambia in questo task.
- Candele orarie BTC/ETH/SOL USDT dello storico globale, cinque famiglie più varianti per il ribasso, doppio costo, regimi, taratura e verifica separate.
- Taratura 12 gennaio 2022 – 31 dicembre 2023, verifica dal 1 gennaio 2024, costi 0,1% e 0,3% di slippage per lato; regimi di mercato da media a 200 giorni su BTC (emendamento ADR-0018). 312 candidati nel terzo giro, scelti sulla sola taratura.
- Esito: nessuna famiglia guadagna in modo affidabile nel ribasso. Il migliore è il filtro EMA 720 con ingressi bloccati nel ribasso: +72,0% in verifica con costo 0,3% (80 operazioni, t 1,69, maxDD 31,6%) contro −1,4% del buy and hold. È il migliore di 312 e la verifica è stata guardata più volte: resta un'ipotesi da verificare su dati futuri (ADR-0019, Fase 4).
- `docs/ricerca/MANIFESTO.sha256` elenca gli hash sha256 di dati e script della ricerca, che restano fuori dal repository.
- ADR-0018 limita lo storico globale alla sola ricerca. Riga Q9 del §7 aggiornata.

### 2026-11-17 — Task 3.0: verifica di Q9 sulle candele vere

- Nuovo `src/storico.ts`: scarico a ritroso di tutto lo storico orario da Bybit EU, salvato su file; `src/mercato.ts` esteso per la paginazione.
- Nuovo `src/misuraIngressi.ts`: conta i "compra" di `valuta` con `config/strategia.json` sullo storico, con rapporto formattato.
- Nuovo comando `bun run misura-q9` in `src/cli.ts` (`--fake` con dati inventati, `--riusa` per lo storico già scaricato). Nessun parametro cambiato.
- Test: `test/storico.test.ts` e `test/misuraIngressi.test.ts`.
- Esito: 0 "compra" sullo storico EU, risposta a Q9 nel §7.

### 2026-11-13 — Manutenzione: scaletta rivista, design con Claude Design

- Fase 5 rinominata "Design e schede" (ADR-0017): nuovo task 5.0 (design system in Claude Design); 5.1 diventa il mockup in Claude Design delle quattro schede, anche da telefono, e dei messaggi Telegram, esportato in un solo file HTML in `docs/design/`; 5.2 fedele al mockup, con i messaggi Telegram allineati. Uscita della fase aggiornata.
- Nuovo task 3.0: verifica di Q9 sulle candele vere di Bybit EU prima del portafoglio, solo misura. Q9 ora blocca il 3.0.
- Nessuna fase rinumerata.

## Fase 2 · Strategia

### 2026-11-13 — Chiusura della Fase 2

- Task 2.1-2.3 spuntati. Criterio d'uscita verificato: stesse candele e stessa configurazione → stesso segnale, dai test di purezza in `test/valutatore.test.ts` (due chiamate identiche, mille chiamate, nessun import di file, rete o orologio). Suite intera: 118 test verdi.
- Rischio noto che passa alla Fase 3: domanda aperta Q9 (§7). Con i parametri di partenza nessun "compra" su circa 81.000 valutazioni su serie casuali; da verificare sui dati veri di Bybit prima del verdetto, senza toccare i parametri prima.
- Documentazione da portfolio riallineata dopo la revisione di fine fase: `README.md`, `docs/come-funziona.md` e `docs/architettura.md` raccontano il laboratorio cripto, con il sistema Alpaca della Fase 0 in sezioni d'archivio; conteggi dei test corretti; limiti cripto e Q9 tra i limiti noti. ADR-0016: refuso e una riga sull'unità di `tempoIngresso`, da validare nel portafoglio (3.1).
- Fase corrente: 3 · Portafoglio e verdetto.

### 2026-11-13 — Task 2.3: valutatore

- Nuovo modulo `src/valutatore.ts`: `valuta(mercato, candele, posizione, strategia)` pura, restituisce un `Segnale` (compra/vendi, prezzo, motivo in italiano, condizioni misurate) o `null`. Tipi esportati `PosizioneAperta`, `Condizione`, `Segnale`, e `fmt` per i numeri all'italiana.
- Ingresso: RSI sotto soglia, media breve che incrocia sopra la lunga sull'ultima candela e rapporto di volume sufficiente, tutte e tre insieme; un indicatore incalcolabile dà `null`.
- Uscita sulla chiusura, in ordine stop, presa di profitto, tempo (candele trascorse dall'ingresso); il motivo riporta anche il netto stimato dopo i costi. Il movimento si arrotonda a 6 decimali prima del confronto, così una chiusura esattamente alla soglia fa scattare lo stop. Una posizione su un altro mercato o con prezzo d'ingresso non valido lancia un errore; una chiusura non valida dà `null` e si aspetta la candela successiva.
- 33 test in `test/valutatore.test.ts`, compresi i casi alle soglie esatte. `rapportoVolume` in `src/indicatori.ts` accetta `readonly Candle[]`. Non ancora collegato al ciclo.
- ADR-0016 (valutatore sulla chiusura, costi nel portafoglio).

### 2026-11-13 — Task 2.2: configurazione della strategia

- Nuovo `config/strategia.json` con i parametri: ingresso (RSI periodo 14 sotto 32, medie EMA 9/21, volume periodo 6 con rapporto 1,25), uscita (profitto +8%, stop 6% come distanza positiva, massimo 48 candele), rischio (quota 33%, massimo 3 posizioni, perdita giornaliera massima 3%), costi (commissione 0,25% per lato, slippage 0,10%). Percentuali in punti percentuali.
- Nuovo modulo `src/strategia.ts`: tipo `Strategia`, `parseStrategia` (pura, validazione a mano, gli errori nominano il campo), `caricaStrategia` (rilegge il file a ogni chiamata), `ErroreStrategia`. In `src/config.ts` aggiunto `strategiaFile`.
- 24 test in `test/strategia.test.ts`. Percorso del file assoluto (la sveglia può partire da un'altra cartella); quota × posizioni non oltre il 100% del capitale. Non ancora usata dal valutatore (2.3) né dal ciclo.
- ADR-0015 (strategia in un file).

### 2026-11-01 — Task 2.1: indicatori

- Nuovo modulo `src/indicatori.ts`, funzioni pure sulle candele chiuse: `sma`/`smaSerie`, `ema`/`emaSerie` (seme = media semplice dei primi n), `rsi` con smorzamento di Wilder, `rapportoVolume` (ultima candela esclusa dalla media), `incrocio` ("su", "giu" o null).
- Dati insufficienti o non finiti: risultato null, mai NaN.
- 22 test in `test/indicatori.test.ts` su serie scritte a mano.
- Verificato a mano contro TradingView: ETH/USDC 30m su Bybit EU (prezzi, EMA 7/14/28, RSI 14 = 35,69) ed ETH/USDC 1h su Bybit globale (prezzi, volumi, EMA 9, RSI 14), uguali al centesimo. Non ancora usato dal valutatore né dalla sveglia.

### 2026-11-01 — Manutenzione: dati da Bybit EU

- `src/config.ts`: `market.baseUrl` da `api.bybit.com` (globale) a `api.bybit.eu`, il mercato del conto dell'autore.
- Nuovo ADR-0013; ADR-0007, regola 2 del §2, task 2.2 (commissione 0,25% per lato) e `docs/architettura.md` allineati.
- Verificato a mano: candela ETH/USDC 30m delle 20:00 UTC, prezzi, EMA 7/14/28 e RSI 14 uguali al grafico di bybit.eu.

### 2026-11-01 — Manutenzione: decisioni di progetto (solo Bybit)

- `docs/DESIGN_DOC.md`: obiettivo riscritto (bot cripto su Bybit, circa 120 €, BTC/ETH/SOL in USDC, guadagni in stablecoin); regole §2 aggiornate (solo Bybit, le regole decidono, tre benchmark, leva massima 2x, chiave senza prelievo, costi sempre dentro).
- Fase 0 archiviata, task 0.8 annullato. Nuove Fasi 6-9 (scout settimanale, verdetto e affinamento, leva simulata, Live su Bybit) con i loro task; task 2.2, 2.3, 3.1, 3.3, 4.1, 4.3, 5.2 precisati.
- Domande Q1-Q4 risposte, Q6 superata; nuove Q7 (leva sul conto Bybit UE) e Q8 (tasse).
- Nuovi ADR-0008 (Bybit unica piattaforma), 0009 (le regole decidono), 0010 (leva moderata), 0011 (tre benchmark); ADR-0007 completato.
- Q5 risposta: dashboard in Bun puro, senza Next.js (ADR-0012). Task 5.1 senza dipendenza da Q5.
- `CLAUDE.md` e `README.md` allineati.

### 2026-11-01 — Manutenzione: metodo officina

- Adottato il plugin officina: `.claude/officina.json`, `docs/DESIGN_DOC.md` (regole §2, fasi §5, task §5.1, ADR §6, domande §7), questo changelog, `scripts/check-task-docs.mjs`.
- Decisioni registrate come ADR-0001…0007 in `docs/adr/`, con `TEMPLATE.md`. Documentazione da portfolio: `README.md`, `docs/come-funziona.md`, `docs/architettura.md`.
- Testo delle guide estratto dai PDF in `docs/guida/`, una parte per file.
- Rimossi `docs/STATO.md` e le automazioni locali sostituite dal plugin (`tappa`, `rompilo`, `documentarista`); resta `verifica`.

---

## Fase 1 · Dati di mercato

### 2026-11-01 — Task 1.1: candele Bybit

- Nuovo modulo `src/mercato.ts`: candele chiuse dagli endpoint pubblici Bybit (`/v5/market/kline`, `/v5/market/tickers`), nessuna chiave, una richiesta al secondo, aggiornamento incrementale su file, errori non fatali.
- Configurazione `market` in `src/config.ts` (quota USDC, candele da un'ora, BTC/ETH/SOL); tipo `Candle` in `src/types.ts`.
- 12 test in `test/mercato.test.ts`. Non ancora collegato alla sveglia.

---

## Fase 0 · Trader ETF

### 2026-10-27 — Task 0.1-0.7: trader per studente

- Contratto (`CONTRATTO.md`), configurazione, gabbia, testimone, lucchetto, giro della sveglia, broker Alpaca paper e finto, cervello `claude -p` e finto, Telegram, pagina di stato, demo 1-5, Dockerfile.
- 27 test in `test/trader.test.ts`, compresi i dieci del contratto e i sei guasti del rompilo.
- Mai provato con Alpaca e Telegram veri: resta il task 0.8.
