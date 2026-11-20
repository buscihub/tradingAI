import { resolve } from "node:path";

// Tutti i numeri del trader. Cambiali qui; la gabbia (cage.ts) li legge da qui.

export const PAPER_ENDPOINT = "https://paper-api.alpaca.markets";
export const DATA_ENDPOINT = "https://data.alpaca.markets";

export const config = {
  // Soldi finti: il conto paper si imposta a questa cifra col "Reset" su Alpaca.
  startCapital: 500,
  // Versamento mensile simulato (solo broker finto: Alpaca paper non accetta versamenti).
  monthlyDeposit: 150,
  minOrderUsd: 1,

  timezone: "Europe/Rome",
  // Sveglie in ora di Roma. Nel weekend e nei festivi solo il briefing.
  slots: [
    { id: "0900", time: "09:00", name: "briefing", orders: false },
    { id: "1540", time: "15:40", name: "apertura", orders: true },
    { id: "1830", time: "18:30", name: "metà seduta", orders: true },
    { id: "2140", time: "21:40", name: "chiusura", orders: true },
  ],
  // Oltre questo ritardo una sveglia non si recupera: un ordine di ore fa non ha più senso.
  maxLateMinutes: 60,

  cage: {
    // Nucleo: accumulo lento. Tattica: piccola quota attiva con stop loss.
    core: ["VT", "VOO", "BND", "SCHD", "GLD"],
    tactical: ["QQQ", "IWM", "TLT"],
    coreMaxPct: 0.35,
    tacticalMaxPct: 0.05,
    tacticalTotalMaxPct: 0.15,
    maxPositions: 6,
    tacticalStopPct: 0.04,
    // Nel nucleo non si vende da soli: sotto questa soglia c'è solo un allarme.
    coreAlertPct: 0.10,
  },

  // Dati di mercato cripto: endpoint pubblici di Bybit EU, nessuna chiave.
  // Bybit EU ha un libro ordini suo, diverso da api.bybit.com: si misura dove si opera (ADR-0013).
  market: {
    baseUrl: "https://api.bybit.eu",
    // USDC o USDT: da verificare quale è tradabile col tuo account (MiCA limita USDT in UE).
    quote: "USDC",
    coins: ["BTC", "ETH", "SOL"],
    // Minuti di una candela (Bybit: 1, 3, 5, 15, 30, 60, 120, 240, 360, 720).
    interval: "60",
    maxCandles: 500,
    // Bybit limita la frequenza: mai più di una richiesta al secondo.
    minRequestGapMs: 1000,
    timeoutMs: 10_000,
  },

  // Scout settimanale: tutte le soglie sono scelte dell'autore (ADR-0023).
  scout: {
    turnoverMinUsdc: 25_000, // turnover 24h minimo della coppia, in USDC
    spreadMaxBp: 50, // (ask - bid) / medio, in punti base
    momentumDays: 7, // finestra del momentum, in candele giornaliere chiuse
    minClosedDays: 30, // storia minima: meno candele D chiuse = coppia troppo nuova
    klineLimit: 40, // candele D richieste per ogni sopravvissuta (compresa quella in corso)
    momentumDecimals: 4, // arrotondamento prima del confronto
    riserve: 2, // alternative informative dopo la candidata
    // Lista fissa delle stablecoin + rete di sicurezza: range 24h stretto con prezzo vicino a un dollaro o un euro.
    stablecoin: ["USDT", "USDC", "DAI", "FDUSD", "USDE", "USD1", "PYUSD", "RLUSD", "TUSD", "USDP", "USDD", "FRAX", "EURC", "EURI", "EURT"],
    stableRangeMax: 0.01,
    stablePriceMin: 0.9,
    stablePriceMax: 1.15,
  },

  // I numeri della strategia non stanno qui: sono in questo file, riletto a ogni giro (ADR-0015).
  // Assoluto rispetto alla radice del progetto: la sveglia (launchd, cron) può partire da un'altra cartella.
  strategiaFile: resolve(import.meta.dir, "..", "config", "strategia.json"),

  brokerRetries: 3,
  brokerTimeoutMs: 30_000,
  brainTimeoutMs: 120_000,
  telegramTimeoutMs: 10_000,
  // Un lucchetto più vecchio di così è di una sveglia morta anche se il PID esiste ancora.
  lockMaxAgeMs: 15 * 60_000,
  statusPort: 8787,
};

export type Config = typeof config;
export type Slot = (typeof config.slots)[number];
export const universe = (c: Config = config) => [...c.cage.core, ...c.cage.tactical];
