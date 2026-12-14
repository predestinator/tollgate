# DoraHacks BUIDL: Tollgate

Project name: Tollgate

One line: x402 pay-per-request API calls on Stellar, each with an on-chain receipt that proves which request was paid for and what answer came back.

## Description

Agents that pay per API call need more than a payment hash. A settlement transaction shows that USDC moved, but not which request it paid for or what the server answered. When a charge is disputed, refunded or audited, that link is missing.

Tollgate adds it. A client calls a paid endpoint and gets a 402 with x402 v2 "exact" terms on Stellar testnet and a one-time nonce. It signs a USDC transfer to the provider and retries. The gateway settles the payment, so the USDC goes straight from client to provider, runs the request, and then writes a receipt to a Soroban contract:

receipt_id = sha256("tollgate/v1" + payment tx + request hash + response hash + nonce)

Each provider's receipts form a hash chain, chain_hash = sha256(previous chain_hash + receipt_id). The contract computes the hashes, stores receipts in persistent storage, and refuses a second receipt for a payment it has already seen. It never holds funds.

The receipt can't ride inside the payment, because the Stellar x402 "exact" scheme only allows a single token transfer in the payment transaction. So the gateway records it in a second transaction right after settlement.

The verifier, as a CLI and in the demo page, reads the receipt from the contract and checks the saved request and response against the stored hashes, recomputes the receipt id, checks that the payment transaction paid the provider at least the price, and checks the chain link. Editing the response afterwards makes it fail.

The paid endpoint is a Solana pre-swap risk check that answers PASS, WARN or BLOCK.

## What runs on Stellar testnet

- Receipt contract: CA2ST64BG7BWG7DD2YGEH3V4RZIQWW347XMKEKXUCOJSJ6T75VQNECW6
- Deploy tx: e00277217a9b78342db9c6e16c2e45d15214dcced7aae2042c5f13d16a5b0e3e
- Example payment tx: 3e1631a152fd6dfe7af5ff4aca15d7121c6d3843622b910e729604ccda362164
- Example record tx: 6e6bc6dfcfa62fc380cbe61c38eb9396863e76b1a90125838df26a6d694e28b7
- All nine paid calls with full hashes: deployments/testnet.json

## Stack

Soroban (Rust, soroban-sdk 30), Node.js, @stellar/stellar-sdk, @x402/core, @x402/fetch, @x402/stellar (including its facilitator implementation, run inside the gateway), testnet USDC.

## Status and limits

Working on testnet: contract, gateway, client, verifier, demo page. 9 contract tests and 11 JS tests pass.

Known limits:
- The recorder key is trusted to write receipts. It cannot fake a payment, since the verifier checks the payment transaction, but it could skip recording one.
- If recording fails after payment, the answer is still returned and marked receipt pending. There is no automatic retry yet.
- Stored receipts have a 30 day TTL that is extended on writes.

## Earlier work

Pehchaan (x402 paid API with a local hash-chained receipt log, on Concordium) and Rukja (Solana swap checker) are earlier projects by the same author. The Stellar contract, receipt format, settlement and recording flow, verifier and demo page were written during this hackathon.

## Links

- Code: this repository
- Demo: demo/tollgate-demo.gif, demo/tollgate-demo.mp4
