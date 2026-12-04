#!/bin/sh
# Deploy a merged commit on the production host, as root. Usage: deploy.sh <commit> [service ...]
# With no service names it builds and recreates core, worker and dashboard. Run it only when no job and no run is open
# (docs/operations.md "Jobs"). It: counts open jobs, keeps a code backup, syncs the code from a server-side `git archive`
# of the commit, builds the images (the ops image too, so migrations are current), runs the migrations (`ops prepare`),
# recreates the named services with --no-deps, and checks the core's readiness. It does NOT run the smoke check or the
# firewall check: run those after (see the end of this script's output).
# Needs: a git clone of the repository at $MKT_SRC (default /root/mkt-src) whose origin can be fetched,
# the stack at $MKT_HOME (default /opt/mkt/marketing), /opt/mkt/compose.env, and MKT_PROXY_NETWORK (default mkt_proxy).
set -eu
COMMIT=${1:?usage: deploy.sh <commit> [service ...]}
shift
SERVICES=${*:-core worker dashboard}
SRC=${MKT_SRC:-/root/mkt-src}
HOME_DIR=${MKT_HOME:-/opt/mkt/marketing}
export MKT_PROXY_NETWORK=${MKT_PROXY_NETWORK:-mkt_proxy}
C="docker compose --env-file /opt/mkt/compose.env -f infra/prod/compose.yaml -f infra/prod/compose.proxy-network.yaml"

cd "$HOME_DIR"
echo "== open jobs (must be 0)"
$C exec -T postgres psql -U postgres -d mkt -At -c "select count(*) from pgboss.job where state in ('created','retry','active')"
PREV=$(git -C "$SRC" rev-parse --short HEAD 2>/dev/null || echo previous)
[ -d "$HOME_DIR.prev-$PREV" ] || cp -a "$HOME_DIR" "$HOME_DIR.prev-$PREV"
echo "== code backup: $HOME_DIR.prev-$PREV"

git -C "$SRC" fetch -q origin
git -C "$SRC" checkout -q "$COMMIT"
NEW=$(mktemp -d)
git -C "$SRC" archive "$COMMIT" | tar -x -C "$NEW"
rsync -rc --delete "$NEW"/ "$HOME_DIR"/
rm -rf "$NEW"

cd "$HOME_DIR"
echo "== build"
for s in $SERVICES ops; do $C --profile ops build "$s"; done
echo "== migrations"
$C --profile ops run --rm ops prepare | tail -1
echo "== recreate: $SERVICES"
# shellcheck disable=SC2086
$C up -d --no-deps $SERVICES
sleep 25
curl -fsS http://127.0.0.1:4100/api/health/ready
echo
echo "DEPLOY-DONE $COMMIT. Next: node infra/prod/smoke.mjs <origin> and /opt/mkt/firewall/mkt-egress.sh check"
