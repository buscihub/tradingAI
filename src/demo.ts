// Demo senza chiavi e senza rete: broker e cervello finti, cartella temporanea.
//   bun run demo:1 giornata intera · :2 doppio ordine · :3 sveglia interrotta · :4 macchina spenta · :5 gabbia e stop
import { join } from "node:path";
import { at, brainSays, mkEnv, TUE } from "../test/helpers.ts";
import { runWake } from "./wake.ts";
import { ConsoleNotifier } from "./notify.ts";

const n = Number(process.argv[2]);
const title = (t: string) => console.log(`\n=== ${t} ===`);
const show = (e: ReturnType<typeof mkEnv>) => ({ ...e, deps: { ...e.deps, echo: true, notify: new ConsoleNotifier() } });

if (n === 1) {
  title("Giornata intera: 09:00, 15:40, 18:30, 21:40");
  const e = show(mkEnv({ now: at(TUE, "09:00") }));
  for (const [t, s] of [["09:00", "0900"], ["15:40", "1540"], ["18:30", "1830"], ["21:40", "2140"]] as const) {
    e.setNow(at(TUE, t));
    await runWake(e.deps, s);
  }
} else if (n === 2) {
  title("Doppio ordine: la stessa sveglia lanciata due volte");
  const e = show(mkEnv());
  await Promise.all([runWake(e.deps, "1540"), runWake(e.deps, "1540")]);
  await runWake(e.deps, "1540", { force: true });
  console.log("Ordini sul broker:", (await e.broker.getRecentOrders(48)).map((o) => o.clientOrderId));
} else if (n === 3) {
  title("Sveglia interrotta: SIGKILL dopo il primo ordine, poi la sveglia dopo riconcilia");
  const e = show(mkEnv());
  const p = Bun.spawn(["bun", "run", join(import.meta.dir, "../test/helpers/killed-wake.ts")], {
    env: { ...process.env, DIR: e.dir, NOW: at(TUE, "15:40").toISOString(), SLOT: "1540" }, stdout: "inherit", stderr: "inherit",
  });
  await p.exited;
  console.log(`processo ucciso (${p.signalCode}); ordini partiti:`, (await e.broker.getRecentOrders(48)).map((o) => o.clientOrderId));
  e.setNow(at(TUE, "18:30"));
  await runWake({ ...e.deps, brain: brainSays([]) }, "1830");
} else if (n === 4) {
  title("Macchina spenta: 09:00 e poi niente fino alle 21:40");
  const e = show(mkEnv({ now: at(TUE, "09:00") }));
  await runWake(e.deps, "0900");
  e.setNow(at(TUE, "21:40"));
  await runWake(e.deps, "2140");
} else if (n === 5) {
  title("Gabbia e stop: il modello vuole NVDA e il 40% su VT; QQQ scende del 5%");
  const e = show(mkEnv({
    now: at(TUE, "18:30"), broker: { startCapital: 5000 },
    brain: brainSays([{ symbol: "NVDA", side: "buy", qty: 1, why: "va forte" }, { symbol: "VT", side: "buy", qty: 20, why: "tutto su VT" }]),
  }));
  await e.broker.submitOrder({ clientOrderId: "seed", symbol: "QQQ", side: "buy", qty: 0.2 });
  e.broker.setPrice("QQQ", 475);
  await runWake(e.deps, "1830");
} else {
  console.log("Uso: bun run demo:1 … demo:5");
}
