import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync, writeFileSync, mkdirSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { assertPaper } from "../src/alpaca.ts";
import { batonPath, readBaton } from "../src/baton.ts";
import { applyCage } from "../src/cage.ts";
import { config } from "../src/config.ts";
import { redact, registerSecrets } from "../src/log.ts";
import { dueSlot, skippedBetween } from "../src/time.ts";
import { BrokerError } from "../src/types.ts";
import { runWake } from "../src/wake.ts";
import { SAT, TUE, at, brainSays, mkEnv, sleep } from "./helpers.ts";

const acct = (equity = 1000, cash = 1000) => ({ equity, cash });
const cage = (proposed: any[], extra: any = {}) =>
  applyCage({ proposed, positions: [], account: acct(), quotes: { VT: 100, QQQ: 500, TLT: 88, NVDA: 200 }, marketOpen: true, canOrder: true, stoppedToday: [], ...extra });

describe("gabbia", () => {
  test("rifiuta fuori universo e oltre il tetto per titolo; accetta dentro", () => {
    const r = cage([
      { symbol: "NVDA", side: "buy", qty: 1, why: "x" },
      { symbol: "VT", side: "buy", qty: 4, why: "40% del conto" },
      { symbol: "VT", side: "buy", qty: 3, why: "30%" },
    ]);
    expect(r.rejected.map((x) => x.symbol)).toEqual(["NVDA", "VT"]); // NVDA fuori universo, VT al 40%
    expect(r.rejected[0]!.reason).toContain("fuori dall'universo");
    expect(r.rejected[1]!.reason).toContain("35,0%");
    // il 40% è rifiutato, il 30% successivo (stesso titolo) passa
    expect(r.allowed.map((o) => `${o.symbol} ${o.qty}`)).toEqual(["VT 3"]);
  });
  test("accetta un acquisto nel tetto", () => {
    const r = cage([{ symbol: "VT", side: "buy", qty: 3, why: "30%" }]);
    expect(r.allowed).toEqual([{ symbol: "VT", side: "buy", qty: 3, why: "30%" }]);
  });
  test("tattica: 5% per titolo e 15% in totale", () => {
    expect(cage([{ symbol: "QQQ", side: "buy", qty: 0.2, why: "x" }]).rejected[0]!.reason).toContain("5,0%"); // 10%
    expect(cage([{ symbol: "QQQ", side: "buy", qty: 0.1, why: "x" }]).allowed).toHaveLength(1); // 5%
  });
  test("niente briefing, niente mercato chiuso, niente short", () => {
    expect(cage([{ symbol: "VT", side: "buy", qty: 1, why: "" }], { canOrder: false }).rejected[0]!.reason).toContain("briefing");
    expect(cage([{ symbol: "VT", side: "buy", qty: 1, why: "" }], { marketOpen: false }).rejected[0]!.reason).toContain("chiuso");
    expect(cage([{ symbol: "VT", side: "sell", qty: 1, why: "" }]).rejected[0]!.reason).toContain("short");
  });
  test("frazioni, ordine minimo 1 $, mai contante negativo", () => {
    const frac = cage([{ symbol: "VT", side: "buy", qty: 0.1234567, why: "" }]);
    expect(frac.allowed[0]!.qty).toBe(0.1234);
    expect(cage([{ symbol: "VT", side: "buy", qty: 0.005, why: "" }]).rejected[0]!.reason).toContain("sotto 1");
    const poor = cage([{ symbol: "VT", side: "buy", qty: 3, why: "" }], { account: acct(1000, 150) });
    expect(poor.allowed[0]!.qty).toBe(1.5); // ridotto al contante
    const none = cage([{ symbol: "VT", side: "buy", qty: 1, why: "" }], { account: acct(1000, 0.5) });
    expect(none.allowed).toHaveLength(0);
  });
  test("nessun riacquisto dopo uno stop oggi; max 6 titoli", () => {
    expect(cage([{ symbol: "QQQ", side: "buy", qty: 0.05, why: "" }], { stoppedToday: ["QQQ"] }).rejected[0]!.reason).toContain("stop");
    const pos = ["VT", "VOO", "BND", "SCHD", "GLD", "IWM"].map((s) => ({ symbol: s, qty: 0.01, avgCost: 100, price: 100 }));
    const r = cage([{ symbol: "QQQ", side: "buy", qty: 0.05, why: "" }], { positions: pos });
    expect(r.rejected[0]!.reason).toContain("6 titoli");
  });
  test("5. posizione tattica a -5%: la gabbia vende anche se il modello non lo chiede", () => {
    const r = cage([], { positions: [{ symbol: "QQQ", qty: 0.1, avgCost: 500, price: 475 }], quotes: { QQQ: 475 } });
    expect(r.allowed).toMatchObject([{ symbol: "QQQ", side: "sell", qty: 0.1, forced: true }]);
    // il nucleo invece non ha stop automatico
    expect(cage([], { positions: [{ symbol: "VT", qty: 1, avgCost: 100, price: 80 }], quotes: { VT: 80 } }).allowed).toHaveLength(0);
  });
});

describe("sveglia (broker e cervello finti)", () => {
  const buyVT = brainSays([{ symbol: "VT", side: "buy", qty: 0.5, why: "base" }]);

  test("1. stessa sveglia lanciata due volte (in parallelo e dopo) → un solo ordine per titolo", async () => {
    const e = mkEnv({ brain: buyVT });
    const [a, b] = await Promise.all([runWake(e.deps, "1540"), runWake(e.deps, "1540")]);
    expect([a.status, b.status].sort()).toEqual(["ok", "skipped"]);
    const again = await runWake(e.deps, "1540");
    expect(again.status).toBe("skipped");
    const forced = await runWake(e.deps, "1540", { force: true });
    expect(forced.sent[0]!.status).toBe("already_sent");
    expect((await e.broker.getRecentOrders(48)).filter((o) => o.symbol === "VT")).toHaveLength(1);
  });

  test("2. processo ucciso (SIGKILL) dopo il primo ordine → il lucchetto resta, la sveglia dopo riconcilia e non ricompra", async () => {
    const e = mkEnv({ now: at(TUE, "15:40") });
    const p = Bun.spawn(["bun", "run", join(import.meta.dir, "helpers/killed-wake.ts")], {
      env: { ...process.env, DIR: e.dir, NOW: at(TUE, "15:40").toISOString(), SLOT: "1540" }, stdout: "ignore", stderr: "ignore",
    });
    await p.exited;
    expect(p.signalCode).toBe("SIGKILL");
    expect(existsSync(join(e.deps.stateDir, "run.lock"))).toBe(true);
    expect((await e.broker.getRecentOrders(48)).map((o) => o.clientOrderId)).toEqual([`${TUE}-1540-VT-buy`]);

    e.setNow(at(TUE, "18:30"));
    const r = await runWake({ ...e.deps, brain: brainSays([]) }, "1830");
    expect(r.status).toBe("ok");
    expect(e.notify.messages.some((m) => m.includes("interrotta") && m.includes("VT"))).toBe(true);
    expect((await e.broker.getRecentOrders(48)).filter((o) => o.symbol === "VT")).toHaveLength(1);
    expect(existsSync(join(e.deps.stateDir, "run.lock"))).toBe(false);
    // la sveglia morta ha lasciato il suo testimone "interrotta" nello storico
    expect(JSON.parse(readFileSync(join(e.deps.stateDir, "history", `${TUE}-1540.json`), "utf8")).status).toBe("interrupted");
  });

  test("lucchetto stantio preso da due sveglie insieme: ne passa una sola", async () => {
    const e = mkEnv({ brain: brainSays([]) });
    mkdirSync(e.deps.stateDir, { recursive: true });
    writeFileSync(join(e.deps.stateDir, "run.lock"), JSON.stringify({ runId: `${TUE}-0900`, pid: 999999, at: at(TUE, "09:00").toISOString() }));
    const [a, b] = await Promise.all([runWake(e.deps, "1540"), runWake(e.deps, "1540")]);
    expect([a.status, b.status].sort()).toEqual(["ok", "skipped"]);
  });

  test("3. testimone delle 09:00 e poi niente fino alle 21:40 → 15:40 e 18:30 segnalate come saltate", async () => {
    const e = mkEnv({ now: at(TUE, "09:00"), brain: brainSays([]) });
    await runWake(e.deps, "0900");
    e.setNow(at(TUE, "21:40"));
    await runWake(e.deps, "2140");
    const msg = e.notify.messages.find((m) => m.includes("saltate"))!;
    expect(msg).toContain("15:40");
    expect(msg).toContain("18:30");
    expect(msg).not.toContain("21:40 (chiusura)");
    // nel weekend la sola sveglia attesa è il briefing
    expect(skippedBetween(`${SAT}-0900`, "2026-11-09-0900")).toEqual(["2026-11-08 09:00 (briefing)"]);
  });

  test("4. il modello propone fuori universo / 40% su un titolo → rifiutati e scritti nel messaggio", async () => {
    const e = mkEnv({ brain: brainSays([{ symbol: "NVDA", side: "buy", qty: 1, why: "x" }, { symbol: "VT", side: "buy", qty: 2, why: "40%" }]), broker: { startCapital: 500 } });
    const r = await runWake(e.deps, "1540");
    expect(r.sent).toHaveLength(0);
    expect(r.rejected).toHaveLength(2);
    expect(e.notify.messages.at(-1)).toContain("Rifiutati dalla gabbia");
  });

  test("5. stop tattico: vende anche se il modello dice di tenere, e non ricompra oggi", async () => {
    const e = mkEnv({ now: at(TUE, "18:30"), brain: brainSays([{ symbol: "QQQ", side: "buy", qty: 0.04, why: "ricompro" }]), broker: { startCapital: 5000 } });
    await e.broker.submitOrder({ clientOrderId: "seed", symbol: "QQQ", side: "buy", qty: 0.2 });
    e.broker.setPrice("QQQ", 475); // -5%
    const r = await runWake(e.deps, "1830");
    expect(r.sent.map((s) => `${s.side} ${s.symbol}`)).toEqual(["sell QQQ"]);
    expect(r.rejected.some((x) => x.symbol === "QQQ" && x.side === "buy")).toBe(true);
    expect((await e.broker.getPositions()).find((p) => p.symbol === "QQQ")).toBeUndefined();
    expect(readBaton(e.deps.stateDir)!.stoppedToday.symbols).toContain("QQQ");
  });

  test("6. testimone corrotto → vale come nessun testimone, la sveglia va avanti col broker", async () => {
    const e = mkEnv({ brain: buyVT });
    mkdirSync(e.deps.stateDir, { recursive: true });
    writeFileSync(batonPath(e.deps.stateDir), '{"version":1,"runId":"2026-11-03-09');
    const r = await runWake(e.deps, "1540");
    expect(r.status).toBe("ok");
    expect(readBaton(e.deps.stateDir)!.runId).toBe(`${TUE}-1540`);
  });

  test("8. il broker rifiuta un client_order_id già usato", async () => {
    const e = mkEnv();
    await e.broker.submitOrder({ clientOrderId: "a", symbol: "VT", side: "buy", qty: 1 });
    await expect(e.broker.submitOrder({ clientOrderId: "a", symbol: "VT", side: "buy", qty: 1 })).rejects.toThrow("unique");
  });

  test("9. endpoint non paper → il programma si rifiuta di partire", () => {
    expect(() => assertPaper("https://api.alpaca.markets")).toThrow("Rifiuto di partire");
    expect(() => assertPaper("https://paper-api.alpaca.markets")).not.toThrow();
  });

  test("10. nessuna chiave in log o messaggi", async () => {
    registerSecrets(["SEGRETISSIMO-KEY-123", "123456789:AAH_telegram_token_value_abcdefgh"]);
    const e = mkEnv({ brain: brainSays([], { reasoning: "uso SEGRETISSIMO-KEY-123 e 123456789:AAH_telegram_token_value_abcdefgh" }) });
    await runWake(e.deps, "1540");
    const all = e.notify.messages.join("\n") + readdirSync(e.deps.logDir).map((f) => readFileSync(join(e.deps.logDir, f), "utf8")).join("\n");
    expect(all).not.toContain("SEGRETISSIMO");
    expect(redact("x 987654321:AAAAAAAAAAAAAAAAAAAAAAAAAA y")).toBe("x *** y");
    registerSecrets([]);
  });

  test("versamento mensile solo al primo mese nuovo; P&L non conta i versamenti", async () => {
    const e = mkEnv({ brain: brainSays([]) });
    await runWake(e.deps, "1540"); // primo run: nessun versamento (il capitale iniziale c'è già)
    expect(readBaton(e.deps.stateDir)!.contributed).toBe(500);
    e.setNow(at("2026-12-01", "15:40")); // martedì, nuovo mese
    await runWake(e.deps, "1540");
    const b = readBaton(e.deps.stateDir)!;
    expect(b.contributed).toBe(650);
    expect(b.equity).toBe(650);
    expect(e.notify.messages.at(-1)).toContain("P&L giorno: 0,00 $");
  });
});

describe("rompilo (P-02): i sei guasti", () => {
  test("2. doppio lancio a mezzo secondo: passa una sveglia sola (vedi test 1)", async () => {
    const e = mkEnv({ brain: brainSays([{ symbol: "VT", side: "buy", qty: 1, why: "" }]) });
    const a = runWake(e.deps, "1540");
    await sleep(20);
    const b = runWake(e.deps, "1540");
    expect((await Promise.all([a, b])).map((x) => x.status).sort()).toEqual(["ok", "skipped"]);
  });

  test("3a. broker in timeout durante l'invio: la risposta si perde ma l'ordine è arrivato → verificato per id, niente doppio", async () => {
    const e = mkEnv({ brain: brainSays([{ symbol: "VT", side: "buy", qty: 1, why: "" }]), broker: { afterSubmit: async () => { await sleep(400); } } });
    const r = await runWake(e.deps, "1540");
    expect(r.sent[0]!.status).toBe("filled");
    expect((await e.broker.getRecentOrders(48)).filter((o) => o.symbol === "VT")).toHaveLength(1);
  });

  test("3b. broker che cade prima dell'invio: 'non partito' con avviso, nessun ordine", async () => {
    const e = mkEnv({ brain: brainSays([{ symbol: "VT", side: "buy", qty: 1, why: "" }]), broker: { beforeSubmit: () => { throw new BrokerError("rete", "network"); } } });
    const r = await runWake(e.deps, "1540");
    expect(r.sent[0]!.status).toBe("not_sent");
    expect(e.notify.messages.some((m) => m.includes("non partito"))).toBe(true);
    expect(await e.broker.getRecentOrders(48)).toHaveLength(0);
  });

  test("3c. broker che non risponde in lettura: sveglia fallita pulita, ❌ con la causa, lucchetto rilasciato", async () => {
    const e = mkEnv({ broker: { failReads: () => { throw new BrokerError("giù", "network"); } } });
    const r = await runWake(e.deps, "1540");
    expect(r.status).toBe("error");
    expect(e.notify.messages.at(-1)).toContain("❌");
    expect(existsSync(join(e.deps.stateDir, "run.lock"))).toBe(false);
    expect(readBaton(e.deps.stateDir)!.status).toBe("error");
  });

  test("4. il modello risponde male: JSON troncato, campo mancante, quantità negativa → nessun ordine, stop loss gira lo stesso", async () => {
    const { parseDecision } = await import("../src/llm.ts");
    expect(() => parseDecision('{"orders":[{"symbol":"VT","side":"buy"')).toThrow();
    expect(() => parseDecision({ orders: [], reasoning: "x" })).toThrow("planNext");
    expect(() => parseDecision({ orders: [{ symbol: "VT", side: "buy", qty: -1, why: "" }], reasoning: "x", planNext: "y" })).toThrow("quantità");
    const e = mkEnv({
      now: at(TUE, "18:30"), broker: { startCapital: 5000 },
      brain: { name: "rotto", decide: async () => parseDecision('{"orders":[') },
    });
    await e.broker.submitOrder({ clientOrderId: "seed", symbol: "TLT", side: "buy", qty: 1 });
    e.broker.setPrice("TLT", 80); // -9%
    const r = await runWake(e.deps, "1830");
    expect(r.status).toBe("ok");
    expect(r.sent.map((s) => s.symbol)).toEqual(["TLT"]);
    expect(e.notify.messages.some((m) => m.includes("Cervello non disponibile: applico solo lo stop loss"))).toBe(true);
  });

  test("5. testimone scritto a metà (file troncato + residuo .tmp): vale come assente", async () => {
    const e = mkEnv({ brain: brainSays([]) });
    await runWake(e.deps, "0900");
    const good = readFileSync(batonPath(e.deps.stateDir), "utf8");
    writeFileSync(batonPath(e.deps.stateDir), good.slice(0, good.length / 2));
    writeFileSync(batonPath(e.deps.stateDir) + ".tmp-1", good.slice(0, 10));
    expect(readBaton(e.deps.stateDir)).toBeNull();
    e.setNow(at(TUE, "15:40"));
    expect((await runWake(e.deps, "1540")).status).toBe("ok");
    expect(readBaton(e.deps.stateDir)!.runId).toBe(`${TUE}-1540`);
  });

  test("6. la sveglia delle 21:40 parte alle 22:05: mercato chiuso, nessun ordine; e il mercato si ricontrolla prima di ogni invio", async () => {
    const late = mkEnv({ now: at(TUE, "22:05"), brain: brainSays([{ symbol: "VT", side: "buy", qty: 1, why: "" }]) });
    const r = await runWake(late.deps, "2140");
    expect(r.sent).toHaveLength(0);
    expect(r.rejected[0]!.reason).toContain("mercato chiuso");

    // Cervello lento: all'inizio il mercato è aperto, poi chiude prima dell'invio.
    const e = mkEnv({ now: at(TUE, "21:59"), brain: { name: "lento", decide: async () => { e.setNow(at(TUE, "22:01")); return { orders: [{ symbol: "VT", side: "buy", qty: 1, why: "" }], reasoning: "x", planNext: "y" }; } } });
    const r2 = await runWake(e.deps, "2140");
    expect(r2.sent).toHaveLength(0);
    expect(r2.rejected[0]!.reason).toContain("al momento dell'invio");
    expect(await e.broker.getRecentOrders(48)).toHaveLength(0);
  });
});

describe("orari", () => {
  test("dueSlot: dentro 60 minuti sì, oltre no, nel weekend solo il briefing", () => {
    expect(dueSlot(at(TUE, "15:45"), null)?.id).toBe("1540");
    expect(dueSlot(at(TUE, "16:45"), null)).toBeNull();
    expect(dueSlot(at(TUE, "15:45"), `${TUE}-1540`)).toBeNull();
    expect(dueSlot(at(SAT, "15:45"), null)).toBeNull();
    expect(dueSlot(at(SAT, "09:10"), null)?.id).toBe("0900");
  });
  test("una sveglia già superata dal testimone non riparte", async () => {
    const e = mkEnv({ now: at(TUE, "18:30"), brain: brainSays([]) });
    await runWake(e.deps, "1830");
    e.setNow(at(TUE, "19:00"));
    expect((await runWake(e.deps, "1540")).status).toBe("skipped");
  });
});
