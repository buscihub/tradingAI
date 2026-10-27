import { DATA_ENDPOINT, PAPER_ENDPOINT, config } from "./config.ts";
import {
  BrokerError, type Account, type Broker, type BrokerOrder, type MarketClock, type OrderRequest, type Position,
} from "./types.ts";

// L'unica riga che ti protegge dai soldi veri: il programma parla solo con l'endpoint paper.
export function assertPaper(endpoint: string): void {
  if (endpoint.replace(/\/+$/, "") !== PAPER_ENDPOINT) {
    throw new Error(`Rifiuto di partire: endpoint "${endpoint}" non è il paper trading (${PAPER_ENDPOINT}).`);
  }
}

const num = (x: unknown) => Number(x);

export class AlpacaBroker implements Broker {
  constructor(
    private keyId: string,
    private secret: string,
    private endpoint: string = PAPER_ENDPOINT,
    private timeoutMs: number = config.brokerTimeoutMs,
  ) {
    assertPaper(endpoint);
  }

  private async req(base: string, path: string, init: RequestInit = {}): Promise<any> {
    let res: Response;
    try {
      res = await fetch(base + path, {
        ...init,
        headers: {
          "APCA-API-KEY-ID": this.keyId, "APCA-API-SECRET-KEY": this.secret,
          "content-type": "application/json", ...(init.headers ?? {}),
        },
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (e: any) {
      throw new BrokerError(`rete/timeout verso Alpaca: ${e?.name ?? "errore"}`, "network");
    }
    if (res.status === 404) return null;
    const text = await res.text();
    if (!res.ok) {
      // I messaggi di errore non contengono le chiavi, ma non li copiamo interi.
      const kind = res.status >= 500 || res.status === 429 ? "network" : "rejected";
      throw new BrokerError(`Alpaca ${res.status}: ${text.slice(0, 200)}`, kind);
    }
    return text ? JSON.parse(text) : null;
  }
  private get = (path: string) => this.req(this.endpoint, path);

  async getAccount(): Promise<Account> {
    const a = await this.get("/v2/account");
    return { equity: num(a.equity), cash: num(a.cash) };
  }
  async getPositions(): Promise<Position[]> {
    const ps = (await this.get("/v2/positions")) ?? [];
    return ps.map((p: any) => ({
      symbol: p.symbol, qty: num(p.qty), avgCost: num(p.avg_entry_price), price: num(p.current_price),
    }));
  }
  private toOrder(o: any): BrokerOrder {
    return {
      clientOrderId: o.client_order_id, symbol: o.symbol, side: o.side, qty: num(o.qty ?? o.filled_qty ?? 0),
      status: o.status, submittedAt: o.submitted_at ?? o.created_at,
    };
  }
  async getRecentOrders(hours: number): Promise<BrokerOrder[]> {
    const after = new Date(Date.now() - hours * 3_600_000).toISOString();
    const os = (await this.get(`/v2/orders?status=all&limit=100&direction=desc&after=${encodeURIComponent(after)}`)) ?? [];
    return os.map((o: any) => this.toOrder(o));
  }
  async getClock(): Promise<MarketClock> {
    const c = await this.get("/v2/clock");
    return { isOpen: !!c.is_open, nextOpen: c.next_open, nextClose: c.next_close };
  }
  async getQuotes(symbols: string[]): Promise<Record<string, number>> {
    if (!symbols.length) return {};
    const d = await this.req(DATA_ENDPOINT, `/v2/stocks/trades/latest?symbols=${symbols.join(",")}&feed=iex`);
    return Object.fromEntries(Object.entries<any>(d?.trades ?? {}).map(([s, t]) => [s, num(t.p)]));
  }
  async getOrderByClientId(id: string): Promise<BrokerOrder | null> {
    const o = await this.get(`/v2/orders:by_client_order_id?client_order_id=${encodeURIComponent(id)}`);
    return o ? this.toOrder(o) : null;
  }
  async submitOrder(o: OrderRequest): Promise<BrokerOrder> {
    const r = await this.req(this.endpoint, "/v2/orders", {
      method: "POST",
      body: JSON.stringify({
        symbol: o.symbol, qty: String(o.qty), side: o.side, type: "market", time_in_force: "day",
        client_order_id: o.clientOrderId,
      }),
    });
    return this.toOrder(r);
  }
  async getDividendsTotal(): Promise<number> {
    const acts = (await this.get("/v2/account/activities/DIV")) ?? [];
    return acts.reduce((a: number, x: any) => a + num(x.net_amount), 0);
  }
}
