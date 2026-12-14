#!/usr/bin/env node
import { createGateway, listen } from "../src/gateway.js";

const need = (k) => {
  if (!process.env[k]) {
    console.error("missing env " + k);
    process.exit(2);
  }
  return process.env[k];
};

const cfg = {
  contractId: need("TOLLGATE_CONTRACT"),
  provider: need("PROVIDER_ADDRESS"),
  recorderSecret: need("RECORDER_SECRET"),
  price: process.env.PRICE || "10000",
  receiptLog: process.env.RECEIPT_LOG || null,
  log: (m) => console.log(new Date().toISOString() + " " + m),
};
const port = Number(process.env.PORT || 8402);
await listen(await createGateway(cfg), port);
console.log("tollgate on http://localhost:" + port + " contract " + cfg.contractId);
