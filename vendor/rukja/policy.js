// Default thresholds. Every one can be overridden from the CLI, the web page or the MCP call.
export const DEFAULT_POLICY = {
  // Jupiter quote vs Coingecko fair value, in percent. Negative means you get less than market.
  warnQuoteGapPct: 1.5,
  blockQuoteGapPct: 5,
  // Jupiter's own price impact estimate, in percent.
  warnImpactPct: 1,
  blockImpactPct: 5,
  // Trade size as a share of all DEX liquidity Coingecko tracks for the token, in percent.
  warnTradeToLiquidityPct: 1,
  blockTradeToLiquidityPct: 10,
  minLiquidityUsd: 50000,
  maxTop10HolderPct: 50,
  minPoolAgeHours: 24,
  minGtScore: 30,
  // Max transfer fee (Token-2022) before blocking, in basis points.
  blockTransferFeeBps: 500,
};

export function mergePolicy(overrides = {}) {
  const out = { ...DEFAULT_POLICY };
  for (const [k, v] of Object.entries(overrides)) {
    if (!(k in DEFAULT_POLICY)) throw new Error(`Unknown policy key: ${k}`);
    const n = Number(v);
    if (!Number.isFinite(n)) throw new Error(`Policy ${k} must be a number`);
    out[k] = n;
  }
  return out;
}
