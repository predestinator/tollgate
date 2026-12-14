import { test } from "node:test";
import assert from "node:assert/strict";
import { GENESIS, canonical, chainHash, hex, receiptId, requestHash, responseHash } from "../src/receipt.js";

const rep = (b) => Buffer.alloc(32, b);

test("receipt id matches the contract test vector", () => {
  const id = receiptId({ paymentTx: hex(rep(1)), requestHash: rep(0xa1), responseHash: rep(0xb2), nonce: rep(3) });
  assert.equal(hex(id), "a3f4a45e9285decafc701afbd301c5ea3583b785948241b5e5ba9fd90ba15fa3");
});

test("request hash ignores JSON key order and whitespace", () => {
  const a = requestHash("POST", "/v1/check", '{"from":"SOL","to":"BONK","amount":"2"}');
  const b = requestHash("post", "/v1/check", '{ "amount": "2", "to": "BONK", "from": "SOL" }');
  assert.equal(hex(a), hex(b));
  assert.notEqual(hex(a), hex(requestHash("POST", "/v1/check", '{"from":"SOL","to":"BONK","amount":"3"}')));
});

test("canonical sorts nested keys", () => {
  assert.equal(canonical({ b: [{ d: 1, c: 2 }], a: null }), '{"a":null,"b":[{"c":2,"d":1}]}');
});

test("a changed response byte changes the response hash", () => {
  assert.notEqual(hex(responseHash(Buffer.from('{"verdict":"BLOCK"}'))), hex(responseHash(Buffer.from('{"verdict":"PASS"}'))));
});

test("chain links depend on the previous hash", () => {
  const id = "db4b4a5b53efb4f8022b3414bf16cdb9d6e5b9736693010f42457964fa494c43";
  const first = hex(chainHash(GENESIS, id));
  assert.equal(first, "06097a222a610073ddf34e1c0277b605046c3a318ef1ead30a58b923cfdce1f1");
  assert.notEqual(hex(chainHash(first, id)), first);
});
