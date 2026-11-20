import { config } from "./config.ts";
import { redact, type Logger } from "./log.ts";
import { fmtRome } from "./time.ts";
import type { Notifier, OperazioneChiusa } from "./types.ts";
import { fmt, type Segnale } from "./valutatore.ts";

// Tetto all'attesa tra i due tentativi: oltre questo, un retry_after di Telegram non si aspetta (la sveglia non resta ferma).
const ATTESA_MAX_MS = 5_000;
const dormi = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export class TelegramNotifier implements Notifier {
  private avvisatoNonConfigurato = false;
  // `attesa` è iniettabile: i test non dormono davvero.
  constructor(
    private token: string, private chatId: string, private log?: Logger,
    private attesa: (ms: number) => Promise<void> = dormi,
  ) {}

  async send(text: string): Promise<void> {
    // Token o chat id mancanti: niente rete, il messaggio va nel terminale e la sveglia prosegue (A16).
    if (!this.token || !this.chatId) {
      if (!this.avvisatoNonConfigurato) {
        this.avvisatoNonConfigurato = true; // una volta sola per notifier, non una riga a messaggio
        this.log?.line("telegram", "non configurato (token o chat id mancanti): i messaggi vanno solo nel terminale");
      }
      await new ConsoleNotifier().send(text);
      return;
    }
    try {
      let res = await this.invia(text);
      if (!res.ok && (res.status === 429 || res.status >= 500)) {
        // Un solo nuovo tentativo: dopo, il messaggio si perde e lo dice il log.
        const ms = await this.attesaPrima(res);
        if (ms !== null) {
          await this.attesa(ms);
          res = await this.invia(text);
        }
      }
      if (!res.ok) this.log?.line("telegram", `risposta ${res.status}: messaggio non consegnato`);
    } catch (e: any) {
      // Se Telegram non risponde, la sveglia non si ferma: lo scriviamo nel log.
      this.log?.line("telegram", `non raggiungibile (${e?.name ?? "errore"}): messaggio non consegnato`);
    }
  }

  private invia(text: string): Promise<Response> {
    return fetch(`https://api.telegram.org/bot${this.token}/sendMessage`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ chat_id: this.chatId, text: redact(text) }),
      signal: AbortSignal.timeout(config.telegramTimeoutMs),
    });
  }

  // Quanto aspettare prima del secondo tentativo; null = non ritentare (attesa chiesta troppo lunga).
  private async attesaPrima(res: Response): Promise<number | null> {
    if (res.status !== 429) return config.notifiche.attesaRitentaMs;
    let secondi: unknown;
    try { secondi = (await res.json())?.parameters?.retry_after; } catch { /* corpo non JSON: attesa fissa */ }
    if (typeof secondi !== "number" || !(secondi >= 0)) return config.notifiche.attesaRitentaMs;
    const ms = secondi * 1000;
    return ms > ATTESA_MAX_MS ? null : ms;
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
// Il segno si decide sul valore già arrotondato (come fmtSegno in valutatore.ts, non esportato): +0,004 → "0", non "+0".
const conSegno = (x: number, decimali: number) => {
  const testo = fmt(x, decimali);
  return testo !== "0" && x > 0 ? `+${testo}` : testo;
};
const usdc = (x: number) => conSegno(x, 2) + " USDC";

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
    `Posizione chiusa su ${o.mercato}: ${usdc(o.risultato)} (${conSegno(o.risultatoPct, 2)}%)`,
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
  } catch (e: any) {
    // Il canale di notifica non ferma mai il ciclo, ma l'errore non sparisce: va su stderr (senza segreti).
    console.error(redact(`notifica non inviata: ${e?.message ?? e}`));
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
