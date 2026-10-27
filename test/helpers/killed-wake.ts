// Lanciato da un test come sottoprocesso: fa partire una sveglia e si uccide (SIGKILL) dopo il primo ordine.
import { join } from "node:path";
import { FakeBroker } from "../../src/fakeBroker.ts";
import { FakeBrain } from "../../src/llm.ts";
import { MemoryNotifier } from "../../src/notify.ts";
import { runWake } from "../../src/wake.ts";
import { config } from "../../src/config.ts";

const dir = process.env.DIR!;
const now = new Date(process.env.NOW!);
const broker = new FakeBroker({
  file: join(dir, "broker.json"), now: () => now, marketOpen: "auto",
  prices: { VT: 100, VOO: 500, BND: 70 },
  afterSubmit: () => { process.kill(process.pid, "SIGKILL"); },
});
await runWake(
  { broker, brain: new FakeBrain(), notify: new MemoryNotifier(), now: () => now, stateDir: join(dir, "state"), logDir: join(dir, "logs"), cfg: config, echo: false },
  process.env.SLOT!,
);
