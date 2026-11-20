import { afterEach, describe, expect, test } from "bun:test";
import {
  formattaCicloAvviato, formattaCicloFermato, formattaPosizioneChiusa, formattaSegnale,
  MemoryNotifier, notificaCicloAvviato, notificaErroreMercato, notificaPosizioneChiusa, notificaSegnale,
  TelegramNotifier,
} from "../src/notify.ts";
import { config } from "../src/config.ts";
import type { Notifier, OperazioneChiusa } from "../src/types.ts";
import type { Segnale } from "../src/valutatore.ts";

const quando = new Date("2026-11-18T10:30:00Z"); // 11:30 a Roma (CET)
const segnale: Segnale = { azione: "compra", mercato: "BTCUSDC", prezzo: 64321.5, motivo: "RSI a 28,4 sotto 32", condizioni: [] };
const op: OperazioneChiusa = {
  id: "1", mercato: "ETHUSDC", quantita: 1, prezzoIngresso: 3000, prezzoUscita: 3090, tempoIngresso: 0,
  tempoUscita: quando.getTime(), durataSecondi: 3600, risultato: 88.5, risultatoPct: 2.95, commissioni: 1.5,
  motivoIngresso: "incrocio medie", motivoUscita: "presa di profitto",
};

const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });
const finto = (f: (...a: any[]) => any) => { globalThis.fetch = f as any; };
const logs = () => { const l: string[] = []; return { l, log: { line: (t: string, m: string) => void l.push(`${t} ${m}`) } }; };
// Cattura console.log durante una chiamata.
async function catturaConsole(f: () => Promise<void>): Promise<string[]> {
  const orig = console.log; const out: string[] = [];
  console.log = (s: string) => void out.push(s);
  try { await f(); } finally { console.log = orig; }
  return out;
}

describe("formati", () => {
  test("segnale: azione e mercato in evidenza, prezzo, motivo, ora di Roma, nessuna conferma", () => {
    const t = formattaSegnale(segnale, quando);
    expect(t.split("\n")[0]).toBe("COMPRA BTCUSDC");
    expect(t).toContain("64321,5");
    expect(t).toContain("Motivo: RSI a 28,4 sotto 32");
    expect(t).toContain("2026-11-18 11:30 (Roma)");
    expect(t.toLowerCase()).not.toContain("conferma");
  });
  test("vendi in maiuscolo", () => {
    expect(formattaSegnale({ ...segnale, azione: "vendi" }, quando).startsWith("VENDI BTCUSDC")).toBe(true);
  });
  test("ciclo avviato e fermato", () => {
    expect(formattaCicloAvviato(quando)).toContain("Ciclo avviato");
    expect(formattaCicloFermato(quando, "Ctrl+C")).toContain("Motivo: Ctrl+C.");
    expect(formattaCicloFermato(quando)).not.toContain("Motivo");
  });
  test("posizione chiusa con risultato, segno e virgola italiana", () => {
    const t = formattaPosizioneChiusa(op);
    expect(t).toContain("+88,5 USDC (+2,95%)");
    expect(t).toContain("presa di profitto");
    expect(formattaPosizioneChiusa({ ...op, risultato: -3, risultatoPct: -0.1 })).toContain("-3 USDC (-0,1%)");
  });
});

describe("notifiche di servizio", () => {
  test("errore di mercato: solo oltre tre giri", async () => {
    const m = new MemoryNotifier();
    const soglia = config.notifiche.giriErroreMercato;
    expect(soglia).toBe(3);
    expect(await notificaErroreMercato(m, "SOLUSDC", soglia, "timeout", quando)).toBe(false);
    expect(m.messages).toHaveLength(0);
    expect(await notificaErroreMercato(m, "SOLUSDC", 4, "timeout", quando)).toBe(true);
    expect(m.messages[0]).toContain("SOLUSDC da 4 giri: timeout");
  });
  test("segnale, avvio e posizione chiusa arrivano al notifier", async () => {
    const m = new MemoryNotifier();
    await notificaSegnale(m, segnale, quando);
    await notificaCicloAvviato(m, quando);
    await notificaPosizioneChiusa(m, op);
    expect(m.messages).toHaveLength(3);
  });
  test("un notifier che lancia non ferma il chiamante", async () => {
    const rotto: Notifier = { async send() { throw new Error("boom"); } };
    await notificaSegnale(rotto, segnale, quando);
    expect(await notificaErroreMercato(rotto, "BTCUSDC", 9, "x", quando)).toBe(true);
  });
  test("senza notifier stampa nel terminale e va avanti", async () => {
    const out = await catturaConsole(() => notificaCicloAvviato(undefined, quando));
    expect(out.join("")).toContain("Ciclo avviato");
  });
});

describe("TelegramNotifier (fetch finto)", () => {
  const TOKEN = "123456789:ABCdefGhIJKlmNoPQRsTUVwxyZ_1234567";
  test("token o chat id mancanti: nessuna richiesta di rete, messaggio stampato", async () => {
    let chiamato = false;
    finto(() => { chiamato = true; return new Response("{}"); });
    const out = await catturaConsole(async () => {
      await new TelegramNotifier("", "42").send("ciao");
      await new TelegramNotifier(TOKEN, "").send("ciao");
    });
    expect(chiamato).toBe(false);
    expect(out).toHaveLength(2);
  });
  test("invio riuscito: chiama sendMessage con chat id e testo", async () => {
    let url = "", body: any;
    finto((u: string, init: any) => { url = u; body = JSON.parse(init.body); return new Response("{}", { status: 200 }); });
    await new TelegramNotifier(TOKEN, "42").send("ciao");
    expect(url).toContain("/sendMessage");
    expect(body).toEqual({ chat_id: "42", text: "ciao" });
  });
  for (const status of [429, 500]) {
    test(`risposta ${status}: non lancia, lo scrive nel log, senza token`, async () => {
      finto(() => new Response("{}", { status }));
      const { l, log } = logs();
      await new TelegramNotifier(TOKEN, "42", log).send("x");
      expect(l[0]).toContain(String(status));
      expect(l.join()).not.toContain(TOKEN);
    });
  }
  test("risposta non JSON con 200: non lancia", async () => {
    finto(() => new Response("<html>oops</html>", { status: 200 }));
    await new TelegramNotifier(TOKEN, "42").send("x");
  });
  test("timeout: non lancia e va nel log", async () => {
    finto(() => { const e = new Error("t"); e.name = "TimeoutError"; return Promise.reject(e); });
    const { l, log } = logs();
    await new TelegramNotifier(TOKEN, "42", log).send("x");
    expect(l[0]).toContain("TimeoutError");
  });
  test("fetch che lancia (rete assente): non lancia", async () => {
    finto(() => { throw new TypeError("rete giù"); });
    const { l, log } = logs();
    await new TelegramNotifier(TOKEN, "42", log).send("x");
    expect(l[0]).toContain("non raggiungibile");
  });
  test("il token non compare nel messaggio inviato", async () => {
    let body: any;
    finto((_u: string, init: any) => { body = JSON.parse(init.body); return new Response("{}"); });
    await new TelegramNotifier(TOKEN, "42").send(`errore con ${TOKEN}`);
    expect(body.text).not.toContain(TOKEN);
  });
});
