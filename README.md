# Trader per studente (paper trading)

Un trader automatico a soldi **finti** pensato per chi inizia a mettere da parte i primi risparmi:
parte da poco capitale (500 $), nucleo di ETF diversificati + una piccola parte tattica con stop loss.
Un modello linguistico propone gli ordini, una "gabbia" di regole nel codice decide cosa passa.
Basato su "Il mio trader in quattro passi" di Giuseppe Castagna (`docs/claude-trader.pdf`), adattato:
la specifica sta in [CONTRATTO.md](CONTRATTO.md). Non è consulenza finanziaria.

**Stack**: Bun + TypeScript (zero dipendenze) · Claude Code headless come cervello · Alpaca paper API · Telegram · Docker

**Punti tecnici**
- Il modello propone, il codice dispone: rischio gestito da una funzione pura e testata, non dal prompt.
- Nessun ordine doppio anche con crash o doppio lancio: id deterministici, lucchetto atomico, riconciliazione col broker.
- Ogni sveglia parte senza memoria: verità dal broker e da un "testimone" scritto in modo atomico.
- 61 test offline con broker, cervello e rete finti, compreso un `SIGKILL` reale a metà sveglia.

**Documentazione**: [come funziona](docs/come-funziona.md) (senza codice) · [architettura](docs/architettura.md) ·
[specifica e tabella di marcia](docs/DESIGN_DOC.md) · [decisioni (ADR)](docs/adr/) · [changelog](docs/CHANGELOG.md)

**Direzione del progetto (2026-11-01)**: il progetto diventa un trading bot **cripto su Bybit** (BTC, ETH, SOL in USDC),
costruito secondo la guida TradingLab: prima un portafoglio simulato confrontato con tre buy and hold, poi, solo con un
verdetto positivo, pochi euro veri. **Si opera solo su Bybit** ([ADR-0008](docs/adr/0008-bybit-unica-piattaforma.md)):
il trader ETF su Alpaca descritto qui sotto è archiviato e il suo codice resta come base da riusare.
Fatto finora: dati di mercato Bybit (`src/mercato.ts`), indicatori tecnici (`src/indicatori.ts`) parametri della strategia in `config/strategia.json` (`src/strategia.ts`) e valutatore che trasforma candele e parametri in un segnale (`src/valutatore.ts`). Piano completo: [DESIGN_DOC §5](docs/DESIGN_DOC.md).

## Come funziona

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

## Provarlo subito (senza chiavi)

```sh
bun test                          # 61 test
bun run once --fake --slot 1540   # una sveglia di prova, broker e cervello finti
bun run status --fake
bun run demo:1                    # giornata intera · :2 doppio ordine · :3 sveglia interrotta · :4 macchina spenta · :5 gabbia e stop
```

## Metterlo in funzione davvero

1. Alpaca: app.alpaca.markets → Paper Trading → API Keys (e "Reset" a 500 $ se vuoi la cifra bassa).
2. Telegram: @BotFather `/newbot`, scrivi `ciao` al bot, poi `https://api.telegram.org/bot<TOKEN>/getUpdates` per il chat id.
3. `cp secrets.example.ts secrets.ts` e riempi i campi (oppure variabili d'ambiente con gli stessi nomi).
4. `bun run once --slot 1540` (prima sveglia vera) → `bun run schedule` (sempre acceso, pagina di stato su :8787).

Server/Docker: `docker build -t trader .` e `docker run -d -v trader-state:/app/state -v trader-logs:/app/logs -p 8787:8787 -e ALPACA_KEY_ID=… -e ALPACA_SECRET_KEY=… -e TELEGRAM_BOT_TOKEN=… -e TELEGRAM_CHAT_ID=… -e CLAUDE_CODE_OAUTH_TOKEN=… trader` (il token con `claude setup-token`).

## Comandi

`bun install` · `bun test` · `bun run once [--fake] [--slot 1540] [--force]` · `bun run schedule` ·
`bun run status` · `bun run reconcile` · `bun run demo:1…5` · `claude setup-token` (solo server).

## Limiti che conosco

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
