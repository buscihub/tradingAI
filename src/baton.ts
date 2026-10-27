import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Baton } from "./types.ts";

const isNum = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);

// Un testimone corrotto o incompleto vale come "nessun testimone": si riparte dal broker.
export function validBaton(b: any): b is Baton {
  return !!b && b.version === 1 && typeof b.runId === "string" && typeof b.slot === "string"
    && typeof b.at === "string" && ["ok", "error", "interrupted"].includes(b.status)
    && typeof b.summary === "string" && typeof b.planNext === "string"
    && Array.isArray(b.ordersSent) && Array.isArray(b.rejected) && isNum(b.equity) && isNum(b.cash)
    && isNum(b.contributed) && Array.isArray(b.depositMonths)
    && !!b.dayStart && typeof b.dayStart.date === "string" && isNum(b.dayStart.equity)
    && !!b.stoppedToday && Array.isArray(b.stoppedToday.symbols);
}

export const batonPath = (dir: string) => join(dir, "baton.json");

export function readBaton(dir: string): Baton | null {
  const f = batonPath(dir);
  if (!existsSync(f)) return null;
  try {
    const b = JSON.parse(readFileSync(f, "utf8"));
    return validBaton(b) ? b : null;
  } catch {
    return null;
  }
}

// Atomico: file temporaneo + rename. Una copia resta in history/.
export function writeBaton(dir: string, b: Baton): void {
  mkdirSync(join(dir, "history"), { recursive: true });
  const text = JSON.stringify(b, null, 2);
  const tmp = batonPath(dir) + `.tmp-${process.pid}`;
  writeFileSync(tmp, text);
  renameSync(tmp, batonPath(dir));
  writeFileSync(join(dir, "history", `${b.runId}.json`), text);
}
