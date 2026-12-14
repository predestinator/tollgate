# AGENTS.md

Tollgate is an x402 pay-per-request gateway on Stellar testnet with on-chain receipts. The README explains what it does. This file is the short path to running it.

## How to run

    npm install
    npm test          # 11 JS tests, offline
    cargo test        # 9 contract tests, needs Rust
    npm run demo      # sets up testnet identities and starts the gateway on http://localhost:8402

"npm run demo" needs the Stellar CLI (https://developers.stellar.org/docs/tools/cli). It funds new testnet accounts with Friendbot and gets testnet USDC by swapping XLM.

Then, in a second terminal:

    export AGENT_SECRET=$(stellar keys secret tollgate-agent)
    node bin/client.js check SOL BONK 2
    node bin/verify.js receipts/<file>.json

The demo page with the in-browser verifier is at http://localhost:8402/. Saved receipts from the recorded testnet run are in receipts/, and "Load #N" on the page fills one in.

Without the Stellar CLI you can still check the saved receipts:

    node bin/verify.js receipts/a9b86e1bae1e.json

## Environment

| Variable | Used by | Meaning |
| --- | --- | --- |
| TOLLGATE_CONTRACT | serve, demo | receipt contract id, defaults to the testnet deployment in scripts/demo.sh |
| PROVIDER_ADDRESS | serve | provider account that gets paid and owns the receipt chain |
| RECORDER_SECRET | serve | secret key of the recorder registered for that provider |
| PRICE | serve | price per call in base units, default 10000 |
| PORT | serve | default 8402 |
| RECEIPT_LOG | serve | optional JSONL file of recorded receipts |
| STELLAR_RPC_URL | all | default https://soroban-testnet.stellar.org |
| AGENT_SECRET | client | secret key of the paying account |
| TOLLGATE_URL | client | gateway URL, default http://localhost:8402 |

No secrets are committed.

## Layout

- contracts/receipts: Soroban contract, soroban-sdk 30.0.0
- src: gateway, hashing, contract client
- bin: serve, client, verify
- web: static page; web/stellar-sdk.js is a browser bundle of @stellar/stellar-sdk
- vendor/rukja: swap checker from an earlier project
