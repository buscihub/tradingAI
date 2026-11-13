# ADR-0017: Design con Claude Design dentro la Fase 5

- **Data:** 2026-11-13
- **Stato:** Accettata
- **Task collegato:** §5.1 · 5.0, 5.1, 5.2

## Contesto

La guida (Parte 2, "Disegna prima di costruire") consiglia di ottenere il mockup da Claude Design o da un altro
strumento che produca HTML. Nella tabella di marcia il mockup era un solo task (5.1) scritto dall'agente. L'autore vuole
decidere interfaccia ed esperienza d'uso con uno strumento di design: anche da telefono e anche per i messaggi Telegram,
che sono la parte del sistema che si guarda più spesso.

## Decisione

La Fase 5 diventa "Design e schede". Prima si fanno in Claude Design il design system (5.0) e il mockup delle quattro
schede, anche da telefono, e dei messaggi Telegram (5.1). Poi le schede si costruiscono sui dati veri, fedeli al
mockup (5.2). Il riferimento che entra nel repository è un solo file HTML con il CSS dentro, in `docs/design/`.

## Alternative considerate

- **Una fase di design subito, prima del portafoglio**: è l'ordine della guida, dove il mockup è il primo prompt (A1),
  e il design dice quali dati servono prima di costruirli. Però sposta le Fasi 3-9 e una trentina di riferimenti nella
  specifica e negli ADR. Scelta dell'autore: dentro la Fase 5.
- **Mockup scritto dall'agente, come era il task 5.1**: la guida lo ammette, ma ne esce una dashboard qualsiasi e
  nessun pensiero sul telefono né su Telegram.
- **Usare il codice esportato da Claude Design (React)**: porterebbe React e una build nel progetto, contro ADR-0012
  e ADR-0005. Da Claude Design si prende l'aspetto, non il codice: le schede restano HTML e SVG serviti da Bun.

## Conseguenze

- Il design arriva dopo portafoglio, metriche e ciclo. Per non rifare lavoro, le Fasi 3-4 producono già i dati che la
  guida mette nelle schede (Parte 2): capitale, benchmark, operazioni, vincenti e perdenti, migliore e peggiore,
  performance giornaliera, motivo di ogni operazione. Le metriche del 3.4 (A14) li coprono.
- I messaggi Telegram del 4.2 nascono con un formato provvisorio e si allineano al mockup nel 5.2.
- Le tavole di Claude Design restano su claude.ai e sono private. Nel repository c'è solo il file HTML esportato,
  che è il riferimento per il codice e per chi legge il progetto.
- Nessuna fase rinumerata: i task nuovi sono 5.0 (design system) e 3.0 (verifica di Q9), così i riferimenti a 3.1-3.4
  e 5.2-5.4 restano validi.
