import { config } from "./config.ts";
import type { Brain, BrainContext, Decision, Side } from "./types.ts";

// Il cervello: Claude Code headless (`claude -p`), senza strumenti, risposta JSON a schema fisso.
// Per cambiare cervello si cambia solo questo file.

export class BrainError extends Error {}

const SCHEMA = {
  type: "object",
  properties: {
    orders: {
      type: "array",
      items: {
        type: "object",
        properties: {
          symbol: { type: "string" }, side: { enum: ["buy", "sell"] },
          qty: { type: "number", exclusiveMinimum: 0 }, why: { type: "string" },
        },
        required: ["symbol", "side", "qty", "why"],
      },
    },
    reasoning: { type: "string" },
    planNext: { type: "string" },
  },
  required: ["orders", "reasoning", "planNext"],
};

// Valida la risposta: un JSON troncato, un campo mancante o una quantità negativa non passano.
export function parseDecision(raw: unknown): Decision {
  let o: any = raw;
  if (typeof raw === "string") {
    const m = raw.match(/\{[\s\S]*\}/);
    try { o = JSON.parse(m ? m[0] : raw); } catch { throw new BrainError("risposta non è JSON valido (forse troncata)"); }
  }
  if (!o || typeof o !== "object") throw new BrainError("risposta vuota");
  if (!Array.isArray(o.orders)) throw new BrainError("campo 'orders' mancante");
  if (typeof o.reasoning !== "string" || !o.reasoning.trim()) throw new BrainError("campo 'reasoning' mancante");
  if (typeof o.planNext !== "string" || !o.planNext.trim()) throw new BrainError("campo 'planNext' mancante");
  const orders = o.orders.map((x: any, i: number) => {
    if (!x || typeof x.symbol !== "string") throw new BrainError(`ordine ${i}: simbolo mancante`);
    if (x.side !== "buy" && x.side !== "sell") throw new BrainError(`ordine ${i}: lato non valido`);
    if (typeof x.qty !== "number" || !Number.isFinite(x.qty) || x.qty <= 0) throw new BrainError(`ordine ${i}: quantità non valida`);
    return { symbol: x.symbol.toUpperCase(), side: x.side as Side, qty: x.qty, why: String(x.why ?? "") };
  });
  return { orders, reasoning: o.reasoning, planNext: o.planNext };
}

export function buildPrompt(ctx: BrainContext): string {
  const c = config.cage;
  return `Sei il cervello di un trader automatico in PAPER TRADING (soldi finti) per uno studente / neo lavoratore
che costruisce i primi risparmi partendo da un capitale basso. Rispondi in italiano semplice.

Obiettivo: accumulo lento e diversificato (nucleo) + una piccola parte tattica. Non inseguire i rendimenti.
Ogni sveglia parte senza memoria: il tuo unico ricordo è il testimone qui sotto.

Regole (le applica il codice, non puoi scavalcarle; gli ordini fuori regola vengono rifiutati):
- Nucleo (max ${c.coreMaxPct * 100}% del conto per titolo): ${c.core.join(", ")}
- Tattica (max ${c.tacticalMaxPct * 100}% per titolo, ${c.tacticalTotalMaxPct * 100}% in totale, stop loss -${c.tacticalStopPct * 100}% automatico): ${c.tactical.join(", ")}
- Max ${c.maxPositions} titoli, niente short, niente leva, quantità frazionarie ammesse (4 decimali), ordine minimo ${config.minOrderUsd} $.
- Nel briefing (canOrder=false) o a mercato chiuso non si ordina: scrivi il piano.
- Se è in arrivo un versamento (depositDue > 0), investilo nel nucleo con calma, a gradini.
- Meglio non fare nulla che fare un ordine senza una ragione scritta. Prima di ogni acquisto tattico indica a che prezzo avresti torto.

Rispondi SOLO con un oggetto JSON:
{"orders":[{"symbol":"VT","side":"buy","qty":0.5,"why":"una frase"}],"reasoning":"3-5 frasi","planNext":"cosa controllare alla prossima sveglia"}
"orders" può essere vuoto. "qty" è il numero di quote (non dollari), sempre > 0.

Contesto:
${JSON.stringify({
    sveglia: ctx.runId, nome: ctx.slotName, canOrder: ctx.canOrder, marketOpen: ctx.marketOpen,
    conto: ctx.account, versatoFinora: ctx.contributed, depositDue: ctx.depositDue,
    posizioni: ctx.positions, prezzi: ctx.quotes,
    ordiniUltime48h: ctx.recentOrders.map((o) => `${o.clientOrderId} ${o.status}`),
    testimone: ctx.baton ? { quando: ctx.baton.at, riassunto: ctx.baton.summary, prossimaMossa: ctx.baton.planNext } : null,
  }, null, 1)}`;
}

export class ClaudeBrain implements Brain {
  name = "claude -p";
  constructor(private oauthToken?: string, private timeoutMs = config.brainTimeoutMs, private bin = "claude") {}

  async decide(ctx: BrainContext): Promise<Decision> {
    const env: Record<string, string | undefined> = { ...process.env };
    if (this.oauthToken) env.CLAUDE_CODE_OAUTH_TOKEN = this.oauthToken;
    // Il prompt passa da stdin: non finisce nella lista dei processi.
    const proc = Bun.spawn(
      [this.bin, "-p", "--output-format", "json", "--tools", "", "--no-session-persistence",
        "--json-schema", JSON.stringify(SCHEMA)],
      { stdin: new Blob([buildPrompt(ctx)]), stdout: "pipe", stderr: "pipe", env },
    );
    const timer = setTimeout(() => proc.kill(), this.timeoutMs);
    const [out, err, code] = await Promise.all([
      new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited,
    ]).finally(() => clearTimeout(timer));
    if (code !== 0) throw new BrainError(`claude uscito con codice ${code}: ${err.slice(0, 160) || "timeout o non loggato"}`);
    try {
      const j = JSON.parse(out);
      return parseDecision(j.structured_output ?? j.result ?? j);
    } catch (e) {
      if (e instanceof BrainError) throw e;
      return parseDecision(out);
    }
  }
}

// Cervello finto: risponde sempre la stessa cosa, per provare tutto senza rete.
export class FakeBrain implements Brain {
  name = "finto (prova, nessuna chiamata)";
  async decide(ctx: BrainContext): Promise<Decision> {
    if (!ctx.canOrder) {
      return { orders: [], reasoning: "Briefing: leggo il conto e fisso il piano. Nessun ordine.", planNext: "All'apertura investire con calma nel nucleo." };
    }
    return {
      orders: [
        { symbol: "VT", side: "buy", qty: 0.5, why: "Base del portafoglio: azionario mondiale." },
        { symbol: "BND", side: "buy", qty: 0.5, why: "Parte stabile: obbligazioni." },
      ],
      reasoning: "Prova con broker e cervello finti: eseguo il piano.",
      planNext: "Alla prossima sveglia controllare che nulla sia vicino allo stop.",
    };
  }
}
