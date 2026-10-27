import { appendFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";

// Le chiavi non compaiono mai: i valori noti e i pattern tipici diventano ***.
let secretValues: string[] = [];
export const registerSecrets = (vals: (string | undefined)[]) => {
  secretValues = vals.filter((v): v is string => !!v && v.length >= 6);
};

export function redact(text: string): string {
  let t = text;
  for (const s of secretValues) t = t.split(s).join("***");
  t = t.replace(/\b\d{6,}:[A-Za-z0-9_-]{20,}\b/g, "***"); // token Telegram
  t = t.replace(/sk-ant-[A-Za-z0-9_-]+/g, "***"); // token Claude
  return t;
}

export interface Logger {
  line(tag: string, msg: string): void;
}

export function fileLogger(dir: string, runId: string, echo = true): Logger {
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `${runId}.log`);
  return {
    line(tag, msg) {
      const out = redact(`[${tag.padEnd(9)}] ${msg}`);
      try { appendFileSync(file, out + "\n"); } catch { /* il log non ferma la sveglia */ }
      if (echo) console.log(out);
    },
  };
}

export const nullLogger: Logger = { line() {} };
