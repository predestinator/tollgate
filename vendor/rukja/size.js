// Finds roughly the largest trade that stays inside the WARN limits,
// by asking Jupiter for quotes at doubling (or halving) sizes.
import { getJson, toRaw, fromRaw } from "./data.js";

export async function findSafeSize(evidence, policy, opts = {}) {
  const fetchFn = opts.fetch || globalThis.fetch;
  const jup = opts.jupBase || "https://lite-api.jup.ag/swap/v1";
  const now = opts.now || (() => new Date().toISOString());
  const { data } = evidence;
  const { priceUsd, decimals, liquidityUsd } = data;
  if (!priceUsd.from || !priceUsd.to || decimals.from == null || decimals.to == null) return null;
  const multFrom = data.uiMultiplier?.from ?? 1;
  const multTo = data.uiMultiplier?.to ?? 1;

  const probes = [];
  let n = 0;
  async function probe(amount) {
    const ui = trim(amount, decimals.from);
    const raw = multFrom === 1 ? toRaw(ui, decimals.from) : BigInt(Math.floor((Number(ui) / multFrom) * 10 ** decimals.from));
    const url = `${jup}/quote?inputMint=${data.from.mint}&outputMint=${data.to.mint}&amount=${raw}&slippageBps=50&restrictIntermediateTokens=true`;
    const entry = { id: `jupiter_probe_${++n}`, label: `Jupiter quote at ${ui} ${data.symbols.from}`, url, fetchedAt: now(), ok: false };
    evidence.sources.push(entry);
    try {
      const q = await getJson(fetchFn, url, { retries: opts.retries ?? 2 });
      entry.ok = true;
      const out = fromRaw(q.outAmount, decimals.to) * multTo;
      const fair = (Number(ui) * priceUsd.from) / priceUsd.to;
      const usd = Number(ui) * priceUsd.from;
      const p = {
        amount: Number(ui),
        usd,
        impactPct: Number(q.priceImpactPct) * 100,
        gapPct: (out / fair - 1) * 100,
        liqSharePct: liquidityUsd.to ? (usd / liquidityUsd.to) * 100 : null,
        source: entry.id,
      };
      p.ok =
        p.impactPct < policy.warnImpactPct &&
        p.gapPct > -policy.warnQuoteGapPct &&
        (p.liqSharePct == null || p.liqSharePct < policy.warnTradeToLiquidityPct);
      probes.push(p);
      return p;
    } catch (err) {
      entry.error = String(err.message || err);
      return null;
    }
  }

  const base = Number(data.amount);
  // Reuse the main quote for the requested size so the numbers match the checks above.
  const first = data.quote ? fromMainQuote(data, base, priceUsd, decimals, liquidityUsd, multTo, policy, probes) : await probe(base);
  if (!first) return null;
  let best = first.ok ? first : null;
  const step = first.ok ? 2 : 0.5;
  let amt = base;
  let capped = false;
  for (let i = 0; i < 6; i++) {
    amt *= step;
    const p = await probe(amt);
    if (!p) break;
    if (first.ok) {
      if (!p.ok) break;
      best = p;
      if (i === 5) capped = true;
    } else if (p.ok) {
      best = p;
      break;
    }
  }
  // capped: every probe passed, so the real limit is above the largest size tried.
  return { safeAmount: best ? best.amount : null, safeUsd: best ? best.usd : null, capped, probes };
}

function trim(x, decimals) {
  const d = Math.min(decimals, 6);
  return String(Number(x.toFixed(d)));
}

function fromMainQuote(data, base, priceUsd, decimals, liquidityUsd, multTo, policy, probes) {
  const out = fromRaw(data.quote.outRaw, decimals.to) * multTo;
  const fair = (base * priceUsd.from) / priceUsd.to;
  const usd = base * priceUsd.from;
  const p = {
    amount: base,
    usd,
    impactPct: data.quote.priceImpactPct,
    gapPct: (out / fair - 1) * 100,
    liqSharePct: liquidityUsd.to ? (usd / liquidityUsd.to) * 100 : null,
    source: "jupiter_quote",
  };
  p.ok =
    p.impactPct < policy.warnImpactPct &&
    p.gapPct > -policy.warnQuoteGapPct &&
    (p.liqSharePct == null || p.liqSharePct < policy.warnTradeToLiquidityPct);
  probes.push(p);
  return p;
}
