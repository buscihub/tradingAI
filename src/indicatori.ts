import type { Candle } from "./types.ts";

// Indicatori puri: nessun file, rete, orologio o stato. Stessi argomenti, stesso risultato (guida, Parte 5.3).
// Si fidano che le candele siano già chiuse (`closedOnly` in mercato.ts): il filtro non si duplica qui.
// Dati insufficienti o non finiti → null, mai un numero approssimato e mai NaN.

const periodoValido = (n: number) => Number.isInteger(n) && n >= 1;
const tuttiFiniti = (valori: number[]) => valori.every(Number.isFinite);

// Media semplice per ogni posizione; null finché la finestra di n valori non è piena.
export function smaSerie(valori: number[], n: number): (number | null)[] {
  const out: (number | null)[] = valori.map(() => null);
  if (!periodoValido(n)) return out;
  for (let i = n - 1; i < valori.length; i++) {
    const finestra = valori.slice(i - n + 1, i + 1);
    if (tuttiFiniti(finestra)) out[i] = finestra.reduce((s, x) => s + x, 0) / n;
  }
  return out;
}

export const sma = (valori: number[], n: number): number | null => smaSerie(valori, n).at(-1) ?? null;

// Media esponenziale: la prima è la media semplice dei primi n valori, poi k = 2/(n+1).
// Se un valore non è finito la serie si interrompe da lì: meglio null che un numero inquinato.
export function emaSerie(valori: number[], n: number): (number | null)[] {
  const out: (number | null)[] = valori.map(() => null);
  if (!periodoValido(n) || valori.length < n) return out;
  const seme = valori.slice(0, n);
  if (!tuttiFiniti(seme)) return out;
  const k = 2 / (n + 1);
  let prec = seme.reduce((s, x) => s + x, 0) / n;
  out[n - 1] = prec;
  for (let i = n; i < valori.length; i++) {
    if (!Number.isFinite(valori[i])) return out;
    prec = valori[i] * k + prec * (1 - k);
    out[i] = prec;
  }
  return out;
}

export const ema = (valori: number[], n: number): number | null => emaSerie(valori, n).at(-1) ?? null;

// RSI con lo smorzamento di Wilder: dopo la media semplice iniziale, media = (precedente·(n−1) + valore) / n.
// Una media semplice mobile darebbe uno scarto di circa dieci punti dai grafici pubblici.
export function rsi(valori: number[], n: number): number | null {
  if (!periodoValido(n) || valori.length < n + 1 || !tuttiFiniti(valori)) return null;
  let guadagni = 0;
  let perdite = 0;
  for (let i = 1; i <= n; i++) {
    const d = valori[i] - valori[i - 1];
    if (d > 0) guadagni += d;
    else perdite -= d;
  }
  let mediaG = guadagni / n;
  let mediaP = perdite / n;
  for (let i = n + 1; i < valori.length; i++) {
    const d = valori[i] - valori[i - 1];
    mediaG = (mediaG * (n - 1) + Math.max(d, 0)) / n;
    mediaP = (mediaP * (n - 1) + Math.max(-d, 0)) / n;
  }
  if (mediaP === 0) return mediaG === 0 ? 50 : 100; // serie piatta: nessuna direzione; solo rialzi: massimo
  return 100 - 100 / (1 + mediaG / mediaP);
}

// Volume dell'ultima candela diviso la media delle n precedenti (l'ultima è esclusa dalla media).
export function rapportoVolume(candele: readonly Candle[], n: number): number | null {
  if (!periodoValido(n) || candele.length < n + 1) return null;
  const volumi = candele.slice(-(n + 1)).map((c) => c.volume);
  if (!tuttiFiniti(volumi)) return null;
  const media = volumi.slice(0, n).reduce((s, x) => s + x, 0) / n;
  return media > 0 ? volumi[n] / media : null; // media zero: niente divisione per zero
}

// Fra la penultima e l'ultima candela `a` ha incrociato `b` verso l'alto ("su") o verso il basso ("giu").
// "Uguali prima, sopra dopo" conta come incrocio: con il confronto stretto andrebbe perso.
export function incrocio(a: (number | null)[], b: (number | null)[]): "su" | "giu" | null {
  if (a.length !== b.length || a.length < 2) return null;
  const [a0, a1] = a.slice(-2);
  const [b0, b1] = b.slice(-2);
  if (a0 === null || a1 === null || b0 === null || b1 === null) return null;
  if (![a0, a1, b0, b1].every(Number.isFinite)) return null;
  if (a0 <= b0 && a1 > b1) return "su";
  if (a0 >= b0 && a1 < b1) return "giu";
  return null;
}
