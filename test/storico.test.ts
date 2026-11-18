import { describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MarketError, fetchCandles, fetchKlinePage } from "../src/mercato.ts";
import { caricaStorico, scaricaStorico, trovaBuchi } from "../src/storico.ts";

const H = 3600;
const NOW = new Date("2026-11-03T12:30:00Z");
const T0 = Date.parse("2026-10-01T00:00:00Z") / 1000;
const row = (t: number) => [String(t * 1000), "100", "110", "90", "105", "5", "0"];
const reply = (tempi: number[]) =>
  new Response(JSON.stringify({ retCode: 0, retMsg: "OK", result: { list: [...tempi].sort((a, b) => b - a).map(row) } }));
const dir = () => mkdtempSync(join(tmpdir(), "storico-"));
const base = { now: () => NOW, gapMs: 0 };

// Exchange finto con una storia di candele orarie: risponde come Bybit a `end` e `limit` (le ultime fino a `end` incluso).
function exchange(tempi: number[], pagina: number, urls: string[] = []) {
  return async (u: string) => {
    urls.push(u);
    const end = new URL(u).searchParams.get("end");
    const fino = end ? Number(end) / 1000 : Infinity;
    return reply(tempi.filter((t) => t <= fino).slice(-pagina));
  };
}
const ore = (n: number, salta: number[] = []) => Array.from({ length: n }, (_, i) => i).filter((i) => !salta.includes(i)).map((i) => T0 + i * H);

describe("storico completo", () => {
  test("fetchKlinePage: pagina vuota è lista vuota, fetchCandles invece lancia", async () => {
    const vuota = async () => reply([]);
    expect(await fetchKlinePage("BTCUSDC", { ...base, fetch: vuota }, { endSec: T0 })).toEqual([]);
    await expect(fetchCandles("BTCUSDC", { ...base, fetch: vuota })).rejects.toThrow(/nessuna candela/);
  });

  test("scarica all'indietro fino alla pagina vuota: tutte le candele, in ordine, senza doppioni", async () => {
    const d = dir();
    const urls: string[] = [];
    const tempi = ore(25);
    const r = await scaricaStorico(d, "BTCUSDC", { ...base, fetch: exchange(tempi, 10, urls) });
    expect(r.candele.map((c) => c.time)).toEqual(tempi);
    expect(r.pagine).toBe(4); // 10 + 10 + 5 + la pagina vuota che chiude
    expect(r.buchi).toEqual([]);
    expect(urls[0]).not.toContain("end="); // la prima richiesta parte da adesso
    expect(urls[1]).toContain(`end=${(tempi[15]! - H) * 1000}`); // poi dalla candela prima della più vecchia avuta
    expect(caricaStorico(d, "BTCUSDC").map((c) => c.time)).toEqual(tempi);
  });

  test("pagine che si sovrappongono non lasciano doppioni", async () => {
    // Exchange che a ogni pagina ripete anche la candela successiva a `end`.
    const tempi = ore(12);
    const f = async (u: string) => {
      const end = new URL(u).searchParams.get("end");
      const fino = end ? Number(end) / 1000 + H : Infinity;
      const pagina = tempi.filter((t) => t <= fino).slice(-5);
      return reply(end && pagina.length === 1 ? [] : pagina);
    };
    const r = await scaricaStorico(dir(), "ETHUSDC", { ...base, fetch: f });
    expect(r.candele.map((c) => c.time)).toEqual(tempi);
  });

  test("le ore mancanti sono segnalate, non riempite", async () => {
    const r = await scaricaStorico(dir(), "SOLUSDC", { ...base, fetch: exchange(ore(12, [4, 5, 9]), 5) });
    expect(r.candele.length).toBe(9);
    expect(r.buchi).toEqual([
      { dopo: T0 + 3 * H, prima: T0 + 6 * H, mancanti: 2 },
      { dopo: T0 + 8 * H, prima: T0 + 10 * H, mancanti: 1 },
    ]);
    expect(trovaBuchi([], H)).toEqual([]);
  });

  test("errore di rete a metà: lancia e non scrive uno storico a metà", async () => {
    const d = dir();
    let n = 0;
    const buono = exchange(ore(25), 10);
    const f = async (u: string) => { if (++n === 2) throw new Error("giù"); return buono(u); };
    await expect(scaricaStorico(d, "BTCUSDC", { ...base, fetch: f })).rejects.toThrow(MarketError);
    expect(existsSync(join(d, "candles", "BTCUSDC.json"))).toBe(false);
    expect(caricaStorico(d, "BTCUSDC")).toEqual([]);
  });

  test("exchange che ignora `end`: si ferma invece di girare per sempre", async () => {
    const f = async () => reply(ore(5));
    await expect(scaricaStorico(dir(), "BTCUSDC", { ...base, fetch: f })).rejects.toThrow(/fuori intervallo/);
    const d = dir();
    await expect(scaricaStorico(d, "BTCUSDC", { ...base, fetch: exchange(ore(25), 10) }, 2)).rejects.toThrow(/oltre 2 pagine/);
    expect(existsSync(join(d, "candles", "BTCUSDC.json"))).toBe(false);
  });

  test("storia vuota: errore, non un file vuoto", async () => {
    await expect(scaricaStorico(dir(), "XUSDC", { ...base, fetch: async () => reply([]) })).rejects.toThrow(/nessuna candela/);
  });
});
