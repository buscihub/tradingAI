import { config, type Slot } from "./config.ts";

export interface RomeParts {
  date: string; // AAAA-MM-GG
  month: string; // AAAA-MM
  hh: number;
  mm: number;
  weekday: number; // 0 = domenica
}

const WD: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

export function romeParts(d: Date, tz = config.timezone): RomeParts {
  const f = new Intl.DateTimeFormat("en-GB", {
    timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", weekday: "short", hourCycle: "h23",
  });
  const p: Record<string, string> = {};
  for (const x of f.formatToParts(d)) p[x.type] = x.value;
  return {
    date: `${p.year}-${p.month}-${p.day}`,
    month: `${p.year}-${p.month}`,
    hh: Number(p.hour), mm: Number(p.minute), weekday: WD[p.weekday!]!,
  };
}

export const isWeekend = (p: RomeParts) => p.weekday === 0 || p.weekday === 6;
export const slotMinutes = (s: Slot) => Number(s.time.slice(0, 2)) * 60 + Number(s.time.slice(3));
export const slotById = (id: string): Slot | undefined =>
  config.slots.find((s) => s.id === id || s.time === id);

export const runIdOf = (date: string, slotId: string) => `${date}-${slotId}`;

// Sveglie previste in un giorno: nel weekend solo il briefing.
export function slotsForDay(p: RomeParts): Slot[] {
  return isWeekend(p) ? config.slots.filter((s) => s.id === "0900") : [...config.slots];
}

// La sveglia da lanciare adesso: già scattata, non più tardi di maxLateMinutes, più nuova dell'ultimo testimone.
export function dueSlot(now: Date, lastRunId: string | null): Slot | null {
  const p = romeParts(now);
  const cur = p.hh * 60 + p.mm;
  const cands = slotsForDay(p).filter((s) => {
    const m = slotMinutes(s);
    return m <= cur && cur - m <= config.maxLateMinutes;
  });
  const s = cands[cands.length - 1];
  if (!s) return null;
  return !lastRunId || runIdOf(p.date, s.id) > lastRunId ? s : null;
}

// L'ultima sveglia dovuta oggi (per `once` senza --slot).
export function latestSlotToday(now: Date): Slot | null {
  const p = romeParts(now);
  const cur = p.hh * 60 + p.mm;
  const c = slotsForDay(p).filter((s) => slotMinutes(s) <= cur);
  return c[c.length - 1] ?? null;
}

// Sveglie attese tra due run id (esclusi gli estremi): quelle saltate.
export function skippedBetween(lastRunId: string | null, runId: string): string[] {
  if (!lastRunId || lastRunId >= runId) return [];
  const out: string[] = [];
  const start = Date.parse(lastRunId.slice(0, 10) + "T12:00:00Z");
  const end = Date.parse(runId.slice(0, 10) + "T12:00:00Z");
  const days = Math.min(Math.round((end - start) / 86_400_000), 14);
  for (let i = 0; i <= days; i++) {
    const day = new Date(start + i * 86_400_000);
    const date = day.toISOString().slice(0, 10);
    const wd = day.getUTCDay();
    const slots = wd === 0 || wd === 6 ? config.slots.filter((s) => s.id === "0900") : config.slots;
    for (const s of slots) {
      const id = runIdOf(date, s.id);
      if (id > lastRunId && id < runId) out.push(`${date} ${s.time} (${s.name})`);
    }
  }
  return out;
}

export const nextSlots = (now: Date, n = 4): string[] => {
  const out: string[] = [];
  for (let i = 0; i < 8 && out.length < n; i++) {
    const d = new Date(now.getTime() + i * 86_400_000);
    const p = romeParts(d);
    const cur = i === 0 ? p.hh * 60 + p.mm : -1;
    for (const s of slotsForDay(p)) if (slotMinutes(s) > cur && out.length < n) out.push(`${p.date} ${s.time}`);
  }
  return out;
};

export const fmtRome = (d: Date) => {
  const p = romeParts(d);
  return `${p.date} ${String(p.hh).padStart(2, "0")}:${String(p.mm).padStart(2, "0")}`;
};
