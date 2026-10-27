import { config } from "./config.ts";
import { redact, type Logger } from "./log.ts";
import type { Notifier } from "./types.ts";

export class TelegramNotifier implements Notifier {
  constructor(private token: string, private chatId: string, private log?: Logger) {}
  async send(text: string): Promise<void> {
    try {
      const res = await fetch(`https://api.telegram.org/bot${this.token}/sendMessage`, {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ chat_id: this.chatId, text: redact(text) }),
        signal: AbortSignal.timeout(config.telegramTimeoutMs),
      });
      if (!res.ok) this.log?.line("telegram", `risposta ${res.status}: messaggio non consegnato`);
    } catch (e: any) {
      // Se Telegram non risponde, la sveglia non si ferma: lo scriviamo nel log.
      this.log?.line("telegram", `non raggiungibile (${e?.name ?? "errore"}): messaggio non consegnato`);
    }
  }
}

export class ConsoleNotifier implements Notifier {
  async send(text: string): Promise<void> {
    console.log("┌─ notifica\n" + redact(text).split("\n").map((l) => "│ " + l).join("\n") + "\n└─");
  }
}

export class MemoryNotifier implements Notifier {
  messages: string[] = [];
  async send(text: string): Promise<void> { this.messages.push(redact(text)); }
}
