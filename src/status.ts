import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { readBaton } from "./baton.ts";
import { config } from "./config.ts";
import { lockInfo } from "./lock.ts";
import { nextSlots } from "./time.ts";
import type { Baton } from "./types.ts";

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const eur = (x: number) => x.toLocaleString("it-IT", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function history(stateDir: string, max = 200): Baton[] {
  const dir = join(stateDir, "history");
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((f) => f.endsWith(".json")).sort().slice(-max).flatMap((f) => {
    try { return [JSON.parse(readFileSync(join(dir, f), "utf8")) as Baton]; } catch { return []; }
  });
}

export function statusText(stateDir: string, now = new Date()): string {
  const b = readBaton(stateDir);
  const lock = lockInfo(stateDir);
  return [
    `lucchetto : ${lock ? `${lock.runId} (pid ${lock.pid})` : "nessuno"}`,
    `testimone : ${b ? `${b.runId} · ${b.status} · ${b.summary}` : "nessuno"}`,
    b ? `conto     : ${eur(b.equity)} $ · contante ${eur(b.cash)} $ · versato ${eur(b.contributed)} $` : "conto     : ?",
    `prossime  : ${nextSlots(now).join(" · ")}`,
  ].join("\n");
}

// Pagina di sola lettura. Niente chiavi: legge solo testimone e storico.
export function statusPage(stateDir: string, now = new Date()): string {
  const h = history(stateDir);
  const b = h[h.length - 1] ?? null;
  const lock = lockInfo(stateDir);
  const pts = h.map((x) => x.equity);
  const W = 560, H = 120;
  const lo = Math.min(...pts), hi = Math.max(...pts);
  const line = pts.length > 1
    ? pts.map((v, i) => `${(i / (pts.length - 1)) * W},${H - ((v - lo) / (hi - lo || 1)) * (H - 10) - 5}`).join(" ")
    : "";
  const gain = b ? b.equity - b.contributed : 0;
  const rows = [...h].reverse().slice(0, 40).map((x) => `
    <tr><td>${esc(x.runId)}</td><td>${esc(x.status)}</td><td>${esc(x.summary)}</td><td>${esc(x.reasoning)}</td></tr>`).join("");
  return `<!doctype html><html lang="it"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="refresh" content="60"><title>Trader studente</title>
<style>body{font:15px system-ui;margin:0 auto;max-width:900px;padding:16px;color:#111;background:#fafbfc}
h1{font-weight:300}.k{display:flex;gap:12px;flex-wrap:wrap}.c{background:#fff;border:1px solid #e3e6ea;padding:12px 16px;min-width:140px}
.c b{display:block;font-size:22px}table{border-collapse:collapse;width:100%;font-size:13px}td,th{border-bottom:1px solid #e3e6ea;padding:6px;text-align:left;vertical-align:top}
.w{color:#a33}svg{background:#fff;border:1px solid #e3e6ea;width:100%}</style></head><body>
<h1>Trader per studente · paper trading</h1>
<p class="w">Conto demo: soldi finti, prezzi veri. Non è consulenza finanziaria.</p>
<div class="k">
<div class="c">Conto<b>${b ? eur(b.equity) : "–"} $</b></div>
<div class="c">Versato<b>${b ? eur(b.contributed) : "–"} $</b></div>
<div class="c">Guadagno/perdita<b>${b ? (gain >= 0 ? "+" : "") + eur(gain) : "–"} $</b></div>
<div class="c">Contante<b>${b ? eur(b.cash) : "–"} $</b></div>
<div class="c">Lucchetto<b>${lock ? esc(lock.runId) : "nessuno"}</b></div></div>
<h3>Curva del conto</h3>${line ? `<svg viewBox="0 0 ${W} ${H}"><polyline fill="none" stroke="#00a67e" stroke-width="2" points="${line}"/></svg>` : "<p>Servono almeno due sveglie.</p>"}
<h3>Ultima decisione</h3><p>${b ? esc(b.reasoning) : "–"}</p><p><b>Prossima mossa:</b> ${b ? esc(b.planNext) : "–"}</p>
<h3>Prossime sveglie</h3><p>${nextSlots(now, 6).map(esc).join(" · ")}</p>
<h3>Storico</h3><table><tr><th>Run</th><th>Esito</th><th>Cosa è successo</th><th>Perché</th></tr>${rows}</table>
</body></html>`;
}

export function serveStatus(stateDir: string, port = config.statusPort) {
  return Bun.serve({
    port,
    fetch: () => new Response(statusPage(stateDir), { headers: { "content-type": "text/html; charset=utf-8" } }),
  });
}
