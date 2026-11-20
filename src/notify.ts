import { config } from "./config.ts";
import { redact, type Logger } from "./log.ts";
import { fmtRome } from "./time.ts";
import type { Notifier, OperazioneChiusa } from "./types.ts";
import { fmt, type Segnale } from "./valutatore.ts";

export class TelegramNotifier implements Notifier {
  constructor(private token: string, private chatId: string, private log?: Logger) {}
  async send(text: string): Promise<void> {
    // Token o chat id mancanti: niente rete, il messaggio va nel terminale e la sveglia prosegue (A16).
    if (!this.token || !this.chatId) {
      await new ConsoleNotifier().send(text);
      return;
    }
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

// ---------------------------------------------------------------------------------------------
// Testi dei messaggi (task 4.2, A16 adattato).
// Il testo si riallineerà al mockup nel task 5.2: i formatter sono funzioni pure e stanno qui
// apposta, così cambiare la forma dei messaggi non tocca l'invio. Niente "conferma dalla dashboard":
// i segnali delle regole si eseguono da soli (4.3), il messaggio informa e basta.
// Ora in fuso Europe/Rome (fmtRome); numeri all'italiana con fmt, senza Intl.
// ---------------------------------------------------------------------------------------------

// La soglia dei giri di errore di mercato (A16: "più di tre giri") sta in config.notifiche.giriErroreMercato.
// Il contatore dei giri consecutivi lo tiene il chiamante (ciclo, task 4.3): notify.ts non ha stato.

const ora = (d: Date) => fmtRome(d) + " (Roma)";
const usdc = (x: number) => (x > 0 ? "+" : "") + fmt(x, 2) + " USDC";

export function formattaSegnale(s: Segnale, quando: Date): string {
  const azione = s.azione === "compra" ? "COMPRA" : "VENDI";
  return [
    `${azione} ${s.mercato}`,
    `Prezzo di riferimento: ${fmt(s.prezzo, 4)}`,
    `Motivo: ${s.motivo}`,
    `Ora: ${ora(quando)}`,
  ].join("\n");
}

export const formattaCicloAvviato = (quando: Date) => `Ciclo avviato. Ora: ${ora(quando)}`;
export const formattaCicloFermato = (quando: Date, motivo?: string) =>
  `Ciclo fermato.${motivo ? ` Motivo: ${motivo}.` : ""} Ora: ${ora(quando)}`;

export function formattaErroreMercato(mercato: string, giri: number, dettaglio: string, quando: Date): string {
  return `Errore di mercato su ${mercato} da ${giri} giri: ${dettaglio}\nOra: ${ora(quando)}`;
}

export function formattaPosizioneChiusa(o: OperazioneChiusa): string {
  return [
    `Posizione chiusa su ${o.mercato}: ${usdc(o.risultato)} (${o.risultatoPct > 0 ? "+" : ""}${fmt(o.risultatoPct, 2)}%)`,
    `Ingresso ${fmt(o.prezzoIngresso, 4)}, uscita ${fmt(o.prezzoUscita, 4)}, commissioni ${fmt(o.commissioni, 2)} USDC`,
    `Perché si è aperta: ${o.motivoIngresso}`,
    `Perché si è chiusa: ${o.motivoUscita}`,
    `Ora: ${ora(new Date(o.tempoUscita))}`,
  ].join("\n");
}

// Invio che non fallisce mai: senza notifier stampa, e un'eccezione del notifier non risale al chiamante.
async function invia(notifier: Notifier | undefined, testo: string): Promise<void> {
  try {
    await (notifier ?? new ConsoleNotifier()).send(testo);
  } catch {
    // Il canale di notifica non ferma mai il ciclo.
  }
}

export const notificaSegnale = (n: Notifier | undefined, s: Segnale, quando: Date) => invia(n, formattaSegnale(s, quando));
export const notificaCicloAvviato = (n: Notifier | undefined, quando: Date) => invia(n, formattaCicloAvviato(quando));
export const notificaCicloFermato = (n: Notifier | undefined, quando: Date, motivo?: string) =>
  invia(n, formattaCicloFermato(quando, motivo));
export const notificaPosizioneChiusa = (n: Notifier | undefined, o: OperazioneChiusa) => invia(n, formattaPosizioneChiusa(o));

// Avvisa solo oltre la soglia; restituisce se ha inviato. Il conteggio dei giri lo tiene il chiamante.
export async function notificaErroreMercato(
  n: Notifier | undefined, mercato: string, giriConsecutivi: number, dettaglio: string, quando: Date,
): Promise<boolean> {
  if (giriConsecutivi <= config.notifiche.giriErroreMercato) return false;
  await invia(n, formattaErroreMercato(mercato, giriConsecutivi, dettaglio, quando));
  return true;
}
