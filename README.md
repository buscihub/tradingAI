# traderAI — laboratorio di trading cripto su Bybit

Un banco di prova che risponde a una domanda sola: **la strategia batte il non fare niente?**
Opera su Bybit (BTC, ETH, SOL in USDC, circa 120 €) e prima misura tutto su un portafoglio **simulato**, confrontato con il
buy and hold. Solo con un verdetto positivo si passa a pochi euro veri. Il progetto segue la guida TradingLab (fonte esterna).
Non è consulenza finanziaria.

**Stack**: Bun + TypeScript (zero dipendenze) · dati pubblici di Bybit EU, nessuna chiave · test offline.

**Stato**
- Fase 1 fatta: candele orarie da Bybit (`src/mercato.ts`).
- Fase 2 fatta: indicatori (`src/indicatori.ts`), filtro di regime in `config/strategia.json` letto da `src/strategia.ts` (la strategia di partenza, per `misura-q9`, sta in `config/strategia-partenza.json`),
  valutatore `src/valutatore.ts` che da candele e parametri produce un segnale. Il valutatore **non è ancora collegato
  al ciclo**: arriva con le Fasi 3-4. Prossima: Fase 3, portafoglio simulato e verdetto.
- Piano completo: [DESIGN_DOC §5](docs/DESIGN_DOC.md).

**Si opera solo su Bybit** ([ADR-0008](docs/adr/0008-bybit-unica-piattaforma.md)): il trader ETF su Alpaca (Fase 0) è archiviato,
in fondo a questa pagina.

**Punti tecnici**
- I numeri della strategia stanno in un file riletto a ogni giro, non nel codice ([ADR-0015](docs/adr/0015-strategia-in-un-file.md)):
  si cambiano senza toccare il programma e un valore sbagliato lo ferma con il nome del campo.
- Il valutatore è una funzione pura: stesse candele e stessa configurazione danno sempre lo stesso segnale.
- I costi (commissione e slippage) li applica solo il portafoglio, in un posto solo ([ADR-0016](docs/adr/0016-valutatore-chiusura-costi-nel-portafoglio.md)).
- Le uscite (stop, presa di profitto, tempo) guardano la chiusura della candela, non il massimo e il minimo.
- 195 test offline, senza rete né chiavi.

**Documentazione**: [come funziona](docs/come-funziona.md) (senza codice) · [architettura](docs/architettura.md) ·
[specifica e tabella di marcia](docs/DESIGN_DOC.md) · [decisioni (ADR)](docs/adr/) · [changelog](docs/CHANGELOG.md)

## Provarlo

```sh
bun test                          # tutti i test, offline
bun run once --fake --slot 1540   # sveglia di prova della Fase 0, tutto finto
bun run status --fake             # stato riassunto
bun run misura-q9 --fake          # conteggio dei "compra" della strategia di partenza, dati inventati
```

Non servono chiavi né rete. Per ora il laboratorio cripto si prova con i test: nessun comando lo lancia ancora.

## Limiti che conosco

- **Q9, la strategia di partenza entra mai?** Con i suoi parametri (`config/strategia-partenza.json`) nessun "compra" su circa 81.000 valutazioni su serie casuali:
  quando la EMA 9 incrocia la 21 verso l'alto l'RSI non scende sotto 48,8. Va verificato sui dati veri prima del verdetto;
  i parametri non si toccano prima ([DESIGN_DOC §7](docs/DESIGN_DOC.md)).
- **Slippage 0,10% solo stimato**: viene dal libro sottile di Bybit EU, non è misurato su ordini veri.
- **Nessun backtest ancora**: il confronto con il buy and hold è della Fase 3.
- **Valutatore non collegato al ciclo**: produce segnali, ma nessuno li esegue ancora.
- **Uscite solo sulla chiusura**: il massimo e il minimo della candela arrivano con il task 3.2.
- I test li ha scritti lo stesso modello che ha scritto il codice: non sostituiscono una revisione umana.

---

# Archivio: Fase 0 (trader ETF su Alpaca)

Archiviato, non si sviluppa più ([ADR-0008](docs/adr/0008-bybit-unica-piattaforma.md)). Il codice resta come base da riusare.
Era un trader automatico a soldi finti: 500 $ di partenza, nucleo di ETF diversificati e una piccola parte tattica con stop loss.
Un modello linguistico proponeva gli ordini, una "gabbia" di regole nel codice decideva cosa passava. Specifica: [CONTRATTO.md](CONTRATTO.md).
Ispirato a "Il mio trader in quattro passi" di Giuseppe Castagna.

**Stack**: Claude Code headless come cervello · Alpaca paper API · Telegram · Docker

### Come funziona

4 sveglie al giorno (ora di Roma): 09:00 briefing, 15:40 apertura, 18:30 metà seduta, 21:40 chiusura
(nel weekend solo il briefing). Ogni sveglia parte senza memoria: legge Alpaca (verità sui soldi) e il
testimone `state/baton.json` (verità sulle intenzioni), chiede una decisione a `claude -p`, la fa passare
dalla **gabbia** (regole nel codice, `src/cage.ts`), invia ordini con id deterministico, scrive il testimone
e avvisa su Telegram.

| Regola | Valore (in `src/config.ts`) |
|---|---|
| Nucleo (max 35% per titolo) | VT, VOO, BND, SCHD, GLD |
| Tattica (max 5% per titolo, 15% totale) | QQQ, IWM, TLT |
| Max titoli | 6 · niente short/leva · quote frazionarie · ordine minimo 1 $ |
| Stop loss tattica | −4% dal carico, vende anche se il modello non lo chiede |
| Nucleo | nessuna vendita automatica; allarme ⚠ oltre −10% |
| Capitale / versamento | 500 $ / 150 $ al mese (solo broker finto) |

### Provarlo (senza chiavi)

```sh
bun test
bun run once --fake --slot 1540   # una sveglia di prova, broker e cervello finti
bun run status --fake
bun run demo:1                    # giornata intera · :2 doppio ordine · :3 sveglia interrotta · :4 macchina spenta · :5 gabbia e stop
```

### Metterlo in funzione davvero

1. Alpaca: app.alpaca.markets → Paper Trading → API Keys (e "Reset" a 500 $ se vuoi la cifra bassa).
2. Telegram: @BotFather `/newbot`, scrivi `ciao` al bot, poi `https://api.telegram.org/bot<TOKEN>/getUpdates` per il chat id.
3. `cp secrets.example.ts secrets.ts` e riempi i campi (oppure variabili d'ambiente con gli stessi nomi).
4. `bun run once --slot 1540` (prima sveglia vera) → `bun run schedule` (sempre acceso, pagina di stato su :8787).

Server/Docker: `docker build -t trader .` e `docker run -d -v trader-state:/app/state -v trader-logs:/app/logs -p 8787:8787 -e ALPACA_KEY_ID=… -e ALPACA_SECRET_KEY=… -e TELEGRAM_BOT_TOKEN=… -e TELEGRAM_CHAT_ID=… -e CLAUDE_CODE_OAUTH_TOKEN=… trader` (il token con `claude setup-token`).

### Comandi

`bun install` · `bun test` · `bun run once [--fake] [--slot 1540] [--force]` · `bun run schedule` ·
`bun run status` · `bun run reconcile` · `bun run demo:1…5` · `claude setup-token` (solo server).

### Limiti della Fase 0

- **Mai provato con Alpaca vero né con Telegram vero**: i test usano il broker finto. `src/alpaca.ts` è scritto sulla documentazione
  dell'API v2, non è stato eseguito. La prima sveglia vera è il primo vero collaudo.
- **Versamenti**: Alpaca paper non accetta versamenti. Il versamento mensile e i dividendi simulati esistono solo nel broker finto;
  col conto vero "versato" resta il capitale iniziale e il P&L è già corretto, ma l'accumulo mensile va simulato a mano (Reset con cifra più alta).
- **Orari**: le sveglie sono fisse in ora di Roma. Per qualche settimana l'anno (cambio ora USA ≠ cambio ora UE) la borsa apre/chiude un'ora
  prima o dopo: la gabbia usa l'orologio di Alpaca, quindi non manda ordini a mercato chiuso, ma la sveglia può cadere fuori seduta.
- **Festività USA**: col broker vero le gestisce l'orologio di Alpaca; il broker finto le ignora.
- **Prezzi**: feed IEX (gratuito), non il tape completo. Ordini a mercato `day`, quindi fuori seduta restano in coda (la gabbia li evita).
- **Il cervello**: `claude -p` dipende da rete e login. Se cade, gira solo lo stop loss. Nessun backtest: una settimana non dimostra niente.
- **Stop sul nucleo**: assente di proposito (accumulo lungo termine); un crollo del nucleo genera solo un allarme.
- I test li ha scritti lo stesso modello che ha scritto il codice; per questo c'è il "rompilo" (6 guasti, uno con un vero `SIGKILL`),
  ma non sostituisce una revisione umana.
