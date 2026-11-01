import { describe, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MarketError, fetchCandles, fetchPrice, loadCandles, parseKline, updateCandles } from "../src/mercato.ts";

const H = 3600;
// 2026-11-03 12:30 UTC: la candela delle 12:00 è ancora aperta, quella delle 11:00 è chiusa.
const NOW = new Date("2026-11-03T12:30:00Z");
const T0 = Date.parse("2026-11-03T00:00:00Z") / 1000;
const row = (t: number, o = 100, h = 110, l = 90, c = 105, v = 5) => [String(t * 1000), String(o), String(h), String(l), String(c), String(v), "0"];
// Bybit risponde dalla più recente alla più vecchia.
const reply = (rows: unknown[][]) => new Response(JSON.stringify({ retCode: 0, retMsg: "OK", result: { list: [...rows].reverse() } }));
const hours = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => row(T0 + (from + i) * H));
const dir = () => mkdtempSync(join(tmpdir(), "mercato-"));
const base = { now: () => NOW, gapMs: 0 };

describe("mercato (dati Bybit)", () => {
  test("parseKline: campi nell'ordine giusto, tempo in secondi", () => {
    expect(parseKline(["1793548800000", "1", "4", "0.5", "3", "7", "9"])).toEqual({ open: 1, high: 4, low: 0.5, close: 3, volume: 7, time: 1793548800 });
  });

  test("parseKline rifiuta massimo/minimo scambiati, NaN e valori non positivi", () => {
    expect(parseKline(["1793548800000", "1", "0.5", "4", "3", "7"])).toBeNull(); // high < low
    expect(parseKline(["1793548800000", "1", "4", "0.5", "x", "7"])).toBeNull();
    expect(parseKline(["1793548800000", "0", "4", "0.5", "3", "7"])).toBeNull();
    expect(parseKline(["1793548800000", "1", "4", "0.5", "5", "7"])).toBeNull(); // close sopra il massimo
    expect(parseKline("no")).toBeNull();
  });

  test("fetchCandles: ordine dalla più vecchia, e scarta la candela ancora aperta", async () => {
    const f = async () => reply(hours(8, 12)); // 12:00 è in corso alle 12:30
    const c = await fetchCandles("BTCUSDC", { ...base, fetch: f });
    expect(c.map((x) => x.time)).toEqual([8, 9, 10, 11].map((h) => T0 + h * H));
  });

  test("risposte brutte lanciano MarketError, con messaggio leggibile", async () => {
    const bad = (r: () => Response) => fetchCandles("X", { ...base, fetch: async () => r() });
    await expect(bad(() => new Response(JSON.stringify({ retCode: 10001, retMsg: "Not supported symbols" })))).rejects.toThrow(/Not supported/);
    await expect(bad(() => new Response("<html>"))).rejects.toThrow(MarketError);
    await expect(bad(() => reply([]))).rejects.toThrow(/nessuna candela/);
    await expect(bad(() => reply([row(T0, 100, 90, 110, 105)]))).rejects.toThrow(/malformate/);
    await expect(fetchCandles("X", { ...base, fetch: async () => { throw new Error("giù"); } })).rejects.toThrow(/rete/);
  });

  test("fetchPrice legge l'ultimo prezzo", async () => {
    const f = async () => new Response(JSON.stringify({ retCode: 0, result: { list: [{ lastPrice: "94.65" }] } }));
    expect(await fetchPrice("SOLUSDC", { ...base, fetch: f })).toBe(94.65);
    const none = async () => new Response(JSON.stringify({ retCode: 0, result: { list: [] } }));
    await expect(fetchPrice("SOLUSDC", { ...base, fetch: none })).rejects.toThrow(MarketError);
  });

  test("updateCandles: la seconda volta chiede solo le nuove, senza doppioni", async () => {
    const d = dir();
    const urls: string[] = [];
    const f = (to: number) => async (u: string) => { urls.push(u); return reply(hours(0, to)); };
    const a = await updateCandles(d, "ETHUSDC", { ...base, fetch: f(5) }); // candele 0..5
    expect(a.candles.length).toBe(6);
    expect(a.added).toBe(6);
    const b = await updateCandles(d, "ETHUSDC", { ...base, fetch: f(8) }); // candele 0..8, richiede da 5
    expect(urls[1]).toContain(`start=${(T0 + 5 * H) * 1000}`);
    expect(b.candles.map((x) => x.time)).toEqual(Array.from({ length: 9 }, (_, i) => T0 + i * H));
    expect(b.added).toBe(3);
    expect(loadCandles(d, "ETHUSDC").length).toBe(9);
  });

  test("conserva al massimo le ultime N candele", async () => {
    const d = dir();
    const r = await updateCandles(d, "BTCUSDC", { ...base, maxCandles: 4, fetch: async () => reply(hours(0, 10)) });
    expect(r.candles.map((x) => x.time)).toEqual([7, 8, 9, 10].map((h) => T0 + h * H));
  });

  test("errore di rete: non lancia, restituisce le candele che ha e l'errore", async () => {
    const d = dir();
    await updateCandles(d, "SOLUSDC", { ...base, fetch: async () => reply(hours(0, 4)) });
    const r = await updateCandles(d, "SOLUSDC", { ...base, fetch: async () => { throw new Error("giù"); } });
    expect(r.error).toMatch(/rete/);
    expect(r.candles.length).toBe(5);
    expect(r.added).toBe(0);
  });

  test("buco troppo grande (macchina spenta): riparte da zero, senza candele scollegate", async () => {
    const d = dir();
    await updateCandles(d, "BTCUSDC", { ...base, now: () => new Date((T0 + 6 * H) * 1000 + 1800_000), fetch: async () => reply(hours(0, 5)) });
    const r = await updateCandles(d, "BTCUSDC", { ...base, fetch: async () => reply(hours(9, 12)) }); // 6..8 mancano
    expect(r.candles.map((x) => x.time)).toEqual([9, 10, 11].map((h) => T0 + h * H));
  });

  test("file corrotto = nessuna candela: si riscarica", async () => {
    const d = dir();
    mkdirSync(join(d, "candles"), { recursive: true });
    writeFileSync(join(d, "candles", "BTCUSDC.json"), '[{"open":1,"hi');
    expect(loadCandles(d, "BTCUSDC")).toEqual([]);
    const r = await updateCandles(d, "BTCUSDC", { ...base, fetch: async () => reply(hours(0, 5)) });
    expect(r.candles.length).toBe(6);
  });

  test("al massimo una richiesta ogni gapMs, anche se partono insieme", async () => {
    const times: number[] = [];
    const f = async () => { times.push(Date.now()); return reply(hours(0, 5)); };
    await Promise.all([1, 2, 3].map(() => fetchCandles("BTCUSDC", { ...base, gapMs: 40, fetch: f })));
    expect(times[1]! - times[0]!).toBeGreaterThanOrEqual(35);
    expect(times[2]! - times[1]!).toBeGreaterThanOrEqual(35);
  });

  test("nessuna chiave né header di autenticazione nelle richieste", async () => {
    let seen: RequestInit | undefined;
    await fetchCandles("BTCUSDC", { ...base, fetch: async (_u, init) => { seen = init; return reply(hours(0, 5)); } });
    expect(JSON.stringify(seen?.headers ?? {})).not.toMatch(/key|sign|auth/i);
  });
});
