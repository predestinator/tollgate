#!/usr/bin/env bash
# Starts a Tollgate gateway on testnet against the deployed receipt contract.
# Creates and funds its own testnet identities the first time. Testnet only.
set -euo pipefail
cd "$(dirname "$0")/.."

NET=testnet
USDC=USDC:GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5
USDC_SAC=CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA
export TOLLGATE_CONTRACT=${TOLLGATE_CONTRACT:-CA2ST64BG7BWG7DD2YGEH3V4RZIQWW347XMKEKXUCOJSJ6T75VQNECW6}

command -v stellar >/dev/null || { echo "stellar CLI not found: https://developers.stellar.org/docs/tools/cli"; exit 1; }
[ -d node_modules ] || npm install

have_key() { stellar keys address "$1" >/dev/null 2>&1; }
for k in tollgate-provider tollgate-recorder tollgate-agent; do
  if ! have_key "$k"; then
    echo "creating $k"
    stellar keys generate "$k" --fund --network $NET >/dev/null 2>&1
  fi
done
PROVIDER=$(stellar keys address tollgate-provider)
RECORDER=$(stellar keys address tollgate-recorder)
AGENT=$(stellar keys address tollgate-agent)

usdc_balance() { stellar token balance --id "$USDC" --account "$1" --network $NET 2>/dev/null || echo none; }

for a in tollgate-provider tollgate-agent; do
  if [ "$(usdc_balance "$a")" = none ]; then
    echo "opening USDC trustline for $a"
    stellar tx new change-trust --source-account "$a" --line "$USDC" --network $NET >/dev/null 2>&1
  fi
done
bal=$(usdc_balance tollgate-agent)
if [ "$bal" = none ] || [ "${bal%%.*}" -lt 1000000 ]; then
  echo "buying testnet USDC for the agent"
  stellar tx new path-payment-strict-receive --source-account tollgate-agent --network $NET \
    --send-asset native --dest-asset "$USDC" --destination "$AGENT" \
    --dest-amount 50000000 --send-max 200000000 >/dev/null 2>&1
fi

registered=$(stellar contract invoke --id "$TOLLGATE_CONTRACT" --source tollgate-provider --network $NET --send=no \
     -- provider --provider "$PROVIDER" 2>/dev/null || echo null)
if [ "$registered" = null ] || [ -z "$registered" ]; then
  echo "registering provider $PROVIDER"
  stellar contract invoke --id "$TOLLGATE_CONTRACT" --source tollgate-provider --network $NET --send=yes \
    -- register --provider "$PROVIDER" --recorder "$RECORDER" --asset "$USDC_SAC" --pay_to "$PROVIDER" --price 10000 >/dev/null
fi

cat <<TXT

Gateway:  http://localhost:${PORT:-8402}
Contract: $TOLLGATE_CONTRACT
Provider: $PROVIDER
Agent:    $AGENT

Pay for a call from another terminal:
  export AGENT_SECRET=\$(stellar keys secret tollgate-agent)
  node bin/client.js check SOL BONK 2

TXT

export PROVIDER_ADDRESS=$PROVIDER
RECORDER_SECRET=$(stellar keys secret tollgate-recorder)
export RECORDER_SECRET
exec node bin/serve.js
