#!/usr/bin/env node
// Checks that a saved Tollgate receipt matches the request and response it names, that the
// contract stored it, that the payment it points at really moved the price to the provider,
// and that it links into the provider's chain.
import { readFileSync } from "node:fs";
import { Address, rpc, scValToNative } from "@stellar/stellar-sdk";
import { GENESIS, chainHash, hex, receiptId, requestHash, responseHash } from "../src/receipt.js";
import { RPC_URL, getBySeq, getHead, getProvider, getReceipt, receiptsClient } from "../src/chain.js";

const file = process.argv[2];
if (!file) {
  console.error("usage: node bin/verify.js <receipt.json>");
  process.exit(2);
}
const r = JSON.parse(readFileSync(file, "utf8"));
const checks = [];
const note = (name, ok, detail = "") => {
  checks.push({ name, ok });
  console.log((ok ? "ok    " : "FAIL  ") + name + (detail ? "  " + detail : ""));
};

const client = await receiptsClient(r.contract);
const stored = await getReceipt(client, r.receiptId);
note("receipt is stored in the contract", !!stored, r.contract);
if (!stored) finish();

const rq = requestHash(r.request.method, r.request.path, r.requestBody);
const rs = responseHash(Buffer.from(r.responseBody, "base64"));
note("request hash matches the saved request", hex(rq) === stored.request_hash);
const answer = JSON.parse(Buffer.from(r.responseBody, "base64"));
note("response hash matches the saved response", hex(rs) === stored.response_hash, answer.verdict ?? answer.error ?? "");

const id = hex(receiptId({
  paymentTx: stored.payment_tx,
  requestHash: Buffer.from(stored.request_hash, "hex"),
  responseHash: Buffer.from(stored.response_hash, "hex"),
  nonce: Buffer.from(stored.nonce, "hex"),
}));
note("receipt id is sha256(tollgate/v1, payment tx, request, response, nonce)", id === r.receiptId, id);

const provider = await getProvider(client, stored.provider);
note("amount is at least the provider price", BigInt(stored.amount) >= BigInt(provider.price), stored.amount + " >= " + provider.price);

const pay = await checkPayment(stored, provider);
note("payment tx paid the provider", pay.ok, pay.detail);

const prev = stored.seq === 1 ? { chain_hash: GENESIS } : await getBySeq(client, stored.provider, stored.seq - 1);
const linked = prev && stored.prev === prev.chain_hash && hex(chainHash(stored.prev, id)) === stored.chain_hash;
note("receipt links to the one before it", !!linked, "seq " + stored.seq);
const head = await getHead(client, stored.provider);
console.log("      provider head: seq " + head.seq + " " + head.chain_hash);

finish();

async function checkPayment(stored, provider) {
  const server = new rpc.Server(RPC_URL);
  const tx = await server.getTransaction(stored.payment_tx);
  if (tx.status !== "SUCCESS") return { ok: false, detail: "tx status " + tx.status + (tx.status === "NOT_FOUND" ? " (RPC keeps about 7 days of history)" : "") };
  const events = tx.events?.contractEventsXdr ?? [];
  for (const group of events) {
    for (const ev of group) {
      if (ev.contractId && Address.contract(ev.contractId.value).toString() !== provider.asset) continue;
      const v0 = ev.body.v0;
      const topics = v0.topics.map((t) => scValToNative(t));
      if (topics[0] !== "transfer") continue;
      const from = String(topics[1]);
      const to = String(topics[2]);
      const data = scValToNative(v0.data);
      const amount = BigInt(Array.isArray(data) ? data[0] : data);
      const ok = from === stored.payer && to === provider.pay_to && amount >= BigInt(provider.price);
      return { ok, detail: from.slice(0, 6) + ".." + " -> " + to.slice(0, 6) + ".. " + amount + " (ledger " + tx.ledger + ")" };
    }
  }
  return { ok: false, detail: "no transfer event from the asset in " + stored.payment_tx };
}


function finish() {
  const bad = checks.filter((c) => !c.ok).length;
  console.log(bad ? "NOT PROVEN (" + bad + " failed)" : "PAID: this response was paid for");
  process.exit(bad ? 1 : 0);
}
