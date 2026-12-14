import { createHash, randomBytes } from "node:crypto";

export const DOMAIN = "tollgate/v1";
export const sha256 = (buf) => createHash("sha256").update(buf).digest();
export const hex = (buf) => Buffer.from(buf).toString("hex");
export const fromHex = (h) => Buffer.from(String(h).replace(/^0x/, ""), "hex");

// Sorted keys, no whitespace. The same request body hashes the same on client, gateway and verifier.
export function canonical(v) {
  if (Array.isArray(v)) return "[" + v.map(canonical).join(",") + "]";
  if (v && typeof v === "object")
    return "{" + Object.keys(v).sort().map((k) => JSON.stringify(k) + ":" + canonical(v[k])).join(",") + "}";
  return JSON.stringify(v ?? null);
}

export function requestHash(method, path, body) {
  const parsed = body ? JSON.parse(body) : null;
  return sha256(method.toUpperCase() + "\n" + path + "\n" + canonical(parsed));
}

export const responseHash = (bytes) => sha256(bytes);
export const newNonce = () => randomBytes(32);

export function receiptId({ paymentTx, requestHash, responseHash, nonce }) {
  return sha256(Buffer.concat([Buffer.from(DOMAIN), fromHex(paymentTx), requestHash, responseHash, nonce].map((b) => Buffer.from(b))));
}

export function chainHash(prev, id) {
  return sha256(Buffer.concat([fromHex(prev), fromHex(id)]));
}

export const GENESIS = "00".repeat(32);
