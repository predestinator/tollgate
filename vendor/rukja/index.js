import { gather } from "./data.js";
import { evaluate } from "./evaluate.js";
import { mergePolicy } from "./policy.js";
import { findSafeSize } from "./size.js";

export { gather, evaluate, mergePolicy, findSafeSize };
export { DEFAULT_POLICY } from "./policy.js";
export { resolveToken, KNOWN } from "./tokens.js";

// One call: fetch, score, return a report. Exit-code friendly verdicts: PASS, WARN, BLOCK.
// With size: true it also probes Jupiter at other sizes to find the largest trade inside the WARN limits.
export async function checkSwap({ from, to, amount, policy = {}, size = false }, opts = {}) {
  const pol = mergePolicy(policy);
  const evidence = await gather({ from, to, amount }, opts);
  const sizing = size ? await findSafeSize(evidence, pol, opts) : null;
  const report = evaluate(evidence, pol);
  if (sizing) report.sizing = sizing;
  return report;
}
