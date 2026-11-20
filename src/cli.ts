import { join, resolve } from "node:path";
import { AlpacaBroker } from "./alpaca.ts";
import { config, PAPER_ENDPOINT } from "./config.ts";
import { FakeBroker } from "./fakeBroker.ts";
import { fileLogger } from "./log.ts";
import { readBaton } from "./baton.ts";
import { ClaudeBrain, FakeBrain } from "./llm.ts";
import { symbolOf } from "./mercato.ts";
import { formattaMisura, misuraIngressi } from "./misuraIngressi.ts";
import { ConsoleNotifier, TelegramNotifier } from "./notify.ts";
import { serveStatus, statusText } from "./status.ts";
import { caricaStorico, scaricaStorico, storicoDir } from "./storico.ts";
import { caricaStrategia } from "./strategia.ts";
import { dueSlot, fmtRome, latestSlotToday, romeParts, slotById } from "./time.ts";
import { reconcileNow, runWake, type Deps } from "./wake.ts";

const ROOT = resolve(import.meta.dir, "..");
const args = process.argv.slice(2);
const cmd = args[0] ?? "";
const flag = (n: string) => args.includes(`--${n}`);
const opt = (n: string) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : undefined; };

const fake = flag("fake");
// Prove senza chiavi e prove vere hanno cartelle separate: il testimone non si mescola.
const stateDir = join(ROOT, fake ? "state-fake" : "state");
const logDir = join(ROOT, fake ? "logs-fake" : "logs");

async function buildDeps(): Promise<Deps> {
  if (fake) {
    return {
      broker: new FakeBroker({ file: join(stateDir, "fake-broker.json"), marketOpen: "always" }),
      brain: new FakeBrain(), notify: new ConsoleNotifier(), now: () => new Date(), stateDir, logDir,
    };
  }
  // secrets.ts è ignorato da git: si carica solo senza --fake, così le prove finte (sveglia, misura-q9) girano anche in
  // un worktree o in un clone pulito, dove il file non c'è.
  const { loadSecrets } = await import("./secrets.ts");
  const s = await loadSecrets(ROOT);
  const missing = ["ALPACA_KEY_ID", "ALPACA_SECRET_KEY"].filter((k) => !(s as any)[k]);
  if (missing.length) {
    console.error(`Mancano le chiavi: ${missing.join(", ")}. Copia secrets.example.ts in secrets.ts, oppure prova con --fake.`);
    process.exit(2);
  }
  const alpaca = new AlpacaBroker(s.ALPACA_KEY_ID, s.ALPACA_SECRET_KEY, PAPER_ENDPOINT);
  const log = fileLogger(logDir, "telegram", false);
  const notify = s.TELEGRAM_BOT_TOKEN && s.TELEGRAM_CHAT_ID
    ? new TelegramNotifier(s.TELEGRAM_BOT_TOKEN, s.TELEGRAM_CHAT_ID, log)
    : new ConsoleNotifier();
  return { broker: alpaca, brain: new ClaudeBrain(s.CLAUDE_CODE_OAUTH_TOKEN || undefined), notify, now: () => new Date(), stateDir, logDir };
}

// Task 3.0 (Q9): quante volte la strategia di partenza dà "compra" su tutto lo storico. Solo misura.
// Senza --fake scarica dagli endpoint pubblici di Bybit EU (nessuna chiave); --riusa rilegge lo storico già scaricato.
async function misuraQ9() {
  const strategia = caricaStrategia(join(ROOT, "config", "strategia-partenza.json"));
  const dir = storicoDir(stateDir);
  const H = 3600;
  let errori = 0;
  for (const coin of config.market.coins) {
    const symbol = symbolOf(coin);
    try {
      let candele = flag("riusa") ? caricaStorico(dir, symbol) : [];
      if (candele.length === 0) {
        // Finto: mille candele orarie da un exchange inventato, sempre le stesse. Nessuna rete.
        const finto = async (u: string) => {
          const fine = Math.floor(Date.UTC(2026, 0, 1) / 1000);
          const end = Number(new URL(u).searchParams.get("end") ?? fine * 1000) / 1000;
          const righe = [];
          for (let t = Math.min(end, fine); t > fine - 1000 * H && righe.length < 1000; t -= H) {
            const i = (fine - t) / H;
            const p = 100 + 10 * Math.sin(i / 7) + 3 * Math.sin(i / 2);
            righe.push([String(t * 1000), String(p), String(p + 1), String(p - 1), String(p), String(50 + 40 * Math.sin(i)), "0"]);
          }
          return new Response(JSON.stringify({ retCode: 0, result: { list: righe } }));
        };
        const r = await scaricaStorico(dir, symbol, fake ? { fetch: finto, gapMs: 0 } : {});
        candele = r.candele;
        const mancanti = r.buchi.reduce((n, b) => n + b.mancanti, 0);
        console.log(`${symbol}: scaricate ${candele.length} candele in ${r.pagine} richieste; ore mancanti ${mancanti} in ${r.buchi.length} buchi`);
      }
      console.log(formattaMisura(misuraIngressi(symbol, candele, strategia, config.market.maxCandles), strategia) + "\n");
    } catch (e: any) {
      errori++;
      console.error(`${symbol}: ${e?.message ?? e}`);
    }
  }
  process.exit(errori ? 1 : 0);
}

async function main() {
  if (cmd === "status") {
    console.log(statusText(stateDir));
    return;
  }
  if (cmd === "misura-q9") return misuraQ9();
  const deps = await buildDeps();

  if (cmd === "once") {
    const now = deps.now();
    const slotArg = opt("slot");
    const slot = slotArg ? slotById(slotArg) : latestSlotToday(now);
    if (!slot) {
      console.error(slotArg ? `Sveglia sconosciuta: ${slotArg} (usa 0900, 1540, 1830, 2140)` : "Nessuna sveglia ancora dovuta oggi: aggiungi --slot 0900");
      process.exit(1);
    }
    const r = await runWake(deps, slot.id, { force: flag("force") });
    console.log(`\n→ ${r.runId}: ${r.status}${r.reason ? ` (${r.reason})` : ""}`);
    process.exit(r.status === "error" ? 1 : 0);
  }

  if (cmd === "reconcile") {
    console.log(await reconcileNow(deps));
    return;
  }

  if (cmd === "schedule") {
    const srv = serveStatus(stateDir);
    console.log(`Trader acceso (${fake ? "FINTO" : "PAPER"}). Pagina di stato: http://localhost:${srv.port} · controllo l'ora ogni 30 s. Ctrl-C per fermare.`);
    let running = false;
    const tick = async () => {
      if (running) return;
      const last = readBaton(stateDir)?.runId ?? null;
      const slot = dueSlot(new Date(), last);
      if (!slot) return;
      running = true;
      try { await runWake(deps, slot.id); } catch (e) { console.error("sveglia fallita:", e); } finally { running = false; }
    };
    // All'avvio, se la macchina era spenta, la prima sveglia buona la recupera (entro 60 minuti) e il resto lo dice runWake.
    await tick();
    setInterval(tick, 30_000);
    return;
  }

  console.log(`Uso: bun run <once|schedule|status|reconcile> [--fake] [--slot 1540] [--force]
  once       lancia subito una sveglia (la più recente di oggi, o --slot)
  schedule   sempre acceso: lancia le sveglie agli orari (${config.slots.map((s) => s.time).join(", ")}), pagina di stato su :${config.statusPort}
  status     lucchetto, ultimo testimone, conto
  reconcile  a mano: cosa è successo alla sveglia interrotta
  misura-q9  quante volte la strategia dà "compra" su tutto lo storico Bybit EU (--fake: dati inventati; --riusa: storico già scaricato)
Ora a Roma: ${fmtRome(new Date())} (${romeParts(new Date()).weekday === 0 || romeParts(new Date()).weekday === 6 ? "weekend" : "giorno di mercato"})`);
}

main();
