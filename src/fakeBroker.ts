import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { config } from "./config.ts";
import { romeParts } from "./time.ts";
import {
  BrokerError, type Account, type Broker, type BrokerOrder, type MarketClock, type OrderRequest, type Position,
} from "./types.ts";

const BASE: Record<string, number> = {
  VT: 115, VOO: 560, BND: 73, SCHD: 28, GLD: 245, QQQ: 520, IWM: 225, TLT: 88,
};
// Rendimento annuo da dividendo/cedola, pagato a rate mensili dal broker finto.
const YIELD: Record<string, number> = { VT: 0.018, VOO: 0.013, BND: 0.035, SCHD: 0.035, TLT: 0.04 };

interface State {
  cash: number;
  positions: Record<string, { qty: number; avgCost: number }>;
  orders: BrokerOrder[];
  dividends: number;
  lastDividendMonth: string;
}

export interface FakeOptions {
  file?: string; // persistito su file; senza, resta in memoria
  now?: () => Date;
  prices?: Record<string, number>; // prezzi fissi (per i test)
  marketOpen?: "auto" | "always" | "never";
  startCapital?: number;
  // Per iniettare guasti nei test: lanciato prima di ogni invio.
  beforeSubmit?: (o: OrderRequest) => Promise<void> | void;
  // Dopo l'invio ma prima della risposta: simula la risposta persa.
  afterSubmit?: (o: OrderRequest) => Promise<void> | void;
  failReads?: () => Promise<void> | void;
}

export class FakeBroker implements Broker {
  private s: State;
  private prices: Record<string, number>;
  constructor(private opt: FakeOptions = {}) {
    this.prices = { ...(opt.prices ?? {}) };
    this.s = this.load() ?? {
      cash: opt.startCapital ?? config.startCapital, positions: {}, orders: [], dividends: 0, lastDividendMonth: "",
    };
  }
  private now() { return this.opt.now ? this.opt.now() : new Date(); }
  private load(): State | null {
    if (!this.opt.file || !existsSync(this.opt.file)) return null;
    try { return JSON.parse(readFileSync(this.opt.file, "utf8")); } catch { return null; }
  }
  private save() {
    if (!this.opt.file) return;
    mkdirSync(dirname(this.opt.file), { recursive: true });
    const tmp = this.opt.file + `.tmp-${process.pid}`;
    writeFileSync(tmp, JSON.stringify(this.s, null, 2));
    renameSync(tmp, this.opt.file);
  }
  // Ricarica da file: più processi (test con kill) condividono lo stesso conto.
  private sync() { const l = this.load(); if (l) this.s = l; }

  setPrice(sym: string, px: number) { this.prices[sym] = px; }
  price(sym: string): number {
    if (this.prices[sym] !== undefined) return this.prices[sym]!;
    const base = BASE[sym] ?? 100;
    const d = this.now();
    const day = Math.floor(d.getTime() / 86_400_000);
    const h = [...sym].reduce((a, c) => a + c.charCodeAt(0), 0);
    return Math.round(base * (1 + 0.01 * Math.sin(day * 0.7 + h) + 0.003 * Math.sin(d.getUTCHours())) * 100) / 100;
  }

  private payDividends() {
    const m = romeParts(this.now()).month;
    if (this.s.lastDividendMonth === m) return;
    if (this.s.lastDividendMonth) {
      for (const [sym, p] of Object.entries(this.s.positions)) {
        const y = YIELD[sym];
        if (y && p.qty > 0) {
          const amt = Math.round(p.qty * this.price(sym) * (y / 12) * 100) / 100;
          this.s.cash += amt;
          this.s.dividends += amt;
        }
      }
    }
    this.s.lastDividendMonth = m;
    this.save();
  }

  async getAccount(): Promise<Account> {
    await this.opt.failReads?.(); this.sync(); this.payDividends();
    const pv = Object.entries(this.s.positions).reduce((a, [sym, p]) => a + p.qty * this.price(sym), 0);
    return { cash: round2(this.s.cash), equity: round2(this.s.cash + pv) };
  }
  async getPositions(): Promise<Position[]> {
    await this.opt.failReads?.(); this.sync();
    return Object.entries(this.s.positions).filter(([, p]) => p.qty > 1e-9)
      .map(([symbol, p]) => ({ symbol, qty: p.qty, avgCost: p.avgCost, price: this.price(symbol) }));
  }
  async getRecentOrders(hours: number): Promise<BrokerOrder[]> {
    await this.opt.failReads?.(); this.sync();
    const from = this.now().getTime() - hours * 3_600_000;
    return this.s.orders.filter((o) => Date.parse(o.submittedAt) >= from);
  }
  async getClock(): Promise<MarketClock> {
    await this.opt.failReads?.();
    const mode = this.opt.marketOpen ?? "auto";
    const p = romeParts(this.now());
    const cur = p.hh * 60 + p.mm;
    const open = mode === "always" ? true : mode === "never" ? false
      : p.weekday !== 0 && p.weekday !== 6 && cur >= 15 * 60 + 30 && cur < 22 * 60;
    return { isOpen: open, nextOpen: "", nextClose: "" };
  }
  async getQuotes(symbols: string[]): Promise<Record<string, number>> {
    await this.opt.failReads?.();
    return Object.fromEntries(symbols.map((s) => [s, this.price(s)]));
  }
  async getOrderByClientId(id: string): Promise<BrokerOrder | null> {
    await this.opt.failReads?.(); this.sync();
    return this.s.orders.find((o) => o.clientOrderId === id) ?? null;
  }
  async submitOrder(o: OrderRequest): Promise<BrokerOrder> {
    await this.opt.beforeSubmit?.(o);
    this.sync();
    if (this.s.orders.some((x) => x.clientOrderId === o.clientOrderId)) {
      throw new BrokerError("client_order_id must be unique", "rejected");
    }
    if (o.qty <= 0) throw new BrokerError("qty must be positive", "rejected");
    const px = this.price(o.symbol);
    const pos = this.s.positions[o.symbol] ?? { qty: 0, avgCost: 0 };
    if (o.side === "buy") {
      if (o.qty * px > this.s.cash + 1e-6) throw new BrokerError("insufficient buying power", "rejected");
      const q = pos.qty + o.qty;
      pos.avgCost = (pos.avgCost * pos.qty + px * o.qty) / q;
      pos.qty = q;
      this.s.cash -= o.qty * px;
    } else {
      if (o.qty > pos.qty + 1e-9) throw new BrokerError("insufficient qty (no short)", "rejected");
      pos.qty = Math.max(0, pos.qty - o.qty);
      this.s.cash += o.qty * px;
    }
    this.s.positions[o.symbol] = pos;
    const order: BrokerOrder = {
      clientOrderId: o.clientOrderId, symbol: o.symbol, side: o.side, qty: o.qty,
      status: "filled", submittedAt: this.now().toISOString(),
    };
    this.s.orders.push(order);
    this.save();
    await this.opt.afterSubmit?.(o);
    return order;
  }
  async deposit(amount: number): Promise<void> {
    this.sync();
    this.s.cash += amount;
    this.save();
  }
  async getDividendsTotal(): Promise<number> { this.sync(); return round2(this.s.dividends); }
}

const round2 = (x: number) => Math.round(x * 100) / 100;
