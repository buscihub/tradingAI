import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { config } from "../src/config.ts";
import { FakeBroker, type FakeOptions } from "../src/fakeBroker.ts";
import { FakeBrain } from "../src/llm.ts";
import { MemoryNotifier } from "../src/notify.ts";
import type { Deps } from "../src/wake.ts";
import type { Brain } from "../src/types.ts";

// 2026-11-03 è un martedì, a Roma UTC+1 (ora solare).
export const TUE = "2026-11-03";
export const SAT = "2026-11-07";
export const at = (date: string, hhmm: string) => new Date(`${date}T${hhmm}:00+01:00`);

export const fastCfg = { ...config, brokerTimeoutMs: 150, brokerRetries: 2 };

export function mkEnv(o: { now?: Date; broker?: FakeOptions; brain?: Brain; cfg?: typeof config; dir?: string } = {}) {
  const dir = o.dir ?? mkdtempSync(join(tmpdir(), "trader-"));
  let now = o.now ?? at(TUE, "15:40");
  const broker = new FakeBroker({
    file: join(dir, "broker.json"), now: () => now, marketOpen: "auto", ...o.broker,
    prices: { VT: 100, VOO: 500, BND: 70, SCHD: 28, GLD: 240, QQQ: 500, IWM: 220, TLT: 88, ...(o.broker?.prices ?? {}) },
  });
  const notify = new MemoryNotifier();
  const deps: Deps = {
    broker, brain: o.brain ?? new FakeBrain(), notify, now: () => now,
    stateDir: join(dir, "state"), logDir: join(dir, "logs"), cfg: o.cfg ?? fastCfg, echo: false, retryDelayMs: 1,
  };
  return { dir, deps, broker, notify, setNow: (d: Date) => { now = d; } };
}

export const brainSays = (orders: any[], extra: Partial<{ reasoning: string; planNext: string }> = {}): Brain => ({
  name: "test",
  decide: async () => ({ orders, reasoning: "ragione di prova", planNext: "prossima mossa di prova", ...extra }),
});

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
