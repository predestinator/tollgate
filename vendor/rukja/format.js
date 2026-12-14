// Plain-text report for terminals and chat bots.
import { inr } from "./evaluate.js";

const MARK = { pass: "ok  ", info: "info", warn: "WARN", block: "STOP", unknown: "??  " };
const COLOR = { PASS: "\x1b[32m", WARN: "\x1b[33m", BLOCK: "\x1b[31m" };

export function formatReport(r, { color = false } = {}) {
  const c = (code, s) => (color ? `${code}${s}\x1b[0m` : s);
  const t = r.trade;
  const lines = [];
  lines.push(c(COLOR[r.verdict] || "", `${r.verdict}  ${t.amountIn} ${t.from} -> ${t.to}`));
  if (t.usd != null) {
    lines.push(`Trade value  $${t.usd.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}${t.inr != null ? `  (${inr(t.inr)})` : ""}`);
  }
  lines.push("");
  for (const ch of r.checks) {
    const tag = MARK[ch.status];
    const col = ch.status === "block" ? "\x1b[31m" : ch.status === "warn" || ch.status === "unknown" ? "\x1b[33m" : "\x1b[2m";
    lines.push(`${c(col, `[${tag}]`)} ${ch.title}: ${ch.detail}  [${ch.sources.join(", ")}]`);
  }
  if (r.sizing) {
    lines.push("");
    const z = r.sizing;
    lines.push(
      z.safeAmount != null
        ? `Size: ${z.capped ? "at least" : "up to about"} ${z.safeAmount} ${t.from} ($${Math.round(z.safeUsd).toLocaleString("en-US")}${t.inr != null && t.usd ? `, ${inr((z.safeUsd * t.inr) / t.usd)}` : ""}) stays inside your WARN limits.`
        : `Size: no probed size stayed inside your WARN limits.`,
    );
    for (const p of z.probes) {
      lines.push(`  ${String(p.amount).padStart(10)} ${t.from}  impact ${p.impactPct.toFixed(2)}%  gap ${p.gapPct.toFixed(2)}%  ${p.ok ? "ok" : "over"}  [${p.source}]`);
    }
  }
  lines.push("");
  lines.push(r.summary);
  lines.push("");
  lines.push(`Sources (${r.mode}):`);
  for (const s of r.sources) {
    lines.push(`  ${s.id.padEnd(18)} ${s.ok ? "ok " : "ERR"} ${s.fetchedAt}${s.cached ? " cached" : ""}  ${s.url}${s.error ? `  (${s.error})` : ""}`);
  }
  lines.push("Market and onchain data provided by Coingecko API (coingecko.com/en/api). Quotes by Jupiter. Mint data read from Solana.");
  return lines.join("\n");
}
