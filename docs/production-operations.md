# Production Operations Runbook

This runbook covers deploying, operating, backing up, restoring, and responding to incidents for College Code Hub. It is written for the Phase 7 hardened Compose topology.

> **Verification status (2026-12-26):** static Compose validation, clean image builds, base stack and production TLS overlay startup, container health checks, Docker-mode smoke (43 checks), Docker-mode backup/restore drill, Caddy localhost HTTPS redirect/HSTS/nonce-CSP/secure-cookie checks, and proxy-header overwrite checks were executed at runtime on Windows 11 + Docker Desktop (Linux containers/WSL2), **not on a native Linux Docker Engine host**. Real Judge0 CE Isolate execution/five-language/sandbox/resource-limit checks remain **BLOCKED** on WSL2 (cgroup v2/`/box`; five-language probe returned `13 Internal Error`) and public-DNS/ACME TLS issuance was not tested. Native Linux Docker Engine deployment and Judge0 verification remain required before production sign-off; see [`docker-verification.md`](docker-verification.md) and [`roadmap.md`](roadmap.md).
>
> **Final acceptance attempt (2026-12-26):** native Linux Docker Engine was re-checked and remains unavailable (Windows 11 host; only local `npipe` Docker Desktop/WSL2 contexts, no remote Linux Docker/SSH context). Deployment-specific verification in `docker-verification.md` section 12.5 remains **BLOCKED / NOT TESTED**, including Compose deployment, real Judge0 execution, and public ACME issuance. Environment-independent regression was re-run the same day and passed: lint (0 warnings), typecheck, unit 26/240, integration 30/134 (0 skipped), E2E 26, build, smoke 43, local PostgreSQL 18.7 backup/restore drill, Prisma validate/migrate status (7 up to date), and `npm audit` 0 vulnerabilities. No application, security, or Compose changes were made.

## 1. Deployment topology

Production is a single native Linux host running Docker Engine and Docker Compose (v2.24.4 or newer, required by the `!override` tag in `docker-compose.prod.yml`). The base stack is [`docker-compose.yml`](../docker-compose.yml); the production overlay is [`docker-compose.prod.yml`](../docker-compose.prod.yml).

| Service | Exposure | Purpose |
| --- | --- | --- |
| `caddy` (prod overlay only) | Host ports `80/tcp`, `443/tcp`, `443/udp` | TLS termination and reverse proxy to `web:3000`; overwrites client-supplied forwarding headers |
| `web` | Loopback only in base stack; **no published ports** in prod overlay | Next.js standalone server and REST API |
| `worker` | Internal only | BullMQ judge worker, grading recalculation, notifications, leaderboard snapshots; loopback health endpoint on port `${WORKER_HEALTH_PORT:-3001}` inside the container |
| `migrate` | Internal, one-shot | `npx prisma migrate deploy`; must exit `0` before `web` and `worker` start |
| `postgres` | Internal only | Application PostgreSQL database (source of truth) |
| `redis` | Internal only | BullMQ queue, rate limits, leaderboard/rate-limit cache |
| `judge0-server`, `judge0-worker` | Internal `judge0` network only | Judge0 CE 1.13.1 execution API and workers (privileged for isolate) |
| `judge0-db`, `judge0-redis` | Internal `judge0` network only | Dedicated Judge0 database and password-protected Redis |

Networks:

- `app`: `postgres`, `redis`, `migrate`, `web`, `worker`, and (in prod) `caddy`.
- `judge0`: internal-only bridge (`internal: true`) containing Judge0 services plus `worker` (the only dual-homed service). `web` cannot resolve or reach Judge0.

Host requirements:

- Native Linux Docker Engine host (bare metal or Linux VM) with cgroup/namespace support for privileged containers. Do not use Docker Desktop or WSL2 for production Judge0/Isolate validation; the 2026-12-26 Docker Desktop/WSL2 runtime checks are partial evidence only and cannot replace a native Linux host.
- Docker Compose v2.24.4+ (`docker compose version`).
- Public DNS record for `APP_DOMAIN` pointing at the host; inbound ports `80` and `443` reachable for Caddy ACME/TLS (or a private/internal certificate configuration; see section 4).
- At least 4 GB RAM (8 GB recommended for Java/C++ compilation and two Judge0 workers), 2+ CPUs, and 10+ GB free disk.
- Outbound internet access during image build/pull and certificate issuance. At runtime the `judge0` network remains internal.
- A non-root deployment user with Docker access, a checked-out repository at a known path (for example `/opt/college-code-hub`), and `git`/`rsync`/backup tooling as appropriate.
- Keep Judge0's privileged tier on a dedicated or trusted host, patch the host and images regularly, and do not colocate unrelated untrusted workloads. The Compose files never mount the Docker socket.

## 2. Environment and secrets

From the repository root:

```bash
cp .env.example .env
chmod 600 .env
```

Generate independent random values and put them in `.env` (never paste secrets into tickets, logs, chat, or documentation):

```bash
openssl rand -hex 32   # NEXTAUTH_SECRET (>= 32 chars)
openssl rand -hex 32   # JUDGE0_AUTH_TOKEN
openssl rand -hex 24   # POSTGRES_PASSWORD (hex avoids URL-encoding issues)
openssl rand -hex 24   # JUDGE0_POSTGRES_PASSWORD
openssl rand -hex 24   # JUDGE0_REDIS_PASSWORD
```

Production requirements enforced by `src/env.ts` for `web` and `worker` (`NODE_ENV=production`):

| Variable | Production rule |
| --- | --- |
| `NEXTAUTH_URL` | Must be the public HTTPS origin served by Caddy, for example `https://code.example.edu`. Non-HTTPS production URLs are rejected unless the loopback-only local escape hatch below is explicitly enabled. |
| `NEXTAUTH_SECRET` | At least 32 characters and not a placeholder, repeated-character, or low-entropy value. |
| `JUDGE0_AUTH_TOKEN` | Required and must be a strong non-placeholder value. |
| `DATABASE_URL` | Derived inside Compose from `POSTGRES_PASSWORD`; in production must contain a non-placeholder password of at least 12 characters unless the loopback local escape hatch is active. |
| `POSTGRES_PASSWORD` | Required by Compose; no default. Use a strong URL-safe value (at least 12 characters) or percent-encode reserved characters (`@`, `:`, `/`, `#`, `%`) in the derived connection URL. |
| `JUDGE0_POSTGRES_PASSWORD`, `JUDGE0_REDIS_PASSWORD` | Required by Compose. |
| `APP_DOMAIN` | Required by the production overlay; public DNS name for Caddy TLS. |
| `ALLOW_INSECURE_LOCAL_HTTP` | Must be unset/false in production. The prod overlay forces it to `"false"`. |
| `SEED_*`, `ALLOW_PRODUCTION_SEED` | Not needed for normal production boot. The development seed refuses `NODE_ENV=production` unless `ALLOW_PRODUCTION_SEED=true`; do not seed demo accounts in production. |

`APP_DOMAIN` and the production `NEXTAUTH_URL` must match, for example:

```dotenv
APP_DOMAIN="code.example.edu"
NEXTAUTH_URL="https://code.example.edu"
```

Practical notes:

- `.env.example` is a template whose placeholder secrets must be replaced; production validation rejects obvious placeholders.
- `docker-compose.yml` ignores host `DATABASE_URL`, `TEST_DATABASE_URL`, `REDIS_URL`, and `JUDGE0_URL`. It derives internal URLs from `POSTGRES_*` and uses `redis://redis:6379` and `http://judge0-server:2358`. `JUDGE0_AUTH_TOKEN` is passed to both `web` and `worker` because production environment validation requires it for both services (the initial runtime verification caught its omission from `web` and Compose was fixed).
- Validate interpolation without printing secrets: `docker compose -f docker-compose.yml -f docker-compose.prod.yml config -q` (do not run plain `docker compose config` in shared terminals; it prints interpolated values).
- Sessions use `HttpOnly`, `SameSite=Lax` cookies. `src/server/auth/auth-options.ts` marks cookies `Secure` when the configured/public request scheme is HTTPS; non-HTTPS public production URLs are rejected by environment validation.

### Local-only loopback HTTP escape hatch

For local production-build verification (CI smoke/E2E, or a loopback-only test host), the base stack supports:

```dotenv
NEXTAUTH_URL="http://localhost:3000"
ALLOW_INSECURE_LOCAL_HTTP="true"
```

This flag is ignored unless `NEXTAUTH_URL` targets `localhost`, `127.0.0.1`, or `::1`, and `docker-compose.prod.yml` forces it back to `"false"`. Never enable it on a public or network-reachable deployment. With the base stack, `web` is published only on `127.0.0.1:${APP_PORT:-3000}:3000`.

## 3. Build and deploy (production TLS overlay)

1. Prepare `.env` (section 2), DNS, firewall rules (only 80/443 public; SSH restricted to operators), and host prerequisites.
2. Validate Compose configuration:

   ```bash
   docker compose -f docker-compose.yml -f docker-compose.prod.yml config -q
   docker compose -f docker-compose.yml -f docker-compose.prod.yml config --services
   ```

   Expected services include `caddy`, `web`, `worker`, `migrate`, `postgres`, `redis`, `judge0-db`, `judge0-redis`, `judge0-server`, and `judge0-worker`.

3. Build and start the stack:

   ```bash
   docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d --build
   docker compose -f docker-compose.yml -f docker-compose.prod.yml ps
   docker compose -f docker-compose.yml -f docker-compose.prod.yml logs --tail=100 migrate
   ```

   The `migrate` service must exit `0`; `web` and `worker` wait for `service_completed_successfully`. For reproducible deployments, pin PostgreSQL/Redis/Caddy image digests after verification; Judge0 is pinned to `judge0/judge0:1.13.1`.

4. Optional development/bootstrap seed only in a non-production environment (never for a public production deployment):

   ```bash
   docker compose run --rm -e NODE_ENV=development migrate npm run db:seed
   ```

   If a bootstrap admin is required for initial production access, treat it as a one-time controlled action, verify account passwords and credentials, and do not enable the demo accounts.

5. Confirm health and exposure:

   ```bash
   curl -fsS "https://${APP_DOMAIN}/api/v1/health"
   docker compose -f docker-compose.yml -f docker-compose.prod.yml ps
   ```

   - `web`: healthy via `GET http://127.0.0.1:3000/api/v1/health` inside the container (`database: up`, `redis: up`).
   - `worker`: healthy via its Node health check `GET http://127.0.0.1:${WORKER_HEALTH_PORT:-3001}/health` inside the container. The endpoint binds loopback only and reports `status`, `uptimeSeconds`, and queue name/prefix/concurrency — never credentials or job payloads.
   - `judge0-server`: Compose configures a TCP health check against Puma on port 2358 using Ruby's `TCPSocket`. It reported healthy at runtime on Docker Desktop/WSL2 (2026-12-26); re-verify on native Linux.
   - Confirm no host ports are published for `web`, `worker`, `postgres`, `redis`, or Judge0 services (`docker compose ... ps`). Production overlay runtime verification confirmed only `caddy` publishes 80/443 (tcp + udp) and `web` has no host port.

6. Capture evidence for the deployment record (commands, timestamps, statuses, sanitized logs only). Complete the native-Linux checks in [`docker-verification.md`](docker-verification.md), including the five-language Run/Submit matrix and resource-limit checks, before declaring the deployment verified.

## 4. HTTPS, TLS termination, and proxy trust

[`docker/Caddyfile`](../docker/Caddyfile) terminates TLS for `{$APP_DOMAIN}` and reverse-proxies to `web:3000`.

- Caddy obtains and renews public certificates automatically when `APP_DOMAIN` resolves publicly and ports 80/443 are reachable.
- For private/internal deployments, configure a private CA or mounted certificate inside the `caddy` service site block (for example `tls internal` or `tls /path/cert.pem /path/key.pem`) and distribute the CA to clients. Do not disable HTTPS validation in production.
- Caddy overwrites `X-Real-IP` with `{remote_host}` and `X-Forwarded-Proto` with `{scheme}` on every proxied request. This prevents clients from spoofing the forwarding headers used for rate-limit keys and audit IPs. `getClientIp()` prefers `X-Real-IP` and otherwise uses the **last** `X-Forwarded-For` entry, never the client-supplied first entry.
- Caddy adds `Strict-Transport-Security: max-age=31536000; includeSubDomains`, removes the `Server` header, and logs JSON to stdout.
- The app emits static security headers (`X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy`, `Cross-Origin-Opener-Policy`, `Cross-Origin-Resource-Policy`, `X-DNS-Prefetch-Control`, `Strict-Transport-Security`) and a per-request nonce-based `Content-Security-Policy` for documents; APIs receive a strict `default-src 'none'` CSP. See [`security.md`](security.md).
- Reverse proxies other than Caddy must overwrite `X-Real-IP`/`X-Forwarded-For` and preserve the public HTTPS scheme in `X-Forwarded-Proto`; do not put an untrusted proxy in front of the app that forwards client-supplied forwarding headers.

Runtime verification on Docker Desktop/WSL2 (2026-12-26, `APP_DOMAIN=localhost`, `NEXTAUTH_URL=https://localhost`, Caddy internal CA): HTTP returned `308 Permanent Redirect` to HTTPS; `https://localhost/api/v1/health` returned `200` with `Strict-Transport-Security: max-age=31536000; includeSubDomains`, API CSP, and no `Server` header; `/login` returned `200` with a unique nonce CSP (`'strict-dynamic'`, no `'unsafe-eval'`); credential login set `__Host-next-auth.csrf-token` and `__Secure-next-auth.session-token` cookies with `Secure`, `HttpOnly`, `SameSite=Lax`, `Path=/`; a login attempt with spoofed `X-Real-IP`/`X-Forwarded-For: 203.0.113.99` created a rate-limit key for the real proxy peer (`172.21.0.1`) and zero keys for the spoofed address; `web` port `3000` and Judge0 port `2358` were unreachable from the host. Public-DNS/ACME certificate issuance was **not** tested in this local run; repeat with the real `APP_DOMAIN` on the native Linux host.

## 5. Daily PostgreSQL backups

Script: [`scripts/backup-postgres.sh`](../scripts/backup-postgres.sh). It produces a compressed custom-format `pg_dump` archive (`--no-owner --no-privileges`), validates the archive with `pg_restore --list`, writes a SHA-256 checksum, sets restrictive permissions (`umask 077`, directory `700`, files `600`), and prunes archives older than the retention window while always keeping the newest archive. It never prints connection strings or passwords.

### Retention policy

- Schedule: **one backup per day** (cron or systemd timer), plus a backup before any upgrade/migration or risky maintenance.
- Default retention: **14 days** (`BACKUP_RETENTION_DAYS=14`). Adjust only with an explicit operational decision; keep at least the newest archive regardless of age.
- Backups include the application PostgreSQL database only. Judge0's database is ephemeral execution state and is not part of application recovery. The Redis queue/cache is not a source of truth (PostgreSQL is), though losing queued jobs may leave `PENDING` submissions needing operational review.
- Backups should be copied off-host (object storage, backup server, encrypted volume snapshot) on a schedule that meets recovery objectives; the script writes to a local directory only. Verify copied backups with their `.sha256` files periodically. Restrict access to backup files and checksum logs.

### Cron example

Run as the deployment user with access to the checked-out repository and Docker. Docker mode uses `docker compose exec -T postgres pg_dump`; ensure `POSTGRES_USER`/`POSTGRES_DB` match `.env` (defaults are `postgres`/`college_code_hub`).

```cron
0 2 * * * cd /opt/college-code-hub && POSTGRES_USER=postgres POSTGRES_DB=college_code_hub BACKUP_DIR=/var/backups/college-code-hub BACKUP_RETENTION_DAYS=14 bash scripts/backup-postgres.sh --docker >> /var/log/college-code-hub-backup.log 2>&1
```

If you use the prod overlay and custom Compose files, add `--compose-files "docker-compose.yml -f docker-compose.prod.yml"` (quoted as one argument value). For a systemd timer, use the same command in a `Type=oneshot` service with `Environment`/`EnvironmentFile` and a dedicated log target. Always ensure the backup directory is on a volume with sufficient capacity and monitored free space.

Local-mode alternative (when host `pg_dump`/`pg_restore` tools match the server major version, or via a direct connection):

```bash
DATABASE_URL="postgresql://USER:PASSWORD@HOST:5432/college_code_hub" \
BACKUP_DIR=/var/backups/college-code-hub BACKUP_RETENTION_DAYS=14 \
bash scripts/backup-postgres.sh
```

The script strips Prisma's `?schema=...` query parameter before invoking libpq tools.

### Monitoring backups

- Alert if the daily job fails, if no new `.dump` file appears within 26 hours, or if the backup directory falls below a free-space threshold.
- Archive validation and checksum generation happen inside the backup script; a failed validation exits non-zero and cleans up the partial temp file.
- Periodically verify an off-host copy by running the restore procedure into an isolated test database.

## 6. Restore procedure

Script: [`scripts/restore-postgres.sh`](../scripts/restore-postgres.sh). It verifies the `.sha256` checksum when present, validates the archive with `pg_restore --list`, restores with `--no-owner --no-privileges --exit-on-error`, and prints verification row counts (`migrations`, `users`, `departments`, `labs`, `problems`, `assignments`, `submissions`). Local mode requires `TARGET_DATABASE_URL` (or `--target-url`); Docker mode requires `--database NAME`.

### Restore drill (recommended rehearsed procedure)

Restore into a **fresh, empty** target database first; do not overwrite the live database during a drill.

Local mode

```bash
# Target database must exist and be empty.
TARGET_DATABASE_URL="postgresql://USER:PASSWORD@HOST:5432/college_code_hub_restore" \
  bash scripts/restore-postgres.sh /var/backups/college-code-hub/college_code_hub_YYYYMMDDTHHMMSSZ.dump
```

Docker mode

```bash
# Stop writers if restoring into the live database; for a drill, use a separate DB.
docker compose exec -T postgres createdb -U postgres college_code_hub_restore
bash scripts/restore-postgres.sh --docker --database college_code_hub_restore \
  /var/backups/college-code-hub/college_code_hub_YYYYMMDDTHHMMSSZ.dump
```

After restore:

1. Compare the printed verification counts against the source backup expectations and check the SHA-256 line.
2. Confirm the expected migration count/indexes, for example:

   ```bash
   docker compose exec -T postgres psql -U postgres -d college_code_hub_restore -Atc \
     "SELECT indexname FROM pg_indexes WHERE tablename='Submission' AND indexname='Submission_submittedAt_id_idx';"
   docker compose run --rm -e DATABASE_URL="postgresql://postgres:${POSTGRES_PASSWORD}@postgres:5432/college_code_hub_restore?schema=public" \
     migrate npx prisma migrate status
   ```

   (Do not paste the expanded URL into logs; the command above is illustrative and may expose the password in process listings. Prefer setting a temporary environment/override or inspecting `_prisma_migrations` directly with SQL.)

3. Point a staging app instance at the restored database, run smoke/login checks, and verify representative data (students, labs, assignments, hidden tests remain server-side only).
4. For a production incident requiring promotion: stop `web` and `worker` first, take a safety backup of the current database, then either restore into the live database with `--clean` (destructive, explicit approval required) or perform a controlled database rename/reconfigure maintenance window. Never run `--clean` against a live database with active writers.

`--clean` restores drop and recreate existing objects in the target database. Use only after stopping application writers, taking a safety backup, and documenting approval. The restore script's checksum/archive validation runs before any database modification.

### Restore drill evidence (2026-12-26, Docker Compose mode on Docker Desktop/WSL2)

Executed from WSL Ubuntu using the Docker CLI/daemon integration (Docker Desktop/WSL2, not a native Linux Docker Engine) with project `phase7-verify` and `docker-compose.yml`:

- `bash scripts/backup-postgres.sh --docker --output-dir "$HOME/pg-docker-backups" --compose-files docker-compose.yml` created `college_code_hub_20261226T052610Z.dump` (`116039` bytes) plus `.sha256`; checksum verification reported `OK`.
- Archive validation used `docker compose ... exec -T postgres pg_restore --list` (Docker mode), not host `pg_restore`.
- Fresh target `college_code_hub_restore` restored with `bash scripts/restore-postgres.sh --docker --database college_code_hub_restore --compose-files docker-compose.yml <dump>`; verification counts: `migrations=7 users=3 departments=2 labs=2 problems=2 assignments=1 submissions=0`.
- Restored database contained `Submission_submittedAt_id_idx`, 7 finished `_prisma_migrations` rows, and 2 hidden `TestCase` rows. `npx prisma migrate status` on the restored database reported the schema up to date.
- `--clean` restore into the existing target completed successfully.
- Retention pruning check: a synthetic 2020 archive/checksum pair was removed by a subsequent `backup-postgres.sh --docker ... --retention-days 14` run while newer archives were retained.
- This validates Docker-mode script execution against the Compose PostgreSQL service on Docker Desktop/WSL2; repeat on the native Linux production host before sign-off.

### Restore drill evidence (2026-12-25, local PostgreSQL 18.7 in WSL, outside Docker)

- Source database: `college_code_hub_drill_src`; target: `college_code_hub_drill_restore`.
- Backup created: `college_code_hub_20261225T075044Z.dump` (`223077` bytes) plus `.sha256`; `sha256sum -c` reported `OK`.
- Restore verification counts matched source exactly: `migrations=7 users=3 departments=2 labs=2 problems=2 assignments=1 submissions=0`.
- `Submission_submittedAt_id_idx` present on the restored database.
- `--clean` restore into the target database completed successfully.
- `npx prisma migrate status` on the restored database reported 7 migrations and `Database schema is up to date!`.
- This local drill validates the scripts and PostgreSQL backup/restore mechanics; the Docker-mode drill above later validated Compose execution on Docker Desktop/WSL2. Repeat both on the native Linux production host before sign-off.

## 7. Upgrades, migrations, and rollback

- Take and verify a fresh backup before upgrading (`bash scripts/backup-postgres.sh --docker`), and copy it off-host if possible.
- Fetch/pin the target release, review new migrations in `prisma/migrations/`, rebuild images, and start the stack. The one-shot `migrate` service runs `prisma migrate deploy` before `web`/`worker` start.
- If migration or startup fails, keep `web`/`worker` stopped, preserve logs, and roll back by restoring the pre-upgrade backup and redeploying the previous image/commit. Prisma migrations are forward-only; do not hand-edit `_prisma_migrations`.
- The development seed is idempotent and preserves existing account passwords, but it is not part of production startup. Do not run it in production unless explicitly bootstrapping a non-public environment.
- After upgrades, re-run health checks, login/RBAC smoke checks, a real Judge0 execution on the native Linux host, and a backup/restore verification on a copy.

## 8. Monitoring, logs, and routine checks

- `GET /api/v1/health`: web/database/Redis readiness (HTTP `200` healthy, `503` unhealthy). It exposes only status details, not secrets.
- Worker liveness: loopback `GET http://127.0.0.1:${WORKER_HEALTH_PORT:-3001}/health` inside the worker container (`200` ok, `503` shutting down). Compose healthcheck uses this endpoint. No host port is published.
- Judge0: use authenticated `GET /version`, `/config_info`, `/workers`, and Judge0 logs from inside the internal network. The `judge0-server` Compose healthcheck probes the Puma TCP listener (verified healthy on Docker Desktop/WSL2 2026-12-26; re-verify on native Linux). Caution: on that runtime Judge0 1.13.1 `GET /workers` returned queue `1.13.1` with `available: 0` (and `[]` before a job was enqueued) even though two Resque worker processes were running and consumed submissions; do not rely solely on `/workers` availability for liveness until verified on native Linux.
- All app/worker logs are structured JSON to stdout/stderr and collected by the Docker logging driver. Logs exclude passwords, tokens, hidden-test content, and source-code payloads. Use `docker compose logs` with sanitized excerpts; never publish raw `.env` or `docker compose config` output. Judge0 CE container startup uses read-only patched scripts [`docker/judge0-server.sh`](../docker/judge0-server.sh) and [`docker/judge0-worker.sh`](../docker/judge0-worker.sh) that suppress the upstream `export | sudo tee /api/environment` secret dump; fresh logs were verified free of `declare -x`/secret matches. Re-check after Judge0 image updates.
- Monitor host disk for Docker images/volumes, `postgres_data`, backup directory, and logs; monitor memory/CPU for Judge0 compilation peaks; monitor backup success and off-host replication; alert on unhealthy containers, repeated worker restarts, queue backlog (`PENDING` submissions), and 5xx rates.
- Rotate exposed secrets immediately: update `.env`, recreate affected services (`web`, `worker`, Judge0 services as applicable), and invalidate sessions if `NEXTAUTH_SECRET` changes. Never store secrets in documentation or tickets.

## 9. Incident and security response

1. **Contain:** for suspected compromise or hidden-test exposure, stop public ingress (`docker compose -f ... stop caddy web` or firewall) while preserving containers/volumes/logs for investigation. Do not delete evidence.
2. **Assess scope:** inspect `AuditLog` entries, structured logs, exposed endpoints, `SubmissionResult`/`Problem`/`TestCase` access paths, and recently changed credentials. Hidden test inputs/outputs must never appear in logs or student/teacher responses.
3. **Eradicate and recover:** fix the defect, rotate affected secrets/credentials, restore from a verified backup if data integrity is in doubt, redeploy, and verify with the security/accessibility/E2E/restore checks relevant to the change.
4. **Notify and record:** follow institutional policy and applicable law; document timeline, root cause, remediation, and follow-up owners without including secrets or hidden-test content.
5. **Abuse/rate-limit incidents:** verify proxy header overwriting is intact (Caddy must set `X-Real-IP`/`X-Forwarded-Proto`), inspect rate-limit/lockout events, block offenders at the firewall/proxy if needed, and avoid disabling protections.
6. **Judge0 incident:** Judge0 runs privileged. If isolation is suspected compromised, isolate the host/network, stop Judge0 services, preserve logs, rebuild from trusted images on a clean host, and do not run untrusted submissions until validated.
7. **Database/Redis outage:** web health reports `503`; queued jobs may remain. Restore PostgreSQL from a verified backup if needed; Redis queue/cache can be rebuilt, but inspect `PENDING`/`RUNNING` submissions and use the worker's stale-sweep behavior before resubmission.

## 10. Blocked and unverified production-readiness items

Phase 7 is **not** marked complete. Runtime checks on 2026-12-26 were executed on Windows 11 + Docker Desktop (Linux containers/WSL2), **not** a native Linux Docker Engine host, and established clean image builds, base/prod stack startup and health, Caddy localhost HTTPS/secure-cookie/header-overwrite behavior, network/privilege isolation, Docker-mode smoke (43 checks), and a Docker-mode backup/restore drill. The following remain blocked or unverified and must be executed on a native Linux Docker Engine host before production sign-off:

- Clean redeploy of the hardened `web`/`worker`/`migrate`/`caddy` stack on native Linux, including `judge0-server` and worker healthchecks and Judge0 `/workers` availability reporting (the 2026-12-26 run returned `available: 0` with two Resque workers running).
- Public-DNS/ACME TLS certificate issuance and termination for the real `APP_DOMAIN` (the completed runtime check used Caddy's internal CA for `localhost`), plus HTTPS redirect/HSTS/nonce-CSP/secure-cookie/header-overwrite re-verification and load testing through Caddy/TLS.
- Real Judge0 CE `isolate` sandbox execution for Python, C, C++, Java, and JavaScript, including hidden-test redaction runtime proof, compile/runtime/time/memory/output limits, network isolation, and worker recovery. On Docker Desktop/WSL2 all five direct authenticated probes failed with status `13 Internal Error` and missing `/box/<source>` because Isolate cgroup v1 setup fails on the cgroup-v2-only WSL2 kernel.
- Docker-mode backup/restore/retention against the Compose PostgreSQL service on native Linux (the script-level Docker/Compose drill passed on Docker Desktop/WSL2 on 2026-12-26; see section 6).
- Re-running the full verification suites (lint, typecheck, unit, integration, E2E, smoke, load/queue/query-plan) on the native Linux host and recording results in [`docker-verification.md`](docker-verification.md).

The dependency advisories previously reported by `npm audit` were resolved on 2026-12-26 with verified root overrides (`dompurify@3.5.2`, `deepmerge-ts@8.0.3`, `effect@3.22.6`); `npm audit` reports 0 vulnerabilities. The residual compatibility risk of overriding `@prisma/config`'s transitive versions and upgrade re-validation are documented in [`security.md`](security.md).
