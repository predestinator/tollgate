// Pure scoring: turns gathered data into checks and a verdict. No network here.
import { issuerFor } from "./tokens.js";
import { fromRaw } from "./data.js";

const RANK = { pass: 0, info: 0, unknown: 1, warn: 1, block: 2 };
export const VERDICT = ["PASS", "WARN", "BLOCK"];

const pct = (x) => `${x >= 0 ? "" : "-"}${Math.abs(x).toFixed(2)}%`;
const usd = (x) =>
  x >= 1000 ? `$${Math.round(x).toLocaleString("en-US")}` : `$${x.toFixed(x >= 1 ? 2 : 6)}`;
export const inr = (x) => `₹${Math.round(x).toLocaleString("en-IN")}`;

export function evaluate({ data, sources, generatedAt }, policy) {
  const checks = [];
  const okSrc = new Set(sources.filter((s) => s.ok).map((s) => s.id));
  const add = (c) => checks.push(c);
  // A source that failed and a source that answered without this figure are different stories.
  const missing = (id, title, srcIds) => {
    const down = srcIds.filter((s) => !okSrc.has(s));
    add({
      id,
      status: "unknown",
      title,
      detail: down.length
        ? `Could not verify: ${down.join(", ")} unavailable.`
        : "Could not verify: Coingecko has no figure for this token yet (common in the first minutes).",
      sources: srcIds,
    });
  };

  const { priceUsd, liquidityUsd, quote, decimals, onchain, toInfo, pools } = data;
  const amountNum = Number(data.amount);
  const trade = { amountIn: amountNum, from: data.symbols.from, to: data.symbols.to };

  // 1. Quote vs Coingecko fair value.
  if (quote && priceUsd.from && priceUsd.to && decimals.to != null) {
    const mult = data.uiMultiplier?.to ?? 1;
    const out = fromRaw(quote.outRaw, decimals.to) * mult;
    const fair = (amountNum * priceUsd.from) / priceUsd.to;
    const gap = (out / fair - 1) * 100;
    trade.quoteOut = out;
    trade.fairOut = fair;
    trade.usd = amountNum * priceUsd.from;
    let status = "pass";
    if (gap <= -policy.blockQuoteGapPct) status = "block";
    else if (gap <= -policy.warnQuoteGapPct) status = "warn";
    else if (gap >= policy.blockQuoteGapPct) status = "warn";
    add({
      id: "quote_gap",
      status,
      title: "Quote vs market price",
      detail:
        gap >= policy.blockQuoteGapPct
          ? `Quote is ${pct(gap)} better than Coingecko price. Price data may be stale; recheck before trading.`
          : `Jupiter gives ${fmt(out)} ${trade.to}; Coingecko price implies ${fmt(fair)}. Gap ${pct(gap)}.` +
            (mult !== 1 ? ` (Token-2022 UI multiplier ${mult} applied to the raw quote.)` : ""),
      value: round(gap),
      threshold: `warn at -${policy.warnQuoteGapPct}%, block at -${policy.blockQuoteGapPct}%`,
      sources: ["jupiter_quote", "cg_onchain_price", "solana_rpc_mints"],
    });
  } else missing("quote_gap", "Quote vs market price", ["jupiter_quote", "cg_onchain_price"]);

  if (data.usdInr && trade.usd != null) trade.inr = trade.usd * data.usdInr;

  // 2. Price impact reported by the router.
  if (quote && Number.isFinite(quote.priceImpactPct)) {
    const v = quote.priceImpactPct;
    add({
      id: "price_impact",
      status: v >= policy.blockImpactPct ? "block" : v >= policy.warnImpactPct ? "warn" : "pass",
      title: "Price impact",
      detail: `Route ${quote.route.join(" > ") || "unknown"} moves the price ${pct(v)}.`,
      value: round(v),
      threshold: `warn at ${policy.warnImpactPct}%, block at ${policy.blockImpactPct}%`,
      sources: ["jupiter_quote"],
    });
  } else missing("price_impact", "Price impact", ["jupiter_quote"]);

  // 3. Liquidity: absolute floor and trade size relative to it.
  if (liquidityUsd.to != null) {
    const liq = liquidityUsd.to;
    add({
      id: "liquidity",
      status: liq < policy.minLiquidityUsd ? "warn" : "pass",
      title: "DEX liquidity",
      detail: `${usd(liq)} across Solana pools Coingecko tracks.`,
      value: round(liq),
      threshold: `warn under ${usd(policy.minLiquidityUsd)}`,
      sources: [data.liquiditySource || "cg_onchain_price"],
    });
    if (trade.usd != null && liq > 0) {
      const share = (trade.usd / liq) * 100;
      add({
        id: "trade_vs_liquidity",
        status:
          share >= policy.blockTradeToLiquidityPct ? "block" : share >= policy.warnTradeToLiquidityPct ? "warn" : "pass",
        title: "Trade size vs liquidity",
        detail: `This trade (${usd(trade.usd)}) is ${pct(share)} of the liquidity.`,
        value: round(share),
        threshold: `warn at ${policy.warnTradeToLiquidityPct}%, block at ${policy.blockTradeToLiquidityPct}%`,
        sources: [data.liquiditySource || "cg_onchain_price", "cg_onchain_price"].filter((v, i, a) => a.indexOf(v) === i),
      });
    }
  } else missing("liquidity", "DEX liquidity", ["cg_onchain_price"]);

  // 4. Authorities, read straight from the mint account on Solana.
  const m = onchain.to;
  const iss = issuerFor(data.to.mint, m);
  const issuer = Boolean(iss);
  if (m) {
    add({
      id: "freeze_authority",
      status: m.freezeAuthority ? (issuer ? iss.level : "block") : "pass",
      title: "Freeze authority",
      detail: m.freezeAuthority
        ? issuer
          ? `Held by the issuer, ${iss.issuer} (${short(m.freezeAuthority)}). Expected for an issuer-backed asset: you are trusting the issuer, not the code.`
          : `Live (${short(m.freezeAuthority)}). The holder of this key can freeze your tokens so you cannot sell.`
        : "Revoked. Nobody can freeze holder accounts.",
      value: m.freezeAuthority,
      sources: ["solana_rpc_mints"],
    });
    add({
      id: "mint_authority",
      status: m.mintAuthority ? (issuer ? "info" : "warn") : "pass",
      title: "Mint authority",
      detail: m.mintAuthority
        ? issuer
          ? `Held by the issuer, ${iss.issuer} (${short(m.mintAuthority)}).`
          : `Live (${short(m.mintAuthority)}). Supply can be increased at any time.`
        : "Revoked. Supply is fixed.",
      value: m.mintAuthority,
      sources: ["solana_rpc_mints"],
    });
    const ext = m.extensions || {};
    const extIssues = [];
    let extStatus = "pass";
    const bump = (s) => {
      if (RANK[s] > RANK[extStatus]) extStatus = s;
    };
    if (ext.permanentDelegate?.delegate) {
      extIssues.push(`permanent delegate ${short(ext.permanentDelegate.delegate)} can move or burn any holder's tokens`);
      bump(issuer ? iss.level : "block");
    }
    if (ext.pausableConfig) {
      if (ext.pausableConfig.paused) {
        extIssues.push("transfers are PAUSED right now");
        bump("block");
      } else {
        extIssues.push(`pausable: ${short(ext.pausableConfig.authority)} can halt all transfers`);
        bump(issuer ? iss.level : "warn");
      }
    }
    if (ext.scaledUiAmountConfig) {
      extIssues.push(`scaled UI amount, multiplier ${data.uiMultiplier?.to ?? 1}`);
    }
    if (ext.nonTransferable) {
      extIssues.push("token is non-transferable");
      bump("block");
    }
    if (ext.defaultAccountState?.accountState === "frozen") {
      extIssues.push("new accounts start frozen");
      bump(issuer ? iss.level : "block");
    }
    if (ext.transferFeeConfig) {
      const bps = Number(ext.transferFeeConfig.newerTransferFee?.transferFeeBasisPoints ?? 0);
      if (bps > 0) {
        extIssues.push(`transfer fee ${bps / 100}% on every transfer`);
        bump(bps >= policy.blockTransferFeeBps ? "block" : "warn");
      }
    }
    if (ext.transferHook?.programId) {
      extIssues.push(`transfer hook program ${short(ext.transferHook.programId)} runs on every transfer`);
      bump("warn");
    }
    add({
      id: "token_extensions",
      status: extStatus,
      title: "Token program features",
      detail:
        m.program === "token-2022"
          ? extIssues.length
            ? `Token-2022: ${extIssues.join("; ")}.`
            : "Token-2022 with no risky extensions."
          : "Classic SPL token, no extensions.",
      value: m.program,
      sources: ["solana_rpc_mints"],
    });
    // Cross-check Coingecko's flags against the chain.
    if (toInfo && (toInfo.mintAuthority === "yes" || toInfo.mintAuthority === "no")) {
      const cgLive = toInfo.mintAuthority === "yes";
      if (cgLive !== Boolean(m.mintAuthority)) {
        add({
          id: "source_disagreement",
          status: "warn",
          title: "Sources disagree",
          detail: `Coingecko says mint authority is ${cgLive ? "live" : "revoked"}, the chain says ${m.mintAuthority ? "live" : "revoked"}. Trusting the chain.`,
          sources: ["cg_token_info", "solana_rpc_mints"],
        });
      }
    }
  } else missing("freeze_authority", "Freeze and mint authority", ["solana_rpc_mints"]);

  // 5. Coingecko token info: honeypot flag, holder concentration, score.
  if (toInfo) {
    if (toInfo.isHoneypot === "yes") {
      add({
        id: "honeypot",
        status: "block",
        title: "Honeypot flag",
        detail: "Coingecko flags this token as a honeypot: buys work, sells may not.",
        value: "yes",
        sources: ["cg_token_info"],
      });
    }
    if (toInfo.top10Pct != null) {
      add({
        id: "holder_concentration",
        status: toInfo.top10Pct > policy.maxTop10HolderPct && !issuer ? "warn" : "pass",
        title: "Holder concentration",
        detail: `Top 10 wallets hold ${pct(toInfo.top10Pct)} of supply${toInfo.holderCount ? ` (${toInfo.holderCount.toLocaleString("en-US")} holders)` : ""}.`,
        value: round(toInfo.top10Pct),
        threshold: `warn above ${policy.maxTop10HolderPct}%`,
        sources: ["cg_token_info"],
      });
    }
    if (toInfo.gtScore != null) {
      add({
        id: "gt_score",
        status: toInfo.gtScore < policy.minGtScore && !issuer ? "warn" : "pass",
        title: "GeckoTerminal score",
        detail: `${toInfo.gtScore.toFixed(1)} / 100 (pools, transactions, holders, info).`,
        value: round(toInfo.gtScore),
        threshold: `warn under ${policy.minGtScore}`,
        sources: ["cg_token_info"],
      });
    }
  } else missing("token_info", "Token info", ["cg_token_info"]);

  // 6. Pool age: brand-new tokens are where most rugs happen.
  if (pools?.oldestCreatedAt) {
    const hours = (Date.parse(generatedAt) - Date.parse(pools.oldestCreatedAt)) / 3.6e6;
    add({
      id: "pool_age",
      status: hours < policy.minPoolAgeHours ? "warn" : "pass",
      title: "Market age",
      detail:
        pools.count === 1
          ? `Its only pool (${pools.top.name} on ${pools.top.dex}) opened ${ago(hours)} ago.`
          : `Oldest of the ${pools.count} top pools Coingecko lists opened ${ago(hours)} ago. Deepest: ${pools.top.name} on ${pools.top.dex}.`,
      value: round(hours),
      threshold: `warn under ${policy.minPoolAgeHours}h`,
      sources: ["cg_token_pools"],
    });
  } else missing("pool_age", "Market age", ["cg_token_pools"]);

  const worst = Math.max(0, ...checks.map((c) => RANK[c.status]));
  const verdict = VERDICT[worst];
  const reasons = checks.filter((c) => RANK[c.status] === worst && worst > 0).map((c) => c.title);
  return {
    verdict,
    summary:
      verdict === "PASS"
        ? `PASS: no check crossed your limits for ${trade.amountIn} ${trade.from} -> ${trade.to}.`
        : `${verdict}: ${reasons.join(", ")}.`,
    trade,
    checks,
    sources,
    policy,
    mode: data.mode,
    generatedAt,
    dataUsed: Object.fromEntries(
      [...new Set(checks.flatMap((c) => c.sources))].map((id) => [id, okSrc.has(id)]),
    ),
  };
}

function round(x) {
  return Math.round(x * 1e4) / 1e4;
}
function fmt(x) {
  if (x >= 1000) return Math.round(x).toLocaleString("en-US");
  if (x >= 1) return x.toFixed(4);
  return x.toPrecision(4);
}
function short(a) {
  return a ? `${a.slice(0, 4)}…${a.slice(-4)}` : "";
}
function ago(h) {
  if (h < 1) return `${Math.round(h * 60)} min`;
  if (h < 48) return `${h.toFixed(1)} h`;
  return `${Math.round(h / 24)} days`;
}
