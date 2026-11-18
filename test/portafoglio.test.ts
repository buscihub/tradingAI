import { describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { config } from "../src/config.ts";
import { costoGiroPct } from "../src/costi.ts";
import {
  apri,
  chiudi,
  ErrorePortafoglio,
  idSegnale,
  leggiPortafoglio,
  nuovoPortafoglio,
  portafoglioPath,
  posizioneAperta,
  type RegolePortafoglio,
  scriviPortafoglio,
  spesoPosizione,
  validaStato,
  valorePortafoglio,
} from "../src/portafoglio.ts";
import type { StatoPortafoglio } from "../src/types.ts";
import type { Segnale } from "../src/valutatore.ts";

const regole: RegolePortafoglio = {
  rischio: { quotaCapitalePct: 33, maxPosizioni: 3, perditaMaxGiornalieraPct: 3 },
  costi: { commissionePct: 0.25, slippagePct: 0.1 },
};
const T = Date.UTC(2026, 10, 18, 14, 0) / 1000; // 2026-11-18 14:00 UTC, in secondi
const ORA = 3600;
const compra = (mercato: string, prezzo: number): Segnale =>
  ({ azione: "compra", mercato, prezzo, motivo: `ingresso su ${mercato}`, condizioni: [] });
const vendi = (mercato: string, prezzo: number): Segnale =>
  ({ azione: "vendi", mercato, prezzo, motivo: `uscita da ${mercato}`, condizioni: [] });
const dir = () => mkdtempSync(join(tmpdir(), "portafoglio-"));

// Apre e pretende che sia andata: semplifica i test che costruiscono uno stato.
function aperto(stato: StatoPortafoglio, mercato: string, prezzo: number, tempo = T, prezzi: Record<string, number> = {}) {
  const e = apri(stato, compra(mercato, prezzo), tempo, prezzi, regole);
  if (e.esito !== "eseguita") throw new Error(`apertura attesa, trovato ${e.esito}: ${e.motivo}`);
  return e;
}

describe("id deterministico (ADR-0003, ADR-0022)", () => {
  test("data e ora UTC dell'apertura della candela, mercato e lato", () => {
    expect(idSegnale("BTCUSDC", T, "buy")).toBe("2026-11-18-1400-BTCUSDC-buy");
    expect(idSegnale("ETHUSDC", T + 30 * 60, "sell")).toBe("2026-11-18-1430-ETHUSDC-sell");
    expect(idSegnale("BTCUSDC", T, "buy").length).toBeLessThanOrEqual(36); // orderLinkId di Bybit, Fase 9
  });
  test("tempo in millisecondi, non intero o non positivo → errore", () => {
    expect(() => idSegnale("BTCUSDC", T * 1000, "buy")).toThrow(ErrorePortafoglio);
    expect(() => idSegnale("BTCUSDC", T + 0.5, "buy")).toThrow(ErrorePortafoglio);
    expect(() => idSegnale("BTCUSDC", 0, "buy")).toThrow(ErrorePortafoglio);
    expect(() => idSegnale("BTCUSDC", NaN, "buy")).toThrow(ErrorePortafoglio);
  });
  test("mercato vuoto o con caratteri strani → errore", () => {
    expect(() => idSegnale("", T, "buy")).toThrow(ErrorePortafoglio);
    expect(() => idSegnale("BTC/USDC", T, "buy")).toThrow(ErrorePortafoglio);
  });
});

describe("portafoglio nuovo", () => {
  test("il capitale iniziale di config.ts è 120 USDC, tutto in cassa", () => {
    expect(config.portafoglio.capitaleIniziale).toBe(120);
    const s = nuovoPortafoglio(config.portafoglio.capitaleIniziale);
    expect(s).toEqual({ versione: 1, capitaleIniziale: 120, cassa: 120, posizioni: {}, operazioni: [] });
  });
  test("capitale non positivo o non finito → errore", () => {
    for (const c of [0, -1, NaN, Infinity]) expect(() => nuovoPortafoglio(c)).toThrow(ErrorePortafoglio);
  });
});

describe("apertura e chiusura (A11)", () => {
  test("verifica di A11: apri e chiudi allo stesso prezzo → risultato negativo, pari a −costoGiroPct", () => {
    const a = aperto(nuovoPortafoglio(120), "BTCUSDC", 100);
    const c = chiudi(a.stato, vendi("BTCUSDC", 100), T, regole);
    expect(c.esito).toBe("eseguita");
    if (c.esito !== "eseguita") return;
    const op = c.dettaglio;
    expect(op.risultato).toBeLessThan(0);
    expect(op.risultatoPct).toBeCloseTo(-costoGiroPct(regole.costi), 10); // −0,6976%
    expect(op.risultatoPct).toBeCloseTo(-0.6976, 4);
    expect(op.risultato).toBeCloseTo(39.6 * -costoGiroPct(regole.costi) / 100, 10);
    // La cassa torna a 120 meno esattamente il risultato.
    expect(c.stato.cassa).toBeCloseTo(120 + op.risultato, 10);
    expect(c.stato.posizioni).toEqual({});
    expect(c.stato.operazioni).toEqual([op]);
    expect(op.durataSecondi).toBe(0);
  });

  test("la posizione salva prezzo del segnale ed eseguito, quantità, momento, commissione e id del segnale", () => {
    const a = aperto(nuovoPortafoglio(120), "BTCUSDC", 100);
    const p = a.dettaglio;
    expect(p).toEqual({
      id: "2026-11-18-1400-BTCUSDC-buy",
      idSegnale: "2026-11-18-1400-BTCUSDC-buy",
      mercato: "BTCUSDC",
      quantita: p.quantita,
      prezzoSegnale: 100,
      prezzoEseguito: 100.1, // slippage 0,1% in acquisto: più alto
      tempoIngresso: T,
      commissioneIngresso: p.commissioneIngresso,
      motivoIngresso: "ingresso su BTCUSDC",
    });
    // 39,6 = controvalore + 0,25% del controvalore.
    expect(p.commissioneIngresso).toBeCloseTo(39.6 - 39.6 / 1.0025, 12);
    expect(p.quantita).toBeCloseTo(39.6 / 1.0025 / 100.1, 12);
    expect(spesoPosizione(p)).toBeCloseTo(39.6, 12);
    expect(a.stato.cassa).toBeCloseTo(80.4, 12);
  });

  test("al valutatore va il prezzo del segnale, non l'eseguito (ADR-0022, punto 1)", () => {
    const p = aperto(nuovoPortafoglio(120), "BTCUSDC", 100).dettaglio;
    expect(posizioneAperta(p)).toEqual({ mercato: "BTCUSDC", prezzoIngresso: 100, tempoIngresso: T });
  });

  test("chiusura con guadagno: prezzi eseguiti, durata, commissioni, motivi e risultato sul capitale speso", () => {
    const a = aperto(nuovoPortafoglio(120), "ETHUSDC", 2000);
    const c = chiudi(a.stato, vendi("ETHUSDC", 2160), T + 5 * ORA, regole); // +8% sul segnale
    if (c.esito !== "eseguita") throw new Error(c.motivo);
    const op = c.dettaglio;
    expect(op.id).toBe("2026-11-18-1400-ETHUSDC-buy");
    expect(op.prezzoIngresso).toBeCloseTo(2002, 9);
    expect(op.prezzoUscita).toBeCloseTo(2160 * 0.999, 9); // più basso in vendita
    expect(op.durataSecondi).toBe(5 * ORA);
    expect(op.tempoUscita).toBe(T + 5 * ORA);
    expect(op.motivoIngresso).toBe("ingresso su ETHUSDC");
    expect(op.motivoUscita).toBe("uscita da ETHUSDC");
    const commUscita = op.quantita * op.prezzoUscita * 0.0025;
    expect(op.commissioni).toBeCloseTo(a.dettaglio.commissioneIngresso + commUscita, 10);
    expect(op.risultatoPct).toBeCloseTo(7.2466, 3); // +8% di mercato, circa +7,25% netto
    expect(op.risultatoPct).toBeCloseTo((op.risultato / 39.6) * 100, 10);
  });

  test("le funzioni sono pure: lo stato ricevuto non cambia", () => {
    const s = nuovoPortafoglio(120);
    const copia = structuredClone(s);
    const a = aperto(s, "BTCUSDC", 100);
    expect(s).toEqual(copia);
    const dopoApertura = structuredClone(a.stato);
    chiudi(a.stato, vendi("BTCUSDC", 90), T + ORA, regole);
    expect(a.stato).toEqual(dopoApertura);
  });

  test("stessi argomenti, stesso risultato", () => {
    const s = nuovoPortafoglio(120);
    expect(apri(s, compra("SOLUSDC", 150), T, {}, regole)).toEqual(apri(s, compra("SOLUSDC", 150), T, {}, regole));
  });
});

describe("quota di capitale (ADR-0022, punto 6)", () => {
  test("portafoglio vuoto → il 33% di 120 per ogni coin, finché c'è cassa", () => {
    const a = aperto(nuovoPortafoglio(120), "BTCUSDC", 100);
    expect(spesoPosizione(a.dettaglio)).toBeCloseTo(39.6, 10);
  });

  test("con posizioni aperte la quota è sul valore attuale, alla chiusura della stessa candela", () => {
    const a = aperto(nuovoPortafoglio(120), "BTCUSDC", 100);
    const qBtc = a.dettaglio.quantita;
    // BTC sale da 100 a 150: il valore del portafoglio cresce e la quota della seconda coin con lui.
    const valore = 80.4 + qBtc * 150;
    expect(valorePortafoglio(a.stato, { BTCUSDC: 150 })).toBeCloseTo(valore, 10);
    const b = aperto(a.stato, "ETHUSDC", 2000, T + ORA, { BTCUSDC: 150 });
    expect(spesoPosizione(b.dettaglio)).toBeCloseTo(0.33 * valore, 10);
    expect(b.stato.cassa).toBeCloseTo(80.4 - 0.33 * valore, 10);
  });

  test("tre coin a prezzi fermi → tre terzi uguali, l'1% resta in cassa", () => {
    let s = aperto(nuovoPortafoglio(120), "BTCUSDC", 100).stato;
    s = aperto(s, "ETHUSDC", 2000, T, { BTCUSDC: 100 }).stato;
    const c = aperto(s, "SOLUSDC", 150, T, { BTCUSDC: 100, ETHUSDC: 2000 });
    // Il valore scende solo dei costi già pagati: la terza quota è appena sotto 39,6.
    expect(spesoPosizione(c.dettaglio)).toBeGreaterThan(39.4);
    expect(spesoPosizione(c.dettaglio)).toBeLessThan(39.6);
    expect(c.stato.cassa).toBeGreaterThan(0);
  });

  test("la quota non supera mai la cassa", () => {
    const larga: RegolePortafoglio = { ...regole, rischio: { ...regole.rischio, quotaCapitalePct: 60 } };
    const a = apri(nuovoPortafoglio(120), compra("BTCUSDC", 100), T, {}, larga);
    if (a.esito !== "eseguita") throw new Error(a.motivo);
    expect(a.stato.cassa).toBeCloseTo(48, 10);
    const b = apri(a.stato, compra("ETHUSDC", 2000), T, { BTCUSDC: 100 }, larga); // il 60% del valore è più di 48
    if (b.esito !== "eseguita") throw new Error(b.motivo);
    expect(spesoPosizione(b.dettaglio)).toBeCloseTo(48, 10);
    expect(b.stato.cassa).toBe(0);
    const c = apri(b.stato, compra("SOLUSDC", 150), T, { BTCUSDC: 100, ETHUSDC: 2000 }, larga);
    expect(c.esito).toBe("rifiutata");
    expect(c.motivo).toContain("cassa esaurita");
    expect(c.stato).toBe(b.stato);
  });

  test("manca il prezzo di una posizione aperta → errore, non un valore a zero", () => {
    const a = aperto(nuovoPortafoglio(120), "BTCUSDC", 100);
    expect(() => apri(a.stato, compra("ETHUSDC", 2000), T, {}, regole)).toThrow(/prezzo di BTCUSDC/);
    expect(() => apri(a.stato, compra("ETHUSDC", 2000), T, { BTCUSDC: NaN }, regole)).toThrow(ErrorePortafoglio);
  });
});

describe("ripetizioni e rifiuti", () => {
  test("stessa apertura due volte (posizione ancora aperta) → già eseguita, stato invariato", () => {
    const a = aperto(nuovoPortafoglio(120), "BTCUSDC", 100);
    const r = apri(a.stato, compra("BTCUSDC", 100), T, {}, regole);
    expect(r.esito).toBe("già eseguita");
    expect(r.stato).toBe(a.stato);
  });

  test("stessa apertura dopo la chiusura → già eseguita, non riapre", () => {
    const a = aperto(nuovoPortafoglio(120), "BTCUSDC", 100);
    const c = chiudi(a.stato, vendi("BTCUSDC", 110), T + ORA, regole);
    const r = apri(c.stato, compra("BTCUSDC", 100), T, {}, regole);
    expect(r.esito).toBe("già eseguita");
    expect(r.stato).toBe(c.stato);
  });

  test("seconda apertura sullo stesso mercato con un altro id → rifiutata", () => {
    const a = aperto(nuovoPortafoglio(120), "BTCUSDC", 100);
    const r = apri(a.stato, compra("BTCUSDC", 105), T + ORA, { BTCUSDC: 105 }, regole);
    expect(r.esito).toBe("rifiutata");
    expect(r.motivo).toContain("c'è già la posizione 2026-11-18-1400-BTCUSDC-buy");
    expect(r.stato).toBe(a.stato);
  });

  test("apertura sulla candela di una chiusura (sveglia rilanciata) o prima → rifiutata; dopo → eseguita", () => {
    const a = aperto(nuovoPortafoglio(120), "BTCUSDC", 100);
    const c = chiudi(a.stato, vendi("BTCUSDC", 85), T + 3 * ORA, regole);
    const stessa = apri(c.stato, compra("BTCUSDC", 85), T + 3 * ORA, {}, regole);
    expect(stessa.esito).toBe("rifiutata");
    expect(stessa.motivo).toContain("si è chiusa su questa candela o dopo");
    expect(apri(c.stato, compra("BTCUSDC", 85), T + 2 * ORA, {}, regole).esito).toBe("rifiutata");
    expect(apri(c.stato, compra("BTCUSDC", 85), T + 4 * ORA, {}, regole).esito).toBe("eseguita");
    // Su un altro mercato la chiusura di BTC non conta.
    expect(apri(c.stato, compra("ETHUSDC", 2000), T + 3 * ORA, {}, regole).esito).toBe("eseguita");
  });

  test("stessa chiusura due volte → già eseguita, la cassa non incassa due volte", () => {
    const a = aperto(nuovoPortafoglio(120), "BTCUSDC", 100);
    const c = chiudi(a.stato, vendi("BTCUSDC", 110), T + ORA, regole);
    const r = chiudi(c.stato, vendi("BTCUSDC", 110), T + ORA, regole);
    expect(r.esito).toBe("già eseguita");
    expect(r.stato).toBe(c.stato);
  });

  test("chiusura senza posizione → rifiutata", () => {
    const r = chiudi(nuovoPortafoglio(120), vendi("BTCUSDC", 100), T, regole);
    expect(r.esito).toBe("rifiutata");
    expect(r.motivo).toContain("nessuna posizione aperta su BTCUSDC");
  });
});

describe("errori di chi chiama", () => {
  const s = nuovoPortafoglio(120);
  test("azione sbagliata", () => {
    expect(() => apri(s, vendi("BTCUSDC", 100), T, {}, regole)).toThrow(/atteso un segnale "compra"/);
    const a = aperto(s, "BTCUSDC", 100);
    expect(() => chiudi(a.stato, compra("BTCUSDC", 100), T, regole)).toThrow(/atteso un segnale "vendi"/);
  });
  test("tempo in millisecondi → errore, la posizione non nasce", () => {
    expect(() => apri(s, compra("BTCUSDC", 100), T * 1000, {}, regole)).toThrow(/secondi UTC/);
  });
  test("prezzo del segnale non valido", () => {
    for (const p of [0, -5, NaN, Infinity]) expect(() => apri(s, compra("BTCUSDC", p), T, {}, regole)).toThrow(ErrorePortafoglio);
  });
  test("uscita prima dell'ingresso", () => {
    const a = aperto(s, "BTCUSDC", 100);
    expect(() => chiudi(a.stato, vendi("BTCUSDC", 100), T - ORA, regole)).toThrow(/prima dell'ingresso/);
  });
  test("costi impossibili → errore da costi.ts", () => {
    const rotte: RegolePortafoglio = { ...regole, costi: { commissionePct: -1, slippagePct: 0.1 } };
    expect(() => apri(s, compra("BTCUSDC", 100), T, {}, rotte)).toThrow(/commissionePct/);
  });
});

describe("file del portafoglio", () => {
  test("assente → portafoglio nuovo, e il file non si crea leggendo", () => {
    const d = dir();
    const { stato, nuovo } = leggiPortafoglio(d, 120);
    expect(nuovo).toBe(true);
    expect(stato).toEqual(nuovoPortafoglio(120));
    expect(existsSync(portafoglioPath(d))).toBe(false);
  });

  test("scritto e riletto è lo stesso, nessun file temporaneo rimasto", () => {
    const d = join(dir(), "state"); // la cartella non c'è ancora
    let s = aperto(nuovoPortafoglio(120), "BTCUSDC", 100).stato;
    s = chiudi(s, vendi("BTCUSDC", 97), T + ORA, regole).stato;
    s = aperto(s, "ETHUSDC", 2000, T + 2 * ORA).stato;
    scriviPortafoglio(d, s);
    expect(leggiPortafoglio(d, 999)).toEqual({ stato: s, nuovo: false }); // il capitale passato non conta più
    expect(readdirSync(d)).toEqual(["portafoglio.json"]);
  });

  test("validaStato accetta ogni stato prodotto da apri e chiudi", () => {
    const a = aperto(nuovoPortafoglio(120), "BTCUSDC", 100);
    expect(validaStato(structuredClone(a.stato))).toEqual(a.stato);
  });
});
