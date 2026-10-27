import { readBaton, writeBaton } from "./baton.ts";
import { applyCage, coreDrawdowns, type CageRejection } from "./cage.ts";
import { config, universe, type Config } from "./config.ts";
import { acquireLock, releaseLock, type LockInfo } from "./lock.ts";
import { fileLogger, type Logger } from "./log.ts";
import { romeParts, runIdOf, skippedBetween, slotById, isWeekend } from "./time.ts";
import { BrokerError, type Baton, type Broker, type Brain, type Notifier, type OrderOutcome } from "./types.ts";

export interface Deps {
  broker: Broker;
  brain: Brain;
  notify: Notifier;
  now: () => Date;
  stateDir: string;
  logDir: string;
  cfg?: Config;
  echo?: boolean; // stampa il log anche a schermo
  retryDelayMs?: number;
}

export interface WakeResult {
  status: "ok" | "error" | "skipped";
  runId: string;
  reason?: string;
  sent: OrderOutcome[];
  rejected: CageRejection[];
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const eur = (x: number) => x.toLocaleString("it-IT", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const signed = (x: number) => (x > 0 ? "+" : "") + eur(x);

async function withTimeout<T>(p: Promise<T>, ms: number, what: string): Promise<T> {
  let t: ReturnType<typeof setTimeout>;
  const timeout = new Promise<never>((_, rej) => {
    t = setTimeout(() => rej(new BrokerError(`timeout dopo ${ms} ms (${what})`, "network")), ms);
  });
  return Promise.race([p, timeout]).finally(() => clearTimeout(t));
}

// Lettura dal broker: tre tentativi, poi errore. Un "no" definitivo del broker non si ritenta.
async function readCall<T>(d: Deps, what: string, fn: () => Promise<T>): Promise<T> {
  const cfg = d.cfg ?? config;
  let last: unknown;
  for (let i = 1; i <= cfg.brokerRetries; i++) {
    try { return await withTimeout(fn(), cfg.brokerTimeoutMs, what); } catch (e) {
      last = e;
      if (e instanceof BrokerError && e.kind === "rejected") break;
      if (i < cfg.brokerRetries) await sleep((d.retryDelayMs ?? 300) * i);
    }
  }
  throw last instanceof Error ? last : new Error(String(last));
}

const emptyBaton = (runId: string, slot: string, now: Date, date: string): Baton => ({
  version: 1, runId, slot, at: now.toISOString(), status: "error", summary: "", reasoning: "", planNext: "",
  ordersSent: [], rejected: [], equity: 0, cash: 0, contributed: 0, depositMonths: [],
  dayStart: { date, equity: 0, deposited: 0 }, stoppedToday: { date, symbols: [] },
});

export async function runWake(d: Deps, slotArg: string, opts: { force?: boolean } = {}): Promise<WakeResult> {
  const cfg = d.cfg ?? config;
  const slot = slotById(slotArg);
  if (!slot) throw new Error(`sveglia sconosciuta: ${slotArg}`);
  const now = d.now();
  const p = romeParts(now);
  const runId = runIdOf(p.date, slot.id);
  const log = fileLogger(d.logDir, runId, d.echo ?? true);
  const res: WakeResult = { status: "ok", runId, sent: [], rejected: [] };

  const prevRaw = readBaton(d.stateDir);
  // Una sveglia già fatta (o più vecchia dell'ultimo testimone) non riparte, salvo --force.
  if (prevRaw && prevRaw.runId >= runId && !opts.force) {
    log.line("sveglia", `${runId} già fatta o superata (ultimo testimone ${prevRaw.runId}): non riparte`);
    return { ...res, status: "skipped", reason: "già fatta" };
  }

  const lock = acquireLock(d.stateDir, runId, now.getTime());
  if (lock.kind === "busy") {
    log.line("sveglia", `un'altra sveglia è in corso (${lock.info?.runId ?? "?"}): esco`);
    return { ...res, status: "skipped", reason: "sveglia in corso" };
  }

  const alert = async (msg: string) => { log.line("allarme", msg); await d.notify.send(`⚠️ ${msg}\n· run ${runId}`); };
  try {
    log.line("sveglia", `${runId} · ${slot.name} · cervello: ${d.brain.name}`);
    await d.notify.send(`▶️ Sveglia ${p.date} ${slot.time} · ${slot.name}\n· run ${runId}`);

    // 1. Dati dal broker (la verità sui soldi)
    let account, positions, recentOrders, clock;
    try {
      [account, positions, recentOrders, clock] = await Promise.all([
        readCall(d, "conto", () => d.broker.getAccount()),
        readCall(d, "posizioni", () => d.broker.getPositions()),
        readCall(d, "ordini", () => d.broker.getRecentOrders(48)),
        readCall(d, "orologio", () => d.broker.getClock()),
      ]);
    } catch (e: any) {
      return await failWake(d, log, runId, slot.id, slot.name, prevRaw, `broker non risponde: ${e?.message ?? e}`);
    }
    const quotes = await readCall(d, "prezzi", () => d.broker.getQuotes(universe(cfg))).catch(() => ({} as Record<string, number>));
    for (const pos of positions) quotes[pos.symbol] ??= pos.price;
    log.line("broker", `equity ${eur(account.equity)} $ · ${positions.length} posizioni · ${recentOrders.length} ordini 48h · mercato ${clock.isOpen ? "aperto" : "chiuso"}`);

    // 2. Lucchetto di una sveglia morta: riconcilia
    let prev = prevRaw;
    if (lock.kind === "stale") {
      prev = await reconcile(d, log, lock.info, prev, account, recentOrders, p.date, alert);
    }

    // 3. Sveglie saltate
    const skipped = skippedBetween(prev?.runId ?? null, runId);
    if (skipped.length) await alert(`Sveglie saltate (macchina spenta o offline): ${skipped.join(", ")}. Non le recupero: riprendo da questa.`);

    // 4. Contabilità: versato, giorno, versamento mensile
    const first = !prev || prev.contributed <= 0;
    let contributed = first ? account.equity : prev!.contributed;
    const depositMonths = first ? [p.month] : [...prev!.depositMonths];
    let dayStart = prev && prev.dayStart.date === p.date && prev.dayStart.equity > 0
      ? { ...prev.dayStart } : { date: p.date, equity: account.equity, deposited: 0 };
    const stoppedToday = prev && prev.stoppedToday.date === p.date ? [...prev.stoppedToday.symbols] : [];

    const depositDue = d.broker.deposit && !depositMonths.includes(p.month) && !isWeekend(p) ? cfg.monthlyDeposit : 0;
    if (depositDue > 0 && slot.orders && clock.isOpen) {
      await d.broker.deposit!(depositDue);
      contributed += depositDue;
      depositMonths.push(p.month);
      dayStart.deposited += depositDue;
      account = await readCall(d, "conto", () => d.broker.getAccount());
      log.line("versamento", `+${eur(depositDue)} $ (mese ${p.month})`);
    }

    // 5. Il cervello propone
    let decision;
    let brainDown = false;
    try {
      decision = await d.brain.decide({
        runId, slotName: slot.name, canOrder: slot.orders, marketOpen: clock.isOpen, account, positions, quotes,
        recentOrders, baton: prev, universe: { core: cfg.cage.core, tactical: cfg.cage.tactical },
        depositDue: depositDue > 0 && !depositMonths.includes(p.month) ? depositDue : 0, contributed,
      });
      log.line("cervello", `${decision.orders.length} ordini proposti`);
    } catch (e: any) {
      brainDown = true;
      decision = {
        orders: [],
        reasoning: "Cervello non disponibile: applico solo lo stop loss.",
        planNext: prev?.planNext || "Alla prossima sveglia riprovare il cervello.",
      };
      await alert(`Cervello non disponibile: applico solo lo stop loss (${String(e?.message ?? e).slice(0, 120)})`);
    }

    // 6. La gabbia dispone
    const cage = applyCage({
      proposed: decision.orders, positions, account, quotes, marketOpen: clock.isOpen,
      canOrder: slot.orders, stoppedToday, cfg,
    });
    res.rejected = [...cage.rejected];
    for (const r of cage.rejected) log.line("gabbia", `rifiuto ${r.side} ${r.qty} ${r.symbol}: ${r.reason}`);
    for (const o of cage.allowed) log.line("gabbia", `ok ${o.side} ${o.qty} ${o.symbol}${o.forced ? " (stop)" : ""}`);

    // 7. Invio ordini con id deterministico
    for (const o of cage.allowed) {
      const out = await sendOrder(d, log, runId, o, res.rejected, alert);
      if (out) {
        res.sent.push(out);
        if (o.forced && out.status !== "not_sent" && out.status !== "unknown") stoppedToday.push(o.symbol);
      }
    }

    // 8. Allarmi del nucleo
    for (const pos of coreDrawdowns(positions, cfg)) {
      await alert(`${pos.symbol} è a ${((pos.price / pos.avgCost - 1) * 100).toFixed(1).replace(".", ",")}% dal carico. Nel nucleo non vendo da solo: decidi con calma.`);
    }

    // 9. Conto aggiornato e testimone
    const after = await readCall(d, "conto", () => d.broker.getAccount()).catch(() => account);
    const pnl = after.equity - dayStart.equity - dayStart.deposited;
    const sentTxt = res.sent.length
      ? res.sent.map((s) => `${s.side === "buy" ? "comprato" : "venduto"} ${s.qty} ${s.symbol}${s.status === "already_sent" ? " (già partito)" : s.status === "not_sent" ? " (NON partito)" : s.status === "unknown" ? " (esito sconosciuto)" : ""}`).join("; ")
      : "nessuno";
    const baton: Baton = {
      version: 1, runId, slot: slot.id, at: d.now().toISOString(), status: "ok",
      summary: `${slot.name}: ordini ${sentTxt}.${brainDown ? " Cervello non disponibile." : ""}`,
      reasoning: decision.reasoning, planNext: decision.planNext,
      ordersSent: res.sent, rejected: res.rejected, equity: after.equity, cash: after.cash, contributed,
      depositMonths, dayStart, stoppedToday: { date: p.date, symbols: [...new Set(stoppedToday)] },
    };
    writeBaton(d.stateDir, baton);
    log.line("testimone", `scritto · prossima mossa: ${decision.planNext}`);

    // 10. Resoconto
    const rej = res.rejected.length
      ? `\nRifiutati dalla gabbia: ${res.rejected.map((r) => `${r.symbol} (${r.reason})`).join("; ")}`
      : "";
    await d.notify.send(
      `✅ Fatto · ${slot.name}\nOrdini: ${sentTxt}${rej}\nPerché: ${decision.reasoning}\nProssima mossa: ${decision.planNext}\n` +
      `P&L giorno: ${signed(pnl)} $ · conto ${eur(after.equity)} $ · versato ${eur(contributed)} $\n· run ${runId}`,
    );
    return res;
  } catch (e: any) {
    log.line("errore", String(e?.stack ?? e));
    return await failWake(d, log, runId, slot.id, slot.name, readBaton(d.stateDir), `errore imprevisto: ${e?.message ?? e}`);
  } finally {
    releaseLock(d.stateDir, runId);
  }
}

async function sendOrder(
  d: Deps, log: Logger, runId: string,
  o: { symbol: string; side: "buy" | "sell"; qty: number; why: string },
  rejected: CageRejection[], alert: (m: string) => Promise<void>,
): Promise<OrderOutcome | null> {
  const cfg = d.cfg ?? config;
  const id = `${runId}-${o.symbol}-${o.side}`;
  const base = { clientOrderId: id, symbol: o.symbol, side: o.side, qty: o.qty, why: o.why };
  const rej = (reason: string) => { rejected.push({ symbol: o.symbol, side: o.side, qty: o.qty, reason }); log.line("gabbia", `rifiuto ${id}: ${reason}`); return null; };

  // Il mercato si ricontrolla prima di OGNI invio: un cervello lento può aver passato la chiusura.
  let open = false;
  try { open = (await readCall(d, "orologio", () => d.broker.getClock())).isOpen; } catch { return rej("orologio non verificabile"); }
  if (!open) return rej("mercato chiuso al momento dell'invio");

  try {
    const existing = await readCall(d, "ordine", () => d.broker.getOrderByClientId(id));
    if (existing) { log.line("ordine", `${id} esiste già sul broker (${existing.status}): non rimando`); return { ...base, status: "already_sent" }; }
  } catch { /* se non si riesce a controllare, ci pensa il broker: rifiuta gli id doppi */ }

  try {
    const ord = await withTimeout(d.broker.submitOrder({ clientOrderId: id, symbol: o.symbol, side: o.side, qty: o.qty }), cfg.brokerTimeoutMs, "invio ordine");
    log.line("ordine", `inviato ${id} · ${o.qty} az. · ${ord.status}`);
    return { ...base, status: ord.status };
  } catch (e: any) {
    // L'esito va verificato sul broker per id: arrivato, non partito, o sconosciuto.
    try {
      const found = await readCall(d, "ordine", () => d.broker.getOrderByClientId(id));
      if (found) { log.line("ordine", `${id}: errore ma l'ordine è arrivato (${found.status})`); return { ...base, status: found.status }; }
      if (e instanceof BrokerError && e.kind === "rejected") return rej(`rifiutato dal broker: ${e.message}`);
      await alert(`Ordine ${id} non partito (${e?.message ?? e}). Lo riconsidero alla prossima sveglia.`);
      return { ...base, status: "not_sent" };
    } catch {
      await alert(`Esito sconosciuto per l'ordine ${id}: controlla il conto Alpaca. (${e?.message ?? e})`);
      return { ...base, status: "unknown" };
    }
  }
}

// La sveglia prima è morta a metà: quali suoi ordini sono partiti davvero?
async function reconcile(
  d: Deps, log: Logger, info: LockInfo | null, prev: Baton | null,
  account: { equity: number; cash: number }, orders: { clientOrderId: string; status: string; symbol: string; side: "buy" | "sell"; qty: number }[],
  today: string, alert: (m: string) => Promise<void>,
): Promise<Baton | null> {
  if (!info) { await alert("Lucchetto illeggibile di una sveglia morta: controlla il conto."); return prev; }
  const mine = orders.filter((o) => o.clientOrderId.startsWith(info.runId + "-"));
  const txt = mine.length ? mine.map((o) => `${o.side} ${o.qty} ${o.symbol} (${o.status})`).join("; ") : "nessun ordine partito";
  await alert(`La sveglia ${info.runId} è stata interrotta. Ordini partiti davvero: ${txt}. Non li ricompro.`);
  if (prev && prev.runId >= info.runId) return prev; // il suo testimone c'era già
  const b: Baton = {
    ...(prev ?? emptyBaton(info.runId, info.runId.slice(11), d.now(), today)),
    runId: info.runId, slot: info.runId.slice(11), at: d.now().toISOString(), status: "interrupted",
    summary: `Sveglia interrotta. Ordini partiti: ${txt}.`,
    ordersSent: mine.map((o) => ({ clientOrderId: o.clientOrderId, symbol: o.symbol, side: o.side, qty: o.qty, status: o.status, why: "da riconciliazione" })),
    equity: account.equity, cash: account.cash,
  };
  if (!prev) { b.contributed = account.equity; b.dayStart = { date: today, equity: account.equity, deposited: 0 }; b.depositMonths = [today.slice(0, 7)]; }
  writeBaton(d.stateDir, b);
  log.line("riconcilia", txt);
  return b;
}

async function failWake(
  d: Deps, log: Logger, runId: string, slotId: string, slotName: string, prev: Baton | null, cause: string,
): Promise<WakeResult> {
  const now = d.now();
  const base = prev ?? emptyBaton(runId, slotId, now, romeParts(now).date);
  const b: Baton = {
    ...base, runId, slot: slotId, at: now.toISOString(), status: "error", ordersSent: [], rejected: [],
    summary: `Sveglia ${slotName} fallita: ${cause}`, error: cause,
  };
  try { writeBaton(d.stateDir, b); } catch (e) { log.line("errore", `testimone non scritto: ${e}`); }
  log.line("errore", cause);
  await d.notify.send(`❌ Sveglia fallita · ${slotName}\nCausa: ${cause}\n· run ${runId}`);
  return { status: "error", runId, reason: cause, sent: [], rejected: [] };
}

// `bun run reconcile`: a mano, cosa è successo alla sveglia interrotta.
export async function reconcileNow(d: Deps): Promise<string> {
  const { lockInfo } = await import("./lock.ts");
  const info = lockInfo(d.stateDir);
  if (!info) return "Nessun lucchetto: nessuna sveglia interrotta.";
  const acq = acquireLock(d.stateDir, "reconcile", d.now().getTime());
  if (acq.kind !== "stale") { if (acq.kind === "acquired") releaseLock(d.stateDir, "reconcile"); return `La sveglia ${info.runId} è ancora in corso (pid ${info.pid}).`; }
  const log = fileLogger(d.logDir, `reconcile-${romeParts(d.now()).date}`, d.echo ?? true);
  try {
    const [account, orders] = await Promise.all([readCall(d, "conto", () => d.broker.getAccount()), readCall(d, "ordini", () => d.broker.getRecentOrders(48))]);
    const b = await reconcile(d, log, info, readBaton(d.stateDir), account, orders, romeParts(d.now()).date, async (m) => { log.line("allarme", m); await d.notify.send(`⚠️ ${m}`); });
    return b?.summary ?? "Riconciliato.";
  } finally { releaseLock(d.stateDir, "reconcile"); }
}
