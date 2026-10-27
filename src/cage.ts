import { config, type Config } from "./config.ts";
import type { Account, MarketClock, Position, ProposedOrder, Side } from "./types.ts";

// La gabbia: il modello propone, il codice dispone. Funzione pura, nessun I/O.

export interface CageOrder {
  symbol: string;
  side: Side;
  qty: number;
  why: string;
  forced?: boolean;
}
export interface CageRejection {
  symbol: string;
  side: Side;
  qty: number;
  reason: string;
}
export interface CageInput {
  proposed: ProposedOrder[];
  positions: Position[];
  account: Account;
  quotes: Record<string, number>;
  marketOpen: boolean;
  canOrder: boolean; // false nel briefing
  stoppedToday: string[];
  cfg?: Config;
}
export interface CageResult {
  allowed: CageOrder[];
  rejected: CageRejection[];
}

const r4 = (x: number) => Math.floor(x * 1e4 + 1e-9) / 1e4;
const pct = (x: number) => `${(x * 100).toFixed(1).replace(".", ",")}%`;

export function tacticalStops(positions: Position[], cfg: Config = config): CageOrder[] {
  return positions
    .filter((p) => cfg.cage.tactical.includes(p.symbol) && p.qty > 0 && p.avgCost > 0)
    .filter((p) => p.price <= p.avgCost * (1 - cfg.cage.tacticalStopPct))
    .map((p) => {
      const loss = (p.price / p.avgCost - 1) * 100;
      return {
        symbol: p.symbol, side: "sell" as const, qty: p.qty, forced: true,
        why: `Vendita forzata: ${p.symbol} è a ${loss.toFixed(1).replace(".", ",")}% dal carico, oltre lo stop del −${(cfg.cage.tacticalStopPct * 100).toFixed(0)}%`,
      };
    });
}

export function coreDrawdowns(positions: Position[], cfg: Config = config) {
  return positions.filter(
    (p) => cfg.cage.core.includes(p.symbol) && p.avgCost > 0 && p.price <= p.avgCost * (1 - cfg.cage.coreAlertPct),
  );
}

export function applyCage(inp: CageInput): CageResult {
  const cfg = inp.cfg ?? config;
  const c = cfg.cage;
  const all = [...c.core, ...c.tactical];
  const allowed: CageOrder[] = [];
  const rejected: CageRejection[] = [];

  // Stato simulato man mano che gli ordini passano.
  const held = new Map<string, number>(inp.positions.map((p) => [p.symbol, p.qty]));
  const price = (s: string) => inp.quotes[s] ?? inp.positions.find((p) => p.symbol === s)?.price;
  let cash = inp.account.cash;
  const equity = inp.account.equity;
  const seen = new Set<string>(); // id deterministico = sveglia + simbolo + lato
  const stopped = new Set(inp.stoppedToday);

  const reject = (o: ProposedOrder, reason: string) =>
    rejected.push({ symbol: o.symbol, side: o.side, qty: o.qty, reason });
  const take = (o: CageOrder) => {
    const px = price(o.symbol)!;
    allowed.push(o);
    seen.add(`${o.symbol}-${o.side}`);
    held.set(o.symbol, (held.get(o.symbol) ?? 0) + (o.side === "buy" ? o.qty : -o.qty));
    cash += (o.side === "buy" ? -1 : 1) * o.qty * px;
  };
  const valueOf = (syms: string[]) => syms.reduce((a, s) => a + (held.get(s) ?? 0) * (price(s) ?? 0), 0);

  // 1. Lo stop loss tattico: non passa dal modello, ma solo se si può ordinare.
  if (inp.canOrder && inp.marketOpen) {
    for (const s of tacticalStops(inp.positions, cfg)) {
      if (!price(s.symbol)) continue;
      take(s);
      stopped.add(s.symbol); // niente riacquisto nemmeno nella stessa sveglia
    }
  }

  // 2. Le proposte del modello.
  for (const o of inp.proposed) {
    if (!inp.canOrder) { reject(o, "nessun ordine nel briefing"); continue; }
    if (!inp.marketOpen) { reject(o, "mercato chiuso"); continue; }
    if (!all.includes(o.symbol)) { reject(o, `${o.symbol} è fuori dall'universo`); continue; }
    if (!(o.qty > 0) || !Number.isFinite(o.qty)) { reject(o, "quantità non valida"); continue; }
    if (seen.has(`${o.symbol}-${o.side}`)) { reject(o, "ordine doppio per lo stesso titolo e lato nella sveglia"); continue; }
    const px = price(o.symbol);
    if (!px || px <= 0) { reject(o, "prezzo non disponibile"); continue; }

    if (o.side === "sell") {
      const have = held.get(o.symbol) ?? 0;
      if (have <= 0) { reject(o, "nessuna posizione da vendere (niente short)"); continue; }
      take({ symbol: o.symbol, side: "sell", qty: Math.min(r4(o.qty), have), why: o.why });
      continue;
    }

    // Acquisto
    if (stopped.has(o.symbol)) { reject(o, "titolo venduto per stop oggi: niente riacquisto"); continue; }
    let qty = r4(o.qty);
    if (qty * px > cash) qty = r4(cash / px); // niente margine: si ridimensiona al contante
    if (qty * px < cfg.minOrderUsd) { reject(o, `contante insufficiente o ordine sotto ${cfg.minOrderUsd} $`); continue; }

    const isTactical = c.tactical.includes(o.symbol);
    const after = ((held.get(o.symbol) ?? 0) + qty) * px;
    const maxPct = isTactical ? c.tacticalMaxPct : c.coreMaxPct;
    if (after > maxPct * equity) {
      reject(o, `oltre il ${pct(maxPct)} del conto per titolo (sarebbe ${pct(after / equity)})`);
      continue;
    }
    if (isTactical && valueOf(c.tactical) + qty * px > c.tacticalTotalMaxPct * equity) {
      reject(o, `la parte tattica supererebbe il ${pct(c.tacticalTotalMaxPct)} del conto`);
      continue;
    }
    const isNew = (held.get(o.symbol) ?? 0) <= 0;
    const count = [...held.values()].filter((q) => q > 0).length;
    if (isNew && count >= c.maxPositions) { reject(o, `già ${c.maxPositions} titoli in portafoglio`); continue; }

    take({ symbol: o.symbol, side: "buy", qty, why: o.why });
  }
  return { allowed, rejected };
}

export const clockOpen = (c: MarketClock) => c.isOpen;
