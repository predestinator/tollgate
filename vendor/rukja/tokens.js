// Well-known Solana mints, so people can type SOL instead of a 44-char address.
export const KNOWN = {
  SOL: { mint: "So11111111111111111111111111111111111111112", decimals: 9, cgId: "solana" },
  USDC: { mint: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", decimals: 6, cgId: "usd-coin" },
  USDT: { mint: "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB", decimals: 6, cgId: "tether" },
  JUP: { mint: "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN", decimals: 6, cgId: "jupiter-exchange-solana" },
  BONK: { mint: "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263", decimals: 5, cgId: "bonk" },
  WIF: { mint: "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm", decimals: 6, cgId: "dogwifcoin" },
  PYUSD: { mint: "2b1kV6DkPAnxd5ixfnxCpjxmKwqjjaYmCZfHsFu24GXo", decimals: 6, cgId: "paypal-usd" },
};

// Assets whose issuer keeps control keys on purpose. Live authorities on these are
// expected, so they are reported at the listed level instead of blocked.
// Stablecoins are matched by mint; tokenized stocks by the issuer's authority keys.
export const ISSUER_MINTS = {
  [KNOWN.USDC.mint]: { issuer: "Circle", level: "info" },
  [KNOWN.USDT.mint]: { issuer: "Tether", level: "info" },
  [KNOWN.PYUSD.mint]: { issuer: "Paxos (PYUSD)", level: "info" },
};
export const ISSUER_AUTHORITIES = {
  // xStocks by Backed: freeze/pause authority and permanent delegate on every xStock mint.
  JDq14BWvqCRFNu1krb12bcRpbGtJZ1FLEakMw6FdxJNs: { issuer: "xStocks (Backed)", level: "warn" },
  "5aMNNLQJwAEeoemTEMkv5NVjqKwvvefRYCQ5Z67HFvEq": { issuer: "xStocks (Backed)", level: "warn" },
  // Backpack Securities tokenized stocks (SPCX, TTWO, ...): same key holds freeze, delegate and hook.
  "2cVYpagTt7ZGc3mmTXBa7fAznUtx5DUu6aCq8uVDaf4a": { issuer: "Backpack Securities", level: "warn" },
};

export function issuerFor(mint, onchain) {
  if (ISSUER_MINTS[mint]) return ISSUER_MINTS[mint];
  const keys = [onchain?.freezeAuthority, onchain?.extensions?.permanentDelegate?.delegate];
  for (const k of keys) if (k && ISSUER_AUTHORITIES[k]) return ISSUER_AUTHORITIES[k];
  return null;
}

const BASE58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

export function resolveToken(input) {
  const s = String(input || "").trim();
  const k = KNOWN[s.toUpperCase()];
  if (k) return { symbol: s.toUpperCase(), ...k };
  if (BASE58.test(s)) return { symbol: null, mint: s, decimals: null, cgId: null };
  throw new Error(`Unknown token "${s}". Use a symbol (${Object.keys(KNOWN).join(", ")}) or a mint address.`);
}
