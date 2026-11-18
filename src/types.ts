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

// --- Fase 3: portafoglio simulato, benchmark, metriche -------------------------------------------------------------
// Tipi condivisi dai task 3.1, 3.3, 3.4 (e 3.5), fissati prima del lavoro in parallelo così nessun ramo tocca questo file.
// Unità: importi in USDC, tempi in secondi UTC come `Candle.time`, percentuali in punti come in config/strategia.json.

// Costi per lato, in punti percentuali (0,25 = 0,25%). Li applica solo il portafoglio (ADR-0016), tramite src/costi.ts.
export interface Costi {
  commissionePct: number;
  slippagePct: number;
}

// Posizione aperta nel portafoglio simulato. Tiene sia il prezzo del segnale sia quello eseguito: quale dei due entra
// nel valutatore come `prezzoIngresso` lo decide il task 3.1 (ADR-0022).
export interface PosizioneSimulata {
  id: string; // deterministico, ricavato dal segnale (ADR-0003)
  idSegnale: string;
  mercato: string;
  quantita: number; // mai negativa
  prezzoSegnale: number; // riferimento del segnale (chiusura della candela)
  prezzoEseguito: number; // dopo lo slippage
  tempoIngresso: number; // `time` della candela del segnale, secondi UTC
  commissioneIngresso: number;
  motivoIngresso: string;
}

export interface OperazioneChiusa {
  id: string;
  mercato: string;
  quantita: number;
  prezzoIngresso: number; // eseguito
  prezzoUscita: number; // eseguito
  tempoIngresso: number;
  tempoUscita: number;
  durataSecondi: number;
  risultato: number; // USDC, netto di commissioni e slippage
  risultatoPct: number;
  commissioni: number; // ingresso + uscita
  motivoIngresso: string;
  motivoUscita: string;
}

export interface StatoPortafoglio {
  versione: 1;
  capitaleIniziale: number;
  cassa: number; // mai sotto zero
  posizioni: Record<string, PosizioneSimulata>; // al massimo una per mercato
  operazioni: OperazioneChiusa[];
}

// Valore del portafoglio (o di un benchmark) a un istante, a prezzo di chiusura, in USDC.
export interface Istantanea {
  time: number;
  valore: number;
}
export type Curva = Istantanea[];

// I tre benchmark buy and hold (ADR-0011).
export type NomeBenchmark = "soloETH" | "soloBTC" | "unTerzo";
