import { config } from "./config.ts";
import { MarketError, parseKline } from "./mercato.ts";
import type { Candle } from "./types.ts";

// Scout settimanale (ADR-0023): un filtro deterministico sulle coppie spot USDC di Bybit EU che propone una coin in più.
// Stessi dati, stessa candidata. Le funzioni pure (filtro, momentum, ordinamento) stanno separate dalla parte di rete,
// così si provano senza rete e senza orologio.

export class ScoutError extends MarketError {}

export type ScoutCfg = typeof config.scout;

export interface Instrument { symbol: string; baseCoin: string; quoteCoin: string; status: string; innovation: string; stTag: string }
export interface Ticker { symbol: string; last: number; bid: number; ask: number; high: number; low: number; turnover: number }

// Dove cade una coppia, nell'ordine in cui i controlli vengono fatti.
export const STADI = [
  "gia_nel_portafoglio", "gia_osservata", "non_in_trading", "etichetta_rischio", "stablecoin",
  "dati_mancanti", "turnover_basso", "spread_largo", "storia_breve", "momentum_non_positivo",
] as const;
export type Stadio = (typeof STADI)[number];
export type Scarti = Record<Stadio, number>;
const scartiVuoti = (): Scarti => Object.fromEntries(STADI.map((s) => [s, 0])) as Scarti;

export interface Pair { symbol: string; coin: string; last: number; turnover24h: number; spreadBp: number }
export interface Scored extends Pair { momentum7: number; rankMomentum: number; rankTurnover: number; score: number }

export interface ScoutResult {
  esito: "candidata" | "nessuna";
  candidata: Scored | null;
  riserve: Scored[];
  universo: number; // coppie con quota USDC viste
  scartate: Scarti; // quante coppie sono cadute a ogni stadio
  motivo: string;
}

// --- Parte pura ---

const num = (x: unknown) => (typeof x === "string" && x.trim() !== "" ? Number(x) : NaN);
const isObj = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null;

export function parseInstruments(list: unknown): Instrument[] {
  if (!Array.isArray(list)) throw new ScoutError("elenco strumenti mancante");
  const seen = new Set<string>();
  return list.map((r) => {
    if (!isObj(r) || typeof r.symbol !== "string" || typeof r.baseCoin !== "string" || typeof r.quoteCoin !== "string" || typeof r.status !== "string") {
      throw new ScoutError("strumento malformato");
    }
    if (seen.has(r.symbol)) throw new ScoutError(`strumento duplicato: ${r.symbol}`);
    seen.add(r.symbol);
    // innovation e stTag assenti = nessuna etichetta; presenti ma non testo sono dati sbagliati.
    const opt = (v: unknown): string => {
      if (v === undefined) return "0";
      if (typeof v !== "string") throw new ScoutError(`campo malformato in ${r.symbol}`);
      return v;
    };
    return { symbol: r.symbol, baseCoin: r.baseCoin, quoteCoin: r.quoteCoin, status: r.status, innovation: opt(r.innovation), stTag: opt(r.stTag) };
  });
}

// Campi numerici non leggibili restano NaN: la coppia verrà scartata come "dati_mancanti", non si indovina.
export function parseTickers(list: unknown): Map<string, Ticker> {
  if (!Array.isArray(list)) throw new ScoutError("elenco ticker mancante");
  const out = new Map<string, Ticker>();
  for (const r of list) {
    if (!isObj(r) || typeof r.symbol !== "string") throw new ScoutError("ticker malformato");
    if (out.has(r.symbol)) throw new ScoutError(`ticker duplicato: ${r.symbol}`);
    out.set(r.symbol, { symbol: r.symbol, last: num(r.lastPrice), bid: num(r.bid1Price), ask: num(r.ask1Price), high: num(r.highPrice24h), low: num(r.lowPrice24h), turnover: num(r.turnover24h) });
  }
  return out;
}

// Rete di sicurezza per le stablecoin non in lista: range 24h stretto e prezzo vicino a un dollaro o un euro.
export const looksStable = (t: Ticker, cfg: ScoutCfg = config.scout) =>
  (t.high - t.low) / t.last < cfg.stableRangeMax && t.last >= cfg.stablePriceMin && t.last <= cfg.stablePriceMax;

export interface FilterOpts { coins?: readonly string[]; osservate?: readonly string[]; quote?: string; cfg?: ScoutCfg }

// Primo filtro, solo sui dati di strumenti e ticker. Ritorna le sopravvissute e il conteggio degli scarti.
export function filterPairs(instruments: Instrument[], tickers: Map<string, Ticker>, o: FilterOpts = {}) {
  const cfg = o.cfg ?? config.scout;
  const quote = o.quote ?? config.market.quote;
  const inPortafoglio = new Set((o.coins ?? config.market.coins).map((c) => c.toUpperCase()));
  const osservate = new Set((o.osservate ?? []).map((c) => c.toUpperCase()));
  const stable = new Set(cfg.stablecoin.map((c) => c.toUpperCase()));
  const scartate = scartiVuoti();
  const passate: Pair[] = [];
  let universo = 0;
  for (const i of instruments) {
    if (i.quoteCoin !== quote) continue;
    universo++;
    const coin = i.baseCoin.toUpperCase();
    const t = tickers.get(i.symbol);
    const dati = t !== undefined && [t.last, t.bid, t.ask, t.high, t.low, t.turnover].every(Number.isFinite) && t.last > 0 && t.bid > 0 && t.ask >= t.bid && t.high >= t.low;
    let stadio: Stadio | null = null;
    if (inPortafoglio.has(coin)) stadio = "gia_nel_portafoglio";
    else if (osservate.has(coin)) stadio = "gia_osservata";
    else if (i.status !== "Trading") stadio = "non_in_trading";
    else if (i.stTag === "1" || i.innovation === "1") stadio = "etichetta_rischio";
    else if (stable.has(coin)) stadio = "stablecoin";
    else if (!dati) stadio = "dati_mancanti";
    else if (looksStable(t!, cfg)) stadio = "stablecoin";
    else if (t!.turnover < cfg.turnoverMinUsdc) stadio = "turnover_basso";
    else {
      // Arrotondato: 10,025 - 9,975 in virgola mobile fa 0,05000000000000071 e mancherebbe il bordo dei 50 punti base.
      const spreadBp = round(((t!.ask - t!.bid) / ((t!.ask + t!.bid) / 2)) * 1e4, 6);
      if (spreadBp > cfg.spreadMaxBp) stadio = "spread_largo";
      else passate.push({ symbol: i.symbol, coin, last: t!.last, turnover24h: t!.turnover, spreadBp });
    }
    if (stadio) scartate[stadio]++;
  }
  return { universo, passate, scartate };
}

const round = (x: number, d: number) => Math.round(x * 10 ** d) / 10 ** d;

// Momentum su candele giornaliere chiuse, dalla più vecchia. null = storia troppo breve.
// Un buco tra le due candele usate (giorni mancanti) è un dato incompleto: errore, non un numero sbagliato.
export function momentum(closed: Candle[], cfg: ScoutCfg = config.scout): number | null {
  if (closed.length < cfg.minClosedDays || closed.length <= cfg.momentumDays) return null;
  const last = closed[closed.length - 1]!;
  const prev = closed[closed.length - 1 - cfg.momentumDays]!;
  if (last.time - prev.time !== cfg.momentumDays * 86400) throw new ScoutError("candele giornaliere con buchi");
  return round(last.close / prev.close - 1, cfg.momentumDecimals);
}

// Rango di gara: valori uguali, stesso rango (1, 1, 3).
function ranks<T>(items: T[], value: (x: T) => number): Map<T, number> {
  const out = new Map<T, number>();
  for (const x of items) out.set(x, 1 + items.filter((y) => value(y) > value(x)).length);
  return out;
}

// Ordina le coppie con momentum già calcolato (> 0). Punteggio = media dei due ranghi; spareggio: turnover, momentum, nome.
export function rankPairs(items: (Pair & { momentum7: number })[]): Scored[] {
  const rm = ranks(items, (x) => x.momentum7);
  const rt = ranks(items, (x) => x.turnover24h);
  return items
    .map((x) => ({ ...x, rankMomentum: rm.get(x)!, rankTurnover: rt.get(x)!, score: (rm.get(x)! + rt.get(x)!) / 2 }))
    .sort((a, b) => a.score - b.score || b.turnover24h - a.turnover24h || b.momentum7 - a.momentum7 || (a.symbol < b.symbol ? -1 : a.symbol > b.symbol ? 1 : 0));
}

const pct = (x: number) => `${x >= 0 ? "+" : ""}${(x * 100).toFixed(2)}%`;
export const motivoDi = (c: Scored) =>
  `${c.coin}: momentum 7 giorni ${pct(c.momentum7)}, turnover 24h ${Math.round(c.turnover24h)} USDC, spread ${c.spreadBp.toFixed(1)} punti base, ` +
  `piazzamenti ${c.rankMomentum} (momentum) e ${c.rankTurnover} (volume)`;

// --- Parte di rete ---

export interface ScoutOpts {
  fetch?: (url: string, init?: RequestInit) => Promise<Response>;
  now?: () => Date;
  baseUrl?: string;
  timeoutMs?: number;
  gapMs?: number;
  coins?: readonly string[];
  osservate?: readonly string[]; // coin già scelte nelle settimane passate, le passa chi chiama
  cfg?: ScoutCfg;
}

let lastRequestAt = 0;
async function throttle(gapMs: number) {
  const wait = lastRequestAt + gapMs - Date.now();
  lastRequestAt = Math.max(Date.now(), lastRequestAt + gapMs);
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
}

async function get(path: string, o: ScoutOpts): Promise<any> {
  await throttle(o.gapMs ?? config.market.minRequestGapMs);
  let res: Response;
  try {
    res = await (o.fetch ?? fetch)((o.baseUrl ?? config.market.baseUrl) + path, { signal: AbortSignal.timeout(o.timeoutMs ?? config.market.timeoutMs) });
  } catch (e: any) {
    throw new ScoutError(`rete/timeout verso l'exchange: ${e?.name ?? "errore"}`);
  }
  if (res.status === 429) throw new ScoutError("troppe richieste all'exchange (HTTP 429)");
  let body: any;
  try { body = await res.json(); } catch { throw new ScoutError(`risposta non leggibile (HTTP ${res.status})`); }
  if (!res.ok || body?.retCode !== 0) throw new ScoutError(`exchange: ${body?.retMsg ?? "HTTP " + res.status} (codice ${body?.retCode ?? res.status})`);
  return body.result;
}

// Candele giornaliere chiuse, dalla più vecchia. Quella in corso (apertura + 24 ore nel futuro) si scarta.
export async function fetchDailyClosed(symbol: string, o: ScoutOpts = {}): Promise<Candle[]> {
  const cfg = o.cfg ?? config.scout;
  const result = await get(`/v5/market/kline?category=spot&symbol=${symbol}&interval=D&limit=${cfg.klineLimit}`, o);
  const rows = result?.list;
  if (!Array.isArray(rows)) throw new ScoutError(`nessuna candela giornaliera per ${symbol}`);
  const parsed = rows.map(parseKline);
  if (parsed.some((c) => c === null)) throw new ScoutError(`candele giornaliere malformate per ${symbol}`);
  const sorted = (parsed as Candle[]).sort((a, b) => a.time - b.time);
  for (let i = 1; i < sorted.length; i++) if (sorted[i]!.time === sorted[i - 1]!.time) throw new ScoutError(`candele giornaliere duplicate per ${symbol}`);
  const nowMs = (o.now?.() ?? new Date()).getTime();
  return sorted.filter((c) => (c.time + 86400) * 1000 <= nowMs);
}

export async function runScout(o: ScoutOpts = {}): Promise<ScoutResult> {
  const cfg = o.cfg ?? config.scout;
  const inst = await get(`/v5/market/instruments-info?category=spot&limit=1000`, o);
  if (typeof inst?.nextPageCursor === "string" && inst.nextPageCursor !== "") {
    throw new ScoutError("elenco strumenti su più pagine: lo scout non decide su un elenco parziale");
  }
  const instruments = parseInstruments(inst?.list);
  const tk = await get(`/v5/market/tickers?category=spot`, o);
  const tickers = parseTickers(tk?.list);

  const { universo, passate, scartate } = filterPairs(instruments, tickers, { coins: o.coins, osservate: o.osservate, cfg });
  const conMomentum: (Pair & { momentum7: number })[] = [];
  for (const p of passate) {
    const m = momentum(await fetchDailyClosed(p.symbol, o), cfg);
    if (m === null) scartate.storia_breve++;
    else if (!(m > 0)) scartate.momentum_non_positivo++;
    else conMomentum.push({ ...p, momentum7: m });
  }
  const ordinate = rankPairs(conMomentum);
  if (ordinate.length === 0) {
    const dettaglio = STADI.filter((s) => scartate[s] > 0).map((s) => `${s} ${scartate[s]}`).join(", ");
    return { esito: "nessuna", candidata: null, riserve: [], universo, scartate, motivo: `nessuna candidata su ${universo} coppie USDC (${dettaglio || "nessuno scarto"})` };
  }
  const [candidata, ...resto] = ordinate;
  return { esito: "candidata", candidata: candidata!, riserve: resto.slice(0, cfg.riserve), universo, scartate, motivo: motivoDi(candidata!) };
}
