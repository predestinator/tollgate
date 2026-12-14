#!/usr/bin/env node
// Pays a Tollgate endpoint with x402 on Stellar testnet and saves the receipt next to the
// exact request and response bytes, which is what the verifier checks.
import { mkdirSync, writeFileSync } from "node:fs";
import { createEd25519Signer } from "@x402/stellar";
import { ExactStellarScheme } from "@x402/stellar/exact/client";
import { decodePaymentResponseHeader, wrapFetchWithPaymentFromConfig } from "@x402/fetch";

const args = process.argv.slice(2);
const flag = (name, dflt) => {
  const i = args.indexOf("--" + name);
  return i >= 0 ? args[i + 1] : dflt;
};
const positional = args.filter((a, i) => !a.startsWith("--") && !(i > 0 && args[i - 1].startsWith("--")));

const gateway = (process.env.TOLLGATE_URL || "http://localhost:8402").replace(/\/$/, "");
const secret = process.env.AGENT_SECRET;
if (!secret) {
  console.error("set AGENT_SECRET to the paying account's secret key");
  process.exit(2);
}
const [from = "SOL", to = "BONK", amount = "2"] = positional[0] === "check" ? positional.slice(1) : positional;
const outDir = flag("out", "receipts");

const signer = createEd25519Signer(secret, "stellar:testnet");
const pay = wrapFetchWithPaymentFromConfig(fetch, {
  schemes: [{ network: "stellar:*", client: new ExactStellarScheme(signer) }],
});

const body = JSON.stringify({ from, to, amount });
const t0 = Date.now();
const res = await pay(gateway + "/v1/check", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body,
});
const bytes = Buffer.from(await res.arrayBuffer());
console.log("HTTP " + res.status + " in " + ((Date.now() - t0) / 1000).toFixed(1) + "s");

const pr = res.headers.get("payment-response");
if (pr) {
  const s = decodePaymentResponseHeader(pr);
  console.log("payment  " + s.transaction + " payer=" + s.payer);
}
const rh = res.headers.get("x-tollgate-receipt");
let report;
try {
  report = JSON.parse(bytes.toString());
} catch {
  report = null;
}
if (report?.verdict) console.log("verdict  " + report.verdict);
else console.log(bytes.toString().slice(0, 400));

if (!rh) {
  console.log("no receipt header" + (res.headers.get("x-tollgate-receipt-status") ? " (receipt pending)" : ""));
  process.exit(res.ok ? 0 : 1);
}
const receipt = JSON.parse(Buffer.from(rh, "base64").toString());
receipt.responseBody = bytes.toString("base64");
receipt.requestBody = body;
mkdirSync(outDir, { recursive: true });
const file = outDir + "/" + receipt.receiptId.slice(0, 12) + ".json";
writeFileSync(file, JSON.stringify(receipt, null, 2) + "\n");
console.log("receipt  #" + receipt.seq + " " + receipt.receiptId);
console.log("record   " + receipt.recordTx);
console.log("saved    " + file);
