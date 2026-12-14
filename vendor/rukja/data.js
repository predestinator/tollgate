// Fetches everything a swap check needs and records where each piece came from.
import { resolveToken, KNOWN } from "./tokens.js";

const GT_PUBLIC = "https://api.geckoterminal.com/api/v2";
const CG_PUBLIC = "https://api.coingecko.com/api/v3";
const CG_PRO = "https://pro-api.coingecko.com/api/v3";

export function endpoints({ cgKey, cgPlan } = {}) {
  if (cgKey && cgPlan === "demo") {
    return { cg: CG_PUBLIC, onchain: `${CG_PUBLIC}/onchain`, headers: { "x-cg-demo-api-key": cgKey }, mode: "demo key" };
  }
  if (cgKey) {
    return { cg: CG_PRO, onchain: `${CG_PRO}/onchain`, headers: { "x-cg-pro-api-key": cgKey }, mode: "paid key" };
  }
  return { cg: CG_PUBLIC, onchain: GT_PUBLIC, headers: {}, mode: "keyless" };
}

// Short-lived cache for GET calls. The keyless API allows only a few calls a minute,
// so re-checking the same token at a new size reuses market data instead of re-fetching.
const cache = new Map();
export function clearCache() {
  cache.clear();
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function getJson(fetchFn, url, { headers = {}, method = "GET", body, retries = 3, timeoutMs = 15000 } = {}) {
  let wait = 2000;
  for (let attempt = 0; ; attempt++) {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), timeoutMs);
    let res;
    try {
      res = await fetchFn(url, {
        method,
        headers: { accept: "application/json", ...(body ? { "content-type": "application/json" } : {}), ...headers },
        body: body ? JSON.stringify(body) : undefined,
        signal: ctl.signal,
      });
    } finally {
      clearTimeout(t);
    }
    if ((res.status === 429 || res.status >= 500) && attempt < retries) {
      await sleep(wait);
      wait *= 2;
      continue;
    }
    if (!res.ok) throw new Error(`HTTP ${res.status} from ${url.split("?")[0]}`);
    return res.json();
  }
}

// Converts a decimal string like "1.5" into raw base units without float rounding.
export function toRaw(amountUi, decimals) {
  const s = String(amountUi).trim();
  if (!/^\d+(\.\d+)?$/.test(s)) throw new Error(`Bad amount: ${amountUi}`);
  const [whole, frac = ""] = s.split(".");
  if (frac.length > decimals) throw new Error(`Amount has more than ${decimals} decimals`);
  const raw = BigInt(whole + frac.padEnd(decimals, "0"));
  if (raw <= 0n) throw new Error("Amount must be above zero");
  return raw;
}

export function fromRaw(raw, decimals) {
  return Number(BigInt(raw)) / 10 ** decimals;
}

export async function gather({ from, to, amount }, opts = {}) {
  const fetchFn = opts.fetch || globalThis.fetch;
  const ep = endpoints(opts);
  const rpc = opts.rpcUrl || "https://solana-rpc.publicnode.com";
  const jup = opts.jupBase || "https://lite-api.jup.ag/swap/v1";
  const now = opts.now || (() => new Date().toISOString());
  const retries = opts.retries ?? 3;
  const cacheMs = opts.cacheMs ?? 60000;

  const fromTok = resolveToken(from);
  const toTok = resolveToken(to);
  if (fromTok.mint === toTok.mint) throw new Error("From and to are the same token");

  const sources = [];
  const data = { mode: ep.mode, from: fromTok, to: toTok, amount: String(amount) };

  // Public links only: keys travel in headers and never end up in a report.
  const viewUrl = (url) => url.replace(CG_PRO, CG_PUBLIC).replace(`${CG_PUBLIC}/onchain`, GT_PUBLIC);

  async function source(id, label, url, init) {
    const entry = { id, label, url: viewUrl(url), fetchedAt: now(), ok: false };
    sources.push(entry);
    const key = !init?.method && cacheMs > 0 ? url : null;
    const hit = key && cache.get(key);
    if (hit && Date.parse(now()) - Date.parse(hit.at) < cacheMs) {
      // Report the time the data was actually fetched, not now.
      Object.assign(entry, { ok: true, fetchedAt: hit.at, cached: true });
      return hit.json;
    }
    try {
      const json = await getJson(fetchFn, url, { retries, ...init });
      entry.ok = true;
      if (key) cache.set(key, { at: entry.fetchedAt, json });
      return json;
    } catch (err) {
      entry.error = String(err.message || err);
      return null;
    }
  }

  const mints = `${fromTok.mint},${toTok.mint}`;
  // Independent requests run in parallel; sources keep a stable order.
  const pPrice = source(
    "cg_onchain_price",
    "Coingecko onchain token price, liquidity and volume",
    `${ep.onchain}/simple/networks/solana/token_price/${mints}?include_market_cap=true&include_24hr_vol=true&include_total_reserve_in_usd=true`,
    { headers: ep.headers },
  );
  const pInfo = source(
    "cg_token_info",
    "Coingecko onchain token info (authorities, holders, score)",
    `${ep.onchain}/networks/solana/tokens/${toTok.mint}/info`,
    { headers: ep.headers },
  );
  const pPools = source(
    "cg_token_pools",
    "Coingecko onchain pools for the token",
    `${ep.onchain}/networks/solana/tokens/${toTok.mint}/pools?page=1`,
    { headers: ep.headers },
  );
  const pFx = source(
    "cg_simple_price",
    "Coingecko price of USDC in USD and INR",
    `${ep.cg}/simple/price?ids=usd-coin&vs_currencies=usd,inr`,
    { headers: ep.headers },
  );
  const pAccts = source("solana_rpc_mints", "Solana mint accounts (getMultipleAccounts)", rpc, {
    method: "POST",
    body: { jsonrpc: "2.0", id: 1, method: "getMultipleAccounts", params: [[fromTok.mint, toTok.mint], { encoding: "jsonParsed" }] },
  });
  const [price, info, pools, fx, accts] = await Promise.all([pPrice, pInfo, pPools, pFx, pAccts]);

  const a = price?.data?.attributes;
  const num = (v) => (v === undefined || v === null || v === "" ? null : Number(v));
  data.priceUsd = { from: num(a?.token_prices?.[fromTok.mint]), to: num(a?.token_prices?.[toTok.mint]) };
  data.liquidityUsd = { from: num(a?.total_reserve_in_usd?.[fromTok.mint]), to: num(a?.total_reserve_in_usd?.[toTok.mint]) };
  data.volume24hUsd = { to: num(a?.h24_volume_usd?.[toTok.mint]) };

  const ia = info?.data?.attributes;
  data.toInfo = ia
    ? {
        name: ia.name,
        symbol: ia.symbol,
        decimals: ia.decimals,
        gtScore: num(ia.gt_score),
        mintAuthority: ia.mint_authority ?? null,
        freezeAuthority: ia.freeze_authority ?? null,
        isHoneypot: ia.is_honeypot ?? null,
        top10Pct: num(ia.holders?.distribution_percentage?.top_10),
        holderCount: num(ia.holders?.count),
        coingeckoId: ia.coingecko_coin_id ?? null,
      }
    : null;

  const plist = (pools?.data || []).map((p) => ({
    address: p.attributes.address,
    name: p.attributes.name,
    reserveUsd: num(p.attributes.reserve_in_usd),
    createdAt: p.attributes.pool_created_at,
    dex: p.relationships?.dex?.data?.id,
  }));
  // Brand-new tokens often have no aggregate liquidity yet; fall back to summing their pools.
  data.liquiditySource = "cg_onchain_price";
  if (data.liquidityUsd.to == null && plist.some((p) => p.reserveUsd != null)) {
    data.liquidityUsd.to = plist.reduce((s, p) => s + (p.reserveUsd ?? 0), 0);
    data.liquiditySource = "cg_token_pools";
  }
  data.pools = plist.length
    ? {
        count: plist.length,
        top: plist.reduce((m, p) => ((p.reserveUsd ?? 0) > (m.reserveUsd ?? 0) ? p : m), plist[0]),
        oldestCreatedAt: plist.map((p) => p.createdAt).filter(Boolean).sort()[0] || null,
      }
    : null;

  const usdc = fx?.["usd-coin"];
  data.usdInr = usdc?.usd && usdc?.inr ? usdc.inr / usdc.usd : null;

  const parseMint = (v) => {
    if (!v?.data?.parsed?.info) return null;
    const i = v.data.parsed.info;
    const ext = {};
    for (const e of i.extensions || []) ext[e.extension] = e.state ?? true;
    // Token-2022 scaled UI amount (used by xStocks for dividends and splits):
    // what wallets and price feeds show = raw amount x multiplier.
    let uiMultiplier = 1;
    const sc = ext.scaledUiAmountConfig;
    if (sc) {
      const nowSec = Date.parse(now()) / 1000;
      const ts = Number(sc.newMultiplierEffectiveTimestamp || 0);
      uiMultiplier = Number(ts && ts <= nowSec ? sc.newMultiplier : sc.multiplier) || 1;
    }
    return {
      program: v.owner === "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb" ? "token-2022" : "spl-token",
      decimals: i.decimals,
      mintAuthority: i.mintAuthority ?? null,
      freezeAuthority: i.freezeAuthority ?? null,
      supplyRaw: i.supply,
      extensions: ext,
      uiMultiplier,
    };
  };
  const vals = accts?.result?.value || [];
  data.onchain = { from: parseMint(vals[0]), to: parseMint(vals[1]) };
  if (accts && !data.onchain.to) {
    const s = sources.find((x) => x.id === "solana_rpc_mints");
    s.ok = false;
    s.error = "Mint account not found or not an SPL token";
  }

  const fromDec = data.onchain.from?.decimals ?? fromTok.decimals;
  const toDec = data.onchain.to?.decimals ?? toTok.decimals ?? data.toInfo?.decimals;
  data.decimals = { from: fromDec, to: toDec };
  data.uiMultiplier = { from: data.onchain.from?.uiMultiplier ?? 1, to: data.onchain.to?.uiMultiplier ?? 1 };

  if (fromDec != null) {
    // The user types a UI amount; divide out any scaled-UI multiplier to get raw units.
    const m = data.uiMultiplier.from;
    const raw = m === 1 ? toRaw(amount, fromDec) : BigInt(Math.floor((Number(amount) / m) * 10 ** fromDec));
    const q = await source(
      "jupiter_quote",
      "Jupiter swap quote (best route across Solana DEXes)",
      `${jup}/quote?inputMint=${fromTok.mint}&outputMint=${toTok.mint}&amount=${raw}&slippageBps=50&restrictIntermediateTokens=true`,
    );
    data.quote = q?.outAmount
      ? {
          inRaw: q.inAmount,
          outRaw: q.outAmount,
          priceImpactPct: Number(q.priceImpactPct) * 100,
          route: (q.routePlan || []).map((r) => r.swapInfo?.label).filter(Boolean),
          contextSlot: q.contextSlot,
        }
      : null;
  } else {
    data.quote = null;
  }

  data.symbols = {
    from: fromTok.symbol || "?",
    to: toTok.symbol || data.toInfo?.symbol || "?",
  };
  return { data, sources, generatedAt: now() };
}

export { KNOWN };
