import { closeSync, existsSync, mkdirSync, openSync, readFileSync, renameSync, unlinkSync, writeSync } from "node:fs";
import { join } from "node:path";
import { config } from "./config.ts";

export interface LockInfo {
  runId: string;
  pid: number;
  at: string;
}

export type Acquire =
  | { kind: "acquired" }
  | { kind: "stale"; info: LockInfo | null } // lucchetto di una sveglia morta, ora è nostro
  | { kind: "busy"; info: LockInfo | null }; // un'altra sveglia è viva: non si lavora

export const lockPath = (dir: string) => join(dir, "run.lock");

function readLock(file: string): LockInfo | null {
  try {
    const i = JSON.parse(readFileSync(file, "utf8"));
    return typeof i.runId === "string" && typeof i.pid === "number" ? i : null;
  } catch {
    return null;
  }
}

function alive(pid: number): boolean {
  try { process.kill(pid, 0); return true; } catch (e: any) { return e?.code === "EPERM"; }
}

const isStale = (i: LockInfo | null, now: number) =>
  !i || !alive(i.pid) || now - Date.parse(i.at) > config.lockMaxAgeMs;

function create(file: string, info: LockInfo): boolean {
  try {
    const fd = openSync(file, "wx"); // esclusivo: ne passa uno solo
    writeSync(fd, JSON.stringify(info));
    closeSync(fd);
    return true;
  } catch (e: any) {
    if (e?.code === "EEXIST") return false;
    throw e;
  }
}

// Prendere il lucchetto di una sveglia morta è atomico: rename del file vecchio, ne riesce uno solo.
export function acquireLock(dir: string, runId: string, now = Date.now()): Acquire {
  mkdirSync(dir, { recursive: true });
  const file = lockPath(dir);
  const mine: LockInfo = { runId, pid: process.pid, at: new Date(now).toISOString() };
  if (create(file, mine)) return { kind: "acquired" };

  const info = readLock(file);
  if (!isStale(info, now)) return { kind: "busy", info };
  try {
    renameSync(file, `${file}.stale-${process.pid}-${Math.random().toString(36).slice(2)}`);
  } catch {
    return { kind: "busy", info }; // un'altra sveglia ha già preso quel lucchetto
  }
  if (!create(file, mine)) return { kind: "busy", info: readLock(file) };
  return { kind: "stale", info };
}

export function releaseLock(dir: string, runId: string): void {
  const file = lockPath(dir);
  if (existsSync(file) && readLock(file)?.runId === runId) {
    try { unlinkSync(file); } catch { /* già tolto */ }
  }
}

export const lockInfo = (dir: string) => (existsSync(lockPath(dir)) ? readLock(lockPath(dir)) : null);
