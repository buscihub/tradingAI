import { emaSerie, incrocio, rapportoVolume, rsi, smaSerie } from "./indicatori.ts";
import type { IngressoRsiIncrocio, Strategia } from "./strategia.ts";
import type { Candle } from "./types.ts";
import { fmt, valuta } from "./valutatore.ts";

// Task 3.0, domanda aperta Q9: la strategia di partenza entra mai? Qui si conta soltanto, nessun parametro cambia.
// Pura: stesse candele, stessa strategia, stessa finestra → stessi numeri.
//
// Per ogni candela chiusa si chiama `valuta` senza posizione sulle ultime `finestra` candele: è quello che vedrà il
// ciclo (che ne tiene `config.market.maxCandles`), e costa n·finestra invece di n². Il numero ufficiale (`compra`) viene
// da `valuta`. La diagnostica ricalcola le tre condizioni con gli stessi indicatori, perché `valuta` quando dice null
// non dice quale condizione mancava; `tutteETre` deve coincidere con `compra`, e un test lo controlla.

export type Ingresso = { time: number; prezzo: number; motivo: string };

export type RsiAgliIncroci = {
  minimo: number | null;
  mediana: number | null;
  sottoSoglia: number; // incroci verso l'alto con RSI sotto la soglia di ingresso
  sotto40: number;
  sotto50: number;
};

export type Misura = {
  mercato: string;
  candele: number;
  da: number | null; // apertura della prima e dell'ultima candela, secondi UTC
  a: number | null;
  volumeZero: number; // candele senza scambi: libro sottile
  valutabili: number; // candele su cui tutti gli indicatori sono calcolabili
  compra: number; // quante volte `valuta` dà "compra"
  ingressi: Ingresso[];
  rsiOk: number;
  incrocioSu: number;
  volumeOk: number;
  rsiEIncrocio: number;
  rsiEVolume: number;
  incrocioEVolume: number;
  tutteETre: number;
  rsiAgliIncroci: RsiAgliIncroci;
};

// La misura vale solo per la strategia di partenza (config/strategia-partenza.json, ADR-0021): le condizioni contate
// sono le sue, e senza le candele di BTC il regime non si calcola. Un'altra variante è un errore di chi chiama.
function ingressoPartenza(s: Strategia): IngressoRsiIncrocio {
  if (s.ingresso.tipo !== "rsiIncrocio") {
    throw new Error(`misuraIngressi: misura solo la variante "rsiIncrocio", trovata "${s.ingresso.tipo}"`);
  }
  if (s.ingresso.regimeBtc !== null) throw new Error("misuraIngressi: misura solo la strategia senza regime di BTC");
  return s.ingresso;
}

export function misuraIngressi(mercato: string, candele: readonly Candle[], s: Strategia, finestra: number): Misura {
  if (!Number.isInteger(finestra) || finestra < 2) throw new Error(`misuraIngressi: finestra non valida: ${finestra}`);
  const { rsi: confRsi, medie, volume } = ingressoPartenza(s);
  const serie = medie.tipo === "ema" ? emaSerie : smaSerie;
  const m: Misura = {
    mercato, candele: candele.length, da: candele[0]?.time ?? null, a: candele.at(-1)?.time ?? null,
    volumeZero: candele.filter((c) => c.volume === 0).length,
    valutabili: 0, compra: 0, ingressi: [],
    rsiOk: 0, incrocioSu: 0, volumeOk: 0, rsiEIncrocio: 0, rsiEVolume: 0, incrocioEVolume: 0, tutteETre: 0,
    rsiAgliIncroci: { minimo: null, mediana: null, sottoSoglia: 0, sotto40: 0, sotto50: 0 },
  };
  const rsiIncroci: number[] = [];

  for (let i = 0; i < candele.length; i++) {
    const vista = candele.slice(Math.max(0, i - finestra + 1), i + 1);

    const segnale = valuta(mercato, vista, null, s);
    if (segnale?.azione === "compra") {
      m.compra++;
      m.ingressi.push({ time: vista.at(-1)!.time, prezzo: segnale.prezzo, motivo: segnale.motivo });
    }

    const chiusure = vista.map((c) => c.close);
    const valoreRsi = rsi(chiusure, confRsi.periodo);
    const breve = serie(chiusure, medie.breve);
    const lunga = serie(chiusure, medie.lunga);
    const rapporto = rapportoVolume(vista, volume.periodo);
    const mediePronte = [...breve.slice(-2), ...lunga.slice(-2)].every((x) => x !== null) && breve.length >= 2;
    if (valoreRsi === null || rapporto === null || !mediePronte) continue;
    m.valutabili++;

    const r = valoreRsi < confRsi.sotto;
    const x = incrocio(breve, lunga) === "su";
    const v = rapporto >= volume.minimoRapporto;
    if (r) m.rsiOk++;
    if (x) m.incrocioSu++;
    if (v) m.volumeOk++;
    if (r && x) m.rsiEIncrocio++;
    if (r && v) m.rsiEVolume++;
    if (x && v) m.incrocioEVolume++;
    if (r && x && v) m.tutteETre++;
    if (x) rsiIncroci.push(valoreRsi);
  }

  if (rsiIncroci.length > 0) {
    const ord = [...rsiIncroci].sort((a, b) => a - b);
    m.rsiAgliIncroci = {
      minimo: ord[0]!,
      mediana: ord[Math.floor(ord.length / 2)]!,
      sottoSoglia: ord.filter((y) => y < confRsi.sotto).length,
      sotto40: ord.filter((y) => y < 40).length,
      sotto50: ord.filter((y) => y < 50).length,
    };
  }
  return m;
}

const giorno = (sec: number | null) => (sec === null ? "—" : new Date(sec * 1000).toISOString().slice(0, 16).replace("T", " "));

// Testo per il terminale: i numeri che l'autore legge per rispondere a Q9.
export function formattaMisura(m: Misura, s: Strategia): string {
  const { rsi: confRsi, medie, volume } = ingressoPartenza(s);
  const pct = (n: number) => (m.valutabili > 0 ? ` (${fmt((n / m.valutabili) * 100, 2)}%)` : "");
  const x = m.rsiAgliIncroci;
  const righe = [
    `${m.mercato}: ${m.candele} candele, dal ${giorno(m.da)} al ${giorno(m.a)} UTC; ${m.volumeZero} senza scambi; valutabili ${m.valutabili}`,
    `  "compra" da valuta: ${m.compra}`,
    `  RSI ${confRsi.periodo} sotto ${fmt(confRsi.sotto)}: ${m.rsiOk}${pct(m.rsiOk)}`,
    `  ${medie.tipo.toUpperCase()} ${medie.breve} incrocia la ${medie.lunga} verso l'alto: ${m.incrocioSu}${pct(m.incrocioSu)}`,
    `  volume almeno ${fmt(volume.minimoRapporto, 2)} volte la media: ${m.volumeOk}${pct(m.volumeOk)}`,
    `  a coppie: RSI+incrocio ${m.rsiEIncrocio}, RSI+volume ${m.rsiEVolume}, incrocio+volume ${m.incrocioEVolume}; tutte e tre ${m.tutteETre}`,
    x.minimo === null
      ? `  RSI agli incroci: nessun incrocio`
      : `  RSI agli incroci: minimo ${fmt(x.minimo)}, mediana ${fmt(x.mediana!)}; sotto ${fmt(confRsi.sotto)}: ${x.sottoSoglia}, sotto 40: ${x.sotto40}, sotto 50: ${x.sotto50}`,
    ...m.ingressi.map((g) => `  ingresso ${giorno(g.time)} a ${fmt(g.prezzo, 4)}: ${g.motivo}`),
  ];
  return righe.join("\n");
}
