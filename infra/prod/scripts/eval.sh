#!/bin/sh
# Run the recorded live evaluation of one or more agents against the deployed files, as root on the production host.
# Usage: eval.sh <agent> [agent ...]    e.g. eval.sh copywriter creative_director
# It refreshes the work volume `mkt-drill-work` from $MKT_HOME (the volume and NODE image are described in
# docs/operations.md "Restore drill"), then runs `npm run eval -- --agent <name>` in a node container on the data
# network and the worker's firewalled egress network. These are paid model calls (about US$0.10 to 0.25 an agent).
# The last line of each run is JSON with "event":"evaluation_done" and its runId; `release` needs a passing run.
# Secrets are read from /opt/mkt/secrets and passed to the container only through its environment.
set -eu
[ "$#" -ge 1 ] || { echo "usage: eval.sh <agent> [agent ...]" >&2; exit 2; }
HOME_DIR=${MKT_HOME:-/opt/mkt/marketing}
NODE=${MKT_NODE_IMAGE:-node:24.20.0@sha256:be23f54a88d34e8824c741b19b91064094f92c1c97b194144bfc8b50d67258e2}
docker volume create mkt-drill-work >/dev/null
docker run --rm -v "$HOME_DIR":/src:ro -v mkt-drill-work:/work -w /work "$NODE" \
  sh -c 'rm -rf /work/agents /work/apps /work/packages && cp -a /src/. /work && npm ci --ignore-scripts --no-audit --no-fund' \
  >/dev/null 2>&1 || { echo "preparing the work volume failed" >&2; exit 1; }
PGPASSWORD=$(sed -n 's/^POSTGRES_PASSWORD=//p' /opt/mkt/secrets/postgres.env)
KEY=$(sed -n 's/^ANTHROPIC_API_KEY=//p' /opt/mkt/secrets/worker.env)
for A in "$@"; do
  echo "=== eval $A"
  ID=$(docker create --network mkt_data -v mkt-drill-work:/work -w /work \
    -e ADMIN_DATABASE_URL="postgres://postgres:$PGPASSWORD@postgres:5432/mkt" -e ANTHROPIC_API_KEY="$KEY" \
    "$NODE" npm run eval -- --agent "$A")
  docker network connect mkt_worker_egress "$ID"
  docker start -a "$ID" 2>&1 | grep -E "PASS|FAIL|evaluation_done" | cut -c1-300 || true
  docker rm -f "$ID" >/dev/null
done
unset PGPASSWORD KEY
echo EVAL-DONE
