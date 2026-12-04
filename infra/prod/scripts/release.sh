#!/bin/sh
# Release an agent version that passed its evaluation, as root on the production host.
# Usage: release.sh <agent> <owner email>
# Releasing is the platform owner's decision (AI-3): run it only on the owner's word. The released version is the
# `version` in agents/<agent>/definition.json; the command refuses a file set with no passing evaluation run.
set -eu
AGENT=${1:?usage: release.sh <agent> <owner email>}
OWNER=${2:?usage: release.sh <agent> <owner email>}
cd "${MKT_HOME:-/opt/mkt/marketing}"
export MKT_PROXY_NETWORK=${MKT_PROXY_NETWORK:-mkt_proxy}
docker compose --env-file /opt/mkt/compose.env -f infra/prod/compose.yaml -f infra/prod/compose.proxy-network.yaml \
  --profile ops run --rm ops release --agent "$AGENT" --by "$OWNER" | tail -1
