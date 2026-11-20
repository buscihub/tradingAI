import { describe, expect, test } from "bun:test";
import { config } from "../src/config.ts";
import { RateLimitError, fetchPrice } from "../src/mercato.ts";
import {
  ScoutError, filterPairs, looksStable, momentum, parseInstruments, parseTickers, rankPairs, runScout, fetchDailyClosed,
  type Instrument, type Ticker,
} from "../src/scout.ts";
import type { Candle } from "../src/types.ts";

// Nessuna rete: fetch finto che risponde come Bybit (formato osservato su api.bybit.eu il 2026-11-18).
const DAY = 86400;
const NOW = new Date("2026-11-20T10:00:00Z");
const D0 = Date.parse("2026-11-20T00:00:00Z") / 1000; // candela di oggi, ancora in corso
const base = { now: () => NOW, gapMs: 0 };

const inst = (coin: string, extra: Record<string, unknown> = {}) => ({
  symbol: `${coin}USDC`, baseCoin: coin, quoteCoin: "USDC", status: "Trading", innovation: "0", stTag: "0", ...extra,
});
const tick = (coin: string, extra: Record<string, unknown> = {}) => ({
  symbol: `${coin}USDC`, lastPrice: "10", bid1Price: "9.998", ask1Price: "10.002", highPrice24h: "10.8", lowPrice24h: "9.4",
  price24hPcnt: "0.01", turnover24h: "50000", volume24h: "5000", ...extra,
});
// Una candela giornaliera: tempo in secondi, chiusura c.
const krow = (t: number, c: number) => [String(t * 1000), String(c), String(c * 1.01), String(c * 0.99), String(c), "100", "1000"];
// n candele chiuse (le ultime n giorni prima di oggi) piatte a 100, l'ultima chiusa a 100*(1+m), più quella in corso. Dalla più recente.
function daily(n: number, m: number, inCorso = 1) {
  const rows: unknown[][] = [];
  for (let k = n; k >= 1; k--) rows.push(krow(D0 - k * DAY, k === 1 ? 100 * (1 + m) : 100));
  if (inCorso) rows.push(krow(D0, 999)); // quella in corso ha un valore folle: non deve contare
  return rows.reverse();
}
const ok = (result: unknown) => new Response(JSON.stringify({ retCode: 0, retMsg: "OK", result }));

interface Mondo { instruments: unknown[]; tickers: unknown[]; klines: Record<string, unknown[][] | (() => Response)>; cursor?: string }
function finto(w: Mondo) {
  const calls: string[] = [];
  const f = async (url: string) => {
    calls.push(url.replace("https://api.bybit.eu", ""));
    if (url.includes("instruments-info")) return ok({ category: "spot", list: w.instruments, nextPageCursor: w.cursor ?? "" });
    if (url.includes("/tickers")) return ok({ category: "spot", list: w.tickers });
    const sym = /symbol=(\w+)/.exec(url)![1]!;
    const k = w.klines[sym];
    if (typeof k === "function") return k();
    if (!k) return new Response(JSON.stringify({ retCode: 10001, retMsg: "Not supported symbols" }));
    return ok({ category: "spot", symbol: sym, list: k });
  };
  return { f, calls };
}
// Un mondo con tre candidate valide (A, B, C) più le zavorre che il filtro deve scartare.
function mondo(): Mondo {
  return {
    instruments: [inst("BTC"), inst("AAA"), inst("BBB"), inst("CCC")],
    tickers: [tick("BTC", { turnover24h: "9000000" }), tick("AAA", { turnover24h: "30000" }), tick("BBB", { turnover24h: "90000" }), tick("CCC", { turnover24h: "60000" })],
    klines: { AAAUSDC: daily(35, 0.5), BBBUSDC: daily(35, 0.1), CCCUSDC: daily(35, 0.3) },
  };
}

describe("scout: filtro", () => {
  const I = (coin: string, e: Record<string, unknown> = {}) => parseInstruments([inst(coin, e)])[0]!;
  const run = (instruments: Instrument[], tickers: Ticker[], o = {}) => filterPairs(instruments, new Map(tickers.map((t) => [t.symbol, t])), o);
  const T = (coin: string, e: Record<string, unknown> = {}) => [...parseTickers([tick(coin, e)]).values()][0]!;

  test("coppia buona passa, con turnover e spread misurati", () => {
    const r = run([I("AAA")], [T("AAA")]);
    expect(r.passate.map((p) => p.symbol)).toEqual(["AAAUSDC"]);
    expect(r.passate[0]!.spreadBp).toBeCloseTo(4, 1); // (0,004 / 10) = 4 punti base
  });

  test("scarta e conta a ogni stadio, con la quota diversa da USDC fuori dall'universo", () => {
    const eur = { symbol: "AAAEUR", baseCoin: "AAA", quoteCoin: "EUR", status: "Trading" };
    const instruments = parseInstruments([
      inst("BTC"), inst("OLD"), inst("HALT", { status: "Closed" }), inst("RISK", { stTag: "1" }), inst("NEW", { innovation: "1" }),
      inst("EURC"), inst("STB"), inst("NODATA"), inst("THIN"), inst("WIDE"), inst("OK"), eur,
    ]);
    const tickers = ["BTC", "OLD", "HALT", "RISK", "NEW", "EURC", "STB", "THIN", "WIDE", "OK"].map((c) => T(c));
    tickers[6] = T("STB", { lastPrice: "1.0001", highPrice24h: "1.003", lowPrice24h: "0.999" }); // non in lista, ma sembra stabile
    tickers[7] = T("THIN", { turnover24h: "24999.99" });
    tickers[8] = T("WIDE", { bid1Price: "9.95", ask1Price: "10.0451" }); // circa 95 punti base
    const r = run(instruments, tickers, { osservate: ["old"] });
    expect(r.universo).toBe(11);
    expect(r.passate.map((p) => p.coin)).toEqual(["OK"]);
    expect(r.scartate).toMatchObject({
      gia_nel_portafoglio: 1, gia_osservata: 1, non_in_trading: 1, etichetta_rischio: 2, stablecoin: 2, dati_mancanti: 1,
      turnover_basso: 1, spread_largo: 1,
    });
  });

  test("soglie ai bordi: turnover uguale al minimo passa, spread uguale al massimo passa", () => {
    const min = config.scout.turnoverMinUsdc;
    const r = run([I("AAA"), I("BBB")], [
      T("AAA", { turnover24h: String(min) }),
      T("BBB", { bid1Price: "9.975", ask1Price: "10.025" }), // 0,05 su 10 = 50 punti base
    ]);
    expect(r.passate).toHaveLength(2);
  });

  test("campi mancanti o assurdi: dati_mancanti, mai un numero inventato", () => {
    const rotti = [
      T("AAA", { turnover24h: undefined }), T("BBB", { ask1Price: "abc" }), T("CCC", { bid1Price: "0" }),
      T("DDD", { bid1Price: "10.1", ask1Price: "10" }), // ask sotto bid
      T("EEE", { lastPrice: "" }),
    ];
    const r = run(["AAA", "BBB", "CCC", "DDD", "EEE", "FFF"].map((c) => I(c)), rotti); // FFF senza ticker
    expect(r.passate).toHaveLength(0);
    expect(r.scartate.dati_mancanti).toBe(6);
  });

  test("regola di sicurezza sulle stablecoin: range stretto sì, ma solo con prezzo vicino a 1", () => {
    expect(looksStable(T("X", { lastPrice: "1.0", highPrice24h: "1.003", lowPrice24h: "0.999" }))).toBe(true);
    expect(looksStable(T("X", { lastPrice: "50", highPrice24h: "50.1", lowPrice24h: "49.95" }))).toBe(false); // ferma ma non è un dollaro
    expect(looksStable(T("X", { lastPrice: "1.0", highPrice24h: "1.05", lowPrice24h: "0.97" }))).toBe(false); // range 8%
  });

  test("lista stablecoin senza distinzione di maiuscole", () => {
    const r = run([I("usdt")], [T("usdt")]);
    expect(r.scartate.stablecoin).toBe(1);
  });
});

describe("scout: bordi", () => {
  const T = (e: Record<string, unknown>) => [...parseTickers([tick("X", e)]).values()][0]!;
  test("stablecoin: prezzo 0,90 e 1,15 inclusi, range esattamente 1% escluso", () => {
    expect(looksStable(T({ lastPrice: "0.9", highPrice24h: "0.9", lowPrice24h: "0.9" }))).toBe(true);
    expect(looksStable(T({ lastPrice: "1.15", highPrice24h: "1.15", lowPrice24h: "1.15" }))).toBe(true);
    expect(looksStable(T({ lastPrice: "0.8999", highPrice24h: "0.8999", lowPrice24h: "0.8999" }))).toBe(false);
    expect(looksStable(T({ lastPrice: "1.1501", highPrice24h: "1.1501", lowPrice24h: "1.1501" }))).toBe(false);
    // range (1,01 - 1,00) / 1,0 = 1% esatto: la regola dice "sotto l'1%", quindi non scatta.
    expect(looksStable(T({ lastPrice: "1.0", highPrice24h: "1.0100", lowPrice24h: "1.0" }))).toBe(false);
    expect(looksStable(T({ lastPrice: "1.0", highPrice24h: "1.0099", lowPrice24h: "1.0" }))).toBe(true);
  });
  test("looksStable con prezzo zero: no, senza dividere per zero", () => {
    expect(looksStable(T({ lastPrice: "0", highPrice24h: "0", lowPrice24h: "0" }))).toBe(false);
  });
  test("momentum arrotondato a zero (sotto 0,00005) = scartata come non positivo", async () => {
    const m = mondo(); m.klines = { AAAUSDC: daily(35, 0.00004), BBBUSDC: daily(35, 0.00004), CCCUSDC: daily(35, 0.00004) };
    const r = await runScout({ ...base, fetch: finto(m).f });
    expect(r.esito).toBe("nessuna");
    expect(r.scartate.momentum_non_positivo).toBe(3);
  });
  test("candela chiusa esattamente all'istante 'adesso': conta come chiusa", async () => {
    const rows = [krow(D0 - DAY, 100), krow(D0 - 2 * DAY, 100)]; // quella di ieri chiude esattamente a D0
    const mk = () => finto({ ...mondo(), klines: { AAAUSDC: rows } }).f;
    const c = await fetchDailyClosed("AAAUSDC", { now: () => new Date(D0 * 1000), gapMs: 0, fetch: mk() });
    expect(c.map((x) => x.time)).toEqual([D0 - 2 * DAY, D0 - DAY]);
    const prima = await fetchDailyClosed("AAAUSDC", { now: () => new Date(D0 * 1000 - 1), gapMs: 0, fetch: mk() });
    expect(prima.map((x) => x.time)).toEqual([D0 - 2 * DAY]);
  });
});

describe("scout: limite di frequenza condiviso con il mercato", () => {
  test("richieste dello scout e del mercato, anche in parallelo, rispettano lo stesso intervallo", async () => {
    const gap = 80;
    const stamps: number[] = [];
    const f = async (url: string) => {
      stamps.push(Date.now());
      if (url.includes("symbol=")) return ok({ list: [{ lastPrice: "10" }] });
      return ok({ list: [] });
    };
    await Promise.all([
      runScout({ now: () => NOW, gapMs: gap, fetch: f }),
      fetchPrice("BTCUSDC", { gapMs: gap, fetch: f }),
      runScout({ now: () => NOW, gapMs: gap, fetch: f }),
    ]);
    expect(stamps.length).toBe(5); // 2 + 1 + 2
    const sorted = [...stamps].sort((a, b) => a - b);
    for (let i = 1; i < sorted.length; i++) expect(sorted[i]! - sorted[i - 1]!).toBeGreaterThanOrEqual(gap - 15);
  });
});

describe("scout: parsing", () => {
  test("strumento malformato o duplicato = errore, non scarto", () => {
    expect(() => parseInstruments([{ symbol: "X" }])).toThrow(ScoutError);
    expect(() => parseInstruments([inst("A"), inst("A")])).toThrow(/duplicato/);
    expect(() => parseInstruments("no")).toThrow(ScoutError);
    expect(() => parseInstruments([inst("A", { stTag: 1 })])).toThrow(ScoutError);
  });
  test("ticker duplicato o riga senza symbol = errore", () => {
    expect(() => parseTickers([tick("A"), tick("A")])).toThrow(/duplicato/);
    expect(() => parseTickers([{ lastPrice: "1" }])).toThrow(ScoutError);
    expect(() => parseTickers(undefined)).toThrow(ScoutError);
  });
  test("innovation e stTag assenti valgono 'nessuna etichetta'", () => {
    const { innovation, stTag, ...senza } = inst("A");
    expect(parseInstruments([senza])[0]).toMatchObject({ innovation: "0", stTag: "0" });
  });
});

describe("scout: momentum e ordinamento", () => {
  const candles = (n: number, closeOf: (i: number) => number): Candle[] =>
    Array.from({ length: n }, (_, i) => ({ time: D0 - (n - i) * DAY, open: 1, high: 1e9, low: 0.001, close: closeOf(i), volume: 1 }));

  test("momentum = chiusura ultima / chiusura di 7 giorni prima - 1, arrotondato a 4 decimali", () => {
    const c = candles(30, (i) => (i === 29 ? 123.456789 : i === 22 ? 100 : 50));
    expect(momentum(c)).toBe(0.2346); // 0,23456789 -> 0,2346
  });
  test("meno di 30 candele chiuse = storia breve (null); 30 bastano", () => {
    expect(momentum(candles(29, () => 100))).toBeNull();
    expect(momentum(candles(30, () => 100))).toBe(0);
  });
  test("buco fra le due candele usate = errore, non un momentum sbagliato", () => {
    const c = candles(31, () => 100);
    c.splice(25, 1); // manca un giorno dentro la finestra
    expect(() => momentum(c)).toThrow(/buchi/);
  });

  const P = (coin: string, momentum7: number, turnover24h: number) => ({ symbol: `${coin}USDC`, coin, last: 1, spreadBp: 1, momentum7, turnover24h });

  test("punteggio = media dei ranghi; a parità vince il turnover, poi il momentum, poi il nome", () => {
    // A: momentum 1°, volume 3°; B: 3°, 1°; C: 2°, 2°. Tutte a 2: decide il turnover.
    const r = rankPairs([P("AAA", 0.5, 30000), P("BBB", 0.1, 90000), P("CCC", 0.3, 60000)]);
    expect(r.map((x) => x.coin)).toEqual(["BBB", "CCC", "AAA"]);
    expect(r.every((x) => x.score === 2)).toBe(true);
    // Tutto uguale tranne il nome: ordine alfabetico, qualunque sia l'ordine di ingresso.
    const uguali = [P("ZZZ", 0.2, 40000), P("MMM", 0.2, 40000), P("AAA", 0.2, 40000)];
    expect(rankPairs(uguali).map((x) => x.coin)).toEqual(["AAA", "MMM", "ZZZ"]);
    expect(rankPairs([...uguali].reverse()).map((x) => x.coin)).toEqual(["AAA", "MMM", "ZZZ"]);
  });
  test("a parità di punteggio e turnover, il momentum più alto", () => {
    // X: momentum 1°, volume 2°; Y: momentum 2°, volume 1° ... stesso turnover rompe il pareggio con il momentum.
    const r = rankPairs([P("YYY", 0.1, 50000), P("XXX", 0.4, 50000)]);
    expect(r.map((x) => x.coin)).toEqual(["XXX", "YYY"]);
  });
  test("valori uguali hanno lo stesso rango (1, 1, 3)", () => {
    const r = rankPairs([P("AAA", 0.2, 10), P("BBB", 0.2, 20), P("CCC", 0.1, 30)]);
    expect(r.find((x) => x.coin === "AAA")!.rankMomentum).toBe(1);
    expect(r.find((x) => x.coin === "BBB")!.rankMomentum).toBe(1);
    expect(r.find((x) => x.coin === "CCC")!.rankMomentum).toBe(3);
  });
});

describe("scout: giro completo con fetch finto", () => {
  test("sceglie la candidata, due riserve al massimo, e scrive il motivo", async () => {
    const m = mondo();
    m.instruments.push(inst("DDD")); m.tickers.push(tick("DDD", { turnover24h: "40000" })); m.klines.DDDUSDC = daily(35, 0.05);
    const { f, calls } = finto(m);
    const r = await runScout({ ...base, fetch: f });
    expect(r.esito).toBe("candidata");
    expect(r.candidata!.coin).toBe("BBB"); // vedi il test del punteggio: pareggio sciolto dal turnover
    expect(r.riserve).toHaveLength(2);
    expect(r.motivo).toContain("BBB");
    expect(r.motivo).toMatch(/momentum 7 giorni \+10\.00%/);
    expect(r.universo).toBe(5);
    expect(r.scartate.gia_nel_portafoglio).toBe(1);
    // 2 chiamate per l'universo + una candela per ognuna delle 4 sopravvissute, e nessuna per BTC.
    expect(calls).toHaveLength(2 + 4);
    expect(calls.some((c) => c.includes("BTCUSDC"))).toBe(false);
    expect(calls.filter((c) => c.includes("interval=D&limit=40"))).toHaveLength(4);
  });

  test("la candela in corso non conta: il suo valore folle non cambia il momentum", async () => {
    const { f } = finto(mondo());
    const r = await runScout({ ...base, fetch: f });
    expect(r.riserve.concat(r.candidata!).map((x) => x.momentum7).sort()).toEqual([0.1, 0.3, 0.5]);
  });

  test("coin già osservate escluse; stesso input, stesso risultato", async () => {
    const a = await runScout({ ...base, fetch: finto(mondo()).f, osservate: ["BBB"] });
    const b = await runScout({ ...base, fetch: finto(mondo()).f, osservate: ["BBB"] });
    expect(a.candidata!.coin).toBe("CCC");
    expect(a.scartate.gia_osservata).toBe(1);
    expect(a).toEqual(b);
  });

  test("momentum non positivo e storia breve: scartate; se restano zero, esito 'nessuna' col conteggio", async () => {
    const m = mondo();
    m.klines = { AAAUSDC: daily(35, 0), BBBUSDC: daily(35, -0.2), CCCUSDC: daily(20, 0.9) };
    const r = await runScout({ ...base, fetch: finto(m).f });
    expect(r.esito).toBe("nessuna");
    expect(r.candidata).toBeNull();
    expect(r.scartate).toMatchObject({ momentum_non_positivo: 2, storia_breve: 1, gia_nel_portafoglio: 1 });
    expect(r.motivo).toContain("nessuna candidata su 4 coppie");
    expect(r.motivo).toContain("momentum_non_positivo 2");
  });

  test("filtro vuoto: nessuna chiamata di candele", async () => {
    const m = mondo();
    m.tickers = m.tickers.map((t: any) => ({ ...t, turnover24h: "10" }));
    const { f, calls } = finto(m);
    const r = await runScout({ ...base, fetch: f });
    expect(r.esito).toBe("nessuna");
    expect(calls).toHaveLength(2);
  });
});

describe("scout: rompilo, guasti di rete e di dati (lo scout si ferma e lo dice)", () => {
  const stop = (f: (url: string) => Promise<Response>, re: RegExp) => expect(runScout({ ...base, fetch: f })).rejects.toThrow(re);
  const conMondo = (m: Mondo, override: (url: string) => Response | null) => {
    const { f } = finto(m);
    return async (url: string) => override(url) ?? f(url);
  };

  test("timeout / rete caduta", async () => {
    await stop(async () => { throw Object.assign(new Error("t"), { name: "TimeoutError" }); }, /timeout/);
  });
  test("timeout a metà: sulle candele, non solo sull'elenco", async () => {
    await stop(conMondo(mondo(), (u) => { if (u.includes("kline")) throw Object.assign(new Error("t"), { name: "TimeoutError" }); return null; }), /timeout/);
  });
  test("HTTP 429, anche con corpo non JSON", async () => {
    await stop(async () => new Response("slow down", { status: 429 }), /429/);
    await expect(runScout({ ...base, fetch: async () => new Response("", { status: 429 }) })).rejects.toBeInstanceOf(RateLimitError);
    await stop(conMondo(mondo(), (u) => (u.includes("tickers") ? new Response("{}", { status: 429 }) : null)), /429/);
  });
  test("retCode diverso da zero e HTML al posto del JSON", async () => {
    await stop(async () => new Response(JSON.stringify({ retCode: 10006, retMsg: "Too many visits" })), /Too many visits/);
    await stop(async () => new Response("<html>"), /non leggibile/);
  });
  test("elenco strumenti con nextPageCursor: si ferma, non decide su metà elenco", async () => {
    await stop(finto({ ...mondo(), cursor: "page2" }).f, /più pagine/);
  });
  test("elenco troncato o assente", async () => {
    await stop(async () => ok({ category: "spot" }), /elenco strumenti/);
    await stop(conMondo(mondo(), (u) => (u.includes("tickers") ? ok({ category: "spot" }) : null)), /elenco ticker/);
  });
  test("coppie duplicate nell'elenco o nei ticker", async () => {
    const m = mondo(); m.instruments.push(inst("AAA"));
    await stop(finto(m).f, /duplicato/);
    const t = mondo(); t.tickers.push(tick("BBB"));
    await stop(finto(t).f, /duplicato/);
  });
  test("campo mancante in una coppia: scartata come dati_mancanti, il giro continua", async () => {
    const m = mondo(); m.tickers = m.tickers.map((t: any) => (t.symbol === "AAAUSDC" ? { ...t, turnover24h: undefined } : t));
    const r = await runScout({ ...base, fetch: finto(m).f });
    expect(r.scartate.dati_mancanti).toBe(1);
    expect(r.candidata!.coin).toBe("BBB");
  });
  test("strumento senza symbol: errore", async () => {
    const m = mondo(); m.instruments.push({ baseCoin: "ZZZ", quoteCoin: "USDC", status: "Trading" });
    await stop(finto(m).f, /malformato/);
  });
  test("candele anomale su UNA coppia (malformate, lista assente, errore dell'exchange, giorno doppio, buco): scartata come dati_candele, il giro continua", async () => {
    const d = daily(35, 0.5); const g = daily(35, 0.5); g.splice(4, 1); // buco dentro i 7 giorni
    const m = mondo();
    m.klines = {
      AAAUSDC: [["x", "1", "1", "1", "1", "1", "1"]], // malformata
      BBBUSDC: [...d, d[3]!], // giorno doppio
      CCCUSDC: g,
    };
    m.instruments.push(inst("DDD"), inst("EEE"), inst("FFF"));
    m.tickers.push(tick("DDD"), tick("EEE"), tick("FFF"));
    m.klines.DDDUSDC = () => ok({ category: "spot" }); // lista assente
    // EEE: nessuna voce in klines, l'exchange risponde "Not supported symbols" (retCode 10001); FFF: buona.
    m.klines.FFFUSDC = daily(35, 0.2);
    const r = await runScout({ ...base, fetch: finto(m).f });
    expect(r.scartate.dati_candele).toBe(5);
    expect(r.candidata!.coin).toBe("FFF");
  });
  test("HTTP 5xx su una coppia ferma lo scout (non e' un'anomalia dei dati di quella coppia)", async () => {
    const m = mondo(); m.klines.AAAUSDC = () => new Response(JSON.stringify({ retCode: 10016, retMsg: "Server error" }), { status: 503 });
    await stop(finto(m).f, /Server error/);
  });
  test("retCode 10006 (troppe visite) con HTTP 200: ferma lo scout come un 429", async () => {
    const m = mondo(); m.klines.AAAUSDC = () => new Response(JSON.stringify({ retCode: 10006, retMsg: "Too many visits" }));
    await expect(runScout({ ...base, fetch: finto(m).f })).rejects.toBeInstanceOf(RateLimitError);
  });
  test("solo la candela in corso: storia breve, non un guasto", async () => {
    const m = mondo(); m.klines.AAAUSDC = [krow(D0, 100)];
    const r = await runScout({ ...base, fetch: finto(m).f });
    expect(r.scartate.storia_breve).toBe(1);
  });
  test("fetchDailyClosed: scarta la candela in corso e ordina dalla più vecchia", async () => {
    const c = await fetchDailyClosed("AAAUSDC", { ...base, fetch: finto({ ...mondo(), klines: { AAAUSDC: daily(5, 0.1) } }).f });
    expect(c).toHaveLength(5);
    expect(c[4]!.time).toBe(D0 - DAY);
    expect(c[0]!.time).toBeLessThan(c[4]!.time);
  });
});
