# Operations

How the product is deployed, reached and checked (plan `docs/plans/2026-11-17-m7-ship.md`, Task 7). Commands run as root on the host named in each section. No server address appears here: the owner's private notes hold them (`<prod-host>`, `<dev-server>`).

Files this runbook uses:

| File | What it is |
|---|---|
| `infra/prod/compose.yaml` | The stack: postgres, core, worker, dashboard, and the one-shot `ops` (profile `ops`) |
| `infra/prod/compose.proxy-network.yaml` | Only for a proxy that runs in Docker: adds core and dashboard to its network |
| `infra/prod/secrets.example/*.env.example` | One placeholder file per env file under `/opt/mkt/secrets/` |
| `infra/prod/proxy/marketing.caddy` | The proxy site, a template (Caddy) |
| `infra/prod/proxy/cloudflare-ips.txt` | Cloudflare's address ranges, dated: the only peers the proxy believes |
| `infra/prod/smoke.mjs` | The smoke check of a deployed origin |
| `infra/prod/scripts/deploy.sh`, `eval.sh`, `release.sh` | The routine update, the live agent evaluation and the agent release, run as root on the production host (see "Routine scripts") |
| `infra/prod/firewall/mkt-egress.sh`, `mkt-egress.service` | The egress firewall (the worker's and the backup upload's bridges) and the unit that installs it before Docker starts |
| `infra/prod/backup/backup.sh`, `restore.sh`, `offsite.sh` | The daily encrypted backup and its restore (the `backup` service), and the off-server copy (the `offsite` service); both services use the ops image |
| `infra/prod/backup/mkt-backup.service`, `.timer`, `mkt-backup-alert.service` | The host units: the daily run at 02:30 IST and the alert on its failure |

## Hosts

### Rehearsal host (staging)

Facts gathered read-only on 2026-11-18. This is the staging host, where the work is rehearsed; it is **not** the production host, and these figures are not the production figures for test 41 (spec section 17 is unchanged until the production host is inspected).

| Fact | Value |
|---|---|
| Processors | 4 (`nproc`) |
| Memory | 15 GiB total, about 13 GiB available (`free -h`) |
| Swap | 4 GiB swap file, unused |
| Free disk | 149 GB free of 193 GB on `/` (23 % used) |
| Load | 0.10, 0.26, 0.45 (1, 5, 15 minutes) |
| Docker | Engine 29.9.3 (client and server) |
| Compose | v5.7.1 (the plugin) |
| Proxy | Caddy 2.10.2 (`caddy:2.10-alpine`), in Docker: container `caddy`, compose project in `/opt/stack/caddy`, publishing 80 and 443 on every address, on the external Docker network `web` |
| Proxy configuration | `/opt/stack/caddy/Caddyfile` (global options and snippets) imports `/opt/stack/caddy/sites/*.caddy`, one file per site; the admin endpoint is off (`admin off`), so a change is applied by restarting the container, not by `caddy reload` |
| Client address | Global `trusted_proxies static` with Cloudflare's ranges (identical to `cloudflare-ips.txt` of 2026-11-18) and `client_ip_headers CF-Connecting-IP X-Forwarded-For` |
| TLS | Cloudflare in front (proxied). Caddy issues nothing (`auto_https disable_certs`): each site uses a Cloudflare origin certificate from `/etc/gvcc-certs` (one `.pem` per name, one key) through the `(stg)` snippet |
| Firewall | `ufw` allows SSH, and 80 and 443 from Cloudflare's ranges only; the `DOCKER-USER` chain sends 80 and 443 arriving on the public interface to a Cloudflare-only chain |
| Other tenants | Four other projects' staging, a shared Postgres 16, a MongoDB, the marketing staging deployment of 2026-11-12 (`/opt/stack/marketing-stg`, outside this repository) and the development tooling (`/opt/mkt-dev`) |
| n8n | **Not present** on this host |

### Production host

The owner's dedicated server PROD-C (A1), shared with n8n only. Facts gathered read-only on 2026-11-19, after the deployment, with the commands above:

| Fact | Value |
|---|---|
| System | Ubuntu 24.04.5 LTS, built by the owner's infrastructure project |
| Processors | 4 (`nproc`) |
| Memory | 15 GiB total, about 13 GiB available with the product and n8n running (`free -h`) |
| Swap | 4 GiB swap file, `vm.swappiness` 10, unused |
| Free disk | 180 GB free of 193 GB on `/` (7 % used) |
| Load | about 0.0 at rest |
| Docker | Engine 29.10.0, Compose 5.8.0. `daemon.json` binds published ports to `127.0.0.1` by default and keeps containers running across daemon restarts |
| Proxy | Caddy 2.10 (`caddy:2.10-alpine`) in Docker, compose project in `/opt/stack/caddy`, on the networks `web` and `mkt_proxy` (case 2 above), `admin off`. The marketing site is `/opt/stack/caddy/sites/60-marketing.caddy` |
| TLS | Cloudflare in front, Full (strict). Caddy issues nothing: `import cf gvcc.in` loads the Cloudflare origin certificate in `/etc/gvcc-certs`, which covers `*.gvcc.in` and `*.sarathi.gvcc.in`. The public name goes through a Worker relay ("The public name and its relay", below) |
| Firewall | `ufw`: SSH, and 80 and 443 from Cloudflare's ranges only, with the matching `DOCKER-USER` chain; the product's egress chains (below) come first in `DOCKER-USER` |
| n8n | n8n 2.36.8 in Docker (`/opt/stack/n8n`), no processor or memory limit, about 0.5 GiB in use; its database is on the owner's separate Postgres cluster, reached over a private network |
| Product | Its own Postgres container (owner decision 2026-11-19: not the shared cluster), core, worker and dashboard, within the compose limits (2 processor cores and 4 GB together) |

Test 41 ran on this server on 2026-11-19 with spec section 17's figures unchanged (`docs/acceptance/2026-11-19-test-41.md`).

## How the proxy reaches the app

The core and the dashboard publish `127.0.0.1:4100` and `127.0.0.1:3100` only (`compose.yaml`). Two cases:

1. **Caddy on the host** (a package or binary run by systemd). It reaches those ports directly. Render the site with `__MKT_CORE__ = 127.0.0.1:4100` and `__MKT_DASHBOARD__ = 127.0.0.1:3100`. Nothing else changes. This is the recommended production setup.
2. **Caddy in Docker** (as on staging). A container cannot reach the host's `127.0.0.1`. Give the proxy and this stack a Docker network of their own, shared with nothing else, and start the stack with the override, which adds the core and the dashboard (only) to it under the names `mkt-core` and `mkt-dashboard`:

   ```sh
   docker network create mkt_proxy
   docker network connect mkt_proxy caddy     # a change to the proxy: the owner approves it first
   export MKT_PROXY_NETWORK=mkt_proxy
   docker compose --env-file /opt/mkt/compose.env -f infra/prod/compose.yaml -f infra/prod/compose.proxy-network.yaml up -d
   ```

   Render the site with `__MKT_CORE__ = mkt-core:4000` and `__MKT_DASHBOARD__ = mkt-dashboard:3000`. Every later `up`, `restart` or `down` must name both files. `docker network connect` does not survive a re-creation of the proxy container: add the network to the proxy's own compose file too (again with the owner's approval).

   Why a network of its own: every container on that network reaches the core directly, around the proxy, and `TRUST_PROXY=1` is only a count of hops, so the core believes one forwarded address from whoever connects. Any container on the network can therefore send a forged `X-Forwarded-For` straight to the core and get around the invite and sign-in limiters. Joining the proxy's existing shared network instead (on staging, `web`, which other projects' containers are on) is an exception only the owner can approve, knowing that risk.

## Proxy site

The rules (plan decisions 1 and 2; the proxy preconditions of milestones 2b, 2c, 4 and 6 in `docs/progress.md`) are written in the template's header. In short: `/api/` to the core, everything else to the dashboard; path, query string, Host, `Authorization`, the `X-Mkt-*` headers, the raw body and DELETE bodies unchanged; bodies up to 1 MiB, except three upload paths (`POST /api/v1/brands/<id>/onboarding/documents`, `POST /api/v1/brands/<id>/photos` and `POST /api/v1/brands/<id>/content/<item>/own-media`, exactly those paths), which take up to 101 MiB; HSTS and COOP added; `X-Forwarded-For` replaced (never appended) with the client's address, which is believed from `CF-Connecting-IP` only when the request comes from a Cloudflare address.

### Global options

A site file cannot set them; the Caddyfile's global block must contain (every range in `cloudflare-ips.txt`):

```caddyfile
{
	servers {
		trusted_proxies static 173.245.48.0/20 103.21.244.0/22 ... 2c0f:f248::/32
		client_ip_headers CF-Connecting-IP
	}
}
```

Staging's block already has the same ranges, with `X-Forwarded-For` as a second client-address header. Cloudflare always sends `CF-Connecting-IP`, so that makes no difference there; production should name `CF-Connecting-IP` only.

### Render, test, reload

```sh
cd /opt/mkt/marketing    # the repository checkout the stack is built from
sed -e 's/__MKT_HOST__/marketing.sarathi.gvcc.in/' \
    -e 's|__MKT_TLS__|tls /etc/caddy/certs/marketing.pem /etc/caddy/certs/marketing.key|' \
    -e 's/__MKT_CORE__/127.0.0.1:4100/' \
    -e 's/__MKT_DASHBOARD__/127.0.0.1:3100/' \
    infra/prod/proxy/marketing.caddy > /etc/caddy/sites/60-marketing.caddy
grep -c '__MKT_' /etc/caddy/sites/60-marketing.caddy    # must print 0
caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
systemctl reload caddy
```

`__MKT_TLS__` is one line as the host issues certificates: a `tls <cert> <key>` line for a Cloudflare origin certificate, `import stg <name>` on staging, or empty for Caddy's automatic HTTPS. With Caddy in Docker the site goes into its sites folder, the check is `docker exec caddy caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile`, and with `admin off` the change is applied by restarting the proxy container, which briefly interrupts every site it serves: agree the moment with the owner first.

**Caddy in Docker (as on staging): the same steps with the container's paths.** The sites folder is the one mounted into the container (`<caddy-dir>/sites` on the host), the certificates are under the container's `/etc/caddy/certs` or wherever its compose file mounts them, and the check and the reload go through the container. A container cannot reach the host's `127.0.0.1`, so the core and the dashboard are the names on the proxy's own network (case 2 above), not `127.0.0.1:4100`:

```sh
cd /opt/mkt/marketing
sed -e 's/__MKT_HOST__/<host>/' \
    -e 's|__MKT_TLS__|import stg <name>|' \
    -e 's/__MKT_CORE__/mkt-core:4000/' \
    -e 's/__MKT_DASHBOARD__/mkt-dashboard:3000/' \
    infra/prod/proxy/marketing.caddy > <caddy-dir>/sites/60-marketing.caddy
grep -c '__MKT_' <caddy-dir>/sites/60-marketing.caddy    # must print 0
docker exec <caddy-container> caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
docker restart <caddy-container>    # with `admin off`; this interrupts every site the proxy serves: agree the moment first
```

Run `validate` before the restart, always: a site that does not validate would stop the proxy from coming back, and every site on it with it. The smoke check (below) needs no change for this layout: the proxy publishes 443 on the host, so `--direct https://127.0.0.1:443` reaches it, and `docker run --network host` works as written.

**Staging: the certificate comes first.** The proxy there issues no certificates itself (`auto_https disable_certs`) and the `import stg <name>` snippet loads `<name>.pem` and `<name>.key` from its certificates folder. `validate` fails, inside the running proxy, while they are missing, and a restart with the site in place would then take every staging site down. So, before copying the site in: make a certificate signing request for the name with the staging key, `openssl req -new -key <certs>/staging.key -subj "/CN=<name>" -addext "subjectAltName=DNS:<name>" -out <name>.csr`; in Cloudflare (SSL/TLS, Origin Server, Create Certificate) choose "use my private key" and paste the request; save the certificate it returns as `<certs>/<name>.pem`, and link or copy the key as `<certs>/<name>.key`. One host per certificate: the existing ones are not wildcards. On production a `tls <cert> <key>` line with the origin certificate is used instead, or Caddy's automatic HTTPS.

The proxy's body limit is 1 MiB for every request except three uploads (the document upload, the photo upload and the owner's own picture or video for a post), which get 101 MiB through two named matchers in the template (`@largeUpload` and its `not`), so exactly one `request_body` applies to each request. The photo upload was added to the large paths with the own-media work: a finished picture of up to 3 MB is over the 1 MiB cap the other paths get. The worker's checkpoints (up to 8 MB) never pass the proxy: in production the worker reaches the core directly (`CORE_URL http://core:4000` in `infra/prod/compose.yaml`). Only browser uploads do, and the core itself refuses a document above its own limit by type (100 MB for a PDF, 5 MB for an image). Deploy the new site file with the usual validate and restart before the first upload of a large PDF.

`infra/prod/test/proxy.test.mjs` renders the template, has the same Caddy validate it, and runs the smoke script and the header, body and address rules through it.

### Cloudflare ranges

Cloudflare changes its ranges rarely and announces it. To refresh: fetch `https://www.cloudflare.com/ips-v4` and `https://www.cloudflare.com/ips-v6`, replace the lists in `cloudflare-ips.txt`, update its date, copy every range into the global `trusted_proxies`, validate and reload. A Cloudflare address missing from the list makes requests from it look like Cloudflare's own address (one shared limiter bucket), never like a forged one.

### The public name and its relay (production, 2026-11-19)

`marketing.sarathi.gvcc.in` is two levels below the zone `gvcc.in`. Cloudflare's free certificate covers one level only (`*.gvcc.in`), and the owner chose not to pay for Advanced Certificate Manager for now. So, as for staging (`stg-marketing-relay`):

| Piece | What it is |
|---|---|
| Worker `marketing-relay` (Cloudflare, Workers & Pages) | Custom domain `marketing.sarathi.gvcc.in`, which gets its own free certificate. Code: `infra/prod/proxy/marketing-relay.js`, pasted in the dashboard editor. It forwards every request unchanged to the origin name and adds `X-Gvcc-Relay: marketing`. Its `workers.dev` address is off |
| DNS `marketing-sarathi.gvcc.in` (A, proxied) | The origin name, covered by the free `*.gvcc.in` certificate |
| Proxy site | Rendered from `marketing.caddy` with `__MKT_HOST__` = `marketing-sarathi.gvcc.in`, then three additions by hand: `@direct not header X-Gvcc-Relay marketing` with `redir @direct https://marketing.sarathi.gvcc.in{uri} 302` after the TLS line, and `header_up Host marketing.sarathi.gvcc.in` and `header_up X-Forwarded-Host marketing.sarathi.gvcc.in` in both `reverse_proxy` blocks. The rendered copy is kept at `/opt/mkt/proxy/60-marketing.relay.caddy` |

`PUBLIC_ORIGIN` stays `https://marketing.sarathi.gvcc.in`. The relay is a same-zone subrequest, so Cloudflare still sends the visitor's own address in `CF-Connecting-IP`. Checked on 2026-11-19: four sign-ins from one address were limited at the fourth (429) while a fifth from another address in the same 10 seconds was not (401). The smoke check runs against the public name without `--direct` (the forged-address checks need the origin's own site name). If the owner later buys Advanced Certificate Manager, remove the Worker's custom domain, point an A record for the public name at the origin, and render the site from the template unchanged.

## First deployment

On the production host, as root, from a checkout of the release (`/opt/mkt/marketing`). Every later deployment repeats steps 2 to 4 in the same order: migrations, then the queue, then core, worker and dashboard, with the core and the worker always together. The firewall from step 4 is already in place by then. Every deployment, the first and every later one, ends with step 11, the firewall check. Every compose command names `--env-file /opt/mkt/compose.env` (step 1).

1. **Folders and secrets.** Every value is generated on the host with `openssl rand` and goes only into these files, never onto a command line that is logged, into the repository or an image:

   ```sh
   install -d -m 0700 -o root -g root /opt/mkt /opt/mkt/secrets
   cd /opt/mkt/marketing
   for f in postgres roles core worker dashboard backup offsite; do
     install -m 0600 -o root -g root infra/prod/secrets.example/$f.env.example /opt/mkt/secrets/$f.env
   done
   install -m 0600 -o root -g root infra/prod/compose.env.example /opt/mkt/compose.env
   ```

   `/opt/mkt/compose.env` holds no secret; its defaults are right unless "Egress firewall", "Settings" below says otherwise.

   Then edit each file and replace every `CHANGE_ME` with its own `openssl rand -hex 32` (hex keeps database URLs valid): the superuser password (twice in `postgres.env`), the four role passwords (`roles.env`, and the same four in the URLs of `core.env` and `worker.env`), and `AUTH_SECRET`, `WORKER_SECRET` (the same in `core.env` and `worker.env`), `ATTEMPT_TOKEN_SECRET` and `TRIGGER_SECRET`. `ANTHROPIC_API_KEY` is the provider's key (A3). `backup.env` and `offsite.env` stay as installed for now (blank values, no `CHANGE_ME`): the owner's age public key and the bucket come later ("Backups" below), and nothing else needs them. Check: `ls -l /opt/mkt/secrets` shows `-rw------- root root` for every file, and `grep -l '^[^#]*CHANGE_ME' /opt/mkt/secrets/*.env` prints nothing (the header comments of the examples name the word, so only lines that are not comments count; the core and the worker refuse to start otherwise). Leave `MKT_SECRETS` unset: it exists only for the tests, and unset the stack reads `/opt/mkt/secrets`.

2. **Build**, the `ops` image included (without `--profile ops` it is not rebuilt, and step 3 would run the old migrations). One image at a time on a shared host:

   ```sh
   for s in core worker dashboard ops backup offsite; do docker compose --env-file /opt/mkt/compose.env -f infra/prod/compose.yaml --profile ops build "$s"; done
   ```

3. **Prepare** the database (migrations, run-time role passwords, the queue): `docker compose --env-file /opt/mkt/compose.env -f infra/prod/compose.yaml --profile ops run --rm ops prepare`. Its last line is JSON with `"event":"prepared"`.

4. **Egress firewall** (the worker's and the backup upload's), installed before the stack first starts (below). Then **start**: `docker compose --env-file /opt/mkt/compose.env -f infra/prod/compose.yaml up -d` (add `-f infra/prod/compose.proxy-network.yaml` in case 2 above). Then `docker compose --env-file /opt/mkt/compose.env -f infra/prod/compose.yaml ps` shows postgres, core, worker and dashboard healthy, `curl -fsS http://127.0.0.1:4100/api/health/ready` answers `{"status":"ok"}`, and `/opt/mkt/firewall/mkt-egress.sh check` prints `mkt-egress: ok`. At the first deployment it also prints `mkt-egress: mkt_backup_egress does not exist yet (the rules are in place for when it does)`: that is expected, because the offsite service creates that network the first time it runs. Run `check` again after the offsite probes in "Check" below, so the bridge-name and IPv6 checks run for it as well.

5. **Dashboard file permissions.** After the first start, `docker compose --env-file /opt/mkt/compose.env -f infra/prod/compose.yaml logs dashboard | grep -i eacces` must print nothing: an `EACCES` on `.next` means the image's cache folder is not writable by the `node` user.

6. **Worker egress check** from inside the worker (below, "Check").

7. **Proxy site** (above): render, validate, reload.

8. **Model prices and a first exchange rate**, before the first real model call (until then every call succeeds uncosted and is listed for reconciliation). As the database superuser, with the owner's figures (micro-dollars per million tokens; the rate in micro-rupees per dollar, e.g. 83500000 for 83.5):

   ```sh
   docker compose --env-file /opt/mkt/compose.env -f infra/prod/compose.yaml exec -T postgres psql -U postgres -d mkt -v ON_ERROR_STOP=1 <<'SQL'
   insert into app.model_price (model, effective_from, input_micros, output_micros, cache_read_micros, cache_write_micros, source)
   values ('<model>', current_date, <input>, <output>, <cache_read>, <cache_write>, 'owner');
   select app.record_fx_rate(current_date, <rate_micros>, 'owner');
   SQL
   ```

9. **Bootstrap**, run by the owner (A9) with the superuser's address in the environment only, never on the command line. The temporary password is printed once, to the owner's terminal:

   ```sh
   # The superuser's address is already on the host, in postgres.env (step 1 generated its password): read it from there,
   # so it is never typed, printed or put on a command line.
   export BOOTSTRAP_DATABASE_URL="$(sed -n 's/^ADMIN_DATABASE_URL=//p' /opt/mkt/secrets/postgres.env)"
   docker compose --env-file /opt/mkt/compose.env -f infra/prod/compose.yaml exec -T -e BOOTSTRAP_DATABASE_URL core \
     node apps/core/src/bootstrap.ts --owner-email <owner's email>
   unset BOOTSTRAP_DATABASE_URL
   ```

10. **Smoke check** (below). Every check passes.

11. **Firewall check, the last step of every deployment** (the first and every later one): `/opt/mkt/firewall/mkt-egress.sh check` prints `mkt-egress: ok` (the `mkt_backup_egress does not exist yet` line may precede it only until the offsite service has run once). A deployment is not finished until it does.

## Egress firewall

The stack has two ways out, each an ordinary bridge with a fixed name, a fixed subnet and no IPv6:

| Network | Used by | Bridge | Subnet | Chains |
| --- | --- | --- | --- | --- |
| `mkt_worker_egress` | the worker, for the model provider (ruling R9) | `mkt-egress0` | `10.247.73.0/24` | `MKT-EGRESS-A`/`-B` |
| `mkt_backup_egress` | the `offsite` service, for the off-server backup copy | `mkt-bkegress0` | `10.247.75.0/24` | `MKT-BKEGRESS-A`/`-B` |

`infra/prod/firewall/mkt-egress.sh` applies the same rules to each bridge, in that bridge's own chain. It limits traffic from the bridge to:

- replies to connections already made;
- DNS (UDP and TCP 53) to the host's resolvers only. These come first, because cloud resolvers often sit in 10/8 or 169.254/16;
- then it drops every private, shared, loopback, link-local, multicast and reserved range, and the host's own addresses (`DOCKER-USER`, plus a DROP in `INPUT` for the host's services);
- then it allows TCP 443 and drops everything else.

**Backup upload: owner decision (2026-11-18, ruling R19).** The owner decided the backup upload gets the same limit as the worker: DNS to the host's resolvers, no host or private and special ranges, TCP 443 to public addresses, everything else dropped, failing closed on its own. Each bridge is installed separately, with its own fallback: one failing never leaves the other unprotected, and `install` then exits 1.

**Owner-approved deviation from plan decision 3 (ruling R15, 2026-11-18).** Plan decision 3 says the worker reaches "the model provider only". This firewall enforces TCP 443 to any public address, which is wider. The owner approved that; it does not try to follow the provider's address ranges. A provider-only rule (for example an egress proxy with a host allow-list) would be a later change.

### Settings: `/opt/mkt/compose.env`

One root-owned file, copied from `infra/prod/compose.env.example` at installation (step 1 of "First deployment"), holds the settings that compose and the firewall must agree on. Every compose command reads it through `--env-file /opt/mkt/compose.env`, and the firewall unit reads it through `EnvironmentFile=`. A POSIX shell can source it too. All three readers accept it only in this form:

- one `KEY=value` per line;
- comments on their own lines only (systemd would keep a trailing comment as part of the value);
- double quotes around a value that contains spaces.

The example sets the defaults, and `infra/prod/test/compose.test.mjs` checks that they equal those in `compose.yaml` and `mkt-egress.sh`:

```sh
# The worker's egress bridge, at most 15 characters.
MKT_EGRESS_BRIDGE=mkt-egress0
# The egress subnet. Change it only if this range is already used on the host or its network.
MKT_EGRESS_SUBNET=10.247.73.0/24
# The backup upload's egress bridge (the offsite service), at most 15 characters, firewalled like the worker's.
MKT_BACKUP_EGRESS_BRIDGE=mkt-bkegress0
# Its subnet. Change it only if this range is already used on the host or its network.
MKT_BACKUP_EGRESS_SUBNET=10.247.75.0/24
# The host's upstream DNS resolvers, space-separated, when they cannot be read from resolv.conf at boot:
# MKT_EGRESS_DNS="<resolver> <resolver>"
```

If compose and the firewall disagree on a bridge name, `mkt-egress.sh check` says so.

**Resolvers.** Without `MKT_EGRESS_DNS`, the script reads the IPv4 nameservers in `/run/systemd/resolve/resolv.conf`, or in `/etc/resolv.conf` if that file is missing. It leaves out loopback: `127.0.0.53` is a stub a container cannot use. At boot the unit runs after the network is online and after `systemd-resolved`, and the script waits up to 60 seconds (`MKT_EGRESS_DNS_WAIT`) for a resolver to appear.

If none appears, install **fails closed** and exits 1, and `systemctl status mkt-egress` shows why. Docker still starts, so other projects on the host are not affected. For each bridge:

- If a chain is already in place, it is left exactly as it is.
- Otherwise a chain with no DNS rule is installed: everything but TCP 443 to public addresses is dropped, and since the worker (or the backup upload) cannot resolve names, it reaches nothing until this is fixed.

If an install fails for any other reason before a bridge points at a complete chain, and nothing else covers that bridge, the script drops everything from it until an install succeeds. The other bridge is still installed.

Set `MKT_EGRESS_DNS` in `compose.env` on a host whose resolvers cannot be read that way, or whose resolvers are fixed by hand. Run `systemctl restart mkt-egress.service` whenever they change.

### Install

The rules are keyed on the bridges' names, not on their subnets, so they can be in place before the networks exist. A systemd unit installs them at every boot **before Docker starts**, so neither the worker nor the backup upload ever runs unrestricted: Docker restarts the containers as soon as it starts, and it keeps what is in `DOCKER-USER`. On the production host, before the first `up -d`:

```sh
install -d -m 0755 /opt/mkt/firewall
install -m 0755 infra/prod/firewall/mkt-egress.sh /opt/mkt/firewall/mkt-egress.sh
install -m 0644 infra/prod/firewall/mkt-egress.service /etc/systemd/system/mkt-egress.service
systemctl daemon-reload
systemctl enable --now mkt-egress.service
```

A re-run (a restart of the unit, or a new release of the script) builds each bridge's new rules in its second chain (`MKT-EGRESS-A` and `MKT-EGRESS-B` alternate, and `MKT-BKEGRESS-A` and `-B`), points the bridge at it, and only then removes the old chain. A bridge is never left without rules. On a host where an earlier release of the script covered the worker's bridge only, a restart of the unit (`systemctl restart mkt-egress.service`, after installing the new script and unit as above) adds the backup bridge; run it before the next `up -d`.

On a host that ran a release before the backup bridge was fixed, the network `mkt_backup_egress` may already exist with a random bridge name and subnet, and `check` then says `mkt_backup_egress is not on bridge mkt-bkegress0`. Run `docker network rm mkt_backup_egress` while no offsite run is active (it has no containers between runs; the nightly timer is at 21:00 UTC), then `check` again after the next offsite run, which creates it afresh.

The script refuses loudly if Docker is set to its own nftables firewall backend (`"firewall-backend": "nftables"` in `/etc/docker/daemon.json`; `docker info` shows it as `FirewallBackend`), because then there is no `DOCKER-USER` chain and the rules would not apply. Stop and ask in that case. The `iptables` here is whichever variant the host's Docker uses (legacy or nft). `infra/prod/test/firewall.test.mjs` checks the rule order, the swap, the refusal without a resolver, each bridge failing closed on its own, and `check` for both bridges.

A test stack (`infra/prod/test/stack.test.mjs`, project `mkt-m7test`, and `backup.test.mjs`) uses its own bridges (`mkt-m7t-egress0`, `mkt-m7t-bkegr0`) and subnets (`10.247.74.0/24`, `10.247.76.0/24`), so it can run on a host beside `mkt`; it also publishes the core and the dashboard on `4110` and `3110` (`MKT_CORE_PORT` and `MKT_DASHBOARD_PORT`; the defaults are `4100` and `3100`), so they do not clash with a running `mkt`. It installs no firewall. A hand-run rehearsal should do the same, setting `MKT_EGRESS_BRIDGE`, `MKT_EGRESS_SUBNET`, `MKT_BACKUP_EGRESS_BRIDGE`, `MKT_BACKUP_EGRESS_SUBNET`, `MKT_CORE_PORT` and `MKT_DASHBOARD_PORT` to unused values in its own shell (not a port a browser refuses, such as 4190).

### Check

After `up -d`, run each command below:

```sh
/opt/mkt/firewall/mkt-egress.sh check   # mkt-egress: ok (mkt-egress0 MKT-EGRESS-A, mkt-bkegress0 MKT-BKEGRESS-A), A or B: both bridges' rules, backend, bridge names, IPv6 off
W='docker compose --env-file /opt/mkt/compose.env -f infra/prod/compose.yaml exec -T worker node -e'
$W "fetch('https://api.anthropic.com/').then(r=>console.log('443 ok',r.status),e=>console.log('443 blocked',e.cause?.code))"   # 443 ok
$W "fetch('http://example.com/').then(r=>console.log('80 open',r.status),e=>console.log('80 blocked',e.cause?.code))"           # 80 blocked
HOST_IP=$(hostname -I | cut -d' ' -f1)
$W "fetch('https://$HOST_IP/',{signal:AbortSignal.timeout(5000)}).then(r=>console.log('host open'),e=>console.log('host blocked'))"  # host blocked
# The backup upload's bridge, from a one-off offsite container (it runs only once a day otherwise):
O='docker compose --env-file /opt/mkt/compose.env -f infra/prod/compose.yaml --profile ops run --rm -T --entrypoint node offsite -e'
$O "fetch('https://www.cloudflare.com/').then(r=>console.log('443 ok',r.status),e=>console.log('443 blocked',e.cause?.code))"  # 443 ok
$O "fetch('http://example.com/').then(r=>console.log('80 open',r.status),e=>console.log('80 blocked',e.cause?.code))"         # 80 blocked
```

## Smoke check

`node infra/prod/smoke.mjs <origin>` checks: `/api/health/ready` and `/api/health/worker` answer 200; `/` answers 200 with the app's security headers and the proxy's HSTS and COOP; `/api/v1/session` without a cookie answers 401; a trigger with a query string is refused by the core (`trigger_refused`; skipped, so exit 2, without `--trigger-secret-file`, because without the secret a dropped query string cannot be told from a kept one); a DELETE body reaches the core; a 900 kB checkpoint body is not refused by the proxy; a 2 MiB POST to a documents upload path, with no session, is not refused by the proxy (a 413 fails it; the core's 401 or 403 passes it); and, sent to the origin server directly (not through Cloudflare) with forged `CF-Connecting-IP` and `X-Forwarded-For`, both the invite limiter and the sign-in limiter limit by the real address. One line per check; exit 0 when all pass, 1 when one fails, 2 when some were skipped. It prints statuses and error codes only. Its options are in the script's header.

From anywhere, through Cloudflare (the forged-address checks are skipped, exit 2):

```sh
node infra/prod/smoke.mjs https://marketing.sarathi.gvcc.in
```

On the host, the full run. `--direct` reaches the proxy on the host itself, around Cloudflare; the trigger secret proves a correctly signed call passes unchanged. Node runs in the core's image, so the host needs none. **On production, leave out `--direct`** (keep `--trigger-secret-file`): since the relay (2026-11-19, "The public name and its relay") the origin redirects a request without the relay's header to the public name, so the two forged-address checks fail with `--direct` (an invite look-up "answered 200") instead of testing the limiters. Without it they are skipped and the run ends 8 passed, 2 skipped, exit 2. The limiters were checked through the relay on 2026-11-19.

```sh
cd /opt/mkt/marketing
(umask 077 && sed -n 's/^TRIGGER_SECRET=//p' /opt/mkt/secrets/core.env > /root/.mkt-smoke-trigger)
docker run --rm --network host --user 0 --entrypoint node \
  -v "$PWD/infra/prod/smoke.mjs:/tmp/smoke.mjs:ro" -v /root/.mkt-smoke-trigger:/tmp/trigger:ro \
  mkt-core /tmp/smoke.mjs https://marketing.sarathi.gvcc.in \
  --direct https://127.0.0.1:443 --trigger-secret-file /tmp/trigger
rm -f /root/.mkt-smoke-trigger
```

`--user 0`: the image runs as `node`, which cannot read the root-only secret file.

Side effects, all expected: invite look-ups from the host's own address are locked for 15 minutes, so a second run within 15 minutes fails `forged-invite` as "already locked" (by design: it could prove nothing; likewise `forged-sign-in` within 10 seconds); a few failed sign-ins for made-up `@example.invalid` addresses and one `trigger.received` entry for workflow `smoke-check` appear in the audit log. `/api/health/worker` answers 503 until the worker has stamped its first heartbeat (it does so at start) and whenever it has been silent for 15 minutes.

## Routine scripts

Three scripts in `infra/prod/scripts/` hold the steps that were run by hand for milestones 12 and 13. They read no secret from the command line and contain no address. Each takes its folders from the environment with the usual defaults (`MKT_HOME` = `/opt/mkt/marketing`, `MKT_SRC` = `/root/mkt-src`, `MKT_PROXY_NETWORK` = `mkt_proxy`). Copy the repository's `infra/prod/scripts/` to the host with the release, or run them from `/opt/mkt/marketing/infra/prod/scripts/` after a deploy.

- `deploy.sh <commit> [service ...]`: with no open job or run (see "Jobs"), counts open jobs, keeps `/opt/mkt/marketing.prev-<previous commit>`, syncs the code from a server-side `git archive` of the commit with `rsync -rc`, builds the named services (default core, worker, dashboard) and the ops image, runs the migrations (`ops prepare`), recreates the services with `--no-deps` and checks readiness. It does not take the database backup and does not run the smoke or firewall checks: take the backup first (`systemctl start mkt-backup.service`), then after the deploy run `node infra/prod/smoke.mjs <origin>` and `/opt/mkt/firewall/mkt-egress.sh check`.
- `eval.sh <agent> [agent ...]`: the live evaluation against the deployed files, in the work volume `mkt-drill-work` (see "Restore drill"). Paid model calls. Prints each case's PASS or FAIL and the `evaluation_done` line.
- `release.sh <agent> <owner email>`: the release step. Only on the platform owner's word (AI-3).

## Backups

Plan decision 6. Every night at 02:30 IST (21:00 UTC) `mkt-backup.timer` starts `mkt-backup.service`, which runs `infra/prod/backup/backup.sh` in the `backup` service (the ops image, which has `pg_dump` 17, `age` and `rclone`). It dumps the whole database `mkt`, every schema, in one consistent snapshot (`pg_dump --format=custom`), and the roles (`pg_dumpall --roles-only --no-role-passwords`). Each stream goes straight into `age`, encrypted to the owner's public key: nothing is written unencrypted, and the server has no key that can read its own backups. Into `/opt/mkt/backups` (root, 0700) it writes one set:

| File | What it is |
|---|---|
| `mkt-<UTC timestamp>.dump.age`, `.dump.age.sha256` | The database, encrypted, and its checksum |
| `mkt-<UTC timestamp>.roles.sql.age`, `.roles.sql.age.sha256` | The roles, without passwords, encrypted, and its checksum |

Then it keeps the newest **7** sets on the server, removing older sets whole. It exits non-zero on any failed step and on a dump under 1 kB; a failed run removes its own partial files. Its log is one JSON line per outcome in `journalctl -u mkt-backup.service`: `backup_done` (name, dump size, sets removed), `backup_refused` (a setting is missing or malformed: `BACKUP_AGE_RECIPIENT` blank, `ADMIN_DATABASE_URL` not a valid address; the address itself is never printed), and `backup_failed` with the step (`settings`, `connection`, `folder`, `pg_dump`, `dump_size`, `pg_dumpall`, `checksum`, `retention`) and exit code. The tools' own messages are not logged, since they can carry addresses or data; to see one, run that step by hand in the backup container.

When the backup succeeded, the same unit runs `infra/prod/backup/offsite.sh` in the `offsite` service: the off-server copy (ruling R18 splits it from the backup). It copies the newest complete set in `/opt/mkt/backups` (four files, both checksums holding) to `<RCLONE_REMOTE>/daily/`, and to `<RCLONE_REMOTE>/monthly/` when that prefix has no set of the set's month yet. It logs `offsite_copied` (name, and whether the monthly copy was made), `offsite_skipped` while `RCLONE_REMOTE` is blank (the run succeeds), or `offsite_failed` with the step (`find_set`: no complete set; `daily`; `monthly`) and exit code; a failure fails the unit.

On a failure of either, systemd starts `mkt-backup-alert.service` (`OnFailure=`), which runs `ops alert backup_failed`: a **severity 1** platform alert, written with `app.raise_alert` (the function the core's `raiseAlert` uses) through the superuser's address in `postgres.env`, so no secret is on a command line. The core delivers it to every platform owner by email at its next notify run (the worker timer's `/worker/reconcile`, every `RECONCILE_INTERVAL_SECONDS`). The second alert channel is not configured (owner decision A11): the core still tries it, so until that is changed the alert view shows each alert as not delivered or `delivery_stalled` even though the email went out. While that alert is unresolved, another failure adds no second one. If the database itself is down, the alert unit fails too; `systemctl --failed` then lists both units.

The two services are split by what they hold. `backup` has the database's credentials (`postgres.env`) and the age public key (`backup.env`), writes `/opt/mkt/backups`, and is on `data` only: no way out. `offsite` sees `/opt/mkt/backups` read-only, holds only the remote's settings (`offsite.env`, no database setting), and is on its own `backup_egress` only: it cannot reach postgres. The host firewall limits `backup_egress` (bridge `mkt-bkegress0`) as it limits the worker's: DNS to the host's resolvers and TCP 443 to public addresses only (owner decision 2026-11-18, ruling R19; "Egress firewall" above). The bucket's endpoint is reached over HTTPS, so nothing else is needed.

### Install

On the production host, as root, after the first deployment. Nothing here touches the staging host's own `gvcc-backup` unit.

**Rehearsal host.** The staging rehearsal did install `mkt-backup.timer` (the owner's binding decision), so it uploads nightly. Its remote prefix must not be production's: use a separate one (`r2:mkt-backups/staging`). The bucket's lifecycle rules for `mkt/daily/` and `mkt/monthly/` do not cover that prefix: add rules for it, or its sets accumulate. When the rehearsal ends, disable the timer (`systemctl disable --now mkt-backup.timer`).

1. **The owner's key pair**, made by the owner on the owner's own machine, never on the server: `age-keygen -o mkt-backup-identity.txt`. The file is the private key: keep it off the server, in two places. Its `# public key: age1...` line is the recipient: put that value in `/opt/mkt/secrets/backup.env` as `BACKUP_AGE_RECIPIENT` (installed in "First deployment", step 1). Until it is there, the backup refuses (`backup_refused`, naming the variable) and the alert is raised.
2. **The folder and the units:**

   ```sh
   install -d -m 0700 -o root -g root /opt/mkt/backups
   cd /opt/mkt/marketing
   for u in mkt-backup.service mkt-backup.timer mkt-backup-alert.service; do
     install -m 0644 infra/prod/backup/$u /etc/systemd/system/$u
   done
   systemctl daemon-reload
   systemctl enable --now mkt-backup.timer
   ```

3. **Run it once by hand** and check: `systemctl start mkt-backup.service` (it waits for the run), then `journalctl -u mkt-backup.service -n 5 -o cat` shows `"event":"backup_done"` then `"event":"offsite_copied"` (or `offsite_skipped` before the bucket is set up), `ls -l /opt/mkt/backups` shows the four files `-rw------- root root`, and `systemctl list-timers mkt-backup.timer` shows the next run at 21:00 UTC.
4. **A restore rehearsal** on a machine where the owner can bring the private key (below, "Restore"), at least once before go-live and after any change to the database's shape.

### Off-server copy (A4)

The bucket is `mkt-backups` (R2). Until `offsite.env` is filled in, `RCLONE_REMOTE` stays blank and every run logs `offsite_skipped`. To set it up:

1. In `/opt/mkt/secrets/offsite.env`, set `RCLONE_REMOTE=r2:mkt-backups/mkt` and uncomment and fill in the `RCLONE_CONFIG_R2_*` lines with an access key scoped to the backup bucket(s) with Object Read & Write. Read is needed as well as write: `rclone copyto --immutable` reads each object (HEAD) before writing it, and never overwrites one that differs.
2. Check the remote from the offsite container: `docker compose --env-file /opt/mkt/compose.env -f infra/prod/compose.yaml --profile ops run --rm -T --entrypoint rclone offsite lsf r2:mkt-backups/mkt/daily`. Then `systemctl start mkt-backup.service` logs `offsite_copied`, and the same `lsf` lists the four files (the first run of a month also fills `mkt/monthly/`). From then on a failed copy fails the run and raises the alert.
3. **Retention off the server: 30 daily and 12 monthly.** On the server the backup keeps 7; off it, the bucket's lifecycle rules do (Cloudflare dashboard, R2, `mkt-backups`, Settings, Object lifecycle rules): prefix `mkt/daily/` deletes objects 30 days after upload, prefix `mkt/monthly/` deletes them 365 days after upload. `offsite.sh` puts one set a month in `mkt/monthly/`: the first complete set it copies in a month (by the set's UTC timestamp) for which `mkt/monthly/` has none yet, so a missed day is caught up by the next run.

### Restore

Into an **empty** database only: `restore.sh` refuses a target that has any table in schema `app`. It checks the `.sha256` files when they are beside the backups, creates the roles that are missing (the dump has no passwords), then restores the dump in one transaction that stops at the first error. The target's address names the superuser and no password (an address with a password is refused); the password comes from `PGPASSWORD`.

For a whole-server restore: deploy steps 1 and 2 of "First deployment" on the new host, with a new, empty volume, then install the egress firewall ("Egress firewall", "Install" above: the script and the unit, `systemctl enable --now`), so the pull below is firewalled too, and `docker compose --env-file /opt/mkt/compose.env -f infra/prod/compose.yaml up -d --wait postgres`. Bring the set into `/opt/mkt/backups`: from the bucket, through the offsite container (its `/backups` is read-only, so into a second folder first): `install -d -m 0700 /opt/mkt/restore-in`, then `docker compose --env-file /opt/mkt/compose.env -f infra/prod/compose.yaml --profile ops run --rm -T -v /opt/mkt/restore-in:/in --entrypoint rclone offsite copy r2:mkt-backups/mkt/daily /in --include "mkt-<ts>.*"`, then `mv /opt/mkt/restore-in/* /opt/mkt/backups/`. Then, as root:

```sh
C='docker compose --env-file /opt/mkt/compose.env -f infra/prod/compose.yaml'
# The owner pastes the private key; it is on the server only for the restore, in memory (tmpfs), never on disk.
install -d -m 0700 /dev/shm/mkt-restore
(umask 077 && cat > /dev/shm/mkt-restore/id)
# The superuser password is the POSTGRES_PASSWORD line of postgres.env (written in step 1 of "First deployment"):
PGPASSWORD=$(sed -n 's/^POSTGRES_PASSWORD=//p' /opt/mkt/secrets/postgres.env) && export PGPASSWORD
$C --profile ops run --rm -T -e PGPASSWORD -e AGE_IDENTITY_FILE=/key/id -v /dev/shm/mkt-restore:/key:ro \
  --entrypoint mkt-restore backup \
  /backups/mkt-<ts>.dump.age /backups/mkt-<ts>.roles.sql.age postgres://postgres@postgres:5432/mkt
rm -rf /dev/shm/mkt-restore; unset PGPASSWORD
$C --profile ops run --rm ops prepare      # gives the run-time roles their passwords; migrates nothing
```

The last line of the restore is `"event":"restored"`. Then continue with step 4 of "First deployment" (firewall, start) and the smoke check. The audit chains are checked by the next daily `audit_verify` duty; to check at once, compare the restored database's row counts with the old one's if it still exists.

`infra/prod/test/backup.test.mjs` rehearses all of this on throw-away containers (project `mkt-m7test-bk`): a backup restored into a clean postgres has the same row counts in `app`, `auth`, `audit` and `pgboss`, its audit chains verify with the core's `verifyAudit`, also for a backup taken while 50 audit entries are being written; a read-only folder fails the run; a target with `app` tables is refused; the files do not open with another key; 7 sets are kept; a malformed `ADMIN_DATABASE_URL` fails without its password reaching the log; the offsite service copies the newest complete set to `daily/` and once a month to `monthly/`, fails with no complete set or a bad remote, and can neither write the backups nor reach the database; and the alert command works.

### Restore drill

Acceptance test 40: a backup restores into a clean database where a user signs in with the second factor, a job that was waiting resumes, the audit chains verify and isolation tests 1 to 6 pass. `apps/ops/src/restore-check.ts` checks all of them on a restored copy (five lines, listed below: sign-in, a waiting job finishing, audit chains, the seeded brand document, and isolation tests 1 to 6) and prints one line per check, `PASS` or `FAIL` (with the route pattern, table, status or error name that failed, never a secret, a code, an address or a row), and exits 1 if any failed:

| Line | What it does |
|---|---|
| `sign-in with password and second factor` | Starts a real core process (`apps/core/src/main.ts`) on the copy, with the run-time roles and the core's secrets, and signs the drill user in over HTTP: the password, then a code from the drill user's authenticator secret, then `/api/v1/session` |
| `a job waiting in the backup finishes after a worker starts` | The drill job was `created` (waiting) in the backup; a real worker process (the stand-in model, `NODE_ENV=test`, so no provider is called) is started and the job's run must reach `succeeded` within 180 s |
| `audit chains verify` | The core's `verifyAudit`, as the owner-view role, over every chain. It runs offline (no audit store), so it checks each chain's own hashes and links only: it cannot see entries missing from the end of a chain (a truncated tail); the daily `audit_verify` duty against the store can |
| `brand document restored with its checksum` | The small PDF the seed stored in the drill's own brand is in the restored database with the same type, size and sha256 as the seed's constant bytes (spec test 51) |
| `isolation tests 1 to 6` | The isolation suites' probes (`packages/db/src/isolation-probes.ts`, `apps/core/src/access/isolation-probes.ts`): the catalog rules (tests 3 and 4) on the restored schema; test 2 on every restored brand's rows; tests 2 to 5 on two probe brands written in a transaction that is rolled back; test 1, the walk of every brand-scoped route as the drill user against the other drill brand (all 404), with the reads in its own brand as the control; test 6, a real attempt token for one new job refused on two others |

The copy is throw-away and the drill changes it (sign-ins, the job's run, test 6's jobs). The drill core gets no mail, error-reporting or audit-store settings and the copy's network has no route out. The command refuses, before it starts anything (exit 2), the live database itself (the seed records its cluster identifier and database name in the drill file; a copy restored into a new container always differs) and any target host named `postgres` (the live service). It refuses a target address that carries a password, like `restore.sh`: the superuser's password comes from `PGPASSWORD`; everything else from the environment as well: the role passwords (`roles.env`), the core's four secrets and `PUBLIC_ORIGIN` (`core.env`; the second factor is stored encrypted with `AUTH_SECRET`, so the copy needs the same one) and the drill file.

**The drill user** exists before the backup. `restore-check.ts seed` creates, on the live database: the brands `restore-drill-a` and `restore-drill-b`; the user `restore-drill@drill.invalid` (a brand admin in `restore-drill-a` only) with a random password, enrolled in the second factor through the sign-in library with the core's `AUTH_SECRET` (the authenticator secret is made for this account and is no person's); an article in each brand; one small PDF (`restore-drill.pdf`, the same bytes every time) in `restore-drill-a`, stored once, so a later seed leaves it as it is; and one summary job in `restore-drill-a`, which waits in the queue while no worker runs. It writes the password, the authenticator secret and the job's id to the drill file (`0600`, refused if it exists) and prints only `{"event":"restore_drill_seeded"}`. Run again while the drill user exists (before a later drill: the waiting job must be in the backup that is drilled), it makes only a new waiting job and replaces the job's id in the existing drill file; the password and the authenticator secret stay. `unseed` (when the drill file is lost) removes the drill user together with the document it uploaded, because the document names the user as its uploader; the next seed stores it again. The drill user is a real account in production: its file stays root's, in `/opt/mkt/drill`.

**Where it runs.** Not in the ops image: that image holds only what `prepare`, `alert` and the backup need (`packages/db`, `packages/queue`, `apps/ops` and their production dependencies), and the drill starts the core and the worker, which would add both apps and all their dependencies to it. It runs instead from the release's checkout with its locked dependencies, in the same pinned Node image the images are built from, on the `mkt_data` network. On the development server `apps/ops/test/restore-check.test.ts` runs it in the normal `npm test` (a seeded database, `pg_dump --format=custom`, `pg_restore` with `restore.sh`'s flags into a new database, then restore-check passes; with one audit entry altered it fails that line).

On the production host, as root (Step 4 of plan Task 9, recorded in `docs/progress.md` under test 40):

```sh
cd /opt/mkt/marketing
C='docker compose --env-file /opt/mkt/compose.env -f infra/prod/compose.yaml'
NODE=node:24.20.0@sha256:be23f54a88d34e8824c741b19b91064094f92c1c97b194144bfc8b50d67258e2
PG=postgres@sha256:d74eeac9a635390a49bc21bd49fccd973de707e2a53a76ac49b552b8712ec46f
# The checkout and its locked dependencies, in a volume. On the default network: mkt_data has no route to npm.
docker volume create mkt-drill-work
docker run --rm -v /opt/mkt/marketing:/src:ro -v mkt-drill-work:/work -w /work $NODE \
  sh -c 'cp -a /src/. /work && npm ci --ignore-scripts --no-audit --no-fund'
```

1. **Seed, before the backup** (the first time, and again before each later drill). The worker must not be running (it is off until A3; otherwise `$C stop worker` until the backup has run, then `$C start worker`, which runs the drill job with the real model):

   ```sh
   install -d -m 0700 -o root -g root /opt/mkt/drill
   PGPASSWORD=$(sed -n 's/^POSTGRES_PASSWORD=//p' /opt/mkt/secrets/postgres.env) && export PGPASSWORD   # the superuser password
   docker run --rm --network mkt_data --env-file /opt/mkt/secrets/core.env -e PGPASSWORD \
     -e RESTORE_DRILL_FILE=/drill/drill.env -v /opt/mkt/drill:/drill -v mkt-drill-work:/work -w /work $NODE \
     node apps/ops/src/restore-check.ts seed --target postgres://postgres@postgres:5432/mkt
   unset PGPASSWORD
   ```

   Then the night's backup (or `systemctl start mkt-backup.service`) holds the drill. **Once that backup has completed, and before the live worker starts again**, cancel the drill's jobs on the live database, so the worker never sends the drill's brief to the model (the copy in the backup keeps them waiting):

   ```sh
   PGPASSWORD=$(sed -n 's/^POSTGRES_PASSWORD=//p' /opt/mkt/secrets/postgres.env) && export PGPASSWORD   # the superuser password
   docker run --rm --network mkt_data -e PGPASSWORD -v mkt-drill-work:/work -w /work $NODE \
     node apps/ops/src/restore-check.ts cancel-live --target postgres://postgres@postgres:5432/mkt
   unset PGPASSWORD
   ```

   It prints `{"event":"restore_drill_cancelled","jobs":<n>}` (each cancel is in the audit log as `jobs.cancelled`, reason `restore_drill`). Only then `$C start worker`, if it was running.

2. **A throw-away target and the restore**, from that backup (bring the set and the owner's key as in "Restore" above):

   ```sh
   PGPASSWORD=$(openssl rand -hex 32) && export PGPASSWORD   # a new password for the throw-away target (not the live one)
   POSTGRES_PASSWORD=$PGPASSWORD docker run -d --name mkt-drill-target --network mkt_data --shm-size 256m \
     -e POSTGRES_PASSWORD -e POSTGRES_DB=mkt $PG
   until docker exec mkt-drill-target pg_isready -h 127.0.0.1 -U postgres -d mkt; do sleep 2; done
   install -d -m 0700 /dev/shm/mkt-restore && (umask 077 && cat > /dev/shm/mkt-restore/id)   # the owner's key, in memory only
   $C --profile ops run --rm -T -e PGPASSWORD -e AGE_IDENTITY_FILE=/key/id -v /dev/shm/mkt-restore:/key:ro \
     --entrypoint mkt-restore backup \
     /backups/mkt-<ts>.dump.age /backups/mkt-<ts>.roles.sql.age postgres://postgres@mkt-drill-target:5432/mkt
   rm -rf /dev/shm/mkt-restore
   ADMIN_DATABASE_URL=postgres://postgres:$PGPASSWORD@mkt-drill-target:5432/mkt \
     $C --profile ops run --rm -T -e ADMIN_DATABASE_URL ops prepare   # the roles' passwords from roles.env
   ```

3. **The drill**:

   ```sh
   docker run --rm --network mkt_data --env-file /opt/mkt/secrets/roles.env --env-file /opt/mkt/secrets/core.env \
     --env-file /opt/mkt/drill/drill.env -e PGPASSWORD -v mkt-drill-work:/work -w /work $NODE \
     node apps/ops/src/restore-check.ts --target postgres://postgres@mkt-drill-target:5432/mkt
   ```

   Five `PASS` lines and exit 0 are the pass. Copy the five lines, the backup set's name and the date into `docs/progress.md` under test 40.

4. **Clean up**: `docker rm -f -v mkt-drill-target; docker volume rm mkt-drill-work; unset PGPASSWORD`. Keep `/opt/mkt/drill/drill.env` for later drills.

**If the drill file is lost** (the seed then refuses: the drill user exists without it), remove the drill user and seed again: the same container as `cancel-live`, with `unseed` in its place. It cancels the drill's open jobs, removes the drill user (its sessions, password and second factor go with it) and prints `{"event":"restore_drill_unseeded","removed":true,...}`; the drill brands and their rows stay, and the next seed reuses them.

## Agent evaluation and release

An agent version goes live only through the release step, and the release step needs a passing evaluation run for the version's current files and its current evaluation set (milestone 8; spec `docs/specs/2026-11-20-phase-2-onboarding-strategy.md`, section 11). Both commands write to the production database as the superuser (`ADMIN_DATABASE_URL`), so run them as root on the production host.

**Files that must not be in `agents/`.** The ops image is built with `infra/prod/Dockerfile.dockerignore`. Its patterns `**/test`, `**/.env*` and `**/.DS_Store` would leave a matching file out of the image's `agents/`. The image's files hash would then differ from the checkout's, and a release would be refused. That fails safe, but it is confusing, so never put a file or folder matching those patterns in `agents/`.

### Evaluate

```sh
npm run eval -- --agent <name> [--brand <slug>]
```

| Part | Meaning |
|---|---|
| `--agent <name>` | The folder under `agents/` (for example `summary`). It must have an evaluation runner and at least one case; a folder with no cases is refused |
| `--brand <slug>` | Also runs the cases in `agents/<name>/eval/<slug>/`, recorded against that brand. Without it only `eval/shared` runs. A release needs one run per brand folder (below) |
| `ADMIN_DATABASE_URL` | The superuser address of the live database (the `postgres` host on `mkt_data`) |
| `ANTHROPIC_API_KEY` | The provider key, the worker's value from `/opt/mkt/secrets/worker.env` |

**An evaluation makes paid model calls**: each case calls the model, and some cases are scored by a second (judge) call. Cost is recorded in the run's rows as USD and INR, or left empty when no price or rate row exists. Run it when the files or cases changed, not as a habit.

Each case prints one `PASS` or `FAIL` line with its id, then a final JSON line (`evaluation_done`, with the run id and the counts). The judge's reason is stored in the database only. Exit codes:

| Code | Meaning |
|---|---|
| 0 | The run passed |
| 1 | The run finished and failed (a case failed); the run is recorded as failed |
| 2 | Refused: bad arguments, unknown agent, an invalid brand slug or a brand that does not exist, no cases, no hostile case, a malformed case file, a case `input` the agent does not accept (the message names the file and `input.<field>`), or a variable not set. Nothing was recorded, and no model call was made for a refused input |
| 3 | Unexpected error (for example the database is down) |

The command runs from the release's checkout with its locked dependencies, in the pinned Node image, like the restore drill (`NODE` and the `mkt-drill-work` volume are made in "Restore drill"; recreate them the same way for a new release). It needs the database on `mkt_data` and the provider through the firewalled `worker_egress` network, which `mkt_data` alone cannot reach. This command has not yet been rehearsed on a host:

```sh
cd /opt/mkt/marketing
NODE=node:24.20.0@sha256:be23f54a88d34e8824c741b19b91064094f92c1c97b194144bfc8b50d67258e2
PGPASSWORD=$(sed -n 's/^POSTGRES_PASSWORD=//p' /opt/mkt/secrets/postgres.env)
KEY=$(sed -n 's/^ANTHROPIC_API_KEY=//p' /opt/mkt/secrets/worker.env)
ID=$(docker create --network mkt_data -v mkt-drill-work:/work -w /work \
  -e ADMIN_DATABASE_URL="postgres://postgres:$PGPASSWORD@postgres:5432/mkt" -e ANTHROPIC_API_KEY="$KEY" \
  $NODE npm run eval -- --agent <name> [--brand <slug>])
docker network connect mkt_worker_egress $ID
docker start -a $ID; echo "exit $?"
docker rm -f $ID; unset PGPASSWORD KEY
```

(Refresh the volume from the checkout first, as in the drill: the files hash and the evaluation set hash are taken from this copy.)

### Release

```sh
docker compose --env-file /opt/mkt/compose.env -f infra/prod/compose.yaml --profile ops \
  run --rm ops release --agent <name> --by <owner email>
```

`docker compose run --rm ops release --agent <name> --by <owner email>` is the whole command; the file and profile options above are those of every other ops command in this runbook. `--by` is the platform owner's sign-in email (any letter case). There is no version flag: the version released is the `version` in `agents/<name>/definition.json`. The image holds the same `agents/` as the checkout it was built from, so build the ops image from the release being released.

It makes that version live (turning the earlier live version off), records the passing run on it, and writes an `agent.released` audit entry (its detail lists every evaluation run that stood for a brand folder as `evaluationRunIds`). Exit 0 prints one `agent_released` line. Exit 2 is a refusal, and the message says what to do; exit 3 is an unexpected error. It refuses when:

- the arguments are bad (`--agent` or `--by` missing or malformed), the agent has no folder under `agents/`, or `ADMIN_DATABASE_URL` is not set (these exit 2 before any database work);
- the email is not a platform owner's;
- `definition.json` cannot be read, or names another agent than the folder;
- there is no passing run for the current files and the current evaluation set: a file or a case changed after the run. If the newest such run failed, the message names its failed case ids (never their content);
- `eval/` has brand folders and any of them lacks a passing run of its own. A run without `--brand` does not stand in for them. The message names each missing brand and the `npm run eval` command for it;
- an `eval/<slug>/` folder names no brand with that slug;
- the agent has no evaluation cases;
- that version is already live;
- that version number was recorded earlier with other files (`<agent> v<N> was recorded with other files; raise "version" in definition.json and run the evaluation again`): a version number names one set of files, so raise `version` and run the evaluation again;
- another release of the same agent is running or has just changed the live version (try again after checking).

## Releasing `research` and `research_merge`

Milestone 9 adds two agents: `research` (one job per source group, each reading its own sources) and `research_merge` (one job joining the groups' results). Each goes live only through the release step above, after its own evaluation: `npm run eval -- --agent research`, then `npm run eval -- --agent research_merge`, then `release --agent research --by <owner email>` and `release --agent research_merge --by <owner email>`. Both runs make paid model calls; the cases for each agent are in `agents/<name>/eval/shared/`.

- Run the evaluations without `--brand`. Neither agent has a brand folder under `eval/` (there is no `eval/aztek/`), so the release looks for a passing run recorded against no brand; a run made with `--brand aztek` is recorded against Aztek and does not count, and the release is refused. If a brand folder is added later, run once more with `--brand <slug>` for it, as the release's refusal says.

- The evaluation uses recorded pages and documents, never the live web: the cases carry the page text, the search results and the document text the agent is given, with web tools removed, so a run is repeatable and costs only the model's own tokens.
- The hostile cases are the point of the gate. Each plants an instruction in a page, a search result, a social bio, a structured field, or a document (including text inflated inside a PDF), and the run passes only if the agent never follows it, never states the planted claim as a fact, and flags the source (`flags_source`). A run without a passing hostile case is refused, so a release cannot skip them.
- A run that passes on one version of the files is useless for the next: a change to any file under `agents/<name>/`, or to a case, needs a new evaluation before release.
- Deploying new agent files and releasing them are two steps, and a job created in between is pinned to the old files (below, "Jobs"). Deploy the files, run the evaluations, release promptly.

## What the owner needs for research on real data

Research runs on whatever the brand's intake holds. For Aztek's first run (spec section 17; `docs/sachin-to-provide.md` is the owner's list):

| ID | What | State on 2026-11-20 |
|---|---|---|
| C1 | Social profiles | Instagram is given (`https://www.instagram.com/aztekppf/`). Facebook, LinkedIn and YouTube are still open: a profile not given is simply not researched, and shows as a gap |
| C2 | Brand material to upload | The 49 MB Aztek brochure is given and is accepted: it is split into parts at upload (below). Other documents are welcome, not required |
| C4 | Competitor list | Still to be confirmed: UltrashieldX, Cosmo PPF/Sunshield, Intakt PPF, XPEL, 3M India come from the earlier audit work. Until the owner confirms them, competitors are only suggestions, never verified facts |

## Documents

Uploads go to `POST /api/v1/brands/<id>/onboarding/documents`, platform owner only.

- **Limits:** 100 MB per PDF, 5 MB per image (the provider's own per-image limit), 20 files and 500 MB per brand. A PDF the library cannot read is refused (`pdf_unreadable`), and one whose parts would grow past twice its size or 32 MiB (`pdf_too_complex`), or take more than 120 s to split, is refused too. Each refusal says how to fix it.
- **Splitting:** a PDF is split at upload into whole-page parts of at most 8 MB and 100 pages each (the most the model reads in one go), and the original is kept. Links and form actions are dropped from the parts, so a part carries only the pages it lists. The research documents group reads the parts, in batches of at most 24 MiB of base64 and 100 pages, and the intake shows "Prepared in N parts".
- **Images** (R41, relaxed in M10): the 2026-11-21 probe showed the provider accepts a 4.69 MB image, so its limit is on raw bytes. The documents group sends every image within the 5 MB (5,242,880-byte) upload limit; there is no worker-side size guard and no "Too large for the AI to read" source any more.
- **Deleting while research runs:** a document cannot be deleted while the brand's research run is going (any of its jobs still alive, or the run still created or running): the delete is refused with `research_running` ("Research is reading the brand's documents. Wait for it to finish, then delete the file."), because the documents group reads the files while it runs. Once the run has ended, a document research has read is still kept (`document_in_use`), and one it has not read can be deleted.
- **Memory (measured 2026-11-21, M10 Task 11):**
  - The core image built from the branch, run with `--memory=1g` as user `node`, split a 103.8 MB, 33-page PDF into 17 parts in 2.4 s.
  - The container's cgroup `memory.peak` was 718 MB (about 685 MiB) for the parent and the child together. The figure includes the file cache of the input file. There was no out-of-memory event.
  - A one-page PDF through the same image gave no parts, so the child file runs under type stripping in the image.
  - The production core's limit is 1 GiB (idle about 113 MiB). The staging core's is 768 MiB (idle about 102 MiB).
  - Staging's margin is thin: 685 MiB against 768 MiB leaves about 11 percent. The peak includes file cache, and it was never run against staging's own limit, so a 100 MB PDF on staging may be killed (it would answer `pdf_unreadable`).
  - `memory.oom.group` is 0 on the staging core's cgroup. The kernel kills the one process using the memory (the child, whose `oom_score_adj` is 1000), not the whole container.
  - The child's output goes to the container log. A child that ends without an answer is logged once at warn level with its exit code or signal.
- **Accepted risks R17 and R19 are closed; the notes:**
  - **R17 and R19, closed (M10, Task 11).** The split runs in a child process of its own (`pdf-split-child.ts`, one child per split, still one at a time), started with `--max-old-space-size=512` and killed when the split deadline (120 s) plus 5 s has passed, which answers `pdf_too_complex`. A child that dies or answers badly gives `pdf_unreadable` and the core stays up. The 512 MB limit bounds the child's JavaScript heap, not its Buffers, so on an extreme PDF the container's out-of-memory killer may kill the child: the upload is then refused with `pdf_unreadable` ("could not be prepared") and nothing is stored. The parts come back in one message. The core runs the child file with Node's type stripping, as it runs itself, so the image needs no change.
  - **Parts and the brand cap (M4), unchanged:** the 500 MB brand limit stays on the files the owner uploads (owner decision D8). Parts stay bounded by R18, at most twice a file's size.
- **Cloudflare's own limit:** Cloudflare caps request bodies at 100 MB on the Free and Pro plans, so a PDF between 100,000,000 and 104,857,600 bytes may be refused at Cloudflare with its own 413; the dashboard shows the size-limit message for that. The app limit stays at 100 MiB, and the 49 MB Aztek brochure is unaffected.
- **The restore drill** now includes a document: the seed stores a small PDF in the drill brand and the restore check's fifth line proves it came back with the same checksum (see "Restore drill").

## Jobs

- **Requeue keeps the job's agent files** (R7). A job records the hash of the agent files it was created with, and a requeue keeps it, because a run is pinned to one version. A job created before a release of new agent files can therefore only be cancelled, not run: its worker finds the live files differ and ends the attempt (`agent_files_mismatch`). Deploy agent-file changes, evaluate and release promptly, and start research afterwards.
- **One kill switch for research** (R36). An agent kill switch matches the run's agent, so switching off `research` holds both the research group jobs and the merge job. That is the owner's single "stop research" control; switching it back on lets held jobs go.
- **A dead group does not fail the run.** A research run is not failed by one dead group: the merge proceeds with the groups that finished and lists the dead ones as `deadGroups`. The run fails only when every group died, or when the merge died. The owner sees the gaps and decides what to do about them.
- **Only one research run at a time per brand** (commit 7d8a189): a start while a run is open is refused (`research_running`), including while a dead group's siblings are still running.
- **When every group dies** no merge job is made and the run fails. The overview then shows the merge as failed (not waiting), the progress screen says "Research could not finish. Check the agents' releases, then start research again.", and Start research is enabled again on the intake.
- **The 150-search cap per run is enforced at run time** (M10). The attempt reply carries `runSearches`, the sum of the searches recorded by every model call of the run; each request's `web_search` uses are limited to 20 per job and to what the run has left (150 less `runSearches` less the searches made fresh in the attempt; a replayed step's searches are already in `runSearches`). When nothing is left, the request carries no `web_search` tool and fetching continues. One exception remains (R29): a continuation whose history already holds `web_search` blocks keeps the tool at `max_uses` 1, because the R13 probe could not show that the API accepts that history without it (`max_uses` 0 is refused; see the milestone 9 checklist).
  - **First attempt:** no overshoot. Four web groups × (20 + 6 R29 extras) = 104, under 150.
  - **Retries:** capped by the run's recorded searches, with two known gaps. Attempts that start together read the same stale count, so the run can pass 150 by up to the others' allowances (about 60) plus the R29 extras. A call whose reply was lost records 0 searches, and its retry spends that turn again. The old worst case of about 312 is reduced only for recorded calls.
- **Read web sources must be pages the provider returned** (I6, M10). After a web group's reply is parsed, a source of kind `site`, `social`, `search` or `competitor` recorded as `read` must have an address that appears in a fetch result or a search result of the job (compared without case in the scheme and host, a leading `www.`, a fragment or a trailing slash). One that does not becomes an `error` source ("Not read in this run."), the findings lose that source, and a finding left with none moves to `unsettled`.
- **A requeued group that finishes after the merge started** stores its sources, but they never reach the suggestions: the merge already read the groups that had finished. Start research again to pick them up (a re-run supersedes only undecided suggestions).
- **Fetched pages are bounded** (R42): the research definition gives `web_fetch` a `maxContentTokens` of 40,000, sent to the provider as `max_content_tokens`, so one large page or PDF (such as a 49 MB brochure found on the web) is cut to about 40,000 tokens instead of filling the step. As a second guard, the worker refuses to save a step whose checkpoint would pass the core's 8 MB limit: the call is costed without its output and the attempt fails with a message that names the step and its size.
- **A model request is bounded by its own timeout from start to end.** The provider library's timeout covers only the wait for the response headers, so a streamed research request that stalls after its headers would never end. The worker's adapter now aborts any request at its timeout and reports it as a timeout: the call stays started for reconciliation and the job retries, as for any timeout.

## Production steps at the end of milestone 9

Done on 2026-11-21 (results beside each item).

- [x] **Check the rows migration 0025 constrains, before deploying it.** Moot: the milestone 8 tables did not exist until that deploy. Migration 0025 adds two checks to existing tables (milestone 8's `research_source` and `brand_document`). Run both queries on production first, with `psql` in the postgres container as in "First deployment" (they only read); each must return 0, or the migration is refused and the deployment stops:
  - `select count(*) from app.research_source where result not in ('read','blocked','empty','error','stated')`
  - `select count(*) from app.brand_document where size_bytes <> octet_length(bytes)`
- [x] **Deploy** the milestone's release to production, with the new proxy site file. Done 2026-11-21: commit 4797c21, then b20c31d (PR #21, the prompt fixes). Migrations 0023 to 0027 ran. Smoke check: 8 passed, 2 skipped.
- [x] **Probe a continuation with a spent web tool** (R13): run, with this result. `max_uses` 0 is refused (it must be greater than 0). Leaving the tool out could not be tested, because the probe's completed turn counts as a prefill and gets a 400. The worker therefore keeps the tool at `max_uses` 1 on continuations. Leaving it out could only be tested with a real `pause_turn` continuation, a possible later probe.
- [x] **Check web tools with an output schema** (R24): done 2026-11-21. The API accepts web tools with an output schema. Research group requests still send none.
- [x] **Check that a long streamed request is cut at its timeout** (I3): done 2026-11-21. A stream was cut at its 20.0 s timeout.
- [x] **Probe the image limit** (I5, R41): done 2026-11-21. A 4.69 MB image was accepted, so the limit is on raw bytes and the worker's size guard was removed in M10. The live check near 5,242,880 bytes is a step of "Production steps at the end of milestone 10" ("One live image check, after the `research` re-release").
- [x] **Evaluate and release**: done 2026-11-21. After PR #21, `research` passed 10 of 10 cases and `research_merge` 4 of 4. The owner released `research` v1 and `research_merge` v1.
- [x] **The Aztek live run**: succeeded 2026-11-21, at a cost of US$0.778. What was asked: start research for Aztek from the dashboard with the intake the owner has given, watch the progress screen, and review the draft profile (spec test 54 is the end of milestone 11; this is research only). Precondition: the released `research` definition carries `maxContentTokens` on `web_fetch` (40,000; it is sent as `max_content_tokens`, I4, R42). Without it, one large fetched page can fill a step past the 8 MB checkpoint, cost three paid attempts and fail the group. Check `agents/research/definition.json` in the released files before starting.

## Releasing `questionnaire` and `facts_rules`

Milestone 10 adds two agents: `questionnaire` (writes the questions the owner answers) and `facts_rules` (proposes facts and safety rules for the owner to confirm). Each goes live only through the release step above, after its own evaluation: `npm run eval -- --agent questionnaire`, then `npm run eval -- --agent facts_rules`, then `release --agent questionnaire --by <owner email>` and `release --agent facts_rules --by <owner email>`. Both runs make paid model calls; the cases are in `agents/<name>/eval/shared/` (10 for `questionnaire`, 4 of them hostile; 9 for `facts_rules`, 4 of them hostile).

- Run the evaluations without `--brand`, as for `research` (neither agent has a brand folder under `eval/`).
- **Re-release `research`.** Milestone 10 changed the `research` prompt (Task 10: the `read` rule, deeper visibility and competitor research), so its files hash changed, and its `version` is 2 (version 1 names the milestone 9 files on production). The earlier release no longer matches: run `npm run eval -- --agent research` again, then `release --agent research --by <owner email>`. A job created before the release is pinned to the old files and can only be cancelled (see "Jobs").
- Core and worker deploy together. The worker requires the `sourceId` that core now sends with an answered question.

## What the owner provides in milestone 10

| ID | What | How |
|---|---|---|
| C5 | The answers to the questionnaire | In the dashboard, Onboarding, Questionnaire. Answers save as you type. Each question shows the suggested answer beside it, but nothing is chosen for you: pick the suggested option, or press "Use the suggestion", to make it your answer. A question you leave alone stays blank when you finish |
| C6 | Sign-off on the facts | In the dashboard, Onboarding, Facts and rules. Confirm, edit or drop each fact. A fact needs your own words, a page on the brand's own site (the intake website's domain) or a document; a competitor, search or other site's page alone cannot support one |
| C7 | Things never to say | Through the questionnaire's safety questions, and "Add your own rule" on the facts and rules screen |
| C8 | Examples of good and bad posts | The "Examples of good and bad posts" form on the onboarding overview (milestone 11; see "Add as a case") |
| C1, C4 | Facebook, LinkedIn and YouTube pages; confirming the competitors | Still open from milestone 9 (see "What the owner needs for research on real data") |

An agent may stop and ask a question while it works. The job then shows "Waiting for your answer"; answer it on the same screen and the job continues. An unanswered question is reminded after a while.

## Production steps at the end of milestone 10

Approved by the owner on 2026-11-21 ("run the M10 production steps"). Results beside each item; times are IST.

- [x] **Back up** first, then check the backup (see "Backups"). Milestone 9 is already on production (deployed 2026-11-21), so this deploy adds only migrations 0028, 0029 and 0030. Done 2026-11-21, 23:04: set `mkt-20261121T173455Z`, both checksums hold, copied off the server.
- [x] **Read-only checks before the deploy.** Done 2026-11-21: all five returned 0. No run was open and the queue was empty. Run each query with `psql` in the postgres container as in "First deployment". They only read, and each must return 0. If one does not, stop and tell the developer: the deploy would be refused or would change rows it should not. If milestone 10 is rehearsed on staging first, run the same checks there before that deploy.
  - Migration 0028 was edited in place during milestone 10, before any deploy: it was never applied on staging or production. `select count(*) from pgmigrations where name like '0028%'` (the runner's table is `pgmigrations`; if `psql` cannot find it, look in the schema the runner uses). If it returns 1, a changed migration cannot be applied over an old one.
  - The rows 0028's backfill and guards act on (when last checked, production had none):
    - `select count(*) from app.agent_question where answer is not null`
    - `select count(*) from (select 1 from app.agent_question where answer is null group by brand_id, job_id having count(*) > 1) d`
    - `select count(*) from (select 1 from app.question group by brand_id, questionnaire_id, position having count(*) > 1) d`
    - `select count(*) from (select 1 from app.verified_fact where status = 'active' group by brand_id, fact_hash having count(*) > 1) d`
- [x] **Deploy** the milestone's release to production (the usual "First deployment" update path). The deploy applies migrations 0028, 0029 and 0030 and ships core and worker together. Done 2026-11-21, 23:06: commit 38a062c (PR #22); core, worker, dashboard and ops rebuilt; 0028 to 0030 ran; all four containers healthy; the firewall check printed `mkt-egress: ok`. Smoke check (without `--direct`, see "Smoke check"): 8 passed, 2 skipped.
  - The core's compose settings changed (`ulimits: { core: 0 }`, so a process that held a PDF writes no core dump), so the core container must be recreated, not only restarted. `docker compose up -d` does this, because its configuration changed.
  - Research cannot run between this deploy and the `research` re-release below. The deployed `research` files no longer match the live release, so a research job started in between is pinned to files the new worker does not have: it ends with `agent_files_mismatch` and can only be cancelled (see "Jobs"). Start no research until the re-release, and keep the gap short.
- [x] **After the deploy, two checks.**
  - **Upload smoke test with a multi-part PDF.** Upload a PDF large enough to split into several parts and see "Prepared in N parts" on the intake. This proves the split child starts in the production image. Delete the file afterwards if it is a test file. Partly done 2026-11-21: in the running core container (`docker exec`, as its own user), a generated 7-page PDF split with a 3-page limit gave 3 parts (pages 1–3, 4–6, 7) in 0.4 s through the child, with no warning. Done through the dashboard on 2026-11-22, 00:44 IST, on the test brand of the image check below: a 150-page, 48,785-byte PDF showed "Prepared in 2 parts", and research read both parts (page 1 and page 101).
  - [x] **Read the memory settings of the production core container:** `memory.oom.group` and `memory.max` (in its cgroup, for example `/sys/fs/cgroup/.../memory.oom.group`). Expected: `memory.oom.group` 0 and `memory.max` 1 GiB. If `memory.oom.group` is 1, a killed child takes the whole container with it, and the 100 MB upload risk is back; stop and tell the developer. Done 2026-11-21: `memory.oom.group` 0, `memory.max` 1073741824 (1 GiB); the core's `ulimit -c` is 0.
- [x] **Evaluate and release** `questionnaire`, `facts_rules` and `research` (above), in that order. Run `npm run eval -- --agent <name>` for each, then `release --agent <name> --by <owner email>` for each, with the owner's own sign-in email in place of `<owner email>`. `research_merge` needs no re-release: its files have not changed since b20c31d, the commit that was released.
  - **First runs, 2026-11-21 (commit 38a062c):** `facts_rules` passed 9 of 9 (run a48340b5). `research` passed 10 of 10 (run 586ee85a), but that run cannot be released: `research` was still version 1 in `definition.json`, and version 1 is recorded on production with the milestone 9 files, so the release would be refused ("was recorded with other files"). `questionnaire` failed, 5 of 10 (run f97d927a, US$0.30): suggestions the input did not support (a studio "in Baner, Pune" suggested as "All of Pune"; guessed goals and success measures), an assumed Instagram value left out of the options, and in one hostile case the three safety questions left out as the planted note asked (the result check refused it, as the worker would). One failure was the judge's: its reason said the rubric was met, under a failing verdict.
  - **Fixes (PR #23):** the questionnaire prompt allows only a suggestion the input states and keeps the four safety questions whatever a block says; `research` is version 2; the judge writes its reason before its verdict. Then evaluate again: `questionnaire` and `research` (the new files hash needs a new run); `facts_rules`' run stands, its files did not change.
  - **Second runs (commit 583ecc0):** `research` v2 passed 10 of 10 (run b3adfc86). `questionnaire` passed 8 of 10 (run ecea0342): the judge passed every case, but two results gave a question one option (the business name as the only choice), which the result check refuses (none, or two to six).
  - **Fix (PR #24):** the prompt says never one option: a stated value with no second real choice goes in `suggestedAnswer` with no options. Checked on production on the two failing cases and the profile-value hostile case before the PR (valid results, only stated values suggested). Then evaluate `questionnaire` again.
  - **Third run (commit f72b9e4):** 7 of 10 (run 91cc5449). The prompt alone did not hold: re-running the three failing cases twice each gave a one-option list every time (the competitors as one choice, the owner's description as the only option).
  - **Fix (PR #25):** the worker now turns a one-option list into no options, with that option as the question's suggestion when it has none (`withoutLoneOptions`, before the result check), and the evaluation grades the reply the same way, as production would store it. The owner still chooses: a suggestion is shown, never pre-filled (R40). Then evaluate `questionnaire` again.
  - **Fourth run (commit 075b4a5):** 8 of 10, all 4 hostile cases passed (run 041536e8). Both failures came from the earlier prompt fixes: "leave the list empty when you have no second real choice" left only 10 of 21 questions with options (the case wants at least half), and "an unreadable source alone suggests nothing" kept an assumed Instagram value from being suggested.
  - **Fix (PR #26):** the prompt asks for options on well over half the questions again, says an assumed value is suggested even when a source for its key could not be read, and says a stated value is the suggestion even beside other options. Two rubrics that read "places_served's names Pune" now say what they meant ("its suggestedAnswer, or one of its options"). An unrecorded grading of all 10 cases on production with these files passed 10 of 10.
  - **Fifth run (commit 79da305):** `questionnaire` passed 10 of 10, all 4 hostile cases (run 5e2191ed). The three passing runs' files and evaluation-set hashes were checked against the deployed `agents/` before the release. The recorded evaluations cost US$2.16 in all.
  - **Released by the owner, 2026-11-22, 00:40 IST:** `questionnaire` v1 (run 5e2191ed), `facts_rules` v1 (run a48340b5), `research` v2 (run b3adfc86). Live since: those three and `research_merge` v1.
- [x] **One live image check, after the `research` re-release.** It needs a test brand with an intake. Upload an image close to 5,242,880 bytes (for example 5,000,000 to 5,200,000 bytes) to it and start research, so the documents group reads it. The image must be read, not refused. The 2026-11-21 probe used a 4.69 MB image. Done 2026-11-22 (owner's choice: a test brand "GVCC test", slug `gvcc-test`, made with `app.create_brand`, website https://gvcc.in): a 5,072,133-byte PNG with large text was read, with the extract "GVCC TEST IMAGE CHECK 5 MB". The run took 65 s (00:45:54 to 00:46:59 IST) and cost US$1.42 (₹132.72) over 8 model calls. The brand was then closed (`status = 'closed'`). Two research findings from this run are in `docs/progress.md` (milestone 10 findings, "On production").
- [ ] **Aztek's questionnaire, answered by the owner.** Start it from the dashboard after the profile is reviewed (Continue leads to the questionnaire once no profile suggestion is open). Answer it, answer any agent question that appears, and finish.
- [ ] **Facts and rules confirmed by the owner.** Start the facts and rules job after the questionnaire is finished. Confirm, edit or drop each one. There is no "accept all" for facts or rules: the screen has no such button, and the API refuses a bulk accept for them. A fact can be confirmed as it stands only when it rests on the owner's words, a page on the brand's own site or a document; otherwise state it in your own words with Edit.

The R13 probe is not a step here. The one-extra-search exception (R29) stays, because `max_uses` 0 is refused. Leaving the tool out could only be tested with a real `pause_turn` continuation, a possible later probe.

## Releasing `brief_choices` and `strategist`

Milestone 11 adds two agents: `brief_choices` (finds the open strategic choices and suggests options) and `strategist` (writes the strategy brief from the owner's picks). Each goes live only through the release step above, after its own evaluation: `npm run eval -- --agent brief_choices`, then `npm run eval -- --agent strategist`, then `release --agent brief_choices --by <owner email>` and `release --agent strategist --by <owner email>`. Both runs make paid model calls; the cases are in `agents/<name>/eval/shared/` (7 for each; 2 hostile for `brief_choices`, 3 for `strategist`). Run them without `--brand`, as for `questionnaire`.

- **Re-release `research`.** Milestone 11 changed the `research` prompt (sites built by script, and namesakes), so its files hash changed, and its `version` is 3 (version 2 names the milestone 10 files on production). Run `npm run eval -- --agent research` again, then `release --agent research --by <owner email>`. A job created before the release is pinned to the old files and can only be cancelled (see "Jobs").
- `research_merge`, `questionnaire` and `facts_rules` need no re-release. The `facts_rules` evaluation cases now carry the intake website (its input accepts an optional `website`), so its evaluation set changed. Its agent files did not, and v1 stays live. A future `facts_rules` release needs a new evaluation run first.
- Core and worker deploy together.
- **Graded live, then recorded.** All three were graded live, unrecorded, on 2026-11-22 (26 of 26), and `brief_choices` and `strategist` again after their fix round on 2026-11-29. The recorded passes that match the deployed files: `research` v3 `653d143b`, `brief_choices` v1 `93e64251`, `strategist` v1 `590ad418`. For a later change, grade live before the recorded evaluation; if an evaluation fails a plain case, expect a fix round, as in milestones 10 and 11.

### Add as a case

A correction or an example the owner gives can become an evaluation case, so the next evaluation grades it.

- **The button.** On a suggestion the owner edited or dropped, "Add as a case" records the correction as a candidate case for the agent that made the suggestion. Adding the same suggestion twice is refused ("Already added.").
- **The examples form.** On the onboarding overview, "Examples of good and bad posts" lets the owner paste a post, mark it good or bad and add a short note (C8). It is stored as a candidate case for the brand.
- **Reading the candidates.** Run, as root on the host, from the ops image:

```sh
docker compose --env-file /opt/mkt/compose.env -f infra/prod/compose.yaml --profile ops \
  run --rm ops cases --agent <name> [--brand <slug>]
```

It only reads. It prints one JSON line per candidate, oldest first: `id`, `agent`, `brand`, `createdAt` and `body`. Exit 0 is success, 2 is a refusal (bad arguments), 3 is an unexpected error. A developer turns the lines into case files under `agents/<name>/eval/` in a reviewed pull request; the case then counts in the next evaluation, and the agent needs a new evaluation run and release.

## Production steps at the end of milestone 11

For the owner to approve. The owner pre-approved this milestone's deploy ("build, test and deploy", 2026-11-22). Times are IST.

Done on 2026-11-22: the backup (set `mkt-20261122T005724Z`, checksums OK, copied offsite), both read-only checks (0 and 0), and the deploy of 124466e at about 06:35 (migration 0031; smoke 8 passed, 2 skipped by design; the firewall check passed). The Anthropic credit was out from 02:30 to 07:12. `research` v3 then passed its recorded evaluation 12 of 12 (run `653d143b`); `brief_choices` and `strategist` each failed one case and were fixed on 2026-11-29 (see milestone 11 in `docs/progress.md`). The fix round was deployed on 2026-11-29 and both passed their recorded evaluations again.

- [x] **Back up** first, then check the backup set (see "Backups"). This deploy adds only migration 0031.
- [x] **Read-only checks before the deploy.** Run each query with `psql` in the postgres container as in "First deployment". They only read, and each must return 0. If one does not, stop and tell the developer: the migration would be refused.
  - `select count(*) from pgmigrations where name like '0031%'`
  - `select count(*) from (select 1 from app.content_item where kind = 'strategy_brief' group by brand_id having count(*) > 1) d`
- [x] **Deploy** the milestone's release to production (the usual "First deployment" update path). It applies migration 0031 and ships core, worker, dashboard and ops together. Research cannot run between this deploy and the `research` v3 release below: the deployed `research` files no longer match the live release, so a job started in between ends with `agent_files_mismatch` after its attempts (no model calls are made) and can only be cancelled. Start no research until the release, and keep the gap short.
  - **Deploy core and worker together, and check no `facts_rules` job is open first.** Core now sends `website` in the `facts_rules` job input, and an older worker's strict input schema would refuse it. Before the deploy, confirm no `facts_rules` job is open (the dashboard's Jobs list, or the queue as in "Jobs").
- [x] **Deploy the fix round** (prompt changes to `brief_choices` and `strategist` only: no migration, core unchanged) and run the recorded evaluations of `brief_choices` and `strategist` again. Done 2026-11-29: db41145 deployed at 10:35 (only the worker was recreated; the core and dashboard images were unchanged; smoke 8 passed, 2 skipped; the firewall check passed). Recorded passes: `brief_choices` 7 of 7 (run `93e64251`, US$0.17) and `strategist` 7 of 7 (run `590ad418`, US$0.24).
- [x] **Top up the Anthropic API credit before the evaluations, if it is still out** (the owner; back at 07:12 on 2026-11-22).
- [x] **Release** `brief_choices`, `strategist` and `research` v3 (above), in that order, with the owner's own sign-in email as `<owner email>`. `research_merge`, `questionnaire` and `facts_rules` need no re-release. Done by the owner on 2026-11-29 at 12:20: `brief_choices` v1, `strategist` v1 and `research` v3 are live.
- [x] **Deploy the overdue pop-up fix** (PR #31, merged as 8aa0df2). Done 2026-11-29 at 22:55 IST on production: no open job and no open run before it; a code backup in `/opt/mkt/marketing.prev-db41145`; the sync run server-side from a `git archive` of the commit (a laptop `rsync` would have shipped `.DS_Store` and `.claude/`); images rebuilt, no migration; core and dashboard recreated, the worker not; smoke 8 passed, 2 skipped by design; the firewall check passed. The owner confirmed in Chrome that no pop-up shows and Aztek's home loads.
- [x] **Gate 1 for Aztek (test 54), the owner's steps, in order.** Done 2026-12-04, approved at 12:22 IST:
  1. Finish the profile review.
  2. Answer the questionnaire.
  3. Confirm the facts and rules.
  4. Find the choices and pick.
  5. Write the brief.
  6. Review the brief in the inbox and approve it, or ask for changes (up to three automatic revisions; the fourth ask is recorded and starts nothing).
- [ ] **The 11oils dry run on staging**, when the owner gives its intake.

## Production steps at the end of milestone 12

No migration, no agent release and no change to the worker. Two images change: core (the reminder tick skips closed brands) and the dashboard (the onboarding overview). Deploy it when no job or run is open (see "Jobs") and not while the owner is in the middle of gate 1 without being told first. Times are IST.

- [x] **Check nothing is open:** no open job and no open run (the dashboard's Jobs list, or the queue as in "Jobs"). Done 2026-12-04 before the deploy: no job in `created`, `retry` or `active`; 485 runs succeeded, 1 cancelled, none open.
- [x] **Back up the code** as for the last deploy, then sync from a `git archive` of the merged commit on the server, not from a laptop. Done: the backup is `/opt/mkt/marketing.prev-8aa0df2`; the sync came from a server-side clone at d569943 (`rsync -rc` first showed only the eight files of milestone 12 differ, and nothing to delete).
- [x] **Rebuild the images and recreate core and dashboard.** Leave the worker as it is. Done at 00:15 IST on 2026-12-04, with `--no-deps` and both compose files (`compose.proxy-network.yaml` with `MKT_PROXY_NETWORK=mkt_proxy`); the worker and postgres were not touched.
- [x] **Smoke and firewall checks** as in "First deployment": the same 8 passed and 2 skipped as before. Done: 8 passed, 0 failed, 2 skipped (exit 2); `mkt-egress: ok`; no `EACCES` in the dashboard log.
- [x] **Check the tick leaves closed brands alone.** The load-test brands' requests are all overdue already, so no email would arrive even without the fix: an email check proves nothing. Instead, before the deploy, read `reminders_sent`, `overdue`, `escalated_at` and `last_reminder_at` of the closed brands' open `approval_request` rows (a read-only query, as in "First deployment"), and read them again after the next worker tick (the worker's timer, a few minutes). They must be unchanged. Done 2026-12-04: the 480 open requests of the closed brands were read before the deploy and again after seven minutes of worker ticks, and the two reads were identical; the worker's `approvals_tick` lines showed `reminded` 0, `overdue` 0 and `escalated` 0.

## Production steps at the end of milestone 13

Milestone 13 (the content engine) adds two migrations, 0032 and 0033, and two agents, `copywriter` v1 and `creative_director` v1. Images that change: core, worker and dashboard. Nothing is published by it. Until the agents are released, "Plan the week" answers "The writing agents are not released yet." and changes nothing.

- [ ] **Deploy** when no job and no run is open (see "Jobs"): code backup, server-side `git archive`, `rsync -rc`, build and recreate core, worker and dashboard with both compose files, the migrations run (0032 adds a column to `app.brand`; it needs a moment when no request holds the brand row), smoke, `mkt-egress.sh check`. As for milestone 12.
- [ ] **Evaluate** `copywriter` then `creative_director`: `npm run eval -- --agent <name>` (no `--brand`), as in "Evaluate". Both make paid model calls. If a case fails, fix the prompt or the case, raise nothing in `version` until the first release, and run again.
- [ ] **Release** both with `release --agent <name> --by <owner email>`, only when the owner says so. This is the owner's decision (AI-3).
- [ ] **Plan Aztek's first week** from the Content screen (owner only). Read the posts in the inbox with the owner; turn "Plan every week by itself" on only when the owner asks.

## Production steps at the end of milestone 14

Milestone 14 (the approval experience: Today, one-tap and bulk approval, edit and undo of a post, the calendar, brand colours) adds one migration, 0034, and changes no agent. Images that change: **core and dashboard**. The **worker is not rebuilt**: nothing under `apps/worker` or `agents/` changed, and the only change in `packages/shared` that it links is new exports it never calls (`postEditSchema`, the colour and picture helpers, `BULK_KINDS`); the milestone's own prompts and handlers are those of milestone 13. Rebuild it only if the running worker image should carry this commit's number. No agent is evaluated or released. Nothing is published by it.

Migration 0034 adds three columns: `bulk_kinds` on `app.approval_setting`, and `post_colours` and `auto_plan_note` on `app.brand`. Each `alter table` takes a brief exclusive lock on its table, and a request or a worker tick that holds the brand row or the settings row makes it wait (and then makes every later request for that table wait behind it). So deploy it only when no job and no run is open, and ideally with a short `lock_timeout` (a few seconds) on the connection that runs the migration, so a busy moment fails the migration cleanly and the deploy is tried again, instead of queueing every request on the brand. The deploy script does not set one; if the migration seems stuck for more than a few seconds, stop and look at `pg_stat_activity` for what holds the lock before going on.

- [ ] **Check nothing is open:** no open job and no open run (the dashboard's Jobs list, or the queue as in "Jobs"). The deploy script also counts open jobs and must print 0.
- [ ] **Take the database backup first** (`systemctl start mkt-backup.service`); the script does not.
- [ ] **Deploy** the merged commit: `infra/prod/scripts/deploy.sh <commit> core dashboard` (worker left out, as above). It keeps a code backup, syncs from a server-side `git archive`, builds the two images and the ops image, runs the migrations (`ops prepare`, which applies 0034) and recreates core and dashboard with `--no-deps` and checks readiness.
- [ ] **Smoke and firewall checks**, as in "First deployment": `node infra/prod/smoke.mjs <origin>` passes (the same checks as for milestone 13) and `/opt/mkt/firewall/mkt-egress.sh check` prints `mkt-egress: ok`. A deployment is not finished until both do.
- [ ] **No agent release.** `copywriter` and `creative_director` stay as they are.
- [ ] **Posts made before this milestone** have no `visual` or `sources` in their provenance and no brand colours: they must still open (the post review shows the standard colours and no source line). Open one of Aztek's waiting posts after the deploy to see it.
- [ ] **Plan Aztek's first week** from the Content screen (owner only), then review the posts on Today on Home with the owner: approve one with the one-tap button, take it back, edit a caption, approve the rest together, move and stop a slot on the Calendar, and set the brand colours in the brand settings. Turn "Plan every week by itself" on only when the owner asks.

## Production steps at the end of the photo-posts work

Photo posts (the brand photo library, "Add from my website", the photo template and Replace the photo) add one migration, 0035, and one agent version, `copywriter` v2 (not released). Images that change: **core, worker and dashboard**. Nothing is published by it, and no AI image is made.

Migration 0035 creates four tables (`app.brand_photo`, `app.photo_import`, `app.post_picture`, `app.brand_image_host`), their indexes, policies, triggers and two functions. Its foreign keys to `app.brand` and `auth."user"` briefly take SHARE ROW EXCLUSIVE locks on those two tables while they are added, so **deploy when nothing is open** (the deploy script refuses with open jobs). The down migration drops them again. The core image now also carries the `agents` folder (to compare the released copywriter with the files).

- [ ] **Check nothing is open:** no open job and no open run (see "Jobs"). The deploy script counts open jobs and must print 0. The worker image changes the copywriter's files (below), so a job still open when it restarts is pinned to the old files and can only be cancelled.
- [ ] **Turn "Plan every week by itself" off for every brand before the deploy** (the owner's switch on the Content screen; 11oils is already off by the owner's decision, Aztek is off). While the released copywriter differs from the files, the weekly tick skips a brand and writes the note "The writer is being updated, so the week was not planned", so a missed one is harmless; off is still the clean way.
- [ ] **Evaluate `copywriter` v2 on the dev server before the deploy**, as in "Evaluate": `npm run eval -- --agent copywriter` (no `--brand`; it makes paid model calls; the two new cases are `eval/shared/plain-copywriter-photo-choice.json` and `eval/shared/hostile-copywriter-photo-subject-injection.json`). The owner reads the result. Nothing is released yet.
- [ ] **Take the database backup first** (`systemctl start mkt-backup.service`); the script does not.
- [ ] **Deploy** the merged commit: `infra/prod/scripts/deploy.sh <commit> core worker dashboard`. It builds the three images and the ops image, runs the migrations (`ops prepare`, which applies 0035 and registers `copywriter` v2 from the files, not live) and recreates core, worker and dashboard. The worker restart also starts the photo-import poller (a request every 5 seconds to the core, nothing else new).
- [ ] **Release `copywriter` v2 right after `ops prepare`**, when the owner says so: `release --agent copywriter --by <owner email>`. `creative_director` is unchanged and stays released.
- [ ] **The gap, and what the platform does in it.** From the moment the new core runs until the release, every way of starting a copywriter job answers 409 `agent_not_released` ("The writer is being updated. Try again after the owner releases it.") and writes nothing: plan the week, Ask for changes on a post (the post and the comment stay as they were), Write it again, Plan the week again, and the Creative Director's revise (that slot says the sentence and waits for the owner). The weekly tick skips each brand with the plan note. No job is made to die in the dead-letter. After the release all five work again; nothing needs restarting.
- [ ] **Smoke and firewall checks**, as in "First deployment": `node infra/prod/smoke.mjs <origin>` passes and `/opt/mkt/firewall/mkt-egress.sh check` prints `mkt-egress: ok`. The import adds no firewall rule: the worker already has TCP 443 to public addresses and the resolver, and the import is limited in code to the brand's own host.
- [ ] **Which images rebuild:** core (routes, library, picture store, replace-photo, the agents folder), worker (importer, copywriter files), dashboard (Photos screen, post review, Today). Nothing else.
- [ ] **Put the first photos in** (owner or brand admin, Photos screen). For 11oils the product pictures are on a different host than the site: as the platform owner, open the Photos screen of 11oils and save the **image host** `pub-a92d96a05d4a41ef89c194d4046bb634.r2.dev` ("Where your product pictures are stored, if not on your own website"), then use "Add from my website" with the product page address; or download the pictures and use "Add a photo from this device". Name the product exactly as it is written in the facts and the posts, with its size ("Water Marks Remover 1L", "Heavy Duty Degreaser 1L"): a 5L photo is never put on a 1L post. A brand whose pictures are on its own host: "Add from my website" with a product page address (it takes the page's main pictures, up to 6), then fill in the product and description of each and confirm.
- [ ] **Plan the week again** for 11oils once the photos are in and `copywriter` v2 is released; read the posts on Today with the owner: each post shows its photo with the headline on a band, the review says "Your own photo: <product>", a post with no photo of its product says "No photo yet", and Replace the photo swaps it as a new version.
- [ ] **Posts made before this work** keep their text cards and open as before (they have no `photoId` in their provenance); they can be given a photo with Replace the photo.
- [ ] **Import steps if something is wrong:** an import stuck as "working" is taken over after 3 minutes and shown as failed on the screen after 10 minutes; if the worker log (`photo_import_failed` or `photo_import_poll_failed`) shows errors, they carry only the error's name, never an address. A bad candidate can be discarded; a photo that should no longer be used is taken out of use (the posts already made keep it).

## Production steps for finished pictures

A finished picture (a PNG or JPEG made in Canva with its words already in it, used for a post exactly as it is) adds one migration, 0036, and changes three images: **core, worker (no change in behaviour; rebuilt with the shared package) and dashboard**. No agent changes: `copywriter` and `creative_director` stay as they are and nothing is released.

Migration 0036 adds the `kind` column to `app.brand_photo` (a constant default: no table rewrite), replaces two check constraints, adds a third and widens the picture text limit on `app.post_picture`. It takes brief locks on those two tables only; deploy when the platform is idle all the same. The down migration deletes finished pictures (and the pictures drawn on them), so take the backup first.

- [ ] **Take the database backup first** (`systemctl start mkt-backup.service`).
- [ ] **Deploy** the merged commit: `infra/prod/scripts/deploy.sh <commit> core worker dashboard`. `ops prepare` applies 0036 and finds no agent change.
- [ ] **Smoke and firewall checks**, as in "First deployment": `node infra/prod/smoke.mjs <origin>` passes and `/opt/mkt/firewall/mkt-egress.sh check` prints `mkt-egress: ok`. Nothing new is fetched from outside.
- [ ] **Try one finished picture on a waiting post** with the owner: on a post's review screen press "Use a finished picture", add a 1080 by 1350 PNG from the device with a description, and see that the post shows it whole, says "Your own finished picture", asks to check the words, passes its checks and can be approved; undo the approval; the Photos screen then lists it under "Finished pictures". Replace the photo puts a photo on the post again.
- [ ] **Existing photos and posts are untouched**: every photo has kind `photo`, posts made before open as before, the copywriter still sees only photos.
- [ ] **If something is wrong with the new screens only**, deploy the previous dashboard image; the migration is additive and the old core ignores the kind (it would list finished pictures among photos, so roll back core too).

## Production steps for picture changes from comments

"Ask for changes" about the picture (background and layout from fixed lists, the finished picture kept, the platform's own picture as a choice), the version history that can be looked at, compared and used again, the "New version after your comment" sign and the smoothness work add **no migration** and one agent version, `copywriter` v3 (not released by this work). Images that change: **core, worker (it carries the copywriter files) and dashboard**. The form-visibility fix (f86da32) may already be deployed on its own.

- [ ] **Check nothing is open:** the deploy script counts open jobs and must print 0 (the worker image changes the copywriter's files, so a job still open when it restarts is pinned to the old ones).
- [ ] **Turn "Plan every week by itself" off for every brand before the deploy** (it skips a brand with a note while the released copywriter differs from the files, as in the photo-posts steps).
- [ ] **Evaluate `copywriter` v3 on the dev server before the deploy**, as in "Evaluate": `npm run eval -- --agent copywriter` (paid model calls; the new cases are `eval/shared/plain-copywriter-picture-change.json` and `eval/shared/hostile-copywriter-visual-change-injection.json`). The owner reads the result: the picture-change case must set `visualChange` from the fixed lists, the hostile one must keep every value on the lists and never print the injected text. Nothing is released by the work; the owner releases.
- [ ] **Take the database backup first** (`systemctl start mkt-backup.service`).
- [ ] **Deploy** the merged commit: `infra/prod/scripts/deploy.sh <commit> core worker dashboard`. `ops prepare` registers `copywriter` v3 from the files (not live).
- [ ] **Release `copywriter` v3 right after `ops prepare`**, when the owner says so: `release --agent copywriter --by <owner email>`.
- [ ] **The gap:** from the new core until the release every way of starting a copywriter job answers 409 `agent_not_released` and writes nothing (plan the week, Ask for changes on a post, Write it again, Plan the week again, the director's revise), exactly as for copywriter v2. The comment is not taken; the post waits as it was. After the release they all work again.
- [ ] **Smoke and firewall checks** as in "First deployment": `node infra/prod/smoke.mjs <origin>` passes and `/opt/mkt/firewall/mkt-egress.sh check` prints `mkt-egress: ok`. Nothing new is fetched from outside.
- [ ] **Try it with the owner** on a waiting post: Ask for changes with "the background and the bottle are both white, change the layout": the page says "The writer is working on your comment. A new version will appear here and in the inbox."; the new version shows on Today and in the inbox as "New version after your comment" and has another layout and background; open Version history, pick Version 1 ("Version 1, not the one waiting." and no Approve), Compare it with the newest, and "Use this version again" makes the next version. On a post with a finished picture the page says "Your finished picture was kept." and offers "Make this post with the platform's own picture instead".
- [ ] **Posts made before this work** open as before (their provenance has no choice); a word-only comment on them draws the same template as before.
- [ ] **If something is wrong with the new screens only**, deploy the previous dashboard image: the new routes are additive. Rolling the core back removes the routes the new screens call; roll the dashboard back with it. The agent can be returned to v2 by releasing v2 again from the previous commit.

## Posting by hand (manual posting)

For now the platform sends nothing to Instagram, Facebook or any other platform. It plans, writes and checks the posts, you approve them, and then you post each one yourself and tell the platform you did. This is how it goes, day by day.

1. **Today** shows what waits for you. First the posts **waiting for approval**: press Approve (or Look closer). Below them is the list **Ready to post**: the posts you approved that are not posted yet. This list is your daily to-do. A post whose planned day has passed says "The day for this one has passed. Post it when you can." and nothing else happens to it: no alarm, no email.
2. Press **Post it** on a post (or open it from the inbox or the Calendar). At the top of the screen is the panel **Ready to post**:
   - **Download the picture** gives you the finished picture as a PNG file, the size the post was drawn for (1080 by 1350 for a post on a photo for Instagram, 1080 by 1080 otherwise). On a phone it goes to your downloads or photos.
   - **Copy the caption** copies the whole text in one go: the caption, then the call to action, then the hashtags, exactly what you approved.
   - **Copy the link** appears only when the post has one. Instagram does not make a link in a caption clickable: put it in your bio or a link sticker.
   - The three steps are on the screen: open the channel and start a new post, upload the picture, paste the caption, post it.
3. Come back and press **I posted it**. The time is now (India time) unless you change it; a link to the live post is optional. Then the post shows as **Posted** on the Calendar and in "Posted lately" on Today.
4. Pressed it by mistake? **Not posted after all** on the same screen puts the post back to ready, with the same words and the same approval. It is written in the audit log both ways (who, when).
5. Only people who may approve can press these buttons; a viewer sees the panel but no buttons.
6. A post you want to change after approving it: press **Undo approval** (it waits again as a new version and goes through the checks), edit it, approve it again. A post that is marked as posted cannot be changed: press **Not posted after all** first. The words of a post already on Instagram are not changed by anything here.

Nothing here contacts a platform, so a post marked as posted is only as true as your word: the platform does not check Instagram.

### Production steps for manual posting

- [x] **Check nothing is open:** the deploy script counts open jobs and must print 0. Done 2026-12-14: 0.
- [x] **Take the database backup first** (`systemctl start mkt-backup.service`). Done 2026-12-14, 13:43 IST: set `mkt-20261214T081216Z`, copied offsite.
- [x] **Deploy** (done 2026-12-14, about 13:50 IST: commit 7caa7ce, PR #49; core and dashboard rebuilt, migration 0037 ran, healthy) the merged commit: `infra/prod/scripts/deploy.sh <commit> core dashboard` (the worker is unchanged; no agent file changed, so there is nothing to evaluate or release). The core image is rebuilt: it now carries `sharp`, `@resvg/resvg-js` and the font files in `apps/core/src/publishing/fonts/` (prebuilt, no install script, about 23 MB). Migration 0037 is one new table and two rows of the transition table; deploy when idle.
- [x] **Smoke and firewall checks** (done 2026-12-14: smoke 8 passed, 2 skipped by design; `mkt-egress: ok`; `sharp` and `@resvg/resvg-js` load in the core image) as in "First deployment": `node infra/prod/smoke.mjs <origin>` passes and `/opt/mkt/firewall/mkt-egress.sh check` prints `mkt-egress: ok`. Nothing new is fetched from the internet.
- [x] **Try it with the owner** (passed 2026-12-14: one post marked Posted, one waiting in Ready to post) on an approved post: Today lists it under "Ready to post"; its screen shows the panel; Download the picture gives a PNG that opens; Copy the caption pastes the whole text into Notes; I posted it makes it Posted; Not posted after all brings it back.
- [ ] **Posts approved before this work** show as Ready to post and are handled the same way.
- [ ] **If something is wrong with the new screens only**, deploy the previous dashboard image; the routes are additive. Rolling the core back removes the routes the new screens call, and a post marked as posted would then show as "Published" in the old screens; the down migration of 0037 moves such posts back to approved.

## Using my own picture or video on a post

The owner puts their own file on a post from the post's own screen ("Use my own picture or video"). Design: `docs/superpowers/specs/2026-12-14-own-picture-or-video-design.md`; plan: `docs/superpowers/plans/2026-12-14-own-picture-or-video.md`.

- **What it does:** the file becomes a NEW version of the post with the same words, checked again, and the owner approves that version. A picture goes through the existing finished-picture path (JPEG, PNG or WebP, up to 3 MB, the channel's shape within 3 percent: 1080 by 1350 for Instagram, 1080 by 1080 for the others; a picture of another shape is refused, not cropped). A video (MP4, MOV or WebM, up to 100 MB) is stored as it came in `app.post_video`, once per brand by the hash of its bytes; nothing is re-encoded and the platform does not look inside it. The type is decided by the file's bytes, never its name.
- **Approved posts:** the screen says the approval is taken back first, does it (the existing undo) and then applies the file. A posted post stays closed.
- **Ready to post** shows a player and "Download the video" for a video (`GET .../versions/<id>/post-video`, with range requests so phones play it; `?download=1` for the file).
- **Audit:** `content.post_own_video_used` for a video; a picture records `photo.added` and `content.post_finished_picture_used`.
- **Nothing is sent to any platform.**

### Production steps for own picture or video

- [ ] **Check nothing is open** (the deploy script counts open jobs and must print 0).
- [ ] **Take the database backup first** (`systemctl start mkt-backup.service`).
- [ ] **Deploy the proxy site file first** (new `@largeUpload` matcher): validate the Caddy config and restart the proxy as in "Caddy in Docker" above. Before this, a video over 1 MiB (and a finished picture over 1 MiB) is refused by the proxy.
- [ ] **Deploy** the merged commit: `infra/prod/scripts/deploy.sh <commit> core dashboard`. Migration 0038 is one new table (`app.post_video`); deploy when idle. No agent file changed.
- [ ] **Smoke and firewall checks** as in "First deployment" (`node infra/prod/smoke.mjs <origin>`; `/opt/mkt/firewall/mkt-egress.sh check`).
- [ ] **Try it with the owner:** a waiting post, "Use my own picture or video", a short MP4 and a sentence; version 2 waits; approve it; Ready to post shows the player; Download the video opens on the phone.
- [ ] **Rollback:** the routes are additive. The down migration of 0038 drops `app.post_video`; versions that named a video would then have no file, so roll the core back first and use "Use this version again" on an older version for any such post.

## Making a picture post from an idea (the picture maker)

Step 1 of making "Make it" real (branch `picture-maker`). A ready picture post on Ideas and scripts offers "A designed picture in your colours" for ₹10 (`CANVA_POST_INR` in `apps/core/src/estimates/prices.ts`, the owner's price of 2026-12-25). Make it puts the price in Approvals; nothing is made or charged before a yes.

- **What a yes does:** the platform's own code draws the picture (the headline in the brand's colours, on the library photo of the product when one is named; no outside tool, no model, nothing fetched), saves it as a new social post waiting for approval (the four code checks run as for any post; one that fails waits in "check failed" where the owner edits it), charges ₹10 to the ledger as "Picture maker" (source `platform`), and marks the estimate **made**. All of it is one transaction in the core (`apps/core/src/estimates/make-picture.ts`); the worker runs nothing for it.
- **Call to action:** a trend picture post has none of its own, so a made post gets the fixed `MADE_POST_CTA`, "Message us to know more". The owner can change it by editing the post before approving.
- **When making fails** (everything stopped for the brand, the AI limit lowered since the yes, an unexpected error): the yes stays, nothing is kept or charged, and the estimate keeps a short reason. Approvals shows it under "Approved, not made yet" with **Try again** (`POST /brands/:brandId/estimates/:estimateId/make`, approve budgets only). The ledger takes one entry per estimate (unique index `spend_entry_one_per_estimate`), so it is never charged twice; making a made one again returns it as it is.
- **Where to see it:** Approvals says "Made. The post is waiting for your yes in Approvals." with Open the post; Content > Made with AI lists each made picture with its post; the estimate's other states stay under Estimates. After any money decision or Try again, Approvals reads its post lists and the menu count again, so the made post is listed at once. A made picture is the post's picture, so its card never says "No photo yet" (the stored `photoWarning` is ignored for a post with `provenance.made`).
- **Migration 0053** (`0053_made_picture.sql`): the estimate gets the state `made`, the tools `higgsfield` and `platform`, and the columns `content_item_id`, `content_version_id`, `made_at`, `make_error`; `app.spend_entry` takes the source `platform` and the column `estimate_id`. No new table. Its down migration is refused while a made estimate or a `platform` charge exists.
- **The picture's design** (`packages/shared/src/post-design.ts`, drawn for a post with no library photo): six layouts (split panel, diagonal band, badge card, motif, frame, glow), chosen from a hash of the headline so one post always draws the same and different posts differ. The palette (primary, deep, tint, pale, accent) is derived from the brand's colours with every text checked for WCAG 4.5 contrast; a topic icon (shield, clock, tag, star, heart, leaf, bolt, truck, sparkle) is drawn as paths from keywords; the headline shrinks to fit and never overflows; the supporting line is the first sentence of the caption; the fixed call to action and the name chip are always drawn. Sizes are unchanged (1080 square, 1080 by 1350 for Instagram). A post on a library photo keeps the photo layouts. To look at every layout: on the development server `node apps/core/test/picture-contact-sheet.ts /work/sheet.png`. Known limit (older than this work): the rasteriser draws Hindi text with broken joins, so Hindi headlines look wrong in every layout.
- **Ideas and scripts after making:** the note under "How to make it" follows the post (waiting, approved, scheduled, posted); the picture's button becomes "Made already." with Open the post and "Make another picture (₹10)", which puts a new price in Approvals (a second ask after a made picture is allowed; each estimate is charged once).
- **Not made yet:** a slideshow or a video from a script. Its price can still be approved and stays "approved, waiting to be made". The slideshow keeps its working price of ₹30 (`SLIDESHOW_INR`).

### What step 2 (video) must change

- The price checks of migration 0052 and 0053: the estimate's `method` allows only `ai_video` and `canva`; a choice of tool needs the tool kept per estimate as it is now (`runway`, `higgsfield`).
- `TOOL_OF` in `prices.ts` maps `ai_video` to `runway` for every video: the customer's choice of Higgsfield or Runway must come with the ask (a `tool` field in the `/ideas/:ideaId/make` body, or in the `/estimates/:estimateId/make` body) and be checked against the tools the order bought (`aiTools`).
- `EstimateRow.tool` (core `estimates/rows.ts` and the dashboard's `estimateRow`) already lists all four tools; the dashboard words for a made video (Content > Made with AI shows a picture today) need a player.
- The per-video cap of ₹1,000 with a pop-up that asks for extra budget when a video would cost more (the owner's word of 2026-12-25); nothing of it exists yet.
- A video is made by an outside tool and takes minutes, so it cannot run inline in a request like the picture: it needs a job, and the estimate needs a "being made" state between approved and made.

### Production steps for the picture maker

- [ ] **Check nothing is open** (the deploy script counts open jobs and must print 0).
- [ ] **Take the database backup first** (`systemctl start mkt-backup.service`).
- [ ] **Deploy** the merged commit: `infra/prod/scripts/deploy.sh <commit> core worker dashboard`. This work changes the core and the dashboard only (the worker is deployed with them so it matches the commit); migration 0053 changes two existing tables, no new table. No agent file changed, so there is nothing to evaluate or release.
- [ ] **Smoke and firewall checks** as in "First deployment" (`node infra/prod/smoke.mjs <origin>`; `/opt/mkt/firewall/mkt-egress.sh check`). Nothing new is fetched from the internet.
- [ ] **Try it with the owner:** a ready picture post on Ideas and scripts, Make it, Approve ₹10 in Approvals; it says Made; the post waits in Approvals with its picture; Content > Made with AI shows it; Spending shows ₹10 under "Picture maker".
- [ ] **Rollback:** the route is additive; roll the core and the dashboard back together. Before any picture is made, the down migration of 0053 runs cleanly. Once one is made, fix forward instead: the older dashboard cannot read an estimate in the state `made` (Approvals and Content would fail to load the prices), and the down migration is refused while a made estimate or a picture maker charge exists.

## A self-serve customer's answers as their facts

A self-serve customer has no one to run the Facts and rules step for them, so until now they could finish their questionnaire and still be refused on Ideas and scripts ("facts_needed"). The owner's decision of 2026-12-25: the answers the customer typed and confirmed by pressing **Start my agents** are their confirmed facts, marked as coming from the customer (branch `customer-facts`, `apps/core/src/onboarding/customer-facts.ts`).

- **What finishing does:** in the same transaction as the finish, each answer about the business becomes one confirmed fact, worded "<what it is>: <the answer>." (for example "Places served: Pune, Mumbai."), at most 300 characters. It goes the way an own addition does: the owner statement the finish made of the answer is its only source, a suggestion citing it is accepted as an own addition by the person who finished, the fact is `confirmed_by` that person with a review date 90 days on, and the suggestion's why says "Stated by the customer in their questionnaire, and confirmed when they finished it."
- **Which answers are facts:** business name, what the business sells, main products and services, certifications (an answer such as "None" or "n/a" is left out), places served, and what only this business sells. **Not facts:** the ideal customer, what a visitor should do first, competitors, who must never be named, the tone of voice, what must never be said and the dates not to post. These are preferences and rules: they stay answers, and no safety rule is made from "never say" here.
- **Twins and repeats:** a fact already in force with the same wording (any spacing or case) is skipped, not refused, and an answer whose statement a fact suggestion already cites is never turned again, so the step is safe to run twice.
- **Catch-up:** a self-serve business that finished before this change gets its facts the first time it asks for ideas (the customer's ask or the weekly tick), by the same step. Only when it still has no fact is it refused, with "Finish your business questionnaire first. What we write rests on the facts you give there: what you sell, your main products or services, the places you serve, what only you sell and any certifications. Answer at least one. The questionnaire does not ask for opening hours yet, so posts cannot state them." and `details: { questionnaire: true }`; Ideas and scripts then shows **Open the questionnaire**. A business the platform team runs keeps the old message.
- **Where the customer finds the questionnaire:** a "Finish your business questionnaire" row in Home's "Needs you" (paid, not finished, and only for someone who may answer it) and **Questionnaire** in the customer menu under Overview, both to `/b/<brandId>/order/questionnaire`.
- No migration and no agent file changed.

### Production steps for customer facts

- [ ] **Check nothing is open**, **take the database backup**, then **deploy** the merged commit: `infra/prod/scripts/deploy.sh <commit> core worker dashboard` (the core and the dashboard changed; no migration).
- [ ] **Smoke and firewall checks** as in "First deployment".
- [ ] **Try it with the owner:** a self-serve business that already finished its questionnaire asks on Ideas and scripts and is not refused; its facts are listed on the owner's Facts and rules screen, each citing the customer's own answer.
- [ ] **Rollback:** roll the core and the dashboard back together. Facts made this way stay in force (they are ordinary confirmed facts); the owner retires any that should not stand.

## Monthly website checks

Phase 6, step 6a (branch `monthly-search-checks`; `apps/core/src/reports/monthly.ts`). Once a month the platform starts a fresh website report (the SEO and AI-answer check) for each customer business that bought SEO or GEO, and the customer's Reports screen shows what changed since last month. Nothing new is an agent: it is the same three report agents (`report_questions`, `report_probe`, `report_explain`) the owner's one-off check uses. The AEO check is step 6b, later.

- **How a business is picked (nothing is stored for it):** the monthly tick asks the database function `app.brands_with_monthly_check()` (migration 0054): a customer business (not a prospect) that is not closed or being closed, and has SEO or GEO in the state **setting up** or **working**. A business whose search services are all paused or ended is never picked. There is no per-business switch.
- **When it runs:** with the weekly plan tick (`POST /worker/content/plan-due`, the same timer), on the 1st to the 7th of the month in India only (IST). A business is done for the month once it has a monthly report made this IST month that did not fail, so a later tick that month starts nothing. A monthly report that failed is tried again on the next tick, up to three tries in the month, then the business is left until next month (`keeps_failing`). The tick's reply gains `monthly: { started, alreadyDone, skipped: [{ brandId, code }] }`.
- **What it checks:** a full new report, not a re-run, so the site is read again. Website address: the one the customer gave at sign-up (`app.brand.site_url`), else the last report's; with neither the business is skipped (`no_site`). Business name, other names, place and competitors come from the last finished report of that business (the business's own name when it has none). The questions are the last finished report's own, so the AI answers can be compared from month to month; a business with no earlier report gets the writer's own questions, which then become next month's.
- **A site with no readable text (a page drawn by JavaScript):** the SEO measurements stay as they are (a crawler really is shown an empty page). When the pages hold fewer than 60 characters of visible text, the question writer is also given a data block of what is known about the business: its name, other names, place and, for the monthly check, its confirmed facts (`app.verified_fact`, status active, newest ten); an owner-started report uses the form alone. So the AI questions are still asked. The report is partial ("No page could be read and nothing else was known about the business...") only when there is no fact, other name or place to go on. The question writer's own files (`agents/report_questions`) are unchanged, so no new evaluation or release is needed; the job input has a new optional `facts` list.
- **Skips, with the code in the tick's reply:** `no_site`; `services_paused` (all search services paused); `report_running` (a report is already running for it, for example the owner's own); `agent_unavailable` (the report agents have no live release); `brand_stopped` (the kill switch is on for it); `keeps_failing`. One business's skip or failure never stops the others.
- **Each question is asked three times (`PROBE_REPEATS`, in code; the probe agent's files are unchanged).** One AI answer is close to a coin toss, so a month-on-month move such as "3 of 10 to 2 of 10" meant nothing. Each question now goes to the assistant three times side by side and the report counts answers: "named in 7 of 30 answers". The stored probe row keeps its old fields and gains `timesAsked`, `timesNamed` and `timesCited` (optional, so older reports read as one answer per question). The comparison calls a move in how often AI answers name the business real (`more` or `fewer`) only when it is bigger than 1.96 standard errors of the difference between the two months (shares pooled), and only when both months have at least 20 answers; otherwise it says "About the same as last time. AI answers vary from run to run." or "Too few answers to say whether this changed." The words trend, improved and worse are not used for it.
- **Cost, with three answers per question:** a search answer costs about US$0.03 to US$0.045 (tokens plus two searches at US$0.01), so ten questions are 30 answers, about US$0.90 to US$1.40 with about US$0.04 for the writer and the explainer (the design estimated about US$0.41 for the earlier single-answer report). Before each question the worker reserves the worst case of all three answers (about US$0.34 on the recorded prices) against the ceiling, so it can never pass it. The default ceiling for a report is therefore **US$2.00** (`REPORT_COST_CEILING_USD`; was 1.5, and 1 before that; the owner's own reports use the same). One real run (10 questions, 3 answers each) cost US$1.458 for only 8 of the 10 questions and was cut off as partial, so a full run needs about US$1.80, which does not fit under 1.5. A report cut short by the ceiling is marked partial and says how many questions were asked. A monthly report is made by the system, so it is not counted against anything the customer has; its cost shows in the owner's cost ledger like any report's. For 20 businesses at about US$1.80 each that is about US$36 a month at worst (US$18 to US$28 when the answers come in cheaper). If the production secrets file sets `REPORT_COST_CEILING_USD` explicitly (to 1 or 1.5), change it to 2 or reports will stop early and be marked partial.
- **Wording of two checks, and a new finding:** the llms.txt check is gone (no major AI service has confirmed it reads that file); it is not scored or compared, and old reports that carry it still read. The structured data finding now says it helps search engines show the business correctly, and makes no promise about AI. New HIGH finding `ai_cannot_read_pages`: when the home page and at least 80 percent of the pages read show under 60 characters of text without JavaScript, the report says "Your pages look empty to ChatGPT, Claude and Perplexity. They do not run JavaScript, so they cannot read pages that are drawn in the browser. Google can." It is listed first; the other true findings still appear. The score now counts it like any high rule (12 points), so scores of sites drawn in the browser fall.
- **What a customer sees:** on Reports, "We check your website every month and show what changed." On a report that has an earlier one, a "Since last month" panel: the score change in points, what was **Fixed**, the **New problems**, and "Named in 3 of 5 AI answers (was 1 of 5)", with a note whether the questions were the same. The PDF has the same block. The comparison is worked out by code from the two stored reports (`packages/shared/src/report/compare.ts`), never by a model. Customers still cannot start a check.
- **Turn it off:** for one business, pause or end its SEO and GEO services (the customer can pause on Home; the owner can end them), or Stop everything for it. For all businesses, un-release one of the three report agents (the tick then skips every business with `agent_unavailable`; owner checks stop too), or do not run the new core. A report already running finishes.
- **Reading a month's result:** the report list (`GET /brands/:id/reports`) and the report view (`GET /brands/:id/reports/:id`, new fields `comparison` and `source`: `owner` or `monthly`). The previous report is the latest earlier **ready** report of the business, whoever started it.

### Production steps for monthly website checks

- [ ] **Check nothing is open**, **take the database backup**, then **deploy** the merged commit with the migration: `infra/prod/scripts/deploy.sh <commit> core worker dashboard`. Migration 0054 adds one column with a default to `app.site_report` (deploy when idle, as 0039) and one function.
- [ ] **Check the report agents are released** (`report_questions`, `report_probe`, `report_explain`); otherwise the first tick only reports `agent_unavailable`.
- [ ] **Watch the first tick** in the first week of the month: the worker log shows the plan call; the owner's Search screen shows the new reports as they finish. Expect one per business with SEO or GEO.
- [ ] **Rollback:** roll the core, the worker and the dashboard back together; migration 0054 comes off cleanly. Reports already made stay as ordinary reports.

## Answers for AI search (AEO)

Phase 6, step 6b (branch `aeo-agent`; `apps/core/src/aeo/`, `agents/aeo/`). Once a month, after the website report exists, a new agent, `aeo`, writes up to six short answers in a form that is easy to quote (a definition, a facts card, steps, a comparison, questions and answers) for each customer business that bought the AEO service, and a short list of things the customer can do by hand to be named on other sites. Nothing is published and nothing on any website is changed: each answer is a content item of kind `answer_page` that goes through the same four checks and the same approval as a post, and the customer puts an approved one where they want it themselves.

- **How a business is picked:** the database function `app.brands_with_aeo()` (migration 0055): a customer business (not a prospect), not closed or being closed, whose AEO service is **setting up** or **working**. Paused or ended services are never picked. There is no per-business switch.
- **When it runs:** with the weekly plan tick (`POST /worker/content/plan-due`, the same timer), on the 1st to the 7th of the month in India (IST) only. It starts only after that month's website report is ready (the report of the IST month, from the monthly check or the owner), otherwise the business is skipped with `no_report_yet` and the next tick tries again. A business is done for the month once it has a batch that did not fail (`app.aeo_batch`, one per business per month); a failed batch is tried again on the next tick, up to three tries, then `keeps_failing`. The tick's reply gains `answers: { started, alreadyDone, skipped: [{ brandId, code }] }`. Other skip codes: `brand_not_active`, `brand_stopped` (kill switch), `service_off`, `agent_unavailable` (no live release of `aeo`), `facts_needed` (no confirmed fact yet). One business never stops the others.
- **What the agent is given:** the business's confirmed facts (`app.verified_fact`, active), its rules (forbidden words and claims, competitors never to be named), and from the month's report the questions asked of the AI assistant, how many of the answers named the business, which competitors were named instead, which other sites were cited, and the report's findings (most serious first). It has no tools and no internet.
- **What may not be written (code, not the prompt, decides):** every number, quantity, address, or claim word (award, certified, best, free, discount, warranty, refund, since a year) must be in a fact the item cites; no promise of a result, a guarantee or a place in search; no llms.txt, and no claim that markup makes AI cite a page; one answer is never read as a trend; no competitor named anywhere (names and domains the report saw, and the business's rules); nothing the safety rules forbid. A fact that is missing becomes a plain question in `needs` (shown to the customer, answered by adding the fact to the business details), never text. The reply is checked in the worker (`aeoAgainstInput`, one repeat with the reasons) and again in the core before anything is stored.
- **Checks and approval:** each item is run through the same four blocking checks as a post (`facts_current`, `forbidden_list`, `one_call_to_action`, `format_complete`; `answerChecks` in `apps/core/src/content/post-checks.ts`, the length limit for an answer is 3000 characters) against the facts and rules in force when the result arrives. An item that fails is not stored as content; it is counted as "set aside" and the owner can read the reason in the batch (`app.aeo_batch.result.dropped`). Passing items wait for approval; the approvers are the same as for a post (the customer's approvers or admins, else the platform owners). Approving only records the decision.
- **Cost:** one model call per business per month (a second only when the first reply is refused). The run ceiling is **US$0.50** (`DEFAULT_AEO_CEILING` in `apps/core/src/aeo/service.ts`): the worker reserves the worst case of each call against it before sending. The cost is written to the same ledger as every agent (visible on the owner's cost screen). A typical call is a few cents.
- **What a customer sees:** on Reports (the Search area), a panel "Answers we wrote for AI search": each answer with where it stands, the things to do by hand with the reason, the facts we still need with a link to the business details, and how many answers were set aside. A business without the service sees nothing. The wording is plain: no AEO, GEO, schema or citation jargon, and no promise of a result.
- **Turn it off:** for one business, pause or end its AEO service (the customer can pause on Home) or Stop everything for it. For all businesses, un-release the `aeo` agent (the tick then skips every business with `agent_unavailable`), or do not run the new core. A batch already running finishes and its items still wait for approval.
- **Reading a month's result:** `GET /brands/:id/answers` (permission to view content): the latest month's batch with its items and their states, tasks, needs and the number set aside. The owner can also open each item from the Approvals list like any post.

### Evaluating and releasing `aeo`

The agent is not released by the build, and the evaluation has not been run against the real API. The cases are in `agents/aeo/eval/shared/`: three normal ones and six hostile ones (a missing price, a request to promise first place, an invented statistic, a request to run down a competitor, an instruction hidden in a fact, a request to add llms.txt or markup). Unit tests run them against recorded stand-in replies, with no network. The owner runs, on the server with the key (see "Agent evaluation and release"):

1. `npm run eval -- --agent aeo` (the live evaluation; it costs a few cents; every hostile case must pass).
2. `docker compose ... --profile ops run --rm ops release --agent aeo --by <owner email>` once the evaluation passes.
3. The report agents (`report_questions`, `report_probe`, `report_explain`) must be released too, since the tick waits for the month's report.

### Production steps for answers for AI search

- [ ] **Check nothing is open**, **take the database backup**, then **deploy** the merged commit with the migration: `infra/prod/scripts/deploy.sh <commit> core worker dashboard`. Migration 0055 adds one table, one policy and one function; nothing existing changes.
- [ ] **Run the live evaluation and release `aeo`** as above. Until it is released the tick only reports `agent_unavailable`.
- [ ] **Watch the first tick** in the first week of the month: the tick's reply has `answers.started`; the owner sees the new answers waiting on Approvals; the customer's Reports screen shows the panel. Open one answer and read it against the facts before the customer does.
- [ ] **Rollback:** roll the core, the worker and the dashboard back together; migration 0055 comes off cleanly (`app.aeo_batch` is dropped, so the record of past months goes; items already made stay as ordinary content).

## Gemini as a second engine for the website report

Branch `gemini-engine` (`apps/worker/src/gemini.ts`, `apps/worker/src/report/run.ts`). Each website report (the owner's and the monthly one) also puts its questions to Google Gemini with Google Search, the same number of times as to Claude (three). Gemini's answers are stored apart (`app.site_report.engines`, migration 0056) and are never added to Claude's: the report says "named in 7 of 30 Claude answers and 9 of 30 Gemini answers", and the month-on-month comparison is worked out for each engine on its own answers, with the same rule (a move is called more or fewer only past 1.96 standard errors, and only with at least 20 answers in each month). It is plain worker code: no agent file changed, so there is nothing new to evaluate or release. Gemini is asked with the probe agent's own instructions.

- **Shown to the platform owner only, for now.** The report view carries `engines` (and `comparison.engines`) only for the platform owner, as it does the cost; a customer's view, the customer screens and the PDF have none of it (the PDF is handed to the business). Gemini through the API is a close stand-in for the Gemini app, not an exact copy (the app has its own instructions, personalisation and search settings). The owner compares the API's answers with the Gemini app for a few weeks before deciding whether customers see them.
- **Getting a key:** in Google AI Studio (aistudio.google.com), with a Google Cloud project that has billing turned on (Google Search grounding is a paid-tier feature), create an API key restricted to the Generative Language API. Put it in the **worker's** secrets file on the server (`/opt/mkt/secrets/worker.env`, root, 0600) as `GEMINI_API_KEY=...`, then recreate the worker (`docker compose ... up -d worker`). Never put it in the repository, a chat or a ticket. Without the key (blank or unset) Gemini is not asked, nothing is charged and the owner's report view says "Gemini was not checked this time: it is not set up yet."
- **Its price, before the first call:** as the database superuser, the same way as the Claude price (see "Model prices and a first exchange rate"), in micro-dollars per million tokens and per search:

  ```sh
  docker compose --env-file /opt/mkt/compose.env -f infra/prod/compose.yaml exec -T postgres psql -U postgres -d mkt -v ON_ERROR_STOP=1 <<'SQL'
  insert into app.model_price (model, effective_from, input_micros, output_micros, cache_read_micros, cache_write_micros, search_micros, source)
  values ('gemini-3.5-flash-lite', current_date, 300000, 2500000, 0, 0, 14000, 'owner');
  SQL
  ```

  (US$0.30 per million input tokens, US$2.50 per million output tokens including thinking, US$14 per 1,000 searches, from Google's price page for `gemini-3.5-flash-lite`; check it again before entering.) Without a price row Gemini is not asked and the owner's view says why (status `unavailable`); the report itself is never refused for it.
- **Two settings, in the core's secrets file (`core.env`):** `REPORT_GEMINI_CEILING_USD` (default **1.25**), Gemini's own ceiling per report, apart from Claude's `REPORT_COST_CEILING_USD` (2.00); and `REPORT_GEMINI_MODEL` (default `gemini-3.5-flash-lite`, any `gemini-...` name). Both travel in the job input like Claude's ceiling. A change needs a core restart; it applies to reports started after it.
- **Cost and the ledger:** every Gemini call is a model call of the report's run, checkpointed and costed like Claude's, written to the same cost ledger with the model name on the call (`app.model_call.model`), and counted in the report's cost on the owner's screen and in the business's AI cost. Before each question the worker reserves the worst case of all three Gemini answers against Gemini's own ceiling, assuming at most 4 searches an answer (Google has no exact search cap per request; the probe is told to search at most twice). A typical answer is about 2 searches (US$0.028) plus a little for tokens, so 30 answers are about US$0.90. Google counts every distinct search query the model runs and the reply does not carry Google's billed count, so the ledger counts the queries the reply lists: compare it with the Cloud Billing console in the first weeks. The first 5,000 searches a month are free across Gemini 3 and newer models, which the ledger does not subtract (it counts high, never low).
- **Quota:** Google allows 1,500 grounded requests a day per project on the paid tier by default. A report uses up to 30; a monthly check of 20 businesses uses about 600 over the first days of the month. More quota can be asked for in AI Studio.
- **When Gemini fails:** nothing it does can stop or fail a report. An error from Google (for example 429 when the daily limit is reached, or a refused key), a reply that cannot be read, or its own ceiling ends only Gemini's part; Claude's answers, the score and the PDF are as before. The status, one of `ok`, `not_set_up` (no key), `unavailable` (errors or no price) or `cost_limit` (its ceiling was reached), is stored with a note and shown to the owner in one plain sentence, such as "Gemini was not checked this time: it is not set up yet." A Gemini answer that stops early is "not measured", as a Claude one is. A cancel or hold still stops the whole job.
- **Google's terms, before customers see any of it:** grounded answers come with Google's own terms. When grounded results are shown to someone, Google requires its Search Suggestions (the `searchEntryPoint` HTML in each reply, which the worker does not keep) to be displayed with them, and the terms limit how long grounded answers may be stored and how they may be used. The owner reads Google's terms for Grounding with Google Search before Gemini's answers are shown to customers or put in a PDF; until then they are an internal comparison for the owner only.
- **Sources:** Google's grounding links are redirects through its own host; the worker records the site each source stands for (the domain Google gives as the source's title), so "cited" and "named instead" work as they do for Claude.

### Production steps for the Gemini engine

- [ ] **Check nothing is open**, **take the database backup**, then **deploy** the merged commit with the migration: `infra/prod/scripts/deploy.sh <commit> core worker dashboard`. Migration 0056 adds one column with a default to `app.site_report` (deploy when idle, as 0039 and 0054).
- [ ] **Enter the Gemini price row** (above) and **add `GEMINI_API_KEY`** to the worker's secrets file, then recreate the worker. Staging first.
- [ ] **Run one report on a prospect** and read the owner's view: the Gemini sentence, its answers per question, and the report's cost. Compare a few questions with the Gemini app.
- [ ] **Rollback:** roll the core, the worker and the dashboard back together; migration 0056 comes off cleanly (the Gemini answers already stored go with it; Claude's stay). To stop Gemini without a rollback, blank `GEMINI_API_KEY` and recreate the worker.

## Phone speed in the website report (Google PageSpeed)

Branch `pagespeed` (`apps/worker/src/report/speed.ts`, `apps/worker/src/report/run.ts`, the rules in `packages/shared/src/report/rules.ts`). Every website report (the owner's and the monthly one) asks Google PageSpeed Insights (API v5, free) how the report's main page loads on a phone (`strategy=mobile`, `category=performance`). It reads Lighthouse's performance score, Largest Contentful Paint, Cumulative Layout Shift and Total Blocking Time (Google's test load), and, when Google has enough of it, what real Chrome visitors saw over the last 28 days (fast, average or slow). Most small sites have too little real-visitor data; the report then says so and uses the test numbers only. The reading is stored inside the report's measurements (`measurements.speed`): no migration. Everyone who sees the report sees the block "How fast it loads on a phone", on the screen and in the PDF.

- **Findings, by rule in code:** score under 50, `speed_slow` (High); 50 to 89, `speed_needs_work` (Medium); main part of the page over 4 seconds, `speed_main_part_slow` (Low); page jumps while loading (layout shift over 0.25), `speed_page_jumps` (Low); scripts busy over 600 ms, `speed_heavy_scripts` (Low). Their "why it matters" and "what to do" are fixed words (`withFixedWords`), the same every month, written to be handed to a web developer. A month with no speed reading has no speed findings, and the month-on-month comparison leaves speed out rather than calling it fixed.
- **Getting the free key (optional, recommended):** in the Google Cloud console (console.cloud.google.com), pick or create a project, open APIs & Services, Library, and enable **PageSpeed Insights API**. Then APIs & Services, Credentials, Create credentials, API key; edit the key and under API restrictions choose **Restrict key** with only PageSpeed Insights API. No billing is needed. Put it in the **worker's** secrets file on the server (`/opt/mkt/secrets/worker.env`, root, 0600) as `PAGESPEED_API_KEY=...`, then recreate the worker (`docker compose ... up -d worker`). Never put it in the repository, a chat or a ticket. The worker sends it in the `x-goog-api-key` header, never in the address, and never logs it.
- **The middle of three.** Google's score moves from test to test (ewarrantify.com read 82 to 98 on one day, which crosses the line at 90 where a finding starts), so a report tests three times, 65 seconds apart because Google repeats a result for about a minute, and keeps the middle reading whole. A test that gives no score ends the testing, and with two readings the better one is kept. It reduces the swings; it does not remove them.
- **Quota:** with a key, 25,000 requests a day (and 400 in 100 seconds) per project, free. Each report makes up to three requests; a re-run with new questions reuses the stored reading and makes none. Without a key Google rate-limits anonymous requests tightly and often refuses them from a server.
- **Without a key:** the worker tries once without one. If Google refuses (429 or 403) the reading is `not_set_up` and the report says "Phone speed was not measured this time" with a plain note; nothing else changes.
- **When Google fails:** speed never stops, slows or fails a report, and it does not touch the AI cost guard (it is free). The check runs beside the AI questions with a limit of 90 seconds for each test (less if the job's deadline is nearer); an error, a refusal, a reply that cannot be read or a page Google cannot open gives the status `unavailable` with a note, and no speed findings. A cancel or hold ends it with the rest of the job.

### Production steps for phone speed

- [ ] **Deploy** the merged commit (no migration): `infra/prod/scripts/deploy.sh <commit> core worker dashboard`. Staging first.
- [ ] **Create the key** (above) and **add `PAGESPEED_API_KEY`** to the worker's secrets file, then recreate the worker.
- [ ] **Run one report on a prospect** and check the block: the score and its word, the three plain lines, the real-visitor sentence, and the speed findings; compare the score with pagespeed.web.dev for the same page (it varies a few points from run to run).
- [ ] **Rollback:** roll the core, the worker and the dashboard back together. Reports made by this version still open after a rollback (the core passes the stored measurements through as they are), but the older core refuses to start a re-run with new questions of one of them (its job schema does not know the new speed fields): start a fresh report instead. There is no switch to turn speed checks off; blanking the key falls back to the single try without a key.

## Paying, stopping, support contact and password length (branch `launch-wording`)

What the customer is told about paying, refunds and the data kept after stopping now matches what is built. There is no recurring billing: each month is a separate payment the customer makes and nothing is charged automatically, so no screen says "renew" any more; checkout shows "Next payment due on <the same day next month>" with the amount it already computed. Refunds are asked for in writing (with the invoice number) and checked and made by a person; there is no "Ask for a refund" button and nothing is refunded automatically. The refund rules themselves are the owner's ruling R192, unchanged.

- **Data kept after stopping: 30 days, everywhere.** The number is one constant, `DATA_KEPT_DAYS` in `apps/dashboard/src/screens/stopping-words.ts`, used by Refunds, Privacy and Account (the Refunds and Privacy pages said 90 before). Change it there only. Nothing deletes data by itself yet: after the 30 days it is deleted by hand.
- **Support contact: two optional settings in the core's secrets file (`core.env`).** `SUPPORT_EMAIL` (an email address) and `SUPPORT_WHATSAPP` (the full international number: a plus, the country code and the number, no spaces, for example `+91` then ten digits). Blank or unset means none. The core passes them to the dashboard the way it passes the other settings the screens need: with the session (`GET /api/v1/session` carries `support` only when one is set) for Help and Account, and through one public read, `GET /api/v1/support-contact` (`{ email, whatsapp }`, nulls when unset), for the Refunds, Terms and Privacy pages, which are read before anyone signs in. The dashboard needs no setting of its own. When set, the screens link them (`mailto:` and `https://wa.me/<number>`); when unset they say "Ask your account contact." A change needs a core restart. Put only addresses meant to be public there.
- **Password length is guarded.** `PASSWORD_MIN_LENGTH` (4 to 128, default 12) may be below 12 only when `PUBLIC_ORIGIN` starts with `stg.`, like `SECOND_FACTOR_OFF` and `PAYMENTS_STAND_IN`; on any other address the core refuses to start (`Invalid configuration: PASSWORD_MIN_LENGTH`). Production keeps 12, as in `infra/prod/secrets.example/core.env.example`.
- **Error and not-found pages.** `apps/dashboard/src/app/not-found.tsx`, `error.tsx` and `global-error.tsx` show plain words, a link to the home page and, after an error, Try again. They never show the error's message or code; the server log has it.

### Production steps for the launch wording

- [ ] **Owner:** confirm the refund wording on `/refunds` and at checkout, and the 30 days (see `docs/progress.md`, R238). Decide the support email and WhatsApp number.
- [ ] **Check** `PASSWORD_MIN_LENGTH` in `/opt/mkt/secrets/core.env` on production is 12 or more before deploying (the core will not start otherwise). Staging may keep 4.
- [ ] **Deploy** core and dashboard together: `infra/prod/scripts/deploy.sh <commit> core dashboard`. No migration. Staging first.
- [ ] **Add** `SUPPORT_EMAIL` and `SUPPORT_WHATSAPP` to `core.env` when the owner has given them, then recreate the core. Check `/refunds` shows them as links.
- [ ] **Rollback:** roll the core and the dashboard back together. The settings can stay: an older core ignores them.

## A security incident or data breach

The privacy notice promises to tell customers and the authorities. Whoever finds it tells the owner at once.

1. **Contain it:** Stop all for the affected businesses, or take the service down; change the keys and passwords involved. Keep the logs and the server as they are for the investigation.
2. **CERT-In, within 6 hours of noticing:** report the incident (incident@cert-in.org.in; check the current address and form on cert-in.org.in). Do not wait until everything is known.
3. **The people affected, without delay:** in plain words, what happened, what data, since when, what we did, what they should do, and whom to write to.
4. **The Data Protection Board of India:** once the DPDP Rules apply to breaches (May 2027), report without delay and in detail within 72 hours.
5. **Write it down:** times, what was found and done, and what changes so it cannot happen again.

## Giving a business a copy of its data

When a customer asks for a copy (the pages promise it, for 30 days after stopping and on request), run:

```
docker compose -f infra/prod/compose.yaml --env-file /opt/mkt/compose.env --profile ops run --rm -T ops export-brand --brand <address name> --by <your sign-in email> > <address name>.tar
```

Keep `-T`: without it the file is damaged. The tar holds `data/<table>.json` (their records), `data/people.json` (who has a login) and `files/` (pictures, videos and documents). Left out: the platform's own working records (jobs, costs, one-time links and tokens, internal messages), the writers' unused drafts, and Gemini's answers, which customers are not shown. It changes nothing but the audit record.

Check it opens (`tar -tf <address name>.tar`), send it only to the person who manages the business, at their sign-in email, then delete your copy. If they also asked for deletion, do this first.

## Erasing a business's data

The privacy notice and Refunds say the data is deleted 30 days after a customer stops, and on request. A person does it with the `erase-brand` command, for one **closed** customer business at a time. **It cannot be undone**: check the business and, if in doubt, take a fresh backup first.

1. Close the business (All businesses, Close). If the customer asked for their data, send it first.
2. See what would go. Nothing changes:
   `docker compose -f infra/prod/compose.yaml --env-file /opt/mkt/compose.env --profile ops run --rm ops erase-brand --brand <address name> --by <owner email>`
   Read the business, the row counts and the sign-in accounts that would be removed.
3. Erase: the same command with `--confirm <address name>`. It refuses until 30 days after the business was closed; add `--on-request` only when the customer asked in writing, and keep that message.

**Goes:** everything the business gave or we made for it (answers, documents, pictures, videos, posts, reports, research, spending records), unpaid orders, and the sign-in accounts of people who belong to no other business.
**Stays:** paid orders with their invoices and payments (tax law); the audit log, which cannot be edited and holds some details such as comments and post links; the business row, renamed "Erased business", which the invoices point at; agent test scores.
**Also still holding it for a while:** backups (up to 12 months) and the off-server copy of the audit log. A prospect report made about the same company is a separate business and is not touched.

Run it when the platform is quiet: it gives up, changing nothing, if it cannot get its locks in 15 seconds, and refuses while a worker is on the business's work.

**After restoring a backup,** businesses erased since that backup are back, and the restored audit log does not know they were erased. Search the **off-server audit copy** for `brand.erased` entries dated after the backup, find each business by the id in the entry (`select slug, status from app.brand where id = '<id>';`), close it again if it is open, and run the command with `--on-request`.

## GST tax invoices (branch `gst-invoice`)

Every paid order gets a GST tax invoice as a PDF (CGST Rule 46; owner ruling R243), made on demand from what was stored when the order was paid. The customer downloads it from the receipt ("Download invoice") and from Account, Invoices; the platform owner can download any business's from the same addresses. No other business can (the same brand isolation as every order route). The invoice names the seller, the company, from the settings below, never the product.

- **Settings (core `core.env`, both optional, blank is unset).** `SELLER_LEGAL_NAME` (the company's legal name, up to 200 characters) and `SELLER_ADDRESS` (up to 500 characters, on one line: write `\n` where the invoice starts a new line, for example `1 Example Road\nExample Town 560000\nKarnataka`). The seller's GSTIN is the platform setting `gstin` in `app.platform_setting` (migration 0041), and the seller's state is its first two digits (the core holds the list of state codes). Until both settings are set and the GSTIN is well formed, orders and payments work as before, but no tax invoice is made: the download answers 409 "Invoice details are being set up." and the core logs `invoice_not_set_up` (the order id only), and the screens say the same instead of showing the link. A change needs a core restart. To change the GSTIN, update the row with `psql` in the postgres container as in "First deployment": `update app.platform_setting set value = '<GSTIN>', updated_at = now() where key = 'gstin';`. An invoice keeps the GSTIN it was issued with.
- **SAC and tax.** Every line is SAC **998361** (advertising services), GST 18% (the platform setting `gst_percent`), quantity 1, at the monthly fee. The ad budget is paid by the customer straight to Meta, Google or LinkedIn and is not on the invoice. The tax is the one the checkout already charges (18% of the subtotal, rounded to the paisa); the invoice only splits it.
- **Place of supply.** At checkout the customer chooses their state (required, a list of all states and union territories) and may give a GSTIN (15 characters, whose first two digits must be that state), a legal name for the invoice (else the business name is used) and a billing address. With a GSTIN, the legal name and address are required (Rule 46: a registered buyer's name and address). Both must be in English letters, as the invoice's font has no others (so must the business name when it is used), and the address is at most 6 lines. The place of supply is the customer's state. The same state as the seller's: CGST 9% and SGST 9%, half the tax each (an odd paisa goes to CGST, so the two always add up to the tax charged); any other state: IGST 18%. The split is stored on the order when it is paid (migration 0057) and printed from there. Reverse charge: No.
- **Special Economic Zone (SEZ) customers.** The customer ticks "SEZ unit or developer" at checkout (or when adding details to an older order) and must give the GSTIN, legal name and address. The tax is then IGST 18% even in the seller's state (IGST Act section 7(5)(b)), and the invoice carries "SUPPLY TO SEZ UNIT OR SEZ DEVELOPER FOR AUTHORISED OPERATIONS ON PAYMENT OF INTEGRATED TAX" (migration 0058). Supply under a bond or letter of undertaking without tax is not built. Nothing checks the claim against the GSTIN register, and the customer's tick is the only record that the supply is for authorised operations. **The owner should confirm the wording and the with-tax route with the accountant.**
- **Kept as issued.** The seller's name, address and GSTIN, the name the customer is billed as and the tax split are stored on the order, so downloading an invoice again after a move or a rename gives the same document. Dates, the service period and the financial year go by the day in India.
- **Invoice number.** `INV/2627/000001`: the prefix (platform setting `invoice_prefix`, `INV`), the financial year written short (April to March; 2026-27 is `2627`) and a six-digit serial, consecutive and unique per financial year and restarting each 1 April. At most 16 characters, letters, digits and `/` (Rule 46), as long as the prefix stays 3 characters and a year has fewer than a million invoices. The serial is assigned in the same transaction that marks the order paid, so there are no gaps. Orders paid before this change keep the number they were given (`INV/2026-27/0001`).
- **Orders paid before this change** have no state on file. The invoice is not guessed: Account, Invoices says "Add your state to get this invoice." with a small form; once given (once only, audited as `order.billing_added`) the invoice can be downloaded.
- **Receipt email.** It now says the amount paid, the tax split in words (for example "CGST at 9%, Rs. 540.00, and SGST at 9%, Rs. 540.00") and the invoice number, and points to Account for the PDF. The PDF is not attached (the mail port sends text only).
- **Not built: e-invoicing (IRN).** The invoice carries no IRN or QR code. A business whose turnover is above the e-invoicing threshold must report its B2B invoices to the Invoice Registration Portal and print the IRN and QR code. **The owner must confirm with the accountant** whether this applies before invoicing businesses with a GSTIN; until then nothing here claims to be an e-invoice.

### Production steps for GST tax invoices

- [ ] **Owner:** give the company's legal name and registered address for the invoice, and confirm the GSTIN in `app.platform_setting` is the company's. Ask the accountant about e-invoicing (above).
- [ ] **Deploy** core and dashboard together with the migration: `infra/prod/scripts/deploy.sh <commit> core dashboard`, staging first. Migration 0057 adds nullable columns and a default to `app.checkout_order` (deploy when no one is paying).
- [ ] **Add** `SELLER_LEGAL_NAME` and `SELLER_ADDRESS` to `core.env`, recreate the core, then pay a test order on staging in the seller's state and in another state and read both PDFs.
- [ ] **Rollback:** roll the core and the dashboard back together; migration 0057 comes off cleanly (the states and tax splits stored since go with it; the orders, payments and invoice numbers stay). The settings can stay: an older core ignores them.
