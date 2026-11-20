import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { config } from "./config.ts";
import type { Candle } from "./types.ts";

// L'unico punto che parla con l'exchange per i dati. Endpoint pubblici: nessuna chiave, nessuna firma.

export class MarketError extends Error {}
// Limite di frequenza superato (HTTP 429 o codice 10006): chi chiama deve fermarsi, non riprovare a raffica.
export class RateLimitError extends MarketError {}
// L'exchange ha risposto 200 ma con un codice d'errore (es. simbolo non supportato): riguarda quella richiesta, non la rete.
export class ExchangeError extends MarketError {}

export interface MarketOpts {
  fetch?: (url: string, init?: RequestInit) => Promise<Response>;
  now?: () => Date;
  baseUrl?: string;
  interval?: string;
  timeoutMs?: number;
  gapMs?: number;
  maxCandles?: number;
}

export const symbolOf = (coin: string, quote: string = config.market.quote) => `${coin}${quote}`;

function intervalSec(interval: string): number {
  const m = Number(interval);
  if (!Number.isInteger(m) || m <= 0) throw new MarketError(`intervallo non valido: ${interval}`);
  return m * 60;
}

const num = (x: unknown) => (typeof x === "string" && x.trim() !== "" ? Number(x) : NaN);

// Riga Bybit: [apertura ms, open, high, low, close, volume, turnover]. Null se non è una candela sensata.
export function parseKline(row: unknown): Candle | null {
  if (!Array.isArray(row) || row.length < 6) return null;
  const [t, open, high, low, close, volume] = [num(row[0]), num(row[1]), num(row[2]), num(row[3]), num(row[4]), num(row[5])];
  const all = [t, open, high, low, close, volume];
  if (!all.every(Number.isFinite) || open <= 0 || high <= 0 || low <= 0 || close <= 0 || volume < 0) return null;
  // Massimo e minimo scambiati è un errore silenzioso: lo si scopre dai risultati, quindi qui si rifiuta.
  if (high < Math.max(open, close) || low > Math.min(open, close) || high < low) return null;
  return { open, high, low, close, volume, time: Math.floor(t / 1000) };
}

// Una candela è chiusa solo quando il suo intervallo è finito.
export const closedOnly = (candles: Candle[], nowMs: number, intSec: number) =>
  candles.filter((c) => (c.time + intSec) * 1000 <= nowMs);

let lastRequestAt = 0;
// Un solo stato per tutto il processo: mercato e scout condividono il limite di una richiesta al secondo.
export async function throttle(gapMs: number) {
  const wait = lastRequestAt + gapMs - Date.now();
  lastRequestAt = Math.max(Date.now(), lastRequestAt + gapMs); // prenota il posto prima di aspettare
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
}

export async function get(path: string, o: MarketOpts): Promise<any> {
  const m = config.market;
  await throttle(o.gapMs ?? m.minRequestGapMs);
  let res: Response;
  try {
    res = await (o.fetch ?? fetch)((o.baseUrl ?? m.baseUrl) + path, { signal: AbortSignal.timeout(o.timeoutMs ?? m.timeoutMs) });
  } catch (e: any) {
    throw new MarketError(`rete/timeout verso l'exchange: ${e?.name ?? "errore"}`);
  }
  if (res.status === 429) throw new RateLimitError("troppe richieste all'exchange (HTTP 429)");
  let body: any;
  try { body = await res.json(); } catch { throw new MarketError(`risposta non leggibile (HTTP ${res.status})`); }
  if (!res.ok || body?.retCode !== 0) {
    const msg = `exchange: ${body?.retMsg ?? "HTTP " + res.status} (codice ${body?.retCode ?? res.status})`;
    if (body?.retCode === 10006) throw new RateLimitError(msg);
    throw new (res.ok ? ExchangeError : MarketError)(msg);
  }
  return body.result;
}

// Una pagina di candele chiuse (al massimo 1000), dalla più vecchia alla più recente. Lista vuota se nell'intervallo
// chiesto non c'è niente: per chi scarica lo storico all'indietro è la fine della storia, non un errore.
// Bybit (verificato su api.bybit.eu il 2026-11-14): con solo `start` dà le prime candele da lì in avanti, con solo `end`
// le ultime fino a lì (estremo incluso).
export async function fetchKlinePage(symbol: string, o: MarketOpts = {}, range: KlineRange = {}): Promise<Candle[]> {
  return (await klinePage(symbol, o, range)).candles;
}

export type KlineRange = { startSec?: number; endSec?: number; limit?: number };

// `righe` è quante candele ha mandato l'exchange, prima di scartare quella ancora aperta.
async function klinePage(symbol: string, o: MarketOpts, range: KlineRange): Promise<{ candles: Candle[]; righe: number }> {
  const m = config.market;
  const interval = o.interval ?? m.interval;
  const intSec = intervalSec(interval);
  const limit = Math.min(1000, range.limit ?? o.maxCandles ?? m.maxCandles);
  const q = `category=spot&symbol=${symbol}&interval=${interval}&limit=${limit}` +
    (range.startSec ? `&start=${range.startSec * 1000}` : "") +
    (range.endSec ? `&end=${range.endSec * 1000}` : "");
  const result = await get(`/v5/market/kline?${q}`, o);
  const rows = result?.list;
  if (!Array.isArray(rows)) throw new MarketError(`nessuna candela per ${symbol}`);
  const parsed = rows.map(parseKline);
  if (parsed.some((c) => c === null)) throw new MarketError(`candele malformate per ${symbol}`);
  const sorted = (parsed as Candle[]).sort((a, b) => a.time - b.time);
  return { candles: closedOnly(sorted, (o.now?.() ?? new Date()).getTime(), intSec), righe: rows.length };
}

// Candele chiuse, dalla più vecchia alla più recente. `sinceSec`: apertura (secondi) da cui scaricare.
export async function fetchCandles(symbol: string, o: MarketOpts = {}, sinceSec?: number): Promise<Candle[]> {
  const page = await klinePage(symbol, o, { startSec: sinceSec });
  // Qui una risposta vuota è un guasto: il ciclo si aspetta sempre almeno una candela, anche solo quella in corso.
  if (page.righe === 0) throw new MarketError(`nessuna candela per ${symbol}`);
  return page.candles;
}

export async function fetchPrice(symbol: string, o: MarketOpts = {}): Promise<number> {
  const result = await get(`/v5/market/tickers?category=spot&symbol=${symbol}`, o);
  const px = num(result?.list?.[0]?.lastPrice);
  if (!(px > 0)) throw new MarketError(`prezzo non disponibile per ${symbol}`);
  return px;
}

// --- Candele già scaricate: stanno nel file, non solo in memoria. ---

const candlesFile = (dir: string, symbol: string) => join(dir, "candles", `${symbol}.json`);

// File corrotto o con candele non valide = nessuna candela: si riscarica.
export function loadCandles(dir: string, symbol: string): Candle[] {
  const f = candlesFile(dir, symbol);
  if (!existsSync(f)) return [];
  try {
    const list = JSON.parse(readFileSync(f, "utf8"));
    if (!Array.isArray(list)) return [];
    const ok = list.every((c) => c && [c.open, c.high, c.low, c.close, c.volume, c.time].every(Number.isFinite));
    return ok ? list : [];
  } catch {
    return [];
  }
}

export function saveCandles(dir: string, symbol: string, candles: Candle[]) {
  mkdirSync(join(dir, "candles"), { recursive: true });
  const f = candlesFile(dir, symbol);
  const tmp = f + `.tmp-${process.pid}`;
  writeFileSync(tmp, JSON.stringify(candles));
  renameSync(tmp, f);
}

export interface UpdateResult {
  candles: Candle[];
  added: number;
  error?: string;
}

// Scarica solo le candele nuove. Se la rete singhiozza non lancia: restituisce quelle che ha e l'errore.
export async function updateCandles(dir: string, symbol: string, o: MarketOpts = {}): Promise<UpdateResult> {
  const m = config.market;
  const max = o.maxCandles ?? m.maxCandles;
  const intSec = intervalSec(o.interval ?? m.interval);
  const stored = loadCandles(dir, symbol);
  const last = stored[stored.length - 1];
  try {
    const fresh = await fetchCandles(symbol, o, last?.time);
    // Se le nuove non si agganciano alle vecchie (macchina spenta a lungo) si riparte da zero: niente buchi.
    const connected = last && fresh.length > 0 && fresh[0]!.time <= last.time + intSec;
    const known = new Set(connected ? stored.map((c) => c.time) : []);
    const byTime = new Map<number, Candle>((connected ? stored : []).map((c) => [c.time, c]));
    for (const c of fresh) byTime.set(c.time, c);
    const merged = [...byTime.values()].sort((a, b) => a.time - b.time).slice(-max);
    if (merged.length) saveCandles(dir, symbol, merged);
    return { candles: merged, added: fresh.filter((c) => !known.has(c.time)).length };
  } catch (e: any) {
    return { candles: stored, added: 0, error: String(e?.message ?? e) };
  }
}
