import { afterEach, describe, expect, test } from "bun:test";
import {
  formattaCicloAvviato, formattaCicloFermato, formattaPosizioneChiusa, formattaSegnale,
  MemoryNotifier, notificaCicloAvviato, notificaErroreMercato, notificaPosizioneChiusa, notificaSegnale,
  TelegramNotifier,
} from "../src/notify.ts";
import { config } from "../src/config.ts";
import { registerSecrets } from "../src/log.ts";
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
  test("riga del prezzo esatta", () => {
    expect(formattaSegnale(segnale, quando).split("\n")[1]).toBe("Prezzo di riferimento: 64321,5");
  });
  test("ora legale: 10:30 UTC di luglio sono le 12:30 a Roma", () => {
    expect(formattaCicloAvviato(new Date("2026-07-18T10:30:00Z"))).toBe("Ciclo avviato. Ora: 2026-07-18 12:30 (Roma)");
  });
  test("a cavallo di mezzanotte la data è quella di Roma", () => {
    expect(formattaCicloAvviato(new Date("2026-11-18T23:30:00Z"))).toContain("2026-11-19 00:30 (Roma)");
  });
  test("segno deciso sul valore arrotondato: ±0,004 non diventano +0 né -0", () => {
    const t = (r: number, p: number) => formattaPosizioneChiusa({ ...op, risultato: r, risultatoPct: p }).split("\n")[0];
    expect(t(0.004, 0.004)).toBe("Posizione chiusa su ETHUSDC: 0 USDC (0%)");
    expect(t(-0.004, -0.004)).toBe("Posizione chiusa su ETHUSDC: 0 USDC (0%)");
    expect(t(0.006, 0.006)).toContain("+0,01 USDC (+0,01%)");
    expect(t(-0.006, -0.006)).toContain("-0,01 USDC (-0,01%)");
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
  test("un notifier che lancia non ferma il chiamante e l'errore va su stderr", async () => {
    const rotto: Notifier = { async send() { throw new Error("boom"); } };
    const orig = console.error; const err: string[] = [];
    console.error = (s: string) => void err.push(s);
    try { await notificaSegnale(rotto, segnale, quando); } finally { console.error = orig; }
    expect(err.join()).toContain("boom");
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
    let url = "", body: any, init0: any;
    finto((u: string, init: any) => { url = u; init0 = init; body = JSON.parse(init.body); return new Response("{}", { status: 200 }); });
    await new TelegramNotifier(TOKEN, "42").send("ciao");
    expect(url).toContain("/sendMessage");
    expect(init0.method).toBe("POST");
    expect(init0.headers["content-type"]).toBe("application/json");
    expect(init0.signal).toBeInstanceOf(AbortSignal);
    expect(body).toEqual({ chat_id: "42", text: "ciao" });
  });
  // Attesa finta: registra i millisecondi richiesti senza dormire.
  const attese = () => { const a: number[] = []; return { a, attesa: async (ms: number) => void a.push(ms) }; };
  const sequenza = (...risp: (() => Response)[]) => {
    let n = 0;
    finto(() => risp[Math.min(n++, risp.length - 1)]());
    return () => n;
  };
  const r429 = (retryAfter?: number) => () =>
    new Response(JSON.stringify(retryAfter === undefined ? { ok: false } : { ok: false, parameters: { retry_after: retryAfter } }), { status: 429 });

  for (const status of [429, 500]) {
    test(`${status} due volte: un solo nuovo tentativo, poi log, senza token`, async () => {
      const chiamate = sequenza(() => new Response("{}", { status }));
      const { l, log } = logs();
      const { a, attesa } = attese();
      await new TelegramNotifier(TOKEN, "42", log, attesa).send("x");
      expect(chiamate()).toBe(2);
      expect(a).toEqual([1000]);
      expect(l).toHaveLength(1);
      expect(l[0]).toContain(String(status));
      expect(l.join()).not.toContain(TOKEN);
    });
  }
  test("429 con retry_after: aspetta quanto dice Telegram, poi il secondo tentativo riesce", async () => {
    const chiamate = sequenza(r429(2), () => new Response("{}", { status: 200 }));
    const { l, log } = logs();
    const { a, attesa } = attese();
    await new TelegramNotifier(TOKEN, "42", log, attesa).send("x");
    expect(chiamate()).toBe(2);
    expect(a).toEqual([2000]);
    expect(l).toHaveLength(0);
  });
  test("429 senza retry_after: attesa fissa da config", async () => {
    sequenza(r429(), () => new Response("{}", { status: 200 }));
    const { a, attesa } = attese();
    await new TelegramNotifier(TOKEN, "42", undefined, attesa).send("x");
    expect(a).toEqual([config.notifiche.attesaRitentaMs]);
  });
  test("429 con corpo non JSON: attesa fissa da config", async () => {
    sequenza(() => new Response("<html>", { status: 429 }), () => new Response("{}", { status: 200 }));
    const { a, attesa } = attese();
    await new TelegramNotifier(TOKEN, "42", undefined, attesa).send("x");
    expect(a).toEqual([config.notifiche.attesaRitentaMs]);
  });
  test("429 con retry_after oltre il tetto: nessun nuovo tentativo, log", async () => {
    const chiamate = sequenza(r429(60));
    const { l, log } = logs();
    const { a, attesa } = attese();
    await new TelegramNotifier(TOKEN, "42", log, attesa).send("x");
    expect(chiamate()).toBe(1);
    expect(a).toEqual([]);
    expect(l[0]).toContain("429");
  });
  test("500 poi 200: il secondo tentativo consegna, niente log", async () => {
    const chiamate = sequenza(() => new Response("{}", { status: 500 }), () => new Response("{}", { status: 200 }));
    const { l, log } = logs();
    const { attesa } = attese();
    await new TelegramNotifier(TOKEN, "42", log, attesa).send("x");
    expect(chiamate()).toBe(2);
    expect(l).toHaveLength(0);
  });
  test("400: nessun nuovo tentativo", async () => {
    const chiamate = sequenza(() => new Response("{}", { status: 400 }));
    const { a, attesa } = attese();
    await new TelegramNotifier(TOKEN, "42", undefined, attesa).send("x");
    expect(chiamate()).toBe(1);
    expect(a).toEqual([]);
  });
  test("secondo tentativo che lancia: non lancia, log", async () => {
    let n = 0;
    finto(() => { if (n++ === 0) return new Response("{}", { status: 500 }); throw new TypeError("rete giù"); });
    const { l, log } = logs();
    await new TelegramNotifier(TOKEN, "42", log, attese().attesa).send("x");
    expect(l[0]).toContain("non raggiungibile");
  });
  test("non configurato: una sola riga di log per notifier, ma ogni messaggio va sul terminale", async () => {
    const { l, log } = logs();
    const t = new TelegramNotifier("", "", log);
    const out = await catturaConsole(async () => { await t.send("a"); await t.send("b"); });
    expect(l).toHaveLength(1);
    expect(l[0]).toContain("non configurato");
    expect(out).toHaveLength(2);
  });
  test("token non standard registrato: mai nel messaggio, nell'invio o nel log", async () => {
    const strano = "segreto-non-standard-9f8e7d";
    registerSecrets([strano]);
    try {
      let body: any;
      finto((_u: string, init: any) => { body = JSON.parse(init.body); return new Response("{}", { status: 500 }); });
      const { l, log } = logs();
      await new TelegramNotifier(strano, "42", log, attese().attesa).send(`errore con ${strano}`);
      expect(body.text).not.toContain(strano);
      expect(l.join()).not.toContain(strano);
      const m = new MemoryNotifier();
      await m.send(`token ${strano}`);
      expect(m.messages[0]).not.toContain(strano);
    } finally { registerSecrets([]); }
  });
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
