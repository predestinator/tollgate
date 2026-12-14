# Tollgate

Tollgate sells API calls one request at a time over x402 on Stellar testnet, and writes a receipt for every paid call to a Soroban contract. The receipt ties together the payment, the request and the exact response bytes. Anyone can check it later without asking the gateway.

The paid endpoint is a Solana pre-swap risk check. You send a swap, it answers PASS, WARN or BLOCK.

Built for Stellar Hacks: Full Orbit. All code here was written after submissions opened on 14 Dec 2026, 21:30 IST.

## Why receipts

A settlement transaction shows that money moved from one account to another. It does not say which request was paid for, or what answer came back. That gap matters when an agent pays for hundreds of calls a day and someone later asks for a refund, disputes a charge, or audits spend.

Each Tollgate receipt is:

    receipt_id = sha256("tollgate/v1" | payment_tx | request_hash | response_hash | nonce)

and each provider has a hash chain over its receipts:

    chain_hash = sha256(previous chain_hash | receipt_id)

The contract computes both hashes itself and stores the receipt in persistent storage. It refuses a second receipt for a payment transaction it has already seen, so one payment backs one receipt. It never holds tokens: the USDC goes from the client straight to the provider's account.

The receipt cannot be part of the x402 payment itself. The Stellar "exact" scheme requires the payment transaction to be a single "transfer" call on the token contract, and facilitators reject anything else. So the gateway records the receipt in a second transaction, signed by its recorder key, right after settlement.

## What a verifier checks

"node bin/verify.js <receipt.json>" and the demo page run the same checks:

1. The receipt id is stored in the contract.
2. The hash of the saved request matches the stored request hash.
3. The hash of the saved response matches the stored response hash.
4. The receipt id recomputes from the stored payment tx, request hash, response hash and nonce.
5. The stored amount is at least the provider's price.
6. The payment transaction succeeded, and its transfer event shows the payer paying the provider in the right asset.
7. The receipt's "prev" equals the chain hash of the receipt before it, and its own chain hash recomputes.

If all pass it prints "PAID: this response was paid for". Changing one character of the response, swapping in another call's response, or naming an unknown id fails.

Check 6 reads the transaction from RPC, which keeps about 7 days of history. After that the receipt in contract storage still shows what the gateway recorded, but the payment itself can only be checked from an archive.

## Testnet deployment

| | |
| --- | --- |
| Receipt contract | [CA2ST64BG7BWG7DD2YGEH3V4RZIQWW347XMKEKXUCOJSJ6T75VQNECW6](https://stellar.expert/explorer/testnet/contract/CA2ST64BG7BWG7DD2YGEH3V4RZIQWW347XMKEKXUCOJSJ6T75VQNECW6) |
| Deploy tx | [e0027721...0e3e](https://stellar.expert/explorer/testnet/tx/e00277217a9b78342db9c6e16c2e45d15214dcced7aae2042c5f13d16a5b0e3e) |
| Register provider tx | [d9aef692...bc02](https://stellar.expert/explorer/testnet/tx/d9aef692ad56885771bb7cdc64dca51044c3c5a0107786cf8a357fa81123bc02) |
| Provider (gets paid) | GCL4K6N4SWG34LI47FEL7L3KQWRJWEHRURKNRBUNLUJV2WB5EYYEYVYC |
| Recorder (gateway key) | GBWOTGCBEZOP5E3FI5OPMHIBNK344HJFUKLTTDPYL2TPGUG527H3QOYJ |
| Agent (client) | GAV6QO2SZWPMJ5MCRNKOVX3YQZHJTM4VPQGCG5QGEMFXNOCBHB5MCMXV |
| Asset | testnet USDC, SAC CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA |
| Price | 10000 base units, 0.001 USDC per call |

Nine paid calls on 15 Dec 2026, between 04:41 and 04:56 IST:

| # | Request | Result | Payment tx | Record tx |
| --- | --- | --- | --- | --- |
| 1 | 2 SOL to BONK | WARN | [54644c73...9865](https://stellar.expert/explorer/testnet/tx/54644c73db33d71dbc07617dc5a3a3ee4ab80adf57bd7c06a2c494ccda4f9865) | [b3bcdbd3...0129](https://stellar.expert/explorer/testnet/tx/b3bcdbd32aa079b732146535e40c93808d17022f488958435df91751586e0129) |
| 2 | 5 SOL to USDC | WARN | [2c90c230...de6d](https://stellar.expert/explorer/testnet/tx/2c90c230899b252fef77593e9aea64f46a45f0f5140179bfb962bbbe50bade6d) | [0bcab430...7c11](https://stellar.expert/explorer/testnet/tx/0bcab430f09b890d5c393666342dcbd8903b083b217549d7197545a0c0827c11) |
| 3 | 200000000 "5" to BONK | error, HTTP 502 | [cdad49de...8520](https://stellar.expert/explorer/testnet/tx/cdad49de2e4f69fdb0afb74a72ab8ad6b048373993051f5a44c4bae79ab08520) | [5e1806a0...74c0](https://stellar.expert/explorer/testnet/tx/5e1806a0b22a89685e6eed09c62ed3695f352b8a8858cd1e771217aa40b474c0) |
| 4 | 2 SOL to BONK | WARN | [62eea619...f5bb](https://stellar.expert/explorer/testnet/tx/62eea61944694180717b33a8a710dbe08c3c3c980806690f0ad32f4eb942f5bb) | [62c26a27...6b72](https://stellar.expert/explorer/testnet/tx/62c26a2772641cb7fcef1b5c9b0359f4bda061593673b7f1bf57d1c280ec6b72) |
| 5 | 2000 SOL to BONK | BLOCK | [a971db35...681b](https://stellar.expert/explorer/testnet/tx/a971db351ba7a98d2d4a8dee5af730f47c684006c75b0bd1c67dea1cc1a3681b) | [98d60470...25f1](https://stellar.expert/explorer/testnet/tx/98d604706ee48277f70e68536fb3f9e499e433c16976aa51156a161efa4c25f1) |
| 6 | 1 SOL to BONK, second test agent | WARN | [421b9bd1...c924](https://stellar.expert/explorer/testnet/tx/421b9bd14aa7baa58ab855ca8b0b791684c207a1e8b366193ca9eb0bce47c924) | [d0437d34...6016](https://stellar.expert/explorer/testnet/tx/d0437d344916613577d58faa1ee63589f3499c86cfa02ec1ddc6b6f3caef6016) |
| 7 | 5 SOL to USDC | WARN | [5fa68e93...258d](https://stellar.expert/explorer/testnet/tx/5fa68e93fdb72624e0974b1e80c73b4481cdb0dbbf442e435b5ec4df0d22258d) | [6f5c783c...5aac](https://stellar.expert/explorer/testnet/tx/6f5c783cd9c80d810fa6e166ca299db942ee07b8aa7ded28068c6174adb95aac) |
| 8 | 2000 SOL to BONK | BLOCK | [3e1631a1...2164](https://stellar.expert/explorer/testnet/tx/3e1631a152fd6dfe7af5ff4aca15d7121c6d3843622b910e729604ccda362164) | [6e6bc6df...28b7](https://stellar.expert/explorer/testnet/tx/6e6bc6dfcfa62fc380cbe61c38eb9396863e76b1a90125838df26a6d694e28b7) |
| 9 | 1 SOL to USDC | WARN | [3771d8ca...87b1](https://stellar.expert/explorer/testnet/tx/3771d8ca77a5aa0f3048a3fc2d0f5a819b4c5e5a3cd8208087bcf7e2f68187b1) | [7b47da22...b8fd](https://stellar.expert/explorer/testnet/tx/7b47da229fd0cdd6baa1be6d8b387f0df00115086e025fd8f6fda237276fb8fd) |

Call 3 was a typo on my side: "5" is not a token. The client had already paid by the time the checker failed, so the error response got a receipt like any other answer. The gateway now rejects unknown tokens with a 400 before asking for payment. The full hashes are in [deployments/testnet.json](deployments/testnet.json), and the saved receipts are in [receipts/](receipts/).

![demo](demo/tollgate-demo.gif)

## How to run

Needs Node 22.12 or newer. Rust, the wasm32v1-none target and Stellar CLI 30 are only needed to rebuild or redeploy the contract.

    npm install
    npm test                 # 11 JS tests, offline
    cargo test               # 9 contract tests

Start the demo gateway against the deployed contract:

    npm run demo

That runs "scripts/demo.sh". It creates and funds three testnet identities with Friendbot the first time (tollgate-provider, tollgate-recorder, tollgate-agent), opens USDC trustlines, swaps a little XLM for testnet USDC, registers the provider if needed, and starts the gateway on http://localhost:8402. The demo page is at that address.

In another terminal, pay for calls:

    export AGENT_SECRET=$(stellar keys secret tollgate-agent)
    node bin/client.js check SOL BONK 2
    node bin/client.js check SOL BONK 2000

The client prints the payment tx, the receipt id and the record tx, and saves the receipt with the request and response to receipts/.

Verify one:

    node bin/verify.js receipts/<receipt id prefix>.json
    echo $?      # 0 = PAID, 1 = NOT PROVEN

To run your own gateway instead of the demo script, set TOLLGATE_CONTRACT, PROVIDER_ADDRESS and RECORDER_SECRET, plus optional PRICE (base units, default 10000), PORT (8402), RECEIPT_LOG and STELLAR_RPC_URL, then run "node bin/serve.js". No secret is stored in this repo.

## How it is put together

    contracts/receipts/   Soroban receipt contract (Rust) and tests
    src/gateway.js        402 flow, settlement, receipt recording, read endpoints
    src/receipt.js        hashes: request, response, receipt id, chain link
    src/chain.js          contract client over Stellar RPC
    bin/serve.js          starts the gateway
    bin/client.js         x402 client, saves receipts
    bin/verify.js         verifier
    web/                  static demo page with the in-browser verifier
    vendor/rukja/         the swap checker (see earlier work)
    deployments/          contract id and tx hashes from the testnet run

The gateway settles payments itself with the facilitator implementation in "@x402/stellar/exact/facilitator", using the recorder account to pay fees. The client is a standard x402 client ("@x402/fetch" with "@x402/stellar"), so any x402 client that echoes the 402 extensions can pay. The nonce travels in the "tollgate" extension of the 402 response. A payment that comes back without a nonce this gateway issued is refused.

Other endpoints: GET /v1/receipts/:id, GET /v1/providers/:address/receipts (the chain, with a check that it is intact), GET /v1/payments/:tx (which receipt a payment backs), GET /health.

## Limits

- The recorder key is trusted to record receipts. It cannot forge a payment, because the verifier checks the payment transaction, and it cannot change a stored receipt without breaking the chain. It could refuse to record one. A design where the client co-signs the receipt would remove that trust.
- If recording fails after settlement, the client still gets its answer, the response says the receipt is pending, and the details go to a pending log. Nothing retries automatically yet.
- Stored receipts have a TTL of about 30 days, extended on each write. Keeping them longer means extending TTLs.
- Testnet only.

## Earlier work

Two earlier projects of mine are reused here, both MIT licensed and both written before this hackathon:

- Pehchaan, a paid API for Concordium agents. Tollgate follows its server flow (402, verify, settle, serve, receipt), its x402 header handling, and the hash-chain idea from its local receipt log. Pehchaan's chain lived in a JSONL file; Tollgate's lives in a Soroban contract and is tied to the Stellar payment.
- Rukja, a Solana pre-swap risk check, copied into vendor/rukja with its license. It is the service behind the paid endpoint.

The Stellar contract, the settlement and recording flow, the receipt format, the verifier, the client glue and the demo page were written for this hackathon.

## License

MIT
