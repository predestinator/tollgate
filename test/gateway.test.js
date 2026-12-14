import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { Keypair } from "@stellar/stellar-sdk";
import { decodePaymentRequiredHeader } from "@x402/core/http";
import { createGateway, listen } from "../src/gateway.js";

// These run without touching the network: every case is refused before settlement.
let srv, base;
before(async () => {
  const app = await createGateway({
    contractId: "CA2ST64BG7BWG7DD2YGEH3V4RZIQWW347XMKEKXUCOJSJ6T75VQNECW6",
    provider: "GCL4K6N4SWG34LI47FEL7L3KQWRJWEHRURKNRBUNLUJV2WB5EYYEYVYC",
    recorderSecret: Keypair.random().secret(),
    price: "10000",
  });
  srv = await listen(app, 0);
  base = "http://127.0.0.1:" + srv.address().port;
});
after(() => srv.close());

const post = (body, headers = {}) =>
  fetch(base + "/v1/check", { method: "POST", headers: { "content-type": "application/json", ...headers }, body });

test("unpaid request gets 402 with x402 exact terms on stellar:testnet", async () => {
  const res = await post('{"from":"SOL","to":"BONK","amount":"2"}');
  assert.equal(res.status, 402);
  const pr = decodePaymentRequiredHeader(res.headers.get("payment-required"));
  assert.equal(pr.x402Version, 2);
  assert.equal(pr.accepts[0].scheme, "exact");
  assert.equal(pr.accepts[0].network, "stellar:testnet");
  assert.equal(pr.accepts[0].amount, "10000");
  assert.match(pr.extensions.tollgate.nonce, /^[0-9a-f]{64}$/);
});

test("each 402 carries a fresh nonce", async () => {
  const n = async () => decodePaymentRequiredHeader((await post('{"from":"SOL","to":"BONK","amount":"2"}')).headers.get("payment-required")).extensions.tollgate.nonce;
  assert.notEqual(await n(), await n());
});

test("unknown token is refused before payment", async () => {
  const res = await post('{"from":"5","to":"BONK","amount":"1"}');
  assert.equal(res.status, 400);
  assert.equal(res.headers.get("payment-required"), null);
});

test("missing fields and bad JSON are 400", async () => {
  assert.equal((await post('{"from":"SOL"}')).status, 400);
  assert.equal((await post("nope")).status, 400);
});

test("garbage payment header gets a new 402", async () => {
  const res = await post('{"from":"SOL","to":"BONK","amount":"2"}', { "payment-signature": "%%%" });
  assert.equal(res.status, 402);
});

test("payment without a nonce issued by this gateway is refused", async () => {
  const payload = Buffer.from(JSON.stringify({ x402Version: 2, accepted: {}, payload: { transaction: "" } })).toString("base64");
  const res = await post('{"from":"SOL","to":"BONK","amount":"2"}', { "payment-signature": payload });
  assert.equal(res.status, 402);
  assert.match((await res.json()).error, /nonce/);
});
