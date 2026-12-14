import { createServer } from "node:http";
import { readFileSync, existsSync, appendFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { createEd25519Signer } from "@x402/stellar";
import { ExactStellarScheme as FacilitatorScheme } from "@x402/stellar/exact/facilitator";
import {
  decodePaymentSignatureHeader,
  encodePaymentRequiredHeader,
  encodePaymentResponseHeader,
} from "@x402/core/http";
import { checkSwap } from "../vendor/rukja/index.js";
import { resolveToken } from "../vendor/rukja/tokens.js";
import { GENESIS, chainHash, hex, receiptId as computeId, requestHash, responseHash } from "./receipt.js";
import { getBySeq, getHead, getReceipt, paymentReceipt, receiptsClient, record } from "./chain.js";

const NETWORK = "stellar:testnet";
const USDC = "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA";

export async function createGateway(cfg) {
  const facilitator = new FacilitatorScheme([createEd25519Signer(cfg.recorderSecret, NETWORK)]);
  const reader = await receiptsClient(cfg.contractId);
  const writer = await receiptsClient(cfg.contractId, cfg.recorderSecret);
  const check = cfg.check ?? checkSwap;
  const nonces = new Map(); // nonce -> expiry ms
  const log = cfg.log ?? (() => {});

  const requirements = () => ({
    scheme: "exact",
    network: NETWORK,
    asset: USDC,
    amount: String(cfg.price),
    payTo: cfg.provider,
    maxTimeoutSeconds: 60,
    extra: { areFeesSponsored: true },
  });

  function issueNonce() {
    const now = Date.now();
    for (const [n, exp] of nonces) if (exp < now) nonces.delete(n);
    const n = randomBytes(32).toString("hex");
    nonces.set(n, now + 10 * 60_000);
    return n;
  }

  function paymentRequired(req, error, nonce) {
    return {
      x402Version: 2,
      error,
      resource: { url: req.url, description: "Rukja pre-swap risk check", mimeType: "application/json" },
      accepts: [requirements()],
      extensions: { tollgate: { nonce, receiptContract: cfg.contractId, provider: cfg.provider } },
    };
  }

  function send402(req, res, error) {
    const nonce = issueNonce();
    const pr = paymentRequired(req, error, nonce);
    res.writeHead(402, {
      "content-type": "application/json",
      "payment-required": encodePaymentRequiredHeader(pr),
    });
    res.end(JSON.stringify(pr));
  }

  async function paidCheck(req, res, raw) {
    let input;
    try {
      input = JSON.parse(raw || "{}");
    } catch {
      return json(res, 400, { error: "body must be JSON: {from, to, amount}" });
    }
    if (!input.from || !input.to || !input.amount) return json(res, 400, { error: "need from, to, amount" });
    // Reject requests Rukja would refuse before any money moves.
    try {
      resolveToken(input.from);
      resolveToken(input.to);
      if (!(Number(input.amount) > 0)) throw new Error("amount must be a positive number");
    } catch (e) {
      return json(res, 400, { error: "bad_request", message: e.message });
    }

    const sig = req.headers["payment-signature"];
    if (!sig) return send402(req, res, "payment required");

    let payload;
    try {
      payload = decodePaymentSignatureHeader(sig);
    } catch {
      return send402(req, res, "PAYMENT-SIGNATURE is not base64 JSON");
    }
    const nonce = payload.extensions?.tollgate?.nonce;
    if (!nonce || !nonces.has(nonce)) return send402(req, res, "missing, unknown or expired nonce; pay against a fresh 402");

    const reqs = requirements();
    const v = await facilitator.verify(payload, reqs);
    if (!v.isValid) return send402(req, res, "payment rejected: " + (v.invalidReason ?? "invalid"));
    nonces.delete(nonce);

    const settled = await facilitator.settle(payload, reqs);
    if (!settled.success) return send402(req, res, "settlement failed: " + (settled.errorReason ?? "unknown"));
    const paymentTx = settled.transaction;
    log("settled " + paymentTx + " payer=" + settled.payer);

    let status = 200;
    let result;
    try {
      result = await check({ from: input.from, to: input.to, amount: String(input.amount) });
    } catch (e) {
      status = 502;
      result = { error: "upstream", message: e.message };
    }
    const body = Buffer.from(JSON.stringify(result));
    const rq = requestHash("POST", "/v1/check", raw);
    const rs = responseHash(body);

    const headers = {
      "content-type": "application/json",
      "payment-response": encodePaymentResponseHeader(settled),
    };
    try {
      const rec = await record(writer, {
        provider: cfg.provider,
        payer: settled.payer,
        paymentTx,
        requestHash: rq,
        responseHash: rs,
        nonce: Buffer.from(nonce, "hex"),
        amount: reqs.amount,
      });
      const stored = await getReceipt(reader, rec.id);
      const receipt = {
        v: 1,
        contract: cfg.contractId,
        provider: cfg.provider,
        receiptId: rec.id,
        recordTx: rec.tx,
        seq: stored.seq,
        payer: settled.payer,
        paymentTx,
        requestHash: hex(rq),
        responseHash: hex(rs),
        nonce,
        amount: reqs.amount,
        asset: USDC,
        request: { method: "POST", path: "/v1/check", body: input },
      };
      if (cfg.receiptLog) appendFileSync(cfg.receiptLog, JSON.stringify({ ...receipt, response: result }) + "\n");
      headers["x-tollgate-receipt"] = Buffer.from(JSON.stringify(receipt)).toString("base64");
      log("recorded #" + stored.seq + " " + rec.id + " tx=" + rec.tx);
    } catch (e) {
      // The client already paid, so it still gets its answer. The details go to the pending
      // log so the receipt can be written later; the contract refuses a second one per payment.
      headers["x-tollgate-receipt-status"] = "pending";
      if (cfg.receiptLog) appendFileSync(cfg.receiptLog + ".pending", JSON.stringify({ paymentTx, payer: settled.payer, nonce, requestHash: hex(rq), responseHash: hex(rs), error: e.message }) + "\n");
      log("record failed for " + paymentTx + ": " + e.message);
    }
    res.writeHead(status, headers);
    res.end(body);
  }

  async function route(req, res) {
    const url = new URL(req.url, "http://x");
    if (req.method === "GET" && url.pathname === "/health")
      return json(res, 200, { ok: true, contract: cfg.contractId, provider: cfg.provider });
    if (req.method === "GET" && url.pathname === "/") {
      const page = new URL("../web/index.html", import.meta.url);
      if (!existsSync(page)) return json(res, 404, { error: "no demo page" });
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      return res.end(readFileSync(page));
    }
    if (req.method === "GET" && url.pathname === "/stellar-sdk.js") {
      res.writeHead(200, { "content-type": "text/javascript; charset=utf-8" });
      return res.end(readFileSync(new URL("../web/stellar-sdk.js", import.meta.url)));
    }
    const stat = url.pathname.match(/^\/(deployments|receipts)\/([A-Za-z0-9_.-]+\.json)$/);
    if (req.method === "GET" && stat) {
      const f = new URL("../" + stat[1] + "/" + stat[2], import.meta.url);
      if (!existsSync(f)) return json(res, 404, { error: "not found" });
      res.writeHead(200, { "content-type": "application/json" });
      return res.end(readFileSync(f));
    }
    if (req.method === "GET" && url.pathname === "/v1/config")
      return json(res, 200, { contract: cfg.contractId, provider: cfg.provider, price: String(cfg.price), asset: USDC, network: NETWORK, rpc: cfg.rpcUrl });
    const m = url.pathname.match(/^\/v1\/receipts\/([0-9a-f]{64})$/);
    if (req.method === "GET" && m) {
      const r = await getReceipt(reader, m[1]);
      return r ? json(res, 200, r) : json(res, 404, { error: "unknown receipt" });
    }
    const p = url.pathname.match(/^\/v1\/providers\/(G[A-Z2-7]{55})\/receipts$/);
    if (req.method === "GET" && p) {
      const head = await getHead(reader, p[1]);
      if (!head) return json(res, 404, { error: "provider not registered" });
      const n = Math.min(Number(url.searchParams.get("n") || 50), 200);
      const list = [];
      for (let seq = Math.max(1, head.seq - n + 1); seq <= head.seq; seq++) {
        list.push(await getBySeq(reader, p[1], seq));
      }
      let prev = list.length && list[0].seq === 1 ? GENESIS : list[0]?.prev;
      let intact = true;
      for (const r of list) {
        if (r.prev !== prev || hex(chainHash(r.prev, receiptIdOf(r))) !== r.chain_hash) intact = false;
        prev = r.chain_hash;
      }
      if (list.length && prev !== head.chain_hash) intact = false;
      return json(res, 200, { head, receipts: list, chainIntact: intact });
    }
    if (req.method === "GET" && url.pathname.startsWith("/v1/payments/")) {
      const tx = url.pathname.slice("/v1/payments/".length);
      return json(res, 200, { paymentTx: tx, receiptId: await paymentReceipt(reader, tx) });
    }
    if (req.method === "POST" && url.pathname === "/v1/check") return paidCheck(req, res, await readBody(req));
    return json(res, 404, { error: "not found" });
  }

  return async (req, res) => {
    try {
      await route(req, res);
    } catch (e) {
      log("error " + e.stack);
      json(res, 500, { error: "internal", message: e.message });
    }
  };
}

function receiptIdOf(r) {
  return hex(computeId({
    paymentTx: r.payment_tx,
    requestHash: Buffer.from(r.request_hash, "hex"),
    responseHash: Buffer.from(r.response_hash, "hex"),
    nonce: Buffer.from(r.nonce, "hex"),
  }));
}

export function listen(app, port) {
  const srv = createServer(app);
  return new Promise((resolve) => srv.listen(port, () => resolve(srv)));
}

function json(res, status, obj) {
  if (res.headersSent) return;
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(obj));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (c) => {
      size += c.length;
      if (size > 64_000) reject(new Error("body too large"));
      chunks.push(c);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}
