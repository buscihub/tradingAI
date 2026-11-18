import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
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
  importoMinimo: 5,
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

  test("chiusura, riapertura, poi la chiusura vecchia ripetuta → già eseguita, la posizione nuova resta aperta", () => {
    const a = aperto(nuovoPortafoglio(120), "BTCUSDC", 100);
    const c = chiudi(a.stato, vendi("BTCUSDC", 110), T + ORA, regole);
    const b = aperto(c.stato, "BTCUSDC", 105, T + 2 * ORA);
    const r = chiudi(b.stato, vendi("BTCUSDC", 110), T + ORA, regole);
    expect(r.esito).toBe("già eseguita");
    expect(r.stato).toBe(b.stato);
    expect(r.stato.posizioni.BTCUSDC.id).toBe("2026-11-18-1600-BTCUSDC-buy");
  });

  test("posizioni aperte già al massimo (rischio.maxPosizioni) → rifiutata", () => {
    const due: RegolePortafoglio = { ...regole, rischio: { ...regole.rischio, maxPosizioni: 2 } };
    let s = apri(nuovoPortafoglio(120), compra("BTCUSDC", 100), T, {}, due).stato;
    s = apri(s, compra("ETHUSDC", 2000), T, { BTCUSDC: 100 }, due).stato;
    expect(Object.keys(s.posizioni)).toEqual(["BTCUSDC", "ETHUSDC"]);
    const r = apri(s, compra("SOLUSDC", 150), T, { BTCUSDC: 100, ETHUSDC: 2000 }, due);
    expect(r.esito).toBe("rifiutata");
    expect(r.motivo).toContain("già 2 posizioni aperte, il massimo è 2");
    expect(r.stato).toBe(s);
    // Con il limite di config/strategia.json (3) la terza entra.
    expect(apri(s, compra("SOLUSDC", 150), T, { BTCUSDC: 100, ETHUSDC: 2000 }, regole).esito).toBe("eseguita");
  });

  test("ordine sotto l'importo minimo (config.portafoglio.importoMinimo) → rifiutata", () => {
    expect(config.portafoglio.importoMinimo).toBe(5);
    // 33% di 12 USDC = 3,96 USDC, sotto i 5.
    const r = apri(nuovoPortafoglio(12), compra("BTCUSDC", 100), T, {}, regole);
    expect(r.esito).toBe("rifiutata");
    expect(r.motivo).toContain("sotto l'importo minimo di 5 USDC");
    expect(r.stato.cassa).toBe(12);
    // Il minimo vale sul controvalore: con 16 USDC la quota è 5,28, il controvalore 5,267 → entra.
    expect(apri(nuovoPortafoglio(16), compra("BTCUSDC", 100), T, {}, regole).esito).toBe("eseguita");
    // Con 15,15 USDC la quota è 4,9995: già sotto 5, e il controvalore (4,987) ancora di più → no.
    expect(apri(nuovoPortafoglio(15.15), compra("BTCUSDC", 100), T, {}, regole).esito).toBe("rifiutata");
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
  test("costi impossibili → ErrorePortafoglio con il messaggio di costi.ts, in apertura e in chiusura", () => {
    const rotte: RegolePortafoglio = { ...regole, costi: { commissionePct: -1, slippagePct: 0.1 } };
    expect(() => apri(s, compra("BTCUSDC", 100), T, {}, rotte)).toThrow(ErrorePortafoglio);
    expect(() => apri(s, compra("BTCUSDC", 100), T, {}, rotte)).toThrow(/apri 2026-11-18-1400-BTCUSDC-buy: .*commissionePct/);
    const a = aperto(s, "BTCUSDC", 100);
    expect(() => chiudi(a.stato, vendi("BTCUSDC", 100), T, rotte)).toThrow(ErrorePortafoglio);
    expect(() => chiudi(a.stato, vendi("BTCUSDC", 100), T, rotte)).toThrow(/chiudi .*commissionePct/);
  });
  test("importo minimo non valido", () => {
    for (const m of [-1, NaN]) {
      expect(() => apri(s, compra("BTCUSDC", 100), T, {}, { ...regole, importoMinimo: m })).toThrow(/importo minimo/);
    }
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

// --- Rompilo: guasti sulle scritture del file del portafoglio -------------------------------------------------------
// Il file è la verità sui soldi (regola 5): ogni guasto deve finire con il file vecchio o quello nuovo, mai con un
// portafoglio azzerato in silenzio.

const MODULO = join(import.meta.dir, "..", "src", "portafoglio.ts");

// Uno stato valido con `n` operazioni chiuse: serve un file grande, così una scrittura dura abbastanza da essere
// interrotta a metà.
function statoGrande(n: number, cassa = 120): StatoPortafoglio {
  const s = nuovoPortafoglio(120);
  s.cassa = cassa;
  for (let i = 0; i < n; i++) {
    s.operazioni.push({
      id: `op-${i}`, mercato: "BTCUSDC", quantita: 0.1, prezzoIngresso: 100, prezzoUscita: 101,
      tempoIngresso: T + i * ORA, tempoUscita: T + i * ORA + 60, durataSecondi: 60, risultato: 0.1, risultatoPct: 0.25,
      commissioni: 0.05, motivoIngresso: "ingresso di prova con un motivo lungo come quelli veri del valutatore",
      motivoUscita: "uscita di prova con un motivo lungo come quelli veri del valutatore",
    });
  }
  return s;
}

// Un sottoprocesso Bun che esegue `corpo` con il modulo del portafoglio già importato come `P`.
const figlio = (corpo: string) =>
  Bun.spawn(["bun", "-e", `const P = await import(${JSON.stringify(MODULO)});\n${corpo}`], { stdout: "pipe", stderr: "pipe" });

const scritto = (d: string, s: StatoPortafoglio) => {
  scriviPortafoglio(d, s);
  return readFileSync(portafoglioPath(d), "utf8");
};

describe("rompilo: file del portafoglio", () => {
  test("file scritto a metà (troncato) → errore leggibile, il file resta com'era", () => {
    const d = dir();
    const intero = scritto(d, statoGrande(3));
    const meta = intero.slice(0, Math.floor(intero.length / 2));
    writeFileSync(portafoglioPath(d), meta);
    expect(() => leggiPortafoglio(d, 120)).toThrow(/corrotto \(JSON non valido\)/);
    expect(readFileSync(portafoglioPath(d), "utf8")).toBe(meta);
  });

  test("file vuoto → errore, non un portafoglio nuovo da 120", () => {
    const d = dir();
    writeFileSync(portafoglioPath(d), "");
    expect(() => leggiPortafoglio(d, 120)).toThrow(ErrorePortafoglio);
  });

  test("file corrotto con JSON valido: ogni numero impossibile → errore, file intatto", () => {
    // Uno stato con una posizione aperta e un'operazione chiusa, così i guasti toccano tutte e due le parti.
    let s0 = aperto(nuovoPortafoglio(120), "ETHUSDC", 2000).stato;
    s0 = chiudi(s0, vendi("ETHUSDC", 2100), T + 3 * ORA, regole).stato;
    const base = aperto(s0, "BTCUSDC", 100).stato;
    const guasti: [string, (s: any) => void][] = [
      // operazioni
      ["operazioni[0]: mercato", (s) => { s.operazioni[0].mercato = "eth/usdc"; }],
      ["operazioni[0]: mercato", (s) => { s.operazioni[0].mercato = ""; }],
      ["prima di tempoIngresso", (s) => { s.operazioni[0].tempoUscita = T - ORA; s.operazioni[0].durataSecondi = -ORA; }],
      ["durataSecondi 60, attesa 10800", (s) => { s.operazioni[0].durataSecondi = 60; }],
      ["operazioni[0]: tempoUscita", (s) => { s.operazioni[0].tempoUscita = (T + 3 * ORA) * 1000; }],
      ["operazioni[0]: risultato", (s) => { s.operazioni[0].risultato = null; }],
      ["operazioni[0]: commissioni", (s) => { s.operazioni[0].commissioni = -0.1; }],
      // posizioni
      ["idSegnale", (s) => { s.posizioni.BTCUSDC.idSegnale = "altro"; }],
      ["chiave non valida come mercato", (s) => {
        s.posizioni.btcusdc = { ...s.posizioni.BTCUSDC, mercato: "btcusdc" };
        delete s.posizioni.BTCUSDC;
      }],
      ["versione", (s) => { s.versione = 2; }],
      ["cassa", (s) => { s.cassa = -1; }],
      ["cassa", (s) => { s.cassa = null; }], // un NaN finito nel JSON diventa null
      ["quantita", (s) => { s.posizioni.BTCUSDC.quantita = 0; }],
      ["diverso dalla chiave", (s) => { s.posizioni.ETHUSDC = s.posizioni.BTCUSDC; delete s.posizioni.BTCUSDC; }],
      ["tempoIngresso", (s) => { s.posizioni.BTCUSDC.tempoIngresso = T * 1000; }],
      ["id ripetuto", (s) => { s.operazioni.push({ ...statoGrande(1).operazioni[0], id: s.posizioni.BTCUSDC.id }); }],
      ["operazioni", (s) => { s.operazioni = {}; }],
    ];
    expect(validaStato(structuredClone(base))).toEqual(base); // senza guasti è valido
    for (const [atteso, rompi] of guasti) {
      const d = dir();
      const s: any = structuredClone(base);
      rompi(s);
      const testo = JSON.stringify(s);
      writeFileSync(portafoglioPath(d), testo);
      expect(() => leggiPortafoglio(d, 120)).toThrow(atteso);
      expect(readFileSync(portafoglioPath(d), "utf8")).toBe(testo);
    }
    const d = dir();
    writeFileSync(portafoglioPath(d), "[]");
    expect(() => leggiPortafoglio(d, 120)).toThrow("atteso un oggetto");
  });

  test("assente con un .tmp orfano di una scrittura interrotta → nuovo; presente → vale il file, il .tmp si ignora", () => {
    const d = dir();
    writeFileSync(`${portafoglioPath(d)}.tmp-99999`, '{"versione":1,"cass');
    expect(leggiPortafoglio(d, 120).nuovo).toBe(true);
    const s = aperto(nuovoPortafoglio(120), "BTCUSDC", 100).stato;
    scriviPortafoglio(d, s);
    expect(leggiPortafoglio(d, 120)).toEqual({ stato: s, nuovo: false });
  });

  test("dopo una scrittura riuscita i .tmp orfani del portafoglio spariscono; quelli di un processo vivo e gli altri file restano", async () => {
    const d = dir();
    const morto = Bun.spawn(["bun", "-e", ""]);
    await morto.exited;
    const orfano = `${portafoglioPath(d)}.tmp-${morto.pid}`;
    const vivo = `${portafoglioPath(d)}.tmp-${process.ppid}`; // il processo che ha lanciato i test è vivo
    const altri = [join(d, "baton.json.tmp-123"), `${portafoglioPath(d)}.tmp-nonunpid`];
    for (const f of [orfano, vivo, ...altri]) writeFileSync(f, "{");
    scriviPortafoglio(d, nuovoPortafoglio(120));
    expect(existsSync(orfano)).toBe(false);
    expect(existsSync(vivo)).toBe(true);
    for (const f of altri) expect(existsSync(f)).toBe(true);
    expect(leggiPortafoglio(d, 120).nuovo).toBe(false);
  });

  test("stato con un numero impossibile in memoria → non si scrive, il file precedente resta", () => {
    const d = dir();
    const prima = scritto(d, nuovoPortafoglio(120));
    const rotto = { ...nuovoPortafoglio(120), cassa: NaN };
    expect(() => scriviPortafoglio(d, rotto)).toThrow(/cassa NaN/);
    expect(readFileSync(portafoglioPath(d), "utf8")).toBe(prima);
    expect(readdirSync(d)).toEqual(["portafoglio.json"]);
  });

  test("scrittura che fallisce (il percorso è occupato da una cartella) → errore, nessun .tmp lasciato in giro", () => {
    const d = dir();
    mkdirSync(portafoglioPath(d));
    expect(() => scriviPortafoglio(d, nuovoPortafoglio(120))).toThrow();
    expect(readdirSync(d)).toEqual(["portafoglio.json"]);
    expect(() => leggiPortafoglio(d, 120)).toThrow(/non leggibile/);
  });

  test("due processi che scrivono insieme → ogni lettura è un portafoglio valido, alla fine uno dei due", async () => {
    const d = dir();
    scriviPortafoglio(d, nuovoPortafoglio(120));
    const scrittore = (cassaBase: number) => figlio(`
      const s = P.nuovoPortafoglio(120);
      for (let i = 0; i < 200; i++) P.scriviPortafoglio(${JSON.stringify(d)}, { ...s, cassa: ${cassaBase} + i / 1000 });
    `);
    const a = scrittore(10);
    const b = scrittore(50);
    let finito = false;
    const fine = Promise.all([a.exited, b.exited]).then(() => { finito = true; });
    let letture = 0;
    while (!finito) {
      const { stato } = leggiPortafoglio(d, 120); // lancia se trova un file a metà
      expect(stato.capitaleIniziale).toBe(120);
      letture++;
      await Bun.sleep(0);
    }
    await fine;
    expect(a.exitCode).toBe(0);
    expect(b.exitCode).toBe(0);
    expect(letture).toBeGreaterThan(0);
    const cassa = leggiPortafoglio(d, 120).stato.cassa;
    expect([10.199, 50.199].some((c) => Math.abs(c - cassa) < 1e-9)).toBe(true);
    expect(readdirSync(d)).toEqual(["portafoglio.json"]);
  }, 30_000);

  test("processo ucciso (SIGKILL) durante il salvataggio → il file è il vecchio o il nuovo, mai a metà", async () => {
    for (let giro = 0; giro < 3; giro++) {
      const d = dir();
      scriviPortafoglio(d, statoGrande(10, 1));
      // Lo stato grande si costruisce nel figlio: passarlo per intero sulla riga di comando supera il limite di argv.
      const op = statoGrande(1).operazioni[0];
      const p = figlio(`
        let i = 0;
        const op = ${JSON.stringify(op)};
        const grande = { ...P.nuovoPortafoglio(120), operazioni: Array.from({ length: 4000 }, (_, k) => ({ ...op, id: "op-" + k })) };
        for (;;) P.scriviPortafoglio(${JSON.stringify(d)}, { ...grande, cassa: 2 + (i++ % 100) });
      `);
      // Aspetta la prima scrittura completa del figlio, poi lo uccide in un momento qualsiasi.
      // Se il figlio muore da solo (errore di import, di sintassi) si esce subito e il test fallisce con il suo stderr,
      // invece di girare a vuoto fino al timeout.
      while (p.exitCode === null && leggiPortafoglio(d, 120).stato.operazioni.length === 10) await Bun.sleep(5);
      if (p.exitCode !== null) {
        throw new Error(`il figlio è uscito da solo (codice ${p.exitCode}): ${await new Response(p.stderr).text()}`);
      }
      await Bun.sleep(20 + giro * 37);
      p.kill("SIGKILL");
      await p.exited;
      expect(p.signalCode).toBe("SIGKILL");
      const { stato, nuovo } = leggiPortafoglio(d, 120);
      expect(nuovo).toBe(false);
      expect(stato.operazioni.length).toBe(4000);
      expect(stato.cassa).toBeGreaterThanOrEqual(2);
    }
  }, 60_000);
});
