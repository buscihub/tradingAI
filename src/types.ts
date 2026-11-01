export type Side = "buy" | "sell";

// Candela normalizzata: `time` è l'apertura in secondi UTC.
export interface Candle {
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  time: number;
}

export interface Account {
  equity: number;
  cash: number;
}

export interface Position {
  symbol: string;
  qty: number;
  avgCost: number;
  price: number;
}

export interface BrokerOrder {
  clientOrderId: string;
  symbol: string;
  side: Side;
  qty: number;
  status: string;
  submittedAt: string;
}

export interface MarketClock {
  isOpen: boolean;
  nextOpen: string;
  nextClose: string;
}

export interface OrderRequest {
  clientOrderId: string;
  symbol: string;
  side: Side;
  qty: number;
}

// "rejected" = il broker ha detto no (definitivo); "network" = non sappiamo com'è andata.
export class BrokerError extends Error {
  constructor(message: string, public kind: "rejected" | "network") {
    super(message);
  }
}

export interface Broker {
  getAccount(): Promise<Account>;
  getPositions(): Promise<Position[]>;
  getRecentOrders(hours: number): Promise<BrokerOrder[]>;
  getClock(): Promise<MarketClock>;
  getQuotes(symbols: string[]): Promise<Record<string, number>>;
  getOrderByClientId(id: string): Promise<BrokerOrder | null>;
  submitOrder(o: OrderRequest): Promise<BrokerOrder>;
  // Solo il broker finto: Alpaca paper non accetta versamenti.
  deposit?(amount: number): Promise<void>;
  // Dividendi incassati in totale (se il broker li espone).
  getDividendsTotal?(): Promise<number>;
}

export interface ProposedOrder {
  symbol: string;
  side: Side;
  qty: number;
  why: string;
}

export interface Decision {
  orders: ProposedOrder[];
  reasoning: string;
  planNext: string;
}

export interface Brain {
  name: string;
  decide(ctx: BrainContext): Promise<Decision>;
}

export interface Notifier {
  send(text: string): Promise<void>;
}

export interface BrainContext {
  runId: string;
  slotName: string;
  canOrder: boolean;
  marketOpen: boolean;
  account: Account;
  positions: Position[];
  quotes: Record<string, number>;
  recentOrders: BrokerOrder[];
  baton: Baton | null;
  universe: { core: string[]; tactical: string[] };
  depositDue: number;
  contributed: number;
}

export interface OrderOutcome {
  clientOrderId: string;
  symbol: string;
  side: Side;
  qty: number;
  status: string; // filled | accepted | already_sent | not_sent | unknown
  why: string;
}

export interface Baton {
  version: 1;
  runId: string;
  slot: string;
  at: string;
  status: "ok" | "error" | "interrupted";
  summary: string;
  reasoning: string;
  planNext: string;
  ordersSent: OrderOutcome[];
  rejected: { symbol: string; side: Side; qty: number; reason: string }[];
  equity: number;
  cash: number;
  contributed: number;
  depositMonths: string[];
  dayStart: { date: string; equity: number; deposited: number };
  stoppedToday: { date: string; symbols: string[] };
  error?: string;
}
