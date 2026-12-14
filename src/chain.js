import { Address, contract, Keypair, xdr } from "@stellar/stellar-sdk";

export const RPC_URL = process.env.STELLAR_RPC_URL || "https://soroban-testnet.stellar.org";
export const PASSPHRASE = "Test SDF Network ; September 2015";

const bytes = (h) => xdr.ScVal.scvBytes(Buffer.from(h, "hex"));
const addr = (a) => new Address(a).toScVal();

export async function receiptsClient(contractId, signerSecret = null) {
  const opts = {
    contractId,
    rpcUrl: RPC_URL,
    networkPassphrase: PASSPHRASE,
  };
  if (signerSecret) {
    const kp = Keypair.fromSecret(signerSecret);
    opts.publicKey = kp.publicKey();
    opts.signTransaction = contract.basicNodeSigner(kp, PASSPHRASE).signTransaction;
  }
  return contract.Client.from(opts);
}

const plain = (v) => JSON.parse(JSON.stringify(v, (_, x) => (Buffer.isBuffer(x) || x instanceof Uint8Array ? Buffer.from(x).toString("hex") : typeof x === "bigint" ? x.toString() : x)));

async function read(client, method, args) {
  const tx = await client[method](args, { simulate: true });
  return tx.result == null ? null : plain(tx.result);
}

export async function getReceipt(client, id) {
  return read(client, "get", { receipt_id: bytes(id) });
}

export async function getHead(client, provider) {
  return read(client, "head", { provider: addr(provider) });
}

export async function getBySeq(client, provider, seq) {
  return read(client, "by_seq", { provider: addr(provider), seq });
}

export async function getProvider(client, provider) {
  return read(client, "provider", { provider: addr(provider) });
}

export async function paymentReceipt(client, paymentTx) {
  return read(client, "payment_receipt", { payment_tx: bytes(paymentTx) });
}

export async function record(client, { provider, payer, paymentTx, requestHash, responseHash, nonce, amount }) {
  const tx = await client.record({
    provider: addr(provider),
    payer: addr(payer),
    payment_tx: bytes(paymentTx),
    request_hash: Buffer.from(requestHash),
    response_hash: Buffer.from(responseHash),
    nonce: Buffer.from(nonce),
    amount: BigInt(amount),
  });
  const sent = await tx.signAndSend();
  const result = sent.result;
  if (result && typeof result === "object" && "isErr" in result && result.isErr())
    throw new Error("record failed: " + JSON.stringify(plain(result.unwrapErr?.() ?? result)));
  const id = Buffer.from(result.unwrap ? result.unwrap() : result).toString("hex");
  return { id, tx: sent.sendTransactionResponse?.hash ?? sent.getTransactionResponse?.txHash };
}
